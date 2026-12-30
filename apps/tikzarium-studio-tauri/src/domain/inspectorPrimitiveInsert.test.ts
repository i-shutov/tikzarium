import assert from 'node:assert/strict';
import test from 'node:test';
import { planInspectorPrimitiveInsert } from './inspectorPrimitiveInsert';
import { computeSourceDigest } from './sourceDigest';
import { generateOwnedLine } from './tikzEngine';
import { commitSourceChange, createSourceTransactionState, getActiveSourceEntry, undoSourceTransaction } from './sourceTransactionStore';
import { parseScenePrimitives, patchCleanPrimitiveInSource } from './tikz-cst';

const legacySource = generateOwnedLine(1, 'line', {
  start_x: '0cm', start_y: '0cm', end_x: '1cm', end_y: '0cm',
});
const rectangle = {
  start_x: '0cm',
  start_y: '0cm',
  end_x: '2cm',
  end_y: '1cm',
  hatch_pattern: 'north east lines',
  stroke_color: 'blue!75!black',
};

for (const eol of ['\n', '\r\n']) {
  test('Inspector hatching is native TikZ and one Undo restores source ' + JSON.stringify(eol), () => {
    const source = [
      '\\documentclass{standalone}',
      '\\usepackage{tikz}',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '% Кириллица и комментарий автора',
      legacySource,
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join(eol);
    const result = planInspectorPrimitiveInsert(source, 'rectangle', rectangle);
    assert.deepEqual(result.autoConnectedLibs, ['patterns']);
    assert.equal(result.nextSource.split(eol)[result.insertedLine - 1],
      '  \\draw[draw=blue!75!black,pattern=north east lines,pattern color=blue!75!black] (0cm,0cm) rectangle (2cm,1cm);');
    assert.match(result.nextSource, /\\usetikzlibrary\{patterns\}/);
    assert.equal(result.nextSource.match(/% tikzarium:n1:/g)?.length, 1);
    assert.ok(result.nextSource.includes(legacySource + eol));
    assert.deepEqual(result.nextSource.match(/\r?\n/g), Array(result.nextSource.split(eol).length - 1).fill(eol));

    const inserted = parseScenePrimitives(result.nextSource).find((item) => item.lineNumber === result.insertedLine);
    assert.ok(inserted && !inserted.isLegacyN1);
    const edited = patchCleanPrimitiveInSource(result.nextSource, inserted.statementId, { end_x: '3cm' });
    assert.ok(edited.ok, edited.errorRu);
    assert.match(edited.nextSource, /pattern=north east lines,pattern color=blue!75!black.*rectangle \(3cm,1cm\)/);
    const styled = patchCleanPrimitiveInSource(result.nextSource, inserted.statementId, { opacity: '0.5' });
    assert.ok(styled.ok, styled.errorRu);
    assert.match(styled.nextSource, /opacity=0\.5.*pattern=north east lines,pattern color=blue!75!black/);

    const state = createSourceTransactionState(source);
    const commit = commitSourceChange(state, result.nextSource, 'Вставка со штриховкой');
    assert.ok(commit.ok && commit.changed);
    assert.equal(commit.state.index, 1);
    const restored = getActiveSourceEntry(undoSourceTransaction(commit.state)).source;
    assert.equal(restored, source);
    assert.equal(computeSourceDigest(restored), computeSourceDigest(source));
  });
}

test('Inspector reuses patterns and inserts inside a picture closed on the same line', () => {
  const source = [
    '\\documentclass{standalone}',
    '\\usepackage{tikz}',
    '\\usetikzlibrary{patterns}',
    '\\begin{document}',
    '\\begin{tikzpicture}\\draw (4,0) -- (4,1);\\end{tikzpicture}',
    '\\end{document}',
  ].join('\n');
  const result = planInspectorPrimitiveInsert(source, 'rectangle', rectangle);
  assert.deepEqual(result.autoConnectedLibs, []);
  assert.equal(result.nextSource.match(/\\usetikzlibrary\{patterns\}/g)?.length, 1);
  assert.match(result.nextSource, /\\draw \(4,0\) -- \(4,1\);\n  \\draw\[draw=blue!75!black,pattern=/);
  assert.match(result.nextSource, /rectangle \(2cm,1cm\);\n\\end\{tikzpicture\}/);
  assert.doesNotMatch(result.nextSource, /tikzarium:n1:/);
});

test('Inspector inserts plain and decorated commands without legacy markers', () => {
  const source = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';
  const lines = {
    start_x: '0cm', start_y: '0cm', end_x: '2cm', end_y: '0cm',
  };
  const plain = planInspectorPrimitiveInsert(source, 'line', lines);
  assert.doesNotMatch(plain.nextSource, /tikzarium:n1:/);
  const decorated = planInspectorPrimitiveInsert(source, 'line', { ...lines, decoration_kind: 'brace' });
  assert.match(decorated.nextSource, /decorate,decoration=\{brace,amplitude=5pt\}/);
  assert.doesNotMatch(decorated.nextSource, /tikzarium:n1:/);
});
