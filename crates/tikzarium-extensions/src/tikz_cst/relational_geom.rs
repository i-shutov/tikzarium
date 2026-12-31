//! Clean-`.tex` node inspection (`shapes.*`, `multipart`, `label`/`pin`, `fit`, `positioning`),
//! live analytic and De Casteljau Cubic Bézier curve `intersections`, `through` radius, and
//! `angles`/`quotes`/`babel` compatibility warning helpers.

use serde::{Deserialize, Serialize};

use crate::tikz_cst::ctm::parse_tex_length_cm;
use crate::tikz_cst::lexer::{
    LineIndex, extract_node_name_and_at, is_escaped, read_control_seq, scan_balanced_braces,
    scan_balanced_brackets, scan_balanced_parens_checked, scan_statement_until_semicolon,
    skip_comment_line, skip_verb, skip_verbatim_env, skip_ws_and_comments,
};
use crate::tikz_cst::model::ByteSpan;
use crate::tikz_cst::pgfkeys::{parse_pgfkeys_ast, strip_outer_braces};

/// Maximum number of deduplicated intersection points returned by [`intersect_curves`].
pub const MAX_INTERSECTION_HITS: usize = 64;

/// Maximum De Casteljau subdivision depth before falling back to chord intersection.
const MAX_SUBDIV_DEPTH: usize = 24;

/// Hard budget on subdivision tree visits to bound worst-case CPU time.
const MAX_SUBDIV_STEPS: usize = 16_384;

/// Default TikZ `positioning` `node distance` in cm (`1cm and 1cm`).
const DEFAULT_NODE_DISTANCE_CM: f64 = 1.0;

/// Small geometric epsilon used for degeneracy checks.
const GEOM_EPS: f64 = 1e-12;

/// Number of cubic Bézier segments used to approximate a full ellipse (`22.5°` each,
/// relative radial error `~6.6e-8`).
const ELLIPSE_CUBIC_SEGMENTS: usize = 16;

/// Known bare TikZ shape keywords accepted without `shape=...`.
const KNOWN_SHAPES: &[&str] = &[
    "rectangle",
    "circle",
    "ellipse",
    "diamond",
    "trapezium",
    "regular polygon",
    "star",
    "isosceles triangle",
    "kite",
    "dart",
    "signal",
    "cloud",
    "cylinder",
    "semicircle",
    "chamfered rectangle",
    "rounded rectangle",
    "single arrow",
    "double arrow",
    "arrow box",
    "forbidden sign",
    "cross out",
    "strike out",
    "coordinate",
    "rectangle split",
    "circle split",
    "ellipse split",
    "split circle",
    "record",
];

/// Recognized TikZ `positioning` directional keys.
const POSITIONING_DIRS: &[&str] = &[
    "above left",
    "above right",
    "below left",
    "below right",
    "base left",
    "base right",
    "mid left",
    "mid right",
    "above",
    "below",
    "left",
    "right",
];

type CubicPts = [[f64; 2]; 4];

/// Single part inside a `shapes.multipart` node (`\nodepart{...}`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MultipartPart {
    pub name: String,
    pub content: String,
    pub span: ByteSpan,
}

/// Parsed `label=...` or `pin=...` option attached to a TikZ node.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct NodeLabelOrPin {
    pub is_pin: bool,
    pub options_raw: Option<String>,
    pub angle_or_dir: Option<String>,
    pub text: String,
}

/// Parsed relative placement specification from the TikZ `positioning` library.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PositioningSpec {
    pub direction: String,
    pub distance_y_cm: f64,
    pub distance_x_cm: f64,
    pub target: String,
    pub anchor: Option<String>,
    pub on_grid: bool,
}

/// High-level lossless specification extracted from a Clean-`.tex` node-like statement
/// (`\node`, `\coordinate`, `\pic`, `\matrix`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CleanNodeSpec {
    pub command: String,
    pub name: Option<String>,
    pub shape: Option<String>,
    pub at_raw: Option<String>,
    pub options_raw: Option<String>,
    pub positioning: Option<PositioningSpec>,
    pub fit_targets: Vec<String>,
    pub minimum_width: Option<String>,
    pub minimum_height: Option<String>,
    pub minimum_size: Option<String>,
    pub inner_sep: Option<String>,
    pub outer_sep: Option<String>,
    pub text_width: Option<String>,
    pub align: Option<String>,
    pub parts: Vec<MultipartPart>,
    pub labels_and_pins: Vec<NodeLabelOrPin>,
    pub span: ByteSpan,
}

/// Analytic or parametric 2D curve supported by [`intersect_curves`].
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum Curve2D {
    Line {
        a: [f64; 2],
        b: [f64; 2],
    },
    Circle {
        cx: f64,
        cy: f64,
        r: f64,
    },
    Ellipse {
        cx: f64,
        cy: f64,
        rx: f64,
        ry: f64,
    },
    Arc {
        cx: f64,
        cy: f64,
        r: f64,
        start_deg: f64,
        end_deg: f64,
    },
    CubicBezier {
        p0: [f64; 2],
        p1: [f64; 2],
        p2: [f64; 2],
        p3: [f64; 2],
    },
}

#[derive(Clone, Copy, Debug)]
struct Aabb {
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
}

impl Aabb {
    fn from_points(pts: &[[f64; 2]]) -> Self {
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        for &[x, y] in pts {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
        Self {
            min_x,
            min_y,
            max_x,
            max_y,
        }
    }

    fn overlaps(&self, other: &Self, pad: f64) -> bool {
        self.min_x - pad <= other.max_x
            && self.max_x + pad >= other.min_x
            && self.min_y - pad <= other.max_y
            && self.max_y + pad >= other.min_y
    }

    fn overlap_midpoint(&self, other: &Self) -> Option<([f64; 2], f64)> {
        let min_x = self.min_x.max(other.min_x);
        let max_x = self.max_x.min(other.max_x);
        let min_y = self.min_y.max(other.min_y);
        let max_y = self.max_y.min(other.max_y);
        if min_x <= max_x && min_y <= max_y {
            let max_dim = (max_x - min_x).max(max_y - min_y);
            Some(([0.5 * (min_x + max_x), 0.5 * (min_y + max_y)], max_dim))
        } else {
            None
        }
    }

    fn diagonal(&self) -> f64 {
        (self.max_x - self.min_x).hypot(self.max_y - self.min_y)
    }
}

fn make_abs_span(
    lines: &LineIndex,
    base_offset: usize,
    start_line: usize,
    local_start: usize,
    local_end: usize,
) -> ByteSpan {
    let base_line = start_line.max(1);
    let local = lines.span(local_start, local_end);
    ByteSpan {
        start: base_offset + local.start,
        end: base_offset + local.end,
        line_start: base_line + local.line_start.saturating_sub(1),
        line_end: base_line + local.line_end.saturating_sub(1),
    }
}

fn trim_right_ws(bytes: &[u8], start: usize, mut end: usize) -> usize {
    while end > start && bytes[end - 1].is_ascii_whitespace() {
        end -= 1;
    }
    end
}

fn trim_ws_bounds(src: &str, start: usize, end: usize) -> (usize, usize) {
    let bytes = src.as_bytes();
    let mut s = start.min(bytes.len());
    let mut e = end.max(s).min(bytes.len());
    while s < e && bytes[s].is_ascii_whitespace() {
        s += 1;
    }
    while e > s && bytes[e - 1].is_ascii_whitespace() {
        e -= 1;
    }
    (s, e)
}

/// Inspect a single Clean-`.tex` node-like statement (`\node`, `\coordinate`, `\pic`, `\matrix`)
/// extracting shape, sizing/padding, `positioning`, `fit`, `label`/`pin`, and `\nodepart` spans.
#[must_use]
pub fn parse_clean_node_spec(
    stmt_src: &str,
    base_offset: usize,
    start_line: usize,
) -> Option<CleanNodeSpec> {
    let bytes = stmt_src.as_bytes();
    let lines = LineIndex::new(bytes);
    let cmd_start = skip_ws_and_comments(bytes, 0);
    let (cmd_bytes, after_cmd) = read_control_seq(bytes, cmd_start)?;
    if !matches!(cmd_bytes, b"node" | b"coordinate" | b"pic" | b"matrix") {
        return None;
    }
    let command = std::str::from_utf8(&bytes[cmd_start..after_cmd])
        .ok()?
        .to_owned();

    let stmt_end = scan_statement_until_semicolon(bytes, cmd_start)
        .unwrap_or_else(|| trim_right_ws(bytes, cmd_start, bytes.len()));
    let stmt_span = make_abs_span(&lines, base_offset, start_line, cmd_start, stmt_end);
    let node_parts = extract_node_name_and_at(bytes, after_cmd, stmt_end);

    let at_raw = node_parts
        .at_coord
        .and_then(|(s, e)| stmt_src.get(s..e))
        .map(str::to_owned);
    let options_raw = node_parts
        .options
        .and_then(|(s, e)| stmt_src.get(s..e))
        .map(str::to_owned);

    let mut shape: Option<String> = None;
    let mut positioning: Option<PositioningSpec> = None;
    let mut fit_targets: Vec<String> = Vec::new();
    let mut minimum_width: Option<String> = None;
    let mut minimum_height: Option<String> = None;
    let mut minimum_size: Option<String> = None;
    let mut inner_sep: Option<String> = None;
    let mut outer_sep: Option<String> = None;
    let mut text_width: Option<String> = None;
    let mut align: Option<String> = None;
    let mut labels_and_pins: Vec<NodeLabelOrPin> = Vec::new();

    if let Some((opt_start, opt_end)) = node_parts.options
        && let Some(opt_slice) = stmt_src.get(opt_start..opt_end)
    {
        let opt_line = start_line.max(1) + lines.line_at(opt_start).saturating_sub(1);
        let entries = parse_pgfkeys_ast(opt_slice, base_offset + opt_start, opt_line);

        // Pre-pass: capture `on grid` and `node distance` regardless of option order.
        let mut on_grid = false;
        let mut default_dy_cm = DEFAULT_NODE_DISTANCE_CM;
        let mut default_dx_cm = DEFAULT_NODE_DISTANCE_CM;
        for entry in &entries {
            let key = entry.key_name.trim();
            if key == "on grid" {
                on_grid = match entry.value_raw.as_deref().map(strip_outer_braces) {
                    None => true,
                    Some(v) => !v.eq_ignore_ascii_case("false"),
                };
            } else if key == "node distance"
                && let Some(val) = entry.value_raw.as_deref()
                && let Some((dy, dx)) = parse_node_distance_pair(val)
            {
                default_dy_cm = dy;
                default_dx_cm = dx;
            }
        }

        for entry in &entries {
            let key = entry.key_name.trim();
            let val_opt = entry.value_raw.as_deref().map(|v| v.trim().to_owned());
            let clean_val = || entry.value_raw.as_deref().map(strip_outer_braces);

            if entry.handler.is_some() {
                continue;
            }
            match key {
                "shape" => {
                    if let Some(v) = clean_val().filter(|s| !s.is_empty()) {
                        shape = Some(v.to_owned());
                    }
                }
                "fit" => {
                    if let Some(v) = entry.value_raw.as_deref() {
                        fit_targets = parse_fit_targets(v);
                    }
                }
                "minimum width" => minimum_width = val_opt,
                "minimum height" => minimum_height = val_opt,
                "minimum size" => minimum_size = val_opt,
                "inner sep" => inner_sep = val_opt,
                "outer sep" => outer_sep = val_opt,
                "text width" => text_width = val_opt,
                "align" => align = val_opt,
                "label" => {
                    if let Some(parsed) = parse_label_or_pin(false, entry.value_raw.as_deref()) {
                        labels_and_pins.push(parsed);
                    }
                }
                "pin" => {
                    if let Some(parsed) = parse_label_or_pin(true, entry.value_raw.as_deref()) {
                        labels_and_pins.push(parsed);
                    }
                }
                other if POSITIONING_DIRS.contains(&other) => {
                    if let Some(val) = entry.value_raw.as_deref()
                        && let Some(pos_spec) = parse_positioning_value(
                            other,
                            val,
                            default_dy_cm,
                            default_dx_cm,
                            on_grid,
                        )
                    {
                        positioning = Some(pos_spec);
                    }
                }
                other if entry.value_raw.is_none() && KNOWN_SHAPES.contains(&other) => {
                    shape = Some(other.to_owned());
                }
                _ => {}
            }
        }
    }

    let parts = if let Some((cs, ce)) = node_parts.content
        && ce >= cs + 2
    {
        parse_multipart_parts(stmt_src, &lines, base_offset, start_line, cs + 1, ce - 1)
    } else {
        Vec::new()
    };

    Some(CleanNodeSpec {
        command,
        name: node_parts.name,
        shape,
        at_raw,
        options_raw,
        positioning,
        fit_targets,
        minimum_width,
        minimum_height,
        minimum_size,
        inner_sep,
        outer_sep,
        text_width,
        align,
        parts,
        labels_and_pins,
        span: stmt_span,
    })
}

/// Resolve a positioned node center in cm for either `on grid` (center-to-center) or
/// border-to-border placement relative to `target_center` with `target_size` and
/// `node_size` (`(w, h)`).
#[must_use]
pub fn resolve_positioned_center(
    spec: &PositioningSpec,
    target_center: (f64, f64),
    target_size: (f64, f64),
    node_size: (f64, f64),
) -> (f64, f64) {
    let (tx, ty) = target_center;
    let (tw, th) = (target_size.0.max(0.0), target_size.1.max(0.0));
    let (nw, nh) = (node_size.0.max(0.0), node_size.1.max(0.0));

    let half_dx = if spec.on_grid { 0.0 } else { 0.5 * (tw + nw) };
    let half_dy = if spec.on_grid { 0.0 } else { 0.5 * (th + nh) };
    let ox = half_dx + spec.distance_x_cm;
    let oy = half_dy + spec.distance_y_cm;

    match spec.direction.trim().to_ascii_lowercase().as_str() {
        "above" => (tx, ty + oy),
        "below" => (tx, ty - oy),
        "right" | "base right" | "mid right" => (tx + ox, ty),
        "left" | "base left" | "mid left" => (tx - ox, ty),
        "above right" => (tx + ox, ty + oy),
        "above left" => (tx - ox, ty + oy),
        "below right" => (tx + ox, ty - oy),
        "below left" => (tx - ox, ty - oy),
        _ => (tx, ty),
    }
}

/// Compute the axis-aligned bounding box `[min_x, min_y, max_x, max_y]` enclosing all points
/// and boxes (`[x0, y0, x1, y1]`), expanded on each side by `inner_sep_cm.max(0.0)`.
#[must_use]
pub fn compute_fit_bounds(points_and_boxes: &[[f64; 4]], inner_sep_cm: f64) -> Option<[f64; 4]> {
    if points_and_boxes.is_empty() || !inner_sep_cm.is_finite() {
        return None;
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;

    for &[x0, y0, x1, y1] in points_and_boxes {
        if !(x0.is_finite() && y0.is_finite() && x1.is_finite() && y1.is_finite()) {
            return None;
        }
        min_x = min_x.min(x0.min(x1));
        min_y = min_y.min(y0.min(y1));
        max_x = max_x.max(x0.max(x1));
        max_y = max_y.max(y0.max(y1));
    }

    let sep = inner_sep_cm.max(0.0);
    Some([min_x - sep, min_y - sep, max_x + sep, max_y + sep])
}

/// Compute deduplicated intersection points (at most [`MAX_INTERSECTION_HITS`]) between two
/// [`Curve2D`] primitives within `tol_cm` (clamped to `[1e-5, 1e-1]`).
#[must_use]
pub fn intersect_curves(c1: &Curve2D, c2: &Curve2D, tol_cm: f64) -> Vec<[f64; 2]> {
    let tol = if tol_cm.is_finite() {
        tol_cm.clamp(1e-5, 1e-1)
    } else {
        1e-3
    };
    let mut hits = Vec::new();
    let mut steps_left = MAX_SUBDIV_STEPS;

    match (*c1, *c2) {
        (Curve2D::Line { a, b }, Curve2D::Line { a: c, b: d }) => {
            if let Some(pt) = intersect_segment_segment(a, b, c, d) {
                hits.push(pt);
            }
        }
        (Curve2D::Line { a, b }, Curve2D::Circle { cx, cy, r })
        | (Curve2D::Circle { cx, cy, r }, Curve2D::Line { a, b }) => {
            hits.extend(intersect_line_circle(a, b, cx, cy, r, tol));
        }
        (Curve2D::Line { a, b }, Curve2D::Ellipse { cx, cy, rx, ry })
        | (Curve2D::Ellipse { cx, cy, rx, ry }, Curve2D::Line { a, b }) => {
            hits.extend(intersect_line_ellipse(a, b, cx, cy, rx, ry, tol));
        }
        (
            Curve2D::Line { a, b },
            Curve2D::Arc {
                cx,
                cy,
                r,
                start_deg,
                end_deg,
            },
        )
        | (
            Curve2D::Arc {
                cx,
                cy,
                r,
                start_deg,
                end_deg,
            },
            Curve2D::Line { a, b },
        ) => {
            for pt in intersect_line_circle(a, b, cx, cy, r, tol) {
                if angle_on_arc(cx, cy, r, pt, start_deg, end_deg, tol) {
                    hits.push(pt);
                }
            }
        }
        (
            Curve2D::Circle {
                cx: x1,
                cy: y1,
                r: r1,
            },
            Curve2D::Circle {
                cx: x2,
                cy: y2,
                r: r2,
            },
        ) => {
            hits.extend(intersect_circle_circle(x1, y1, r1, x2, y2, r2, tol));
        }
        (
            Curve2D::Circle {
                cx: x1,
                cy: y1,
                r: r1,
            },
            Curve2D::Arc {
                cx: x2,
                cy: y2,
                r: r2,
                start_deg,
                end_deg,
            },
        )
        | (
            Curve2D::Arc {
                cx: x2,
                cy: y2,
                r: r2,
                start_deg,
                end_deg,
            },
            Curve2D::Circle {
                cx: x1,
                cy: y1,
                r: r1,
            },
        ) => {
            for pt in intersect_circle_circle(x1, y1, r1, x2, y2, r2, tol) {
                if angle_on_arc(x2, y2, r2, pt, start_deg, end_deg, tol) {
                    hits.push(pt);
                }
            }
        }
        (
            Curve2D::Arc {
                cx: x1,
                cy: y1,
                r: r1,
                start_deg: s1,
                end_deg: e1,
            },
            Curve2D::Arc {
                cx: x2,
                cy: y2,
                r: r2,
                start_deg: s2,
                end_deg: e2,
            },
        ) => {
            for pt in intersect_circle_circle(x1, y1, r1, x2, y2, r2, tol) {
                if angle_on_arc(x1, y1, r1, pt, s1, e1, tol)
                    && angle_on_arc(x2, y2, r2, pt, s2, e2, tol)
                {
                    hits.push(pt);
                }
            }
        }
        (Curve2D::CubicBezier { p0, p1, p2, p3 }, Curve2D::Line { a, b })
        | (Curve2D::Line { a, b }, Curve2D::CubicBezier { p0, p1, p2, p3 }) => {
            subdivide_cubic_vs_line([p0, p1, p2, p3], a, b, tol, 0, &mut steps_left, &mut hits);
        }
        (
            Curve2D::CubicBezier { p0, p1, p2, p3 },
            Curve2D::CubicBezier {
                p0: q0,
                p1: q1,
                p2: q2,
                p3: q3,
            },
        ) => {
            subdivide_cubic_vs_cubic(
                [p0, p1, p2, p3],
                [q0, q1, q2, q3],
                tol,
                0,
                &mut steps_left,
                &mut hits,
            );
        }
        (Curve2D::CubicBezier { p0, p1, p2, p3 }, other)
        | (other, Curve2D::CubicBezier { p0, p1, p2, p3 }) => {
            subdivide_cubic_vs_analytic(
                [p0, p1, p2, p3],
                other,
                tol,
                0,
                &mut steps_left,
                &mut hits,
            );
        }
        (Curve2D::Ellipse { cx, cy, rx, ry }, other)
        | (other, Curve2D::Ellipse { cx, cy, rx, ry }) => {
            for seg in ellipse_to_cubics(cx, cy, rx, ry) {
                if hits.len() >= MAX_INTERSECTION_HITS || steps_left == 0 {
                    break;
                }
                match other {
                    Curve2D::Ellipse {
                        cx: cx2,
                        cy: cy2,
                        rx: rx2,
                        ry: ry2,
                    } => {
                        for seg2 in ellipse_to_cubics(cx2, cy2, rx2, ry2) {
                            if hits.len() >= MAX_INTERSECTION_HITS || steps_left == 0 {
                                break;
                            }
                            subdivide_cubic_vs_cubic(seg, seg2, tol, 0, &mut steps_left, &mut hits);
                        }
                    }
                    _ => {
                        subdivide_cubic_vs_analytic(seg, other, tol, 0, &mut steps_left, &mut hits);
                    }
                }
            }
        }
    }

    let dedup_eps = (tol * 2.5).max(1e-4);
    dedup_points(&mut hits, dedup_eps);
    hits.truncate(MAX_INTERSECTION_HITS);
    hits
}

/// Compute the radius in cm of a circle centered at `center` passing through `through_pt`.
#[must_use]
pub fn circle_through_radius(center: [f64; 2], through_pt: [f64; 2]) -> f64 {
    (through_pt[0] - center[0]).hypot(through_pt[1] - center[1])
}

/// Detect the classic TikZ `quotes` + Russian `babel` incompatibility where `\pic["..."]`
/// shorthand quotes fail because `"` is made active by `babel` without `\usetikzlibrary{babel}`.
#[must_use]
pub fn detect_quotes_babel_warning(source: &str) -> bool {
    let bytes = source.as_bytes();
    let mut pos = 0usize;
    let mut has_babel_pkg = false;
    let mut babel_has_russian = false;
    let mut docclass_has_russian = false;
    let mut has_babel_tikz_lib = false;
    let mut has_pic_quotes = false;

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
                    match cmd {
                        b"documentclass" => {
                            if let Some((opts, _arg, end)) = read_opt_and_brace(bytes, after_cmd) {
                                if let Some(opt_slice) = opts.and_then(|(s, e)| source.get(s..e))
                                    && list_contains_token(opt_slice, "russian")
                                {
                                    docclass_has_russian = true;
                                }
                                pos = end;
                                continue;
                            }
                        }
                        b"usepackage" => {
                            if let Some((opts, arg, end)) = read_opt_and_brace(bytes, after_cmd) {
                                if let Some(arg_slice) = source.get(arg.0..arg.1)
                                    && list_contains_exact(arg_slice, "babel")
                                {
                                    has_babel_pkg = true;
                                    if let Some(opt_slice) =
                                        opts.and_then(|(s, e)| source.get(s..e))
                                        && list_contains_token(opt_slice, "russian")
                                    {
                                        babel_has_russian = true;
                                    }
                                }
                                pos = end;
                                continue;
                            }
                        }
                        b"selectlanguage" | b"babelprovide" => {
                            let cur = skip_ws_and_comments(bytes, after_cmd);
                            let cur = if bytes.get(cur) == Some(&b'[') {
                                scan_balanced_brackets(bytes, cur).unwrap_or(cur)
                            } else {
                                cur
                            };
                            let open = skip_ws_and_comments(bytes, cur);
                            if bytes.get(open) == Some(&b'{')
                                && let Some(close) = scan_balanced_braces(bytes, open)
                            {
                                if let Some(arg_slice) = source.get(open + 1..close - 1)
                                    && list_contains_token(arg_slice, "russian")
                                {
                                    babel_has_russian = true;
                                }
                                pos = close;
                                continue;
                            }
                        }
                        b"usetikzlibrary" => {
                            let open = skip_ws_and_comments(bytes, after_cmd);
                            if bytes.get(open) == Some(&b'{')
                                && let Some(close) = scan_balanced_braces(bytes, open)
                            {
                                if let Some(arg_slice) = source.get(open + 1..close - 1)
                                    && list_contains_exact(arg_slice, "babel")
                                {
                                    has_babel_tikz_lib = true;
                                }
                                pos = close;
                                continue;
                            }
                        }
                        b"pic" => {
                            if let Some(after_opts) = check_pic_quotes_option(source, after_cmd) {
                                has_pic_quotes = true;
                                pos = after_opts;
                                continue;
                            }
                        }
                        _ => {}
                    }
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
            }
            b'p' => {
                let prev_ok = pos == 0
                    || !matches!(
                        bytes[pos - 1],
                        b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'\\'
                    );
                if prev_ok
                    && bytes[pos..].starts_with(b"pic")
                    && !bytes
                        .get(pos + 3)
                        .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_')
                    && let Some(after_opts) = check_pic_quotes_option(source, pos + 3)
                {
                    has_pic_quotes = true;
                    pos = after_opts;
                    continue;
                }
                pos += 1;
            }
            _ => pos += 1,
        }
    }

    has_babel_pkg
        && (babel_has_russian || docclass_has_russian)
        && has_pic_quotes
        && !has_babel_tikz_lib
}

// ---------------------------------------------------------------------------
// Internal helpers: node options, positioning, fit, label/pin, multipart
// ---------------------------------------------------------------------------

fn parse_node_distance_pair(raw: &str) -> Option<(f64, f64)> {
    let s = strip_outer_braces(raw).trim();
    if let Some((y_raw, x_raw)) = split_on_and_keyword(s) {
        let dy = parse_tex_length_cm(y_raw)?;
        let dx = parse_tex_length_cm(x_raw)?;
        Some((dy, dx))
    } else {
        let d = parse_tex_length_cm(s)?;
        Some((d, d))
    }
}

fn split_on_and_keyword(raw: &str) -> Option<(&str, &str)> {
    let bytes = raw.as_bytes();
    let mut brace_depth = 0usize;
    let mut i = 0usize;
    while i + 3 <= bytes.len() {
        match bytes[i] {
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'a' | b'A' if brace_depth == 0 => {
                let prev_ws = i > 0 && bytes[i - 1].is_ascii_whitespace();
                let next_ws = i + 3 < bytes.len() && bytes[i + 3].is_ascii_whitespace();
                if prev_ws && next_ws && bytes[i..i + 3].eq_ignore_ascii_case(b"and") {
                    return Some((raw[..i].trim(), raw[i + 3..].trim()));
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

fn split_on_of_keyword(raw: &str) -> Option<(&str, &str)> {
    let bytes = raw.as_bytes();
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut i = 0usize;
    while i + 2 <= bytes.len() {
        match bytes[i] {
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'(' if brace_depth == 0 => paren_depth += 1,
            b')' if brace_depth == 0 => paren_depth = paren_depth.saturating_sub(1),
            b'o' | b'O' if brace_depth == 0 && paren_depth == 0 => {
                let prev_ok = i == 0 || bytes[i - 1].is_ascii_whitespace();
                let next_ok = i + 2 < bytes.len() && bytes[i + 2].is_ascii_whitespace();
                if prev_ok && next_ok && bytes[i..i + 2].eq_ignore_ascii_case(b"of") {
                    return Some((raw[..i].trim(), raw[i + 2..].trim()));
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

fn parse_positioning_value(
    direction: &str,
    raw: &str,
    default_dy_cm: f64,
    default_dx_cm: f64,
    on_grid: bool,
) -> Option<PositioningSpec> {
    let cleaned = strip_outer_braces(raw).trim();
    let (dist_part, target_raw) = split_on_of_keyword(cleaned)?;
    if target_raw.is_empty() {
        return None;
    }

    let is_vert = matches!(direction, "above" | "below");
    let is_horiz = matches!(
        direction,
        "left" | "right" | "base left" | "base right" | "mid left" | "mid right"
    );

    let (distance_y_cm, distance_x_cm) = if dist_part.is_empty() {
        if is_vert {
            (default_dy_cm, 0.0)
        } else if is_horiz {
            (0.0, default_dx_cm)
        } else {
            (default_dy_cm, default_dx_cm)
        }
    } else if let Some((y_raw, x_raw)) = split_on_and_keyword(dist_part) {
        (parse_tex_length_cm(y_raw)?, parse_tex_length_cm(x_raw)?)
    } else {
        let d = parse_tex_length_cm(dist_part)?;
        if is_vert {
            (d, 0.0)
        } else if is_horiz {
            (0.0, d)
        } else {
            (d, d)
        }
    };

    let mut target_clean = target_raw.trim();
    if let Some(inner) = target_clean
        .strip_prefix('(')
        .and_then(|rest| rest.strip_suffix(')'))
    {
        target_clean = inner.trim();
    }
    if target_clean.is_empty() {
        return None;
    }

    let (target, anchor) = match target_clean.split_once('.') {
        Some((name, anc)) if !name.trim().is_empty() && !anc.trim().is_empty() => {
            (name.trim().to_owned(), Some(anc.trim().to_owned()))
        }
        _ => (target_clean.to_owned(), None),
    };

    Some(PositioningSpec {
        direction: direction.to_owned(),
        distance_y_cm,
        distance_x_cm,
        target,
        anchor,
        on_grid,
    })
}

fn parse_fit_targets(raw: &str) -> Vec<String> {
    let inner = strip_outer_braces(raw);
    let bytes = inner.as_bytes();
    let mut targets = Vec::new();
    let mut pos = 0usize;
    while pos < bytes.len() {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= bytes.len() {
            break;
        }
        if bytes[pos] == b'('
            && let Ok(Some(close)) = scan_balanced_parens_checked(bytes, pos)
        {
            if let Some(slice) = inner.get(pos + 1..close - 1) {
                let trimmed = slice.trim();
                if !trimmed.is_empty() {
                    targets.push(trimmed.to_owned());
                }
            }
            pos = close;
            continue;
        }
        pos += 1;
    }
    targets
}

fn parse_label_or_pin(is_pin: bool, raw: Option<&str>) -> Option<NodeLabelOrPin> {
    let stripped = strip_outer_braces(raw?).trim();
    if stripped.is_empty() {
        return None;
    }
    let bytes = stripped.as_bytes();
    let (options_raw, rest) = if bytes.first() == Some(&b'[')
        && let Some(close) = scan_balanced_brackets(bytes, 0)
    {
        let opt_inner = stripped.get(1..close - 1).map_or("", str::trim);
        let opt = (!opt_inner.is_empty()).then(|| opt_inner.to_owned());
        (opt, stripped.get(close..).unwrap_or("").trim_start())
    } else {
        (None, stripped)
    };

    let (angle_or_dir, text_raw) = if let Some(colon) = find_top_level_colon(rest) {
        let dir = rest[..colon].trim();
        let dir_opt = (!dir.is_empty()).then(|| dir.to_owned());
        (dir_opt, rest[colon + 1..].trim())
    } else {
        (None, rest.trim())
    };

    let text = strip_outer_braces(text_raw).to_owned();
    Some(NodeLabelOrPin {
        is_pin,
        options_raw,
        angle_or_dir,
        text,
    })
}

fn find_top_level_colon(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut pos = 0usize;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut in_math = false;
    while pos < bytes.len() {
        match bytes[pos] {
            b'\\' => {
                if let Some((_, after_cmd)) = read_control_seq(bytes, pos) {
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
                continue;
            }
            b'$' if !is_escaped(bytes, pos) => {
                in_math = !in_math;
                if bytes.get(pos + 1) == Some(&b'$') {
                    pos += 2;
                } else {
                    pos += 1;
                }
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
            b':' if brace_depth == 0 && bracket_depth == 0 && paren_depth == 0 && !in_math => {
                return Some(pos);
            }
            _ => {}
        }
        pos += 1;
    }
    None
}

fn parse_multipart_parts(
    stmt_src: &str,
    lines: &LineIndex,
    base_offset: usize,
    start_line: usize,
    inner_start: usize,
    inner_end: usize,
) -> Vec<MultipartPart> {
    let bytes = stmt_src.as_bytes();
    let mut markers: Vec<(usize, usize, String)> = Vec::new();
    let mut pos = inner_start;
    let mut brace_depth = 0usize;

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
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim.min(inner_end);
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    if brace_depth == 0 && cmd == b"nodepart" {
                        let mut cur = skip_ws_and_comments(bytes, after_cmd).min(inner_end);
                        if cur < inner_end
                            && bytes[cur] == b'['
                            && let Some(close) = scan_balanced_brackets(bytes, cur)
                        {
                            cur = skip_ws_and_comments(bytes, close).min(inner_end);
                        }
                        if cur < inner_end
                            && bytes[cur] == b'{'
                            && let Some(close) = scan_balanced_braces(bytes, cur)
                            && close <= inner_end
                        {
                            let part_name = stmt_src
                                .get(cur + 1..close - 1)
                                .unwrap_or("")
                                .trim()
                                .to_owned();
                            markers.push((pos, close, part_name));
                            pos = close;
                            continue;
                        }
                    }
                    pos = after_cmd.min(inner_end);
                    continue;
                }
                pos += 1;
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

    if markers.is_empty() {
        return Vec::new();
    }

    let mut parts = Vec::new();
    // Implicit leading `"text"` part before the first `\nodepart` if non-empty.
    let (lead_s, lead_e) = trim_ws_bounds(stmt_src, inner_start, markers[0].0);
    if lead_e > lead_s
        && let Some(slice) = stmt_src.get(lead_s..lead_e)
    {
        parts.push(MultipartPart {
            name: "text".to_owned(),
            content: slice.to_owned(),
            span: make_abs_span(lines, base_offset, start_line, lead_s, lead_e),
        });
    }

    for (idx, (_, after_marker, name)) in markers.iter().enumerate() {
        let next_start = markers.get(idx + 1).map_or(inner_end, |m| m.0);
        let (cs, ce) = trim_ws_bounds(stmt_src, *after_marker, next_start);
        let content = stmt_src.get(cs..ce).unwrap_or("").to_owned();
        parts.push(MultipartPart {
            name: name.clone(),
            content,
            span: make_abs_span(lines, base_offset, start_line, cs, ce),
        });
    }

    parts
}

// ---------------------------------------------------------------------------
// Internal helpers: geometry & curve intersections
// ---------------------------------------------------------------------------

fn midpoint(a: [f64; 2], b: [f64; 2]) -> [f64; 2] {
    [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])]
}

fn cross2(a: [f64; 2], b: [f64; 2]) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}

fn point_to_segment_distance(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
    let abx = b[0] - a[0];
    let aby = b[1] - a[1];
    let len_sq = abx * abx + aby * aby;
    if len_sq <= GEOM_EPS * GEOM_EPS {
        return (p[0] - a[0]).hypot(p[1] - a[1]);
    }
    let t = (((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len_sq).clamp(0.0, 1.0);
    let proj_x = a[0] + t * abx;
    let proj_y = a[1] + t * aby;
    (p[0] - proj_x).hypot(p[1] - proj_y)
}

fn point_to_infinite_line_signed(p: [f64; 2], a: [f64; 2], unit_dir: [f64; 2]) -> f64 {
    (p[0] - a[0]) * unit_dir[1] - (p[1] - a[1]) * unit_dir[0]
}

fn intersect_segment_segment(
    a: [f64; 2],
    b: [f64; 2],
    c: [f64; 2],
    d: [f64; 2],
) -> Option<[f64; 2]> {
    let r = [b[0] - a[0], b[1] - a[1]];
    let s = [d[0] - c[0], d[1] - c[1]];
    if r[0] * r[0] + r[1] * r[1] <= GEOM_EPS * GEOM_EPS
        || s[0] * s[0] + s[1] * s[1] <= GEOM_EPS * GEOM_EPS
    {
        return None;
    }
    let denom = cross2(r, s);
    if denom.abs() <= GEOM_EPS {
        return None;
    }
    let qmp = [c[0] - a[0], c[1] - a[1]];
    let t = cross2(qmp, s) / denom;
    let u = cross2(qmp, r) / denom;
    let param_eps = 1e-7;
    if (-param_eps..=1.0 + param_eps).contains(&t) && (-param_eps..=1.0 + param_eps).contains(&u) {
        let tc = t.clamp(0.0, 1.0);
        Some([a[0] + tc * r[0], a[1] + tc * r[1]])
    } else {
        None
    }
}

fn intersect_line_circle(
    a: [f64; 2],
    b: [f64; 2],
    cx: f64,
    cy: f64,
    r: f64,
    tol: f64,
) -> Vec<[f64; 2]> {
    if !r.is_finite() || r < 0.0 {
        return Vec::new();
    }
    if r <= GEOM_EPS {
        return if point_to_segment_distance([cx, cy], a, b) <= tol {
            vec![[cx, cy]]
        } else {
            Vec::new()
        };
    }

    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let qa = dx * dx + dy * dy;
    if qa <= GEOM_EPS * GEOM_EPS {
        return Vec::new();
    }
    let fx = a[0] - cx;
    let fy = a[1] - cy;
    let hb = fx * dx + fy * dy;
    let qc = fx * fx + fy * fy - r * r;
    let disc = hb * hb - qa * qc;
    let t_eps = 1e-7;

    if disc < 0.0 {
        let t = (-hb / qa).clamp(0.0, 1.0);
        let px = a[0] + t * dx;
        let py = a[1] + t * dy;
        let dist = (px - cx).hypot(py - cy);
        if (dist - r).abs() <= tol {
            return vec![[px, py]];
        }
        return Vec::new();
    }

    let sqrt_disc = disc.sqrt();
    let mut out = Vec::new();
    for t in [(-hb - sqrt_disc) / qa, (-hb + sqrt_disc) / qa] {
        if (-t_eps..=1.0 + t_eps).contains(&t) {
            let tc = t.clamp(0.0, 1.0);
            out.push([a[0] + tc * dx, a[1] + tc * dy]);
        }
    }
    out
}

fn intersect_line_ellipse(
    a: [f64; 2],
    b: [f64; 2],
    cx: f64,
    cy: f64,
    rx: f64,
    ry: f64,
    tol: f64,
) -> Vec<[f64; 2]> {
    if !(rx.is_finite() && ry.is_finite()) || rx <= GEOM_EPS || ry <= GEOM_EPS {
        return Vec::new();
    }
    let ua = [(a[0] - cx) / rx, (a[1] - cy) / ry];
    let ub = [(b[0] - cx) / rx, (b[1] - cy) / ry];
    let unit_tol = tol / rx.min(ry);
    intersect_line_circle(ua, ub, 0.0, 0.0, 1.0, unit_tol)
        .into_iter()
        .map(|[ux, uy]| [cx + ux * rx, cy + uy * ry])
        .collect()
}

fn intersect_circle_circle(
    x1: f64,
    y1: f64,
    r1: f64,
    x2: f64,
    y2: f64,
    r2: f64,
    tol: f64,
) -> Vec<[f64; 2]> {
    if !(r1.is_finite() && r2.is_finite()) || r1 < 0.0 || r2 < 0.0 {
        return Vec::new();
    }
    let dx = x2 - x1;
    let dy = y2 - y1;
    let d = dx.hypot(dy);
    if d <= GEOM_EPS || d > r1 + r2 + tol || d < (r1 - r2).abs() - tol {
        return Vec::new();
    }
    let a = (r1 * r1 - r2 * r2 + d * d) / (2.0 * d);
    let h_sq = r1 * r1 - a * a;
    let px = x1 + a * dx / d;
    let py = y1 + a * dy / d;
    if h_sq <= 1e-12 {
        return vec![[px, py]];
    }
    let h = h_sq.sqrt();
    let ox = -dy * h / d;
    let oy = dx * h / d;
    vec![[px + ox, py + oy], [px - ox, py - oy]]
}

fn angle_on_arc(
    cx: f64,
    cy: f64,
    r: f64,
    pt: [f64; 2],
    start_deg: f64,
    end_deg: f64,
    tol: f64,
) -> bool {
    let sweep = end_deg - start_deg;
    if sweep.abs() >= 360.0 - 1e-9 {
        return true;
    }
    let theta = (pt[1] - cy).atan2(pt[0] - cx).to_degrees();
    let ang_eps = (tol / r.max(1e-6)).to_degrees().clamp(1e-4, 1.0);
    if sweep >= 0.0 {
        let diff = (theta - start_deg).rem_euclid(360.0);
        diff <= sweep + ang_eps || diff >= 360.0 - ang_eps
    } else {
        let diff = (start_deg - theta).rem_euclid(360.0);
        diff <= -sweep + ang_eps || diff >= 360.0 - ang_eps
    }
}

fn split_cubic_bezier(c: CubicPts) -> (CubicPts, CubicPts) {
    let [p0, p1, p2, p3] = c;
    let p01 = midpoint(p0, p1);
    let p12 = midpoint(p1, p2);
    let p23 = midpoint(p2, p3);
    let p012 = midpoint(p01, p12);
    let p123 = midpoint(p12, p23);
    let p0123 = midpoint(p012, p123);
    ([p0, p01, p012, p0123], [p0123, p123, p23, p3])
}

fn cubic_flatness(c: CubicPts) -> f64 {
    let [p0, p1, p2, p3] = c;
    point_to_segment_distance(p1, p0, p3).max(point_to_segment_distance(p2, p0, p3))
}

fn ellipse_to_cubics(cx: f64, cy: f64, rx: f64, ry: f64) -> Vec<CubicPts> {
    if !(rx.is_finite() && ry.is_finite()) || rx <= GEOM_EPS || ry <= GEOM_EPS {
        return Vec::new();
    }
    let step = std::f64::consts::TAU / ELLIPSE_CUBIC_SEGMENTS as f64;
    let kappa = (4.0 / 3.0) * (step / 4.0).tan();
    let mut out = Vec::with_capacity(ELLIPSE_CUBIC_SEGMENTS);
    for i in 0..ELLIPSE_CUBIC_SEGMENTS {
        let a0 = i as f64 * step;
        let a1 = a0 + step;
        let (s0, c0) = a0.sin_cos();
        let (s1, c1) = a1.sin_cos();
        let p0 = [cx + rx * c0, cy + ry * s0];
        let p1 = [cx + rx * (c0 - kappa * s0), cy + ry * (s0 + kappa * c0)];
        let p2 = [cx + rx * (c1 + kappa * s1), cy + ry * (s1 - kappa * c1)];
        let p3 = [cx + rx * c1, cy + ry * s1];
        out.push([p0, p1, p2, p3]);
    }
    out
}

fn analytic_aabb(curve: Curve2D) -> Option<Aabb> {
    match curve {
        Curve2D::Line { a, b } => Some(Aabb::from_points(&[a, b])),
        Curve2D::Circle { cx, cy, r } | Curve2D::Arc { cx, cy, r, .. } if r >= 0.0 => Some(Aabb {
            min_x: cx - r,
            min_y: cy - r,
            max_x: cx + r,
            max_y: cy + r,
        }),
        Curve2D::Ellipse { cx, cy, rx, ry } if rx >= 0.0 && ry >= 0.0 => Some(Aabb {
            min_x: cx - rx,
            min_y: cy - ry,
            max_x: cx + rx,
            max_y: cy + ry,
        }),
        _ => None,
    }
}

fn subdivide_cubic_vs_line(
    c: CubicPts,
    a: [f64; 2],
    b: [f64; 2],
    tol: f64,
    depth: usize,
    steps_left: &mut usize,
    hits: &mut Vec<[f64; 2]>,
) {
    if *steps_left == 0 || hits.len() >= MAX_INTERSECTION_HITS {
        return;
    }
    *steps_left -= 1;

    let c_box = Aabb::from_points(&c);
    let l_box = Aabb::from_points(&[a, b]);
    if !c_box.overlaps(&l_box, tol * 0.5) {
        return;
    }

    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let seg_len = dx.hypot(dy);
    if seg_len <= GEOM_EPS {
        return;
    }
    let unit = [dx / seg_len, dy / seg_len];
    let mut min_d = f64::INFINITY;
    let mut max_d = f64::NEG_INFINITY;
    for pt in c {
        let d = point_to_infinite_line_signed(pt, a, unit);
        min_d = min_d.min(d);
        max_d = max_d.max(d);
    }
    if min_d > tol || max_d < -tol {
        return;
    }

    if cubic_flatness(c) <= tol * 0.25 || depth >= MAX_SUBDIV_DEPTH {
        if let Some(pt) = intersect_segment_segment(c[0], c[3], a, b) {
            hits.push(pt);
        }
        return;
    }

    let (left, right) = split_cubic_bezier(c);
    subdivide_cubic_vs_line(left, a, b, tol, depth + 1, steps_left, hits);
    subdivide_cubic_vs_line(right, a, b, tol, depth + 1, steps_left, hits);
}

fn subdivide_cubic_vs_cubic(
    c1: CubicPts,
    c2: CubicPts,
    tol: f64,
    depth: usize,
    steps_left: &mut usize,
    hits: &mut Vec<[f64; 2]>,
) {
    if *steps_left == 0 || hits.len() >= MAX_INTERSECTION_HITS {
        return;
    }
    *steps_left -= 1;

    let b1 = Aabb::from_points(&c1);
    let b2 = Aabb::from_points(&c2);
    if !b1.overlaps(&b2, tol * 0.5) {
        return;
    }

    let f1 = cubic_flatness(c1);
    let f2 = cubic_flatness(c2);
    let flat_thresh = tol * 0.25;

    if (f1 <= flat_thresh && f2 <= flat_thresh) || depth >= MAX_SUBDIV_DEPTH {
        if let Some(pt) = intersect_segment_segment(c1[0], c1[3], c2[0], c2[3]) {
            hits.push(pt);
        } else if depth >= 10
            && let Some((mid, max_dim)) = b1.overlap_midpoint(&b2)
            && max_dim <= tol
            && point_to_segment_distance(mid, c1[0], c1[3]) <= tol
            && point_to_segment_distance(mid, c2[0], c2[3]) <= tol
        {
            hits.push(mid);
        }
        return;
    }

    if f1 > f2 || ((f1 - f2).abs() <= GEOM_EPS && b1.diagonal() >= b2.diagonal()) {
        let (left, right) = split_cubic_bezier(c1);
        subdivide_cubic_vs_cubic(left, c2, tol, depth + 1, steps_left, hits);
        subdivide_cubic_vs_cubic(right, c2, tol, depth + 1, steps_left, hits);
    } else {
        let (left, right) = split_cubic_bezier(c2);
        subdivide_cubic_vs_cubic(c1, left, tol, depth + 1, steps_left, hits);
        subdivide_cubic_vs_cubic(c1, right, tol, depth + 1, steps_left, hits);
    }
}

fn subdivide_cubic_vs_analytic(
    c: CubicPts,
    analytic: Curve2D,
    tol: f64,
    depth: usize,
    steps_left: &mut usize,
    hits: &mut Vec<[f64; 2]>,
) {
    if *steps_left == 0 || hits.len() >= MAX_INTERSECTION_HITS {
        return;
    }
    *steps_left -= 1;

    let c_box = Aabb::from_points(&c);
    if let Some(a_box) = analytic_aabb(analytic)
        && !c_box.overlaps(&a_box, tol * 0.5)
    {
        return;
    }

    if cubic_flatness(c) <= tol * 0.25 || depth >= MAX_SUBDIV_DEPTH {
        let seg = Curve2D::Line { a: c[0], b: c[3] };
        let seg_hits = intersect_curves(&seg, &analytic, tol);
        hits.extend(seg_hits);
        return;
    }

    let (left, right) = split_cubic_bezier(c);
    subdivide_cubic_vs_analytic(left, analytic, tol, depth + 1, steps_left, hits);
    subdivide_cubic_vs_analytic(right, analytic, tol, depth + 1, steps_left, hits);
}

fn dedup_points(pts: &mut Vec<[f64; 2]>, eps: f64) {
    let eps_sq = eps * eps;
    let mut unique: Vec<[f64; 2]> = Vec::with_capacity(pts.len());
    for pt in pts.drain(..) {
        if !(pt[0].is_finite() && pt[1].is_finite()) {
            continue;
        }
        let is_dup = unique.iter().any(|u| {
            let dx = pt[0] - u[0];
            let dy = pt[1] - u[1];
            dx * dx + dy * dy <= eps_sq
        });
        if !is_dup {
            unique.push(pt);
        }
    }
    *pts = unique;
}

// ---------------------------------------------------------------------------
// Internal helpers: babel / quotes scanner
// ---------------------------------------------------------------------------

type OptAndBrace = (Option<(usize, usize)>, (usize, usize), usize);

fn read_opt_and_brace(bytes: &[u8], start: usize) -> Option<OptAndBrace> {
    let mut cur = skip_ws_and_comments(bytes, start);
    let mut opts = None;
    if bytes.get(cur) == Some(&b'[') {
        let close = scan_balanced_brackets(bytes, cur)?;
        opts = Some((cur + 1, close - 1));
        cur = skip_ws_and_comments(bytes, close);
    }
    if bytes.get(cur) != Some(&b'{') {
        return None;
    }
    let close = scan_balanced_braces(bytes, cur)?;
    Some((opts, (cur + 1, close - 1), close))
}

fn list_contains_exact(raw: &str, needle: &str) -> bool {
    raw.split(',').any(|tok| tok.trim() == needle)
}

fn list_contains_token(raw: &str, needle: &str) -> bool {
    raw.split(',').any(|tok| {
        let t = tok.trim();
        t == needle || t.split_once('=').is_some_and(|(_, v)| v.trim() == needle)
    })
}

fn check_pic_quotes_option(source: &str, after_pic: usize) -> Option<usize> {
    let bytes = source.as_bytes();
    let cur = skip_ws_and_comments(bytes, after_pic);
    if bytes.get(cur) != Some(&b'[') {
        return None;
    }
    let close = scan_balanced_brackets(bytes, cur)?;
    let opt_slice = source.get(cur..close)?;
    let entries = parse_pgfkeys_ast(opt_slice, 0, 1);
    let has_quote = entries
        .iter()
        .any(|e| e.key_raw.trim_start().starts_with('"'));
    has_quote.then_some(close)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_bare_arrow_shapes_and_keeps_source_options() {
        for shape in ["single arrow", "double arrow", "arrow box"] {
            let source = format!("\\node[draw, {shape}, minimum width=40] at (7,-4) {{}};");
            let node = parse_clean_node_spec(&source, 19, 3).expect("arrow node");
            assert_eq!(node.shape.as_deref(), Some(shape));
            assert_eq!(node.at_raw.as_deref(), Some("(7,-4)"));
            assert_eq!(node.minimum_width.as_deref(), Some("40"));
            assert!(node.options_raw.unwrap().contains(shape));
            assert_eq!((node.span.start, node.span.end), (19, 19 + source.len()));
        }
        let custom = parse_clean_node_spec("\\node[author arrow, draw] at (0,0) {};", 0, 1);
        assert!(custom.expect("node").shape.is_none());
    }

    #[test]
    fn parses_clean_node_with_multipart_shape_sizing_labels_and_pins() {
        let src = "\\node[rectangle split, rectangle split parts=3, draw, \
minimum width=3cm, minimum height=1.2cm, minimum size=1cm, \
inner sep=4pt, outer sep=1pt, text width=2.8cm, align=center, \
label={[red, font=\\small]above:Заголовок}, \
pin={[pin edge={->,blue}]-45:{Выноска: 1}}] \
(card) at (2, 3) {\
Header \\nodepart{two} Body \\textbf{bold} \\nodepart[align=left]{three} Footer};";

        let spec = parse_clean_node_spec(src, 100, 5).expect("node parsed");
        assert_eq!(spec.command, "\\node");
        assert_eq!(spec.name.as_deref(), Some("card"));
        assert_eq!(spec.shape.as_deref(), Some("rectangle split"));
        assert_eq!(spec.at_raw.as_deref(), Some("(2, 3)"));
        assert_eq!(spec.minimum_width.as_deref(), Some("3cm"));
        assert_eq!(spec.minimum_height.as_deref(), Some("1.2cm"));
        assert_eq!(spec.minimum_size.as_deref(), Some("1cm"));
        assert_eq!(spec.inner_sep.as_deref(), Some("4pt"));
        assert_eq!(spec.outer_sep.as_deref(), Some("1pt"));
        assert_eq!(spec.text_width.as_deref(), Some("2.8cm"));
        assert_eq!(spec.align.as_deref(), Some("center"));
        assert_eq!(spec.span.start, 100);
        assert_eq!(spec.span.end, 100 + src.len());
        assert_eq!(spec.span.line_start, 5);

        assert_eq!(spec.labels_and_pins.len(), 2);
        let lbl = &spec.labels_and_pins[0];
        assert!(!lbl.is_pin);
        assert_eq!(lbl.options_raw.as_deref(), Some("red, font=\\small"));
        assert_eq!(lbl.angle_or_dir.as_deref(), Some("above"));
        assert_eq!(lbl.text, "Заголовок");

        let pin = &spec.labels_and_pins[1];
        assert!(pin.is_pin);
        assert_eq!(pin.options_raw.as_deref(), Some("pin edge={->,blue}"));
        assert_eq!(pin.angle_or_dir.as_deref(), Some("-45"));
        assert_eq!(pin.text, "Выноска: 1");

        assert_eq!(spec.parts.len(), 3);
        assert_eq!(spec.parts[0].name, "text");
        assert_eq!(spec.parts[0].content, "Header");
        assert_eq!(spec.parts[1].name, "two");
        assert_eq!(spec.parts[1].content, "Body \\textbf{bold}");
        assert_eq!(spec.parts[2].name, "three");
        assert_eq!(spec.parts[2].content, "Footer");
        for part in &spec.parts {
            let local_s = part.span.start - 100;
            let local_e = part.span.end - 100;
            assert_eq!(&src[local_s..local_e], part.content);
        }
    }

    #[test]
    fn parses_multipart_starting_with_nodepart_and_rejects_draw() {
        let src = "\\node[rectangle split] (p) {\\nodepart{one} Alpha \\nodepart{two} Beta};";
        let spec = parse_clean_node_spec(src, 0, 1).expect("node parsed");
        assert_eq!(spec.parts.len(), 2);
        assert_eq!(spec.parts[0].name, "one");
        assert_eq!(spec.parts[0].content, "Alpha");
        assert_eq!(spec.parts[1].name, "two");
        assert_eq!(spec.parts[1].content, "Beta");

        assert!(parse_clean_node_spec("\\draw (0,0) -- (1,1);", 0, 1).is_none());
    }

    #[test]
    fn positioning_on_grid_vs_border_to_border() {
        let border_src = "\\node[above right=1.5cm and 2.0cm of A.north east] (B) {B};";
        let border_spec = parse_clean_node_spec(border_src, 0, 1).expect("parsed");
        let pos_b = border_spec.positioning.expect("positioning");
        assert_eq!(pos_b.direction, "above right");
        assert!((pos_b.distance_y_cm - 1.5).abs() < 1e-9);
        assert!((pos_b.distance_x_cm - 2.0).abs() < 1e-9);
        assert_eq!(pos_b.target, "A");
        assert_eq!(pos_b.anchor.as_deref(), Some("north east"));
        assert!(!pos_b.on_grid);

        let grid_src = "\\node[above right=1.5cm and 2.0cm of A, on grid] (G) {G};";
        let grid_spec = parse_clean_node_spec(grid_src, 0, 1).expect("parsed");
        let pos_g = grid_spec.positioning.expect("positioning");
        assert!(pos_g.on_grid);

        let target_center = (1.0, 2.0);
        let target_size = (2.0, 1.0);
        let node_size = (1.0, 0.5);

        let cb = resolve_positioned_center(&pos_b, target_center, target_size, node_size);
        assert!((cb.0 - (1.0 + 1.5 + 2.0)).abs() < 1e-9);
        assert!((cb.1 - (2.0 + 0.75 + 1.5)).abs() < 1e-9);

        let cg = resolve_positioned_center(&pos_g, target_center, target_size, node_size);
        assert!((cg.0 - (1.0 + 2.0)).abs() < 1e-9);
        assert!((cg.1 - (2.0 + 1.5)).abs() < 1e-9);

        // Pre-pass picks up `node distance` even if written after `right=of A`.
        let nd_src = "\\node[right=of A, node distance=2.5cm] (C) {C};";
        let nd_spec = parse_clean_node_spec(nd_src, 0, 1)
            .expect("parsed")
            .positioning
            .expect("positioning");
        assert!((nd_spec.distance_x_cm - 2.5).abs() < 1e-9);
        assert!((nd_spec.distance_y_cm - 0.0).abs() < 1e-9);
        let cc = resolve_positioned_center(&nd_spec, (0.0, 0.0), (2.0, 1.0), (1.0, 1.0));
        assert!((cc.0 - 4.0).abs() < 1e-9);
        assert!(cc.1.abs() < 1e-9);
    }

    #[test]
    fn parses_fit_targets_and_computes_fit_bounds() {
        let src = "\\node[draw, fit={(A) (B.north east) (C)}, inner sep=0.25cm] (box) {};";
        let spec = parse_clean_node_spec(src, 0, 1).expect("parsed");
        assert_eq!(spec.fit_targets, vec!["A", "B.north east", "C"]);

        let boxes = [[0.0, 0.0, 1.0, 2.0], [-1.0, 0.5, 3.0, -0.5]];
        let bounds = compute_fit_bounds(&boxes, 0.25).expect("bounds");
        assert!((bounds[0] - (-1.25)).abs() < 1e-9);
        assert!((bounds[1] - (-0.75)).abs() < 1e-9);
        assert!((bounds[2] - 3.25).abs() < 1e-9);
        assert!((bounds[3] - 2.25).abs() < 1e-9);

        assert_eq!(compute_fit_bounds(&[], 0.1), None);
        assert_eq!(compute_fit_bounds(&[[f64::NAN, 0.0, 1.0, 1.0]], 0.1), None);
    }

    #[test]
    fn intersects_analytic_and_bezier_curves() {
        let tol = 1e-4;

        // Line - Line
        let l1 = Curve2D::Line {
            a: [0.0, 0.0],
            b: [2.0, 2.0],
        };
        let l2 = Curve2D::Line {
            a: [0.0, 2.0],
            b: [2.0, 0.0],
        };
        let ll = intersect_curves(&l1, &l2, tol);
        assert_eq!(ll.len(), 1);
        assert!((ll[0][0] - 1.0).abs() < tol && (ll[0][1] - 1.0).abs() < tol);

        // Line - Circle (two hits)
        let horiz = Curve2D::Line {
            a: [-3.0, 0.0],
            b: [3.0, 0.0],
        };
        let circ = Curve2D::Circle {
            cx: 0.0,
            cy: 0.0,
            r: 2.0,
        };
        let lc = intersect_curves(&horiz, &circ, tol);
        assert_eq!(lc.len(), 2);
        assert!(
            lc.iter()
                .any(|p| (p[0] + 2.0).abs() < tol && p[1].abs() < tol)
        );
        assert!(
            lc.iter()
                .any(|p| (p[0] - 2.0).abs() < tol && p[1].abs() < tol)
        );

        // Line - Ellipse
        let ell = Curve2D::Ellipse {
            cx: 0.0,
            cy: 0.0,
            rx: 3.0,
            ry: 1.0,
        };
        let diag = Curve2D::Line {
            a: [-4.0, -4.0],
            b: [4.0, 4.0],
        };
        let le = intersect_curves(&diag, &ell, tol);
        assert_eq!(le.len(), 2);
        let expected_x = (9.0_f64 / 10.0).sqrt();
        assert!(
            le.iter()
                .any(|p| (p[0] - expected_x).abs() < tol && (p[1] - expected_x).abs() < tol)
        );

        // Line - Arc (filters out hit outside angular sweep)
        let arc = Curve2D::Arc {
            cx: 0.0,
            cy: 0.0,
            r: 2.0,
            start_deg: -45.0,
            end_deg: 45.0,
        };
        let la = intersect_curves(&horiz, &arc, tol);
        assert_eq!(la.len(), 1);
        assert!((la[0][0] - 2.0).abs() < tol && la[0][1].abs() < tol);

        // Circle - Circle
        let c1 = Curve2D::Circle {
            cx: 0.0,
            cy: 0.0,
            r: 2.0,
        };
        let c2 = Curve2D::Circle {
            cx: 2.0,
            cy: 0.0,
            r: 2.0,
        };
        let cc = intersect_curves(&c1, &c2, tol);
        assert_eq!(cc.len(), 2);
        for pt in cc {
            assert!((pt[0] - 1.0).abs() < tol);
            assert!((pt[1].abs() - 3.0_f64.sqrt()).abs() < tol);
        }

        // Cubic Bézier - Line
        let b1 = Curve2D::CubicBezier {
            p0: [0.0, 0.0],
            p1: [0.0, 2.0],
            p2: [2.0, 2.0],
            p3: [2.0, 0.0],
        };
        let mid_line = Curve2D::Line {
            a: [-1.0, 1.0],
            b: [3.0, 1.0],
        };
        let bl = intersect_curves(&b1, &mid_line, tol);
        assert_eq!(bl.len(), 2);
        for pt in bl {
            assert!((pt[1] - 1.0).abs() < tol);
        }

        // Cubic Bézier - Cubic Bézier (De Casteljau, tol = 1e-4 cm)
        let b2 = Curve2D::CubicBezier {
            p0: [0.0, 2.0],
            p1: [0.0, 0.0],
            p2: [2.0, 0.0],
            p3: [2.0, 2.0],
        };
        let bb = intersect_curves(&b1, &b2, tol);
        assert_eq!(bb.len(), 2);
        for pt in &bb {
            // Exact symmetry: both curves meet at y = 1.0.
            assert!((pt[1] - 1.0).abs() < tol, "y={} not within tol", pt[1]);
        }
        assert!(bb.iter().any(|p| p[0] < 1.0));
        assert!(bb.iter().any(|p| p[0] > 1.0));

        // Circle - Ellipse
        let ce_curve = Curve2D::Circle {
            cx: 0.0,
            cy: 0.0,
            r: 2.0,
        };
        let ce = intersect_curves(&ce_curve, &ell, tol);
        assert_eq!(ce.len(), 4);
        for pt in ce {
            let dc = pt[0].hypot(pt[1]);
            let de = (pt[0] / 3.0).powi(2) + (pt[1] / 1.0).powi(2);
            assert!((dc - 2.0).abs() < tol);
            assert!((de - 1.0).abs() < tol);
        }
    }

    #[test]
    fn through_radius_and_quotes_babel_warning() {
        assert!((circle_through_radius([1.0, 2.0], [4.0, 6.0]) - 5.0).abs() < 1e-12);

        let bad_src = "\\documentclass{standalone}\n\
\\usepackage[english,russian]{babel}\n\
\\usepackage{tikz}\n\
\\usetikzlibrary{angles,quotes}\n\
\\begin{document}\n\
\\begin{tikzpicture}\n\
  \\pic[\"$\\alpha$\", draw] {angle = A--B--C};\n\
\\end{tikzpicture}\n\
\\end{document}\n";
        assert!(detect_quotes_babel_warning(bad_src));

        let fixed_src = bad_src.replace(
            "\\usetikzlibrary{angles,quotes}",
            "\\usetikzlibrary{angles,quotes,babel}",
        );
        assert!(!detect_quotes_babel_warning(&fixed_src));

        let docclass_russian = "\\documentclass[russian]{article}\n\
\\usepackage{babel}\n\
\\begin{tikzpicture}\n\
  \\draw pic[draw, \"$\\theta$\"] {angle = A--B--C};\n\
\\end{tikzpicture}\n";
        assert!(detect_quotes_babel_warning(docclass_russian));

        let english_only =
            "\\usepackage[english]{babel}\n\\pic[\"$\\alpha$\"] {angle = A--B--C};\n";
        assert!(!detect_quotes_babel_warning(english_only));

        let commented_pic =
            "\\usepackage[russian]{babel}\n% \\pic[\"$\\alpha$\"] {angle = A--B--C};\n";
        assert!(!detect_quotes_babel_warning(commented_pic));
    }
}
