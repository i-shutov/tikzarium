import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findMatchingCleanSelection } from './cleanLatexPreview';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { commitSourceChange, createSourceTransactionState, getActiveSourceEntry, undoSourceTransaction } from './sourceTransactionStore';
import { patchFormulaPlotDomainEndInSource, scanEditableFormulaPlotDomains } from './tikz-cst/formulaPlotDomainEdits';

const cases = [
  { figure: 'F3_2', line: 38, id: 'stmt-5', lower: '1', upper: '9.15', next: '8.55', samples: 360 },
  { figure: 'F5_1', line: 52, id: 'stmt-18', lower: '-5.35', upper: '5.35', next: '4.75', samples: 460 },
  { figure: 'F6_1', line: 41, id: 'stmt-6', lower: '-3.72', upper: '3.72', next: '3.10', samples: 410 },
  { figure: 'F6_2', line: 41, id: 'stmt-4', lower: '-4.75', upper: '4.75', next: '4.15', samples: 410 },
  { figure: 'F6_3', line: 38, id: 'stmt-5', lower: '-4.45', upper: '4.55', next: '3.95', samples: 480 },
  { corpus: 'SR', figure: 'SV-031', line: 46, id: 'stmt-3', lower: '0', upper: '2.5', next: '2.3', samples: 50 },
  { corpus: 'SR', figure: 'SV-034', line: 48, id: 'stmt-4', lower: '0', upper: '2', next: '1.65', samples: 150 },
];

for (const fixture of cases) {
  const corpus = fixture.corpus ?? 'AK';
  const title = corpus === 'SR' ? fixture.figure : `AK-${fixture.figure}`;
  test(`${title} changes exactly one domain endpoint and restores the entire figure in one Undo`, () => {
    const source = readFileSync(new URL(`../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/${corpus}/${fixture.figure}/figure.tex`, import.meta.url), 'utf8');
    const plots = scanEditableFormulaPlotDomains(source);
    if (fixture.figure === 'SV-034') assert.deepEqual(plots.map(({ statementId }) => statementId), ['stmt-4']);
    const target = plots.find(({ statementId }) => statementId === fixture.id);
    assert.ok(target);
    assert.equal(target.lineNumber, fixture.line);
    assert.equal(target.lower, fixture.lower);
    assert.equal(target.upper.value, fixture.upper);
    assert.equal(target.samples, fixture.samples);
    const selection = findMatchingCleanSelection(source, { statementId: fixture.id });
    assert.equal(selection.cstStatement?.id, fixture.id);
    assert.equal(selection.cleanPrimitive, null);

    const digest = computeSourceDigest(source);
    const patch = patchFormulaPlotDomainEndInSource(source, fixture.id, fixture.upper, fixture.next, digest);
    assert.ok(patch.ok, patch.errorRu);
    assert.ok(patch.inversePatch);
    const lines = source.split('\n');
    const oldRange = `domain=${fixture.lower}:${fixture.upper}`;
    assert.ok(lines[fixture.line - 1].includes(oldRange));
    lines[fixture.line - 1] = lines[fixture.line - 1].replace(oldRange, `domain=${fixture.lower}:${fixture.next}`);
    assert.equal(patch.nextSource, lines.join('\n'));
    assert.equal(patch.changedStartLine, fixture.line);
    assert.equal(patch.changedEndLine, fixture.line);
    assert.equal(applyCheckedSourcePatch(patch.nextSource, patch.inversePatch, patch.afterDigest).nextSource, source);
    const transaction = commitSourceChange(createSourceTransactionState(source), patch.nextSource, patch.descriptionRu, { expectedDigest: digest });
    assert.ok(transaction.changed);
    assert.equal(transaction.state.entries.length, 2);
    assert.equal(getActiveSourceEntry(undoSourceTransaction(transaction.state)).source, source);
  });
}

const formula = '(\\x,{1+exp(-\\x^2)})';
const draw = `\\draw[samples=40,domain=-2:3,smooth] plot ${formula};`;
const wrap = (command: string, prefix = '', options = '') =>
  `${prefix}\n\\begin{tikzpicture}${options}\n${command}\n\\end{tikzpicture}`;

test('only the selected duplicate-looking bound changes, preserving CRLF, comments and Unicode', () => {
  const source = ['% 🧪 Формульные кривые', '\\begin{tikzpicture}',
    `${draw} \\draw[samples=40,% оставить`, ` /tikz/domain=-2 : 3, smooth] plot ${formula};`, '\\end{tikzpicture}'].join('\r\n');
  const [first, second] = scanEditableFormulaPlotDomains(source);
  assert.ok(first && second);
  const digest = computeSourceDigest(source);
  assert.deepEqual(scanEditableFormulaPlotDomains(source, second.statementId), [second]);
  const patch = patchFormulaPlotDomainEndInSource(source, second.statementId, '3', ' 2.5 ', digest);
  assert.ok(patch.ok, patch.errorRu);
  assert.equal(patch.nextSource, source.replace('/tikz/domain=-2 : 3', '/tikz/domain=-2 : 2.5'));
  const stale = source.replace('Формульные', 'Новые');
  assert.equal(patchFormulaPlotDomainEndInSource(stale, second.statementId, '3', '2.5', digest).ok, false);
  assert.equal(patchFormulaPlotDomainEndInSource(source, second.statementId, '2', '2.5', digest).ok, false);
  assert.equal(patchFormulaPlotDomainEndInSource(source, second.statementId, '3', '2.5', '').ok, false);
});

test('formula adapter refuses conflicting domains, nonformula paths and unsupported sample keys', () => {
  for (const command of [
    draw.replace('samples=40,', 'samples=40,domain=0:1,'),
    draw.replace('domain=-2:3', 'domain=-2:\\endX'),
    draw.replace('samples=40', 'samples=40,samples at={0,1,2}'),
    draw.replace('samples=40', 'samples=40,samples=6'),
    draw.replace('samples=40', 'samples=010'),
    draw.replace('samples=40', 'samples=008'),
    draw.replace('domain=-2:3', 'domain=-2:010'),
    draw.replace('plot ', 'plot[domain=0:2] '),
    draw.replace('plot ', 'plot[] '),
    draw.replace(formula, 'file {samples.dat}'),
    draw.replace(formula, 'coordinates {(0,0) (1,1)}'),
    draw.replace(formula, 'table {samples.dat}'),
    draw.replace(formula, 'function {exp(x)}'),
    draw.replace(formula, '(\\x,\\dynamicCoordinate)'),
    draw.replace(';', ' -- (0,0);'),
    draw.replace(';', ' \\verb|[domain=0:2]|;'),
  ]) assert.deepEqual(scanEditableFormulaPlotDomains(wrap(command)), [], command);
});

test('only two contiguous literal draw option lists may supply a single domain and sample count', () => {
  const source = wrap(`\\draw[red,thick] % цвет сохранится\n  [domain=-2:3,samples=40] plot ${formula};`).replaceAll('\n', '\r\n');
  const [target] = scanEditableFormulaPlotDomains(source);
  assert.ok(target);
  const patch = patchFormulaPlotDomainEndInSource(source, target.statementId, '3', '2.5', computeSourceDigest(source));
  assert.equal(patch.nextSource, source.replace('domain=-2:3', 'domain=-2:2.5'));
  for (const head of [
    '[blue,domain=-2:3][/tikz/domain=-2:4,samples=40]',
    '[blue,samples=50][domain=-2:3,/tikz/samples=40]',
    '[blue][domain=-2:3,samples at={0,1,2},samples=40]',
    '[blue][domain=-2:3,samples=40][thick]',
    '[blue] \\chooseDomain [domain=-2:3,samples=40]',
  ]) assert.deepEqual(scanEditableFormulaPlotDomains(wrap(`\\draw${head} plot ${formula};`)), [], head);
});

test('inherited options, opaque owners and plot redefinitions cannot change the edit target', () => {
  for (const source of [
    wrap(draw, '', '[samples at={1,2,3}]'),
    wrap(`\\begin{scope}[samples at={1,2,3}] ${draw} \\end{scope}`),
    wrap(`\\iffalse ${draw} \\fi`),
    wrap(`\\foreach \\t in {1,2}{${draw}}`),
    wrap(draw, '\\tikzset{every plot/.style={samples at={1,2,3}}}'),
    wrap(draw, '\\tikzset{samples at={1,2,3}}'),
    wrap(draw.replace('[', '[curve,'), '\\tikzset{curve/.style={samples at={1,2,3}}}'),
    wrap(draw.replace('[', '[blue,'), '\\tikzset{blue/.style={samples at={1,2,3}}}'),
    wrap(draw, '\\tikzset{add reference/.style={insert path={coordinate [samples=2] (#1 center)}}}'),
    wrap(draw, '\\pgfplotsset{compat=1.17,/tikz/domain/.style={samples at={1,2,3}}}'),
    wrap(draw, '\\pgfmathdeclarefunction{exp}{1}{\\pgfmathparse{0}}'),
    wrap(draw, '\\pgfmathdeclarefunction{gauss}{3}{\\pgfmathparse{0}}'),
    wrap(`\\pgfsetlayers{bg,main,ft} ${draw}`),
    wrap(draw, '\\let\\draw\\path'),
    wrap(`\\draw[blue][domain=-2:3,samples=40] plot ${formula};`, '\\chardef\\draw=65'),
    wrap(draw, '\\RenewExpandableDocumentCommand{\\draw}{}{\\path}'),
    `\\def\\later{${wrap(draw)}}`,
  ]) assert.deepEqual(scanEditableFormulaPlotDomains(source), [], source);
});

test('only the first unescaped comment marker on each line can join a TeX token', () => {
  const manyPercentSigns = `% ${'x%'.repeat(16_000)}\nbefore`;
  assert.equal(scanEditableFormulaPlotDomains(wrap(draw, manyPercentSigns)).length, 1);
  const joined = '\\tikz% joined\r\n  set{samples at={1,2}}';
  assert.deepEqual(scanEditableFormulaPlotDomains(wrap(draw, joined)), []);
});

test('upper domain patch rejects reversed bounds, expressions and steps that overflow or collapse sampling', () => {
  const source = wrap(draw);
  const [target] = scanEditableFormulaPlotDomains(source);
  assert.ok(target);
  const digest = computeSourceDigest(source);
  for (const value of ['-2', '-3', '-1.999999999', '-1.997', '20000', '010', '2+3', '2; \\draw']) {
    const patch = patchFormulaPlotDomainEndInSource(source, target.statementId, '3', value, digest);
    assert.equal(patch.ok, false, value);
    assert.equal(patch.nextSource, source);
  }
  const short = wrap(draw.replace('samples=40,domain=-2:3', 'samples=2,domain=0:3'));
  const [shortTarget] = scanEditableFormulaPlotDomains(short);
  assert.ok(shortTarget);
  assert.equal(patchFormulaPlotDomainEndInSource(short, shortTarget.statementId, '3', '9000', computeSourceDigest(short)).ok, false);
});
