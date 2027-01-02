/**
 * Wave TS-4: Clean-TikZ `PathActionGraph` parser, surgical coordinate/append patch planners,
 * SVG path `d` renderer, visual grammar formatters (`arrows.meta`, `patterns.meta`,
 * `decorations.*`, `spy`), and pure parametric CAD generators (zero `% tikzarium:n1:`).
 *
 * Hard constraints:
 * - Zero new dependencies, zero `eval` / `new Function`.
 * - Preserves exact UTF-16 spans, inline nodes, comments, and CRLF/LF on surgical patches.
 * - Masks `%` comments, `\verb`, and verbatim environments (`trySkipVerbatimEnv` -> `{ envName, end } | null`).
 * - Validates all generated/patched fragments against Class-C tokens, newlines, unescaped `%`, and unbalanced delimiters.
 */

import { resolveTikzCoord } from './coordAndCalcSolver';
import type { CoordEvalContext } from './coordAndCalcSolver';
import {
  detectClassCToken,
  findMatchingBrace,
  findMatchingBracket,
  findMatchingParen,
  isAsciiIdentChar,
  isAsciiLetter,
  isEscapedAt,
  isHorizontalWhitespaceCode,
  isWhitespaceCode,
  readControlWord,
  relativeCoordinateParenAt,
  skipWsAndComments,
  startsWithAt,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './lexer';
import { applyMultiSpanCheckedPatch } from './multiSpanPatch';
import type { MultiSpanPatchResult } from './multiSpanPatch';
import { findStatementById, parseTikzCst } from './parser';
import { parsePgfKeysAst, stripOuterBraces } from './pgfkeysCascade';
import { evalPgfMath } from './pgfMathEvaluator';

const CC_DQUOTE = 34;
const CC_PERCENT = 37;
const CC_LPAREN = 40;
const CC_RPAREN = 41;
const CC_PLUS = 43;
const CC_MINUS = 45;
const CC_DOT = 46;
const CC_COLON = 58;
const CC_SEMI = 59;
const CC_LBRACKET = 91;
const CC_BACKSLASH = 92;
const CC_RBRACKET = 93;
const CC_LBRACE = 123;
const CC_BAR = 124;
const CC_RBRACE = 125;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const TIKZ_TO_LOOSENESS_FACTOR = 0.3915;

export type PathActionKind =
  | 'path'
  | 'draw'
  | 'fill'
  | 'filldraw'
  | 'pattern'
  | 'shade'
  | 'shadedraw'
  | 'clip'
  | 'useasboundingbox';

const PATH_ACTION_KINDS: ReadonlySet<string> = new Set<PathActionKind>([
  'path',
  'draw',
  'fill',
  'filldraw',
  'pattern',
  'shade',
  'shadedraw',
  'clip',
  'useasboundingbox',
]);

export interface OffsetSpan {
  /** Inclusive UTF-16 offset. */
  start: number;
  /** Exclusive UTF-16 offset. */
  end: number;
}

export interface InlinePathDecoration {
  kind: 'node' | 'coordinate' | 'pic';
  name?: string;
  optionsRaw?: string;
  contentRaw?: string;
  startOffset: number;
  endOffset: number;
}

export type PathSegmentKind =
  | 'moveTo'
  | 'lineTo'
  | 'hvTo'
  | 'vhTo'
  | 'bezierControls'
  | 'toCurve'
  | 'rectangle'
  | 'circle'
  | 'ellipse'
  | 'arc'
  | 'grid'
  | 'parabola'
  | 'sinCos'
  | 'svgPath'
  | 'plot'
  | 'edge'
  | 'cycle';

export interface PathSegment {
  kind: PathSegmentKind;
  startOffset: number;
  endOffset: number;
  coordRaw?: string;
  coordSpan?: OffsetSpan;
  optionsRaw?: string;
  control1Raw?: string;
  control1Span?: OffsetSpan;
  control2Raw?: string;
  control2Span?: OffsetSpan;
  bendRaw?: string;
  bendSpan?: OffsetSpan;
  radiusRaw?: string;
  xRadiusRaw?: string;
  yRadiusRaw?: string;
  startAngleRaw?: string;
  endAngleRaw?: string;
  deltaAngleRaw?: string;
  sinCosOp?: 'sin' | 'cos';
  svgDataRaw?: string;
  plotBodyRaw?: string;
  inlineNodes: InlinePathDecoration[];
}

export interface PathActionGraph {
  action: PathActionKind;
  optionsRaw?: string;
  preactions: string[];
  postactions: string[];
  segments: PathSegment[];
  startOffset: number;
  endOffset: number;
  lineNumber: number;
}

export type ArrowMetaTipName =
  | 'Stealth'
  | 'Latex'
  | 'Triangle'
  | 'Circle'
  | 'Bar'
  | 'Bracket'
  | 'Hooks';

const ARROW_META_TIPS: ReadonlySet<string> = new Set<ArrowMetaTipName>([
  'Stealth',
  'Latex',
  'Triangle',
  'Circle',
  'Bar',
  'Bracket',
  'Hooks',
]);

export interface ArrowMetaSpec {
  tip: ArrowMetaTipName;
  length?: string;
  width?: string;
  angle?: string;
  open?: boolean;
  round?: boolean;
  sep?: string;
}

export type PatternMetaName = 'Lines' | 'Hatch' | 'Dots' | 'Stars';

const PATTERN_META_NAMES: ReadonlySet<string> = new Set<PatternMetaName>([
  'Lines',
  'Hatch',
  'Dots',
  'Stars',
]);

export interface PatternMetaSpec {
  pattern: PatternMetaName;
  angle?: string;
  distance?: string;
  lineWidth?: string;
  radius?: string;
  xshift?: string;
  yshift?: string;
}

export type DecorationName =
  | 'snake'
  | 'zigzag'
  | 'coil'
  | 'random steps'
  | 'brace'
  | 'ticks'
  | 'markings'
  | 'text along path';

const DECORATION_LIBRARIES: Readonly<Record<DecorationName, string>> = {
  snake: 'decorations.pathmorphing',
  zigzag: 'decorations.pathmorphing',
  coil: 'decorations.pathmorphing',
  'random steps': 'decorations.pathmorphing',
  brace: 'decorations.pathreplacing',
  ticks: 'decorations.pathreplacing',
  markings: 'decorations.markings',
  'text along path': 'decorations.text',
};

export interface DecorationSpec {
  name: DecorationName;
  amplitude?: string;
  segmentLength?: string;
  aspect?: string;
  raise?: string;
  mirror?: boolean;
  preLength?: string;
  postLength?: string;
  mark?: string;
  text?: string;
}

export interface FormattedDecorationOption {
  option: string;
  requiredLibrary: string;
}

export interface SpySpec {
  target: string;
  inNodeAt: string;
  magnification?: number;
  size?: string;
  width?: string;
  height?: string;
  shape?: 'circle' | 'rectangle';
  color?: string;
  connectSpies?: boolean;
  options?: string[];
}

export interface CadPoint2D {
  x: number;
  y: number;
}

export interface CleanCadStyleOptions {
  command?: 'draw' | 'fill' | 'filldraw' | 'path';
  drawOptions?: string;
  precision?: number;
}

export interface CleanSmoothSplineOptions extends CleanCadStyleOptions {
  closed?: boolean;
  tension?: number;
}

export interface CleanAnalyticalPlotOptions extends CleanCadStyleOptions {
  variable?: string;
  smooth?: boolean;
}

// ---------------------------------------------------------------------------
// Safety & validation helpers
// ---------------------------------------------------------------------------

function hasUnbalancedDelimiters(text: string): boolean {
  const stack: number[] = [];
  const len = text.length;
  let p = 0;
  while (p < len) {
    const ch = text.charCodeAt(p);
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(text, p, len);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(text, p, len);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      p += 2;
      continue;
    }
    if (ch === CC_LBRACE || ch === CC_LBRACKET || ch === CC_LPAREN) {
      stack.push(ch);
    } else if (ch === CC_RBRACE) {
      if (stack.pop() !== CC_LBRACE) return true;
    } else if (ch === CC_RBRACKET) {
      if (stack.pop() !== CC_LBRACKET) return true;
    } else if (ch === CC_RPAREN) {
      if (stack.pop() !== CC_LPAREN) return true;
    }
    p++;
  }
  return stack.length !== 0;
}

function findUnescapedPercent(text: string): number {
  const len = text.length;
  let p = 0;
  while (p < len) {
    const ch = text.charCodeAt(p);
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(text, p, len);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      p += 2;
      continue;
    }
    if (ch === CC_PERCENT && !isEscapedAt(text, p)) {
      return p;
    }
    p++;
  }
  return -1;
}

function validateCleanTexFragment(
  raw: string,
  label: string,
  opts?: { allowEmpty?: boolean; checkBalanced?: boolean }
): string | null {
  if (raw.includes('\n') || raw.includes('\r')) {
    return `${label}: перенос строки запрещён.`;
  }
  const trimmed = raw.trim();
  if (!trimmed && !opts?.allowEmpty) {
    return `${label}: пустое значение недопустимо.`;
  }
  if (trimmed.includes('tikzarium:n1:')) {
    return `${label}: маркер % tikzarium:n1: запрещён.`;
  }
  const classC = detectClassCToken(trimmed, 0, trimmed.length);
  if (classC) {
    return `${label}: обнаружен запрещённый токен Class-C (${classC}).`;
  }
  if (findUnescapedPercent(trimmed) !== -1) {
    return `${label}: неэкранированный символ % запрещён.`;
  }
  if (opts?.checkBalanced !== false && hasUnbalancedDelimiters(trimmed)) {
    return `${label}: несбалансированные скобки.`;
  }
  return null;
}

function assertCleanTexFragment(
  raw: string,
  label: string,
  opts?: { allowEmpty?: boolean; checkBalanced?: boolean }
): string {
  const err = validateCleanTexFragment(raw, label, opts);
  if (err) throw new Error(err);
  return raw.trim();
}

function assertFinite(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${label}: ожидается конечное число.`);
  }
  return value;
}

function formatCadNum(value: number, precision = 4): string {
  const clean = Math.abs(value) < 1e-12 ? 0 : value;
  const fixed = Number(clean.toFixed(precision));
  return Object.is(fixed, -0) ? '0' : fixed.toString();
}

function formatSvgNum(value: number): string {
  const clean = Math.abs(value) < 1e-9 ? 0 : value;
  const fixed = Number(clean.toFixed(4));
  return Object.is(fixed, -0) ? '0' : fixed.toString();
}

function failPatch(source: string, errorRu: string): MultiSpanPatchResult {
  // Reuse applyMultiSpanCheckedPatch failure structure via an invalid sentinel or direct call.
  const lineEnding: '\r\n' | '\n' = source.includes('\r\n') ? '\r\n' : '\n';
  const noop = applyMultiSpanCheckedPatch(source, []);
  return {
    ok: false,
    nextSource: source,
    lineEnding,
    beforeDigest: noop.beforeDigest,
    afterDigest: noop.beforeDigest,
    byteDelta: 0,
    changedStartLine: 1,
    changedEndLine: 1,
    appliedCount: 0,
    inverseItems: [],
    errorRu,
  };
}

function isCoordToken(raw: string): boolean {
  const s = raw.trim();
  return readPathCoord(s, 0, s.length)?.end === s.length;
}

// ---------------------------------------------------------------------------
// Low-level Path scanning helpers
// ---------------------------------------------------------------------------

function readPathCoord(
  source: string,
  pos: number,
  limit: number
): { start: number; end: number; raw: string } | null {
  const p = skipWsAndComments(source, pos, limit);
  if (p >= limit) return null;
  const parenPos = source.charCodeAt(p) === CC_PLUS
    ? relativeCoordinateParenAt(source, p, limit) : p;
  if (parenPos < 0 || source.charCodeAt(parenPos) !== CC_LPAREN) return null;
  const close = findMatchingParen(source, parenPos, limit);
  if (close === -1) return null;
  return { start: p, end: close, raw: source.slice(p, close) };
}

function readOptionalBracketRaw(
  source: string,
  pos: number,
  limit: number
): { start: number; end: number; raw: string } | null {
  const p = skipWsAndComments(source, pos, limit);
  if (p >= limit || source.charCodeAt(p) !== CC_LBRACKET) return null;
  const close = findMatchingBracket(source, p, limit);
  if (close === -1) return null;
  return { start: p, end: close, raw: source.slice(p, close) };
}

function readOptionalBraceRaw(
  source: string,
  pos: number,
  limit: number
): { start: number; end: number; raw: string } | null {
  const p = skipWsAndComments(source, pos, limit);
  if (p >= limit || source.charCodeAt(p) !== CC_LBRACE) return null;
  const close = findMatchingBrace(source, p, limit);
  if (close === -1) return null;
  return { start: p, end: close, raw: source.slice(p, close) };
}

function readKeywordAt(source: string, pos: number, limit: number): { word: string; end: number } | null {
  if (pos >= limit || !isAsciiLetter(source.charCodeAt(pos))) return null;
  if (pos > 0) {
    const prev = source.charCodeAt(pos - 1);
    if (prev === CC_BACKSLASH || isAsciiIdentChar(prev)) return null;
  }
  let end = pos + 1;
  while (end < limit && isAsciiLetter(source.charCodeAt(end))) {
    end++;
  }
  return { word: source.slice(pos, end), end };
}

function matchWordAt(source: string, pos: number, limit: number, word: string): number {
  const kw = readKeywordAt(source, pos, limit);
  if (kw && kw.word === word) return kw.end;
  return -1;
}

function parseInlineDecoration(
  source: string,
  pos: number,
  limit: number,
  baseOffset: number
): { deco: InlinePathDecoration; end: number } | null {
  const kw = readKeywordAt(source, pos, limit);
  if (!kw || (kw.word !== 'node' && kw.word !== 'coordinate' && kw.word !== 'pic')) {
    return null;
  }
  const kind = kw.word;
  let p = kw.end;
  let optionsRaw: string | undefined;
  let name: string | undefined;
  let contentRaw: string | undefined;

  while (p < limit) {
    const next = skipWsAndComments(source, p, limit);
    if (next >= limit) {
      p = next;
      break;
    }
    const ch = source.charCodeAt(next);
    if (ch === CC_LBRACKET && optionsRaw === undefined) {
      const br = readOptionalBracketRaw(source, next, limit);
      if (!br) break;
      optionsRaw = br.raw;
      p = br.end;
      continue;
    }
    if (ch === CC_LPAREN && name === undefined) {
      const close = findMatchingParen(source, next, limit);
      if (close === -1) break;
      name = source.slice(next + 1, close - 1).trim();
      p = close;
      continue;
    }
    const atEnd = matchWordAt(source, next, limit, 'at');
    if (atEnd !== -1) {
      const coord = readPathCoord(source, atEnd, limit);
      if (coord) {
        p = coord.end;
        continue;
      }
    }
    if (ch === CC_LBRACE && kind !== 'coordinate') {
      const close = findMatchingBrace(source, next, limit);
      if (close === -1) break;
      contentRaw = source.slice(next + 1, close - 1);
      p = close;
      break;
    }
    // Optional `pic` type word before `{content}` or `;`
    if (kind === 'pic' && isAsciiLetter(ch)) {
      const typeKw = readKeywordAt(source, next, limit);
      if (typeKw && typeKw.word !== 'node' && typeKw.word !== 'coordinate' && typeKw.word !== 'pic') {
        const afterType = skipWsAndComments(source, typeKw.end, limit);
        if (afterType < limit && source.charCodeAt(afterType) === CC_LBRACE) {
          const close = findMatchingBrace(source, afterType, limit);
          if (close !== -1) {
            contentRaw = `${typeKw.word} ${source.slice(afterType, close)}`;
            p = close;
            break;
          }
        }
        contentRaw = typeKw.word;
        p = typeKw.end;
        break;
      }
    }
    break;
  }

  return {
    deco: {
      kind,
      name,
      optionsRaw,
      contentRaw,
      startOffset: baseOffset + pos,
      endOffset: baseOffset + p,
    },
    end: p,
  };
}

function consumeInlineDecorations(
  source: string,
  pos: number,
  limit: number,
  baseOffset: number
): { nodes: InlinePathDecoration[]; end: number } {
  const nodes: InlinePathDecoration[] = [];
  let p = pos;
  while (p < limit) {
    const next = skipWsAndComments(source, p, limit);
    if (next >= limit) {
      p = next;
      break;
    }
    const parsed = parseInlineDecoration(source, next, limit, baseOffset);
    if (!parsed) {
      p = next;
      break;
    }
    nodes.push(parsed.deco);
    p = parsed.end;
  }
  return { nodes, end: p };
}

function parseTopLevelKeyValues(optionsRaw: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!optionsRaw) return map;
  const trimmed = optionsRaw.trim();
  const inner =
    trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  const entries = parsePgfKeysAst(inner);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    map.set(e.keyName.trim().toLowerCase(), e.valueRaw !== undefined ? stripOuterBraces(e.valueRaw).trim() : '');
  }
  return map;
}

function splitTopLevelColon(raw: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === CC_LBRACE) braceDepth++;
    else if (ch === CC_RBRACE && braceDepth > 0) braceDepth--;
    else if (braceDepth === 0) {
      if (ch === CC_LBRACKET) bracketDepth++;
      else if (ch === CC_RBRACKET && bracketDepth > 0) bracketDepth--;
      else if (bracketDepth === 0) {
        if (ch === CC_LPAREN) parenDepth++;
        else if (ch === CC_RPAREN && parenDepth > 0) parenDepth--;
        else if (parenDepth === 0 && ch === CC_COLON) {
          parts.push(raw.slice(start, i).trim());
          start = i + 1;
        }
      }
    }
  }
  parts.push(raw.slice(start).trim());
  return parts;
}

function splitTopLevelAnd(raw: string): [string, string] | null {
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === CC_LBRACE) braceDepth++;
    else if (ch === CC_RBRACE && braceDepth > 0) braceDepth--;
    else if (braceDepth === 0) {
      if (ch === CC_LBRACKET) bracketDepth++;
      else if (ch === CC_RBRACKET && bracketDepth > 0) bracketDepth--;
      else if (bracketDepth === 0) {
        if (ch === CC_LPAREN) parenDepth++;
        else if (ch === CC_RPAREN && parenDepth > 0) parenDepth--;
        else if (parenDepth === 0 && startsWithAt(raw, i, raw.length, 'and')) {
          const prevOk = i === 0 || isWhitespaceCode(raw.charCodeAt(i - 1));
          const nextOk = i + 3 < raw.length && isWhitespaceCode(raw.charCodeAt(i + 3));
          if (prevOk && nextOk) {
            return [raw.slice(0, i).trim(), raw.slice(i + 3).trim()];
          }
        }
      }
    }
  }
  return null;
}

function parsePrePostActions(optionsRaw: string | undefined): {
  preactions: string[];
  postactions: string[];
} {
  const preactions: string[] = [];
  const postactions: string[] = [];
  if (!optionsRaw) return { preactions, postactions };
  const inner =
    optionsRaw.startsWith('[') && optionsRaw.endsWith(']')
      ? optionsRaw.slice(1, -1)
      : optionsRaw;
  const entries = parsePgfKeysAst(inner);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const key = e.keyName.trim().toLowerCase();
    if (key === 'preaction' && e.valueRaw !== undefined) {
      preactions.push(stripOuterBraces(e.valueRaw).trim());
    } else if (key === 'postaction' && e.valueRaw !== undefined) {
      postactions.push(stripOuterBraces(e.valueRaw).trim());
    }
  }
  return { preactions, postactions };
}

function extractArcParams(
  optionsRaw: string | undefined,
  parenRaw: string | undefined
): {
  startAngleRaw?: string;
  endAngleRaw?: string;
  deltaAngleRaw?: string;
  radiusRaw?: string;
  xRadiusRaw?: string;
  yRadiusRaw?: string;
} {
  const kv = parseTopLevelKeyValues(optionsRaw);
  let startAngleRaw = kv.get('start angle');
  let endAngleRaw = kv.get('end angle');
  let deltaAngleRaw = kv.get('delta angle');
  let radiusRaw = kv.get('radius');
  let xRadiusRaw = kv.get('x radius');
  let yRadiusRaw = kv.get('y radius');

  if (parenRaw) {
    const inner = parenRaw.trim().slice(1, -1).trim();
    const parts = splitTopLevelColon(inner);
    if (parts.length >= 2) {
      if (startAngleRaw === undefined && parts[0]) startAngleRaw = parts[0];
      if (endAngleRaw === undefined && parts[1]) endAngleRaw = parts[1];
      if (parts.length >= 3 && parts[2]) {
        const pair = splitTopLevelAnd(parts[2]);
        if (pair) {
          if (xRadiusRaw === undefined) xRadiusRaw = pair[0];
          if (yRadiusRaw === undefined) yRadiusRaw = pair[1];
        } else if (radiusRaw === undefined) {
          radiusRaw = parts[2];
        }
      }
    }
  }
  return { startAngleRaw, endAngleRaw, deltaAngleRaw, radiusRaw, xRadiusRaw, yRadiusRaw };
}

function readPlotBody(source: string, pos: number, limit: number): { raw: string; end: number } {
  let p = skipWsAndComments(source, pos, limit);
  const start = p;

  const kw = readKeywordAt(source, p, limit);
  if (kw && (kw.word === 'coordinates' || kw.word === 'file')) {
    const br = readOptionalBraceRaw(source, kw.end, limit);
    if (br) return { raw: source.slice(start, br.end), end: br.end };
  }
  if (kw && kw.word === 'table') {
    let cur = kw.end;
    const opt = readOptionalBracketRaw(source, cur, limit);
    if (opt) cur = opt.end;
    const br = readOptionalBraceRaw(source, cur, limit);
    if (br) return { raw: source.slice(start, br.end), end: br.end };
  }
  if (kw && kw.word === 'function') {
    const br = readOptionalBraceRaw(source, kw.end, limit);
    if (br) return { raw: source.slice(start, br.end), end: br.end };
  }
  if (p < limit && source.charCodeAt(p) === CC_LPAREN) {
    const close = findMatchingParen(source, p, limit);
    if (close !== -1) return { raw: source.slice(start, close), end: close };
  }
  if (p < limit && source.charCodeAt(p) === CC_LBRACE) {
    const close = findMatchingBrace(source, p, limit);
    if (close !== -1) return { raw: source.slice(start, close), end: close };
  }
  return { raw: '', end: pos };
}

// ---------------------------------------------------------------------------
// Public PathActionGraph parser
// ---------------------------------------------------------------------------

/**
 * Parses a single TikZ path statement (`\path`, `\draw`, `\fill`, `\filldraw`, `\pattern`,
 * `\shade`, `\shadedraw`, `\clip`, `\useasboundingbox`) into a span-preserving `PathActionGraph`.
 * Returns `null` if `stmtSrc` does not begin with a supported path command.
 */
export function parsePathActionGraph(stmtSrc: string, baseOffset = 0): PathActionGraph | null {
  const len = stmtSrc.length;
  let p = skipWsAndComments(stmtSrc, 0, len);
  if (p >= len || stmtSrc.charCodeAt(p) !== CC_BACKSLASH) return null;

  const startLocal = p;
  const cw = readControlWord(stmtSrc, p, len);
  if (!cw) return null;

  const actionName = cw.name.slice(1);
  if (!PATH_ACTION_KINDS.has(actionName)) return null;
  const action = actionName as PathActionKind;
  p = cw.end;

  let optionsRaw: string | undefined;
  const optBr = readOptionalBracketRaw(stmtSrc, p, len);
  if (optBr) {
    optionsRaw = optBr.raw;
    p = optBr.end;
  }

  // A leading control word can expand to the whole geometry. Do not invent its path.
  if (readControlWord(stmtSrc, skipWsAndComments(stmtSrc, p, len), len)) return null;
  const { preactions, postactions } = parsePrePostActions(optionsRaw);
  const segments: PathSegment[] = [];

  while (p < len) {
    p = skipWsAndComments(stmtSrc, p, len);
    if (p >= len) break;

    const ch = stmtSrc.charCodeAt(p);
    if (ch === CC_SEMI) {
      p++;
      break;
    }

    // Mask `\verb` and verbatim environments safely (NOTE: trySkipVerbatimEnv returns `{ envName, end } | null`).
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(stmtSrc, p, len);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(stmtSrc, p, len);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      const innerCw = readControlWord(stmtSrc, p, len);
      p = innerCw ? innerCw.end : p + 2;
      continue;
    }

    // Standalone inline decoration after a previous segment attaches to it.
    const inlineTry = parseInlineDecoration(stmtSrc, p, len, baseOffset);
    if (inlineTry) {
      if (segments.length > 0) {
        segments[segments.length - 1].inlineNodes.push(inlineTry.deco);
      }
      p = inlineTry.end;
      continue;
    }

    // `--` -> lineTo
    if (ch === CC_MINUS && p + 1 < len && stmtSrc.charCodeAt(p + 1) === CC_MINUS) {
      const segStart = p;
      const inlines = consumeInlineDecorations(stmtSrc, p + 2, len, baseOffset);
      const coord = readPathCoord(stmtSrc, inlines.end, len);
      if (coord) {
        segments.push({
          kind: 'lineTo',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + coord.end,
          coordRaw: coord.raw,
          coordSpan: { start: baseOffset + coord.start, end: baseOffset + coord.end },
          inlineNodes: inlines.nodes,
        });
        p = coord.end;
      } else if (
        startsWithAt(stmtSrc, inlines.end, len, 'cycle') &&
        (inlines.end + 5 >= len || !isAsciiIdentChar(stmtSrc.charCodeAt(inlines.end + 5)))
      ) {
        // Closed path `-- cycle` (matches Rust path_graph.rs: emit single Cycle segment).
        segments.push({
          kind: 'cycle',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + inlines.end + 5,
          inlineNodes: inlines.nodes,
        });
        p = inlines.end + 5;
      } else {
        segments.push({
          kind: 'lineTo',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + inlines.end,
          inlineNodes: inlines.nodes,
        });
        p = inlines.end;
      }
      continue;
    }

    // `-|` -> hvTo
    if (ch === CC_MINUS && p + 1 < len && stmtSrc.charCodeAt(p + 1) === CC_BAR) {
      const segStart = p;
      const inlines = consumeInlineDecorations(stmtSrc, p + 2, len, baseOffset);
      const coord = readPathCoord(stmtSrc, inlines.end, len);
      if (coord) {
        segments.push({
          kind: 'hvTo',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + coord.end,
          coordRaw: coord.raw,
          coordSpan: { start: baseOffset + coord.start, end: baseOffset + coord.end },
          inlineNodes: inlines.nodes,
        });
        p = coord.end;
      } else {
        p = inlines.end;
      }
      continue;
    }

    // `|-` -> vhTo
    if (ch === CC_BAR && p + 1 < len && stmtSrc.charCodeAt(p + 1) === CC_MINUS) {
      const segStart = p;
      const inlines = consumeInlineDecorations(stmtSrc, p + 2, len, baseOffset);
      const coord = readPathCoord(stmtSrc, inlines.end, len);
      if (coord) {
        segments.push({
          kind: 'vhTo',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + coord.end,
          coordRaw: coord.raw,
          coordSpan: { start: baseOffset + coord.start, end: baseOffset + coord.end },
          inlineNodes: inlines.nodes,
        });
        p = coord.end;
      } else {
        p = inlines.end;
      }
      continue;
    }

    // `.. controls (c1) [and (c2)] .. [nodes] (target)` -> bezierControls
    if (
      ch === CC_DOT &&
      p + 1 < len &&
      stmtSrc.charCodeAt(p + 1) === CC_DOT &&
      (p + 2 >= len || stmtSrc.charCodeAt(p + 2) !== CC_DOT)
    ) {
      const segStart = p;
      let cur = skipWsAndComments(stmtSrc, p + 2, len);
      const controlsEnd = matchWordAt(stmtSrc, cur, len, 'controls');
      if (controlsEnd !== -1) {
        const c1 = readPathCoord(stmtSrc, controlsEnd, len);
        if (c1) {
          cur = skipWsAndComments(stmtSrc, c1.end, len);
          let c2: { start: number; end: number; raw: string } | null = null;
          const andEnd = matchWordAt(stmtSrc, cur, len, 'and');
          if (andEnd !== -1) {
            c2 = readPathCoord(stmtSrc, andEnd, len);
            if (c2) cur = skipWsAndComments(stmtSrc, c2.end, len);
          }
          if (startsWithAt(stmtSrc, cur, len, '..')) {
            const inlines = consumeInlineDecorations(stmtSrc, cur + 2, len, baseOffset);
            const target = readPathCoord(stmtSrc, inlines.end, len);
            if (target) {
              segments.push({
                kind: 'bezierControls',
                startOffset: baseOffset + segStart,
                endOffset: baseOffset + target.end,
                coordRaw: target.raw,
                coordSpan: { start: baseOffset + target.start, end: baseOffset + target.end },
                control1Raw: c1.raw,
                control1Span: { start: baseOffset + c1.start, end: baseOffset + c1.end },
                control2Raw: c2?.raw,
                control2Span: c2
                  ? { start: baseOffset + c2.start, end: baseOffset + c2.end }
                  : undefined,
                inlineNodes: inlines.nodes,
              });
              p = target.end;
              continue;
            }
          }
        }
      }
      p += 2;
      continue;
    }

    // Keywords
    const kw = readKeywordAt(stmtSrc, p, len);
    if (kw) {
      const segStart = p;
      if (kw.word === 'cycle') {
        segments.push({
          kind: 'cycle',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + kw.end,
          inlineNodes: [],
        });
        p = kw.end;
        continue;
      }
      if (kw.word === 'to' || kw.word === 'edge') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        if (opt) cur = opt.end;
        const inlines = consumeInlineDecorations(stmtSrc, cur, len, baseOffset);
        const coord = readPathCoord(stmtSrc, inlines.end, len);
        segments.push({
          kind: kw.word === 'to' ? 'toCurve' : 'edge',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + (coord ? coord.end : inlines.end),
          optionsRaw: opt?.raw,
          coordRaw: coord?.raw,
          coordSpan: coord
            ? { start: baseOffset + coord.start, end: baseOffset + coord.end }
            : undefined,
          inlineNodes: inlines.nodes,
        });
        p = coord ? coord.end : inlines.end;
        continue;
      }
      if (kw.word === 'rectangle') {
        const inlines = consumeInlineDecorations(stmtSrc, kw.end, len, baseOffset);
        const coord = readPathCoord(stmtSrc, inlines.end, len);
        segments.push({
          kind: 'rectangle',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + (coord ? coord.end : inlines.end),
          coordRaw: coord?.raw,
          coordSpan: coord
            ? { start: baseOffset + coord.start, end: baseOffset + coord.end }
            : undefined,
          inlineNodes: inlines.nodes,
        });
        p = coord ? coord.end : inlines.end;
        continue;
      }
      if (kw.word === 'circle') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        let radiusRaw: string | undefined;
        let xRadiusRaw: string | undefined;
        let yRadiusRaw: string | undefined;
        if (opt) {
          cur = opt.end;
          const kv = parseTopLevelKeyValues(opt.raw);
          radiusRaw = kv.get('radius');
          xRadiusRaw = kv.get('x radius');
          yRadiusRaw = kv.get('y radius');
        } else {
          const paren = readPathCoord(stmtSrc, cur, len);
          if (paren) {
            radiusRaw = paren.raw.slice(1, -1).trim();
            cur = paren.end;
          }
        }
        segments.push({
          kind: 'circle',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + cur,
          optionsRaw: opt?.raw,
          radiusRaw,
          xRadiusRaw,
          yRadiusRaw,
          inlineNodes: [],
        });
        p = cur;
        continue;
      }
      if (kw.word === 'ellipse') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        let xRadiusRaw: string | undefined;
        let yRadiusRaw: string | undefined;
        if (opt) {
          cur = opt.end;
          for (const entry of parsePgfKeysAst(opt.raw.slice(1, -1))) {
            if (entry.handler) continue;
            const value = entry.valueRaw === undefined ? undefined : stripOuterBraces(entry.valueRaw).trim();
            if (entry.keyName === 'radius' || entry.keyName === 'x radius') xRadiusRaw = value;
            if (entry.keyName === 'radius' || entry.keyName === 'y radius') yRadiusRaw = value;
          }
        } else {
          const paren = readPathCoord(stmtSrc, cur, len);
          if (paren) {
            const inner = paren.raw.slice(1, -1).trim();
            const pair = splitTopLevelAnd(inner);
            if (pair) {
              xRadiusRaw = pair[0];
              yRadiusRaw = pair[1];
            } else {
              xRadiusRaw = inner;
              yRadiusRaw = inner;
            }
            cur = paren.end;
          }
        }
        segments.push({
          kind: 'ellipse',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + cur,
          optionsRaw: opt?.raw,
          xRadiusRaw,
          yRadiusRaw,
          inlineNodes: [],
        });
        p = cur;
        continue;
      }
      if (kw.word === 'arc') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        let parenRaw: string | undefined;
        if (opt) {
          cur = opt.end;
        } else {
          const paren = readPathCoord(stmtSrc, cur, len);
          if (paren) {
            parenRaw = paren.raw;
            cur = paren.end;
          }
        }
        const arcParams = extractArcParams(opt?.raw, parenRaw);
        segments.push({
          kind: 'arc',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + cur,
          optionsRaw: opt?.raw,
          ...arcParams,
          inlineNodes: [],
        });
        p = cur;
        continue;
      }
      if (kw.word === 'grid') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        if (opt) cur = opt.end;
        const inlines = consumeInlineDecorations(stmtSrc, cur, len, baseOffset);
        const coord = readPathCoord(stmtSrc, inlines.end, len);
        segments.push({
          kind: 'grid',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + (coord ? coord.end : inlines.end),
          optionsRaw: opt?.raw,
          coordRaw: coord?.raw,
          coordSpan: coord
            ? { start: baseOffset + coord.start, end: baseOffset + coord.end }
            : undefined,
          inlineNodes: inlines.nodes,
        });
        p = coord ? coord.end : inlines.end;
        continue;
      }
      if (kw.word === 'parabola') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        if (opt) cur = opt.end;
        let bendCoord: { start: number; end: number; raw: string } | null = null;
        const afterOpt = skipWsAndComments(stmtSrc, cur, len);
        const bendEnd = matchWordAt(stmtSrc, afterOpt, len, 'bend');
        if (bendEnd !== -1) {
          bendCoord = readPathCoord(stmtSrc, bendEnd, len);
          if (bendCoord) cur = bendCoord.end;
        }
        const inlines = consumeInlineDecorations(stmtSrc, cur, len, baseOffset);
        const coord = readPathCoord(stmtSrc, inlines.end, len);
        segments.push({
          kind: 'parabola',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + (coord ? coord.end : inlines.end),
          optionsRaw: opt?.raw,
          bendRaw: bendCoord?.raw,
          bendSpan: bendCoord
            ? { start: baseOffset + bendCoord.start, end: baseOffset + bendCoord.end }
            : undefined,
          coordRaw: coord?.raw,
          coordSpan: coord
            ? { start: baseOffset + coord.start, end: baseOffset + coord.end }
            : undefined,
          inlineNodes: inlines.nodes,
        });
        p = coord ? coord.end : inlines.end;
        continue;
      }
      if (kw.word === 'sin' || kw.word === 'cos') {
        const inlines = consumeInlineDecorations(stmtSrc, kw.end, len, baseOffset);
        const coord = readPathCoord(stmtSrc, inlines.end, len);
        segments.push({
          kind: 'sinCos',
          sinCosOp: kw.word,
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + (coord ? coord.end : inlines.end),
          coordRaw: coord?.raw,
          coordSpan: coord
            ? { start: baseOffset + coord.start, end: baseOffset + coord.end }
            : undefined,
          inlineNodes: inlines.nodes,
        });
        p = coord ? coord.end : inlines.end;
        continue;
      }
      if (kw.word === 'svg') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        if (opt) cur = opt.end;
        let svgDataRaw: string | undefined;
        const afterOpt = skipWsAndComments(stmtSrc, cur, len);
        if (afterOpt < len && stmtSrc.charCodeAt(afterOpt) === CC_LBRACE) {
          const br = readOptionalBraceRaw(stmtSrc, afterOpt, len);
          if (br) {
            svgDataRaw = br.raw.slice(1, -1).trim();
            cur = br.end;
          }
        } else if (afterOpt < len && stmtSrc.charCodeAt(afterOpt) === CC_DQUOTE) {
          const closeQ = stmtSrc.indexOf('"', afterOpt + 1);
          if (closeQ !== -1 && closeQ < len) {
            svgDataRaw = stmtSrc.slice(afterOpt + 1, closeQ);
            cur = closeQ + 1;
          }
        }
        segments.push({
          kind: 'svgPath',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + cur,
          optionsRaw: opt?.raw,
          svgDataRaw,
          inlineNodes: [],
        });
        p = cur;
        continue;
      }
      if (kw.word === 'plot') {
        let cur = kw.end;
        const opt = readOptionalBracketRaw(stmtSrc, cur, len);
        if (opt) cur = opt.end;
        const body = readPlotBody(stmtSrc, cur, len);
        segments.push({
          kind: 'plot',
          startOffset: baseOffset + segStart,
          endOffset: baseOffset + Math.max(cur, body.end),
          optionsRaw: opt?.raw,
          plotBodyRaw: body.raw || undefined,
          inlineNodes: [],
        });
        p = Math.max(cur, body.end);
        continue;
      }
      if (kw.word === 'let') {
        // Skip path-local `let ... in` safely.
        let cur = kw.end;
        while (cur < len) {
          cur = skipWsAndComments(stmtSrc, cur, len);
          if (cur >= len || stmtSrc.charCodeAt(cur) === CC_SEMI) break;
          const maybeIn = matchWordAt(stmtSrc, cur, len, 'in');
          if (maybeIn !== -1) {
            cur = maybeIn;
            break;
          }
          if (stmtSrc.charCodeAt(cur) === CC_LBRACE) {
            const c = findMatchingBrace(stmtSrc, cur, len);
            cur = c !== -1 ? c : cur + 1;
            continue;
          }
          if (stmtSrc.charCodeAt(cur) === CC_LPAREN) {
            const c = findMatchingParen(stmtSrc, cur, len);
            cur = c !== -1 ? c : cur + 1;
            continue;
          }
          cur++;
        }
        p = cur;
        continue;
      }
      p = kw.end;
      continue;
    }

    // Bare coordinate `(x,y)`, `+(dx,dy)`, `++(dx,dy)` -> moveTo
    const coord = readPathCoord(stmtSrc, p, len);
    if (coord) {
      segments.push({
        kind: 'moveTo',
        startOffset: baseOffset + coord.start,
        endOffset: baseOffset + coord.end,
        coordRaw: coord.raw,
        coordSpan: { start: baseOffset + coord.start, end: baseOffset + coord.end },
        inlineNodes: [],
      });
      p = coord.end;
      continue;
    }

    p++;
  }

  return {
    action,
    optionsRaw,
    preactions,
    postactions,
    segments,
    startOffset: baseOffset + startLocal,
    endOffset: baseOffset + p,
    lineNumber: 1,
  };
}

// ---------------------------------------------------------------------------
// Surgical patch planners
// ---------------------------------------------------------------------------

function relativePrefix(coord: string): string {
  return coord.startsWith('++') ? '++' : coord.startsWith('+') ? '+' : '';
}

function isCalcCoord(coord: string): boolean {
  const open = skipWsAndComments(coord, relativePrefix(coord).length, coord.length);
  return coord[open] === '(' && coord.slice(open + 1).trimStart().startsWith('$');
}

// Only a single literal interpolation factor between two parenthesized points can be patched.
const CALC_FACTOR = /^(\(\$\s*\([^!()]*\)\s*!\s*)([+-]?(?:\d+(?:\.\d*)?|\.\d+))(\s*!\s*\([^!()]*\)\s*\$\))$/;

export function parseLiteralCalcInterpolation(coord: string) {
  const match = CALC_FACTOR.exec(coord);
  if (!match || !Number.isFinite(Number(match[2])) || validateCleanTexFragment(coord, 'Координата сегмента')) {
    return null;
  }
  const [, prefix, factor, suffix] = match;
  return { prefix, factor, suffix };
}

/**
 * Surgically replaces ONLY the `coordSpan` of segment `segmentIndex` inside path statement
 * `statementId`, preserving inline nodes, comments, formatting, and CRLF/LF byte-for-byte.
 */
export function planPatchPathSegmentCoord(
  source: string,
  statementId: string,
  segmentIndex: number,
  newCoord: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const err = validateCleanTexFragment(newCoord, 'Координата сегмента');
  if (err) return failPatch(source, err);

  const trimmed = newCoord.trim();
  if (!isCoordToken(trimmed)) {
    return failPatch(
      source,
      `Некорректный формат координаты TikZ: '${trimmed}' (ожидается (...), +(...) или ++(...)).`
    );
  }

  const cst = parseTikzCst(source);
  const stmt = findStatementById(cst, statementId);
  if (!stmt) {
    return failPatch(source, `Оператор '${statementId}' не найден в CST.`);
  }
  if (stmt.decidability === 'class-c') {
    return failPatch(source, `Оператор '${statementId}' содержит запрещённый токен Class-C.`);
  }
  if (stmt.kind !== 'path') {
    return failPatch(source, `Оператор '${statementId}' не является path-оператором.`);
  }

  const stmtSrc = source.slice(stmt.span.start, stmt.span.end);
  const graph = parsePathActionGraph(stmtSrc, stmt.span.start);
  if (!graph) {
    return failPatch(source, `Не удалось разобрать PathActionGraph для '${statementId}'.`);
  }
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= graph.segments.length) {
    return failPatch(source, `Индекс сегмента ${segmentIndex} вне диапазона [0..${graph.segments.length - 1}].`);
  }

  const seg = graph.segments[segmentIndex];
  if (!seg.coordSpan) {
    return failPatch(source, `Сегмент #${segmentIndex} (${seg.kind}) не имеет редактируемого coordSpan.`);
  }

  let startOffset = seg.coordSpan.start;
  let endOffset = seg.coordSpan.end;
  const previous = source.slice(startOffset, endOffset);
  if (relativePrefix(previous) !== relativePrefix(trimmed)) {
    return failPatch(source, 'Патч координаты должен сохранить режим +, ++ или абсолютной координаты.');
  }
  if (Array.from(previous.matchAll(/%/g)).some(({ index }) => !isEscapedAt(previous, index))) {
    return failPatch(source, 'Координата содержит комментарий автора. Измените её в исходнике.');
  }

  let replacement = trimmed;
  if (isCalcCoord(previous) || isCalcCoord(trimmed)) {
    const oldCalc = parseLiteralCalcInterpolation(previous);
    const newCalc = parseLiteralCalcInterpolation(trimmed);
    if (!oldCalc || !newCalc || oldCalc.prefix !== newCalc.prefix || oldCalc.suffix !== newCalc.suffix) {
      return failPatch(source, 'В calc можно изменить только подтверждённый числовой коэффициент между теми же точками.');
    }
    startOffset += oldCalc.prefix.length;
    endOffset = startOffset + oldCalc.factor.length;
    replacement = newCalc.factor;
  }

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset,
        endOffset,
        replacement,
        expectedText: source.slice(startOffset, endOffset),
        lineEndingPolicy: 'exact',
        descriptionRu: `Правка координаты сегмента #${segmentIndex} (${seg.kind}) в ${statementId}`,
      },
    ],
    expectedDigest
  );
}

/**
 * Inserts `segmentTex` immediately before the trailing `;` of path statement `statementId`.
 * Rejects Class-C tokens, newlines, unescaped `%`, unbalanced delimiters, and trailing `;`.
 */
export function planAppendPathSegment(
  source: string,
  statementId: string,
  segmentTex: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const err = validateCleanTexFragment(segmentTex, 'Добавляемый сегмент пути');
  if (err) return failPatch(source, err);

  const trimmed = segmentTex.trim();
  if (trimmed.endsWith(';')) {
    return failPatch(source, 'Добавляемый сегмент не должен содержать завершающую точку с запятой `;`.');
  }

  const cst = parseTikzCst(source);
  const stmt = findStatementById(cst, statementId);
  if (!stmt) {
    return failPatch(source, `Оператор '${statementId}' не найден в CST.`);
  }
  if (stmt.decidability === 'class-c') {
    return failPatch(source, `Оператор '${statementId}' содержит запрещённый токен Class-C.`);
  }
  if (stmt.kind !== 'path') {
    return failPatch(source, `Оператор '${statementId}' не является path-оператором.`);
  }

  let semiOffset = stmt.span.end - 1;
  while (semiOffset >= stmt.span.start && isWhitespaceCode(source.charCodeAt(semiOffset))) {
    semiOffset--;
  }
  if (semiOffset < stmt.span.start || source.charCodeAt(semiOffset) !== CC_SEMI) {
    return failPatch(source, `Оператор '${statementId}' не оканчивается на ';'.`);
  }

  const needsLeadingSpace =
    semiOffset > stmt.span.start && !isHorizontalWhitespaceCode(source.charCodeAt(semiOffset - 1));
  const replacement = needsLeadingSpace ? ` ${trimmed}` : trimmed;

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: semiOffset,
        endOffset: semiOffset,
        replacement,
        expectedText: '',
        lineEndingPolicy: 'exact',
        descriptionRu: `Добавление сегмента пути в ${statementId}`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// SVG path `d` renderer
// ---------------------------------------------------------------------------

function evalDimCm(raw: string | undefined, env: CoordEvalContext['env']): number | null {
  if (!raw) return null;
  const res = evalPgfMath(raw, env);
  return res.ok && Number.isFinite(res.value) ? res.value : null;
}

function evalDeg(raw: string | undefined, env: CoordEvalContext['env']): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/deg$/i, '').trim();
  const res = evalPgfMath(cleaned, env);
  return res.ok && Number.isFinite(res.value) ? res.value : null;
}

function buildEllipseArcSvg(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotateDeg: number,
  cmToSvg: (x: number, y: number) => { x: number; y: number }
): string {
  const rad = rotateDeg * DEG_TO_RAD;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  const p0 = cmToSvg(0, 0);
  const px = cmToSvg(1, 0);
  const py = cmToSvg(0, 1);
  const svgRx = Math.hypot(rx * (px.x - p0.x), rx * (px.y - p0.y));
  const svgRy = Math.hypot(ry * (py.x - p0.x), ry * (py.y - p0.y));
  const cross = (px.x - p0.x) * (py.y - p0.y) - (px.y - p0.y) * (py.x - p0.x);
  const svgRot = cross < 0 ? -rotateDeg : rotateDeg;

  const pRight = cmToSvg(cx + rx * cosR, cy + rx * sinR);
  const pLeft = cmToSvg(cx - rx * cosR, cy - rx * sinR);

  return [
    `M ${formatSvgNum(pRight.x)} ${formatSvgNum(pRight.y)}`,
    `A ${formatSvgNum(svgRx)} ${formatSvgNum(svgRy)} ${formatSvgNum(svgRot)} 1 0 ${formatSvgNum(pLeft.x)} ${formatSvgNum(pLeft.y)}`,
    `A ${formatSvgNum(svgRx)} ${formatSvgNum(svgRy)} ${formatSvgNum(svgRot)} 1 0 ${formatSvgNum(pRight.x)} ${formatSvgNum(pRight.y)}`,
    'Z',
  ].join(' ');
}

/**
 * Converts a parsed `PathActionGraph` into an SVG `d` path string by resolving TikZ coordinates
 * with `resolveTikzCoord` and mapping `cm` coordinates via `cmToSvg`.
 */
export function buildPathSvgD(
  graph: PathActionGraph,
  ctx: CoordEvalContext,
  cmToSvg: (x: number, y: number) => { x: number; y: number },
  options?: { pgfRectangleWinding?: boolean },
): string {
  const cmds: string[] = [];
  let curX = ctx.currentPoint?.x ?? 0;
  let curY = ctx.currentPoint?.y ?? 0;
  // The actual SVG endpoint and the origin of the next relative coordinate
  // diverge after a single +: TikZ draws to that point without advancing the origin.
  let relativeOrigin = { x: curX, y: curY };
  let startX = curX;
  let startY = curY;
  let curDirDeg = ctx.currentDirectionDeg ?? 0;

  const p0 = cmToSvg(0, 0);
  const px = cmToSvg(1, 0);
  const py = cmToSvg(0, 1);
  const scaleX = Math.hypot(px.x - p0.x, px.y - p0.y);
  const scaleY = Math.hypot(py.x - p0.x, py.y - p0.y);
  const cross = (px.x - p0.x) * (py.y - p0.y) - (px.y - p0.y) * (py.x - p0.x);

  const resolvePt = (raw: string | undefined, from = relativeOrigin): { x: number; y: number } | null => {
    if (!raw) return null;
    const res = resolveTikzCoord(raw, {
      ...ctx,
      currentPoint: from,
      currentDirectionDeg: curDirDeg,
    });
    if (!res.ok) return null;
    return { x: res.x, y: res.y };
  };

  const advance = (point: { x: number; y: number }, coordinate?: string): void => {
    curX = point.x;
    curY = point.y;
    if (relativePrefix(coordinate?.trimStart() ?? '') !== '+') {
      relativeOrigin = point;
    }
  };

  for (let i = 0; i < graph.segments.length; i++) {
    const seg = graph.segments[i];

    switch (seg.kind) {
      case 'moveTo': {
        const pt = resolvePt(seg.coordRaw);
        if (!pt) break;
        const s = cmToSvg(pt.x, pt.y);
        cmds.push(`M ${formatSvgNum(s.x)} ${formatSvgNum(s.y)}`);
        advance(pt, seg.coordRaw);
        startX = pt.x;
        startY = pt.y;
        break;
      }

      case 'lineTo': {
        const pt = resolvePt(seg.coordRaw);
        if (!pt) break;
        const s = cmToSvg(pt.x, pt.y);
        cmds.push(`L ${formatSvgNum(s.x)} ${formatSvgNum(s.y)}`);
        if (Math.hypot(pt.x - curX, pt.y - curY) > 1e-12) {
          curDirDeg = Math.atan2(pt.y - curY, pt.x - curX) * RAD_TO_DEG;
        }
        advance(pt, seg.coordRaw);
        break;
      }

      case 'hvTo': {
        const pt = resolvePt(seg.coordRaw);
        if (!pt) break;
        const corner = cmToSvg(pt.x, curY);
        const end = cmToSvg(pt.x, pt.y);
        cmds.push(`L ${formatSvgNum(corner.x)} ${formatSvgNum(corner.y)}`);
        cmds.push(`L ${formatSvgNum(end.x)} ${formatSvgNum(end.y)}`);
        if (Math.abs(pt.y - curY) > 1e-12) {
          curDirDeg = pt.y > curY ? 90 : -90;
        } else if (Math.abs(pt.x - curX) > 1e-12) {
          curDirDeg = pt.x > curX ? 0 : 180;
        }
        advance(pt, seg.coordRaw);
        break;
      }

      case 'vhTo': {
        const pt = resolvePt(seg.coordRaw);
        if (!pt) break;
        const corner = cmToSvg(curX, pt.y);
        const end = cmToSvg(pt.x, pt.y);
        cmds.push(`L ${formatSvgNum(corner.x)} ${formatSvgNum(corner.y)}`);
        cmds.push(`L ${formatSvgNum(end.x)} ${formatSvgNum(end.y)}`);
        if (Math.abs(pt.x - curX) > 1e-12) {
          curDirDeg = pt.x > curX ? 0 : 180;
        } else if (Math.abs(pt.y - curY) > 1e-12) {
          curDirDeg = pt.y > curY ? 90 : -90;
        }
        advance(pt, seg.coordRaw);
        break;
      }

      case 'bezierControls': {
        const curveStart = { x: curX, y: curY };
        const c1 = resolvePt(seg.control1Raw, curveStart);
        const pt = resolvePt(seg.coordRaw);
        if (!c1 || !pt) break;
        // A relative second control is measured from the endpoint. TikZ repeats
        // the first control when the second one is omitted.
        const c2 = seg.control2Raw ? resolvePt(seg.control2Raw, pt) : c1;
        if (!c2) break;
        const sc1 = cmToSvg(c1.x, c1.y);
        const sc2 = cmToSvg(c2.x, c2.y);
        const sp = cmToSvg(pt.x, pt.y);
        cmds.push(
          `C ${formatSvgNum(sc1.x)} ${formatSvgNum(sc1.y)} ${formatSvgNum(sc2.x)} ${formatSvgNum(sc2.y)} ${formatSvgNum(sp.x)} ${formatSvgNum(sp.y)}`
        );
        if (Math.hypot(pt.x - c2.x, pt.y - c2.y) > 1e-12) {
          curDirDeg = Math.atan2(pt.y - c2.y, pt.x - c2.x) * RAD_TO_DEG;
        }
        advance(pt, seg.coordRaw);
        break;
      }

      case 'toCurve': {
        const pt = resolvePt(seg.coordRaw);
        if (!pt) break;
        const kv = parseTopLevelKeyValues(seg.optionsRaw);
        const dx = pt.x - curX;
        const dy = pt.y - curY;
        const dist = Math.hypot(dx, dy);
        const chordDeg = Math.atan2(dy, dx) * RAD_TO_DEG;

        const hasBendLeft = kv.has('bend left');
        const hasBendRight = kv.has('bend right');
        const hasOut = kv.has('out');
        const hasIn = kv.has('in');

        if (!hasBendLeft && !hasBendRight && !hasOut && !hasIn) {
          const sp = cmToSvg(pt.x, pt.y);
          cmds.push(`L ${formatSvgNum(sp.x)} ${formatSvgNum(sp.y)}`);
          if (dist > 1e-12) curDirDeg = chordDeg;
          advance(pt, seg.coordRaw);
          break;
        }

        let outDeg = chordDeg;
        let inDeg = chordDeg + 180;

        if (hasBendLeft) {
          const raw = kv.get('bend left');
          const bend = raw ? (evalDeg(raw, ctx.env) ?? 30) : 30;
          outDeg = chordDeg + bend;
          inDeg = chordDeg + 180 - bend;
        } else if (hasBendRight) {
          const raw = kv.get('bend right');
          const bend = raw ? (evalDeg(raw, ctx.env) ?? 30) : 30;
          outDeg = chordDeg - bend;
          inDeg = chordDeg + 180 + bend;
        }

        if (hasOut) {
          const v = evalDeg(kv.get('out'), ctx.env);
          if (v !== null) outDeg = v;
        }
        if (hasIn) {
          const v = evalDeg(kv.get('in'), ctx.env);
          if (v !== null) inDeg = v;
        }

        const looseness = evalDimCm(kv.get('looseness'), ctx.env) ?? 1;
        const outLooseness = evalDimCm(kv.get('out looseness'), ctx.env) ?? looseness;
        const inLooseness = evalDimCm(kv.get('in looseness'), ctx.env) ?? looseness;

        const d1 = dist * TIKZ_TO_LOOSENESS_FACTOR * outLooseness;
        const d2 = dist * TIKZ_TO_LOOSENESS_FACTOR * inLooseness;

        const c1 = cmToSvg(
          curX + d1 * Math.cos(outDeg * DEG_TO_RAD),
          curY + d1 * Math.sin(outDeg * DEG_TO_RAD)
        );
        const c2 = cmToSvg(
          pt.x + d2 * Math.cos(inDeg * DEG_TO_RAD),
          pt.y + d2 * Math.sin(inDeg * DEG_TO_RAD)
        );
        const sp = cmToSvg(pt.x, pt.y);

        cmds.push(
          `C ${formatSvgNum(c1.x)} ${formatSvgNum(c1.y)} ${formatSvgNum(c2.x)} ${formatSvgNum(c2.y)} ${formatSvgNum(sp.x)} ${formatSvgNum(sp.y)}`
        );
        curDirDeg = inDeg + 180;
        advance(pt, seg.coordRaw);
        break;
      }

      case 'rectangle': {
        const pt = resolvePt(seg.coordRaw);
        if (!pt) break;
        const xFirst = cmToSvg(pt.x, curY);
        const c2 = cmToSvg(pt.x, pt.y);
        const yFirst = cmToSvg(curX, pt.y);
        // PGF steps along y first. Compound nonzero clips depend on this winding.
        const [c1, c3] = options?.pgfRectangleWinding ? [yFirst, xFirst] : [xFirst, yFirst];
        cmds.push(`L ${formatSvgNum(c1.x)} ${formatSvgNum(c1.y)}`);
        cmds.push(`L ${formatSvgNum(c2.x)} ${formatSvgNum(c2.y)}`);
        cmds.push(`L ${formatSvgNum(c3.x)} ${formatSvgNum(c3.y)}`);
        cmds.push('Z');
        advance(pt, seg.coordRaw);
        break;
      }

      case 'circle': {
        const kv = parseTopLevelKeyValues(seg.optionsRaw);
        const r = evalDimCm(seg.radiusRaw, ctx.env);
        const rx = evalDimCm(seg.xRadiusRaw, ctx.env) ?? r;
        const ry = evalDimCm(seg.yRadiusRaw, ctx.env) ?? r;
        if (rx === null || ry === null || rx <= 0 || ry <= 0) break;
        const rot = evalDeg(kv.get('rotate'), ctx.env) ?? 0;
        cmds.push(buildEllipseArcSvg(curX, curY, rx, ry, rot, cmToSvg));
        break;
      }

      case 'ellipse': {
        const kv = parseTopLevelKeyValues(seg.optionsRaw);
        const rx = evalDimCm(seg.xRadiusRaw, ctx.env);
        const ry = evalDimCm(seg.yRadiusRaw, ctx.env);
        if (rx === null || ry === null || rx <= 0 || ry <= 0) break;
        const rot = evalDeg(kv.get('rotate'), ctx.env) ?? 0;
        cmds.push(buildEllipseArcSvg(curX, curY, rx, ry, rot, cmToSvg));
        break;
      }

      case 'arc': {
        let startDeg = evalDeg(seg.startAngleRaw, ctx.env);
        let endDeg = evalDeg(seg.endAngleRaw, ctx.env);
        const deltaDeg = evalDeg(seg.deltaAngleRaw, ctx.env);
        const r = evalDimCm(seg.radiusRaw, ctx.env);
        const rx = evalDimCm(seg.xRadiusRaw, ctx.env) ?? r;
        const ry = evalDimCm(seg.yRadiusRaw, ctx.env) ?? r;

        if (deltaDeg !== null) {
          if (!seg.startAngleRaw && endDeg !== null) startDeg = endDeg - deltaDeg;
          if (!seg.endAngleRaw && startDeg !== null) endDeg = startDeg + deltaDeg;
        }
        if (startDeg === null || endDeg === null || rx === null || ry === null || rx <= 0 || ry <= 0) break;
        const sweepDelta = endDeg - startDeg;
        if (Math.abs(sweepDelta) < 1e-9) break;

        const startRad = startDeg * DEG_TO_RAD;
        const cx = curX - rx * Math.cos(startRad);
        const cy = curY - ry * Math.sin(startRad);
        const svgRx = rx * scaleX;
        const svgRy = ry * scaleY;
        const mathCCW = sweepDelta >= 0;
        const sweepFlag = (cross < 0) === mathCCW ? 0 : 1;

        if (Math.abs(sweepDelta) >= 360 - 1e-6) {
          const midRad = (startDeg + 180) * DEG_TO_RAD;
          const mid = cmToSvg(cx + rx * Math.cos(midRad), cy + ry * Math.sin(midRad));
          const end = cmToSvg(curX, curY);
          cmds.push(
            `A ${formatSvgNum(svgRx)} ${formatSvgNum(svgRy)} 0 1 ${sweepFlag} ${formatSvgNum(mid.x)} ${formatSvgNum(mid.y)}`
          );
          cmds.push(
            `A ${formatSvgNum(svgRx)} ${formatSvgNum(svgRy)} 0 1 ${sweepFlag} ${formatSvgNum(end.x)} ${formatSvgNum(end.y)}`
          );
        } else {
          const endRad = endDeg * DEG_TO_RAD;
          const ex = cx + rx * Math.cos(endRad);
          const ey = cy + ry * Math.sin(endRad);
          const end = cmToSvg(ex, ey);
          const largeArc = Math.abs(sweepDelta) > 180 ? 1 : 0;
          cmds.push(
            `A ${formatSvgNum(svgRx)} ${formatSvgNum(svgRy)} 0 ${largeArc} ${sweepFlag} ${formatSvgNum(end.x)} ${formatSvgNum(end.y)}`
          );
          advance({ x: ex, y: ey });
        }
        curDirDeg = endDeg + (mathCCW ? 90 : -90);
        break;
      }

      case 'cycle': {
        cmds.push('Z');
        advance({ x: startX, y: startY });
        break;
      }

      default:
        // `grid`, `parabola`, `sinCos`, `svgPath`, `plot`, `edge` remain source-authoritative.
        break;
    }
  }

  return cmds.join(' ');
}

// ---------------------------------------------------------------------------
// Visual grammar helpers
// ---------------------------------------------------------------------------

/** Formats an `arrows.meta` tip specification such as `Stealth[length=6pt, width=4pt, open]`. */
export function formatArrowMetaSpec(spec: ArrowMetaSpec): string {
  if (!ARROW_META_TIPS.has(spec.tip)) {
    throw new Error(`Неподдерживаемый наконечник arrows.meta: '${String(spec.tip)}'.`);
  }
  const opts: string[] = [];
  if (spec.length !== undefined) {
    opts.push(`length=${assertCleanTexFragment(spec.length, 'arrows.meta length')}`);
  }
  if (spec.width !== undefined) {
    opts.push(`width=${assertCleanTexFragment(spec.width, 'arrows.meta width')}`);
  }
  if (spec.angle !== undefined) {
    opts.push(`angle=${assertCleanTexFragment(spec.angle, 'arrows.meta angle')}`);
  }
  if (spec.open) {
    opts.push('open');
  }
  if (spec.round) {
    opts.push('round');
  }
  if (spec.sep !== undefined) {
    opts.push(`sep=${assertCleanTexFragment(spec.sep, 'arrows.meta sep')}`);
  }
  return opts.length > 0 ? `${spec.tip}[${opts.join(', ')}]` : spec.tip;
}

/** Parses an `arrows.meta` tip specification such as `Stealth[length=6pt, open, sep=2pt]`. */
export function parseArrowMetaSpec(raw: string): ArrowMetaSpec {
  const trimmed = assertCleanTexFragment(raw, 'arrows.meta');
  const bracketIdx = trimmed.indexOf('[');
  if (bracketIdx === -1) {
    if (!ARROW_META_TIPS.has(trimmed)) {
      throw new Error(`Неподдерживаемый наконечник arrows.meta: '${trimmed}'.`);
    }
    return { tip: trimmed as ArrowMetaTipName };
  }

  const tipRaw = trimmed.slice(0, bracketIdx).trim();
  if (!ARROW_META_TIPS.has(tipRaw)) {
    throw new Error(`Неподдерживаемый наконечник arrows.meta: '${tipRaw}'.`);
  }
  const closeIdx = findMatchingBracket(trimmed, bracketIdx, trimmed.length);
  if (closeIdx !== trimmed.length) {
    throw new Error(`Некорректные опции arrows.meta: '${trimmed}'.`);
  }

  const spec: ArrowMetaSpec = { tip: tipRaw as ArrowMetaTipName };
  const entries = parsePgfKeysAst(trimmed.slice(bracketIdx + 1, closeIdx - 1));
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const key = e.keyName.trim().toLowerCase();
    const val = e.valueRaw !== undefined ? stripOuterBraces(e.valueRaw).trim() : undefined;
    if (key === 'length' && val !== undefined) spec.length = val;
    else if (key === 'width' && val !== undefined) spec.width = val;
    else if (key === 'angle' && val !== undefined) spec.angle = val;
    else if (key === 'sep' && val !== undefined) spec.sep = val;
    else if (key === 'open') spec.open = val === undefined || val.toLowerCase() !== 'false';
    else if (key === 'round') spec.round = val === undefined || val.toLowerCase() !== 'false';
  }
  return spec;
}

/** Formats a `patterns.meta` specification such as `Lines[angle=45, distance=4pt, line width=0.5pt]`. */
export function formatPatternMetaSpec(spec: PatternMetaSpec): string {
  if (!PATTERN_META_NAMES.has(spec.pattern)) {
    throw new Error(`Неподдерживаемый узор patterns.meta: '${String(spec.pattern)}'.`);
  }
  const opts: string[] = [];
  if (spec.angle !== undefined) {
    opts.push(`angle=${assertCleanTexFragment(spec.angle, 'patterns.meta angle')}`);
  }
  if (spec.distance !== undefined) {
    opts.push(`distance=${assertCleanTexFragment(spec.distance, 'patterns.meta distance')}`);
  }
  if (spec.lineWidth !== undefined) {
    opts.push(`line width=${assertCleanTexFragment(spec.lineWidth, 'patterns.meta line width')}`);
  }
  if (spec.radius !== undefined) {
    opts.push(`radius=${assertCleanTexFragment(spec.radius, 'patterns.meta radius')}`);
  }
  if (spec.xshift !== undefined) {
    opts.push(`xshift=${assertCleanTexFragment(spec.xshift, 'patterns.meta xshift')}`);
  }
  if (spec.yshift !== undefined) {
    opts.push(`yshift=${assertCleanTexFragment(spec.yshift, 'patterns.meta yshift')}`);
  }
  return opts.length > 0 ? `${spec.pattern}[${opts.join(', ')}]` : spec.pattern;
}

/**
 * Formats a TikZ `decorations.*` option string together with its required `\usetikzlibrary`.
 */
export function formatDecorationOption(spec: DecorationSpec): FormattedDecorationOption {
  const requiredLibrary = DECORATION_LIBRARIES[spec.name];
  if (!requiredLibrary) {
    throw new Error(`Неподдерживаемая декорация TikZ: '${String(spec.name)}'.`);
  }
  const parts: string[] = [spec.name];
  if (spec.amplitude !== undefined) {
    parts.push(`amplitude=${assertCleanTexFragment(spec.amplitude, 'decoration amplitude')}`);
  }
  if (spec.segmentLength !== undefined) {
    parts.push(
      `segment length=${assertCleanTexFragment(spec.segmentLength, 'decoration segment length')}`
    );
  }
  if (spec.aspect !== undefined) {
    parts.push(`aspect=${assertCleanTexFragment(spec.aspect, 'decoration aspect')}`);
  }
  if (spec.raise !== undefined) {
    parts.push(`raise=${assertCleanTexFragment(spec.raise, 'decoration raise')}`);
  }
  if (spec.mirror) {
    parts.push('mirror');
  }
  if (spec.preLength !== undefined) {
    parts.push(`pre length=${assertCleanTexFragment(spec.preLength, 'decoration pre length')}`);
  }
  if (spec.postLength !== undefined) {
    parts.push(`post length=${assertCleanTexFragment(spec.postLength, 'decoration post length')}`);
  }
  if (spec.mark !== undefined) {
    parts.push(`mark=${assertCleanTexFragment(spec.mark, 'decoration mark')}`);
  }
  if (spec.text !== undefined) {
    parts.push(`text={${assertCleanTexFragment(spec.text, 'decoration text')}}`);
  }
  return {
    option: `decorate, decoration={${parts.join(', ')}}`,
    requiredLibrary,
  };
}

/** Formats a clean `\spy[...] on (P) in node at (Q);` statement. */
export function formatSpyStatement(spec: SpySpec): string {
  const target = assertCleanTexFragment(spec.target, 'spy target');
  const inNodeAt = assertCleanTexFragment(spec.inNodeAt, 'spy in node at');
  if (!isCoordToken(target)) {
    throw new Error(`Некорректная координата spy target: '${target}'.`);
  }
  if (!isCoordToken(inNodeAt)) {
    throw new Error(`Некорректная координата spy in node at: '${inNodeAt}'.`);
  }

  const opts: string[] = [];
  if (spec.shape === 'circle' || spec.shape === 'rectangle') {
    opts.push(spec.shape);
  }
  if (spec.magnification !== undefined) {
    const m = assertFinite(spec.magnification, 'spy magnification');
    if (m <= 0) throw new Error('spy magnification должен быть > 0.');
    opts.push(`magnification=${formatCadNum(m)}`);
  }
  if (spec.size !== undefined) {
    opts.push(`size=${assertCleanTexFragment(spec.size, 'spy size')}`);
  }
  if (spec.width !== undefined) {
    opts.push(`width=${assertCleanTexFragment(spec.width, 'spy width')}`);
  }
  if (spec.height !== undefined) {
    opts.push(`height=${assertCleanTexFragment(spec.height, 'spy height')}`);
  }
  if (spec.color !== undefined) {
    opts.push(`color=${assertCleanTexFragment(spec.color, 'spy color')}`);
  }
  if (spec.connectSpies) {
    opts.push('connect spies');
  }
  if (spec.options) {
    for (let i = 0; i < spec.options.length; i++) {
      opts.push(assertCleanTexFragment(spec.options[i], 'spy option'));
    }
  }

  const optStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
  return `\\spy${optStr} on ${target} in node at ${inNodeAt};`;
}

// ---------------------------------------------------------------------------
// Clean parametric CAD generators (ZERO `% tikzarium:n1:`)
// ---------------------------------------------------------------------------

function buildActionPrefix(opts?: CleanCadStyleOptions): {
  cmd: string;
  extraOpts: string[];
  precision: number;
} {
  const command = opts?.command ?? 'draw';
  if (command !== 'draw' && command !== 'fill' && command !== 'filldraw' && command !== 'path') {
    throw new Error(`Неподдерживаемая команда CAD-генератора: '${String(command)}'.`);
  }
  const extraOpts: string[] = [];
  if (opts?.drawOptions !== undefined && opts.drawOptions.trim().length > 0) {
    extraOpts.push(assertCleanTexFragment(opts.drawOptions, 'drawOptions'));
  }
  const precision = opts?.precision ?? 4;
  if (!Number.isInteger(precision) || precision < 0 || precision > 10) {
    throw new Error('precision должен быть целым числом в [0..10].');
  }
  return { cmd: `\\${command}`, extraOpts, precision };
}

function norm360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

/**
 * Generates a pure clean TikZ arc passing exactly through `p1`, `p2`, `p3` using their circumcircle.
 * Emits zero `% tikzarium:n1:` metadata.
 */
export function buildCleanThreePointArcTex(
  p1: CadPoint2D,
  p2: CadPoint2D,
  p3: CadPoint2D,
  opts?: CleanCadStyleOptions
): string {
  const x1 = assertFinite(p1.x, 'p1.x');
  const y1 = assertFinite(p1.y, 'p1.y');
  const x2 = assertFinite(p2.x, 'p2.x');
  const y2 = assertFinite(p2.y, 'p2.y');
  const x3 = assertFinite(p3.x, 'p3.x');
  const y3 = assertFinite(p3.y, 'p3.y');

  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (Math.abs(d) < 1e-12) {
    throw new Error('Точки коллинеарны — невозможно построить дугу через три точки.');
  }

  const sq1 = x1 * x1 + y1 * y1;
  const sq2 = x2 * x2 + y2 * y2;
  const sq3 = x3 * x3 + y3 * y3;
  const cx = (sq1 * (y2 - y3) + sq2 * (y3 - y1) + sq3 * (y1 - y2)) / d;
  const cy = (sq1 * (x3 - x2) + sq2 * (x1 - x3) + sq3 * (x2 - x1)) / d;
  const r = Math.hypot(x1 - cx, y1 - cy);

  const a1 = norm360(Math.atan2(y1 - cy, x1 - cx) * RAD_TO_DEG);
  const a2 = norm360(Math.atan2(y2 - cy, x2 - cx) * RAD_TO_DEG);
  const a3 = norm360(Math.atan2(y3 - cy, x3 - cx) * RAD_TO_DEG);

  const ccw12 = norm360(a2 - a1);
  const ccw13 = norm360(a3 - a1);
  const endAngle = ccw12 <= ccw13 ? a1 + ccw13 : a1 - norm360(a1 - a3);

  const { cmd, extraOpts, precision } = buildActionPrefix(opts);
  const optStr = extraOpts.length > 0 ? `[${extraOpts.join(', ')}]` : '';
  return `${cmd}${optStr} (${formatCadNum(x1, precision)},${formatCadNum(y1, precision)}) arc[start angle=${formatCadNum(a1, precision)}, end angle=${formatCadNum(endAngle, precision)}, radius=${formatCadNum(r, precision)}];`;
}

/**
 * Generates a pure clean rotated ellipse statement. Emits zero `% tikzarium:n1:` metadata.
 */
export function buildCleanRotatedEllipseTex(
  center: CadPoint2D,
  rx: number,
  ry: number,
  rotateDeg: number,
  opts?: CleanCadStyleOptions
): string {
  const cx = assertFinite(center.x, 'center.x');
  const cy = assertFinite(center.y, 'center.y');
  const validRx = assertFinite(rx, 'rx');
  const validRy = assertFinite(ry, 'ry');
  const rot = assertFinite(rotateDeg, 'rotateDeg');
  if (validRx <= 0 || validRy <= 0) {
    throw new Error('Полуоси эллипса rx и ry должны быть > 0.');
  }

  const { cmd, extraOpts, precision } = buildActionPrefix(opts);
  const cxStr = formatCadNum(cx, precision);
  const cyStr = formatCadNum(cy, precision);
  const allOpts = [...extraOpts];
  if (Math.abs(rot) >= 1e-12) {
    allOpts.unshift(`rotate around={${formatCadNum(rot, precision)}:(${cxStr},${cyStr})}`);
  }
  const optStr = allOpts.length > 0 ? `[${allOpts.join(', ')}]` : '';
  return `${cmd}${optStr} (${cxStr},${cyStr}) ellipse[x radius=${formatCadNum(validRx, precision)}, y radius=${formatCadNum(validRy, precision)}];`;
}

/**
 * Generates a pure clean smooth spline (`plot[smooth] coordinates {...}`).
 * Emits zero `% tikzarium:n1:` metadata.
 */
export function buildCleanSmoothSplineTex(
  points: readonly CadPoint2D[],
  opts?: CleanSmoothSplineOptions
): string {
  if (points.length < 2) {
    throw new Error('Для гладкого сплайна требуется не менее 2 точек.');
  }
  const { cmd, extraOpts, precision } = buildActionPrefix(opts);
  const plotOpts: string[] = [opts?.closed ? 'smooth cycle' : 'smooth'];
  if (opts?.tension !== undefined) {
    const t = assertFinite(opts.tension, 'tension');
    if (t <= 0) throw new Error('tension должен быть > 0.');
    plotOpts.push(`tension=${formatCadNum(t, precision)}`);
  }

  const coords: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const x = assertFinite(points[i].x, `points[${i}].x`);
    const y = assertFinite(points[i].y, `points[${i}].y`);
    coords.push(`(${formatCadNum(x, precision)},${formatCadNum(y, precision)})`);
  }

  const optStr = extraOpts.length > 0 ? `[${extraOpts.join(', ')}]` : '';
  return `${cmd}${optStr} plot[${plotOpts.join(', ')}] coordinates {${coords.join(' ')}};`;
}

/**
 * Generates a pure clean analytical curve plot (`plot[domain=..., samples=..., smooth] (\x,{expr})`).
 * Emits zero `% tikzarium:n1:` metadata.
 */
export function buildCleanAnalyticalPlotTex(
  domainMin: number,
  domainMax: number,
  samples: number,
  expr: string,
  opts?: CleanAnalyticalPlotOptions
): string {
  const dMin = assertFinite(domainMin, 'domainMin');
  const dMax = assertFinite(domainMax, 'domainMax');
  if (dMin >= dMax) {
    throw new Error('domainMin должен быть строго меньше domainMax.');
  }
  if (!Number.isInteger(samples) || samples < 2 || samples > 2000) {
    throw new Error('samples должен быть целым числом в [2..2000].');
  }
  const cleanExpr = assertCleanTexFragment(expr, 'Выражение графика');

  const { cmd, extraOpts, precision } = buildActionPrefix(opts);
  const variableRaw = opts?.variable ?? '\\x';
  const variable = assertCleanTexFragment(variableRaw, 'variable');
  if (!/^\\[A-Za-z]+$/.test(variable)) {
    throw new Error(`Некорректная переменная графика: '${variable}'.`);
  }

  const plotOpts: string[] = [
    `domain=${formatCadNum(dMin, precision)}:${formatCadNum(dMax, precision)}`,
    `samples=${samples}`,
  ];
  if (opts?.smooth !== false) {
    plotOpts.push('smooth');
  }
  if (variable !== '\\x') {
    plotOpts.push(`variable=${variable}`);
  }

  const optStr = extraOpts.length > 0 ? `[${extraOpts.join(', ')}]` : '';
  return `${cmd}${optStr} plot[${plotOpts.join(', ')}] (${variable},{${cleanExpr}});`;
}
