/**
 * Zero-split O(N) `charCodeAt` index-based TeX/TikZ scanner for Clean-TikZ CST.
 *
 * - Preserves exact UTF-16 code-unit offsets and 1-based physical lines (`\r\n` = 1 newline).
 * - Masks `%` comments (even backslash parity), `\verb*?<delim>...<delim>`,
 *   and verbatim environments (`verbatim`, `verbatim*`, `lstlisting`, `minted`).
 * - Matches the exact Rust Class-C boundary token list.
 */

import { LEGACY_N1_MARKER, MAX_GROUP_DEPTH } from './model';
import type { CharSpan } from './model';

const CC_TAB = 9;
const CC_LF = 10;
const CC_CR = 13;
const CC_SPACE = 32;
const CC_PERCENT = 37;
const CC_LPAREN = 40;
const CC_RPAREN = 41;
const CC_STAR = 42;
const CC_SEMI = 59;
const CC_LBRACKET = 91;
const CC_BACKSLASH = 92;
const CC_RBRACKET = 93;
const CC_LBRACE = 123;
const CC_RBRACE = 125;

const VERBATIM_ENVS: readonly string[] = ['verbatim', 'verbatim*', 'lstlisting', 'minted'];

/** Exact Class-C control-sequence boundary list mirrored from Rust `tikz_cst`. */
export const CLASS_C_TOKENS: ReadonlySet<string> = new Set([
  '\\catcode',
  '\\csname',
  '\\endcsname',
  '\\expandafter',
  '\\noexpand',
  '\\let',
  '\\futurelet',
  '\\pgfextra',
  '\\write18',
  '\\ShellEscape',
  '\\openin',
  '\\openout',
  '\\read',
  '\\write',
  '\\immediate',
  '\\special',
  '\\tikzexternalize',
  '\\directlua',
  '\\latelua',
]);

export interface LegacyN1Hit {
  /** Inclusive offset starting at the leading space before `% tikzarium:n1:`. */
  start: number;
  /** Exclusive offset right after the trimmed hex payload (excludes trailing `\r\n`/`\n`). */
  end: number;
  hex: string;
}

export interface DecodedLegacyN1Payload {
  schema: number;
  id: number;
  tool: string;
  draft: {
    values: Record<string, string>;
  };
}

export interface ExtractedNodeMeta {
  optionsSpan?: { start: number; end: number };
  nodeName?: string;
  nodeAtRaw?: string;
}

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

export function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

export function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function isAsciiIdentChar(code: number): boolean {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 95; // '_'
}

export function isWhitespaceCode(code: number): boolean {
  return code === CC_SPACE || code === CC_TAB || code === CC_CR || code === CC_LF || code === 12;
}

export function isHorizontalWhitespaceCode(code: number): boolean {
  return code === CC_SPACE || code === CC_TAB;
}

export function isHexDigit(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

/** True when an odd number of backslashes immediately precede `index`. */
export function isEscapedAt(source: string, index: number): boolean {
  let count = 0;
  for (let i = index - 1; i >= 0 && source.charCodeAt(i) === CC_BACKSLASH; i--) {
    count++;
  }
  return (count & 1) === 1;
}

/** TeX consumes the line ending after %, allowing the next line to continue a token. */
export function hasCommentJoinedToken(source: string): boolean {
  for (let cursor = source.indexOf('%'); cursor >= 0;) {
    if (isEscapedAt(source, cursor)) {
      cursor = source.indexOf('%', cursor + 1);
      continue;
    }
    const newline = source.indexOf('\n', cursor + 1);
    if (newline < 0) return false;
    let next = newline + 1;
    while (source[next] === ' ' || source[next] === '\t') next++;
    if (/[A-Za-z0-9_/-]/.test(source.charAt(cursor - 1)) && /[A-Za-z0-9_/.-]/.test(source.charAt(next))) return true;
    cursor = source.indexOf('%', newline + 1);
  }
  return false;
}

/** Builds physical 1-based line start offsets (`\r\n` counts as a single newline). */
export function computeLineStarts(source: string): number[] {
  const starts: number[] = [0];
  let pos = 0;
  while (true) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1) break;
    starts.push(nl + 1);
    pos = nl + 1;
  }
  return starts;
}

/** Converts a UTF-16 offset to a 1-based physical line number via binary search. */
export function offsetToLine(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo + 1;
}

export function makeCharSpan(lineStarts: readonly number[], start: number, end: number): CharSpan {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.max(safeStart, end);
  const lineStart = offsetToLine(lineStarts, safeStart);
  const lineEnd = safeEnd > safeStart ? offsetToLine(lineStarts, safeEnd - 1) : lineStart;
  return { start: safeStart, end: safeEnd, lineStart, lineEnd };
}

/** Detects whether the document uses LF, CRLF, or mixed line endings. */
export function detectLineEnding(source: string): '\r\n' | '\n' | 'mixed' {
  let hasCrlf = false;
  let hasLf = false;
  let pos = 0;
  while (true) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1) break;
    if (nl > 0 && source.charCodeAt(nl - 1) === CC_CR) {
      hasCrlf = true;
    } else {
      hasLf = true;
    }
    if (hasCrlf && hasLf) return 'mixed';
    pos = nl + 1;
  }
  return hasCrlf ? '\r\n' : '\n';
}

/** Advances past a `%` comment body (stopping before `\r`/`\n` or `limit`). */
export function skipLineComment(source: string, pos: number, limit: number): number {
  const nl = source.indexOf('\n', pos);
  if (nl === -1 || nl >= limit) return limit;
  if (nl > pos && source.charCodeAt(nl - 1) === CC_CR) return nl - 1;
  return nl;
}

/** Returns true if `source` contains exact ASCII substring `word` at `pos`. */
export function startsWithAt(source: string, pos: number, limit: number, word: string): boolean {
  const wlen = word.length;
  if (pos + wlen > limit) return false;
  for (let i = 0; i < wlen; i++) {
    if (source.charCodeAt(pos + i) !== word.charCodeAt(i)) return false;
  }
  return true;
}

/** Reads a TeX control word `\letters` starting at `pos`. Returns `null` if not a control word. */
export function readControlWord(
  source: string,
  pos: number,
  limit: number
): { name: string; end: number } | null {
  if (pos >= limit || source.charCodeAt(pos) !== CC_BACKSLASH) return null;
  const first = pos + 1;
  if (first >= limit || !isAsciiLetter(source.charCodeAt(first))) return null;
  let end = first + 1;
  while (end < limit && isAsciiLetter(source.charCodeAt(end))) {
    end++;
  }
  return { name: source.slice(pos, end), end };
}

/**
 * If `pos` starts `\verb` or `\verb*` followed by a delimiter, returns exclusive end offset
 * right after the closing delimiter (or line end if unclosed). Otherwise returns `-1`.
 */
export function trySkipVerb(source: string, pos: number, limit: number): number {
  if (!startsWithAt(source, pos, limit, '\\verb')) return -1;
  let p = pos + 5;
  if (p < limit && isAsciiLetter(source.charCodeAt(p))) return -1;
  if (p < limit && source.charCodeAt(p) === CC_STAR) p++;
  if (p >= limit) return limit;
  const delim = source.charCodeAt(p);
  if (delim === CC_LF || delim === CC_CR) return p;
  p++;
  while (p < limit) {
    const ch = source.charCodeAt(p);
    if (ch === delim) return p + 1;
    if (ch === CC_LF) return p;
    p++;
  }
  return limit;
}

/**
 * Reads `\begin{envName}` starting at `pos`. Returns `{ envName, end }` or `null`.
 */
export function matchBeginOrEndEnv(
  source: string,
  pos: number,
  limit: number,
  keyword: '\\begin' | '\\end'
): { envName: string; end: number } | null {
  if (!startsWithAt(source, pos, limit, keyword)) return null;
  let p = pos + keyword.length;
  if (p < limit && isAsciiLetter(source.charCodeAt(p))) return null;
  while (p < limit && isHorizontalWhitespaceCode(source.charCodeAt(p))) p++;
  if (p >= limit || source.charCodeAt(p) !== CC_LBRACE) return null;
  const nameStart = p + 1;
  const close = source.indexOf('}', nameStart);
  if (close === -1 || close >= limit) return null;
  const envName = source.slice(nameStart, close).trim();
  if (!envName) return null;
  return { envName, end: close + 1 };
}

export function isVerbatimEnvName(envName: string): boolean {
  for (let i = 0; i < VERBATIM_ENVS.length; i++) {
    if (VERBATIM_ENVS[i] === envName) return true;
  }
  return false;
}

/**
 * If `pos` starts `\begin{verbatim|verbatim*|lstlisting|minted}`, scans until the matching
 * `\end{<same>}` and returns `{ envName, end }` (where `end` is exclusive after `\end{...}`).
 */
export function trySkipVerbatimEnv(
  source: string,
  pos: number,
  limit: number
): { envName: string; end: number } | null {
  const open = matchBeginOrEndEnv(source, pos, limit, '\\begin');
  if (!open || !isVerbatimEnvName(open.envName)) return null;
  const endMarker = `\\end{${open.envName}}`;
  const found = source.indexOf(endMarker, open.end);
  if (found === -1 || found + endMarker.length > limit) {
    return { envName: open.envName, end: limit };
  }
  return { envName: open.envName, end: found + endMarker.length };
}

/** Advances past whitespace and unescaped `%` comments (including newlines). */
export function skipWsAndComments(source: string, pos: number, limit: number): number {
  let p = pos;
  while (p < limit) {
    const ch = source.charCodeAt(p);
    if (isWhitespaceCode(ch)) {
      p++;
    } else if (ch === CC_PERCENT) {
      p = skipLineComment(source, p, limit);
    } else {
      break;
    }
  }
  return p;
}

/** Opening parenthesis of a relative coordinate after a + or ++ prefix and TeX trivia. */
export function relativeCoordinateParenAt(source: string, start: number, limit: number): number {
  if (source[start] !== '+') return -1;
  const afterPrefix = start + (source[start + 1] === '+' ? 2 : 1);
  const pos = skipWsAndComments(source, afterPrefix, limit);
  return pos < limit && source[pos] === '(' ? pos : -1;
}

/** Advances past horizontal whitespace only (`space` / `tab`). */
export function skipHorizontalWs(source: string, pos: number, limit: number): number {
  let p = pos;
  while (p < limit && isHorizontalWhitespaceCode(source.charCodeAt(p))) p++;
  return p;
}

/** Advances past a single TeX token if it is a comment, `\verb`, verbatim env, or escaped char. */
function skipMaskedOrEscape(source: string, pos: number, limit: number): number {
  const ch = source.charCodeAt(pos);
  if (ch === CC_PERCENT) {
    return skipLineComment(source, pos, limit);
  }
  if (ch === CC_BACKSLASH) {
    const verbEnd = trySkipVerb(source, pos, limit);
    if (verbEnd !== -1) return verbEnd;
    const envSkip = trySkipVerbatimEnv(source, pos, limit);
    if (envSkip !== null) return envSkip.end;
    if (pos + 1 < limit && !isAsciiLetter(source.charCodeAt(pos + 1))) {
      return pos + 2;
    }
  }
  return -1;
}

/** Matches balanced `{...}` starting at `openPos`. Returns exclusive end offset or `-1`. */
export function findMatchingBrace(
  source: string,
  openPos: number,
  limit: number,
  maxDepth = MAX_GROUP_DEPTH
): number {
  if (openPos >= limit || source.charCodeAt(openPos) !== CC_LBRACE) return -1;
  let depth = 1;
  let p = openPos + 1;
  while (p < limit) {
    const masked = skipMaskedOrEscape(source, p, limit);
    if (masked !== -1) {
      p = masked;
      continue;
    }
    const ch = source.charCodeAt(p);
    if (ch === CC_LBRACE) {
      depth++;
      if (depth > maxDepth) return -1;
    } else if (ch === CC_RBRACE) {
      depth--;
      if (depth === 0) return p + 1;
    }
    p++;
  }
  return -1;
}

/** Matches balanced `[...]` starting at `openPos`, respecting nested `{...}` groups. */
export function findMatchingBracket(
  source: string,
  openPos: number,
  limit: number,
  maxDepth = MAX_GROUP_DEPTH
): number {
  if (openPos >= limit || source.charCodeAt(openPos) !== CC_LBRACKET) return -1;
  let bracketDepth = 1;
  let braceDepth = 0;
  let p = openPos + 1;
  while (p < limit) {
    const masked = skipMaskedOrEscape(source, p, limit);
    if (masked !== -1) {
      p = masked;
      continue;
    }
    const ch = source.charCodeAt(p);
    if (ch === CC_LBRACE) {
      braceDepth++;
      if (braceDepth + bracketDepth > maxDepth) return -1;
    } else if (ch === CC_RBRACE) {
      if (braceDepth > 0) braceDepth--;
    } else if (braceDepth === 0) {
      if (ch === CC_LBRACKET) {
        bracketDepth++;
        if (bracketDepth > maxDepth) return -1;
      } else if (ch === CC_RBRACKET) {
        bracketDepth--;
        if (bracketDepth === 0) return p + 1;
      }
    }
    p++;
  }
  return -1;
}

/** Matches balanced `(...)` starting at `openPos`, respecting nested `{...}` and `[...]`. */
export function findMatchingParen(
  source: string,
  openPos: number,
  limit: number,
  maxDepth = MAX_GROUP_DEPTH
): number {
  if (openPos >= limit || source.charCodeAt(openPos) !== CC_LPAREN) return -1;
  let parenDepth = 1;
  let braceDepth = 0;
  let bracketDepth = 0;
  let p = openPos + 1;
  while (p < limit) {
    const masked = skipMaskedOrEscape(source, p, limit);
    if (masked !== -1) {
      p = masked;
      continue;
    }
    const ch = source.charCodeAt(p);
    if (ch === CC_LBRACE) {
      braceDepth++;
      if (braceDepth + parenDepth + bracketDepth > maxDepth) return -1;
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
          if (parenDepth > maxDepth) return -1;
        } else if (ch === CC_RPAREN) {
          parenDepth--;
          if (parenDepth === 0) return p + 1;
        }
      }
    }
    p++;
  }
  return -1;
}

/**
 * Finds the end of a TikZ statement terminated by a top-level `;` (outside `{}`, `[]`, `()`,
 * comments, `\verb`, and verbatim environments). Stops early at an unmatched `\end{...}`.
 */
export function findStatementEnd(
  source: string,
  start: number,
  limit: number,
  maxDepth = MAX_GROUP_DEPTH
): { end: number; hasSemicolon: boolean } {
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let p = start;
  while (p < limit) {
    const masked = skipMaskedOrEscape(source, p, limit);
    if (masked !== -1) {
      p = masked;
      continue;
    }
    const ch = source.charCodeAt(p);
    if (ch === CC_BACKSLASH && braceDepth === 0 && bracketDepth === 0 && parenDepth === 0) {
      if (matchBeginOrEndEnv(source, p, limit, '\\end') !== null) {
        return { end: p, hasSemicolon: false };
      }
      const cw = readControlWord(source, p, limit);
      if (cw) {
        p = cw.end;
        continue;
      }
    }
    if (ch === CC_LBRACE) {
      braceDepth++;
      if (braceDepth > maxDepth) return { end: limit, hasSemicolon: false };
    } else if (ch === CC_RBRACE) {
      if (braceDepth > 0) braceDepth--;
    } else if (braceDepth === 0) {
      if (ch === CC_LBRACKET) {
        bracketDepth++;
        if (bracketDepth > maxDepth) return { end: limit, hasSemicolon: false };
      } else if (ch === CC_RBRACKET) {
        if (bracketDepth > 0) bracketDepth--;
      } else if (bracketDepth === 0) {
        if (ch === CC_LPAREN) {
          parenDepth++;
          if (parenDepth > maxDepth) return { end: limit, hasSemicolon: false };
        } else if (ch === CC_RPAREN) {
          if (parenDepth > 0) parenDepth--;
        } else if (ch === CC_SEMI && parenDepth === 0) {
          return { end: p + 1, hasSemicolon: true };
        }
      }
    }
    p++;
  }
  return { end: limit, hasSemicolon: false };
}

/**
 * Finds the matching `\end{envName}` for a `\begin{envName}` whose header ended at `bodyStart`,
 * handling nested `\begin{envName}...\end{envName}` pairs while skipping comments and verbatim.
 */
export function findMatchingEnvEnd(
  source: string,
  envName: string,
  bodyStart: number,
  limit: number
): { bodyEnd: number; fullEnd: number; closed: boolean } {
  let depth = 1;
  let p = bodyStart;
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
      const open = matchBeginOrEndEnv(source, p, limit, '\\begin');
      if (open) {
        if (isVerbatimEnvName(open.envName)) {
          const skip = trySkipVerbatimEnv(source, p, limit);
          p = skip ? skip.end : limit;
          continue;
        }
        if (open.envName === envName) {
          depth++;
        }
        p = open.end;
        continue;
      }
      const close = matchBeginOrEndEnv(source, p, limit, '\\end');
      if (close) {
        if (close.envName === envName) {
          depth--;
          if (depth === 0) {
            return { bodyEnd: p, fullEnd: close.end, closed: true };
          }
        }
        p = close.end;
        continue;
      }
      if (p + 1 < limit && !isAsciiLetter(source.charCodeAt(p + 1))) {
        p += 2;
        continue;
      }
    }
    p++;
  }
  return { bodyEnd: limit, fullEnd: limit, closed: false };
}

/**
 * Scans `[start, end)` for any Class-C control sequence while skipping `%` comments,
 * escaped characters (`\\let`, `\%`), `\verb*?<d>...<d>`, and verbatim environments.
 */
export function detectClassCToken(source: string, start: number, end: number): string | null {
  let p = start;
  while (p < end) {
    const ch = source.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(source, p, end);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(source, p, end);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(source, p, end);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      const cw = readControlWord(source, p, end);
      if (cw) {
        if (cw.name === '\\write') {
          const afterWs = skipHorizontalWs(source, cw.end, end);
          if (startsWithAt(source, afterWs, end, '18')) {
            const after18 = afterWs + 2;
            if (after18 >= end || !isAsciiDigit(source.charCodeAt(after18))) {
              return '\\write18';
            }
          }
        }
        if (CLASS_C_TOKENS.has(cw.name)) {
          return cw.name;
        }
        p = cw.end;
        continue;
      }
      if (p + 1 < end) {
        p += 2;
        continue;
      }
    }
    p++;
  }
  return null;
}

/** Strictly decodes a legacy `tikzarium:n1:<hex>` payload (matching Rust/TS schema v1 contract). */
export function decodeLegacyN1Hex(hex: string): DecodedLegacyN1Payload | null {
  if (!hex || hex.length > 24_000 || (hex.length & 1) !== 0) return null;
  for (let i = 0; i < hex.length; i++) {
    if (!isHexDigit(hex.charCodeAt(i))) return null;
  }
  try {
    const bytes = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < bytes.length; i++) {
      const hi = hexDigitValue(hex.charCodeAt(i << 1));
      const lo = hexDigitValue(hex.charCodeAt((i << 1) + 1));
      bytes[i] = (hi << 4) | lo;
    }
    const text = UTF8_DECODER.decode(bytes);
    const parsed = JSON.parse(text) as Partial<DecodedLegacyN1Payload>;
    if (
      parsed &&
      parsed.schema === 1 &&
      typeof parsed.id === 'number' &&
      typeof parsed.tool === 'string' &&
      parsed.draft &&
      typeof parsed.draft === 'object' &&
      parsed.draft.values &&
      typeof parsed.draft.values === 'object' &&
      !Array.isArray(parsed.draft.values)
    ) {
      return parsed as DecodedLegacyN1Payload;
    }
    return null;
  } catch {
    return null;
  }
}

function hexDigitValue(code: number): number {
  if (code <= 57) return code - 48;
  if (code <= 70) return code - 55;
  return code - 87;
}

/**
 * Detects a verified ` % tikzarium:n1:<hex>` suffix inside physical line `[lineStart, lineEnd)`
 * (excluding trailing `\r\n`/`\n`). Ignores escaped `\%` and suffixes behind earlier user comments.
 */
export function detectLegacyN1Span(
  source: string,
  lineStart: number,
  lineEnd: number
): LegacyN1Hit | null {
  const markerLen = LEGACY_N1_MARKER.length;
  if (lineEnd - lineStart < markerLen + 2) return null;

  // Walk the line checking for the first unescaped `%`, skipping `\verb|...|`.
  let p = lineStart;
  while (p < lineEnd) {
    const ch = source.charCodeAt(p);
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(source, p, lineEnd);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      p += 2;
      continue;
    }
    if (ch === CC_PERCENT) {
      if (p > lineStart && startsWithAt(source, p - 1, lineEnd, LEGACY_N1_MARKER)) {
        const hexStart = p - 1 + markerLen;
        let hexEnd = lineEnd;
        while (hexEnd > hexStart && isHorizontalWhitespaceCode(source.charCodeAt(hexEnd - 1))) {
          hexEnd--;
        }
        const hex = source.slice(hexStart, hexEnd);
        if (decodeLegacyN1Hex(hex) !== null) {
          return { start: p - 1, end: hexEnd, hex };
        }
      }
      // First unescaped `%` was a regular user comment (or unverified n1 marker).
      return null;
    }
    p++;
  }
  return null;
}

/**
 * Detects whether a path statement `[start, end)` contains an inline `node`, `coordinate`,
 * or `pic` segment at top level (outside `[...]`, `(...)`, `{...}`, comments, and `\verb`).
 */
export function hasInlineNodeInPath(source: string, start: number, end: number): boolean {
  let p = start;
  // Skip the leading command (e.g. `\draw`) so we never inspect the command head itself.
  p = skipWsAndComments(source, p, end);
  if (p < end && source.charCodeAt(p) === CC_BACKSLASH) {
    const cw = readControlWord(source, p, end);
    if (cw) p = cw.end;
  }

  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  while (p < end) {
    const masked = skipMaskedOrEscape(source, p, end);
    if (masked !== -1) {
      p = masked;
      continue;
    }
    const ch = source.charCodeAt(p);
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
    if (braceDepth > 0) {
      p++;
      continue;
    }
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
    if (bracketDepth > 0) {
      p++;
      continue;
    }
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
    if (parenDepth > 0) {
      p++;
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const cw = readControlWord(source, p, end);
      if (cw) {
        p = cw.end;
        continue;
      }
      p += 2;
      continue;
    }
    if (isAsciiLetter(ch)) {
      const wordStart = p;
      while (p < end && isAsciiLetter(source.charCodeAt(p))) p++;
      const prevOk = wordStart === start || !isAsciiIdentChar(source.charCodeAt(wordStart - 1));
      const wordLen = p - wordStart;
      if (prevOk && (wordLen === 3 || wordLen === 4 || wordLen === 10)) {
        const word = source.slice(wordStart, p);
        if (word === 'node' || word === 'coordinate' || word === 'pic') {
          const next = p < end ? source.charCodeAt(p) : CC_SEMI;
          if (
            isWhitespaceCode(next) ||
            next === CC_LBRACKET ||
            next === CC_LPAREN ||
            next === CC_LBRACE ||
            next === 58 // ':'
          ) {
            return true;
          }
        }
      }
      continue;
    }
    p++;
  }
  return false;
}

/**
 * Extracts optional `[opts]`, `(nodeName)`, and `at (coord)` metadata from a `\node`,
 * `\coordinate`, or `\pic` statement `[start, end)`.
 */
export function extractNodeNameAndAt(
  source: string,
  start: number,
  end: number
): ExtractedNodeMeta {
  const result: ExtractedNodeMeta = {};
  let p = skipWsAndComments(source, start, end);
  if (p < end && source.charCodeAt(p) === CC_BACKSLASH) {
    const cw = readControlWord(source, p, end);
    if (cw) p = cw.end;
  }

  while (p < end) {
    p = skipWsAndComments(source, p, end);
    if (p >= end) break;
    const ch = source.charCodeAt(p);
    if (ch === CC_LBRACE || ch === CC_SEMI) break;

    if (ch === CC_LBRACKET) {
      const close = findMatchingBracket(source, p, end);
      if (close === -1) break;
      if (!result.optionsSpan) {
        result.optionsSpan = { start: p, end: close };
      }
      p = close;
      continue;
    }

    if (ch === CC_LPAREN) {
      const close = findMatchingParen(source, p, end);
      if (close === -1) break;
      if (result.nodeName === undefined) {
        const candidate = source.slice(p + 1, close - 1).trim();
        if (candidate) result.nodeName = candidate;
      }
      p = close;
      continue;
    }

    if (startsWithAt(source, p, end, 'at') && (p + 2 >= end || !isAsciiIdentChar(source.charCodeAt(p + 2)))) {
      const afterAt = skipWsAndComments(source, p + 2, end);
      if (afterAt < end && source.charCodeAt(afterAt) === CC_LPAREN) {
        const close = findMatchingParen(source, afterAt, end);
        if (close === -1) break;
        const coord = source.slice(afterAt + 1, close - 1).trim();
        if (coord) result.nodeAtRaw = coord;
        p = close;
        continue;
      }
    }

    // Handle optional shape/alias modifier keywords (e.g. `nodepart`, `minimum`, etc.) or exit.
    if (ch === CC_BACKSLASH) {
      const cw = readControlWord(source, p, end);
      p = cw ? cw.end : p + 2;
      continue;
    }
    p++;
  }

  return result;
}
