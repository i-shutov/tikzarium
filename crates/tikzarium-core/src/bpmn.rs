//! Pure-Rust zero-dependency OMG BPMN 2.0 XML parser, semantic validator,
//! audited SVG renderer, and standalone XeLaTeX/TikZ exporter (`ST-BPMN` / Phase `Ф3`).
//!
//! Explicitly NOT a BPMN execution engine. Rejects XXE (`<!DOCTYPE` / `<!ENTITY`)
//! before scanning and leaves unknown `extensionElements` (`camunda:*`, `zeebe:*`)
//! intact during parsing/validation.

use crate::{fonts::tex_escape_plain_text, publication_export::audit_safe_publication_svg};
use std::collections::{HashMap, HashSet};

pub const MAX_BPMN_XML_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BpmnDiagnosticSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BpmnDiagnostic {
    pub code: &'static str,
    pub severity: BpmnDiagnosticSeverity,
    pub element_id: Option<String>,
    pub line: usize,
    pub message_ru: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BpmnNode {
    pub id: String,
    pub tag: String,
    pub name: String,
    pub process_id: Option<String>,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BpmnFlow {
    pub id: String,
    pub is_message: bool,
    pub source_ref: String,
    pub target_ref: String,
    pub name: String,
    pub condition: Option<String>,
    pub process_id: Option<String>,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BpmnParticipant {
    pub id: String,
    pub name: String,
    pub process_ref: String,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BpmnBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BpmnParsedModel {
    pub participants: Vec<BpmnParticipant>,
    pub processes: Vec<String>,
    pub nodes: Vec<BpmnNode>,
    pub flows: Vec<BpmnFlow>,
    pub shapes: HashMap<String, BpmnBounds>,
    pub extension_elements_count: usize,
    pub diagnostics: Vec<BpmnDiagnostic>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BpmnValidationReport {
    pub ok: bool,
    pub node_count: usize,
    pub flow_count: usize,
    pub participant_count: usize,
    pub extension_elements_count: usize,
    pub diagnostics: Vec<BpmnDiagnostic>,
}

fn local_name(raw_tag: &str) -> &str {
    raw_tag.split(':').next_back().unwrap_or(raw_tag)
}

fn unescape_xml(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn escape_xml_attr(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn extract_attr(attrs: &str, wanted: &str) -> Option<String> {
    let bytes = attrs.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let name_start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' {
            i += 1;
        }
        let name = &attrs[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            break;
        }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let quote = bytes[i];
        if quote != b'"' && quote != b'\'' {
            break;
        }
        i += 1;
        let val_start = i;
        while i < bytes.len() && bytes[i] != quote {
            i += 1;
        }
        let val = &attrs[val_start..i];
        if i < bytes.len() {
            i += 1;
        }
        if name == wanted {
            return Some(unescape_xml(val));
        }
    }
    None
}

fn is_bpmn_node_tag(tag: &str) -> bool {
    matches!(
        tag,
        "startEvent"
            | "intermediateCatchEvent"
            | "intermediateThrowEvent"
            | "boundaryEvent"
            | "endEvent"
            | "task"
            | "userTask"
            | "serviceTask"
            | "scriptTask"
            | "subProcess"
            | "exclusiveGateway"
            | "parallelGateway"
            | "inclusiveGateway"
            | "eventBasedGateway"
            | "textAnnotation"
    )
}

fn line_number_at(source: &str, byte_idx: usize) -> usize {
    source[..byte_idx.min(source.len())]
        .bytes()
        .filter(|&b| b == b'\n')
        .count()
        + 1
}

fn is_valid_xml_tag_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
}

fn find_tag_close(source: &str, start_after_lt: usize) -> Option<usize> {
    let bytes = source.as_bytes();
    let mut i = start_after_lt;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == q {
                quote = None;
            }
        } else if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b'<' {
            return None;
        } else if b == b'>' {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn push_malformed(model: &mut BpmnParsedModel, line: usize, message_ru: impl Into<String>) {
    model.diagnostics.push(BpmnDiagnostic {
        code: "BPMN-XML-MALFORMED",
        severity: BpmnDiagnosticSeverity::Error,
        element_id: None,
        line,
        message_ru: message_ru.into(),
    });
}

/// Parse and semantically validate OMG BPMN 2.0 XML without modifying source bytes.
#[must_use]
pub fn parse_and_validate_bpmn_xml(source: &str) -> BpmnParsedModel {
    let mut model = BpmnParsedModel {
        participants: Vec::new(),
        processes: Vec::new(),
        nodes: Vec::new(),
        flows: Vec::new(),
        shapes: HashMap::new(),
        extension_elements_count: 0,
        diagnostics: Vec::new(),
    };

    if source.len() > MAX_BPMN_XML_BYTES {
        model.diagnostics.push(BpmnDiagnostic {
            code: "BPMN-SIZE-LIMIT",
            severity: BpmnDiagnosticSeverity::Error,
            element_id: None,
            line: 1,
            message_ru: format!(
                "Размер BPMN XML превышает лимит {} байт.",
                MAX_BPMN_XML_BYTES
            ),
        });
        return model;
    }

    let upper = source.to_ascii_uppercase();
    if let Some(pos) = upper.find("<!DOCTYPE").or_else(|| upper.find("<!ENTITY")) {
        model.diagnostics.push(BpmnDiagnostic {
            code: "BPMN-XXE-DOCTYPE",
            severity: BpmnDiagnosticSeverity::Error,
            element_id: None,
            line: line_number_at(source, pos),
            message_ru: "Запрещённые объявления <!DOCTYPE/<!ENTITY отклонены защитой от XXE."
                .to_owned(),
        });
        return model;
    }

    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut process_stack: Vec<String> = Vec::new();
    let mut open_tag_stack: Vec<(String, usize)> = Vec::new();
    let mut root_definitions_count = 0usize;
    let mut root_closed = false;
    let mut halted_malformed = false;
    let mut current_shape_elem: Option<String> = None;
    let mut current_flow_idx: Option<usize> = None;
    let mut in_extension_depth = 0usize;

    let bytes = source.as_bytes();
    let mut i = 0usize;
    let mut current_line = 1usize;
    let mut line_cursor = 0usize;
    while i < bytes.len() {
        let Some(rel_lt) = source[i..].find('<') else {
            if open_tag_stack.is_empty() && !source[i..].trim().is_empty() {
                push_malformed(
                    &mut model,
                    line_number_at(source, i),
                    "Посторонний текст после закрытия корневого элемента BPMN XML.",
                );
                halted_malformed = true;
            }
            break;
        };
        let lt = i + rel_lt;
        if open_tag_stack.is_empty() && !source[i..lt].trim().is_empty() {
            push_malformed(
                &mut model,
                line_number_at(source, i),
                "Посторонний текст вне корневого элемента BPMN XML.",
            );
            halted_malformed = true;
            break;
        }
        current_line += bytes[line_cursor..lt]
            .iter()
            .filter(|&&b| b == b'\n')
            .count();
        line_cursor = lt;
        if source[lt..].starts_with("<!--") {
            if let Some(rel_end) = source[lt + 4..].find("-->") {
                i = lt + 4 + rel_end + 3;
                continue;
            }
            push_malformed(
                &mut model,
                current_line,
                "Незакрытый XML-комментарий (<!-- ... -->).",
            );
            halted_malformed = true;
            break;
        }
        if source[lt..].starts_with("<?") {
            if let Some(rel_end) = source[lt + 2..].find("?>") {
                i = lt + 2 + rel_end + 2;
                continue;
            }
            push_malformed(
                &mut model,
                current_line,
                "Незакрытая XML-инструкция обработки (<? ... ?>).",
            );
            halted_malformed = true;
            break;
        }
        if source[lt..].starts_with("<![CDATA[") {
            if open_tag_stack.is_empty() {
                push_malformed(
                    &mut model,
                    current_line,
                    "Секция CDATA запрещена вне корневого элемента BPMN XML.",
                );
                halted_malformed = true;
                break;
            }
            if let Some(rel_end) = source[lt + 9..].find("]]>") {
                i = lt + 9 + rel_end + 3;
                continue;
            }
            push_malformed(
                &mut model,
                current_line,
                "Незакрытая секция CDATA (<![CDATA[ ... ]]>).",
            );
            halted_malformed = true;
            break;
        }
        let Some(gt) = find_tag_close(source, lt + 1) else {
            push_malformed(
                &mut model,
                current_line,
                "Незакрытый или повреждённый XML-тег (отсутствует '>').",
            );
            halted_malformed = true;
            break;
        };
        let inner = source[lt + 1..gt].trim();
        let line = current_line;
        i = gt + 1;

        if inner.is_empty() {
            push_malformed(&mut model, line, "Пустой XML-тег (<>).");
            halted_malformed = true;
            break;
        }

        if let Some(close_rest) = inner.strip_prefix('/') {
            let raw_close = close_rest.trim();
            if !is_valid_xml_tag_name(raw_close) {
                push_malformed(
                    &mut model,
                    line,
                    format!("Некорректный закрывающий XML-тег '</{raw_close}>'."),
                );
                halted_malformed = true;
                break;
            }
            match open_tag_stack.pop() {
                Some((open_raw, _)) if open_raw == raw_close => {}
                other => {
                    let expected = other
                        .map(|(o, _)| format!("</{o}>"))
                        .unwrap_or_else(|| "отсутствует открывающий тег".to_owned());
                    push_malformed(
                        &mut model,
                        line,
                        format!(
                            "Несовпадение закрывающего XML-тега '</{raw_close}>' (ожидался '{expected}')."
                        ),
                    );
                    halted_malformed = true;
                    break;
                }
            }
            if open_tag_stack.is_empty() && local_name(raw_close) == "definitions" {
                root_closed = true;
            }
            let tag = local_name(raw_close);
            if tag == "extensionElements" {
                in_extension_depth = in_extension_depth.saturating_sub(1);
                continue;
            }
            if in_extension_depth > 0 {
                continue;
            }
            if tag == "process" {
                process_stack.pop();
            } else if tag == "BPMNShape" {
                current_shape_elem = None;
            } else if tag == "sequenceFlow" || tag == "messageFlow" {
                current_flow_idx = None;
            }
            continue;
        }

        let self_closing = inner.ends_with('/');
        let body = if self_closing {
            inner[..inner.len() - 1].trim()
        } else {
            inner
        };
        let split_at = body
            .find(|c: char| c.is_ascii_whitespace())
            .unwrap_or(body.len());
        let raw_tag = &body[..split_at];
        if !is_valid_xml_tag_name(raw_tag) {
            push_malformed(
                &mut model,
                line,
                format!("Некорректное имя XML-тега '<{raw_tag}>'."),
            );
            halted_malformed = true;
            break;
        }
        let tag = local_name(raw_tag);
        let attrs = &body[split_at..];

        if open_tag_stack.is_empty() {
            if root_closed || tag != "definitions" {
                let msg = if root_closed {
                    format!(
                        "Лишний XML-элемент '<{raw_tag}>' после закрытия корневого элемента definitions."
                    )
                } else {
                    format!(
                        "Корневым элементом BPMN XML должен быть 'definitions', а не '<{raw_tag}>'."
                    )
                };
                push_malformed(&mut model, line, msg);
                halted_malformed = true;
                break;
            }
            root_definitions_count += 1;
            if self_closing {
                root_closed = true;
            }
        }
        if !self_closing {
            open_tag_stack.push((raw_tag.to_owned(), line));
        }

        if tag == "extensionElements" {
            model.extension_elements_count += 1;
            if !self_closing {
                in_extension_depth += 1;
            }
            continue;
        }
        if in_extension_depth > 0 {
            continue;
        }

        if let Some(id) = extract_attr(attrs, "id")
            && !id.is_empty()
            && !seen_ids.insert(id.clone())
        {
            model.diagnostics.push(BpmnDiagnostic {
                code: "BPMN-DUPLICATE-ID",
                severity: BpmnDiagnosticSeverity::Error,
                element_id: Some(id.clone()),
                line,
                message_ru: format!("Дублирующийся идентификатор элемента BPMN: '{id}'."),
            });
        }

        if tag == "process" {
            let pid = extract_attr(attrs, "id").unwrap_or_default();
            if !pid.is_empty() {
                model.processes.push(pid.clone());
                if !self_closing {
                    process_stack.push(pid);
                }
            }
        } else if tag == "participant" {
            let id = extract_attr(attrs, "id").unwrap_or_default();
            let name = extract_attr(attrs, "name").unwrap_or_default();
            let process_ref = extract_attr(attrs, "processRef").unwrap_or_default();
            if !id.is_empty() {
                model.participants.push(BpmnParticipant {
                    id,
                    name,
                    process_ref,
                    line,
                });
            }
        } else if is_bpmn_node_tag(tag) {
            let id = extract_attr(attrs, "id").unwrap_or_default();
            let name = extract_attr(attrs, "name").unwrap_or_default();
            if !id.is_empty() {
                model.nodes.push(BpmnNode {
                    id,
                    tag: tag.to_owned(),
                    name,
                    process_id: process_stack.last().cloned(),
                    line,
                });
            }
        } else if tag == "sequenceFlow" || tag == "messageFlow" {
            let id = extract_attr(attrs, "id").unwrap_or_default();
            let source_ref = extract_attr(attrs, "sourceRef").unwrap_or_default();
            let target_ref = extract_attr(attrs, "targetRef").unwrap_or_default();
            let name = extract_attr(attrs, "name").unwrap_or_default();
            if !id.is_empty() {
                model.flows.push(BpmnFlow {
                    id,
                    is_message: tag == "messageFlow",
                    source_ref,
                    target_ref,
                    name,
                    condition: None,
                    process_id: process_stack.last().cloned(),
                    line,
                });
                if !self_closing {
                    current_flow_idx = Some(model.flows.len() - 1);
                }
            }
        } else if tag == "conditionExpression" && !self_closing {
            let search_from = {
                let after_ws = source[i..].find(|c: char| !c.is_ascii_whitespace());
                if let Some(off) = after_ws
                    && source[i + off..].starts_with("<![CDATA[")
                {
                    if let Some(rel_cdata_end) = source[i + off + 9..].find("]]>") {
                        i + off + 9 + rel_cdata_end + 3
                    } else {
                        push_malformed(
                            &mut model,
                            line,
                            "Незакрытая секция CDATA внутри conditionExpression.",
                        );
                        halted_malformed = true;
                        break;
                    }
                } else {
                    i
                }
            };
            if let Some(fidx) = current_flow_idx
                && let Some(end_rel) = source[search_from..].find("</")
            {
                let cond_txt = unescape_xml(source[i..search_from + end_rel].trim());
                if !cond_txt.is_empty() {
                    model.flows[fidx].condition = Some(cond_txt);
                }
            }
        } else if tag == "BPMNShape" {
            let elem = extract_attr(attrs, "bpmnElement");
            if !self_closing {
                current_shape_elem = elem;
            }
        } else if tag == "Bounds"
            && let Some(elem_id) = &current_shape_elem
        {
            let x = extract_attr(attrs, "x")
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| v.is_finite());
            let y = extract_attr(attrs, "y")
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| v.is_finite());
            let width = extract_attr(attrs, "width")
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| v.is_finite());
            let height = extract_attr(attrs, "height")
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| v.is_finite());
            if let (Some(x), Some(y), Some(width), Some(height)) = (x, y, width, height) {
                model.shapes.insert(
                    elem_id.clone(),
                    BpmnBounds {
                        x,
                        y,
                        width: width.max(20.0),
                        height: height.max(20.0),
                    },
                );
            }
        }
    }

    if !halted_malformed {
        if let Some((unclosed, unclosed_line)) = open_tag_stack.last() {
            push_malformed(
                &mut model,
                *unclosed_line,
                format!("Незакрытый XML-элемент '<{unclosed}>'."),
            );
        } else if root_definitions_count == 0 {
            push_malformed(
                &mut model,
                1,
                "Документ не содержит корневого элемента BPMN <definitions>.",
            );
        }
    }

    // Semantic validation rules
    let proc_set: HashSet<&str> = model.processes.iter().map(String::as_str).collect();
    let node_proc: HashMap<&str, Option<&str>> = model
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), n.process_id.as_deref()))
        .collect();
    let participant_set: HashSet<&str> = model.participants.iter().map(|p| p.id.as_str()).collect();

    for p in &model.participants {
        if !p.process_ref.is_empty() && !proc_set.contains(p.process_ref.as_str()) {
            model.diagnostics.push(BpmnDiagnostic {
                code: "BPMN-REF-BROKEN",
                severity: BpmnDiagnosticSeverity::Error,
                element_id: Some(p.id.clone()),
                line: p.line,
                message_ru: format!(
                    "Пул '{}' ссылается на несуществующий процесс '{}'.",
                    p.id, p.process_ref
                ),
            });
        }
    }

    let mut incoming_seq: HashMap<&str, usize> = HashMap::new();
    let mut outgoing_seq: HashMap<&str, usize> = HashMap::new();
    let mut connected_any: HashSet<&str> = HashSet::new();

    for f in &model.flows {
        let src_ok = node_proc.contains_key(f.source_ref.as_str())
            || (f.is_message && participant_set.contains(f.source_ref.as_str()));
        let tgt_ok = node_proc.contains_key(f.target_ref.as_str())
            || (f.is_message && participant_set.contains(f.target_ref.as_str()));

        if !src_ok || !tgt_ok {
            model.diagnostics.push(BpmnDiagnostic {
                code: "BPMN-REF-BROKEN",
                severity: BpmnDiagnosticSeverity::Error,
                element_id: Some(f.id.clone()),
                line: f.line,
                message_ru: format!(
                    "Поток '{}' ссылается на несуществующий элемент ({} -> {}).",
                    f.id, f.source_ref, f.target_ref
                ),
            });
            continue;
        }

        connected_any.insert(f.source_ref.as_str());
        connected_any.insert(f.target_ref.as_str());

        let src_proc = node_proc.get(f.source_ref.as_str()).copied().flatten();
        let tgt_proc = node_proc.get(f.target_ref.as_str()).copied().flatten();

        if f.is_message {
            if let (Some(sp), Some(tp)) = (src_proc, tgt_proc)
                && sp == tp
            {
                model.diagnostics.push(BpmnDiagnostic {
                    code: "BPMN-MSG-SAME-POOL",
                    severity: BpmnDiagnosticSeverity::Error,
                    element_id: Some(f.id.clone()),
                    line: f.line,
                    message_ru: format!(
                        "messageFlow '{}' не может соединять элементы внутри одного процесса '{sp}'.",
                        f.id
                    ),
                });
            }
        } else {
            *outgoing_seq.entry(f.source_ref.as_str()).or_insert(0) += 1;
            *incoming_seq.entry(f.target_ref.as_str()).or_insert(0) += 1;
            if let (Some(sp), Some(tp)) = (src_proc, tgt_proc)
                && sp != tp
            {
                model.diagnostics.push(BpmnDiagnostic {
                    code: "BPMN-SEQ-CROSS-POOL",
                    severity: BpmnDiagnosticSeverity::Error,
                    element_id: Some(f.id.clone()),
                    line: f.line,
                    message_ru: format!(
                        "sequenceFlow '{}' пересекает границу пулов ('{sp}' -> '{tp}'). Используйте messageFlow.",
                        f.id
                    ),
                });
            }
        }
    }

    for n in &model.nodes {
        if n.tag == "startEvent" && incoming_seq.get(n.id.as_str()).copied().unwrap_or(0) > 0 {
            model.diagnostics.push(BpmnDiagnostic {
                code: "BPMN-START-INCOMING",
                severity: BpmnDiagnosticSeverity::Error,
                element_id: Some(n.id.clone()),
                line: n.line,
                message_ru: format!(
                    "startEvent '{}' не может иметь входящих sequenceFlow.",
                    n.id
                ),
            });
        }
        if n.tag == "endEvent" && outgoing_seq.get(n.id.as_str()).copied().unwrap_or(0) > 0 {
            model.diagnostics.push(BpmnDiagnostic {
                code: "BPMN-END-OUTGOING",
                severity: BpmnDiagnosticSeverity::Error,
                element_id: Some(n.id.clone()),
                line: n.line,
                message_ru: format!("endEvent '{}' не может иметь исходящих sequenceFlow.", n.id),
            });
        }
        if (n.tag.ends_with("Task") || n.tag == "task" || n.tag.ends_with("Gateway"))
            && !connected_any.contains(n.id.as_str())
        {
            model.diagnostics.push(BpmnDiagnostic {
                code: "BPMN-ISOLATED-NODE",
                severity: BpmnDiagnosticSeverity::Warning,
                element_id: Some(n.id.clone()),
                line: n.line,
                message_ru: format!("Узел '{}' ({}) не связан ни с одним потоком.", n.id, n.tag),
            });
        }
        if !model.shapes.contains_key(n.id.as_str()) {
            model.diagnostics.push(BpmnDiagnostic {
                code: "BPMN-MISSING-DI",
                severity: BpmnDiagnosticSeverity::Warning,
                element_id: Some(n.id.clone()),
                line: n.line,
                message_ru: format!("Для узла '{}' отсутствует геометрия dc:Bounds.", n.id),
            });
        }
    }

    model
}

#[must_use]
pub fn validate_bpmn_xml(source: &str) -> BpmnValidationReport {
    let model = parse_and_validate_bpmn_xml(source);
    let ok = model
        .diagnostics
        .iter()
        .all(|d| d.severity != BpmnDiagnosticSeverity::Error);
    BpmnValidationReport {
        ok,
        node_count: model.nodes.len(),
        flow_count: model.flows.len(),
        participant_count: model.participants.len(),
        extension_elements_count: model.extension_elements_count,
        diagnostics: model.diagnostics,
    }
}

fn node_bounds_fallback(model: &BpmnParsedModel, idx: usize, id: &str) -> BpmnBounds {
    if let Some(b) = model.shapes.get(id) {
        return b.clone();
    }
    let col = (idx % 5) as f64;
    let row = (idx / 5) as f64;
    BpmnBounds {
        x: 60.0 + col * 160.0,
        y: 80.0 + row * 120.0,
        width: 110.0,
        height: 64.0,
    }
}

/// Render a parsed BPMN 2.0 model to a self-contained SVG audited by `audit_safe_publication_svg`.
pub fn render_bpmn_to_svg(model: &BpmnParsedModel) -> Result<String, String> {
    let mut bounds_map: HashMap<String, BpmnBounds> = HashMap::new();
    let mut min_x = 0.0_f64;
    let mut min_y = 0.0_f64;
    let mut max_x = 640.0_f64;
    let mut max_y = 320.0_f64;

    for p in &model.participants {
        if let Some(b) = model.shapes.get(&p.id) {
            min_x = min_x.min(b.x - 24.0);
            min_y = min_y.min(b.y - 24.0);
            max_x = max_x.max(b.x + b.width + 24.0);
            max_y = max_y.max(b.y + b.height + 24.0);
            bounds_map.insert(p.id.clone(), b.clone());
        }
    }
    for (idx, n) in model.nodes.iter().enumerate() {
        let b = node_bounds_fallback(model, idx, &n.id);
        min_x = min_x.min(b.x - 32.0);
        min_y = min_y.min(b.y - 32.0);
        max_x = max_x.max(b.x + b.width + 32.0);
        max_y = max_y.max(b.y + b.height + 32.0);
        bounds_map.insert(n.id.clone(), b);
    }

    let w = (max_x - min_x).max(320.0);
    let h = (max_y - min_y).max(200.0);
    let mut out = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{min_x:.1} {min_y:.1} {w:.1} {h:.1}\" width=\"{w:.0}\" height=\"{h:.0}\">\n\
         <defs>\n\
           <marker id=\"bpmn-seq-arrow\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto-start-reverse\">\n\
             <path d=\"M 0 0 L 10 5 L 0 10 z\" fill=\"#1e293b\"/>\n\
           </marker>\n\
           <marker id=\"bpmn-msg-arrow\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto-start-reverse\">\n\
             <path d=\"M 0 0 L 10 5 L 0 10 z\" fill=\"#ffffff\" stroke=\"#475569\" stroke-width=\"1.2\"/>\n\
           </marker>\n\
         </defs>\n\
         <rect x=\"{min_x:.1}\" y=\"{min_y:.1}\" width=\"{w:.1}\" height=\"{h:.1}\" fill=\"#ffffff\"/>\n"
    );

    for p in &model.participants {
        if let Some(b) = bounds_map.get(&p.id) {
            out.push_str(&format!(
                "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" fill=\"#f8fafc\" stroke=\"#64748b\" stroke-width=\"1.5\"/>\n\
                 <line x1=\"{:.1}\" y1=\"{:.1}\" x2=\"{:.1}\" y2=\"{:.1}\" stroke=\"#64748b\" stroke-width=\"1.2\"/>\n\
                 <text x=\"{:.1}\" y=\"{:.1}\" font-family=\"sans-serif\" font-size=\"12\" font-weight=\"bold\" fill=\"#0f172a\">{}</text>\n",
                b.x,
                b.y,
                b.width,
                b.height,
                b.x + 28.0,
                b.y,
                b.x + 28.0,
                b.y + b.height,
                b.x + 36.0,
                b.y + 18.0,
                escape_xml_attr(&p.name)
            ));
        }
    }

    for f in &model.flows {
        if let (Some(sb), Some(tb)) = (bounds_map.get(&f.source_ref), bounds_map.get(&f.target_ref))
        {
            let x1 = sb.x + sb.width / 2.0;
            let y1 = sb.y + sb.height / 2.0;
            let x2 = tb.x + tb.width / 2.0;
            let y2 = tb.y + tb.height / 2.0;
            let (dash, marker, stroke) = if f.is_message {
                (" stroke-dasharray=\"5 4\"", "bpmn-msg-arrow", "#475569")
            } else {
                ("", "bpmn-seq-arrow", "#1e293b")
            };
            out.push_str(&format!(
                "<line x1=\"{x1:.1}\" y1=\"{y1:.1}\" x2=\"{x2:.1}\" y2=\"{y2:.1}\" stroke=\"{stroke}\" stroke-width=\"1.4\"{dash} marker-end=\"url(#{marker})\"/>\n"
            ));
            if !f.name.is_empty() {
                out.push_str(&format!(
                    "<text x=\"{:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"sans-serif\" font-size=\"10\" fill=\"#334155\">{}</text>\n",
                    (x1 + x2) / 2.0,
                    (y1 + y2) / 2.0 - 4.0,
                    escape_xml_attr(&f.name)
                ));
            }
        }
    }

    for n in &model.nodes {
        if let Some(b) = bounds_map.get(&n.id) {
            let cx = b.x + b.width / 2.0;
            let cy = b.y + b.height / 2.0;
            let label = escape_xml_attr(if n.name.is_empty() { &n.id } else { &n.name });
            if n.tag.ends_with("Event") {
                let r = (b.width.min(b.height) / 2.0).clamp(14.0, 26.0);
                let sw = if n.tag == "endEvent" { 3.2 } else { 1.6 };
                out.push_str(&format!(
                    "<circle cx=\"{cx:.1}\" cy=\"{cy:.1}\" r=\"{r:.1}\" fill=\"#ffffff\" stroke=\"#0f172a\" stroke-width=\"{sw}\"/>\n"
                ));
                if n.tag.starts_with("intermediate") || n.tag == "boundaryEvent" {
                    out.push_str(&format!(
                        "<circle cx=\"{cx:.1}\" cy=\"{cy:.1}\" r=\"{:.1}\" fill=\"none\" stroke=\"#0f172a\" stroke-width=\"1.2\"/>\n",
                        (r - 3.5).max(8.0)
                    ));
                }
                out.push_str(&format!(
                    "<text x=\"{cx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"sans-serif\" font-size=\"10\" fill=\"#0f172a\">{label}</text>\n",
                    cy + r + 13.0
                ));
            } else if n.tag.ends_with("Gateway") {
                let hw = b.width / 2.0;
                let hh = b.height / 2.0;
                let sym = match n.tag.as_str() {
                    "parallelGateway" => "+",
                    "inclusiveGateway" => "O",
                    "exclusiveGateway" => "X",
                    _ => "?",
                };
                out.push_str(&format!(
                    "<polygon points=\"{cx:.1},{:.1} {:.1},{cy:.1} {cx:.1},{:.1} {:.1},{cy:.1}\" fill=\"#fef3c7\" stroke=\"#92400e\" stroke-width=\"1.8\"/>\n\
                     <text x=\"{cx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"sans-serif\" font-size=\"16\" font-weight=\"bold\" fill=\"#78350f\">{sym}</text>\n\
                     <text x=\"{cx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"sans-serif\" font-size=\"10\" fill=\"#0f172a\">{label}</text>\n",
                    cy - hh,
                    cx + hw,
                    cy + hh,
                    cx - hw,
                    cy + 5.0,
                    cy + hh + 12.0
                ));
            } else {
                out.push_str(&format!(
                    "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"{:.1}\" rx=\"8\" ry=\"8\" fill=\"#eff6ff\" stroke=\"#1d4ed8\" stroke-width=\"1.6\"/>\n\
                     <text x=\"{cx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"sans-serif\" font-size=\"11\" fill=\"#0f172a\">{label}</text>\n",
                    b.x,
                    b.y,
                    b.width,
                    b.height,
                    cy + 4.0
                ));
                if n.tag == "subProcess" {
                    out.push_str(&format!(
                        "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"12\" height=\"12\" fill=\"#ffffff\" stroke=\"#1d4ed8\" stroke-width=\"1\"/>\n\
                         <text x=\"{cx:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-family=\"sans-serif\" font-size=\"10\" fill=\"#1d4ed8\">+</text>\n",
                        cx - 6.0,
                        b.y + b.height - 15.0,
                        b.y + b.height - 5.5
                    ));
                }
            }
        }
    }
    out.push_str("</svg>\n");
    audit_safe_publication_svg(out.as_bytes()).map_err(|e| e.to_string())?;
    Ok(out)
}

/// Export a parsed BPMN 2.0 model into standalone XeLaTeX/TikZ source for authoritative PDF/PNG output.
#[must_use]
pub fn export_bpmn_to_standalone_tikz(model: &BpmnParsedModel) -> String {
    let px_to_cm = 0.024_f64;
    let mut lines = vec![
        "% Generated by TikZarium Studio BPMN 2.0 Exporter (ST-BPMN / Phase F3)".to_owned(),
        "\\documentclass[tikz,border=6pt]{standalone}".to_owned(),
        "\\usepackage{tikz}".to_owned(),
        "\\usetikzlibrary{arrows.meta,shapes.geometric}".to_owned(),
        "\\begin{document}".to_owned(),
        "\\begin{tikzpicture}[>=Stealth, font=\\small\\sffamily]".to_owned(),
    ];

    let mut bounds_map: HashMap<String, BpmnBounds> = HashMap::new();
    for p in &model.participants {
        if let Some(b) = model.shapes.get(&p.id) {
            let safe_pid: String =
                p.id.chars()
                    .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                    .collect();
            let x1 = b.x * px_to_cm;
            let y1 = -(b.y + b.height) * px_to_cm;
            let x2 = (b.x + b.width) * px_to_cm;
            let y2 = -b.y * px_to_cm;
            let pcx = (x1 + x2) / 2.0;
            let pcy = (y1 + y2) / 2.0;
            let pw = (x2 - x1).max(0.5);
            let ph = (y2 - y1).max(0.5);
            lines.push(format!(
                "  \\node[draw=black!50, fill=black!3, inner sep=0pt, minimum width={pw:.2}cm, minimum height={ph:.2}cm] ({safe_pid}) at ({pcx:.2},{pcy:.2}) {{}};"
            ));
            lines.push(format!(
                "  \\node[anchor=north west, font=\\bfseries\\scriptsize] at ({:.2},{:.2}) {{{}}};",
                x1 + 0.2,
                y2 - 0.15,
                tex_escape_plain_text(&p.name)
            ));
            bounds_map.insert(p.id.clone(), b.clone());
        }
    }

    for (idx, n) in model.nodes.iter().enumerate() {
        let b = node_bounds_fallback(model, idx, &n.id);
        let cx = (b.x + b.width / 2.0) * px_to_cm;
        let cy = -(b.y + b.height / 2.0) * px_to_cm;
        let label = tex_escape_plain_text(if n.name.is_empty() { &n.id } else { &n.name });
        let safe_id: String =
            n.id.chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                .collect();
        if n.tag.ends_with("Event") {
            let style = if n.tag == "endEvent" {
                "circle, draw, very thick, fill=white, minimum size=0.8cm"
            } else if n.tag.starts_with("intermediate") || n.tag == "boundaryEvent" {
                "circle, draw, double, fill=white, minimum size=0.8cm"
            } else {
                "circle, draw, thick, fill=white, minimum size=0.8cm"
            };
            lines.push(format!(
                "  \\node[{style}] ({safe_id}) at ({cx:.2},{cy:.2}) {{}};"
            ));
            lines.push(format!(
                "  \\node[below=2pt, font=\\scriptsize] at ({safe_id}.south) {{{label}}};"
            ));
        } else if n.tag.ends_with("Gateway") {
            let sym = match n.tag.as_str() {
                "parallelGateway" => "+",
                "inclusiveGateway" => "O",
                "exclusiveGateway" => "$\\times$",
                _ => "?",
            };
            lines.push(format!(
                "  \\node[diamond, draw, thick, fill=yellow!15, inner sep=2pt, minimum size=0.95cm] ({safe_id}) at ({cx:.2},{cy:.2}) {{{sym}}};"
            ));
            lines.push(format!(
                "  \\node[below=2pt, font=\\scriptsize] at ({safe_id}.south) {{{label}}};"
            ));
        } else {
            let w_cm = (b.width * px_to_cm).max(1.8);
            let h_cm = (b.height * px_to_cm).max(1.0);
            lines.push(format!(
                "  \\node[rectangle, rounded corners=4pt, draw=blue!70!black, fill=blue!6, thick, minimum width={w_cm:.2}cm, minimum height={h_cm:.2}cm, align=center] ({safe_id}) at ({cx:.2},{cy:.2}) {{{label}}};"
            ));
        }
        bounds_map.insert(n.id.clone(), b);
    }

    for f in &model.flows {
        let src_id: String = f
            .source_ref
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        let tgt_id: String = f
            .target_ref
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        if !bounds_map.contains_key(&f.source_ref) || !bounds_map.contains_key(&f.target_ref) {
            continue;
        }
        let style = if f.is_message {
            "->, dashed, draw=black!65"
        } else {
            "->, thick, draw=black!85"
        };
        if f.name.is_empty() {
            lines.push(format!("  \\draw[{style}] ({src_id}) -- ({tgt_id});"));
        } else {
            lines.push(format!(
                "  \\draw[{style}] ({src_id}) -- node[above, font=\\tiny] {{{}}} ({tgt_id});",
                tex_escape_plain_text(&f.name)
            ));
        }
    }

    lines.push("\\end{tikzpicture}".to_owned());
    lines.push("\\end{document}".to_owned());
    lines.push(String::new());
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_COLLAB_CRLF: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n\
<bpmn:definitions xmlns:bpmn=\"http://www.omg.org/spec/BPMN/20100524/MODEL\" xmlns:bpmndi=\"http://www.omg.org/spec/BPMN/20100524/DI\" xmlns:dc=\"http://www.omg.org/spec/DD/20100524/DC\" id=\"Defs_1\">\r\n\
  <!-- keep comment -->\r\n\
  <bpmn:collaboration id=\"Collab_1\">\r\n\
    <bpmn:participant id=\"Pool_A\" name=\"Customer\" processRef=\"Proc_A\" />\r\n\
    <bpmn:participant id=\"Pool_B\" name=\"Service\" processRef=\"Proc_B\" />\r\n\
    <bpmn:messageFlow id=\"Msg_1\" name=\"Order\" sourceRef=\"Task_Send\" targetRef=\"Start_B\" />\r\n\
  </bpmn:collaboration>\r\n\
  <bpmn:process id=\"Proc_A\" isExecutable=\"false\">\r\n\
    <bpmn:startEvent id=\"Start_A\" name=\"Start\" />\r\n\
    <bpmn:userTask id=\"Task_Send\" name=\"Place Order\">\r\n\
      <bpmn:extensionElements><camunda:properties><camunda:property name=\"k\" value=\"v\"/></camunda:properties></bpmn:extensionElements>\r\n\
    </bpmn:userTask>\r\n\
    <bpmn:endEvent id=\"End_A\" name=\"Done\" />\r\n\
    <bpmn:sequenceFlow id=\"Flow_A1\" sourceRef=\"Start_A\" targetRef=\"Task_Send\" />\r\n\
    <bpmn:sequenceFlow id=\"Flow_A2\" sourceRef=\"Task_Send\" targetRef=\"End_A\" />\r\n\
  </bpmn:process>\r\n\
  <bpmn:process id=\"Proc_B\" isExecutable=\"false\">\r\n\
    <bpmn:startEvent id=\"Start_B\" name=\"Received\" />\r\n\
    <bpmn:endEvent id=\"End_B\" name=\"Ack\" />\r\n\
    <bpmn:sequenceFlow id=\"Flow_B1\" sourceRef=\"Start_B\" targetRef=\"End_B\" />\r\n\
  </bpmn:process>\r\n\
  <bpmndi:BPMNDiagram id=\"Diag_1\">\r\n\
    <bpmndi:BPMNPlane id=\"Plane_1\" bpmnElement=\"Collab_1\">\r\n\
      <bpmndi:BPMNShape id=\"S_PoolA\" bpmnElement=\"Pool_A\"><dc:Bounds x=\"20\" y=\"20\" width=\"500\" height=\"140\" /></bpmndi:BPMNShape>\r\n\
      <bpmndi:BPMNShape id=\"S_PoolB\" bpmnElement=\"Pool_B\"><dc:Bounds x=\"20\" y=\"200\" width=\"500\" height=\"140\" /></bpmndi:BPMNShape>\r\n\
      <bpmndi:BPMNShape id=\"S_SA\" bpmnElement=\"Start_A\"><dc:Bounds x=\"70\" y=\"70\" width=\"36\" height=\"36\" /></bpmndi:BPMNShape>\r\n\
      <bpmndi:BPMNShape id=\"S_TS\" bpmnElement=\"Task_Send\"><dc:Bounds x=\"160\" y=\"58\" width=\"110\" height=\"60\" /></bpmndi:BPMNShape>\r\n\
      <bpmndi:BPMNShape id=\"S_EA\" bpmnElement=\"End_A\"><dc:Bounds x=\"330\" y=\"70\" width=\"36\" height=\"36\" /></bpmndi:BPMNShape>\r\n\
      <bpmndi:BPMNShape id=\"S_SB\" bpmnElement=\"Start_B\"><dc:Bounds x=\"190\" y=\"250\" width=\"36\" height=\"36\" /></bpmndi:BPMNShape>\r\n\
      <bpmndi:BPMNShape id=\"S_EB\" bpmnElement=\"End_B\"><dc:Bounds x=\"330\" y=\"250\" width=\"36\" height=\"36\" /></bpmndi:BPMNShape>\r\n\
    </bpmndi:BPMNPlane>\r\n\
  </bpmndi:BPMNDiagram>\r\n\
</bpmn:definitions>\r\n";

    #[test]
    fn validates_collaboration_preserves_extensions_and_renders_svg_and_tikz() {
        let model = parse_and_validate_bpmn_xml(SAMPLE_COLLAB_CRLF);
        let errors: Vec<_> = model
            .diagnostics
            .iter()
            .filter(|d| d.severity == BpmnDiagnosticSeverity::Error)
            .collect();
        assert!(errors.is_empty(), "unexpected errors: {errors:?}");
        assert_eq!(model.extension_elements_count, 1);
        assert_eq!(model.participants.len(), 2);

        let svg = render_bpmn_to_svg(&model).unwrap();
        assert!(svg.contains("<svg") && svg.contains("Place Order"));

        let tex = export_bpmn_to_standalone_tikz(&model);
        assert!(tex.contains("\\documentclass[tikz,border=6pt]{standalone}"));
        assert!(tex.contains("Place Order"));
    }

    #[test]
    fn rejects_xxe_doctype_and_cross_pool_sequence_flow_and_same_pool_message_flow() {
        let xxe = "<!DOCTYPE foo [<!ENTITY xxe SYSTEM \"file:///etc/passwd\">]><bpmn:definitions/>";
        let r_xxe = validate_bpmn_xml(xxe);
        assert!(!r_xxe.ok);
        assert!(
            r_xxe
                .diagnostics
                .iter()
                .any(|d| d.code == "BPMN-XXE-DOCTYPE")
        );

        let bad_xml = r#"<bpmn:definitions>
          <bpmn:process id="P1">
            <bpmn:startEvent id="S1"/>
            <bpmn:endEvent id="E1"/>
            <bpmn:sequenceFlow id="SF_BAD" sourceRef="S1" targetRef="E2"/>
            <bpmn:messageFlow id="MF_BAD" sourceRef="S1" targetRef="E1"/>
          </bpmn:process>
          <bpmn:process id="P2">
            <bpmn:endEvent id="E2"/>
          </bpmn:process>
        </bpmn:definitions>"#;
        let report = validate_bpmn_xml(bad_xml);
        assert!(!report.ok);
        assert!(
            report
                .diagnostics
                .iter()
                .any(|d| d.code == "BPMN-SEQ-CROSS-POOL")
        );
        assert!(
            report
                .diagnostics
                .iter()
                .any(|d| d.code == "BPMN-MSG-SAME-POOL")
        );
    }

    #[test]
    fn skips_cdata_ignores_non_finite_bounds_and_emits_named_participant_node() {
        let xml = r#"<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC">
  <bpmn:collaboration id="C1">
    <bpmn:participant id="Pool_A" name="Pool A" processRef="P1"/>
    <bpmn:participant id="Pool_B" name="Pool B" processRef="P2"/>
    <bpmn:messageFlow id="MF_1" name="Notify" sourceRef="Pool_A" targetRef="T_B"/>
  </bpmn:collaboration>
  <bpmn:process id="P1">
    <bpmn:startEvent id="S1"/>
    <bpmn:sequenceFlow id="SF1" sourceRef="S1" targetRef="E1">
      <bpmn:conditionExpression><![CDATA[a < b && c > d]]></bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:endEvent id="E1"/>
  </bpmn:process>
  <bpmn:process id="P2">
    <bpmn:task id="T_B" name="Handle"/>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="D1">
    <bpmndi:BPMNPlane id="Pl1" bpmnElement="C1">
      <bpmndi:BPMNShape id="S_PA" bpmnElement="Pool_A"><dc:Bounds x="20" y="20" width="240" height="120"/></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="S_TB" bpmnElement="T_B"><dc:Bounds x="320" y="60" width="120" height="60"/></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="S_BAD" bpmnElement="S1"><dc:Bounds x="NaN" y="inf" width="36" height="36"/></bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>"#;
        let model = parse_and_validate_bpmn_xml(xml);
        assert!(
            !model.shapes.contains_key("S1"),
            "non-finite Bounds must be rejected"
        );
        assert!(model.shapes.contains_key("Pool_A"));
        assert!(model.flows.iter().any(|f| f.id == "SF1"));
        let tex = export_bpmn_to_standalone_tikz(&model);
        assert!(
            tex.contains("(Pool_A)"),
            "Pool_A must be emitted as a named TikZ node"
        );
        assert!(tex.contains(
            "\\draw[->, dashed, draw=black!65] (Pool_A) -- node[above, font=\\tiny] {Notify} (T_B);"
        ));
    }

    #[test]
    fn rejects_trailing_unclosed_tag_and_malformed_xml_structures() {
        let base = r#"<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D1">
  <bpmn:process id="P1"><bpmn:startEvent id="S1"/></bpmn:process>
</bpmn:definitions>"#;
        assert!(validate_bpmn_xml(base).ok);

        let trailing_unclosed = format!("{base}\n<broken");
        let r1 = validate_bpmn_xml(&trailing_unclosed);
        assert!(!r1.ok);
        assert!(
            r1.diagnostics
                .iter()
                .any(|d| d.code == "BPMN-XML-MALFORMED")
        );

        let trailing_elem = format!("{base}\n<bpmn:task id=\"T9\"/>");
        assert!(!validate_bpmn_xml(&trailing_elem).ok);

        let trailing_text = format!("{base}\ngarbage");
        assert!(!validate_bpmn_xml(&trailing_text).ok);

        let unclosed_comment = format!("{base}\n<!-- oops");
        assert!(!validate_bpmn_xml(&unclosed_comment).ok);

        let mismatch = "<bpmn:definitions><bpmn:process id=\"P1\"></bpmn:definitions>";
        assert!(!validate_bpmn_xml(mismatch).ok);

        let trailing_cdata = format!("{base}\n<![CDATA[junk]]>");
        assert!(!validate_bpmn_xml(&trailing_cdata).ok);

        assert!(!validate_bpmn_xml("").ok);
    }
}
