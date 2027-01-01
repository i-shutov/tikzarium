//! Мост между лексическим научным сканером `tikzarium-extensions` и Tauri v2 IPC.
//! Преобразует байтовые диапазоны UTF-8 в смещения UTF-16 для JS/CodeMirror,
//! опрашивает только разрешённые литеральные ключи без выдумывания значений по умолчанию
//! и планирует минимальные ревизионно-проверенные патчи CP09 / PGFPlots / TableTypeset.

use crate::patch_engine::sha256_hex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tikzarium_extensions::scientific_resources::{
    ScientificResourceKind, ScientificResourceReference, ScientificResourceScanRefusal,
    ScientificResourceStatus, scan_scientific_resources,
};
use tikzarium_extensions::scientific_scan::{
    EditRefusal, LiteralEditRequest, RecognitionConfidence, RecognizedInstance, ScanRefusal,
    ScientificKind, ScientificPropertyHelp, SourceView, literal_key_value, plan_literal_key_edit,
    scan_scientific_source, scientific_property_help_for_kind,
};

const AXIS_CANDIDATE_KEYS: &[&str] = &[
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
    "title",
    "xlabel",
    "ylabel",
    "grid",
    "legend pos",
    "mark",
    "color",
    "line width",
];

const ADD_PLOT_CANDIDATE_KEYS: &[&str] = &[
    "samples",
    "domain",
    "mark",
    "color",
    "line width",
    "only marks",
    "smooth",
    "thick",
    "dashed",
];

const NATIVE_PLOT_CANDIDATE_KEYS: &[&str] = &["samples"];

const DIMLINE_CANDIDATE_KEYS: &[&str] = &["extension start length", "extension end length"];

const TABLE_TYPESET_CANDIDATE_KEYS: &[&str] = &["columns"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificPropertyHelpDto {
    pub key: String,
    pub value_type: String,
    pub effect: String,
    pub editor_limit: String,
    pub example: String,
    pub package: String,
    pub verified_tex_default: String,
    pub manual_section: String,
}

impl From<ScientificPropertyHelp> for ScientificPropertyHelpDto {
    fn from(help: ScientificPropertyHelp) -> Self {
        Self {
            key: help.key.to_owned(),
            value_type: help.value_type.to_owned(),
            effect: help.effect.to_owned(),
            editor_limit: help.editor_limit.to_owned(),
            example: help.example.to_owned(),
            package: help.package.to_owned(),
            verified_tex_default: help.verified_tex_default.to_owned(),
            manual_section: help.manual_section.to_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificPropertyItemDto {
    pub key: String,
    pub current_value: String,
    pub help: Option<ScientificPropertyHelpDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificInstanceDto {
    pub index: usize,
    pub kind: String,
    pub kind_label_ru: String,
    pub confidence: String,
    pub parent_axis: Option<usize>,
    pub byte_start: usize,
    pub byte_end: usize,
    pub utf16_start: usize,
    pub utf16_end: usize,
    pub line_start: usize,
    pub line_end: usize,
    pub option_utf16_start: Option<usize>,
    pub option_utf16_end: Option<usize>,
    pub properties: Vec<ScientificPropertyItemDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificResourceDto {
    pub kind: String,
    pub path: String,
    pub line: usize,
    pub status: String,
    pub utf16_start: usize,
    pub utf16_end: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificScanResponseDto {
    pub ok: bool,
    pub revision: u64,
    pub source_sha256: String,
    pub refusal_code: Option<String>,
    pub refusal_ru: Option<String>,
    pub instances: Vec<ScientificInstanceDto>,
    pub resources: Vec<ScientificResourceDto>,
    pub resources_refusal_ru: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScientificLiteralPatchResponseDto {
    pub ok: bool,
    pub refusal_code: Option<String>,
    pub refusal_ru: Option<String>,
    pub source_revision: u64,
    pub before_sha256: String,
    pub byte_start: usize,
    pub byte_end: usize,
    pub utf16_start: usize,
    pub utf16_end: usize,
    pub expected_old: String,
    pub replacement: String,
    pub description_ru: String,
}

/// Переводит байтовое смещение UTF-8 в индекс кодовых единиц UTF-16 (JS/CodeMirror).
/// Безопасно ограничивает выход за пределы буфера и не паникует на невыровненной границе.
#[must_use]
pub fn byte_offset_to_utf16(source: &str, byte_offset: usize) -> usize {
    let clamped = byte_offset.min(source.len());
    if source.is_char_boundary(clamped) {
        return source[..clamped].chars().map(char::len_utf16).sum();
    }
    let mut utf16 = 0usize;
    for (idx, ch) in source.char_indices() {
        if idx >= clamped {
            break;
        }
        utf16 += ch.len_utf16();
    }
    utf16
}

/// Возвращает 1-основанный номер строки для байтового смещения UTF-8.
#[must_use]
pub fn byte_offset_to_line1(source: &str, byte_offset: usize) -> usize {
    let clamped = byte_offset.min(source.len());
    1 + source.as_bytes()[..clamped]
        .iter()
        .filter(|&&b| b == b'\n')
        .count()
}

struct OffsetMapper {
    positions: HashMap<usize, (usize, usize)>,
}

impl OffsetMapper {
    fn from_source(source: &str, mut offsets: Vec<usize>) -> Self {
        offsets.sort_unstable();
        offsets.dedup();

        let mut positions = HashMap::with_capacity(offsets.len());
        if offsets.is_empty() {
            return Self { positions };
        }

        let mut utf16 = 0usize;
        let mut line1 = 1usize;
        let mut target_idx = 0usize;

        for (byte_idx, ch) in source.char_indices() {
            while let Some(&target) = offsets.get(target_idx) {
                if target <= byte_idx {
                    positions.insert(target, (utf16, line1));
                    target_idx += 1;
                } else {
                    break;
                }
            }
            if target_idx >= offsets.len() {
                break;
            }
            utf16 += ch.len_utf16();
            if ch == '\n' {
                line1 += 1;
            }
        }

        while let Some(&target) = offsets.get(target_idx) {
            positions.insert(target, (utf16, line1));
            target_idx += 1;
        }

        Self { positions }
    }

    fn utf16_and_line1(&self, source: &str, byte_offset: usize) -> (usize, usize) {
        self.positions
            .get(&byte_offset)
            .copied()
            .unwrap_or_else(|| {
                (
                    byte_offset_to_utf16(source, byte_offset),
                    byte_offset_to_line1(source, byte_offset),
                )
            })
    }
}

fn kind_slug(kind: ScientificKind) -> &'static str {
    match kind {
        ScientificKind::Axis => "axis",
        ScientificKind::GroupPlot => "group_plot",
        ScientificKind::NextGroupPlot => "next_group_plot",
        ScientificKind::TableTypeset => "table_typeset",
        ScientificKind::AddPlot => "add_plot",
        ScientificKind::NativePlot => "native_plot",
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

fn kind_label_ru(kind: ScientificKind) -> &'static str {
    match kind {
        ScientificKind::Axis => "Ось PGFPlots (axis)",
        ScientificKind::GroupPlot => "Группа графиков (groupplot)",
        ScientificKind::NextGroupPlot => "Подграфик (nextgroupplot)",
        ScientificKind::TableTypeset => "Таблица данных (pgfplotstabletypeset)",
        ScientificKind::AddPlot => "График ряда (addplot)",
        ScientificKind::NativePlot => "Нативный график TikZ (plot)",
        ScientificKind::Draw => "Контур TikZ (draw)",
        ScientificKind::Path => "Путь TikZ (path)",
        ScientificKind::Fill => "Заливка TikZ (fill)",
        ScientificKind::Clip => "Отсечение TikZ (clip)",
        ScientificKind::Node => "Узел TikZ (node)",
        ScientificKind::Coordinate => "Координата TikZ (coordinate)",
        ScientificKind::Pic => "Шаблон TikZ (pic)",
        ScientificKind::Dimline => "Размерная линия (dimline)",
        ScientificKind::ForeachOpaque => "Цикл TikZ (foreach, непрозрачный)",
    }
}

fn confidence_slug(confidence: RecognitionConfidence) -> &'static str {
    match confidence {
        RecognitionConfidence::Lexical => "lexical",
        RecognitionConfidence::Opaque => "opaque",
    }
}

fn candidate_keys_for_kind(kind: ScientificKind) -> &'static [&'static str] {
    match kind {
        ScientificKind::Axis | ScientificKind::GroupPlot | ScientificKind::NextGroupPlot => {
            AXIS_CANDIDATE_KEYS
        }
        ScientificKind::AddPlot => ADD_PLOT_CANDIDATE_KEYS,
        ScientificKind::NativePlot => NATIVE_PLOT_CANDIDATE_KEYS,
        ScientificKind::Dimline => DIMLINE_CANDIDATE_KEYS,
        ScientificKind::TableTypeset => TABLE_TYPESET_CANDIDATE_KEYS,
        ScientificKind::Draw
        | ScientificKind::Path
        | ScientificKind::Fill
        | ScientificKind::Clip
        | ScientificKind::Node
        | ScientificKind::Coordinate
        | ScientificKind::Pic
        | ScientificKind::ForeachOpaque => &[],
    }
}

fn resource_kind_slug(kind: ScientificResourceKind) -> &'static str {
    match kind {
        ScientificResourceKind::TikzPlotFile => "tikz_plot_file",
        ScientificResourceKind::TexInput => "tex_input",
        ScientificResourceKind::TexInclude => "tex_include",
    }
}

fn resource_status_slug(status: ScientificResourceStatus) -> &'static str {
    match status {
        ScientificResourceStatus::UnresolvedLiteral => "unresolved_literal",
        ScientificResourceStatus::MacroContaining => "macro_containing",
    }
}

fn scan_refusal_code(refusal: &ScanRefusal) -> &'static str {
    match refusal {
        ScanRefusal::SourceTooLarge => "source_too_large",
        ScanRefusal::TooManyInstances => "too_many_instances",
        ScanRefusal::UnsupportedTeXControl => "unsupported_tex_control",
        ScanRefusal::UnbalancedSource => "unbalanced_source",
    }
}

fn scan_refusal_ru(refusal: &ScanRefusal) -> String {
    match refusal {
        ScanRefusal::SourceTooLarge => {
            "Исходный код превышает предельный размер ограниченного научного сканера.".to_owned()
        }
        ScanRefusal::TooManyInstances => {
            "Превышен лимит распознаваемых конструкций TikZ/PGFPlots в одном файле.".to_owned()
        }
        ScanRefusal::UnsupportedTeXControl => concat!(
            "Обнаружены непрозрачные или нерассмотренные управляющие команды TeX; ",
            "включён безопасный режим source-only.",
        )
        .to_owned(),
        ScanRefusal::UnbalancedSource => {
            "Несбалансированные или неподдерживаемые группы скобок/окружений в исходнике TikZ."
                .to_owned()
        }
    }
}

fn resource_refusal_ru(refusal: ScientificResourceScanRefusal) -> String {
    match refusal {
        ScientificResourceScanRefusal::SourceTooLarge => {
            "Исходный код превышает предельный размер сканера ресурсов.".to_owned()
        }
        ScientificResourceScanRefusal::TooManyReferences => {
            "Превышен лимит лексических ссылок на внешние ресурсы в одном файле.".to_owned()
        }
        ScientificResourceScanRefusal::MalformedReference => {
            "Некорректный или неоднозначный синтаксис ссылки на внешний ресурс.".to_owned()
        }
        ScientificResourceScanRefusal::UnbalancedSource => {
            "Несбалансированная или слишком глубокая вложенность групп при поиске ресурсов."
                .to_owned()
        }
    }
}

fn edit_refusal_code(refusal: &EditRefusal) -> &'static str {
    match refusal {
        EditRefusal::SourceConflict => "source_conflict",
        EditRefusal::Opaque => "opaque",
        EditRefusal::UnsupportedKey => "unsupported_key",
        EditRefusal::AmbiguousKey => "ambiguous_key",
        EditRefusal::InvalidLiteral => "invalid_literal",
    }
}

fn edit_refusal_ru(refusal: &EditRefusal, kind: ScientificKind, key: &str) -> String {
    match refusal {
        EditRefusal::SourceConflict => {
            "Конфликт ревизии или исходных байтов: ожидаемое значение в документе уже изменилось."
                .to_owned()
        }
        EditRefusal::Opaque => {
            let label = kind_label_ru(kind);
            format!(
                "Ключ «{key}» или конструкция {label} являются непрозрачными (OPAQUE) \
                 для визуальной правки."
            )
        }
        EditRefusal::UnsupportedKey => format!(
            "Ключ «{key}» не входит в проверенный литеральный редактор для {}.",
            kind_label_ru(kind)
        ),
        EditRefusal::AmbiguousKey => format!(
            "Ключ «{key}» задан в опциях более одного раза; неоднозначная правка отклонена."
        ),
        EditRefusal::InvalidLiteral => format!(
            "Новое значение для ключа «{key}» не соответствует безопасному литеральному домену."
        ),
    }
}

fn collect_instance_properties(
    view: SourceView<'_>,
    instance: &RecognizedInstance,
) -> Vec<ScientificPropertyItemDto> {
    let mut properties = Vec::new();
    for &key in candidate_keys_for_kind(instance.kind) {
        if let Ok(current_value) = literal_key_value(view, instance, key) {
            let help = scientific_property_help_for_kind(instance.kind, key)
                .map(ScientificPropertyHelpDto::from);
            properties.push(ScientificPropertyItemDto {
                key: key.to_owned(),
                current_value,
                help,
            });
        }
    }
    properties
}

fn map_resources(
    source: &str,
    raw_resources: &[ScientificResourceReference],
    mapper: &OffsetMapper,
) -> Vec<ScientificResourceDto> {
    raw_resources
        .iter()
        .map(|item| {
            let (utf16_start, _) = mapper.utf16_and_line1(source, item.path_range.start);
            let (utf16_end, _) = mapper.utf16_and_line1(source, item.path_range.end);
            ScientificResourceDto {
                kind: resource_kind_slug(item.kind).to_owned(),
                path: item.path.clone(),
                line: item.line,
                status: resource_status_slug(item.status).to_owned(),
                utf16_start,
                utf16_end,
            }
        })
        .collect()
}

/// Сканирует научный исходник `.tex`/`.tikz` через `tikzarium-extensions`
/// и возвращает DTO для инспектора и панели ресурсов без паник и мутации исходника.
#[must_use]
pub fn scan_scientific_source_dto(source: &str, revision: u64) -> ScientificScanResponseDto {
    let source_sha256 = sha256_hex(source);
    let view = SourceView {
        text: source,
        revision,
    };

    let (raw_resources, resources_refusal_ru) = match scan_scientific_resources(view) {
        Ok(items) => (items, None),
        Err(err) => (Vec::new(), Some(resource_refusal_ru(err))),
    };

    let recognized = match scan_scientific_source(view) {
        Ok(items) => items,
        Err(err) => {
            let mut offsets = Vec::with_capacity(raw_resources.len() * 2);
            for res in &raw_resources {
                offsets.push(res.path_range.start);
                offsets.push(res.path_range.end);
            }
            let mapper = OffsetMapper::from_source(source, offsets);
            let resources = map_resources(source, &raw_resources, &mapper);
            return ScientificScanResponseDto {
                ok: false,
                revision,
                source_sha256,
                refusal_code: Some(scan_refusal_code(&err).to_owned()),
                refusal_ru: Some(scan_refusal_ru(&err)),
                instances: Vec::new(),
                resources,
                resources_refusal_ru,
            };
        }
    };

    let mut offsets = Vec::with_capacity(recognized.len() * 4 + raw_resources.len() * 2);
    for inst in &recognized {
        offsets.push(inst.range.start);
        offsets.push(inst.range.end);
        if let Some(opt) = &inst.option_range {
            offsets.push(opt.start);
            offsets.push(opt.end);
        }
    }
    for res in &raw_resources {
        offsets.push(res.path_range.start);
        offsets.push(res.path_range.end);
    }
    let mapper = OffsetMapper::from_source(source, offsets);

    let resources = map_resources(source, &raw_resources, &mapper);
    let instances = recognized
        .iter()
        .enumerate()
        .map(|(index, inst)| {
            let (utf16_start, line_start) = mapper.utf16_and_line1(source, inst.range.start);
            let (utf16_end, line_end) = mapper.utf16_and_line1(source, inst.range.end);
            let (option_utf16_start, option_utf16_end) = match &inst.option_range {
                Some(opt) => (
                    Some(mapper.utf16_and_line1(source, opt.start).0),
                    Some(mapper.utf16_and_line1(source, opt.end).0),
                ),
                None => (None, None),
            };
            ScientificInstanceDto {
                index,
                kind: kind_slug(inst.kind).to_owned(),
                kind_label_ru: kind_label_ru(inst.kind).to_owned(),
                confidence: confidence_slug(inst.confidence).to_owned(),
                parent_axis: inst.parent_axis,
                byte_start: inst.range.start,
                byte_end: inst.range.end,
                utf16_start,
                utf16_end,
                line_start,
                line_end,
                option_utf16_start,
                option_utf16_end,
                properties: collect_instance_properties(view, inst),
            }
        })
        .collect();

    ScientificScanResponseDto {
        ok: true,
        revision,
        source_sha256,
        refusal_code: None,
        refusal_ru: None,
        instances,
        resources,
        resources_refusal_ru,
    }
}

fn patch_refusal(
    revision: u64,
    before_sha256: String,
    code: &str,
    message_ru: String,
) -> ScientificLiteralPatchResponseDto {
    ScientificLiteralPatchResponseDto {
        ok: false,
        refusal_code: Some(code.to_owned()),
        refusal_ru: Some(message_ru),
        source_revision: revision,
        before_sha256,
        byte_start: 0,
        byte_end: 0,
        utf16_start: 0,
        utf16_end: 0,
        expected_old: String::new(),
        replacement: String::new(),
        description_ru: String::new(),
    }
}

/// Планирует минимальный ревизионно-проверенный `SourcePatch` для литерального ключа
/// распознанной конструкции и возвращает точные UTF-8 и UTF-16 диапазоны.
#[must_use]
pub fn plan_scientific_literal_edit_dto(
    source: &str,
    revision: u64,
    instance_index: usize,
    key: &str,
    expected_old: &str,
    replacement: &str,
) -> ScientificLiteralPatchResponseDto {
    let before_sha256 = sha256_hex(source);
    let view = SourceView {
        text: source,
        revision,
    };

    let instances = match scan_scientific_source(view) {
        Ok(items) => items,
        Err(err) => {
            return patch_refusal(
                revision,
                before_sha256,
                scan_refusal_code(&err),
                scan_refusal_ru(&err),
            );
        }
    };

    let Some(instance) = instances.get(instance_index) else {
        return patch_refusal(
            revision,
            before_sha256,
            "instance_out_of_range",
            format!(
                "Экземпляр с индексом {instance_index} не найден (распознано: {}).",
                instances.len()
            ),
        );
    };

    let patch = match plan_literal_key_edit(LiteralEditRequest {
        view,
        instance,
        key,
        expected_old,
        replacement,
    }) {
        Ok(patch) => patch,
        Err(err) => {
            return patch_refusal(
                revision,
                before_sha256,
                edit_refusal_code(&err),
                edit_refusal_ru(&err, instance.kind, key),
            );
        }
    };

    let utf16_start = byte_offset_to_utf16(source, patch.range.start);
    let utf16_end = byte_offset_to_utf16(source, patch.range.end);
    let description_ru = format!(
        "Правка {}: {} ({} → {})",
        kind_label_ru(instance.kind),
        key,
        expected_old,
        replacement
    );

    ScientificLiteralPatchResponseDto {
        ok: true,
        refusal_code: None,
        refusal_ru: None,
        source_revision: patch.source_revision,
        before_sha256,
        byte_start: patch.range.start,
        byte_end: patch.range.end,
        utf16_start,
        utf16_end,
        expected_old: patch.expected_old,
        replacement: patch.replacement,
        description_ru,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::patch_engine::{LineEndingPolicy, SourcePatchSpan, apply_checked_source_patch};

    const SURFACE_GAUSSIAN: &str =
        include_str!("../../../../roadmap/AI_TIKZ_SKILLS_2026-11-10/examples/surface-gaussian.tex");
    const PARAMETRIC_HELIX: &str =
        include_str!("../../../../roadmap/AI_TIKZ_SKILLS_2026-11-10/examples/parametric-helix.tex");
    const GROUP_PLOTS: &str =
        include_str!("../../../../roadmap/AI_TIKZ_SKILLS_2026-11-10/examples/group-plots.tex");
    const TABLE_DERIVED_COLUMN: &str = include_str!(
        "../../../../roadmap/AI_TIKZ_SKILLS_2026-11-10/examples/table-derived-column.tex"
    );
    const SV040: &str = include_str!(
        "../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-040/figure.tex"
    );
    const SV035: &str = include_str!(
        "../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-035/figure.tex"
    );
    const AK_F14_3: &str = include_str!(
        "../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F14_3/figure.tex"
    );

    fn utf16_slice(source: &str, start: usize, end: usize) -> String {
        let units: Vec<u16> = source.encode_utf16().collect();
        String::from_utf16(&units[start..end]).unwrap()
    }

    fn prop_value<'a>(inst: &'a ScientificInstanceDto, key: &str) -> Option<&'a str> {
        inst.properties
            .iter()
            .find(|p| p.key == key)
            .map(|p| p.current_value.as_str())
    }

    fn assert_roundtrip_patch(
        source: &str,
        revision: u64,
        instance_index: usize,
        key: &str,
        expected_old: &str,
        replacement: &str,
        expected_next_substring: &str,
    ) {
        let plan = plan_scientific_literal_edit_dto(
            source,
            revision,
            instance_index,
            key,
            expected_old,
            replacement,
        );
        assert!(plan.ok, "expected ok patch, got: {:?}", plan.refusal_ru);
        assert_eq!(plan.source_revision, revision);
        assert_eq!(plan.before_sha256, sha256_hex(source));
        assert_eq!(&source[plan.byte_start..plan.byte_end], plan.expected_old);
        assert_eq!(
            utf16_slice(source, plan.utf16_start, plan.utf16_end),
            plan.expected_old
        );

        let span = SourcePatchSpan {
            start_offset: plan.utf16_start,
            end_offset: plan.utf16_end,
            replacement: plan.replacement.clone(),
            description_ru: plan.description_ru.clone(),
            line_ending_policy: LineEndingPolicy::Exact,
            expected_text: Some(plan.expected_old.clone()),
        };
        let applied = apply_checked_source_patch(source, &span, Some(&plan.before_sha256));
        assert!(applied.ok, "apply failed: {:?}", applied.error_ru);
        assert!(applied.next_source.contains(expected_next_substring));

        let inverse = applied.inverse_patch.expect("inverse patch");
        let undone =
            apply_checked_source_patch(&applied.next_source, &inverse, Some(&applied.after_digest));
        assert!(undone.ok, "undo failed: {:?}", undone.error_ru);
        assert_eq!(undone.next_source.as_bytes(), source.as_bytes());
    }

    #[test]
    fn sv035_dimline_cp09_fields_keep_distinct_same_line_owners() {
        let source = format!("% Штрих 🔬\r\n{}", SV035.replace('\n', "\r\n"));
        let scan = scan_scientific_source_dto(&source, 11);
        assert!(scan.ok);
        let dimensions: Vec<_> = scan
            .instances
            .iter()
            .filter(|item| item.kind == "dimline")
            .collect();
        assert_eq!(dimensions.len(), 2);
        let first = dimensions[0];
        assert_eq!(first.line_end, first.line_start + 1);
        assert_eq!(first.properties.len(), 2);
        for key in DIMLINE_CANDIDATE_KEYS {
            assert_eq!(prop_value(first, key), Some("-0.07"));
            assert_roundtrip_patch(
                &source,
                11,
                first.index,
                key,
                "-0.07",
                "-0.27",
                &format!("{key}=-0.27"),
            );
        }
        for property in &first.properties {
            let help = property.help.as_ref().unwrap();
            assert_eq!(help.package, "tikz-dimline");
            assert_eq!(help.verified_tex_default, "UNKNOWN");
        }

        let same_line = source
            .replace("]\r\n  {(", "] {(")
            .replace(";\r\n\\dimline", "; \\dimline")
            .replace("extension end length=-0.5", "extension end length=-0.07");
        let scan = scan_scientific_source_dto(&same_line, 12);
        let dimensions: Vec<_> = scan
            .instances
            .iter()
            .filter(|item| item.kind == "dimline")
            .collect();
        assert_eq!(dimensions.len(), 2);
        assert_eq!(dimensions[0].line_start, dimensions[1].line_start);
        assert_ne!(dimensions[0].index, dimensions[1].index);
        let plan = plan_scientific_literal_edit_dto(
            &same_line,
            12,
            dimensions[1].index,
            "extension end length",
            "-0.07",
            "-0.27",
        );
        assert!(plan.ok, "{:?}", plan.refusal_ru);
        assert!(
            plan.byte_start >= dimensions[1].byte_start && plan.byte_end <= dimensions[1].byte_end
        );
    }

    #[test]
    fn sv035_dimline_cp09_refuses_inactive_and_redefined_lengths() {
        let preceding_draw = r"\draw (0,-3) -- (0,3);";
        let end_picture = r"\end{tikzpicture}";
        let commented = SV035
            .replace(
                r"\usepackage{tikz-dimline}",
                "\\usepackage{tikz-dimline}\n\\usepackage{comment}",
            )
            .replace(
                preceding_draw,
                &format!("\\begin{{comment}}\n{preceding_draw}"),
            )
            .replace(end_picture, &format!("\\end{{comment}}\n{end_picture}"));
        let macro_argument = SV035
            .replace(
                preceding_draw,
                &format!("\\def\\eat#1\\EndEat{{}}\n\\eat\n{preceding_draw}"),
            )
            .replace(end_picture, &format!("\\EndEat\n{end_picture}"));
        let redefined_scope = SV035.replace(
            r"\begin{document}",
            "\\pgfkeys{/dimline/extension start length/.code={}}\n\\begin{document}",
        );
        let unknown_path_macro = SV035.replace(
            preceding_draw,
            &format!("\\draw \\unknown;\n{preceding_draw}"),
        );
        let package_line = r"\usepackage{tikz-dimline}";
        let local_package = SV035.replace(
            package_line,
            &format!("{package_line}\n\\usepackage{{paper-dimensions}}"),
        );
        let local_library = SV035.replace(
            package_line,
            &format!("{package_line}\n\\usetikzlibrary{{paper-dimensions}}"),
        );
        for source in [
            commented,
            macro_argument,
            redefined_scope,
            unknown_path_macro,
            local_package,
            local_library,
        ] {
            let scan = scan_scientific_source_dto(&source, 11);
            assert!(scan.ok);
            let first = scan
                .instances
                .iter()
                .find(|item| item.kind == "dimline")
                .unwrap();
            assert!(first.properties.is_empty());
            assert_eq!(first.confidence, "opaque");
            let attempted = plan_scientific_literal_edit_dto(
                &source,
                11,
                first.index,
                "extension start length",
                "-0.07",
                "-0.27",
            );
            assert_eq!(attempted.refusal_code.as_deref(), Some("opaque"));
        }
    }

    #[test]
    fn at4_surface_gaussian_scan_and_roundtrip_patch() {
        let scan = scan_scientific_source_dto(SURFACE_GAUSSIAN, 10);
        assert!(scan.ok);
        assert_eq!(scan.instances.len(), 2);
        assert_eq!(scan.instances[0].kind, "axis");
        assert_eq!(prop_value(&scan.instances[0], "width"), Some("10cm"));
        assert_eq!(prop_value(&scan.instances[0], "height"), Some("6cm"));
        assert_eq!(scan.instances[1].kind, "add_plot");
        assert_eq!(scan.instances[1].parent_axis, Some(0));
        assert_eq!(prop_value(&scan.instances[1], "domain"), Some("-2:2"));
        assert_eq!(prop_value(&scan.instances[1], "samples"), Some("21"));
        assert_roundtrip_patch(SURFACE_GAUSSIAN, 10, 1, "samples", "21", "35", "samples=35");
    }

    #[test]
    fn at4_parametric_helix_scan_and_roundtrip_patch() {
        let scan = scan_scientific_source_dto(PARAMETRIC_HELIX, 11);
        assert!(scan.ok);
        assert_eq!(scan.instances.len(), 2);
        assert_eq!(scan.instances[0].kind, "axis");
        assert_eq!(prop_value(&scan.instances[0], "width"), Some("10cm"));
        assert_eq!(scan.instances[1].kind, "add_plot");
        assert_eq!(scan.instances[1].parent_axis, Some(0));
        assert_eq!(prop_value(&scan.instances[1], "domain"), Some("0:720"));
        assert_eq!(prop_value(&scan.instances[1], "samples"), Some("181"));
        assert_roundtrip_patch(
            PARAMETRIC_HELIX,
            11,
            1,
            "samples",
            "181",
            "240",
            "samples=240",
        );
    }

    #[test]
    fn at4_group_plots_scan_and_roundtrip_patch() {
        let scan = scan_scientific_source_dto(GROUP_PLOTS, 12);
        assert!(scan.ok);
        let kinds: Vec<&str> = scan.instances.iter().map(|i| i.kind.as_str()).collect();
        assert_eq!(
            kinds,
            [
                "group_plot",
                "next_group_plot",
                "add_plot",
                "next_group_plot",
                "add_plot"
            ]
        );
        assert_eq!(scan.instances[1].parent_axis, Some(0));
        assert_eq!(scan.instances[2].parent_axis, Some(1));
        assert_eq!(scan.instances[3].parent_axis, Some(0));
        assert_eq!(scan.instances[4].parent_axis, Some(3));
        assert_eq!(prop_value(&scan.instances[0], "width"), Some("6cm"));
        assert_eq!(prop_value(&scan.instances[0], "height"), Some("5cm"));
        assert_eq!(prop_value(&scan.instances[2], "samples"), Some("101"));
        assert_roundtrip_patch(GROUP_PLOTS, 12, 0, "width", "6cm", "7cm", "width=7cm");
    }

    #[test]
    fn at4_table_derived_column_scan_and_roundtrip_patch() {
        let scan = scan_scientific_source_dto(TABLE_DERIVED_COLUMN, 13);
        assert!(scan.ok);
        assert_eq!(scan.instances.len(), 1);
        assert_eq!(scan.instances[0].kind, "table_typeset");
        assert_eq!(scan.instances[0].parent_axis, None);
        assert_eq!(
            prop_value(&scan.instances[0], "columns"),
            Some("{x,y,model}")
        );
        assert_roundtrip_patch(
            TABLE_DERIVED_COLUMN,
            13,
            0,
            "columns",
            "{x,y,model}",
            "{x,model,y}",
            "columns={x,model,y}",
        );
    }

    #[test]
    fn sci142_sv040_and_ak_f14_3_scan_instances_and_resources() {
        let sv = scan_scientific_source_dto(SV040, 20);
        assert!(sv.ok);
        assert!(sv.resources.is_empty());
        assert!(sv.resources_refusal_ru.is_none());
        let native_idx = sv
            .instances
            .iter()
            .position(|inst| inst.kind == "native_plot")
            .expect("SV-040 native_plot");
        assert_eq!(prop_value(&sv.instances[native_idx], "samples"), Some("50"));
        assert_roundtrip_patch(SV040, 20, native_idx, "samples", "50", "80", "samples=80");

        let f14 = scan_scientific_source_dto(AK_F14_3, 21);
        assert!(f14.ok);
        assert!(f14.instances.iter().any(|i| i.kind == "draw"));
        assert!(f14.instances.iter().any(|i| i.kind == "node"));
        assert_eq!(f14.resources.len(), 3);
        for (idx, expected_suffix) in [
            (0usize, r"\datadir/F14_3_left.dat"),
            (1usize, r"\datadir/F14_3_middle.dat"),
            (2usize, r"\datadir/F14_3_right.dat"),
        ] {
            let res = &f14.resources[idx];
            assert_eq!(res.kind, "tikz_plot_file");
            assert_eq!(res.status, "macro_containing");
            assert_eq!(res.path, expected_suffix);
            assert_eq!(res.line, 23 + idx);
            assert_eq!(
                utf16_slice(AK_F14_3, res.utf16_start, res.utf16_end),
                res.path
            );
        }
    }

    #[test]
    fn multibyte_cyrillic_math_emoji_utf16_offsets_differ_from_bytes_and_patch_cleanly() {
        let source = concat!(
            "% Оптическая схема α² 🔬\n",
            "\\begin{tikzpicture}\n",
            "\\begin{axis}[width=8cm]\n",
            "\\addplot[samples=21]{x^2};\n",
            "\\end{axis}\n",
            "\\end{tikzpicture}\n",
        );
        let scan = scan_scientific_source_dto(source, 5);
        assert!(scan.ok);
        assert_eq!(scan.instances.len(), 2);
        let addplot = &scan.instances[1];
        assert_eq!(addplot.kind, "add_plot");
        assert_eq!(addplot.line_start, 4);
        assert_eq!(addplot.line_end, 4);
        assert!(addplot.utf16_start < addplot.byte_start);
        assert_eq!(
            utf16_slice(source, addplot.utf16_start, addplot.utf16_end),
            &source[addplot.byte_start..addplot.byte_end]
        );
        let opt_start = addplot.option_utf16_start.expect("option utf16 start");
        let opt_end = addplot.option_utf16_end.expect("option utf16 end");
        assert_eq!(utf16_slice(source, opt_start, opt_end), "samples=21");

        let plan = plan_scientific_literal_edit_dto(source, 5, 1, "samples", "21", "42");
        assert!(plan.ok);
        assert!(plan.utf16_start < plan.byte_start);
        assert_eq!(&source[plan.byte_start..plan.byte_end], "21");
        assert_eq!(utf16_slice(source, plan.utf16_start, plan.utf16_end), "21");
        assert_roundtrip_patch(source, 5, 1, "samples", "21", "42", "samples=42");

        // Direct boundary checks for emoji surrogate pairs (4 UTF-8 bytes == 2 UTF-16 units)
        let line2_byte = source.find("\\begin{tikzpicture}").unwrap();
        assert_eq!(byte_offset_to_line1(source, line2_byte), 2);
        let expected_utf16 = "% Оптическая схема α² 🔬\n".encode_utf16().count();
        assert_eq!(byte_offset_to_utf16(source, line2_byte), expected_utf16);
        assert_ne!(line2_byte, expected_utf16);
    }

    #[test]
    fn negative_refusals_are_structured_and_fail_closed() {
        let source = concat!(
            "\\begin{tikzpicture}\n",
            "\\begin{axis}[width=8cm]\n",
            "\\addplot[samples=21]{x^2};\n",
            "\\end{axis}\n",
            "\\end{tikzpicture}\n",
        );

        let out_of_range = plan_scientific_literal_edit_dto(source, 1, 99, "samples", "21", "42");
        assert!(!out_of_range.ok);
        assert_eq!(
            out_of_range.refusal_code.as_deref(),
            Some("instance_out_of_range")
        );

        let mismatch = plan_scientific_literal_edit_dto(source, 1, 1, "samples", "99", "42");
        assert!(!mismatch.ok);
        assert_eq!(mismatch.refusal_code.as_deref(), Some("source_conflict"));

        let unsupported = plan_scientific_literal_edit_dto(source, 1, 1, "columns", "21", "42");
        assert!(!unsupported.ok);
        assert_eq!(unsupported.refusal_code.as_deref(), Some("unsupported_key"));

        let invalid = plan_scientific_literal_edit_dto(source, 1, 1, "samples", "21", "99999");
        assert!(!invalid.ok);
        assert_eq!(invalid.refusal_code.as_deref(), Some("invalid_literal"));

        let macro_source = concat!(
            "\\begin{tikzpicture}\n",
            "\\begin{axis}[width=8cm]\n",
            "\\addplot[samples=\\mySamples]{x^2};\n",
            "\\end{axis}\n",
            "\\end{tikzpicture}\n",
        );
        let macro_scan = scan_scientific_source_dto(macro_source, 2);
        assert!(macro_scan.ok);
        assert_eq!(prop_value(&macro_scan.instances[1], "samples"), None);
        let macro_edit =
            plan_scientific_literal_edit_dto(macro_source, 2, 1, "samples", "\\mySamples", "42");
        assert!(!macro_edit.ok);
        assert_eq!(macro_edit.refusal_code.as_deref(), Some("invalid_literal"));

        let cd_source = concat!(
            "\\begin{tikzpicture}\n",
            "\\begin{axis}[.cd,width=8cm]\n",
            "\\addplot[samples=21]{x^2};\n",
            "\\end{axis}\n",
            "\\end{tikzpicture}\n",
        );
        let cd_scan = scan_scientific_source_dto(cd_source, 3);
        assert!(cd_scan.ok);
        assert_eq!(prop_value(&cd_scan.instances[0], "width"), None);
        let opaque_edit = plan_scientific_literal_edit_dto(cd_source, 3, 0, "width", "8cm", "9cm");
        assert!(!opaque_edit.ok);
        assert_eq!(opaque_edit.refusal_code.as_deref(), Some("opaque"));
    }
}
