import type { TikzStatement } from './model';
import { parsePgfKeysAst } from './pgfkeysCascade';
import { staticStrokeOption } from './staticPlotStrokeStyles';

const DECIMAL = String.raw`[+-]?(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)`;
const NUMBER = new RegExp(`^${DECIMAL}$`, 'u');
const MAGNITUDE = String.raw`(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)`;
const DOMAIN = new RegExp(`^(${DECIMAL})\\s*:\\s*(${DECIMAL})$`, 'u');
const CONSTANT_FIRST = new RegExp(String.raw`^\s*\(\s*(${DECIMAL})\s*([+-])\s*(${MAGNITUDE})\s*\*\s*x\s*\)\s*\/\s*(${MAGNITUDE})\s*$`, 'du');
const SLOPE_FIRST = new RegExp(String.raw`^\s*\(\s*(${DECIMAL})\s*\*\s*x\s*([+-])\s*(${MAGNITUDE})\s*\)\s*\/\s*(${MAGNITUDE})\s*$`, 'du');
const PLOT_INK = /^(?:black|blue|red|cyan|gray|green|magenta|white|smooth)$/u;
const PATH_ID = /^[A-Za-z][A-Za-z0-9_:-]*$/u;
const AXIS_STYLE = new Map([
  ['every axis plot post', /^\{\s*mark=none,\s*samples=[1-9]\d{0,3},\s*smooth\s*\}$/u],
  ['every axis x label', /^\{\s*at=\{\(current axis\.right of origin\)\},\s*anchor=north west\s*\}$/u],
  ['every axis y label', /^\{\s*at=\{\(ticklabel\* cs:1\)\},\s*anchor=east,\s*align=left\s*\}$/u],
]);

export interface AffineIntersectionInput {
  path: string;
  lineNumber: number;
  value: string;
  start: number;
}

function readNamedAffineSeries(syntax: string, statement: TikzStatement, constantFirst: boolean) {
  const { span, optionsSpan } = statement;
  if (!optionsSpan || statement.head !== '\\addplot' || statement.decidability !== 'class-a' ||
      syntax.slice(span.start + statement.head.length, optionsSpan.start).trim()) return;
  const options = parsePgfKeysAst(syntax.slice(optionsSpan.start + 1, optionsSpan.end - 1));
  const keys = new Map(options.map((entry) => [entry.keyRaw, entry.valueRaw]));
  if (keys.size !== options.length || !options.every((entry) => !entry.handler &&
      (entry.keyRaw === 'name path' || entry.keyRaw === 'domain' || staticStrokeOption(entry) ||
       (entry.valueRaw === undefined && PLOT_INK.test(entry.keyRaw))))) return;
  const domain = DOMAIN.exec(keys.get('domain') ?? '');
  const body = /^(\s*\{)([^{}]+)\}\s*;$/u.exec(syntax.slice(optionsSpan.end, span.end));
  const match = body && (constantFirst ? CONSTANT_FIRST : SLOPE_FIRST).exec(body[2]);
  const literalSpan = match && match.indices?.[1];
  const name = keys.get('name path');
  if (!domain || !body || !match || !literalSpan || !name) return;
  const min = Number(domain[1]);
  const max = Number(domain[2]);
  const factor = match[2] === '-' ? -1 : 1;
  const numerator = Number(match[1]);
  const term = factor * Number(match[3]);
  const divisor = Number(match[4]);
  const coefficient = constantFirst ? term : numerator;
  const intercept = constantFirst ? numerator : term;
  // Keep the accepted form inside ordinary PGF numeric bounds throughout its domain.
  const extent = Math.max(Math.abs(min), Math.abs(max));
  const magnitude = Math.abs(coefficient) * extent + Math.abs(intercept);
  if (min >= max || divisor < 0.01 || divisor > 16_000 ||
      Math.max(extent, magnitude, magnitude / divisor) > 16_000) return;
  return {
    name, min, max, slope: coefficient / divisor, intercept: intercept / divisor,
    input: { path: name, lineNumber: span.lineStart, value: match[1],
      start: optionsSpan.end + body[1].length + literalSpan[0] },
  };
}

export function hasDynamicAffineIntersectionContext(syntax: string) {
  const document = syntax.indexOf('\\begin{document}');
  const preamble = syntax.slice(0, Math.max(document, 0));
  return /(?:name\s+(?:intersections|path)|\/pgfplots\/[^\s,{}]+)\s*\/\s*\./u.test(syntax) ||
    /(?:every\s+(?:axis|path|picture|scope)[^,={}]*|execute\s+at[^,={}]*)\s*\/\s*\.|name\s+(?:path|intersections)\s*=/u.test(preamble) ||
    syntax.indexOf('\\tikzset', Math.max(document, 0)) >= 0 ||
    /\\(?:pgfkeys|tikzstyle|input|include|catcode|AtBeginDocument|(?:[gex]?def)|let|csname|(?:re)?newcommand)(?![A-Za-z@])/u.test(syntax) ||
    /\\pgfplotsset(?![A-Za-z@])(?!(?:\s*\{\s*compat\s*=\s*(?:1\.\d+|newest)\s*\}))/u.test(syntax);
}

function hasLiteralAxisOptions(syntax: string, span: TikzStatement['optionsSpan']) {
  if (!span) return true;
  return parsePgfKeysAst(syntax.slice(span.start + 1, span.end - 1)).every(({ keyName, valueRaw, handler }) => {
    if (valueRaw === undefined) return false;
    if (handler) {
      const expected = keyName === 'every axis plot post' ? 'append-style' : 'style';
      return handler === expected && AXIS_STYLE.get(keyName)?.test(valueRaw);
    }
    if (keyName === 'clip') return /^(?:true|false)$/u.test(valueRaw);
    if (keyName === 'ymin' || keyName === 'ymax' || keyName === 'xmin' || keyName === 'xmax' ||
        keyName === 'enlargelimits') return isAffineIntersectionLiteral(valueRaw);
    if (keyName === 'ytick' || keyName === 'xtick' || keyName === 'extra x ticks') {
      return valueRaw === '\\empty' || /^\{[\d ,.\-]+\}$/u.test(valueRaw);
    }
    if (keyName === 'axis x line' || keyName === 'axis y line') return /^(?:left|right|bottom|top|middle|box)$/u.test(valueRaw);
    return /^(?:xlabel|ylabel|extra x tick labels)$/u.test(keyName) &&
      /^[\p{L}\d\s$^_{}.,()\-]+$/u.test(valueRaw.replace(/\\textit(?![A-Za-z@])/gu, ''));
  });
}

/** Recognize a single constant of two straight named curves with an interior crossing. */
export function readAffineIntersectionInput(
  syntax: string, axis: TikzStatement, intersection: TikzStatement, firstName: string, secondName: string,
  addplotRedefinedAt: number,
): AffineIntersectionInput | undefined {
  if (!syntax.startsWith('\\begin{axis}', axis.span.start) || !hasLiteralAxisOptions(syntax, axis.optionsSpan) || firstName === secondName ||
      !intersection.optionsSpan || syntax.slice(intersection.optionsSpan.end, intersection.span.end).trim() !== ';') return;
  const paths = new Map<string, TikzStatement>();
  let cursor = axis.optionsSpan?.end ?? axis.span.start + '\\begin{axis}'.length;
  for (const statement of axis.children) {
    const { head, optionsSpan, span } = statement;
    if (statement.decidability !== 'class-a' || syntax.slice(cursor, span.start).trim() ||
        /\\/u.test(syntax.slice(span.start + head.length, span.end))) return;
    cursor = span.end;
    if (statement === intersection || head === '\\coordinate' || head === '\\fill') continue;
    if (head !== '\\addplot' || span.start >= addplotRedefinedAt) return;
    if (!optionsSpan) continue;
    const options = parsePgfKeysAst(syntax.slice(optionsSpan.start + 1, optionsSpan.end - 1));
    if (options.some((entry) => entry.handler || !(entry.keyRaw === 'name path' || entry.keyRaw === 'domain' ||
        staticStrokeOption(entry) || (entry.valueRaw === undefined && PLOT_INK.test(entry.keyRaw))))) return;
    const names = options.filter(({ keyRaw }) => keyRaw === 'name path');
    if (!names.length) continue;
    const name = names[0].valueRaw ?? '';
    if (names.length !== 1 || !PATH_ID.test(name) || paths.has(name)) return;
    paths.set(name, statement);
  }
  if (syntax.slice(cursor, axis.span.end).trim() !== '\\end{axis}') return;
  const parents = [firstName, secondName].map((name, index) => {
    const declaration = paths.get(name);
    if (!declaration || declaration.span.end > intersection.span.start) return;
    return readNamedAffineSeries(syntax, declaration, index === 0);
  });
  const [a, b] = parents;
  if (!a || !b || a.name !== firstName || b.name !== secondName || Math.abs(a.slope - b.slope) < 0.001) return;
  const x = (b.intercept - a.intercept) / (a.slope - b.slope);
  if (x <= Math.max(a.min, b.min) + 0.001 || x >= Math.min(a.max, b.max) - 0.001) return;
  return a.input;
}

export function isAffineIntersectionLiteral(input: string) {
  return NUMBER.test(input) && Math.abs(Number(input)) <= 16_000;
}
