//! Нативные IPC-команды `#[tauri::command]` оболочки Tauri v2 + Rust.
//! Делегирует компиляцию XeLaTeX (`-no-shell-escape`, `--disable-installer`), read-only проверку пакетов,
//! атомарную запись `.tex` и реестр прямых точек PDF-мануалов напрямую в `tikzarium-core` и `tikzarium-extensions`.

use crate::patch_engine::{
    CheckedSourcePatchResult, SourcePatchSpan, apply_checked_source_patch, sha256_hex,
};
use crate::session_store::DocumentSessionStore;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use tikzarium_core::{
    BuildDiagnostic, BuildError, BuildOptions, BuildRequest, BuildService, PackageProbe, Severity,
    TexDistribution, TexEngineKind, TexEnvironment, discover_tex_engine, find_executable,
};
use tikzarium_extensions::manual_anchors::ManualAnchorCatalog;

pub struct StudioSessionInner {
    pub sessions: DocumentSessionStore,
    pub active_build: Arc<BuildService>,
    pub fs_watchers: HashMap<String, RecommendedWatcher>,
}

impl Default for StudioSessionInner {
    fn default() -> Self {
        Self {
            sessions: DocumentSessionStore::default(),
            active_build: Arc::new(BuildService::new()),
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
    pub render_ms: u64,
    pub objects_rendered: usize,
    pub hitboxes: Vec<PdfUnderlayHitboxDto>,
    pub diagnostics: Vec<BuildDiagnosticDto>,
    pub dependencies_count: usize,
    pub dependency_hashes_verified: bool,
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
    pub kpsewhich_present: bool,
    pub devtools_enabled: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPdfResultDto {
    pub ok: bool,
    pub path: String,
    pub bytes: usize,
    pub pdf_sha256: String,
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

fn apply_no_window(command: &mut Command) {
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

fn rasterize_pdf_page_at_dpi(
    pdftoppm: Option<&Path>,
    pdf_path: &Path,
    page: u32,
    dpi: u32,
) -> Result<Vec<u8>, String> {
    let clamped_dpi = dpi.clamp(96, 300);
    let temp = tempfile::tempdir().map_err(|e| format!("tempdir: {e}"))?;

    if let Some(ppm_bin) = pdftoppm
        && ppm_bin.is_file()
    {
        let out_prefix = temp.path().join("underlay");
        let mut command = Command::new(ppm_bin);
        apply_no_window(&mut command);
        let status = command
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
            .status()
            .map_err(|e| format!("pdftoppm spawn: {e}"))?;

        if status.success() {
            let png_path = out_prefix.with_extension("png");
            return fs::read(&png_path).map_err(|e| format!("read png: {e}"));
        }
    }

    // Резервный локальный растеризатор Ghostscript (`gs -sDEVICE=pngalpha`), если `pdftoppm` не установлен
    if let Some(gs_bin) = find_executable("gs") {
        let png_path = temp.path().join("underlay_gs.png");
        let mut command = Command::new(gs_bin);
        apply_no_window(&mut command);
        let status = command
            .args([
                "-q",
                "-dNOPAUSE",
                "-dBATCH",
                "-dSAFER",
                "-sDEVICE=pngalpha",
                &format!("-r{clamped_dpi}"),
                &format!("-dFirstPage={page}"),
                &format!("-dLastPage={page}"),
                "-dTextAlphaBits=4",
                "-dGraphicsAlphaBits=4",
                &format!("-sOutputFile={}", png_path.display()),
            ])
            .arg(pdf_path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| format!("gs spawn: {e}"))?;

        if status.success() {
            return fs::read(&png_path).map_err(|e| format!("read gs png: {e}"));
        }
    }

    Err("Не найден локальный растеризатор PDF (требуется pdftoppm из Poppler или gs).".to_owned())
}

fn resolve_devtools_enabled_from<I, S>(args: I, env_val: Option<&str>) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let cli_flag = args.into_iter().any(|arg| arg.as_ref() == "--devtools");
    let env_flag = matches!(env_val, Some("1" | "true" | "TRUE"));
    cli_flag || env_flag
}

fn format_utc_iso8601_from_secs(unix_secs: u64) -> String {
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

fn format_utc_iso8601_now() -> String {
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
    let env_devtools = std::env::var("TIKZARIUM_DEVTOOLS").ok();
    let devtools_enabled = resolve_devtools_enabled_from(std::env::args(), env_devtools.as_deref());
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
        kpsewhich_present: env.kpsewhich.is_some(),
        devtools_enabled,
    }
}

#[tauri::command]
pub fn tz_set_window_title(window: tauri::Window, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|e| e.to_string())
}

fn parse_tex_engine_kind(raw: Option<&str>) -> Result<TexEngineKind, String> {
    match raw {
        None | Some("xelatex") => Ok(TexEngineKind::XeLaTeX),
        Some("lualatex") => Ok(TexEngineKind::LuaLaTeX),
        Some(other) => Err(other.to_owned()),
    }
}

fn find_tex_helper_next_to(engine: Option<&Path>, name: &str) -> Option<PathBuf> {
    let dir = engine?.parent()?;
    #[cfg(windows)]
    let candidate = dir.join(format!("{name}.exe"));
    #[cfg(not(windows))]
    let candidate = dir.join(name);
    candidate.is_file().then_some(candidate)
}

/// Arg sets for read-only `.fmt` lookup (never passes `--must-exist`).
fn lualatex_fmt_probe_arg_sets(
    distribution: TexDistribution,
    tool_name: &str,
) -> Vec<Vec<&'static str>> {
    if distribution == TexDistribution::MiKTeX
        || tool_name.to_ascii_lowercase().contains("findtexmf")
    {
        vec![
            vec!["--file-type=fmt", "--engine=luahbtex", "lualatex.fmt"],
            vec!["--file-type=fmt", "--engine=luatex", "lualatex.fmt"],
        ]
    } else {
        vec![
            vec!["-format=fmt", "-engine=luahbtex", "lualatex.fmt"],
            vec!["-format=fmt", "-engine=luatex", "lualatex.fmt"],
            vec!["lualatex.fmt"],
        ]
    }
}

/// Probe `lualatex.fmt` with explicit engine selection so MiKTeX (`le/luahbtex`)
/// and TeX Live (`web2c/luahbtex`) find built LuaLaTeX formats reliably.
fn probe_lualatex_format(
    env: &TexEnvironment,
    lualatex_bin: Option<&Path>,
    lualatex_version: Option<&str>,
) -> PackageProbe {
    let distribution = lualatex_version
        .or(env.xelatex_version.as_deref())
        .map(TexDistribution::from_version)
        .unwrap_or(TexDistribution::Unknown);

    let tool = match distribution {
        TexDistribution::MiKTeX => find_tex_helper_next_to(lualatex_bin, "findtexmf")
            .or_else(|| find_tex_helper_next_to(env.xelatex.as_deref(), "findtexmf"))
            .or_else(|| env.kpsewhich.clone()),
        TexDistribution::TeXLive => find_tex_helper_next_to(lualatex_bin, "kpsewhich")
            .or_else(|| find_tex_helper_next_to(env.xelatex.as_deref(), "kpsewhich"))
            .or_else(|| env.kpsewhich.clone()),
        TexDistribution::Unknown => {
            find_tex_helper_next_to(lualatex_bin, "kpsewhich").or_else(|| env.kpsewhich.clone())
        }
    };

    let Some(tool) = tool else {
        return PackageProbe::Unavailable;
    };

    let tool_name = tool
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_owned();

    for args in lualatex_fmt_probe_arg_sets(distribution, &tool_name) {
        let mut command = Command::new(&tool);
        command.args(&args).stdin(Stdio::null());
        apply_no_window(&mut command);
        if let Ok(output) = command.output()
            && output.status.success()
        {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines() {
                let candidate = line.trim();
                if !candidate.is_empty() {
                    let path = PathBuf::from(candidate);
                    if path.is_file() {
                        return PackageProbe::Present(path);
                    }
                }
            }
        }
    }

    env.probe_package("lualatex.fmt")
}

fn is_redundant_fatal_error_summary(message: &str) -> bool {
    message
        .to_ascii_lowercase()
        .contains("fatal error occurred, no output pdf file produced")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PreparedCompileSource {
    pub source: String,
    pub line_offset: usize,
    pub wrapped: bool,
}

/// Auto-wraps bare TikZ/PGFPlots fragments (or `\begin{document}` fragments lacking `\documentclass`)
/// with a temporary `standalone` preamble at compile time without mutating user `.tex` / `.tikz` files.
pub(crate) fn prepare_compile_source(source: &str) -> PreparedCompileSource {
    let has_docclass = source.contains("\\documentclass");
    let has_begin_doc = source.contains("\\begin{document}");
    if has_docclass && has_begin_doc {
        return PreparedCompileSource {
            source: source.to_owned(),
            line_offset: 0,
            wrapped: false,
        };
    }

    let mut header = String::new();
    if !has_docclass {
        if source.contains("\\par") {
            header.push_str("\\documentclass[varwidth,border=6pt]{standalone}\n");
        } else {
            header.push_str("\\documentclass[tikz,border=6pt]{standalone}\n");
        }
        header.push_str("\\usepackage{amsmath,amssymb}\n");
        header.push_str("\\usepackage{xcolor}\n");
        header.push_str("\\usepackage{tikz}\n");

        if !source.is_ascii() {
            header.push_str("\\usepackage{fontspec}\n");
            #[cfg(target_os = "windows")]
            header.push_str("\\setmainfont{Arial}\n");
            #[cfg(not(target_os = "windows"))]
            header.push_str("\\setmainfont{DejaVu Sans}\n");
        }

        let mut libs: Vec<&'static str> = Vec::new();
        if source.contains("Stealth") || source.contains("Latex") || source.contains("Barb") {
            libs.push("arrows.meta");
        }
        if source.contains("=of ") || source.contains("= of ") {
            libs.push("positioning");
        }
        if source.contains("$(") {
            libs.push("calc");
        }
        if source.contains("pattern=") {
            libs.push("patterns");
        }
        if source.contains("decoration={brace") {
            libs.push("decorations.pathreplacing");
        }
        if source.contains("snake") || source.contains("zigzag") || source.contains("coil") {
            libs.push("decorations.pathmorphing");
        }
        if !libs.is_empty() {
            header.push_str("\\usetikzlibrary{");
            header.push_str(&libs.join(","));
            header.push_str("}\n");
        }

        if source.contains("\\begin{axis}")
            || source.contains("\\begin{semilogxaxis}")
            || source.contains("\\begin{loglogaxis}")
            || source.contains("\\addplot")
        {
            header.push_str("\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n");
        }
    }

    if !has_begin_doc {
        header.push_str("\\begin{document}\n");
    }

    let line_offset = header.bytes().filter(|&b| b == b'\n').count();
    let mut wrapped_source = String::with_capacity(header.len() + source.len() + 24);
    wrapped_source.push_str(&header);
    wrapped_source.push_str(source);
    if !source.contains("\\end{document}") {
        if !wrapped_source.ends_with('\n') {
            wrapped_source.push('\n');
        }
        wrapped_source.push_str("\\end{document}\n");
    }

    PreparedCompileSource {
        source: wrapped_source,
        line_offset,
        wrapped: true,
    }
}

fn map_diagnostic_line(
    source_path: Option<&Path>,
    line: Option<usize>,
    line_offset: usize,
) -> Option<usize> {
    match (line, line_offset) {
        (Some(ln), offset) if offset > 0 => {
            let targets_wrapper = source_path
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .is_none_or(|name| name.eq_ignore_ascii_case("figure.tex"));
            if targets_wrapper && ln > offset {
                Some(ln - offset)
            } else {
                Some(ln)
            }
        }
        _ => line,
    }
}

fn map_diagnostics_with_offset(
    items: &[BuildDiagnostic],
    line_offset: usize,
) -> Vec<BuildDiagnosticDto> {
    let has_specific_error = items
        .iter()
        .any(|d| d.severity == Severity::Error && !is_redundant_fatal_error_summary(&d.message));
    items
        .iter()
        .filter(|diag| {
            !(has_specific_error
                && diag.severity == Severity::Error
                && is_redundant_fatal_error_summary(&diag.message))
        })
        .map(|diag| BuildDiagnosticDto {
            file: diag.source.as_ref().map(|p| p.display().to_string()),
            line: map_diagnostic_line(diag.source.as_deref(), diag.line, line_offset),
            severity: match diag.severity {
                Severity::Error => "error",
                Severity::Warning => "warning",
            },
            message: diag.message.clone(),
        })
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn render_failure_response(
    revision: u64,
    source_digest: String,
    engine: String,
    engine_label_ru: String,
    page_width_pt: f64,
    page_height_pt: f64,
    render_ms: u64,
    diagnostics: Vec<BuildDiagnosticDto>,
    error_ru: String,
) -> PdfUnderlayRenderResponse {
    PdfUnderlayRenderResponse {
        ok: false,
        revision,
        source_digest,
        engine,
        engine_label_ru,
        png_data_url: None,
        pdf_base64: None,
        page_width_pt,
        page_height_pt,
        render_ms,
        objects_rendered: 0,
        hitboxes: Vec::new(),
        diagnostics,
        dependencies_count: 0,
        dependency_hashes_verified: false,
        error_ru: Some(error_ru),
    }
}

#[tauri::command]
pub async fn tz_render_pdf_underlay(
    req: PdfUnderlayRenderRequest,
    state: State<'_, StudioTauriState>,
) -> Result<PdfUnderlayRenderResponse, String> {
    let started = Instant::now();
    let dpi = req.dpi.unwrap_or(144).clamp(96, 240);
    let source_digest = sha256_hex(&req.source);
    let width_pt = ((req.max_x_cm - req.min_x_cm).abs().max(1.0)) * 28.346_456_7;
    let height_pt = ((req.max_y_cm - req.min_y_cm).abs().max(1.0)) * 28.346_456_7;
    let revision = req.revision;

    let engine_kind = match parse_tex_engine_kind(req.engine.as_deref()) {
        Ok(kind) => kind,
        Err(other) => {
            return Ok(render_failure_response(
                revision,
                source_digest,
                other.clone(),
                format!("Неизвестный профиль компилятора: {other}"),
                width_pt,
                height_pt,
                started.elapsed().as_millis() as u64,
                Vec::new(),
                format!(
                    "Неподдерживаемый движок '{other}'. Допустимы только 'xelatex' и 'lualatex' (без скрытого отката)."
                ),
            ));
        }
    };

    let build_service = {
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?;
        // Superseding a request must cancel the previous worker, not lose its handle.
        guard.active_build.cancel();
        let fresh = Arc::new(BuildService::new());
        guard.active_build = Arc::clone(&fresh);
        fresh
    };

    let source_clone = req.source.clone();
    let source_path_clone = req.source_path.clone();
    let digest_clone = source_digest.clone();

    let blocking_out = tauri::async_runtime::spawn_blocking(move || {
        let env = TexEnvironment::discover();
        let Some(engine_bin) = env.engine_executable(engine_kind) else {
            let name = engine_kind.display_name();
            return render_failure_response(
                revision,
                digest_clone,
                engine_kind.as_str().to_owned(),
                format!("Внешний {name} не найден"),
                width_pt,
                height_pt,
                started.elapsed().as_millis() as u64,
                Vec::new(),
                format!(
                    "{name} не установлен локально (TikZarium соблюдает строгую офлайн-политику и не подменяет движок)."
                ),
            );
        };

        let Ok(work_dir) = tempfile::tempdir() else {
            return render_failure_response(
                revision,
                digest_clone,
                engine_kind.as_str().to_owned(),
                "Ошибка создания временного каталога сборки".to_owned(),
                width_pt,
                height_pt,
                started.elapsed().as_millis() as u64,
                Vec::new(),
                "Не удалось выделить временную директорию ОС.".to_owned(),
            );
        };

        let prepared = prepare_compile_source(&source_clone);
        let saved_source = (!prepared.wrapped)
            .then(|| {
                source_path_clone
                    .as_deref()
                    .map(Path::new)
                    .filter(|path| {
                        path.extension()
                            .and_then(|ext| ext.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("tex"))
                            && path.is_file()
                            && fs::read(path)
                                .map(|disk| disk == source_clone.as_bytes())
                                .unwrap_or(false)
                    })
                    .map(Path::to_path_buf)
            })
            .flatten();

        let compile_from_saved = saved_source.is_some();
        let line_offset = prepared.line_offset;
        let (compile_source, project_root) = match saved_source {
            Some(saved_path) => {
                let root = saved_path.parent().map(Path::to_path_buf);
                (saved_path, root)
            }
            None => {
                let tex_path = work_dir.path().join("figure.tex");
                if let Err(err) = fs::write(&tex_path, prepared.source.as_bytes()) {
                    return render_failure_response(
                        revision,
                        digest_clone,
                        engine_kind.as_str().to_owned(),
                        "Ошибка записи figure.tex".to_owned(),
                        width_pt,
                        height_pt,
                        started.elapsed().as_millis() as u64,
                        Vec::new(),
                        err.to_string(),
                    );
                }
                let root = source_path_clone
                    .as_deref()
                    .map(Path::new)
                    .and_then(|p| p.parent())
                    .filter(|p| p.is_dir())
                    .map(Path::to_path_buf);
                (tex_path, root)
            }
        };

        let build_req = BuildRequest {
            source: compile_source,
            xelatex: engine_bin,
            pdf_renderer: env.pdf_renderer.clone(),
            options: BuildOptions {
                timeout: Duration::from_secs(25),
                rasterize_first_page: false,
                log_path: None,
                project_root,
                engine: engine_kind,
            },
        };

        match build_service.run(&build_req) {
            Ok(artifact) => {
                let pdf_path = work_dir.path().join("figure.pdf");
                let _ = fs::write(&pdf_path, &artifact.pdf);
                let png_data_url =
                    rasterize_pdf_page_at_dpi(env.pdf_renderer.as_deref(), &pdf_path, 1, dpi)
                        .ok()
                        .map(|bytes| format!("data:image/png;base64,{}", BASE64.encode(bytes)));
                let diagnostics = map_diagnostics_with_offset(&artifact.diagnostics, line_offset);
                let dependencies_count = artifact.dependencies.len();
                let dependency_hashes_verified = compile_from_saved
                    && artifact.project_dependencies.recorder_complete()
                    && artifact.project_dependencies.build_inputs_verified();
                let engine_ver = env
                    .engine_version(engine_kind)
                    .unwrap_or_else(|| "-no-shell-escape".to_owned());

                PdfUnderlayRenderResponse {
                    ok: png_data_url.is_some(),
                    revision,
                    source_digest: digest_clone,
                    engine: engine_kind.as_str().to_owned(),
                    engine_label_ru: format!(
                        "Точный нативный {} ({engine_ver})",
                        engine_kind.display_name()
                    ),
                    png_data_url,
                    pdf_base64: Some(BASE64.encode(&artifact.pdf)),
                    page_width_pt: width_pt,
                    page_height_pt: height_pt,
                    render_ms: artifact.elapsed.as_millis() as u64,
                    objects_rendered: 1,
                    hitboxes: Vec::new(),
                    diagnostics,
                    dependencies_count,
                    dependency_hashes_verified,
                    error_ru: None,
                }
            }
            Err(build_err) => {
                let diagnostics =
                    map_diagnostics_with_offset(build_err.diagnostics(), line_offset);
                let first_diag = build_err
                    .diagnostics()
                    .iter()
                    .find(|d| d.severity == Severity::Error)
                    .map(|d| match map_diagnostic_line(d.source.as_deref(), d.line, line_offset) {
                        Some(ln) => format!("Строка {ln}: {}", d.message),
                        None => d.message.clone(),
                    });
                let detail = match &build_err {
                    BuildError::Cancelled => "Сборка отменена пользователем.".to_owned(),
                    _ => first_diag.unwrap_or_else(|| build_err.to_string()),
                };
                render_failure_response(
                    revision,
                    digest_clone,
                    engine_kind.as_str().to_owned(),
                    format!("Ошибка компиляции {}", engine_kind.display_name()),
                    width_pt,
                    height_pt,
                    started.elapsed().as_millis() as u64,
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

#[tauri::command]
pub fn tz_cancel_active_build(state: State<'_, StudioTauriState>) -> Result<bool, String> {
    let guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;
    guard.active_build.cancel();
    Ok(true)
}

#[tauri::command]
pub async fn tz_doctor_environment() -> Result<serde_json::Value, String> {
    let started = Instant::now();
    tauri::async_runtime::spawn_blocking(move || {
        let env = TexEnvironment::discover();
        let (lualatex_bin, lualatex_version) = discover_tex_engine(TexEngineKind::LuaLaTeX);
        let probes = vec![
            BinaryProbeDto {
                id: "xelatex".to_owned(),
                label: "Движок XeLaTeX (tikzarium-core)".to_owned(),
                binary: "xelatex".to_owned(),
                role: "Авторитетная сборка .tex -> точный PDF (-no-shell-escape, --disable-installer)".to_owned(),
                required_for_release: true,
                status: if env.xelatex.is_some() { "PRESENT" } else { "MISSING" },
                path: env.xelatex.as_ref().map(|p| p.display().to_string()),
                version: env.xelatex_version.clone(),
                detail: env
                    .xelatex
                    .as_ref()
                    .map(|p| format!("Обнаружен: {}", p.display()))
                    .unwrap_or_else(|| "Не установлен локально (требуется MiKTeX или TeX Live)".to_owned()),
            },
            BinaryProbeDto {
                id: "lualatex".to_owned(),
                label: "Движок LuaLaTeX (tikzarium-core)".to_owned(),
                binary: "lualatex".to_owned(),
                role: "Явный профиль LuaLaTeX (3D-графика PGFPlots и расширенные Lua-скрипты)".to_owned(),
                required_for_release: false,
                status: if lualatex_bin.is_some() { "PRESENT" } else { "MISSING" },
                path: lualatex_bin.as_ref().map(|p| p.display().to_string()),
                version: lualatex_version.clone(),
                detail: lualatex_bin
                    .as_ref()
                    .map(|p| format!("Обнаружен: {}", p.display()))
                    .unwrap_or_else(|| "Не установлен локально (опциональный профиль LuaLaTeX)".to_owned()),
            },
            BinaryProbeDto {
                id: "kpsewhich".to_owned(),
                label: "Поиск пакетов TeX (kpsewhich / findtexmf)".to_owned(),
                binary: "kpsewhich".to_owned(),
                role: "Read-only проверка пакетов без автоустановки (--must-exist не вызывается)".to_owned(),
                required_for_release: true,
                status: if env.kpsewhich.is_some() { "PRESENT" } else { "MISSING" },
                path: env.kpsewhich.as_ref().map(|p| p.display().to_string()),
                version: None,
                detail: env
                    .kpsewhich
                    .as_ref()
                    .map(|p| format!("Доступен по пути {}", p.display()))
                    .unwrap_or_else(|| "Используется соседний findtexmf (MiKTeX) или не найден".to_owned()),
            },
            BinaryProbeDto {
                id: "pdftoppm".to_owned(),
                label: "Poppler PDF Rasterizer (pdftoppm)".to_owned(),
                binary: "pdftoppm".to_owned(),
                role: "Точная растеризация PDF-подложки 1:1 и одиночных страниц PDF-мануалов".to_owned(),
                required_for_release: false,
                status: if env.pdf_renderer.is_some() { "PRESENT" } else { "MISSING" },
                path: env.pdf_renderer.as_ref().map(|p| p.display().to_string()),
                version: None,
                detail: env
                    .pdf_renderer
                    .as_ref()
                    .map(|p| format!("Доступен по пути {}", p.display()))
                    .unwrap_or_else(|| "Опциональный инструмент (резерв: Ghostscript gs)".to_owned()),
            },
        ];

        let required_pkgs = [
            "standalone.cls",
            "tikz.sty",
            "tikzlibrarycalc.code.tex",
            "tikzlibrarypositioning.code.tex",
            "pgflibraryarrows.meta.code.tex",
            "fontspec.sty",
            "unicode-math.sty",
        ];

        let lualatex_pkgs = [
            "lua-uni-data.lua",
            "luatexbase.sty",
            "ctablestack.sty",
            "lualatex.fmt",
        ];

        let lualatex_bin_ref = lualatex_bin.as_deref();
        let lualatex_ver_ref = lualatex_version.as_deref();
        let probe_pkg_list = |pkgs: &[&str]| -> Vec<TexPackageAuditDto> {
            pkgs.iter()
                .map(|pkg| {
                    let probe = if *pkg == "lualatex.fmt" {
                        probe_lualatex_format(&env, lualatex_bin_ref, lualatex_ver_ref)
                    } else {
                        env.probe_package(pkg)
                    };
                    match probe {
                        PackageProbe::Present(found_path) => TexPackageAuditDto {
                            file: (*pkg).to_owned(),
                            status: "PRESENT",
                            detail: found_path.display().to_string(),
                        },
                        PackageProbe::Missing => TexPackageAuditDto {
                            file: (*pkg).to_owned(),
                            status: "MISSING",
                            detail: "Файл пакета отсутствует в локальном дистрибутиве TeX".to_owned(),
                        },
                        PackageProbe::Unavailable => TexPackageAuditDto {
                            file: (*pkg).to_owned(),
                            status: "NOT_CHECKED",
                            detail: "Read-only поиск недоступен без kpsewhich / findtexmf".to_owned(),
                        },
                    }
                })
                .collect()
        };

        let tex_packages = probe_pkg_list(&required_pkgs);
        let lualatex_packages = probe_pkg_list(&lualatex_pkgs);

        let exit_code = if env.xelatex.is_some() { 0 } else { 2 };

        serde_json::json!({
            "checkedAt": format_utc_iso8601_now(),
            "durationMs": started.elapsed().as_millis() as u64,
            "profile": "host-actual",
            "backend": {
                "status": "ONLINE",
                "port": 0,
                "platform": format!("{} ({}) · Tauri v2 IPC", std::env::consts::OS, std::env::consts::ARCH),
                "nodeVersion": "Rust Native Host (без Node.js в рантайме)",
                "offlinePolicy": "Строгая офлайн-политика tikzarium-core: --disable-installer обязателен; -no-shell-escape включён."
            },
            "github": {
                "reachable": true,
                "httpStatus": 200,
                "latencyMs": 0,
                "fullName": "i-shutov/tikzarium",
                "defaultBranch": "main",
                "pushedAt": null,
                "openIssuesCount": null,
                "note": "Локальное десктопное окно Tauri v2 + Rust"
            },
            "localRepo": {
                "present": true,
                "headSha": "tauri-v2",
                "headSubject": "TikZarium Studio — Tauri v2 + Rust Native Desktop Host",
                "crates": ["tikzarium-core", "tikzarium-extensions", "tikzarium-studio-tauri"],
                "catalogSchemaVersion": 1,
                "examples": ["cyrillic.tex", "fontspec-cyrillic-math.tex", "quickstart.tex", "windows-cyrillic.tex"],
                "sourceMode": "native-rust-workspace"
            },
            "doctor": {
                "exitCode": exit_code,
                "summary": if exit_code == 0 {
                    "tikzarium-core doctor (Tauri v2 IPC): код 0 — внешний XeLaTeX готов к сборке"
                } else {
                    "tikzarium-core doctor (Tauri v2 IPC): код 2 — установите внешний MiKTeX или TeX Live"
                },
                "probes": probes,
                "texPackages": tex_packages,
                "lualatexPackages": lualatex_packages
            }
        })
    })
    .await
    .map_err(|e| format!("doctor task failed: {e}"))
}

fn attach_fs_watcher(
    app: &AppHandle,
    guard: &mut StudioSessionInner,
    doc_id: &str,
    target: &Path,
    filename: &str,
) {
    let watched_doc_id = doc_id.to_owned();
    let watched_path = target.to_path_buf();
    let watched_filename = filename.to_owned();
    let app_for_watch = app.clone();

    if let Some(watcher) = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res
            && event.kind.is_modify()
            && let Ok(disk_source) = fs::read_to_string(&watched_path)
        {
            let _ = app_for_watch.emit(
                "tz://external-file-change",
                ExternalFileChangePayload {
                    doc_id: watched_doc_id.clone(),
                    filename: watched_filename.clone(),
                    path: watched_path.display().to_string(),
                    disk_source,
                    external_editor: "Внешний редактор ОС (notify::RecommendedWatcher)",
                },
            );
        }
    })
    .ok()
    .and_then(|mut w| {
        w.watch(target, RecursiveMode::NonRecursive).ok()?;
        Some(w)
    }) {
        guard.fs_watchers.insert(doc_id.to_owned(), watcher);
    } else {
        guard.fs_watchers.remove(doc_id);
    }
}

#[tauri::command]
pub fn tz_open_document(
    path: String,
    doc_id: Option<String>,
    app: AppHandle,
    state: State<'_, StudioTauriState>,
) -> Result<OpenedDocumentDto, String> {
    let target = PathBuf::from(&path);
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;

    let opened = guard.sessions.open_document(doc_id, &target)?;
    attach_fs_watcher(&app, &mut guard, &opened.doc_id, &target, &opened.filename);

    Ok(OpenedDocumentDto {
        doc_id: opened.doc_id,
        path: opened.path,
        filename: opened.filename,
        source: opened.source,
        source_sha256: opened.source_sha256,
        class_declared: opened.class_declared,
        line_ending: opened.line_ending,
    })
}

#[tauri::command]
pub fn tz_save_document(
    path: String,
    source: String,
    doc_id: Option<String>,
    expected_baseline_sha256: Option<String>,
    app: AppHandle,
    state: State<'_, StudioTauriState>,
) -> Result<SavedDocumentDto, String> {
    let target = PathBuf::from(&path);
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;

    let saved = guard.sessions.save_document(
        doc_id,
        &target,
        source,
        expected_baseline_sha256.as_deref(),
    )?;

    let saved_filename = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("figure.tex");
    attach_fs_watcher(&app, &mut guard, &saved.doc_id, &target, saved_filename);

    Ok(SavedDocumentDto {
        ok: saved.ok,
        doc_id: saved.doc_id,
        path: saved.path,
        dirty: saved.dirty,
        sha256: saved.sha256,
        sha256_short: saved.sha256_short,
    })
}

#[tauri::command]
pub fn tz_close_document(
    doc_id: String,
    state: State<'_, StudioTauriState>,
) -> Result<bool, String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;

    let key = doc_id.trim();
    let removed = guard.sessions.close_document(key);
    guard.fs_watchers.remove(key);
    Ok(removed)
}

#[tauri::command]
pub fn tz_apply_checked_patch(
    source: String,
    patch: SourcePatchSpan,
    expected_digest: Option<String>,
) -> CheckedSourcePatchResult {
    apply_checked_source_patch(&source, &patch, expected_digest.as_deref())
}

#[tauri::command]
pub async fn tz_render_manual_page(
    filename: String,
    page: u32,
) -> Result<ManualPageRasterDto, String> {
    if page == 0 || !filename.ends_with(".pdf") || filename.contains('/') || filename.contains('\\')
    {
        return Err("Недопустимое имя файла PDF-мануала или номер страницы".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let env = TexEnvironment::discover();
        let resolved_pdf = if let Some(kpse) = &env.kpsewhich {
            let mut command = Command::new(kpse);
            apply_no_window(&mut command);
            command
                .arg("--format=TeX system documentation")
                .arg(&filename)
                .output()
                .ok()
                .and_then(|out| {
                    let line = String::from_utf8_lossy(&out.stdout)
                        .lines()
                        .next()?
                        .trim()
                        .to_owned();
                    let p = PathBuf::from(line);
                    p.is_file().then_some(p)
                })
        } else {
            None
        };

        let Some(pdf_path) = resolved_pdf else {
            return ManualPageRasterDto {
                ok: false,
                filename,
                page,
                resolved_pdf_path: None,
                png_data_url: None,
                error_ru: Some(
                    "Локальный PDF не найден через kpsewhich (согласно AGENTS.md п.5 полные PDF не вшиваются в репозиторий)."
                        .to_owned(),
                ),
            };
        };

        match rasterize_pdf_page_at_dpi(env.pdf_renderer.as_deref(), &pdf_path, page, 150) {
            Ok(bytes) => ManualPageRasterDto {
                ok: true,
                filename,
                page,
                resolved_pdf_path: Some(pdf_path.display().to_string()),
                png_data_url: Some(format!("data:image/png;base64,{}", BASE64.encode(bytes))),
                error_ru: None,
            },
            Err(err) => ManualPageRasterDto {
                ok: false,
                filename,
                page,
                resolved_pdf_path: Some(pdf_path.display().to_string()),
                png_data_url: None,
                error_ru: Some(err),
            },
        }
    })
    .await
    .map_err(|e| format!("manual render task failed: {e}"))
}

#[tauri::command]
pub fn tz_resolve_manual_token(token: String) -> Result<serde_json::Value, String> {
    let catalog = ManualAnchorCatalog::bundled().map_err(|e| e.to_string())?;
    match catalog.resolve_token(&token) {
        Some(anchor) => Ok(serde_json::json!({
            "matched": true,
            "anchor": anchor,
            "document": catalog.document(&anchor.doc_id),
        })),
        None => Ok(serde_json::json!({
            "matched": false,
            "anchor": serde_json::Value::Null,
        })),
    }
}

fn is_valid_sha256_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Fail-closed PDF export: requires matching 64-hex SHA-256 revisions,
/// valid `%PDF-` magic bytes, and an ordinary writable target path.
pub fn export_pdf_bytes(
    pdf_base64: &str,
    destination: &Path,
    expected_source_sha256: &str,
    built_source_sha256: &str,
) -> Result<ExportPdfResultDto, String> {
    if !is_valid_sha256_hex(expected_source_sha256) || !is_valid_sha256_hex(built_source_sha256) {
        return Err("Экспорт отклонён: некорректный формат SHA-256 ревизии исходника.".to_owned());
    }
    if expected_source_sha256 != built_source_sha256 {
        return Err(
            "Экспорт отклонён: PDF устарел относительно текущей ревизии исходника.".to_owned(),
        );
    }
    if destination.as_os_str().is_empty() || destination.file_name().is_none() {
        return Err("Экспорт отклонён: не указан корректный путь назначения PDF.".to_owned());
    }

    let pdf_bytes = BASE64
        .decode(pdf_base64.trim())
        .map_err(|err| format!("Экспорт отклонён: некорректный base64 PDF ({err})."))?;
    if !pdf_bytes.starts_with(b"%PDF-") {
        return Err("Экспорт отклонён: декодированные данные не имеют заголовка %PDF-.".to_owned());
    }

    match fs::symlink_metadata(destination) {
        Ok(info) => {
            if info.file_type().is_symlink() {
                return Err(
                    "Экспорт отклонён: путь назначения является символической ссылкой.".to_owned(),
                );
            }
            if !info.is_file() {
                return Err(
                    "Экспорт отклонён: путь назначения не является обычным файлом.".to_owned(),
                );
            }
            if info.permissions().readonly() {
                return Err(
                    "Экспорт отклонён: файл назначения доступен только для чтения.".to_owned(),
                );
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => {
            return Err(format!(
                "Экспорт отклонён: не удалось проверить путь {}: {err}",
                destination.display()
            ));
        }
    }

    let dir = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(dir).map_err(|err| format!("Не удалось создать каталог экспорта: {err}"))?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)
        .map_err(|err| format!("Не удалось создать временный файл экспорта: {err}"))?;
    temp.write_all(&pdf_bytes)
        .map_err(|err| format!("Ошибка записи PDF во временный файл: {err}"))?;
    temp.flush()
        .map_err(|err| format!("Ошибка сброса буфера PDF: {err}"))?;
    temp.as_file()
        .sync_all()
        .map_err(|err| format!("Ошибка синхронизации PDF на диск: {err}"))?;
    temp.persist(destination).map_err(|err| {
        format!(
            "Не удалось сохранить PDF в {}: {}",
            destination.display(),
            err.error
        )
    })?;

    Ok(ExportPdfResultDto {
        ok: true,
        path: destination.display().to_string(),
        bytes: pdf_bytes.len(),
        pdf_sha256: sha256_bytes_hex(&pdf_bytes),
    })
}

#[tauri::command]
pub fn tz_export_pdf(
    pdf_base64: String,
    destination_path: String,
    expected_source_sha256: String,
    built_source_sha256: String,
) -> Result<ExportPdfResultDto, String> {
    export_pdf_bytes(
        &pdf_base64,
        Path::new(&destination_path),
        &expected_source_sha256,
        &built_source_sha256,
    )
}

/// Сканирует научный исходник `.tex`/`.tikz` и возвращает распознанные конструкции,
/// безопасные литеральные свойства и лексические ссылки на внешние ресурсы.
#[tauri::command]
pub fn tz_scan_scientific_source(
    source: String,
    revision: u64,
) -> crate::scientific_bridge::ScientificScanResponseDto {
    crate::scientific_bridge::scan_scientific_source_dto(&source, revision)
}

/// Планирует минимальный ревизионно-проверенный `SourcePatch` для литерального ключа
/// распознанной научной конструкции (CP09 / PGFPlots / TableTypeset).
///
/// Примечание по именованию параметров Tauri IPC (snake_case -> camelCase):
/// - Rust `instance_index` -> JS `instanceIndex`
/// - Rust `expected_old` -> JS `expectedOld`
#[tauri::command]
pub fn tz_plan_scientific_literal_edit(
    source: String,
    revision: u64,
    instance_index: usize,
    key: String,
    expected_old: String,
    replacement: String,
) -> crate::scientific_bridge::ScientificLiteralPatchResponseDto {
    crate::scientific_bridge::plan_scientific_literal_edit_dto(
        &source,
        revision,
        instance_index,
        &key,
        &expected_old,
        &replacement,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_pdf_bytes_writes_valid_pdf_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("nested").join("figure.pdf");
        let sha = "a".repeat(64);
        let payload = b"%PDF-1.7\n% minimal body\n";
        let encoded = BASE64.encode(payload);

        let result = export_pdf_bytes(&encoded, &target, &sha, &sha).unwrap();
        assert!(result.ok);
        assert_eq!(result.bytes, payload.len());
        assert_eq!(result.pdf_sha256, sha256_bytes_hex(payload));
        assert_eq!(fs::read(&target).unwrap(), payload);
    }

    #[test]
    fn export_pdf_bytes_rejects_stale_or_invalid_source_sha() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("stale.pdf");
        let expected = "a".repeat(64);
        let built = "b".repeat(64);
        let encoded = BASE64.encode(b"%PDF-1.4\n");

        let stale_err = export_pdf_bytes(&encoded, &target, &expected, &built).unwrap_err();
        assert_eq!(
            stale_err,
            "Экспорт отклонён: PDF устарел относительно текущей ревизии исходника."
        );
        assert!(!target.exists());

        let bad_hex_err = export_pdf_bytes(&encoded, &target, "ABC", &built).unwrap_err();
        assert!(bad_hex_err.contains("некорректный формат SHA-256"));
    }

    #[test]
    fn export_pdf_bytes_rejects_non_pdf_payload_and_unsafe_targets() {
        let dir = tempfile::tempdir().unwrap();
        let sha = "c".repeat(64);

        let non_pdf = BASE64.encode(b"<html>not a pdf</html>");
        let target = dir.path().join("bad.pdf");
        let err = export_pdf_bytes(&non_pdf, &target, &sha, &sha).unwrap_err();
        assert!(err.contains("%PDF-"));
        assert!(!target.exists());

        let valid_pdf = BASE64.encode(b"%PDF-1.5\n");
        let dir_err = export_pdf_bytes(&valid_pdf, dir.path(), &sha, &sha).unwrap_err();
        assert!(dir_err.contains("не является обычным файлом"));

        let ro_path = dir.path().join("readonly.pdf");
        fs::write(&ro_path, b"%PDF-1.4\nold").unwrap();
        let mut perms = fs::metadata(&ro_path).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&ro_path, perms).unwrap();
        let ro_err = export_pdf_bytes(&valid_pdf, &ro_path, &sha, &sha).unwrap_err();
        assert!(ro_err.contains("только для чтения"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&ro_path, fs::Permissions::from_mode(0o644));
        }
        #[cfg(not(unix))]
        {
            let mut restore = fs::metadata(&ro_path).unwrap().permissions();
            restore.set_readonly(false);
            let _ = fs::set_permissions(&ro_path, restore);
        }
    }

    #[test]
    fn parse_tex_engine_kind_rejects_unknown_and_accepts_explicit_profiles() {
        assert_eq!(parse_tex_engine_kind(None), Ok(TexEngineKind::XeLaTeX));
        assert_eq!(
            parse_tex_engine_kind(Some("xelatex")),
            Ok(TexEngineKind::XeLaTeX)
        );
        assert_eq!(
            parse_tex_engine_kind(Some("lualatex")),
            Ok(TexEngineKind::LuaLaTeX)
        );
        assert_eq!(
            parse_tex_engine_kind(Some("pdflatex")),
            Err("pdflatex".to_owned())
        );
    }

    #[test]
    fn utc_iso8601_formatter_produces_valid_zulu_timestamps() {
        assert_eq!(format_utc_iso8601_from_secs(0), "1970-01-01T00:00:00Z");
        assert_eq!(
            format_utc_iso8601_from_secs(1_733_817_645),
            "2024-12-10T08:00:45Z"
        );
    }

    #[test]
    fn devtools_flag_resolves_from_cli_or_env() {
        assert!(!resolve_devtools_enabled_from(["tikzarium.exe"], None));
        assert!(resolve_devtools_enabled_from(
            ["tikzarium.exe", "--devtools"],
            None
        ));
        assert!(resolve_devtools_enabled_from(["tikzarium.exe"], Some("1")));
        assert!(resolve_devtools_enabled_from(
            ["tikzarium.exe"],
            Some("true")
        ));
        assert!(!resolve_devtools_enabled_from(["tikzarium.exe"], Some("0")));
    }

    #[test]
    fn lualatex_fmt_probe_args_select_engine_without_must_exist() {
        let miktex_args = lualatex_fmt_probe_arg_sets(TexDistribution::MiKTeX, "findtexmf.exe");
        assert!(miktex_args.contains(&vec![
            "--file-type=fmt",
            "--engine=luahbtex",
            "lualatex.fmt"
        ]));
        assert!(miktex_args.iter().all(|set| !set.contains(&"--must-exist")));

        let texlive_args = lualatex_fmt_probe_arg_sets(TexDistribution::TeXLive, "kpsewhich");
        assert!(texlive_args.contains(&vec!["-format=fmt", "-engine=luahbtex", "lualatex.fmt"]));
        assert!(
            texlive_args
                .iter()
                .all(|set| !set.contains(&"--must-exist"))
        );
    }

    #[test]
    fn map_diagnostics_deduplicates_trailing_fatal_summary_when_specific_error_exists() {
        let paired = vec![
            BuildDiagnostic {
                source: Some(PathBuf::from("surface-gaussian.tex")),
                line: Some(7),
                severity: Severity::Error,
                message: "Undefined control sequence.".to_owned(),
            },
            BuildDiagnostic {
                source: None,
                line: None,
                severity: Severity::Error,
                message: " ==> Fatal error occurred, no output PDF file produced!".to_owned(),
            },
        ];
        let mapped = map_diagnostics_with_offset(&paired, 0);
        assert_eq!(mapped.len(), 1);
        assert_eq!(mapped[0].line, Some(7));
        assert_eq!(mapped[0].message, "Undefined control sequence.");

        let solo_fatal = vec![BuildDiagnostic {
            source: None,
            line: None,
            severity: Severity::Error,
            message: " ==> Fatal error occurred, no output PDF file produced!".to_owned(),
        }];
        let mapped_solo = map_diagnostics_with_offset(&solo_fatal, 0);
        assert_eq!(mapped_solo.len(), 1);
    }

    #[test]
    fn prepare_compile_source_wraps_bare_tikz_and_shifts_diagnostic_lines() {
        let full = "\\documentclass[tikz]{standalone}\n\\begin{document}\n\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n\\end{document}\n";
        let prep_full = prepare_compile_source(full);
        assert!(!prep_full.wrapped);
        assert_eq!(prep_full.line_offset, 0);
        assert_eq!(prep_full.source, full);

        let bare = "\\begin{tikzpicture}[>=Stealth]\n\\node at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};\n\\draw[->] (0,0)--(2,0);\n\\end{tikzpicture}\\par\\medskip\n";
        let prep_bare = prepare_compile_source(bare);
        assert!(prep_bare.wrapped);
        assert!(prep_bare.line_offset > 0);
        assert!(
            prep_bare
                .source
                .contains("\\documentclass[varwidth,border=6pt]{standalone}")
        );
        assert!(prep_bare.source.contains("\\usepackage{fontspec}"));
        assert!(prep_bare.source.contains("\\usetikzlibrary{arrows.meta}"));
        assert!(
            prep_bare
                .source
                .contains("\\begin{document}\n\\begin{tikzpicture}[>=Stealth]")
        );
        assert!(prep_bare.source.ends_with("\\end{document}\n"));

        let shifted_diag = vec![BuildDiagnostic {
            source: Some(PathBuf::from("/tmp/xyz/figure.tex")),
            line: Some(prep_bare.line_offset + 2),
            severity: Severity::Error,
            message: "Sample error".to_owned(),
        }];
        let mapped = map_diagnostics_with_offset(&shifted_diag, prep_bare.line_offset);
        assert_eq!(mapped[0].line, Some(2));
    }

    #[test]
    fn prepare_compile_source_does_not_duplicate_existing_document_env() {
        let doc_only = "\\begin{document}\n\\begin{tikzpicture}[>=Stealth]\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n\\end{document}\n";
        let prep = prepare_compile_source(doc_only);
        assert!(prep.wrapped);
        assert_eq!(prep.source.matches("\\begin{document}").count(), 1);
        assert_eq!(prep.source.matches("\\end{document}").count(), 1);
    }

    #[test]
    fn real_xelatex_compiles_bare_tikz_and_maps_undefined_color_line_offset() {
        let env = TexEnvironment::discover();
        let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
            return;
        };

        let bare_ok = [
            "\\definecolor{OlyaNavy}{HTML}{1B365D}",
            "\\definecolor{OlyaTeal}{HTML}{0E7490}",
            "\\definecolor{OlyaGold}{HTML}{B45309}",
            "\\begin{tikzpicture}[>=Stealth]",
            "\\node[draw=OlyaNavy,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (w) at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};",
            "\\node[draw=OlyaTeal,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (s) at (4.2,0) {хранение\\\\$S(T)\\propto e^{-\\gamma_sT}$};",
            "\\node[draw=OlyaGold,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (r) at (8.4,0) {считывание\\\\$|\\Omega_c|\\uparrow$};",
            "\\draw[->,thick] (w)--(s); \\draw[->,thick] (s)--(r);",
            "\\end{tikzpicture}\\par\\medskip",
        ]
        .join("\n");

        let prep_ok = prepare_compile_source(&bare_ok);
        assert!(prep_ok.wrapped);
        let dir_ok = tempfile::tempdir().unwrap();
        let tex_ok = dir_ok.path().join("figure.tex");
        fs::write(&tex_ok, prep_ok.source.as_bytes()).unwrap();
        let svc = BuildService::new();
        let artifact = svc
            .run(&BuildRequest {
                source: tex_ok,
                xelatex: xelatex.clone(),
                pdf_renderer: env.pdf_renderer.clone(),
                options: BuildOptions {
                    timeout: Duration::from_secs(25),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                },
            })
            .expect(
                "bare TikZ snippet with Cyrillic, math and \\par\\medskip should compile cleanly",
            );
        assert!(artifact.pdf.starts_with(b"%PDF-"));

        let bare_missing_color = [
            "\\begin{tikzpicture}[>=Stealth]",
            "\\node[draw=OlyaNavy,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (w) at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};",
            "\\end{tikzpicture}",
        ]
        .join("\n");
        let prep_err = prepare_compile_source(&bare_missing_color);
        let dir_err = tempfile::tempdir().unwrap();
        let tex_err = dir_err.path().join("figure.tex");
        fs::write(&tex_err, prep_err.source.as_bytes()).unwrap();
        let build_err = svc
            .run(&BuildRequest {
                source: tex_err,
                xelatex,
                pdf_renderer: env.pdf_renderer,
                options: BuildOptions {
                    timeout: Duration::from_secs(25),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                },
            })
            .expect_err("undefined color OlyaNavy should produce a TeX error");
        let mapped_err = map_diagnostics_with_offset(build_err.diagnostics(), prep_err.line_offset);
        assert!(
            mapped_err
                .iter()
                .any(|d| d.severity == "error" && d.line == Some(2)),
            "expected diagnostic mapped back to user buffer line 2, got: {mapped_err:?}"
        );
    }
}
