import assert from 'node:assert/strict';
import test from 'node:test';
import { computePdfUnderlaySvgRect } from '../components/canvas/CanvasPdfUnderlayLayer';

test('computePdfUnderlaySvgRect maps calibrated Tier-2 bounds accurately from Y-up cm to SVG px', () => {
  // Stage: x in [-1, 5], y in [-1, 3] => baseW=600, baseH=400 at 100 px/cm
  // Calibrated PDF covers TikZ x in [0, 4], y in [0, 2]
  const rect = computePdfUnderlaySvgRect([0, 0, 4, 2], -1, 3, 600, 400, 100);
  assert.equal(rect.calibrated, true);
  assert.equal(rect.x, 100);
  assert.equal(rect.y, 100);
  assert.equal(rect.width, 400);
  assert.equal(rect.height, 200);
});

test('computePdfUnderlaySvgRect falls back cleanly when bounds are absent or degenerate', () => {
  const absent = computePdfUnderlaySvgRect(null, 0, 4, 600, 400, 100);
  assert.deepEqual(absent, { x: 0, y: 0, width: 600, height: 400, calibrated: false });

  const invalid = computePdfUnderlaySvgRect([1, 2, NaN, 4], 0, 4, 600, 400, 100);
  assert.equal(invalid.calibrated, false);

  const tiny = computePdfUnderlaySvgRect([1, 1, 1.01, 1.01], 0, 4, 600, 400, 100);
  assert.equal(tiny.calibrated, false);
});
