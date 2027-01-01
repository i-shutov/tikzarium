import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { isVerifiedOpticalTemplate, OPTICAL_TEMPLATE, patchOpticalPlateLiteral, scanOpticalPlate } from './tikz-cst/opticalPlateEdits';

const fixtures = new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/', import.meta.url);
const audit = { path: OPTICAL_TEMPLATE.path, status: 'UNBUILT' as const, sha256: OPTICAL_TEMPLATE.sha256 };
const readFixture = (figure: string) => readFileSync(new URL(`${figure}/figure.tex`, fixtures), 'utf8');

test('AK-F6_4 and AK-F6_5 patch one direct input while preserving their verified template and anchor references', () => {
  const cases = [
    { figure: 'F6_4', line: 8, key: 'index', before: '1.50', after: '1.70', original: '{45}{.30}{1.50}', changed: '{45}{.30}{1.70}' },
    { figure: 'F6_5', line: 9, key: 'thickness', before: '.30', after: '.42', original: '{45}{.30}{1.50}', changed: '{45}{.42}{1.50}' },
  ] as const;
  for (const { figure, line, key, before, after, original, changed } of cases) {
    const source = readFixture(figure);
    const dependency = readFileSync(new URL(`${figure}/${OPTICAL_TEMPLATE.path}`, fixtures));
    assert.equal(createHash('sha256').update(dependency).digest('hex'), OPTICAL_TEMPLATE.sha256);
    const owner = scanOpticalPlate(source);
    assert.ok(owner);
    assert.equal(owner.line, line);
    assert.equal(owner.tilt, '45');
    assert.equal(owner.parameters[key].value, before);
    const result = patchOpticalPlateLiteral(source, owner.id, key, before, after, computeSourceDigest(source), audit);
    assert.ok(result.ok && result.inversePatch);
    assert.equal(result.nextSource, source.replace(original, changed));
    assert.equal(applyCheckedSourcePatch(result.nextSource, result.inversePatch).nextSource, source);
  }
});

test('optical inputs require exact on-disk template bytes, owner, original value and revision', () => {
  const source = readFixture('F6_4');
  const owner = scanOpticalPlate(source);
  assert.ok(owner);
  assert.equal(isVerifiedOpticalTemplate({ ...audit, status: 'FRESH' }), true);
  assert.equal(isVerifiedOpticalTemplate({ ...audit, status: 'STALE' }), true);
  for (const unverified of [
    undefined, { ...audit, status: 'MISSING' as const }, { ...audit, status: 'UNSAFE_PATH' as const },
    { ...audit, sha256: 'a'.repeat(64) }, { ...audit, path: '../optics-common.tex' },
  ]) {
    assert.equal(patchOpticalPlateLiteral(source, owner.id, 'index', '1.50', '1.70', computeSourceDigest(source), unverified).ok, false);
  }
  for (const value of ['0.98', '-1.5', '1e10', '1.5}{2', '1.7%']) {
    assert.equal(patchOpticalPlateLiteral(source, owner.id, 'index', '1.50', value, computeSourceDigest(source), audit).ok, false);
  }
  assert.equal(patchOpticalPlateLiteral(source, 'stmt-2', 'index', '1.50', '1.70', computeSourceDigest(source), audit).ok, false);
  assert.equal(patchOpticalPlateLiteral(source, owner.id, 'index', '1.49', '1.70', computeSourceDigest(source), audit).ok, false);
  assert.equal(patchOpticalPlateLiteral(source, owner.id, 'index', '1.50', '1.70', computeSourceDigest(source + '\n'), audit).ok, false);
});

test('the owner and dependency must be unique, active, direct and known', () => {
  const source = readFixture('F6_5');
  const template = '\\input{optics-common.tex}';
  const call = '\\PlateParameters{45}{.30}{1.50}';
  const consumer = '\\Plate{P}{Entrance}{.82}';
  for (const mutant of [
    source.replace(template, '\\input{another.tex}'),
    source.replace(template, `\\begingroup\n${template}\n\\endgroup`),
    source.replace(template, `\\iffalse\n${template}\n\\fi`),
    source.replace(template, `${template}\n\\input{another.tex}`),
    source.replace(call, `\\iffalse\n${call}\n\\fi`),
    source.replace(call, `\\begin{scope}\n${call}\n\\end{scope}`),
    source.replace(call, `\\begingroup\n${call}\n\\endgroup`),
    source.replace(call, `${call}\n${call}`),
    source.replace(call, `\\def\\PlateIndex{1.5}\n${call}`),
    source.replace(call, call.replace('{45}', '{53}')),
    source.replace(call, call.replace('{.30}', '{\\width}')),
    source.replace(consumer, `${consumer}\n${consumer}`),
    source.replace(consumer, ''),
    source.replace(template, `\\newif\\ifshowplate\n\\ifshowplate\n${template}\n\\fi`),
    source.replace('\\begin{document}', '\\endinput\n\\begin{document}'),
  ]) assert.equal(scanOpticalPlate(mutant), undefined, mutant.slice(0, 540));
});

test('optical edits preserve Unicode, CRLF and comments between braced arguments', () => {
  const source = readFixture('F6_5').replace('{45}{.30}{1.50}', '{45}{ % пластинка 🦋\n  .30 }{1.50} % параметры')
    .replace('\\Plate{P}{Entrance}{.82}', '\\Plate{P}{Entrance}{.82} % пластинка')
    .replace(/\r?\n/g, '\r\n');
  const owner = scanOpticalPlate(source);
  assert.ok(owner);
  const result = patchOpticalPlateLiteral(source, owner.id, 'thickness', '.30', '.42', computeSourceDigest(source), audit);
  assert.ok(result.ok && result.inversePatch);
  assert.equal(result.nextSource, source.replace('  .30 }', '  .42 }'));
  assert.equal(applyCheckedSourcePatch(result.nextSource, result.inversePatch).nextSource, source);
});
