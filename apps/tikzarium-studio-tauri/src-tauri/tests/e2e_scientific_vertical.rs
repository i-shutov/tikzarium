use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tikzarium_core::{
    BuildError, BuildOptions, BuildRequest, BuildService, TexEngineKind, TexEnvironment,
    discover_tex_engine,
};
use tikzarium_studio_tauri_lib::{
    commands::export_pdf_bytes,
    patch_engine::{LineEndingPolicy, SourcePatchSpan, apply_checked_source_patch, sha256_hex},
    scientific_bridge::{
        ScientificInstanceDto, plan_scientific_literal_edit_dto, scan_scientific_source_dto,
    },
    session_store::DocumentSessionStore,
};

fn repo_roadmap_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../roadmap")
}

fn collect_tex_files(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).expect("read AT4 examples directory") {
        let path = entry.expect("dir entry").path();
        if path.extension().and_then(|ext| ext.to_str()) == Some("tex") {
            files.push(path);
        }
    }
    files.sort();
    files
}

fn collect_sci142_fixtures(fixtures_root: &Path) -> Vec<(String, PathBuf)> {
    let mut corpus = Vec::new();
    for family in ["AK", "SR"] {
        let family_dir = fixtures_root.join(family);
        let mut folders: Vec<PathBuf> = fs::read_dir(&family_dir)
            .expect("read SCI142 family directory")
            .map(|entry| entry.expect("family entry").path())
            .filter(|path| path.is_dir())
            .collect();
        folders.sort();
        for folder in folders {
            let figure = folder.join("figure.tex");
            if figure.is_file() {
                let id = folder
                    .file_name()
                    .and_then(|name| name.to_str())
                    .expect("valid UTF-8 fixture dir");
                corpus.push((format!("{family}/{id}"), figure));
            }
        }
    }
    corpus
}

fn pick_alternate_literal(key: &str, current: &str) -> Option<String> {
    match key {
        "samples" => Some(if current == "25" { "31" } else { "25" }.to_owned()),
        "domain" => Some(if current == "-1:1" { "-2:2" } else { "-1:1" }.to_owned()),
        "xmin" | "xmax" | "ymin" | "ymax" => {
            Some(if current == "1.5" { "2.5" } else { "1.5" }.to_owned())
        }
        "xtick distance" | "ytick distance" => {
            let value = current.parse::<f64>().ok()?;
            let next = if value * 1.5 <= 1_000_000.0 {
                value * 1.5
            } else {
                value * 0.75
            };
            let formatted = format!("{next:.4}");
            let trimmed = formatted.trim_end_matches('0').trim_end_matches('.');
            (trimmed != current).then(|| trimmed.to_owned())
        }
        "width" | "height" => {
            for unit in [
                r"\textwidth",
                r"\linewidth",
                r"\columnwidth",
                "cm",
                "mm",
                "pt",
                "in",
                "em",
                "ex",
            ] {
                if let Some(scalar) = current.strip_suffix(unit) {
                    let next_scalar = if unit.starts_with('\\') {
                        if scalar == "0.8" { "0.7" } else { "0.8" }
                    } else if scalar == "9" {
                        "8"
                    } else {
                        "9"
                    };
                    return Some(format!("{next_scalar}{unit}"));
                }
            }
            None
        }
        "xtick" | "ytick" => Some(if current == "{0,1}" { "{0,2}" } else { "{0,1}" }.to_owned()),
        "mark" => Some(if current == "*" { "+" } else { "*" }.to_owned()),
        "xlabel" | "ylabel" => Some(if current == "{X}" { "{Y}" } else { "{X}" }.to_owned()),
        "columns" => {
            let inner = current.strip_prefix('{')?.strip_suffix('}')?;
            let mut cols: Vec<&str> = inner.split(',').map(str::trim).collect();
            if cols.len() < 2 {
                return None;
            }
            cols.swap(0, 1);
            Some(format!("{{{}}}", cols.join(",")))
        }
        _ => None,
    }
}

fn assert_literal_roundtrip(
    source: &str,
    revision: u64,
    instance_index: usize,
    key: &str,
    expected_old: &str,
    replacement: &str,
    context: &str,
) {
    let plan = plan_scientific_literal_edit_dto(
        source,
        revision,
        instance_index,
        key,
        expected_old,
        replacement,
    );
    assert!(
        plan.ok,
        "{context}: plan failed for {key}={expected_old}->{replacement}: {:?}",
        plan.refusal_ru
    );
    assert_eq!(&source[plan.byte_start..plan.byte_end], plan.expected_old);

    let span = SourcePatchSpan {
        start_offset: plan.utf16_start,
        end_offset: plan.utf16_end,
        replacement: plan.replacement.clone(),
        description_ru: plan.description_ru.clone(),
        line_ending_policy: LineEndingPolicy::Exact,
        expected_text: Some(plan.expected_old.clone()),
    };
    let applied = apply_checked_source_patch(source, &span, Some(&plan.before_sha256));
    assert!(
        applied.ok,
        "{context}: apply failed: {:?}",
        applied.error_ru
    );
    assert_ne!(
        applied.next_source.as_bytes(),
        source.as_bytes(),
        "{context}: source was not modified"
    );

    let inverse = applied.inverse_patch.expect("inverse patch");
    let undone =
        apply_checked_source_patch(&applied.next_source, &inverse, Some(&applied.after_digest));
    assert!(undone.ok, "{context}: undo failed: {:?}", undone.error_ru);
    assert_eq!(
        undone.next_source.as_bytes(),
        source.as_bytes(),
        "{context}: undo did not restore exact original bytes"
    );
}

fn find_editable_property(inst: &ScientificInstanceDto) -> Option<(&str, &str, String)> {
    for prop in &inst.properties {
        if let Some(alt) = pick_alternate_literal(&prop.key, &prop.current_value) {
            return Some((&prop.key, &prop.current_value, alt));
        }
    }
    None
}

#[test]
fn all_17_at4_examples_scan_and_editable_literals_roundtrip_undo() {
    let examples_dir = repo_roadmap_dir().join("AI_TIKZ_SKILLS_2026-11-10/examples");
    let files = collect_tex_files(&examples_dir);
    assert_eq!(files.len(), 17, "expected 17 AT4 example .tex files");

    let mut roundtripped_files = 0usize;
    for path in &files {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .expect("UTF-8 filename");
        let original_bytes = fs::read(path).expect("read AT4 fixture");
        let source = String::from_utf8(original_bytes.clone()).expect("UTF-8 fixture");

        let scan = scan_scientific_source_dto(&source, 1);
        assert!(scan.ok, "{name}: scan failed: {:?}", scan.refusal_ru);
        assert!(!scan.instances.is_empty(), "{name}: no instances found");

        let mut file_roundtrips = 0usize;
        for inst in &scan.instances {
            if inst.properties.is_empty() {
                continue;
            }
            let (key, old, alt) = find_editable_property(inst)
                .unwrap_or_else(|| panic!("{name}: no alternate literal for inst {}", inst.index));
            assert_literal_roundtrip(&source, 1, inst.index, key, old, &alt, name);
            file_roundtrips += 1;
        }
        if file_roundtrips > 0 {
            roundtripped_files += 1;
        }
        assert_eq!(
            fs::read(path).expect("re-read AT4 fixture"),
            original_bytes,
            "{name}: fixture on disk must remain untouched"
        );
    }

    assert_eq!(roundtripped_files, 17);
}

#[test]
fn all_142_sci142_fixtures_scan_and_v2_canonical_roundtrip() {
    let fixtures_root = repo_roadmap_dir().join("Tikzarium_Scientific_142_R4/fixtures");
    let corpus = collect_sci142_fixtures(&fixtures_root);
    let ak_count = corpus
        .iter()
        .filter(|(id, _)| id.starts_with("AK/"))
        .count();
    let sr_count = corpus
        .iter()
        .filter(|(id, _)| id.starts_with("SR/"))
        .count();
    assert_eq!(ak_count, 100);
    assert_eq!(sr_count, 42);
    assert_eq!(corpus.len(), 142);

    let mut sources = BTreeMap::new();
    let mut saw_f14_3 = false;
    let mut saw_sv_040 = false;

    for (id, path) in &corpus {
        let original_bytes = fs::read(path).expect("read SCI142 fixture");
        let source = String::from_utf8(original_bytes.clone()).expect("UTF-8 SCI142 fixture");
        let scan = scan_scientific_source_dto(&source, 1);
        assert_eq!(scan.source_sha256, sha256_hex(&source), "{id}");

        if scan.ok {
            assert!(scan.refusal_code.is_none(), "{id}");
            for inst in &scan.instances {
                assert!(inst.byte_start < inst.byte_end, "{id}");
                assert!(source.get(inst.byte_start..inst.byte_end).is_some(), "{id}");
            }
        } else {
            assert!(scan.refusal_code.is_some(), "{id}");
            assert!(scan.refusal_ru.is_some(), "{id}");
            assert!(scan.instances.is_empty(), "{id}");
        }

        if id == "AK/F14_3" {
            saw_f14_3 = true;
            assert!(scan.ok, "AK/F14_3 must scan cleanly");
            assert!(
                !scan.resources.is_empty(),
                "AK/F14_3 must report external resources"
            );
        }

        if id == "SR/SV-040" {
            saw_sv_040 = true;
            assert!(scan.ok, "SR/SV-040 scans with NativePlot + preservation");
            assert!(scan.resources.is_empty());
            let native = scan
                .instances
                .iter()
                .find(|inst| inst.kind == "native_plot")
                .expect("SR/SV-040 native_plot");
            assert_eq!(native.properties.len(), 1);
            assert_eq!(native.properties[0].key, "samples");
            assert_eq!(native.properties[0].current_value, "50");
            assert!(
                scan.instances
                    .iter()
                    .filter(|inst| inst.kind != "native_plot")
                    .all(|inst| inst.properties.is_empty()),
                "non-native SV-040 instances must remain preservation-only"
            );
            let domain_refusal = plan_scientific_literal_edit_dto(
                &source,
                1,
                native.index,
                "domain",
                "-1.6:1.6",
                "-2:2",
            );
            assert!(!domain_refusal.ok);
            assert_eq!(
                domain_refusal.refusal_code.as_deref(),
                Some("unsupported_key")
            );
            assert_literal_roundtrip(&source, 1, native.index, "samples", "50", "80", id);
        }

        assert_eq!(
            fs::read(path).expect("re-read SCI142 fixture"),
            original_bytes,
            "{id}: fixture on disk must remain untouched"
        );
        sources.insert(id.clone(), source);
    }

    assert!(saw_f14_3);
    assert!(saw_sv_040);

    for (id, kind, key, old, new) in [
        ("SR/SV-001", "axis", "ymax", "1.4", "1.8"),
        ("SR/SV-003", "axis", "xmax", "1080", "720"),
        ("SR/SV-009", "add_plot", "domain", "0:1.5", "0:1.4"),
        (
            "SR/SV-022",
            "axis",
            "width",
            r"0.6\textwidth",
            r"0.7\textwidth",
        ),
        (
            "SR/SV-029",
            "axis",
            "height",
            r"0.3\textwidth",
            r"0.4\textwidth",
        ),
    ] {
        let source = sources.get(id).expect("canonical V2 fixture present");
        let scan = scan_scientific_source_dto(source, 1);
        assert!(scan.ok, "{id}: canonical V2 scan failed");
        let target = scan
            .instances
            .iter()
            .find(|inst| {
                inst.kind == kind
                    && inst
                        .properties
                        .iter()
                        .any(|prop| prop.key == key && prop.current_value == old)
            })
            .unwrap_or_else(|| panic!("{id}: missing {kind}.{key}={old}"));
        assert_literal_roundtrip(source, 1, target.index, key, old, new, id);
    }
}

#[test]
fn full_m1_m2_disk_vertical_with_real_xelatex_and_export_guards() {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("optical_scheme.tex");
    let initial = concat!(
        "% Оптическая схема α²\n",
        "\\documentclass[border=4pt]{standalone}\n",
        "\\usepackage{pgfplots}\n",
        "\\pgfplotsset{compat=1.18}\n",
        "\\begin{document}\n",
        "\\begin{tikzpicture}\n",
        "\\begin{axis}[width=8cm,height=5cm]\n",
        "\\addplot[domain=-2:2,samples=21]{x^2};\n",
        "\\end{axis}\n",
        "\\end{tikzpicture}\n",
        "\\end{document}\n",
    );
    fs::write(&path, initial.as_bytes()).expect("write initial .tex");

    let mut store = DocumentSessionStore::default();
    let opened = store
        .open_document(Some("doc-1".to_owned()), &path)
        .expect("open doc-1");
    assert_eq!(opened.source, initial);

    let scan = scan_scientific_source_dto(&opened.source, 1);
    assert!(scan.ok);
    let addplot = scan
        .instances
        .iter()
        .find(|inst| inst.kind == "add_plot")
        .expect("add_plot instance");
    let plan =
        plan_scientific_literal_edit_dto(&opened.source, 1, addplot.index, "samples", "21", "31");
    assert!(plan.ok, "plan failed: {:?}", plan.refusal_ru);

    let span = SourcePatchSpan {
        start_offset: plan.utf16_start,
        end_offset: plan.utf16_end,
        replacement: plan.replacement.clone(),
        description_ru: plan.description_ru.clone(),
        line_ending_policy: LineEndingPolicy::Exact,
        expected_text: Some(plan.expected_old.clone()),
    };
    let applied = apply_checked_source_patch(&opened.source, &span, Some(&plan.before_sha256));
    assert!(applied.ok, "apply failed: {:?}", applied.error_ru);
    assert!(applied.next_source.contains("samples=31"));
    let saved_digest = applied.after_digest;
    let next_source = applied.next_source;
    let inverse_patch = applied.inverse_patch.expect("inverse patch");

    let saved = store
        .save_document(
            Some("doc-1".to_owned()),
            &path,
            next_source.clone(),
            Some(&opened.source_sha256),
        )
        .expect("save edited doc-1");
    assert!(saved.ok);
    assert!(!saved.dirty);
    assert_eq!(saved.sha256, saved_digest);
    assert_eq!(fs::read(&path).expect("read saved"), next_source.as_bytes());

    let env = TexEnvironment::discover();
    if let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) {
        let req = BuildRequest {
            source: path.clone(),
            xelatex,
            pdf_renderer: env.pdf_renderer,
            options: BuildOptions {
                timeout: Duration::from_secs(60),
                rasterize_first_page: false,
                log_path: None,
                project_root: Some(dir.path().to_path_buf()),
                engine: TexEngineKind::XeLaTeX,
                extra_texinputs_dir: None,
            },
        };
        let artifact = BuildService::new().run(&req).expect("xelatex build");
        assert!(artifact.pdf.starts_with(b"%PDF-"));
        assert!(artifact.project_dependencies.recorder_complete());
        assert!(artifact.project_dependencies.build_inputs_verified());

        let pdf_b64 = BASE64.encode(&artifact.pdf);
        let export_ok = dir.path().join("exported.pdf");
        let res = export_pdf_bytes(&pdf_b64, &export_ok, &saved.sha256, &saved.sha256)
            .expect("export with matching sha");
        assert!(res.ok);
        assert_eq!(
            fs::read(&export_ok).expect("read exported pdf"),
            artifact.pdf
        );

        let export_stale = dir.path().join("stale.pdf");
        let stale_err = export_pdf_bytes(
            &pdf_b64,
            &export_stale,
            &opened.source_sha256,
            &saved.sha256,
        );
        assert!(stale_err.is_err());
        assert!(!export_stale.exists());
    } else if std::env::var("TIKZARIUM_REQUIRE_REAL_TEX").as_deref() == Ok("1") {
        panic!("TIKZARIUM_REQUIRE_REAL_TEX=1, но XeLaTeX не найден");
    }

    let mut clean_store = DocumentSessionStore::default();
    let reopened = clean_store
        .open_document(Some("doc-undo".to_owned()), &path)
        .expect("reopen edited file");
    assert_eq!(reopened.source_sha256, saved.sha256);

    let undone = apply_checked_source_patch(
        &reopened.source,
        &inverse_patch,
        Some(&reopened.source_sha256),
    );
    assert!(undone.ok, "undo failed: {:?}", undone.error_ru);
    let undo_saved = clean_store
        .save_document(
            Some("doc-undo".to_owned()),
            &path,
            undone.next_source,
            Some(&reopened.source_sha256),
        )
        .expect("save undone doc");
    assert!(undo_saved.ok);
    assert_eq!(undo_saved.sha256, opened.source_sha256);
    assert_eq!(fs::read(&path).expect("read undone"), initial.as_bytes());

    let external_edit = "% external disk edit\n";
    fs::write(&path, external_edit.as_bytes()).expect("simulate external disk edit");
    let conflict = clean_store.save_document(
        Some("doc-undo".to_owned()),
        &path,
        "% studio overwrite attempt\n".to_owned(),
        Some(&undo_saved.sha256),
    );
    assert!(conflict.is_err());
    assert_eq!(fs::read_to_string(&path).expect("read disk"), external_edit);
}

#[test]
fn explicit_lualatex_real_compile_and_no_fallback() {
    let dir = tempfile::tempdir().expect("tempdir");
    let tex_path = dir.path().join("lua_minimal.tex");
    let source = concat!(
        "\\documentclass[border=4pt]{standalone}\n",
        "\\usepackage{tikz}\n",
        "\\begin{document}\n",
        "\\begin{tikzpicture}\n",
        "\\draw (0,0) -- (2,1);\n",
        "\\end{tikzpicture}\n",
        "\\end{document}\n",
    );
    fs::write(&tex_path, source.as_bytes()).expect("write lua_minimal.tex");

    let missing_engine = dir.path().join("nonexistent-lualatex");
    let no_fallback_req = BuildRequest {
        source: tex_path.clone(),
        xelatex: missing_engine.clone(),
        pdf_renderer: None,
        options: BuildOptions {
            timeout: Duration::from_secs(15),
            rasterize_first_page: false,
            log_path: None,
            project_root: Some(dir.path().to_path_buf()),
            engine: TexEngineKind::LuaLaTeX,
            extra_texinputs_dir: None,
        },
    };
    let no_fallback_err = BuildService::new()
        .run(&no_fallback_req)
        .expect_err("missing explicit LuaLaTeX must fail closed without fallback");
    assert!(matches!(no_fallback_err, BuildError::MissingEngine(path) if path == missing_engine));

    let (lualatex_opt, _ver) = discover_tex_engine(TexEngineKind::LuaLaTeX);
    let Some(lualatex_bin) = lualatex_opt else {
        if std::env::var("TIKZARIUM_REQUIRE_REAL_TEX").as_deref() == Ok("1") {
            panic!("TIKZARIUM_REQUIRE_REAL_TEX=1, но LuaLaTeX не найден");
        }
        return;
    };

    let req = BuildRequest {
        source: tex_path,
        xelatex: lualatex_bin,
        pdf_renderer: None,
        options: BuildOptions {
            timeout: Duration::from_secs(60),
            rasterize_first_page: false,
            log_path: None,
            project_root: Some(dir.path().to_path_buf()),
            engine: TexEngineKind::LuaLaTeX,
            extra_texinputs_dir: None,
        },
    };
    let artifact = BuildService::new().run(&req).expect("lualatex build");
    assert!(artifact.pdf.starts_with(b"%PDF-"));
    assert!(artifact.project_dependencies.recorder_complete());
    assert!(artifact.project_dependencies.build_inputs_verified());
}
