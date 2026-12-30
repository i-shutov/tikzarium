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
