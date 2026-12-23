//! Lossless, zero-regex `pgfkeys` option AST parser, `\tikzset` style cascade resolver,
//! surgical bracket patcher, and `pgfonlayer` / scoped `\clip` detector.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::tikz_cst::lexer::{
    LineIndex, is_escaped, read_control_seq, scan_balanced_braces_checked,
    scan_balanced_brackets_checked, skip_comment_line, skip_verb,
};
use crate::tikz_cst::model::{
    ByteSpan, MAX_GROUP_DEPTH, PreambleItemKind, TikzCstDocument, TikzPathAction, TikzStatement,
    TikzStatementKind,
};

/// Maximum recursion depth when expanding nested style definitions and `every` hooks.
const MAX_STYLE_EXPANSION_DEPTH: usize = 16;

/// Standard TikZ hook names resolved by [`TikzStyleCascade`].
pub const EVERY_HOOKS: &[&str] = &[
    "every picture",
    "every scope",
    "every path",
    "every node",
    "every label",
    "every pin",
];

/// Recognized `pgfkeys` handler suffixes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PgfKeyHandler {
    Style,
    AppendStyle,
    PrefixStyle,
    Code,
    Default,
    EstoreIn,
    IsChoice,
}

impl PgfKeyHandler {
    /// Split a trimmed raw key into `(key_name, Some(handler))` if it ends with a known handler.
    #[must_use]
    pub fn split_key(key_raw: &str) -> (&str, Option<Self>) {
        const TABLE: &[(&str, PgfKeyHandler)] = &[
            ("/.append style", PgfKeyHandler::AppendStyle),
            ("/.prefix style", PgfKeyHandler::PrefixStyle),
            ("/.style", PgfKeyHandler::Style),
            ("/.code", PgfKeyHandler::Code),
            ("/.default", PgfKeyHandler::Default),
            ("/.estore in", PgfKeyHandler::EstoreIn),
            ("/.is choice", PgfKeyHandler::IsChoice),
        ];
        for &(suffix, handler) in TABLE {
            if let Some(stem) = key_raw.strip_suffix(suffix) {
                return (stem.trim_end(), Some(handler));
            }
        }
        (key_raw, None)
    }
}

/// Single parsed entry from a `pgfkeys` option list (`key`, `key=value`, or `key/.handler=value`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PgfKeyEntry {
    pub key_raw: String,
    pub key_name: String,
    pub value_raw: Option<String>,
    pub handler: Option<PgfKeyHandler>,
    pub key_span: ByteSpan,
    pub value_span: Option<ByteSpan>,
    pub entry_span: ByteSpan,
}

/// Origin of a resolved property produced by [`TikzStyleCascade`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PropertyProvenance {
    InlineOption,
    LocalStyle {
        name: String,
        span: Option<ByteSpan>,
    },
    EveryHook {
        hook: String,
        span: Option<ByteSpan>,
    },
    TikzDefault {
        value: String,
    },
}

/// Resolved TikZ key-value property paired with its provenance.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedProperty {
    pub key: String,
    pub value: String,
    pub provenance: PropertyProvenance,
}

/// Registered `\tikzset` / scope style definition.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StyleDefinition {
    pub name: String,
    pub body_raw: String,
    pub default_arg: Option<String>,
    pub has_arg_placeholder: bool,
    pub span: ByteSpan,
    pub is_append: bool,
    pub is_prefix: bool,
}

/// Cascade registry resolving `/.style`, `/.append style`, `/.prefix style`, `#1` + `/.default`,
/// and standard `every *` hooks.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TikzStyleCascade {
    pub styles: BTreeMap<String, StyleDefinition>,
}

/// Detected `\begin{pgfonlayer}{name}...\end{pgfonlayer}` block.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PgfLayerBlock {
    pub layer_name: String,
    pub span: ByteSpan,
    pub statement_id: usize,
}

/// Detected `\clip` statement and whether it is nested inside a `scope`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScopedClip {
    pub span: ByteSpan,
    pub options_span: Option<ByteSpan>,
    pub scope_depth: usize,
    pub statement_id: usize,
    pub has_scope: bool,
}

/// Layer declarations, ordering, layer blocks, and scoped clips extracted from a CST document.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PgfLayersAndClips {
    pub declared_layers: Vec<String>,
    pub layer_order: Vec<String>,
    pub layer_blocks: Vec<PgfLayerBlock>,
    pub scoped_clips: Vec<ScopedClip>,
}

/// Strip a single balanced outer `{...}` or `[...]` pair if it wraps the entire trimmed content.
///
/// Returns `(inner_start, inner_end)` byte bounds relative to `bytes`.
fn unwrap_outer_delims(bytes: &[u8], open_ch: u8, close_ch: u8) -> (usize, usize) {
    let (start, end) = trim_ws_and_comments_range(bytes, 0, bytes.len());
    if end <= start || bytes[start] != open_ch {
        return (0, bytes.len());
    }
    let close = match open_ch {
        b'{' => scan_balanced_braces_checked(bytes, start).ok().flatten(),
        b'[' => scan_balanced_brackets_checked(bytes, start).ok().flatten(),
        _ => None,
    };
    if let Some(after_close) = close
        && after_close == end
        && after_close >= start + 2
        && bytes[after_close - 1] == close_ch
    {
        return (start + 1, after_close - 1);
    }
    (0, bytes.len())
}

/// Strip a single balanced outer `{...}` pair from `raw` and trim surrounding ASCII whitespace.
pub(crate) fn strip_outer_braces(raw: &str) -> &str {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2
        && bytes[0] == b'{'
        && bytes[bytes.len() - 1] == b'}'
        && scan_balanced_braces_checked(bytes, 0).ok().flatten() == Some(bytes.len())
    {
        trimmed[1..bytes.len() - 1].trim()
    } else {
        trimmed
    }
}

/// Trim leading and trailing ASCII whitespace and unescaped `%` comments from `[start, end)`.
fn trim_ws_and_comments_range(bytes: &[u8], start: usize, end: usize) -> (usize, usize) {
    let limit = end.min(bytes.len());
    let mut s = start.min(limit);
    while s < limit {
        match bytes[s] {
            b' ' | b'\t' | b'\r' | b'\n' | b'\x0c' => s += 1,
            b'%' if !is_escaped(bytes, s) => s = skip_comment_line(bytes, s).min(limit),
            _ => break,
        }
    }

    // Track the last non-whitespace byte outside comments and `\verb`.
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
                pos += 1;
                last_content_end = pos;
            }
        }
    }
    (s, last_content_end)
}

fn make_abs_span(
    lines: &LineIndex,
    base_offset: usize,
    start_line: usize,
    local_start: usize,
    local_end: usize,
) -> ByteSpan {
    let base_line = start_line.max(1);
    let local_span = lines.span(local_start, local_end);
    ByteSpan {
        start: base_offset + local_span.start,
        end: base_offset + local_span.end,
        line_start: base_line + local_span.line_start.saturating_sub(1),
        line_end: base_line + local_span.line_end.saturating_sub(1),
    }
}

/// Parse a `pgfkeys` option list into a lossless AST preserving unknown keys, `xcolor` mixes,
/// inline `%` comments, nested `{...}` / `[...]` / `(...)`, and exact byte spans.
///
/// If the trimmed input is wrapped in a single balanced `[...]` or `{...}` pair, those outer
/// delimiters are stripped automatically while preserving exact offsets relative to `base_offset`.
#[must_use]
pub fn parse_pgfkeys_ast(source: &str, base_offset: usize, start_line: usize) -> Vec<PgfKeyEntry> {
    let bytes = source.as_bytes();
    let lines = LineIndex::new(bytes);

    let (inner_start, inner_end) = {
        let b_range = unwrap_outer_delims(bytes, b'[', b']');
        if b_range != (0, bytes.len()) {
            b_range
        } else {
            unwrap_outer_delims(bytes, b'{', b'}')
        }
    };

    let mut entries = Vec::new();
    let mut seg_start = inner_start;
    let mut pos = inner_start;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;

    while pos < inner_end {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(inner_end);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(inner_end);
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd.min(inner_end);
                    continue;
                }
                pos += 1;
                continue;
            }
            b'{' => {
                brace_depth += 1;
                if brace_depth + bracket_depth + paren_depth > MAX_GROUP_DEPTH {
                    break;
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
                    break;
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
                    break;
                }
                pos += 1;
            }
            b')' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth = paren_depth.saturating_sub(1);
                pos += 1;
            }
            b',' if brace_depth == 0 && bracket_depth == 0 && paren_depth == 0 => {
                if let Some(entry) =
                    build_pgf_entry(source, &lines, base_offset, start_line, seg_start, pos)
                {
                    entries.push(entry);
                }
                pos += 1;
                seg_start = pos;
            }
            _ => pos += 1,
        }
    }

    if seg_start < inner_end
        && let Some(entry) = build_pgf_entry(
            source,
            &lines,
            base_offset,
            start_line,
            seg_start,
            inner_end,
        )
    {
        entries.push(entry);
    }

    entries
}

fn find_top_level_equals(bytes: &[u8], start: usize, end: usize) -> Option<usize> {
    let mut pos = start;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;
    while pos < end {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(end);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(end);
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd.min(end);
                    continue;
                }
                pos += 1;
                continue;
            }
            b'{' => {
                brace_depth += 1;
                pos += 1;
            }
            b'}' => {
                brace_depth = brace_depth.saturating_sub(1);
                pos += 1;
            }
            b'[' if brace_depth == 0 => {
                bracket_depth += 1;
                pos += 1;
            }
            b']' if brace_depth == 0 => {
                bracket_depth = bracket_depth.saturating_sub(1);
                pos += 1;
            }
            b'(' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth += 1;
                pos += 1;
            }
            b')' if brace_depth == 0 && bracket_depth == 0 => {
                paren_depth = paren_depth.saturating_sub(1);
                pos += 1;
            }
            b'=' if brace_depth == 0 && bracket_depth == 0 && paren_depth == 0 => {
                return Some(pos);
            }
            _ => pos += 1,
        }
    }
    None
}

fn build_pgf_entry(
    source: &str,
    lines: &LineIndex,
    base_offset: usize,
    start_line: usize,
    seg_start: usize,
    seg_end: usize,
) -> Option<PgfKeyEntry> {
    let bytes = source.as_bytes();
    let (entry_s, entry_e) = trim_ws_and_comments_range(bytes, seg_start, seg_end);
    if entry_e <= entry_s {
        return None;
    }

    let entry_span = make_abs_span(lines, base_offset, start_line, entry_s, entry_e);

    if let Some(eq_pos) = find_top_level_equals(bytes, entry_s, entry_e) {
        let (key_s, key_e) = trim_ws_and_comments_range(bytes, entry_s, eq_pos);
        let (val_s, val_e) = trim_ws_and_comments_range(bytes, eq_pos + 1, entry_e);
        if key_e <= key_s {
            return None;
        }
        let key_slice = source.get(key_s..key_e)?;
        let val_slice = source.get(val_s..val_e)?;
        let (key_name, handler) = PgfKeyHandler::split_key(key_slice);
        Some(PgfKeyEntry {
            key_raw: key_slice.to_owned(),
            key_name: key_name.to_owned(),
            value_raw: Some(val_slice.to_owned()),
            handler,
            key_span: make_abs_span(lines, base_offset, start_line, key_s, key_e),
            value_span: Some(make_abs_span(lines, base_offset, start_line, val_s, val_e)),
            entry_span,
        })
    } else {
        let key_slice = source.get(entry_s..entry_e)?;
        let (key_name, handler) = PgfKeyHandler::split_key(key_slice);
        Some(PgfKeyEntry {
            key_raw: key_slice.to_owned(),
            key_name: key_name.to_owned(),
            value_raw: None,
            handler,
            key_span: entry_span.clone(),
            value_span: None,
            entry_span,
        })
    }
}

/// Check whether `body` contains a single-argument TeX placeholder `#1` (not escaped as `##1`).
fn contains_arg_placeholder(body: &str) -> bool {
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'#' {
            if bytes.get(i + 1) == Some(&b'#') {
                i += 2;
                continue;
            }
            if bytes.get(i + 1) == Some(&b'1') {
                return true;
            }
        }
        i += 1;
    }
    false
}

/// Replace `#1` placeholders with `arg` while unescaping `##1` to `#1` without double-expanding.
fn substitute_arg_placeholder(body: &str, arg: &str) -> String {
    let bytes = body.as_bytes();
    let mut out = String::with_capacity(body.len() + arg.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'#' {
            if bytes.get(i + 1) == Some(&b'#') {
                out.push('#');
                i += 2;
                continue;
            }
            if bytes.get(i + 1) == Some(&b'1') {
                out.push_str(arg);
                i += 2;
                continue;
            }
        }
        if let Some(ch) = body[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

fn combine_style_bodies(first: &str, second: &str) -> String {
    let a = first.trim();
    let b = second.trim();
    match (a.is_empty(), b.is_empty()) {
        (true, true) => String::new(),
        (true, false) => b.to_owned(),
        (false, true) => a.to_owned(),
        (false, false) => format!("{a}, {b}"),
    }
}

fn upsert_resolved_property(out: &mut Vec<ResolvedProperty>, prop: ResolvedProperty) {
    out.retain(|existing| existing.key != prop.key);
    out.push(prop);
}

fn hooks_for_element(element_kind: &str) -> &'static [&'static str] {
    match element_kind {
        "picture" | "every picture" => &["every picture"],
        "scope" | "every scope" => &["every scope"],
        "path" | "draw" | "fill" | "every path" => &["every path"],
        "node" | "every node" => &["every node"],
        "label" | "every label" => &["every label"],
        "pin" | "every pin" => &["every pin"],
        _ => &[],
    }
}

impl TikzStyleCascade {
    /// Create an empty style cascade registry.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Build a cascade registry from all preamble `\tikzset{...}` items in `doc`.
    #[must_use]
    pub fn from_document(doc: &TikzCstDocument, source: &str) -> Self {
        Self::from_document_with_context(doc, source, None, &[])
    }

    /// Build a cascade registry from preamble `\tikzset{...}`, an optional `tikzpicture`, and
    /// nested enclosing `scope` option spans (outer-to-inner).
    #[must_use]
    pub fn from_document_with_context(
        doc: &TikzCstDocument,
        source: &str,
        picture_index: Option<usize>,
        scope_option_spans: &[&ByteSpan],
    ) -> Self {
        let mut cascade = Self::new();
        for item in &doc.preamble {
            if item.kind == PreambleItemKind::TikzSet
                && let Some(arg_span) = &item.arg_span
                && let Some(slice) = arg_span.slice(source)
            {
                cascade.apply_options_src(slice, arg_span.start, arg_span.line_start);
            }
        }
        if let Some(idx) = picture_index
            && let Some(pic) = doc.pictures.get(idx)
            && let Some(opts) = &pic.options_span
            && let Some(slice) = opts.slice(source)
        {
            cascade.apply_options_src(slice, opts.start, opts.line_start);
        }
        for opts in scope_option_spans {
            if let Some(slice) = opts.slice(source) {
                cascade.apply_options_src(slice, opts.start, opts.line_start);
            }
        }
        cascade
    }

    /// Clone this cascade and apply scope-local option definitions without mutating the parent.
    #[must_use]
    pub fn with_scope_options(
        &self,
        options_src: &str,
        base_offset: usize,
        start_line: usize,
    ) -> Self {
        let mut child = self.clone();
        child.apply_options_src(options_src, base_offset, start_line);
        child
    }

    /// Parse `options_src` and register any `/.style`, `/.append style`, `/.prefix style`, or
    /// `/.default` handlers into this cascade.
    pub fn apply_options_src(&mut self, options_src: &str, base_offset: usize, start_line: usize) {
        let entries = parse_pgfkeys_ast(options_src, base_offset, start_line);
        for entry in entries {
            let Some(handler) = entry.handler else {
                continue;
            };
            let raw_val = entry.value_raw.as_deref().unwrap_or("");
            let body = strip_outer_braces(raw_val);

            match handler {
                PgfKeyHandler::Style => {
                    let has_arg = contains_arg_placeholder(body);
                    self.styles.insert(
                        entry.key_name.clone(),
                        StyleDefinition {
                            name: entry.key_name,
                            body_raw: body.to_owned(),
                            default_arg: None,
                            has_arg_placeholder: has_arg,
                            span: entry.entry_span,
                            is_append: false,
                            is_prefix: false,
                        },
                    );
                }
                PgfKeyHandler::AppendStyle => {
                    let name = entry.key_name.clone();
                    if let Some(existing) = self.styles.get_mut(&name) {
                        existing.body_raw = combine_style_bodies(&existing.body_raw, body);
                        existing.has_arg_placeholder = contains_arg_placeholder(&existing.body_raw);
                        existing.span = entry.entry_span;
                        existing.is_append = true;
                        existing.is_prefix = false;
                    } else {
                        let has_arg = contains_arg_placeholder(body);
                        self.styles.insert(
                            name.clone(),
                            StyleDefinition {
                                name,
                                body_raw: body.to_owned(),
                                default_arg: None,
                                has_arg_placeholder: has_arg,
                                span: entry.entry_span,
                                is_append: true,
                                is_prefix: false,
                            },
                        );
                    }
                }
                PgfKeyHandler::PrefixStyle => {
                    let name = entry.key_name.clone();
                    if let Some(existing) = self.styles.get_mut(&name) {
                        existing.body_raw = combine_style_bodies(body, &existing.body_raw);
                        existing.has_arg_placeholder = contains_arg_placeholder(&existing.body_raw);
                        existing.span = entry.entry_span;
                        existing.is_prefix = true;
                        existing.is_append = false;
                    } else {
                        let has_arg = contains_arg_placeholder(body);
                        self.styles.insert(
                            name.clone(),
                            StyleDefinition {
                                name,
                                body_raw: body.to_owned(),
                                default_arg: None,
                                has_arg_placeholder: has_arg,
                                span: entry.entry_span,
                                is_prefix: true,
                                is_append: false,
                            },
                        );
                    }
                }
                PgfKeyHandler::Default => {
                    let name = entry.key_name.clone();
                    if let Some(existing) = self.styles.get_mut(&name) {
                        existing.default_arg = Some(body.to_owned());
                    } else {
                        self.styles.insert(
                            name.clone(),
                            StyleDefinition {
                                name,
                                body_raw: String::new(),
                                default_arg: Some(body.to_owned()),
                                has_arg_placeholder: false,
                                span: entry.entry_span,
                                is_append: false,
                                is_prefix: false,
                            },
                        );
                    }
                }
                PgfKeyHandler::Code | PgfKeyHandler::EstoreIn | PgfKeyHandler::IsChoice => {}
            }
        }
    }

    /// Look up a registered style or hook definition by name.
    #[must_use]
    pub fn get_style(&self, name: &str) -> Option<&StyleDefinition> {
        self.styles.get(name)
    }

    /// Expand a named style body, substituting `#1` with `arg` or the style's `/.default` value.
    #[must_use]
    pub fn resolve_style_body(&self, name: &str, arg: Option<&str>) -> Option<String> {
        let def = self.styles.get(name)?;
        if def.has_arg_placeholder {
            let effective = arg
                .map(strip_outer_braces)
                .or(def.default_arg.as_deref())
                .unwrap_or("");
            Some(substitute_arg_placeholder(&def.body_raw, effective))
        } else {
            Some(def.body_raw.clone())
        }
    }

    /// Resolve effective properties for `element_kind` (`"picture"`, `"scope"`, `"path"`, `"draw"`,
    /// `"fill"`, `"node"`, `"label"`, `"pin"`) combining verified TikZ defaults, matching `every *`
    /// hooks, expanded styles, and inline options.
    #[must_use]
    pub fn resolve_properties(
        &self,
        element_kind: &str,
        inline_options_src: &str,
        base_offset: usize,
        start_line: usize,
    ) -> Vec<ResolvedProperty> {
        let mut resolved = Vec::new();

        // Seed only PGF-documented baseline defaults for path-like elements.
        if matches!(element_kind, "path" | "draw" | "fill") {
            for (k, v) in [
                ("line width", "0.4pt"),
                ("line cap", "butt"),
                ("line join", "miter"),
            ] {
                upsert_resolved_property(
                    &mut resolved,
                    ResolvedProperty {
                        key: k.to_owned(),
                        value: v.to_owned(),
                        provenance: PropertyProvenance::TikzDefault {
                            value: v.to_owned(),
                        },
                    },
                );
            }
        }

        // Apply matching `every *` hooks.
        for &hook in hooks_for_element(element_kind) {
            if let Some(def) = self.styles.get(hook) {
                let provenance = PropertyProvenance::EveryHook {
                    hook: hook.to_owned(),
                    span: Some(def.span.clone()),
                };
                self.expand_options_into(
                    &def.body_raw,
                    def.span.start,
                    def.span.line_start,
                    &provenance,
                    &mut resolved,
                    0,
                );
            }
        }

        // Apply inline options (and expand referenced styles recursively).
        self.expand_options_into(
            inline_options_src,
            base_offset,
            start_line,
            &PropertyProvenance::InlineOption,
            &mut resolved,
            0,
        );

        resolved
    }

    fn expand_options_into(
        &self,
        options_src: &str,
        base_offset: usize,
        start_line: usize,
        base_provenance: &PropertyProvenance,
        out: &mut Vec<ResolvedProperty>,
        depth: usize,
    ) {
        if depth > MAX_STYLE_EXPANSION_DEPTH {
            return;
        }
        let entries = parse_pgfkeys_ast(options_src, base_offset, start_line);
        for entry in entries {
            if entry.handler.is_some() {
                continue;
            }
            if let Some(style_def) = self.styles.get(&entry.key_name) {
                let arg = entry.value_raw.as_deref();
                let expanded_body = if style_def.has_arg_placeholder {
                    let effective = arg
                        .map(strip_outer_braces)
                        .or(style_def.default_arg.as_deref())
                        .unwrap_or("");
                    substitute_arg_placeholder(&style_def.body_raw, effective)
                } else {
                    style_def.body_raw.clone()
                };
                let style_prov = match base_provenance {
                    PropertyProvenance::EveryHook { .. } => base_provenance.clone(),
                    _ => PropertyProvenance::LocalStyle {
                        name: style_def.name.clone(),
                        span: Some(style_def.span.clone()),
                    },
                };
                self.expand_options_into(
                    &expanded_body,
                    style_def.span.start,
                    style_def.span.line_start,
                    &style_prov,
                    out,
                    depth + 1,
                );
                continue;
            }
            let value = entry
                .value_raw
                .as_deref()
                .map(strip_outer_braces)
                .unwrap_or("")
                .to_owned();
            upsert_resolved_property(
                out,
                ResolvedProperty {
                    key: entry.key_name,
                    value,
                    provenance: base_provenance.clone(),
                },
            );
        }
    }
}

/// Surgically update, insert, or remove `key` inside a bracketed (or bare) `pgfkeys` option list
/// while preserving unrelated keys, formatting, whitespace, CRLF line endings, and `%` comments.
#[must_use]
pub fn patch_pgf_key_in_bracket(bracket_src: &str, key: &str, new_value: Option<&str>) -> String {
    let entries = parse_pgfkeys_ast(bracket_src, 0, 1);
    let target = entries
        .iter()
        .rev()
        .find(|e| e.key_raw == key || e.key_name == key);

    let bytes = bracket_src.as_bytes();
    match (target, new_value) {
        (Some(entry), Some(val)) => {
            let mut out = bracket_src.to_owned();
            if let Some(val_span) = &entry.value_span {
                if val_span.start <= val_span.end && val_span.end <= out.len() {
                    out.replace_range(val_span.start..val_span.end, val);
                }
            } else if entry.key_span.end <= out.len() {
                let insert_text = if val.is_empty() {
                    String::new()
                } else {
                    format!("={val}")
                };
                out.insert_str(entry.key_span.end, &insert_text);
            }
            out
        }
        (Some(entry), None) => {
            let mut out = bracket_src.to_owned();
            let (rm_start, rm_end) = removal_range(bytes, &entry.entry_span);
            if rm_start <= rm_end && rm_end <= out.len() {
                out.replace_range(rm_start..rm_end, "");
            }
            out
        }
        (None, Some(val)) => {
            let addition = if val.is_empty() {
                key.to_owned()
            } else {
                format!("{key}={val}")
            };
            insert_new_key(bracket_src, bytes, &entries, &addition)
        }
        (None, None) => bracket_src.to_owned(),
    }
}

fn removal_range(bytes: &[u8], entry_span: &ByteSpan) -> (usize, usize) {
    let mut after = entry_span.end;
    while after < bytes.len() && matches!(bytes[after], b' ' | b'\t') {
        after += 1;
    }
    if bytes.get(after) == Some(&b',') {
        let mut rm_end = after + 1;
        while rm_end < bytes.len() && matches!(bytes[rm_end], b' ' | b'\t') {
            rm_end += 1;
        }
        return (entry_span.start, rm_end);
    }

    let mut before = entry_span.start;
    while before > 0 && matches!(bytes[before - 1], b' ' | b'\t') {
        before -= 1;
    }
    if before > 0 && bytes[before - 1] == b',' {
        return (before - 1, entry_span.end);
    }

    (entry_span.start, entry_span.end)
}

fn insert_new_key(
    bracket_src: &str,
    bytes: &[u8],
    entries: &[PgfKeyEntry],
    addition: &str,
) -> String {
    let (inner_start, inner_end) = unwrap_outer_delims(bytes, b'[', b']');
    let has_brackets = (inner_start, inner_end) != (0, bytes.len());
    let mut out = bracket_src.to_owned();

    let Some(last) = entries.last() else {
        if has_brackets {
            out.replace_range(inner_start..inner_end, addition);
        } else {
            out.push_str(addition);
        }
        return out;
    };

    let mut after_last = last.entry_span.end;
    while after_last < inner_end && matches!(bytes[after_last], b' ' | b'\t') {
        after_last += 1;
    }
    if bytes.get(after_last) == Some(&b',') {
        let insert_pos = after_last + 1;
        out.insert_str(insert_pos, &format!(" {addition}"));
    } else {
        out.insert_str(last.entry_span.end, &format!(", {addition}"));
    }
    out
}

/// Extract declared layers, active layer order, `pgfonlayer` blocks, and scoped `\clip` paths.
#[must_use]
pub fn detect_pgflayers_and_clips(doc: &TikzCstDocument, source: &str) -> PgfLayersAndClips {
    let mut result = PgfLayersAndClips::default();

    for item in &doc.preamble {
        match item.kind {
            PreambleItemKind::PgfDeclareLayer => {
                let name = item
                    .name
                    .as_deref()
                    .or_else(|| {
                        item.arg_span
                            .as_ref()
                            .and_then(|s| s.slice(source))
                            .map(strip_outer_braces)
                    })
                    .map(str::trim);
                if let Some(layer) = name
                    && !layer.is_empty()
                {
                    result.declared_layers.push(layer.to_owned());
                }
            }
            PreambleItemKind::PgfSetLayers => {
                let raw = item
                    .name
                    .as_deref()
                    .or_else(|| {
                        item.arg_span
                            .as_ref()
                            .and_then(|s| s.slice(source))
                            .map(strip_outer_braces)
                    })
                    .unwrap_or("");
                for part in raw.split(',') {
                    let layer = part.trim();
                    if !layer.is_empty() {
                        result.layer_order.push(layer.to_owned());
                    }
                }
            }
            _ => {}
        }
    }

    for pic in &doc.pictures {
        collect_layers_and_clips(&pic.statements, 0, &mut result);
    }

    result
}

fn collect_layers_and_clips(
    statements: &[TikzStatement],
    scope_depth: usize,
    out: &mut PgfLayersAndClips,
) {
    for stmt in statements {
        match &stmt.kind {
            TikzStatementKind::LayerBlock { layer_name, body } => {
                out.layer_blocks.push(PgfLayerBlock {
                    layer_name: layer_name.clone(),
                    span: stmt.span.clone(),
                    statement_id: stmt.id,
                });
                collect_layers_and_clips(body, scope_depth, out);
            }
            TikzStatementKind::ScopeBlock { body, .. } => {
                collect_layers_and_clips(body, scope_depth + 1, out);
            }
            TikzStatementKind::PathStatement {
                action: TikzPathAction::Clip,
                options_span,
                ..
            } => {
                out.scoped_clips.push(ScopedClip {
                    span: stmt.span.clone(),
                    options_span: options_span.clone(),
                    scope_depth,
                    statement_id: stmt.id,
                    has_scope: scope_depth > 0,
                });
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tikz_cst::parse_tikz_cst;

    #[test]
    fn parses_xcolor_mix_comments_and_nested_values() {
        let opts = "[draw=blue!40!black, % border\nfill=red!20!white, label={[green!50!black]above:a, b}, shift={(1,2)}, thick]";
        let entries = parse_pgfkeys_ast(opts, 10, 5);
        assert_eq!(entries.len(), 5);

        assert_eq!(entries[0].key_name, "draw");
        assert_eq!(entries[0].value_raw.as_deref(), Some("blue!40!black"));
        assert_eq!(entries[0].key_span.start, 11);
        assert_eq!(entries[0].key_span.line_start, 5);

        assert_eq!(entries[1].key_name, "fill");
        assert_eq!(entries[1].value_raw.as_deref(), Some("red!20!white"));
        assert_eq!(entries[1].key_span.line_start, 6);

        assert_eq!(entries[2].key_name, "label");
        assert_eq!(
            entries[2].value_raw.as_deref(),
            Some("{[green!50!black]above:a, b}")
        );

        assert_eq!(entries[3].key_name, "shift");
        assert_eq!(entries[3].value_raw.as_deref(), Some("{(1,2)}"));

        assert_eq!(entries[4].key_name, "thick");
        assert_eq!(entries[4].value_raw, None);
    }

    #[test]
    fn parses_all_pgfkeys_handlers() {
        let src = "{a/.style={red}, b/.append style={thick}, c/.prefix style={thin}, d/.code={x}, e/.default=2cm, f/.estore in=\\myf, g/.is choice}";
        let entries = parse_pgfkeys_ast(src, 0, 1);
        let handlers: Vec<_> = entries.iter().map(|e| e.handler).collect();
        assert_eq!(
            handlers,
            vec![
                Some(PgfKeyHandler::Style),
                Some(PgfKeyHandler::AppendStyle),
                Some(PgfKeyHandler::PrefixStyle),
                Some(PgfKeyHandler::Code),
                Some(PgfKeyHandler::Default),
                Some(PgfKeyHandler::EstoreIn),
                Some(PgfKeyHandler::IsChoice),
            ]
        );
    }

    #[test]
    fn resolves_style_args_defaults_append_prefix_and_provenance() {
        let src = "\\documentclass{standalone}\n\
\\tikzset{\n\
  every node/.style={font=\\small, draw=black},\n\
  box/.style={fill=#1, line width=1pt},\n\
  box/.default=blue!20!white,\n\
  box/.append style={rounded corners=2pt},\n\
  box/.prefix style={draw=blue!40!black}\n\
}\n\
\\begin{document}\n\
\\begin{tikzpicture}\n\
  \\node[box, fill=red!30!black] (A) at (0,0) {Hi};\n\
\\end{tikzpicture}\n\
\\end{document}\n";

        let doc = parse_tikz_cst(src, 1).expect("parse ok");
        let cascade = TikzStyleCascade::from_document(&doc, src);

        let box_def = cascade.get_style("box").expect("box style");
        assert!(box_def.has_arg_placeholder);
        assert_eq!(box_def.default_arg.as_deref(), Some("blue!20!white"));
        assert!(box_def.body_raw.starts_with("draw=blue!40!black"));
        assert!(box_def.body_raw.ends_with("rounded corners=2pt"));

        let props = cascade.resolve_properties("node", "[box, fill=red!30!black]", 0, 1);
        let get = |k: &str| props.iter().find(|p| p.key == k).expect("prop exists");

        assert_eq!(get("font").value, "\\small");
        assert!(matches!(
            &get("font").provenance,
            PropertyProvenance::EveryHook { hook, .. } if hook == "every node"
        ));

        assert_eq!(get("draw").value, "blue!40!black");
        assert!(matches!(
            &get("draw").provenance,
            PropertyProvenance::LocalStyle { name, .. } if name == "box"
        ));

        assert_eq!(get("rounded corners").value, "2pt");
        assert_eq!(get("fill").value, "red!30!black");
        assert_eq!(get("fill").provenance, PropertyProvenance::InlineOption);

        // Explicit argument overrides /.default.
        let with_arg = cascade.resolve_properties("node", "[box=green!50!black]", 0, 1);
        let fill = with_arg.iter().find(|p| p.key == "fill").expect("fill");
        assert_eq!(fill.value, "green!50!black");
        assert!(matches!(
            &fill.provenance,
            PropertyProvenance::LocalStyle { name, .. } if name == "box"
        ));

        // Path element receives verified TikzDefault provenance.
        let path_props = cascade.resolve_properties("draw", "[draw=black]", 0, 1);
        let lw = path_props
            .iter()
            .find(|p| p.key == "line width")
            .expect("line width default");
        assert_eq!(lw.value, "0.4pt");
        assert_eq!(
            lw.provenance,
            PropertyProvenance::TikzDefault {
                value: "0.4pt".to_owned()
            }
        );
    }

    #[test]
    fn surgical_patch_preserves_comments_and_unrelated_keys() {
        let opts = "[draw=blue!40!black, % border\n fill=white, thick]";
        let updated = patch_pgf_key_in_bracket(opts, "draw", Some("red!80!black"));
        assert_eq!(updated, "[draw=red!80!black, % border\n fill=white, thick]");

        let inserted = patch_pgf_key_in_bracket(opts, "opacity", Some("0.5"));
        assert_eq!(
            inserted,
            "[draw=blue!40!black, % border\n fill=white, thick, opacity=0.5]"
        );

        let removed = patch_pgf_key_in_bracket("[draw=red, fill=white, thick]", "fill", None);
        assert_eq!(removed, "[draw=red, thick]");

        let removed_last = patch_pgf_key_in_bracket("[draw=red, thick]", "thick", None);
        assert_eq!(removed_last, "[draw=red]");

        let removed_only = patch_pgf_key_in_bracket("[thick]", "thick", None);
        assert_eq!(removed_only, "[]");
    }

    #[test]
    fn detects_pgflayers_and_scoped_clips() {
        let src = "\\documentclass{standalone}\n\
\\pgfdeclarelayer{background}\n\
\\pgfdeclarelayer{foreground}\n\
\\pgfsetlayers{background,main,foreground}\n\
\\begin{document}\n\
\\begin{tikzpicture}\n\
  \\clip (0,0) rectangle (5,5);\n\
  \\begin{pgfonlayer}{background}\n\
    \\fill[gray!10] (0,0) rectangle (5,5);\n\
  \\end{pgfonlayer}\n\
  \\begin{scope}\n\
    \\clip[draw] (1,1) circle (1cm);\n\
    \\draw (0,0) -- (3,3);\n\
  \\end{scope}\n\
\\end{tikzpicture}\n\
\\end{document}\n";

        let doc = parse_tikz_cst(src, 1).expect("parse ok");
        let info = detect_pgflayers_and_clips(&doc, src);
        assert_eq!(info.declared_layers, vec!["background", "foreground"]);
        assert_eq!(info.layer_order, vec!["background", "main", "foreground"]);
        assert_eq!(info.layer_blocks.len(), 1);
        assert_eq!(info.layer_blocks[0].layer_name, "background");

        assert_eq!(info.scoped_clips.len(), 2);
        assert!(!info.scoped_clips[0].has_scope);
        assert_eq!(info.scoped_clips[0].scope_depth, 0);
        assert!(info.scoped_clips[1].has_scope);
        assert_eq!(info.scoped_clips[1].scope_depth, 1);
        assert_eq!(
            info.scoped_clips[1]
                .options_span
                .as_ref()
                .and_then(|s| s.slice(src)),
            Some("[draw]")
        );
    }
}
