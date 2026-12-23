//! TS-1 read-only CST invariance across all 142 SCI142 fixtures and 20 MSU courses-tikz samples.
use std::{
    fs,
    path::{Path, PathBuf},
};
use tikzarium_extensions::tikz_cst::parse_tikz_cst;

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

#[test]
fn sci142_all_142_fixtures_parse_losslessly_and_remain_unmodified() {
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
    assert_eq!(corpus.len(), 142, "expected 142 SCI142 fixtures");

    let mut total_pictures = 0usize;
    let mut total_opaque = 0usize;
    let mut total_refused = 0usize;
    for path in &corpus {
        let before = fs::read(path).unwrap();
        let src = String::from_utf8(before.clone()).expect("UTF-8 fixture");
        let doc = parse_tikz_cst(&src, 1)
            .unwrap_or_else(|e| panic!("CST parse failed on {}: {e}", path.display()));
        assert_eq!(
            doc.byte_len,
            src.len(),
            "byte_len mismatch on {}",
            path.display()
        );
        if src.contains(r"\begin{tikzpicture}") {
            assert!(
                !doc.pictures.is_empty(),
                "expected >= 1 picture in {}",
                path.display()
            );
        }
        total_pictures += doc.pictures.len();
        total_opaque += doc.opaque_count;
        total_refused += doc.refused_count;
        assert_eq!(
            fs::read(path).unwrap(),
            before,
            "fixture mutated: {}",
            path.display()
        );
    }
    println!(
        "TS1_SCI142_CST,fixtures=142,pictures={total_pictures},opaque={total_opaque},refused={total_refused}"
    );
}

#[test]
fn courses_tikz_all_20_samples_parse_losslessly() {
    let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/courses-tikz");
    let mut files = Vec::new();
    collect_tex_files(&base, &mut files);
    assert_eq!(files.len(), 20, "expected 20 courses-tikz .tex samples");

    let mut total_pictures = 0usize;
    for path in &files {
        let before = fs::read(path).unwrap();
        let src = String::from_utf8(before.clone()).expect("UTF-8 sample");
        let doc = parse_tikz_cst(&src, 1)
            .unwrap_or_else(|e| panic!("CST parse failed on {}: {e}", path.display()));
        assert_eq!(
            doc.byte_len,
            src.len(),
            "byte_len mismatch on {}",
            path.display()
        );
        if src.contains(r"\begin{tikzpicture}") {
            assert!(
                !doc.pictures.is_empty(),
                "expected >= 1 picture in {}",
                path.display()
            );
        }
        total_pictures += doc.pictures.len();
        assert_eq!(
            fs::read(path).unwrap(),
            before,
            "sample mutated: {}",
            path.display()
        );
    }
    println!("TS1_MSU_CST,samples=20,pictures={total_pictures}");
}
