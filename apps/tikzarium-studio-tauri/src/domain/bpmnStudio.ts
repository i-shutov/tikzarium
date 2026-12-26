/**
 * Pure zero-dependency span-tracked OMG BPMN 2.0 XML + BPMNDI parser,
 * semantic validator, surgical XML patcher, SVG preview builder, presets,
 * and Russian F1 catalog (`ST-BPMN` / Phase `Ф3`).
 *
 * Explicitly NOT a BPMN execution engine.
 * - Rejects `> 4 MiB` payloads (`BPMN-SIZE-LIMIT`) and XXE (`<!DOCTYPE` / `<!ENTITY`, `BPMN-XXE-DOCTYPE`).
 * - NO full-tree XML reserialization: every edit produces a minimal `SourcePatchSpan`
 *   applied through `applyCheckedSourcePatch`, preserving `<!-- comments -->`,
 *   `<bpmn:extensionElements>` (`camunda:*`, `zeebe:*`), unknown attributes, `@id`s,
 *   and CRLF/LF line endings byte-for-byte.
 * - No-op edits return `nextXml === xml` (100% byte-identical).
 */

import {
  applyCheckedSourcePatch,
  detectDocumentLineEnding,
} from './sourcePatchEngine';
import type { SourcePatchSpan } from './sourcePatchEngine';

export const MAX_BPMN_XML_BYTES = 4 * 1024 * 1024;

export interface BpmnSpan {
  start: number;
  end: number;
}

export interface BpmnAttrSpan {
  /** Span of the raw attribute value (between quotes). */
  valueSpan: BpmnSpan;
  /** Span of the entire `name="value"` token. */
  fullSpan: BpmnSpan;
  value: string;
  quote: '"' | "'";
}

export type BpmnDiagnosticSeverity = 'error' | 'warning';

export interface BpmnDiagnostic {
  code:
    | 'BPMN-SIZE-LIMIT'
    | 'BPMN-XXE-DOCTYPE'
    | 'BPMN-XML-MALFORMED'
    | 'BPMN-DUPLICATE-ID'
    | 'BPMN-REF-BROKEN'
    | 'BPMN-SEQ-CROSS-POOL'
    | 'BPMN-MSG-SAME-POOL'
    | 'BPMN-START-INCOMING'
    | 'BPMN-END-OUTGOING'
    | 'BPMN-ISOLATED-NODE'
    | 'BPMN-MISSING-DI';
  severity: BpmnDiagnosticSeverity;
  elementId: string | null;
  line: number;
  messageRu: string;
}

export type BpmnNodeTag =
  | 'startEvent'
  | 'intermediateCatchEvent'
  | 'intermediateThrowEvent'
  | 'boundaryEvent'
  | 'endEvent'
  | 'task'
  | 'userTask'
  | 'serviceTask'
  | 'scriptTask'
  | 'subProcess'
  | 'exclusiveGateway'
  | 'parallelGateway'
  | 'inclusiveGateway'
  | 'eventBasedGateway'
  | 'textAnnotation';

export interface BpmnProcess {
  id: string;
  tagRaw: string;
  isExecutable: boolean;
  line: number;
  elementSpan: BpmnSpan;
  insertOffset: number;
  selfClosing: boolean;
  openTagEnd: number;
  idSpan?: BpmnSpan;
}

export interface BpmnParticipant {
  id: string;
  tagRaw: string;
  name: string;
  processRef: string;
  line: number;
  idSpan?: BpmnSpan;
  nameSpan?: BpmnSpan;
  attrInsertOffset: number;
  elementSpan: BpmnSpan;
}

export interface BpmnLaneFlowNodeRef {
  refId: string;
  elementSpan: BpmnSpan;
}

export interface BpmnLane {
  id: string;
  tagRaw: string;
  name: string;
  processId: string | null;
  flowNodeRefs: string[];
  flowNodeRefSpans: BpmnLaneFlowNodeRef[];
  line: number;
  idSpan?: BpmnSpan;
  nameSpan?: BpmnSpan;
  attrInsertOffset: number;
  elementSpan: BpmnSpan;
}

export interface BpmnNode {
  id: string;
  tag: BpmnNodeTag;
  tagRaw: string;
  name: string;
  processId: string | null;
  parentId: string | null;
  attachedToRef: string | null;
  hasExtensionElements: boolean;
  hasTimerEventDefinition: boolean;
  line: number;
  idSpan?: BpmnSpan;
  nameSpan?: BpmnSpan;
  attrInsertOffset: number;
  elementSpan: BpmnSpan;
  selfClosing: boolean;
}

export interface BpmnConditionSpan {
  outer: BpmnSpan;
  inner: BpmnSpan;
  tagRaw: string;
}

export interface BpmnFlow {
  id: string;
  tagRaw: string;
  isMessage: boolean;
  sourceRef: string;
  targetRef: string;
  name: string;
  condition: string | null;
  processId: string | null;
  hasExtensionElements: boolean;
  line: number;
  idSpan?: BpmnSpan;
  nameSpan?: BpmnSpan;
  attrInsertOffset: number;
  conditionSpan?: BpmnConditionSpan;
  elementSpan: BpmnSpan;
  selfClosing: boolean;
  openTagEnd: number;
  innerInsertOffset: number;
}

export interface BpmnBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BpmnShape {
  id: string;
  bpmnElement: string;
  bounds: BpmnBounds;
  isHorizontal?: boolean;
  line: number;
  elementSpan: BpmnSpan;
  boundsSpan: BpmnSpan;
  boundsAttrSpans: {
    x?: BpmnAttrSpan;
    y?: BpmnAttrSpan;
    width?: BpmnAttrSpan;
    height?: BpmnAttrSpan;
  };
}

export interface BpmnWaypoint {
  x: number;
  y: number;
}

export interface BpmnEdge {
  id: string;
  bpmnElement: string;
  waypoints: BpmnWaypoint[];
  line: number;
  elementSpan: BpmnSpan;
}

export interface BpmnDocumentModel {
  definitionsId: string | null;
  collaborationId: string | null;
  collaborationSpan: BpmnSpan | null;
  collaborationInsertOffset: number | null;
  processes: BpmnProcess[];
  participants: BpmnParticipant[];
  lanes: BpmnLane[];
  nodes: BpmnNode[];
  flows: BpmnFlow[];
  shapes: BpmnShape[];
  shapeByElement: Record<string, BpmnShape>;
  edges: BpmnEdge[];
  planeInsertOffset: number | null;
  definitionsCloseOffset: number | null;
  bpmnPrefix: string;
  bpmndiPrefix: string;
  dcPrefix: string;
  diPrefix: string;
  hasXsiNamespace: boolean;
  extensionElementsCount: number;
  hasXxe: boolean;
  hasSizeLimitExceeded: boolean;
  diagnostics: BpmnDiagnostic[];
}

export interface BpmnValidationReport {
  ok: boolean;
  nodeCount: number;
  flowCount: number;
  participantCount: number;
  laneCount: number;
  extensionElementsCount: number;
  hasXxe: boolean;
  diagnostics: BpmnDiagnostic[];
}

export interface BpmnPatchResult {
  ok: boolean;
  nextXml: string;
  inversePatch?: SourcePatchSpan;
  summaryRu: string;
  errorRu?: string;
  changedStartLine?: number;
  changedEndLine?: number;
  byteDelta?: number;
}

export interface BpmnHistoryEntry {
  xml: string;
  labelRu: string;
}

export interface BpmnHistoryStack {
  entries: BpmnHistoryEntry[];
  index: number;
}

export interface BpmnPresetSpec {
  id: string;
  labelRu: string;
  shortDescRu: string;
  suggestedFilename: string;
  expectedInvalid?: boolean;
  xml: string;
}

export interface BpmnF1Entry {
  id: string;
  titleRu: string;
  tagOrCode: string;
  categoryRu: string;
  summaryRu: string;
  rulesRu: string;
  snippet: string;
}

const BPMN_NODE_TAGS = new Set<string>([
  'startEvent',
  'intermediateCatchEvent',
  'intermediateThrowEvent',
  'boundaryEvent',
  'endEvent',
  'task',
  'userTask',
  'serviceTask',
  'scriptTask',
  'subProcess',
  'exclusiveGateway',
  'parallelGateway',
  'inclusiveGateway',
  'eventBasedGateway',
  'textAnnotation',
]);

const MAX_HISTORY_ENTRIES = 120;
const UTF8_ENCODER = new TextEncoder();

function utf8BytesLen(str: string): number {
  return UTF8_ENCODER.encode(str).byteLength;
}

function localName(rawTag: string): string {
  const colon = rawTag.lastIndexOf(':');
  return colon >= 0 ? rawTag.slice(colon + 1) : rawTag;
}

function tagPrefixOf(rawTag: string): string {
  const colon = rawTag.lastIndexOf(':');
  return colon >= 0 ? rawTag.slice(0, colon + 1) : '';
}

function lineNumberAt(source: string, offset: number): number {
  const limit = Math.max(0, Math.min(source.length, offset));
  let line = 1;
  let pos = 0;
  while (pos < limit) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1 || nl >= limit) break;
    line++;
    pos = nl + 1;
  }
  return line;
}

function lineIndentAt(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  let i = lineStart;
  while (i < source.length && (source[i] === ' ' || source[i] === '\t')) i++;
  return source.slice(lineStart, i);
}

function unescapeXml(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m;
    })
    .replace(/&#([0-9]+);/g, (_m, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m;
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isWs(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function isValidXmlTagName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9._:-]*$/.test(name);
}

function findTagClose(source: string, startAfterLt: number): number {
  let i = startAfterLt;
  let quote: '"' | "'" | null = null;
  while (i < source.length) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '<') {
      return -1;
    } else if (ch === '>') {
      return i;
    }
    i++;
  }
  return -1;
}

function parseAttributesWithSpans(
  source: string,
  attrsStart: number,
  attrsEnd: number
): Map<string, BpmnAttrSpan> {
  const map = new Map<string, BpmnAttrSpan>();
  let i = attrsStart;
  while (i < attrsEnd) {
    while (i < attrsEnd && isWs(source[i])) i++;
    if (i >= attrsEnd) break;
    const nameStart = i;
    while (i < attrsEnd && !isWs(source[i]) && source[i] !== '=' && source[i] !== '/') i++;
    const name = source.slice(nameStart, i);
    if (!name) {
      i++;
      continue;
    }
    while (i < attrsEnd && isWs(source[i])) i++;
    if (i >= attrsEnd || source[i] !== '=') {
      continue;
    }
    i++;
    while (i < attrsEnd && isWs(source[i])) i++;
    if (i >= attrsEnd) break;
    const quote = source[i];
    if (quote !== '"' && quote !== "'") break;
    i++;
    const valStart = i;
    while (i < attrsEnd && source[i] !== quote) i++;
    const valEnd = i;
    if (i < attrsEnd) i++;
    const rawVal = source.slice(valStart, valEnd);
    map.set(name, {
      valueSpan: { start: valStart, end: valEnd },
      fullSpan: { start: nameStart, end: i },
      value: unescapeXml(rawVal),
      quote,
    });
  }
  return map;
}

function parseFiniteNum(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function formatCoord(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function expandDeletionToOwnLine(source: string, span: BpmnSpan): BpmnSpan {
  let start = span.start;
  let end = span.end;
  // Walk back to start of line if only whitespace precedes the span.
  const lineStart = source.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  let onlyWsBefore = true;
  for (let i = lineStart; i < start; i++) {
    if (source[i] !== ' ' && source[i] !== '\t') {
      onlyWsBefore = false;
      break;
    }
  }
  // Walk forward to end of line if only whitespace follows before EOL.
  let after = end;
  while (after < source.length && (source[after] === ' ' || source[after] === '\t')) {
    after++;
  }
  let hasEolAfter = false;
  if (source[after] === '\r' && source[after + 1] === '\n') {
    after += 2;
    hasEolAfter = true;
  } else if (source[after] === '\n') {
    after += 1;
    hasEolAfter = true;
  }
  if (onlyWsBefore && hasEolAfter) {
    start = lineStart;
    end = after;
  }
  return { start, end };
}

function mergeSpans(spans: BpmnSpan[]): BpmnSpan[] {
  if (spans.length <= 1) return spans.slice();
  const sorted = spans
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: BpmnSpan[] = [];
  for (const s of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && s.start <= prev.end) {
      prev.end = Math.max(prev.end, s.end);
    } else {
      merged.push({ start: s.start, end: s.end });
    }
  }
  return merged;
}

interface SingleEdit {
  start: number;
  end: number;
  replacement: string;
}

function applyMultiSpanBpmnPatch(
  xml: string,
  edits: SingleEdit[],
  summaryRu: string
): BpmnPatchResult {
  if (edits.length === 0) {
    return { ok: true, nextXml: xml, summaryRu };
  }
  const sorted = edits.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) {
      return {
        ok: false,
        nextXml: xml,
        summaryRu,
        errorRu: 'Конфликт перекрывающихся диапазонов при построении XML-патча.',
      };
    }
  }
  const minStart = sorted[0].start;
  const maxEnd = sorted[sorted.length - 1].end;
  let replacement = '';
  let cursor = minStart;
  for (const e of sorted) {
    replacement += xml.slice(cursor, e.start) + e.replacement;
    cursor = e.end;
  }
  replacement += xml.slice(cursor, maxEnd);

  if (replacement === xml.slice(minStart, maxEnd)) {
    return { ok: true, nextXml: xml, summaryRu };
  }

  const res = applyCheckedSourcePatch(xml, {
    startOffset: minStart,
    endOffset: maxEnd,
    replacement,
    lineEndingPolicy: 'exact',
    descriptionRu: summaryRu,
  });
  if (!res.ok) {
    return {
      ok: false,
      nextXml: xml,
      summaryRu,
      errorRu: res.errorRu ?? 'Не удалось применить проверенный XML-патч.',
    };
  }
  return {
    ok: true,
    nextXml: res.nextSource,
    inversePatch: res.inversePatch,
    summaryRu,
    changedStartLine: res.changedStartLine,
    changedEndLine: res.changedEndLine,
    byteDelta: res.byteDelta,
  };
}

function ensureSafeForPatch(xml: string): BpmnDocumentModel | { errorRu: string } {
  const model = parseBpmnDocument(xml);
  if (model.hasSizeLimitExceeded) {
    return { errorRu: `Размер BPMN XML превышает лимит ${MAX_BPMN_XML_BYTES} байт.` };
  }
  if (model.hasXxe) {
    return { errorRu: 'Операция отклонена: запрещённые объявления <!DOCTYPE / <!ENTITY.' };
  }
  return model;
}

/**
 * Parse OMG BPMN 2.0 XML + BPMNDI with exact character spans and run full semantic validation.
 */
export function parseBpmnDocument(xml: string): BpmnDocumentModel {
  const model: BpmnDocumentModel = {
    definitionsId: null,
    collaborationId: null,
    collaborationSpan: null,
    collaborationInsertOffset: null,
    processes: [],
    participants: [],
    lanes: [],
    nodes: [],
    flows: [],
    shapes: [],
    shapeByElement: Object.create(null) as Record<string, BpmnShape>,
    edges: [],
    planeInsertOffset: null,
    definitionsCloseOffset: null,
    bpmnPrefix: 'bpmn:',
    bpmndiPrefix: 'bpmndi:',
    dcPrefix: 'dc:',
    diPrefix: 'di:',
    hasXsiNamespace: xml.includes('xmlns:xsi='),
    extensionElementsCount: 0,
    hasXxe: false,
    hasSizeLimitExceeded: false,
    diagnostics: [],
  };

  if (utf8BytesLen(xml) > MAX_BPMN_XML_BYTES) {
    model.hasSizeLimitExceeded = true;
    model.diagnostics.push({
      code: 'BPMN-SIZE-LIMIT',
      severity: 'error',
      elementId: null,
      line: 1,
      messageRu: `Размер BPMN XML превышает лимит ${MAX_BPMN_XML_BYTES} байт.`,
    });
    return model;
  }

  const upper = xml.toUpperCase();
  const doctypePos = upper.indexOf('<!DOCTYPE');
  const entityPos = upper.indexOf('<!ENTITY');
  if (doctypePos !== -1 || entityPos !== -1) {
    const pos =
      doctypePos !== -1 && entityPos !== -1
        ? Math.min(doctypePos, entityPos)
        : Math.max(doctypePos, entityPos);
    model.hasXxe = true;
    model.diagnostics.push({
      code: 'BPMN-XXE-DOCTYPE',
      severity: 'error',
      elementId: null,
      line: lineNumberAt(xml, pos),
      messageRu: 'Запрещённые объявления <!DOCTYPE/<!ENTITY отклонены защитой от XXE.',
    });
    return model;
  }

  const seenIds = new Set<string>();
  const processStack: BpmnProcess[] = [];
  const nodeStack: BpmnNode[] = [];
  const laneStack: BpmnLane[] = [];
  const openTagStack: Array<{ tagRaw: string; line: number }> = [];
  let rootDefinitionsCount = 0;
  let rootClosed = false;
  let currentFlow: BpmnFlow | null = null;
  let currentShape: BpmnShape | null = null;
  let currentEdge: BpmnEdge | null = null;
  let currentCollabStart: number | null = null;
  let inExtensionDepth = 0;
  let detectedBpmnPrefix: string | null = null;
  let detectedBpmndiPrefix: string | null = null;
  let detectedDcPrefix: string | null = null;
  let detectedDiPrefix: string | null = null;

  const pushMalformed = (errLine: number, msg: string) => {
    model.diagnostics.push({
      code: 'BPMN-XML-MALFORMED',
      severity: 'error',
      elementId: null,
      line: errLine,
      messageRu: msg,
    });
  };

  let i = 0;
  let currentLine = 1;
  let lineCursor = 0;
  let haltedMalformed = false;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      if (openTagStack.length === 0 && xml.slice(i).trim().length > 0) {
        pushMalformed(
          lineNumberAt(xml, i),
          'Посторонний текст после закрытия корневого элемента BPMN XML.'
        );
        haltedMalformed = true;
      }
      break;
    }
    if (openTagStack.length === 0 && xml.slice(i, lt).trim().length > 0) {
      pushMalformed(
        lineNumberAt(xml, i),
        'Посторонний текст вне корневого элемента BPMN XML.'
      );
      haltedMalformed = true;
      break;
    }
    for (let k = lineCursor; k < lt; k++) {
      if (xml.charCodeAt(k) === 10) currentLine++;
    }
    lineCursor = lt;

    if (xml.startsWith('<!--', lt)) {
      const endComment = xml.indexOf('-->', lt + 4);
      if (endComment === -1) {
        pushMalformed(currentLine, 'Незакрытый XML-комментарий (<!-- ... -->).');
        haltedMalformed = true;
        break;
      }
      i = endComment + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const endPi = xml.indexOf('?>', lt + 2);
      if (endPi === -1) {
        pushMalformed(currentLine, 'Незакрытая XML-инструкция обработки (<? ... ?>).');
        haltedMalformed = true;
        break;
      }
      i = endPi + 2;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      if (openTagStack.length === 0) {
        pushMalformed(currentLine, 'Секция CDATA запрещена вне корневого элемента BPMN XML.');
        haltedMalformed = true;
        break;
      }
      const endCdata = xml.indexOf(']]>', lt + 9);
      if (endCdata === -1) {
        pushMalformed(currentLine, 'Незакрытая секция CDATA (<![CDATA[ ... ]]>).');
        haltedMalformed = true;
        break;
      }
      i = endCdata + 3;
      continue;
    }

    const gt = findTagClose(xml, lt + 1);
    if (gt === -1) {
      pushMalformed(currentLine, 'Незакрытый или повреждённый XML-тег (отсутствует ">").');
      haltedMalformed = true;
      break;
    }
    const tagTokenEnd = gt + 1;
    const line = currentLine;

    // Trim inside angle brackets while keeping exact offsets
    let innerStart = lt + 1;
    let innerEnd = gt;
    while (innerStart < innerEnd && isWs(xml[innerStart])) innerStart++;
    while (innerEnd > innerStart && isWs(xml[innerEnd - 1])) innerEnd--;
    i = tagTokenEnd;

    if (innerStart >= innerEnd) {
      pushMalformed(line, 'Пустой XML-тег (<>).');
      haltedMalformed = true;
      break;
    }

    // Closing tag
    if (xml[innerStart] === '/') {
      let nameStart = innerStart + 1;
      while (nameStart < innerEnd && isWs(xml[nameStart])) nameStart++;
      let nameEnd = innerEnd;
      while (nameEnd > nameStart && isWs(xml[nameEnd - 1])) nameEnd--;
      const rawClose = xml.slice(nameStart, nameEnd);
      if (!isValidXmlTagName(rawClose)) {
        pushMalformed(line, `Некорректный закрывающий XML-тег '</${rawClose}>'.`);
        haltedMalformed = true;
        break;
      }
      const popped = openTagStack.pop();
      if (!popped || popped.tagRaw !== rawClose) {
        const expected = popped ? `</${popped.tagRaw}>` : 'отсутствует открывающий тег';
        pushMalformed(
          line,
          `Несовпадение закрывающего XML-тега '</${rawClose}>' (ожидался '${expected}').`
        );
        haltedMalformed = true;
        break;
      }
      if (openTagStack.length === 0 && localName(rawClose) === 'definitions') {
        rootClosed = true;
      }
      const tag = localName(rawClose);

      if (tag === 'extensionElements') {
        inExtensionDepth = Math.max(0, inExtensionDepth - 1);
        continue;
      }
      if (inExtensionDepth > 0) continue;

      if (tag === 'definitions') {
        model.definitionsCloseOffset = lt;
      } else if (tag === 'collaboration') {
        if (currentCollabStart !== null) {
          model.collaborationSpan = { start: currentCollabStart, end: tagTokenEnd };
          model.collaborationInsertOffset = lt;
          currentCollabStart = null;
        }
      } else if (tag === 'process') {
        const proc = processStack.pop();
        if (proc) {
          proc.elementSpan.end = tagTokenEnd;
          proc.insertOffset = lt;
        }
      } else if (tag === 'lane') {
        const lane = laneStack.pop();
        if (lane) lane.elementSpan.end = tagTokenEnd;
      } else if (BPMN_NODE_TAGS.has(tag)) {
        const top = nodeStack[nodeStack.length - 1];
        if (top && top.tag === tag) {
          top.elementSpan.end = tagTokenEnd;
          nodeStack.pop();
        }
      } else if (tag === 'sequenceFlow' || tag === 'messageFlow') {
        if (currentFlow) {
          currentFlow.elementSpan.end = tagTokenEnd;
          currentFlow.innerInsertOffset = lt;
          currentFlow = null;
        }
      } else if (tag === 'BPMNShape') {
        if (currentShape) {
          currentShape.elementSpan.end = tagTokenEnd;
          currentShape = null;
        }
      } else if (tag === 'BPMNEdge') {
        if (currentEdge) {
          currentEdge.elementSpan.end = tagTokenEnd;
          currentEdge = null;
        }
      } else if (tag === 'BPMNPlane') {
        model.planeInsertOffset = lt;
      }
      continue;
    }

    // Opening or self-closing tag
    let selfClosing = false;
    let bodyEnd = innerEnd;
    if (xml[bodyEnd - 1] === '/') {
      selfClosing = true;
      bodyEnd--;
      while (bodyEnd > innerStart && isWs(xml[bodyEnd - 1])) bodyEnd--;
    }
    const attrInsertOffset = bodyEnd;
    let tagEnd = innerStart;
    while (tagEnd < bodyEnd && !isWs(xml[tagEnd])) tagEnd++;
    const tagRaw = xml.slice(innerStart, tagEnd);
    if (!isValidXmlTagName(tagRaw)) {
      pushMalformed(line, `Некорректное имя XML-тега '<${tagRaw}>'.`);
      haltedMalformed = true;
      break;
    }
    const tag = localName(tagRaw);
    const prefix = tagPrefixOf(tagRaw);
    const attrs = parseAttributesWithSpans(xml, tagEnd, bodyEnd);

    if (openTagStack.length === 0) {
      if (rootClosed || tag !== 'definitions') {
        pushMalformed(
          line,
          rootClosed
            ? `Лишний XML-элемент '<${tagRaw}>' после закрытия корневого элемента definitions.`
            : `Корневым элементом BPMN XML должен быть 'definitions', а не '<${tagRaw}>'.`
        );
        haltedMalformed = true;
        break;
      }
      rootDefinitionsCount++;
      if (selfClosing) {
        rootClosed = true;
      }
    }
    if (!selfClosing) {
      openTagStack.push({ tagRaw, line });
    }

    if (tag === 'extensionElements') {
      model.extensionElementsCount++;
      if (nodeStack.length > 0) nodeStack[nodeStack.length - 1].hasExtensionElements = true;
      if (currentFlow) currentFlow.hasExtensionElements = true;
      if (!selfClosing) inExtensionDepth++;
      continue;
    }
    if (inExtensionDepth > 0) continue;

    if (
      detectedBpmnPrefix === null &&
      (tag === 'definitions' || tag === 'process' || tag === 'collaboration' || BPMN_NODE_TAGS.has(tag))
    ) {
      detectedBpmnPrefix = prefix;
    }
    if (detectedBpmndiPrefix === null && (tag === 'BPMNShape' || tag === 'BPMNEdge' || tag === 'BPMNPlane')) {
      detectedBpmndiPrefix = prefix;
    }
    if (detectedDcPrefix === null && tag === 'Bounds') detectedDcPrefix = prefix;
    if (detectedDiPrefix === null && tag === 'waypoint') detectedDiPrefix = prefix;

    const idAttr = attrs.get('id');
    const idVal = idAttr?.value ?? '';
    if (idVal && seenIds.has(idVal)) {
      model.diagnostics.push({
        code: 'BPMN-DUPLICATE-ID',
        severity: 'error',
        elementId: idVal,
        line,
        messageRu: `Дублирующийся идентификатор элемента BPMN: '${idVal}'.`,
      });
    } else if (idVal) {
      seenIds.add(idVal);
    }

    if (tag === 'definitions') {
      if (idVal) model.definitionsId = idVal;
    } else if (tag === 'collaboration') {
      model.collaborationId = idVal || null;
      if (selfClosing) {
        model.collaborationSpan = { start: lt, end: tagTokenEnd };
      } else {
        currentCollabStart = lt;
      }
    } else if (tag === 'process') {
      if (idVal) {
        const proc: BpmnProcess = {
          id: idVal,
          tagRaw,
          isExecutable: attrs.get('isExecutable')?.value === 'true',
          line,
          elementSpan: { start: lt, end: tagTokenEnd },
          insertOffset: selfClosing ? lt : tagTokenEnd,
          selfClosing,
          openTagEnd: tagTokenEnd,
          idSpan: idAttr?.valueSpan,
        };
        model.processes.push(proc);
        if (!selfClosing) processStack.push(proc);
      }
    } else if (tag === 'participant') {
      if (idVal) {
        const nameAttr = attrs.get('name');
        const procRef = attrs.get('processRef')?.value ?? '';
        model.participants.push({
          id: idVal,
          tagRaw,
          name: nameAttr?.value ?? '',
          processRef: procRef,
          line,
          idSpan: idAttr?.valueSpan,
          nameSpan: nameAttr?.valueSpan,
          attrInsertOffset,
          elementSpan: { start: lt, end: tagTokenEnd },
        });
      }
    } else if (tag === 'lane') {
      if (idVal) {
        const nameAttr = attrs.get('name');
        const lane: BpmnLane = {
          id: idVal,
          tagRaw,
          name: nameAttr?.value ?? '',
          processId: processStack.length > 0 ? processStack[processStack.length - 1].id : null,
          flowNodeRefs: [],
          flowNodeRefSpans: [],
          line,
          idSpan: idAttr?.valueSpan,
          nameSpan: nameAttr?.valueSpan,
          attrInsertOffset,
          elementSpan: { start: lt, end: tagTokenEnd },
        };
        model.lanes.push(lane);
        if (!selfClosing) laneStack.push(lane);
      }
    } else if (tag === 'flowNodeRef' && !selfClosing && laneStack.length > 0) {
      const closeLt = xml.indexOf('</', i);
      if (closeLt !== -1) {
        const closeGt = findTagClose(xml, closeLt + 2);
        if (closeGt !== -1) {
          const closeName = xml.slice(closeLt + 2, closeGt).trim();
          const refText = unescapeXml(xml.slice(i, closeLt).trim());
          const topLane = laneStack[laneStack.length - 1];
          if (refText) {
            topLane.flowNodeRefs.push(refText);
            topLane.flowNodeRefSpans.push({
              refId: refText,
              elementSpan: { start: lt, end: closeGt + 1 },
            });
          }
          if (closeName === tagRaw) {
            openTagStack.pop();
            i = closeGt + 1;
          } else {
            pushMalformed(
              lineNumberAt(xml, closeLt),
              `Несовпадение закрывающего XML-тега '</${closeName}>' (ожидался '</${tagRaw}>').`
            );
            haltedMalformed = true;
            break;
          }
        }
      }
    } else if (tag === 'timerEventDefinition') {
      if (nodeStack.length > 0) {
        nodeStack[nodeStack.length - 1].hasTimerEventDefinition = true;
      }
    } else if (BPMN_NODE_TAGS.has(tag)) {
      if (idVal) {
        const nameAttr = attrs.get('name');
        const node: BpmnNode = {
          id: idVal,
          tag: tag as BpmnNodeTag,
          tagRaw,
          name: nameAttr?.value ?? '',
          processId: processStack.length > 0 ? processStack[processStack.length - 1].id : null,
          parentId: nodeStack.length > 0 ? nodeStack[nodeStack.length - 1].id : null,
          attachedToRef: attrs.get('attachedToRef')?.value ?? null,
          hasExtensionElements: false,
          hasTimerEventDefinition: false,
          line,
          idSpan: idAttr?.valueSpan,
          nameSpan: nameAttr?.valueSpan,
          attrInsertOffset,
          elementSpan: { start: lt, end: tagTokenEnd },
          selfClosing,
        };
        model.nodes.push(node);
        if (!selfClosing) nodeStack.push(node);
      }
    } else if (tag === 'sequenceFlow' || tag === 'messageFlow') {
      if (idVal) {
        const nameAttr = attrs.get('name');
        const flow: BpmnFlow = {
          id: idVal,
          tagRaw,
          isMessage: tag === 'messageFlow',
          sourceRef: attrs.get('sourceRef')?.value ?? '',
          targetRef: attrs.get('targetRef')?.value ?? '',
          name: nameAttr?.value ?? '',
          condition: null,
          processId: processStack.length > 0 ? processStack[processStack.length - 1].id : null,
          hasExtensionElements: false,
          line,
          idSpan: idAttr?.valueSpan,
          nameSpan: nameAttr?.valueSpan,
          attrInsertOffset,
          elementSpan: { start: lt, end: tagTokenEnd },
          selfClosing,
          openTagEnd: tagTokenEnd,
          innerInsertOffset: selfClosing ? lt : tagTokenEnd,
        };
        model.flows.push(flow);
        if (!selfClosing) currentFlow = flow;
      }
    } else if (tag === 'conditionExpression' && !selfClosing && currentFlow) {
      let searchFrom = i;
      const afterWs = xml.slice(i).search(/\S/);
      if (afterWs !== -1 && xml.startsWith('<![CDATA[', i + afterWs)) {
        const cdataEnd = xml.indexOf(']]>', i + afterWs + 9);
        if (cdataEnd === -1) {
          pushMalformed(line, 'Незакрытая секция CDATA внутри conditionExpression.');
          haltedMalformed = true;
          break;
        }
        searchFrom = cdataEnd + 3;
      }
      const closeLt = xml.indexOf('</', searchFrom);
      if (closeLt !== -1) {
        const closeGt = findTagClose(xml, closeLt + 2);
        if (closeGt !== -1) {
          const closeName = xml.slice(closeLt + 2, closeGt).trim();
          const rawCond = xml.slice(i, closeLt);
          const trimmed = rawCond.trim();
          let condText: string;
          if (trimmed.startsWith('<![CDATA[') && trimmed.endsWith(']]>')) {
            condText = trimmed.slice(9, -3).trim();
          } else {
            condText = unescapeXml(trimmed);
          }
          if (condText) currentFlow.condition = condText;
          currentFlow.conditionSpan = {
            outer: { start: lt, end: closeGt + 1 },
            inner: { start: i, end: closeLt },
            tagRaw,
          };
          if (closeName === tagRaw) {
            openTagStack.pop();
            i = closeGt + 1;
          } else {
            pushMalformed(
              lineNumberAt(xml, closeLt),
              `Несовпадение закрывающего XML-тега '</${closeName}>' (ожидался '</${tagRaw}>').`
            );
            haltedMalformed = true;
            break;
          }
        }
      }
    } else if (tag === 'BPMNShape') {
      const elem = attrs.get('bpmnElement')?.value ?? '';
      if (elem && !selfClosing) {
        currentShape = {
          id: idVal,
          bpmnElement: elem,
          bounds: { x: 0, y: 0, width: 100, height: 60 },
          isHorizontal: attrs.get('isHorizontal')?.value === 'true' ? true : undefined,
          line,
          elementSpan: { start: lt, end: tagTokenEnd },
          boundsSpan: { start: lt, end: tagTokenEnd },
          boundsAttrSpans: {},
        };
      }
    } else if (tag === 'Bounds' && currentShape) {
      const xa = attrs.get('x');
      const ya = attrs.get('y');
      const wa = attrs.get('width');
      const ha = attrs.get('height');
      const x = parseFiniteNum(xa?.value);
      const y = parseFiniteNum(ya?.value);
      const width = parseFiniteNum(wa?.value);
      const height = parseFiniteNum(ha?.value);
      if (x !== null && y !== null && width !== null && height !== null) {
        currentShape.bounds = {
          x,
          y,
          width: Math.max(20, width),
          height: Math.max(20, height),
        };
        currentShape.boundsSpan = { start: lt, end: tagTokenEnd };
        currentShape.boundsAttrSpans = { x: xa, y: ya, width: wa, height: ha };
        model.shapes.push(currentShape);
        model.shapeByElement[currentShape.bpmnElement] = currentShape;
      }
    } else if (tag === 'BPMNEdge') {
      const elem = attrs.get('bpmnElement')?.value ?? '';
      if (elem) {
        const edge: BpmnEdge = {
          id: idVal,
          bpmnElement: elem,
          waypoints: [],
          line,
          elementSpan: { start: lt, end: tagTokenEnd },
        };
        model.edges.push(edge);
        if (!selfClosing) currentEdge = edge;
      }
    } else if (tag === 'waypoint' && currentEdge) {
      const x = parseFiniteNum(attrs.get('x')?.value);
      const y = parseFiniteNum(attrs.get('y')?.value);
      if (x !== null && y !== null) {
        currentEdge.waypoints.push({ x, y });
      }
    }
  }

  if (!haltedMalformed) {
    if (openTagStack.length > 0) {
      const unclosed = openTagStack[openTagStack.length - 1];
      pushMalformed(unclosed.line, `Незакрытый XML-элемент '<${unclosed.tagRaw}>'.`);
    } else if (rootDefinitionsCount === 0) {
      pushMalformed(1, 'Документ не содержит корневого элемента BPMN <definitions>.');
    }
  }

  if (detectedBpmnPrefix !== null) model.bpmnPrefix = detectedBpmnPrefix;
  if (detectedBpmndiPrefix !== null) model.bpmndiPrefix = detectedBpmndiPrefix;
  if (detectedDcPrefix !== null) model.dcPrefix = detectedDcPrefix;
  if (detectedDiPrefix !== null) model.diPrefix = detectedDiPrefix;

  runSemanticValidation(model);
  return model;
}

function runSemanticValidation(model: BpmnDocumentModel): void {
  const procSet = new Set(model.processes.map((p) => p.id));
  const nodeProc = new Map<string, string | null>();
  for (const n of model.nodes) nodeProc.set(n.id, n.processId);
  const participantSet = new Set(model.participants.map((p) => p.id));

  for (const p of model.participants) {
    if (p.processRef && !procSet.has(p.processRef)) {
      model.diagnostics.push({
        code: 'BPMN-REF-BROKEN',
        severity: 'error',
        elementId: p.id,
        line: p.line,
        messageRu: `Пул '${p.id}' ссылается на несуществующий процесс '${p.processRef}'.`,
      });
    }
  }

  const incomingSeq = new Map<string, number>();
  const outgoingSeq = new Map<string, number>();
  const connectedAny = new Set<string>();

  for (const f of model.flows) {
    const srcOk = nodeProc.has(f.sourceRef) || (f.isMessage && participantSet.has(f.sourceRef));
    const tgtOk = nodeProc.has(f.targetRef) || (f.isMessage && participantSet.has(f.targetRef));
    if (!srcOk || !tgtOk) {
      model.diagnostics.push({
        code: 'BPMN-REF-BROKEN',
        severity: 'error',
        elementId: f.id,
        line: f.line,
        messageRu: `Поток '${f.id}' ссылается на несуществующий элемент (${f.sourceRef} -> ${f.targetRef}).`,
      });
      continue;
    }

    connectedAny.add(f.sourceRef);
    connectedAny.add(f.targetRef);

    const srcProc = nodeProc.get(f.sourceRef) ?? null;
    const tgtProc = nodeProc.get(f.targetRef) ?? null;

    if (f.isMessage) {
      if (srcProc && tgtProc && srcProc === tgtProc) {
        model.diagnostics.push({
          code: 'BPMN-MSG-SAME-POOL',
          severity: 'error',
          elementId: f.id,
          line: f.line,
          messageRu: `messageFlow '${f.id}' не может соединять элементы внутри одного процесса '${srcProc}'.`,
        });
      }
    } else {
      outgoingSeq.set(f.sourceRef, (outgoingSeq.get(f.sourceRef) ?? 0) + 1);
      incomingSeq.set(f.targetRef, (incomingSeq.get(f.targetRef) ?? 0) + 1);
      if (srcProc && tgtProc && srcProc !== tgtProc) {
        model.diagnostics.push({
          code: 'BPMN-SEQ-CROSS-POOL',
          severity: 'error',
          elementId: f.id,
          line: f.line,
          messageRu: `sequenceFlow '${f.id}' пересекает границу пулов ('${srcProc}' -> '${tgtProc}'). Используйте messageFlow.`,
        });
      }
    }
  }

  for (const n of model.nodes) {
    if (n.tag === 'startEvent' && (incomingSeq.get(n.id) ?? 0) > 0) {
      model.diagnostics.push({
        code: 'BPMN-START-INCOMING',
        severity: 'error',
        elementId: n.id,
        line: n.line,
        messageRu: `startEvent '${n.id}' не может иметь входящих sequenceFlow.`,
      });
    }
    if (n.tag === 'endEvent' && (outgoingSeq.get(n.id) ?? 0) > 0) {
      model.diagnostics.push({
        code: 'BPMN-END-OUTGOING',
        severity: 'error',
        elementId: n.id,
        line: n.line,
        messageRu: `endEvent '${n.id}' не может иметь исходящих sequenceFlow.`,
      });
    }
    if (
      (n.tag.endsWith('Task') || n.tag === 'task' || n.tag.endsWith('Gateway')) &&
      !connectedAny.has(n.id)
    ) {
      model.diagnostics.push({
        code: 'BPMN-ISOLATED-NODE',
        severity: 'warning',
        elementId: n.id,
        line: n.line,
        messageRu: `Узел '${n.id}' (${n.tag}) не связан ни с одним потоком.`,
      });
    }
    if (!model.shapeByElement[n.id]) {
      model.diagnostics.push({
        code: 'BPMN-MISSING-DI',
        severity: 'warning',
        elementId: n.id,
        line: n.line,
        messageRu: `Для узла '${n.id}' отсутствует геометрия dc:Bounds.`,
      });
    }
  }
}

/**
 * Validate OMG BPMN 2.0 XML and emit diagnostic codes matching `crates/tikzarium-core/src/bpmn.rs`.
 */
export function validateBpmnSemantics(xml: string): BpmnValidationReport {
  const model = parseBpmnDocument(xml);
  const ok = model.diagnostics.every((d) => d.severity !== 'error');
  return {
    ok,
    nodeCount: model.nodes.length,
    flowCount: model.flows.length,
    participantCount: model.participants.length,
    laneCount: model.lanes.length,
    extensionElementsCount: model.extensionElementsCount,
    hasXxe: model.hasXxe,
    diagnostics: model.diagnostics,
  };
}

// ============================================================================
// Surgical XML Patch Operations (via applyCheckedSourcePatch)
// ============================================================================

/**
 * Move/resize `<dc:Bounds>` for a given `bpmnElement` ID without rewriting the rest of the XML.
 * Creates a `<bpmndi:BPMNShape>` entry if missing and `<bpmndi:BPMNPlane>` exists.
 */
export function moveBpmnShapeBoundsInXml(
  xml: string,
  elementId: string,
  nextX: number,
  nextY: number,
  nextW?: number,
  nextH?: number
): BpmnPatchResult {
  const checked = ensureSafeForPatch(xml);
  if ('errorRu' in checked) {
    return { ok: false, nextXml: xml, summaryRu: 'Перемещение фигуры BPMN', errorRu: checked.errorRu };
  }
  const model = checked;
  if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
    return { ok: false, nextXml: xml, summaryRu: 'Перемещение фигуры BPMN', errorRu: 'Некорректные координаты x/y.' };
  }
  const targetX = Math.round(nextX * 10) / 10;
  const targetY = Math.round(nextY * 10) / 10;

  const shape = model.shapeByElement[elementId];
  if (!shape) {
    if (model.planeInsertOffset === null) {
      return {
        ok: false,
        nextXml: xml,
        summaryRu: 'Добавление dc:Bounds',
        errorRu: `Секция BPMNPlane не найдена для создания dc:Bounds элемента '${elementId}'.`,
      };
    }
    const w = Math.max(20, Math.round((nextW ?? 110) * 10) / 10);
    const h = Math.max(20, Math.round((nextH ?? 60) * 10) / 10);
    const eol = detectDocumentLineEnding(xml);
    const planeIndent = lineIndentAt(xml, model.planeInsertOffset);
    const innerIndent = `${planeIndent}  `;
    const snippet =
      `${innerIndent}<${model.bpmndiPrefix}BPMNShape id="${escapeXmlAttr(elementId)}_di" bpmnElement="${escapeXmlAttr(elementId)}">${eol}` +
      `${innerIndent}  <${model.dcPrefix}Bounds x="${formatCoord(targetX)}" y="${formatCoord(targetY)}" width="${formatCoord(w)}" height="${formatCoord(h)}" />${eol}` +
      `${innerIndent}</${model.bpmndiPrefix}BPMNShape>${eol}`;
    return applyMultiSpanBpmnPatch(
      xml,
      [{ start: model.planeInsertOffset, end: model.planeInsertOffset, replacement: snippet }],
      `Добавлена геометрия dc:Bounds для '${elementId}'`
    );
  }

  const targetW = nextW !== undefined && Number.isFinite(nextW) ? Math.max(20, Math.round(nextW * 10) / 10) : shape.bounds.width;
  const targetH = nextH !== undefined && Number.isFinite(nextH) ? Math.max(20, Math.round(nextH * 10) / 10) : shape.bounds.height;

  const edits: SingleEdit[] = [];
  const tryEdit = (key: 'x' | 'y' | 'width' | 'height', nextVal: number, curVal: number) => {
    if (nextVal === curVal) return;
    const attrSpan = shape.boundsAttrSpans[key];
    if (attrSpan) {
      edits.push({
        start: attrSpan.valueSpan.start,
        end: attrSpan.valueSpan.end,
        replacement: formatCoord(nextVal),
      });
    }
  };
  tryEdit('x', targetX, shape.bounds.x);
  tryEdit('y', targetY, shape.bounds.y);
  tryEdit('width', targetW, shape.bounds.width);
  tryEdit('height', targetH, shape.bounds.height);

  if (edits.length === 0) {
    return { ok: true, nextXml: xml, summaryRu: `Позиция '${elementId}' без изменений` };
  }
  return applyMultiSpanBpmnPatch(
    xml,
    edits,
    `Перемещён '${elementId}' -> (${formatCoord(targetX)}, ${formatCoord(targetY)})`
  );
}

/**
 * Rename an element (`@name`) across nodes, flows, participants, or lanes without touching comments or extensionElements.
 */
export function renameBpmnElementInXml(
  xml: string,
  elementId: string,
  nextName: string
): BpmnPatchResult {
  const checked = ensureSafeForPatch(xml);
  if ('errorRu' in checked) {
    return { ok: false, nextXml: xml, summaryRu: 'Переименование элемента BPMN', errorRu: checked.errorRu };
  }
  const model = checked;
  const target: { name: string; nameSpan?: BpmnSpan; attrInsertOffset: number } | undefined =
    model.nodes.find((n) => n.id === elementId) ??
    model.flows.find((f) => f.id === elementId) ??
    model.participants.find((p) => p.id === elementId) ??
    model.lanes.find((l) => l.id === elementId);

  if (!target) {
    return {
      ok: false,
      nextXml: xml,
      summaryRu: 'Переименование элемента BPMN',
      errorRu: `Элемент '${elementId}' не найден в документе BPMN.`,
    };
  }
  if (target.name === nextName) {
    return { ok: true, nextXml: xml, summaryRu: `Имя '${elementId}' без изменений` };
  }
  const escaped = escapeXmlAttr(nextName);
  if (target.nameSpan) {
    return applyMultiSpanBpmnPatch(
      xml,
      [{ start: target.nameSpan.start, end: target.nameSpan.end, replacement: escaped }],
      `Переименован '${elementId}' -> «${nextName}»`
    );
  }
  return applyMultiSpanBpmnPatch(
    xml,
    [{ start: target.attrInsertOffset, end: target.attrInsertOffset, replacement: ` name="${escaped}"` }],
    `Добавлено имя для '${elementId}' -> «${nextName}»`
  );
}

/**
 * Update, add, or remove `<conditionExpression>` on a `sequenceFlow`.
 */
export function updateBpmnSequenceFlowConditionInXml(
  xml: string,
  flowId: string,
  conditionText: string
): BpmnPatchResult {
  const checked = ensureSafeForPatch(xml);
  if ('errorRu' in checked) {
    return { ok: false, nextXml: xml, summaryRu: 'Обновление условия sequenceFlow', errorRu: checked.errorRu };
  }
  const model = checked;
  const flow = model.flows.find((f) => f.id === flowId);
  if (!flow) {
    return {
      ok: false,
      nextXml: xml,
      summaryRu: 'Обновление условия sequenceFlow',
      errorRu: `Поток '${flowId}' не найден.`,
    };
  }
  if (flow.isMessage) {
    return {
      ok: false,
      nextXml: xml,
      summaryRu: 'Обновление условия sequenceFlow',
      errorRu: `Поток '${flowId}' является messageFlow и не поддерживает conditionExpression.`,
    };
  }

  const normalizedNext = conditionText.trim();
  const normalizedCur = (flow.condition ?? '').trim();
  if (normalizedNext === normalizedCur) {
    return { ok: true, nextXml: xml, summaryRu: `Условие '${flowId}' без изменений` };
  }

  if (normalizedNext === '') {
    if (!flow.conditionSpan) {
      return { ok: true, nextXml: xml, summaryRu: `Условие '${flowId}' отсутствует` };
    }
    const expanded = expandDeletionToOwnLine(xml, flow.conditionSpan.outer);
    return applyMultiSpanBpmnPatch(
      xml,
      [{ start: expanded.start, end: expanded.end, replacement: '' }],
      `Удалено условие sequenceFlow '${flowId}'`
    );
  }

  const escaped = escapeXmlText(normalizedNext);
  if (flow.conditionSpan) {
    return applyMultiSpanBpmnPatch(
      xml,
      [{ start: flow.conditionSpan.inner.start, end: flow.conditionSpan.inner.end, replacement: escaped }],
      `Обновлено условие sequenceFlow '${flowId}'`
    );
  }

  const eol = detectDocumentLineEnding(xml);
  const flowIndent = lineIndentAt(xml, flow.elementSpan.start);
  const typeAttr = model.hasXsiNamespace
    ? ` xsi:type="${model.bpmnPrefix}tFormalExpression"`
    : '';
  const condTag = `${model.bpmnPrefix}conditionExpression`;
  const condLine = `${flowIndent}  <${condTag}${typeAttr}>${escaped}</${condTag}>${eol}`;

  if (flow.selfClosing) {
    const slashPos = xml.lastIndexOf('/>', flow.openTagEnd - 1);
    if (slashPos < flow.elementSpan.start) {
      return {
        ok: false,
        nextXml: xml,
        summaryRu: 'Обновление условия sequenceFlow',
        errorRu: `Не удалось определить закрытие тега '${flowId}'.`,
      };
    }
    // Preserve optional space before `/>` cleanly by replacing from slashPos (or space before it).
    const replaceStart = slashPos > 0 && xml[slashPos - 1] === ' ' ? slashPos - 1 : slashPos;
    return applyMultiSpanBpmnPatch(
      xml,
      [
        {
          start: replaceStart,
          end: flow.openTagEnd,
          replacement: `>${eol}${condLine}${flowIndent}</${flow.tagRaw}>`,
        },
      ],
      `Добавлено условие sequenceFlow '${flowId}'`
    );
  }

  return applyMultiSpanBpmnPatch(
    xml,
    [{ start: flow.innerInsertOffset, end: flow.innerInsertOffset, replacement: condLine }],
    `Добавлено условие sequenceFlow '${flowId}'`
  );
}

export interface InsertBpmnNodeOptions {
  processId: string;
  tag: BpmnNodeTag;
  id: string;
  name: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
}

function defaultNodeDimensions(tag: BpmnNodeTag): { width: number; height: number } {
  if (tag.endsWith('Event')) return { width: 36, height: 36 };
  if (tag.endsWith('Gateway')) return { width: 50, height: 50 };
  if (tag === 'subProcess') return { width: 160, height: 96 };
  return { width: 120, height: 64 };
}

/**
 * Surgically insert a BPMN node into `<process>` and its `<bpmndi:BPMNShape>` into `<bpmndi:BPMNPlane>`.
 */
export function insertBpmnNodeInXml(
  xml: string,
  opts: InsertBpmnNodeOptions
): BpmnPatchResult {
  const checked = ensureSafeForPatch(xml);
  if ('errorRu' in checked) {
    return { ok: false, nextXml: xml, summaryRu: 'Вставка узла BPMN', errorRu: checked.errorRu };
  }
  const model = checked;
  const id = opts.id.trim();
  if (!id || /[\s"'<>]/.test(id)) {
    return { ok: false, nextXml: xml, summaryRu: 'Вставка узла BPMN', errorRu: `Некорректный id узла: '${opts.id}'.` };
  }
  if (
    model.nodes.some((n) => n.id === id) ||
    model.flows.some((f) => f.id === id) ||
    model.participants.some((p) => p.id === id) ||
    model.processes.some((p) => p.id === id)
  ) {
    return { ok: false, nextXml: xml, summaryRu: 'Вставка узла BPMN', errorRu: `Элемент с id '${id}' уже существует.` };
  }
  const proc = model.processes.find((p) => p.id === opts.processId);
  if (!proc) {
    return {
      ok: false,
      nextXml: xml,
      summaryRu: 'Вставка узла BPMN',
      errorRu: `Процесс '${opts.processId}' не найден.`,
    };
  }

  const eol = detectDocumentLineEnding(xml);
  const procIndent = lineIndentAt(xml, proc.elementSpan.start);
  const nodeIndent = `${procIndent}  `;
  const dims = defaultNodeDimensions(opts.tag);
  const w = Math.max(20, Math.round((opts.width ?? dims.width) * 10) / 10);
  const h = Math.max(20, Math.round((opts.height ?? dims.height) * 10) / 10);
  const x = Math.round(opts.x * 10) / 10;
  const y = Math.round(opts.y * 10) / 10;
  const nameAttr = opts.name ? ` name="${escapeXmlAttr(opts.name)}"` : '';
  const nodeLine = `${nodeIndent}<${model.bpmnPrefix}${opts.tag} id="${escapeXmlAttr(id)}"${nameAttr} />${eol}`;

  const edits: SingleEdit[] = [];
  if (proc.selfClosing) {
    const slashPos = xml.lastIndexOf('/>', proc.openTagEnd - 1);
    const replaceStart = slashPos > 0 && xml[slashPos - 1] === ' ' ? slashPos - 1 : slashPos;
    edits.push({
      start: replaceStart,
      end: proc.openTagEnd,
      replacement: `>${eol}${nodeLine}${procIndent}</${proc.tagRaw}>`,
    });
  } else {
    edits.push({ start: proc.insertOffset, end: proc.insertOffset, replacement: nodeLine });
  }

  if (model.planeInsertOffset !== null) {
    const planeIndent = lineIndentAt(xml, model.planeInsertOffset);
    const sIndent = `${planeIndent}  `;
    const shapeSnippet =
      `${sIndent}<${model.bpmndiPrefix}BPMNShape id="${escapeXmlAttr(id)}_di" bpmnElement="${escapeXmlAttr(id)}">${eol}` +
      `${sIndent}  <${model.dcPrefix}Bounds x="${formatCoord(x)}" y="${formatCoord(y)}" width="${formatCoord(w)}" height="${formatCoord(h)}" />${eol}` +
      `${sIndent}</${model.bpmndiPrefix}BPMNShape>${eol}`;
    edits.push({
      start: model.planeInsertOffset,
      end: model.planeInsertOffset,
      replacement: shapeSnippet,
    });
  }

  return applyMultiSpanBpmnPatch(xml, edits, `Добавлен узел ${opts.tag} '${id}'`);
}

export interface InsertBpmnFlowOptions {
  isMessage: boolean;
  processId?: string;
  id: string;
  sourceRef: string;
  targetRef: string;
  name?: string;
}

/**
 * Surgically insert a `sequenceFlow` (into `<process>`) or `messageFlow` (into `<collaboration>`)
 * plus a `<bpmndi:BPMNEdge>` with waypoints when shapes exist.
 */
export function insertBpmnFlowInXml(
  xml: string,
  opts: InsertBpmnFlowOptions
): BpmnPatchResult {
  const checked = ensureSafeForPatch(xml);
  if ('errorRu' in checked) {
    return { ok: false, nextXml: xml, summaryRu: 'Вставка потока BPMN', errorRu: checked.errorRu };
  }
  const model = checked;
  const id = opts.id.trim();
  if (!id || /[\s"'<>]/.test(id)) {
    return { ok: false, nextXml: xml, summaryRu: 'Вставка потока BPMN', errorRu: `Некорректный id потока: '${opts.id}'.` };
  }
  if (
    model.flows.some((f) => f.id === id) ||
    model.nodes.some((n) => n.id === id) ||
    model.participants.some((p) => p.id === id)
  ) {
    return { ok: false, nextXml: xml, summaryRu: 'Вставка потока BPMN', errorRu: `Элемент с id '${id}' уже существует.` };
  }

  const srcNode = model.nodes.find((n) => n.id === opts.sourceRef);
  const tgtNode = model.nodes.find((n) => n.id === opts.targetRef);
  const srcPart = model.participants.find((p) => p.id === opts.sourceRef);
  const tgtPart = model.participants.find((p) => p.id === opts.targetRef);
  const srcOk = Boolean(srcNode || (opts.isMessage && srcPart));
  const tgtOk = Boolean(tgtNode || (opts.isMessage && tgtPart));
  if (!srcOk || !tgtOk) {
    return {
      ok: false,
      nextXml: xml,
      summaryRu: 'Вставка потока BPMN',
      errorRu: `Не найдены элементы для связи (${opts.sourceRef} -> ${opts.targetRef}).`,
    };
  }

  const eol = detectDocumentLineEnding(xml);
  const nameAttr = opts.name ? ` name="${escapeXmlAttr(opts.name)}"` : '';
  const tag = `${model.bpmnPrefix}${opts.isMessage ? 'messageFlow' : 'sequenceFlow'}`;
  const edits: SingleEdit[] = [];

  if (opts.isMessage) {
    if (model.collaborationInsertOffset === null) {
      return {
        ok: false,
        nextXml: xml,
        summaryRu: 'Вставка messageFlow',
        errorRu: 'Для добавления messageFlow требуется секция <bpmn:collaboration>.',
      };
    }
    const cIndent = lineIndentAt(xml, model.collaborationInsertOffset);
    const fIndent = `${cIndent}  `;
    const flowLine =
      `${fIndent}<${tag} id="${escapeXmlAttr(id)}"${nameAttr} sourceRef="${escapeXmlAttr(opts.sourceRef)}" targetRef="${escapeXmlAttr(opts.targetRef)}" />${eol}`;
    edits.push({
      start: model.collaborationInsertOffset,
      end: model.collaborationInsertOffset,
      replacement: flowLine,
    });
  } else {
    const targetProcId = opts.processId ?? srcNode?.processId ?? tgtNode?.processId ?? null;
    const proc = targetProcId ? model.processes.find((p) => p.id === targetProcId) : model.processes[0];
    if (!proc) {
      return {
        ok: false,
        nextXml: xml,
        summaryRu: 'Вставка sequenceFlow',
        errorRu: 'Целевой процесс для sequenceFlow не найден.',
      };
    }
    const pIndent = lineIndentAt(xml, proc.elementSpan.start);
    const fIndent = `${pIndent}  `;
    const flowLine =
      `${fIndent}<${tag} id="${escapeXmlAttr(id)}"${nameAttr} sourceRef="${escapeXmlAttr(opts.sourceRef)}" targetRef="${escapeXmlAttr(opts.targetRef)}" />${eol}`;
    if (proc.selfClosing) {
      const slashPos = xml.lastIndexOf('/>', proc.openTagEnd - 1);
      const replaceStart = slashPos > 0 && xml[slashPos - 1] === ' ' ? slashPos - 1 : slashPos;
      edits.push({
        start: replaceStart,
        end: proc.openTagEnd,
        replacement: `>${eol}${flowLine}${pIndent}</${proc.tagRaw}>`,
      });
    } else {
      edits.push({ start: proc.insertOffset, end: proc.insertOffset, replacement: flowLine });
    }
  }

  const srcShape = model.shapeByElement[opts.sourceRef];
  const tgtShape = model.shapeByElement[opts.targetRef];
  if (model.planeInsertOffset !== null && srcShape && tgtShape) {
    const planeIndent = lineIndentAt(xml, model.planeInsertOffset);
    const eIndent = `${planeIndent}  `;
    const x1 = srcShape.bounds.x + srcShape.bounds.width / 2;
    const y1 = srcShape.bounds.y + srcShape.bounds.height / 2;
    const x2 = tgtShape.bounds.x + tgtShape.bounds.width / 2;
    const y2 = tgtShape.bounds.y + tgtShape.bounds.height / 2;
    const edgeSnippet =
      `${eIndent}<${model.bpmndiPrefix}BPMNEdge id="${escapeXmlAttr(id)}_di" bpmnElement="${escapeXmlAttr(id)}">${eol}` +
      `${eIndent}  <${model.diPrefix}waypoint x="${formatCoord(x1)}" y="${formatCoord(y1)}" />${eol}` +
      `${eIndent}  <${model.diPrefix}waypoint x="${formatCoord(x2)}" y="${formatCoord(y2)}" />${eol}` +
      `${eIndent}</${model.bpmndiPrefix}BPMNEdge>${eol}`;
    edits.push({
      start: model.planeInsertOffset,
      end: model.planeInsertOffset,
      replacement: edgeSnippet,
    });
  }

  return applyMultiSpanBpmnPatch(
    xml,
    edits,
    `Добавлен ${opts.isMessage ? 'messageFlow' : 'sequenceFlow'} '${id}' (${opts.sourceRef} -> ${opts.targetRef})`
  );
}

/**
 * Surgically delete a BPMN element (node, flow, participant, or lane),
 * also removing referencing flows, lane `<flowNodeRef>` entries, and matching `BPMNShape`/`BPMNEdge`.
 */
export function deleteBpmnElementFromXml(xml: string, elementId: string): BpmnPatchResult {
  const checked = ensureSafeForPatch(xml);
  if ('errorRu' in checked) {
    return { ok: false, nextXml: xml, summaryRu: 'Удаление элемента BPMN', errorRu: checked.errorRu };
  }
  const model = checked;
  const node = model.nodes.find((n) => n.id === elementId);
  const flow = model.flows.find((f) => f.id === elementId);
  const participant = model.participants.find((p) => p.id === elementId);
  const lane = model.lanes.find((l) => l.id === elementId);

  const primary = node ?? flow ?? participant ?? lane;
  if (!primary) {
    return {
      ok: false,
      nextXml: xml,
      summaryRu: 'Удаление элемента BPMN',
      errorRu: `Элемент '${elementId}' не найден.`,
    };
  }

  const rawSpans: BpmnSpan[] = [expandDeletionToOwnLine(xml, primary.elementSpan)];
  const removedElementIds = new Set<string>([elementId]);

  if (node || participant) {
    for (const f of model.flows) {
      if (f.sourceRef === elementId || f.targetRef === elementId) {
        removedElementIds.add(f.id);
        rawSpans.push(expandDeletionToOwnLine(xml, f.elementSpan));
      }
    }
  }
  if (node) {
    for (const l of model.lanes) {
      for (const ref of l.flowNodeRefSpans) {
        if (ref.refId === elementId) {
          rawSpans.push(expandDeletionToOwnLine(xml, ref.elementSpan));
        }
      }
    }
  }
  for (const s of model.shapes) {
    if (removedElementIds.has(s.bpmnElement)) {
      rawSpans.push(expandDeletionToOwnLine(xml, s.elementSpan));
    }
  }
  for (const e of model.edges) {
    if (removedElementIds.has(e.bpmnElement)) {
      rawSpans.push(expandDeletionToOwnLine(xml, e.elementSpan));
    }
  }

  const merged = mergeSpans(rawSpans);
  const edits: SingleEdit[] = merged.map((s) => ({ start: s.start, end: s.end, replacement: '' }));
  return applyMultiSpanBpmnPatch(
    xml,
    edits,
    `Удалён элемент '${elementId}'` + (removedElementIds.size > 1 ? ` (+${removedElementIds.size - 1} связей)` : '')
  );
}

// ============================================================================
// History Stack (Undo / Redo)
// ============================================================================

export function createBpmnHistory(
  initialXml: string,
  labelRu = 'Исходный BPMN 2.0 XML'
): BpmnHistoryStack {
  return { entries: [{ xml: initialXml, labelRu }], index: 0 };
}

export function canUndoBpmnHistory(stack: BpmnHistoryStack): boolean {
  return stack.index > 0;
}

export function canRedoBpmnHistory(stack: BpmnHistoryStack): boolean {
  return stack.index < stack.entries.length - 1;
}

export function pushBpmnHistory(
  stack: BpmnHistoryStack,
  nextXml: string,
  labelRu = 'Изменение BPMN XML'
): BpmnHistoryStack {
  const current = stack.entries[stack.index];
  if (current && current.xml === nextXml) return stack;
  const trimmed = stack.entries.slice(0, stack.index + 1);
  trimmed.push({ xml: nextXml, labelRu });
  const overflow = trimmed.length - MAX_HISTORY_ENTRIES;
  if (overflow > 0) {
    const sliced = trimmed.slice(overflow);
    return { entries: sliced, index: sliced.length - 1 };
  }
  return { entries: trimmed, index: trimmed.length - 1 };
}

export function undoBpmnHistory(
  stack: BpmnHistoryStack
): { stack: BpmnHistoryStack; entry: BpmnHistoryEntry } | null {
  if (!canUndoBpmnHistory(stack)) return null;
  const nextIndex = stack.index - 1;
  return {
    stack: { entries: stack.entries, index: nextIndex },
    entry: stack.entries[nextIndex],
  };
}

export function redoBpmnHistory(
  stack: BpmnHistoryStack
): { stack: BpmnHistoryStack; entry: BpmnHistoryEntry } | null {
  if (!canRedoBpmnHistory(stack)) return null;
  const nextIndex = stack.index + 1;
  return {
    stack: { entries: stack.entries, index: nextIndex },
    entry: stack.entries[nextIndex],
  };
}

// ============================================================================
// Audited Preview SVG Builder
// ============================================================================

function gatewaySymbol(tag: BpmnNodeTag): string {
  switch (tag) {
    case 'parallelGateway':
      return '+';
    case 'inclusiveGateway':
      return '○';
    case 'exclusiveGateway':
      return '×';
    default:
      return '◇';
  }
}

export function buildBpmnPreviewSvg(model: BpmnDocumentModel): string {
  const boundsMap = new Map<string, BpmnBounds>();
  let minX = 0;
  let minY = 0;
  let maxX = 760;
  let maxY = 380;

  for (const p of model.participants) {
    const s = model.shapeByElement[p.id];
    if (s) {
      const b = s.bounds;
      minX = Math.min(minX, b.x - 24);
      minY = Math.min(minY, b.y - 24);
      maxX = Math.max(maxX, b.x + b.width + 24);
      maxY = Math.max(maxY, b.y + b.height + 24);
      boundsMap.set(p.id, b);
    }
  }
  for (const l of model.lanes) {
    const s = model.shapeByElement[l.id];
    if (s) boundsMap.set(l.id, s.bounds);
  }
  model.nodes.forEach((n, idx) => {
    const s = model.shapeByElement[n.id];
    const b: BpmnBounds = s
      ? s.bounds
      : {
          x: 60 + (idx % 5) * 160,
          y: 80 + Math.floor(idx / 5) * 120,
          width: defaultNodeDimensions(n.tag).width,
          height: defaultNodeDimensions(n.tag).height,
        };
    minX = Math.min(minX, b.x - 32);
    minY = Math.min(minY, b.y - 32);
    maxX = Math.max(maxX, b.x + b.width + 32);
    maxY = Math.max(maxY, b.y + b.height + 32);
    boundsMap.set(n.id, b);
  });

  const w = Math.max(360, maxX - minX);
  const h = Math.max(220, maxY - minY);
  const edgeWaypoints = new Map<string, BpmnWaypoint[]>();
  for (const e of model.edges) {
    if (e.waypoints.length >= 2) edgeWaypoints.set(e.bpmnElement, e.waypoints);
  }

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX.toFixed(1)} ${minY.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}" width="${Math.round(w)}" height="${Math.round(h)}">`,
    `  <defs>`,
    `    <marker id="bpmn-seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `      <path d="M 0 0 L 10 5 L 0 10 z" fill="#1e293b"/>`,
    `    </marker>`,
    `    <marker id="bpmn-msg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `      <path d="M 0 0 L 10 5 L 0 10 z" fill="#ffffff" stroke="#475569" stroke-width="1.2"/>`,
    `    </marker>`,
    `  </defs>`,
    `  <rect x="${minX.toFixed(1)}" y="${minY.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#ffffff"/>`,
  ];

  // Pools
  for (const p of model.participants) {
    const b = boundsMap.get(p.id);
    if (!b) continue;
    lines.push(
      `  <rect x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.width.toFixed(1)}" height="${b.height.toFixed(1)}" fill="#f8fafc" stroke="#64748b" stroke-width="1.5"/>`,
      `  <line x1="${(b.x + 28).toFixed(1)}" y1="${b.y.toFixed(1)}" x2="${(b.x + 28).toFixed(1)}" y2="${(b.y + b.height).toFixed(1)}" stroke="#64748b" stroke-width="1.2"/>`,
      `  <text x="${(b.x + 36).toFixed(1)}" y="${(b.y + 18).toFixed(1)}" font-family="sans-serif" font-size="12" font-weight="bold" fill="#0f172a">${escapeXmlText(p.name || p.id)}</text>`
    );
  }

  // Lanes
  for (const l of model.lanes) {
    const b = boundsMap.get(l.id);
    if (!b) continue;
    lines.push(
      `  <rect x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.width.toFixed(1)}" height="${b.height.toFixed(1)}" fill="none" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 3"/>`,
      `  <text x="${(b.x + 10).toFixed(1)}" y="${(b.y + 16).toFixed(1)}" font-family="sans-serif" font-size="10" fill="#475569">${escapeXmlText(l.name || l.id)}</text>`
    );
  }

  // Flows
  for (const f of model.flows) {
    const sb = boundsMap.get(f.sourceRef);
    const tb = boundsMap.get(f.targetRef);
    const wps = edgeWaypoints.get(f.id);
    let pts: BpmnWaypoint[] | null = null;
    if (wps && wps.length >= 2) {
      pts = wps;
    } else if (sb && tb) {
      pts = [
        { x: sb.x + sb.width / 2, y: sb.y + sb.height / 2 },
        { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 },
      ];
    }
    if (!pts) continue;
    const dAttr = pts
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
    const dash = f.isMessage ? ' stroke-dasharray="5 4"' : '';
    const stroke = f.isMessage ? '#475569' : '#1e293b';
    const marker = f.isMessage ? 'bpmn-msg-arrow' : 'bpmn-seq-arrow';
    lines.push(
      `  <path d="${dAttr}" fill="none" stroke="${stroke}" stroke-width="1.4"${dash} marker-end="url(#${marker})"/>`
    );
    const lbl = f.name || (f.condition ? `[${f.condition}]` : '');
    if (lbl) {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      lines.push(
        `  <text x="${((p0.x + p1.x) / 2).toFixed(1)}" y="${((p0.y + p1.y) / 2 - 6).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#334155">${escapeXmlText(lbl)}</text>`
      );
    }
  }

  // Nodes (subProcess first so child nodes render on top)
  const sortedNodes = model.nodes.slice().sort((a, b) => {
    const aw = a.tag === 'subProcess' ? 0 : 1;
    const bw = b.tag === 'subProcess' ? 0 : 1;
    return aw - bw;
  });

  for (const n of sortedNodes) {
    const b = boundsMap.get(n.id);
    if (!b) continue;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const label = escapeXmlText(n.name || n.id);
    if (n.tag.endsWith('Event')) {
      const r = Math.min(26, Math.max(14, Math.min(b.width, b.height) / 2));
      const sw = n.tag === 'endEvent' ? 3.2 : 1.6;
      lines.push(
        `  <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="#ffffff" stroke="#0f172a" stroke-width="${sw}"/>`
      );
      if (n.tag.startsWith('intermediate') || n.tag === 'boundaryEvent') {
        lines.push(
          `  <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${Math.max(8, r - 3.5).toFixed(1)}" fill="none" stroke="#0f172a" stroke-width="1.2"/>`
        );
      }
      if (n.hasTimerEventDefinition) {
        lines.push(
          `  <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="none" stroke="#0f172a" stroke-width="1"/>`,
          `  <path d="M ${cx.toFixed(1)} ${(cy - 4).toFixed(1)} L ${cx.toFixed(1)} ${cy.toFixed(1)} L ${(cx + 3).toFixed(1)} ${(cy + 2).toFixed(1)}" fill="none" stroke="#0f172a" stroke-width="1"/>`
        );
      }
      lines.push(
        `  <text x="${cx.toFixed(1)}" y="${(cy + r + 13).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#0f172a">${label}</text>`
      );
    } else if (n.tag.endsWith('Gateway')) {
      const hw = b.width / 2;
      const hh = b.height / 2;
      const sym = gatewaySymbol(n.tag);
      lines.push(
        `  <polygon points="${cx.toFixed(1)},${(cy - hh).toFixed(1)} ${(cx + hw).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + hh).toFixed(1)} ${(cx - hw).toFixed(1)},${cy.toFixed(1)}" fill="#fef3c7" stroke="#92400e" stroke-width="1.8"/>`,
        `  <text x="${cx.toFixed(1)}" y="${(cy + 5.5).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="bold" fill="#78350f">${escapeXmlText(sym)}</text>`,
        `  <text x="${cx.toFixed(1)}" y="${(cy + hh + 12).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#0f172a">${label}</text>`
      );
    } else if (n.tag === 'textAnnotation') {
      lines.push(
        `  <path d="M ${(b.x + 12).toFixed(1)} ${b.y.toFixed(1)} L ${b.x.toFixed(1)} ${b.y.toFixed(1)} L ${b.x.toFixed(1)} ${(b.y + b.height).toFixed(1)} L ${(b.x + 12).toFixed(1)} ${(b.y + b.height).toFixed(1)}" fill="none" stroke="#475569" stroke-width="1.4"/>`,
        `  <text x="${(b.x + 10).toFixed(1)}" y="${(cy + 4).toFixed(1)}" font-family="sans-serif" font-size="10" fill="#334155">${label}</text>`
      );
    } else {
      const fill = n.tag === 'subProcess' ? '#f0fdf4' : '#eff6ff';
      const stroke = n.tag === 'subProcess' ? '#15803d' : '#1d4ed8';
      lines.push(
        `  <rect x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.width.toFixed(1)}" height="${b.height.toFixed(1)}" rx="8" ry="8" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`,
        `  <text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#0f172a">${label}</text>`
      );
      if (n.tag === 'subProcess') {
        lines.push(
          `  <rect x="${(cx - 6).toFixed(1)}" y="${(b.y + b.height - 15).toFixed(1)}" width="12" height="12" fill="#ffffff" stroke="${stroke}" stroke-width="1"/>`,
          `  <text x="${cx.toFixed(1)}" y="${(b.y + b.height - 5.5).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="${stroke}">+</text>`
        );
      }
    }
  }

  lines.push(`</svg>`);
  return `${lines.join('\n')}\n`;
}

// ============================================================================
// 5 Rich BPMN 2.0 Presets
// ============================================================================

export const BPMN_PRESETS: readonly BpmnPresetSpec[] = [
  {
    id: 'order-fulfillment',
    labelRu: '1. Выполнение заказа',
    shortDescRu: 'startEvent → userTask → exclusiveGateway → parallelGateway → serviceTask / endEvent',
    suggestedFilename: 'order_fulfillment.bpmn',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  id="Defs_Order">
  <!-- Эталонный процесс обработки заказа -->
  <bpmn:process id="Proc_Order" isExecutable="false">
    <bpmn:startEvent id="Start_Order" name="Заказ получен" />
    <bpmn:userTask id="Task_Review" name="Проверить заказ" />
    <bpmn:exclusiveGateway id="Gw_Approved" name="Одобрен?" />
    <bpmn:parallelGateway id="Gw_Split" name="Параллельно" />
    <bpmn:serviceTask id="Task_Charge" name="Списать оплату" />
    <bpmn:serviceTask id="Task_Ship" name="Отгрузить" />
    <bpmn:endEvent id="End_Done" name="Выполнен" />
    <bpmn:endEvent id="End_Rejected" name="Отклонён" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_Order" targetRef="Task_Review" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Review" targetRef="Gw_Approved" />
    <bpmn:sequenceFlow id="Flow_Yes" name="Да" sourceRef="Gw_Approved" targetRef="Gw_Split">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">approved == true</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_No" name="Нет" sourceRef="Gw_Approved" targetRef="End_Rejected">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">approved == false</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_P1" sourceRef="Gw_Split" targetRef="Task_Charge" />
    <bpmn:sequenceFlow id="Flow_P2" sourceRef="Gw_Split" targetRef="Task_Ship" />
    <bpmn:sequenceFlow id="Flow_End1" sourceRef="Task_Charge" targetRef="End_Done" />
    <bpmn:sequenceFlow id="Flow_End2" sourceRef="Task_Ship" targetRef="End_Done" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diag_Order">
    <bpmndi:BPMNPlane id="Plane_Order" bpmnElement="Proc_Order">
      <bpmndi:BPMNShape id="Start_Order_di" bpmnElement="Start_Order">
        <dc:Bounds x="40" y="132" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Review_di" bpmnElement="Task_Review">
        <dc:Bounds x="130" y="118" width="128" height="64" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gw_Approved_di" bpmnElement="Gw_Approved">
        <dc:Bounds x="310" y="125" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gw_Split_di" bpmnElement="Gw_Split">
        <dc:Bounds x="425" y="125" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Charge_di" bpmnElement="Task_Charge">
        <dc:Bounds x="530" y="52" width="128" height="60" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Ship_di" bpmnElement="Task_Ship">
        <dc:Bounds x="530" y="182" width="128" height="60" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Done_di" bpmnElement="End_Done">
        <dc:Bounds x="716" y="132" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Rejected_di" bpmnElement="End_Rejected">
        <dc:Bounds x="317" y="256" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="76" y="150" />
        <di:waypoint x="130" y="150" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_2_di" bpmnElement="Flow_2">
        <di:waypoint x="258" y="150" />
        <di:waypoint x="310" y="150" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Yes_di" bpmnElement="Flow_Yes">
        <di:waypoint x="360" y="150" />
        <di:waypoint x="425" y="150" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_No_di" bpmnElement="Flow_No">
        <di:waypoint x="335" y="175" />
        <di:waypoint x="335" y="256" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P1_di" bpmnElement="Flow_P1">
        <di:waypoint x="450" y="125" />
        <di:waypoint x="530" y="82" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P2_di" bpmnElement="Flow_P2">
        <di:waypoint x="450" y="175" />
        <di:waypoint x="530" y="212" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_End1_di" bpmnElement="Flow_End1">
        <di:waypoint x="658" y="82" />
        <di:waypoint x="734" y="132" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_End2_di" bpmnElement="Flow_End2">
        <di:waypoint x="658" y="212" />
        <di:waypoint x="734" y="168" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`,
  },
  {
    id: 'b2b-collaboration',
    labelRu: '2. Межпуловое B2B-взаимодействие',
    shortDescRu: 'Два пула (participant) и двусторонний обмен messageFlow',
    suggestedFilename: 'b2b_collaboration.bpmn',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  id="Defs_B2B">
  <bpmn:collaboration id="Collab_B2B">
    <bpmn:participant id="Pool_Buyer" name="Покупатель" processRef="Proc_Buyer" />
    <bpmn:participant id="Pool_Supplier" name="Поставщик" processRef="Proc_Supplier" />
    <bpmn:messageFlow id="Msg_Request" name="Заявка" sourceRef="Task_SendReq" targetRef="Start_Supplier" />
    <bpmn:messageFlow id="Msg_Invoice" name="Счёт" sourceRef="Task_IssueInv" targetRef="Catch_Invoice" />
  </bpmn:collaboration>
  <bpmn:process id="Proc_Buyer" isExecutable="false">
    <bpmn:startEvent id="Start_Buyer" name="Потребность" />
    <bpmn:userTask id="Task_SendReq" name="Отправить заявку" />
    <bpmn:intermediateCatchEvent id="Catch_Invoice" name="Счёт получен" />
    <bpmn:endEvent id="End_Buyer" name="Закрыто" />
    <bpmn:sequenceFlow id="F_B1" sourceRef="Start_Buyer" targetRef="Task_SendReq" />
    <bpmn:sequenceFlow id="F_B2" sourceRef="Task_SendReq" targetRef="Catch_Invoice" />
    <bpmn:sequenceFlow id="F_B3" sourceRef="Catch_Invoice" targetRef="End_Buyer" />
  </bpmn:process>
  <bpmn:process id="Proc_Supplier" isExecutable="false">
    <bpmn:startEvent id="Start_Supplier" name="Приём заявки" />
    <bpmn:serviceTask id="Task_IssueInv" name="Выставить счёт" />
    <bpmn:endEvent id="End_Supplier" name="Ответ отправлен" />
    <bpmn:sequenceFlow id="F_S1" sourceRef="Start_Supplier" targetRef="Task_IssueInv" />
    <bpmn:sequenceFlow id="F_S2" sourceRef="Task_IssueInv" targetRef="End_Supplier" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diag_B2B">
    <bpmndi:BPMNPlane id="Plane_B2B" bpmnElement="Collab_B2B">
      <bpmndi:BPMNShape id="Pool_Buyer_di" bpmnElement="Pool_Buyer" isHorizontal="true">
        <dc:Bounds x="24" y="24" width="660" height="146" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Pool_Supplier_di" bpmnElement="Pool_Supplier" isHorizontal="true">
        <dc:Bounds x="24" y="220" width="660" height="146" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Start_Buyer_di" bpmnElement="Start_Buyer">
        <dc:Bounds x="88" y="79" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_SendReq_di" bpmnElement="Task_SendReq">
        <dc:Bounds x="186" y="65" width="132" height="64" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Catch_Invoice_di" bpmnElement="Catch_Invoice">
        <dc:Bounds x="410" y="79" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Buyer_di" bpmnElement="End_Buyer">
        <dc:Bounds x="560" y="79" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Start_Supplier_di" bpmnElement="Start_Supplier">
        <dc:Bounds x="234" y="275" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_IssueInv_di" bpmnElement="Task_IssueInv">
        <dc:Bounds x="362" y="261" width="132" height="64" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Supplier_di" bpmnElement="End_Supplier">
        <dc:Bounds x="560" y="275" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Msg_Request_di" bpmnElement="Msg_Request">
        <di:waypoint x="252" y="129" />
        <di:waypoint x="252" y="275" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Msg_Invoice_di" bpmnElement="Msg_Invoice">
        <di:waypoint x="428" y="261" />
        <di:waypoint x="428" y="115" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`,
  },
  {
    id: 'subprocess-boundary',
    labelRu: '3. Подпроцесс + Boundary Timer Event',
    shortDescRu: 'subProcess [+] и граничное событие по таймеру',
    suggestedFilename: 'subprocess_boundary_timer.bpmn',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  id="Defs_Sub">
  <bpmn:process id="Proc_Sub" isExecutable="false">
    <bpmn:startEvent id="Start_Sub" name="Запуск" />
    <bpmn:subProcess id="Sub_Verify" name="Проверка контрагента" />
    <bpmn:boundaryEvent id="Bnd_Timer" name="Таймаут 2ч" attachedToRef="Sub_Verify">
      <bpmn:timerEventDefinition id="Timer_1" />
    </bpmn:boundaryEvent>
    <bpmn:userTask id="Task_Escalate" name="Эскалация" />
    <bpmn:endEvent id="End_Ok" name="Успешно" />
    <bpmn:endEvent id="End_Timeout" name="Просрочено" />
    <bpmn:sequenceFlow id="SF_1" sourceRef="Start_Sub" targetRef="Sub_Verify" />
    <bpmn:sequenceFlow id="SF_2" sourceRef="Sub_Verify" targetRef="End_Ok" />
    <bpmn:sequenceFlow id="SF_T1" sourceRef="Bnd_Timer" targetRef="Task_Escalate" />
    <bpmn:sequenceFlow id="SF_T2" sourceRef="Task_Escalate" targetRef="End_Timeout" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diag_Sub">
    <bpmndi:BPMNPlane id="Plane_Sub" bpmnElement="Proc_Sub">
      <bpmndi:BPMNShape id="Start_Sub_di" bpmnElement="Start_Sub">
        <dc:Bounds x="56" y="102" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Sub_Verify_di" bpmnElement="Sub_Verify">
        <dc:Bounds x="160" y="68" width="184" height="104" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Bnd_Timer_di" bpmnElement="Bnd_Timer">
        <dc:Bounds x="234" y="154" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Escalate_di" bpmnElement="Task_Escalate">
        <dc:Bounds x="320" y="220" width="128" height="60" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Ok_di" bpmnElement="End_Ok">
        <dc:Bounds x="430" y="102" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Timeout_di" bpmnElement="End_Timeout">
        <dc:Bounds x="520" y="232" width="36" height="36" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`,
  },
  {
    id: 'lanes-extensions',
    labelRu: '4. Дорожки + extensionElements (CRLF)',
    shortDescRu: 'Сохранение camunda:* / zeebe:*, комментариев и CRLF при round-trip правках',
    suggestedFilename: 'lanes_extensions.bpmn',
    xml:
      '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
      '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"\r\n' +
      '  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"\r\n' +
      '  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"\r\n' +
      '  xmlns:camunda="http://camunda.org/schema/1.0/bpmn"\r\n' +
      '  xmlns:zeebe="http://camunda.org/schema/zeebe/1.0"\r\n' +
      '  id="Defs_Ext">\r\n' +
      '  <!-- НЕ УДАЛЯТЬ: комментарий и CRLF обязаны сохраниться побайтово -->\r\n' +
      '  <bpmn:process id="Proc_Ext" isExecutable="true">\r\n' +
      '    <bpmn:laneSet id="LaneSet_1">\r\n' +
      '      <bpmn:lane id="Lane_Ops" name="Операции">\r\n' +
      '        <bpmn:flowNodeRef>Start_Ext</bpmn:flowNodeRef>\r\n' +
      '        <bpmn:flowNodeRef>Task_Camunda</bpmn:flowNodeRef>\r\n' +
      '      </bpmn:lane>\r\n' +
      '      <bpmn:lane id="Lane_Auto" name="Автоматизация">\r\n' +
      '        <bpmn:flowNodeRef>Task_Zeebe</bpmn:flowNodeRef>\r\n' +
      '        <bpmn:flowNodeRef>End_Ext</bpmn:flowNodeRef>\r\n' +
      '      </bpmn:lane>\r\n' +
      '    </bpmn:laneSet>\r\n' +
      '    <bpmn:startEvent id="Start_Ext" name="Старт" />\r\n' +
      '    <bpmn:userTask id="Task_Camunda" name="Согласование" data-custom="keep-me">\r\n' +
      '      <bpmn:extensionElements>\r\n' +
      '        <camunda:formData>\r\n' +
      '          <camunda:formField id="budget" label="Бюджет" type="long" />\r\n' +
      '        </camunda:formData>\r\n' +
      '      </bpmn:extensionElements>\r\n' +
      '    </bpmn:userTask>\r\n' +
      '    <bpmn:serviceTask id="Task_Zeebe" name="Вызов сервиса">\r\n' +
      '      <bpmn:extensionElements>\r\n' +
      '        <zeebe:taskDefinition type="billing-sync" retries="3" />\r\n' +
      '      </bpmn:extensionElements>\r\n' +
      '    </bpmn:serviceTask>\r\n' +
      '    <bpmn:endEvent id="End_Ext" name="Готово" />\r\n' +
      '    <bpmn:sequenceFlow id="FX_1" sourceRef="Start_Ext" targetRef="Task_Camunda" />\r\n' +
      '    <bpmn:sequenceFlow id="FX_2" sourceRef="Task_Camunda" targetRef="Task_Zeebe" />\r\n' +
      '    <bpmn:sequenceFlow id="FX_3" sourceRef="Task_Zeebe" targetRef="End_Ext" />\r\n' +
      '  </bpmn:process>\r\n' +
      '  <bpmndi:BPMNDiagram id="Diag_Ext">\r\n' +
      '    <bpmndi:BPMNPlane id="Plane_Ext" bpmnElement="Proc_Ext">\r\n' +
      '      <bpmndi:BPMNShape id="Lane_Ops_di" bpmnElement="Lane_Ops">\r\n' +
      '        <dc:Bounds x="30" y="24" width="600" height="120" />\r\n' +
      '      </bpmndi:BPMNShape>\r\n' +
      '      <bpmndi:BPMNShape id="Lane_Auto_di" bpmnElement="Lane_Auto">\r\n' +
      '        <dc:Bounds x="30" y="144" width="600" height="120" />\r\n' +
      '      </bpmndi:BPMNShape>\r\n' +
      '      <bpmndi:BPMNShape id="Start_Ext_di" bpmnElement="Start_Ext">\r\n' +
      '        <dc:Bounds x="86" y="66" width="36" height="36" />\r\n' +
      '      </bpmndi:BPMNShape>\r\n' +
      '      <bpmndi:BPMNShape id="Task_Camunda_di" bpmnElement="Task_Camunda">\r\n' +
      '        <dc:Bounds x="180" y="52" width="136" height="64" />\r\n' +
      '      </bpmndi:BPMNShape>\r\n' +
      '      <bpmndi:BPMNShape id="Task_Zeebe_di" bpmnElement="Task_Zeebe">\r\n' +
      '        <dc:Bounds x="340" y="172" width="136" height="64" />\r\n' +
      '      </bpmndi:BPMNShape>\r\n' +
      '      <bpmndi:BPMNShape id="End_Ext_di" bpmnElement="End_Ext">\r\n' +
      '        <dc:Bounds x="540" y="186" width="36" height="36" />\r\n' +
      '      </bpmndi:BPMNShape>\r\n' +
      '    </bpmndi:BPMNPlane>\r\n' +
      '  </bpmndi:BPMNDiagram>\r\n' +
      '</bpmn:definitions>\r\n',
  },
  {
    id: 'negative-validation',
    labelRu: '5. Демонстрация ошибок валидации',
    shortDescRu: 'Намеренно вызывает BPMN-SEQ-CROSS-POOL, BPMN-MSG-SAME-POOL, BPMN-START-INCOMING',
    suggestedFilename: 'invalid_showcase.bpmn',
    expectedInvalid: true,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="Defs_Bad">
  <bpmn:collaboration id="Collab_Bad">
    <bpmn:participant id="Pool_One" name="Пул 1" processRef="P1" />
    <bpmn:participant id="Pool_Two" name="Пул 2" processRef="P2" />
    <bpmn:messageFlow id="MF_SamePool" name="Ошибка" sourceRef="S1" targetRef="T1" />
  </bpmn:collaboration>
  <bpmn:process id="P1" isExecutable="false">
    <bpmn:startEvent id="S1" name="Старт" />
    <bpmn:userTask id="T1" name="Задача" />
    <bpmn:sequenceFlow id="SF_IntoStart" sourceRef="T1" targetRef="S1" />
    <bpmn:sequenceFlow id="SF_CrossPool" sourceRef="T1" targetRef="E2" />
  </bpmn:process>
  <bpmn:process id="P2" isExecutable="false">
    <bpmn:endEvent id="E2" name="Финал" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diag_Bad">
    <bpmndi:BPMNPlane id="Plane_Bad" bpmnElement="Collab_Bad">
      <bpmndi:BPMNShape id="Pool_One_di" bpmnElement="Pool_One">
        <dc:Bounds x="24" y="24" width="520" height="120" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Pool_Two_di" bpmnElement="Pool_Two">
        <dc:Bounds x="24" y="180" width="520" height="110" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="S1_di" bpmnElement="S1">
        <dc:Bounds x="88" y="66" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="T1_di" bpmnElement="T1">
        <dc:Bounds x="200" y="52" width="120" height="64" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="E2_di" bpmnElement="E2">
        <dc:Bounds x="242" y="218" width="36" height="36" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`,
  },
];

// ============================================================================
// 12 Russian F1 Cards (OMG BPMN 2.0 + Security + Validation Codes)
// ============================================================================

export const BPMN_F1_CATALOG: readonly BpmnF1Entry[] = [
  {
    id: 'f1-definitions-process',
    titleRu: 'Корневой контейнер definitions и process',
    tagOrCode: 'bpmn:definitions / bpmn:process',
    categoryRu: 'Структура',
    summaryRu: 'Задаёт пространства имён OMG BPMN 2.0 (MODEL, DI, DC) и описывает исполняемые/неисполняемые процессы.',
    rulesRu: 'Каждый @id должен быть уникален во всём документе (иначе BPMN-DUPLICATE-ID). Атрибут isExecutable сохраняется без изменений.',
    snippet: '<bpmn:process id="Proc_1" isExecutable="false">...</bpmn:process>',
  },
  {
    id: 'f1-collaboration-pool',
    titleRu: 'Пулы (participant) и collaboration',
    tagOrCode: 'bpmn:collaboration / bpmn:participant',
    categoryRu: 'Пулы и дорожки',
    summaryRu: 'Моделируют независимых участников B2B-взаимодействия. Каждый пул ссылается на свой процесс через processRef.',
    rulesRu: 'Несуществующий processRef вызывает ошибку BPMN-REF-BROKEN. Между пулами разрешены только messageFlow.',
    snippet: '<bpmn:participant id="Pool_A" name="Заказчик" processRef="Proc_A" />',
  },
  {
    id: 'f1-lanes',
    titleRu: 'Дорожки (laneSet / lane / flowNodeRef)',
    tagOrCode: 'bpmn:laneSet / bpmn:lane',
    categoryRu: 'Пулы и дорожки',
    summaryRu: 'Разделяют ответственности внутри одного процесса без создания границы пулов.',
    rulesRu: 'Перемещение узла между дорожками не нарушает sequenceFlow. При удалении узла его flowNodeRef удаляется автоматически.',
    snippet: '<bpmn:lane id="Lane_Ops" name="Операции"><bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef></bpmn:lane>',
  },
  {
    id: 'f1-start-end-events',
    titleRu: 'Стартовые и завершающие события',
    tagOrCode: 'startEvent / endEvent',
    categoryRu: 'События',
    summaryRu: 'startEvent обозначает точку входа в процесс (тонкий круг), endEvent — завершение ветки (жирный круг).',
    rulesRu: 'Входящий sequenceFlow в startEvent вызывает BPMN-START-INCOMING; исходящий из endEvent — BPMN-END-OUTGOING.',
    snippet: '<bpmn:startEvent id="Start_1" name="Старт" />',
  },
  {
    id: 'f1-intermediate-boundary',
    titleRu: 'Промежуточные и граничные события',
    tagOrCode: 'intermediate*Event / boundaryEvent',
    categoryRu: 'События',
    summaryRu: 'Отображаются двойным кругом. boundaryEvent крепится к задаче/подпроцессу через attachedToRef (например, timerEventDefinition).',
    rulesRu: 'Рекомендуется указывать dc:Bounds прямо на границе родительского subProcess или task.',
    snippet: '<bpmn:boundaryEvent id="Bnd_T" attachedToRef="Sub_1"><bpmn:timerEventDefinition/></bpmn:boundaryEvent>',
  },
  {
    id: 'f1-tasks',
    titleRu: 'Задачи (task / userTask / serviceTask / scriptTask)',
    tagOrCode: 'userTask / serviceTask / scriptTask',
    categoryRu: 'Активности',
    summaryRu: 'Атомарные шаги процесса. Отображаются скруглённым прямоугольником и участвуют в sequenceFlow и messageFlow.',
    rulesRu: 'Задача без входящих и исходящих потоков получает предупреждение BPMN-ISOLATED-NODE.',
    snippet: '<bpmn:userTask id="Task_1" name="Проверить заявку" />',
  },
  {
    id: 'f1-subprocess',
    titleRu: 'Подпроцесс (subProcess)',
    tagOrCode: 'bpmn:subProcess',
    categoryRu: 'Активности',
    summaryRu: 'Составная активность с маркером [+] в нижней части. Может содержать вложенные узлы и принимать boundaryEvent.',
    rulesRu: 'Дочерние элементы сохраняют processId родительского процесса при семантической проверке.',
    snippet: '<bpmn:subProcess id="Sub_1" name="Верификация" />',
  },
  {
    id: 'f1-gateways',
    titleRu: 'Шлюзы ветвления и слияния',
    tagOrCode: 'exclusive / parallel / inclusive / eventBased',
    categoryRu: 'Шлюзы',
    summaryRu: 'Отображаются ромбом с маркерами × (исключающий), + (параллельный), ○ (включающий), ◇ (по событиям).',
    rulesRu: 'Изолированный шлюз вызывает BPMN-ISOLATED-NODE. Для условных веток используйте conditionExpression на sequenceFlow.',
    snippet: '<bpmn:exclusiveGateway id="Gw_1" name="Одобрен?" />',
  },
  {
    id: 'f1-sequence-flow',
    titleRu: 'Поток управления и conditionExpression',
    tagOrCode: 'bpmn:sequenceFlow',
    categoryRu: 'Потоки',
    summaryRu: 'Сплошная стрелка, задающая порядок выполнения внутри одного процесса (пула). Поддерживает условие ветвления.',
    rulesRu: 'Пересечение границы пулов запрещено (BPMN-SEQ-CROSS-POOL). Несуществующие sourceRef/targetRef дают BPMN-REF-BROKEN.',
    snippet: '<bpmn:sequenceFlow id="F_1" sourceRef="Gw_1" targetRef="T_2"><bpmn:conditionExpression>ok</bpmn:conditionExpression></bpmn:sequenceFlow>',
  },
  {
    id: 'f1-message-flow',
    titleRu: 'Поток сообщений (messageFlow)',
    tagOrCode: 'bpmn:messageFlow',
    categoryRu: 'Потоки',
    summaryRu: 'Пунктирная стрелка с пустым наконечником, соединяющая элементы или пулы разных процессов.',
    rulesRu: 'Соединение элементов внутри одного процесса запрещено (BPMN-MSG-SAME-POOL). Требует секции collaboration.',
    snippet: '<bpmn:messageFlow id="Msg_1" name="Счёт" sourceRef="Task_A" targetRef="Start_B" />',
  },
  {
    id: 'f1-extension-elements',
    titleRu: 'Расширения camunda:* / zeebe:* и round-trip',
    tagOrCode: 'bpmn:extensionElements',
    categoryRu: 'Сохранность XML',
    summaryRu: 'TikZarium не пересериализует дерево XML целиком: все <extensionElements>, комментарии и неизвестные атрибуты остаются байт-в-байт.',
    rulesRu: 'Любая правка в инспекторе или перетаскивание фигуры формирует минимальный SourcePatch с обратимым inversePatch и сохранением CRLF/LF.',
    snippet: '<bpmn:extensionElements><zeebe:taskDefinition type="sync" retries="3" /></bpmn:extensionElements>',
  },
  {
    id: 'f1-xxe-and-codes',
    titleRu: 'Защита от XXE и коды валидации BPMN',
    tagOrCode: 'BPMN-XXE-DOCTYPE / BPMN-*',
    categoryRu: 'Безопасность и валидация',
    summaryRu: 'Встроенный валидатор соответствует Rust-ядру crates/tikzarium-core/src/bpmn.rs и НЕ является execution engine.',
    rulesRu: 'Коды: BPMN-SIZE-LIMIT (>4 МиБ), BPMN-XXE-DOCTYPE (<!DOCTYPE/<!ENTITY), BPMN-DUPLICATE-ID, BPMN-REF-BROKEN, BPMN-SEQ-CROSS-POOL, BPMN-MSG-SAME-POOL, BPMN-START-INCOMING, BPMN-END-OUTGOING, BPMN-ISOLATED-NODE, BPMN-MISSING-DI.',
    snippet: '<!DOCTYPE ...> и <!ENTITY ...> отклоняются ДО разбора XML.',
  },
];

export type BpmnShapeKind = 'rect' | 'circle' | 'diamond';

export interface BpmnClippedSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function clipRayFromShapeCenter(
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  bounds: BpmnBounds,
  kind: BpmnShapeKind,
  pad: number
): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: cx, y: cy };
  const ux = dx / len;
  const uy = dy / len;

  if (kind === 'circle') {
    const r = Math.min(26, Math.max(14, Math.min(bounds.width, bounds.height) / 2)) + pad;
    return { x: cx + ux * r, y: cy + uy * r };
  }

  const hw = bounds.width / 2 + pad;
  const hh = bounds.height / 2 + pad;

  if (kind === 'diamond') {
    const denom = Math.abs(ux) / Math.max(1e-6, hw) + Math.abs(uy) / Math.max(1e-6, hh);
    const t = denom > 1e-6 ? 1 / denom : 0;
    return { x: cx + ux * t, y: cy + uy * t };
  }

  const tx = Math.abs(ux) > 1e-6 ? hw / Math.abs(ux) : Number.POSITIVE_INFINITY;
  const ty = Math.abs(uy) > 1e-6 ? hh / Math.abs(uy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  return { x: cx + ux * t, y: cy + uy * t };
}

/**
 * Clips a straight BPMN flow line segment to the outer perimeter of its
 * source and target shapes so SVG `markerEnd` arrowheads stay visible outside
 * every task rectangle, event circle, and gateway diamond.
 */
export function clipBpmnEdgeEndpoints(
  sourceBounds: BpmnBounds,
  sourceKind: BpmnShapeKind,
  targetBounds: BpmnBounds,
  targetKind: BpmnShapeKind,
  sourcePad = 0,
  targetPad = 2
): BpmnClippedSegment {
  const sx = sourceBounds.x + sourceBounds.width / 2;
  const sy = sourceBounds.y + sourceBounds.height / 2;
  const tx = targetBounds.x + targetBounds.width / 2;
  const ty = targetBounds.y + targetBounds.height / 2;
  const dx = tx - sx;
  const dy = ty - sy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return { x1: sx, y1: sy, x2: tx, y2: ty };
  }
  const start = clipRayFromShapeCenter(sx, sy, dx, dy, sourceBounds, sourceKind, sourcePad);
  const end = clipRayFromShapeCenter(tx, ty, -dx, -dy, targetBounds, targetKind, targetPad);
  if (Math.hypot(start.x - sx, start.y - sy) + Math.hypot(end.x - tx, end.y - ty) >= dist) {
    return { x1: sx, y1: sy, x2: tx, y2: ty };
  }
  return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}
