/**
 * Wave TS-3: Safe, bounded `\tikzmath{...}` interpreter and surgical source patcher.
 *
 * Supports:
 * - Declarations: `real \x, \y;`, `int \n;`, `coordinate \p;`
 * - Assignments: `\x = expr;` (respecting `int` truncation and `coordinate` pairs)
 * - Functions: `function \f(\a, \b) { return expr; };` (registered in `PgfMathEnv`)
 * - Conditionals: `if cond then { ... } else { ... };`
 * - Bounded loops: `for \i in {0,0.5,...,2} { ... };` (capped at `MAX_FOR_STEPS = 1000`)
 * - Surgical single-variable patch: `planPatchTikzMathVar(source, varName, nextExpr)`
 *   returning an atomic, undo-exact `MultiSpanPatchResult`.
 */

import {
  computeLineStarts,
  detectClassCToken,
  findMatchingBrace,
  findMatchingParen,
  isAsciiDigit,
  isAsciiLetter,
  isWhitespaceCode,
  makeCharSpan,
  skipLineComment,
} from './lexer';
import type { CharSpan, TikzStatement } from './model';
import { applyMultiSpanCheckedPatch } from './multiSpanPatch';
import type { MultiSpanPatchResult } from './multiSpanPatch';
import { parseTikzCst } from './parser';
import {
  MAX_EXPR_DEPTH,
  clonePgfMathEnv,
  evalPgfMath,
  normalizePgfVarName,
  splitTopLevelCommas,
} from './pgfMathEvaluator';
import type { PgfMathEnv } from './pgfMathEvaluator';

export const MAX_FOR_STEPS = 1000;

export type TikzMathVarKind = 'real' | 'int' | 'coordinate';

export interface TikzMathAssignment {
  /** Normalized variable name (without leading `\`). */
  name: string;
  /** Raw token text as written (e.g. `\r`). */
  rawName: string;
  kind: TikzMathVarKind;
  exprRaw: string;
  value?: number;
  coordValue?: { x: number; y: number };
  exprSpan: CharSpan;
  stmtSpan: CharSpan;
  /** `true` when executed inside a loop body or branch (not unambiguous top-level). */
  inControlFlow: boolean;
  isEvaluated: boolean;
  error?: string;
}

export interface TikzMathFunctionDef {
  name: string;
  params: string[];
  body: string;
  span: CharSpan;
}

export interface TikzMathEvalResult {
  vars: Record<string, number>;
  coords: Record<string, { x: number; y: number }>;
  declarations: Record<string, TikzMathVarKind>;
  functions: TikzMathFunctionDef[];
  assignments: TikzMathAssignment[];
  env: PgfMathEnv;
  warnings: string[];
  truncated: boolean;
  stepsExecuted: number;
  error?: string;
}

interface RangeExpansionResult {
  values: string[];
  truncated: boolean;
}

function isIdentPart(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    isAsciiDigit(code) ||
    code === 95 /* '_' */ ||
    code === 64 /* '@' */
  );
}

/** Expands a TikZ `for` / `\foreach` arithmetic list like `0,0.5,...,2` or `1,...,5`. */
export function expandNumericOrItemList(
  rawList: string,
  env: PgfMathEnv,
  maxItems: number
): RangeExpansionResult {
  const tokens = splitTopLevelCommas(rawList.trim());
  const out: string[] = [];
  let truncated = false;

  const pushItem = (val: string): boolean => {
    if (out.length >= maxItems) {
      truncated = true;
      return false;
    }
    out.push(val);
    return true;
  };

  for (let i = 0; i < tokens.length; i++) {
    if (truncated) break;
    const tok = tokens[i];
    if (!tok) continue;

    if (tok === '...') {
      if (i === 0 || i + 1 >= tokens.length) {
        continue;
      }
      const endRes = evalPgfMath(tokens[i + 1], env);
      const prevStr = out.length > 0 ? out[out.length - 1] : undefined;
      const prevRes = prevStr !== undefined ? evalPgfMath(prevStr, env) : null;
      if (!endRes.ok || !prevRes || !prevRes.ok) {
        // Non-numeric range: keep literal ellipsis skipped safely.
        i++;
        continue;
      }
      const endVal = endRes.value;
      const lastVal = prevRes.value;
      let step: number;
      if (out.length >= 2) {
        const prev2Res = evalPgfMath(out[out.length - 2], env);
        if (prev2Res.ok && Math.abs(lastVal - prev2Res.value) > 1e-12) {
          step = lastVal - prev2Res.value;
        } else {
          step = endVal >= lastVal ? 1 : -1;
        }
      } else {
        step = endVal >= lastVal ? 1 : -1;
      }

      if (Math.abs(step) <= 1e-12) {
        i++;
        continue;
      }

      const forward = step > 0;
      const eps = Math.max(1e-9, Math.abs(step) * 1e-7);
      let nextVal = lastVal + step;
      let guard = 0;
      while (guard <= maxItems + 1) {
        if (forward ? nextVal > endVal + eps : nextVal < endVal - eps) break;
        const formatted = formatCompactNum(nextVal);
        if (!pushItem(formatted)) break;
        nextVal += step;
        guard++;
      }
      if (guard > maxItems + 1) {
        truncated = true;
      }
      i++; // consume end token
      continue;
    }

    // Try evaluating numeric tokens with `env`, fall back to literal string for non-math items.
    const trimmed = tok.trim();
    const numeric =
      !/^[^0-9+\-.(]/.test(trimmed) ||
      trimmed.startsWith('\\') ||
      trimmed.startsWith('(')
        ? evalPgfMath(trimmed, env)
        : null;
    if (numeric && numeric.ok) {
      pushItem(formatCompactNum(numeric.value));
    } else {
      pushItem(trimmed);
    }
  }

  return { values: out, truncated };
}

function formatCompactNum(v: number): string {
  const clean = Math.abs(v) < 1e-12 ? 0 : v;
  if (Number.isInteger(clean)) return String(clean);
  return Number(clean.toFixed(8)).toString();
}

function evalSimpleCoordinate(
  exprRaw: string,
  env: PgfMathEnv,
  coords: Record<string, { x: number; y: number }>
): { x: number; y: number } | null {
  let s = exprRaw.trim();
  if (s.startsWith('{') && s.endsWith('}') && findMatchingBrace(s, 0, s.length) === s.length) {
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith('(') && s.endsWith(')') && findMatchingParen(s, 0, s.length) === s.length) {
    const inner = s.slice(1, -1).trim();
    // Named coordinate reference
    if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(inner) && coords[inner]) {
      return { ...coords[inner] };
    }
    // Polar `(angle:radius)`
    let depth = 0;
    let colon = -1;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner.charCodeAt(i);
      if (ch === 40 || ch === 123 || ch === 91) depth++;
      else if (ch === 41 || ch === 125 || ch === 93) {
        if (depth > 0) depth--;
      } else if (ch === 58 /* ':' */ && depth === 0) {
        colon = i;
        break;
      }
    }
    if (colon !== -1) {
      const ang = evalPgfMath(inner.slice(0, colon), env);
      const rad = evalPgfMath(inner.slice(colon + 1), env);
      if (ang.ok && rad.ok) {
        const theta = (ang.value * Math.PI) / 180;
        return {
          x: Math.abs(rad.value * Math.cos(theta)) < 1e-12 ? 0 : rad.value * Math.cos(theta),
          y: Math.abs(rad.value * Math.sin(theta)) < 1e-12 ? 0 : rad.value * Math.sin(theta),
        };
      }
    }
    // Cartesian `(x, y)`
    const parts = splitTopLevelCommas(inner);
    if (parts.length === 2) {
      const xRes = evalPgfMath(parts[0], env);
      const yRes = evalPgfMath(parts[1], env);
      if (xRes.ok && yRes.ok) {
        return { x: xRes.value, y: yRes.value };
      }
    }
  }
  const refNorm = normalizePgfVarName(s);
  if (coords[refNorm]) {
    return { ...coords[refNorm] };
  }
  return null;
}

function unwrapTikzMathBlock(raw: string): { inner: string; innerOffset: number } {
  const len = raw.length;
  let p = 0;
  while (p < len) {
    const ch = raw.charCodeAt(p);
    if (isWhitespaceCode(ch)) p++;
    else if (ch === 37 /* '%' */) p = skipLineComment(raw, p, len);
    else break;
  }
  if (raw.startsWith('\\tikzmath', p)) {
    p += '\\tikzmath'.length;
    while (p < len) {
      const ch = raw.charCodeAt(p);
      if (isWhitespaceCode(ch)) p++;
      else if (ch === 37) p = skipLineComment(raw, p, len);
      else break;
    }
    if (p < len && raw.charCodeAt(p) === 123 /* '{' */) {
      const close = findMatchingBrace(raw, p, len);
      if (close !== -1) {
        return { inner: raw.slice(p + 1, close - 1), innerOffset: p + 1 };
      }
    }
  }
  if (p < len && raw.charCodeAt(p) === 123 /* '{' */) {
    const close = findMatchingBrace(raw, p, len);
    if (close !== -1) {
      let tail = close;
      while (tail < len && isWhitespaceCode(raw.charCodeAt(tail))) tail++;
      if (tail === len) {
        return { inner: raw.slice(p + 1, close - 1), innerOffset: p + 1 };
      }
    }
  }
  return { inner: raw, innerOffset: 0 };
}

class TikzMathRunner {
  private readonly lineStarts: number[];
  private readonly baseOffset: number;
  readonly env: PgfMathEnv;
  readonly vars: Record<string, number> = {};
  readonly coords: Record<string, { x: number; y: number }> = {};
  readonly declarations: Record<string, TikzMathVarKind> = {};
  readonly functions: TikzMathFunctionDef[] = [];
  readonly assignments: TikzMathAssignment[] = [];
  readonly warnings: string[] = [];
  truncated = false;
  stepsExecuted = 0;

  constructor(blockTextForLines: string, baseOffset: number, baseEnv?: PgfMathEnv) {
    this.lineStarts = computeLineStarts(blockTextForLines);
    this.baseOffset = baseOffset;
    this.env = clonePgfMathEnv(baseEnv);
    if (!this.env.functions) this.env.functions = {};
    // Seed numeric vars view from caller env
    for (const [k, v] of Object.entries(this.env.vars)) {
      if (typeof v === 'number') {
        this.vars[normalizePgfVarName(k)] = v;
      }
    }
  }

  private span(localStart: number, localEnd: number): CharSpan {
    const rel = makeCharSpan(this.lineStarts, localStart, localEnd);
    return {
      start: this.baseOffset + rel.start,
      end: this.baseOffset + rel.end,
      lineStart: rel.lineStart,
      lineEnd: rel.lineEnd,
    };
  }

  private skipWs(src: string, pos: number, end: number): number {
    let p = pos;
    while (p < end) {
      const ch = src.charCodeAt(p);
      if (isWhitespaceCode(ch)) p++;
      else if (ch === 37 /* '%' */) p = skipLineComment(src, p, end);
      else break;
    }
    return p;
  }

  private readWord(src: string, pos: number, end: number): { word: string; end: number } | null {
    let p = this.skipWs(src, pos, end);
    const start = p;
    if (p < end && src.charCodeAt(p) === 92 /* '\\' */) {
      p++;
    }
    while (p < end && isIdentPart(src.charCodeAt(p))) p++;
    if (p === start || (src.charCodeAt(start) === 92 && p === start + 1)) return null;
    return { word: src.slice(start, p), end: p };
  }

  private findStmtSemicolon(src: string, pos: number, end: number): number {
    let brace = 0;
    let paren = 0;
    let bracket = 0;
    let p = pos;
    while (p < end) {
      const ch = src.charCodeAt(p);
      if (ch === 37 /* '%' */) {
        p = skipLineComment(src, p, end);
        continue;
      }
      if (ch === 92 /* '\\' */) {
        p += 2;
        continue;
      }
      if (ch === 123) brace++;
      else if (ch === 125 && brace > 0) brace--;
      else if (ch === 40) paren++;
      else if (ch === 41 && paren > 0) paren--;
      else if (ch === 91) bracket++;
      else if (ch === 93 && bracket > 0) bracket--;
      else if (ch === 59 /* ';' */ && brace === 0 && paren === 0 && bracket === 0) {
        return p;
      }
      p++;
    }
    return -1;
  }

  private registerFunction(
    rawName: string,
    params: string[],
    rawBody: string,
    span: CharSpan
  ): void {
    const fnName = normalizePgfVarName(rawName);
    let exprBody = rawBody.trim();
    const retMatch = /\breturn\s+([\s\S]*?)\s*;?\s*$/.exec(exprBody);
    if (retMatch) {
      exprBody = retMatch[1].trim();
    }
    // Rewrite parameter occurrences (`\a` or `a`) into `#1`, `#2`, ...
    let pgfBody = exprBody;
    for (let i = 0; i < params.length; i++) {
      const pNorm = normalizePgfVarName(params[i]);
      if (!pNorm) continue;
      const escaped = pNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const placeholder = `#${i + 1}`;
      pgfBody = pgfBody.replace(new RegExp(`\\\\${escaped}(?![A-Za-z0-9_@])`, 'g'), placeholder);
      pgfBody = pgfBody.replace(
        new RegExp(`(?<![A-Za-z0-9_@\\\\])${escaped}(?![A-Za-z0-9_@])`, 'g'),
        placeholder
      );
    }
    this.functions.push({ name: fnName, params, body: exprBody, span });
    if (this.env.functions) {
      this.env.functions[fnName] = { argCount: params.length, body: pgfBody };
    }
  }

  private evalAssignment(
    rawName: string,
    exprRaw: string,
    exprStart: number,
    exprEnd: number,
    stmtStart: number,
    stmtEnd: number,
    inControlFlow: boolean
  ): void {
    const norm = normalizePgfVarName(rawName);
    const kind: TikzMathVarKind = this.declarations[norm] ?? 'real';
    const record: TikzMathAssignment = {
      name: norm,
      rawName,
      kind,
      exprRaw,
      exprSpan: this.span(exprStart, exprEnd),
      stmtSpan: this.span(stmtStart, stmtEnd),
      inControlFlow,
      isEvaluated: false,
    };

    if (kind === 'coordinate') {
      const pt = evalSimpleCoordinate(exprRaw, this.env, this.coords);
      if (pt) {
        this.coords[norm] = pt;
        record.coordValue = pt;
        record.isEvaluated = true;
      } else {
        record.error = `Не удалось вычислить координату '${exprRaw}'.`;
      }
      this.assignments.push(record);
      return;
    }

    const res = evalPgfMath(exprRaw, this.env);
    if (res.ok) {
      const finalVal = kind === 'int' ? Math.trunc(res.value) : res.value;
      this.vars[norm] = finalVal;
      this.env.vars[norm] = finalVal;
      record.value = finalVal;
      record.isEvaluated = true;
    } else {
      // Check if it looks like a coordinate pair even without explicit `coordinate` declaration
      const pt = evalSimpleCoordinate(exprRaw, this.env, this.coords);
      if (pt) {
        this.coords[norm] = pt;
        record.coordValue = pt;
        record.isEvaluated = true;
      } else {
        record.error = res.error;
      }
    }
    this.assignments.push(record);
  }

  runBlock(
    src: string,
    start: number,
    end: number,
    inControlFlow: boolean,
    depth: number
  ): void {
    if (depth > MAX_EXPR_DEPTH) {
      this.warnings.push(`Превышена максимальная глубина вложенности \\tikzmath (${MAX_EXPR_DEPTH}).`);
      this.truncated = true;
      return;
    }

    let p = start;
    while (p < end && !this.truncated) {
      p = this.skipWs(src, p, end);
      if (p >= end) break;
      if (src.charCodeAt(p) === 59 /* ';' */) {
        p++;
        continue;
      }

      if (++this.stepsExecuted > MAX_FOR_STEPS * 4) {
        this.truncated = true;
        this.warnings.push(`Выполнение \\tikzmath прервано по лимиту шагов.`);
        return;
      }

      const stmtStart = p;
      const head = this.readWord(src, p, end);
      if (!head) {
        p++;
        continue;
      }

      // 1. Type declarations: `real \x, \y;` / `int \n;` / `coordinate \p;`
      if (head.word === 'real' || head.word === 'int' || head.word === 'coordinate') {
        const declKind: TikzMathVarKind = head.word;
        const semi = this.findStmtSemicolon(src, head.end, end);
        const listEnd = semi === -1 ? end : semi;
        const items = splitTopLevelCommas(src.slice(head.end, listEnd));
        let declCursor = head.end;
        for (let i = 0; i < items.length; i++) {
          const item = items[i].trim();
          if (!item) continue;
          const eqIdx = item.indexOf('=');
          if (eqIdx !== -1) {
            const nameRaw = item.slice(0, eqIdx).trim();
            const exprRaw = item.slice(eqIdx + 1).trim();
            const norm = normalizePgfVarName(nameRaw);
            this.declarations[norm] = declKind;
            const localNamePos = src.indexOf(nameRaw, declCursor);
            const localEqPos =
              localNamePos !== -1 ? src.indexOf('=', localNamePos + nameRaw.length) : -1;
            const localExprStart =
              localEqPos !== -1 ? this.skipWs(src, localEqPos + 1, listEnd) : declCursor;
            const localExprEnd = Math.min(listEnd, localExprStart + exprRaw.length);
            declCursor = localExprEnd;
            this.evalAssignment(
              nameRaw,
              exprRaw,
              localExprStart,
              localExprEnd,
              stmtStart,
              semi === -1 ? listEnd : semi + 1,
              inControlFlow
            );
          } else {
            const norm = normalizePgfVarName(item);
            if (norm) this.declarations[norm] = declKind;
            const localNamePos = src.indexOf(item, declCursor);
            if (localNamePos !== -1) declCursor = localNamePos + item.length;
          }
        }
        p = semi === -1 ? end : semi + 1;
        continue;
      }

      // 2. Function declaration: `function \f(\a, \b) { return ...; };`
      if (head.word === 'function') {
        const fnWord = this.readWord(src, head.end, end);
        if (!fnWord) {
          p = head.end;
          continue;
        }
        let cursor = this.skipWs(src, fnWord.end, end);
        let params: string[] = [];
        if (cursor < end && src.charCodeAt(cursor) === 40 /* '(' */) {
          const closeParen = findMatchingParen(src, cursor, end);
          if (closeParen !== -1) {
            params = splitTopLevelCommas(src.slice(cursor + 1, closeParen - 1)).filter(Boolean);
            cursor = this.skipWs(src, closeParen, end);
          }
        }
        if (cursor < end && src.charCodeAt(cursor) === 123 /* '{' */) {
          const closeBrace = findMatchingBrace(src, cursor, end);
          if (closeBrace !== -1) {
            const bodyRaw = src.slice(cursor + 1, closeBrace - 1);
            let after = this.skipWs(src, closeBrace, end);
            if (after < end && src.charCodeAt(after) === 59 /* ';' */) after++;
            this.registerFunction(fnWord.word, params, bodyRaw, this.span(stmtStart, after));
            p = after;
            continue;
          }
        }
        p = head.end;
        continue;
      }

      // 3. Conditional: `if cond then { ... } else { ... };`
      if (head.word === 'if') {
        const thenIdx = src.indexOf('then', head.end);
        if (thenIdx === -1 || thenIdx > end) {
          p = head.end;
          continue;
        }
        const condRaw = src.slice(head.end, thenIdx).trim();
        const condRes = evalPgfMath(condRaw, this.env);
        let cursor = this.skipWs(src, thenIdx + 4, end);
        let thenStart = cursor;
        let thenEnd = cursor;
        if (cursor < end && src.charCodeAt(cursor) === 123 /* '{' */) {
          const close = findMatchingBrace(src, cursor, end);
          if (close === -1) break;
          thenStart = cursor + 1;
          thenEnd = close - 1;
          cursor = this.skipWs(src, close, end);
        } else {
          const semi = this.findStmtSemicolon(src, cursor, end);
          if (semi === -1) break;
          thenStart = cursor;
          thenEnd = semi + 1;
          cursor = this.skipWs(src, semi + 1, end);
        }

        let elseStart = -1;
        let elseEnd = -1;
        if (src.startsWith('else', cursor) && !isIdentPart(src.charCodeAt(cursor + 4) || 0)) {
          cursor = this.skipWs(src, cursor + 4, end);
          if (cursor < end && src.charCodeAt(cursor) === 123 /* '{' */) {
            const close = findMatchingBrace(src, cursor, end);
            if (close !== -1) {
              elseStart = cursor + 1;
              elseEnd = close - 1;
              cursor = this.skipWs(src, close, end);
            }
          } else {
            const semi = this.findStmtSemicolon(src, cursor, end);
            if (semi !== -1) {
              elseStart = cursor;
              elseEnd = semi + 1;
              cursor = this.skipWs(src, semi + 1, end);
            }
          }
        }
        if (cursor < end && src.charCodeAt(cursor) === 59 /* ';' */) cursor++;

        if (condRes.ok) {
          if (condRes.value !== 0) {
            this.runBlock(src, thenStart, thenEnd, true, depth + 1);
          } else if (elseStart !== -1) {
            this.runBlock(src, elseStart, elseEnd, true, depth + 1);
          }
        } else {
          this.warnings.push(`Не удалось вычислить условие if (${condRaw}): ${condRes.error}`);
        }
        p = cursor;
        continue;
      }

      // 4. Bounded `for \i in {list} { body };`
      if (head.word === 'for') {
        const iterVar = this.readWord(src, head.end, end);
        if (!iterVar) {
          p = head.end;
          continue;
        }
        const inWord = this.readWord(src, iterVar.end, end);
        if (!inWord || inWord.word !== 'in') {
          p = iterVar.end;
          continue;
        }
        let cursor = this.skipWs(src, inWord.end, end);
        if (cursor >= end || src.charCodeAt(cursor) !== 123 /* '{' */) {
          p = cursor;
          continue;
        }
        const listClose = findMatchingBrace(src, cursor, end);
        if (listClose === -1) break;
        const rawList = src.slice(cursor + 1, listClose - 1);
        cursor = this.skipWs(src, listClose, end);
        if (cursor >= end || src.charCodeAt(cursor) !== 123 /* '{' */) {
          p = cursor;
          continue;
        }
        const bodyClose = findMatchingBrace(src, cursor, end);
        if (bodyClose === -1) break;
        const bodyStart = cursor + 1;
        const bodyEnd = bodyClose - 1;
        let after = this.skipWs(src, bodyClose, end);
        if (after < end && src.charCodeAt(after) === 59 /* ';' */) after++;

        const expanded = expandNumericOrItemList(rawList, this.env, MAX_FOR_STEPS);
        const listTruncated = expanded.truncated;
        if (listTruncated) {
          this.warnings.push(
            `Цикл for \\${normalizePgfVarName(iterVar.word)} усечён до MAX_FOR_STEPS=${MAX_FOR_STEPS}.`
          );
        }
        const iterNorm = normalizePgfVarName(iterVar.word);
        for (let i = 0; i < expanded.values.length; i++) {
          if (i >= MAX_FOR_STEPS) {
            this.truncated = true;
            break;
          }
          const rawItem = expanded.values[i];
          const numRes = evalPgfMath(rawItem, this.env);
          if (numRes.ok) {
            this.vars[iterNorm] = numRes.value;
            this.env.vars[iterNorm] = numRes.value;
          } else {
            this.env.vars[iterNorm] = rawItem;
          }
          this.runBlock(src, bodyStart, bodyEnd, true, depth + 1);
          if (this.truncated) break;
        }
        if (listTruncated) {
          this.truncated = true;
        }
        p = after;
        continue;
      }

      // 5. Assignment `\x = expr;`
      const afterVar = this.skipWs(src, head.end, end);
      if (afterVar < end && src.charCodeAt(afterVar) === 61 /* '=' */) {
        const semi = this.findStmtSemicolon(src, afterVar + 1, end);
        const exprLimit = semi === -1 ? end : semi;
        let exprStart = this.skipWs(src, afterVar + 1, exprLimit);
        let exprEnd = exprLimit;
        while (exprEnd > exprStart && isWhitespaceCode(src.charCodeAt(exprEnd - 1))) {
          exprEnd--;
        }
        const exprRaw = src.slice(exprStart, exprEnd);
        const stmtEnd = semi === -1 ? exprLimit : semi + 1;
        this.evalAssignment(head.word, exprRaw, exprStart, exprEnd, stmtStart, stmtEnd, inControlFlow);
        p = stmtEnd;
        continue;
      }

      // Unknown statement: skip to next semicolon safely.
      const semi = this.findStmtSemicolon(src, head.end, end);
      p = semi === -1 ? end : semi + 1;
    }
  }
}

/**
 * Parses and evaluates a `\tikzmath{...}` block (or raw body text) safely without `eval`.
 * All returned `CharSpan`s are anchored to `baseOffset` in UTF-16 code units.
 */
export function inspectAndEvalTikzMath(
  blockSrc: string,
  baseOffset = 0,
  env?: PgfMathEnv
): TikzMathEvalResult {
  const { inner, innerOffset } = unwrapTikzMathBlock(blockSrc);
  const runner = new TikzMathRunner(blockSrc, baseOffset, env);
  runner.runBlock(blockSrc, innerOffset, innerOffset + inner.length, false, 0);
  return {
    vars: runner.vars,
    coords: runner.coords,
    declarations: runner.declarations,
    functions: runner.functions,
    assignments: runner.assignments,
    env: runner.env,
    warnings: runner.warnings,
    truncated: runner.truncated,
    stepsExecuted: runner.stepsExecuted,
  };
}

function validateSafeExprReplacement(expr: string): string | null {
  const trimmed = expr.trim();
  if (!trimmed) return 'Новое выражение для \\tikzmath не может быть пустым.';
  if (trimmed.includes('\r') || trimmed.includes('\n')) {
    return 'Новое выражение не должно содержать переводы строк.';
  }
  if (trimmed.includes(';')) {
    return 'Новое выражение не должно содержать ";".';
  }
  const classC = detectClassCToken(trimmed, 0, trimmed.length);
  if (classC) {
    return `Отклонена небезопасная команда ${classC} в выражении \\tikzmath.`;
  }
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed.charCodeAt(i);
    if (ch === 92 /* '\\' */) {
      i++;
      continue;
    }
    if (ch === 37 /* '%' */) {
      return 'Новое выражение не должно содержать неэкранированный комментарий %.';
    }
    if (ch === 123) brace++;
    else if (ch === 125) {
      if (brace === 0) return 'Несбалансированная "}" в выражении.';
      brace--;
    } else if (ch === 40) paren++;
    else if (ch === 41) {
      if (paren === 0) return 'Несбалансированная ")" в выражении.';
      paren--;
    } else if (ch === 91) bracket++;
    else if (ch === 93) {
      if (bracket === 0) return 'Несбалансированная "]" в выражении.';
      bracket--;
    }
  }
  if (brace !== 0 || paren !== 0 || bracket !== 0) {
    return 'Несбалансированные скобки в новом выражении \\tikzmath.';
  }
  return null;
}

/**
 * Surgically patches the RHS expression of a variable assignment inside `\tikzmath{...}`
 * using `applyMultiSpanCheckedPatch` so untouched bytes, comments, and CRLF are preserved
 * and 1× Undo restores the exact SHA-256 original source.
 */
export function planPatchTikzMathVar(
  source: string,
  varName: string,
  nextExpr: string,
  expectedDigest?: string
): MultiSpanPatchResult {
  const fail = (errorRu: string): MultiSpanPatchResult => {
    const res = applyMultiSpanCheckedPatch(source, [], expectedDigest);
    return { ...res, ok: false, errorRu };
  };

  const exprErr = validateSafeExprReplacement(nextExpr);
  if (exprErr) return fail(exprErr);

  const targetNorm = normalizePgfVarName(varName);
  if (!targetNorm) return fail('Не указано имя переменной \\tikzmath.');

  const doc = parseTikzCst(source);
  const matches: TikzMathAssignment[] = [];

  const collectFromStmts = (stmts: readonly TikzStatement[]): void => {
    for (let i = 0; i < stmts.length; i++) {
      const st = stmts[i];
      if (st.kind === 'tikzmath') {
        const block = source.slice(st.span.start, st.span.end);
        const evalRes = inspectAndEvalTikzMath(block, st.span.start);
        for (let j = 0; j < evalRes.assignments.length; j++) {
          const a = evalRes.assignments[j];
          if (a.name === targetNorm) matches.push(a);
        }
      }
      if (st.children.length > 0) collectFromStmts(st.children);
    }
  };

  for (let i = 0; i < doc.pictures.length; i++) {
    collectFromStmts(doc.pictures[i].statements);
  }

  if (matches.length === 0) {
    return fail(`Присваивание переменной '\\${targetNorm}' не найдено в блоках \\tikzmath.`);
  }

  const topLevel = matches.filter((m) => !m.inControlFlow);
  const candidates = topLevel.length > 0 ? topLevel : matches;
  if (candidates.length > 1) {
    return fail(
      `Переменная '\\${targetNorm}' присваивается несколько раз (${candidates.length}); патч неоднозначен.`
    );
  }

  const chosen = candidates[0];
  return applyMultiSpanCheckedPatch(
    source,
    [
      {
        startOffset: chosen.exprSpan.start,
        endOffset: chosen.exprSpan.end,
        replacement: nextExpr.trim(),
        expectedText: source.slice(chosen.exprSpan.start, chosen.exprSpan.end),
        lineEndingPolicy: 'document',
        descriptionRu: `Патч переменной \\tikzmath \\${targetNorm}`,
      },
    ],
    expectedDigest
  );
}
