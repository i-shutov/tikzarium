import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAlignmentEntropy,
  computeClosedPerimeterPx,
  computeFittsMove,
  computeSteeringId,
  evaluateKlmWorkflow,
  findSubMinTargets,
  hickZoneBits,
  pxToVisualAngleDeg,
  totalHickBits,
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
