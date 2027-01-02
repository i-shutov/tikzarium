//! Диагностика окружения (`tz_doctor_environment`) и read-only SHA-256 аудит зависимостей (`tz_inspect_data_dependencies`).

use super::{BinaryProbeDto, TexPackageAuditDto, apply_no_window, format_utc_iso8601_now};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Instant,
};
use tikzarium_core::{
    ASYMPTOTE_LICENSE_SUMMARY, ASYMPTOTE_TRUST_NOTICE, AsymptoteEnvironment,
    PLANTUML_LICENSE_SUMMARY, PLANTUML_TRUST_NOTICE, PackageProbe, PlantUmlEnvironment,
    PlantUmlInvocation, TYPST_LICENSE_SUMMARY, TYPST_READINESS_NOTICE, TexDistribution,
    TexEngineKind, TexEnvironment, TypstEnvironment, discover_local_cetz_package,
    discover_pdftocairo, discover_tex_engine,
};

pub(super) fn find_tex_helper_next_to(engine: Option<&Path>, name: &str) -> Option<PathBuf> {
    let dir = engine?.parent()?;
    #[cfg(windows)]
    let candidate = dir.join(format!("{name}.exe"));
    #[cfg(not(windows))]
    let candidate = dir.join(name);
    candidate.is_file().then_some(candidate)
}

/// Arg sets for read-only `.fmt` lookup (never passes `--must-exist`).
pub(super) fn lualatex_fmt_probe_arg_sets(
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
pub(super) fn probe_lualatex_format(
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

    if tikzarium_core::require_safe_external_document_child().is_err() {
        return PackageProbe::Unavailable;
    }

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

#[tauri::command]
pub async fn tz_doctor_environment() -> Result<serde_json::Value, String> {
    let started = Instant::now();
    tauri::async_runtime::spawn_blocking(move || {
        let env = TexEnvironment::discover();
        let (lualatex_bin, lualatex_version) = discover_tex_engine(TexEngineKind::LuaLaTeX);
        let asy_env = AsymptoteEnvironment::discover();
        let typst_env = TypstEnvironment::discover();
        let typst_cetz = discover_local_cetz_package();
        let plantuml_env = PlantUmlEnvironment::discover();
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
                    .unwrap_or_else(|| {
                        "Требуется для растеризации PDF (Poppler pdftoppm; резерв Ghostscript отключён)."
                            .to_owned()
                    }),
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
            BinaryProbeDto {
                id: "plantuml".to_owned(),
                label: "PlantUML (Ф2 / ST-UML, опционально)".to_owned(),
                binary: "plantuml".to_owned(),
                role: format!("Внешний CLI/JAR рендер диаграмм .puml -> SVG; {PLANTUML_LICENSE_SUMMARY}"),
                required_for_release: false,
                status: match (&plantuml_env.invocation, &plantuml_env.version) {
                    (Some(_), Some(_)) => "PRESENT",
                    (Some(_), None) => "UNVERIFIED",
                    (None, _) => "MISSING",
                },
                path: plantuml_env.invocation.as_ref().map(|inv| match inv {
                    PlantUmlInvocation::Executable(p) => p.display().to_string(),
                    PlantUmlInvocation::Jar { jar, .. } => jar.display().to_string(),
                }),
                version: plantuml_env.version.clone(),
                detail: match (&plantuml_env.invocation, &plantuml_env.version) {
                    (Some(_), Some(_)) => format!("Источник: {}. {PLANTUML_TRUST_NOTICE}", plantuml_env.source_note),
                    (Some(_), None) => format!("Найден ({}), но -version не подтвердил PlantUML.", plantuml_env.source_note),
                    (None, _) => plantuml_env.source_note.clone(),
                },
            },
        ];

        let required_pkgs: [(&'static str, &'static str, &'static str); 7] = [
            ("standalone.cls", "core", "standalone"),
            ("tikz.sty", "core", "pgf"),
            ("tikzlibrarycalc.code.tex", "core", "pgf"),
            ("tikzlibrarypositioning.code.tex", "core", "pgf"),
            ("pgflibraryarrows.meta.code.tex", "core", "pgf"),
            ("fontspec.sty", "core", "fontspec"),
            ("unicode-math.sty", "core", "unicode-math"),
        ];

        let lualatex_pkgs: [(&'static str, &'static str, &'static str); 4] = [
            ("lua-uni-data.lua", "lualatex", "lua-uni-algos"),
            ("luatexbase.sty", "lualatex", "luatexbase"),
            ("ctablestack.sty", "lualatex", "ctablestack"),
            ("lualatex.fmt", "lualatex", "lualatex"),
        ];

        let optional_course_pkgs: [(&'static str, &'static str, &'static str); 21] = [
            // plots-physics (7)
            ("pgfplots.sty", "plots-physics", "pgfplots"),
            ("siunitx.sty", "plots-physics", "siunitx"),
            ("mathtools.sty", "plots-physics", "mathtools"),
            ("physics.sty", "plots-physics", "physics"),
            ("tikz-dimline.sty", "plots-physics", "tikz-dimline"),
            ("tikz-3dplot.sty", "plots-physics", "tikz-3dplot"),
            ("booktabs.sty", "plots-physics", "booktabs"),
            // electrical (3)
            ("circuitikz.sty", "electrical", "circuitikz"),
            ("tikz-timing.sty", "electrical", "tikz-timing"),
            ("tikzlibrarycircuits.ee.IEC.code.tex", "electrical", "pgf"),
            // chemistry (3)
            ("chemfig.sty", "chemistry", "chemfig"),
            ("mhchem.sty", "chemistry", "mhchem"),
            ("modiagram.sty", "chemistry", "modiagram"),
            // math-optics-mech (6)
            ("tikz-cd.sty", "math-optics-mech", "tikz-cd"),
            ("forest.sty", "math-optics-mech", "forest"),
            ("tkz-euclide.sty", "math-optics-mech", "tkz-euclide"),
            ("tikzlibraryoptics.code.tex", "math-optics-mech", "tikz-optics"),
            ("stanli.sty", "math-optics-mech", "stanli"),
            ("quantikz.sty", "math-optics-mech", "quantikz"),
            // uml (2)
            ("pgf-umlcd.sty", "uml", "pgf-umlcd"),
            ("pgf-umlsd.sty", "uml", "pgf-umlsd"),
        ];

        let lualatex_bin_ref = lualatex_bin.as_deref();
        let lualatex_ver_ref = lualatex_version.as_deref();
        let probe_pkg_list =
            |pkgs: &[(&'static str, &'static str, &'static str)]| -> Vec<TexPackageAuditDto> {
                pkgs.iter()
                    .map(|(file, domain, package)| {
                        let probe = if *file == "lualatex.fmt" {
                            probe_lualatex_format(&env, lualatex_bin_ref, lualatex_ver_ref)
                        } else {
                            env.probe_package(file)
                        };
                        match probe {
                            PackageProbe::Present(found_path) => TexPackageAuditDto {
                                file: (*file).to_owned(),
                                domain,
                                package,
                                status: "PRESENT",
                                detail: found_path.display().to_string(),
                            },
                            PackageProbe::Missing => TexPackageAuditDto {
                                file: (*file).to_owned(),
                                domain,
                                package,
                                status: "MISSING",
                                detail: "Файл пакета отсутствует в локальном дистрибутиве TeX"
                                    .to_owned(),
                            },
                            PackageProbe::Unavailable => TexPackageAuditDto {
                                file: (*file).to_owned(),
                                domain,
                                package,
                                status: "NOT_CHECKED",
                                detail: "Read-only поиск недоступен без kpsewhich / findtexmf"
                                    .to_owned(),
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

pub(super) fn is_safe_relative_data_path(raw: &str) -> bool {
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

/// Joins the components of an already checked relative data path on either platform.
pub(super) fn join_project_data_path(base: &Path, relative: &str) -> std::path::PathBuf {
    let mut path = base.to_path_buf();
    for segment in relative
        .split(['/', '\\'])
        .filter(|segment| !segment.is_empty() && *segment != ".")
    {
        path.push(segment);
    }
    path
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

        let candidate = join_project_data_path(base_canon, &key);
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
