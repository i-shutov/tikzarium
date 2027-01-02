import { parseActivePackageCst } from '../../domain/packageCanvasSemantics';
import {
  buildStyleCascadeFromSource, evalPgfMath, inspectForeachStatement, parsePathActionGraph,
  parsePgfKeysAst, resolveTikzCoord, skipWsAndComments,
} from '../../domain/tikz-cst';
import type { CoordEvalContext } from '../../domain/tikz-cst';
import { getStyleDefinitions, safeWidth } from '../../domain/tikz-cst/staticPlotStrokeStyles';
import { parseTikzCoordLiteralToCm } from '../../domain/tikz-cst/cleanPrimitiveBridge';

export interface ForeachHatchSketch {
  strokes: readonly { value: number; d: string }[];
  stroke: string;
  widthCm: number;
}

const integerRange = /^[+-]?\d+\s*,\s*\.\.\.\s*,\s*[+-]?\d+$/u;
const localCalculation = /^\\pgfmathsetmacro\s*\{\\([A-Za-z]+)\}\s*\{([^{}]+)\}/u;
const numericExpression = /^[\d\s.+*/^()-]+$/u;
const inks = new Set(['black', 'blue', 'cyan', 'gray', 'green', 'magenta', 'red', 'white']);
const normalizeWidth = (width: string) => width.replace(/^\./u, '0.');

export function readHatchStrokeStyles(source: string) {
  const parsed = parseActivePackageCst(source);
  const cascade = buildStyleCascadeFromSource(source);
  const declarations = parsed.cst.preamble.filter(({ kind }) => kind === 'tikzset');
  if (cascade.everyPicture.length || cascade.everyScope.length || cascade.everyPath.length ||
      [...parsed.syntax.matchAll(/\\tikzset(?![A-Za-z@])/gu)].length !== declarations.length ||
      declarations.some(({ argSpan }) => !argSpan || parsePgfKeysAst(source.slice(argSpan.start + 1, argSpan.end - 1))
        .some(({ handler }) => handler !== 'style')) ||
      Math.min(parsed.drawRedefinedAt, parsed.pathRedefinedAt) < source.length ||
      /\\(?:def|gdef|xdef|edef|let|(?:re)?newcommand|providecommand)\s*\{?\s*\\(?:foreach|pgfmathsetmacro)\b/u.test(parsed.syntax) ||
      /\\(?:pgfkeys|tikzstyle|if[A-Za-z@]*|unless|else|or|fi|input|include|catcode)(?![A-Za-z@])/u.test(parsed.syntax)) return undefined;
  const { handlers, styles } = getStyleDefinitions(source, parsed, ({ keyRaw, valueRaw, handler }) => !handler && (
    (keyRaw === 'draw' && valueRaw !== undefined && inks.has(valueRaw)) ||
    (keyRaw === 'line width' && valueRaw !== undefined && safeWidth(normalizeWidth(valueRaw)))
  ));
  if (handlers.has('draw') || handlers.has('line width')) return undefined;
  return styles;
}

export function readForeachHatchSketch(
  raw: string,
  start: number,
  basis: CoordEvalContext['scalarBasis2d'],
  styles: NonNullable<ReturnType<typeof readHatchStrokeStyles>>,
  cmToSvg: (x: number, y: number) => { x: number; y: number },
  remainingStrokes: number,
): ForeachHatchSketch | undefined {
  const loop = inspectForeachStatement(raw);
  const [variable] = loop.variables;
  if (!loop.ok || loop.truncated || !loop.entries.length || loop.variables.length !== 1 ||
      loop.entries.length > remainingStrokes || !integerRange.test(loop.rawList) ||
      loop.countVar || loop.evaluateSpecs.length || loop.rememberSpecs.length ||
      !/^\\foreach\s*\\[A-Za-z]+\s+in\s*\{/u.test(raw)) return undefined;

  const declaration = localCalculation.exec(loop.bodyRaw);
  if (!declaration) return undefined;
  const [definition, name, expression] = declaration;
  const indexName = variable.replace(/^\\/, '');
  if (name === indexName || !numericExpression.test(expression.replaceAll('\\' + indexName, '0'))) return undefined;
  const draw = loop.bodyRaw.slice(definition.length).trim();
  const graph = parsePathActionGraph(draw);
  if (!graph || graph.action !== 'draw' || graph.endOffset !== draw.length || draw.at(-1) !== ';' ||
      graph.segments.length !== 2) return undefined;
  const [from, to] = graph.segments;
  const options = graph.optionsRaw ? parsePgfKeysAst(graph.optionsRaw.slice(1, -1)) : [];
  const [styleKey] = options;
  const style = styleKey && styles.get(styleKey.keyRaw);
  if (options.length !== 1 || styleKey.handler || styleKey.valueRaw !== undefined || !style || style.before >= start ||
      from.kind !== 'moveTo' || to.kind !== 'lineTo' || !from.coordRaw || !to.coordRaw ||
      from.inlineNodes.length || to.inlineNodes.length ||
      skipWsAndComments(draw, '\\draw'.length + (graph.optionsRaw?.length ?? 0), draw.length) !== from.startOffset ||
      skipWsAndComments(draw, from.endOffset, draw.length) !== to.startOffset ||
      skipWsAndComments(draw, to.endOffset, draw.length) !== draw.length - 1) return undefined;

  const allowed = new Set([indexName, name]);
  const stroke = style.options.filter(({ keyRaw }) => keyRaw === 'draw').at(-1)?.valueRaw ?? 'black';
  const width = style.options.filter(({ keyRaw }) => keyRaw === 'line width').at(-1)?.valueRaw ?? '0.4pt';
  const widthCm = parseTikzCoordLiteralToCm(normalizeWidth(width));
  if (widthCm === null) return undefined;
  const strokes: { value: number; d: string }[] = [];
  for (const iteration of loop.entries) {
    const value = iteration.numericVars[indexName];
    if (!Number.isSafeInteger(value)) return undefined;
    const derived = evalPgfMath(expression, { vars: { [indexName]: value } });
    if (!derived.ok || !Number.isFinite(derived.value)) return undefined;
    const context: CoordEvalContext = {
      env: { vars: { [indexName]: value, [name]: derived.value } },
      scalarBasis2d: basis,
      scalarBasisNumericVars: allowed,
    };
    const a = resolveTikzCoord(from.coordRaw, context);
    const b = resolveTikzCoord(to.coordRaw, context);
    if (!a.ok || !b.ok || a.isRelative || b.isRelative || a.system !== 'implicit' || b.system !== 'implicit' ||
        ![a.x, a.y, b.x, b.y].every(Number.isFinite)) return undefined;
    const p = cmToSvg(a.x, a.y);
    const q = cmToSvg(b.x, b.y);
    strokes.push({ value, d: `M ${p.x} ${p.y} L ${q.x} ${q.y}` });
  }
  return { strokes, stroke, widthCm };
}
