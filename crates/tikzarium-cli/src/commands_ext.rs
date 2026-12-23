//! Extended real `ARCH-API-01` subcommands for `tikzarium-cli`.
//!
//! All operations run directly over `tikzarium-core` and `tikzarium-extensions`
//! without mocks, hidden fallbacks, network downloads, or system modifications.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tikzarium_core::{
    AsymptoteEnvironment, BpmnDiagnosticSeverity, BuildOptions, BuildRequest, BuildService,
    MAX_PUBLICATION_EXPORT_BYTES, PackageProbe, PlantUmlBuildRequest, PlantUmlBuildService,
    PlantUmlEnvironment, TexDistribution, TexEngineKind, TexEnvironment, TypstBuildRequest,
    TypstBuildService, TypstEnvironment, audit_font_log, audit_safe_publication_svg,
    discover_local_cetz_package, discover_pdftocairo, discover_tex_engine,
    export_bpmn_to_standalone_tikz, export_pdf_first_page_png_dpi, export_pdf_first_page_svg,
    inspect_tex_engine, inspect_xelatex, parse_and_validate_bpmn_xml, render_bpmn_to_svg,
};
use tikzarium_extensions::{
    scientific_resources::scan_scientific_resources,
    scientific_scan::{
        LiteralEditRequest, RecognitionConfidence, ScientificKind, SourceView, literal_key_value,
        plan_literal_key_edit, scan_scientific_source,
    },
};

pub const MAX_DEP_FILE_BYTES: u64 = 16 * 1024 * 1024;
const ALLOWED_SCAN_KEYS: &[&str] = &[
    "xmin",
    "xmax",
    "ymin",
    "ymax",
    "xtick distance",
    "ytick distance",
    "width",
    "height",
    "xtick",
    "ytick",
    "xlabel",
    "ylabel",
    "samples",
    "domain",
    "mark",
    "columns",
];

pub fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

pub fn atomic_write_bytes(destination: &Path, bytes: &[u8]) -> io::Result<()> {
    let directory = destination
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(directory)?;
    let mut tmp = tempfile::NamedTempFile::new_in(directory)?;
    tmp.write_all(bytes)?;
    tmp.flush()?;
    tmp.as_file().sync_all()?;
    tmp.persist(destination).map_err(|err| err.error)?;
    Ok(())
}

pub fn check_safe_inplace_target(target: &Path, allowed_exts: &[&str]) -> Result<(), String> {
    if target.as_os_str().is_empty() || target.file_name().is_none() {
        return Err("Refusing in-place target: empty or missing file name.".to_owned());
    }
    let ext_ok = target
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| allowed_exts.iter().any(|a| e.eq_ignore_ascii_case(a)));
    if !ext_ok {
        return Err(format!(
            "Refusing in-place target: expected extension in [{}].",
            allowed_exts.join(", ")
        ));
    }
    match fs::symlink_metadata(target) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("Refusing in-place write: target is a symbolic link.".to_owned());
            }
            if !meta.is_file() {
                return Err("Refusing in-place write: target is not a regular file.".to_owned());
            }
            if meta.permissions().readonly() {
                return Err("Refusing in-place write: target is read-only.".to_owned());
            }
        }
        Err(err) => {
            return Err(format!("Cannot inspect in-place target: {err}"));
        }
    }
    Ok(())
}

pub fn check_safe_output_path(
    source: &Path,
    destination: &Path,
    allowed_exts: &[&str],
) -> Result<(), String> {
    if destination.as_os_str().is_empty() || destination.file_name().is_none() {
        return Err("Refusing output path: empty or missing file name.".to_owned());
    }
    let ext_ok = destination
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| allowed_exts.iter().any(|a| e.eq_ignore_ascii_case(a)));
    if !ext_ok {
        return Err(format!(
            "Refusing output path: expected extension in [{}].",
            allowed_exts.join(", ")
        ));
    }
    if let (Ok(s), Ok(d)) = (source.canonicalize(), destination.canonicalize())
        && s == d
    {
        return Err("Refusing output path: cannot overwrite input source.".to_owned());
    }
    match fs::symlink_metadata(destination) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("Refusing output path: target is a symbolic link.".to_owned());
            }
            if !meta.is_file() {
                return Err("Refusing output path: target is not a regular file.".to_owned());
            }
            if meta.permissions().readonly() {
                return Err("Refusing output path: target is read-only.".to_owned());
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => {
            return Err(format!("Cannot inspect output path: {err}"));
        }
    }
    Ok(())
}

pub fn validate_relative_resource_path(raw: &str) -> Result<PathBuf, String> {
    if raw.is_empty() || raw.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err("Invalid resource path (empty or control characters).".to_owned());
    }
    let normalized = raw.replace('\\', "/");
    let path = Path::new(&normalized);
    if path.is_absolute() {
        return Err(format!("Absolute resource path rejected: {raw}"));
    }
    for comp in path.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Path traversal or root rejected: {raw}"));
            }
        }
    }
    Ok(path.to_path_buf())
}

#[derive(Debug, Serialize)]
pub struct DoctorPackageStatus {
    pub name: String,
    pub status: &'static str,
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DoctorJsonReport {
    pub ok: bool,
    pub exit_code: i32,
    pub xelatex_path: Option<String>,
    pub xelatex_version: Option<String>,
    pub lualatex_path: Option<String>,
    pub lualatex_version: Option<String>,
    pub distribution: String,
    pub pdf_renderer: Option<String>,
    pub pdftocairo: Option<String>,
    pub asymptote_path: Option<String>,
    pub asymptote_version: Option<String>,
    pub typst_path: Option<String>,
    pub typst_version: Option<String>,
    pub cetz_version: Option<String>,
    pub cetz_path: Option<String>,
    pub plantuml_available: bool,
    pub plantuml_version: Option<String>,
    pub required_packages: Vec<DoctorPackageStatus>,
    pub optional_packages: Vec<DoctorPackageStatus>,
}

pub fn build_doctor_json() -> DoctorJsonReport {
    let env = TexEnvironment::discover();
    let mut required_packages = Vec::new();
    let mut optional_packages = Vec::new();
    let mut xelatex_version = None;
    let mut distribution = "Unknown".to_owned();
    let mut missing = false;
    let mut unavailable = false;

    if let Some(xelatex) = env.xelatex.as_deref() {
        match inspect_xelatex(xelatex) {
            Ok(id) => {
                xelatex_version = Some(id.version);
                distribution = format!("{:?}", id.distribution);
                if id.distribution == TexDistribution::Unknown {
                    unavailable = true;
                }
            }
            Err(_) => {
                unavailable = true;
            }
        }
    } else {
        unavailable = true;
    }

    for pkg in [
        "standalone.cls",
        "tikz.sty",
        "tikzlibrarycalc.code.tex",
        "tikzlibrarypositioning.code.tex",
        "pgflibraryarrows.meta.code.tex",
        "fontspec.sty",
        "unicode-math.sty",
    ] {
        match env.probe_package(pkg) {
            PackageProbe::Present(p) => required_packages.push(DoctorPackageStatus {
                name: pkg.to_owned(),
                status: "present",
                path: Some(p.display().to_string()),
            }),
            PackageProbe::Missing => {
                missing = true;
                required_packages.push(DoctorPackageStatus {
                    name: pkg.to_owned(),
                    status: "missing",
                    path: None,
                });
            }
            PackageProbe::Unavailable => {
                unavailable = true;
                required_packages.push(DoctorPackageStatus {
                    name: pkg.to_owned(),
                    status: "not_checked",
                    path: None,
                });
            }
        }
    }

    for pkg in [
        "asymptote.sty",
        "circuitikz.sty",
        "tikz-timing.sty",
        "chemfig.sty",
        "mhchem.sty",
        "modiagram.sty",
        "siunitx.sty",
        "pgf-umlcd.sty",
        "pgf-umlsd.sty",
    ] {
        let (status, path) = match env.probe_package(pkg) {
            PackageProbe::Present(p) => ("present", Some(p.display().to_string())),
            PackageProbe::Missing => ("missing", None),
            PackageProbe::Unavailable => ("not_checked", None),
        };
        optional_packages.push(DoctorPackageStatus {
            name: pkg.to_owned(),
            status,
            path,
        });
    }

    let (lualatex_path, lualatex_version) = discover_tex_engine(TexEngineKind::LuaLaTeX);
    let asy = AsymptoteEnvironment::discover();
    let typst = TypstEnvironment::discover();
    let cetz = discover_local_cetz_package();
    let pdftocairo = discover_pdftocairo(env.pdf_renderer.as_deref());
    let plantuml = PlantUmlEnvironment::discover();

    let exit_code = if missing {
        3
    } else if unavailable {
        2
    } else {
        0
    };

    DoctorJsonReport {
        ok: exit_code == 0,
        exit_code,
        xelatex_path: env.xelatex.as_ref().map(|p| p.display().to_string()),
        xelatex_version,
        lualatex_path: lualatex_path.map(|p| p.display().to_string()),
        lualatex_version,
        distribution,
        pdf_renderer: env.pdf_renderer.as_ref().map(|p| p.display().to_string()),
        pdftocairo: pdftocairo.map(|p| p.display().to_string()),
        asymptote_path: asy.executable.map(|p| p.display().to_string()),
        asymptote_version: asy.version,
        typst_path: typst.executable.map(|p| p.display().to_string()),
        typst_version: typst.version,
        cetz_version: cetz.as_ref().map(|c| c.version.clone()),
        cetz_path: cetz.map(|c| c.path.display().to_string()),
        plantuml_available: plantuml.invocation.is_some(),
        plantuml_version: plantuml.version,
        required_packages,
        optional_packages,
    }
}

#[derive(Debug, Serialize)]
pub struct BuildJsonReport {
    pub ok: bool,
    pub engine: String,
    pub source: String,
    pub output: String,
    pub bytes: usize,
    pub output_sha256: String,
    pub dependencies_count: usize,
    pub elapsed_ms: u128,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

pub fn build_tex_with_engine(
    source: &Path,
    destination: &Path,
    engine: TexEngineKind,
    log_path: Option<&Path>,
) -> Result<BuildJsonReport, (i32, String)> {
    check_safe_output_path(source, destination, &["pdf"]).map_err(|e| (4, e))?;
    let tex_env = TexEnvironment::discover();
    let engine_bin = match engine {
        TexEngineKind::XeLaTeX => tex_env.xelatex.clone(),
        TexEngineKind::LuaLaTeX => discover_tex_engine(TexEngineKind::LuaLaTeX).0,
    };
    let Some(executable) = engine_bin else {
        let msg = if engine == TexEngineKind::XeLaTeX
            && let Some(selected) = std::env::var_os("TIKZARIUM_XELATEX")
            && !selected.is_empty()
        {
            format!(
                "XeLaTeX: INVALID TIKZARIUM_XELATEX={} (no fallback to another PATH engine)",
                PathBuf::from(selected).display()
            )
        } else if engine == TexEngineKind::LuaLaTeX
            && let Some(selected) = std::env::var_os("TIKZARIUM_LUALATEX")
            && !selected.is_empty()
        {
            format!(
                "LuaLaTeX: INVALID TIKZARIUM_LUALATEX={} (no fallback to another PATH engine)",
                PathBuf::from(selected).display()
            )
        } else {
            format!(
                "{} is missing (no silent fallback to another TeX engine).",
                engine.display_name()
            )
        };
        return Err((2, msg));
    };
    let identity = match inspect_tex_engine(&executable) {
        Ok(id) => id,
        Err(err) => {
            return Err((
                2,
                format!(
                    "{} version probe failed at {}: {err}",
                    engine.display_name(),
                    executable.display()
                ),
            ));
        }
    };
    if identity.distribution == TexDistribution::Unknown {
        return Err((
            2,
            format!(
                "{} distribution at {} is unknown/unverified (refusing build).",
                engine.display_name(),
                executable.display()
            ),
        ));
    }
    let req = BuildRequest {
        source: source.to_path_buf(),
        xelatex: executable,
        pdf_renderer: tex_env.pdf_renderer,
        options: BuildOptions {
            rasterize_first_page: false,
            log_path: log_path.map(Path::to_path_buf),
            engine,
            ..BuildOptions::default()
        },
    };
    let artifact = BuildService::new()
        .run(&req)
        .map_err(|err| (3, format!("{} build failed: {err}", engine.display_name())))?;
    atomic_write_bytes(destination, &artifact.pdf)
        .map_err(|err| (4, format!("Cannot atomically publish PDF: {err}")))?;
    let warnings = audit_font_log(&artifact.log)
        .issues
        .into_iter()
        .map(|i| format!("{:?}: {}", i.kind, i.message))
        .collect();
    Ok(BuildJsonReport {
        ok: true,
        engine: engine.as_str().to_owned(),
        source: source.display().to_string(),
        output: destination.display().to_string(),
        bytes: artifact.pdf.len(),
        output_sha256: sha256_bytes_hex(&artifact.pdf),
        dependencies_count: artifact.dependencies.len(),
        elapsed_ms: artifact.elapsed.as_millis(),
        warnings,
    })
}

pub fn build_typst_file(
    source: &Path,
    destination: &Path,
) -> Result<BuildJsonReport, (i32, String)> {
    check_safe_output_path(source, destination, &["pdf"]).map_err(|e| (4, e))?;
    let typst_env = TypstEnvironment::discover();
    let Some(executable) = typst_env.executable else {
        return Err((
            2,
            "Typst CLI is missing (offline-only, no auto-install).".to_owned(),
        ));
    };
    let project_root = source
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_path_buf);
    let req = TypstBuildRequest {
        source: source.to_path_buf(),
        stdin_source: None,
        executable,
        project_root,
        package_path: None,
        timeout: Duration::from_secs(30),
    };
    let artifact = TypstBuildService::new()
        .run(&req)
        .map_err(|err| (3, format!("Typst build failed: {err}")))?;
    atomic_write_bytes(destination, &artifact.pdf)
        .map_err(|err| (4, format!("Cannot atomically publish PDF: {err}")))?;
    let warnings = artifact
        .diagnostics
        .into_iter()
        .map(|d| d.message)
        .collect();
    Ok(BuildJsonReport {
        ok: true,
        engine: "typst".to_owned(),
        source: source.display().to_string(),
        output: destination.display().to_string(),
        bytes: artifact.pdf.len(),
        output_sha256: sha256_bytes_hex(&artifact.pdf),
        dependencies_count: 0,
        elapsed_ms: artifact.elapsed.as_millis(),
        warnings,
    })
}

pub fn build_plantuml_file(
    source: &Path,
    destination: &Path,
) -> Result<BuildJsonReport, (i32, String)> {
    check_safe_output_path(source, destination, &["svg"]).map_err(|e| (4, e))?;
    let uml_src =
        fs::read_to_string(source).map_err(|e| (4, format!("Cannot read source: {e}")))?;
    let env = PlantUmlEnvironment::discover();
    let Some(invocation) = env.invocation else {
        return Err((2, format!("PlantUML unavailable: {}", env.source_note)));
    };
    let req = PlantUmlBuildRequest {
        source: uml_src,
        invocation,
        timeout: Duration::from_secs(30),
    };
    let artifact = Arc::new(PlantUmlBuildService::new())
        .run(&req)
        .map_err(|err| (3, format!("PlantUML build failed: {err}")))?;
    atomic_write_bytes(destination, &artifact.svg)
        .map_err(|err| (4, format!("Cannot atomically publish SVG: {err}")))?;
    Ok(BuildJsonReport {
        ok: true,
        engine: "plantuml".to_owned(),
        source: source.display().to_string(),
        output: destination.display().to_string(),
        bytes: artifact.svg.len(),
        output_sha256: sha256_bytes_hex(&artifact.svg),
        dependencies_count: 0,
        elapsed_ms: artifact.elapsed.as_millis(),
        warnings: Vec::new(),
    })
}

pub fn build_bpmn_file(
    source: &Path,
    destination: &Path,
) -> Result<BuildJsonReport, (i32, String)> {
    let ext = destination
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "svg" | "tex" | "pdf") {
        return Err((
            4,
            "Refusing BPMN output path: expected .svg, .tex, or .pdf.".to_owned(),
        ));
    }
    check_safe_output_path(source, destination, &["svg", "tex", "pdf"]).map_err(|e| (4, e))?;
    let xml = fs::read_to_string(source).map_err(|e| (4, format!("Cannot read BPMN XML: {e}")))?;
    let model = parse_and_validate_bpmn_xml(&xml);
    let errors: Vec<String> = model
        .diagnostics
        .iter()
        .filter(|d| d.severity == BpmnDiagnosticSeverity::Error)
        .map(|d| format!("{} (line {}): {}", d.code, d.line, d.message_ru))
        .collect();
    if !errors.is_empty() {
        return Err((3, format!("BPMN validation failed: {}", errors.join("; "))));
    }
    let warnings: Vec<String> = model
        .diagnostics
        .iter()
        .filter(|d| d.severity == BpmnDiagnosticSeverity::Warning)
        .map(|d| format!("{} (line {}): {}", d.code, d.line, d.message_ru))
        .collect();

    match ext.as_str() {
        "svg" => {
            let svg = render_bpmn_to_svg(&model).map_err(|e| (3, e))?;
            audit_safe_publication_svg(svg.as_bytes())
                .map_err(|e| (3, format!("BPMN SVG failed safety audit: {e}")))?;
            atomic_write_bytes(destination, svg.as_bytes())
                .map_err(|e| (4, format!("Cannot write BPMN SVG: {e}")))?;
            Ok(BuildJsonReport {
                ok: true,
                engine: "bpmn-svg".to_owned(),
                source: source.display().to_string(),
                output: destination.display().to_string(),
                bytes: svg.len(),
                output_sha256: sha256_bytes_hex(svg.as_bytes()),
                dependencies_count: 0,
                elapsed_ms: 0,
                warnings,
            })
        }
        "tex" => {
            let tex = export_bpmn_to_standalone_tikz(&model);
            atomic_write_bytes(destination, tex.as_bytes())
                .map_err(|e| (4, format!("Cannot write BPMN TikZ: {e}")))?;
            Ok(BuildJsonReport {
                ok: true,
                engine: "bpmn-tikz".to_owned(),
                source: source.display().to_string(),
                output: destination.display().to_string(),
                bytes: tex.len(),
                output_sha256: sha256_bytes_hex(tex.as_bytes()),
                dependencies_count: 0,
                elapsed_ms: 0,
                warnings,
            })
        }
        "pdf" => {
            let tex = export_bpmn_to_standalone_tikz(&model);
            let tmp = tempfile::tempdir()
                .map_err(|e| (4, format!("Cannot create temp dir for BPMN PDF: {e}")))?;
            let tmp_tex = tmp.path().join("bpmn_figure.tex");
            fs::write(&tmp_tex, tex.as_bytes())
                .map_err(|e| (4, format!("Cannot write temp BPMN .tex: {e}")))?;
            let mut report =
                build_tex_with_engine(&tmp_tex, destination, TexEngineKind::XeLaTeX, None)?;
            report.engine = "bpmn-pdf".to_owned();
            report.source = source.display().to_string();
            report.warnings.extend(warnings);
            Ok(report)
        }
        _ => unreachable!(),
    }
}

#[derive(Debug, Serialize)]
pub struct ExportJsonReport {
    pub ok: bool,
    pub format: String,
    pub dpi: Option<u32>,
    pub input: String,
    pub output: String,
    pub bytes: usize,
    pub output_sha256: String,
}

pub fn export_pdf_graphic(
    input_pdf: &Path,
    destination: &Path,
    explicit_format: Option<&str>,
    dpi: Option<u32>,
) -> Result<ExportJsonReport, (i32, String)> {
    let inferred = destination
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let fmt = explicit_format
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or(inferred);
    let (ext, effective_dpi) = match fmt.as_str() {
        "svg" => ("svg", None),
        "png" => {
            let value = dpi.unwrap_or(300);
            if !(72..=600).contains(&value) {
                return Err((1, format!("DPI {value} out of allowed range 72..=600.")));
            }
            ("png", Some(value))
        }
        other => {
            return Err((
                1,
                format!("Unsupported export format '{other}' (expected svg|png)."),
            ));
        }
    };
    check_safe_output_path(input_pdf, destination, &[ext]).map_err(|e| (4, e))?;

    let meta = fs::metadata(input_pdf).map_err(|e| (4, format!("Cannot read input PDF: {e}")))?;
    if !meta.is_file() {
        return Err((4, "Input PDF is not a regular file.".to_owned()));
    }
    if meta.len() > MAX_PUBLICATION_EXPORT_BYTES {
        return Err((
            4,
            format!(
                "Input PDF exceeds budget ({} bytes limit).",
                MAX_PUBLICATION_EXPORT_BYTES
            ),
        ));
    }
    let mut header = [0u8; 5];
    File::open(input_pdf)
        .and_then(|mut f| f.read_exact(&mut header))
        .map_err(|e| (4, format!("Cannot read PDF header: {e}")))?;
    if &header != b"%PDF-" {
        return Err((4, "Input file does not start with %PDF-.".to_owned()));
    }

    let env = TexEnvironment::discover();
    let out_bytes = match ext {
        "svg" => {
            let pdftocairo = discover_pdftocairo(env.pdf_renderer.as_deref()).ok_or_else(|| {
                (
                    2,
                    "Poppler pdftocairo not found (no Ghostscript fallback).".to_owned(),
                )
            })?;
            export_pdf_first_page_svg(&pdftocairo, input_pdf)
                .map_err(|e| (3, format!("SVG export failed: {e}")))?
        }
        "png" => {
            let pdftoppm = env.pdf_renderer.ok_or_else(|| {
                (
                    2,
                    "Poppler pdftoppm not found (no Ghostscript fallback).".to_owned(),
                )
            })?;
            export_pdf_first_page_png_dpi(&pdftoppm, input_pdf, effective_dpi.unwrap_or(300))
                .map_err(|e| (3, format!("PNG export failed: {e}")))?
        }
        _ => unreachable!(),
    };
    atomic_write_bytes(destination, &out_bytes)
        .map_err(|e| (4, format!("Cannot atomically publish export: {e}")))?;
    Ok(ExportJsonReport {
        ok: true,
        format: ext.to_owned(),
        dpi: effective_dpi,
        input: input_pdf.display().to_string(),
        output: destination.display().to_string(),
        bytes: out_bytes.len(),
        output_sha256: sha256_bytes_hex(&out_bytes),
    })
}

fn kind_name(kind: ScientificKind) -> &'static str {
    match kind {
        ScientificKind::Axis => "axis",
        ScientificKind::GroupPlot => "groupplot",
        ScientificKind::NextGroupPlot => "nextgroupplot",
        ScientificKind::TableTypeset => "pgfplotstabletypeset",
        ScientificKind::AddPlot => "addplot",
        ScientificKind::NativePlot => "nativeplot",
        ScientificKind::Draw => "draw",
        ScientificKind::Path => "path",
        ScientificKind::Fill => "fill",
        ScientificKind::Clip => "clip",
        ScientificKind::Node => "node",
        ScientificKind::Coordinate => "coordinate",
        ScientificKind::Pic => "pic",
        ScientificKind::Dimline => "dimline",
        ScientificKind::ForeachOpaque => "foreach_opaque",
    }
}

#[derive(Debug, Serialize)]
pub struct ScanPropertyDto {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Serialize)]
pub struct ScanInstanceDto {
    pub index: usize,
    pub kind: &'static str,
    pub confidence: &'static str,
    pub byte_start: usize,
    pub byte_end: usize,
    pub properties: Vec<ScanPropertyDto>,
}

#[derive(Debug, Serialize)]
pub struct ScanResourceDto {
    pub kind: String,
    pub path: String,
    pub line: usize,
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct ScanJsonReport {
    pub ok: bool,
    pub revision: u64,
    pub source_sha256: String,
    pub instances: Vec<ScanInstanceDto>,
    pub resources: Vec<ScanResourceDto>,
    pub error: Option<String>,
}

pub fn scan_tex_source(source: &str, revision: u64) -> ScanJsonReport {
    let view = SourceView {
        text: source,
        revision,
    };
    let source_sha256 = sha256_bytes_hex(source.as_bytes());
    let resources = match scan_scientific_resources(view) {
        Ok(list) => list
            .into_iter()
            .map(|r| ScanResourceDto {
                kind: format!("{:?}", r.kind),
                path: r.path,
                line: r.line,
                status: format!("{:?}", r.status),
            })
            .collect(),
        Err(_) => Vec::new(),
    };
    match scan_scientific_source(view) {
        Ok(found) => {
            let instances = found
                .iter()
                .enumerate()
                .map(|(index, inst)| {
                    let properties = ALLOWED_SCAN_KEYS
                        .iter()
                        .filter_map(|&k| {
                            literal_key_value(view, inst, k)
                                .ok()
                                .map(|v| ScanPropertyDto {
                                    key: k.to_owned(),
                                    value: v,
                                })
                        })
                        .collect();
                    ScanInstanceDto {
                        index,
                        kind: kind_name(inst.kind),
                        confidence: match inst.confidence {
                            RecognitionConfidence::Lexical => "lexical",
                            RecognitionConfidence::Opaque => "opaque",
                        },
                        byte_start: inst.range.start,
                        byte_end: inst.range.end,
                        properties,
                    }
                })
                .collect();
            ScanJsonReport {
                ok: true,
                revision,
                source_sha256,
                instances,
                resources,
                error: None,
            }
        }
        Err(err) => ScanJsonReport {
            ok: false,
            revision,
            source_sha256,
            instances: Vec::new(),
            resources,
            error: Some(err.to_string()),
        },
    }
}

#[derive(Debug, Serialize)]
pub struct PatchJsonReport {
    pub ok: bool,
    pub revision: u64,
    pub before_sha256: String,
    pub after_sha256: Option<String>,
    pub byte_start: usize,
    pub byte_end: usize,
    pub expected_old: String,
    pub replacement: String,
    pub wrote_path: Option<String>,
    pub error: Option<String>,
}

pub fn apply_scientific_patch(
    source: &str,
    revision: u64,
    instance_index: usize,
    key: &str,
    expected_old: &str,
    replacement: &str,
) -> Result<(PatchJsonReport, String), Box<PatchJsonReport>> {
    let before_sha256 = sha256_bytes_hex(source.as_bytes());
    let view = SourceView {
        text: source,
        revision,
    };
    let make_err = |msg: String| {
        Box::new(PatchJsonReport {
            ok: false,
            revision,
            before_sha256: before_sha256.clone(),
            after_sha256: None,
            byte_start: 0,
            byte_end: 0,
            expected_old: expected_old.to_owned(),
            replacement: replacement.to_owned(),
            wrote_path: None,
            error: Some(msg),
        })
    };
    let instances = scan_scientific_source(view).map_err(|e| make_err(e.to_string()))?;
    let Some(inst) = instances.get(instance_index) else {
        return Err(make_err(format!(
            "Instance index {instance_index} out of range (found {}).",
            instances.len()
        )));
    };
    let patch = plan_literal_key_edit(LiteralEditRequest {
        view,
        instance: inst,
        key,
        expected_old,
        replacement,
    })
    .map_err(|e| make_err(e.to_string()))?;
    let range = patch.range.clone();
    let mut patched = source.to_owned();
    let mut next_revision = revision;
    patch
        .apply(&mut patched, &mut next_revision)
        .map_err(|e| make_err(e.to_string()))?;
    let after_sha256 = sha256_bytes_hex(patched.as_bytes());
    Ok((
        PatchJsonReport {
            ok: true,
            revision: next_revision,
            before_sha256,
            after_sha256: Some(after_sha256),
            byte_start: range.start,
            byte_end: range.end,
            expected_old: expected_old.to_owned(),
            replacement: replacement.to_owned(),
            wrote_path: None,
            error: None,
        },
        patched,
    ))
}

#[derive(Debug, Serialize)]
pub struct DepEntryReport {
    pub path: String,
    pub kind: String,
    pub line: usize,
    pub status: &'static str,
    pub bytes: Option<u64>,
    pub sha256: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DepsJsonReport {
    pub ok: bool,
    pub base_dir: String,
    pub items: Vec<DepEntryReport>,
    pub error: Option<String>,
}

pub fn inspect_tex_dependencies(source: &str, base_dir: &Path) -> DepsJsonReport {
    let canon_base = match base_dir.canonicalize() {
        Ok(p) if p.is_dir() => p,
        Ok(_) => {
            return DepsJsonReport {
                ok: false,
                base_dir: base_dir.display().to_string(),
                items: Vec::new(),
                error: Some("base_dir is not a directory.".to_owned()),
            };
        }
        Err(err) => {
            return DepsJsonReport {
                ok: false,
                base_dir: base_dir.display().to_string(),
                items: Vec::new(),
                error: Some(format!("Cannot canonicalize base_dir: {err}")),
            };
        }
    };
    let refs = match scan_scientific_resources(SourceView {
        text: source,
        revision: 0,
    }) {
        Ok(r) => r,
        Err(err) => {
            return DepsJsonReport {
                ok: false,
                base_dir: canon_base.display().to_string(),
                items: Vec::new(),
                error: Some(err.to_string()),
            };
        }
    };
    let mut items = Vec::new();
    for r in refs {
        let rel = match validate_relative_resource_path(&r.path) {
            Ok(p) => p,
            Err(note) => {
                items.push(DepEntryReport {
                    path: r.path,
                    kind: format!("{:?}", r.kind),
                    line: r.line,
                    status: "rejected",
                    bytes: None,
                    sha256: None,
                    note: Some(note),
                });
                continue;
            }
        };
        let candidate = canon_base.join(&rel);
        let canon = match candidate.canonicalize() {
            Ok(p) => p,
            Err(_) => {
                items.push(DepEntryReport {
                    path: r.path,
                    kind: format!("{:?}", r.kind),
                    line: r.line,
                    status: "missing",
                    bytes: None,
                    sha256: None,
                    note: Some("File not found.".to_owned()),
                });
                continue;
            }
        };
        if !canon.starts_with(&canon_base) {
            items.push(DepEntryReport {
                path: r.path,
                kind: format!("{:?}", r.kind),
                line: r.line,
                status: "rejected",
                bytes: None,
                sha256: None,
                note: Some("Resolved path escapes base_dir (symlink containment).".to_owned()),
            });
            continue;
        }
        let Ok(meta) = fs::metadata(&canon) else {
            items.push(DepEntryReport {
                path: r.path,
                kind: format!("{:?}", r.kind),
                line: r.line,
                status: "missing",
                bytes: None,
                sha256: None,
                note: Some("Unreadable metadata.".to_owned()),
            });
            continue;
        };
        if !meta.is_file() || meta.len() > MAX_DEP_FILE_BYTES {
            items.push(DepEntryReport {
                path: r.path,
                kind: format!("{:?}", r.kind),
                line: r.line,
                status: "rejected",
                bytes: Some(meta.len()),
                sha256: None,
                note: Some(format!("Not a regular file <= {MAX_DEP_FILE_BYTES} bytes.")),
            });
            continue;
        }
        match fs::read(&canon) {
            Ok(bytes) => items.push(DepEntryReport {
                path: r.path,
                kind: format!("{:?}", r.kind),
                line: r.line,
                status: "present",
                bytes: Some(bytes.len() as u64),
                sha256: Some(sha256_bytes_hex(&bytes)),
                note: None,
            }),
            Err(err) => items.push(DepEntryReport {
                path: r.path,
                kind: format!("{:?}", r.kind),
                line: r.line,
                status: "missing",
                bytes: None,
                sha256: None,
                note: Some(err.to_string()),
            }),
        }
    }
    let ok = items.iter().all(|i| i.status != "rejected");
    DepsJsonReport {
        ok,
        base_dir: canon_base.display().to_string(),
        items,
        error: None,
    }
}

pub fn print_json<T: Serialize>(value: &T) {
    match serde_json::to_string_pretty(value) {
        Ok(text) => println!("{text}"),
        Err(err) => eprintln!("JSON serialization error: {err}"),
    }
}

pub fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|a| a == flag)
}

pub fn take_flag_value<'a>(args: &'a [String], flag: &str) -> Result<Option<&'a str>, String> {
    let mut found = None;
    let mut i = 0usize;
    while i < args.len() {
        if args[i] == flag {
            let Some(val) = args.get(i + 1) else {
                return Err(format!("Missing value after {flag}."));
            };
            if found.is_some() {
                return Err(format!("Duplicate option {flag}."));
            }
            found = Some(val.as_str());
            i += 2;
        } else {
            i += 1;
        }
    }
    Ok(found)
}

pub fn run_export_cmd(args: &[String]) -> i32 {
    let json = has_flag(args, "--json");
    if args.len() < 4 {
        eprintln!(
            "Expected: export <input.pdf> <output.svg|output.png> [--format svg|png] [--dpi <72..600>] [--json]"
        );
        return 1;
    }
    let input = PathBuf::from(&args[2]);
    let output = PathBuf::from(&args[3]);
    let fmt = match take_flag_value(&args[4..], "--format") {
        Ok(v) => v,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let dpi = match take_flag_value(&args[4..], "--dpi") {
        Ok(Some(raw)) => match raw.parse::<u32>() {
            Ok(v) => Some(v),
            Err(_) => {
                eprintln!("Invalid --dpi value: {raw}");
                return 1;
            }
        },
        Ok(None) => None,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    match export_pdf_graphic(&input, &output, fmt, dpi) {
        Ok(report) => {
            if json {
                print_json(&report);
            } else {
                println!(
                    "Exported {} ({} bytes, sha256={})",
                    report.output, report.bytes, report.output_sha256
                );
            }
            0
        }
        Err((code, msg)) => {
            if json {
                print_json(&serde_json::json!({ "ok": false, "error": msg }));
            } else {
                eprintln!("{msg}");
            }
            code
        }
    }
}

pub fn run_scan_cmd(args: &[String]) -> i32 {
    let json = has_flag(args, "--json");
    let use_cst = has_flag(args, "--cst");
    if args.len() < 3 {
        eprintln!("Expected: scan <source.tex> [--cst] [--revision <u64>] [--json]");
        return 1;
    }
    let source_path = PathBuf::from(&args[2]);
    let rev = match take_flag_value(&args[3..], "--revision") {
        Ok(Some(raw)) => match raw.parse::<u64>() {
            Ok(v) => v,
            Err(_) => {
                eprintln!("Invalid --revision value: {raw}");
                return 1;
            }
        },
        Ok(None) => 0,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let text = match fs::read_to_string(&source_path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("Cannot read {}: {e}", source_path.display());
            return 4;
        }
    };
    if use_cst {
        return match tikzarium_extensions::tikz_cst::parse_tikz_cst(&text, rev) {
            Ok(doc) => {
                if json {
                    print_json(&serde_json::json!({ "ok": true, "document": doc }));
                } else {
                    println!(
                        "CST {}: {} pictures, {} preamble, {} opaque, {} refused, {} legacy-n1 (sha256={})",
                        source_path.display(),
                        doc.pictures.len(),
                        doc.preamble.len(),
                        doc.opaque_count,
                        doc.refused_count,
                        doc.legacy_n1_count,
                        doc.source_sha256
                    );
                }
                0
            }
            Err(err) => {
                if json {
                    print_json(&serde_json::json!({ "ok": false, "error": err.to_string() }));
                } else {
                    eprintln!("CST parse failed: {err}");
                }
                3
            }
        };
    }
    let report = scan_tex_source(&text, rev);
    if json {
        print_json(&report);
    } else if report.ok {
        println!(
            "Scanned {}: {} instances, {} resources (sha256={})",
            source_path.display(),
            report.instances.len(),
            report.resources.len(),
            report.source_sha256
        );
        for inst in &report.instances {
            let props: Vec<String> = inst
                .properties
                .iter()
                .map(|p| format!("{}={}", p.key, p.value))
                .collect();
            println!(
                "  #{} {} [{}] bytes {}..{} {}",
                inst.index,
                inst.kind,
                inst.confidence,
                inst.byte_start,
                inst.byte_end,
                props.join(", ")
            );
        }
    } else {
        eprintln!(
            "Scan failed: {}",
            report.error.as_deref().unwrap_or("unknown error")
        );
    }
    if report.ok { 0 } else { 3 }
}

pub fn run_patch_cmd(args: &[String]) -> i32 {
    let json = has_flag(args, "--json");
    let in_place = has_flag(args, "--in-place");
    let clean_legacy_n1 = has_flag(args, "--clean-legacy-n1");
    if args.len() < 3 {
        eprintln!(
            "Expected: patch <source.tex> (--clean-legacy-n1 | --instance <idx> --key <key> --expected-old <val> --replacement <val>) [--out <dest.tex> | --in-place] [--revision <u64>] [--json]"
        );
        return 1;
    }
    let source_path = PathBuf::from(&args[2]);
    let opts = &args[3..];
    if clean_legacy_n1 {
        let revision = match take_flag_value(opts, "--revision") {
            Ok(Some(raw)) => match raw.parse::<u64>() {
                Ok(v) => v,
                Err(_) => {
                    eprintln!("Invalid --revision: {raw}");
                    return 1;
                }
            },
            Ok(None) => 0,
            Err(e) => {
                eprintln!("{e}");
                return 1;
            }
        };
        let out_path = match take_flag_value(opts, "--out") {
            Ok(v) => v.map(PathBuf::from),
            Err(e) => {
                eprintln!("{e}");
                return 1;
            }
        };
        if in_place && out_path.is_some() {
            eprintln!("Use either --in-place or --out, not both.");
            return 1;
        }
        let text = match fs::read_to_string(&source_path) {
            Ok(t) => t,
            Err(e) => {
                eprintln!("Cannot read {}: {e}", source_path.display());
                return 4;
            }
        };
        let plan = tikzarium_extensions::tikz_cst::plan_clean_legacy_n1(&text, revision);
        if !plan.ok {
            if json {
                print_json(&plan);
            } else {
                eprintln!("{}", plan.refusal_ru.as_deref().unwrap_or("Refused"));
            }
            return 3;
        }
        let mut patched = text.clone();
        let mut edits_desc = plan.edits.clone();
        edits_desc.sort_by_key(|e| std::cmp::Reverse((e.start_byte, e.end_byte)));
        for edit in &edits_desc {
            if edit.end_byte <= patched.len()
                && patched.is_char_boundary(edit.start_byte)
                && patched.is_char_boundary(edit.end_byte)
                && &patched[edit.start_byte..edit.end_byte] == edit.expected_old.as_str()
            {
                patched.replace_range(edit.start_byte..edit.end_byte, &edit.replacement);
            } else {
                eprintln!("Legacy n1 cleanup edit out of sync.");
                return 3;
            }
        }
        let mut wrote_path = None;
        if !edits_desc.is_empty() {
            if in_place {
                if let Err(e) = check_safe_inplace_target(&source_path, &["tex", "tikz"]) {
                    eprintln!("{e}");
                    return 4;
                }
                if let Err(e) = atomic_write_bytes(&source_path, patched.as_bytes()) {
                    eprintln!("Cannot write cleaned file in place: {e}");
                    return 4;
                }
                wrote_path = Some(source_path.display().to_string());
            } else if let Some(ref dest) = out_path {
                if let Err(e) = check_safe_output_path(&source_path, dest, &["tex", "tikz"]) {
                    eprintln!("{e}");
                    return 4;
                }
                if let Err(e) = atomic_write_bytes(dest, patched.as_bytes()) {
                    eprintln!("Cannot write cleaned file: {e}");
                    return 4;
                }
                wrote_path = Some(dest.display().to_string());
            }
        }
        let after_sha = sha256_bytes_hex(patched.as_bytes());
        if json {
            print_json(&serde_json::json!({
                "ok": true,
                "removedCount": edits_desc.len(),
                "beforeSha256": plan.before_sha256,
                "afterSha256": after_sha,
                "wrotePath": wrote_path,
            }));
        } else {
            println!(
                "Cleaned {} legacy n1 markers ({})",
                edits_desc.len(),
                wrote_path.as_deref().unwrap_or("dry-run")
            );
        }
        return 0;
    }
    let parse_req = |flag: &str| -> Result<&str, i32> {
        match take_flag_value(opts, flag) {
            Ok(Some(v)) => Ok(v),
            Ok(None) => {
                eprintln!("Missing required patch option {flag}.");
                Err(1)
            }
            Err(e) => {
                eprintln!("{e}");
                Err(1)
            }
        }
    };
    let Ok(inst_raw) = parse_req("--instance") else {
        return 1;
    };
    let Ok(key) = parse_req("--key") else {
        return 1;
    };
    let Ok(expected_old) = parse_req("--expected-old") else {
        return 1;
    };
    let Ok(replacement) = parse_req("--replacement") else {
        return 1;
    };
    let Ok(instance_index) = inst_raw.parse::<usize>() else {
        eprintln!("Invalid --instance index: {inst_raw}");
        return 1;
    };
    let revision = match take_flag_value(opts, "--revision") {
        Ok(Some(raw)) => match raw.parse::<u64>() {
            Ok(v) => v,
            Err(_) => {
                eprintln!("Invalid --revision: {raw}");
                return 1;
            }
        },
        Ok(None) => 0,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let out_path = match take_flag_value(opts, "--out") {
        Ok(v) => v.map(PathBuf::from),
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    if in_place && out_path.is_some() {
        eprintln!("Use either --in-place or --out, not both.");
        return 1;
    }
    let text = match fs::read_to_string(&source_path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("Cannot read {}: {e}", source_path.display());
            return 4;
        }
    };
    match apply_scientific_patch(
        &text,
        revision,
        instance_index,
        key,
        expected_old,
        replacement,
    ) {
        Ok((mut report, patched)) => {
            if in_place {
                if let Err(e) = check_safe_inplace_target(&source_path, &["tex", "tikz"]) {
                    eprintln!("{e}");
                    return 4;
                }
                if let Err(e) = atomic_write_bytes(&source_path, patched.as_bytes()) {
                    eprintln!("Cannot write patched file in place: {e}");
                    return 4;
                }
                report.wrote_path = Some(source_path.display().to_string());
            } else if let Some(ref dest) = out_path {
                if let Err(e) = check_safe_output_path(&source_path, dest, &["tex", "tikz"]) {
                    eprintln!("{e}");
                    return 4;
                }
                if let Err(e) = atomic_write_bytes(dest, patched.as_bytes()) {
                    eprintln!("Cannot write patched file: {e}");
                    return 4;
                }
                report.wrote_path = Some(dest.display().to_string());
            }
            if json {
                print_json(&report);
            } else {
                println!(
                    "Patched instance #{instance_index} {key}: {} -> {} (bytes {}..{}{})",
                    report.expected_old,
                    report.replacement,
                    report.byte_start,
                    report.byte_end,
                    report
                        .wrote_path
                        .as_deref()
                        .map(|p| format!(", wrote {p}"))
                        .unwrap_or_else(|| ", dry-run".to_owned())
                );
            }
            0
        }
        Err(report) => {
            if json {
                print_json(&report);
            } else {
                eprintln!(
                    "Patch refused: {}",
                    report.error.as_deref().unwrap_or("unknown refusal")
                );
            }
            3
        }
    }
}

pub fn run_deps_cmd(args: &[String]) -> i32 {
    let json = has_flag(args, "--json");
    if args.len() < 3 {
        eprintln!("Expected: deps <source.tex> [--base-dir <dir>] [--json]");
        return 1;
    }
    let source_path = PathBuf::from(&args[2]);
    let base_dir = match take_flag_value(&args[3..], "--base-dir") {
        Ok(Some(raw)) => PathBuf::from(raw),
        Ok(None) => source_path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from(".")),
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let text = match fs::read_to_string(&source_path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("Cannot read {}: {e}", source_path.display());
            return 4;
        }
    };
    let report = inspect_tex_dependencies(&text, &base_dir);
    if json {
        print_json(&report);
    } else if let Some(ref err) = report.error {
        eprintln!("Dependency check failed: {err}");
    } else {
        println!(
            "Dependencies for {} (base={}): {} items",
            source_path.display(),
            report.base_dir,
            report.items.len()
        );
        for item in &report.items {
            println!(
                "  [{}] line {} {} ({})",
                item.status,
                item.line,
                item.path,
                item.sha256
                    .as_deref()
                    .or(item.note.as_deref())
                    .unwrap_or("")
            );
        }
    }
    if report.ok { 0 } else { 3 }
}

pub fn handle_doctor_json() -> i32 {
    let report = build_doctor_json();
    print_json(&report);
    report.exit_code
}
