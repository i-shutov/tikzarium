import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { listLocalTikzStyleCommands, patchLocalTikzStyle, readLocalTikzStyleFields } from './localTikzStyleEdits';
import type { LocalTikzStyleKey } from './localTikzStyleEdits';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';

const fixtures = new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/', import.meta.url);

test('SCI142 selects the exact multiline cylinder, local dash override and nested decoration', () => {
  const cases: { path: string; id: string; line: number; key: LocalTikzStyleKey; before: string; after: string;
    oldText: string; newText: string }[] = [
    { path: 'SR/SV-036/figure.tex', id: 'stmt-0', line: 43, key: 'minimumWidth', before: '3cm', after: '4cm',
      oldText: 'minimum width=3cm', newText: 'minimum width=4cm' },
    { path: 'AK/F9_9/figure.tex', id: 'stmt-17', line: 52, key: 'dashPattern', before: 'on 4pt off 2.5pt', after: 'on 5pt off 2.5pt',
      oldText: '[bare] (0.800000,0.030000)', newText: '[bare,dash pattern=on 5pt off 2.5pt] (0.800000,0.030000)' },
    { path: 'AK/F12_1/figure.tex', id: 'stmt-6', line: 42, key: 'decorationAmplitude', before: '.17mm', after: '.25mm',
      oldText: 'amplitude=.17mm,segment length=.92mm}] (1.71000,5.80500)',
      newText: 'amplitude=.25mm,segment length=.92mm}] (1.71000,5.80500)' },
  ];
  for (const { path, id, line, key, before, after, oldText, newText } of cases) {
    const source = readFileSync(new URL(path, fixtures), 'utf8');
    assert.ok(listLocalTikzStyleCommands(source).some((item) => item.statementId === id && item.line === line), path);
    assert.equal(readLocalTikzStyleFields(source, id).find((field) => field.key === key)?.value, before, path);
    const patched = patchLocalTikzStyle(source, id, key, after, computeSourceDigest(source));
    assert.ok(patched.ok && patched.inversePatch, JSON.stringify(patched));
    assert.equal(patched.nextSource, source.replace(oldText, newText), path);
    assert.equal(applyCheckedSourcePatch(patched.nextSource, patched.inversePatch).nextSource, source, path);
    assert.equal(patchLocalTikzStyle(source, id, key, after, computeSourceDigest(source + ' ')).ok, false);
  }
});

test('local style patches preserve CRLF, comments, Unicode and same-line neighboring commands', () => {
  const source = [
    '\\begin{tikzpicture}',
    '\\draw[decorate,decoration={snake, % волна 🦋',
    '  amplitude = .17mm,segment length=.92mm}] (0,0)--(1,1); \\draw[decorate,decoration={snake,amplitude=.17mm}] (2,2)--(3,3);',
    '\\end{tikzpicture}',
  ].join('\r\n');
  const commands = listLocalTikzStyleCommands(source);
  assert.equal(commands.length, 2);
  const patch = patchLocalTikzStyle(
    source, commands[0].statementId, 'decorationAmplitude', '.25mm', computeSourceDigest(source),
  );
  assert.ok(patch.ok);
  assert.equal(patch.nextSource, source.replace('amplitude = .17mm', 'amplitude = .25mm'));
  const second = patchLocalTikzStyle(
    source, commands[1].statementId, 'decorationAmplitude', '.30mm', computeSourceDigest(source),
  );
  assert.ok(second.ok);
  assert.equal(second.nextSource, source.replace('amplitude=.17mm', 'amplitude=.30mm'));
  assert.equal(patchLocalTikzStyle(source, commands[0].statementId, 'decorationAmplitude',
    '.25mm, segment length=9mm', computeSourceDigest(source)).ok, false);
});

test('SCI142 brace edits preserve the exact path, mirror and neighboring commands through Undo', () => {
  const cases = [
    ['F14_11', 'stmt-33', 59, '\\draw[fine,decorate,decoration={brace,amplitude=3.5pt}] (7.7,0.96)--(7.7,2.7);',
      '3.5pt', '5pt'],
    ['F15_2', 'stmt-12', 39, '\\draw[structure,decorate,decoration={brace,mirror,amplitude=4pt}]',
      '4pt', '5.5pt'],
    ['F15_7', 'stmt-147', 167, '\\draw[fine,decorate,decoration={brace,mirror,amplitude=4.5pt}] (7.80,4.99)--(7.80,8.10);',
      '4.5pt', '6pt'],
    ['F17_2', 'stmt-31', 52, '\\draw[fine,decorate,decoration={brace,amplitude=3.5pt,mirror}] (8.75,7.06)--(8.75,8.04);',
      '3.5pt', '5pt'],
  ] as const;
  for (const [figure, id, line, command, before, after] of cases) {
    const source = readFileSync(new URL(`AK/${figure}/figure.tex`, fixtures), 'utf8');
    const sourceLine = source.split('\n')[line - 1];
    const commandColumn = sourceLine.indexOf(command);
    assert.ok(commandColumn >= 0, figure);
    if (figure === 'F15_7') {
      assert.equal(commandColumn, 130);
      assert.match(sourceLine.slice(0, commandColumn), /^\\draw\[fine,dash pattern=/);
      assert.equal(sourceLine.slice(commandColumn + command.length), '\\draw[dim] (6.960000,7.900000)--(7.930000,7.900000);');
    }
    assert.ok(listLocalTikzStyleCommands(source).some((item) => item.statementId === id && item.line === line), figure);

    const target = readLocalTikzStyleFields(source, id).find(({ key }) => key === 'decorationAmplitude');
    const expectedStart = source.indexOf(command) + command.indexOf(`amplitude=${before}`) + 'amplitude='.length;
    assert.deepEqual(target, {
      key: 'decorationAmplitude', value: before, start: expectedStart, end: expectedStart + before.length, boundedDimension: true,
    }, figure);
    const patched = patchLocalTikzStyle(source, id, 'decorationAmplitude', after, computeSourceDigest(source));
    assert.ok(patched.ok && patched.inversePatch, figure);
    assert.equal(patched.nextSource, source.replace(command, command.replace(`amplitude=${before}`, `amplitude=${after}`)), figure);
    assert.equal(applyCheckedSourcePatch(patched.nextSource, patched.inversePatch).nextSource, source, figure);
    assert.equal(patchLocalTikzStyle(source, id, 'decorationAmplitude', after, computeSourceDigest(source + ' ')).ok, false, figure);
  }
});

test('brace edits fail closed past opaque controls, decoration declarations and TeX maxdimen', () => {
  const brace = '\\draw[decorate,decoration={brace,amplitude=4pt}] (0,0)--(1,1);';
  const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`;
  const source = picture(brace);
  const [command] = listLocalTikzStyleCommands(source);
  assert.ok(command);
  for (const opaque of [
    '\\pgfdeclaredecoration{brace}{initial}{}',
    '\\pgfdeclaremetadecoration { brace } {initial} {}',
    '\\expandafter\\def\\csname draw\\endcsname#1;{}',
    '\\catcode`\\@=11',
    '\\newif\\ifshowbrace',
  ]) {
    assert.deepEqual(listLocalTikzStyleCommands(`${opaque}\n${source}`), [], opaque);
    assert.equal(listLocalTikzStyleCommands(`% ${opaque}\n${source}`).length, 1, opaque);
  }
  assert.deepEqual(listLocalTikzStyleCommands(`\\newif\\ifshowbrace\n${picture(`\\ifshowbrace ${brace} \\fi`)}`), []);
  for (const value of ['16384pt', '16364bp', '10000mm', '1000cm', '227in']) {
    assert.deepEqual(listLocalTikzStyleCommands(source.replace('4pt', value)), [], value);
    assert.equal(patchLocalTikzStyle(source, command.statementId, 'decorationAmplitude', value, computeSourceDigest(source)).ok, false, value);
  }
  const snake = picture(brace.replace('brace', 'snake'));
  assert.equal(listLocalTikzStyleCommands(`\\newif\\ifshowbrace\n${snake}`).length, 1);
  assert.equal(listLocalTikzStyleCommands(picture(brace.replace('decorate,decoration=', '/tikz/decorate,/tikz/decoration='))).length, 1);
  assert.deepEqual(listLocalTikzStyleCommands(picture(brace.replace('decorate,', '/pgf/decorate,'))), []);
  assert.deepEqual(listLocalTikzStyleCommands(picture(brace.replace('decoration=', '/pgf/decoration='))), []);
});

test('local style controls refuse duplicate keys, opaque spans, handlers and unsafe dimensions', () => {
  for (const body of [
    '\\node[minimum width=3cm, /tikz/minimum width=2cm] {A};',
    '\\node[minimum width=3cm,minimum size=2cm] {A};',
    '\\node[minimum width=3cm,wide] {A};',
    '\\node[minimum width=\\Rule] {A};',
    '\\node[/some/.cd,minimum width=3cm] {A};',
    '\\draw[dash pattern=on 4pt off 2.5pt,solid] (0,0)--(1,1);',
    '\\draw[decorate,decoration={snake,amplitude=.1mm,amplitude=.2mm}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={snake,amplitude=.1mm,name=zigzag}] (0,0)--(1,1);',
    '\\draw[decorate,decorate=false,decoration={snake,amplitude=.1mm}] (0,0)--(1,1);',
    '\\draw[decorate,plain,decoration={snake,amplitude=.1mm}] (0,0)--(1,1);',
    '\\tikzset{decorate/.code={}} \\draw[decorate,decoration={snake,amplitude=.1mm}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={snake,amplitude=.1mm,setamp=.2mm}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={brace,mirror,amplitude=4pt,mirror}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={brace,mirror=true,amplitude=4pt}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={brace,amplitude=4pt,amplitude=6pt}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={brace,amplitude=\\Amp}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={brace,amplitude=4pt,other/.code={}}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={brace,amplitude=4pt,name=zigzag}] (0,0)--(1,1);',
    '\\draw[decorate,decoration={brace,/pgf/amplitude=4pt}] (0,0)--(1,1);',
    '\\tikzset{/pgf/decoration/brace/.code={}} \\draw[decorate,decoration={brace,amplitude=4pt}] (0,0)--(1,1);',
    '\\tikzset{/pgf/decoration/mirror/.code={}} \\draw[decorate,decoration={brace,mirror,amplitude=4pt}] (0,0)--(1,1);',
    '\\iffalse \\draw[decorate,decoration={brace,mirror,amplitude=4pt}] (0,0)--(1,1); \\fi',
    '\\iffalse \\node[minimum width=3cm] {A}; \\fi',
    '\\def\\path#1;{} \\node[minimum width=3cm] {A};',
    '\\def\\draw#1;{} \\draw[dash pattern=on 4pt off 2.5pt] (0,0)--(1,1);',
    '\\tikzset{minimum width/.code={}} \\node[minimum width=3cm] {A};',
  ]) {
    assert.deepEqual(listLocalTikzStyleCommands(`\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`), [], body);
  }
  const source = '\\begin{tikzpicture}\\node[minimum width=3cm] {A};\\end{tikzpicture}';
  const [node] = listLocalTikzStyleCommands(source);
  assert.ok(node);
  for (const value of ['0mm', '-3cm', 'Infinitycm', '3', '4cm\\relax']) {
    assert.equal(patchLocalTikzStyle(source, node.statementId, 'minimumWidth', value, computeSourceDigest(source)).ok, false);
  }
});

test('only a single active preamble definition provides the inherited dash value', () => {
  const command = '\\draw[bare] (0,0)--(1,1);';
  const preamble = '\\tikzset{bare/.style={line width=.94pt,dash pattern=on 4pt off 2.5pt}}';
  const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`;
  assert.equal(listLocalTikzStyleCommands(preamble + '\n' + picture(command)).length, 1);
  for (const source of [
    '\\iffalse\n' + preamble + '\n\\fi\n' + picture(command),
    '\\tikzset{bare/.style={solid}}\n' + picture(`\\begin{scope}\n${preamble}\n\\end{scope}\n${command}`),
    preamble + '\n' + picture(command) + '\n' + picture('\\tikzset{bare/.append style={solid}}'),
    picture(preamble + '\n' + command),
  ]) {
    assert.deepEqual(listLocalTikzStyleCommands(source), [], source);
  }
});
