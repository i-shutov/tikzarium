/**
 * Wave TS-3: Read-only ghost preview generator for TikZ `\foreach` loops.
 *
 * Supports:
 * - Multi-variable tuples: `\foreach \x/\y in {0/red, 1/blue}`
 * - Arithmetic ranges: `0,0.5,...,2`, `1,...,5`, `5,4,...,1` (reusing `expandNumericOrItemList`)
 * - Options: `count=\i [from n]`, `evaluate=\x as \rad using <expr>`,
 *   `remember=\x as \last [(initially <val>)]`
 * - Hard cap at `MAX_FOREACH_PREVIEW = 256` ghost entries
 * - Strictly read-only: NEVER unrolls `.tex` source; every ghost entry references `templateSpan`.
 */

import {
  computeLineStarts,
  findMatchingBrace,
  findMatchingBracket,
  isAsciiDigit,
  isAsciiLetter,
  isWhitespaceCode,
  makeCharSpan,
  skipLineComment,
} from './lexer';
import type { CharSpan } from './model';
import {
  clonePgfMathEnv,
  evalPgfMath,
  normalizePgfVarName,
  splitTopLevelCommas,
} from './pgfMathEvaluator';
import type { PgfMathEnv } from './pgfMathEvaluator';
import { parsePgfKeysAst, stripOuterBraces } from './pgfkeysCascade';
import { expandNumericOrItemList } from './tikzMathInterpreter';

export const MAX_FOREACH_PREVIEW = 256;

export interface ForeachEvaluateSpec {
  sourceVar: string;
  targetVar: string;
  expr: string;
}

export interface ForeachRememberSpec {
  sourceVar: string;
  targetVar: string;
  initial?: string;
}

export interface ForeachGhostEntry {
  /** 0-based iteration index. */
  index: number;
  /** 1-based (or `from`-adjusted) TikZ `count` value. */
  count: number;
  /** String values of all bound variables keyed by `\name`. */
  vars: Record<string, string>;
  /** Numeric values for variables that evaluated as numbers (keyed by normalized `name`). */
  numericVars: Record<string, number>;
  /** Ghost preview entries are strictly read-only and never written into `.tex`. */
  readOnly: true;
  /** Source span pointing back to the original `\foreach` template statement. */
  templateSpan?: CharSpan;
  /** Substituted preview body for canvas overlay rendering only. */
  bodyPreview: string;
}

export interface ForeachPreviewResult {
  ok: boolean;
  variables: string[];
  countVar?: string;
  countStart: number;
  evaluateSpecs: ForeachEvaluateSpec[];
  rememberSpecs: ForeachRememberSpec[];
  rawList: string;
  bodyRaw: string;
  templateSpan?: CharSpan;
  entries: ForeachGhostEntry[];
  totalGenerated: number;
  truncated: boolean;
  warning?: string;
  error?: string;
}

function isIdentPart(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    isAsciiDigit(code) ||
    code === 95 /* '_' */ ||
    code === 64 /* '@' */
  );
}

function skipWs(src: string, pos: number, end: number): number {
  let p = pos;
  while (p < end) {
    const ch = src.charCodeAt(p);
    if (isWhitespaceCode(ch)) p++;
    else if (ch === 37 /* '%' */) p = skipLineComment(src, p, end);
    else break;
  }
  return p;
}

function readSlashVarList(src: string, pos: number, end: number): { vars: string[]; end: number } | null {
  const vars: string[] = [];
  let p = skipWs(src, pos, end);
  while (p < end) {
    if (src.charCodeAt(p) !== 92 /* '\\' */) break;
    const start = p;
    p++;
    while (p < end && isIdentPart(src.charCodeAt(p))) p++;
    if (p === start + 1) break;
    vars.push(src.slice(start, p));
    p = skipWs(src, p, end);
    if (p < end && src.charCodeAt(p) === 47 /* '/' */) {
      p++;
      p = skipWs(src, p, end);
      continue;
    }
    break;
  }
  return vars.length > 0 ? { vars, end: p } : null;
}

function splitTupleBySlash(rawItem: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawItem.length; i++) {
    const ch = rawItem.charCodeAt(i);
    if (ch === 40 || ch === 123 || ch === 91) depth++;
    else if (ch === 41 || ch === 125 || ch === 93) {
      if (depth > 0) depth--;
    } else if (ch === 47 /* '/' */ && depth === 0) {
      parts.push(stripOuterBraces(rawItem.slice(start, i).trim()));
      start = i + 1;
    }
  }
  parts.push(stripOuterBraces(rawItem.slice(start).trim()));
  return parts;
}

function formatCompactNum(v: number): string {
  const clean = Math.abs(v) < 1e-12 ? 0 : v;
  if (Number.isInteger(clean)) return String(clean);
  return Number(clean.toFixed(6)).toString();
}

function parseForeachOptions(
  optInner: string,
  env: PgfMathEnv
): {
  countVar?: string;
  countStart: number;
  evaluateSpecs: ForeachEvaluateSpec[];
  rememberSpecs: ForeachRememberSpec[];
} {
  const entries = parsePgfKeysAst(optInner, 0);
  let countVar: string | undefined;
  let countStart = 1;
  const evaluateSpecs: ForeachEvaluateSpec[] = [];
  const rememberSpecs: ForeachRememberSpec[] = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.handler) continue;
    const key = e.keyName.trim();
    const val = (e.valueRaw ?? '').trim();

    if (key === 'count') {
      const m = /^(\\[A-Za-z@][A-Za-z0-9_@]*)(?:\s+from\s+(.+))?$/.exec(val);
      if (m) {
        countVar = m[1];
        if (m[2]) {
          const fromRes = evalPgfMath(m[2].trim(), env);
          if (fromRes.ok) countStart = Math.trunc(fromRes.value);
        }
      } else if (val.startsWith('\\')) {
        countVar = val;
      }
      continue;
    }

    if (key === 'evaluate') {
      const m = /^(\\[A-Za-z@][A-Za-z0-9_@]*)\s+as\s+(\\[A-Za-z@][A-Za-z0-9_@]*)(?:\s+using\s+([\s\S]+))?$/.exec(
        val
      );
      if (m) {
        evaluateSpecs.push({
          sourceVar: m[1],
          targetVar: m[2],
          expr: m[3] ? stripOuterBraces(m[3].trim()) : m[1],
        });
      }
      continue;
    }

    if (key === 'remember') {
      const m = /^(\\[A-Za-z@][A-Za-z0-9_@]*)\s+as\s+(\\[A-Za-z@][A-Za-z0-9_@]*)(?:\s*\(\s*initially\s+([\s\S]+?)\s*\))?$/.exec(
        val
      );
      if (m) {
        rememberSpecs.push({
          sourceVar: m[1],
          targetVar: m[2],
          initial: m[3] !== undefined ? stripOuterBraces(m[3].trim()) : undefined,
        });
      }
    }
  }

  return { countVar, countStart, evaluateSpecs, rememberSpecs };
}

function substitutePreviewVars(body: string, vars: Record<string, string>): string {
  // Sort longest macro names first so `\x1` is replaced before `\x`.
  const keys = Object.keys(vars).sort((a, b) => b.length - a.length);
  let out = body;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`${escaped}(?![A-Za-z0-9_@])`, 'g'), vars[k]);
  }
  return out;
}

/**
 * Inspects a `\foreach` statement and generates up to `MAX_FOREACH_PREVIEW = 256`
 * read-only ghost entries tagged with `templateSpan`, without unrolling the `.tex` source.
 */
export function inspectForeachStatement(
  raw: string,
  env: PgfMathEnv = { vars: {} },
  baseOffset = 0
): ForeachPreviewResult {
  const lineStarts = computeLineStarts(raw);
  const templateSpan: CharSpan = {
    start: baseOffset,
    end: baseOffset + raw.length,
    lineStart: makeCharSpan(lineStarts, 0, raw.length).lineStart,
    lineEnd: makeCharSpan(lineStarts, 0, raw.length).lineEnd,
  };

  const fail = (error: string): ForeachPreviewResult => ({
    ok: false,
    variables: [],
    countStart: 1,
    evaluateSpecs: [],
    rememberSpecs: [],
    rawList: '',
    bodyRaw: '',
    templateSpan,
    entries: [],
    totalGenerated: 0,
    truncated: false,
    error,
  });

  const len = raw.length;
  let p = skipWs(raw, 0, len);
  if (!raw.startsWith('\\foreach', p)) {
    return fail('Фрагмент не начинается с \\foreach.');
  }
  p += '\\foreach'.length;
  p = skipWs(raw, p, len);

  // Leading optional `[...]` before variables
  let optParts: string[] = [];
  if (p < len && raw.charCodeAt(p) === 91 /* '[' */) {
    const closeBr = findMatchingBracket(raw, p, len);
    if (closeBr === -1) return fail('Незакрытая "[" в опциях \\foreach.');
    optParts.push(raw.slice(p + 1, closeBr - 1));
    p = skipWs(raw, closeBr, len);
  }

  const varInfo = readSlashVarList(raw, p, len);
  if (!varInfo) {
    return fail('Не найден список переменных \\foreach.');
  }
  p = skipWs(raw, varInfo.end, len);

  // Trailing optional `[...]` after variables (standard TikZ syntax)
  if (p < len && raw.charCodeAt(p) === 91 /* '[' */) {
    const closeBr = findMatchingBracket(raw, p, len);
    if (closeBr === -1) return fail('Незакрытая "[" в опциях \\foreach.');
    optParts.push(raw.slice(p + 1, closeBr - 1));
    p = skipWs(raw, closeBr, len);
  }

  if (!raw.startsWith('in', p) || isIdentPart(raw.charCodeAt(p + 2) || 0)) {
    return fail('Ожидалось ключевое слово "in" в \\foreach.');
  }
  p = skipWs(raw, p + 2, len);

  if (p >= len || raw.charCodeAt(p) !== 123 /* '{' */) {
    return fail('Ожидался список "{...}" после "in" в \\foreach.');
  }
  const listClose = findMatchingBrace(raw, p, len);
  if (listClose === -1) {
    return fail('Незакрытая "{" в списке \\foreach.');
  }
  const rawList = raw.slice(p + 1, listClose - 1).trim();
  p = skipWs(raw, listClose, len);

  let bodyRaw = '';
  if (p < len && raw.charCodeAt(p) === 123 /* '{' */) {
    const bodyClose = findMatchingBrace(raw, p, len);
    bodyRaw = bodyClose === -1 ? raw.slice(p + 1) : raw.slice(p + 1, bodyClose - 1);
  } else {
    bodyRaw = raw.slice(p);
  }

  const opts = parseForeachOptions(optParts.join(', '), env);

  // Expand list (handles arithmetic ranges `0,0.5,...,2` for single-variable lists,
  // and top-level comma items for multi-variable tuples `0/red, 1/blue`).
  let items: string[];
  let truncated = false;
  if (varInfo.vars.length === 1) {
    const expanded = expandNumericOrItemList(rawList, env, MAX_FOREACH_PREVIEW);
    items = expanded.values;
    truncated = expanded.truncated;
  } else {
    const rawTokens = splitTopLevelCommas(rawList).filter(Boolean);
    if (rawTokens.length > MAX_FOREACH_PREVIEW) {
      items = rawTokens.slice(0, MAX_FOREACH_PREVIEW);
      truncated = true;
    } else {
      items = rawTokens;
    }
  }

  const entries: ForeachGhostEntry[] = [];
  const rememberedPrev: Record<string, string> = {};
  for (let r = 0; r < opts.rememberSpecs.length; r++) {
    const spec = opts.rememberSpecs[r];
    if (spec.initial !== undefined) {
      rememberedPrev[spec.targetVar] = spec.initial;
    }
  }

  for (let idx = 0; idx < items.length; idx++) {
    if (idx >= MAX_FOREACH_PREVIEW) {
      truncated = true;
      break;
    }
    const iterEnv = clonePgfMathEnv(env);
    const vars: Record<string, string> = {};
    const numericVars: Record<string, number> = {};
    const countVal = opts.countStart + idx;

    const bindVar = (vName: string, rawVal: string): void => {
      const norm = normalizePgfVarName(vName);
      const slashName = '\\' + norm;
      const numCheck = evalPgfMath(rawVal, iterEnv);
      if (numCheck.ok) {
        const formatted = formatCompactNum(numCheck.value);
        vars[slashName] = formatted;
        numericVars[norm] = numCheck.value;
        iterEnv.vars[norm] = numCheck.value;
      } else {
        vars[slashName] = rawVal;
        iterEnv.vars[norm] = rawVal;
      }
    };

    // 1. Bind loop variables
    if (varInfo.vars.length === 1) {
      bindVar(varInfo.vars[0], items[idx]);
    } else {
      const tuple = splitTupleBySlash(items[idx]);
      for (let v = 0; v < varInfo.vars.length; v++) {
        bindVar(varInfo.vars[v], tuple[v] ?? '');
      }
    }

    // 2. Bind `count=\i`
    if (opts.countVar) {
      const countNorm = normalizePgfVarName(opts.countVar);
      vars['\\' + countNorm] = String(countVal);
      numericVars[countNorm] = countVal;
      iterEnv.vars[countNorm] = countVal;
    }

    // 3. Bind `remember=\x as \last` from previous iteration (or `initially`)
    for (let r = 0; r < opts.rememberSpecs.length; r++) {
      const spec = opts.rememberSpecs[r];
      if (Object.prototype.hasOwnProperty.call(rememberedPrev, spec.targetVar)) {
        bindVar(spec.targetVar, rememberedPrev[spec.targetVar]);
      }
    }

    // 4. Compute `evaluate=\x as \rad using <expr>`
    for (let ev = 0; ev < opts.evaluateSpecs.length; ev++) {
      const spec = opts.evaluateSpecs[ev];
      const evalRes = evalPgfMath(spec.expr, iterEnv);
      const targetNorm = normalizePgfVarName(spec.targetVar);
      const targetSlash = '\\' + targetNorm;
      if (evalRes.ok) {
        const formatted = formatCompactNum(evalRes.value);
        vars[targetSlash] = formatted;
        numericVars[targetNorm] = evalRes.value;
        iterEnv.vars[targetNorm] = evalRes.value;
      } else {
        // Fall back to copying source var string when non-numeric (e.g. color name)
        const srcSlash = '\\' + normalizePgfVarName(spec.sourceVar);
        const fallback = vars[srcSlash] ?? spec.expr;
        vars[targetSlash] = fallback;
        iterEnv.vars[targetNorm] = fallback;
      }
    }

    // 5. Update remembered values for next iteration
    for (let r = 0; r < opts.rememberSpecs.length; r++) {
      const spec = opts.rememberSpecs[r];
      const srcSlash = '\\' + normalizePgfVarName(spec.sourceVar);
      if (Object.prototype.hasOwnProperty.call(vars, srcSlash)) {
        rememberedPrev[spec.targetVar] = vars[srcSlash];
      }
    }

    entries.push({
      index: idx,
      count: countVal,
      vars,
      numericVars,
      readOnly: true,
      templateSpan,
      bodyPreview: substitutePreviewVars(bodyRaw.trim(), vars),
    });
  }

  return {
    ok: true,
    variables: varInfo.vars,
    countVar: opts.countVar,
    countStart: opts.countStart,
    evaluateSpecs: opts.evaluateSpecs,
    rememberSpecs: opts.rememberSpecs,
    rawList,
    bodyRaw: bodyRaw.trim(),
    templateSpan,
    entries,
    totalGenerated: entries.length,
    truncated,
    warning: truncated
      ? `Предпросмотр \\foreach ограничен ${MAX_FOREACH_PREVIEW} призрачными экземплярами (исходный .tex не разворачивается).`
      : undefined,
  };
}
