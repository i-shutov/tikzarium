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
    "Профиль Typst / CeTZ (v1.1.0 ST-SCI): внешний CLI, локальный кэш пакетов; тихая автоустановка запрещена.";

/// Read-only descriptor of a locally cached `@preview/cetz` package.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TypstCetzPackageInfo {
    pub version: String,
    pub path: PathBuf,
    /// Root package directory (parent of `preview/cetz/<version>`) suitable for `--package-path`.
    pub package_root: PathBuf,
}

fn parse_semver_tuple(name: &str) -> Option<(u64, u64, u64)> {
    let mut parts = name.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

/// Collect candidate Typst package root directories (read-only, zero network).
#[must_use]
pub fn collect_typst_package_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for key in [
        "TIKZARIUM_TYPST_PACKAGE_PATH",
        "TYPST_PACKAGE_PATH",
        "TYPST_PACKAGE_CACHE_PATH",
    ] {
        if let Some(val) = env::var_os(key) {
            for p in env::split_paths(&val) {
                if !p.as_os_str().is_empty() {
                    roots.push(p);
                }
            }
        }
    }
    if let Some(xdg_cache) = env::var_os("XDG_CACHE_HOME").filter(|v| !v.is_empty()) {
        roots.push(PathBuf::from(xdg_cache).join("typst").join("packages"));
    }
    if let Some(home) = env::var_os("HOME").filter(|v| !v.is_empty()) {
        roots.push(
            PathBuf::from(home)
                .join(".cache")
                .join("typst")
                .join("packages"),
        );
    }
    if let Some(xdg_data) = env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
        roots.push(PathBuf::from(xdg_data).join("typst").join("packages"));
    }
    if let Some(local_app_data) = env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
        roots.push(PathBuf::from(local_app_data).join("typst").join("packages"));
    }
    if let Some(app_data) = env::var_os("APPDATA").filter(|v| !v.is_empty()) {
        roots.push(PathBuf::from(app_data).join("typst").join("packages"));
    }
    roots
}

/// Discover the highest semver-installed local `@preview/cetz` package without network access.
#[must_use]
pub fn discover_local_cetz_package_in_roots(roots: &[PathBuf]) -> Option<TypstCetzPackageInfo> {
    let mut best: Option<((u64, u64, u64), TypstCetzPackageInfo)> = None;
    for root in roots {
        let cetz_dir = root.join("preview").join("cetz");
        let Ok(entries) = std::fs::read_dir(&cetz_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let ver_path = entry.path();
            if !ver_path.join("typst.toml").is_file() {
                continue;
            }
            let Some(name) = entry.file_name().into_string().ok() else {
                continue;
            };
            let Some(tuple) = parse_semver_tuple(&name) else {
                continue;
            };
            let replace = match &best {
                None => true,
                Some((best_tuple, _)) => tuple > *best_tuple,
            };
            if replace {
                best = Some((
                    tuple,
                    TypstCetzPackageInfo {
                        version: name,
                        path: ver_path,
                        package_root: root.clone(),
                    },
                ));
            }
        }
    }
    best.map(|(_, info)| info)
}

/// Discover the highest locally cached `@preview/cetz` package across configured/standard dirs.
#[must_use]
pub fn discover_local_cetz_package() -> Option<TypstCetzPackageInfo> {
    discover_local_cetz_package_in_roots(&collect_typst_package_roots())
}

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

    #[test]
    fn discover_local_cetz_picks_highest_semver_with_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let v03 = dir.path().join("preview/cetz/0.3.4");
        let v05 = dir.path().join("preview/cetz/0.5.3");
        let v99_incomplete = dir.path().join("preview/cetz/9.9.9");
        std::fs::create_dir_all(&v03).unwrap();
        std::fs::create_dir_all(&v05).unwrap();
        std::fs::create_dir_all(&v99_incomplete).unwrap();
        std::fs::write(v03.join("typst.toml"), "[package]\nname = \"cetz\"\n").unwrap();
        std::fs::write(v05.join("typst.toml"), "[package]\nname = \"cetz\"\n").unwrap();

        let found = discover_local_cetz_package_in_roots(&[dir.path().to_path_buf()])
            .expect("should find highest valid semver cetz");
        assert_eq!(found.version, "0.5.3");
        assert_eq!(found.package_root, dir.path());
        assert_eq!(found.path, v05);
    }
}
