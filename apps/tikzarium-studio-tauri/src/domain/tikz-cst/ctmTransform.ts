/**
 * Wave TS-2: Affine 2D CTM stack (`shift`, `rotate`, `rotate around`, `scale`, `slant`, `cm`,
 * `reset cm`, `transform shape`, `transform canvas`, and `3d` `canvas is ... plane at ...`),
 * inverse drag projection (`CTM⁻¹`), and `PGF-TRANSFORM-CANVAS` warning scanner.
 *
 * Mirror of Rust `tikz_cst::ctm` for TypeScript callers and `StudioControlEngine`.
 * Zero external dependencies, zero `eval`/`new Function`.
 */

import { parseTikzCoordLiteralToCm } from './cleanPrimitiveBridge';
import { computeLineStarts, findMatchingBrace, offsetToLine } from './lexer';
import type { TikzStatement } from './model';
import { parseTikzCst } from './parser';
import { parsePgfKeysAst, stripOuterBraces } from './pgfkeysCascade';
import type { PgfKeyEntry } from './pgfkeysCascade';

/** 2D affine matrix `[a, b, c, d, tx, ty]` mapping `x' = a*x + c*y + tx, y' = b*x + d*y + ty`. */
export type Affine2D = readonly [number, number, number, number, number, number];

export const IDENTITY_AFFINE: Affine2D = [1, 0, 0, 1, 0, 0];

export interface Basis3D {
  ex: readonly [number, number];
  ey: readonly [number, number];
  ez: readonly [number, number];
}

/** Scalar TikZ coordinate vectors in centimetres per unit. A null axis is unresolved in 2D. */
export interface ScalarBasis2D {
  readonly x: number | null;
  readonly y: number | null;
}

const DEFAULT_SCALAR_BASIS_2D: ScalarBasis2D = { x: 1, y: 1 };
const PHYSICAL_LENGTH_LITERAL = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)\s*(cm|mm|pt|bp|in)$/;
const SP_PER_PT = 65_536;
const MAX_TEX_DIMENSION_SP = 1_073_741_823;
const TEX_POINTS_PER_UNIT: Readonly<Record<string, readonly [number, number]>> = {
  cm: [7227, 254], mm: [7227, 2540], pt: [1, 1], bp: [7227, 7200], in: [7227, 100],
};
const CM_PER_SP = 2.54 / 72.27 / SP_PER_PT;
const TEX_DEFAULT_SCALAR_UNIT = Math.floor(SP_PER_PT * 7227 / 254) * CM_PER_SP;

export function isDefaultScalarBasis(basis: ScalarBasis2D) {
  return [basis.x, basis.y].every((unit) => unit === 1 || unit === TEX_DEFAULT_SCALAR_UNIT);
}

/** Default PGF 3D projection basis (`x=(1cm,0)`, `y=(0,1cm)`, `z=(-3.85mm,-3.85mm)`). */
export const DEFAULT_BASIS_3D: Basis3D = {
  ex: [1, 0],
  ey: [0, 1],
  ez: [-0.385, -0.385],
};

export interface CtmState {
  ctm: Affine2D;
  basis3d: Basis3D;
  scalarBasis2d?: ScalarBasis2D;
  hasUnresolvedScalarBasisShift?: true;
  transformShape: boolean;
  transformCanvas?: Affine2D;
  hasTransformCanvasWarning: boolean;
  resetApplied: boolean;
  compoundClipRule?: 'evenodd' | 'nonzero' | false;
  canvasPlane?: 'xy' | 'xz' | 'yz';
  canvasPlaneOffset?: number;
}

export interface TransformCanvasWarning {
  lineNumber: number;
  startOffset: number;
  endOffset: number;
  snippet: string;
}

function cleanZero(v: number): number {
  return Math.abs(v) < 1e-12 ? 0 : v;
}

function formatSvgNum(v: number): string {
  const c = cleanZero(v);
  if (Number.isInteger(c)) return String(c);
  return Number(c.toFixed(6)).toString();
}

/** Composes two 2D affine matrices (`m1 * m2`, applying `m2` first, then `m1`). */
export function multiplyAffine(m1: Affine2D, m2: Affine2D): Affine2D {
  const [a1, b1, c1, d1, tx1, ty1] = m1;
  const [a2, b2, c2, d2, tx2, ty2] = m2;
  return [
    cleanZero(a1 * a2 + c1 * b2),
    cleanZero(b1 * a2 + d1 * b2),
    cleanZero(a1 * c2 + c1 * d2),
    cleanZero(b1 * c2 + d1 * d2),
    cleanZero(a1 * tx2 + c1 * ty2 + tx1),
    cleanZero(b1 * tx2 + d1 * ty2 + ty1),
  ];
}

/** Applies a 2D affine matrix to a point `(x, y)`. */
export function applyAffinePoint(
  ctm: Affine2D,
  x: number,
  y: number
): { x: number; y: number } {
  return {
    x: cleanZero(ctm[0] * x + ctm[2] * y + ctm[4]),
    y: cleanZero(ctm[1] * x + ctm[3] * y + ctm[5]),
  };
}

/** Determinant of the linear 2×2 part of `ctm`. */
export function affineDeterminant(ctm: Affine2D): number {
  return ctm[0] * ctm[3] - ctm[1] * ctm[2];
}

/** Returns `ctm⁻¹`, or `null` when singular (`|det| <= 1e-9` or non-finite). */
export function invertAffine(ctm: Affine2D): Affine2D | null {
  const det = affineDeterminant(ctm);
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-9) {
    return null;
  }
  const invDet = 1 / det;
  const [a, b, c, d, tx, ty] = ctm;
  return [
    cleanZero(d * invDet),
    cleanZero(-b * invDet),
    cleanZero(-c * invDet),
    cleanZero(a * invDet),
    cleanZero((c * ty - d * tx) * invDet),
    cleanZero((b * tx - a * ty) * invDet),
  ];
}

/** Formats a 2D affine matrix as an SVG `transform="matrix(...)"` string. */
export function affineToSvgTransform(ctm: Affine2D): string {
  return `matrix(${formatSvgNum(ctm[0])} ${formatSvgNum(ctm[1])} ${formatSvgNum(ctm[2])} ${formatSvgNum(ctm[3])} ${formatSvgNum(ctm[4])} ${formatSvgNum(ctm[5])})`;
}

/** Inverts a world-space displacement vector `(dxCm, dyCm)` into local coordinates via `CTM⁻¹`. */
export function invertWorldDeltaToLocalCm(
  ctm: Affine2D,
  dxCm: number,
  dyCm: number
): { dx: number; dy: number } | null {
  const inv = invertAffine(ctm);
  if (!inv) return null;
  return {
    dx: cleanZero(inv[0] * dxCm + inv[2] * dyCm),
    dy: cleanZero(inv[1] * dxCm + inv[3] * dyCm),
  };
}

function makeTranslate(tx: number, ty: number): Affine2D {
  return [1, 0, 0, 1, tx, ty];
}

function makeRotateDeg(deg: number): Affine2D {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [cleanZero(cos), cleanZero(sin), cleanZero(-sin), cleanZero(cos), 0, 0];
}

function makeScale(sx: number, sy: number): Affine2D {
  return [sx, 0, 0, sy, 0, 0];
}

function parseFiniteNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseAngleDeg(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = stripOuterBraces(raw).trim().replace(/deg$/i, '').trim();
  return parseFiniteNumber(cleaned);
}

function parseLengthCm(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = stripOuterBraces(raw).trim();
  return parseTikzCoordLiteralToCm(cleaned);
}

/** A literal physical coordinate. A bare number belongs to the active coordinate basis instead. */
export function parseScalarBasisPhysicalLengthCm(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const literal = PHYSICAL_LENGTH_LITERAL.exec(stripOuterBraces(raw).trim());
  if (!literal) return null;
  const [, sign, number, unit] = literal;
  const magnitude = number.replace(/^\./, '0.').replace(/\.$/, '.0');
  return parseTikzCoordLiteralToCm(`${sign}${magnitude}${unit}`);
}

function splitTopLevelByChar(raw: string, sepCharCode: number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === 40 || ch === 91 || ch === 123) {
      depth++;
    } else if (ch === 41 || ch === 93 || ch === 125) {
      if (depth > 0) depth--;
    } else if (ch === sepCharCode && depth === 0) {
      parts.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(raw.slice(start).trim());
  return parts;
}

function parseCoordPairCm(raw: string | undefined, scalarBasis?: ScalarBasis2D): [number, number] | null {
  if (!raw) return null;
  let s = stripOuterBraces(raw).trim();
  if (s.startsWith('(') && s.endsWith(')')) {
    s = s.slice(1, -1).trim();
  }
  const parts = splitTopLevelByChar(s, 44); // ','
  if (parts.length !== 2) return null;
  if (scalarBasis) {
    const xLength = parseScalarBasisPhysicalLengthCm(parts[0]);
    const yLength = parseScalarBasisPhysicalLengthCm(parts[1]);
    if (xLength !== null && yLength !== null) return [xLength, yLength];
    const x = parseFiniteNumber(stripOuterBraces(parts[0]));
    const y = parseFiniteNumber(stripOuterBraces(parts[1]));
    if (x === null || y === null || scalarBasis.x === null || scalarBasis.y === null) return null;
    const projected: [number, number] = [x * scalarBasis.x, y * scalarBasis.y];
    return projected.every(Number.isFinite) ? projected : null;
  }
  const x = parseLengthCm(parts[0]);
  const y = parseLengthCm(parts[1]);
  if (x === null || y === null) return null;
  return [x, y];
}

function parseCmMatrixValue(raw: string | undefined, scalarBasis?: ScalarBasis2D): Affine2D | null {
  if (!raw) return null;
  const inner = stripOuterBraces(raw).trim();
  const parts = splitTopLevelByChar(inner, 44); // ','
  if (parts.length !== 5) return null;
  const a = parseFiniteNumber(parts[0]);
  const b = parseFiniteNumber(parts[1]);
  const c = parseFiniteNumber(parts[2]);
  const d = parseFiniteNumber(parts[3]);
  const t = parseCoordPairCm(parts[4], scalarBasis);
  if (a === null || b === null || c === null || d === null || t === null) return null;
  return [a, b, c, d, t[0], t[1]];
}

function parseRotateAroundValue(raw: string | undefined, scalarBasis?: ScalarBasis2D): Affine2D | null {
  if (!raw) return null;
  const inner = stripOuterBraces(raw).trim();
  const parts = splitTopLevelByChar(inner, 58); // ':'
  if (parts.length !== 2) return null;
  const deg = parseAngleDeg(parts[0]);
  const center = parseCoordPairCm(parts[1], scalarBasis);
  if (deg === null || center === null) return null;
  const [cx, cy] = center;
  return multiplyAffine(
    makeTranslate(cx, cy),
    multiplyAffine(makeRotateDeg(deg), makeTranslate(-cx, -cy))
  );
}

function buildPlaneMatrix(
  plane: 'xy' | 'xz' | 'yz',
  offsetCm: number,
  basis: Basis3D
): Affine2D {
  if (plane === 'xy') {
    return [
      basis.ex[0],
      basis.ex[1],
      basis.ey[0],
      basis.ey[1],
      cleanZero(offsetCm * basis.ez[0]),
      cleanZero(offsetCm * basis.ez[1]),
    ];
  }
  if (plane === 'xz') {
    return [
      basis.ex[0],
      basis.ex[1],
      basis.ez[0],
      basis.ez[1],
      cleanZero(offsetCm * basis.ey[0]),
      cleanZero(offsetCm * basis.ey[1]),
    ];
  }
  return [
    basis.ey[0],
    basis.ey[1],
    basis.ez[0],
    basis.ez[1],
    cleanZero(offsetCm * basis.ex[0]),
    cleanZero(offsetCm * basis.ex[1]),
  ];
}

function stripOptionalOuterBrackets(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('[') && s.endsWith(']')) {
    return s.slice(1, -1);
  }
  return s;
}

const CANVAS_PLANE_RE = /^canvas\s+is\s+(xy|xz|yz)\s+plane\s+at\s+([xyz])$/i;

function cloneBasis(b: Basis3D): Basis3D {
  return {
    ex: [b.ex[0], b.ex[1]],
    ey: [b.ey[0], b.ey[1]],
    ez: [b.ez[0], b.ez[1]],
  };
}

function readScalarBasisAxis(key: string): keyof ScalarBasis2D | undefined {
  if (key === 'x' || key === '/tikz/x') return 'x';
  if (key === 'y' || key === '/tikz/y') return 'y';
  return undefined;
}

function assignScalarBasisAxis(base: ScalarBasis2D | undefined, axis: keyof ScalarBasis2D, raw: string | undefined): ScalarBasis2D {
  const literal = PHYSICAL_LENGTH_LITERAL.exec(stripOuterBraces(raw ?? '').trim());
  let scale: number | null = null;
  if (literal) {
    const [, sign, magnitude, unit] = literal;
    const [numerator, denominator] = TEX_POINTS_PER_UNIT[unit];
    // TeX rounds the decimal before converting the dimension to integer scaled points.
    // In a small picture basis that rounding is multiplied by every coordinate value.
    const scaled = Math.round(Number(magnitude) * SP_PER_PT);
    const sp = Math.floor(scaled * numerator / denominator);
    if (sp > 0 && sp <= MAX_TEX_DIMENSION_SP) {
      scale = (sign === '-' ? -sp : sp) * CM_PER_SP;
    }
  }
  return { ...(base ?? DEFAULT_SCALAR_BASIS_2D), [axis]: scale };
}

/**
 * Parses TikZ scope/picture transform options into a composable `CtmState` delta.
 * Supports `shift`, `xshift`, `yshift`, `rotate`, `rotate around`, `scale`, `xscale`,
 * `yscale`, `xslant`, `yslant`, `cm`, `reset cm`, `transform shape`, `transform canvas`,
 * `x`/`y`/`z` 3D basis vectors, and `canvas is xy|xz|yz plane at ...`.
 */
export function parseScopeCtmDelta(
  optionsSrc: string,
  baseBasis: Basis3D = DEFAULT_BASIS_3D,
  baseScalarBasis2d?: ScalarBasis2D,
  insideCanvasPlane = false,
): CtmState {
  const inner = stripOptionalOuterBrackets(optionsSrc);
  const entries = parsePgfKeysAst(inner, 0);
  const usesCanvasPlane = insideCanvasPlane || entries.some(({ keyName, handler }) => !handler && CANVAS_PLANE_RE.test(keyName.trim()));

  let ctm: Affine2D = IDENTITY_AFFINE;
  const basis3d: Basis3D = cloneBasis(baseBasis);
  let scalarBasis2d = baseScalarBasis2d;
  let hasUnresolvedScalarBasisShift = false;
  let transformShape = false;
  let transformCanvas: Affine2D | undefined;
  let hasTransformCanvasWarning = false;
  let resetApplied = false;
  let compoundClipRule: CtmState['compoundClipRule'];
  let canvasPlane: 'xy' | 'xz' | 'yz' | undefined;
  let canvasPlaneOffset: number | undefined;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.handler) {
      compoundClipRule = false;
      continue;
    }
    const key = entry.keyName.trim();
    const val = entry.valueRaw;
    // Keep 3D canvas-plane and vector CTMs on their pre-existing projection path.
    const scalarShiftBasis = !usesCanvasPlane && scalarBasis2d?.x !== null && scalarBasis2d?.y !== null
      ? scalarBasis2d : undefined;
    if (val === undefined && (key === 'even odd rule' || key === 'nonzero rule')) {
      if (compoundClipRule !== false) compoundClipRule = key === 'even odd rule' ? 'evenodd' : 'nonzero';
      continue;
    }
    if (key === 'shift') {
      const pair = parseCoordPairCm(val, scalarShiftBasis);
      if (pair) ctm = multiplyAffine(ctm, makeTranslate(pair[0], pair[1]));
      else {
        compoundClipRule = false;
        hasUnresolvedScalarBasisShift = true;
      }
      continue;
    }
    // The compound preview only resolves literal winding and shifts in a default basis.
    if (key !== 'clip') compoundClipRule = false;

    if (key === 'reset cm') {
      ctm = IDENTITY_AFFINE;
      resetApplied = true;
      hasUnresolvedScalarBasisShift = false;
      continue;
    }

    if (key === 'transform shape') {
      if (val === undefined) {
        transformShape = true;
      } else {
        const lower = stripOuterBraces(val).trim().toLowerCase();
        transformShape = lower !== 'false';
      }
      continue;
    }

    if (key === 'transform canvas') {
      hasTransformCanvasWarning = true;
      if (val !== undefined) {
        const canvasInner = stripOuterBraces(val);
        const sub = parseScopeCtmDelta(canvasInner, basis3d, scalarBasis2d, usesCanvasPlane);
        transformCanvas = transformCanvas
          ? multiplyAffine(transformCanvas, sub.ctm)
          : sub.ctm;
      }
      continue;
    }

    if (key === 'xshift') {
      const dx = scalarShiftBasis ? parseScalarBasisPhysicalLengthCm(val) : parseLengthCm(val);
      if (dx !== null) ctm = multiplyAffine(ctm, makeTranslate(dx, 0));
      else hasUnresolvedScalarBasisShift = true;
      continue;
    }

    if (key === 'yshift') {
      const dy = scalarShiftBasis ? parseScalarBasisPhysicalLengthCm(val) : parseLengthCm(val);
      if (dy !== null) ctm = multiplyAffine(ctm, makeTranslate(0, dy));
      else hasUnresolvedScalarBasisShift = true;
      continue;
    }

    if (key === 'rotate') {
      const deg = parseAngleDeg(val);
      if (deg !== null) ctm = multiplyAffine(ctm, makeRotateDeg(deg));
      continue;
    }

    if (key === 'rotate around') {
      const mat = parseRotateAroundValue(val, scalarShiftBasis);
      if (mat) ctm = multiplyAffine(ctm, mat);
      else hasUnresolvedScalarBasisShift = true;
      continue;
    }

    if (key === 'scale') {
      const s = parseFiniteNumber(stripOuterBraces(val ?? ''));
      if (s !== null) ctm = multiplyAffine(ctm, makeScale(s, s));
      continue;
    }

    if (key === 'xscale') {
      const sx = parseFiniteNumber(stripOuterBraces(val ?? ''));
      if (sx !== null) ctm = multiplyAffine(ctm, makeScale(sx, 1));
      continue;
    }

    if (key === 'yscale') {
      const sy = parseFiniteNumber(stripOuterBraces(val ?? ''));
      if (sy !== null) ctm = multiplyAffine(ctm, makeScale(1, sy));
      continue;
    }

    if (key === 'xslant') {
      const k = parseFiniteNumber(stripOuterBraces(val ?? ''));
      if (k !== null) ctm = multiplyAffine(ctm, [1, 0, k, 1, 0, 0]);
      continue;
    }

    if (key === 'yslant') {
      const k = parseFiniteNumber(stripOuterBraces(val ?? ''));
      if (k !== null) ctm = multiplyAffine(ctm, [1, k, 0, 1, 0, 0]);
      continue;
    }

    if (key === 'cm') {
      const mat = parseCmMatrixValue(val, scalarShiftBasis);
      if (mat) ctm = multiplyAffine(ctm, mat);
      else hasUnresolvedScalarBasisShift = true;
      continue;
    }

    const scalarAxis = readScalarBasisAxis(key);
    if (scalarAxis) scalarBasis2d = assignScalarBasisAxis(scalarBasis2d, scalarAxis, val);
    if (key === 'x' || key === 'y' || key === 'z') {
      const vec = parseCoordPairCm(val);
      if (vec) {
        if (key === 'x') basis3d.ex = vec;
        else if (key === 'y') basis3d.ey = vec;
        else basis3d.ez = vec;
      }
      continue;
    }

    const planeMatch = CANVAS_PLANE_RE.exec(key);
    if (planeMatch) {
      const plane = planeMatch[1].toLowerCase() as 'xy' | 'xz' | 'yz';
      const offsetCm = parseLengthCm(val);
      if (offsetCm !== null) {
        canvasPlane = plane;
        canvasPlaneOffset = offsetCm;
        ctm = multiplyAffine(ctm, buildPlaneMatrix(plane, offsetCm, basis3d));
      }
    }
  }

  const state: CtmState = {
    ctm,
    basis3d,
    transformShape,
    hasTransformCanvasWarning,
    resetApplied,
  };
  if (scalarBasis2d !== undefined) state.scalarBasis2d = scalarBasis2d;
  if (hasUnresolvedScalarBasisShift) state.hasUnresolvedScalarBasisShift = true;
  if (transformCanvas !== undefined) state.transformCanvas = transformCanvas;
  if (compoundClipRule !== undefined) state.compoundClipRule = compoundClipRule;
  if (canvasPlane !== undefined) state.canvasPlane = canvasPlane;
  if (canvasPlaneOffset !== undefined) state.canvasPlaneOffset = canvasPlaneOffset;
  return state;
}

function hasTransformShapeOption(optionsSrc: string): 'true' | 'false' | 'unset' {
  const inner = stripOptionalOuterBrackets(optionsSrc);
  const entries = parsePgfKeysAst(inner, 0);
  let flag: 'true' | 'false' | 'unset' = 'unset';
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.handler && e.keyName.trim() === 'transform shape') {
      if (e.valueRaw === undefined) {
        flag = 'true';
      } else {
        flag = stripOuterBraces(e.valueRaw).trim().toLowerCase() === 'false' ? 'false' : 'true';
      }
    }
  }
  return flag;
}

function composeCtmStates(parent: CtmState, delta: CtmState, rawOptionsSrc?: string): CtmState {
  const shapeOverride = rawOptionsSrc ? hasTransformShapeOption(rawOptionsSrc) : 'unset';
  const nextTransformShape =
    shapeOverride === 'unset' ? parent.transformShape : shapeOverride === 'true';

  const nextCtm = delta.resetApplied
    ? delta.ctm
    : multiplyAffine(parent.ctm, delta.ctm);

  let nextTransformCanvas: Affine2D | undefined = parent.transformCanvas;
  if (delta.transformCanvas !== undefined) {
    nextTransformCanvas = nextTransformCanvas
      ? multiplyAffine(nextTransformCanvas, delta.transformCanvas)
      : delta.transformCanvas;
  }

  const next: CtmState = {
    ctm: nextCtm,
    basis3d: cloneBasis(delta.basis3d),
    transformShape: nextTransformShape,
    hasTransformCanvasWarning: parent.hasTransformCanvasWarning || delta.hasTransformCanvasWarning,
    resetApplied: delta.resetApplied,
  };
  if (delta.scalarBasis2d !== undefined) next.scalarBasis2d = delta.scalarBasis2d;
  if (delta.hasUnresolvedScalarBasisShift || (!delta.resetApplied && parent.hasUnresolvedScalarBasisShift)) {
    next.hasUnresolvedScalarBasisShift = true;
  }
  if (nextTransformCanvas !== undefined) next.transformCanvas = nextTransformCanvas;
  const compoundClipRule = parent.compoundClipRule === false ? false : delta.compoundClipRule ?? parent.compoundClipRule;
  if (compoundClipRule !== undefined) next.compoundClipRule = compoundClipRule;
  if (delta.canvasPlane !== undefined) {
    next.canvasPlane = delta.canvasPlane;
    next.canvasPlaneOffset = delta.canvasPlaneOffset;
  } else if (parent.canvasPlane !== undefined) {
    next.canvasPlane = parent.canvasPlane;
    next.canvasPlaneOffset = parent.canvasPlaneOffset;
  }
  return next;
}

/**
 * Computes the effective `CtmState` for every CST statement inside all `tikzpicture` blocks,
 * keyed by `statementId` (`Record<string, CtmState>`).
 */
export function computeScopeCtmStack(source: string): Record<string, CtmState> {
  const doc = parseTikzCst(source);
  const result: Record<string, CtmState> = {};

  const walk = (statements: readonly TikzStatement[], current: CtmState): void => {
    for (let i = 0; i < statements.length; i++) {
      const stmt = statements[i];
      let effective = current;
      if (stmt.optionsSpan) {
        const optSrc = source.slice(stmt.optionsSpan.start, stmt.optionsSpan.end);
        const delta = parseScopeCtmDelta(optSrc, current.basis3d, current.scalarBasis2d, current.canvasPlane !== undefined);
        effective = composeCtmStates(current, delta, optSrc);
      }

      result[stmt.id] = effective;

      if (stmt.children.length > 0) {
        const childBase =
          stmt.kind === 'scope' || stmt.kind === 'layer' || stmt.kind === 'axis'
            ? effective
            : current;
        walk(stmt.children, childBase);
      }
    }
  };

  for (let i = 0; i < doc.pictures.length; i++) {
    const pic = doc.pictures[i];
    const rootState: CtmState = {
      ctm: IDENTITY_AFFINE,
      basis3d: cloneBasis(DEFAULT_BASIS_3D),
      transformShape: false,
      hasTransformCanvasWarning: false,
      resetApplied: false,
    };
    let picState = rootState;
    if (pic.optionsSpan) {
      const optSrc = source.slice(pic.optionsSpan.start, pic.optionsSpan.end);
      const delta = parseScopeCtmDelta(optSrc, rootState.basis3d);
      picState = composeCtmStates(rootState, delta, optSrc);
    }
    walk(pic.statements, picState);
  }

  return result;
}

function scanEntriesForTransformCanvas(
  source: string,
  lineStarts: readonly number[],
  entries: readonly PgfKeyEntry[],
  out: TransformCanvasWarning[]
): void {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry.handler && entry.keyName.trim() === 'transform canvas') {
      out.push({
        lineNumber: offsetToLine(lineStarts, entry.entryStart),
        startOffset: entry.entryStart,
        endOffset: entry.entryEnd,
        snippet: source.slice(entry.entryStart, entry.entryEnd),
      });
      continue;
    }

    if (
      (entry.handler === 'style' ||
        entry.handler === 'append-style' ||
        entry.handler === 'prefix-style') &&
      entry.valueRaw !== undefined &&
      entry.valueStart !== undefined
    ) {
      const rawVal = entry.valueRaw;
      if (
        rawVal.length >= 2 &&
        rawVal.startsWith('{') &&
        findMatchingBrace(rawVal, 0, rawVal.length) === rawVal.length
      ) {
        const inner = rawVal.slice(1, -1);
        const nested = parsePgfKeysAst(inner, entry.valueStart + 1);
        scanEntriesForTransformCanvas(source, lineStarts, nested, out);
      }
    }
  }
}

/**
 * Finds all active `transform canvas={...}` usages outside comments and verbatim blocks
 * (including preamble `\tikzset`, `tikzpicture`/`scope` options, statement options, and styles).
 */
export function findTransformCanvasWarnings(source: string): TransformCanvasWarning[] {
  const doc = parseTikzCst(source);
  const lineStarts = computeLineStarts(source);
  const warnings: TransformCanvasWarning[] = [];

  for (let i = 0; i < doc.preamble.length; i++) {
    const item = doc.preamble[i];
    if ((item.kind === 'tikzset' || item.kind === 'pgfplotsset') && item.argSpan) {
      const inner = source.slice(item.argSpan.start + 1, item.argSpan.end - 1);
      const entries = parsePgfKeysAst(inner, item.argSpan.start + 1);
      scanEntriesForTransformCanvas(source, lineStarts, entries, warnings);
    }
  }

  const walkStatements = (statements: readonly TikzStatement[]): void => {
    for (let i = 0; i < statements.length; i++) {
      const stmt = statements[i];
      if (stmt.optionsSpan) {
        const inner = source.slice(stmt.optionsSpan.start + 1, stmt.optionsSpan.end - 1);
        const entries = parsePgfKeysAst(inner, stmt.optionsSpan.start + 1);
        scanEntriesForTransformCanvas(source, lineStarts, entries, warnings);
      }
      if (stmt.kind === 'package' && (stmt.head === '\\tikzset' || stmt.head === '\\pgfplotsset')) {
        const raw = source.slice(stmt.span.start, stmt.span.end);
        const open = raw.indexOf('{');
        if (open !== -1) {
          const close = findMatchingBrace(raw, open, raw.length);
          if (close !== -1) {
            const inner = raw.slice(open + 1, close - 1);
            const entries = parsePgfKeysAst(inner, stmt.span.start + open + 1);
            scanEntriesForTransformCanvas(source, lineStarts, entries, warnings);
          }
        }
      }
      if (stmt.children.length > 0) {
        walkStatements(stmt.children);
      }
    }
  };

  for (let i = 0; i < doc.pictures.length; i++) {
    const pic = doc.pictures[i];
    if (pic.optionsSpan) {
      const inner = source.slice(pic.optionsSpan.start + 1, pic.optionsSpan.end - 1);
      const entries = parsePgfKeysAst(inner, pic.optionsSpan.start + 1);
      scanEntriesForTransformCanvas(source, lineStarts, entries, warnings);
    }
    walkStatements(pic.statements);
  }

  return warnings;
}
