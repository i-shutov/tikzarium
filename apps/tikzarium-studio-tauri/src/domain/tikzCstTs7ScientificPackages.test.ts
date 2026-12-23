import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { applyMultiSpanCheckedPatch } from './tikz-cst';
import type { MultiSpanPatchResult } from './tikz-cst';
import {
  CIRCUITIKZ_PIN_ANCHORS,
  MAX_FOREST_DEPTH,
  detectTkzElementsLuaGuard,
  mapAxisCsToSheetCm,
  mapRelAxisCsToSheetCm,
  parseForestTree,
  parseTdplotCamera,
  planAddChemfigChemmove,
  planConnectCircuitikzPins,
  planConstructTkzEuclide,
  planInsertOpticsElement,
  planInsertOrPatchDimline,
  planInsertStanliElement,
  planPatchForestNode,
  planPatchPgfplotsAxis,
  planPatchQuantikzCell,
  planPatchTikzCdArrow,
  planSetTdplotCamera,
  projectTdplot3d,
  scanAllScientificPackages,
  scanChemfigMarkers,
  scanCircuitikzComponents,
  scanDimlines,
  scanModiagramAndMhchem,
  scanOpticsElements,
  scanPgfplotsAxes,
  scanQuantikzBlocks,
  scanStanliElements,
  scanTikzCdBlocks,
} from './tikz-cst/scientificPackageAdapters';
import {
  createDefaultMultiDomainState,
  executeMultiDomainOperation,
} from './studioMultiDomainOps';

function assertExactUndo(original: string, patchResult: MultiSpanPatchResult): void {
  assert.equal(patchResult.ok, true, patchResult.errorRu);
  assert.equal(patchResult.nextSource.includes('tikzarium:n1:'), false);
  const undo = applyMultiSpanCheckedPatch(
    patchResult.nextSource,
    patchResult.inverseItems,
    patchResult.afterDigest
  );
  assert.equal(undo.ok, true, undo.errorRu);
  assert.equal(undo.nextSource, original);
  assert.equal(computeSourceDigest(undo.nextSource), computeSourceDigest(original));
}

// ---------------------------------------------------------------------------
// 1. pgfplots: scanning, patching, linear/log/rel-axis mapping, ST-DATA read-only
// ---------------------------------------------------------------------------

test('pgfplots: scans axis/loglogaxis, detects read-only data refs, and patches surgically', () => {
  const src = [
    '\\begin{tikzpicture}',
    '  % \\begin{axis}[title=ignored] \\end{axis}',
    '  \\begin{loglogaxis}[xmin=1, xmax=1000, ymin=10, ymax=1000, xlabel=$f$]',
    '    \\addplot table[col sep=comma]{spectrum.csv};',
    '  \\end{loglogaxis}',
    '  \\begin{axis}',
    '    \\addplot coordinates {(0,0) (1,1)};',
    '  \\end{axis}',
    '\\end{tikzpicture}',
    '',
  ].join('\r\n');

  const axes = scanPgfplotsAxes(src);
  assert.equal(axes.length, 2);
  assert.equal(axes[0].envName, 'loglogaxis');
  assert.equal(axes[0].xMode, 'log');
  assert.equal(axes[0].yMode, 'log');
  assert.equal(axes[0].xmin, '1');
  assert.equal(axes[0].hasDataFileRef, true);
  assert.deepEqual(axes[0].dataFileRefs, ['spectrum.csv']);

  assert.equal(axes[1].envName, 'axis');
  assert.equal(axes[1].xMode, 'linear');
  assert.equal(axes[1].yMode, 'linear');
  assert.equal(axes[1].hasDataFileRef, false);

  const p1 = planPatchPgfplotsAxis(src, 0, 'title', '{Spectrum}');
  assert.ok(p1.nextSource.includes('title={Spectrum}'));
  assertExactUndo(src, p1);

  const p2 = planPatchPgfplotsAxis(src, 1, 'grid', 'major');
  assert.ok(p2.nextSource.includes('\\begin{axis}[grid=major]'));
  assertExactUndo(src, p2);

  // Reject unsafe Class-C / newline / unescaped %
  assert.equal(planPatchPgfplotsAxis(src, 0, 'title', '\\directlua{1}').ok, false);
  assert.equal(planPatchPgfplotsAxis(src, 0, 'title', 'a\nb').ok, false);
  assert.equal(planPatchPgfplotsAxis(src, 0, 'title', '50% bad').ok, false);
  assert.equal(planPatchPgfplotsAxis(src, 0, 'title', 'a % tikzarium:n1:deadbeef').ok, false);
});

test('pgfplots: maps linear, log-axis, and rel axis cs to sheet cm accurately', () => {
  const box = { xCm: 2, yCm: 3, widthCm: 8, heightCm: 4 };

  const rel = mapRelAxisCsToSheetCm(0.25, 0.75, box);
  assert.equal(rel.ok, true);
  if (rel.ok) {
    assert.ok(Math.abs(rel.xCm - 4) < 1e-9);
    assert.ok(Math.abs(rel.yCm - 6) < 1e-9);
  }

  const lin = mapAxisCsToSheetCm(
    { x: 5, y: 10 },
    { xmin: 0, xmax: 10, ymin: 0, ymax: 20 },
    box
  );
  assert.equal(lin.ok, true);
  if (lin.ok) {
    assert.ok(Math.abs(lin.xCm - 6) < 1e-9);
    assert.ok(Math.abs(lin.yCm - 5) < 1e-9);
  }

  const log = mapAxisCsToSheetCm(
    { x: 10, y: 100 },
    { xmin: 1, xmax: 1000, ymin: 10, ymax: 1000 },
    box,
    { xMode: 'log', yMode: 'log' }
  );
  assert.equal(log.ok, true);
  if (log.ok) {
    assert.ok(Math.abs(log.u - 1 / 3) < 1e-9);
    assert.ok(Math.abs(log.v - 0.5) < 1e-9);
    assert.ok(Math.abs(log.xCm - (2 + 8 / 3)) < 1e-9);
    assert.ok(Math.abs(log.yCm - 5) < 1e-9);
  }

  const badLog = mapAxisCsToSheetCm(
    { x: 0, y: 10 },
    { xmin: 1, xmax: 100, ymin: 1, ymax: 100 },
    box,
    { xMode: 'log' }
  );
  assert.equal(badLog.ok, false);
});

// ---------------------------------------------------------------------------
// 2. tkz-euclide + tkz-elements LuaLaTeX #65 guard
// ---------------------------------------------------------------------------

test('tkz-euclide: detects tkz-elements / directlua guard and ignores comments/verbatim', () => {
  const safeSrc = [
    '% \\usepackage{tkz-elements}',
    '\\verb|\\directlua{1}|',
    '\\usepackage{tkz-euclide}',
  ].join('\n');
  assert.equal(detectTkzElementsLuaGuard(safeSrc).requiresLuaLatex, false);

  const luaSrc = [
    '\\usepackage{tikz, tkz-elements}',
    '\\directlua{tex.print(1)}',
  ].join('\n');
  const guard = detectTkzElementsLuaGuard(luaSrc);
  assert.equal(guard.requiresLuaLatex, true);
  assert.equal(guard.matches.length, 2);
});

test('tkz-euclide: constructs all 13 geometric operations with exact Undo', () => {
  const base = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';
  const cases: Array<[Parameters<typeof planConstructTkzEuclide>[1], Parameters<typeof planConstructTkzEuclide>[2], string]> = [
    ['point', { name: 'A', x: 0, y: 0 }, '\\tkzDefPoint(0,0){A}'],
    ['midpoint', { pointA: 'A', pointB: 'B', outputName: 'M' }, '\\tkzDefMidPoint(A,B) \\tkzGetPoint{M}'],
    ['line_orthogonal', { pointA: 'A', pointB: 'B', through: 'C', outputName: 'H' }, '\\tkzDefLine[orthogonal=through C](A,B) \\tkzGetPoint{H}'],
    ['line_parallel', { pointA: 'A', pointB: 'B', through: 'C', outputName: 'P' }, '\\tkzDefLine[parallel=through C](A,B) \\tkzGetPoint{P}'],
    ['inter_ll', { pointA: 'A', pointB: 'B', pointC: 'C', pointD: 'D', outputName: 'I' }, '\\tkzInterLL(A,B)(C,D) \\tkzGetPoint{I}'],
    ['inter_lc', { pointA: 'A', pointB: 'B', center: 'O', radiusPoint: 'R', outputName: 'I1', outputName2: 'I2' }, '\\tkzInterLC(A,B)(O,R) \\tkzGetPoints{I1}{I2}'],
    ['inter_cc', { center: 'O1', radiusPoint: 'A', center2: 'O2', radiusPoint2: 'B', outputName: 'K1', outputName2: 'K2' }, '\\tkzInterCC(O1,A)(O2,B) \\tkzGetPoints{K1}{K2}'],
    ['draw_segment', { pointA: 'A', pointB: 'B', opts: 'thick' }, '\\tkzDrawSegment[thick](A,B)'],
    ['draw_polygon', { points: ['A', 'B', 'C'] }, '\\tkzDrawPolygon(A,B,C)'],
    ['draw_circle', { center: 'O', radiusPoint: 'A' }, '\\tkzDrawCircle(O,A)'],
    ['mark_angle', { rayA: 'B', vertex: 'A', rayB: 'C' }, '\\tkzMarkAngle(B,A,C)'],
    ['mark_right_angle', { rayA: 'B', vertex: 'A', rayB: 'C' }, '\\tkzMarkRightAngle(B,A,C)'],
    ['label_points', { points: ['A', 'B'], opts: 'below' }, '\\tkzLabelPoints[below](A,B)'],
  ];

  for (const [kind, args, expected] of cases) {
    const res = planConstructTkzEuclide(base, kind, args);
    assert.ok(res.nextSource.includes(expected), `Expected ${expected} for ${kind}`);
    assertExactUndo(base, res);
  }

  assert.equal(planConstructTkzEuclide(base, 'point', { name: 'A', x: 0, y: 0, opts: '\\write18{id}' }).ok, false);
});

// ---------------------------------------------------------------------------
// 3. circuitikz
// ---------------------------------------------------------------------------

test('circuitikz: pin catalog, component scan, and orthogonal routing with exact Undo', () => {
  const expectedAnchors = [
    '.in 1',
    '.in 2',
    '.out',
    '.+',
    '.-',
    '.up',
    '.down',
    '.B',
    '.C',
    '.E',
    '.G',
    '.D',
    '.S',
  ];
  const actualAnchors = CIRCUITIKZ_PIN_ANCHORS.map((a) => a.anchor);
  for (const a of expectedAnchors) {
    assert.ok(actualAnchors.includes(a), `Missing anchor ${a}`);
  }

  const src = [
    '\\begin{circuitikz}',
    '  \\draw (0,0) to[R, l=$R_1$, n=r1] (2,0);',
    '  \\draw (4,0) node[op amp] (op1) {};',
    '  \\node[nmos] (m1) at (6,0) {};',
    '\\end{circuitikz}',
    '',
  ].join('\n');

  const comps = scanCircuitikzComponents(src);
  assert.equal(comps.length, 3);
  assert.equal(comps[0].sourceKind, 'bipole');
  assert.equal(comps[0].name, 'r1');
  assert.equal(comps[1].kind, 'op amp');
  assert.equal(comps[1].name, 'op1');
  assert.ok(comps[1].availableAnchors.includes('.+'));
  assert.equal(comps[2].kind, 'nmos');
  assert.ok(comps[2].availableAnchors.includes('.G'));

  const p1 = planConnectCircuitikzPins(src, 'r1.east', 'op1.in 1', '|- ', 'blue');
  assert.ok(p1.nextSource.includes('\\draw[blue] (r1.east) |- (op1.in 1);'));
  assertExactUndo(src, p1);

  const p2 = planConnectCircuitikzPins(src, 'op1.out', 'm1.G', '-|');
  assert.ok(p2.nextSource.includes('\\draw (op1.out) -| (m1.G);'));
  assertExactUndo(src, p2);

  const p3 = planConnectCircuitikzPins(src, 'op1.out', 'm1.G', '--');
  assert.ok(p3.nextSource.includes('\\draw (op1.out) -- (m1.G);'));
  assertExactUndo(src, p3);

  assert.equal(planConnectCircuitikzPins(src, 'op1.out', 'm1.G', '--', 'red % comment').ok, false);
});

// ---------------------------------------------------------------------------
// 4. tikz-cd
// ---------------------------------------------------------------------------

test('tikz-cd: scans blocks/arrows and surgically patches arrow spec', () => {
  const src = [
    '\\begin{tikzcd}',
    '  A \\arrow[r, "f"] \\arrow[d, "g" swap] & B \\rar \\\\',
    '  C & D',
    '\\end{tikzcd}',
    '',
  ].join('\n');

  const blocks = scanTikzCdBlocks(src);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].rowCount, 2);
  assert.equal(blocks[0].arrows.length, 3);
  assert.equal(blocks[0].arrows[0].specRaw, 'r, "f"');
  assert.equal(blocks[0].arrows[0].direction, 'r');
  assert.equal(blocks[0].arrows[2].command, '\\rar');
  assert.equal(blocks[0].arrows[2].hasBrackets, false);

  const p1 = planPatchTikzCdArrow(src, 0, 0, 'r, dashed, "h"');
  assert.ok(p1.nextSource.includes('\\arrow[r, dashed, "h"]'));
  assertExactUndo(src, p1);

  const p2 = planPatchTikzCdArrow(src, 0, 2, '"\\phi"');
  assert.ok(p2.nextSource.includes('\\rar["\\phi"]'));
  assertExactUndo(src, p2);

  assert.equal(planPatchTikzCdArrow(src, 0, 0, 'r, \\directlua{1}').ok, false);
});

// ---------------------------------------------------------------------------
// 5. forest (bounded MAX_FOREST_DEPTH = 32)
// ---------------------------------------------------------------------------

test('forest: parses tree, patches node label cleanly, and enforces MAX_FOREST_DEPTH = 32', () => {
  const src = [
    '\\begin{forest}',
    '  for tree={draw, circle}',
    '  [Root',
    '    [{$x^2, y$}, fill=blue!10]',
    '    [Leaf]',
    '  ]',
    '\\end{forest}',
    '',
  ].join('\n');

  const trees = parseForestTree(src);
  assert.equal(trees.length, 1);
  assert.equal(trees[0].truncated, false);
  assert.equal(trees[0].nodeCount, 3);
  assert.equal(trees[0].root?.label, 'Root');
  assert.equal(trees[0].root?.children[0].label, '{$x^2, y$}');
  assert.equal(trees[0].root?.children[0].optionsRaw, 'fill=blue!10');

  const patched = planPatchForestNode(src, 2, 'NewLeaf');
  assert.ok(patched.nextSource.includes('[NewLeaf]'));
  assertExactUndo(src, patched);

  // Build tree nested deeper than MAX_FOREST_DEPTH (36 levels)
  const depth = MAX_FOREST_DEPTH + 4;
  const deepBody = '['.repeat(depth) + 'deep' + ']'.repeat(depth);
  const deepSrc = `\\begin{forest}\n${deepBody}\n\\end{forest}\n`;
  const deepParsed = parseForestTree(deepSrc);
  assert.equal(deepParsed[0].truncated, true);
  assert.ok(deepParsed[0].truncationReason);
});

// ---------------------------------------------------------------------------
// 6. chemfig + modiagram + mhchem
// ---------------------------------------------------------------------------

test('chemfig/modiagram/mhchem: scans markers, MO diagrams, \\ce/\\pu, and adds \\chemmove', () => {
  const src = [
    '\\begin{document}',
    '\\chemfig{@{a}H-@{b}O-H}',
    '\\ce{2H2 + O2 -> 2H2O} at \\pu{298 K}',
    '\\begin{modiagram}[names]',
    '  \\atom{left}{1s = {0; pair}}',
    '  \\atom{right}{1s = {0; pair}}',
    '  \\molecule{1sMO = {1; pair, up}}',
    '\\end{modiagram}',
    '\\end{document}',
    '',
  ].join('\n');

  const markers = scanChemfigMarkers(src);
  assert.deepEqual(
    markers.map((m) => m.tag),
    ['a', 'b']
  );

  const mm = scanModiagramAndMhchem(src);
  assert.equal(mm.modiagrams.length, 1);
  assert.equal(mm.modiagrams[0].commands.length, 3);
  assert.equal(mm.mhchemCalls.length, 2);
  assert.equal(mm.mhchemCalls[0].command, '\\ce');
  assert.equal(mm.mhchemCalls[0].content, '2H2 + O2 -> 2H2O');
  assert.equal(mm.mhchemCalls[1].command, '\\pu');
  assert.equal(mm.mhchemCalls[1].content, '298 K');

  const p1 = planAddChemfigChemmove(src, 'a', 'b', { bend: '45' });
  assert.ok(p1.nextSource.includes('\\chemmove{'));
  assert.ok(p1.nextSource.includes('(a) to[bend left=45] (b);'));
  assertExactUndo(src, p1);

  // Appending to existing \chemmove preserves single block
  const p2 = planAddChemfigChemmove(p1.nextSource, 'b', 'a');
  assert.equal(p2.nextSource.match(/\\chemmove\{/g)?.length, 1);
  assertExactUndo(p1.nextSource, p2);

  assert.equal(planAddChemfigChemmove(src, 'a', 'b', { arrowOpts: '->\nred' }).ok, false);
});

// ---------------------------------------------------------------------------
// 7. tikz-3dplot
// ---------------------------------------------------------------------------

test('tikz-3dplot: parses camera, projects 3D orthonormal coordinates, and patches camera', () => {
  const src = [
    '\\tdplotsetmaincoords{60}{110}',
    '\\begin{tikzpicture}[tdplot_main_coords]',
    '\\end{tikzpicture}',
    '',
  ].join('\n');

  const cam = parseTdplotCamera(src);
  assert.equal(cam.found, true);
  assert.equal(cam.thetaDeg, 60);
  assert.equal(cam.phiDeg, 110);

  // Top-down view (theta=0, phi=0)
  const top = projectTdplot3d(2, 3, 5, 0, 0);
  assert.ok(Math.abs(top.x - 2) < 1e-9);
  assert.ok(Math.abs(top.y - 3) < 1e-9);
  assert.ok(Math.abs(top.depth - 5) < 1e-9);

  // Front view (theta=90, phi=0): z maps to +y, y maps to -depth
  const front = projectTdplot3d(1, 2, 4, 90, 0);
  assert.ok(Math.abs(front.x - 1) < 1e-9);
  assert.ok(Math.abs(front.y - 4) < 1e-9);
  assert.ok(Math.abs(front.depth + 2) < 1e-9);

  const p1 = planSetTdplotCamera(src, 70, 125);
  assert.ok(p1.nextSource.includes('\\tdplotsetmaincoords{70}{125}'));
  assertExactUndo(src, p1);

  const noCam = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';
  const p2 = planSetTdplotCamera(noCam, 45, 30);
  assert.ok(p2.nextSource.startsWith('\\tdplotsetmaincoords{45}{30}\n'));
  assertExactUndo(noCam, p2);
});

// ---------------------------------------------------------------------------
// 8. tikz-optics
// ---------------------------------------------------------------------------

test('tikz-optics: scans and inserts all 7 optics element kinds with exact Undo', () => {
  const base = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';
  const kinds = [
    'lens',
    'concave lens',
    'mirror',
    'beam splitter',
    'screen',
    'laser',
    'slit',
  ] as const;

  let cur = base;
  for (let i = 0; i < kinds.length; i++) {
    const res = planInsertOpticsElement(cur, kinds[i], `${i},0`, `el${i}`);
    assertExactUndo(cur, res);
    cur = res.nextSource;
  }

  const found = scanOpticsElements(cur);
  assert.equal(found.length, 7);
  assert.deepEqual(
    found.map((e) => e.kind),
    [...kinds]
  );

  assert.equal(planInsertOpticsElement(base, 'lens', '0,0', 'L1', 'a % bad').ok, false);
});

// ---------------------------------------------------------------------------
// 9. stanli
// ---------------------------------------------------------------------------

test('stanli: scans and inserts all 7 structural mechanics primitives with exact Undo', () => {
  const base = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';
  const ops: Array<[Parameters<typeof planInsertStanliElement>[1], Parameters<typeof planInsertStanliElement>[2], string]> = [
    ['point', { name: 'a', x: 0, y: 0 }, '\\point{a}{0}{0}'],
    ['beam', { type: '1', ptA: 'a', ptB: 'b' }, '\\beam{1}{a}{b}'],
    ['support', { type: '1', pt: 'a', rotation: 0 }, '\\support{1}{a}[0]'],
    ['hinge', { type: '1', pt: 'a' }, '\\hinge{1}{a}'],
    ['load', { type: '1', pt: 'b', angle: 90, length: 1.5 }, '\\load{1}{b}[90][1.5]'],
    ['lineload', { type: '1', ptA: 'a', ptB: 'b', startVal: 1, endVal: 1 }, '\\lineload{1}{a}{b}[1][1]'],
    ['dimensioning', { type: '1', ptA: 'a', ptB: 'b', pos: -1, label: '$L$' }, '\\dimensioning{1}{a}{b}{-1}[$L$]'],
  ];

  let cur = base;
  for (const [kind, args, expected] of ops) {
    const res = planInsertStanliElement(cur, kind, args);
    assert.ok(res.nextSource.includes(expected), `Expected ${expected}`);
    assertExactUndo(cur, res);
    cur = res.nextSource;
  }

  const elems = scanStanliElements(cur);
  assert.equal(elems.length, 7);
});

// ---------------------------------------------------------------------------
// 10. tikz-dimline (SC-PKG-004)
// ---------------------------------------------------------------------------

test('tikz-dimline: scans, inserts, and surgically patches \\dimline with exact Undo', () => {
  const base = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';
  const ins = planInsertOrPatchDimline(base, '(0,0)', '(4,0)', '$40\\,\\mathrm{mm}$', {
    optionsRaw: 'color=red',
  });
  assert.ok(ins.nextSource.includes('\\dimline[color=red]{(0,0)}{(4,0)}{$40\\,\\mathrm{mm}$}'));
  assertExactUndo(base, ins);

  const dims = scanDimlines(ins.nextSource);
  assert.equal(dims.length, 1);
  assert.equal(dims[0].labelTex, '$40\\,\\mathrm{mm}$');

  const patched = planInsertOrPatchDimline(
    ins.nextSource,
    '(0,1)',
    '(5,1)',
    '$50\\,\\mathrm{mm}$',
    { dimlineIndex: 0, optionsRaw: 'color=blue' }
  );
  assert.ok(patched.nextSource.includes('\\dimline[color=blue]{(0,1)}{(5,1)}{$50\\,\\mathrm{mm}$}'));
  assertExactUndo(ins.nextSource, patched);

  assert.equal(planInsertOrPatchDimline(base, '(0,0)', '(4,0)', 'unbalanced {a').ok, false);
});

// ---------------------------------------------------------------------------
// 11. quantikz
// ---------------------------------------------------------------------------

test('quantikz: scans rows/cells and surgically patches a gate cell with exact Undo', () => {
  const src = [
    '\\begin{quantikz}',
    '  \\lstick{\\ket{0}} & \\gate{H} & \\ctrl{1} & \\meter{} \\\\',
    '  \\lstick{\\ket{1}} & \\qw & \\targ{} & \\qw',
    '\\end{quantikz}',
    '',
  ].join('\n');

  const blocks = scanQuantikzBlocks(src);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].rows.length, 2);
  assert.equal(blocks[0].rows[0][0].kind, 'label');
  assert.equal(blocks[0].rows[0][1].kind, 'gate');
  assert.equal(blocks[0].rows[0][2].kind, 'ctrl');
  assert.equal(blocks[0].rows[0][3].kind, 'meter');
  assert.equal(blocks[0].rows[1][2].kind, 'targ');

  const patched = planPatchQuantikzCell(src, 0, 0, 1, '\\gate{X}');
  assert.ok(patched.nextSource.includes('\\gate{X}'));
  assertExactUndo(src, patched);

  assert.equal(planPatchQuantikzCell(src, 0, 0, 1, '\\gate{X}\n\\qw').ok, false);
});

// ---------------------------------------------------------------------------
// Unified scanner
// ---------------------------------------------------------------------------

test('scanAllScientificPackages aggregates detections across all 11 packages', () => {
  const src = [
    '\\usepackage{pgfplots, tkz-euclide, circuitikz, tikz-cd, forest, chemfig, modiagram, mhchem, tikz-3dplot, tikz-optics, stanli, tikz-dimline, quantikz}',
    '\\tdplotsetmaincoords{60}{110}',
    '\\begin{tikzpicture}',
    '  \\dimline{(0,0)}{(2,0)}{$L$}',
    '\\end{tikzpicture}',
    '\\begin{quantikz}',
    '  \\gate{H} & \\qw',
    '\\end{quantikz}',
    '',
  ].join('\n');

  const report = scanAllScientificPackages(src);
  assert.equal(report.requiresLuaLatex, false);
  assert.equal(report.tdplotCamera.found, true);
  assert.equal(report.dimlines.length, 1);
  assert.equal(report.quantikzBlocks.length, 1);
  for (const pkg of [
    'pgfplots',
    'tkz-euclide',
    'circuitikz',
    'tikz-cd',
    'forest',
    'chemfig',
    'modiagram',
    'mhchem',
    'tikz-3dplot',
    'tikz-optics',
    'stanli',
    'tikz-dimline',
    'quantikz',
  ]) {
    assert.ok(report.detectedPackages.includes(pkg), `Missing detected package ${pkg}`);
  }
});

test('ARCH-API-01 TS-7 scientific package ops succeed cleanly through executeMultiDomainOperation', () => {
  const st = createDefaultMultiDomainState();
  const doc =
    '\\begin{tikzpicture}\n' +
    '  \\begin{axis}[xmin=0, xmax=1]\\addplot {x};\\end{axis}\n' +
    '  \\begin{tikzcd} A \\arrow[r, "f"] & B \\end{tikzcd}\n' +
    '  \\begin{forest}[Root [A] [B]]\\end{forest}\n' +
    '  \\begin{quantikz} \\lstick{q} & \\gate{H} & \\qw \\end{quantikz}\n' +
    '\\end{tikzpicture}\n';

  assert.equal(executeMultiDomainOperation(st, 'tikz.pkg.scan', { source: doc }).ok, true);
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.pgfplots.patch_axis', {
      source: doc,
      axisIndex: 0,
      key: 'grid',
      value: 'major',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.tkzeuclide.construct', {
      source: doc,
      kind: 'point',
      args: { x: '0', y: '0', name: 'A' },
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.circuitikz.connect_pins', {
      source: doc,
      fromPin: 'U1.out',
      toPin: 'R1.west',
      routing: '|-',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.tikzcd.patch_arrow', {
      source: doc,
      blockIndex: 0,
      arrowIndex: 0,
      nextSpec: 'r, "g"',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.forest.patch_node', {
      source: doc,
      nodeIndex: 0,
      nextLabel: 'NewRoot',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.chemfig.add_chemmove', {
      source: doc,
      fromTag: 'a',
      toTag: 'b',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.tdplot.set_camera', {
      source: doc,
      thetaDeg: 70,
      phiDeg: 110,
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.optics.insert', {
      source: doc,
      kind: 'lens',
      atCoord: '(2,0)',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.stanli.insert', {
      source: doc,
      kind: 'point',
      args: { name: 'a', x: '0', y: '0' },
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.dimline.insert', {
      source: doc,
      pointA: '(0,0)',
      pointB: '(2,0)',
      labelTex: '$L$',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.pkg.quantikz.patch_cell', {
      source: doc,
      blockIndex: 0,
      row: 0,
      col: 1,
      nextTex: '\\gate{X}',
    }).ok,
    true
  );
});

test('review regression: scanCircuitikzComponents ignores non-bipole to[bend left] and braced prose; chemmove multi-line indent', () => {
  const src = [
    '\\usepackage{circuitikz}',
    '\\begin{circuitikz}',
    '  \\draw (0,0) to[bend left] (2,0);',
    '  \\draw (0,0) to[out=30, in=150] (2,0);',
    '  \\node {go to [ref] now};',
    '  \\draw (0,0) to[R, l=$R_1$] (2,0);',
    '\\end{circuitikz}',
  ].join('\n');
  const comps = scanCircuitikzComponents(src);
  assert.equal(comps.length, 1);
  assert.equal(comps[0].kind, 'R');

  const chem = '\\chemmove{\n  \\draw (a) -- (b);\n  }';
  const patched = planAddChemfigChemmove(chem, 'b', 'c');
  assert.equal(patched.ok, true, patched.errorRu);
  assert.ok(
    patched.nextSource.includes('\n    \\draw[->, shorten <=2pt, shorten >=2pt]') &&
      patched.nextSource.includes('\n  }')
  );
  assertExactUndo(chem, patched);
});
