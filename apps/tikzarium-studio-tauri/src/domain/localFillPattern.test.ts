import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { scanLocalFillPatterns } from './tikz-cst/localFillPattern';

const fixtures = [
  ['F6_6', 37, 'stmt-7', 'north east lines', 'north west lines'],
  ['F14_8', 41, 'stmt-6', 'dots', 'north east lines'],
  ['F16_5', 105, 'stmt-84', 'north west lines', 'north east lines'],
  ['F21_3', 24, 'stmt-1', 'north east lines', 'north west lines'],
] as const;

for (const [figure, line, id, before, replacement] of fixtures) {
  test(`AK-${figure} changes the local pattern of ${id} with a byte-exact inverse`, () => {
    const source = readFileSync(new URL(`../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/${figure}/figure.tex`, import.meta.url), 'utf8');
    const [target] = scanLocalFillPatterns(source, id);
    assert.ok(target);
    assert.equal(target.statementId, id);
    assert.equal(target.lineNumber, line);
    assert.equal(target.value, before);
    const edit = applyCheckedSourcePatch(source, {
      startOffset: target.startOffset,
      endOffset: target.endOffset,
      expectedText: before,
      replacement,
      descriptionRu: 'Штриховка выбранного контура',
    }, computeSourceDigest(source));
    assert.ok(edit.ok && edit.inversePatch);
    const lines = source.split('\n');
    lines[line - 1] = lines[line - 1].replace(`pattern=${before}`, `pattern=${replacement}`);
    assert.equal(edit.nextSource, lines.join('\n'));
    assert.equal(applyCheckedSourcePatch(edit.nextSource, edit.inversePatch, edit.afterDigest).nextSource, source);
    if (figure === 'F21_3') {
      assert.equal(scanLocalFillPatterns(edit.nextSource, 'stmt-22')[0]?.value, before);
    }
  });
}

test('local patterns refuse duplicate, indirect and overridden paint keys', () => {
  const command = '\\fill[pattern=dots] (0,0) rectangle (2,1);';
  const wrap = (path: string, prefix = '', options = '') =>
    `\\documentclass{standalone}\n\\usepackage{tikz}\n\\usetikzlibrary{patterns}\n${prefix}\n\\begin{document}\n\\begin{tikzpicture}${options}\n${path}\n\\end{tikzpicture}\n\\end{document}`;
  assert.equal(scanLocalFillPatterns(wrap(command)).length, 1);
  for (const path of [
    command.replace('pattern=dots', 'pattern=dots,/tikz/pattern=north east lines'),
    command.replace('pattern=dots', 'pattern=\\authorPattern'),
    command.replace('pattern=dots', 'preset,pattern=dots'),
    command.replace('pattern=dots', 'pattern=dots,postaction={pattern=north east lines}'),
    command.replace('rectangle ', 'rectangle [pattern=north east lines] '),
    command.replace('rectangle ', '[pattern=north east lines] rectangle '),
    command.replace(';', ' [pattern=north east lines];'),
    `\\iffalse ${command} \\fi`,
  ]) assert.deepEqual(scanLocalFillPatterns(wrap(path)), [], path);
  assert.deepEqual(scanLocalFillPatterns(wrap(command, '\\tikzset{pattern/.style={fill=black}}')), []);
  assert.deepEqual(scanLocalFillPatterns(wrap(command.replace('dots', 'dots,pattern color=red'),
    '\\tikzset{pattern   color/.style={pattern=north east lines}}')), []);
  assert.deepEqual(scanLocalFillPatterns(wrap(command, '\\renewcommand\\pgfsetfillpattern[2]{}')), []);
  assert.deepEqual(scanLocalFillPatterns(wrap(command.replace('rectangle ', '\\lateOptions rectangle '),
    '\\def\\lateOptions{[pattern=north east lines]}')), []);
  assert.deepEqual(scanLocalFillPatterns(wrap(command, '', '[authorOptions]')), []);
  assert.equal(scanLocalFillPatterns(wrap(command, `% ${'x%'.repeat(16_000)}`)).length, 1);
});
