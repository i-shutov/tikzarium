import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { commitSourceChange, createSourceTransactionState, getActiveSourceEntry, undoSourceTransaction } from './sourceTransactionStore';
import { patchAffineMacroLiteralInSource, scanEditableAffineMacros, type AffineMacroCoefficient } from './tikz-cst/affineMacroEdits';

const canonical = readFileSync(new URL(
  '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F15_9/figure.tex', import.meta.url,
), 'utf8');
const declaration = '\\newcommand{\\EnergyAt}[2]{.15+.93*(#1)+.4371*(#2)}';
const wrap = (preamble: string, document = '') => `${preamble}\n\\begin{document}\n${document}\n\\end{document}`;

test('AK-F15_9 identifies the three declarations spans and leaves every EnergyAt call untouched', () => {
  const [macro, ...others] = scanEditableAffineMacros(canonical);
  assert.deepEqual(others, []);
  assert.equal(macro.name, 'EnergyAt');
  assert.equal(macro.lineNumber, 19);
  const offset = canonical.indexOf(declaration);
  const fields = [
    { coefficient: 'offset', value: '.15', replacement: '.16' },
    { coefficient: 'firstCoefficient', value: '.93', replacement: '.94' },
    { coefficient: 'secondCoefficient', value: '.4371', replacement: '.4471' },
  ] as const;
  const digest = computeSourceDigest(canonical);
  for (const { coefficient, value, replacement } of fields) {
    const literal = macro.coefficients[coefficient];
    assert.deepEqual(literal, { value, start: offset + declaration.indexOf(value), end: offset + declaration.indexOf(value) + value.length });
    const patched = patchAffineMacroLiteralInSource(canonical, macro.id, { coefficient, expectedValue: value, replacement }, digest);
    assert.ok(patched.ok, patched.errorRu);
    assert.ok(patched.inversePatch);
    const expected = canonical.replace(declaration, declaration.replace(value, replacement));
    assert.equal(patched.nextSource, expected);
    assert.deepEqual([...patched.nextSource.matchAll(/\\EnergyAt\{[^}]+\}\{[^}]+\}/g)].map((match) => match[0]),
      [...canonical.matchAll(/\\EnergyAt\{[^}]+\}\{[^}]+\}/g)].map((match) => match[0]));
    assert.equal(applyCheckedSourcePatch(patched.nextSource, patched.inversePatch, patched.afterDigest).nextSource, canonical);
    const transaction = commitSourceChange(createSourceTransactionState(canonical), patched.nextSource, patched.descriptionRu,
      { expectedDigest: digest });
    assert.ok(transaction.changed);
    assert.equal(transaction.state.entries.length, 2);
    assert.equal(getActiveSourceEntry(undoSourceTransaction(transaction.state)).source, canonical);
  }
});

test('another two-argument preamble affine macro preserves comments, CRLF and Unicode', () => {
  const source = [
    '% 😀 чертёж',
    '% \\newcommand{\\Levels}[2]{1+2*(#1)+3*(#2)}',
    '\\newcommand{\\Stop}{\\endinput}',
    '\\newcommand',
    '  { \\Levels }[ 2 ]{ -0.5 + 2.0 % сохранить комментарий',
    '  * ( #1 ) + .3 * (#2) }',
    '\\begin{document}',
    '\\verb|\\let\\Levels\\relax|',
    '\\end{document}',
  ].join('\r\n');
  const [{ id, name, coefficients }] = scanEditableAffineMacros(source);
  assert.equal(name, 'Levels');
  assert.equal(coefficients.offset.value, '-0.5');
  assert.equal(coefficients.firstCoefficient.value, '2.0');
  const edit = { coefficient: 'firstCoefficient', expectedValue: '2.0', replacement: '2.5' } as const;
  const digest = computeSourceDigest(source);
  const result = patchAffineMacroLiteralInSource(source, id, edit, digest);
  assert.ok(result.ok);
  assert.equal(result.nextSource, source.replace('2.0 %', '2.5 %'));
  const modified = source.replace('чертёж', 'рисунок');
  assert.equal(patchAffineMacroLiteralInSource(modified, id, edit, digest).ok, false);
  assert.equal(patchAffineMacroLiteralInSource(source, id, { ...edit, expectedValue: '2' }, digest).ok, false);
});

test('additional definitions anywhere make the selected macro ambiguous', () => {
  for (const other of [
    declaration,
    '\\renewcommand{\\EnergyAt}[2]{0}',
    '\\def\\EnergyAt#1#2{0}',
    '\\let\\EnergyAt\\relax',
    '\\RenewDocumentCommand{\\EnergyAt}{mm}{0}',
    '\\RenewExpandableDocumentCommand{\\EnergyAt}{mm}{0}',
    '\\pgfmathsetmacro\\EnergyAt{0.5}',
    '\\pgfmathtruncatemacro{\\EnergyAt}{1}',
    '\\pgfmathsetlengthmacro{\\EnergyAt}{2pt}',
    '\\renewrobustcmd{\\EnergyAt}[2]{0}',
    '\\expandafter\\def\\csname EnergyAt\\endcsname{0}',
    '\\DeclareRobustCommand{\\EnergyAt}[2]{0}',
    '\\let\\newcommand\\relax',
  ]) {
    assert.deepEqual(scanEditableAffineMacros(wrap(`${other}\n${declaration}`)), [], other);
    assert.deepEqual(scanEditableAffineMacros(`${wrap(declaration)}\n${other}`), [], other);
    assert.deepEqual(scanEditableAffineMacros(wrap(declaration, `\\begin{tikzpicture}\n${other}\n\\end{tikzpicture}`)), [], other);
  }
});

test('only an active top-level preamble declaration owns a formula', () => {
  for (const source of [
    wrap(`\\iffalse\n${declaration}\n\\fi`),
    wrap(`\\ifdefined\\AnotherMacro\n${declaration}\n\\fi`),
    wrap(`\\newif\\ifshowlevels\n\\ifshowlevels\n${declaration}\n\\fi`),
    wrap(`\\iftrue\\newif\\ifshowlevels\\fi\n\\ifshowlevels\n${declaration}\n\\fi`),
    wrap(`\\begingroup\n${declaration}\n\\endgroup`),
    wrap(`{ ${declaration} }`),
    wrap(`\\newcommand{\\Wrapper}{${declaration}}`),
    wrap(`\\endinput\n${declaration}`),
    wrap('', declaration),
    `${wrap('')}\n${declaration}`,
    declaration,
  ]) assert.deepEqual(scanEditableAffineMacros(source), [], source);
  assert.equal(scanEditableAffineMacros(wrap(`\\iffalse\n\\newcommand{\\NotUsed}[2]{1+2*(#1)+3*(#2)}\n\\fi\n${declaration}`)).length, 1);
});

test('wrong arity, optional defaults and opaque formula tokens do not qualify', () => {
  for (const invalid of [
    declaration.replace('[2]', '[3]'),
    declaration.replace('[2]', '[2][1]'),
    declaration.replace('.93', '.9% split literal\n3'),
    declaration.replace('.93', '\\Coefficient'),
    declaration.replace('*(#1)', '*(#1^2)'),
    declaration.replace('*(#1)', '*(#2)'),
    declaration.replace('.4371', '4.371e-1'),
  ]) assert.deepEqual(scanEditableAffineMacros(wrap(invalid)), [], invalid);
});

test('adding syntax or overriding the selected literal with a stale snapshot is refused', () => {
  const [{ id }] = scanEditableAffineMacros(canonical);
  const digest = computeSourceDigest(canonical);
  const coefficient: AffineMacroCoefficient = 'firstCoefficient';
  for (const replacement of ['.94%comment', '1+2', '.95\\input{file}', 'NaN', '1e300', '-.9', '9'.repeat(500)]) {
    const res = patchAffineMacroLiteralInSource(canonical, id, { coefficient, expectedValue: '.93', replacement }, digest);
    assert.equal(res.ok, false);
    assert.equal(res.nextSource, canonical);
  }
  assert.equal(patchAffineMacroLiteralInSource(canonical, id, { coefficient, expectedValue: '.93', replacement: '.94' }, '').ok, false);
});
