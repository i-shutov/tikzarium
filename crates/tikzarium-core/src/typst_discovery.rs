//! Read-only discovery contract for external Typst CLI (`v1.1.0` / `ST-SCI`).
//!
//! No bundled Typst binary, no silent auto-installation, and no silent fallback
//! when `TIKZARIUM_TYPST` is explicitly configured (`AGENTS.md #8, #11`).

use crate::{
    discovery::find_executable, probe_process::run_probe,
    windows_tex_security::require_safe_tex_child,
};
use std::{
    env,
    ffi::OsStr,
    io,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};

pub const TYPST_LICENSE_SUMMARY: &str =
    "Apache-2.0 (внешний CLI typst; не линкуется и не поставляется в составе TikZarium)";
pub const TYPST_READINESS_NOTICE: &str =
    "Профиль Typst / CeTZ (v1.1.0 ST-SCI): только read-only обнаружение; автоустановка запрещена.";

/// Run a bounded read-only `typst --version` probe and confirm the executable
/// identifies itself as Typst.
pub fn inspect_typst_version(executable: &Path) -> io::Result<String> {
    require_safe_tex_child()?;
    let mut busy_retries = 0;
    let output = loop {
        match run_probe(
            Command::new(executable).arg("--version"),
            Duration::from_secs(5),
        ) {
            Err(error) if cfg!(unix) && error.raw_os_error() == Some(26) && busy_retries < 6 => {
                busy_retries += 1;
                thread::sleep(Duration::from_millis(25));
            }
            result => break result?,
        }
    };
    if !output.status.success() {
        return Err(io::Error::other(format!(
            "Typst --version exited with {}",
            output.status
        )));
    }
    let mut complete = String::from_utf8_lossy(&output.stdout).into_owned();
    complete.push_str(&String::from_utf8_lossy(&output.stderr));
    let first_line = complete
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("")
        .trim();
    if !first_line.to_ascii_lowercase().starts_with("typst ") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Executable did not identify itself as Typst",
        ));
    }
    Ok(first_line.to_owned())
}

/// Read-only discovery snapshot for an independently installed Typst binary.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TypstEnvironment {
    pub executable: Option<PathBuf>,
    pub version: Option<String>,
}

fn discover_typst_with_override(configured: Option<&OsStr>) -> TypstEnvironment {
    let executable = match configured {
        Some(raw) => {
            let path = Path::new(raw);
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
        None => find_executable("typst"),
    };
    let version = executable
        .as_deref()
        .and_then(|path| inspect_typst_version(path).ok());
    TypstEnvironment {
        executable,
        version,
    }
}

impl TypstEnvironment {
    /// Discover `typst`, honoring `TIKZARIUM_TYPST` exclusively (zero `PATH` fallback).
    #[must_use]
    pub fn discover() -> Self {
        discover_typst_with_override(env::var_os("TIKZARIUM_TYPST").as_deref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::{fs, os::unix::fs::PermissionsExt};

    #[cfg(unix)]
    fn write_fake_script(dir: &Path, name: &str, body: &str) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        let mut perms = fs::metadata(&path).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&path, perms).unwrap();
        path
    }

    #[test]
    fn explicit_missing_typst_override_returns_none_without_path_fallback() {
        let env = discover_typst_with_override(Some(OsStr::new("/nonexistent/typst-missing")));
        assert_eq!(env.executable, None);
        assert_eq!(env.version, None);
    }

    #[cfg(unix)]
    #[test]
    fn inspect_typst_version_accepts_typst_and_rejects_imposter() {
        let dir = tempfile::tempdir().unwrap();
        let good = write_fake_script(dir.path(), "typst", "echo 'typst 0.13.1 (8ace67d9)'");
        let imposter = write_fake_script(dir.path(), "fake-typst", "echo 'not-typst 1.0'");

        let good_env = discover_typst_with_override(Some(good.as_os_str()));
        assert_eq!(good_env.executable.as_deref(), Some(good.as_path()));
        assert_eq!(good_env.version.as_deref(), Some("typst 0.13.1 (8ace67d9)"));

        let bad_env = discover_typst_with_override(Some(imposter.as_os_str()));
        assert_eq!(bad_env.executable.as_deref(), Some(imposter.as_path()));
        assert_eq!(bad_env.version, None);
    }
}
