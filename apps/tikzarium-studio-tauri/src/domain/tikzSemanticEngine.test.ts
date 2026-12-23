import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyTikzOrthogonalAlignment,
  applyTikzRelativePositioning,
  autoConnectMissingTikzDependencies,
  bindPrimitiveParamToVariable,
  constructTikzAnglePic,
  constructTikzRelationalIntersection,
  constructTikzRelationalMidpoint,
  constructTikzRelationalPerpendicular,
  detectMissingTikzLibrariesAndPackages,
  evaluateTikzExprToCm,
  extractNamedTikzAnchors,
  extractTikzVariables,
  formatTikzCoordComponent,
  insertTikzParametricArc,
  isSafeSymbolicTikzDimension,
  upsertTikzVariable,
} from './tikzSemanticEngine';
import { generateOwnedLine, parseOwnedPrimitives } from './tikzEngine';

test('Wave E: symbolic TikZ variable extraction, safe pgfmath evaluation, and security guards', () => {
  const src = [
    '\\documentclass{standalone}',
    '\\pgfmathsetmacro{\\R}{0.80} % радиус',
    '\\def\\Scale{2}',
    '\\newcommand{\\Offset}{\\R*\\Scale + 0.4}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\pgfmathsetmacro{\\Hyp}{sqrt(3*3+4*4)}',
    '  \\pgfmathsetmacro{\\Deg}{sin(30)}',
    '\\end{tikzpicture}',
    '\\end{document}',
  ].join('\r\n');

  const { entries, values } = extractTikzVariables(src);
  assert.equal(entries.length, 5);
  assert.equal(values.R, 0.8);
  assert.equal(values.Scale, 2);
  assert.equal(values.Offset, 2.0);
  assert.equal(values.Hyp, 5);
  assert.equal(values.Deg, 0.5);

  assert.equal(evaluateTikzExprToCm('2*\\R + 5mm', values, 1), 2.1);
  assert.equal(evaluateTikzExprToCm('1/0', values, 1), null);

  assert.equal(isSafeSymbolicTikzDimension('\\R'), true);
  assert.equal(isSafeSymbolicTikzDimension('2*\\R + 0.5cm'), true);
  assert.equal(isSafeSymbolicTikzDimension('1cm] \\input{evil}'), false);
  assert.equal(isSafeSymbolicTikzDimension('\\R; \\write18{id}'), false);
  assert.equal(isSafeSymbolicTikzDimension('\\R % comment'), false);
  assert.equal(isSafeSymbolicTikzDimension('(\\R + 1'), false);

  assert.equal(formatTikzCoordComponent('\\R'), '\\R');
  assert.equal(formatTikzCoordComponent('2*\\R'), '{2*\\R}');

  const up = upsertTikzVariable(src, 'Focal', '2.5', 'фокус');
  assert.equal(up.ok, true);
  assert.ok(up.nextSource.includes('\\pgfmathsetmacro{\\Focal}{2.5}'));
  assert.ok(up.nextSource.includes('\r\n'));
});

test('Wave E: bindPrimitiveParamToVariable and positioning / orthogonal anchors', () => {
  const n1 = generateOwnedLine(1, 'node', { x: '1.00cm', y: '1.50cm', mode: 'math', content: 'A', node_id: 'A' });
  const n2 = generateOwnedLine(2, 'node', { x: '3.00cm', y: '1.50cm', mode: 'math', content: 'B', node_id: 'B' });
  const c1 = generateOwnedLine(3, 'circle', { center_x: '1.00cm', center_y: '1.50cm', radius: '0.80cm' });
  const src = `\\documentclass{standalone}\n\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\n${n1}\n${n2}\n${c1}\n\\end{tikzpicture}\n\\end{document}\n`;

  const bound = bindPrimitiveParamToVariable(src, 3, 'radius', 'R', '0.80');
  assert.equal(bound.ok, true);
  assert.ok(bound.nextSource.includes('\\pgfmathsetmacro{\\R}{0.80}'));
  assert.ok(bound.nextSource.includes('circle [radius=\\R]'));

  const rel = applyTikzRelativePositioning(bound.nextSource, [2], 1, 'right', '1.2cm');
  assert.equal(rel.ok, true);
  assert.ok(rel.nextSource.includes('\\usetikzlibrary{positioning}'));
  assert.ok(rel.nextSource.includes('right=1.2cm of A'));

  const { values } = extractTikzVariables(rel.nextSource);
  const anchors = extractNamedTikzAnchors(rel.nextSource, parseOwnedPrimitives(rel.nextSource), values);
  const bAnchor = anchors.find((a) => a.name === 'B');
  assert.ok(bAnchor);
  assert.equal(bAnchor.xCm, 2.2);
  assert.ok(anchors.some((a) => a.name === 'A.north'));

  const ortho = applyTikzOrthogonalAlignment(rel.nextSource, 3, 'A', 'B', '|-');
  assert.equal(ortho.ok, true);
  assert.ok(ortho.nextSource.includes('(A |- B)'));
});

test('Wave E: relational intersections, calc perpendicular, midpoint, angle pic, and parametric arc', () => {
  const l1 = generateOwnedLine(1, 'line', { start_x: '0.00cm', start_y: '1.00cm', end_x: '4.00cm', end_y: '1.00cm' });
  const c1 = generateOwnedLine(2, 'circle', { center_x: '2.00cm', center_y: '1.00cm', radius: '1.00cm' });
  const p1 = generateOwnedLine(3, 'node', { x: '2.50cm', y: '2.60cm', mode: 'math', content: 'P', node_id: 'P' });
  const src = `\\documentclass{standalone}\n\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\n${l1}\n${c1}\n${p1}\n\\end{tikzpicture}\n\\end{document}\n`;

  const inter = constructTikzRelationalIntersection(src, 1, 2, 'I');
  assert.equal(inter.ok, true);
  assert.ok(inter.nextSource.includes('\\usetikzlibrary{intersections}'));
  assert.ok(inter.nextSource.includes('name path=p1'));
  assert.ok(inter.nextSource.includes('name intersections={of=p1 and p2'));

  const perp = constructTikzRelationalPerpendicular(inter.nextSource, 3, 1, 'H1');
  assert.equal(perp.ok, true);
  assert.ok(perp.nextSource.includes('calc'));
  assert.ok(perp.nextSource.includes('angles'));
  assert.ok(perp.nextSource.includes('\\coordinate (H1) at ($(A1)!(P)!(B1)$);'));
  assert.ok(perp.nextSource.includes('{right angle = P--H1--B1}'));

  const mid = constructTikzRelationalMidpoint(perp.nextSource, 'A1', 'B1', '0.5', 'M1');
  assert.equal(mid.ok, true);
  assert.ok(mid.nextSource.includes('\\coordinate (M1) at ($(A1)!0.5!(B1)$);'));

  const ang = constructTikzAnglePic(mid.nextSource, 'P', 'H1', 'B1', '\\alpha', '0.5cm');
  assert.equal(ang.ok, true);
  assert.ok(ang.nextSource.includes('quotes'));
  assert.ok(ang.nextSource.includes('{angle = P--H1--B1}'));

  const arc = insertTikzParametricArc(ang.nextSource, 'M1', '0', '90', '\\R');
  assert.equal(arc.ok, true);
  assert.ok(arc.nextSource.includes('arc [start angle=0, end angle=90, radius=\\R]'));
});

test('Wave E: detects missing TikZ libraries/packages and auto-connects them in preamble', () => {
  const src = [
    '\\documentclass{standalone}',
    '\\usepackage{tikz}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\coordinate (M) at ($(A)!0.5!(B)$);',
    '  \\node[right=0.8cm of M] (N) {ok};',
    '  \\pic["$\\alpha$", draw] {angle = A--M--N};',
    '  \\path[name intersections={of=p1 and p2}];',
    '\\end{tikzpicture}',
    '\\end{document}',
  ].join('\n');

  const missing = detectMissingTikzLibrariesAndPackages(src);
  const names = missing.map((m) => m.name);
  assert.ok(names.includes('calc'));
  assert.ok(names.includes('positioning'));
  assert.ok(names.includes('angles'));
  assert.ok(names.includes('quotes'));
  assert.ok(names.includes('intersections'));

  const fixed = autoConnectMissingTikzDependencies(src);
  assert.equal(fixed.ok, true);
  assert.equal(detectMissingTikzLibrariesAndPackages(fixed.nextSource).length, 0);
});

test('Wave E: compass anchors emit anchor=north, dotted refs L1.east are valid, and compound exprs wrap in {}', () => {
  const n = generateOwnedLine(1, 'node', {
    x: '2*\\R',
    y: '1.00cm',
    mode: 'math',
    content: 'A',
    node_id: 'L1',
    anchor: 'north',
  });
  assert.ok(n.includes('[anchor=north] (L1) at ({2*\\R},1.00cm)'));

  const n2 = generateOwnedLine(2, 'node', {
    x: '1.00cm',
    y: '1.00cm',
    mode: 'math',
    content: 'B',
    anchor: 'above',
  });
  assert.ok(n2.includes('[above] at (1.00cm,1.00cm)'));

  const arrow = generateOwnedLine(3, 'arrow', {
    start_x: '0.00cm',
    start_y: '0.00cm',
    end_x: '2*\\R',
    end_y: '1.00cm',
    tip: 'Stealth',
    from_node: 'L1.east',
  });
  assert.ok(arrow.includes('(L1.east) -- ({2*\\R},1.00cm);'));

  const cubic = generateOwnedLine(4, 'cubic', {
    start_x: '0.00cm',
    start_y: '0.00cm',
    control1_x: '2*\\R',
    control1_y: '1.00cm',
    control2_x: '3.00cm',
    control2_y: '1.00cm',
    end_x: '4.00cm',
    end_y: '0.00cm',
  });
  assert.ok(cubic.includes('controls ({2*\\R},1.00cm)'));
});

test('Wave E security guards: blocks \\write18, multiline commentRu, relative_of breakout, and guards \\ifnum\\t>0', () => {
  assert.equal(isSafeSymbolicTikzDimension('\\write18{id}'), false);
  assert.equal(isSafeSymbolicTikzDimension('\\openout1{x}'), false);
  assert.equal(isSafeSymbolicTikzDimension('\\read0'), false);

  const upBad = upsertTikzVariable('\\begin{tikzpicture}\n\\end{tikzpicture}\n', 'X', '\\write18{id}', 'ok');
  assert.equal(upBad.ok, false);

  const upComment = upsertTikzVariable(
    '\\begin{tikzpicture}\n\\end{tikzpicture}\n',
    'SafeV',
    '1.2',
    'line1\n\\write18{evil}'
  );
  assert.equal(upComment.ok, true);
  assert.equal(upComment.nextSource.split('\n').length, 4);

  assert.throws(() =>
    generateOwnedLine(5, 'node', {
      x: '1.00cm',
      y: '1.00cm',
      mode: 'math',
      content: 'N',
      relative_of: 'right=0cm]\\immediate\\write18{id}\\node[x of N1',
    })
  );

  assert.equal(constructTikzRelationalMidpoint('\\begin{tikzpicture}\n\\end{tikzpicture}\n', 'A', 'B', '0.5]\\write18{id}', 'M1').ok, false);
  assert.equal(constructTikzAnglePic('\\begin{tikzpicture}\n\\end{tikzpicture}\n', 'A', 'O', 'B', '\\alpha', '0.5cm,foo=\\write18{x}').ok, false);
  assert.equal(insertTikzParametricArc('\\begin{tikzpicture}\n\\end{tikzpicture}\n', 'O', '0', '90', '1cm]\\write18{id}').ok, false);

  const l1 = generateOwnedLine(1, 'line', { start_x: '0.00cm', start_y: '0.00cm', end_x: '2.00cm', end_y: '0.00cm' });
  const l2 = generateOwnedLine(2, 'line', { start_x: '0.00cm', start_y: '1.00cm', end_x: '2.00cm', end_y: '1.00cm' });
  const inter = constructTikzRelationalIntersection(`\\begin{tikzpicture}\n${l1}\n${l2}\n\\end{tikzpicture}\n`, 1, 2, 'I');
  assert.equal(inter.ok, true);
  assert.ok(inter.nextSource.includes('\\ifnum\\t>0'));
});
