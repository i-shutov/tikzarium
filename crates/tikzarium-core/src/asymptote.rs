//! External Asymptote (`.asy`) compiler discovery, diagnostics and build runner.
//!
//! Asymptote is licensed under GPL-3+ and must remain an external, user-installed CLI process
//! (never bundled or linked). `-safe`, `-noglobalread` and `-noglobalwrite` harden Asymptote
//! invocations but are **not** an OS sandbox; compile only trusted documents.
//! Explicit `-tex none|xelatex|lualatex` profiles never silently fall back to another engine.

#[cfg(windows)]
use crate::process_util::strip_windows_verbatim_prefix;
use crate::{
    build::read_capped,
    diagnostics::Severity,
    discovery::{TexEngineKind, discover_tex_engine, find_executable},
    preview::{Preview, render_first_page},
    probe_process::run_probe,
    process_util::{configure_headless_process_group, kill_child_process_tree, read_file_bounded},
    publication_export::MAX_PUBLICATION_EXPORT_BYTES,
    windows_tex_security::require_safe_external_document_child,
};
use std::{
    env,
    ffi::{OsStr, OsString},
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use thiserror::Error;

/// Verified licensing & trust boundary notice for the external Asymptote backend.
pub const ASYMPTOTE_LICENSE_SUMMARY: &str = "GPL-3+ (внешний процесс, без поставки и линковки)";
pub const ASYMPTOTE_TRUST_NOTICE: &str = "Asymptote (-safe, -noglobalread, -noglobalwrite) не является песочницей ОС. Компилируйте только доверенные .asy.";

/// Explicit TeX typesetting backend passed via `-tex` to Asymptote.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AsymptoteTexBackend {
    /// Pure vector output (`-tex none`); never invokes TeX.
    None,
    /// Typeset labels with external XeLaTeX (`-tex xelatex`).
    #[default]
    XeLaTeX,
    /// Typeset labels with external LuaLaTeX (`-tex lualatex`).
    LuaLaTeX,
}

impl AsymptoteTexBackend {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::XeLaTeX => "xelatex",
            Self::LuaLaTeX => "lualatex",
        }
    }

    #[must_use]
    pub const fn display_name(self) -> &'static str {
        match self {
            Self::None => "без TeX (-tex none)",
            Self::XeLaTeX => "XeLaTeX",
            Self::LuaLaTeX => "LuaLaTeX",
        }
    }

    #[must_use]
    pub const fn tex_engine(self) -> Option<TexEngineKind> {
        match self {
            Self::None => None,
            Self::XeLaTeX => Some(TexEngineKind::XeLaTeX),
            Self::LuaLaTeX => Some(TexEngineKind::LuaLaTeX),
        }
    }

    /// Parse an explicit backend string without silent fallback.
    pub fn parse_explicit(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "" | "xelatex" => Ok(Self::XeLaTeX),
            "lualatex" => Ok(Self::LuaLaTeX),
            "none" => Ok(Self::None),
            other => Err(other.to_owned()),
        }
    }
}

/// Read-only discovery snapshot for an independently installed Asymptote binary.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AsymptoteEnvironment {
    pub executable: Option<PathBuf>,
    pub version: Option<String>,
}

impl AsymptoteEnvironment {
    /// Discover `asy`, honoring `TIKZARIUM_ASY` exclusively (no silent fallback to `PATH`).
    #[must_use]
    pub fn discover() -> Self {
        let executable = match env::var_os("TIKZARIUM_ASY") {
            Some(configured) => {
                let path = Path::new(&configured);
                if path.is_file() {
                    if path.is_absolute() {
                        Some(path.to_path_buf())
                    } else {
                        env::current_dir().ok().map(|cwd| cwd.join(path))
                    }
                } else {
                    None
                }
            }
            None => find_executable("asy").or_else(|| find_executable("miktex-asy")),
        };
        let version = executable
            .as_deref()
            .and_then(|path| inspect_asymptote_version(path).ok());
        Self {
            executable,
            version,
        }
    }
}

/// Extract a version line from `asy --version` output across upstream Asymptote
/// (`Asymptote version 2.87 ...`) and Windows MiKTeX (`miktex-asy version 2.88 ...`),
/// skipping MiKTeX stderr security banners.
fn parse_asymptote_version_output(combined: &str) -> Option<String> {
    combined
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .find(|line| {
            let line_lower = line.to_ascii_lowercase();
            line_lower.starts_with("asymptote ") || line_lower.starts_with("miktex-asy ")
        })
        .map(str::to_owned)
}

/// Read-only `--version` probe verifying the executable actually identifies as Asymptote.
pub fn inspect_asymptote_version(path: &Path) -> io::Result<String> {
    require_safe_external_document_child()?;
    let output = run_probe(Command::new(path).arg("--version"), Duration::from_secs(12))?;
    if !output.status.success() {
        return Err(io::Error::other(format!(
            "Asymptote --version exited with {}",
            output.status
        )));
    }
    let mut combined = String::from_utf8_lossy(&output.stdout).into_owned();
    if !combined.is_empty() && !combined.ends_with('\n') {
        combined.push('\n');
    }
    combined.push_str(&String::from_utf8_lossy(&output.stderr));
    parse_asymptote_version_output(&combined).ok_or_else(|| {
        io::Error::other(format!(
            "Executable did not identify as Asymptote: {}",
            combined.lines().next().unwrap_or("").trim()
        ))
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AsymptoteDiagnostic {
    pub file: Option<PathBuf>,
    pub line: Option<usize>,
    pub column: Option<usize>,
    pub severity: Severity,
    pub message: String,
}

/// Parse diagnostic lines emitted by Asymptote 2.x, e.g.:
/// `./bad.asy: 3.1: no matching variable 'undefinedSymbol'`
/// `error: could not load module './f3d.asy'`
#[must_use]
pub fn extract_asymptote_diagnostics(log: &str) -> Vec<AsymptoteDiagnostic> {
    let mut out = Vec::new();
    for raw_line in log.lines() {
        let line = raw_line.trim_end_matches('\r').trim();
        if line.is_empty() {
            continue;
        }
        if let Some(msg) = line.strip_prefix("error:") {
            let trimmed = msg.trim();
            if !trimmed.is_empty() {
                out.push(AsymptoteDiagnostic {
                    file: None,
                    line: None,
                    column: None,
                    severity: Severity::Error,
                    message: trimmed.to_owned(),
                });
            }
            continue;
        }
        if let Some(msg) = line.strip_prefix("warning:") {
            let trimmed = msg.trim();
            if !trimmed.is_empty() {
                out.push(AsymptoteDiagnostic {
                    file: None,
                    line: None,
                    column: None,
                    severity: Severity::Warning,
                    message: trimmed.to_owned(),
                });
            }
            continue;
        }
        if line.starts_with("freeglut ") || line.starts_with("freeglut(") {
            out.push(AsymptoteDiagnostic {
                file: None,
                line: None,
                column: None,
                severity: Severity::Error,
                message: line.to_owned(),
            });
            continue;
        }
        if let Some(msg) = line.strip_prefix("runtime:") {
            let trimmed = msg.trim();
            if !trimmed.is_empty() {
                out.push(AsymptoteDiagnostic {
                    file: None,
                    line: None,
                    column: None,
                    severity: Severity::Error,
                    message: format!("runtime: {trimmed}"),
                });
            }
            continue;
        }
        // Split on ": " so Windows drive letters ("C:\dir\a.asy") stay intact.
        let mut parts = line.splitn(3, ": ");
        let (Some(file_part), Some(loc_part), Some(msg_part)) =
            (parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        if let Some((ln_str, col_str)) = loc_part.split_once('.')
            && let (Ok(line_num), Ok(col_num)) = (ln_str.parse::<usize>(), col_str.parse::<usize>())
            && line_num > 0
            && col_num > 0
            && !msg_part.trim().is_empty()
        {
            out.push(AsymptoteDiagnostic {
                file: Some(PathBuf::from(file_part)),
                line: Some(line_num),
                column: Some(col_num),
                severity: Severity::Error,
                message: msg_part.trim().to_owned(),
            });
        }
    }
    out
}

#[derive(Debug, Clone)]
pub struct AsymptoteBuildRequest {
    pub source: PathBuf,
    pub executable: PathBuf,
    pub tex_backend: AsymptoteTexBackend,
    pub project_root: Option<PathBuf>,
    /// Optional additional search directory prepended to `ASYMPTOTE_DIR`
    /// (used when compiling a dirty buffer from a temp wrapper so local
    /// `import`/`include` modules resolve relative to the original `.asy` file).
    pub extra_search_dir: Option<PathBuf>,
    pub timeout: Duration,
    pub rasterize_first_page: bool,
    pub pdf_renderer: Option<PathBuf>,
}

fn resolve_extra_search_dir(extra: Option<&Path>) -> Result<Option<PathBuf>, AsymptoteBuildError> {
    let Some(dir) = extra else {
        return Ok(None);
    };
    let canon = dir
        .canonicalize()
        .map_err(|error| AsymptoteBuildError::InvalidProjectRoot {
            path: dir.to_path_buf(),
            details: error.to_string(),
        })?;
    if !canon.is_dir() {
        return Err(AsymptoteBuildError::InvalidProjectRoot {
            path: dir.to_path_buf(),
            details: "extra_search_dir must be an existing directory".into(),
        });
    }
    #[cfg(windows)]
    let canon = strip_windows_verbatim_prefix(canon);
    Ok(Some(canon))
}

#[derive(Debug)]
pub struct AsymptoteBuildArtifact {
    pub pdf: Vec<u8>,
    pub log: String,
    pub diagnostics: Vec<AsymptoteDiagnostic>,
    pub preview: Result<Option<Preview>, String>,
    pub elapsed: Duration,
    pub page_size_pt: Option<(f64, f64)>,
}

fn format_failure_details(
    diagnostics: &[AsymptoteDiagnostic],
    log: &str,
    fallback_msg: &str,
) -> String {
    diagnostics
        .iter()
        .find(|d| d.severity == Severity::Error)
        .map(|d| match (d.line, d.column) {
            (Some(ln), Some(col)) => format!("line {ln}.{col}: {}", d.message),
            (Some(ln), None) => format!("line {ln}: {}", d.message),
            _ => d.message.clone(),
        })
        .unwrap_or_else(|| {
            let trimmed = log.trim();
            if trimmed.is_empty() {
                fallback_msg.to_owned()
            } else {
                trimmed.to_owned()
            }
        })
}

fn parse_pdf_box_size_pt(pdf: &[u8], key: &[u8]) -> Option<(f64, f64)> {
    let mut search_from = 0usize;
    while search_from < pdf.len() {
        let rel = pdf[search_from..]
            .windows(key.len())
            .position(|w| w == key)?;
        let after_key = search_from + rel + key.len();
        search_from = after_key;
        let rest = &pdf[after_key..];
        let mut idx = 0usize;
        while idx < rest.len() && rest[idx].is_ascii_whitespace() {
            idx += 1;
        }
        if idx >= rest.len() || rest[idx] != b'[' {
            continue;
        }
        let content_start = idx + 1;
        let Some(close_rel) = rest[content_start..].iter().position(|&b| b == b']') else {
            continue;
        };
        let slice = &rest[content_start..content_start + close_rel];
        let Ok(text) = std::str::from_utf8(slice) else {
            continue;
        };
        let nums: Vec<f64> = text
            .split_ascii_whitespace()
            .filter_map(|tok| tok.parse::<f64>().ok())
            .collect();
        if nums.len() == 4 && nums.iter().all(|v| v.is_finite()) {
            let width = (nums[2] - nums[0]).abs();
            let height = (nums[3] - nums[1]).abs();
            if width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0 {
                return Some((width, height));
            }
        }
    }
    None
}

/// Pure byte scanner extracting `(width_pt, height_pt)` from `/CropBox` (if present)
/// or `/MediaBox` of a single-page PDF produced by Asymptote/TeX.
#[must_use]
pub fn inspect_pdf_page_geometry(pdf: &[u8]) -> Option<(f64, f64)> {
    if !pdf.starts_with(b"%PDF-") {
        return None;
    }
    parse_pdf_box_size_pt(pdf, b"/CropBox").or_else(|| parse_pdf_box_size_pt(pdf, b"/MediaBox"))
}

#[derive(Debug, Error)]
pub enum AsymptoteBuildError {
    #[error("Asymptote source file does not exist: {0}")]
    MissingSource(PathBuf),
    #[error("Asymptote executable is missing: {0}")]
    MissingEngine(PathBuf),
    #[error("Requested TeX backend '{0}' for Asymptote is not installed (no silent fallback)")]
    MissingTexBackend(&'static str),
    #[error("Cannot verify Asymptote executable at {path}: {details}; build refused")]
    UnverifiedEngine { path: PathBuf, details: String },
    #[error("Invalid project root {path}: {details}")]
    InvalidProjectRoot { path: PathBuf, details: String },
    #[error("Asymptote build cancelled")]
    Cancelled,
    #[error("Asymptote exceeded timeout of {0:?}")]
    Timeout(Duration),
    #[error("Asymptote exited with {code:?}: {details}")]
    CompileFailure {
        code: Option<i32>,
        details: String,
        log_excerpt: String,
        diagnostics: Vec<AsymptoteDiagnostic>,
    },
    #[error("Asymptote produced no PDF at {0}")]
    MissingPdf(PathBuf),
    #[error("I/O: {0}")]
    Io(#[from] io::Error),
}

impl AsymptoteBuildError {
    #[must_use]
    pub fn diagnostics(&self) -> &[AsymptoteDiagnostic] {
        match self {
            Self::CompileFailure { diagnostics, .. } => diagnostics,
            _ => &[],
        }
    }
}

#[derive(Clone, Default)]
pub struct AsymptoteBuildService {
    cancelled: Arc<AtomicBool>,
}

impl AsymptoteBuildService {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    pub fn run(
        &self,
        request: &AsymptoteBuildRequest,
    ) -> Result<AsymptoteBuildArtifact, AsymptoteBuildError> {
        if !request.source.is_file() {
            return Err(AsymptoteBuildError::MissingSource(request.source.clone()));
        }
        if !request.executable.is_file() {
            return Err(AsymptoteBuildError::MissingEngine(
                request.executable.clone(),
            ));
        }
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(AsymptoteBuildError::Cancelled);
        }

        let started = Instant::now();
        inspect_asymptote_version(&request.executable).map_err(|err| {
            AsymptoteBuildError::UnverifiedEngine {
                path: request.executable.clone(),
                details: err.to_string(),
            }
        })?;

        // Explicitly confirm the chosen TeX backend so `asy` cannot silently fall back to pdflatex/latex.
        let tex_bin_dir = match request.tex_backend.tex_engine() {
            None => None,
            Some(tex_kind) => {
                let (exe, _) = discover_tex_engine(tex_kind);
                let Some(path) = exe else {
                    return Err(AsymptoteBuildError::MissingTexBackend(
                        tex_kind.display_name(),
                    ));
                };
                path.parent().map(Path::to_path_buf)
            }
        };

        let source = request.source.canonicalize()?;
        let cwd = source.parent().unwrap_or_else(|| Path::new("."));
        let requested_root = request.project_root.as_deref().unwrap_or(cwd);
        let project_root = requested_root.canonicalize().map_err(|error| {
            AsymptoteBuildError::InvalidProjectRoot {
                path: requested_root.to_path_buf(),
                details: error.to_string(),
            }
        })?;
        if !project_root.is_dir() || !source.starts_with(&project_root) {
            return Err(AsymptoteBuildError::InvalidProjectRoot {
                path: requested_root.to_path_buf(),
                details: "must be a directory containing the author source".into(),
            });
        }

        let filename = source
            .file_name()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Missing source name"))?;
        let temp = tempfile::tempdir()?;
        let out_dir = temp.path().join("out");
        fs::create_dir_all(&out_dir)?;
        let out_prefix = out_dir.join("figure");
        let pdf_path = out_dir.join("figure.pdf");
        let stdout_file = temp.path().join("asy.stdout.log");
        let stderr_file = temp.path().join("asy.stderr.log");

        let extra_search_dir = resolve_extra_search_dir(request.extra_search_dir.as_deref())?;

        // Recheck cancel/deadline after potentially slow version/TeX probes, before spawning `asy`.
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(AsymptoteBuildError::Cancelled);
        }
        if started.elapsed() > request.timeout {
            return Err(AsymptoteBuildError::Timeout(request.timeout));
        }

        require_safe_external_document_child()?;
        let mut command = Command::new(&request.executable);
        if let Some(dir) = tex_bin_dir {
            let mut entries = vec![dir];
            if let Some(current_path) = env::var_os("PATH") {
                entries.extend(env::split_paths(&current_path));
            }
            if let Ok(joined) = env::join_paths(entries) {
                command.env("PATH", joined);
            }
        }
        if let Some(extra_dir) = extra_search_dir {
            let mut asy_dirs = vec![extra_dir.clone()];
            if let Some(existing) = env::var_os("ASYMPTOTE_DIR") {
                asy_dirs.extend(env::split_paths(&existing).filter(|p| !p.as_os_str().is_empty()));
            }
            let joined = env::join_paths(asy_dirs).map_err(|error| {
                AsymptoteBuildError::InvalidProjectRoot {
                    path: extra_dir,
                    details: format!("cannot encode ASYMPTOTE_DIR: {error}"),
                }
            })?;
            command.env("ASYMPTOTE_DIR", joined);
        }
        configure_headless_process_group(&mut command);

        let operand = asy_source_operand(filename);
        let mut child = command
            .current_dir(cwd)
            .arg("-safe")
            .arg("-noglobalread")
            .arg("-noglobalwrite")
            .arg("-noV")
            .arg("-nobatchView")
            .arg("-nointeractiveView")
            .arg("-f")
            .arg("pdf")
            .arg("-tex")
            .arg(request.tex_backend.as_str())
            .arg("-o")
            .arg(&out_prefix)
            .arg(operand)
            .stdin(Stdio::null())
            .stdout(Stdio::from(File::create(&stdout_file)?))
            .stderr(Stdio::from(File::create(&stderr_file)?))
            .spawn()?;

        let status = loop {
            if self.cancelled.load(Ordering::SeqCst) {
                kill_child_process_tree(&mut child);
                return Err(AsymptoteBuildError::Cancelled);
            }
            if started.elapsed() > request.timeout {
                kill_child_process_tree(&mut child);
                return Err(AsymptoteBuildError::Timeout(request.timeout));
            }
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => thread::sleep(Duration::from_millis(60)),
                Err(error) => {
                    kill_child_process_tree(&mut child);
                    return Err(error.into());
                }
            }
        };

        let stdout = read_capped(&stdout_file, 256_000).unwrap_or_default();
        let stderr = read_capped(&stderr_file, 256_000).unwrap_or_default();
        let mut log = String::with_capacity(stdout.len() + stderr.len() + 1);
        if !stdout.is_empty() {
            log.push_str(&stdout);
        }
        if !stderr.is_empty() {
            if !log.is_empty() && !log.ends_with('\n') {
                log.push('\n');
            }
            log.push_str(&stderr);
        }
        let diagnostics = extract_asymptote_diagnostics(&log);

        if !status.success() {
            let details = format_failure_details(
                &diagnostics,
                &log,
                "Asymptote exited with failure without diagnostic output",
            );
            return Err(AsymptoteBuildError::CompileFailure {
                code: status.code(),
                details,
                log_excerpt: log,
                diagnostics,
            });
        }

        if !pdf_path.is_file() {
            if !diagnostics.is_empty() || !log.trim().is_empty() {
                let details = format_failure_details(
                    &diagnostics,
                    &log,
                    "Asymptote exited 0 without producing PDF output",
                );
                return Err(AsymptoteBuildError::CompileFailure {
                    code: status.code(),
                    details,
                    log_excerpt: log,
                    diagnostics,
                });
            }
            return Err(AsymptoteBuildError::MissingPdf(pdf_path));
        }
        let pdf = read_file_bounded(&pdf_path, MAX_PUBLICATION_EXPORT_BYTES).map_err(|error| {
            if error.kind() == io::ErrorKind::InvalidData {
                AsymptoteBuildError::CompileFailure {
                    code: status.code(),
                    details: format!("Asymptote PDF output exceeds safety limit: {error}"),
                    log_excerpt: log.clone(),
                    diagnostics: diagnostics.clone(),
                }
            } else {
                error.into()
            }
        })?;
        if !pdf.starts_with(b"%PDF-") {
            return Err(AsymptoteBuildError::CompileFailure {
                code: status.code(),
                details: "Asymptote output does not start with %PDF- header".to_owned(),
                log_excerpt: log,
                diagnostics,
            });
        }
        let page_size_pt = inspect_pdf_page_geometry(&pdf);
        let preview = if request.rasterize_first_page {
            match &request.pdf_renderer {
                Some(renderer) => render_first_page(renderer, &pdf_path)
                    .map(Some)
                    .map_err(|error| error.to_string()),
                None => Ok(None),
            }
        } else {
            Ok(None)
        };

        Ok(AsymptoteBuildArtifact {
            pdf,
            log,
            diagnostics,
            preview,
            elapsed: started.elapsed(),
            page_size_pt,
        })
    }
}

fn asy_source_operand(filename: &OsStr) -> OsString {
    let mut operand = OsString::from("./");
    operand.push(filename);
    operand
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_asymptote_version_supports_upstream_and_miktex_and_rejects_unrelated() {
        assert_eq!(
            parse_asymptote_version_output("Asymptote version 2.87 [(C) 2004 Andy Hammerlindl]"),
            Some("Asymptote version 2.87 [(C) 2004 Andy Hammerlindl]".to_owned())
        );
        assert_eq!(
            parse_asymptote_version_output(
                "asy: security risk: running with elevated privileges\r\n\
                 miktex-asy version 2.88 [(C) 2004 Andy Hammerlindl, John C. Bowman, Tom Prince]\r\n\
                 asy: major issue: So far, no MiKTeX administrator has checked for updates."
            ),
            Some(
                "miktex-asy version 2.88 [(C) 2004 Andy Hammerlindl, John C. Bowman, Tom Prince]"
                    .to_owned()
            )
        );
        assert_eq!(parse_asymptote_version_output("Python 3.13.17"), None);
        assert_eq!(
            parse_asymptote_version_output(
                "miktex-asy: security risk: running with elevated privileges"
            ),
            None
        );
        assert_eq!(
            parse_asymptote_version_output("warning line\nmiktex-asy version 2.88 [ok]"),
            Some("miktex-asy version 2.88 [ok]".to_owned())
        );
    }

    #[test]
    fn tex_backend_parsing_has_no_silent_fallback() {
        assert_eq!(
            AsymptoteTexBackend::parse_explicit(""),
            Ok(AsymptoteTexBackend::XeLaTeX)
        );
        assert_eq!(
            AsymptoteTexBackend::parse_explicit("xelatex"),
            Ok(AsymptoteTexBackend::XeLaTeX)
        );
        assert_eq!(
            AsymptoteTexBackend::parse_explicit("LuaLaTeX"),
            Ok(AsymptoteTexBackend::LuaLaTeX)
        );
        assert_eq!(
            AsymptoteTexBackend::parse_explicit("none"),
            Ok(AsymptoteTexBackend::None)
        );
        assert_eq!(
            AsymptoteTexBackend::parse_explicit("pdflatex"),
            Err("pdflatex".to_owned())
        );
    }

    #[test]
    fn diagnostics_parser_extracts_unix_windows_and_generic_errors() {
        let log = "\
./bad.asy: 3.1: no matching variable 'undefinedSymbol'\n\
C:\\work\\plot.asy: 12.5: syntax error\n\
/usr/share/asymptote/plain_strings.asy: 135.3: system() call disabled; override with option -nosafe\n\
error: could not load module './f3d.asy'\n\
warning: deprecated option\n\
freeglut (asy): failed to open display ''\n\
runtime: Write to other directories disabled\n";
        let diags = extract_asymptote_diagnostics(log);
        assert_eq!(diags.len(), 7);
        assert_eq!(diags[0].file.as_deref(), Some(Path::new("./bad.asy")));
        assert_eq!(diags[0].line, Some(3));
        assert_eq!(diags[0].column, Some(1));
        assert_eq!(diags[0].severity, Severity::Error);
        assert_eq!(
            diags[1].file.as_deref(),
            Some(Path::new("C:\\work\\plot.asy"))
        );
        assert_eq!(diags[1].line, Some(12));
        assert_eq!(diags[1].column, Some(5));
        assert_eq!(diags[3].severity, Severity::Error);
        assert!(diags[3].message.contains("could not load module"));
        assert_eq!(diags[4].severity, Severity::Warning);
        assert_eq!(diags[5].severity, Severity::Error);
        assert!(diags[5].message.contains("freeglut"));
        assert_eq!(diags[6].severity, Severity::Error);
        assert!(diags[6].message.starts_with("runtime:"));
    }

    #[test]
    fn inspect_pdf_page_geometry_parses_cropbox_mediabox_and_rejects_invalid() {
        let simple = b"%PDF-1.4\n1 0 obj << /MediaBox [0 0 227.63 141.73] >> endobj\n";
        let (w, h) = inspect_pdf_page_geometry(simple).unwrap();
        assert!((w - 227.63).abs() < 1e-6);
        assert!((h - 141.73).abs() < 1e-6);

        let wrapped =
            b"%PDF-1.5\n<< /MediaBox [0 0 612 792]\n /CropBox [\n -10 5.5 104.98 120.5 \n] >>\n";
        let (cw, ch) = inspect_pdf_page_geometry(wrapped).unwrap();
        assert!((cw - 114.98).abs() < 1e-6);
        assert!((ch - 115.0).abs() < 1e-6);

        assert_eq!(inspect_pdf_page_geometry(b"not a pdf"), None);
        assert_eq!(
            inspect_pdf_page_geometry(b"%PDF-1.4\n/MediaBox [0 0 0 100]\n"),
            None
        );
        assert_eq!(
            inspect_pdf_page_geometry(b"%PDF-1.4\n/MediaBox [1 2 3]\n"),
            None
        );
    }

    #[test]
    fn cancelled_asymptote_job_never_runs() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("fig.asy");
        let exe = dir.path().join("asy");
        fs::write(&src, "draw((0,0)--(1,1));").unwrap();
        fs::write(&exe, "").unwrap();
        let svc = AsymptoteBuildService::new();
        svc.cancel();
        let req = AsymptoteBuildRequest {
            source: src,
            executable: exe,
            tex_backend: AsymptoteTexBackend::None,
            project_root: None,
            extra_search_dir: None,
            timeout: Duration::from_secs(10),
            rasterize_first_page: false,
            pdf_renderer: None,
        };
        assert!(matches!(svc.run(&req), Err(AsymptoteBuildError::Cancelled)));
    }

    #[test]
    fn real_asymptote_safe_mode_pdf_and_diagnostics_when_present() {
        let require_real = env::var_os("TIKZARIUM_REQUIRE_REAL_ASY").is_some();
        let asy_env = AsymptoteEnvironment::discover();
        let Some(asy_bin) = asy_env.executable else {
            if require_real {
                panic!("TIKZARIUM_REQUIRE_REAL_ASY is set, but `asy` was not found");
            }
            return;
        };
        let ver = asy_env.version.expect("real asy must report version");
        assert!(parse_asymptote_version_output(&ver).is_some());

        let dir = tempfile::tempdir().unwrap();
        let svc = AsymptoteBuildService::new();

        // 1. Pure vector (-tex none) compiles cleanly and leaves cwd untouched.
        let vec_src = dir.path().join("-vector 1.asy");
        fs::write(
            &vec_src,
            "size(4cm);\ndraw((0,0)--(1,0.6), red+1.5pt, Arrow);\ndraw(circle((0.5,0.3), 0.2), blue);\n",
        )
        .unwrap();
        let vec_art = svc
            .run(&AsymptoteBuildRequest {
                source: vec_src.clone(),
                executable: asy_bin.clone(),
                tex_backend: AsymptoteTexBackend::None,
                project_root: None,
                extra_search_dir: None,
                timeout: Duration::from_secs(20),
                rasterize_first_page: false,
                pdf_renderer: None,
            })
            .expect("real Asymptote -tex none build should succeed");
        assert!(vec_art.pdf.starts_with(b"%PDF-"));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);

        // 2. -safe blocks system() calls.
        let marker = dir.path().join("pwned");
        let evil_src = dir.path().join("evil.asy");
        fs::write(
            &evil_src,
            format!(
                "system(\"touch {}\");\ndraw((0,0)--(1cm,1cm));\n",
                marker.display()
            ),
        )
        .unwrap();
        let evil_err = svc
            .run(&AsymptoteBuildRequest {
                source: evil_src,
                executable: asy_bin.clone(),
                tex_backend: AsymptoteTexBackend::None,
                project_root: None,
                extra_search_dir: None,
                timeout: Duration::from_secs(20),
                rasterize_first_page: false,
                pdf_renderer: None,
            })
            .expect_err("-safe must reject system()");
        assert!(!marker.exists());
        assert!(!evil_err.diagnostics().is_empty());

        // 3. -noglobalwrite blocks writes outside cwd.
        let outside = tempfile::tempdir().unwrap();
        let escaped = outside.path().join("escaped.txt");
        let write_src = dir.path().join("write.asy");
        fs::write(
            &write_src,
            format!(
                "file f = output(\"{}\");\nwrite(f, \"no\");\nclose(f);\n",
                escaped.display()
            ),
        )
        .unwrap();
        let write_err = svc
            .run(&AsymptoteBuildRequest {
                source: write_src,
                executable: asy_bin.clone(),
                tex_backend: AsymptoteTexBackend::None,
                project_root: None,
                extra_search_dir: None,
                timeout: Duration::from_secs(20),
                rasterize_first_page: false,
                pdf_renderer: None,
            })
            .expect_err("-noglobalwrite must block external file writes");
        assert!(!escaped.exists());
        assert!(!write_err.diagnostics().is_empty());

        // 4. Diagnostic line/column extraction on syntax/name error.
        let bad_src = dir.path().join("bad.asy");
        fs::write(
            &bad_src,
            "size(4cm);\ndraw((0,0)--(1,1));\nundefinedSymbol();\n",
        )
        .unwrap();
        let bad_err = svc
            .run(&AsymptoteBuildRequest {
                source: bad_src,
                executable: asy_bin.clone(),
                tex_backend: AsymptoteTexBackend::None,
                project_root: None,
                extra_search_dir: None,
                timeout: Duration::from_secs(20),
                rasterize_first_page: false,
                pdf_renderer: None,
            })
            .expect_err("undefinedSymbol must fail");
        assert!(bad_err.diagnostics().iter().any(|d| d.line == Some(3)
            && d.column == Some(1)
            && d.message.contains("undefinedSymbol")));

        // 5. Real -tex xelatex plot with scientific graph when xelatex is installed.
        if discover_tex_engine(TexEngineKind::XeLaTeX).0.is_some() {
            let sci_src = dir.path().join("sci.asy");
            fs::write(
                &sci_src,
                "import graph;\nsize(6cm,4cm,IgnoreAspect);\nreal f(real x){return exp(-0.3*x)*sin(2*pi*x);}\ndraw(graph(f,0,3,n=120),blue+1pt);\nxaxis(\"$t$\",BottomTop,LeftTicks);\nyaxis(\"$x(t)$\",LeftRight,RightTicks);\n",
            )
            .unwrap();
            let sci_art = svc
                .run(&AsymptoteBuildRequest {
                    source: sci_src,
                    executable: asy_bin.clone(),
                    tex_backend: AsymptoteTexBackend::XeLaTeX,
                    project_root: None,
                    extra_search_dir: None,
                    timeout: Duration::from_secs(30),
                    rasterize_first_page: false,
                    pdf_renderer: None,
                })
                .expect("real Asymptote -tex xelatex build should succeed");
            assert!(sci_art.pdf.starts_with(b"%PDF-"));
        }

        // 6. Vector 3D (`import three; settings.render=0;`) works under -safe -noglobalread -noglobalwrite.
        let src_3d_dir = tempfile::tempdir().unwrap();
        let src_3d = src_3d_dir.path().join("f3d.asy");
        fs::write(
            &src_3d,
            "settings.outformat=\"pdf\";\nsettings.render=0;\nimport three;\nsize(5cm);\ndraw(unitcube, blue);\ndraw(O--X, red, Arrow3);\n",
        )
        .unwrap();
        let art_3d = svc
            .run(&AsymptoteBuildRequest {
                source: src_3d,
                executable: asy_bin.clone(),
                tex_backend: AsymptoteTexBackend::None,
                project_root: None,
                extra_search_dir: None,
                timeout: Duration::from_secs(30),
                rasterize_first_page: false,
                pdf_renderer: None,
            })
            .expect("real Asymptote 3D vector build should succeed");
        assert!(art_3d.pdf.starts_with(b"%PDF-"));
        assert!(
            art_3d
                .page_size_pt
                .is_some_and(|(w, h)| w > 10.0 && h > 10.0),
            "3D vector PDF must expose positive page geometry"
        );
        let entries_3d: Vec<_> = fs::read_dir(src_3d_dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(
            entries_3d,
            vec![std::ffi::OsString::from("f3d.asy")],
            "3D build must keep source directory clean"
        );

        // 7. Shaded OpenGL 3D (`settings.prc=false; settings.render=4;`):
        // succeeds under Xvfb/display; without DISPLAY, `asy` 2.87 exits 0 with freeglut error
        // and no PDF — verify fail-closed CompileFailure with diagnostics.
        let r3d_dir = tempfile::tempdir().unwrap();
        let r3d_src = r3d_dir.path().join("r3d.asy");
        fs::write(
            &r3d_src,
            "settings.outformat=\"pdf\";\nsettings.prc=false;\nsettings.render=4;\nimport three;\nsize(4cm);\ndraw(unitsphere, lightblue);\n",
        )
        .unwrap();
        match svc.run(&AsymptoteBuildRequest {
            source: r3d_src,
            executable: asy_bin,
            tex_backend: AsymptoteTexBackend::None,
            project_root: None,
            extra_search_dir: None,
            timeout: Duration::from_secs(40),
            rasterize_first_page: false,
            pdf_renderer: None,
        }) {
            Ok(art) => {
                assert!(art.pdf.starts_with(b"%PDF-"));
                assert!(
                    art.page_size_pt.is_some_and(|(w, h)| w > 10.0 && h > 10.0),
                    "OpenGL 3D PDF must expose positive page geometry"
                );
            }
            Err(err) => {
                assert!(
                    matches!(err, AsymptoteBuildError::CompileFailure { .. }),
                    "headless OpenGL failure must return CompileFailure with diagnostics, got: {err}"
                );
                assert!(
                    !err.diagnostics().is_empty(),
                    "headless OpenGL failure must surface freeglut/display diagnostics"
                );
            }
        }
    }

    #[test]
    fn resolve_extra_search_dir_validates_directory() {
        assert_eq!(resolve_extra_search_dir(None).unwrap(), None);

        let dir = tempfile::tempdir().unwrap();
        let resolved = resolve_extra_search_dir(Some(dir.path()))
            .expect("existing dir should resolve")
            .expect("Some dir expected");
        assert!(resolved.is_dir());

        let file_path = dir.path().join("not_a_dir.asy");
        fs::write(&file_path, "size(1cm);").unwrap();
        assert!(matches!(
            resolve_extra_search_dir(Some(&file_path)),
            Err(AsymptoteBuildError::InvalidProjectRoot { .. })
        ));

        let missing = dir.path().join("does_not_exist");
        assert!(matches!(
            resolve_extra_search_dir(Some(&missing)),
            Err(AsymptoteBuildError::InvalidProjectRoot { .. })
        ));
    }

    #[test]
    fn real_asymptote_dirty_buffer_resolves_local_import_and_include_via_extra_search_dir() {
        let require_real = env::var_os("TIKZARIUM_REQUIRE_REAL_ASY").is_some();
        let asy_env = AsymptoteEnvironment::discover();
        let Some(asy_bin) = asy_env.executable else {
            if require_real {
                panic!("TIKZARIUM_REQUIRE_REAL_ASY is set, but `asy` was not found");
            }
            return;
        };

        let proj_dir = tempfile::tempdir().unwrap();
        let lib_dir = proj_dir.path().join("lib");
        fs::create_dir_all(&lib_dir).unwrap();
        fs::write(
            proj_dir.path().join("helper.asy"),
            "pen accentPen = deepblue + 1.2pt;\npair tipPt = (2, 1.2);\n",
        )
        .unwrap();
        fs::write(
            lib_dir.join("extra.asy"),
            "void drawMarker(pair p) { dot(p, red + 4pt); }\n",
        )
        .unwrap();

        let dirty_dir = tempfile::tempdir().unwrap();
        let dirty_src = dirty_dir.path().join("figure.asy");
        fs::write(
            &dirty_src,
            "import graph;\nimport helper;\ninclude \"lib/extra.asy\";\nsize(5cm, 3cm, IgnoreAspect);\ndraw((0,0)--tipPt, accentPen, Arrow);\ndrawMarker(tipPt);\n",
        )
        .unwrap();

        let art = AsymptoteBuildService::new()
            .run(&AsymptoteBuildRequest {
                source: dirty_src,
                executable: asy_bin,
                tex_backend: AsymptoteTexBackend::None,
                project_root: None,
                extra_search_dir: Some(proj_dir.path().to_path_buf()),
                timeout: Duration::from_secs(20),
                rasterize_first_page: false,
                pdf_renderer: None,
            })
            .expect("dirty buffer with extra_search_dir should resolve local import/include and stdlib graph");
        assert!(art.pdf.starts_with(b"%PDF-"));
    }
}
