//! Structural layout parsers, patch planners, and compatibility guards for Clean-TikZ
//! matrices (`\matrix` / `\node[matrix, ...]`), chains (`chains`), trees/mindmaps (`trees`,
//! `mindmap`), and graphs (`graphs` / LuaLaTeX `graphdrawing`).
//!
//! All scanning is zero-regex, bounded, total on untrusted input, and preserves exact UTF-8 byte
//! offsets, comments, and CRLF line endings.

use serde::{Deserialize, Serialize};

use crate::tikz_cst::lexer::{
    LineIndex, detect_class_c_token, extract_node_name_and_at, is_escaped, match_any_end_env,
    match_begin_env, read_control_seq, scan_balanced_braces, scan_balanced_brackets,
    scan_balanced_parens_checked, scan_statement_until_semicolon, skip_comment_line,
    skip_inline_ws, skip_verb, skip_verbatim_env, skip_ws_and_comments,
};
use crate::tikz_cst::model::{ByteSpan, MAX_GROUP_DEPTH, sha256_hex};
use crate::tikz_cst::patch_planner::{CstPatchPlan, plan_span_replace};
use crate::tikz_cst::pgfkeys::{PgfKeyHandler, parse_pgfkeys_ast, strip_outer_braces};

/// Maximum recursion depth allowed when parsing nested TikZ trees and mindmaps.
pub const MAX_TREE_DEPTH: usize = 32;

/// Hard budget on total tree nodes materialized for a single tree statement.
const MAX_TREE_NODES: usize = 1024;

/// Hard budget on expanded edges emitted by [`parse_graph_spec`].
const MAX_GRAPH_EDGES: usize = 4096;

/// Hard budget on members expanded per `{...}` group in TikZ `graphs` syntax.
const MAX_GRAPH_GROUP_ITEMS: usize = 128;

/// Maximum recursive option-inspection depth for `graphdrawing` layout key detection.
const MAX_OPTION_SCAN_DEPTH: usize = 16;

/// Known TikZ `graphdrawing` layout keys requiring LuaLaTeX.
const KNOWN_GD_LAYOUT_KEYS: &[&str] = &[
    "layered layout",
    "tree layout",
    "spring layout",
    "spring electrical layout",
    "force layout",
    "circular layout",
    "phylogenetic layout",
];

/// Supported TikZ `graphs` edge operators (ordered longest-first for greedy matching).
const GRAPH_EDGE_OPS: &[&str] = &[
    "<->", "<--", "-->", ">-<", ">->", "<-<", "-!-", "->", "<-", "--",
];

const LEGACY_N1_MARKER: &str = "tikzarium:n1:";

// ============================================================================
// Public data types
// ============================================================================

/// Single parsed cell inside a TikZ `\matrix` or `\node[matrix, ...]`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MatrixCellSpec {
    pub row: usize,
    pub col: usize,
    pub content: String,
    pub content_span: ByteSpan,
    pub coord_name: Option<String>,
}

/// Lossless structural representation of a TikZ matrix statement.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MatrixSpec {
    pub name: Option<String>,
    pub options_raw: Option<String>,
    pub is_matrix_of_nodes: bool,
    pub is_matrix_of_math_nodes: bool,
    pub ampersand_replacement: Option<String>,
    pub row_sep: Option<String>,
    pub column_sep: Option<String>,
    pub rows: Vec<Vec<MatrixCellSpec>>,
    pub row_skips: Vec<Option<String>>,
    pub body_span: ByteSpan,
    pub stmt_span: ByteSpan,
    pub start_line: usize,
}

/// Single member node belonging to a TikZ `chains` sequence.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChainNodeSpec {
    pub name: Option<String>,
    pub on_chain: Option<String>,
    pub join_raw: Option<String>,
    pub content: String,
    pub span: ByteSpan,
}

/// Ordered chain collected across a document or scope.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChainSpec {
    pub chain_name: String,
    pub default_direction: Option<String>,
    pub nodes: Vec<ChainNodeSpec>,
}

/// Recursive node representation for TikZ `trees` and `mindmap` structures.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TreeNodeSpec {
    pub depth: usize,
    pub options_raw: Option<String>,
    pub label: String,
    pub edge_options_raw: Option<String>,
    pub children: Vec<TreeNodeSpec>,
    pub span: ByteSpan,
}

/// Single directed or undirected edge expanded from a TikZ `\graph` statement.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GraphEdgeSpec {
    pub from: String,
    pub to: String,
    pub op: String,
}

/// Parsed TikZ `graphs` specification together with LuaLaTeX `graphdrawing` metadata.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GraphSpec {
    pub options_raw: Option<String>,
    pub body_raw: String,
    pub edges: Vec<GraphEdgeSpec>,
    pub uses_graphdrawing_layout: bool,
    pub requires_lualatex: bool,
    pub lua_reason: Option<String>,
    pub span: ByteSpan,
}

// ============================================================================
// Shared byte-scanning helpers
// ============================================================================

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

fn match_multiword_keyword(bytes: &[u8], pos: usize, words: &[&[u8]]) -> Option<usize> {
    let mut cur = pos;
    for (idx, &word) in words.iter().enumerate() {
        if idx > 0 {
            let next = skip_ws_and_comments(bytes, cur);
            if next == cur {
                return None;
            }
            cur = next;
        }
        cur = match_keyword(bytes, cur, word)?;
    }
    Some(cur)
}

fn trim_range_ws_and_comments(bytes: &[u8], start: usize, end: usize) -> (usize, usize) {
    let limit = end.min(bytes.len());
    let mut s = start.min(limit);
    while s < limit {
        match bytes[s] {
            b' ' | b'\t' | b'\r' | b'\n' | b'\x0c' => s += 1,
            b'%' if !is_escaped(bytes, s) => s = skip_comment_line(bytes, s).min(limit),
            _ => break,
        }
    }

    let mut pos = s;
    let mut last_content_end = s;
    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(limit);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(limit);
                    last_content_end = pos;
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(limit);
                    last_content_end = pos;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd.min(limit);
                    last_content_end = pos;
                    continue;
                }
                pos += 1;
                last_content_end = pos;
                continue;
            }
            b' ' | b'\t' | b'\r' | b'\n' | b'\x0c' => {
                pos += 1;
            }
            _ => {
                pos = utf8_step(bytes, pos).min(limit);
                last_content_end = pos;
            }
        }
    }
    (s, last_content_end)
}

fn trim_slice_ws_and_comments(src: &str) -> &str {
    let (s, e) = trim_range_ws_and_comments(src.as_bytes(), 0, src.len());
    src.get(s..e).unwrap_or("")
}

fn refused_patch_plan(before_sha256: String, reason: impl Into<String>) -> CstPatchPlan {
    CstPatchPlan {
        ok: false,
        source_revision: 0,
        before_sha256,
        edits: Vec::new(),
        refusal_ru: Some(reason.into()),
    }
}

fn skip_quoted_string(bytes: &[u8], start: usize, limit: usize) -> usize {
    if bytes.get(start) != Some(&b'"') {
        return start;
    }
    let mut pos = start + 1;
    while pos < limit {
        if bytes[pos] == b'\\' {
            if let Some((_, after)) = read_control_seq(bytes, pos) {
                pos = after.min(limit);
            } else {
                pos += 1;
            }
            continue;
        }
        if bytes[pos] == b'"' {
            return pos + 1;
        }
        pos = utf8_step(bytes, pos).min(limit);
    }
    limit
}

fn split_top_level_keyword<'a>(s: &'a str, kw: &str) -> Option<(&'a str, &'a str)> {
    let bytes = s.as_bytes();
    let kw_bytes = kw.as_bytes();
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;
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
                pos += 1;
                continue;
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
                    && let Some(after) = match_keyword(bytes, pos, kw_bytes)
                {
                    let left = s.get(..pos)?.trim();
                    let right = s.get(after..)?.trim();
                    return Some((left, right));
                }
            }
        }
        pos = utf8_step(bytes, pos);
    }
    None
}

// ============================================================================
// 1. Matrices (\matrix / \node[matrix, ...])
// ============================================================================

/// Parse a `\matrix` or `\node[...matrix...]` statement into a lossless [`MatrixSpec`].
///
/// Supports both default `&` and custom `ampersand replacement` (defaulting to `\&` when the
/// key is specified without an explicit value), `\\[<skip>]` row terminators, and avoids splitting
/// delimiters inside nested `{...}`, `[...]`, `(...)`, `%` comments, `\verb`, or verbatim blocks.
#[must_use]
pub fn parse_matrix_spec(
    stmt_src: &str,
    base_offset: usize,
    start_line: usize,
) -> Option<MatrixSpec> {
    let bytes = stmt_src.as_bytes();
    let lines = LineIndex::new(bytes);

    let cmd_start = skip_ws_and_comments(bytes, 0);
    let (cmd, after_cmd) = read_control_seq(bytes, cmd_start)?;
    let is_node_cmd = match cmd {
        b"matrix" => false,
        b"node" => true,
        _ => return None,
    };

    let stmt_end = scan_statement_until_semicolon(bytes, cmd_start).unwrap_or(bytes.len());
    let parts = extract_node_name_and_at(bytes, after_cmd, stmt_end);
    let (body_open, body_close) = parts.content?;
    if body_close < body_open + 2 || body_close > stmt_src.len() {
        return None;
    }

    let mut name = parts.name;
    let options_raw = parts
        .options
        .and_then(|(os, oe)| stmt_src.get(os..oe))
        .map(str::to_owned);

    let mut has_matrix_key = false;
    let mut is_matrix_of_nodes = false;
    let mut is_matrix_of_math_nodes = false;
    let mut ampersand_replacement: Option<String> = None;
    let mut row_sep: Option<String> = None;
    let mut column_sep: Option<String> = None;

    if let Some((os, oe)) = parts.options
        && let Some(opt_slice) = stmt_src.get(os..oe)
    {
        let opt_line = start_line.max(1) + lines.line_at(os).saturating_sub(1);
        for entry in parse_pgfkeys_ast(opt_slice, base_offset + os, opt_line) {
            match entry.key_name.as_str() {
                "matrix" => has_matrix_key = true,
                "matrix of nodes" => {
                    has_matrix_key = true;
                    is_matrix_of_nodes = true;
                }
                "matrix of math nodes" => {
                    has_matrix_key = true;
                    is_matrix_of_math_nodes = true;
                }
                "ampersand replacement" => {
                    let val = entry
                        .value_raw
                        .as_deref()
                        .map(strip_outer_braces)
                        .filter(|v| !v.is_empty())
                        .unwrap_or("\\&");
                    ampersand_replacement = Some(val.to_owned());
                }
                "row sep" => {
                    row_sep = entry
                        .value_raw
                        .as_deref()
                        .map(|v| strip_outer_braces(v).to_owned());
                }
                "column sep" => {
                    column_sep = entry
                        .value_raw
                        .as_deref()
                        .map(|v| strip_outer_braces(v).to_owned());
                }
                "name" if name.is_none() => {
                    let candidate = entry
                        .value_raw
                        .as_deref()
                        .map(strip_outer_braces)
                        .filter(|v| !v.is_empty());
                    if let Some(n) = candidate {
                        name = Some(n.to_owned());
                    }
                }
                _ => {}
            }
        }
    }

    if is_node_cmd && !has_matrix_key {
        return None;
    }

    let sep_str = ampersand_replacement.as_deref().unwrap_or("&");
    let sep_bytes = sep_str.as_bytes();
    let sep_is_default = sep_bytes == b"&";
    let sep_is_alpha_cs = sep_bytes.starts_with(b"\\")
        && sep_bytes.len() > 1
        && sep_bytes[1..].iter().all(u8::is_ascii_alphabetic);
    let assign_coords = is_matrix_of_nodes || is_matrix_of_math_nodes;

    let inner_start = body_open + 1;
    let inner_end = body_close - 1;

    let mut rows: Vec<Vec<MatrixCellSpec>> = Vec::new();
    let mut row_skips: Vec<Option<String>> = Vec::new();
    let mut current_row: Vec<MatrixCellSpec> = Vec::new();

    let push_cell =
        |row_vec: &mut Vec<MatrixCellSpec>, row_idx: usize, raw_start: usize, raw_end: usize| {
            let (cs, ce) = trim_range_ws_and_comments(bytes, raw_start, raw_end);
            let content = stmt_src.get(cs..ce).unwrap_or("").to_owned();
            let col_idx = row_vec.len();
            let coord_name = if assign_coords {
                name.as_deref()
                    .map(|m| format!("{m}-{}-{}", row_idx + 1, col_idx + 1))
            } else {
                None
            };
            row_vec.push(MatrixCellSpec {
                row: row_idx,
                col: col_idx,
                content,
                content_span: shifted_span(&lines, base_offset, start_line, cs, ce),
                coord_name,
            });
        };

    let mut pos = inner_start;
    let mut cell_start = inner_start;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;

    while pos < inner_end {
        if bytes[pos] == b'%' && !is_escaped(bytes, pos) {
            pos = skip_comment_line(bytes, pos).min(inner_end);
            continue;
        }

        if brace_depth == 0 && bracket_depth == 0 && paren_depth == 0 {
            // Check custom `ampersand replacement` before generic control-sequence skipping.
            if !sep_is_default
                && !sep_bytes.is_empty()
                && bytes[pos..inner_end].starts_with(sep_bytes)
            {
                let after = pos + sep_bytes.len();
                let boundary_ok =
                    !sep_is_alpha_cs || !bytes.get(after).is_some_and(|b| b.is_ascii_alphabetic());
                if boundary_ok {
                    let row_idx = rows.len();
                    push_cell(&mut current_row, row_idx, cell_start, pos);
                    pos = after;
                    cell_start = pos;
                    continue;
                }
            }

            // Row terminator `\\`, optional `*`, and optional `[<skip>]`.
            if bytes[pos..inner_end].starts_with(b"\\\\") {
                let row_idx = rows.len();
                push_cell(&mut current_row, row_idx, cell_start, pos);
                pos += 2;
                if pos < inner_end && bytes[pos] == b'*' {
                    pos += 1;
                }
                let opt_pos = skip_inline_ws(bytes, pos).min(inner_end);
                let mut skip_val: Option<String> = None;
                if opt_pos < inner_end
                    && bytes[opt_pos] == b'['
                    && let Some(close) = scan_balanced_brackets(bytes, opt_pos)
                    && close <= inner_end
                {
                    skip_val = stmt_src
                        .get(opt_pos + 1..close - 1)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned);
                    pos = close;
                }
                rows.push(std::mem::take(&mut current_row));
                row_skips.push(skip_val);
                cell_start = pos;
                continue;
            }

            // Default column separator `&`.
            if sep_is_default && bytes[pos] == b'&' && !is_escaped(bytes, pos) {
                let row_idx = rows.len();
                push_cell(&mut current_row, row_idx, cell_start, pos);
                pos += 1;
                cell_start = pos;
                continue;
            }
        }

        match bytes[pos] {
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(inner_end);
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(inner_end);
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd.min(inner_end);
                    continue;
                }
                pos += 1;
            }
            b'{' => {
                brace_depth += 1;
                if brace_depth + bracket_depth + paren_depth > MAX_GROUP_DEPTH {
                    return None;
                }
                pos += 1;
            }
            b'}' => {
                brace_depth = brace_depth.saturating_sub(1);
                pos += 1;
            }
            b'[' if brace_depth == 0 => {
                bracket_depth += 1;
                if brace_depth + bracket_depth + paren_depth > MAX_GROUP_DEPTH {
                    return None;
                }
                pos += 1;
            }
            b']' if brace_depth == 0 => {
                bracket_depth = bracket_depth.saturating_sub(1);
                pos += 1;
            }
            b'(' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth += 1;
                if brace_depth + bracket_depth + paren_depth > MAX_GROUP_DEPTH {
                    return None;
                }
                pos += 1;
            }
            b')' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth = paren_depth.saturating_sub(1);
                pos += 1;
            }
            _ => {
                pos = utf8_step(bytes, pos).min(inner_end);
            }
        }
    }

    // Flush the final row if it contains cells or non-whitespace/non-comment content.
    let (tail_s, tail_e) = trim_range_ws_and_comments(bytes, cell_start, inner_end);
    if !current_row.is_empty() || tail_e > tail_s {
        let row_idx = rows.len();
        push_cell(&mut current_row, row_idx, cell_start, inner_end);
        rows.push(current_row);
        row_skips.push(None);
    }

    let body_span = shifted_span(&lines, base_offset, start_line, body_open, body_close);
    let stmt_span = shifted_span(
        &lines,
        base_offset,
        start_line,
        cmd_start,
        stmt_end.max(body_close),
    );

    Some(MatrixSpec {
        name,
        options_raw,
        is_matrix_of_nodes,
        is_matrix_of_math_nodes,
        ampersand_replacement,
        row_sep,
        column_sep,
        rows,
        row_skips,
        body_span,
        stmt_span,
        start_line: start_line.max(1),
    })
}

fn validate_matrix_cell_content(new_content: &str) -> Result<(), String> {
    if new_content.contains('\n') || new_content.contains('\r') {
        return Err("Содержимое ячейки матрицы не может содержать переводы строк".to_owned());
    }
    if new_content.contains(LEGACY_N1_MARKER) {
        return Err("Содержимое ячейки матрицы не может содержать маркер tikzarium:n1:".to_owned());
    }

    let bytes = new_content.as_bytes();
    if let Some(bad) = detect_class_c_token(bytes, 0, bytes.len()) {
        return Err(format!(
            "Ячейка матрицы содержит небезопасную команду Class C ({bad})"
        ));
    }

    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut pos = 0usize;

    while pos < bytes.len() {
        match bytes[pos] {
            b'%' => {
                return Err(
                    "Содержимое ячейки матрицы не может содержать неэкранированный символ %"
                        .to_owned(),
                );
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
            }
            b'{' => {
                brace_depth += 1;
                if brace_depth + bracket_depth + paren_depth > MAX_GROUP_DEPTH {
                    return Err("Превышена максимальная глубина вложенности скобок".to_owned());
                }
                pos += 1;
            }
            b'}' => {
                if brace_depth == 0 {
                    return Err("Несбалансированная закрывающая скобка '}' в ячейке".to_owned());
                }
                brace_depth -= 1;
                pos += 1;
            }
            b'[' => {
                bracket_depth += 1;
                if brace_depth + bracket_depth + paren_depth > MAX_GROUP_DEPTH {
                    return Err("Превышена максимальная глубина вложенности скобок".to_owned());
                }
                pos += 1;
            }
            b']' => {
                if bracket_depth == 0 {
                    return Err("Несбалансированная закрывающая скобка ']' в ячейке".to_owned());
                }
                bracket_depth -= 1;
                pos += 1;
            }
            b'(' => {
                paren_depth += 1;
                if brace_depth + bracket_depth + paren_depth > MAX_GROUP_DEPTH {
                    return Err("Превышена максимальная глубина вложенности скобок".to_owned());
                }
                pos += 1;
            }
            b')' => {
                if paren_depth == 0 {
                    return Err("Несбалансированная закрывающая скобка ')' в ячейке".to_owned());
                }
                paren_depth -= 1;
                pos += 1;
            }
            _ => {
                pos = utf8_step(bytes, pos);
            }
        }
    }

    if brace_depth != 0 || bracket_depth != 0 || paren_depth != 0 {
        return Err("Несбалансированные скобки в новом содержимом ячейки матрицы".to_owned());
    }
    Ok(())
}

/// Plan a surgical byte-range replacement for a single matrix cell `(row, col)` (0-based indices).
///
/// Validates that `new_content` contains no unescaped `%`, no newlines, no `tikzarium:n1:` marker,
/// no Class-C TeX control tokens, and balanced `{}` / `[]` / `()`. Other cells, comments, and CRLF
/// line endings remain byte-for-byte untouched.
#[must_use]
pub fn plan_patch_matrix_cell(
    source: &str,
    stmt_span: ByteSpan,
    row: usize,
    col: usize,
    new_content: &str,
) -> CstPatchPlan {
    let before_sha = sha256_hex(source.as_bytes());
    let Some(stmt_src) = source.get(stmt_span.start..stmt_span.end) else {
        return refused_patch_plan(
            before_sha,
            format!(
                "Диапазон матрицы [{}..{}) выходит за границы UTF-8",
                stmt_span.start, stmt_span.end
            ),
        );
    };

    if let Err(reason) = validate_matrix_cell_content(new_content) {
        return refused_patch_plan(before_sha, reason);
    }

    let Some(spec) = parse_matrix_spec(stmt_src, stmt_span.start, stmt_span.line_start) else {
        return refused_patch_plan(
            before_sha,
            "Не удалось разобрать матрицу TikZ в указанном диапазоне",
        );
    };

    let Some(cell) = spec.rows.get(row).and_then(|r| r.get(col)) else {
        return refused_patch_plan(
            before_sha,
            format!(
                "Ячейка матрицы ({}, {}) отсутствует (всего строк: {})",
                row + 1,
                col + 1,
                spec.rows.len()
            ),
        );
    };

    plan_span_replace(
        source,
        0,
        &before_sha,
        cell.content_span.start,
        cell.content_span.end,
        new_content,
        &format!("Правка ячейки матрицы ({}, {})", row + 1, col + 1),
    )
}

/// Skip optional Beamer overlay specification `<...>` starting at `pos`.
fn skip_beamer_overlay(bytes: &[u8], pos: usize) -> usize {
    if bytes.get(pos) != Some(&b'<') {
        return pos;
    }
    let mut cur = pos + 1;
    while cur < bytes.len() {
        match bytes[cur] {
            b'\\' => {
                if let Some((_, after)) = read_control_seq(bytes, cur) {
                    cur = after;
                } else {
                    cur += 1;
                }
            }
            b'>' => return cur + 1,
            b'\r' | b'\n' => return pos,
            _ => cur += 1,
        }
    }
    pos
}

/// Check whether a frame option list `[...]` activates `fragile`.
fn frame_options_are_fragile(source: &str, opt_start: usize, opt_end: usize, line: usize) -> bool {
    let Some(slice) = source.get(opt_start..opt_end) else {
        return false;
    };
    parse_pgfkeys_ast(slice, opt_start, line)
        .into_iter()
        .any(|entry| {
            entry.key_name == "fragile"
                && entry
                    .value_raw
                    .as_deref()
                    .map(strip_outer_braces)
                    .is_none_or(|v| !v.eq_ignore_ascii_case("false"))
        })
}

/// Return 1-based line numbers of `\matrix` / `\node[...matrix...]` statements inside
/// `\documentclass{beamer}` or non-`[fragile]` `\begin{frame}` blocks that lack
/// `ampersand replacement=`.
///
/// Comments (`%`), `\verb`, and verbatim environments are ignored.
#[must_use]
pub fn detect_matrix_beamer_ampersand_conflict(source: &str) -> Vec<usize> {
    let bytes = source.as_bytes();
    let lines = LineIndex::new(bytes);
    let mut conflicts = Vec::new();
    let mut is_beamer = false;
    let mut frame_stack: Vec<bool> = Vec::new();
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
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if let Some((env_name, after_begin)) = match_begin_env(bytes, pos) {
                    if env_name == b"frame" {
                        let mut cur = skip_ws_and_comments(bytes, after_begin);
                        let after_ov = skip_beamer_overlay(bytes, cur);
                        if after_ov != cur {
                            cur = skip_ws_and_comments(bytes, after_ov);
                        }
                        let mut is_fragile = false;
                        if bytes.get(cur) == Some(&b'[')
                            && let Some(close) = scan_balanced_brackets(bytes, cur)
                        {
                            let line = lines.line_at(cur);
                            is_fragile = frame_options_are_fragile(source, cur, close, line);
                            cur = close;
                        }
                        frame_stack.push(is_fragile);
                        pos = cur;
                        continue;
                    }
                    pos = after_begin;
                    continue;
                }
                if let Some((env_name, after_end)) = match_any_end_env(bytes, pos) {
                    if env_name == b"frame" {
                        frame_stack.pop();
                    }
                    pos = after_end;
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    if cmd == b"documentclass" {
                        let mut cur = skip_ws_and_comments(bytes, after_cmd);
                        if bytes.get(cur) == Some(&b'[')
                            && let Some(close) = scan_balanced_brackets(bytes, cur)
                        {
                            cur = skip_ws_and_comments(bytes, close);
                        }
                        if bytes.get(cur) == Some(&b'{')
                            && let Some(close) = scan_balanced_braces(bytes, cur)
                        {
                            if source
                                .get(cur + 1..close - 1)
                                .is_some_and(|cls| cls.trim() == "beamer")
                            {
                                is_beamer = true;
                            }
                            pos = close;
                            continue;
                        }
                    } else if matches!(cmd, b"matrix" | b"node") {
                        let stmt_end = scan_statement_until_semicolon(bytes, pos).unwrap_or(pos);
                        if stmt_end > pos
                            && let Some(stmt_src) = source.get(pos..stmt_end)
                        {
                            let line_no = lines.line_at(pos);
                            if let Some(spec) = parse_matrix_spec(stmt_src, pos, line_no) {
                                let in_fragile_frame = frame_stack.iter().any(|&f| f);
                                let beamer_context = is_beamer || !frame_stack.is_empty();
                                if beamer_context
                                    && !in_fragile_frame
                                    && spec.ampersand_replacement.is_none()
                                {
                                    conflicts.push(line_no);
                                }
                                pos = stmt_end;
                                continue;
                            }
                        }
                    }
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
            }
            _ => {
                pos = utf8_step(bytes, pos);
            }
        }
    }

    conflicts
}

// ============================================================================
// 2. Chains (chains library)
// ============================================================================

fn parse_chain_and_direction(raw: Option<&str>) -> (String, Option<String>) {
    let cleaned = raw.map(strip_outer_braces).unwrap_or("").trim();
    if cleaned.is_empty() {
        return ("default".to_owned(), None);
    }
    if let Some((name, dir)) = split_top_level_keyword(cleaned, "going") {
        let chain_name = if name.is_empty() { "default" } else { name };
        let direction = if dir.is_empty() {
            None
        } else {
            Some(dir.to_owned())
        };
        (chain_name.to_owned(), direction)
    } else {
        (cleaned.to_owned(), None)
    }
}

fn ensure_chain_index(
    chains: &mut Vec<ChainSpec>,
    chain_name: &str,
    direction: Option<&str>,
) -> usize {
    if let Some(idx) = chains.iter().position(|c| c.chain_name == chain_name) {
        if chains[idx].default_direction.is_none()
            && let Some(dir) = direction
        {
            chains[idx].default_direction = Some(dir.to_owned());
        }
        idx
    } else {
        chains.push(ChainSpec {
            chain_name: chain_name.to_owned(),
            default_direction: direction.map(str::to_owned),
            nodes: Vec::new(),
        });
        chains.len() - 1
    }
}

fn extract_start_chain_from_options(
    source: &str,
    opt_start: usize,
    opt_end: usize,
    line: usize,
) -> Option<(String, Option<String>)> {
    let slice = source.get(opt_start..opt_end)?;
    let mut found: Option<(String, Option<String>)> = None;
    for entry in parse_pgfkeys_ast(slice, opt_start, line) {
        if entry.key_name == "start chain" {
            found = Some(parse_chain_and_direction(entry.value_raw.as_deref()));
        }
    }
    found
}

/// Inspect TikZ `chains` declarations (`start chain`, `on chain`, `join`) across a document,
/// returning ordered [`ChainSpec`] entries in source discovery order.
///
/// Comments (`%`), `\verb`, and verbatim environments are ignored.
#[must_use]
pub fn inspect_chains(source: &str) -> Vec<ChainSpec> {
    let bytes = source.as_bytes();
    let lines = LineIndex::new(bytes);
    let mut chains: Vec<ChainSpec> = Vec::new();
    let mut scope_chain_stack: Vec<Option<String>> = vec![None];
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
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if let Some((env_name, after_begin)) = match_begin_env(bytes, pos) {
                    if matches!(env_name, b"tikzpicture" | b"scope") {
                        let mut cur = skip_ws_and_comments(bytes, after_begin);
                        let mut active_chain = scope_chain_stack.last().cloned().flatten();
                        if bytes.get(cur) == Some(&b'[')
                            && let Some(close) = scan_balanced_brackets(bytes, cur)
                        {
                            let line = lines.line_at(cur);
                            if let Some((cname, dir)) =
                                extract_start_chain_from_options(source, cur, close, line)
                            {
                                ensure_chain_index(&mut chains, &cname, dir.as_deref());
                                active_chain = Some(cname);
                            }
                            cur = close;
                        }
                        scope_chain_stack.push(active_chain);
                        pos = cur;
                        continue;
                    }
                    pos = after_begin;
                    continue;
                }
                if let Some((env_name, after_end)) = match_any_end_env(bytes, pos) {
                    if matches!(env_name, b"tikzpicture" | b"scope") && scope_chain_stack.len() > 1
                    {
                        scope_chain_stack.pop();
                    }
                    pos = after_end;
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    if matches!(cmd, b"node" | b"coordinate") {
                        let stmt_end = scan_statement_until_semicolon(bytes, pos).unwrap_or(pos);
                        if stmt_end > pos {
                            let parts = extract_node_name_and_at(bytes, after_cmd, stmt_end);
                            let mut node_name = parts.name;
                            let mut start_chain_on_node: Option<(String, Option<String>)> = None;
                            let mut on_chain_val: Option<Option<(String, Option<String>)>> = None;
                            let mut join_raw: Option<String> = None;

                            if let Some((os, oe)) = parts.options
                                && let Some(opt_slice) = source.get(os..oe)
                            {
                                let opt_line = lines.line_at(os);
                                for entry in parse_pgfkeys_ast(opt_slice, os, opt_line) {
                                    match entry.key_name.as_str() {
                                        "start chain" => {
                                            start_chain_on_node = Some(parse_chain_and_direction(
                                                entry.value_raw.as_deref(),
                                            ));
                                        }
                                        "on chain" => {
                                            let parsed = entry
                                                .value_raw
                                                .as_deref()
                                                .filter(|v| !strip_outer_braces(v).is_empty())
                                                .map(|v| parse_chain_and_direction(Some(v)));
                                            on_chain_val = Some(parsed);
                                        }
                                        "join" => {
                                            let val = entry
                                                .value_raw
                                                .as_deref()
                                                .map(|v| strip_outer_braces(v).to_owned())
                                                .unwrap_or_default();
                                            join_raw = Some(val);
                                        }
                                        "name" if node_name.is_none() => {
                                            let n = entry
                                                .value_raw
                                                .as_deref()
                                                .map(strip_outer_braces)
                                                .filter(|v| !v.is_empty());
                                            if let Some(val) = n {
                                                node_name = Some(val.to_owned());
                                            }
                                        }
                                        _ => {}
                                    }
                                }
                            }

                            if start_chain_on_node.is_some() || on_chain_val.is_some() {
                                let scope_chain = scope_chain_stack.last().cloned().flatten();
                                let (chain_name, direction) =
                                    match (on_chain_val.flatten(), start_chain_on_node) {
                                        (Some((on_name, on_dir)), Some((_, sc_dir))) => {
                                            (on_name, on_dir.or(sc_dir))
                                        }
                                        (Some((on_name, on_dir)), None) => (on_name, on_dir),
                                        (None, Some((sc_name, sc_dir))) => (sc_name, sc_dir),
                                        (None, None) => (
                                            scope_chain.unwrap_or_else(|| "default".to_owned()),
                                            None,
                                        ),
                                    };

                                let content = parts
                                    .content
                                    .filter(|&(cs, ce)| ce >= cs + 2)
                                    .and_then(|(cs, ce)| source.get(cs + 1..ce - 1))
                                    .map(trim_slice_ws_and_comments)
                                    .unwrap_or("")
                                    .to_owned();

                                let chain_idx = ensure_chain_index(
                                    &mut chains,
                                    &chain_name,
                                    direction.as_deref(),
                                );
                                chains[chain_idx].nodes.push(ChainNodeSpec {
                                    name: node_name,
                                    on_chain: Some(chain_name),
                                    join_raw,
                                    content,
                                    span: lines.span(pos, stmt_end),
                                });
                            }
                            pos = stmt_end;
                            continue;
                        }
                    }
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
            }
            _ => {
                pos = utf8_step(bytes, pos);
            }
        }
    }

    chains
}

// ============================================================================
// 3. Trees & Mindmaps (trees, mindmap libraries)
// ============================================================================

struct TreeHeader {
    options_raw: Option<String>,
    label: String,
    after: usize,
}

fn parse_tree_node_header(stmt_src: &str, bytes: &[u8], start: usize, limit: usize) -> TreeHeader {
    let mut pos = start;
    let mut options_raw: Option<String> = None;
    let mut label = String::new();

    while pos < limit {
        let cur = skip_ws_and_comments(bytes, pos);
        if cur >= limit || bytes[cur] == b';' {
            pos = cur;
            break;
        }
        match bytes[cur] {
            b'[' if options_raw.is_none() => {
                let Some(close) = scan_balanced_brackets(bytes, cur).filter(|&c| c <= limit) else {
                    break;
                };
                options_raw = stmt_src.get(cur..close).map(str::to_owned);
                pos = close;
            }
            b'(' => {
                let Some(close) = scan_balanced_parens_checked(bytes, cur)
                    .ok()
                    .flatten()
                    .filter(|&c| c <= limit)
                else {
                    break;
                };
                pos = close;
            }
            b'a' if match_keyword(bytes, cur, b"at").is_some() => {
                let after_at = skip_ws_and_comments(bytes, cur + 2);
                if after_at < limit
                    && bytes[after_at] == b'('
                    && let Some(close) = scan_balanced_parens_checked(bytes, after_at)
                        .ok()
                        .flatten()
                        .filter(|&c| c <= limit)
                {
                    pos = close;
                } else {
                    break;
                }
            }
            b'{' => {
                let Some(close) = scan_balanced_braces(bytes, cur).filter(|&c| c <= limit) else {
                    break;
                };
                label = stmt_src
                    .get(cur + 1..close - 1)
                    .map(trim_slice_ws_and_comments)
                    .unwrap_or("")
                    .to_owned();
                pos = close;
                break;
            }
            _ => break,
        }
    }

    TreeHeader {
        options_raw,
        label,
        after: pos,
    }
}

struct TreeParseCtx<'a> {
    stmt_src: &'a str,
    bytes: &'a [u8],
    lines: &'a LineIndex,
    base_offset: usize,
    node_count: usize,
}

fn parse_single_tree_child(
    ctx: &mut TreeParseCtx<'_>,
    child_start: usize,
    limit: usize,
    depth: usize,
) -> Option<(TreeNodeSpec, usize)> {
    let stmt_src = ctx.stmt_src;
    let bytes = ctx.bytes;
    let lines = ctx.lines;
    let base_offset = ctx.base_offset;

    if depth > MAX_TREE_DEPTH || ctx.node_count >= MAX_TREE_NODES {
        return None;
    }
    ctx.node_count += 1;

    let mut pos = match_keyword(bytes, child_start, b"child")?;
    let mut child_options_raw: Option<String> = None;

    loop {
        let cur = skip_ws_and_comments(bytes, pos);
        if cur >= limit {
            return None;
        }
        if bytes[cur] == b'[' && child_options_raw.is_none() {
            let close = scan_balanced_brackets(bytes, cur).filter(|&c| c <= limit)?;
            child_options_raw = stmt_src.get(cur..close).map(str::to_owned);
            pos = close;
            continue;
        }
        if let Some(after_foreach) = match_keyword(bytes, cur, b"foreach") {
            let mut fcur = skip_ws_and_comments(bytes, after_foreach);
            while fcur < limit && bytes[fcur] != b'{' {
                if bytes[fcur] == b'[' {
                    let Some(close) = scan_balanced_brackets(bytes, fcur) else {
                        break;
                    };
                    fcur = close;
                    continue;
                }
                if bytes[fcur] == b'\\'
                    && let Some((_, after_cmd)) = read_control_seq(bytes, fcur)
                {
                    fcur = after_cmd;
                    continue;
                }
                if let Some(after_in) = match_keyword(bytes, fcur, b"in") {
                    let list_pos = skip_ws_and_comments(bytes, after_in);
                    if bytes.get(list_pos) == Some(&b'{')
                        && let Some(close) = scan_balanced_braces(bytes, list_pos)
                    {
                        fcur = close;
                        break;
                    }
                }
                fcur = utf8_step(bytes, fcur);
            }
            pos = fcur;
            continue;
        }
        pos = cur;
        break;
    }

    if bytes.get(pos) != Some(&b'{') {
        // Handle valueless `child[missing]` leaf forms cleanly.
        let span = shifted_span(lines, base_offset, 1, child_start, pos);
        return Some((
            TreeNodeSpec {
                depth,
                options_raw: child_options_raw,
                label: String::new(),
                edge_options_raw: None,
                children: Vec::new(),
                span,
            },
            pos,
        ));
    }

    let brace_close = scan_balanced_braces(bytes, pos).filter(|&c| c <= limit)?;
    let inner_start = pos + 1;
    let inner_end = brace_close - 1;

    let mut cur = inner_start;
    let mut options_raw: Option<String> = None;
    let mut label = String::new();
    let mut saw_node = false;
    let mut edge_options_raw: Option<String> = None;
    let mut children: Vec<TreeNodeSpec> = Vec::new();
    let mut fallback_text_end = inner_start;

    while cur < inner_end {
        cur = skip_ws_and_comments(bytes, cur);
        if cur >= inner_end {
            break;
        }
        if let Some(after_node) =
            match_keyword(bytes, cur, b"node").or_else(|| match_keyword(bytes, cur, b"coordinate"))
        {
            if !saw_node {
                let hdr = parse_tree_node_header(stmt_src, bytes, after_node, inner_end);
                options_raw = hdr.options_raw;
                label = hdr.label;
                saw_node = true;
                cur = hdr.after;
                continue;
            }
            let hdr = parse_tree_node_header(stmt_src, bytes, after_node, inner_end);
            cur = hdr.after;
            continue;
        }
        if match_keyword(bytes, cur, b"child").is_some() {
            let (child_node, next_pos) = parse_single_tree_child(ctx, cur, inner_end, depth + 1)?;
            children.push(child_node);
            cur = next_pos;
            continue;
        }
        if let Some(after_edge) =
            match_multiword_keyword(bytes, cur, &[b"edge", b"from", b"parent"])
        {
            let mut ecur = skip_ws_and_comments(bytes, after_edge);
            if ecur < inner_end
                && bytes[ecur] == b'['
                && let Some(close) = scan_balanced_brackets(bytes, ecur)
                && close <= inner_end
            {
                edge_options_raw = stmt_src.get(ecur..close).map(str::to_owned);
                ecur = close;
            }
            // Skip any inline `node[...]{...}` attached to `edge from parent`.
            loop {
                let npos = skip_ws_and_comments(bytes, ecur);
                if let Some(after_n) = match_keyword(bytes, npos, b"node")
                    .or_else(|| match_keyword(bytes, npos, b"coordinate"))
                {
                    let hdr = parse_tree_node_header(stmt_src, bytes, after_n, inner_end);
                    ecur = hdr.after;
                } else {
                    ecur = npos;
                    break;
                }
            }
            cur = ecur;
            continue;
        }
        if !saw_node && children.is_empty() && edge_options_raw.is_none() {
            if bytes[cur] == b'\\' {
                if let Some(after_verb) = skip_verb(bytes, cur) {
                    cur = after_verb.min(inner_end);
                } else if let Some((_, after_cmd)) = read_control_seq(bytes, cur) {
                    cur = after_cmd.min(inner_end);
                } else {
                    cur += 1;
                }
            } else if bytes[cur] == b'{' {
                cur = scan_balanced_braces(bytes, cur)
                    .unwrap_or(cur + 1)
                    .min(inner_end);
            } else {
                cur = utf8_step(bytes, cur).min(inner_end);
            }
            fallback_text_end = cur;
        } else {
            cur = utf8_step(bytes, cur).min(inner_end);
        }
    }

    if !saw_node && fallback_text_end > inner_start {
        label = stmt_src
            .get(inner_start..fallback_text_end)
            .map(trim_slice_ws_and_comments)
            .unwrap_or("")
            .to_owned();
    }

    let span = shifted_span(lines, base_offset, 1, child_start, brace_close);
    Some((
        TreeNodeSpec {
            depth,
            options_raw: options_raw.or(child_options_raw),
            label,
            edge_options_raw,
            children,
            span,
        },
        brace_close,
    ))
}

/// Recursively parse a TikZ tree or mindmap statement (`\node ... child[...] { ... };` or
/// `\path[mindmap] node[root concept] {...} child ...;`).
///
/// Returns `None` if the input is not a tree-starting node/path statement or exceeds
/// [`MAX_TREE_DEPTH`] or the node budget.
#[must_use]
pub fn parse_tikz_tree(stmt_src: &str, base_offset: usize) -> Option<TreeNodeSpec> {
    let bytes = stmt_src.as_bytes();
    let lines = LineIndex::new(bytes);

    let cmd_start = skip_ws_and_comments(bytes, 0);
    let (cmd, after_cmd) = read_control_seq(bytes, cmd_start)?;
    let stmt_end = scan_statement_until_semicolon(bytes, cmd_start).unwrap_or(bytes.len());

    let node_header_start = match cmd {
        b"node" | b"coordinate" => after_cmd,
        b"path" => {
            let mut cur = skip_ws_and_comments(bytes, after_cmd);
            while cur < stmt_end && bytes[cur] == b'[' {
                let close = scan_balanced_brackets(bytes, cur).filter(|&c| c <= stmt_end)?;
                cur = skip_ws_and_comments(bytes, close);
            }
            match_keyword(bytes, cur, b"node")
                .or_else(|| match_keyword(bytes, cur, b"coordinate"))?
        }
        _ => return None,
    };

    let root_hdr = parse_tree_node_header(stmt_src, bytes, node_header_start, stmt_end);
    let mut children = Vec::new();
    let mut cur = root_hdr.after;
    let mut last_end = root_hdr.after;
    let mut ctx = TreeParseCtx {
        stmt_src,
        bytes,
        lines: &lines,
        base_offset,
        node_count: 1,
    };

    while cur < stmt_end {
        cur = skip_ws_and_comments(bytes, cur);
        if cur >= stmt_end || bytes[cur] == b';' {
            if cur < stmt_end && bytes[cur] == b';' {
                last_end = cur + 1;
            }
            break;
        }
        if match_keyword(bytes, cur, b"child").is_some() {
            let (child, next_pos) = parse_single_tree_child(&mut ctx, cur, stmt_end, 1)?;
            children.push(child);
            cur = next_pos;
            last_end = next_pos;
        } else {
            break;
        }
    }

    Some(TreeNodeSpec {
        depth: 0,
        options_raw: root_hdr.options_raw,
        label: root_hdr.label,
        edge_options_raw: None,
        children,
        span: shifted_span(&lines, base_offset, 1, cmd_start, last_end),
    })
}

// ============================================================================
// 4. Graphs (graphs library & Lua graphdrawing guard)
// ============================================================================

fn find_gd_key_in_options(
    options_src: &str,
    base_offset: usize,
    start_line: usize,
    depth: usize,
) -> Option<(usize, String)> {
    if depth > MAX_OPTION_SCAN_DEPTH {
        return None;
    }
    for entry in parse_pgfkeys_ast(options_src, base_offset, start_line) {
        if let Some(&gd_key) = KNOWN_GD_LAYOUT_KEYS.iter().find(|&&k| k == entry.key_name) {
            return Some((entry.key_span.line_start, gd_key.to_owned()));
        }
        if let Some(val_raw) = entry.value_raw.as_deref()
            && let Some(val_span) = entry.value_span
            && matches!(
                entry.handler,
                Some(
                    PgfKeyHandler::Style | PgfKeyHandler::AppendStyle | PgfKeyHandler::PrefixStyle
                ) | None
            )
        {
            let trimmed = val_raw.trim();
            if trimmed.starts_with('{')
                && trimmed.ends_with('}')
                && let Some(found) =
                    find_gd_key_in_options(trimmed, val_span.start, val_span.line_start, depth + 1)
            {
                return Some(found);
            }
        }
    }
    None
}

fn match_graph_edge_op(bytes: &[u8], pos: usize, limit: usize) -> Option<&'static str> {
    let slice = bytes.get(pos..limit)?;
    GRAPH_EDGE_OPS
        .iter()
        .find(|&&op| slice.starts_with(op.as_bytes()))
        .copied()
}

fn split_graph_items(src: &str) -> Vec<&str> {
    let bytes = src.as_bytes();
    let mut items = Vec::new();
    let mut start = 0usize;
    let mut pos = 0usize;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;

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
            b'"' => {
                pos = skip_quoted_string(bytes, pos, bytes.len());
                continue;
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' if brace_depth == 0 => bracket_depth += 1,
            b']' if brace_depth == 0 => bracket_depth = bracket_depth.saturating_sub(1),
            b'(' if brace_depth == 0 && bracket_depth == 0 => paren_depth += 1,
            b')' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth = paren_depth.saturating_sub(1);
            }
            b',' | b';' if brace_depth == 0 && bracket_depth == 0 && paren_depth == 0 => {
                if let Some(piece) = src.get(start..pos) {
                    let trimmed = trim_slice_ws_and_comments(piece);
                    if !trimmed.is_empty() {
                        items.push(trimmed);
                    }
                }
                pos += 1;
                start = pos;
                continue;
            }
            _ => {}
        }
        pos = utf8_step(bytes, pos);
    }

    if let Some(tail) = src.get(start..) {
        let trimmed = trim_slice_ws_and_comments(tail);
        if !trimmed.is_empty() {
            items.push(trimmed);
        }
    }
    items
}

fn clean_graph_node_name(raw: &str) -> Option<String> {
    let trimmed = trim_slice_ws_and_comments(raw);
    if trimmed.is_empty() {
        return None;
    }
    let bytes = trimmed.as_bytes();
    if bytes[0] == b'"' {
        let end = skip_quoted_string(bytes, 0, bytes.len());
        if end >= 2 && bytes.get(end - 1) == Some(&b'"') {
            let inner = trimmed.get(1..end - 1)?.trim();
            return (!inner.is_empty()).then(|| inner.to_owned());
        }
    }

    // Stop before display label separator `/`, `as`, or node option bracket `[`.
    let mut pos = 0usize;
    let mut end = bytes.len();
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    while pos < bytes.len() {
        match bytes[pos] {
            b'\\' => {
                if let Some((_, after)) = read_control_seq(bytes, pos) {
                    pos = after;
                    continue;
                }
                pos += 1;
                continue;
            }
            b'"' => {
                pos = skip_quoted_string(bytes, pos, bytes.len());
                continue;
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'(' if brace_depth == 0 => paren_depth += 1,
            b')' if brace_depth == 0 => paren_depth = paren_depth.saturating_sub(1),
            b'[' | b'/' if brace_depth == 0 && paren_depth == 0 => {
                end = pos;
                break;
            }
            _ => {}
        }
        pos = utf8_step(bytes, pos);
    }

    let head = trim_slice_ws_and_comments(trimmed.get(..end)?);
    let head = split_top_level_keyword(head, "as")
        .map(|(left, _)| left)
        .unwrap_or(head);
    let head = head.trim();
    if head.is_empty() {
        None
    } else {
        Some(head.to_owned())
    }
}

enum GraphTerm<'a> {
    Node(String),
    Group(&'a str),
}

fn expand_graph_chain(
    chain_src: &str,
    depth: usize,
    edges: &mut Vec<GraphEdgeSpec>,
    gd_key_found: &mut Option<(usize, String)>,
    chain_base_offset: usize,
    chain_start_line: usize,
) -> (Vec<String>, Vec<String>) {
    if depth > MAX_TREE_DEPTH || edges.len() >= MAX_GRAPH_EDGES {
        return (Vec::new(), Vec::new());
    }

    let bytes = chain_src.as_bytes();
    let chain_lines = LineIndex::new(bytes);
    let mut pos = 0usize;
    let mut first_entries: Vec<String> = Vec::new();
    let mut prev_exits: Vec<String> = Vec::new();
    let mut pending_op: Option<&'static str> = None;
    let mut has_first = false;

    while pos < bytes.len() {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= bytes.len() {
            break;
        }

        let term: Option<GraphTerm<'_>> = if bytes[pos] == b'{' {
            let Some(close) = scan_balanced_braces(bytes, pos) else {
                break;
            };
            let inner = chain_src.get(pos + 1..close - 1).unwrap_or("");
            pos = close;
            Some(GraphTerm::Group(inner))
        } else {
            let term_start = pos;
            let mut cur = pos;
            let mut brace_depth = 0usize;
            let mut bracket_depth = 0usize;
            let mut paren_depth = 0usize;
            let mut subgraph_inner: Option<&str> = None;

            if let Some(after_sg) = match_keyword(bytes, cur, b"subgraph") {
                cur = skip_ws_and_comments(bytes, after_sg);
                while cur < bytes.len() {
                    if bytes[cur] == b'[' {
                        let Some(close) = scan_balanced_brackets(bytes, cur) else {
                            break;
                        };
                        if gd_key_found.is_none()
                            && let Some(opt_slice) = chain_src.get(cur..close)
                        {
                            let opt_line = chain_start_line.max(1)
                                + chain_lines.line_at(cur).saturating_sub(1);
                            *gd_key_found = find_gd_key_in_options(
                                opt_slice,
                                chain_base_offset + cur,
                                opt_line,
                                0,
                            );
                        }
                        cur = skip_ws_and_comments(bytes, close);
                        continue;
                    }
                    if bytes[cur] == b'{' {
                        if let Some(close) = scan_balanced_braces(bytes, cur) {
                            subgraph_inner = chain_src.get(cur + 1..close - 1);
                            cur = close;
                        }
                        break;
                    }
                    if match_graph_edge_op(bytes, cur, bytes.len()).is_some() {
                        break;
                    }
                    cur = utf8_step(bytes, cur);
                }
                pos = cur;
                subgraph_inner.map(GraphTerm::Group)
            } else {
                while cur < bytes.len() {
                    match bytes[cur] {
                        b'%' if !is_escaped(bytes, cur) => {
                            cur = skip_comment_line(bytes, cur);
                            continue;
                        }
                        b'\\' => {
                            if let Some(after_verb) = skip_verb(bytes, cur) {
                                cur = after_verb;
                                continue;
                            }
                            if let Some((_, after_cmd)) = read_control_seq(bytes, cur) {
                                cur = after_cmd;
                                continue;
                            }
                            cur += 1;
                            continue;
                        }
                        b'"' => {
                            cur = skip_quoted_string(bytes, cur, bytes.len());
                            continue;
                        }
                        b'{' => {
                            brace_depth += 1;
                            cur += 1;
                            continue;
                        }
                        b'}' => {
                            brace_depth = brace_depth.saturating_sub(1);
                            cur += 1;
                            continue;
                        }
                        b'[' if brace_depth == 0 => {
                            if let Some(close) = scan_balanced_brackets(bytes, cur) {
                                if gd_key_found.is_none()
                                    && let Some(opt_slice) = chain_src.get(cur..close)
                                {
                                    let opt_line = chain_start_line.max(1)
                                        + chain_lines.line_at(cur).saturating_sub(1);
                                    *gd_key_found = find_gd_key_in_options(
                                        opt_slice,
                                        chain_base_offset + cur,
                                        opt_line,
                                        0,
                                    );
                                }
                                cur = close;
                                continue;
                            }
                            bracket_depth += 1;
                            cur += 1;
                            continue;
                        }
                        b']' if brace_depth == 0 => {
                            bracket_depth = bracket_depth.saturating_sub(1);
                            cur += 1;
                            continue;
                        }
                        b'(' if brace_depth == 0 && bracket_depth == 0 => {
                            paren_depth += 1;
                            cur += 1;
                            continue;
                        }
                        b')' if brace_depth == 0 && bracket_depth == 0 => {
                            paren_depth = paren_depth.saturating_sub(1);
                            cur += 1;
                            continue;
                        }
                        _ => {
                            if brace_depth == 0
                                && bracket_depth == 0
                                && paren_depth == 0
                                && match_graph_edge_op(bytes, cur, bytes.len()).is_some()
                            {
                                break;
                            }
                        }
                    }
                    cur = utf8_step(bytes, cur);
                }
                pos = cur;
                chain_src
                    .get(term_start..cur)
                    .and_then(clean_graph_node_name)
                    .map(GraphTerm::Node)
            }
        };

        if let Some(parsed_term) = term {
            let (entries, exits) = match parsed_term {
                GraphTerm::Node(name) => (vec![name.clone()], vec![name]),
                GraphTerm::Group(inner) => {
                    let mut group_entries = Vec::new();
                    let mut group_exits = Vec::new();
                    for item in split_graph_items(inner)
                        .into_iter()
                        .take(MAX_GRAPH_GROUP_ITEMS)
                    {
                        let (ie, ix) = expand_graph_chain(
                            item,
                            depth + 1,
                            edges,
                            gd_key_found,
                            chain_base_offset,
                            chain_start_line,
                        );
                        group_entries.extend(ie);
                        group_exits.extend(ix);
                        if edges.len() >= MAX_GRAPH_EDGES {
                            break;
                        }
                    }
                    (group_entries, group_exits)
                }
            };

            if let Some(op) = pending_op.take() {
                for from in &prev_exits {
                    for to in &entries {
                        if edges.len() >= MAX_GRAPH_EDGES {
                            break;
                        }
                        edges.push(GraphEdgeSpec {
                            from: from.clone(),
                            to: to.clone(),
                            op: op.to_owned(),
                        });
                    }
                    if edges.len() >= MAX_GRAPH_EDGES {
                        break;
                    }
                }
            }

            if !has_first {
                first_entries = entries;
                has_first = true;
            }
            prev_exits = exits;
        }

        pos = skip_ws_and_comments(bytes, pos);
        if let Some(op) = match_graph_edge_op(bytes, pos, bytes.len()) {
            pending_op = Some(op);
            pos += op.len();
            // Skip optional edge options like `->[red, bend left]` after the operator.
            loop {
                let next = skip_ws_and_comments(bytes, pos);
                if bytes.get(next) == Some(&b'[')
                    && let Some(close) = scan_balanced_brackets(bytes, next)
                {
                    if gd_key_found.is_none()
                        && let Some(opt_slice) = chain_src.get(next..close)
                    {
                        let opt_line =
                            chain_start_line.max(1) + chain_lines.line_at(next).saturating_sub(1);
                        *gd_key_found = find_gd_key_in_options(
                            opt_slice,
                            chain_base_offset + next,
                            opt_line,
                            0,
                        );
                    }
                    pos = close;
                } else {
                    pos = next;
                    break;
                }
            }
        } else if pos < bytes.len() {
            // Avoid stalling on unrecognized tokens.
            pos = utf8_step(bytes, pos);
        }
    }

    (first_entries, prev_exits)
}

/// Parse a TikZ `\graph` statement (or `\tikz \graph ...` / `graph ...`) and expand its edge
/// chains (including `{b, c}` groups such as `a -> {b, c} -> d`).
///
/// Also inspects graph options for LuaLaTeX-only `graphdrawing` layouts.
#[must_use]
pub fn parse_graph_spec(stmt_src: &str, base_offset: usize) -> Option<GraphSpec> {
    let bytes = stmt_src.as_bytes();
    let lines = LineIndex::new(bytes);

    let start = skip_ws_and_comments(bytes, 0);
    let mut cur = if let Some((cmd, after_cmd)) = read_control_seq(bytes, start) {
        match cmd {
            b"graph" => after_cmd,
            b"tikz" => {
                let mut tcur = skip_ws_and_comments(bytes, after_cmd);
                if bytes.get(tcur) == Some(&b'[')
                    && let Some(close) = scan_balanced_brackets(bytes, tcur)
                {
                    tcur = skip_ws_and_comments(bytes, close);
                }
                let (gcmd, gafter) = read_control_seq(bytes, tcur)?;
                if gcmd != b"graph" {
                    return None;
                }
                gafter
            }
            _ => return None,
        }
    } else {
        match_keyword(bytes, start, b"graph")?
    };

    let mut options_raw: Option<String> = None;
    let mut gd_key_found: Option<(usize, String)> = None;

    cur = skip_ws_and_comments(bytes, cur);
    if bytes.get(cur) == Some(&b'[') {
        let close = scan_balanced_brackets(bytes, cur)?;
        if let Some(opt_slice) = stmt_src.get(cur..close) {
            options_raw = Some(opt_slice.to_owned());
            gd_key_found =
                find_gd_key_in_options(opt_slice, base_offset + cur, lines.line_at(cur), 0);
        }
        cur = skip_ws_and_comments(bytes, close);
    }

    if bytes.get(cur) != Some(&b'{') {
        return None;
    }
    let body_close = scan_balanced_braces(bytes, cur)?;
    let body_inner = stmt_src.get(cur + 1..body_close - 1)?;
    let body_raw = trim_slice_ws_and_comments(body_inner).to_owned();

    let mut stmt_end = body_close;
    let after_body = skip_ws_and_comments(bytes, body_close);
    if bytes.get(after_body) == Some(&b';') {
        stmt_end = after_body + 1;
    }

    let mut edges = Vec::new();
    let body_start_line = lines.line_at(cur + 1);
    for item in split_graph_items(body_inner)
        .into_iter()
        .take(MAX_GRAPH_GROUP_ITEMS)
    {
        expand_graph_chain(
            item,
            0,
            &mut edges,
            &mut gd_key_found,
            base_offset + cur + 1,
            body_start_line,
        );
        if edges.len() >= MAX_GRAPH_EDGES {
            break;
        }
    }

    let uses_graphdrawing_layout = gd_key_found.is_some();
    let lua_reason = gd_key_found.map(|(_, key)| {
        format!("Раскладка «{key}» из TikZ graphdrawing требует компилятора LuaLaTeX (AI88 #68)")
    });

    Some(GraphSpec {
        options_raw,
        body_raw,
        edges,
        uses_graphdrawing_layout,
        requires_lualatex: uses_graphdrawing_layout,
        lua_reason,
        span: shifted_span(&lines, base_offset, 1, start, stmt_end),
    })
}

/// Detect whether `source` requires LuaLaTeX due to `\usetikzlibrary{...graphdrawing...}`,
/// `\usegdlibrary{...}`, or known `graphdrawing` layout keys in option lists or `\tikzset`.
///
/// Comments (`%`), `\verb`, and verbatim environments are ignored.
/// Returns `(1_based_line, reason_ru)` for the first match found.
#[must_use]
pub fn detect_graphdrawing_lualatex_requirement(source: &str) -> Option<(usize, String)> {
    let bytes = source.as_bytes();
    let lines = LineIndex::new(bytes);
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
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    if cmd == b"usetikzlibrary" {
                        let open = skip_ws_and_comments(bytes, after_cmd);
                        if bytes.get(open) == Some(&b'{')
                            && let Some(close) = scan_balanced_braces(bytes, open)
                        {
                            if let Some(inner) = source.get(open + 1..close - 1) {
                                for lib in inner.split(',') {
                                    let name = lib.trim();
                                    if name == "graphdrawing" || name.starts_with("graphdrawing.") {
                                        let line = lines.line_at(open);
                                        return Some((
                                            line,
                                            format!(
                                                "Библиотека TikZ «{name}» требует компилятора \
                                                 LuaLaTeX (несовместима с XeLaTeX/pdfLaTeX)"
                                            ),
                                        ));
                                    }
                                }
                            }
                            pos = close;
                            continue;
                        }
                    } else if cmd == b"usegdlibrary" {
                        let open = skip_ws_and_comments(bytes, after_cmd);
                        if bytes.get(open) == Some(&b'{')
                            && let Some(close) = scan_balanced_braces(bytes, open)
                        {
                            let libs = source.get(open + 1..close - 1).map(str::trim).unwrap_or("");
                            let line = lines.line_at(pos);
                            return Some((
                                line,
                                format!(
                                    "Команда \\usegdlibrary{{{libs}}} относится к graphdrawing \
                                     и требует компилятора LuaLaTeX"
                                ),
                            ));
                        }
                    } else if cmd == b"tikzset" {
                        let open = skip_ws_and_comments(bytes, after_cmd);
                        if bytes.get(open) == Some(&b'{')
                            && let Some(close) = scan_balanced_braces(bytes, open)
                        {
                            if let Some(slice) = source.get(open..close)
                                && let Some((line, key)) =
                                    find_gd_key_in_options(slice, open, lines.line_at(open), 0)
                            {
                                return Some((
                                    line,
                                    format!(
                                        "Раскладка «{key}» из TikZ graphdrawing требует \
                                         компилятора LuaLaTeX (AI88 #68)"
                                    ),
                                ));
                            }
                            pos = close;
                            continue;
                        }
                    }
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
            }
            b'[' => {
                if let Some(close) = scan_balanced_brackets(bytes, pos) {
                    if let Some(slice) = source.get(pos..close)
                        && let Some((line, key)) =
                            find_gd_key_in_options(slice, pos, lines.line_at(pos), 0)
                    {
                        return Some((
                            line,
                            format!(
                                "Раскладка «{key}» из TikZ graphdrawing требует компилятора \
                                 LuaLaTeX (AI88 #68)"
                            ),
                        ));
                    }
                    pos = close;
                    continue;
                }
                pos += 1;
            }
            _ => {
                pos = utf8_step(bytes, pos);
            }
        }
    }

    None
}

// ============================================================================
// Unit tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn apply_plan(source: &str, plan: &CstPatchPlan) -> String {
        assert!(plan.ok, "patch plan refused: {:?}", plan.refusal_ru);
        let mut out = source.to_owned();
        let mut edits = plan.edits.clone();
        edits.sort_by_key(|e| std::cmp::Reverse(e.start_byte));
        for edit in edits {
            assert_eq!(&out[edit.start_byte..edit.end_byte], edit.expected_old);
            out.replace_range(edit.start_byte..edit.end_byte, &edit.replacement);
        }
        out
    }

    #[test]
    fn parses_matrix_with_ampersand_replacement_nested_braces_and_row_skips() {
        let src = "\\matrix[matrix of math nodes, ampersand replacement=\\&, row sep=4pt, column sep=8pt] (M) {\n\
  {a \\& b} \\& c % note\n\
  \\\\[4pt]\n\
  d \\& {e \\\\ f} \\\\\n\
};";
        let spec = parse_matrix_spec(src, 0, 1).expect("matrix parsed");
        assert_eq!(spec.name.as_deref(), Some("M"));
        assert!(!spec.is_matrix_of_nodes);
        assert!(spec.is_matrix_of_math_nodes);
        assert_eq!(spec.ampersand_replacement.as_deref(), Some("\\&"));
        assert_eq!(spec.row_sep.as_deref(), Some("4pt"));
        assert_eq!(spec.column_sep.as_deref(), Some("8pt"));
        assert_eq!(spec.rows.len(), 2);
        assert_eq!(spec.row_skips, vec![Some("4pt".to_owned()), None]);

        assert_eq!(spec.rows[0].len(), 2);
        assert_eq!(spec.rows[0][0].content, "{a \\& b}");
        assert_eq!(spec.rows[0][0].coord_name.as_deref(), Some("M-1-1"));
        assert_eq!(spec.rows[0][1].content, "c");
        assert_eq!(spec.rows[0][1].coord_name.as_deref(), Some("M-1-2"));

        assert_eq!(spec.rows[1].len(), 2);
        assert_eq!(spec.rows[1][0].content, "d");
        assert_eq!(spec.rows[1][0].coord_name.as_deref(), Some("M-2-1"));
        assert_eq!(spec.rows[1][1].content, "{e \\\\ f}");
        assert_eq!(spec.rows[1][1].coord_name.as_deref(), Some("M-2-2"));
    }

    #[test]
    fn parses_matrix_with_default_ampersand_and_nested_group() {
        let src = "\\node[matrix, matrix of nodes] (T) { {a & b} & \\verb|x&y| \\\\ z & w \\\\ };";
        let spec = parse_matrix_spec(src, 0, 1).expect("node matrix parsed");
        assert!(spec.is_matrix_of_nodes);
        assert_eq!(spec.rows.len(), 2);
        assert_eq!(spec.rows[0][0].content, "{a & b}");
        assert_eq!(spec.rows[0][1].content, "\\verb|x&y|");
        assert_eq!(spec.rows[0][1].coord_name.as_deref(), Some("T-1-2"));
        assert_eq!(spec.rows[1][0].content, "z");
        assert_eq!(spec.rows[1][1].content, "w");
    }

    #[test]
    fn plans_surgical_matrix_cell_patch_and_rejects_unsafe_inputs() {
        let src = "\\begin{tikzpicture}\r\n\
\\matrix[matrix of nodes] (M) {\r\n\
  Alpha & Beta % keep comment\r\n\
  \\\\\r\n\
  Gamma & Delta \\\\\r\n\
};\r\n\
\\end{tikzpicture}\r\n";
        let start = src.find("\\matrix").expect("matrix start");
        let end = src.find("};").expect("matrix end") + 2;
        let lines = LineIndex::new(src.as_bytes());
        let span = lines.span(start, end);

        let plan = plan_patch_matrix_cell(src, span.clone(), 0, 1, "Привет");
        let patched = apply_plan(src, &plan);
        assert!(patched.contains("Alpha & Привет % keep comment\r\n"));
        assert!(patched.contains("Gamma & Delta \\\\\r\n"));

        // Reject unescaped comment, newline, Class C token, legacy marker, unbalanced braces.
        assert!(!plan_patch_matrix_cell(src, span.clone(), 0, 0, "ok % bad").ok);
        assert!(!plan_patch_matrix_cell(src, span.clone(), 0, 0, "a\nb").ok);
        assert!(!plan_patch_matrix_cell(src, span.clone(), 0, 0, "\\write18{id}").ok);
        assert!(!plan_patch_matrix_cell(src, span.clone(), 0, 0, "x tikzarium:n1:abcd").ok);
        assert!(!plan_patch_matrix_cell(src, span.clone(), 0, 0, "{unclosed").ok);
        assert!(!plan_patch_matrix_cell(src, span, 5, 0, "oob").ok);
    }

    #[test]
    fn detects_beamer_matrix_ampersand_conflicts_respecting_fragile_and_comments() {
        let src = "\\documentclass{beamer}\n\
\\begin{document}\n\
\\begin{frame}{Bad}\n\
\\begin{tikzpicture}\n\
  \\matrix[matrix of nodes] (A) { a & b \\\\ };\n\
  \\matrix[matrix of nodes, ampersand replacement=\\&] (B) { a \\& b \\\\ };\n\
  % \\matrix { comment & ignored \\\\ };\n\
\\end{tikzpicture}\n\
\\end{frame}\n\
\\begin{frame}[fragile]{Safe}\n\
\\begin{tikzpicture}\n\
  \\matrix[matrix of nodes] (C) { a & b \\\\ };\n\
  \\node[matrix] (D) { x & y \\\\ };\n\
\\end{tikzpicture}\n\
\\end{frame}\n\
\\begin{frame}<1->[t]{AlsoBad}\n\
\\begin{tikzpicture}\n\
  \\node[matrix, matrix of math nodes] (E) { 1 & 2 \\\\ };\n\
\\end{tikzpicture}\n\
\\end{frame}\n\
\\begin{verbatim}\n\
\\matrix { verbatim & ignored \\\\ };\n\
\\end{verbatim}\n\
\\end{document}\n";

        let conflicts = detect_matrix_beamer_ampersand_conflict(src);
        assert_eq!(conflicts, vec![5, 18]);

        let article = "\\documentclass{article}\n\
\\begin{tikzpicture}\n\
\\matrix { a & b \\\\ };\n\
\\end{tikzpicture}\n";
        assert!(detect_matrix_beamer_ampersand_conflict(article).is_empty());
    }

    #[test]
    fn inspects_chains_with_scope_and_join() {
        let src = "\\begin{tikzpicture}\n\
\\begin{scope}[start chain=flow going right]\n\
  \\node[on chain] (n1) {Старт};\n\
  \\node[on chain, join=by ->] (n2) {Шаг};\n\
  \\node[on chain, join] (n3) {Финиш};\n\
\\end{scope}\n\
% \\node[on chain] (ignored) {Нет};\n\
\\end{tikzpicture}\n";

        let chains = inspect_chains(src);
        assert_eq!(chains.len(), 1);
        assert_eq!(chains[0].chain_name, "flow");
        assert_eq!(chains[0].default_direction.as_deref(), Some("right"));
        assert_eq!(chains[0].nodes.len(), 3);
        assert_eq!(chains[0].nodes[0].name.as_deref(), Some("n1"));
        assert_eq!(chains[0].nodes[0].content, "Старт");
        assert!(chains[0].nodes[0].join_raw.is_none());
        assert_eq!(chains[0].nodes[1].join_raw.as_deref(), Some("by ->"));
        assert_eq!(chains[0].nodes[2].join_raw.as_deref(), Some(""));
    }

    #[test]
    fn parses_trees_mindmaps_and_enforces_max_tree_depth() {
        let tree_src = "\\path[mindmap]\n\
  node[root concept] {Root}\n\
    child[concept color=red] { node[concept] {A}\n\
      child { node[concept] {A1} edge from parent[thick] node[left] {e} }\n\
    }\n\
    child { node[concept] {B} };";
        let root = parse_tikz_tree(tree_src, 0).expect("tree parsed");
        assert_eq!(root.depth, 0);
        assert_eq!(root.label, "Root");
        assert_eq!(root.options_raw.as_deref(), Some("[root concept]"));
        assert_eq!(root.children.len(), 2);
        assert_eq!(root.children[0].label, "A");
        assert_eq!(root.children[0].children.len(), 1);
        assert_eq!(root.children[0].children[0].label, "A1");
        assert_eq!(
            root.children[0].children[0].edge_options_raw.as_deref(),
            Some("[thick]")
        );
        assert_eq!(root.children[1].label, "B");

        // Build depth MAX_TREE_DEPTH + 2 -> must return None without stack overflow.
        let mut deep = String::from("\\node {r}");
        for i in 0..=(MAX_TREE_DEPTH + 1) {
            deep.push_str(&format!(" child {{ node {{n{i}}}"));
        }
        for _ in 0..=(MAX_TREE_DEPTH + 1) {
            deep.push_str(" }");
        }
        deep.push(';');
        assert!(parse_tikz_tree(&deep, 0).is_none());
    }

    #[test]
    fn parses_graph_edge_expansion_and_flags_lualatex_graphdrawing() {
        let src = "\\graph[layered layout] { a -> {b, c} -> d; e -!- f };";
        let g = parse_graph_spec(src, 0).expect("graph parsed");
        assert!(g.uses_graphdrawing_layout);
        assert!(g.requires_lualatex);
        assert!(g.lua_reason.is_some());
        assert_eq!(
            g.edges,
            vec![
                GraphEdgeSpec {
                    from: "a".to_owned(),
                    to: "b".to_owned(),
                    op: "->".to_owned(),
                },
                GraphEdgeSpec {
                    from: "a".to_owned(),
                    to: "c".to_owned(),
                    op: "->".to_owned(),
                },
                GraphEdgeSpec {
                    from: "b".to_owned(),
                    to: "d".to_owned(),
                    op: "->".to_owned(),
                },
                GraphEdgeSpec {
                    from: "c".to_owned(),
                    to: "d".to_owned(),
                    op: "->".to_owned(),
                },
                GraphEdgeSpec {
                    from: "e".to_owned(),
                    to: "f".to_owned(),
                    op: "-!-".to_owned(),
                },
            ]
        );

        // AI88 #68 guard checks (masked comments/verb/verbatim must not trigger).
        let safe_doc = "% \\usetikzlibrary{graphdrawing}\n\
\\node {\\verb|\\usegdlibrary{trees}|};\n\
\\begin{verbatim}\n\
\\graph[spring layout] { a -- b };\n\
\\end{verbatim}\n";
        assert_eq!(detect_graphdrawing_lualatex_requirement(safe_doc), None);

        let lib_doc = "\\documentclass{standalone}\n\\usetikzlibrary{calc, graphdrawing}\n";
        let (line, reason) =
            detect_graphdrawing_lualatex_requirement(lib_doc).expect("must detect graphdrawing");
        assert_eq!(line, 2);
        assert!(reason.contains("LuaLaTeX"));

        let gd_doc = "\\documentclass{standalone}\n\n\\usegdlibrary{layered}\n";
        let (line2, _) =
            detect_graphdrawing_lualatex_requirement(gd_doc).expect("must detect usegdlibrary");
        assert_eq!(line2, 3);

        let key_doc =
            "\\begin{tikzpicture}\n\\graph[tree layout] { r -> {a, b} };\n\\end{tikzpicture}\n";
        let (line3, reason3) =
            detect_graphdrawing_lualatex_requirement(key_doc).expect("must detect layout key");
        assert_eq!(line3, 2);
        assert!(reason3.contains("tree layout"));
    }
}
