/**
 * Wave TS-3: Safe, bounded, zero-`eval` `pgfmath` expression evaluator and preamble macro extractor.
 *
 * Supports:
 * - Arithmetic `+ - * / ^`, unary `+ - !`, parentheses
 * - Comparisons `==`, `=`, `!=`, `<`, `<=`, `>`, `>=`
 * - Logical operators `&&`, `||`, `!` (and `and`, `or`, `not`)
 * - Conditionals `cond ? a : b` and `ifthenelse(cond, a, b)`
 * - Constants `pi`, `e`
 * - Degree trig `sin, cos, tan, cot, sec, csc, asin, acos, atan, atan2` with postfix `r` radian suffix
 * - Math functions `veclen, mod, Mod, min, max, exp, ln, log10, log2, pow, sqrt, abs, round, floor, ceil, int, real, sign, rad, deg`
 * - Array literals and indexing `{a,b,c}[i]` (and macro-backed arrays)
 * - TeX length units converted to `cm` (`cm, mm, pt, bp, in`) matching `parseTikzCoordLiteralToCm`
 * - Environment extraction for `\pgfmathsetmacro`, `\pgfmathtruncatemacro`, `\pgfmathdeclarefunction`, `\def\var{num}`
 *
 * Hard safety bounds:
 * - Zero `eval` / `new Function`
 * - `MAX_EXPR_DEPTH = 32` for expression recursion and macro/function expansion
 * - Cycle detection for self/mutually recursive macros and functions
 */

import {
  findMatchingBrace,
  isAsciiDigit,
  isAsciiLetter,
  isWhitespaceCode,
  skipLineComment,
  skipWsAndComments,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './lexer';

export const MAX_EXPR_DEPTH = 32;

export interface PgfMathFunctionDef {
  argCount: number;
  body: string;
}

export interface PgfMathEnv {
  /** Variable values keyed by normalized name (without leading `\`, e.g. `'r'`, `'v1'`). */
  vars: Record<string, string | number>;
  /** Optional numeric arrays keyed by normalized name. */
  arrays?: Record<string, number[]>;
  /** Declared functions (`\pgfmathdeclarefunction` or `\tikzmath` `function`). */
  functions?: Record<string, PgfMathFunctionDef>;
}

export type PgfMathEvalResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Unit conversion factors to `cm` matching `parseTikzCoordLiteralToCm`. */
export const TEX_UNIT_TO_CM: Readonly<Record<string, number>> = {
  cm: 1,
  mm: 0.1,
  in: 2.54,
  pt: 2.54 / 72.27,
  bp: 2.54 / 72,
};

/** Normalizes a TeX variable or function name by removing a single leading `\`. */
export function normalizePgfVarName(name: string): string {
  const trimmed = name.trim();
  return trimmed.startsWith('\\') ? trimmed.slice(1) : trimmed;
}

/** Creates an empty `PgfMathEnv` (or shallow clone of an existing one). */
export function clonePgfMathEnv(env?: PgfMathEnv): PgfMathEnv {
  return {
    vars: env ? { ...env.vars } : {},
    arrays: env?.arrays ? { ...env.arrays } : undefined,
    functions: env?.functions ? { ...env.functions } : undefined,
  };
}

/** Strips unescaped `%` comments while preserving line structure. */
function stripTexComments(src: string): string {
  const out: string[] = [];
  let p = 0;
  let segStart = 0;
  const len = src.length;
  while (p < len) {
    const verbSkip = trySkipVerbatimEnv(src, p, len);
    if (verbSkip !== null) {
      if (p > segStart) out.push(src.slice(segStart, p));
      p = verbSkip.end;
      segStart = p;
      continue;
    }
    const ch = src.charCodeAt(p);
    if (ch === 92 /* '\\' */) {
      const inlineVerbEnd = trySkipVerb(src, p, len);
      if (inlineVerbEnd !== -1) {
        if (p > segStart) out.push(src.slice(segStart, p));
        p = inlineVerbEnd;
        segStart = p;
        continue;
      }
      if (p + 1 < len && !isAsciiLetter(src.charCodeAt(p + 1))) {
        p += 2;
      } else {
        p += 1;
      }
      continue;
    }
    if (ch === 37 /* '%' */) {
      if (p > segStart) out.push(src.slice(segStart, p));
      p = skipLineComment(src, p, len);
      segStart = p;
      continue;
    }
    p++;
  }
  if (segStart < len) out.push(src.slice(segStart));
  return out.join('');
}

function isIdentStart(code: number): boolean {
  return isAsciiLetter(code) || code === 95 /* '_' */ || code === 64 /* '@' */;
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || isAsciiDigit(code);
}

/** Splits top-level comma-separated elements respecting `()`, `{}`, `[]`. */
export function splitTopLevelCommas(raw: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === 40 || ch === 123 || ch === 91) {
      depth++;
    } else if (ch === 41 || ch === 125 || ch === 93) {
      if (depth > 0) depth--;
    } else if (ch === 44 /* ',' */ && depth === 0) {
      items.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  items.push(raw.slice(start).trim());
  return items;
}

function lookupVar(env: PgfMathEnv, rawName: string): string | number | undefined {
  const norm = normalizePgfVarName(rawName);
  if (Object.prototype.hasOwnProperty.call(env.vars, norm)) {
    return env.vars[norm];
  }
  const withSlash = '\\' + norm;
  if (Object.prototype.hasOwnProperty.call(env.vars, withSlash)) {
    return env.vars[withSlash];
  }
  return undefined;
}

function lookupArray(env: PgfMathEnv, rawName: string): number[] | undefined {
  if (!env.arrays) return undefined;
  const norm = normalizePgfVarName(rawName);
  if (Object.prototype.hasOwnProperty.call(env.arrays, norm)) {
    return env.arrays[norm];
  }
  const withSlash = '\\' + norm;
  if (Object.prototype.hasOwnProperty.call(env.arrays, withSlash)) {
    return env.arrays[withSlash];
  }
  return undefined;
}

function lookupFunction(env: PgfMathEnv, rawName: string): PgfMathFunctionDef | undefined {
  if (!env.functions) return undefined;
  const norm = normalizePgfVarName(rawName);
  if (Object.prototype.hasOwnProperty.call(env.functions, norm)) {
    return env.functions[norm];
  }
  const withSlash = '\\' + norm;
  if (Object.prototype.hasOwnProperty.call(env.functions, withSlash)) {
    return env.functions[withSlash];
  }
  return undefined;
}

function isSimpleBraceArrayLiteral(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || s.charCodeAt(0) !== 123 || s.charCodeAt(s.length - 1) !== 125) {
    return false;
  }
  return findMatchingBrace(s, 0, s.length) === s.length;
}

class EvalAbort extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvalAbort';
  }
}

function assertFinite(value: number, context: string): number {
  if (!Number.isFinite(value)) {
    throw new EvalAbort(`Неконечный результат (${context}).`);
  }
  return value === 0 ? 0 : value;
}

function isTruthy(value: number): boolean {
  return value !== 0 && !Number.isNaN(value);
}

class PgfMathParser {
  private readonly src: string;
  private readonly len: number;
  private pos = 0;
  private readonly env: PgfMathEnv;
  private readonly depth: number;
  private readonly activeVars: Set<string>;
  private readonly activeFns: Set<string>;
  private parenDepth = 0;

  constructor(
    src: string,
    env: PgfMathEnv,
    depth: number,
    activeVars: Set<string>,
    activeFns: Set<string>
  ) {
    this.src = src;
    this.len = src.length;
    this.env = env;
    this.depth = depth;
    this.activeVars = activeVars;
    this.activeFns = activeFns;
  }

  private bumpDepth(): void {
    if (this.depth > MAX_EXPR_DEPTH) {
      throw new EvalAbort(`Превышена максимальная глубина вычисления pgfmath (${MAX_EXPR_DEPTH}).`);
    }
  }

  private skipWs(): void {
    while (this.pos < this.len) {
      const ch = this.src.charCodeAt(this.pos);
      if (isWhitespaceCode(ch)) {
        this.pos++;
      } else if (ch === 37 /* '%' */) {
        this.pos = skipLineComment(this.src, this.pos, this.len);
      } else {
        break;
      }
    }
  }

  private peek(offset = 0): string {
    const idx = this.pos + offset;
    return idx < this.len ? this.src[idx] : '';
  }

  private matchStr(token: string): boolean {
    this.skipWs();
    if (this.src.startsWith(token, this.pos)) {
      this.pos += token.length;
      return true;
    }
    return false;
  }

  private readIdent(): string {
    const start = this.pos;
    if (this.pos < this.len && this.src.charCodeAt(this.pos) === 92 /* '\\' */) {
      this.pos++;
    }
    while (this.pos < this.len && isIdentPart(this.src.charCodeAt(this.pos))) {
      this.pos++;
    }
    return this.src.slice(start, this.pos);
  }

  private readNumberLiteral(): number | null {
    const start = this.pos;
    let seenDigit = false;
    while (this.pos < this.len && isAsciiDigit(this.src.charCodeAt(this.pos))) {
      seenDigit = true;
      this.pos++;
    }
    if (this.pos < this.len && this.src.charCodeAt(this.pos) === 46 /* '.' */) {
      this.pos++;
      while (this.pos < this.len && isAsciiDigit(this.src.charCodeAt(this.pos))) {
        seenDigit = true;
        this.pos++;
      }
    }
    if (!seenDigit) {
      this.pos = start;
      return null;
    }
    // Optional scientific notation e.g. 1e-3, 2.5E+4 (avoid consuming standalone constant `e` or `exp`).
    if (this.pos < this.len) {
      const eCh = this.src.charCodeAt(this.pos);
      if (eCh === 101 /* 'e' */ || eCh === 69 /* 'E' */) {
        const saved = this.pos;
        this.pos++;
        if (
          this.pos < this.len &&
          (this.src.charCodeAt(this.pos) === 43 /* '+' */ ||
            this.src.charCodeAt(this.pos) === 45 /* '-' */)
        ) {
          this.pos++;
        }
        const expStart = this.pos;
        while (this.pos < this.len && isAsciiDigit(this.src.charCodeAt(this.pos))) {
          this.pos++;
        }
        if (this.pos === expStart) {
          this.pos = saved;
        }
      }
    }
    const num = Number(this.src.slice(start, this.pos));
    return assertFinite(num, `число ${this.src.slice(start, this.pos)}`);
  }

  /** Evaluates a full expression and ensures no trailing garbage remains. */
  parseAll(): number {
    this.bumpDepth();
    this.skipWs();
    if (this.pos >= this.len) {
      throw new EvalAbort('Пустое выражение pgfmath.');
    }
    const val = this.parseTernary();
    this.skipWs();
    if (this.pos < this.len) {
      throw new EvalAbort(`Неожиданный фрагмент '${this.src.slice(this.pos)}' в выражении pgfmath.`);
    }
    return assertFinite(val, 'результат');
  }

  private parseTernary(): number {
    const cond = this.parseLogicalOr();
    this.skipWs();
    if (this.peek() === '?') {
      this.pos++;
      const thenStart = this.pos;
      const colonPos = this.findTernaryColon(thenStart);
      if (colonPos === -1) {
        throw new EvalAbort('Отсутствует ":" в тернарном выражении ?: .');
      }
      const elseStart = colonPos + 1;
      const elseEnd = this.findTernaryEnd(elseStart);
      const thenRaw = this.src.slice(thenStart, colonPos);
      const elseRaw = this.src.slice(elseStart, elseEnd);
      this.pos = elseEnd;
      // Only evaluate the selected branch (short-circuit safety).
      return evalInternal(
        isTruthy(cond) ? thenRaw : elseRaw,
        this.env,
        this.depth + 1,
        this.activeVars,
        this.activeFns
      );
    }
    return cond;
  }

  private findTernaryEnd(start: number): number {
    let paren = 0;
    let brace = 0;
    let bracket = 0;
    for (let i = start; i < this.len; i++) {
      const ch = this.src.charCodeAt(i);
      if (ch === 40) paren++;
      else if (ch === 41) {
        if (paren === 0 && brace === 0 && bracket === 0) return i;
        if (paren > 0) paren--;
      } else if (ch === 123) brace++;
      else if (ch === 125) {
        if (brace === 0 && paren === 0 && bracket === 0) return i;
        if (brace > 0) brace--;
      } else if (ch === 91) bracket++;
      else if (ch === 93) {
        if (bracket === 0 && paren === 0 && brace === 0) return i;
        if (bracket > 0) bracket--;
      }
    }
    return this.len;
  }

  private findTernaryColon(start: number): number {
    let paren = 0;
    let brace = 0;
    let bracket = 0;
    let nestedTernary = 0;
    for (let i = start; i < this.len; i++) {
      const ch = this.src.charCodeAt(i);
      if (ch === 40) paren++;
      else if (ch === 41 && paren > 0) paren--;
      else if (ch === 123) brace++;
      else if (ch === 125 && brace > 0) brace--;
      else if (ch === 91) bracket++;
      else if (ch === 93 && bracket > 0) bracket--;
      else if (paren === 0 && brace === 0 && bracket === 0) {
        if (ch === 63 /* '?' */) {
          nestedTernary++;
        } else if (ch === 58 /* ':' */) {
          if (nestedTernary === 0) return i;
          nestedTernary--;
        }
      }
    }
    return -1;
  }

  private parseLogicalOr(): number {
    let left = this.parseLogicalAnd();
    while (true) {
      this.skipWs();
      if (this.matchStr('||')) {
        const right = this.parseLogicalAnd();
        left = isTruthy(left) || isTruthy(right) ? 1 : 0;
      } else {
        break;
      }
    }
    return left;
  }

  private parseLogicalAnd(): number {
    let left = this.parseComparison();
    while (true) {
      this.skipWs();
      if (this.matchStr('&&')) {
        const right = this.parseComparison();
        left = isTruthy(left) && isTruthy(right) ? 1 : 0;
      } else {
        break;
      }
    }
    return left;
  }

  private parseComparison(): number {
    let left = this.parseAdditive();
    while (true) {
      this.skipWs();
      if (this.matchStr('==')) {
        const right = this.parseAdditive();
        left = Math.abs(left - right) <= 1e-12 ? 1 : 0;
      } else if (this.matchStr('!=')) {
        const right = this.parseAdditive();
        left = Math.abs(left - right) > 1e-12 ? 1 : 0;
      } else if (this.matchStr('<=')) {
        const right = this.parseAdditive();
        left = left <= right + 1e-12 ? 1 : 0;
      } else if (this.matchStr('>=')) {
        const right = this.parseAdditive();
        left = left + 1e-12 >= right ? 1 : 0;
      } else if (this.peek() === '<') {
        this.pos++;
        const right = this.parseAdditive();
        left = left < right ? 1 : 0;
      } else if (this.peek() === '>') {
        this.pos++;
        const right = this.parseAdditive();
        left = left > right ? 1 : 0;
      } else if (this.peek() === '=' && this.peek(1) !== '=') {
        this.pos++;
        const right = this.parseAdditive();
        left = Math.abs(left - right) <= 1e-12 ? 1 : 0;
      } else {
        break;
      }
    }
    return left;
  }

  private parseAdditive(): number {
    let left = this.parseRadianPostfix();
    while (true) {
      this.skipWs();
      const ch = this.peek();
      if (ch === '+') {
        this.pos++;
        left = assertFinite(left + this.parseRadianPostfix(), '+');
      } else if (ch === '-') {
        this.pos++;
        left = assertFinite(left - this.parseRadianPostfix(), '-');
      } else {
        break;
      }
    }
    return left;
  }

  /**
   * Postfix `r` (radian-to-degree suffix) binds looser than `* /` and tighter than `+ -`,
   * so `sin(pi/6 r)` parses cleanly as `sin((pi/6) * 180/pi) = 0.5`.
   */
  private parseRadianPostfix(): number {
    let value = this.parseMultiplicative();
    this.skipWs();
    if (this.pos < this.len && this.src.charCodeAt(this.pos) === 114 /* 'r' */) {
      const nextCode = this.pos + 1 < this.len ? this.src.charCodeAt(this.pos + 1) : 0;
      if (!isIdentPart(nextCode)) {
        this.pos++;
        value = assertFinite(value * RAD_TO_DEG, 'r');
      }
    }
    return value;
  }

  private parseMultiplicative(): number {
    let left = this.parseUnary();
    while (true) {
      this.skipWs();
      const ch = this.peek();
      if (ch === '*') {
        this.pos++;
        left = assertFinite(left * this.parseUnary(), '*');
      } else if (ch === '/') {
        this.pos++;
        const right = this.parseUnary();
        if (Math.abs(right) === 0) {
          throw new EvalAbort('Деление на ноль в выражении pgfmath.');
        }
        left = assertFinite(left / right, '/');
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): number {
    this.skipWs();
    const ch = this.peek();
    if (ch === '+') {
      this.pos++;
      return this.parseUnary();
    }
    if (ch === '-') {
      this.pos++;
      return assertFinite(-this.parseUnary(), 'unary -');
    }
    if (ch === '!' && this.peek(1) !== '=') {
      this.pos++;
      return isTruthy(this.parseUnary()) ? 0 : 1;
    }
    return this.parsePower();
  }

  private parsePower(): number {
    const base = this.parsePostfixUnit();
    this.skipWs();
    if (this.peek() === '^') {
      this.pos++;
      const exp = this.parseUnary();
      return assertFinite(Math.pow(base, exp), '^');
    }
    return base;
  }

  private parsePostfixUnit(): number {
    let value = this.parsePrimary();
    this.skipWs();
    // Optional TeX length unit right after primary (e.g. `2cm`, `10 pt`, `(1+1)mm`).
    const saved = this.pos;
    if (this.pos + 2 <= this.len) {
      const two = this.src.slice(this.pos, this.pos + 2);
      const factor = TEX_UNIT_TO_CM[two];
      if (factor !== undefined) {
        const after = this.pos + 2 < this.len ? this.src.charCodeAt(this.pos + 2) : 0;
        if (!isIdentPart(after)) {
          this.pos += 2;
          value = assertFinite(value * factor, two);
          return value;
        }
      }
    }
    this.pos = saved;
    return value;
  }

  private parseArgListRaw(): string[] {
    // Caller sits right after '('
    const args: string[] = [];
    let start = this.pos;
    let paren = 0;
    let brace = 0;
    let bracket = 0;
    while (this.pos < this.len) {
      const ch = this.src.charCodeAt(this.pos);
      if (ch === 40) paren++;
      else if (ch === 41) {
        if (paren === 0 && brace === 0 && bracket === 0) {
          const slice = this.src.slice(start, this.pos).trim();
          if (slice.length > 0 || args.length > 0) {
            args.push(slice);
          }
          this.pos++;
          return args;
        }
        if (paren > 0) paren--;
      } else if (ch === 123) brace++;
      else if (ch === 125 && brace > 0) brace--;
      else if (ch === 91) bracket++;
      else if (ch === 93 && bracket > 0) bracket--;
      else if (ch === 44 && paren === 0 && brace === 0 && bracket === 0) {
        args.push(this.src.slice(start, this.pos).trim());
        start = this.pos + 1;
      }
      this.pos++;
    }
    throw new EvalAbort('Незакрытая скобка "(" в списке аргументов функции.');
  }

  private parseIndexBracket(): number {
    // Caller sits at '['
    this.pos++;
    const start = this.pos;
    let bracket = 0;
    let paren = 0;
    let brace = 0;
    while (this.pos < this.len) {
      const ch = this.src.charCodeAt(this.pos);
      if (ch === 91) bracket++;
      else if (ch === 93) {
        if (bracket === 0 && paren === 0 && brace === 0) {
          const idxExpr = this.src.slice(start, this.pos);
          this.pos++;
          const idxVal = evalInternal(
            idxExpr,
            this.env,
            this.depth + 1,
            this.activeVars,
            this.activeFns
          );
          return Math.trunc(idxVal);
        }
        if (bracket > 0) bracket--;
      } else if (ch === 40) paren++;
      else if (ch === 41 && paren > 0) paren--;
      else if (ch === 123) brace++;
      else if (ch === 125 && brace > 0) brace--;
      this.pos++;
    }
    throw new EvalAbort('Незакрытая квадратная скобка "[" при индексации массива.');
  }

  private evalArrayLiteralIndex(braceStart: number): number {
    const close = findMatchingBrace(this.src, braceStart, this.len);
    if (close === -1) {
      throw new EvalAbort('Незакрытая фигурная скобка "{" в литерале массива.');
    }
    const inner = this.src.slice(braceStart + 1, close - 1);
    this.pos = close;
    this.skipWs();
    if (this.peek() === '[') {
      const idx = this.parseIndexBracket();
      const elems = splitTopLevelCommas(inner);
      if (idx < 0 || idx >= elems.length) {
        throw new EvalAbort(`Индекс массива [${idx}] вне диапазона [0..${Math.max(0, elems.length - 1)}].`);
      }
      return evalInternal(
        elems[idx],
        this.env,
        this.depth + 1,
        this.activeVars,
        this.activeFns
      );
    }
    // Single braced scalar expression `{expr}`.
    return evalInternal(inner, this.env, this.depth + 1, this.activeVars, this.activeFns);
  }

  private evalFunctionCall(rawName: string, rawArgs: string[]): number {
    const fnName = normalizePgfVarName(rawName);
    const evalArg = (i: number): number =>
      evalInternal(rawArgs[i], this.env, this.depth + 1, this.activeVars, this.activeFns);
    const requireArity = (expected: number): void => {
      if (rawArgs.length !== expected) {
        throw new EvalAbort(`Функция '${fnName}' ожидает ${expected} арг., получено ${rawArgs.length}.`);
      }
    };

    // Short-circuiting conditional
    if (fnName === 'ifthenelse') {
      requireArity(3);
      const cond = evalArg(0);
      return isTruthy(cond) ? evalArg(1) : evalArg(2);
    }

    // User-declared functions take precedence if explicitly defined (except if recursing)
    const userFn = lookupFunction(this.env, fnName);
    if (userFn) {
      if (this.activeFns.has(fnName)) {
        throw new EvalAbort(`Обнаружена циклическая рекурсия функции '${fnName}'.`);
      }
      if (rawArgs.length !== userFn.argCount) {
        throw new EvalAbort(
          `Пользовательская функция '${fnName}' ожидает ${userFn.argCount} арг., получено ${rawArgs.length}.`
        );
      }
      const argVals = rawArgs.map((_, i) => evalArg(i));
      const substituted = userFn.body.replace(/#(\d+)/g, (full, idxStr: string) => {
        const idx = Number(idxStr) - 1;
        if (idx >= 0 && idx < argVals.length) {
          return `(${argVals[idx]})`;
        }
        return full;
      });
      const nextFns = new Set(this.activeFns);
      nextFns.add(fnName);
      return evalInternal(substituted, this.env, this.depth + 1, this.activeVars, nextFns);
    }

    switch (fnName) {
      case 'sin': {
        requireArity(1);
        return assertFinite(Math.sin(evalArg(0) * DEG_TO_RAD), 'sin');
      }
      case 'cos': {
        requireArity(1);
        return assertFinite(Math.cos(evalArg(0) * DEG_TO_RAD), 'cos');
      }
      case 'tan': {
        requireArity(1);
        return assertFinite(Math.tan(evalArg(0) * DEG_TO_RAD), 'tan');
      }
      case 'cot': {
        requireArity(1);
        const s = Math.sin(evalArg(0) * DEG_TO_RAD);
        if (Math.abs(s) < 1e-15) throw new EvalAbort('Деление на ноль в cot.');
        return assertFinite(Math.cos(evalArg(0) * DEG_TO_RAD) / s, 'cot');
      }
      case 'sec': {
        requireArity(1);
        const c = Math.cos(evalArg(0) * DEG_TO_RAD);
        if (Math.abs(c) < 1e-15) throw new EvalAbort('Деление на ноль в sec.');
        return assertFinite(1 / c, 'sec');
      }
      case 'csc': {
        requireArity(1);
        const s = Math.sin(evalArg(0) * DEG_TO_RAD);
        if (Math.abs(s) < 1e-15) throw new EvalAbort('Деление на ноль в csc.');
        return assertFinite(1 / s, 'csc');
      }
      case 'asin': {
        requireArity(1);
        const x = evalArg(0);
        if (x < -1 || x > 1) throw new EvalAbort('Аргумент asin вне [-1, 1].');
        return assertFinite(Math.asin(x) * RAD_TO_DEG, 'asin');
      }
      case 'acos': {
        requireArity(1);
        const x = evalArg(0);
        if (x < -1 || x > 1) throw new EvalAbort('Аргумент acos вне [-1, 1].');
        return assertFinite(Math.acos(x) * RAD_TO_DEG, 'acos');
      }
      case 'atan': {
        requireArity(1);
        return assertFinite(Math.atan(evalArg(0)) * RAD_TO_DEG, 'atan');
      }
      case 'atan2': {
        requireArity(2);
        return assertFinite(Math.atan2(evalArg(0), evalArg(1)) * RAD_TO_DEG, 'atan2');
      }
      case 'veclen': {
        requireArity(2);
        return assertFinite(Math.hypot(evalArg(0), evalArg(1)), 'veclen');
      }
      case 'mod': {
        requireArity(2);
        const a = evalArg(0);
        const b = evalArg(1);
        if (b === 0) throw new EvalAbort('Деление на ноль в mod.');
        return assertFinite(a - b * Math.trunc(a / b), 'mod');
      }
      case 'Mod': {
        requireArity(2);
        const a = evalArg(0);
        const b = evalArg(1);
        if (b === 0) throw new EvalAbort('Деление на ноль в Mod.');
        const absB = Math.abs(b);
        const r = a - absB * Math.trunc(a / absB);
        return assertFinite(r < 0 ? r + absB : r, 'Mod');
      }
      case 'min': {
        if (rawArgs.length < 1) throw new EvalAbort('Функция min требует хотя бы 1 аргумент.');
        let m = evalArg(0);
        for (let i = 1; i < rawArgs.length; i++) {
          const v = evalArg(i);
          if (v < m) m = v;
        }
        return assertFinite(m, 'min');
      }
      case 'max': {
        if (rawArgs.length < 1) throw new EvalAbort('Функция max требует хотя бы 1 аргумент.');
        let m = evalArg(0);
        for (let i = 1; i < rawArgs.length; i++) {
          const v = evalArg(i);
          if (v > m) m = v;
        }
        return assertFinite(m, 'max');
      }
      case 'exp': {
        requireArity(1);
        return assertFinite(Math.exp(evalArg(0)), 'exp');
      }
      case 'ln': {
        requireArity(1);
        const x = evalArg(0);
        if (x <= 0) throw new EvalAbort('Аргумент ln должен быть > 0.');
        return assertFinite(Math.log(x), 'ln');
      }
      case 'log10': {
        requireArity(1);
        const x = evalArg(0);
        if (x <= 0) throw new EvalAbort('Аргумент log10 должен быть > 0.');
        return assertFinite(Math.log10(x), 'log10');
      }
      case 'log2': {
        requireArity(1);
        const x = evalArg(0);
        if (x <= 0) throw new EvalAbort('Аргумент log2 должен быть > 0.');
        return assertFinite(Math.log2(x), 'log2');
      }
      case 'pow': {
        requireArity(2);
        return assertFinite(Math.pow(evalArg(0), evalArg(1)), 'pow');
      }
      case 'sqrt': {
        requireArity(1);
        const x = evalArg(0);
        if (x < 0) throw new EvalAbort('Аргумент sqrt должен быть >= 0.');
        return assertFinite(Math.sqrt(x), 'sqrt');
      }
      case 'abs': {
        requireArity(1);
        return assertFinite(Math.abs(evalArg(0)), 'abs');
      }
      case 'round': {
        requireArity(1);
        return assertFinite(Math.round(evalArg(0)), 'round');
      }
      case 'floor': {
        requireArity(1);
        return assertFinite(Math.floor(evalArg(0)), 'floor');
      }
      case 'ceil': {
        requireArity(1);
        return assertFinite(Math.ceil(evalArg(0)), 'ceil');
      }
      case 'int': {
        requireArity(1);
        return assertFinite(Math.trunc(evalArg(0)), 'int');
      }
      case 'real': {
        requireArity(1);
        return assertFinite(evalArg(0), 'real');
      }
      case 'sign': {
        requireArity(1);
        const x = evalArg(0);
        return x > 0 ? 1 : x < 0 ? -1 : 0;
      }
      case 'rad': {
        requireArity(1);
        return assertFinite(evalArg(0) * DEG_TO_RAD, 'rad');
      }
      case 'deg': {
        requireArity(1);
        return assertFinite(evalArg(0) * RAD_TO_DEG, 'deg');
      }
      case 'and': {
        requireArity(2);
        return isTruthy(evalArg(0)) && isTruthy(evalArg(1)) ? 1 : 0;
      }
      case 'or': {
        requireArity(2);
        return isTruthy(evalArg(0)) || isTruthy(evalArg(1)) ? 1 : 0;
      }
      case 'not': {
        requireArity(1);
        return isTruthy(evalArg(0)) ? 0 : 1;
      }
      default:
        throw new EvalAbort(`Неизвестная функция pgfmath '${fnName}'.`);
    }
  }

  private resolveVariable(rawName: string): number {
    const norm = normalizePgfVarName(rawName);
    const isMacro = rawName.startsWith('\\');

    // Built-in constants when not shadowed by an explicit macro `\pi`/`\e`
    if (!isMacro && norm === 'pi') return Math.PI;
    if (!isMacro && norm === 'e') return Math.E;

    this.skipWs();
    if (this.peek() === '[') {
      const idx = this.parseIndexBracket();
      const arr = lookupArray(this.env, norm);
      if (arr) {
        if (idx < 0 || idx >= arr.length) {
          throw new EvalAbort(`Индекс массива '${norm}[${idx}]' вне диапазона [0..${Math.max(0, arr.length - 1)}].`);
        }
        return assertFinite(arr[idx], `${norm}[${idx}]`);
      }
      const rawVar = lookupVar(this.env, norm);
      if (typeof rawVar === 'string' && isSimpleBraceArrayLiteral(rawVar)) {
        const inner = rawVar.trim().slice(1, -1);
        const elems = splitTopLevelCommas(inner);
        if (idx < 0 || idx >= elems.length) {
          throw new EvalAbort(`Индекс массива '${norm}[${idx}]' вне диапазона [0..${Math.max(0, elems.length - 1)}].`);
        }
        return evalInternal(
          elems[idx],
          this.env,
          this.depth + 1,
          this.activeVars,
          this.activeFns
        );
      }
      throw new EvalAbort(`Переменная '${norm}' не является массивом.`);
    }

    const found = lookupVar(this.env, norm);
    if (found === undefined) {
      throw new EvalAbort(`Неизвестная переменная pgfmath '${rawName}'.`);
    }
    if (typeof found === 'number') {
      return assertFinite(found, norm);
    }
    if (this.activeVars.has(norm)) {
      throw new EvalAbort(`Обнаружена циклическая ссылка на макрос '\\${norm}'.`);
    }
    const nextActive = new Set(this.activeVars);
    nextActive.add(norm);
    return evalInternal(found, this.env, this.depth + 1, nextActive, this.activeFns);
  }

  private parsePrimary(): number {
    this.skipWs();
    if (this.pos >= this.len) {
      throw new EvalAbort('Неожиданный конец выражения pgfmath.');
    }

    const ch = this.src.charCodeAt(this.pos);

    if (ch === 40 /* '(' */) {
      this.parenDepth++;
      if (this.depth + this.parenDepth > MAX_EXPR_DEPTH) {
        throw new EvalAbort(`Превышена максимальная глубина скобок pgfmath (${MAX_EXPR_DEPTH}).`);
      }
      this.pos++;
      const sub = this.parseTernary();
      this.skipWs();
      if (this.peek() !== ')') {
        throw new EvalAbort('Незакрытая скобка "(" в выражении pgfmath.');
      }
      this.pos++;
      this.parenDepth--;
      return sub;
    }

    if (ch === 123 /* '{' */) {
      return this.evalArrayLiteralIndex(this.pos);
    }

    if (isAsciiDigit(ch) || ch === 46 /* '.' */) {
      const num = this.readNumberLiteral();
      if (num === null) {
        throw new EvalAbort(`Некорректный числовой литерал в позиции ${this.pos}.`);
      }
      return num;
    }

    if (ch === 92 /* '\\' */ || isIdentStart(ch)) {
      const ident = this.readIdent();
      if (ident === '\\') {
        throw new EvalAbort(`Некорректная escape-последовательность в позиции ${this.pos}.`);
      }
      this.skipWs();
      if (this.peek() === '(') {
        this.pos++;
        const args = this.parseArgListRaw();
        return this.evalFunctionCall(ident, args);
      }
      return this.resolveVariable(ident);
    }

    throw new EvalAbort(`Неожиданный символ '${this.src[this.pos]}' в позиции ${this.pos}.`);
  }
}

function evalInternal(
  expr: string,
  env: PgfMathEnv,
  depth: number,
  activeVars: Set<string>,
  activeFns: Set<string>
): number {
  if (depth > MAX_EXPR_DEPTH) {
    throw new EvalAbort(`Превышена максимальная глубина вычисления pgfmath (${MAX_EXPR_DEPTH}).`);
  }
  const parser = new PgfMathParser(expr, env, depth, activeVars, activeFns);
  return parser.parseAll();
}

/**
 * Evaluates a `pgfmath` expression safely without `eval` or `new Function`.
 */
export function evalPgfMath(expr: string, env: PgfMathEnv = { vars: {} }): PgfMathEvalResult {
  try {
    const value = evalInternal(expr, env, 0, new Set(), new Set());
    return { ok: true, value };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Ошибка вычисления pgfmath.',
    };
  }
}

function readControlWordOrBraceVar(
  src: string,
  pos: number,
  len: number
): { name: string; end: number } | null {
  let p = skipWsAndComments(src, pos, len);
  if (p >= len) return null;
  if (src.charCodeAt(p) === 123 /* '{' */) {
    const close = findMatchingBrace(src, p, len);
    if (close === -1) return null;
    const inner = src.slice(p + 1, close - 1).trim();
    if (!inner) return null;
    return { name: normalizePgfVarName(inner), end: close };
  }
  if (src.charCodeAt(p) === 92 /* '\\' */) {
    p++;
    const start = p;
    while (p < len && isIdentPart(src.charCodeAt(p))) p++;
    if (p === start) return null;
    return { name: src.slice(start, p), end: p };
  }
  return null;
}

function readBraceGroup(
  src: string,
  pos: number,
  len: number
): { content: string; raw: string; end: number } | null {
  const p = skipWsAndComments(src, pos, len);
  if (p >= len || src.charCodeAt(p) !== 123 /* '{' */) return null;
  const close = findMatchingBrace(src, p, len);
  if (close === -1) return null;
  return {
    content: src.slice(p + 1, close - 1),
    raw: src.slice(p, close),
    end: close,
  };
}

/**
 * Extracts `\pgfmathsetmacro`, `\pgfmathtruncatemacro`, `\pgfmathdeclarefunction`,
 * and simple `\def\var{num}` definitions from TeX source (ignoring comments & verbatim blocks).
 */
export function extractPgfMathEnvFromSource(source: string): PgfMathEnv {
  const clean = stripTexComments(source);
  const env: PgfMathEnv = { vars: {}, arrays: {}, functions: {} };
  const len = clean.length;
  let pos = 0;

  while (pos < len) {
    if (clean.charCodeAt(pos) !== 92 /* '\\' */) {
      pos++;
      continue;
    }
    const cwStart = pos;
    pos++;
    while (pos < len && isAsciiLetter(clean.charCodeAt(pos))) pos++;
    const cmd = clean.slice(cwStart, pos);

    if (cmd === '\\pgfmathsetmacro' || cmd === '\\pgfmathtruncatemacro') {
      const target = readControlWordOrBraceVar(clean, pos, len);
      if (!target) continue;
      const body = readBraceGroup(clean, target.end, len);
      if (!body) continue;
      const exprText = body.content.trim();
      const evaluated = evalPgfMath(exprText, env);
      if (evaluated.ok) {
        env.vars[target.name] =
          cmd === '\\pgfmathtruncatemacro' ? Math.trunc(evaluated.value) : evaluated.value;
      } else if (exprText.includes(',')) {
        // Store array literal raw so `\var[i]` works (handle optional outer braces).
        const unwrapped = isSimpleBraceArrayLiteral(exprText)
          ? exprText.slice(1, -1).trim()
          : exprText;
        env.vars[target.name] = `{${unwrapped}}`;
        const parts = splitTopLevelCommas(unwrapped);
        const nums: number[] = [];
        let allNums = parts.length > 0;
        for (let i = 0; i < parts.length; i++) {
          const item = evalPgfMath(parts[i], env);
          if (item.ok) nums.push(item.value);
          else {
            allNums = false;
            break;
          }
        }
        if (allNums && env.arrays) {
          env.arrays[target.name] = nums;
        }
      } else {
        // Preserve raw expression for lazy resolution (e.g. forward refs / symbolic exprs).
        env.vars[target.name] = exprText;
      }
      pos = body.end;
      continue;
    }

    if (cmd === '\\pgfmathdeclarefunction') {
      const nameGroup = readBraceGroup(clean, pos, len);
      if (!nameGroup) continue;
      const countGroup = readBraceGroup(clean, nameGroup.end, len);
      if (!countGroup) continue;
      const bodyGroup = readBraceGroup(clean, countGroup.end, len);
      if (!bodyGroup) continue;
      const argCount = Math.trunc(Number(countGroup.content.trim()));
      if (Number.isInteger(argCount) && argCount >= 0 && argCount <= 9) {
        let fnBody = bodyGroup.content.trim();
        const parseMatch = /^\\pgfmathparse\s*\{([\s\S]*)\}$/.exec(fnBody);
        if (parseMatch) {
          fnBody = parseMatch[1].trim();
        }
        if (env.functions) {
          env.functions[normalizePgfVarName(nameGroup.content)] = {
            argCount,
            body: fnBody,
          };
        }
      }
      pos = bodyGroup.end;
      continue;
    }

    if (cmd === '\\def') {
      const target = readControlWordOrBraceVar(clean, pos, len);
      if (!target) continue;
      const afterName = skipWsAndComments(clean, target.end, len);
      // Skip parameterized `\def\foo#1{...}` definitions.
      if (afterName >= len || clean.charCodeAt(afterName) !== 123 /* '{' */) {
        continue;
      }
      const body = readBraceGroup(clean, afterName, len);
      if (!body) continue;
      const exprText = body.content.trim();
      const evaluated = evalPgfMath(exprText, env);
      if (evaluated.ok) {
        env.vars[target.name] = evaluated.value;
      } else if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|pt|bp|in)?$/.test(exprText)) {
        const parsed = evalPgfMath(exprText, env);
        if (parsed.ok) env.vars[target.name] = parsed.value;
      }
      pos = body.end;
      continue;
    }
  }

  return env;
}
