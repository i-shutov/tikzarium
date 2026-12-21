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
    AsymptoteTexBackend, BuildOptions, BuildRequest, BuildService, PackageProbe, TexDistribution,
    TexEnvironment, TypstEnvironment, audit_font_log, discover_local_cetz_package,
    discover_pdftocairo, inspect_xelatex,
};

fn usage() {
    eprintln!(
        "Usage: tikzarium-cli doctor | help [--all|query|exact-id] | build <source.tex|source.asy> <output.pdf> [--log <logfile.log>] [--tex <xelatex|lualatex|none>]"
    );
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedBuildArgs {
    source: PathBuf,
    destination: PathBuf,
    log_path: Option<PathBuf>,
    asy_tex_backend: Option<AsymptoteTexBackend>,
}

fn is_asymptote_source(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("asy"))
}

fn parse_build_args(args: &[String]) -> Result<ParsedBuildArgs, String> {
    if args.len() < 4 {
        return Err("Expected: build <source.tex|source.asy> <output.pdf>".to_owned());
    }
    let source = PathBuf::from(&args[2]);
    let destination = PathBuf::from(&args[3]);
    let mut log_path: Option<PathBuf> = None;
    let mut raw_tex: Option<String> = None;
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
            other => {
                return Err(format!("Unknown build option: {other}"));
            }
        }
    }

    let asy_tex_backend = if is_asymptote_source(&source) {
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

    Ok(ParsedBuildArgs {
        source,
        destination,
        log_path,
        asy_tex_backend,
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
            } = parsed;
            if !safe_pdf_target(&source, &destination) {
                eprintln!("Refusing output path: expected a .pdf that is not the input source.");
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
                    source,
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
                        eprintln!("Asymptote build failed: {error}");
                        ExitCode::from(3)
                    }
                };
            }

            let env = TexEnvironment::discover();
            let Some(xelatex) = env.xelatex else {
                report_missing_engine();
                return ExitCode::from(2);
            };
            let req = BuildRequest {
                source,
                xelatex,
                pdf_renderer: env.pdf_renderer,
                options: BuildOptions {
                    rasterize_first_page: false,
                    log_path: log_path.clone(),
                    ..BuildOptions::default()
                },
            };
            match BuildService::new().run(&req) {
                Ok(artifact) => match write_pdf(&destination, &artifact.pdf) {
                    Ok(()) => {
                        println!(
                            "Built {} bytes in {:?}; {} dependencies",
                            artifact.pdf.len(),
                            artifact.elapsed,
                            artifact.dependencies.len()
                        );
                        for issue in audit_font_log(&artifact.log).issues {
                            eprintln!("Figure font {:?}: {}", issue.kind, issue.message);
                        }
                        if let Some(log) = log_path {
                            println!("Persistent TeX log: {}", log.display());
                        }
                        ExitCode::SUCCESS
                    }
                    Err(error) => {
                        eprintln!("Cannot atomically publish PDF: {error}");
                        ExitCode::from(4)
                    }
                },
                Err(error) => {
                    eprintln!("Build failed: {error}");
                    ExitCode::from(3)
                }
            }
        }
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
    fn parse_build_args_supports_tex_and_asymptote_with_strict_validation() {
        let tex = parse_build_args(&s(&["tikzarium-cli", "build", "a.tex", "b.pdf"])).unwrap();
        assert_eq!(tex.asy_tex_backend, None);
        assert_eq!(tex.log_path, None);

        let tex_log = parse_build_args(&s(&[
            "tikzarium-cli",
            "build",
            "a.tex",
            "b.pdf",
            "--log",
            "c.log",
        ]))
        .unwrap();
        assert_eq!(tex_log.log_path, Some(PathBuf::from("c.log")));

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
}
