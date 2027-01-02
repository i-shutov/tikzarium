//! Модульные тесты IPC-слоя `commands/`.

use super::*;
use super::state::{TEX_BUILD_CANCELLED_RU, rasterize_pdf_page_at_dpi_until_cancelled};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tikzarium_core::{
    AsymptoteBuildError, AsymptoteBuildRequest, AsymptoteBuildService, AsymptoteDiagnostic,
    AsymptoteTexBackend, BuildDiagnostic, BuildError, BuildOptions, BuildRequest, BuildService,
    Severity, TexDistribution, TexEngineKind, TexEnvironment, TypstBuildError, TypstBuildRequest,
    TypstBuildService, discover_pdftocairo,
};

#[test]
fn cancelled_pdf_raster_does_not_require_a_renderer() {
    let result =
        rasterize_pdf_page_at_dpi_until_cancelled(None, Path::new("figure.pdf"), 1, 144, || true);
    assert_eq!(result.unwrap_err(), TEX_BUILD_CANCELLED_RU);
}

#[cfg(target_os = "linux")]
#[test]
fn cancelling_pdf_raster_reaps_its_running_child() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let fixture = dir.path().join("mock-pdftoppm");
    let pdf = dir.path().join("figure.pdf");
    let marker = pdf.with_extension("pdf.pid");
    fs::write(&fixture, b"#!/bin/sh\nprintf '%s\\n' \"$$\" > \"$9.pid\"\nexec sleep 30\n").unwrap();
    fs::set_permissions(&fixture, fs::Permissions::from_mode(0o700)).unwrap();

    let cancel = BuildService::new();
    let result = rasterize_pdf_page_at_dpi_until_cancelled(Some(&fixture), &pdf, 1, 144, || {
        if fs::metadata(&marker).is_ok_and(|m| m.len() > 0) {
            cancel.cancel();
        }
        cancel.is_cancelled()
    });
    let pid: u32 = fs::read_to_string(marker).unwrap().trim().parse().unwrap();
    assert_eq!(result.unwrap_err(), TEX_BUILD_CANCELLED_RU);
    assert!(!Path::new("/proc").join(pid.to_string()).exists());
}

#[test]
fn export_pdf_bytes_writes_valid_pdf_atomically() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("nested").join("figure.pdf");
    let sha = "a".repeat(64);
    let payload = b"%PDF-1.7\n% minimal body\n";
    let encoded = BASE64.encode(payload);

    let result = export_pdf_bytes(&encoded, &target, &sha, &sha).unwrap();
    assert!(result.ok);
    assert_eq!(result.bytes, payload.len());
    assert_eq!(result.pdf_sha256, sha256_bytes_hex(payload));
    assert_eq!(fs::read(&target).unwrap(), payload);
}

#[test]
fn export_pdf_bytes_rejects_stale_or_invalid_source_sha() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("stale.pdf");
    let expected = "a".repeat(64);
    let built = "b".repeat(64);
    let encoded = BASE64.encode(b"%PDF-1.4\n");

    let stale_err = export_pdf_bytes(&encoded, &target, &expected, &built).unwrap_err();
    assert_eq!(
        stale_err,
        "Экспорт отклонён: PDF устарел относительно текущей ревизии исходника."
    );
    assert!(!target.exists());

    let bad_hex_err = export_pdf_bytes(&encoded, &target, "ABC", &built).unwrap_err();
    assert!(bad_hex_err.contains("некорректный формат SHA-256"));
}

#[test]
fn export_pdf_bytes_rejects_non_pdf_payload_and_unsafe_targets() {
    let dir = tempfile::tempdir().unwrap();
    let sha = "c".repeat(64);

    let non_pdf = BASE64.encode(b"<html>not a pdf</html>");
    let target = dir.path().join("bad.pdf");
    let err = export_pdf_bytes(&non_pdf, &target, &sha, &sha).unwrap_err();
    assert!(err.contains("%PDF-"));
    assert!(!target.exists());

    let valid_pdf = BASE64.encode(b"%PDF-1.5\n");
    let dir_err = export_pdf_bytes(&valid_pdf, dir.path(), &sha, &sha).unwrap_err();
    assert!(dir_err.contains("не является обычным файлом"));

    let ro_path = dir.path().join("readonly.pdf");
    fs::write(&ro_path, b"%PDF-1.4\nold").unwrap();
    let mut perms = fs::metadata(&ro_path).unwrap().permissions();
    perms.set_readonly(true);
    fs::set_permissions(&ro_path, perms).unwrap();
    let ro_err = export_pdf_bytes(&valid_pdf, &ro_path, &sha, &sha).unwrap_err();
    assert!(ro_err.contains("только для чтения"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&ro_path, fs::Permissions::from_mode(0o644));
    }
    #[cfg(not(unix))]
    {
        let mut restore = fs::metadata(&ro_path).unwrap().permissions();
        restore.set_readonly(false);
        let _ = fs::set_permissions(&ro_path, restore);
    }
}

#[test]
fn parse_tex_engine_kind_rejects_unknown_and_accepts_explicit_profiles() {
    assert_eq!(parse_tex_engine_kind(None), Ok(TexEngineKind::XeLaTeX));
    assert_eq!(
        parse_tex_engine_kind(Some("xelatex")),
        Ok(TexEngineKind::XeLaTeX)
    );
    assert_eq!(
        parse_tex_engine_kind(Some("lualatex")),
        Ok(TexEngineKind::LuaLaTeX)
    );
    assert_eq!(
        parse_tex_engine_kind(Some("pdflatex")),
        Err("pdflatex".to_owned())
    );
}

#[test]
fn utc_iso8601_formatter_produces_valid_zulu_timestamps() {
    assert_eq!(format_utc_iso8601_from_secs(0), "1970-01-01T00:00:00Z");
    assert_eq!(
        format_utc_iso8601_from_secs(1_733_817_645),
        "2024-12-10T08:00:45Z"
    );
}

#[test]
fn devtools_flag_resolves_from_cli_or_env() {
    assert!(!resolve_devtools_enabled_from(["tikzarium.exe"], None));
    assert!(resolve_devtools_enabled_from(
        ["tikzarium.exe", "--devtools"],
        None
    ));
    assert!(resolve_devtools_enabled_from(["tikzarium.exe"], Some("1")));
    assert!(resolve_devtools_enabled_from(
        ["tikzarium.exe"],
        Some("true")
    ));
    assert!(!resolve_devtools_enabled_from(["tikzarium.exe"], Some("0")));
}

#[test]
fn lualatex_fmt_probe_args_select_engine_without_must_exist() {
    let miktex_args = lualatex_fmt_probe_arg_sets(TexDistribution::MiKTeX, "findtexmf.exe");
    assert!(miktex_args.contains(&vec![
        "--file-type=fmt",
        "--engine=luahbtex",
        "lualatex.fmt"
    ]));
    assert!(miktex_args.iter().all(|set| !set.contains(&"--must-exist")));

    let texlive_args = lualatex_fmt_probe_arg_sets(TexDistribution::TeXLive, "kpsewhich");
    assert!(texlive_args.contains(&vec!["-format=fmt", "-engine=luahbtex", "lualatex.fmt"]));
    assert!(
        texlive_args
            .iter()
            .all(|set| !set.contains(&"--must-exist"))
    );
}

#[test]
fn map_diagnostics_deduplicates_trailing_fatal_summary_when_specific_error_exists() {
    let paired = vec![
        BuildDiagnostic {
            source: Some(PathBuf::from("surface-gaussian.tex")),
            line: Some(7),
            severity: Severity::Error,
            message: "Undefined control sequence.".to_owned(),
        },
        BuildDiagnostic {
            source: None,
            line: None,
            severity: Severity::Error,
            message: " ==> Fatal error occurred, no output PDF file produced!".to_owned(),
        },
    ];
    let mapped = map_diagnostics_with_offset(&paired, 0, None, None);
    assert_eq!(mapped.len(), 1);
    assert_eq!(mapped[0].line, Some(7));
    assert_eq!(mapped[0].message, "Undefined control sequence.");

    let solo_fatal = vec![BuildDiagnostic {
        source: None,
        line: None,
        severity: Severity::Error,
        message: " ==> Fatal error occurred, no output PDF file produced!".to_owned(),
    }];
    let mapped_solo = map_diagnostics_with_offset(&solo_fatal, 0, None, None);
    assert_eq!(mapped_solo.len(), 1);

    // LuaLaTeX 79-column wrapped summary ("...file produc") must also be deduplicated.
    let wrapped_lua = vec![
        BuildDiagnostic {
            source: Some(PathBuf::from("surface-error-test.tex")),
            line: Some(7),
            severity: Severity::Error,
            message: "Undefined control sequence.".to_owned(),
        },
        BuildDiagnostic {
            source: Some(PathBuf::from("surface-error-test.tex")),
            line: Some(7),
            severity: Severity::Error,
            message: "==> Fatal error occurred, no output PDF file produc".to_owned(),
        },
    ];
    let mapped_lua = map_diagnostics_with_offset(&wrapped_lua, 0, None, None);
    assert_eq!(mapped_lua.len(), 1);
    assert_eq!(mapped_lua[0].message, "Undefined control sequence.");
}

#[test]
fn copy_safe_relative_resources_copies_valid_and_rejects_traversal() {
    let src_root = tempfile::tempdir().unwrap();
    let dst_root = tempfile::tempdir().unwrap();
    let data_dir = src_root.path().join("data");
    fs::create_dir_all(&data_dir).unwrap();
    let dat_file = data_dir.join("rabi_time.dat");
    fs::write(&dat_file, b"t p\n0 1\n1 0.5\n").unwrap();

    let copied = copy_safe_relative_resources(
        src_root.path(),
        dst_root.path(),
        &[
            "data/rabi_time.dat".to_owned(),
            "../secret.txt".to_owned(),
            "/etc/passwd".to_owned(),
            "-flag.dat".to_owned(),
            "data/missing.dat".to_owned(),
        ],
    );
    assert_eq!(copied, vec!["data/rabi_time.dat".to_owned()]);
    assert_eq!(
        fs::read(dst_root.path().join("data").join("rabi_time.dat")).unwrap(),
        b"t p\n0 1\n1 0.5\n"
    );

    // Must not overwrite existing destination file.
    fs::write(
        dst_root.path().join("data").join("rabi_time.dat"),
        b"custom",
    )
    .unwrap();
    let second = copy_safe_relative_resources(
        src_root.path(),
        dst_root.path(),
        &["data/rabi_time.dat".to_owned()],
    );
    assert!(second.is_empty());
    assert_eq!(
        fs::read(dst_root.path().join("data").join("rabi_time.dat")).unwrap(),
        b"custom"
    );

    // Duplicates must be deduplicated and oversized files must be skipped.
    let big_file = data_dir.join("big.dat");
    fs::File::create(&big_file)
        .unwrap()
        .set_len(MAX_COPIED_RESOURCE_BYTES + 1)
        .unwrap();
    let dup_src = data_dir.join("small.dat");
    fs::write(&dup_src, b"ok").unwrap();
    let dedup = copy_safe_relative_resources(
        src_root.path(),
        dst_root.path(),
        &[
            "data/small.dat".to_owned(),
            "data/small.dat".to_owned(),
            "data/big.dat".to_owned(),
        ],
    );
    assert_eq!(dedup, vec!["data/small.dat".to_owned()]);
    assert!(!dst_root.path().join("data").join("big.dat").exists());

    // Symlinked destination parent directory must never escape dst_root.
    #[cfg(unix)]
    {
        let escape_dir = tempfile::tempdir().unwrap();
        let sym_dst = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(escape_dir.path(), sym_dst.path().join("data")).unwrap();
        let sym_copied = copy_safe_relative_resources(
            src_root.path(),
            sym_dst.path(),
            &["data/rabi_time.dat".to_owned()],
        );
        assert!(sym_copied.is_empty());
        assert!(!escape_dir.path().join("rabi_time.dat").exists());
    }
}

#[test]
fn prepare_compile_source_wraps_bare_tikz_and_shifts_diagnostic_lines() {
    let full = "\\documentclass[tikz]{standalone}\n\\begin{document}\n\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n\\end{document}\n";
    let prep_full = prepare_compile_source(full);
    assert!(!prep_full.wrapped);
    assert_eq!(prep_full.line_offset, 0);
    assert_eq!(prep_full.injected_begin_line, None);
    assert_eq!(prep_full.source, full);

    let bare = "\\begin{tikzpicture}[>=Stealth]\n\\node at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};\n\\draw[->] (0,0)--(2,0);\n\\end{tikzpicture}\\par\\medskip\n";
    let prep_bare = prepare_compile_source(bare);
    assert!(prep_bare.wrapped);
    assert!(prep_bare.line_offset > 0);
    assert!(
        prep_bare
            .source
            .contains("\\documentclass[tikz,border=6pt]{standalone}")
    );
    assert!(prep_bare.source.contains("\\usepackage{fontspec}"));
    assert!(prep_bare.source.contains("\\usetikzlibrary{arrows.meta}"));
    assert!(
        prep_bare
            .source
            .contains("\\begin{document}\n\\begin{tikzpicture}[>=Stealth]")
    );
    assert!(prep_bare.source.ends_with("\\end{document}\n"));

    let wrapper_path = Path::new("/tmp/xyz/figure.tex");
    assert_eq!(
        prep_bare.injected_begin_line,
        Some(prep_bare.line_offset + 1)
    );
    let shifted_diag = vec![
        BuildDiagnostic {
            source: Some(wrapper_path.to_path_buf()),
            line: Some(prep_bare.injected_begin_line.unwrap() + 2),
            severity: Severity::Error,
            message: "Sample error".to_owned(),
        },
        BuildDiagnostic {
            source: Some(wrapper_path.to_path_buf()),
            line: Some(1),
            severity: Severity::Error,
            message: "Preamble error".to_owned(),
        },
        BuildDiagnostic {
            source: Some(PathBuf::from("/project/sub/figure.tex")),
            line: Some(prep_bare.line_offset + 5),
            severity: Severity::Error,
            message: "Included file error".to_owned(),
        },
        BuildDiagnostic {
            source: None,
            line: Some(prep_bare.line_offset + 3),
            severity: Severity::Error,
            message: "Unattributed error".to_owned(),
        },
    ];
    let mapped = map_diagnostics_with_offset(
        &shifted_diag,
        prep_bare.line_offset,
        prep_bare.injected_begin_line,
        Some(wrapper_path),
    );
    assert_eq!(mapped[0].line, Some(2));
    assert_eq!(mapped[1].line, None);
    assert!(mapped[1].message.starts_with("[временная обвязка]"));
    assert_eq!(mapped[2].line, Some(prep_bare.line_offset + 5));
    assert_eq!(mapped[3].line, Some(prep_bare.line_offset + 3));

    // Relative `./figure.tex` emitted by TeX must resolve against wrapper.parent(), not process cwd.
    let rel_diag = vec![BuildDiagnostic {
        source: Some(PathBuf::from("./figure.tex")),
        line: Some(prep_bare.injected_begin_line.unwrap() + 3),
        severity: Severity::Error,
        message: "Relative wrapper error".to_owned(),
    }];
    let mapped_rel = map_diagnostics_with_offset(
        &rel_diag,
        prep_bare.line_offset,
        prep_bare.injected_begin_line,
        Some(wrapper_path),
    );
    assert_eq!(mapped_rel[0].line, Some(3));
}

#[test]
fn prepare_compile_source_handles_comments_docclass_without_begin_and_packages() {
    // Commented directives must not suppress wrapping or closing \end{document}.
    let commented = "% \\documentclass{article}\n% \\begin{document}\n% Русский комментарий\n\\begin{tikzpicture}\n\\node[fit=(a),diamond] {};\n\\end{tikzpicture}\n% \\end{document}\n";
    let prep_commented = prepare_compile_source(commented);
    assert!(prep_commented.wrapped);
    assert!(prep_commented.line_offset > 0);
    assert!(!prep_commented.source.contains("\\usepackage{fontspec}"));
    assert!(
        prep_commented
            .source
            .contains("\\usetikzlibrary{fit,shapes.geometric}")
    );
    assert!(prep_commented.source.ends_with("\\end{document}\n"));

    // \documentclass without \begin{document} must place \begin{document} AFTER preamble,
    // including multi-line options, escaped braces, and \newlength, but NOT \input{body.tex}.
    let docclass_only = "\\documentclass[\n  tikz,\n]{standalone}\n\\usepackage[dvipsnames]{xcolor}\n\\newcommand{\\lb}{\\{}\n\\newlength{\\foo}\n\\input{body.tex}\n\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n";
    let prep_doc = prepare_compile_source(docclass_only);
    assert!(prep_doc.wrapped);
    assert_eq!(prep_doc.line_offset, 0);
    assert_eq!(prep_doc.injected_begin_line, Some(7));
    let input_pos = prep_doc.source.find("\\input{body.tex}").unwrap();
    let begin_pos = prep_doc.source.find("\\begin{document}").unwrap();
    assert!(
        begin_pos < input_pos,
        "body \\input must sit after \\begin{{document}}"
    );
    assert!(prep_doc.source.ends_with("\\end{document}\n"));

    let wrapper_path = Path::new("/tmp/doc/figure.tex");
    let diags = vec![BuildDiagnostic {
        source: Some(wrapper_path.to_path_buf()),
        line: Some(9),
        severity: Severity::Error,
        message: "Body error".to_owned(),
    }];
    let mapped = map_diagnostics_with_offset(
        &diags,
        prep_doc.line_offset,
        prep_doc.injected_begin_line,
        Some(wrapper_path),
    );
    assert_eq!(mapped[0].line, Some(8));

    // Optioned \usepackage in bare snippet must sit BEFORE \begin{document} and not be duplicated.
    let bare_opt =
        "\\usepackage[dvipsnames]{xcolor}\n\\begin{groupplot}\n\\addplot{x};\n\\end{groupplot}\n";
    let prep_opt = prepare_compile_source(bare_opt);
    assert_eq!(prep_opt.source.matches("{xcolor}").count(), 1);
    let xcolor_pos = prep_opt
        .source
        .find("\\usepackage[dvipsnames]{xcolor}")
        .unwrap();
    let opt_begin_pos = prep_opt.source.find("\\begin{document}").unwrap();
    assert!(
        xcolor_pos < opt_begin_pos,
        "bare \\usepackage must be placed before \\begin{{document}}"
    );
    assert!(prep_opt.source.contains("\\usepackage{pgfplots}"));
    assert!(prep_opt.source.contains("\\usepgfplotslibrary{groupplots}"));
    let opt_diags = vec![BuildDiagnostic {
        source: Some(wrapper_path.to_path_buf()),
        line: Some(prep_opt.injected_begin_line.unwrap() + 2),
        severity: Severity::Error,
        message: "Addplot error".to_owned(),
    }];
    let mapped_opt = map_diagnostics_with_offset(
        &opt_diags,
        prep_opt.line_offset,
        prep_opt.injected_begin_line,
        Some(wrapper_path),
    );
    assert_eq!(mapped_opt[0].line, Some(3));
}

#[test]
fn prepare_compile_source_does_not_duplicate_existing_document_env() {
    let doc_only = "\\begin{document}\n\\begin{tikzpicture}[>=Stealth]\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n\\end{document}\n";
    let prep = prepare_compile_source(doc_only);
    assert!(prep.wrapped);
    assert_eq!(prep.source.matches("\\begin{document}").count(), 1);
    assert_eq!(prep.source.matches("\\end{document}").count(), 1);
}

#[test]
fn real_xelatex_compiles_bare_tikz_and_maps_undefined_color_line_offset() {
    let env = TexEnvironment::discover();
    let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
        return;
    };

    let bare_ok = [
        "\\definecolor{OlyaNavy}{HTML}{1B365D}",
        "\\definecolor{OlyaTeal}{HTML}{0E7490}",
        "\\definecolor{OlyaGold}{HTML}{B45309}",
        "\\begin{tikzpicture}[>=Stealth]",
        "\\node[draw=OlyaNavy,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (w) at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};",
        "\\node[draw=OlyaTeal,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (s) at (4.2,0) {хранение\\\\$S(T)\\propto e^{-\\gamma_sT}$};",
        "\\node[draw=OlyaGold,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (r) at (8.4,0) {считывание\\\\$|\\Omega_c|\\uparrow$};",
        "\\draw[->,thick] (w)--(s); \\draw[->,thick] (s)--(r);",
        "\\end{tikzpicture}\\par\\medskip",
    ]
    .join("\n");

    let prep_ok = prepare_compile_source(&bare_ok);
    assert!(prep_ok.wrapped);
    let dir_ok = tempfile::tempdir().unwrap();
    let tex_ok = dir_ok.path().join("figure.tex");
    fs::write(&tex_ok, prep_ok.source.as_bytes()).unwrap();
    let svc = BuildService::new();
    let artifact = svc
        .run(&BuildRequest {
            source: tex_ok,
            xelatex: xelatex.clone(),
            pdf_renderer: env.pdf_renderer.clone(),
            options: BuildOptions {
                timeout: Duration::from_secs(25),
                rasterize_first_page: false,
                log_path: None,
                project_root: None,
                engine: TexEngineKind::XeLaTeX,
                extra_texinputs_dir: None,
            },
        })
        .expect("bare TikZ snippet with Cyrillic, math and \\par\\medskip should compile cleanly");
    assert!(artifact.pdf.starts_with(b"%PDF-"));

    let bare_missing_color = [
        "\\begin{tikzpicture}[>=Stealth]",
        "\\node[draw=OlyaNavy,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (w) at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};",
        "\\end{tikzpicture}",
    ]
    .join("\n");
    let prep_err = prepare_compile_source(&bare_missing_color);
    let dir_err = tempfile::tempdir().unwrap();
    let tex_err = dir_err.path().join("figure.tex");
    fs::write(&tex_err, prep_err.source.as_bytes()).unwrap();
    let wrapper_canon = tex_err
        .canonicalize()
        .ok()
        .or_else(|| Some(tex_err.clone()));
    let build_err = svc
        .run(&BuildRequest {
            source: tex_err,
            xelatex: xelatex.clone(),
            pdf_renderer: env.pdf_renderer.clone(),
            options: BuildOptions {
                timeout: Duration::from_secs(25),
                rasterize_first_page: false,
                log_path: None,
                project_root: None,
                engine: TexEngineKind::XeLaTeX,
                extra_texinputs_dir: None,
            },
        })
        .expect_err("undefined color OlyaNavy should produce a TeX error");
    let mapped_err = map_diagnostics_with_offset(
        build_err.diagnostics(),
        prep_err.line_offset,
        prep_err.injected_begin_line,
        wrapper_canon.as_deref(),
    );
    assert!(
        mapped_err
            .iter()
            .any(|d| d.severity == "error" && d.line == Some(2)),
        "expected diagnostic mapped back to user buffer line 2, got: {mapped_err:?}"
    );

    // Real XeLaTeX compile of bare snippet with optioned \usepackage[dvipsnames]{xcolor}.
    let bare_pkg = "\\usepackage[dvipsnames]{xcolor}\n\\begin{tikzpicture}\n\\node[fill=RoyalBlue!15] {ok};\n\\end{tikzpicture}\n";
    let prep_pkg = prepare_compile_source(bare_pkg);
    let dir_pkg = tempfile::tempdir().unwrap();
    let tex_pkg = dir_pkg.path().join("figure.tex");
    fs::write(&tex_pkg, prep_pkg.source.as_bytes()).unwrap();
    let pkg_art = svc
        .run(&BuildRequest {
            source: tex_pkg,
            xelatex,
            pdf_renderer: None,
            options: BuildOptions {
                timeout: Duration::from_secs(25),
                rasterize_first_page: false,
                log_path: None,
                project_root: None,
                engine: TexEngineKind::XeLaTeX,
                extra_texinputs_dir: None,
            },
        })
        .expect("bare snippet with \\usepackage[dvipsnames]{xcolor} must compile cleanly");
    assert!(pkg_art.pdf.starts_with(b"%PDF-"));
}

#[test]
fn dirty_saved_tex_temp_build_keeps_project_root_none_for_containment() {
    let env = TexEnvironment::discover();
    let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
        return;
    };
    let user_dir = tempfile::tempdir().unwrap();
    let saved_path = user_dir.path().join("saved.tex");
    fs::write(&saved_path, "% old disk version\n").unwrap();
    let work_dir = tempfile::tempdir().unwrap();
    let dirty_source = "\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n";
    let prepared = prepare_compile_source(dirty_source);
    let temp_tex = work_dir.path().join("figure.tex");
    fs::write(&temp_tex, prepared.source.as_bytes()).unwrap();

    // Mirrors tz_render_pdf_underlay: temp figure.tex must pass project_root: None.
    let svc = BuildService::new();
    let artifact = svc
        .run(&BuildRequest {
            source: temp_tex,
            xelatex,
            pdf_renderer: env.pdf_renderer,
            options: BuildOptions {
                timeout: Duration::from_secs(25),
                rasterize_first_page: false,
                log_path: None,
                project_root: None,
                engine: TexEngineKind::XeLaTeX,
                extra_texinputs_dir: None,
            },
        })
        .expect("dirty/wrapped build with temp figure.tex must not abort with InvalidProjectRoot");
    assert!(artifact.pdf.starts_with(b"%PDF-"));
    assert_eq!(
        fs::read_to_string(&saved_path).unwrap(),
        "% old disk version\n"
    );
}

#[test]
fn map_asymptote_diagnostics_strips_temp_wrapper_filename_only() {
    let items = vec![
        AsymptoteDiagnostic {
            file: Some(PathBuf::from("./figure.asy")),
            line: Some(3),
            column: Some(1),
            severity: Severity::Error,
            message: "undefinedSymbol".to_owned(),
        },
        AsymptoteDiagnostic {
            file: Some(PathBuf::from("./helper.asy")),
            line: Some(7),
            column: None,
            severity: Severity::Warning,
            message: "warn".to_owned(),
        },
    ];

    let temp_mapped = map_asymptote_diagnostics(&items, true);
    assert_eq!(temp_mapped[0].file, None);
    assert_eq!(temp_mapped[0].message, "колонка 1: undefinedSymbol");
    assert_eq!(temp_mapped[1].file.as_deref(), Some("./helper.asy"));

    let saved_mapped = map_asymptote_diagnostics(&items, false);
    assert_eq!(saved_mapped[0].file.as_deref(), Some("./figure.asy"));
    assert_eq!(saved_mapped[1].file.as_deref(), Some("./helper.asy"));
}

#[test]
fn cancel_builds_by_target_isolates_tex_and_asymptote_jobs() {
    let dir = tempfile::tempdir().unwrap();
    let tex_src = dir.path().join("a.tex");
    let asy_src = dir.path().join("a.asy");
    let typ_src = dir.path().join("a.typ");
    let fake_bin = dir.path().join("fake");
    fs::write(&tex_src, "x").unwrap();
    fs::write(&asy_src, "x").unwrap();
    fs::write(&typ_src, "x").unwrap();
    fs::write(&fake_bin, "").unwrap();

    let tex_req = BuildRequest {
        source: tex_src.clone(),
        xelatex: fake_bin.clone(),
        pdf_renderer: None,
        options: BuildOptions::default(),
    };
    let asy_req = AsymptoteBuildRequest {
        source: asy_src.clone(),
        executable: fake_bin.clone(),
        tex_backend: AsymptoteTexBackend::None,
        project_root: None,
        extra_search_dir: None,
        timeout: Duration::from_secs(5),
        rasterize_first_page: false,
        pdf_renderer: None,
    };
    let typ_req = TypstBuildRequest {
        source: typ_src.clone(),
        stdin_source: None,
        executable: fake_bin.clone(),
        project_root: None,
        package_path: None,
        timeout: Duration::from_secs(5),
    };

    // Cancelling "tex" leaves Asymptote, Typst, PlantUML, and BPMN uncancelled.
    let tex1 = BuildService::new();
    let asy1 = AsymptoteBuildService::new();
    let typ1 = TypstBuildService::new();
    let puml1 = tikzarium_core::PlantUmlBuildService::new();
    let bpmn1 = BuildService::new();
    cancel_builds_by_target(&tex1, &asy1, &typ1, &puml1, &bpmn1, Some("tex")).unwrap();
    assert!(matches!(tex1.run(&tex_req), Err(BuildError::Cancelled)));
    assert!(!matches!(
        asy1.run(&asy_req),
        Err(AsymptoteBuildError::Cancelled)
    ));
    assert!(!matches!(
        typ1.run(&typ_req),
        Err(TypstBuildError::Cancelled)
    ));
    assert!(!matches!(bpmn1.run(&tex_req), Err(BuildError::Cancelled)));

    // Cancelling "bpmn" leaves main TeX, Asymptote, and Typst uncancelled.
    let tex_b = BuildService::new();
    let asy_b = AsymptoteBuildService::new();
    let typ_b = TypstBuildService::new();
    let puml_b = tikzarium_core::PlantUmlBuildService::new();
    let bpmn_b = BuildService::new();
    cancel_builds_by_target(&tex_b, &asy_b, &typ_b, &puml_b, &bpmn_b, Some("bpmn")).unwrap();
    assert!(!matches!(tex_b.run(&tex_req), Err(BuildError::Cancelled)));
    assert!(matches!(bpmn_b.run(&tex_req), Err(BuildError::Cancelled)));

    // Cancelling "asymptote" leaves TeX and Typst uncancelled.
    let tex2 = BuildService::new();
    let asy2 = AsymptoteBuildService::new();
    let typ2 = TypstBuildService::new();
    let puml2 = tikzarium_core::PlantUmlBuildService::new();
    let bpmn2 = BuildService::new();
    cancel_builds_by_target(&tex2, &asy2, &typ2, &puml2, &bpmn2, Some("asymptote")).unwrap();
    assert!(!matches!(tex2.run(&tex_req), Err(BuildError::Cancelled)));
    assert!(matches!(
        asy2.run(&asy_req),
        Err(AsymptoteBuildError::Cancelled)
    ));
    assert!(!matches!(
        typ2.run(&typ_req),
        Err(TypstBuildError::Cancelled)
    ));

    // Cancelling "typst" leaves TeX and Asymptote uncancelled.
    let tex_t = BuildService::new();
    let asy_t = AsymptoteBuildService::new();
    let typ_t = TypstBuildService::new();
    let puml_t = tikzarium_core::PlantUmlBuildService::new();
    let bpmn_t = BuildService::new();
    cancel_builds_by_target(&tex_t, &asy_t, &typ_t, &puml_t, &bpmn_t, Some("typst")).unwrap();
    assert!(!matches!(tex_t.run(&tex_req), Err(BuildError::Cancelled)));
    assert!(!matches!(
        asy_t.run(&asy_req),
        Err(AsymptoteBuildError::Cancelled)
    ));
    assert!(matches!(
        typ_t.run(&typ_req),
        Err(TypstBuildError::Cancelled)
    ));

    // Cancelling "all" / None cancels all engines; unknown target errors cleanly.
    let tex3 = BuildService::new();
    let asy3 = AsymptoteBuildService::new();
    let typ3 = TypstBuildService::new();
    let puml3 = tikzarium_core::PlantUmlBuildService::new();
    let bpmn3 = BuildService::new();
    assert!(cancel_builds_by_target(&tex3, &asy3, &typ3, &puml3, &bpmn3, Some("bogus")).is_err());
    cancel_builds_by_target(&tex3, &asy3, &typ3, &puml3, &bpmn3, None).unwrap();
    assert!(matches!(tex3.run(&tex_req), Err(BuildError::Cancelled)));
    assert!(matches!(
        asy3.run(&asy_req),
        Err(AsymptoteBuildError::Cancelled)
    ));
    assert!(matches!(
        typ3.run(&typ_req),
        Err(TypstBuildError::Cancelled)
    ));
    assert!(matches!(bpmn3.run(&tex_req), Err(BuildError::Cancelled)));
}

#[test]
fn resolve_contained_relative_project_file_blocks_traversal_abs_and_symlink() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().join("main.tex");
    let sub = dir.path().join("sub");
    fs::create_dir_all(&sub).unwrap();
    let child = sub.join("part.tex");
    fs::write(&base, "\\input{sub/part.tex}\n").unwrap();
    fs::write(&child, "\\draw (0,0)--(1,1);\n").unwrap();

    let resolved =
        resolve_contained_relative_project_file(&base, "sub/part.tex", 1024 * 1024).unwrap();
    assert_eq!(resolved, child.canonicalize().unwrap());

    assert!(resolve_contained_relative_project_file(&base, "../escape.tex", 1024).is_err());
    assert!(resolve_contained_relative_project_file(&base, "-bad.tex", 1024).is_err());
    assert!(
        resolve_contained_relative_project_file(&base, &child.display().to_string(), 1024).is_err()
    );
    assert!(resolve_contained_relative_project_file(&base, "sub/part.tex", 4).is_err());

    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let outside = dir.path().join("outside.tex");
        fs::write(&outside, "secret").unwrap();
        let link = dir.path().join("link.tex");
        symlink(&outside, &link).unwrap();
        assert!(resolve_contained_relative_project_file(&base, "link.tex", 1024).is_err());
    }
}

#[test]
fn export_publication_graphic_rejects_stale_extension_mismatch_and_non_pdf() {
    let dir = tempfile::tempdir().unwrap();
    let sha_a = "a".repeat(64);
    let sha_b = "b".repeat(64);
    let valid_pdf_b64 = BASE64.encode(b"%PDF-1.4\n%%EOF\n");

    // Stale SHA mismatch
    assert!(
        export_publication_graphic_bytes(
            &valid_pdf_b64,
            &dir.path().join("out.svg"),
            "svg",
            None,
            &sha_a,
            &sha_b,
        )
        .is_err()
    );
    // Extension mismatch
    assert!(
        export_publication_graphic_bytes(
            &valid_pdf_b64,
            &dir.path().join("out.png"),
            "svg",
            None,
            &sha_a,
            &sha_a,
        )
        .is_err()
    );
    // Invalid format & out-of-range DPI
    assert!(
        export_publication_graphic_bytes(
            &valid_pdf_b64,
            &dir.path().join("out.gif"),
            "gif",
            None,
            &sha_a,
            &sha_a,
        )
        .is_err()
    );
    assert!(
        export_publication_graphic_bytes(
            &valid_pdf_b64,
            &dir.path().join("out.png"),
            "png",
            Some(900),
            &sha_a,
            &sha_a,
        )
        .is_err()
    );
    // Non-PDF payload
    assert!(
        export_publication_graphic_bytes(
            &BASE64.encode(b"not a pdf"),
            &dir.path().join("out.svg"),
            "svg",
            None,
            &sha_a,
            &sha_a,
        )
        .is_err()
    );
    // Unsupported symlink target (Unix)
    #[cfg(unix)]
    {
        let real_target = dir.path().join("real.svg");
        fs::write(&real_target, b"<svg/>").unwrap();
        let link = dir.path().join("link.svg");
        std::os::unix::fs::symlink(&real_target, &link).unwrap();
        assert!(
            export_publication_graphic_bytes(&valid_pdf_b64, &link, "svg", None, &sha_a, &sha_a,)
                .is_err()
        );
    }
}

#[test]
fn export_publication_graphic_real_svg_and_png_when_tools_present() {
    let env = TexEnvironment::discover();
    let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
        return;
    };
    let Some(pdftoppm) = env.pdf_renderer.as_deref() else {
        return;
    };
    if discover_pdftocairo(Some(pdftoppm)).is_none() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let tex_path = dir.path().join("fig.tex");
    fs::write(
        &tex_path,
        "\\documentclass[tikz]{standalone}\n\\begin{document}\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}\n\\end{document}\n",
    )
    .unwrap();
    let art = BuildService::new()
        .run(&BuildRequest {
            source: tex_path,
            xelatex,
            pdf_renderer: Some(pdftoppm.to_path_buf()),
            options: BuildOptions::default(),
        })
        .expect("xelatex fixture build should succeed");
    let sha = "c".repeat(64);
    let pdf_b64 = BASE64.encode(&art.pdf);

    let svg_out = dir.path().join("fig.svg");
    let svg_res = export_publication_graphic_bytes(&pdf_b64, &svg_out, "svg", None, &sha, &sha)
        .expect("SVG export should succeed");
    assert!(svg_res.ok);
    assert_eq!(svg_res.format, "svg");
    assert!(fs::read_to_string(&svg_out).unwrap().contains("<svg"));

    let png_out = dir.path().join("fig.png");
    let png_res =
        export_publication_graphic_bytes(&pdf_b64, &png_out, "png", Some(300), &sha, &sha)
            .expect("PNG 300 DPI export should succeed");
    assert!(png_res.ok);
    assert_eq!(png_res.dpi, Some(300));
    assert!(
        fs::read(&png_out)
            .unwrap()
            .starts_with(b"\x89PNG\r\n\x1a\n")
    );
}

#[test]
fn list_course_samples_discovers_corpus_and_blocks_traversal() {
    let dir = tempfile::tempdir().unwrap();
    let good = dir.path().join("fsl-course").join("sample_ok.tex");
    fs::create_dir_all(good.parent().unwrap()).unwrap();
    fs::write(
        &good,
        "\\documentclass[tikz]{standalone}\\begin{document}\\end{document}\n",
    )
    .unwrap();
    let reg = serde_json::json!({
        "schema_version": 1,
        "samples": [
            {
                "id": "good",
                "course": "fsl-course",
                "tier": "A_canonical",
                "source_file": "fsl-course/source/a.tex",
                "sample_path": "fsl-course/sample_ok.tex",
                "category": "TikZ 2D"
            },
            {
                "id": "escape",
                "course": "fsl-course",
                "tier": "A_canonical",
                "source_file": "evil.tex",
                "sample_path": "../escape.tex",
                "category": "TikZ 2D"
            }
        ]
    });
    fs::write(
        dir.path().join("registry.json"),
        serde_json::to_vec(&reg).unwrap(),
    )
    .unwrap();
    let loaded = load_course_samples_from_dir(dir.path()).expect("should load registry");
    assert!(loaded.available);
    assert_eq!(loaded.total_count, 1);
    assert_eq!(loaded.samples[0].id, "good");
}

#[test]
fn dirty_buffer_csv_compiles_via_extra_texinputs_when_xelatex_present() {
    let env = TexEnvironment::discover();
    let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
        return;
    };
    let saved_dir = tempfile::tempdir().unwrap();
    let data_dir = saved_dir.path().join("data");
    fs::create_dir_all(&data_dir).unwrap();
    fs::write(data_dir.join("curve.csv"), "x,y\n0,0\n1,1\n2,4\n").unwrap();

    let dirty_dir = tempfile::tempdir().unwrap();
    let dirty_tex = dirty_dir.path().join("figure.tex");
    fs::write(
        &dirty_tex,
        "\\documentclass[tikz,border=4pt]{standalone}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}\n\\begin{tikzpicture}\\begin{axis}\\addplot table[col sep=comma,x=x,y=y]{data/curve.csv};\\end{axis}\\end{tikzpicture}\n\\end{document}\n",
    )
    .unwrap();

    let art = BuildService::new()
        .run(&BuildRequest {
            source: dirty_tex,
            xelatex,
            pdf_renderer: env.pdf_renderer.clone(),
            options: BuildOptions {
                timeout: Duration::from_secs(30),
                rasterize_first_page: false,
                log_path: None,
                project_root: None,
                engine: TexEngineKind::XeLaTeX,
                extra_texinputs_dir: Some(saved_dir.path().to_path_buf()),
            },
        })
        .expect("dirty buffer PGFPlots CSV should resolve via extra_texinputs_dir");
    assert!(art.pdf.starts_with(b"%PDF-"));
}

#[test]
fn courses_minimal_corpus_opens_and_compiles_with_preview_when_xelatex_present() {
    let corpus_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("..")
        .join("fixtures")
        .join("courses-tikz");
    let loaded = load_course_samples_from_dir(&corpus_dir)
        .expect("fixtures/courses-tikz/registry.json should load cleanly");
    assert!(loaded.available);
    assert_eq!(loaded.total_count, 20);

    let env = TexEnvironment::discover();
    let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
        return;
    };
    let Some(pdftoppm) = env.pdf_renderer.as_deref() else {
        return;
    };

    // Verify representative samples across TikZ 2D + Cyrillic, PGFPlots + CSV, and TikZ 3D
    let want_categories = ["TikZ 2D", "PGFPlots + CSV", "TikZ 3D"];
    let siunitx_available = std::process::Command::new("kpsewhich")
        .arg("siunitx.sty")
        .output()
        .map(|o| o.status.success() && !o.stdout.is_empty())
        .unwrap_or(false);
    let work_dir = tempfile::tempdir().unwrap();
    let mut checked = 0usize;
    for category in want_categories {
        let sample = loaded
            .samples
            .iter()
            .find(|s| {
                s.category == category
                    && (siunitx_available || !s.packages.iter().any(|p| p == "siunitx"))
            })
            .expect("expected representative sample for category");
        let source_path = PathBuf::from(&sample.abs_path);
        let art = BuildService::new()
            .run(&BuildRequest {
                source: source_path,
                xelatex: xelatex.clone(),
                pdf_renderer: Some(pdftoppm.to_path_buf()),
                options: BuildOptions {
                    timeout: Duration::from_secs(45),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: None,
                },
            })
            .unwrap_or_else(|err| panic!("course sample {} failed build: {err}", sample.id));
        assert!(art.pdf.starts_with(b"%PDF-"), "{}", sample.id);
        let pdf_out = work_dir.path().join(format!("{}.pdf", sample.id));
        fs::write(&pdf_out, &art.pdf).unwrap();
        let png = rasterize_pdf_page_at_dpi(Some(pdftoppm), &pdf_out, 1, 144)
            .unwrap_or_else(|err| panic!("course sample {} failed raster: {err}", sample.id));
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "{}", sample.id);
        checked += 1;
    }
    assert_eq!(checked, 3);
}

#[test]
fn inspect_data_dependencies_checks_fresh_stale_missing_unsafe_and_no_base() {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path().join("data");
    fs::create_dir_all(&data_dir).unwrap();
    let csv_path = data_dir.join("curve.csv");
    fs::write(&csv_path, b"x,y\n0,0\n1,1\n").unwrap();
    let h1 = crate::patch_engine::sha256_bytes_hex(b"x,y\n0,0\n1,1\n");

    // UNBUILT + MISSING + UNSAFE_PATH (../ and absolute)
    let mut built = std::collections::HashMap::new();
    let resp = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
        base_dir: Some(dir.path().display().to_string()),
        paths: vec![
            "data/curve.csv".to_owned(),
            "data/curve.csv".to_owned(), // dedup
            "data/missing.dat".to_owned(),
            "../secret.csv".to_owned(),
            "/etc/passwd".to_owned(),
            "C:\\Windows\\win.ini".to_owned(),
        ],
        built_hashes: built.clone(),
    });
    assert!(!resp.has_stale);
    assert_eq!(resp.items.len(), 5);
    assert_eq!(resp.items[0].status, "UNBUILT");
    assert_eq!(resp.items[0].sha256.as_deref(), Some(h1.as_str()));
    assert_eq!(resp.items[1].status, "MISSING");
    assert_eq!(resp.items[2].status, "UNSAFE_PATH");
    assert_eq!(resp.items[3].status, "UNSAFE_PATH");
    assert_eq!(resp.items[4].status, "UNSAFE_PATH");

    // FRESH when built hash matches
    built.insert("data/curve.csv".to_owned(), h1);
    let fresh = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
        base_dir: Some(dir.path().display().to_string()),
        paths: vec!["data/curve.csv".to_owned()],
        built_hashes: built.clone(),
    });
    assert!(!fresh.has_stale);
    assert_eq!(fresh.items[0].status, "FRESH");

    // STALE after disk modification
    fs::write(&csv_path, b"x,y\n0,0\n1,2\n").unwrap();
    let stale = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
        base_dir: Some(dir.path().display().to_string()),
        paths: vec!["data/curve.csv".to_owned()],
        built_hashes: built,
    });
    assert!(stale.has_stale);
    assert_eq!(stale.items[0].status, "STALE");

    // NO_BASE_DIR when unsaved
    let no_base = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
        base_dir: None,
        paths: vec!["data/curve.csv".to_owned()],
        built_hashes: std::collections::HashMap::new(),
    });
    assert_eq!(no_base.items[0].status, "NO_BASE_DIR");

    // Unix symlink escape check
    #[cfg(unix)]
    {
        let outside_dir = tempfile::tempdir().unwrap();
        let secret = outside_dir.path().join("outside.csv");
        fs::write(&secret, b"a,b\n1,2\n").unwrap();
        let link = data_dir.join("escape_link.csv");
        std::os::unix::fs::symlink(&secret, &link).unwrap();
        let sym_resp = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
            base_dir: Some(dir.path().display().to_string()),
            paths: vec!["data/escape_link.csv".to_owned()],
            built_hashes: std::collections::HashMap::new(),
        });
        assert_eq!(sym_resp.items[0].status, "UNSAFE_PATH");

        let broken_link = data_dir.join("broken_link.csv");
        std::os::unix::fs::symlink(outside_dir.path().join("nope.csv"), &broken_link).unwrap();
        let broken_resp = inspect_data_dependencies_sync(&InspectDataDependenciesRequest {
            base_dir: Some(dir.path().display().to_string()),
            paths: vec!["data/broken_link.csv".to_owned()],
            built_hashes: std::collections::HashMap::new(),
        });
        assert_eq!(broken_resp.items[0].status, "UNSAFE_PATH");
    }
}

#[test]
fn rasterize_pdf_page_at_dpi_requires_pdftoppm_without_gs_fallback() {
    let dir = tempfile::tempdir().unwrap();
    let fake_pdf = dir.path().join("sample.pdf");
    fs::write(&fake_pdf, b"%PDF-1.7\n").unwrap();
    let err = rasterize_pdf_page_at_dpi(None, &fake_pdf, 1, 144).unwrap_err();
    assert!(err.contains("pdftoppm"), "unexpected error: {err}");
    assert!(
        !err.to_ascii_lowercase().contains("gs"),
        "must not mention gs fallback: {err}"
    );
}
