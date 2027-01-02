import type { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch } from '../sourcePatchEngine';
import { scanTopLevelPreamble } from './activePreamble';
import { parseTikzCoordLiteralToCm } from './cleanPrimitiveBridge';
import { applyAffinePoint, IDENTITY_AFFINE, invertAffine, multiplyAffine, parseScopeCtmDelta } from './ctmTransform';
import { hasCommentJoinedToken, isEscapedAt, skipWsAndComments } from './lexer';
import type { CharSpan, TikzStatement } from './model';
import { parsePathActionGraph } from './pathActionGraph';
import { parsePgfKeysAst, stripOuterBraces, type PgfKeyEntry } from './pgfkeysCascade';
import { getStyleDefinitions, normalizeStrokeKey, safeWidth, staticStrokeOption } from './staticPlotStrokeStyles';

const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const SCALAR = String.raw`(${NUMBER})([ \t]*(cm|mm|pt|bp|in))?`;
const PAIR = new RegExp(String.raw`^\(([ \t]*)${SCALAR}([ \t]*,[ \t]*)${SCALAR}([ \t]*)\)$`);
const UNITLESS = new RegExp('^' + NUMBER + '$');
const MAX_CM = 16_383 * 2.54 / 72.27;
const COLORS = new Set([
  'black', 'blue', 'brown', 'cyan', 'darkgray', 'gray', 'green', 'lightgray', 'lime', 'magenta',
  'olive', 'orange', 'pink', 'purple', 'red', 'teal', 'violet', 'white', 'yellow',
]);
const UNSUPPORTED_TEX = /(?:\b(?:every\s+(?:path|picture|scope))\s*\/\s*\.|\\(?:pgf(?:keys|point|transform|extra|set[xyz]vec|settransformentries)[A-Za-z@]*|tikzstyle|input|include|catcode|csname|expandafter|scantokens|directlua|endlinechar|ExplSyntaxOn)(?![A-Za-z@]))/;

function shiftScalar(raw: string, delta: number, unitInCm: number): string {
  if (delta === 0) return raw;
  const decimal = (Number(raw) + delta / unitInCm).toFixed(8).replace(/\.?0+$/, '');
  return decimal === '-0' ? '0' : decimal;
}

function readPair(raw: string) {
  const parsed = PAIR.exec(raw);
  if (!parsed) return null;
  const [, opening, x, xSuffix = '', xUnit, between, y, ySuffix = '', yUnit, closing] = parsed;
  // TikZ uses a separate coordinate rule when a literal mixes implicit and explicit units.
  if (Boolean(xUnit) !== Boolean(yUnit)) return null;
  const xUnitCm = parseTikzCoordLiteralToCm('1' + (xUnit ?? ''))!;
  const yUnitCm = parseTikzCoordLiteralToCm('1' + (yUnit ?? ''))!;
  return {
    x: Number(x) * xUnitCm, y: Number(y) * yUnitCm,
    format(dx: number, dy: number) {
      const nextX = shiftScalar(x, dx, xUnitCm);
      const nextY = shiftScalar(y, dy, yUnitCm);
      return '(' + opening + nextX + xSuffix + between + nextY + ySuffix + closing + ')';
    },
  };
}

export function isRelativeLinePointInBounds(x: number, y: number) {
  return Math.abs(x) < MAX_CM && Math.abs(y) < MAX_CM;
}

export function readRelativeLinePair(raw: string) {
  const pair = readPair(raw);
  if (!pair || !isRelativeLinePointInBounds(pair.x, pair.y)) return null;
  return pair;
}

function strokeOption(entry: PgfKeyEntry): boolean {
  const key = normalizeStrokeKey(entry.keyName);
  if (key === 'draw' && entry.valueRaw === 'none') return false;
  return staticStrokeOption(entry) || (entry.valueRaw === undefined && !entry.handler && COLORS.has(key));
}

function frameOption(entry: PgfKeyEntry): boolean {
  if (strokeOption(entry)) return true;
  const key = entry.keyRaw;
  const value = entry.valueRaw;
  if (entry.handler || value === undefined) return false;
  switch (key) {
    case 'shift': {
      const coordinates = /^\{\s*\(([^,()]+),([^,()]+)\)\s*\}$/.exec(value);
      const pair = coordinates && readRelativeLinePair(stripOuterBraces(value).trim());
      return Boolean(pair && coordinates && Math.abs(pair.x) < MAX_CM && Math.abs(pair.y) < MAX_CM &&
        parseTikzCoordLiteralToCm(coordinates[1]) !== null && parseTikzCoordLiteralToCm(coordinates[2]) !== null);
    }
    case 'rotate':
      return UNITLESS.test(value) && Math.abs(Number(value)) <= 360;
    case 'scale': case 'xscale': case 'yscale':
      return UNITLESS.test(value) && Number.isFinite(Number(value)) && Number(value) !== 0;
    case 'x': case 'y':
      return /^1(?:\.0+)?cm$/.test(value);
    default: return false;
  }
}

function enclosingFrames(
  statements: readonly TikzStatement[], start: number, outer: readonly CharSpan[],
): readonly CharSpan[] | undefined {
  for (const statement of statements) {
    if (statement.span.start === start) return outer;
    if ((statement.kind === 'scope' || statement.kind === 'layer') &&
        statement.span.start < start && start < statement.span.end) {
      const frames = statement.optionsSpan ? [...outer, statement.optionsSpan] : outer;
      return enclosingFrames(statement.children, start, frames);
    }
  }
  return undefined;
}

export function readRelativeLineFrame(
  source: string, start: number, context: ReturnType<typeof parseActivePackageCst>, allowRoundedCorners = false,
) {
  const statement = context.statements.get(start);
  if (statement?.head !== '\\draw' || statement.kind !== 'path' || statement.legacyN1Span ||
      start >= Math.min(context.drawRedefinedAt, context.pathRedefinedAt) ||
      context.outerConditionals.some((span) => span.start <= start && start < span.end)) return null;

  const { cst, syntax, outerConditionals } = context;
  if (UNSUPPORTED_TEX.test(syntax) || source.includes('^^') || hasCommentJoinedToken(source)) return null;
  const top = scanTopLevelPreamble(syntax, outerConditionals, '\\tikzset')?.offsets;
  if ([...syntax.matchAll(/\\tikzset(?![A-Za-z@])/g)].some(({ index }) => !isEscapedAt(syntax, index) && !top?.has(index))) return null;

  const picture = cst.pictures.find(({ bodySpan }) => bodySpan.start <= start && start < bodySpan.end);
  if (!picture) return null;
  const frames = enclosingFrames(picture.statements, start, picture.optionsSpan ? [picture.optionsSpan] : []);
  if (!frames) return null;
  const definitions = getStyleDefinitions(source, context, strokeOption);
  if (definitions.handlers.has('draw') || definitions.handlers.has('color')) return null;
  const safeOptions = (span: CharSpan, inFrame: boolean) =>
    parsePgfKeysAst(source.slice(span.start + 1, span.end - 1)).every((entry) => {
      const key = normalizeStrokeKey(entry.keyName);
      if (!inFrame && allowRoundedCorners && !entry.handler && key === 'rounded corners' &&
          entry.valueRaw && safeWidth(entry.valueRaw) && !definitions.handlers.has(key)) return true;
      if ((inFrame ? frameOption(entry) : strokeOption(entry)) && !definitions.handlers.has(key)) return true;
      if (entry.handler || entry.valueRaw !== undefined) return false;
      const style = definitions.styles.get(key);
      return Boolean(style && style.before < span.start &&
        style.options.every((leaf) => !definitions.handlers.has(normalizeStrokeKey(leaf.keyName))));
    });
  if (!frames.every((span) => safeOptions(span, true)) ||
      (statement.optionsSpan && !safeOptions(statement.optionsSpan, false))) return null;

  const ctm = frames.reduce((parent, span) => multiplyAffine(
    parent, parseScopeCtmDelta(source.slice(span.start, span.end)).ctm,
  ), IDENTITY_AFFINE);
  if (!ctm.every(Number.isFinite) || !invertAffine(ctm)) return null;
  return { statement, ctm };
}

export function readRelativeLineMove(
  source: string, start: number, context: ReturnType<typeof parseActivePackageCst>,
) {
  const frame = readRelativeLineFrame(source, start, context);
  if (!frame) return null;
  const { statement, ctm } = frame;
  const { end } = statement.span;
  const graph = parsePathActionGraph(source.slice(start, end), start);
  if (graph?.segments.length !== 2) return null;
  const [origin, line] = graph.segments;
  const originSpan = origin.coordSpan;
  const deltaSpan = line.coordSpan;
  const bodyStart = statement.optionsSpan?.end ?? start + statement.head.length;
  if (origin.kind !== 'moveTo' || line.kind !== 'lineTo' || !originSpan || !deltaSpan ||
      origin.inlineNodes.length || line.inlineNodes.length ||
      origin.startOffset !== skipWsAndComments(source, bodyStart, end) ||
      line.startOffset !== skipWsAndComments(source, origin.endOffset, end) ||
      deltaSpan.start !== skipWsAndComments(source, line.startOffset + 2, end) ||
      source.slice(skipWsAndComments(source, line.endOffset, end), end) !== ';') return null;

  const originText = source.slice(originSpan.start, originSpan.end);
  const relative = /^\+\+?[ \t]*(\(.*\))$/.exec(source.slice(deltaSpan.start, deltaSpan.end));
  const originPair = readRelativeLinePair(originText);
  const deltaPair = relative && readRelativeLinePair(relative[1]);
  if (!originPair || !deltaPair) return null;

  return { statementId: statement.id, ctm, originSpan, originText, originPair, deltaPair };
}

export function moveRelativeLineOrigin(
  source: string, target: NonNullable<ReturnType<typeof readRelativeLineMove>>, dx: number, dy: number,
) {
  const { ctm, originPair, deltaPair, originSpan, originText } = target;
  const x = originPair.x + dx;
  const y = originPair.y + dy;
  const endX = x + deltaPair.x;
  const endY = y + deltaPair.y;
  const points = [applyAffinePoint(ctm, x, y), applyAffinePoint(ctm, endX, endY)];
  const [a, b] = points;
  const summaryRu = 'Перемещён относительный отрезок TikZ';
  if (![x, y, endX, endY, a.x, a.y, b.x, b.y, a.x - b.x, a.y - b.y].every((v) => Math.abs(v) < MAX_CM)) {
    return { ok: false, nextSource: source, summaryRu: 'Координаты отрезка выходят за допустимый диапазон TeX.' };
  }
  const result = applyCheckedSourcePatch(source, {
    startOffset: originSpan.start, endOffset: originSpan.end, expectedText: originText,
    replacement: originPair.format(dx, dy), descriptionRu: summaryRu, lineEndingPolicy: 'exact',
  });
  return { ok: result.ok, nextSource: result.nextSource, summaryRu };
}
