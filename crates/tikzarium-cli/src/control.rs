//! Bounded stdio JSONL control server (`tikzarium-cli control`) for `ARCH-API-01`.
//!
//! Reads one JSON object per line (max 1 MiB) from stdin and writes one JSON response
//! per line to stdout, delegating all operations directly to `tikzarium-core` and
//! `tikzarium-extensions` without mocks or network access.

use crate::{
    commands_ext::{
        apply_scientific_patch, build_bpmn_file, build_doctor_json, build_plantuml_file,
        build_tex_with_engine, build_typst_file, export_pdf_graphic, inspect_tex_dependencies,
        scan_tex_source,
    },
    help,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, Write},
    path::Path,
};
use tikzarium_core::{
    BpmnDiagnosticSeverity, TexEngineKind, audit_safe_publication_svg,
    export_bpmn_to_standalone_tikz, parse_and_validate_bpmn_xml, render_bpmn_to_svg,
};

pub const MAX_CONTROL_LINE_BYTES: usize = 1024 * 1024;

pub const CONTROL_OPS: &[&str] = &[
    "api.describe",
    "doctor.run",
    "help.search",
    "scientific.scan",
    "scientific.patch",
    "tikz.cst.parse",
    "tikz.cst.patch",
    "tikz.clean_legacy_n1",
    "tikz.style.list",
    "tikz.style.patch_key",
    "tikz.layer.list",
    "tikz.math.eval",
    "tikz.tikzmath.inspect",
    "tikz.calc.resolve",
    "tikz.path.inspect",
    "tikz.plot.scan_general",
    "tikz.node.inspect",
    "tikz.geom.intersect",
    "tikz.matrix.inspect",
    "tikz.graph.inspect",
    "tikz.pkg.scan",
    "deps.inspect",
    "bpmn.validate",
    "bpmn.export_svg",
    "bpmn.export_tikz",
    "build.run",
    "export.graphic",
];

#[derive(Debug, Deserialize)]
struct ControlRequest {
    #[serde(default)]
    id: Option<Value>,
    op: String,
    #[serde(default)]
    params: Value,
}

fn ok_resp(id: Option<Value>, result: Value) -> Value {
    let mut obj = json!({ "ok": true, "result": result });
    if let Some(id_val) = id {
        obj["id"] = id_val;
    }
    obj
}

fn err_resp(id: Option<Value>, error: impl Into<String>) -> Value {
    let mut obj = json!({ "ok": false, "error": error.into() });
    if let Some(id_val) = id {
        obj["id"] = id_val;
    }
    obj
}

fn req_str<'a>(params: &'a Value, key: &str) -> Result<&'a str, String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Missing string param '{key}'."))
}

pub fn dispatch_control_line(line: &str) -> Value {
    if line.len() > MAX_CONTROL_LINE_BYTES {
        return err_resp(None, "JSONL request exceeds 1 MiB limit.");
    }
    let req: ControlRequest = match serde_json::from_str(line) {
        Ok(r) => r,
        Err(err) => return err_resp(None, format!("Invalid JSON request: {err}")),
    };
    let id = req.id.clone();
    let p = &req.params;

    match req.op.as_str() {
        "api.describe" => ok_resp(
            id,
            json!({
                "name": "tikzarium-cli control",
                "version": env!("CARGO_PKG_VERSION"),
                "protocol": "jsonl-stdio-v1",
                "max_line_bytes": MAX_CONTROL_LINE_BYTES,
                "operations": CONTROL_OPS,
            }),
        ),
        "doctor.run" => ok_resp(
            id,
            serde_json::to_value(build_doctor_json()).unwrap_or(Value::Null),
        ),
        "help.search" => {
            let query = p.get("query").and_then(Value::as_str);
            match help::render(query) {
                Ok(text) => ok_resp(id, json!({ "text": text })),
                Err(msg) => err_resp(id, msg),
            }
        }
        "scientific.scan" => {
            let source = match req_str(p, "source") {
                Ok(v) => v,
                Err(e) => return err_resp(id, e),
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            let report = scan_tex_source(source, revision);
            ok_resp(id, serde_json::to_value(report).unwrap_or(Value::Null))
        }
        "scientific.patch" => {
            let (Ok(source), Ok(key), Ok(expected_old), Ok(replacement)) = (
                req_str(p, "source"),
                req_str(p, "key"),
                req_str(p, "expected_old"),
                req_str(p, "replacement"),
            ) else {
                return err_resp(
                    id,
                    "Required params: source, instance (int), key, expected_old, replacement.",
                );
            };
            let Some(instance) = p.get("instance").and_then(Value::as_u64) else {
                return err_resp(id, "Missing integer param 'instance'.");
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            match apply_scientific_patch(
                source,
                revision,
                instance as usize,
                key,
                expected_old,
                replacement,
            ) {
                Ok((report, patched)) => {
                    ok_resp(id, json!({ "report": report, "source": patched }))
                }
                Err(report) => err_resp(
                    id,
                    report.error.unwrap_or_else(|| "Patch refused.".to_owned()),
                ),
            }
        }
        "deps.inspect" => {
            let (Ok(source), Ok(base_dir)) = (req_str(p, "source"), req_str(p, "base_dir")) else {
                return err_resp(id, "Required params: source, base_dir.");
            };
            let report = inspect_tex_dependencies(source, Path::new(base_dir));
            ok_resp(id, serde_json::to_value(report).unwrap_or(Value::Null))
        }
        "bpmn.validate" => {
            let xml = match req_str(p, "xml") {
                Ok(v) => v,
                Err(e) => return err_resp(id, e),
            };
            let model = parse_and_validate_bpmn_xml(xml);
            let diagnostics: Vec<Value> = model
                .diagnostics
                .iter()
                .map(|d| {
                    json!({
                        "code": d.code,
                        "severity": match d.severity {
                            BpmnDiagnosticSeverity::Error => "error",
                            BpmnDiagnosticSeverity::Warning => "warning",
                        },
                        "element_id": d.element_id,
                        "line": d.line,
                        "message_ru": d.message_ru,
                    })
                })
                .collect();
            let ok = !model
                .diagnostics
                .iter()
                .any(|d| d.severity == BpmnDiagnosticSeverity::Error);
            ok_resp(
                id,
                json!({
                    "ok": ok,
                    "node_count": model.nodes.len(),
                    "flow_count": model.flows.len(),
                    "participant_count": model.participants.len(),
                    "extension_elements_count": model.extension_elements_count,
                    "diagnostics": diagnostics,
                }),
            )
        }
        "bpmn.export_svg" => {
            let xml = match req_str(p, "xml") {
                Ok(v) => v,
                Err(e) => return err_resp(id, e),
            };
            let model = parse_and_validate_bpmn_xml(xml);
            if model
                .diagnostics
                .iter()
                .any(|d| d.severity == BpmnDiagnosticSeverity::Error)
            {
                return err_resp(id, "BPMN XML contains validation errors.");
            }
            match render_bpmn_to_svg(&model) {
                Ok(svg) => match audit_safe_publication_svg(svg.as_bytes()) {
                    Ok(()) => ok_resp(id, json!({ "svg": svg })),
                    Err(e) => err_resp(id, format!("BPMN SVG failed audit: {e}")),
                },
                Err(e) => err_resp(id, e),
            }
        }
        "bpmn.export_tikz" => {
            let xml = match req_str(p, "xml") {
                Ok(v) => v,
                Err(e) => return err_resp(id, e),
            };
            let model = parse_and_validate_bpmn_xml(xml);
            ok_resp(id, json!({ "tex": export_bpmn_to_standalone_tikz(&model) }))
        }
        "build.run" => {
            let (Ok(source), Ok(output)) = (req_str(p, "source"), req_str(p, "output")) else {
                return err_resp(id, "Required params: source, output.");
            };
            let src_path = Path::new(source);
            let out_path = Path::new(output);
            let ext = src_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            let result = match ext.as_str() {
                "typ" => build_typst_file(src_path, out_path),
                "puml" | "plantuml" | "uml" => build_plantuml_file(src_path, out_path),
                "bpmn" => build_bpmn_file(src_path, out_path),
                _ => {
                    let engine = match p.get("engine").and_then(Value::as_str) {
                        None | Some("xelatex") => TexEngineKind::XeLaTeX,
                        Some("lualatex") => TexEngineKind::LuaLaTeX,
                        Some(other) => {
                            return err_resp(id, format!("Unsupported engine '{other}'."));
                        }
                    };
                    build_tex_with_engine(src_path, out_path, engine, None)
                }
            };
            match result {
                Ok(report) => ok_resp(id, serde_json::to_value(report).unwrap_or(Value::Null)),
                Err((_, msg)) => err_resp(id, msg),
            }
        }
        "export.graphic" => {
            let (Ok(input), Ok(output)) = (req_str(p, "input"), req_str(p, "output")) else {
                return err_resp(id, "Required params: input, output.");
            };
            let format = p.get("format").and_then(Value::as_str);
            let dpi = p.get("dpi").and_then(Value::as_u64).map(|v| v as u32);
            match export_pdf_graphic(Path::new(input), Path::new(output), format, dpi) {
                Ok(report) => ok_resp(id, serde_json::to_value(report).unwrap_or(Value::Null)),
                Err((_, msg)) => err_resp(id, msg),
            }
        }
        "tikz.cst.parse" => {
            let Ok(source) = req_str(p, "source") else {
                return err_resp(id, "Required string param: source.");
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            match tikzarium_extensions::tikz_cst::parse_tikz_cst(source, revision) {
                Ok(doc) => ok_resp(id, serde_json::to_value(doc).unwrap_or(Value::Null)),
                Err(err) => err_resp(id, err.to_string()),
            }
        }
        "tikz.cst.patch" => {
            let (Ok(source), Ok(expected_sha), Ok(replacement)) = (
                req_str(p, "source"),
                req_str(p, "expectedSha256"),
                req_str(p, "replacement"),
            ) else {
                return err_resp(
                    id,
                    "Required string params: source, expectedSha256, replacement.",
                );
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            let Some(start) = p.get("startByte").and_then(Value::as_u64) else {
                return err_resp(id, "Required integer param: startByte.");
            };
            let Some(end) = p.get("endByte").and_then(Value::as_u64) else {
                return err_resp(id, "Required integer param: endByte.");
            };
            let desc = p
                .get("descriptionRu")
                .and_then(Value::as_str)
                .unwrap_or("Правка диапазона чистого TikZ");
            let plan = tikzarium_extensions::tikz_cst::plan_span_replace(
                source,
                revision,
                expected_sha,
                start as usize,
                end as usize,
                replacement,
                desc,
            );
            ok_resp(id, serde_json::to_value(plan).unwrap_or(Value::Null))
        }
        "tikz.clean_legacy_n1" => {
            let Ok(source) = req_str(p, "source") else {
                return err_resp(id, "Required string param: source.");
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            let plan = tikzarium_extensions::tikz_cst::plan_clean_legacy_n1(source, revision);
            ok_resp(id, serde_json::to_value(plan).unwrap_or(Value::Null))
        }
        "tikz.style.list" => {
            let Ok(source) = req_str(p, "source") else {
                return err_resp(id, "Required string param: source.");
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            let Ok(doc) = tikzarium_extensions::tikz_cst::parse_tikz_cst(source, revision) else {
                return err_resp(id, "Failed to parse TikZ CST.");
            };
            let cascade =
                tikzarium_extensions::tikz_cst::TikzStyleCascade::from_document(&doc, source);
            let layers = tikzarium_extensions::tikz_cst::detect_pgflayers_and_clips(&doc, source);
            let warnings =
                tikzarium_extensions::tikz_cst::detect_transform_canvas_warnings(&doc, source);
            let every_hooks: Vec<(
                &str,
                Option<&tikzarium_extensions::tikz_cst::StyleDefinition>,
            )> = tikzarium_extensions::tikz_cst::EVERY_HOOKS
                .iter()
                .map(|&h| (h, cascade.styles.get(h)))
                .collect();
            ok_resp(
                id,
                json!({
                    "styles": cascade.styles,
                    "every_hooks": every_hooks,
                    "declared_layers": layers.declared_layers,
                    "layer_order": layers.layer_order,
                    "clip_count": layers.scoped_clips.len(),
                    "transform_canvas_warnings": warnings,
                }),
            )
        }
        "tikz.style.patch_key" => {
            let (Ok(bracket_src), Ok(key)) = (req_str(p, "bracketSrc"), req_str(p, "key")) else {
                return err_resp(id, "Required string params: bracketSrc, key.");
            };
            let new_val = p.get("newValue").and_then(Value::as_str);
            let next =
                tikzarium_extensions::tikz_cst::patch_pgf_key_in_bracket(bracket_src, key, new_val);
            ok_resp(id, json!({ "bracketSrc": next }))
        }
        "tikz.layer.list" => {
            let Ok(source) = req_str(p, "source") else {
                return err_resp(id, "Required string param: source.");
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            let Ok(doc) = tikzarium_extensions::tikz_cst::parse_tikz_cst(source, revision) else {
                return err_resp(id, "Failed to parse TikZ CST.");
            };
            let layers = tikzarium_extensions::tikz_cst::detect_pgflayers_and_clips(&doc, source);
            ok_resp(id, serde_json::to_value(layers).unwrap_or(Value::Null))
        }
        "tikz.math.eval" => {
            let Ok(expr) = req_str(p, "expr") else {
                return err_resp(id, "Required string param: expr.");
            };
            let src = p.get("source").and_then(Value::as_str).unwrap_or("");
            let env = tikzarium_extensions::tikz_cst::parse_macro_defs_from_source(src);
            match tikzarium_extensions::tikz_cst::eval_pgfmath(expr, &env) {
                Ok(value) => ok_resp(id, json!({ "expr": expr, "value": value })),
                Err(msg) => err_resp(id, msg),
            }
        }
        "tikz.tikzmath.inspect" => {
            let Ok(block) = req_str(p, "block") else {
                return err_resp(id, "Required string param: block.");
            };
            let src = p.get("source").and_then(Value::as_str).unwrap_or("");
            let mut env = tikzarium_extensions::tikz_cst::parse_macro_defs_from_source(src);
            let prog =
                tikzarium_extensions::tikz_cst::inspect_and_eval_tikzmath(block, 0, 1, &mut env);
            ok_resp(id, serde_json::to_value(prog).unwrap_or(Value::Null))
        }
        "tikz.calc.resolve" => {
            let Ok(raw) = req_str(p, "coord") else {
                return err_resp(id, "Required string param: coord.");
            };
            let src = p.get("source").and_then(Value::as_str).unwrap_or("");
            let env = tikzarium_extensions::tikz_cst::parse_macro_defs_from_source(src);
            let mut ctx = tikzarium_extensions::tikz_cst::CoordEvalContext {
                env,
                ..Default::default()
            };
            match tikzarium_extensions::tikz_cst::resolve_tikz_coord(raw, &mut ctx) {
                Ok(res) => ok_resp(id, serde_json::to_value(res).unwrap_or(Value::Null)),
                Err(msg) => err_resp(id, msg),
            }
        }
        "tikz.path.inspect" => {
            let Ok(statement) = req_str(p, "statement") else {
                return err_resp(id, "Required string param: statement.");
            };
            match tikzarium_extensions::tikz_cst::parse_path_action_graph(statement, 0, 1) {
                Some(graph) => ok_resp(id, serde_json::to_value(graph).unwrap_or(Value::Null)),
                None => err_resp(id, "Statement is not a supported TikZ path command."),
            }
        }
        "tikz.plot.scan_general" => {
            let Ok(source) = req_str(p, "source") else {
                return err_resp(id, "Required string param: source.");
            };
            let revision = p.get("revision").and_then(Value::as_u64).unwrap_or(0);
            let plots = tikzarium_extensions::scientific_scan::scan_general_native_plots(
                tikzarium_extensions::scientific_scan::SourceView {
                    text: source,
                    revision,
                },
            );
            ok_resp(id, json!({ "plots": plots }))
        }
        "tikz.node.inspect" => {
            let Ok(statement) = req_str(p, "statement") else {
                return err_resp(id, "Required string param: statement.");
            };
            match tikzarium_extensions::tikz_cst::parse_clean_node_spec(statement, 0, 1) {
                Some(spec) => ok_resp(id, serde_json::to_value(spec).unwrap_or(Value::Null)),
                None => err_resp(
                    id,
                    "Statement is not a supported TikZ node/coordinate/pic/matrix.",
                ),
            }
        }
        "tikz.geom.intersect" => {
            let (Some(c1_val), Some(c2_val)) = (p.get("c1"), p.get("c2")) else {
                return err_resp(id, "Required JSON params: c1, c2.");
            };
            let tol = p.get("tolCm").and_then(Value::as_f64).unwrap_or(1e-4);
            let c1: tikzarium_extensions::tikz_cst::Curve2D =
                match serde_json::from_value(c1_val.clone()) {
                    Ok(c) => c,
                    Err(err) => return err_resp(id, format!("Invalid curve c1: {err}")),
                };
            let c2: tikzarium_extensions::tikz_cst::Curve2D =
                match serde_json::from_value(c2_val.clone()) {
                    Ok(c) => c,
                    Err(err) => return err_resp(id, format!("Invalid curve c2: {err}")),
                };
            let hits = tikzarium_extensions::tikz_cst::intersect_curves(&c1, &c2, tol);
            ok_resp(id, json!({ "points": hits }))
        }
        "tikz.matrix.inspect" => {
            let Ok(statement) = req_str(p, "statement") else {
                return err_resp(id, "Required string param: statement.");
            };
            match tikzarium_extensions::tikz_cst::parse_matrix_spec(statement, 0, 1) {
                Some(spec) => ok_resp(id, serde_json::to_value(spec).unwrap_or(Value::Null)),
                None => err_resp(id, "Statement is not a supported TikZ matrix."),
            }
        }
        "tikz.graph.inspect" => {
            let Ok(statement) = req_str(p, "statement") else {
                return err_resp(id, "Required string param: statement.");
            };
            match tikzarium_extensions::tikz_cst::parse_graph_spec(statement, 0) {
                Some(spec) => ok_resp(id, serde_json::to_value(spec).unwrap_or(Value::Null)),
                None => err_resp(id, "Statement is not a supported TikZ graph."),
            }
        }
        "tikz.pkg.scan" => {
            let Ok(source) = req_str(p, "source") else {
                return err_resp(id, "Required string param: source.");
            };
            let summary =
                tikzarium_extensions::tikz_cst::scan_scientific_package_constructs(source);
            ok_resp(id, serde_json::to_value(summary).unwrap_or(Value::Null))
        }
        other => err_resp(id, format!("Unknown control operation: '{other}'.")),
    }
}

pub fn run_control_loop_io<R: BufRead, W: Write>(mut reader: R, mut out: W) -> i32 {
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let mut oversized = false;
        loop {
            let chunk = match reader.fill_buf() {
                Ok(c) => c,
                Err(err) => {
                    eprintln!("control stdin error: {err}");
                    return 4;
                }
            };
            if chunk.is_empty() {
                break;
            }
            if let Some(nl_pos) = chunk.iter().position(|&b| b == b'\n') {
                if !oversized {
                    let take = nl_pos;
                    if buf.len().saturating_add(take) > MAX_CONTROL_LINE_BYTES {
                        oversized = true;
                        buf.clear();
                    } else {
                        buf.extend_from_slice(&chunk[..take]);
                    }
                }
                reader.consume(nl_pos + 1);
                break;
            }
            let len = chunk.len();
            if !oversized {
                if buf.len().saturating_add(len) > MAX_CONTROL_LINE_BYTES {
                    oversized = true;
                    buf.clear();
                } else {
                    buf.extend_from_slice(chunk);
                }
            }
            reader.consume(len);
        }
        if !oversized && buf.is_empty() {
            break;
        }
        if !oversized {
            while matches!(buf.last(), Some(b'\r')) {
                buf.pop();
            }
            if buf.iter().all(|b| b.is_ascii_whitespace()) {
                continue;
            }
        }
        let resp = if oversized {
            err_resp(None, "JSONL request exceeds 1 MiB limit.")
        } else {
            match std::str::from_utf8(&buf) {
                Ok(line) => dispatch_control_line(line),
                Err(_) => err_resp(None, "JSONL request must be valid UTF-8."),
            }
        };
        let encoded = match serde_json::to_string(&resp) {
            Ok(s) => s,
            Err(err) => json!({ "ok": false, "error": err.to_string() }).to_string(),
        };
        if writeln!(out, "{encoded}").is_err() || out.flush().is_err() {
            return 4;
        }
    }
    0
}

pub fn run_control_loop() -> i32 {
    let stdin = io::stdin();
    let stdout = io::stdout();
    run_control_loop_io(stdin.lock(), stdout.lock())
}
