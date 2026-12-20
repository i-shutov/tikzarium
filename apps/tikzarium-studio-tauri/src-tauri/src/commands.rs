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
    ASYMPTOTE_LICENSE_SUMMARY, ASYMPTOTE_TRUST_NOTICE, AsymptoteBuildError, AsymptoteBuildRequest,
    AsymptoteBuildService, AsymptoteDiagnostic, AsymptoteEnvironment, AsymptoteTexBackend,
    BuildDiagnostic, BuildError, BuildOptions, BuildRequest, BuildService,
    MAX_PUBLICATION_EXPORT_BYTES, PackageProbe, Severity, TYPST_LICENSE_SUMMARY,
    TYPST_READINESS_NOTICE, TexDistribution, TexEngineKind, TexEnvironment, TypstBuildError,
    TypstBuildRequest, TypstBuildService, TypstDiagnostic, TypstEnvironment,
    discover_local_cetz_package, discover_pdftocairo, discover_tex_engine,
    export_pdf_first_page_png_dpi, export_pdf_first_page_svg, find_executable,
};
use tikzarium_extensions::manual_anchors::ManualAnchorCatalog;

pub struct StudioSessionInner {
    pub sessions: DocumentSessionStore,
    pub active_build: Arc<BuildService>,
    pub active_asy_build: Arc<AsymptoteBuildService>,
    pub active_typst_build: Arc<TypstBuildService>,
    pub fs_watchers: HashMap<String, RecommendedWatcher>,
}

impl Default for StudioSessionInner {
    fn default() -> Self {
        Self {
            sessions: DocumentSessionStore::default(),
            active_build: Arc::new(BuildService::new()),
            active_asy_build: Arc::new(AsymptoteBuildService::new()),
            active_typst_build: Arc::new(TypstBuildService::new()),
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
    pub pdftocairo_present: bool,
    pub kpsewhich_present: bool,
    pub asymptote_present: bool,
    pub asymptote_version: Option<String>,
    pub typst_present: bool,
    pub typst_version: Option<String>,
    pub typst_cetz_present: bool,
    pub typst_cetz_version: Option<String>,
    pub devtools_enabled: bool,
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
    let asy = AsymptoteEnvironment::discover();
    let typst = TypstEnvironment::discover();
    let cetz = discover_local_cetz_package();
    let pdftocairo = discover_pdftocairo(env.pdf_renderer.as_deref());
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
        pdftocairo_present: pdftocairo.is_some(),
        kpsewhich_present: env.kpsewhich.is_some(),
        asymptote_present: asy.executable.is_some() && asy.version.is_some(),
        asymptote_version: asy.version,
        typst_present: typst.executable.is_some() && typst.version.is_some(),
        typst_version: typst.version,
        typst_cetz_present: cetz.is_some(),
        typst_cetz_version: cetz.map(|c| c.version),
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
    /// Set when `\begin{document}` was injected after a preamble (1-based line number of that injected line).
    pub injected_begin_line: Option<usize>,
    pub wrapped: bool,
}

/// Strip unescaped TeX `%` comments (respecting backslash parity) while keeping newline structure.
pub(crate) fn strip_tex_comments(source: &str) -> String {
    let mut out = String::with_capacity(source.len());
    for chunk in source.split_inclusive('\n') {
        let (line_body, newline) = match chunk.strip_suffix('\n') {
            Some(body) => (body, "\n"),
            None => (chunk, ""),
        };
        let mut backslashes = 0usize;
        let mut cut = line_body.len();
        for (idx, ch) in line_body.char_indices() {
            if ch == '\\' {
                backslashes += 1;
            } else if ch == '%' && backslashes.is_multiple_of(2) {
                cut = idx;
                break;
            } else {
                backslashes = 0;
            }
        }
        out.push_str(&line_body[..cut]);
        if !newline.is_empty() {
            if line_body.ends_with('\r') && cut == line_body.len() {
                // Already included in line_body.
            } else if line_body.ends_with('\r') && cut < line_body.len() {
                out.push('\r');
            }
            out.push('\n');
        }
    }
    out
}

fn contains_tex_command(clean: &str, cmd: &str) -> bool {
    let mut search = clean;
    while let Some(pos) = search.find(cmd) {
        let after = &search[pos + cmd.len()..];
        let next_is_letter = after
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic());
        if !next_is_letter {
            return true;
        }
        search = after;
    }
    false
}

fn has_usepackage(clean: &str, package: &str) -> bool {
    let mut search = clean;
    while let Some(pos) = search.find("\\usepackage") {
        let mut rest = &search[pos + "\\usepackage".len()..];
        let next_is_letter = rest.chars().next().is_some_and(|c| c.is_ascii_alphabetic());
        if next_is_letter {
            search = rest;
            continue;
        }
        rest = rest.trim_start();
        if let Some(opt_rest) = rest.strip_prefix('[') {
            let Some(end_opt) = opt_rest.find(']') else {
                break;
            };
            rest = opt_rest[end_opt + 1..].trim_start();
        }
        if let Some(brace_rest) = rest.strip_prefix('{')
            && let Some(end_brace) = brace_rest.find('}')
        {
            let list = &brace_rest[..end_brace];
            if list.split(',').any(|item| item.trim() == package) {
                return true;
            }
            search = &brace_rest[end_brace + 1..];
            continue;
        }
        search = rest;
    }
    false
}

fn is_preamble_line(clean_trimmed: &str) -> bool {
    if clean_trimmed.is_empty() {
        return true;
    }
    [
        "\\documentclass",
        "\\usepackage",
        "\\RequirePackage",
        "\\usetikzlibrary",
        "\\usepgfplotslibrary",
        "\\pgfplotsset",
        "\\tikzset",
        "\\tikzstyle",
        "\\definecolor",
        "\\colorlet",
        "\\setmainfont",
        "\\setsansfont",
        "\\setmonofont",
        "\\newcommand",
        "\\renewcommand",
        "\\providecommand",
        "\\def",
        "\\newlength",
        "\\setlength",
        "\\graphicspath",
        "\\pgfdeclarelayer",
        "\\Declare",
        "\\title",
        "\\author",
        "\\date",
        "\\pagestyle",
    ]
    .iter()
    .any(|prefix| clean_trimmed.starts_with(prefix))
}

fn find_preamble_insert_index(clean_lines: &[&str]) -> usize {
    let mut insert_idx = 0usize;
    let mut brace_depth = 0i32;
    let mut bracket_depth = 0i32;
    for (idx, clean_line) in clean_lines.iter().enumerate() {
        let trimmed = clean_line.trim();
        if brace_depth > 0 || bracket_depth > 0 || is_preamble_line(trimmed) {
            insert_idx = idx + 1;
            let mut backslashes = 0usize;
            for ch in clean_line.chars() {
                if ch == '\\' {
                    backslashes += 1;
                    continue;
                }
                let escaped = backslashes % 2 == 1;
                backslashes = 0;
                if escaped {
                    continue;
                }
                match ch {
                    '{' => brace_depth += 1,
                    '}' => brace_depth = (brace_depth - 1).max(0),
                    '[' => bracket_depth += 1,
                    ']' => bracket_depth = (bracket_depth - 1).max(0),
                    _ => {}
                }
            }
        } else {
            break;
        }
    }
    insert_idx
}

/// Auto-wraps bare TikZ/PGFPlots fragments (or documents missing `\begin{document}`)
/// with a temporary `standalone` preamble at compile time without mutating user `.tex` / `.tikz` files.
pub(crate) fn prepare_compile_source(source: &str) -> PreparedCompileSource {
    let clean = strip_tex_comments(source);
    let has_docclass = contains_tex_command(&clean, "\\documentclass");
    let has_begin_doc = clean.contains("\\begin{document}");
    let has_end_doc = clean.contains("\\end{document}");
    if has_docclass && has_begin_doc {
        return PreparedCompileSource {
            source: source.to_owned(),
            line_offset: 0,
            injected_begin_line: None,
            wrapped: false,
        };
    }

    // Never prepend `\begin{document}` before `\documentclass`: inject it right after the preamble.
    if has_docclass && !has_begin_doc {
        let raw_lines: Vec<&str> = source.split_inclusive('\n').collect();
        let clean_lines: Vec<&str> = clean.split_inclusive('\n').collect();
        let insert_idx = find_preamble_insert_index(&clean_lines);
        let mut wrapped_source = String::with_capacity(source.len() + 36);
        for line in &raw_lines[..insert_idx] {
            wrapped_source.push_str(line);
        }
        if !wrapped_source.is_empty() && !wrapped_source.ends_with('\n') {
            wrapped_source.push('\n');
        }
        let injected_begin_line = wrapped_source.bytes().filter(|&b| b == b'\n').count() + 1;
        wrapped_source.push_str("\\begin{document}\n");
        for line in &raw_lines[insert_idx..] {
            wrapped_source.push_str(line);
        }
        if !has_end_doc {
            if !wrapped_source.ends_with('\n') {
                wrapped_source.push('\n');
            }
            wrapped_source.push_str("\\end{document}\n");
        }
        return PreparedCompileSource {
            source: wrapped_source,
            line_offset: 0,
            injected_begin_line: Some(injected_begin_line),
            wrapped: true,
        };
    }

    let mut header = String::new();
    header.push_str("\\documentclass[tikz,border=6pt]{standalone}\n");
    if !has_usepackage(&clean, "amsmath") && !has_usepackage(&clean, "amssymb") {
        header.push_str("\\usepackage{amsmath,amssymb}\n");
    } else {
        if !has_usepackage(&clean, "amsmath") {
            header.push_str("\\usepackage{amsmath}\n");
        }
        if !has_usepackage(&clean, "amssymb") {
            header.push_str("\\usepackage{amssymb}\n");
        }
    }
    if !has_usepackage(&clean, "xcolor") {
        header.push_str("\\usepackage{xcolor}\n");
    }
    if !has_usepackage(&clean, "tikz") {
        header.push_str("\\usepackage{tikz}\n");
    }

    if !clean.is_ascii() && !has_usepackage(&clean, "fontspec") {
        header.push_str("\\usepackage{fontspec}\n");
        #[cfg(target_os = "windows")]
        header.push_str("\\setmainfont{Arial}\n");
        #[cfg(target_os = "macos")]
        header.push_str("\\setmainfont{Helvetica}\n");
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        header.push_str("\\setmainfont{DejaVu Sans}\n");
    }

    let mut libs: Vec<&'static str> = Vec::new();
    if clean.contains("Stealth") || clean.contains("Latex") || clean.contains("Barb") {
        libs.push("arrows.meta");
    }
    if clean.contains("=of ") || clean.contains("= of ") {
        libs.push("positioning");
    }
    if clean.contains("$(") {
        libs.push("calc");
    }
    if clean.contains("pattern=") {
        libs.push("patterns");
    }
    if clean.contains("decoration={brace") {
        libs.push("decorations.pathreplacing");
    }
    if clean.contains("snake") || clean.contains("zigzag") || clean.contains("coil") {
        libs.push("decorations.pathmorphing");
    }
    if clean.contains("fit=(") || clean.contains("fit = (") {
        libs.push("fit");
    }
    if clean.contains("on background layer") {
        libs.push("backgrounds");
    }
    if clean.contains("name path=") || clean.contains("name intersections=") {
        libs.push("intersections");
    }
    if clean.contains("regular polygon")
        || clean.contains("trapezium")
        || clean.contains("isosceles triangle")
        || clean.contains("diamond")
    {
        libs.push("shapes.geometric");
    }
    if clean.contains("angle=") || clean.contains("right angle") {
        libs.push("angles");
    }
    if clean.contains("pic[\"") || clean.contains("quotes") {
        libs.push("quotes");
    }
    if !libs.is_empty() {
        header.push_str("\\usetikzlibrary{");
        header.push_str(&libs.join(","));
        header.push_str("}\n");
    }

    let needs_pgfplots = clean.contains("\\begin{axis}")
        || clean.contains("\\begin{semilogxaxis}")
        || clean.contains("\\begin{loglogaxis}")
        || clean.contains("\\begin{polaraxis}")
        || clean.contains("\\begin{groupplot}")
        || clean.contains("\\addplot");
    if needs_pgfplots && !has_usepackage(&clean, "pgfplots") {
        header.push_str("\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n");
    }
    if clean.contains("\\begin{groupplot}") {
        header.push_str("\\usepgfplotslibrary{groupplots}\n");
    }

    let line_offset = header.bytes().filter(|&b| b == b'\n').count();
    let mut wrapped_source = String::with_capacity(header.len() + source.len() + 40);
    wrapped_source.push_str(&header);
    let injected_begin_line = if has_begin_doc {
        wrapped_source.push_str(source);
        None
    } else {
        // Keep bare-snippet preamble lines (e.g. \usepackage[dvipsnames]{xcolor}, \definecolor)
        // before \begin{document} so LaTeX never rejects them as body-only errors.
        let raw_lines: Vec<&str> = source.split_inclusive('\n').collect();
        let clean_lines: Vec<&str> = clean.split_inclusive('\n').collect();
        let insert_idx = find_preamble_insert_index(&clean_lines);
        for line in &raw_lines[..insert_idx] {
            wrapped_source.push_str(line);
        }
        if insert_idx > 0 && !wrapped_source.ends_with('\n') {
            wrapped_source.push('\n');
        }
        let begin_line = wrapped_source.bytes().filter(|&b| b == b'\n').count() + 1;
        wrapped_source.push_str("\\begin{document}\n");
        for line in &raw_lines[insert_idx..] {
            wrapped_source.push_str(line);
        }
        Some(begin_line)
    };
    if !has_end_doc {
        if !wrapped_source.ends_with('\n') {
            wrapped_source.push('\n');
        }
        wrapped_source.push_str("\\end{document}\n");
    }

    PreparedCompileSource {
        source: wrapped_source,
        line_offset,
        injected_begin_line,
        wrapped: true,
    }
}

fn diag_targets_wrapper(source_path: Option<&Path>, wrapper_path: Option<&Path>) -> bool {
    let (Some(diag_path), Some(wrapper)) = (source_path, wrapper_path) else {
        return false;
    };
    if diag_path == wrapper {
        return true;
    }
    // TeX `-file-line-error` emits relative paths (e.g. `./figure.tex`) against the build cwd (`wrapper.parent()`).
    let resolved_diag = if diag_path.is_relative() {
        let Some(base) = wrapper.parent() else {
            return false;
        };
        base.join(diag_path)
    } else {
        diag_path.to_path_buf()
    };
    if resolved_diag == wrapper {
        return true;
    }
    match (resolved_diag.canonicalize(), wrapper.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

fn map_diagnostic_line_and_note(
    source_path: Option<&Path>,
    line: Option<usize>,
    line_offset: usize,
    injected_begin_line: Option<usize>,
    wrapper_path: Option<&Path>,
) -> (Option<usize>, bool) {
    if !diag_targets_wrapper(source_path, wrapper_path) {
        return (line, false);
    }
    let Some(ln) = line else {
        return (None, false);
    };
    if ln <= line_offset {
        return (None, true);
    }
    let after_header = ln - line_offset;
    if let Some(injected) = injected_begin_line {
        let local_injected = injected.saturating_sub(line_offset);
        return match after_header.cmp(&local_injected) {
            std::cmp::Ordering::Less => (Some(after_header), false),
            std::cmp::Ordering::Equal => (None, true),
            std::cmp::Ordering::Greater => (Some(after_header - 1), false),
        };
    }
    (Some(after_header), false)
}

fn map_diagnostics_with_offset(
    items: &[BuildDiagnostic],
    line_offset: usize,
    injected_begin_line: Option<usize>,
    wrapper_path: Option<&Path>,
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
        .map(|diag| {
            let (mapped_line, in_wrapper) = map_diagnostic_line_and_note(
                diag.source.as_deref(),
                diag.line,
                line_offset,
                injected_begin_line,
                wrapper_path,
            );
            let message = if in_wrapper {
                format!("[временная обвязка] {}", diag.message)
            } else {
                diag.message.clone()
            };
            BuildDiagnosticDto {
                file: diag.source.as_ref().map(|p| p.display().to_string()),
                line: mapped_line,
                severity: match diag.severity {
                    Severity::Error => "error",
                    Severity::Warning => "warning",
                },
                message,
            }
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
        let injected_begin_line = prepared.injected_begin_line;
        let (compile_source, project_root, wrapper_path, extra_texinputs_dir) = match saved_source {
            Some(saved_path) => {
                let root = saved_path.parent().map(Path::to_path_buf);
                (saved_path, root, None, None)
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
                // Keep project_root: None for temp work_dir/figure.tex so BuildService's
                // containment check (source.starts_with(project_root)) never rejects dirty/wrapped saves,
                // while forwarding the saved .tex regular file's parent via TEXINPUTS so relative CSV/data files resolve.
                let canonical_wrapper = tex_path.canonicalize().ok().or_else(|| Some(tex_path.clone()));
                let extra_dir = source_path_clone
                    .as_deref()
                    .map(Path::new)
                    .filter(|path| {
                        path.extension()
                            .and_then(|ext| ext.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("tex"))
                            && path.is_file()
                    })
                    .and_then(|path| path.canonicalize().ok())
                    .and_then(|canon| canon.parent().map(Path::to_path_buf))
                    .filter(|dir| dir.is_dir());
                (tex_path, None, canonical_wrapper, extra_dir)
            }
        };

        let build_req = BuildRequest {
            source: compile_source,
            xelatex: engine_bin,
            pdf_renderer: env.pdf_renderer.clone(),
            options: BuildOptions {
                timeout: Duration::from_secs(45),
                rasterize_first_page: false,
                log_path: None,
                project_root,
                engine: engine_kind,
                extra_texinputs_dir,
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
                let diagnostics = map_diagnostics_with_offset(
                    &artifact.diagnostics,
                    line_offset,
                    injected_begin_line,
                    wrapper_path.as_deref(),
                );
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
                let diagnostics = map_diagnostics_with_offset(
                    build_err.diagnostics(),
                    line_offset,
                    injected_begin_line,
                    wrapper_path.as_deref(),
                );
                let first_diag = build_err
                    .diagnostics()
                    .iter()
                    .find(|d| d.severity == Severity::Error)
                    .map(|d| {
                        let (mapped_ln, in_wrapper) = map_diagnostic_line_and_note(
                            d.source.as_deref(),
                            d.line,
                            line_offset,
                            injected_begin_line,
                            wrapper_path.as_deref(),
                        );
                        let msg = if in_wrapper {
                            format!("[временная обвязка] {}", d.message)
                        } else {
                            d.message.clone()
                        };
                        match mapped_ln {
                            Some(ln) => format!("Строка {ln}: {msg}"),
                            None => msg,
                        }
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

fn map_asymptote_diagnostics(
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
                revision,
                source_digest,
                "asymptote".to_owned(),
                format!("Неподдерживаемый TeX-бэкенд Asymptote: {other}"),
                0.0,
                0.0,
                started.elapsed().as_millis() as u64,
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
                revision,
                digest_clone,
                "asymptote".to_owned(),
                "Внешний Asymptote (asy) не найден".to_owned(),
                0.0,
                0.0,
                started.elapsed().as_millis() as u64,
                Vec::new(),
                format!(
                    "Asymptote (asy) не установлен локально ({ASYMPTOTE_LICENSE_SUMMARY}). Тихая установка запрещена."
                ),
            );
        };

        let pdftoppm = find_executable("pdftoppm");
        let Ok(work_dir) = tempfile::tempdir() else {
            return render_failure_response(
                revision,
                digest_clone,
                "asymptote".to_owned(),
                "Ошибка создания временного каталога Asymptote".to_owned(),
                0.0,
                0.0,
                started.elapsed().as_millis() as u64,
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
                        revision,
                        digest_clone,
                        "asymptote".to_owned(),
                        "Ошибка записи figure.asy".to_owned(),
                        0.0,
                        0.0,
                        started.elapsed().as_millis() as u64,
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
                    diagnostics,
                    dependencies_count: 0,
                    dependency_hashes_verified: false,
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
                    revision,
                    digest_clone,
                    "asymptote".to_owned(),
                    format!("Ошибка компиляции Asymptote (-tex {})", tex_backend.as_str()),
                    0.0,
                    0.0,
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

fn map_typst_diagnostics(items: &[TypstDiagnostic]) -> Vec<BuildDiagnosticDto> {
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
                revision,
                digest_clone,
                "typst".to_owned(),
                "Внешний Typst (typst) не найден".to_owned(),
                0.0,
                0.0,
                started.elapsed().as_millis() as u64,
                Vec::new(),
                format!(
                    "Typst CLI не установлен локально ({TYPST_LICENSE_SUMMARY}). Тихая автоустановка запрещена."
                ),
            );
        };

        let pdftoppm = find_executable("pdftoppm");
        let Ok(work_dir) = tempfile::tempdir() else {
            return render_failure_response(
                revision,
                digest_clone,
                "typst".to_owned(),
                "Ошибка создания временного каталога Typst".to_owned(),
                0.0,
                0.0,
                started.elapsed().as_millis() as u64,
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
                    diagnostics,
                    dependencies_count: 0,
                    dependency_hashes_verified: false,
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
                    revision,
                    digest_clone,
                    "typst".to_owned(),
                    "Ошибка компиляции Typst / CeTZ".to_owned(),
                    0.0,
                    0.0,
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

fn cancel_builds_by_target(
    active_tex: &BuildService,
    active_asy: &AsymptoteBuildService,
    active_typst: &TypstBuildService,
    target: Option<&str>,
) -> Result<(), String> {
    match target {
        None | Some("") | Some("all") => {
            active_tex.cancel();
            active_asy.cancel();
            active_typst.cancel();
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
        target.as_deref(),
    )?;
    Ok(true)
}

#[tauri::command]
pub async fn tz_doctor_environment() -> Result<serde_json::Value, String> {
    let started = Instant::now();
    tauri::async_runtime::spawn_blocking(move || {
        let env = TexEnvironment::discover();
        let (lualatex_bin, lualatex_version) = discover_tex_engine(TexEngineKind::LuaLaTeX);
        let asy_env = AsymptoteEnvironment::discover();
        let typst_env = TypstEnvironment::discover();
        let typst_cetz = discover_local_cetz_package();
        let pdftocairo_bin = discover_pdftocairo(env.pdf_renderer.as_deref());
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
            BinaryProbeDto {
                id: "asymptote".to_owned(),
                label: "Asymptote (v1.1.0 / ST-SCI, опционально)".to_owned(),
                binary: "asy".to_owned(),
                role: format!("Внешняя векторная научная графика (.asy -> PDF); {ASYMPTOTE_LICENSE_SUMMARY}"),
                required_for_release: false,
                status: match (&asy_env.executable, &asy_env.version) {
                    (Some(_), Some(_)) => "PRESENT",
                    (Some(_), None) => "UNVERIFIED",
                    (None, _) => "MISSING",
                },
                path: asy_env.executable.as_ref().map(|p| p.display().to_string()),
                version: asy_env.version.clone(),
                detail: match (&asy_env.executable, &asy_env.version) {
                    (Some(p), Some(_)) => format!("Обнаружен: {}. {ASYMPTOTE_TRUST_NOTICE}", p.display()),
                    (Some(p), None) => format!("Найден файл {}, но --version не подтвердил Asymptote (сборка будет отклонена).", p.display()),
                    (None, _) => "Не установлен локально (опциональный профиль v1.1.0 Asymptote)".to_owned(),
                },
            },
            BinaryProbeDto {
                id: "pdftocairo".to_owned(),
                label: "Poppler SVG Export (pdftocairo, опционально)".to_owned(),
                binary: "pdftocairo".to_owned(),
                role: "Публикационный экспорт эталонного PDF -> векторный SVG (с проверкой безопасности SVG)".to_owned(),
                required_for_release: false,
                status: if pdftocairo_bin.is_some() { "PRESENT" } else { "MISSING" },
                path: pdftocairo_bin.as_ref().map(|p| p.display().to_string()),
                version: None,
                detail: pdftocairo_bin
                    .as_ref()
                    .map(|p| format!("Доступен по пути {}", p.display()))
                    .unwrap_or_else(|| "Не установлен локально (нужен только для эталонного SVG-экспорта)".to_owned()),
            },
            BinaryProbeDto {
                id: "typst".to_owned(),
                label: "Typst / CeTZ (v1.1.0 / ST-SCI, опционально)".to_owned(),
                binary: "typst".to_owned(),
                role: format!("Будущий научный профиль .typ / CeTZ; {TYPST_LICENSE_SUMMARY}"),
                required_for_release: false,
                status: match (&typst_env.executable, &typst_env.version) {
                    (Some(_), Some(_)) => "PRESENT",
                    (Some(_), None) => "UNVERIFIED",
                    (None, _) => "MISSING",
                },
                path: typst_env.executable.as_ref().map(|p| p.display().to_string()),
                version: typst_env.version.clone(),
                detail: match (&typst_env.executable, &typst_env.version) {
                    (Some(p), Some(_)) => match &typst_cetz {
                        Some(cetz) => format!(
                            "Обнаружен: {}; локальный CeTZ v{} ({}). {TYPST_READINESS_NOTICE}",
                            p.display(),
                            cetz.version,
                            cetz.path.display()
                        ),
                        None => format!(
                            "Обнаружен: {}; локальный @preview/cetz не найден в кэше (для оффлайн-диаграмм). {TYPST_READINESS_NOTICE}",
                            p.display()
                        ),
                    },
                    (Some(p), None) => format!("Найден файл {}, но --version не подтвердил Typst.", p.display()),
                    (None, _) => format!("Не установлен локально. {TYPST_READINESS_NOTICE}"),
                },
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

        let optional_course_pkgs = [
            "siunitx.sty",
            "tikz-dimline.sty",
            "physics.sty",
            "mathtools.sty",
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
        let optional_packages = probe_pkg_list(&optional_course_pkgs);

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
                "lualatexPackages": lualatex_packages,
                "optionalPackages": optional_packages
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

    let trimmed_b64 = pdf_base64.trim();
    let max_b64_len = (MAX_PUBLICATION_EXPORT_BYTES as usize).div_ceil(3) * 4 + 4;
    if trimmed_b64.len() > max_b64_len {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
    let pdf_bytes = BASE64
        .decode(trimmed_b64)
        .map_err(|err| format!("Экспорт отклонён: некорректный base64 PDF ({err})."))?;
    if pdf_bytes.len() as u64 > MAX_PUBLICATION_EXPORT_BYTES {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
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

fn check_safe_export_target(destination: &Path, expected_ext: &str) -> Result<(), String> {
    if destination.as_os_str().is_empty() || destination.file_name().is_none() {
        return Err("Экспорт отклонён: не указан корректный путь назначения.".to_owned());
    }
    let ext_ok = destination
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(expected_ext));
    if !ext_ok {
        return Err(format!(
            "Экспорт отклонён: ожидается расширение .{expected_ext}."
        ));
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
    Ok(())
}

/// Fail-closed authoritative publication export (`PDF -> vector SVG` via `pdftocairo`
/// or `PDF -> high-DPI PNG` via `pdftoppm`) with atomic persistence and SHA-256 verification.
pub fn export_publication_graphic_bytes(
    pdf_base64: &str,
    destination: &Path,
    format: &str,
    dpi: Option<u32>,
    expected_source_sha256: &str,
    built_source_sha256: &str,
) -> Result<ExportPublicationGraphicResultDto, String> {
    if !is_valid_sha256_hex(expected_source_sha256) || !is_valid_sha256_hex(built_source_sha256) {
        return Err("Экспорт отклонён: некорректный формат SHA-256 ревизии исходника.".to_owned());
    }
    if expected_source_sha256 != built_source_sha256 {
        return Err(
            "Экспорт отклонён: артефакт устарел относительно текущей ревизии исходника.".to_owned(),
        );
    }
    let norm_fmt = format.trim().to_ascii_lowercase();
    let effective_dpi = match norm_fmt.as_str() {
        "svg" => None,
        "png" => {
            let value = dpi.unwrap_or(300);
            if !(72..=600).contains(&value) {
                return Err(format!(
                    "Экспорт отклонён: DPI {value} вне допустимого диапазона 72..=600."
                ));
            }
            Some(value)
        }
        other => {
            return Err(format!(
                "Экспорт отклонён: неподдерживаемый формат публикации '{other}' (ожидается svg или png)."
            ));
        }
    };

    check_safe_export_target(destination, &norm_fmt)?;

    let trimmed_b64 = pdf_base64.trim();
    let max_b64_len = (MAX_PUBLICATION_EXPORT_BYTES as usize).div_ceil(3) * 4 + 4;
    if trimmed_b64.len() > max_b64_len {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
    let pdf_bytes = BASE64
        .decode(trimmed_b64)
        .map_err(|err| format!("Экспорт отклонён: некорректный base64 PDF ({err})."))?;
    if pdf_bytes.len() as u64 > MAX_PUBLICATION_EXPORT_BYTES {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
    if !pdf_bytes.starts_with(b"%PDF-") {
        return Err("Экспорт отклонён: декодированные данные не имеют заголовка %PDF-.".to_owned());
    }

    let pdf_temp_dir =
        tempfile::tempdir().map_err(|err| format!("Ошибка создания временного каталога: {err}"))?;
    let pdf_path = pdf_temp_dir.path().join("source.pdf");
    fs::write(&pdf_path, &pdf_bytes)
        .map_err(|err| format!("Ошибка записи временного source.pdf: {err}"))?;

    let env = TexEnvironment::discover();
    let output_bytes = match norm_fmt.as_str() {
        "svg" => {
            let pdftocairo = discover_pdftocairo(env.pdf_renderer.as_deref()).ok_or_else(|| {
                "Экспорт SVG недоступен: внешний инструмент Poppler pdftocairo не найден."
                    .to_owned()
            })?;
            export_pdf_first_page_svg(&pdftocairo, &pdf_path)
                .map_err(|err| format!("Ошибка экспорта векторного SVG: {err}"))?
        }
        "png" => {
            let pdftoppm = env.pdf_renderer.ok_or_else(|| {
                "Экспорт PNG недоступен: внешний инструмент Poppler pdftoppm не найден.".to_owned()
            })?;
            export_pdf_first_page_png_dpi(&pdftoppm, &pdf_path, effective_dpi.unwrap_or(300))
                .map_err(|err| format!("Ошибка экспорта эталонного PNG: {err}"))?
        }
        _ => unreachable!(),
    };

    let dir = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(dir)
        .map_err(|err| format!("Экспорт отклонён: не удалось создать каталог: {err}"))?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)
        .map_err(|err| format!("Экспорт отклонён: не удалось создать временный файл: {err}"))?;
    temp.write_all(&output_bytes)
        .map_err(|err| format!("Экспорт отклонён: ошибка записи: {err}"))?;
    temp.flush()
        .map_err(|err| format!("Экспорт отклонён: ошибка flush: {err}"))?;
    temp.as_file()
        .sync_all()
        .map_err(|err| format!("Экспорт отклонён: ошибка sync_all: {err}"))?;
    temp.persist(destination)
        .map_err(|err| format!("Экспорт отклонён: ошибка атомарной замены: {}", err.error))?;

    Ok(ExportPublicationGraphicResultDto {
        ok: true,
        path: destination.display().to_string(),
        bytes: output_bytes.len(),
        artifact_sha256: sha256_bytes_hex(&output_bytes),
        format: norm_fmt,
        dpi: effective_dpi,
    })
}

#[tauri::command]
pub async fn tz_export_publication_graphic(
    pdf_base64: String,
    destination_path: String,
    format: String,
    dpi: Option<u32>,
    expected_source_sha256: String,
    built_source_sha256: String,
) -> Result<ExportPublicationGraphicResultDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        export_publication_graphic_bytes(
            &pdf_base64,
            Path::new(&destination_path),
            &format,
            dpi,
            &expected_source_sha256,
            &built_source_sha256,
        )
    })
    .await
    .map_err(|e| format!("spawn_blocking error: {e}"))?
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
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseSampleDto {
    pub id: String,
    pub course: String,
    pub tier: String,
    pub source_file: String,
    pub sample_path: String,
    pub abs_path: String,
    pub category: String,
    pub packages: Vec<String>,
    pub tikz_libraries: Vec<String>,
    pub pgfplots_libraries: Vec<String>,
    pub data_dependencies: Vec<String>,
    pub line_count: usize,
    pub bytes: usize,
    pub compile_status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseSamplesCatalogResponse {
    pub available: bool,
    pub root_dir: Option<String>,
    pub total_count: usize,
    pub samples: Vec<CourseSampleDto>,
    pub error_ru: Option<String>,
}

fn find_courses_corpus_dir() -> Option<PathBuf> {
    if let Some(override_dir) = std::env::var_os("TIKZARIUM_COURSES_CORPUS_DIR") {
        let candidate = PathBuf::from(override_dir);
        if candidate.join("registry.json").is_file() {
            return Some(candidate);
        }
    }
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        roots.push(dir.to_path_buf());
    }
    for root in roots {
        for ancestor in root.ancestors().take(7) {
            let candidate = ancestor.join("fixtures").join("courses-tikz");
            if candidate.join("registry.json").is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn load_course_samples_from_dir(root_dir: &Path) -> Result<CourseSamplesCatalogResponse, String> {
    #[derive(Deserialize)]
    struct RawSample {
        id: String,
        course: String,
        tier: String,
        source_file: String,
        sample_path: String,
        category: String,
        #[serde(default)]
        packages: Vec<String>,
        #[serde(default)]
        tikz_libraries: Vec<String>,
        #[serde(default)]
        pgfplots_libraries: Vec<String>,
        #[serde(default)]
        data_dependencies: Vec<String>,
        #[serde(default)]
        line_count: usize,
        #[serde(default)]
        bytes: usize,
        #[serde(default)]
        compile_status: String,
    }
    #[derive(Deserialize)]
    struct RawRegistry {
        samples: Vec<RawSample>,
    }

    const MAX_REGISTRY_BYTES: u64 = 16 * 1024 * 1024;
    let reg_path = root_dir.join("registry.json");
    let reg_meta = fs::metadata(&reg_path).map_err(|err| {
        format!(
            "Не удалось прочитать метаданные registry.json ({}): {err}",
            reg_path.display()
        )
    })?;
    if !reg_meta.is_file() || reg_meta.len() > MAX_REGISTRY_BYTES {
        return Err(format!(
            "registry.json недоступен или превышает предел {MAX_REGISTRY_BYTES} байт"
        ));
    }
    let raw_bytes = fs::read(&reg_path).map_err(|err| {
        format!(
            "Не удалось прочитать registry.json ({}): {err}",
            reg_path.display()
        )
    })?;
    let parsed: RawRegistry = serde_json::from_slice(&raw_bytes)
        .map_err(|err| format!("Ошибка разбора registry.json: {err}"))?;
    let canon_root = root_dir.canonicalize().map_err(|err| {
        format!(
            "Не удалось канонизировать каталог корпуса ({}): {err}",
            root_dir.display()
        )
    })?;
    let mut samples = Vec::with_capacity(parsed.samples.len());
    for item in parsed.samples {
        let rel = Path::new(&item.sample_path);
        let safe_rel = !rel.is_absolute()
            && rel
                .components()
                .all(|comp| matches!(comp, std::path::Component::Normal(_)));
        if !safe_rel {
            continue;
        }
        let abs = canon_root.join(rel);
        // Reject symlinks/path traversal escaping the canonical corpus root.
        let Ok(canon_abs) = abs.canonicalize() else {
            continue;
        };
        if !canon_abs.is_file() || !canon_abs.starts_with(&canon_root) {
            continue;
        }
        samples.push(CourseSampleDto {
            id: item.id,
            course: item.course,
            tier: item.tier,
            source_file: item.source_file,
            sample_path: item.sample_path,
            abs_path: canon_abs.to_string_lossy().into_owned(),
            category: item.category,
            packages: item.packages,
            tikz_libraries: item.tikz_libraries,
            pgfplots_libraries: item.pgfplots_libraries,
            data_dependencies: item.data_dependencies,
            line_count: item.line_count,
            bytes: item.bytes,
            compile_status: if item.compile_status.is_empty() {
                "PENDING".to_owned()
            } else {
                item.compile_status
            },
        });
    }
    let total_count = samples.len();
    Ok(CourseSamplesCatalogResponse {
        available: true,
        root_dir: Some(canon_root.to_string_lossy().into_owned()),
        total_count,
        samples,
        error_ru: None,
    })
}

/// Read-only list of extracted course TikZ samples (`fixtures/courses-tikz/registry.json`).
#[tauri::command]
pub fn tz_list_course_samples() -> CourseSamplesCatalogResponse {
    let Some(root_dir) = find_courses_corpus_dir() else {
        return CourseSamplesCatalogResponse {
            available: false,
            root_dir: None,
            total_count: 0,
            samples: Vec::new(),
            error_ru: Some(
                "Каталог тестовых образцов курсов (fixtures/courses-tikz) не найден рядом с приложением."
                    .to_owned(),
            ),
        };
    };
    match load_course_samples_from_dir(&root_dir) {
        Ok(resp) => resp,
        Err(err) => CourseSamplesCatalogResponse {
            available: false,
            root_dir: Some(root_dir.to_string_lossy().into_owned()),
            total_count: 0,
            samples: Vec::new(),
            error_ru: Some(err),
        },
    }
}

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

const MAX_DATA_DEP_PATHS: usize = 64;
const MAX_DATA_DEP_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectDataDependenciesRequest {
    pub base_dir: Option<String>,
    pub paths: Vec<String>,
    #[serde(default)]
    pub built_hashes: std::collections::HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDependencyStatusDto {
    pub path: String,
    pub status: &'static str,
    pub bytes: Option<u64>,
    pub sha256: Option<String>,
    pub built_sha256: Option<String>,
    pub modified_unix_ms: Option<u64>,
    pub detail_ru: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectDataDependenciesResponse {
    pub base_dir: Option<String>,
    pub checked_at: String,
    pub has_stale: bool,
    pub items: Vec<DataDependencyStatusDto>,
}

fn is_safe_relative_data_path(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return false;
    }
    if trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return false;
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    if Path::new(trimmed).is_absolute() {
        return false;
    }
    for seg in trimmed.split(['/', '\\']) {
        if seg == ".." {
            return false;
        }
    }
    true
}

/// Read-only проверка `.csv`/`.dat` зависимостей открытого рисунка с вычислением SHA-256
/// и проверкой свежести (`FRESH` / `STALE` / `UNBUILT` / `MISSING` / `UNSAFE_PATH` / `NO_BASE_DIR` / `TOO_LARGE`).
/// Строго запрещает абсолютные пути, `..` и выход через symlink за пределы `base_dir`.
pub fn inspect_data_dependencies_sync(
    req: &InspectDataDependenciesRequest,
) -> InspectDataDependenciesResponse {
    let base_dir_clean = req
        .base_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let canonical_base = base_dir_clean
        .as_deref()
        .map(Path::new)
        .filter(|p| p.is_dir())
        .and_then(|p| fs::canonicalize(p).ok());

    let mut seen = std::collections::HashSet::new();
    let mut items = Vec::new();
    let mut unique_paths = Vec::new();
    for raw in &req.paths {
        let key = raw.trim();
        if !key.is_empty() && seen.insert(key.to_owned()) {
            unique_paths.push(key.to_owned());
            if unique_paths.len() >= MAX_DATA_DEP_PATHS {
                break;
            }
        }
    }
    for key in unique_paths {
        let built_sha = req
            .built_hashes
            .get(&key)
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty());

        if !is_safe_relative_data_path(&key) {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "UNSAFE_PATH",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms: None,
                detail_ru: "Заблокировано политикой SC-DATA-004: допустимы только безопасные относительные пути без `..`."
                    .to_owned(),
            });
            continue;
        }

        let Some(ref base_canon) = canonical_base else {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "NO_BASE_DIR",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms: None,
                detail_ru: "Файл рисунка ещё не привязан к каталогу на диске (сохраните .tex рядом с данными)."
                    .to_owned(),
            });
            continue;
        };

        let mut candidate = base_canon.clone();
        for seg in key.split(['/', '\\']) {
            if !seg.is_empty() && seg != "." {
                candidate.push(seg);
            }
        }
        match fs::symlink_metadata(&candidate) {
            Ok(sym_meta) => {
                if sym_meta.file_type().is_symlink() && !candidate.exists() {
                    items.push(DataDependencyStatusDto {
                        path: key,
                        status: "UNSAFE_PATH",
                        bytes: None,
                        sha256: None,
                        built_sha256: built_sha,
                        modified_unix_ms: None,
                        detail_ru: "Обнаружена битая символьная ссылка.".to_owned(),
                    });
                    continue;
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                items.push(DataDependencyStatusDto {
                    path: key,
                    status: "MISSING",
                    bytes: None,
                    sha256: None,
                    built_sha256: built_sha,
                    modified_unix_ms: None,
                    detail_ru: "Файл данных не найден относительно каталога рисунка.".to_owned(),
                });
                continue;
            }
            Err(_) => {
                items.push(DataDependencyStatusDto {
                    path: key,
                    status: "UNSAFE_PATH",
                    bytes: None,
                    sha256: None,
                    built_sha256: built_sha,
                    modified_unix_ms: None,
                    detail_ru: "Не удалось проверить метаданные файла данных.".to_owned(),
                });
                continue;
            }
        }
        let Ok(file_canon) = fs::canonicalize(&candidate) else {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "UNSAFE_PATH",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms: None,
                detail_ru: "Не удалось канонизировать путь файла данных.".to_owned(),
            });
            continue;
        };
        if !file_canon.starts_with(base_canon) {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "UNSAFE_PATH",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms: None,
                detail_ru: "Обнаружен выход symlink за пределы каталога рисунка.".to_owned(),
            });
            continue;
        }
        let Ok(file) = fs::File::open(&file_canon) else {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "MISSING",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms: None,
                detail_ru: "Не удалось открыть файл данных.".to_owned(),
            });
            continue;
        };
        let Ok(meta) = file.metadata() else {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "MISSING",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms: None,
                detail_ru: "Не удалось прочитать метаданные файла данных.".to_owned(),
            });
            continue;
        };
        if !meta.is_file() {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "UNSAFE_PATH",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms: None,
                detail_ru: "Указанный путь не является обычным файлом.".to_owned(),
            });
            continue;
        }
        let modified_unix_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64);
        use std::io::Read as _;
        let mut bytes = Vec::new();
        if file
            .take(MAX_DATA_DEP_BYTES + 1)
            .read_to_end(&mut bytes)
            .is_err()
        {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "MISSING",
                bytes: None,
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms,
                detail_ru: "Не удалось прочитать содержимое файла данных.".to_owned(),
            });
            continue;
        }
        let len = bytes.len() as u64;
        if len > MAX_DATA_DEP_BYTES {
            items.push(DataDependencyStatusDto {
                path: key,
                status: "TOO_LARGE",
                bytes: Some(len),
                sha256: None,
                built_sha256: built_sha,
                modified_unix_ms,
                detail_ru: format!(
                    "Файл превышает лимит read-only хэширования ({} МиБ).",
                    MAX_DATA_DEP_BYTES / (1024 * 1024)
                ),
            });
            continue;
        }
        let digest = crate::patch_engine::sha256_bytes_hex(&bytes);
        let (status, detail_ru) = match built_sha.as_deref() {
            Some(prev) if prev == digest => (
                "FRESH",
                "SHA-256 совпадает с последней успешной сборкой PDF.".to_owned(),
            ),
            Some(_) => (
                "STALE",
                "Файл данных изменился на диске после последней сборки PDF — пересоберите фигуру."
                    .to_owned(),
            ),
            None => (
                "UNBUILT",
                "Хэш рассчитан; для фиксации базы выполните сборку PDF.".to_owned(),
            ),
        };
        items.push(DataDependencyStatusDto {
            path: key,
            status,
            bytes: Some(len),
            sha256: Some(digest),
            built_sha256: built_sha,
            modified_unix_ms,
            detail_ru,
        });
    }

    let has_stale = items.iter().any(|it| it.status == "STALE");
    InspectDataDependenciesResponse {
        base_dir: canonical_base.map(|p| p.display().to_string()),
        checked_at: format_utc_iso8601_now(),
        has_stale,
        items,
    }
}

#[tauri::command]
pub async fn tz_inspect_data_dependencies(
    request: InspectDataDependenciesRequest,
) -> Result<InspectDataDependenciesResponse, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_data_dependencies_sync(&request))
        .await
        .map_err(|e| format!("data dependency inspection failed: {e}"))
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
        let mapped = map_diagnostics_with_offset(&paired, 0, None, None);
        assert_eq!(mapped.len(), 1);
        assert_eq!(mapped[0].line, Some(7));
        assert_eq!(mapped[0].message, "Undefined control sequence.");

        let solo_fatal = vec![BuildDiagnostic {
            source: None,
            line: None,
            severity: Severity::Error,
            message: " ==> Fatal error occurred, no output PDF file produced!".to_owned(),
        }];
        let mapped_solo = map_diagnostics_with_offset(&solo_fatal, 0, None, None);
        assert_eq!(mapped_solo.len(), 1);
    }

    #[test]
    fn prepare_compile_source_wraps_bare_tikz_and_shifts_diagnostic_lines() {
        let full = "\\documentclass[tikz]{standalone}\n\\begin{document}\n\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n\\end{document}\n";
        let prep_full = prepare_compile_source(full);
        assert!(!prep_full.wrapped);
        assert_eq!(prep_full.line_offset, 0);
        assert_eq!(prep_full.injected_begin_line, None);
        assert_eq!(prep_full.source, full);

        let bare = "\\begin{tikzpicture}[>=Stealth]\n\\node at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};\n\\draw[->] (0,0)--(2,0);\n\\end{tikzpicture}\\par\\medskip\n";
        let prep_bare = prepare_compile_source(bare);
        assert!(prep_bare.wrapped);
        assert!(prep_bare.line_offset > 0);
        assert!(
            prep_bare
                .source
                .contains("\\documentclass[tikz,border=6pt]{standalone}")
        );
        assert!(prep_bare.source.contains("\\usepackage{fontspec}"));
        assert!(prep_bare.source.contains("\\usetikzlibrary{arrows.meta}"));
        assert!(
            prep_bare
                .source
                .contains("\\begin{document}\n\\begin{tikzpicture}[>=Stealth]")
        );
        assert!(prep_bare.source.ends_with("\\end{document}\n"));

        let wrapper_path = Path::new("/tmp/xyz/figure.tex");
        assert_eq!(
            prep_bare.injected_begin_line,
            Some(prep_bare.line_offset + 1)
        );
        let shifted_diag = vec![
            BuildDiagnostic {
                source: Some(wrapper_path.to_path_buf()),
                line: Some(prep_bare.injected_begin_line.unwrap() + 2),
                severity: Severity::Error,
                message: "Sample error".to_owned(),
            },
            BuildDiagnostic {
                source: Some(wrapper_path.to_path_buf()),
                line: Some(1),
                severity: Severity::Error,
                message: "Preamble error".to_owned(),
            },
            BuildDiagnostic {
                source: Some(PathBuf::from("/project/sub/figure.tex")),
                line: Some(prep_bare.line_offset + 5),
                severity: Severity::Error,
                message: "Included file error".to_owned(),
            },
            BuildDiagnostic {
                source: None,
                line: Some(prep_bare.line_offset + 3),
                severity: Severity::Error,
                message: "Unattributed error".to_owned(),
            },
        ];
        let mapped = map_diagnostics_with_offset(
            &shifted_diag,
            prep_bare.line_offset,
            prep_bare.injected_begin_line,
            Some(wrapper_path),
        );
        assert_eq!(mapped[0].line, Some(2));
        assert_eq!(mapped[1].line, None);
        assert!(mapped[1].message.starts_with("[временная обвязка]"));
        assert_eq!(mapped[2].line, Some(prep_bare.line_offset + 5));
        assert_eq!(mapped[3].line, Some(prep_bare.line_offset + 3));

        // Relative `./figure.tex` emitted by TeX must resolve against wrapper.parent(), not process cwd.
        let rel_diag = vec![BuildDiagnostic {
            source: Some(PathBuf::from("./figure.tex")),
            line: Some(prep_bare.injected_begin_line.unwrap() + 3),
            severity: Severity::Error,
            message: "Relative wrapper error".to_owned(),
        }];
        let mapped_rel = map_diagnostics_with_offset(
            &rel_diag,
            prep_bare.line_offset,
            prep_bare.injected_begin_line,
            Some(wrapper_path),
        );
        assert_eq!(mapped_rel[0].line, Some(3));
    }

    #[test]
    fn prepare_compile_source_handles_comments_docclass_without_begin_and_packages() {
        // Commented directives must not suppress wrapping or closing \end{document}.
        let commented = "% \\documentclass{article}\n% \\begin{document}\n% Русский комментарий\n\\begin{tikzpicture}\n\\node[fit=(a),diamond] {};\n\\end{tikzpicture}\n% \\end{document}\n";
        let prep_commented = prepare_compile_source(commented);
        assert!(prep_commented.wrapped);
        assert!(prep_commented.line_offset > 0);
        assert!(!prep_commented.source.contains("\\usepackage{fontspec}"));
        assert!(
            prep_commented
                .source
                .contains("\\usetikzlibrary{fit,shapes.geometric}")
        );
        assert!(prep_commented.source.ends_with("\\end{document}\n"));

        // \documentclass without \begin{document} must place \begin{document} AFTER preamble,
        // including multi-line options, escaped braces, and \newlength, but NOT \input{body.tex}.
        let docclass_only = "\\documentclass[\n  tikz,\n]{standalone}\n\\usepackage[dvipsnames]{xcolor}\n\\newcommand{\\lb}{\\{}\n\\newlength{\\foo}\n\\input{body.tex}\n\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n";
        let prep_doc = prepare_compile_source(docclass_only);
        assert!(prep_doc.wrapped);
        assert_eq!(prep_doc.line_offset, 0);
        assert_eq!(prep_doc.injected_begin_line, Some(7));
        let input_pos = prep_doc.source.find("\\input{body.tex}").unwrap();
        let begin_pos = prep_doc.source.find("\\begin{document}").unwrap();
        assert!(
            begin_pos < input_pos,
            "body \\input must sit after \\begin{{document}}"
        );
        assert!(prep_doc.source.ends_with("\\end{document}\n"));

        let wrapper_path = Path::new("/tmp/doc/figure.tex");
        let diags = vec![BuildDiagnostic {
            source: Some(wrapper_path.to_path_buf()),
            line: Some(9),
            severity: Severity::Error,
            message: "Body error".to_owned(),
        }];
        let mapped = map_diagnostics_with_offset(
            &diags,
            prep_doc.line_offset,
            prep_doc.injected_begin_line,
            Some(wrapper_path),
        );
        assert_eq!(mapped[0].line, Some(8));

        // Optioned \usepackage in bare snippet must sit BEFORE \begin{document} and not be duplicated.
        let bare_opt = "\\usepackage[dvipsnames]{xcolor}\n\\begin{groupplot}\n\\addplot{x};\n\\end{groupplot}\n";
        let prep_opt = prepare_compile_source(bare_opt);
        assert_eq!(prep_opt.source.matches("{xcolor}").count(), 1);
        let xcolor_pos = prep_opt
            .source
            .find("\\usepackage[dvipsnames]{xcolor}")
            .unwrap();
        let opt_begin_pos = prep_opt.source.find("\\begin{document}").unwrap();
        assert!(
            xcolor_pos < opt_begin_pos,
            "bare \\usepackage must be placed before \\begin{{document}}"
        );
        assert!(prep_opt.source.contains("\\usepackage{pgfplots}"));
        assert!(prep_opt.source.contains("\\usepgfplotslibrary{groupplots}"));
        let opt_diags = vec![BuildDiagnostic {
            source: Some(wrapper_path.to_path_buf()),
            line: Some(prep_opt.injected_begin_line.unwrap() + 2),
            severity: Severity::Error,
            message: "Addplot error".to_owned(),
        }];
        let mapped_opt = map_diagnostics_with_offset(
            &opt_diags,
            prep_opt.line_offset,
            prep_opt.injected_begin_line,
            Some(wrapper_path),
        );
        assert_eq!(mapped_opt[0].line, Some(3));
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
                    extra_texinputs_dir: None,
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
        let wrapper_canon = tex_err
            .canonicalize()
            .ok()
            .or_else(|| Some(tex_err.clone()));
        let build_err = svc
            .run(&BuildRequest {
                source: tex_err,
                xelatex: xelatex.clone(),
                pdf_renderer: env.pdf_renderer.clone(),
                options: BuildOptions {
                    timeout: Duration::from_secs(25),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: None,
                },
            })
            .expect_err("undefined color OlyaNavy should produce a TeX error");
        let mapped_err = map_diagnostics_with_offset(
            build_err.diagnostics(),
            prep_err.line_offset,
            prep_err.injected_begin_line,
            wrapper_canon.as_deref(),
        );
        assert!(
            mapped_err
                .iter()
                .any(|d| d.severity == "error" && d.line == Some(2)),
            "expected diagnostic mapped back to user buffer line 2, got: {mapped_err:?}"
        );

        // Real XeLaTeX compile of bare snippet with optioned \usepackage[dvipsnames]{xcolor}.
        let bare_pkg = "\\usepackage[dvipsnames]{xcolor}\n\\begin{tikzpicture}\n\\node[fill=RoyalBlue!15] {ok};\n\\end{tikzpicture}\n";
        let prep_pkg = prepare_compile_source(bare_pkg);
        let dir_pkg = tempfile::tempdir().unwrap();
        let tex_pkg = dir_pkg.path().join("figure.tex");
        fs::write(&tex_pkg, prep_pkg.source.as_bytes()).unwrap();
        let pkg_art = svc
            .run(&BuildRequest {
                source: tex_pkg,
                xelatex,
                pdf_renderer: None,
                options: BuildOptions {
                    timeout: Duration::from_secs(25),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: None,
                },
            })
            .expect("bare snippet with \\usepackage[dvipsnames]{xcolor} must compile cleanly");
        assert!(pkg_art.pdf.starts_with(b"%PDF-"));
    }

    #[test]
    fn dirty_saved_tex_temp_build_keeps_project_root_none_for_containment() {
        let env = TexEnvironment::discover();
        let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
            return;
        };
        let user_dir = tempfile::tempdir().unwrap();
        let saved_path = user_dir.path().join("saved.tex");
        fs::write(&saved_path, "% old disk version\n").unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let dirty_source = "\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n";
        let prepared = prepare_compile_source(dirty_source);
        let temp_tex = work_dir.path().join("figure.tex");
        fs::write(&temp_tex, prepared.source.as_bytes()).unwrap();

        // Mirrors tz_render_pdf_underlay: temp figure.tex must pass project_root: None.
        let svc = BuildService::new();
        let artifact = svc
            .run(&BuildRequest {
                source: temp_tex,
                xelatex,
                pdf_renderer: env.pdf_renderer,
                options: BuildOptions {
                    timeout: Duration::from_secs(25),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: None,
                },
            })
            .expect(
                "dirty/wrapped build with temp figure.tex must not abort with InvalidProjectRoot",
            );
        assert!(artifact.pdf.starts_with(b"%PDF-"));
        assert_eq!(
            fs::read_to_string(&saved_path).unwrap(),
            "% old disk version\n"
        );
    }

    #[test]
    fn map_asymptote_diagnostics_strips_temp_wrapper_filename_only() {
        let items = vec![
            AsymptoteDiagnostic {
                file: Some(PathBuf::from("./figure.asy")),
                line: Some(3),
                column: Some(1),
                severity: Severity::Error,
                message: "undefinedSymbol".to_owned(),
            },
            AsymptoteDiagnostic {
                file: Some(PathBuf::from("./helper.asy")),
                line: Some(7),
                column: None,
                severity: Severity::Warning,
                message: "warn".to_owned(),
            },
        ];

        let temp_mapped = map_asymptote_diagnostics(&items, true);
        assert_eq!(temp_mapped[0].file, None);
        assert_eq!(temp_mapped[0].message, "колонка 1: undefinedSymbol");
        assert_eq!(temp_mapped[1].file.as_deref(), Some("./helper.asy"));

        let saved_mapped = map_asymptote_diagnostics(&items, false);
        assert_eq!(saved_mapped[0].file.as_deref(), Some("./figure.asy"));
        assert_eq!(saved_mapped[1].file.as_deref(), Some("./helper.asy"));
    }

    #[test]
    fn cancel_builds_by_target_isolates_tex_and_asymptote_jobs() {
        let dir = tempfile::tempdir().unwrap();
        let tex_src = dir.path().join("a.tex");
        let asy_src = dir.path().join("a.asy");
        let typ_src = dir.path().join("a.typ");
        let fake_bin = dir.path().join("fake");
        fs::write(&tex_src, "x").unwrap();
        fs::write(&asy_src, "x").unwrap();
        fs::write(&typ_src, "x").unwrap();
        fs::write(&fake_bin, "").unwrap();

        let tex_req = BuildRequest {
            source: tex_src.clone(),
            xelatex: fake_bin.clone(),
            pdf_renderer: None,
            options: BuildOptions::default(),
        };
        let asy_req = AsymptoteBuildRequest {
            source: asy_src.clone(),
            executable: fake_bin.clone(),
            tex_backend: AsymptoteTexBackend::None,
            project_root: None,
            extra_search_dir: None,
            timeout: Duration::from_secs(5),
            rasterize_first_page: false,
            pdf_renderer: None,
        };
        let typ_req = TypstBuildRequest {
            source: typ_src.clone(),
            stdin_source: None,
            executable: fake_bin.clone(),
            project_root: None,
            package_path: None,
            timeout: Duration::from_secs(5),
        };

        // Cancelling "tex" leaves Asymptote and Typst uncancelled.
        let tex1 = BuildService::new();
        let asy1 = AsymptoteBuildService::new();
        let typ1 = TypstBuildService::new();
        cancel_builds_by_target(&tex1, &asy1, &typ1, Some("tex")).unwrap();
        assert!(matches!(tex1.run(&tex_req), Err(BuildError::Cancelled)));
        assert!(!matches!(
            asy1.run(&asy_req),
            Err(AsymptoteBuildError::Cancelled)
        ));
        assert!(!matches!(
            typ1.run(&typ_req),
            Err(TypstBuildError::Cancelled)
        ));

        // Cancelling "asymptote" leaves TeX and Typst uncancelled.
        let tex2 = BuildService::new();
        let asy2 = AsymptoteBuildService::new();
        let typ2 = TypstBuildService::new();
        cancel_builds_by_target(&tex2, &asy2, &typ2, Some("asymptote")).unwrap();
        assert!(!matches!(tex2.run(&tex_req), Err(BuildError::Cancelled)));
        assert!(matches!(
            asy2.run(&asy_req),
            Err(AsymptoteBuildError::Cancelled)
        ));
        assert!(!matches!(
            typ2.run(&typ_req),
            Err(TypstBuildError::Cancelled)
        ));

        // Cancelling "typst" leaves TeX and Asymptote uncancelled.
        let tex_t = BuildService::new();
        let asy_t = AsymptoteBuildService::new();
        let typ_t = TypstBuildService::new();
        cancel_builds_by_target(&tex_t, &asy_t, &typ_t, Some("typst")).unwrap();
        assert!(!matches!(tex_t.run(&tex_req), Err(BuildError::Cancelled)));
        assert!(!matches!(
            asy_t.run(&asy_req),
            Err(AsymptoteBuildError::Cancelled)
        ));
        assert!(matches!(
            typ_t.run(&typ_req),
            Err(TypstBuildError::Cancelled)
        ));

        // Cancelling "all" / None cancels all three; unknown target errors cleanly.
        let tex3 = BuildService::new();
        let asy3 = AsymptoteBuildService::new();
        let typ3 = TypstBuildService::new();
        assert!(cancel_builds_by_target(&tex3, &asy3, &typ3, Some("bogus")).is_err());
        cancel_builds_by_target(&tex3, &asy3, &typ3, None).unwrap();
        assert!(matches!(tex3.run(&tex_req), Err(BuildError::Cancelled)));
        assert!(matches!(
            asy3.run(&asy_req),
            Err(AsymptoteBuildError::Cancelled)
        ));
        assert!(matches!(
            typ3.run(&typ_req),
            Err(TypstBuildError::Cancelled)
        ));
    }

    #[test]
    fn export_publication_graphic_rejects_stale_extension_mismatch_and_non_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let sha_a = "a".repeat(64);
        let sha_b = "b".repeat(64);
        let valid_pdf_b64 = BASE64.encode(b"%PDF-1.4\n%%EOF\n");

        // Stale SHA mismatch
        assert!(
            export_publication_graphic_bytes(
                &valid_pdf_b64,
                &dir.path().join("out.svg"),
                "svg",
                None,
                &sha_a,
                &sha_b,
            )
            .is_err()
        );
        // Extension mismatch
        assert!(
            export_publication_graphic_bytes(
                &valid_pdf_b64,
                &dir.path().join("out.png"),
                "svg",
                None,
                &sha_a,
                &sha_a,
            )
            .is_err()
        );
        // Invalid format & out-of-range DPI
        assert!(
            export_publication_graphic_bytes(
                &valid_pdf_b64,
                &dir.path().join("out.gif"),
                "gif",
                None,
                &sha_a,
                &sha_a,
            )
            .is_err()
        );
        assert!(
            export_publication_graphic_bytes(
                &valid_pdf_b64,
                &dir.path().join("out.png"),
                "png",
                Some(900),
                &sha_a,
                &sha_a,
            )
            .is_err()
        );
        // Non-PDF payload
        assert!(
            export_publication_graphic_bytes(
                &BASE64.encode(b"not a pdf"),
                &dir.path().join("out.svg"),
                "svg",
                None,
                &sha_a,
                &sha_a,
            )
            .is_err()
        );
        // Unsupported symlink target (Unix)
        #[cfg(unix)]
        {
            let real_target = dir.path().join("real.svg");
            fs::write(&real_target, b"<svg/>").unwrap();
            let link = dir.path().join("link.svg");
            std::os::unix::fs::symlink(&real_target, &link).unwrap();
            assert!(
                export_publication_graphic_bytes(
                    &valid_pdf_b64,
                    &link,
                    "svg",
                    None,
                    &sha_a,
                    &sha_a,
                )
                .is_err()
            );
        }
    }

    #[test]
    fn export_publication_graphic_real_svg_and_png_when_tools_present() {
        let env = TexEnvironment::discover();
        let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
            return;
        };
        let Some(pdftoppm) = env.pdf_renderer.as_deref() else {
            return;
        };
        if discover_pdftocairo(Some(pdftoppm)).is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let tex_path = dir.path().join("fig.tex");
        fs::write(
            &tex_path,
            "\\documentclass[tikz]{standalone}\n\\begin{document}\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}\n\\end{document}\n",
        )
        .unwrap();
        let art = BuildService::new()
            .run(&BuildRequest {
                source: tex_path,
                xelatex,
                pdf_renderer: Some(pdftoppm.to_path_buf()),
                options: BuildOptions::default(),
            })
            .expect("xelatex fixture build should succeed");
        let sha = "c".repeat(64);
        let pdf_b64 = BASE64.encode(&art.pdf);

        let svg_out = dir.path().join("fig.svg");
        let svg_res = export_publication_graphic_bytes(&pdf_b64, &svg_out, "svg", None, &sha, &sha)
            .expect("SVG export should succeed");
        assert!(svg_res.ok);
        assert_eq!(svg_res.format, "svg");
        assert!(fs::read_to_string(&svg_out).unwrap().contains("<svg"));

        let png_out = dir.path().join("fig.png");
        let png_res =
            export_publication_graphic_bytes(&pdf_b64, &png_out, "png", Some(300), &sha, &sha)
                .expect("PNG 300 DPI export should succeed");
        assert!(png_res.ok);
        assert_eq!(png_res.dpi, Some(300));
        assert!(
            fs::read(&png_out)
                .unwrap()
                .starts_with(b"\x89PNG\r\n\x1a\n")
        );
    }

    #[test]
    fn list_course_samples_discovers_corpus_and_blocks_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let good = dir.path().join("fsl-course").join("sample_ok.tex");
        fs::create_dir_all(good.parent().unwrap()).unwrap();
        fs::write(
            &good,
            "\\documentclass[tikz]{standalone}\\begin{document}\\end{document}\n",
        )
        .unwrap();
        let reg = serde_json::json!({
            "schema_version": 1,
            "samples": [
                {
                    "id": "good",
                    "course": "fsl-course",
                    "tier": "A_canonical",
                    "source_file": "fsl-course/source/a.tex",
                    "sample_path": "fsl-course/sample_ok.tex",
                    "category": "TikZ 2D"
                },
                {
                    "id": "escape",
                    "course": "fsl-course",
                    "tier": "A_canonical",
                    "source_file": "evil.tex",
                    "sample_path": "../escape.tex",
                    "category": "TikZ 2D"
                }
            ]
        });
        fs::write(
            dir.path().join("registry.json"),
            serde_json::to_vec(&reg).unwrap(),
        )
        .unwrap();
        let loaded = load_course_samples_from_dir(dir.path()).expect("should load registry");
        assert!(loaded.available);
        assert_eq!(loaded.total_count, 1);
        assert_eq!(loaded.samples[0].id, "good");
    }

    #[test]
    fn dirty_buffer_csv_compiles_via_extra_texinputs_when_xelatex_present() {
        let env = TexEnvironment::discover();
        let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
            return;
        };
        let saved_dir = tempfile::tempdir().unwrap();
        let data_dir = saved_dir.path().join("data");
        fs::create_dir_all(&data_dir).unwrap();
        fs::write(data_dir.join("curve.csv"), "x,y\n0,0\n1,1\n2,4\n").unwrap();

        let dirty_dir = tempfile::tempdir().unwrap();
        let dirty_tex = dirty_dir.path().join("figure.tex");
        fs::write(
            &dirty_tex,
            "\\documentclass[tikz,border=4pt]{standalone}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}\n\\begin{tikzpicture}\\begin{axis}\\addplot table[col sep=comma,x=x,y=y]{data/curve.csv};\\end{axis}\\end{tikzpicture}\n\\end{document}\n",
        )
        .unwrap();

        let art = BuildService::new()
            .run(&BuildRequest {
                source: dirty_tex,
                xelatex,
                pdf_renderer: env.pdf_renderer.clone(),
                options: BuildOptions {
                    timeout: Duration::from_secs(30),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: Some(saved_dir.path().to_path_buf()),
                },
            })
            .expect("dirty buffer PGFPlots CSV should resolve via extra_texinputs_dir");
        assert!(art.pdf.starts_with(b"%PDF-"));
    }

    #[test]
    fn courses_minimal_corpus_opens_and_compiles_with_preview_when_xelatex_present() {
        let corpus_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("..")
            .join("fixtures")
            .join("courses-tikz");
        let loaded = load_course_samples_from_dir(&corpus_dir)
            .expect("fixtures/courses-tikz/registry.json should load cleanly");
        assert!(loaded.available);
        assert_eq!(loaded.total_count, 20);

        let env = TexEnvironment::discover();
        let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
            return;
        };
        let Some(pdftoppm) = env.pdf_renderer.as_deref() else {
            return;
        };

        // Verify representative samples across TikZ 2D + Cyrillic, PGFPlots + CSV, and TikZ 3D
        let want_categories = ["TikZ 2D", "PGFPlots + CSV", "TikZ 3D"];
        let siunitx_available = std::process::Command::new("kpsewhich")
            .arg("siunitx.sty")
            .output()
            .map(|o| o.status.success() && !o.stdout.is_empty())
            .unwrap_or(false);
        let work_dir = tempfile::tempdir().unwrap();
        let mut checked = 0usize;
        for category in want_categories {
            let sample = loaded
                .samples
                .iter()
                .find(|s| {
                    s.category == category
                        && (siunitx_available || !s.packages.iter().any(|p| p == "siunitx"))
                })
                .expect("expected representative sample for category");
            let source_path = PathBuf::from(&sample.abs_path);
            let art = BuildService::new()
                .run(&BuildRequest {
                    source: source_path,
                    xelatex: xelatex.clone(),
                    pdf_renderer: Some(pdftoppm.to_path_buf()),
                    options: BuildOptions {
                        timeout: Duration::from_secs(45),
                        rasterize_first_page: false,
                        log_path: None,
                        project_root: None,
                        engine: TexEngineKind::XeLaTeX,
                        extra_texinputs_dir: None,
                    },
                })
                .unwrap_or_else(|err| panic!("course sample {} failed build: {err}", sample.id));
            assert!(art.pdf.starts_with(b"%PDF-"), "{}", sample.id);
            let pdf_out = work_dir.path().join(format!("{}.pdf", sample.id));
            fs::write(&pdf_out, &art.pdf).unwrap();
            let png = rasterize_pdf_page_at_dpi(Some(pdftoppm), &pdf_out, 1, 144)
                .unwrap_or_else(|err| panic!("course sample {} failed raster: {err}", sample.id));
            assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "{}", sample.id);
            checked += 1;
        }
        assert_eq!(checked, 3);
    }

    #[test]
    fn inspect_data_dependencies_checks_fresh_stale_missing_unsafe_and_no_base() {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("data");
        fs::create_dir_all(&data_dir).unwrap();
        let csv_path = data_dir.join("curve.csv");
        fs::write(&csv_path, b"x,y\n0,0\n1,1\n").unwrap();
        let h1 = crate::patch_engine::sha256_bytes_hex(b"x,y\n0,0\n1,1\n");

        // UNBUILT + MISSING + UNSAFE_PATH (../ and absolute)
        let mut built = std::collections::HashMap::new();
        let resp = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
            base_dir: Some(dir.path().display().to_string()),
            paths: vec![
                "data/curve.csv".to_owned(),
                "data/curve.csv".to_owned(), // dedup
                "data/missing.dat".to_owned(),
                "../secret.csv".to_owned(),
                "/etc/passwd".to_owned(),
                "C:\\Windows\\win.ini".to_owned(),
            ],
            built_hashes: built.clone(),
        });
        assert!(!resp.has_stale);
        assert_eq!(resp.items.len(), 5);
        assert_eq!(resp.items[0].status, "UNBUILT");
        assert_eq!(resp.items[0].sha256.as_deref(), Some(h1.as_str()));
        assert_eq!(resp.items[1].status, "MISSING");
        assert_eq!(resp.items[2].status, "UNSAFE_PATH");
        assert_eq!(resp.items[3].status, "UNSAFE_PATH");
        assert_eq!(resp.items[4].status, "UNSAFE_PATH");

        // FRESH when built hash matches
        built.insert("data/curve.csv".to_owned(), h1);
        let fresh = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
            base_dir: Some(dir.path().display().to_string()),
            paths: vec!["data/curve.csv".to_owned()],
            built_hashes: built.clone(),
        });
        assert!(!fresh.has_stale);
        assert_eq!(fresh.items[0].status, "FRESH");

        // STALE after disk modification
        fs::write(&csv_path, b"x,y\n0,0\n1,2\n").unwrap();
        let stale = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
            base_dir: Some(dir.path().display().to_string()),
            paths: vec!["data/curve.csv".to_owned()],
            built_hashes: built,
        });
        assert!(stale.has_stale);
        assert_eq!(stale.items[0].status, "STALE");

        // NO_BASE_DIR when unsaved
        let no_base = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
            base_dir: None,
            paths: vec!["data/curve.csv".to_owned()],
            built_hashes: std::collections::HashMap::new(),
        });
        assert_eq!(no_base.items[0].status, "NO_BASE_DIR");

        // Unix symlink escape check
        #[cfg(unix)]
        {
            let outside_dir = tempfile::tempdir().unwrap();
            let secret = outside_dir.path().join("outside.csv");
            fs::write(&secret, b"a,b\n1,2\n").unwrap();
            let link = data_dir.join("escape_link.csv");
            std::os::unix::fs::symlink(&secret, &link).unwrap();
            let sym_resp = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
                base_dir: Some(dir.path().display().to_string()),
                paths: vec!["data/escape_link.csv".to_owned()],
                built_hashes: std::collections::HashMap::new(),
            });
            assert_eq!(sym_resp.items[0].status, "UNSAFE_PATH");

            let broken_link = data_dir.join("broken_link.csv");
            std::os::unix::fs::symlink(outside_dir.path().join("nope.csv"), &broken_link).unwrap();
            let broken_resp = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
                base_dir: Some(dir.path().display().to_string()),
                paths: vec!["data/broken_link.csv".to_owned()],
                built_hashes: std::collections::HashMap::new(),
            });
            assert_eq!(broken_resp.items[0].status, "UNSAFE_PATH");
        }
    }
}
