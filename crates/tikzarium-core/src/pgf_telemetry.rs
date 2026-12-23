//! Non-mutating PGF/TikZ/PGFPlots compile-time telemetry prelude and `.log` parser.
//!
//! Emits compact `TZP:` records via TeX log stream `-1` (`\wlog` and deferred `\write-1`)
//! so zero `\newwrite` output streams are consumed and user sources are never modified.
//! All measurements run inside `pgfinterruptboundingbox` with zero-sized boxes to preserve
//! exact PDF bounding boxes and page layout.

use crate::pdf_geom::PdfPageBoxBp;
use std::collections::BTreeMap;

/// TeX points per centimetre (`72.27 pt = 1 in = 2.54 cm`).
pub const TEX_PT_PER_CM: f64 = 72.27 / 2.54;
/// PDF Big Points per centimetre (`72 bp = 1 in = 2.54 cm`).
pub const PDF_BP_PER_CM: f64 = 72.0 / 2.54;
/// Scaled points (`sp`) per PDF Big Point (`65536 sp = 1 TeX pt`).
pub const SP_PER_BP: f64 = 65536.0 * (72.27 / 72.0);
/// Hard cap on emitted/parsed telemetry records per kind.
pub const MAX_TELEMETRY_RECORDS: usize = 4096;

const MAX_NODE_NAME_CHARS: usize = 128;
const MAX_SHAPE_CHARS: usize = 64;
const MAX_ANCHOR_CHARS: usize = 64;
const MAX_MODE_CHARS: usize = 32;

/// Named node anchor coordinate in TikZ centimetres.
#[derive(Clone, Debug, PartialEq)]
pub struct PgfAnchorCm {
    pub name: String,
    pub x_cm: f64,
    pub y_cm: f64,
}

/// Telemetry record for a single named PGF/TikZ node.
#[derive(Clone, Debug, PartialEq)]
pub struct PgfNodeTelemetry {
    pub pic_idx: usize,
    pub name: String,
    pub shape: String,
    pub line: usize,
    pub cx_cm: f64,
    pub cy_cm: f64,
    pub min_x_cm: f64,
    pub min_y_cm: f64,
    pub max_x_cm: f64,
    pub max_y_cm: f64,
    pub anchors: Vec<PgfAnchorCm>,
}

/// Telemetry record for a single PGFPlots axis box.
#[derive(Clone, Debug, PartialEq)]
pub struct PgfAxisTelemetry {
    pub pic_idx: usize,
    pub axis_idx: usize,
    pub sw_x_cm: f64,
    pub sw_y_cm: f64,
    pub ne_x_cm: f64,
    pub ne_y_cm: f64,
    pub xmin: Option<f64>,
    pub xmax: Option<f64>,
    pub ymin: Option<f64>,
    pub ymax: Option<f64>,
    pub xmode: String,
    pub ymode: String,
}

/// Telemetry record for a `tikzpicture` bounding box and shipout origin.
#[derive(Clone, Debug, PartialEq)]
pub struct PgfPictureTelemetry {
    pub pic_idx: usize,
    pub page: Option<usize>,
    pub min_x_cm: f64,
    pub min_y_cm: f64,
    pub max_x_cm: f64,
    pub max_y_cm: f64,
    pub origin_x_sp: Option<f64>,
    pub origin_y_sp: Option<f64>,
}

/// Aggregated non-mutating telemetry snapshot extracted from a single compile log.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PgfTelemetrySnapshot {
    pub pictures: Vec<PgfPictureTelemetry>,
    pub nodes: Vec<PgfNodeTelemetry>,
    pub axes: Vec<PgfAxisTelemetry>,
    pub underlay_bounds_cm: Option<[f64; 4]>,
}

/// Pure LaTeX/PGF 3.x prelude injected via a 2-line driver strictly in a temp directory.
///
/// Design invariants:
/// - Every line ends with `%` (no stray tokens before `\documentclass`).
/// - Uses `\wlog{...}` / deferred `\write-1{...}` only (zero `\newwrite` allocation).
/// - Neutralizes `\tikzexternalize` under `-no-shell-escape`.
/// - Wraps `\pgfmultipartnode` (4-arg PGF 3.x signature) only when `pgf` is loaded.
/// - Emits compact lines (< 64 chars for numeric rows) to prevent TeX 79-column log wrapping.
/// - Zero bounding-box or layout impact (`pgfinterruptboundingbox` + 0x0x0 `\tz@box`).
pub const PGF_TELEMETRY_PRELUDE_TEX: &str = r"\ifdefined\tikzexternaldisable\tikzexternaldisable\fi%
\makeatletter%
\newcount\tz@pic@idx%
\newcount\tz@node@idx%
\newcount\tz@ax@idx%
\newbox\tz@box%
\let\tz@orig@pgfmultipartnode\relax%
\def\tz@emit@anc#1#2#3{%
  \ifcsname pgf@anchor@#3@#2\endcsname%
    \pgfpointanchor{#1}{#2}%
    \wlog{TZP:A|\tz@id|\detokenize{#2}|\strip@pt\pgf@x|\strip@pt\pgf@y}%
  \fi%
}%
\def\tz@record@node#1#2{%
  \if\relax\detokenize{#2}\relax\else%
    \ifnum\tz@node@idx<4096\relax%
      \ifcsname pgf@sh@ns@#2\endcsname%
        \begingroup%
        \edef\tz@sx{\the\pgf@x}%
        \edef\tz@sy{\the\pgf@y}%
        \edef\tz@ln{\the\inputlineno}%
        \edef\tz@shp{\csname pgf@sh@ns@#2\endcsname}%
        \edef\tz@nm{#2}%
        \pgftransformreset%
        \begin{pgfinterruptboundingbox}%
        \global\advance\tz@node@idx\@ne%
        \edef\tz@id{\the\tz@node@idx}%
        \edef\tz@px{\the\tz@pic@idx}%
        \wlog{TZP:N|\tz@px|\tz@id|\tz@ln}%
        \wlog{TZP:NS|\tz@id|\detokenize\expandafter{\tz@shp}}%
        \wlog{TZP:NM|\tz@id|\detokenize\expandafter{\tz@nm}}%
        \ifcsname pgf@anchor@\tz@shp @center\endcsname%
          \pgfpointanchor{#2}{center}%
          \wlog{TZP:C|\tz@id|\strip@pt\pgf@x|\strip@pt\pgf@y}%
        \fi%
        \tz@emit@anc{#2}{north}{\tz@shp}%
        \tz@emit@anc{#2}{south}{\tz@shp}%
        \tz@emit@anc{#2}{east}{\tz@shp}%
        \tz@emit@anc{#2}{west}{\tz@shp}%
        \tz@emit@anc{#2}{north east}{\tz@shp}%
        \tz@emit@anc{#2}{north west}{\tz@shp}%
        \tz@emit@anc{#2}{south east}{\tz@shp}%
        \tz@emit@anc{#2}{south west}{\tz@shp}%
        \tz@emit@anc{#2}{in 1}{\tz@shp}%
        \tz@emit@anc{#2}{in 2}{\tz@shp}%
        \tz@emit@anc{#2}{out}{\tz@shp}%
        \tz@emit@anc{#2}{+}{\tz@shp}%
        \tz@emit@anc{#2}{-}{\tz@shp}%
        \tz@emit@anc{#2}{B}{\tz@shp}%
        \tz@emit@anc{#2}{C}{\tz@shp}%
        \tz@emit@anc{#2}{E}{\tz@shp}%
        \tz@emit@anc{#2}{G}{\tz@shp}%
        \tz@emit@anc{#2}{D}{\tz@shp}%
        \tz@emit@anc{#2}{S}{\tz@shp}%
        \end{pgfinterruptboundingbox}%
        \global\pgf@x=\tz@sx\relax%
        \global\pgf@y=\tz@sy\relax%
        \endgroup%
      \fi%
    \fi%
  \fi%
}%
\def\tz@emit@origin{%
  \ifdefined\pdfsavepos%
    \pgftext[at=\pgfpointorigin,left,base]{%
      \setbox\tz@box=\hbox to 0pt{%
        \pdfsavepos%
        \edef\tz@tmp{\noexpand\write-1{TZP:O|\the\tz@pic@idx|%
          \noexpand\the\noexpand\c@page|%
          \noexpand\the\noexpand\pdflastxpos|%
          \noexpand\the\noexpand\pdflastypos}}%
        \tz@tmp%
        \hss}%
      \wd\tz@box=0pt\ht\tz@box=0pt\dp\tz@box=0pt\box\tz@box}%
  \else\ifdefined\savepos%
    \pgftext[at=\pgfpointorigin,left,base]{%
      \setbox\tz@box=\hbox to 0pt{%
        \savepos%
        \edef\tz@tmp{\noexpand\write-1{TZP:O|\the\tz@pic@idx|%
          \noexpand\the\noexpand\c@page|%
          \noexpand\the\noexpand\lastxpos|%
          \noexpand\the\noexpand\lastypos}}%
        \tz@tmp%
        \hss}%
      \wd\tz@box=0pt\ht\tz@box=0pt\dp\tz@box=0pt\box\tz@box}%
  \fi\fi%
}%
\AtBeginDocument{%
  \ifdefined\tikzexternaldisable\tikzexternaldisable\fi%
  \@ifpackageloaded{pgf}{%
    \ifdefined\pgfmultipartnode%
      \let\tz@orig@pgfmultipartnode\pgfmultipartnode%
      \long\def\pgfmultipartnode#1#2#3#4{%
        \tz@orig@pgfmultipartnode{#1}{#2}{#3}{#4}%
        \tz@record@node{#1}{#3}%
      }%
    \fi%
    \@ifpackageloaded{tikz}{%
      \tikzset{every picture/.append style={execute at end picture={%
        \ifnum\tz@pic@idx<4096\relax%
          \begingroup%
          \ifdim\pgf@picminx<\pgf@picmaxx%
            \ifdim\pgf@picminy<\pgf@picmaxy%
              \edef\tz@mnxd{\the\pgf@picminx}%
              \edef\tz@mnyd{\the\pgf@picminy}%
              \edef\tz@mnxp{\strip@pt\pgf@picminx}%
              \edef\tz@mnyp{\strip@pt\pgf@picminy}%
              \edef\tz@mxxp{\strip@pt\pgf@picmaxx}%
              \edef\tz@mxyp{\strip@pt\pgf@picmaxy}%
              \begin{pgfinterruptboundingbox}%
              \pgftransformreset%
              \wlog{TZP:P0|\the\tz@pic@idx|\tz@mnxp|\tz@mnyp}%
              \wlog{TZP:P1|\the\tz@pic@idx|\tz@mxxp|\tz@mxyp}%
              \tz@emit@origin%
              \end{pgfinterruptboundingbox}%
            \fi%
          \fi%
          \endgroup%
          \global\advance\tz@pic@idx\@ne%
        \fi%
      }}}%
    }{}%
    \@ifpackageloaded{pgfplots}{%
      \pgfplotsset{after end axis/.append code={%
        \ifnum\tz@ax@idx<4096\relax%
          \begingroup%
          \pgftransformreset%
          \begin{pgfinterruptboundingbox}%
          \global\advance\tz@ax@idx\@ne%
          \edef\tz@ax@s{\the\tz@ax@idx}%
          \edef\tz@px@s{\the\tz@pic@idx}%
          \ifcsname pgf@sh@ns@current axis\endcsname%
            \pgfpointanchor{current axis}{south west}%
            \wlog{TZP:X0|\tz@px@s|\tz@ax@s|\strip@pt\pgf@x|\strip@pt\pgf@y}%
            \pgfpointanchor{current axis}{north east}%
            \wlog{TZP:X1|\tz@ax@s|\strip@pt\pgf@x|\strip@pt\pgf@y}%
          \fi%
          \edef\tz@xmn{\pgfkeysvalueof{/pgfplots/xmin}}%
          \edef\tz@xmx{\pgfkeysvalueof{/pgfplots/xmax}}%
          \edef\tz@ymn{\pgfkeysvalueof{/pgfplots/ymin}}%
          \edef\tz@ymx{\pgfkeysvalueof{/pgfplots/ymax}}%
          \edef\tz@xm{\pgfkeysvalueof{/pgfplots/xmode}}%
          \edef\tz@ym{\pgfkeysvalueof{/pgfplots/ymode}}%
          \wlog{TZP:XL0|\tz@ax@s|\tz@xmn|\tz@xmx|\tz@xm}%
          \wlog{TZP:XL1|\tz@ax@s|\tz@ymn|\tz@ymx|\tz@ym}%
          \end{pgfinterruptboundingbox}%
          \endgroup%
        \fi%
      }}%
    }{}%
  }{}%
}%
\makeatother%
";

/// Validate a filename for safe inclusion inside `\input{...}%`.
#[must_use]
pub fn is_safe_tex_input_filename(name: &str) -> bool {
    if name.is_empty() || name.len() > 240 {
        return false;
    }
    let mut brace_depth = 0i32;
    for ch in name.chars() {
        if ch.is_control()
            || matches!(
                ch,
                '%' | '#' | '\\' | '"' | '\0' | '\r' | '\n' | '$' | '&' | '^' | '~'
            )
        {
            return false;
        }
        match ch {
            '{' => brace_depth += 1,
            '}' => {
                brace_depth -= 1;
                if brace_depth < 0 {
                    return false;
                }
            }
            _ => {}
        }
    }
    brace_depth == 0
}

/// Build the 2-line TeX driver loading the telemetry prelude followed by the target file.
/// Returns `None` if either filename fails safety validation.
#[must_use]
pub fn build_driver_tex(prelude_filename: &str, target_tex_filename: &str) -> Option<String> {
    if !is_safe_tex_input_filename(prelude_filename)
        || !is_safe_tex_input_filename(target_tex_filename)
    {
        return None;
    }
    Some(format!(
        "\\input{{{prelude_filename}}}%\n\\input{{{target_tex_filename}}}%\n"
    ))
}

fn parse_finite(s: &str) -> Option<f64> {
    let val = s.trim().parse::<f64>().ok()?;
    val.is_finite().then_some(val)
}

fn tex_pt_to_cm(pt: f64) -> Option<f64> {
    let cm = pt / TEX_PT_PER_CM;
    cm.is_finite().then_some(cm)
}

fn sanitize_node_name(raw: &str) -> Option<String> {
    if raw.is_empty() || raw.len() > MAX_NODE_NAME_CHARS {
        return None;
    }
    if raw
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '|')
    {
        return None;
    }
    Some(raw.to_owned())
}

fn sanitize_label(raw: &str, max_len: usize) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > max_len {
        return None;
    }
    if trimmed.chars().any(|c| c.is_control() || c == '|') {
        return None;
    }
    Some(trimmed.to_owned())
}

#[derive(Default)]
struct NodeBuilder {
    pic_idx: usize,
    name: Option<String>,
    shape: String,
    line: usize,
    center: Option<(f64, f64)>,
    explicit_bbox: Option<(f64, f64, f64, f64)>,
    anchors: Vec<PgfAnchorCm>,
}

#[derive(Default)]
struct AxisBuilder {
    pic_idx: usize,
    sw: Option<(f64, f64)>,
    ne: Option<(f64, f64)>,
    xmin: Option<f64>,
    xmax: Option<f64>,
    ymin: Option<f64>,
    ymax: Option<f64>,
    xmode: String,
    ymode: String,
}

#[derive(Default)]
struct PicBuilder {
    page: Option<usize>,
    min_xy: Option<(f64, f64)>,
    max_xy: Option<(f64, f64)>,
    origin_sp: Option<(f64, f64)>,
}

fn insert_pic_slot(
    pics: &mut BTreeMap<usize, PicBuilder>,
    pic_idx: usize,
) -> Option<&mut PicBuilder> {
    if !pics.contains_key(&pic_idx) && pics.len() >= MAX_TELEMETRY_RECORDS {
        return None;
    }
    Some(pics.entry(pic_idx).or_default())
}

fn insert_node_slot(
    nodes: &mut BTreeMap<usize, NodeBuilder>,
    id: usize,
) -> Option<&mut NodeBuilder> {
    if !nodes.contains_key(&id) && nodes.len() >= MAX_TELEMETRY_RECORDS {
        return None;
    }
    Some(nodes.entry(id).or_default())
}

fn insert_axis_slot(
    axes: &mut BTreeMap<usize, AxisBuilder>,
    id: usize,
) -> Option<&mut AxisBuilder> {
    if !axes.contains_key(&id) && axes.len() >= MAX_TELEMETRY_RECORDS {
        return None;
    }
    Some(axes.entry(id).or_default())
}

fn compute_underlay_bounds_cm(
    pictures: &[PgfPictureTelemetry],
    page_box: Option<PdfPageBoxBp>,
) -> Option<[f64; 4]> {
    let pb = page_box?;
    let pic = pictures
        .iter()
        .find(|p| p.page == Some(1) && p.origin_x_sp.is_some() && p.origin_y_sp.is_some())?;
    let ox_sp = pic.origin_x_sp?;
    let oy_sp = pic.origin_y_sp?;
    // `TZP:O` records the PDF page position (in scaled points) of TikZ coordinate `(0, 0)`.
    let sheet_min_x_cm = -(ox_sp / SP_PER_BP) / PDF_BP_PER_CM;
    let sheet_min_y_cm = -(oy_sp / SP_PER_BP) / PDF_BP_PER_CM;
    let sheet_max_x_cm = sheet_min_x_cm + pb.width_bp / PDF_BP_PER_CM;
    let sheet_max_y_cm = sheet_min_y_cm + pb.height_bp / PDF_BP_PER_CM;
    let bounds = [
        sheet_min_x_cm,
        sheet_min_y_cm,
        sheet_max_x_cm,
        sheet_max_y_cm,
    ];
    if bounds.iter().all(|v| v.is_finite())
        && (sheet_max_x_cm - sheet_min_x_cm) > 0.01
        && (sheet_max_y_cm - sheet_min_y_cm) > 0.01
    {
        Some(bounds)
    } else {
        None
    }
}

/// Parse `TZP:` telemetry records from a TeX `.log` file.
///
/// Accepts both compact multi-line records emitted by [`PGF_TELEMETRY_PRELUDE_TEX`]
/// (`TZP:P0`/`P1`, `TZP:N`/`NS`/`NM`, `TZP:C`/`B0`/`B1`, `TZP:X0`/`X1`, `TZP:XL0`/`XL1`)
/// and single-line forms (`TZP:P`, `TZP:N` with 6 fields, `TZP:B`, `TZP:X`, `TZP:XL`).
/// Malformed, non-finite, or excessive records are safely ignored.
#[must_use]
pub fn parse_pgf_telemetry_from_log(
    log: &str,
    page_box: Option<PdfPageBoxBp>,
) -> PgfTelemetrySnapshot {
    let mut pic_map: BTreeMap<usize, PicBuilder> = BTreeMap::new();
    let mut node_map: BTreeMap<usize, NodeBuilder> = BTreeMap::new();
    let mut axis_map: BTreeMap<usize, AxisBuilder> = BTreeMap::new();

    for raw_line in log.lines() {
        let line = raw_line.trim_end_matches('\r');
        let Some(payload) = line.strip_prefix("TZP:") else {
            continue;
        };
        let parts: Vec<&str> = payload.split('|').collect();
        let Some(&tag) = parts.first() else {
            continue;
        };
        match tag {
            "P" if parts.len() == 6 => {
                if let (Ok(pic_idx), Some(mnx), Some(mny), Some(mxx), Some(mxy)) = (
                    parts[1].parse::<usize>(),
                    parse_finite(parts[2]).and_then(tex_pt_to_cm),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                    parse_finite(parts[4]).and_then(tex_pt_to_cm),
                    parse_finite(parts[5]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_pic_slot(&mut pic_map, pic_idx)
                {
                    slot.min_xy = Some((mnx, mny));
                    slot.max_xy = Some((mxx, mxy));
                }
            }
            "P0" if parts.len() == 4 => {
                if let (Ok(pic_idx), Some(mnx), Some(mny)) = (
                    parts[1].parse::<usize>(),
                    parse_finite(parts[2]).and_then(tex_pt_to_cm),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_pic_slot(&mut pic_map, pic_idx)
                {
                    slot.min_xy = Some((mnx, mny));
                }
            }
            "P1" if parts.len() == 4 => {
                if let (Ok(pic_idx), Some(mxx), Some(mxy)) = (
                    parts[1].parse::<usize>(),
                    parse_finite(parts[2]).and_then(tex_pt_to_cm),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_pic_slot(&mut pic_map, pic_idx)
                {
                    slot.max_xy = Some((mxx, mxy));
                }
            }
            "O" if parts.len() == 5 => {
                if let (Ok(pic_idx), Ok(page), Some(ox), Some(oy)) = (
                    parts[1].parse::<usize>(),
                    parts[2].parse::<usize>(),
                    parse_finite(parts[3]),
                    parse_finite(parts[4]),
                ) && let Some(slot) = insert_pic_slot(&mut pic_map, pic_idx)
                {
                    slot.page = Some(page);
                    slot.origin_sp = Some((ox, oy));
                }
            }
            "N" if parts.len() == 6 => {
                if let (Ok(pic_idx), Ok(id), Ok(src_line), Some(name)) = (
                    parts[1].parse::<usize>(),
                    parts[2].parse::<usize>(),
                    parts[3].parse::<usize>(),
                    sanitize_node_name(parts[5]),
                ) && let Some(slot) = insert_node_slot(&mut node_map, id)
                {
                    slot.pic_idx = pic_idx;
                    slot.line = src_line;
                    slot.shape = sanitize_label(parts[4], MAX_SHAPE_CHARS).unwrap_or_default();
                    slot.name = Some(name);
                }
            }
            "N" if parts.len() == 4 => {
                if let (Ok(pic_idx), Ok(id), Ok(src_line)) = (
                    parts[1].parse::<usize>(),
                    parts[2].parse::<usize>(),
                    parts[3].parse::<usize>(),
                ) && let Some(slot) = insert_node_slot(&mut node_map, id)
                {
                    slot.pic_idx = pic_idx;
                    slot.line = src_line;
                }
            }
            "NS" if parts.len() == 3 => {
                if let Ok(id) = parts[1].parse::<usize>()
                    && let Some(slot) = insert_node_slot(&mut node_map, id)
                {
                    slot.shape = sanitize_label(parts[2], MAX_SHAPE_CHARS).unwrap_or_default();
                }
            }
            "NM" if parts.len() == 3 => {
                if let (Ok(id), Some(name)) =
                    (parts[1].parse::<usize>(), sanitize_node_name(parts[2]))
                    && let Some(slot) = insert_node_slot(&mut node_map, id)
                {
                    slot.name = Some(name);
                }
            }
            "C" if parts.len() == 4 => {
                if let (Ok(id), Some(cx), Some(cy)) = (
                    parts[1].parse::<usize>(),
                    parse_finite(parts[2]).and_then(tex_pt_to_cm),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_node_slot(&mut node_map, id)
                {
                    slot.center = Some((cx, cy));
                }
            }
            "B" if parts.len() == 8 => {
                if let (Ok(id), Some(cx), Some(cy), Some(mnx), Some(mny), Some(mxx), Some(mxy)) = (
                    parts[1].parse::<usize>(),
                    parse_finite(parts[2]).and_then(tex_pt_to_cm),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                    parse_finite(parts[4]).and_then(tex_pt_to_cm),
                    parse_finite(parts[5]).and_then(tex_pt_to_cm),
                    parse_finite(parts[6]).and_then(tex_pt_to_cm),
                    parse_finite(parts[7]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_node_slot(&mut node_map, id)
                {
                    slot.center = Some((cx, cy));
                    slot.explicit_bbox =
                        Some((mnx.min(mxx), mny.min(mxy), mnx.max(mxx), mny.max(mxy)));
                }
            }
            "A" if parts.len() == 5 => {
                if let (Ok(id), Some(anc_name), Some(x_cm), Some(y_cm)) = (
                    parts[1].parse::<usize>(),
                    sanitize_label(parts[2], MAX_ANCHOR_CHARS),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                    parse_finite(parts[4]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_node_slot(&mut node_map, id)
                    && slot.anchors.len() < 32
                {
                    slot.anchors.push(PgfAnchorCm {
                        name: anc_name,
                        x_cm,
                        y_cm,
                    });
                }
            }
            "X" if parts.len() == 7 => {
                if let (Ok(pic_idx), Ok(ax_id), Some(swx), Some(swy), Some(nex), Some(ney)) = (
                    parts[1].parse::<usize>(),
                    parts[2].parse::<usize>(),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                    parse_finite(parts[4]).and_then(tex_pt_to_cm),
                    parse_finite(parts[5]).and_then(tex_pt_to_cm),
                    parse_finite(parts[6]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_axis_slot(&mut axis_map, ax_id)
                {
                    slot.pic_idx = pic_idx;
                    slot.sw = Some((swx, swy));
                    slot.ne = Some((nex, ney));
                }
            }
            "X0" if parts.len() == 5 => {
                if let (Ok(pic_idx), Ok(ax_id), Some(swx), Some(swy)) = (
                    parts[1].parse::<usize>(),
                    parts[2].parse::<usize>(),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                    parse_finite(parts[4]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_axis_slot(&mut axis_map, ax_id)
                {
                    slot.pic_idx = pic_idx;
                    slot.sw = Some((swx, swy));
                }
            }
            "X1" if parts.len() == 4 => {
                if let (Ok(ax_id), Some(nex), Some(ney)) = (
                    parts[1].parse::<usize>(),
                    parse_finite(parts[2]).and_then(tex_pt_to_cm),
                    parse_finite(parts[3]).and_then(tex_pt_to_cm),
                ) && let Some(slot) = insert_axis_slot(&mut axis_map, ax_id)
                {
                    slot.ne = Some((nex, ney));
                }
            }
            "XL" if parts.len() == 8 => {
                if let Ok(ax_id) = parts[1].parse::<usize>()
                    && let Some(slot) = insert_axis_slot(&mut axis_map, ax_id)
                {
                    slot.xmin = parse_finite(parts[2]);
                    slot.xmax = parse_finite(parts[3]);
                    slot.ymin = parse_finite(parts[4]);
                    slot.ymax = parse_finite(parts[5]);
                    slot.xmode = sanitize_label(parts[6], MAX_MODE_CHARS)
                        .unwrap_or_else(|| "linear".to_owned());
                    slot.ymode = sanitize_label(parts[7], MAX_MODE_CHARS)
                        .unwrap_or_else(|| "linear".to_owned());
                }
            }
            "XL0" if parts.len() == 5 => {
                if let Ok(ax_id) = parts[1].parse::<usize>()
                    && let Some(slot) = insert_axis_slot(&mut axis_map, ax_id)
                {
                    slot.xmin = parse_finite(parts[2]);
                    slot.xmax = parse_finite(parts[3]);
                    slot.xmode = sanitize_label(parts[4], MAX_MODE_CHARS)
                        .unwrap_or_else(|| "linear".to_owned());
                }
            }
            "XL1" if parts.len() == 5 => {
                if let Ok(ax_id) = parts[1].parse::<usize>()
                    && let Some(slot) = insert_axis_slot(&mut axis_map, ax_id)
                {
                    slot.ymin = parse_finite(parts[2]);
                    slot.ymax = parse_finite(parts[3]);
                    slot.ymode = sanitize_label(parts[4], MAX_MODE_CHARS)
                        .unwrap_or_else(|| "linear".to_owned());
                }
            }
            _ => {}
        }
    }

    let pictures: Vec<PgfPictureTelemetry> = pic_map
        .into_iter()
        .filter_map(|(pic_idx, b)| {
            let (min_x_cm, min_y_cm) = b.min_xy?;
            let (max_x_cm, max_y_cm) = b.max_xy?;
            Some(PgfPictureTelemetry {
                pic_idx,
                page: b.page,
                min_x_cm: min_x_cm.min(max_x_cm),
                min_y_cm: min_y_cm.min(max_y_cm),
                max_x_cm: min_x_cm.max(max_x_cm),
                max_y_cm: min_y_cm.max(max_y_cm),
                origin_x_sp: b.origin_sp.map(|(x, _)| x),
                origin_y_sp: b.origin_sp.map(|(_, y)| y),
            })
        })
        .collect();

    let mut nodes: Vec<(usize, PgfNodeTelemetry)> = node_map
        .into_iter()
        .filter_map(|(id, b)| {
            let name = b.name?;
            let (cx_cm, cy_cm, min_x_cm, min_y_cm, max_x_cm, max_y_cm) =
                if let Some((mnx, mny, mxx, mxy)) = b.explicit_bbox {
                    let (cx, cy) = b.center.unwrap_or(((mnx + mxx) * 0.5, (mny + mxy) * 0.5));
                    (cx, cy, mnx, mny, mxx, mxy)
                } else {
                    let (cx, cy) = b
                        .center
                        .or_else(|| b.anchors.first().map(|a| (a.x_cm, a.y_cm)))?;
                    let mut mnx = cx;
                    let mut mny = cy;
                    let mut mxx = cx;
                    let mut mxy = cy;
                    for anc in &b.anchors {
                        mnx = mnx.min(anc.x_cm);
                        mny = mny.min(anc.y_cm);
                        mxx = mxx.max(anc.x_cm);
                        mxy = mxy.max(anc.y_cm);
                    }
                    (cx, cy, mnx, mny, mxx, mxy)
                };
            Some((
                id,
                PgfNodeTelemetry {
                    pic_idx: b.pic_idx,
                    name,
                    shape: b.shape,
                    line: b.line,
                    cx_cm,
                    cy_cm,
                    min_x_cm,
                    min_y_cm,
                    max_x_cm,
                    max_y_cm,
                    anchors: b.anchors,
                },
            ))
        })
        .collect();
    nodes.sort_by_key(|(id, n)| (n.pic_idx, *id));
    let nodes: Vec<PgfNodeTelemetry> = nodes.into_iter().map(|(_, n)| n).collect();

    let mut axes: Vec<PgfAxisTelemetry> = axis_map
        .into_iter()
        .filter_map(|(axis_idx, b)| {
            let (sw_x_cm, sw_y_cm) = b.sw?;
            let (ne_x_cm, ne_y_cm) = b.ne?;
            Some(PgfAxisTelemetry {
                pic_idx: b.pic_idx,
                axis_idx,
                sw_x_cm,
                sw_y_cm,
                ne_x_cm,
                ne_y_cm,
                xmin: b.xmin,
                xmax: b.xmax,
                ymin: b.ymin,
                ymax: b.ymax,
                xmode: if b.xmode.is_empty() {
                    "linear".to_owned()
                } else {
                    b.xmode
                },
                ymode: if b.ymode.is_empty() {
                    "linear".to_owned()
                } else {
                    b.ymode
                },
            })
        })
        .collect();
    axes.sort_by_key(|a| (a.pic_idx, a.axis_idx));

    let underlay_bounds_cm = compute_underlay_bounds_cm(&pictures, page_box);

    PgfTelemetrySnapshot {
        pictures,
        nodes,
        axes,
        underlay_bounds_cm,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_split_and_single_line_records_with_tex_pt_and_pdf_bp_border_math() {
        // Picture spans [-2cm, 4cm] x [-1cm, 3cm] in TeX pt (6cm x 4cm).
        // standalone border = 6 TeX pt on every side.
        let min_x_pt = -2.0 * TEX_PT_PER_CM;
        let min_y_pt = -TEX_PT_PER_CM;
        let max_x_pt = 4.0 * TEX_PT_PER_CM;
        let max_y_pt = 3.0 * TEX_PT_PER_CM;
        let border_pt = 6.0;
        let origin_x_sp = (-min_x_pt + border_pt) * 65536.0;
        let origin_y_sp = (-min_y_pt + border_pt) * 65536.0;
        let page_w_bp = (max_x_pt - min_x_pt + 2.0 * border_pt) * (72.0 / 72.27);
        let page_h_bp = (max_y_pt - min_y_pt + 2.0 * border_pt) * (72.0 / 72.27);
        let page_box = PdfPageBoxBp {
            llx: 0.0,
            lly: 0.0,
            urx: page_w_bp,
            ury: page_h_bp,
            width_bp: page_w_bp,
            height_bp: page_h_bp,
        };

        let log = format!(
            "This is XeTeX\n\
             TZP:P0|0|{min_x_pt:.5}|{min_y_pt:.5}\n\
             TZP:P1|0|{max_x_pt:.5}|{max_y_pt:.5}\n\
             TZP:O|0|1|{origin_x_sp:.0}|{origin_y_sp:.0}\n\
             TZP:N|0|1|12\n\
             TZP:NS|1|rectangle\n\
             TZP:NM|1|node_a\n\
             TZP:C|1|0|{y_one:.5}\n\
             TZP:A|1|north|0|{y_north:.5}\n\
             TZP:A|1|south|0|{y_south:.5}\n\
             TZP:A|1|west|{x_west:.5}|{y_one:.5}\n\
             TZP:A|1|east|{x_east:.5}|{y_one:.5}\n\
             TZP:A|1|north east|{x_east:.5}|{y_north:.5}\n\
             TZP:X0|0|1|0|0\n\
             TZP:X1|1|{ax_w:.5}|{ax_h:.5}\n\
             TZP:XL0|1|-1.5|4.5|linear\n\
             TZP:XL1|1|0|100|log\n",
            y_one = 1.0 * TEX_PT_PER_CM,
            y_north = 1.5 * TEX_PT_PER_CM,
            y_south = 0.5 * TEX_PT_PER_CM,
            x_west = -TEX_PT_PER_CM,
            x_east = 1.0 * TEX_PT_PER_CM,
            ax_w = 5.0 * TEX_PT_PER_CM,
            ax_h = 3.0 * TEX_PT_PER_CM,
        );

        let snap = parse_pgf_telemetry_from_log(&log, Some(page_box));
        assert_eq!(snap.pictures.len(), 1);
        assert_eq!(snap.nodes.len(), 1);
        assert_eq!(snap.axes.len(), 1);

        let border_cm = border_pt / TEX_PT_PER_CM;
        let bounds = snap.underlay_bounds_cm.expect("expected underlay bounds");
        assert!((bounds[0] - (-2.0 - border_cm)).abs() < 1e-4);
        assert!((bounds[1] - (-1.0 - border_cm)).abs() < 1e-4);
        assert!((bounds[2] - (4.0 + border_cm)).abs() < 1e-4);
        assert!((bounds[3] - (3.0 + border_cm)).abs() < 1e-4);

        let n = &snap.nodes[0];
        assert_eq!(n.name, "node_a");
        assert_eq!(n.shape, "rectangle");
        assert_eq!(n.line, 12);
        assert!((n.cx_cm - 0.0).abs() < 1e-4);
        assert!((n.cy_cm - 1.0).abs() < 1e-4);
        assert!((n.min_x_cm - (-1.0)).abs() < 1e-4);
        assert!((n.max_x_cm - 1.0).abs() < 1e-4);
        assert!((n.min_y_cm - 0.5).abs() < 1e-4);
        assert!((n.max_y_cm - 1.5).abs() < 1e-4);
        assert_eq!(n.anchors.len(), 5);
        assert_eq!(n.anchors[4].name, "north east");

        let ax = &snap.axes[0];
        assert!((ax.ne_x_cm - 5.0).abs() < 1e-4);
        assert!((ax.ne_y_cm - 3.0).abs() < 1e-4);
        assert_eq!(ax.xmin, Some(-1.5));
        assert_eq!(ax.xmax, Some(4.5));
        assert_eq!(ax.ymin, Some(0.0));
        assert_eq!(ax.ymax, Some(100.0));
        assert_eq!(ax.xmode, "linear");
        assert_eq!(ax.ymode, "log");
    }

    #[test]
    fn parses_legacy_single_line_records() {
        let log = "\
TZP:P|0|0|0|56.90551|28.45276\n\
TZP:N|0|7|20|circle|w\n\
TZP:B|7|28.45276|14.22638|14.22638|0|42.67913|28.45276\n\
TZP:X|0|2|0|0|85.35827|56.90551\n\
TZP:XL|2|0|10|-2|2|linear|linear\n";
        let snap = parse_pgf_telemetry_from_log(log, None);
        assert_eq!(snap.underlay_bounds_cm, None);
        assert_eq!(snap.pictures.len(), 1);
        assert!((snap.pictures[0].max_x_cm - 2.0).abs() < 1e-4);
        assert_eq!(snap.nodes.len(), 1);
        assert_eq!(snap.nodes[0].name, "w");
        assert!((snap.nodes[0].cx_cm - 1.0).abs() < 1e-4);
        assert!((snap.nodes[0].min_x_cm - 0.5).abs() < 1e-4);
        assert!((snap.nodes[0].max_x_cm - 1.5).abs() < 1e-4);
        assert_eq!(snap.axes.len(), 1);
        assert!((snap.axes[0].ne_x_cm - 3.0).abs() < 1e-4);
        assert_eq!(snap.axes[0].ymax, Some(2.0));
    }

    #[test]
    fn ignores_malformed_unsafe_names_and_caps_records() {
        let mut log = String::from(
            "TZP:P0|0|NaN|0\n\
             TZP:P1|0|inf|10\n\
             TZP:N|0|1|5\n\
             TZP:NM|1|bad name with space\n\
             TZP:C|1|0|0\n\
             TZP:N|0|2|6\n\
             TZP:NM|2|ok_node\n\
             TZP:C|2|NaN|0\n\
             TZP:N|0|3|7\n\
             TZP:NM|3|good\n\
             TZP:C|3|28.45276|0\n",
        );
        for i in 10..(10 + MAX_TELEMETRY_RECORDS + 50) {
            log.push_str(&format!("TZP:N|0|{i}|1\nTZP:NM|{i}|n{i}\nTZP:C|{i}|0|0\n"));
        }
        let snap = parse_pgf_telemetry_from_log(&log, None);
        assert!(snap.pictures.is_empty());
        // Slots 1 (bad name) and 2 (NaN coord) occupy map slots up to the cap and are filtered out.
        assert_eq!(snap.nodes.len(), MAX_TELEMETRY_RECORDS - 2);
        assert_eq!(snap.nodes[0].name, "good");
    }

    #[test]
    fn driver_builder_validates_filenames_safely() {
        assert_eq!(
            build_driver_tex("_tz_pgf_telemetry.tex", "figure.tex").as_deref(),
            Some("\\input{_tz_pgf_telemetry.tex}%\n\\input{figure.tex}%\n")
        );
        assert!(build_driver_tex("_tz_pgf_telemetry.tex", "Тест Пробел.tex").is_some());
        assert!(build_driver_tex("_tz_pgf_telemetry.tex", "bad%name.tex").is_none());
        assert!(build_driver_tex("_tz_pgf_telemetry.tex", "bad\nname.tex").is_none());
        assert!(build_driver_tex("_tz_pgf_telemetry.tex", "bad{name.tex").is_none());
        assert!(build_driver_tex("_tz_pgf_telemetry.tex", "bad}name.tex").is_none());
        assert!(build_driver_tex("_tz_pgf_telemetry.tex", "bad\\name.tex").is_none());
        assert!(build_driver_tex("_tz_pgf_telemetry.tex", "bad\"name.tex").is_none());
        assert!(build_driver_tex("", "figure.tex").is_none());
    }

    #[test]
    fn prelude_contains_no_newwrite_and_neutralizes_externalize() {
        assert!(!PGF_TELEMETRY_PRELUDE_TEX.contains("\\newwrite"));
        assert!(PGF_TELEMETRY_PRELUDE_TEX.contains("\\tikzexternaldisable"));
        assert!(PGF_TELEMETRY_PRELUDE_TEX.contains("pgfinterruptboundingbox"));
        assert!(PGF_TELEMETRY_PRELUDE_TEX.contains("\\pdfsavepos"));
        assert!(PGF_TELEMETRY_PRELUDE_TEX.contains("\\savepos"));
        for line in PGF_TELEMETRY_PRELUDE_TEX.lines() {
            assert!(
                line.ends_with('%'),
                "prelude line must end with '%' to prevent stray tokens: {line:?}"
            );
        }
    }
}
