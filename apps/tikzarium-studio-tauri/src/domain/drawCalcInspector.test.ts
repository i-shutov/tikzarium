import assert from 'node:assert/strict';
import test from 'node:test';
import { getEditableDrawCalcInterpolations, readDrawLineCoordinates } from './tikz-cst/drawLineEdits';
import { getEditableRelativeLineEnds } from '../components/inspector/InspectorRelativeLineEnd';
import { parseTikzCst, planPatchPathSegmentCoord } from './tikz-cst';
import { computeSourceDigest } from './sourceDigest';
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
