//! External Typst CLI build service (`v1.1.0` / `ST-SCI`).
//!
//! Uses direct argv invocation (`typst compile --format pdf --diagnostic-format short`),
//! bounded logs, process-tree cancellation, `--root` containment, and offline-first
//! local package lookup without bundling Typst or auto-installing packages.

use crate::{
    asymptote::inspect_pdf_page_geometry,
    diagnostics::Severity,
    publication_export::MAX_PUBLICATION_EXPORT_BYTES,
    typst_discovery::{
        collect_typst_package_roots, discover_local_cetz_package, inspect_typst_version,
    },
    windows_tex_security::require_safe_external_document_child,
};
use std::{
    env,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use thiserror::Error;

const MAX_TYPST_LOG_BYTES: usize = 256_000;

#[cfg(windows)]
fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path
}

fn strip_typst_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = String::with_capacity(src.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            out.push_str("  ");
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                out.push(' ');
                i += 1;
            }
            continue;
        }
        if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            let mut depth = 1usize;
            out.push_str("  ");
            i += 2;
            while i < bytes.len() && depth > 0 {
                if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
                    depth += 1;
                    out.push_str("  ");
                    i += 2;
                    continue;
                }
                if bytes[i] == b'*' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
                    depth -= 1;
                    out.push_str("  ");
                    i += 2;
                    continue;
                }
                out.push(if bytes[i] == b'\n' { '\n' } else { ' ' });
                i += 1;
            }
            continue;
        }
        let ch = src[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Extract `@preview/<name>:<version>` package specs referenced by Typst `#import`/`#include`
/// statements (ignoring comments and non-import string literals).
fn extract_preview_package_specs(src: &str) -> Vec<(String, String)> {
    let cleaned = strip_typst_comments(src);
    let mut out = Vec::new();
    let mut search_from = 0usize;
    while let Some(rel) = cleaned[search_from..].find("\"@preview/") {
        let quote_start = search_from + rel;
        let spec_start = quote_start + 1;
        let Some(end_rel) = cleaned[spec_start..].find('"') else {
            break;
        };
        let spec_end = spec_start + end_rel;
        let spec = &cleaned[spec_start..spec_end];
        search_from = spec_end + 1;

        // Only treat as a package import when preceded by `import` or `include`.
        let before = cleaned[..quote_start].trim_end();
        let is_import_or_include = before.ends_with("import") || before.ends_with("include");
        if !is_import_or_include {
            continue;
        }
        let Some(rest) = spec.strip_prefix("@preview/") else {
            continue;
        };
        let Some((name, ver)) = rest.split_once(':') else {
            continue;
        };
        if name.is_empty()
            || ver.is_empty()
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || !ver.bytes().all(|b| b.is_ascii_digit() || b == b'.')
        {
            continue;
        }
        let pair = (name.to_owned(), ver.to_owned());
        if !out.contains(&pair) {
            out.push(pair);
        }
    }
    out
}

/// Fail-closed offline check: verify every referenced `@preview/<name>:<version>` exists
/// in local package roots (`<root>/preview/<name>/<version>/typst.toml`).
/// Prevents `typst compile` from silently downloading uncached packages from Typst Universe.
fn find_missing_offline_preview_packages(source_text: &str, roots: &[PathBuf]) -> Vec<String> {
    let mut missing = Vec::new();
    for (name, ver) in extract_preview_package_specs(source_text) {
        let present = roots.iter().any(|root| {
            root.join("preview")
                .join(&name)
                .join(&ver)
                .join("typst.toml")
                .is_file()
        });
        if !present {
            missing.push(format!("@preview/{name}:{ver}"));
        }
    }
    missing
}

fn select_package_root(
    explicit: Option<&Path>,
    source_text: &str,
    roots: &[PathBuf],
) -> Option<PathBuf> {
    if let Some(dir) = explicit
        && dir.is_dir()
    {
        return Some(dir.to_path_buf());
    }
    let specs = extract_preview_package_specs(source_text);
    if !specs.is_empty() {
        for (name, ver) in &specs {
            if let Some(found) = roots.iter().find(|r| {
                r.join("preview")
                    .join(name)
                    .join(ver)
                    .join("typst.toml")
                    .is_file()
            }) {
                return Some(found.clone());
            }
        }
    }
    if let Some(val) = env::var_os("TIKZARIUM_TYPST_PACKAGE_PATH") {
        for p in env::split_paths(&val) {
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    discover_local_cetz_package().map(|info| info.package_root)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TypstDiagnostic {
    pub file: Option<PathBuf>,
    pub line: Option<usize>,
    pub column: Option<usize>,
    pub severity: Severity,
    pub message: String,
}

fn split_typst_short_location(prefix: &str) -> Option<(Option<PathBuf>, usize, usize)> {
    // Handles:
    //   "path/to/file.typ:12:4"
    //   "C:\dir\file.typ:12:4"
    //   "<stdin>:2:1"
    let (before_col, col_str) = prefix.rsplit_once(':')?;
    let col = col_str.parse::<usize>().ok()?;
    let (file_raw, line_str) = before_col.rsplit_once(':')?;
    let line = line_str.parse::<usize>().ok()?;
    if line == 0 || col == 0 {
        return None;
    }
    let trimmed_file = file_raw.trim();
    let file = if trimmed_file.is_empty() || trimmed_file == "<stdin>" {
        None
    } else {
        Some(PathBuf::from(trimmed_file))
    };
    Some((file, line, col))
}

/// Parse diagnostic lines emitted by `typst compile --diagnostic-format short`, e.g.:
/// `fig.typ:2:1: error: unknown variable: badcall`
/// `<stdin>:4:3: warning: unknown font family`
/// `error: file not found`
#[must_use]
pub fn extract_typst_diagnostics(log: &str) -> Vec<TypstDiagnostic> {
    let mut out = Vec::new();
    for raw_line in log.lines() {
        let line = raw_line.trim_end_matches('\r').trim();
        if line.is_empty() {
            continue;
        }
        if let Some(msg) = line.strip_prefix("error:") {
            let trimmed = msg.trim();
            if !trimmed.is_empty() {
                out.push(TypstDiagnostic {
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
                out.push(TypstDiagnostic {
                    file: None,
                    line: None,
                    column: None,
                    severity: Severity::Warning,
                    message: trimmed.to_owned(),
                });
            }
            continue;
        }

        for (needle, severity) in [
            (": error: ", Severity::Error),
            (": warning: ", Severity::Warning),
        ] {
            if let Some((loc_part, msg_part)) = line.split_once(needle) {
                let msg = msg_part.trim();
                if msg.is_empty() {
                    continue;
                }
                if let Some((file, ln, col)) = split_typst_short_location(loc_part) {
                    out.push(TypstDiagnostic {
                        file,
                        line: Some(ln),
                        column: Some(col),
                        severity,
                        message: msg.to_owned(),
                    });
                } else {
                    out.push(TypstDiagnostic {
                        file: None,
                        line: None,
                        column: None,
                        severity,
                        message: msg.to_owned(),
                    });
                }
                break;
            }
        }
    }
    out
}

#[derive(Debug, Clone)]
pub struct TypstBuildRequest {
    /// Source file path on disk (ignored for reading when `stdin_source` is `Some`).
    pub source: PathBuf,
    /// When `Some`, compile this UTF-8 source directly from stdin (`-`) with `--root` set to
    /// `project_root` (or `source.parent()`), keeping the project directory untouched.
    pub stdin_source: Option<Vec<u8>>,
    pub executable: PathBuf,
    pub project_root: Option<PathBuf>,
    pub package_path: Option<PathBuf>,
    pub timeout: Duration,
}

#[derive(Debug)]
pub struct TypstBuildArtifact {
    pub pdf: Vec<u8>,
    pub log: String,
    pub diagnostics: Vec<TypstDiagnostic>,
    pub elapsed: Duration,
    pub page_size_pt: Option<(f64, f64)>,
}

#[derive(Debug, Error)]
pub enum TypstBuildError {
    #[error("Typst source file does not exist: {0}")]
    MissingSource(PathBuf),
    #[error("Typst executable is missing: {0}")]
    MissingEngine(PathBuf),
    #[error("Cannot verify Typst executable at {path}: {details}; build refused")]
    UnverifiedEngine { path: PathBuf, details: String },
    #[error("Invalid Typst project root {path}: {details}")]
    InvalidProjectRoot { path: PathBuf, details: String },
    #[error("Typst build cancelled")]
    Cancelled,
    #[error("Typst exceeded timeout of {0:?}")]
    Timeout(Duration),
    #[error("Typst exited with {code:?}: {details}")]
    CompileFailure {
        code: Option<i32>,
        details: String,
        log_excerpt: String,
        diagnostics: Vec<TypstDiagnostic>,
    },
    #[error("Typst produced no PDF at {0}")]
    MissingPdf(PathBuf),
    #[error("I/O: {0}")]
    Io(#[from] io::Error),
}

impl TypstBuildError {
    #[must_use]
    pub fn diagnostics(&self) -> &[TypstDiagnostic] {
        match self {
            Self::CompileFailure { diagnostics, .. } => diagnostics,
            _ => &[],
        }
    }
}

fn format_failure_details(
    diagnostics: &[TypstDiagnostic],
    log: &str,
    fallback_msg: &str,
) -> String {
    diagnostics
        .iter()
        .find(|d| d.severity == Severity::Error)
        .map(|d| match (d.line, d.column) {
            (Some(ln), Some(col)) => format!("line {ln}:{col}: {}", d.message),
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

fn read_capped(path: &Path, limit: usize) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut buf = Vec::new();
    io::Read::by_ref(&mut file)
        .take(limit.saturating_add(1) as u64)
        .read_to_end(&mut buf)?;
    let truncated = buf.len() > limit;
    if truncated {
        buf.truncate(limit);
    }
    let mut text = String::from_utf8_lossy(&buf).into_owned();
    if truncated {
        text.push_str("\n...[log truncated]");
    }
    Ok(text)
}

fn terminate_typst_child(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let pid = child.id();
        if pid > 0 {
            let _ = Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .creation_flags(0x0800_0000)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    #[cfg(unix)]
    {
        let pid = child.id();
        if pid > 0 {
            let _ = Command::new("kill")
                .args(["-KILL", &format!("-{pid}")])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

struct OwnedTypstChild<'a>(&'a mut Child, bool);

impl Drop for OwnedTypstChild<'_> {
    fn drop(&mut self) {
        if !self.1 {
            terminate_typst_child(self.0);
        }
    }
}

#[derive(Clone, Default)]
pub struct TypstBuildService {
    cancelled: Arc<AtomicBool>,
}

impl TypstBuildService {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    pub fn run(&self, request: &TypstBuildRequest) -> Result<TypstBuildArtifact, TypstBuildError> {
        if request.stdin_source.is_none() && !request.source.is_file() {
            return Err(TypstBuildError::MissingSource(request.source.clone()));
        }
        if !request.executable.is_file() {
            return Err(TypstBuildError::MissingEngine(request.executable.clone()));
        }
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(TypstBuildError::Cancelled);
        }

        let started = Instant::now();
        inspect_typst_version(&request.executable).map_err(|err| {
            TypstBuildError::UnverifiedEngine {
                path: request.executable.clone(),
                details: err.to_string(),
            }
        })?;

        let temp = tempfile::tempdir()?;
        let out_pdf = temp.path().join("figure.pdf");
        let stdout_file = temp.path().join("typst.stdout.log");
        let stderr_file = temp.path().join("typst.stderr.log");

        let (project_root, input_arg, source_text_for_offline_check) =
            if let Some(stdin_bytes) = request.stdin_source.as_deref() {
                let requested_root = request
                    .project_root
                    .as_deref()
                    .or_else(|| {
                        request
                            .source
                            .parent()
                            .filter(|p| !p.as_os_str().is_empty())
                    })
                    .unwrap_or(temp.path());
                let canon_root = requested_root.canonicalize().map_err(|error| {
                    TypstBuildError::InvalidProjectRoot {
                        path: requested_root.to_path_buf(),
                        details: error.to_string(),
                    }
                })?;
                if !canon_root.is_dir() {
                    return Err(TypstBuildError::InvalidProjectRoot {
                        path: requested_root.to_path_buf(),
                        details: "project root must be an existing directory".into(),
                    });
                }
                #[cfg(windows)]
                let canon_root = strip_windows_verbatim_prefix(canon_root);
                (
                    canon_root,
                    std::ffi::OsString::from("-"),
                    String::from_utf8_lossy(stdin_bytes).into_owned(),
                )
            } else {
                let canon_source = request.source.canonicalize()?;
                let cwd = canon_source.parent().unwrap_or_else(|| Path::new("."));
                let requested_root = request.project_root.as_deref().unwrap_or(cwd);
                let canon_root = requested_root.canonicalize().map_err(|error| {
                    TypstBuildError::InvalidProjectRoot {
                        path: requested_root.to_path_buf(),
                        details: error.to_string(),
                    }
                })?;
                if !canon_root.is_dir() || !canon_source.starts_with(&canon_root) {
                    return Err(TypstBuildError::InvalidProjectRoot {
                        path: requested_root.to_path_buf(),
                        details: "must be a directory containing the author source".into(),
                    });
                }
                #[cfg(windows)]
                let canon_root = strip_windows_verbatim_prefix(canon_root);
                #[cfg(windows)]
                let canon_source = strip_windows_verbatim_prefix(canon_source);
                let src_text = fs::read_to_string(&canon_source).unwrap_or_default();
                (canon_root, canon_source.into_os_string(), src_text)
            };

        // Fail closed offline before spawning `typst` so uncached `@preview/*` packages
        // cannot trigger silent network downloads (AGENTS.md #8).
        let mut search_roots = Vec::new();
        if let Some(pkg) = request.package_path.as_ref() {
            search_roots.push(pkg.clone());
        }
        search_roots.extend(collect_typst_package_roots());
        let missing_pkgs =
            find_missing_offline_preview_packages(&source_text_for_offline_check, &search_roots);
        if !missing_pkgs.is_empty() {
            let msg = format!(
                "Оффлайн-режим: отсутствуют локальные пакеты Typst ({}). Тихая загрузка из сети запрещена.",
                missing_pkgs.join(", ")
            );
            return Err(TypstBuildError::CompileFailure {
                code: None,
                details: msg.clone(),
                log_excerpt: msg.clone(),
                diagnostics: vec![TypstDiagnostic {
                    file: None,
                    line: None,
                    column: None,
                    severity: Severity::Error,
                    message: msg,
                }],
            });
        }

        let explicit_pkg_root = select_package_root(
            request.package_path.as_deref(),
            &source_text_for_offline_check,
            &search_roots,
        );

        if self.cancelled.load(Ordering::SeqCst) {
            return Err(TypstBuildError::Cancelled);
        }
        if started.elapsed() > request.timeout {
            return Err(TypstBuildError::Timeout(request.timeout));
        }

        require_safe_external_document_child()?;
        let mut command = Command::new(&request.executable);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }

        command
            .current_dir(&project_root)
            .arg("compile")
            .arg("--format")
            .arg("pdf")
            .arg("--diagnostic-format")
            .arg("short")
            .arg("--root")
            .arg(&project_root);

        if let Some(pkg_root) = explicit_pkg_root
            && pkg_root.is_dir()
        {
            command.arg("--package-path").arg(pkg_root);
        }

        command
            .arg(&input_arg)
            .arg(&out_pdf)
            .stdin(if request.stdin_source.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::from(File::create(&stdout_file)?))
            .stderr(Stdio::from(File::create(&stderr_file)?));

        let mut child = command.spawn()?;
        let stdin_writer = if let (Some(bytes), Some(mut stdin)) =
            (request.stdin_source.clone(), child.stdin.take())
        {
            Some(thread::spawn(move || {
                let _ = stdin.write_all(&bytes);
                let _ = stdin.flush();
            }))
        } else {
            None
        };

        let mut guard = OwnedTypstChild(&mut child, false);
        let status = loop {
            if self.cancelled.load(Ordering::SeqCst) {
                drop(guard);
                if let Some(handle) = stdin_writer {
                    let _ = handle.join();
                }
                return Err(TypstBuildError::Cancelled);
            }
            if started.elapsed() > request.timeout {
                drop(guard);
                if let Some(handle) = stdin_writer {
                    let _ = handle.join();
                }
                return Err(TypstBuildError::Timeout(request.timeout));
            }
            match guard.0.try_wait() {
                Ok(Some(status)) => {
                    guard.1 = true;
                    break status;
                }
                Ok(None) => thread::sleep(Duration::from_millis(40)),
                Err(error) => {
                    drop(guard);
                    if let Some(handle) = stdin_writer {
                        let _ = handle.join();
                    }
                    return Err(error.into());
                }
            }
        };
        if let Some(handle) = stdin_writer {
            let _ = handle.join();
        }

        let stdout = read_capped(&stdout_file, MAX_TYPST_LOG_BYTES).unwrap_or_default();
        let stderr = read_capped(&stderr_file, MAX_TYPST_LOG_BYTES).unwrap_or_default();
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
        let diagnostics = extract_typst_diagnostics(&log);

        if !status.success() {
            let details = format_failure_details(
                &diagnostics,
                &log,
                "Typst exited with failure without diagnostic output",
            );
            return Err(TypstBuildError::CompileFailure {
                code: status.code(),
                details,
                log_excerpt: log,
                diagnostics,
            });
        }

        if !out_pdf.is_file() {
            return Err(TypstBuildError::MissingPdf(out_pdf));
        }
        let pdf_len = fs::metadata(&out_pdf)?.len();
        if pdf_len > MAX_PUBLICATION_EXPORT_BYTES as u64 {
            return Err(TypstBuildError::CompileFailure {
                code: status.code(),
                details: format!(
                    "Typst PDF output exceeds safety limit ({pdf_len} bytes > {MAX_PUBLICATION_EXPORT_BYTES} bytes)"
                ),
                log_excerpt: log,
                diagnostics,
            });
        }
        let pdf = fs::read(&out_pdf)?;
        if !pdf.starts_with(b"%PDF-") {
            return Err(TypstBuildError::CompileFailure {
                code: status.code(),
                details: "Typst output does not start with %PDF- header".to_owned(),
                log_excerpt: log,
                diagnostics,
            });
        }
        let page_size_pt = inspect_pdf_page_geometry(&pdf);

        Ok(TypstBuildArtifact {
            pdf,
            log,
            diagnostics,
            elapsed: started.elapsed(),
            page_size_pt,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::typst_discovery::TypstEnvironment;

    #[test]
    fn extract_typst_diagnostics_handles_unix_windows_stdin_and_warnings() {
        let log = "\
../../tmp/bad.typ:2:1: error: unknown variable: badcall
<stdin>:4:12: warning: unknown font family: foo
C:\\figs\\main.typ:10:5: error: expected semicolon
error: file not found (searched at x.typ)
";
        let diags = extract_typst_diagnostics(log);
        assert_eq!(diags.len(), 4);
        assert_eq!(diags[0].line, Some(2));
        assert_eq!(diags[0].column, Some(1));
        assert_eq!(diags[0].severity, Severity::Error);
        assert_eq!(
            diags[0].file.as_deref(),
            Some(Path::new("../../tmp/bad.typ"))
        );

        assert_eq!(diags[1].file, None);
        assert_eq!(diags[1].line, Some(4));
        assert_eq!(diags[1].column, Some(12));
        assert_eq!(diags[1].severity, Severity::Warning);

        assert_eq!(diags[2].line, Some(10));
        assert_eq!(diags[2].column, Some(5));
        assert_eq!(
            diags[2].file.as_deref(),
            Some(Path::new(r"C:\figs\main.typ"))
        );

        assert_eq!(diags[3].file, None);
        assert_eq!(diags[3].line, None);
        assert_eq!(diags[3].severity, Severity::Error);
    }

    #[test]
    fn cancelled_typst_job_never_runs() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("fig.typ");
        let exe = dir.path().join("typst");
        fs::write(&src, "Hello").unwrap();
        fs::write(&exe, "").unwrap();
        let svc = TypstBuildService::new();
        svc.cancel();
        let req = TypstBuildRequest {
            source: src,
            stdin_source: None,
            executable: exe,
            project_root: None,
            package_path: None,
            timeout: Duration::from_secs(10),
        };
        assert!(matches!(svc.run(&req), Err(TypstBuildError::Cancelled)));
    }

    #[test]
    fn offline_preview_package_check_rejects_uncached_and_ignores_comments() {
        let dir = tempfile::tempdir().unwrap();
        let pkg_manifest = dir.path().join("preview/cetz/0.5.3/typst.toml");
        fs::create_dir_all(pkg_manifest.parent().unwrap()).unwrap();
        fs::write(&pkg_manifest, "[package]\nname = \"cetz\"\n").unwrap();

        let src_ok = "// #import \"@preview/missing:9.9.9\"\n#import \"@preview/cetz:0.5.3\"\n#let s = \"@preview/nope:1.0.0\"\n";
        assert!(
            find_missing_offline_preview_packages(src_ok, &[dir.path().to_path_buf()]).is_empty()
        );

        let src_missing =
            "#import \"@preview/cetz:0.5.3\"\n#import \"@preview/uninstalled:0.1.0\": *\n";
        assert_eq!(
            find_missing_offline_preview_packages(src_missing, &[dir.path().to_path_buf()]),
            vec!["@preview/uninstalled:0.1.0".to_owned()]
        );
    }

    #[test]
    fn real_typst_pdf_diagnostics_root_jail_dirty_import_and_offline_cetz() {
        let require_real = env::var_os("TIKZARIUM_REQUIRE_REAL_TYPST").is_some();
        let typst_env = TypstEnvironment::discover();
        let Some(typst_bin) = typst_env.executable else {
            if require_real {
                panic!("TIKZARIUM_REQUIRE_REAL_TYPST is set, but `typst` was not found");
            }
            return;
        };
        let ver = typst_env.version.expect("real typst must report version");
        assert!(ver.to_ascii_lowercase().starts_with("typst "));

        let svc = TypstBuildService::new();
        let dir = tempfile::tempdir().unwrap();

        // 1. Pure Typst Cyrillic + math PDF.
        let src = dir.path().join("hello.typ");
        fs::write(
            &src,
            "#set page(width: auto, height: auto, margin: 10pt)\nВектор $vec(E) = -nabla phi$\n",
        )
        .unwrap();
        let art = svc
            .run(&TypstBuildRequest {
                source: src,
                stdin_source: None,
                executable: typst_bin.clone(),
                project_root: None,
                package_path: None,
                timeout: Duration::from_secs(20),
            })
            .expect("pure Typst PDF should compile");
        assert!(art.pdf.starts_with(b"%PDF-"));
        assert!(art.page_size_pt.is_some_and(|(w, h)| w > 10.0 && h > 10.0));

        // 2. Diagnostic line/column extraction.
        let bad = dir.path().join("bad.typ");
        fs::write(&bad, "line1\n#badcall()\n").unwrap();
        let err = svc
            .run(&TypstBuildRequest {
                source: bad,
                stdin_source: None,
                executable: typst_bin.clone(),
                project_root: None,
                package_path: None,
                timeout: Duration::from_secs(20),
            })
            .expect_err("unknown variable must fail");
        assert!(
            err.diagnostics()
                .iter()
                .any(|d| d.line == Some(2) && d.column == Some(1) && d.message.contains("badcall"))
        );

        // 3. --root jail rejects reading outside project_root.
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret.txt");
        fs::write(&secret, "TOPSECRET").unwrap();
        let jail_dir = tempfile::tempdir().unwrap();
        let jail_src = jail_dir.path().join("escape.typ");
        fs::write(
            &jail_src,
            format!(
                "#read(\"../{}/secret.txt\")\n",
                outside.path().file_name().unwrap().to_string_lossy()
            ),
        )
        .unwrap();
        let jail_err = svc
            .run(&TypstBuildRequest {
                source: jail_src,
                stdin_source: None,
                executable: typst_bin.clone(),
                project_root: Some(jail_dir.path().to_path_buf()),
                package_path: None,
                timeout: Duration::from_secs(20),
            })
            .expect_err("--root must reject path traversal outside project root");
        assert!(!jail_err.diagnostics().is_empty());

        // 4. Dirty buffer via stdin resolves local #import without touching project dir.
        let proj = tempfile::tempdir().unwrap();
        fs::write(proj.path().join("helper.typ"), "#let amp = 2\n").unwrap();
        let dirty_bytes = b"#import \"helper.typ\": amp\n#set page(width: auto, height: auto, margin: 8pt)\n$A = #amp$\n".to_vec();
        let dirty_art = svc
            .run(&TypstBuildRequest {
                source: proj.path().join("figure.typ"),
                stdin_source: Some(dirty_bytes),
                executable: typst_bin.clone(),
                project_root: Some(proj.path().to_path_buf()),
                package_path: None,
                timeout: Duration::from_secs(20),
            })
            .expect("dirty buffer stdin build should resolve local import");
        assert!(dirty_art.pdf.starts_with(b"%PDF-"));
        assert!(!proj.path().join("figure.typ").exists());

        // 5. Offline @preview/cetz canvas when locally cached.
        if let Some(cetz) = discover_local_cetz_package() {
            let cetz_src = format!(
                "#import \"@preview/cetz:{}\"\n#set page(width: auto, height: auto, margin: 6pt)\n#cetz.canvas({{ import cetz.draw: *; circle((0,0), radius: 1, stroke: blue) }})\n",
                cetz.version
            );
            let cetz_art = svc
                .run(&TypstBuildRequest {
                    source: dir.path().join("cetz.typ"),
                    stdin_source: Some(cetz_src.into_bytes()),
                    executable: typst_bin,
                    project_root: Some(dir.path().to_path_buf()),
                    package_path: Some(cetz.package_root),
                    timeout: Duration::from_secs(20),
                })
                .expect("offline local CeTZ build should succeed");
            assert!(cetz_art.pdf.starts_with(b"%PDF-"));
        } else if require_real {
            panic!(
                "TIKZARIUM_REQUIRE_REAL_TYPST is set, but local @preview/cetz cache was not found"
            );
        }
    }
}
