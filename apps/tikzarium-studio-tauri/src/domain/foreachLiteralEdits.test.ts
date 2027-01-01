import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scanSimpleForeachLoops } from './packageCanvasSemantics';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { commitSourceChange, createSourceTransactionState, getActiveSourceEntry, undoSourceTransaction } from './sourceTransactionStore';
import { patchForeachLiteralInSource, scanEditableForeachLists, type ForeachLiteralEdit } from './tikz-cst/foreachLiteralEdits';

const corpusCases: { id: string; line: number; edit: ForeachLiteralEdit; old: string; next: string }[] = [
  { id: 'F9_1', line: 40, edit: { kind: 'replace', rowIndex: 0, columnIndex: 1, expectedValue: 'E_1', replacement: 'E_1^0' }, old: 'E_1', next: 'E_1^0' },
  { id: 'F9_2', line: 36, edit: { kind: 'replace', rowIndex: 0, columnIndex: 1, expectedValue: '1.85', replacement: '2.05' }, old: '1.85', next: '2.05' },
  { id: 'F9_3', line: 59, edit: { kind: 'replace', rowIndex: 1, columnIndex: 1, expectedValue: '2,-1', replacement: '(2,-1)' }, old: '2,-1', next: '(2,-1)' },
  { id: 'F9_4', line: 33, edit: { kind: 'replace', rowIndex: 1, columnIndex: 0, expectedValue: '2', replacement: '7' }, old: '2', next: '7' },
  { id: 'F10_4', line: 53, edit: { kind: 'remove', rowIndex: 12, expectedValue: 'kpp' }, old: 'kpp,', next: '' },
  { id: 'F10_5', line: 49, edit: { kind: 'remove', rowIndex: 8, expectedValue: 's8' }, old: 's8,', next: '' },
];

function readCase(id: string): string {
  return readFileSync(new URL(`../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/${id}/figure.tex`, import.meta.url), 'utf8');
}

for (const fixture of corpusCases) {
  test(`AK-${fixture.id} changes one foreach literal and restores the entire original in one Undo`, () => {
    const source = readCase(fixture.id);
    const digest = computeSourceDigest(source);
    assert.deepEqual(scanSimpleForeachLoops(source), []);
    const lists = scanEditableForeachLists(source);
    assert.deepEqual(lists.map(({ lineNumber }) => lineNumber), [fixture.line]);
    const { statementId, rows } = lists[0];
    const row = rows[fixture.edit.rowIndex];
    const target = fixture.edit.kind === 'replace' ? row.cells[fixture.edit.columnIndex] : row.removal;
    assert.ok(target);
    assert.equal(source.slice(target.start, target.end), fixture.old);

    const result = patchForeachLiteralInSource(source, statementId, fixture.edit, digest);
    assert.ok(result.ok, result.errorRu);
    assert.ok(result.inversePatch);
    assert.equal(result.beforeDigest, digest);
    const lines = source.split('\n');
    const targetLine = lines[fixture.line - 1];
    // Match the index in `2/\Etwo` and the complete named row in the two marker lists.
    lines[fixture.line - 1] = fixture.id === 'F9_4'
      ? targetLine.replace('2/\\Etwo', '7/\\Etwo')
      : targetLine.replace(fixture.old, fixture.next);
    assert.equal(result.nextSource, lines.join('\n'));
    assert.equal(result.inversePatch.startOffset, target.start);
    assert.equal(result.inversePatch.replacement, fixture.old);
    assert.equal(applyCheckedSourcePatch(result.nextSource, result.inversePatch, result.afterDigest).nextSource, source);

    const initial = createSourceTransactionState(source);
    const transaction = commitSourceChange(initial, result.nextSource, result.descriptionRu, { expectedDigest: digest });
    assert.ok(transaction.changed);
    assert.equal(transaction.state.entries.length, 2);
    assert.equal(getActiveSourceEntry(undoSourceTransaction(transaction.state)).source, source);
  });
}

test('only the selected outer loop changes, preserving CRLF, Unicode, comments and adjacent commands', () => {
  const source = [
    '% 😀 чертёж',
    '\\begin{tikzpicture}',
    '\\foreach \\x/\\y in {1/2, % сохраняем',
    '3/.7}{\\foreach \\z in {7,8}{\\draw (0,0)--(1,1);}} \\foreach \\v in {2,4}{\\draw (0,0)--(1,1);}',
    '\\end{tikzpicture}',
  ].join('\r\n');
  const loops = scanEditableForeachLists(source);
  assert.deepEqual(loops.map(({ variables }) => variables), [['\\x', '\\y'], ['\\v']]);
  const { statementId } = loops[0];
  const edit = { kind: 'replace', rowIndex: 1, columnIndex: 1, expectedValue: '.7', replacement: '1.2' } as const;
  const digest = computeSourceDigest(source);
  const current = patchForeachLiteralInSource(source, statementId, edit, digest);
  assert.ok(current.ok);
  assert.equal(current.nextSource, source.replace('3/.7', '3/1.2'));

  const modified = source.replace('чертёж', 'рисунок');
  const stale = patchForeachLiteralInSource(modified, statementId, edit, digest);
  assert.equal(stale.ok, false);
  assert.equal(stale.nextSource, modified);
  assert.equal(patchForeachLiteralInSource(source, statementId, { ...edit, expectedValue: '0.7' }, digest).ok, false);
});

test('macro fields and unsafe input stay untouched', () => {
  const source = readCase('F9_1');
  const [{ statementId }] = scanEditableForeachLists(source);
  const digest = computeSourceDigest(source);
  const edit = { kind: 'replace', rowIndex: 0, columnIndex: 1, expectedValue: 'E_1', replacement: '' } as const;
  for (const replacement of ['\\input{file}', 'E_1}\\catcode', 'E_1%comment', '^^5cinput', 'E_1_2']) {
    const result = patchForeachLiteralInSource(source, statementId, { ...edit, replacement }, digest);
    assert.equal(result.ok, false);
    assert.equal(result.nextSource, source);
  }
  assert.equal(patchForeachLiteralInSource(source, statementId, {
    ...edit, columnIndex: 0, expectedValue: '\\yOne', replacement: '2.2',
  }, digest).ok, false);
  assert.equal(patchForeachLiteralInSource(source, statementId, { ...edit, replacement: 'E_1^0' }, '').ok, false);
});

test('the adapter does not expose a range, an unclosed body, an oversized list or a refused loop', () => {
  const wrap = (source: string) => `\\begin{tikzpicture}\n${source}\n\\end{tikzpicture}`;
  for (const loop of [
    '\\foreach \\p in {1,...,4}{\\draw (0,0)--(1,1);}',
    '\\foreach \\p in {1,2}{\\draw (0,0)--(1,1);',
    `\\foreach \\p in {${Array.from({ length: 257 }, (_, index) => `p${index}`).join(',')}}{\\draw (0,0)--(1,1);}`,
    '\\foreach \\p in {1,2}{\\catcode`\\@=11}',
    '\\foreach \\p [count=\\i] in {1,2}{\\draw (0,0)--(1,1);}',
    '\\foreach \\x/\\y in {1/2,3}{\\draw (0,0)--(1,1);}',
  ]) assert.deepEqual(scanEditableForeachLists(wrap(loop)), [], loop);
  assert.deepEqual(scanEditableForeachLists(readCase('F15_9')), []);
});

test('deleting a named entry preserves comments and keeps at least one entry', () => {
  const source = '\\begin{tikzpicture}\n\\foreach \\p in {alpha, % sticky\nbeta}{\\fill (\\p) circle (1pt);}\n\\end{tikzpicture}';
  const [{ statementId, rows }] = scanEditableForeachLists(source);
  assert.ok(rows[0].removal);
  assert.equal(rows[1].removal, undefined);
  const digest = computeSourceDigest(source);
  const hidden = patchForeachLiteralInSource(source, statementId, { kind: 'remove', rowIndex: 1, expectedValue: 'beta' }, digest);
  assert.equal(hidden.ok, false);
  const removed = patchForeachLiteralInSource(source, statementId, { kind: 'remove', rowIndex: 0, expectedValue: 'alpha' }, digest);
  assert.ok(removed.ok);
  assert.equal(removed.nextSource, source.replace('alpha,', ''));
  assert.deepEqual(scanEditableForeachLists(removed.nextSource), []);
});

test('only active pictures before document termination or a foreach redefinition are editable', () => {
  const picture = '\\begin{tikzpicture}\n\\foreach \\p in {1,2}{\\draw (0,0)--(1,1);}\n\\end{tikzpicture}';
  for (const source of [
    `\\iffalse\n${picture}\n\\fi`,
    picture.replace('\\foreach', '\\iffalse\n\\foreach').replace('\\end{tikzpicture}', '\\fi\n\\end{tikzpicture}'),
    `\\endinput\n${picture}`,
    `\\end{document}\n${picture}`,
    `\\renewcommand{\\foreach}[1]{#1}\n${picture}`,
    `\\let\\foreach\\other\n${picture}`,
  ]) assert.deepEqual(scanEditableForeachLists(source), [], source);

  const beforeRedefinition = `${picture}\n\\def\\foreach{}\n${picture}`;
  assert.deepEqual(scanEditableForeachLists(beforeRedefinition).map(({ lineNumber }) => lineNumber), [2]);
  assert.equal(scanEditableForeachLists(`% \\endinput\n% \\def\\foreach{}\n${picture}`).length, 1);
});

test('a braced number stays numeric and a plain label cannot introduce a math script', () => {
  const source = '\\begin{tikzpicture}\n\\foreach \\x/\\text in {{ 1 }/{abc},2/{E_2}}{\\node at (\\x,0) {\\text};}\n\\end{tikzpicture}';
  const [{ statementId, rows }] = scanEditableForeachLists(source);
  const digest = computeSourceDigest(source);
  assert.equal(rows[0].cells[0].kind, 'number');
  const edit = { kind: 'replace', rowIndex: 0, columnIndex: 0, expectedValue: '1' } as const;
  const valid = patchForeachLiteralInSource(source, statementId, { ...edit, replacement: '1.2' }, digest);
  assert.ok(valid.ok);
  assert.equal(valid.nextSource, source.replace('{ 1 }', '{ 1.2 }'));
  assert.equal(patchForeachLiteralInSource(source, statementId, { ...edit, replacement: 'abc' }, digest).ok, false);
  assert.equal(patchForeachLiteralInSource(source, statementId, {
    ...edit, columnIndex: 1, expectedValue: 'abc', replacement: 'a_1',
  }, digest).ok, false);
});

test('unsupported commands, executable options and unknown expansions make the whole loop unavailable', () => {
  for (const body of [
    '\\input{other}',
    '\\MyPlot',
    '\\node {\\MyPlot};',
    '\\tikzset{foo/.code={1}}',
    '\\draw[foo/.code={1}] (0,0)--(1,1);',
    '\\draw[foo/ % comment\n.code={1}] (0,0)--(1,1);',
    '\\pgfmathsetmacro\\x{\\MyPlot}',
    '\\foreach \\y in {2,3}{\\input{other}}',
    '\\foreach \\y in {1,...,1000000000}{\\draw (0,0)--(1,1);}',
    '\\draw (0,0)--(1,1); % ^^5cinput{other}\n',
    '\\ifnum\\x=1 \\draw (0,0)--(1,1); \\else \\MyPlot \\fi',
  ]) {
    const source = `\\begin{tikzpicture}\n\\foreach \\x in {1,2}{${body}}\n\\end{tikzpicture}`;
    assert.deepEqual(scanEditableForeachLists(source), [], body);
  }
});

test('a geometry or math control redefinition makes the loop unavailable', () => {
  const picture = '\\begin{tikzpicture}\n\\foreach \\x in {1,2}{\\draw (0,0)--(1,1);}\n\\end{tikzpicture}';
  for (const name of ['draw', 'path', 'node', 'coordinate', 'fill', 'pgfmathsetmacro', 'mathit']) {
    assert.deepEqual(scanEditableForeachLists(`\\def\\${name}{fake}\n${picture}`), [], name);
  }
});

test('the AK-F9_2 comparison operands stay fixed while the outer placement remains editable', () => {
  const source = readCase('F9_2');
  const [{ statementId, rows }] = scanEditableForeachLists(source);
  assert.deepEqual(rows[0].cells.map(({ kind }) => kind), ['read-only', 'number', 'read-only']);
  const staleBranchTarget = patchForeachLiteralInSource(source, statementId, {
    kind: 'replace', rowIndex: 0, columnIndex: 0, expectedValue: '1', replacement: '2',
  }, computeSourceDigest(source));
  assert.equal(staleBranchTarget.ok, false);
});

test('math bindings inside a conditional do not escape it through the literal-list adapter', () => {
  for (const body of [
    '\\ifnum\\x=1 \\pgfmathsetmacro\\y{2}\\fi \\draw (0,0)--(\\y,1);',
    '\\ifnum\\x=1 \\foreach \\z in {2,3}{\\pgfmathsetmacro\\y{2}}\\fi',
  ]) {
    const source = `\\begin{tikzpicture}\n\\foreach \\x/\\y in {1/2,2/3}{${body}}\n\\end{tikzpicture}`;
    assert.deepEqual(scanEditableForeachLists(source), [], body);
  }
});
