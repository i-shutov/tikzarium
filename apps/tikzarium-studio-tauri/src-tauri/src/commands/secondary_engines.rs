//! Рендеринг вторичных научных профилей `ST-SCI`: Asymptote (`tz_render_asymptote`) и Typst / CeTZ (`tz_render_typst`).

use super::{
    AsymptoteRenderRequest, BuildDiagnosticDto, PdfUnderlayRenderResponse, RenderFailureMeta,
    StudioTauriState, TypstRenderRequest, rasterize_pdf_page_at_dpi, render_failure_response,
};
use crate::patch_engine::sha256_hex;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use std::{
    fs,
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::State;
use tikzarium_core::{
    ASYMPTOTE_LICENSE_SUMMARY, AsymptoteBuildError, AsymptoteBuildRequest, AsymptoteBuildService,
    AsymptoteDiagnostic, AsymptoteEnvironment, AsymptoteTexBackend, BpmnDiagnosticSeverity,
    BuildOptions, BuildRequest, BuildService, PLANTUML_LICENSE_SUMMARY, PlantUmlBuildError,
    PlantUmlBuildRequest, PlantUmlBuildService, PlantUmlEnvironment, Severity,
    TYPST_LICENSE_SUMMARY, TexEngineKind, TexEnvironment, TypstBuildError, TypstBuildRequest,
    TypstBuildService, TypstDiagnostic, TypstEnvironment, export_bpmn_to_standalone_tikz,
    find_poppler_executable, parse_and_validate_bpmn_xml, render_bpmn_to_svg,
};

pub(super) fn map_asymptote_diagnostics(
    items: &[AsymptoteDiagnostic],
    compiled_temp_wrapper: bool,
) -> Vec<BuildDiagnosticDto> {
    items
        .iter()
        .map(|d| {
            let file = d.file.as_ref().and_then(|p| {
                let is_temp_entry = compiled_temp_wrapper
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.eq_ignore_ascii_case("figure.asy"));
                if is_temp_entry {
                    None
                } else {
                    Some(p.display().to_string())
                }
            });
            BuildDiagnosticDto {
                file,
                line: d.line,
                severity: match d.severity {
                    Severity::Error => "error",
                    Severity::Warning => "warning",
                },
                message: match d.column {
                    Some(col) => format!("колонка {col}: {}", d.message),
                    None => d.message.clone(),
                },
            }
        })
        .collect()
}

#[tauri::command]
pub async fn tz_render_asymptote(
    req: AsymptoteRenderRequest,
    state: State<'_, StudioTauriState>,
) -> Result<PdfUnderlayRenderResponse, String> {
    let started = Instant::now();
    let dpi = req.dpi.unwrap_or(144).clamp(96, 240);
    let source_digest = sha256_hex(&req.source);
    let revision = req.revision;

    let tex_backend = match AsymptoteTexBackend::parse_explicit(
        req.tex_backend.as_deref().unwrap_or("xelatex"),
    ) {
        Ok(backend) => backend,
        Err(other) => {
            return Ok(render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest,
                    engine: "asymptote".to_owned(),
                    engine_label_ru: format!("Неподдерживаемый TeX-бэкенд Asymptote: {other}"),
                    page_width_pt: 0.0,
                    page_height_pt: 0.0,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                format!(
                    "Недопустимый TeX-бэкенд '{other}'. Допустимы только 'none', 'xelatex' и 'lualatex' (без скрытого отката)."
                ),
            ));
        }
    };

    let asy_service = {
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?;
        guard.active_asy_build.cancel();
        let fresh = Arc::new(AsymptoteBuildService::new());
        guard.active_asy_build = Arc::clone(&fresh);
        fresh
    };

    let source_clone = req.source.clone();
    let source_path_clone = req.source_path.clone();
    let digest_clone = source_digest.clone();

    let blocking_out = tauri::async_runtime::spawn_blocking(move || {
        let asy_env = AsymptoteEnvironment::discover();
        let Some(asy_bin) = asy_env.executable else {
            return render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest: digest_clone,
                    engine: "asymptote".to_owned(),
                    engine_label_ru: "Внешний Asymptote (asy) не найден".to_owned(),
                    page_width_pt: 0.0,
                    page_height_pt: 0.0,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                format!(
                    "Asymptote (asy) не установлен локально ({ASYMPTOTE_LICENSE_SUMMARY}). Тихая установка запрещена."
                ),
            );
        };

        let pdftoppm = find_poppler_executable("pdftoppm");
        let Ok(work_dir) = tempfile::tempdir() else {
            return render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest: digest_clone,
                    engine: "asymptote".to_owned(),
                    engine_label_ru: "Ошибка создания временного каталога Asymptote".to_owned(),
                    page_width_pt: 0.0,
                    page_height_pt: 0.0,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                "Не удалось выделить временную директорию ОС.".to_owned(),
            );
        };

        let saved_source = source_path_clone
            .as_deref()
            .map(Path::new)
            .filter(|path| {
                path.extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("asy"))
                    && path.is_file()
                    && fs::read(path)
                        .map(|disk| disk == source_clone.as_bytes())
                        .unwrap_or(false)
            })
            .map(Path::to_path_buf);

        let compiled_temp_wrapper = saved_source.is_none();
        let (compile_source, project_root, extra_search_dir) = match saved_source {
            Some(saved_path) => {
                let root = saved_path
                    .parent()
                    .filter(|p| !p.as_os_str().is_empty())
                    .unwrap_or_else(|| Path::new("."))
                    .to_path_buf();
                (saved_path, Some(root), None)
            }
            None => {
                let asy_path = work_dir.path().join("figure.asy");
                if let Err(err) = fs::write(&asy_path, source_clone.as_bytes()) {
                    return render_failure_response(
                        RenderFailureMeta {
                            revision,
                            source_digest: digest_clone,
                            engine: "asymptote".to_owned(),
                            engine_label_ru: "Ошибка записи figure.asy".to_owned(),
                            page_width_pt: 0.0,
                            page_height_pt: 0.0,
                            render_ms: started.elapsed().as_millis() as u64,
                        },
                        Vec::new(),
                        err.to_string(),
                    );
                }
                let extra_dir = source_path_clone
                    .as_deref()
                    .map(Path::new)
                    .filter(|path| {
                        path.extension()
                            .and_then(|ext| ext.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("asy"))
                    })
                    .and_then(|path| path.parent())
                    .filter(|dir| !dir.as_os_str().is_empty() && dir.is_dir())
                    .map(Path::to_path_buf);
                (asy_path, None, extra_dir)
            }
        };

        let build_req = AsymptoteBuildRequest {
            source: compile_source,
            executable: asy_bin,
            tex_backend,
            project_root,
            extra_search_dir,
            timeout: Duration::from_secs(30),
            rasterize_first_page: false,
            pdf_renderer: pdftoppm.clone(),
        };

        match asy_service.run(&build_req) {
            Ok(artifact) => {
                let pdf_path = work_dir.path().join("figure.pdf");
                let (png_data_url, raster_err) = match fs::write(&pdf_path, &artifact.pdf) {
                    Ok(()) => match rasterize_pdf_page_at_dpi(pdftoppm.as_deref(), &pdf_path, 1, dpi) {
                        Ok(bytes) => (Some(format!("data:image/png;base64,{}", BASE64.encode(bytes))), None),
                        Err(err) => (None, Some(err)),
                    },
                    Err(err) => (None, Some(format!("Ошибка записи временного figure.pdf: {err}"))),
                };
                let diagnostics =
                    map_asymptote_diagnostics(&artifact.diagnostics, compiled_temp_wrapper);
                let ver = asy_env.version.unwrap_or_else(|| "Asymptote".to_owned());

                let (page_width_pt, page_height_pt) = artifact.page_size_pt.unwrap_or((0.0, 0.0));
                PdfUnderlayRenderResponse {
                    ok: png_data_url.is_some(),
                    revision,
                    source_digest: digest_clone,
                    engine: "asymptote".to_owned(),
                    engine_label_ru: format!(
                        "Внешний {ver} (-tex {})",
                        tex_backend.as_str()
                    ),
                    png_data_url,
                    pdf_base64: Some(BASE64.encode(&artifact.pdf)),
                    page_width_pt,
                    page_height_pt,
                    render_ms: artifact.elapsed.as_millis() as u64,
                    objects_rendered: 1,
                    hitboxes: Vec::new(),
                    underlay_bounds_cm: None,
                    telemetry_nodes: Vec::new(),
                    telemetry_axes: Vec::new(),
                    diagnostics,
                    dependencies_count: 0,
                    dependency_hashes_verified: false,
                    recorded_project_inputs: None,
                    build_receipt: None,
                    error_ru: raster_err,
                }
            }
            Err(err) => {
                let diagnostics =
                    map_asymptote_diagnostics(err.diagnostics(), compiled_temp_wrapper);
                let detail = match &err {
                    AsymptoteBuildError::Cancelled => "Сборка Asymptote отменена пользователем.".to_owned(),
                    _ => diagnostics
                        .iter()
                        .find(|d| d.severity == "error")
                        .map(|d| match d.line {
                            Some(ln) => format!("Строка {ln}: {}", d.message),
                            None => d.message.clone(),
                        })
                        .unwrap_or_else(|| err.to_string()),
                };
                render_failure_response(
                    RenderFailureMeta {
                        revision,
                        source_digest: digest_clone,
                        engine: "asymptote".to_owned(),
                        engine_label_ru: format!("Ошибка компиляции Asymptote (-tex {})", tex_backend.as_str()),
                        page_width_pt: 0.0,
                        page_height_pt: 0.0,
                        render_ms: started.elapsed().as_millis() as u64,
                    },
                    diagnostics,
                    detail,
                )
            }
        }
    })
    .await
    .map_err(|e| format!("spawn_blocking error: {e}"))?;

    Ok(blocking_out)
}

pub(super) fn map_typst_diagnostics(items: &[TypstDiagnostic]) -> Vec<BuildDiagnosticDto> {
    items
        .iter()
        .map(|d| BuildDiagnosticDto {
            file: d.file.as_ref().map(|p| p.display().to_string()),
            line: d.line,
            severity: match d.severity {
                Severity::Error => "error",
                Severity::Warning => "warning",
            },
            message: match d.column {
                Some(col) => format!("колонка {col}: {}", d.message),
                None => d.message.clone(),
            },
        })
        .collect()
}

#[tauri::command]
pub async fn tz_render_typst(
    req: TypstRenderRequest,
    state: State<'_, StudioTauriState>,
) -> Result<PdfUnderlayRenderResponse, String> {
    let started = Instant::now();
    let dpi = req.dpi.unwrap_or(144).clamp(96, 240);
    let source_digest = sha256_hex(&req.source);
    let revision = req.revision;

    let typst_service = {
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?;
        guard.active_typst_build.cancel();
        let fresh = Arc::new(TypstBuildService::new());
        guard.active_typst_build = Arc::clone(&fresh);
        fresh
    };

    let source_clone = req.source.clone();
    let source_path_clone = req.source_path.clone();
    let digest_clone = source_digest.clone();

    let blocking_out = tauri::async_runtime::spawn_blocking(move || {
        let typst_env = TypstEnvironment::discover();
        let Some(typst_bin) = typst_env.executable else {
            return render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest: digest_clone,
                    engine: "typst".to_owned(),
                    engine_label_ru: "Внешний Typst (typst) не найден".to_owned(),
                    page_width_pt: 0.0,
                    page_height_pt: 0.0,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                format!(
                    "Typst CLI не установлен локально ({TYPST_LICENSE_SUMMARY}). Тихая автоустановка запрещена."
                ),
            );
        };

        let pdftoppm = find_poppler_executable("pdftoppm");
        let Ok(work_dir) = tempfile::tempdir() else {
            return render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest: digest_clone,
                    engine: "typst".to_owned(),
                    engine_label_ru: "Ошибка создания временного каталога Typst".to_owned(),
                    page_width_pt: 0.0,
                    page_height_pt: 0.0,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                "Не удалось выделить временную директорию ОС.".to_owned(),
            );
        };

        let saved_source = source_path_clone
            .as_deref()
            .map(Path::new)
            .filter(|path| {
                path.extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("typ"))
                    && path.is_file()
                    && fs::metadata(path)
                        .map(|meta| meta.len() == source_clone.len() as u64)
                        .unwrap_or(false)
                    && fs::read(path)
                        .map(|disk| disk == source_clone.as_bytes())
                        .unwrap_or(false)
            })
            .map(Path::to_path_buf);

        let build_req = match saved_source {
            Some(saved_path) => {
                let root = saved_path
                    .parent()
                    .filter(|p| !p.as_os_str().is_empty())
                    .unwrap_or_else(|| Path::new("."))
                    .to_path_buf();
                TypstBuildRequest {
                    source: saved_path,
                    stdin_source: None,
                    executable: typst_bin,
                    project_root: Some(root),
                    package_path: None,
                    timeout: Duration::from_secs(30),
                }
            }
            None => {
                let root = source_path_clone
                    .as_deref()
                    .map(Path::new)
                    .filter(|path| {
                        path.extension()
                            .and_then(|ext| ext.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("typ"))
                    })
                    .and_then(|path| path.parent())
                    .filter(|dir| !dir.as_os_str().is_empty() && dir.is_dir())
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| work_dir.path().to_path_buf());
                TypstBuildRequest {
                    source: root.join("figure.typ"),
                    stdin_source: Some(source_clone.into_bytes()),
                    executable: typst_bin,
                    project_root: Some(root),
                    package_path: None,
                    timeout: Duration::from_secs(30),
                }
            }
        };

        match typst_service.run(&build_req) {
            Ok(artifact) => {
                let pdf_path = work_dir.path().join("figure.pdf");
                let (png_data_url, raster_err) = match fs::write(&pdf_path, &artifact.pdf) {
                    Ok(()) => match rasterize_pdf_page_at_dpi(pdftoppm.as_deref(), &pdf_path, 1, dpi) {
                        Ok(bytes) => (Some(format!("data:image/png;base64,{}", BASE64.encode(bytes))), None),
                        Err(err) => (None, Some(err)),
                    },
                    Err(err) => (None, Some(format!("Ошибка записи временного figure.pdf: {err}"))),
                };
                let diagnostics = map_typst_diagnostics(&artifact.diagnostics);
                let ver = typst_env.version.unwrap_or_else(|| "Typst".to_owned());
                let (page_width_pt, page_height_pt) = artifact.page_size_pt.unwrap_or((0.0, 0.0));
                PdfUnderlayRenderResponse {
                    ok: png_data_url.is_some(),
                    revision,
                    source_digest: digest_clone,
                    engine: "typst".to_owned(),
                    engine_label_ru: format!("Внешний {ver}"),
                    png_data_url,
                    pdf_base64: Some(BASE64.encode(&artifact.pdf)),
                    page_width_pt,
                    page_height_pt,
                    render_ms: artifact.elapsed.as_millis() as u64,
                    objects_rendered: 1,
                    hitboxes: Vec::new(),
                    underlay_bounds_cm: None,
                    telemetry_nodes: Vec::new(),
                    telemetry_axes: Vec::new(),
                    diagnostics,
                    dependencies_count: 0,
                    dependency_hashes_verified: false,
                    recorded_project_inputs: None,
                    build_receipt: None,
                    error_ru: raster_err,
                }
            }
            Err(err) => {
                let diagnostics = map_typst_diagnostics(err.diagnostics());
                let detail = match &err {
                    TypstBuildError::Cancelled => "Сборка Typst отменена пользователем.".to_owned(),
                    _ => diagnostics
                        .iter()
                        .find(|d| d.severity == "error")
                        .map(|d| match d.line {
                            Some(ln) => format!("Строка {ln}: {}", d.message),
                            None => d.message.clone(),
                        })
                        .unwrap_or_else(|| err.to_string()),
                };
                render_failure_response(
                    RenderFailureMeta {
                        revision,
                        source_digest: digest_clone,
                        engine: "typst".to_owned(),
                        engine_label_ru: "Ошибка компиляции Typst / CeTZ".to_owned(),
                        page_width_pt: 0.0,
                        page_height_pt: 0.0,
                        render_ms: started.elapsed().as_millis() as u64,
                    },
                    diagnostics,
                    detail,
                )
            }
        }
    })
    .await
    .map_err(|e| format!("spawn_blocking error: {e}"))?;

    Ok(blocking_out)
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlantUmlRenderRequest {
    pub source: String,
    pub revision: u64,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlantUmlRenderResponse {
    pub ok: bool,
    pub revision: u64,
    pub source_digest: String,
    pub svg_data_url: Option<String>,
    pub svg_markup: Option<String>,
    pub engine_label_ru: String,
    pub render_ms: u64,
    pub diagnostics: Vec<BuildDiagnosticDto>,
    pub error_ru: Option<String>,
}

#[tauri::command]
pub async fn tz_render_plantuml(
    req: PlantUmlRenderRequest,
    state: State<'_, StudioTauriState>,
) -> Result<PlantUmlRenderResponse, String> {
    let started = Instant::now();
    let source_digest = sha256_hex(&req.source);
    let revision = req.revision;
    if req.source.len() > tikzarium_core::MAX_PLANTUML_SOURCE_BYTES {
        return Ok(PlantUmlRenderResponse {
            ok: false,
            revision,
            source_digest,
            svg_data_url: None,
            svg_markup: None,
            engine_label_ru: "PlantUML (SANDBOX)".to_owned(),
            render_ms: started.elapsed().as_millis() as u64,
            diagnostics: Vec::new(),
            error_ru: Some(format!(
                "Размер исходника PlantUML превышает лимит {} байт.",
                tikzarium_core::MAX_PLANTUML_SOURCE_BYTES
            )),
        });
    }
    let svc = {
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?;
        guard.active_plantuml_build.cancel();
        let fresh = Arc::new(PlantUmlBuildService::new());
        guard.active_plantuml_build = Arc::clone(&fresh);
        fresh
    };
    let source_clone = req.source.clone();
    let digest_clone = source_digest.clone();

    let out = tauri::async_runtime::spawn_blocking(move || {
        let env = PlantUmlEnvironment::discover();
        let Some(invocation) = env.invocation else {
            return PlantUmlRenderResponse {
                ok: false,
                revision,
                source_digest: digest_clone,
                svg_data_url: None,
                svg_markup: None,
                engine_label_ru: "PlantUML не установлен".to_owned(),
                render_ms: started.elapsed().as_millis() as u64,
                diagnostics: Vec::new(),
                error_ru: Some(format!("{} ({PLANTUML_LICENSE_SUMMARY})", env.source_note)),
            };
        };
        let build_req = PlantUmlBuildRequest {
            source: source_clone,
            invocation,
            timeout: Duration::from_secs(30),
        };
        match svc.run(&build_req) {
            Ok(artifact) => {
                let svg_markup = String::from_utf8_lossy(&artifact.svg).into_owned();
                let svg_data_url =
                    format!("data:image/svg+xml;base64,{}", BASE64.encode(&artifact.svg));
                let diagnostics = artifact
                    .diagnostics
                    .iter()
                    .map(|d| BuildDiagnosticDto {
                        file: None,
                        line: d.line,
                        severity: match d.severity {
                            Severity::Error => "error",
                            Severity::Warning => "warning",
                        },
                        message: d.message.clone(),
                    })
                    .collect();
                PlantUmlRenderResponse {
                    ok: true,
                    revision,
                    source_digest: digest_clone,
                    svg_data_url: Some(svg_data_url),
                    svg_markup: Some(svg_markup),
                    engine_label_ru: env
                        .version
                        .unwrap_or_else(|| "PlantUML (SANDBOX)".to_owned()),
                    render_ms: artifact.elapsed.as_millis() as u64,
                    diagnostics,
                    error_ru: None,
                }
            }
            Err(err) => {
                let diagnostics = err
                    .diagnostics()
                    .iter()
                    .map(|d| BuildDiagnosticDto {
                        file: None,
                        line: d.line,
                        severity: match d.severity {
                            Severity::Error => "error",
                            Severity::Warning => "warning",
                        },
                        message: d.message.clone(),
                    })
                    .collect();
                let error_ru = match &err {
                    PlantUmlBuildError::Cancelled => {
                        "Сборка PlantUML отменена пользователем.".to_owned()
                    }
                    _ => err.to_string(),
                };
                PlantUmlRenderResponse {
                    ok: false,
                    revision,
                    source_digest: digest_clone,
                    svg_data_url: None,
                    svg_markup: None,
                    engine_label_ru: "Ошибка PlantUML".to_owned(),
                    render_ms: started.elapsed().as_millis() as u64,
                    diagnostics,
                    error_ru: Some(error_ru),
                }
            }
        }
    })
    .await
    .map_err(|e| format!("spawn_blocking error: {e}"))?;

    Ok(out)
}

#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BpmnValidateExportRequest {
    pub xml: String,
    pub revision: u64,
    #[serde(default)]
    pub compile_pdf: bool,
    #[serde(default)]
    pub dpi: Option<u32>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BpmnDiagnosticDto {
    pub code: String,
    pub severity: &'static str,
    pub element_id: Option<String>,
    pub line: usize,
    pub message_ru: String,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BpmnValidateExportResponse {
    pub ok: bool,
    pub revision: u64,
    pub source_digest: String,
    pub node_count: usize,
    pub flow_count: usize,
    pub participant_count: usize,
    pub extension_elements_count: usize,
    pub diagnostics: Vec<BpmnDiagnosticDto>,
    pub svg_markup: Option<String>,
    pub tikz_source: Option<String>,
    pub pdf_base64: Option<String>,
    pub png_data_url: Option<String>,
    pub render_ms: u64,
    pub error_ru: Option<String>,
}

#[tauri::command]
pub async fn tz_validate_and_export_bpmn(
    req: BpmnValidateExportRequest,
    state: State<'_, StudioTauriState>,
) -> Result<BpmnValidateExportResponse, String> {
    let started = Instant::now();
    let source_digest = sha256_hex(&req.xml);
    let revision = req.revision;
    let dpi = req.dpi.unwrap_or(144).clamp(96, 240);
    let compile_pdf = req.compile_pdf;

    let build_service = if compile_pdf {
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?;
        guard.active_bpmn_build.cancel();
        let fresh = Arc::new(BuildService::new());
        guard.active_bpmn_build = Arc::clone(&fresh);
        Some(fresh)
    } else {
        None
    };

    let xml_clone = req.xml.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        let model = parse_and_validate_bpmn_xml(&xml_clone);
        let has_errors = model
            .diagnostics
            .iter()
            .any(|d| d.severity == BpmnDiagnosticSeverity::Error);
        let diagnostics: Vec<BpmnDiagnosticDto> = model
            .diagnostics
            .iter()
            .map(|d| BpmnDiagnosticDto {
                code: d.code.to_owned(),
                severity: match d.severity {
                    BpmnDiagnosticSeverity::Error => "error",
                    BpmnDiagnosticSeverity::Warning => "warning",
                },
                element_id: d.element_id.clone(),
                line: d.line,
                message_ru: d.message_ru.clone(),
            })
            .collect();

        if has_errors {
            return BpmnValidateExportResponse {
                ok: false,
                revision,
                source_digest,
                node_count: model.nodes.len(),
                flow_count: model.flows.len(),
                participant_count: model.participants.len(),
                extension_elements_count: model.extension_elements_count,
                diagnostics,
                svg_markup: None,
                tikz_source: None,
                pdf_base64: None,
                png_data_url: None,
                render_ms: started.elapsed().as_millis() as u64,
                error_ru: Some("BPMN 2.0 XML содержит ошибки валидации.".to_owned()),
            };
        }

        let svg_markup = match render_bpmn_to_svg(&model) {
            Ok(s) => Some(s),
            Err(err) => {
                return BpmnValidateExportResponse {
                    ok: false,
                    revision,
                    source_digest,
                    node_count: model.nodes.len(),
                    flow_count: model.flows.len(),
                    participant_count: model.participants.len(),
                    extension_elements_count: model.extension_elements_count,
                    diagnostics,
                    svg_markup: None,
                    tikz_source: None,
                    pdf_base64: None,
                    png_data_url: None,
                    render_ms: started.elapsed().as_millis() as u64,
                    error_ru: Some(format!("Аудит SVG отклонил результат BPMN: {err}")),
                };
            }
        };

        let tikz_source = export_bpmn_to_standalone_tikz(&model);
        let mut pdf_base64 = None;
        let mut png_data_url = None;
        let mut pdf_err = None;

        if let Some(service) = build_service {
            let tex_env = TexEnvironment::discover();
            let Some(xelatex_bin) = tex_env.xelatex.clone() else {
                pdf_err = Some("Внешний XeLaTeX не найден для сборки PDF BPMN.".to_owned());
                return BpmnValidateExportResponse {
                    ok: false,
                    revision,
                    source_digest,
                    node_count: model.nodes.len(),
                    flow_count: model.flows.len(),
                    participant_count: model.participants.len(),
                    extension_elements_count: model.extension_elements_count,
                    diagnostics,
                    svg_markup,
                    tikz_source: Some(tikz_source),
                    pdf_base64: None,
                    png_data_url: None,
                    render_ms: started.elapsed().as_millis() as u64,
                    error_ru: pdf_err,
                };
            };
            match tempfile::tempdir() {
                Err(e) => {
                    pdf_err = Some(format!(
                        "Не удалось создать временный каталог для экспорта BPMN: {e}"
                    ));
                }
                Ok(work) => {
                    let src_path = work.path().join("bpmn_export.tex");
                    if let Err(e) = fs::write(&src_path, tikz_source.as_bytes()) {
                        pdf_err = Some(format!("Не удалось записать bpmn_export.tex: {e}"));
                    } else {
                        let req = BuildRequest {
                            source: src_path,
                            xelatex: xelatex_bin,
                            pdf_renderer: tex_env.pdf_renderer.clone(),
                            options: BuildOptions {
                                timeout: Duration::from_secs(30),
                                rasterize_first_page: false,
                                log_path: None,
                                project_root: Some(work.path().to_path_buf()),
                                engine: TexEngineKind::XeLaTeX,
                                extra_texinputs_dir: None,
                            },
                        };
                        match service.run(&req) {
                            Ok(art) => {
                                let pdf_path = work.path().join("bpmn_export.pdf");
                                if let Err(e) = fs::write(&pdf_path, &art.pdf) {
                                    pdf_err =
                                        Some(format!("Не удалось записать bpmn_export.pdf: {e}"));
                                } else {
                                    pdf_base64 = Some(BASE64.encode(&art.pdf));
                                    if let Ok(png_bytes) = rasterize_pdf_page_at_dpi(
                                        tex_env.pdf_renderer.as_deref(),
                                        &pdf_path,
                                        1,
                                        dpi,
                                    ) {
                                        png_data_url = Some(format!(
                                            "data:image/png;base64,{}",
                                            BASE64.encode(&png_bytes)
                                        ));
                                    }
                                }
                            }
                            Err(e) => {
                                pdf_err = Some(format!("Ошибка XeLaTeX при экспорте BPMN: {e}"));
                            }
                        }
                    }
                }
            }
        }

        BpmnValidateExportResponse {
            ok: pdf_err.is_none(),
            revision,
            source_digest,
            node_count: model.nodes.len(),
            flow_count: model.flows.len(),
            participant_count: model.participants.len(),
            extension_elements_count: model.extension_elements_count,
            diagnostics,
            svg_markup,
            tikz_source: Some(tikz_source),
            pdf_base64,
            png_data_url,
            render_ms: started.elapsed().as_millis() as u64,
            error_ru: pdf_err,
        }
    })
    .await
    .map_err(|e| format!("spawn_blocking error: {e}"))?;

    Ok(out)
}
