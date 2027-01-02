import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CanvasCleanSceneLayer } from '../components/canvas/CanvasCleanSceneLayer';
import { buildCanvasSceneGeometry, readScalarBasisPictureBounds } from '../components/canvas/canvasSceneGeometry';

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

const polygon = String.raw`\clip[even odd rule,nonzero rule] (0,0) -- (2,0) % keep the vertex comment
  -- (2,2);`;

function scopedClipSource(clip: string) {
  return String.raw`
\begin{tikzpicture}
  \begin{scope}[shift={(1,1)}]
    \draw (0,0) -- (0,.5);
    ${clip}
    \fill[red] (0,0) rectangle (2,2);
  \end{scope}
  \draw (0,0) -- (1,0);
\end{tikzpicture}
`;
}

test('a straight clip implicitly closes only its preview and respects its scope', () => {
  const scene = buildCanvasSceneGeometry(scopedClipSource(polygon), (x) => x, (y) => -y, 1);
  const explicit = buildCanvasSceneGeometry(scopedClipSource(polygon.replace(';', ' -- cycle;')), (x) => x, (y) => -y, 1);
  assert.equal(scene.hasUnsupportedClip, false);
  assert.equal(scene.clips.length, 1);
  assert.equal(scene.clips[0].d, 'M 0 0 L 2 0 L 2 -2 Z');
  assert.deepEqual(scene.clips, explicit.clips);
  assert.equal(scene.clips[0].rule, undefined);
  assert.equal(scene.clips[0].transform, 'matrix(1 0 0 1 1 -1)');
  assert.deepEqual(scene.paths.map(({ clipIds }) => clipIds), [[], [scene.clips[0].id], []]);
  assert.equal([...scene.byLine.values()].flat().find(({ isClip }) => isClip)?.raw, polygon);
});

test('one clip preserves both rectangles and the last literal scoped winding rule', () => {
  const clip = String.raw`\clip (0,0) rectangle (4,4) (1,1) rectangle (3,3);`;
  const source = scopedClipSource(clip).replace('shift={(1,1)}', 'nonzero rule,even odd rule,shift={(1,1)}');
  const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
  assert.equal(scene.hasUnsupportedClip, false);
  assert.deepEqual(scene.clips.map(({ d, rule, transform }) => ({ d, rule, transform })), [{
    d: 'M 0 0 L 0 -4 L 4 -4 L 4 0 Z M 1 -1 L 1 -3 L 3 -3 L 3 -1 Z',
    rule: 'evenodd',
    transform: 'matrix(1 0 0 1 1 -1)',
  }]);
  assert.deepEqual(scene.paths.map(({ clipIds }) => clipIds), [[], [scene.clips[0].id], []]);
});

test('one clip preserves a rectangle and an explicitly closed polygon in either order', () => {
  const rectangle = '(0,0) rectangle (4,4)';
  const triangle = '(1,1) -- (3,1) -- (2,3) -- cycle';
  const rectangleD = 'M 0 0 L 0 -4 L 4 -4 L 4 0 Z';
  const triangleD = 'M 1 -1 L 3 -1 L 2 -3 Z';
  for (const [first, second, d] of [
    [rectangle, triangle, `${rectangleD} ${triangleD}`],
    [triangle, rectangle, `${triangleD} ${rectangleD}`],
  ]) {
    const source = scopedClipSource(String.raw`\clip ${first} ${second};`)
      .replace('shift={(1,1)}', 'even odd rule,shift={(1,1)}');
    const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
    assert.equal(scene.hasUnsupportedClip, false);
    assert.deepEqual(scene.clips.map(({ d: path, rule }) => ({ path, rule })), [{ path: d, rule: 'evenodd' }]);
    assert.deepEqual(scene.paths.map(({ clipIds }) => clipIds), [[], [scene.clips[0].id], []]);
  }
});

test('unresolved scope options, global styles and coordinates keep compound clips source-first', () => {
  const clip = String.raw`\clip (0,0) rectangle (4,4) (1,1) rectangle (3,3);`;
  const plain = scopedClipSource(clip);
  const scoped = plain.replace('shift={(1,1)}', 'even odd rule,shift={(1,1)}');
  for (const source of [
    plain,
    scoped.replace('\\begin{tikzpicture}', '\\begin{tikzpicture}[x=2cm]'),
    scoped.replace('shift={(1,1)}', '/tikz/y=-2cm,shift={(1,1)}'),
    scoped.replace('shift={(1,1)}', 'x={(2cm,1cm)},shift={(1,1)}'),
    scoped.replace('shift={(1,1)}', 'rounded corners=.5cm,shift={(1,1)}'),
    scoped.replace('shift={(1,1)}', 'author clip settings,shift={(1,1)}'),
    scoped.replace('(3,3);', '+(2,2);'),
    scoped.replace('(3,3);', '(unknown);'),
    scoped.replace('(3,3);', '(4-1,3);'),
    scoped.replace('(3,3);', '(3,3) (4,4);'),
    scoped.replace('(1,1) rectangle (3,3)', '(1,1) -- (3,1) -- (2,3)'),
    scoped.replace('(1,1) rectangle (3,3)', '(1,1) -- (3,1) -- (2,3) cycle'),
    scoped.replace('(1,1) rectangle (3,3)', '(1,1) -- (3,1) -- cycle'),
    scoped.replace('(1,1) rectangle (3,3)', '(1,1) -- (3,1) -- +(0,2) -- cycle'),
    String.raw`\tikzset{every path/.style={rounded corners=.5cm}}` + scoped,
    scoped.replace(clip, String.raw`\pgfsetnonzerorule` + '\n' + clip),
  ]) {
    const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
    assert.deepEqual(scene.clips, []);
    const authoredPaths = [...scene.byLine.values()].flat().filter(({ statement, isClip }) => statement.kind === 'path' && !isClip);
    assert.deepEqual(authoredPaths.map(({ unsupportedClip }) => unsupportedClip), [false, true, false]);
  }
});

test('opaque or incomplete implicit clips close no region and do not leak out of scope', () => {
  const variants = [
    polygon.replace('-- (2,2)', String.raw`-- (2,2) \unknown`),
    polygon.replace('-- (2,2)', '-- (unbound)'),
    polygon.replace('-- (2,2)', '(2,2)'),
    polygon.replace('-- (2,2)', '-- (2,2) [rounded corners=1cm]'),
    polygon.replace('nonzero rule', 'rounded corners=1cm'),
    polygon.replace('-- (2,2)', '--'),
    String.raw`\clip (0,0) -- (2,0) .. controls (2,2) and (unbound) .. cycle;`,
  ];
  for (const clip of variants) {
    const scene = buildCanvasSceneGeometry(scopedClipSource(clip), (x) => x, (y) => y, 1);
    assert.equal(scene.hasUnsupportedClip, true, clip);
    assert.deepEqual(scene.clips, [], clip);
    assert.deepEqual(scene.paths.map(({ unsupportedClip }) => unsupportedClip), [false, true, false], clip);
  }
});

test('AK-F20_2 projects the cubic clip and owned hatch strokes using the authored basis', () => {
  const source = readFileSync(new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F20_2/figure.tex', import.meta.url), 'utf8');
  const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
  const original = scene.byLine.get(63)?.[0];
  assert.equal(original?.raw, String.raw`\clip (440,389)--(504,529) -- (604,478)
     .. controls (543,463) and (468,427) .. cycle;`);
  assert.equal(scene.clips.length, 1);
  assert.equal(scene.clips[0].d.match(/[A-Z]/g)?.join(''), 'MLLCZ');
  const actual = scene.clips[0].d.match(/[\d.]+/g)?.map(Number);
  const ideal = [440, 389, 504, 529, 604, 478, 543, 463, 468, 427, 440, 389].map((n) => n * .016);
  assert.ok(actual && actual.length === ideal.length && actual.every((n, k) => Math.abs(n - ideal[k]) < .004));
  assert.equal(scene.clips[0].id, original?.statement.id);
  const loop = scene.paths.find(({ foreachHatch }) => foreachHatch);
  assert.equal(loop?.statement.span.lineStart, 65);
  assert.deepEqual(loop?.clipIds, [scene.clips[0].id]);
  assert.equal(loop?.foreachHatch?.strokes.length, 23);
  assert.equal(loop?.foreachHatch?.stroke, 'black');
  assert.deepEqual(scene.byLine.get(71)?.[0]?.clipIds, []);

  const updated = buildCanvasSceneGeometry(source.replace('{1,...,23}', '{1,...,17}'), (x) => x, (y) => -y, 1);
  const strokes = updated.paths.find(({ foreachHatch }) => foreachHatch)?.foreachHatch?.strokes;
  assert.equal(strokes?.length, 17);
  assert.deepEqual(strokes, loop?.foreachHatch?.strokes.slice(0, 17));
  assert.deepEqual(updated.clips, scene.clips);

  const unsupported = buildCanvasSceneGeometry(source.replace('{\\i/24}', '{\\i/\\authorScale}'), (x) => x, (y) => -y, 1);
  assert.equal(unsupported.paths.some(({ foreachHatch }) => foreachHatch), false);
});

test('scalar page bounds keep all four transformed corners', () => {
  const source = String.raw`\begin{tikzpicture}[x=2cm,y=1cm,rotate=45]
    \path[use as bounding box] (0,0) rectangle (1,2);
  \end{tikzpicture}`;
  const bounds = readScalarBasisPictureBounds(source);
  assert.equal(bounds?.length, 4);
  const [a, b, c, d] = bounds!;
  assert.ok(Math.abs(a.x) < 1e-5 && Math.abs(c.x) < 1e-5);
  assert.ok(b.x < -1.4 && d.x > 1.4);
});

test('scalar projections do not publish paths under unresolved picture or scope transforms', () => {
  const clipAndStroke = String.raw`\clip (0,0) rectangle (3,3); \draw (1,1)--(2,2);`;
  for (const source of [
    String.raw`\def\myangle{90}\begin{tikzpicture}[x=.5cm,y=.5cm,rotate=\myangle] ${clipAndStroke}\end{tikzpicture}`,
    String.raw`\tikzset{moved/.style={x=2cm}}\begin{tikzpicture}[x=.5cm,y=.5cm] \begin{scope}[moved] ${clipAndStroke}\end{scope}\end{tikzpicture}`,
    String.raw`\def\myangle{90}\begin{tikzpicture}[x=.5cm,y=.5cm] \clip[rotate=\myangle] (0,0) rectangle (3,3); \draw[rotate=\myangle] (1,1)--(2,2);\end{tikzpicture}`,
    String.raw`\tikzset{moved/.style={x=2cm}}\begin{tikzpicture}[x=.5cm,y=.5cm] \clip[moved] (0,0) rectangle (3,3); \draw[moved] (1,1)--(2,2);\end{tikzpicture}`,
    String.raw`\tikzset{every path/.style={x=2cm}}\begin{tikzpicture}[x=.5cm,y=.5cm] ${clipAndStroke}\end{tikzpicture}`,
  ]) {
    const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
    assert.deepEqual(scene.paths, []);
    assert.deepEqual(scene.clips, []);
    assert.equal(scene.hasUnsupportedClip, true);
  }
  const literal = String.raw`\begin{tikzpicture}[x=.5cm,y=.5cm] \clip[rotate=90] (0,0) rectangle (3,3);\end{tikzpicture}`;
  const scene = buildCanvasSceneGeometry(literal, (x) => x, (y) => -y, 1);
  assert.equal(scene.clips[0].transform, 'matrix(0 -1 1 0 0 0)');
});

test('generated hatch strokes are bounded across the scene without publishing a partial loop', () => {
  const loop = String.raw`\foreach \i in {1,...,150} {\pgfmathsetmacro{\t}{\i/150}\draw[hair] (\t,0)--(\t,1);}`;
  const source = String.raw`\tikzset{hair/.style={draw=black,line width=.51pt}}
\begin{tikzpicture}
  \clip (0,0) rectangle (1,1);
  ${loop}
  ${loop}
\end{tikzpicture}`;
  const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
  assert.deepEqual(scene.paths.flatMap(({ foreachHatch }) => foreachHatch ? [foreachHatch.strokes.length] : []), [150]);
});

test('an explicit 3D canvas plane continues to project its own local coordinates', () => {
  const source = String.raw`\begin{tikzpicture}[x={(1cm,0cm)},y={(0cm,1cm)},z={(0.4cm,0.8cm)}]
  \begin{scope}[canvas is xz plane at y=0cm]
    \draw (0,0) -- (2,1);
  \end{scope}
  \end{tikzpicture}`;
  const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
  assert.equal(scene.paths.length, 1);
  assert.equal(scene.paths[0].d, 'M 0 0 L 2 -1');
  assert.equal(scene.paths[0].transform, 'matrix(1 0 -0.4 0.8 0 0)');
});

test('an explicitly written default basis preserves existing sketch shapes', () => {
  const source = String.raw`\begin{tikzpicture}[x=1.0cm,y=10mm]
  \draw (1,1) circle (1cm);
  \draw (1,1) -- (2,2);
  \end{tikzpicture}`;
  const scene = buildCanvasSceneGeometry(source, (x) => x, (y) => -y, 1);
  assert.equal(scene.paths.length, 2);
  assert.match(scene.paths[0].d ?? '', /A/);
  assert.equal(scene.paths[1].d, 'M 1 -1 L 2 -2');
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
