//! Zero-regex, O(N) byte-level TeX/TikZ scanner preserving exact UTF-8 byte offsets.

use crate::tikz_cst::model::{ByteSpan, MAX_GROUP_DEPTH};

const LEGACY_N1_PREFIX: &[u8] = b"% tikzarium:n1:";
pub(crate) const VERBATIM_ENVS: &[&str] = &["verbatim", "verbatim*", "lstlisting", "minted"];

/// Precomputed byte offsets of 1-based physical line starts (`\r\n` counts as one newline).
#[derive(Clone, Debug)]
pub(crate) struct LineIndex {
    line_starts: Vec<usize>,
    len: usize,
}

impl LineIndex {
    pub(crate) fn new(bytes: &[u8]) -> Self {
        let mut line_starts = vec![0];
        for (idx, &b) in bytes.iter().enumerate() {
            if b == b'\n' {
                line_starts.push(idx + 1);
            }
        }
        Self {
            line_starts,
            len: bytes.len(),
        }
    }

    /// Convert a byte offset into a 1-based physical line number.
    pub(crate) fn line_at(&self, byte_offset: usize) -> usize {
        let clamped = byte_offset.min(self.len);
        self.line_starts.partition_point(|&start| start <= clamped)
    }

    /// Build a `ByteSpan` covering `[start, end)`.
    pub(crate) fn span(&self, start: usize, end: usize) -> ByteSpan {
        let s = start.min(self.len);
        let e = end.max(s).min(self.len);
        let line_start = self.line_at(s);
        let last = if e > s { e - 1 } else { s };
        let line_end = self.line_at(last);
        ByteSpan {
            start: s,
            end: e,
            line_start,
            line_end,
        }
    }

    /// Return `(line_start, line_end_without_eol)` for a 1-based line number.
    pub(crate) fn line_bounds_no_eol(&self, bytes: &[u8], line_1based: usize) -> (usize, usize) {
        if line_1based == 0 || line_1based > self.line_starts.len() {
            return (self.len, self.len);
        }
        let start = self.line_starts[line_1based - 1];
        let mut end = self
            .line_starts
            .get(line_1based)
            .copied()
            .unwrap_or(self.len);
        while end > start && matches!(bytes[end - 1], b'\n' | b'\r') {
            end -= 1;
        }
        (start, end)
    }

    pub(crate) fn line_count(&self) -> usize {
        self.line_starts.len()
    }
}

/// Extracted byte ranges for `\node`, `\coordinate`, `\pic`, and `\matrix` statements.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NodeParts {
    pub name: Option<String>,
    pub options: Option<(usize, usize)>,
    pub at_coord: Option<(usize, usize)>,
    pub content: Option<(usize, usize)>,
}

/// Check backslash parity immediately before `pos` (`\%` => true, `\\%` => false).
#[must_use]
pub fn is_escaped(bytes: &[u8], pos: usize) -> bool {
    let mut backslashes = 0usize;
    let mut i = pos;
    while i > 0 && bytes[i - 1] == b'\\' {
        backslashes += 1;
        i -= 1;
    }
    backslashes % 2 == 1
}

/// Return byte length of a UTF-8 character starting at `bytes[pos]`.
fn utf8_char_len(bytes: &[u8], pos: usize) -> usize {
    let Some(&lead) = bytes.get(pos) else {
        return 0;
    };
    let len = if lead < 0x80 {
        1
    } else if lead & 0xE0 == 0xC0 {
        2
    } else if lead & 0xF0 == 0xE0 {
        3
    } else if lead & 0xF8 == 0xF0 {
        4
    } else {
        1
    };
    len.min(bytes.len() - pos)
}

/// Advance past a comment to the next `\n` (inclusive if present) or EOF.
#[must_use]
pub fn skip_comment_line(bytes: &[u8], mut pos: usize) -> usize {
    while pos < bytes.len() {
        let b = bytes[pos];
        pos += 1;
        if b == b'\n' {
            break;
        }
    }
    pos
}

/// Return index of the first `\r` or `\n` at or after `pos`, or `bytes.len()`.
#[must_use]
pub fn find_eol(bytes: &[u8], mut pos: usize) -> usize {
    while pos < bytes.len() && !matches!(bytes[pos], b'\r' | b'\n') {
        pos += 1;
    }
    pos
}

/// Skip ASCII inline spaces and tabs (`' '`, `'\t'`).
#[must_use]
pub fn skip_inline_ws(bytes: &[u8], mut pos: usize) -> usize {
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    pos
}

/// Skip ASCII whitespace and unescaped `%` comment lines.
#[must_use]
pub fn skip_ws_and_comments(bytes: &[u8], mut pos: usize) -> usize {
    while pos < bytes.len() {
        match bytes[pos] {
            b' ' | b'\t' | b'\r' | b'\n' | b'\x0c' => pos += 1,
            b'%' if !is_escaped(bytes, pos) => pos = skip_comment_line(bytes, pos),
            _ => break,
        }
    }
    pos
}

/// Read a TeX control sequence starting at `\` (`bytes[pos] == b'\\'`).
///
/// For alphabetic commands (`\draw`), returns `(b"draw", after_pos)`.
/// For single-symbol commands (`\%`, `\\`), returns that single UTF-8 char slice.
#[must_use]
pub fn read_control_seq(bytes: &[u8], pos: usize) -> Option<(&[u8], usize)> {
    if bytes.get(pos) != Some(&b'\\') {
        return None;
    }
    let start = pos + 1;
    let &first = bytes.get(start)?;
    if first.is_ascii_alphabetic() {
        let mut end = start + 1;
        while end < bytes.len() && bytes[end].is_ascii_alphabetic() {
            end += 1;
        }
        Some((&bytes[start..end], end))
    } else {
        let ch_len = utf8_char_len(bytes, start);
        let end = start + ch_len;
        Some((&bytes[start..end], end))
    }
}

/// Skip `\verb*?<delim>...<delim>` on a single physical line.
#[must_use]
pub fn skip_verb(bytes: &[u8], pos: usize) -> Option<usize> {
    let (name, mut cur) = read_control_seq(bytes, pos)?;
    if name != b"verb" {
        return None;
    }
    if bytes.get(cur) == Some(&b'*') {
        cur += 1;
    }
    let &first = bytes.get(cur)?;
    if matches!(first, b'\r' | b'\n') {
        return Some(cur);
    }
    let delim_len = utf8_char_len(bytes, cur);
    let delim = &bytes[cur..cur + delim_len];
    cur += delim_len;
    while cur < bytes.len() {
        if matches!(bytes[cur], b'\r' | b'\n') {
            return Some(cur);
        }
        if bytes[cur..].starts_with(delim) {
            return Some(cur + delim_len);
        }
        cur += utf8_char_len(bytes, cur);
    }
    Some(bytes.len())
}

/// Match `\begin{env_name}` at `pos`, returning `(env_name_bytes, after_brace)`.
#[must_use]
pub fn match_begin_env(bytes: &[u8], pos: usize) -> Option<(&[u8], usize)> {
    let (name, after_cmd) = read_control_seq(bytes, pos)?;
    if name != b"begin" {
        return None;
    }
    let open = skip_ws_and_comments(bytes, after_cmd);
    if bytes.get(open) != Some(&b'{') {
        return None;
    }
    let close = scan_balanced_braces(bytes, open)?;
    let inner = trim_ascii(&bytes[open + 1..close - 1]);
    if inner.is_empty() {
        return None;
    }
    Some((inner, close))
}

/// Match `\end{env_name}` at `pos`, returning `(env_name_bytes, after_brace)`.
#[must_use]
pub fn match_any_end_env(bytes: &[u8], pos: usize) -> Option<(&[u8], usize)> {
    let (name, after_cmd) = read_control_seq(bytes, pos)?;
    if name != b"end" {
        return None;
    }
    let open = skip_ws_and_comments(bytes, after_cmd);
    if bytes.get(open) != Some(&b'{') {
        return None;
    }
    let close = scan_balanced_braces(bytes, open)?;
    let inner = trim_ascii(&bytes[open + 1..close - 1]);
    if inner.is_empty() {
        return None;
    }
    Some((inner, close))
}

/// Match `\end{env_name}` for a specific environment name, returning `after_brace`.
#[must_use]
pub fn match_end_env(bytes: &[u8], pos: usize, env_name: &[u8]) -> Option<usize> {
    let (found, after) = match_any_end_env(bytes, pos)?;
    if found == env_name { Some(after) } else { None }
}

/// If `pos` starts a verbatim environment (`verbatim`, `verbatim*`, `lstlisting`, `minted`),
/// skip until its exact matching `\end{<name>}` (or EOF) and return `(env_name, end_pos)`.
#[must_use]
pub fn skip_verbatim_env(bytes: &[u8], pos: usize) -> Option<(&'static str, usize)> {
    let (env_bytes, mut cur) = match_begin_env(bytes, pos)?;
    let env_name = VERBATIM_ENVS
        .iter()
        .copied()
        .find(|known| known.as_bytes() == env_bytes)?;
    let needle = format!("\\end{{{env_name}}}");
    let needle_bytes = needle.as_bytes();
    while cur < bytes.len() {
        if bytes[cur..].starts_with(needle_bytes) {
            return Some((env_name, cur + needle_bytes.len()));
        }
        cur += 1;
    }
    Some((env_name, bytes.len()))
}

/// Check if `env_name` is a known literal/verbatim environment.
pub(crate) fn is_verbatim_env_name(env_name: &str) -> bool {
    VERBATIM_ENVS.contains(&env_name)
}

/// Scan balanced `{...}` starting at `start` (must be `b'{'`), returning `Err(depth)` if
/// nesting exceeds `MAX_GROUP_DEPTH`, or `Ok(None)` if unclosed.
pub(crate) fn scan_balanced_braces_checked(
    bytes: &[u8],
    start: usize,
) -> Result<Option<usize>, usize> {
    if bytes.get(start) != Some(&b'{') {
        return Ok(None);
    }
    let mut depth = 1usize;
    let mut pos = start + 1;
    while pos < bytes.len() {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            b'{' => {
                depth += 1;
                if depth > MAX_GROUP_DEPTH {
                    return Err(depth);
                }
            }
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Ok(Some(pos + 1));
                }
            }
            _ => {}
        }
        pos += 1;
    }
    Ok(None)
}

/// Scan balanced `{...}` starting at `start`, returning the index immediately after `}`.
#[must_use]
pub fn scan_balanced_braces(bytes: &[u8], start: usize) -> Option<usize> {
    scan_balanced_braces_checked(bytes, start).ok().flatten()
}

/// Scan balanced `[...]` starting at `start`, keeping nested `{...}` balanced so `]` inside
/// braces does not prematurely close the option list.
pub(crate) fn scan_balanced_brackets_checked(
    bytes: &[u8],
    start: usize,
) -> Result<Option<usize>, usize> {
    if bytes.get(start) != Some(&b'[') {
        return Ok(None);
    }
    let mut bracket_depth = 1usize;
    let mut brace_depth = 0usize;
    let mut pos = start + 1;
    while pos < bytes.len() {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            b'{' => {
                brace_depth += 1;
                if brace_depth + bracket_depth > MAX_GROUP_DEPTH {
                    return Err(brace_depth + bracket_depth);
                }
            }
            b'}' => {
                brace_depth = brace_depth.saturating_sub(1);
            }
            b'[' if brace_depth == 0 => {
                bracket_depth += 1;
                if bracket_depth + brace_depth > MAX_GROUP_DEPTH {
                    return Err(bracket_depth + brace_depth);
                }
            }
            b']' if brace_depth == 0 => {
                bracket_depth -= 1;
                if bracket_depth == 0 {
                    return Ok(Some(pos + 1));
                }
            }
            _ => {}
        }
        pos += 1;
    }
    Ok(None)
}

/// Scan balanced `[...]` starting at `start`, returning the index immediately after `]`.
#[must_use]
pub fn scan_balanced_brackets(bytes: &[u8], start: usize) -> Option<usize> {
    scan_balanced_brackets_checked(bytes, start).ok().flatten()
}

/// Scan balanced `(...)` starting at `start`, respecting nested `{...}` and `%` comments.
pub(crate) fn scan_balanced_parens_checked(
    bytes: &[u8],
    start: usize,
) -> Result<Option<usize>, usize> {
    if bytes.get(start) != Some(&b'(') {
        return Ok(None);
    }
    let mut paren_depth = 1usize;
    let mut brace_depth = 0usize;
    let mut pos = start + 1;
    while pos < bytes.len() {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            b'{' => {
                brace_depth += 1;
                if brace_depth + paren_depth > MAX_GROUP_DEPTH {
                    return Err(brace_depth + paren_depth);
                }
            }
            b'}' => {
                brace_depth = brace_depth.saturating_sub(1);
            }
            b'(' if brace_depth == 0 => {
                paren_depth += 1;
                if paren_depth + brace_depth > MAX_GROUP_DEPTH {
                    return Err(paren_depth + brace_depth);
                }
            }
            b')' if brace_depth == 0 => {
                paren_depth -= 1;
                if paren_depth == 0 {
                    return Ok(Some(pos + 1));
                }
            }
            _ => {}
        }
        pos += 1;
    }
    Ok(None)
}

/// Scan a TikZ statement from `start` to its terminating `;` at depth 0 (outside `{}`, `[]`, `$...$`,
/// comments, and `\verb`). Returns `None` at EOF, nesting overflow, or enclosing `\end{...}`.
#[must_use]
pub fn scan_statement_until_semicolon(bytes: &[u8], start: usize) -> Option<usize> {
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut in_math = false;
    let mut pos = start;
    while pos < bytes.len() {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if brace_depth == 0 && bracket_depth == 0 && !in_math {
                    if matches!(
                        match_any_end_env(bytes, pos),
                        Some((b"tikzpicture" | b"scope" | b"pgfonlayer" | b"document", _))
                    ) {
                        return None;
                    }
                    if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                        pos = after_verbatim;
                        continue;
                    }
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            b'$' if !is_escaped(bytes, pos) => {
                if bytes.get(pos + 1) == Some(&b'$') {
                    in_math = !in_math;
                    pos += 2;
                } else {
                    in_math = !in_math;
                    pos += 1;
                }
                continue;
            }
            b'{' => {
                brace_depth += 1;
                if brace_depth + bracket_depth > MAX_GROUP_DEPTH {
                    return None;
                }
            }
            b'}' => {
                brace_depth = brace_depth.saturating_sub(1);
            }
            b'[' if brace_depth == 0 => {
                bracket_depth += 1;
                if brace_depth + bracket_depth > MAX_GROUP_DEPTH {
                    return None;
                }
            }
            b']' if brace_depth == 0 => {
                bracket_depth = bracket_depth.saturating_sub(1);
            }
            b';' if brace_depth == 0 && bracket_depth == 0 && !in_math => {
                return Some(pos + 1);
            }
            _ => {}
        }
        pos += 1;
    }
    None
}

/// Detect a verified legacy ` % tikzarium:n1:<payload>` suffix on `[line_start, line_end)`.
///
/// Accepts either hexadecimal ID payloads (`[0-9a-fA-F]+`) or balanced legacy JSON arrays
/// (`[2,1,"...",{...}]`) occurring as an unescaped TeX comment at the end of the line.
#[must_use]
pub fn detect_legacy_n1_span(bytes: &[u8], line_start: usize, line_end: usize) -> Option<ByteSpan> {
    let end = line_end.min(bytes.len());
    let start = line_start.min(end);
    let mut line_no = 1usize;
    for &b in &bytes[..start] {
        if b == b'\n' {
            line_no += 1;
        }
    }
    detect_legacy_n1_span_with_line(bytes, start, end, line_no)
}

/// Fast O(line length) variant of [`detect_legacy_n1_span`] when `line_no` is already known.
pub(crate) fn detect_legacy_n1_span_with_line(
    bytes: &[u8],
    line_start: usize,
    line_end: usize,
    line_no: usize,
) -> Option<ByteSpan> {
    let mut eol = line_end.min(bytes.len());
    let start = line_start.min(eol);
    while eol > start && matches!(bytes[eol - 1], b'\r' | b'\n') {
        eol -= 1;
    }
    let mut pos = start;
    while pos < eol {
        match bytes[pos] {
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
            }
            b'%' if !is_escaped(bytes, pos) => {
                if pos > start
                    && bytes[pos - 1] == b' '
                    && bytes[pos..eol].starts_with(LEGACY_N1_PREFIX)
                {
                    let payload_start = pos + LEGACY_N1_PREFIX.len();
                    let payload_end = trim_right_inline_ws(bytes, payload_start, eol);
                    if payload_end > payload_start
                        && is_valid_legacy_n1_payload(&bytes[payload_start..payload_end])
                    {
                        return Some(ByteSpan {
                            start: pos - 1,
                            end: payload_end,
                            line_start: line_no,
                            line_end: line_no,
                        });
                    }
                }
                return None;
            }
            _ => pos += 1,
        }
    }
    None
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn is_valid_legacy_n1_payload(payload: &[u8]) -> bool {
    if payload.is_empty() || payload.len() > 24_000 || !payload.len().is_multiple_of(2) {
        return false;
    }
    let mut decoded = Vec::with_capacity(payload.len() / 2);
    for pair in payload.as_chunks::<2>().0 {
        let (Some(hi), Some(lo)) = (hex_nibble(pair[0]), hex_nibble(pair[1])) else {
            return false;
        };
        decoded.push((hi << 4) | lo);
    }
    let Ok(text) = std::str::from_utf8(&decoded) else {
        return false;
    };
    let trimmed = text.trim();
    if !(trimmed.starts_with('{') && trimmed.ends_with('}')) {
        return false;
    }
    parse_strict_legacy_n1_json_object(trimmed.as_bytes())
}

/// Minimal zero-dependency strict JSON validator checking schema-v1 legacy `n1` object shape:
/// `{ "schema": 1, "id": <number>, "tool": "<string>", "draft": { "values": { ... } } }`.
fn parse_strict_legacy_n1_json_object(bytes: &[u8]) -> bool {
    fn skip_ws(b: &[u8], mut i: usize) -> usize {
        while i < b.len() && matches!(b[i], b' ' | b'\t' | b'\r' | b'\n') {
            i += 1;
        }
        i
    }
    fn parse_str(b: &[u8], mut i: usize) -> Option<(String, usize)> {
        if b.get(i) != Some(&b'"') {
            return None;
        }
        i += 1;
        let mut out = String::new();
        while i < b.len() {
            match b[i] {
                b'"' => return Some((out, i + 1)),
                b'\\' => {
                    i += 1;
                    let esc = *b.get(i)?;
                    match esc {
                        b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => {
                            out.push(esc as char);
                            i += 1;
                        }
                        b'u' => {
                            if i + 4 >= b.len()
                                || !b[i + 1..i + 5].iter().all(u8::is_ascii_hexdigit)
                            {
                                return None;
                            }
                            out.push('?');
                            i += 5;
                        }
                        _ => return None,
                    }
                }
                c if c < 0x20 => return None,
                c => {
                    out.push(c as char);
                    i += 1;
                }
            }
        }
        None
    }
    fn skip_json_value(b: &[u8], i: usize, depth: usize) -> Option<usize> {
        if depth > MAX_GROUP_DEPTH {
            return None;
        }
        let i = skip_ws(b, i);
        match *b.get(i)? {
            b'"' => parse_str(b, i).map(|(_, next)| next),
            b'{' => {
                let mut cur = skip_ws(b, i + 1);
                if b.get(cur) == Some(&b'}') {
                    return Some(cur + 1);
                }
                loop {
                    let (_, after_key) = parse_str(b, cur)?;
                    cur = skip_ws(b, after_key);
                    if b.get(cur) != Some(&b':') {
                        return None;
                    }
                    cur = skip_json_value(b, cur + 1, depth + 1)?;
                    cur = skip_ws(b, cur);
                    match b.get(cur)? {
                        b',' => cur = skip_ws(b, cur + 1),
                        b'}' => return Some(cur + 1),
                        _ => return None,
                    }
                }
            }
            b'[' => {
                let mut cur = skip_ws(b, i + 1);
                if b.get(cur) == Some(&b']') {
                    return Some(cur + 1);
                }
                loop {
                    cur = skip_json_value(b, cur, depth + 1)?;
                    cur = skip_ws(b, cur);
                    match b.get(cur)? {
                        b',' => cur = skip_ws(b, cur + 1),
                        b']' => return Some(cur + 1),
                        _ => return None,
                    }
                }
            }
            b't' if b[i..].starts_with(b"true") => Some(i + 4),
            b'f' if b[i..].starts_with(b"false") => Some(i + 5),
            b'n' if b[i..].starts_with(b"null") => Some(i + 4),
            b'-' | b'0'..=b'9' => {
                let mut cur = i;
                if b[cur] == b'-' {
                    cur += 1;
                }
                let start = cur;
                while cur < b.len() && b[cur].is_ascii_digit() {
                    cur += 1;
                }
                if cur == start {
                    return None;
                }
                if b.get(cur) == Some(&b'.') {
                    cur += 1;
                    let fstart = cur;
                    while cur < b.len() && b[cur].is_ascii_digit() {
                        cur += 1;
                    }
                    if cur == fstart {
                        return None;
                    }
                }
                if matches!(b.get(cur), Some(b'e' | b'E')) {
                    cur += 1;
                    if matches!(b.get(cur), Some(b'+' | b'-')) {
                        cur += 1;
                    }
                    let estart = cur;
                    while cur < b.len() && b[cur].is_ascii_digit() {
                        cur += 1;
                    }
                    if cur == estart {
                        return None;
                    }
                }
                Some(cur)
            }
            _ => None,
        }
    }

    let mut cur = skip_ws(bytes, 0);
    if bytes.get(cur) != Some(&b'{') {
        return false;
    }
    cur = skip_ws(bytes, cur + 1);
    if bytes.get(cur) == Some(&b'}') {
        return false;
    }
    let mut has_schema_1 = false;
    let mut has_id = false;
    let mut has_tool = false;
    let mut has_draft_values = false;

    loop {
        let Some((key, after_key)) = parse_str(bytes, cur) else {
            return false;
        };
        cur = skip_ws(bytes, after_key);
        if bytes.get(cur) != Some(&b':') {
            return false;
        }
        let val_start = skip_ws(bytes, cur + 1);
        let Some(val_end) = skip_json_value(bytes, val_start, 1) else {
            return false;
        };
        let val_slice = &bytes[val_start..val_end];
        match key.as_str() {
            "schema" => has_schema_1 = val_slice == b"1",
            "id" => {
                has_id = val_slice
                    .first()
                    .is_some_and(|c| c.is_ascii_digit() || *c == b'-');
            }
            "tool" => has_tool = val_slice.first() == Some(&b'"'),
            "draft" if val_slice.first() == Some(&b'{') => {
                // Verify `draft.values` is a JSON object `{ ... }`.
                let mut dc = skip_ws(val_slice, 1);
                if val_slice.get(dc) != Some(&b'}') {
                    loop {
                        let Some((dk, after_dk)) = parse_str(val_slice, dc) else {
                            return false;
                        };
                        dc = skip_ws(val_slice, after_dk);
                        if val_slice.get(dc) != Some(&b':') {
                            return false;
                        }
                        let dv_start = skip_ws(val_slice, dc + 1);
                        let Some(dv_end) = skip_json_value(val_slice, dv_start, 2) else {
                            return false;
                        };
                        if dk == "values" && val_slice.get(dv_start) == Some(&b'{') {
                            has_draft_values = true;
                        }
                        dc = skip_ws(val_slice, dv_end);
                        match val_slice.get(dc) {
                            Some(b',') => dc = skip_ws(val_slice, dc + 1),
                            Some(b'}') => break,
                            _ => return false,
                        }
                    }
                }
            }
            _ => {}
        }
        cur = skip_ws(bytes, val_end);
        match bytes.get(cur) {
            Some(b',') => cur = skip_ws(bytes, cur + 1),
            Some(b'}') => {
                cur = skip_ws(bytes, cur + 1);
                break;
            }
            _ => return false,
        }
    }
    cur == bytes.len() && has_schema_1 && has_id && has_tool && has_draft_values
}

/// Detect the first Class C (lexer-destabilizing / unsafe) TeX control sequence in `[start, end)`.
///
/// Comments (`%`), `\verb`, and verbatim environments are skipped. Boundary checking ensures
/// commands like `\letterspace` or `\colorlet` do not match `\let`.
#[must_use]
pub fn detect_class_c_token(bytes: &[u8], start: usize, end: usize) -> Option<&'static str> {
    let limit = end.min(bytes.len());
    let mut pos = start.min(limit);
    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    if let Some(token) = classify_class_c_command(cmd, bytes, after_cmd, limit) {
                        return Some(token);
                    }
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            _ => {}
        }
        pos += 1;
    }
    None
}

/// Classify a control sequence name (without leading `\`) if it belongs to Class C.
pub(crate) fn classify_class_c_command(
    cmd: &[u8],
    bytes: &[u8],
    after_cmd: usize,
    limit: usize,
) -> Option<&'static str> {
    match cmd {
        b"catcode" => Some("\\catcode"),
        b"csname" => Some("\\csname"),
        b"endcsname" => Some("\\endcsname"),
        b"expandafter" => Some("\\expandafter"),
        b"noexpand" => Some("\\noexpand"),
        b"let" => Some("\\let"),
        b"futurelet" => Some("\\futurelet"),
        b"pgfextra" => Some("\\pgfextra"),
        b"write" => {
            let arg_pos = skip_inline_ws(bytes, after_cmd).min(limit);
            if bytes[arg_pos..limit].starts_with(b"18")
                && !bytes.get(arg_pos + 2).is_some_and(u8::is_ascii_digit)
            {
                Some("\\write18")
            } else {
                Some("\\write")
            }
        }
        b"ShellEscape" => Some("\\ShellEscape"),
        b"openin" => Some("\\openin"),
        b"openout" => Some("\\openout"),
        b"read" => Some("\\read"),
        b"immediate" => Some("\\immediate"),
        b"special" => Some("\\special"),
        b"tikzexternalize" => Some("\\tikzexternalize"),
        b"directlua" => Some("\\directlua"),
        b"latelua" => Some("\\latelua"),
        _ => None,
    }
}

/// Extract optional `[...]`, `(name)`, `at (...)`, and `{...}` spans from a node-like statement
/// starting immediately after `\node`, `\coordinate`, `\pic`, or `\matrix`.
#[must_use]
pub fn extract_node_name_and_at(bytes: &[u8], start: usize, end: usize) -> NodeParts {
    let limit = end.min(bytes.len());
    let mut pos = start.min(limit);
    let mut name: Option<String> = None;
    let mut options: Option<(usize, usize)> = None;
    let mut at_coord: Option<(usize, usize)> = None;
    let mut content: Option<(usize, usize)> = None;

    while pos < limit {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= limit {
            break;
        }
        match bytes[pos] {
            b'[' => match scan_balanced_brackets(bytes, pos) {
                Some(close) if close <= limit => {
                    if options.is_none() {
                        options = Some((pos, close));
                    }
                    pos = close;
                    continue;
                }
                _ => break,
            },
            b'(' => match scan_balanced_parens_checked(bytes, pos) {
                Ok(Some(close)) if close <= limit => {
                    if name.is_none() {
                        let raw = trim_ascii(&bytes[pos + 1..close - 1]);
                        if !raw.is_empty() {
                            name = std::str::from_utf8(raw).ok().map(str::to_owned);
                        }
                    }
                    pos = close;
                    continue;
                }
                _ => break,
            },
            b'{' => match scan_balanced_braces(bytes, pos) {
                Some(close) if close <= limit => {
                    if content.is_none() {
                        content = Some((pos, close));
                    }
                    pos = close;
                    continue;
                }
                _ => break,
            },
            b'a' if (pos == start
                || !matches!(
                    bytes[pos - 1],
                    b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'\\'
                ))
                && bytes[pos..limit].starts_with(b"at")
                && !bytes
                    .get(pos + 2)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') =>
            {
                let after_at = skip_ws_and_comments(bytes, pos + 2);
                match bytes
                    .get(after_at)
                    .filter(|&&b| b == b'(')
                    .and_then(|_| scan_balanced_parens_checked(bytes, after_at).ok().flatten())
                {
                    Some(close) if close <= limit => {
                        if at_coord.is_none() {
                            at_coord = Some((after_at, close));
                        }
                        pos = close;
                        continue;
                    }
                    _ => pos += 2,
                }
            }
            b';' => break,
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                } else if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                } else {
                    pos += 1;
                }
            }
            _ => {
                pos += 1;
            }
        }
    }

    NodeParts {
        name,
        options,
        at_coord,
        content,
    }
}

/// Detect unescaped `node`, `coordinate`, or `pic` keywords outside `{}`, `[]`, `$...$`,
/// comments, and `\verb` inside a path statement body.
#[must_use]
pub fn has_inline_node_in_path(bytes: &[u8], body_start: usize, body_end: usize) -> bool {
    let limit = body_end.min(bytes.len());
    let mut pos = body_start.min(limit);
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut in_math = false;

    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            b'$' if !is_escaped(bytes, pos) => {
                if bytes.get(pos + 1) == Some(&b'$') {
                    in_math = !in_math;
                    pos += 2;
                } else {
                    in_math = !in_math;
                    pos += 1;
                }
                continue;
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' if brace_depth == 0 => bracket_depth += 1,
            b']' if brace_depth == 0 => bracket_depth = bracket_depth.saturating_sub(1),
            b'n' | b'c' | b'p' if brace_depth == 0 && bracket_depth == 0 && !in_math => {
                let prev_ok = pos == body_start
                    || !matches!(
                        bytes[pos - 1],
                        b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'\\'
                    );
                if prev_ok {
                    for kw in [
                        b"node".as_slice(),
                        b"coordinate".as_slice(),
                        b"pic".as_slice(),
                    ] {
                        if bytes[pos..limit].starts_with(kw) {
                            let after = pos + kw.len();
                            let next_ok = after >= limit
                                || !matches!(
                                    bytes[after],
                                    b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_'
                                );
                            if next_ok {
                                return true;
                            }
                        }
                    }
                }
            }
            _ => {}
        }
        pos += 1;
    }
    false
}

/// Trim leading and trailing ASCII whitespace from a byte slice.
pub(crate) fn trim_ascii(mut slice: &[u8]) -> &[u8] {
    while let Some((&first, rest)) = slice.split_first() {
        if first.is_ascii_whitespace() {
            slice = rest;
        } else {
            break;
        }
    }
    while let Some((&last, rest)) = slice.split_last() {
        if last.is_ascii_whitespace() {
            slice = rest;
        } else {
            break;
        }
    }
    slice
}

fn trim_right_inline_ws(bytes: &[u8], start: usize, mut end: usize) -> usize {
    while end > start && matches!(bytes[end - 1], b' ' | b'\t') {
        end -= 1;
    }
    end
}
