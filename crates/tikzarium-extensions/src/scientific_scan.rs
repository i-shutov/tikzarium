//! Conservative, bounded lexical recognition of existing scientific TikZ sources.
//! No TeX macro expansion, PDF inversion, scene graph, or compiler invocation.
//! "Lexical" identifies only a byte span; it does not certify visual editability.
use crate::primitive_edit::SourceTarget;
use crate::primitives::SourcePatch;
use sha2::{Digest, Sha256};
use std::ops::Range;
use thiserror::Error;

/// This is a private additive descriptor overlay; existing catalog-v1 tools
/// and their documented defaults are not modified.
pub const SCIENTIFIC_PROPERTY_SCHEMA: &str = "scientific.source-v1";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScientificPropertyHelp {
    pub key: &'static str,
    pub value_type: &'static str,
    pub effect: &'static str,
    pub editor_limit: &'static str,
    pub example: &'static str,
    pub package: &'static str,
    pub verified_tex_default: &'static str,
    pub manual_section: &'static str,
}

/// Exact semantics are limited to user-supplied literal keys, not theoretical
/// PGFPlots defaults. In particular the adapter's bound is not a TeX default.
#[must_use]
pub fn scientific_property_help(key: &str) -> Option<ScientificPropertyHelp> {
    match key {
        "samples" => Some(ScientificPropertyHelp {
            key: "samples",
            value_type: "Целое число",
            effect: "Число точек дискретизации вычисляемого графика PGFPlots.",
            editor_limit: "Адаптер принимает только целое значение от 2 до 4096; это не ограничение самого TeX.",
            example: "samples=150",
            package: "pgfplots",
            verified_tex_default: "UNKNOWN",
            manual_section: "UNKNOWN — конкретная редакция руководства не проверена",
        }),
        "domain" => Some(ScientificPropertyHelp {
            key: "domain",
            value_type: "Пара числовых границ x_min:x_max",
            effect: "Диапазон аргумента для выборки функций PGFPlots.",
            editor_limit: "Адаптер принимает две конечные числовые границы, без макросов и вычислений Rust.",
            example: "domain=-3:3",
            package: "pgfplots",
            verified_tex_default: "UNKNOWN",
            manual_section: "UNKNOWN — конкретная редакция руководства не проверена",
        }),
        "xmin" | "xmax" | "ymin" | "ymax" => {
            let (name, effect, example) = match key {
                "xmin" => ("xmin", "Левая граница оси x.", "xmin=0"),
                "xmax" => ("xmax", "Правая граница оси x.", "xmax=1080"),
                "ymin" => ("ymin", "Нижняя граница оси y.", "ymin=0"),
                "ymax" => ("ymax", "Верхняя граница оси y.", "ymax=1.4"),
                _ => unreachable!("axis-bound whitelist"),
            };
            Some(ScientificPropertyHelp {
                key: name,
                value_type: "Конечное десятичное число",
                effect,
                editor_limit: "Только явные десятичные литералы в axis; макросы, inf и выражения сохраняются без изменений.",
                example,
                package: "pgfplots",
                verified_tex_default: "UNKNOWN",
                manual_section: "UNKNOWN — редакция руководства PGFPlots не проверена",
            })
        }
        "xtick distance" | "ytick distance" => {
            let (description, example) = if key == "xtick distance" {
                (
                    "Шаг автоматически расставляемых делений оси x.",
                    "xtick distance=1",
                )
            } else {
                (
                    "Шаг автоматически расставляемых делений оси y.",
                    "ytick distance=0.5",
                )
            };
            Some(ScientificPropertyHelp {
                key: if key == "xtick distance" {
                    "xtick distance"
                } else {
                    "ytick distance"
                },
                value_type: "Положительное конечное число",
                effect: description,
                editor_limit: "Только явный положительный литерал; отклоняются макросы и слишком плотные шаги.",
                example,
                package: "pgfplots",
                verified_tex_default: "UNKNOWN",
                manual_section: "PGFPlots 1.18.2 §4.15.1 (версия окружения ещё не подтверждена)",
            })
        }
        "width" | "height" => Some(ScientificPropertyHelp {
            key: if key == "width" { "width" } else { "height" },
            value_type: "Число с явной размерностью",
            effect: "Физический размер области графика, не масштабирование шрифтов подписей.",
            editor_limit: "Остаётся неизменной исходная единица; поддерживаются pt, cm, mm, in, em, ex и множители \\textwidth/\\linewidth.",
            example: "height=0.62\\textwidth",
            package: "pgfplots",
            verified_tex_default: "UNKNOWN",
            manual_section: "PGFPlots 1.18.2 §4.10 (версия окружения ещё не подтверждена)",
        }),
        "mark" => Some(ScientificPropertyHelp {
            key: "mark",
            value_type: "Метка точки из проверенного списка",
            effect: "Изменяет вид маркеров ряда или явного стиля всех рядов.",
            editor_limit: "Только none, *, +, x и простые метки с уже подключенной plotmarks; внешние произвольные макросы OPAQUE.",
            example: "mark=none",
            package: "pgfplots",
            verified_tex_default: "UNKNOWN",
            manual_section: "PGFPlots 1.18.2 §4.7.1 (версия окружения ещё не подтверждена)",
        }),
        "xtick" | "ytick" => Some(ScientificPropertyHelp {
            key: if key == "xtick" { "xtick" } else { "ytick" },
            value_type: "Буквальный список числовых координат",
            effect: "Задаёт явно выбранные координаты делений соответствующей оси.",
            editor_limit: "Только {0,1,2} и подобные списки до 64 чисел; \\empty, data, макросы и выражения OPAQUE.",
            example: "xtick={0,1,2}",
            package: "pgfplots",
            verified_tex_default: "UNKNOWN",
            manual_section: "PGFPlots 1.18.2 §4.15.1 (версия окружения ещё не подтверждена)",
        }),
        "xlabel" | "ylabel" => Some(ScientificPropertyHelp {
            key: if key == "xlabel" { "xlabel" } else { "ylabel" },
            value_type: "Литеральная подпись оси",
            effect: "Только обычный текст, уже заключённый в фигурные скобки.",
            editor_limit: "Не раскрывает TeX math, кириллические макросы, $...$, комментарии или вложенные группы; такие подписи остаются OPAQUE.",
            example: "xlabel={Время}",
            package: "pgfplots",
            verified_tex_default: "UNKNOWN",
            manual_section: "UNKNOWN — точное руководство для текста/шрифтов не сверено",
        }),
        "extension start length" | "extension end length" => {
            let (key, effect, example) = if key == "extension start length" {
                (
                    "extension start length",
                    "Задаёт длину выносной линии от начальной точки размера.",
                    "extension start length=-0.07",
                )
            } else {
                (
                    "extension end length",
                    "Задаёт длину выносной линии от конечной точки размера.",
                    "extension end length=-0.07",
                )
            };
            Some(ScientificPropertyHelp {
                key,
                value_type: "Знаковый десятичный множитель или длина",
                effect,
                editor_limit: "Локальный литерал до 50 по модулю. Сохраняется исходная единица (pt, mm, cm, in) или безразмерный множитель. Точки, подпись и другая выносная линия сохраняются.",
                example,
                package: "tikz-dimline",
                verified_tex_default: "UNKNOWN",
                manual_section: "tikz-dimline v1.0, Technical dimension lines using PGF/TikZ, §3 Options (CTAN)",
            })
        }
        "columns" => Some(ScientificPropertyHelp {
            key: "columns",
            value_type: "Перестановка существующего списка имён столбцов",
            effect: "Порядок вывода столбцов только выбранной команды \\pgfplotstabletypeset; данные и формулы создания столбцов не меняются.",
            editor_limit: "Только уже записанный columns={...}: 1–32 уникальных простых ASCII-имени; перестановка того же набора. Макросы, индексы и неоднозначные локальные ключи отклоняются. Неизвестные внешние команды/окружения блокируют правку. Глобальные стили сохраняются без вычисления их влияния; результат проверяется сборкой.",
            example: "columns={x,model,y}",
            package: "pgfplotstable",
            verified_tex_default: "UNKNOWN",
            manual_section: "PGFPlotstable §2.2 Selecting Columns and their Appearance Styles; /pgfplots/table/columns (CTAN pgfplotstable.pdf; версия установленного пакета не подтверждена)",
        }),
        _ => None,
    }
}

/// Kind-specific help keeps native TikZ sampling separate from PGFPlots.
#[must_use]
pub fn scientific_property_help_for_kind(
    kind: ScientificKind,
    key: &str,
) -> Option<ScientificPropertyHelp> {
    if kind == ScientificKind::NativePlot {
        return (key == "samples").then_some(ScientificPropertyHelp {
            key: "samples",
            value_type: "Целое число",
            effect: "Число точек дискретизации вычисляемого графика native TikZ plot.",
            editor_limit: "Только существующее samples=2…4096 в закрытой форме draw … plot[domain=…,samples=…] (\\x,{exp(-\\x*\\x)});. Формула, domain и стили не редактируются; полный AST TikZ не поддерживается.",
            example: "samples=80",
            package: "tikz (pgf)",
            verified_tex_default: "UNKNOWN",
            manual_section: "TikZ & PGF Manual, Plots of Functions, /tikz/samples: https://tikz.dev/tikz-plots#tikz/samples (версия установленного PGF не подтверждена; default UNKNOWN)",
        });
    }
    scientific_property_help(key)
}

pub const MAX_SCIENTIFIC_SOURCE_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_SCIENTIFIC_INSTANCES: usize = 2048;
const MAX_GROUP_DEPTH: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScientificKind {
    Axis,
    /// Explicit groupplot options, not a whole-axis visual adapter.
    GroupPlot,
    /// One explicit subplot option group within a recognized groupplot.
    NextGroupPlot,
    /// One table typesetting command, with only existing columns reorder.
    TableTypeset,
    AddPlot,
    /// Closed native `\draw ... plot[...] (\x,{exp(-\x*\x)});` owner.
    NativePlot,
    Draw,
    Path,
    Fill,
    Clip,
    Node,
    Coordinate,
    Pic,
    Dimline,
    ForeachOpaque,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecognitionConfidence {
    /// Exact lexical occurrence, NOT a guarantee that TeX macros can be edited.
    Lexical,
    /// A construct depends on a macro, loop, or grammar not proven editable.
    Opaque,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecognizedInstance {
    pub kind: ScientificKind,
    pub range: Range<usize>,
    /// Byte range excluding the outer [] of the literal option group.
    pub option_range: Option<Range<usize>>,
    /// Index of the parent axis/subplot (or groupplot for NextGroupPlot).
    pub parent_axis: Option<usize>,
    pub confidence: RecognitionConfidence,
    pub revision: u64,
    source_sha256: [u8; 32],
}

impl RecognizedInstance {
    #[must_use]
    pub fn source_target(&self) -> SourceTarget {
        SourceTarget::new(self.range.clone(), self.revision)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct SourceView<'a> {
    pub text: &'a str,
    pub revision: u64,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ScanRefusal {
    #[error("source exceeds the bounded scanner size")]
    SourceTooLarge,
    #[error("too many recognized TikZ constructs")]
    TooManyInstances,
    #[error("opaque or unreviewed TeX control/context in scientific source")]
    UnsupportedTeXControl,
    #[error("unbalanced or unsupported TikZ source grouping")]
    UnbalancedSource,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum EditRefusal {
    #[error("source revision or original bytes changed")]
    SourceConflict,
    #[error("unrecognized or unverifiable key/value")]
    Opaque,
    #[error("this key is outside the reviewed literal editor")]
    UnsupportedKey,
    #[error("the selected option occurs more than once")]
    AmbiguousKey,
    #[error("replacement is not a safe supported literal")]
    InvalidLiteral,
}

pub struct LiteralEditRequest<'a> {
    pub view: SourceView<'a>,
    pub instance: &'a RecognizedInstance,
    pub key: &'a str,
    pub expected_old: &'a str,
    pub replacement: &'a str,
}

struct Group {
    inside: Range<usize>,
    next: usize,
}

fn fingerprint(text: &str) -> [u8; 32] {
    Sha256::digest(text.as_bytes()).into()
}

fn whitespace_and_comments(text: &str, mut i: usize) -> usize {
    let bytes = text.as_bytes();
    while i < bytes.len() {
        if bytes[i].is_ascii_whitespace() {
            i += 1;
        } else if bytes[i] == b'%' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
        } else {
            break;
        }
    }
    i
}

fn command_at(text: &str, pos: usize) -> (&str, usize) {
    let b = text.as_bytes();
    let mut i = pos + 1;
    if i >= b.len() {
        return ("", b.len());
    }
    if !b[i].is_ascii_alphabetic() && b[i] != b'@' {
        return ("", (i + 1).min(b.len()));
    }
    let start = i;
    while i < b.len() && (b[i].is_ascii_alphabetic() || b[i] == b'@') {
        i += 1;
    }
    (&text[start..i], i)
}

/// Exact balanced braces/brackets; TeX escaped delimiters are ignored.
/// Other TeX catcodes are deliberately not interpreted.
fn group_at(text: &str, pos: usize) -> Option<Group> {
    let b = text.as_bytes();
    let outer = *b.get(pos)?;
    if outer != b'[' && outer != b'{' {
        return None;
    }
    let mut stack = vec![if outer == b'[' { b']' } else { b'}' }];
    let mut i = pos + 1;
    while i < b.len() {
        match b[i] {
            b'\\' => {
                i += if i + 1 < b.len() { 2 } else { 1 };
            }
            b'%' => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'{' | b'[' => {
                if stack.len() >= MAX_GROUP_DEPTH {
                    return None;
                }
                stack.push(if b[i] == b'{' { b'}' } else { b']' });
                i += 1;
            }
            b'}' | b']' => {
                if stack.pop()? != b[i] {
                    return None;
                }
                if stack.is_empty() {
                    return Some(Group {
                        inside: pos + 1..i,
                        next: i + 1,
                    });
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    None
}

fn environment_at(text: &str, from: usize) -> Option<(&str, usize)> {
    let p = whitespace_and_comments(text, from);
    let group = group_at(text, p)?;
    if text.as_bytes()[p] != b'{' {
        return None;
    }
    Some((text.get(group.inside)?.trim(), group.next))
}

fn trailing_options(text: &str, from: usize) -> Result<(Option<Range<usize>>, usize), ScanRefusal> {
    let p = whitespace_and_comments(text, from);
    if text.as_bytes().get(p) != Some(&b'[') {
        return Ok((None, from));
    }
    let group = group_at(text, p).ok_or(ScanRefusal::UnbalancedSource)?;
    Ok((Some(group.inside), group.next))
}

/// Only a braced argument or one literal control word. Its contents are
/// source-owned and skipped, never scanned for apparently active commands.
fn table_argument_end(text: &str, from: usize) -> Result<usize, ScanRefusal> {
    let p = whitespace_and_comments(text, from);
    match text.as_bytes().get(p) {
        Some(b'{') => group_at(text, p)
            .map(|group| group.next)
            .ok_or(ScanRefusal::UnbalancedSource),
        Some(b'\\') => {
            let (word, end) = command_at(text, p);
            if word.is_empty()
                || !text
                    .as_bytes()
                    .get(end)
                    .is_none_or(|byte| byte.is_ascii_whitespace() || matches!(byte, b'%' | b'\\'))
            {
                return Err(ScanRefusal::UnsupportedTeXControl);
            }
            Ok(end)
        }
        _ => Err(ScanRefusal::UnsupportedTeXControl),
    }
}

fn supported_option_suffix(text: &str, from: usize) -> bool {
    text.as_bytes()
        .get(from)
        .is_none_or(|byte| byte.is_ascii_whitespace() || matches!(byte, b'[' | b'{' | b'%' | b'\\'))
}

fn command_semicolon(text: &str, from: usize) -> Option<usize> {
    let b = text.as_bytes();
    let mut stack: Vec<u8> = Vec::new();
    let mut i = from;
    while i < b.len() {
        match b[i] {
            b'\\' => i += if i + 1 < b.len() { 2 } else { 1 },
            b'%' => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'{' | b'[' => {
                if stack.len() >= MAX_GROUP_DEPTH {
                    return None;
                }
                stack.push(if b[i] == b'{' { b'}' } else { b']' });
                i += 1;
            }
            b'}' | b']' => {
                if stack.pop()? != b[i] {
                    return None;
                }
                i += 1;
            }
            b';' if stack.is_empty() => return Some(i + 1),
            _ => i += 1,
        }
    }
    None
}

fn skip_macro_body(text: &str, from: usize, bodies: usize) -> Option<usize> {
    let b = text.as_bytes();
    let mut i = from;
    for _ in 0..bodies {
        let limit = (i + 4096).min(b.len());
        while i < limit && b[i] != b'{' {
            if b[i] == b'%' {
                while i < limit && b[i] != b'\n' {
                    i += 1;
                }
            } else if b[i] == b'\\' {
                i += if i + 1 < limit { 2 } else { 1 };
            } else {
                i += 1;
            }
        }
        if i >= limit {
            return None;
        }
        i = group_at(text, i)?.next;
    }
    Some(i)
}

/// A \newcommand may use either \foo or {\foo}, with optional [arity]
/// and [default] groups before its real definition body. Skip exactly that
/// body, never the next unrelated user command.
fn skip_newcommand_body(text: &str, from: usize) -> Option<usize> {
    let b = text.as_bytes();
    let mut i = whitespace_and_comments(text, from);
    if b.get(i) == Some(&b'*') {
        i += 1;
        i = whitespace_and_comments(text, i);
    }
    if b.get(i) == Some(&b'{') {
        i = group_at(text, i)?.next;
    } else if b.get(i) == Some(&b'\\') {
        i = command_at(text, i).1;
    } else {
        return None;
    }
    for _ in 0..2 {
        i = whitespace_and_comments(text, i);
        if b.get(i) == Some(&b'[') {
            i = group_at(text, i)?.next;
        }
    }
    i = whitespace_and_comments(text, i);
    if b.get(i) != Some(&b'{') {
        return None;
    }
    Some(group_at(text, i)?.next)
}

fn macro_definition_target(text: &str, from: usize) -> Option<&str> {
    let mut p = whitespace_and_comments(text, from);
    if text.as_bytes().get(p) == Some(&b'*') {
        p = whitespace_and_comments(text, p + 1);
    }
    if text.as_bytes().get(p) == Some(&b'{') {
        let group = group_at(text, p)?;
        p = whitespace_and_comments(text, group.inside.start);
    }
    if text.as_bytes().get(p) != Some(&b'\\') {
        return None;
    }
    Some(command_at(text, p).0)
}

fn redefines_scoped_command(target: Option<&str>) -> bool {
    matches!(
        target,
        Some("groupplot" | "endgroupplot" | "nextgroupplot" | "pgfplotstabletypeset")
    )
}

fn decimal_pair(value: &str) -> bool {
    value
        .split_once(',')
        .is_some_and(|(x, y)| finite_decimal_literal(x.trim()) && finite_decimal_literal(y.trim()))
}

fn shifted_dimline_point(argument: &str) -> bool {
    let Some(point) = argument.trim().strip_prefix("([shift={(") else {
        return false;
    };
    let Some((shift, name)) = point.split_once(")}]") else {
        return false;
    };
    let Some(name) = name.strip_suffix(')') else {
        return false;
    };
    name.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && name.bytes().all(|byte| byte.is_ascii_alphanumeric())
        && decimal_pair(shift)
}

fn reviewed_dimline_arguments(text: &str, after_options: usize, finish: usize) -> bool {
    let mut next = after_options;
    for argument in 0..3 {
        let start = whitespace_and_comments(text, next);
        if text.as_bytes().get(start) != Some(&b'{') {
            return false;
        }
        let Some(group) = group_at(text, start) else {
            return false;
        };
        let value = &text[group.inside];
        if argument < 2 && !shifted_dimline_point(value) {
            return false;
        }
        if argument == 2 && (value.is_empty() || value.contains(['\\', '^', '%', '#'])) {
            return false;
        }
        next = group.next;
    }
    whitespace_and_comments(text, next) == finish - 1
}

/// Direct commands in the reviewed dimline document context. Unrecognized
/// macros may consume later tokens even without braces, so they disable edits.
fn reviewed_dimline_invocation(word: &str) -> bool {
    matches!(
        word,
        "documentclass"
            | "usepackage"
            | "usetikzlibrary"
            | "usepgfplotslibrary"
            | "setdefaultlanguage"
            | "setotherlanguages"
            | "newfontfamily"
            | "tikzset"
            | "pgfplotsset"
            | "pgfdeclarelayer"
            | "pgfsetlayers"
            | "pgfmathdeclarefunction"
            | "begin"
            | "end"
            | "def"
            | "draw"
            | "path"
            | "fill"
            | "clip"
            | "node"
            | "coordinate"
            | "pic"
            | "dimline"
    )
}

fn reviewed_dimline_import(word: &str, names: &str, options: Option<&str>) -> bool {
    match word {
        "documentclass" => {
            matches!(names, "article" | "standalone")
                && (options.is_none()
                    || (names == "standalone" && options == Some("tikz,border=5pt")))
        }
        "usepackage" => {
            (options.is_none() || (names == "inputenc" && options == Some("utf8")))
                && names.split(',').all(|name| {
                    matches!(
                        name.trim(),
                        "inputenc"
                            | "fontspec"
                            | "polyglossia"
                            | "graphicx"
                            | "caption"
                            | "subcaption"
                            | "tikz"
                            | "pgfplots"
                            | "tikz-dimline"
                    )
                })
        }
        "usetikzlibrary" => {
            options.is_none()
                && names.split(',').all(|name| {
                    matches!(
                        name.trim(),
                        "positioning"
                            | "intersections"
                            | "patterns"
                            | "patterns.meta"
                            | "arrows.meta"
                            | "shapes.arrows"
                            | "calc"
                            | "quotes"
                            | "angles"
                            | "shapes.geometric"
                            | "babel"
                    )
                })
        }
        "usepgfplotslibrary" => options.is_none() && names == "fillbetween",
        _ => false,
    }
}

fn reviewed_dimline_settings(word: &str, setting: &str) -> bool {
    let reviewed = match word {
        "tikzset" => {
            r"add reference/.style={insert path={coordinate [pos=0,xshift=-0.5\pgflinewidth,yshift=-0.5\pgflinewidth] (#1 south west)
                coordinate [pos=1,xshift=0.5\pgflinewidth,yshift=0.5\pgflinewidth] (#1 north east)
                coordinate [pos=.5] (#1 center)
                (#1 south west |- #1 north east) coordinate (#1 north west)
                (#1 center |- #1 north east) coordinate (#1 north)
                (#1 center |- #1 south west) coordinate (#1 south)
                (#1 south west -| #1 north east) coordinate (#1 south east)
                (#1 center -| #1 south west) coordinate (#1 west)
                (#1 center -| #1 north east) coordinate (#1 east)
            }}"
        }
        "pgfplotsset" => "compat=1.17",
        _ => return false,
    };
    setting
        .split_ascii_whitespace()
        .eq(reviewed.split_ascii_whitespace())
}

/// These two local SV-035 macros describe a path and an arrow decoration. Do
/// not interpret their definitions or grant general macro expansion ownership.
fn reviewed_dimline_fixture_macro(name: &str, definition: &str) -> bool {
    let reviewed = match name {
        "myrect" => {
            r"\myrect{(-7,-2) coordinate (A) -- (7,0) coordinate (B) -- ++(0,2) coordinate (C) -- ++(-14,-2) -- cycle}"
        }
        "myarrow" => {
            r"\myarrow(#1){ \node [draw, single arrow, minimum height=80, minimum width=40, single arrow head extend=4, anchor=west, rotate=130] at (#1) {}; }"
        }
        _ => return false,
    };
    definition
        .split_ascii_whitespace()
        .eq(reviewed.split_ascii_whitespace())
}

fn reviewed_dimline_path_commands(text: &str, has_fixture_path: bool) -> bool {
    let mut i = 0;
    while i < text.len() {
        match text.as_bytes()[i] {
            b'%' => i = whitespace_and_comments(text, i),
            b'\\' => {
                let (word, end) = command_at(text, i);
                if word != "myrect" || !has_fixture_path {
                    return false;
                }
                i = end;
            }
            _ => i += 1,
        }
    }
    true
}

/// Closed lexical invocation vocabulary for the two new corpus scenarios.
/// An unknown command may consume even an unbraced following control token.
/// Its arity/expansion is not guessed. Bodies/options consumed by the existing
/// handlers below are not independently treated as top-level invocations.
fn reviewed_scoped_invocation(word: &str) -> bool {
    matches!(
        word,
        "documentclass"
            | "usepackage"
            | "usetikzlibrary"
            | "usepgfplotslibrary"
            | "begin"
            | "end"
            | "verb"
            | "lstinline"
            | "def"
            | "gdef"
            | "edef"
            | "xdef"
            | "newcommand"
            | "renewcommand"
            | "providecommand"
            | "DeclareRobustCommand"
            | "tikzset"
            | "pgfplotsset"
            | "pgfplotstableset"
            | "pgfkeys"
            | "pgfmathsetmacro"
            | "pgfmathdeclarefunction"
            | "foreach"
            | "pgfplotstableread"
            | "pgfplotstablecreatecol"
            | "pgfplotstabletypeset"
            | "nextgroupplot"
            | "addplot"
            | "draw"
            | "path"
            | "fill"
            | "clip"
            | "node"
            | "coordinate"
            | "pic"
            | "dimline"
    )
}

/// Closed CP09 grammar, intentionally not a general native TikZ AST. The
/// source expression is recognized, preserved and never evaluated in Rust.
fn native_plot_options(text: &str, after_draw: usize, finish: usize) -> Option<Range<usize>> {
    let (styles, after_styles) = trailing_options(text, after_draw).ok()?;
    if let Some(styles) = styles {
        let mut seen = Vec::new();
        for part in text.get(styles)?.split(',') {
            let style = part.trim();
            if !matches!(style, "blue!50!black" | "smooth" | "thick") || seen.contains(&style) {
                return None;
            }
            seen.push(style);
        }
    }
    let plot_start = whitespace_and_comments(text, after_styles);
    let rest = text.get(plot_start..finish)?;
    if !rest.starts_with("plot") {
        return None;
    }
    let open = whitespace_and_comments(text, plot_start + 4);
    if text.as_bytes().get(open) != Some(&b'[') {
        return None;
    }
    let options = group_at(text, open)?;
    let mut keys = Vec::new();
    for part in text.get(options.inside.clone())?.split(',') {
        let (key, value) = part.split_once('=')?;
        let (key, value) = (key.trim(), value.trim());
        if !matches!(key, "domain" | "samples")
            || keys.contains(&key)
            || !literal_is_safe(key, value)
        {
            return None;
        }
        if key == "domain" {
            let (a, b) = value.split_once(':')?;
            if a.parse::<f64>().ok()? >= b.parse::<f64>().ok()? {
                return None;
            }
        }
        keys.push(key);
    }
    if keys.len() != 2 {
        return None;
    }
    let expression: String = text
        .get(options.next..finish)?
        .chars()
        .filter(|ch| !ch.is_ascii_whitespace())
        .collect();
    (expression == r"(\x,{exp(-\x*\x)});").then_some(options.inside)
}

/// No arity is guessed for unknown macros. Reviewed declarations consume
/// exactly their own groups; path bodies own their labels, not later draws.
/// This vocabulary deliberately covers the untouched SV-040 preamble only.
fn native_plot_context_is_closed(text: &str) -> bool {
    fn argument(text: &str, from: usize) -> Option<Group> {
        let p = whitespace_and_comments(text, from);
        (text.as_bytes().get(p) == Some(&b'{')).then(|| group_at(text, p))?
    }
    fn only_controls(text: &str, allowed: &[&str]) -> bool {
        let mut i = 0;
        while i < text.len() {
            if text.as_bytes()[i] == b'%' {
                i = whitespace_and_comments(text, i);
            } else if text.as_bytes()[i] == b'\\' {
                let (word, end) = command_at(text, i);
                if !allowed.contains(&word) {
                    return false;
                }
                i = end;
            } else {
                i += 1;
            }
        }
        true
    }
    // TeX superscript escapes could synthesize controls before tokenization.
    if text.contains("^^") {
        return false;
    }
    let mut i = 0;
    let mut environments = Vec::new();
    while i < text.len() {
        i = whitespace_and_comments(text, i);
        if i == text.len() {
            break;
        }
        if text.as_bytes()[i] != b'\\' {
            return false;
        }
        let (word, next) = command_at(text, i);
        i = next;
        match word {
            "documentclass" | "usepackage" if environments.is_empty() => {
                let Ok((options, after)) = trailing_options(text, i) else {
                    return false;
                };
                let Some(group) = argument(text, after) else {
                    return false;
                };
                let value = text[group.inside.clone()].trim();
                let options = options.map(|range| text[range].trim());
                let known = if word == "documentclass" {
                    value == "standalone" && options == Some("tikz,border=5pt")
                } else {
                    matches!(
                        value,
                        "inputenc"
                            | "fontspec"
                            | "polyglossia"
                            | "graphicx"
                            | "caption"
                            | "subcaption"
                            | "tikz"
                            | "pgfplots"
                            | "tikz-dimline"
                    ) && (options.is_none() || (value == "inputenc" && options == Some("utf8")))
                };
                if !known || !only_controls(&text[next..group.next], &[]) {
                    return false;
                }
                i = group.next;
            }
            "usetikzlibrary" | "usepgfplotslibrary" | "setdefaultlanguage"
            | "setotherlanguages" | "pgfdeclarelayer" | "pgfsetlayers"
                if environments.is_empty() =>
            {
                let Some(group) = argument(text, i) else {
                    return false;
                };
                let value = text[group.inside.clone()].trim();
                let known = match word {
                    "usetikzlibrary" => matches!(
                        value,
                        "positioning"
                            | "intersections"
                            | "patterns"
                            | "patterns.meta"
                            | "arrows.meta"
                            | "shapes.arrows"
                            | "calc"
                            | "quotes,angles"
                            | "shapes.geometric"
                            | "babel"
                    ),
                    "usepgfplotslibrary" => value == "fillbetween",
                    "setdefaultlanguage" => value == "russian",
                    "setotherlanguages" => value == "english",
                    "pgfdeclarelayer" => matches!(value, "ft" | "bg"),
                    "pgfsetlayers" => value == "bg,main,ft",
                    _ => false,
                };
                if !known {
                    return false;
                }
                i = group.next;
            }
            "newfontfamily" if environments.is_empty() => {
                let name = whitespace_and_comments(text, i);
                if text.as_bytes().get(name) != Some(&b'\\') {
                    return false;
                }
                let (name, end) = command_at(text, name);
                if name != "cyrillicfont" {
                    return false;
                }
                let Ok((_, after)) = trailing_options(text, end) else {
                    return false;
                };
                let Some(group) = argument(text, after) else {
                    return false;
                };
                if !only_controls(&text[end..group.next], &[]) {
                    return false;
                }
                i = group.next;
            }
            "tikzset" if environments.is_empty() => {
                let Some(group) = argument(text, i) else {
                    return false;
                };
                let value = text[group.inside.clone()].trim();
                let Some(body) = value.strip_prefix("add reference/.style=") else {
                    return false;
                };
                let Some(style) = group_at(body, 0) else {
                    return false;
                };
                if style.next != body.len() || !only_controls(body, &["pgflinewidth"]) {
                    return false;
                }
                i = group.next;
            }
            "pgfplotsset" if environments.is_empty() => {
                let Some(group) = argument(text, i) else {
                    return false;
                };
                if text[group.inside.clone()].trim() != "compat=1.17" {
                    return false;
                }
                i = group.next;
            }
            "pgfmathdeclarefunction" if environments.is_empty() => {
                let Some(name) = argument(text, i) else {
                    return false;
                };
                let Some(arity) = argument(text, name.next) else {
                    return false;
                };
                let Some(body) = argument(text, arity.next) else {
                    return false;
                };
                if &text[name.inside] != "gauss"
                    || &text[arity.inside] != "3"
                    || !only_controls(&text[body.inside.clone()], &["pgfmathparse"])
                {
                    return false;
                }
                // A numeric expression argument cannot contain executable TeX.
                let body_text = text[body.inside.clone()].trim();
                let Some(expression) = body_text.strip_prefix(r"\pgfmathparse") else {
                    return false;
                };
                let Some(expression_group) = group_at(expression, 0) else {
                    return false;
                };
                if expression_group.next != expression.len()
                    || !expression[expression_group.inside]
                        .bytes()
                        .all(|ch| ch.is_ascii_alphanumeric() || b"#_+-*/^()., ".contains(&ch))
                {
                    return false;
                }
                i = body.next;
            }
            "begin" | "end" => {
                let Some((env, end)) = environment_at(text, i) else {
                    return false;
                };
                if !matches!(env, "document" | "tikzpicture") {
                    return false;
                }
                if word == "begin" {
                    if (env == "document" && !environments.is_empty())
                        || (env == "tikzpicture" && environments.contains(&"tikzpicture"))
                    {
                        return false;
                    }
                    environments.push(env);
                    let Ok((options, after)) = trailing_options(text, end) else {
                        return false;
                    };
                    if let Some(options) = options
                        && (env != "tikzpicture" || text[options].trim() != "scale=2")
                    {
                        return false;
                    }
                    i = after.max(end);
                } else {
                    if environments.pop() != Some(env) {
                        return false;
                    }
                    i = end;
                }
            }
            "draw" if environments.last() == Some(&"tikzpicture") => {
                let Some(finish) = command_semicolon(text, i) else {
                    return false;
                };
                // Only a validated native expression establishes the meaning
                // of \x. A neighboring path cannot borrow that capability.
                let allowed: &[&str] = if native_plot_options(text, i, finish).is_some() {
                    &["x"]
                } else {
                    &[]
                };
                if !only_controls(&text[i..finish], allowed) {
                    return false;
                }
                i = finish;
            }
            _ => return false,
        }
    }
    environments.is_empty()
}

fn add(
    out: &mut Vec<RecognizedInstance>,
    instance: RecognizedInstance,
) -> Result<usize, ScanRefusal> {
    if out.len() >= MAX_SCIENTIFIC_INSTANCES {
        return Err(ScanRefusal::TooManyInstances);
    }
    let index = out.len();
    out.push(instance);
    Ok(index)
}

fn is_pgfplots_axis_env(env: &str) -> bool {
    matches!(
        env,
        "axis" | "semilogxaxis" | "semilogyaxis" | "loglogaxis" | "polaraxis"
    )
}

/// Recognizes literal TikZ picture commands and an explicit table typesetting
/// command outside a picture for the bounded existing-corpus columns reorder.
/// New groupplot/table descriptors require the closed invocation vocabulary;
/// unknown top-level commands/contexts remain source-only. Bodies of
/// \def/\foreach are skipped, without macro expansion or execution claims.
pub fn scan_scientific_source(
    view: SourceView<'_>,
) -> Result<Vec<RecognizedInstance>, ScanRefusal> {
    let text = view.text;
    if text.len() > MAX_SCIENTIFIC_SOURCE_BYTES {
        return Err(ScanRefusal::SourceTooLarge);
    }
    let b = text.as_bytes();
    let sha = fingerprint(text);
    let mut out = Vec::new();
    let mut i = 0;
    let mut picture_depth = 0usize;
    let mut axis_stack: Vec<(usize, &str)> = Vec::new();
    // Unconsumed arguments of unknown commands do not establish ownership
    // for the new scoped adapters. Existing axis scanning keeps its contract.
    let mut unowned_groups: Vec<u8> = Vec::new();
    let mut scoped_control_is_opaque = false;
    let mut scoped_grouping_is_opaque = false;
    let mut dimline_context_is_opaque = text.contains("^^") || text.contains("/dimline");
    let mut has_dimline_package = false;
    let mut dimline_document_open = false;
    let mut dimline_document_ended = false;
    let mut has_dimline_fixture_path = false;
    let mut has_dimline_fixture_arrow = false;
    let mut dimline_font_operand = None;
    let mut preceding_statement_end = None;
    // Group options and each explicit nextgroupplot retain separate owners.
    // Nested groupplots/axis environments are outside this bounded grammar.
    let mut groupplot: Option<(usize, Option<usize>)> = None;
    while i < b.len() {
        if b[i] == b'%' {
            while i < b.len() && b[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b[i] != b'\\' {
            match b[i] {
                b'{' | b'[' => {
                    if unowned_groups.len() >= MAX_GROUP_DEPTH {
                        return Err(ScanRefusal::UnbalancedSource);
                    }
                    unowned_groups.push(if b[i] == b'{' { b'}' } else { b']' });
                }
                b'}' | b']' => {
                    if unowned_groups.last() == Some(&b[i]) {
                        unowned_groups.pop();
                    } else {
                        scoped_grouping_is_opaque = true;
                    }
                }
                _ => {}
            }
            i += 1;
            continue;
        }
        let start = i;
        let (word, next) = command_at(text, i);
        i = next;
        if unowned_groups.is_empty() && !reviewed_scoped_invocation(word) {
            scoped_control_is_opaque = true;
        }
        let is_reviewed_font_operand =
            dimline_font_operand.take() == Some(start) && word == "cyrillicfont";
        let is_reviewed_arrow_call = word == "myarrow"
            && has_dimline_fixture_arrow
            && paren_group_at(text, whitespace_and_comments(text, next))
                .is_some_and(|group| decimal_pair(&text[group.inside]));
        if unowned_groups.is_empty()
            && !reviewed_dimline_invocation(word)
            && !is_reviewed_font_operand
            && !is_reviewed_arrow_call
        {
            dimline_context_is_opaque = true;
        }
        if word == "newfontfamily" {
            let operand = whitespace_and_comments(text, next);
            if picture_depth == 0
                && text.as_bytes().get(operand) == Some(&b'\\')
                && command_at(text, operand).0 == "cyrillicfont"
            {
                dimline_font_operand = Some(operand);
            } else {
                dimline_context_is_opaque = true;
            }
        }
        // These token controls/conditionals can make a literal occurrence a
        // definition operand or inactive token. No expansion/interpreter is
        // attempted. Only the newly scoped descriptors lose editability;
        // approved Axis/AddPlot recognition retains its existing contract.
        if matches!(
            word,
            "let" | "futurelet" | "noexpand" | "expandafter" | "unless" | "else" | "or" | "fi"
        ) || word.starts_with("if")
        {
            scoped_control_is_opaque = true;
            dimline_context_is_opaque = true;
        }
        if matches!(word, "input" | "include" | "aftergroup" | "afterassignment") {
            dimline_context_is_opaque = true;
        }
        if matches!(
            word,
            "documentclass" | "usepackage" | "usetikzlibrary" | "usepgfplotslibrary"
        ) {
            let reviewed = if picture_depth == 0
                && unowned_groups.is_empty()
                && let Ok((options, after_options)) = trailing_options(text, next)
                && let Some((names, _)) = environment_at(text, after_options)
            {
                has_dimline_package |= word == "usepackage"
                    && names.split(',').any(|name| name.trim() == "tikz-dimline");
                reviewed_dimline_import(word, names, options.map(|range| text[range].trim()))
            } else {
                false
            };
            dimline_context_is_opaque |= !reviewed;
        }
        // Scope and catcode safety apply to the preamble too. Otherwise a
        // macro definition containing a literal tikzpicture could fabricate
        // an editable picture even though it was never executed.
        if matches!(
            word,
            "catcode" | "csname" | "newenvironment" | "renewenvironment" | "string" | "detokenize"
        ) {
            // These controls can turn apparent picture/axis commands into
            // definition bodies or printed text. Until their source-editing
            // grammar is supported, never grant ownership of those spans.
            return Err(ScanRefusal::UnsupportedTeXControl);
        }
        if word == "verb" || word == "lstinline" {
            let delimiter = *b.get(i).ok_or(ScanRefusal::UnbalancedSource)?;
            i += 1;
            while i < b.len() && b[i] != delimiter {
                i += 1;
            }
            if i >= b.len() {
                return Err(ScanRefusal::UnbalancedSource);
            }
            i += 1;
            continue;
        }
        if matches!(word, "def" | "gdef" | "edef" | "xdef") {
            let target = macro_definition_target(text, next);
            scoped_control_is_opaque |= redefines_scoped_command(target);
            let finish = skip_macro_body(text, next, 1).ok_or(ScanRefusal::UnbalancedSource)?;
            match target {
                Some("myrect") => {
                    has_dimline_fixture_path =
                        reviewed_dimline_fixture_macro("myrect", &text[next..finish]);
                    dimline_context_is_opaque |= !has_dimline_fixture_path;
                }
                Some("myarrow") => {
                    has_dimline_fixture_arrow =
                        reviewed_dimline_fixture_macro("myarrow", &text[next..finish]);
                    dimline_context_is_opaque |= !has_dimline_fixture_arrow;
                }
                Some(name) => dimline_context_is_opaque |= reviewed_dimline_invocation(name),
                None => dimline_context_is_opaque = true,
            }
            i = finish;
            continue;
        }
        if matches!(
            word,
            "newcommand" | "renewcommand" | "providecommand" | "DeclareRobustCommand"
        ) {
            let target = macro_definition_target(text, next);
            scoped_control_is_opaque |= redefines_scoped_command(target);
            dimline_context_is_opaque |= target == Some("dimline");
            i = skip_newcommand_body(text, next).ok_or(ScanRefusal::UnbalancedSource)?;
            continue;
        }
        if matches!(
            word,
            "tikzset" | "pgfplotsset" | "pgfplotstableset" | "pgfkeys" | "pgfmathsetmacro"
        ) {
            if !dimline_context_is_opaque {
                dimline_context_is_opaque = picture_depth != 0
                    || !environment_at(text, next)
                        .is_some_and(|(setting, _)| reviewed_dimline_settings(word, setting));
            }
            i = skip_macro_body(text, next, 1).ok_or(ScanRefusal::UnbalancedSource)?;
            continue;
        }
        if word == "pgfmathdeclarefunction" {
            i = skip_macro_body(text, next, 3).ok_or(ScanRefusal::UnbalancedSource)?;
            continue;
        }
        if word == "foreach" && picture_depth == 0 {
            i = skip_macro_body(text, next, 2).ok_or(ScanRefusal::UnbalancedSource)?;
            continue;
        }
        if matches!(word, "pgfplotstableread" | "pgfplotstablecreatecol") {
            if !supported_option_suffix(text, next) {
                return Err(ScanRefusal::UnsupportedTeXControl);
            }
            let (_, after_options) = trailing_options(text, next)?;
            let after_argument = table_argument_end(text, after_options)?;
            i = table_argument_end(text, after_argument)?;
            continue;
        }
        if word == "pgfplotstabletypeset" {
            if !unowned_groups.is_empty() {
                i = trailing_options(text, next)?.1;
                continue;
            }
            if !supported_option_suffix(text, next) {
                return Err(ScanRefusal::UnsupportedTeXControl);
            }
            let (options, after_options) = trailing_options(text, next)?;
            let finish = table_argument_end(text, after_options)?;
            add(
                &mut out,
                RecognizedInstance {
                    kind: ScientificKind::TableTypeset,
                    range: start..finish,
                    option_range: options,
                    parent_axis: None,
                    confidence: RecognitionConfidence::Lexical,
                    revision: view.revision,
                    source_sha256: sha,
                },
            )?;
            i = finish;
            continue;
        }
        if (word == "begin" || word == "end")
            && let Some((env, end)) = environment_at(text, next)
        {
            if env == "document" {
                dimline_document_ended |= word == "end";
                dimline_document_open = !dimline_document_ended;
            }
            if !matches!(env, "document" | "tikzpicture" | "scope") {
                dimline_context_is_opaque = true;
            }
            if word == "begin" && matches!(env, "tikzpicture" | "scope") {
                dimline_context_is_opaque |= match trailing_options(text, end) {
                    Ok((None, _)) => false,
                    Ok((Some(range), _)) if env == "tikzpicture" => !text[range]
                        .trim()
                        .strip_prefix("scale=")
                        .is_some_and(finite_decimal_literal),
                    _ => true,
                };
            }
            if unowned_groups.is_empty()
                && !matches!(
                    env,
                    "document"
                        | "tikzpicture"
                        | "axis"
                        | "semilogxaxis"
                        | "semilogyaxis"
                        | "loglogaxis"
                        | "polaraxis"
                        | "groupplot"
                        | "verbatim"
                        | "lstlisting"
                        | "minted"
                )
            {
                scoped_control_is_opaque = true;
            }
            match (word, env) {
                ("begin", "tikzpicture") => {
                    if groupplot.is_some() {
                        return Err(ScanRefusal::UnbalancedSource);
                    }
                    picture_depth += 1;
                    preceding_statement_end = if picture_depth == 1 && unowned_groups.is_empty() {
                        trailing_options(text, end).ok().map(|(_, after)| after)
                    } else {
                        None
                    };
                    i = end;
                    continue;
                }
                ("end", "tikzpicture") => {
                    if groupplot.is_some() {
                        return Err(ScanRefusal::UnbalancedSource);
                    }
                    picture_depth = picture_depth.saturating_sub(1);
                    preceding_statement_end = None;
                    axis_stack.clear();
                    i = end;
                    continue;
                }
                ("end", env) if picture_depth > 0 && is_pgfplots_axis_env(env) => {
                    if groupplot.is_some() {
                        return Err(ScanRefusal::UnbalancedSource);
                    }
                    match axis_stack.pop() {
                        Some((_, open_env)) if open_env == env => {}
                        _ => return Err(ScanRefusal::UnbalancedSource),
                    }
                    i = end;
                    continue;
                }
                ("begin", env) if picture_depth > 0 && is_pgfplots_axis_env(env) => {
                    if groupplot.is_some() {
                        return Err(ScanRefusal::UnbalancedSource);
                    }
                    let (options, finish) = trailing_options(text, end)?;
                    let index = add(
                        &mut out,
                        RecognizedInstance {
                            kind: ScientificKind::Axis,
                            range: start..finish,
                            option_range: options,
                            parent_axis: axis_stack.last().map(|(idx, _)| *idx),
                            confidence: RecognitionConfidence::Lexical,
                            revision: view.revision,
                            source_sha256: sha,
                        },
                    )?;
                    axis_stack.push((index, env));
                    i = finish;
                    continue;
                }
                ("begin", "groupplot") if picture_depth > 0 && unowned_groups.is_empty() => {
                    if groupplot.is_some() || !axis_stack.is_empty() || picture_depth != 1 {
                        return Err(ScanRefusal::UnbalancedSource);
                    }
                    if !supported_option_suffix(text, end) {
                        return Err(ScanRefusal::UnsupportedTeXControl);
                    }
                    let (options, finish) = trailing_options(text, end)?;
                    let index = add(
                        &mut out,
                        RecognizedInstance {
                            kind: ScientificKind::GroupPlot,
                            range: start..finish,
                            option_range: options,
                            parent_axis: None,
                            confidence: RecognitionConfidence::Lexical,
                            revision: view.revision,
                            source_sha256: sha,
                        },
                    )?;
                    groupplot = Some((index, None));
                    i = finish;
                    continue;
                }
                ("end", "groupplot") if picture_depth > 0 && unowned_groups.is_empty() => {
                    if groupplot.take().is_none() {
                        return Err(ScanRefusal::UnbalancedSource);
                    }
                    i = end;
                    continue;
                }
                ("begin", "verbatim" | "verbatim*" | "lstlisting" | "minted") => {
                    let closing = format!("\\end{{{env}}}");
                    let rest = text.get(end..).ok_or(ScanRefusal::UnbalancedSource)?;
                    let delta = rest.find(&closing).ok_or(ScanRefusal::UnbalancedSource)?;
                    i = end + delta + closing.len();
                    continue;
                }
                _ => {}
            }
        }
        if picture_depth == 0 {
            continue;
        }
        if word == "nextgroupplot" {
            if !unowned_groups.is_empty() {
                i = trailing_options(text, next)?.1;
                continue;
            }
            let Some((group, _)) = groupplot else {
                return Err(ScanRefusal::UnbalancedSource);
            };
            if !supported_option_suffix(text, next) {
                return Err(ScanRefusal::UnsupportedTeXControl);
            }
            let (options, finish) = trailing_options(text, next)?;
            let index = add(
                &mut out,
                RecognizedInstance {
                    kind: ScientificKind::NextGroupPlot,
                    range: start..finish,
                    option_range: options,
                    parent_axis: Some(group),
                    confidence: RecognitionConfidence::Lexical,
                    revision: view.revision,
                    source_sha256: sha,
                },
            )?;
            groupplot = Some((group, Some(index)));
            i = finish;
            continue;
        }
        let parent_axis = axis_stack.last().map(|(idx, _)| *idx).or_else(|| {
            unowned_groups
                .is_empty()
                .then(|| groupplot.and_then(|(_, current)| current))
                .flatten()
        });
        if word == "addplot" && groupplot.is_some() && parent_axis.is_none() {
            return Err(ScanRefusal::UnbalancedSource);
        }
        if word == "foreach" {
            let finish = skip_macro_body(text, next, 2).ok_or(ScanRefusal::UnbalancedSource)?;
            add(
                &mut out,
                RecognizedInstance {
                    kind: ScientificKind::ForeachOpaque,
                    range: start..finish,
                    option_range: None,
                    parent_axis,
                    confidence: RecognitionConfidence::Opaque,
                    revision: view.revision,
                    source_sha256: sha,
                },
            )?;
            i = finish;
            continue;
        }
        let kind = match word {
            "addplot" if parent_axis.is_some() => ScientificKind::AddPlot,
            "draw" => ScientificKind::Draw,
            "path" => ScientificKind::Path,
            "fill" => ScientificKind::Fill,
            "clip" => ScientificKind::Clip,
            "node" => ScientificKind::Node,
            "coordinate" => ScientificKind::Coordinate,
            "pic" => ScientificKind::Pic,
            "dimline" => ScientificKind::Dimline,
            _ => continue,
        };
        let mut after = next;
        // TeX control words contain letters only: `command_at` leaves the
        // PGFPlots 3D suffix in `\addplot3` before its optional `+` and `[]`.
        // Reuse the same plot-owned literal keys; never consume a numeric
        // prefix of an unreviewed spelling such as `\addplot30`/`\addplot3x`.
        if kind == ScientificKind::AddPlot && b.get(after) == Some(&b'3') {
            after += 1;
            let suffix_end = after + usize::from(b.get(after) == Some(&b'+'));
            if !b.get(suffix_end).is_some_and(|byte| {
                byte.is_ascii_whitespace() || matches!(byte, b'[' | b'{' | b'(' | b'%')
            }) {
                // The rejected command still owns its balanced options/body.
                // Do not expose nested draw/axis/plot tokens as active source.
                i = command_semicolon(text, next).ok_or(ScanRefusal::UnbalancedSource)?;
                continue;
            }
        }
        if kind == ScientificKind::AddPlot && b.get(after) == Some(&b'+') {
            after += 1;
        }
        let (options, after_options) = trailing_options(text, after)?;
        let finish = command_semicolon(text, after).ok_or(ScanRefusal::UnbalancedSource)?;
        if kind != ScientificKind::Dimline
            && !dimline_context_is_opaque
            && has_dimline_package
            && !reviewed_dimline_path_commands(&text[after..finish], has_dimline_fixture_path)
        {
            dimline_context_is_opaque = true;
        }
        let direct_picture_statement =
            picture_depth == 1 && parent_axis.is_none() && unowned_groups.is_empty();
        let confidence = if kind == ScientificKind::Dimline
            && !(direct_picture_statement
                && dimline_document_open
                && has_dimline_package
                && options.is_some()
                && preceding_statement_end
                    .is_some_and(|end| whitespace_and_comments(text, end) == start)
                && reviewed_dimline_arguments(text, after_options, finish))
        {
            RecognitionConfidence::Opaque
        } else {
            RecognitionConfidence::Lexical
        };
        let native_options = (kind == ScientificKind::Draw
            && picture_depth == 1
            && parent_axis.is_none()
            && unowned_groups.is_empty())
        .then(|| native_plot_options(text, after, finish))
        .flatten();
        let (kind, options) = native_options.map_or((kind, options), |options| {
            (ScientificKind::NativePlot, Some(options))
        });
        add(
            &mut out,
            RecognizedInstance {
                kind,
                range: start..finish,
                option_range: options,
                parent_axis,
                confidence,
                revision: view.revision,
                source_sha256: sha,
            },
        )?;
        preceding_statement_end = direct_picture_statement.then_some(finish);
        i = finish;
    }
    let has_scoped_descriptor = out.iter().any(|item| {
        matches!(
            item.kind,
            ScientificKind::GroupPlot
                | ScientificKind::NextGroupPlot
                | ScientificKind::TableTypeset
        )
    });
    if scoped_control_is_opaque && has_scoped_descriptor {
        return Err(ScanRefusal::UnsupportedTeXControl);
    }
    if picture_depth != 0
        || !axis_stack.is_empty()
        || groupplot.is_some()
        || (has_scoped_descriptor && (!unowned_groups.is_empty() || scoped_grouping_is_opaque))
    {
        return Err(ScanRefusal::UnbalancedSource);
    }
    if out
        .iter()
        .any(|item| item.kind == ScientificKind::NativePlot)
        && !native_plot_context_is_closed(text)
    {
        return Err(ScanRefusal::UnsupportedTeXControl);
    }
    if dimline_context_is_opaque || scoped_grouping_is_opaque {
        for item in &mut out {
            if item.kind == ScientificKind::Dimline {
                item.confidence = RecognitionConfidence::Opaque;
            }
        }
    }
    Ok(out)
}

fn trimmed(text: &str, mut range: Range<usize>) -> Range<usize> {
    while range.start < range.end && text.as_bytes()[range.start].is_ascii_whitespace() {
        range.start += 1;
    }
    while range.end > range.start && text.as_bytes()[range.end - 1].is_ascii_whitespace() {
        range.end -= 1;
    }
    range
}

fn components(text: &str, content: Range<usize>) -> Result<Vec<Range<usize>>, EditRefusal> {
    let b = text.as_bytes();
    let mut parts = Vec::new();
    let mut start = content.start;
    let mut i = start;
    while i < content.end {
        match b[i] {
            b'\\' => i += if i + 1 < content.end { 2 } else { 1 },
            b'%' => {
                while i < content.end && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'{' | b'[' => {
                i = group_at(text, i).ok_or(EditRefusal::Opaque)?.next;
                if i > content.end {
                    return Err(EditRefusal::Opaque);
                }
            }
            b',' => {
                parts.push(trimmed(text, start..i));
                start = i + 1;
                i += 1;
            }
            b'}' | b']' => return Err(EditRefusal::Opaque),
            _ => i += 1,
        }
    }
    parts.push(trimmed(text, start..content.end));
    Ok(parts)
}

/// Ignore only trivia surrounding one option token. Interior comments remain
/// in the range: joining their separated bytes could invent literal ownership.
fn option_token_range(text: &str, range: Range<usize>) -> Result<Range<usize>, EditRefusal> {
    let b = text.as_bytes();
    let start = whitespace_and_comments(text, range.start).min(range.end);
    let mut i = start;
    let mut end = start;
    while i < range.end {
        match b[i] {
            byte if byte.is_ascii_whitespace() => i += 1,
            b'%' => {
                while i < range.end && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'\\' => {
                i += if i + 1 < range.end { 2 } else { 1 };
                end = i;
            }
            b'{' | b'[' => {
                i = group_at(text, i).ok_or(EditRefusal::Opaque)?.next;
                if i > range.end {
                    return Err(EditRefusal::Opaque);
                }
                end = i;
            }
            _ => {
                i += 1;
                end = i;
            }
        }
    }
    Ok(start..end)
}

fn locate_key(
    text: &str,
    content: Range<usize>,
    owner: ScientificKind,
    wanted: &str,
    depth: usize,
    hits: &mut Vec<Range<usize>>,
) -> Result<(), EditRefusal> {
    if depth > 8 {
        return Err(EditRefusal::Opaque);
    }
    for segment in components(text, content)? {
        let b = text.as_bytes();
        let mut p = segment.start;
        let mut equals = None;
        while p < segment.end {
            match b[p] {
                b'\\' => p += if p + 1 < segment.end { 2 } else { 1 },
                b'%' => {
                    while p < segment.end && b[p] != b'\n' {
                        p += 1;
                    }
                }
                b'{' | b'[' => {
                    p = group_at(text, p).ok_or(EditRefusal::Opaque)?.next;
                }
                b'=' => {
                    equals = Some(p);
                    break;
                }
                _ => p += 1,
            }
        }
        let key = option_token_range(text, segment.start..equals.unwrap_or(segment.end))?;
        let actual_key = text.get(key).ok_or(EditRefusal::Opaque)?;
        // TeX removes comments before pgfkeys sees the key. A comment inside
        // a token can therefore hide an effective duplicate of `wanted`.
        // Refuse rather than ignoring the entry and editing another value.
        if actual_key.contains('%') {
            return Err(EditRefusal::Opaque);
        }
        // A pgfkeys path switch changes the owner of following bare keys.
        // Refuse this list, including naked controls without '=', rather than
        // assuming a later key or namespace reset belongs to this axis/plot.
        if actual_key == ".cd" || actual_key.ends_with("/.cd") {
            return Err(EditRefusal::Opaque);
        }
        if owner == ScientificKind::TableTypeset {
            // Do not confuse qualified aliases/handlers with the one direct
            // columns value, or permit a namespace control to change it.
            if actual_key.contains('\\')
                || actual_key.starts_with('/')
                || actual_key.starts_with('.')
                || actual_key.ends_with("/.search also")
                || (depth > 0 && actual_key == "columns")
                || (actual_key.starts_with("columns/") && !table_column_style_key(actual_key))
            {
                return Err(EditRefusal::Opaque);
            }
        }
        // A custom extension path replaces the segment drawn from the length.
        // Stay within the two direct options and refuse aliases or style keys.
        if owner == ScientificKind::Dimline
            && (!actual_key.is_empty() || equals.is_some())
            && (!is_dimline_length_key(actual_key) || equals.is_none())
        {
            return Err(EditRefusal::Opaque);
        }
        let Some(eq) = equals else {
            continue;
        };
        let value = option_token_range(text, eq + 1..segment.end)?;
        if actual_key == wanted {
            hits.push(value);
            continue;
        }
        if owner == ScientificKind::TableTypeset
            && (actual_key.ends_with("/.style") || actual_key.ends_with("/.append style"))
            && text.as_bytes().get(value.start) == Some(&b'{')
        {
            let nested = group_at(text, value.start).ok_or(EditRefusal::Opaque)?;
            if nested.next != value.end {
                return Err(EditRefusal::Opaque);
            }
            locate_key(text, nested.inside, owner, wanted, depth + 1, hits)?;
        }
        // Only these axis-owned plot styles have the reviewed plot-property
        // meaning. A legend/node/custom style can contain the same key with
        // a different owner; descending into it would silently edit another
        // object. Do not recurse further into styles nested inside a plot.
        if matches!(
            owner,
            ScientificKind::Axis | ScientificKind::GroupPlot | ScientificKind::NextGroupPlot
        ) && depth == 0
            && matches!(wanted, "samples" | "domain" | "mark")
            && matches!(
                actual_key,
                "every axis plot/.style"
                    | "every axis plot/.append style"
                    | "every axis plot post/.style"
                    | "every axis plot post/.append style"
            )
            && text.as_bytes().get(value.start) == Some(&b'{')
        {
            let nested = group_at(text, value.start).ok_or(EditRefusal::Opaque)?;
            if nested.next == value.end {
                locate_key(text, nested.inside, owner, wanted, depth + 1, hits)?;
            }
        }
    }
    Ok(())
}

fn finite_decimal_literal(value: &str) -> bool {
    // Reject macro syntax, comma decimal, arbitrary math and huge numbers.
    !value.is_empty()
        && value.len() <= 32
        && value
            .bytes()
            .all(|ch| ch.is_ascii_digit() || matches!(ch, b'.' | b'-' | b'+'))
        && value.parse::<f64>().is_ok_and(f64::is_finite)
}

fn positive_scalar(value: &str, max: f64) -> bool {
    finite_decimal_literal(value)
        && value
            .parse::<f64>()
            .is_ok_and(|number| number > 0.0 && number <= max)
}

fn dimension_parts(value: &str) -> Option<(&str, &'static str)> {
    // This is NOT a TeX dimension parser. Unknown units are OPAQUE.
    for suffix in [
        r"\textwidth",
        r"\linewidth",
        r"\columnwidth",
        "cm",
        "mm",
        "pt",
        "in",
        "em",
        "ex",
    ] {
        if let Some(scalar) = value.strip_suffix(suffix) {
            let relative = suffix.starts_with('\\');
            if positive_scalar(scalar, if relative { 10.0 } else { 50.0 }) {
                return Some((scalar, suffix));
            }
        }
    }
    None
}

fn is_dimline_length_key(key: &str) -> bool {
    matches!(key, "extension start length" | "extension end length")
}

fn dimline_length_unit(value: &str) -> Option<&'static str> {
    for unit in ["pt", "mm", "cm", "in", ""] {
        if let Some(number) = value.strip_suffix(unit)
            && finite_decimal_literal(number)
            && number
                .parse::<f64>()
                .is_ok_and(|scalar| scalar.abs() <= 50.0)
        {
            return Some(unit);
        }
    }
    None
}

fn literal_numeric_ticks(value: &str) -> bool {
    let Some(inner) = value.strip_prefix('{').and_then(|s| s.strip_suffix('}')) else {
        return false;
    };
    let mut count = 0;
    for part in inner.split(',') {
        count += 1;
        if count > 64 || !finite_decimal_literal(part.trim()) {
            return false;
        }
    }
    count > 0
}

fn plain_braced_label(value: &str) -> bool {
    let Some(inner) = value.strip_prefix('{').and_then(|s| s.strip_suffix('}')) else {
        return false;
    };
    !inner.is_empty()
        && inner.chars().count() <= 96
        && inner.chars().all(|ch| {
            ch.is_alphanumeric() || matches!(ch, ' ' | '-' | '.' | ',' | ':' | '(' | ')' | '\'')
        })
}

fn simple_column_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && name.as_bytes()[0].is_ascii_alphabetic()
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn table_column_style_key(key: &str) -> bool {
    let parts = key.split('/').collect::<Vec<_>>();
    matches!(parts.as_slice(), ["columns", name, ".style" | ".append style"] if simple_column_name(name))
}

/// Closed value domain: existing, unique, explicitly named columns only.
/// It does not resolve data, aliases, TeX macros, indices or generated ranges.
struct Columns<'a> {
    names: Vec<&'a str>,
}

impl<'a> Columns<'a> {
    fn parse(value: &'a str) -> Option<Self> {
        let inner = value.strip_prefix('{')?.strip_suffix('}')?;
        let mut names = Vec::new();
        for part in inner.split(',') {
            let name = part.trim_matches(|ch: char| ch.is_ascii_whitespace());
            if names.len() >= 32 || !simple_column_name(name) || names.contains(&name) {
                return None;
            }
            names.push(name);
        }
        Some(Self { names })
    }

    fn same_columns(mut self, mut other: Self) -> bool {
        self.names.sort_unstable();
        other.names.sort_unstable();
        self.names == other.names
    }
}

fn literal_is_safe(key: &str, value: &str) -> bool {
    match key {
        "samples" => {
            value.bytes().all(|ch| ch.is_ascii_digit())
                && value.parse::<u32>().is_ok_and(|n| (2..=4096).contains(&n))
        }
        "domain" => value
            .split_once(':')
            .is_some_and(|(a, b)| finite_decimal_literal(a) && finite_decimal_literal(b)),
        "xmin" | "xmax" | "ymin" | "ymax" => finite_decimal_literal(value),
        "xtick distance" | "ytick distance" => positive_scalar(value, 1_000_000.0),
        "width" | "height" => dimension_parts(value).is_some(),
        "xtick" | "ytick" => literal_numeric_ticks(value),
        "mark" => matches!(value, "none" | "*" | "+" | "x"),
        "xlabel" | "ylabel" => plain_braced_label(value),
        "columns" => Columns::parse(value).is_some(),
        key if is_dimline_length_key(key) => dimline_length_unit(value).is_some(),
        _ => false,
    }
}

fn allowed_property(kind: ScientificKind, key: &str) -> bool {
    if kind == ScientificKind::NativePlot {
        return key == "samples";
    }
    if kind == ScientificKind::Dimline {
        return is_dimline_length_key(key);
    }
    match key {
        "samples" | "domain" | "mark" => {
            matches!(
                kind,
                ScientificKind::Axis
                    | ScientificKind::GroupPlot
                    | ScientificKind::NextGroupPlot
                    | ScientificKind::AddPlot
            )
        }
        "xmin" | "xmax" | "ymin" | "ymax" | "xtick" | "ytick" | "xtick distance"
        | "ytick distance" | "width" | "height" | "xlabel" | "ylabel" => {
            matches!(
                kind,
                ScientificKind::Axis | ScientificKind::GroupPlot | ScientificKind::NextGroupPlot
            )
        }
        "columns" => kind == ScientificKind::TableTypeset,
        _ => false,
    }
}

fn additional_edit_guards(key: &str, old: &str, new: &str) -> bool {
    if is_dimline_length_key(key) {
        return dimline_length_unit(old)
            .zip(dimline_length_unit(new))
            .is_some_and(|(old_unit, new_unit)| old_unit == new_unit);
    }
    if key == "columns" {
        return Columns::parse(old)
            .zip(Columns::parse(new))
            .is_some_and(|(old_columns, new_columns)| old_columns.same_columns(new_columns));
    }
    if matches!(key, "width" | "height") {
        let Some((_, old_unit)) = dimension_parts(old) else {
            return false;
        };
        return dimension_parts(new).is_some_and(|(_, new_unit)| new_unit == old_unit);
    }
    if matches!(key, "xtick distance" | "ytick distance") {
        let Ok(a) = old.parse::<f64>() else {
            return false;
        };
        let Ok(b) = new.parse::<f64>() else {
            return false;
        };
        // A bounded change prevents accidental millions of ticks when a
        // user enters a very small spacing in a large existing diagram.
        return a > 0.0 && (a / 2.0..=a * 2.0).contains(&b);
    }
    true
}

/// A stable source+revision are mandatory even for read-only Inspector values.
fn literal_key_range(
    view: SourceView<'_>,
    instance: &RecognizedInstance,
    key: &str,
) -> Result<Range<usize>, EditRefusal> {
    if view.revision != instance.revision || fingerprint(view.text) != instance.source_sha256 {
        return Err(EditRefusal::SourceConflict);
    }
    // Public descriptor fields are useful for UI navigation but are not an
    // editing capability. Re-establish their ownership against the bounded
    // source scan before trusting a caller-supplied range or kind.
    if !scan_scientific_source(view)
        .map_err(|_| EditRefusal::SourceConflict)?
        .iter()
        .any(|recognized| recognized == instance)
    {
        return Err(EditRefusal::SourceConflict);
    }
    if instance.confidence != RecognitionConfidence::Lexical
        || !matches!(
            instance.kind,
            ScientificKind::Axis
                | ScientificKind::GroupPlot
                | ScientificKind::NextGroupPlot
                | ScientificKind::TableTypeset
                | ScientificKind::AddPlot
                | ScientificKind::NativePlot
                | ScientificKind::Dimline
        )
    {
        return Err(EditRefusal::Opaque);
    }
    if !allowed_property(instance.kind, key) {
        return Err(EditRefusal::UnsupportedKey);
    }
    let options = instance.option_range.clone().ok_or(EditRefusal::Opaque)?;
    if !instance.range.contains(&options.start)
        || options.end > instance.range.end
        || view.text.get(options.clone()).is_none()
    {
        return Err(EditRefusal::SourceConflict);
    }
    let mut hits = Vec::new();
    locate_key(view.text, options, instance.kind, key, 0, &mut hits)?;
    if hits.len() != 1 {
        return Err(if hits.is_empty() {
            EditRefusal::Opaque
        } else {
            EditRefusal::AmbiguousKey
        });
    }
    hits.pop().ok_or(EditRefusal::Opaque)
}

/// Current user-supplied literal. This never invents a PGFPlots default.
pub fn literal_key_value(
    view: SourceView<'_>,
    instance: &RecognizedInstance,
    key: &str,
) -> Result<String, EditRefusal> {
    let range = literal_key_range(view, instance, key)?;
    let value = view.text.get(range).ok_or(EditRefusal::Opaque)?;
    if !literal_is_safe(key, value) {
        return Err(EditRefusal::Opaque);
    }
    Ok(value.to_owned())
}

/// Plan a *minimal* revision-checked SourcePatch for a verified literal key.
/// Nested PGFPlots style groups are supported; all other keys/macro expressions
/// remain OPAQUE, and no bytes are changed until SourcePatch::apply succeeds.
pub fn plan_literal_key_edit(request: LiteralEditRequest<'_>) -> Result<SourcePatch, EditRefusal> {
    let range = literal_key_range(request.view, request.instance, request.key)?;
    let previous = request
        .view
        .text
        .get(range.clone())
        .ok_or(EditRefusal::Opaque)?;
    if previous != request.expected_old {
        return Err(EditRefusal::SourceConflict);
    }
    if previous == request.replacement
        || !literal_is_safe(request.key, previous)
        || !literal_is_safe(request.key, request.replacement)
        || !additional_edit_guards(request.key, previous, request.replacement)
    {
        return Err(EditRefusal::InvalidLiteral);
    }

    // Existing SC2/SC3 property ranges are stable, already independently
    // accepted contracts. Only newly added keys use a shorter UTF-8 patch.
    if matches!(
        request.key,
        "samples" | "domain" | "xmin" | "xmax" | "ymin" | "ymax"
    ) {
        return Ok(SourcePatch {
            range,
            expected_old: previous.to_owned(),
            replacement: request.replacement.to_owned(),
            source_revision: request.instance.source_target().revision,
        });
    }

    // Shortest valid UTF-8 difference for new keys. Preserve dimension units
    // and outer braces without writing unrelated TeX bytes.
    let mut prefix = 0;
    for (old, new) in previous.chars().zip(request.replacement.chars()) {
        if old != new {
            break;
        }
        prefix += old.len_utf8();
    }
    let mut old_end = previous.len();
    let mut new_end = request.replacement.len();
    while old_end > prefix && new_end > prefix {
        let old = previous[..old_end]
            .chars()
            .next_back()
            .expect("suffix char");
        let new = request.replacement[..new_end]
            .chars()
            .next_back()
            .expect("suffix char");
        if old != new {
            break;
        }
        old_end -= old.len_utf8();
        new_end -= new.len_utf8();
    }
    Ok(SourcePatch {
        range: range.start + prefix..range.start + old_end,
        expected_old: previous[prefix..old_end].to_owned(),
        replacement: request.replacement[prefix..new_end].to_owned(),
        source_revision: request.instance.source_target().revision,
    })
}

/// Data source mode for a generalized native TikZ `plot` operation (`SC-PLOT-008`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum GeneralNativePlotMode {
    Expression,
    Coordinates,
    File,
    Table,
}

/// Read-only descriptor for a clean native TikZ `plot` inside a balanced path command.
///
/// Exposed separately from [`ScientificKind::NativePlot`] so the closed `SV-040` single-formula
/// editing contract in [`scan_scientific_source`] remains strictly unchanged.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct GeneralNativePlot {
    pub range: Range<usize>,
    pub draw_option_range: Option<Range<usize>>,
    pub plot_option_range: Option<Range<usize>>,
    pub body_range: Range<usize>,
    pub mode: GeneralNativePlotMode,
    pub variable: Option<String>,
    pub domain: Option<String>,
    pub samples: Option<u32>,
    pub smooth: bool,
    pub revision: u64,
    pub source_sha256: [u8; 32],
}

fn contains_unsafe_plot_control(text: &str) -> bool {
    if text.contains("^^") {
        return true;
    }
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if bytes[i] == b'\\' {
            let (word, end) = command_at(text, i);
            if matches!(
                word,
                "catcode"
                    | "csname"
                    | "endcsname"
                    | "write"
                    | "immediate"
                    | "openin"
                    | "openout"
                    | "read"
                    | "special"
                    | "ShellEscape"
                    | "directlua"
                    | "latelua"
                    | "pgfextra"
                    | "tikzexternalize"
                    | "input"
                    | "include"
                    | "let"
                    | "futurelet"
                    | "noexpand"
                    | "expandafter"
            ) {
                return true;
            }
            i = end;
            continue;
        }
        i += 1;
    }
    false
}

fn paren_group_at(text: &str, pos: usize) -> Option<Group> {
    let b = text.as_bytes();
    if b.get(pos) != Some(&b'(') {
        return None;
    }
    let mut stack = vec![b')'];
    let mut i = pos + 1;
    while i < b.len() {
        match b[i] {
            b'\\' => i += if i + 1 < b.len() { 2 } else { 1 },
            b'%' => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'{' | b'[' | b'(' => {
                if stack.len() >= MAX_GROUP_DEPTH {
                    return None;
                }
                stack.push(match b[i] {
                    b'{' => b'}',
                    b'[' => b']',
                    _ => b')',
                });
                i += 1;
            }
            b'}' | b']' | b')' => {
                if stack.pop()? != b[i] {
                    return None;
                }
                if stack.is_empty() {
                    return Some(Group {
                        inside: pos + 1..i,
                        next: i + 1,
                    });
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    None
}

fn is_keyword_at(text: &str, pos: usize, limit: usize, kw: &str) -> bool {
    let Some(slice) = text.get(pos..limit) else {
        return false;
    };
    if !slice.starts_with(kw) {
        return false;
    }
    let bytes = text.as_bytes();
    let prev_ok = pos == 0
        || !(bytes[pos - 1].is_ascii_alphanumeric()
            || bytes[pos - 1] == b'_'
            || bytes[pos - 1] == b'\\');
    let after = pos + kw.len();
    let next_ok = after >= limit || !(bytes[after].is_ascii_alphanumeric() || bytes[after] == b'_');
    prev_ok && next_ok
}

fn parse_general_plot_domain(value: &str) -> Option<String> {
    let (a, b) = value.split_once(':')?;
    let (a, b) = (a.trim(), b.trim());
    if a.is_empty() || b.is_empty() {
        return None;
    }
    if finite_decimal_literal(a) && finite_decimal_literal(b) {
        let av = a.parse::<f64>().ok()?;
        let bv = b.parse::<f64>().ok()?;
        return (av < bv).then(|| value.to_owned());
    }
    let safe_math = |s: &str| {
        !s.is_empty()
            && s.len() <= 64
            && s.bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || b".+-*/^() ".contains(&ch))
    };
    (safe_math(a) && safe_math(b)).then(|| value.to_owned())
}

type ParsedPlotOptions = (Option<String>, Option<u32>, Option<String>, bool);

fn parse_general_plot_options(text: &str, content: Range<usize>) -> Option<ParsedPlotOptions> {
    let raw = text.get(content.clone())?;
    if contains_unsafe_plot_control(raw) {
        return None;
    }
    let mut variable: Option<String> = None;
    let mut samples: Option<u32> = None;
    let mut domain: Option<String> = None;
    let mut smooth = false;
    let mut has_samples_at = false;

    for segment in components(text, content).ok()? {
        let b = text.as_bytes();
        let mut p = segment.start;
        let mut equals = None;
        while p < segment.end {
            match b[p] {
                b'\\' => p += if p + 1 < segment.end { 2 } else { 1 },
                b'%' => {
                    while p < segment.end && b[p] != b'\n' {
                        p += 1;
                    }
                }
                b'{' | b'[' => {
                    p = group_at(text, p)?.next;
                }
                b'=' => {
                    equals = Some(p);
                    break;
                }
                _ => p += 1,
            }
        }
        let key_range =
            option_token_range(text, segment.start..equals.unwrap_or(segment.end)).ok()?;
        let key = text.get(key_range)?.trim();
        if key.is_empty() {
            continue;
        }
        if key.contains('%')
            || key == ".cd"
            || key.ends_with("/.cd")
            || key.starts_with("execute at")
            || key == "raw gnuplot"
        {
            return None;
        }
        match key {
            "smooth" => {
                if equals.is_some() || smooth {
                    return None;
                }
                smooth = true;
            }
            "domain" => {
                let eq = equals?;
                if domain.is_some() {
                    return None;
                }
                let val_range = option_token_range(text, eq + 1..segment.end).ok()?;
                let val = text.get(val_range)?.trim();
                domain = Some(parse_general_plot_domain(val)?);
            }
            "samples" => {
                let eq = equals?;
                if samples.is_some() || has_samples_at {
                    return None;
                }
                let val_range = option_token_range(text, eq + 1..segment.end).ok()?;
                let val = text.get(val_range)?.trim();
                if !literal_is_safe("samples", val) {
                    return None;
                }
                samples = Some(val.parse::<u32>().ok()?);
            }
            "samples at" => {
                if samples.is_some() {
                    return None;
                }
                has_samples_at = true;
            }
            "variable" => {
                let eq = equals?;
                if variable.is_some() {
                    return None;
                }
                let val_range = option_token_range(text, eq + 1..segment.end).ok()?;
                let val = text.get(val_range)?.trim();
                let name = val.strip_prefix('\\')?;
                if name.is_empty() || !name.bytes().all(|ch| ch.is_ascii_alphabetic()) {
                    return None;
                }
                variable = Some(val.to_owned());
            }
            _ => {}
        }
    }

    Some((variable, samples, domain, smooth))
}

fn match_general_plot_at(
    view: SourceView<'_>,
    stmt_start: usize,
    draw_option_range: Option<Range<usize>>,
    plot_pos: usize,
    stmt_end: usize,
    sha: [u8; 32],
) -> Option<(GeneralNativePlot, usize)> {
    let text = view.text;
    let mut cur = whitespace_and_comments(text, plot_pos + 4);
    let mut plot_option_range = None;
    let mut variable = None;
    let mut samples = None;
    let mut domain = None;
    let mut smooth = false;

    if text.as_bytes().get(cur) == Some(&b'[') {
        let group = group_at(text, cur)?;
        if group.next > stmt_end {
            return None;
        }
        let parsed = parse_general_plot_options(text, group.inside.clone())?;
        plot_option_range = Some(group.inside);
        variable = parsed.0;
        samples = parsed.1;
        domain = parsed.2;
        smooth = parsed.3;
        cur = whitespace_and_comments(text, group.next);
    }

    let body_start = cur;
    let (mode, body_end) = if is_keyword_at(text, cur, stmt_end, "coordinates") {
        let brace_pos = whitespace_and_comments(text, cur + "coordinates".len());
        let group = group_at(text, brace_pos)?;
        if text.as_bytes().get(brace_pos) != Some(&b'{') {
            return None;
        }
        (GeneralNativePlotMode::Coordinates, group.next)
    } else if is_keyword_at(text, cur, stmt_end, "file") {
        let brace_pos = whitespace_and_comments(text, cur + "file".len());
        let group = group_at(text, brace_pos)?;
        if text.as_bytes().get(brace_pos) != Some(&b'{') {
            return None;
        }
        (GeneralNativePlotMode::File, group.next)
    } else if is_keyword_at(text, cur, stmt_end, "table") {
        let mut tcur = whitespace_and_comments(text, cur + "table".len());
        if text.as_bytes().get(tcur) == Some(&b'[') {
            tcur = whitespace_and_comments(text, group_at(text, tcur)?.next);
        }
        let group = group_at(text, tcur)?;
        if text.as_bytes().get(tcur) != Some(&b'{') {
            return None;
        }
        (GeneralNativePlotMode::Table, group.next)
    } else if is_keyword_at(text, cur, stmt_end, "function") {
        let brace_pos = whitespace_and_comments(text, cur + "function".len());
        let group = group_at(text, brace_pos)?;
        if text.as_bytes().get(brace_pos) != Some(&b'{') {
            return None;
        }
        (GeneralNativePlotMode::Expression, group.next)
    } else if text.as_bytes().get(cur) == Some(&b'(') {
        let group = paren_group_at(text, cur)?;
        (GeneralNativePlotMode::Expression, group.next)
    } else if text.as_bytes().get(cur) == Some(&b'{') {
        let group = group_at(text, cur)?;
        (GeneralNativePlotMode::Expression, group.next)
    } else {
        return None;
    };

    if body_end > stmt_end || contains_unsafe_plot_control(text.get(body_start..body_end)?) {
        return None;
    }

    Some((
        GeneralNativePlot {
            range: stmt_start..stmt_end,
            draw_option_range,
            plot_option_range,
            body_range: body_start..body_end,
            mode,
            variable,
            domain,
            samples,
            smooth,
            revision: view.revision,
            source_sha256: sha,
        },
        body_end,
    ))
}

/// Scan clean native TikZ `plot` operations across balanced path commands inside `tikzpicture`.
///
/// This additive `SC-PLOT-008` helper supports general `domain`, `samples`, `variable`, `smooth`,
/// `expression` (`(...)`, `{...}`, `function {...}`), `coordinates {...}`, `file {...}`, and
/// `table [...] {...}` forms while leaving [`scan_scientific_source`]'s strict `SV-040` contract
/// untouched. Unsafe TeX controls, comments, `\verb`, verbatim environments, and macro definition
/// bodies are excluded.
#[must_use]
pub fn scan_general_native_plots(view: SourceView<'_>) -> Vec<GeneralNativePlot> {
    let text = view.text;
    if text.len() > MAX_SCIENTIFIC_SOURCE_BYTES {
        return Vec::new();
    }
    let b = text.as_bytes();
    let sha = fingerprint(text);
    let mut out = Vec::new();
    let mut i = 0;
    let mut picture_depth = 0usize;

    while i < b.len() {
        if b[i] == b'%' {
            while i < b.len() && b[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b[i] != b'\\' {
            i += 1;
            continue;
        }
        let start = i;
        let (word, next) = command_at(text, i);
        i = next;

        if word == "verb" || word == "lstinline" {
            let Some(&delimiter) = b.get(i) else {
                break;
            };
            i += 1;
            while i < b.len() && b[i] != delimiter {
                i += 1;
            }
            if i < b.len() {
                i += 1;
            }
            continue;
        }
        if matches!(word, "def" | "gdef" | "edef" | "xdef") {
            let Some(after) = skip_macro_body(text, next, 1) else {
                break;
            };
            i = after;
            continue;
        }
        if matches!(
            word,
            "newcommand" | "renewcommand" | "providecommand" | "DeclareRobustCommand"
        ) {
            let Some(after) = skip_newcommand_body(text, next) else {
                break;
            };
            i = after;
            continue;
        }
        if (word == "begin" || word == "end")
            && let Some((env, end)) = environment_at(text, next)
        {
            match (word, env) {
                ("begin", "tikzpicture") => {
                    picture_depth += 1;
                    i = end;
                    continue;
                }
                ("end", "tikzpicture") => {
                    picture_depth = picture_depth.saturating_sub(1);
                    i = end;
                    continue;
                }
                ("begin", "verbatim" | "verbatim*" | "lstlisting" | "minted") => {
                    let closing = format!("\\end{{{env}}}");
                    let Some(delta) = text.get(end..).and_then(|rest| rest.find(&closing)) else {
                        break;
                    };
                    i = end + delta + closing.len();
                    continue;
                }
                _ => {}
            }
        }
        if picture_depth == 0 {
            continue;
        }
        if !matches!(
            word,
            "draw" | "path" | "fill" | "filldraw" | "pattern" | "shade" | "shadedraw"
        ) {
            continue;
        }
        let Ok((draw_opts, after_opts)) = trailing_options(text, next) else {
            continue;
        };
        let Some(finish) = command_semicolon(text, next) else {
            continue;
        };
        if let Some(stmt_slice) = text.get(start..finish)
            && contains_unsafe_plot_control(stmt_slice)
        {
            i = finish;
            continue;
        }

        let mut scan = whitespace_and_comments(text, after_opts);
        while scan < finish && out.len() < MAX_SCIENTIFIC_INSTANCES {
            if b[scan] == b'%' {
                while scan < finish && b[scan] != b'\n' {
                    scan += 1;
                }
                continue;
            }
            if b[scan] == b'\\' {
                let (_, after_cmd) = command_at(text, scan);
                scan = after_cmd;
                continue;
            }
            if matches!(b[scan], b'{' | b'[') {
                let Some(group) = group_at(text, scan) else {
                    break;
                };
                scan = group.next;
                continue;
            }
            if b[scan] == b'(' {
                let Some(group) = paren_group_at(text, scan) else {
                    break;
                };
                scan = group.next;
                continue;
            }
            if is_keyword_at(text, scan, finish, "plot")
                && let Some((plot, after_body)) =
                    match_general_plot_at(view, start, draw_opts.clone(), scan, finish, sha)
            {
                out.push(plot);
                scan = after_body;
                continue;
            }
            scan += 1;
        }
        i = finish;
    }

    out
}

#[cfg(test)]
mod scoped_descriptor_tests {
    use super::*;

    const GROUP: &str =
        include_str!("../../../roadmap/AI_TIKZ_SKILLS_2026-11-10/examples/group-plots.tex");
    const TABLE: &str = include_str!(
        "../../../roadmap/AI_TIKZ_SKILLS_2026-11-10/examples/table-derived-column.tex"
    );
    const SV035: &str =
        include_str!("../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-035/figure.tex");

    fn view(text: &str) -> SourceView<'_> {
        SourceView { text, revision: 19 }
    }

    fn edit(
        text: &str,
        instance: &RecognizedInstance,
        key: &str,
        old: &str,
        new: &str,
    ) -> Result<SourcePatch, EditRefusal> {
        plan_literal_key_edit(LiteralEditRequest {
            view: view(text),
            instance,
            key,
            expected_old: old,
            replacement: new,
        })
    }

    const DIMLINE_START: &str = "extension start length";
    const DIMLINE_END: &str = "extension end length";

    fn dimlines(text: &str) -> Vec<RecognizedInstance> {
        scan_scientific_source(view(text))
            .unwrap()
            .into_iter()
            .filter(|item| item.kind == ScientificKind::Dimline)
            .collect()
    }

    #[test]
    fn sv035_dimline_length_edits_are_independent_and_preserve_every_other_byte() {
        let text = format!("% Единицы 🔬\r\n{}", SV035.replace('\n', "\r\n"));
        let instances = dimlines(&text);
        assert_eq!(instances.len(), 2);
        for key in [DIMLINE_START, DIMLINE_END] {
            assert_eq!(
                literal_key_value(view(&text), &instances[0], key).unwrap(),
                "-0.07"
            );
            let patch = edit(&text, &instances[0], key, "-0.07", "-0.27").unwrap();
            assert_eq!(patch.expected_old, "0");
            assert_eq!(patch.replacement, "2");
            let mut applied = text.clone();
            applied.replace_range(patch.range, &patch.replacement);
            assert_eq!(
                applied,
                text.replacen(&format!("{key}=-0.07"), &format!("{key}=-0.27"), 1)
            );
        }
        assert_eq!(
            edit(&text, &instances[0], DIMLINE_START, "-0.5", "-0.27"),
            Err(EditRefusal::SourceConflict)
        );
        let stale = text.replace("pattern={north east lines}", "pattern={north west lines}");
        assert_eq!(
            edit(&stale, &instances[0], DIMLINE_START, "-0.07", "-0.27"),
            Err(EditRefusal::SourceConflict)
        );
    }

    #[test]
    fn dimline_duplicate_keys_custom_paths_context_and_unit_changes_are_refused() {
        let duplicate = SV035.replacen(
            "extension start length=-0.07,",
            "extension start length=-0.07,extension start length=-0.07,",
            1,
        );
        assert_eq!(
            literal_key_value(view(&duplicate), &dimlines(&duplicate)[0], DIMLINE_START),
            Err(EditRefusal::AmbiguousKey)
        );
        let explicit = SV035.replacen(
            "extension start length=-0.07",
            "extension start length=-0.07cm",
            1,
        );
        let target = &dimlines(&explicit)[0];
        assert!(edit(&explicit, target, DIMLINE_START, "-0.07cm", "0.25cm").is_ok());
        for replacement in ["0.1", "0.1pt", "\\customLength", "1+1cm", "100cm"] {
            assert_eq!(
                edit(&explicit, target, DIMLINE_START, "-0.07cm", replacement),
                Err(EditRefusal::InvalidLiteral)
            );
        }
        for opaque in [
            SV035.replacen(
                "extension end length=-0.07]",
                "extension end length=-0.07,extension start path={(0,0) (1,1)}]",
                1,
            ),
            SV035.replacen(r"\dimline [", r"\other \dimline [", 1),
            SV035.replacen(r"\dimline [", r"\iffalse \dimline [", 1),
            SV035.replacen(r"\dimline [", r"\renewcommand{\dimline}{}\dimline [", 1),
            SV035.replacen(
                r"\begin{document}",
                r"\tikzset{every picture/.append style={execute at begin picture={\renewcommand{\dimline}[4][]{}}}}\begin{document}",
                1,
            ),
            SV035.replacen(
                r"\usepackage{tikz-dimline}",
                r"\tikzset{every picture/.append style={execute at begin picture={\let\dimline\relax}}}\usepackage{tikz-dimline}",
                1,
            ),
            SV035.replacen(
                "scale=0.8",
                r"scale=0.8,execute at begin picture={\renewcommand{\dimline}[4][]{}}",
                1,
            ),
            SV035.replacen("([shift={(0.15,-1)}]A)", "(0,0)", 1),
        ] {
            assert_eq!(
                literal_key_value(view(&opaque), &dimlines(&opaque)[0], DIMLINE_START),
                Err(EditRefusal::Opaque)
            );
        }
    }

    #[test]
    fn dimlines_after_end_document_are_not_editable() {
        let (_, picture) = SV035.split_once(r"\begin{document}").unwrap();
        let (picture, _) = picture.split_once(r"\end{document}").unwrap();
        let with_inactive_copy = format!("{SV035}\n{picture}");
        let instances = dimlines(&with_inactive_copy);
        assert_eq!(instances.len(), 4);
        for instance in &instances[..2] {
            assert!(literal_key_value(view(&with_inactive_copy), instance, DIMLINE_START).is_ok());
        }
        for instance in &instances[2..] {
            assert_eq!(
                literal_key_value(view(&with_inactive_copy), instance, DIMLINE_START),
                Err(EditRefusal::Opaque)
            );
        }
    }

    #[test]
    fn original_groupplot_has_separate_scoped_owners_and_one_byte_width_patch() {
        let instances = scan_scientific_source(view(GROUP)).unwrap();
        assert_eq!(
            instances.iter().map(|item| item.kind).collect::<Vec<_>>(),
            [
                ScientificKind::GroupPlot,
                ScientificKind::NextGroupPlot,
                ScientificKind::AddPlot,
                ScientificKind::NextGroupPlot,
                ScientificKind::AddPlot,
            ]
        );
        assert_eq!(instances[1].parent_axis, Some(0));
        assert_eq!(instances[2].parent_axis, Some(1));
        assert_eq!(instances[3].parent_axis, Some(0));
        assert_eq!(instances[4].parent_axis, Some(3));
        assert_eq!(
            literal_key_value(view(GROUP), &instances[0], "width").unwrap(),
            "6cm"
        );
        assert_eq!(
            literal_key_value(view(GROUP), &instances[1], "width"),
            Err(EditRefusal::Opaque)
        );
        let patch = edit(GROUP, &instances[0], "width", "6cm", "7cm").unwrap();
        assert_eq!(patch.expected_old, "6");
        assert_eq!(patch.replacement, "7");
        let mut source = GROUP.to_owned();
        let mut revision = 19;
        let inverse = patch.apply(&mut source, &mut revision).unwrap();
        assert_eq!(source, GROUP.replacen("width=6cm", "width=7cm", 1));
        assert!(source.contains("group size=2 by 1,horizontal sep=14mm"));
        assert!(source.contains("{sin(deg(x))}"));
        assert!(source.contains("{cos(deg(x))}"));
        assert!(source.contains("\r\n"));
        inverse.apply(&mut source, &mut revision).unwrap();
        assert_eq!(source.as_bytes(), GROUP.as_bytes());
        assert_eq!(
            edit(GROUP, &instances[0], "width", "6cm", "7mm").unwrap_err(),
            EditRefusal::InvalidLiteral
        );
        assert_eq!(
            edit(GROUP, &instances[0], "columns", "{x,y}", "{y,x}").unwrap_err(),
            EditRefusal::UnsupportedKey
        );
    }

    #[test]
    fn nextgroupplot_literal_belongs_only_to_that_subplot() {
        let source = "\\begin{tikzpicture}\\begin{groupplot}[width=6cm]\\nextgroupplot[width=4cm]\\addplot[domain=0:1]{x};\\nextgroupplot[width=5cm]\\addplot{x^2};\\end{groupplot}\\end{tikzpicture}";
        let instances = scan_scientific_source(view(source)).unwrap();
        let patch = edit(source, &instances[1], "width", "4cm", "3cm").unwrap();
        let mut changed = source.to_owned();
        patch.apply(&mut changed, &mut 19).unwrap();
        assert_eq!(changed, source.replacen("width=4cm", "width=3cm", 1));
        assert_eq!(
            literal_key_value(view(source), &instances[3], "width").unwrap(),
            "5cm"
        );
    }

    #[test]
    fn original_table_reorder_preserves_data_expression_unknown_bytes_and_inverse() {
        let source = format!("% сохраняется Ω\r\n{TABLE}% unknown \\opaque{{🦀}}\r\n");
        let instances = scan_scientific_source(view(&source)).unwrap();
        assert_eq!(instances.len(), 1);
        assert_eq!(instances[0].kind, ScientificKind::TableTypeset);
        assert_eq!(instances[0].parent_axis, None);
        assert_eq!(
            literal_key_value(view(&source), &instances[0], "columns").unwrap(),
            "{x,y,model}"
        );
        let patch = edit(
            &source,
            &instances[0],
            "columns",
            "{x,y,model}",
            "{x,model,y}",
        )
        .unwrap();
        let mut changed = source.clone();
        let mut revision = 19;
        let inverse = patch.apply(&mut changed, &mut revision).unwrap();
        assert_eq!(
            changed,
            source.replacen("columns={x,y,model}", "columns={x,model,y}", 1)
        );
        assert!(changed.contains(r"create col/expr={\thisrow{x}^2}"));
        assert!(changed.contains(r"{x y\\1 1.1\\2 3.9\\3 9.2\\4 15.8\\}"));
        inverse.apply(&mut changed, &mut revision).unwrap();
        assert_eq!(changed.as_bytes(), source.as_bytes());
        assert_eq!(
            edit(&source, &instances[0], "width", "6cm", "7cm").unwrap_err(),
            EditRefusal::UnsupportedKey
        );
        let help = scientific_property_help("columns").unwrap();
        assert_eq!(help.package, "pgfplotstable");
        assert_eq!(help.verified_tex_default, "UNKNOWN");
        assert!(help.effect.contains("\\pgfplotstabletypeset"));
    }

    #[test]
    fn columns_domain_allows_only_bounded_unique_simple_names_and_same_set() {
        let instance = scan_scientific_source(view(TABLE)).unwrap().remove(0);
        for replacement in [
            "{x,y}",
            "{x,y,model,z}",
            "{x,y,y}",
            "{x,y,other}",
            "{x,\\model,y}",
            "{x,[index]1,y}",
            "{x,{model},y}",
            "{x,mod/el,y}",
            "{x,model/.style,y}",
            "{x,model% hidden\n,y}",
            "{x,модель,y}",
            "{}",
        ] {
            assert_eq!(
                edit(TABLE, &instance, "columns", "{x,y,model}", replacement).unwrap_err(),
                EditRefusal::InvalidLiteral,
                "{replacement}"
            );
        }
        let bounded = format!(
            "{{{}}}",
            (0..32)
                .map(|i| format!("c{i}"))
                .collect::<Vec<_>>()
                .join(",")
        );
        assert!(Columns::parse(&bounded).is_some());
        let excessive = bounded.replace('}', ",c32}");
        assert!(Columns::parse(&excessive).is_none());
        assert!(Columns::parse("{x,x}").is_none());
        assert!(Columns::parse("{a_long_column_name_over_32_characters}").is_none());
        assert!(edit(TABLE, &instance, "columns", "{x,model,y}", "{y,model,x}").is_err());
    }

    #[test]
    fn columns_reject_ambiguous_namespace_handlers_duplicates_and_macro_names() {
        for options in [
            "columns={x,y},columns={y,x}",
            "columns={x,y},/pgfplots/table/columns={y,x}",
            "/pgfplots/table/.cd,columns={x,y}",
            "columns={x,y},.cd",
            "columns={x,y},columns/.add={}{,z}",
            "columns={x,y},columns/.style={}",
            "columns={x,y},\\switch",
            "columns={x,y},.search also={/other}",
            "columns={x,x}",
            "columns={x,\\model}",
            "columns={x,y},col% hidden\numns={y,x}",
            "columns={x,y},columns/x/.append style={columns={y,x}}",
            "columns={x,y},every head row/.style={/pgfplots/table/.cd,columns={y,x}}",
            "columns={x,y},columns/x/.style={\\pgfkeys{/pgfplots/table/columns={y,x}}}",
        ] {
            let source = format!("\\pgfplotstabletypeset[{options}]\\datatable\r\n");
            let instance = scan_scientific_source(view(&source)).unwrap().remove(0);
            assert!(
                literal_key_value(view(&source), &instance, "columns").is_err(),
                "{options}"
            );
        }
    }

    #[test]
    fn scoped_commands_ignore_macro_bodies_comments_verbatim_and_table_arguments() {
        let fake = r"\pgfplotstabletypeset[columns={x,y}]\fake";
        let source = format!(
            "% {fake}\n\\newcommand{{\\fake}}[1]{{\\newcommand{{\\inner}}{{{fake}}}}}\n\\def\\other{{{fake}}}\n\\begin{{verbatim}}{fake}\\end{{verbatim}}\n\\pgfplotstableread{{{fake}}}\\data\n\\pgfplotstablecreatecol[create col/expr={{{fake}}}]{{model}}\\data\n{TABLE}"
        );
        let instances = scan_scientific_source(view(&source)).unwrap();
        assert_eq!(instances.len(), 1);
        assert_eq!(instances[0].kind, ScientificKind::TableTypeset);
        for source in [
            r"\newcommand{\fake}{\begin{tikzpicture}\begin{groupplot}[width=6cm]\nextgroupplot[width=4cm]\end{groupplot}\end{tikzpicture}}",
            r"\def\fake{\begin{tikzpicture}\begin{groupplot}[width=6cm]\nextgroupplot[width=4cm]\end{groupplot}\end{tikzpicture}}",
        ] {
            assert!(scan_scientific_source(view(source)).unwrap().is_empty());
        }
    }

    #[test]
    fn scoped_descriptors_do_not_claim_unknown_braced_or_optional_arguments() {
        let table = r"\pgfplotstabletypeset[columns={x,y}]\data";
        let group = r"\begin{tikzpicture}\begin{groupplot}[width=6cm]\nextgroupplot[width=4cm]\end{groupplot}\end{tikzpicture}";
        for command in ["input", "unreviewed"] {
            for hidden in [table, group] {
                for source in [
                    format!("\\{command}{{{hidden}}}"),
                    format!("\\{command}[{hidden}]"),
                ] {
                    let instances = scan_scientific_source(view(&source)).unwrap();
                    assert!(
                        instances.iter().all(|item| !matches!(
                            item.kind,
                            ScientificKind::GroupPlot
                                | ScientificKind::NextGroupPlot
                                | ScientificKind::TableTypeset
                        )),
                        "{source}"
                    );
                }
            }
        }
        let source = format!("\\unreviewed{{{table}}}\r\n{TABLE}");
        assert_eq!(
            scan_scientific_source(view(&source)),
            Err(ScanRefusal::UnsupportedTeXControl)
        );
    }

    #[test]
    fn unknown_top_level_invocations_cannot_consume_new_scoped_commands() {
        let table = r"\pgfplotstabletypeset[columns={x,y}]\data";
        for source in [
            format!(r"\unreviewed{table}"),
            format!(r"\textbf{table}"),
            format!(r"\#{table}"),
            format!(r"\newcommand{{\custom}}[1]{{#1}}\custom{table}"),
            format!(r"{table}\unreviewed"),
            format!(r"\begin{{unknown}}{table}\end{{unknown}}"),
            r"\begin{tikzpicture}\unreviewed\begin{groupplot}[width=6cm]\nextgroupplot[width=4cm]\end{groupplot}\end{tikzpicture}".to_owned(),
            r"\newcommand{\custom}[1]{#1}\begin{tikzpicture}\custom\begin{groupplot}[width=6cm]\nextgroupplot[width=4cm]\end{groupplot}\end{tikzpicture}".to_owned(),
        ] {
            assert_eq!(scan_scientific_source(view(&source)), Err(ScanRefusal::UnsupportedTeXControl), "{source}");
        }
        // The vocabulary closes only the new adapters, preserving the old
        // source-scanner contract for existing axis fixtures.
        let source =
            r"\unreviewed\begin{tikzpicture}\begin{axis}[width=6cm]\end{axis}\end{tikzpicture}";
        let found = scan_scientific_source(view(source)).unwrap();
        assert!(edit(source, &found[0], "width", "6cm", "7cm").is_ok());
    }

    #[test]
    fn scoped_commands_reject_unsupported_suffixes_nesting_and_unbalanced_groups() {
        for source in [
            r"\pgfplotstabletypeset*[columns={x,y}]\data",
            r"\pgfplotstabletypeset3[columns={x,y}]\data",
            r"\pgfplotstabletypeset[columns={x,y}]\data2",
            r"\begin{tikzpicture}\begin{groupplot}*[width=6cm]\end{groupplot}\end{tikzpicture}",
            r"\begin{tikzpicture}\begin{groupplot}[width=6cm]\nextgroupplot3[width=4cm]\end{groupplot}\end{tikzpicture}",
            r"\begin{tikzpicture}\begin{groupplot}[width=6cm]\begin{groupplot}[width=5cm]\end{groupplot}\end{groupplot}\end{tikzpicture}",
            r"\begin{tikzpicture}\begin{groupplot}[width=6cm]\begin{axis}[width=5cm]\end{axis}\end{groupplot}\end{tikzpicture}",
            r"\begin{tikzpicture}\begin{groupplot}[width=6cm]\end{axis}\end{groupplot}\end{tikzpicture}",
            r"\begin{tikzpicture}\begin{groupplot}[width=6cm]\end{tikzpicture}",
            r"\begin{tikzpicture}\nextgroupplot[width=4cm]\end{tikzpicture}",
        ] {
            assert!(scan_scientific_source(view(source)).is_err(), "{source}");
        }
    }

    #[test]
    fn scoped_token_controls_inactive_branches_and_reserved_redefinitions_fail_closed() {
        let table = r"\pgfplotstabletypeset[columns={x,y}]\data";
        // Actual false-ownership probes: alias RHS, unexpanded token and a
        // redefined command must never grant a columns editing capability.
        for source in [
            format!(r"\let\fake{table}"),
            format!(r"\noexpand{table}"),
            format!(r"\renewcommand{{\pgfplotstabletypeset}}[1]{{}}{table}"),
            format!(r"\futurelet\fake{table}"),
            format!(r"\expandafter{table}"),
            format!(r"\iffalse {table}\fi"),
            format!(r"\iftrue {table}\else\fi"),
            format!(r"{table}\let\pgfplotstabletypeset\custom"),
            format!(r"{table}\def\pgfplotstabletypeset#1{{}}"),
            format!(r"{table}\providecommand{{\pgfplotstabletypeset}}[1]{{}}"),
        ] {
            assert_eq!(
                scan_scientific_source(view(&source)),
                Err(ScanRefusal::UnsupportedTeXControl),
                "{source}"
            );
        }
        for definition in [
            r"\renewcommand{\nextgroupplot}[1]{}",
            r"\def\groupplot#1{}",
            r"\gdef\endgroupplot{}",
            r"\DeclareRobustCommand{\nextgroupplot}[1]{}",
        ] {
            let source = format!("{definition}\r\n{GROUP}");
            assert_eq!(
                scan_scientific_source(view(&source)),
                Err(ScanRefusal::UnsupportedTeXControl),
                "{definition}"
            );
        }
        let unrelated = format!(r"\newcommand{{\custom}}[1]{{#1}}{TABLE}");
        assert_eq!(scan_scientific_source(view(&unrelated)).unwrap().len(), 1);
        for source in [
            format!("}}{TABLE}"),
            format!("[{TABLE}"),
            format!("{TABLE}}}"),
        ] {
            assert!(
                scan_scientific_source(view(&source))
                    .map_or(true, |instances| instances.is_empty())
            );
        }
    }

    #[test]
    fn new_scoped_refusals_do_not_change_existing_axis_literal_contract() {
        let axis = r"\begin{tikzpicture}\begin{axis}[width=6cm]\addplot[domain=0:1]{x};\end{axis}\end{tikzpicture}";
        for prefix in [
            r"\let\custom\other ",
            r"\noexpand ",
            r"\expandafter ",
            r"\iffalse ",
            r"\renewcommand{\nextgroupplot}[1]{}",
        ] {
            let source = format!("{prefix}{axis}");
            let found = scan_scientific_source(view(&source)).unwrap();
            assert_eq!(found[0].kind, ScientificKind::Axis);
            assert!(edit(&source, &found[0], "width", "6cm", "7cm").is_ok());
        }
    }

    #[test]
    fn table_reorder_keeps_revision_expected_literal_and_descriptor_ownership_checks() {
        let instance = scan_scientific_source(view(TABLE)).unwrap().remove(0);
        let mut stale = instance.clone();
        stale.revision += 1;
        assert_eq!(
            edit(TABLE, &stale, "columns", "{x,y,model}", "{x,model,y}").unwrap_err(),
            EditRefusal::SourceConflict
        );
        let changed = TABLE.replace("1.1", "1.2");
        assert_eq!(
            edit(&changed, &instance, "columns", "{x,y,model}", "{x,model,y}").unwrap_err(),
            EditRefusal::SourceConflict
        );
        let mut forged = instance.clone();
        forged.option_range = Some(0..1);
        assert_eq!(
            edit(TABLE, &forged, "columns", "{x,y,model}", "{x,model,y}").unwrap_err(),
            EditRefusal::SourceConflict
        );
        assert_eq!(
            edit(TABLE, &instance, "columns", "{y,x,model}", "{x,model,y}").unwrap_err(),
            EditRefusal::SourceConflict
        );
        assert_eq!(
            edit(TABLE, &instance, "columns", "{x,y,model}", "{x,y,model}").unwrap_err(),
            EditRefusal::InvalidLiteral
        );
    }
}

#[cfg(test)]
mod native_plot_tests {
    use super::*;

    const ORIGINAL: &str =
        include_str!("../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-040/figure.tex");
    const PLOT: &str =
        r"\draw[blue!50!black,smooth,thick] plot[domain=-1.6:1.6,samples=50] (\x,{exp(-\x*\x)});";

    fn source(plot: &str) -> String {
        format!("\\begin{{tikzpicture}}\n{plot}\n\\end{{tikzpicture}}\n")
    }

    fn view(text: &str) -> SourceView<'_> {
        SourceView { text, revision: 17 }
    }

    fn native(text: &str) -> RecognizedInstance {
        scan_scientific_source(view(text))
            .unwrap()
            .into_iter()
            .find(|item| item.kind == ScientificKind::NativePlot)
            .unwrap()
    }

    fn patch(text: &str, instance: &RecognizedInstance) -> Result<SourcePatch, EditRefusal> {
        plan_literal_key_edit(LiteralEditRequest {
            view: view(text),
            instance,
            key: "samples",
            expected_old: "50",
            replacement: "80",
        })
    }

    #[test]
    fn native_plot_original_sv040_owns_plot_options_only_and_preserves_every_other_byte() {
        let instance = native(ORIGINAL);
        assert_eq!(&ORIGINAL[instance.range.clone()], PLOT);
        assert_eq!(
            &ORIGINAL[instance.option_range.clone().unwrap()],
            "domain=-1.6:1.6,samples=50"
        );
        assert_eq!(
            literal_key_value(view(ORIGINAL), &instance, "samples").unwrap(),
            "50"
        );
        assert_eq!(
            literal_key_value(view(ORIGINAL), &instance, "domain"),
            Err(EditRefusal::UnsupportedKey)
        );
        let change = patch(ORIGINAL, &instance).unwrap();
        assert_eq!(&ORIGINAL[change.range.clone()], "50");
        assert_eq!(change.expected_old, "50");
        assert_eq!(change.replacement, "80");
        let mut changed = ORIGINAL.to_owned();
        let mut revision = 17;
        let inverse = change.apply(&mut changed, &mut revision).unwrap();
        assert_eq!(changed, ORIGINAL.replacen("samples=50", "samples=80", 1));
        inverse.apply(&mut changed, &mut revision).unwrap();
        assert_eq!(changed.as_bytes(), ORIGINAL.as_bytes());
        let help =
            scientific_property_help_for_kind(ScientificKind::NativePlot, "samples").unwrap();
        assert_eq!(help.package, "tikz (pgf)");
        assert_eq!(help.verified_tex_default, "UNKNOWN");
        assert!(
            help.manual_section
                .contains("https://tikz.dev/tikz-plots#tikz/samples")
        );
        assert!(scientific_property_help_for_kind(ScientificKind::NativePlot, "domain").is_none());
    }

    #[test]
    fn native_plot_narrow_grammar_rejects_other_owners_sources_and_ambiguous_keys() {
        for plot in [
            PLOT.replace("samples=50", "samples=50,samples=80"),
            PLOT.replace("samples=50", "samples=50,/tikz/samples=80"),
            PLOT.replace("samples=50", "samples=50,samples at={0,1}"),
            PLOT.replace("samples=50", "samples=50,/.cd"),
            PLOT.replace("domain=-1.6:1.6", "domain=1.6:-1.6"),
            PLOT.replace("samples=50", r"samples=\count"),
            PLOT.replace("plot[", "plot coordinates["),
            PLOT.replace(r"(\x,{exp(-\x*\x)})", "coordinates {(0,0)}"),
            PLOT.replace(r"(\x,{exp(-\x*\x)})", "file {data.dat}"),
            PLOT.replace(r"(\x,{exp(-\x*\x)})", "function {exp(-x*x)}"),
            PLOT.replace(r"(\x,{exp(-\x*\x)})", "table {data.dat}"),
            PLOT.replace("plot[", "plotx["),
            PLOT.replace(r"\x*\x", r"\unknown"),
            PLOT.replace(
                "smooth,thick",
                "smooth,thick,execute at begin plot={danger}",
            ),
            PLOT.replace("smooth,thick", "smooth,smooth"),
            PLOT.replace(");", ") -- (0,0);"),
            format!("\\draw (0,0) -- (1,1) {}", &PLOT[5..]),
            format!("\\path {}", &PLOT[5..]),
        ] {
            let text = source(&plot);
            let items = scan_scientific_source(view(&text)).unwrap();
            assert!(
                items
                    .iter()
                    .all(|item| item.kind != ScientificKind::NativePlot),
                "{plot}"
            );
        }
        for plot in [
            PLOT.trim_end_matches(';').to_owned(),
            PLOT.replace("samples=50]", "samples=50"),
        ] {
            let text = source(&plot);
            assert!(scan_scientific_source(view(&text)).is_err());
        }
    }

    #[test]
    fn native_plot_unknown_macros_controls_and_unowned_groups_fail_closed() {
        for prefix in [
            r"\unknown",
            r"\usepackage{unknown}",
            r"\usetikzlibrary{unknown}",
            r"^^5cunknown",
            r"\unknown{argument}",
            r"\unknown[argument]",
            r"\let\draw\other",
            r"\futurelet\x",
            r"\noexpand",
            r"\expandafter",
            r"\iffalse",
            r"\ifnum1=0",
            r"\def\draw#1{#1}",
            r"\newcommand{\wrapper}[1]{#1}",
            r"\newenvironment{wrapper}{}{}",
            r"\catcode`\@=11",
            r"\begin{unknown}",
        ] {
            let text = format!("{prefix}\n{}", source(PLOT));
            assert!(scan_scientific_source(view(&text)).is_err(), "{prefix}");
        }
        for text in [
            source(&format!("{{{PLOT}}}")),
            format!("\\unknown{{{}}}", source(PLOT)),
            source(&format!("\\foreach \\i in {{1,2}} {{{PLOT}}}")),
            source(&format!("\\draw \\unknown; {PLOT}")),
            format!("{}\\unknown", source(PLOT)),
            format!("{}{{", source(PLOT)),
            source(&format!("{PLOT}\n\\draw \\unknown;")),
        ] {
            assert!(
                scan_scientific_source(view(&text)).is_err()
                    || scan_scientific_source(view(&text))
                        .unwrap()
                        .iter()
                        .all(|item| item.kind != ScientificKind::NativePlot),
                "{text}"
            );
        }
    }

    #[test]
    fn native_plot_variable_is_not_an_owned_control_in_neighboring_paths() {
        for neighbor in [r"\draw \x;", r"\draw (\x,0) -- (1,0);"] {
            for plots in [format!("{neighbor}\n{PLOT}"), format!("{PLOT}\n{neighbor}")] {
                let text = source(&plots);
                assert_eq!(
                    scan_scientific_source(view(&text)),
                    Err(ScanRefusal::UnsupportedTeXControl),
                    "{plots}"
                );
            }
        }
        let text = source(&format!("{PLOT}\n{PLOT}"));
        let items = scan_scientific_source(view(&text)).unwrap();
        assert_eq!(items.len(), 2);
        assert!(
            items
                .iter()
                .all(|item| item.kind == ScientificKind::NativePlot)
        );
    }

    #[test]
    fn native_plot_stale_revision_hash_forged_kind_range_and_expected_bytes_are_rejected() {
        let text = source(PLOT);
        let instance = native(&text);
        let changed = text.replace("blue", "cyan");
        assert_eq!(patch(&changed, &instance), Err(EditRefusal::SourceConflict));
        let mut forged = instance.clone();
        forged.revision += 1;
        assert_eq!(patch(&text, &forged), Err(EditRefusal::SourceConflict));
        let mut forged = instance.clone();
        forged.option_range = Some(instance.range.clone());
        assert_eq!(patch(&text, &forged), Err(EditRefusal::SourceConflict));
        let mut forged = instance.clone();
        forged.kind = ScientificKind::AddPlot;
        assert_eq!(patch(&text, &forged), Err(EditRefusal::SourceConflict));
        let mut forged = instance.clone();
        forged.range.start += 1;
        assert_eq!(patch(&text, &forged), Err(EditRefusal::SourceConflict));
        assert_eq!(
            plan_literal_key_edit(LiteralEditRequest {
                view: view(&text),
                instance: &instance,
                key: "samples",
                expected_old: "49",
                replacement: "80",
            }),
            Err(EditRefusal::SourceConflict)
        );
        for replacement in ["0", "1", "4097", "80.0", r"\count", "50"] {
            assert_eq!(
                plan_literal_key_edit(LiteralEditRequest {
                    view: view(&text),
                    instance: &instance,
                    key: "samples",
                    expected_old: "50",
                    replacement,
                }),
                Err(EditRefusal::InvalidLiteral)
            );
        }
    }

    #[test]
    fn native_plot_unicode_crlf_nearby_draws_keep_separate_exact_owners() {
        let text = format!(
            "% Кириллица и α\r\n{}",
            source(&format!(
                "\\draw (0,0) node {{Число 50}};\n{PLOT}\n{}\n\\draw (0,0) -- (2,0);",
                PLOT.replace("samples=50", "samples=60")
            ))
            .replace('\n', "\r\n")
        );
        let items = scan_scientific_source(view(&text)).unwrap();
        assert_eq!(
            items.iter().map(|item| item.kind).collect::<Vec<_>>(),
            [
                ScientificKind::Draw,
                ScientificKind::NativePlot,
                ScientificKind::NativePlot,
                ScientificKind::Draw,
            ]
        );
        let mut changed = text.clone();
        patch(&text, &items[1])
            .unwrap()
            .apply(&mut changed, &mut 17)
            .unwrap();
        assert_eq!(changed, text.replacen("samples=50", "samples=80", 1));
        let mut wrong = items[1].clone();
        wrong.option_range = items[2].option_range.clone();
        assert_eq!(patch(&text, &wrong), Err(EditRefusal::SourceConflict));
    }

    #[test]
    fn pgfplots_axis_variants_recognize_multiline_addplot_and_patch_width() {
        for env in ["semilogyaxis", "loglogaxis", "polaraxis"] {
            let doc = format!(
                "\\begin{{tikzpicture}}\n\\begin{{{env}}}[\n  width=7.5cm,\n  height=4.3cm,\n]\n  \\addplot[thick, blue]\n    table[col sep=comma, x=x, y=y] {{data/curve.csv}};\n\\end{{{env}}}\n\\end{{tikzpicture}}\n"
            );
            let items = scan_scientific_source(view(&doc)).unwrap_or_else(|e| {
                panic!("expected {env} to scan cleanly, got {e:?}");
            });
            assert_eq!(items.len(), 2, "expected Axis + AddPlot for {env}");
            assert_eq!(items[0].kind, ScientificKind::Axis);
            assert_eq!(items[1].kind, ScientificKind::AddPlot);
            assert_eq!(items[1].parent_axis, Some(0));

            let p = plan_literal_key_edit(LiteralEditRequest {
                view: view(&doc),
                instance: &items[0],
                key: "width",
                expected_old: "7.5cm",
                replacement: "9cm",
            })
            .expect("width edit should plan cleanly on axis variant");
            let mut next = doc.clone();
            p.apply(&mut next, &mut 17).unwrap();
            assert_eq!(next, doc.replacen("width=7.5cm", "width=9cm", 1));
        }

        let mismatched = "\\begin{tikzpicture}\n\\begin{semilogyaxis}[width=75mm]\n\\end{axis}\n\\end{tikzpicture}\n";
        assert_eq!(
            scan_scientific_source(view(mismatched)),
            Err(ScanRefusal::UnbalancedSource)
        );
        let orphan_end = "\\begin{tikzpicture}\n\\end{loglogaxis}\n\\end{tikzpicture}\n";
        assert_eq!(
            scan_scientific_source(view(orphan_end)),
            Err(ScanRefusal::UnbalancedSource)
        );
    }
}

#[cfg(test)]
mod general_native_plot_tests {
    use super::*;

    fn view(text: &str) -> SourceView<'_> {
        SourceView { text, revision: 42 }
    }

    #[test]
    fn scans_expression_coordinates_file_and_table_plots() {
        let doc = "\
\\begin{tikzpicture}
  \\draw[thick, red] plot[domain=-2:2, samples=80, variable=\\t, smooth] (\\t, {sin(\\t r)});
  \\path[blue] (0,0) -- plot coordinates {(0,0) (1,2) (2,1)};
  \\draw[dashed] plot[smooth] file {data/curve.dat};
  \\draw plot table[x=a, y=b] {data/points.csv};
  \\draw plot[domain=0:2*pi, samples=40] function {cos(x)};
\\end{tikzpicture}
";
        let plots = scan_general_native_plots(view(doc));
        assert_eq!(plots.len(), 5);

        assert_eq!(plots[0].mode, GeneralNativePlotMode::Expression);
        assert_eq!(plots[0].domain.as_deref(), Some("-2:2"));
        assert_eq!(plots[0].samples, Some(80));
        assert_eq!(plots[0].variable.as_deref(), Some("\\t"));
        assert!(plots[0].smooth);
        assert_eq!(
            &doc[plots[0].draw_option_range.clone().unwrap()],
            "thick, red"
        );
        assert_eq!(&doc[plots[0].body_range.clone()], "(\\t, {sin(\\t r)})");
        assert_eq!(plots[0].revision, 42);

        assert_eq!(plots[1].mode, GeneralNativePlotMode::Coordinates);
        assert_eq!(
            &doc[plots[1].body_range.clone()],
            "coordinates {(0,0) (1,2) (2,1)}"
        );

        assert_eq!(plots[2].mode, GeneralNativePlotMode::File);
        assert!(plots[2].smooth);
        assert_eq!(&doc[plots[2].body_range.clone()], "file {data/curve.dat}");

        assert_eq!(plots[3].mode, GeneralNativePlotMode::Table);
        assert_eq!(
            &doc[plots[3].body_range.clone()],
            "table[x=a, y=b] {data/points.csv}"
        );

        assert_eq!(plots[4].mode, GeneralNativePlotMode::Expression);
        assert_eq!(plots[4].domain.as_deref(), Some("0:2*pi"));
        assert_eq!(plots[4].samples, Some(40));
    }

    #[test]
    fn rejects_unsafe_ambiguous_or_non_code_plot_occurrences() {
        let doc = "\
% \\draw plot[domain=0:1, samples=10] (\\x, {\\x});
\\newcommand{\\fake}{\\draw plot[domain=0:1, samples=10] (\\x, {\\x});}
\\begin{verbatim}
\\draw plot[domain=0:1, samples=10] (\\x, {\\x});
\\end{verbatim}
\\begin{tikzpicture}
  \\draw (0,0) node {plot coordinates {(0,0)}};
  \\draw plot[domain=2:-2, samples=10] (\\x, {\\x});
  \\draw plot[samples=10, samples=20] (\\x, {\\x});
  \\draw plot[samples=10, samples at={0,1}] (\\x, {\\x});
  \\draw plot[samples=5000] (\\x, {\\x});
  \\draw plot[execute at begin plot={\\relax}] (\\x, {\\x});
  \\draw plot[/.cd] (\\x, {\\x});
  \\draw plot[domain=0:1] (\\x, {\\write18{id}});
  \\draw plot[domain=0:1, samples=12] (\\x, {\\x^2});
\\end{tikzpicture}
";
        let plots = scan_general_native_plots(view(doc));
        assert_eq!(plots.len(), 1);
        assert_eq!(plots[0].samples, Some(12));
        assert_eq!(plots[0].domain.as_deref(), Some("0:1"));
    }
}
