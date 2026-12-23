mod commands_ext;
mod control;
mod help;

use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::ExitCode,
    time::Duration,
};
use tikzarium_core::{
    AsymptoteBuildError, AsymptoteBuildRequest, AsymptoteBuildService, AsymptoteEnvironment,
    AsymptoteTexBackend, PackageProbe, TexDistribution, TexEngineKind, TexEnvironment,
    TypstEnvironment, discover_local_cetz_package, discover_pdftocairo, inspect_xelatex,
};

fn usage() {
    eprintln!(
        "Usage: tikzarium-cli doctor [--json] | help [--all|query|exact-id] | build <source.tex|source.asy|source.typ|source.uml|source.bpmn> <output.pdf|output.svg|output.tex> [--log <logfile.log>] [--tex <xelatex|lualatex|none>] [--engine <xelatex|lualatex>] [--json] | export <input.pdf> <output.svg|output.png> [--format svg|png] [--dpi <72..600>] [--json] | scan <source.tex> [--cst] [--revision <u64>] [--json] | patch <source.tex> (--clean-legacy-n1 | --instance <idx> --key <key> --expected-old <val> --replacement <val>) [--out <dest.tex> | --in-place] [--revision <u64>] [--json] | deps <source.tex> [--base-dir <dir>] [--json] | control"
    );
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedBuildArgs {
    source: PathBuf,
    destination: PathBuf,
    log_path: Option<PathBuf>,
    asy_tex_backend: Option<AsymptoteTexBackend>,
    tex_engine: TexEngineKind,
    json: bool,
}

fn has_ext(path: &Path, exts: &[&str]) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| exts.iter().any(|e| ext.eq_ignore_ascii_case(e)))
}

fn is_asymptote_source(path: &Path) -> bool {
    has_ext(path, &["asy"])
}

fn parse_build_args(args: &[String]) -> Result<ParsedBuildArgs, String> {
    if args.len() < 4 {
        return Err(
            "Expected: build <source.tex|source.asy|source.typ|source.uml|source.bpmn> <output>"
                .to_owned(),
        );
    }
    let source = PathBuf::from(&args[2]);
    let destination = PathBuf::from(&args[3]);
    let mut log_path: Option<PathBuf> = None;
    let mut raw_tex: Option<String> = None;
    let mut raw_engine: Option<String> = None;
    let mut json = false;
    let mut i = 4usize;
    while i < args.len() {
        match args[i].as_str() {
            "--log" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing path after --log.".to_owned());
                };
                if log_path.is_some() {
                    return Err("Duplicate --log option.".to_owned());
                }
                let path = PathBuf::from(val);
                if !path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("log"))
                {
                    return Err("Persistent build log must use the .log extension.".to_owned());
                }
                log_path = Some(path);
                i += 2;
            }
            "--tex" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing backend after --tex.".to_owned());
                };
                if raw_tex.is_some() {
                    return Err("Duplicate --tex option.".to_owned());
                }
                raw_tex = Some(val.clone());
                i += 2;
            }
            "--engine" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing engine after --engine.".to_owned());
                };
                if raw_engine.is_some() {
                    return Err("Duplicate --engine option.".to_owned());
                }
                raw_engine = Some(val.clone());
                i += 2;
            }
            "--json" => {
                json = true;
                i += 1;
            }
            other => {
                return Err(format!("Unknown build option: {other}"));
            }
        }
    }

    let asy_tex_backend = if is_asymptote_source(&source) {
        if raw_engine.is_some() {
            return Err(
                "Option --engine is only supported for TeX (.tex/.tikz) inputs.".to_owned(),
            );
        }
        let spec = raw_tex.as_deref().unwrap_or("xelatex");
        Some(AsymptoteTexBackend::parse_explicit(spec).map_err(|bad| {
            format!("Unsupported Asymptote --tex backend '{bad}' (expected xelatex|lualatex|none).")
        })?)
    } else {
        if raw_tex.is_some() {
            return Err("Option --tex is only supported for Asymptote (.asy) inputs.".to_owned());
        }
        None
    };

    let tex_engine = match raw_engine.as_deref() {
        None | Some("xelatex") => TexEngineKind::XeLaTeX,
        Some("lualatex") => TexEngineKind::LuaLaTeX,
        Some(other) => {
            return Err(format!(
                "Unsupported TeX --engine '{other}' (expected xelatex|lualatex)."
            ));
        }
    };

    if has_ext(&source, &["typ", "puml", "plantuml", "uml", "bpmn"]) && raw_engine.is_some() {
        return Err("Option --engine is only supported for TeX (.tex/.tikz) inputs.".to_owned());
    }

    Ok(ParsedBuildArgs {
        source,
        destination,
        log_path,
        asy_tex_backend,
        tex_engine,
        json,
    })
}

fn write_log_file(path: &Path, content: &str) -> io::Result<()> {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(dir)?;
    fs::write(path, content)
}

#[cfg(test)]
fn safe_pdf_target(source: &Path, destination: &Path) -> bool {
    if !destination
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
    {
        return false;
    }
    match (source.canonicalize(), destination.canonicalize()) {
        (Ok(source), Ok(destination)) => source != destination,
        _ => true,
    }
}

fn write_pdf(destination: &Path, pdf: &[u8]) -> io::Result<()> {
    let directory = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(directory)?;
    let mut temporary = tempfile::NamedTempFile::new_in(directory)?;
    temporary.write_all(pdf)?;
    temporary.flush()?;
    temporary.as_file().sync_all()?;
    temporary
        .persist(destination)
        .map_err(|error| error.error)?;
    Ok(())
}

fn report_missing_engine() {
    if let Some(configured) = env::var_os("TIKZARIUM_XELATEX") {
        eprintln!(
            "XeLaTeX: INVALID TIKZARIUM_XELATEX={} (no fallback to another PATH engine)",
            Path::new(&configured).display()
        );
    } else {
        eprintln!("XeLaTeX: MISSING (install external MiKTeX on Windows or XeLaTeX on macOS)");
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("help") if args.len() == 2 || args.len() == 3 => {
            match help::render(args.get(2).map(String::as_str)) {
                Ok(message) => {
                    print!("{message}");
                    ExitCode::SUCCESS
                }
                Err(error) => {
                    eprintln!("{error}");
                    ExitCode::from(1)
                }
            }
        }
        Some("doctor") if args.len() == 3 && args[2] == "--json" => {
            ExitCode::from(commands_ext::handle_doctor_json() as u8)
        }
        Some("doctor") if args.len() == 2 => {
            let environment = TexEnvironment::discover();
            let Some(xelatex) = environment.xelatex.as_deref() else {
                report_missing_engine();
                return ExitCode::from(2);
            };
            let identity = match inspect_xelatex(xelatex) {
                Ok(identity) => identity,
                Err(error) => {
                    eprintln!(
                        "XeLaTeX version probe failed at {}: {error}",
                        xelatex.display()
                    );
                    return ExitCode::from(2);
                }
            };
            println!("XeLaTeX path: {}", xelatex.display());
            println!("XeLaTeX version: {}", identity.version);
            println!("Distribution: {:?}", identity.distribution);
            println!(
                "Package lookup: read-only (MiKTeX findtexmf without --must-exist; TeX Live kpsewhich)"
            );
            println!(
                "Offline policy: MiKTeX build passes --disable-installer; no TeX settings are changed"
            );
            println!("Installation scope: not inferred (explicit user/shared paths are supported)");
            println!("PDF rasterizer: {:?}", environment.pdf_renderer);
            if identity.distribution == TexDistribution::Unknown {
                eprintln!(
                    "Unrecognized engine; refuse builds until the XeLaTeX distribution is identifiable."
                );
                return ExitCode::from(2);
            }
            let mut missing = false;
            let mut unavailable = false;
            for package in [
                "standalone.cls",
                "tikz.sty",
                "tikzlibrarycalc.code.tex",
                "tikzlibrarypositioning.code.tex",
                "pgflibraryarrows.meta.code.tex",
                "fontspec.sty",
                "unicode-math.sty",
            ] {
                match environment.probe_package(package) {
                    PackageProbe::Present(path) => {
                        println!("{package}: present ({})", path.display());
                    }
                    PackageProbe::Missing => {
                        eprintln!("{package}: MISSING (install manually in your TeX distribution)");
                        missing = true;
                    }
                    PackageProbe::Unavailable => {
                        eprintln!("{package}: NOT_CHECKED (read-only lookup unavailable)");
                        unavailable = true;
                    }
                }
            }
            let asy_env = AsymptoteEnvironment::discover();
            match (&asy_env.executable, &asy_env.version) {
                (Some(path), Some(ver)) => {
                    println!(
                        "Asymptote (optional v1.1.0): present ({}, {ver})",
                        path.display()
                    );
                }
                (Some(path), None) => {
                    println!(
                        "Asymptote (optional v1.1.0): UNVERIFIED ({}: --version check failed)",
                        path.display()
                    );
                }
                (None, _) => {
                    if let Some(configured) = env::var_os("TIKZARIUM_ASY") {
                        println!(
                            "Asymptote (optional v1.1.0): INVALID TIKZARIUM_ASY={} (no fallback to PATH)",
                            Path::new(&configured).display()
                        );
                    } else {
                        println!("Asymptote (optional v1.1.0): not installed");
                    }
                }
            }
            match environment.probe_package("asymptote.sty") {
                PackageProbe::Present(path) => {
                    println!("asymptote.sty (optional): present ({})", path.display());
                }
                PackageProbe::Missing => {
                    println!("asymptote.sty (optional): missing");
                }
                PackageProbe::Unavailable => {
                    println!("asymptote.sty (optional): not checked");
                }
            }
            for package in [
                "circuitikz.sty",
                "tikz-timing.sty",
                "chemfig.sty",
                "mhchem.sty",
                "modiagram.sty",
                "siunitx.sty",
            ] {
                match environment.probe_package(package) {
                    PackageProbe::Present(path) => {
                        println!("{package} (optional): present ({})", path.display());
                    }
                    PackageProbe::Missing => {
                        println!("{package} (optional): missing");
                    }
                    PackageProbe::Unavailable => {
                        println!("{package} (optional): not checked");
                    }
                }
            }
            match discover_pdftocairo(environment.pdf_renderer.as_deref()) {
                Some(path) => {
                    println!(
                        "Poppler SVG vector (pdftocairo, optional): present ({})",
                        path.display()
                    );
                }
                None => {
                    if let Some(configured) = env::var_os("TIKZARIUM_PDFTOCAIRO") {
                        println!(
                            "Poppler SVG vector (pdftocairo, optional): INVALID TIKZARIUM_PDFTOCAIRO={} (no fallback)",
                            Path::new(&configured).display()
                        );
                    } else {
                        println!("Poppler SVG vector (pdftocairo, optional): not installed");
                    }
                }
            }
            let typst_env = TypstEnvironment::discover();
            match (&typst_env.executable, &typst_env.version) {
                (Some(path), Some(ver)) => {
                    println!(
                        "Typst (optional v1.1.0 ST-SCI): present ({}, {ver})",
                        path.display()
                    );
                }
                (Some(path), None) => {
                    println!(
                        "Typst (optional v1.1.0 ST-SCI): UNVERIFIED ({}: --version check failed)",
                        path.display()
                    );
                }
                (None, _) => {
                    if let Some(configured) = env::var_os("TIKZARIUM_TYPST") {
                        println!(
                            "Typst (optional v1.1.0 ST-SCI): INVALID TIKZARIUM_TYPST={} (no fallback to PATH)",
                            Path::new(&configured).display()
                        );
                    } else {
                        println!("Typst (optional v1.1.0 ST-SCI): not installed");
                    }
                }
            }
            match discover_local_cetz_package() {
                Some(cetz) => {
                    println!(
                        "Typst CeTZ (offline cache): present (v{}, {})",
                        cetz.version,
                        cetz.path.display()
                    );
                }
                None => {
                    println!("Typst CeTZ (offline cache): not cached locally");
                }
            }
            println!(
                "Fonts: NOT_CHECKED by doctor; real XeLaTeX build diagnoses missing fontspec fonts/glyphs"
            );
            if missing {
                ExitCode::from(3)
            } else if unavailable {
                ExitCode::from(2)
            } else {
                ExitCode::SUCCESS
            }
        }
        Some("build") => {
            let parsed = match parse_build_args(&args) {
                Ok(parsed) => parsed,
                Err(error) => {
                    eprintln!("{error}");
                    usage();
                    return ExitCode::from(1);
                }
            };
            let ParsedBuildArgs {
                source,
                destination,
                log_path,
                asy_tex_backend,
                tex_engine,
                json,
            } = parsed;

            if has_ext(&source, &["typ"]) {
                return match commands_ext::build_typst_file(&source, &destination) {
                    Ok(report) => {
                        if json {
                            commands_ext::print_json(&report);
                        } else {
                            println!(
                                "Built Typst PDF: {} bytes in {} ms",
                                report.bytes, report.elapsed_ms
                            );
                        }
                        ExitCode::SUCCESS
                    }
                    Err((code, msg)) => {
                        if json {
                            commands_ext::print_json(
                                &serde_json::json!({ "ok": false, "error": msg }),
                            );
                        } else {
                            eprintln!("{msg}");
                        }
                        ExitCode::from(code as u8)
                    }
                };
            }

            if has_ext(&source, &["puml", "plantuml", "uml"]) {
                return match commands_ext::build_plantuml_file(&source, &destination) {
                    Ok(report) => {
                        if json {
                            commands_ext::print_json(&report);
                        } else {
                            println!(
                                "Built PlantUML SVG: {} bytes in {} ms",
                                report.bytes, report.elapsed_ms
                            );
                        }
                        ExitCode::SUCCESS
                    }
                    Err((code, msg)) => {
                        if json {
                            commands_ext::print_json(
                                &serde_json::json!({ "ok": false, "error": msg }),
                            );
                        } else {
                            eprintln!("{msg}");
                        }
                        ExitCode::from(code as u8)
                    }
                };
            }

            if has_ext(&source, &["bpmn"]) {
                return match commands_ext::build_bpmn_file(&source, &destination) {
                    Ok(report) => {
                        if json {
                            commands_ext::print_json(&report);
                        } else {
                            println!("Built BPMN ({}): {} bytes", report.engine, report.bytes);
                        }
                        ExitCode::SUCCESS
                    }
                    Err((code, msg)) => {
                        if json {
                            commands_ext::print_json(
                                &serde_json::json!({ "ok": false, "error": msg }),
                            );
                        } else {
                            eprintln!("{msg}");
                        }
                        ExitCode::from(code as u8)
                    }
                };
            }

            if let Err(msg) = commands_ext::check_safe_output_path(&source, &destination, &["pdf"])
            {
                eprintln!("{msg}");
                return ExitCode::from(4);
            }

            if let Some(tex_backend) = asy_tex_backend {
                let asy_env = AsymptoteEnvironment::discover();
                let Some(executable) = asy_env.executable else {
                    if let Some(configured) = env::var_os("TIKZARIUM_ASY") {
                        eprintln!(
                            "Asymptote: INVALID TIKZARIUM_ASY={} (no fallback to PATH)",
                            Path::new(&configured).display()
                        );
                    } else {
                        eprintln!(
                            "Asymptote: MISSING (install external Asymptote; no silent fallback)"
                        );
                    }
                    return ExitCode::from(2);
                };
                if asy_env.version.is_none() {
                    eprintln!(
                        "Asymptote: UNVERIFIED ({}: --version check failed)",
                        executable.display()
                    );
                    return ExitCode::from(2);
                }
                let req = AsymptoteBuildRequest {
                    source: source.clone(),
                    executable,
                    tex_backend,
                    project_root: None,
                    extra_search_dir: None,
                    timeout: Duration::from_secs(30),
                    rasterize_first_page: false,
                    pdf_renderer: None,
                };
                return match AsymptoteBuildService::new().run(&req) {
                    Ok(artifact) => {
                        let log_written = if let Some(ref log) = log_path {
                            match write_log_file(log, &artifact.log) {
                                Ok(()) => true,
                                Err(error) => {
                                    eprintln!(
                                        "Cannot write Asymptote log {}: {error}",
                                        log.display()
                                    );
                                    false
                                }
                            }
                        } else {
                            false
                        };
                        match write_pdf(&destination, &artifact.pdf) {
                            Ok(()) => {
                                if json {
                                    commands_ext::print_json(&commands_ext::BuildJsonReport {
                                        ok: true,
                                        engine: format!("asymptote-{}", tex_backend.as_str()),
                                        source: source.display().to_string(),
                                        output: destination.display().to_string(),
                                        bytes: artifact.pdf.len(),
                                        output_sha256: commands_ext::sha256_bytes_hex(
                                            &artifact.pdf,
                                        ),
                                        dependencies_count: 0,
                                        elapsed_ms: artifact.elapsed.as_millis(),
                                        warnings: Vec::new(),
                                    });
                                } else {
                                    let dims = match artifact.page_size_pt {
                                        Some((w, h)) => format!("{w:.2}x{h:.2} pt"),
                                        None => "unknown size".to_owned(),
                                    };
                                    println!(
                                        "Built Asymptote PDF: {} bytes ({dims}) in {:?} (-tex {})",
                                        artifact.pdf.len(),
                                        artifact.elapsed,
                                        tex_backend.as_str()
                                    );
                                    if log_written && let Some(log) = log_path {
                                        println!("Persistent Asymptote log: {}", log.display());
                                    }
                                }
                                ExitCode::SUCCESS
                            }
                            Err(error) => {
                                eprintln!("Cannot atomically publish PDF: {error}");
                                ExitCode::from(4)
                            }
                        }
                    }
                    Err(error) => {
                        if let Some(ref log) = log_path
                            && let AsymptoteBuildError::CompileFailure { log_excerpt, .. } = &error
                            && let Err(write_err) = write_log_file(log, log_excerpt)
                        {
                            eprintln!("Cannot write Asymptote log {}: {write_err}", log.display());
                        }
                        if json {
                            commands_ext::print_json(
                                &serde_json::json!({ "ok": false, "error": error.to_string() }),
                            );
                        } else {
                            eprintln!("Asymptote build failed: {error}");
                        }
                        ExitCode::from(3)
                    }
                };
            }

            match commands_ext::build_tex_with_engine(
                &source,
                &destination,
                tex_engine,
                log_path.as_deref(),
            ) {
                Ok(report) => {
                    if json {
                        commands_ext::print_json(&report);
                    } else {
                        println!(
                            "Built {} bytes in {} ms; {} dependencies ({})",
                            report.bytes,
                            report.elapsed_ms,
                            report.dependencies_count,
                            report.engine
                        );
                        for w in &report.warnings {
                            eprintln!("Figure font {w}");
                        }
                        if let Some(log) = log_path {
                            println!("Persistent TeX log: {}", log.display());
                        }
                    }
                    ExitCode::SUCCESS
                }
                Err((code, msg)) => {
                    if json {
                        commands_ext::print_json(&serde_json::json!({ "ok": false, "error": msg }));
                    } else {
                        eprintln!("{msg}");
                    }
                    ExitCode::from(code as u8)
                }
            }
        }
        Some("export") => ExitCode::from(commands_ext::run_export_cmd(&args) as u8),
        Some("scan") => ExitCode::from(commands_ext::run_scan_cmd(&args) as u8),
        Some("patch") => ExitCode::from(commands_ext::run_patch_cmd(&args) as u8),
        Some("deps") => ExitCode::from(commands_ext::run_deps_cmd(&args) as u8),
        Some("control") if args.len() == 2 => ExitCode::from(control::run_control_loop() as u8),
        _ => {
            usage();
            ExitCode::from(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_overwrite_input_or_non_pdf_with_compiled_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("example.tex");
        fs::write(&source, "source").unwrap();
        assert!(!safe_pdf_target(&source, &source));
        assert!(!safe_pdf_target(&source, &dir.path().join("included.tex")));
        assert!(safe_pdf_target(&source, &dir.path().join("result.pdf")));
    }

    #[test]
    fn atomic_pdf_write_does_not_mutate_source() {
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("original.tex");
        fs::write(&original, b"% original\r\n").unwrap();
        let output = dir.path().join("result.pdf");
        write_pdf(&output, b"%PDF-1.4\n").unwrap();
        assert_eq!(fs::read(&original).unwrap(), b"% original\r\n");
        assert_eq!(fs::read(&output).unwrap(), b"%PDF-1.4\n");
    }

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|v| (*v).to_owned()).collect()
    }

    #[test]
    fn parse_build_args_supports_tex_lualatex_and_secondary_engines() {
        let tex = parse_build_args(&s(&["tikzarium-cli", "build", "a.tex", "b.pdf"])).unwrap();
        assert_eq!(tex.tex_engine, TexEngineKind::XeLaTeX);
        assert_eq!(tex.asy_tex_backend, None);
        assert!(!tex.json);

        let lua = parse_build_args(&s(&[
            "tikzarium-cli",
            "build",
            "a.tex",
            "b.pdf",
            "--engine",
            "lualatex",
            "--json",
        ]))
        .unwrap();
        assert_eq!(lua.tex_engine, TexEngineKind::LuaLaTeX);
        assert!(lua.json);

        let asy_default =
            parse_build_args(&s(&["tikzarium-cli", "build", "a.asy", "b.pdf"])).unwrap();
        assert_eq!(
            asy_default.asy_tex_backend,
            Some(AsymptoteTexBackend::XeLaTeX)
        );

        let asy_none = parse_build_args(&s(&[
            "tikzarium-cli",
            "build",
            "a.ASY",
            "b.pdf",
            "--tex",
            "none",
            "--log",
            "out.log",
        ]))
        .unwrap();
        assert_eq!(asy_none.asy_tex_backend, Some(AsymptoteTexBackend::None));
        assert_eq!(asy_none.log_path, Some(PathBuf::from("out.log")));

        assert!(
            parse_build_args(&s(&[
                "tikzarium-cli",
                "build",
                "a.tex",
                "b.pdf",
                "--engine",
                "pdflatex"
            ]))
            .is_err()
        );
        assert!(
            parse_build_args(&s(&[
                "tikzarium-cli",
                "build",
                "a.asy",
                "b.pdf",
                "--engine",
                "lualatex"
            ]))
            .is_err()
        );
        assert!(
            parse_build_args(&s(&[
                "tikzarium-cli",
                "build",
                "a.typ",
                "b.pdf",
                "--engine",
                "lualatex"
            ]))
            .is_err()
        );
        assert!(
            parse_build_args(&s(&[
                "tikzarium-cli",
                "build",
                "a.asy",
                "b.pdf",
                "--tex",
                "pdflatex"
            ]))
            .is_err()
        );
        assert!(
            parse_build_args(&s(&[
                "tikzarium-cli",
                "build",
                "a.tex",
                "b.pdf",
                "--tex",
                "none"
            ]))
            .is_err()
        );
        assert!(
            parse_build_args(&s(&[
                "tikzarium-cli",
                "build",
                "a.asy",
                "b.pdf",
                "--log",
                "out.txt"
            ]))
            .is_err()
        );
        assert!(
            parse_build_args(&s(&["tikzarium-cli", "build", "a.asy", "b.pdf", "--wat"])).is_err()
        );
    }

    #[test]
    fn scan_and_patch_preserve_crlf_and_unrelated_bytes() {
        let src = "\\documentclass{standalone}\r\n\\usepackage{pgfplots}\r\n\\begin{document}\r\n\\begin{tikzpicture}\r\n\\begin{axis}[xmin=0,xmax=10]\r\n\\addplot[samples=21]{x};\r\n\\end{axis}\r\n\\end{tikzpicture}\r\n\\end{document}\r\n";
        let scanned = commands_ext::scan_tex_source(src, 3);
        assert!(scanned.ok);
        let addplot = scanned
            .instances
            .iter()
            .find(|i| i.kind == "addplot")
            .expect("expected addplot instance");
        let (report, patched) =
            commands_ext::apply_scientific_patch(src, 3, addplot.index, "samples", "21", "45")
                .expect("expected patch ok");
        assert!(report.ok);
        assert!(patched.contains("\\addplot[samples=45]{x};"));
        assert!(patched.contains("\r\n"));
        assert_eq!(patched.matches("\r\n").count(), src.matches("\r\n").count());
    }

    #[test]
    fn deps_reject_traversal_and_absolute_paths() {
        let dir = tempfile::tempdir().unwrap();
        let src = "\\input{../secret.tex}\n\\begin{tikzpicture}\n\\draw plot file {/etc/passwd};\n\\end{tikzpicture}\n";
        let report = commands_ext::inspect_tex_dependencies(src, dir.path());
        assert!(!report.ok);
        assert_eq!(
            report
                .items
                .iter()
                .filter(|i| i.status == "rejected")
                .count(),
            2
        );
    }

    #[test]
    fn export_rejects_bad_header_and_dpi() {
        let dir = tempfile::tempdir().unwrap();
        let bad_pdf = dir.path().join("bad.pdf");
        fs::write(&bad_pdf, b"<html>nope</html>").unwrap();
        let out_svg = dir.path().join("out.svg");
        let err =
            commands_ext::export_pdf_graphic(&bad_pdf, &out_svg, Some("svg"), None).unwrap_err();
        assert!(err.1.contains("%PDF-"));

        let out_png = dir.path().join("out.png");
        let dpi_err = commands_ext::export_pdf_graphic(&bad_pdf, &out_png, Some("png"), Some(900))
            .unwrap_err();
        assert!(dpi_err.1.contains("72..=600"));
    }

    #[test]
    fn control_jsonl_roundtrip_covers_api_scan_patch_and_bpmn() {
        let desc = control::dispatch_control_line(r#"{"id":1,"op":"api.describe","params":{}}"#);
        assert_eq!(desc["ok"], true);
        assert_eq!(desc["id"], 1);
        assert!(desc["result"]["operations"].as_array().unwrap().len() >= 11);
        // Oversized line (> 1 MiB) containing a smuggled command after `\n` must drain cleanly
        // and execute the next real line only once.
        let mut input = vec![b'{'; 1024 * 1024 + 16];
        input.extend_from_slice(br#"{"op":"unknown"}"#);
        input.push(b'\n');
        input.extend_from_slice(br#"{"id":2,"op":"api.describe","params":{}}"#);
        input.push(b'\n');
        let mut out = Vec::new();
        assert_eq!(control::run_control_loop_io(input.as_slice(), &mut out), 0);
        let lines: Vec<serde_json::Value> = String::from_utf8(out)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["ok"], false);
        assert!(lines[0]["error"].as_str().unwrap().contains("1 MiB"));
        assert_eq!(lines[1]["ok"], true);
        assert_eq!(lines[1]["id"], 2);

        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D1">
  <bpmn:process id="P1">
    <bpmn:startEvent id="S1" name="Start"/>
    <bpmn:userTask id="T1" name="Work"/>
    <bpmn:endEvent id="E1" name="End"/>
    <bpmn:sequenceFlow id="F1" sourceRef="S1" targetRef="T1"/>
    <bpmn:sequenceFlow id="F2" sourceRef="T1" targetRef="E1"/>
  </bpmn:process>
</bpmn:definitions>"#;
        let line = serde_json::json!({
            "id": "b1",
            "op": "bpmn.validate",
            "params": { "xml": xml }
        })
        .to_string();
        let val = control::dispatch_control_line(&line);
        assert_eq!(val["ok"], true);
        assert_eq!(val["result"]["ok"], true);
        assert_eq!(val["result"]["node_count"], 3);

        let svg_line = serde_json::json!({
            "id": "b2",
            "op": "bpmn.export_svg",
            "params": { "xml": xml }
        })
        .to_string();
        let svg_resp = control::dispatch_control_line(&svg_line);
        assert_eq!(svg_resp["ok"], true);
        assert!(svg_resp["result"]["svg"].as_str().unwrap().contains("<svg"));

        let tikz_line = serde_json::json!({
            "id": "b3",
            "op": "bpmn.export_tikz",
            "params": { "xml": xml }
        })
        .to_string();
        let tikz_resp = control::dispatch_control_line(&tikz_line);
        assert_eq!(tikz_resp["ok"], true);
        assert!(
            tikz_resp["result"]["tex"]
                .as_str()
                .unwrap()
                .contains("\\begin{tikzpicture}")
        );

        let bad = control::dispatch_control_line(r#"{"op":"does.not.exist","params":{}}"#);
        assert_eq!(bad["ok"], false);
    }
}
