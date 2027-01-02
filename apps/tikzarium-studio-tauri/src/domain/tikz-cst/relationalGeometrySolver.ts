/**
 * Wave TS-5: Clean-TikZ relational geometry, node/multipart/label/pin/positioning/fit
 * inspector, De Casteljau live curve intersections, and surgical clean-`.tex` planners.
 *
 * Hard constraints:
 * - Zero new dependencies, zero `eval` / `new Function`.
 * - Pure clean `.tex` emissions with ZERO `% tikzarium:n1:` comments.
 * - Masks `%` comments, `\verb`, and verbatim environments (`trySkipVerbatimEnv` -> `{ envName, end } | null`).
 * - Validates every generated/patched fragment against Class-C tokens, newlines, unescaped `%`,
 *   and unbalanced delimiters.
 * - Preserves exact UTF-16 spans, comments, and CRLF/LF on surgical patches with SHA-256 Undo.
 */

import {
  computeLineStarts,
  detectClassCToken,
  findMatchingBrace,
  findMatchingBracket,
  findMatchingParen,
  isAsciiLetter,
  isEscapedAt,
  isHorizontalWhitespaceCode,
  isWhitespaceCode,
  offsetToLine,
  readControlWord,
  skipLineComment,
  skipWsAndComments,
  startsWithAt,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './lexer';
import { LEGACY_N1_MARKER } from './model';
import { applyMultiSpanCheckedPatch } from './multiSpanPatch';
import type { MultiSpanPatchResult } from './multiSpanPatch';
import { findStatementById, parseTikzCst } from './parser';
import { parsePgfKeysAst, stripOuterBraces } from './pgfkeysCascade';
import type { PgfKeyEntry } from './pgfkeysCascade';
import { evalPgfMath } from './pgfMathEvaluator';

const CC_LF = 10;
const CC_DQUOTE = 34;
const CC_PERCENT = 37;
const CC_LPAREN = 40;
const CC_RPAREN = 41;
const CC_COLON = 58;
const CC_LBRACKET = 91;
const CC_BACKSLASH = 92;
const CC_RBRACKET = 93;
const CC_LBRACE = 123;
const CC_RBRACE = 125;

const MAX_INTERSECTION_HITS = 64;
const MAX_DECASTELJAU_DEPTH_LINE = 44;
const MAX_DECASTELJAU_DEPTH_CUBIC = 34;
const MAX_SUBDIV_WORK = 25_000;
const EPS = 1e-12;
const KAPPA_EIGHTH_CIRCLE = (4 / 3) * Math.tan(Math.PI / 16);

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface Point2D {
  x: number;
  y: number;
}

export interface Size2D {
  width: number;
  height: number;
}

export interface Box2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface FitBoundsResult extends Box2D {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}

export type PositioningDirection =
  | 'above'
  | 'below'
  | 'left'
  | 'right'
  | 'above left'
  | 'above right'
  | 'below left'
  | 'below right';

export interface PositioningSpec {
  dir: PositioningDirection;
  rawValue?: string;
  distanceRaw?: string;
  distanceXRaw?: string;
  distanceCm: number;
  distanceXCm?: number;
  target: string;
  targetAnchor?: string;
  onGrid: boolean;
  nodeDistance?: string;
}

export interface NodeAttachmentSpec {
  kind: 'label' | 'pin';
  optionsRaw?: string;
  positionRaw?: string;
  text: string;
  rawValue: string;
}

export interface NodePartSpan {
  name: string;
  /** Whether declared explicitly with `\nodepart{...}` or implicit initial `one`. */
  explicit: boolean;
  optionsRaw?: string;
  /** Inclusive UTF-16 offset (with `baseOffset` applied) of the part's trimmed content. */
  contentStart: number;
  /** Exclusive UTF-16 offset (with `baseOffset` applied) of the part's trimmed content. */
  contentEnd: number;
  content: string;
}

export interface CleanNodeSpec {
  kind: 'node' | 'coordinate' | 'pic';
  name?: string;
  atRaw?: string;
  atSpan?: { start: number; end: number };
  optionsRaw?: string;
  optionsStart?: number;
  optionsEnd?: number;
  shape?: string;
  minimumWidth?: string;
  minimumHeight?: string;
  minimumSize?: string;
  innerSep?: string;
  outerSep?: string;
  textWidth?: string;
  align?: string;
  positioning?: PositioningSpec;
  fitTargets: string[];
  labels: NodeAttachmentSpec[];
  pins: NodeAttachmentSpec[];
  content?: string;
  contentStart?: number;
  contentEnd?: number;
  multipartParts: NodePartSpan[];
  picSpec?: string;
  startOffset: number;
  endOffset: number;
}

export interface InsertPositionedNodeSpec {
  name?: string;
  dir: PositioningDirection;
  distanceCm: number;
  distanceXCm?: number;
  target: string;
  onGrid?: boolean;
  content: string;
  shape?: string;
  extraOpts?: readonly string[];
}

export interface InsertFitNodeSpec {
  name?: string;
  targets: readonly string[];
  innerSep?: string;
  styleOpts?: readonly string[];
}

export interface LineCurve2D {
  kind: 'line';
  a: Point2D;
  b: Point2D;
}

export interface CircleCurve2D {
  kind: 'circle';
  center: Point2D;
  radius: number;
}

export interface EllipseCurve2D {
  kind: 'ellipse';
  center: Point2D;
  rx: number;
  ry: number;
  /** Optional rotation in radians (default 0). */
  rotationRad?: number;
}

export interface ArcCurve2D {
  kind: 'arc';
  center: Point2D;
  rx: number;
  ry: number;
  /** Start angle in radians. */
  startAngleRad: number;
  /** End angle in radians (may be `< startAngleRad` for clockwise arcs). */
  endAngleRad: number;
  /** Optional rotation in radians (default 0). */
  rotationRad?: number;
}

export interface CubicCurve2D {
  kind: 'cubic';
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
}

export type Curve2D =
  | LineCurve2D
  | CircleCurve2D
  | EllipseCurve2D
  | ArcCurve2D
  | CubicCurve2D;

export interface InsertAnglePicSpec {
  rayA: string;
  vertexO: string;
  rayB: string;
  labelTex?: string;
  radius?: string;
  eccentricity?: number | string;
  rightAngle?: boolean;
  extraOpts?: readonly string[];
}

export interface InsertPerpendicularFootSpec {
  pointCoord: string;
  segA: string;
  segB: string;
  footName: string;
}

export interface QuotesBabelWarning {
  missing: boolean;
  lineNumber: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const POSITIONING_DIRS: ReadonlySet<PositioningDirection> = new Set<PositioningDirection>([
  'above',
  'below',
  'left',
  'right',
  'above left',
  'above right',
  'below left',
  'below right',
]);

const KNOWN_NODE_SHAPES: ReadonlySet<string> = new Set([
  'rectangle',
  'circle',
  'coordinate',
  'ellipse',
  'diamond',
  'trapezium',
  'semicircle',
  'regular polygon',
  'star',
  'isosceles triangle',
  'kite',
  'dart',
  'circular sector',
  'cylinder',
  'cross out',
  'strike out',
  'rounded rectangle',
  'chamfered rectangle',
  'single arrow',
  'double arrow',
  'arrow box',
  'forbidden sign',
  'magnifying glass',
  'cloud',
  'starburst',
  'signal',
  'tape',
  'magnetic tape',
  'rectangle split',
  'circle split',
  'rectangle callout',
  'ellipse callout',
  'cloud callout',
]);

// ---------------------------------------------------------------------------
// Shared validation & clean-insertion helpers
// ---------------------------------------------------------------------------

function failPatch(
  source: string,
  errorRu: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const res = applyMultiSpanCheckedPatch(source, [], expectedDigest);
  return { ...res, ok: false, errorRu };
}

function hasBalancedDelimiters(text: string): boolean {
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
      if (p + 1 < len) {
        p += 2;
        continue;
      }
      p++;
      continue;
    }
    if (ch === CC_LBRACE || ch === CC_LBRACKET || ch === CC_LPAREN) {
      stack.push(ch);
    } else if (ch === CC_RBRACE) {
      if (stack.pop() !== CC_LBRACE) return false;
    } else if (ch === CC_RBRACKET) {
      if (stack.pop() !== CC_LBRACKET) return false;
    } else if (ch === CC_RPAREN) {
      if (stack.pop() !== CC_LPAREN) return false;
    }
    p++;
  }
  return stack.length === 0;
}

function hasUnescapedPercent(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === CC_PERCENT && !isEscapedAt(text, i)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a user-supplied TeX fragment is safe for clean-`.tex` emission:
 * no newlines, no unescaped `%`, no legacy `tikzarium:n1:` marker, no Class-C tokens,
 * and balanced `{}`, `[]`, `()`.
 */
function validateCleanTexFragment(value: string, label: string): string | null {
  if (typeof value !== 'string') {
    return `${label}: ожидалась строка.`;
  }
  if (value.includes('\n') || value.includes('\r')) {
    return `${label}: переводы строк запрещены в однострочном фрагменте.`;
  }
  if (value.includes(LEGACY_N1_MARKER) || value.includes('tikzarium:n1:')) {
    return `${label}: маркер legacy tikzarium:n1: запрещён в чистом .tex.`;
  }
  if (hasUnescapedPercent(value)) {
    return `${label}: обнаружен неэкранированный символ комментария '%'.`;
  }
  const classC = detectClassCToken(value, 0, value.length);
  if (classC !== null) {
    return `${label}: отклонён небезопасный токен Class-C '${classC}'.`;
  }
  if (!hasBalancedDelimiters(value)) {
    return `${label}: несбалансированные разделители {}, [] или ().`;
  }
  return null;
}

function validateNodeIdentifier(raw: string, label: string): string | null {
  const err = validateCleanTexFragment(raw, label);
  if (err) return err;
  const trimmed = raw.trim();
  if (!trimmed) return `${label}: пустое имя узла/координаты.`;
  if (
    trimmed.includes('(') ||
    trimmed.includes(')') ||
    trimmed.includes('{') ||
    trimmed.includes('}') ||
    trimmed.includes('[') ||
    trimmed.includes(']') ||
    trimmed.includes(',') ||
    trimmed.includes(';')
  ) {
    return `${label}: недопустимый разделитель в имени '${trimmed}'.`;
  }
  return null;
}

function validateAndWrapCoordRef(raw: string, label: string): { ok: true; wrapped: string } | { ok: false; errorRu: string } {
  const err = validateCleanTexFragment(raw, label);
  if (err) return { ok: false, errorRu: err };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, errorRu: `${label}: пустая координата.` };
  if (trimmed.startsWith('(') && findMatchingParen(trimmed, 0, trimmed.length) === trimmed.length) {
    return { ok: true, wrapped: trimmed };
  }
  if (trimmed.includes('(') || trimmed.includes(')')) {
    return { ok: false, errorRu: `${label}: некорректный синтаксис координаты '${trimmed}'.` };
  }
  return { ok: true, wrapped: `(${trimmed})` };
}

function formatNum(value: number, precision = 4): string {
  const fixed = value.toFixed(precision).replace(/\.?0+$/, '');
  return fixed === '-0' ? '0' : fixed;
}

function parseLengthCm(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const res = evalPgfMath(trimmed, { vars: {} });
  if (!res.ok || !Number.isFinite(res.value)) return undefined;
  return res.value;
}

function detectDocEol(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

interface SafePictureInsertPlan {
  offset: number;
  replacementPrefix: string;
  replacementSuffix: string;
  indent: string;
}

/**
 * Computes a guaranteed-safe insertion point strictly INSIDE the last closed `tikzpicture`.
 * Handles both standard multi-line `\end{tikzpicture}` and single-line / shared-line forms
 * like `\begin{tikzpicture}\draw (0,0)--(1,1);\end{tikzpicture}` without ever backing up
 * past `\begin{tikzpicture}` or sibling statements.
 */
function planInsertInsideLastClosedPicture(
  source: string,
  eol: '\r\n' | '\n'
): { ok: true; plan: SafePictureInsertPlan } | { ok: false; errorRu: string } {
  const doc = parseTikzCst(source);
  let lastClosed = null;
  for (let i = doc.pictures.length - 1; i >= 0; i--) {
    if (doc.pictures[i].closed) {
      lastClosed = doc.pictures[i];
      break;
    }
  }
  if (!lastClosed) {
    return { ok: false, errorRu: 'В документе нет закрытого окружения \\begin{tikzpicture}...\\end{tikzpicture}.' };
  }

  const endPos = lastClosed.bodySpan.end;
  let lineStart = endPos;
  while (lineStart > 0 && source.charCodeAt(lineStart - 1) !== CC_LF) {
    lineStart--;
  }

  const prefixOnLine = source.slice(lineStart, endPos);
  let onlyHorizontalWs = true;
  for (let i = 0; i < prefixOnLine.length; i++) {
    if (!isHorizontalWhitespaceCode(prefixOnLine.charCodeAt(i))) {
      onlyHorizontalWs = false;
      break;
    }
  }

  if (onlyHorizontalWs) {
    // `\end{tikzpicture}` sits on its own line; insert before its leading indent so it stays intact.
    return {
      ok: true,
      plan: {
        offset: lineStart,
        replacementPrefix: '',
        replacementSuffix: eol,
        indent: prefixOnLine + '  ',
      },
    };
  }

  // Single-line or shared-line `\end{tikzpicture}`: insert strictly at `bodySpan.end` INSIDE the env.
  return {
    ok: true,
    plan: {
      offset: endPos,
      replacementPrefix: eol,
      replacementSuffix: eol,
      indent: '  ',
    },
  };
}

function insertStatementIntoLastClosedPicture(
  source: string,
  statement: string,
  descriptionRu: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const stmtErr = validateCleanTexFragment(statement, descriptionRu);
  if (stmtErr) {
    return failPatch(source, stmtErr, expectedDigest);
  }
  const eol = detectDocEol(source);
  const located = planInsertInsideLastClosedPicture(source, eol);
  if (!located.ok) {
    return failPatch(source, located.errorRu, expectedDigest);
  }
  const { offset, replacementPrefix, replacementSuffix, indent } = located.plan;
  const replacement = `${replacementPrefix}${indent}${statement}${replacementSuffix}`;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: offset,
        endOffset: offset,
        replacement,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 1. Clean node / multipart / label / pin / positioning / fit parser
// ---------------------------------------------------------------------------

function normalizeSpaces(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function parsePositioningValue(
  dir: PositioningDirection,
  rawValue: string | undefined,
  onGrid: boolean,
  nodeDistance: string | undefined
): PositioningSpec | null {
  if (!rawValue) return null;
  const val = normalizeSpaces(stripOuterBraces(rawValue.trim()));
  const ofMatch = /^(?:(.+?)\s+)?of\s+(.+)$/i.exec(val);
  if (!ofMatch) return null;

  const distPart = ofMatch[1]?.trim();
  const targetFull = ofMatch[2].trim();
  if (!targetFull) return null;

  let target = targetFull;
  let targetAnchor: string | undefined;
  const dotIdx = targetFull.indexOf('.');
  if (dotIdx > 0 && dotIdx < targetFull.length - 1) {
    target = targetFull.slice(0, dotIdx).trim();
    targetAnchor = targetFull.slice(dotIdx + 1).trim();
  }

  let distanceRaw: string | undefined;
  let distanceXRaw: string | undefined;
  if (distPart) {
    const andMatch = /^(.+?)\s+and\s+(.+)$/i.exec(distPart);
    if (andMatch) {
      distanceRaw = andMatch[1].trim();
      distanceXRaw = andMatch[2].trim();
    } else {
      distanceRaw = distPart;
    }
  } else if (nodeDistance) {
    const andMatch = /^(.+?)\s+and\s+(.+)$/i.exec(nodeDistance.trim());
    if (andMatch) {
      distanceRaw = andMatch[1].trim();
      distanceXRaw = andMatch[2].trim();
    } else {
      distanceRaw = nodeDistance.trim();
    }
  }

  const parsedDist = parseLengthCm(distanceRaw);
  const distanceCm = parsedDist !== undefined ? parsedDist : 1; // TikZ default `node distance=1cm`
  const distanceXCm = distanceXRaw !== undefined ? parseLengthCm(distanceXRaw) : undefined;

  return {
    dir,
    rawValue: val,
    distanceRaw,
    distanceXRaw,
    distanceCm,
    distanceXCm,
    target,
    targetAnchor,
    onGrid,
    nodeDistance,
  };
}

function parseAttachmentSpec(kind: 'label' | 'pin', rawValue: string): NodeAttachmentSpec {
  const trimmed = stripOuterBraces(rawValue.trim()).trim();
  const len = trimmed.length;
  let p = 0;
  let optionsRaw: string | undefined;

  if (p < len && trimmed.charCodeAt(p) === CC_LBRACKET) {
    const close = findMatchingBracket(trimmed, p, len);
    if (close !== -1) {
      optionsRaw = trimmed.slice(p + 1, close - 1).trim();
      p = skipWsAndComments(trimmed, close, len);
    }
  }

  // Locate top-level `:` separating optional position/angle from text.
  let colonIdx = -1;
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let scan = p;
  while (scan < len) {
    const ch = trimmed.charCodeAt(scan);
    if (ch === CC_BACKSLASH && scan + 1 < len) {
      scan += 2;
      continue;
    }
    if (ch === CC_LBRACE) braceDepth++;
    else if (ch === CC_RBRACE && braceDepth > 0) braceDepth--;
    else if (braceDepth === 0) {
      if (ch === CC_LBRACKET) bracketDepth++;
      else if (ch === CC_RBRACKET && bracketDepth > 0) bracketDepth--;
      else if (bracketDepth === 0) {
        if (ch === CC_LPAREN) parenDepth++;
        else if (ch === CC_RPAREN && parenDepth > 0) parenDepth--;
        else if (parenDepth === 0 && ch === CC_COLON) {
          colonIdx = scan;
          break;
        }
      }
    }
    scan++;
  }

  let positionRaw: string | undefined;
  let textRaw: string;
  if (colonIdx !== -1) {
    const posCandidate = trimmed.slice(p, colonIdx).trim();
    positionRaw = posCandidate || undefined;
    textRaw = trimmed.slice(colonIdx + 1).trim();
  } else {
    textRaw = trimmed.slice(p).trim();
  }

  return {
    kind,
    optionsRaw,
    positionRaw,
    text: stripOuterBraces(textRaw),
    rawValue: trimmed,
  };
}

function parseFitTargets(rawValue: string): string[] {
  const inner = stripOuterBraces(rawValue.trim());
  const out: string[] = [];
  const len = inner.length;
  let p = 0;
  while (p < len) {
    const ch = inner.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(inner, p, len);
      continue;
    }
    if (ch === CC_LPAREN) {
      const close = findMatchingParen(inner, p, len);
      if (close === -1) break;
      const target = inner.slice(p + 1, close - 1).trim();
      if (target) out.push(target);
      p = close;
      continue;
    }
    p++;
  }
  return out;
}

function trimSpanOffsets(src: string, start: number, end: number): { start: number; end: number } {
  let s = start;
  let e = end;
  while (s < e && isWhitespaceCode(src.charCodeAt(s))) s++;
  while (e > s && isWhitespaceCode(src.charCodeAt(e - 1))) e--;
  return { start: s, end: e };
}

function parseMultipartContents(
  stmtSrc: string,
  bodyStart: number,
  bodyEnd: number,
  baseOffset: number
): NodePartSpan[] {
  const markers: Array<{
    markerStart: number;
    markerEnd: number;
    name: string;
    optionsRaw?: string;
  }> = [];

  let p = bodyStart;
  let braceDepth = 0;
  while (p < bodyEnd) {
    const ch = stmtSrc.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(stmtSrc, p, bodyEnd);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(stmtSrc, p, bodyEnd);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(stmtSrc, p, bodyEnd);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      if (braceDepth === 0) {
        const cw = readControlWord(stmtSrc, p, bodyEnd);
        if (cw && cw.name === '\\nodepart') {
          let cur = skipWsAndComments(stmtSrc, cw.end, bodyEnd);
          let optionsRaw: string | undefined;
          if (cur < bodyEnd && stmtSrc.charCodeAt(cur) === CC_LBRACKET) {
            const brClose = findMatchingBracket(stmtSrc, cur, bodyEnd);
            if (brClose !== -1) {
              optionsRaw = stmtSrc.slice(cur + 1, brClose - 1).trim();
              cur = skipWsAndComments(stmtSrc, brClose, bodyEnd);
            }
          }
          if (cur < bodyEnd && stmtSrc.charCodeAt(cur) === CC_LBRACE) {
            const bClose = findMatchingBrace(stmtSrc, cur, bodyEnd);
            if (bClose !== -1) {
              const name = stmtSrc.slice(cur + 1, bClose - 1).trim();
              if (name) {
                markers.push({
                  markerStart: p,
                  markerEnd: bClose,
                  name,
                  optionsRaw,
                });
              }
              p = bClose;
              continue;
            }
          }
        }
        if (cw) {
          p = cw.end;
          continue;
        }
      }
      if (p + 1 < bodyEnd && !isAsciiLetter(stmtSrc.charCodeAt(p + 1))) {
        p += 2;
        continue;
      }
    }
    if (ch === CC_LBRACE) braceDepth++;
    else if (ch === CC_RBRACE && braceDepth > 0) braceDepth--;
    p++;
  }

  if (markers.length === 0) {
    return [];
  }

  const parts: NodePartSpan[] = [];

  // Implicit first part (`one`) before the first `\nodepart{...}`, when non-empty.
  const firstTrim = trimSpanOffsets(stmtSrc, bodyStart, markers[0].markerStart);
  if (firstTrim.end > firstTrim.start || markers[0].name !== 'one') {
    if (firstTrim.end > firstTrim.start) {
      parts.push({
        name: 'one',
        explicit: false,
        contentStart: baseOffset + firstTrim.start,
        contentEnd: baseOffset + firstTrim.end,
        content: stmtSrc.slice(firstTrim.start, firstTrim.end),
      });
    }
  }

  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    const segEnd = i + 1 < markers.length ? markers[i + 1].markerStart : bodyEnd;
    const trimmed = trimSpanOffsets(stmtSrc, m.markerEnd, segEnd);
    parts.push({
      name: m.name,
      explicit: true,
      optionsRaw: m.optionsRaw,
      contentStart: baseOffset + trimmed.start,
      contentEnd: baseOffset + trimmed.end,
      content: stmtSrc.slice(trimmed.start, trimmed.end),
    });
  }

  return parts;
}

/**
 * Parses a clean TikZ `\node`, `\coordinate`, or `\pic` statement into a span-preserving spec.
 * Returns `null` if `stmtSrc` does not begin with `\node`, `\coordinate`, or `\pic`.
 */
export function parseCleanNodeSpec(stmtSrc: string, baseOffset = 0): CleanNodeSpec | null {
  const len = stmtSrc.length;
  let p = skipWsAndComments(stmtSrc, 0, len);
  if (p >= len || stmtSrc.charCodeAt(p) !== CC_BACKSLASH) return null;

  const cw = readControlWord(stmtSrc, p, len);
  if (!cw) return null;
  let kind: 'node' | 'coordinate' | 'pic';
  if (cw.name === '\\node') kind = 'node';
  else if (cw.name === '\\coordinate') kind = 'coordinate';
  else if (cw.name === '\\pic') kind = 'pic';
  else return null;

  const startOffset = baseOffset + p;
  p = skipWsAndComments(stmtSrc, cw.end, len);

  let optionsRaw: string | undefined;
  let optionsStart: number | undefined;
  let optionsEnd: number | undefined;
  let optEntries: PgfKeyEntry[] = [];

  if (p < len && stmtSrc.charCodeAt(p) === CC_LBRACKET) {
    const close = findMatchingBracket(stmtSrc, p, len);
    if (close !== -1) {
      optionsStart = baseOffset + p;
      optionsEnd = baseOffset + close;
      optionsRaw = stmtSrc.slice(p + 1, close - 1);
      optEntries = parsePgfKeysAst(optionsRaw, baseOffset + p + 1);
      p = skipWsAndComments(stmtSrc, close, len);
    }
  }

  // Extract optional `(name)` and `at (coord)` in either TikZ order.
  let name: string | undefined;
  let atRaw: string | undefined;
  let atSpan: CleanNodeSpec['atSpan'];
  for (let pass = 0; pass < 3; pass++) {
    p = skipWsAndComments(stmtSrc, p, len);
    if (p >= len) break;
    if (stmtSrc.charCodeAt(p) === CC_LPAREN && name === undefined) {
      const close = findMatchingParen(stmtSrc, p, len);
      if (close !== -1) {
        name = stmtSrc.slice(p + 1, close - 1).trim() || undefined;
        p = close;
        continue;
      }
    }
    if (startsWithAt(stmtSrc, p, len, 'at')) {
      const afterAt = p + 2;
      if (afterAt < len && !isAsciiLetter(stmtSrc.charCodeAt(afterAt))) {
        const coordStart = skipWsAndComments(stmtSrc, afterAt, len);
        if (coordStart < len && stmtSrc.charCodeAt(coordStart) === CC_LPAREN) {
          const close = findMatchingParen(stmtSrc, coordStart, len);
          if (close !== -1) {
            atSpan = atRaw === undefined ? { start: baseOffset + coordStart, end: baseOffset + close } : undefined;
            atRaw = stmtSrc.slice(coordStart, close).trim();
            p = close;
            continue;
          }
        }
      }
    }
    break;
  }

  // Extract `{content}` (for `\node`) or `{picSpec}` (for `\pic`).
  let content: string | undefined;
  let contentStart: number | undefined;
  let contentEnd: number | undefined;
  let multipartParts: NodePartSpan[] = [];
  let picSpec: string | undefined;

  p = skipWsAndComments(stmtSrc, p, len);
  if (p < len && stmtSrc.charCodeAt(p) === CC_LBRACE) {
    const close = findMatchingBrace(stmtSrc, p, len);
    if (close !== -1) {
      const innerStart = p + 1;
      const innerEnd = close - 1;
      if (kind === 'pic') {
        picSpec = stmtSrc.slice(innerStart, innerEnd).trim();
      } else {
        contentStart = baseOffset + innerStart;
        contentEnd = baseOffset + innerEnd;
        content = stmtSrc.slice(innerStart, innerEnd);
        if (kind === 'node') {
          multipartParts = parseMultipartContents(stmtSrc, innerStart, innerEnd, baseOffset);
        }
      }
      p = close;
    }
  }

  // Extract semantic options from pgfkeys AST.
  let shape: string | undefined = kind === 'coordinate' ? 'coordinate' : undefined;
  let minimumWidth: string | undefined;
  let minimumHeight: string | undefined;
  let minimumSize: string | undefined;
  let innerSep: string | undefined;
  let outerSep: string | undefined;
  let textWidth: string | undefined;
  let align: string | undefined;
  let onGrid = false;
  let nodeDistance: string | undefined;
  let pendingPos: { dir: PositioningDirection; valueRaw?: string } | undefined;
  const fitTargets: string[] = [];
  const labels: NodeAttachmentSpec[] = [];
  const pins: NodeAttachmentSpec[] = [];

  for (let i = 0; i < optEntries.length; i++) {
    const entry = optEntries[i];
    const key = normalizeSpaces(entry.keyName).toLowerCase();
    const val = entry.valueRaw?.trim();

    if (key === 'shape' && val !== undefined) {
      shape = stripOuterBraces(val).trim();
    } else if (val === undefined && KNOWN_NODE_SHAPES.has(key)) {
      shape = key;
    } else if (key === 'minimum width' && val !== undefined) {
      minimumWidth = stripOuterBraces(val).trim();
    } else if (key === 'minimum height' && val !== undefined) {
      minimumHeight = stripOuterBraces(val).trim();
    } else if (key === 'minimum size' && val !== undefined) {
      minimumSize = stripOuterBraces(val).trim();
    } else if (key === 'inner sep' && val !== undefined) {
      innerSep = stripOuterBraces(val).trim();
    } else if (key === 'outer sep' && val !== undefined) {
      outerSep = stripOuterBraces(val).trim();
    } else if (key === 'text width' && val !== undefined) {
      textWidth = stripOuterBraces(val).trim();
    } else if (key === 'align' && val !== undefined) {
      align = stripOuterBraces(val).trim();
    } else if (key === 'on grid') {
      onGrid = val === undefined || val.toLowerCase() !== 'false';
    } else if (key === 'node distance' && val !== undefined) {
      nodeDistance = stripOuterBraces(val).trim();
    } else if (POSITIONING_DIRS.has(key as PositioningDirection)) {
      if (val && /\bof\b/i.test(stripOuterBraces(val))) {
        pendingPos = { dir: key as PositioningDirection, valueRaw: val };
      }
    } else if (key === 'fit' && val !== undefined) {
      const parsedTargets = parseFitTargets(val);
      for (let j = 0; j < parsedTargets.length; j++) {
        fitTargets.push(parsedTargets[j]);
      }
    } else if (key === 'label' && val !== undefined) {
      labels.push(parseAttachmentSpec('label', val));
    } else if (key === 'pin' && val !== undefined) {
      pins.push(parseAttachmentSpec('pin', val));
    }
  }

  const positioning = pendingPos
    ? (parsePositioningValue(pendingPos.dir, pendingPos.valueRaw, onGrid, nodeDistance) ?? undefined)
    : undefined;

  return {
    kind,
    name,
    atRaw,
    atSpan,
    optionsRaw,
    optionsStart,
    optionsEnd,
    shape,
    minimumWidth,
    minimumHeight,
    minimumSize,
    innerSep,
    outerSep,
    textWidth,
    align,
    positioning,
    fitTargets,
    labels,
    pins,
    content,
    contentStart,
    contentEnd,
    multipartParts,
    picSpec,
    startOffset,
    endOffset: baseOffset + p,
  };
}

const arrowShapes = ['single arrow', 'double arrow', 'arrow box'] as const;
type ArrowShape = typeof arrowShapes[number];
const arrowSides = ['east', 'south', 'west', 'north'] as const;
const arrowStrokeWidths: Readonly<Record<string, number>> = {
  'ultra thin': 0.1, 'very thin': 0.2, thin: 0.4, 'semithick': 0.6,
  thick: 0.8, 'very thick': 1.2, 'ultra thick': 1.6,
};
const texPointCm = 2.54 / 72.27;
const dimensionLiteral = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(cm|mm|pt|bp|in)?$/;
const arrowInk = /^(?:[a-zA-Z]+)(?:!\d+(?:\.\d+)?)*$/;

export interface ArrowNodeSketch {
  shape: ArrowShape;
  points: Point2D[];
  rotationDeg: number;
  lineWidthCm: number;
  stroke?: string;
  fill?: string;
  dashed: boolean;
}

function parseArrowLength(value: string) {
  const match = dimensionLiteral.exec(value);
  if (!match) return undefined;
  // PGF shape dimensions use TeX points for a unitless literal, unlike coordinates.
  const cm = parseLengthCm(match[2] ? value : `${value}pt`);
  return cm !== undefined && Math.abs(cm) < 16_384 * texPointCm ? cm : undefined;
}

function arrowBoxOutline(halfWidth: number, halfHeight: number, shaft: number, head: number,
  indent: number, cot: number, extensions: readonly number[]) {
  const corners = [[halfWidth, halfHeight], [halfWidth, -halfHeight],
    [-halfWidth, -halfHeight], [-halfWidth, halfHeight]];
  const points: Point2D[] = [];
  for (let side = 0; side < corners.length; side++) {
    const [x, y] = corners[side];
    points.push({ x, y });
    if (extensions[side] <= 0) continue;
    const vertical = side % 2 !== 0;
    const base = vertical ? halfHeight : halfWidth;
    const baseCross = vertical ? halfWidth : halfHeight;
    const tip = extensions[side];
    const back = tip - head * cot;
    if (shaft > baseCross || back < base || back + indent > tip - shaft * cot) return null;
    const edge = [[base, shaft], [back + indent, shaft], [back, head], [tip, 0],
      [back, -head], [back + indent, -shaft], [base, -shaft]];
    for (const [along, cross] of edge) {
      if (side === 0) points.push({ x: along, y: cross });
      else if (side === 1) points.push({ x: cross, y: -along });
      else if (side === 2) points.push({ x: -along, y: -cross });
      else points.push({ x: -cross, y: along });
    }
  }
  return points;
}

/** Local outline of an empty, explicitly styled PGF arrow node. Text metrics remain with TeX. */
export function resolveArrowNodeSketch(spec: CleanNodeSpec): ArrowNodeSketch | null {
  const shape = arrowShapes.find((name) => name === spec.shape);
  if (!shape || spec.kind !== 'node' || !spec.atRaw || spec.content?.trim() !== '') return null;

  let minimumWidth = texPointCm;
  let minimumHeight = texPointCm;
  // The unlabelled sketch uses the ordinary 10pt node font for the default .3333em padding.
  let innerX = 3.333 * texPointCm;
  let innerY = innerX;
  let outerX: number | undefined;
  let outerY: number | undefined;
  let lineWidthCm = 0.4 * texPointCm;
  let headExtend = shape === 'arrow box' ? 0.125 : 0.25;
  let headIndent = 0;
  let shaftWidth = 0.125;
  let halfAngle = Math.PI / 4;
  let rotationDeg = 0;
  let anchor = 'center';
  let color = 'black';
  let draw: string | null = null;
  let fill: string | null = null;
  let dashed = false;
  const extensions = [0.5, 0.5, 0.5, 0.5];
  const fromCenter = [false, false, false, false];
  for (const entry of parsePgfKeysAst(spec.optionsRaw ?? '')) {
    if (entry.handler) return null;
    const key = normalizeSpaces(entry.keyName);
    const value = entry.valueRaw === undefined ? undefined : stripOuterBraces(entry.valueRaw).trim();
    if ((key === shape && value === undefined) || (key === 'shape' && value === shape)) continue;
    if (key === 'draw' || key === 'fill' || key === 'color') {
      if (value !== undefined && !arrowInk.test(value)) return null;
      if (key === 'draw') draw = value ?? '';
      else if (key === 'fill') fill = value ?? '';
      else if (value) color = value;
      else return null;
      continue;
    }
    if (value === undefined && (key === 'dashed' || key === 'dotted' || key === 'solid')) {
      dashed = key !== 'solid';
      continue;
    }
    if (value === undefined && Object.hasOwn(arrowStrokeWidths, key)) {
      lineWidthCm = arrowStrokeWidths[key] * texPointCm;
      continue;
    }
    if (key === 'transform shape' && (value === undefined || value === 'true' || value === 'false')) continue;
    if (key === 'anchor' && value && ['center', 'east', 'west'].includes(value)) {
      anchor = value;
      continue;
    }
    if (key === 'rotate' || key === `${shape} tip angle`) {
      const degrees = value && dimensionLiteral.exec(value);
      if (!degrees || degrees[2] || !Number.isFinite(Number(degrees[1]))) return null;
      if (key === 'rotate') rotationDeg = (rotationDeg + (Number(degrees[1]) % 360)) % 360;
      else halfAngle = (Number(degrees[1]) * Math.PI) / 360;
      continue;
    }
    const side = shape === 'arrow box' ? arrowSides.findIndex((direction) => key === `arrow box ${direction} arrow`) : -1;
    if (side >= 0 && value) {
      const from = /^(.*?)(?:\s+from (center|border))?$/.exec(value);
      const length = from && (from[1] === 'none' ? 0 : parseArrowLength(from[1]));
      if (length === null || length === undefined) return null;
      extensions[side] = length;
      fromCenter[side] = from?.[2] === 'center';
      continue;
    }
    if (value === undefined) return null;
    const length = parseArrowLength(value);
    if (length === undefined || length < 0) return null;
    if (key === 'minimum size') minimumWidth = minimumHeight = length;
    else if (key === 'minimum width') minimumWidth = length;
    else if (key === 'minimum height') minimumHeight = length;
    else if (key === 'inner sep') innerX = innerY = length;
    else if (key === 'inner xsep') innerX = length;
    else if (key === 'inner ysep') innerY = length;
    else if (key === 'outer sep') outerX = outerY = length;
    else if (key === 'outer xsep') outerX = length;
    else if (key === 'outer ysep') outerY = length;
    else if (key === 'line width') lineWidthCm = length;
    else if (key === `${shape} head extend`) headExtend = length;
    else if (key === `${shape} head indent`) headIndent = length;
    else if (shape === 'arrow box' && key === 'arrow box shaft width') shaftWidth = length;
    else return null;
  }

  if (halfAngle <= 0 || halfAngle >= Math.PI / 2 || headExtend <= 0) return null;
  const cot = 1 / Math.tan(halfAngle);
  const outsideX = outerX ?? lineWidthCm / 2;
  const outsideY = outerY ?? lineWidthCm / 2;
  let points: Point2D[] | null;
  if (shape === 'arrow box') {
    if (anchor !== 'center' || shaftWidth <= 0) return null;
    const halfWidth = Math.max(innerX, minimumWidth / 2);
    const halfHeight = Math.max(innerY, minimumHeight / 2);
    const reach = extensions.map((extension, side) => extension <= 0 || fromCenter[side] ? extension
      : extension + (side % 2 === 0 ? halfWidth + outsideX : halfHeight + outsideY));
    points = arrowBoxOutline(halfWidth, halfHeight, shaftWidth / 2, shaftWidth / 2 + headExtend, headIndent, cot, reach);
  } else {
    const double = shape === 'double arrow';
    const initialShaft = innerY + lineWidthCm / 2;
    const initialHead = initialShaft + headExtend;
    const head = Math.max(initialHead, minimumWidth / 2);
    const shaft = initialShaft * head / initialHead;
    const headDepth = head * cot;
    const body = innerX + lineWidthCm / 2;
    const length = Math.max(minimumHeight, 2 * body + (double ? 2 : 1) * shaft * cot);
    const tip = double ? length / 2 : (length + shaft * cot) / 2;
    const back = tip - headDepth;
    const join = back + headIndent;
    const left = tip - length;
    if (join >= tip || headIndent > (head - shaft) * cot) return null;
    const anchorX = anchor === 'center' ? 0 : anchor === 'east' ? tip + outsideX / Math.sin(halfAngle)
      : left - outsideX / (double ? Math.sin(halfAngle) : 1);
    const top = [[tip, 0], [back, head], [join, shaft]];
    if (double) top.push([-join, shaft], [-back, head], [-tip, 0]);
    else top.push([left, shaft]);
    points = [...top, ...top.filter(([, y]) => y !== 0).reverse().map(([x, y]) => [x, -y])]
      .map(([x, y]) => ({ x: x - anchorX, y }));
  }
  const stroke = draw === null || draw === 'none' ? undefined : draw || color;
  const fillColor = fill === null || fill === 'none' ? undefined : fill || color;
  if (!points || (!stroke && !fillColor) || points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return null;
  return { shape, points, rotationDeg, lineWidthCm, stroke, fill: fillColor, dashed };
}

// ---------------------------------------------------------------------------
// 2. Clean node / fit / multipart planners
// ---------------------------------------------------------------------------

/**
 * Inserts a clean positioning `\node` strictly inside the last closed `tikzpicture`.
 * Emits zero `% tikzarium:n1:` comments and handles single-line `\end{tikzpicture}` safely.
 */
export function planInsertPositionedNode(
  source: string,
  spec: InsertPositionedNodeSpec,
  expectedDigest?: string
): MultiSpanPatchResult {
  if (!POSITIONING_DIRS.has(spec.dir)) {
    return failPatch(source, `Неподдерживаемое направление positioning: '${String(spec.dir)}'.`, expectedDigest);
  }
  if (!Number.isFinite(spec.distanceCm) || spec.distanceCm < 0) {
    return failPatch(source, 'distanceCm должен быть конечным числом >= 0.', expectedDigest);
  }
  if (spec.distanceXCm !== undefined && (!Number.isFinite(spec.distanceXCm) || spec.distanceXCm < 0)) {
    return failPatch(source, 'distanceXCm должен быть конечным числом >= 0.', expectedDigest);
  }
  const targetErr = validateNodeIdentifier(spec.target, 'positioning target');
  if (targetErr) return failPatch(source, targetErr, expectedDigest);

  if (spec.name !== undefined) {
    const nameErr = validateNodeIdentifier(spec.name, 'Имя узла');
    if (nameErr) return failPatch(source, nameErr, expectedDigest);
  }

  const contentErr = validateCleanTexFragment(spec.content, 'Содержимое узла');
  if (contentErr) return failPatch(source, contentErr, expectedDigest);

  const opts: string[] = [];
  if (spec.shape !== undefined && spec.shape.trim().length > 0) {
    const shapeErr = validateCleanTexFragment(spec.shape, 'shape');
    if (shapeErr) return failPatch(source, shapeErr, expectedDigest);
    opts.push(spec.shape.trim());
  }

  const target = spec.target.trim();
  const distStr = `${formatNum(spec.distanceCm)}cm`;
  const posExpr =
    spec.distanceXCm !== undefined
      ? `${spec.dir}=${distStr} and ${formatNum(spec.distanceXCm)}cm of ${target}`
      : `${spec.dir}=${distStr} of ${target}`;
  opts.push(posExpr);

  if (spec.onGrid) {
    opts.push('on grid');
  }

  if (spec.extraOpts) {
    for (let i = 0; i < spec.extraOpts.length; i++) {
      const opt = spec.extraOpts[i];
      const err = validateCleanTexFragment(opt, `extraOpts[${i}]`);
      if (err) return failPatch(source, err, expectedDigest);
      const trimmed = opt.trim();
      if (trimmed) opts.push(trimmed);
    }
  }

  const namePart = spec.name ? ` (${spec.name.trim()})` : '';
  const stmt = `\\node[${opts.join(', ')}]${namePart} {${spec.content}};`;
  return insertStatementIntoLastClosedPicture(
    source,
    stmt,
    'Вставка позиционированного \\node (positioning)',
    expectedDigest
  );
}

/**
 * Inserts a clean `fit` bounding `\node` strictly inside the last closed `tikzpicture`.
 */
export function planInsertFitNode(
  source: string,
  spec: InsertFitNodeSpec,
  expectedDigest?: string
): MultiSpanPatchResult {
  if (!Array.isArray(spec.targets) || spec.targets.length === 0) {
    return failPatch(source, 'Для узла fit требуется хотя бы одна целевая координата.', expectedDigest);
  }
  const wrappedTargets: string[] = [];
  for (let i = 0; i < spec.targets.length; i++) {
    const w = validateAndWrapCoordRef(spec.targets[i], `fit target[${i}]`);
    if (!w.ok) return failPatch(source, w.errorRu, expectedDigest);
    wrappedTargets.push(w.wrapped);
  }

  if (spec.name !== undefined) {
    const nameErr = validateNodeIdentifier(spec.name, 'Имя узла fit');
    if (nameErr) return failPatch(source, nameErr, expectedDigest);
  }

  const opts: string[] = [`fit={${wrappedTargets.join(' ')}}`];
  if (spec.innerSep !== undefined && spec.innerSep.trim().length > 0) {
    const sepErr = validateCleanTexFragment(spec.innerSep, 'inner sep');
    if (sepErr) return failPatch(source, sepErr, expectedDigest);
    opts.push(`inner sep=${spec.innerSep.trim()}`);
  }
  if (spec.styleOpts) {
    for (let i = 0; i < spec.styleOpts.length; i++) {
      const opt = spec.styleOpts[i];
      const err = validateCleanTexFragment(opt, `styleOpts[${i}]`);
      if (err) return failPatch(source, err, expectedDigest);
      const trimmed = opt.trim();
      if (trimmed) opts.push(trimmed);
    }
  }

  const namePart = spec.name ? ` (${spec.name.trim()})` : '';
  const stmt = `\\node[${opts.join(', ')}]${namePart} {};`;
  return insertStatementIntoLastClosedPicture(
    source,
    stmt,
    'Вставка охватывающего \\node (fit)',
    expectedDigest
  );
}

/**
 * Surgically replaces ONLY the targeted `\nodepart` content span inside a multipart `\node`,
 * preserving sibling parts, options, comments, and CRLF/LF byte-for-byte.
 */
export function planPatchMultipartNode(
  source: string,
  statementId: string,
  partName: string,
  nextContent: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const partErr = validateCleanTexFragment(partName, 'partName');
  if (partErr) return failPatch(source, partErr, expectedDigest);
  const contentErr = validateCleanTexFragment(nextContent, 'nextContent');
  if (contentErr) return failPatch(source, contentErr, expectedDigest);

  const doc = parseTikzCst(source);
  const stmt = findStatementById(doc, statementId);
  if (!stmt) {
    return failPatch(source, `Узел CST '${statementId}' не найден в документе.`, expectedDigest);
  }
  if (stmt.kind !== 'node') {
    return failPatch(source, `Узел CST '${statementId}' не является \\node.`, expectedDigest);
  }

  const stmtSrc = source.slice(stmt.span.start, stmt.span.end);
  const spec = parseCleanNodeSpec(stmtSrc, stmt.span.start);
  if (!spec || spec.kind !== 'node') {
    return failPatch(source, `Не удалось разобрать \\node '${statementId}'.`, expectedDigest);
  }

  const targetName = partName.trim();
  const part = spec.multipartParts.find((item) => item.name === targetName);
  if (!part) {
    return failPatch(
      source,
      `Секция \\nodepart{${targetName}} не найдена в узле '${statementId}'.`,
      expectedDigest
    );
  }

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: part.contentStart,
        endOffset: part.contentEnd,
        replacement: nextContent,
        expectedText: source.slice(part.contentStart, part.contentEnd),
        lineEndingPolicy: 'document',
        descriptionRu: `Правка \\nodepart{${targetName}} в ${statementId}`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 3. Live positioning & fit geometry
// ---------------------------------------------------------------------------

function resolveAnchorOffset(anchor: string | undefined, size: Size2D): Point2D {
  if (!anchor) return { x: 0, y: 0 };
  const norm = normalizeSpaces(anchor).toLowerCase();
  const hx = size.width / 2;
  const hy = size.height / 2;
  switch (norm) {
    case 'north':
      return { x: 0, y: hy };
    case 'south':
      return { x: 0, y: -hy };
    case 'east':
      return { x: hx, y: 0 };
    case 'west':
      return { x: -hx, y: 0 };
    case 'north east':
      return { x: hx, y: hy };
    case 'north west':
      return { x: -hx, y: hy };
    case 'south east':
      return { x: hx, y: -hy };
    case 'south west':
      return { x: -hx, y: -hy };
    case 'center':
    default:
      return { x: 0, y: 0 };
  }
}

/**
 * Resolves the center coordinate of a positioned node relative to `targetCenter`.
 * Supports both border-to-border (`onGrid = false`) and center-to-center (`onGrid = true`).
 */
export function resolvePositionedCenter(
  spec: Pick<PositioningSpec, 'dir' | 'distanceCm' | 'distanceXCm' | 'onGrid' | 'targetAnchor'>,
  targetCenter: Point2D,
  targetSize: Size2D,
  nodeSize: Size2D
): Point2D {
  const distY = spec.distanceCm;
  const distX =
    spec.dir === 'left' || spec.dir === 'right'
      ? spec.distanceCm
      : (spec.distanceXCm ?? spec.distanceCm);

  if (spec.onGrid) {
    let dx = 0;
    let dy = 0;
    switch (spec.dir) {
      case 'above':
        dy = distY;
        break;
      case 'below':
        dy = -distY;
        break;
      case 'left':
        dx = -distX;
        break;
      case 'right':
        dx = distX;
        break;
      case 'above left':
        dx = -distX;
        dy = distY;
        break;
      case 'above right':
        dx = distX;
        dy = distY;
        break;
      case 'below left':
        dx = -distX;
        dy = -distY;
        break;
      case 'below right':
        dx = distX;
        dy = -distY;
        break;
    }
    return { x: targetCenter.x + dx, y: targetCenter.y + dy };
  }

  const hx = targetSize.width / 2 + nodeSize.width / 2;
  const hy = targetSize.height / 2 + nodeSize.height / 2;
  const anchorOffset = spec.targetAnchor
    ? resolveAnchorOffset(spec.targetAnchor, targetSize)
    : undefined;

  if (anchorOffset) {
    const ax = targetCenter.x + anchorOffset.x;
    const ay = targetCenter.y + anchorOffset.y;
    const nhx = nodeSize.width / 2;
    const nhy = nodeSize.height / 2;
    switch (spec.dir) {
      case 'above':
        return { x: ax, y: ay + nhy + distY };
      case 'below':
        return { x: ax, y: ay - nhy - distY };
      case 'left':
        return { x: ax - nhx - distX, y: ay };
      case 'right':
        return { x: ax + nhx + distX, y: ay };
      case 'above left':
        return { x: ax - nhx - distX, y: ay + nhy + distY };
      case 'above right':
        return { x: ax + nhx + distX, y: ay + nhy + distY };
      case 'below left':
        return { x: ax - nhx - distX, y: ay - nhy - distY };
      case 'below right':
        return { x: ax + nhx + distX, y: ay - nhy - distY };
    }
  }

  switch (spec.dir) {
    case 'above':
      return { x: targetCenter.x, y: targetCenter.y + hy + distY };
    case 'below':
      return { x: targetCenter.x, y: targetCenter.y - hy - distY };
    case 'left':
      return { x: targetCenter.x - hx - distX, y: targetCenter.y };
    case 'right':
      return { x: targetCenter.x + hx + distX, y: targetCenter.y };
    case 'above left':
      return { x: targetCenter.x - hx - distX, y: targetCenter.y + hy + distY };
    case 'above right':
      return { x: targetCenter.x + hx + distX, y: targetCenter.y + hy + distY };
    case 'below left':
      return { x: targetCenter.x - hx - distX, y: targetCenter.y - hy - distY };
    case 'below right':
      return { x: targetCenter.x + hx + distX, y: targetCenter.y - hy - distY };
  }
}

/**
 * Computes the union bounding box of `boxes` padded by `innerSepCm` on all four sides.
 * Returns `null` if `boxes` is empty.
 */
export function computeFitBounds(
  boxes: readonly Box2D[],
  innerSepCm: number
): FitBoundsResult | null {
  if (boxes.length === 0) return null;
  const sep = Number.isFinite(innerSepCm) ? Math.max(0, innerSepCm) : 0;
  let minX = boxes[0].minX;
  let minY = boxes[0].minY;
  let maxX = boxes[0].maxX;
  let maxY = boxes[0].maxY;
  for (let i = 1; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  minX -= sep;
  minY -= sep;
  maxX += sep;
  maxY += sep;
  return {
    minX,
    minY,
    maxX,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    width: maxX - minX,
    height: maxY - minY,
  };
}

// ---------------------------------------------------------------------------
// 4. Live curve intersections (analytic + adaptive De Casteljau)
// ---------------------------------------------------------------------------

function normalizeAngle0To2Pi(rad: number): number {
  const tau = 2 * Math.PI;
  const m = rad % tau;
  return m < 0 ? m + tau : m;
}

function isAngleOnArc(angleRad: number, startRad: number, endRad: number, tolRad = 1e-6): boolean {
  const sweep = endRad - startRad;
  if (Math.abs(sweep) >= 2 * Math.PI - tolRad) return true;
  if (sweep >= 0) {
    const delta = normalizeAngle0To2Pi(angleRad - startRad);
    return delta <= sweep + tolRad || delta >= 2 * Math.PI - tolRad;
  }
  const delta = normalizeAngle0To2Pi(startRad - angleRad);
  return delta <= -sweep + tolRad || delta >= 2 * Math.PI - tolRad;
}

function intersectLineLine(l1: LineCurve2D, l2: LineCurve2D, tol: number): Point2D[] {
  const rX = l1.b.x - l1.a.x;
  const rY = l1.b.y - l1.a.y;
  const sX = l2.b.x - l2.a.x;
  const sY = l2.b.y - l2.a.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < EPS) return [];
  const qpX = l2.a.x - l1.a.x;
  const qpY = l2.a.y - l1.a.y;
  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;
  const len1 = Math.hypot(rX, rY);
  const len2 = Math.hypot(sX, sY);
  const tTol = len1 > EPS ? tol / len1 : 1e-6;
  const uTol = len2 > EPS ? tol / len2 : 1e-6;
  if (t >= -tTol && t <= 1 + tTol && u >= -uTol && u <= 1 + uTol) {
    const tc = Math.max(0, Math.min(1, t));
    return [{ x: l1.a.x + tc * rX, y: l1.a.y + tc * rY }];
  }
  return [];
}

function worldToUnitEllipse(
  pt: Point2D,
  center: Point2D,
  rx: number,
  ry: number,
  rotRad: number
): Point2D {
  const dx = pt.x - center.x;
  const dy = pt.y - center.y;
  const cosR = Math.cos(-rotRad);
  const sinR = Math.sin(-rotRad);
  return {
    x: (dx * cosR - dy * sinR) / rx,
    y: (dx * sinR + dy * cosR) / ry,
  };
}

function intersectLineEllipseOrArc(
  line: LineCurve2D,
  center: Point2D,
  rx: number,
  ry: number,
  rotRad: number,
  arcRange: { start: number; end: number } | null,
  tol: number
): Point2D[] {
  if (rx <= EPS || ry <= EPS) return [];
  const u0 = worldToUnitEllipse(line.a, center, rx, ry, rotRad);
  const u1 = worldToUnitEllipse(line.b, center, rx, ry, rotRad);
  const dX = u1.x - u0.x;
  const dY = u1.y - u0.y;
  const A = dX * dX + dY * dY;
  if (A < EPS) return [];
  const B = 2 * (u0.x * dX + u0.y * dY);
  const C = u0.x * u0.x + u0.y * u0.y - 1;
  const disc = B * B - 4 * A * C;
  const maxR = Math.max(rx, ry);
  const discTol = (tol / maxR) * 4 * A;
  if (disc < -discTol) return [];
  const sqrtD = disc > 0 ? Math.sqrt(disc) : 0;
  const tangentTol = Math.max(1e-12 * A * A, discTol);
  const ts = disc <= tangentTol ? [-B / (2 * A)] : [(-B - sqrtD) / (2 * A), (-B + sqrtD) / (2 * A)];
  const lineLen = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
  const tTol = lineLen > EPS ? tol / lineLen : 1e-6;
  const hits: Point2D[] = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    if (t < -tTol || t > 1 + tTol) continue;
    if (arcRange) {
      const ux = u0.x + t * dX;
      const uy = u0.y + t * dY;
      const ang = Math.atan2(uy, ux);
      if (!isAngleOnArc(ang, arcRange.start, arcRange.end)) continue;
    }
    const tc = Math.max(0, Math.min(1, t));
    hits.push({
      x: line.a.x + tc * (line.b.x - line.a.x),
      y: line.a.y + tc * (line.b.y - line.a.y),
    });
  }
  return hits;
}

function intersectCircleCircle(c1: CircleCurve2D, c2: CircleCurve2D, tol: number): Point2D[] {
  const dx = c2.center.x - c1.center.x;
  const dy = c2.center.y - c1.center.y;
  const d = Math.hypot(dx, dy);
  if (d < EPS) return []; // concentric or coincident
  if (d > c1.radius + c2.radius + tol) return [];
  if (d < Math.abs(c1.radius - c2.radius) - tol) return [];
  const a = (c1.radius * c1.radius - c2.radius * c2.radius + d * d) / (2 * d);
  const hSq = c1.radius * c1.radius - a * a;
  const h = hSq > 0 ? Math.sqrt(hSq) : 0;
  const xm = c1.center.x + (a * dx) / d;
  const ym = c1.center.y + (a * dy) / d;
  if (h <= tol * 0.5) {
    return [{ x: xm, y: ym }];
  }
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  return [
    { x: xm + rx, y: ym + ry },
    { x: xm - rx, y: ym - ry },
  ];
}

interface RawCubic {
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
}

function evalCubic(c: RawCubic, t: number): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const b0 = mt2 * mt;
  const b1 = 3 * mt2 * t;
  const b2 = 3 * mt * t2;
  const b3 = t2 * t;
  return {
    x: b0 * c.p0.x + b1 * c.p1.x + b2 * c.p2.x + b3 * c.p3.x,
    y: b0 * c.p0.y + b1 * c.p1.y + b2 * c.p2.y + b3 * c.p3.y,
  };
}

function evalCubicDeriv(c: RawCubic, t: number): Point2D {
  const mt = 1 - t;
  const a = 3 * mt * mt;
  const b = 6 * mt * t;
  const d = 3 * t * t;
  return {
    x: a * (c.p1.x - c.p0.x) + b * (c.p2.x - c.p1.x) + d * (c.p3.x - c.p2.x),
    y: a * (c.p1.y - c.p0.y) + b * (c.p2.y - c.p1.y) + d * (c.p3.y - c.p2.y),
  };
}

function splitCubicHalf(c: RawCubic): [RawCubic, RawCubic] {
  const m01 = { x: (c.p0.x + c.p1.x) * 0.5, y: (c.p0.y + c.p1.y) * 0.5 };
  const m12 = { x: (c.p1.x + c.p2.x) * 0.5, y: (c.p1.y + c.p2.y) * 0.5 };
  const m23 = { x: (c.p2.x + c.p3.x) * 0.5, y: (c.p2.y + c.p3.y) * 0.5 };
  const m012 = { x: (m01.x + m12.x) * 0.5, y: (m01.y + m12.y) * 0.5 };
  const m123 = { x: (m12.x + m23.x) * 0.5, y: (m12.y + m23.y) * 0.5 };
  const mid = { x: (m012.x + m123.x) * 0.5, y: (m012.y + m123.y) * 0.5 };
  return [
    { p0: c.p0, p1: m01, p2: m012, p3: mid },
    { p0: mid, p1: m123, p2: m23, p3: c.p3 },
  ];
}

function cubicBounds(c: RawCubic): Box2D {
  return {
    minX: Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x),
    minY: Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y),
    maxX: Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x),
    maxY: Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y),
  };
}

function boxesOverlap(a: Box2D, b: Box2D, pad: number): boolean {
  return (
    a.maxX + pad >= b.minX &&
    b.maxX + pad >= a.minX &&
    a.maxY + pad >= b.minY &&
    b.maxY + pad >= a.minY
  );
}

/**
 * Converts an ellipse or arc into piecewise cubic Bezier segments with step `<= PI/4`
 * (radial accuracy better than `4e-6 * radius`).
 */
function arcToCubics(
  center: Point2D,
  rx: number,
  ry: number,
  rotRad: number,
  startRad: number,
  endRad: number
): RawCubic[] {
  const sweep = endRad - startRad;
  if (Math.abs(sweep) < EPS || rx <= EPS || ry <= EPS) return [];
  const segCount = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 4)));
  const step = sweep / segCount;
  const k = Math.abs(step) === Math.PI / 4 ? KAPPA_EIGHTH_CIRCLE : (4 / 3) * Math.tan(Math.abs(step) / 4);
  const kSigned = step >= 0 ? k : -k;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  const mapPt = (theta: number): Point2D => {
    const ex = rx * Math.cos(theta);
    const ey = ry * Math.sin(theta);
    return {
      x: center.x + ex * cosR - ey * sinR,
      y: center.y + ex * sinR + ey * cosR,
    };
  };
  const mapTan = (theta: number): Point2D => {
    const tx = -rx * Math.sin(theta);
    const ty = ry * Math.cos(theta);
    return {
      x: tx * cosR - ty * sinR,
      y: tx * sinR + ty * cosR,
    };
  };

  const out: RawCubic[] = [];
  for (let i = 0; i < segCount; i++) {
    const a0 = startRad + i * step;
    const a1 = startRad + (i + 1) * step;
    const p0 = mapPt(a0);
    const p3 = mapPt(a1);
    const t0 = mapTan(a0);
    const t1 = mapTan(a1);
    out.push({
      p0,
      p1: { x: p0.x + kSigned * t0.x, y: p0.y + kSigned * t0.y },
      p2: { x: p3.x - kSigned * t1.x, y: p3.y - kSigned * t1.y },
      p3,
    });
  }
  return out;
}

function curveToCubics(c: Curve2D): RawCubic[] {
  switch (c.kind) {
    case 'cubic':
      return [{ p0: c.p0, p1: c.p1, p2: c.p2, p3: c.p3 }];
    case 'circle':
      return arcToCubics(c.center, c.radius, c.radius, 0, 0, 2 * Math.PI);
    case 'ellipse':
      return arcToCubics(c.center, c.rx, c.ry, c.rotationRad ?? 0, 0, 2 * Math.PI);
    case 'arc':
      return arcToCubics(
        c.center,
        c.rx,
        c.ry,
        c.rotationRad ?? 0,
        c.startAngleRad,
        c.endAngleRad
      );
    case 'line':
      return [
        {
          p0: c.a,
          p1: { x: c.a.x + (c.b.x - c.a.x) / 3, y: c.a.y + (c.b.y - c.a.y) / 3 },
          p2: { x: c.a.x + (2 * (c.b.x - c.a.x)) / 3, y: c.a.y + (2 * (c.b.y - c.a.y)) / 3 },
          p3: c.b,
        },
      ];
  }
}

function intersectCubicLine(cubic: RawCubic, line: LineCurve2D, tol: number): Point2D[] {
  const lx = line.b.x - line.a.x;
  const ly = line.b.y - line.a.y;
  const lineLen = Math.hypot(lx, ly);
  if (lineLen < EPS) return [];
  const ux = lx / lineLen;
  const uy = ly / lineLen;

  const project = (pt: Point2D): { s: number; d: number } => {
    const dx = pt.x - line.a.x;
    const dy = pt.y - line.a.y;
    return {
      s: dx * ux + dy * uy,
      d: -dx * uy + dy * ux,
    };
  };

  const hits: Point2D[] = [];
  let work = 0;

  const stack: Array<{ c: RawCubic; t0: number; t1: number; depth: number }> = [
    { c: cubic, t0: 0, t1: 1, depth: 0 },
  ];

  while (stack.length > 0 && hits.length < MAX_INTERSECTION_HITS && work < MAX_SUBDIV_WORK) {
    work++;
    const item = stack.pop()!;
    const p0 = project(item.c.p0);
    const p1 = project(item.c.p1);
    const p2 = project(item.c.p2);
    const p3 = project(item.c.p3);

    const minD = Math.min(p0.d, p1.d, p2.d, p3.d);
    const maxD = Math.max(p0.d, p1.d, p2.d, p3.d);
    const minS = Math.min(p0.s, p1.s, p2.s, p3.s);
    const maxS = Math.max(p0.s, p1.s, p2.s, p3.s);

    const pad = tol * 0.5;
    if (maxD < -pad || minD > pad) continue;
    if (maxS < -tol || minS > lineLen + tol) continue;

    const span = Math.max(maxD - minD, maxS - minS);
    if (item.depth >= MAX_DECASTELJAU_DEPTH_LINE || span <= tol * 0.5) {
      // Bisection/secant polish of signed distance `d(t) = 0` inside `[t0, t1]`.
      let t = (item.t0 + item.t1) * 0.5;
      for (let k = 0; k < 6; k++) {
        const pt = evalCubic(cubic, t);
        const dt = evalCubicDeriv(cubic, t);
        const f = -(pt.x - line.a.x) * uy + (pt.y - line.a.y) * ux;
        const df = -dt.x * uy + dt.y * ux;
        if (Math.abs(df) < EPS) break;
        const nextT = Math.max(item.t0, Math.min(item.t1, t - f / df));
        if (Math.abs(nextT - t) < 1e-10) {
          t = nextT;
          break;
        }
        t = nextT;
      }
      const pt = evalCubic(cubic, t);
      const pr = project(pt);
      if (Math.abs(pr.d) <= tol * 2 && pr.s >= -tol && pr.s <= lineLen + tol) {
        hits.push(pt);
      }
      continue;
    }

    const [left, right] = splitCubicHalf(item.c);
    const midT = (item.t0 + item.t1) * 0.5;
    stack.push({ c: right, t0: midT, t1: item.t1, depth: item.depth + 1 });
    stack.push({ c: left, t0: item.t0, t1: midT, depth: item.depth + 1 });
  }

  return hits;
}

function refineCubicCubicHit(
  c1: RawCubic,
  c2: RawCubic,
  t0: number,
  t1: number,
  u0: number,
  u1: number,
  tol: number
): Point2D | null {
  let t = (t0 + t1) * 0.5;
  let u = (u0 + u1) * 0.5;
  for (let k = 0; k < 8; k++) {
    const p1 = evalCubic(c1, t);
    const p2 = evalCubic(c2, u);
    const fx = p1.x - p2.x;
    const fy = p1.y - p2.y;
    if (Math.hypot(fx, fy) <= tol * 0.05) {
      return { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
    }
    const d1 = evalCubicDeriv(c1, t);
    const d2 = evalCubicDeriv(c2, u);
    // Jacobian J = [d1, -d2]
    const det = d1.x * -d2.y - d1.y * -d2.x;
    if (Math.abs(det) < EPS) break;
    const dt = (fx * -d2.y - fy * -d2.x) / det;
    const du = (d1.x * fy - d1.y * fx) / det;
    const nextT = Math.max(t0, Math.min(t1, t - dt));
    const nextU = Math.max(u0, Math.min(u1, u - du));
    if (Math.abs(nextT - t) < 1e-10 && Math.abs(nextU - u) < 1e-10) {
      t = nextT;
      u = nextU;
      break;
    }
    t = nextT;
    u = nextU;
  }
  const p1 = evalCubic(c1, t);
  const p2 = evalCubic(c2, u);
  if (Math.hypot(p1.x - p2.x, p1.y - p2.y) <= tol * 2) {
    return { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  }
  return null;
}

function intersectCubicCubic(orig1: RawCubic, orig2: RawCubic, tol: number): Point2D[] {
  const hits: Point2D[] = [];
  let work = 0;
  const pad = tol * 0.5;
  const leafDiag = tol * 0.5;

  const stack: Array<{
    a: RawCubic;
    b: RawCubic;
    t0: number;
    t1: number;
    u0: number;
    u1: number;
    depth: number;
  }> = [{ a: orig1, b: orig2, t0: 0, t1: 1, u0: 0, u1: 1, depth: 0 }];

  while (stack.length > 0 && hits.length < MAX_INTERSECTION_HITS && work < MAX_SUBDIV_WORK) {
    work++;
    const item = stack.pop()!;
    const ba = cubicBounds(item.a);
    const bb = cubicBounds(item.b);
    if (!boxesOverlap(ba, bb, pad)) continue;

    const diagA = Math.hypot(ba.maxX - ba.minX, ba.maxY - ba.minY);
    const diagB = Math.hypot(bb.maxX - bb.minX, bb.maxY - bb.minY);

    if (item.depth >= MAX_DECASTELJAU_DEPTH_CUBIC || (diagA <= leafDiag && diagB <= leafDiag)) {
      const refined = refineCubicCubicHit(
        orig1,
        orig2,
        item.t0,
        item.t1,
        item.u0,
        item.u1,
        tol
      );
      if (refined) {
        hits.push(refined);
      } else {
        // Fallback midpoint verification for nearly tangent crossings (avoids near-miss phantoms).
        const tm = (item.t0 + item.t1) * 0.5;
        const um = (item.u0 + item.u1) * 0.5;
        const pm1 = evalCubic(orig1, tm);
        const pm2 = evalCubic(orig2, um);
        if (Math.hypot(pm1.x - pm2.x, pm1.y - pm2.y) <= tol * 2) {
          hits.push({ x: (pm1.x + pm2.x) * 0.5, y: (pm1.y + pm2.y) * 0.5 });
        }
      }
      continue;
    }

    if (diagA >= diagB) {
      const [a0, a1] = splitCubicHalf(item.a);
      const mt = (item.t0 + item.t1) * 0.5;
      stack.push({ a: a1, b: item.b, t0: mt, t1: item.t1, u0: item.u0, u1: item.u1, depth: item.depth + 1 });
      stack.push({ a: a0, b: item.b, t0: item.t0, t1: mt, u0: item.u0, u1: item.u1, depth: item.depth + 1 });
    } else {
      const [b0, b1] = splitCubicHalf(item.b);
      const mu = (item.u0 + item.u1) * 0.5;
      stack.push({ a: item.a, b: b1, t0: item.t0, t1: item.t1, u0: mu, u1: item.u1, depth: item.depth + 1 });
      stack.push({ a: item.a, b: b0, t0: item.t0, t1: item.t1, u0: item.u0, u1: mu, depth: item.depth + 1 });
    }
  }

  return hits;
}

function dedupeAndSortHits(raw: readonly Point2D[], dedupeDist: number): Point2D[] {
  const unique: Point2D[] = [];
  for (let i = 0; i < raw.length; i++) {
    const pt = raw[i];
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    let dup = false;
    for (let j = 0; j < unique.length; j++) {
      if (Math.hypot(pt.x - unique[j].x, pt.y - unique[j].y) <= dedupeDist) {
        dup = true;
        break;
      }
    }
    if (!dup) {
      unique.push(pt);
      if (unique.length >= MAX_INTERSECTION_HITS) break;
    }
  }
  unique.sort((a, b) => (Math.abs(a.x - b.x) > dedupeDist ? a.x - b.x : a.y - b.y));
  return unique;
}

/**
 * Computes live 2D intersections between two curves (`line`, `circle`, `ellipse`, `arc`, `cubic`).
 * Uses exact analytic formulas for Line–Line, Line–Circle/Ellipse/Arc, and Circle–Circle,
 * and adaptive De Casteljau subdivision for Cubic–Line and Cubic–Cubic (deduplicated, `<= 64` hits).
 */
export function intersectCurves(c1: Curve2D, c2: Curve2D, tolCm = 1e-4): Point2D[] {
  const tol = Number.isFinite(tolCm) && tolCm > 0 ? Math.max(tolCm, 1e-7) : 1e-4;
  let raw: Point2D[] = [];

  if (c1.kind === 'line' && c2.kind === 'line') {
    raw = intersectLineLine(c1, c2, tol);
  } else if (c1.kind === 'line' && c2.kind === 'circle') {
    raw = intersectLineEllipseOrArc(c1, c2.center, c2.radius, c2.radius, 0, null, tol);
  } else if (c1.kind === 'circle' && c2.kind === 'line') {
    raw = intersectLineEllipseOrArc(c2, c1.center, c1.radius, c1.radius, 0, null, tol);
  } else if (c1.kind === 'line' && c2.kind === 'ellipse') {
    raw = intersectLineEllipseOrArc(c1, c2.center, c2.rx, c2.ry, c2.rotationRad ?? 0, null, tol);
  } else if (c1.kind === 'ellipse' && c2.kind === 'line') {
    raw = intersectLineEllipseOrArc(c2, c1.center, c1.rx, c1.ry, c1.rotationRad ?? 0, null, tol);
  } else if (c1.kind === 'line' && c2.kind === 'arc') {
    raw = intersectLineEllipseOrArc(
      c1,
      c2.center,
      c2.rx,
      c2.ry,
      c2.rotationRad ?? 0,
      { start: c2.startAngleRad, end: c2.endAngleRad },
      tol
    );
  } else if (c1.kind === 'arc' && c2.kind === 'line') {
    raw = intersectLineEllipseOrArc(
      c2,
      c1.center,
      c1.rx,
      c1.ry,
      c1.rotationRad ?? 0,
      { start: c1.startAngleRad, end: c1.endAngleRad },
      tol
    );
  } else if (c1.kind === 'circle' && c2.kind === 'circle') {
    raw = intersectCircleCircle(c1, c2, tol);
  } else if (c1.kind === 'cubic' && c2.kind === 'line') {
    raw = intersectCubicLine(c1, c2, tol);
  } else if (c1.kind === 'line' && c2.kind === 'cubic') {
    raw = intersectCubicLine(c2, c1, tol);
  } else {
    const cubics1 = curveToCubics(c1);
    const cubics2 = curveToCubics(c2);
    for (let i = 0; i < cubics1.length && raw.length < MAX_INTERSECTION_HITS * 4; i++) {
      for (let j = 0; j < cubics2.length && raw.length < MAX_INTERSECTION_HITS * 4; j++) {
        const pairHits = intersectCubicCubic(cubics1[i], cubics2[j], tol);
        for (let k = 0; k < pairHits.length; k++) {
          raw.push(pairHits[k]);
        }
      }
    }
  }

  return dedupeAndSortHits(raw, Math.max(tol * 4, 2e-4));
}

// ---------------------------------------------------------------------------
// 5. Geometric construction planners (`intersections`, `through`, `angles`, `calc`)
// ---------------------------------------------------------------------------

/**
 * Inserts a clean `\path[name intersections={of=<pathA> and <pathB>, by={...}}];` statement.
 */
export function planConstructPathIntersections(
  source: string,
  pathA: string,
  pathB: string,
  byNames: readonly string[],
  sortBy?: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const errA = validateNodeIdentifier(pathA, 'pathA');
  if (errA) return failPatch(source, errA, expectedDigest);
  const errB = validateNodeIdentifier(pathB, 'pathB');
  if (errB) return failPatch(source, errB, expectedDigest);

  if (!Array.isArray(byNames) || byNames.length === 0 || byNames.length > MAX_INTERSECTION_HITS) {
    return failPatch(
      source,
      `Список имён пересечений byNames должен содержать от 1 до ${MAX_INTERSECTION_HITS} элементов.`,
      expectedDigest
    );
  }
  const cleanBy: string[] = [];
  for (let i = 0; i < byNames.length; i++) {
    const err = validateNodeIdentifier(byNames[i], `byNames[${i}]`);
    if (err) return failPatch(source, err, expectedDigest);
    cleanBy.push(byNames[i].trim());
  }

  const args: string[] = [`of=${pathA.trim()} and ${pathB.trim()}`, `by={${cleanBy.join(', ')}}`];
  if (sortBy !== undefined && sortBy.trim().length > 0) {
    const sortErr = validateNodeIdentifier(sortBy, 'sortBy');
    if (sortErr) return failPatch(source, sortErr, expectedDigest);
    args.push(`sort by=${sortBy.trim()}`);
  }

  const stmt = `\\path[name intersections={${args.join(', ')}}];`;
  return insertStatementIntoLastClosedPicture(
    source,
    stmt,
    'Вставка вычисления пересечений путей (name intersections)',
    expectedDigest
  );
}

/**
 * Inserts a clean TikZ `through` circle `\node[draw, circle through=<through>] (<name>) at <center> {};`.
 */
export function planInsertCircleThrough(
  source: string,
  centerCoord: string,
  throughCoord: string,
  name?: string,
  opts?: string | readonly string[],
  expectedDigest?: string
): MultiSpanPatchResult {
  const center = validateAndWrapCoordRef(centerCoord, 'centerCoord');
  if (!center.ok) return failPatch(source, center.errorRu, expectedDigest);
  const through = validateAndWrapCoordRef(throughCoord, 'throughCoord');
  if (!through.ok) return failPatch(source, through.errorRu, expectedDigest);

  if (name !== undefined) {
    const nameErr = validateNodeIdentifier(name, 'Имя окружности');
    if (nameErr) return failPatch(source, nameErr, expectedDigest);
  }

  const optList: string[] = [];
  let hasDrawOrFill = false;
  const rawOpts = typeof opts === 'string' ? [opts] : opts ?? [];
  for (let i = 0; i < rawOpts.length; i++) {
    const err = validateCleanTexFragment(rawOpts[i], `opts[${i}]`);
    if (err) return failPatch(source, err, expectedDigest);
    const trimmed = rawOpts[i].trim();
    if (!trimmed) continue;
    if (/\b(draw|fill|filldraw)\b/.test(trimmed)) {
      hasDrawOrFill = true;
    }
    optList.push(trimmed);
  }
  if (!hasDrawOrFill) {
    optList.unshift('draw');
  }
  optList.push(`circle through=${through.wrapped}`);

  const namePart = name ? ` (${name.trim()})` : '';
  const stmt = `\\node[${optList.join(', ')}]${namePart} at ${center.wrapped} {};`;
  return insertStatementIntoLastClosedPicture(
    source,
    stmt,
    'Вставка окружности через точку (circle through)',
    expectedDigest
  );
}

/**
 * Inserts a clean TikZ `angles` / `quotes` `\pic` marker strictly inside the last closed `tikzpicture`.
 */
export function planInsertAnglePic(
  source: string,
  spec: InsertAnglePicSpec,
  expectedDigest?: string
): MultiSpanPatchResult {
  const errA = validateNodeIdentifier(spec.rayA, 'rayA');
  if (errA) return failPatch(source, errA, expectedDigest);
  const errO = validateNodeIdentifier(spec.vertexO, 'vertexO');
  if (errO) return failPatch(source, errO, expectedDigest);
  const errB = validateNodeIdentifier(spec.rayB, 'rayB');
  if (errB) return failPatch(source, errB, expectedDigest);

  const opts: string[] = ['draw'];

  if (spec.labelTex !== undefined && spec.labelTex.length > 0) {
    const labelErr = validateCleanTexFragment(spec.labelTex, 'labelTex');
    if (labelErr) return failPatch(source, labelErr, expectedDigest);
    if (spec.labelTex.includes('"')) {
      return failPatch(source, 'labelTex не должен содержать двойную кавычку \'"\'.', expectedDigest);
    }
    opts.push(`"${spec.labelTex}"`);
  }

  if (spec.radius !== undefined && spec.radius.trim().length > 0) {
    const radErr = validateCleanTexFragment(spec.radius, 'radius');
    if (radErr) return failPatch(source, radErr, expectedDigest);
    opts.push(`angle radius=${spec.radius.trim()}`);
  }

  if (spec.eccentricity !== undefined) {
    const eccStr =
      typeof spec.eccentricity === 'number'
        ? (() => {
            if (!Number.isFinite(spec.eccentricity) || spec.eccentricity < 0) return null;
            return formatNum(spec.eccentricity);
          })()
        : spec.eccentricity.trim();
    if (eccStr === null) {
      return failPatch(source, 'eccentricity должен быть конечным числом >= 0.', expectedDigest);
    }
    if (eccStr.length > 0) {
      const eccErr = validateCleanTexFragment(eccStr, 'eccentricity');
      if (eccErr) return failPatch(source, eccErr, expectedDigest);
      opts.push(`angle eccentricity=${eccStr}`);
    }
  }

  if (spec.extraOpts) {
    for (let i = 0; i < spec.extraOpts.length; i++) {
      const err = validateCleanTexFragment(spec.extraOpts[i], `extraOpts[${i}]`);
      if (err) return failPatch(source, err, expectedDigest);
      const trimmed = spec.extraOpts[i].trim();
      if (trimmed) opts.push(trimmed);
    }
  }

  const picType = spec.rightAngle ? 'right angle' : 'angle';
  const stmt = `\\pic[${opts.join(', ')}] {${picType} = ${spec.rayA.trim()}--${spec.vertexO.trim()}--${spec.rayB.trim()}};`;
  return insertStatementIntoLastClosedPicture(
    source,
    stmt,
    'Вставка маркера угла (angles/quotes \\pic)',
    expectedDigest
  );
}

/**
 * Inserts a clean TikZ `calc` perpendicular-foot coordinate projection:
 * `\coordinate (<footName>) at ($<segA>!<pointCoord>!<segB>$);`.
 */
export function planInsertPerpendicularFoot(
  source: string,
  spec: InsertPerpendicularFootSpec,
  expectedDigest?: string
): MultiSpanPatchResult {
  const footErr = validateNodeIdentifier(spec.footName, 'footName');
  if (footErr) return failPatch(source, footErr, expectedDigest);
  const pt = validateAndWrapCoordRef(spec.pointCoord, 'pointCoord');
  if (!pt.ok) return failPatch(source, pt.errorRu, expectedDigest);
  const segA = validateAndWrapCoordRef(spec.segA, 'segA');
  if (!segA.ok) return failPatch(source, segA.errorRu, expectedDigest);
  const segB = validateAndWrapCoordRef(spec.segB, 'segB');
  if (!segB.ok) return failPatch(source, segB.errorRu, expectedDigest);

  const stmt = `\\coordinate (${spec.footName.trim()}) at ($${segA.wrapped}!${pt.wrapped}!${segB.wrapped}$);`;
  return insertStatementIntoLastClosedPicture(
    source,
    stmt,
    'Вставка основания перпендикуляра (calc projection)',
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 6. Russian babel + TikZ quotes diagnostic
// ---------------------------------------------------------------------------

function listContainsToken(rawList: string, token: string): boolean {
  const parts = rawList.split(',');
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].trim().toLowerCase() === token) return true;
  }
  return false;
}

/**
 * Detects when a document uses Russian `babel` together with TikZ `quotes` syntax
 * (e.g. `\pic["$\alpha$"...]`) without loading `\usetikzlibrary{...,babel,...}`.
 * Masks `%` comments, `\verb`, and verbatim environments.
 */
export function detectQuotesBabelWarning(source: string): QuotesBabelWarning {
  const len = source.length;
  const lineStarts = computeLineStarts(source);
  let hasRussianBabel = false;
  let hasAnyBabelPkg = false;
  let docClassHasRussian = false;
  let hasBabelLibrary = false;
  let firstPicQuoteLine = 0;

  let p = 0;
  while (p < len) {
    const ch = source.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(source, p, len);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(source, p, len);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(source, p, len);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      const cw = readControlWord(source, p, len);
      if (cw) {
        if (cw.name === '\\documentclass') {
          let cur = skipWsAndComments(source, cw.end, len);
          if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
            const close = findMatchingBracket(source, cur, len);
            if (close !== -1) {
              if (listContainsToken(source.slice(cur + 1, close - 1), 'russian')) {
                docClassHasRussian = true;
              }
              cur = close;
            }
          }
          p = cur;
          continue;
        }
        if (cw.name === '\\usepackage') {
          let cur = skipWsAndComments(source, cw.end, len);
          let opts = '';
          if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
            const close = findMatchingBracket(source, cur, len);
            if (close !== -1) {
              opts = source.slice(cur + 1, close - 1);
              cur = skipWsAndComments(source, close, len);
            }
          }
          if (cur < len && source.charCodeAt(cur) === CC_LBRACE) {
            const close = findMatchingBrace(source, cur, len);
            if (close !== -1) {
              const pkg = source.slice(cur + 1, close - 1);
              if (listContainsToken(pkg, 'babel')) {
                hasAnyBabelPkg = true;
                if (listContainsToken(opts, 'russian')) {
                  hasRussianBabel = true;
                }
              }
              p = close;
              continue;
            }
          }
          p = cur;
          continue;
        }
        if (cw.name === '\\babelprovide' || cw.name === '\\selectlanguage') {
          let cur = skipWsAndComments(source, cw.end, len);
          if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
            const close = findMatchingBracket(source, cur, len);
            if (close !== -1) {
              cur = skipWsAndComments(source, close, len);
            }
          }
          if (cur < len && source.charCodeAt(cur) === CC_LBRACE) {
            const close = findMatchingBrace(source, cur, len);
            if (close !== -1) {
              if (source.slice(cur + 1, close - 1).trim().toLowerCase() === 'russian') {
                hasRussianBabel = true;
              }
              p = close;
              continue;
            }
          }
          p = cur;
          continue;
        }
        if (cw.name === '\\usetikzlibrary') {
          const cur = skipWsAndComments(source, cw.end, len);
          if (cur < len && source.charCodeAt(cur) === CC_LBRACE) {
            const close = findMatchingBrace(source, cur, len);
            if (close !== -1) {
              if (listContainsToken(source.slice(cur + 1, close - 1), 'babel')) {
                hasBabelLibrary = true;
              }
              p = close;
              continue;
            }
          }
          p = cur;
          continue;
        }
        if (cw.name === '\\pic' && firstPicQuoteLine === 0) {
          const cur = skipWsAndComments(source, cw.end, len);
          if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
            const close = findMatchingBracket(source, cur, len);
            if (close !== -1) {
              const entries = parsePgfKeysAst(source.slice(cur + 1, close - 1), cur + 1);
              for (let i = 0; i < entries.length; i++) {
                const key = entries[i].keyRaw.trimStart();
                if (key.length > 0 && key.charCodeAt(0) === CC_DQUOTE) {
                  firstPicQuoteLine = offsetToLine(lineStarts, entries[i].keyStart);
                  break;
                }
              }
              if (firstPicQuoteLine === 0) {
                // Fallback scan for top-level `"` inside `\pic[...]` options (respecting braces/escapes).
                let bDepth = 0;
                for (let k = cur + 1; k < close - 1; k++) {
                  const kc = source.charCodeAt(k);
                  if (kc === CC_PERCENT) {
                    k = skipLineComment(source, k, close - 1);
                    continue;
                  }
                  if (kc === CC_BACKSLASH && k + 1 < close - 1) {
                    k++;
                    continue;
                  }
                  if (kc === CC_LBRACE) bDepth++;
                  else if (kc === CC_RBRACE && bDepth > 0) bDepth--;
                  else if (bDepth === 0 && kc === CC_DQUOTE) {
                    firstPicQuoteLine = offsetToLine(lineStarts, k);
                    break;
                  }
                }
              }
              p = close;
              continue;
            }
          }
        }
        p = cw.end;
        continue;
      }
      if (p + 1 < len && !isAsciiLetter(source.charCodeAt(p + 1))) {
        p += 2;
        continue;
      }
    }
    if (
      firstPicQuoteLine === 0 &&
      source.charCodeAt(p) === 112 /* 'p' */ &&
      (p === 0 || !isAsciiLetter(source.charCodeAt(p - 1))) &&
      startsWithAt(source, p, len, 'pic') &&
      (p + 3 >= len || !isAsciiLetter(source.charCodeAt(p + 3)))
    ) {
      const cur = skipWsAndComments(source, p + 3, len);
      if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
        const close = findMatchingBracket(source, cur, len);
        if (close !== -1) {
          let bDepth = 0;
          for (let k = cur + 1; k < close - 1; k++) {
            const kc = source.charCodeAt(k);
            if (kc === CC_PERCENT) {
              k = skipLineComment(source, k, close - 1);
              continue;
            }
            if (kc === CC_BACKSLASH && k + 1 < close - 1) {
              k++;
              continue;
            }
            if (kc === CC_LBRACE) bDepth++;
            else if (kc === CC_RBRACE && bDepth > 0) bDepth--;
            else if (bDepth === 0 && kc === CC_DQUOTE) {
              firstPicQuoteLine = offsetToLine(lineStarts, k);
              break;
            }
          }
          p = close;
          continue;
        }
      }
    }
    p++;
  }

  const effectiveRussianBabel = hasRussianBabel || (hasAnyBabelPkg && docClassHasRussian);
  const missing = effectiveRussianBabel && firstPicQuoteLine > 0 && !hasBabelLibrary;
  return {
    missing,
    lineNumber: missing ? firstPicQuoteLine : 0,
  };
}
