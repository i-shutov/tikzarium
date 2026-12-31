import assert from 'node:assert/strict';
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
