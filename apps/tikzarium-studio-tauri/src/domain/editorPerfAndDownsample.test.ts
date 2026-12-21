import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { computeFixedRowVirtualWindow } from '../components/editor/TexEditorVirtualWindow';
import { parseScenePackageObjects } from './packageCanvasSemantics';
import { computeSourceDigest } from './sourceDigest';
import {
  downsamplePlotCoordinatesForPreview,
  isAnalysisResponseFresh,
  runTexAnalysisPayload,
} from './texAnalysisWorkerClient';
import { tokenizeTexLine } from './tikzEngine';

function makeLargeTexBuffer(lineCount: number): string {
  const lines = new Array<string>(lineCount);
  lines[0] = '\\documentclass[tikz]{standalone}';
  lines[1] = '\\begin{document}';
  lines[2] = '\\begin{tikzpicture}';
  for (let i = 3; i < lineCount - 2; i++) {
    lines[i] = `  \\draw[blue, thick] (${(i % 10).toFixed(1)}cm,0.0cm) -- (${((i % 10) + 1).toFixed(1)}cm,1.5cm); % line ${i + 1} — вектор поля E(x)`;
  }
  lines[lineCount - 2] = '\\end{tikzpicture}';
  lines[lineCount - 1] = '\\end{document}';
  return lines.join('\n');
}

test('MOD-10: computeFixedRowVirtualWindow keeps exact total height and caps rendered rows at <= 220 for 10k and 100k lines', () => {
  const lineH = 22;
  for (const total of [10_000, 100_000]) {
    for (const scrollTop of [0, lineH * 150, lineH * Math.floor(total / 2), lineH * (total - 10)]) {
      const win = computeFixedRowVirtualWindow(total, scrollTop, lineH, false, 300, 220);
      assert.equal(win.virtualized, true);
      assert.ok(win.renderedRows <= 220, `Expected <= 220 rows, got ${win.renderedRows}`);
      assert.equal(
        win.topSpacerPx + win.renderedRows * lineH + win.bottomSpacerPx,
        total * lineH,
        `Exact spacer height invariant violated for total=${total}, scrollTop=${scrollTop}`
      );
    }
  }

  // Disabled when softWrap is enabled or line count <= threshold
  assert.equal(computeFixedRowVirtualWindow(1000, 0, 22, true).virtualized, false);
  assert.equal(computeFixedRowVirtualWindow(200, 0, 22, false).virtualized, false);
});

test('MOD-10 / SC-PERF-001: 10k (~1 MiB) and 100k (~10 MiB) buffers tokenize 220-row window with bounded latency and exact byte identity', () => {
  // Warm up tokenizer JIT before measuring the 220-row window slice
  tokenizeTexLine('  \\draw[blue, thick] (0.0cm,0.0cm) -- (1.0cm,1.5cm); % warmup');
  for (const lineCount of [10_000, 100_000]) {
    const buf = makeLargeTexBuffer(lineCount);
    const lines = buf.split('\n');
    const mid = Math.floor(lineCount / 2);
    const win = computeFixedRowVirtualWindow(lineCount, mid * 22, 22, false, 300, 220);
    const t0 = performance.now();
    const rebuilt: string[] = [];
    for (let i = win.startIdx; i < win.endIdx; i++) {
      rebuilt.push(tokenizeTexLine(lines[i]).map((s) => s.text).join(''));
    }
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 250, `Expected < 250 ms window tokenize under parallel CI for ${lineCount} lines, got ${elapsedMs.toFixed(2)} ms`);
    assert.deepEqual(rebuilt, lines.slice(win.startIdx, win.endIdx));
  }
});

test('SC-PLOT-012: 15,000-point plot coordinates downsample to <= 512 preview points in < 100 ms without altering .tex SHA-256', () => {
  const N = 15_000;
  const pairs: string[] = new Array(N);
  for (let i = 0; i < N; i++) {
    const x = i * 0.001;
    const y = Math.sin(x * 3.1) + (i === 7500 ? 9.5 : 0);
    pairs[i] = `(${x.toFixed(3)},${y.toFixed(4)})`;
  }
  const coordsStr = pairs.join(' ');

  const t0 = performance.now();
  const ds = downsamplePlotCoordinatesForPreview(coordsStr, 512);
  const elapsedMs = performance.now() - t0;

  assert.equal(ds.originalCount, N);
  assert.equal(ds.downsampled, true);
  assert.ok(ds.points.length <= 512, `Expected <= 512 points, got ${ds.points.length}`);
  assert.ok(elapsedMs < 100, `Expected < 100 ms downsample, got ${elapsedMs.toFixed(2)} ms`);
  assert.equal(ds.points[0].x, 0);
  assert.equal(ds.points[ds.points.length - 1].x, 14.999);
  assert.ok(ds.points.some((p) => p.y > 8.0), 'Peak extremum must be preserved by min/max decimation');

  const tex = [
    '\\documentclass[tikz]{standalone}',
    '\\usepackage{pgfplots}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\begin{axis}[width=6cm, height=4cm]',
    `    \\addplot[blue] coordinates {${coordsStr}};`,
    '  \\end{axis}',
    '\\end{tikzpicture}',
    '\\end{document}',
  ].join('\n');
  const shaBefore = createHash('sha256').update(tex, 'utf8').digest('hex');
  const objs = parseScenePackageObjects(tex);
  const axis = objs.find((o) => o.kind === 'pgfplots-axis');
  assert.ok(axis?.axisSeries?.[0]);
  assert.ok(axis.axisSeries[0].pointsNorm.length <= 512);
  assert.equal(createHash('sha256').update(tex, 'utf8').digest('hex'), shaBefore);
});

test('texAnalysisWorkerClient payload computes diagnostics and rejects stale revisions/digests', () => {
  const srcV1 = '\\begin{tikzpicture}\n  \\draw[-{Stealth}] (0,0) -- (1,1);\n\\end{tikzpicture}';
  const res = runTexAnalysisPayload({
    reqId: 42,
    source: srcV1,
    revision: 7,
    digest: computeSourceDigest(srcV1),
    tokenizeWindow: { startIdx: 0, endIdx: 2 },
  });
  assert.equal(res.reqId, 42);
  assert.equal(res.tokenizedLines?.length, 2);
  assert.equal(isAnalysisResponseFresh(res, 7, srcV1), true);
  assert.equal(isAnalysisResponseFresh(res, 8, srcV1), false);
  assert.equal(isAnalysisResponseFresh(res, 7, `${srcV1} `), false);
});
