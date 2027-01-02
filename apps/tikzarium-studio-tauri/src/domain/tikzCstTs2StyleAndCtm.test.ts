import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import {
  DEFAULT_BASIS_3D,
  IDENTITY_AFFINE,
  affineDeterminant,
  affineToSvgTransform,
  applyAffinePoint,
  applyMultiSpanCheckedPatch,
  buildStyleCascadeFromSource,
  computeScopeCtmStack,
  extractPgfLayersAndClips,
  findTransformCanvasWarnings,
  invertAffine,
  invertWorldDeltaToLocalCm,
  multiplyAffine,
  parsePgfKeysAst,
  parseScopeCtmDelta,
  parseTikzCst,
  patchPgfKeyInBracket,
  planDeclarePgfLayer,
  planMoveStatementToLayer,
  planUpsertTikzStyle,
  planWrapStatementsInScope,
  resolveStatementStyle,
} from './tikz-cst';

function assertNear(actual: number, expected: number, eps = 1e-6, label?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label ? `${label}: ` : ''}expected ${actual} to be within ${eps} of ${expected}`
  );
}

function assertExactUndo(original: string, patchResult: ReturnType<typeof applyMultiSpanCheckedPatch>): void {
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

// ---------------------------------------------------------------------------
// 1. parsePgfKeysAst
// ---------------------------------------------------------------------------

test('parsePgfKeysAst handles nested groups, xcolor, comments, escapes, trailing commas, and baseOffset', () => {
  const raw =
    'fill=blue!40!black, % primary fill\n' +
    'rotate around={45:(1,2)}, dash pattern={on 2pt off 3pt}, ' +
    'node contents={a\\,b\\%c\\=d}, thick,';
  const base = 17;
  const entries = parsePgfKeysAst(raw, base);

  assert.equal(entries.length, 5);
  assert.equal(entries[0].keyRaw, 'fill');
  assert.equal(entries[0].keyName, 'fill');
  assert.equal(entries[0].valueRaw, 'blue!40!black');
  assert.equal(raw.slice(entries[0].keyStart - base, entries[0].keyEnd - base), 'fill');
  assert.equal(raw.slice(entries[0].valueStart! - base, entries[0].valueEnd! - base), 'blue!40!black');
  assert.equal(raw.slice(entries[0].entryStart - base, entries[0].entryEnd - base), 'fill=blue!40!black');

  assert.equal(entries[1].keyName, 'rotate around');
  assert.equal(entries[1].valueRaw, '{45:(1,2)}');

  assert.equal(entries[2].keyName, 'dash pattern');
  assert.equal(entries[2].valueRaw, '{on 2pt off 3pt}');

  assert.equal(entries[3].keyName, 'node contents');
  assert.equal(entries[3].valueRaw, '{a\\,b\\%c\\=d}');

  assert.equal(entries[4].keyName, 'thick');
  assert.equal(entries[4].valueRaw, undefined);
  assert.equal(entries[4].valueStart, undefined);
  assert.equal(entries[4].valueEnd, undefined);
});

test('parsePgfKeysAst recognizes all 7 pgfkeys handlers and ignores comment after value', () => {
  const raw = [
    'a/.style={draw=red}, % inline comment',
    'b/.append style={thick}',
    'c/.prefix style={dashed}',
    'd/.code={\\def\\x{#1}}',
    'e/.default=blue!20',
    'f/.estore in=\\myVal',
    'g/.is choice',
  ].join(',\n');

  const entries = parsePgfKeysAst(raw, 0);
  assert.equal(entries.length, 7);
  assert.deepEqual(
    entries.map((e) => [e.keyName, e.handler]),
    [
      ['a', 'style'],
      ['b', 'append-style'],
      ['c', 'prefix-style'],
      ['d', 'code'],
      ['e', 'default'],
      ['f', 'estore-in'],
      ['g', 'is-choice'],
    ]
  );
  assert.equal(entries[0].valueRaw, '{draw=red}');
  assert.equal(entries[4].valueRaw, 'blue!20');
  assert.equal(entries[6].valueRaw, undefined);
});

// ---------------------------------------------------------------------------
// 2. patchPgfKeyInBracket
// ---------------------------------------------------------------------------

test('patchPgfKeyInBracket performs minimal replace/insert/remove preserving comments', () => {
  assert.equal(
    patchPgfKeyInBracket('[draw=red, thick]', 'draw', 'blue!40!black'),
    '[draw=blue!40!black, thick]'
  );
  assert.equal(patchPgfKeyInBracket('[draw = red, thick]', 'draw', 'green'), '[draw = green, thick]');
  assert.equal(patchPgfKeyInBracket('[]', 'draw', 'blue'), '[draw=blue]');
  assert.equal(patchPgfKeyInBracket('[thick]', 'fill', 'yellow'), '[thick, fill=yellow]');
  assert.equal(patchPgfKeyInBracket('[thick,]', 'fill', 'yellow'), '[thick, fill=yellow]');
  assert.equal(patchPgfKeyInBracket('[draw=red]', 'dashed', ''), '[draw=red, dashed]');
  assert.equal(patchPgfKeyInBracket('[draw=red, dashed]', 'dashed', ''), '[draw=red, dashed]');
  assert.equal(patchPgfKeyInBracket('[draw, thick]', 'draw', 'red'), '[draw=red, thick]');

  assert.equal(patchPgfKeyInBracket('[draw=red, thick]', 'draw', null), '[thick]');
  assert.equal(patchPgfKeyInBracket('[a=1, draw=red, thick]', 'draw', null), '[a=1, thick]');
  assert.equal(patchPgfKeyInBracket('[thick, draw=red]', 'draw', null), '[thick]');
  assert.equal(patchPgfKeyInBracket('[draw=red]', 'draw', null), '[]');
  assert.equal(patchPgfKeyInBracket('[thick]', 'missing', null), '[thick]');

  const multiline = '[\r\n  draw=red, % keep color comment\r\n  fill=yellow,\r\n]';
  const patched = patchPgfKeyInBracket(multiline, 'draw', 'cyan');
  assert.equal(patched, '[\r\n  draw=cyan, % keep color comment\r\n  fill=yellow,\r\n]');

  const removedWithComment = '[draw=red, % keep me\n]';
  assert.equal(patchPgfKeyInBracket(removedWithComment, 'draw', null), '[% keep me\n]');

  // Non-bracket input fails closed unchanged.
  assert.equal(patchPgfKeyInBracket('draw=red', 'draw', 'blue'), 'draw=red');
});

// ---------------------------------------------------------------------------
// 3. Style cascade & provenance
// ---------------------------------------------------------------------------

test('buildStyleCascadeFromSource and resolveStatementStyle honour full cascade and #1/.default', () => {
  const source = [
    '\\tikzset{',
    '  every picture/.style={line width=0.4pt, draw=gray},',
    '  every scope/.style={draw=black},',
    '  every path/.style={line cap=round},',
    '  every node/.style={font=\\small, text=black},',
    '  every label/.style={font=\\tiny},',
    '  every pin/.style={pin distance=4mm},',
    '  accent/.style={fill=#1, draw=blue!80!black},',
    '  accent/.default=blue!20,',
    '  accent/.append style={thick},',
    '  accent/.prefix style={rounded corners=2pt},',
    '  loopA/.style={loopB},',
    '  loopB/.style={loopA, fill=pink},',
    '}',
    '\\begin{tikzpicture}',
    '\\end{tikzpicture}',
  ].join('\n');

  const cascade = buildStyleCascadeFromSource(source);
  assert.ok(cascade.styles.accent);
  assert.equal(cascade.styles.accent.argDefault, 'blue!20');
  assert.equal(cascade.styles.accent.hasArgPlaceholder, true);

  // Node using default argument for `accent` inside a scope overriding `text`.
  const nodeResolved = resolveStatementStyle(
    cascade,
    ['[text=orange, draw=teal]'],
    '[accent, fill=red!30]',
    'node'
  );
  assert.equal(nodeResolved['line width'].source, 'every-picture');
  assert.equal(nodeResolved['font'].source, 'every-node');
  assert.equal(nodeResolved['text'].value, 'orange');
  assert.equal(nodeResolved['text'].source, 'scope-option');
  assert.equal(nodeResolved['rounded corners'].source, 'tikzset-style');
  assert.equal(nodeResolved['rounded corners'].sourceName, 'accent');
  assert.equal(nodeResolved['thick'].source, 'tikzset-style');
  assert.equal(nodeResolved['draw'].value, 'blue!80!black');
  assert.equal(nodeResolved['draw'].source, 'tikzset-style');
  assert.equal(nodeResolved['fill'].value, 'red!30');
  assert.equal(nodeResolved['fill'].source, 'statement-option');

  // Explicit `#1` argument overrides `/.default`.
  const withArg = resolveStatementStyle(cascade, [], '[accent=green!50]', 'path');
  assert.equal(withArg['line cap'].source, 'every-path');
  assert.equal(withArg['fill'].value, 'green!50');

  // Default `#1` used when no value passed.
  const withDefault = resolveStatementStyle(cascade, [], '[accent]', 'label');
  assert.equal(withDefault['font'].source, 'every-label');
  assert.equal(withDefault['fill'].value, 'blue!20');

  // `every pin` hook works.
  const pinResolved = resolveStatementStyle(cascade, [], '', 'pin');
  assert.equal(pinResolved['pin distance'].value, '4mm');
  assert.equal(pinResolved['pin distance'].source, 'every-pin');

  // Mutual recursion cycle guard terminates cleanly without mutating caller cascade.
  const cyc = resolveStatementStyle(cascade, ['[local/.style={draw=purple}]'], '[loopA, local]', 'node');
  assert.equal(cyc['fill'].value, 'pink');
  assert.equal(cyc['draw'].value, 'purple');
  assert.equal(cascade.styles.local, undefined);
});

// ---------------------------------------------------------------------------
// 4. Layers & scoped clips
// ---------------------------------------------------------------------------

test('extractPgfLayersAndClips extracts declared layers, order, pgfonlayer blocks, and scoped clips', () => {
  const source = [
    '\\pgfdeclarelayer{background}',
    '\\pgfdeclarelayer{foreground}',
    '\\pgfsetlayers{background,main,foreground}',
    '\\begin{tikzpicture}',
    '  \\clip (0,0) rectangle (4,4);',
    '  \\begin{pgfonlayer}{background}',
    '    \\fill[gray!10] (0,0) rectangle (4,4);',
    '  \\end{pgfonlayer}',
    '  \\begin{scope}[shift={(1,0)}]',
    '    \\path[clip] (0,0) circle (1cm);',
    '    \\draw (0,0) -- (2,0);',
    '  \\end{scope}',
    '\\end{tikzpicture}',
  ].join('\n');

  const info = extractPgfLayersAndClips(source);
  assert.deepEqual(info.declaredLayers, ['background', 'foreground']);
  assert.deepEqual(info.layerOrder, ['background', 'main', 'foreground']);
  assert.equal(info.pgfonlayerBlocks.length, 1);
  assert.equal(info.pgfonlayerBlocks[0].layerName, 'background');

  assert.equal(info.clipStatements.length, 2);
  assert.equal(info.clipStatements[0].scopeId, null);
  assert.match(info.clipStatements[0].rawCommand, /^\\clip/);
  assert.ok(info.clipStatements[1].scopeId !== null);
  assert.match(info.clipStatements[1].rawCommand, /^\\path\[clip\]/);
});

// ---------------------------------------------------------------------------
// 5. Atomic patch planners (with CRLF + exact 1x Undo)
// ---------------------------------------------------------------------------

test('planUpsertTikzStyle creates, appends, and updates styles in place with CRLF + exact Undo', () => {
  // Case A: Insert brand new \tikzset before \begin{document}.
  const noStyleDoc = [
    '\\documentclass{article}',
    '\\usepackage{tikz}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\draw (0,0) -- (1,1);',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\r\n');

  const rCreate = planUpsertTikzStyle(noStyleDoc, 'mybox', 'draw=red, fill=#1', 'blue!10');
  assertExactUndo(noStyleDoc, rCreate);
  assert.ok(rCreate.nextSource.includes('\\tikzset{mybox/.style={draw=red, fill=#1}, mybox/.default={blue!10}}\r\n\\begin{document}'));
  assert.equal(rCreate.lineEnding, '\r\n');

  // Case B: Append to existing \tikzset.
  const rAppend = planUpsertTikzStyle(rCreate.nextSource, 'dashedLine', 'dashed, thick');
  assertExactUndo(rCreate.nextSource, rAppend);
  assert.ok(rAppend.nextSource.includes('dashedLine/.style={dashed, thick}'));

  // Case C: Update existing style and default in place.
  const rUpdate = planUpsertTikzStyle(rAppend.nextSource, 'mybox', 'draw=black, fill=#1', 'green!20');
  assertExactUndo(rAppend.nextSource, rUpdate);
  assert.ok(rUpdate.nextSource.includes('mybox/.style={draw=black, fill=#1}'));
  assert.ok(rUpdate.nextSource.includes('mybox/.default={green!20}'));

  // Invalid empty name fails closed.
  const rBad = planUpsertTikzStyle(noStyleDoc, '   ', 'draw=red');
  assert.equal(rBad.ok, false);
  assert.ok(rBad.errorRu);
});

test('planWrapStatementsInScope wraps exact bytes preserving CRLF, comments, and exact Undo', () => {
  const source = [
    '\\begin{tikzpicture}',
    '  % keep top comment',
    '  \\draw (0,0) -- (1,0); % inline',
    '  \\node (A) at (1,1) {hi};',
    '\\end{tikzpicture}',
    '',
  ].join('\r\n');

  const doc = parseTikzCst(source);
  const first = doc.pictures[0].statements[0];
  const second = doc.pictures[0].statements[1];

  const wrapped = planWrapStatementsInScope(
    source,
    first.span.start,
    second.span.end,
    'shift={(2,1)}, rotate=30'
  );
  assertExactUndo(source, wrapped);
  assert.ok(wrapped.nextSource.includes('\\begin{scope}[shift={(2,1)}, rotate=30]\r\n'));
  assert.ok(wrapped.nextSource.includes('\r\n  \\end{scope}'));
  assert.ok(wrapped.nextSource.includes('% keep top comment'));
  assert.ok(wrapped.nextSource.includes('% inline'));

  const bad = planWrapStatementsInScope(source, 10, 10, 'scale=2');
  assert.equal(bad.ok, false);
  assert.ok(bad.errorRu);
});

test('planDeclarePgfLayer and planMoveStatementToLayer declare background before main with exact Undo', () => {
  const source = [
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\draw (0,0) -- (2,2);',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\r\n');

  // Declare layer.
  const decl = planDeclarePgfLayer(source, 'background');
  assertExactUndo(source, decl);
  assert.ok(decl.nextSource.includes('\\pgfdeclarelayer{background}\r\n\\pgfsetlayers{background,main}\r\n'));

  // Re-declaring is an exact no-op.
  const noop = planDeclarePgfLayer(decl.nextSource, 'background');
  assert.equal(noop.ok, true);
  assert.equal(noop.appliedCount, 0);
  assert.equal(noop.nextSource, decl.nextSource);

  // Move statement directly to an undeclared layer (auto-declares + wraps atomically).
  const doc = parseTikzCst(source);
  const drawId = doc.pictures[0].statements[0].id;
  const moved = planMoveStatementToLayer(source, drawId, 'background');
  assertExactUndo(source, moved);
  assert.ok(moved.nextSource.includes('\\pgfdeclarelayer{background}'));
  assert.ok(moved.nextSource.includes('\\begin{pgfonlayer}{background}\r\n  \\draw (0,0) -- (2,2);\r\n  \\end{pgfonlayer}'));

  // Moving the sole child of an existing pgfonlayer renames the header without nesting.
  const movedDoc = parseTikzCst(moved.nextSource);
  const innerStmtId = movedDoc.pictures[0].statements[0].children[0].id;
  const renamed = planMoveStatementToLayer(moved.nextSource, innerStmtId, 'overlay');
  assertExactUndo(moved.nextSource, renamed);
  assert.ok(renamed.nextSource.includes('\\begin{pgfonlayer}{overlay}'));
  assert.equal((renamed.nextSource.match(/\\begin\{pgfonlayer\}/g) ?? []).length, 1);

  // Invalid layer name / missing statement fail closed.
  assert.equal(planDeclarePgfLayer(source, 'bad{name}').ok, false);
  assert.equal(planMoveStatementToLayer(source, 'stmt-9999', 'main').ok, false);
});

// ---------------------------------------------------------------------------
// 6. Affine 2D & 3D math
// ---------------------------------------------------------------------------

test('affine matrix primitives, invertAffine, SVG formatting, and invertWorldDeltaToLocalCm', () => {
  assert.deepEqual(DEFAULT_BASIS_3D, {
    ex: [1, 0],
    ey: [0, 1],
    ez: [-0.385, -0.385],
  });

  const t = multiplyAffine(IDENTITY_AFFINE, [1, 0, 0, 1, 3, -2]);
  const r = [0, 1, -1, 0, 0, 0] as const; // rotate 90 deg CCW
  const tr = multiplyAffine(t, r);

  const p = applyAffinePoint(tr, 2, 0);
  assertNear(p.x, 3);
  assertNear(p.y, 0);

  assertNear(affineDeterminant(tr), 1);
  const inv = invertAffine(tr);
  assert.ok(inv !== null);
  const roundTrip = applyAffinePoint(inv, p.x, p.y);
  assertNear(roundTrip.x, 2);
  assertNear(roundTrip.y, 0);

  assert.equal(invertAffine([1, 0, 2, 0, 5, 6]), null);
  assert.equal(invertAffine([1e-10, 0, 0, 1, 0, 0]), null);
  assert.equal(affineToSvgTransform(tr), 'matrix(0 1 -1 0 3 -2)');

  // Drag delta ignores translation and inverts linear part.
  const scaledShifted = multiplyAffine([1, 0, 0, 1, 100, -50], [2, 0, 0, 4, 0, 0]);
  const localDelta = invertWorldDeltaToLocalCm(scaledShifted, 6, -8);
  assert.ok(localDelta !== null);
  assertNear(localDelta.dx, 3);
  assertNear(localDelta.dy, -2);
  assert.equal(invertWorldDeltaToLocalCm([0, 0, 0, 1, 0, 0], 1, 1), null);
});

// ---------------------------------------------------------------------------
// 7. parseScopeCtmDelta
// ---------------------------------------------------------------------------

test('parseScopeCtmDelta handles all 2D transforms, reset cm, transform shape/canvas, and 3D planes', () => {
  const s = parseScopeCtmDelta('[shift={(1cm, 20mm)}, xshift=5mm, yshift=-1cm, scale=2]');
  const p = applyAffinePoint(s.ctm, 1, 1);
  assertNear(p.x, 3.5);
  assertNear(p.y, 3);

  const rotAround = parseScopeCtmDelta('[rotate around={90:(1,0)}]');
  const anchor = applyAffinePoint(rotAround.ctm, 1, 0);
  const rotated = applyAffinePoint(rotAround.ctm, 2, 0);
  assertNear(anchor.x, 1);
  assertNear(anchor.y, 0);
  assertNear(rotated.x, 1);
  assertNear(rotated.y, 1);

  const xyScaleSlant = parseScopeCtmDelta('[xscale=2, yscale=3, xslant=0.5, yslant=-0.25]');
  assert.equal(xyScaleSlant.transformShape, false);
  const sp = applyAffinePoint(xyScaleSlant.ctm, 1, 2);
  // xslant/yslant composed right-to-left on local point: yslant(-0.25)(1,2)=(1,1.75) -> xslant(0.5)=(1.875,1.75) -> scale=(3.75,5.25)
  assertNear(sp.x, 3.75);
  assertNear(sp.y, 5.25);

  const cmRes = parseScopeCtmDelta('[cm={0,-1,1,0,(2cm,3cm)}]');
  assert.deepEqual(cmRes.ctm, [0, -1, 1, 0, 2, 3]);

  const reset = parseScopeCtmDelta('[scale=5, reset cm, shift={(4,5)}, transform shape, transform canvas={scale=2}]');
  assert.equal(reset.resetApplied, true);
  assert.equal(reset.transformShape, true);
  assert.equal(reset.hasTransformCanvasWarning, true);
  assert.deepEqual(reset.ctm, [1, 0, 0, 1, 4, 5]);
  assert.deepEqual(reset.transformCanvas, [2, 0, 0, 2, 0, 0]);

  const planeXY = parseScopeCtmDelta('[canvas is xy plane at z=2]');
  assert.equal(planeXY.canvasPlane, 'xy');
  assert.equal(planeXY.canvasPlaneOffset, 2);
  const xyPt = applyAffinePoint(planeXY.ctm, 1, 0);
  assertNear(xyPt.x, 1 + 2 * -0.385);
  assertNear(xyPt.y, 2 * -0.385);

  const planeXZ = parseScopeCtmDelta('[canvas is xz plane at y=3]');
  assert.equal(planeXZ.canvasPlane, 'xz');
  const xzPt = applyAffinePoint(planeXZ.ctm, 0, 1);
  assertNear(xzPt.x, -0.385);
  assertNear(xzPt.y, 3 + -0.385);

  const planeYZ = parseScopeCtmDelta('[canvas is yz plane at x=4]');
  assert.equal(planeYZ.canvasPlane, 'yz');
  const yzPt = applyAffinePoint(planeYZ.ctm, 1, 0);
  assertNear(yzPt.x, 4);
  assertNear(yzPt.y, 1);
});

// ---------------------------------------------------------------------------
// 8. computeScopeCtmStack
// ---------------------------------------------------------------------------

test('computeScopeCtmStack composes nested scopes, isolates siblings, handles reset cm, and propagates transform shape', () => {
  const source = [
    '\\begin{tikzpicture}[shift={(1,0)}]',
    '  \\begin{scope}[scale=2, transform shape]',
    '    \\draw (0,0) -- (1,0);',
    '    \\begin{scope}[reset cm, shift={(5,5)}, transform shape=false]',
    '      \\node (R) at (0,0) {reset};',
    '    \\end{scope}',
    '    \\draw (0,1) -- (1,1);',
    '  \\end{scope}',
    '  \\draw (0,0) -- (1,0);',
    '\\end{tikzpicture}',
  ].join('\n');

  const doc = parseTikzCst(source);
  const stack = computeScopeCtmStack(source);
  const scope = doc.pictures[0].statements[0];
  const innerDraw1 = scope.children[0];
  const resetScope = scope.children[1];
  const resetNode = resetScope.children[0];
  const innerDraw2 = scope.children[2];
  const siblingDraw = doc.pictures[0].statements[1];

  // Outer scope: shift(1,0) * scale(2) -> local (1,0) maps to (3,0)
  assert.equal(stack[innerDraw1.id].transformShape, true);
  assertNear(applyAffinePoint(stack[innerDraw1.id].ctm, 1, 0).x, 3);
  assertNear(applyAffinePoint(stack[innerDraw1.id].ctm, 1, 0).y, 0);

  // Inner reset scope: resets CTM to identity then shift(5,5), disables transform shape.
  assert.equal(stack[resetNode.id].transformShape, false);
  assert.equal(stack[resetNode.id].resetApplied, true);
  assertNear(applyAffinePoint(stack[resetNode.id].ctm, 0, 0).x, 5);
  assertNear(applyAffinePoint(stack[resetNode.id].ctm, 0, 0).y, 5);

  // After inner reset scope exits, outer scope state is completely preserved.
  assert.equal(stack[innerDraw2.id].transformShape, true);
  assertNear(applyAffinePoint(stack[innerDraw2.id].ctm, 1, 0).x, 3);

  // Sibling outside outer scope only inherits tikzpicture shift(1,0).
  assert.equal(stack[siblingDraw.id].transformShape, false);
  assertNear(applyAffinePoint(stack[siblingDraw.id].ctm, 1, 0).x, 2);
});

test('scalar x/y vectors stay separate from the CTM and respect scoped shifts, overrides and resets', () => {
  const source = String.raw`\begin{tikzpicture}[x=.016cm,y=-.016cm]
    \draw (440,389) -- (504,529);
    \begin{scope}[y=3mm,shift={(2,4)}]
      \draw[shift={(1,2)},x=.2cm] (1,1) -- (2,1);
      \begin{scope}[shift={(1cm,2)}]
        \draw (0,0) -- (1,1);
        \begin{scope}[reset cm,x=1cm]
          \draw (0,0) -- (1,1);
        \end{scope}
      \end{scope}
      \draw (0,0) -- (1,1);
    \end{scope}
    \begin{scope}[/tikz/x={(2cm,1cm)}]
      \draw (0,0) -- (1,1);
      \draw[/tikz/x=.5cm] (0,0) -- (1,1);
    \end{scope}
    \draw (0,0) -- (1,1);
  \end{tikzpicture}`;
  const picture = parseTikzCst(source).pictures[0];
  const stack = computeScopeCtmStack(source);
  const [outside, shiftedScope, vectorScope, sibling] = picture.statements;
  const [path, invalidShiftScope, shiftedSibling] = shiftedScope.children;
  const [unresolved, resetScope] = invalidShiftScope.children;
  const [reset] = resetScope.children;
  const [vector, scalarOverride] = vectorScope.children;

  const expectedScalar = 29_846 * (2.54 / 72.27 / 65_536);
  assert.deepEqual(stack[outside.id].scalarBasis2d, { x: expectedScalar, y: -expectedScalar });
  assert.deepEqual(stack[outside.id].ctm, [1, 0, 0, 1, 0, 0]);
  assertNear(stack[path.id].scalarBasis2d?.x ?? NaN, .2, .00001);
  assertNear(stack[path.id].scalarBasis2d?.y ?? NaN, .3, .00001);
  // The shift key is before the local x override, so it uses the inherited x vector.
  assertNear(stack[path.id].ctm[4], 3 * expectedScalar);
  assertNear(stack[path.id].ctm[5], 1.8, .00001);
  assert.equal(stack[unresolved.id].hasUnresolvedScalarBasisShift, true);
  assert.equal(stack[reset.id].hasUnresolvedScalarBasisShift, undefined);
  assertNear(stack[reset.id].scalarBasis2d?.x ?? NaN, 1);
  assertNear(stack[reset.id].scalarBasis2d?.y ?? NaN, .3, .00001);
  assert.deepEqual(stack[reset.id].ctm, [1, 0, 0, 1, 0, 0]);
  assert.equal(stack[shiftedSibling.id].scalarBasis2d?.x, expectedScalar);
  assertNear(stack[shiftedSibling.id].scalarBasis2d?.y ?? NaN, .3, .00001);
  assert.deepEqual(stack[vector.id].scalarBasis2d, { x: null, y: -expectedScalar });
  assertNear(stack[scalarOverride.id].scalarBasis2d?.x ?? NaN, .5);
  assert.equal(stack[scalarOverride.id].scalarBasis2d?.y, -expectedScalar);
  assert.deepEqual(stack[sibling.id].scalarBasis2d, { x: expectedScalar, y: -expectedScalar });
  assert.equal(stack[sibling.id].compoundClipRule, false);
  assert.deepEqual(stack[sibling.id].ctm, [1, 0, 0, 1, 0, 0]);

  const vectorPlane = parseScopeCtmDelta('[x={(2,0)},y={(0,3)},canvas is xy plane at z=0,shift={(1,2)}]');
  assert.deepEqual(vectorPlane.scalarBasis2d, { x: null, y: null });
  assert.deepEqual(vectorPlane.ctm, [2, 0, 0, 3, 2, 6]);
});

// ---------------------------------------------------------------------------
// 9. findTransformCanvasWarnings
// ---------------------------------------------------------------------------

test('findTransformCanvasWarnings detects active usages and ignores comments and verbatim', () => {
  const source = [
    '\\tikzset{bad/.style={transform canvas={scale=2}}}',
    '% \\begin{scope}[transform canvas={shift={(1,1)}}]',
    '\\begin{tikzpicture}[transform canvas={rotate=10}]',
    '  \\begin{scope}[transform canvas={xscale=0.5}]',
    '    \\draw (0,0) -- (1,1); % transform canvas={scale=9}',
    '    \\verb|transform canvas={scale=8}|',
    '  \\end{scope}',
    '\\end{tikzpicture}',
  ].join('\n');

  const warnings = findTransformCanvasWarnings(source);
  assert.equal(warnings.length, 3);
  assert.deepEqual(
    warnings.map((w) => w.lineNumber),
    [1, 3, 4]
  );
  assert.equal(warnings[0].snippet, 'transform canvas={scale=2}');
  assert.equal(warnings[1].snippet, 'transform canvas={rotate=10}');
  assert.equal(warnings[2].snippet, 'transform canvas={xscale=0.5}');
  for (const w of warnings) {
    assert.equal(source.slice(w.startOffset, w.endOffset), w.snippet);
  }
});
