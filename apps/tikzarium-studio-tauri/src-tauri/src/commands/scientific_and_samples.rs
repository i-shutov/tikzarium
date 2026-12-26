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

/// Converts a UTF-8 byte offset within `source` to a UTF-16 code-unit offset for JS/TS interop.
pub(super) fn utf8_byte_to_utf16(source: &str, byte_offset: usize) -> usize {
    let mut clamped = byte_offset.min(source.len());
    while clamped > 0 && !source.is_char_boundary(clamped) {
        clamped -= 1;
    }
    source[..clamped].encode_utf16().count()
}

/// Converts an exact UTF-16 code-unit boundary within `source` to a UTF-8 byte offset.
/// Returns `None` if `utf16_offset` lands inside a surrogate pair or beyond the end of `source`.
pub(super) fn utf16_to_utf8_byte(source: &str, utf16_offset: usize) -> Option<usize> {
    let mut acc_u16 = 0usize;
    for (byte_idx, ch) in source.char_indices() {
        if acc_u16 == utf16_offset {
            return Some(byte_idx);
        }
        if acc_u16 > utf16_offset {
            return None;
        }
        acc_u16 += ch.len_utf16();
    }
    if acc_u16 == utf16_offset {
        Some(source.len())
    } else {
        None
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CstSpanUtf16Dto {
    pub start: usize,
    pub end: usize,
    pub line_start: usize,
    pub line_end: usize,
}

impl CstSpanUtf16Dto {
    fn from_byte_span(source: &str, span: &tikzarium_extensions::tikz_cst::ByteSpan) -> Self {
        Self {
            start: utf8_byte_to_utf16(source, span.start),
            end: utf8_byte_to_utf16(source, span.end),
            line_start: span.line_start,
            line_end: span.line_end,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CstPreambleItemDto {
    pub id: usize,
    pub kind: String,
    pub span: CstSpanUtf16Dto,
    pub options_span: Option<CstSpanUtf16Dto>,
    pub arg_span: Option<CstSpanUtf16Dto>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CstStatementSummaryDto {
    pub id: usize,
    pub kind: String,
    pub span: CstSpanUtf16Dto,
    pub decidability: String,
    pub raw_command: String,
    pub legacy_n1_span: Option<CstSpanUtf16Dto>,
    pub children: Vec<CstStatementSummaryDto>,
}

fn convert_cst_statement(
    source: &str,
    stmt: &tikzarium_extensions::tikz_cst::TikzStatement,
) -> CstStatementSummaryDto {
    use tikzarium_extensions::tikz_cst::TikzStatementKind;
    let (kind, legacy_n1_span, children) = match &stmt.kind {
        TikzStatementKind::ScopeBlock { body, .. } => (
            "scope",
            None,
            body.iter()
                .map(|c| convert_cst_statement(source, c))
                .collect(),
        ),
        TikzStatementKind::LayerBlock { body, .. } => (
            "layer",
            None,
            body.iter()
                .map(|c| convert_cst_statement(source, c))
                .collect(),
        ),
        TikzStatementKind::ForeachBlock { .. } => ("foreach", None, Vec::new()),
        TikzStatementKind::TikzMathBlock { .. } => ("tikzmath", None, Vec::new()),
        TikzStatementKind::AxisBlock { .. } => ("axis", None, Vec::new()),
        TikzStatementKind::PathStatement { legacy_n1_span, .. } => (
            "path",
            legacy_n1_span
                .as_ref()
                .map(|s| CstSpanUtf16Dto::from_byte_span(source, s)),
            Vec::new(),
        ),
        TikzStatementKind::NodeStatement { legacy_n1_span, .. } => (
            "node",
            legacy_n1_span
                .as_ref()
                .map(|s| CstSpanUtf16Dto::from_byte_span(source, s)),
            Vec::new(),
        ),
        TikzStatementKind::PackageStatement { .. } => ("package", None, Vec::new()),
        TikzStatementKind::OpaqueSpanNode { .. } => ("opaque", None, Vec::new()),
        TikzStatementKind::RefusedControlNode { .. } => ("refused", None, Vec::new()),
    };
    let decidability = match stmt.decidability {
        tikzarium_extensions::tikz_cst::DecidabilityClass::ClassA => "class-a",
        tikzarium_extensions::tikz_cst::DecidabilityClass::ClassB => "class-b",
        tikzarium_extensions::tikz_cst::DecidabilityClass::ClassC => "class-c",
    };
    CstStatementSummaryDto {
        id: stmt.id,
        kind: kind.to_owned(),
        span: CstSpanUtf16Dto::from_byte_span(source, &stmt.span),
        decidability: decidability.to_owned(),
        raw_command: stmt.raw_command.clone(),
        legacy_n1_span,
        children,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CstPictureDto {
    pub id: usize,
    pub span: CstSpanUtf16Dto,
    pub options_span: Option<CstSpanUtf16Dto>,
    pub statements: Vec<CstStatementSummaryDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CstDocumentDto {
    pub revision: u64,
    pub source_sha256: String,
    pub byte_len: usize,
    pub utf16_len: usize,
    pub line_ending: String,
    pub preamble: Vec<CstPreambleItemDto>,
    pub pictures: Vec<CstPictureDto>,
    pub opaque_count: usize,
    pub refused_count: usize,
    pub legacy_n1_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParseTikzCstResponseDto {
    pub ok: bool,
    pub document: Option<CstDocumentDto>,
    pub error_ru: Option<String>,
}

/// Lossless multi-line Clean-TikZ CST parser (`ARCH-API-01`, `TS-1`), returning camelCase UTF-16 spans.
#[tauri::command]
pub fn tz_parse_tikz_cst(source: String, revision: u64) -> ParseTikzCstResponseDto {
    match tikzarium_extensions::tikz_cst::parse_tikz_cst(&source, revision) {
        Ok(doc) => ParseTikzCstResponseDto {
            ok: true,
            document: Some(CstDocumentDto {
                revision: doc.revision,
                source_sha256: doc.source_sha256,
                byte_len: doc.byte_len,
                utf16_len: source.encode_utf16().count(),
                line_ending: doc.line_ending,
                preamble: doc
                    .preamble
                    .iter()
                    .map(|item| CstPreambleItemDto {
                        id: item.id,
                        kind: format!("{:?}", item.kind),
                        span: CstSpanUtf16Dto::from_byte_span(&source, &item.span),
                        options_span: item
                            .options_span
                            .as_ref()
                            .map(|s| CstSpanUtf16Dto::from_byte_span(&source, s)),
                        arg_span: item
                            .arg_span
                            .as_ref()
                            .map(|s| CstSpanUtf16Dto::from_byte_span(&source, s)),
                        name: item.name.clone(),
                    })
                    .collect(),
                pictures: doc
                    .pictures
                    .iter()
                    .map(|pic| CstPictureDto {
                        id: pic.id,
                        span: CstSpanUtf16Dto::from_byte_span(&source, &pic.span),
                        options_span: pic
                            .options_span
                            .as_ref()
                            .map(|s| CstSpanUtf16Dto::from_byte_span(&source, s)),
                        statements: pic
                            .statements
                            .iter()
                            .map(|s| convert_cst_statement(&source, s))
                            .collect(),
                    })
                    .collect(),
                opaque_count: doc.opaque_count,
                refused_count: doc.refused_count,
                legacy_n1_count: doc.legacy_n1_count,
            }),
            error_ru: None,
        },
        Err(err) => ParseTikzCstResponseDto {
            ok: false,
            document: None,
            error_ru: Some(err.to_string()),
        },
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CstPatchEditDto {
    pub start_offset: usize,
    pub end_offset: usize,
    pub start_byte: usize,
    pub end_byte: usize,
    pub expected_old: String,
    pub replacement: String,
    pub description_ru: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CstPatchPlanDto {
    pub ok: bool,
    pub source_revision: u64,
    pub before_sha256: String,
    pub edits: Vec<CstPatchEditDto>,
    pub refusal_ru: Option<String>,
}

fn convert_patch_plan(
    source: &str,
    plan: tikzarium_extensions::tikz_cst::CstPatchPlan,
) -> CstPatchPlanDto {
    CstPatchPlanDto {
        ok: plan.ok,
        source_revision: plan.source_revision,
        before_sha256: plan.before_sha256,
        edits: plan
            .edits
            .into_iter()
            .map(|e| CstPatchEditDto {
                start_offset: utf8_byte_to_utf16(source, e.start_byte),
                end_offset: utf8_byte_to_utf16(source, e.end_byte),
                start_byte: e.start_byte,
                end_byte: e.end_byte,
                expected_old: e.expected_old,
                replacement: e.replacement,
                description_ru: e.description_ru,
            })
            .collect(),
        refusal_ru: plan.refusal_ru,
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
    pub start_offset: Option<usize>,
    #[serde(default)]
    pub end_offset: Option<usize>,
    #[serde(default)]
    pub replacement: Option<String>,
    #[serde(default)]
    pub description_ru: Option<String>,
}

/// Plans either a checked span replacement (UTF-8 byte or UTF-16 offset) or legacy `% tikzarium:n1:` cleanup.
#[tauri::command]
pub fn tz_plan_tikz_constraint_patch(req: PlanTikzConstraintPatchRequest) -> CstPatchPlanDto {
    let plan = match req.mode.as_str() {
        "clean_legacy_n1" => {
            let live_sha = crate::patch_engine::sha256_hex(&req.source);
            if !req.expected_sha256.is_empty() && req.expected_sha256 != live_sha {
                tikzarium_extensions::tikz_cst::CstPatchPlan {
                    ok: false,
                    source_revision: req.revision,
                    before_sha256: live_sha,
                    edits: Vec::new(),
                    refusal_ru: Some(
                        "Отклонён план очистки устаревшей ревизии исходника (несовпадение SHA-256)."
                            .to_owned(),
                    ),
                }
            } else {
                tikzarium_extensions::tikz_cst::plan_clean_legacy_n1(&req.source, req.revision)
            }
        }
        "span_replace" => {
            let start_byte = match req.start_byte {
                Some(b) => Some(b),
                None => match req.start_offset {
                    Some(u) => match utf16_to_utf8_byte(&req.source, u) {
                        Some(b) => Some(b),
                        None => {
                            return CstPatchPlanDto {
                                ok: false,
                                source_revision: req.revision,
                                before_sha256: crate::patch_engine::sha256_hex(&req.source),
                                edits: Vec::new(),
                                refusal_ru: Some(
                                    "Отклонён span_replace: startOffset попадает внутрь суррогатной пары UTF-16 или выходит за границы документа."
                                        .to_owned(),
                                ),
                            };
                        }
                    },
                    None => None,
                },
            };
            let end_byte = match req.end_byte {
                Some(b) => Some(b),
                None => match req.end_offset {
                    Some(u) => match utf16_to_utf8_byte(&req.source, u) {
                        Some(b) => Some(b),
                        None => {
                            return CstPatchPlanDto {
                                ok: false,
                                source_revision: req.revision,
                                before_sha256: crate::patch_engine::sha256_hex(&req.source),
                                edits: Vec::new(),
                                refusal_ru: Some(
                                    "Отклонён span_replace: endOffset попадает внутрь суррогатной пары UTF-16 или выходит за границы документа."
                                        .to_owned(),
                                ),
                            };
                        }
                    },
                    None => None,
                },
            };
            let (Some(start), Some(end), Some(repl)) =
                (start_byte, end_byte, req.replacement.as_deref())
            else {
                return CstPatchPlanDto {
                    ok: false,
                    source_revision: req.revision,
                    before_sha256: crate::patch_engine::sha256_hex(&req.source),
                    edits: Vec::new(),
                    refusal_ru: Some(
                        "Для режима 'span_replace' требуются startOffset/startByte, endOffset/endByte и replacement."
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
    };
    convert_patch_plan(&req.source, plan)
}

#[cfg(test)]
mod cst_ipc_tests {
    use super::*;

    #[test]
    fn cst_ipc_returns_utf16_offsets_for_cyrillic_text() {
        let src = "\\begin{tikzpicture}\n  \\node {Привет мир}; % tikzarium:n1:abcd\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}\n";
        let resp = tz_parse_tikz_cst(src.to_owned(), 7);
        assert!(resp.ok, "expected ok CST parse: {:?}", resp.error_ru);
        let doc = resp.document.unwrap();
        assert_eq!(doc.revision, 7);
        assert_eq!(doc.utf16_len, src.encode_utf16().count());
        assert_ne!(
            doc.byte_len, doc.utf16_len,
            "Cyrillic must make UTF-8 != UTF-16"
        );
        let draw = &doc.pictures[0].statements[1];
        let u16_units: Vec<u16> = src.encode_utf16().collect();
        let sliced = String::from_utf16(&u16_units[draw.span.start..draw.span.end]).unwrap();
        assert_eq!(sliced, "\\draw (0,0) -- (1,1);");

        let sha = crate::patch_engine::sha256_hex(src);
        let start_u16 = draw.span.start;
        let end_u16 = draw.span.end;
        let plan = tz_plan_tikz_constraint_patch(PlanTikzConstraintPatchRequest {
            source: src.to_owned(),
            revision: 7,
            expected_sha256: sha,
            mode: "span_replace".to_owned(),
            start_byte: None,
            end_byte: None,
            start_offset: Some(start_u16),
            end_offset: Some(end_u16),
            replacement: Some("\\draw[thick] (0,0) -- (2,1);".to_owned()),
            description_ru: Some("Тест UTF-16".to_owned()),
        });
        assert!(plan.ok, "expected ok span_replace: {:?}", plan.refusal_ru);
        assert_eq!(plan.edits[0].expected_old, "\\draw (0,0) -- (1,1);");
        assert_eq!(plan.edits[0].start_offset, start_u16);
        assert_eq!(plan.edits[0].end_offset, end_u16);
    }

    #[test]
    fn utf16_span_replace_refuses_mid_surrogate_and_oob_offsets() {
        let src = "a😀b"; // UTF-16 units: 'a'=0, '😀'=1..3, 'b'=3, len=4
        assert_eq!(utf16_to_utf8_byte(src, 0), Some(0));
        assert_eq!(utf16_to_utf8_byte(src, 1), Some(1));
        assert_eq!(utf16_to_utf8_byte(src, 2), None); // mid-surrogate
        assert_eq!(utf16_to_utf8_byte(src, 3), Some(5));
        assert_eq!(utf16_to_utf8_byte(src, 4), Some(6));
        assert_eq!(utf16_to_utf8_byte(src, 5), None); // out-of-range

        let sha = crate::patch_engine::sha256_hex(src);
        let mid_surrogate = tz_plan_tikz_constraint_patch(PlanTikzConstraintPatchRequest {
            source: src.to_owned(),
            revision: 1,
            expected_sha256: sha.clone(),
            mode: "span_replace".to_owned(),
            start_byte: None,
            end_byte: None,
            start_offset: Some(2),
            end_offset: Some(3),
            replacement: Some("x".to_owned()),
            description_ru: None,
        });
        assert!(!mid_surrogate.ok);
        assert!(mid_surrogate.refusal_ru.is_some());

        let oob = tz_plan_tikz_constraint_patch(PlanTikzConstraintPatchRequest {
            source: src.to_owned(),
            revision: 1,
            expected_sha256: sha,
            mode: "span_replace".to_owned(),
            start_byte: None,
            end_byte: None,
            start_offset: Some(0),
            end_offset: Some(99),
            replacement: Some("x".to_owned()),
            description_ru: None,
        });
        assert!(!oob.ok);
        assert!(oob.refusal_ru.is_some());
    }
}
