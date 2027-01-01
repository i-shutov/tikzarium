import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { commitSourceChange, createSourceTransactionState, getActiveSourceEntry, undoSourceTransaction } from './sourceTransactionStore';
import { patchDataPlotLineWidthInSource, scanEditableDataPlotStyles } from './tikz-cst/dataPlotStyleEdits';

const corpus = new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('QA_MANIFEST.json', corpus), 'utf8')) as {
  figures: { id: string; source_path: string; source_sha256: string; dependencies: string[] }[];
  assets_sha256: Record<string, string>;
};
const cases = [
  { id: 'AK-F14_3', line: 24, count: 3, file: 'F14_3_middle.dat', value: '1.35pt', replacement: '2.1pt', span: [1148, 1148], local: false },
  { id: 'AK-F15_1', line: 28, count: 4, file: 'F15_1_U3.dat', value: '1.35pt', replacement: '2.1pt', span: [1395, 1395], local: false },
  { id: 'AK-F21_2', line: 41, count: 6, file: 'F21_2_ref_abs.dat', value: '.78pt', replacement: '1.40pt', span: [2085, 2090], local: true },
];

function sha256File(path: string) {
  return createHash('sha256').update(readFileSync(new URL(path, corpus))).digest('hex');
}

for (const fixture of cases) {
  test(`${fixture.id} edits one local stroke width, preserves all plot inputs, and restores exactly in one Undo`, () => {
    const identity = manifest.figures.find(({ id }) => id === fixture.id);
    assert.ok(identity);
    const source = readFileSync(new URL(identity.source_path, corpus), 'utf8');
    const digest = computeSourceDigest(source);
    assert.equal(digest, identity.source_sha256);
    const plots = scanEditableDataPlotStyles(source);
    assert.equal(plots.length, fixture.count);
    const plotNames = plots.map(({ resourcePath }) => resourcePath.replace('\\datadir/', '')).sort();
    assert.deepEqual(plotNames, identity.dependencies.map((path) => path.split('/').at(-1))
      .filter((name) => name !== 'F20_1_heat.dat').sort());
    const assets = [...plotNames, 'F20_1_heat.dat'].map((name) => `fixtures/AK/data/${name}`);
    for (const asset of assets) assert.equal(sha256File(asset), manifest.assets_sha256[asset]);

    const plot = plots.find(({ lineNumber }) => lineNumber === fixture.line);
    assert.ok(plot);
    assert.equal(plot.resourcePath, `\\datadir/${fixture.file}`);
    assert.equal(source.slice(plot.resourceStart, plot.resourceEnd), plot.resourcePath);
    assert.equal(plot.lineWidth.value, fixture.value);
    assert.equal(plot.lineWidth.inherited, !fixture.local);
    assert.deepEqual([plot.lineWidth.start, plot.lineWidth.end], fixture.span);
    const edit = { expectedPath: plot.resourcePath, expectedWidth: fixture.value, replacement: fixture.replacement };
    const patch = patchDataPlotLineWidthInSource(source, plot.statementId, edit, digest);
    assert.ok(patch.ok, patch.errorRu);
    assert.ok(patch.inversePatch);
    const lines = source.split('\n');
    const currentLine = lines[fixture.line - 1];
    lines[fixture.line - 1] = fixture.local
      ? currentLine.replace('line width=.78pt', 'line width=1.40pt')
      : currentLine.replace('[sol]', '[sol,line width=2.1pt]');
    assert.equal(patch.nextSource, lines.join('\n'));
    assert.deepEqual(scanEditableDataPlotStyles(patch.nextSource).map(({ resourcePath, statementId }) => [resourcePath, statementId]),
      plots.map(({ resourcePath, statementId }) => [resourcePath, statementId]));
    for (const asset of assets) assert.equal(sha256File(asset), manifest.assets_sha256[asset]);
    assert.equal(applyCheckedSourcePatch(patch.nextSource, patch.inversePatch, patch.afterDigest).nextSource, source);
    const committed = commitSourceChange(createSourceTransactionState(source), patch.nextSource, patch.descriptionRu, { expectedDigest: digest });
    assert.ok(committed.changed);
    assert.equal(committed.state.entries.length, 2);
    assert.equal(getActiveSourceEntry(undoSourceTransaction(committed.state)).source, source);
  });
}

const wrap = (commands: string, preamble = '') => `${preamble}\n\\begin{tikzpicture}\n${commands}\n\\end{tikzpicture}`;

test('same-line plots, CRLF and non-ASCII resource names retain exact ownership', () => {
  const source = wrap('% 😀 чертёж\n\\draw[line width=.8pt] plot file {данные/a.dat}; \\draw plot file {a.dat};')
    .replaceAll('\n', '\r\n');
  const [first, second] = scanEditableDataPlotStyles(source);
  assert.notEqual(first.statementId, second.statementId);
  assert.equal(first.lineNumber, second.lineNumber);
  assert.equal(first.resourcePath, 'данные/a.dat');
  assert.deepEqual(scanEditableDataPlotStyles(source, second.statementId), [second]);
  assert.deepEqual(scanEditableDataPlotStyles(source, 'stmt-missing'), []);
  const digest = computeSourceDigest(source);
  const edit = { expectedPath: second.resourcePath, expectedWidth: null, replacement: '2pt' };
  const result = patchDataPlotLineWidthInSource(source, second.statementId, edit, digest);
  assert.ok(result.ok);
  assert.equal(result.nextSource, source.replace('\\draw plot file {a.dat}', '\\draw[line width=2pt] plot file {a.dat}'));
  assert.equal(scanEditableDataPlotStyles(result.nextSource)[0].lineWidth.value, '.8pt');
  const changedSource = source.replace('чертёж', 'рисунок');
  const stale = patchDataPlotLineWidthInSource(changedSource, second.statementId, edit, digest);
  assert.equal(stale.ok, false);
  assert.equal(stale.nextSource, changedSource);
  assert.equal(patchDataPlotLineWidthInSource(source, first.statementId, edit, digest).ok, false);
});

test('only a single active plot file with a safe static stroke and confined path is writable', () => {
  for (const command of [
    '\\draw plot coordinates {(0,0)(1,1)};',
    '\\draw plot file {first.dat} plot file {second.dat};',
    '\\draw plot file {a.dat} -- (1,1);',
    '\\draw plot[mark=+] file {literal.dat};',
    '\\draw plot file {../foreign.dat};',
    '\\draw plot file {/absolute.dat};',
    '\\draw plot file {\\datadir/../foreign.dat};',
    '\\draw plot file {\\other/literal.dat};',
    '\\draw[code/.code={1}] plot file {a.dat};',
    '\\draw[line width=.8pt,/tikz/line width=.9pt] plot file {a.dat};',
    '\\draw[line width=\\computed] plot file {a.dat};',
    '\\draw[line width=.8pt,thick] plot file {a.dat};',
  ]) assert.deepEqual(scanEditableDataPlotStyles(wrap(command)), [], command);

  const a = '\\draw plot file {a.dat};';
  for (const source of [
    `\\iffalse\n${wrap(a)}\n\\fi`,
    wrap(`\\iffalse\n${a}\n\\fi`),
    wrap(a, '\\let\\draw\\fake'),
    wrap(a, '\\def\\path{foo}'),
    wrap(a, '\\tikzset{line width/.code=1}'),
    wrap('\\draw[private] plot file {a.dat};', '\\tikzset{private/.code=1}'),
  ]) assert.deepEqual(scanEditableDataPlotStyles(source), [], source);
});

test('a same-line trailing comment and invalid replacement stay verbatim', () => {
  const source = wrap('\\draw[ % comment\n] plot file {a.dat}; % keep');
  const [plot] = scanEditableDataPlotStyles(source);
  const edit = { expectedPath: plot.resourcePath, expectedWidth: null };
  const digest = computeSourceDigest(source);
  const patch = patchDataPlotLineWidthInSource(source, plot.statementId, { ...edit, replacement: '1.5pt' }, digest);
  assert.ok(patch.ok);
  assert.equal(patch.nextSource, source.replace('[ % comment', '[line width=1.5pt % comment'));
  for (const replacement of ['0pt', '-2pt', '2', '1pt,draw=red', '1pt%mutate', '1pt\\input{file}']) {
    const refused = patchDataPlotLineWidthInSource(source, plot.statementId, { ...edit, replacement }, digest);
    assert.equal(refused.ok, false);
    assert.equal(refused.nextSource, source);
  }
});

test('custom conditional owners stay opaque and a grouped preamble style is not inherited outside its group', () => {
  const command = '\\draw plot file {a.dat};';
  const customConditional = wrap(`\\ifHidden\n${command}\n\\fi`, '\\newif\\ifHidden');
  assert.deepEqual(scanEditableDataPlotStyles(customConditional), []);
  assert.equal(scanEditableDataPlotStyles(wrap(command, '% \\newif\\ifHidden')).length, 1);

  const grouped = '\\begingroup\n\\tikzset{hidden/.style={line width=.9pt}}\n\\endgroup';
  assert.deepEqual(scanEditableDataPlotStyles(wrap('\\draw[hidden] plot file {a.dat};', grouped)), []);
  const braced = '{\\tikzset{hidden/.style={line width=.9pt}}}';
  assert.deepEqual(scanEditableDataPlotStyles(wrap('\\draw[hidden] plot file {a.dat};', braced)), []);
  const global = '\\tikzset{visible/.style={line width=.8pt}}';
  const [outsideGroup] = scanEditableDataPlotStyles(wrap('\\draw[visible] plot file {a.dat};', `${braced}\n${global}`));
  assert.equal(outsideGroup.lineWidth.value, '.8pt');
});

test('a long masked comment adjacent to a preamble token leaves the selected plot editable', () => {
  const preamble = `\\newcommand{\\Commented}{Body % ${'x'.repeat(65_536)}\n}\\tikzset{curve/.style={line width=.8pt}}`;
  const source = wrap('\\draw[curve] plot file {a.dat};', preamble);
  const [plot] = scanEditableDataPlotStyles(source);
  assert.equal(plot.lineWidth.value, '.8pt');
  const patch = patchDataPlotLineWidthInSource(source, plot.statementId, {
    expectedPath: 'a.dat', expectedWidth: '.8pt', replacement: '2pt',
  }, computeSourceDigest(source));
  assert.ok(patch.ok);
  assert.equal(patch.nextSource, source.replace('[curve]', '[curve,line width=2pt]'));
});

test('all supported units fit inside TeX maxdimen before a stroke width is accepted', () => {
  const source = wrap('\\draw[line width=.8pt] plot file {a.dat};');
  const [{ statementId }] = scanEditableDataPlotStyles(source);
  const digest = computeSourceDigest(source);
  const edit = { expectedPath: 'a.dat', expectedWidth: '.8pt' };
  for (const replacement of ['16383.9999pt', '16322.7895bp', '5758.317mm', '575.8317cm', '226.7053in']) {
    const result = patchDataPlotLineWidthInSource(source, statementId, { ...edit, replacement }, digest);
    assert.ok(result.ok, replacement);
    assert.equal(result.nextSource, source.replace('.8pt', replacement));
  }
  for (const replacement of ['16383.99999pt', '16322.79bp', '5758.318mm', '575.832cm', '226.706in', '999999999cm']) {
    const result = patchDataPlotLineWidthInSource(source, statementId, { ...edit, replacement }, digest);
    assert.equal(result.ok, false, replacement);
    assert.equal(result.nextSource, source);
    assert.deepEqual(scanEditableDataPlotStyles(source.replace('.8pt', replacement)), []);
  }
});

test('indirect command changes and catcode changes block only subsequent plot candidates', () => {
  const command = '\\draw plot file {a.dat};';
  for (const opaque of [
    '\\expandafter\\def\\csname draw\\endcsname#1;{}',
    '\\expandafter\\let\\csname path\\endcsname\\relax',
    '\\catcode`\\@=11',
  ]) {
    assert.deepEqual(scanEditableDataPlotStyles(wrap(`${opaque}\n${command}`)), [], opaque);
    const after = scanEditableDataPlotStyles(wrap(`${command}\n${opaque}\n\\draw plot file {b.dat};`));
    assert.deepEqual(after.map(({ resourcePath }) => resourcePath), ['a.dat']);
  }
  assert.equal(scanEditableDataPlotStyles(wrap(command, '% \\csname draw\\endcsname and \\catcode')).length, 1);
});
