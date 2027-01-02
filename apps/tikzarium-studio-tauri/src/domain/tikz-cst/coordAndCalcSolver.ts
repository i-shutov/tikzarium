/**
 * Wave TS-3: Solver for all 10 TikZ coordinate systems, relative/turn modifiers,
 * full `calc` (`$...$`) expressions, path `let` bindings, and coordinate-system conversion.
 *
 * Formulas notes:
 * - Default 3D projection basis matches `DEFAULT_BASIS_3D` (`x=(1,0)`, `y=(0,1)`, `z=(-0.385,-0.385)`).
 * - `xyz spherical cs`: standard CAD/math convention `x = r cos(lat) cos(angle)`,
 *   `y = r cos(lat) sin(angle)`, `z = r sin(lat)`, projected through `basis3d`
 *   (so `latitude=0` smoothly agrees with `xyz cylindrical cs` / polar).
 * - Zero `eval` / `new Function`, bounded recursion (`MAX_EXPR_DEPTH = 32`).
 */

import { DEFAULT_BASIS_3D, parseScalarBasisPhysicalLengthCm } from './ctmTransform';
import type { Affine2D, Basis3D, ScalarBasis2D } from './ctmTransform';
import {
  findMatchingBrace,
  findMatchingBracket,
  findMatchingParen,
  relativeCoordinateParenAt,
} from './lexer';
import type { EditabilityMode } from './model';
import {
  MAX_EXPR_DEPTH,
  clonePgfMathEnv,
  evalPgfMath,
  normalizePgfVarName,
  splitTopLevelCommas,
} from './pgfMathEvaluator';
import type { PgfMathEnv } from './pgfMathEvaluator';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EXPLICIT_UNIT_RE = /(?:cm|mm|pt|bp|in)\b/;

export type CoordSystemKind =
  | 'implicit'
  | 'canvas'
  | 'xyz'
  | 'cylindrical'
  | 'spherical'
  | 'polar'
  | 'barycentric'
  | 'node'
  | 'perpendicular'
  | 'tangent'
  | 'intersection'
  | 'calc'
  | 'relative'
  | 'turn';

export interface NodeAnchorInfo {
  x: number;
  y: number;
  /** Node width in `cm` (used for border anchors and `tangent cs:`). */
  width?: number;
  /** Node height in `cm` (used for border anchors). */
  height?: number;
  /** Explicit radius in `cm` for circular nodes / `tangent cs:`. */
  radius?: number;
  shape?: 'rectangle' | 'circle' | 'ellipse' | 'coordinate';
  /** Optional explicit anchor positions in `cm`. */
  anchors?: Record<string, { x: number; y: number }>;
}

export interface CoordEvalContext {
  env: PgfMathEnv;
  ctm?: Affine2D;
  basis3d?: Basis3D;
  /** Opt-in coordinate vectors for implicit two-component Cartesian coordinates. */
  scalarBasis2d?: ScalarBasis2D;
  /** Normalized names of proven dimensionless numeric bindings, for example local foreach variables. */
  scalarBasisNumericVars?: ReadonlySet<string>;
  nodes?: Record<string, NodeAnchorInfo>;
  currentPoint?: { x: number; y: number };
  currentDirectionDeg?: number;
  circles?: Record<string, { cx: number; cy: number; r: number }>;
  intersections?: Record<string, { x: number; y: number }>;
  letBindings?: Record<string, { x: number; y: number } | number>;
  depth?: number;
}

export type ResolvedCoord =
  | {
      ok: true;
      x: number;
      y: number;
      z?: number;
      system: CoordSystemKind;
      isRelative: boolean;
      editability: EditabilityMode;
      raw: string;
      warning?: string;
    }
  | {
      ok: false;
      system?: CoordSystemKind;
      raw: string;
      error: string;
    };

export type LetBindingsResult =
  | {
      ok: true;
      bindings: Record<string, { x: number; y: number } | number>;
      env: PgfMathEnv;
    }
  | {
      ok: false;
      error: string;
    };

export type ConvertCoordResult =
  | {
      ok: true;
      formatted: string;
      resolved: Extract<ResolvedCoord, { ok: true }>;
    }
  | {
      ok: false;
      error: string;
    };

function cleanZero(v: number): number {
  return Math.abs(v) < 1e-12 ? 0 : v;
}

function formatCoordNum(v: number): string {
  const c = cleanZero(v);
  if (Number.isInteger(c)) return String(c);
  return Number(c.toFixed(4)).toString();
}

function stripOuterBracesOnce(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('{') && findMatchingBrace(s, 0, s.length) === s.length) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function stripOuterParensOnce(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('(') && findMatchingParen(s, 0, s.length) === s.length) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function hasParamOrMacroRef(expr: string): boolean {
  return /\\[A-Za-z@]/.test(expr);
}

function hasMathOperatorsOrCalls(expr: string): boolean {
  return /[*/^?]|[A-Za-z_]\s*\(/.test(expr);
}

function isDimensionlessBasisExpression(raw: string, context: CoordEvalContext, env: PgfMathEnv) {
  const tokens = raw.replace(/\\[A-Za-z@]+/g, (token) => {
    const name = normalizePgfVarName(token);
    const value = env.vars[name];
    return context.scalarBasisNumericVars?.has(name) && typeof value === 'number' && Number.isFinite(value)
      ? '0' : token;
  });
  return /^[\d\s.{}()+*/^-]+$/u.test(tokens);
}

function bumpContext(ctx: CoordEvalContext): CoordEvalContext | null {
  const nextDepth = (ctx.depth ?? 0) + 1;
  if (nextDepth > MAX_EXPR_DEPTH) return null;
  return { ...ctx, depth: nextDepth };
}

function project3d(
  x: number,
  y: number,
  z: number,
  basis: Basis3D
): { x: number; y: number } {
  return {
    x: cleanZero(x * basis.ex[0] + y * basis.ey[0] + z * basis.ez[0]),
    y: cleanZero(x * basis.ex[1] + y * basis.ey[1] + z * basis.ez[1]),
  };
}

function buildEffectiveEnv(ctx: CoordEvalContext): PgfMathEnv {
  if (!ctx.letBindings) return ctx.env;
  const merged = clonePgfMathEnv(ctx.env);
  for (const [k, v] of Object.entries(ctx.letBindings)) {
    const norm = normalizePgfVarName(k);
    if (typeof v === 'number') {
      merged.vars[norm] = v;
    }
  }
  return merged;
}

function parseCsKeyValues(body: string): Record<string, string> {
  const result: Record<string, string> = {};
  const parts = splitTopLevelCommas(body);
  for (let i = 0; i < parts.length; i++) {
    const item = parts[i];
    if (!item) continue;
    let depth = 0;
    let eqIdx = -1;
    for (let j = 0; j < item.length; j++) {
      const ch = item.charCodeAt(j);
      if (ch === 40 || ch === 123 || ch === 91) depth++;
      else if (ch === 41 || ch === 125 || ch === 93) {
        if (depth > 0) depth--;
      } else if (ch === 61 /* '=' */ && depth === 0) {
        eqIdx = j;
        break;
      }
    }
    if (eqIdx !== -1) {
      const key = item.slice(0, eqIdx).trim();
      const val = stripOuterBracesOnce(item.slice(eqIdx + 1));
      result[key] = val;
    }
  }
  return result;
}

function findTopLevelToken(src: string, token: string): number {
  let depth = 0;
  for (let i = 0; i <= src.length - token.length; i++) {
    const ch = src.charCodeAt(i);
    if (ch === 40 || ch === 123 || ch === 91) depth++;
    else if (ch === 41 || ch === 125 || ch === 93) {
      if (depth > 0) depth--;
    } else if (depth === 0 && src.startsWith(token, i)) {
      return i;
    }
  }
  return -1;
}

function resolveNodeAnchorPoint(
  nodeName: string,
  node: NodeAnchorInfo,
  anchorOrAngle: string | undefined,
  env: PgfMathEnv
): { x: number; y: number; ok: true } | { ok: false; error: string } {
  if (!anchorOrAngle || anchorOrAngle === 'center') {
    return { ok: true, x: node.x, y: node.y };
  }

  const key = anchorOrAngle.trim();
  if (node.anchors && node.anchors[key]) {
    return { ok: true, x: node.anchors[key].x, y: node.anchors[key].y };
  }

  const hw = node.radius !== undefined ? node.radius : (node.width ?? 0) / 2;
  const hh = node.radius !== undefined ? node.radius : (node.height ?? 0) / 2;
  const shape = node.shape ?? (node.radius !== undefined ? 'circle' : 'rectangle');

  switch (key) {
    case 'north':
      return { ok: true, x: node.x, y: node.y + hh };
    case 'south':
      return { ok: true, x: node.x, y: node.y - hh };
    case 'east':
      return { ok: true, x: node.x + hw, y: node.y };
    case 'west':
      return { ok: true, x: node.x - hw, y: node.y };
    case 'north east': {
      const k = shape === 'circle' || shape === 'ellipse' ? Math.SQRT1_2 : 1;
      return { ok: true, x: node.x + hw * k, y: node.y + hh * k };
    }
    case 'north west': {
      const k = shape === 'circle' || shape === 'ellipse' ? Math.SQRT1_2 : 1;
      return { ok: true, x: node.x - hw * k, y: node.y + hh * k };
    }
    case 'south east': {
      const k = shape === 'circle' || shape === 'ellipse' ? Math.SQRT1_2 : 1;
      return { ok: true, x: node.x + hw * k, y: node.y - hh * k };
    }
    case 'south west': {
      const k = shape === 'circle' || shape === 'ellipse' ? Math.SQRT1_2 : 1;
      return { ok: true, x: node.x - hw * k, y: node.y - hh * k };
    }
    case 'mid':
    case 'base':
      return { ok: true, x: node.x, y: node.y };
    case 'mid east':
    case 'base east':
      return { ok: true, x: node.x + hw, y: node.y };
    case 'mid west':
    case 'base west':
      return { ok: true, x: node.x - hw, y: node.y };
    default:
      break;
  }

  // Try numeric/expression angle anchor `(N.45)`.
  const angRes = evalPgfMath(key, env);
  if (angRes.ok) {
    const theta = angRes.value * DEG_TO_RAD;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    if (hw === 0 && hh === 0) {
      return { ok: true, x: node.x, y: node.y };
    }
    if (shape === 'circle' || shape === 'ellipse') {
      return {
        ok: true,
        x: cleanZero(node.x + hw * cos),
        y: cleanZero(node.y + hh * sin),
      };
    }
    // Rectangle ray-box intersection
    const tx = Math.abs(cos) > 1e-12 ? hw / Math.abs(cos) : Infinity;
    const ty = Math.abs(sin) > 1e-12 ? hh / Math.abs(sin) : Infinity;
    const t = Math.min(tx, ty);
    return {
      ok: true,
      x: cleanZero(node.x + t * cos),
      y: cleanZero(node.y + t * sin),
    };
  }

  return {
    ok: false,
    error: `Неизвестный якорь '${key}' для узла '${nodeName}'.`,
  };
}

function lineLineIntersection(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number }
): { x: number; y: number } | null {
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((c.x - a.x) * sY - (c.y - a.y) * sX) / denom;
  return {
    x: cleanZero(a.x + t * rX),
    y: cleanZero(a.y + t * rY),
  };
}

function parseLineSegmentEndpoints(
  rawSeg: string,
  ctx: CoordEvalContext
): [{ x: number; y: number }, { x: number; y: number }] | null {
  const s = stripOuterBracesOnce(rawSeg);
  const sep = findTopLevelToken(s, '--');
  if (sep === -1) return null;
  const p1 = resolveTikzCoord(s.slice(0, sep).trim(), ctx);
  const p2 = resolveTikzCoord(s.slice(sep + 2).trim(), ctx);
  if (!p1.ok || !p2.ok) return null;
  return [
    { x: p1.x, y: p1.y },
    { x: p2.x, y: p2.y },
  ];
}

function rotateVec(dx: number, dy: number, angleDeg: number): { x: number; y: number } {
  if (Math.abs(angleDeg) < 1e-12) return { x: dx, y: dy };
  const theta = angleDeg * DEG_TO_RAD;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    x: cleanZero(dx * cos - dy * sin),
    y: cleanZero(dx * sin + dy * cos),
  };
}

function resolveCalcAtom(
  rawAtom: string,
  ctx: CoordEvalContext,
  env: PgfMathEnv
): { ok: true; x: number; y: number } | { ok: false; error: string } {
  const s = rawAtom.trim();
  if (s.startsWith('\\') && ctx.letBindings) {
    const norm = normalizePgfVarName(s);
    const hit = ctx.letBindings[norm] ?? ctx.letBindings['\\' + norm];
    if (hit && typeof hit !== 'number') {
      return { ok: true, x: hit.x, y: hit.y };
    }
  }
  const res = resolveTikzCoord(s, ctx);
  if (!res.ok) return { ok: false, error: res.error };
  void env;
  return { ok: true, x: res.x, y: res.y };
}

function resolveCalcPointChain(
  src: string,
  startPos: number,
  endPos: number,
  ctx: CoordEvalContext,
  env: PgfMathEnv
): { ok: true; x: number; y: number; nextPos: number } | { ok: false; error: string } {
  let p = startPos;
  while (p < endPos && /\s/.test(src[p])) p++;

  let base: { x: number; y: number };
  if (p < endPos && src[p] === '(') {
    const close = findMatchingParen(src, p, endPos);
    if (close === -1) return { ok: false, error: 'Незакрытая "(" в calc-выражении.' };
    const atom = resolveCalcAtom(src.slice(p, close), ctx, env);
    if (!atom.ok) return atom;
    base = { x: atom.x, y: atom.y };
    p = close;
  } else if (p < endPos && src[p] === '\\') {
    const start = p;
    p++;
    while (p < endPos && /[A-Za-z0-9_@]/.test(src[p])) p++;
    const atom = resolveCalcAtom(src.slice(start, p), ctx, env);
    if (!atom.ok) return atom;
    base = { x: atom.x, y: atom.y };
  } else {
    return { ok: false, error: `Ожидалась координата в calc-выражении около '${src.slice(p, endPos)}'.` };
  }

  // Apply zero or more chained `!mod!(B)` or `!mod!angle:(B)` modifiers.
  while (true) {
    let q = p;
    while (q < endPos && /\s/.test(src[q])) q++;
    if (q >= endPos || src[q] !== '!') break;

    const firstBang = q;
    const secondBang = src.indexOf('!', firstBang + 1);
    if (secondBang === -1 || secondBang >= endPos) {
      return { ok: false, error: 'Незакрытый calc-модификатор "!...!".' };
    }
    const modRaw = src.slice(firstBang + 1, secondBang).trim();
    q = secondBang + 1;
    while (q < endPos && /\s/.test(src[q])) q++;

    // Optional `angle:` rotation before target point
    let angleDeg = 0;
    if (q < endPos) {
      let colonPos = -1;
      if (src[q] === '(') {
        const closeP = findMatchingParen(src, q, endPos);
        if (closeP !== -1) {
          let afterP = closeP;
          while (afterP < endPos && /\s/.test(src[afterP])) afterP++;
          if (afterP < endPos && src[afterP] === ':') {
            colonPos = afterP;
          }
        }
      } else {
        let depth = 0;
        for (let i = q; i < endPos; i++) {
          const ch = src.charCodeAt(i);
          if (ch === 40 || ch === 123 || ch === 91) {
            if (depth === 0 && ch === 40) break;
            depth++;
          } else if (ch === 41 || ch === 125 || ch === 93) {
            if (depth > 0) depth--;
          } else if (depth === 0) {
            if (ch === 58 /* ':' */) {
              colonPos = i;
              break;
            }
            if (ch === 33 /* '!' */) break;
          }
        }
      }
      if (colonPos !== -1) {
        const angRaw = src.slice(q, colonPos).trim();
        const angRes = evalPgfMath(angRaw, env);
        if (!angRes.ok) {
          return { ok: false, error: `Некорректный угол '${angRaw}' в calc-модификаторе.` };
        }
        angleDeg = angRes.value;
        q = colonPos + 1;
        while (q < endPos && /\s/.test(src[q])) q++;
      }
    }

    let target: { x: number; y: number };
    if (q < endPos && src[q] === '(') {
      const close = findMatchingParen(src, q, endPos);
      if (close === -1) return { ok: false, error: 'Незакрытая "(" после calc-модификатора.' };
      const atom = resolveCalcAtom(src.slice(q, close), ctx, env);
      if (!atom.ok) return atom;
      target = { x: atom.x, y: atom.y };
      q = close;
    } else if (q < endPos && src[q] === '\\') {
      const start = q;
      q++;
      while (q < endPos && /[A-Za-z0-9_@]/.test(src[q])) q++;
      const atom = resolveCalcAtom(src.slice(start, q), ctx, env);
      if (!atom.ok) return atom;
      target = { x: atom.x, y: atom.y };
    } else {
      return { ok: false, error: 'Ожидалась целевая координата после calc-модификатора.' };
    }

    const vx = target.x - base.x;
    const vy = target.y - base.y;
    const lenSq = vx * vx + vy * vy;

    // 1. Orthogonal projection `!(P)!`
    if (
      (modRaw.startsWith('(') && modRaw.endsWith(')') && findMatchingParen(modRaw, 0, modRaw.length) === modRaw.length) ||
      (modRaw.startsWith('\\') && ctx.letBindings && typeof ctx.letBindings[normalizePgfVarName(modRaw)] !== 'number' && ctx.letBindings[normalizePgfVarName(modRaw)] !== undefined)
    ) {
      const projAtom = resolveCalcAtom(modRaw, ctx, env);
      if (!projAtom.ok) return projAtom;
      if (lenSq < 1e-12) {
        base = { x: base.x, y: base.y };
      } else {
        const px = projAtom.x - base.x;
        const py = projAtom.y - base.y;
        const t = (px * vx + py * vy) / lenSq;
        const rot = rotateVec(t * vx, t * vy, angleDeg);
        base = { x: cleanZero(base.x + rot.x), y: cleanZero(base.y + rot.y) };
      }
      p = q;
      continue;
    }

    // 2. Distance modifier `!len!` (explicit unit `cm, mm, pt, bp, in`)
    const modVal = evalPgfMath(modRaw, env);
    if (!modVal.ok) {
      return { ok: false, error: `Ошибка вычисления calc-модификатора '${modRaw}': ${modVal.error}` };
    }

    if (EXPLICIT_UNIT_RE.test(modRaw)) {
      const dist = Math.sqrt(lenSq);
      if (dist < 1e-12) {
        return { ok: false, error: 'Нулевой вектор в distance-модификаторе calc.' };
      }
      const scale = modVal.value / dist;
      const rot = rotateVec(scale * vx, scale * vy, angleDeg);
      base = { x: cleanZero(base.x + rot.x), y: cleanZero(base.y + rot.y) };
    } else {
      // 3. Partway modifier `!t!` (with optional rotation `!t!angle:`)
      const rot = rotateVec(modVal.value * vx, modVal.value * vy, angleDeg);
      base = { x: cleanZero(base.x + rot.x), y: cleanZero(base.y + rot.y) };
    }

    p = q;
  }

  return { ok: true, x: base.x, y: base.y, nextPos: p };
}

function solveCalcExpression(rawExpr: string, ctx: CoordEvalContext): ResolvedCoord {
  const env = buildEffectiveEnv(ctx);
  const src = rawExpr.trim();
  if (!src) {
    return { ok: false, system: 'calc', raw: `($${rawExpr}$)`, error: 'Пустое calc-выражение.' };
  }

  let accX = 0;
  let accY = 0;
  let pos = 0;
  const len = src.length;
  let termCount = 0;

  while (pos < len) {
    while (pos < len && /\s/.test(src[pos])) pos++;
    if (pos >= len) break;

    let sign = 1;
    if (termCount > 0) {
      if (src[pos] === '+') {
        sign = 1;
        pos++;
      } else if (src[pos] === '-') {
        sign = -1;
        pos++;
      } else {
        return {
          ok: false,
          system: 'calc',
          raw: `($${rawExpr}$)`,
          error: `Ожидался '+' или '-' между слагаемыми calc около '${src.slice(pos)}'.`,
        };
      }
      while (pos < len && /\s/.test(src[pos])) pos++;
    } else {
      if (src[pos] === '+') {
        sign = 1;
        pos++;
      } else if (src[pos] === '-') {
        sign = -1;
        pos++;
      }
      while (pos < len && /\s/.test(src[pos])) pos++;
    }

    // Optional scalar coefficient `<expr> * <point-chain>`
    let coeff = sign;
    const starIdx = findCoeffStar(src, pos, len);
    if (starIdx !== -1) {
      const coeffRaw = src.slice(pos, starIdx).trim();
      const coeffRes = evalPgfMath(coeffRaw, env);
      if (!coeffRes.ok) {
        return {
          ok: false,
          system: 'calc',
          raw: `($${rawExpr}$)`,
          error: `Ошибка коэффициента '${coeffRaw}' в calc: ${coeffRes.error}`,
        };
      }
      coeff = sign * coeffRes.value;
      pos = starIdx + 1;
    }

    const ptRes = resolveCalcPointChain(src, pos, len, ctx, env);
    if (!ptRes.ok) {
      return { ok: false, system: 'calc', raw: `($${rawExpr}$)`, error: ptRes.error };
    }
    accX = cleanZero(accX + coeff * ptRes.x);
    accY = cleanZero(accY + coeff * ptRes.y);
    pos = ptRes.nextPos;
    termCount++;
  }

  if (termCount === 0) {
    return { ok: false, system: 'calc', raw: `($${rawExpr}$)`, error: 'Не найдены слагаемые в calc.' };
  }

  const editability: EditabilityMode = rawExpr.includes('!') ? 'derived-zero-dof' : 'parametric-var';
  return {
    ok: true,
    x: accX,
    y: accY,
    system: 'calc',
    isRelative: false,
    editability,
    raw: `($${rawExpr}$)`,
  };
}

function findCoeffStar(src: string, start: number, end: number): number {
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  for (let i = start; i < end; i++) {
    const ch = src.charCodeAt(i);
    if (ch === 40) paren++;
    else if (ch === 41 && paren > 0) paren--;
    else if (ch === 123) brace++;
    else if (ch === 125 && brace > 0) brace--;
    else if (ch === 91) bracket++;
    else if (ch === 93 && bracket > 0) bracket--;
    else if (paren === 0 && brace === 0 && bracket === 0) {
      if (ch === 42 /* '*' */) return i;
      if (ch === 43 /* '+' */ || ch === 45 /* '-' */ || ch === 33 /* '!' */) return -1;
      if (ch === 92 /* '\\' */) {
        const nextEnd = i + 1;
        let p = nextEnd;
        while (p < end && /[A-Za-z0-9_@]/.test(src[p])) p++;
        const word = src.slice(i, p);
        if (/^\\p\d+$/.test(word)) return -1;
      }
    }
  }
  return -1;
}

/**
 * Resolves any TikZ coordinate expression across all 10 TikZ coordinate systems,
 * relative (`+`/`++`), `turn` (`([turn]a:r)`), `intersection`, and `calc` (`$...$`).
 */
export function resolveTikzCoord(raw: string, ctx: CoordEvalContext): ResolvedCoord {
  const nextCtx = bumpContext(ctx);
  if (!nextCtx) {
    return { ok: false, raw, error: `Превышена максимальная глубина вычисления координат (${MAX_EXPR_DEPTH}).` };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, raw, error: 'Пустая координата.' };
  }

  const env = buildEffectiveEnv(nextCtx);
  const basis = nextCtx.basis3d ?? DEFAULT_BASIS_3D;

  // 1. Relative prefix `++(...)` or `+(...)`
  const relativeOpen = relativeCoordinateParenAt(trimmed, 0, trimmed.length);
  if (relativeOpen !== -1) {
    const rest = trimmed.slice(relativeOpen);
    const innerRes = resolveTikzCoord(rest, { ...nextCtx, currentPoint: undefined });
    if (!innerRes.ok) return { ...innerRes, raw };
    const cp = nextCtx.currentPoint ?? { x: 0, y: 0 };
    return {
      ok: true,
      x: cleanZero(cp.x + innerRes.x),
      y: cleanZero(cp.y + innerRes.y),
      z: innerRes.z,
      system: innerRes.system === 'turn' ? 'turn' : 'relative',
      isRelative: true,
      editability: 'relational-offset',
      raw,
    };
  }

  // Must be enclosed in `(...)` (allow `let` point variable `\p1` as bare fallback)
  if (trimmed.startsWith('\\') && nextCtx.letBindings) {
    const norm = normalizePgfVarName(trimmed);
    const hit = nextCtx.letBindings[norm] ?? nextCtx.letBindings['\\' + norm];
    if (hit && typeof hit !== 'number') {
      return {
        ok: true,
        x: hit.x,
        y: hit.y,
        system: 'implicit',
        isRelative: false,
        editability: 'parametric-var',
        raw,
      };
    }
  }

  let inner = trimmed;
  if (trimmed.startsWith('(') && findMatchingParen(trimmed, 0, trimmed.length) === trimmed.length) {
    inner = trimmed.slice(1, -1).trim();
  } else {
    return { ok: false, raw, error: `Ожидалась координата в скобках (...): '${trimmed}'.` };
  }

  // 2. `[turn]angle:dist`
  if (inner.startsWith('[') && inner.includes(']')) {
    const closeBr = findMatchingBracket(inner, 0, inner.length);
    if (closeBr !== -1) {
      const opt = inner.slice(1, closeBr - 1).trim();
      if (opt === 'turn') {
        const rest = inner.slice(closeBr).trim();
        const colon = findTopLevelToken(rest, ':');
        if (colon === -1) {
          return { ok: false, system: 'turn', raw, error: `Некорректный синтаксис [turn]: '${trimmed}'.` };
        }
        const angRes = evalPgfMath(rest.slice(0, colon), env);
        const distRes = evalPgfMath(rest.slice(colon + 1), env);
        if (!angRes.ok || !distRes.ok) {
          return { ok: false, system: 'turn', raw, error: 'Не удалось вычислить параметры [turn].' };
        }
        const totalAngle = ((nextCtx.currentDirectionDeg ?? 0) + angRes.value) * DEG_TO_RAD;
        const cp = nextCtx.currentPoint ?? { x: 0, y: 0 };
        return {
          ok: true,
          x: cleanZero(cp.x + distRes.value * Math.cos(totalAngle)),
          y: cleanZero(cp.y + distRes.value * Math.sin(totalAngle)),
          system: 'turn',
          isRelative: true,
          editability: 'relational-offset',
          raw,
        };
      }
    }
  }

  // 3. `calc` expression `($ ... $)`
  if (inner.startsWith('$') && inner.endsWith('$') && inner.length >= 2) {
    const calcRes = solveCalcExpression(inner.slice(1, -1), nextCtx);
    return calcRes.ok ? { ...calcRes, raw } : { ...calcRes, raw };
  }

  // 4. `intersection of A--B and C--D` shorthand
  const interOfMatch = /^intersection\s+of\s+([\s\S]+?)\s+and\s+([\s\S]+)$/i.exec(inner);
  if (interOfMatch) {
    const seg1 = parseLineSegmentEndpoints(interOfMatch[1], nextCtx);
    const seg2 = parseLineSegmentEndpoints(interOfMatch[2], nextCtx);
    if (!seg1 || !seg2) {
      return { ok: false, system: 'intersection', raw, error: 'Некорректные отрезки в intersection of.' };
    }
    const hit = lineLineIntersection(seg1[0], seg1[1], seg2[0], seg2[1]);
    if (!hit) {
      return { ok: false, system: 'intersection', raw, error: 'Линии параллельны или вырождены.' };
    }
    return {
      ok: true,
      x: hit.x,
      y: hit.y,
      system: 'intersection',
      isRelative: false,
      editability: 'derived-zero-dof',
      raw,
    };
  }

  // 5. Explicit `cs:` coordinate systems
  const csColon = findTopLevelToken(inner, ':');
  if (csColon !== -1) {
    const csName = inner.slice(0, csColon).trim().replace(/\s+/g, ' ').toLowerCase();
    const csBody = inner.slice(csColon + 1).trim();

    if (csName === 'canvas cs') {
      const kv = parseCsKeyValues(csBody);
      const xRes = kv.x !== undefined ? evalPgfMath(kv.x, env) : { ok: true as const, value: 0 };
      const yRes = kv.y !== undefined ? evalPgfMath(kv.y, env) : { ok: true as const, value: 0 };
      if (!xRes.ok || !yRes.ok) {
        return { ok: false, system: 'canvas', raw, error: 'Ошибка вычисления canvas cs.' };
      }
      const isParam = hasParamOrMacroRef(csBody) || hasMathOperatorsOrCalls(csBody);
      return {
        ok: true,
        x: cleanZero(xRes.value),
        y: cleanZero(yRes.value),
        system: 'canvas',
        isRelative: false,
        editability: isParam ? 'parametric-var' : 'free-literal',
        raw,
      };
    }

    if (csName === 'xyz cs') {
      const kv = parseCsKeyValues(csBody);
      const xRes = kv.x !== undefined ? evalPgfMath(kv.x, env) : { ok: true as const, value: 0 };
      const yRes = kv.y !== undefined ? evalPgfMath(kv.y, env) : { ok: true as const, value: 0 };
      const zRes = kv.z !== undefined ? evalPgfMath(kv.z, env) : { ok: true as const, value: 0 };
      if (!xRes.ok || !yRes.ok || !zRes.ok) {
        return { ok: false, system: 'xyz', raw, error: 'Ошибка вычисления xyz cs.' };
      }
      const p = project3d(xRes.value, yRes.value, zRes.value, basis);
      const isParam = hasParamOrMacroRef(csBody) || hasMathOperatorsOrCalls(csBody);
      return {
        ok: true,
        x: p.x,
        y: p.y,
        z: cleanZero(zRes.value),
        system: 'xyz',
        isRelative: false,
        editability: isParam ? 'parametric-var' : 'free-literal',
        raw,
      };
    }

    if (csName === 'xyz cylindrical cs' || csName === 'canvas cylindrical cs') {
      const kv = parseCsKeyValues(csBody);
      const angRes = kv.angle !== undefined ? evalPgfMath(kv.angle, env) : { ok: true as const, value: 0 };
      const radRes = kv.radius !== undefined ? evalPgfMath(kv.radius, env) : { ok: true as const, value: 0 };
      const zRes = kv.z !== undefined ? evalPgfMath(kv.z, env) : { ok: true as const, value: 0 };
      if (!angRes.ok || !radRes.ok || !zRes.ok) {
        return { ok: false, system: 'cylindrical', raw, error: 'Ошибка вычисления cylindrical cs.' };
      }
      const theta = angRes.value * DEG_TO_RAD;
      const lx = radRes.value * Math.cos(theta);
      const ly = radRes.value * Math.sin(theta);
      const p = csName === 'canvas cylindrical cs'
        ? { x: cleanZero(lx), y: cleanZero(ly) }
        : project3d(lx, ly, zRes.value, basis);
      return {
        ok: true,
        x: p.x,
        y: p.y,
        z: csName === 'canvas cylindrical cs' ? undefined : cleanZero(zRes.value),
        system: 'cylindrical',
        isRelative: false,
        editability: hasParamOrMacroRef(csBody) ? 'parametric-var' : 'free-literal',
        raw,
      };
    }

    if (csName === 'xyz spherical cs' || csName === 'canvas spherical cs') {
      const kv = parseCsKeyValues(csBody);
      const angRes = kv.angle !== undefined ? evalPgfMath(kv.angle, env) : { ok: true as const, value: 0 };
      const latRes = kv.latitude !== undefined ? evalPgfMath(kv.latitude, env) : { ok: true as const, value: 0 };
      const radRes = kv.radius !== undefined ? evalPgfMath(kv.radius, env) : { ok: true as const, value: 0 };
      if (!angRes.ok || !latRes.ok || !radRes.ok) {
        return { ok: false, system: 'spherical', raw, error: 'Ошибка вычисления spherical cs.' };
      }
      const phi = angRes.value * DEG_TO_RAD;
      const lat = latRes.value * DEG_TO_RAD;
      const rCosLat = radRes.value * Math.cos(lat);
      const lx = rCosLat * Math.cos(phi);
      const ly = rCosLat * Math.sin(phi);
      const lz = radRes.value * Math.sin(lat);
      const p = csName === 'canvas spherical cs'
        ? { x: cleanZero(lx), y: cleanZero(ly) }
        : project3d(lx, ly, lz, basis);
      return {
        ok: true,
        x: p.x,
        y: p.y,
        z: cleanZero(lz),
        system: 'spherical',
        isRelative: false,
        editability: hasParamOrMacroRef(csBody) ? 'parametric-var' : 'free-literal',
        raw,
      };
    }

    if (csName === 'canvas polar cs' || csName === 'xyz polar cs') {
      const kv = parseCsKeyValues(csBody);
      const angRes = kv.angle !== undefined ? evalPgfMath(kv.angle, env) : { ok: true as const, value: 0 };
      const rRes = kv.radius !== undefined ? evalPgfMath(kv.radius, env) : null;
      const rxRes = kv['x radius'] !== undefined ? evalPgfMath(kv['x radius'], env) : rRes;
      const ryRes = kv['y radius'] !== undefined ? evalPgfMath(kv['y radius'], env) : rRes;
      if (!angRes.ok || !rxRes || !rxRes.ok || !ryRes || !ryRes.ok) {
        return { ok: false, system: 'polar', raw, error: 'Ошибка вычисления polar cs.' };
      }
      const theta = angRes.value * DEG_TO_RAD;
      const lx = rxRes.value * Math.cos(theta);
      const ly = ryRes.value * Math.sin(theta);
      const p = csName === 'canvas polar cs'
        ? { x: cleanZero(lx), y: cleanZero(ly) }
        : project3d(lx, ly, 0, basis);
      return {
        ok: true,
        x: p.x,
        y: p.y,
        system: 'polar',
        isRelative: false,
        editability: hasParamOrMacroRef(csBody) ? 'parametric-var' : 'free-literal',
        raw,
      };
    }

    if (csName === 'barycentric cs') {
      const kv = parseCsKeyValues(csBody);
      const entries = Object.entries(kv);
      if (entries.length === 0) {
        return { ok: false, system: 'barycentric', raw, error: 'Пустой список узлов в barycentric cs.' };
      }
      let sumW = 0;
      let sumX = 0;
      let sumY = 0;
      for (let i = 0; i < entries.length; i++) {
        const [nodeName, weightExpr] = entries[i];
        const wRes = evalPgfMath(weightExpr, env);
        if (!wRes.ok) {
          return { ok: false, system: 'barycentric', raw, error: `Ошибка веса '${weightExpr}' в barycentric cs.` };
        }
        const node = nextCtx.nodes?.[nodeName];
        if (!node) {
          return { ok: false, system: 'barycentric', raw, error: `Не найден узел '${nodeName}' для barycentric cs.` };
        }
        sumW += wRes.value;
        sumX += wRes.value * node.x;
        sumY += wRes.value * node.y;
      }
      if (Math.abs(sumW) < 1e-12) {
        return { ok: false, system: 'barycentric', raw, error: 'Сумма весов в barycentric cs равна 0.' };
      }
      return {
        ok: true,
        x: cleanZero(sumX / sumW),
        y: cleanZero(sumY / sumW),
        system: 'barycentric',
        isRelative: false,
        editability: 'derived-zero-dof',
        raw,
      };
    }

    if (csName === 'node cs') {
      const kv = parseCsKeyValues(csBody);
      const name = kv.name;
      if (!name) {
        return { ok: false, system: 'node', raw, error: 'Отсутствует параметр name в node cs.' };
      }
      const node = nextCtx.nodes?.[name];
      if (!node) {
        return { ok: false, system: 'node', raw, error: `Не найден узел '${name}' для node cs.` };
      }
      const anchor = kv.anchor ?? kv.angle;
      const pt = resolveNodeAnchorPoint(name, node, anchor, env);
      if (!pt.ok) return { ok: false, system: 'node', raw, error: pt.error };
      return {
        ok: true,
        x: pt.x,
        y: pt.y,
        system: 'node',
        isRelative: false,
        editability: 'relational-offset',
        raw,
      };
    }

    if (csName === 'perpendicular cs') {
      const kv = parseCsKeyValues(csBody);
      const hRaw = kv['horizontal line through'];
      const vRaw = kv['vertical line through'];
      if (!hRaw || !vRaw) {
        return { ok: false, system: 'perpendicular', raw, error: 'Требуются horizontal/vertical line through.' };
      }
      const hPt = resolveTikzCoord(hRaw, nextCtx);
      const vPt = resolveTikzCoord(vRaw, nextCtx);
      if (!hPt.ok || !vPt.ok) {
        return { ok: false, system: 'perpendicular', raw, error: 'Не удалось вычислить точки perpendicular cs.' };
      }
      return {
        ok: true,
        x: vPt.x,
        y: hPt.y,
        system: 'perpendicular',
        isRelative: false,
        editability: 'derived-zero-dof',
        raw,
      };
    }

    if (csName === 'tangent cs') {
      const kv = parseCsKeyValues(csBody);
      const nodeName = kv.node;
      const pointRaw = kv.point;
      if (!nodeName || !pointRaw) {
        return { ok: false, system: 'tangent', raw, error: 'Требуются node и point в tangent cs.' };
      }
      const circleFromMap = nextCtx.circles?.[nodeName];
      const nodeInfo = nextCtx.nodes?.[nodeName];
      let cx: number;
      let cy: number;
      let r: number;
      if (circleFromMap) {
        cx = circleFromMap.cx;
        cy = circleFromMap.cy;
        r = circleFromMap.r;
      } else if (nodeInfo) {
        cx = nodeInfo.x;
        cy = nodeInfo.y;
        r = nodeInfo.radius ?? (nodeInfo.width ?? 0) / 2;
      } else {
        return { ok: false, system: 'tangent', raw, error: `Окружность/узел '${nodeName}' не найдены для tangent cs.` };
      }
      if (r <= 0) {
        return { ok: false, system: 'tangent', raw, error: `Нулевой или отрицательный радиус для tangent cs (${nodeName}).` };
      }
      const extPt = resolveTikzCoord(pointRaw, nextCtx);
      if (!extPt.ok) {
        return { ok: false, system: 'tangent', raw, error: `Не удалось вычислить point в tangent cs: ${extPt.error}` };
      }
      const solRes = kv.solution !== undefined ? evalPgfMath(kv.solution, env) : { ok: true as const, value: 1 };
      const solution = solRes.ok && Math.trunc(solRes.value) === 2 ? 2 : 1;
      const dx = extPt.x - cx;
      const dy = extPt.y - cy;
      const d = Math.hypot(dx, dy);
      if (d < r - 1e-9) {
        return { ok: false, system: 'tangent', raw, error: 'Точка лежит строго внутри окружности (касательная не существует).' };
      }
      const baseAngle = Math.atan2(dy, dx);
      const ratio = Math.max(-1, Math.min(1, r / Math.max(d, r)));
      const offset = Math.acos(ratio);
      const phi = solution === 1 ? baseAngle + offset : baseAngle - offset;
      return {
        ok: true,
        x: cleanZero(cx + r * Math.cos(phi)),
        y: cleanZero(cy + r * Math.sin(phi)),
        system: 'tangent',
        isRelative: false,
        editability: 'derived-zero-dof',
        raw,
      };
    }

    if (csName === 'intersection cs') {
      const kv = parseCsKeyValues(csBody);
      const l1 = kv['first line'];
      const l2 = kv['second line'];
      if (!l1 || !l2) {
        return { ok: false, system: 'intersection', raw, error: 'Требуются first line и second line в intersection cs.' };
      }
      const seg1 = parseLineSegmentEndpoints(l1, nextCtx);
      const seg2 = parseLineSegmentEndpoints(l2, nextCtx);
      if (!seg1 || !seg2) {
        return { ok: false, system: 'intersection', raw, error: 'Некорректные отрезки в intersection cs.' };
      }
      const hit = lineLineIntersection(seg1[0], seg1[1], seg2[0], seg2[1]);
      if (!hit) {
        return { ok: false, system: 'intersection', raw, error: 'Отрезки параллельны или вырождены в intersection cs.' };
      }
      return {
        ok: true,
        x: hit.x,
        y: hit.y,
        system: 'intersection',
        isRelative: false,
        editability: 'derived-zero-dof',
        raw,
      };
    }

    // 6. Implicit polar `(angle:r)` or `(angle:rx and ry)`
    if (nextCtx.scalarBasis2d) {
      return { ok: false, system: 'polar', raw, error: 'Полярные координаты с изменённым базисом x/y не вычисляются в эскизе.' };
    }
    const angRaw = inner.slice(0, csColon).trim();
    const radRaw = inner.slice(csColon + 1).trim();
    const angRes = evalPgfMath(angRaw, env);
    if (!angRes.ok) {
      return { ok: false, system: 'polar', raw, error: `Ошибка угла '${angRaw}' в полярной координате.` };
    }
    const theta = angRes.value * DEG_TO_RAD;
    const andMatch = /^([\s\S]+?)\s+and\s+([\s\S]+)$/i.exec(radRaw);
    if (andMatch) {
      const rxRes = evalPgfMath(andMatch[1], env);
      const ryRes = evalPgfMath(andMatch[2], env);
      if (!rxRes.ok || !ryRes.ok) {
        return { ok: false, system: 'polar', raw, error: 'Ошибка радиусов в эллиптической полярной координате.' };
      }
      return {
        ok: true,
        x: cleanZero(rxRes.value * Math.cos(theta)),
        y: cleanZero(ryRes.value * Math.sin(theta)),
        system: 'polar',
        isRelative: false,
        editability: hasParamOrMacroRef(inner) ? 'parametric-var' : 'free-literal',
        raw,
      };
    }
    const rRes = evalPgfMath(radRaw, env);
    if (!rRes.ok) {
      return { ok: false, system: 'polar', raw, error: `Ошибка радиуса '${radRaw}' в полярной координате.` };
    }
    return {
      ok: true,
      x: cleanZero(rRes.value * Math.cos(theta)),
      y: cleanZero(rRes.value * Math.sin(theta)),
      system: 'polar',
      isRelative: false,
      editability: hasParamOrMacroRef(inner) ? 'parametric-var' : 'free-literal',
      raw,
    };
  }

  // 7. Perpendicular `(A |- B)` or `(A -| B)`
  const perpV = findTopLevelToken(inner, '|-');
  if (perpV !== -1) {
    const aRaw = inner.slice(0, perpV).trim();
    const bRaw = inner.slice(perpV + 2).trim();
    const aPt = resolveTikzCoord(aRaw.startsWith('(') ? aRaw : `(${aRaw})`, nextCtx);
    const bPt = resolveTikzCoord(bRaw.startsWith('(') ? bRaw : `(${bRaw})`, nextCtx);
    if (!aPt.ok || !bPt.ok) {
      return { ok: false, system: 'perpendicular', raw, error: 'Не удалось вычислить (A |- B).' };
    }
    return {
      ok: true,
      x: aPt.x,
      y: bPt.y,
      system: 'perpendicular',
      isRelative: false,
      editability: 'derived-zero-dof',
      raw,
    };
  }
  const perpH = findTopLevelToken(inner, '-|');
  if (perpH !== -1) {
    const aRaw = inner.slice(0, perpH).trim();
    const bRaw = inner.slice(perpH + 2).trim();
    const aPt = resolveTikzCoord(aRaw.startsWith('(') ? aRaw : `(${aRaw})`, nextCtx);
    const bPt = resolveTikzCoord(bRaw.startsWith('(') ? bRaw : `(${bRaw})`, nextCtx);
    if (!aPt.ok || !bPt.ok) {
      return { ok: false, system: 'perpendicular', raw, error: 'Не удалось вычислить (A -| B).' };
    }
    return {
      ok: true,
      x: bPt.x,
      y: aPt.y,
      system: 'perpendicular',
      isRelative: false,
      editability: 'derived-zero-dof',
      raw,
    };
  }

  // 8. Implicit Cartesian `(x, y)` or 3D `(x, y, z)`
  const parts = splitTopLevelCommas(inner);
  if (parts.length === 2 || parts.length === 3) {
    const xRes = evalPgfMath(parts[0], env);
    const yRes = evalPgfMath(parts[1], env);
    if (!xRes.ok || !yRes.ok) {
      return {
        ok: false,
        system: 'implicit',
        raw,
        error: `Ошибка вычисления координаты '${inner}': ${!xRes.ok ? xRes.error : !yRes.ok ? yRes.error : ''}`,
      };
    }
    const isParam = hasParamOrMacroRef(inner) || hasMathOperatorsOrCalls(inner);
    if (parts.length === 3) {
      const zRes = evalPgfMath(parts[2], env);
      if (!zRes.ok) {
        return { ok: false, system: 'implicit', raw, error: `Ошибка z-координаты: ${zRes.error}` };
      }
      const p = project3d(xRes.value, yRes.value, zRes.value, basis);
      return {
        ok: true,
        x: p.x,
        y: p.y,
        z: cleanZero(zRes.value),
        system: 'xyz',
        isRelative: false,
        editability: isParam ? 'parametric-var' : 'free-literal',
        raw,
      };
    }
    let x = xRes.value;
    let y = yRes.value;
    const scalarBasis = nextCtx.scalarBasis2d;
    if (scalarBasis) {
      const xLength = parseScalarBasisPhysicalLengthCm(parts[0]);
      const yLength = parseScalarBasisPhysicalLengthCm(parts[1]);
      if (xLength !== null && yLength !== null) {
        x = xLength;
        y = yLength;
      } else if (scalarBasis.x !== null && scalarBasis.y !== null &&
          parts.every((component) => isDimensionlessBasisExpression(component, nextCtx, env))) {
        x *= scalarBasis.x;
        y *= scalarBasis.y;
      } else {
        return { ok: false, system: 'implicit', raw, error: 'Не удалось однозначно определить координату при изменённом базисе x/y.' };
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { ok: false, system: 'implicit', raw, error: 'Координата выходит за допустимый диапазон.' };
      }
    }
    return {
      ok: true,
      x: cleanZero(x),
      y: cleanZero(y),
      system: 'implicit',
      isRelative: false,
      editability: isParam ? 'parametric-var' : 'free-literal',
      raw,
    };
  }

  // 9. Named intersection `(I-k)`
  if (nextCtx.intersections && nextCtx.intersections[inner]) {
    const pt = nextCtx.intersections[inner];
    return {
      ok: true,
      x: cleanZero(pt.x),
      y: cleanZero(pt.y),
      system: 'intersection',
      isRelative: false,
      editability: 'derived-zero-dof',
      raw,
    };
  }

  // 10. Implicit node / anchor `(N)` or `(N.anchor)` or `(N.angle)`
  if (nextCtx.nodes && nextCtx.nodes[inner]) {
    const node = nextCtx.nodes[inner];
    return {
      ok: true,
      x: node.x,
      y: node.y,
      system: 'node',
      isRelative: false,
      editability: 'relational-offset',
      raw,
    };
  }
  const dotIdx = inner.indexOf('.');
  if (dotIdx !== -1) {
    const nodeName = inner.slice(0, dotIdx).trim();
    const anchorPart = inner.slice(dotIdx + 1).trim();
    const node = nextCtx.nodes?.[nodeName];
    if (node) {
      const pt = resolveNodeAnchorPoint(nodeName, node, anchorPart, env);
      if (!pt.ok) return { ok: false, system: 'node', raw, error: pt.error };
      return {
        ok: true,
        x: pt.x,
        y: pt.y,
        system: 'node',
        isRelative: false,
        editability: 'relational-offset',
        raw,
      };
    }
  }

  // Single `let` point variable `(\p1)`
  if (inner.startsWith('\\') && nextCtx.letBindings) {
    const norm = normalizePgfVarName(inner);
    const hit = nextCtx.letBindings[norm] ?? nextCtx.letBindings['\\' + norm];
    if (hit && typeof hit !== 'number') {
      return {
        ok: true,
        x: hit.x,
        y: hit.y,
        system: 'implicit',
        isRelative: false,
        editability: 'parametric-var',
        raw,
      };
    }
  }

  return { ok: false, raw, error: `Не удалось распознать координату '${raw}'.` };
}

/**
 * Evaluates TikZ path `let` bindings such as:
 * `\p1 = {(A)}, \n1 = {veclen(\x1, \y1)} in`
 * Automatically populates `\xK`, `\yK` for every point binding `\pK`.
 */
export function evalPathLetBindings(rawLet: string, ctx: CoordEvalContext): LetBindingsResult {
  let body = rawLet.trim();
  if (body.startsWith('let')) {
    body = body.slice(3).trim();
  }
  if (/\bin\s*$/.test(body)) {
    body = body.replace(/\bin\s*$/, '').trim();
  }

  const bindings: Record<string, { x: number; y: number } | number> = {
    ...(ctx.letBindings ?? {}),
  };
  const nextEnv = clonePgfMathEnv(ctx.env);

  const items = splitTopLevelCommas(body);
  for (let i = 0; i < items.length; i++) {
    const item = items[i].trim();
    if (!item) continue;
    const eqIdx = item.indexOf('=');
    if (eqIdx === -1) {
      return { ok: false, error: `Некорректная запись let '${item}' (ожидалось '=').` };
    }
    const lhsRaw = item.slice(0, eqIdx).trim();
    const rhsRaw = stripOuterBracesOnce(item.slice(eqIdx + 1));
    const lhsNorm = normalizePgfVarName(lhsRaw);

    if (lhsNorm.startsWith('p')) {
      const suffix = lhsNorm.slice(1);
      const localCtx: CoordEvalContext = { ...ctx, env: nextEnv, letBindings: bindings };
      const resolved = resolveTikzCoord(rhsRaw, localCtx);
      if (!resolved.ok) {
        return { ok: false, error: `Ошибка let-координаты '\\${lhsNorm}': ${resolved.error}` };
      }
      bindings[lhsNorm] = { x: resolved.x, y: resolved.y };
      bindings[`x${suffix}`] = resolved.x;
      bindings[`y${suffix}`] = resolved.y;
      nextEnv.vars[`x${suffix}`] = resolved.x;
      nextEnv.vars[`y${suffix}`] = resolved.y;
    } else if (lhsNorm.startsWith('n')) {
      const res = evalPgfMath(rhsRaw, nextEnv);
      if (!res.ok) {
        return { ok: false, error: `Ошибка let-числа '\\${lhsNorm}': ${res.error}` };
      }
      bindings[lhsNorm] = res.value;
      nextEnv.vars[lhsNorm] = res.value;
    } else {
      const res = evalPgfMath(rhsRaw, nextEnv);
      if (res.ok) {
        bindings[lhsNorm] = res.value;
        nextEnv.vars[lhsNorm] = res.value;
      } else {
        const localCtx: CoordEvalContext = { ...ctx, env: nextEnv, letBindings: bindings };
        const pt = resolveTikzCoord(rhsRaw, localCtx);
        if (!pt.ok) {
          return { ok: false, error: `Ошибка let-привязки '\\${lhsNorm}': ${res.error}` };
        }
        bindings[lhsNorm] = { x: pt.x, y: pt.y };
      }
    }
  }

  return { ok: true, bindings, env: nextEnv };
}

/**
 * Resolves `raw` and formats it into the requested target TikZ coordinate system.
 */
export function convertCoordSystem(
  raw: string,
  targetSystem: 'implicit' | 'polar' | 'canvas' | 'xyz',
  ctx: CoordEvalContext
): ConvertCoordResult {
  const resolved = resolveTikzCoord(raw, ctx);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }

  switch (targetSystem) {
    case 'implicit': {
      const formatted =
        resolved.z !== undefined && Math.abs(resolved.z) > 1e-9
          ? `(${formatCoordNum(resolved.x)}, ${formatCoordNum(resolved.y)}, ${formatCoordNum(resolved.z)})`
          : `(${formatCoordNum(resolved.x)}, ${formatCoordNum(resolved.y)})`;
      return { ok: true, formatted, resolved };
    }
    case 'polar': {
      const r = Math.hypot(resolved.x, resolved.y);
      let angle = Math.atan2(resolved.y, resolved.x) * RAD_TO_DEG;
      if (angle < 0) angle += 360;
      const formatted = `(${formatCoordNum(angle)}:${formatCoordNum(r)})`;
      return { ok: true, formatted, resolved };
    }
    case 'canvas': {
      const formatted = `(canvas cs:x=${formatCoordNum(resolved.x)}cm,y=${formatCoordNum(resolved.y)}cm)`;
      return { ok: true, formatted, resolved };
    }
    case 'xyz': {
      const formatted =
        resolved.z !== undefined && Math.abs(resolved.z) > 1e-9
          ? `(xyz cs:x=${formatCoordNum(resolved.x)},y=${formatCoordNum(resolved.y)},z=${formatCoordNum(resolved.z)})`
          : `(xyz cs:x=${formatCoordNum(resolved.x)},y=${formatCoordNum(resolved.y)})`;
      return { ok: true, formatted, resolved };
    }
  }
}
