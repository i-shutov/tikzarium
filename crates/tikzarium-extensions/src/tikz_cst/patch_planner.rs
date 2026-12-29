//! Safe, revision-checked CST patch planner and token editability classifier.

use crate::tikz_cst::lexer::{
    LineIndex, VERBATIM_ENVS, detect_class_c_token, detect_legacy_n1_span_with_line, is_escaped,
    match_begin_env, read_control_seq, skip_verb,
};
use crate::tikz_cst::model::{EditabilityMode, MAX_CST_SOURCE_BYTES, sha256_hex};
use serde::{Deserialize, Serialize};

/// Single exact byte-range replacement verified against source SHA-256 and UTF-8/CRLF bounds.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CstPatchEdit {
    pub start_byte: usize,
    pub end_byte: usize,
    pub expected_old: String,
    pub replacement: String,
    pub description_ru: String,
}

/// Planned minimal edit set bound to a specific document revision and SHA-256 hash.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CstPatchPlan {
    pub ok: bool,
    pub source_revision: u64,
    pub before_sha256: String,
    pub edits: Vec<CstPatchEdit>,
    pub refusal_ru: Option<String>,
}

impl CstPatchPlan {
    fn refused(revision: u64, before_sha256: String, reason: impl Into<String>) -> Self {
        Self {
            ok: false,
            source_revision: revision,
            before_sha256,
            edits: Vec::new(),
            refusal_ru: Some(reason.into()),
        }
    }
}

/// Plan a single validated byte-range replacement without modifying source bytes.
///
/// Rejects stale SHA-256 hashes, out-of-range offsets, non-UTF-8 boundaries, edits that split a
/// `\r\n` sequence, and replacements introducing Class C TeX control primitives.
#[allow(clippy::too_many_arguments)]
#[must_use]
pub fn plan_span_replace(
    source: &str,
    revision: u64,
    expected_sha256: &str,
    start_byte: usize,
    end_byte: usize,
    replacement: &str,
    description_ru: &str,
) -> CstPatchPlan {
    let bytes = source.as_bytes();
    let before_sha256 = sha256_hex(bytes);

    if bytes.len() > MAX_CST_SOURCE_BYTES {
        return CstPatchPlan::refused(
            revision,
            before_sha256,
            format!(
                "Размер исходного файла ({} байт) превышает предел ({} байт)",
                bytes.len(),
                MAX_CST_SOURCE_BYTES
            ),
        );
    }

    if before_sha256 != expected_sha256 {
        return CstPatchPlan::refused(
            revision,
            before_sha256,
            "Ревизия источника устарела: SHA-256 не совпадает с ожидаемым",
        );
    }

    if start_byte > end_byte || end_byte > source.len() {
        return CstPatchPlan::refused(
            revision,
            before_sha256,
            format!(
                "Диапазон правки [{start_byte}..{end_byte}) выходит за пределы файла ({} байт)",
                source.len()
            ),
        );
    }

    if !source.is_char_boundary(start_byte) || !source.is_char_boundary(end_byte) {
        return CstPatchPlan::refused(
            revision,
            before_sha256,
            "Граница правки разрезает многобайтовый символ UTF-8",
        );
    }

    if splits_crlf(bytes, start_byte) || splits_crlf(bytes, end_byte) {
        return CstPatchPlan::refused(
            revision,
            before_sha256,
            "Граница правки разрезает перевод строки CRLF",
        );
    }

    if let Some(token) = detect_class_c_token(replacement.as_bytes(), 0, replacement.len()) {
        return CstPatchPlan::refused(
            revision,
            before_sha256,
            format!("Замена содержит небезопасную команду Class C ({token})"),
        );
    }

    let expected_old = source[start_byte..end_byte].to_owned();
    CstPatchPlan {
        ok: true,
        source_revision: revision,
        before_sha256,
        edits: vec![CstPatchEdit {
            start_byte,
            end_byte,
            expected_old,
            replacement: replacement.to_owned(),
            description_ru: description_ru.to_owned(),
        }],
        refusal_ru: None,
    }
}

/// Plan removal of all verified legacy ` % tikzarium:n1:<payload>` suffixes across a document.
///
/// Never touches TeX command bytes, CRLF/LF line endings, user comments, escaped `\%`, `\verb`,
/// or verbatim environments (`verbatim`, `verbatim*`, `lstlisting`, `minted`).
#[must_use]
pub fn plan_clean_legacy_n1(source: &str, revision: u64) -> CstPatchPlan {
    let bytes = source.as_bytes();
    let before_sha256 = sha256_hex(bytes);

    if bytes.len() > MAX_CST_SOURCE_BYTES {
        return CstPatchPlan::refused(
            revision,
            before_sha256,
            format!(
                "Размер исходного файла ({} байт) превышает предел ({} байт)",
                bytes.len(),
                MAX_CST_SOURCE_BYTES
            ),
        );
    }

    let lines = LineIndex::new(bytes);
    let mut edits = Vec::new();
    let mut in_verbatim: Option<&'static str> = None;

    for line_no in 1..=lines.line_count() {
        let (line_start, line_end) = lines.line_bounds_no_eol(bytes, line_no);
        let mut scan_start = line_start;

        if let Some(env_name) = in_verbatim {
            let needle = format!("\\end{{{env_name}}}");
            match find_subslice(&bytes[line_start..line_end], needle.as_bytes()) {
                Some(rel) => {
                    scan_start = line_start + rel + needle.len();
                    in_verbatim = None;
                }
                None => continue,
            }
        }

        // Advance past any inline verbatim environments on this line, or stop if one stays open.
        let mut check_start = scan_start;
        let mut pos = scan_start;
        let mut opened_unclosed = false;

        while pos < line_end {
            match bytes[pos] {
                b'%' if !is_escaped(bytes, pos) => break,
                b'\\' => {
                    if let Some(after_verb) = skip_verb(bytes, pos) {
                        pos = after_verb.min(line_end);
                        continue;
                    }
                    if let Some((env_bytes, after_begin)) = match_begin_env(bytes, pos) {
                        if let Some(env_name) = VERBATIM_ENVS
                            .iter()
                            .copied()
                            .find(|known| known.as_bytes() == env_bytes)
                        {
                            let needle = format!("\\end{{{env_name}}}");
                            let rest_start = after_begin.min(line_end);
                            match find_subslice(&bytes[rest_start..line_end], needle.as_bytes()) {
                                Some(rel) => {
                                    pos = rest_start + rel + needle.len();
                                    check_start = pos;
                                    continue;
                                }
                                None => {
                                    in_verbatim = Some(env_name);
                                    opened_unclosed = true;
                                    break;
                                }
                            }
                        }
                        pos = after_begin.min(line_end);
                        continue;
                    }
                    if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                        pos = after_cmd.min(line_end);
                        continue;
                    }
                    pos += 1;
                }
                _ => pos += 1,
            }
        }

        if opened_unclosed {
            continue;
        }

        if let Some((span, expected_old)) =
            detect_legacy_n1_span_with_line(bytes, check_start, line_end, line_no)
                .and_then(|span| source.get(span.start..span.end).map(|old| (span, old)))
        {
            edits.push(CstPatchEdit {
                start_byte: span.start,
                end_byte: span.end,
                expected_old: expected_old.to_owned(),
                replacement: String::new(),
                description_ru: "Удалена устаревшая метка tikzarium:n1".to_owned(),
            });
        }
    }

    CstPatchPlan {
        ok: true,
        source_revision: revision,
        before_sha256,
        edits,
        refusal_ru: None,
    }
}

/// Classify the editability mode of a coordinate, length, or positioning token.
#[must_use]
pub fn classify_token_editability(raw: &str) -> EditabilityMode {
    let s = raw.trim();
    if s.is_empty() {
        return EditabilityMode::DerivedZeroDof;
    }

    // 1. Derived / zero-DOF intersection or orthogonal projections.
    if s.contains("|-")
        || s.contains("-|")
        || s.contains("intersection of")
        || s.contains("name intersections")
        || s.starts_with("intersection")
        || s.contains("intersection-")
    {
        return EditabilityMode::DerivedZeroDof;
    }

    // 2. Relational offsets: calc syntax, positioning keys, relative coordinates, shifts, polar.
    if s.contains("$(") && s.contains(")$") {
        return EditabilityMode::RelationalOffset;
    }
    if s.strip_prefix("++")
        .or_else(|| s.strip_prefix('+'))
        .is_some_and(|rest| rest.trim_start().starts_with('('))
        || s.starts_with("shift=")
        || s.starts_with("xshift=")
        || s.starts_with("yshift=")
        || is_positioning_offset(s)
    {
        return EditabilityMode::RelationalOffset;
    }

    // Inspect parenthesized coordinate tokens `( ... )`.
    if let Some(inner) = strip_outer_parens(s) {
        let inner_trimmed = inner.trim();
        if has_single_top_level_colon(inner_trimmed) {
            return EditabilityMode::RelationalOffset;
        }
        if !inner_trimmed.contains(',') && !inner_trimmed.contains(':') {
            // Named node, anchor, or intersection reference such as `(I-1)` or `(A.north)`.
            return EditabilityMode::DerivedZeroDof;
        }
        if inner_trimmed.contains('\\') || has_pgfmath_expression(inner_trimmed) {
            return EditabilityMode::ParametricVar;
        }
        let all_literal = inner_trimmed
            .split(',')
            .all(|part| is_free_numeric_literal(part.trim()));
        return if all_literal {
            EditabilityMode::FreeLiteral
        } else {
            EditabilityMode::DerivedZeroDof
        };
    }

    // 3. Free scalar literal (e.g. `2.40cm`, `-3pt`, `0.5`).
    if is_free_numeric_literal(s) {
        return EditabilityMode::FreeLiteral;
    }

    // 4. Parametric variable or formula (e.g. `\R`, `2*\R`, `sin(30)`).
    if s.contains('\\') || has_pgfmath_expression(s) {
        return EditabilityMode::ParametricVar;
    }

    EditabilityMode::DerivedZeroDof
}

fn splits_crlf(bytes: &[u8], offset: usize) -> bool {
    offset > 0 && bytes.get(offset - 1) == Some(&b'\r') && bytes.get(offset) == Some(&b'\n')
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn strip_outer_parens(s: &str) -> Option<&str> {
    let bytes = s.as_bytes();
    if bytes.first() != Some(&b'(') || bytes.last() != Some(&b')') {
        return None;
    }
    let mut depth = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'(' => depth += 1,
            b')' => {
                depth = depth.saturating_sub(1);
                if depth == 0 && i + 1 != bytes.len() {
                    return None;
                }
            }
            _ => {}
        }
    }
    if depth == 0 {
        Some(&s[1..s.len() - 1])
    } else {
        None
    }
}

fn has_single_top_level_colon(s: &str) -> bool {
    let mut depth = 0usize;
    let mut count = 0usize;
    for b in s.bytes() {
        match b {
            b'(' | b'{' | b'[' => depth += 1,
            b')' | b'}' | b']' => depth = depth.saturating_sub(1),
            b':' if depth == 0 => count += 1,
            _ => {}
        }
    }
    count == 1
}

fn is_positioning_offset(s: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "above left",
        "above right",
        "below left",
        "below right",
        "base left",
        "base right",
        "mid left",
        "mid right",
        "above",
        "below",
        "left",
        "right",
    ];
    for prefix in PREFIXES {
        if s.strip_prefix(prefix)
            .map(str::trim_start)
            .and_then(|rest| rest.strip_prefix('='))
            .is_some_and(|after_eq| {
                after_eq.contains(" of ") || after_eq.trim_start().starts_with("of ")
            })
        {
            return true;
        }
    }
    false
}

fn is_free_numeric_literal(s: &str) -> bool {
    const UNITS: &[&str] = &[
        "pt", "pc", "in", "bp", "cm", "mm", "dd", "cc", "sp", "em", "ex", "deg",
    ];
    if s.is_empty() {
        return false;
    }
    let mut num_part = s;
    for unit in UNITS {
        if let Some(prefix) = s.strip_suffix(unit) {
            num_part = prefix.trim_end();
            break;
        }
    }
    let num_part = num_part
        .strip_prefix('-')
        .or_else(|| num_part.strip_prefix('+'))
        .unwrap_or(num_part);
    if num_part.is_empty() {
        return false;
    }
    let mut has_digit = false;
    let mut has_dot = false;
    let mut has_exp = false;
    let bytes = num_part.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_digit() {
            has_digit = true;
        } else if b == b'.' && !has_dot && !has_exp {
            has_dot = true;
        } else if matches!(b, b'e' | b'E') && has_digit && !has_exp {
            has_exp = true;
            has_digit = false;
            if matches!(bytes.get(i + 1), Some(b'+' | b'-')) {
                i += 1;
            }
        } else {
            return false;
        }
        i += 1;
    }
    has_digit
}

fn has_pgfmath_expression(s: &str) -> bool {
    const FUNCS: &[&str] = &[
        "sin",
        "cos",
        "tan",
        "atan",
        "acos",
        "asin",
        "sqrt",
        "exp",
        "ln",
        "log",
        "abs",
        "pi",
        "rnd",
        "rand",
        "mod",
        "pow",
        "min",
        "max",
        "floor",
        "ceil",
        "round",
        "veclen",
        "ifthenelse",
    ];
    let bytes = s.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if matches!(b, b'*' | b'/' | b'^') {
            return true;
        }
        if matches!(b, b'+' | b'-') && i > 0 {
            let prev = bytes[i - 1];
            // Ignore scientific notation `1e-3` and leading sign after `,` or `(`.
            if !matches!(prev, b'e' | b'E' | b',' | b'(' | b' ') {
                return true;
            }
            if prev == b' ' {
                let left = bytes[..i].iter().rev().find(|c| !c.is_ascii_whitespace());
                if left.is_some_and(|&lc| !matches!(lc, b',' | b'(')) {
                    return true;
                }
            }
        }
    }
    for func in FUNCS {
        let mut search_from = 0usize;
        while let Some(rel) = s[search_from..].find(func) {
            let idx = search_from + rel;
            let before_ok = idx == 0
                || !s.as_bytes()[idx - 1].is_ascii_alphanumeric() && s.as_bytes()[idx - 1] != b'_';
            let after_idx = idx + func.len();
            let after_ok = after_idx >= s.len()
                || !s.as_bytes()[after_idx].is_ascii_alphanumeric()
                    && s.as_bytes()[after_idx] != b'_';
            if before_ok && after_ok {
                return true;
            }
            search_from = after_idx;
        }
    }
    false
}
