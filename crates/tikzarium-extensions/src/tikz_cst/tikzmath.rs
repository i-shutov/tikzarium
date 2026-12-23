//! Bounded inspector and evaluator for `\tikzmath{...}` blocks.
//!
//! Supports `real`, `int`, and `coordinate` declarations, assignments, `function`
//! definitions, `if ... then { ... } else { ... };` branches, and bounded
//! `for \i in { ... } { ... };` loops capped at [`MAX_FOR_STEPS`] total iterations.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::tikz_cst::lexer::{
    LineIndex, is_escaped, read_control_seq, scan_balanced_braces, scan_balanced_parens_checked,
    skip_comment_line, skip_ws_and_comments,
};
use crate::tikz_cst::model::ByteSpan;
use crate::tikz_cst::pgfmath::{
    MAX_EXPR_DEPTH, PgfMathEnv, UserMathFn, eval_pgfmath, split_top_level_commas,
};

/// Maximum total loop iterations executed across a single `\tikzmath` invocation.
pub const MAX_FOR_STEPS: usize = 1000;

/// Declared or inferred variable kind inside a `\tikzmath` block.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TikzMathVarKind {
    Real,
    Int,
    Coordinate,
    Unknown,
}

/// Single variable declaration or evaluated binding from a `\tikzmath` block.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TikzMathBinding {
    pub name: String,
    pub kind: TikzMathVarKind,
    pub expr_raw: String,
    pub value_num: Option<f64>,
    pub value_coord: Option<(f64, f64)>,
    pub span: ByteSpan,
}

/// Summary of inspected and evaluated `\tikzmath` statements.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TikzMathProgram {
    pub bindings: Vec<TikzMathBinding>,
    pub functions: Vec<String>,
    pub truncated: bool,
}

struct EvalState<'a> {
    env: &'a mut PgfMathEnv,
    program: TikzMathProgram,
    kinds: BTreeMap<String, TikzMathVarKind>,
    coords: BTreeMap<String, (f64, f64)>,
    steps: usize,
    base_offset: usize,
    line_offset: usize,
}

impl<'a> EvalState<'a> {
    fn span_in_doc(&self, line_index: &LineIndex, start: usize, end: usize) -> ByteSpan {
        let local = line_index.span(start, end);
        ByteSpan {
            start: self.base_offset + local.start,
            end: self.base_offset + local.end,
            line_start: self.line_offset + local.line_start,
            line_end: self.line_offset + local.line_end,
        }
    }

    fn record_binding(
        &mut self,
        name: String,
        kind: TikzMathVarKind,
        expr_raw: String,
        value_num: Option<f64>,
        value_coord: Option<(f64, f64)>,
        span: ByteSpan,
    ) {
        if let Some(existing) = self.program.bindings.iter_mut().find(|b| b.name == name) {
            if kind != TikzMathVarKind::Unknown {
                existing.kind = kind;
            }
            existing.expr_raw = expr_raw;
            existing.value_num = value_num;
            existing.value_coord = value_coord;
            existing.span = span;
        } else {
            self.program.bindings.push(TikzMathBinding {
                name,
                kind,
                expr_raw,
                value_num,
                value_coord,
                span,
            });
        }
    }
}

/// Inspect and evaluate a `\tikzmath` block body against `env`.
///
/// `block_src` may be either the inner statements or wrapped in a single outer `{...}` pair.
/// All returned [`ByteSpan`] values are shifted by `base_offset` and `start_line` (1-based).
pub fn inspect_and_eval_tikzmath(
    block_src: &str,
    base_offset: usize,
    start_line: usize,
    env: &mut PgfMathEnv,
) -> TikzMathProgram {
    let trimmed_bytes = block_src.as_bytes();
    let leading_ws = skip_ws_and_comments(trimmed_bytes, 0);
    let (inner_src, eff_base, eff_start_line) = if trimmed_bytes.get(leading_ws) == Some(&b'{')
        && let Some(end) = scan_balanced_braces(trimmed_bytes, leading_ws)
    {
        let after = skip_ws_and_comments(trimmed_bytes, end);
        if after == trimmed_bytes.len() {
            let prefix_lines = block_src[..leading_ws + 1]
                .bytes()
                .filter(|&b| b == b'\n')
                .count();
            (
                &block_src[leading_ws + 1..end - 1],
                base_offset + leading_ws + 1,
                start_line + prefix_lines,
            )
        } else {
            (block_src, base_offset, start_line)
        }
    } else {
        (block_src, base_offset, start_line)
    };

    let mut state = EvalState {
        env,
        program: TikzMathProgram::default(),
        kinds: BTreeMap::new(),
        coords: BTreeMap::new(),
        steps: 0,
        base_offset: eff_base,
        line_offset: eff_start_line.saturating_sub(1),
    };

    let line_index = LineIndex::new(inner_src.as_bytes());
    exec_block(inner_src, &line_index, 0, inner_src.len(), &mut state, 0);
    state.program
}

fn exec_block(
    src: &str,
    line_index: &LineIndex,
    mut pos: usize,
    end: usize,
    state: &mut EvalState<'_>,
    depth: usize,
) {
    if depth > MAX_EXPR_DEPTH {
        state.program.truncated = true;
        return;
    }
    let bytes = src.as_bytes();

    while pos < end {
        if state.program.truncated {
            return;
        }
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= end {
            break;
        }
        if bytes[pos] == b';' {
            pos += 1;
            continue;
        }

        // Handle keyword-led constructs: real/int/coordinate/function/if/for.
        if bytes[pos].is_ascii_alphabetic() {
            let kw_start = pos;
            let mut kw_end = pos;
            while kw_end < end && (bytes[kw_end].is_ascii_alphanumeric() || bytes[kw_end] == b'_') {
                kw_end += 1;
            }
            let kw = &src[kw_start..kw_end];
            match kw {
                "real" => {
                    pos =
                        parse_var_decl(src, line_index, kw_end, end, TikzMathVarKind::Real, state);
                    continue;
                }
                "int" => {
                    pos = parse_var_decl(src, line_index, kw_end, end, TikzMathVarKind::Int, state);
                    continue;
                }
                "coordinate" => {
                    pos = parse_var_decl(
                        src,
                        line_index,
                        kw_end,
                        end,
                        TikzMathVarKind::Coordinate,
                        state,
                    );
                    continue;
                }
                "function" => {
                    pos = parse_function_def(src, kw_end, end, state);
                    continue;
                }
                "if" => {
                    pos = parse_if_stmt(src, line_index, kw_end, end, state, depth, true);
                    continue;
                }
                "for" => {
                    pos = parse_for_stmt(src, line_index, kw_end, end, state, depth);
                    continue;
                }
                _ => {
                    // Skip unknown statement up to ';' or end.
                    pos = scan_until_semicolon(bytes, pos, end);
                    continue;
                }
            }
        }

        // Assignment starting with `\var = expr;`.
        if bytes[pos] == b'\\' {
            pos = parse_assignment(src, line_index, pos, end, state);
            continue;
        }

        pos = scan_until_semicolon(bytes, pos, end);
    }
}

fn scan_until_semicolon(bytes: &[u8], mut pos: usize, end: usize) -> usize {
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;
    while pos < end {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(end);
                continue;
            }
            b'{' if !is_escaped(bytes, pos) => brace_depth += 1,
            b'}' if !is_escaped(bytes, pos) => brace_depth = brace_depth.saturating_sub(1),
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'[' => bracket_depth += 1,
            b']' => bracket_depth = bracket_depth.saturating_sub(1),
            b';' if brace_depth == 0 && paren_depth == 0 && bracket_depth == 0 => {
                return pos + 1;
            }
            _ => {}
        }
        pos += 1;
    }
    end
}

fn parse_var_decl(
    src: &str,
    line_index: &LineIndex,
    mut pos: usize,
    end: usize,
    kind: TikzMathVarKind,
    state: &mut EvalState<'_>,
) -> usize {
    let bytes = src.as_bytes();
    let stmt_end = scan_until_semicolon(bytes, pos, end);
    let body_end = if stmt_end > pos && bytes[stmt_end - 1] == b';' {
        stmt_end - 1
    } else {
        stmt_end
    };
    let raw_decl = &src[pos..body_end];
    let leading_trim = raw_decl.len() - raw_decl.trim_start().len();
    let base_decl = pos + leading_trim;
    let decl_slice = raw_decl.trim();
    pos = stmt_end;

    let mut cur_offset = 0usize;
    for part in split_top_level_commas(decl_slice) {
        let part_trimmed = part.trim();
        if part_trimmed.is_empty() {
            continue;
        }
        if let Some(rel) = decl_slice[cur_offset..].find(part_trimmed) {
            cur_offset += rel;
        }
        let part_start = base_decl + cur_offset;
        let part_end = (part_start + part_trimmed.len()).min(body_end);
        cur_offset += part_trimmed.len();

        let span = state.span_in_doc(line_index, part_start, part_end);
        if let Some((lhs, rhs)) = part_trimmed.split_once('=') {
            let name = lhs.trim().to_owned();
            let expr = rhs.trim();
            if name.starts_with('\\') {
                state.kinds.insert(name.clone(), kind);
                eval_and_store_binding(&name, kind, expr, span, state);
            }
        } else if part_trimmed.starts_with('\\') {
            let name = part_trimmed.to_owned();
            state.kinds.insert(name.clone(), kind);
            state.record_binding(name, kind, String::new(), None, None, span);
        }
    }

    pos
}

fn parse_assignment(
    src: &str,
    line_index: &LineIndex,
    start: usize,
    end: usize,
    state: &mut EvalState<'_>,
) -> usize {
    let bytes = src.as_bytes();
    let stmt_end = scan_until_semicolon(bytes, start, end);
    let body_end = if stmt_end > start && bytes[stmt_end - 1] == b';' {
        stmt_end - 1
    } else {
        stmt_end
    };

    let Some((seq, after_seq)) = read_control_seq(bytes, start) else {
        return stmt_end;
    };
    let mut name_end = after_seq;
    if seq.iter().all(u8::is_ascii_alphabetic) {
        while name_end < body_end && bytes[name_end].is_ascii_digit() {
            name_end += 1;
        }
    }
    let name = src[start..name_end].trim().to_owned();
    let eq_pos = skip_ws_and_comments(bytes, name_end);
    if eq_pos >= body_end || bytes[eq_pos] != b'=' {
        return stmt_end;
    }
    // Skip `==` accidental expressions.
    if eq_pos + 1 < body_end && bytes[eq_pos + 1] == b'=' {
        return stmt_end;
    }
    let expr = src[eq_pos + 1..body_end].trim();
    let kind = state
        .kinds
        .get(&name)
        .copied()
        .unwrap_or(TikzMathVarKind::Unknown);
    let span = state.span_in_doc(line_index, start, stmt_end);
    eval_and_store_binding(&name, kind, expr, span, state);
    stmt_end
}

fn eval_and_store_binding(
    name: &str,
    declared_kind: TikzMathVarKind,
    expr: &str,
    span: ByteSpan,
    state: &mut EvalState<'_>,
) {
    // Array literal assignment: `\arr = {1, 2, 3};`
    if expr.starts_with('{') && expr.ends_with('}') && expr.contains(',') {
        let inner = &expr[1..expr.len() - 1];
        let mut elems = Vec::new();
        let mut ok = true;
        for part in split_top_level_commas(inner) {
            match eval_pgfmath(part, state.env) {
                Ok(v) => elems.push(v),
                Err(_) => {
                    ok = false;
                    break;
                }
            }
        }
        if ok {
            state.env.arrays.insert(name.to_owned(), elems);
            state.record_binding(
                name.to_owned(),
                declared_kind,
                expr.to_owned(),
                None,
                None,
                span,
            );
            return;
        }
    }

    // Coordinate assignment by declared kind, coordinate literal `(x, y)`, or existing coord ref.
    let is_coord_expr = declared_kind == TikzMathVarKind::Coordinate
        || (expr.starts_with('(') && expr.ends_with(')') && expr.contains(','))
        || state.coords.contains_key(expr);
    if is_coord_expr {
        let coord = eval_coord_expr(expr, state);
        if let Some((cx, cy)) = coord {
            state.coords.insert(name.to_owned(), (cx, cy));
            let kind = if declared_kind == TikzMathVarKind::Unknown {
                TikzMathVarKind::Coordinate
            } else {
                declared_kind
            };
            state.record_binding(
                name.to_owned(),
                kind,
                expr.to_owned(),
                None,
                Some((cx, cy)),
                span,
            );
            return;
        }
    }

    match eval_pgfmath(expr, state.env) {
        Ok(raw_val) => {
            let val = if declared_kind == TikzMathVarKind::Int {
                raw_val.trunc()
            } else {
                raw_val
            };
            state.env.vars.insert(name.to_owned(), val);
            state.record_binding(
                name.to_owned(),
                declared_kind,
                expr.to_owned(),
                Some(val),
                None,
                span,
            );
        }
        Err(_) => {
            state.record_binding(
                name.to_owned(),
                declared_kind,
                expr.to_owned(),
                None,
                None,
                span,
            );
        }
    }
}

fn eval_coord_expr(expr: &str, state: &EvalState<'_>) -> Option<(f64, f64)> {
    let trimmed = expr.trim();
    if let Some(&coord) = state.coords.get(trimmed) {
        return Some(coord);
    }
    let inner = trimmed
        .strip_prefix('(')
        .and_then(|s| s.strip_suffix(')'))?
        .trim();
    if let Some(&coord) = state.coords.get(inner) {
        return Some(coord);
    }
    let parts = split_top_level_commas(inner);
    if parts.len() != 2 {
        return None;
    }
    let x = eval_pgfmath(parts[0], state.env).ok()?;
    let y = eval_pgfmath(parts[1], state.env).ok()?;
    Some((x, y))
}

fn parse_function_def(src: &str, mut pos: usize, end: usize, state: &mut EvalState<'_>) -> usize {
    let bytes = src.as_bytes();
    pos = skip_ws_and_comments(bytes, pos);
    let name_start = pos;
    while pos < end
        && (bytes[pos].is_ascii_alphanumeric() || bytes[pos] == b'_' || bytes[pos] == b'\\')
    {
        pos += 1;
    }
    let name = src[name_start..pos].trim().to_owned();
    pos = skip_ws_and_comments(bytes, pos);
    if pos >= end || name.is_empty() || bytes[pos] != b'(' {
        return scan_until_semicolon(bytes, pos, end);
    }
    let Ok(Some(paren_end)) = scan_balanced_parens_checked(bytes, pos) else {
        return end;
    };
    let params_raw = &src[pos + 1..paren_end - 1];
    let params: Vec<String> = split_top_level_commas(params_raw)
        .into_iter()
        .filter_map(|p| {
            let mut s = p.trim();
            for kw in ["real ", "int ", "coordinate "] {
                if let Some(rest) = s.strip_prefix(kw) {
                    s = rest.trim();
                }
            }
            (!s.is_empty()).then(|| s.to_owned())
        })
        .collect();

    let body_open = skip_ws_and_comments(bytes, paren_end);
    if body_open >= end || bytes[body_open] != b'{' {
        return scan_until_semicolon(bytes, body_open, end);
    }
    let Some(body_close) = scan_balanced_braces(bytes, body_open) else {
        return end;
    };
    let body_inner = src[body_open + 1..body_close - 1].trim();
    let body_expr = extract_return_expr(body_inner);

    state.program.functions.push(name.clone());
    state.env.functions.insert(
        name.clone(),
        UserMathFn {
            name,
            params,
            body_expr,
        },
    );

    let mut next = skip_ws_and_comments(bytes, body_close);
    if next < end && bytes[next] == b';' {
        next += 1;
    }
    next
}

fn extract_return_expr(body: &str) -> String {
    let bytes = body.as_bytes();
    let mut pos = 0usize;
    let mut last_return = None;
    while pos < bytes.len() {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= bytes.len() {
            break;
        }
        if bytes[pos..].starts_with(b"return") {
            let after = pos + 6;
            let boundary_ok = bytes
                .get(after)
                .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_');
            if boundary_ok {
                let expr_end = scan_until_semicolon(bytes, after, bytes.len());
                let slice_end = if expr_end > after && bytes[expr_end - 1] == b';' {
                    expr_end - 1
                } else {
                    expr_end
                };
                last_return = Some(body[after..slice_end].trim().to_owned());
                pos = expr_end;
                continue;
            }
        }
        pos = scan_until_semicolon(bytes, pos, bytes.len());
    }
    last_return.unwrap_or_else(|| body.trim_end_matches(';').trim().to_owned())
}

fn parse_if_stmt(
    src: &str,
    line_index: &LineIndex,
    mut pos: usize,
    end: usize,
    state: &mut EvalState<'_>,
    depth: usize,
    exec_allowed: bool,
) -> usize {
    if depth > MAX_EXPR_DEPTH {
        state.program.truncated = true;
        return end;
    }
    let bytes = src.as_bytes();
    pos = skip_ws_and_comments(bytes, pos);
    let cond_start = pos;

    // Condition ends at `then` keyword or opening `{` if `then` is omitted.
    let mut cond_end = None;
    let mut after_then = None;
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    while pos < end {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(end);
                continue;
            }
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'{' if paren_depth == 0 && brace_depth == 0 => {
                cond_end = Some(pos);
                after_then = Some(pos);
                break;
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b't' if paren_depth == 0 && brace_depth == 0 && bytes[pos..].starts_with(b"then") => {
                let prev_ok = pos == cond_start
                    || (!bytes[pos - 1].is_ascii_alphanumeric() && bytes[pos - 1] != b'_');
                let next_ok = bytes
                    .get(pos + 4)
                    .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_');
                if prev_ok && next_ok {
                    cond_end = Some(pos);
                    after_then = Some(pos + 4);
                    break;
                }
            }
            _ => {}
        }
        pos += 1;
    }

    let (Some(cond_end), Some(then_kw_end)) = (cond_end, after_then) else {
        return end;
    };
    let cond_expr = src[cond_start..cond_end].trim();
    let cond_true = exec_allowed && eval_pgfmath(cond_expr, state.env).is_ok_and(|v| v != 0.0);

    let then_open = skip_ws_and_comments(bytes, then_kw_end);
    if then_open >= end || bytes[then_open] != b'{' {
        return scan_until_semicolon(bytes, then_open, end);
    }
    let Some(then_close) = scan_balanced_braces(bytes, then_open) else {
        return end;
    };

    if cond_true {
        exec_block(
            src,
            line_index,
            then_open + 1,
            then_close - 1,
            state,
            depth + 1,
        );
    }

    let mut next = skip_ws_and_comments(bytes, then_close);
    if next < end && bytes[next..].starts_with(b"else") {
        let after_else = next + 4;
        let next_ok = bytes
            .get(after_else)
            .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_');
        if next_ok {
            let else_start = skip_ws_and_comments(bytes, after_else);
            if else_start < end && bytes[else_start..].starts_with(b"if") {
                let if_after = else_start + 2;
                let if_ok = bytes
                    .get(if_after)
                    .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_');
                if if_ok {
                    return parse_if_stmt(
                        src,
                        line_index,
                        if_after,
                        end,
                        state,
                        depth + 1,
                        exec_allowed && !cond_true,
                    );
                }
            }
            if else_start < end && bytes[else_start] == b'{' {
                let Some(else_close) = scan_balanced_braces(bytes, else_start) else {
                    return end;
                };
                if exec_allowed && !cond_true {
                    exec_block(
                        src,
                        line_index,
                        else_start + 1,
                        else_close - 1,
                        state,
                        depth + 1,
                    );
                }
                next = skip_ws_and_comments(bytes, else_close);
            }
        }
    }

    if next < end && bytes[next] == b';' {
        next += 1;
    }
    next
}

fn parse_for_stmt(
    src: &str,
    line_index: &LineIndex,
    mut pos: usize,
    end: usize,
    state: &mut EvalState<'_>,
    depth: usize,
) -> usize {
    let bytes = src.as_bytes();
    pos = skip_ws_and_comments(bytes, pos);
    if pos >= end || bytes[pos] != b'\\' {
        return scan_until_semicolon(bytes, pos, end);
    }
    let Some((seq, after_seq)) = read_control_seq(bytes, pos) else {
        return scan_until_semicolon(bytes, pos, end);
    };
    let mut name_end = after_seq;
    if seq.iter().all(u8::is_ascii_alphabetic) {
        while name_end < end && bytes[name_end].is_ascii_digit() {
            name_end += 1;
        }
    }
    let loop_var = src[pos..name_end].to_owned();

    let in_start = skip_ws_and_comments(bytes, name_end);
    if in_start >= end || !bytes[in_start..].starts_with(b"in") {
        return scan_until_semicolon(bytes, in_start, end);
    }
    let list_open = skip_ws_and_comments(bytes, in_start + 2);
    if list_open >= end || bytes[list_open] != b'{' {
        return scan_until_semicolon(bytes, list_open, end);
    }
    let Some(list_close) = scan_balanced_braces(bytes, list_open) else {
        return end;
    };
    let list_raw = src[list_open + 1..list_close - 1].trim();

    let body_open = skip_ws_and_comments(bytes, list_close);
    if body_open >= end || bytes[body_open] != b'{' {
        return scan_until_semicolon(bytes, body_open, end);
    }
    let Some(body_close) = scan_balanced_braces(bytes, body_open) else {
        return end;
    };

    let (values, list_truncated) = expand_for_list(
        list_raw,
        state.env,
        MAX_FOR_STEPS.saturating_sub(state.steps),
    );

    let loop_span = state.span_in_doc(line_index, pos, list_close);
    let kind = state
        .kinds
        .get(&loop_var)
        .copied()
        .unwrap_or(TikzMathVarKind::Unknown);

    for val in values {
        if state.steps >= MAX_FOR_STEPS {
            state.program.truncated = true;
            break;
        }
        state.steps += 1;
        let stored = if kind == TikzMathVarKind::Int {
            val.trunc()
        } else {
            val
        };
        state.env.vars.insert(loop_var.clone(), stored);
        state.record_binding(
            loop_var.clone(),
            kind,
            list_raw.to_owned(),
            Some(stored),
            None,
            loop_span.clone(),
        );
        exec_block(
            src,
            line_index,
            body_open + 1,
            body_close - 1,
            state,
            depth + 1,
        );
        if state.program.truncated {
            break;
        }
    }
    if list_truncated {
        state.program.truncated = true;
    }

    let mut next = skip_ws_and_comments(bytes, body_close);
    if next < end && bytes[next] == b';' {
        next += 1;
    }
    next
}

fn expand_for_list(list_raw: &str, env: &PgfMathEnv, remaining_budget: usize) -> (Vec<f64>, bool) {
    let parts = split_top_level_commas(list_raw);
    if parts.is_empty() {
        return (Vec::new(), false);
    }

    // Detect `{start, ..., end}` and `{start, second, ..., end}` ranges.
    if parts.len() == 3 && parts[1] == "..." {
        let Ok(start) = eval_pgfmath(parts[0], env) else {
            return (Vec::new(), false);
        };
        let Ok(end) = eval_pgfmath(parts[2], env) else {
            return (Vec::new(), false);
        };
        let step = if end >= start { 1.0 } else { -1.0 };
        return expand_arithmetic_range(start, step, end, remaining_budget);
    }

    if parts.len() == 4 && parts[2] == "..." {
        let Ok(start) = eval_pgfmath(parts[0], env) else {
            return (Vec::new(), false);
        };
        let Ok(second) = eval_pgfmath(parts[1], env) else {
            return (Vec::new(), false);
        };
        let Ok(end) = eval_pgfmath(parts[3], env) else {
            return (Vec::new(), false);
        };
        let step = second - start;
        return expand_arithmetic_range(start, step, end, remaining_budget);
    }

    let mut values = Vec::with_capacity(parts.len().min(remaining_budget));
    let mut truncated = false;
    for part in parts {
        if values.len() >= remaining_budget {
            truncated = true;
            break;
        }
        if let Ok(val) = eval_pgfmath(part, env) {
            values.push(val);
        }
    }
    (values, truncated)
}

fn expand_arithmetic_range(
    start: f64,
    step: f64,
    end: f64,
    remaining_budget: usize,
) -> (Vec<f64>, bool) {
    if !start.is_finite() || !step.is_finite() || !end.is_finite() || step.abs() <= 1e-12 {
        return (Vec::new(), true);
    }
    let eps = 1e-9 * step.abs().max(1.0);
    let mut values = Vec::new();
    let mut idx = 0usize;
    loop {
        let cur = start + (idx as f64) * step;
        let in_bounds = if step > 0.0 {
            cur <= end + eps
        } else {
            cur >= end - eps
        };
        if !in_bounds {
            break;
        }
        if values.len() >= remaining_budget {
            return (values, true);
        }
        values.push(cur);
        idx += 1;
    }
    (values, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_close(a: f64, b: f64, eps: f64) {
        assert!((a - b).abs() <= eps, "expected {a} ≈ {b} (eps={eps})");
    }

    #[test]
    fn evaluates_declarations_assignments_and_coordinates() {
        let src = r#"{
  real \a, \b;
  int \n;
  coordinate \P;
  \a = 2.5;
  \b = \a * 2;
  \n = 3.9;
  \P = (\a, \b);
}"#;
        let mut env = PgfMathEnv::default();
        let prog = inspect_and_eval_tikzmath(src, 10, 5, &mut env);
        assert!(!prog.truncated);
        assert_close(env.vars["\\a"], 2.5, 1e-9);
        assert_close(env.vars["\\b"], 5.0, 1e-9);
        assert_close(env.vars["\\n"], 3.0, 1e-9);

        let p = prog
            .bindings
            .iter()
            .find(|b| b.name == "\\P")
            .expect("P binding");
        assert_eq!(p.kind, TikzMathVarKind::Coordinate);
        assert_eq!(p.value_coord, Some((2.5, 5.0)));
        assert!(p.span.start >= 10);
        assert!(p.span.line_start >= 5);
    }

    #[test]
    fn evaluates_function_if_else_and_for_loop() {
        let src = r#"
function double(\x) { return 2 * \x; };
int \sum;
\sum = 0;
for \i in {1,...,5} {
  if \i > 2 then {
    \sum = \sum + double(\i);
  } else {
    \sum = \sum + \i;
  };
};
\res = double(3.5);
"#;
        let mut env = PgfMathEnv::default();
        let prog = inspect_and_eval_tikzmath(src, 0, 1, &mut env);
        assert!(!prog.truncated);
        assert_eq!(prog.functions, vec!["double"]);
        // 1 + 2 + 2*3 + 2*4 + 2*5 = 27
        assert_close(env.vars["\\sum"], 27.0, 1e-9);
        assert_close(env.vars["\\res"], 7.0, 1e-9);
    }

    #[test]
    fn bounds_large_and_nested_for_loops() {
        let src = r#"
\count = 0;
for \i in {1,...,5000} {
  \count = \count + 1;
};
"#;
        let mut env = PgfMathEnv::default();
        let prog = inspect_and_eval_tikzmath(src, 0, 1, &mut env);
        assert!(prog.truncated);
        assert_close(env.vars["\\count"], MAX_FOR_STEPS as f64, 1e-9);

        let zero_step = "for \\i in {1,1,...,5} { \\x = \\i; };";
        let mut env2 = PgfMathEnv::default();
        let prog2 = inspect_and_eval_tikzmath(zero_step, 0, 1, &mut env2);
        assert!(prog2.truncated);
    }
}
