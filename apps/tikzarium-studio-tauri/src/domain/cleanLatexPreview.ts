/**
 * Pure human-readable LaTeX sketch formatter & unified Clean-TikZ selection matcher.
 *
 * - `formatLatexForCanvasSketch`: linear, zero-backtracking formatter for SVG sketch labels.
 * - `findMatchingCleanSelection`: resolves active selection across `parseScenePrimitives`,
 *   `parseTikzCst`, and `parseScenePackageObjects` using UTF-16 spans and 1-based line numbers.
 */

import { parseScenePackageObjects } from './packageCanvasSemantics';
import type { RecognizedPackageObject } from './packageCanvasSemantics';
import { parseScenePrimitives, parseTikzCst } from './tikz-cst';
import type { CleanParsedPrimitive, TikzStatement } from './tikz-cst';

const MAX_FORMAT_DEPTH = 16;

const UNWRAP_COMMANDS: ReadonlySet<string> = new Set([
  'text',
  'textrm',
  'textbf',
  'textit',
  'mathrm',
  'mathbf',
  'mathit',
  'mathsf',
  'mathtt',
  'operatorname',
  'mbox',
]);

const LATEX_SYMBOLS: Readonly<Record<string, string>> = {
  // Lowercase Greek
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  omicron: 'ο',
  pi: 'π',
  varpi: 'ϖ',
  rho: 'ρ',
  varrho: 'ϱ',
  sigma: 'σ',
  varsigma: 'ς',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'φ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  // Uppercase Greek
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Upsilon: 'Υ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  // Operators & relations
  cdot: '·',
  times: '×',
  div: '÷',
  pm: '±',
  mp: '∓',
  le: '≤',
  leq: '≤',
  ge: '≥',
  geq: '≥',
  ne: '≠',
  neq: '≠',
  approx: '≈',
  equiv: '≡',
  sim: '∼',
  propto: '∝',
  // Arrows
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  Leftrightarrow: '⇔',
  // Misc math & calculus
  infty: '∞',
  partial: '∂',
  nabla: '∇',
  degree: '°',
  circ: '∘',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  cup: '∪',
  cap: '∩',
  forall: '∀',
  exists: '∃',
  sum: '∑',
  prod: '∏',
  int: '∫',
  sqrt: '√',
};

const SUBSCRIPT_MAP: Readonly<Record<string, string>> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  a: 'ₐ',
  e: 'ₑ',
  h: 'ₕ',
  i: 'ᵢ',
  j: 'ⱼ',
  k: 'ₖ',
  l: 'ₗ',
  m: 'ₘ',
  n: 'ₙ',
  o: 'ₒ',
  p: 'ₚ',
  r: 'ᵣ',
  s: 'ₛ',
  t: 'ₜ',
  u: 'ᵤ',
  v: 'ᵥ',
  x: 'ₓ',
};

const SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  a: 'ᵃ',
  b: 'ᵇ',
  c: 'ᶜ',
  d: 'ᵈ',
  e: 'ᵉ',
  f: 'ᶠ',
  g: 'ᵍ',
  h: 'ʰ',
  i: 'ⁱ',
  j: 'ʲ',
  k: 'ᵏ',
  l: 'ˡ',
  m: 'ᵐ',
  n: 'ⁿ',
  o: 'ᵒ',
  p: 'ᵖ',
  r: 'ʳ',
  s: 'ˢ',
  t: 'ᵗ',
  u: 'ᵘ',
  v: 'ᵛ',
  w: 'ʷ',
  x: 'ˣ',
  y: 'ʸ',
  z: 'ᶻ',
};

function isAsciiLetterCode(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Reads a balanced `{...}` group starting at `openIdx` in linear time.
 * If braces are unmatched, returns the remainder of the string without throwing.
 */
function readBraceGroup(input: string, openIdx: number): { inner: string; nextIdx: number } {
  let depth = 0;
  let i = openIdx;
  while (i < input.length) {
    const ch = input.charCodeAt(i);
    if (ch === 92) {
      // Skip escaped char (e.g. `\{`, `\}`)
      i += 2;
      continue;
    }
    if (ch === 123) {
      depth++;
    } else if (ch === 125) {
      depth--;
      if (depth === 0) {
        return { inner: input.slice(openIdx + 1, i), nextIdx: i + 1 };
      }
    }
    i++;
  }
  return { inner: input.slice(openIdx + 1), nextIdx: input.length };
}

function skipHorizontalSpaces(input: string, idx: number): number {
  let i = idx;
  while (i < input.length) {
    const ch = input.charCodeAt(i);
    if (ch === 32 || ch === 9) i++;
    else break;
  }
  return i;
}

function tryMapAllChars(text: string, table: Readonly<Record<string, string>>): string | null {
  if (!text) return '';
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const mapped = table[ch];
    if (mapped === undefined) return null;
    out += mapped;
  }
  return out;
}

function formatSimpleFraction(num: string, den: string): string {
  const n = num.trim();
  const d = den.trim();
  if (!n && !d) return '';
  const needsParen = (part: string): boolean => part.length > 1 && /[+\-\s]/.test(part);
  const nf = needsParen(n) ? `(${n})` : n;
  const df = needsParen(d) ? `(${d})` : d;
  return `${nf}/${df}`;
}

function formatSegment(input: string, depth: number): string {
  if (!input) return '';
  if (depth > MAX_FORMAT_DEPTH) return input;

  const out: string[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input.charCodeAt(i);

    // Strip unescaped `$` math delimiters
    if (ch === 36) {
      i++;
      continue;
    }

    // Non-breaking space `~`
    if (ch === 126) {
      out.push('\u00A0');
      i++;
      continue;
    }

    // Backslash command or escape
    if (ch === 92) {
      if (i + 1 >= len) {
        i++;
        continue;
      }
      const next = input[i + 1];
      if (next === ',' || next === ';' || next === ':' || next === ' ') {
        out.push(' ');
        i += 2;
        continue;
      }
      if (next === '!') {
        i += 2;
        continue;
      }
      if (next === '%' || next === '$' || next === '_' || next === '{' || next === '}' || next === '&' || next === '#') {
        out.push(next);
        i += 2;
        continue;
      }
      if (next === '\\') {
        out.push(' ');
        i += 2;
        continue;
      }

      if (isAsciiLetterCode(input.charCodeAt(i + 1))) {
        let end = i + 1;
        while (end < len && isAsciiLetterCode(input.charCodeAt(end))) end++;
        const cmd = input.slice(i + 1, end);
        i = end;

        if (UNWRAP_COMMANDS.has(cmd)) {
          const afterWs = skipHorizontalSpaces(input, i);
          if (afterWs < len && input.charCodeAt(afterWs) === 123) {
            const grp = readBraceGroup(input, afterWs);
            out.push(formatSegment(grp.inner, depth + 1));
            i = grp.nextIdx;
          }
          continue;
        }

        if (cmd === 'vec') {
          const afterWs = skipHorizontalSpaces(input, i);
          if (afterWs < len && input.charCodeAt(afterWs) === 123) {
            const grp = readBraceGroup(input, afterWs);
            const inner = formatSegment(grp.inner, depth + 1);
            if (inner.length > 0) {
              out.push(inner + '\u20D7');
            }
            i = grp.nextIdx;
          } else if (afterWs < len) {
            out.push(input[afterWs] + '\u20D7');
            i = afterWs + 1;
          }
          continue;
        }

        if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
          let p = skipHorizontalSpaces(input, i);
          let num = '';
          let den = '';
          if (p < len && input.charCodeAt(p) === 123) {
            const g1 = readBraceGroup(input, p);
            num = formatSegment(g1.inner, depth + 1);
            p = skipHorizontalSpaces(input, g1.nextIdx);
          } else if (p < len) {
            num = input[p];
            p = skipHorizontalSpaces(input, p + 1);
          }
          if (p < len && input.charCodeAt(p) === 123) {
            const g2 = readBraceGroup(input, p);
            den = formatSegment(g2.inner, depth + 1);
            p = g2.nextIdx;
          } else if (p < len) {
            den = input[p];
            p += 1;
          }
          out.push(formatSimpleFraction(num, den));
          i = p;
          continue;
        }

        if (cmd === 'sqrt') {
          const p = skipHorizontalSpaces(input, i);
          if (p < len && input.charCodeAt(p) === 123) {
            const g = readBraceGroup(input, p);
            const inner = formatSegment(g.inner, depth + 1);
            out.push(`√${inner.length > 1 ? `(${inner})` : inner}`);
            i = g.nextIdx;
          } else {
            out.push('√');
          }
          continue;
        }

        const sym = LATEX_SYMBOLS[cmd];
        if (sym !== undefined) {
          out.push(sym);
          continue;
        }

        // Unknown command: emit readable fallback without raw backslash crash
        out.push(`\\${cmd}`);
        continue;
      }

      // Single non-letter escaped char
      out.push(next);
      i += 2;
      continue;
    }

    // Subscript `_` or Superscript `^`
    if (ch === 95 || ch === 94) {
      const isSup = ch === 94;
      const marker = isSup ? '^' : '_';
      const p = i + 1;
      if (p >= len) {
        out.push(marker);
        i++;
        continue;
      }

      let rawArg = '';
      let nextIdx = p;
      let wasBraced = false;
      if (input.charCodeAt(p) === 123) {
        const grp = readBraceGroup(input, p);
        rawArg = grp.inner;
        nextIdx = grp.nextIdx;
        wasBraced = true;
      } else if (input.charCodeAt(p) === 92 && p + 1 < len && isAsciiLetterCode(input.charCodeAt(p + 1))) {
        let end = p + 1;
        while (end < len && isAsciiLetterCode(input.charCodeAt(end))) end++;
        rawArg = input.slice(p, end);
        nextIdx = end;
      } else {
        rawArg = input[p];
        nextIdx = p + 1;
      }

      if (isSup && rawArg.trim() === '\\circ') {
        out.push('°');
        i = nextIdx;
        continue;
      }

      const formattedArg = formatSegment(rawArg, depth + 1);
      const mapped = tryMapAllChars(formattedArg, isSup ? SUPERSCRIPT_MAP : SUBSCRIPT_MAP);
      if (mapped !== null) {
        out.push(mapped);
      } else {
        out.push(wasBraced && formattedArg.length > 1 ? `${marker}(${formattedArg})` : `${marker}${formattedArg}`);
      }
      i = nextIdx;
      continue;
    }

    // Standalone grouping braces `{...}` -> unwrap contents safely
    if (ch === 123) {
      const grp = readBraceGroup(input, i);
      out.push(formatSegment(grp.inner, depth + 1));
      i = grp.nextIdx;
      continue;
    }
    if (ch === 125) {
      // Unmatched closing brace: skip safely
      i++;
      continue;
    }

    out.push(input[i]);
    i++;
  }

  return out.join('');
}

/**
 * Formats a raw LaTeX node label into a concise, readable Unicode string for SVG canvas sketches.
 * Linear time, zero backtracking regexes, safe on unmatched braces and arbitrary Unicode.
 */
export function formatLatexForCanvasSketch(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return formatSegment(trimmed, 0).replace(/ {2,}/g, ' ').trim();
}

export interface CleanSelectionMatch {
  cleanPrimitive: CleanParsedPrimitive | null;
  cstStatement: TikzStatement | null;
  packageObject: RecognizedPackageObject | null;
  lineNumber: number | null;
}

function flattenCstStatements(
  statements: readonly TikzStatement[],
  out: TikzStatement[]
): void {
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    out.push(stmt);
    if (stmt.children.length > 0) {
      flattenCstStatements(stmt.children, out);
    }
  }
}

function spanWidth(stmt: TikzStatement): number {
  return Math.max(0, stmt.span.end - stmt.span.start);
}

function spansOverlapLines(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function pickTightestStatementForLine(
  allStatements: readonly TikzStatement[],
  line: number
): TikzStatement | null {
  let best: TikzStatement | null = null;
  for (let i = 0; i < allStatements.length; i++) {
    const s = allStatements[i];
    if (s.span.lineStart <= line && line <= s.span.lineEnd) {
      if (!best || spanWidth(s) < spanWidth(best)) {
        best = s;
      }
    }
  }
  return best;
}

function pickCleanPrimitiveForLine(
  cleanPrimitives: readonly CleanParsedPrimitive[],
  stmtById: ReadonlyMap<string, TikzStatement>,
  line: number
): CleanParsedPrimitive | null {
  let exact: CleanParsedPrimitive | null = null;
  let overlapping: CleanParsedPrimitive | null = null;
  let overlappingWidth = Number.POSITIVE_INFINITY;

  for (let i = 0; i < cleanPrimitives.length; i++) {
    const cp = cleanPrimitives[i];
    const stmt = stmtById.get(cp.statementId);
    const lStart = stmt ? stmt.span.lineStart : cp.lineNumber;
    const lEnd = stmt ? stmt.span.lineEnd : cp.lineNumber;
    if (cp.lineNumber === line && !exact) {
      exact = cp;
    }
    if (lStart <= line && line <= lEnd) {
      const w = stmt ? spanWidth(stmt) : 0;
      if (!overlapping || w < overlappingWidth) {
        overlapping = cp;
        overlappingWidth = w;
      }
    }
  }
  return exact ?? overlapping;
}

function isPackageNodeStatement(source: string, object: RecognizedPackageObject, statement: TikzStatement) {
  return statement.span.start === object.sourceCommandStart && statement.head === '\\node' &&
    source.slice(statement.span.start, statement.span.end) === object.rawSnippet;
}

function pickPackageObjectForLineSpan(
  packageObjects: readonly RecognizedPackageObject[],
  lStart: number,
  lEnd: number,
  source: string,
  statement: TikzStatement | null
): RecognizedPackageObject | null {
  let best: RecognizedPackageObject | null = null;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (let i = 0; i < packageObjects.length; i++) {
    const po = packageObjects[i];
    if (spansOverlapLines(po.startLine, po.endLine, lStart, lEnd)) {
      if (po.sourceCommandStart !== undefined && statement) {
        if (po.sourceCommandStart === statement.span.start) {
          return isPackageNodeStatement(source, po, statement) ? po : null;
        }
        continue;
      }
      const len = Math.max(0, po.endLine - po.startLine);
      if (!best || len < bestSpan) {
        best = po;
        bestSpan = len;
      }
    }
  }
  return best;
}

/**
 * Resolves the active selection across Clean-TikZ primitives, full CST statements
 * (including nested scope/layer/foreach children), and recognized package objects.
 */
export function findMatchingCleanSelection(
  source: string,
  opts: {
    line?: number;
    statementId?: string | null;
    packageObjectId?: string | null;
    packageObjects?: readonly RecognizedPackageObject[];
  }
): CleanSelectionMatch {
  const validLine =
    typeof opts.line === 'number' && Number.isFinite(opts.line) && opts.line >= 1
      ? Math.trunc(opts.line)
      : null;

  if (!source || (!opts.statementId && !opts.packageObjectId && validLine === null)) {
    return {
      cleanPrimitive: null,
      cstStatement: null,
      packageObject: null,
      lineNumber: validLine,
    };
  }

  const doc = parseTikzCst(source);
  const allStatements: TikzStatement[] = [];
  for (let i = 0; i < doc.pictures.length; i++) {
    flattenCstStatements(doc.pictures[i].statements, allStatements);
  }
  const stmtById = new Map<string, TikzStatement>();
  for (let i = 0; i < allStatements.length; i++) {
    stmtById.set(allStatements[i].id, allStatements[i]);
  }

  const cleanPrimitives = parseScenePrimitives(source);
  const packageObjects = opts.packageObjects ?? parseScenePackageObjects(source);

  let cleanPrimitive: CleanParsedPrimitive | null = null;
  let cstStatement: TikzStatement | null = null;
  let packageObject: RecognizedPackageObject | null = null;
  let explicitStmtResolved = false;

  // 1. Explicit statementId match
  if (opts.statementId) {
    cstStatement = stmtById.get(opts.statementId) ?? null;
    explicitStmtResolved = cstStatement !== null;
    cleanPrimitive = cleanPrimitives.find((cp) => cp.statementId === opts.statementId) ?? null;
  }

  // 2. Explicit packageObjectId match
  if (opts.packageObjectId) {
    packageObject = packageObjects.find((po) => po.objectId === opts.packageObjectId) ?? null;
  }
  const exactPackageNode = packageObject?.sourceCommandStart !== undefined ? packageObject : null;
  if (exactPackageNode) {
    if (!cstStatement) {
      cstStatement = allStatements.find((statement) => isPackageNodeStatement(source, exactPackageNode, statement)) ?? null;
    }
    if (!cstStatement || !isPackageNodeStatement(source, exactPackageNode, cstStatement)) packageObject = null;
  }

  // 3. Determine anchor line number
  const anchorLine =
    cleanPrimitive?.lineNumber ??
    cstStatement?.span.lineStart ??
    packageObject?.startLine ??
    validLine;

  // 4. Fill missing counterparts using anchor line / overlapping spans
  if (anchorLine !== null) {
    if (!cstStatement && !exactPackageNode) {
      cstStatement = pickTightestStatementForLine(allStatements, anchorLine);
    }
    if (!cleanPrimitive) {
      if (cstStatement) {
        cleanPrimitive = cleanPrimitives.find((cp) => cp.statementId === cstStatement!.id) ?? null;
      }
      // Do NOT fall back to a sibling/child on the same line when an explicit statementId resolved
      // to a non-simple statement (would bind edits/handles to the wrong object).
      if (!cleanPrimitive && !explicitStmtResolved && !exactPackageNode) {
        cleanPrimitive = pickCleanPrimitiveForLine(cleanPrimitives, stmtById, anchorLine);
      }
    }
    if (!cstStatement && cleanPrimitive) {
      cstStatement = stmtById.get(cleanPrimitive.statementId) ?? null;
    }
    if (!packageObject && !exactPackageNode) {
      const lStart = cstStatement ? cstStatement.span.lineStart : anchorLine;
      const lEnd = cstStatement ? cstStatement.span.lineEnd : anchorLine;
      packageObject = pickPackageObjectForLineSpan(packageObjects, lStart, lEnd, source, cstStatement);
    }
  }

  const lineNumber =
    cleanPrimitive?.lineNumber ??
    cstStatement?.span.lineStart ??
    packageObject?.startLine ??
    validLine;

  return {
    cleanPrimitive,
    cstStatement,
    packageObject,
    lineNumber,
  };
}
