import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import {
  applyMultiSpanCheckedPatch,
  computeFitBounds,
  detectQuotesBabelWarning,
  intersectCurves,
  parseCleanNodeSpec,
  parseTikzCst,
  planConstructPathIntersections,
  planInsertAnglePic,
  planInsertCircleThrough,
  planInsertFitNode,
  planInsertPerpendicularFoot,
  planInsertPositionedNode,
  planPatchMultipartNode,
  resolvePositionedCenter,
} from './tikz-cst';
import type { CubicCurve2D, Curve2D } from './tikz-cst';
import {
  createDefaultMultiDomainState,
  executeMultiDomainOperation,
} from './studioMultiDomainOps';

function assertExactUndo(
  original: string,
  patchResult: ReturnType<typeof applyMultiSpanCheckedPatch>
): void {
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

function firstNodeStmtId(source: string): string {
  const cst = parseTikzCst(source);
  assert.ok(cst.pictures.length > 0, 'Expected at least one tikzpicture block');
  const stmt = cst.pictures[0].statements.find((s) => s.kind === 'node');
  assert.ok(stmt, 'Expected at least one node statement');
  return stmt.id;
}

// ---------------------------------------------------------------------------
// 1. parseCleanNodeSpec
// ---------------------------------------------------------------------------

test('parseCleanNodeSpec parses node geometry, labels, pins, positioning, fit, coordinate, and pic', () => {
  const nodeSrc =
    '\\node[draw, circle, minimum width=2cm, minimum height=1.5cm, minimum size=1cm, inner sep=4pt, outer sep=2pt, text width=3cm, align=center, label={[red]above:Top}, pin={60:$P$}, above left=1cm and 2cm of A.north east, on grid] (B) at (1,2) {Hello};';
  const spec = parseCleanNodeSpec(nodeSrc);
  assert.ok(spec);
  assert.equal(spec.kind, 'node');
  assert.equal(spec.name, 'B');
  assert.equal(spec.atRaw, '(1,2)');
  assert.equal(spec.shape, 'circle');
  assert.equal(spec.minimumWidth, '2cm');
  assert.equal(spec.minimumHeight, '1.5cm');
  assert.equal(spec.minimumSize, '1cm');
  assert.equal(spec.innerSep, '4pt');
  assert.equal(spec.outerSep, '2pt');
  assert.equal(spec.textWidth, '3cm');
  assert.equal(spec.align, 'center');
  assert.equal(spec.content, 'Hello');

  assert.equal(spec.labels.length, 1);
  assert.equal(spec.labels[0].kind, 'label');
  assert.equal(spec.labels[0].optionsRaw, 'red');
  assert.equal(spec.labels[0].positionRaw, 'above');
  assert.equal(spec.labels[0].text, 'Top');

  assert.equal(spec.pins.length, 1);
  assert.equal(spec.pins[0].kind, 'pin');
  assert.equal(spec.pins[0].positionRaw, '60');
  assert.equal(spec.pins[0].text, '$P$');

  assert.ok(spec.positioning);
  assert.equal(spec.positioning.dir, 'above left');
  assert.equal(spec.positioning.distanceCm, 1);
  assert.equal(spec.positioning.distanceXCm, 2);
  assert.equal(spec.positioning.target, 'A');
  assert.equal(spec.positioning.targetAnchor, 'north east');
  assert.equal(spec.positioning.onGrid, true);

  const fitSpec = parseCleanNodeSpec('\\node[fit={(A) (B) (C)}, inner sep=3pt] (box) {};');
  assert.ok(fitSpec);
  assert.deepEqual(fitSpec.fitTargets, ['A', 'B', 'C']);
  assert.equal(fitSpec.innerSep, '3pt');
  assert.equal(fitSpec.name, 'box');

  const coordSpec = parseCleanNodeSpec('\\coordinate (O) at (0,0);');
  assert.ok(coordSpec);
  assert.equal(coordSpec.kind, 'coordinate');
  assert.equal(coordSpec.name, 'O');
  assert.equal(coordSpec.atRaw, '(0,0)');
  assert.equal(coordSpec.shape, 'coordinate');

  const picSpec = parseCleanNodeSpec('\\pic["$\\alpha$", draw, angle radius=0.8cm] {angle = A--O--B};');
  assert.ok(picSpec);
  assert.equal(picSpec.kind, 'pic');
  assert.equal(picSpec.picSpec, 'angle = A--O--B');

  assert.equal(parseCleanNodeSpec('\\draw (0,0) -- (1,1);'), null);
});

test('parseCleanNodeSpec extracts shapes.multipart \\nodepart spans with baseOffset', () => {
  const src =
    '\\node[rectangle split, rectangle split parts=3] (M) {Title \\nodepart{two} Body \\nodepart[font=\\small]{three} Footer};';
  const offset = 17;
  const spec = parseCleanNodeSpec(src, offset);
  assert.ok(spec);
  assert.equal(spec.shape, 'rectangle split');
  assert.equal(spec.multipartParts.length, 3);
  assert.equal(spec.multipartParts[0].name, 'one');
  assert.equal(spec.multipartParts[0].explicit, false);
  assert.equal(spec.multipartParts[0].content, 'Title');
  assert.equal(spec.multipartParts[1].name, 'two');
  assert.equal(spec.multipartParts[1].explicit, true);
  assert.equal(spec.multipartParts[1].content, 'Body');
  assert.equal(spec.multipartParts[2].name, 'three');
  assert.equal(spec.multipartParts[2].optionsRaw, 'font=\\small');
  assert.equal(spec.multipartParts[2].content, 'Footer');
  assert.equal(
    src.slice(spec.multipartParts[1].contentStart - offset, spec.multipartParts[1].contentEnd - offset),
    'Body'
  );

  const explicitOne = parseCleanNodeSpec(
    '\\node[rectangle split, rectangle split parts=2] (N) {\\nodepart{one} A \\nodepart{two} B};'
  );
  assert.ok(explicitOne);
  assert.equal(explicitOne.multipartParts.length, 2);
  assert.equal(explicitOne.multipartParts[0].name, 'one');
  assert.equal(explicitOne.multipartParts[0].explicit, true);
  assert.equal(explicitOne.multipartParts[0].content, 'A');
});

// ---------------------------------------------------------------------------
// 2. planInsertPositionedNode & single-line \end{tikzpicture} safety
// ---------------------------------------------------------------------------

test('planInsertPositionedNode preserves CRLF, exact Undo, and handles single-line \\end{tikzpicture}', () => {
  const crlfDoc =
    '\\begin{tikzpicture}\r\n  \\node (A) at (0,0) {Start};\r\n\\end{tikzpicture}\r\n';
  const res = planInsertPositionedNode(crlfDoc, {
    name: 'B',
    dir: 'above right',
    distanceCm: 1.5,
    distanceXCm: 2,
    target: 'A',
    onGrid: true,
    content: 'End',
    shape: 'rectangle',
    extraOpts: ['draw'],
  });
  assertExactUndo(crlfDoc, res);
  assert.ok(
    res.nextSource.includes(
      '\\node[rectangle, above right=1.5cm and 2cm of A, on grid, draw] (B) {End};'
    )
  );
  assert.equal(res.lineEnding, '\r\n');

  // Single-line tikzpicture: MUST insert strictly inside `\begin{tikzpicture}...\end{tikzpicture}`.
  const singleLine = '\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}';
  const singleRes = planInsertPositionedNode(singleLine, {
    name: 'B',
    dir: 'right',
    distanceCm: 1,
    target: 'A',
    content: 'Hi',
  });
  assertExactUndo(singleLine, singleRes);
  const beginIdx = singleRes.nextSource.indexOf('\\begin{tikzpicture}');
  const nodeIdx = singleRes.nextSource.indexOf('\\node[right=1cm of A] (B) {Hi};');
  const endIdx = singleRes.nextSource.indexOf('\\end{tikzpicture}');
  assert.ok(beginIdx !== -1 && nodeIdx > beginIdx && nodeIdx < endIdx);

  // Shared-line `\end{tikzpicture}` in multi-line doc.
  const sharedEnd = '\\begin{tikzpicture}\n  \\draw (0,0)--(1,1);\\end{tikzpicture}\n';
  const sharedRes = planInsertPositionedNode(sharedEnd, {
    dir: 'below',
    distanceCm: 2,
    target: 'A',
    content: 'Sub',
  });
  assertExactUndo(sharedEnd, sharedRes);
  assert.ok(
    sharedRes.nextSource.indexOf('\\draw (0,0)--(1,1);') <
      sharedRes.nextSource.indexOf('\\node[below=2cm of A] {Sub};')
  );
  assert.ok(
    sharedRes.nextSource.indexOf('\\node[below=2cm of A] {Sub};') <
      sharedRes.nextSource.indexOf('\\end{tikzpicture}')
  );
});

test('planInsertPositionedNode rejects Class-C tokens, newlines, unescaped %, unbalanced braces, and stale digest', () => {
  const doc = '\\begin{tikzpicture}\n  \\node (A) at (0,0) {A};\n\\end{tikzpicture}\n';

  assert.equal(
    planInsertPositionedNode(doc, {
      dir: 'right',
      distanceCm: 1,
      target: 'A',
      content: '\\directlua{os.execute("id")}',
    }).ok,
    false
  );
  assert.equal(
    planInsertPositionedNode(doc, {
      dir: 'right',
      distanceCm: 1,
      target: '\\write18{ls}',
      content: 'ok',
    }).ok,
    false
  );
  assert.equal(
    planInsertPositionedNode(doc, {
      dir: 'right',
      distanceCm: 1,
      target: 'A',
      content: 'line1\nline2',
    }).ok,
    false
  );
  assert.equal(
    planInsertPositionedNode(doc, {
      dir: 'right',
      distanceCm: 1,
      target: 'A',
      content: '50% off',
    }).ok,
    false
  );
  assert.equal(
    planInsertPositionedNode(doc, {
      dir: 'right',
      distanceCm: 1,
      target: 'A',
      content: '{unbalanced',
    }).ok,
    false
  );
  assert.equal(
    planInsertPositionedNode(
      doc,
      { dir: 'right', distanceCm: 1, target: 'A', content: 'ok' },
      '0'.repeat(64)
    ).ok,
    false
  );
  assert.equal(
    planInsertPositionedNode('no picture here', {
      dir: 'right',
      distanceCm: 1,
      target: 'A',
      content: 'ok',
    }).ok,
    false
  );
});

// ---------------------------------------------------------------------------
// 3. planInsertFitNode & planPatchMultipartNode
// ---------------------------------------------------------------------------

test('planInsertFitNode emits clean fit node and refuses invalid inputs', () => {
  const doc = '\\begin{tikzpicture}\r\n  \\node (A) at (0,0) {A};\r\n\\end{tikzpicture}\r\n';
  const res = planInsertFitNode(doc, {
    name: 'group',
    targets: ['A', '(B)', 'C'],
    innerSep: '4pt',
    styleOpts: ['draw', 'dashed'],
  });
  assertExactUndo(doc, res);
  assert.ok(
    res.nextSource.includes('\\node[fit={(A) (B) (C)}, inner sep=4pt, draw, dashed] (group) {};')
  );

  assert.equal(planInsertFitNode(doc, { targets: [] }).ok, false);
  assert.equal(planInsertFitNode(doc, { targets: ['\\pgfextra{bad}'] }).ok, false);
  assert.equal(planInsertFitNode(doc, { targets: ['A'], innerSep: '2pt % x' }).ok, false);
});

test('planPatchMultipartNode replaces only targeted \\nodepart span with exact CRLF Undo', () => {
  const doc = [
    '\\begin{tikzpicture}',
    '  \\node[rectangle split, rectangle split parts=3] (M) {Title \\nodepart{two} OldBody \\nodepart{three} Footer}; % keep comment',
    '\\end{tikzpicture}',
    '',
  ].join('\r\n');
  const stmtId = firstNodeStmtId(doc);

  const res = planPatchMultipartNode(doc, stmtId, 'two', 'NewBody \\\\ Line2');
  assertExactUndo(doc, res);
  assert.ok(
    res.nextSource.includes(
      '\\node[rectangle split, rectangle split parts=3] (M) {Title \\nodepart{two} NewBody \\\\ Line2 \\nodepart{three} Footer}; % keep comment'
    )
  );

  assert.equal(planPatchMultipartNode(doc, stmtId, 'four', 'Nope').ok, false);
  assert.equal(planPatchMultipartNode(doc, stmtId, 'two', '\\directlua{x}').ok, false);
  assert.equal(planPatchMultipartNode(doc, stmtId, 'two', 'a\nb').ok, false);
  assert.equal(planPatchMultipartNode(doc, 'missing-id', 'two', 'ok').ok, false);
  assert.equal(planPatchMultipartNode(doc, stmtId, 'two', 'ok', 'f'.repeat(64)).ok, false);
});

// ---------------------------------------------------------------------------
// 4. resolvePositionedCenter & computeFitBounds
// ---------------------------------------------------------------------------

test('resolvePositionedCenter honors border-to-border vs on grid and anchor offsets', () => {
  const targetCenter = { x: 2, y: 3 };
  const targetSize = { width: 4, height: 2 };
  const nodeSize = { width: 2, height: 1 };

  assert.deepEqual(
    resolvePositionedCenter(
      { dir: 'right', distanceCm: 1, onGrid: false },
      targetCenter,
      targetSize,
      nodeSize
    ),
    { x: 6, y: 3 }
  );
  assert.deepEqual(
    resolvePositionedCenter(
      { dir: 'right', distanceCm: 1, onGrid: true },
      targetCenter,
      targetSize,
      nodeSize
    ),
    { x: 3, y: 3 }
  );
  assert.deepEqual(
    resolvePositionedCenter(
      { dir: 'above', distanceCm: 1.5, onGrid: false },
      targetCenter,
      targetSize,
      nodeSize
    ),
    { x: 2, y: 6 }
  );
  assert.deepEqual(
    resolvePositionedCenter(
      { dir: 'above', distanceCm: 1.5, onGrid: true },
      targetCenter,
      targetSize,
      nodeSize
    ),
    { x: 2, y: 4.5 }
  );
  assert.deepEqual(
    resolvePositionedCenter(
      { dir: 'above left', distanceCm: 1, distanceXCm: 2, onGrid: false },
      targetCenter,
      targetSize,
      nodeSize
    ),
    { x: -3, y: 5.5 }
  );
  assert.deepEqual(
    resolvePositionedCenter(
      { dir: 'below right', distanceCm: 1, distanceXCm: 2, onGrid: true },
      targetCenter,
      targetSize,
      nodeSize
    ),
    { x: 4, y: 2 }
  );
  assert.deepEqual(
    resolvePositionedCenter(
      { dir: 'right', distanceCm: 1, onGrid: false, targetAnchor: 'north east' },
      targetCenter,
      targetSize,
      nodeSize
    ),
    { x: 6, y: 4 }
  );
});

test('computeFitBounds computes padded union bounds and returns null for empty input', () => {
  assert.equal(computeFitBounds([], 0.5), null);
  assert.deepEqual(
    computeFitBounds(
      [
        { minX: 0, minY: 1, maxX: 2, maxY: 3 },
        { minX: -1, minY: 0, maxX: 4, maxY: 2 },
      ],
      0.5
    ),
    {
      minX: -1.5,
      minY: -0.5,
      maxX: 4.5,
      maxY: 3.5,
      centerX: 1.5,
      centerY: 1.5,
      width: 6,
      height: 4,
    }
  );
});

// ---------------------------------------------------------------------------
// 5. intersectCurves (analytic + De Casteljau)
// ---------------------------------------------------------------------------

test('intersectCurves solves Line-Line, Line-Circle/Ellipse/Arc, and Circle-Circle accurately', () => {
  const ll = intersectCurves(
    { kind: 'line', a: { x: 0, y: 0 }, b: { x: 2, y: 2 } },
    { kind: 'line', a: { x: 0, y: 2 }, b: { x: 2, y: 0 } }
  );
  assert.equal(ll.length, 1);
  assert.ok(Math.abs(ll[0].x - 1) < 1e-6 && Math.abs(ll[0].y - 1) < 1e-6);

  // Parallel lines -> empty.
  assert.equal(
    intersectCurves(
      { kind: 'line', a: { x: 0, y: 0 }, b: { x: 2, y: 0 } },
      { kind: 'line', a: { x: 0, y: 1 }, b: { x: 2, y: 1 } }
    ).length,
    0
  );

  // Line-Circle (2 hits & tangent).
  const lc = intersectCurves(
    { kind: 'line', a: { x: -5, y: 0 }, b: { x: 5, y: 0 } },
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 2 }
  );
  assert.equal(lc.length, 2);
  assert.ok(Math.abs(lc[0].x + 2) < 1e-6 && Math.abs(lc[1].x - 2) < 1e-6);

  const lct = intersectCurves(
    { kind: 'line', a: { x: -5, y: 2 }, b: { x: 5, y: 2 } },
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 2 }
  );
  assert.equal(lct.length, 1);
  assert.ok(Math.abs(lct[0].x) < 1e-5 && Math.abs(lct[0].y - 2) < 1e-5);

  // Line-Ellipse (rotated 90 deg).
  const le = intersectCurves(
    { kind: 'line', a: { x: -5, y: 0 }, b: { x: 5, y: 0 } },
    { kind: 'ellipse', center: { x: 0, y: 0 }, rx: 3, ry: 1, rotationRad: Math.PI / 2 }
  );
  assert.equal(le.length, 2);
  assert.ok(Math.abs(le[0].x + 1) < 1e-6 && Math.abs(le[1].x - 1) < 1e-6);

  // Line-Arc (hits first quadrant, misses third quadrant).
  const arc: Curve2D = {
    kind: 'arc',
    center: { x: 0, y: 0 },
    rx: 2,
    ry: 2,
    startAngleRad: 0,
    endAngleRad: Math.PI / 2,
  };
  const laHit = intersectCurves(
    { kind: 'line', a: { x: 0, y: 0 }, b: { x: 3, y: 3 } },
    arc
  );
  assert.equal(laHit.length, 1);
  assert.ok(Math.abs(laHit[0].x - Math.SQRT2) < 1e-5 && Math.abs(laHit[0].y - Math.SQRT2) < 1e-5);
  assert.equal(
    intersectCurves({ kind: 'line', a: { x: -3, y: -3 }, b: { x: 0, y: 0 } }, arc).length,
    0
  );

  // Circle-Circle.
  const cc = intersectCurves(
    { kind: 'circle', center: { x: 0, y: 0 }, radius: 2 },
    { kind: 'circle', center: { x: 2, y: 0 }, radius: 2 }
  );
  assert.equal(cc.length, 2);
  assert.ok(Math.abs(cc[0].x - 1) < 1e-6 && Math.abs(cc[0].y + Math.sqrt(3)) < 1e-5);
  assert.ok(Math.abs(cc[1].x - 1) < 1e-6 && Math.abs(cc[1].y - Math.sqrt(3)) < 1e-5);
});

test('intersectCurves solves Cubic-Line and Cubic-Cubic via De Casteljau to < 1e-3 cm', () => {
  // Cubic-Line: y(t) = 6t(1-t) vs y = 1.0 -> exact roots x = 1.5 +/- sqrt(3)/2.
  const c1: CubicCurve2D = {
    kind: 'cubic',
    p0: { x: 0, y: 0 },
    p1: { x: 1, y: 2 },
    p2: { x: 2, y: 2 },
    p3: { x: 3, y: 0 },
  };
  const expectedX1 = 1.5 - Math.sqrt(3) / 2;
  const expectedX2 = 1.5 + Math.sqrt(3) / 2;

  const cl = intersectCurves(c1, { kind: 'line', a: { x: -1, y: 1 }, b: { x: 4, y: 1 } });
  assert.equal(cl.length, 2);
  assert.ok(Math.abs(cl[0].x - expectedX1) < 1e-3 && Math.abs(cl[0].y - 1) < 1e-3);
  assert.ok(Math.abs(cl[1].x - expectedX2) < 1e-3 && Math.abs(cl[1].y - 1) < 1e-3);

  // Cubic-Cubic transverse crossing:
  // c1: y(t) = 6t(1-t), c2: y(t) = 2 - 6t(1-t) -> exact hits (1.5 +/- sqrt(3)/2, 1.0).
  const c2: CubicCurve2D = {
    kind: 'cubic',
    p0: { x: 0, y: 2 },
    p1: { x: 1, y: 0 },
    p2: { x: 2, y: 0 },
    p3: { x: 3, y: 2 },
  };
  const cc = intersectCurves(c1, c2, 1e-4);
  assert.equal(cc.length, 2);
  assert.ok(Math.abs(cc[0].x - expectedX1) < 1e-3 && Math.abs(cc[0].y - 1) < 1e-3);
  assert.ok(Math.abs(cc[1].x - expectedX2) < 1e-3 && Math.abs(cc[1].y - 1) < 1e-3);

  // Non-intersecting near-miss cubics -> empty.
  const cFar: CubicCurve2D = {
    kind: 'cubic',
    p0: { x: 0, y: 3 },
    p1: { x: 1, y: 2 },
    p2: { x: 2, y: 2 },
    p3: { x: 3, y: 3 },
  };
  assert.equal(intersectCurves(c1, cFar, 1e-4).length, 0);

  // Coincident overlapping cubics terminate cleanly and cap at <= 64 hits.
  const overlap = intersectCurves(c1, c1, 1e-4);
  assert.ok(overlap.length <= 64);
});

// ---------------------------------------------------------------------------
// 6. Construction planners (`intersections`, `through`, `angles`, `calc`)
// ---------------------------------------------------------------------------

test('construction planners emit clean TikZ with exact CRLF Undo and Class-C guards', () => {
  const doc = '\\begin{tikzpicture}\r\n  \\coordinate (A) at (0,0);\r\n\\end{tikzpicture}\r\n';

  const inter = planConstructPathIntersections(doc, 'curveA', 'curveB', ['I1', 'I2'], 'curveA');
  assertExactUndo(doc, inter);
  assert.ok(
    inter.nextSource.includes(
      '\\path[name intersections={of=curveA and curveB, by={I1, I2}, sort by=curveA}];'
    )
  );
  assert.equal(
    planConstructPathIntersections(doc, '\\directlua{x}', 'b', ['I1']).ok,
    false
  );

  const through = planInsertCircleThrough(doc, 'A', 'B', 'C1', ['thick', 'blue']);
  assertExactUndo(doc, through);
  assert.ok(
    through.nextSource.includes('\\node[draw, thick, blue, circle through=(B)] (C1) at (A) {};')
  );

  const angle = planInsertAnglePic(doc, {
    rayA: 'A',
    vertexO: 'O',
    rayB: 'B',
    labelTex: '$\\alpha$',
    radius: '0.8cm',
    eccentricity: 1.4,
  });
  assertExactUndo(doc, angle);
  assert.ok(
    angle.nextSource.includes(
      '\\pic[draw, "$\\alpha$", angle radius=0.8cm, angle eccentricity=1.4] {angle = A--O--B};'
    )
  );

  const rightAngle = planInsertAnglePic(doc, {
    rayA: 'A',
    vertexO: 'O',
    rayB: 'B',
    radius: '0.4cm',
    rightAngle: true,
  });
  assertExactUndo(doc, rightAngle);
  assert.ok(
    rightAngle.nextSource.includes(
      '\\pic[draw, angle radius=0.4cm] {right angle = A--O--B};'
    )
  );

  assert.equal(
    planInsertAnglePic(doc, { rayA: 'A', vertexO: 'O', rayB: 'B', labelTex: 'bad"quote' }).ok,
    false
  );

  const foot = planInsertPerpendicularFoot(doc, {
    pointCoord: 'P',
    segA: 'A',
    segB: 'B',
    footName: 'H',
  });
  assertExactUndo(doc, foot);
  assert.ok(foot.nextSource.includes('\\coordinate (H) at ($(A)!(P)!(B)$);'));
});

// ---------------------------------------------------------------------------
// 7. detectQuotesBabelWarning
// ---------------------------------------------------------------------------

test('detectQuotesBabelWarning detects Russian babel + TikZ quotes without babel library', () => {
  const missingDoc = [
    '\\documentclass{article}',
    '\\usepackage[russian]{babel}',
    '\\usepackage{tikz}',
    '\\usetikzlibrary{angles, quotes}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\pic["$\\alpha$", draw] {angle = A--O--B};',
    '\\end{tikzpicture}',
    '\\end{document}',
  ].join('\n');
  assert.deepEqual(detectQuotesBabelWarning(missingDoc), { missing: true, lineNumber: 7 });

  const fixedDoc = missingDoc.replace(
    '\\usetikzlibrary{angles, quotes}',
    '\\usetikzlibrary{angles, quotes, babel}'
  );
  assert.deepEqual(detectQuotesBabelWarning(fixedDoc), { missing: false, lineNumber: 0 });

  const docClassRussian = [
    '\\documentclass[russian]{article}',
    '\\usepackage{babel}',
    '\\begin{tikzpicture}',
    '  \\pic[draw, "$\\beta$"] {angle = A--O--B};',
    '\\end{tikzpicture}',
  ].join('\n');
  assert.deepEqual(detectQuotesBabelWarning(docClassRussian), { missing: true, lineNumber: 4 });

  // Commented-out and verbatim `\usetikzlibrary{babel}` must NOT silence warning.
  const commentedLib = [
    '\\usepackage[russian]{babel}',
    '% \\usetikzlibrary{babel}',
    '\\begin{verbatim}',
    '\\usetikzlibrary{babel}',
    '\\end{verbatim}',
    '\\pic["$\\gamma$"] {angle = A--O--B};',
  ].join('\n');
  assert.deepEqual(detectQuotesBabelWarning(commentedLib), { missing: true, lineNumber: 6 });

  const englishDoc = [
    '\\usepackage[english]{babel}',
    '\\pic["$\\alpha$"] {angle = A--O--B};',
  ].join('\n');
  assert.deepEqual(detectQuotesBabelWarning(englishDoc), { missing: false, lineNumber: 0 });
});

test('ARCH-API-01 TS-5 node and geometry ops succeed cleanly through executeMultiDomainOperation', () => {
  const st = createDefaultMultiDomainState();
  const baseDoc = '\\begin{tikzpicture}\n  \\node (A) at (0,0) {A};\n\\end{tikzpicture}\n';

  const ins = executeMultiDomainOperation(st, 'tikz.node.inspect', {
    statement: '\\node[draw, right=1cm of A] (B) {Hello};',
  });
  assert.equal(ins.ok, true);

  const pos = executeMultiDomainOperation(st, 'tikz.node.insert_positioned', {
    source: baseDoc,
    name: 'B',
    dir: 'right',
    distanceCm: 1.5,
    target: 'A',
    content: 'B',
  });
  assert.equal(pos.ok, true);

  const fit = executeMultiDomainOperation(st, 'tikz.node.insert_fit', {
    source: baseDoc,
    name: 'Box',
    targets: ['A'],
  });
  assert.equal(fit.ok, true);

  const ix = executeMultiDomainOperation(st, 'tikz.geom.intersect_paths', {
    source: baseDoc,
    pathA: 'p1',
    pathB: 'p2',
    byNames: ['I1'],
  });
  assert.equal(ix.ok, true);

  const circ = executeMultiDomainOperation(st, 'tikz.geom.circle_through', {
    source: baseDoc,
    centerCoord: 'A',
    throughCoord: '(1,0)',
    name: 'c1',
  });
  assert.equal(circ.ok, true);

  const ang = executeMultiDomainOperation(st, 'tikz.geom.pic_angle', {
    source: baseDoc,
    rayA: 'A',
    vertexO: 'O',
    rayB: 'B',
    rightAngle: true,
  });
  assert.equal(ang.ok, true);

  const perp = executeMultiDomainOperation(st, 'tikz.geom.perpendicular_foot', {
    source: baseDoc,
    pointCoord: 'P',
    segA: 'A',
    segB: 'B',
    footName: 'H',
  });
  assert.equal(perp.ok, true);
});

test('detectQuotesBabelWarning detects bare pic["..."] inside \\draw path operations', () => {
  const barePicDoc = [
    '\\documentclass{article}',
    '\\usepackage[russian]{babel}',
    '\\usepackage{tikz}',
    '\\usetikzlibrary{angles, quotes}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\draw pic[draw, "$\\theta$"] {angle = A--B--C};',
    '\\end{tikzpicture}',
    '\\end{document}',
  ].join('\n');
  assert.deepEqual(detectQuotesBabelWarning(barePicDoc), { missing: true, lineNumber: 7 });
});
