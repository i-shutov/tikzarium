//! Lossless, zero-regex CST graph parser and surgical endpoint patcher for heterogeneous
//! multi-line TikZ path actions (`\path`, `\draw`, `\fill`, `\filldraw`, `\pattern`, `\shade`,
//! `\shadedraw`, `\clip`, `\useasboundingbox`).

use serde::{Deserialize, Serialize};

use crate::tikz_cst::lexer::{
    LineIndex, is_escaped, read_control_seq, scan_balanced_braces_checked,
    scan_balanced_brackets_checked, scan_balanced_parens_checked, skip_comment_line, skip_verb,
    skip_ws_and_comments,
};
use crate::tikz_cst::model::{ByteSpan, MAX_GROUP_DEPTH, sha256_hex};
use crate::tikz_cst::patch_planner::{CstPatchEdit, plan_span_replace};
use crate::tikz_cst::pgfkeys::{parse_pgfkeys_ast, strip_outer_braces};

/// Supported TikZ path command actions.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PathActionKind {
    Path,
    Draw,
    Fill,
    FillDraw,
    Pattern,
    Shade,
    ShadeDraw,
    Clip,
    UseAsBoundingBox,
}

/// Kind of inline decoration attached to a TikZ path.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum InlineDecorationKind {
    Node,
    Coordinate,
    Pic,
}

/// Inline `node`, `coordinate`, or `pic` decoration preserved verbatim across path edits.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InlinePathDecoration {
    pub kind: InlineDecorationKind,
    pub options_span: Option<ByteSpan>,
    pub name: Option<String>,
    pub content_span: Option<ByteSpan>,
    pub span: ByteSpan,
}

/// Individual TikZ path construction operation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PathSegmentKind {
    MoveTo {
        coord: String,
        coord_span: ByteSpan,
    },
    LineTo {
        coord: String,
        coord_span: ByteSpan,
    },
    HVTo {
        coord: String,
        coord_span: ByteSpan,
    },
    VHTo {
        coord: String,
        coord_span: ByteSpan,
    },
    BezierControls {
        c1: String,
        c1_span: ByteSpan,
        c2: Option<String>,
        c2_span: Option<ByteSpan>,
        end: String,
        end_span: ByteSpan,
    },
    ToCurve {
        options: Option<String>,
        options_span: Option<ByteSpan>,
        end: String,
        end_span: ByteSpan,
    },
    Rectangle {
        corner: String,
        corner_span: ByteSpan,
    },
    Circle {
        radius: String,
        radius_span: ByteSpan,
    },
    Ellipse {
        x_radius: String,
        y_radius: String,
        rotate: Option<String>,
        span: ByteSpan,
    },
    Arc {
        start_angle: Option<String>,
        end_angle: Option<String>,
        delta_angle: Option<String>,
        radius: Option<String>,
        x_radius: Option<String>,
        y_radius: Option<String>,
        span: ByteSpan,
    },
    Grid {
        options: Option<String>,
        corner: String,
        corner_span: ByteSpan,
    },
    Parabola {
        bend: Option<String>,
        end: String,
        end_span: ByteSpan,
    },
    SinCos {
        is_cos: bool,
        end: String,
        end_span: ByteSpan,
    },
    SvgPath {
        path_data: String,
        span: ByteSpan,
    },
    PlotSegment {
        options: Option<String>,
        body_raw: String,
        mode: String,
        span: ByteSpan,
    },
    EdgeSubpath {
        options: Option<String>,
        end: String,
        span: ByteSpan,
    },
    Cycle {
        span: ByteSpan,
    },
}

/// Single parsed path segment together with any inline decorations bound to it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PathSegment {
    pub kind: PathSegmentKind,
    pub span: ByteSpan,
    pub inline_nodes: Vec<InlinePathDecoration>,
}

/// Complete structured representation of one TikZ path statement.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PathActionGraph {
    pub action: PathActionKind,
    pub options_span: Option<ByteSpan>,
    pub preactions: Vec<String>,
    pub postactions: Vec<String>,
    pub segments: Vec<PathSegment>,
    pub span: ByteSpan,
}

fn shifted_span(
    lines: &LineIndex,
    base_offset: usize,
    start_line: usize,
    local_start: usize,
    local_end: usize,
) -> ByteSpan {
    let base_line = start_line.max(1);
    let raw = lines.span(local_start, local_end);
    let line_shift = base_line.saturating_sub(1);
    ByteSpan {
        start: base_offset + raw.start,
        end: base_offset + raw.end,
        line_start: raw.line_start + line_shift,
        line_end: raw.line_end + line_shift,
    }
}

fn match_action(cmd: &[u8]) -> Option<PathActionKind> {
    match cmd {
        b"path" => Some(PathActionKind::Path),
        b"draw" => Some(PathActionKind::Draw),
        b"fill" => Some(PathActionKind::Fill),
        b"filldraw" => Some(PathActionKind::FillDraw),
        b"pattern" => Some(PathActionKind::Pattern),
        b"shade" => Some(PathActionKind::Shade),
        b"shadedraw" => Some(PathActionKind::ShadeDraw),
        b"clip" => Some(PathActionKind::Clip),
        b"useasboundingbox" => Some(PathActionKind::UseAsBoundingBox),
        _ => None,
    }
}

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn match_keyword(bytes: &[u8], pos: usize, kw: &[u8]) -> Option<usize> {
    if !bytes.get(pos..)?.starts_with(kw) {
        return None;
    }
    if pos > 0 && (is_ident_byte(bytes[pos - 1]) || bytes[pos - 1] == b'\\') {
        return None;
    }
    let after = pos + kw.len();
    if bytes.get(after).is_some_and(|&b| is_ident_byte(b)) {
        return None;
    }
    Some(after)
}

fn match_inline_kind(bytes: &[u8], pos: usize) -> Option<(InlineDecorationKind, usize)> {
    if let Some(after) = match_keyword(bytes, pos, b"node") {
        Some((InlineDecorationKind::Node, after))
    } else if let Some(after) = match_keyword(bytes, pos, b"coordinate") {
        Some((InlineDecorationKind::Coordinate, after))
    } else {
        match_keyword(bytes, pos, b"pic").map(|after| (InlineDecorationKind::Pic, after))
    }
}

fn utf8_step(bytes: &[u8], pos: usize) -> usize {
    let Some(&lead) = bytes.get(pos) else {
        return pos;
    };
    let width = if lead < 0x80 {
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
    (pos + width).min(bytes.len())
}

/// Read a TikZ coordinate token starting at `pos`: `( ... )`, `+( ... )`, or `++( ... )`.
fn read_coord(bytes: &[u8], pos: usize) -> Option<(usize, usize)> {
    let mut paren_start = pos;
    if bytes.get(pos) == Some(&b'+') {
        if bytes.get(pos + 1) == Some(&b'+') {
            paren_start = skip_ws_and_comments(bytes, pos + 2);
        } else {
            paren_start = skip_ws_and_comments(bytes, pos + 1);
        }
    }
    if bytes.get(paren_start) != Some(&b'(') {
        return None;
    }
    let close = scan_balanced_parens_checked(bytes, paren_start)
        .ok()
        .flatten()?;
    Some((pos, close))
}

fn extract_pre_post_actions(
    stmt_src: &str,
    bracket_start: usize,
    bracket_end: usize,
    base_offset: usize,
    start_line: usize,
    preactions: &mut Vec<String>,
    postactions: &mut Vec<String>,
) {
    let Some(slice) = stmt_src.get(bracket_start..bracket_end) else {
        return;
    };
    let entries = parse_pgfkeys_ast(slice, base_offset + bracket_start, start_line);
    for entry in entries {
        if entry.key_name == "preaction" {
            if let Some(val) = entry.value_raw {
                let cleaned = strip_outer_braces(&val).to_owned();
                if !cleaned.is_empty() {
                    preactions.push(cleaned);
                }
            }
        } else if entry.key_name == "postaction"
            && let Some(val) = entry.value_raw
        {
            let cleaned = strip_outer_braces(&val).to_owned();
            if !cleaned.is_empty() {
                postactions.push(cleaned);
            }
        }
    }
}

fn parse_inline_decoration(
    stmt_src: &str,
    bytes: &[u8],
    lines: &LineIndex,
    base_offset: usize,
    start_line: usize,
    start: usize,
) -> Option<(InlinePathDecoration, usize)> {
    let (kind, mut pos) = match_inline_kind(bytes, start)?;
    let mut options_span: Option<ByteSpan> = None;
    let mut name: Option<String> = None;
    let mut content_span: Option<ByteSpan> = None;
    let mut last_end = pos;

    loop {
        let next_pos = skip_ws_and_comments(bytes, pos);
        if next_pos >= bytes.len() || bytes[next_pos] == b';' {
            break;
        }
        match bytes[next_pos] {
            b'[' if options_span.is_none() => {
                let close = scan_balanced_brackets_checked(bytes, next_pos)
                    .ok()
                    .flatten()?;
                options_span = Some(shifted_span(
                    lines,
                    base_offset,
                    start_line,
                    next_pos,
                    close,
                ));
                pos = close;
                last_end = close;
            }
            b'(' if name.is_none() => {
                let close = scan_balanced_parens_checked(bytes, next_pos)
                    .ok()
                    .flatten()?;
                if let Some(inner) = stmt_src.get(next_pos + 1..close - 1) {
                    let trimmed = inner.trim();
                    if !trimmed.is_empty() {
                        name = Some(trimmed.to_owned());
                    }
                }
                pos = close;
                last_end = close;
            }
            b'a' if match_keyword(bytes, next_pos, b"at").is_some() => {
                let after_at = skip_ws_and_comments(bytes, next_pos + 2);
                if let Some((_, coord_end)) = read_coord(bytes, after_at) {
                    pos = coord_end;
                    last_end = coord_end;
                } else {
                    break;
                }
            }
            b'{' if kind != InlineDecorationKind::Coordinate => {
                let close = scan_balanced_braces_checked(bytes, next_pos)
                    .ok()
                    .flatten()?;
                content_span = Some(shifted_span(
                    lines,
                    base_offset,
                    start_line,
                    next_pos,
                    close,
                ));
                last_end = close;
                pos = close;
                // Content braces terminate inline `node`/`pic` so any following `(coord)`
                // continues the enclosing path operator.
                break;
            }
            _ => break,
        }
    }

    let decoration = InlinePathDecoration {
        kind,
        options_span,
        name,
        content_span,
        span: shifted_span(lines, base_offset, start_line, start, last_end),
    };
    Some((decoration, pos))
}

fn collect_inline_decorations(
    stmt_src: &str,
    bytes: &[u8],
    lines: &LineIndex,
    base_offset: usize,
    start_line: usize,
    mut pos: usize,
    out: &mut Vec<InlinePathDecoration>,
) -> usize {
    loop {
        let next = skip_ws_and_comments(bytes, pos);
        if next >= bytes.len() || bytes[next] == b';' {
            return next;
        }
        if let Some((dec, after)) =
            parse_inline_decoration(stmt_src, bytes, lines, base_offset, start_line, next)
        {
            out.push(dec);
            pos = after;
        } else {
            return next;
        }
    }
}

/// Split `s` on the first top-level occurrence of keyword `kw` outside `{}`, `[]`, `()`.
fn split_top_level_keyword<'a>(s: &'a str, kw: &str) -> Option<(&'a str, &'a str)> {
    let bytes = s.as_bytes();
    let kw_bytes = kw.as_bytes();
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if !is_escaped(bytes, i) => {
                i = skip_comment_line(bytes, i);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, i) {
                    i = after_verb;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, i) {
                    i = after_cmd;
                    continue;
                }
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' if brace_depth == 0 => bracket_depth += 1,
            b']' if brace_depth == 0 => bracket_depth = bracket_depth.saturating_sub(1),
            b'(' if brace_depth == 0 && bracket_depth == 0 => paren_depth += 1,
            b')' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth = paren_depth.saturating_sub(1);
            }
            _ => {
                if brace_depth == 0
                    && bracket_depth == 0
                    && paren_depth == 0
                    && let Some(after) = match_keyword(bytes, i, kw_bytes)
                {
                    let left = s.get(..i)?.trim();
                    let right = s.get(after..)?.trim();
                    return Some((left, right));
                }
            }
        }
        i += 1;
    }
    None
}

/// Split `s` on top-level `:` characters outside `{}`, `[]`, `()`.
fn split_top_level_colons(s: &str) -> Vec<&str> {
    let bytes = s.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if !is_escaped(bytes, i) => {
                i = skip_comment_line(bytes, i);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, i) {
                    i = after_verb;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, i) {
                    i = after_cmd;
                    continue;
                }
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' if brace_depth == 0 => bracket_depth += 1,
            b']' if brace_depth == 0 => bracket_depth = bracket_depth.saturating_sub(1),
            b'(' if brace_depth == 0 && bracket_depth == 0 => paren_depth += 1,
            b')' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth = paren_depth.saturating_sub(1);
            }
            b':' if brace_depth == 0 && bracket_depth == 0 && paren_depth == 0 => {
                if let Some(part) = s.get(start..i) {
                    parts.push(part.trim());
                }
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    if let Some(tail) = s.get(start..) {
        parts.push(tail.trim());
    }
    parts
}

fn trimmed_inner_range(stmt_src: &str, start: usize, end: usize) -> (usize, usize) {
    let bytes = stmt_src.as_bytes();
    let mut s = start.min(end);
    let mut e = end.min(bytes.len());
    while s < e && bytes[s].is_ascii_whitespace() {
        s += 1;
    }
    while e > s && bytes[e - 1].is_ascii_whitespace() {
        e -= 1;
    }
    (s, e)
}

fn check_nesting_limit(bytes: &[u8]) -> bool {
    let mut depth = 0usize;
    let mut pos = 0usize;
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
            }
            b'{' | b'[' | b'(' => {
                depth += 1;
                if depth > MAX_GROUP_DEPTH {
                    return false;
                }
            }
            b'}' | b']' | b')' => {
                depth = depth.saturating_sub(1);
            }
            _ => {}
        }
        pos += 1;
    }
    true
}

/// Parse one TikZ path statement into a lossless [`PathActionGraph`].
///
/// `base_offset` is the UTF-8 byte offset of `stmt_src` within the full document, and `start_line`
/// is its 1-based physical starting line. Returns `None` if `stmt_src` does not begin with a
/// supported path action or exceeds `MAX_GROUP_DEPTH`.
#[must_use]
pub fn parse_path_action_graph(
    stmt_src: &str,
    base_offset: usize,
    start_line: usize,
) -> Option<PathActionGraph> {
    let bytes = stmt_src.as_bytes();
    if !check_nesting_limit(bytes) {
        return None;
    }
    let lines = LineIndex::new(bytes);

    let cmd_start = skip_ws_and_comments(bytes, 0);
    let (cmd_name, after_cmd) = read_control_seq(bytes, cmd_start)?;
    let action = match_action(cmd_name)?;

    let mut pos = after_cmd;
    let mut options_span: Option<ByteSpan> = None;
    let mut preactions = Vec::new();
    let mut postactions = Vec::new();

    // Parse leading option bracket blocks, recording the first as `options_span` and gathering
    // any `preaction` / `postaction` entries across consecutive option blocks.
    loop {
        let next = skip_ws_and_comments(bytes, pos);
        if bytes.get(next) == Some(&b'[') {
            let close = scan_balanced_brackets_checked(bytes, next).ok().flatten()?;
            if options_span.is_none() {
                options_span = Some(shifted_span(&lines, base_offset, start_line, next, close));
            }
            extract_pre_post_actions(
                stmt_src,
                next,
                close,
                base_offset,
                start_line,
                &mut preactions,
                &mut postactions,
            );
            pos = close;
        } else {
            pos = next;
            break;
        }
    }

    // A leading control word can expand to the entire path.
    if read_control_seq(bytes, pos).is_some() {
        return None;
    }
    let mut segments: Vec<PathSegment> = Vec::new();
    let mut pending_decorations: Vec<InlinePathDecoration> = Vec::new();
    let mut stmt_end = pos;

    while pos < bytes.len() {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= bytes.len() {
            break;
        }
        if bytes[pos] == b';' {
            stmt_end = pos + 1;
            break;
        }

        // Inline decorations attached to the preceding segment (or pending before the first).
        if let Some((dec, after)) =
            parse_inline_decoration(stmt_src, bytes, &lines, base_offset, start_line, pos)
        {
            if let Some(last) = segments.last_mut() {
                last.inline_nodes.push(dec);
            } else {
                pending_decorations.push(dec);
            }
            pos = after;
            stmt_end = after;
            continue;
        }

        // Line-to (`--`) or `-- cycle`.
        if bytes[pos..].starts_with(b"--") {
            let op_start = pos;
            let mut inline_nodes = std::mem::take(&mut pending_decorations);
            let cur = collect_inline_decorations(
                stmt_src,
                bytes,
                &lines,
                base_offset,
                start_line,
                pos + 2,
                &mut inline_nodes,
            );
            if let Some(after_cycle) = match_keyword(bytes, cur, b"cycle") {
                segments.push(PathSegment {
                    kind: PathSegmentKind::Cycle {
                        span: shifted_span(&lines, base_offset, start_line, op_start, after_cycle),
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, after_cycle),
                    inline_nodes,
                });
                pos = after_cycle;
                stmt_end = after_cycle;
                continue;
            }
            if let Some((cs, ce)) = read_coord(bytes, cur) {
                let coord = stmt_src.get(cs..ce)?.to_owned();
                let coord_span = shifted_span(&lines, base_offset, start_line, cs, ce);
                segments.push(PathSegment {
                    kind: PathSegmentKind::LineTo { coord, coord_span },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ce),
                    inline_nodes,
                });
                pos = ce;
                stmt_end = ce;
                continue;
            }
            pos += 2;
            continue;
        }

        // Horizontal-then-vertical (`-|`).
        if bytes[pos..].starts_with(b"-|") {
            let op_start = pos;
            let mut inline_nodes = std::mem::take(&mut pending_decorations);
            let cur = collect_inline_decorations(
                stmt_src,
                bytes,
                &lines,
                base_offset,
                start_line,
                pos + 2,
                &mut inline_nodes,
            );
            if let Some((cs, ce)) = read_coord(bytes, cur) {
                let coord = stmt_src.get(cs..ce)?.to_owned();
                let coord_span = shifted_span(&lines, base_offset, start_line, cs, ce);
                segments.push(PathSegment {
                    kind: PathSegmentKind::HVTo { coord, coord_span },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ce),
                    inline_nodes,
                });
                pos = ce;
                stmt_end = ce;
                continue;
            }
            pos += 2;
            continue;
        }

        // Vertical-then-horizontal (`|-`).
        if bytes[pos..].starts_with(b"|-") {
            let op_start = pos;
            let mut inline_nodes = std::mem::take(&mut pending_decorations);
            let cur = collect_inline_decorations(
                stmt_src,
                bytes,
                &lines,
                base_offset,
                start_line,
                pos + 2,
                &mut inline_nodes,
            );
            if let Some((cs, ce)) = read_coord(bytes, cur) {
                let coord = stmt_src.get(cs..ce)?.to_owned();
                let coord_span = shifted_span(&lines, base_offset, start_line, cs, ce);
                segments.push(PathSegment {
                    kind: PathSegmentKind::VHTo { coord, coord_span },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ce),
                    inline_nodes,
                });
                pos = ce;
                stmt_end = ce;
                continue;
            }
            pos += 2;
            continue;
        }

        // Cubic/quadratic Bezier (`.. controls (c1) [and (c2)] .. (end)`).
        if bytes[pos..].starts_with(b"..") {
            let op_start = pos;
            let after_dots = skip_ws_and_comments(bytes, pos + 2);
            if let Some(after_ctrl) = match_keyword(bytes, after_dots, b"controls") {
                let c1_pos = skip_ws_and_comments(bytes, after_ctrl);
                if let Some((c1s, c1e)) = read_coord(bytes, c1_pos) {
                    let c1 = stmt_src.get(c1s..c1e)?.to_owned();
                    let c1_span = shifted_span(&lines, base_offset, start_line, c1s, c1e);
                    let mut cur = skip_ws_and_comments(bytes, c1e);
                    let mut c2 = None;
                    let mut c2_span = None;
                    if let Some(after_and) = match_keyword(bytes, cur, b"and") {
                        let c2_pos = skip_ws_and_comments(bytes, after_and);
                        if let Some((c2s, c2e)) = read_coord(bytes, c2_pos) {
                            c2 = stmt_src.get(c2s..c2e).map(str::to_owned);
                            c2_span = Some(shifted_span(&lines, base_offset, start_line, c2s, c2e));
                            cur = skip_ws_and_comments(bytes, c2e);
                        }
                    }
                    if bytes[cur..].starts_with(b"..") {
                        let mut inline_nodes = std::mem::take(&mut pending_decorations);
                        let end_pos = collect_inline_decorations(
                            stmt_src,
                            bytes,
                            &lines,
                            base_offset,
                            start_line,
                            cur + 2,
                            &mut inline_nodes,
                        );
                        if let Some((es, ee)) = read_coord(bytes, end_pos) {
                            let end = stmt_src.get(es..ee)?.to_owned();
                            let end_span = shifted_span(&lines, base_offset, start_line, es, ee);
                            segments.push(PathSegment {
                                kind: PathSegmentKind::BezierControls {
                                    c1,
                                    c1_span,
                                    c2,
                                    c2_span,
                                    end,
                                    end_span,
                                },
                                span: shifted_span(&lines, base_offset, start_line, op_start, ee),
                                inline_nodes,
                            });
                            pos = ee;
                            stmt_end = ee;
                            continue;
                        }
                    }
                }
            }
            pos += 2;
            continue;
        }

        // `to[options] (end)`
        if let Some(after_to) = match_keyword(bytes, pos, b"to") {
            let op_start = pos;
            let mut cur = skip_ws_and_comments(bytes, after_to);
            let mut options = None;
            let mut options_span = None;
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                options = stmt_src.get(cur..close).map(str::to_owned);
                options_span = Some(shifted_span(&lines, base_offset, start_line, cur, close));
                cur = close;
            }
            let mut inline_nodes = std::mem::take(&mut pending_decorations);
            cur = collect_inline_decorations(
                stmt_src,
                bytes,
                &lines,
                base_offset,
                start_line,
                cur,
                &mut inline_nodes,
            );
            if let Some((es, ee)) = read_coord(bytes, cur) {
                let end = stmt_src.get(es..ee)?.to_owned();
                let end_span = shifted_span(&lines, base_offset, start_line, es, ee);
                segments.push(PathSegment {
                    kind: PathSegmentKind::ToCurve {
                        options,
                        options_span,
                        end,
                        end_span,
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ee),
                    inline_nodes,
                });
                pos = ee;
                stmt_end = ee;
                continue;
            }
            pos = after_to;
            continue;
        }

        // `edge[options] (end)`
        if let Some(after_edge) = match_keyword(bytes, pos, b"edge") {
            let op_start = pos;
            let mut cur = skip_ws_and_comments(bytes, after_edge);
            let mut options = None;
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                options = stmt_src.get(cur..close).map(str::to_owned);
                cur = close;
            }
            let mut inline_nodes = std::mem::take(&mut pending_decorations);
            cur = collect_inline_decorations(
                stmt_src,
                bytes,
                &lines,
                base_offset,
                start_line,
                cur,
                &mut inline_nodes,
            );
            if let Some((es, ee)) = read_coord(bytes, cur) {
                let end = stmt_src.get(es..ee)?.to_owned();
                let span = shifted_span(&lines, base_offset, start_line, op_start, ee);
                segments.push(PathSegment {
                    kind: PathSegmentKind::EdgeSubpath {
                        options,
                        end,
                        span: span.clone(),
                    },
                    span,
                    inline_nodes,
                });
                pos = ee;
                stmt_end = ee;
                continue;
            }
            pos = after_edge;
            continue;
        }

        // `rectangle (corner)`
        if let Some(after_rect) = match_keyword(bytes, pos, b"rectangle") {
            let op_start = pos;
            let mut cur = skip_ws_and_comments(bytes, after_rect);
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                cur = skip_ws_and_comments(bytes, close);
            }
            if let Some((cs, ce)) = read_coord(bytes, cur) {
                let corner = stmt_src.get(cs..ce)?.to_owned();
                let corner_span = shifted_span(&lines, base_offset, start_line, cs, ce);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Rectangle {
                        corner,
                        corner_span,
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ce),
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = ce;
                stmt_end = ce;
                continue;
            }
            pos = after_rect;
            continue;
        }

        // `circle [radius=r]` or legacy `circle (r)`
        if let Some(after_circle) = match_keyword(bytes, pos, b"circle") {
            let op_start = pos;
            let cur = skip_ws_and_comments(bytes, after_circle);
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                let entries = parse_pgfkeys_ast(
                    stmt_src.get(cur..close)?,
                    base_offset + cur,
                    lines.line_at(cur) + start_line.saturating_sub(1),
                );
                let mut radius = String::new();
                let mut radius_span = shifted_span(&lines, base_offset, start_line, cur, close);
                for entry in entries {
                    if (entry.key_name == "radius" || entry.key_name == "x radius")
                        && let Some(val) = entry.value_raw
                    {
                        radius = val.trim().to_owned();
                        if let Some(vspan) = entry.value_span {
                            radius_span = vspan;
                        }
                        break;
                    }
                }
                segments.push(PathSegment {
                    kind: PathSegmentKind::Circle {
                        radius,
                        radius_span,
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, close),
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = close;
                stmt_end = close;
                continue;
            }
            if bytes.get(cur) == Some(&b'(')
                && let Some(close) = scan_balanced_parens_checked(bytes, cur).ok().flatten()
            {
                let (is, ie) = trimmed_inner_range(stmt_src, cur + 1, close - 1);
                let radius = stmt_src.get(is..ie)?.to_owned();
                let radius_span = shifted_span(&lines, base_offset, start_line, is, ie);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Circle {
                        radius,
                        radius_span,
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, close),
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = close;
                stmt_end = close;
                continue;
            }
            pos = after_circle;
            continue;
        }

        // `ellipse [x radius=..., y radius=..., rotate=...]` or `(xr and yr)`
        if let Some(after_ellipse) = match_keyword(bytes, pos, b"ellipse") {
            let op_start = pos;
            let cur = skip_ws_and_comments(bytes, after_ellipse);
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                let entries = parse_pgfkeys_ast(
                    stmt_src.get(cur..close)?,
                    base_offset + cur,
                    lines.line_at(cur) + start_line.saturating_sub(1),
                );
                let mut x_radius = String::new();
                let mut y_radius = String::new();
                let mut rotate = None;
                for entry in entries {
                    if entry.handler.is_some() {
                        continue;
                    }
                    match entry.key_name.as_str() {
                        "radius" => {
                            x_radius = entry.value_raw.unwrap_or_default();
                            y_radius = x_radius.clone();
                        }
                        "x radius" => x_radius = entry.value_raw.unwrap_or_default(),
                        "y radius" => y_radius = entry.value_raw.unwrap_or_default(),
                        "rotate" => rotate = entry.value_raw,
                        _ => {}
                    }
                }
                let span = shifted_span(&lines, base_offset, start_line, op_start, close);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Ellipse {
                        x_radius,
                        y_radius,
                        rotate,
                        span: span.clone(),
                    },
                    span,
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = close;
                stmt_end = close;
                continue;
            }
            if bytes.get(cur) == Some(&b'(')
                && let Some(close) = scan_balanced_parens_checked(bytes, cur).ok().flatten()
            {
                let inner = stmt_src.get(cur + 1..close - 1)?.trim();
                let (xr, yr) = split_top_level_keyword(inner, "and").unwrap_or((inner, ""));
                let span = shifted_span(&lines, base_offset, start_line, op_start, close);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Ellipse {
                        x_radius: xr.to_owned(),
                        y_radius: yr.to_owned(),
                        rotate: None,
                        span: span.clone(),
                    },
                    span,
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = close;
                stmt_end = close;
                continue;
            }
            pos = after_ellipse;
            continue;
        }

        // `arc [start angle=..., end angle=..., delta angle=..., radius=..., x radius=..., y radius=...]`
        // or legacy `arc (start:end:radius)` / `arc (start:end:xr and yr)`.
        if let Some(after_arc) = match_keyword(bytes, pos, b"arc") {
            let op_start = pos;
            let cur = skip_ws_and_comments(bytes, after_arc);
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                let entries = parse_pgfkeys_ast(
                    stmt_src.get(cur..close)?,
                    base_offset + cur,
                    lines.line_at(cur) + start_line.saturating_sub(1),
                );
                let mut start_angle = None;
                let mut end_angle = None;
                let mut delta_angle = None;
                let mut radius = None;
                let mut x_radius = None;
                let mut y_radius = None;
                for entry in entries {
                    match entry.key_name.as_str() {
                        "start angle" => start_angle = entry.value_raw,
                        "end angle" => end_angle = entry.value_raw,
                        "delta angle" => delta_angle = entry.value_raw,
                        "radius" => radius = entry.value_raw,
                        "x radius" => x_radius = entry.value_raw,
                        "y radius" => y_radius = entry.value_raw,
                        _ => {}
                    }
                }
                let span = shifted_span(&lines, base_offset, start_line, op_start, close);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Arc {
                        start_angle,
                        end_angle,
                        delta_angle,
                        radius,
                        x_radius,
                        y_radius,
                        span: span.clone(),
                    },
                    span,
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = close;
                stmt_end = close;
                continue;
            }
            if bytes.get(cur) == Some(&b'(')
                && let Some(close) = scan_balanced_parens_checked(bytes, cur).ok().flatten()
            {
                let inner = stmt_src.get(cur + 1..close - 1)?.trim();
                let parts = split_top_level_colons(inner);
                let start_angle = parts
                    .first()
                    .filter(|s| !s.is_empty())
                    .map(|s| (*s).to_owned());
                let end_angle = parts
                    .get(1)
                    .filter(|s| !s.is_empty())
                    .map(|s| (*s).to_owned());
                let mut radius = None;
                let mut x_radius = None;
                let mut y_radius = None;
                if let Some(rad_part) = parts.get(2).filter(|s| !s.is_empty()) {
                    if let Some((xr, yr)) = split_top_level_keyword(rad_part, "and") {
                        x_radius = Some(xr.to_owned());
                        y_radius = Some(yr.to_owned());
                    } else {
                        radius = Some((*rad_part).to_owned());
                    }
                }
                let span = shifted_span(&lines, base_offset, start_line, op_start, close);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Arc {
                        start_angle,
                        end_angle,
                        delta_angle: None,
                        radius,
                        x_radius,
                        y_radius,
                        span: span.clone(),
                    },
                    span,
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = close;
                stmt_end = close;
                continue;
            }
            pos = after_arc;
            continue;
        }

        // `grid [options] (corner)`
        if let Some(after_grid) = match_keyword(bytes, pos, b"grid") {
            let op_start = pos;
            let mut cur = skip_ws_and_comments(bytes, after_grid);
            let mut options = None;
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                options = stmt_src.get(cur..close).map(str::to_owned);
                cur = skip_ws_and_comments(bytes, close);
            }
            if let Some((cs, ce)) = read_coord(bytes, cur) {
                let corner = stmt_src.get(cs..ce)?.to_owned();
                let corner_span = shifted_span(&lines, base_offset, start_line, cs, ce);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Grid {
                        options,
                        corner,
                        corner_span,
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ce),
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = ce;
                stmt_end = ce;
                continue;
            }
            pos = after_grid;
            continue;
        }

        // `parabola [options] [bend (b)] (end)`
        if let Some(after_parabola) = match_keyword(bytes, pos, b"parabola") {
            let op_start = pos;
            let mut cur = skip_ws_and_comments(bytes, after_parabola);
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                cur = skip_ws_and_comments(bytes, close);
            }
            let mut bend = None;
            if let Some(after_bend) = match_keyword(bytes, cur, b"bend") {
                let bend_pos = skip_ws_and_comments(bytes, after_bend);
                if let Some((bs, be)) = read_coord(bytes, bend_pos) {
                    bend = stmt_src.get(bs..be).map(str::to_owned);
                    cur = skip_ws_and_comments(bytes, be);
                } else {
                    cur = bend_pos;
                }
            }
            let mut inline_nodes = std::mem::take(&mut pending_decorations);
            cur = collect_inline_decorations(
                stmt_src,
                bytes,
                &lines,
                base_offset,
                start_line,
                cur,
                &mut inline_nodes,
            );
            if let Some((es, ee)) = read_coord(bytes, cur) {
                let end = stmt_src.get(es..ee)?.to_owned();
                let end_span = shifted_span(&lines, base_offset, start_line, es, ee);
                segments.push(PathSegment {
                    kind: PathSegmentKind::Parabola {
                        bend,
                        end,
                        end_span,
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ee),
                    inline_nodes,
                });
                pos = ee;
                stmt_end = ee;
                continue;
            }
            pos = after_parabola;
            continue;
        }

        // `sin (end)` / `cos (end)`
        let sin_cos = match_keyword(bytes, pos, b"sin")
            .map(|after| (false, after))
            .or_else(|| match_keyword(bytes, pos, b"cos").map(|after| (true, after)));
        if let Some((is_cos, after_kw)) = sin_cos {
            let op_start = pos;
            let mut inline_nodes = std::mem::take(&mut pending_decorations);
            let cur = collect_inline_decorations(
                stmt_src,
                bytes,
                &lines,
                base_offset,
                start_line,
                after_kw,
                &mut inline_nodes,
            );
            if let Some((es, ee)) = read_coord(bytes, cur) {
                let end = stmt_src.get(es..ee)?.to_owned();
                let end_span = shifted_span(&lines, base_offset, start_line, es, ee);
                segments.push(PathSegment {
                    kind: PathSegmentKind::SinCos {
                        is_cos,
                        end,
                        end_span,
                    },
                    span: shifted_span(&lines, base_offset, start_line, op_start, ee),
                    inline_nodes,
                });
                pos = ee;
                stmt_end = ee;
                continue;
            }
            pos = after_kw;
            continue;
        }

        // `svg [options] {path_data}`
        if let Some(after_svg) = match_keyword(bytes, pos, b"svg") {
            let op_start = pos;
            let mut cur = skip_ws_and_comments(bytes, after_svg);
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                cur = skip_ws_and_comments(bytes, close);
            }
            if bytes.get(cur) == Some(&b'{')
                && let Some(close) = scan_balanced_braces_checked(bytes, cur).ok().flatten()
            {
                let path_data = stmt_src.get(cur + 1..close - 1)?.trim().to_owned();
                let span = shifted_span(&lines, base_offset, start_line, op_start, close);
                segments.push(PathSegment {
                    kind: PathSegmentKind::SvgPath {
                        path_data,
                        span: span.clone(),
                    },
                    span,
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = close;
                stmt_end = close;
                continue;
            }
            pos = after_svg;
            continue;
        }

        // `plot [options] (expr) | coordinates {...} | file {...} | table [...] {...} | function {...}`
        if let Some(after_plot) = match_keyword(bytes, pos, b"plot") {
            let op_start = pos;
            let mut cur = skip_ws_and_comments(bytes, after_plot);
            let mut options = None;
            if bytes.get(cur) == Some(&b'[')
                && let Some(close) = scan_balanced_brackets_checked(bytes, cur).ok().flatten()
            {
                options = stmt_src.get(cur..close).map(str::to_owned);
                cur = skip_ws_and_comments(bytes, close);
            }
            let body_start = cur;
            let parsed_plot = if let Some(after_coords) = match_keyword(bytes, cur, b"coordinates")
            {
                let brace_pos = skip_ws_and_comments(bytes, after_coords);
                scan_balanced_braces_checked(bytes, brace_pos)
                    .ok()
                    .flatten()
                    .map(|end| ("coordinates", end))
            } else if let Some(after_file) = match_keyword(bytes, cur, b"file") {
                let brace_pos = skip_ws_and_comments(bytes, after_file);
                scan_balanced_braces_checked(bytes, brace_pos)
                    .ok()
                    .flatten()
                    .map(|end| ("file", end))
            } else if let Some(after_table) = match_keyword(bytes, cur, b"table") {
                let mut tcur = skip_ws_and_comments(bytes, after_table);
                if bytes.get(tcur) == Some(&b'[')
                    && let Some(tclose) = scan_balanced_brackets_checked(bytes, tcur).ok().flatten()
                {
                    tcur = skip_ws_and_comments(bytes, tclose);
                }
                scan_balanced_braces_checked(bytes, tcur)
                    .ok()
                    .flatten()
                    .map(|end| ("table", end))
            } else if let Some(after_fn) = match_keyword(bytes, cur, b"function") {
                let brace_pos = skip_ws_and_comments(bytes, after_fn);
                scan_balanced_braces_checked(bytes, brace_pos)
                    .ok()
                    .flatten()
                    .map(|end| ("expression", end))
            } else if bytes.get(cur) == Some(&b'(') {
                scan_balanced_parens_checked(bytes, cur)
                    .ok()
                    .flatten()
                    .map(|end| ("expression", end))
            } else if bytes.get(cur) == Some(&b'{') {
                scan_balanced_braces_checked(bytes, cur)
                    .ok()
                    .flatten()
                    .map(|end| ("expression", end))
            } else {
                None
            };

            if let Some((mode, body_end)) = parsed_plot {
                let body_raw = stmt_src.get(body_start..body_end)?.to_owned();
                let span = shifted_span(&lines, base_offset, start_line, op_start, body_end);
                segments.push(PathSegment {
                    kind: PathSegmentKind::PlotSegment {
                        options,
                        body_raw,
                        mode: mode.to_owned(),
                        span: span.clone(),
                    },
                    span,
                    inline_nodes: std::mem::take(&mut pending_decorations),
                });
                pos = body_end;
                stmt_end = body_end;
                continue;
            }
            pos = after_plot;
            continue;
        }

        // Standalone `cycle`
        if let Some(after_cycle) = match_keyword(bytes, pos, b"cycle") {
            let span = shifted_span(&lines, base_offset, start_line, pos, after_cycle);
            segments.push(PathSegment {
                kind: PathSegmentKind::Cycle { span: span.clone() },
                span,
                inline_nodes: std::mem::take(&mut pending_decorations),
            });
            pos = after_cycle;
            stmt_end = after_cycle;
            continue;
        }

        // Coordinate (`MoveTo`)
        if let Some((cs, ce)) = read_coord(bytes, pos) {
            let coord = stmt_src.get(cs..ce)?.to_owned();
            let coord_span = shifted_span(&lines, base_offset, start_line, cs, ce);
            segments.push(PathSegment {
                kind: PathSegmentKind::MoveTo { coord, coord_span },
                span: shifted_span(&lines, base_offset, start_line, cs, ce),
                inline_nodes: std::mem::take(&mut pending_decorations),
            });
            pos = ce;
            stmt_end = ce;
            continue;
        }

        // Unrecognized token: skip cleanly so parsing remains bounded and total.
        if bytes[pos] == b'\\' {
            if let Some(after_verb) = skip_verb(bytes, pos) {
                pos = after_verb;
            } else if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                pos = after_cmd;
            } else {
                pos += 1;
            }
        } else if bytes[pos] == b'[' {
            pos = scan_balanced_brackets_checked(bytes, pos)
                .ok()
                .flatten()
                .unwrap_or(pos + 1);
        } else if bytes[pos] == b'{' {
            pos = scan_balanced_braces_checked(bytes, pos)
                .ok()
                .flatten()
                .unwrap_or(pos + 1);
        } else {
            pos = utf8_step(bytes, pos);
        }
        stmt_end = pos;
    }

    Some(PathActionGraph {
        action,
        options_span,
        preactions,
        postactions,
        segments,
        span: shifted_span(&lines, base_offset, start_line, cmd_start, stmt_end),
    })
}

fn relative_prefix(coord: &str) -> &str {
    if coord.starts_with("++") {
        "++"
    } else if coord.starts_with('+') {
        "+"
    } else {
        ""
    }
}

fn is_calc_coord(coord: &str) -> bool {
    coord
        .get(skip_ws_and_comments(coord.as_bytes(), relative_prefix(coord).len()) + 1..)
        .is_some_and(|inner| inner.trim_start().starts_with('$'))
}

// Covers the same single literal interpolation factor as the TypeScript path planner.
fn calc_factor_span(coord: &str) -> Option<(usize, usize)> {
    let body = coord.strip_prefix("($")?.strip_suffix("$)")?;
    let (left, rest) = body.split_once('!')?;
    let (raw_factor, right) = rest.split_once('!')?;
    let is_point = |point: &str| {
        let point = point.trim();
        point
            .strip_prefix('(')
            .and_then(|inner| inner.strip_suffix(')'))
            .is_some_and(|inner| !inner.contains(['!', '(', ')']))
    };
    if !is_point(left) || !is_point(right) {
        return None;
    }
    let factor = raw_factor.trim();
    let unsigned = factor.strip_prefix(['+', '-']).unwrap_or(factor);
    let (integer, fractional) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    if (integer.is_empty() && fractional.is_empty())
        || !integer
            .bytes()
            .chain(fractional.bytes())
            .all(|b| b.is_ascii_digit())
        || !factor.parse::<f64>().ok()?.is_finite()
    {
        return None;
    }
    let start = 2 + left.len() + 1 + raw_factor.len() - raw_factor.trim_start().len();
    Some((start, start + factor.len()))
}

/// Plan a surgical byte-range replacement targeting ONLY the coordinate span of `segment_index`.
///
/// Inline `node` / `coordinate` / `pic` decorations, comments, whitespace, and every other path
/// segment remain byte-for-byte untouched.
pub fn plan_patch_path_segment_coord(
    source: &str,
    stmt_src_span: ByteSpan,
    segment_index: usize,
    new_coord: &str,
) -> Result<CstPatchEdit, String> {
    let stmt_src = source
        .get(stmt_src_span.start..stmt_src_span.end)
        .ok_or_else(|| {
            format!(
                "Диапазон инструкции [{}..{}) выходит за границы UTF-8",
                stmt_src_span.start, stmt_src_span.end
            )
        })?;
    let graph = parse_path_action_graph(stmt_src, stmt_src_span.start, stmt_src_span.line_start)
        .ok_or_else(|| "Не удалось разобрать путь TikZ в выбранном диапазоне".to_owned())?;
    let segment = graph
        .segments
        .get(segment_index)
        .ok_or_else(|| format!("Сегмент с индексом {segment_index} отсутствует в пути"))?;

    let target_span = match &segment.kind {
        PathSegmentKind::MoveTo { coord_span, .. }
        | PathSegmentKind::LineTo { coord_span, .. }
        | PathSegmentKind::HVTo { coord_span, .. }
        | PathSegmentKind::VHTo { coord_span, .. }
        | PathSegmentKind::BezierControls {
            end_span: coord_span,
            ..
        }
        | PathSegmentKind::ToCurve {
            end_span: coord_span,
            ..
        }
        | PathSegmentKind::Rectangle {
            corner_span: coord_span,
            ..
        }
        | PathSegmentKind::Grid {
            corner_span: coord_span,
            ..
        }
        | PathSegmentKind::Parabola {
            end_span: coord_span,
            ..
        }
        | PathSegmentKind::SinCos {
            end_span: coord_span,
            ..
        } => coord_span,
        _ => {
            return Err(
                "Выбранный сегмент пути не поддерживает точечную замену координаты".to_owned(),
            );
        }
    };

    let trimmed_coord = new_coord.trim();
    if trimmed_coord.is_empty() {
        return Err("Новая координата не может быть пустой".to_owned());
    }
    if trimmed_coord.contains('\n') || trimmed_coord.contains('\r') {
        return Err("Координата не может содержать переводы строк".to_owned());
    }
    if let Some(bad) = crate::tikz_cst::lexer::detect_class_c_token(
        trimmed_coord.as_bytes(),
        0,
        trimmed_coord.len(),
    ) {
        return Err(format!("Отклонена небезопасная команда {bad} в координате"));
    }
    let inner_coord = trimmed_coord
        .strip_prefix("++")
        .or_else(|| trimmed_coord.strip_prefix('+'))
        .unwrap_or(trimmed_coord)
        .trim_start();
    if !inner_coord.starts_with('(')
        || scan_balanced_parens_checked(inner_coord.as_bytes(), 0)
            .ok()
            .flatten()
            != Some(inner_coord.len())
    {
        return Err("Координата должна быть в формате (...), +(...) или ++(...)".to_owned());
    }
    let mut b_depth = 0i32;
    let mut p_depth = 0i32;
    let mut br_depth = 0i32;
    let bytes_c = trimmed_coord.as_bytes();
    let mut ci = 0usize;
    while ci < bytes_c.len() {
        match bytes_c[ci] {
            b'\\' => {
                ci += 2;
                continue;
            }
            b'%' => {
                return Err("Неэкранированный символ % запрещён в координате".to_owned());
            }
            b'(' => p_depth += 1,
            b')' => {
                p_depth -= 1;
                if p_depth < 0 {
                    return Err("Несбалансированная ')' в координате".to_owned());
                }
            }
            b'{' => b_depth += 1,
            b'}' => {
                b_depth -= 1;
                if b_depth < 0 {
                    return Err("Несбалансированная '}' в координате".to_owned());
                }
            }
            b'[' => br_depth += 1,
            b']' => {
                br_depth -= 1;
                if br_depth < 0 {
                    return Err("Несбалансированная ']' в координате".to_owned());
                }
            }
            _ => {}
        }
        ci += 1;
    }
    if p_depth != 0 || b_depth != 0 || br_depth != 0 {
        return Err("Несбалансированные скобки в координате".to_owned());
    }

    let previous = &source[target_span.start..target_span.end];
    if relative_prefix(previous) != relative_prefix(trimmed_coord) {
        return Err(
            "Патч координаты должен сохранить режим +, ++ или абсолютной координаты".to_owned(),
        );
    }
    if previous
        .bytes()
        .enumerate()
        .any(|(i, b)| b == b'%' && !is_escaped(previous.as_bytes(), i))
    {
        return Err("Координата содержит комментарий автора. Измените её в исходнике".to_owned());
    }

    let (start, end, replacement) = if is_calc_coord(previous) || is_calc_coord(trimmed_coord) {
        let refusal = || {
            "В calc можно изменить только подтверждённый числовой коэффициент между теми же точками"
                .to_owned()
        };
        let (old_start, old_end) = calc_factor_span(previous).ok_or_else(refusal)?;
        let (new_start, new_end) = calc_factor_span(trimmed_coord).ok_or_else(refusal)?;
        if previous[..old_start] != trimmed_coord[..new_start]
            || previous[old_end..] != trimmed_coord[new_end..]
        {
            return Err(refusal());
        }
        (
            target_span.start + old_start,
            target_span.start + old_end,
            &trimmed_coord[new_start..new_end],
        )
    } else {
        (target_span.start, target_span.end, trimmed_coord)
    };

    let sha = sha256_hex(source.as_bytes());
    let plan = plan_span_replace(
        source,
        0,
        &sha,
        start,
        end,
        replacement,
        "Обновление координаты сегмента пути",
    );
    if !plan.ok {
        return Err(plan
            .refusal_ru
            .unwrap_or_else(|| "Отказ планировщика правки координаты".to_owned()));
    }
    plan.edits
        .into_iter()
        .next()
        .ok_or_else(|| "Планировщик не вернул правку".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_patch_preserves_relative_mode_and_edits_only_calc_factor() {
        let path = r"\draw (0,0) -- +(2,0) -- ++(3,0) -- ($(A.base)! 0.25 !(B.center)$);";
        let document = format!("% автор 😀\r\n{path}\r\n");
        let start = document.find(path).unwrap();
        let span = ByteSpan {
            start,
            end: start + path.len(),
            line_start: 2,
            line_end: 2,
        };
        let relative = plan_patch_path_segment_coord(&document, span.clone(), 1, "+(7,0)").unwrap();
        assert_eq!(relative.expected_old, "+(2,0)");
        assert_eq!(relative.replacement, "+(7,0)");
        let calc = plan_patch_path_segment_coord(
            &document,
            span.clone(),
            3,
            "($(A.base)! .75 !(B.center)$)",
        )
        .unwrap();
        assert_eq!(calc.expected_old, "0.25");
        assert_eq!(calc.replacement, ".75");
        assert_eq!(calc.start_byte, document.find("0.25").unwrap());
        for (index, replacement) in [
            (1, "(7,0)"),
            (1, "++(7,0)"),
            (2, "+(8,0)"),
            (3, "(1,2)"),
            (3, "($(C.base)! .75 !(B.center)$)"),
        ] {
            assert!(
                plan_patch_path_segment_coord(&document, span.clone(), index, replacement).is_err()
            );
        }
    }

    #[test]
    fn parses_heterogeneous_multiline_path_all_operators() {
        let src = "\
\\draw[thick, preaction={draw, yellow!40, line width=4pt}, postaction={decorate}]\n\
  (0,0) % старт\n\
  -- node[midway, above] {$A$} (1,0)\n\
  -| (2,1)\n\
  |- (3,2)\n\
  .. controls (3.5,2.5) and (4,1.5) .. (4.5,1)\n\
  to[out=30, in=150, bend left=20] (6,1)\n\
  rectangle (7,2)\n\
  circle [radius=0.5cm]\n\
  ellipse [x radius=1cm, y radius=0.4cm, rotate=15]\n\
  arc [start angle=0, end angle=90, radius=1cm]\n\
  grid [step=0.5] (8,3)\n\
  parabola bend (8.5,4) (9,3)\n\
  sin (10,4)\n\
  cos (11,3)\n\
  svg {M 0 0 L 1 1}\n\
  plot[domain=0:1, samples=10] (\\x, {\\x^2})\n\
  edge[dashed] (12,4)\n\
  -- cycle;";

        let graph = parse_path_action_graph(src, 0, 1).expect("parse path graph");
        assert_eq!(graph.action, PathActionKind::Draw);
        assert!(graph.options_span.is_some());
        assert_eq!(graph.preactions, vec!["draw, yellow!40, line width=4pt"]);
        assert_eq!(graph.postactions, vec!["decorate"]);

        assert!(matches!(
            &graph.segments[0].kind,
            PathSegmentKind::MoveTo { coord, .. } if coord == "(0,0)"
        ));
        assert!(matches!(
            &graph.segments[1].kind,
            PathSegmentKind::LineTo { coord, .. } if coord == "(1,0)"
        ));
        assert_eq!(graph.segments[1].inline_nodes.len(), 1);
        assert_eq!(
            graph.segments[1].inline_nodes[0].kind,
            InlineDecorationKind::Node
        );
        assert!(matches!(
            &graph.segments[2].kind,
            PathSegmentKind::HVTo { coord, .. } if coord == "(2,1)"
        ));
        assert!(matches!(
            &graph.segments[3].kind,
            PathSegmentKind::VHTo { coord, .. } if coord == "(3,2)"
        ));
        assert!(matches!(
            &graph.segments[4].kind,
            PathSegmentKind::BezierControls {
                c1,
                c2: Some(c2),
                end,
                ..
            } if c1 == "(3.5,2.5)" && c2 == "(4,1.5)" && end == "(4.5,1)"
        ));
        assert!(matches!(
            &graph.segments[5].kind,
            PathSegmentKind::ToCurve {
                options: Some(opts),
                end,
                ..
            } if opts == "[out=30, in=150, bend left=20]" && end == "(6,1)"
        ));
        assert!(matches!(
            &graph.segments[6].kind,
            PathSegmentKind::Rectangle { corner, .. } if corner == "(7,2)"
        ));
        assert!(matches!(
            &graph.segments[7].kind,
            PathSegmentKind::Circle { radius, .. } if radius == "0.5cm"
        ));
        assert!(matches!(
            &graph.segments[8].kind,
            PathSegmentKind::Ellipse {
                x_radius,
                y_radius,
                rotate: Some(rot),
                ..
            } if x_radius == "1cm" && y_radius == "0.4cm" && rot == "15"
        ));
        assert!(matches!(
            &graph.segments[9].kind,
            PathSegmentKind::Arc {
                start_angle: Some(sa),
                end_angle: Some(ea),
                radius: Some(r),
                ..
            } if sa == "0" && ea == "90" && r == "1cm"
        ));
        assert!(matches!(
            &graph.segments[10].kind,
            PathSegmentKind::Grid {
                options: Some(opts),
                corner,
                ..
            } if opts == "[step=0.5]" && corner == "(8,3)"
        ));
        assert!(matches!(
            &graph.segments[11].kind,
            PathSegmentKind::Parabola {
                bend: Some(b),
                end,
                ..
            } if b == "(8.5,4)" && end == "(9,3)"
        ));
        assert!(matches!(
            &graph.segments[12].kind,
            PathSegmentKind::SinCos { is_cos: false, end, .. } if end == "(10,4)"
        ));
        assert!(matches!(
            &graph.segments[13].kind,
            PathSegmentKind::SinCos { is_cos: true, end, .. } if end == "(11,3)"
        ));
        assert!(matches!(
            &graph.segments[14].kind,
            PathSegmentKind::SvgPath { path_data, .. } if path_data == "M 0 0 L 1 1"
        ));
        assert!(matches!(
            &graph.segments[15].kind,
            PathSegmentKind::PlotSegment {
                mode,
                body_raw,
                ..
            } if mode == "expression" && body_raw == "(\\x, {\\x^2})"
        ));
        assert!(matches!(
            &graph.segments[16].kind,
            PathSegmentKind::EdgeSubpath {
                options: Some(opts),
                end,
                ..
            } if opts == "[dashed]" && end == "(12,4)"
        ));
        assert!(matches!(
            &graph.segments[17].kind,
            PathSegmentKind::Cycle { .. }
        ));
    }

    #[test]
    fn patches_segment_coord_without_touching_inline_decorations_or_comments() {
        let prefix = "\\begin{tikzpicture}\r\n  ";
        let stmt = "\\draw[red] (0,0) % origin\r\n  -- node[above] {Метка 🚀} coordinate (M) (1,1) pic {gear} -- (2,0);";
        let suffix = "\r\n\\end{tikzpicture}\r\n";
        let doc = format!("{prefix}{stmt}{suffix}");
        let stmt_span = ByteSpan {
            start: prefix.len(),
            end: prefix.len() + stmt.len(),
            line_start: 2,
            line_end: 3,
        };

        let edit = plan_patch_path_segment_coord(&doc, stmt_span, 1, "(3.5, 2.25)")
            .expect("plan coordinate edit");
        assert_eq!(edit.expected_old, "(1,1)");
        assert_eq!(edit.replacement, "(3.5, 2.25)");

        let mut patched = doc.clone();
        patched.replace_range(edit.start_byte..edit.end_byte, &edit.replacement);
        assert_eq!(patched, doc.replacen("(1,1)", "(3.5, 2.25)", 1));
        assert!(patched.contains("% origin\r\n"));
        assert!(patched.contains("node[above] {Метка 🚀} coordinate (M)"));
        assert!(patched.contains("pic {gear} -- (2,0);"));
    }

    #[test]
    fn parses_legacy_circle_ellipse_arc_and_plot_modes() {
        let src = "\\filldraw (0,0) circle (2pt) ellipse (3pt and 1pt) arc (0:180:2cm) plot coordinates {(0,0) (1,1)} plot file {pts.dat} plot table[x=a,y=b] {t.csv};";
        let graph = parse_path_action_graph(src, 0, 1).expect("parse legacy & plot forms");
        assert_eq!(graph.action, PathActionKind::FillDraw);
        assert!(matches!(
            &graph.segments[1].kind,
            PathSegmentKind::Circle { radius, .. } if radius == "2pt"
        ));
        assert!(matches!(
            &graph.segments[2].kind,
            PathSegmentKind::Ellipse { x_radius, y_radius, rotate: None, .. }
                if x_radius == "3pt" && y_radius == "1pt"
        ));
        assert!(matches!(
            &graph.segments[3].kind,
            PathSegmentKind::Arc {
                start_angle: Some(sa),
                end_angle: Some(ea),
                radius: Some(r),
                ..
            } if sa == "0" && ea == "180" && r == "2cm"
        ));
        assert!(matches!(
            &graph.segments[4].kind,
            PathSegmentKind::PlotSegment { mode, .. } if mode == "coordinates"
        ));
        assert!(matches!(
            &graph.segments[5].kind,
            PathSegmentKind::PlotSegment { mode, .. } if mode == "file"
        ));
        assert!(matches!(
            &graph.segments[6].kind,
            PathSegmentKind::PlotSegment { mode, body_raw, .. }
                if mode == "table" && body_raw.contains("x=a,y=b")
        ));
    }

    #[test]
    fn rejects_non_path_statement_and_class_c_coord_replacement() {
        assert!(parse_path_action_graph("\\node (A) at (0,0) {hi};", 0, 1).is_none());

        let stmt = "\\draw (0,0) -- (1,1);";
        let span = ByteSpan {
            start: 0,
            end: stmt.len(),
            line_start: 1,
            line_end: 1,
        };
        assert!(plan_patch_path_segment_coord(stmt, span.clone(), 1, "\\write18{id}").is_err());
        assert!(plan_patch_path_segment_coord(stmt, span, 1, "   ").is_err());

        let cycle_stmt = "\\draw (0,0) -- cycle;";
        let cycle_span = ByteSpan {
            start: 0,
            end: cycle_stmt.len(),
            line_start: 1,
            line_end: 1,
        };
        assert!(plan_patch_path_segment_coord(cycle_stmt, cycle_span, 1, "(2,2)").is_err());
    }
}
