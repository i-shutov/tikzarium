//! Data model for the lossless, span-preserving Clean-TikZ CST.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;

/// Maximum input source size accepted by the CST parser (12 MiB, covering 100k-line stress tests).
pub const MAX_CST_SOURCE_BYTES: usize = 12 * 1024 * 1024;
/// Maximum allowed nesting depth for TeX groups, brackets, parentheses, and environments.
pub const MAX_GROUP_DEPTH: usize = 96;
/// Maximum number of CST nodes materialized for a single document.
pub const MAX_CST_NODES: usize = 16_384;

/// Exact UTF-8 byte span with 1-based physical line bounds.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ByteSpan {
    pub start: usize,
    pub end: usize,
    pub line_start: usize,
    pub line_end: usize,
}

impl ByteSpan {
    /// Borrow the exact slice covered by this span if it falls on UTF-8 char boundaries.
    #[must_use]
    pub fn slice<'a>(&self, source: &'a str) -> Option<&'a str> {
        source.get(self.start..self.end)
    }
}

/// Decidability classification for a parsed TikZ/TeX statement.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum DecidabilityClass {
    /// Decidable declarative TikZ construct.
    ClassA,
    /// Isolated opaque span (`OpaqueSpanNode`) preserved without rewriting.
    ClassB,
    /// Lexer-destabilizing or unsafe TeX control primitive (`RefusedControlNode`).
    ClassC,
}

/// Editability classification for a coordinate, dimension, or style value token.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum EditabilityMode {
    FreeLiteral,
    ParametricVar,
    RelationalOffset,
    DerivedZeroDof,
}

/// Recognized kinds of preamble declarations.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PreambleItemKind {
    DocumentClass,
    UsePackage,
    UseTikzLibrary,
    UsePgfplotsLibrary,
    TikzSet,
    PgfplotsSet,
    PgfDeclareLayer,
    PgfSetLayers,
    DefineColor,
    ColorLet,
    PgfMathSetMacro,
    PgfMathTruncateMacro,
    PgfMathDeclareFunction,
    MacroDef,
    OpaquePreamble,
}

/// Supported TikZ path command actions.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TikzPathAction {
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

/// Structured statement inside a `tikzpicture`, `scope`, or `pgfonlayer` block.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TikzStatementKind {
    ScopeBlock {
        options_span: Option<ByteSpan>,
        body: Vec<TikzStatement>,
    },
    LayerBlock {
        layer_name: String,
        body: Vec<TikzStatement>,
    },
    ForeachBlock {
        vars_span: ByteSpan,
        options_span: Option<ByteSpan>,
        list_span: ByteSpan,
        body_span: ByteSpan,
    },
    TikzMathBlock {
        body_span: ByteSpan,
    },
    AxisBlock {
        env_name: String,
        options_span: Option<ByteSpan>,
        body_span: ByteSpan,
    },
    PathStatement {
        action: TikzPathAction,
        options_span: Option<ByteSpan>,
        body_span: ByteSpan,
        legacy_n1_span: Option<ByteSpan>,
        is_multiline: bool,
        has_inline_node: bool,
    },
    NodeStatement {
        command: String,
        name: Option<String>,
        options_span: Option<ByteSpan>,
        at_span: Option<ByteSpan>,
        content_span: Option<ByteSpan>,
        legacy_n1_span: Option<ByteSpan>,
    },
    PackageStatement {
        package: String,
        command: String,
        span_kind: String,
        options_span: Option<ByteSpan>,
        body_span: ByteSpan,
    },
    OpaqueSpanNode {
        reason: String,
    },
    RefusedControlNode {
        token: String,
        reason: String,
    },
}

/// Single CST statement node with its exact source span and decidability class.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TikzStatement {
    pub id: usize,
    pub kind: TikzStatementKind,
    pub span: ByteSpan,
    pub decidability: DecidabilityClass,
    pub raw_command: String,
}

/// Top-level `\begin{tikzpicture}...\end{tikzpicture}` block.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TikzPictureBlock {
    pub id: usize,
    pub span: ByteSpan,
    pub options_span: Option<ByteSpan>,
    pub statements: Vec<TikzStatement>,
}

/// Parsed preamble declaration preserving its exact source byte spans.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreambleItem {
    pub id: usize,
    pub kind: PreambleItemKind,
    pub span: ByteSpan,
    pub options_span: Option<ByteSpan>,
    pub arg_span: Option<ByteSpan>,
    pub name: Option<String>,
}

/// Complete lossless CST snapshot for one source revision.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TikzCstDocument {
    pub revision: u64,
    pub source_sha256: String,
    pub byte_len: usize,
    pub line_ending: String,
    pub preamble: Vec<PreambleItem>,
    pub pictures: Vec<TikzPictureBlock>,
    pub opaque_count: usize,
    pub refused_count: usize,
    pub legacy_n1_count: usize,
}

/// Errors returned by the CST parser or patch validator.
#[derive(Clone, Debug, PartialEq, Eq, Error)]
pub enum CstError {
    #[error("Размер исходного файла ({bytes} байт) превышает предел ({max} байт)")]
    SourceTooLarge { bytes: usize, max: usize },
    #[error("Превышена максимальная глубина вложенности групп TeX ({depth} > {max})")]
    InvalidGroupDepth { depth: usize, max: usize },
    #[error("Некорректный диапазон правки [{start}..{end}): {reason}")]
    InvalidPatchSpan {
        start: usize,
        end: usize,
        reason: String,
    },
    #[error("Ревизия источника устарела: ожидался SHA-256 {expected}, фактически {actual}")]
    StaleRevision { expected: String, actual: String },
    #[error("Отклонена небезопасная команда TeX {token}: {reason}")]
    RefusedControl { token: String, reason: String },
    #[error("Исходный текст в диапазоне [{start}..{end}) не совпадает с ожидаемым")]
    ExpectedTextMismatch { start: usize, end: usize },
}

/// Compute lowercase hexadecimal SHA-256 digest of raw bytes.
pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(64);
    for &byte in digest.as_slice() {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

/// Detect dominant line ending style without modifying source bytes.
pub(crate) fn detect_line_ending(bytes: &[u8]) -> String {
    let mut has_crlf = false;
    let mut has_lf = false;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\n' {
            if i > 0 && bytes[i - 1] == b'\r' {
                has_crlf = true;
            } else {
                has_lf = true;
            }
        }
        if has_crlf && has_lf {
            return "mixed".to_owned();
        }
        i += 1;
    }
    if has_crlf {
        "crlf".to_owned()
    } else if has_lf {
        "lf".to_owned()
    } else {
        "none".to_owned()
    }
}
