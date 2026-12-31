/**
 * Clean-TikZ CST bridge eliminating the legacy `% tikzarium:n1:` split-brain defect (TS-1).
 *
 * - `parseCleanPrimitivesFromCst`: reads single-line and multi-line clean `\draw`/`\node`
 *   primitives directly from real TeX tokens (preserving exact UTF-16 spans and flags).
 * - `reconcileLegacyN1WithTeX`: whenever a legacy `% tikzarium:n1:` line was edited manually
 *   in the text editor, real TeX coordinates/options/content override stale hex JSON values.
 */

import { LEGACY_N1_MARKER } from './model';
import {
  detectClassCToken,
  findMatchingBrace,
  findMatchingBracket,
  findMatchingParen,
  hasInlineNodeInPath,
  skipLineComment,
  skipWsAndComments,
  startsWithAt,
} from './lexer';
import { findStatementById, parseTikzCst } from './parser';
import { applyMultiSpanCheckedPatch } from './multiSpanPatch';
import { parsePgfKeysAst, patchPgfKeyInBracket } from './pgfkeysCascade';
import type { MultiSpanPatchResult } from './multiSpanPatch';
import type { TikzStatement } from './model';

export type CleanPrimitiveTool = 'line' | 'arrow' | 'rectangle' | 'circle' | 'node' | 'cubic';

export interface CleanParsedPrimitive {
  statementId: string;
  tool: CleanPrimitiveTool;
  values: Record<string, string>;
  startOffset: number;
  endOffset: number;
  lineNumber: number;
  isLegacyN1: boolean;
  rawOptions: string;
  hasInlineNode: boolean;
  nodeName?: string;
}

const CC_BACKSLASH = 92;
const CC_PERCENT = 37;
const CC_LBRACKET = 91;
const CC_LBRACE = 123;
const CC_LPAREN = 40;
const CC_SEMI = 59;

const KNOWN_LINE_STYLES: ReadonlySet<string> = new Set([
  'solid',
  'dashed',
  'dotted',
  'dash pattern',
  'densely dashed',
  'loosely dashed',
  'densely dotted',
  'loosely dotted',
  'dash dot',
]);

const KNOWN_LINE_JOINS: ReadonlySet<string> = new Set([
  'miter',
  'round',
  'bevel',
]);

const PLAIN_ARROW_SHORTHANDS: ReadonlySet<string> = new Set([
  '->',
  '<-',
  '<->',
  '|->',
]);

const OPACITY_DECIMAL_RE = /^(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)$/;

function formatArrowTipOpt(rawTip: string | undefined, defaultTip?: string): string[] {
  const t = rawTip?.trim();
  if (t === 'none') return [];
  const eff = t || defaultTip;
  if (!eff) return [];
  if (PLAIN_ARROW_SHORTHANDS.has(eff)) return [eff];
  return [`-{${eff}}`];
}

export const TIKZ_STROKE_WIDTH_PRESETS = [
  'ultra thin',
  'very thin',
  'thin',
  'semithick',
  'thick',
  'very thick',
  'ultra thick',
] as const;
const KNOWN_STROKE_WIDTHS: ReadonlySet<string> = new Set(TIKZ_STROKE_WIDTH_PRESETS);

/** Strips unescaped `%` comments from a statement snippet while keeping line breaks/spacing. */
function stripComments(snippet: string): string {
  const chunks: string[] = [];
  let p = 0;
  let segStart = 0;
  const len = snippet.length;
  while (p < len) {
    const ch = snippet.charCodeAt(p);
    if (ch === CC_BACKSLASH) {
      p += 2;
      continue;
    }
    if (ch === CC_PERCENT) {
      if (p > segStart) chunks.push(snippet.slice(segStart, p));
      p = skipLineComment(snippet, p, len);
      segStart = p;
      continue;
    }
    p++;
  }
  if (segStart < len) chunks.push(snippet.slice(segStart));
  return chunks.join('');
}

/** Splits a `(x, y)` coordinate payload at the top-level comma (respecting braces/parens). */
function splitTopLevelCoordPair(raw: string): [string, string] | null {
  let depth = 0;
  let comma = -1;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === 40 || ch === 123 || ch === 91) depth++;
    else if (ch === 41 || ch === 125 || ch === 93) {
      if (depth > 0) depth--;
    } else if (ch === 44 && depth === 0) {
      if (comma !== -1) return null;
      comma = i;
    }
  }
  if (comma === -1) return null;
  const x = raw.slice(0, comma).trim();
  const y = raw.slice(comma + 1).trim();
  if (!x || !y) return null;
  return [x, y];
}

/** Splits TikZ option list `[...]` on top-level commas. */
function splitTopLevelOptions(rawOptions: string): string[] {
  const inner = rawOptions.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!inner.trim()) return [];
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner.charCodeAt(i);
    if (ch === 40 || ch === 123 || ch === 91) depth++;
    else if (ch === 41 || ch === 125 || ch === 93) {
      if (depth > 0) depth--;
    } else if (ch === 44 && depth === 0) {
      const token = inner.slice(start, i).trim();
      if (token) parts.push(token);
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function extractOptionValues(
  rawOptions: string,
  target: Record<string, string>,
  isNode: boolean
): { hasArrowTip: boolean; arrowTip?: string; hasUnknownOption: boolean } {
  const tokens = splitTopLevelOptions(rawOptions);
  let hasArrowTip = false;
  let arrowTip: string | undefined;
  let hasUnknownOption = false;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '|<->|') {
      target.callout = 'dim';
      continue;
    }
    if (PLAIN_ARROW_SHORTHANDS.has(tok)) {
      hasArrowTip = true;
      arrowTip = tok;
      continue;
    }
    const tipMatch = /^-\{([^}]+)\}$/.exec(tok);
    if (tipMatch) {
      hasArrowTip = true;
      arrowTip = tipMatch[1].trim();
      continue;
    }
    if (KNOWN_STROKE_WIDTHS.has(tok)) {
      target.stroke_width = tok;
      continue;
    }
    if (KNOWN_LINE_STYLES.has(tok)) {
      target.line_style = tok;
      continue;
    }
    if (tok.startsWith('draw=')) {
      target.stroke_color = tok.slice(5).trim();
      continue;
    }
    if (tok.startsWith('text=')) {
      target.stroke_color = tok.slice(5).trim();
      continue;
    }
    if (tok.startsWith('fill=')) {
      target.fill_color = tok.slice(5).trim();
      continue;
    }
    if (!isNode) {
      const pattern = /^pattern\s*=\s*([A-Za-z][A-Za-z0-9 ._-]*)$/.exec(tok);
      if (pattern) {
        target.hatch_pattern = pattern[1].trim();
        continue;
      }
      const patternColor = /^pattern color\s*=\s*([A-Za-z][A-Za-z0-9]*(?:![A-Za-z0-9.]+)*)$/.exec(tok);
      if (patternColor) {
        target.hatch_color = patternColor[1];
        continue;
      }
    }
    if (tok.startsWith('rotate=')) {
      target.rotate_deg = tok.slice(7).trim();
      continue;
    }
    if (tok.startsWith('rounded corners=')) {
      target.rounded_corners = tok.slice(16).trim();
      continue;
    }
    if (tok.startsWith('line join=')) {
      const joinVal = tok.slice(10).trim();
      if (KNOWN_LINE_JOINS.has(joinVal)) {
        target.line_join = joinVal;
        continue;
      }
    }
    if (tok.startsWith('opacity=')) {
      const rawOp = tok.slice(8).trim();
      if (OPACITY_DECIMAL_RE.test(rawOp)) {
        target.opacity = rawOp;
        continue;
      }
    }
    if (tok.startsWith('anchor=')) {
      target.anchor = tok.slice(7).trim();
      continue;
    }
    if (isNode && (tok === 'above' || tok === 'below' || tok === 'left' || tok === 'right')) {
      target.anchor = tok;
      continue;
    }
    if (!isNode && /^[a-z]+(?:!\d+(?:![a-z]+(?:\d+)?)?)?$/i.test(tok) && !tok.includes(' ')) {
      if (tok !== 'draw' && tok !== 'fill' && tok !== 'rounded' && tok !== 'sloped') {
        // Standalone xcolor keyword in `\draw[blue]` etc.
        if (
          tok === 'black' ||
          tok === 'white' ||
          tok === 'red' ||
          tok === 'green' ||
          tok === 'blue' ||
          tok === 'cyan' ||
          tok === 'magenta' ||
          tok === 'yellow' ||
          tok === 'gray' ||
          tok === 'orange' ||
          tok === 'purple' ||
          tok === 'teal' ||
          tok === 'violet' ||
          tok.includes('!')
        ) {
          target.stroke_color = tok;
          continue;
        }
      }
    }
    hasUnknownOption = true;
  }

  return { hasArrowTip, arrowTip, hasUnknownOption };
}

interface ParsedCommandResult {
  tool: CleanPrimitiveTool;
  values: Record<string, string>;
  rawOptions: string;
  hasInlineNode: boolean;
  hasUnknownOption: boolean;
  hasInternalComment: boolean;
  nodeName?: string;
}

/**
 * Parses a single clean `\draw` or `\node` statement string (single-line or multi-line).
 * Returns `null` if the statement is not one of the 6 core simple primitives.
 */
function parseSimpleCommandText(rawCommand: string): ParsedCommandResult | null {
  const stripped = stripComments(rawCommand);
  const hasInternalComment = stripped.length !== rawCommand.length;
  const clean = stripped.trim();
  const len = clean.length;
  if (len === 0) return null;
  const endsAtSemicolon = (offset: number) => skipWsAndComments(clean, offset, len) === len - 1
    && clean.charCodeAt(len - 1) === CC_SEMI;

  let p = 0;
  const values: Record<string, string> = {};
  if (startsWithAt(clean, 0, len, '\\onslide<')) {
    const gt = clean.indexOf('>', 9);
    if (gt === -1) return null;
    values.beamer_spec = clean.slice(9, gt).trim();
    p = skipWsAndComments(clean, gt + 1, len);
  }
  let isDraw = false;
  let isNode = false;
  if (startsWithAt(clean, p, len, '\\draw') && (p + 5 >= len || !/[A-Za-z]/.test(clean[p + 5]))) {
    isDraw = true;
    p += 5;
  } else if (startsWithAt(clean, p, len, '\\node') && (p + 5 >= len || !/[A-Za-z]/.test(clean[p + 5]))) {
    isNode = true;
    p += 5;
  } else {
    return null;
  }

  p = skipWsAndComments(clean, p, len);
  let rawOptions = '';
  if (p < len && clean.charCodeAt(p) === CC_LBRACKET) {
    const close = findMatchingBracket(clean, p, len);
    if (close === -1) return null;
    rawOptions = clean.slice(p, close);
    p = close;
  }

  const optMeta = extractOptionValues(rawOptions, values, isNode);

  if (isNode) {
    let nodeName: string | undefined;
    let x: string | undefined;
    let y: string | undefined;
    let body: string | undefined;

    while (p < len) {
      p = skipWsAndComments(clean, p, len);
      if (p >= len || clean.charCodeAt(p) === CC_SEMI) break;
      const ch = clean.charCodeAt(p);
      if (ch === CC_LPAREN) {
        const close = findMatchingParen(clean, p, len);
        if (close === -1) return null;
        if (!nodeName) {
          nodeName = clean.slice(p + 1, close - 1).trim();
        }
        p = close;
        continue;
      }
      if (startsWithAt(clean, p, len, 'at') && (p + 2 >= len || !/[A-Za-z0-9_]/.test(clean[p + 2]))) {
        const afterAt = skipWsAndComments(clean, p + 2, len);
        if (afterAt < len && clean.charCodeAt(afterAt) === CC_LPAREN) {
          const close = findMatchingParen(clean, afterAt, len);
          if (close === -1) return null;
          const pair = splitTopLevelCoordPair(clean.slice(afterAt + 1, close - 1));
          if (pair) {
            x = pair[0];
            y = pair[1];
          }
          p = close;
          continue;
        }
      }
      if (ch === CC_LBRACE) {
        const close = findMatchingBrace(clean, p, len);
        if (close === -1) return null;
        body = clean.slice(p + 1, close - 1);
        p = close;
        break;
      }
      p++;
    }

    if (nodeName) values.node_id = nodeName;
    if (x !== undefined) values.x = x;
    if (y !== undefined) values.y = y;
    if (body !== undefined) {
      const trimmed = body.trim();
      if (trimmed.length >= 2 && trimmed.startsWith('$') && trimmed.endsWith('$')) {
        values.mode = 'math';
        values.content = trimmed.slice(1, -1);
      } else {
        values.mode = 'text';
        values.content = body;
      }
    }

    return {
      tool: 'node',
      values,
      rawOptions,
      hasInlineNode: false,
      hasUnknownOption: optMeta.hasUnknownOption,
      hasInternalComment,
      nodeName,
    };
  }

  // `\draw` geometry parsing
  if (!isDraw) return null;
  if (optMeta.arrowTip) values.tip = optMeta.arrowTip;

  p = skipWsAndComments(clean, p, len);
  if (p >= len || clean.charCodeAt(p) !== CC_LPAREN) return null;
  const firstClose = findMatchingParen(clean, p, len);
  if (firstClose === -1) return null;
  const p1 = splitTopLevelCoordPair(clean.slice(p + 1, firstClose - 1));
  if (!p1) return null;
  p = skipWsAndComments(clean, firstClose, len);

  // 1. `\draw (cx,cy) circle [radius=r];` or `circle (r);`
  if (startsWithAt(clean, p, len, 'circle') && (p + 6 >= len || !/[A-Za-z]/.test(clean[p + 6]))) {
    values.center_x = p1[0];
    values.center_y = p1[1];
    p = skipWsAndComments(clean, p + 6, len);
    if (p < len && clean.charCodeAt(p) === CC_LBRACKET) {
      const close = findMatchingBracket(clean, p, len);
      if (close === -1) return null;
      const radMatch = /^\s*radius\s*=\s*([^,\]]+)\s*$/.exec(clean.slice(p + 1, close - 1));
      if (!radMatch || !radMatch[1].trim() || !endsAtSemicolon(close)) return null;
      values.radius = radMatch[1].trim();
    } else if (p < len && clean.charCodeAt(p) === CC_LPAREN) {
      const close = findMatchingParen(clean, p, len);
      if (close === -1) return null;
      values.radius = clean.slice(p + 1, close - 1).trim();
      if (!values.radius || !endsAtSemicolon(close)) return null;
    } else {
      return null;
    }
    return {
      tool: 'circle',
      values,
      rawOptions,
      hasInlineNode: false,
      hasUnknownOption: optMeta.hasUnknownOption,
      hasInternalComment,
    };
  }

  // 2. `\draw (x1,y1) rectangle (x2,y2);`
  if (startsWithAt(clean, p, len, 'rectangle') && (p + 9 >= len || !/[A-Za-z]/.test(clean[p + 9]))) {
    p = skipWsAndComments(clean, p + 9, len);
    if (p >= len || clean.charCodeAt(p) !== CC_LPAREN) return null;
    const secondClose = findMatchingParen(clean, p, len);
    if (secondClose === -1 || !endsAtSemicolon(secondClose)) return null;
    const p2 = splitTopLevelCoordPair(clean.slice(p + 1, secondClose - 1));
    if (!p2) return null;
    values.start_x = p1[0];
    values.start_y = p1[1];
    values.end_x = p2[0];
    values.end_y = p2[1];
    return {
      tool: 'rectangle',
      values,
      rawOptions,
      hasInlineNode: false,
      hasUnknownOption: optMeta.hasUnknownOption,
      hasInternalComment,
    };
  }

  // 3. `\draw (x1,y1) .. controls (c1x,c1y) and (c2x,c2y) .. (x2,y2);`
  if (startsWithAt(clean, p, len, '..')) {
    p = skipWsAndComments(clean, p + 2, len);
    if (!startsWithAt(clean, p, len, 'controls')) return null;
    p = skipWsAndComments(clean, p + 8, len);
    if (p >= len || clean.charCodeAt(p) !== CC_LPAREN) return null;
    const c1Close = findMatchingParen(clean, p, len);
    if (c1Close === -1) return null;
    const c1 = splitTopLevelCoordPair(clean.slice(p + 1, c1Close - 1));
    if (!c1) return null;
    p = skipWsAndComments(clean, c1Close, len);
    if (!startsWithAt(clean, p, len, 'and')) return null;
    p = skipWsAndComments(clean, p + 3, len);
    if (p >= len || clean.charCodeAt(p) !== CC_LPAREN) return null;
    const c2Close = findMatchingParen(clean, p, len);
    if (c2Close === -1) return null;
    const c2 = splitTopLevelCoordPair(clean.slice(p + 1, c2Close - 1));
    if (!c2) return null;
    p = skipWsAndComments(clean, c2Close, len);
    if (!startsWithAt(clean, p, len, '..')) return null;
    p = skipWsAndComments(clean, p + 2, len);
    if (p >= len || clean.charCodeAt(p) !== CC_LPAREN) return null;
    const p2Close = findMatchingParen(clean, p, len);
    if (p2Close === -1 || !endsAtSemicolon(p2Close)) return null;
    const p2 = splitTopLevelCoordPair(clean.slice(p + 1, p2Close - 1));
    if (!p2) return null;

    values.start_x = p1[0];
    values.start_y = p1[1];
    values.control1_x = c1[0];
    values.control1_y = c1[1];
    values.control2_x = c2[0];
    values.control2_y = c2[1];
    values.end_x = p2[0];
    values.end_y = p2[1];
    return {
      tool: 'cubic',
      values,
      rawOptions,
      hasInlineNode: false,
      hasUnknownOption: optMeta.hasUnknownOption,
      hasInternalComment,
    };
  }

  // 4. `\draw (x1,y1) -- | |- | -| [optional inline node...] (x2,y2);`
  const connMatch = startsWithAt(clean, p, len, '--')
    ? '--'
    : startsWithAt(clean, p, len, '|-')
      ? '|-'
      : startsWithAt(clean, p, len, '-|')
        ? '-|'
        : null;
  if (connMatch) {
    if (connMatch !== '--') values.routing = connMatch;
    p = skipWsAndComments(clean, p + 2, len);
    let hasInlineNode = false;

    // Skip optional inline `node[...]{...}` placed between `--` and `(x2,y2)`.
    if (startsWithAt(clean, p, len, 'node') && (p + 4 >= len || /[ \t\r\n[({]/.test(clean[p + 4]))) {
      hasInlineNode = true;
      p += 4;
      while (p < len) {
        p = skipWsAndComments(clean, p, len);
        const ch = clean.charCodeAt(p);
        if (ch === CC_LBRACKET) {
          const close = findMatchingBracket(clean, p, len);
          if (close === -1) return null;
          p = close;
          continue;
        }
        if (ch === CC_LBRACE) {
          const close = findMatchingBrace(clean, p, len);
          if (close === -1) return null;
          p = close;
          break;
        }
        if (ch === CC_LPAREN) {
          // Optional inline node name `(N)` before `{body}`
          const close = findMatchingParen(clean, p, len);
          if (close === -1) return null;
          p = close;
          continue;
        }
        break;
      }
      p = skipWsAndComments(clean, p, len);
    }

    if (p >= len || clean.charCodeAt(p) !== CC_LPAREN) return null;
    const secondClose = findMatchingParen(clean, p, len);
    if (secondClose === -1 || !endsAtSemicolon(secondClose)) return null;
    const p2 = splitTopLevelCoordPair(clean.slice(p + 1, secondClose - 1));
    if (!p2) return null;

    // Check trailing inline node after `(x2,y2)` using the comment/group-aware lexer
    if (!hasInlineNode && hasInlineNodeInPath(clean, 0, len)) {
      hasInlineNode = true;
    }

    values.start_x = p1[0];
    values.start_y = p1[1];
    values.end_x = p2[0];
    values.end_y = p2[1];
    return {
      tool: optMeta.hasArrowTip ? 'arrow' : 'line',
      values,
      rawOptions,
      hasInlineNode,
      hasUnknownOption: optMeta.hasUnknownOption,
      hasInternalComment,
    };
  }

  return null;
}

function collectCleanPrimitives(
  source: string,
  statements: readonly import('./model').TikzStatement[],
  out: CleanParsedPrimitive[]
): void {
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    if (stmt.kind === 'path' || stmt.kind === 'node') {
      const raw = source.slice(stmt.span.start, stmt.span.end);
      const parsed = parseSimpleCommandText(raw);
      if (parsed) {
        out.push({
          statementId: stmt.id,
          tool: parsed.tool,
          values: parsed.values,
          startOffset: stmt.span.start,
          endOffset: stmt.span.end,
          lineNumber: stmt.span.lineStart,
          isLegacyN1: stmt.legacyN1Span !== undefined,
          rawOptions: parsed.rawOptions,
          hasInlineNode: Boolean(stmt.hasInlineNode || parsed.hasInlineNode),
          nodeName: stmt.nodeName ?? parsed.nodeName,
        });
      }
    }
    if (stmt.children.length > 0) {
      collectCleanPrimitives(source, stmt.children, out);
    }
  }
}

/**
 * Parses all supported clean single-line and multi-line `\draw`/`\node` primitives directly
 * from real TeX tokens via `parseTikzCst`.
 */
export function parseCleanPrimitivesFromCst(source: string): CleanParsedPrimitive[] {
  const doc = parseTikzCst(source);
  const out: CleanParsedPrimitive[] = [];
  for (let i = 0; i < doc.pictures.length; i++) {
    collectCleanPrimitives(source, doc.pictures[i].statements, out);
  }
  return out;
}

/**
 * Reconciles legacy `% tikzarium:n1:` hex values against the real TeX command on that line.
 * When a user edits coordinates, content, or style options manually in the source editor,
 * **real TeX tokens always win** over stale hex metadata (eliminating split-brain bugs).
 */
export function reconcileLegacyN1WithTeX(
  commandPart: string,
  n1Tool: string,
  n1Values: Record<string, string>
): Record<string, string> {
  const merged: Record<string, string> = { ...n1Values };
  const markerIdx = commandPart.indexOf(LEGACY_N1_MARKER);
  const texOnly = markerIdx === -1 ? commandPart : commandPart.slice(0, markerIdx);
  const parsed = parseSimpleCommandText(texOnly);
  if (!parsed) {
    return merged;
  }

  const compatible =
    parsed.tool === n1Tool ||
    (parsed.tool === 'line' && n1Tool === 'arrow') ||
    (parsed.tool === 'arrow' && n1Tool === 'line');

  if (!compatible) {
    return merged;
  }

  for (const [key, val] of Object.entries(parsed.values)) {
    merged[key] = val;
  }

  return merged;
}

/** Parses a TikZ coordinate component literal (with optional unit; bare numbers default to cm). */
export function parseTikzCoordLiteralToCm(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = /^([+-]?\d+(?:\.\d+)?)(cm|mm|pt|bp|in)?$/.exec(raw.trim());
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  switch (m[2] ?? 'cm') {
    case 'cm':
      return v;
    case 'mm':
      return v / 10;
    case 'in':
      return v * 2.54;
    case 'pt':
      return (v * 2.54) / 72.27;
    case 'bp':
      return (v * 2.54) / 72;
    default:
      return null;
  }
}

function formatCleanDim(raw: string | undefined, fallback = '0cm'): string {
  const s = (raw ?? fallback).trim();
  if (!s) return fallback;
  return s;
}

function formatCleanOptionList(values: Record<string, string>, baseOpts: string[], isNode: boolean): string {
  const opts = [...baseOpts];
  if (values.stroke_width?.trim()) opts.push(values.stroke_width.trim());
  if (values.line_style?.trim() && values.line_style.trim() !== 'solid') {
    opts.push(values.line_style.trim());
  }
  if (!isNode && values.line_join?.trim() && KNOWN_LINE_JOINS.has(values.line_join.trim())) {
    opts.push(`line join=${values.line_join.trim()}`);
  }
  if (values.opacity?.trim() && OPACITY_DECIMAL_RE.test(values.opacity.trim()) && Number(values.opacity.trim()) !== 1) {
    opts.push(`opacity=${values.opacity.trim()}`);
  }
  if (values.rounded_corners?.trim()) opts.push(`rounded corners=${values.rounded_corners.trim()}`);
  if (values.rotate_deg?.trim() && Number(values.rotate_deg) !== 0) {
    opts.push(`rotate=${values.rotate_deg.trim()}`);
  }
  if (values.stroke_color?.trim() && values.stroke_color.trim() !== 'black') {
    opts.push(`${isNode ? 'text' : 'draw'}=${values.stroke_color.trim()}`);
  }
  if (values.fill_color?.trim() && values.fill_color.trim() !== 'none') {
    opts.push(`fill=${values.fill_color.trim()}`);
  }
  if (!isNode && values.hatch_pattern?.trim()) opts.push('pattern=' + values.hatch_pattern.trim());
  if (!isNode && values.hatch_color?.trim()) opts.push('pattern color=' + values.hatch_color.trim());
  if (isNode && values.anchor?.trim() && values.anchor.trim() !== 'center') {
    opts.push(`anchor=${values.anchor.trim()}`);
  }
  return opts.length > 0 ? `[${opts.join(',')}]` : '';
}

function assertCleanValuesSafe(values: Record<string, string>): void {
  for (const [k, v] of Object.entries(values)) {
    if (typeof v !== 'string') continue;
    if (v.includes('\r') || v.includes('\n')) {
      throw new Error(`Поле '${k}' не может содержать переводы строк.`);
    }
    const classC = detectClassCToken(v, 0, v.length);
    if (classC) {
      throw new Error(`Отклонена небезопасная команда ${classC} в поле '${k}'.`);
    }
    // Verify balanced braces and reject unescaped trailing `%` comment injection
    let depth = 0;
    for (let i = 0; i < v.length; i++) {
      const ch = v.charCodeAt(i);
      if (ch === CC_BACKSLASH) {
        i++;
        continue;
      }
      if (ch === CC_PERCENT) {
        throw new Error(`Неэкранированный символ % запрещён в поле '${k}'.`);
      }
      if (ch === CC_LBRACE) depth++;
      else if (ch === 125) {
        depth--;
        if (depth < 0) throw new Error(`Несбалансированная '}' в поле '${k}'.`);
      }
    }
    if (depth !== 0) {
      throw new Error(`Несбалансированная '{' в поле '${k}'.`);
    }
    if (k === 'opacity' && v.trim() !== '') {
      if (!OPACITY_DECIMAL_RE.test(v.trim())) {
        throw new Error(`Поле 'opacity' должно быть десятичным числом от 0 до 1 (получено '${v}').`);
      }
    }
    if (k === 'line_join' && v.trim() !== '' && !KNOWN_LINE_JOINS.has(v.trim())) {
      throw new Error(`Недопустимое значение 'line_join': '${v}'.`);
    }
  }
}

/**
 * Generates pure idiomatic TikZ source for one of the 6 core primitives — zero `% tikzarium:n1:`.
 */
export function generateCleanTikzPrimitive(
  toolId: CleanPrimitiveTool,
  values: Record<string, string>,
  indent = '  '
): string {
  assertCleanValuesSafe(values);
  switch (toolId) {
    case 'line': {
      const opt = formatCleanOptionList(values, formatArrowTipOpt(values.tip, undefined), false);
      return `${indent}\\draw${opt} (${formatCleanDim(values.start_x)},${formatCleanDim(values.start_y)}) ${values.routing === '|-' || values.routing === '-|' ? values.routing : '--'} (${formatCleanDim(values.end_x)},${formatCleanDim(values.end_y)});`;
    }
    case 'arrow': {
      const opt = formatCleanOptionList(values, formatArrowTipOpt(values.tip, 'Stealth'), false);
      return `${indent}\\draw${opt} (${formatCleanDim(values.start_x)},${formatCleanDim(values.start_y)}) ${values.routing === '|-' || values.routing === '-|' ? values.routing : '--'} (${formatCleanDim(values.end_x)},${formatCleanDim(values.end_y)});`;
    }
    case 'rectangle': {
      const opt = formatCleanOptionList(values, [], false);
      return `${indent}\\draw${opt} (${formatCleanDim(values.start_x)},${formatCleanDim(values.start_y)}) rectangle (${formatCleanDim(values.end_x)},${formatCleanDim(values.end_y)});`;
    }
    case 'circle': {
      const opt = formatCleanOptionList(values, [], false);
      return `${indent}\\draw${opt} (${formatCleanDim(values.center_x)},${formatCleanDim(values.center_y)}) circle [radius=${formatCleanDim(values.radius, '1cm')}];`;
    }
    case 'cubic': {
      const opt = formatCleanOptionList(values, formatArrowTipOpt(values.tip, undefined), false);
      return `${indent}\\draw${opt} (${formatCleanDim(values.start_x)},${formatCleanDim(values.start_y)}) .. controls (${formatCleanDim(values.control1_x)},${formatCleanDim(values.control1_y)}) and (${formatCleanDim(values.control2_x)},${formatCleanDim(values.control2_y)}) .. (${formatCleanDim(values.end_x)},${formatCleanDim(values.end_y)});`;
    }
    case 'node': {
      const opt = formatCleanOptionList(values, [], true);
      const idPart = values.node_id?.trim() ? ` (${values.node_id.trim()})` : '';
      const rawContent = values.content ?? '';
      const body = values.mode === 'math' ? `$${rawContent}$` : rawContent;
      return `${indent}\\node${opt}${idPart} at (${formatCleanDim(values.x)},${formatCleanDim(values.y)}) {${body}};`;
    }
  }
}

/**
 * Returns unified clean-CST scene primitives in source order (reconciling legacy `n1` lines
 * against real TeX tokens on read so both legacy and pure-`.tex` figures work uniformly).
 */
export function parseScenePrimitives(source: string): CleanParsedPrimitive[] {
  const doc = parseTikzCst(source);
  const out: CleanParsedPrimitive[] = [];
  for (let i = 0; i < doc.pictures.length; i++) {
    collectCleanPrimitives(source, doc.pictures[i].statements, out);
  }
  return out;
}

/**
 * Inserts pure idiomatic TikZ source before `\end{tikzpicture}` preserving `\r\n` vs `\n`
 * and emitting zero `% tikzarium:n1:` comments.
 */
export function insertCleanPrimitiveIntoSource(
  source: string,
  toolId: CleanPrimitiveTool,
  values: Record<string, string>,
  indent = '  '
): { nextSource: string; insertedLine: number; spanStart: number; spanEnd: number } {
  return insertCheckedTikzCommandIntoFigure(source, generateCleanTikzPrimitive(toolId, values, ''), indent);
}

/** Insert an already serialized, single-line TikZ command without ownership metadata. */
export function insertCheckedTikzCommandIntoFigure(
  source: string,
  command: string,
  indent = '  '
): { nextSource: string; insertedLine: number; spanStart: number; spanEnd: number } {
  assertCleanValuesSafe({ command });
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const pictures = parseTikzCst(source).pictures;
  const lastPicture = pictures.at(-1);
  let offset = source.length;
  let separator = source.length === 0 || source.endsWith('\n') ? '' : eol;
  if (lastPicture?.closed) {
    const end = lastPicture.bodySpan.end;
    const lineStart = source.lastIndexOf('\n', end - 1) + 1;
    const closingIsOnOwnLine = source.slice(lineStart, end).trim() === '';
    offset = closingIsOnOwnLine ? lineStart : end;
    separator = closingIsOnOwnLine ? '' : eol;
  }
  const spanStart = offset + separator.length + indent.length;
  const nextSource = source.slice(0, offset) + separator + indent + command + eol + source.slice(offset);
  return {
    nextSource,
    insertedLine: nextSource.slice(0, spanStart).split('\n').length,
    spanStart,
    spanEnd: spanStart + command.length,
  };
}

const GEOMETRY_FIELDS = new Set([
  'start_x', 'start_y', 'end_x', 'end_y', 'control1_x', 'control1_y', 'control2_x', 'control2_y',
  'center_x', 'center_y', 'radius', 'x', 'y', 'routing',
]);

function preservePrimitiveOptions(generated: string, originalOptions: string): string {
  const commandEnd = '\\draw'.length; // Clean output uses only \draw or \node here.
  const optionsEnd = generated[commandEnd] === '['
    ? findMatchingBracket(generated, commandEnd, generated.length)
    : commandEnd;
  if (optionsEnd === -1) throw new Error('Несбалансированные параметры команды TikZ.');
  return generated.slice(0, commandEnd) + originalOptions + generated.slice(optionsEnd);
}

const PATH_WIDTH_COMMANDS = new Set(['\\draw', '\\path', '\\fill', '\\filldraw', '\\clip']);

/** Local preset shown by the compound-path Inspector. The blank value means no final literal preset. */
export function readPathStrokeWidthPreset(source: string, stmt: TikzStatement): string | null {
  if (stmt.kind !== 'path' || stmt.decidability !== 'class-a' || !PATH_WIDTH_COMMANDS.has(stmt.head)
    || !source.slice(stmt.span.start, stmt.span.end).trimEnd().endsWith(';')) return null;
  const span = stmt.optionsSpan;
  if (!span) return '';
  const entries = parsePgfKeysAst(source.slice(span.start + 1, span.end - 1));
  if (entries.some(({ keyRaw }) => /[{}%\\]|\/\s*\./.test(keyRaw))) return null;
  const last = entries.at(-1);
  return last && last.valueRaw === undefined && KNOWN_STROKE_WIDTHS.has(last.keyRaw) ? last.keyRaw : '';
}

/** Change only a path's local width option, even when its geometry is not a simple primitive. */
function patchPathStrokeWidth(
  source: string,
  stmt: TikzStatement,
  width: string,
  expectedDigest?: string,
): MultiSpanPatchResult {
  const fail = (errorRu: string) => ({
    ...applyMultiSpanCheckedPatch(source, [], expectedDigest),
    ok: false,
    errorRu,
  });
  if (width && !KNOWN_STROKE_WIDTHS.has(width)) {
    return fail('Выберите известное значение толщины линии TikZ.');
  }
  if (!source.slice(stmt.span.start, stmt.span.end).trimEnd().endsWith(';')) {
    return fail('Путь должен завершаться точкой с запятой.');
  }
  const span = stmt.optionsSpan;
  const bracket = span ? source.slice(span.start, span.end) : '[]';
  const entries = parsePgfKeysAst(bracket.slice(1, -1), 1);
  const localWidths = entries.filter((entry) => entry.valueRaw === undefined
    && KNOWN_STROKE_WIDTHS.has(entry.keyRaw));
  const last = entries.at(-1);
  let replacement = bracket;
  if (width) {
    if (last && localWidths.includes(last)) {
      replacement = bracket.slice(0, last.keyStart) + width + bracket.slice(last.keyEnd);
    } else {
      const insert = last?.entryEnd ?? 1;
      replacement = bracket.slice(0, insert) + (last ? ',' : '') + width + bracket.slice(insert);
    }
  } else if (localWidths.length === 1 && !entries.some((entry) => entry.keyName === 'line width')) {
    replacement = patchPgfKeyInBracket(bracket, localWidths[0].keyRaw, null);
  } else if (localWidths.length || entries.some((entry) => entry.keyName === 'line width')) {
    return fail('Несколько или нестандартная толщина: измените параметры в исходнике.');
  }
  if (replacement === bracket) return applyMultiSpanCheckedPatch(source, [], expectedDigest);
  const start = span?.start ?? stmt.span.start + stmt.head.length;
  const end = span?.end ?? start;
  return applyMultiSpanCheckedPatch(source, [{
    startOffset: start,
    endOffset: end,
    expectedText: source.slice(start, end),
    replacement,
    lineEndingPolicy: 'exact',
    descriptionRu: 'Изменение толщины линии без изменения пути',
  }], expectedDigest);
}

/**
 * Surgically replaces a CST statement (and strips any trailing legacy `% tikzarium:n1:` suffix)
 * with clean idiomatic TikZ using `applyMultiSpanCheckedPatch`.
 * Refuses (fail-closed) when inline nodes, internal comments, or unknown options would be lost.
 */
export function patchCleanPrimitiveInSource(
  source: string,
  statementId: string,
  nextValues: Record<string, string>,
  expectedDigest?: string
): MultiSpanPatchResult {
  const fail = (errorRu: string): MultiSpanPatchResult => {
    const res = applyMultiSpanCheckedPatch(source, [], expectedDigest);
    return { ...res, ok: false, errorRu };
  };
  const doc = parseTikzCst(source);
  const stmt = findStatementById(doc, statementId);
  if (!stmt) {
    return fail(`Узел CST '${statementId}' не найден в документе.`);
  }
  if (stmt.decidability !== 'class-a') {
    return fail('Выбранная команда содержит непрозрачный или запрещённый TeX.');
  }
  if (stmt.kind === 'path' && PATH_WIDTH_COMMANDS.has(stmt.head)
    && Object.keys(nextValues).length === 1 && typeof nextValues.stroke_width === 'string') {
    return patchPathStrokeWidth(source, stmt, nextValues.stroke_width.trim(), expectedDigest);
  }
  const raw = source.slice(stmt.span.start, stmt.span.end);
  const parsed = parseSimpleCommandText(raw);
  if (!parsed) {
    return fail(`Узел CST '${statementId}' не является редактируемым базовым примитивом.`);
  }
  if (stmt.hasInlineNode || parsed.hasInlineNode) {
    return fail(
      `Отказ перезаписи '${statementId}': путь содержит встроенный node/coordinate/pic (защита от потери данных).`
    );
  }
  if (parsed.hasInternalComment) {
    return fail(
      `Отказ перезаписи '${statementId}': команда содержит внутренний комментарий % (защита от потери комментария автора).`
    );
  }
  if (parsed.hasUnknownOption) {
    return fail(
      `Отказ перезаписи '${statementId}': обнаружены неподдерживаемые опции ${parsed.rawOptions} (используйте исходник или pgfkeys-патч).`
    );
  }
  if (parsed.values.beamer_spec !== undefined) {
    return fail('Измените команду с обёрткой Beamer в исходнике.');
  }
  const merged = { ...parsed.values, ...nextValues };
  let replacement: string;
  try {
    const generated = generateCleanTikzPrimitive(parsed.tool, merged, '');
    replacement = Object.keys(nextValues).every((key) => GEOMETRY_FIELDS.has(key))
      ? preservePrimitiveOptions(generated, parsed.rawOptions)
      : generated;
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Недопустимые значения примитива TikZ.');
  }
  const endOffset = stmt.legacyN1Span ? Math.max(stmt.span.end, stmt.legacyN1Span.end) : stmt.span.end;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: stmt.span.start,
        endOffset,
        replacement,
        expectedText: source.slice(stmt.span.start, endOffset),
        descriptionRu: `Чистая CST-правка ${parsed.tool} (${statementId})`,
        lineEndingPolicy: 'document',
      },
    ],
    expectedDigest
  );
}

function shiftCoordLiteralCm(raw: string | undefined, deltaCm: number): string | undefined {
  const cm = parseTikzCoordLiteralToCm(raw);
  if (cm === null) return raw;
  return `${(cm + deltaCm).toFixed(2)}cm`;
}

/**
 * Duplicates a supported Clean-TikZ primitive shifted by `(dxCm, dyCm)` without
 * emitting any legacy `% tikzarium:n1:` marker.
 */
export function duplicateCleanPrimitiveInSource(
  source: string,
  statementId: string,
  dxCm = 0.3,
  dyCm = -0.3
): { ok: boolean; nextSource: string; insertedLine: number; errorRu?: string } {
  const doc = parseTikzCst(source);
  const stmt = findStatementById(doc, statementId);
  if (!stmt) {
    return {
      ok: false,
      nextSource: source,
      insertedLine: 0,
      errorRu: `Узел CST '${statementId}' не найден в документе.`,
    };
  }
  const raw = source.slice(stmt.span.start, stmt.span.end);
  const parsed = parseSimpleCommandText(raw);
  if (!parsed) {
    return {
      ok: false,
      nextSource: source,
      insertedLine: 0,
      errorRu: `Не удалось дублировать '${statementId}': поддерживаются только базовые примитивы TikZ.`,
    };
  }
  if (parsed.hasInlineNode || stmt.hasInlineNode || parsed.hasInternalComment
    || parsed.hasUnknownOption || parsed.values.beamer_spec !== undefined) {
    return {
      ok: false,
      nextSource: source,
      insertedLine: 0,
      errorRu: `Дублирование '${statementId}' отклонено: элемент содержит встроенный node, комментарий или нестандартные опции.`,
    };
  }
  const shifted: Record<string, string> = { ...parsed.values };
  const shiftPair = (kx: string, ky: string) => {
    const nx = shiftCoordLiteralCm(shifted[kx], dxCm);
    const ny = shiftCoordLiteralCm(shifted[ky], dyCm);
    if (nx !== undefined) shifted[kx] = nx;
    if (ny !== undefined) shifted[ky] = ny;
  };
  if (parsed.tool === 'circle') {
    shiftPair('center_x', 'center_y');
  } else if (parsed.tool === 'node') {
    shiftPair('x', 'y');
    if (shifted.node_id?.trim()) {
      shifted.node_id = `${shifted.node_id.trim()}_copy`;
    }
  } else if (parsed.tool === 'cubic') {
    shiftPair('start_x', 'start_y');
    shiftPair('control1_x', 'control1_y');
    shiftPair('control2_x', 'control2_y');
    shiftPair('end_x', 'end_y');
  } else {
    shiftPair('start_x', 'start_y');
    shiftPair('end_x', 'end_y');
  }
  try {
    // Insert beside the selected statement, inside the same picture and enclosing scope.
    // Keep an author's trailing comment attached to the original statement.
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    const lineStart = source.lastIndexOf('\n', stmt.span.start - 1) + 1;
    const indent = /^[ \t]*/.exec(source.slice(lineStart, stmt.span.start))?.[0] ?? '';
    const originalEnd = Math.max(stmt.span.end, stmt.legacyN1Span?.end ?? 0);
    const nextLf = source.indexOf('\n', originalEnd);
    const lineEnd = nextLf < 0 ? source.length : nextLf - Number(source[nextLf - 1] === '\r');
    const insertion = /^[ \t]*%/.test(source.slice(originalEnd, lineEnd)) ? lineEnd : originalEnd;
    const generated = generateCleanTikzPrimitive(parsed.tool, shifted, '');
    const copy = indent + preservePrimitiveOptions(generated, parsed.rawOptions);
    return {
      ok: true,
      nextSource: source.slice(0, insertion) + eol + copy + source.slice(insertion),
      insertedLine: source.slice(0, insertion).split('\n').length + 1,
    };
  } catch (err) {
    return {
      ok: false,
      nextSource: source,
      insertedLine: 0,
      errorRu: err instanceof Error ? err.message : 'Ошибка дублирования команды TikZ.',
    };
  }
}
