//! Lossless, non-panicking recursive scanner that builds a `TikzCstDocument`.

use crate::tikz_cst::lexer::{
    LineIndex, classify_class_c_command, detect_class_c_token, detect_legacy_n1_span_with_line,
    extract_node_name_and_at, find_eol, has_inline_node_in_path, is_escaped, is_verbatim_env_name,
    match_any_end_env, match_begin_env, read_control_seq, scan_balanced_braces_checked,
    scan_balanced_brackets, scan_balanced_brackets_checked, scan_balanced_parens_checked,
    scan_statement_until_semicolon, skip_comment_line, skip_inline_ws, skip_verb,
    skip_verbatim_env, skip_ws_and_comments, trim_ascii,
};
use crate::tikz_cst::model::{
    ByteSpan, CstError, DecidabilityClass, MAX_CST_NODES, MAX_CST_SOURCE_BYTES, MAX_GROUP_DEPTH,
    PreambleItem, PreambleItemKind, TikzCstDocument, TikzPathAction, TikzPictureBlock,
    TikzStatement, TikzStatementKind, detect_line_ending, sha256_hex,
};

struct ParserState<'a> {
    bytes: &'a [u8],
    lines: LineIndex,
    next_id: usize,
    node_count: usize,
    opaque_count: usize,
    refused_count: usize,
    legacy_n1_count: usize,
}

impl<'a> ParserState<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self {
            bytes,
            lines: LineIndex::new(bytes),
            next_id: 1,
            node_count: 0,
            opaque_count: 0,
            refused_count: 0,
            legacy_n1_count: 0,
        }
    }

    fn alloc_id(&mut self) -> Option<usize> {
        if self.node_count >= MAX_CST_NODES {
            return None;
        }
        let id = self.next_id;
        self.next_id += 1;
        self.node_count += 1;
        Some(id)
    }

    fn span(&self, start: usize, end: usize) -> ByteSpan {
        self.lines.span(start, end)
    }

    fn opt_span(&self, range: Option<(usize, usize)>) -> Option<ByteSpan> {
        range.map(|(s, e)| self.span(s, e))
    }

    /// Detect a legacy ` % tikzarium:n1:...` marker immediately trailing the `;` at `semi_pos`.
    fn legacy_n1_after_semicolon(&mut self, semi_pos: usize) -> Option<ByteSpan> {
        let line_no = self.lines.line_at(semi_pos);
        let (_, line_end) = self.lines.line_bounds_no_eol(self.bytes, line_no);
        let after_ws = skip_inline_ws(self.bytes, semi_pos + 1);
        if after_ws == semi_pos + 1 || self.bytes.get(after_ws) != Some(&b'%') {
            return None;
        }
        let span = detect_legacy_n1_span_with_line(self.bytes, after_ws - 1, line_end, line_no);
        if span.is_some() {
            self.legacy_n1_count += 1;
        }
        span
    }

    fn push_node_limit_opaque(&mut self, out: &mut Vec<TikzStatement>, pos: usize, end: usize) {
        self.opaque_count += 1;
        out.push(TikzStatement {
            id: self.next_id,
            kind: TikzStatementKind::OpaqueSpanNode {
                reason: "Превышен лимит узлов CST (MAX_CST_NODES)".to_owned(),
            },
            span: self.span(pos, end),
            decidability: DecidabilityClass::ClassB,
            raw_command: String::new(),
        });
        self.next_id += 1;
        self.node_count += 1;
    }
}

/// Parse a TikZ/LaTeX source string into a lossless, span-preserving CST without mutating source.
pub fn parse_tikz_cst(source: &str, revision: u64) -> Result<TikzCstDocument, CstError> {
    let bytes = source.as_bytes();
    if bytes.len() > MAX_CST_SOURCE_BYTES {
        return Err(CstError::SourceTooLarge {
            bytes: bytes.len(),
            max: MAX_CST_SOURCE_BYTES,
        });
    }

    let source_sha256 = sha256_hex(bytes);
    let line_ending = detect_line_ending(bytes);
    let mut state = ParserState::new(bytes);

    let (preamble_end, body_start, has_doc_env) = locate_document_boundaries(bytes);
    let preamble = parse_preamble(&mut state, preamble_end)?;
    let pictures = parse_pictures(&mut state, body_start, has_doc_env)?;

    Ok(TikzCstDocument {
        revision,
        source_sha256,
        byte_len: bytes.len(),
        line_ending,
        preamble,
        pictures,
        opaque_count: state.opaque_count,
        refused_count: state.refused_count,
        legacy_n1_count: state.legacy_n1_count,
    })
}

/// Recursively find a statement node by its CST `id` across all pictures, scopes, and layers.
#[must_use]
pub fn find_statement_by_id(doc: &TikzCstDocument, id: usize) -> Option<&TikzStatement> {
    for pic in &doc.pictures {
        if let Some(found) = find_in_slice(&pic.statements, id) {
            return Some(found);
        }
    }
    None
}

fn find_in_slice(stmts: &[TikzStatement], id: usize) -> Option<&TikzStatement> {
    for stmt in stmts {
        if stmt.id == id {
            return Some(stmt);
        }
        match &stmt.kind {
            TikzStatementKind::ScopeBlock { body, .. }
            | TikzStatementKind::LayerBlock { body, .. } => {
                if let Some(found) = find_in_slice(body, id) {
                    return Some(found);
                }
            }
            _ => {}
        }
    }
    None
}

/// Locate `(preamble_end, body_start, has_begin_document)`.
fn locate_document_boundaries(bytes: &[u8]) -> (usize, usize, bool) {
    let mut pos = 0usize;
    let mut first_tikzpicture: Option<usize> = None;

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
                    if env_name == b"document" {
                        return (pos, after_begin, true);
                    }
                    if env_name == b"tikzpicture" && first_tikzpicture.is_none() {
                        first_tikzpicture = Some(pos);
                    }
                    pos = after_begin;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
            }
            _ => {}
        }
        pos += 1;
    }

    let boundary = first_tikzpicture.unwrap_or(bytes.len());
    (boundary, boundary, false)
}

fn parse_preamble(
    state: &mut ParserState<'_>,
    limit: usize,
) -> Result<Vec<PreambleItem>, CstError> {
    let mut items = Vec::new();
    let mut pos = 0usize;
    let bytes = state.bytes;

    while pos < limit {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= limit {
            break;
        }
        if bytes[pos] == b'\\' {
            if let Some(after_verb) = skip_verb(bytes, pos) {
                pos = after_verb;
                continue;
            }
            if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                pos = after_verbatim;
                continue;
            }
            if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                if let Some(item_end) =
                    parse_preamble_command(state, pos, cmd, after_cmd, limit, &mut items)?
                {
                    pos = item_end.max(pos + 1);
                    continue;
                }
                // MAX_CST_NODES reached.
                break;
            }
        }
        pos += 1;
    }

    Ok(items)
}

fn parse_preamble_command(
    state: &mut ParserState<'_>,
    start: usize,
    cmd: &[u8],
    after_cmd: usize,
    limit: usize,
    out: &mut Vec<PreambleItem>,
) -> Result<Option<usize>, CstError> {
    let Some(id) = state.alloc_id() else {
        return Ok(None);
    };
    let bytes = state.bytes;

    let (kind, mandatory_braces, has_optional_star, has_optional_brackets, name_from_macro): (
        PreambleItemKind,
        usize,
        bool,
        bool,
        bool,
    ) = match cmd {
        b"documentclass" => (PreambleItemKind::DocumentClass, 1, false, true, false),
        b"usepackage" => (PreambleItemKind::UsePackage, 1, false, true, false),
        b"usetikzlibrary" => (PreambleItemKind::UseTikzLibrary, 1, false, false, false),
        b"usepgfplotslibrary" => (PreambleItemKind::UsePgfplotsLibrary, 1, false, false, false),
        b"tikzset" => (PreambleItemKind::TikzSet, 1, false, false, false),
        b"pgfplotsset" => (PreambleItemKind::PgfplotsSet, 1, false, false, false),
        b"pgfdeclarelayer" => (PreambleItemKind::PgfDeclareLayer, 1, false, false, false),
        b"pgfsetlayers" => (PreambleItemKind::PgfSetLayers, 1, false, false, false),
        b"definecolor" => (PreambleItemKind::DefineColor, 3, false, false, false),
        b"colorlet" => (PreambleItemKind::ColorLet, 2, false, false, false),
        b"pgfmathsetmacro" => (PreambleItemKind::PgfMathSetMacro, 2, false, false, true),
        b"pgfmathtruncatemacro" => (
            PreambleItemKind::PgfMathTruncateMacro,
            2,
            false,
            false,
            true,
        ),
        b"pgfmathdeclarefunction" => (
            PreambleItemKind::PgfMathDeclareFunction,
            3,
            false,
            false,
            false,
        ),
        b"newcommand"
        | b"renewcommand"
        | b"providecommand"
        | b"NewDocumentCommand"
        | b"RenewDocumentCommand"
        | b"DeclareMathOperator" => (PreambleItemKind::MacroDef, 1, true, true, true),
        b"def" | b"edef" | b"gdef" | b"xdef" => {
            let end = consume_def_statement(bytes, after_cmd, limit)?;
            let span = state.span(start, end);
            if detect_class_c_token(bytes, after_cmd, end).is_some() {
                state.refused_count += 1;
            } else {
                state.opaque_count += 1;
            }
            out.push(PreambleItem {
                id,
                kind: PreambleItemKind::MacroDef,
                span,
                options_span: None,
                arg_span: None,
                name: extract_first_control_seq_name(bytes, after_cmd, end),
            });
            return Ok(Some(end));
        }
        _ => {
            let end = consume_generic_command(bytes, after_cmd, limit)?;
            let span = state.span(start, end);
            if classify_class_c_command(cmd, bytes, after_cmd, limit).is_some()
                || detect_class_c_token(bytes, after_cmd, end).is_some()
            {
                state.refused_count += 1;
            }
            out.push(PreambleItem {
                id,
                kind: PreambleItemKind::OpaquePreamble,
                span,
                options_span: None,
                arg_span: None,
                name: std::str::from_utf8(cmd).ok().map(|s| format!("\\{s}")),
            });
            return Ok(Some(end));
        }
    };

    let mut cur = after_cmd;
    if has_optional_star {
        let s = skip_ws_and_comments(bytes, cur);
        if bytes.get(s) == Some(&b'*') {
            cur = s + 1;
        }
    }

    let mut options_range: Option<(usize, usize)> = None;
    let mut name: Option<String> = None;
    let mut first_arg_start: Option<usize> = None;
    let mut last_arg_end: usize = cur;

    if has_optional_brackets && !name_from_macro {
        let s = skip_ws_and_comments(bytes, cur);
        if let Some((b_s, close)) = opt_brackets_within(bytes, s, limit)? {
            options_range = Some((b_s, close));
            cur = close;
            last_arg_end = close;
        }
    }

    if name_from_macro {
        let s = skip_ws_and_comments(bytes, cur);
        if let Some((b_s, close)) = opt_braces_within(bytes, s, limit)? {
            let inner = trim_ascii(&bytes[b_s + 1..close - 1]);
            name = std::str::from_utf8(inner).ok().map(str::to_owned);
            first_arg_start = Some(b_s);
            cur = close;
            last_arg_end = close;
        } else if let Some((mname, after_m)) =
            read_control_seq(bytes, s).filter(|&(_, end)| end <= limit)
        {
            name = std::str::from_utf8(mname).ok().map(|n| format!("\\{n}"));
            first_arg_start = Some(s);
            cur = after_m;
            last_arg_end = after_m;
        }
        if has_optional_brackets {
            for _ in 0..2 {
                let opt_s = skip_ws_and_comments(bytes, cur);
                let Some((b_s, close)) = opt_brackets_within(bytes, opt_s, limit)? else {
                    break;
                };
                if options_range.is_none() {
                    options_range = Some((b_s, close));
                }
                cur = close;
                last_arg_end = close;
            }
        }
    }

    let braces_to_read = if name_from_macro
        && matches!(
            kind,
            PreambleItemKind::PgfMathSetMacro | PreambleItemKind::PgfMathTruncateMacro
        )
        && first_arg_start.is_some()
    {
        mandatory_braces.saturating_sub(1)
    } else {
        mandatory_braces
    };

    for idx in 0..braces_to_read {
        let s = skip_ws_and_comments(bytes, cur);
        if bytes.get(s) != Some(&b'{') {
            break;
        }
        match checked_braces(bytes, s)? {
            Some(close) if close <= limit => {
                if first_arg_start.is_none() {
                    first_arg_start = Some(s);
                }
                if idx == 0 && name.is_none() {
                    let inner = trim_ascii(&bytes[s + 1..close - 1]);
                    if !inner.is_empty() && inner.len() <= 128 {
                        name = std::str::from_utf8(inner).ok().map(str::to_owned);
                    }
                }
                cur = close;
                last_arg_end = close;
            }
            _ => break,
        }
    }

    let arg_span = first_arg_start.map(|s| state.span(s, last_arg_end.max(s)));
    let options_span = state.opt_span(options_range);
    let end = last_arg_end.max(after_cmd);
    let span = state.span(start, end);

    if classify_class_c_command(cmd, bytes, after_cmd, limit).is_some()
        || detect_class_c_token(bytes, after_cmd, end).is_some()
    {
        state.refused_count += 1;
    } else if matches!(
        kind,
        PreambleItemKind::MacroDef | PreambleItemKind::OpaquePreamble
    ) {
        state.opaque_count += 1;
    }

    out.push(PreambleItem {
        id,
        kind,
        span,
        options_span,
        arg_span,
        name,
    });
    Ok(Some(end))
}

fn parse_pictures(
    state: &mut ParserState<'_>,
    start: usize,
    stop_at_end_document: bool,
) -> Result<Vec<TikzPictureBlock>, CstError> {
    let mut pictures = Vec::new();
    let mut pos = start;
    let bytes = state.bytes;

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
                if stop_at_end_document
                    && matches!(match_any_end_env(bytes, pos), Some((b"document", _)))
                {
                    break;
                }
                if let Some((b"tikzpicture", after_begin)) = match_begin_env(bytes, pos) {
                    let Some(pic_id) = state.alloc_id() else {
                        break;
                    };
                    let mut body_pos = after_begin;
                    let mut options_range: Option<(usize, usize)> = None;
                    let opt_start = skip_ws_and_comments(bytes, after_begin);
                    if let Some((b_s, close)) = opt_brackets_within(bytes, opt_start, bytes.len())?
                    {
                        options_range = Some((b_s, close));
                        body_pos = close;
                    }
                    let (statements, pic_end) =
                        parse_statements_until_env(state, body_pos, b"tikzpicture", 1)?;
                    let options_span = state.opt_span(options_range);
                    let span = state.span(pos, pic_end);
                    pictures.push(TikzPictureBlock {
                        id: pic_id,
                        span,
                        options_span,
                        statements,
                    });
                    pos = pic_end.max(pos + 1);
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
            }
            _ => {}
        }
        pos += 1;
    }

    Ok(pictures)
}

fn parse_statements_until_env(
    state: &mut ParserState<'_>,
    start: usize,
    closing_env: &[u8],
    depth: usize,
) -> Result<(Vec<TikzStatement>, usize), CstError> {
    if depth > MAX_GROUP_DEPTH {
        return Err(CstError::InvalidGroupDepth {
            depth,
            max: MAX_GROUP_DEPTH,
        });
    }

    let bytes = state.bytes;
    let mut statements = Vec::new();
    let mut pos = start;

    while pos < bytes.len() {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= bytes.len() {
            return Ok((statements, bytes.len()));
        }

        if let Some((env_name, after_end)) = match_any_end_env(bytes, pos) {
            if env_name == closing_env {
                return Ok((statements, after_end));
            }
            // Mismatched \end{...}: isolate and continue safely.
            let Some(id) = state.alloc_id() else {
                state.push_node_limit_opaque(&mut statements, pos, bytes.len());
                return Ok((statements, bytes.len()));
            };
            state.opaque_count += 1;
            let env_str = String::from_utf8_lossy(env_name);
            statements.push(TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Неожиданный конец окружения \\end{{{env_str}}}"),
                },
                span: state.span(pos, after_end),
                decidability: DecidabilityClass::ClassB,
                raw_command: format!("\\end{{{env_str}}}"),
            });
            pos = after_end;
            continue;
        }

        if state.node_count >= MAX_CST_NODES {
            state.push_node_limit_opaque(&mut statements, pos, bytes.len());
            let end = find_matching_env_end(bytes, pos, closing_env)?
                .map_or(bytes.len(), |(_, after)| after);
            return Ok((statements, end));
        }

        if let Some((env_name, after_begin)) = match_begin_env(bytes, pos) {
            let (stmt, next_pos) =
                parse_environment_stmt(state, pos, env_name, after_begin, depth)?;
            statements.push(stmt);
            pos = next_pos.max(pos + 1);
            continue;
        }

        if bytes[pos] == b'\\' {
            if let Some(after_verb) = skip_verb(bytes, pos) {
                let id = state.alloc_id().expect("checked MAX_CST_NODES above");
                state.opaque_count += 1;
                statements.push(TikzStatement {
                    id,
                    kind: TikzStatementKind::OpaqueSpanNode {
                        reason: "Команда \\verb".to_owned(),
                    },
                    span: state.span(pos, after_verb),
                    decidability: DecidabilityClass::ClassB,
                    raw_command: "\\verb".to_owned(),
                });
                pos = after_verb;
                continue;
            }
            if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                let (stmt, next_pos) = parse_command_stmt(state, pos, cmd, after_cmd)?;
                statements.push(stmt);
                pos = next_pos.max(pos + 1);
                continue;
            }
        }

        // Bare stray semicolon: silently advance.
        if bytes[pos] == b';' {
            pos += 1;
            continue;
        }

        // Stray group or non-command tokens: isolate as Class B opaque span.
        let end = if bytes[pos] == b'{' {
            checked_braces(bytes, pos)?.unwrap_or(pos + 1)
        } else {
            scan_stray_until_boundary(bytes, pos)
        };
        let end = end.max(pos + 1);
        let id = state.alloc_id().expect("checked MAX_CST_NODES above");
        state.opaque_count += 1;
        statements.push(TikzStatement {
            id,
            kind: TikzStatementKind::OpaqueSpanNode {
                reason: "Неразобранный фрагмент вне известной команды TikZ".to_owned(),
            },
            span: state.span(pos, end),
            decidability: DecidabilityClass::ClassB,
            raw_command: String::new(),
        });
        pos = end;
    }

    Ok((statements, bytes.len()))
}

fn parse_environment_stmt(
    state: &mut ParserState<'_>,
    start: usize,
    env_name: &[u8],
    after_begin: usize,
    depth: usize,
) -> Result<(TikzStatement, usize), CstError> {
    let bytes = state.bytes;
    let id = state.alloc_id().expect("checked MAX_CST_NODES above");
    let env_str = std::str::from_utf8(env_name).unwrap_or("unknown");

    if env_name == b"scope" {
        let mut body_start = after_begin;
        let mut options_range = None;
        let opt_s = skip_ws_and_comments(bytes, after_begin);
        if let Some((b_s, close)) = opt_brackets_within(bytes, opt_s, bytes.len())? {
            options_range = Some((b_s, close));
            body_start = close;
        }
        let (body, end) = parse_statements_until_env(state, body_start, b"scope", depth + 1)?;
        let options_span = state.opt_span(options_range);
        let decidability = DecidabilityClass::ClassA;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::ScopeBlock { options_span, body },
                span: state.span(start, end),
                decidability,
                raw_command: "\\begin{scope}".to_owned(),
            },
            end,
        ));
    }

    if env_name == b"pgfonlayer" {
        let mut body_start = after_begin;
        let mut layer_name = String::new();
        let arg_s = skip_ws_and_comments(bytes, after_begin);
        if let Some((b_s, close)) = opt_braces_within(bytes, arg_s, bytes.len())? {
            layer_name =
                String::from_utf8_lossy(trim_ascii(&bytes[b_s + 1..close - 1])).into_owned();
            body_start = close;
        }
        let (body, end) = parse_statements_until_env(state, body_start, b"pgfonlayer", depth + 1)?;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::LayerBlock { layer_name, body },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassA,
                raw_command: "\\begin{pgfonlayer}".to_owned(),
            },
            end,
        ));
    }

    if matches!(
        env_name,
        b"axis" | b"semilogxaxis" | b"semilogyaxis" | b"loglogaxis" | b"polaraxis" | b"groupplot"
    ) {
        let mut body_start = after_begin;
        let mut options_range = None;
        let opt_s = skip_ws_and_comments(bytes, after_begin);
        if let Some((b_s, close)) = opt_brackets_within(bytes, opt_s, bytes.len())? {
            options_range = Some((b_s, close));
            body_start = close;
        }
        let (body_end, end) = match find_matching_env_end(bytes, body_start, env_name)? {
            Some((end_start, end_after)) => (end_start, end_after),
            None => (bytes.len(), bytes.len()),
        };
        let options_span = state.opt_span(options_range);
        let body_span = state.span(body_start, body_end);
        let decidability = if detect_class_c_token(bytes, start, end).is_some() {
            state.refused_count += 1;
            DecidabilityClass::ClassC
        } else {
            DecidabilityClass::ClassA
        };
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::AxisBlock {
                    env_name: env_str.to_owned(),
                    options_span,
                    body_span,
                },
                span: state.span(start, end),
                decidability,
                raw_command: format!("\\begin{{{env_str}}}"),
            },
            end,
        ));
    }

    if is_verbatim_env_name(env_str) {
        let end = skip_verbatim_env(bytes, start).map_or(bytes.len(), |(_, e)| e);
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Буквальное окружение {env_str}"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: format!("\\begin{{{env_str}}}"),
            },
            end,
        ));
    }

    // Nested tikzpicture, minipage, lrbox, or any other environment => Class B opaque span.
    let end = find_matching_env_end(bytes, after_begin, env_name)?
        .map_or(bytes.len(), |(_, after)| after);
    state.opaque_count += 1;
    let reason = if env_name == b"tikzpicture" {
        "Вложенное окружение tikzpicture".to_owned()
    } else {
        format!("Непрозрачное окружение {env_str}")
    };
    Ok((
        TikzStatement {
            id,
            kind: TikzStatementKind::OpaqueSpanNode { reason },
            span: state.span(start, end),
            decidability: DecidabilityClass::ClassB,
            raw_command: format!("\\begin{{{env_str}}}"),
        },
        end,
    ))
}

fn parse_command_stmt(
    state: &mut ParserState<'_>,
    start: usize,
    cmd: &[u8],
    after_cmd: usize,
) -> Result<(TikzStatement, usize), CstError> {
    let bytes = state.bytes;
    let id = state.alloc_id().expect("checked MAX_CST_NODES above");
    let raw_cmd = String::from_utf8(cmd.to_vec())
        .map(|s| format!("\\{s}"))
        .unwrap_or_else(|_| "\\?".to_owned());

    // 1. Class C refusal first.
    if let Some(token) = classify_class_c_command(cmd, bytes, after_cmd, bytes.len()) {
        let end = consume_refused_control_end(bytes, token, after_cmd)?;
        state.refused_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::RefusedControlNode {
                    token: token.to_owned(),
                    reason: format!("Команда {token} относится к Class C и не переписывается"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassC,
                raw_command: token.to_owned(),
            },
            end,
        ));
    }

    // 2. \foreach block.
    if cmd == b"foreach" {
        return parse_foreach_stmt(state, id, start, after_cmd);
    }

    // 3. \tikzmath block.
    if cmd == b"tikzmath" {
        let brace_start = skip_ws_and_comments(bytes, after_cmd);
        let maybe_close = if bytes.get(brace_start) == Some(&b'{') {
            checked_braces(bytes, brace_start)?
        } else {
            None
        };
        if let Some(close) = maybe_close {
            if let Some(token) = detect_class_c_token(bytes, start, close) {
                return Ok((
                    make_refused_stmt(state, id, start, close, token, &raw_cmd),
                    close,
                ));
            }
            let body_span = state.span(brace_start, close);
            return Ok((
                TikzStatement {
                    id,
                    kind: TikzStatementKind::TikzMathBlock { body_span },
                    span: state.span(start, close),
                    decidability: DecidabilityClass::ClassA,
                    raw_command: raw_cmd,
                },
                close,
            ));
        }
        let end = find_eol(bytes, after_cmd).max(after_cmd);
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: "Незавершённый блок \\tikzmath".to_owned(),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: raw_cmd,
            },
            end,
        ));
    }

    // 4. TikZ path actions.
    if let Some(action) = classify_path_action(cmd) {
        return parse_path_stmt(state, id, start, after_cmd, action, raw_cmd);
    }

    // 5. Node-like commands (\node, \coordinate, \pic, \matrix).
    if matches!(cmd, b"node" | b"coordinate" | b"pic" | b"matrix") {
        return parse_node_stmt(state, id, start, after_cmd, raw_cmd);
    }

    // 6. \pgfmathsetmacro / \pgfmathtruncatemacro / \pgfmathdeclarefunction inside tikzpicture.
    if matches!(
        cmd,
        b"pgfmathsetmacro" | b"pgfmathtruncatemacro" | b"pgfmathdeclarefunction"
    ) {
        let mut cur = after_cmd;
        let argc = if cmd == b"pgfmathdeclarefunction" {
            3
        } else {
            2
        };
        let body_start = skip_ws_and_comments(bytes, cur);
        if argc == 2 && bytes.get(body_start) == Some(&b'\\') {
            if let Some((_, after_name)) = read_control_seq(bytes, body_start) {
                cur = after_name;
                let s = skip_ws_and_comments(bytes, cur);
                if let Some((_, close)) = opt_braces_within(bytes, s, bytes.len())? {
                    cur = close;
                }
            }
        } else {
            for _ in 0..argc {
                let s = skip_ws_and_comments(bytes, cur);
                let Some((_, close)) = opt_braces_within(bytes, s, bytes.len())? else {
                    break;
                };
                cur = close;
            }
        }
        let end = cur.max(after_cmd);
        if let Some(token) = detect_class_c_token(bytes, start, end) {
            return Ok((
                make_refused_stmt(state, id, start, end, token, &raw_cmd),
                end,
            ));
        }
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::PackageStatement {
                    package: "pgfmath".to_owned(),
                    command: raw_cmd.clone(),
                    span_kind: "macro".to_owned(),
                    options_span: None,
                    body_span: state.span(body_start.min(end), end),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassA,
                raw_command: raw_cmd,
            },
            end,
        ));
    }

    // 7. Known scientific/domain package commands.
    if let Some((package, span_kind, semi_terminated)) = classify_package_command(cmd) {
        return parse_package_stmt(
            state,
            id,
            start,
            after_cmd,
            package,
            raw_cmd,
            span_kind,
            semi_terminated,
        );
    }

    // 8. Explicit Class B opaque constructs.
    if matches!(
        cmd,
        b"def"
            | b"edef"
            | b"gdef"
            | b"xdef"
            | b"newcommand"
            | b"renewcommand"
            | b"providecommand"
            | b"NewDocumentCommand"
            | b"RenewDocumentCommand"
    ) {
        let end = consume_def_statement(bytes, after_cmd, bytes.len())?;
        if let Some(token) = detect_class_c_token(bytes, start, end) {
            return Ok((
                make_refused_stmt(state, id, start, end, token, &raw_cmd),
                end,
            ));
        }
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Определение макроса {raw_cmd}"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: raw_cmd,
            },
            end,
        ));
    }

    if matches!(cmd, b"input" | b"include") {
        let s = skip_ws_and_comments(bytes, after_cmd);
        let end = if bytes.get(s) == Some(&b'{') {
            checked_braces(bytes, s)?.unwrap_or_else(|| find_eol(bytes, after_cmd))
        } else {
            find_eol(bytes, after_cmd)
        };
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Внешнее включение файла {raw_cmd}"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: raw_cmd,
            },
            end,
        ));
    }

    if is_if_conditional(cmd) {
        let end = consume_if_block(bytes, after_cmd)?;
        if let Some(token) = detect_class_c_token(bytes, start, end) {
            return Ok((
                make_refused_stmt(state, id, start, end, token, &raw_cmd),
                end,
            ));
        }
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Условная конструкция TeX {raw_cmd}..\\fi"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: raw_cmd,
            },
            end,
        ));
    }

    if matches!(cmd, b"else" | b"fi") {
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Ветвь условия TeX {raw_cmd}"),
                },
                span: state.span(start, after_cmd),
                decidability: DecidabilityClass::ClassB,
                raw_command: raw_cmd,
            },
            after_cmd,
        ));
    }

    if cmd == b"loop" {
        let end = consume_loop_repeat(bytes, after_cmd);
        if let Some(token) = detect_class_c_token(bytes, start, end) {
            return Ok((
                make_refused_stmt(state, id, start, end, token, &raw_cmd),
                end,
            ));
        }
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: "Цикл TeX \\loop..\\repeat".to_owned(),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: raw_cmd,
            },
            end,
        ));
    }

    if matches!(cmd, b"savebox" | b"hbox" | b"parbox" | b"vbox") {
        let end = consume_generic_command(bytes, after_cmd, bytes.len())?;
        if let Some(token) = detect_class_c_token(bytes, start, end) {
            return Ok((
                make_refused_stmt(state, id, start, end, token, &raw_cmd),
                end,
            ));
        }
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Бокс TeX/LaTeX {raw_cmd}"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: raw_cmd,
            },
            end,
        ));
    }

    // 9. Unknown command: isolate cleanly as Class B (or Class C if payload contains Class C).
    let end = consume_generic_command(bytes, after_cmd, bytes.len())?;
    if let Some(token) = detect_class_c_token(bytes, start, end) {
        return Ok((
            make_refused_stmt(state, id, start, end, token, &raw_cmd),
            end,
        ));
    }
    state.opaque_count += 1;
    Ok((
        TikzStatement {
            id,
            kind: TikzStatementKind::OpaqueSpanNode {
                reason: format!("Неразобранная команда {raw_cmd}"),
            },
            span: state.span(start, end),
            decidability: DecidabilityClass::ClassB,
            raw_command: raw_cmd,
        },
        end,
    ))
}

fn parse_path_stmt(
    state: &mut ParserState<'_>,
    id: usize,
    start: usize,
    after_cmd: usize,
    action: TikzPathAction,
    raw_command: String,
) -> Result<(TikzStatement, usize), CstError> {
    let bytes = state.bytes;
    let Some(stmt_end) = scan_statement_until_semicolon(bytes, after_cmd) else {
        let end = find_eol(bytes, after_cmd).max(after_cmd);
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Незавершённая команда пути {raw_command} (отсутствует ;)"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command,
            },
            end,
        ));
    };

    if let Some(token) = detect_class_c_token(bytes, start, stmt_end) {
        return Ok((
            make_refused_stmt(state, id, start, stmt_end, token, &raw_command),
            stmt_end,
        ));
    }

    let mut body_start = skip_ws_and_comments(bytes, after_cmd);
    let mut options_range = None;
    if let Some((b_s, close)) = opt_brackets_within(bytes, body_start, stmt_end)? {
        options_range = Some((b_s, close));
        body_start = skip_ws_and_comments(bytes, close).min(stmt_end - 1);
    }
    let body_end = stmt_end - 1;
    if read_control_seq(bytes, body_start).is_some() && body_start < body_end {
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: "macro-path-geometry".to_owned(),
                },
                span: state.span(start, stmt_end),
                decidability: DecidabilityClass::ClassB,
                raw_command,
            },
            stmt_end,
        ));
    }
    let is_multiline = bytes[start..stmt_end].contains(&b'\n');
    let has_inline_node = has_inline_node_in_path(bytes, body_start, body_end);
    let legacy_n1_span = state.legacy_n1_after_semicolon(stmt_end - 1);
    let options_span = state.opt_span(options_range);
    let body_span = state.span(body_start.min(body_end), body_end);

    Ok((
        TikzStatement {
            id,
            kind: TikzStatementKind::PathStatement {
                action,
                options_span,
                body_span,
                legacy_n1_span,
                is_multiline,
                has_inline_node,
            },
            span: state.span(start, stmt_end),
            decidability: DecidabilityClass::ClassA,
            raw_command,
        },
        stmt_end,
    ))
}

fn parse_node_stmt(
    state: &mut ParserState<'_>,
    id: usize,
    start: usize,
    after_cmd: usize,
    raw_command: String,
) -> Result<(TikzStatement, usize), CstError> {
    let bytes = state.bytes;
    let Some(stmt_end) = scan_statement_until_semicolon(bytes, after_cmd) else {
        let end = find_eol(bytes, after_cmd).max(after_cmd);
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: format!("Незавершённая команда {raw_command} (отсутствует ;)"),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command,
            },
            end,
        ));
    };

    if let Some(token) = detect_class_c_token(bytes, start, stmt_end) {
        return Ok((
            make_refused_stmt(state, id, start, stmt_end, token, &raw_command),
            stmt_end,
        ));
    }

    let parts = extract_node_name_and_at(bytes, after_cmd, stmt_end - 1);
    let legacy_n1_span = state.legacy_n1_after_semicolon(stmt_end - 1);
    let options_span = state.opt_span(parts.options);
    let at_span = state.opt_span(parts.at_coord);
    let content_span = state.opt_span(parts.content);

    Ok((
        TikzStatement {
            id,
            kind: TikzStatementKind::NodeStatement {
                command: raw_command.clone(),
                name: parts.name,
                options_span,
                at_span,
                content_span,
                legacy_n1_span,
            },
            span: state.span(start, stmt_end),
            decidability: DecidabilityClass::ClassA,
            raw_command,
        },
        stmt_end,
    ))
}

fn parse_foreach_stmt(
    state: &mut ParserState<'_>,
    id: usize,
    start: usize,
    after_cmd: usize,
) -> Result<(TikzStatement, usize), CstError> {
    let bytes = state.bytes;
    let mut cur = skip_ws_and_comments(bytes, after_cmd);
    let mut options_range: Option<(usize, usize)> = None;

    if let Some((b_s, close)) = opt_brackets_within(bytes, cur, bytes.len())? {
        options_range = Some((b_s, close));
        cur = skip_ws_and_comments(bytes, close);
    }

    let vars_start = cur;
    let Some((vars_end, after_in)) = find_foreach_in_keyword(bytes, cur) else {
        let end = find_eol(bytes, after_cmd).max(after_cmd);
        state.opaque_count += 1;
        return Ok((
            TikzStatement {
                id,
                kind: TikzStatementKind::OpaqueSpanNode {
                    reason: "Неполный заголовок \\foreach (не найдено in)".to_owned(),
                },
                span: state.span(start, end),
                decidability: DecidabilityClass::ClassB,
                raw_command: "\\foreach".to_owned(),
            },
            end,
        ));
    };

    // Trim trailing whitespace and optional `[evaluate=...]` before `in`.
    let mut trimmed_vars_end = vars_end;
    while trimmed_vars_end > vars_start && bytes[trimmed_vars_end - 1].is_ascii_whitespace() {
        trimmed_vars_end -= 1;
    }
    if let Some((opt_s, opt_e)) = if options_range.is_none() {
        find_trailing_bracket_option(bytes, vars_start, trimmed_vars_end)
    } else {
        None
    } {
        options_range = Some((opt_s, opt_e));
        trimmed_vars_end = opt_s;
        while trimmed_vars_end > vars_start && bytes[trimmed_vars_end - 1].is_ascii_whitespace() {
            trimmed_vars_end -= 1;
        }
    }

    let list_start = skip_ws_and_comments(bytes, after_in);
    let list_end = if bytes.get(list_start) == Some(&b'{') {
        match checked_braces(bytes, list_start)? {
            Some(close) => close,
            None => {
                let end = find_eol(bytes, list_start).max(list_start);
                state.opaque_count += 1;
                return Ok((
                    TikzStatement {
                        id,
                        kind: TikzStatementKind::OpaqueSpanNode {
                            reason: "Незавершённый список значений \\foreach".to_owned(),
                        },
                        span: state.span(start, end),
                        decidability: DecidabilityClass::ClassB,
                        raw_command: "\\foreach".to_owned(),
                    },
                    end,
                ));
            }
        }
    } else {
        let mut p = list_start;
        while p < bytes.len() && !matches!(bytes[p], b'{' | b'\\' | b'\n') {
            p += 1;
        }
        p
    };

    let body_start = skip_ws_and_comments(bytes, list_end);
    let body_end = if bytes.get(body_start) == Some(&b'{') {
        checked_braces(bytes, body_start)?.unwrap_or(bytes.len())
    } else {
        scan_statement_until_semicolon(bytes, body_start)
            .unwrap_or_else(|| find_eol(bytes, body_start).max(body_start))
    };

    if let Some(token) = detect_class_c_token(bytes, start, body_end) {
        return Ok((
            make_refused_stmt(state, id, start, body_end, token, "\\foreach"),
            body_end,
        ));
    }

    let vars_span = state.span(vars_start, trimmed_vars_end.max(vars_start));
    let options_span = state.opt_span(options_range);
    let list_span = state.span(list_start, list_end);
    let body_span = state.span(body_start.min(body_end), body_end);

    Ok((
        TikzStatement {
            id,
            kind: TikzStatementKind::ForeachBlock {
                vars_span,
                options_span,
                list_span,
                body_span,
            },
            span: state.span(start, body_end),
            decidability: DecidabilityClass::ClassA,
            raw_command: "\\foreach".to_owned(),
        },
        body_end,
    ))
}

#[allow(clippy::too_many_arguments)]
fn parse_package_stmt(
    state: &mut ParserState<'_>,
    id: usize,
    start: usize,
    after_cmd: usize,
    package: &'static str,
    raw_command: String,
    span_kind: &'static str,
    semi_terminated: bool,
) -> Result<(TikzStatement, usize), CstError> {
    let bytes = state.bytes;
    let mut cur = skip_ws_and_comments(bytes, after_cmd);
    let mut options_range = None;

    if let Some((b_s, close)) = opt_brackets_within(bytes, cur, bytes.len())? {
        options_range = Some((b_s, close));
        cur = close;
    }

    let body_start = skip_ws_and_comments(bytes, cur);
    let end = if semi_terminated {
        scan_statement_until_semicolon(bytes, cur)
            .unwrap_or_else(|| find_eol(bytes, after_cmd).max(cur))
    } else {
        let mut p = cur;
        loop {
            let next = skip_ws_and_comments(bytes, p);
            match bytes.get(next) {
                Some(b'{') => {
                    if let Some(close) = checked_braces(bytes, next)? {
                        p = close;
                        continue;
                    }
                    break;
                }
                Some(b'(') => {
                    if let Some(close) = checked_parens(bytes, next)? {
                        p = close;
                        continue;
                    }
                    break;
                }
                Some(b'[') if options_range.is_none() => {
                    if let Some(close) = checked_brackets(bytes, next)? {
                        options_range = Some((next, close));
                        p = close;
                        continue;
                    }
                    break;
                }
                _ => break,
            }
        }
        p.max(after_cmd)
    };

    if let Some(token) = detect_class_c_token(bytes, start, end) {
        return Ok((
            make_refused_stmt(state, id, start, end, token, &raw_command),
            end,
        ));
    }

    let options_span = state.opt_span(options_range);
    let body_span = state.span(body_start.min(end), end);
    Ok((
        TikzStatement {
            id,
            kind: TikzStatementKind::PackageStatement {
                package: package.to_owned(),
                command: raw_command.clone(),
                span_kind: span_kind.to_owned(),
                options_span,
                body_span,
            },
            span: state.span(start, end),
            decidability: DecidabilityClass::ClassA,
            raw_command,
        },
        end,
    ))
}

fn make_refused_stmt(
    state: &mut ParserState<'_>,
    id: usize,
    start: usize,
    end: usize,
    token: &str,
    raw_command: &str,
) -> TikzStatement {
    state.refused_count += 1;
    TikzStatement {
        id,
        kind: TikzStatementKind::RefusedControlNode {
            token: token.to_owned(),
            reason: format!("Внутри {raw_command} обнаружена небезопасная команда {token}"),
        },
        span: state.span(start, end),
        decidability: DecidabilityClass::ClassC,
        raw_command: raw_command.to_owned(),
    }
}

fn classify_path_action(cmd: &[u8]) -> Option<TikzPathAction> {
    match cmd {
        b"path" => Some(TikzPathAction::Path),
        b"draw" => Some(TikzPathAction::Draw),
        b"fill" => Some(TikzPathAction::Fill),
        b"filldraw" => Some(TikzPathAction::FillDraw),
        b"pattern" => Some(TikzPathAction::Pattern),
        b"shade" => Some(TikzPathAction::Shade),
        b"shadedraw" => Some(TikzPathAction::ShadeDraw),
        b"clip" => Some(TikzPathAction::Clip),
        b"useasboundingbox" => Some(TikzPathAction::UseAsBoundingBox),
        _ => None,
    }
}

fn classify_package_command(cmd: &[u8]) -> Option<(&'static str, &'static str, bool)> {
    match cmd {
        b"dimline" => Some(("tikz-dimline", "dimension", false)),
        b"tkzDefPoint" => Some(("tkz-euclide", "point", false)),
        b"addplot" => Some(("pgfplots", "plot", true)),
        b"addplot3" => Some(("pgfplots", "plot3d", true)),
        b"nextgroupplot" => Some(("pgfplots", "groupplot", false)),
        b"tikzfillbetween" => Some(("pgfplots", "fillbetween", false)),
        b"pgfplotstabletypeset" => Some(("pgfplotstable", "table", false)),
        b"spy" => Some(("tikz-spy", "spy", true)),
        b"graph" => Some(("tikz-graph", "graph", true)),
        b"chemmove" => Some(("chemfig", "reaction", false)),
        b"chemfig" => Some(("chemfig", "molecule", false)),
        b"arrow" => Some(("tikz-cd", "arrow", false)),
        b"point" => Some(("stanli", "point", false)),
        b"beam" => Some(("stanli", "beam", false)),
        b"support" => Some(("stanli", "support", false)),
        b"load" => Some(("stanli", "load", false)),
        b"dimensioning" => Some(("stanli", "dimension", false)),
        _ => None,
    }
}

fn is_if_conditional(cmd: &[u8]) -> bool {
    matches!(
        cmd,
        b"ifnum"
            | b"ifdim"
            | b"ifx"
            | b"iffalse"
            | b"iftrue"
            | b"ifcase"
            | b"ifdefined"
            | b"ifcsname"
            | b"ifmmode"
            | b"ifvoid"
            | b"ifhbox"
            | b"ifvbox"
    )
}

fn opt_braces_within(
    bytes: &[u8],
    start: usize,
    limit: usize,
) -> Result<Option<(usize, usize)>, CstError> {
    if bytes.get(start) != Some(&b'{') || start >= limit {
        return Ok(None);
    }
    Ok(checked_braces(bytes, start)?
        .filter(|&close| close <= limit)
        .map(|close| (start, close)))
}

fn opt_brackets_within(
    bytes: &[u8],
    start: usize,
    limit: usize,
) -> Result<Option<(usize, usize)>, CstError> {
    if bytes.get(start) != Some(&b'[') || start >= limit {
        return Ok(None);
    }
    Ok(checked_brackets(bytes, start)?
        .filter(|&close| close <= limit)
        .map(|close| (start, close)))
}

fn checked_braces(bytes: &[u8], start: usize) -> Result<Option<usize>, CstError> {
    scan_balanced_braces_checked(bytes, start).map_err(|depth| CstError::InvalidGroupDepth {
        depth,
        max: MAX_GROUP_DEPTH,
    })
}

fn checked_brackets(bytes: &[u8], start: usize) -> Result<Option<usize>, CstError> {
    scan_balanced_brackets_checked(bytes, start).map_err(|depth| CstError::InvalidGroupDepth {
        depth,
        max: MAX_GROUP_DEPTH,
    })
}

fn checked_parens(bytes: &[u8], start: usize) -> Result<Option<usize>, CstError> {
    scan_balanced_parens_checked(bytes, start).map_err(|depth| CstError::InvalidGroupDepth {
        depth,
        max: MAX_GROUP_DEPTH,
    })
}

fn find_matching_env_end(
    bytes: &[u8],
    start: usize,
    env_name: &[u8],
) -> Result<Option<(usize, usize)>, CstError> {
    let mut depth = 1usize;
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
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if let Some((found, after_begin)) = match_begin_env(bytes, pos) {
                    if found == env_name {
                        depth += 1;
                        if depth > MAX_GROUP_DEPTH {
                            return Err(CstError::InvalidGroupDepth {
                                depth,
                                max: MAX_GROUP_DEPTH,
                            });
                        }
                    }
                    pos = after_begin;
                    continue;
                }
                if let Some((found, after_end)) = match_any_end_env(bytes, pos) {
                    if found == env_name {
                        depth -= 1;
                        if depth == 0 {
                            return Ok(Some((pos, after_end)));
                        }
                    }
                    pos = after_end;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
            }
            _ => {}
        }
        pos += 1;
    }
    Ok(None)
}

fn consume_def_statement(bytes: &[u8], after_cmd: usize, limit: usize) -> Result<usize, CstError> {
    let mut pos = after_cmd;
    let mut seen_arg = false;
    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'{' => {
                let maybe_close = checked_braces(bytes, pos)?;
                match maybe_close {
                    Some(close) if close <= limit => {
                        pos = close;
                        seen_arg = true;
                        // For \newcommand{\foo}[1]{body}, continue if immediately followed by { or [.
                        let peek = skip_inline_ws(bytes, pos);
                        if peek < limit && matches!(bytes[peek], b'[' | b'{') {
                            pos = peek;
                            continue;
                        }
                        return Ok(pos);
                    }
                    _ => return Ok(find_eol(bytes, pos).min(limit)),
                }
            }
            b'[' if seen_arg => match checked_brackets(bytes, pos)? {
                Some(close) if close <= limit => {
                    pos = close;
                    continue;
                }
                _ => return Ok(find_eol(bytes, pos).min(limit)),
            },
            b'\n' | b'\r' => return Ok(pos),
            b'\\' => {
                if let Some((_, after)) = read_control_seq(bytes, pos) {
                    pos = after.min(limit);
                    continue;
                }
            }
            _ => {}
        }
        pos += 1;
    }
    Ok(limit)
}

fn consume_generic_command(
    bytes: &[u8],
    after_cmd: usize,
    limit: usize,
) -> Result<usize, CstError> {
    let mut pos = after_cmd;
    let mut last_end = after_cmd;
    loop {
        let s = skip_inline_ws(bytes, pos).min(limit);
        match bytes.get(s) {
            Some(b'[') if s < limit => match checked_brackets(bytes, s)? {
                Some(close) if close <= limit => {
                    pos = close;
                    last_end = close;
                    continue;
                }
                _ => break,
            },
            Some(b'{') if s < limit => match checked_braces(bytes, s)? {
                Some(close) if close <= limit => {
                    pos = close;
                    last_end = close;
                    continue;
                }
                _ => break,
            },
            _ => break,
        }
    }
    Ok(last_end.min(limit))
}

fn consume_refused_control_end(
    bytes: &[u8],
    token: &str,
    after_cmd: usize,
) -> Result<usize, CstError> {
    let s = skip_inline_ws(bytes, after_cmd);
    if token == "\\write18" {
        let mut p = s;
        if bytes[p..].starts_with(b"18") {
            p = skip_inline_ws(bytes, p + 2);
        }
        if let Some((_, close)) = opt_braces_within(bytes, p, bytes.len())? {
            return Ok(close);
        }
    }
    if let Some((_, close)) = if matches!(token, "\\pgfextra" | "\\directlua" | "\\latelua") {
        opt_braces_within(bytes, s, bytes.len())?
    } else {
        None
    } {
        return Ok(close);
    }
    Ok(find_eol(bytes, after_cmd).max(after_cmd))
}

fn consume_if_block(bytes: &[u8], start: usize) -> Result<usize, CstError> {
    let mut depth = 1usize;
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
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if matches!(
                    match_any_end_env(bytes, pos),
                    Some((b"tikzpicture" | b"scope" | b"pgfonlayer" | b"document", _))
                ) {
                    return Ok(pos);
                }
                if let Some((name, after)) = read_control_seq(bytes, pos) {
                    if is_if_conditional(name) {
                        depth += 1;
                        if depth > MAX_GROUP_DEPTH {
                            return Err(CstError::InvalidGroupDepth {
                                depth,
                                max: MAX_GROUP_DEPTH,
                            });
                        }
                    } else if name == b"fi" {
                        depth -= 1;
                        if depth == 0 {
                            return Ok(after);
                        }
                    }
                    pos = after;
                    continue;
                }
            }
            _ => {}
        }
        pos += 1;
    }
    Ok(bytes.len())
}

fn consume_loop_repeat(bytes: &[u8], start: usize) -> usize {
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
                if matches!(
                    match_any_end_env(bytes, pos),
                    Some((b"tikzpicture" | b"scope" | b"pgfonlayer" | b"document", _))
                ) {
                    return pos;
                }
                if let Some((b"repeat", after)) = read_control_seq(bytes, pos) {
                    return after;
                }
                if let Some((_, after)) = read_control_seq(bytes, pos) {
                    pos = after;
                    continue;
                }
            }
            _ => {}
        }
        pos += 1;
    }
    bytes.len()
}

fn find_foreach_in_keyword(bytes: &[u8], start: usize) -> Option<(usize, usize)> {
    let mut pos = start;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    while pos < bytes.len() {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some((_, after)) = read_control_seq(bytes, pos) {
                    pos = after;
                    continue;
                }
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' if brace_depth == 0 => bracket_depth += 1,
            b']' if brace_depth == 0 => bracket_depth = bracket_depth.saturating_sub(1),
            b'i' if brace_depth == 0 && bracket_depth == 0 => {
                let prev_ok =
                    pos == start || bytes[pos - 1].is_ascii_whitespace() || bytes[pos - 1] == b']';
                let next_ok = bytes.get(pos + 1).is_some_and(|&n| n == b'n')
                    && bytes
                        .get(pos + 2)
                        .is_none_or(|c| !c.is_ascii_alphanumeric() && *c != b'_');
                if prev_ok && next_ok {
                    return Some((pos, pos + 2));
                }
            }
            b';' if brace_depth == 0 && bracket_depth == 0 => return None,
            _ => {}
        }
        pos += 1;
    }
    None
}

fn find_trailing_bracket_option(bytes: &[u8], start: usize, end: usize) -> Option<(usize, usize)> {
    if end <= start || bytes.get(end - 1) != Some(&b']') {
        return None;
    }
    let mut pos = start;
    let mut last_opt = None;
    while pos < end {
        if bytes[pos] == b'[' {
            if let Some(close) = scan_balanced_brackets(bytes, pos) {
                if close == end {
                    return Some((pos, close));
                }
                last_opt = Some((pos, close));
                pos = close;
                continue;
            }
            break;
        }
        pos += 1;
    }
    last_opt.filter(|&(_, close)| close == end)
}

fn extract_first_control_seq_name(bytes: &[u8], start: usize, end: usize) -> Option<String> {
    let s = skip_ws_and_comments(bytes, start).min(end);
    let (name, after) = read_control_seq(bytes, s)?;
    if after <= end {
        std::str::from_utf8(name).ok().map(|n| format!("\\{n}"))
    } else {
        None
    }
}

fn scan_stray_until_boundary(bytes: &[u8], start: usize) -> usize {
    let mut pos = start;
    while pos < bytes.len() {
        match bytes[pos] {
            b'\\' | b';' | b'\n' => break,
            b'%' if !is_escaped(bytes, pos) => break,
            _ => pos += 1,
        }
    }
    pos
}
