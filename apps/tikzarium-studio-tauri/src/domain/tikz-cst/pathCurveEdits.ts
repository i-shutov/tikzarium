import type { TikzStatement } from './model';
import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyMultiSpanCheckedPatch, type MultiSpanPatchItem } from './multiSpanPatch';
import { parsePathActionGraph, type PathSegment } from './pathActionGraph';
import { parsePgfKeysAst } from './pgfkeysCascade';
import { hasCommentJoinedToken, skipWsAndComments } from './lexer';
import { getStyleDefinitions } from './staticPlotStrokeStyles';

const ANGLES = ['start angle', 'end angle', 'delta angle'] as const;
const RADII = ['radius', 'x radius', 'y radius'] as const;
type CurveKey = typeof ANGLES[number] | typeof RADII[number];

const DECIMAL = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const RADIUS = `${DECIMAL}(?:\\s*(?:pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex))?`;
const DECIMAL_PATTERN = new RegExp(`^${DECIMAL}$`);
const RADIUS_PATTERN = new RegExp(`^(${DECIMAL})(?:\\s*(pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex))?$`);
const LEGACY_ARC = new RegExp(`^\\(\\s*(${DECIMAL})\\s*:\\s*(${DECIMAL})\\s*:\\s*(${RADIUS})(?:\\s+and\\s+(${RADIUS}))?\\s*\\)$`, 'd');
const LEGACY_ELLIPSE = new RegExp(`^\\(\\s*(${RADIUS})\\s+and\\s+(${RADIUS})\\s*\\)$`, 'd');

interface CurveField {
  key: CurveKey;
  start: number;
  number: string;
  unit?: string;
}

interface CurveTarget {
  segmentIndex: number;
  kind: 'arc' | 'ellipse';
  fields: CurveField[];
}

function parseCurveField(key: CurveKey, raw: string, start: number): CurveField[] {
  const radius = (RADII as readonly string[]).includes(key);
  const match = (radius ? RADIUS_PATTERN : DECIMAL_PATTERN).exec(raw);
  if (!match) return [];
  const number = radius ? match[1] : match[0];
  if (!Number.isFinite(Number(number)) || (radius && Number(number) <= 0)) return [];
  return [{ key, start, number, unit: match[2] }];
}

function readCurveFields(source: string, segment: PathSegment, kind: CurveTarget['kind']): CurveField[] {
  const start = skipWsAndComments(source, segment.startOffset + kind.length, segment.endOffset);
  const raw = source.slice(start, segment.endOffset);
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const keys: readonly CurveKey[] = kind === 'arc' ? [...ANGLES, ...RADII] : RADII;
    const entries = parsePgfKeysAst(raw.slice(1, -1), start + 1);
    const additionalKeys = kind === 'ellipse' ? ['draw', 'rotate'] : ['draw'];
    // Unknown options can be user styles that overwrite geometry later in this same list.
    if (entries.some(({ keyRaw }) => ![...keys, ...additionalKeys].includes(keyRaw.trim()))) return [];

    const byKey = new Map<CurveKey, (typeof entries)[number]>();
    for (const entry of entries) {
      const key = keys.find((candidate) => candidate === entry.keyRaw.trim());
      if (!key) continue;
      if (byKey.has(key)) return [];
      byKey.set(key, entry);
    }
    if (byKey.has('radius') && (byKey.has('x radius') || byKey.has('y radius'))) return [];
    return [...byKey].flatMap(([key, { valueRaw, valueStart }]) => {
      if (key === 'delta angle' && byKey.has('start angle') && byKey.has('end angle')) return [];
      return valueRaw !== undefined && valueStart !== undefined ? parseCurveField(key, valueRaw, valueStart) : [];
    });
  }

  const match = (kind === 'arc' ? LEGACY_ARC : LEGACY_ELLIPSE).exec(raw);
  if (!match || !match.indices) return [];
  const { indices } = match;
  const keys: CurveKey[] = kind === 'arc'
    ? ['start angle', 'end angle', ...(match[4] === undefined ? ['radius'] as const : ['x radius', 'y radius'] as const)]
    : ['x radius', 'y radius'];
  return keys.flatMap((key, index) => {
    const span = indices[index + 1];
    return span ? parseCurveField(key, match[index + 1], start + span[0]) : [];
  });
}

export function readEditablePathCurves(source: string, statement: TikzStatement): CurveTarget[] {
  if (statement.kind !== 'path' || statement.decidability !== 'class-a' || statement.legacyN1Span) return [];
  const { start, end } = statement.span;
  const graph = parsePathActionGraph(source.slice(start, end), start);
  if (!graph) return [];
  // The graph is also used for best-effort rendering, where unknown tokens can be skipped.
  // A mutation requires every token outside the recognized segments to be trivia.
  let scanned = statement.optionsSpan?.end ?? start + graph.action.length + 1;
  for (const segment of graph.segments) {
    if (scanned > segment.startOffset || skipWsAndComments(source, scanned, segment.startOffset) !== segment.startOffset) return [];
    scanned = segment.endOffset;
  }
  if (source.slice(skipWsAndComments(source, scanned, end), end).trim() !== ';') return [];

  return graph.segments.flatMap((segment, segmentIndex) => {
    const { kind } = segment;
    if (kind !== 'arc' && kind !== 'ellipse') return [];
    const fields = readCurveFields(source, segment, kind);
    return fields.length ? [{ segmentIndex, kind, fields }] : [];
  });
}

/** Index native elliptical clips that have no independently selectable stroke on the canvas. */
export function listEditableEllipseClips(source: string) {
  if (!source.includes('\\clip') || !source.includes('ellipse')) return [];
  if (source.includes('^^') || hasCommentJoinedToken(source)) return [];
  const context = parseActivePackageCst(source, ({ head }) => head === '\\clip');
  const { handlers } = getStyleDefinitions(source, context);
  if (['clip', 'ellipse', ...RADII, 'every path', 'every picture', 'every scope'].some((key) => handlers.has(key))) return [];
  const cutoff = Math.min(context.clipRedefinedAt, context.pathRedefinedAt);
  return [...context.statements.values()].flatMap((statement) => {
    const { start, end, lineStart } = statement.span;
    if (statement.head !== '\\clip' || statement.optionsSpan || start >= cutoff ||
        context.outerConditionals.some((span) => span.start <= start && start < span.end)) return [];
    const graph = parsePathActionGraph(source.slice(start, end), start);
    if (graph?.segments.length !== 2) return [];
    const [center, outline] = graph.segments;
    const centerPair = center.coordRaw?.match(/^\(([^,()]*),([^,()]*)\)$/);
    if (center.kind !== 'moveTo' || !centerPair ||
        !centerPair.slice(1).every((component) => {
          const coordinate = RADIUS_PATTERN.exec(component.trim());
          return coordinate && Number.isFinite(Number(coordinate[1]));
        }) ||
        outline.kind !== 'ellipse' || outline.inlineNodes.length || center.inlineNodes.length) return [];
    const [ellipse] = readEditablePathCurves(source, statement);
    return ellipse?.kind === 'ellipse' && ellipse.fields.length === 2
      ? [{ statementId: statement.id, line: lineStart, title: 'Эллиптический клип TikZ' }] : [];
  });
}

export function planPathCurveEdit(
  source: string,
  statement: TikzStatement,
  segmentIndex: number,
  changes: ReadonlyMap<string, string>,
  expectedDigest: string,
) {
  const target = readEditablePathCurves(source, statement).find((curve) => curve.segmentIndex === segmentIndex);
  if (!target || changes.size === 0) return { errorRu: 'Выберите сегмент с литеральными параметрами.' };

  const items: MultiSpanPatchItem[] = [];
  for (const [key, draft] of changes) {
    const field = target.fields.find((candidate) => candidate.key === key);
    if (!field) return { errorRu: `Параметр «${key}» доступен только в исходнике.` };

    const replacement = draft.trim();
    const radius = (RADII as readonly string[]).includes(field.key);
    if (!DECIMAL_PATTERN.test(replacement) || !Number.isFinite(Number(replacement)) || (radius && Number(replacement) <= 0)) {
      return { errorRu: `Введите ${radius ? 'положительное число' : 'число в градусах'} для «${key}».` };
    }
    if (replacement !== field.number) items.push({
      startOffset: field.start,
      endOffset: field.start + field.number.length,
      expectedText: field.number,
      replacement,
      lineEndingPolicy: 'exact',
      descriptionRu: `Правка ${key} сегмента TikZ`,
    });
  }

  const result = applyMultiSpanCheckedPatch(source, items, expectedDigest);
  return result.ok ? { nextSource: result.nextSource } : { errorRu: result.errorRu };
}
