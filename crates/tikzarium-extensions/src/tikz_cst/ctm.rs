//! Affine 2D coordinate transformation matrix (CTM) stack, 3D orthographic basis/plane support,
//! TeX length parsing, inverse drag mapping, and `PGF-TRANSFORM-CANVAS` warning detection.

use serde::{Deserialize, Serialize};

use crate::tikz_cst::model::{
    ByteSpan, PreambleItemKind, TikzCstDocument, TikzStatement, TikzStatementKind,
};
use crate::tikz_cst::pgfkeys::{PgfKeyHandler, parse_pgfkeys_ast, strip_outer_braces};

/// Determinant magnitude threshold below which an [`Affine2D`] matrix is treated as singular.
const SINGULAR_DET_EPS: f64 = 1e-9;

/// 2D affine matrix in TikZ/PDF/SVG column-vector convention (`cm` units):
///
/// ```text
/// x' = a * x + c * y + tx
/// y' = b * x + d * y + ty
/// ```
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Affine2D {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub tx: f64,
    pub ty: f64,
}

impl Default for Affine2D {
    fn default() -> Self {
        Self::identity()
    }
}

impl Affine2D {
    /// Return the identity transform `[1, 0, 0, 1, 0, 0]`.
    #[must_use]
    pub const fn identity() -> Self {
        Self {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: 0.0,
            ty: 0.0,
        }
    }

    /// Construct from `[a, b, c, d, tx, ty]`.
    #[must_use]
    pub const fn from_array([a, b, c, d, tx, ty]: [f64; 6]) -> Self {
        Self { a, b, c, d, tx, ty }
    }

    /// Convert to `[a, b, c, d, tx, ty]`.
    #[must_use]
    pub const fn to_array(&self) -> [f64; 6] {
        [self.a, self.b, self.c, self.d, self.tx, self.ty]
    }

    /// Translation by `(tx, ty)` in cm.
    #[must_use]
    pub const fn translate(tx: f64, ty: f64) -> Self {
        Self {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx,
            ty,
        }
    }

    /// Non-uniform scaling by `(sx, sy)`.
    #[must_use]
    pub const fn scale(sx: f64, sy: f64) -> Self {
        Self {
            a: sx,
            b: 0.0,
            c: 0.0,
            d: sy,
            tx: 0.0,
            ty: 0.0,
        }
    }

    /// Counter-clockwise rotation by `deg` degrees around the origin.
    #[must_use]
    pub fn rotate_deg(deg: f64) -> Self {
        let rad = deg.to_radians();
        let (sin, cos) = rad.sin_cos();
        Self {
            a: cos,
            b: sin,
            c: -sin,
            d: cos,
            tx: 0.0,
            ty: 0.0,
        }
    }

    /// Horizontal shear (`xslant=k`): `x' = x + k * y`, `y' = y`.
    #[must_use]
    pub const fn xslant(k: f64) -> Self {
        Self {
            a: 1.0,
            b: 0.0,
            c: k,
            d: 1.0,
            tx: 0.0,
            ty: 0.0,
        }
    }

    /// Vertical shear (`yslant=k`): `x' = x`, `y' = k * x + y`.
    #[must_use]
    pub const fn yslant(k: f64) -> Self {
        Self {
            a: 1.0,
            b: k,
            c: 0.0,
            d: 1.0,
            tx: 0.0,
            ty: 0.0,
        }
    }

    /// Compose `self * other` so `self` is applied after `other`.
    #[must_use]
    pub fn multiply(&self, other: &Affine2D) -> Self {
        Self {
            a: self.a * other.a + self.c * other.b,
            b: self.b * other.a + self.d * other.b,
            c: self.a * other.c + self.c * other.d,
            d: self.b * other.c + self.d * other.d,
            tx: self.a * other.tx + self.c * other.ty + self.tx,
            ty: self.b * other.tx + self.d * other.ty + self.ty,
        }
    }

    /// Transform a 2D point `(x, y)` in cm.
    #[must_use]
    pub fn apply_point(&self, x: f64, y: f64) -> (f64, f64) {
        (
            self.a * x + self.c * y + self.tx,
            self.b * x + self.d * y + self.ty,
        )
    }

    /// Return the determinant `a * d - b * c` of the linear 2x2 submatrix.
    #[must_use]
    pub fn determinant(&self) -> f64 {
        self.a * self.d - self.b * self.c
    }

    /// Return the inverse transform, or `None` if `|det| <= 1e-9` or non-finite.
    #[must_use]
    pub fn invert(&self) -> Option<Self> {
        let det = self.determinant();
        if !det.is_finite() || det.abs() <= SINGULAR_DET_EPS {
            return None;
        }
        let inv_det = 1.0 / det;
        let inv = Self {
            a: self.d * inv_det,
            b: -self.b * inv_det,
            c: -self.c * inv_det,
            d: self.a * inv_det,
            tx: (self.c * self.ty - self.d * self.tx) * inv_det,
            ty: (self.b * self.tx - self.a * self.ty) * inv_det,
        };
        if inv.to_array().iter().all(|v| v.is_finite()) {
            Some(inv)
        } else {
            None
        }
    }
}

/// 3D projection basis vectors in cm (`x`, `y`, `z` unit axes in TikZ).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Basis3D {
    pub ex: [f64; 2],
    pub ey: [f64; 2],
    pub ez: [f64; 2],
}

impl Default for Basis3D {
    fn default() -> Self {
        Self::standard()
    }
}

impl Basis3D {
    /// Standard TikZ basis: `x=(1cm,0cm), y=(0cm,1cm), z=(-3.85mm,-3.85mm)`.
    #[must_use]
    pub const fn standard() -> Self {
        Self {
            ex: [1.0, 0.0],
            ey: [0.0, 1.0],
            ez: [-0.385, -0.385],
        }
    }

    /// Project a 3D coordinate `(x, y, z)` onto the 2D canvas in cm.
    #[must_use]
    pub fn project(&self, x: f64, y: f64, z: f64) -> (f64, f64) {
        (
            x * self.ex[0] + y * self.ey[0] + z * self.ez[0],
            x * self.ex[1] + y * self.ey[1] + z * self.ez[1],
        )
    }
}

/// Active CTM state while traversing a `tikzpicture` and nested `scope` blocks.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct CtmState {
    pub affine: Affine2D,
    pub basis: Basis3D,
    pub transform_shape: bool,
    pub has_transform_canvas: bool,
    pub canvas_plane: Option<String>,
}

impl CtmState {
    /// Produce a child [`CtmState`] by applying a parsed scope [`CtmDelta`].
    #[must_use]
    pub fn apply_delta(&self, delta: &CtmDelta) -> Self {
        let base = if delta.reset_cm {
            Affine2D::identity()
        } else {
            self.affine
        };
        let mut basis = self.basis;
        if let Some(ex) = delta.basis_x {
            basis.ex = ex;
        }
        if let Some(ey) = delta.basis_y {
            basis.ey = ey;
        }
        if let Some(ez) = delta.basis_z {
            basis.ez = ez;
        }
        Self {
            affine: base.multiply(&delta.affine),
            basis,
            transform_shape: self.transform_shape || delta.transform_shape,
            has_transform_canvas: self.has_transform_canvas || delta.has_transform_canvas,
            canvas_plane: delta
                .canvas_plane
                .clone()
                .or_else(|| self.canvas_plane.clone()),
        }
    }
}

/// Incremental coordinate transform extracted from a picture or `scope` option list.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct CtmDelta {
    pub affine: Affine2D,
    pub basis_x: Option<[f64; 2]>,
    pub basis_y: Option<[f64; 2]>,
    pub basis_z: Option<[f64; 2]>,
    pub reset_cm: bool,
    pub transform_shape: bool,
    pub has_transform_canvas: bool,
    pub canvas_plane: Option<String>,
    pub transform_canvas_raw: Option<String>,
}

/// Parse a TeX length literal into centimeters (`cm`, `mm`, `pt`, `bp`, `in`; bare number = `cm`).
#[must_use]
pub fn parse_tex_length_cm(raw: &str) -> Option<f64> {
    let s = strip_outer_braces(raw).trim();
    if s.is_empty() {
        return None;
    }
    let lower = s.to_ascii_lowercase();
    let (num_str, factor) = if let Some(n) = lower.strip_suffix("cm") {
        (n, 1.0)
    } else if let Some(n) = lower.strip_suffix("mm") {
        (n, 0.1)
    } else if let Some(n) = lower.strip_suffix("in") {
        (n, 2.54)
    } else if let Some(n) = lower.strip_suffix("pt") {
        (n, 2.54 / 72.27)
    } else if let Some(n) = lower.strip_suffix("bp") {
        (n, 2.54 / 72.0)
    } else {
        (lower.as_str(), 1.0)
    };
    let val: f64 = num_str.trim().parse().ok()?;
    let cm = val * factor;
    cm.is_finite().then_some(cm)
}

fn parse_scalar(raw: &str) -> Option<f64> {
    let s = strip_outer_braces(raw).trim();
    let val: f64 = s.parse().ok()?;
    val.is_finite().then_some(val)
}

fn split_top_level_commas(raw: &str) -> Vec<&str> {
    let bytes = raw.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'(' if brace_depth == 0 => paren_depth += 1,
            b')' if brace_depth == 0 => paren_depth = paren_depth.saturating_sub(1),
            b',' if brace_depth == 0 && paren_depth == 0 => {
                parts.push(raw[start..i].trim());
                start = i + 1;
            }
            _ => {}
        }
    }
    if start <= raw.len() {
        parts.push(raw[start..].trim());
    }
    parts
}

fn parse_coord_tuple_cm(raw: &str) -> Option<(f64, f64)> {
    let mut s = strip_outer_braces(raw).trim();
    if let Some(inner) = s.strip_prefix('(').and_then(|rest| rest.strip_suffix(')')) {
        s = inner.trim();
    }
    let parts = split_top_level_commas(s);
    if parts.len() != 2 {
        return None;
    }
    let x = parse_tex_length_cm(parts[0])?;
    let y = parse_tex_length_cm(parts[1])?;
    Some((x, y))
}

fn parse_rotate_around(raw: &str) -> Option<Affine2D> {
    let s = strip_outer_braces(raw).trim();
    let (deg_raw, center_raw) = s.split_once(':')?;
    let deg = parse_scalar(deg_raw)?;
    let (cx, cy) = parse_coord_tuple_cm(center_raw)?;
    let to_origin = Affine2D::translate(-cx, -cy);
    let rot = Affine2D::rotate_deg(deg);
    let from_origin = Affine2D::translate(cx, cy);
    Some(from_origin.multiply(&rot).multiply(&to_origin))
}

fn parse_cm_matrix(raw: &str) -> Option<Affine2D> {
    let s = strip_outer_braces(raw).trim();
    let parts = split_top_level_commas(s);
    if parts.len() != 5 {
        return None;
    }
    let a = parse_scalar(parts[0])?;
    let b = parse_scalar(parts[1])?;
    let c = parse_scalar(parts[2])?;
    let d = parse_scalar(parts[3])?;
    let (tx, ty) = parse_coord_tuple_cm(parts[4])?;
    Some(Affine2D::from_array([a, b, c, d, tx, ty]))
}

fn normalize_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_ws = false;
    for ch in s.trim().chars() {
        if ch.is_ascii_whitespace() {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(ch);
            prev_ws = false;
        }
    }
    out
}

fn plane_affine_from_basis(basis: &Basis3D, plane: &str, offset_cm: f64) -> Option<Affine2D> {
    match plane {
        "xy" => Some(Affine2D::from_array([
            basis.ex[0],
            basis.ex[1],
            basis.ey[0],
            basis.ey[1],
            offset_cm * basis.ez[0],
            offset_cm * basis.ez[1],
        ])),
        "xz" => Some(Affine2D::from_array([
            basis.ex[0],
            basis.ex[1],
            basis.ez[0],
            basis.ez[1],
            offset_cm * basis.ey[0],
            offset_cm * basis.ey[1],
        ])),
        "yz" => Some(Affine2D::from_array([
            basis.ey[0],
            basis.ey[1],
            basis.ez[0],
            basis.ez[1],
            offset_cm * basis.ex[0],
            offset_cm * basis.ex[1],
        ])),
        _ => None,
    }
}

/// Parse a `tikzpicture` or `scope` option string into a [`CtmDelta`].
///
/// Supports `shift`, `xshift`, `yshift`, `rotate`, `rotate around`, `scale`, `xscale`, `yscale`,
/// `xslant`, `yslant`, `cm`, `reset cm`, `transform shape`, `transform canvas`, basis vectors
/// (`x`, `y`, `z`), and `3d` planes (`canvas is xy/xz/yz plane at z/y/x=...`).
#[must_use]
pub fn parse_scope_ctm_delta(options_src: &str) -> CtmDelta {
    let entries = parse_pgfkeys_ast(options_src, 0, 1);
    let mut delta = CtmDelta::default();
    let mut effective_basis = Basis3D::standard();

    for entry in entries {
        if entry.handler.is_some() {
            continue;
        }
        let key_norm = normalize_ws(&entry.key_name);
        let val_opt = entry.value_raw.as_deref();

        match key_norm.as_str() {
            "shift" => {
                if let Some((tx, ty)) = val_opt.and_then(parse_coord_tuple_cm) {
                    delta.affine = delta.affine.multiply(&Affine2D::translate(tx, ty));
                }
            }
            "xshift" => {
                if let Some(dx) = val_opt.and_then(parse_tex_length_cm) {
                    delta.affine = delta.affine.multiply(&Affine2D::translate(dx, 0.0));
                }
            }
            "yshift" => {
                if let Some(dy) = val_opt.and_then(parse_tex_length_cm) {
                    delta.affine = delta.affine.multiply(&Affine2D::translate(0.0, dy));
                }
            }
            "rotate" => {
                if let Some(deg) = val_opt.and_then(parse_scalar) {
                    delta.affine = delta.affine.multiply(&Affine2D::rotate_deg(deg));
                }
            }
            "rotate around" => {
                if let Some(rot) = val_opt.and_then(parse_rotate_around) {
                    delta.affine = delta.affine.multiply(&rot);
                }
            }
            "scale" => {
                if let Some(s) = val_opt.and_then(parse_scalar) {
                    delta.affine = delta.affine.multiply(&Affine2D::scale(s, s));
                }
            }
            "xscale" => {
                if let Some(sx) = val_opt.and_then(parse_scalar) {
                    delta.affine = delta.affine.multiply(&Affine2D::scale(sx, 1.0));
                }
            }
            "yscale" => {
                if let Some(sy) = val_opt.and_then(parse_scalar) {
                    delta.affine = delta.affine.multiply(&Affine2D::scale(1.0, sy));
                }
            }
            "xslant" => {
                if let Some(k) = val_opt.and_then(parse_scalar) {
                    delta.affine = delta.affine.multiply(&Affine2D::xslant(k));
                }
            }
            "yslant" => {
                if let Some(k) = val_opt.and_then(parse_scalar) {
                    delta.affine = delta.affine.multiply(&Affine2D::yslant(k));
                }
            }
            "cm" => {
                if let Some(mat) = val_opt.and_then(parse_cm_matrix) {
                    delta.affine = delta.affine.multiply(&mat);
                }
            }
            "reset cm" => {
                delta.reset_cm = true;
                delta.affine = Affine2D::identity();
            }
            "transform shape" => {
                let enabled =
                    !matches!(val_opt.map(|v| strip_outer_braces(v).trim()), Some("false"));
                delta.transform_shape = enabled;
            }
            "transform canvas" => {
                delta.has_transform_canvas = true;
                delta.transform_canvas_raw =
                    val_opt.map(|v| strip_outer_braces(v).trim().to_owned());
            }
            "x" => {
                if let Some(raw) = val_opt {
                    let vec = parse_coord_tuple_cm(raw)
                        .or_else(|| parse_tex_length_cm(raw).map(|len| (len, 0.0)));
                    if let Some((vx, vy)) = vec {
                        delta.basis_x = Some([vx, vy]);
                        effective_basis.ex = [vx, vy];
                    }
                }
            }
            "y" => {
                if let Some(raw) = val_opt {
                    let vec = parse_coord_tuple_cm(raw)
                        .or_else(|| parse_tex_length_cm(raw).map(|len| (0.0, len)));
                    if let Some((vx, vy)) = vec {
                        delta.basis_y = Some([vx, vy]);
                        effective_basis.ey = [vx, vy];
                    }
                }
            }
            "z" => {
                if let Some(raw) = val_opt
                    && let Some((vx, vy)) = parse_coord_tuple_cm(raw)
                {
                    delta.basis_z = Some([vx, vy]);
                    effective_basis.ez = [vx, vy];
                }
            }
            other => {
                let plane_match = match other {
                    "canvas is xy plane at z" => Some("xy"),
                    "canvas is xz plane at y" => Some("xz"),
                    "canvas is yz plane at x" => Some("yz"),
                    _ => None,
                };
                if let Some(plane) = plane_match
                    && let Some(raw_val) = val_opt
                {
                    let trimmed_val = strip_outer_braces(raw_val).trim();
                    let label = format!(
                        "{} plane at {}={trimmed_val}",
                        plane,
                        match plane {
                            "xy" => "z",
                            "xz" => "y",
                            _ => "x",
                        }
                    );
                    delta.canvas_plane = Some(label);
                    if let Some(offset_cm) = parse_tex_length_cm(trimmed_val)
                        && let Some(mat) =
                            plane_affine_from_basis(&effective_basis, plane, offset_cm)
                    {
                        delta.affine = delta.affine.multiply(&mat);
                    }
                }
            }
        }
    }

    delta
}

/// Map a world-space drag delta `(dx_cm, dy_cm)` into local coordinates using the inverse linear
/// part of `ctm`. Returns `None` if `ctm` is singular (`|det| <= 1e-9`) or non-finite.
#[must_use]
pub fn invert_world_delta_to_local(ctm: &Affine2D, dx_cm: f64, dy_cm: f64) -> Option<(f64, f64)> {
    let inv = ctm.invert()?;
    let lx = inv.a * dx_cm + inv.c * dy_cm;
    let ly = inv.b * dx_cm + inv.d * dy_cm;
    if lx.is_finite() && ly.is_finite() {
        Some((lx, ly))
    } else {
        None
    }
}

/// Detect all `transform canvas={...}` occurrences for `PGF-TRANSFORM-CANVAS` diagnostics.
///
/// Comments are ignored via [`parse_pgfkeys_ast`], while style bodies in `\tikzset{...}` are
/// scanned recursively so hidden `transform canvas` rules are also reported with exact spans.
#[must_use]
pub fn detect_transform_canvas_warnings(doc: &TikzCstDocument, source: &str) -> Vec<ByteSpan> {
    let mut warnings = Vec::new();

    for item in &doc.preamble {
        if item.kind == PreambleItemKind::TikzSet
            && let Some(arg_span) = &item.arg_span
        {
            scan_span_for_transform_canvas(arg_span, source, &mut warnings, 0);
        }
    }

    for pic in &doc.pictures {
        if let Some(opts) = &pic.options_span {
            scan_span_for_transform_canvas(opts, source, &mut warnings, 0);
        }
        collect_stmt_transform_canvas(&pic.statements, source, &mut warnings);
    }

    warnings
}

fn collect_stmt_transform_canvas(
    statements: &[TikzStatement],
    source: &str,
    warnings: &mut Vec<ByteSpan>,
) {
    for stmt in statements {
        match &stmt.kind {
            TikzStatementKind::ScopeBlock { options_span, body } => {
                if let Some(opts) = options_span {
                    scan_span_for_transform_canvas(opts, source, warnings, 0);
                }
                collect_stmt_transform_canvas(body, source, warnings);
            }
            TikzStatementKind::LayerBlock { body, .. } => {
                collect_stmt_transform_canvas(body, source, warnings);
            }
            TikzStatementKind::ForeachBlock { options_span, .. }
            | TikzStatementKind::AxisBlock { options_span, .. }
            | TikzStatementKind::PathStatement { options_span, .. }
            | TikzStatementKind::NodeStatement { options_span, .. }
            | TikzStatementKind::PackageStatement { options_span, .. } => {
                if let Some(opts) = options_span {
                    scan_span_for_transform_canvas(opts, source, warnings, 0);
                }
            }
            TikzStatementKind::TikzMathBlock { .. }
            | TikzStatementKind::OpaqueSpanNode { .. }
            | TikzStatementKind::RefusedControlNode { .. } => {}
        }
    }
}

fn scan_span_for_transform_canvas(
    span: &ByteSpan,
    source: &str,
    warnings: &mut Vec<ByteSpan>,
    depth: usize,
) {
    if depth > 16 {
        return;
    }
    let Some(slice) = span.slice(source) else {
        return;
    };
    let entries = parse_pgfkeys_ast(slice, span.start, span.line_start);
    for entry in entries {
        if entry.handler.is_none() && normalize_ws(&entry.key_name) == "transform canvas" {
            warnings.push(entry.entry_span);
            continue;
        }
        if matches!(
            entry.handler,
            Some(PgfKeyHandler::Style | PgfKeyHandler::AppendStyle | PgfKeyHandler::PrefixStyle)
        ) && let Some(val_span) = &entry.value_span
        {
            scan_span_for_transform_canvas(val_span, source, warnings, depth + 1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tikz_cst::parse_tikz_cst;

    fn assert_close(a: f64, b: f64, eps: f64) {
        assert!((a - b).abs() <= eps, "expected {a} ≈ {b} (eps={eps})");
    }

    #[test]
    fn parses_tex_units_to_cm() {
        assert_close(parse_tex_length_cm("2.5cm").expect("cm"), 2.5, 1e-9);
        assert_close(parse_tex_length_cm("-3.85mm").expect("mm"), -0.385, 1e-9);
        assert_close(parse_tex_length_cm("1in").expect("in"), 2.54, 1e-9);
        assert_close(parse_tex_length_cm("72.27pt").expect("pt"), 2.54, 1e-6);
        assert_close(parse_tex_length_cm("72bp").expect("bp"), 2.54, 1e-6);
        assert_close(parse_tex_length_cm("3").expect("bare"), 3.0, 1e-9);
        assert!(parse_tex_length_cm("\\R").is_none());
    }

    #[test]
    fn rotate_around_keeps_center_fixed_and_rotates_neighbors() {
        let delta = parse_scope_ctm_delta("[rotate around={90:(2cm, 1cm)}]");
        let (cx, cy) = delta.affine.apply_point(2.0, 1.0);
        assert_close(cx, 2.0, 1e-9);
        assert_close(cy, 1.0, 1e-9);

        let (px, py) = delta.affine.apply_point(3.0, 1.0);
        assert_close(px, 2.0, 1e-9);
        assert_close(py, 2.0, 1e-9);
    }

    #[test]
    fn reset_cm_clears_accumulated_parent_transform() {
        let parent = CtmState::default().apply_delta(&parse_scope_ctm_delta(
            "[shift={(3cm,4cm)}, scale=2, rotate=45]",
        ));
        assert!((parent.affine.determinant() - 4.0).abs() < 1e-9);

        let reset = parent.apply_delta(&parse_scope_ctm_delta("[reset cm, xshift=10mm]"));
        assert_close(reset.affine.a, 1.0, 1e-9);
        assert_close(reset.affine.b, 0.0, 1e-9);
        assert_close(reset.affine.c, 0.0, 1e-9);
        assert_close(reset.affine.d, 1.0, 1e-9);
        assert_close(reset.affine.tx, 1.0, 1e-9);
        assert_close(reset.affine.ty, 0.0, 1e-9);
    }

    #[test]
    fn inverts_world_delta_and_guards_singular_matrix() {
        let ctm = parse_scope_ctm_delta("[shift={(5, 7)}, scale=2, rotate=90]").affine;
        let (lx, ly) = invert_world_delta_to_local(&ctm, 0.0, 2.0).expect("invertible");
        assert_close(lx, 1.0, 1e-9);
        assert_close(ly, 0.0, 1e-9);

        let singular = Affine2D::from_array([1.0, 2.0, 2.0, 4.0, 0.0, 0.0]);
        assert!(singular.invert().is_none());
        assert!(invert_world_delta_to_local(&singular, 1.0, 1.0).is_none());

        let near_singular = Affine2D::from_array([1e-10, 0.0, 0.0, 1.0, 0.0, 0.0]);
        assert!(near_singular.invert().is_none());
    }

    #[test]
    fn parses_3d_canvas_xz_plane_and_standard_basis() {
        let std_basis = Basis3D::default();
        assert_eq!(std_basis.ex, [1.0, 0.0]);
        assert_eq!(std_basis.ey, [0.0, 1.0]);
        assert_eq!(std_basis.ez, [-0.385, -0.385]);

        let delta = parse_scope_ctm_delta("[canvas is xz plane at y=2]");
        assert_eq!(delta.canvas_plane.as_deref(), Some("xz plane at y=2"));
        let (wx, wy) = delta.affine.apply_point(3.0, 1.0);
        // (u=3, y=2, v=1) projected with standard basis: (3 - 0.385, 2 - 0.385)
        assert_close(wx, 2.615, 1e-9);
        assert_close(wy, 1.615, 1e-9);
    }

    #[test]
    fn detects_transform_canvas_warnings_without_comment_false_positives() {
        let src = "\\documentclass{standalone}\n\
\\tikzset{bad/.style={transform canvas={scale=2}}}\n\
\\begin{document}\n\
\\begin{tikzpicture}[% transform canvas={scale=9}\n\
  scale=1]\n\
  \\begin{scope}[transform canvas={shift={(1,0)}}, transform shape]\n\
    \\draw (0,0) -- (1,1);\n\
  \\end{scope}\n\
\\end{tikzpicture}\n\
\\end{document}\n";

        let doc = parse_tikz_cst(src, 1).expect("parse ok");
        let warnings = detect_transform_canvas_warnings(&doc, src);
        assert_eq!(warnings.len(), 2);
        assert_eq!(warnings[0].slice(src), Some("transform canvas={scale=2}"));
        assert_eq!(
            warnings[1].slice(src),
            Some("transform canvas={shift={(1,0)}}")
        );
    }

    #[test]
    fn parses_cm_matrix_and_slants() {
        let delta = parse_scope_ctm_delta("[cm={1,0,0.5,1,(2cm,-5mm)}, xslant=0.25, yslant=0.5]");
        let expected = Affine2D::from_array([1.0, 0.0, 0.5, 1.0, 2.0, -0.5])
            .multiply(&Affine2D::xslant(0.25))
            .multiply(&Affine2D::yslant(0.5));
        assert_close(delta.affine.a, expected.a, 1e-9);
        assert_close(delta.affine.b, expected.b, 1e-9);
        assert_close(delta.affine.c, expected.c, 1e-9);
        assert_close(delta.affine.d, expected.d, 1e-9);
        assert_close(delta.affine.tx, expected.tx, 1e-9);
        assert_close(delta.affine.ty, expected.ty, 1e-9);
    }
}
