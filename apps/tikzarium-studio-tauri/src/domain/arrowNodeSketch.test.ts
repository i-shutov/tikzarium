import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CanvasCleanSceneLayer } from '../components/canvas/CanvasCleanSceneLayer';
import { mapPackageSceneStatements } from '../components/canvas/canvasPackageSelection';
import { buildCanvasSceneGeometry } from '../components/canvas/canvasSceneGeometry';
import { findMatchingCleanSelection } from './cleanLatexPreview';
import { parseScenePackageObjects } from './packageCanvasSemantics';
import { patchCleanPrimitiveInSource } from './tikz-cst/cleanPrimitiveBridge';
import { parseCleanNodeSpec, resolveArrowNodeSketch } from './tikz-cst/relationalGeometrySolver';

const fixture = readFileSync(resolve('../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-035/figure.tex'), 'utf8');

function render(source: string) {
  return renderToStaticMarkup(createElement('svg', null, createElement(CanvasCleanSceneLayer, {
    source, cmToSvgX: (x) => x * 100, cmToSvgY: (y) => -y * 100, pxPerCm: 100,
    onSelectStatement: () => {},
  })));
}

function outline(source: string) {
  const spec = parseCleanNodeSpec(source);
  assert.ok(spec);
  return resolveArrowNodeSketch(spec);
}

test('one line of repeated commands maps each package object to its own CST span', () => {
  const command = '\\draw[blue,->,very thick] (0,1.5) -- (3,1.5);';
  const source = ['\\begin{tikzpicture}', Array(225).fill(command).join(' '), '\\end{tikzpicture}'].join('\r\n');
  const objects = parseScenePackageObjects(source);
  const geometry = buildCanvasSceneGeometry(source, (x) => x, (y) => y, 1);
  const mapped = mapPackageSceneStatements(source, objects, geometry.byLine);
  assert.equal(objects.length, 225);
  assert.equal(mapped.size, 225);
  for (const [index, object] of objects.entries()) {
    assert.equal(mapped.get(object.objectId)?.statement.span.start, source.indexOf(command) + index * (command.length + 1));
  }
});

test('SV-035 literal single arrow contour agrees with its compiled PDF edge vectors', () => {
  const original = fixture.match(/\\node \[draw, single arrow,[\s\S]*?at \(#1\) \{\};/)?.[0];
  assert.ok(original);
  const literal = original.replace('(#1)', '(7,-4)');
  const arrow = outline(literal);
  assert.ok(arrow);
  assert.equal(arrow.shape, 'single arrow');
  assert.equal(arrow.rotationDeg, 130);
  assert.equal(arrow.points.length, 7);

  // Edge displacements in PDF bp from the first arrow path of evidence/compiled/SV-035.pdf.
  const edges = [[-2.455, 28.072], [8.105, -6.801], [38.423, 45.790], [14.317, -12.013],
    [-38.423, -45.791], [8.105, -6.801], [-28.072, -2.456]];
  const radians = (arrow.rotationDeg * Math.PI) / 180;
  for (const [index, point] of arrow.points.entries()) {
    const next = arrow.points[(index + 1) % arrow.points.length];
    const dx = (next.x - point.x) * (72 / 2.54);
    const dy = (next.y - point.y) * (72 / 2.54);
    const sx = dx * Math.cos(radians) - dy * Math.sin(radians);
    const sy = -dx * Math.sin(radians) - dy * Math.cos(radians);
    assert.ok(Math.abs(sx - edges[index][0]) < 0.02 && Math.abs(sy - edges[index][1]) < 0.02,
      JSON.stringify({ index, actual: [sx, sy], expected: edges[index] }));
  }

  const second = original.replace('(#1)', '(0,-7)');
  const svg = render(String.raw`\begin{tikzpicture}[scale=0.8]` + literal + second + String.raw`\end{tikzpicture}`);
  assert.match(svg, /pointer-events="stroke"/);
  assert.match(svg, /data-cst-statement-id="stmt-0" data-node-shape="single arrow"/);
  const tips = [...svg.matchAll(/data-node-shape="single arrow" points="([^ ]+) /g)]
    .map((match) => match[1].split(',').map(Number));
  assert.equal(tips.length, 2);
  assert.ok(Math.abs(tips[0][0] - tips[1][0] - 560) < 1e-8);
  assert.ok(Math.abs(tips[0][1] - tips[1][1] + 240) < 1e-8);
  assert.doesNotMatch(render(fixture), /data-node-shape=/, 'the two macro calls remain opaque');
});

test('double arrow and arrow box retain their actual polygon types and direct literal options', () => {
  const double = outline(String.raw`\node[double arrow, draw, minimum height=4cm, inner sep=.2cm] at (0,0) {};`);
  assert.ok(double);
  assert.equal(double.shape, 'double arrow');
  assert.equal(double.points.length, 10);
  assert.equal(Math.max(...double.points.map(({ x }) => x)), 2);
  assert.equal(Math.min(...double.points.map(({ x }) => x)), -2);

  const box = outline(String.raw`\node[arrow box, fill=blue, minimum size=1cm, outer sep=0pt,
    arrow box east arrow=1.5cm from center, arrow box north arrow=none,
    arrow box west arrow=0pt, arrow box south arrow=0pt] at (0,0) {};`);
  assert.ok(box);
  assert.equal(box.shape, 'arrow box');
  assert.equal(box.points.length, 11);
  assert.deepEqual(box.points[4], { x: 1.5, y: 0 });
  assert.equal(outline(String.raw`\node[arrow box, draw] at (0,0) {};`)?.points.length, 32);
});

test('selection targets the arrow outline under its clip; opaque forms stay source-first', () => {
  const source = String.raw`\begin{tikzpicture}
    \clip (0,0) rectangle (4,4);
    \node[single arrow, fill=blue, minimum height=3cm] at (2,1) {};
    \node[double arrow, draw] at (1,1) {TeX computes the text box};
    \node[arrow box, draw, arrow box arrows={north:10mm}] at (1,1) {};
    \node[unrecognised arrow, draw] at (1,1) {};
    \node[single arrow, draw, single arrow head extend=\custom] at (1,1) {};
  \end{tikzpicture}`;
  const markup = render(source);
  assert.equal((markup.match(/data-node-shape=/g) ?? []).length, 1);
  assert.match(markup, /clip-path="url\(#.+?\)".*data-cst-statement-id="stmt-1"[^>]+pointer-events="fill"/);
  const picked = findMatchingCleanSelection(source, { statementId: 'stmt-1' });
  assert.equal(picked.cstStatement?.kind, 'node');
  assert.equal(picked.cstStatement?.span.lineStart, 3);
  const patch = patchCleanPrimitiveInSource(source, 'stmt-1', { fill_color: 'red' });
  assert.equal(patch.ok, false);
  assert.equal(patch.nextSource, source);
  assert.doesNotMatch(render(String.raw`\tikzset{every node/.style={minimum width=3cm}}` + source), /data-node-shape=/);
});

test('repeated local rotations compose around the same arrow anchor as one summed rotation', () => {
  const repeated = String.raw`\begin{tikzpicture}[scale=0.8]
    \node[single arrow, draw, minimum height=3cm, anchor=west, rotate=30,rotate=60] at (2,1) {};
  \end{tikzpicture}`;
  const points = (source: string) => {
    const raw = render(source).match(/data-node-shape="single arrow" points="([^"]+)"/)?.[1];
    assert.ok(raw);
    return raw.split(/[ ,]/).map(Number);
  };
  const actual = points(repeated);
  const expected = points(repeated.replace('rotate=30,rotate=60', 'rotate=90'));
  assert.equal(actual.length, 14);
  assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) < 1e-8), JSON.stringify({ actual, expected }));
});

test('arrow nodes and paths use the same explicit PGF layer order', () => {
  const source = String.raw`
\pgfdeclarelayer{back}
\pgfdeclarelayer{front}
\pgfsetlayers{back,main,front}
\begin{tikzpicture}
  \begin{pgfonlayer}{front}
    \draw (0,0) -- (1,1);
  \end{pgfonlayer}
  \begin{pgfonlayer}{back}
    \node[single arrow, fill=blue, minimum height=3cm] at (2,1) {};
  \end{pgfonlayer}
  \draw (1,1) -- (2,2);
\end{tikzpicture}`;
  const markup = render(source);
  const ids = [...markup.matchAll(/data-cst-statement-id="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids, ['stmt-2', 'stmt-4', 'stmt-0']);
});
