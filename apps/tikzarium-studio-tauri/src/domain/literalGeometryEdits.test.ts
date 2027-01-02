import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findMatchingCleanSelection } from './cleanLatexPreview';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { patchLiteralGeometry, scanLiteralGeometry } from './tikz-cst/literalGeometryEdits';

const cases = [
  ['AK/F9_11', 'stmt-2', 37, 'y', '3.35', '3.55', '(.13,3.35)', '(.13,3.55)'],
  ['AK/F15_8', 'stmt-29', 50, 'y', '-0.030000', '0.12', '(1.580000,-0.030000)', '(1.580000,0.12)'],
  ['AK/F15_11', 'stmt-1', 22, 'y', '-0.280000', '-0.42', '(0.000000,-0.280000)', '(0.000000,-0.42)'],
  ['AK/F16_4', 'stmt-3', 19, 'y', '.46', '.31', '(5.83,.46)', '(5.83,.31)'],
  ['AK/F17_7', 'stmt-5', 23, 'y', '-.07', '-.22', '(2.73000,-.07)', '(2.73000,-.22)'],
  ['AK/F19_1', 'stmt-12', 61, 'y', '-.42', '-.57', '(2.65,-.42)', '(2.65,-.57)'],
  ['AK/F19_3', 'stmt-10', 42, 'control1_y', '4.59', '4.75', '(1.17,4.59)', '(1.17,4.75)'],
  ['AK/F20_5', 'stmt-5', 23, 'y', '3.80800', '3.95800', '(1.60000,3.80800)', '(1.60000,3.95800)'],
  ['SR/SV-020', 'stmt-7', 52, 'end_x', '3.5', '3.8', '(3.5,0.27)', '(3.8,0.27)'],
] as const;

for (const [file, id, line, field, before, edited, oldPair, newPair] of cases) {
  test(`${file} preserves the author's options and every coordinate except ${field}`, () => {
    const source = readFileSync(new URL(`../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/${file}/figure.tex`, import.meta.url), 'utf8');
    const [target] = scanLiteralGeometry(source, id);
    assert.equal(target?.lineNumber, line);
    assert.equal(target?.fields[field].value, before);
    assert.equal(findMatchingCleanSelection(source, { statementId: id }).cleanPrimitive?.values[field], before);
    const patch = patchLiteralGeometry(source, id, field, edited, computeSourceDigest(source));
    assert.ok(patch.ok && patch.inversePatch, patch.errorRu);
    const lines = source.split('\n');
    const coordinateLine = field === 'control1_y' ? line + 1 : line;
    assert.ok(lines[coordinateLine - 1].includes(oldPair));
    lines[coordinateLine - 1] = lines[coordinateLine - 1].replace(oldPair, newPair);
    assert.equal(patch.nextSource, lines.join('\n'));
    assert.equal(applyCheckedSourcePatch(patch.nextSource, patch.inversePatch, patch.afterDigest).nextSource, source);
  });
}

test('literal deltas preserve CRLF and reject implicit, overridden or inactive coordinates', () => {
  const path = '\\node[hero] at (1cm, 2cm) {Научная подпись};';
  const wrap = (command: string, style = 'hero/.style={inner sep=2pt}') =>
    [`\\tikzset{${style}}`, '\\begin{document}', '\\begin{tikzpicture}', command, '\\end{tikzpicture}', '\\end{document}'].join('\r\n');
  const source = wrap(path);
  const [target] = scanLiteralGeometry(source);
  assert.ok(target);
  const digest = computeSourceDigest(source);
  const patch = patchLiteralGeometry(source, target.statementId, 'y', '3cm', digest);
  assert.equal(patch.nextSource, source.replace('1cm, 2cm', '1cm, 3cm'));
  assert.equal(patchLiteralGeometry(source, target.statementId, 'y', '3mm', digest).nextSource,
    source.replace('1cm, 2cm', '1cm, 3mm'));
  assert.equal(patchLiteralGeometry(source, target.statementId, 'y', '1px', digest).ok, false);
  assert.equal(patchLiteralGeometry(source, target.statementId, 'y', '3cm', computeSourceDigest('stale')).ok, false);
  assert.deepEqual(scanLiteralGeometry(wrap(path, 'hero/.style={at={(0,0)}}')), []);
  assert.deepEqual(scanLiteralGeometry(wrap(path, 'hero/.style={inner sep=2pt},every node/.style={at={(0,0)}}')), []);
  assert.deepEqual(scanLiteralGeometry(wrap(path.replace('2cm', '\\Y'))), []);
  assert.deepEqual(scanLiteralGeometry(wrap(`\\iffalse ${path} \\fi`)), []);
  assert.deepEqual(scanLiteralGeometry(wrap(`\\renewcommand{\\node}{x}\r\n${path}`)), []);
  assert.deepEqual(scanLiteralGeometry(wrap(`\\draw (0,0) [shift={(5,5)}] rectangle (2,1);`)), []);
  assert.deepEqual(scanLiteralGeometry(wrap(path).replace('\\begin{tikzpicture}', '\\begin{tikzpicture}[x=10cm]')), []);
  assert.deepEqual(scanLiteralGeometry(wrap(`\\def\\pgfpointxy#1#2{\\pgfpoint{0pt}{0pt}}\r\n${path}`)), []);
  assert.deepEqual(scanLiteralGeometry(wrap(`\\chardef\\node=65\r\n${path}`)), []);
  const shifted = wrap(path, 'hero/.style={xshift=10000pt}');
  const [shiftedTarget] = scanLiteralGeometry(shifted);
  assert.ok(shiftedTarget);
  assert.equal(patchLiteralGeometry(shifted, shiftedTarget.statementId, 'x', '10000pt', computeSourceDigest(shifted)).ok, false);
  const wide = wrap('\\draw (-10000pt,0pt) rectangle (-9999pt,1pt);');
  const [wideTarget] = scanLiteralGeometry(wide);
  assert.ok(wideTarget);
  assert.equal(patchLiteralGeometry(wide, wideTarget.statementId, 'end_x', '10000pt', computeSourceDigest(wide)).ok, false);
});
