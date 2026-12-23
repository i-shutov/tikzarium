//! Wave TS-8: Full-corpus read-only qualification of Clean-TikZ CST semantics across
//! SCI142 (142 fixtures = 100 AK + 42 Sarov), 20 MSU course samples (`fixtures/courses-tikz`),
//! and AI88 (`roadmap/AI_TIKZ_SKILLS_2026-11-10_88_CASES.csv`: 85 XeLaTeX + 3 LuaLaTeX #65/#68/#86).

use std::{
    fs,
    path::{Path, PathBuf},
};
use tikzarium_extensions::tikz_cst::{
    TikzStatementKind, detect_graphdrawing_lualatex_requirement, parse_path_action_graph,
    parse_pgfkeys_ast, parse_tikz_cst, scan_scientific_package_constructs,
};

fn collect_tex_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries = fs::read_dir(dir)
        .expect("read fixtures dir")
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            collect_tex_files(&path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("tex") {
            out.push(path);
        }
    }
}

fn collect_sci142_paths() -> Vec<PathBuf> {
    let base = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../roadmap/Tikzarium_Scientific_142_R4/fixtures");
    let mut corpus = Vec::new();
    for label in ["AK", "SR"] {
        let dir = base.join(label);
        let mut folders = fs::read_dir(&dir)
            .expect("SCI142 fixtures directory")
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        folders.sort_by_key(|e| e.file_name());
        for folder in folders {
            if folder.file_type().unwrap().is_dir() {
                let p = folder.path().join("figure.tex");
                if p.is_file() {
                    corpus.push(p);
                }
            }
        }
    }
    corpus
}

#[test]
fn ts8_sci142_full_semantics_scan_is_lossless_and_readonly() {
    let corpus = collect_sci142_paths();
    assert_eq!(corpus.len(), 142, "expected 142 SCI142 fixtures");

    let mut total_pictures = 0usize;
    let mut total_paths = 0usize;
    let mut total_pgfplots_axes = 0usize;
    let mut total_key_entries = 0usize;

    for path in &corpus {
        let before = fs::read(path).unwrap();
        let src = String::from_utf8(before.clone()).expect("UTF-8 fixture");
        let doc = parse_tikz_cst(&src, 1)
            .unwrap_or_else(|e| panic!("CST parse failed on {}: {e}", path.display()));
        assert_eq!(doc.byte_len, src.len());
        total_pictures += doc.pictures.len();

        for pic in &doc.pictures {
            if let Some(opts) = pic.options_span.as_ref().and_then(|s| s.slice(&src)) {
                let inner = opts
                    .trim()
                    .strip_prefix('[')
                    .and_then(|x| x.strip_suffix(']'))
                    .unwrap_or(opts);
                total_key_entries += parse_pgfkeys_ast(inner, 0, 1).len();
            }
            for stmt in &pic.statements {
                if matches!(stmt.kind, TikzStatementKind::PathStatement { .. })
                    && let Some(raw) = stmt.span.slice(&src)
                    && parse_path_action_graph(raw, stmt.span.start, stmt.span.line_start)
                        .is_some()
                {
                    total_paths += 1;
                }
            }
        }

        let pkg = scan_scientific_package_constructs(&src);
        total_pgfplots_axes += pkg.pgfplots.axes.len();

        // Strictly read-only fixture invariance.
        assert_eq!(
            fs::read(path).unwrap(),
            before,
            "fixture mutated: {}",
            path.display()
        );
    }

    println!(
        "TS8_SCI142_FULL,fixtures=142,pictures={total_pictures},paths={total_paths},pgfplots_axes={total_pgfplots_axes},keys={total_key_entries}"
    );
    assert!(total_pictures >= 100);
    assert!(total_pgfplots_axes > 0);
}

#[test]
fn ts8_courses_tikz_20_samples_full_semantics_scan_is_readonly() {
    let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/courses-tikz");
    let mut files = Vec::new();
    collect_tex_files(&base, &mut files);
    assert_eq!(files.len(), 20, "expected 20 MSU courses-tikz .tex samples");

    let mut total_pictures = 0usize;
    let mut total_pkg_hits = 0usize;
    for path in &files {
        let before = fs::read(path).unwrap();
        let src = String::from_utf8(before.clone()).expect("UTF-8 MSU sample");
        let doc = parse_tikz_cst(&src, 1)
            .unwrap_or_else(|e| panic!("CST parse failed on {}: {e}", path.display()));
        total_pictures += doc.pictures.len();
        let pkg = scan_scientific_package_constructs(&src);
        total_pkg_hits += pkg.pgfplots.axes.len()
            + pkg.tkz_euclide.commands.len()
            + pkg.circuitikz.env_count
            + pkg.tikz_cd.blocks.len()
            + pkg.forest.trees.len()
            + pkg.chemistry.chemfig_calls.len()
            + pkg.chemistry.mhchem_ce_count
            + pkg.tdplot.cameras.len()
            + pkg.optics.elements.len()
            + pkg.stanli.commands.len()
            + pkg.dimline.dimlines.len()
            + pkg.quantikz.blocks.len();
        assert_eq!(fs::read(path).unwrap(), before);
    }

    println!("TS8_MSU20_FULL,samples=20,pictures={total_pictures},pkg_hits={total_pkg_hits}");
    assert!(total_pictures >= 15);
}

#[test]
fn ts8_ai88_csv_85_xe_3_lua_and_examples_parse_with_explicit_lua_guards() {
    let csv_path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../roadmap/AI_TIKZ_SKILLS_2026-11-10_88_CASES.csv");
    let raw = fs::read_to_string(&csv_path).expect("AI88 CSV");
    let mut rows = 0usize;
    let mut xe = 0usize;
    let mut lua_ids = Vec::new();
    for line in raw.lines().skip(1) {
        if line.trim().is_empty() {
            continue;
        }
        rows += 1;
        if line.contains(",\"lualatex\",") {
            let id = line
                .split(',')
                .next()
                .unwrap_or("")
                .trim_matches('"')
                .to_owned();
            lua_ids.push(id);
        } else if line.contains(",\"xelatex\",") {
            xe += 1;
        }
    }
    assert_eq!(rows, 88, "expected 88 AI88 rows");
    assert_eq!(xe, 85, "expected 85 XeLaTeX cases");
    assert_eq!(lua_ids, vec!["65", "68", "86"]);

    // Parse all available AT4/AI88 example `.tex` files read-only.
    let ex_dir =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../roadmap/AI_TIKZ_SKILLS_2026-11-10/examples");
    let mut ex_files = Vec::new();
    collect_tex_files(&ex_dir, &mut ex_files);
    assert!(!ex_files.is_empty());
    for path in &ex_files {
        let src = fs::read_to_string(path).expect("UTF-8 AI88 example");
        let doc = parse_tikz_cst(&src, 1)
            .unwrap_or_else(|e| panic!("CST parse failed on {}: {e}", path.display()));
        assert_eq!(doc.byte_len, src.len());
        let _ = scan_scientific_package_constructs(&src);
    }

    // Explicit LuaLaTeX guards on #65 (tkz-elements), #68 (graphdrawing), #86 (directlua).
    let g65 = scan_scientific_package_constructs("\\usepackage{tkz-elements}\n");
    assert!(g65.tkz_euclide.requires_lualatex);
    assert!(
        detect_graphdrawing_lualatex_requirement("\\usetikzlibrary{graphs,graphdrawing}\n")
            .is_some()
    );
    let g86 = scan_scientific_package_constructs("\\directlua{tex.print(1)}\n");
    assert!(g86.tkz_euclide.requires_lualatex);

    println!(
        "TS8_AI88_FULL,rows={rows},xelatex={xe},lualatex={},examples={}",
        lua_ids.len(),
        ex_files.len()
    );
}
