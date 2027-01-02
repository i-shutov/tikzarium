import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { canMoveDrawLineOrigin, getEditableDrawCalcInterpolations, readDrawLineCoordinates } from './tikz-cst/drawLineEdits';
import { planPatchNodeCalcFactor, scanEditableNodeCalcInterpolations } from './tikz-cst/nodeCalcEdits';
import { getEditableRelativeLineEnds } from '../components/inspector/InspectorRelativeLineEnd';
import { parseTikzCst, planPatchPathSegmentCoord } from './tikz-cst';
import { computeSourceDigest } from './sourceDigest';
import { parseActivePackageCst } from './packageCanvasSemantics';
import { readRelativeLineFrame } from './tikz-cst/relativeLineMove';
import { IDENTITY_AFFINE } from './tikz-cst/ctmTransform';
import { commitSourceChange, createSourceTransactionState, getActiveSourceEntry, undoSourceTransaction } from './sourceTransactionStore';

function document(path: string) {
  return ['\\begin{tikzpicture}', path, '\\end{tikzpicture}', '% Автор 🌿', ''].join('\r\n');
}

function statement(source: string) {
  const found = parseTikzCst(source).pictures[0].statements.find((item) => item.head === '\\draw');
  assert.ok(found);
  return found;
}

test('relative Inspector selects a specific literal end without changing another mode or inline node', () => {
  const source = document('\\draw[blue] (0,0) -- + (1,0) -- ++ (0,1) node[above]{Точка} -- +(\\R,0);');
  const draw = statement(source);
  const coordinates = readDrawLineCoordinates(source, draw);
  assert.ok(coordinates);
  const targets = getEditableRelativeLineEnds(coordinates);
  assert.deepEqual(targets.map(({ segmentIndex, mode }) => [segmentIndex, mode]), [[1, '+'], [2, '++']]);
  const patch = planPatchPathSegmentCoord(source, draw.id, targets[1].segmentIndex, '++ (0,1.5)', computeSourceDigest(source));
  assert.ok(patch.ok, patch.errorRu);
  assert.equal(patch.nextSource, source.replace('++ (0,1)', '++ (0,1.5)'));
});

test('moving the origin of SV-012 preserves all 13 relative legs, rounded corners and z0', () => {
  const source = readFileSync(new URL(
    '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-012/figure.tex', import.meta.url,
  ), 'utf8').replace(/\r?\n/g, '\r\n');
  const draw = parseTikzCst(source).pictures[0].statements.find(({ span }) =>
    source.slice(span.start, span.end).startsWith('\\draw [rounded corners=8pt]'));
  assert.ok(draw);
  const coordinates = readDrawLineCoordinates(source, draw);
  assert.ok(coordinates);
  assert.equal(coordinates.length, 14);
  const frame = readRelativeLineFrame(source, draw.span.start, parseActivePackageCst(source,
    ({ span }) => span.start === draw.span.start), true);
  assert.ok(frame);
  assert.ok(canMoveDrawLineOrigin(coordinates, frame.ctm, '(6.5,0.5)'));
  assert.equal(canMoveDrawLineOrigin(coordinates, frame.ctm, '(580,0)'), false);
  assert.equal(canMoveDrawLineOrigin(coordinates, [3, 0, 0, 3, 0, 0], '(300,0)'), false);
  assert.equal(canMoveDrawLineOrigin(['(0,0)', '+(1,0)', '(2,0)'], IDENTITY_AFFINE), false);
  assert.equal(canMoveDrawLineOrigin(['(0,0)', '++(1,0)', '+(\\authorLength,0)'], IDENTITY_AFFINE), false);
  assert.ok(canMoveDrawLineOrigin(['(0,0)', '+(560,0)', '+(560,0)'], IDENTITY_AFFINE));
  assert.equal(canMoveDrawLineOrigin(['(0,0)', '++(560,0)', '+(560,0)'], IDENTITY_AFFINE), false);
  const patch = planPatchPathSegmentCoord(source, draw.id, 0, '(6.5,0.5)', computeSourceDigest(source));
  assert.ok(patch.ok, patch.errorRu);
  const start = source.indexOf('(6,0)', draw.span.start);
  assert.equal(patch.nextSource, source.slice(0, start) + '(6.5,0.5)' + source.slice(start + '(6,0)'.length));
  const transaction = commitSourceChange(createSourceTransactionState(source), patch.nextSource, 'Перенос цепочки');
  assert.equal(getActiveSourceEntry(undoSourceTransaction(transaction.state)).source, source);
});

test('calc Inspector targets the selected factor and Undo restores all original bytes', () => {
  const source = document('\\draw[blue] ($(0,0)!.25!(4,0)$) -- (1,1) -- ($(A) ! 0.5 ! (B)$) node[above]{Точка};');
  const draw = statement(source);
  const coordinates = readDrawLineCoordinates(source, draw);
  assert.ok(coordinates);
  const targets = getEditableDrawCalcInterpolations(coordinates);
  assert.deepEqual(targets.map(({ segmentIndex, factor }) => [segmentIndex, factor]), [[0, '.25'], [2, '0.5']]);
  const { segmentIndex, prefix, suffix } = targets[1];
  const digest = computeSourceDigest(source);
  const patch = planPatchPathSegmentCoord(source, draw.id, segmentIndex, prefix + '0.75' + suffix, digest);
  assert.equal(patch.ok, true, patch.errorRu);
  assert.equal(patch.nextSource, source.replace(' ! 0.5 ! ', ' ! 0.75 ! '));
  assert.equal(patch.appliedCount, 1);
  assert.equal(planPatchPathSegmentCoord(source + '% другая ревизия', draw.id, segmentIndex, prefix + '0.75' + suffix, digest).ok, false);
  const undoable = commitSourceChange(createSourceTransactionState(source), patch.nextSource, 'calc');
  assert.ok(undoable.changed);
  assert.equal(getActiveSourceEntry(undoSourceTransaction(undoable.state)).source, source);
});

test('calc Inspector leaves formulas, comments and unparsed path operations in the source', () => {
  for (const raw of [
    '\\draw (0,0) -- ($(A)!1/2!(B)$);',
    '\\draw (0,0) -- ($(A)!\\authorFraction!(B)$);',
    '\\draw (0,0) -- (1,1) -- ($(tikzarium:n1:x)!0.25!(B)$);',
    '\\draw (0,0) -- ($(A)!\r\n0.5!(B)$);',
    '\\draw (0,0) -- ($(A)!0.5!(B)+(1,0)$);',
    '\\draw (0,0) -- ($(A)!0.5! % автор\r\n (B)$);',
    '\\draw (0,0) \\authorCoordinates -- ($(A)!0.5!(B)$);',
    '\\draw (0,0) to[bend left] ($(A)!0.5!(B)$);',
  ]) {
    const source = document(raw);
    const coordinates = readDrawLineCoordinates(source, statement(source)) ?? [];
    assert.deepEqual(getEditableDrawCalcInterpolations(coordinates), [], raw);
  }
});

test('calc Inspector edits only the chosen AK-F9_3 label factor and restores the original with one Undo', () => {
  const fixture = new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F9_3/figure.tex', import.meta.url);
  const source = readFileSync(fixture, 'utf8');
  const candidates = scanEditableNodeCalcInterpolations(source);
  assert.deepEqual(candidates.map(({ factor }) => factor), ['.5', '.5', '.5']);
  const { statementId } = candidates[1];
  const digest = computeSourceDigest(source);
  const patch = planPatchNodeCalcFactor(source, statementId, '.75', digest);
  assert.ok(patch.ok, patch.errorRu);
  assert.equal(patch.nextSource, source.replace('(D2b)!.5!(D2s)+(.16,0)', '(D2b)!.75!(D2s)+(.16,0)'));
  assert.equal(patch.appliedCount, 1);
  const edited = commitSourceChange(createSourceTransactionState(source), patch.nextSource, 'calc');
  assert.equal(getActiveSourceEntry(undoSourceTransaction(edited.state)).source, source);
  assert.equal(planPatchNodeCalcFactor(source + '% новая ревизия', statementId, '.75', digest).ok, false);
});

test('calc label refuses ambiguous positions, opaque offsets and non-literal factors', () => {
  for (const raw of [
    '\\node at ($(A)!1/2!(B)+(.16,0)$) {Квант};',
    '\\node at ($(A)!.5!(B)+(\\shift,0)$) {Квант};',
    '\\node at ($(A)!.5!(B)+(.16,0)$) at ($(A)!.5!(B)$) {Квант};',
    '\\node at ($(A)!.5!(B)+(.16,0)$) \\authorLabel {Квант};',
    '\\node at ($(A)!.5!(B)+(.16,0)+(1,0)$) {Квант};',
    '\\node[at={(0,0)}] at ($(A)!.5!(B)+(.16,0)$) {Квант};',
  ]) {
    const source = document(raw);
    const node = parseTikzCst(source).pictures[0].statements[0];
    assert.deepEqual(scanEditableNodeCalcInterpolations(source), [], raw);
    assert.equal(planPatchNodeCalcFactor(source, node.id, '.75', computeSourceDigest(source)).ok, false, raw);
  }
  const source = document('\\node at ($(A) ! .5 ! (B) - (.16,0) $) {Квант 🌿};');
  const node = parseTikzCst(source).pictures[0].statements[0];
  const digest = computeSourceDigest(source);
  const edited = planPatchNodeCalcFactor(source, node.id, '.75', digest);
  assert.ok(edited.ok, edited.errorRu);
  assert.equal(edited.nextSource, source.replace(' ! .5 ! ', ' ! .75 ! '));
  for (const input of ['.75\n', '1/2', '\\macro', '', '1.0001', '-.01', '1000000']) {
    assert.equal(planPatchNodeCalcFactor(source, node.id, input, digest).ok, false);
  }
  for (const inactive of [`\\iffalse\n${source}\n\\fi`, `\\end{document}\n${source}`, `\\def\\node#1;{}\n${source}`]) {
    assert.deepEqual(scanEditableNodeCalcInterpolations(inactive), []);
    const inactiveNode = parseTikzCst(inactive).pictures[0].statements.find(({ head }) => head === '\\node');
    assert.ok(inactiveNode);
    assert.equal(planPatchNodeCalcFactor(inactive, inactiveNode.id, '.75', computeSourceDigest(inactive)).ok, false);
  }
});
