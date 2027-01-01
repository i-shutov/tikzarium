import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { StudioControlEngine } from './studioControlApi';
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
  getSteppableTikzVariables,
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

test('AK-F3_1: unbraced PGF declarations expose derived pulse positions without step actions', () => {
  const source = readFileSync(new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F3_1/figure.tex', import.meta.url), 'utf8');
  const { entries, values } = extractTikzVariables(source);
  assert.deepEqual(entries.filter(({ kind }) => kind === 'pgfmathsetmacro').map(({ name, expr }) =>
    [name, expr]), [['Pb', '\\Pa+\\Delay'], ['Pc', '\\Pb+\\Delay']]);
  assert.deepEqual([values.Pa, values.Pb, values.Pc], [2.45, 5.6, 8.75]);
  assert.deepEqual(Array.from(getSteppableTikzVariables(source, entries), ({ name }) => name), ['Pa', 'Delay']);
  const changed = upsertTikzVariable(source, 'Delay', '3.25');
  assert.ok(changed.ok);
  assert.equal(changed.nextSource, source.replace('\\def\\Delay{3.15}', '\\def\\Delay{3.25}'));
  const updated = extractTikzVariables(changed.nextSource).values;
  assert.deepEqual([updated.Pa, updated.Pb, updated.Pc], [2.45, 5.7, 8.95]);
});

test('unbraced PGF declarations in opaque contexts do not shadow indexed variables', () => {
  const source = [
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\pgfmathsetmacro{\\Radius}{1}',
    '  \\verb|\\pgfmathsetmacro\\Radius{9}|',
    '  \\iffalse \\pgfmathsetmacro\\Unused{2} \\fi',
    '  \\newcommand{\\LocalBody}{\\pgfmathsetmacro\\Unused{3}}',
    '  \\begin{scope} \\pgfmathsetmacro\\Unused{4} \\end{scope}',
    '\\end{tikzpicture}',
    '\\end{document}',
    '\\pgfmathsetmacro\\Radius{8}',
  ].join('\r\n');
  const { entries, values } = extractTikzVariables(source);
  assert.deepEqual(entries.filter(({ kind }) => kind === 'pgfmathsetmacro').map(({ name, expr }) =>
    [name, expr]), [['Radius', '1']]);
  assert.equal(values.Radius, 1);
  assert.equal(values.Unused, undefined);
  assert.ok(Array.from(getSteppableTikzVariables(source, entries)).some(({ name }) => name === 'Radius'));
});

test('AK-F3_3: step only the direct width and retain adjacent definitions and the area relation', () => {
  const source = readFileSync(new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F3_3/figure.tex', import.meta.url), 'utf8');
  const { entries, values } = extractTikzVariables(source);
  const steppable = Array.from(getSteppableTikzVariables(source, entries), ({ name }) => name).sort();
  assert.deepEqual(steppable, ['Cs', 'Ld', 'Ls']);
  assert.equal(values.La, 0.3125);

  const changed = upsertTikzVariable(source, 'Cs', '0.60');
  assert.equal(changed.ok, true);
  assert.equal(changed.nextSource, source.replace('\\def\\Cs{0.50}', '\\def\\Cs{0.60}'));
  assert.equal(extractTikzVariables(changed.nextSource).values.La, 0.375);
  assert.equal(upsertTikzVariable(changed.nextSource, 'Cs', '0.50').nextSource, source);
});

test('Existing variable updates preserve bodies, definition forms, comments and mixed line endings', () => {
  const src = '\\def\\W{ 0.50 }\\def\\Gap{.80} % сосед\r\n' +
    '\\newcommand*{\\CaptionScale}{2}\n' +
    '\\pgfmathsetmacro{\\Value}{\\W/2}\r\n';
  const width = upsertTikzVariable(src, 'W', '0.60', 'comment applies only to insertion');
  assert.equal(width.ok, true);
  assert.equal(width.nextSource, src.replace('0.50', '0.60'));
  assert.equal(upsertTikzVariable(src, 'CaptionScale', '3').nextSource, src.replace('}{2}', '}{3}'));
  assert.equal(upsertTikzVariable(src, 'Value', '\\W/3').nextSource, src.replace('\\W/2', '\\W/3'));
  assert.equal(upsertTikzVariable(src, 'W', '0.50').nextSource, src);
  const direct = getSteppableTikzVariables(src, extractTikzVariables(src).entries);
  assert.deepEqual([...direct].map(({ name }) => name).sort(), ['CaptionScale', 'Gap', 'W']);
  assert.equal(getSteppableTikzVariables(src, []).size, 0);
  const computed = extractTikzVariables(src).entries.filter(({ name }) => name === 'Value');
  assert.equal(getSteppableTikzVariables(src, computed).size, 0);
});

test('upsert rejects ungrouped compound replacements for raw TeX declarations', () => {
  const api = new StudioControlEngine();
  const call = (source: string, expr: string) => api.runJsonl(JSON.stringify({
    op: 'tikz.variables.upsert', params: { source, name: 'S', expr },
  }))[0];
  for (const declaration of [String.raw`\def\S{1}`, String.raw`\newcommand{\S}{1}`, String.raw`\newcommand\S{1}`]) {
    const source = `${declaration}\n\\pgfmathsetmacro{\\Double}{2*\\S}`;
    const compound = upsertTikzVariable(source, 'S', '2+3');
    assert.equal(compound.ok, false);
    assert.equal(compound.nextSource, source);
    assert.equal(upsertTikzVariable(source, 'S', '5').nextSource, source.replace('{1}', '{5}'));
    assert.equal(call(source, '2+3').ok, false);
    const literal = call(source, '5');
    assert.equal(literal.ok, true);
    assert.equal((literal.result as { nextSource: string }).nextSource, source.replace('{1}', '{5}'));
  }
  const evaluated = String.raw`\pgfmathsetmacro{\S}{1}`;
  assert.equal(upsertTikzVariable(evaluated, 'S', '2+3').nextSource, evaluated.replace('{1}', '{2+3}'));
});

test('Variable updates refuse duplicate, nested, conditional and unsupported declarations', () => {
  const alternatives = [
    String.raw`\def\Var{.5}\def\Var{.6}`,
    String.raw`\def\Var{.5}\renewcommand{\Var}{.6}`,
    String.raw`\def\Var{.5}\newcommand{\Parent}{\def\Var{.6}}`,
    String.raw`\begin{scope}\def\Var{.5}\end{scope}`,
    String.raw`\begingroup\def\Var{.5}\endgroup`,
    String.raw`\iftrue\def\Var{.5}\fi`,
    String.raw`$\def\Var{.5}$`,
    String.raw`\global\def\Var{.5}`,
    String.raw`\def\Var#1{#1}`,
    String.raw`\newcommand{\Var}[1]{#1}`,
    String.raw`\newcommand\Var[1]{#1}`,
    String.raw`\newcommand\Var{.5}\renewcommand\Var{.6}`,
    String.raw`\newcommand\Var{.5}\RenewExpandableDocumentCommand{\Var}{}{.8}`,
    String.raw`\newcommand\Var{.5}\DeclareExpandableDocumentCommand{\Var}{}{.8}`,
    String.raw`\string\newcommand\Var{.5}`,
    String.raw`\meaning\newcommand\Var{.5}`,
    String.raw`\newcommand\Var{.5+1}`,
    String.raw`\iffalse\newcommand\Var{.5}\fi`,
    String.raw`\def\Var{.5}\input{definitions.tex}`,
  ];
  for (const source of alternatives) {
    const updated = upsertTikzVariable(source, 'Var', '0.60');
    assert.equal(updated.ok, false, source);
    assert.equal(updated.nextSource, source);
    assert.equal(getSteppableTikzVariables(source, extractTikzVariables(source).entries).size, 0);
  }
  const source = '% \\def\\Var{9}\r\n\\verb|\\def\\Var{8}|\r\n\\def\\Var{.5} % фон';
  assert.equal(upsertTikzVariable(source, 'Var', '.6').nextSource, source.replace('{.5}', '{.6}'));
});

test('SV-008 changes the direct cavity length macro and preserves both mirrors and beam definitions', () => {
  const source = readFileSync(new URL('../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-008/figure.tex', import.meta.url), 'utf8');
  const { entries } = extractTikzVariables(source);
  const length = [...getSteppableTikzVariables(source, entries)].find(({ name }) => name === 'rmirr');
  assert.equal(length?.expr, '4.35');
  assert.equal(length?.lineNumber, 43);
  const changed = upsertTikzVariable(source, 'rmirr', '4.45');
  assert.ok(changed.ok);
  assert.equal(changed.nextSource, source.replace('\\newcommand\\rmirr{4.35}', '\\newcommand\\rmirr{4.45}'));
  assert.equal(upsertTikzVariable(changed.nextSource, 'rmirr', '4.35').nextSource, source);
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
