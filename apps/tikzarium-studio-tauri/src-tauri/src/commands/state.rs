//! Состояние Tauri-сессий, общие DTO, runtime info, растеризация превью и таргетная отмена сборок.

use super::pdf_build_receipt::{PdfBuildReceipt, PdfBuildReceipts};
use crate::session_store::DocumentSessionStore;
use notify::RecommendedWatcher;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::Path,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::State;
use tikzarium_core::{
    AsymptoteBuildService, AsymptoteEnvironment, BuildService, PlantUmlBuildService,
    PlantUmlEnvironment, TexEngineKind, TexEnvironment, TypstBuildService, TypstEnvironment,
    discover_local_cetz_package, discover_pdftocairo, discover_tex_engine,
    external_document_privilege_notice, require_safe_external_document_child,
};

pub struct StudioSessionInner {
    pub sessions: DocumentSessionStore,
    pub active_build: Arc<BuildService>,
    pub active_asy_build: Arc<AsymptoteBuildService>,
    pub active_typst_build: Arc<TypstBuildService>,
    pub active_plantuml_build: Arc<PlantUmlBuildService>,
    pub active_bpmn_build: Arc<BuildService>,
    pub(super) pdf_build_receipts: PdfBuildReceipts,
    pub fs_watchers: HashMap<String, RecommendedWatcher>,
}

impl Default for StudioSessionInner {
    fn default() -> Self {
        Self {
            sessions: DocumentSessionStore::default(),
            active_build: Arc::new(BuildService::new()),
            active_asy_build: Arc::new(AsymptoteBuildService::new()),
            active_typst_build: Arc::new(TypstBuildService::new()),
            active_plantuml_build: Arc::new(PlantUmlBuildService::new()),
            active_bpmn_build: Arc::new(BuildService::new()),
            pdf_build_receipts: PdfBuildReceipts::default(),
            fs_watchers: HashMap::new(),
        }
    }
}

pub struct StudioTauriState {
    pub inner: Mutex<StudioSessionInner>,
}

impl Default for StudioTauriState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(StudioSessionInner::default()),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfUnderlayRenderRequest {
    pub source: String,
    pub revision: u64,
    pub min_x_cm: f64,
    pub max_x_cm: f64,
    pub min_y_cm: f64,
    pub max_y_cm: f64,
    pub dpi: Option<u32>,
    #[serde(default)]
    pub engine: Option<String>,
    #[serde(default)]
    pub source_path: Option<String>,
    #[serde(default)]
    pub source_dir: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildDiagnosticDto {
    pub file: Option<String>,
    pub line: Option<usize>,
    pub severity: &'static str,
    pub message: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfUnderlayHitboxDto {
    pub object_id: String,
    pub line_number: usize,
    pub package_owner: String,
    pub label_ru: String,
    pub min_x_cm: f64,
    pub min_y_cm: f64,
    pub max_x_cm: f64,
    pub max_y_cm: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PgfAnchorCmDto {
    pub name: String,
    pub x_cm: f64,
    pub y_cm: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PgfNodeTelemetryDto {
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
    pub anchors: Vec<PgfAnchorCmDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PgfAxisTelemetryDto {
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

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfUnderlayRenderResponse {
    pub ok: bool,
    pub revision: u64,
    pub source_digest: String,
    pub engine: String,
    pub engine_label_ru: String,
    pub png_data_url: Option<String>,
    pub pdf_base64: Option<String>,
    pub page_width_pt: f64,
    pub page_height_pt: f64,
    #[serde(default)]
    pub underlay_bounds_cm: Option<[f64; 4]>,
    pub render_ms: u64,
    pub objects_rendered: usize,
    pub hitboxes: Vec<PdfUnderlayHitboxDto>,
    #[serde(default)]
    pub telemetry_nodes: Vec<PgfNodeTelemetryDto>,
    #[serde(default)]
    pub telemetry_axes: Vec<PgfAxisTelemetryDto>,
    pub diagnostics: Vec<BuildDiagnosticDto>,
    pub dependencies_count: usize,
    pub dependency_hashes_verified: bool,
    /// Project-relative author inputs confirmed by a complete, verified recorder.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recorded_project_inputs: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) build_receipt: Option<PdfBuildReceipt>,
    pub error_ru: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TauriRuntimeInfoDto {
    pub runtime: &'static str,
    pub tauri_version: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
    pub xelatex_present: bool,
    pub xelatex_version: Option<String>,
    pub lualatex_present: bool,
    pub lualatex_version: Option<String>,
    pub pdftoppm_present: bool,
    pub pdftocairo_present: bool,
    pub kpsewhich_present: bool,
    pub asymptote_present: bool,
    pub asymptote_version: Option<String>,
    pub typst_present: bool,
    pub typst_version: Option<String>,
    pub typst_cetz_present: bool,
    pub typst_cetz_version: Option<String>,
    pub plantuml_present: bool,
    pub plantuml_version: Option<String>,
    pub devtools_enabled: bool,
    pub privilege_notice_ru: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypstRenderRequest {
    pub source: String,
    pub revision: u64,
    #[serde(default)]
    pub dpi: Option<u32>,
    #[serde(default)]
    pub source_path: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsymptoteRenderRequest {
    pub source: String,
    pub revision: u64,
    #[serde(default)]
    pub dpi: Option<u32>,
    #[serde(default)]
    pub tex_backend: Option<String>,
    #[serde(default)]
    pub source_path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPdfResultDto {
    pub ok: bool,
    pub path: String,
    pub bytes: usize,
    pub pdf_sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPublicationGraphicResultDto {
    pub ok: bool,
    pub path: String,
    pub bytes: usize,
    pub artifact_sha256: String,
    pub format: String,
    pub dpi: Option<u32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinaryProbeDto {
    pub id: String,
    pub label: String,
    pub binary: String,
    pub role: String,
    pub required_for_release: bool,
    pub status: &'static str,
    pub path: Option<String>,
    pub version: Option<String>,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TexPackageAuditDto {
    pub file: String,
    pub domain: &'static str,
    pub package: &'static str,
    pub status: &'static str,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedDocumentDto {
    pub doc_id: String,
    pub path: String,
    pub filename: String,
    pub source: String,
    pub source_sha256: String,
    pub class_declared: bool,
    pub line_ending: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDocumentDto {
    pub ok: bool,
    pub doc_id: String,
    pub path: String,
    pub dirty: bool,
    pub sha256: String,
    pub sha256_short: String,
    pub copied_resources: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalFileChangePayload {
    pub doc_id: String,
    pub filename: String,
    pub path: String,
    pub disk_source: String,
    pub external_editor: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualPageRasterDto {
    pub ok: bool,
    pub filename: String,
    pub page: u32,
    pub resolved_pdf_path: Option<String>,
    pub png_data_url: Option<String>,
    pub error_ru: Option<String>,
}

pub(super) fn apply_no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW prevents flashing Windows Terminal/conhost over Tauri GUI.
        command.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    {
        let _ = command;
    }
}

pub(super) fn rasterize_pdf_page_at_dpi(
    pdftoppm: Option<&Path>,
    pdf_path: &Path,
    page: u32,
    dpi: u32,
) -> Result<Vec<u8>, String> {
    rasterize_pdf_page_at_dpi_until_cancelled(pdftoppm, pdf_path, page, dpi, || false)
}

pub(super) const TEX_BUILD_CANCELLED_RU: &str = "Сборка отменена пользователем.";

pub(super) fn rasterize_pdf_page_at_dpi_until_cancelled(
    pdftoppm: Option<&Path>,
    pdf_path: &Path,
    page: u32,
    dpi: u32,
    is_cancelled: impl Fn() -> bool,
) -> Result<Vec<u8>, String> {
    if is_cancelled() {
        return Err(TEX_BUILD_CANCELLED_RU.to_owned());
    }
    let clamped_dpi = dpi.clamp(96, 300);
    let temp = tempfile::tempdir().map_err(|e| format!("tempdir: {e}"))?;

    let Some(ppm_bin) = pdftoppm.filter(|p| p.is_file()) else {
        return Err(
            "Не найден локальный растеризатор PDF (требуется pdftoppm из Poppler).".to_owned(),
        );
    };

    require_safe_external_document_child()
        .map_err(|e| format!("Небезопасный контекст процесса для pdftoppm: {e}"))?;

    let out_prefix = temp.path().join("underlay");
    let mut command = Command::new(ppm_bin);
    apply_no_window(&mut command);
    let mut child = command
        .arg("-f")
        .arg(page.to_string())
        .arg("-l")
        .arg(page.to_string())
        .arg("-singlefile")
        .arg("-r")
        .arg(clamped_dpi.to_string())
        .arg("-png")
        .arg(pdf_path)
        .arg(&out_prefix)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("pdftoppm spawn: {e}"))?;

    let timeout = std::time::Duration::from_secs(20);
    let started = std::time::Instant::now();
    let status = loop {
        if is_cancelled() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(TEX_BUILD_CANCELLED_RU.to_owned());
        }
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Превышено время ожидания pdftoppm (20 с).".to_owned());
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("pdftoppm wait: {e}"));
            }
        }
    };

    if !status.success() {
        return Err(format!(
            "pdftoppm завершился с ошибкой ({status}) при растеризации PDF."
        ));
    }
    let png_path = out_prefix.with_extension("png");
    fs::read(&png_path).map_err(|e| format!("read png: {e}"))
}

pub(super) fn resolve_devtools_enabled_from<I, S>(args: I, env_val: Option<&str>) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let cli_flag = args.into_iter().any(|arg| arg.as_ref() == "--devtools");
    let env_flag = matches!(env_val, Some("1" | "true" | "TRUE"));
    cli_flag || env_flag
}

pub(super) fn format_utc_iso8601_from_secs(unix_secs: u64) -> String {
    let secs_of_day = unix_secs % 86_400;
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    // Howard Hinnant's civil-from-days algorithm (UTC, 1970-01-01 = day 0).
    let z = (unix_secs / 86_400) as i64 + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(month <= 2);

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

pub(super) fn format_utc_iso8601_now() -> String {
    let unix_secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format_utc_iso8601_from_secs(unix_secs)
}

#[tauri::command]
pub fn tz_runtime_info() -> TauriRuntimeInfoDto {
    let env = TexEnvironment::discover();
    let (lualatex, lualatex_version) = discover_tex_engine(TexEngineKind::LuaLaTeX);
    let asy = AsymptoteEnvironment::discover();
    let typst = TypstEnvironment::discover();
    let cetz = discover_local_cetz_package();
    let plantuml = PlantUmlEnvironment::discover();
    let pdftocairo = discover_pdftocairo(env.pdf_renderer.as_deref());
    let env_devtools = std::env::var("TIKZARIUM_DEVTOOLS").ok();
    let devtools_enabled = resolve_devtools_enabled_from(std::env::args(), env_devtools.as_deref());
    let privilege_notice_ru = match external_document_privilege_notice() {
        Ok(notice) => notice.map(str::to_owned),
        Err(err) => Some(format!(
            "⚠ Не удалось подтвердить безопасный контекст процесса Windows: {err}"
        )),
    };
    TauriRuntimeInfoDto {
        runtime: "tauri-v2-rust-native",
        tauri_version: "2.5",
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        xelatex_present: env.xelatex.is_some(),
        xelatex_version: env.xelatex_version,
        lualatex_present: lualatex.is_some(),
        lualatex_version,
        pdftoppm_present: env.pdf_renderer.is_some(),
        pdftocairo_present: pdftocairo.is_some(),
        kpsewhich_present: env.kpsewhich.is_some(),
        asymptote_present: asy.executable.is_some() && asy.version.is_some(),
        asymptote_version: asy.version,
        typst_present: typst.executable.is_some() && typst.version.is_some(),
        typst_version: typst.version,
        typst_cetz_present: cetz.is_some(),
        typst_cetz_version: cetz.map(|c| c.version),
        plantuml_present: plantuml.invocation.is_some() && plantuml.version.is_some(),
        plantuml_version: plantuml.version,
        devtools_enabled,
        privilege_notice_ru,
    }
}

#[tauri::command]
pub fn tz_set_window_title(window: tauri::Window, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|e| e.to_string())
}

pub(super) fn cancel_builds_by_target(
    active_tex: &BuildService,
    active_asy: &AsymptoteBuildService,
    active_typst: &TypstBuildService,
    active_plantuml: &PlantUmlBuildService,
    active_bpmn: &BuildService,
    target: Option<&str>,
) -> Result<(), String> {
    match target {
        None | Some("") | Some("all") => {
            active_tex.cancel();
            active_asy.cancel();
            active_typst.cancel();
            active_plantuml.cancel();
            active_bpmn.cancel();
            Ok(())
        }
        Some("tex") => {
            active_tex.cancel();
            Ok(())
        }
        Some("asymptote") => {
            active_asy.cancel();
            Ok(())
        }
        Some("typst") => {
            active_typst.cancel();
            Ok(())
        }
        Some("plantuml") => {
            active_plantuml.cancel();
            Ok(())
        }
        Some("bpmn") => {
            active_bpmn.cancel();
            Ok(())
        }
        Some(other) => Err(format!("Неизвестная цель отмены сборки: '{other}'")),
    }
}

#[tauri::command]
pub fn tz_cancel_active_build(
    target: Option<String>,
    state: State<'_, StudioTauriState>,
) -> Result<bool, String> {
    let guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;
    cancel_builds_by_target(
        &guard.active_build,
        &guard.active_asy_build,
        &guard.active_typst_build,
        &guard.active_plantuml_build,
        &guard.active_bpmn_build,
        target.as_deref(),
    )?;
    Ok(true)
}
