/**
 * Wave E: Native TikZ language, symbolic variables (`\pgfmathsetmacro` / `\def`),
 * named coordinates & anchors (`positioning`, `|-`, `-|`), relational geometry
 * (`intersections`, `calc`, `angles`, `arc`), and preamble package/library guard.
 *
 * Pure, deterministic, zero-`eval`, CRLF- and comment-preserving.
 */

import {
  applyOwnedPrimitivePatch,
  insertOwnedPrimitiveIntoSource,
  parseDimensionToCm,
  parseOwnedPrimitives,
  proposeLibraryConnect,
} from './tikzEngine';
import type { OwnedPrimitive } from './tikzEngine';
import {
  CLASS_C_TOKENS,
  computeLineStarts,
  findMatchingBrace,
  matchBeginOrEndEnv,
  offsetToLine,
  readControlWord,
  skipLineComment,
  skipWsAndComments,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './tikz-cst/lexer';

export interface TikzVariableEntry {
  name: string; // without leading backslash, e.g. "R"
  expr: string; // raw expression string inside braces
  kind: 'pgfmathsetmacro' | 'def' | 'newcommand';
  lineNumber: number; // 1-based physical line
  commentRu: string;
  valueCm: number | null; // evaluated numeric value (null if unresolvable/cyclic)
}

export interface NamedTikzAnchor {
  name: string; // e.g. "O", "I1", "L1", "L1.north"
  kind: 'coordinate' | 'node' | 'anchor';
  baseName: string;
  anchor?: string;
  xCm: number;
  yCm: number;
  lineNumber: number;
  sourceKind: 'owned' | 'raw-tex' | 'derived';
}

export type RelativeDirection =
  | 'right'
  | 'left'
  | 'above'
  | 'below'
  | 'above right'
  | 'below right';

export interface SemanticEditResult {
  ok: boolean;
  nextSource: string;
  summaryRu: string;
  insertedCoords?: string[];
  connectedLibraries?: string[];
  errorRu?: string;
}

export interface MissingTikzDependency {
  kind: 'tikz-library' | 'package';
  name: string;
  reasonRu: string;
  lineNumber: number;
}

const FORBIDDEN_TEX_PRIMITIVES_RE =
  /\\(?:input|include|openin|openout|read|write|catcode|csname|endcsname|expandafter|loop|repeat|def|edef|gdef|xdef|let|futurelet|immediate|special|directlua|latelua|ShellEscape|usepackage|RequirePackage|newcommand|renewcommand|newenvironment|filecontents|verbatiminput|lstinputlisting|includegraphics|tikzexternalize)(?![A-Za-z])/i;

function isSafeTikzArgExpr(raw: string): boolean {
  const t = raw.trim();
  if (!t || t.length > 96) return false;
  if (/[\r\n%;\[\]$`"']/.test(t)) return false;
  if (!hasBalancedDelimiters(t)) return false;
  if (FORBIDDEN_TEX_PRIMITIVES_RE.test(t)) return false;
  if (/^[+-]?\d+(?:\.\d+)?(?:cm|mm|pt|in)?$/.test(t)) return true;
  if (isSafeSymbolicTikzDimension(t)) return true;
  return false;
}

const SAFE_IDENT_RE = /^[A-Za-z][A-Za-z0-9_-]{0,23}$/;
const SAFE_MACRO_NAME_RE = /^[A-Za-z][A-Za-z0-9]{0,23}$/;

const UNIT_TO_CM: Record<string, number> = {
  cm: 1,
  mm: 0.1,
  in: 2.54,
  pt: 2.54 / 72.27,
};

function eolOf(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

function fmtNum(v: number): string {
  const rounded = Math.round(v * 100) / 100;
  return rounded.toFixed(2);
}

function fmtCm(v: number): string {
  return `${fmtNum(v)}cm`;
}

function stripLineComment(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '%') {
      let bs = 0;
      for (let k = i - 1; k >= 0 && line[k] === '\\'; k--) bs++;
      if (bs % 2 === 0) return line.slice(0, i);
    }
  }
  return line;
}

function extractBalancedBrace(text: string, openIdx: number): { inner: string; end: number } | null {
  if (text[openIdx] !== '{') return null;
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return { inner: text.slice(openIdx + 1, i), end: i + 1 };
      }
    }
  }
  return null;
}

function hasBalancedDelimiters(raw: string): boolean {
  let brace = 0;
  let paren = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '{') brace++;
    else if (ch === '}') {
      brace--;
      if (brace < 0) return false;
    } else if (ch === '(') paren++;
    else if (ch === ')') {
      paren--;
      if (paren < 0) return false;
    }
  }
  return brace === 0 && paren === 0;
}

/**
 * Safe validation for symbolic TikZ dimension expressions (e.g. `\R`, `2*\R`,
 * `\x0 + 0.5*\w`, `1.5*\f cm`, `sqrt(\R*\R+1)`).
 * Rejects `%`, `;`, `[`, `]`, `$`, `\r`, `\n`, unbalanced braces/parens, and
 * dangerous TeX primitives.
 */
export function isSafeSymbolicTikzDimension(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 96) return false;
  if (!trimmed.includes('\\')) return false; // pure literals handled by literal validator
  if (/[\r\n%;\[\]$`"']/.test(trimmed)) return false;
  if (!hasBalancedDelimiters(trimmed)) return false;
  if (FORBIDDEN_TEX_PRIMITIVES_RE.test(trimmed)) return false;
  // Whitelist allowed characters: ASCII letters, digits, whitespace, arithmetic, braces, parens, dot, backslash
  if (!/^[A-Za-z0-9\s\\+\-*/().{}]+$/.test(trimmed)) return false;
  // Every backslash token must be a known math function or a valid macro identifier
  const cmds = trimmed.match(/\\[A-Za-z]+/g) ?? [];
  if (cmds.length === 0) return false;
  for (const cmd of cmds) {
    if (!/^\\[A-Za-z][A-Za-z0-9]*$/.test(cmd)) return false;
  }
  // Reject lone trailing backslash
  if (/\\(?![A-Za-z])/.test(trimmed)) return false;
  return true;
}

/**
 * Wrap compound arithmetic/paren expressions in `{...}` so TikZ `(x,y)` and
 * `[radius=...]` never misparse nested commas or parens.
 */
export function formatTikzCoordComponent(raw: string): string {
  const t = raw.trim();
  if (!t) return t;
  if (t.startsWith('{') && t.endsWith('}') && hasBalancedDelimiters(t.slice(1, -1))) {
    return t;
  }
  if (/^[+-]?\d+(?:\.\d+)?(?:cm|mm|pt|in)?$/.test(t)) return t;
  if (/^[+-]?\\[A-Za-z][A-Za-z0-9]*(?:cm|mm|pt|in)?$/.test(t)) return t;
  if (/[+\-*/()\s]/.test(t)) {
    return `{${t}}`;
  }
  return t;
}

// ============================================================================
// Safe Recursive-Descent `pgfmath` Arithmetic Evaluator (NO eval/Function)
// ============================================================================

type ExprToken =
  | { kind: 'num'; value: number; unitCm?: number }
  | { kind: 'var'; name: string }
  | { kind: 'ident'; name: string }
  | { kind: 'op'; ch: string };

const ALLOWED_FUNCTIONS = new Set(['sqrt', 'sin', 'cos', 'tan', 'abs']);

function tokenizeExpr(raw: string): ExprToken[] | null {
  const s = raw.trim();
  const tokens: ExprToken[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '{' || ch === '}') {
      tokens.push({ kind: 'op', ch: ch === '{' ? '(' : ')' });
      i++;
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push({ kind: 'op', ch });
      i++;
      continue;
    }
    if (ch === '\\') {
      let end = i + 1;
      while (end < s.length && /[A-Za-z0-9]/.test(s[end])) end++;
      if (end === i + 1) return null;
      tokens.push({ kind: 'var', name: s.slice(i + 1, end) });
      i = end;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      let dots = 0;
      while (end < s.length && (/[0-9]/.test(s[end]) || s[end] === '.')) {
        if (s[end] === '.') dots++;
        if (dots > 1) return null;
        end++;
      }
      const num = Number(s.slice(i, end));
      if (!Number.isFinite(num)) return null;
      let unitEnd = end;
      while (unitEnd < s.length && /[A-Za-z]/.test(s[unitEnd])) unitEnd++;
      const unitStr = s.slice(end, unitEnd).toLowerCase();
      if (unitStr) {
        const u = UNIT_TO_CM[unitStr];
        if (!u) return null;
        tokens.push({ kind: 'num', value: num * u, unitCm: u });
      } else {
        tokens.push({ kind: 'num', value: num });
      }
      i = unitEnd;
      continue;
    }
    if (/[A-Za-z]/.test(ch)) {
      let end = i;
      while (end < s.length && /[A-Za-z]/.test(s[end])) end++;
      const name = s.slice(i, end);
      if (UNIT_TO_CM[name.toLowerCase()] && tokens.length > 0) {
        // Handle trailing unit multiplier like `1.5*\f cm` or `\R cm`
        tokens.push({ kind: 'op', ch: '*' });
        tokens.push({ kind: 'num', value: UNIT_TO_CM[name.toLowerCase()] });
      } else if (ALLOWED_FUNCTIONS.has(name.toLowerCase())) {
        tokens.push({ kind: 'ident', name: name.toLowerCase() });
      } else {
        return null;
      }
      i = end;
      continue;
    }
    return null;
  }
  return tokens;
}

function evalExprInternal(
  raw: string,
  vars: Record<string, number>,
  rawVarExprs: Record<string, string>,
  defaultUnitCm: number,
  depth: number,
  visiting: Set<string>
): number | null {
  if (depth > 16) return null;
  const direct = parseDimensionToCm(raw);
  if (direct !== null) return direct;

  const tokens = tokenizeExpr(raw);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseAddSub = (): number | null => {
    let left = parseMulDiv();
    if (left === null) return null;
    while (peek()?.kind === 'op' && (peek() as { kind: 'op'; ch: string }).ch.match(/[+-]/)) {
      const op = (consume() as { kind: 'op'; ch: string }).ch;
      const right = parseMulDiv();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return Number.isFinite(left) ? left : null;
  };

  const parseMulDiv = (): number | null => {
    let left = parseUnary();
    if (left === null) return null;
    while (peek()?.kind === 'op' && (peek() as { kind: 'op'; ch: string }).ch.match(/[*/]/)) {
      const op = (consume() as { kind: 'op'; ch: string }).ch;
      const right = parseUnary();
      if (right === null) return null;
      if (op === '/' && Math.abs(right) < 1e-12) return null;
      left = op === '*' ? left * right : left / right;
    }
    return Number.isFinite(left) ? left : null;
  };

  const parseUnary = (): number | null => {
    const t = peek();
    if (t?.kind === 'op' && (t.ch === '+' || t.ch === '-')) {
      consume();
      const val = parseUnary();
      if (val === null) return null;
      return t.ch === '-' ? -val : val;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const t = peek();
    if (!t) return null;
    if (t.kind === 'num') {
      consume();
      return t.value;
    }
    if (t.kind === 'var') {
      consume();
      if (Object.prototype.hasOwnProperty.call(vars, t.name)) {
        return vars[t.name];
      }
      if (
        Object.prototype.hasOwnProperty.call(rawVarExprs, t.name) &&
        !visiting.has(t.name)
      ) {
        visiting.add(t.name);
        const resolved = evalExprInternal(
          rawVarExprs[t.name],
          vars,
          rawVarExprs,
          defaultUnitCm,
          depth + 1,
          visiting
        );
        visiting.delete(t.name);
        return resolved;
      }
      return null;
    }
    if (t.kind === 'ident') {
      consume();
      const next = peek();
      if (next?.kind !== 'op' || next.ch !== '(') return null;
      consume();
      const arg = parseAddSub();
      if (arg === null) return null;
      const close = consume();
      if (!close || close.kind !== 'op' || close.ch !== ')') return null;
      switch (t.name) {
        case 'sqrt':
          return arg >= 0 ? Math.sqrt(arg) : null;
        case 'sin':
          return Math.sin((arg * Math.PI) / 180);
        case 'cos':
          return Math.cos((arg * Math.PI) / 180);
        case 'tan':
          return Math.tan((arg * Math.PI) / 180);
        case 'abs':
          return Math.abs(arg);
        default:
          return null;
      }
    }
    if (t.kind === 'op' && t.ch === '(') {
      consume();
      const inner = parseAddSub();
      if (inner === null) return null;
      const close = consume();
      if (!close || close.kind !== 'op' || close.ch !== ')') return null;
      return inner;
    }
    return null;
  };

  const value = parseAddSub();
  if (value === null || pos !== tokens.length) return null;
  // Detect whether raw string had explicit units; if not, apply defaultUnitCm
  const hasExplicitUnit = /\d\s*(?:cm|mm|pt|in)\b|\\[A-Za-z0-9]+\s*(?:cm|mm|pt|in)\b/i.test(raw);
  const scaled = hasExplicitUnit ? value : value * defaultUnitCm;
  return Number.isFinite(scaled) ? Math.round(scaled * 10000) / 10000 : null;
}

export function evaluateTikzExprToCm(
  raw: string,
  vars: Record<string, number>,
  defaultUnitCm = 1
): number | null {
  return evalExprInternal(raw, vars, {}, defaultUnitCm, 0, new Set());
}

/**
 * Extract braced and unbraced `\pgfmathsetmacro` and `\newcommand`, and `\def\name{expr}`
 * from both preamble and `tikzpicture`, resolving numeric values safely.
 */
export function extractTikzVariables(source: string): {
  entries: TikzVariableEntry[];
  values: Record<string, number>;
} {
  const lines = source.split(/\r?\n/);
  const entries: TikzVariableEntry[] = [];
  const rawExprs: Record<string, string> = {};
  let unbracedBindings: ReturnType<typeof scanVariableBodies> | undefined;
  let lineStarts: number[] | undefined;

  lines.forEach((rawLine, idx) => {
    const lineNo = idx + 1;
    const commentMatch = /%\s*(.*)$/.exec(rawLine);
    const commentRu = (commentMatch?.[1] ?? '').trim();
    const code = stripLineComment(rawLine);

    // \pgfmathsetmacro{\name}{expr} and \pgfmathsetmacro\name{expr}
    let m: RegExpExecArray | null;
    const pgfRe = /\\pgfmathsetmacro\s*(?:\{\s*\\([A-Za-z][A-Za-z0-9]*)\s*\}|\\([A-Za-z]+))\s*\{/g;
    while ((m = pgfRe.exec(code)) !== null) {
      const openIdx = m.index + m[0].length - 1;
      const grp = extractBalancedBrace(code, openIdx);
      if (!grp) continue;
      const name = m[1] ?? m[2];
      if (m[2]) {
        unbracedBindings ??= scanVariableBodies(source, true);
        lineStarts ??= computeLineStarts(source);
        if (unbracedBindings.get(name)?.declarationStart !== lineStarts[idx] + m.index) continue;
      }
      const expr = grp.inner.trim();
      rawExprs[name] = expr;
      entries.push({
        name,
        expr,
        kind: 'pgfmathsetmacro',
        lineNumber: lineNo,
        commentRu: commentRu || 'Параметр TikZ',
        valueCm: null,
      });
    }

    // Zero-argument declarations only. Unbraced names require an active, unambiguous literal body.
    const ncRe = /\\newcommand\*?\s*(?:\{\s*\\([A-Za-z][A-Za-z0-9]*)\s*\}|\\([A-Za-z]+))\s*\{/g;
    while ((m = ncRe.exec(code)) !== null) {
      const openIdx = m.index + m[0].length - 1;
      const grp = extractBalancedBrace(code, openIdx);
      if (!grp) continue;
      const name = m[1] ?? m[2];
      if (m[2]) {
        unbracedBindings ??= scanVariableBodies(source, true);
        lineStarts ??= computeLineStarts(source);
        if (unbracedBindings.get(name)?.declarationStart !== lineStarts[idx] + m.index) continue;
      }
      const expr = grp.inner.trim();
      if (!/^[0-9A-Za-z\s\\+\-*/().{}]+$/.test(expr)) continue;
      if (FORBIDDEN_TEX_PRIMITIVES_RE.test(expr)) continue;
      rawExprs[name] = expr;
      entries.push({
        name,
        expr,
        kind: 'newcommand',
        lineNumber: lineNo,
        commentRu: commentRu || 'Макрос \\newcommand',
        valueCm: null,
      });
    }

    // \def\name{expr} (numeric/symbolic only, skip parameter macros like #1)
    const defRe = /\\def\s*\\([A-Za-z][A-Za-z0-9]*)\s*\{/g;
    while ((m = defRe.exec(code)) !== null) {
      const openIdx = m.index + m[0].length - 1;
      const grp = extractBalancedBrace(code, openIdx);
      if (!grp) continue;
      const name = m[1];
      const expr = grp.inner.trim();
      if (expr.includes('#') || !/^[0-9A-Za-z\s\\+\-*/().{}]+$/.test(expr)) continue;
      if (FORBIDDEN_TEX_PRIMITIVES_RE.test(expr)) continue;
      rawExprs[name] = expr;
      entries.push({
        name,
        expr,
        kind: 'def',
        lineNumber: lineNo,
        commentRu: commentRu || 'Константа \\def',
        valueCm: null,
      });
    }
  });

  // Iteratively resolve dependent variables up to 8 passes
  const values: Record<string, number> = {};
  for (let pass = 0; pass < 8; pass++) {
    let progressed = false;
    for (const entry of entries) {
      if (entry.valueCm !== null) continue;
      const val = evalExprInternal(entry.expr, values, rawExprs, 1, 0, new Set([entry.name]));
      if (val !== null) {
        entry.valueCm = val;
        values[entry.name] = val;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  return { entries, values };
}

const VARIABLE_DECLARATIONS = new Set([
  '\\def', '\\gdef', '\\edef', '\\xdef', '\\let', '\\futurelet', '\\chardef', '\\mathchardef',
  '\\newcommand', '\\renewcommand', '\\providecommand', '\\DeclareRobustCommand',
  '\\NewDocumentCommand', '\\RenewDocumentCommand', '\\ProvideDocumentCommand', '\\DeclareDocumentCommand',
  '\\NewExpandableDocumentCommand', '\\RenewExpandableDocumentCommand',
  '\\ProvideExpandableDocumentCommand', '\\DeclareExpandableDocumentCommand',
  '\\DeclareMathOperator', '\\newif', '\\newcount', '\\newdimen', '\\newlength', '\\setlength',
  '\\pgfmathsetmacro', '\\pgfmathtruncatemacro', '\\pgfmathsetlengthmacro',
]);
const DIRECT_VARIABLE_DECLARATIONS = new Set(['\\def', '\\newcommand', '\\pgfmathsetmacro']);
const OPAQUE_VARIABLE_CONTEXT = new Set([
  '\\input', '\\include', '\\endinput', '\\scantokens', '\\globaldefs',
  '\\Verb', '\\lstinline', '\\mintinline', '\\verbatiminput',
]);
const RAW_VARIABLE_LITERAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:cm|mm|pt|in)?$/;
const STEP_LITERAL_RE = /^[+-]?(?:\d+(?:\.\d{0,8})?|\.\d{1,8})$/;

type VariableBody = { declarationStart: number; start: number; end: number; evaluated: boolean };

function isSafeVariableExpr(expr: string): boolean {
  return expr.length > 0 && expr.length <= 96 && !/[\r\n%;\[\]$`"']/.test(expr) &&
    hasBalancedDelimiters(expr) && /^[0-9A-Za-z\s\\+\-*/().{}]+$/.test(expr) &&
    !/\\(?![A-Za-z])/.test(expr) && !FORBIDDEN_TEX_PRIMITIVES_RE.test(expr);
}

function scanVariableBodies(source: string, acceptUnbracedPgf = false): Map<string, VariableBody | null> {
  const bindings = new Map<string, VariableBody | null>();
  const limit = source.length;
  const environments: string[] = [];
  let groups = 0;
  let options = 0;
  let conditionals = 0;
  let explicitGroups = 0;
  let math = '';
  let opaque = false;
  let prefix = false;

  for (let pos = 0; pos < limit;) {
    const ch = source[pos];
    if (ch === '%') {
      pos = skipLineComment(source, pos, limit);
      continue;
    }
    if (ch !== '\\') {
      if (ch === '{') groups++;
      else if (ch === '}') groups--;
      else if (groups === 0 && ch === '[') options++;
      else if (groups === 0 && ch === ']') options--;
      else if (groups === 0 && ch === '$') {
        const delimiter = source[pos + 1] === '$' ? '$$' : '$';
        if (delimiter === '$$') pos++;
        if (math && math !== delimiter) opaque = true;
        math = math ? '' : delimiter;
      }
      if (groups < 0 || options < 0) opaque = true;
      if (ch.trim()) prefix = false;
      pos++;
      continue;
    }

    const verbEnd = trySkipVerb(source, pos, limit);
    const verbatim = verbEnd === -1 ? trySkipVerbatimEnv(source, pos, limit) : null;
    if (verbEnd !== -1 || verbatim) {
      pos = verbatim?.end ?? verbEnd;
      prefix = false;
      continue;
    }
    const control = readControlWord(source, pos, limit);
    if (!control) {
      const symbol = source[pos + 1];
      if (groups === 0 && (symbol === '(' || symbol === '[')) math = symbol === '(' ? ')' : ']';
      else if (groups === 0 && symbol === math) math = '';
      pos += 2;
      prefix = false;
      continue;
    }
    const start = pos;
    pos = control.end;
    const command = control.name;
    if (CLASS_C_TOKENS.has(command) || OPAQUE_VARIABLE_CONTEXT.has(command)) {
      opaque = true;
    }
    if (groups === 0 && options === 0) {
      if (command === '\\begin' || command === '\\end') {
        const env = matchBeginOrEndEnv(source, start, limit, command);
        if (!env) opaque = true;
        else {
          if (command === '\\begin') environments.push(env.envName);
          else if (environments.pop() !== env.envName) opaque = true;
          pos = env.end;
          if (command === '\\end' && env.envName === 'document' && !opaque &&
              conditionals === 0 && explicitGroups === 0 && !math && !prefix) break;
        }
      } else if (command.startsWith('\\if')) conditionals++;
      else if (command === '\\fi' && --conditionals < 0) opaque = true;
      else if (command === '\\begingroup' || command === '\\bgroup') explicitGroups++;
      else if ((command === '\\endgroup' || command === '\\egroup') && --explicitGroups < 0) opaque = true;
    }

    if (VARIABLE_DECLARATIONS.has(command)) {
      const afterStar = source[pos] === '*' ? pos + 1 : pos;
      const argument = skipWsAndComments(source, afterStar, limit);
      const grouped = source[argument] === '{';
      const nameStart = grouped ? skipWsAndComments(source, argument + 1, limit) : argument;
      const binding = readControlWord(source, nameStart, limit);
      if (binding) {
        const name = binding.name.slice(1);
        const digitSuffix = /^\d[A-Za-z0-9]*/.exec(source.slice(binding.end, binding.end + 24))?.[0];
        if (digitSuffix) bindings.set(name + digitSuffix, null);
        const argumentEnd = skipWsAndComments(source, binding.end, limit);
        const body = skipWsAndComments(source, argumentEnd + Number(grouped), limit);
        const end = findMatchingBrace(source, body, limit);
        const atDirectLevel = groups === 0 && options === 0 && conditionals === 0 && explicitGroups === 0 && !math && !prefix &&
          environments.every((env) => env === 'document' || env === 'tikzpicture');
        const bodyText = end === -1 ? '' : source.slice(body + 1, end - 1);
        const expr = bodyText.trim();
        const directArgument = grouped
          ? command !== '\\def' && source[argumentEnd] === '}'
          : command === '\\def' || (command === '\\newcommand' && RAW_VARIABLE_LITERAL_RE.test(expr)) ||
            (acceptUnbracedPgf && command === '\\pgfmathsetmacro');
        const direct = atDirectLevel && !bindings.has(name) && DIRECT_VARIABLE_DECLARATIONS.has(command) &&
          directArgument &&
          source[body] === '{' && isSafeVariableExpr(expr);
        const bodyStart = body + 1 + bodyText.length - bodyText.trimStart().length;
        bindings.set(name, direct ? { declarationStart: start, start: bodyStart, end: bodyStart + expr.length,
          evaluated: command === '\\pgfmathsetmacro' } : null);
        // The name is data in this command, not the next executable control word.
        if (!grouped || source[argumentEnd] === '}') pos = grouped ? argumentEnd + 1 : binding.end;
      }
    }
    prefix = command === '\\global' || command === '\\long' || command === '\\outer' || command === '\\protected' ||
      command === '\\aftergroup' || command === '\\afterassignment' || command === '\\string' ||
      command === '\\meaning' || command === '\\noexpand';
  }

  if (opaque || groups !== 0 || options !== 0 || conditionals !== 0 || explicitGroups !== 0 || math || environments.length !== 0) {
    for (const name of bindings.keys()) bindings.set(name, null);
  }
  return bindings;
}

export function getSteppableTikzVariables(source: string, entries: readonly TikzVariableEntry[]): Set<TikzVariableEntry> {
  const candidates = entries.filter(({ expr }) => STEP_LITERAL_RE.test(expr) && Math.abs(Number(expr)) < 100000);
  if (candidates.length === 0) return new Set();
  const bindings = scanVariableBodies(source);
  const lines = computeLineStarts(source);
  const counts = new Map<string, number>();
  for (const { name } of entries) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Set(candidates.filter(({ name, expr, lineNumber }) => {
    const body = bindings.get(name);
    return !!body && counts.get(name) === 1 && lineNumber === offsetToLine(lines, body.declarationStart) &&
      expr === source.slice(body.start, body.end);
  }));
}

export function upsertTikzVariable(
  source: string,
  name: string,
  expr: string,
  commentRu = 'Параметр TikZ'
): SemanticEditResult {
  const cleanName = name.replace(/^\\+/, '').trim();
  if (!SAFE_MACRO_NAME_RE.test(cleanName)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Имя переменной должно начинаться с латинской буквы и содержать только буквы/цифры.',
    };
  }
  const cleanExpr = expr.trim();
  if (!isSafeVariableExpr(cleanExpr)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Некорректное или небезопасное выражение переменной TikZ.',
    };
  }
  const safeComment = commentRu.replace(/[\r\n]+/g, ' ').trim().slice(0, 120) || 'Параметр TikZ';

  const existing = scanVariableBodies(source).get(cleanName);
  if (existing === null) {
    return { ok: false, nextSource: source, summaryRu: '',
      errorRu: `Не удалось однозначно определить редактируемое объявление \\${cleanName}.` };
  }
  if (existing) {
    // Raw TeX macros expand into their consumers without grouping. A compound
    // replacement can change precedence at a call site such as 2*\S.
    if (!existing.evaluated && cleanExpr !== source.slice(existing.start, existing.end) &&
        !RAW_VARIABLE_LITERAL_RE.test(cleanExpr)) {
      return { ok: false, nextSource: source, summaryRu: '',
        errorRu: `Для \\${cleanName} без вычисления поддерживается только числовой литерал.` };
    }
    return {
      ok: true,
      nextSource: source.slice(0, existing.start) + cleanExpr + source.slice(existing.end),
      summaryRu: `Обновлена переменная \\${cleanName} = ${cleanExpr}`,
    };
  }

  const eol = eolOf(source);
  const lines = source.split(/\r?\n/);
  const newLine = `  \\pgfmathsetmacro{\\${cleanName}}{${cleanExpr}} % ${safeComment}`;
  const tikzIdx = lines.findIndex((l) => /\\begin\{tikzpicture\}/.test(stripLineComment(l)));
  if (tikzIdx !== -1) {
    lines.splice(tikzIdx + 1, 0, newLine);
  } else {
    const docIdx = lines.findIndex((l) => /\\begin\{document\}/.test(stripLineComment(l)));
    if (docIdx !== -1) {
      lines.splice(docIdx, 0, newLine.trim());
    } else {
      lines.unshift(newLine.trim());
    }
  }
  return {
    ok: true,
    nextSource: lines.join(eol),
    summaryRu: `Создана переменная \\pgfmathsetmacro{\\${cleanName}}{${cleanExpr}}`,
  };
}

export function bindPrimitiveParamToVariable(
  source: string,
  primitiveId: number,
  paramId: string,
  varName: string,
  initialExpr?: string
): SemanticEditResult {
  const cleanName = varName.replace(/^\\+/, '').trim();
  if (!SAFE_MACRO_NAME_RE.test(cleanName)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Имя переменной должно быть латинским идентификатором (например, R или focalCm).',
    };
  }
  const owned = parseOwnedPrimitives(source);
  const target = owned.find((p) => p.id === primitiveId);
  if (!target) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: `Примитив #${primitiveId} не найден.`,
    };
  }
  const currentVal = target.values[paramId];
  const exprToStore = (initialExpr ?? currentVal ?? '1.00').trim();
  const normalizedNum = parseDimensionToCm(exprToStore);
  const storedExpr = normalizedNum !== null ? fmtNum(normalizedNum) : exprToStore;

  let next = source;
  const existing = extractTikzVariables(next).entries.find((v) => v.name === cleanName);
  if (!existing || initialExpr !== undefined) {
    const up = upsertTikzVariable(next, cleanName, storedExpr, `для #${primitiveId}.${paramId}`);
    if (!up.ok) return up;
    next = up.nextSource;
  }

  const nextValues = { ...target.values, [paramId]: `\\${cleanName}` };
  next = applyOwnedPrimitivePatch(next, primitiveId, nextValues);
  return {
    ok: true,
    nextSource: next,
    summaryRu: `Параметр #${primitiveId}.${paramId} привязан к \\${cleanName} (= ${storedExpr})`,
  };
}

// ============================================================================
// Named Coordinates, Node Anchors & `positioning` Library Semantics
// ============================================================================

const STANDARD_NODE_ANCHORS = [
  'center',
  'north',
  'south',
  'east',
  'west',
  'north east',
  'north west',
  'south east',
  'south west',
] as const;

export function extractNamedTikzAnchors(
  source: string,
  ownedPrimitives: OwnedPrimitive[],
  vars: Record<string, number>
): NamedTikzAnchor[] {
  const anchors: NamedTikzAnchor[] = [];
  const baseByName = new Map<string, { xCm: number; yCm: number; lineNumber: number; kind: 'coordinate' | 'node'; sourceKind: 'owned' | 'raw-tex' }>();

  const evalCoordPair = (rawX: string, rawY: string): { xCm: number; yCm: number } | null => {
    const x = evaluateTikzExprToCm(rawX, vars, 1);
    const y = evaluateTikzExprToCm(rawY, vars, 1);
    if (x === null || y === null) return null;
    return { xCm: x, yCm: y };
  };

  // 1. Owned nodes with node_id
  for (const prim of ownedPrimitives) {
    if (prim.tool === 'node' && prim.values.node_id) {
      const pair = evalCoordPair(prim.values.x ?? '', prim.values.y ?? '');
      if (pair) {
        baseByName.set(prim.values.node_id, {
          ...pair,
          lineNumber: prim.lineNumber,
          kind: 'node',
          sourceKind: 'owned',
        });
      }
    }
  }

  // 2. Raw \coordinate (Name) at (x,y); and \node[...] (Name) at (x,y) {...};
  const lines = source.split(/\r?\n/);
  const coordRe = /\\coordinate\s*(?:\[[^\]]*\])?\s*\(([A-Za-z][A-Za-z0-9_-]*)\)\s*at\s*\(([^,()]+),\s*([^,()]+)\)/g;
  const nodeRe = /\\node\s*(?:\[[^\]]*\])?\s*\(([A-Za-z][A-Za-z0-9_-]*)\)\s*at\s*\(([^,()]+),\s*([^,()]+)\)/g;

  lines.forEach((rawLine, idx) => {
    const code = stripLineComment(rawLine);
    let m: RegExpExecArray | null;
    while ((m = coordRe.exec(code)) !== null) {
      if (baseByName.has(m[1])) continue;
      const pair = evalCoordPair(m[2], m[3]);
      if (pair) {
        baseByName.set(m[1], {
          ...pair,
          lineNumber: idx + 1,
          kind: 'coordinate',
          sourceKind: 'raw-tex',
        });
      }
    }
    while ((m = nodeRe.exec(code)) !== null) {
      if (baseByName.has(m[1])) continue;
      const pair = evalCoordPair(m[2], m[3]);
      if (pair) {
        baseByName.set(m[1], {
          ...pair,
          lineNumber: idx + 1,
          kind: 'node',
          sourceKind: 'raw-tex',
        });
      }
    }
  });

  // 3. Resolve relative positioning on owned nodes (`right=0.8cm of N1`) & calc midpoints/projections
  for (let pass = 0; pass < 4; pass++) {
    let added = false;
    for (const prim of ownedPrimitives) {
      if (prim.tool !== 'node' || !prim.values.node_id || !prim.values.relative_of) continue;
      const relMatch =
        /^(right|left|above|below|above right|below right|above left|below left)(?:=([^o]+?))?\s+of\s+([A-Za-z][A-Za-z0-9_.-]*)$/.exec(
          prim.values.relative_of.trim()
        );
      if (!relMatch) continue;
      const dir = relMatch[1];
      const distExpr = relMatch[2]?.trim() || '0.8cm';
      const refName = relMatch[3].split('.')[0];
      const ref = baseByName.get(refName);
      if (!ref) continue;
      const d = evaluateTikzExprToCm(distExpr, vars, 1) ?? 0.8;
      let dx = 0;
      let dy = 0;
      if (dir.includes('right')) dx = d;
      if (dir.includes('left')) dx = -d;
      if (dir.includes('above')) dy = d;
      if (dir.includes('below')) dy = -d;
      const cur = baseByName.get(prim.values.node_id);
      if (!cur || Math.abs(cur.xCm - (ref.xCm + dx)) > 1e-4 || Math.abs(cur.yCm - (ref.yCm + dy)) > 1e-4) {
        baseByName.set(prim.values.node_id, {
          xCm: +(ref.xCm + dx).toFixed(2),
          yCm: +(ref.yCm + dy).toFixed(2),
          lineNumber: prim.lineNumber,
          kind: 'node',
          sourceKind: 'owned',
        });
        added = true;
      }
    }

    // Raw calc midpoint `\coordinate (M1) at ($(A)!0.5!(B)$);`
    const midRe =
      /\\coordinate\s*\(([A-Za-z][A-Za-z0-9_-]*)\)\s*at\s*\(\$\s*\(([A-Za-z][A-Za-z0-9_.-]*)\)!([^!]+)!\(([A-Za-z][A-Za-z0-9_.-]*)\)\s*\$\)/g;
    // Raw calc projection `\coordinate (H1) at ($(A)!(P)!(B)$);`
    const projRe =
      /\\coordinate\s*\(([A-Za-z][A-Za-z0-9_-]*)\)\s*at\s*\(\$\s*\(([A-Za-z][A-Za-z0-9_.-]*)\)!\(([A-Za-z][A-Za-z0-9_.-]*)\)!\(([A-Za-z][A-Za-z0-9_.-]*)\)\s*\$\)/g;

    lines.forEach((rawLine, idx) => {
      const code = stripLineComment(rawLine);
      let m: RegExpExecArray | null;
      while ((m = midRe.exec(code)) !== null) {
        if (baseByName.has(m[1])) continue;
        const a = baseByName.get(m[2].split('.')[0]);
        const b = baseByName.get(m[4].split('.')[0]);
        const t = evaluateTikzExprToCm(m[3], vars, 1);
        if (a && b && t !== null) {
          baseByName.set(m[1], {
            xCm: +(a.xCm + (b.xCm - a.xCm) * t).toFixed(2),
            yCm: +(a.yCm + (b.yCm - a.yCm) * t).toFixed(2),
            lineNumber: idx + 1,
            kind: 'coordinate',
            sourceKind: 'raw-tex',
          });
          added = true;
        }
      }
      while ((m = projRe.exec(code)) !== null) {
        if (baseByName.has(m[1])) continue;
        const a = baseByName.get(m[2].split('.')[0]);
        const p = baseByName.get(m[3].split('.')[0]);
        const b = baseByName.get(m[4].split('.')[0]);
        if (a && p && b) {
          const dx = b.xCm - a.xCm;
          const dy = b.yCm - a.yCm;
          const denom = dx * dx + dy * dy;
          if (denom > 1e-8) {
            const t = ((p.xCm - a.xCm) * dx + (p.yCm - a.yCm) * dy) / denom;
            baseByName.set(m[1], {
              xCm: +(a.xCm + t * dx).toFixed(2),
              yCm: +(a.yCm + t * dy).toFixed(2),
              lineNumber: idx + 1,
              kind: 'coordinate',
              sourceKind: 'raw-tex',
            });
            added = true;
          }
        }
      }
    });

    if (!added) break;
  }

  for (const [name, info] of baseByName.entries()) {
    anchors.push({
      name,
      kind: info.kind,
      baseName: name,
      xCm: info.xCm,
      yCm: info.yCm,
      lineNumber: info.lineNumber,
      sourceKind: info.sourceKind,
    });
    if (info.kind === 'node') {
      for (const anc of STANDARD_NODE_ANCHORS) {
        anchors.push({
          name: `${name}.${anc}`,
          kind: 'anchor',
          baseName: name,
          anchor: anc,
          xCm: info.xCm,
          yCm: info.yCm,
          lineNumber: info.lineNumber,
          sourceKind: 'derived',
        });
      }
    }
  }

  return anchors;
}

function resolveAnchorCenter(
  source: string,
  prim: OwnedPrimitive,
  vars: Record<string, number>
): { xCm: number; yCm: number } {
  const v = prim.values;
  if (prim.tool === 'node') {
    return {
      xCm: evaluateTikzExprToCm(v.x ?? '0cm', vars, 1) ?? 0,
      yCm: evaluateTikzExprToCm(v.y ?? '0cm', vars, 1) ?? 0,
    };
  }
  if (prim.tool === 'circle') {
    return {
      xCm: evaluateTikzExprToCm(v.center_x ?? '0cm', vars, 1) ?? 0,
      yCm: evaluateTikzExprToCm(v.center_y ?? '0cm', vars, 1) ?? 0,
    };
  }
  const sx = evaluateTikzExprToCm(v.start_x ?? '0cm', vars, 1) ?? 0;
  const sy = evaluateTikzExprToCm(v.start_y ?? '0cm', vars, 1) ?? 0;
  const ex = evaluateTikzExprToCm(v.end_x ?? '0cm', vars, 1) ?? 0;
  const ey = evaluateTikzExprToCm(v.end_y ?? '0cm', vars, 1) ?? 0;
  void source;
  return { xCm: (sx + ex) / 2, yCm: (sy + ey) / 2 };
}

function insertBeforeEndTikz(source: string, linesToInsert: string[]): string {
  const eol = eolOf(source);
  const block = linesToInsert.map((l) => `  ${l}`).join(eol) + eol;
  const endIdx = source.lastIndexOf('\\end{tikzpicture}');
  if (endIdx === -1) {
    return source + (source.endsWith('\n') ? '' : eol) + block;
  }
  let lineStart = endIdx;
  while (lineStart > 0 && source[lineStart - 1] !== '\n') lineStart--;
  return source.slice(0, lineStart) + block + source.slice(lineStart);
}

function ensurePrimitiveNamedCoord(
  source: string,
  prim: OwnedPrimitive,
  preferredName: string,
  vars: Record<string, number>
): { nextSource: string; coordName: string; inserted: boolean } {
  if (prim.tool === 'node' && prim.values.node_id) {
    return { nextSource: source, coordName: prim.values.node_id, inserted: false };
  }
  const name = SAFE_IDENT_RE.test(preferredName) ? preferredName : `P${prim.id}`;
  if (prim.tool === 'node') {
    const next = applyOwnedPrimitivePatch(source, prim.id, { ...prim.values, node_id: name });
    return { nextSource: next, coordName: name, inserted: false };
  }
  const c = resolveAnchorCenter(source, prim, vars);
  const next = insertBeforeEndTikz(source, [`\\coordinate (${name}) at (${fmtCm(c.xCm)},${fmtCm(c.yCm)});`]);
  return { nextSource: next, coordName: name, inserted: true };
}

function connectLibIfMissing(source: string, lib: string, connected: string[]): string {
  const res = proposeLibraryConnect(source, lib);
  if (res.ok && res.nextSource !== source) {
    connected.push(lib);
    return res.nextSource;
  }
  return source;
}

/**
 * Bind target node(s) relative to anchorPrimitiveId using TikZ `positioning` library
 * (`right=0.8cm of N1`), auto-connecting `\usetikzlibrary{positioning}`.
 */
export function applyTikzRelativePositioning(
  source: string,
  targetIds: number[],
  anchorPrimitiveId: number,
  direction: RelativeDirection,
  distanceExpr = '0.8cm'
): SemanticEditResult {
  const cleanDist = distanceExpr.trim() || '0.8cm';
  if (parseDimensionToCm(cleanDist) === null && !isSafeSymbolicTikzDimension(cleanDist)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: `Некорректное смещение '${cleanDist}' для positioning.`,
    };
  }
  const { values: vars } = extractTikzVariables(source);
  const all = parseOwnedPrimitives(source);
  const anchorPrim = all.find((p) => p.id === anchorPrimitiveId);
  if (!anchorPrim) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: `Опорный объект #${anchorPrimitiveId} не найден.`,
    };
  }

  const connected: string[] = [];
  let cur = connectLibIfMissing(source, 'positioning', connected);
  const named = ensurePrimitiveNamedCoord(cur, anchorPrim, `N${anchorPrim.id}`, vars);
  cur = named.nextSource;
  const refName = named.coordName;
  const updatedIds: number[] = [];

  for (const tid of targetIds) {
    if (tid === anchorPrimitiveId) continue;
    const target = parseOwnedPrimitives(cur).find((p) => p.id === tid);
    if (!target) continue;
    if (target.tool === 'node') {
      cur = applyOwnedPrimitivePatch(cur, tid, {
        ...target.values,
        relative_of: `${direction}=${cleanDist} of ${refName}`,
      });
      updatedIds.push(tid);
    } else if (target.tool === 'circle') {
      cur = applyOwnedPrimitivePatch(cur, tid, {
        ...target.values,
        at_ref: refName,
      });
      updatedIds.push(tid);
    }
  }

  if (updatedIds.length === 0) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Выделите хотя бы один целевой узел (node) или окружность для относительной привязки.',
    };
  }

  return {
    ok: true,
    nextSource: cur,
    connectedLibraries: connected,
    summaryRu: `Привязка positioning: ${direction}=${cleanDist} of (${refName}) для #${updatedIds.join(', #')}.`,
  };
}

/**
 * Bind target node/circle position to TikZ orthogonal projection `(refA |- refB)` or `(refA -| refB)`.
 */
export function applyTikzOrthogonalAlignment(
  source: string,
  targetId: number,
  refA: string,
  refB: string,
  mode: '|-' | '-|'
): SemanticEditResult {
  const cleanA = refA.trim().replace(/^\(|\)$/g, '');
  const cleanB = refB.trim().replace(/^\(|\)$/g, '');
  if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(cleanA) || !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(cleanB)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Укажите корректные имена точек/якорей TikZ (например, A и B).',
    };
  }
  const target = parseOwnedPrimitives(source).find((p) => p.id === targetId);
  if (!target || (target.tool !== 'node' && target.tool !== 'circle')) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Ортогональная привязка |- / -| поддерживается для узлов (node) и окружностей (circle).',
    };
  }
  const refExpr = `${cleanA} ${mode} ${cleanB}`;
  const nextVals: Record<string, string> = { ...target.values, at_ref: refExpr };
  delete nextVals.relative_of;
  const nextSource = applyOwnedPrimitivePatch(source, targetId, nextVals);
  return {
    ok: true,
    nextSource,
    summaryRu: `Ортогональное выравнивание #${targetId}: at (${refExpr}).`,
  };
}

// ============================================================================
// True Relational TikZ Geometry (`intersections`, `calc`, `angles`, `arc`)
// ============================================================================

export function constructTikzRelationalIntersection(
  source: string,
  primIdA: number,
  primIdB: number,
  labelPrefix = 'I'
): SemanticEditResult {
  const safePrefix = SAFE_IDENT_RE.test(labelPrefix) ? labelPrefix : 'I';
  const all = parseOwnedPrimitives(source);
  const a = all.find((p) => p.id === primIdA);
  const b = all.find((p) => p.id === primIdB);
  if (!a || !b || a.id === b.id) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Выделите 2 разных пути (линия, стрелка, окружность или прямоугольник).',
    };
  }
  const pathTools = new Set(['line', 'arrow', 'circle', 'rectangle', 'cubic']);
  if (!pathTools.has(a.tool) || !pathTools.has(b.tool)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Пересечение (name intersections) работает только для путей TikZ.',
    };
  }

  const connected: string[] = [];
  let cur = connectLibIfMissing(source, 'intersections', connected);
  const nameA = a.values.name_path || `p${a.id}`;
  const nameB = b.values.name_path || `p${b.id}`;
  if (!a.values.name_path) {
    cur = applyOwnedPrimitivePatch(cur, a.id, { ...a.values, name_path: nameA });
  }
  const bFresh = parseOwnedPrimitives(cur).find((p) => p.id === b.id)!;
  if (!bFresh.values.name_path) {
    cur = applyOwnedPrimitivePatch(cur, bFresh.id, { ...bFresh.values, name_path: nameB });
  }

  const block = [
    `% Реляционное пересечение (intersections): ${nameA} ∩ ${nameB}`,
    `\\path[name intersections={of=${nameA} and ${nameB}, name=${safePrefix}, total=\\t}];`,
    `\\ifnum\\t>0 \\foreach \\k in {1,...,\\t} { \\fill (${safePrefix}-\\k) circle [radius=1.5pt] node[above right,font=\\scriptsize] {$${safePrefix}_{\\k}$}; }\\fi`,
  ];
  cur = insertBeforeEndTikz(cur, block);

  return {
    ok: true,
    nextSource: cur,
    insertedCoords: [`${safePrefix}-1`],
    connectedLibraries: connected,
    summaryRu: `Добавлено реляционное пересечение paths ${nameA} ∩ ${nameB} (name intersections={of=${nameA} and ${nameB}}).`,
  };
}

export function constructTikzRelationalPerpendicular(
  source: string,
  pointPrimOrName: number | string,
  segPrimId: number,
  footName = 'H1'
): SemanticEditResult {
  const safeFoot = SAFE_IDENT_RE.test(footName) ? footName : 'H1';
  const { values: vars } = extractTikzVariables(source);
  const all = parseOwnedPrimitives(source);
  const seg = all.find((p) => p.id === segPrimId && (p.tool === 'line' || p.tool === 'arrow'));
  if (!seg) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Выберите отрезок/луч (line/arrow) для построения перпендикуляра.',
    };
  }

  const connected: string[] = [];
  let cur = connectLibIfMissing(source, 'calc', connected);
  cur = connectLibIfMissing(cur, 'angles', connected);

  const sx = evaluateTikzExprToCm(seg.values.start_x ?? '0cm', vars, 1) ?? 0;
  const sy = evaluateTikzExprToCm(seg.values.start_y ?? '0cm', vars, 1) ?? 0;
  const ex = evaluateTikzExprToCm(seg.values.end_x ?? '4cm', vars, 1) ?? 4;
  const ey = evaluateTikzExprToCm(seg.values.end_y ?? '0cm', vars, 1) ?? 0;

  const coordA = seg.values.from_node || `A${seg.id}`;
  const coordB = seg.values.to_node || `B${seg.id}`;
  const coordLines: string[] = [];
  if (!seg.values.from_node) {
    coordLines.push(`\\coordinate (${coordA}) at (${fmtCm(sx)},${fmtCm(sy)});`);
  }
  if (!seg.values.to_node) {
    coordLines.push(`\\coordinate (${coordB}) at (${fmtCm(ex)},${fmtCm(ey)});`);
  }

  let coordP: string;
  if (typeof pointPrimOrName === 'number') {
    const ptPrim = parseOwnedPrimitives(cur).find((p) => p.id === pointPrimOrName);
    if (!ptPrim) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: '',
        errorRu: `Точка/узел #${pointPrimOrName} не найден.`,
      };
    }
    const named = ensurePrimitiveNamedCoord(cur, ptPrim, `P${ptPrim.id}`, vars);
    cur = named.nextSource;
    coordP = named.coordName;
  } else {
    coordP = pointPrimOrName.trim().replace(/^\(|\)$/g, '');
    if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(coordP)) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: '',
        errorRu: 'Некорректное имя точки для перпендикуляра.',
      };
    }
  }

  coordLines.push(
    `% Перпендикуляр calc + прямой угол angles`,
    `\\coordinate (${safeFoot}) at ($(${coordA})!(${coordP})!(${coordB})$);`,
    `\\draw[dashed,thin,teal!80!black] (${coordP}) -- (${safeFoot});`,
    `\\pic[draw, teal!80!black, angle radius=5pt] {right angle = ${coordP}--${safeFoot}--${coordB}};`
  );
  cur = insertBeforeEndTikz(cur, coordLines);

  return {
    ok: true,
    nextSource: cur,
    insertedCoords: [safeFoot],
    connectedLibraries: connected,
    summaryRu: `Опущен реляционный перпендикуляр (${safeFoot}) = ($(${coordA})!(${coordP})!(${coordB})$) с прямым углом angles.`,
  };
}

export function constructTikzRelationalMidpoint(
  source: string,
  refA: string,
  refB: string,
  ratioExpr = '0.5',
  coordName = 'M1'
): SemanticEditResult {
  const cleanA = refA.trim().replace(/^\(|\)$/g, '');
  const cleanB = refB.trim().replace(/^\(|\)$/g, '');
  const cleanName = SAFE_IDENT_RE.test(coordName) ? coordName : 'M1';
  const cleanRatio = ratioExpr.trim() || '0.5';
  if (!isSafeTikzArgExpr(cleanRatio)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: `Некорректное отношение '${cleanRatio}' для деления отрезка.`,
    };
  }
  if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(cleanA) || !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(cleanB)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Укажите имена двух точек (например, A и B).',
    };
  }
  const connected: string[] = [];
  let cur = connectLibIfMissing(source, 'calc', connected);
  cur = insertBeforeEndTikz(cur, [
    `% Деление отрезка calc: ${cleanName}`,
    `\\coordinate (${cleanName}) at ($(${cleanA})!${cleanRatio}!(${cleanB})$);`,
    `\\fill (${cleanName}) circle [radius=1.3pt] node[above,font=\\scriptsize] {$${cleanName}$};`,
  ]);
  return {
    ok: true,
    nextSource: cur,
    insertedCoords: [cleanName],
    connectedLibraries: connected,
    summaryRu: `Добавлена точка (${cleanName}) = ($(${cleanA})!${cleanRatio}!(${cleanB})$).`,
  };
}

export function constructTikzAnglePic(
  source: string,
  rayA: string,
  vertexO: string,
  rayB: string,
  labelTex = '\\alpha',
  radiusExpr = '0.65cm'
): SemanticEditResult {
  const clean = (s: string) => s.trim().replace(/^\(|\)$/g, '');
  const a = clean(rayA);
  const o = clean(vertexO);
  const b = clean(rayB);
  if (
    !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(a) ||
    !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(o) ||
    !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(b)
  ) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Укажите три корректные точки (A, O, B) для дуги угла.',
    };
  }
  const safeLabel = labelTex.replace(/[\r\n%"]/g, '').trim() || '\\alpha';
  const safeRadius = radiusExpr.trim() || '0.65cm';
  if (!isSafeTikzArgExpr(safeRadius)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: `Некорректный радиус угла '${safeRadius}'.`,
    };
  }
  const connected: string[] = [];
  let cur = connectLibIfMissing(source, 'angles', connected);
  cur = connectLibIfMissing(cur, 'quotes', connected);
  cur = insertBeforeEndTikz(cur, [
    `\\pic["$${safeLabel}$", draw, ->, angle radius=${safeRadius}, angle eccentricity=1.35] {angle = ${a}--${o}--${b}};`,
  ]);
  return {
    ok: true,
    nextSource: cur,
    connectedLibraries: connected,
    summaryRu: `Добавлена дуга угла ${a}--${o}--${b} (angles, quotes).`,
  };
}

export function insertTikzParametricArc(
  source: string,
  centerRefOrXY: string,
  startDegExpr = '0',
  endDegExpr = '60',
  radiusExpr = '1.0cm'
): SemanticEditResult {
  const c = centerRefOrXY.trim();
  const rawSDeg = startDegExpr.trim() || '0';
  const rawEDeg = endDegExpr.trim() || '60';
  const rawRad = radiusExpr.trim() || '1.0cm';
  if (!isSafeTikzArgExpr(rawSDeg) || !isSafeTikzArgExpr(rawEDeg) || !isSafeTikzArgExpr(rawRad)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: '',
      errorRu: 'Некорректные углы или радиус в параметрах дуги arc.',
    };
  }
  const bareCenter = c.replace(/^\(|\)$/g, '');
  const isNamed = /^[A-Za-z][A-Za-z0-9_.-]*$/.test(bareCenter);
  if (!isNamed) {
    const parts = bareCenter.split(',');
    if (parts.length !== 2 || !isSafeTikzArgExpr(parts[0]) || !isSafeTikzArgExpr(parts[1])) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: '',
        errorRu: 'Некорректный центр дуги (укажите имя точки или пару x,y).',
      };
    }
  }
  const sDeg = formatTikzCoordComponent(rawSDeg);
  const eDeg = formatTikzCoordComponent(rawEDeg);
  const rad = formatTikzCoordComponent(rawRad);
  const startPoint = isNamed
    ? `([shift=(${sDeg}:${rad})]${bareCenter})`
    : `(${bareCenter})`;
  const line = `\\draw[semithick] ${startPoint} arc [start angle=${sDeg}, end angle=${eDeg}, radius=${rad}];`;
  const cur = insertBeforeEndTikz(source, [line]);
  return {
    ok: true,
    nextSource: cur,
    summaryRu: `Добавлена параметрическая дуга TikZ (${sDeg}°..${eDeg}°, r=${rad}).`,
  };
}

// ============================================================================
// Missing TikZ Library & Package Detector + 1-Click Auto-Connector
// ============================================================================

export function detectMissingTikzLibrariesAndPackages(source: string): MissingTikzDependency[] {
  const lines = source.split(/\r?\n/);
  const declaredLibs = new Set<string>();
  const declaredPkgs = new Set<string>();

  for (const raw of lines) {
    const code = stripLineComment(raw);
    const libMatches = code.matchAll(/\\usetikzlibrary\{([^}]*)\}/g);
    for (const m of libMatches) {
      for (const item of m[1].split(',')) {
        const name = item.trim();
        if (name) declaredLibs.add(name);
      }
    }
    const pkgMatches = code.matchAll(/\\usepackage(?:\[[^\]]*\])?\{([^}]*)\}/g);
    for (const m of pkgMatches) {
      for (const item of m[1].split(',')) {
        const name = item.trim();
        if (name) declaredPkgs.add(name);
      }
    }
  }

  const found = new Map<string, MissingTikzDependency>();
  const register = (kind: 'tikz-library' | 'package', name: string, reasonRu: string, lineNumber: number) => {
    const key = `${kind}:${name}`;
    if (found.has(key)) return;
    if (kind === 'tikz-library' && declaredLibs.has(name)) return;
    if (kind === 'package' && declaredPkgs.has(name)) return;
    found.set(key, { kind, name, reasonRu, lineNumber });
  };

  lines.forEach((raw, idx) => {
    const code = stripLineComment(raw);
    const lineNo = idx + 1;
    if (/\(\$[^$]*\$\)/.test(code)) {
      register('tikz-library', 'calc', 'Вычисления координат ($(A)!0.5!(B)$)', lineNo);
    }
    if (/name\s+(?:path|intersections)\s*=/.test(code)) {
      register('tikz-library', 'intersections', 'Поиск пересечений name intersections', lineNo);
    }
    if (/\b(?:right|left|above|below)(?:\s+(?:right|left))?\s*=\s*(?:[^,\]]*\s+)?of\s+[A-Za-z]/.test(code)) {
      register('tikz-library', 'positioning', 'Относительное позиционирование (right=of …)', lineNo);
    }
    if (/\\pic\b[^{]*\{[^}]*(?:right\s+)?angle\s*=/.test(code)) {
      register('tikz-library', 'angles', 'Дуги углов \\pic {angle = ...}', lineNo);
      if (/\\pic\s*\[[^\]]*"/.test(code)) {
        register('tikz-library', 'quotes', 'Короткие подписи углов "..."', lineNo);
      }
    }
    if (/-\{(?:Stealth|Latex|Bar|Straight Barb)/.test(code)) {
      register('tikz-library', 'arrows.meta', 'Современные стрелки Stealth/Latex', lineNo);
    }
    if (/\bpattern\s*=/.test(code)) {
      register('tikz-library', 'patterns', 'Векторная штриховка pattern=...', lineNo);
    }
    if (/\bdecoration\s*=\s*\{[^}]*\bbrace\b/.test(code)) {
      register('tikz-library', 'decorations.pathreplacing', 'Фигурные скобки brace', lineNo);
    }
    if (/\bdecoration\s*=\s*\{[^}]*\b(?:snake|zigzag|coil)\b/.test(code)) {
      register('tikz-library', 'decorations.pathmorphing', 'Волны/зигзаг/пружины', lineNo);
    }
    if (/\\tkz(?:DefPoint|Draw|MarkRightAngle)\b/.test(code)) {
      register('package', 'tkz-euclide', 'Команды геометрии tkz-euclide', lineNo);
    }
    if (/\\begin\{circuitikz\}|\bto\s*\[\s*[RCLVDo]\s*=/.test(code)) {
      register('package', 'circuitikz', 'Электрические схемы CircuiTikZ', lineNo);
    }
    if (/\\chemfig\s*\{/.test(code)) {
      register('package', 'chemfig', 'Химические структуры ChemFig', lineNo);
    }
    if (/\\begin\{axis\}|\\begin\{groupplot\}/.test(code)) {
      register('package', 'pgfplots', 'Графики PGFPlots', lineNo);
    }
  });

  return [...found.values()];
}

export function autoConnectMissingTikzDependencies(source: string): SemanticEditResult {
  const missing = detectMissingTikzLibrariesAndPackages(source);
  if (missing.length === 0) {
    return {
      ok: true,
      nextSource: source,
      connectedLibraries: [],
      summaryRu: 'Все используемые библиотеки TikZ и пакеты уже подключены.',
    };
  }
  const eol = eolOf(source);
  let cur = source;
  const connected: string[] = [];

  for (const dep of missing) {
    if (dep.kind === 'tikz-library') {
      const res = proposeLibraryConnect(cur, dep.name);
      if (res.ok && res.nextSource !== cur) {
        cur = res.nextSource;
        connected.push(dep.name);
      }
    } else {
      const lines = cur.split(/\r?\n/);
      const docIdx = lines.findIndex((l) => /\\begin\{document\}/.test(stripLineComment(l)));
      const pkgLine = `\\usepackage{${dep.name}}`;
      if (docIdx !== -1) {
        lines.splice(docIdx, 0, pkgLine);
      } else {
        lines.unshift(pkgLine);
      }
      cur = lines.join(eol);
      connected.push(dep.name);
    }
  }

  return {
    ok: true,
    nextSource: cur,
    connectedLibraries: connected,
    summaryRu: `Подключено в преамбулу: ${connected.join(', ')}.`,
  };
}
