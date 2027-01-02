import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch } from '../sourcePatchEngine';
import { scanTopLevelPreamble } from './activePreamble';
import { findMatchingBrace, hasCommentJoinedToken, isEscapedAt, skipWsAndComments } from './lexer';
import type { CharSpan, TikzStatement } from './model';
import { parsePathActionGraph, type OffsetSpan } from './pathActionGraph';
import { parsePgfKeysAst, type PgfKeyEntry } from './pgfkeysCascade';
import { getStyleDefinitions, normalizeStrokeKey, safeWidth, staticStrokeOption } from './staticPlotStrokeStyles';

const NUMBER = String.raw`[+-]?(?:0|[1-9]\d*)(?:\.\d+)?|[+-]?\.\d+`;
const LITERAL = String.raw`(?:${NUMBER})(?:[ \t]*(?:pt|bp|mm|cm|in))?`;
const COORDINATE = new RegExp(String.raw`^(${NUMBER})(?:[ \t]*(pt|bp|mm|cm|in))?$`);
const PAIR = new RegExp(String.raw`^\(\s*(${LITERAL})\s*,\s*(${LITERAL})\s*\)$`, 'd');
const AT_PAIR = new RegExp(String.raw`^at\s*(\(\s*${LITERAL}\s*,\s*${LITERAL}\s*\))`);
const DIMENSIONS = new Set(['inner sep', 'outer sep', 'xshift', 'yshift']);
const POINTS_PER_UNIT = { pt: 1, bp: 803 / 800, mm: 7227 / 2540, cm: 7227 / 254, in: 7227 / 100 } as const;
const MAX_TEX_COORDINATE_PT = 16_383;
const POSITIONS = new Set(['above', 'below', 'left', 'right', 'above left', 'above right', 'below left', 'below right']);
const DYNAMIC = /(?:\b(?:at|every\s+(?:node|path|rectangle|picture|scope))\s*\/\s*\.|\\(?:pgf(?:keys|point|transform|extra)[A-Za-z@]*|(?:char|mathchar|count|dimen|skip|muskip|toks)def|tikzstyle|input|include|catcode|csname|expandafter|scantokens|makeatletter|ExplSyntaxOn|directlua)(?![A-Za-z@]))/;

type Field = { value: string; startOffset: number; endOffset: number };
type Definitions = ReturnType<typeof getStyleDefinitions>;

interface LiteralGeometry {
  statementId: string;
  lineNumber: number;
  title: string;
  fields: Record<string, Field>;
  shiftPt: { x: number; y: number };
}

function safeCoordinate(raw: string): RegExpExecArray | null {
  const parsed = COORDINATE.exec(raw);
  if (!parsed) return null;
  const unsigned = parsed[1].replace(/^[+-]/, '');
  return Number(unsigned) === 0 || safeWidth(unsigned + (parsed[2] ?? 'cm')) ? parsed : null;
}

function coordinatePt(parsed: RegExpExecArray): number {
  const unit = (parsed[2] ?? 'cm') as keyof typeof POINTS_PER_UNIT;
  return Number(parsed[1]) * POINTS_PER_UNIT[unit];
}

function geometryOption(entry: PgfKeyEntry): boolean {
  if (staticStrokeOption(entry)) return true;
  const key = normalizeStrokeKey(entry.keyName);
  if (entry.handler) return false;
  const value = entry.valueRaw;
  if (value === undefined) return POSITIONS.has(key);
  if (DIMENSIONS.has(key)) return Boolean(safeCoordinate(value));
  switch (key) {
    case 'anchor': return /^[a-z]+(?: [a-z]+)?$/.test(value);
    case 'text': case 'fill': return /^[\w!-]+$/.test(value);
    case 'font': return /^\\fontsize\{[\d.]+\}\{[\d.]+\}\\selectfont(?:\\(?:itshape|bfseries))?$/.test(value);
    default: return false;
  }
}

function options(source: string, span?: CharSpan): PgfKeyEntry[] {
  return span ? parsePgfKeysAst(source.slice(span.start + 1, span.end - 1), span.start + 1) : [];
}

function safeOptions(source: string, stmt: TikzStatement, definitions: Definitions): LiteralGeometry['shiftPt'] | null {
  const leaves: PgfKeyEntry[] = [];
  for (const entry of options(source, stmt.optionsSpan)) {
    const key = normalizeStrokeKey(entry.keyName);
    if (geometryOption(entry) && !definitions.handlers.has(key)) {
      leaves.push(entry);
      continue;
    }
    if (entry.handler || entry.valueRaw !== undefined) return null;
    const style = definitions.styles.get(key);
    if (!style || style.before >= stmt.span.start || style.options.some((leaf) => definitions.handlers.has(normalizeStrokeKey(leaf.keyName)))) return null;
    leaves.push(...style.options);
  }
  const shift = { x: 0, y: 0 };
  for (const entry of leaves) {
    const key = normalizeStrokeKey(entry.keyName);
    if (key !== 'xshift' && key !== 'yshift') continue;
    const value = safeCoordinate(entry.valueRaw ?? '');
    if (!value?.[2]) return null;
    shift[key === 'xshift' ? 'x' : 'y'] += Math.abs(coordinatePt(value));
  }
  return shift;
}

function safeFrame(source: string, definitions: Definitions, span?: CharSpan): boolean {
  return options(source, span).every((entry) => {
    const key = normalizeStrokeKey(entry.keyName);
    const value = entry.valueRaw;
    if (entry.handler || definitions.handlers.has(key) || value === undefined) return false;
    // Keep unitless coordinates on the standard TikZ basis without resolving arbitrary transformations.
    switch (key) {
      case 'x': case 'y': return /^1(?:\.0+)?\s*cm$/.test(value);
      case 'line join': return /^(?:round|miter|bevel)$/.test(value);
      case 'inner sep': return Boolean(safeCoordinate(value));
      default: return false;
    }
  });
}

function pairFields(source: string, span: OffsetSpan | undefined, names: readonly string[]): Record<string, Field> | null {
  if (!span) return null;
  const match = PAIR.exec(source.slice(span.start, span.end));
  if (!match?.indices || !safeCoordinate(match[1]) || !safeCoordinate(match[2])) return null;
  return Object.fromEntries(names.map((key, index) => {
    const [start, end] = match.indices![index + 1]!;
    return [key, { value: match[index + 1], startOffset: span.start + start, endOffset: span.start + end }];
  }));
}

function readGeometry(source: string, statement: TikzStatement): Pick<LiteralGeometry, 'fields' | 'title'> | null {
  const { start, end } = statement.span;
  const prefixEnd = statement.optionsSpan?.end ?? start + statement.head.length;
  const bodyStart = skipWsAndComments(source, prefixEnd, end);
  if (statement.head === '\\node') {
    const match = AT_PAIR.exec(source.slice(bodyStart, end));
    if (!match) return null;
    const pairEnd = bodyStart + match[0].length;
    const labelStart = skipWsAndComments(source, pairEnd, end);
    const labelEnd = findMatchingBrace(source, labelStart, end);
    if (labelEnd < 0 || source.slice(skipWsAndComments(source, labelEnd, end), end) !== ';') return null;
    const fields = pairFields(source, { start: pairEnd - match[1].length, end: pairEnd }, ['x', 'y']);
    const label = source.slice(labelStart + 1, labelEnd - 1).trim().replace(/\s+/g, ' ');
    return fields && label ? { fields, title: `Подпись TikZ · ${label.slice(0, 68)}` } : null;
  }

  const graph = parsePathActionGraph(source.slice(start, end), start);
  if (!graph || graph.segments.length !== 2 || graph.preactions.length || graph.postactions.length) return null;
  const [origin, shape] = graph.segments;
  if (origin.kind !== 'moveTo' || origin.inlineNodes.length || shape.inlineNodes.length || shape.optionsRaw ||
      origin.startOffset !== bodyStart || shape.startOffset !== skipWsAndComments(source, origin.endOffset, end) ||
      source.slice(skipWsAndComments(source, shape.endOffset, end), end) !== ';') return null;
  const initial = pairFields(source, origin.coordSpan, ['start_x', 'start_y']);
  const final = pairFields(source, shape.coordSpan, ['end_x', 'end_y']);
  if (!initial || !final) return null;
  if (shape.kind === 'rectangle') return { fields: { ...initial, ...final }, title: 'Прямоугольник TikZ' };
  if (shape.kind !== 'bezierControls') return null;
  const first = pairFields(source, shape.control1Span, ['control1_x', 'control1_y']);
  const second = pairFields(source, shape.control2Span, ['control2_x', 'control2_y']);
  return first && second ? { fields: { ...initial, ...first, ...second, ...final }, title: 'Кривая Безье TikZ' } : null;
}

export function scanLiteralGeometry(source: string, statementId?: string): LiteralGeometry[] {
  if (!source.includes('\\node') && !source.includes('rectangle') && !source.includes('controls')) return [];
  const matches = ({ id, head }: TikzStatement) => (head === '\\node' || head === '\\draw') &&
    (statementId === undefined || statementId === id);
  const context = parseActivePackageCst(source, matches);
  const { cst, syntax, outerConditionals } = context;
  if (cst.truncated || source.includes('^^') || DYNAMIC.test(syntax) || hasCommentJoinedToken(source)) return [];
  const top = scanTopLevelPreamble(syntax, outerConditionals, '\\tikzset')?.offsets;
  const declarations = new Set(cst.preamble.filter((item) => item.kind === 'tikzset' && top?.has(item.span.start) &&
    item.argSpan && parsePgfKeysAst(syntax.slice(item.argSpan.start + 1, item.argSpan.end - 1)).every(
      (entry) => entry.handler === 'style',
    )).map((item) => item.span.start));
  if ([...syntax.matchAll(/\\tikzset(?![A-Za-z@])/g)].some(({ index }) => !isEscapedAt(syntax, index) && !declarations.has(index))) return [];

  const definitions = getStyleDefinitions(source, context, geometryOption);
  const targets: LiteralGeometry[] = [];
  const visit = (statements: readonly TikzStatement[]) => {
    for (const statement of statements) {
      if (statement.decidability !== 'class-a') continue;
      if (statement.kind === 'scope' && safeFrame(source, definitions, statement.optionsSpan)) visit(statement.children);
      if (!matches(statement) || statement.legacyN1Span) continue;
      const { start, lineStart } = statement.span;
      const cutoff = Math.min(context.pathRedefinedAt, statement.head === '\\node' ? context.nodeRedefinedAt : context.drawRedefinedAt);
      if (start >= cutoff || !context.statements.has(start) || outerConditionals.some((span) => span.start <= start && start < span.end)) continue;
      const shiftPt = safeOptions(source, statement, definitions);
      if (!shiftPt) continue;
      const geometry = readGeometry(source, statement);
      if (geometry) targets.push({ ...geometry, shiftPt, statementId: statement.id, lineNumber: lineStart });
    }
  };
  for (const picture of cst.pictures) {
    if (safeFrame(source, definitions, picture.optionsSpan)) visit(picture.statements);
  }
  return targets;
}

export function patchLiteralGeometry(
  source: string, statementId: string, key: string, input: string, expectedDigest: string,
) {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите элемент заново для проверки ревизии исходника.');
  const [target] = scanLiteralGeometry(source, statementId);
  const replacement = input.trim();
  if (!target || !Object.hasOwn(target.fields, key)) return fail('Выбранная координата недоступна для прямой правки.');
  const field = target.fields[key];
  const parsed = safeCoordinate(replacement);
  const axis = key.endsWith('x') ? 'x' : 'y';
  if (!parsed || Math.abs(coordinatePt(parsed)) + target.shiftPt[axis] >= MAX_TEX_COORDINATE_PT) {
    return fail('Координата с учётом сдвига должна укладываться в диапазон TeX.');
  }
  const coordinates = Object.entries(target.fields).filter(([name]) => name.endsWith(axis)).map(([name, other]) =>
    coordinatePt(name === key ? parsed : COORDINATE.exec(other.value)!));
  if (Math.max(...coordinates) - Math.min(...coordinates) >= MAX_TEX_COORDINATE_PT) {
    return fail('Размах координат должен укладываться в диапазон TeX.');
  }
  return applyCheckedSourcePatch(source, { startOffset: field.startOffset, endOffset: field.endOffset, expectedText: field.value, replacement,
    descriptionRu: 'Правка литеральной координаты TikZ', lineEndingPolicy: 'exact' }, expectedDigest);
}
