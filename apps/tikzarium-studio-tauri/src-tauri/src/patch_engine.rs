//! Проверенный движок точечных правок `SourcePatch` (MOD-04) для Tauri v2 + Rust.
//! Сохраняет побайтовую целостность UTF-8, кириллицу и оригинальные окончания строк LF / CRLF,
//! блокирует мутацию устаревших ревизий по SHA-256 и возвращает точный `inverse_patch` для Undo.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourcePatchSpan {
    /// Смещение начала в кодовых единицах UTF-16 (JS string offsets), не Unicode scalar.
    pub start_offset: usize,
    /// Смещение конца в символах UTF-16.
    pub end_offset: usize,
    pub replacement: String,
    pub description_ru: String,
    #[serde(default)]
    pub line_ending_policy: LineEndingPolicy,
    #[serde(default)]
    pub expected_text: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LineEndingPolicy {
    #[default]
    Document,
    Exact,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckedSourcePatchResult {
    pub ok: bool,
    pub next_source: String,
    pub line_ending: String,
    pub before_digest: String,
    pub after_digest: String,
    pub byte_delta: isize,
    pub changed_start_line: usize,
    pub changed_end_line: usize,
    pub description_ru: String,
    pub inverse_patch: Option<SourcePatchSpan>,
    pub error_ru: Option<String>,
}

#[must_use]
pub fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

#[must_use]
pub fn sha256_hex(source: &str) -> String {
    sha256_bytes_hex(source.as_bytes())
}

#[must_use]
pub fn sha256_short_hex(source: &str) -> String {
    sha256_hex(source)[..16].to_owned()
}

#[must_use]
pub fn detect_document_line_ending(source: &str) -> &'static str {
    if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

#[must_use]
pub fn normalize_fragment_eol(fragment: &str, target_eol: &str) -> String {
    let lf = fragment.replace("\r\n", "\n");
    if target_eol == "\r\n" {
        lf.replace('\n', "\r\n")
    } else {
        lf
    }
}

/// Перевод индекса UTF-16 кодовых единиц (JS `string.length`) в байтовый индекс UTF-8 `&str`.
fn utf16_offset_to_utf8_byte(source: &str, target_utf16: usize) -> Option<usize> {
    if target_utf16 == 0 {
        return Some(0);
    }
    let mut seen_utf16 = 0usize;
    for (byte_idx, ch) in source.char_indices() {
        if seen_utf16 == target_utf16 {
            return Some(byte_idx);
        }
        seen_utf16 += ch.len_utf16();
        if seen_utf16 > target_utf16 {
            return None; // Попадание внутрь суррогатной пары
        }
    }
    if seen_utf16 == target_utf16 {
        Some(source.len())
    } else {
        None
    }
}

fn byte_offset_to_line1(source: &str, byte_offset: usize) -> usize {
    let clamped = byte_offset.min(source.len());
    1 + source.as_bytes()[..clamped]
        .iter()
        .filter(|&&b| b == b'\n')
        .count()
}

#[must_use]
pub fn apply_checked_source_patch(
    source: &str,
    patch: &SourcePatchSpan,
    expected_digest: Option<&str>,
) -> CheckedSourcePatchResult {
    let eol = detect_document_line_ending(source);
    let before_digest = sha256_hex(source);

    if let Some(expected) = expected_digest
        && expected != before_digest
    {
        return CheckedSourcePatchResult {
            ok: false,
            next_source: source.to_owned(),
            line_ending: eol.to_owned(),
            before_digest: before_digest.clone(),
            after_digest: before_digest,
            byte_delta: 0,
            changed_start_line: 1,
            changed_end_line: 1,
            description_ru: patch.description_ru.clone(),
            inverse_patch: None,
            error_ru: Some(
                "Отклонён патч устаревшей ревизии исходника (несовпадение SHA-256 дайджеста)."
                    .to_owned(),
            ),
        };
    }

    if patch.end_offset < patch.start_offset {
        return CheckedSourcePatchResult {
            ok: false,
            next_source: source.to_owned(),
            line_ending: eol.to_owned(),
            before_digest: before_digest.clone(),
            after_digest: before_digest,
            byte_delta: 0,
            changed_start_line: 1,
            changed_end_line: 1,
            description_ru: patch.description_ru.clone(),
            inverse_patch: None,
            error_ru: Some(format!(
                "Обратный диапазон SourcePatch [{}..{}].",
                patch.start_offset, patch.end_offset
            )),
        };
    }

    let (Some(start_byte), Some(end_byte)) = (
        utf16_offset_to_utf8_byte(source, patch.start_offset),
        utf16_offset_to_utf8_byte(source, patch.end_offset),
    ) else {
        return CheckedSourcePatchResult {
            ok: false,
            next_source: source.to_owned(),
            line_ending: eol.to_owned(),
            before_digest: before_digest.clone(),
            after_digest: before_digest,
            byte_delta: 0,
            changed_start_line: 1,
            changed_end_line: 1,
            description_ru: patch.description_ru.clone(),
            inverse_patch: None,
            error_ru: Some(format!(
                "Диапазон UTF-16 [{}..{}] выходит за границы буфера.",
                patch.start_offset, patch.end_offset
            )),
        };
    };

    let old_slice = &source[start_byte..end_byte];
    let split_crlf = |offset: usize| {
        offset > 0
            && offset < source.len()
            && source.as_bytes()[offset - 1] == b'\r'
            && source.as_bytes()[offset] == b'\n'
    };
    if split_crlf(start_byte)
        || split_crlf(end_byte)
        || patch
            .expected_text
            .as_deref()
            .is_some_and(|expected| expected != old_slice)
    {
        return CheckedSourcePatchResult {
            ok: false,
            next_source: source.to_owned(),
            line_ending: eol.to_owned(),
            before_digest: before_digest.clone(),
            after_digest: before_digest,
            byte_delta: 0,
            changed_start_line: 1,
            changed_end_line: 1,
            description_ru: patch.description_ru.clone(),
            inverse_patch: None,
            error_ru: Some("Нарушена граница CRLF или ожидаемый фрагмент исходника.".to_owned()),
        };
    }
    let normalized_replacement =
        if patch.line_ending_policy == LineEndingPolicy::Exact || patch.replacement == old_slice {
            patch.replacement.clone()
        } else {
            normalize_fragment_eol(&patch.replacement, eol)
        };
    let replacement_utf16_len: usize = normalized_replacement.chars().map(char::len_utf16).sum();

    let mut next_source =
        String::with_capacity(source.len() - old_slice.len() + normalized_replacement.len());
    next_source.push_str(&source[..start_byte]);
    next_source.push_str(&normalized_replacement);
    next_source.push_str(&source[end_byte..]);

    let joins_crlf = |offset: usize| {
        offset > 0
            && offset < next_source.len()
            && next_source.as_bytes()[offset - 1] == b'\r'
            && next_source.as_bytes()[offset] == b'\n'
    };
    if joins_crlf(start_byte) || joins_crlf(start_byte + normalized_replacement.len()) {
        return CheckedSourcePatchResult {
            ok: false,
            next_source: source.to_owned(),
            line_ending: eol.to_owned(),
            before_digest: before_digest.clone(),
            after_digest: before_digest,
            byte_delta: 0,
            changed_start_line: 1,
            changed_end_line: 1,
            description_ru: patch.description_ru.clone(),
            inverse_patch: None,
            error_ru: Some("Правка образует CRLF на границе обратного патча.".to_owned()),
        };
    }

    let after_digest = sha256_hex(&next_source);
    let byte_delta = (next_source.len() as isize) - (source.len() as isize);
    let changed_start_line = byte_offset_to_line1(source, start_byte);
    let changed_end_line =
        byte_offset_to_line1(&next_source, start_byte + normalized_replacement.len());

    CheckedSourcePatchResult {
        ok: true,
        next_source,
        line_ending: eol.to_owned(),
        before_digest,
        after_digest,
        byte_delta,
        changed_start_line,
        changed_end_line,
        description_ru: patch.description_ru.clone(),
        inverse_patch: Some(SourcePatchSpan {
            start_offset: patch.start_offset,
            end_offset: patch.start_offset + replacement_utf16_len,
            replacement: old_slice.to_owned(),
            line_ending_policy: LineEndingPolicy::Exact,
            expected_text: Some(normalized_replacement.clone()),
            description_ru: format!("Отмена: {}", patch.description_ru),
        }),
        error_ru: None,
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiSpanPatchResult {
    pub ok: bool,
    pub next_source: String,
    pub line_ending: String,
    pub before_digest: String,
    pub after_digest: String,
    pub byte_delta: isize,
    pub changed_start_line: usize,
    pub changed_end_line: usize,
    pub inverse_patches: Vec<SourcePatchSpan>,
    pub error_ru: Option<String>,
}

/// Atomically applies strictly disjoint UTF-16 `SourcePatchSpan` items sorted descending.
/// Fails closed on stale SHA-256 digest, invalid/overlapping spans, expected-text mismatch,
/// or CRLF split/join violations; returns composite `inverse_patches` restoring exact bytes.
#[must_use]
pub fn apply_multi_span_checked_patch(
    source: &str,
    items: &[SourcePatchSpan],
    expected_digest: Option<&str>,
) -> MultiSpanPatchResult {
    let eol = detect_document_line_ending(source);
    let before_digest = sha256_hex(source);
    let fail = |msg: String| MultiSpanPatchResult {
        ok: false,
        next_source: source.to_owned(),
        line_ending: eol.to_owned(),
        before_digest: before_digest.clone(),
        after_digest: before_digest.clone(),
        byte_delta: 0,
        changed_start_line: 1,
        changed_end_line: 1,
        inverse_patches: Vec::new(),
        error_ru: Some(msg),
    };

    if let Some(expected) = expected_digest
        && expected != before_digest
    {
        return fail(
            "Отклонён мульти-патч устаревшей ревизии исходника (несовпадение SHA-256).".to_owned(),
        );
    }
    if items.is_empty() {
        return MultiSpanPatchResult {
            ok: true,
            next_source: source.to_owned(),
            line_ending: eol.to_owned(),
            before_digest: before_digest.clone(),
            after_digest: before_digest,
            byte_delta: 0,
            changed_start_line: 1,
            changed_end_line: 1,
            inverse_patches: Vec::new(),
            error_ru: None,
        };
    }

    struct ResolvedSpan<'a> {
        item: &'a SourcePatchSpan,
        start_byte: usize,
        end_byte: usize,
        norm_repl: String,
    }
    let mut resolved: Vec<ResolvedSpan<'_>> = Vec::with_capacity(items.len());
    for item in items {
        if item.end_offset < item.start_offset {
            return fail(format!(
                "Обратный диапазон SourcePatch [{}..{}].",
                item.start_offset, item.end_offset
            ));
        }
        let (Some(start_byte), Some(end_byte)) = (
            utf16_offset_to_utf8_byte(source, item.start_offset),
            utf16_offset_to_utf8_byte(source, item.end_offset),
        ) else {
            return fail(format!(
                "Диапазон UTF-16 [{}..{}] вне границ буфера.",
                item.start_offset, item.end_offset
            ));
        };
        let split_crlf = |off: usize| {
            off > 0
                && off < source.len()
                && source.as_bytes()[off - 1] == b'\r'
                && source.as_bytes()[off] == b'\n'
        };
        let old_slice = &source[start_byte..end_byte];
        if split_crlf(start_byte)
            || split_crlf(end_byte)
            || item
                .expected_text
                .as_deref()
                .is_some_and(|exp| exp != old_slice)
        {
            return fail("Нарушена граница CRLF или expectedText в мульти-патче.".to_owned());
        }
        let norm_repl = if item.line_ending_policy == LineEndingPolicy::Exact
            || item.replacement == old_slice
        {
            item.replacement.clone()
        } else {
            normalize_fragment_eol(&item.replacement, eol)
        };
        resolved.push(ResolvedSpan {
            item,
            start_byte,
            end_byte,
            norm_repl,
        });
    }

    // Check strict non-overlap in ascending order (allow empty+non-empty touch like TS; reject duplicate empty spans)
    resolved.sort_by_key(|r| (r.start_byte, r.end_byte));
    for pair in resolved.windows(2) {
        let both_empty_same = pair[0].start_byte == pair[0].end_byte
            && pair[1].start_byte == pair[1].end_byte
            && pair[0].start_byte == pair[1].start_byte;
        if pair[1].start_byte < pair[0].end_byte || both_empty_same {
            return fail("Пересекающиеся диапазоны в MultiSpanCheckedPatch.".to_owned());
        }
    }

    let first_start_byte = resolved.first().map(|r| r.start_byte).unwrap_or(0);
    let last_end_byte = resolved.last().map(|r| r.end_byte).unwrap_or(0);
    let changed_start_line = byte_offset_to_line1(source, first_start_byte);

    // Apply descending so byte offsets remain valid
    let mut next_source = source.to_owned();
    let mut shifts: Vec<(usize, usize, String, String, String)> =
        Vec::with_capacity(resolved.len());
    for r in resolved.iter().rev() {
        let old_slice = source[r.start_byte..r.end_byte].to_owned();
        next_source.replace_range(r.start_byte..r.end_byte, &r.norm_repl);
        let joins_crlf = |off: usize, buf: &str| {
            off > 0
                && off < buf.len()
                && buf.as_bytes()[off - 1] == b'\r'
                && buf.as_bytes()[off] == b'\n'
        };
        if joins_crlf(r.start_byte, &next_source)
            || joins_crlf(r.start_byte + r.norm_repl.len(), &next_source)
        {
            return fail("Мульти-патч образует CRLF на границе обратного патча.".to_owned());
        }
        shifts.push((
            r.item.start_offset,
            r.item.end_offset,
            old_slice,
            r.norm_repl.clone(),
            r.item.description_ru.clone(),
        ));
    }

    // Build inverse patches against the NEW buffer in ascending order
    shifts.reverse();
    let mut inverse_patches: Vec<SourcePatchSpan> = Vec::with_capacity(shifts.len());
    let mut delta_utf16: isize = 0;
    for (orig_start, orig_end, old_slice, norm_repl, desc) in shifts {
        let new_start = (orig_start as isize + delta_utf16) as usize;
        let repl_utf16_len = norm_repl.chars().map(char::len_utf16).sum::<usize>() as isize;
        let old_utf16_len = (orig_end - orig_start) as isize;
        let new_end = (new_start as isize + repl_utf16_len) as usize;
        inverse_patches.push(SourcePatchSpan {
            start_offset: new_start,
            end_offset: new_end,
            replacement: old_slice,
            line_ending_policy: LineEndingPolicy::Exact,
            expected_text: Some(norm_repl),
            description_ru: format!("Отмена: {desc}"),
        });
        delta_utf16 += repl_utf16_len - old_utf16_len;
    }

    let after_digest = sha256_hex(&next_source);
    let byte_delta = (next_source.len() as isize) - (source.len() as isize);
    let end_in_next = ((last_end_byte as isize) + byte_delta).max(0) as usize;
    let changed_end_line = byte_offset_to_line1(&next_source, end_in_next);

    MultiSpanPatchResult {
        ok: true,
        next_source,
        line_ending: eol.to_owned(),
        before_digest,
        after_digest,
        byte_delta,
        changed_start_line,
        changed_end_line,
        inverse_patches,
        error_ru: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_crlf_and_cyrillic_with_exact_inverse_undo() {
        let original = "% Кириллический заголовок\r\n\\documentclass[tikz]{standalone}\r\n\\begin{document}\r\n\\begin{tikzpicture}\r\n\\end{tikzpicture}\r\n\\end{document}\r\n";
        let needle = "\\end{tikzpicture}";
        let start_utf16: usize = original[..original.find(needle).unwrap()]
            .chars()
            .map(char::len_utf16)
            .sum();

        let patch = SourcePatchSpan {
            start_offset: start_utf16,
            end_offset: start_utf16,
            replacement: "  \\draw (0cm,0cm) to[R=$R_1$] (2.4cm,0cm);\n".to_owned(),
            description_ru: "Вставка резистора CircuiTikZ".to_owned(),
            line_ending_policy: LineEndingPolicy::Document,
            expected_text: Some(String::new()),
        };

        let applied = apply_checked_source_patch(original, &patch, None);
        assert!(applied.ok);
        assert!(applied.next_source.contains("\r\n"));
        assert!(!applied.next_source.contains("tikzarium:n1:"));

        let inverse = applied.inverse_patch.unwrap();
        let undone =
            apply_checked_source_patch(&applied.next_source, &inverse, Some(&applied.after_digest));
        assert!(undone.ok);
        assert_eq!(undone.next_source, original);
    }
}

#[cfg(test)]
mod shared_contract_tests {
    use super::*;
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        id: String,
        source: String,
        patch: SourcePatchSpan,
        expected_digest: Option<String>,
        accepted: bool,
        next_source: String,
        before_sha256: String,
        after_sha256: String,
    }
    #[test]
    fn shared_json_contract_matches_typescript_and_exact_undo() {
        let cases: Vec<Case> =
            serde_json::from_str(include_str!("../../tests/source-patch-contract-v1.json"))
                .unwrap();
        assert!(cases.len() >= 20);
        for c in cases {
            let actual =
                apply_checked_source_patch(&c.source, &c.patch, c.expected_digest.as_deref());
            assert_eq!(actual.ok, c.accepted, "{}: {:?}", c.id, actual.error_ru);
            assert_eq!(actual.next_source, c.next_source, "{} next", c.id);
            assert_eq!(actual.before_digest, c.before_sha256, "{} before", c.id);
            assert_eq!(actual.after_digest, c.after_sha256, "{} after", c.id);
            if c.accepted {
                let inverse = actual.inverse_patch.unwrap();
                assert_eq!(inverse.line_ending_policy, LineEndingPolicy::Exact);
                let undo = apply_checked_source_patch(
                    &actual.next_source,
                    &inverse,
                    Some(&actual.after_digest),
                );
                assert!(undo.ok, "{} inverse: {:?}", c.id, undo.error_ru);
                assert_eq!(
                    undo.next_source.as_bytes(),
                    c.source.as_bytes(),
                    "{} undo bytes",
                    c.id
                );
            } else {
                assert!(actual.inverse_patch.is_none());
            }
        }
    }
    #[test]
    fn malformed_or_unknown_wire_policy_is_rejected() {
        for policy in ["typo", "RAW", ""] {
            let v = serde_json::json!({"startOffset":0,"endOffset":0,"replacement":"","descriptionRu":"bad", "lineEndingPolicy":policy});
            assert!(serde_json::from_value::<SourcePatchSpan>(v).is_err());
        }
    }
}

#[cfg(test)]
mod shared_cst_contract_tests {
    use super::*;
    use tikzarium_extensions::tikz_cst::{
        EditabilityMode, TikzStatementKind, classify_token_editability, parse_tikz_cst,
        plan_clean_legacy_n1,
    };

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct CstCase {
        id: String,
        kind: String,
        #[serde(default)]
        source: Option<String>,
        #[serde(default)]
        expected_picture_count: Option<usize>,
        #[serde(default)]
        expected_opaque_count: Option<usize>,
        #[serde(default)]
        expected_refused_count: Option<usize>,
        #[serde(default)]
        expected_legacy_n1_count: Option<usize>,
        #[serde(default)]
        expected_statement_kinds: Option<Vec<String>>,
        #[serde(default)]
        token: Option<String>,
        #[serde(default)]
        expected_editability: Option<String>,
        #[serde(default)]
        patches: Option<Vec<SourcePatchSpan>>,
        #[serde(default)]
        expected_digest: Option<String>,
        #[serde(default)]
        accepted: Option<bool>,
        #[serde(default)]
        expected_next_source: Option<String>,
    }

    fn stmt_kind_tag(kind: &TikzStatementKind) -> &'static str {
        match kind {
            TikzStatementKind::ScopeBlock { .. } => "scope",
            TikzStatementKind::LayerBlock { .. } => "layer",
            TikzStatementKind::ForeachBlock { .. } => "foreach",
            TikzStatementKind::TikzMathBlock { .. } => "tikzmath",
            TikzStatementKind::AxisBlock { .. } => "axis",
            TikzStatementKind::PathStatement { .. } => "path",
            TikzStatementKind::NodeStatement { .. } => "node",
            TikzStatementKind::PackageStatement { .. } => "package",
            TikzStatementKind::OpaqueSpanNode { .. } => "opaque",
            TikzStatementKind::RefusedControlNode { .. } => "refused",
        }
    }

    fn editability_tag(mode: EditabilityMode) -> &'static str {
        match mode {
            EditabilityMode::FreeLiteral => "free-literal",
            EditabilityMode::ParametricVar => "parametric-var",
            EditabilityMode::RelationalOffset => "relational-offset",
            EditabilityMode::DerivedZeroDof => "derived-zero-dof",
        }
    }

    #[test]
    fn shared_tikz_cst_contract_matches_typescript_and_exact_undo() {
        let cases: Vec<CstCase> =
            serde_json::from_str(include_str!("../../tests/tikz-cst-patch-contract-v1.json"))
                .expect("parse tikz-cst-patch-contract-v1.json");
        assert!(cases.len() >= 25);

        for c in cases {
            match c.kind.as_str() {
                "cst-parse" => {
                    let src = c.source.as_deref().unwrap_or("");
                    let doc = parse_tikz_cst(src, 1)
                        .unwrap_or_else(|e| panic!("{} parse failed: {e}", c.id));
                    if let Some(exp) = c.expected_picture_count {
                        assert_eq!(doc.pictures.len(), exp, "{} pictures", c.id);
                    }
                    if let Some(exp) = c.expected_opaque_count {
                        assert_eq!(doc.opaque_count, exp, "{} opaque", c.id);
                    }
                    if let Some(exp) = c.expected_refused_count {
                        assert_eq!(doc.refused_count, exp, "{} refused", c.id);
                    }
                    if let Some(exp) = c.expected_legacy_n1_count {
                        assert_eq!(doc.legacy_n1_count, exp, "{} legacy_n1", c.id);
                    }
                    if let Some(exp_kinds) = c.expected_statement_kinds
                        && let Some(pic) = doc.pictures.first()
                    {
                        let actual: Vec<&str> = pic
                            .statements
                            .iter()
                            .map(|s| stmt_kind_tag(&s.kind))
                            .collect();
                        let expected: Vec<&str> = exp_kinds.iter().map(String::as_str).collect();
                        assert_eq!(actual, expected, "{} statement kinds", c.id);
                    }
                }
                "clean-n1" => {
                    let src = c.source.as_deref().unwrap_or("");
                    let plan = plan_clean_legacy_n1(src, 1);
                    assert!(plan.ok, "{} plan_clean_legacy_n1 refused", c.id);
                    let mut patched = src.to_owned();
                    let mut edits = plan.edits;
                    edits.sort_by_key(|e| std::cmp::Reverse((e.start_byte, e.end_byte)));
                    for e in edits {
                        assert_eq!(&patched[e.start_byte..e.end_byte], e.expected_old);
                        patched.replace_range(e.start_byte..e.end_byte, &e.replacement);
                    }
                    if let Some(exp) = c.expected_next_source {
                        assert_eq!(patched, exp, "{} clean-n1 next", c.id);
                    }
                }
                "editability" => {
                    let tok = c.token.as_deref().unwrap_or("");
                    let actual = editability_tag(classify_token_editability(tok));
                    if let Some(exp) = c.expected_editability {
                        assert_eq!(actual, exp, "{} editability for '{tok}'", c.id);
                    }
                }
                "multi-patch" => {
                    let src = c.source.as_deref().unwrap_or("");
                    let patches = c.patches.unwrap_or_default();
                    let res =
                        apply_multi_span_checked_patch(src, &patches, c.expected_digest.as_deref());
                    if let Some(acc) = c.accepted {
                        assert_eq!(res.ok, acc, "{}: {:?}", c.id, res.error_ru);
                    }
                    if res.ok {
                        if let Some(exp) = c.expected_next_source {
                            assert_eq!(res.next_source, exp, "{} multi-patch next", c.id);
                        }
                        if !res.inverse_patches.is_empty() {
                            let undo = apply_multi_span_checked_patch(
                                &res.next_source,
                                &res.inverse_patches,
                                Some(&res.after_digest),
                            );
                            assert!(undo.ok, "{} undo failed: {:?}", c.id, undo.error_ru);
                            assert_eq!(
                                undo.next_source.as_bytes(),
                                src.as_bytes(),
                                "{} undo bytes",
                                c.id
                            );
                        }
                    }
                }
                other => panic!("Unknown contract kind '{other}' in {}", c.id),
            }
        }
    }
}
