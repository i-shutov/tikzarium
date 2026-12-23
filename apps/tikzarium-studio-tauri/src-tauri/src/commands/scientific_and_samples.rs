//! Сканирование и правка научных литералов (`tz_scan_scientific_source`, `tz_plan_scientific_literal_edit`) и каталог образцов из курсов МГУ.

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

/// Сканирует научный исходник `.tex`/`.tikz` и возвращает распознанные конструкции,
/// безопасные литеральные свойства и лексические ссылки на внешние ресурсы.
#[tauri::command]
pub fn tz_scan_scientific_source(
    source: String,
    revision: u64,
) -> crate::scientific_bridge::ScientificScanResponseDto {
    crate::scientific_bridge::scan_scientific_source_dto(&source, revision)
}

/// Планирует минимальный ревизионно-проверенный `SourcePatch` для литерального ключа
/// распознанной научной конструкции (CP09 / PGFPlots / TableTypeset).
///
/// Примечание по именованию параметров Tauri IPC (snake_case -> camelCase):
/// - Rust `instance_index` -> JS `instanceIndex`
/// - Rust `expected_old` -> JS `expectedOld`
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseSampleDto {
    pub id: String,
    pub course: String,
    pub tier: String,
    pub source_file: String,
    pub sample_path: String,
    pub abs_path: String,
    pub category: String,
    pub packages: Vec<String>,
    pub tikz_libraries: Vec<String>,
    pub pgfplots_libraries: Vec<String>,
    pub data_dependencies: Vec<String>,
    pub line_count: usize,
    pub bytes: usize,
    pub compile_status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseSamplesCatalogResponse {
    pub available: bool,
    pub root_dir: Option<String>,
    pub total_count: usize,
    pub samples: Vec<CourseSampleDto>,
    pub error_ru: Option<String>,
}

pub(super) fn find_courses_corpus_dir() -> Option<PathBuf> {
    if let Some(override_dir) = std::env::var_os("TIKZARIUM_COURSES_CORPUS_DIR") {
        let candidate = PathBuf::from(override_dir);
        if candidate.join("registry.json").is_file() {
            return Some(candidate);
        }
    }
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        roots.push(dir.to_path_buf());
    }
    for root in roots {
        for ancestor in root.ancestors().take(7) {
            let direct = ancestor.join("fixtures").join("courses-tikz");
            if direct.join("registry.json").is_file() {
                return Some(direct);
            }
            let kit = ancestor.join("kit").join("fixtures").join("courses-tikz");
            if kit.join("registry.json").is_file() {
                return Some(kit);
            }
        }
    }
    None
}

pub(super) fn load_course_samples_from_dir(
    root_dir: &Path,
) -> Result<CourseSamplesCatalogResponse, String> {
    #[derive(Deserialize)]
    struct RawSample {
        id: String,
        course: String,
        tier: String,
        source_file: String,
        sample_path: String,
        category: String,
        #[serde(default)]
        packages: Vec<String>,
        #[serde(default)]
        tikz_libraries: Vec<String>,
        #[serde(default)]
        pgfplots_libraries: Vec<String>,
        #[serde(default)]
        data_dependencies: Vec<String>,
        #[serde(default)]
        line_count: usize,
        #[serde(default)]
        bytes: usize,
        #[serde(default)]
        compile_status: String,
    }
    #[derive(Deserialize)]
    struct RawRegistry {
        samples: Vec<RawSample>,
    }

    const MAX_REGISTRY_BYTES: u64 = 16 * 1024 * 1024;
    let reg_path = root_dir.join("registry.json");
    let reg_meta = fs::metadata(&reg_path).map_err(|err| {
        format!(
            "Не удалось прочитать метаданные registry.json ({}): {err}",
            reg_path.display()
        )
    })?;
    if !reg_meta.is_file() || reg_meta.len() > MAX_REGISTRY_BYTES {
        return Err(format!(
            "registry.json недоступен или превышает предел {MAX_REGISTRY_BYTES} байт"
        ));
    }
    let raw_bytes = fs::read(&reg_path).map_err(|err| {
        format!(
            "Не удалось прочитать registry.json ({}): {err}",
            reg_path.display()
        )
    })?;
    let parsed: RawRegistry = serde_json::from_slice(&raw_bytes)
        .map_err(|err| format!("Ошибка разбора registry.json: {err}"))?;
    let canon_root = root_dir.canonicalize().map_err(|err| {
        format!(
            "Не удалось канонизировать каталог корпуса ({}): {err}",
            root_dir.display()
        )
    })?;
    let mut samples = Vec::with_capacity(parsed.samples.len());
    for item in parsed.samples {
        let rel = Path::new(&item.sample_path);
        let safe_rel = !rel.is_absolute()
            && rel
                .components()
                .all(|comp| matches!(comp, std::path::Component::Normal(_)));
        if !safe_rel {
            continue;
        }
        let abs = canon_root.join(rel);
        // Reject symlinks/path traversal escaping the canonical corpus root.
        let Ok(canon_abs) = abs.canonicalize() else {
            continue;
        };
        if !canon_abs.is_file() || !canon_abs.starts_with(&canon_root) {
            continue;
        }
        samples.push(CourseSampleDto {
            id: item.id,
            course: item.course,
            tier: item.tier,
            source_file: item.source_file,
            sample_path: item.sample_path,
            abs_path: canon_abs.to_string_lossy().into_owned(),
            category: item.category,
            packages: item.packages,
            tikz_libraries: item.tikz_libraries,
            pgfplots_libraries: item.pgfplots_libraries,
            data_dependencies: item.data_dependencies,
            line_count: item.line_count,
            bytes: item.bytes,
            compile_status: if item.compile_status.is_empty() {
                "PENDING".to_owned()
            } else {
                item.compile_status
            },
        });
    }
    let total_count = samples.len();
    Ok(CourseSamplesCatalogResponse {
        available: true,
        root_dir: Some(canon_root.to_string_lossy().into_owned()),
        total_count,
        samples,
        error_ru: None,
    })
}

/// Read-only list of extracted course TikZ samples (`fixtures/courses-tikz/registry.json`).
#[tauri::command]
pub fn tz_list_course_samples() -> CourseSamplesCatalogResponse {
    let Some(root_dir) = find_courses_corpus_dir() else {
        return CourseSamplesCatalogResponse {
            available: false,
            root_dir: None,
            total_count: 0,
            samples: Vec::new(),
            error_ru: Some(
                "Каталог тестовых образцов курсов (fixtures/courses-tikz) не найден рядом с приложением."
                    .to_owned(),
            ),
        };
    };
    match load_course_samples_from_dir(&root_dir) {
        Ok(resp) => resp,
        Err(err) => CourseSamplesCatalogResponse {
            available: false,
            root_dir: Some(root_dir.to_string_lossy().into_owned()),
            total_count: 0,
            samples: Vec::new(),
            error_ru: Some(err),
        },
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanScientificLiteralEditRequest {
    pub source: String,
    pub revision: u64,
    pub instance_index: usize,
    pub key: String,
    pub expected_old: String,
    pub replacement: String,
}

#[tauri::command]
pub fn tz_plan_scientific_literal_edit(
    req: PlanScientificLiteralEditRequest,
) -> crate::scientific_bridge::ScientificLiteralPatchResponseDto {
    crate::scientific_bridge::plan_scientific_literal_edit_dto(
        &req.source,
        req.revision,
        req.instance_index,
        &req.key,
        &req.expected_old,
        &req.replacement,
    )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParseTikzCstResponseDto {
    pub ok: bool,
    pub document: Option<tikzarium_extensions::tikz_cst::TikzCstDocument>,
    pub error_ru: Option<String>,
}

/// Lossless multi-line Clean-TikZ CST parser (`ARCH-API-01`, `TS-1`).
#[tauri::command]
pub fn tz_parse_tikz_cst(source: String, revision: u64) -> ParseTikzCstResponseDto {
    match tikzarium_extensions::tikz_cst::parse_tikz_cst(&source, revision) {
        Ok(doc) => ParseTikzCstResponseDto {
            ok: true,
            document: Some(doc),
            error_ru: None,
        },
        Err(err) => ParseTikzCstResponseDto {
            ok: false,
            document: None,
            error_ru: Some(err.to_string()),
        },
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTikzConstraintPatchRequest {
    pub source: String,
    pub revision: u64,
    pub expected_sha256: String,
    pub mode: String,
    #[serde(default)]
    pub start_byte: Option<usize>,
    #[serde(default)]
    pub end_byte: Option<usize>,
    #[serde(default)]
    pub replacement: Option<String>,
    #[serde(default)]
    pub description_ru: Option<String>,
}

/// Plans either a byte-checked span replacement or a full legacy `% tikzarium:n1:` cleanup.
#[tauri::command]
pub fn tz_plan_tikz_constraint_patch(
    req: PlanTikzConstraintPatchRequest,
) -> tikzarium_extensions::tikz_cst::CstPatchPlan {
    match req.mode.as_str() {
        "clean_legacy_n1" => {
            let live_sha = crate::patch_engine::sha256_hex(&req.source);
            if !req.expected_sha256.is_empty() && req.expected_sha256 != live_sha {
                return tikzarium_extensions::tikz_cst::CstPatchPlan {
                    ok: false,
                    source_revision: req.revision,
                    before_sha256: live_sha,
                    edits: Vec::new(),
                    refusal_ru: Some(
                        "Отклонён план очистки устаревшей ревизии исходника (несовпадение SHA-256)."
                            .to_owned(),
                    ),
                };
            }
            tikzarium_extensions::tikz_cst::plan_clean_legacy_n1(&req.source, req.revision)
        }
        "span_replace" => {
            let (Some(start), Some(end), Some(repl)) =
                (req.start_byte, req.end_byte, req.replacement.as_deref())
            else {
                return tikzarium_extensions::tikz_cst::CstPatchPlan {
                    ok: false,
                    source_revision: req.revision,
                    before_sha256: crate::patch_engine::sha256_hex(&req.source),
                    edits: Vec::new(),
                    refusal_ru: Some(
                        "Для режима 'span_replace' требуются startByte, endByte и replacement."
                            .to_owned(),
                    ),
                };
            };
            tikzarium_extensions::tikz_cst::plan_span_replace(
                &req.source,
                req.revision,
                &req.expected_sha256,
                start,
                end,
                repl,
                req.description_ru
                    .as_deref()
                    .unwrap_or("Правка диапазона чистого TikZ"),
            )
        }
        other => tikzarium_extensions::tikz_cst::CstPatchPlan {
            ok: false,
            source_revision: req.revision,
            before_sha256: crate::patch_engine::sha256_hex(&req.source),
            edits: Vec::new(),
            refusal_ru: Some(format!(
                "Неизвестный режим патчера CST '{other}'. Допустимы 'clean_legacy_n1' и 'span_replace'."
            )),
        },
    }
}
