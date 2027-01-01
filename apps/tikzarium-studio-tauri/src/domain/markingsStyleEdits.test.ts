import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { patchPictureMarkingsPosition, scanPictureMarkingsStyles } from './tikz-cst/markingsStyleEdits';

const fixture = new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F14_7/figure.tex', import.meta.url);

const style = '\\tikzset{photon_flow/.style={line width=.67pt,postaction={decorate},' +
  'decoration={markings,mark=at position .84 with {\\arrow{Latex[length=1.75mm,width=1mm]}}}}}';
const draw = '\\draw[photon_flow] (1,2)--(3,4);';
const picture = (body: string) => '\\begin{tikzpicture}\n' + body + '\n\\end{tikzpicture}';
const source = picture(style + '\n' + draw);

test('AK-F14_7 edits the one picture owner, with 42 direct consumers and the preamble left intact', () => {
  const original = readFileSync(fixture, 'utf8');
  assert.deepEqual(scanPictureMarkingsStyles(original), [{
    id: 'pic-0:stmt-0', styleName: 'flow', line: 23, position: '.84', supportedPathCount: 42,
  }]);
  const digest = computeSourceDigest(original);
  const patched = patchPictureMarkingsPosition(original, 'pic-0:stmt-0', '.84', '.72', digest);
  assert.ok(patched.ok && 'inversePatch' in patched && patched.inversePatch);
  assert.equal(patched.changedStartLine, 24);
  assert.equal(patched.changedEndLine, 24);
  assert.equal(patched.nextSource, original.replace('mark=at position .84 with', 'mark=at position .72 with'));
  assert.ok(patched.nextSource.includes('mark=at position .66 with'));
  assert.deepEqual(
    patched.nextSource.match(/^\\draw\[flow\].+$/gm), original.match(/^\\draw\[flow\].+$/gm),
  );
  assert.equal(applyCheckedSourcePatch(patched.nextSource, patched.inversePatch, patched.afterDigest).nextSource, original);
  assert.deepEqual(scanPictureMarkingsStyles(patched.nextSource), [{
    id: 'pic-0:stmt-0', styleName: 'flow', line: 23, position: '.72', supportedPathCount: 42,
  }]);
});

test('scoped style is independent per active picture and accepts a same-line path', () => {
  const otherPicture = picture(style.replace('.84', '.64') + draw);
  const together = source + '\n' + otherPicture;
  const [first, second] = scanPictureMarkingsStyles(together);
  assert.ok(first && second);
  assert.notEqual(first.id, second.id);
  assert.deepEqual([first.position, second.position], ['.84', '.64']);
  assert.deepEqual([first.supportedPathCount, second.supportedPathCount], [1, 1]);
  const checked = patchPictureMarkingsPosition(together, second.id, '.64', '1', computeSourceDigest(together));
  assert.ok(checked.ok);
  assert.equal(checked.nextSource, together.replace('position .64 with', 'position 1 with'));
});

test('Unicode, CRLF, arrow-tip dimensions, literal mirror and reversed direction survive one patch and Undo', () => {
  const styled = style.replace('decoration={markings,', 'decoration={markings,mirror, % метка 🦋\n')
    .replace('\\arrow{', '\\arrowreversed{');
  const original = ('% Исходник 🦋\n' + picture(styled + '\n' + draw)).replaceAll('\n', '\r\n');
  const [owner] = scanPictureMarkingsStyles(original);
  assert.ok(owner);
  assert.equal(owner.styleName, 'photon_flow');
  const patched = patchPictureMarkingsPosition(original, owner.id, '.84', '0', computeSourceDigest(original));
  assert.ok(patched.ok && 'inversePatch' in patched && patched.inversePatch);
  assert.equal(patched.nextSource, original.replace('position .84 with', 'position 0 with'));
  const restored = applyCheckedSourcePatch(patched.nextSource, patched.inversePatch, patched.afterDigest);
  assert.deepEqual(Buffer.from(restored.nextSource, 'utf8'), Buffer.from(original, 'utf8'));
});

test('stale revisions, expected positions and declaration IDs refuse patching', () => {
  const [owner] = scanPictureMarkingsStyles(source);
  assert.ok(owner);
  const digest = computeSourceDigest(source);
  for (const [id, position, hash] of [
    [owner.id, '.84', computeSourceDigest(source + '% drift')],
    [owner.id, '.84', ''],
    [owner.id, '.72', digest],
    ['pic-0:stmt-1', '.84', digest],
  ]) {
    const patch = patchPictureMarkingsPosition(source, id, position, '.72', hash);
    assert.equal(patch.ok, false);
    assert.equal(patch.nextSource, source);
  }
  for (const unsafe of ['1.01', '1.0000000000000000000001', '-.01', '1.2mm', '\\ratio', '{.84}', '0.5+0.1']) {
    assert.equal(patchPictureMarkingsPosition(source, owner.id, '.84', unsafe, digest).ok, false, unsafe);
    assert.deepEqual(scanPictureMarkingsStyles(source.replace('.84', unsafe)), [], unsafe);
  }
});

test('nested, inactive and ambiguous declarations and indirect paths remain source-only', () => {
  for (const original of [
    '\\iffalse\n' + source + '\n\\fi',
    '\\newif\\ifshow\\showfalse\n' + picture('\\ifshow ' + style + '\\fi\n' + draw),
    picture('\\iffalse\n' + style + '\n\\fi\n' + draw),
    picture('\\begin{scope}\n' + style + '\n' + draw + '\n\\end{scope}'),
    picture('{' + style + draw + '}'),
    picture(style + '\n' + style.replace('.84', '.56') + '\n' + draw),
    picture(style + '\n\\begin{scope}' + style.replace('.84', '.56') + '\\end{scope}\n' + draw),
    picture(style + '\n\\tikzset{/tikz/photon_flow/.style={red}}\n' + draw),
    picture(style.replace('photon_flow/.style', '/pgf/photon_flow/.style') + '\n' + draw),
    picture(style + '\n' + draw + '\n' + draw.replace('[photon_flow]', '[/tikz/photon_flow]')),
    picture(style + '\n' + draw + '\n' + draw.replace('[photon_flow]', '[photon_flow,red]')),
    picture(draw + '\n' + style + '\n' + draw),
    picture(style + '\n' + draw + '\n\\foreach \\n in {1,2}{' + draw + '}'),
    picture(style + '\n' + draw + '\n\\tikzset{alias_arrow/.style={photon_flow}}'),
    picture(style + '\n' + draw + '\n\\tikzset{alias_arrow/.style={photon_% joined token\nflow}}'),
    picture(style + '\n' + draw + '\n' + draw.replace('photon_flow', 'photon_fl^^6fw')),
    '\\tikzset{alias_arrow/.style={photon_flow}}\n' + source,
    '\\endinput\n' + source,
    '\\begin{document}\\end{document}\n' + source,
  ]) {
    assert.deepEqual(scanPictureMarkingsStyles(original), [], original);
  }
});

test('dynamic control commands, handlers and opaque markings stay source-only', () => {
  const laterMark = ',mark=at position .7 with {\\arrow{Latex[length=2mm,width=1mm]}}';
  for (const original of [
    '\\def\\draw#1;{}' + source,
    '\\def\\tikzset#1{}' + source,
    '\\expandafter\\let\\csname draw\\endcsname\\relax' + source,
    '\\newif\\ifshow' + source,
    picture(style + '\n\\pgfmathsetmacro{\\draw}{1}\n' + draw),
    picture(style + '\n\\myExecutableCommand\n' + draw),
    picture(style + '\n\\tikzset{markings/.style={}}\n' + draw),
    '\\tikzset{every path/.style={postaction={decorate}}}\n' + source,
    picture(style + '\n\\tikzset{photon_flow/.append style={red}}\n' + draw),
    source.replace('markings,mark', 'markings,markings,mark'),
    source.replace('markings,mark', 'markings,mirror,mirror,mark'),
    source.replace('markings,mark', 'markings,mirror=true,mark'),
    source.replace('markings,mark', 'markings,unknown assignment=1,mark'),
    source.replace('}}}}}\n', '}}' + laterMark + '}}}\n'),
    source.replace('\\arrow{', '\\draw (0,0)--(1,1);\\arrow{'),
    source.replace('Latex[length=1.75mm,width=1mm]', '\\ForeignTip'),
    source.replace('width=1mm', 'length=1mm'),
  ]) {
    assert.deepEqual(scanPictureMarkingsStyles(original), [], original);
  }
});
