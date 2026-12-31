import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { buildPathSvgD, parsePathActionGraph, parseTikzCst } from './tikz-cst';
import { planPathCurveEdit, readEditablePathCurves } from './tikz-cst/pathCurveEdits';

const document = (line: string, eol = '\n') => ['\\begin{tikzpicture}', line, '\\end{tikzpicture}'].join(eol);

const pathIn = (source: string) => {
  const statement = parseTikzCst(source).pictures[0].statements
    .find(({ head }) => head === '\\draw');
  assert.ok(statement, source);
  return statement;
};

function plan(source: string, segment: number, values: Record<string, string>, digest = computeSourceDigest(source)) {
  return planPathCurveEdit(source, pathIn(source), segment, new Map(Object.entries(values)), digest);
}

test('editing two arc literals in one transaction keeps units, unknown styles, CRLF and cycle', () => {
  const source = document('% Автор 😃\r\n\\draw[author style] (0,0) -- (1,0) arc[\r\n  start angle = 0, end angle=90, % угол\r\n  x radius= 1 cm, y radius=.5cm, draw=blue\r\n] -- cycle; % сохранить', '\r\n');
  const curves = readEditablePathCurves(source, pathIn(source));
  assert.deepEqual(curves.map(({ kind, segmentIndex }) => [kind, segmentIndex]), [['arc', 2]]);
  assert.deepEqual(curves[0].fields.map(({ key, number, unit }) => [key, number, unit]), [
    ['start angle', '0', undefined], ['end angle', '90', undefined], ['x radius', '1', 'cm'], ['y radius', '.5', 'cm'],
  ]);
  assert.equal(plan(source, 2, { 'end angle': '120', 'x radius': '1.75' }).nextSource,
    source.replace('angle=90', 'angle=120').replace('1 cm', '1.75 cm'));
  assert.ok(plan(source, 2, { 'end angle': '120' }, 'stale').errorRu);
  assert.equal(plan(source, 2, { 'end angle': '120', 'x radius': '0' }).nextSource, undefined);
});

test('selects separate modern and legacy curves without rewriting parenthesized syntax', () => {
  const source = document('\\draw (1,0) arc (0:180:1.2 and .4cm) -- cycle (3,1) ellipse (.8 and .35) (6,1) ellipse[x radius=1cm, y radius=.5cm];');
  const curves = readEditablePathCurves(source, pathIn(source));
  assert.deepEqual(curves.map(({ kind, segmentIndex }) => [kind, segmentIndex]), [['arc', 1], ['ellipse', 4], ['ellipse', 6]]);
  assert.equal(plan(source, 1, { 'y radius': '.6' }).nextSource, source.replace('and .4cm', 'and .6cm'));
  assert.equal(plan(source, 4, { 'y radius': '.7' }).nextSource, source.replace('and .35', 'and .7'));
  assert.equal(plan(source, 6, { 'x radius': '1.5' }).nextSource, source.replace('radius=1cm', 'radius=1.5cm'));
});

test('only explicit effective literals are editable, including a literal alongside an expression', () => {
  const source = document('\\draw (1,0) arc[start angle=0, end angle=90, delta angle=45, x radius={2*\\R}, y radius=.5cm];');
  const curves = readEditablePathCurves(source, pathIn(source));
  assert.deepEqual(curves[0].fields.map(({ key }) => key), ['start angle', 'end angle', 'y radius']);
  for (const [key, value] of [['delta angle', '60'], ['x radius', '1'], ['y radius', '1.5cm'], ['start angle', '\\macro']]) {
    assert.ok(plan(source, 1, { [key]: value }).errorRu);
  }
});

test('refuses scanner gaps, ambiguous keys, handlers, and unsafe operators', () => {
  for (const line of [
    '\\draw (0,0) \\authorcurve arc[start angle=0, end angle=90, radius=1];',
    '\\draw (0,0) arc[start angle=0, end angle=90, radius=1, /tikz/radius=2];',
    '\\draw (0,0) arc[start angle=0, end angle=90, radius=1, {radius}=2];',
    '\\draw (0,0) arc[start angle=0, end angle=90, radius=1, rad% author\nius=2];',
    '\\draw (0,0) arc[start angle=0, end angle=90, radius=1, author preset];',
    '\\draw (0,0) ellipse[radius=1, x radius=2];',
    '\\draw (0,0) arc[start angle=0, end angle=90, radius=1, /other/.cd];',
    '\\draw (0,0) arc[start angle=0, end angle=90, radius=1, execute at begin scope=\\pgfextra];',
  ]) {
    const source = document(line);
    assert.deepEqual(readEditablePathCurves(source, pathIn(source)), [], source);
  }
});

test('sketch uses an ellipse common radius and derives only an omitted arc angle', () => {
  const project = (raw: string) => {
    const graph = parsePathActionGraph(raw);
    assert.ok(graph);
    return buildPathSvgD(graph, { env: { vars: {} } }, (x, y) => ({ x, y }));
  };
  const ellipse = '\\draw (1,1) ellipse[radius=1cm];';
  assert.match(project(ellipse), /A 1 1/);
  assert.match(project(ellipse.replace('1cm', '2cm')), /A 2 2/);
  assert.match(project(ellipse.replace('1cm', '2cm, radius/.default=1cm')), /A 2 2/);

  const arc = '\\draw (1,0) arc[end angle=90, delta angle=45, radius=1cm];';
  assert.match(project(arc), /A 1 1/);
  assert.equal(project(arc), project(arc.replace('end angle=90', 'start angle=45, end angle=90')));
  assert.doesNotMatch(project(arc.replace('end angle=90', 'start angle={\\authorAngle}, end angle=90')), /A/);
});
