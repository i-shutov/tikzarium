//! Full resolver for all 10 TikZ coordinate systems, `calc` (`$...$`) algebra,
//! relative/turn modifiers (`+`, `++`, `[turn]`), and path-local `let ... in` bindings.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::tikz_cst::ctm::{CtmState, parse_scope_ctm_delta};
use crate::tikz_cst::lexer::{
    scan_balanced_braces, scan_balanced_brackets, scan_balanced_parens_checked,
    skip_ws_and_comments,
};
use crate::tikz_cst::model::EditabilityMode;
use crate::tikz_cst::pgfkeys::strip_outer_braces;
use crate::tikz_cst::pgfmath::{
    MAX_EXPR_DEPTH, PT_PER_CM, PgfMathEnv, eval_pgfmath, has_explicit_tex_length_unit,
    split_top_level_commas,
};

const EPS: f64 = 1e-12;

/// Evaluation context for resolving TikZ coordinates, nodes, `calc`, and `let` expressions.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct CoordEvalContext {
    pub ctm: CtmState,
    pub env: PgfMathEnv,
    pub nodes: BTreeMap<String, (f64, f64)>,
    /// Axis-aligned node bounding boxes `[min_x, min_y, max_x, max_y]` in cm.
    pub node_bounds: BTreeMap<String, [f64; 4]>,
    pub cursor: (f64, f64),
    pub tangent_deg: f64,
}

/// Resolved 2D TikZ coordinate in active scope local cm coordinates.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ResolvedCoord {
    pub x_cm: f64,
    pub y_cm: f64,
    pub is_relative: bool,
    pub updates_cursor: bool,
    pub system: &'static str,
    pub editability: EditabilityMode,
}

/// Resolve a TikZ coordinate token (including `+`/`++`, `[turn]`, all 10 coordinate systems,
/// and `calc` `($...$)` expressions) against `ctx`.
pub fn resolve_tikz_coord(raw: &str, ctx: &mut CoordEvalContext) -> Result<ResolvedCoord, String> {
    resolve_coord_depth(raw, ctx, 0)
}

fn resolve_coord_depth(
    raw: &str,
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<ResolvedCoord, String> {
    if depth > MAX_EXPR_DEPTH {
        return Err(format!(
            "Превышена максимальная глубина разбора координаты ({MAX_EXPR_DEPTH})"
        ));
    }
    let mut s = raw.trim();
    if s.is_empty() {
        return Err("Пустая координата TikZ".to_owned());
    }

    let (is_relative, updates_cursor) = if let Some(rest) = s.strip_prefix("++") {
        s = rest.trim();
        (true, true)
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest.trim();
        (true, false)
    } else {
        (false, true)
    };

    let inner = strip_outer_parens(s)?;
    let (resolved_local, is_turn, turn_angle_deg) =
        resolve_inner_with_options(inner, ctx, depth + 1)?;

    let (x_cm, y_cm, effective_rel) = if is_relative || is_turn {
        (
            ctx.cursor.0 + resolved_local.x_cm,
            ctx.cursor.1 + resolved_local.y_cm,
            true,
        )
    } else {
        (resolved_local.x_cm, resolved_local.y_cm, false)
    };

    if !x_cm.is_finite() || !y_cm.is_finite() {
        return Err(format!("Неконечная координата TikZ: '{raw}'"));
    }

    if updates_cursor {
        if let Some(angle) = turn_angle_deg {
            ctx.tangent_deg = angle;
        } else {
            let dx = x_cm - ctx.cursor.0;
            let dy = y_cm - ctx.cursor.1;
            if dx.hypot(dy) > 1e-9 {
                ctx.tangent_deg = dy.atan2(dx).to_degrees();
            }
        }
        ctx.cursor = (x_cm, y_cm);
    }

    Ok(ResolvedCoord {
        x_cm,
        y_cm,
        is_relative: effective_rel,
        updates_cursor,
        system: resolved_local.system,
        editability: resolved_local.editability,
    })
}

struct InnerCoord {
    x_cm: f64,
    y_cm: f64,
    system: &'static str,
    editability: EditabilityMode,
}

fn strip_outer_parens(s: &str) -> Result<&str, String> {
    let bytes = s.as_bytes();
    if bytes.first() != Some(&b'(') {
        return Ok(s);
    }
    match scan_balanced_parens_checked(bytes, 0) {
        Ok(Some(end)) if end == bytes.len() => Ok(s[1..end - 1].trim()),
        Ok(Some(_)) => Ok(s),
        Ok(None) => Err(format!("Незакрытая '(' в координате '{s}'")),
        Err(depth) => Err(format!("Слишком глубокая вложенность скобок ({depth})")),
    }
}

fn resolve_inner_with_options(
    inner: &str,
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<(InnerCoord, bool, Option<f64>), String> {
    let mut s = inner.trim();
    let mut is_turn = false;
    let mut opt_delta = None;

    if s.starts_with('[')
        && let Some(end) = scan_balanced_brackets(s.as_bytes(), 0)
    {
        let opts_raw = s[1..end - 1].trim();
        let rest = s[end..].trim();
        if opts_raw == "turn" {
            is_turn = true;
            s = rest;
        } else {
            opt_delta = Some(parse_scope_ctm_delta(&format!("[{opts_raw}]")));
            s = rest;
        }
    }

    if is_turn {
        let (dx, dy, angle) = resolve_turn_polar(s, ctx)?;
        return Ok((
            InnerCoord {
                x_cm: dx,
                y_cm: dy,
                system: "polar",
                editability: EditabilityMode::RelationalOffset,
            },
            true,
            Some(angle),
        ));
    }

    let mut coord = resolve_inner_system(s, ctx, depth)?;
    if let Some(delta) = opt_delta {
        let (tx, ty) = delta.affine.apply_point(coord.x_cm, coord.y_cm);
        coord.x_cm = tx;
        coord.y_cm = ty;
        coord.editability = EditabilityMode::RelationalOffset;
    }
    Ok((coord, false, None))
}

fn resolve_turn_polar(spec: &str, ctx: &CoordEvalContext) -> Result<(f64, f64, f64), String> {
    let Some(colon) = find_top_level_char(spec, b':') else {
        return Err(format!("Ожидалось '[turn]angle:dist', получено '{spec}'"));
    };
    let angle_expr = spec[..colon].trim();
    let radius_expr = spec[colon + 1..].trim();
    let delta_deg = eval_pgfmath(angle_expr, &ctx.env)?;
    let angle_deg = ctx.tangent_deg + delta_deg;
    let (vx, vy) = eval_polar_vec(angle_deg, radius_expr, &ctx.ctm, &ctx.env, true)?;
    Ok((vx, vy, angle_deg))
}

fn resolve_inner_system(
    s: &str,
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<InnerCoord, String> {
    // `calc` expression: `$...$`
    if let Some(calc_inner) = s.strip_prefix('$').and_then(|r| r.strip_suffix('$')) {
        let (x_cm, y_cm) = eval_calc_expr(calc_inner.trim(), ctx, depth + 1)?;
        return Ok(InnerCoord {
            x_cm,
            y_cm,
            system: "calc",
            editability: EditabilityMode::RelationalOffset,
        });
    }

    // Explicit `cs:` coordinate systems.
    if let Some((prefix, body)) = split_cs_prefix(s) {
        return resolve_explicit_cs(prefix, body, ctx, depth);
    }

    // Perpendicular intersections `(A |- B)` and `(A -| B)`.
    if let Some(idx) = find_top_level_pair(s, b"|-") {
        let left = s[..idx].trim();
        let right = s[idx + 2..].trim();
        let (ax, _) = resolve_operand_isolated(left, ctx, depth + 1)?;
        let (_, by) = resolve_operand_isolated(right, ctx, depth + 1)?;
        return Ok(InnerCoord {
            x_cm: ax,
            y_cm: by,
            system: "perpendicular cs",
            editability: EditabilityMode::DerivedZeroDof,
        });
    }
    if let Some(idx) = find_top_level_pair(s, b"-|") {
        let left = s[..idx].trim();
        let right = s[idx + 2..].trim();
        let (_, ay) = resolve_operand_isolated(left, ctx, depth + 1)?;
        let (bx, _) = resolve_operand_isolated(right, ctx, depth + 1)?;
        return Ok(InnerCoord {
            x_cm: bx,
            y_cm: ay,
            system: "perpendicular cs",
            editability: EditabilityMode::DerivedZeroDof,
        });
    }

    // Polar `(θ:r)` and elliptical `(θ:rx and ry)`.
    if let Some(colon) = find_top_level_char(s, b':') {
        let angle_expr = s[..colon].trim();
        let radius_expr = s[colon + 1..].trim();
        let angle_deg = eval_pgfmath(angle_expr, &ctx.env)?;
        let (x_cm, y_cm) = eval_polar_vec(angle_deg, radius_expr, &ctx.ctm, &ctx.env, true)?;
        return Ok(InnerCoord {
            x_cm,
            y_cm,
            system: "polar",
            editability: EditabilityMode::RelationalOffset,
        });
    }

    // Implicit tuple `(x, y)` or `(x, y, z)`.
    let parts = split_top_level_commas(s);
    if parts.len() == 2 {
        let (x_val, x_unit) = eval_coord_component(parts[0], &ctx.env)?;
        let (y_val, y_unit) = eval_coord_component(parts[1], &ctx.env)?;
        let (x_cm, y_cm) = project_xy(x_val, x_unit, y_val, y_unit, &ctx.ctm);
        let editability =
            if is_literal_coord_component(parts[0]) && is_literal_coord_component(parts[1]) {
                EditabilityMode::FreeLiteral
            } else {
                EditabilityMode::ParametricVar
            };
        return Ok(InnerCoord {
            x_cm,
            y_cm,
            system: "implicit",
            editability,
        });
    }
    if parts.len() == 3 {
        let (x_val, x_unit) = eval_coord_component(parts[0], &ctx.env)?;
        let (y_val, y_unit) = eval_coord_component(parts[1], &ctx.env)?;
        let (z_val, z_unit) = eval_coord_component(parts[2], &ctx.env)?;
        let (x_cm, y_cm) = project_xyz(x_val, x_unit, y_val, y_unit, z_val, z_unit, &ctx.ctm);
        let editability = if parts.iter().all(|p| is_literal_coord_component(p)) {
            EditabilityMode::FreeLiteral
        } else {
            EditabilityMode::ParametricVar
        };
        return Ok(InnerCoord {
            x_cm,
            y_cm,
            system: "xyz cs",
            editability,
        });
    }

    // Node reference `(N)`, `(N.anchor)`, `(N.35)`, or intersection `(I-1)`.
    resolve_node_ref(s, None, None, ctx)
}

fn resolve_explicit_cs(
    prefix: &str,
    body: &str,
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<InnerCoord, String> {
    let entries = parse_cs_kv(body);
    match prefix {
        "canvas cs" => {
            let x_cm = match entries.get("x") {
                Some(v) => eval_pgfmath(v, &ctx.env)?,
                None => 0.0,
            };
            let y_cm = match entries.get("y") {
                Some(v) => eval_pgfmath(v, &ctx.env)?,
                None => 0.0,
            };
            Ok(InnerCoord {
                x_cm,
                y_cm,
                system: "canvas cs",
                editability: EditabilityMode::FreeLiteral,
            })
        }
        "xyz cs" => {
            let (xv, xu) = match entries.get("x") {
                Some(v) => eval_coord_component(v, &ctx.env)?,
                None => (0.0, false),
            };
            let (yv, yu) = match entries.get("y") {
                Some(v) => eval_coord_component(v, &ctx.env)?,
                None => (0.0, false),
            };
            let (zv, zu) = match entries.get("z") {
                Some(v) => eval_coord_component(v, &ctx.env)?,
                None => (0.0, false),
            };
            let (x_cm, y_cm) = project_xyz(xv, xu, yv, yu, zv, zu, &ctx.ctm);
            Ok(InnerCoord {
                x_cm,
                y_cm,
                system: "xyz cs",
                editability: EditabilityMode::ParametricVar,
            })
        }
        "xyz cylindrical cs" => {
            let angle = match entries.get("angle") {
                Some(v) => eval_pgfmath(v, &ctx.env)?,
                None => 0.0,
            };
            let (r, r_unit) = match entries.get("radius") {
                Some(v) => eval_coord_component(v, &ctx.env)?,
                None => (0.0, false),
            };
            let (z, z_unit) = match entries.get("z") {
                Some(v) => eval_coord_component(v, &ctx.env)?,
                None => (0.0, false),
            };
            let (sin_a, cos_a) = angle.to_radians().sin_cos();
            let (x_cm, y_cm) =
                project_xyz(r * cos_a, r_unit, r * sin_a, r_unit, z, z_unit, &ctx.ctm);
            Ok(InnerCoord {
                x_cm,
                y_cm,
                system: "xyz cylindrical cs",
                editability: EditabilityMode::RelationalOffset,
            })
        }
        "xyz spherical cs" => {
            let (r, r_unit) = match entries.get("radius") {
                Some(v) => eval_coord_component(v, &ctx.env)?,
                None => (0.0, false),
            };
            let lat = match entries.get("latitude") {
                Some(v) => eval_pgfmath(v, &ctx.env)?,
                None => 0.0,
            };
            let lon = match entries.get("longitude") {
                Some(v) => eval_pgfmath(v, &ctx.env)?,
                None => 0.0,
            };
            let (sin_lat, cos_lat) = lat.to_radians().sin_cos();
            let (sin_lon, cos_lon) = lon.to_radians().sin_cos();
            let x = r * cos_lat * sin_lon;
            let y = r * sin_lat;
            let z = r * cos_lat * cos_lon;
            let (x_cm, y_cm) = project_xyz(x, r_unit, y, r_unit, z, r_unit, &ctx.ctm);
            Ok(InnerCoord {
                x_cm,
                y_cm,
                system: "xyz spherical cs",
                editability: EditabilityMode::RelationalOffset,
            })
        }
        "canvas polar cs" | "xyz polar cs" => {
            let use_basis = prefix == "xyz polar cs";
            let angle = match entries.get("angle") {
                Some(v) => eval_pgfmath(v, &ctx.env)?,
                None => 0.0,
            };
            let base_r = entries
                .get("radius")
                .map(|v| eval_coord_component(v, &ctx.env))
                .transpose()?
                .unwrap_or((0.0, false));
            let (rx, rx_unit) = entries
                .get("x radius")
                .map(|v| eval_coord_component(v, &ctx.env))
                .transpose()?
                .unwrap_or(base_r);
            let (ry, ry_unit) = entries
                .get("y radius")
                .map(|v| eval_coord_component(v, &ctx.env))
                .transpose()?
                .unwrap_or(base_r);
            let (sin_a, cos_a) = angle.to_radians().sin_cos();
            let (x_cm, y_cm) = if use_basis {
                project_xy(rx * cos_a, rx_unit, ry * sin_a, ry_unit, &ctx.ctm)
            } else {
                (rx * cos_a, ry * sin_a)
            };
            Ok(InnerCoord {
                x_cm,
                y_cm,
                system: if use_basis {
                    "polar"
                } else {
                    "canvas polar cs"
                },
                editability: EditabilityMode::RelationalOffset,
            })
        }
        "barycentric cs" => {
            let mut sum_w = 0.0;
            let mut sum_x = 0.0;
            let mut sum_y = 0.0;
            for (node_name, w_expr) in &entries {
                let &(nx, ny) = ctx
                    .nodes
                    .get(node_name)
                    .ok_or_else(|| format!("Неизвестный узел '{node_name}' в barycentric cs"))?;
                let w = eval_pgfmath(w_expr, &ctx.env)?;
                sum_w += w;
                sum_x += w * nx;
                sum_y += w * ny;
            }
            if sum_w.abs() <= EPS {
                return Err("Нулевая сумма весов в barycentric cs".to_owned());
            }
            Ok(InnerCoord {
                x_cm: sum_x / sum_w,
                y_cm: sum_y / sum_w,
                system: "barycentric cs",
                editability: EditabilityMode::RelationalOffset,
            })
        }
        "node cs" => {
            let name = entries
                .get("name")
                .ok_or_else(|| "В node cs отсутствует обязательный ключ 'name'".to_owned())?;
            let anchor = entries.get("anchor").map(String::as_str);
            let angle = entries.get("angle").map(String::as_str);
            resolve_node_ref(name, anchor, angle, ctx)
        }
        "perpendicular cs" => {
            let h_raw = entries.get("horizontal line through").ok_or_else(|| {
                "В perpendicular cs отсутствует 'horizontal line through'".to_owned()
            })?;
            let v_raw = entries.get("vertical line through").ok_or_else(|| {
                "В perpendicular cs отсутствует 'vertical line through'".to_owned()
            })?;
            let (_, hy) = resolve_operand_isolated(h_raw, ctx, depth + 1)?;
            let (vx, _) = resolve_operand_isolated(v_raw, ctx, depth + 1)?;
            Ok(InnerCoord {
                x_cm: vx,
                y_cm: hy,
                system: "perpendicular cs",
                editability: EditabilityMode::DerivedZeroDof,
            })
        }
        "tangent cs" => {
            let node_name = entries
                .get("node")
                .ok_or_else(|| "В tangent cs отсутствует обязательный ключ 'node'".to_owned())?;
            let point_raw = entries
                .get("point")
                .ok_or_else(|| "В tangent cs отсутствует обязательный ключ 'point'".to_owned())?;
            let solution = match entries.get("solution") {
                Some(v) => eval_pgfmath(v, &ctx.env)?.round() as i32,
                None => 1,
            };
            let &[min_x, min_y, max_x, max_y] = ctx
                .node_bounds
                .get(node_name)
                .ok_or_else(|| format!("Для tangent cs отсутствуют границы узла '{node_name}'"))?;
            let cx = 0.5 * (min_x + max_x);
            let cy = 0.5 * (min_y + max_y);
            let rx = 0.5 * (max_x - min_x);
            let ry = 0.5 * (max_y - min_y);
            if rx <= EPS || ry <= EPS {
                return Err(format!(
                    "Вырожденные границы узла '{node_name}' в tangent cs"
                ));
            }
            let (px, py) = resolve_operand_isolated(point_raw, ctx, depth + 1)?;
            let dx = (px - cx) / rx;
            let dy = (py - cy) / ry;
            let d2 = dx * dx + dy * dy;
            if d2 < 1.0 - 1e-9 {
                return Err(format!(
                    "Точка для tangent cs лежит внутри узла '{node_name}'"
                ));
            }
            let a = 1.0 / d2;
            let h = (d2 - 1.0).max(0.0).sqrt() / d2;
            let (ux, uy) = match solution {
                1 => (a * dx - h * dy, a * dy + h * dx),
                2 => (a * dx + h * dy, a * dy - h * dx),
                other => {
                    return Err(format!(
                        "Недопустимый номер решения tangent cs: {other} (ожидалось 1 или 2)"
                    ));
                }
            };
            Ok(InnerCoord {
                x_cm: cx + rx * ux,
                y_cm: cy + ry * uy,
                system: "tangent cs",
                editability: EditabilityMode::DerivedZeroDof,
            })
        }
        "intersection cs" => {
            let line1_raw = entries
                .get("first line")
                .ok_or_else(|| "В intersection cs отсутствует 'first line'".to_owned())?;
            let line2_raw = entries
                .get("second line")
                .ok_or_else(|| "В intersection cs отсутствует 'second line'".to_owned())?;
            let (a, b) = parse_line_spec(line1_raw, ctx, depth + 1)?;
            let (c, d) = parse_line_spec(line2_raw, ctx, depth + 1)?;
            let (ix, iy) = intersect_lines(a, b, c, d)?;
            Ok(InnerCoord {
                x_cm: ix,
                y_cm: iy,
                system: "intersection cs",
                editability: EditabilityMode::DerivedZeroDof,
            })
        }
        other => Err(format!("Неизвестная система координат TikZ: '{other}:'")),
    }
}

fn resolve_node_ref(
    raw_name: &str,
    explicit_anchor: Option<&str>,
    explicit_angle: Option<&str>,
    ctx: &CoordEvalContext,
) -> Result<InnerCoord, String> {
    let trimmed = raw_name.trim();
    let (node_name, anchor_opt) = if let Some(anchor) = explicit_anchor {
        (trimmed, Some(anchor.trim()))
    } else if ctx.nodes.contains_key(trimmed) {
        (trimmed, None)
    } else if let Some((base, suffix)) = trimmed.rsplit_once('.') {
        let base_t = base.trim();
        let suf_t = suffix.trim();
        if ctx.nodes.contains_key(base_t) || ctx.node_bounds.contains_key(base_t) {
            (base_t, Some(suf_t))
        } else {
            (trimmed, None)
        }
    } else {
        (trimmed, None)
    };

    let system = if node_name.starts_with("I-") && anchor_opt.is_none() {
        "intersection cs"
    } else {
        "node cs"
    };
    let editability = if system == "intersection cs" {
        EditabilityMode::DerivedZeroDof
    } else {
        EditabilityMode::RelationalOffset
    };

    let center = ctx.nodes.get(node_name).copied().or_else(|| {
        ctx.node_bounds
            .get(node_name)
            .map(|&[min_x, min_y, max_x, max_y]| (0.5 * (min_x + max_x), 0.5 * (min_y + max_y)))
    });
    let (cx, cy) = center.ok_or_else(|| format!("Неизвестный узел или координата '{trimmed}'"))?;

    if let Some(angle_expr) = explicit_angle {
        let deg = eval_pgfmath(angle_expr, &ctx.env)?;
        let (x_cm, y_cm) = ctx
            .node_bounds
            .get(node_name)
            .map_or((cx, cy), |b| border_angle_point(*b, deg));
        return Ok(InnerCoord {
            x_cm,
            y_cm,
            system,
            editability,
        });
    }

    let Some(anchor) = anchor_opt else {
        return Ok(InnerCoord {
            x_cm: cx,
            y_cm: cy,
            system,
            editability,
        });
    };

    let Some(&bounds) = ctx.node_bounds.get(node_name) else {
        return Ok(InnerCoord {
            x_cm: cx,
            y_cm: cy,
            system,
            editability,
        });
    };

    let (x_cm, y_cm) = resolve_bounds_anchor(bounds, anchor, &ctx.env)?;
    Ok(InnerCoord {
        x_cm,
        y_cm,
        system,
        editability,
    })
}

fn resolve_bounds_anchor(
    bounds: [f64; 4],
    anchor: &str,
    env: &PgfMathEnv,
) -> Result<(f64, f64), String> {
    let [min_x, min_y, max_x, max_y] = bounds;
    let cx = 0.5 * (min_x + max_x);
    let cy = 0.5 * (min_y + max_y);
    let normalized = anchor.trim().to_ascii_lowercase().replace('_', " ");
    let pt = match normalized.as_str() {
        "center" | "mid" | "base" | "text" => (cx, cy),
        "north" => (cx, max_y),
        "south" => (cx, min_y),
        "east" | "mid east" | "base east" => (max_x, cy),
        "west" | "mid west" | "base west" => (min_x, cy),
        "north east" => (max_x, max_y),
        "north west" => (min_x, max_y),
        "south east" => (max_x, min_y),
        "south west" => (min_x, min_y),
        _ => {
            let deg = eval_pgfmath(anchor, env)?;
            border_angle_point(bounds, deg)
        }
    };
    Ok(pt)
}

fn border_angle_point(bounds: [f64; 4], angle_deg: f64) -> (f64, f64) {
    let [min_x, min_y, max_x, max_y] = bounds;
    let cx = 0.5 * (min_x + max_x);
    let cy = 0.5 * (min_y + max_y);
    let hw = 0.5 * (max_x - min_x);
    let hh = 0.5 * (max_y - min_y);
    let (sin_a, cos_a) = angle_deg.to_radians().sin_cos();
    let tx = if cos_a.abs() > EPS {
        hw / cos_a.abs()
    } else {
        f64::INFINITY
    };
    let ty = if sin_a.abs() > EPS {
        hh / sin_a.abs()
    } else {
        f64::INFINITY
    };
    let t = tx.min(ty);
    if t.is_finite() {
        (cx + t * cos_a, cy + t * sin_a)
    } else {
        (cx, cy)
    }
}

fn eval_polar_vec(
    angle_deg: f64,
    radius_expr: &str,
    ctm: &CtmState,
    env: &PgfMathEnv,
    respect_basis: bool,
) -> Result<(f64, f64), String> {
    let (sin_a, cos_a) = angle_deg.to_radians().sin_cos();
    if let Some((rx_str, ry_str)) = split_and_pair(radius_expr) {
        let (rx, rx_unit) = eval_coord_component(rx_str, env)?;
        let (ry, ry_unit) = eval_coord_component(ry_str, env)?;
        Ok(if respect_basis {
            project_xy(rx * cos_a, rx_unit, ry * sin_a, ry_unit, ctm)
        } else {
            (rx * cos_a, ry * sin_a)
        })
    } else {
        let (r, r_unit) = eval_coord_component(radius_expr, env)?;
        Ok(if respect_basis {
            project_xy(r * cos_a, r_unit, r * sin_a, r_unit, ctm)
        } else {
            (r * cos_a, r * sin_a)
        })
    }
}

fn split_and_pair(s: &str) -> Option<(&str, &str)> {
    let bytes = s.as_bytes();
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'a' if paren_depth == 0
                && brace_depth == 0
                && bytes[i..].starts_with(b"and")
                && i > 0
                && bytes[i - 1].is_ascii_whitespace()
                && bytes.get(i + 3).is_some_and(u8::is_ascii_whitespace) =>
            {
                return Some((s[..i].trim(), s[i + 3..].trim()));
            }
            _ => {}
        }
    }
    None
}

fn eval_coord_component(expr: &str, env: &PgfMathEnv) -> Result<(f64, bool), String> {
    let trimmed = strip_outer_braces(expr).trim();
    let has_unit = has_explicit_tex_length_unit(trimmed);
    let val = eval_pgfmath(trimmed, env)?;
    Ok((val, has_unit))
}

fn project_xy(x: f64, x_unit: bool, y: f64, y_unit: bool, ctm: &CtmState) -> (f64, f64) {
    let mut out_x = 0.0;
    let mut out_y = 0.0;
    if x_unit {
        out_x += x;
    } else {
        out_x += x * ctm.basis.ex[0];
        out_y += x * ctm.basis.ex[1];
    }
    if y_unit {
        out_y += y;
    } else {
        out_x += y * ctm.basis.ey[0];
        out_y += y * ctm.basis.ey[1];
    }
    (out_x, out_y)
}

fn project_xyz(
    x: f64,
    x_unit: bool,
    y: f64,
    y_unit: bool,
    z: f64,
    z_unit: bool,
    ctm: &CtmState,
) -> (f64, f64) {
    let (mut out_x, mut out_y) = project_xy(x, x_unit, y, y_unit, ctm);
    if z_unit {
        let len = ctm.basis.ez[0].hypot(ctm.basis.ez[1]);
        if len > EPS {
            out_x += z * (ctm.basis.ez[0] / len);
            out_y += z * (ctm.basis.ez[1] / len);
        }
    } else {
        out_x += z * ctm.basis.ez[0];
        out_y += z * ctm.basis.ez[1];
    }
    (out_x, out_y)
}

fn eval_calc_expr(
    expr: &str,
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<(f64, f64), String> {
    if depth > MAX_EXPR_DEPTH {
        return Err(format!(
            "Превышена максимальная глубина calc-выражения ({MAX_EXPR_DEPTH})"
        ));
    }
    let bytes = expr.as_bytes();
    let mut pos = 0usize;
    let mut total_x = 0.0;
    let mut total_y = 0.0;
    let mut first = true;

    loop {
        pos = skip_ws_and_comments(bytes, pos);
        if pos >= bytes.len() {
            if first {
                return Err("Пустое calc-выражение '$...$'".to_owned());
            }
            break;
        }
        first = false;

        let mut sign = 1.0;
        if bytes[pos] == b'+' {
            pos += 1;
            pos = skip_ws_and_comments(bytes, pos);
        } else if bytes[pos] == b'-' {
            sign = -1.0;
            pos += 1;
            pos = skip_ws_and_comments(bytes, pos);
        }

        // Parse optional scalar factor ending at top-level `*`.
        let (factor, after_factor) = parse_optional_calc_factor(expr, pos, &ctx.env)?;
        pos = skip_ws_and_comments(bytes, after_factor);

        if bytes.get(pos) != Some(&b'(') {
            return Err(format!(
                "В calc-выражении ожидалась координата '(...)' около '{}'",
                &expr[pos..]
            ));
        }
        let Ok(Some(coord_end)) = scan_balanced_parens_checked(bytes, pos) else {
            return Err("Незакрытая '(' в calc-выражении".to_owned());
        };
        let mut term = resolve_operand_isolated(&expr[pos..coord_end], ctx, depth + 1)?;
        pos = coord_end;

        // Apply zero or more `!modifier!` / `!modifier!angle:` chains.
        loop {
            pos = skip_ws_and_comments(bytes, pos);
            if bytes.get(pos) != Some(&b'!') {
                break;
            }
            let mod_start = pos + 1;
            let Some(mod_end) = find_closing_bang(bytes, mod_start) else {
                return Err("Незакрытый модификатор '!...!' в calc-выражении".to_owned());
            };
            let mod_raw = expr[mod_start..mod_end].trim();
            pos = skip_ws_and_comments(bytes, mod_end + 1);

            let angle_deg = if let Some(colon_rel) = find_angle_colon_before_paren(&expr[pos..]) {
                let angle_raw = expr[pos..pos + colon_rel].trim();
                let deg = eval_pgfmath(angle_raw, &ctx.env)?;
                pos = skip_ws_and_comments(bytes, pos + colon_rel + 1);
                Some(deg)
            } else {
                None
            };

            if bytes.get(pos) != Some(&b'(') {
                return Err(format!(
                    "После модификатора '!{mod_raw}!' ожидалась координата '(...)'"
                ));
            }
            let Ok(Some(target_end)) = scan_balanced_parens_checked(bytes, pos) else {
                return Err("Незакрытая '(' после модификатора calc".to_owned());
            };
            let target = resolve_operand_isolated(&expr[pos..target_end], ctx, depth + 1)?;
            pos = target_end;

            term = apply_calc_modifier(term, mod_raw, angle_deg, target, ctx, depth + 1)?;
        }

        total_x += sign * factor * term.0;
        total_y += sign * factor * term.1;
    }

    if !total_x.is_finite() || !total_y.is_finite() {
        return Err(format!("Неконечный результат calc-выражения '{expr}'"));
    }
    Ok((total_x, total_y))
}

fn parse_optional_calc_factor(
    expr: &str,
    start: usize,
    env: &PgfMathEnv,
) -> Result<(f64, usize), String> {
    let bytes = expr.as_bytes();
    if bytes.get(start) == Some(&b'(') {
        if let Ok(Some(end)) = scan_balanced_parens_checked(bytes, start) {
            let after = skip_ws_and_comments(bytes, end);
            if bytes.get(after) == Some(&b'*') {
                let factor = eval_pgfmath(&expr[start..end], env)?;
                return Ok((factor, after + 1));
            }
        }
        return Ok((1.0, start));
    }

    let mut pos = start;
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    while pos < bytes.len() {
        match bytes[pos] {
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' => bracket_depth += 1,
            b']' => bracket_depth = bracket_depth.saturating_sub(1),
            b'*' if paren_depth == 0 && brace_depth == 0 && bracket_depth == 0 => {
                let factor = eval_pgfmath(&expr[start..pos], env)?;
                return Ok((factor, pos + 1));
            }
            _ => {}
        }
        pos += 1;
    }
    Ok((1.0, start))
}

fn apply_calc_modifier(
    a: (f64, f64),
    mod_raw: &str,
    angle_deg: Option<f64>,
    b: (f64, f64),
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<(f64, f64), String> {
    let vx = b.0 - a.0;
    let vy = b.1 - a.1;
    let rot_angle = angle_deg.unwrap_or(0.0);
    let (rvx, rvy) = rotate_vec(vx, vy, rot_angle);

    // Check projection modifier `!(P)!` (parenthesized coordinate rather than scalar).
    if is_projection_operand(mod_raw, ctx) {
        let p = resolve_operand_isolated(mod_raw, ctx, depth + 1)?;
        let len2 = rvx * rvx + rvy * rvy;
        if len2 <= EPS {
            return Err("Вырожденная прямая в проекции calc".to_owned());
        }
        let t = ((p.0 - a.0) * rvx + (p.1 - a.1) * rvy) / len2;
        return Ok((a.0 + t * rvx, a.1 + t * rvy));
    }

    let cleaned = strip_outer_braces(mod_raw).trim();
    let scalar_expr = if let Ok(inner) = strip_outer_parens(cleaned) {
        inner
    } else {
        cleaned
    };

    if has_explicit_tex_length_unit(scalar_expr) {
        let dist_cm = eval_pgfmath(scalar_expr, &ctx.env)?;
        let len = rvx.hypot(rvy);
        if len <= EPS {
            return Err("Вырожденный вектор в фиксированном сдвиге calc".to_owned());
        }
        Ok((a.0 + dist_cm * (rvx / len), a.1 + dist_cm * (rvy / len)))
    } else {
        let t = eval_pgfmath(scalar_expr, &ctx.env)?;
        Ok((a.0 + t * rvx, a.1 + t * rvy))
    }
}

fn is_projection_operand(mod_raw: &str, ctx: &CoordEvalContext) -> bool {
    let trimmed = mod_raw.trim();
    if !(trimmed.starts_with('(') && trimmed.ends_with(')')) {
        return false;
    }
    let Ok(inner) = strip_outer_parens(trimmed) else {
        return false;
    };
    if ctx.nodes.contains_key(inner) || ctx.node_bounds.contains_key(inner) {
        return true;
    }
    if let Some((base, _)) = inner.rsplit_once('.')
        && (ctx.nodes.contains_key(base.trim()) || ctx.node_bounds.contains_key(base.trim()))
    {
        return true;
    }
    find_top_level_char(inner, b',').is_some()
        || find_top_level_char(inner, b':').is_some()
        || find_top_level_pair(inner, b"|-").is_some()
        || find_top_level_pair(inner, b"-|").is_some()
        || (inner.starts_with('$') && inner.ends_with('$'))
}

fn rotate_vec(x: f64, y: f64, deg: f64) -> (f64, f64) {
    if deg == 0.0 {
        return (x, y);
    }
    let (sin_a, cos_a) = deg.to_radians().sin_cos();
    (x * cos_a - y * sin_a, x * sin_a + y * cos_a)
}

fn resolve_operand_isolated(
    raw: &str,
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<(f64, f64), String> {
    let saved_cursor = ctx.cursor;
    let saved_tangent = ctx.tangent_deg;
    let res = resolve_coord_depth(raw, ctx, depth);
    ctx.cursor = saved_cursor;
    ctx.tangent_deg = saved_tangent;
    res.map(|c| (c.x_cm, c.y_cm))
}

type LineSegment2D = ((f64, f64), (f64, f64));

fn parse_line_spec(
    raw: &str,
    ctx: &mut CoordEvalContext,
    depth: usize,
) -> Result<LineSegment2D, String> {
    let trimmed = strip_outer_braces(raw).trim();
    let Some(sep) = find_top_level_pair(trimmed, b"--") else {
        return Err(format!(
            "Ожидался отрезок '(A)--(B)' в intersection cs, получено '{trimmed}'"
        ));
    };
    let a = resolve_operand_isolated(trimmed[..sep].trim(), ctx, depth)?;
    let b = resolve_operand_isolated(trimmed[sep + 2..].trim(), ctx, depth)?;
    Ok((a, b))
}

fn intersect_lines(
    a: (f64, f64),
    b: (f64, f64),
    c: (f64, f64),
    d: (f64, f64),
) -> Result<(f64, f64), String> {
    let d1x = b.0 - a.0;
    let d1y = b.1 - a.1;
    let d2x = d.0 - c.0;
    let d2y = d.1 - c.1;
    let denom = d1x * d2y - d1y * d2x;
    if denom.abs() <= EPS {
        return Err("Прямые в intersection cs параллельны или вырождены".to_owned());
    }
    let acx = c.0 - a.0;
    let acy = c.1 - a.1;
    let t = (acx * d2y - acy * d2x) / denom;
    Ok((a.0 + t * d1x, a.1 + t * d1y))
}

/// Evaluate TikZ path-local `let \p1 = ..., \n1 = {...} in` bindings.
///
/// For each `\p<id> = (<coord>)`, exposes `\x<id>` and `\y<id>` in TeX `pt`
/// (`PT_PER_CM = 72.27 / 2.54`) inside both `ctx.env.vars` and the returned map, and records
/// `\p<id>` in `ctx.nodes` in cm. For each `\n<id> = {<expr>}`, stores the evaluated scalar.
pub fn eval_path_let_bindings(
    let_src: &str,
    ctx: &mut CoordEvalContext,
) -> Result<BTreeMap<String, f64>, String> {
    let mut s = let_src.trim();
    if let Some(rest) = s.strip_prefix("let")
        && rest
            .as_bytes()
            .first()
            .is_none_or(|b| b.is_ascii_whitespace() || *b == b'\\')
    {
        s = rest.trim();
    }
    if let Some(rest) = s.strip_suffix("in")
        && rest
            .as_bytes()
            .last()
            .is_none_or(|b| b.is_ascii_whitespace() || matches!(*b, b')' | b'}' | b','))
    {
        s = rest.trim();
    }

    let mut out = BTreeMap::new();
    for part in split_top_level_commas(s) {
        let entry = part.trim();
        if entry.is_empty() {
            continue;
        }
        let Some((lhs, rhs)) = entry.split_once('=') else {
            return Err(format!(
                "Ожидалось '\\p1=...' или '\\n1=...' в let: '{entry}'"
            ));
        };
        let key = lhs.trim();
        let val_raw = rhs.trim();
        if let Some(suffix) = key.strip_prefix("\\p") {
            let (x_cm, y_cm) = resolve_operand_isolated(val_raw, ctx, 0)?;
            let x_pt = x_cm * PT_PER_CM;
            let y_pt = y_cm * PT_PER_CM;
            let x_key = format!("\\x{suffix}");
            let y_key = format!("\\y{suffix}");
            ctx.env.vars.insert(x_key.clone(), x_pt);
            ctx.env.vars.insert(y_key.clone(), y_pt);
            ctx.nodes.insert(key.to_owned(), (x_cm, y_cm));
            out.insert(x_key, x_pt);
            out.insert(y_key, y_pt);
        } else if key.starts_with("\\n") {
            let expr = strip_outer_braces(val_raw).trim();
            let val = eval_pgfmath(expr, &ctx.env)?;
            ctx.env.vars.insert(key.to_owned(), val);
            out.insert(key.to_owned(), val);
        } else {
            return Err(format!("Неподдерживаемое имя переменной в let: '{key}'"));
        }
    }
    Ok(out)
}

fn split_cs_prefix(s: &str) -> Option<(&str, &str)> {
    let colon = find_top_level_char(s, b':')?;
    let prefix = s[..colon].trim();
    if prefix.ends_with(" cs") {
        Some((prefix, s[colon + 1..].trim()))
    } else {
        None
    }
}

fn parse_cs_kv(body: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for entry in split_top_level_commas(body) {
        let trimmed = entry.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            let val = strip_outer_braces(v).trim().to_owned();
            map.insert(k.trim().to_owned(), val);
        }
    }
    map
}

fn is_literal_coord_component(expr: &str) -> bool {
    let s = expr.trim();
    if s.is_empty() {
        return false;
    }
    let lowered = s.to_ascii_lowercase();
    let num_part = ["cm", "mm", "pt", "bp", "in"]
        .into_iter()
        .find_map(|u| lowered.strip_suffix(u))
        .unwrap_or(lowered.as_str())
        .trim();
    num_part.parse::<f64>().is_ok()
}

fn find_top_level_char(s: &str, target: u8) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' => bracket_depth += 1,
            b']' => bracket_depth = bracket_depth.saturating_sub(1),
            _ if b == target && paren_depth == 0 && brace_depth == 0 && bracket_depth == 0 => {
                return Some(i);
            }
            _ => {}
        }
    }
    None
}

fn find_top_level_pair(s: &str, target: &[u8; 2]) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    for (i, &b) in bytes.iter().enumerate().take(bytes.len().saturating_sub(1)) {
        match b {
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' => bracket_depth += 1,
            b']' => bracket_depth = bracket_depth.saturating_sub(1),
            _ if paren_depth == 0
                && brace_depth == 0
                && bracket_depth == 0
                && b == target[0]
                && bytes[i + 1] == target[1] =>
            {
                return Some(i);
            }
            _ => {}
        }
    }
    None
}

fn find_closing_bang(bytes: &[u8], start: usize) -> Option<usize> {
    let mut pos = start;
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    let mut bracket_depth = 0usize;
    while pos < bytes.len() {
        match bytes[pos] {
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'{' => {
                if let Some(end) = scan_balanced_braces(bytes, pos) {
                    pos = end;
                    continue;
                }
                brace_depth += 1;
            }
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'[' => bracket_depth += 1,
            b']' => bracket_depth = bracket_depth.saturating_sub(1),
            b'!' if paren_depth == 0 && brace_depth == 0 && bracket_depth == 0 => {
                return Some(pos);
            }
            _ => {}
        }
        pos += 1;
    }
    None
}

fn find_angle_colon_before_paren(rest: &str) -> Option<usize> {
    let bytes = rest.as_bytes();
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'(' if paren_depth == 0 && brace_depth == 0 => {
                // Only treat '(' as start of target coord if no ':' appeared yet.
                return None;
            }
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b':' if paren_depth == 0 && brace_depth == 0 => return Some(i),
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tikz_cst::ctm::Basis3D;

    fn assert_close(a: f64, b: f64, eps: f64) {
        assert!((a - b).abs() <= eps, "expected {a} ≈ {b} (eps={eps})");
    }

    fn sample_ctx() -> CoordEvalContext {
        let mut ctx = CoordEvalContext::default();
        ctx.nodes.insert("A".to_owned(), (0.0, 0.0));
        ctx.nodes.insert("B".to_owned(), (4.0, 0.0));
        ctx.nodes.insert("C".to_owned(), (2.0, 3.0));
        ctx.nodes.insert("I-1".to_owned(), (1.25, 2.5));
        ctx.node_bounds
            .insert("BOX".to_owned(), [0.0, 0.0, 4.0, 2.0]);
        ctx.nodes.insert("BOX".to_owned(), (2.0, 1.0));
        ctx.node_bounds
            .insert("CIRC".to_owned(), [-1.0, -1.0, 1.0, 1.0]);
        ctx.nodes.insert("CIRC".to_owned(), (0.0, 0.0));
        ctx
    }

    #[test]
    fn resolves_implicit_canvas_xyz_cylindrical_and_spherical() {
        let mut ctx = sample_ctx();
        ctx.ctm.basis = Basis3D {
            ex: [2.0, 0.0],
            ey: [0.0, 3.0],
            ez: [-0.5, -0.5],
        };

        // 1. Implicit (unitless uses basis; explicit units bypass basis).
        let c1 = resolve_tikz_coord("(1, 2)", &mut ctx).expect("implicit");
        assert_close(c1.x_cm, 2.0, 1e-9);
        assert_close(c1.y_cm, 6.0, 1e-9);
        assert_eq!(c1.system, "implicit");

        let c1u = resolve_tikz_coord("(1cm, 2cm)", &mut ctx).expect("explicit unit");
        assert_close(c1u.x_cm, 1.0, 1e-9);
        assert_close(c1u.y_cm, 2.0, 1e-9);

        let c3d = resolve_tikz_coord("(1, 1, 2)", &mut ctx).expect("implicit 3d");
        assert_close(c3d.x_cm, 1.0, 1e-9);
        assert_close(c3d.y_cm, 2.0, 1e-9);

        // 2. canvas cs bypasses basis.
        let c2 = resolve_tikz_coord("(canvas cs:x=1.5,y=25mm)", &mut ctx).expect("canvas cs");
        assert_close(c2.x_cm, 1.5, 1e-9);
        assert_close(c2.y_cm, 2.5, 1e-9);
        assert_eq!(c2.system, "canvas cs");

        // 3. xyz cs uses basis.
        let c3 = resolve_tikz_coord("(xyz cs:x=1,y=1,z=2)", &mut ctx).expect("xyz cs");
        assert_close(c3.x_cm, 1.0, 1e-9);
        assert_close(c3.y_cm, 2.0, 1e-9);
        assert_eq!(c3.system, "xyz cs");

        // 4. cylindrical & spherical.
        ctx.ctm.basis = Basis3D {
            ex: [1.0, 0.0],
            ey: [0.0, 1.0],
            ez: [0.0, 0.0],
        };
        let cyl = resolve_tikz_coord("(xyz cylindrical cs:angle=90,radius=2,z=0)", &mut ctx)
            .expect("cylindrical");
        assert_close(cyl.x_cm, 0.0, 1e-9);
        assert_close(cyl.y_cm, 2.0, 1e-9);
        assert_eq!(cyl.system, "xyz cylindrical cs");

        let sph = resolve_tikz_coord(
            "(xyz spherical cs:radius=2,latitude=30,longitude=90)",
            &mut ctx,
        )
        .expect("spherical");
        assert_close(sph.x_cm, 3.0_f64.sqrt(), 1e-9);
        assert_close(sph.y_cm, 1.0, 1e-9);
        assert_eq!(sph.system, "xyz spherical cs");
    }

    #[test]
    fn resolves_polar_elliptical_barycentric_node_and_perpendicular() {
        let mut ctx = sample_ctx();

        // 5. Polar & elliptical & canvas polar cs.
        let pol = resolve_tikz_coord("(60:2)", &mut ctx).expect("polar");
        assert_close(pol.x_cm, 1.0, 1e-9);
        assert_close(pol.y_cm, 3.0_f64.sqrt(), 1e-9);
        assert_eq!(pol.system, "polar");

        let ell = resolve_tikz_coord("(0:3 and 2)", &mut ctx).expect("elliptical");
        assert_close(ell.x_cm, 3.0, 1e-9);
        assert_close(ell.y_cm, 0.0, 1e-9);

        let cpol = resolve_tikz_coord("(canvas polar cs:angle=90,radius=2.5)", &mut ctx)
            .expect("canvas polar");
        assert_close(cpol.x_cm, 0.0, 1e-9);
        assert_close(cpol.y_cm, 2.5, 1e-9);
        assert_eq!(cpol.system, "canvas polar cs");

        // 6. Barycentric.
        let bary =
            resolve_tikz_coord("(barycentric cs:A=1,B=1,C=2)", &mut ctx).expect("barycentric");
        // (0 + 4 + 4)/4 = 2.0, (0 + 0 + 6)/4 = 1.5
        assert_close(bary.x_cm, 2.0, 1e-9);
        assert_close(bary.y_cm, 1.5, 1e-9);
        assert_eq!(bary.system, "barycentric cs");

        // 7. Node anchors, border angle, and node cs.
        let ne = resolve_tikz_coord("(BOX.north east)", &mut ctx).expect("north east");
        assert_close(ne.x_cm, 4.0, 1e-9);
        assert_close(ne.y_cm, 2.0, 1e-9);

        let ang = resolve_tikz_coord("(BOX.35)", &mut ctx).expect("border angle");
        assert_close(ang.y_cm, 2.0, 1e-9);
        assert_close(ang.x_cm, 2.0 + 1.0 / 35.0_f64.to_radians().tan(), 1e-9);

        let ncs = resolve_tikz_coord("(node cs:name=BOX,anchor=west)", &mut ctx).expect("node cs");
        assert_close(ncs.x_cm, 0.0, 1e-9);
        assert_close(ncs.y_cm, 1.0, 1e-9);

        // 8. Perpendicular `|-`, `-|`, and `perpendicular cs:`.
        let vh = resolve_tikz_coord("(B |- C)", &mut ctx).expect("|-");
        assert_close(vh.x_cm, 4.0, 1e-9);
        assert_close(vh.y_cm, 3.0, 1e-9);
        assert_eq!(vh.editability, EditabilityMode::DerivedZeroDof);

        let hv = resolve_tikz_coord("(B -| C)", &mut ctx).expect("-|");
        assert_close(hv.x_cm, 2.0, 1e-9);
        assert_close(hv.y_cm, 0.0, 1e-9);

        let pcs = resolve_tikz_coord(
            "(perpendicular cs:horizontal line through={(C)},vertical line through={(B)})",
            &mut ctx,
        )
        .expect("perpendicular cs");
        assert_close(pcs.x_cm, 4.0, 1e-9);
        assert_close(pcs.y_cm, 3.0, 1e-9);
    }

    #[test]
    fn resolves_tangent_and_intersection_systems() {
        let mut ctx = sample_ctx();

        // 9. Tangent cs on unit circle from P = (2, 0).
        let t1 = resolve_tikz_coord("(tangent cs:node=CIRC,point={(2,0)},solution=1)", &mut ctx)
            .expect("tangent 1");
        assert_close(t1.x_cm, 0.5, 1e-9);
        assert_close(t1.y_cm, 3.0_f64.sqrt() / 2.0, 1e-9);
        assert_eq!(t1.system, "tangent cs");

        let t2 = resolve_tikz_coord("(tangent cs:node=CIRC,point={(2,0)},solution=2)", &mut ctx)
            .expect("tangent 2");
        assert_close(t2.x_cm, 0.5, 1e-9);
        assert_close(t2.y_cm, -3.0_f64.sqrt() / 2.0, 1e-9);

        // 10. Intersection cs & (I-1).
        let ix = resolve_tikz_coord(
            "(intersection cs:first line={(0,0)--(4,4)},second line={(0,4)--(4,0)})",
            &mut ctx,
        )
        .expect("intersection cs");
        assert_close(ix.x_cm, 2.0, 1e-9);
        assert_close(ix.y_cm, 2.0, 1e-9);
        assert_eq!(ix.system, "intersection cs");

        let named_i = resolve_tikz_coord("(I-1)", &mut ctx).expect("I-1");
        assert_close(named_i.x_cm, 1.25, 1e-9);
        assert_close(named_i.y_cm, 2.5, 1e-9);
        assert_eq!(named_i.system, "intersection cs");
    }

    #[test]
    fn resolves_relative_cursor_and_turn_modifiers() {
        let mut ctx = CoordEvalContext::default();
        let p0 = resolve_tikz_coord("(1, 1)", &mut ctx).expect("p0");
        assert!(!p0.is_relative);
        assert_close(ctx.cursor.0, 1.0, 1e-9);

        let p_rel_keep = resolve_tikz_coord("+(2, 0)", &mut ctx).expect("rel keep");
        assert!(p_rel_keep.is_relative);
        assert!(!p_rel_keep.updates_cursor);
        assert_close(p_rel_keep.x_cm, 3.0, 1e-9);
        assert_close(ctx.cursor.0, 1.0, 1e-9);

        let p_rel_move = resolve_tikz_coord("++(2, 0)", &mut ctx).expect("rel move");
        assert!(p_rel_move.is_relative);
        assert!(p_rel_move.updates_cursor);
        assert_close(p_rel_move.x_cm, 3.0, 1e-9);
        assert_close(ctx.cursor.0, 3.0, 1e-9);
        assert_close(ctx.tangent_deg, 0.0, 1e-9);

        let p_turn = resolve_tikz_coord("++([turn]90:2)", &mut ctx).expect("turn");
        assert_close(p_turn.x_cm, 3.0, 1e-9);
        assert_close(p_turn.y_cm, 3.0, 1e-9);
        assert_close(ctx.tangent_deg, 90.0, 1e-9);
    }

    #[test]
    fn evaluates_calc_linear_partway_rotated_distance_and_projections() {
        let mut ctx = sample_ctx();

        let lin = resolve_tikz_coord("($2*(A)-0.5*(B)+(1cm,0)$)", &mut ctx).expect("linear");
        // 2*(0,0) - 0.5*(4,0) + (1,0) = (-1, 0)
        assert_close(lin.x_cm, -1.0, 1e-9);
        assert_close(lin.y_cm, 0.0, 1e-9);

        let mid = resolve_tikz_coord("($(A)!0.5!(B)$)", &mut ctx).expect("partway");
        assert_close(mid.x_cm, 2.0, 1e-9);
        assert_close(mid.y_cm, 0.0, 1e-9);

        let mid_rot = resolve_tikz_coord("($(A)!0.5!90:(B)$)", &mut ctx).expect("partway rot");
        assert_close(mid_rot.x_cm, 0.0, 1e-9);
        assert_close(mid_rot.y_cm, 2.0, 1e-9);

        let fixed = resolve_tikz_coord("($(A)!1cm!(B)$)", &mut ctx).expect("fixed dist");
        assert_close(fixed.x_cm, 1.0, 1e-9);
        assert_close(fixed.y_cm, 0.0, 1e-9);

        let fixed_rot = resolve_tikz_coord("($(A)!2cm!90:(B)$)", &mut ctx).expect("fixed dist rot");
        assert_close(fixed_rot.x_cm, 0.0, 1e-9);
        assert_close(fixed_rot.y_cm, 2.0, 1e-9);

        let proj = resolve_tikz_coord("($(A)!(C)!(B)$)", &mut ctx).expect("projection");
        assert_close(proj.x_cm, 2.0, 1e-9);
        assert_close(proj.y_cm, 0.0, 1e-9);

        let proj_rot = resolve_tikz_coord("($(A)!(C)!90:(B)$)", &mut ctx).expect("projection rot");
        assert_close(proj_rot.x_cm, 0.0, 1e-9);
        assert_close(proj_rot.y_cm, 3.0, 1e-9);
    }

    #[test]
    fn evaluates_path_let_bindings_in_tex_pt() {
        let mut ctx = sample_ctx();
        let bound =
            eval_path_let_bindings(r"let \p1 = (3, 4), \n1 = {veclen(\x1, \y1)} in", &mut ctx)
                .expect("let ok");

        assert_close(bound["\\x1"], 3.0 * PT_PER_CM, 1e-6);
        assert_close(bound["\\y1"], 4.0 * PT_PER_CM, 1e-6);
        assert_close(bound["\\n1"], 5.0 * PT_PER_CM, 1e-6);
        assert_close(ctx.env.vars["\\n1"], 5.0 * PT_PER_CM, 1e-6);

        let from_p1 = resolve_tikz_coord("($(\\p1)+(1,0)$)", &mut ctx).expect("use p1");
        assert_close(from_p1.x_cm, 4.0, 1e-9);
        assert_close(from_p1.y_cm, 4.0, 1e-9);
    }
}
