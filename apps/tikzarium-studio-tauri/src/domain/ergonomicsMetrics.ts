/**
 * Deterministic quantitative HCI ergonomics metrics engine.
 * Models Fitts's Law (2D directional Shannon formulation, ISO 9241-411),
 * Steering Law, KLM-GOMS predicted task time, visual-angle saccade amplitude,
 * Hick-Hyman choice entropy, Tullis alignment-grid entropy, and WCAG 2.2 SC 2.5.8
 * minimum target-size auditing.
 */

export const CSS_PX_TO_MM_96DPI = 25.4 / 96;
export const DEFAULT_VIEWING_DISTANCE_MM = 600;
export const WCAG_MIN_TARGET_PX = 24;
export const DESKTOP_MIN_TARGET_PX = 28;

export interface UiRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface FittsMoveMetrics {
  distancePx: number;
  distanceMm: number;
  visualAngleDeg: number;
  effectiveWidthPx: number;
  indexOfDifficultyBits: number;
  predictedPointingSec: number;
}

export type KlmOperator =
  | { kind: 'P'; target: UiRect; from: Point2D; label?: string }
  | { kind: 'K'; count?: number; label?: string }
  | { kind: 'H'; label?: string }
  | { kind: 'M'; count?: number; label?: string }
  | { kind: 'click'; label?: string };

export interface KlmWorkflowSummary {
  clicks: number;
  keystrokes: number;
  homingSwitches: number;
  mentalPreps: number;
  totalPointerDistancePx: number;
  totalPointerDistanceMm: number;
  totalFittsIdBits: number;
  maxSaccadeDeg: number;
  predictedTimeSec: number;
}

export interface AlignmentEntropyResult {
  entropyXBits: number;
  entropyYBits: number;
  totalBits: number;
  distinctXColumns: number;
  distinctYRows: number;
}

export const KLM_CONSTANTS = {
  fittsA: 0.1,
  fittsB: 0.15,
  keystrokeSec: 0.2,
  clickSec: 0.1,
  homingSec: 0.4,
  mentalPrepSec: 1.2,
} as const;

export function rectCenter(r: UiRect): Point2D {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

export function euclideanDistance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Converts CSS pixel distance (at 96 DPI) to physical millimeters. */
export function pxToMm(px: number): number {
  return Math.max(0, px) * CSS_PX_TO_MM_96DPI;
}

/**
 * Converts a screen-space saccade amplitude (px) to visual angle in degrees
 * at the given viewing distance (default 600 mm desktop reference).
 */
export function pxToVisualAngleDeg(
  px: number,
  viewingDistanceMm = DEFAULT_VIEWING_DISTANCE_MM
): number {
  const mm = pxToMm(px);
  if (mm <= 0 || viewingDistanceMm <= 0) return 0;
  return 2 * Math.atan(mm / (2 * viewingDistanceMm)) * (180 / Math.PI);
}

/**
 * Computes 2D directional effective width of `target` along the approach ray from `from`
 * to `rectCenter(target)` (MacKenzie & Buxton / ISO 9241-411 ray-extent approximation).
 */
export function directionalEffectiveWidth(from: Point2D, target: UiRect): number {
  const w = Math.max(1, target.width);
  const h = Math.max(1, target.height);
  const c = rectCenter(target);
  const dx = Math.abs(c.x - from.x);
  const dy = Math.abs(c.y - from.y);
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return Math.min(w, h);
  const ux = dx / d;
  const uy = dy / d;
  const wx = ux > 1e-9 ? w / ux : Number.POSITIVE_INFINITY;
  const wy = uy > 1e-9 ? h / uy : Number.POSITIVE_INFINITY;
  return Math.min(wx, wy);
}

/** Shannon Fitts's Law formulation for a single 2D pointer acquisition move. */
export function computeFittsMove(
  from: Point2D,
  target: UiRect,
  viewingDistanceMm = DEFAULT_VIEWING_DISTANCE_MM
): FittsMoveMetrics {
  const c = rectCenter(target);
  const distancePx = euclideanDistance(from, c);
  const distanceMm = pxToMm(distancePx);
  const visualAngleDeg = pxToVisualAngleDeg(distancePx, viewingDistanceMm);
  const effectiveWidthPx = directionalEffectiveWidth(from, target);
  const indexOfDifficultyBits =
    distancePx <= 1e-9 ? 0 : Math.log2(1 + distancePx / effectiveWidthPx);
  const predictedPointingSec =
    distancePx <= 1e-9 ? 0 : KLM_CONSTANTS.fittsA + KLM_CONSTANTS.fittsB * indexOfDifficultyBits;
  return {
    distancePx,
    distanceMm,
    visualAngleDeg,
    effectiveWidthPx,
    indexOfDifficultyBits,
    predictedPointingSec,
  };
}

/** Accot-Zhai Steering Law index of difficulty for constrained drag / slider motion. */
export function computeSteeringId(pathLengthPx: number, tunnelWidthPx: number): number {
  if (pathLengthPx <= 0 || tunnelWidthPx <= 0) return 0;
  return pathLengthPx / tunnelWidthPx;
}

/** Evaluates a sequence of KLM-GOMS operators into cumulative motor & time metrics. */
export function evaluateKlmWorkflow(ops: readonly KlmOperator[]): KlmWorkflowSummary {
  let clicks = 0;
  let keystrokes = 0;
  let homingSwitches = 0;
  let mentalPreps = 0;
  let totalPointerDistancePx = 0;
  let totalFittsIdBits = 0;
  let maxSaccadeDeg = 0;
  let predictedTimeSec = 0;

  for (const op of ops) {
    switch (op.kind) {
      case 'P': {
        const m = computeFittsMove(op.from, op.target);
        totalPointerDistancePx += m.distancePx;
        totalFittsIdBits += m.indexOfDifficultyBits;
        if (m.visualAngleDeg > maxSaccadeDeg) maxSaccadeDeg = m.visualAngleDeg;
        predictedTimeSec += m.predictedPointingSec;
        break;
      }
      case 'click':
        clicks += 1;
        predictedTimeSec += KLM_CONSTANTS.clickSec;
        break;
      case 'K': {
        const n = op.count ?? 1;
        keystrokes += n;
        predictedTimeSec += n * KLM_CONSTANTS.keystrokeSec;
        break;
      }
      case 'H':
        homingSwitches += 1;
        predictedTimeSec += KLM_CONSTANTS.homingSec;
        break;
      case 'M': {
        const n = op.count ?? 1;
        mentalPreps += n;
        predictedTimeSec += n * KLM_CONSTANTS.mentalPrepSec;
        break;
      }
    }
  }

  return {
    clicks,
    keystrokes,
    homingSwitches,
    mentalPreps,
    totalPointerDistancePx,
    totalPointerDistanceMm: pxToMm(totalPointerDistancePx),
    totalFittsIdBits,
    maxSaccadeDeg,
    predictedTimeSec,
  };
}

/** Hick-Hyman choice entropy for a single zone with `choiceCount` visible options. */
export function hickZoneBits(choiceCount: number): number {
  return choiceCount > 0 ? Math.log2(choiceCount + 1) : 0;
}

/** Total additive Hick-Hyman entropy across independent visual zones. */
export function totalHickBits(zoneChoiceCounts: readonly number[]): number {
  return zoneChoiceCounts.reduce((acc, n) => acc + hickZoneBits(n), 0);
}

function shannonEntropy(counts: Iterable<number>, total: number): number {
  if (total <= 0) return 0;
  let h = 0;
  for (const c of counts) {
    if (c <= 0) continue;
    const p = c / total;
    h -= p * Math.log2(p);
  }
  return h;
}

/**
 * Tullis-style layout alignment entropy over quantized left/top edges of visible controls.
 * Lower entropy means fewer irregular columns/rows and cleaner grid alignment.
 */
export function computeAlignmentEntropy(
  rects: readonly UiRect[],
  binSizePx = 4
): AlignmentEntropyResult {
  if (rects.length === 0 || binSizePx <= 0) {
    return {
      entropyXBits: 0,
      entropyYBits: 0,
      totalBits: 0,
      distinctXColumns: 0,
      distinctYRows: 0,
    };
  }
  const xBins = new Map<number, number>();
  const yBins = new Map<number, number>();
  for (const r of rects) {
    const xb = Math.round(r.x / binSizePx);
    const yb = Math.round(r.y / binSizePx);
    xBins.set(xb, (xBins.get(xb) ?? 0) + 1);
    yBins.set(yb, (yBins.get(yb) ?? 0) + 1);
  }
  const entropyXBits = shannonEntropy(xBins.values(), rects.length);
  const entropyYBits = shannonEntropy(yBins.values(), rects.length);
  return {
    entropyXBits,
    entropyYBits,
    totalBits: entropyXBits + entropyYBits,
    distinctXColumns: xBins.size,
    distinctYRows: yBins.size,
  };
}

/** Closed Euclidean scanpath perimeter linking ordered zone centroids or indicators. */
export function computeClosedPerimeterPx(points: readonly Point2D[]): number {
  if (points.length < 2) return 0;
  if (points.length === 2) return euclideanDistance(points[0], points[1]);
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    sum += euclideanDistance(points[i], points[(i + 1) % points.length]);
  }
  return sum;
}

/** Audits visible interactive rects against WCAG 2.2 SC 2.5.8 minimum 24x24 CSS px target size. */
export function findSubMinTargets<T extends UiRect>(
  rects: readonly T[],
  minPx = WCAG_MIN_TARGET_PX
): T[] {
  return rects.filter((r) => r.width < minPx || r.height < minPx);
}

/** Normalizes pointer travel distance by viewport diagonal length (`D_diag`). */
export function viewportNormalizedTravel(
  distancePx: number,
  viewportWidth: number,
  viewportHeight: number
): number {
  const diag = Math.hypot(viewportWidth, viewportHeight);
  if (diag <= 0 || distancePx <= 0) return 0;
  return distancePx / diag;
}

/**
 * Counts consecutive pointer hops (>= `minHopPx` each) turning more than 90 degrees
 * (dot product < 0), flagging corner-to-corner ping-pong layouts (`R_dir`).
 */
export function countDirectionReversals(
  points: readonly Point2D[],
  minHopPx = 300
): number {
  let reversals = 0;
  for (let i = 2; i < points.length; i += 1) {
    const v1x = points[i - 1].x - points[i - 2].x;
    const v1y = points[i - 1].y - points[i - 2].y;
    const v2x = points[i].x - points[i - 1].x;
    const v2y = points[i].y - points[i - 1].y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 >= minHopPx && l2 >= minHopPx) {
      if (v1x * v2x + v1y * v2y < 0) reversals += 1;
    }
  }
  return reversals;
}

/** Andrew's monotone-chain convex hull area (px^2) for AOI spatial locality. */
export function convexHullArea(points: readonly Point2D[]): number {
  if (points.length < 3) return 0;
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point2D[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let area2 = 0;
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    area2 += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area2) / 2;
}

/** Convex-hull area divided by viewport area (`rho_hull`). */
export function convexHullRatio(
  points: readonly Point2D[],
  viewportWidth: number,
  viewportHeight: number
): number {
  const vpArea = viewportWidth * viewportHeight;
  if (vpArea <= 0) return 0;
  return convexHullArea(points) / vpArea;
}

/** Minimum edge-to-edge Euclidean distance between two axis-aligned rectangles. */
export function coupledEdgeGapPx(a: UiRect, b: UiRect): number {
  const aRight = a.x + a.width;
  const aBottom = a.y + a.height;
  const bRight = b.x + b.width;
  const bBottom = b.y + b.height;
  const dx = Math.max(0, Math.max(a.x - bRight, b.x - aRight));
  const dy = Math.max(0, Math.max(a.y - bBottom, b.y - aBottom));
  return Math.hypot(dx, dy);
}

/** Center-to-center Euclidean distance between two axis-aligned rectangles. */
export function coupledCenterGapPx(a: UiRect, b: UiRect): number {
  return euclideanDistance(rectCenter(a), rectCenter(b));
}

export interface AoiScanpathSummary {
  aoiCount: number;
  scanpathLengthPx: number;
  meanSaccadePx: number;
  meanSaccadeDeg: number;
  backwardRegressions: number;
  hullRatio: number;
}

/** Summarizes ordered DOM AOI reading sequence (geometric approximation, not eye-tracking). */
export function summarizeAoiScanpath(
  aois: readonly UiRect[],
  viewportWidth: number,
  viewportHeight: number
): AoiScanpathSummary {
  const pts = aois.map(rectCenter);
  let scanpathLengthPx = 0;
  let backwardRegressions = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const dx = pts[i].x - pts[i - 1].x;
    const dy = pts[i].y - pts[i - 1].y;
    scanpathLengthPx += Math.hypot(dx, dy);
    if (dx < -0.25 * viewportWidth || dy < -0.15 * viewportHeight) {
      backwardRegressions += 1;
    }
  }
  const meanSaccadePx = pts.length > 1 ? scanpathLengthPx / (pts.length - 1) : 0;
  return {
    aoiCount: pts.length,
    scanpathLengthPx,
    meanSaccadePx,
    meanSaccadeDeg: pxToVisualAngleDeg(meanSaccadePx),
    backwardRegressions,
    hullRatio: convexHullRatio(pts, viewportWidth, viewportHeight),
  };
}
