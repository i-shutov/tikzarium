/**
 * Wave TS-7: 11 Deep Scientific Package Clean-TikZ CST Adapters.
 *
 * Packages covered:
 *   1. `pgfplots` (axis scanner, surgical option patcher, linear/log & rel-axis mapping, read-only `.csv`/`.dat` refs)
 *   2. `tkz-euclide` (`tkz-elements` LuaLaTeX `#65` guard + 13 geometric constructors)
 *   3. `circuitikz` (13-anchor pin catalog, component scanner, orthogonal pin routing)
 *   4. `tikz-cd` (block/arrow scanner + surgical arrow spec patcher)
 *   5. `forest` (bounded tree parser `MAX_FOREST_DEPTH = 32` + surgical label patcher)
 *   6. `chemfig` + `modiagram` + `mhchem` (`@{tag}` markers, `\chemmove`, MO diagrams, `\ce`/`\pu`)
 *   7. `tikz-3dplot` (camera parser, exact orthonormal projection, surgical camera patcher)
 *   8. `tikz-optics` (element scanner + 7 element constructors)
 *   9. `stanli` (element scanner + 7 structural-mechanics constructors)
 *  10. `tikz-dimline` (`SC-PKG-004` scanner + insert/surgical patcher)
 *  11. `quantikz` (block/row/cell scanner + surgical cell patcher)
 *
 * Hard constraints:
 * - Zero new dependencies, zero `eval` / `new Function`.
 * - Pure clean `.tex` emissions with ZERO `% tikzarium:n1:` comments.
 * - Masks `%` comments, `\verb`, and verbatim environments (`trySkipVerbatimEnv` -> `{ envName, end } | null`).
 * - Validates every generated/patched fragment against Class-C tokens, newlines, unescaped `%`,
 *   legacy markers, and unbalanced delimiters.
 * - Preserves exact UTF-16 spans, comments, and CRLF/LF with exact SHA-256 `inverseItems` Undo.
 * - Respects `ST-DATA` boundary: read-only detection of `.csv`/`.dat` references only.
 */

import {
  computeLineStarts,
  detectClassCToken,
  findMatchingBrace,
  findMatchingBracket,
  findMatchingEnvEnd,
  findMatchingParen,
  isAsciiIdentChar,
  isAsciiLetter,
  isEscapedAt,
  isHorizontalWhitespaceCode,
  isWhitespaceCode,
  matchBeginOrEndEnv,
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
import type { MultiSpanPatchItem, MultiSpanPatchResult } from './multiSpanPatch';
import { parseTikzCst } from './parser';
import { parsePgfKeysAst, patchPgfKeyInBracket, stripOuterBraces } from './pgfkeysCascade';
import type { PgfKeyEntry } from './pgfkeysCascade';

const CC_LF = 10;
const CC_PERCENT = 37;
const CC_AMP = 38;
const CC_LPAREN = 40;
const CC_RPAREN = 41;
const CC_COMMA = 44;
const CC_LBRACKET = 91;
const CC_BACKSLASH = 92;
const CC_RBRACKET = 93;
const CC_LBRACE = 123;
const CC_RBRACE = 125;

export const MAX_FOREST_DEPTH = 32;

const AXIS_ENVS: ReadonlySet<string> = new Set([
  'axis',
  'semilogxaxis',
  'semilogyaxis',
  'loglogaxis',
  'polaraxis',
]);

const MODIAGRAM_ENVS: ReadonlySet<string> = new Set(['modiagram', 'MOdiagram']);

const DATA_FILE_REF_RE = /\.(?:csv|dat|tsv|txt)\b/i;

const OPTICS_ALL_KEYS: ReadonlySet<string> = new Set([
  'optics',
  'lens',
  'concave lens',
  'convex lens',
  'mirror',
  'concave mirror',
  'convex mirror',
  'beam splitter',
  'screen',
  'laser',
  'slit',
  'polarizer',
  'prism',
  'detector',
  'waveplate',
]);

const OPTICS_INSERT_KINDS: ReadonlySet<OpticsElementKind> = new Set([
  'lens',
  'concave lens',
  'mirror',
  'beam splitter',
  'screen',
  'laser',
  'slit',
]);

const STANLI_COMMANDS: ReadonlySet<string> = new Set([
  '\\point',
  '\\beam',
  '\\support',
  '\\hinge',
  '\\load',
  '\\lineload',
  '\\dimensioning',
  '\\internalforces',
  '\\notation',
]);

const TIKZCD_ARROW_COMMANDS: ReadonlySet<string> = new Set([
  '\\arrow',
  '\\ar',
  '\\rar',
  '\\lar',
  '\\uar',
  '\\dar',
  '\\drar',
  '\\dlar',
  '\\urar',
  '\\ular',
]);

const CIRCUITIKZ_NODE_SHAPES: ReadonlySet<string> = new Set([
  'op amp',
  'plain amp',
  'fd op amp',
  'inst amp',
  'buffer',
  'schmitt',
  'nmos',
  'pmos',
  'nfet',
  'pfet',
  'njfet',
  'pjfet',
  'nigfet',
  'nigfete',
  'nigfetd',
  'pigfet',
  'pigfete',
  'pigfetd',
  'npn',
  'pnp',
  'and port',
  'or port',
  'xor port',
  'xnor port',
  'nand port',
  'nor port',
  'not port',
  'flipflop',
  'ground',
  'rground',
  'tground',
  'vcc',
  'vee',
]);

// ---------------------------------------------------------------------------
// Shared masking, validation, and insertion helpers
// ---------------------------------------------------------------------------

interface MaskedEnvBlock {
  envName: string;
  openStart: number;
  openEnd: number;
  optionsStart?: number;
  optionsEnd?: number;
  optionsRaw?: string;
  bodyStart: number;
  bodyEnd: number;
  fullEnd: number;
  closed: boolean;
  lineNumber: number;
}

interface DelimitedArg {
  open: number;
  close: number;
  innerStart: number;
  innerEnd: number;
  text: string;
}

interface SafeInsertPlan {
  offset: number;
  prefix: string;
  suffix: string;
  indent: string;
}

interface SplitGridRow {
  cells: Array<{
    rawStart: number;
    rawEnd: number;
    contentStart: number;
    contentEnd: number;
    content: string;
  }>;
  terminator?: { start: number; end: number; skip?: string };
}

function failPatch(
  source: string,
  errorRu: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const res = applyMultiSpanCheckedPatch(source, [], expectedDigest);
  return { ...res, ok: false, errorRu };
}

function detectDocEol(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n';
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
 * Validates that a fragment is safe for clean `.tex` emission:
 * no newlines, no legacy `tikzarium:n1:` marker, no unescaped `%`, no Class-C tokens,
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

function validateIdentifier(raw: string, label: string): string | null {
  const err = validateCleanTexFragment(raw, label);
  if (err) return err;
  const trimmed = raw.trim();
  if (!trimmed) return `${label}: пустое имя.`;
  if (
    trimmed.includes('(') ||
    trimmed.includes(')') ||
    trimmed.includes('{') ||
    trimmed.includes('}') ||
    trimmed.includes('[') ||
    trimmed.includes(']') ||
    trimmed.includes(',') ||
    trimmed.includes(';') ||
    trimmed.includes('=')
  ) {
    return `${label}: недопустимый разделитель в имени '${trimmed}'.`;
  }
  return null;
}

function validateAndWrapCoordRef(
  raw: string,
  label: string
): { ok: true; wrapped: string } | { ok: false; errorRu: string } {
  const err = validateCleanTexFragment(raw, label);
  if (err) return { ok: false, errorRu: err };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, errorRu: `${label}: пустая координата.` };
  if (
    trimmed.startsWith('(') &&
    findMatchingParen(trimmed, 0, trimmed.length) === trimmed.length
  ) {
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

function formatScalarArg(val: number | string | undefined, label: string): { ok: true; text: string } | { ok: false; errorRu: string } {
  if (val === undefined) return { ok: false, errorRu: `${label}: значение не задано.` };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { ok: false, errorRu: `${label}: ожидалось конечное число.` };
    return { ok: true, text: formatNum(val) };
  }
  const err = validateCleanTexFragment(val, label);
  if (err) return { ok: false, errorRu: err };
  const trimmed = val.trim();
  if (!trimmed) return { ok: false, errorRu: `${label}: пустое значение.` };
  return { ok: true, text: trimmed };
}

function lineStartAt(source: string, offset: number): number {
  let p = Math.max(0, Math.min(source.length, offset));
  while (p > 0 && source.charCodeAt(p - 1) !== CC_LF) {
    p--;
  }
  return p;
}

function trimCodeSpan(src: string, rawStart: number, rawEnd: number): { start: number; end: number } {
  const contentStart = skipWsAndComments(src, rawStart, rawEnd);
  let lastSigEnd = contentStart;
  let p = contentStart;
  while (p < rawEnd) {
    const ch = src.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(src, p, rawEnd);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(src, p, rawEnd);
      if (verbEnd !== -1) {
        p = verbEnd;
        lastSigEnd = p;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(src, p, rawEnd);
      if (envSkip !== null) {
        p = envSkip.end;
        lastSigEnd = p;
        continue;
      }
      const cw = readControlWord(src, p, rawEnd);
      if (cw) {
        p = cw.end;
        lastSigEnd = p;
        continue;
      }
      if (p + 1 < rawEnd) {
        p += 2;
        lastSigEnd = p;
        continue;
      }
    }
    if (isWhitespaceCode(ch)) {
      p++;
      continue;
    }
    p++;
    lastSigEnd = p;
  }
  return { start: contentStart, end: lastSigEnd };
}

function readBracedArg(src: string, pos: number, limit: number): DelimitedArg | null {
  const p = skipWsAndComments(src, pos, limit);
  if (p >= limit || src.charCodeAt(p) !== CC_LBRACE) return null;
  const close = findMatchingBrace(src, p, limit);
  if (close === -1) return null;
  return {
    open: p,
    close,
    innerStart: p + 1,
    innerEnd: close - 1,
    text: src.slice(p + 1, close - 1),
  };
}

function readBracketArg(src: string, pos: number, limit: number): DelimitedArg | null {
  const p = skipWsAndComments(src, pos, limit);
  if (p >= limit || src.charCodeAt(p) !== CC_LBRACKET) return null;
  const close = findMatchingBracket(src, p, limit);
  if (close === -1) return null;
  return {
    open: p,
    close,
    innerStart: p + 1,
    innerEnd: close - 1,
    text: src.slice(p + 1, close - 1),
  };
}

function readParenArg(src: string, pos: number, limit: number): DelimitedArg | null {
  const p = skipWsAndComments(src, pos, limit);
  if (p >= limit || src.charCodeAt(p) !== CC_LPAREN) return null;
  const close = findMatchingParen(src, p, limit);
  if (close === -1) return null;
  return {
    open: p,
    close,
    innerStart: p + 1,
    innerEnd: close - 1,
    text: src.slice(p + 1, close - 1),
  };
}

function scanMaskedEnvironments(
  source: string,
  envNames: ReadonlySet<string>,
  lineStarts: readonly number[]
): MaskedEnvBlock[] {
  const blocks: MaskedEnvBlock[] = [];
  const len = source.length;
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
      const envOpen = matchBeginOrEndEnv(source, p, len, '\\begin');
      if (envOpen && envNames.has(envOpen.envName)) {
        // Note: `\begin{forest}` takes no `[...]` env options; its first `[...]` is the root tree node.
        const opt =
          envOpen.envName === 'forest' ? null : readBracketArg(source, envOpen.end, len);
        const bodyStart = opt ? opt.close : envOpen.end;
        const matched = findMatchingEnvEnd(source, envOpen.envName, bodyStart, len);
        blocks.push({
          envName: envOpen.envName,
          openStart: p,
          openEnd: envOpen.end,
          ...(opt
            ? {
                optionsStart: opt.open,
                optionsEnd: opt.close,
                optionsRaw: source.slice(opt.open, opt.close),
              }
            : {}),
          bodyStart,
          bodyEnd: matched.bodyEnd,
          fullEnd: matched.fullEnd,
          closed: matched.closed,
          lineNumber: offsetToLine(lineStarts, p),
        });
        p = envOpen.end;
        continue;
      }
      const cw = readControlWord(source, p, len);
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }

  return blocks;
}

function planInsertInsideLastClosedEnv(
  source: string,
  envNames: ReadonlySet<string>,
  eol: '\r\n' | '\n'
): { ok: true; plan: SafeInsertPlan } | { ok: false; errorRu: string } {
  const lineStarts = computeLineStarts(source);
  const blocks = scanMaskedEnvironments(source, envNames, lineStarts);
  let target: MaskedEnvBlock | null = null;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].closed) {
      target = blocks[i];
      break;
    }
  }
  if (!target) {
    const names = Array.from(envNames).join(', ');
    return {
      ok: false,
      errorRu: `В документе нет закрытого окружения (${names}).`,
    };
  }

  const endPos = target.bodyEnd;
  const ls = lineStartAt(source, endPos);
  const prefixOnLine = source.slice(ls, endPos);
  let onlyHorizontalWs = true;
  for (let i = 0; i < prefixOnLine.length; i++) {
    if (!isHorizontalWhitespaceCode(prefixOnLine.charCodeAt(i))) {
      onlyHorizontalWs = false;
      break;
    }
  }

  if (onlyHorizontalWs) {
    return {
      ok: true,
      plan: {
        offset: ls,
        prefix: '',
        suffix: eol,
        indent: prefixOnLine + '  ',
      },
    };
  }

  return {
    ok: true,
    plan: {
      offset: endPos,
      prefix: eol,
      suffix: eol,
      indent: '  ',
    },
  };
}

function planInsertInsideLastClosedPicture(
  source: string,
  eol: '\r\n' | '\n'
): { ok: true; plan: SafeInsertPlan } | { ok: false; errorRu: string } {
  const doc = parseTikzCst(source);
  let lastClosed = null;
  for (let i = doc.pictures.length - 1; i >= 0; i--) {
    if (doc.pictures[i].closed) {
      lastClosed = doc.pictures[i];
      break;
    }
  }
  if (!lastClosed) {
    return {
      ok: false,
      errorRu: 'В документе нет закрытого окружения \\begin{tikzpicture}...\\end{tikzpicture}.',
    };
  }
  const endPos = lastClosed.bodySpan.end;
  const ls = lineStartAt(source, endPos);
  const prefixOnLine = source.slice(ls, endPos);
  let onlyHorizontalWs = true;
  for (let i = 0; i < prefixOnLine.length; i++) {
    if (!isHorizontalWhitespaceCode(prefixOnLine.charCodeAt(i))) {
      onlyHorizontalWs = false;
      break;
    }
  }
  if (onlyHorizontalWs) {
    return {
      ok: true,
      plan: {
        offset: ls,
        prefix: '',
        suffix: eol,
        indent: prefixOnLine + '  ',
      },
    };
  }
  return {
    ok: true,
    plan: {
      offset: endPos,
      prefix: eol,
      suffix: eol,
      indent: '  ',
    },
  };
}

function matchDelimiterAt(src: string, pos: number, limit: number, delimiter: string): boolean {
  if (delimiter === '&') {
    return src.charCodeAt(pos) === CC_AMP;
  }
  if (!startsWithAt(src, pos, limit, delimiter)) return false;
  const lastCode = delimiter.charCodeAt(delimiter.length - 1);
  if (isAsciiLetter(lastCode)) {
    const after = pos + delimiter.length;
    if (after < limit && isAsciiLetter(src.charCodeAt(after))) return false;
  }
  return true;
}

function splitGridRowsAndCells(
  source: string,
  bodyStart: number,
  bodyEnd: number,
  delimiter = '&'
): SplitGridRow[] {
  const rows: SplitGridRow[] = [];
  let currentCells: SplitGridRow['cells'] = [];
  let cellStart = bodyStart;
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let p = bodyStart;

  const pushCell = (rawEnd: number) => {
    const trimmed = trimCodeSpan(source, cellStart, rawEnd);
    currentCells.push({
      rawStart: cellStart,
      rawEnd,
      contentStart: trimmed.start,
      contentEnd: trimmed.end,
      content: source.slice(trimmed.start, trimmed.end),
    });
  };

  while (p < bodyEnd) {
    const ch = source.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(source, p, bodyEnd);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(source, p, bodyEnd);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(source, p, bodyEnd);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      if (braceDepth === 0 && bracketDepth === 0 && parenDepth === 0) {
        if (delimiter !== '&' && matchDelimiterAt(source, p, bodyEnd, delimiter)) {
          pushCell(p);
          p += delimiter.length;
          cellStart = p;
          continue;
        }
        // Row break `\\` or `\\[<skip>]`
        if (p + 1 < bodyEnd && source.charCodeAt(p + 1) === CC_BACKSLASH) {
          pushCell(p);
          const termStart = p;
          let termEnd = p + 2;
          let skip: string | undefined;
          const afterWs = skipWsAndComments(source, termEnd, bodyEnd);
          if (afterWs < bodyEnd && source.charCodeAt(afterWs) === CC_LBRACKET) {
            const close = findMatchingBracket(source, afterWs, bodyEnd);
            if (close !== -1) {
              skip = source.slice(afterWs + 1, close - 1).trim();
              termEnd = close;
            }
          }
          rows.push({
            cells: currentCells,
            terminator: { start: termStart, end: termEnd, ...(skip !== undefined ? { skip } : {}) },
          });
          currentCells = [];
          p = termEnd;
          cellStart = p;
          continue;
        }
      }
      const cw = readControlWord(source, p, bodyEnd);
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < bodyEnd ? 2 : 1;
      continue;
    }

    if (ch === CC_LBRACE) {
      braceDepth++;
      p++;
      continue;
    }
    if (ch === CC_RBRACE) {
      if (braceDepth > 0) braceDepth--;
      p++;
      continue;
    }
    if (braceDepth === 0) {
      if (ch === CC_LBRACKET) {
        bracketDepth++;
        p++;
        continue;
      }
      if (ch === CC_RBRACKET) {
        if (bracketDepth > 0) bracketDepth--;
        p++;
        continue;
      }
      if (bracketDepth === 0) {
        if (ch === CC_LPAREN) {
          parenDepth++;
          p++;
          continue;
        }
        if (ch === CC_RPAREN) {
          if (parenDepth > 0) parenDepth--;
          p++;
          continue;
        }
        if (parenDepth === 0 && matchDelimiterAt(source, p, bodyEnd, delimiter)) {
          pushCell(p);
          p += delimiter.length;
          cellStart = p;
          continue;
        }
      }
    }
    p++;
  }

  // Push trailing row only if it has content or multiple cells.
  const trailingTrim = trimCodeSpan(source, cellStart, bodyEnd);
  if (currentCells.length > 0 || trailingTrim.end > trailingTrim.start) {
    pushCell(bodyEnd);
    rows.push({ cells: currentCells });
  }

  return rows;
}

function entriesToOptionMap(entries: readonly PgfKeyEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    out[e.keyName] = e.valueRaw !== undefined ? stripOuterBraces(e.valueRaw) : '';
  }
  return out;
}

function hasKey(entries: readonly PgfKeyEntry[], name: string): boolean {
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].keyName === name) return true;
  }
  return false;
}

function extractUsepackageNames(source: string, lineStarts: readonly number[]): Array<{ name: string; lineNumber: number; offset: number }> {
  const found: Array<{ name: string; lineNumber: number; offset: number }> = [];
  const len = source.length;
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
      if (cw && (cw.name === '\\usepackage' || cw.name === '\\RequirePackage')) {
        let cur = skipWsAndComments(source, cw.end, len);
        const opt = readBracketArg(source, cur, len);
        if (opt) cur = opt.close;
        const arg = readBracedArg(source, cur, len);
        if (arg) {
          const lineNumber = offsetToLine(lineStarts, p);
          const parts = arg.text.split(',');
          for (let i = 0; i < parts.length; i++) {
            const name = parts[i].trim();
            if (name) {
              found.push({ name, lineNumber, offset: p });
            }
          }
          p = arg.close;
          continue;
        }
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }
  return found;
}

function extractDataFileRefs(body: string): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  const len = body.length;
  let p = 0;
  while (p < len) {
    const ch = body.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(body, p, len);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(body, p, len);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(body, p, len);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      const cw = readControlWord(body, p, len);
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    if (
      startsWithAt(body, p, len, 'table') ||
      startsWithAt(body, p, len, 'file')
    ) {
      const kwLen = startsWithAt(body, p, len, 'table') ? 5 : 4;
      const prevOk = p === 0 || !isAsciiIdentChar(body.charCodeAt(p - 1));
      const afterKw = p + kwLen;
      const nextOk = afterKw >= len || !isAsciiIdentChar(body.charCodeAt(afterKw));
      if (prevOk && nextOk) {
        let cur = skipWsAndComments(body, afterKw, len);
        const opt = readBracketArg(body, cur, len);
        if (opt) cur = opt.close;
        const arg = readBracedArg(body, cur, len);
        if (arg) {
          const candidate = arg.text.trim();
          if (candidate && DATA_FILE_REF_RE.test(candidate) && !seen.has(candidate)) {
            seen.add(candidate);
            refs.push(candidate);
          }
          p = arg.close;
          continue;
        }
      }
    }
    p++;
  }
  return refs;
}

// ---------------------------------------------------------------------------
// 1. pgfplots
// ---------------------------------------------------------------------------

export type PgfplotsAxisMode = 'linear' | 'log';

export interface PgfplotsAxisInfo {
  index: number;
  envName: string;
  span: { start: number; end: number };
  optionsSpan?: { start: number; end: number; raw: string };
  bodyStart: number;
  bodyEnd: number;
  closed: boolean;
  lineNumber: number;
  xMode: PgfplotsAxisMode;
  yMode: PgfplotsAxisMode;
  xmin?: string;
  xmax?: string;
  ymin?: string;
  ymax?: string;
  xlabel?: string;
  ylabel?: string;
  title?: string;
  grid?: string;
  width?: string;
  height?: string;
  options: Record<string, string>;
  /** Read-only ST-DATA compatibility indicator for referenced `.csv`/`.dat` files. */
  hasDataFileRef: boolean;
  dataFileRefs: string[];
}

export interface PgfplotsAxisBounds {
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
}

export interface PgfplotsTelemetryBox {
  xCm: number;
  yCm: number;
  widthCm: number;
  heightCm: number;
}

export interface PgfplotsMapOptions {
  xMode?: PgfplotsAxisMode;
  yMode?: PgfplotsAxisMode;
}

export type SheetPointCmResult =
  | { ok: true; xCm: number; yCm: number; u: number; v: number }
  | { ok: false; errorRu: string };

export function scanPgfplotsAxes(source: string): PgfplotsAxisInfo[] {
  const lineStarts = computeLineStarts(source);
  const blocks = scanMaskedEnvironments(source, AXIS_ENVS, lineStarts);
  return blocks.map((b, index) => {
    let options: Record<string, string> = {};
    if (b.optionsRaw !== undefined && b.optionsStart !== undefined) {
      const inner = b.optionsRaw.slice(1, b.optionsRaw.length - 1);
      const entries = parsePgfKeysAst(inner, b.optionsStart + 1);
      options = entriesToOptionMap(entries);
    }
    const xMode: PgfplotsAxisMode =
      b.envName === 'semilogxaxis' ||
      b.envName === 'loglogaxis' ||
      options['xmode']?.trim().toLowerCase() === 'log'
        ? 'log'
        : 'linear';
    const yMode: PgfplotsAxisMode =
      b.envName === 'semilogyaxis' ||
      b.envName === 'loglogaxis' ||
      options['ymode']?.trim().toLowerCase() === 'log'
        ? 'log'
        : 'linear';
    const body = source.slice(b.bodyStart, b.bodyEnd);
    const dataFileRefs = extractDataFileRefs(body);
    return {
      index,
      envName: b.envName,
      span: { start: b.openStart, end: b.fullEnd },
      ...(b.optionsStart !== undefined && b.optionsEnd !== undefined && b.optionsRaw !== undefined
        ? { optionsSpan: { start: b.optionsStart, end: b.optionsEnd, raw: b.optionsRaw } }
        : {}),
      bodyStart: b.bodyStart,
      bodyEnd: b.bodyEnd,
      closed: b.closed,
      lineNumber: b.lineNumber,
      xMode,
      yMode,
      ...(options['xmin'] !== undefined ? { xmin: options['xmin'] } : {}),
      ...(options['xmax'] !== undefined ? { xmax: options['xmax'] } : {}),
      ...(options['ymin'] !== undefined ? { ymin: options['ymin'] } : {}),
      ...(options['ymax'] !== undefined ? { ymax: options['ymax'] } : {}),
      ...(options['xlabel'] !== undefined ? { xlabel: options['xlabel'] } : {}),
      ...(options['ylabel'] !== undefined ? { ylabel: options['ylabel'] } : {}),
      ...(options['title'] !== undefined ? { title: options['title'] } : {}),
      ...(options['grid'] !== undefined ? { grid: options['grid'] } : {}),
      ...(options['width'] !== undefined ? { width: options['width'] } : {}),
      ...(options['height'] !== undefined ? { height: options['height'] } : {}),
      options,
      hasDataFileRef: dataFileRefs.length > 0,
      dataFileRefs,
    };
  });
}

export function planPatchPgfplotsAxis(
  source: string,
  axisIndex: number,
  key: string,
  value: string | null,
  expectedDigest?: string
): MultiSpanPatchResult {
  const axes = scanPgfplotsAxes(source);
  const axis = axes[axisIndex];
  if (!axis) {
    return failPatch(
      source,
      `Ось pgfplots с индексом ${axisIndex} не найдена.`,
      expectedDigest
    );
  }
  const keyErr = validateCleanTexFragment(key, 'Ключ оси pgfplots');
  if (keyErr) return failPatch(source, keyErr, expectedDigest);
  const cleanKey = key.trim();
  if (!cleanKey || cleanKey.includes('=') || cleanKey.includes(',')) {
    return failPatch(
      source,
      `Некорректный ключ оси pgfplots '${key}'.`,
      expectedDigest
    );
  }
  if (value !== null) {
    const valErr = validateCleanTexFragment(value, `Значение ключа '${cleanKey}'`);
    if (valErr) return failPatch(source, valErr, expectedDigest);
  }

  if (axis.optionsSpan) {
    const oldBracket = axis.optionsSpan.raw;
    const nextBracket = patchPgfKeyInBracket(oldBracket, cleanKey, value);
    if (nextBracket === oldBracket) {
      return applyMultiSpanCheckedPatch(source, [], expectedDigest);
    }
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: axis.optionsSpan.start,
          endOffset: axis.optionsSpan.end,
          replacement: nextBracket,
          expectedText: oldBracket,
          descriptionRu:
            value === null
              ? `Удалить опцию оси '${cleanKey}'`
              : `Обновить опцию оси '${cleanKey}'`,
        },
      ],
      expectedDigest
    );
  }

  if (value === null) {
    return applyMultiSpanCheckedPatch(source, [], expectedDigest);
  }

  const formatted = value === '' ? `[${cleanKey}]` : `[${cleanKey}=${value}]`;
  const envHeaderEnd = source.indexOf('}', axis.span.start);
  const insertAt = envHeaderEnd === -1 ? axis.bodyStart : envHeaderEnd + 1;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: insertAt,
        endOffset: insertAt,
        replacement: formatted,
        expectedText: '',
        descriptionRu: `Добавить опцию оси '${cleanKey}'`,
      },
    ],
    expectedDigest
  );
}

export function mapRelAxisCsToSheetCm(
  u: number,
  v: number,
  telemetryBox: PgfplotsTelemetryBox
): SheetPointCmResult {
  if (
    !Number.isFinite(u) ||
    !Number.isFinite(v) ||
    !Number.isFinite(telemetryBox.xCm) ||
    !Number.isFinite(telemetryBox.yCm) ||
    !Number.isFinite(telemetryBox.widthCm) ||
    !Number.isFinite(telemetryBox.heightCm)
  ) {
    return { ok: false, errorRu: 'Координаты rel axis cs и рамка оси должны быть конечными числами.' };
  }
  if (telemetryBox.widthCm <= 0 || telemetryBox.heightCm <= 0) {
    return { ok: false, errorRu: 'Ширина и высота рамки оси должны быть положительными.' };
  }
  return {
    ok: true,
    xCm: telemetryBox.xCm + u * telemetryBox.widthCm,
    yCm: telemetryBox.yCm + v * telemetryBox.heightCm,
    u,
    v,
  };
}

export function mapAxisCsToSheetCm(
  pt: { x: number; y: number },
  axisBounds: PgfplotsAxisBounds,
  telemetryBox: PgfplotsTelemetryBox,
  opts?: PgfplotsMapOptions
): SheetPointCmResult {
  const xMode: PgfplotsAxisMode = opts?.xMode ?? 'linear';
  const yMode: PgfplotsAxisMode = opts?.yMode ?? 'linear';

  if (
    !Number.isFinite(pt.x) ||
    !Number.isFinite(pt.y) ||
    !Number.isFinite(axisBounds.xmin) ||
    !Number.isFinite(axisBounds.xmax) ||
    !Number.isFinite(axisBounds.ymin) ||
    !Number.isFinite(axisBounds.ymax)
  ) {
    return { ok: false, errorRu: 'Координаты точки и границы оси должны быть конечными числами.' };
  }
  if (axisBounds.xmax === axisBounds.xmin || axisBounds.ymax === axisBounds.ymin) {
    return { ok: false, errorRu: 'Вырожденные границы оси pgfplots (min == max).' };
  }

  let u: number;
  if (xMode === 'log') {
    if (pt.x <= 0 || axisBounds.xmin <= 0 || axisBounds.xmax <= 0) {
      return { ok: false, errorRu: 'Для логарифмической оси X требуются строго положительные значения.' };
    }
    const lo = Math.log10(axisBounds.xmin);
    const hi = Math.log10(axisBounds.xmax);
    if (hi === lo) {
      return { ok: false, errorRu: 'Вырожденные логарифмические границы оси X.' };
    }
    u = (Math.log10(pt.x) - lo) / (hi - lo);
  } else {
    u = (pt.x - axisBounds.xmin) / (axisBounds.xmax - axisBounds.xmin);
  }

  let v: number;
  if (yMode === 'log') {
    if (pt.y <= 0 || axisBounds.ymin <= 0 || axisBounds.ymax <= 0) {
      return { ok: false, errorRu: 'Для логарифмической оси Y требуются строго положительные значения.' };
    }
    const lo = Math.log10(axisBounds.ymin);
    const hi = Math.log10(axisBounds.ymax);
    if (hi === lo) {
      return { ok: false, errorRu: 'Вырожденные логарифмические границы оси Y.' };
    }
    v = (Math.log10(pt.y) - lo) / (hi - lo);
  } else {
    v = (pt.y - axisBounds.ymin) / (axisBounds.ymax - axisBounds.ymin);
  }

  return mapRelAxisCsToSheetCm(u, v, telemetryBox);
}

// ---------------------------------------------------------------------------
// 2. tkz-euclide (+ AI88 #65 tkz-elements LuaLaTeX guard)
// ---------------------------------------------------------------------------

export interface TkzElementsLuaGuardMatch {
  token: string;
  lineNumber: number;
  offset: number;
  reasonRu: string;
}

export interface TkzElementsLuaGuardResult {
  requiresLuaLatex: boolean;
  matches: TkzElementsLuaGuardMatch[];
}

export function detectTkzElementsLuaGuard(source: string): TkzElementsLuaGuardResult {
  const lineStarts = computeLineStarts(source);
  const matches: TkzElementsLuaGuardMatch[] = [];

  const pkgs = extractUsepackageNames(source, lineStarts);
  for (let i = 0; i < pkgs.length; i++) {
    if (pkgs[i].name === 'tkz-elements') {
      matches.push({
        token: '\\usepackage{tkz-elements}',
        lineNumber: pkgs[i].lineNumber,
        offset: pkgs[i].offset,
        reasonRu: 'Пакет tkz-elements (AI88 #65) требует движок LuaLaTeX.',
      });
    }
  }

  const len = source.length;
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
      if (cw && (cw.name === '\\directlua' || cw.name === '\\latelua')) {
        matches.push({
          token: cw.name,
          lineNumber: offsetToLine(lineStarts, p),
          offset: p,
          reasonRu: `Команда ${cw.name} требует движок LuaLaTeX и отклоняется политикой Class-C.`,
        });
        p = cw.end;
        continue;
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }

  return {
    requiresLuaLatex: matches.length > 0,
    matches,
  };
}

export type TkzEuclideConstructKind =
  | 'point'
  | 'midpoint'
  | 'line_orthogonal'
  | 'line_parallel'
  | 'inter_ll'
  | 'inter_lc'
  | 'inter_cc'
  | 'draw_segment'
  | 'draw_polygon'
  | 'draw_circle'
  | 'mark_angle'
  | 'mark_right_angle'
  | 'label_points';

export interface TkzEuclideConstructArgs {
  name?: string;
  x?: number | string;
  y?: number | string;
  pointA?: string;
  pointB?: string;
  pointC?: string;
  pointD?: string;
  through?: string;
  center?: string;
  radiusPoint?: string;
  center2?: string;
  radiusPoint2?: string;
  points?: readonly string[];
  outputName?: string;
  outputName2?: string;
  vertex?: string;
  rayA?: string;
  rayB?: string;
  opts?: string;
  useRadius?: boolean;
}

function formatOptBracket(opts: string | undefined, label: string): { ok: true; text: string } | { ok: false; errorRu: string } {
  if (opts === undefined || opts.trim() === '') return { ok: true, text: '' };
  const err = validateCleanTexFragment(opts, label);
  if (err) return { ok: false, errorRu: err };
  return { ok: true, text: `[${opts.trim()}]` };
}

function validatePointList(points: readonly string[] | undefined, minCount: number, label: string): { ok: true; list: string[] } | { ok: false; errorRu: string } {
  if (!points || points.length < minCount) {
    return { ok: false, errorRu: `${label}: требуется не менее ${minCount} точек.` };
  }
  const clean: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const err = validateIdentifier(points[i], `${label}[${i}]`);
    if (err) return { ok: false, errorRu: err };
    clean.push(points[i].trim());
  }
  return { ok: true, list: clean };
}

export function planConstructTkzEuclide(
  source: string,
  kind: TkzEuclideConstructKind,
  args: TkzEuclideConstructArgs,
  expectedDigest?: string
): MultiSpanPatchResult {
  const optRes = formatOptBracket(args.opts, 'Опции tkz-euclide');
  if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);
  const opt = optRes.text;

  let stmt = '';
  let desc = '';

  const reqId = (val: string | undefined, label: string): string | null => {
    if (val === undefined) return `${label}: имя точки обязательно.`;
    const err = validateIdentifier(val, label);
    return err;
  };

  switch (kind) {
    case 'point': {
      const nameErr = reqId(args.name, 'name');
      if (nameErr) return failPatch(source, nameErr, expectedDigest);
      const xRes = formatScalarArg(args.x, 'x');
      if (!xRes.ok) return failPatch(source, xRes.errorRu, expectedDigest);
      const yRes = formatScalarArg(args.y, 'y');
      if (!yRes.ok) return failPatch(source, yRes.errorRu, expectedDigest);
      stmt = `\\tkzDefPoint${opt}(${xRes.text},${yRes.text}){${args.name!.trim()}}`;
      desc = `Добавить точку tkz-euclide '${args.name!.trim()}'`;
      break;
    }
    case 'midpoint': {
      const eA = reqId(args.pointA, 'pointA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.pointB, 'pointB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const eO = reqId(args.outputName, 'outputName');
      if (eO) return failPatch(source, eO, expectedDigest);
      stmt = `\\tkzDefMidPoint(${args.pointA!.trim()},${args.pointB!.trim()}) \\tkzGetPoint{${args.outputName!.trim()}}`;
      desc = `Построить середину отрезка '${args.outputName!.trim()}'`;
      break;
    }
    case 'line_orthogonal': {
      const eA = reqId(args.pointA, 'pointA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.pointB, 'pointB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const eT = reqId(args.through, 'through');
      if (eT) return failPatch(source, eT, expectedDigest);
      const eO = reqId(args.outputName, 'outputName');
      if (eO) return failPatch(source, eO, expectedDigest);
      stmt = `\\tkzDefLine[orthogonal=through ${args.through!.trim()}](${args.pointA!.trim()},${args.pointB!.trim()}) \\tkzGetPoint{${args.outputName!.trim()}}`;
      desc = `Построить перпендикуляр через '${args.through!.trim()}'`;
      break;
    }
    case 'line_parallel': {
      const eA = reqId(args.pointA, 'pointA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.pointB, 'pointB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const eT = reqId(args.through, 'through');
      if (eT) return failPatch(source, eT, expectedDigest);
      const eO = reqId(args.outputName, 'outputName');
      if (eO) return failPatch(source, eO, expectedDigest);
      stmt = `\\tkzDefLine[parallel=through ${args.through!.trim()}](${args.pointA!.trim()},${args.pointB!.trim()}) \\tkzGetPoint{${args.outputName!.trim()}}`;
      desc = `Построить параллель через '${args.through!.trim()}'`;
      break;
    }
    case 'inter_ll': {
      const eA = reqId(args.pointA, 'pointA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.pointB, 'pointB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const eC = reqId(args.pointC, 'pointC');
      if (eC) return failPatch(source, eC, expectedDigest);
      const eD = reqId(args.pointD, 'pointD');
      if (eD) return failPatch(source, eD, expectedDigest);
      const eO = reqId(args.outputName, 'outputName');
      if (eO) return failPatch(source, eO, expectedDigest);
      stmt = `\\tkzInterLL(${args.pointA!.trim()},${args.pointB!.trim()})(${args.pointC!.trim()},${args.pointD!.trim()}) \\tkzGetPoint{${args.outputName!.trim()}}`;
      desc = `Пересечение прямых '${args.outputName!.trim()}'`;
      break;
    }
    case 'inter_lc': {
      const eA = reqId(args.pointA, 'pointA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.pointB, 'pointB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const eC = reqId(args.center, 'center');
      if (eC) return failPatch(source, eC, expectedDigest);
      const eR = reqId(args.radiusPoint, 'radiusPoint');
      if (eR) return failPatch(source, eR, expectedDigest);
      const eO1 = reqId(args.outputName, 'outputName');
      if (eO1) return failPatch(source, eO1, expectedDigest);
      const lcOpt = args.useRadius ? '[R]' : opt;
      let getter = `\\tkzGetPoint{${args.outputName!.trim()}}`;
      if (args.outputName2 !== undefined) {
        const eO2 = reqId(args.outputName2, 'outputName2');
        if (eO2) return failPatch(source, eO2, expectedDigest);
        getter = `\\tkzGetPoints{${args.outputName!.trim()}}{${args.outputName2.trim()}}`;
      }
      stmt = `\\tkzInterLC${lcOpt}(${args.pointA!.trim()},${args.pointB!.trim()})(${args.center!.trim()},${args.radiusPoint!.trim()}) ${getter}`;
      desc = 'Пересечение прямой и окружности';
      break;
    }
    case 'inter_cc': {
      const eC1 = reqId(args.center, 'center');
      if (eC1) return failPatch(source, eC1, expectedDigest);
      const eR1 = reqId(args.radiusPoint, 'radiusPoint');
      if (eR1) return failPatch(source, eR1, expectedDigest);
      const eC2 = reqId(args.center2, 'center2');
      if (eC2) return failPatch(source, eC2, expectedDigest);
      const eR2 = reqId(args.radiusPoint2, 'radiusPoint2');
      if (eR2) return failPatch(source, eR2, expectedDigest);
      const eO1 = reqId(args.outputName, 'outputName');
      if (eO1) return failPatch(source, eO1, expectedDigest);
      let getter = `\\tkzGetPoint{${args.outputName!.trim()}}`;
      if (args.outputName2 !== undefined) {
        const eO2 = reqId(args.outputName2, 'outputName2');
        if (eO2) return failPatch(source, eO2, expectedDigest);
        getter = `\\tkzGetPoints{${args.outputName!.trim()}}{${args.outputName2.trim()}}`;
      }
      stmt = `\\tkzInterCC(${args.center!.trim()},${args.radiusPoint!.trim()})(${args.center2!.trim()},${args.radiusPoint2!.trim()}) ${getter}`;
      desc = 'Пересечение окружностей';
      break;
    }
    case 'draw_segment': {
      const eA = reqId(args.pointA, 'pointA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.pointB, 'pointB');
      if (eB) return failPatch(source, eB, expectedDigest);
      stmt = `\\tkzDrawSegment${opt}(${args.pointA!.trim()},${args.pointB!.trim()})`;
      desc = `Провести отрезок (${args.pointA!.trim()},${args.pointB!.trim()})`;
      break;
    }
    case 'draw_polygon': {
      const ptsRes = validatePointList(args.points, 3, 'points');
      if (!ptsRes.ok) return failPatch(source, ptsRes.errorRu, expectedDigest);
      stmt = `\\tkzDrawPolygon${opt}(${ptsRes.list.join(',')})`;
      desc = `Построить многоугольник (${ptsRes.list.join(',')})`;
      break;
    }
    case 'draw_circle': {
      const eC = reqId(args.center, 'center');
      if (eC) return failPatch(source, eC, expectedDigest);
      const eR = reqId(args.radiusPoint, 'radiusPoint');
      if (eR) return failPatch(source, eR, expectedDigest);
      stmt = `\\tkzDrawCircle${opt}(${args.center!.trim()},${args.radiusPoint!.trim()})`;
      desc = `Начертить окружность (${args.center!.trim()},${args.radiusPoint!.trim()})`;
      break;
    }
    case 'mark_angle': {
      const eA = reqId(args.rayA, 'rayA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eO = reqId(args.vertex, 'vertex');
      if (eO) return failPatch(source, eO, expectedDigest);
      const eB = reqId(args.rayB, 'rayB');
      if (eB) return failPatch(source, eB, expectedDigest);
      stmt = `\\tkzMarkAngle${opt}(${args.rayA!.trim()},${args.vertex!.trim()},${args.rayB!.trim()})`;
      desc = `Отметить угол (${args.rayA!.trim()},${args.vertex!.trim()},${args.rayB!.trim()})`;
      break;
    }
    case 'mark_right_angle': {
      const eA = reqId(args.rayA, 'rayA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eO = reqId(args.vertex, 'vertex');
      if (eO) return failPatch(source, eO, expectedDigest);
      const eB = reqId(args.rayB, 'rayB');
      if (eB) return failPatch(source, eB, expectedDigest);
      stmt = `\\tkzMarkRightAngle${opt}(${args.rayA!.trim()},${args.vertex!.trim()},${args.rayB!.trim()})`;
      desc = `Отметить прямой угол (${args.rayA!.trim()},${args.vertex!.trim()},${args.rayB!.trim()})`;
      break;
    }
    case 'label_points': {
      const ptsRes = validatePointList(args.points, 1, 'points');
      if (!ptsRes.ok) return failPatch(source, ptsRes.errorRu, expectedDigest);
      stmt = `\\tkzLabelPoints${opt}(${ptsRes.list.join(',')})`;
      desc = `Подписать точки (${ptsRes.list.join(',')})`;
      break;
    }
    default: {
      return failPatch(source, `Неподдерживаемая операция tkz-euclide: '${String(kind)}'.`, expectedDigest);
    }
  }

  const eol = detectDocEol(source);
  const insert = planInsertInsideLastClosedPicture(source, eol);
  if (!insert.ok) return failPatch(source, insert.errorRu, expectedDigest);
  const p = insert.plan;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: p.offset,
        endOffset: p.offset,
        replacement: `${p.prefix}${p.indent}${stmt}${p.suffix}`,
        expectedText: '',
        descriptionRu: desc,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 3. circuitikz
// ---------------------------------------------------------------------------

export interface CircuitikzPinAnchor {
  anchor: string;
  labelRu: string;
  componentHint: string;
}

export const CIRCUITIKZ_PIN_ANCHORS: readonly CircuitikzPinAnchor[] = [
  { anchor: '.in 1', labelRu: 'Вход 1', componentHint: 'logic-port' },
  { anchor: '.in 2', labelRu: 'Вход 2', componentHint: 'logic-port' },
  { anchor: '.out', labelRu: 'Выход', componentHint: 'op-amp/logic-port' },
  { anchor: '.+', labelRu: 'Неинвертирующий вход (+)', componentHint: 'op-amp' },
  { anchor: '.-', labelRu: 'Инвертирующий вход (-)', componentHint: 'op-amp' },
  { anchor: '.up', labelRu: 'Верхний вывод питания', componentHint: 'op-amp' },
  { anchor: '.down', labelRu: 'Нижний вывод питания', componentHint: 'op-amp' },
  { anchor: '.B', labelRu: 'База (B)', componentHint: 'bjt' },
  { anchor: '.C', labelRu: 'Коллектор (C)', componentHint: 'bjt' },
  { anchor: '.E', labelRu: 'Эмиттер (E)', componentHint: 'bjt' },
  { anchor: '.G', labelRu: 'Затвор (G)', componentHint: 'mosfet/jfet' },
  { anchor: '.D', labelRu: 'Сток (D)', componentHint: 'mosfet/jfet' },
  { anchor: '.S', labelRu: 'Исток (S)', componentHint: 'mosfet/jfet' },
];

const CIRCUITIKZ_BIPOLES: ReadonlySet<string> = new Set([
  'R', 'C', 'L', 'D', 'V', 'I', 'v', 'i', 'sV', 'sI', 'cV', 'cI', 'pR', 'vR', 'eC', 'vC', 'pC',
  'Do', 'zDo', 'sDo', 'leDo', 'pD', 'T', 'K', 'o-o', '*-*', 'o-*', '*-o', 'short', 'open',
  'american resistor', 'european resistor', 'american voltage source', 'european voltage source',
  'american current source', 'european current source', 'cute inductor', 'american inductor',
  'european inductor', 'resistor', 'capacitor', 'inductor', 'diode', 'zener diode', 'schottky diode',
  'led', 'photodiode', 'switch', 'spst', 'spdt', 'nos', 'ncs', 'lamp', 'bulb', 'battery', 'battery1',
  'battery2', 'isource', 'vsource', 'cisource', 'cvsource', 'ammeter', 'voltmeter', 'rmeter',
  'smeter', 'push button', 'closing switch', 'opening switch', 'generic', 'ageneric', 'tgeneric',
]);

export interface CircuitikzComponentInfo {
  kind: string;
  sourceKind: 'node' | 'bipole';
  name?: string;
  envIndex: number;
  lineNumber: number;
  startOffset: number;
  endOffset: number;
  optionsRaw?: string;
  fromCoord?: string;
  toCoord?: string;
  availableAnchors: string[];
}

function anchorsForCircuitikzKind(kind: string): string[] {
  const k = kind.toLowerCase();
  if (k.includes('op amp') || k.includes('plain amp') || k.includes('inst amp')) {
    return ['.+', '.-', '.out', '.up', '.down'];
  }
  if (k.includes('port') || k.includes('flipflop')) {
    return ['.in 1', '.in 2', '.out'];
  }
  if (k === 'npn' || k === 'pnp') {
    return ['.B', '.C', '.E'];
  }
  if (k.includes('mos') || k.includes('fet')) {
    return ['.G', '.D', '.S'];
  }
  return [];
}

export function scanCircuitikzComponents(source: string): CircuitikzComponentInfo[] {
  const lineStarts = computeLineStarts(source);
  const pkgs = extractUsepackageNames(source, lineStarts);
  const hasCircuitikzPkg = pkgs.some((p) => p.name === 'circuitikz');

  const envSet = new Set<string>(hasCircuitikzPkg ? ['circuitikz', 'tikzpicture'] : ['circuitikz']);
  const envs = scanMaskedEnvironments(source, envSet, lineStarts);
  const components: CircuitikzComponentInfo[] = [];

  for (let envIdx = 0; envIdx < envs.length; envIdx++) {
    const env = envs[envIdx];
    let p = env.bodyStart;
    const limit = env.bodyEnd;
    let lastParenText: string | undefined;

    while (p < limit) {
      const ch = source.charCodeAt(p);
      if (ch === CC_PERCENT) {
        p = skipLineComment(source, p, limit);
        continue;
      }
      if (ch === CC_LPAREN) {
        const close = findMatchingParen(source, p, limit);
        if (close !== -1) {
          lastParenText = source.slice(p, close);
          p = close;
          continue;
        }
      }
      if (ch === CC_BACKSLASH) {
        const verbEnd = trySkipVerb(source, p, limit);
        if (verbEnd !== -1) {
          p = verbEnd;
          continue;
        }
        const envSkip = trySkipVerbatimEnv(source, p, limit);
        if (envSkip !== null) {
          p = envSkip.end;
          continue;
        }
        const cw = readControlWord(source, p, limit);
        if (cw && cw.name === '\\node') {
          let cur = skipWsAndComments(source, cw.end, limit);
          const opt = readBracketArg(source, cur, limit);
          if (opt) cur = opt.close;
          const parenName = readParenArg(source, cur, limit);
          const name = parenName ? parenName.text.trim() : undefined;
          if (parenName) cur = parenName.close;
          if (opt) {
            const entries = parsePgfKeysAst(opt.text, opt.innerStart);
            const matchedShape = entries.find((e) => CIRCUITIKZ_NODE_SHAPES.has(e.keyName));
            if (matchedShape || env.envName === 'circuitikz') {
              const kind = matchedShape ? matchedShape.keyName : (entries[0]?.keyName ?? 'node');
              components.push({
                kind,
                sourceKind: 'node',
                ...(name ? { name } : {}),
                envIndex: envIdx,
                lineNumber: offsetToLine(lineStarts, p),
                startOffset: p,
                endOffset: cur,
                optionsRaw: opt.text,
                availableAnchors: anchorsForCircuitikzKind(kind),
              });
            }
          }
          p = cur;
          continue;
        }
        if (cw) {
          p = cw.end;
          continue;
        }
        p += p + 1 < limit ? 2 : 1;
        continue;
      }

      // Match `to[...]` bipole or inline `node[...]` inside circuitikz / tikzpicture with circuitikz loaded.
      if (startsWithAt(source, p, limit, 'node')) {
        const prevOk = p === env.bodyStart || !isAsciiIdentChar(source.charCodeAt(p - 1));
        const afterNode = p + 4;
        const nextOk = afterNode < limit && !isAsciiIdentChar(source.charCodeAt(afterNode));
        if (prevOk && nextOk) {
          let cur = skipWsAndComments(source, afterNode, limit);
          const opt = readBracketArg(source, cur, limit);
          if (opt) {
            cur = opt.close;
            const parenName = readParenArg(source, cur, limit);
            const name = parenName ? parenName.text.trim() : undefined;
            if (parenName) cur = parenName.close;
            const entries = parsePgfKeysAst(opt.text, opt.innerStart);
            const matchedShape = entries.find((e) => CIRCUITIKZ_NODE_SHAPES.has(e.keyName));
            if (matchedShape || env.envName === 'circuitikz') {
              const kind = matchedShape ? matchedShape.keyName : (entries[0]?.keyName ?? 'node');
              components.push({
                kind,
                sourceKind: 'node',
                ...(name ? { name } : {}),
                envIndex: envIdx,
                lineNumber: offsetToLine(lineStarts, p),
                startOffset: p,
                endOffset: cur,
                optionsRaw: opt.text,
                availableAnchors: anchorsForCircuitikzKind(kind),
              });
            }
            p = cur;
            continue;
          }
        }
      }

      if (startsWithAt(source, p, limit, 'to')) {
        const prevOk = p === env.bodyStart || !isAsciiIdentChar(source.charCodeAt(p - 1));
        const afterTo = p + 2;
        const nextOk = afterTo < limit && !isAsciiIdentChar(source.charCodeAt(afterTo));
        if (prevOk && nextOk) {
          const opt = readBracketArg(source, afterTo, limit);
          if (opt) {
            const entries = parsePgfKeysAst(opt.text, opt.innerStart);
            const bipoleEntry = entries.find((e) => CIRCUITIKZ_BIPOLES.has(e.keyName.trim()));
            if (bipoleEntry) {
              const kind = bipoleEntry.keyName.trim();
              const optMap = entriesToOptionMap(entries);
              const nameEntry = optMap['n'] || optMap['name'];
              const nextParen = readParenArg(source, opt.close, limit);
              components.push({
                kind,
                sourceKind: 'bipole',
                ...(nameEntry ? { name: nameEntry } : {}),
                envIndex: envIdx,
                lineNumber: offsetToLine(lineStarts, p),
                startOffset: p,
                endOffset: nextParen ? nextParen.close : opt.close,
                optionsRaw: opt.text,
                ...(lastParenText ? { fromCoord: lastParenText } : {}),
                ...(nextParen ? { toCoord: source.slice(nextParen.open, nextParen.close) } : {}),
                availableAnchors: anchorsForCircuitikzKind(kind),
              });
              if (nextParen) {
                lastParenText = source.slice(nextParen.open, nextParen.close);
                p = nextParen.close;
              } else {
                p = opt.close;
              }
              continue;
            }
            p = opt.close;
            continue;
          }
        }
      }

      if (ch === CC_LBRACE) {
        const bClose = findMatchingBrace(source, p, limit);
        p = bClose !== -1 ? bClose : p + 1;
        continue;
      }
      if (ch === 59) {
        lastParenText = undefined;
      }
      p++;
    }
  }

  return components;
}

export type CircuitikzRouting = '|- ' | '|-' | '-|' | '--';

export function planConnectCircuitikzPins(
  source: string,
  fromPin: string,
  toPin: string,
  routing: CircuitikzRouting = '-|',
  opts?: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const fromRes = validateAndWrapCoordRef(fromPin, 'Начальный пин circuitikz');
  if (!fromRes.ok) return failPatch(source, fromRes.errorRu, expectedDigest);
  const toRes = validateAndWrapCoordRef(toPin, 'Конечный пин circuitikz');
  if (!toRes.ok) return failPatch(source, toRes.errorRu, expectedDigest);
  const optRes = formatOptBracket(opts, 'Опции соединения circuitikz');
  if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);

  let routeOp: '|-' | '-|' | '--';
  if (routing === '|- ' || routing === '|-') {
    routeOp = '|-';
  } else if (routing === '-|') {
    routeOp = '-|';
  } else if (routing === '--') {
    routeOp = '--';
  } else {
    return failPatch(
      source,
      `Недопустимый режим трассировки circuitikz: '${String(routing)}'.`,
      expectedDigest
    );
  }

  const eol = detectDocEol(source);
  let insert = planInsertInsideLastClosedEnv(source, new Set(['circuitikz']), eol);
  if (!insert.ok) {
    insert = planInsertInsideLastClosedPicture(source, eol);
  }
  if (!insert.ok) return failPatch(source, insert.errorRu, expectedDigest);

  const stmt = `\\draw${optRes.text} ${fromRes.wrapped} ${routeOp} ${toRes.wrapped};`;
  const p = insert.plan;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: p.offset,
        endOffset: p.offset,
        replacement: `${p.prefix}${p.indent}${stmt}${p.suffix}`,
        expectedText: '',
        descriptionRu: `Соединить ${fromRes.wrapped} ${routeOp} ${toRes.wrapped}`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 4. tikz-cd
// ---------------------------------------------------------------------------

export interface TikzCdArrowInfo {
  blockIndex: number;
  arrowIndex: number;
  row: number;
  col: number;
  command: string;
  specRaw: string;
  hasBrackets: boolean;
  /** Inclusive offset of `[` (if `hasBrackets`), else insertion offset right after command. */
  specStart: number;
  /** Exclusive offset after `]` (if `hasBrackets`), else insertion offset right after command. */
  specEnd: number;
  direction?: string;
  label?: string;
  lineNumber: number;
  startOffset: number;
  endOffset: number;
}

export interface TikzCdBlockInfo {
  index: number;
  span: { start: number; end: number };
  optionsSpan?: { start: number; end: number; raw: string };
  bodyStart: number;
  bodyEnd: number;
  closed: boolean;
  lineNumber: number;
  delimiter: string;
  rowCount: number;
  arrows: TikzCdArrowInfo[];
}

function parseTikzCdSpecSummary(specRaw: string): { direction?: string; label?: string } {
  const parts = specRaw.split(',').map((s) => s.trim()).filter(Boolean);
  const direction = parts.find((p) => /^[rlud]+$/.test(p));
  const labelPart = parts.find((p) => p.startsWith('"') || p.includes('"'));
  return {
    ...(direction ? { direction } : {}),
    ...(labelPart ? { label: labelPart } : {}),
  };
}

export function scanTikzCdBlocks(source: string): TikzCdBlockInfo[] {
  const lineStarts = computeLineStarts(source);
  const envs = scanMaskedEnvironments(source, new Set(['tikzcd']), lineStarts);

  return envs.map((env, blockIndex) => {
    let delimiter = '&';
    if (env.optionsRaw !== undefined && env.optionsStart !== undefined) {
      const inner = env.optionsRaw.slice(1, env.optionsRaw.length - 1);
      const entries = parsePgfKeysAst(inner, env.optionsStart + 1);
      const optMap = entriesToOptionMap(entries);
      if (optMap['ampersand replacement']) {
        delimiter = optMap['ampersand replacement'];
      }
    }

    const rows = splitGridRowsAndCells(source, env.bodyStart, env.bodyEnd, delimiter);
    const arrows: TikzCdArrowInfo[] = [];

    for (let r = 0; r < rows.length; r++) {
      const cells = rows[r].cells;
      for (let c = 0; c < cells.length; c++) {
        const cell = cells[c];
        let p = cell.contentStart;
        const limit = cell.contentEnd;
        while (p < limit) {
          const ch = source.charCodeAt(p);
          if (ch === CC_PERCENT) {
            p = skipLineComment(source, p, limit);
            continue;
          }
          if (ch === CC_BACKSLASH) {
            const verbEnd = trySkipVerb(source, p, limit);
            if (verbEnd !== -1) {
              p = verbEnd;
              continue;
            }
            const envSkip = trySkipVerbatimEnv(source, p, limit);
            if (envSkip !== null) {
              p = envSkip.end;
              continue;
            }
            const cw = readControlWord(source, p, limit);
            if (cw && TIKZCD_ARROW_COMMANDS.has(cw.name)) {
              const opt = readBracketArg(source, cw.end, limit);
              const specRaw = opt ? opt.text : '';
              const summary = parseTikzCdSpecSummary(specRaw);
              arrows.push({
                blockIndex,
                arrowIndex: arrows.length,
                row: r,
                col: c,
                command: cw.name,
                specRaw,
                hasBrackets: opt !== null,
                specStart: opt ? opt.open : cw.end,
                specEnd: opt ? opt.close : cw.end,
                ...summary,
                lineNumber: offsetToLine(lineStarts, p),
                startOffset: p,
                endOffset: opt ? opt.close : cw.end,
              });
              p = opt ? opt.close : cw.end;
              continue;
            }
            if (cw) {
              p = cw.end;
              continue;
            }
            p += p + 1 < limit ? 2 : 1;
            continue;
          }
          p++;
        }
      }
    }

    return {
      index: blockIndex,
      span: { start: env.openStart, end: env.fullEnd },
      ...(env.optionsStart !== undefined && env.optionsEnd !== undefined && env.optionsRaw !== undefined
        ? { optionsSpan: { start: env.optionsStart, end: env.optionsEnd, raw: env.optionsRaw } }
        : {}),
      bodyStart: env.bodyStart,
      bodyEnd: env.bodyEnd,
      closed: env.closed,
      lineNumber: env.lineNumber,
      delimiter,
      rowCount: rows.length,
      arrows,
    };
  });
}

export function planPatchTikzCdArrow(
  source: string,
  blockIndex: number,
  arrowIndex: number,
  nextSpec: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const blocks = scanTikzCdBlocks(source);
  const block = blocks[blockIndex];
  if (!block) {
    return failPatch(
      source,
      `Блок tikzcd с индексом ${blockIndex} не найден.`,
      expectedDigest
    );
  }
  const arrow = block.arrows[arrowIndex];
  if (!arrow) {
    return failPatch(
      source,
      `Стрелка tikzcd[${blockIndex}][${arrowIndex}] не найдена.`,
      expectedDigest
    );
  }
  const specErr = validateCleanTexFragment(nextSpec, 'Спецификация стрелки tikz-cd');
  if (specErr) return failPatch(source, specErr, expectedDigest);

  if (arrow.hasBrackets) {
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: arrow.specStart + 1,
          endOffset: arrow.specEnd - 1,
          replacement: nextSpec,
          expectedText: arrow.specRaw,
          descriptionRu: `Обновить стрелку tikz-cd #${arrowIndex}`,
        },
      ],
      expectedDigest
    );
  }

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: arrow.specEnd,
        endOffset: arrow.specEnd,
        replacement: `[${nextSpec}]`,
        expectedText: '',
        descriptionRu: `Добавить спецификацию стрелке tikz-cd #${arrowIndex}`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 5. forest (bounded MAX_FOREST_DEPTH = 32)
// ---------------------------------------------------------------------------

export interface ForestNodeInfo {
  nodeIndex: number;
  label: string;
  labelStart: number;
  labelEnd: number;
  optionsRaw?: string;
  depth: number;
  startOffset: number;
  endOffset: number;
  lineNumber: number;
  children: ForestNodeInfo[];
}

export interface ForestTreeInfo {
  index: number;
  span: { start: number; end: number };
  optionsRaw?: string;
  bodyStart: number;
  bodyEnd: number;
  closed: boolean;
  lineNumber: number;
  root: ForestNodeInfo | null;
  nodeCount: number;
  truncated: boolean;
  truncationReason?: string;
}

function splitForestHeader(
  source: string,
  headerStart: number,
  headerEnd: number
): { labelStart: number; labelEnd: number; optionsRaw?: string } {
  let braceDepth = 0;
  let parenDepth = 0;
  let p = headerStart;
  while (p < headerEnd) {
    const ch = source.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(source, p, headerEnd);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(source, p, headerEnd);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      p += p + 1 < headerEnd ? 2 : 1;
      continue;
    }
    if (ch === CC_LBRACE) {
      braceDepth++;
      p++;
      continue;
    }
    if (ch === CC_RBRACE) {
      if (braceDepth > 0) braceDepth--;
      p++;
      continue;
    }
    if (braceDepth === 0) {
      if (ch === CC_LPAREN) {
        parenDepth++;
        p++;
        continue;
      }
      if (ch === CC_RPAREN) {
        if (parenDepth > 0) parenDepth--;
        p++;
        continue;
      }
      if (parenDepth === 0 && ch === CC_COMMA) {
        const lbl = trimCodeSpan(source, headerStart, p);
        const opt = trimCodeSpan(source, p + 1, headerEnd);
        return {
          labelStart: lbl.start,
          labelEnd: lbl.end,
          ...(opt.end > opt.start ? { optionsRaw: source.slice(opt.start, opt.end) } : {}),
        };
      }
    }
    p++;
  }
  const lbl = trimCodeSpan(source, headerStart, headerEnd);
  return { labelStart: lbl.start, labelEnd: lbl.end };
}

function parseForestBracketNode(
  source: string,
  openPos: number,
  limit: number,
  depth: number,
  lineStarts: readonly number[],
  state: { nextIndex: number; truncated: boolean; truncationReason?: string }
): ForestNodeInfo | null {
  if (depth > MAX_FOREST_DEPTH) {
    state.truncated = true;
    state.truncationReason = `Превышена максимальная глубина дерева forest (MAX_FOREST_DEPTH = ${MAX_FOREST_DEPTH}).`;
    return null;
  }
  const closePos = findMatchingBracket(source, openPos, limit, 256);
  if (closePos === -1) return null;

  const innerStart = openPos + 1;
  const innerEnd = closePos - 1;

  // Locate first top-level `[` child (respecting `{...}`, comments, escapes).
  let firstChildOpen = -1;
  let braceDepth = 0;
  let p = innerStart;
  while (p < innerEnd) {
    const ch = source.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(source, p, innerEnd);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(source, p, innerEnd);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      p += p + 1 < innerEnd ? 2 : 1;
      continue;
    }
    if (ch === CC_LBRACE) {
      braceDepth++;
      p++;
      continue;
    }
    if (ch === CC_RBRACE) {
      if (braceDepth > 0) braceDepth--;
      p++;
      continue;
    }
    if (braceDepth === 0 && ch === CC_LBRACKET) {
      firstChildOpen = p;
      break;
    }
    p++;
  }

  const headerEnd = firstChildOpen !== -1 ? firstChildOpen : innerEnd;
  const header = splitForestHeader(source, innerStart, headerEnd);
  const node: ForestNodeInfo = {
    nodeIndex: state.nextIndex++,
    label: source.slice(header.labelStart, header.labelEnd),
    labelStart: header.labelStart,
    labelEnd: header.labelEnd,
    ...(header.optionsRaw !== undefined ? { optionsRaw: header.optionsRaw } : {}),
    depth,
    startOffset: openPos,
    endOffset: closePos,
    lineNumber: offsetToLine(lineStarts, openPos),
    children: [],
  };

  if (firstChildOpen !== -1) {
    let cur = firstChildOpen;
    while (cur < innerEnd) {
      cur = skipWsAndComments(source, cur, innerEnd);
      if (cur >= innerEnd) break;
      if (source.charCodeAt(cur) === CC_LBRACKET) {
        const child = parseForestBracketNode(
          source,
          cur,
          innerEnd,
          depth + 1,
          lineStarts,
          state
        );
        if (child) {
          node.children.push(child);
          cur = child.endOffset;
          continue;
        }
        const skipClose = findMatchingBracket(source, cur, innerEnd, 256);
        cur = skipClose !== -1 ? skipClose : innerEnd;
        continue;
      }
      cur++;
    }
  }

  return node;
}

function findForestNodeByIndex(node: ForestNodeInfo | null, targetIndex: number): ForestNodeInfo | null {
  if (!node) return null;
  if (node.nodeIndex === targetIndex) return node;
  for (let i = 0; i < node.children.length; i++) {
    const hit = findForestNodeByIndex(node.children[i], targetIndex);
    if (hit) return hit;
  }
  return null;
}

export function parseForestTree(source: string): ForestTreeInfo[] {
  const lineStarts = computeLineStarts(source);
  const envs = scanMaskedEnvironments(source, new Set(['forest']), lineStarts);

  return envs.map((env, index) => {
    // Skip preamble options such as `for tree={...}` until the root `[` node.
    let rootOpen = -1;
    let braceDepth = 0;
    let p = env.bodyStart;
    while (p < env.bodyEnd) {
      const ch = source.charCodeAt(p);
      if (ch === CC_PERCENT) {
        p = skipLineComment(source, p, env.bodyEnd);
        continue;
      }
      if (ch === CC_BACKSLASH) {
        const verbEnd = trySkipVerb(source, p, env.bodyEnd);
        if (verbEnd !== -1) {
          p = verbEnd;
          continue;
        }
        p += p + 1 < env.bodyEnd ? 2 : 1;
        continue;
      }
      if (ch === CC_LBRACE) {
        braceDepth++;
        p++;
        continue;
      }
      if (ch === CC_RBRACE) {
        if (braceDepth > 0) braceDepth--;
        p++;
        continue;
      }
      if (braceDepth === 0 && ch === CC_LBRACKET) {
        rootOpen = p;
        break;
      }
      p++;
    }

    const state: { nextIndex: number; truncated: boolean; truncationReason?: string } = {
      nextIndex: 0,
      truncated: false,
    };
    const root =
      rootOpen !== -1
        ? parseForestBracketNode(source, rootOpen, env.bodyEnd, 1, lineStarts, state)
        : null;

    return {
      index,
      span: { start: env.openStart, end: env.fullEnd },
      ...(env.optionsRaw !== undefined ? { optionsRaw: env.optionsRaw } : {}),
      bodyStart: env.bodyStart,
      bodyEnd: env.bodyEnd,
      closed: env.closed,
      lineNumber: env.lineNumber,
      root,
      nodeCount: state.nextIndex,
      truncated: state.truncated,
      ...(state.truncationReason ? { truncationReason: state.truncationReason } : {}),
    };
  });
}

export function planPatchForestNode(
  source: string,
  nodeIndex: number,
  nextLabel: string,
  expectedDigest?: string,
  forestIndex = 0
): MultiSpanPatchResult {
  const trees = parseForestTree(source);
  const tree = trees[forestIndex];
  if (!tree) {
    return failPatch(
      source,
      `Дерево forest с индексом ${forestIndex} не найдено.`,
      expectedDigest
    );
  }
  const node = findForestNodeByIndex(tree.root, nodeIndex);
  if (!node) {
    return failPatch(
      source,
      `Узел forest[${forestIndex}][${nodeIndex}] не найден.`,
      expectedDigest
    );
  }
  const err = validateCleanTexFragment(nextLabel, 'Метка узла forest');
  if (err) return failPatch(source, err, expectedDigest);

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: node.labelStart,
        endOffset: node.labelEnd,
        replacement: nextLabel,
        expectedText: node.label,
        descriptionRu: `Обновить метку узла forest #${nodeIndex}`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 6. chemfig + modiagram + mhchem
// ---------------------------------------------------------------------------

export interface ChemfigMarkerInfo {
  tag: string;
  chemfigIndex: number;
  startOffset: number;
  endOffset: number;
  lineNumber: number;
}

export function scanChemfigMarkers(source: string): ChemfigMarkerInfo[] {
  const lineStarts = computeLineStarts(source);
  const markers: ChemfigMarkerInfo[] = [];
  const len = source.length;
  let p = 0;
  let chemfigIndex = 0;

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
      if (cw && cw.name === '\\chemfig') {
        let cur = skipWsAndComments(source, cw.end, len);
        const opt = readBracketArg(source, cur, len);
        if (opt) cur = opt.close;
        const arg = readBracedArg(source, cur, len);
        if (arg) {
          let q = arg.innerStart;
          while (q < arg.innerEnd) {
            const qch = source.charCodeAt(q);
            if (qch === CC_PERCENT) {
              q = skipLineComment(source, q, arg.innerEnd);
              continue;
            }
            if (qch === CC_BACKSLASH) {
              const innerVerbEnd = trySkipVerb(source, q, arg.innerEnd);
              if (innerVerbEnd !== -1) {
                q = innerVerbEnd;
                continue;
              }
              q += q + 1 < arg.innerEnd ? 2 : 1;
              continue;
            }
            if (qch === 64 && q + 1 < arg.innerEnd && source.charCodeAt(q + 1) === CC_LBRACE) {
              // '@' followed by '{tag}'
              const closeBrace = findMatchingBrace(source, q + 1, arg.innerEnd);
              if (closeBrace !== -1) {
                const tag = source.slice(q + 2, closeBrace - 1).trim();
                if (tag) {
                  markers.push({
                    tag,
                    chemfigIndex,
                    startOffset: q,
                    endOffset: closeBrace,
                    lineNumber: offsetToLine(lineStarts, q),
                  });
                }
                q = closeBrace;
                continue;
              }
            }
            q++;
          }
          chemfigIndex++;
          p = arg.close;
          continue;
        }
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }

  return markers;
}

export interface ChemfigChemmoveOptions {
  arrowOpts?: string;
  pathOpts?: string;
  bend?: string;
}

function findLastChemmoveBlock(source: string): { openStart: number; argInnerEnd: number } | null {
  const len = source.length;
  let last: { openStart: number; argInnerEnd: number } | null = null;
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
      if (cw && cw.name === '\\chemmove') {
        let cur = skipWsAndComments(source, cw.end, len);
        const opt = readBracketArg(source, cur, len);
        if (opt) cur = opt.close;
        const arg = readBracedArg(source, cur, len);
        if (arg) {
          last = { openStart: p, argInnerEnd: arg.innerEnd };
          p = arg.close;
          continue;
        }
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }
  return last;
}

export function planAddChemfigChemmove(
  source: string,
  fromTag: string,
  toTag: string,
  opts?: ChemfigChemmoveOptions,
  expectedDigest?: string
): MultiSpanPatchResult {
  const eFrom = validateIdentifier(fromTag, 'fromTag');
  if (eFrom) return failPatch(source, eFrom, expectedDigest);
  const eTo = validateIdentifier(toTag, 'toTag');
  if (eTo) return failPatch(source, eTo, expectedDigest);

  const arrowOptsRaw = opts?.arrowOpts?.trim() || '->, shorten <=2pt, shorten >=2pt';
  const arrowErr = validateCleanTexFragment(arrowOptsRaw, 'arrowOpts');
  if (arrowErr) return failPatch(source, arrowErr, expectedDigest);

  const pathOptsRaw = opts?.pathOpts?.trim() || (opts?.bend ? `bend left=${opts.bend.trim()}` : 'bend left=30');
  const pathErr = validateCleanTexFragment(pathOptsRaw, 'pathOpts');
  if (pathErr) return failPatch(source, pathErr, expectedDigest);

  const drawStmt = `\\draw[${arrowOptsRaw}] (${fromTag.trim()}) to[${pathOptsRaw}] (${toTag.trim()});`;
  const eol = detectDocEol(source);
  const existing = findLastChemmoveBlock(source);

  if (existing) {
    const ls = lineStartAt(source, existing.argInnerEnd);
    const prefixOnLine = source.slice(ls, existing.argInnerEnd);
    const onlyWs = prefixOnLine.trim().length === 0;
    const insertAt = onlyWs ? ls : existing.argInnerEnd;
    const replacement = onlyWs
      ? `${prefixOnLine}  ${drawStmt}${eol}`
      : `${eol}  ${drawStmt}${eol}`;
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: insertAt,
          endOffset: insertAt,
          replacement,
          expectedText: '',
          descriptionRu: `Добавить стрелку \\chemmove (${fromTag.trim()} -> ${toTag.trim()})`,
        },
      ],
      expectedDigest
    );
  }

  const endDocPos = source.lastIndexOf('\\end{document}');
  const block = `\\chemmove{${eol}  ${drawStmt}${eol}}`;
  if (endDocPos !== -1) {
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: endDocPos,
          endOffset: endDocPos,
          replacement: `${block}${eol}`,
          expectedText: '',
          descriptionRu: `Создать блок \\chemmove (${fromTag.trim()} -> ${toTag.trim()})`,
        },
      ],
      expectedDigest
    );
  }

  const needsLeadingEol = source.length > 0 && !source.endsWith('\n');
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: source.length,
        endOffset: source.length,
        replacement: `${needsLeadingEol ? eol : ''}${block}${eol}`,
        expectedText: '',
        descriptionRu: `Создать блок \\chemmove (${fromTag.trim()} -> ${toTag.trim()})`,
      },
    ],
    expectedDigest
  );
}

export interface ModiagramCommandInfo {
  command: string;
  argsRaw: string;
  lineNumber: number;
  offset: number;
}

export interface ModiagramBlockInfo {
  index: number;
  envName: string;
  span: { start: number; end: number };
  optionsRaw?: string;
  closed: boolean;
  lineNumber: number;
  commands: ModiagramCommandInfo[];
}

export interface MhchemCallInfo {
  command: '\\ce' | '\\pu';
  content: string;
  startOffset: number;
  endOffset: number;
  contentStart: number;
  contentEnd: number;
  lineNumber: number;
}

export interface ModiagramAndMhchemResult {
  modiagrams: ModiagramBlockInfo[];
  mhchemCalls: MhchemCallInfo[];
}

const MODIAGRAM_CMDS: ReadonlySet<string> = new Set([
  '\\atom',
  '\\AO',
  '\\molecule',
  '\\MO',
  '\\EnergyAxis',
  '\\connect',
  '\\Name',
]);

export function scanModiagramAndMhchem(source: string): ModiagramAndMhchemResult {
  const lineStarts = computeLineStarts(source);
  const envs = scanMaskedEnvironments(source, MODIAGRAM_ENVS, lineStarts);

  const modiagrams: ModiagramBlockInfo[] = envs.map((env, index) => {
    const commands: ModiagramCommandInfo[] = [];
    let p = env.bodyStart;
    while (p < env.bodyEnd) {
      const ch = source.charCodeAt(p);
      if (ch === CC_PERCENT) {
        p = skipLineComment(source, p, env.bodyEnd);
        continue;
      }
      if (ch === CC_BACKSLASH) {
        const verbEnd = trySkipVerb(source, p, env.bodyEnd);
        if (verbEnd !== -1) {
          p = verbEnd;
          continue;
        }
        const cw = readControlWord(source, p, env.bodyEnd);
        if (cw && MODIAGRAM_CMDS.has(cw.name)) {
          let end = cw.end;
          const opt = readBracketArg(source, end, env.bodyEnd);
          if (opt) end = opt.close;
          let argCount = 0;
          while (argCount < 3) {
            const arg = readBracedArg(source, end, env.bodyEnd);
            if (!arg) break;
            end = arg.close;
            argCount++;
          }
          commands.push({
            command: cw.name,
            argsRaw: source.slice(cw.end, end).trim(),
            lineNumber: offsetToLine(lineStarts, p),
            offset: p,
          });
          p = end;
          continue;
        }
        if (cw) {
          p = cw.end;
          continue;
        }
        p += p + 1 < env.bodyEnd ? 2 : 1;
        continue;
      }
      p++;
    }
    return {
      index,
      envName: env.envName,
      span: { start: env.openStart, end: env.fullEnd },
      ...(env.optionsRaw !== undefined ? { optionsRaw: env.optionsRaw } : {}),
      closed: env.closed,
      lineNumber: env.lineNumber,
      commands,
    };
  });

  const mhchemCalls: MhchemCallInfo[] = [];
  const len = source.length;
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
      if (cw && (cw.name === '\\ce' || cw.name === '\\pu')) {
        let cur = skipWsAndComments(source, cw.end, len);
        const opt = readBracketArg(source, cur, len);
        if (opt) cur = opt.close;
        const arg = readBracedArg(source, cur, len);
        if (arg) {
          mhchemCalls.push({
            command: cw.name,
            content: arg.text,
            startOffset: p,
            endOffset: arg.close,
            contentStart: arg.innerStart,
            contentEnd: arg.innerEnd,
            lineNumber: offsetToLine(lineStarts, p),
          });
          p = arg.close;
          continue;
        }
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }

  return { modiagrams, mhchemCalls };
}

// ---------------------------------------------------------------------------
// 7. tikz-3dplot
// ---------------------------------------------------------------------------

export interface TdplotCameraInfo {
  found: boolean;
  thetaDeg: number;
  phiDeg: number;
  thetaRaw?: string;
  phiRaw?: string;
  thetaSpan?: { start: number; end: number };
  phiSpan?: { start: number; end: number };
  span?: { start: number; end: number };
  lineNumber?: number;
}

export interface TdplotProjectionResult {
  x: number;
  y: number;
  depth: number;
}

export function parseTdplotCamera(source: string): TdplotCameraInfo {
  const lineStarts = computeLineStarts(source);
  const len = source.length;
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
      if (cw && cw.name === '\\tdplotsetmaincoords') {
        const thetaArg = readBracedArg(source, cw.end, len);
        const phiArg = thetaArg ? readBracedArg(source, thetaArg.close, len) : null;
        if (thetaArg && phiArg) {
          const thetaVal = Number(thetaArg.text.trim());
          const phiVal = Number(phiArg.text.trim());
          return {
            found: true,
            thetaDeg: Number.isFinite(thetaVal) ? thetaVal : 60,
            phiDeg: Number.isFinite(phiVal) ? phiVal : 110,
            thetaRaw: thetaArg.text,
            phiRaw: phiArg.text,
            thetaSpan: { start: thetaArg.innerStart, end: thetaArg.innerEnd },
            phiSpan: { start: phiArg.innerStart, end: phiArg.innerEnd },
            span: { start: p, end: phiArg.close },
            lineNumber: offsetToLine(lineStarts, p),
          };
        }
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }

  return { found: false, thetaDeg: 60, phiDeg: 110 };
}

/**
 * Exact `tikz-3dplot.sty` orthographic projection for `\tdplotsetmaincoords{thetaDeg}{phiDeg}`:
 * right-handed orthonormal screen frame with `phi` rotated from `-y` and `theta` polar from `+z`.
 */
export function projectTdplot3d(
  x: number,
  y: number,
  z: number,
  thetaDeg: number,
  phiDeg: number
): TdplotProjectionResult {
  const th = (thetaDeg * Math.PI) / 180;
  const ph = (phiDeg * Math.PI) / 180;
  const sinT = Math.sin(th);
  const cosT = Math.cos(th);
  const sinP = Math.sin(ph);
  const cosP = Math.cos(ph);
  return {
    x: x * cosP + y * sinP,
    y: -x * cosT * sinP + y * cosT * cosP + z * sinT,
    depth: x * sinT * sinP - y * sinT * cosP + z * cosT,
  };
}

export function planSetTdplotCamera(
  source: string,
  thetaDeg: number,
  phiDeg: number,
  expectedDigest?: string
): MultiSpanPatchResult {
  if (!Number.isFinite(thetaDeg) || !Number.isFinite(phiDeg)) {
    return failPatch(
      source,
      'Углы камеры tikz-3dplot (theta, phi) должны быть конечными числами.',
      expectedDigest
    );
  }
  const thetaStr = formatNum(thetaDeg, 4);
  const phiStr = formatNum(phiDeg, 4);
  const existing = parseTdplotCamera(source);

  if (existing.found && existing.thetaSpan && existing.phiSpan) {
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: existing.thetaSpan.start,
          endOffset: existing.thetaSpan.end,
          replacement: thetaStr,
          expectedText: existing.thetaRaw,
          descriptionRu: `Обновить угол камеры theta=${thetaStr}`,
        },
        {
          startOffset: existing.phiSpan.start,
          endOffset: existing.phiSpan.end,
          replacement: phiStr,
          expectedText: existing.phiRaw,
          descriptionRu: `Обновить угол камеры phi=${phiStr}`,
        },
      ],
      expectedDigest
    );
  }

  const eol = detectDocEol(source);
  const cmd = `\\tdplotsetmaincoords{${thetaStr}}{${phiStr}}${eol}`;
  const picIdx = source.indexOf('\\begin{tikzpicture}');
  if (picIdx !== -1) {
    const ls = lineStartAt(source, picIdx);
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: ls,
          endOffset: ls,
          replacement: cmd,
          expectedText: '',
          descriptionRu: `Добавить камеру tikz-3dplot (${thetaStr}, ${phiStr})`,
        },
      ],
      expectedDigest
    );
  }

  const docIdx = source.indexOf('\\begin{document}');
  const insertAt = docIdx !== -1 ? lineStartAt(source, docIdx) : 0;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: insertAt,
        endOffset: insertAt,
        replacement: cmd,
        expectedText: '',
        descriptionRu: `Добавить камеру tikz-3dplot (${thetaStr}, ${phiStr})`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 8. tikz-optics
// ---------------------------------------------------------------------------

export type OpticsElementKind =
  | 'lens'
  | 'concave lens'
  | 'mirror'
  | 'beam splitter'
  | 'screen'
  | 'laser'
  | 'slit';

export interface OpticsElementInfo {
  kind: string;
  name?: string;
  atRaw?: string;
  optionsRaw?: string;
  lineNumber: number;
  startOffset: number;
  endOffset: number;
}

export function scanOpticsElements(source: string): OpticsElementInfo[] {
  const lineStarts = computeLineStarts(source);
  const envs = scanMaskedEnvironments(source, new Set(['tikzpicture']), lineStarts);
  const elements: OpticsElementInfo[] = [];

  for (let envIdx = 0; envIdx < envs.length; envIdx++) {
    const env = envs[envIdx];
    let p = env.bodyStart;
    const limit = env.bodyEnd;
    while (p < limit) {
      const ch = source.charCodeAt(p);
      if (ch === CC_PERCENT) {
        p = skipLineComment(source, p, limit);
        continue;
      }
      if (ch === CC_BACKSLASH) {
        const verbEnd = trySkipVerb(source, p, limit);
        if (verbEnd !== -1) {
          p = verbEnd;
          continue;
        }
        const envSkip = trySkipVerbatimEnv(source, p, limit);
        if (envSkip !== null) {
          p = envSkip.end;
          continue;
        }
        const cw = readControlWord(source, p, limit);
        if (cw && cw.name === '\\node') {
          let cur = skipWsAndComments(source, cw.end, limit);
          const opt = readBracketArg(source, cur, limit);
          if (opt) cur = opt.close;
          const nameParen = readParenArg(source, cur, limit);
          const name = nameParen ? nameParen.text.trim() : undefined;
          if (nameParen) cur = nameParen.close;
          let atRaw: string | undefined;
          const afterWs = skipWsAndComments(source, cur, limit);
          if (startsWithAt(source, afterWs, limit, 'at')) {
            const afterAt = afterWs + 2;
            if (afterAt >= limit || !isAsciiIdentChar(source.charCodeAt(afterAt))) {
              const atParen = readParenArg(source, afterAt, limit);
              if (atParen) {
                atRaw = source.slice(atParen.open, atParen.close);
                cur = atParen.close;
              }
            }
          }
          if (opt) {
            const entries = parsePgfKeysAst(opt.text, opt.innerStart);
            const matched = entries.find(
              (e) => e.keyName !== 'optics' && OPTICS_ALL_KEYS.has(e.keyName)
            );
            const hasOptics = hasKey(entries, 'optics');
            if (matched || hasOptics) {
              elements.push({
                kind: matched ? matched.keyName : 'optics',
                ...(name ? { name } : {}),
                ...(atRaw ? { atRaw } : {}),
                optionsRaw: opt.text,
                lineNumber: offsetToLine(lineStarts, p),
                startOffset: p,
                endOffset: cur,
              });
            }
          }
          p = cur;
          continue;
        }
        if (cw) {
          p = cw.end;
          continue;
        }
        p += p + 1 < limit ? 2 : 1;
        continue;
      }
      p++;
    }
  }

  return elements;
}

export function planInsertOpticsElement(
  source: string,
  kind: OpticsElementKind,
  atCoord: string,
  name?: string,
  opts?: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  if (!OPTICS_INSERT_KINDS.has(kind)) {
    return failPatch(
      source,
      `Неподдерживаемый оптический элемент tikz-optics: '${String(kind)}'.`,
      expectedDigest
    );
  }
  const coordRes = validateAndWrapCoordRef(atCoord, 'Координата оптического элемента');
  if (!coordRes.ok) return failPatch(source, coordRes.errorRu, expectedDigest);

  let namePart = '';
  if (name !== undefined && name.trim() !== '') {
    const nameErr = validateIdentifier(name, 'Имя оптического элемента');
    if (nameErr) return failPatch(source, nameErr, expectedDigest);
    namePart = ` (${name.trim()})`;
  }

  const optParts: string[] = ['optics', kind];
  if (opts !== undefined && opts.trim() !== '') {
    const optErr = validateCleanTexFragment(opts, 'Опции tikz-optics');
    if (optErr) return failPatch(source, optErr, expectedDigest);
    optParts.push(opts.trim());
  }

  const eol = detectDocEol(source);
  const insert = planInsertInsideLastClosedPicture(source, eol);
  if (!insert.ok) return failPatch(source, insert.errorRu, expectedDigest);

  const stmt = `\\node[${optParts.join(', ')}]${namePart} at ${coordRes.wrapped} {};`;
  const p = insert.plan;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: p.offset,
        endOffset: p.offset,
        replacement: `${p.prefix}${p.indent}${stmt}${p.suffix}`,
        expectedText: '',
        descriptionRu: `Добавить оптический элемент '${kind}'`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 9. stanli
// ---------------------------------------------------------------------------

export type StanliElementKind =
  | 'point'
  | 'beam'
  | 'support'
  | 'hinge'
  | 'load'
  | 'lineload'
  | 'dimensioning';

export interface StanliElementInfo {
  kind: string;
  name?: string;
  argsRaw: string;
  lineNumber: number;
  startOffset: number;
  endOffset: number;
}

export interface StanliInsertArgs {
  type?: string;
  name?: string;
  x?: number | string;
  y?: number | string;
  pt?: string;
  ptA?: string;
  ptB?: string;
  ptC?: string;
  rotation?: number | string;
  angle?: number | string;
  length?: number | string;
  offset?: number | string;
  startVal?: number | string;
  endVal?: number | string;
  dist?: number | string;
  step?: number | string;
  pos?: number | string;
  label?: string;
  opt1?: string;
  opt2?: string;
}

export function scanStanliElements(source: string): StanliElementInfo[] {
  const lineStarts = computeLineStarts(source);
  const elements: StanliElementInfo[] = [];
  const len = source.length;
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
      if (cw && STANLI_COMMANDS.has(cw.name)) {
        let end = cw.end;
        let firstArg: string | undefined;
        let count = 0;
        while (count < 5) {
          const b = readBracedArg(source, end, len);
          if (!b) break;
          if (count === 0) firstArg = b.text.trim();
          end = b.close;
          count++;
        }
        let optCount = 0;
        while (optCount < 4) {
          const opt = readBracketArg(source, end, len);
          if (!opt) break;
          end = opt.close;
          optCount++;
        }
        const kind = cw.name.slice(1);
        elements.push({
          kind,
          ...(kind === 'point' && firstArg ? { name: firstArg } : {}),
          argsRaw: source.slice(cw.end, end).trim(),
          lineNumber: offsetToLine(lineStarts, p),
          startOffset: p,
          endOffset: end,
        });
        p = end;
        continue;
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }

  return elements;
}

function appendOptionalStanliBrackets(
  values: ReadonlyArray<number | string | undefined>,
  labelPrefix: string
): { ok: true; suffix: string } | { ok: false; errorRu: string } {
  let suffix = '';
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) break;
    const res = formatScalarArg(v, `${labelPrefix}[${i}]`);
    if (!res.ok) return res;
    suffix += `[${res.text}]`;
  }
  return { ok: true, suffix };
}

export function planInsertStanliElement(
  source: string,
  kind: StanliElementKind,
  args: StanliInsertArgs,
  expectedDigest?: string
): MultiSpanPatchResult {
  const stanliType = args.type !== undefined ? args.type.trim() : '1';
  const typeErr = validateCleanTexFragment(stanliType, 'type');
  if (typeErr) return failPatch(source, typeErr, expectedDigest);

  const reqId = (val: string | undefined, label: string): string | null => {
    if (val === undefined) return `${label}: имя точки обязательно.`;
    return validateIdentifier(val, label);
  };

  let stmt = '';
  let desc = '';

  switch (kind) {
    case 'point': {
      const eN = reqId(args.name, 'name');
      if (eN) return failPatch(source, eN, expectedDigest);
      const xRes = formatScalarArg(args.x, 'x');
      if (!xRes.ok) return failPatch(source, xRes.errorRu, expectedDigest);
      const yRes = formatScalarArg(args.y, 'y');
      if (!yRes.ok) return failPatch(source, yRes.errorRu, expectedDigest);
      stmt = `\\point{${args.name!.trim()}}{${xRes.text}}{${yRes.text}}`;
      desc = `Добавить точку stanli '${args.name!.trim()}'`;
      break;
    }
    case 'beam': {
      const eA = reqId(args.ptA, 'ptA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.ptB, 'ptB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const optRes = appendOptionalStanliBrackets([args.opt1, args.opt2], 'beam');
      if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);
      stmt = `\\beam{${stanliType}}{${args.ptA!.trim()}}{${args.ptB!.trim()}}${optRes.suffix}`;
      desc = `Добавить стержень stanli (${args.ptA!.trim()}–${args.ptB!.trim()})`;
      break;
    }
    case 'support': {
      const eP = reqId(args.pt, 'pt');
      if (eP) return failPatch(source, eP, expectedDigest);
      const optRes = appendOptionalStanliBrackets([args.rotation], 'support');
      if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);
      stmt = `\\support{${stanliType}}{${args.pt!.trim()}}${optRes.suffix}`;
      desc = `Добавить опору stanli в '${args.pt!.trim()}'`;
      break;
    }
    case 'hinge': {
      const eP = reqId(args.pt, 'pt');
      if (eP) return failPatch(source, eP, expectedDigest);
      const optRes = appendOptionalStanliBrackets([args.ptA, args.ptB, args.ptC], 'hinge');
      if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);
      stmt = `\\hinge{${stanliType}}{${args.pt!.trim()}}${optRes.suffix}`;
      desc = `Добавить шарнир stanli в '${args.pt!.trim()}'`;
      break;
    }
    case 'load': {
      const eP = reqId(args.pt, 'pt');
      if (eP) return failPatch(source, eP, expectedDigest);
      const optRes = appendOptionalStanliBrackets([args.angle, args.length, args.offset], 'load');
      if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);
      stmt = `\\load{${stanliType}}{${args.pt!.trim()}}${optRes.suffix}`;
      desc = `Добавить нагрузку stanli в '${args.pt!.trim()}'`;
      break;
    }
    case 'lineload': {
      const eA = reqId(args.ptA, 'ptA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.ptB, 'ptB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const optRes = appendOptionalStanliBrackets(
        [args.startVal, args.endVal, args.dist, args.step],
        'lineload'
      );
      if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);
      stmt = `\\lineload{${stanliType}}{${args.ptA!.trim()}}{${args.ptB!.trim()}}${optRes.suffix}`;
      desc = `Добавить распределённую нагрузку stanli (${args.ptA!.trim()}–${args.ptB!.trim()})`;
      break;
    }
    case 'dimensioning': {
      const eA = reqId(args.ptA, 'ptA');
      if (eA) return failPatch(source, eA, expectedDigest);
      const eB = reqId(args.ptB, 'ptB');
      if (eB) return failPatch(source, eB, expectedDigest);
      const posRes = formatScalarArg(args.pos, 'pos');
      if (!posRes.ok) return failPatch(source, posRes.errorRu, expectedDigest);
      const optRes = appendOptionalStanliBrackets([args.label], 'dimensioning');
      if (!optRes.ok) return failPatch(source, optRes.errorRu, expectedDigest);
      stmt = `\\dimensioning{${stanliType}}{${args.ptA!.trim()}}{${args.ptB!.trim()}}{${posRes.text}}${optRes.suffix}`;
      desc = `Добавить размерную линию stanli (${args.ptA!.trim()}–${args.ptB!.trim()})`;
      break;
    }
    default:
      return failPatch(source, `Неподдерживаемый элемент stanli: '${String(kind)}'.`, expectedDigest);
  }

  const eol = detectDocEol(source);
  const insert = planInsertInsideLastClosedPicture(source, eol);
  if (!insert.ok) return failPatch(source, insert.errorRu, expectedDigest);
  const p = insert.plan;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: p.offset,
        endOffset: p.offset,
        replacement: `${p.prefix}${p.indent}${stmt}${p.suffix}`,
        expectedText: '',
        descriptionRu: desc,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 10. tikz-dimline (SC-PKG-004)
// ---------------------------------------------------------------------------

export interface DimlineInfo {
  index: number;
  optionsRaw?: string;
  optionsStart?: number;
  optionsEnd?: number;
  pointA: string;
  pointAStart: number;
  pointAEnd: number;
  pointB: string;
  pointBStart: number;
  pointBEnd: number;
  labelTex: string;
  labelStart: number;
  labelEnd: number;
  lineNumber: number;
  startOffset: number;
  endOffset: number;
}

export function scanDimlines(source: string): DimlineInfo[] {
  const lineStarts = computeLineStarts(source);
  const results: DimlineInfo[] = [];
  const len = source.length;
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
      if (cw && cw.name === '\\dimline') {
        let cur = skipWsAndComments(source, cw.end, len);
        const opt = readBracketArg(source, cur, len);
        if (opt) cur = opt.close;
        const argA = readBracedArg(source, cur, len);
        const argB = argA ? readBracedArg(source, argA.close, len) : null;
        const argL = argB ? readBracedArg(source, argB.close, len) : null;
        if (argA && argB && argL) {
          results.push({
            index: results.length,
            ...(opt
              ? {
                  optionsRaw: opt.text,
                  optionsStart: opt.open,
                  optionsEnd: opt.close,
                }
              : {}),
            pointA: argA.text,
            pointAStart: argA.innerStart,
            pointAEnd: argA.innerEnd,
            pointB: argB.text,
            pointBStart: argB.innerStart,
            pointBEnd: argB.innerEnd,
            labelTex: argL.text,
            labelStart: argL.innerStart,
            labelEnd: argL.innerEnd,
            lineNumber: offsetToLine(lineStarts, p),
            startOffset: p,
            endOffset: argL.close,
          });
          p = argL.close;
          continue;
        }
      }
      if (cw) {
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }

  return results;
}

export interface DimlinePatchOptions {
  dimlineIndex?: number;
  optionsRaw?: string;
}

export function planInsertOrPatchDimline(
  source: string,
  pointA: string,
  pointB: string,
  labelTex: string,
  opts?: DimlinePatchOptions,
  expectedDigest?: string
): MultiSpanPatchResult {
  const errA = validateCleanTexFragment(pointA, 'pointA');
  if (errA) return failPatch(source, errA, expectedDigest);
  const errB = validateCleanTexFragment(pointB, 'pointB');
  if (errB) return failPatch(source, errB, expectedDigest);
  const errL = validateCleanTexFragment(labelTex, 'labelTex');
  if (errL) return failPatch(source, errL, expectedDigest);
  if (opts?.optionsRaw !== undefined) {
    const errO = validateCleanTexFragment(opts.optionsRaw, 'optionsRaw');
    if (errO) return failPatch(source, errO, expectedDigest);
  }

  if (opts?.dimlineIndex !== undefined) {
    const existingList = scanDimlines(source);
    const target = existingList[opts.dimlineIndex];
    if (!target) {
      return failPatch(
        source,
        `Размерная линия \\dimline #${opts.dimlineIndex} не найдена.`,
        expectedDigest
      );
    }
    const items: MultiSpanPatchItem[] = [];
    if (opts.optionsRaw !== undefined) {
      const cleanOpt = opts.optionsRaw.trim();
      if (target.optionsStart !== undefined && target.optionsEnd !== undefined && target.optionsRaw !== undefined) {
        items.push({
          startOffset: target.optionsStart,
          endOffset: target.optionsEnd,
          replacement: cleanOpt ? `[${cleanOpt}]` : '',
          expectedText: `[${target.optionsRaw}]`,
          descriptionRu: 'Обновить опции \\dimline',
        });
      } else if (cleanOpt) {
        const insertAt = target.startOffset + '\\dimline'.length;
        items.push({
          startOffset: insertAt,
          endOffset: insertAt,
          replacement: `[${cleanOpt}]`,
          expectedText: '',
          descriptionRu: 'Добавить опции \\dimline',
        });
      }
    }
    items.push(
      {
        startOffset: target.pointAStart,
        endOffset: target.pointAEnd,
        replacement: pointA,
        expectedText: target.pointA,
        descriptionRu: 'Обновить pointA \\dimline',
      },
      {
        startOffset: target.pointBStart,
        endOffset: target.pointBEnd,
        replacement: pointB,
        expectedText: target.pointB,
        descriptionRu: 'Обновить pointB \\dimline',
      },
      {
        startOffset: target.labelStart,
        endOffset: target.labelEnd,
        replacement: labelTex,
        expectedText: target.labelTex,
        descriptionRu: 'Обновить подпись \\dimline',
      }
    );
    return applyMultiSpanCheckedPatch(source, items, expectedDigest);
  }

  const optText = opts?.optionsRaw?.trim() ? `[${opts.optionsRaw.trim()}]` : '';
  const stmt = `\\dimline${optText}{${pointA}}{${pointB}}{${labelTex}}`;
  const eol = detectDocEol(source);
  const insert = planInsertInsideLastClosedPicture(source, eol);
  if (!insert.ok) return failPatch(source, insert.errorRu, expectedDigest);
  const p = insert.plan;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: p.offset,
        endOffset: p.offset,
        replacement: `${p.prefix}${p.indent}${stmt}${p.suffix}`,
        expectedText: '',
        descriptionRu: `Добавить размерную линию \\dimline '${labelTex}'`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 11. quantikz
// ---------------------------------------------------------------------------

export type QuantikzCellKind =
  | 'label'
  | 'wire'
  | 'gate'
  | 'ctrl'
  | 'targ'
  | 'meter'
  | 'slice'
  | 'other';

export interface QuantikzCellInfo {
  row: number;
  col: number;
  content: string;
  rawStart: number;
  rawEnd: number;
  contentStart: number;
  contentEnd: number;
  kind: QuantikzCellKind;
}

export interface QuantikzBlockInfo {
  index: number;
  span: { start: number; end: number };
  optionsRaw?: string;
  bodyStart: number;
  bodyEnd: number;
  closed: boolean;
  lineNumber: number;
  rows: QuantikzCellInfo[][];
}

function classifyQuantikzCell(content: string): QuantikzCellKind {
  const t = content.trim();
  if (/^\\(?:lstick|rstick|wave)\b/.test(t)) return 'label';
  if (/^\\(?:qw|cw|setwiretype)\b/.test(t)) return 'wire';
  if (/^\\(?:gate|phase|swap)\b/.test(t)) return 'gate';
  if (/^\\(?:ctrl|octrl|ctrlbundle)\b/.test(t)) return 'ctrl';
  if (/^\\targ\b/.test(t)) return 'targ';
  if (/^\\(?:meter|meterD)\b/.test(t)) return 'meter';
  if (/^\\slice\b/.test(t)) return 'slice';
  return 'other';
}

export function scanQuantikzBlocks(source: string): QuantikzBlockInfo[] {
  const lineStarts = computeLineStarts(source);
  const envs = scanMaskedEnvironments(source, new Set(['quantikz']), lineStarts);

  return envs.map((env, index) => {
    const rawRows = splitGridRowsAndCells(source, env.bodyStart, env.bodyEnd, '&');
    const rows: QuantikzCellInfo[][] = rawRows.map((row, r) =>
      row.cells.map((cell, c) => ({
        row: r,
        col: c,
        content: cell.content,
        rawStart: cell.rawStart,
        rawEnd: cell.rawEnd,
        contentStart: cell.contentStart,
        contentEnd: cell.contentEnd,
        kind: classifyQuantikzCell(cell.content),
      }))
    );
    return {
      index,
      span: { start: env.openStart, end: env.fullEnd },
      ...(env.optionsRaw !== undefined ? { optionsRaw: env.optionsRaw } : {}),
      bodyStart: env.bodyStart,
      bodyEnd: env.bodyEnd,
      closed: env.closed,
      lineNumber: env.lineNumber,
      rows,
    };
  });
}

export function planPatchQuantikzCell(
  source: string,
  blockIndex: number,
  row: number,
  col: number,
  nextTex: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const blocks = scanQuantikzBlocks(source);
  const block = blocks[blockIndex];
  if (!block) {
    return failPatch(
      source,
      `Блок quantikz с индексом ${blockIndex} не найден.`,
      expectedDigest
    );
  }
  const targetRow = block.rows[row];
  if (!targetRow) {
    return failPatch(
      source,
      `Строка ${row} не найдена в блоке quantikz #${blockIndex}.`,
      expectedDigest
    );
  }
  const cell = targetRow[col];
  if (!cell) {
    return failPatch(
      source,
      `Ячейка (${row}, ${col}) не найдена в блоке quantikz #${blockIndex}.`,
      expectedDigest
    );
  }
  const err = validateCleanTexFragment(nextTex, 'Ячейка quantikz');
  if (err) return failPatch(source, err, expectedDigest);

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: cell.contentStart,
        endOffset: cell.contentEnd,
        replacement: nextTex,
        expectedText: cell.content,
        descriptionRu: `Обновить ячейку quantikz[${blockIndex}](${row}, ${col})`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// Unified scanner across all 11 scientific packages
// ---------------------------------------------------------------------------

export interface AllScientificPackagesReport {
  detectedPackages: string[];
  requiresLuaLatex: boolean;
  pgfplotsAxes: PgfplotsAxisInfo[];
  tkzElementsGuard: TkzElementsLuaGuardResult;
  circuitikzComponents: CircuitikzComponentInfo[];
  tikzCdBlocks: TikzCdBlockInfo[];
  forestTrees: ForestTreeInfo[];
  chemfigMarkers: ChemfigMarkerInfo[];
  modiagramAndMhchem: ModiagramAndMhchemResult;
  tdplotCamera: TdplotCameraInfo;
  opticsElements: OpticsElementInfo[];
  stanliElements: StanliElementInfo[];
  dimlines: DimlineInfo[];
  quantikzBlocks: QuantikzBlockInfo[];
}

function hasUnmaskedTkzCommand(source: string): boolean {
  const len = source.length;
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
        if (cw.name.startsWith('\\tkz') && cw.name.length > 4) {
          return true;
        }
        p = cw.end;
        continue;
      }
      p += p + 1 < len ? 2 : 1;
      continue;
    }
    p++;
  }
  return false;
}

export function scanAllScientificPackages(source: string): AllScientificPackagesReport {
  const lineStarts = computeLineStarts(source);
  const pkgSet = new Set(extractUsepackageNames(source, lineStarts).map((p) => p.name));

  const pgfplotsAxes = scanPgfplotsAxes(source);
  const tkzElementsGuard = detectTkzElementsLuaGuard(source);
  const circuitikzComponents = scanCircuitikzComponents(source);
  const tikzCdBlocks = scanTikzCdBlocks(source);
  const forestTrees = parseForestTree(source);
  const chemfigMarkers = scanChemfigMarkers(source);
  const modiagramAndMhchem = scanModiagramAndMhchem(source);
  const tdplotCamera = parseTdplotCamera(source);
  const opticsElements = scanOpticsElements(source);
  const stanliElements = scanStanliElements(source);
  const dimlines = scanDimlines(source);
  const quantikzBlocks = scanQuantikzBlocks(source);

  const detectedPackages: string[] = [];
  if (pgfplotsAxes.length > 0 || pkgSet.has('pgfplots')) detectedPackages.push('pgfplots');
  if (pkgSet.has('tkz-euclide') || pkgSet.has('tkz-elements') || hasUnmaskedTkzCommand(source)) {
    detectedPackages.push('tkz-euclide');
  }
  if (circuitikzComponents.length > 0 || pkgSet.has('circuitikz')) detectedPackages.push('circuitikz');
  if (tikzCdBlocks.length > 0 || pkgSet.has('tikz-cd')) detectedPackages.push('tikz-cd');
  if (forestTrees.length > 0 || pkgSet.has('forest')) detectedPackages.push('forest');
  if (chemfigMarkers.length > 0 || pkgSet.has('chemfig')) detectedPackages.push('chemfig');
  if (modiagramAndMhchem.modiagrams.length > 0 || pkgSet.has('modiagram')) detectedPackages.push('modiagram');
  if (modiagramAndMhchem.mhchemCalls.length > 0 || pkgSet.has('mhchem')) detectedPackages.push('mhchem');
  if (tdplotCamera.found || pkgSet.has('tikz-3dplot')) detectedPackages.push('tikz-3dplot');
  if (opticsElements.length > 0 || pkgSet.has('tikz-optics')) detectedPackages.push('tikz-optics');
  if (stanliElements.length > 0 || pkgSet.has('stanli')) detectedPackages.push('stanli');
  if (dimlines.length > 0 || pkgSet.has('tikz-dimline')) detectedPackages.push('tikz-dimline');
  if (quantikzBlocks.length > 0 || pkgSet.has('quantikz') || pkgSet.has('quantikz2')) {
    detectedPackages.push('quantikz');
  }

  return {
    detectedPackages,
    requiresLuaLatex: tkzElementsGuard.requiresLuaLatex,
    pgfplotsAxes,
    tkzElementsGuard,
    circuitikzComponents,
    tikzCdBlocks,
    forestTrees,
    chemfigMarkers,
    modiagramAndMhchem,
    tdplotCamera,
    opticsElements,
    stanliElements,
    dimlines,
    quantikzBlocks,
  };
}
