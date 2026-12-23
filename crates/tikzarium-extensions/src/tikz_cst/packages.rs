//! Deep scientific package CST scanners and coordinate/anchor helpers for Wave `TS-7`.
//!
//! Covers 11 scientific LaTeX/TikZ package ecosystems with bounded, zero-regex byte scanning:
//! 1. `pgfplots` (axis environments, `\addplot` counts, linear/log/relative coordinate mapping)
//! 2. `tkz-euclide` (+ `AI88 #65` `tkz-elements` / `\directlua` LuaLaTeX requirement guard)
//! 3. `circuitikz` (bipoles `to[...]`, multipole nodes, pin anchor catalogue)
//! 4. `tikz-cd` (`tikzcd` blocks and `\arrow` / `\ar` directives)
//! 5. `forest` (bounded recursive bracket trees)
//! 6. `chemfig`, `modiagram`, and `mhchem` (`@{tag}` markers, `\chemmove`, `\AO`/`\MO`/`\connect`, `\ce`)
//! 7. `tikz-3dplot` (`\tdplotsetmaincoords` camera extraction and 3D orthographic projection)
//! 8. `tikz-optics` (`\usetikzlibrary{optics}` and element inventory)
//! 9. `stanli` (structural engineering primitives)
//! 10. `tikz-dimline` (`SC-PKG-004` `\dimline[...]{(A)}{(B)}{label}`)
//! 11. `quantikz` (qubit rows and gate directives)
//!
//! All scanners mask unescaped `%` comments, `\verb`, and verbatim environments, preserve exact
//! UTF-8 byte spans, avoid panicking indexing/`unwrap`/`expect`, and enforce `MAX_GROUP_DEPTH`,
//! `MAX_FOREST_DEPTH`, and `MAX_SCAN_ITEMS`.
//!
//! **ST-DATA boundary:** This module provides structural CST inspection and coordinate math only;
//! it intentionally implements no tabular import, column mapping, cleaning, statistics, or Data
//! Figure features.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::tikz_cst::lexer::{
    LineIndex, is_escaped, match_begin_env, match_end_env, read_control_seq,
    scan_balanced_braces_checked, scan_balanced_brackets_checked, scan_balanced_parens_checked,
    skip_comment_line, skip_verb, skip_verbatim_env, skip_ws_and_comments, trim_ascii,
};
use crate::tikz_cst::model::{ByteSpan, MAX_GROUP_DEPTH};
use crate::tikz_cst::pgfkeys::{PgfKeyEntry, parse_pgfkeys_ast, strip_outer_braces};

/// Maximum number of items collected per package section to bound memory and CPU on hostile input.
pub const MAX_SCAN_ITEMS: usize = 256;

/// Maximum recursion depth allowed when parsing `forest` bracket trees.
pub const MAX_FOREST_DEPTH: usize = 32;

const PGFPLOTS_ENVS: &[&str] = &[
    "axis",
    "semilogxaxis",
    "semilogyaxis",
    "loglogaxis",
    "polaraxis",
    "groupplot",
];

const TKZ_EUCLIDE_COMMANDS: &[&str] = &[
    "tkzDefPoint",
    "tkzDefMidPoint",
    "tkzDefLine",
    "tkzInterLL",
    "tkzInterLC",
    "tkzInterCC",
    "tkzDrawSegment",
    "tkzDrawPolygon",
    "tkzDrawCircle",
    "tkzMarkAngle",
    "tkzMarkRightAngle",
    "tkzLabelPoints",
];

const CIRCUITIKZ_MULTIPOLES: &[&str] = &["op amp", "nmos", "pmos", "npn", "pnp", "transformer"];

const CIRCUITIKZ_BIPOLES: &[&str] = &[
    "R",
    "C",
    "L",
    "D",
    "V",
    "I",
    "v",
    "i",
    "sV",
    "sI",
    "cV",
    "cI",
    "pR",
    "vR",
    "eC",
    "vC",
    "pC",
    "Do",
    "zDo",
    "sDo",
    "leDo",
    "pD",
    "T",
    "K",
    "o-o",
    "*-*",
    "o-*",
    "*-o",
    "short",
    "open",
    "american resistor",
    "european resistor",
    "american voltage source",
    "european voltage source",
    "american current source",
    "european current source",
    "cute inductor",
    "american inductor",
    "european inductor",
    "resistor",
    "capacitor",
    "inductor",
    "diode",
    "zener diode",
    "schottky diode",
    "led",
    "photodiode",
    "switch",
    "spst",
    "spdt",
    "nos",
    "ncs",
    "push button",
    "battery",
    "battery1",
    "battery2",
    "lamp",
    "bulb",
    "fuse",
    "ammeter",
    "voltmeter",
    "ohmmeter",
    "wattmeter",
    "motor",
    "generator",
    "crystal",
    "memristor",
    "varactor",
    "thyristor",
    "triac",
    "diac",
    "antenna",
    "speaker",
    "microphone",
    "mic",
];

const OPTICS_ELEMENTS: &[&str] = &[
    "lens",
    "concave lens",
    "mirror",
    "beam splitter",
    "screen",
    "laser",
    "slit",
];

const STANLI_COMMANDS: &[&str] = &[
    "point",
    "beam",
    "support",
    "hinge",
    "load",
    "lineload",
    "dimensioning",
];

const MODIAGRAM_COMMANDS: &[&str] = &["AO", "MO", "connect"];

const QUANTIKZ_DIRECTIVES: &[&str] = &["lstick", "qw", "gate", "ctrl", "targ", "meter"];

// ============================================================================
// Public data model
// ============================================================================

/// Combined scan summary across all 11 supported scientific package ecosystems.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ScientificPackageSummary {
    pub pgfplots: PgfplotsSummary,
    pub tkz_euclide: TkzEuclideSummary,
    pub circuitikz: CircuitikzSummary,
    pub tikz_cd: TikzCdSummary,
    pub forest: ForestSummary,
    pub chemistry: ChemistrySummary,
    pub tdplot: TdplotSummary,
    pub optics: OpticsSummary,
    pub stanli: StanliSummary,
    pub dimline: DimlineSummary,
    pub quantikz: QuantikzSummary,
}

/// Detected `pgfplots` axis block with parsed options and `\addplot` count.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PgfplotsAxisBlock {
    pub env_name: String,
    pub options_span: Option<ByteSpan>,
    pub options: Vec<PgfKeyEntry>,
    pub body_span: ByteSpan,
    pub span: ByteSpan,
    pub addplot_count: usize,
    pub log_x: bool,
    pub log_y: bool,
}

/// Summary of `pgfplots` constructs found in a document.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PgfplotsSummary {
    pub axes: Vec<PgfplotsAxisBlock>,
    pub total_addplot_count: usize,
}

/// Detected `tkz-euclide` macro invocation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TkzEuclideCommand {
    pub command: String,
    pub options_span: Option<ByteSpan>,
    pub args_span: Option<ByteSpan>,
    pub span: ByteSpan,
}

/// Summary of `tkz-euclide` commands and LuaLaTeX compatibility guard (`AI88 #65`).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TkzEuclideSummary {
    pub commands: Vec<TkzEuclideCommand>,
    pub requires_lualatex: bool,
    pub lualatex_reason_ru: Option<String>,
}

/// Detected CircuiTikZ bipole (`to[...]`) element.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CircuitikzBipole {
    pub kind: String,
    pub options_span: ByteSpan,
    pub span: ByteSpan,
}

/// Detected CircuiTikZ multipole node (`op amp`, `nmos`, `pmos`, `npn`, `pnp`, `transformer`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CircuitikzMultipole {
    pub kind: String,
    pub name: Option<String>,
    pub options_span: ByteSpan,
    pub span: ByteSpan,
}

/// Summary of CircuiTikZ environments, bipoles, and multipoles.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CircuitikzSummary {
    pub env_count: usize,
    pub bipoles: Vec<CircuitikzBipole>,
    pub multipoles: Vec<CircuitikzMultipole>,
}

/// Single `\arrow[...]` or `\ar[...]` directive inside a `tikzcd` environment.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TikzCdArrow {
    pub command: String,
    pub options_span: Option<ByteSpan>,
    pub options: Vec<PgfKeyEntry>,
    pub span: ByteSpan,
}

/// Detected `\begin{tikzcd}...\end{tikzcd}` commutative diagram block.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TikzCdBlock {
    pub options_span: Option<ByteSpan>,
    pub body_span: ByteSpan,
    pub span: ByteSpan,
    pub arrows: Vec<TikzCdArrow>,
}

/// Summary of `tikz-cd` blocks and arrows.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TikzCdSummary {
    pub blocks: Vec<TikzCdBlock>,
    pub total_arrow_count: usize,
}

/// Recursive bracket tree node parsed from a `forest` environment.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForestNode {
    pub label: String,
    pub options_raw: Option<String>,
    pub depth: usize,
    pub children: Vec<ForestNode>,
    pub span: ByteSpan,
}

/// Parsed `\begin{forest}...\end{forest}` tree with recursion/item guard flags.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForestTree {
    pub options_span: Option<ByteSpan>,
    pub body_span: ByteSpan,
    pub span: ByteSpan,
    pub root: Option<ForestNode>,
    pub node_count: usize,
    pub max_depth_seen: usize,
    pub depth_limit_hit: bool,
    pub node_limit_hit: bool,
}

/// Summary of `forest` trees found in a document.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForestSummary {
    pub trees: Vec<ForestTree>,
}

/// `@{tag}` atom marker inside `\chemfig{...}`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChemfigTag {
    pub tag: String,
    pub span: ByteSpan,
}

/// Detected `\chemfig[...]{...}` call and its `@{tag}` markers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChemfigCall {
    pub options_span: Option<ByteSpan>,
    pub body_span: ByteSpan,
    pub span: ByteSpan,
    pub tags: Vec<ChemfigTag>,
}

/// Detected `modiagram` command (`\AO`, `\MO`, `\connect`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModiagramCommand {
    pub command: String,
    pub options_span: Option<ByteSpan>,
    pub span: ByteSpan,
}

/// Combined summary for `chemfig`, `modiagram`, and `mhchem`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChemistrySummary {
    pub chemfig_calls: Vec<ChemfigCall>,
    pub chemmove_spans: Vec<ByteSpan>,
    pub modiagram_commands: Vec<ModiagramCommand>,
    pub mhchem_ce_count: usize,
    pub mhchem_ce_spans: Vec<ByteSpan>,
}

/// Camera orientation extracted from `\tdplotsetmaincoords{theta}{phi}`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TdplotCamera {
    pub theta_deg: f64,
    pub phi_deg: f64,
    pub span: ByteSpan,
}

/// Summary of `tikz-3dplot` camera directives.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TdplotSummary {
    pub cameras: Vec<TdplotCamera>,
}

/// Detected `tikz-optics` element node.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpticsElement {
    pub kind: String,
    pub name: Option<String>,
    pub options_span: ByteSpan,
    pub span: ByteSpan,
}

/// Summary of `\usetikzlibrary{optics}` and recognized optical elements.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpticsSummary {
    pub has_optics_library: bool,
    pub elements: Vec<OpticsElement>,
    pub counts: BTreeMap<String, usize>,
}

/// Detected `stanli` structural engineering command.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StanliCommand {
    pub command: String,
    pub options_span: Option<ByteSpan>,
    pub args_span: Option<ByteSpan>,
    pub span: ByteSpan,
}

/// Summary of `stanli` commands found in a document.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StanliSummary {
    pub commands: Vec<StanliCommand>,
}

/// Detected `tikz-dimline` (`SC-PKG-004`) annotation `\dimline[...]{(A)}{(B)}{label}`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DimlineSpec {
    pub options_span: Option<ByteSpan>,
    pub options: Vec<PgfKeyEntry>,
    pub from_point: String,
    pub to_point: String,
    pub label: String,
    pub span: ByteSpan,
}

/// Summary of `tikz-dimline` annotations.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DimlineSummary {
    pub dimlines: Vec<DimlineSpec>,
}

/// Single gate or wire directive inside a `quantikz` environment.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuantikzDirective {
    pub command: String,
    pub row_index: usize,
    pub options_span: Option<ByteSpan>,
    pub arg_span: Option<ByteSpan>,
    pub span: ByteSpan,
}

/// Detected `\begin{quantikz}...\end{quantikz}` quantum circuit block.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuantikzBlock {
    pub options_span: Option<ByteSpan>,
    pub body_span: ByteSpan,
    pub span: ByteSpan,
    pub row_count: usize,
    pub rows: Vec<ByteSpan>,
    pub directives: Vec<QuantikzDirective>,
}

/// Summary of `quantikz` blocks and directives.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuantikzSummary {
    pub blocks: Vec<QuantikzBlock>,
    pub total_directive_count: usize,
}

// ============================================================================
// Public geometry & catalogue helpers
// ============================================================================

/// Map a point `(u, v)` in `rel axis cs` (`[0, 1]^2`) onto sheet coordinates in centimetres.
#[must_use]
pub fn map_rel_axis_cs_to_sheet_cm(
    u: f64,
    v: f64,
    llx_cm: f64,
    lly_cm: f64,
    urx_cm: f64,
    ury_cm: f64,
) -> [f64; 2] {
    [
        llx_cm + u * (urx_cm - llx_cm),
        lly_cm + v * (ury_cm - lly_cm),
    ]
}

/// Map a data point `(x, y)` in `pgfplots` `axis cs` onto sheet coordinates in centimetres.
///
/// Supports linear and logarithmic (`log_x` / `log_y`) axes. Returns `None` if any input is
/// non-finite, if a logarithmic coordinate or bound is `<= 0`, or if the axis span is degenerate.
#[allow(clippy::too_many_arguments)]
#[must_use]
pub fn map_axis_cs_to_sheet_cm(
    x: f64,
    y: f64,
    xmin: f64,
    xmax: f64,
    ymin: f64,
    ymax: f64,
    llx_cm: f64,
    lly_cm: f64,
    urx_cm: f64,
    ury_cm: f64,
    log_x: bool,
    log_y: bool,
) -> Option<[f64; 2]> {
    let inputs_finite = [x, y, xmin, xmax, ymin, ymax, llx_cm, lly_cm, urx_cm, ury_cm]
        .iter()
        .all(|v| v.is_finite());
    if !inputs_finite {
        return None;
    }

    let normalize = |val: f64, lo: f64, hi: f64, is_log: bool| -> Option<f64> {
        let (v, a, b) = if is_log {
            if val <= 0.0 || lo <= 0.0 || hi <= 0.0 {
                return None;
            }
            (val.log10(), lo.log10(), hi.log10())
        } else {
            (val, lo, hi)
        };
        let denom = b - a;
        if !denom.is_finite() || denom.abs() < 1e-12 {
            return None;
        }
        let t = (v - a) / denom;
        t.is_finite().then_some(t)
    };

    let u = normalize(x, xmin, xmax, log_x)?;
    let v = normalize(y, ymin, ymax, log_y)?;
    let mapped = map_rel_axis_cs_to_sheet_cm(u, v, llx_cm, lly_cm, urx_cm, ury_cm);
    (mapped[0].is_finite() && mapped[1].is_finite()).then_some(mapped)
}

/// Return standard CircuiTikZ named pin anchors for a multipole component kind.
///
/// Lookup is case-insensitive and ignores surrounding ASCII whitespace.
#[must_use]
pub fn circuitikz_pin_anchors(kind: &str) -> &'static [&'static str] {
    match kind.trim().to_ascii_lowercase().as_str() {
        "op amp" | "fd op amp" | "plain amp" => {
            &[".in 1", ".in 2", ".out", ".+", ".-", ".up", ".down"]
        }
        "npn" | "pnp" | "bjt" => &[".B", ".C", ".E"],
        "nmos" | "pmos" | "mosfet" => &[".G", ".D", ".S"],
        "transformer" | "transformer core" => &[".A1", ".A2", ".B1", ".B2", ".up", ".down"],
        _ => &[],
    }
}

/// Orthographically project a 3D point `(x, y, z)` using `tikz-3dplot` main coordinates
/// (`\tdplotsetmaincoords{theta_deg}{phi_deg}`).
///
/// Follows the `tikz-3dplot` basis vectors:
/// - `x' = x * cos(phi) + y * sin(phi)`
/// - `y' = -x * sin(phi) * cos(theta) + y * cos(phi) * cos(theta) + z * sin(theta)`
#[must_use]
pub fn project_tdplot_3d(x: f64, y: f64, z: f64, theta_deg: f64, phi_deg: f64) -> [f64; 2] {
    let (st, ct) = theta_deg.to_radians().sin_cos();
    let (sp, cp) = phi_deg.to_radians().sin_cos();
    [x * cp + y * sp, -x * sp * ct + y * cp * ct + z * st]
}

// ============================================================================
// Top-level scanner
// ============================================================================

/// Scan a LaTeX/TikZ source string for constructs from all 11 supported scientific packages.
///
/// Comments (`%`), `\verb`, and verbatim environments are masked everywhere. Collection sizes
/// are bounded by [`MAX_SCAN_ITEMS`] and `forest` recursion depth by [`MAX_FOREST_DEPTH`].
#[must_use]
pub fn scan_scientific_package_constructs(source: &str) -> ScientificPackageSummary {
    let bytes = source.as_bytes();
    let lines = LineIndex::new(bytes);
    let mut summary = ScientificPackageSummary::default();
    let mut has_tkz_elements = false;
    let mut has_directlua = false;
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
                if let Some((env_bytes, after_begin)) = match_begin_env(bytes, pos) {
                    if let Ok(env_name) = std::str::from_utf8(env_bytes) {
                        if PGFPLOTS_ENVS.contains(&env_name) {
                            let (opt_range, body_start) =
                                read_optional_brackets(bytes, after_begin, bytes.len());
                            if let Some((end_start, after_end)) =
                                find_matching_end_env(bytes, body_start, env_bytes)
                                && summary.pgfplots.axes.len() < MAX_SCAN_ITEMS
                            {
                                let opts = opt_range
                                    .and_then(|(s, e)| {
                                        source.get(s..e).map(|slice| {
                                            parse_pgfkeys_ast(slice, s, lines.line_at(s))
                                        })
                                    })
                                    .unwrap_or_default();
                                let log_x = matches!(env_name, "semilogxaxis" | "loglogaxis")
                                    || option_has_value(&opts, "xmode", "log");
                                let log_y = matches!(env_name, "semilogyaxis" | "loglogaxis")
                                    || option_has_value(&opts, "ymode", "log");
                                let addplot_count = count_addplots(bytes, body_start, end_start);
                                summary.pgfplots.axes.push(PgfplotsAxisBlock {
                                    env_name: env_name.to_owned(),
                                    options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                                    options: opts,
                                    body_span: lines.span(body_start, end_start),
                                    span: lines.span(pos, after_end),
                                    addplot_count,
                                    log_x,
                                    log_y,
                                });
                            }
                            // Continue inside axis body so nested \dimline/\node/\ce are scanned.
                            pos = body_start;
                            continue;
                        }
                        if env_name == "circuitikz" {
                            summary.circuitikz.env_count =
                                summary.circuitikz.env_count.saturating_add(1);
                            pos = after_begin;
                            continue;
                        }
                        if env_name == "tikzcd" {
                            let (opt_range, body_start) =
                                read_optional_brackets(bytes, after_begin, bytes.len());
                            if let Some((end_start, after_end)) =
                                find_matching_end_env(bytes, body_start, env_bytes)
                            {
                                let arrows = scan_tikzcd_arrows(
                                    source, bytes, &lines, body_start, end_start,
                                );
                                summary.tikz_cd.total_arrow_count = summary
                                    .tikz_cd
                                    .total_arrow_count
                                    .saturating_add(arrows.len());
                                if summary.tikz_cd.blocks.len() < MAX_SCAN_ITEMS {
                                    summary.tikz_cd.blocks.push(TikzCdBlock {
                                        options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                                        body_span: lines.span(body_start, end_start),
                                        span: lines.span(pos, after_end),
                                        arrows,
                                    });
                                }
                                pos = after_end;
                                continue;
                            }
                            pos = after_begin;
                            continue;
                        }
                        if env_name == "forest" {
                            // `\begin{forest}` takes no `[...]` env options; its first `[...]` is the root node.
                            let (opt_range, body_start) = (None, after_begin);
                            if let Some((end_start, after_end)) =
                                find_matching_end_env(bytes, body_start, env_bytes)
                            {
                                if summary.forest.trees.len() < MAX_SCAN_ITEMS {
                                    let tree = parse_forest_tree(
                                        source, bytes, &lines, pos, after_end, opt_range,
                                        body_start, end_start,
                                    );
                                    summary.forest.trees.push(tree);
                                }
                                pos = after_end;
                                continue;
                            }
                            pos = after_begin;
                            continue;
                        }
                        if env_name == "quantikz" {
                            let (opt_range, body_start) =
                                read_optional_brackets(bytes, after_begin, bytes.len());
                            if let Some((end_start, after_end)) =
                                find_matching_end_env(bytes, body_start, env_bytes)
                            {
                                let block = scan_quantikz_block(
                                    bytes, &lines, pos, after_end, opt_range, body_start, end_start,
                                );
                                summary.quantikz.total_directive_count = summary
                                    .quantikz
                                    .total_directive_count
                                    .saturating_add(block.directives.len());
                                if summary.quantikz.blocks.len() < MAX_SCAN_ITEMS {
                                    summary.quantikz.blocks.push(block);
                                }
                                pos = after_end;
                                continue;
                            }
                            pos = after_begin;
                            continue;
                        }
                    }
                    pos = after_begin;
                    continue;
                }
                if let Some((cmd_bytes, after_cmd)) = read_control_seq(bytes, pos) {
                    if let Ok(cmd) = std::str::from_utf8(cmd_bytes) {
                        match cmd {
                            "addplot" => {
                                if let Some(after_plot) =
                                    match_addplot_suffix(bytes, after_cmd, bytes.len())
                                {
                                    summary.pgfplots.total_addplot_count =
                                        summary.pgfplots.total_addplot_count.saturating_add(1);
                                    pos = after_plot;
                                    continue;
                                }
                            }
                            "usepackage" => {
                                if let Some(after_pkg) = handle_usepackage(
                                    source,
                                    bytes,
                                    after_cmd,
                                    &mut has_tkz_elements,
                                ) {
                                    pos = after_pkg;
                                    continue;
                                }
                            }
                            "usetikzlibrary" => {
                                if let Some((found_optics, after_lib)) =
                                    handle_usetikzlibrary(source, bytes, after_cmd)
                                {
                                    if found_optics {
                                        summary.optics.has_optics_library = true;
                                    }
                                    pos = after_lib;
                                    continue;
                                }
                            }
                            "directlua" => {
                                has_directlua = true;
                                pos = after_cmd;
                                continue;
                            }
                            "node" => {
                                if let Some(after_node) = handle_node_options(
                                    source,
                                    bytes,
                                    &lines,
                                    pos,
                                    after_cmd,
                                    &mut summary.circuitikz,
                                    &mut summary.optics,
                                ) {
                                    pos = after_node;
                                    continue;
                                }
                            }
                            "chemfig" => {
                                let (opt_range, cur) =
                                    read_optional_brackets(bytes, after_cmd, bytes.len());
                                if let Some((b_start, b_end)) =
                                    read_required_braces(bytes, cur, bytes.len())
                                {
                                    if summary.chemistry.chemfig_calls.len() < MAX_SCAN_ITEMS {
                                        let tags = scan_chemfig_tags(
                                            source,
                                            bytes,
                                            &lines,
                                            b_start + 1,
                                            b_end - 1,
                                        );
                                        summary.chemistry.chemfig_calls.push(ChemfigCall {
                                            options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                                            body_span: lines.span(b_start, b_end),
                                            span: lines.span(pos, b_end),
                                            tags,
                                        });
                                    }
                                    pos = b_end;
                                    continue;
                                }
                            }
                            "chemmove" => {
                                let (_, cur) =
                                    read_optional_brackets(bytes, after_cmd, bytes.len());
                                if let Some((b_start, b_end)) =
                                    read_required_braces(bytes, cur, bytes.len())
                                {
                                    if summary.chemistry.chemmove_spans.len() < MAX_SCAN_ITEMS {
                                        summary
                                            .chemistry
                                            .chemmove_spans
                                            .push(lines.span(pos, b_end));
                                    }
                                    // Scan inside \chemmove in case nested constructs appear.
                                    pos = b_start + 1;
                                    continue;
                                }
                            }
                            "ce" => {
                                let (_, cur) =
                                    read_optional_brackets(bytes, after_cmd, bytes.len());
                                if let Some((_b_start, b_end)) =
                                    read_required_braces(bytes, cur, bytes.len())
                                {
                                    summary.chemistry.mhchem_ce_count =
                                        summary.chemistry.mhchem_ce_count.saturating_add(1);
                                    if summary.chemistry.mhchem_ce_spans.len() < MAX_SCAN_ITEMS {
                                        summary
                                            .chemistry
                                            .mhchem_ce_spans
                                            .push(lines.span(pos, b_end));
                                    }
                                    pos = b_end;
                                    continue;
                                }
                            }
                            "tdplotsetmaincoords" => {
                                if let Some((theta_s, theta_e)) =
                                    read_required_braces(bytes, after_cmd, bytes.len())
                                    && let Some((phi_s, phi_e)) =
                                        read_required_braces(bytes, theta_e, bytes.len())
                                {
                                    if let Some(theta_deg) = source
                                        .get(theta_s + 1..theta_e - 1)
                                        .and_then(parse_finite_f64)
                                        && let Some(phi_deg) = source
                                            .get(phi_s + 1..phi_e - 1)
                                            .and_then(parse_finite_f64)
                                        && summary.tdplot.cameras.len() < MAX_SCAN_ITEMS
                                    {
                                        summary.tdplot.cameras.push(TdplotCamera {
                                            theta_deg,
                                            phi_deg,
                                            span: lines.span(pos, phi_e),
                                        });
                                    }
                                    pos = phi_e;
                                    continue;
                                }
                            }
                            "dimline" => {
                                let (opt_range, cur) =
                                    read_optional_brackets(bytes, after_cmd, bytes.len());
                                if let Some((a_s, a_e)) =
                                    read_required_braces(bytes, cur, bytes.len())
                                    && let Some((b_s, b_e)) =
                                        read_required_braces(bytes, a_e, bytes.len())
                                    && let Some((l_s, l_e)) =
                                        read_required_braces(bytes, b_e, bytes.len())
                                {
                                    if summary.dimline.dimlines.len() < MAX_SCAN_ITEMS {
                                        let options = opt_range
                                            .and_then(|(s, e)| {
                                                source.get(s..e).map(|slice| {
                                                    parse_pgfkeys_ast(slice, s, lines.line_at(s))
                                                })
                                            })
                                            .unwrap_or_default();
                                        let from_point = source
                                            .get(a_s + 1..a_e - 1)
                                            .unwrap_or("")
                                            .trim()
                                            .to_owned();
                                        let to_point = source
                                            .get(b_s + 1..b_e - 1)
                                            .unwrap_or("")
                                            .trim()
                                            .to_owned();
                                        let label = source
                                            .get(l_s + 1..l_e - 1)
                                            .unwrap_or("")
                                            .trim()
                                            .to_owned();
                                        summary.dimline.dimlines.push(DimlineSpec {
                                            options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                                            options,
                                            from_point,
                                            to_point,
                                            label,
                                            span: lines.span(pos, l_e),
                                        });
                                    }
                                    pos = l_e;
                                    continue;
                                }
                            }
                            _ if TKZ_EUCLIDE_COMMANDS.contains(&cmd) => {
                                let (opt_range, args_start) =
                                    read_optional_brackets(bytes, after_cmd, bytes.len());
                                let args_end = consume_command_args(bytes, args_start, bytes.len());
                                if summary.tkz_euclide.commands.len() < MAX_SCAN_ITEMS {
                                    let args_span = (args_end > args_start)
                                        .then(|| lines.span(args_start, args_end));
                                    summary.tkz_euclide.commands.push(TkzEuclideCommand {
                                        command: format!("\\{cmd}"),
                                        options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                                        args_span,
                                        span: lines.span(pos, args_end),
                                    });
                                }
                                pos = args_end.max(after_cmd);
                                continue;
                            }
                            _ if MODIAGRAM_COMMANDS.contains(&cmd) => {
                                let (opt_range, cur) =
                                    read_optional_brackets(bytes, after_cmd, bytes.len());
                                let end = consume_command_args(bytes, cur, bytes.len());
                                if summary.chemistry.modiagram_commands.len() < MAX_SCAN_ITEMS {
                                    summary.chemistry.modiagram_commands.push(ModiagramCommand {
                                        command: format!("\\{cmd}"),
                                        options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                                        span: lines.span(pos, end),
                                    });
                                }
                                pos = end.max(after_cmd);
                                continue;
                            }
                            _ if STANLI_COMMANDS.contains(&cmd) => {
                                let (opt_range, args_start) =
                                    read_optional_brackets(bytes, after_cmd, bytes.len());
                                let args_end = consume_command_args(bytes, args_start, bytes.len());
                                if summary.stanli.commands.len() < MAX_SCAN_ITEMS {
                                    let args_span = (args_end > args_start)
                                        .then(|| lines.span(args_start, args_end));
                                    summary.stanli.commands.push(StanliCommand {
                                        command: format!("\\{cmd}"),
                                        options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                                        args_span,
                                        span: lines.span(pos, args_end),
                                    });
                                }
                                pos = args_end.max(after_cmd);
                                continue;
                            }
                            _ => {}
                        }
                    }
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            b't' if is_word_boundary_before(bytes, pos)
                && bytes[pos..].starts_with(b"to")
                && !bytes
                    .get(pos + 2)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') =>
            {
                let after_ws = skip_ws_and_comments(bytes, pos + 2);
                if bytes.get(after_ws) == Some(&b'[')
                    && let Ok(Some(close)) = scan_balanced_brackets_checked(bytes, after_ws)
                {
                    if let Some(opts_src) = source.get(after_ws..close) {
                        let entries =
                            parse_pgfkeys_ast(opts_src, after_ws, lines.line_at(after_ws));
                        if let Some(kind) = entries.iter().find_map(|entry| {
                            let k = entry.key_name.trim();
                            CIRCUITIKZ_BIPOLES.iter().copied().find(|&known| known == k)
                        }) && summary.circuitikz.bipoles.len() < MAX_SCAN_ITEMS
                        {
                            summary.circuitikz.bipoles.push(CircuitikzBipole {
                                kind: kind.to_owned(),
                                options_span: lines.span(after_ws, close),
                                span: lines.span(pos, close),
                            });
                        }
                    }
                    pos = close;
                    continue;
                }
                pos += 2;
                continue;
            }
            b'n' if is_word_boundary_before(bytes, pos)
                && bytes[pos..].starts_with(b"node")
                && !bytes
                    .get(pos + 4)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') =>
            {
                if let Some(after_node) = handle_node_options(
                    source,
                    bytes,
                    &lines,
                    pos,
                    pos + 4,
                    &mut summary.circuitikz,
                    &mut summary.optics,
                ) {
                    pos = after_node;
                    continue;
                }
                pos += 4;
                continue;
            }
            _ => pos += 1,
        }
    }

    if has_tkz_elements || has_directlua {
        summary.tkz_euclide.requires_lualatex = true;
        summary.tkz_euclide.lualatex_reason_ru = Some(match (has_tkz_elements, has_directlua) {
            (true, true) => {
                "Пакет tkz-elements (AI88 #65) и команда \\directlua требуют компилятора LuaLaTeX."
                    .to_owned()
            }
            (true, false) => {
                "Пакет tkz-elements (AI88 #65) требует компилятора LuaLaTeX.".to_owned()
            }
            (false, true) => "Команда \\directlua требует компилятора LuaLaTeX.".to_owned(),
            (false, false) => String::new(),
        });
    }

    summary
}

// ============================================================================
// Internal helpers
// ============================================================================

fn is_word_boundary_before(bytes: &[u8], pos: usize) -> bool {
    pos == 0
        || !matches!(
            bytes[pos - 1],
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'\\'
        )
}

fn read_optional_brackets(
    bytes: &[u8],
    start: usize,
    limit: usize,
) -> (Option<(usize, usize)>, usize) {
    let cur = skip_ws_and_comments(bytes, start).min(limit);
    if cur < limit
        && bytes[cur] == b'['
        && let Ok(Some(close)) = scan_balanced_brackets_checked(bytes, cur)
        && close <= limit
    {
        return (Some((cur, close)), close);
    }
    (None, start)
}

fn read_required_braces(bytes: &[u8], start: usize, limit: usize) -> Option<(usize, usize)> {
    let cur = skip_ws_and_comments(bytes, start).min(limit);
    if cur < limit
        && bytes[cur] == b'{'
        && let Ok(Some(close)) = scan_balanced_braces_checked(bytes, cur)
        && close <= limit
    {
        return Some((cur, close));
    }
    None
}

/// Consume consecutive `(...)` and `{...}` argument groups (at most 6) after a TeX command.
fn consume_command_args(bytes: &[u8], start: usize, limit: usize) -> usize {
    let mut pos = start.min(limit);
    let mut last_end = start.min(limit);
    let mut groups = 0usize;
    while groups < 6 {
        let cur = skip_ws_and_comments(bytes, pos).min(limit);
        if cur >= limit {
            break;
        }
        let next = match bytes[cur] {
            b'{' => scan_balanced_braces_checked(bytes, cur).ok().flatten(),
            b'(' => scan_balanced_parens_checked(bytes, cur).ok().flatten(),
            _ => None,
        };
        let Some(close) = next.filter(|&c| c <= limit) else {
            break;
        };
        last_end = close;
        pos = close;
        groups += 1;
    }
    last_end
}

fn find_matching_end_env(
    bytes: &[u8],
    body_start: usize,
    env_name: &[u8],
) -> Option<(usize, usize)> {
    let mut depth = 1usize;
    let mut pos = body_start;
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
                            return None;
                        }
                    }
                    pos = after_begin;
                    continue;
                }
                if let Some(after_end) = match_end_env(bytes, pos, env_name) {
                    depth -= 1;
                    if depth == 0 {
                        return Some((pos, after_end));
                    }
                    pos = after_end;
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            _ => pos += 1,
        }
    }
    None
}

fn option_has_value(entries: &[PgfKeyEntry], key: &str, expected: &str) -> bool {
    entries.iter().any(|entry| {
        entry.key_name.trim().eq_ignore_ascii_case(key)
            && entry
                .value_raw
                .as_deref()
                .map(strip_outer_braces)
                .is_some_and(|v| v.trim().eq_ignore_ascii_case(expected))
    })
}

fn match_addplot_suffix(bytes: &[u8], after_cmd: usize, limit: usize) -> Option<usize> {
    let mut cur = after_cmd.min(limit);
    if bytes.get(cur) == Some(&b'3') {
        if bytes.get(cur + 1).is_some_and(u8::is_ascii_alphabetic) {
            return None;
        }
        cur += 1;
    }
    if bytes.get(cur) == Some(&b'+') {
        cur += 1;
    }
    Some(cur)
}

fn count_addplots(bytes: &[u8], start: usize, end: usize) -> usize {
    let limit = end.min(bytes.len());
    let mut pos = start.min(limit);
    let mut count = 0usize;
    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(limit);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(limit);
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(limit);
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    if cmd == b"addplot"
                        && let Some(after_plot) = match_addplot_suffix(bytes, after_cmd, limit)
                    {
                        count = count.saturating_add(1);
                        pos = after_plot;
                        continue;
                    }
                    pos = after_cmd.min(limit);
                    continue;
                }
                pos += 1;
                continue;
            }
            _ => pos += 1,
        }
    }
    count
}

fn handle_usepackage(
    source: &str,
    bytes: &[u8],
    after_cmd: usize,
    has_tkz_elements: &mut bool,
) -> Option<usize> {
    let (_, cur) = read_optional_brackets(bytes, after_cmd, bytes.len());
    let (b_start, b_end) = read_required_braces(bytes, cur, bytes.len())?;
    if let Some(inner) = source.get(b_start + 1..b_end - 1) {
        for part in inner.split(',') {
            if part.trim() == "tkz-elements" {
                *has_tkz_elements = true;
            }
        }
    }
    Some(b_end)
}

fn handle_usetikzlibrary(source: &str, bytes: &[u8], after_cmd: usize) -> Option<(bool, usize)> {
    let (_, cur) = read_optional_brackets(bytes, after_cmd, bytes.len());
    let (b_start, b_end) = read_required_braces(bytes, cur, bytes.len())?;
    let mut found_optics = false;
    if let Some(inner) = source.get(b_start + 1..b_end - 1) {
        for part in inner.split(',') {
            if part.trim() == "optics" {
                found_optics = true;
            }
        }
    }
    Some((found_optics, b_end))
}

fn handle_node_options(
    source: &str,
    bytes: &[u8],
    lines: &LineIndex,
    node_start: usize,
    after_keyword: usize,
    circuitikz: &mut CircuitikzSummary,
    optics: &mut OpticsSummary,
) -> Option<usize> {
    let (opt_range, after_opt) = read_optional_brackets(bytes, after_keyword, bytes.len());
    let (opt_s, opt_e) = opt_range?;
    let opts_src = source.get(opt_s..opt_e)?;
    let entries = parse_pgfkeys_ast(opts_src, opt_s, lines.line_at(opt_s));

    // Check optional node name `(label)` immediately following `[...]`.
    let after_ws = skip_ws_and_comments(bytes, after_opt);
    let node_name = if bytes.get(after_ws) == Some(&b'(')
        && let Ok(Some(close)) = scan_balanced_parens_checked(bytes, after_ws)
    {
        let raw = trim_ascii(&bytes[after_ws + 1..close - 1]);
        (!raw.is_empty())
            .then(|| std::str::from_utf8(raw).ok().map(str::to_owned))
            .flatten()
    } else {
        None
    };

    let options_span = lines.span(opt_s, opt_e);
    let span = lines.span(node_start, opt_e);

    for entry in &entries {
        let key_lower = entry.key_name.trim().to_ascii_lowercase();
        if let Some(&mp) = CIRCUITIKZ_MULTIPOLES.iter().find(|&&k| k == key_lower)
            && circuitikz.multipoles.len() < MAX_SCAN_ITEMS
        {
            circuitikz.multipoles.push(CircuitikzMultipole {
                kind: mp.to_owned(),
                name: node_name.clone(),
                options_span: options_span.clone(),
                span: span.clone(),
            });
        }
        if let Some(&opt_el) = OPTICS_ELEMENTS.iter().find(|&&k| k == key_lower) {
            let count = optics.counts.entry(opt_el.to_owned()).or_insert(0);
            *count = count.saturating_add(1);
            if optics.elements.len() < MAX_SCAN_ITEMS {
                optics.elements.push(OpticsElement {
                    kind: opt_el.to_owned(),
                    name: node_name.clone(),
                    options_span: options_span.clone(),
                    span: span.clone(),
                });
            }
        }
    }

    Some(after_opt)
}

fn scan_tikzcd_arrows(
    source: &str,
    bytes: &[u8],
    lines: &LineIndex,
    body_start: usize,
    body_end: usize,
) -> Vec<TikzCdArrow> {
    let limit = body_end.min(bytes.len());
    let mut pos = body_start.min(limit);
    let mut arrows = Vec::new();
    while pos < limit && arrows.len() < MAX_SCAN_ITEMS {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(limit);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(limit);
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(limit);
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    if matches!(cmd, b"arrow" | b"ar") {
                        let (opt_range, end_pos) = read_optional_brackets(bytes, after_cmd, limit);
                        let options = opt_range
                            .and_then(|(s, e)| {
                                source
                                    .get(s..e)
                                    .map(|slice| parse_pgfkeys_ast(slice, s, lines.line_at(s)))
                            })
                            .unwrap_or_default();
                        let cmd_str = if cmd == b"arrow" { "\\arrow" } else { "\\ar" };
                        arrows.push(TikzCdArrow {
                            command: cmd_str.to_owned(),
                            options_span: opt_range.map(|(s, e)| lines.span(s, e)),
                            options,
                            span: lines.span(pos, end_pos),
                        });
                        pos = end_pos.max(after_cmd);
                        continue;
                    }
                    pos = after_cmd.min(limit);
                    continue;
                }
                pos += 1;
                continue;
            }
            _ => pos += 1,
        }
    }
    arrows
}

struct ForestParseState {
    node_count: usize,
    max_depth_seen: usize,
    depth_limit_hit: bool,
    node_limit_hit: bool,
}

#[allow(clippy::too_many_arguments)]
fn parse_forest_tree(
    source: &str,
    bytes: &[u8],
    lines: &LineIndex,
    env_start: usize,
    env_end: usize,
    options_range: Option<(usize, usize)>,
    body_start: usize,
    body_end: usize,
) -> ForestTree {
    let mut state = ForestParseState {
        node_count: 0,
        max_depth_seen: 0,
        depth_limit_hit: false,
        node_limit_hit: false,
    };

    // Skip leading preamble directives such as `for tree={...}` to locate the root `[`.
    let mut pos = body_start.min(bytes.len());
    let limit = body_end.min(bytes.len());
    let mut root_start = None;
    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(limit);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(limit);
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(limit);
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd.min(limit);
                    continue;
                }
                pos += 1;
                continue;
            }
            b'{' => match scan_balanced_braces_checked(bytes, pos) {
                Ok(Some(close)) if close <= limit => {
                    pos = close;
                    continue;
                }
                Err(_) => {
                    state.depth_limit_hit = true;
                    break;
                }
                _ => {
                    pos += 1;
                    continue;
                }
            },
            b'[' => {
                root_start = Some(pos);
                break;
            }
            _ => pos += 1,
        }
    }

    let root = root_start
        .and_then(|start| parse_forest_node(source, bytes, lines, start, limit, 0, &mut state).0);

    ForestTree {
        options_span: options_range.map(|(s, e)| lines.span(s, e)),
        body_span: lines.span(body_start, body_end),
        span: lines.span(env_start, env_end),
        root,
        node_count: state.node_count,
        max_depth_seen: state.max_depth_seen,
        depth_limit_hit: state.depth_limit_hit,
        node_limit_hit: state.node_limit_hit,
    }
}

fn parse_forest_node(
    source: &str,
    bytes: &[u8],
    lines: &LineIndex,
    start: usize,
    limit: usize,
    depth: usize,
    state: &mut ForestParseState,
) -> (Option<ForestNode>, usize) {
    if start >= limit || bytes.get(start) != Some(&b'[') {
        return (None, start);
    }
    if depth > MAX_FOREST_DEPTH {
        state.depth_limit_hit = true;
        let end = match scan_balanced_brackets_checked(bytes, start) {
            Ok(Some(close)) if close <= limit => close,
            _ => limit,
        };
        return (None, end);
    }
    if state.node_count >= MAX_SCAN_ITEMS {
        state.node_limit_hit = true;
        let end = match scan_balanced_brackets_checked(bytes, start) {
            Ok(Some(close)) if close <= limit => close,
            _ => limit,
        };
        return (None, end);
    }

    state.node_count = state.node_count.saturating_add(1);
    if depth > state.max_depth_seen {
        state.max_depth_seen = depth;
    }

    let header_start = start + 1;
    let mut pos = header_start;
    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(limit);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(limit);
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(limit);
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd.min(limit);
                    continue;
                }
                pos += 1;
                continue;
            }
            b'{' => match scan_balanced_braces_checked(bytes, pos) {
                Ok(Some(close)) if close <= limit => {
                    pos = close;
                    continue;
                }
                Err(_) => {
                    state.depth_limit_hit = true;
                    break;
                }
                _ => {
                    pos += 1;
                    continue;
                }
            },
            b'[' | b']' => break,
            _ => pos += 1,
        }
    }

    let header_raw = source.get(header_start..pos).unwrap_or("");
    let (label, options_raw) = split_forest_header(header_raw);

    let mut children = Vec::new();
    let mut end_pos = pos;
    while pos < limit {
        pos = skip_ws_and_comments(bytes, pos).min(limit);
        if pos >= limit {
            end_pos = limit;
            break;
        }
        match bytes[pos] {
            b'[' => {
                let (child_opt, next_pos) =
                    parse_forest_node(source, bytes, lines, pos, limit, depth + 1, state);
                if let Some(child) = child_opt {
                    children.push(child);
                }
                pos = if next_pos > pos { next_pos } else { pos + 1 };
                end_pos = pos;
            }
            b']' => {
                end_pos = pos + 1;
                break;
            }
            _ => {
                pos += 1;
                end_pos = pos;
            }
        }
    }

    let node = ForestNode {
        label,
        options_raw,
        depth,
        children,
        span: lines.span(start, end_pos.min(limit)),
    };
    (Some(node), end_pos.min(limit))
}

fn split_forest_header(header: &str) -> (String, Option<String>) {
    let trimmed = header.trim();
    let bytes = trimmed.as_bytes();
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut in_math = false;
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
            b'$' if !is_escaped(bytes, pos) => {
                in_math = !in_math;
                pos += 1;
                continue;
            }
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'(' if brace_depth == 0 => paren_depth += 1,
            b')' if brace_depth == 0 => paren_depth = paren_depth.saturating_sub(1),
            b',' if brace_depth == 0 && paren_depth == 0 && !in_math => {
                let label = strip_tex_comments_trimmed(&trimmed[..pos]);
                let rest = strip_tex_comments_trimmed(&trimmed[pos + 1..]);
                let opts = (!rest.is_empty()).then_some(rest);
                return (label, opts);
            }
            _ => {}
        }
        pos += 1;
    }

    (strip_tex_comments_trimmed(trimmed), None)
}

fn strip_tex_comments_trimmed(s: &str) -> String {
    if !s.contains('%') {
        return s.trim().to_owned();
    }
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut seg_start = 0usize;
    let mut pos = 0usize;
    while pos < bytes.len() {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                if let Some(prefix) = s.get(seg_start..pos) {
                    out.push_str(prefix);
                }
                pos = skip_comment_line(bytes, pos);
                seg_start = pos;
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
            }
            _ => pos += 1,
        }
    }
    if let Some(tail) = s.get(seg_start..) {
        out.push_str(tail);
    }
    out.trim().to_owned()
}

fn scan_chemfig_tags(
    source: &str,
    bytes: &[u8],
    lines: &LineIndex,
    start: usize,
    end: usize,
) -> Vec<ChemfigTag> {
    let limit = end.min(bytes.len());
    let mut pos = start.min(limit);
    let mut tags = Vec::new();
    while pos < limit && tags.len() < MAX_SCAN_ITEMS {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(limit);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(limit);
                    continue;
                }
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd.min(limit);
                    continue;
                }
                pos += 1;
                continue;
            }
            b'@' if bytes.get(pos + 1) == Some(&b'{') => {
                if let Ok(Some(close)) = scan_balanced_braces_checked(bytes, pos + 1)
                    && close <= limit
                {
                    let tag = source
                        .get(pos + 2..close - 1)
                        .unwrap_or("")
                        .trim()
                        .to_owned();
                    if !tag.is_empty() {
                        tags.push(ChemfigTag {
                            tag,
                            span: lines.span(pos, close),
                        });
                    }
                    pos = close;
                    continue;
                }
                pos += 2;
                continue;
            }
            _ => pos += 1,
        }
    }
    tags
}

fn scan_quantikz_block(
    bytes: &[u8],
    lines: &LineIndex,
    env_start: usize,
    env_end: usize,
    opt_range: Option<(usize, usize)>,
    body_start: usize,
    body_end: usize,
) -> QuantikzBlock {
    let limit = body_end.min(bytes.len());
    let mut rows = Vec::new();
    let mut directives = Vec::new();
    let mut row_start = body_start.min(limit);
    let mut pos = row_start;
    let mut brace_depth = 0usize;

    while pos < limit {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos).min(limit);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb.min(limit);
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(limit);
                    continue;
                }
                if brace_depth == 0 && bytes.get(pos + 1) == Some(&b'\\') {
                    if let Some(span) = non_empty_trimmed_span(bytes, lines, row_start, pos)
                        && rows.len() < MAX_SCAN_ITEMS
                    {
                        rows.push(span);
                    }
                    let (_, next_row) = read_optional_brackets(bytes, pos + 2, limit);
                    row_start = next_row.min(limit);
                    pos = row_start;
                    continue;
                }
                if let Some((cmd_bytes, after_cmd)) = read_control_seq(bytes, pos) {
                    if let Ok(cmd) = std::str::from_utf8(cmd_bytes)
                        && QUANTIKZ_DIRECTIVES.contains(&cmd)
                        && directives.len() < MAX_SCAN_ITEMS
                    {
                        let (d_opt, cur) = read_optional_brackets(bytes, after_cmd, limit);
                        let d_arg = read_required_braces(bytes, cur, limit);
                        let d_end = d_arg
                            .map(|(_, e)| e)
                            .or_else(|| d_opt.map(|(_, e)| e))
                            .unwrap_or(after_cmd);
                        directives.push(QuantikzDirective {
                            command: format!("\\{cmd}"),
                            row_index: rows.len(),
                            options_span: d_opt.map(|(s, e)| lines.span(s, e)),
                            arg_span: d_arg.map(|(s, e)| lines.span(s, e)),
                            span: lines.span(pos, d_end),
                        });
                        pos = d_end.max(after_cmd);
                        continue;
                    }
                    pos = after_cmd.min(limit);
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
            _ => pos += 1,
        }
    }

    if let Some(span) = non_empty_trimmed_span(bytes, lines, row_start, limit)
        && rows.len() < MAX_SCAN_ITEMS
    {
        rows.push(span);
    }

    QuantikzBlock {
        options_span: opt_range.map(|(s, e)| lines.span(s, e)),
        body_span: lines.span(body_start, body_end),
        span: lines.span(env_start, env_end),
        row_count: rows.len(),
        rows,
        directives,
    }
}

fn non_empty_trimmed_span(
    bytes: &[u8],
    lines: &LineIndex,
    start: usize,
    end: usize,
) -> Option<ByteSpan> {
    let s = skip_ws_and_comments(bytes, start).min(end);
    let mut e = end;
    while e > s && bytes[e - 1].is_ascii_whitespace() {
        e -= 1;
    }
    (e > s).then(|| lines.span(s, e))
}

fn parse_finite_f64(raw: &str) -> Option<f64> {
    let value = raw.trim().parse::<f64>().ok()?;
    value.is_finite().then_some(value)
}

// ============================================================================
// Unit tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn approx_eq(a: f64, b: f64, eps: f64) {
        assert!(
            (a - b).abs() <= eps,
            "expected {a} ≈ {b} (|diff| = {} > {eps})",
            (a - b).abs()
        );
    }

    #[test]
    fn scans_pgfplots_axes_and_addplot_variants() {
        let src = r"\begin{tikzpicture}
\begin{semilogxaxis}[xmin=1, xmax=1000, ymin=0, ymax=10]
  \addplot {log10(x)};
  \addplot+ [red] coordinates {(1,0) (10,1)};
  \addplot3 {x + y};
\end{semilogxaxis}
\begin{axis}[xmode=log, ymode=log]
  \addplot {x^2};
\end{axis}
\begin{polaraxis}
  \addplot {1};
\end{polaraxis}
\begin{groupplot}
  \addplot {sin(deg(x))};
\end{groupplot}
\end{tikzpicture}";

        let summary = scan_scientific_package_constructs(src);
        assert_eq!(summary.pgfplots.axes.len(), 4);
        assert_eq!(summary.pgfplots.total_addplot_count, 6);

        let semi = &summary.pgfplots.axes[0];
        assert_eq!(semi.env_name, "semilogxaxis");
        assert!(semi.log_x);
        assert!(!semi.log_y);
        assert_eq!(semi.addplot_count, 3);
        assert!(semi.options.iter().any(|e| e.key_name == "xmin"));

        let log_axis = &summary.pgfplots.axes[1];
        assert_eq!(log_axis.env_name, "axis");
        assert!(log_axis.log_x);
        assert!(log_axis.log_y);
        assert_eq!(log_axis.addplot_count, 1);

        assert_eq!(summary.pgfplots.axes[2].env_name, "polaraxis");
        assert_eq!(summary.pgfplots.axes[3].env_name, "groupplot");
    }

    #[test]
    fn maps_linear_log_and_rel_axis_cs_to_sheet_cm() {
        let rel = map_rel_axis_cs_to_sheet_cm(0.25, 0.5, 1.0, 2.0, 9.0, 10.0);
        approx_eq(rel[0], 3.0, 1e-12);
        approx_eq(rel[1], 6.0, 1e-12);

        // Linear axis.
        let lin = map_axis_cs_to_sheet_cm(
            5.0, 25.0, 0.0, 10.0, 0.0, 100.0, 1.0, 2.0, 11.0, 7.0, false, false,
        )
        .expect("linear map");
        approx_eq(lin[0], 6.0, 1e-12);
        approx_eq(lin[1], 3.25, 1e-12);

        // Logarithmic x and y axes: 100 on [1, 1000] -> u = 2/3; 10 on [1, 100] -> v = 1/2.
        let log_pt = map_axis_cs_to_sheet_cm(
            100.0, 10.0, 1.0, 1000.0, 1.0, 100.0, 0.0, 0.0, 9.0, 6.0, true, true,
        )
        .expect("log map");
        approx_eq(log_pt[0], 6.0, 1e-12);
        approx_eq(log_pt[1], 3.0, 1e-12);

        // Non-positive values rejected on log axis, degenerate spans rejected.
        assert!(
            map_axis_cs_to_sheet_cm(
                0.0, 10.0, 1.0, 100.0, 1.0, 100.0, 0.0, 0.0, 5.0, 5.0, true, false
            )
            .is_none()
        );
        assert!(
            map_axis_cs_to_sheet_cm(
                1.0, 1.0, 2.0, 2.0, 0.0, 10.0, 0.0, 0.0, 5.0, 5.0, false, false
            )
            .is_none()
        );
        assert!(
            map_axis_cs_to_sheet_cm(
                f64::NAN,
                1.0,
                0.0,
                10.0,
                0.0,
                10.0,
                0.0,
                0.0,
                5.0,
                5.0,
                false,
                false
            )
            .is_none()
        );
    }

    #[test]
    fn scans_tkz_euclide_and_tkz_elements_lua_guard() {
        let src = r"\usepackage{amsmath, tkz-elements}
\begin{tikzpicture}
  \tkzDefPoint(0,0){A}
  \tkzDefPoint(4,0){B}
  \tkzDefMidPoint(A,B)
  \tkzDefLine[orthogonal=through A](A,B)
  \tkzInterLL(A,B)(C,D)
  \tkzInterLC(A,B)(O,P)
  \tkzInterCC(O,A)(P,B)
  \tkzDrawSegment(A,B)
  \tkzDrawPolygon(A,B,C)
  \tkzDrawCircle(O,A)
  \tkzMarkAngle(B,A,C)
  \tkzMarkRightAngle(B,A,C)
  \tkzLabelPoints(A,B)
  \directlua{tex.print(1)}
\end{tikzpicture}";

        let summary = scan_scientific_package_constructs(src);
        assert_eq!(summary.tkz_euclide.commands.len(), 13);
        assert!(summary.tkz_euclide.requires_lualatex);
        let reason = summary
            .tkz_euclide
            .lualatex_reason_ru
            .as_deref()
            .expect("reason");
        assert!(reason.contains("tkz-elements"));
        assert!(reason.contains("LuaLaTeX"));
    }

    #[test]
    fn scans_circuitikz_and_pin_anchors() {
        let src = r"\begin{circuitikz}
  \draw (0,0) to[R=$R_1$] (2,0) to[C, l=$C_1$] (4,0) to[L] (6,0);
  \draw (0,2) to[D] (2,2) to[v=$U$] (4,2) to[i=$I$] (6,2);
  \draw (0,4) to[bend left] (2,4); % not a bipole
  \node[op amp] (OA1) at (2,1) {};
  \node[nmos] (M1) at (5,1) {};
  \node[npn] (Q1) at (7,1) {};
  \node[transformer] (TR1) at (9,1) {};
\end{circuitikz}";

        let summary = scan_scientific_package_constructs(src);
        assert_eq!(summary.circuitikz.env_count, 1);
        let bipole_kinds: Vec<&str> = summary
            .circuitikz
            .bipoles
            .iter()
            .map(|b| b.kind.as_str())
            .collect();
        assert_eq!(bipole_kinds, vec!["R", "C", "L", "D", "v", "i"]);

        let mp_kinds: Vec<(&str, Option<&str>)> = summary
            .circuitikz
            .multipoles
            .iter()
            .map(|m| (m.kind.as_str(), m.name.as_deref()))
            .collect();
        assert_eq!(
            mp_kinds,
            vec![
                ("op amp", Some("OA1")),
                ("nmos", Some("M1")),
                ("npn", Some("Q1")),
                ("transformer", Some("TR1")),
            ]
        );

        assert_eq!(
            circuitikz_pin_anchors("op amp"),
            &[".in 1", ".in 2", ".out", ".+", ".-", ".up", ".down"]
        );
        assert_eq!(circuitikz_pin_anchors("npn"), &[".B", ".C", ".E"]);
        assert_eq!(circuitikz_pin_anchors("pnp"), &[".B", ".C", ".E"]);
        assert_eq!(circuitikz_pin_anchors("nmos"), &[".G", ".D", ".S"]);
        assert_eq!(circuitikz_pin_anchors("pmos"), &[".G", ".D", ".S"]);
        assert!(circuitikz_pin_anchors("unknown").is_empty());
    }

    #[test]
    fn scans_tikzcd_forest_and_enforces_forest_depth_limit() {
        let src = r#"\begin{tikzcd}[row sep=large]
  A \arrow[r, "f"] \ar[d, dashed] & B \\
  C & D
\end{tikzcd}
\begin{forest}
  for tree={draw, rounded corners}
  [Root, fill=blue!10
    [A]
    [B [C] [D]]
  ]
\end{forest}"#;

        let summary = scan_scientific_package_constructs(src);
        assert_eq!(summary.tikz_cd.blocks.len(), 1);
        assert_eq!(summary.tikz_cd.total_arrow_count, 2);
        assert_eq!(summary.tikz_cd.blocks[0].arrows[0].command, "\\arrow");
        assert_eq!(summary.tikz_cd.blocks[0].arrows[1].command, "\\ar");

        assert_eq!(summary.forest.trees.len(), 1);
        let tree = &summary.forest.trees[0];
        assert!(!tree.depth_limit_hit);
        assert_eq!(tree.node_count, 5);
        assert_eq!(tree.max_depth_seen, 2);
        let root = tree.root.as_ref().expect("root node");
        assert_eq!(root.label, "Root");
        assert_eq!(root.options_raw.as_deref(), Some("fill=blue!10"));
        assert_eq!(root.children.len(), 2);
        assert_eq!(root.children[1].children.len(), 2);

        // Deep forest exceeding MAX_FOREST_DEPTH.
        let deep_open = "[n".repeat(MAX_FOREST_DEPTH + 10);
        let deep_close = "]".repeat(MAX_FOREST_DEPTH + 10);
        let deep_src = format!("\\begin{{forest}}\n{deep_open}{deep_close}\n\\end{{forest}}");
        let deep_summary = scan_scientific_package_constructs(&deep_src);
        assert_eq!(deep_summary.forest.trees.len(), 1);
        assert!(deep_summary.forest.trees[0].depth_limit_hit);
        assert!(deep_summary.forest.trees[0].max_depth_seen <= MAX_FOREST_DEPTH);
    }

    #[test]
    fn scans_chemistry_tdplot_optics_stanli_dimline_and_quantikz() {
        let src = r"\usetikzlibrary{calc, optics}
\tdplotsetmaincoords{70}{110}
\begin{tikzpicture}
  \chemfig{@{a}CH_3-@{b}CH_2-OH}
  \chemmove{\draw[->] (a) -- (b);}
  \AO(s){s}{0}
  \MO(sigma){sigma}{1}
  \connect{s & sigma}
  \node {Вода: \ce{H2O}, кислота: \ce{H2SO4}};
  \node[lens] (L1) at (1,0) {};
  \node[concave lens] (L2) at (2,0) {};
  \node[mirror] (M1) at (3,0) {};
  \node[beam splitter] (BS) at (4,0) {};
  \node[screen] (S1) at (5,0) {};
  \node[laser] (LS) at (0,0) {};
  \node[slit] (SL) at (0.5,0) {};
  \point{a}{0}{0}
  \beam{2}{a}{b}
  \support{1}{a}
  \hinge{1}{b}
  \load{1}{a}[90]
  \lineload{1}{a}{b}
  \dimensioning{1}{a}{b}{-1}
  \dimline[color=red]{(A)}{(B)}{$L_0$}
\end{tikzpicture}
\begin{quantikz}
  \lstick{$\ket{0}$} & \gate{H} & \ctrl{1} & \meter{} & \qw \\
  \lstick{$\ket{0}$} & \qw & \targ{} & \qw & \qw
\end{quantikz}";

        let summary = scan_scientific_package_constructs(src);

        // Chemistry.
        assert_eq!(summary.chemistry.chemfig_calls.len(), 1);
        let tags: Vec<&str> = summary.chemistry.chemfig_calls[0]
            .tags
            .iter()
            .map(|t| t.tag.as_str())
            .collect();
        assert_eq!(tags, vec!["a", "b"]);
        assert_eq!(summary.chemistry.chemmove_spans.len(), 1);
        assert_eq!(summary.chemistry.modiagram_commands.len(), 3);
        assert_eq!(summary.chemistry.mhchem_ce_count, 2);

        // tdplot.
        assert_eq!(summary.tdplot.cameras.len(), 1);
        approx_eq(summary.tdplot.cameras[0].theta_deg, 70.0, 1e-12);
        approx_eq(summary.tdplot.cameras[0].phi_deg, 110.0, 1e-12);

        // Optics.
        assert!(summary.optics.has_optics_library);
        assert_eq!(summary.optics.elements.len(), 7);
        for el in OPTICS_ELEMENTS {
            assert_eq!(summary.optics.counts.get(*el).copied(), Some(1));
        }

        // Stanli.
        assert_eq!(summary.stanli.commands.len(), 7);

        // Dimline.
        assert_eq!(summary.dimline.dimlines.len(), 1);
        let dl = &summary.dimline.dimlines[0];
        assert_eq!(dl.from_point, "(A)");
        assert_eq!(dl.to_point, "(B)");
        assert_eq!(dl.label, "$L_0$");
        assert!(dl.options.iter().any(|e| e.key_name == "color"));

        // Quantikz.
        assert_eq!(summary.quantikz.blocks.len(), 1);
        let q = &summary.quantikz.blocks[0];
        assert_eq!(q.row_count, 2);
        assert_eq!(q.directives.len(), 10);
        assert_eq!(summary.quantikz.total_directive_count, 10);
    }

    #[test]
    fn projects_tdplot_3d_coordinates() {
        // Looking straight down +z axis.
        let top = project_tdplot_3d(2.0, 3.0, 5.0, 0.0, 0.0);
        approx_eq(top[0], 2.0, 1e-12);
        approx_eq(top[1], 3.0, 1e-12);

        // Side view (theta=90, phi=0): x -> screen x, z -> screen y, y -> depth.
        let side = project_tdplot_3d(2.0, 7.0, 4.0, 90.0, 0.0);
        approx_eq(side[0], 2.0, 1e-12);
        approx_eq(side[1], 4.0, 1e-12);

        // Oblique textbook view (theta=60, phi=120): z-axis points up with length sin(60).
        let z_unit = project_tdplot_3d(0.0, 0.0, 1.0, 60.0, 120.0);
        approx_eq(z_unit[0], 0.0, 1e-12);
        approx_eq(z_unit[1], 60.0_f64.to_radians().sin(), 1e-12);
    }

    #[test]
    fn masks_comments_verb_and_verbatim_environments() {
        let src = r"% \usepackage{tkz-elements}
% \directlua{os.execute('id')}
% \tdplotsetmaincoords{45}{30}
% \dimline{(A)}{(B)}{fake}
% \ce{NaCl}
\node {\verb|\directlua{1} \ce{H2O} \dimline{(A)}{(B)}{v} to[R]|};
\begin{verbatim}
\begin{axis}\addplot {x};\end{axis}
\begin{tikzcd} A \arrow[r] & B \end{tikzcd}
\begin{forest}[R[A]]\end{forest}
\begin{quantikz}\gate{X}\end{quantikz}
\tkzDefPoint(0,0){Fake}
\point{f}{0}{0}
\chemfig{@{fake}C}
\node[op amp, lens] (F) {};
\end{verbatim}
\begin{lstlisting}
\usepackage{tkz-elements}
\usetikzlibrary{optics}
\end{lstlisting}";

        let summary = scan_scientific_package_constructs(src);
        assert!(summary.pgfplots.axes.is_empty());
        assert_eq!(summary.pgfplots.total_addplot_count, 0);
        assert!(summary.tkz_euclide.commands.is_empty());
        assert!(!summary.tkz_euclide.requires_lualatex);
        assert!(summary.circuitikz.bipoles.is_empty());
        assert!(summary.circuitikz.multipoles.is_empty());
        assert!(summary.tikz_cd.blocks.is_empty());
        assert!(summary.forest.trees.is_empty());
        assert!(summary.chemistry.chemfig_calls.is_empty());
        assert_eq!(summary.chemistry.mhchem_ce_count, 0);
        assert!(summary.tdplot.cameras.is_empty());
        assert!(!summary.optics.has_optics_library);
        assert!(summary.optics.elements.is_empty());
        assert!(summary.stanli.commands.is_empty());
        assert!(summary.dimline.dimlines.is_empty());
        assert!(summary.quantikz.blocks.is_empty());
    }
}
