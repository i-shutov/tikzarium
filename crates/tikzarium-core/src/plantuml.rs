//! Safe external PlantUML CLI/JAR runner (`ST-UML` / Phase `Ф2`).
//!
//! No PlantUML binary or JAR is bundled or auto-installed.
//! Runs strictly offline with direct `argv`, `-Djava.awt.headless=true`,
//! `-DPLANTUML_SECURITY_PROFILE=SANDBOX`, static rejection of `!include`/`%load_json`,
//! process-tree cancellation, and fail-closed `audit_safe_publication_svg`.

use crate::{
    diagnostics::Severity,
    discovery::find_executable,
    probe_process::run_probe,
    process_util::{configure_headless_process_group, kill_child_process_tree, read_file_bounded},
    publication_export::audit_safe_publication_svg,
};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use thiserror::Error;

pub const PLANTUML_LICENSE_SUMMARY: &str =
    "Внешний PlantUML (GPL-3.0 и др.); не линкуется и не поставляется в TikZarium.";
pub const PLANTUML_TRUST_NOTICE: &str =
    "Запуск выполняется в профиле SANDBOX без !include/%load_json, но не является песочницей ОС.";
pub const MAX_PLANTUML_SOURCE_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_PLANTUML_SVG_BYTES: u64 = 16 * 1024 * 1024;
const MAX_PLANTUML_LOG_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlantUmlDiagnostic {
    pub line: Option<usize>,
    pub severity: Severity,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlantUmlInvocation {
    Executable(PathBuf),
    Jar { java: PathBuf, jar: PathBuf },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlantUmlEnvironment {
    pub invocation: Option<PlantUmlInvocation>,
    pub version: Option<String>,
    pub source_note: String,
}

impl PlantUmlEnvironment {
    #[must_use]
    pub fn discover() -> Self {
        if let Ok(explicit_bin) = env::var("TIKZARIUM_PLANTUML") {
            let candidate = PathBuf::from(explicit_bin.trim());
            if candidate.is_file() {
                let inv = PlantUmlInvocation::Executable(candidate);
                let version = inspect_plantuml_version(&inv);
                return Self {
                    invocation: Some(inv),
                    version,
                    source_note: "TIKZARIUM_PLANTUML".to_owned(),
                };
            }
            // Authoritative env var must fail closed without falling back to PATH.
            return Self {
                invocation: None,
                version: None,
                source_note: format!(
                    "TIKZARIUM_PLANTUML указывает на отсутствующий файл: {}",
                    candidate.display()
                ),
            };
        }

        if let Ok(explicit_jar) = env::var("TIKZARIUM_PLANTUML_JAR") {
            let jar_path = PathBuf::from(explicit_jar.trim());
            let java_bin = find_executable("java");
            match (jar_path.is_file(), java_bin) {
                (true, Some(java)) => {
                    let inv = PlantUmlInvocation::Jar {
                        java,
                        jar: jar_path,
                    };
                    let version = inspect_plantuml_version(&inv);
                    return Self {
                        invocation: Some(inv),
                        version,
                        source_note: "TIKZARIUM_PLANTUML_JAR".to_owned(),
                    };
                }
                (false, _) => {
                    return Self {
                        invocation: None,
                        version: None,
                        source_note: format!(
                            "TIKZARIUM_PLANTUML_JAR указывает на отсутствующий файл: {}",
                            jar_path.display()
                        ),
                    };
                }
                (true, None) => {
                    return Self {
                        invocation: None,
                        version: None,
                        source_note:
                            "TIKZARIUM_PLANTUML_JAR найден, но среда Java (java) отсутствует в PATH."
                                .to_owned(),
                    };
                }
            }
        }

        if let Some(bin) = find_executable("plantuml") {
            let inv = PlantUmlInvocation::Executable(bin);
            let version = inspect_plantuml_version(&inv);
            return Self {
                invocation: Some(inv),
                version,
                source_note: "PATH (plantuml)".to_owned(),
            };
        }

        Self {
            invocation: None,
            version: None,
            source_note: "Внешний PlantUML не найден (ни plantuml в PATH, ни TIKZARIUM_PLANTUML / TIKZARIUM_PLANTUML_JAR)."
                .to_owned(),
        }
    }
}

pub fn inspect_plantuml_version(invocation: &PlantUmlInvocation) -> Option<String> {
    crate::windows_tex_security::require_safe_external_document_child().ok()?;
    let mut cmd = match invocation {
        PlantUmlInvocation::Executable(bin) => {
            let mut c = Command::new(bin);
            c.arg("-version");
            c
        }
        PlantUmlInvocation::Jar { java, jar } => {
            let mut c = Command::new(java);
            c.args(["-Djava.awt.headless=true", "-jar"])
                .arg(jar)
                .arg("-version");
            c
        }
    };
    let out = run_probe(&mut cmd, Duration::from_secs(5)).ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    let first_line = stdout
        .lines()
        .chain(stderr.lines())
        .map(str::trim)
        .find(|line| line.to_ascii_lowercase().contains("plantuml"))?;
    Some(first_line.to_owned())
}

/// Static defense-in-depth rejecting external inclusion/IO directives before launching PlantUML.
pub fn reject_unsafe_plantuml_directives(source: &str) -> Result<(), String> {
    let forbidden = [
        "!includeurl",
        "!includesub",
        "!include_many",
        "!include_once",
        "!include",
        "!import",
        "!pragma",
        "!startsub",
        "!theme",
        "%load_json",
        "%getenv",
        "%file_exists",
    ];
    let mut in_block_comment = false;
    for (idx, raw_line) in source.lines().enumerate() {
        let mut stripped = String::with_capacity(raw_line.len());
        let mut chars = raw_line.chars().peekable();
        while let Some(ch) = chars.next() {
            if in_block_comment {
                if ch == '\'' && chars.peek() == Some(&'/') {
                    let _ = chars.next();
                    in_block_comment = false;
                }
                continue;
            }
            if ch == '/' && chars.peek() == Some(&'\'') {
                let _ = chars.next();
                in_block_comment = true;
                continue;
            }
            stripped.push(ch);
        }
        let trimmed = stripped.trim_start();
        if trimmed.starts_with('\'') {
            continue;
        }
        let lower = stripped.to_ascii_lowercase();
        for dir in forbidden {
            let mut search_from = 0usize;
            while let Some(rel) = lower[search_from..].find(dir) {
                let pos = search_from + rel;
                let prev_ok = pos == 0
                    || !lower[..pos]
                        .chars()
                        .next_back()
                        .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
                let after = pos + dir.len();
                let next_ok = after >= lower.len()
                    || !lower[after..]
                        .chars()
                        .next()
                        .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
                if prev_ok && next_ok {
                    return Err(format!(
                        "Строка {}: директива '{dir}' заблокирована политикой безопасности offline/SANDBOX.",
                        idx + 1
                    ));
                }
                search_from = pos + dir.len();
            }
        }
    }
    Ok(())
}

pub fn extract_plantuml_diagnostics(stderr_and_stdout: &str) -> Vec<PlantUmlDiagnostic> {
    let mut out = Vec::new();
    for raw in stderr_and_stdout.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let lower = line.to_ascii_lowercase();
        if lower.contains("error line ") {
            let parsed_line = lower
                .split("error line ")
                .nth(1)
                .and_then(|rest| rest.split(|c: char| !c.is_ascii_digit()).next())
                .and_then(|digits| digits.parse::<usize>().ok());
            out.push(PlantUmlDiagnostic {
                line: parsed_line,
                severity: Severity::Error,
                message: line.to_owned(),
            });
        } else if lower.contains("syntax error") || lower.starts_with("error") {
            out.push(PlantUmlDiagnostic {
                line: None,
                severity: Severity::Error,
                message: line.to_owned(),
            });
        } else if lower.starts_with("warning") {
            out.push(PlantUmlDiagnostic {
                line: None,
                severity: Severity::Warning,
                message: line.to_owned(),
            });
        }
    }
    out
}

#[derive(Debug, Clone)]
pub struct PlantUmlBuildRequest {
    pub source: String,
    pub invocation: PlantUmlInvocation,
    pub timeout: Duration,
}

#[derive(Debug, Clone)]
pub struct PlantUmlBuildArtifact {
    pub svg: Vec<u8>,
    pub log: String,
    pub diagnostics: Vec<PlantUmlDiagnostic>,
    pub elapsed: Duration,
}

#[derive(Debug, Error)]
pub enum PlantUmlBuildError {
    #[error("размер исходника PlantUML превышает лимит {0} байт")]
    SourceTooLarge(usize),
    #[error("небезопасная директива PlantUML: {0}")]
    UnsafeDirective(String),
    #[error("отсутствует блок @startuml ... @enduml")]
    MissingEnvelope,
    #[error("сборка PlantUML отменена")]
    Cancelled,
    #[error("превышен таймаут PlantUML ({0:?})")]
    TimedOut(Duration),
    #[error("ошибка запуска PlantUML: {0}")]
    Io(#[from] std::io::Error),
    #[error("ошибка компиляции PlantUML (код {exit_code:?}): {message}")]
    CompileFailure {
        exit_code: Option<i32>,
        message: String,
        diagnostics: Vec<PlantUmlDiagnostic>,
    },
    #[error("SVG от PlantUML не прошёл аудит безопасности: {0}")]
    UnsafeSvg(String),
}

impl PlantUmlBuildError {
    #[must_use]
    pub fn diagnostics(&self) -> &[PlantUmlDiagnostic] {
        match self {
            Self::CompileFailure { diagnostics, .. } => diagnostics,
            _ => &[],
        }
    }
}

#[derive(Default)]
pub struct PlantUmlBuildService {
    cancelled: AtomicBool,
    active_child: Mutex<Option<u32>>,
}

impl PlantUmlBuildService {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Ok(guard) = self.active_child.lock()
            && let Some(pid) = *guard
        {
            #[cfg(unix)]
            {
                let _ = Command::new("kill")
                    .args(["-KILL", &format!("-{pid}")])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                let _ = Command::new("taskkill")
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .creation_flags(0x0800_0000)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        }
    }

    pub fn run(
        self: &Arc<Self>,
        req: &PlantUmlBuildRequest,
    ) -> Result<PlantUmlBuildArtifact, PlantUmlBuildError> {
        let started = Instant::now();
        crate::windows_tex_security::require_safe_external_document_child()?;
        if req.source.len() > MAX_PLANTUML_SOURCE_BYTES {
            return Err(PlantUmlBuildError::SourceTooLarge(
                MAX_PLANTUML_SOURCE_BYTES,
            ));
        }
        reject_unsafe_plantuml_directives(&req.source)
            .map_err(PlantUmlBuildError::UnsafeDirective)?;
        if !req.source.contains("@startuml") || !req.source.contains("@enduml") {
            return Err(PlantUmlBuildError::MissingEnvelope);
        }
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(PlantUmlBuildError::Cancelled);
        }

        let work = tempfile::tempdir()?;
        let input_path = work.path().join("diagram.puml");
        let svg_path = work.path().join("diagram.svg");
        fs::write(&input_path, req.source.as_bytes())?;

        let mut command = build_plantuml_command(&req.invocation, work.path(), &input_path);
        configure_headless_process_group(&mut command);
        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = command.spawn()?;
        let child_pid = child.id();
        if let Ok(mut guard) = self.active_child.lock() {
            if self.cancelled.load(Ordering::SeqCst) {
                drop(guard);
                kill_child_process_tree(&mut child);
                return Err(PlantUmlBuildError::Cancelled);
            }
            *guard = Some(child_pid);
        }

        let stdout_handle = child.stdout.take().map(|mut r| {
            std::thread::spawn(move || {
                use std::io::Read;
                let mut buf = Vec::new();
                let _ = r
                    .by_ref()
                    .take(MAX_PLANTUML_LOG_BYTES as u64)
                    .read_to_end(&mut buf);
                String::from_utf8_lossy(&buf).into_owned()
            })
        });
        let stderr_handle = child.stderr.take().map(|mut r| {
            std::thread::spawn(move || {
                use std::io::Read;
                let mut buf = Vec::new();
                let _ = r
                    .by_ref()
                    .take(MAX_PLANTUML_LOG_BYTES as u64)
                    .read_to_end(&mut buf);
                String::from_utf8_lossy(&buf).into_owned()
            })
        });

        let status = loop {
            if self.cancelled.load(Ordering::SeqCst) {
                if let Ok(mut guard) = self.active_child.lock() {
                    *guard = None;
                }
                kill_child_process_tree(&mut child);
                return Err(PlantUmlBuildError::Cancelled);
            }
            if started.elapsed() >= req.timeout {
                if let Ok(mut guard) = self.active_child.lock() {
                    *guard = None;
                }
                kill_child_process_tree(&mut child);
                return Err(PlantUmlBuildError::TimedOut(req.timeout));
            }
            // Hold `active_child` lock across `try_wait` so `cancel()` cannot signal a reaped PID.
            let exited = {
                let mut guard = self.active_child.lock().unwrap_or_else(|e| e.into_inner());
                let res = child.try_wait()?;
                if res.is_some() {
                    *guard = None;
                }
                res
            };
            if let Some(st) = exited {
                break st;
            }
            std::thread::sleep(Duration::from_millis(25));
        };

        let stdout = stdout_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        let stderr = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        let combined = format!("{stdout}\n{stderr}");
        let diagnostics = extract_plantuml_diagnostics(&combined);

        if !status.success() {
            return Err(PlantUmlBuildError::CompileFailure {
                exit_code: status.code(),
                message: combined.trim().chars().take(400).collect(),
                diagnostics,
            });
        }

        if !svg_path.is_file() {
            return Err(PlantUmlBuildError::CompileFailure {
                exit_code: status.code(),
                message: "PlantUML завершился с кодом 0, но diagram.svg не создан.".to_owned(),
                diagnostics,
            });
        }

        let svg = read_file_bounded(&svg_path, MAX_PLANTUML_SVG_BYTES)?;
        let _svg_text =
            std::str::from_utf8(&svg).map_err(|e| PlantUmlBuildError::UnsafeSvg(e.to_string()))?;
        audit_safe_publication_svg(&svg)
            .map_err(|e| PlantUmlBuildError::UnsafeSvg(e.to_string()))?;

        Ok(PlantUmlBuildArtifact {
            svg,
            log: combined,
            diagnostics,
            elapsed: started.elapsed(),
        })
    }
}

fn build_plantuml_command(
    invocation: &PlantUmlInvocation,
    out_dir: &Path,
    input_path: &Path,
) -> Command {
    let mut cmd = match invocation {
        PlantUmlInvocation::Executable(bin) => Command::new(bin),
        PlantUmlInvocation::Jar { java, jar } => {
            let mut c = Command::new(java);
            c.args([
                "-Djava.awt.headless=true",
                "-DPLANTUML_SECURITY_PROFILE=SANDBOX",
                "-jar",
            ])
            .arg(jar);
            c
        }
    };
    cmd.env("PLANTUML_SECURITY_PROFILE", "SANDBOX")
        .args(["-charset", "UTF-8", "-failfast2", "-tsvg", "-o"])
        .arg(out_dir)
        .arg(input_path);
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unsafe_directives_and_allows_comments() {
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n' !include secret\nclass A\n@enduml")
                .is_ok()
        );
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n/' !include secret '/\nclass A\n@enduml")
                .is_ok()
        );
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n!include /etc/passwd\n@enduml").is_err()
        );
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n!include_once /etc/passwd\n@enduml")
                .is_err()
        );
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n!includeurl https://x\n@enduml").is_err()
        );
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n!pragma layout smetana\n@enduml")
                .is_err()
        );
        assert!(reject_unsafe_plantuml_directives("@startuml\n!theme hacker\n@enduml").is_err());
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n!$x = %load_json(\"a.json\")\n@enduml")
                .is_err()
        );
        assert!(
            reject_unsafe_plantuml_directives("@startuml\nnote left: %getenv(\"HOME\")\n@enduml")
                .is_err()
        );
        assert!(
            reject_unsafe_plantuml_directives("@startuml\n%file_exists(\"/etc/passwd\")\n@enduml")
                .is_err()
        );
    }

    #[test]
    fn extracts_plantuml_error_lines() {
        let log = "Error line 7 in file: diagram.puml\nSome syntax error?\nWarning: minor\n";
        let diags = extract_plantuml_diagnostics(log);
        assert_eq!(diags.len(), 3);
        assert_eq!(diags[0].line, Some(7));
        assert_eq!(diags[0].severity, Severity::Error);
        assert_eq!(diags[2].severity, Severity::Warning);
    }

    #[test]
    fn rejects_missing_startuml_envelope() {
        let svc = Arc::new(PlantUmlBuildService::new());
        let err = svc
            .run(&PlantUmlBuildRequest {
                source: "class Foo {}".to_owned(),
                invocation: PlantUmlInvocation::Executable(PathBuf::from("plantuml")),
                timeout: Duration::from_secs(5),
            })
            .unwrap_err();
        assert!(matches!(err, PlantUmlBuildError::MissingEnvelope));
    }

    #[cfg(unix)]
    #[test]
    fn mock_executable_produces_audited_svg_and_blocks_script_svg() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let good_script = dir.path().join("mock_plantuml_ok.sh");
        fs::write(
            &good_script,
            "#!/usr/bin/env bash\nout=''\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = '-o' ]; then out=\"$2\"; shift 2; else shift; fi\ndone\nprintf '<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"100\" height=\"40\"><rect width=\"100\" height=\"40\" fill=\"white\"/></svg>' > \"$out/diagram.svg\"\n",
        )
        .unwrap();
        fs::set_permissions(&good_script, fs::Permissions::from_mode(0o755)).unwrap();

        let svc = Arc::new(PlantUmlBuildService::new());
        let art = svc
            .run(&PlantUmlBuildRequest {
                source: "@startuml\nclass A\n@enduml\n".to_owned(),
                invocation: PlantUmlInvocation::Executable(good_script),
                timeout: Duration::from_secs(5),
            })
            .unwrap();
        assert!(std::str::from_utf8(&art.svg).unwrap().contains("<svg"));

        let evil_script = dir.path().join("mock_plantuml_evil.sh");
        fs::write(
            &evil_script,
            "#!/usr/bin/env bash\nout=''\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = '-o' ]; then out=\"$2\"; shift 2; else shift; fi\ndone\nprintf '<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>' > \"$out/diagram.svg\"\n",
        )
        .unwrap();
        fs::set_permissions(&evil_script, fs::Permissions::from_mode(0o755)).unwrap();

        let err = svc
            .run(&PlantUmlBuildRequest {
                source: "@startuml\nclass A\n@enduml\n".to_owned(),
                invocation: PlantUmlInvocation::Executable(evil_script),
                timeout: Duration::from_secs(5),
            })
            .unwrap_err();
        assert!(matches!(err, PlantUmlBuildError::UnsafeSvg(_)));
    }
}
