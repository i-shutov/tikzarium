import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_MIN_TARGET_PX,
  computeAlignmentEntropy,
  computeClosedPerimeterPx,
  computeFittsMove,
  computeSteeringId,
  convexHullArea,
  convexHullRatio,
  countDirectionReversals,
  coupledCenterGapPx,
  coupledEdgeGapPx,
  evaluateKlmWorkflow,
  findSubMinTargets,
  hickZoneBits,
  pxToVisualAngleDeg,
  summarizeAoiScanpath,
  totalHickBits,
  viewportNormalizedTravel,
} from './ergonomicsMetrics';

test('Fitts 2D move computes directional effective width, ID, and visual angle', () => {
  const horiz = computeFittsMove({ x: 0, y: 15 }, { x: 100, y: 0, width: 60, height: 30 });
  assert.ok(Math.abs(horiz.distancePx - 130) < 1e-6);
  assert.ok(Math.abs(horiz.effectiveWidthPx - 60) < 1e-6);
  assert.ok(Math.abs(horiz.indexOfDifficultyBits - Math.log2(1 + 130 / 60)) < 1e-6);

  const vert = computeFittsMove({ x: 30, y: 0 }, { x: 0, y: 100, width: 60, height: 30 });
  assert.ok(Math.abs(vert.effectiveWidthPx - 30) < 1e-6);
  assert.ok(vert.indexOfDifficultyBits > horiz.indexOfDifficultyBits - 0.1);

  const zero = computeFittsMove({ x: 10, y: 10 }, { x: 0, y: 0, width: 20, height: 20 });
  assert.equal(zero.indexOfDifficultyBits, 0);
  assert.equal(zero.predictedPointingSec, 0);

  // At 96 DPI and 600 mm viewing distance, 600 px (~158.75 mm) subtends ~15.1°
  const angle = pxToVisualAngleDeg(600);
  assert.ok(angle > 14.5 && angle < 15.6, `expected ~15.1°, got ${angle}`);
});

test('Steering Law and KLM-GOMS workflow accumulate clicks, homing, and predicted time', () => {
  assert.equal(computeSteeringId(120, 20), 6);
  assert.equal(computeSteeringId(0, 20), 0);

  const summary = evaluateKlmWorkflow([
    { kind: 'M' },
    { kind: 'P', from: { x: 80, y: 56 }, target: { x: 1080, y: 6, width: 90, height: 28 } },
    { kind: 'click' },
  ]);
  assert.equal(summary.clicks, 1);
  assert.equal(summary.mentalPreps, 1);
  assert.ok(summary.totalPointerDistancePx > 1000);
  assert.ok(summary.maxSaccadeDeg > 20);
  assert.ok(summary.predictedTimeSec > 1.8);
});

test('Hick entropy, Tullis alignment entropy, perimeter, and WCAG 24px audit behave accurately', () => {
  assert.ok(Math.abs(hickZoneBits(7) - 3) < 1e-9);
  assert.ok(Math.abs(totalHickBits([7, 3]) - 5) < 1e-9);

  const aligned = computeAlignmentEntropy([
    { x: 10, y: 10, width: 40, height: 28 },
    { x: 10, y: 46, width: 40, height: 28 },
    { x: 10, y: 82, width: 40, height: 28 },
  ]);
  const scattered = computeAlignmentEntropy([
    { x: 10, y: 10, width: 40, height: 28 },
    { x: 25, y: 46, width: 40, height: 28 },
    { x: 77, y: 82, width: 40, height: 28 },
  ]);
  assert.equal(aligned.entropyXBits, 0);
  assert.ok(scattered.totalBits > aligned.totalBits);

  const tri = computeClosedPerimeterPx([
    { x: 0, y: 0 },
    { x: 3, y: 0 },
    { x: 0, y: 4 },
  ]);
  assert.ok(Math.abs(tri - 12) < 1e-9);

  const sub24 = findSubMinTargets([
    { x: 0, y: 0, width: 28, height: 28 },
    { x: 0, y: 0, width: 18, height: 28 },
    { x: 0, y: 0, width: 24, height: 20 },
  ]);
  assert.equal(sub24.length, 2);
});

test('M1-M5 helpers compute D_diag, R_dir, convex hull, coupled gaps, and AOI scanpath', () => {
  assert.equal(DESKTOP_MIN_TARGET_PX, 28);
  const diag = Math.hypot(1440, 900);
  assert.ok(Math.abs(viewportNormalizedTravel(diag, 1440, 900) - 1) < 1e-9);
  assert.equal(viewportNormalizedTravel(0, 1440, 900), 0);

  // Corner-to-corner ping-pong >300px turning >90° counts as a reversal
  assert.equal(
    countDirectionReversals([
      { x: 100, y: 100 },
      { x: 900, y: 100 },
      { x: 120, y: 200 },
    ]),
    1
  );
  // Short hops or forward drift do not count
  assert.equal(
    countDirectionReversals([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 800, y: 100 },
    ]),
    0
  );

  const sq = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
    { x: 50, y: 50 },
  ];
  assert.equal(convexHullArea(sq), 10000);
  assert.ok(Math.abs(convexHullRatio(sq, 1000, 100) - 0.1) < 1e-9);

  const a = { x: 0, y: 0, width: 100, height: 40 };
  const b = { x: 130, y: 40, width: 100, height: 40 };
  assert.equal(coupledEdgeGapPx(a, b), 30);
  assert.ok(Math.abs(coupledCenterGapPx(a, b) - Math.hypot(130, 40)) < 1e-9);
  assert.equal(coupledEdgeGapPx(a, { x: 50, y: 10, width: 20, height: 20 }), 0);

  const scan = summarizeAoiScanpath(
    [
      { x: 100, y: 100, width: 80, height: 30 },
      { x: 600, y: 100, width: 80, height: 30 },
      { x: 100, y: 300, width: 80, height: 30 },
    ],
    1000,
    800
  );
  assert.equal(scan.aoiCount, 3);
  assert.equal(scan.backwardRegressions, 1);
  assert.ok(scan.scanpathLengthPx > 900);
  assert.ok(scan.meanSaccadeDeg > 10);
  assert.ok(Math.abs(scan.hullRatio - 0.0625) < 1e-9);
});
