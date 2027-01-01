import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  planPgfplotsAxisOptionEdit,
  resolvePgfplotsAxisOptions,
} from '../components/inspector/InspectorPgfplotsAxisOptions';
import { parseScenePackageObjects } from './packageCanvasSemantics';
import { computeSourceDigest } from './sourceDigest';
import { commitSourceChange, createSourceTransactionState, getActiveSourceEntry, undoSourceTransaction } from './sourceTransactionStore';

const twoAxes = [
  '\\begin{tikzpicture}',
  '\\begin{axis}[xtick={0,1}, title={Первая}]',
  '\\addplot coordinates {(0,0)(1,1)};',
  '\\end{axis}',
  '\\begin{axis}[',
  '  title={Вторая}, xtick = {4,2}, % комментарий 🌿',
  '  axis x line = bottom, custom/.style={color=blue, xshift=1pt},',
  ']',
  '\\addplot coordinates {(0,2)(1,3)};',
  '\\end{axis}',
  '\\end{tikzpicture}',
].join('\r\n');

function selectAxis(source: string, index = 0) {
  const selected = parseScenePackageObjects(source).filter(({ kind }) => kind === 'pgfplots-axis')[index];
  assert.ok(selected);
  return selected;
}

function editAxis(source: string, index: number, key: Parameters<typeof planPgfplotsAxisOptionEdit>[2], value: string) {
  const target = resolvePgfplotsAxisOptions(source, selectAxis(source, index));
  assert.ok(target);
  return planPgfplotsAxisOptionEdit(source, target, key, value, computeSourceDigest(source));
}

test('axis Inspector edits only the chosen axis option and preserves tick order and CRLF', () => {
  const edited = editAxis(twoAxes, 1, 'xtick', '4, -2.5, 6e-2').nextSource;
  assert.ok(edited);
  assert.equal(edited, twoAxes.replace('xtick = {4,2}', 'xtick = {4, -2.5, 6e-2}'));
  const history = createSourceTransactionState(twoAxes);
  const applied = commitSourceChange(history, edited, 'xtick');
  assert.ok(applied.changed);
  assert.equal(applied.state.entries.length, 2);
  assert.equal(getActiveSourceEntry(undoSourceTransaction(applied.state)).source, twoAxes);
  assert.equal(editAxis(twoAxes, 1, 'axis x line', 'top').nextSource,
    twoAxes.replace('axis x line = bottom', 'axis x line = top'));
  assert.equal(editAxis(twoAxes, 1, 'xtick', '4,2').nextSource, twoAxes);
  assert.equal(editAxis(twoAxes, 1, 'axis x line', ' bottom ').nextSource, twoAxes);
  assert.match(editAxis(twoAxes, 1, 'axis lines', 'middle').errorRu ?? '', /исходнике/);
  assert.match(editAxis(twoAxes, 1, 'xtick', '{0, 1}, grid=major').errorRu ?? '', /числа/);
});

test('axis Inspector can add a missing option and rejects stale or ambiguous targets', () => {
  const bare = ['\\begin{tikzpicture}', '\\begin{axis}', '\\end{axis}', '\\end{tikzpicture}'].join('\n');
  assert.equal(editAxis(bare, 0, 'ytick', '\\empty').nextSource,
    bare.replace('\\begin{axis}', '\\begin{axis}[ytick=\\empty]'));
  assert.equal(editAxis(bare, 0, 'axis lines', 'middle').nextSource,
    bare.replace('\\begin{axis}', '\\begin{axis}[axis lines=middle]'));

  const selected = selectAxis(twoAxes, 1);
  const target = resolvePgfplotsAxisOptions(twoAxes, selected);
  assert.ok(target);
  assert.match(planPgfplotsAxisOptionEdit(twoAxes + '\n', target, 'xtick', '{0,1}', computeSourceDigest(twoAxes)).errorRu ?? '', /изменился/);
  assert.equal(resolvePgfplotsAxisOptions(twoAxes.replace('\\begin{axis}[\r\n', '\\begin{axis}[grid=major,\r\n'), selected), null);

  for (const option of [
    'xtick={0,1}, xtick={2,3}', '/pgfplots/xtick={0,1}', 'xtick=\\someTicks', 'xtick={0,...,10}',
    'xtick={1,2}, xticklabels={one,two}', 'symbolic x coords={1,2}', 'xtickten={1,2}',
  ]) {
    const source = bare.replace('\\begin{axis}', `\\begin{axis}[${option}]`);
    assert.match(editAxis(source, 0, 'xtick', '{5,6}').errorRu ?? '', /исходнике/);
  }
  const splitKey = bare.replace('\\begin{axis}', '\\begin{axis}[xtick={1,2}, xti% note\nck={7,8}]');
  assert.equal(resolvePgfplotsAxisOptions(splitKey, selectAxis(splitKey)), null);
  for (const suffix of ['expanded', 'try']) {
    const source = bare.replace('\\begin{axis}', '\\begin{axis}[xtick={1,2}, xtick/.' + suffix + '={7,8}]');
    assert.equal(resolvePgfplotsAxisOptions(source, selectAxis(source)), null);
  }
  const logarithmic = bare.replace('\\begin{axis}', '\\begin{axis}[/pgfplots/xmode={log}, xtick={1,2}]');
  assert.match(editAxis(logarithmic, 0, 'xtick', '{-5,6}').errorRu ?? '', /положительные/);
  assert.equal(editAxis(logarithmic, 0, 'xtick', '{5,6}').nextSource,
    logarithmic.replace('xtick={1,2}', 'xtick={5,6}'));
  const nested = bare.replace('\\end{axis}', '\\begin{axis}\\end{axis}\n\\end{axis}');
  assert.equal(resolvePgfplotsAxisOptions(nested, selectAxis(nested)), null);
});

test('literal tick labels match explicit positions and preserve the tick list', () => {
  const source = twoAxes.replace('xtick = {4,2},', 'xtick = {4,2}, xticklabels = {верх, низ},');
  assert.equal(editAxis(source, 1, 'xticklabels', 'Four, Two').nextSource,
    source.replace('xticklabels = {верх, низ}', 'xticklabels = {Four, Two}'));
  assert.match(editAxis(source, 1, 'xticklabels', 'One').errorRu ?? '', /на каждое деление/);
  assert.match(editAxis(source, 1, 'xticklabels', '\\frac{1}{2}, Two').errorRu ?? '', /команды TeX/i);
  const computed = source.replace('{верх, низ}', '{\\firstLabel, \\secondLabel}');
  assert.match(editAxis(computed, 1, 'xticklabels', 'Four, Two').errorRu ?? '', /исходнике/);
  const interval = twoAxes.replace('xtick = {4,2},', 'xtick = {1,2,3}, x tick label as interval,');
  assert.match(editAxis(interval, 1, 'xticklabels', 'One, Two').errorRu ?? '', /исходнике/);
});

test('declared PGFPlots styles cannot silently change the meaning of direct edits', () => {
  for (const settings of [
    '\\pgfplotsset{author axes/.style={xticklabels={one,two}}}',
    '\\pgfplotsset{every axis/.append style={xmode=log}}',
    '\\pgfkeys{/pgfplots/symbolic x coords={one,two}}',
  ]) {
    const source = settings + '\n' + twoAxes;
    assert.match(editAxis(source, 1, 'xtick', '{-5,6}').errorRu ?? '', /исходнике/, settings);
  }
  const unrelated = '\\pgfplotsset{compat=1.18, clean/.style={grid=major}}\n' + twoAxes;
  assert.equal(editAxis(unrelated, 1, 'xtick', '{-5,6}').nextSource,
    unrelated.replace('xtick = {4,2}', 'xtick = {-5,6}'));
  const opaque = '\\pgfplotsset{author axes/.code={\\pgfkeys{/pgfplots/xmode=log}}}\n' + twoAxes;
  assert.equal(resolvePgfplotsAxisOptions(opaque, selectAxis(opaque, 1)), null);
});

test('literal axis labels preserve other bytes and share one source transaction', () => {
  const source = twoAxes.replace('title={Вторая},', 'title={Вторая}, xlabel = {Длина [м]}, ylabel=Height,');
  const changedX = editAxis(source, 1, 'xlabel', 'Расстояние, см').nextSource;
  assert.ok(changedX);
  assert.equal(changedX, source.replace('xlabel = {Длина [м]}', 'xlabel = {Расстояние, см}'));
  assert.equal(editAxis(source, 1, 'ylabel', '').nextSource,
    source.replace('ylabel=Height', 'ylabel={}'));
  assert.equal(editAxis(source, 1, 'xlabel', ' Длина [м] ').nextSource, source);
  const state = createSourceTransactionState(source);
  const noop = commitSourceChange(state, source, 'xlabel');
  assert.equal(noop.changed, false);
  const applied = commitSourceChange(state, changedX, 'xlabel');
  assert.equal(applied.state.entries.length, 2);
  assert.equal(getActiveSourceEntry(undoSourceTransaction(applied.state)).source, source);

  const target = resolvePgfplotsAxisOptions(source, selectAxis(source, 1));
  assert.ok(target);
  const stale = planPgfplotsAxisOptionEdit(changedX, target, 'ylabel', 'Другое', computeSourceDigest(source));
  assert.match(stale.errorRu ?? '', /изменился/);
  assert.equal(editAxis(twoAxes, 1, 'ylabel', 'Время, с').nextSource,
    twoAxes.replace('xshift=1pt},\r\n', 'xshift=1pt}, ylabel={Время, с}\r\n'));
});

test('math, commands, duplicate and styled axis labels stay in the source', () => {
  for (const settings of [
    'xlabel={$E/k_B$}', 'xlabel={\\textit{Energy}}', 'xlabel={Old}, xlabel={Repeat}',
    '/pgfplots/xlabel={Old}', 'label preset/.style={xlabel={Preset}}, label preset',
  ]) {
    const source = twoAxes.replace('title={Вторая},', `title={Вторая}, ${settings},`);
    assert.match(editAxis(source, 1, 'xlabel', 'New label').errorRu ?? '', /исходнике/, settings);
  }
  const inherited = '\\pgfplotsset{author axis/.style=xlabel={Old}}\n' + twoAxes;
  assert.match(editAxis(inherited, 1, 'xlabel', 'New label').errorRu ?? '', /исходнике/);
  for (const settings of ['{xlabel}={Visible}', 'xlabel={Old}, {/pgfplots/xlabel}={Visible}', 'xla% author\nbel={Visible}']) {
    const source = twoAxes.replace('title={Вторая},', `title={Вторая}, ${settings},`);
    assert.equal(resolvePgfplotsAxisOptions(source, selectAxis(source, 1)), null, settings);
  }
  assert.match(editAxis(twoAxes, 1, 'ylabel', 'Text}, grid=major, other={').errorRu ?? '', /простой текст/);
  assert.match(editAxis(twoAxes, 1, 'ylabel', '$U$').errorRu ?? '', /сложные|Формулы/);
});

test('Y ticks and existing axis placement edits keep the other axis settings', () => {
  const source = twoAxes.replace('axis x line = bottom', 'axis y line = left, ytick={1,3}');
  assert.equal(editAxis(source, 1, 'axis y line', 'right').nextSource,
    source.replace('axis y line = left', 'axis y line = right'));
  assert.equal(editAxis(source, 1, 'ytick', '1,2,3').nextSource,
    source.replace('ytick={1,3}', 'ytick={1,2,3}'));
  const labeled = source.replace('ytick={1,3}', 'ytick={1,3}, yticklabels={one,three}');
  assert.equal(editAxis(labeled, 1, 'yticklabels', 'один, три').nextSource,
    labeled.replace('yticklabels={one,three}', 'yticklabels={один, три}'));

  const combined = source.replace('axis y line = left', 'axis lines = {box}');
  assert.equal(editAxis(combined, 1, 'axis lines', 'middle').nextSource,
    combined.replace('axis lines = {box}', 'axis lines = {middle}'));
  assert.match(editAxis(combined, 1, 'axis y line', 'left').errorRu ?? '', /исходнике/);
});

for (const [id, line, before, after] of [
  ['SV-002', 59, 'middle', 'bottom'],
  ['SV-013', 53, 'bottom', 'top'],
  ['SV-014', 53, 'middle', 'bottom'],
  ['SV-015', 45, 'bottom', 'top'],
  ['SV-030', 50, 'bottom', 'top'],
] as const) {
  test(`${id} moves only the X axis with its coordinate reference style intact`, () => {
    const source = readFileSync(new URL(
      `../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/${id}/figure.tex`, import.meta.url,
    ), 'utf8');
    const oldOption = `axis x line=${before}`;
    const newOption = `axis x line=${after}`;
    assert.ok(source.includes('add reference/.style={insert path={coordinate'));
    assert.equal(source.split(oldOption).length, 2);
    assert.ok(source.split('\n')[line - 1].includes(oldOption));
    const patch = editAxis(source, 0, 'axis x line', after);
    assert.equal(patch.nextSource, source.replace(oldOption, newOption), patch.errorRu);
    const history = commitSourceChange(
      createSourceTransactionState(source), patch.nextSource, 'axis x line', { expectedDigest: computeSourceDigest(source) },
    );
    assert.ok(history.changed);
    assert.equal(history.state.entries.length, 2);
    assert.equal(getActiveSourceEntry(undoSourceTransaction(history.state)).source, source);
  });
}

test('executable, ambiguous or redefined insert paths keep axis options opaque', () => {
  const coordinate = 'coordinate [pos=0,xshift=-0.5\\pgflinewidth] (#1 south west)';
  for (const body of [
    coordinate + ' \\pgfextra{\\pgfkeys{/pgfplots/axis x line=top}}',
    coordinate + ' \\pgfkeys{/pgfplots/axis x line=top}',
    coordinate + ' \\later',
    'coordinateAlias (#1 south west)',
    'coordinate [/pgfplots/axis x line=top] (#1 south west)',
    'coordinate [execute at begin node={\\later}] (#1 south west)',
    'coordinate [xshift=0.5\\authorLength] (#1 south west)',
    'coordinate [pos=\\later] (#1 south west)',
    'coordinate [pos=0,pos=1] (#1 south west)',
    'coordinate [pos=0 (#1 south west)',
    'coordinate (#1 south west) (#2 east)',
    coordinate + ' ; \\node {tail}',
    coordinate + ' % continuation\n(#1 east)',
  ]) {
    const source = `\\tikzset{reference/.style={insert path={${body}}}}\n` + twoAxes;
    assert.equal(resolvePgfplotsAxisOptions(source, selectAxis(source, 1)), null, body);
  }
  for (const setting of [
    'insert path/.style={axis x line=top}',
    '/tikz/insert path/.code={\\pgfkeys{/pgfplots/axis x line=top}}',
    'insert path=\\deferred',
    `insert path={${coordinate}}`,
    `arbitrary group={insert path={${coordinate}}}`,
    `reference/.append style={insert path={${coordinate}}}`,
  ]) {
    const source = `\\tikzset{${setting}}\n` + twoAxes;
    assert.equal(resolvePgfplotsAxisOptions(source, selectAxis(source, 1)), null, setting);
  }
  for (const setting of [
    'insert path={\\pgfextra{\\later}}',
    `insert path={${coordinate}}`,
    `ordinary group={insert path={${coordinate}}}`,
    `reference/.style={ordinary group={insert path={${coordinate}}}}`,
  ]) {
    const local = twoAxes.replace('title={Вторая}', setting);
    assert.equal(resolvePgfplotsAxisOptions(local, selectAxis(local, 1)), null, setting);
  }
  const localStyle = twoAxes.replace('title={Вторая}', `reference/.style={insert path={${coordinate}}}`);
  assert.equal(editAxis(localStyle, 1, 'axis x line', 'top').nextSource,
    localStyle.replace('axis x line = bottom', 'axis x line = top'));
});
