/**
 * Wave TS-6: Structural Layouts in Clean TikZ —
 *   1. Matrices (`\matrix` / `\node[matrix, ...]`) + Beamer `&` conflict detector/QuickFix
 *   2. Chains (`chains` library: `start chain`, `on chain`, `join`)
 *   3. Trees & Mindmaps (`trees`, `mindmap` libraries, bounded `MAX_TREE_DEPTH = 32`)
 *   4. Graphs (`graphs` library edge expansion + LuaLaTeX `graphdrawing` `#68` guard)
 *
 * Hard constraints:
 * - Zero new dependencies, zero `eval` / `new Function`.
 * - Pure clean `.tex` emissions with ZERO `% tikzarium:n1:` comments.
 * - Masks `%` comments, `\verb`, and verbatim environments (`trySkipVerbatimEnv` -> `{ envName, end } | null`).
 * - Validates every generated/patched fragment against Class-C tokens, newlines, unescaped `%`,
 *   legacy markers, and unbalanced delimiters.
 * - Preserves exact UTF-16 spans, comments, and CRLF/LF with exact SHA-256 `inverseItems` Undo.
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
import type { TikzStatement } from './model';
import { applyMultiSpanCheckedPatch } from './multiSpanPatch';
import type { MultiSpanPatchItem, MultiSpanPatchResult } from './multiSpanPatch';
import { findStatementById, parseTikzCst } from './parser';
import { parsePgfKeysAst, patchPgfKeyInBracket, stripOuterBraces } from './pgfkeysCascade';
import type { PgfKeyEntry } from './pgfkeysCascade';

const CC_LF = 10;
const CC_DQUOTE = 34;
const CC_PERCENT = 37;
const CC_AMP = 38;
const CC_LPAREN = 40;
const CC_RPAREN = 41;
const CC_STAR = 42;
const CC_COMMA = 44;
const CC_HYPHEN = 45;
const CC_SLASH = 47;
const CC_SEMI = 59;
const CC_LT = 60;
const CC_GT = 62;
const CC_LBRACKET = 91;
const CC_BACKSLASH = 92;
const CC_RBRACKET = 93;
const CC_LBRACE = 123;
const CC_RBRACE = 125;

export const MAX_TREE_DEPTH = 32;
const MAX_GRAPH_DEPTH = 32;
const MAX_GRAPH_GROUP_ITEMS = 128;
const MAX_GRAPH_EDGES = 4096;
const MAX_STYLE_SCAN_DEPTH = 12;

const MATRIX_NODE_KEYS: ReadonlySet<string> = new Set([
  'matrix',
  'matrix of nodes',
  'matrix of math nodes',
]);

const GD_LAYOUT_KEYS: ReadonlySet<string> = new Set([
  'layered layout',
  'tree layout',
  'spring layout',
  'spring electrical layout',
  'force layout',
  'circular layout',
  'phylogenetic layout',
]);

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface MatrixCellSpec {
  /** 0-based row index inside `MatrixSpec.rows`. */
  row: number;
  /** 0-based column index inside `MatrixSpec.rows[row]`. */
  col: number;
  /** TikZ node reference name when the matrix has a name (1-based, e.g. `M-1-2`). */
  coordName?: string;
  /** Inclusive UTF-16 offset (with `baseOffset`) of the raw cell span. */
  rawStart: number;
  /** Exclusive UTF-16 offset (with `baseOffset`) of the raw cell span. */
  rawEnd: number;
  /** Inclusive UTF-16 offset (with `baseOffset`) of the trimmed cell content. */
  contentStart: number;
  /** Exclusive UTF-16 offset (with `baseOffset`) of the trimmed cell content. */
  contentEnd: number;
  /** Trimmed cell content (excluding leading/trailing whitespace and comments). */
  content: string;
}

export interface MatrixSpec {
  kind: 'matrix' | 'node-matrix';
  name?: string;
  optionsRaw?: string;
  /** Inclusive UTF-16 offset (with `baseOffset`) of `[` in options. */
  optionsStart?: number;
  /** Exclusive UTF-16 offset (with `baseOffset`) right after `]` in options. */
  optionsEnd?: number;
  /** Value of `ampersand replacement=` (e.g. `\\&`), if present. */
  ampersandReplacement?: string;
  /** Effective cell delimiter (`ampersandReplacement ?? '&'`). */
  delimiter: string;
  rowSep?: string;
  columnSep?: string;
  /** Inclusive UTF-16 offset (with `baseOffset`) immediately after the body's opening `{`. */
  bodyStart: number;
  /** Exclusive UTF-16 offset (with `baseOffset`) at the body's closing `}`. */
  bodyEnd: number;
  /** Optional `\\[<skip>]` lengths indexed by 0-based row index. */
  rowSkips: Array<string | undefined>;
  /** Exact spans (with `baseOffset`) of each row's `\\` / `\\[<skip>]` terminator, if present. */
  rowTerminators: Array<{ start: number; end: number; skip?: string } | undefined>;
  rows: MatrixCellSpec[][];
  startOffset: number;
  endOffset: number;
}

export interface ChainNodeSpec {
  statementId: string;
  name?: string;
  label?: string;
  onChainValue?: string;
  hasJoin: boolean;
  joinBy?: string;
  direction?: string;
  startOffset: number;
  endOffset: number;
  lineNumber: number;
}

export interface ChainSpec {
  name: string;
  direction?: string;
  explicit: boolean;
  nodes: ChainNodeSpec[];
  startOffset: number;
  endOffset: number;
}

export interface TreeNodeSpec {
  label?: string;
  nodeName?: string;
  nodeOptionsRaw?: string;
  childOptionsRaw?: string;
  edgeFromParentOptionsRaw?: string;
  depth: number;
  startOffset: number;
  endOffset: number;
  children: TreeNodeSpec[];
}

export interface GraphEdgeSpec {
  from: string;
  to: string;
  connector: string;
  edgeOptionsRaw?: string;
}

export interface GraphSpec {
  optionsRaw?: string;
  optionsStart?: number;
  optionsEnd?: number;
  nodes: string[];
  edges: GraphEdgeSpec[];
  startOffset: number;
  endOffset: number;
}

export interface GraphdrawingLuaGuardResult {
  lineNumber: number;
  reasonRu: string;
  matchedToken: string;
}

// ---------------------------------------------------------------------------
// Shared validation & low-level masking helpers
// ---------------------------------------------------------------------------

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

function lineStartAt(source: string, offset: number): number {
  let p = Math.max(0, Math.min(source.length, offset));
  while (p > 0 && source.charCodeAt(p - 1) !== CC_LF) {
    p--;
  }
  return p;
}

function leadingIndentAt(source: string, offset: number): string {
  const ls = lineStartAt(source, offset);
  let p = ls;
  while (p < source.length && isHorizontalWhitespaceCode(source.charCodeAt(p))) {
    p++;
  }
  return source.slice(ls, p);
}

function lineEndBeforeEol(source: string, from: number): number {
  const nl = source.indexOf('\n', from);
  if (nl === -1) return source.length;
  if (nl > from && source.charCodeAt(nl - 1) === 13) return nl - 1;
  return nl;
}

function isOnlyWsOrComments(src: string, start: number, end: number): boolean {
  return skipWsAndComments(src, start, end) >= end;
}

/** Trims leading/trailing whitespace and line comments inside `[rawStart, rawEnd)`. */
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

function matchKeywordAt(src: string, pos: number, limit: number, keyword: string): number {
  if (!startsWithAt(src, pos, limit, keyword)) return -1;
  const prevOk = pos === 0 || !isAsciiIdentChar(src.charCodeAt(pos - 1));
  if (!prevOk) return -1;
  const after = pos + keyword.length;
  if (after < limit && isAsciiIdentChar(src.charCodeAt(after))) return -1;
  return after;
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

function collectAllStatements(stmts: readonly TikzStatement[], out: TikzStatement[]): void {
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    out.push(stmt);
    if (stmt.children.length > 0) {
      collectAllStatements(stmt.children, out);
    }
  }
}

interface SafePictureInsertPlan {
  offset: number;
  prefix: string;
  suffix: string;
  indent: string;
}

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

// ---------------------------------------------------------------------------
// 1. Matrices (`\matrix` / `\node[matrix, ...]`) + Beamer `&` guard
// ---------------------------------------------------------------------------

function normalizeOptionKeyName(keyName: string): string {
  const trimmed = keyName.trim();
  return trimmed.startsWith('/tikz/') ? trimmed.slice(6).trim() : trimmed;
}

function hasMatrixOption(entries: readonly PgfKeyEntry[]): boolean {
  for (let i = 0; i < entries.length; i++) {
    const norm = normalizeOptionKeyName(entries[i].keyName);
    if (MATRIX_NODE_KEYS.has(norm)) return true;
  }
  return false;
}

function makeMatrixCell(
  stmtSrc: string,
  baseOffset: number,
  row: number,
  col: number,
  matrixName: string | undefined,
  rawStart: number,
  rawEnd: number
): MatrixCellSpec {
  const trimmed = trimCodeSpan(stmtSrc, rawStart, rawEnd);
  let contentStart = trimmed.start;
  let contentEnd = trimmed.end;
  if (contentStart === contentEnd && rawEnd - 1 > rawStart && stmtSrc.charCodeAt(rawEnd - 1) === 32) {
    contentStart = rawEnd - 1;
    contentEnd = rawEnd - 1;
  }
  const cell: MatrixCellSpec = {
    row,
    col,
    rawStart: baseOffset + rawStart,
    rawEnd: baseOffset + rawEnd,
    contentStart: baseOffset + contentStart,
    contentEnd: baseOffset + contentEnd,
    content: stmtSrc.slice(contentStart, contentEnd),
  };
  if (matrixName) {
    cell.coordName = `${matrixName}-${row + 1}-${col + 1}`;
  }
  return cell;
}

/**
 * Parses a `\matrix` or `\node[matrix, ...]` statement into row/cell spans with exact UTF-16
 * offsets (`baseOffset` applied). Handles `&` and custom `ampersand replacement`, `\\[<skip>]`,
 * nested `{...}` / `[...]` / `(...)`, `%` comments, `\verb`, and verbatim environments.
 */
export function parseMatrixSpec(stmtSrc: string, baseOffset = 0): MatrixSpec | null {
  const len = stmtSrc.length;
  let p = skipWsAndComments(stmtSrc, 0, len);
  if (p >= len || stmtSrc.charCodeAt(p) !== CC_BACKSLASH) return null;

  const cw = readControlWord(stmtSrc, p, len);
  if (!cw || (cw.name !== '\\matrix' && cw.name !== '\\node')) return null;

  const isMatrixCmd = cw.name === '\\matrix';
  const stmtStart = p;
  p = cw.end;

  let optionsRaw: string | undefined;
  let optionsStart: number | undefined;
  let optionsEnd: number | undefined;
  let name: string | undefined;
  let bodyOpen = -1;
  let bodyClose = -1;

  while (p < len) {
    p = skipWsAndComments(stmtSrc, p, len);
    if (p >= len) break;
    const ch = stmtSrc.charCodeAt(p);
    if (ch === CC_SEMI) break;

    if (ch === CC_LBRACKET) {
      const close = findMatchingBracket(stmtSrc, p, len);
      if (close === -1) return null;
      if (optionsStart === undefined) {
        optionsStart = p;
        optionsEnd = close;
        optionsRaw = stmtSrc.slice(p + 1, close - 1);
      }
      p = close;
      continue;
    }

    if (ch === CC_LPAREN) {
      const close = findMatchingParen(stmtSrc, p, len);
      if (close === -1) return null;
      if (name === undefined) {
        name = stmtSrc.slice(p + 1, close - 1).trim() || undefined;
      }
      p = close;
      continue;
    }

    if (ch === CC_LBRACE) {
      const close = findMatchingBrace(stmtSrc, p, len);
      if (close === -1) return null;
      bodyOpen = p;
      bodyClose = close;
      p = close;
      break;
    }

    const atEnd = matchKeywordAt(stmtSrc, p, len, 'at');
    if (atEnd !== -1) {
      p = skipWsAndComments(stmtSrc, atEnd, len);
      if (p < len && stmtSrc.charCodeAt(p) === CC_LPAREN) {
        const close = findMatchingParen(stmtSrc, p, len);
        if (close === -1) return null;
        p = close;
        continue;
      }
      continue;
    }

    if (isAsciiLetter(ch)) {
      while (p < len && isAsciiLetter(stmtSrc.charCodeAt(p))) p++;
      continue;
    }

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
      const nextCw = readControlWord(stmtSrc, p, len);
      p = nextCw ? nextCw.end : p + 2;
      continue;
    }

    p++;
  }

  if (bodyOpen === -1 || bodyClose === -1) return null;

  const optEntries = optionsRaw !== undefined ? parsePgfKeysAst(optionsRaw, 0) : [];
  if (!isMatrixCmd && !hasMatrixOption(optEntries)) {
    return null;
  }

  let ampersandReplacement: string | undefined;
  let rowSep: string | undefined;
  let columnSep: string | undefined;
  for (let i = 0; i < optEntries.length; i++) {
    const entry = optEntries[i];
    const norm = normalizeOptionKeyName(entry.keyName);
    if (norm === 'ampersand replacement' && entry.valueRaw !== undefined) {
      const cleaned = stripOuterBraces(entry.valueRaw).trim();
      if (cleaned) ampersandReplacement = cleaned;
    } else if (norm === 'row sep' && entry.valueRaw !== undefined) {
      const cleaned = stripOuterBraces(entry.valueRaw).trim();
      if (cleaned) rowSep = cleaned;
    } else if (norm === 'column sep' && entry.valueRaw !== undefined) {
      const cleaned = stripOuterBraces(entry.valueRaw).trim();
      if (cleaned) columnSep = cleaned;
    }
  }

  const delimiter = ampersandReplacement ?? '&';
  const bodyStart = bodyOpen + 1;
  const bodyEnd = bodyClose - 1;

  // Locate statement end offset (include trailing `;` when present).
  let stmtEnd = bodyClose;
  const afterBody = skipWsAndComments(stmtSrc, bodyClose, len);
  if (afterBody < len && stmtSrc.charCodeAt(afterBody) === CC_SEMI) {
    stmtEnd = afterBody + 1;
  }

  const rows: MatrixCellSpec[][] = [];
  const rowSkips: Array<string | undefined> = [];
  const rowTerminators: Array<{ start: number; end: number; skip?: string } | undefined> = [];

  let currentRow: MatrixCellSpec[] = [];
  let rowIdx = 0;
  let cellRawStart = bodyStart;
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let scan = bodyStart;

  while (scan < bodyEnd) {
    const ch = stmtSrc.charCodeAt(scan);

    if (ch === CC_PERCENT) {
      scan = skipLineComment(stmtSrc, scan, bodyEnd);
      continue;
    }

    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(stmtSrc, scan, bodyEnd);
      if (verbEnd !== -1) {
        scan = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(stmtSrc, scan, bodyEnd);
      if (envSkip !== null) {
        scan = envSkip.end;
        continue;
      }
    }

    if (braceDepth === 0 && bracketDepth === 0 && parenDepth === 0) {
      // Check custom delimiter first (e.g. `\&`, `\amp`), except when delimiter is `\\`.
      if (delimiter !== '&' && delimiter !== '\\\\' && matchDelimiterAt(stmtSrc, scan, bodyEnd, delimiter)) {
        currentRow.push(
          makeMatrixCell(stmtSrc, baseOffset, rowIdx, currentRow.length, name, cellRawStart, scan)
        );
        scan += delimiter.length;
        cellRawStart = scan;
        continue;
      }

      // Check row break `\\` or `\\*[<skip>]` / `\\[<skip>]`.
      if (ch === CC_BACKSLASH && scan + 1 < bodyEnd && stmtSrc.charCodeAt(scan + 1) === CC_BACKSLASH) {
        currentRow.push(
          makeMatrixCell(stmtSrc, baseOffset, rowIdx, currentRow.length, name, cellRawStart, scan)
        );
        const termStart = scan;
        let cur = scan + 2;
        let termEnd = cur;
        if (cur < bodyEnd && stmtSrc.charCodeAt(cur) === CC_STAR) {
          cur++;
          termEnd = cur;
        }
        const optProbe = skipWsAndComments(stmtSrc, cur, bodyEnd);
        let skipVal: string | undefined;
        if (optProbe < bodyEnd && stmtSrc.charCodeAt(optProbe) === CC_LBRACKET) {
          const brClose = findMatchingBracket(stmtSrc, optProbe, bodyEnd);
          if (brClose !== -1) {
            skipVal = stmtSrc.slice(optProbe + 1, brClose - 1).trim();
            termEnd = brClose;
          }
        }
        rows.push(currentRow);
        rowSkips.push(skipVal);
        rowTerminators.push({
          start: baseOffset + termStart,
          end: baseOffset + termEnd,
          skip: skipVal,
        });
        currentRow = [];
        rowIdx++;
        scan = termEnd;
        cellRawStart = scan;
        continue;
      }

      if (delimiter === '&' && ch === CC_AMP) {
        currentRow.push(
          makeMatrixCell(stmtSrc, baseOffset, rowIdx, currentRow.length, name, cellRawStart, scan)
        );
        scan++;
        cellRawStart = scan;
        continue;
      }
    }

    if (ch === CC_BACKSLASH) {
      const nextCw = readControlWord(stmtSrc, scan, bodyEnd);
      if (nextCw) {
        scan = nextCw.end;
      } else if (scan + 1 < bodyEnd) {
        scan += 2;
      } else {
        scan++;
      }
      continue;
    }

    if (ch === CC_LBRACE) {
      braceDepth++;
    } else if (ch === CC_RBRACE) {
      if (braceDepth > 0) braceDepth--;
    } else if (braceDepth === 0) {
      if (ch === CC_LBRACKET) {
        bracketDepth++;
      } else if (ch === CC_RBRACKET) {
        if (bracketDepth > 0) bracketDepth--;
      } else if (bracketDepth === 0) {
        if (ch === CC_LPAREN) {
          parenDepth++;
        } else if (ch === CC_RPAREN) {
          if (parenDepth > 0) parenDepth--;
        }
      }
    }

    scan++;
  }

  // Emit trailing row if it has content or multiple cells (skip phantom empty trailing after `\\`).
  const hasTrailingContent = currentRow.length > 0 || !isOnlyWsOrComments(stmtSrc, cellRawStart, bodyEnd);
  if (hasTrailingContent) {
    currentRow.push(
      makeMatrixCell(stmtSrc, baseOffset, rowIdx, currentRow.length, name, cellRawStart, bodyEnd)
    );
    rows.push(currentRow);
    rowSkips.push(undefined);
    rowTerminators.push(undefined);
  }

  const spec: MatrixSpec = {
    kind: isMatrixCmd ? 'matrix' : 'node-matrix',
    delimiter,
    bodyStart: baseOffset + bodyStart,
    bodyEnd: baseOffset + bodyEnd,
    rowSkips,
    rowTerminators,
    rows,
    startOffset: baseOffset + stmtStart,
    endOffset: baseOffset + stmtEnd,
  };
  if (name !== undefined) spec.name = name;
  if (optionsRaw !== undefined) spec.optionsRaw = optionsRaw;
  if (optionsStart !== undefined) spec.optionsStart = baseOffset + optionsStart;
  if (optionsEnd !== undefined) spec.optionsEnd = baseOffset + optionsEnd;
  if (ampersandReplacement !== undefined) spec.ampersandReplacement = ampersandReplacement;
  if (rowSep !== undefined) spec.rowSep = rowSep;
  if (columnSep !== undefined) spec.columnSep = columnSep;
  return spec;
}

function locateMatrixStatement(
  source: string,
  statementId: string
): { ok: true; spec: MatrixSpec; stmt: TikzStatement } | { ok: false; errorRu: string } {
  const doc = parseTikzCst(source);
  const stmt = findStatementById(doc, statementId);
  if (!stmt) {
    return { ok: false, errorRu: `Утверждение матрицы '${statementId}' не найдено в документе.` };
  }
  const stmtSrc = source.slice(stmt.span.start, stmt.span.end);
  const spec = parseMatrixSpec(stmtSrc, stmt.span.start);
  if (!spec) {
    return { ok: false, errorRu: `Утверждение '${statementId}' не является матрицей TikZ.` };
  }
  return { ok: true, spec, stmt };
}

/**
 * Surgically replaces the content of a single matrix cell (`0`-based `row`, `col`),
 * validating clean-TeX safety and returning exact SHA-256 `inverseItems` Undo.
 */
export function planPatchMatrixCell(
  source: string,
  statementId: string,
  row: number,
  col: number,
  newContent: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const err = validateCleanTexFragment(newContent, 'Содержимое ячейки матрицы');
  if (err) return failPatch(source, err, expectedDigest);

  if (!Number.isInteger(row) || row < 0 || !Number.isInteger(col) || col < 0) {
    return failPatch(
      source,
      `Некорректный индекс ячейки матрицы (${row}, ${col}): ожидаются неотрицательные целые числа.`,
      expectedDigest
    );
  }

  const located = locateMatrixStatement(source, statementId);
  if (!located.ok) return failPatch(source, located.errorRu, expectedDigest);

  const { spec } = located;
  if (row >= spec.rows.length || col >= spec.rows[row].length) {
    return failPatch(
      source,
      `Ячейка (${row}, ${col}) выходит за границы матрицы.`,
      expectedDigest
    );
  }

  const cell = spec.rows[row][col];
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: cell.contentStart,
        endOffset: cell.contentEnd,
        replacement: newContent,
        expectedText: source.slice(cell.contentStart, cell.contentEnd),
        lineEndingPolicy: 'document',
        descriptionRu: `Правка ячейки матрицы (${row + 1}, ${col + 1})`,
      },
    ],
    expectedDigest
  );
}

/**
 * Inserts a new row into a TikZ matrix using the matrix's active delimiter
 * (`&` or custom `ampersand replacement`, e.g. `\&`).
 *
 * `afterRow`: 0-based index after which to insert; `-1` inserts before row 0;
 * `undefined` appends after the last row.
 */
export function planInsertMatrixRow(
  source: string,
  statementId: string,
  cells: readonly string[],
  afterRow?: number,
  expectedDigest?: string
): MultiSpanPatchResult {
  if (cells.length === 0) {
    return failPatch(source, 'Новая строка матрицы не может быть пустой.', expectedDigest);
  }
  for (let i = 0; i < cells.length; i++) {
    const err = validateCleanTexFragment(cells[i], `Ячейка новой строки [${i}]`);
    if (err) return failPatch(source, err, expectedDigest);
  }

  const located = locateMatrixStatement(source, statementId);
  if (!located.ok) return failPatch(source, located.errorRu, expectedDigest);

  const { spec } = located;
  if (
    afterRow !== undefined &&
    (!Number.isInteger(afterRow) || afterRow < -1 || afterRow >= spec.rows.length)
  ) {
    return failPatch(
      source,
      `Некорректная позиция вставки строки afterRow=${afterRow}.`,
      expectedDigest
    );
  }

  const eol = detectDocEol(source);
  const rowText = cells.join(` ${spec.delimiter} `);
  const bodySlice = source.slice(spec.bodyStart, spec.bodyEnd);
  const isMultiLine = bodySlice.includes('\n');

  if (spec.rows.length === 0) {
    const replacement = isMultiLine ? `${eol}  ${rowText} \\\\${eol}` : ` ${rowText} \\\\ `;
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: spec.bodyStart,
          endOffset: spec.bodyStart,
          replacement,
          expectedText: '',
          lineEndingPolicy: 'document',
          descriptionRu: 'Вставка первой строки матрицы',
        },
      ],
      expectedDigest
    );
  }

  if (afterRow === -1) {
    const firstCell = spec.rows[0][0];
    const rowIndent = leadingIndentAt(source, firstCell.contentStart);
    const replacement = isMultiLine ? `${rowText} \\\\${eol}${rowIndent}` : `${rowText} \\\\ `;
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: firstCell.contentStart,
          endOffset: firstCell.contentStart,
          replacement,
          expectedText: '',
          lineEndingPolicy: 'document',
          descriptionRu: 'Вставка строки в начало матрицы',
        },
      ],
      expectedDigest
    );
  }

  const targetIdx = afterRow ?? spec.rows.length - 1;
  const targetRow = spec.rows[targetIdx];
  const targetIndent = leadingIndentAt(source, targetRow[0].contentStart);
  const term = spec.rowTerminators[targetIdx];

  if (term !== undefined) {
    if (isMultiLine) {
      const eolPos = lineEndBeforeEol(source, term.end);
      const safePos = Math.min(eolPos, spec.bodyEnd);
      if (eolPos > spec.bodyEnd) {
        return applyMultiSpanCheckedPatch(
          source,
          [
            {
              startOffset: term.end,
              endOffset: term.end,
              replacement: `${eol}${targetIndent}${rowText} \\\\`,
              expectedText: '',
              lineEndingPolicy: 'document',
              descriptionRu: `Вставка строки матрицы после строки ${targetIdx + 1}`,
            },
          ],
          expectedDigest
        );
      }
      return applyMultiSpanCheckedPatch(
        source,
        [
          {
            startOffset: safePos,
            endOffset: safePos,
            replacement: `${eol}${targetIndent}${rowText} \\\\`,
            expectedText: '',
            lineEndingPolicy: 'document',
            descriptionRu: `Вставка строки матрицы после строки ${targetIdx + 1}`,
          },
        ],
        expectedDigest
      );
    }
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: term.end,
          endOffset: term.end,
          replacement: ` ${rowText} \\\\`,
          expectedText: '',
          lineEndingPolicy: 'document',
          descriptionRu: `Вставка строки матрицы после строки ${targetIdx + 1}`,
        },
      ],
      expectedDigest
    );
  }

  // Last row has no trailing `\\`.
  const lastCell = targetRow[targetRow.length - 1];
  if (isMultiLine) {
    const eolPos = lineEndBeforeEol(source, lastCell.contentEnd);
    const clampedEol = Math.min(eolPos, spec.bodyEnd);
    if (eolPos > spec.bodyEnd || clampedEol === lastCell.contentEnd) {
      return applyMultiSpanCheckedPatch(
        source,
        [
          {
            startOffset: lastCell.contentEnd,
            endOffset: lastCell.contentEnd,
            replacement: ` \\\\${eol}${targetIndent}${rowText}`,
            expectedText: '',
            lineEndingPolicy: 'document',
            descriptionRu: `Вставка строки матрицы после строки ${targetIdx + 1}`,
          },
        ],
        expectedDigest
      );
    }
    return applyMultiSpanCheckedPatch(
      source,
      [
        {
          startOffset: lastCell.contentEnd,
          endOffset: lastCell.contentEnd,
          replacement: ' \\\\',
          expectedText: '',
          lineEndingPolicy: 'exact',
          descriptionRu: `Добавление разделителя строк \\\\ после строки ${targetIdx + 1}`,
        },
        {
          startOffset: clampedEol,
          endOffset: clampedEol,
          replacement: `${eol}${targetIndent}${rowText}`,
          expectedText: '',
          lineEndingPolicy: 'document',
          descriptionRu: `Вставка строки матрицы после строки ${targetIdx + 1}`,
        },
      ],
      expectedDigest
    );
  }

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: lastCell.contentEnd,
        endOffset: lastCell.contentEnd,
        replacement: ` \\\\ ${rowText}`,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu: `Вставка строки матрицы после строки ${targetIdx + 1}`,
      },
    ],
    expectedDigest
  );
}

/**
 * Inserts or appends a column across every row of a TikZ matrix using the matrix's
 * active delimiter (`&` or `ampersand replacement`, e.g. `\&`).
 */
export function planInsertMatrixCol(
  source: string,
  statementId: string,
  cells: readonly string[],
  afterCol?: number,
  expectedDigest?: string
): MultiSpanPatchResult {
  for (let i = 0; i < cells.length; i++) {
    const err = validateCleanTexFragment(cells[i], `Ячейка нового столбца [${i}]`);
    if (err) return failPatch(source, err, expectedDigest);
  }

  const located = locateMatrixStatement(source, statementId);
  if (!located.ok) return failPatch(source, located.errorRu, expectedDigest);

  const { spec } = located;
  if (spec.rows.length === 0) {
    return failPatch(source, 'В матрице нет строк для вставки столбца.', expectedDigest);
  }

  let maxCols = 0;
  for (let i = 0; i < spec.rows.length; i++) {
    if (spec.rows[i].length > maxCols) maxCols = spec.rows[i].length;
  }

  if (
    afterCol !== undefined &&
    (!Number.isInteger(afterCol) || afterCol < -1 || afterCol >= maxCols)
  ) {
    return failPatch(
      source,
      `Некорректная позиция вставки столбца afterCol=${afterCol}.`,
      expectedDigest
    );
  }

  const items: MultiSpanPatchItem[] = [];
  for (let r = 0; r < spec.rows.length; r++) {
    const row = spec.rows[r];
    if (row.length === 0) continue;
    const val = r < cells.length ? cells[r] : '';

    if (afterCol === -1) {
      const first = row[0];
      items.push({
        startOffset: first.contentStart,
        endOffset: first.contentStart,
        replacement: val ? `${val} ${spec.delimiter} ` : `${spec.delimiter} `,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu: `Вставка столбца в начало строки ${r + 1}`,
      });
    } else {
      const colIdx = afterCol === undefined ? row.length - 1 : Math.min(afterCol, row.length - 1);
      const anchorCell = row[colIdx];
      items.push({
        startOffset: anchorCell.contentEnd,
        endOffset: anchorCell.contentEnd,
        replacement: val ? ` ${spec.delimiter} ${val}` : ` ${spec.delimiter}`,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu: `Вставка столбца в строку ${r + 1} после столбца ${colIdx + 1}`,
      });
    }
  }

  return applyMultiSpanCheckedPatch(source, items, expectedDigest);
}

interface BeamerFrameRange {
  start: number;
  end: number;
  fragile: boolean;
}

function scanBeamerContext(source: string): { isBeamerDoc: boolean; frames: BeamerFrameRange[] } {
  const len = source.length;
  let isBeamerDoc = false;
  const frames: BeamerFrameRange[] = [];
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
      if (cw && cw.name === '\\documentclass') {
        let cur = skipWsAndComments(source, cw.end, len);
        if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
          const brClose = findMatchingBracket(source, cur, len);
          if (brClose !== -1) cur = skipWsAndComments(source, brClose, len);
        }
        if (cur < len && source.charCodeAt(cur) === CC_LBRACE) {
          const bClose = findMatchingBrace(source, cur, len);
          if (bClose !== -1) {
            const cls = source.slice(cur + 1, bClose - 1).trim();
            if (cls === 'beamer') isBeamerDoc = true;
            p = bClose;
            continue;
          }
        }
        p = cw.end;
        continue;
      }

      const frameOpen = matchBeginOrEndEnv(source, p, len, '\\begin');
      if (frameOpen && frameOpen.envName === 'frame') {
        let cur = skipWsAndComments(source, frameOpen.end, len);
        // Skip optional Beamer overlay specification `<...>` before `[fragile]`.
        if (cur < len && source.charCodeAt(cur) === CC_LT) {
          const gt = source.indexOf('>', cur + 1);
          if (gt !== -1 && gt < len) cur = skipWsAndComments(source, gt + 1, len);
        }
        let fragile = false;
        if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
          const brClose = findMatchingBracket(source, cur, len);
          if (brClose !== -1) {
            const optInner = source.slice(cur + 1, brClose - 1);
            const entries = parsePgfKeysAst(optInner, 0);
            for (let i = 0; i < entries.length; i++) {
              if (entries[i].keyName === 'fragile') {
                const val = entries[i].valueRaw?.trim().toLowerCase();
                fragile = val !== 'false';
                break;
              }
            }
          }
        }
        const envEnd = findMatchingEnvEnd(source, 'frame', frameOpen.end, len);
        frames.push({ start: p, end: envEnd.fullEnd, fragile });
        // Advance into the frame body so nested/later frames stay handled accurately.
        p = frameOpen.end;
        continue;
      }

      p = cw ? cw.end : p + 2;
      continue;
    }
    p++;
  }

  return { isBeamerDoc, frames };
}

/**
 * Flags `\matrix` / `\node[...matrix...]` statements inside `\documentclass{beamer}` or
 * non-`[fragile]` `\begin{frame}` environments that lack `ampersand replacement=`.
 */
export function detectMatrixBeamerAmpersandConflict(
  source: string
): Array<{ lineNumber: number; messageRu: string }> {
  const { isBeamerDoc, frames } = scanBeamerContext(source);
  if (!isBeamerDoc && frames.length === 0) return [];

  const doc = parseTikzCst(source);
  const allStmts: TikzStatement[] = [];
  for (let i = 0; i < doc.pictures.length; i++) {
    collectAllStatements(doc.pictures[i].statements, allStmts);
  }

  const conflicts: Array<{ lineNumber: number; messageRu: string }> = [];
  for (let i = 0; i < allStmts.length; i++) {
    const stmt = allStmts[i];
    if (stmt.head !== '\\matrix' && stmt.head !== '\\node') continue;
    const stmtSrc = source.slice(stmt.span.start, stmt.span.end);
    const spec = parseMatrixSpec(stmtSrc, stmt.span.start);
    if (!spec || spec.ampersandReplacement) continue;

    // Pick the innermost frame containing this matrix (if any).
    let enclosingFrame: BeamerFrameRange | undefined;
    for (let f = 0; f < frames.length; f++) {
      const fr = frames[f];
      if (stmt.span.start >= fr.start && stmt.span.start < fr.end) {
        if (!enclosingFrame || fr.start >= enclosingFrame.start) {
          enclosingFrame = fr;
        }
      }
    }

    const inNonFragileFrame = enclosingFrame !== undefined && !enclosingFrame.fragile;
    const inBeamerOutsideFragile = isBeamerDoc && enclosingFrame === undefined;

    if (inNonFragileFrame || inBeamerOutsideFragile) {
      conflicts.push({
        lineNumber: stmt.span.lineStart,
        messageRu:
          'Матрица TikZ в Beamer / не-[fragile] фрейме требует опцию ampersand replacement=\\& и замену разделителей ячеек & на \\&.',
      });
    }
  }

  return conflicts;
}

/**
 * QuickFix for Beamer matrix `&` conflicts: injects `ampersand replacement=\&` into the
 * matrix's option bracket and replaces ONLY top-level cell-separator `&` tokens inside its
 * body (skipping nested `{...}`, `[...]`, `(...)`, `%` comments, `\verb`, verbatim envs, and
 * already escaped `\&`). Produces exact SHA-256 `inverseItems` Undo.
 */
export function planFixMatrixBeamerAmpersand(
  source: string,
  lineNumber: number,
  expectedDigest?: string
): MultiSpanPatchResult {
  const doc = parseTikzCst(source);
  const allStmts: TikzStatement[] = [];
  for (let i = 0; i < doc.pictures.length; i++) {
    collectAllStatements(doc.pictures[i].statements, allStmts);
  }

  let matchStmt: TikzStatement | undefined;
  let matchSpec: MatrixSpec | undefined;

  for (let i = 0; i < allStmts.length; i++) {
    const stmt = allStmts[i];
    if (stmt.head !== '\\matrix' && stmt.head !== '\\node') continue;
    if (lineNumber < stmt.span.lineStart || lineNumber > stmt.span.lineEnd) continue;
    const spec = parseMatrixSpec(source.slice(stmt.span.start, stmt.span.end), stmt.span.start);
    if (!spec) continue;
    if (stmt.span.lineStart === lineNumber) {
      matchStmt = stmt;
      matchSpec = spec;
      break;
    }
    if (!matchStmt) {
      matchStmt = stmt;
      matchSpec = spec;
    }
  }

  if (!matchStmt || !matchSpec) {
    return failPatch(
      source,
      `На строке ${lineNumber} не найдена матрица TikZ для исправления ampersand replacement.`,
      expectedDigest
    );
  }

  if (matchSpec.ampersandReplacement) {
    return applyMultiSpanCheckedPatch(source, [], expectedDigest);
  }

  const items: MultiSpanPatchItem[] = [];

  if (matchSpec.optionsStart !== undefined && matchSpec.optionsEnd !== undefined) {
    const oldBracket = source.slice(matchSpec.optionsStart, matchSpec.optionsEnd);
    const nextBracket = patchPgfKeyInBracket(oldBracket, 'ampersand replacement', '\\&');
    if (nextBracket !== oldBracket) {
      items.push({
        startOffset: matchSpec.optionsStart,
        endOffset: matchSpec.optionsEnd,
        replacement: nextBracket,
        expectedText: oldBracket,
        lineEndingPolicy: 'document',
        descriptionRu: 'Добавление ampersand replacement=\\& в опции матрицы',
      });
    }
  } else {
    const cw = readControlWord(source, matchStmt.span.start, matchStmt.span.end);
    if (!cw) {
      return failPatch(source, 'Не удалось определить заголовок команды матрицы.', expectedDigest);
    }
    items.push({
      startOffset: cw.end,
      endOffset: cw.end,
      replacement: '[ampersand replacement=\\&]',
      expectedText: '',
      lineEndingPolicy: 'exact',
      descriptionRu: 'Добавление [ampersand replacement=\\&] в заголовок матрицы',
    });
  }

  // Replace only top-level unescaped `&` cell separators inside the matrix body.
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let p = matchSpec.bodyStart;
  const bodyEnd = matchSpec.bodyEnd;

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
      const cw = readControlWord(source, p, bodyEnd);
      p = cw ? cw.end : p + 2;
      continue;
    }
    if (ch === CC_LBRACE) {
      braceDepth++;
    } else if (ch === CC_RBRACE) {
      if (braceDepth > 0) braceDepth--;
    } else if (braceDepth === 0) {
      if (ch === CC_LBRACKET) {
        bracketDepth++;
      } else if (ch === CC_RBRACKET) {
        if (bracketDepth > 0) bracketDepth--;
      } else if (bracketDepth === 0) {
        if (ch === CC_LPAREN) {
          parenDepth++;
        } else if (ch === CC_RPAREN) {
          if (parenDepth > 0) parenDepth--;
        } else if (parenDepth === 0 && ch === CC_AMP) {
          items.push({
            startOffset: p,
            endOffset: p + 1,
            replacement: '\\&',
            expectedText: '&',
            lineEndingPolicy: 'exact',
            descriptionRu: 'Замена разделителя ячейки & на \\& для Beamer',
          });
        }
      }
    }
    p++;
  }

  return applyMultiSpanCheckedPatch(source, items, expectedDigest);
}

// ---------------------------------------------------------------------------
// 2. Chains (`chains` library)
// ---------------------------------------------------------------------------

function parseChainClauseValue(rawValue: string | undefined): { name?: string; direction?: string } {
  if (!rawValue) return {};
  const val = stripOuterBraces(rawValue.trim()).replace(/\s+/g, ' ').trim();
  if (!val) return {};

  const goingOnly = /^going\s+(.+)$/i.exec(val);
  if (goingOnly) {
    return { direction: stripOuterBraces(goingOnly[1].trim()) };
  }

  const nameAndGoing = /^(.+?)\s+going\s+(.+)$/i.exec(val);
  if (nameAndGoing) {
    return {
      name: nameAndGoing[1].trim(),
      direction: stripOuterBraces(nameAndGoing[2].trim()),
    };
  }

  return { name: val };
}

function extractNodeLabelText(stmtSrc: string): string | undefined {
  const len = stmtSrc.length;
  let p = skipWsAndComments(stmtSrc, 0, len);
  if (p < len && stmtSrc.charCodeAt(p) === CC_BACKSLASH) {
    const cw = readControlWord(stmtSrc, p, len);
    if (cw) p = cw.end;
  }

  while (p < len) {
    p = skipWsAndComments(stmtSrc, p, len);
    if (p >= len) break;
    const ch = stmtSrc.charCodeAt(p);
    if (ch === CC_SEMI) break;
    if (ch === CC_LBRACKET) {
      const close = findMatchingBracket(stmtSrc, p, len);
      if (close === -1) return undefined;
      p = close;
      continue;
    }
    if (ch === CC_LPAREN) {
      const close = findMatchingParen(stmtSrc, p, len);
      if (close === -1) return undefined;
      p = close;
      continue;
    }
    if (ch === CC_LBRACE) {
      const close = findMatchingBrace(stmtSrc, p, len);
      if (close === -1) return undefined;
      return stmtSrc.slice(p + 1, close - 1).trim();
    }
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
      const cw = readControlWord(stmtSrc, p, len);
      p = cw ? cw.end : p + 2;
      continue;
    }
    p++;
  }
  return undefined;
}

/**
 * Inspects TikZ `chains` definitions (`start chain`, `continue chain`, `on chain`, `join`)
 * across `tikzpicture` and nested `scope` / `pgfonlayer` blocks.
 */
export function inspectChains(source: string): ChainSpec[] {
  const doc = parseTikzCst(source);
  const chainMap = new Map<string, ChainSpec>();

  const ensureChain = (
    name: string,
    explicit: boolean,
    direction: string | undefined,
    startOffset: number,
    endOffset: number
  ): ChainSpec => {
    let existing = chainMap.get(name);
    if (!existing) {
      existing = {
        name,
        explicit,
        nodes: [],
        startOffset,
        endOffset,
      };
      if (direction !== undefined) existing.direction = direction;
      chainMap.set(name, existing);
    } else {
      if (explicit) existing.explicit = true;
      if (direction !== undefined && existing.direction === undefined) {
        existing.direction = direction;
      }
      if (startOffset < existing.startOffset) existing.startOffset = startOffset;
      if (endOffset > existing.endOffset) existing.endOffset = endOffset;
    }
    return existing;
  };

  const applyContainerChainOpts = (
    entries: readonly PgfKeyEntry[],
    spanStart: number,
    spanEnd: number,
    inheritedActive: string | undefined
  ): string | undefined => {
    let active = inheritedActive;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const norm = normalizeOptionKeyName(entry.keyName);
      if (norm === 'start chain') {
        const parsed = parseChainClauseValue(entry.valueRaw);
        const name = parsed.name ?? 'default';
        ensureChain(name, true, parsed.direction, spanStart, spanEnd);
        active = name;
      } else if (norm === 'continue chain') {
        const parsed = parseChainClauseValue(entry.valueRaw);
        const name = parsed.name ?? active ?? 'default';
        ensureChain(name, true, parsed.direction, spanStart, spanEnd);
        active = name;
      }
    }
    return active;
  };

  const walkStatements = (
    stmts: readonly TikzStatement[],
    inheritedActive: string | undefined
  ): void => {
    let active = inheritedActive;
    for (let i = 0; i < stmts.length; i++) {
      const stmt = stmts[i];
      const optEntries = stmt.optionsSpan
        ? parsePgfKeysAst(source.slice(stmt.optionsSpan.start + 1, stmt.optionsSpan.end - 1), 0)
        : [];

      if (stmt.kind === 'scope' || stmt.kind === 'layer') {
        const scopedActive = applyContainerChainOpts(
          optEntries,
          stmt.span.start,
          stmt.span.end,
          active
        );
        if (stmt.children.length > 0) {
          walkStatements(stmt.children, scopedActive);
        }
        continue;
      }

      if (stmt.kind === 'node') {
        let onChainFound = false;
        let onChainValue: string | undefined;
        let onChainName: string | undefined;
        let onChainDir: string | undefined;
        let hasJoin = false;
        let joinBy: string | undefined;

        for (let k = 0; k < optEntries.length; k++) {
          const entry = optEntries[k];
          const norm = normalizeOptionKeyName(entry.keyName);
          if (norm === 'start chain') {
            const parsed = parseChainClauseValue(entry.valueRaw);
            const name = parsed.name ?? 'default';
            ensureChain(name, true, parsed.direction, stmt.span.start, stmt.span.end);
            active = name;
            onChainDir = parsed.direction ?? onChainDir;
          } else if (norm === 'continue chain') {
            const parsed = parseChainClauseValue(entry.valueRaw);
            const name = parsed.name ?? active ?? 'default';
            ensureChain(name, true, parsed.direction, stmt.span.start, stmt.span.end);
            active = name;
            onChainDir = parsed.direction ?? onChainDir;
          } else if (norm === 'on chain') {
            onChainFound = true;
            onChainValue = entry.valueRaw !== undefined ? stripOuterBraces(entry.valueRaw).trim() : '';
            const parsed = parseChainClauseValue(entry.valueRaw);
            if (parsed.name) onChainName = parsed.name;
            if (parsed.direction) onChainDir = parsed.direction;
          } else if (norm === 'join') {
            hasJoin = true;
            if (entry.valueRaw !== undefined) {
              joinBy = stripOuterBraces(entry.valueRaw).trim() || undefined;
            }
          }
        }

        if (onChainFound) {
          const chainName = onChainName ?? active ?? 'default';
          const chain = ensureChain(
            chainName,
            Boolean(onChainName && chainMap.get(onChainName)?.explicit),
            onChainDir,
            stmt.span.start,
            stmt.span.end
          );
          const stmtSrc = source.slice(stmt.span.start, stmt.span.end);
          const nodeSpec: ChainNodeSpec = {
            statementId: stmt.id,
            hasJoin,
            startOffset: stmt.span.start,
            endOffset: stmt.span.end,
            lineNumber: stmt.span.lineStart,
          };
          if (stmt.nodeName !== undefined) nodeSpec.name = stmt.nodeName;
          const label = extractNodeLabelText(stmtSrc);
          if (label !== undefined) nodeSpec.label = label;
          if (onChainValue !== undefined && onChainValue.length > 0) {
            nodeSpec.onChainValue = onChainValue;
          }
          if (joinBy !== undefined) nodeSpec.joinBy = joinBy;
          if (onChainDir !== undefined) nodeSpec.direction = onChainDir;
          chain.nodes.push(nodeSpec);
          active = chainName;
        }
      }

      if (stmt.children.length > 0) {
        walkStatements(stmt.children, active);
      }
    }
  };

  for (let i = 0; i < doc.pictures.length; i++) {
    const pic = doc.pictures[i];
    const picEntries = pic.optionsSpan
      ? parsePgfKeysAst(source.slice(pic.optionsSpan.start + 1, pic.optionsSpan.end - 1), 0)
      : [];
    const active = applyContainerChainOpts(picEntries, pic.span.start, pic.span.end, undefined);
    walkStatements(pic.statements, active);
  }

  return Array.from(chainMap.values());
}

/**
 * Appends a clean `\node[on chain, join, ...] ...;` inside the last closed `tikzpicture`,
 * validating all user fragments against Class-C tokens, newlines, unescaped `%`, legacy markers,
 * and unbalanced delimiters.
 */
export function planAppendChainNode(
  source: string,
  chainName: string,
  labelTex: string,
  opts?: { nodeName?: string; join?: boolean; extraOpts?: readonly string[] },
  expectedDigest?: string
): MultiSpanPatchResult {
  const trimmedChain = chainName.trim();
  if (trimmedChain) {
    const chainErr = validateIdentifier(trimmedChain, 'Имя цепочки');
    if (chainErr) return failPatch(source, chainErr, expectedDigest);
  }

  const labelErr = validateCleanTexFragment(labelTex, 'Подпись узла цепочки');
  if (labelErr) return failPatch(source, labelErr, expectedDigest);

  const nodeName = opts?.nodeName?.trim();
  if (opts?.nodeName !== undefined && nodeName) {
    const nameErr = validateIdentifier(nodeName, 'Имя узла цепочки');
    if (nameErr) return failPatch(source, nameErr, expectedDigest);
  }

  const optParts: string[] = [];
  if (trimmedChain && trimmedChain !== 'default') {
    optParts.push(`on chain=${trimmedChain}`);
  } else {
    optParts.push('on chain');
  }

  const includeJoin = opts?.join ?? true;
  if (includeJoin) {
    optParts.push('join');
  }

  if (opts?.extraOpts) {
    for (let i = 0; i < opts.extraOpts.length; i++) {
      const raw = opts.extraOpts[i].trim();
      if (!raw) continue;
      const optErr = validateCleanTexFragment(raw, `Дополнительная опция узла цепочки [${i}]`);
      if (optErr) return failPatch(source, optErr, expectedDigest);
      optParts.push(raw);
    }
  }

  const namePart = nodeName ? ` (${nodeName})` : '';
  const statement = `\\node[${optParts.join(', ')}]${namePart} {${labelTex}};`;
  const stmtErr = validateCleanTexFragment(statement, 'Узел цепочки');
  if (stmtErr) return failPatch(source, stmtErr, expectedDigest);

  const eol = detectDocEol(source);
  const located = planInsertInsideLastClosedPicture(source, eol);
  if (!located.ok) return failPatch(source, located.errorRu, expectedDigest);

  const { offset, prefix, suffix, indent } = located.plan;
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: offset,
        endOffset: offset,
        replacement: `${prefix}${indent}${statement}${suffix}`,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu: `Добавление узла в цепочку '${trimmedChain || 'default'}'`,
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 3. Trees & Mindmaps (`trees`, `mindmap` libraries)
// ---------------------------------------------------------------------------

function parseTreeChildren(
  src: string,
  start: number,
  end: number,
  baseOffset: number,
  depth: number
): { ok: true; children: TreeNodeSpec[]; edgeFromParentOptionsRaw?: string } | { ok: false } {
  const children: TreeNodeSpec[] = [];
  let edgeFromParentOptionsRaw: string | undefined;
  let p = start;

  while (p < end) {
    p = skipWsAndComments(src, p, end);
    if (p >= end) break;
    const ch = src.charCodeAt(p);
    if (ch === CC_SEMI) break;

    const childAfter = matchKeywordAt(src, p, end, 'child');
    if (childAfter !== -1) {
      if (depth + 1 > MAX_TREE_DEPTH) {
        return { ok: false };
      }

      const childStart = p;
      let cur = skipWsAndComments(src, childAfter, end);
      let childOptionsRaw: string | undefined;

      if (cur < end && src.charCodeAt(cur) === CC_LBRACKET) {
        const brClose = findMatchingBracket(src, cur, end);
        if (brClose === -1) return { ok: false };
        childOptionsRaw = src.slice(cur + 1, brClose - 1).trim();
        cur = skipWsAndComments(src, brClose, end);
      }

      if (cur >= end || src.charCodeAt(cur) !== CC_LBRACE) {
        // E.g. `child[missing]` without body braces.
        const emptyChild: TreeNodeSpec = {
          depth: depth + 1,
          startOffset: baseOffset + childStart,
          endOffset: baseOffset + cur,
          children: [],
        };
        if (childOptionsRaw !== undefined) emptyChild.childOptionsRaw = childOptionsRaw;
        children.push(emptyChild);
        p = cur;
        continue;
      }

      const braceClose = findMatchingBrace(src, cur, end);
      if (braceClose === -1) return { ok: false };

      const innerStart = cur + 1;
      const innerEnd = braceClose - 1;
      const parsedChild = parseTreeNodeBody(
        src,
        innerStart,
        innerEnd,
        baseOffset,
        depth + 1,
        childStart,
        braceClose,
        childOptionsRaw
      );
      if (!parsedChild) return { ok: false };
      children.push(parsedChild);
      p = braceClose;
      continue;
    }

    if (startsWithAt(src, p, end, 'edge')) {
      const efpMatch = /^edge\s+from\s+parent\b/.exec(src.slice(p, end));
      if (efpMatch) {
        let cur = skipWsAndComments(src, p + efpMatch[0].length, end);
        if (cur < end && src.charCodeAt(cur) === CC_LBRACKET) {
          const brClose = findMatchingBracket(src, cur, end);
          if (brClose === -1) return { ok: false };
          edgeFromParentOptionsRaw = src.slice(cur + 1, brClose - 1).trim();
          cur = brClose;
        }
        p = cur;
        continue;
      }
    }

    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(src, p, end);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(src, p, end);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      const cw = readControlWord(src, p, end);
      p = cw ? cw.end : p + 2;
      continue;
    }

    if (ch === CC_LBRACE) {
      const close = findMatchingBrace(src, p, end);
      p = close !== -1 ? close : p + 1;
      continue;
    }

    if (ch === CC_LBRACKET) {
      const close = findMatchingBracket(src, p, end);
      p = close !== -1 ? close : p + 1;
      continue;
    }

    if (ch === CC_LPAREN) {
      const close = findMatchingParen(src, p, end);
      p = close !== -1 ? close : p + 1;
      continue;
    }

    p++;
  }

  return { ok: true, children, edgeFromParentOptionsRaw };
}

function parseTreeNodeBody(
  src: string,
  innerStart: number,
  innerEnd: number,
  baseOffset: number,
  depth: number,
  outerStart: number,
  outerEnd: number,
  childOptionsRaw: string | undefined
): TreeNodeSpec | null {
  let p = skipWsAndComments(src, innerStart, innerEnd);
  let nodeOptionsRaw: string | undefined;
  let nodeName: string | undefined;
  let label: string | undefined;

  const nodeAfter = matchKeywordAt(src, p, innerEnd, 'node');
  const coordAfter = nodeAfter === -1 ? matchKeywordAt(src, p, innerEnd, 'coordinate') : -1;
  if (nodeAfter !== -1 || coordAfter !== -1) {
    p = nodeAfter !== -1 ? nodeAfter : coordAfter;
    while (p < innerEnd) {
      p = skipWsAndComments(src, p, innerEnd);
      if (p >= innerEnd) break;
      const ch = src.charCodeAt(p);
      if (ch === CC_LBRACKET) {
        const brClose = findMatchingBracket(src, p, innerEnd);
        if (brClose === -1) return null;
        if (nodeOptionsRaw === undefined) {
          nodeOptionsRaw = src.slice(p + 1, brClose - 1).trim();
        }
        p = brClose;
        continue;
      }
      if (ch === CC_LPAREN) {
        const pClose = findMatchingParen(src, p, innerEnd);
        if (pClose === -1) return null;
        if (nodeName === undefined) {
          nodeName = src.slice(p + 1, pClose - 1).trim() || undefined;
        }
        p = pClose;
        continue;
      }
      if (ch === CC_LBRACE) {
        const bClose = findMatchingBrace(src, p, innerEnd);
        if (bClose === -1) return null;
        label = src.slice(p + 1, bClose - 1).trim();
        p = bClose;
        break;
      }
      break;
    }
  }

  const parsedKids = parseTreeChildren(src, p, innerEnd, baseOffset, depth);
  if (!parsedKids.ok) return null;

  const spec: TreeNodeSpec = {
    depth,
    startOffset: baseOffset + outerStart,
    endOffset: baseOffset + outerEnd,
    children: parsedKids.children,
  };
  if (label !== undefined) spec.label = label;
  if (nodeName !== undefined) spec.nodeName = nodeName;
  if (nodeOptionsRaw !== undefined) spec.nodeOptionsRaw = nodeOptionsRaw;
  if (childOptionsRaw !== undefined) spec.childOptionsRaw = childOptionsRaw;
  if (parsedKids.edgeFromParentOptionsRaw !== undefined) {
    spec.edgeFromParentOptionsRaw = parsedKids.edgeFromParentOptionsRaw;
  }
  return spec;
}

/**
 * Parses a TikZ tree / mindmap statement (`\node ... child { node ... } ...;`)
 * into a bounded `TreeNodeSpec` AST (`MAX_TREE_DEPTH = 32`).
 * Returns `null` if the statement is not a valid tree/node statement or exceeds `MAX_TREE_DEPTH`.
 */
export function parseTikzTree(stmtSrc: string, baseOffset = 0): TreeNodeSpec | null {
  const len = stmtSrc.length;
  let p = skipWsAndComments(stmtSrc, 0, len);
  if (p >= len || stmtSrc.charCodeAt(p) !== CC_BACKSLASH) return null;

  const cw = readControlWord(stmtSrc, p, len);
  if (!cw || (cw.name !== '\\node' && cw.name !== '\\coordinate')) return null;

  const stmtStart = p;
  p = cw.end;

  let nodeOptionsRaw: string | undefined;
  let nodeName: string | undefined;
  let label: string | undefined;

  while (p < len) {
    p = skipWsAndComments(stmtSrc, p, len);
    if (p >= len) break;
    const ch = stmtSrc.charCodeAt(p);
    if (ch === CC_SEMI) break;
    if (ch === CC_LBRACKET) {
      const brClose = findMatchingBracket(stmtSrc, p, len);
      if (brClose === -1) return null;
      if (nodeOptionsRaw === undefined) {
        nodeOptionsRaw = stmtSrc.slice(p + 1, brClose - 1).trim();
      }
      p = brClose;
      continue;
    }
    if (ch === CC_LPAREN) {
      const pClose = findMatchingParen(stmtSrc, p, len);
      if (pClose === -1) return null;
      if (nodeName === undefined) {
        nodeName = stmtSrc.slice(p + 1, pClose - 1).trim() || undefined;
      }
      p = pClose;
      continue;
    }
    if (ch === CC_LBRACE) {
      const bClose = findMatchingBrace(stmtSrc, p, len);
      if (bClose === -1) return null;
      label = stmtSrc.slice(p + 1, bClose - 1).trim();
      p = bClose;
      break;
    }
    const atEnd = matchKeywordAt(stmtSrc, p, len, 'at');
    if (atEnd !== -1) {
      p = skipWsAndComments(stmtSrc, atEnd, len);
      if (p < len && stmtSrc.charCodeAt(p) === CC_LPAREN) {
        const pClose = findMatchingParen(stmtSrc, p, len);
        if (pClose === -1) return null;
        p = pClose;
      }
      continue;
    }
    if (matchKeywordAt(stmtSrc, p, len, 'child') !== -1) {
      break;
    }
    p++;
  }

  const parsedKids = parseTreeChildren(stmtSrc, p, len, baseOffset, 0);
  if (!parsedKids.ok) return null;

  let stmtEnd = len;
  if (parsedKids.children.length > 0) {
    const lastChildLocalEnd = parsedKids.children[parsedKids.children.length - 1].endOffset - baseOffset;
    const semiIdx = skipWsAndComments(stmtSrc, lastChildLocalEnd, len);
    if (semiIdx < len && stmtSrc.charCodeAt(semiIdx) === CC_SEMI) {
      stmtEnd = semiIdx + 1;
    }
  } else {
    const semiIdx = skipWsAndComments(stmtSrc, p, len);
    if (semiIdx < len && stmtSrc.charCodeAt(semiIdx) === CC_SEMI) {
      stmtEnd = semiIdx + 1;
    }
  }

  const root: TreeNodeSpec = {
    depth: 0,
    startOffset: baseOffset + stmtStart,
    endOffset: baseOffset + stmtEnd,
    children: parsedKids.children,
  };
  if (label !== undefined) root.label = label;
  if (nodeName !== undefined) root.nodeName = nodeName;
  if (nodeOptionsRaw !== undefined) root.nodeOptionsRaw = nodeOptionsRaw;
  return root;
}

/**
 * Inserts `child[...] { node[...] {<labelTex>} ... }` immediately before the closing `;`
 * of a TikZ tree statement, preserving formatting and CRLF/LF line endings.
 */
export function planAppendTreeChild(
  source: string,
  statementId: string,
  labelTex: string,
  opts?: { childOpts?: string; nodeOpts?: string; edgeFromParentOpts?: string },
  expectedDigest?: string
): MultiSpanPatchResult {
  const labelErr = validateCleanTexFragment(labelTex, 'Подпись потомка дерева');
  if (labelErr) return failPatch(source, labelErr, expectedDigest);

  const childOpts = opts?.childOpts?.trim();
  if (childOpts) {
    const err = validateCleanTexFragment(childOpts, 'Опции child[...]');
    if (err) return failPatch(source, err, expectedDigest);
  }
  const nodeOpts = opts?.nodeOpts?.trim();
  if (nodeOpts) {
    const err = validateCleanTexFragment(nodeOpts, 'Опции node[...]');
    if (err) return failPatch(source, err, expectedDigest);
  }
  const efpOpts = opts?.edgeFromParentOpts?.trim();
  if (efpOpts) {
    const err = validateCleanTexFragment(efpOpts, 'Опции edge from parent[...]');
    if (err) return failPatch(source, err, expectedDigest);
  }

  const doc = parseTikzCst(source);
  const stmt = findStatementById(doc, statementId);
  if (!stmt) {
    return failPatch(source, `Утверждение дерева '${statementId}' не найдено.`, expectedDigest);
  }

  const stmtSrc = source.slice(stmt.span.start, stmt.span.end);
  const tree = parseTikzTree(stmtSrc, stmt.span.start);
  if (!tree) {
    return failPatch(
      source,
      `Утверждение '${statementId}' не является корректным деревом TikZ (или превышена MAX_TREE_DEPTH=${MAX_TREE_DEPTH}).`,
      expectedDigest
    );
  }

  const semiPos = stmt.span.end - 1;
  if (semiPos < stmt.span.start || source.charCodeAt(semiPos) !== CC_SEMI) {
    return failPatch(
      source,
      `Утверждение дерева '${statementId}' не завершается точкой с запятой ';'.`,
      expectedDigest
    );
  }

  const childHead = childOpts ? `child[${childOpts}]` : 'child';
  const nodeHead = nodeOpts ? `node[${nodeOpts}]` : 'node';
  const efpTail = efpOpts ? ` edge from parent[${efpOpts}]` : '';
  const childClause = `${childHead} { ${nodeHead} {${labelTex}}${efpTail} }`;

  const eol = detectDocEol(source);
  const isMultiLine = stmtSrc.includes('\n');
  let replacement: string;

  if (isMultiLine) {
    const rootIndent = leadingIndentAt(source, stmt.span.start);
    const semiLineStart = lineStartAt(source, semiPos);
    const beforeSemi = source.slice(semiLineStart, semiPos);
    let semiOnlyIndent = true;
    for (let i = 0; i < beforeSemi.length; i++) {
      if (!isHorizontalWhitespaceCode(beforeSemi.charCodeAt(i))) {
        semiOnlyIndent = false;
        break;
      }
    }
    if (semiOnlyIndent) {
      replacement = `  ${childClause}${eol}${beforeSemi}`;
    } else {
      replacement = `${eol}${rootIndent}  ${childClause}`;
    }
  } else {
    replacement = ` ${childClause}`;
  }

  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: semiPos,
        endOffset: semiPos,
        replacement,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu: 'Добавление дочернего узла дерева',
      },
    ],
    expectedDigest
  );
}

// ---------------------------------------------------------------------------
// 4. Graphs (`graphs` library + LuaLaTeX `graphdrawing` `#68` guard)
// ---------------------------------------------------------------------------

interface ExpandedGraphSub {
  entries: string[];
  exits: string[];
}

interface ParsedConnector {
  op: string;
  edgeOptionsRaw?: string;
  end: number;
}

function tryReadGraphConnector(src: string, pos: number, limit: number): ParsedConnector | null {
  if (pos >= limit) return null;
  let op: string | null = null;
  let end = pos;

  if (startsWithAt(src, pos, limit, '<->')) {
    op = '<->';
    end = pos + 3;
  } else if (startsWithAt(src, pos, limit, '-!-')) {
    op = '-!-';
    end = pos + 3;
  } else if (startsWithAt(src, pos, limit, '->')) {
    op = '->';
    end = pos + 2;
  } else if (startsWithAt(src, pos, limit, '<-')) {
    op = '<-';
    end = pos + 2;
  } else if (startsWithAt(src, pos, limit, '--')) {
    op = '--';
    end = pos + 2;
  }

  if (op === null) return null;

  let edgeOptionsRaw: string | undefined;
  let cur = skipWsAndComments(src, end, limit);
  if (cur < limit && src.charCodeAt(cur) === CC_LBRACKET) {
    const brClose = findMatchingBracket(src, cur, limit);
    if (brClose !== -1) {
      edgeOptionsRaw = src.slice(cur + 1, brClose - 1).trim();
      end = brClose;
    }
  }

  return edgeOptionsRaw !== undefined ? { op, edgeOptionsRaw, end } : { op, end };
}

function splitTopLevelByDelims(
  src: string,
  start: number,
  end: number,
  delimA: number,
  delimB?: number
): Array<{ start: number; end: number }> {
  const parts: Array<{ start: number; end: number }> = [];
  let partStart = start;
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let inQuotes = false;
  let p = start;

  while (p < end) {
    const ch = src.charCodeAt(p);
    if (!inQuotes && ch === CC_PERCENT) {
      p = skipLineComment(src, p, end);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      if (!inQuotes) {
        const verbEnd = trySkipVerb(src, p, end);
        if (verbEnd !== -1) {
          p = verbEnd;
          continue;
        }
        const envSkip = trySkipVerbatimEnv(src, p, end);
        if (envSkip !== null) {
          p = envSkip.end;
          continue;
        }
      }
      p += 2;
      continue;
    }
    if (ch === CC_DQUOTE) {
      inQuotes = !inQuotes;
      p++;
      continue;
    }
    if (!inQuotes) {
      if (ch === CC_LBRACE) braceDepth++;
      else if (ch === CC_RBRACE && braceDepth > 0) braceDepth--;
      else if (braceDepth === 0) {
        if (ch === CC_LBRACKET) bracketDepth++;
        else if (ch === CC_RBRACKET && bracketDepth > 0) bracketDepth--;
        else if (bracketDepth === 0) {
          if (ch === CC_LPAREN) parenDepth++;
          else if (ch === CC_RPAREN && parenDepth > 0) parenDepth--;
          else if (parenDepth === 0 && (ch === delimA || (delimB !== undefined && ch === delimB))) {
            parts.push({ start: partStart, end: p });
            partStart = p + 1;
          }
        }
      }
    }
    p++;
  }

  parts.push({ start: partStart, end });
  return parts;
}

function readGraphNodeAtom(
  src: string,
  start: number,
  limit: number,
  registerNode: (name: string) => void
): { nodeId?: string; end: number } {
  const p0 = skipWsAndComments(src, start, limit);
  let p = p0;
  let idEnd = p0;

  while (p < limit) {
    const ch = src.charCodeAt(p);
    if (ch === CC_PERCENT) break;
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(src, p, limit);
      if (verbEnd !== -1) {
        p = verbEnd;
        idEnd = p;
        continue;
      }
      const cw = readControlWord(src, p, limit);
      p = cw ? cw.end : p + 2;
      idEnd = p;
      continue;
    }
    if (ch === CC_HYPHEN || ch === CC_LT || ch === CC_GT) {
      if (tryReadGraphConnector(src, p, limit) !== null) break;
      p++;
      idEnd = p;
      continue;
    }
    if (
      ch === CC_LBRACE ||
      ch === CC_RBRACE ||
      ch === CC_LBRACKET ||
      ch === CC_RBRACKET ||
      ch === CC_SEMI ||
      ch === CC_COMMA ||
      ch === CC_SLASH ||
      ch === CC_DQUOTE ||
      isWhitespaceCode(ch)
    ) {
      break;
    }
    p++;
    idEnd = p;
  }

  const nodeId = src.slice(p0, idEnd).trim();
  if (nodeId) {
    registerNode(nodeId);
  }

  // Skip optional display label (`/"text"`), `as ...`, and `[nodeOpts]` attached to the node.
  let cur = p;
  while (cur < limit) {
    cur = skipWsAndComments(src, cur, limit);
    if (cur >= limit) break;
    const ch = src.charCodeAt(cur);
    if (ch === CC_SLASH) {
      cur = skipWsAndComments(src, cur + 1, limit);
      if (cur < limit && src.charCodeAt(cur) === CC_DQUOTE) {
        cur++;
        while (cur < limit && src.charCodeAt(cur) !== CC_DQUOTE) {
          if (src.charCodeAt(cur) === CC_BACKSLASH) cur += 2;
          else cur++;
        }
        if (cur < limit) cur++;
        continue;
      }
      if (cur < limit && src.charCodeAt(cur) === CC_LBRACE) {
        const close = findMatchingBrace(src, cur, limit);
        cur = close !== -1 ? close : cur + 1;
        continue;
      }
      continue;
    }
    if (ch === CC_LBRACKET) {
      const close = findMatchingBracket(src, cur, limit);
      if (close === -1) break;
      cur = close;
      continue;
    }
    if (ch === CC_DQUOTE) {
      cur++;
      while (cur < limit && src.charCodeAt(cur) !== CC_DQUOTE) {
        if (src.charCodeAt(cur) === CC_BACKSLASH) cur += 2;
        else cur++;
      }
      if (cur < limit) cur++;
      continue;
    }
    break;
  }

  return nodeId ? { nodeId, end: cur } : { end: cur };
}

function expandGraphBlock(
  src: string,
  start: number,
  end: number,
  depth: number,
  registerNode: (name: string) => void,
  edges: GraphEdgeSpec[]
): ExpandedGraphSub {
  if (depth > MAX_GRAPH_DEPTH) {
    return { entries: [], exits: [] };
  }

  const statements = splitTopLevelByDelims(src, start, end, CC_SEMI, CC_COMMA);
  const allEntries: string[] = [];
  const allExits: string[] = [];

  for (let s = 0; s < statements.length && s < MAX_GRAPH_GROUP_ITEMS; s++) {
    const seg = statements[s];
    if (isOnlyWsOrComments(src, seg.start, seg.end)) continue;

    const sub = expandGraphChain(src, seg.start, seg.end, depth, registerNode, edges);
    for (let i = 0; i < sub.entries.length && allEntries.length < MAX_GRAPH_GROUP_ITEMS; i++) {
      allEntries.push(sub.entries[i]);
    }
    for (let i = 0; i < sub.exits.length && allExits.length < MAX_GRAPH_GROUP_ITEMS; i++) {
      allExits.push(sub.exits[i]);
    }
    if (edges.length >= MAX_GRAPH_EDGES) break;
  }

  return { entries: allEntries, exits: allExits };
}

function expandGraphChain(
  src: string,
  start: number,
  end: number,
  depth: number,
  registerNode: (name: string) => void,
  edges: GraphEdgeSpec[]
): ExpandedGraphSub {
  let p = start;
  let firstSub: ExpandedGraphSub | null = null;
  let prevSub: ExpandedGraphSub | null = null;
  let pendingConn: ParsedConnector | null = null;

  while (p < end) {
    p = skipWsAndComments(src, p, end);
    if (p >= end) break;

    const ch = src.charCodeAt(p);
    let currentSub: ExpandedGraphSub | null = null;

    if (ch === CC_LBRACE) {
      const bClose = findMatchingBrace(src, p, end);
      if (bClose === -1) break;
      currentSub = expandGraphBlock(src, p + 1, bClose - 1, depth + 1, registerNode, edges);
      p = bClose;
    } else if (ch === CC_LBRACKET) {
      const brClose = findMatchingBracket(src, p, end);
      p = brClose !== -1 ? brClose : p + 1;
      continue;
    } else {
      const conn = tryReadGraphConnector(src, p, end);
      if (conn !== null) {
        pendingConn = conn;
        p = conn.end;
        continue;
      }

      const atom = readGraphNodeAtom(src, p, end, registerNode);
      if (atom.nodeId) {
        currentSub = { entries: [atom.nodeId], exits: [atom.nodeId] };
      }
      if (atom.end <= p) {
        p++;
        continue;
      }
      p = atom.end;
    }

    if (currentSub !== null) {
      if (firstSub === null) {
        firstSub = currentSub;
      }
      if (prevSub !== null && pendingConn !== null) {
        outer: for (let u = 0; u < prevSub.exits.length; u++) {
          for (let v = 0; v < currentSub.entries.length; v++) {
            if (edges.length >= MAX_GRAPH_EDGES) break outer;
            const edge: GraphEdgeSpec = {
              from: prevSub.exits[u],
              to: currentSub.entries[v],
              connector: pendingConn.op,
            };
            if (pendingConn.edgeOptionsRaw !== undefined) {
              edge.edgeOptionsRaw = pendingConn.edgeOptionsRaw;
            }
            edges.push(edge);
          }
        }
        pendingConn = null;
      }
      prevSub = currentSub;
    }
  }

  return {
    entries: firstSub ? firstSub.entries : [],
    exits: prevSub ? prevSub.exits : [],
  };
}

/**
 * Parses a TikZ `\graph [...] { ... };` statement and expands group/chain syntax
 * (e.g. `a -> {b, c} -> d`) into concrete `GraphEdgeSpec` entries.
 */
export function parseGraphSpec(stmtSrc: string, baseOffset = 0): GraphSpec | null {
  const len = stmtSrc.length;
  let p = skipWsAndComments(stmtSrc, 0, len);
  if (p >= len || stmtSrc.charCodeAt(p) !== CC_BACKSLASH) return null;

  const cw = readControlWord(stmtSrc, p, len);
  if (!cw || cw.name !== '\\graph') return null;

  const stmtStart = p;
  p = skipWsAndComments(stmtSrc, cw.end, len);

  let optionsRaw: string | undefined;
  let optionsStart: number | undefined;
  let optionsEnd: number | undefined;

  if (p < len && stmtSrc.charCodeAt(p) === CC_LBRACKET) {
    const brClose = findMatchingBracket(stmtSrc, p, len);
    if (brClose === -1) return null;
    optionsStart = p;
    optionsEnd = brClose;
    optionsRaw = stmtSrc.slice(p + 1, brClose - 1);
    p = skipWsAndComments(stmtSrc, brClose, len);
  }

  if (p >= len || stmtSrc.charCodeAt(p) !== CC_LBRACE) return null;
  const bClose = findMatchingBrace(stmtSrc, p, len);
  if (bClose === -1) return null;

  let stmtEnd = bClose;
  const afterBody = skipWsAndComments(stmtSrc, bClose, len);
  if (afterBody < len && stmtSrc.charCodeAt(afterBody) === CC_SEMI) {
    stmtEnd = afterBody + 1;
  }

  const nodes: string[] = [];
  const seenNodes = new Set<string>();
  const registerNode = (name: string): void => {
    if (!seenNodes.has(name)) {
      seenNodes.add(name);
      nodes.push(name);
    }
  };
  const edges: GraphEdgeSpec[] = [];

  expandGraphBlock(stmtSrc, p + 1, bClose - 1, 0, registerNode, edges);

  const spec: GraphSpec = {
    nodes,
    edges,
    startOffset: baseOffset + stmtStart,
    endOffset: baseOffset + stmtEnd,
  };
  if (optionsRaw !== undefined) spec.optionsRaw = optionsRaw;
  if (optionsStart !== undefined) spec.optionsStart = baseOffset + optionsStart;
  if (optionsEnd !== undefined) spec.optionsEnd = baseOffset + optionsEnd;
  return spec;
}

function findGdLayoutKeyInOptions(
  optionsRaw: string,
  baseOffset: number,
  lineStarts: readonly number[],
  depth: number
): GraphdrawingLuaGuardResult | null {
  if (depth > MAX_STYLE_SCAN_DEPTH) return null;
  const entries = parsePgfKeysAst(optionsRaw, baseOffset);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const norm = normalizeOptionKeyName(entry.keyName).replace(/\s+/g, ' ').trim();
    if (GD_LAYOUT_KEYS.has(norm)) {
      return {
        lineNumber: offsetToLine(lineStarts, entry.keyStart),
        matchedToken: norm,
        reasonRu: `Ключ раскладки '${norm}' из библиотеки graphdrawing требует компилятора LuaLaTeX.`,
      };
    }
    if (
      (entry.handler === 'style' ||
        entry.handler === 'append-style' ||
        entry.handler === 'prefix-style') &&
      entry.valueRaw !== undefined &&
      entry.valueStart !== undefined
    ) {
      const trimmedVal = entry.valueRaw.trim();
      const inner = stripOuterBraces(trimmedVal);
      const innerShift = trimmedVal.startsWith('{') ? 1 : 0;
      const nested = findGdLayoutKeyInOptions(inner, entry.valueStart + innerShift, lineStarts, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Detects whether the document uses TikZ Lua `graphdrawing` (`AI88 #68` guard), which requires
 * LuaLaTeX instead of XeLaTeX. Scans for:
 *   - `\usetikzlibrary{...graphdrawing...}`
 *   - `\usegdlibrary{...}`
 *   - GD layout keys in `[...]` options or `\tikzset{...}` / `\pgfkeys{...}` arguments
 *     (`layered layout`, `tree layout`, `spring layout`, `spring electrical layout`,
 *     `force layout`, `circular layout`, `phylogenetic layout`).
 *
 * Strictly masks `%` comments, `\verb`, and verbatim environments.
 */
export function detectGraphdrawingLuaLatexRequirement(
  source: string
): GraphdrawingLuaGuardResult | null {
  const len = source.length;
  const lineStarts = computeLineStarts(source);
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
        if (cw.name === '\\usetikzlibrary') {
          let cur = skipWsAndComments(source, cw.end, len);
          if (cur < len && source.charCodeAt(cur) === CC_LBRACKET) {
            const brClose = findMatchingBracket(source, cur, len);
            if (brClose !== -1) cur = skipWsAndComments(source, brClose, len);
          }
          if (cur < len && source.charCodeAt(cur) === CC_LBRACE) {
            const bClose = findMatchingBrace(source, cur, len);
            if (bClose !== -1) {
              const libParts = splitTopLevelByDelims(source, cur + 1, bClose - 1, CC_COMMA);
              for (let i = 0; i < libParts.length; i++) {
                const trim = trimCodeSpan(source, libParts[i].start, libParts[i].end);
                const libName = source.slice(trim.start, trim.end).trim();
                if (libName === 'graphdrawing') {
                  return {
                    lineNumber: offsetToLine(lineStarts, trim.start),
                    matchedToken: 'graphdrawing',
                    reasonRu:
                      'Библиотека TikZ graphdrawing работает только с LuaLaTeX (переключите движок с XeLaTeX на LuaLaTeX).',
                  };
                }
              }
              p = bClose;
              continue;
            }
          }
        } else if (cw.name === '\\usegdlibrary') {
          return {
            lineNumber: offsetToLine(lineStarts, p),
            matchedToken: '\\usegdlibrary',
            reasonRu:
              'Команда \\usegdlibrary относится к библиотеке graphdrawing и требует компилятора LuaLaTeX.',
          };
        } else if (cw.name === '\\tikzset' || cw.name === '\\pgfkeys') {
          const cur = skipWsAndComments(source, cw.end, len);
          if (cur < len && source.charCodeAt(cur) === CC_LBRACE) {
            const bClose = findMatchingBrace(source, cur, len);
            if (bClose !== -1) {
              const hit = findGdLayoutKeyInOptions(
                source.slice(cur + 1, bClose - 1),
                cur + 1,
                lineStarts,
                0
              );
              if (hit) return hit;
              p = bClose;
              continue;
            }
          }
        }
        p = cw.end;
        continue;
      }
      p += 2;
      continue;
    }

    if (ch === CC_LBRACKET) {
      const brClose = findMatchingBracket(source, p, len);
      if (brClose !== -1) {
        const hit = findGdLayoutKeyInOptions(
          source.slice(p + 1, brClose - 1),
          p + 1,
          lineStarts,
          0
        );
        if (hit) return hit;
        p = brClose;
        continue;
      }
    }

    p++;
  }

  return null;
}
