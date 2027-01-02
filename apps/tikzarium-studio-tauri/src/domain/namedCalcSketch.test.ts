import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCanvasSceneGeometry } from '../components/canvas/canvasSceneGeometry';

const a = '\\coordinate (A) at (0,0);';
const b = '\\coordinate (B-1) at (4cm,0cm);';
const line = '\\draw[blue,thick] (0,1) -- ($(A)!0.25!(B-1)$);';

function picture(...statements: string[]) {
  return ['\\begin{tikzpicture}', ...statements, '\\end{tikzpicture}'].join('\r\n');
}

function sketch(source: string) {
  return buildCanvasSceneGeometry(source, (x) => x, (y) => y, 1);
}

test('Sketch draws the named calc endpoint, keeps clipping, and uses the same item for byLine', () => {
  const clip = '\\clip (-1,-1) rectangle (5,5);';
  const source = [
    '\\documentclass[tikz,border=4pt]{standalone}', '% Кривые 🌿', '\\usetikzlibrary{calc}', '\\begin{document}',
    picture(clip, a, b, line), '\\end{document}',
  ].join('\r\n');
  const scene = sketch(source);
  assert.equal(scene.paths.length, 1);
  const [path] = scene.paths;
  assert.equal(path.d, 'M 0 1 L 1 0');
  assert.equal(scene.byLine.get(path.statement.span.lineStart)?.[0], path);
  assert.equal(scene.clips.length, 1);
  assert.deepEqual(path.clipIds, [scene.clips[0].id]);
  assert.equal(sketch(source.replace('!0.25!', '!0.75!')).paths[0].d, 'M 0 1 L 3 0');
  assert.equal(sketch(source.replaceAll('(A)', '(plot)').replaceAll('(B-1)', '(let)')).paths[0].d, path.d);
});

test('Sketch leaves unsound named calc geometry unresolved', () => {
  const unsupported = [
    picture(a, line, b),
    picture(a, b, '\\coordinate (A) at (2,1);', line),
    picture(a, b, line, '\\coordinate (A) at (2,1);'),
    picture(a, b, '\\draw (1,1) coordinate (A) -- (2,1);', line),
    picture(a, b, '\\path (8,0) [local bounding box=A] -- (10,0) -- (10,2);', line),
    picture(a.replace('(0,0)', '+(0,0)'), b, line),
    picture(a.replace('(0,0)', '(0,\\authorY)'), b, line),
    picture(a.replace('\\coordinate', '\\coordinate[xshift=1cm]'), b, line),
    picture(a, '\\begin{scope}[xshift=1cm]', b, '\\end{scope}', line),
    picture(a, b, '\\begin{scope}[xshift=1cm]', line, '\\end{scope}'),
    picture(a, b, line.replace('[blue,thick]', '[xshift=1cm]')),
    picture(a, b, line.replace('(A)!', '(A.center)!')),
    picture(a, b, line.replace('!0.25!', '!1/4!')),
    picture(a, b, line.replace('$(A)', '$(unknown)')),
    ['\\tikzset{every coordinate/.style={xshift=1cm}}', picture(a, b, line)].join('\n'),
    ['\\let\\coordinate\\node', picture(a, b, line)].join('\n'),
    picture(a, '\\authorMacro', b, line),
    picture(a, b) + '\n' + picture(line),
  ];
  for (const source of unsupported) {
    const path = sketch(source).paths.find(({ raw }) => raw.includes('($'));
    assert.ok(path, source);
    assert.equal(path.d, 'M 0 1', source);
  }
  const nonDefaultBasis = sketch(picture(a, b, line).replace('\\begin{tikzpicture}', '\\begin{tikzpicture}[x=2cm]'));
  assert.equal(nonDefaultBasis.paths.length, 0);
  assert.ok([...nonDefaultBasis.byLine.values()].flat().some(({ raw, d }) => raw === line && d === undefined));
});
