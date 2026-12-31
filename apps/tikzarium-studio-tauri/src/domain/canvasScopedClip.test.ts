import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CanvasCleanSceneLayer } from '../components/canvas/CanvasCleanSceneLayer';
import { buildCanvasSceneGeometry } from '../components/canvas/canvasSceneGeometry';

const fixture = readFileSync(
  new URL('../../../../fixtures/tikz-semantics/rotated-scope-clip.tex', import.meta.url),
  'utf8',
);

test('the rotated clip limits both the painted path and its SVG pointer target', () => {
  const markup = renderToStaticMarkup(createElement('svg', null, createElement(CanvasCleanSceneLayer, {
    source: fixture,
    cmToSvgX: (x) => (x + 2) * 100,
    cmToSvgY: (y) => (5 - y) * 100,
    pxPerCm: 100,
    onSelectStatement: () => {},
  })));
  assert.match(markup, /<clipPath\b/);
  assert.match(markup, /<g[^>]*clip-path="url\(#.+?\)"[^>]*>.*pointer-events="fill"/);
});

test('clips affect only subsequent commands and accumulate in nested scopes', () => {
  const source = String.raw`
\begin{tikzpicture}
  \draw (0,0) -- (1,0);
  \clip (0,0) -- (4,0) -- (4,4) -- (0,4) -- cycle;
  \begin{scope}[shift={(1,1)}]
    \path[clip] (0,0) circle[radius=1];
    \fill (0,0) rectangle (2,2);
  \end{scope}
  \draw (0,0) -- (2,0);
\end{tikzpicture}
`;
  const scene = buildCanvasSceneGeometry(source, (x) => x * 100, (y) => -y * 100, 100);
  assert.equal(scene.clips.length, 2);
  assert.deepEqual(scene.paths.map(({ clipIds }) => clipIds), [
    [],
    scene.clips.map(({ id }) => id),
    [scene.clips[0].id],
  ]);
  assert.equal(scene.clips[1].transform, 'matrix(1 0 0 1 100 -100)');
});

const layeredSource = String.raw`
\pgfdeclarelayer{background}
\pgfdeclarelayer{foreground}
\pgfsetlayers{background,main,foreground}
\begin{tikzpicture}
  \begin{pgfonlayer}{foreground}
    \begin{scope}[shift={(1,1)}]
      \clip (0,0) rectangle (4,4);
      \fill[blue] (0,0) -- (4,0) -- (4,3) -- cycle;
      \fill[cyan] (0,1) -- (4,1) -- (4,4) -- cycle;
    \end{scope}
  \end{pgfonlayer}
  \draw (0,0) -- (2,1);
  \begin{pgfonlayer}{background}
    \fill[red] (0,0) -- (3,0) -- (3,4) -- cycle;
  \end{pgfonlayer}
\end{tikzpicture}
`;

test('literal PGF layer order changes paint without changing source lookup or clip transforms', () => {
  const scene = buildCanvasSceneGeometry(layeredSource, (x) => x * 100, (y) => -y * 100, 100);
  const [background, main, frontFirst, frontSecond] = scene.paths;
  assert.equal(scene.hasExplicitLayerOrder, true);
  assert.match(background.raw, /fill\[red\]/);
  assert.match(main.raw, /^\\draw /);
  assert.match(frontFirst.raw, /fill\[blue\]/);
  assert.match(frontSecond.raw, /fill\[cyan\]/);
  assert.deepEqual(scene.paths.map((path) => path.layerRank), [0, 1, 2, 2]);
  assert.deepEqual([...scene.byLine.values()].flat().filter((item) => scene.paths.includes(item)),
    [frontFirst, frontSecond, main, background]);
  assert.deepEqual(frontFirst.clipIds, scene.clips.map(({ id }) => id));
  assert.deepEqual(frontSecond.clipIds, frontFirst.clipIds);
  assert.deepEqual(background.clipIds, []);
  assert.equal(frontFirst.transform, 'matrix(1 0 0 1 100 -100)');
  assert.equal(scene.clips[0].transform, frontFirst.transform);
});

test('ambiguous and out-of-scope PGF layer declarations retain sketch source order', () => {
  const inputs = [
    layeredSource.replace('background,main,foreground', String.raw`background,main,\dynamic`),
    layeredSource.replace('background,main,foreground', 'background,main,foreground,foreground'),
    layeredSource.replace('background,main,foreground', 'background,foreground'),
    layeredSource.replace(String.raw`\pgfdeclarelayer{foreground}`, ''),
    layeredSource.replace(String.raw`\begin{pgfonlayer}{foreground}`, String.raw`\begin{pgfonlayer}{\dynamic}`),
    layeredSource.replace(String.raw`\pgfsetlayers{background,main,foreground}`, String.raw`\iffalse
\pgfsetlayers{background,main,foreground}
\fi`),
    layeredSource + String.raw`\begin{tikzpicture}\end{tikzpicture}`,
  ];
  for (const source of inputs) {
    const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => y, 1);
    assert.equal(scene.hasExplicitLayerOrder, false, source);
    const physicalLines = scene.paths.map(({ statement }) => statement.span.lineStart);
    assert.deepEqual(physicalLines, [...physicalLines].sort((a, b) => a - b));
  }
});
