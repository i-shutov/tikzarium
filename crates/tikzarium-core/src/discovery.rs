//! Discover local TeX tools. Discovery does not execute TeX documents.
use crate::{probe_process::run_probe, windows_tex_security::require_safe_tex_child};
use std::{
    env,
    ffi::OsStr,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};

#[must_use]
pub fn find_executable(program: &str) -> Option<PathBuf> {
    if program.is_empty() {
        return None;
    }
    let path = Path::new(program);
    if path.components().count() > 1 || path.is_absolute() {
        return candidate(path);
    }
    let search = env::var_os("PATH")?;
    for dir in env::split_paths(&search) {
        let direct = dir.join(program);
        if let Some(found) = candidate(&direct) {
            return Some(found);
        }
        #[cfg(windows)]
        if Path::new(program).extension().is_none()
            && let Some(found) = candidate(&dir.join(format!("{program}.exe")))
        {
            return Some(found);
        }
    }
    None
}

fn candidate(path: &Path) -> Option<PathBuf> {
    if !path.is_file() {
        return None;
    }
    // XeLaTeX builds run with the source directory as their cwd. Resolve
    // explicit relative engine paths and relative PATH entries *at discovery*
    // so the selected installation cannot change during that cwd switch.
    if path.is_absolute() {
        Some(path.to_path_buf())
    } else {
        env::current_dir().ok().map(|cwd| cwd.join(path))
    }
}

/// Explicitly selected TeX compiler profile. Never silently cross-falls back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum TexEngineKind {
    #[default]
    XeLaTeX,
    LuaLaTeX,
}

impl TexEngineKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::XeLaTeX => "xelatex",
            Self::LuaLaTeX => "lualatex",
        }
    }

    #[must_use]
    pub const fn display_name(self) -> &'static str {
        match self {
            Self::XeLaTeX => "XeLaTeX",
            Self::LuaLaTeX => "LuaLaTeX",
        }
    }
}

/// The distribution can only be trusted when the engine itself reports it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TexDistribution {
    MiKTeX,
    TeXLive,
    Unknown,
}

impl TexDistribution {
    #[must_use]
    pub fn from_version(version: &str) -> Self {
        let lower = version.to_ascii_lowercase();
        if lower.contains("miktex") {
            Self::MiKTeX
        } else if lower.contains("tex live") || lower.contains("texlive") {
            Self::TeXLive
        } else {
            Self::Unknown
        }
    }
}

/// A version probe is read-only and never invokes a package manager.
#[derive(Clone, Debug)]
pub struct TexEngineIdentity {
    pub version: String,
    pub distribution: TexDistribution,
}

/// The first nonempty version line is displayed, but the full output is used
/// for classification because distributors may put the name on a later line.
pub fn inspect_tex_engine(path: &Path) -> std::io::Result<TexEngineIdentity> {
    require_safe_tex_child()?;
    // An executable still being published on Unix can temporarily refuse
    // execve() with ETXTBSY (26). Retry only that OS condition, with a
    // bounded delay; all other failures remain errors and never trigger
    // fallback to a different user-installed TeX distribution.
    let mut busy_retries = 0;
    let output = loop {
        match run_probe(Command::new(path).arg("--version"), Duration::from_secs(5)) {
            Err(error) if cfg!(unix) && error.raw_os_error() == Some(26) && busy_retries < 6 => {
                busy_retries += 1;
                thread::sleep(Duration::from_millis(25));
            }
            result => break result?,
        }
    };
    if !output.status.success() {
        return Err(std::io::Error::other(format!(
            "TeX engine --version exited with {}",
            output.status
        )));
    }
    let mut complete = String::from_utf8_lossy(&output.stdout).into_owned();
    complete.push_str(&String::from_utf8_lossy(&output.stderr));
    let version = complete
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("")
        .trim()
        .to_owned();
    Ok(TexEngineIdentity {
        distribution: TexDistribution::from_version(&complete),
        version,
    })
}

/// Backwards-compatible wrapper around [`inspect_tex_engine`].
pub fn inspect_xelatex(path: &Path) -> std::io::Result<TexEngineIdentity> {
    inspect_tex_engine(path)
}

/// An unavailable lookup is not evidence that a package is missing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PackageProbe {
    Present(PathBuf),
    Missing,
    Unavailable,
}

#[derive(Clone, Debug, Default)]
pub struct TexEnvironment {
    pub xelatex: Option<PathBuf>,
    pub xelatex_version: Option<String>,
    pub kpsewhich: Option<PathBuf>,
    pub pdf_renderer: Option<PathBuf>,
}

fn discover_engine(env_var: &str, program: &str) -> (Option<PathBuf>, Option<String>) {
    // An explicitly selected MiKTeX/TeX Live installation is authoritative.
    // A typo or removed installation must NOT silently switch to a different
    // PATH engine (including a different TeX distribution or another engine).
    let executable = match env::var_os(env_var) {
        Some(path) => candidate(Path::new(&path)),
        None => find_executable(program),
    };
    let version = executable
        .as_deref()
        .and_then(|p| inspect_tex_engine(p).ok())
        .map(|identity| {
            if TexDistribution::from_version(&identity.version) != TexDistribution::Unknown {
                identity.version
            } else {
                // Preserve the identity if the distributor only named itself
                // after the first version line, without adding a struct field.
                let suffix = match identity.distribution {
                    TexDistribution::MiKTeX => "MiKTeX",
                    TexDistribution::TeXLive => "TeX Live",
                    TexDistribution::Unknown => "unknown",
                };
                format!("{} [{suffix}]", identity.version)
            }
        });
    (executable, version)
}

/// Discover an explicit TeX engine (`XeLaTeX` or `LuaLaTeX`) without cross-engine fallback.
#[must_use]
pub fn discover_tex_engine(kind: TexEngineKind) -> (Option<PathBuf>, Option<String>) {
    match kind {
        TexEngineKind::XeLaTeX => discover_engine("TIKZARIUM_XELATEX", "xelatex"),
        TexEngineKind::LuaLaTeX => discover_engine("TIKZARIUM_LUALATEX", "lualatex"),
    }
}

#[must_use]
pub fn find_in_dir_var(var_value: Option<&OsStr>, program: &str) -> Option<PathBuf> {
    if program.is_empty() {
        return None;
    }
    let mut comps = Path::new(program).components();
    if !matches!(
        (comps.next(), comps.next()),
        (Some(std::path::Component::Normal(_)), None)
    ) {
        return None;
    }
    let raw = var_value?;
    if raw.is_empty() {
        return None;
    }
    let direct_dir = Path::new(raw);
    if direct_dir.is_dir() {
        if let Some(found) = candidate(&direct_dir.join(program)) {
            return Some(found);
        }
        #[cfg(windows)]
        if Path::new(program).extension().is_none()
            && let Some(found) = candidate(&direct_dir.join(format!("{program}.exe")))
        {
            return Some(found);
        }
    }
    for dir in env::split_paths(raw) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        if let Some(found) = candidate(&dir.join(program)) {
            return Some(found);
        }
        #[cfg(windows)]
        if Path::new(program).extension().is_none()
            && let Some(found) = candidate(&dir.join(format!("{program}.exe")))
        {
            return Some(found);
        }
    }
    None
}

/// Locate a Poppler CLI executable, preferring `POPPLER_BIN` (independent Poppler)
/// over `PATH` so MiKTeX's bundled helpers never shadow `POPPLER_BIN`.
#[must_use]
pub fn find_poppler_executable(program: &str) -> Option<PathBuf> {
    find_in_dir_var(env::var_os("POPPLER_BIN").as_deref(), program)
        .or_else(|| find_executable(program))
}

impl TexEnvironment {
    #[must_use]
    pub fn discover() -> Self {
        let (xelatex, xelatex_version) = discover_tex_engine(TexEngineKind::XeLaTeX);
        Self {
            xelatex,
            xelatex_version,
            kpsewhich: find_executable("kpsewhich"),
            pdf_renderer: find_poppler_executable("pdftoppm"),
        }
    }

    /// Return the executable path for `kind`, with zero cross-engine fallback.
    #[must_use]
    pub fn engine_executable(&self, kind: TexEngineKind) -> Option<PathBuf> {
        match kind {
            TexEngineKind::XeLaTeX => self.xelatex.clone(),
            TexEngineKind::LuaLaTeX => discover_tex_engine(TexEngineKind::LuaLaTeX).0,
        }
    }

    /// Return the probed version line for `kind`, with zero cross-engine fallback.
    #[must_use]
    pub fn engine_version(&self, kind: TexEngineKind) -> Option<String> {
        match kind {
            TexEngineKind::XeLaTeX => self.xelatex_version.clone(),
            TexEngineKind::LuaLaTeX => discover_tex_engine(TexEngineKind::LuaLaTeX).1,
        }
    }

    /// Read-only lookup: MiKTeX's native findtexmf never receives
    /// --must-exist (which can trigger package installation). We never call
    /// bare MiKTeX kpsewhich, which has historically triggered auto-install.
    #[must_use]
    pub fn probe_package(&self, name: &str) -> PackageProbe {
        if name.is_empty()
            || name.starts_with('/')
            || name.contains("..")
            || !name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
        {
            return PackageProbe::Unavailable;
        }

        let distribution = self
            .xelatex_version
            .as_deref()
            .map(TexDistribution::from_version)
            .unwrap_or(TexDistribution::Unknown);
        let tool = match distribution {
            TexDistribution::MiKTeX => tool_next_to_engine(self.xelatex.as_deref(), "findtexmf"),
            // Never probe the wrong TeX distribution via an unrelated PATH helper.
            TexDistribution::TeXLive => tool_next_to_engine(self.xelatex.as_deref(), "kpsewhich"),
            TexDistribution::Unknown => None,
        };
        let Some(tool) = tool else {
            return PackageProbe::Unavailable;
        };
        // Recheck the supported current-user token; no elevation or policy changes.
        if require_safe_tex_child().is_err() {
            return PackageProbe::Unavailable;
        }
        let output = run_probe(
            Command::new(tool).arg(OsStr::new(name)),
            Duration::from_secs(3),
        );
        let Ok(output) = output else {
            return PackageProbe::Unavailable;
        };
        if !output.status.success() {
            return PackageProbe::Missing;
        }
        let Ok(found) = String::from_utf8(output.stdout) else {
            return PackageProbe::Unavailable;
        };
        let path = PathBuf::from(found.trim());
        if path.is_file() {
            PackageProbe::Present(path)
        } else {
            PackageProbe::Missing
        }
    }

    /// Compatibility helper for existing read-only package panels.
    #[must_use]
    pub fn package_file(&self, name: &str) -> Option<PathBuf> {
        match self.probe_package(name) {
            PackageProbe::Present(path) => Some(path),
            PackageProbe::Missing | PackageProbe::Unavailable => None,
        }
    }
}

/// Only use the helper from the selected MiKTeX installation: a helper
/// from another PATH entry could inspect the wrong user/shared package tree.
fn tool_next_to_engine(engine: Option<&Path>, name: &str) -> Option<PathBuf> {
    let directory = engine?.parent()?;
    #[cfg(windows)]
    let filename = format!("{name}.exe");
    #[cfg(not(windows))]
    let filename = name;
    candidate(&directory.join(filename))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_executable_never_resolves() {
        assert_eq!(find_executable(""), None);
    }
    #[test]
    fn distribution_identity_is_explicit_and_fail_closed() {
        assert_eq!(
            TexDistribution::from_version("MiKTeX-XeTeX 4.20 (MiKTeX 25.12)"),
            TexDistribution::MiKTeX
        );
        assert_eq!(
            TexDistribution::from_version("XeTeX 0.999996 (TeX Live 2025)"),
            TexDistribution::TeXLive
        );
        assert_eq!(
            TexDistribution::from_version("XeTeX-custom 0.1"),
            TexDistribution::Unknown
        );
    }

    #[test]
    fn unknown_distribution_cannot_use_an_arbitrary_package_manager() {
        let env = TexEnvironment {
            xelatex: None,
            xelatex_version: Some("unidentified".to_owned()),
            kpsewhich: Some(PathBuf::from("/unknown/kpsewhich")),
            pdf_renderer: None,
        };
        assert_eq!(env.probe_package("tikz.sty"), PackageProbe::Unavailable);
    }

    #[test]
    fn texlive_probe_never_borrows_unrelated_path_helper() {
        let dir = tempfile::tempdir().unwrap();
        let engine = dir.path().join("xelatex");
        std::fs::write(&engine, "").unwrap();
        let selected = TexEnvironment {
            xelatex: Some(engine),
            xelatex_version: Some("XeTeX (TeX Live 2025)".into()),
            kpsewhich: Some(dir.path().join("unrelated-kpsewhich")),
            pdf_renderer: None,
        };
        assert_eq!(
            selected.probe_package("tikz.sty"),
            PackageProbe::Unavailable
        );
    }

    #[cfg(unix)]
    #[test]
    fn miktex_uses_sibling_findtexmf_without_install_option() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let directory = tempfile::tempdir().unwrap();
        let bin = directory.path().join("путь с пробелом");
        fs::create_dir_all(&bin).unwrap();
        let engine = bin.join("xelatex");
        fs::write(&engine, "").unwrap();
        let package = directory.path().join("tikz.sty");
        fs::write(&package, "% installed").unwrap();
        let argv = directory.path().join("arguments.txt");
        let tool = bin.join("findtexmf");
        let script = format!(
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\nprintf '%s\\n' '{}'\n",
            argv.display(),
            package.display()
        );
        fs::write(&tool, script).unwrap();
        let mut permissions = fs::metadata(&tool).unwrap().permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&tool, permissions).unwrap();

        let environment = TexEnvironment {
            xelatex: Some(engine),
            xelatex_version: Some("MiKTeX-XeTeX 4.20".to_owned()),
            kpsewhich: None,
            pdf_renderer: None,
        };
        assert_eq!(
            environment.probe_package("tikz.sty"),
            PackageProbe::Present(package)
        );
        assert_eq!(fs::read_to_string(argv).unwrap(), "tikz.sty\n");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn transient_executable_busy_probe_is_bounded_and_does_not_fallback() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let directory = tempfile::tempdir().unwrap();
        let engine = directory.path().join("MiKTeX with spaces");
        fs::write(
            &engine,
            r#"#!/bin/sh
echo 'MiKTeX-XeTeX 4.20 (MiKTeX 25.12)'
"#,
        )
        .unwrap();
        let mut permissions = fs::metadata(&engine).unwrap().permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&engine, permissions).unwrap();

        // Simulate a concurrent publisher holding the exact executable open
        // for writing. A Linux execve must return ETXTBSY until it is closed.
        let writer = fs::OpenOptions::new().write(true).open(&engine).unwrap();
        let release = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(65));
            drop(writer);
        });
        let identity = inspect_xelatex(&engine).unwrap();
        release.join().unwrap();
        assert_eq!(identity.distribution, TexDistribution::MiKTeX);
    }

    #[test]
    fn user_and_shared_miktex_roots_do_not_mix_lookup_helpers() {
        let directory = tempfile::tempdir().unwrap();
        let helper_name = if cfg!(windows) {
            "findtexmf.exe"
        } else {
            "findtexmf"
        };
        let user = directory.path().join("User MiKTeX Юникод");
        let shared = directory.path().join("Shared MiKTeX с пробелом");
        std::fs::create_dir_all(&user).unwrap();
        std::fs::create_dir_all(&shared).unwrap();
        let user_helper = user.join(helper_name);
        let shared_helper = shared.join(helper_name);
        std::fs::write(&user_helper, b"fake helper").unwrap();
        std::fs::write(&shared_helper, b"fake helper").unwrap();
        let user_engine = user.join("xelatex.exe");
        let shared_engine = shared.join("xelatex.exe");
        assert_eq!(
            tool_next_to_engine(Some(&user_engine), "findtexmf"),
            Some(user_helper.clone())
        );
        assert_eq!(
            tool_next_to_engine(Some(&shared_engine), "findtexmf"),
            Some(shared_helper)
        );
        std::fs::remove_file(user_helper).unwrap();
        assert_eq!(tool_next_to_engine(Some(&user_engine), "findtexmf"), None);
    }

    #[test]
    fn traversal_is_not_accepted_as_package_name() {
        let env = TexEnvironment {
            xelatex: None,
            xelatex_version: None,
            kpsewhich: None,
            pdf_renderer: None,
        };
        assert!(env.package_file("../../secrets.tex").is_none());
        assert!(env.package_file("a; echo").is_none());
    }

    #[test]
    fn find_in_dir_var_locates_poppler_tool_and_handles_missing() {
        let dir = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) {
            "pdftoppm.exe"
        } else {
            "pdftoppm"
        };
        let fake = dir.path().join(name);
        std::fs::write(&fake, b"fake").unwrap();

        assert_eq!(
            find_in_dir_var(Some(dir.path().as_os_str()), "pdftoppm"),
            Some(fake)
        );
        assert_eq!(
            find_in_dir_var(Some(dir.path().as_os_str()), "nonexistent-tool"),
            None
        );
        assert_eq!(find_in_dir_var(None, "pdftoppm"), None);
        assert_eq!(
            find_in_dir_var(Some(dir.path().as_os_str()), "../pdftoppm"),
            None
        );
        assert_eq!(
            find_in_dir_var(Some(dir.path().as_os_str()), "/usr/bin/pdftoppm"),
            None
        );
    }

    #[test]
    fn lualatex_version_strings_and_per_engine_lookup_have_no_cross_fallback() {
        assert_eq!(TexEngineKind::default(), TexEngineKind::XeLaTeX);
        assert_eq!(TexEngineKind::XeLaTeX.as_str(), "xelatex");
        assert_eq!(TexEngineKind::LuaLaTeX.as_str(), "lualatex");
        assert_eq!(TexEngineKind::XeLaTeX.display_name(), "XeLaTeX");
        assert_eq!(TexEngineKind::LuaLaTeX.display_name(), "LuaLaTeX");
        assert_eq!(
            TexDistribution::from_version("This is LuaHBTeX, Version 1.18.0 (TeX Live 2025)"),
            TexDistribution::TeXLive
        );
        assert_eq!(
            TexDistribution::from_version("MiKTeX-LuaTeX 24.4 (MiKTeX 24.4)"),
            TexDistribution::MiKTeX
        );

        let xelatex_only = TexEnvironment {
            xelatex: Some(PathBuf::from("/usr/bin/xelatex")),
            xelatex_version: Some("XeTeX 0.999996 (TeX Live 2025)".to_owned()),
            kpsewhich: None,
            pdf_renderer: None,
        };
        assert_eq!(
            xelatex_only.engine_executable(TexEngineKind::XeLaTeX),
            Some(PathBuf::from("/usr/bin/xelatex"))
        );
        assert_eq!(
            xelatex_only.engine_version(TexEngineKind::XeLaTeX),
            Some("XeTeX 0.999996 (TeX Live 2025)".to_owned())
        );
    }
}
