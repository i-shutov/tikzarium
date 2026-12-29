import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import {
  applyMultiSpanCheckedPatch,
  buildCleanAnalyticalPlotTex,
  buildCleanRotatedEllipseTex,
  buildCleanSmoothSplineTex,
  buildCleanThreePointArcTex,
  buildPathSvgD,
  formatArrowMetaSpec,
  formatDecorationOption,
  formatPatternMetaSpec,
  formatSpyStatement,
  parseArrowMetaSpec,
  parsePathActionGraph,
  parseTikzCst,
  planAppendPathSegment,
  planPatchPathSegmentCoord,
} from './tikz-cst';
import type {
  ArrowMetaTipName,
  CoordEvalContext,
  DecorationName,
  PathActionKind,
  PatternMetaName,
} from './tikz-cst';

function assertExactUndo(
  original: string,
  patchResult: ReturnType<typeof applyMultiSpanCheckedPatch>
): void {
  assert.equal(patchResult.ok, true, patchResult.errorRu);
  const undo = applyMultiSpanCheckedPatch(
    patchResult.nextSource,
    patchResult.inverseItems,
    patchResult.afterDigest
  );
  assert.equal(undo.ok, true, undo.errorRu);
  assert.equal(undo.nextSource, original);
  assert.equal(computeSourceDigest(undo.nextSource), computeSourceDigest(original));
}

function emptyCtx(): CoordEvalContext {
  return { env: { vars: {} } };
}

function firstPathStmtId(source: string): string {
  const cst = parseTikzCst(source);
  assert.ok(cst.pictures.length > 0, 'Expected at least one tikzpicture block');
  const stmt = cst.pictures[0].statements.find((s) => s.kind === 'path');
  assert.ok(stmt, 'Expected at least one path statement');
  return stmt.id;
}

// ---------------------------------------------------------------------------
// 1. PathActionGraph action kinds & preaction/postaction
// ---------------------------------------------------------------------------

test('parsePathActionGraph supports all 9 path action kinds and pre/post actions', () => {
  const kinds: PathActionKind[] = [
    'path',
    'draw',
    'fill',
    'filldraw',
    'pattern',
    'shade',
    'shadedraw',
    'clip',
    'useasboundingbox',
  ];

  for (const kind of kinds) {
    const graph = parsePathActionGraph(`\\${kind}[thick] (0,0) -- (1,1);`);
    assert.ok(graph, `Expected graph for \\${kind}`);
    assert.equal(graph.action, kind);
    assert.equal(graph.optionsRaw, '[thick]');
    assert.equal(graph.segments.length, 2);
    assert.equal(graph.segments[0].kind, 'moveTo');
    assert.equal(graph.segments[1].kind, 'lineTo');
  }

  const styled = parsePathActionGraph(
    '\\draw[preaction={draw=white, line width=3pt}, postaction={decorate}] (0,0) -- (2,0);'
  );
  assert.ok(styled);
  assert.deepEqual(styled.preactions, ['draw=white, line width=3pt']);
  assert.deepEqual(styled.postactions, ['decorate']);

  assert.equal(parsePathActionGraph('\\node (A) at (0,0) {hi};'), null);
});

// ---------------------------------------------------------------------------
// 2. All PathSegment kinds
// ---------------------------------------------------------------------------

test('parsePathActionGraph parses every supported segment kind and exact coordSpan', () => {
  const src = [
    '\\draw (0,0)',
    '-- (1,0)',
    '-| (2,1)',
    '|- (3,2)',
    '.. controls (3.2,2.8) and (3.8,2.8) .. (4,2)',
    '.. controls (4.5,1.5) .. (5,2)',
    'to[bend left=30] (6,2)',
    'rectangle (7,3)',
    'circle (1.5)',
    'circle[radius=0.8cm]',
    'ellipse (2 and 1)',
    'ellipse[x radius=3, y radius=1.5]',
    'arc (0:90:2)',
    'arc[start angle=10, delta angle=45, x radius=2, y radius=1]',
    'grid[step=0.5] (8,4)',
    'parabola bend (8.5,5) (9,4)',
    'sin (10,5)',
    'cos (11,4)',
    'svg "M 0 0 L 1 1"',
    'svg {M 1 1 C 2 2 3 2 4 1}',
    'plot[smooth] coordinates {(0,0) (1,1) (2,0)}',
    'plot[domain=0:2, samples=10] (\\x,{\\x^2})',
    'edge[dashed] (12,4)',
    'cycle;',
  ].join(' ');

  const graph = parsePathActionGraph(src);
  assert.ok(graph);
  assert.deepEqual(
    graph.segments.map((s) => s.kind),
    [
      'moveTo',
      'lineTo',
      'hvTo',
      'vhTo',
      'bezierControls',
      'bezierControls',
      'toCurve',
      'rectangle',
      'circle',
      'circle',
      'ellipse',
      'ellipse',
      'arc',
      'arc',
      'grid',
      'parabola',
      'sinCos',
      'sinCos',
      'svgPath',
      'svgPath',
      'plot',
      'plot',
      'edge',
      'cycle',
    ]
  );

  // Verify exact UTF-16 coordSpan slicing on representative segments
  const bezier2 = graph.segments[4];
  assert.equal(bezier2.control1Raw, '(3.2,2.8)');
  assert.equal(bezier2.control2Raw, '(3.8,2.8)');
  assert.equal(bezier2.coordRaw, '(4,2)');
  assert.ok(bezier2.coordSpan);
  assert.equal(src.slice(bezier2.coordSpan.start, bezier2.coordSpan.end), '(4,2)');

  const bezier1 = graph.segments[5];
  assert.equal(bezier1.control1Raw, '(4.5,1.5)');
  assert.equal(bezier1.control2Raw, undefined);
  assert.equal(bezier1.coordRaw, '(5,2)');

  const toSeg = graph.segments[6];
  assert.equal(toSeg.optionsRaw, '[bend left=30]');
  assert.equal(toSeg.coordRaw, '(6,2)');

  const circleParen = graph.segments[8];
  assert.equal(circleParen.radiusRaw, '1.5');
  const circleOpt = graph.segments[9];
  assert.equal(circleOpt.radiusRaw, '0.8cm');

  const ellipseParen = graph.segments[10];
  assert.equal(ellipseParen.xRadiusRaw, '2');
  assert.equal(ellipseParen.yRadiusRaw, '1');
  const ellipseOpt = graph.segments[11];
  assert.equal(ellipseOpt.xRadiusRaw, '3');
  assert.equal(ellipseOpt.yRadiusRaw, '1.5');

  const arcParen = graph.segments[12];
  assert.equal(arcParen.startAngleRaw, '0');
  assert.equal(arcParen.endAngleRaw, '90');
  assert.equal(arcParen.radiusRaw, '2');
  const arcOpt = graph.segments[13];
  assert.equal(arcOpt.startAngleRaw, '10');
  assert.equal(arcOpt.deltaAngleRaw, '45');
  assert.equal(arcOpt.xRadiusRaw, '2');
  assert.equal(arcOpt.yRadiusRaw, '1');

  const parabola = graph.segments[15];
  assert.equal(parabola.bendRaw, '(8.5,5)');
  assert.equal(parabola.coordRaw, '(9,4)');

  assert.equal(graph.segments[16].sinCosOp, 'sin');
  assert.equal(graph.segments[17].sinCosOp, 'cos');
  assert.equal(graph.segments[18].svgDataRaw, 'M 0 0 L 1 1');
  assert.equal(graph.segments[19].svgDataRaw, 'M 1 1 C 2 2 3 2 4 1');
  assert.equal(graph.segments[20].plotBodyRaw, 'coordinates {(0,0) (1,1) (2,0)}');
  assert.equal(graph.segments[21].plotBodyRaw, '(\\x,{\\x^2})');
  assert.equal(graph.segments[22].optionsRaw, '[dashed]');
  assert.equal(graph.segments[22].coordRaw, '(12,4)');
});

// ---------------------------------------------------------------------------
// 3. Inline decorations, surgical CRLF patch & exact Undo
// ---------------------------------------------------------------------------

test('path coordinate edits preserve + and ++ and only patch the confirmed calc literal', () => {
  const source = [
    '% автор 😀',
    '\\begin{tikzpicture}',
    '  \\draw (0,0) -- +(2,0) -- ++(3,0) -- ($(A.base)! 0.25 !(B.center)$);',
    '\\end{tikzpicture}',
  ].join('\r\n');
  const [stmt] = parseTikzCst(source).pictures[0].statements;
  const digest = computeSourceDigest(source);
  for (const [index, coord, expected] of [
    [1, '+(7,0)', source.replace('+(2,0)', '+(7,0)')],
    [2, '++(8,0)', source.replace('++(3,0)', '++(8,0)')],
    [3, '($(A.base)! .75 !(B.center)$)', source.replace('0.25', '.75')],
  ] as const) {
    const patch = planPatchPathSegmentCoord(source, stmt.id, index, coord, digest);
    assert.equal(patch.nextSource, expected);
    assertExactUndo(source, patch);
    if (index === 3) assert.equal(patch.inverseItems[0].expectedText, '.75');
  }
  for (const [index, coord] of [
    [1, '(7,0)'], [1, '++(7,0)'], [2, '+(8,0)'],
    [3, '(1,2)'], [3, '($(C.base)! .75 !(B.center)$)'],
    [3, '($(A.base)! {\\ratio} !(B.center)$)'],
  ] as const) {
    const patch = planPatchPathSegmentCoord(source, stmt.id, index, coord, digest);
    assert.equal(patch.ok, false, coord);
    assert.equal(patch.nextSource, source);
  }
  const opaque = source.replace('0.25', '\\ratio');
  const opaqueStmt = parseTikzCst(opaque).pictures[0].statements[0];
  assert.equal(planPatchPathSegmentCoord(opaque, opaqueStmt.id, 3, '($(A.base)! .75 !(B.center)$)').ok, false);
});

test('planPatchPathSegmentCoord preserves multi-line inline nodes, comments, and CRLF with exact Undo', () => {
  const source = [
    '\\begin{tikzpicture}',
    '\\draw[thick] (0,0) coordinate (A)',
    '  -- node[above, align=center] {Line 1\\\\',
    '     sin(x) stays text} (2,1) % user comment',
    '  -- pic[red] (P) {gear} (4,0);',
    '\\end{tikzpicture}',
  ].join('\r\n');

  const stmtId = firstPathStmtId(source);
  const cst = parseTikzCst(source);
  const stmt = cst.pictures[0].statements[0];
  const graph = parsePathActionGraph(source.slice(stmt.span.start, stmt.span.end), stmt.span.start);
  assert.ok(graph);
  assert.equal(graph.segments.length, 3);
  assert.equal(graph.segments[0].inlineNodes.length, 1);
  assert.equal(graph.segments[0].inlineNodes[0].kind, 'coordinate');
  assert.equal(graph.segments[0].inlineNodes[0].name, 'A');
  assert.equal(graph.segments[1].inlineNodes.length, 1);
  assert.equal(graph.segments[1].inlineNodes[0].kind, 'node');
  assert.equal(graph.segments[1].inlineNodes[0].optionsRaw, '[above, align=center]');
  assert.equal(graph.segments[2].inlineNodes.length, 1);
  assert.equal(graph.segments[2].inlineNodes[0].kind, 'pic');
  assert.equal(graph.segments[2].inlineNodes[0].name, 'P');

  const digest = computeSourceDigest(source);
  const patched = planPatchPathSegmentCoord(source, stmtId, 1, '(3, 2.5)', digest);
  assertExactUndo(source, patched);

  const expected = source.replace('(2,1)', '(3, 2.5)');
  assert.equal(patched.nextSource, expected);
  assert.ok(patched.nextSource.includes('Line 1\\\\\r\n     sin(x) stays text'));
  assert.ok(patched.nextSource.includes('% user comment\r\n'));
  assert.equal(patched.lineEnding, '\r\n');

  // Validation refusals
  assert.equal(planPatchPathSegmentCoord(source, stmtId, 1, '(3,2)', 'bad-digest').ok, false);
  assert.equal(planPatchPathSegmentCoord(source, stmtId, 1, '(\\write18{id},0)').ok, false);
  assert.equal(planPatchPathSegmentCoord(source, stmtId, 1, '(3,\n2)').ok, false);
  assert.equal(planPatchPathSegmentCoord(source, stmtId, 1, '(3,2%oops)').ok, false);
  assert.equal(planPatchPathSegmentCoord(source, stmtId, 1, '(3,2').ok, false);
  assert.equal(planPatchPathSegmentCoord(source, stmtId, 9, '(3,2)').ok, false);
});

test('parsePathActionGraph safely skips comments, \\verb, and verbatim blocks inside node text', () => {
  const src =
    '\\draw (0,0) % comment -- (99,99)\n  -- node {\\verb|-- (88,88)| \\begin{verbatim}-- (77,77)\\end{verbatim}} (2,0);';
  const graph = parsePathActionGraph(src);
  assert.ok(graph);
  assert.equal(graph.segments.length, 2);
  assert.equal(graph.segments[0].coordRaw, '(0,0)');
  assert.equal(graph.segments[1].coordRaw, '(2,0)');
  assert.equal(graph.segments[1].inlineNodes.length, 1);
});

// ---------------------------------------------------------------------------
// 4. planAppendPathSegment
// ---------------------------------------------------------------------------

test('planAppendPathSegment inserts before trailing semicolon with exact Undo and rejects unsafe inputs', () => {
  const source = [
    '\\begin{tikzpicture}',
    '\\draw (0,0) -- (1,0); % trailing note',
    '\\end{tikzpicture}',
  ].join('\r\n');
  const stmtId = firstPathStmtId(source);
  const digest = computeSourceDigest(source);

  const appended = planAppendPathSegment(source, stmtId, '-- (2,1) cycle', digest);
  assertExactUndo(source, appended);
  assert.ok(appended.nextSource.includes('\\draw (0,0) -- (1,0) -- (2,1) cycle; % trailing note'));

  // Refusals
  assert.equal(planAppendPathSegment(source, stmtId, '-- (2,1) \\directlua{os.exit()}').ok, false);
  assert.equal(planAppendPathSegment(source, stmtId, '-- (2,1)\n-- (3,0)').ok, false);
  assert.equal(planAppendPathSegment(source, stmtId, '-- (2,1);').ok, false);
  assert.equal(planAppendPathSegment(source, stmtId, '-- (2,1) % bad').ok, false);
  assert.equal(planAppendPathSegment(source, stmtId, '-- {(2,1)').ok, false);
});

// ---------------------------------------------------------------------------
// 5. buildPathSvgD
// ---------------------------------------------------------------------------

test('buildPathSvgD keeps single-plus chains relative to the last absolute or double-plus point', () => {
  const identity = (x: number, y: number) => ({ x, y });
  const cases = [
    [
      '\\draw (0,0) -- +(1,0) -- +(0,1);',
      'M 0 0 L 1 0 L 0 1',
    ],
    [
      '\\draw (2,1) -- + (1,0) -- ++(0,2) -- +(2,0) -- (10,0) -- +(0,1);',
      'M 2 1 L 3 1 L 2 3 L 4 3 L 10 0 L 10 1',
    ],
    [
      '\\draw (0,0) -- +(2,1) -| +(1,3) -- ++(2,4);',
      'M 0 0 L 2 1 L 1 1 L 1 3 L 2 4',
    ],
  ];
  for (const [source, expected] of cases) {
    const graph = parsePathActionGraph(source);
    assert.ok(graph, source);
    assert.equal(buildPathSvgD(graph, emptyCtx(), identity), expected, source);
  }
});

test('buildPathSvgD converts move/line/hv/vh/bezier/toCurve/rectangle/circle/ellipse/arc/cycle', () => {
  const identity = (x: number, y: number) => ({ x, y });
  const flipY = (x: number, y: number) => ({ x: x * 10, y: -y * 10 });

  const poly = parsePathActionGraph('\\draw (0,0) -- (2,0) -| (3,1) |- (1,2) cycle;');
  assert.ok(poly);
  assert.equal(buildPathSvgD(poly, emptyCtx(), identity), 'M 0 0 L 2 0 L 3 0 L 3 1 L 3 2 L 1 2 Z');

  const bezier = parsePathActionGraph(
    '\\draw (0,0) .. controls (1,2) and (3,2) .. (4,0) .. controls (5,-1) .. (6,0);'
  );
  assert.ok(bezier);
  assert.equal(
    buildPathSvgD(bezier, emptyCtx(), identity),
    'M 0 0 C 1 2 3 2 4 0 C 5 -1 5 -1 6 0'
  );

  // to[bend left=45] from (0,0) to (2,0) bows above chord (positive y in math coords)
  const bend = parsePathActionGraph('\\draw (0,0) to[bend left=45] (2,0);');
  assert.ok(bend);
  const bendD = buildPathSvgD(bend, emptyCtx(), identity);
  assert.match(bendD, /^M 0 0 C /);
  const bendMatch = /^M 0 0 C ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) 2 0$/.exec(bendD);
  assert.ok(bendMatch, `Unexpected bend path: ${bendD}`);
  assert.ok(Number(bendMatch[2]) > 0, 'bend left should lift c1.y above chord');
  assert.ok(Number(bendMatch[4]) > 0, 'bend left should lift c2.y above chord');

  // rectangle
  const rect = parsePathActionGraph('\\draw (1,1) rectangle (4,3);');
  assert.ok(rect);
  assert.equal(buildPathSvgD(rect, emptyCtx(), identity), 'M 1 1 L 4 1 L 4 3 L 1 3 Z');

  // circle
  const circle = parsePathActionGraph('\\draw (2,3) circle (1);');
  assert.ok(circle);
  assert.equal(
    buildPathSvgD(circle, emptyCtx(), identity),
    'M 2 3 M 3 3 A 1 1 0 1 0 1 3 A 1 1 0 1 0 3 3 Z'
  );

  // ellipse
  const ellipse = parsePathActionGraph('\\draw (0,0) ellipse (3 and 1);');
  assert.ok(ellipse);
  assert.equal(
    buildPathSvgD(ellipse, emptyCtx(), identity),
    'M 0 0 M 3 0 A 3 1 0 1 0 -3 0 A 3 1 0 1 0 3 0 Z'
  );

  // arc (0 -> 90, CCW in math coords) with standard vs flipped Y
  const arc = parsePathActionGraph('\\draw (1,0) arc (0:90:1);');
  assert.ok(arc);
  assert.equal(buildPathSvgD(arc, emptyCtx(), identity), 'M 1 0 A 1 1 0 0 1 0 1');
  assert.equal(buildPathSvgD(arc, emptyCtx(), flipY), 'M 10 0 A 10 10 0 0 0 0 -10');

  // arc with delta > 180 sets largeArc = 1
  const bigArc = parsePathActionGraph('\\draw (1,0) arc (0:270:1);');
  assert.ok(bigArc);
  assert.equal(buildPathSvgD(bigArc, emptyCtx(), identity), 'M 1 0 A 1 1 0 1 1 0 -1');
});

// ---------------------------------------------------------------------------
// 6. Visual grammar helpers (arrows.meta, patterns.meta, decorations.*, spy)
// ---------------------------------------------------------------------------

test('formatArrowMetaSpec and parseArrowMetaSpec round-trip all 7 tips and options', () => {
  const tips: ArrowMetaTipName[] = [
    'Stealth',
    'Latex',
    'Triangle',
    'Circle',
    'Bar',
    'Bracket',
    'Hooks',
  ];
  for (const tip of tips) {
    assert.equal(formatArrowMetaSpec({ tip }), tip);
    assert.deepEqual(parseArrowMetaSpec(tip), { tip });
  }

  const formatted = formatArrowMetaSpec({
    tip: 'Stealth',
    length: '6pt',
    width: '4pt',
    angle: '45:6pt',
    open: true,
    round: true,
    sep: '2pt',
  });
  assert.equal(formatted, 'Stealth[length=6pt, width=4pt, angle=45:6pt, open, round, sep=2pt]');
  assert.deepEqual(parseArrowMetaSpec(formatted), {
    tip: 'Stealth',
    length: '6pt',
    width: '4pt',
    angle: '45:6pt',
    open: true,
    round: true,
    sep: '2pt',
  });

  assert.throws(() => parseArrowMetaSpec('UnknownTip'));
  assert.throws(() => formatArrowMetaSpec({ tip: 'Latex', length: '\\let\\a=1' }));
});

test('formatPatternMetaSpec formats all supported patterns and rejects Class-C tokens', () => {
  const patterns: PatternMetaName[] = ['Lines', 'Hatch', 'Dots', 'Stars'];
  for (const pattern of patterns) {
    assert.equal(formatPatternMetaSpec({ pattern }), pattern);
  }
  assert.equal(
    formatPatternMetaSpec({
      pattern: 'Lines',
      angle: '45',
      distance: '4pt',
      lineWidth: '0.5pt',
      radius: '1pt',
      xshift: '2pt',
      yshift: '3pt',
    }),
    'Lines[angle=45, distance=4pt, line width=0.5pt, radius=1pt, xshift=2pt, yshift=3pt]'
  );
  assert.throws(() => formatPatternMetaSpec({ pattern: 'Dots', distance: '\\pgfextra{x}' }));
});

test('formatDecorationOption returns exact options and required libraries', () => {
  const cases: Array<{ name: DecorationName; lib: string }> = [
    { name: 'snake', lib: 'decorations.pathmorphing' },
    { name: 'zigzag', lib: 'decorations.pathmorphing' },
    { name: 'coil', lib: 'decorations.pathmorphing' },
    { name: 'random steps', lib: 'decorations.pathmorphing' },
    { name: 'brace', lib: 'decorations.pathreplacing' },
    { name: 'ticks', lib: 'decorations.pathreplacing' },
    { name: 'markings', lib: 'decorations.markings' },
    { name: 'text along path', lib: 'decorations.text' },
  ];

  for (const c of cases) {
    const res = formatDecorationOption({ name: c.name });
    assert.equal(res.requiredLibrary, c.lib);
    assert.equal(res.option, `decorate, decoration={${c.name}}`);
  }

  const brace = formatDecorationOption({
    name: 'brace',
    amplitude: '5pt',
    raise: '2pt',
    mirror: true,
  });
  assert.equal(brace.requiredLibrary, 'decorations.pathreplacing');
  assert.equal(brace.option, 'decorate, decoration={brace, amplitude=5pt, raise=2pt, mirror}');

  const textPath = formatDecorationOption({ name: 'text along path', text: 'Arc Label' });
  assert.equal(textPath.requiredLibrary, 'decorations.text');
  assert.equal(textPath.option, 'decorate, decoration={text along path, text={Arc Label}}');

  assert.throws(() =>
    formatDecorationOption({ name: 'text along path', text: 'bad % comment' })
  );
  assert.throws(() =>
    formatDecorationOption({ name: 'markings', mark: '\\directlua{1}' })
  );
});

test('formatSpyStatement emits clean \\spy syntax and validates coordinates/options', () => {
  const stmt = formatSpyStatement({
    target: '(1.5, 2)',
    inNodeAt: '(5, 2)',
    shape: 'circle',
    magnification: 3,
    size: '2cm',
    color: 'blue',
    connectSpies: true,
  });
  assert.equal(
    stmt,
    '\\spy[circle, magnification=3, size=2cm, color=blue, connect spies] on (1.5, 2) in node at (5, 2);'
  );
  assert.equal(formatSpyStatement({ target: '(P)', inNodeAt: '(Q)' }), '\\spy on (P) in node at (Q);');

  assert.throws(() => formatSpyStatement({ target: '1,2', inNodeAt: '(Q)' }));
  assert.throws(() => formatSpyStatement({ target: '(P)', inNodeAt: '(Q)', color: 'red\nblue' }));
  assert.throws(() => formatSpyStatement({ target: '(P)', inNodeAt: '(Q)', size: '\\write18{x}' }));
});

// ---------------------------------------------------------------------------
// 7. Clean parametric CAD generators (zero % tikzarium:n1:)
// ---------------------------------------------------------------------------

test('Clean CAD generators emit pure TikZ without tikzarium:n1: and pass Class-C validation', () => {
  // Three-point arc (CCW upper semicircle through (0,1))
  const upperArc = buildCleanThreePointArcTex(
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { drawOptions: 'thick, blue' }
  );
  assert.equal(upperArc, '\\draw[thick, blue] (1,0) arc[start angle=0, end angle=180, radius=1];');
  assert.ok(!upperArc.includes('tikzarium:n1:'));
  assert.ok(parsePathActionGraph(upperArc));

  // Three-point arc (CW lower semicircle through (0,-1))
  const lowerArc = buildCleanThreePointArcTex(
    { x: 1, y: 0 },
    { x: 0, y: -1 },
    { x: -1, y: 0 }
  );
  assert.equal(lowerArc, '\\draw (1,0) arc[start angle=0, end angle=-180, radius=1];');
  assert.ok(!lowerArc.includes('tikzarium:n1:'));

  // Collinear refusal
  assert.throws(() =>
    buildCleanThreePointArcTex({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 })
  );

  // Rotated ellipse
  const rotEllipse = buildCleanRotatedEllipseTex({ x: 1, y: 2 }, 3, 1.5, 30, {
    drawOptions: 'red',
  });
  assert.equal(
    rotEllipse,
    '\\draw[rotate around={30:(1,2)}, red] (1,2) ellipse[x radius=3, y radius=1.5];'
  );
  assert.ok(!rotEllipse.includes('tikzarium:n1:'));
  assert.ok(parsePathActionGraph(rotEllipse));

  // Unrotated ellipse omits rotate around
  const flatEllipse = buildCleanRotatedEllipseTex({ x: 0, y: 0 }, 2, 1, 0);
  assert.equal(flatEllipse, '\\draw (0,0) ellipse[x radius=2, y radius=1];');
  assert.throws(() => buildCleanRotatedEllipseTex({ x: 0, y: 0 }, -1, 1, 0));

  // Smooth spline
  const spline = buildCleanSmoothSplineTex(
    [
      { x: 0, y: 0 },
      { x: 1, y: 2 },
      { x: 2, y: 1 },
    ],
    { closed: true, tension: 0.7, drawOptions: 'thick' }
  );
  assert.equal(
    spline,
    '\\draw[thick] plot[smooth cycle, tension=0.7] coordinates {(0,0) (1,2) (2,1)};'
  );
  assert.ok(!spline.includes('tikzarium:n1:'));
  assert.ok(parsePathActionGraph(spline));
  assert.throws(() => buildCleanSmoothSplineTex([{ x: 0, y: 0 }]));

  // Analytical plot
  const plot = buildCleanAnalyticalPlotTex(-2, 2, 80, 'sin(\\x r)', {
    drawOptions: 'teal, thick',
  });
  assert.equal(
    plot,
    '\\draw[teal, thick] plot[domain=-2:2, samples=80, smooth] (\\x,{sin(\\x r)});'
  );
  assert.ok(!plot.includes('tikzarium:n1:'));
  assert.ok(parsePathActionGraph(plot));

  // Refusals for analytical plot
  assert.throws(() => buildCleanAnalyticalPlotTex(2, 1, 20, '\\x'));
  assert.throws(() => buildCleanAnalyticalPlotTex(0, 1, 1, '\\x'));
  assert.throws(() => buildCleanAnalyticalPlotTex(0, 1, 20, '\\immediate\\write18{id}'));
  assert.throws(() => buildCleanAnalyticalPlotTex(0, 1, 20, 'sin(\\x r) % comment'));
  assert.throws(() => buildCleanAnalyticalPlotTex(0, 1, 20, 'sin(\\x\nr)'));
  assert.throws(() => buildCleanAnalyticalPlotTex(0, 1, 20, 'sin(\\x r'));
});
