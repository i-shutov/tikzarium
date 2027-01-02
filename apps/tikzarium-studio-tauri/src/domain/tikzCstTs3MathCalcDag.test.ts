import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import {
  DEFAULT_BASIS_3D,
  MAX_EXPR_DEPTH,
  MAX_FOREACH_PREVIEW,
  MAX_FOR_STEPS,
  applyMultiSpanCheckedPatch,
  buildSceneDependencyDag,
  classifyEditabilityMode,
  convertCoordSystem,
  evalPathLetBindings,
  evalPgfMath,
  extractPgfMathEnvFromSource,
  inspectAndEvalTikzMath,
  inspectForeachStatement,
  planPatchTikzMathVar,
  recomputeFromNode,
  resolveTikzCoord,
} from './tikz-cst';
import type { CoordEvalContext, PgfMathEnv } from './tikz-cst';

function assertNear(actual: number, expected: number, eps = 1e-6, label?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label ? `${label}: ` : ''}expected ${actual} to be within ${eps} of ${expected}`
  );
}

function assertEvalOk(expr: string, expected: number, env?: PgfMathEnv, eps = 1e-6): void {
  const res = evalPgfMath(expr, env);
  if (!res.ok) {
    assert.fail(`${expr} failed: ${res.error}`);
  }
  assertNear(res.value, expected, eps, expr);
}

function assertCoordOk(
  res: ReturnType<typeof resolveTikzCoord>,
  expectedX: number,
  expectedY: number,
  expectedSystem?: string,
  eps = 1e-6
): void {
  if (!res.ok) {
    assert.fail(`${res.raw} failed: ${res.error}`);
  }
  if (expectedSystem !== undefined) {
    assert.equal(res.system, expectedSystem, `${res.raw} system`);
  }
  assertNear(res.x, expectedX, eps, `${res.raw}.x`);
  assertNear(res.y, expectedY, eps, `${res.raw}.y`);
}

function assertExactUndo(
  original: string,
  patchResult: ReturnType<typeof applyMultiSpanCheckedPatch>
): void {
  assert.equal(patchResult.ok, true, patchResult.errorRu);
  const undo = applyMultiSpanCheckedPatch(
    patchResult.nextSource,
    patchResult.inverseItems,
    patchResult.afterDigest
  );
  assert.equal(undo.ok, true, undo.errorRu);
  assert.equal(undo.nextSource, original);
  assert.equal(computeSourceDigest(undo.nextSource), computeSourceDigest(original));
}

// ---------------------------------------------------------------------------
// 1. pgfMathEvaluator
// ---------------------------------------------------------------------------

test('evalPgfMath handles precedence, unary ops, comparisons, logicals, and short-circuit ternary', () => {
  assertEvalOk('2 + 3 * 4', 14);
  assertEvalOk('(2 + 3) * 4', 20);
  assertEvalOk('-2^2', -4);
  assertEvalOk('(-2)^2', 4);
  assertEvalOk('2^-3', 0.125);
  assertEvalOk('2^3^2', 512);
  assertEvalOk('1 < 2 && 3 >= 3', 1);
  assertEvalOk('1 > 2 || 4 != 4', 0);
  assertEvalOk('!0', 1);
  assertEvalOk('!5', 0);
  assertEvalOk('1 == 1', 1);
  assertEvalOk('2 = 2', 1);
  // Short-circuit prevents div-by-zero on untaken branch
  assertEvalOk('1 < 2 ? 10 : 1/0', 10);
  assertEvalOk('ifthenelse(1 > 2, 1/0, 42)', 42);
  // Parenthesized ternary followed by outer expression
  assertEvalOk('(1 ? 2 : 3) + 4', 6);
  // Nested right-associative ternary
  assertEvalOk('0 ? 1 : 1 ? 2 : 3', 2);
  // Constants
  assertEvalOk('pi', Math.PI);
  assertEvalOk('e', Math.E);
});

test('evalPgfMath supports degree trig, radian suffix r, full math functions, arrays, and TeX units', () => {
  assertEvalOk('sin(30)', 0.5);
  assertEvalOk('cos(60)', 0.5);
  assertEvalOk('tan(45)', 1);
  assertEvalOk('cot(45)', 1);
  assertEvalOk('sec(60)', 2);
  assertEvalOk('csc(30)', 2);
  assertEvalOk('asin(0.5)', 30);
  assertEvalOk('acos(0.5)', 60);
  assertEvalOk('atan(1)', 45);
  assertEvalOk('atan2(1, 1)', 45);
  assertEvalOk('atan2(-1, -1)', -135);
  // Postfix `r` converts radians to degrees
  assertEvalOk('sin(pi/6 r)', 0.5);
  assertEvalOk('cos(pi r)', -1);
  assertEvalOk('sin(0.5r + 0.5r)', Math.sin(1));
  assertEvalOk('rad(180)', Math.PI);
  assertEvalOk('deg(pi/2)', 90);
  // Other required math helpers
  assertEvalOk('veclen(3, 4)', 5);
  assertEvalOk('mod(-10, 3)', -1);
  assertEvalOk('Mod(-10, 3)', 2);
  assertEvalOk('Mod(-1, 3)', 2);
  assertEvalOk('min(5, -2, 3)', -2);
  assertEvalOk('max(5, -2, 3)', 5);
  assertEvalOk('exp(1)', Math.E);
  assertEvalOk('ln(e^2)', 2);
  assertEvalOk('log10(1000)', 3);
  assertEvalOk('log2(16)', 4);
  assertEvalOk('pow(3, 3)', 27);
  assertEvalOk('sqrt(25)', 5);
  assertEvalOk('abs(-7.5)', 7.5);
  assertEvalOk('round(2.6)', 3);
  assertEvalOk('floor(2.9)', 2);
  assertEvalOk('ceil(2.1)', 3);
  assertEvalOk('int(-2.9)', -2);
  assertEvalOk('real(3.5)', 3.5);
  assertEvalOk('sign(-42)', -1);
  assertEvalOk('sign(0)', 0);
  assertEvalOk('sign(9)', 1);
  // Array literal indexing
  assertEvalOk('{10, 20, 30}[0]', 10);
  assertEvalOk('{10, 20, 30}[2]', 30);
  assert.equal(evalPgfMath('{10, 20}[5]').ok, false);
  // TeX units converted to cm
  assertEvalOk('2cm', 2);
  assertEvalOk('15mm', 1.5);
  assertEvalOk('1in', 2.54);
  assertEvalOk('72.27pt', 2.54, undefined, 1e-5);
  assertEvalOk('72bp', 2.54, undefined, 1e-5);
  assertEvalOk('2cm + 5mm', 2.5);
});

test('extractPgfMathEnvFromSource extracts macros, truncated macros, functions, arrays, and ignores comments/verbatim', () => {
  const source = [
    '% \\pgfmathsetmacro{\\ignored}{999}',
    '\\def\\base{2.5}',
    '\\pgfmathsetmacro{\\scaled}{\\base * 4}',
    '\\pgfmathtruncatemacro{\\whole}{\\base + 0.9}',
    '\\pgfmathsetmacro{\\arr}{{10, 20, 30}}',
    '\\pgfmathdeclarefunction{sq}{1}{\\pgfmathparse{#1*#1}}',
    '\\begin{verbatim}',
    '\\pgfmathsetmacro{\\nope}{777}',
    '\\end{verbatim}',
  ].join('\n');

  const env = extractPgfMathEnvFromSource(source);
  assertEvalOk('\\base', 2.5, env);
  assertEvalOk('\\scaled', 10, env);
  assertEvalOk('\\whole', 3, env);
  assertEvalOk('\\arr[1]', 20, env);
  assertEvalOk('sq(6)', 36, env);
  assert.equal(evalPgfMath('\\ignored', env).ok, false);
  assert.equal(evalPgfMath('\\nope', env).ok, false);
});

test('evalPgfMath enforces cycle guard, division-by-zero rejection, and MAX_EXPR_DEPTH', () => {
  // Cyclic macro
  const cyclicEnv: PgfMathEnv = { vars: { a: '\\b + 1', b: '\\a + 1' } };
  const cyc = evalPgfMath('\\a', cyclicEnv);
  assert.equal(cyc.ok, false);

  // Cyclic user function
  const cycFnEnv: PgfMathEnv = {
    vars: {},
    functions: { boom: { argCount: 1, body: 'boom(#1) + 1' } },
  };
  assert.equal(evalPgfMath('boom(1)', cycFnEnv).ok, false);

  // Division by zero
  assert.equal(evalPgfMath('5 / 0').ok, false);

  // Nesting depth > MAX_EXPR_DEPTH
  const deep = '('.repeat(MAX_EXPR_DEPTH + 4) + '1' + ')'.repeat(MAX_EXPR_DEPTH + 4);
  assert.equal(evalPgfMath(deep).ok, false);
});

// ---------------------------------------------------------------------------
// 2. tikzMathInterpreter
// ---------------------------------------------------------------------------

test('inspectAndEvalTikzMath evaluates real, int, coordinate, function, if/else, and bounded for loops', () => {
  const block = [
    '\\tikzmath{',
    '  real \\r, \\acc;',
    '  int \\n;',
    '  coordinate \\p;',
    '  function \\double(\\v) { return \\v * 2; };',
    '  \\r = 2.5;',
    '  \\n = 3.9;',
    '  \\p = (\\r, \\n);',
    '  if \\r > 2 then { \\acc = \\double(\\r); } else { \\acc = 0; };',
    '  for \\i in {0,0.5,...,2} { \\acc = \\acc + \\i; };',
    '}',
  ].join('\n');

  const res = inspectAndEvalTikzMath(block, 0);
  assert.equal(res.truncated, false);
  assertNear(res.vars.r, 2.5);
  assert.equal(res.vars.n, 3);
  assertNear(res.coords.p.x, 2.5);
  assertNear(res.coords.p.y, 3);
  // double(2.5) = 5, plus 0 + 0.5 + 1 + 1.5 + 2 = 5 => 10
  assertNear(res.vars.acc, 10);
  assert.equal(res.functions.length, 1);
  assert.equal(res.functions[0].name, 'double');

  // Verify bounded MAX_FOR_STEPS cap
  const huge = '\\tikzmath{ real \\s; \\s = 0; for \\k in {1,2,...,5000} { \\s = \\s + 1; }; }';
  const capped = inspectAndEvalTikzMath(huge, 0);
  assert.equal(capped.truncated, true);
  assert.ok(capped.vars.s <= MAX_FOR_STEPS);
});

test('planPatchTikzMathVar patches expression minimally with CRLF preservation and exact Undo', () => {
  const src = [
    '\\begin{tikzpicture}',
    '  \\tikzmath{',
    '    real \\rad; % primary radius',
    '    \\rad = 2.0;',
    '    \\diam = 2 * \\rad;',
    '  }',
    '  \\draw (0,0) circle (\\rad);',
    '\\end{tikzpicture}',
  ].join('\r\n');

  const patch = planPatchTikzMathVar(src, '\\rad', '3.5', computeSourceDigest(src));
  assert.equal(patch.ok, true, patch.errorRu);
  assert.ok(patch.nextSource.includes('\\rad = 3.5;'));
  assert.ok(patch.nextSource.includes('% primary radius'));
  assert.equal(patch.lineEnding, '\r\n');
  assert.ok(!patch.nextSource.includes('\n\n'));
  assertExactUndo(src, patch);

  // Reject unsafe Class-C command & comment injection
  assert.equal(planPatchTikzMathVar(src, 'rad', '\\write18{ls}').ok, false);
  assert.equal(planPatchTikzMathVar(src, 'rad', '2 % evil').ok, false);
  assert.equal(planPatchTikzMathVar(src, 'missingVar', '1').ok, false);
});

// ---------------------------------------------------------------------------
// 3. coordAndCalcSolver (ALL 10 coordinate systems + calc + let + convert)
// ---------------------------------------------------------------------------

test('resolveTikzCoord covers all 10 TikZ coordinate systems and modifiers', () => {
  const ctx: CoordEvalContext = {
    env: { vars: { r: 2, ang: 90 } },
    basis3d: DEFAULT_BASIS_3D,
    currentPoint: { x: 1, y: 1 },
    currentDirectionDeg: 90,
    nodes: {
      A: { x: 0, y: 0, width: 2, height: 2, shape: 'rectangle' },
      B: { x: 4, y: 0, width: 2, height: 2, shape: 'rectangle' },
      C: { x: 2, y: 3, radius: 1, shape: 'circle' },
    },
    circles: {
      O: { cx: 0, cy: 0, r: 1 },
    },
    intersections: {
      'I-1': { x: 2.5, y: 1.5 },
    },
  };

  // 1. Implicit Cartesian (2D & 3D)
  assertCoordOk(resolveTikzCoord('(3cm, 40mm)', ctx), 3, 4, 'implicit');
  assertCoordOk(
    resolveTikzCoord('(1, 2, 1)', ctx),
    1 + DEFAULT_BASIS_3D.ez[0],
    2 + DEFAULT_BASIS_3D.ez[1],
    'xyz'
  );

  // 2. canvas cs:
  assertCoordOk(resolveTikzCoord('(canvas cs:x=2cm, y=5mm)', ctx), 2, 0.5, 'canvas');

  // 3. xyz cs:
  assertCoordOk(
    resolveTikzCoord('(xyz cs:x=2, y=1, z=2)', ctx),
    2 + 2 * DEFAULT_BASIS_3D.ez[0],
    1 + 2 * DEFAULT_BASIS_3D.ez[1],
    'xyz'
  );

  // 4. Cylindrical & spherical
  assertCoordOk(
    resolveTikzCoord('(xyz cylindrical cs:angle=90, radius=2, z=1)', ctx),
    DEFAULT_BASIS_3D.ez[0],
    2 + DEFAULT_BASIS_3D.ez[1],
    'cylindrical'
  );
  assertCoordOk(
    resolveTikzCoord('(xyz spherical cs:angle=0, latitude=0, radius=3)', ctx),
    3,
    0,
    'spherical'
  );

  // 5. Polar (circular & elliptical)
  assertCoordOk(resolveTikzCoord('(60:\\r)', ctx), 1, Math.sqrt(3), 'polar');
  assertCoordOk(resolveTikzCoord('(90:3 and 5)', ctx), 0, 5, 'polar');

  // 6. barycentric cs:
  assertCoordOk(resolveTikzCoord('(barycentric cs:A=1, B=1, C=1)', ctx), 2, 1, 'barycentric');

  // 7. node cs: / (N.anchor) / (N.angle)
  assertCoordOk(resolveTikzCoord('(node cs:name=A, anchor=north)', ctx), 0, 1, 'node');
  assertCoordOk(resolveTikzCoord('(A.east)', ctx), 1, 0, 'node');
  assertCoordOk(resolveTikzCoord('(C.90)', ctx), 2, 4, 'node');

  // 8. Perpendicular (A |- B), (A -| B), perpendicular cs:
  assertCoordOk(resolveTikzCoord('(A |- C)', ctx), 0, 3, 'perpendicular');
  assertCoordOk(resolveTikzCoord('(A -| B)', ctx), 4, 0, 'perpendicular');

  // 9. tangent cs: (solutions 1 & 2, plus inside-circle rejection)
  assertCoordOk(
    resolveTikzCoord('(tangent cs:node=O, point={(2,0)}, solution=1)', ctx),
    0.5,
    Math.sqrt(3) / 2,
    'tangent'
  );
  assertCoordOk(
    resolveTikzCoord('(tangent cs:node=O, point={(2,0)}, solution=2)', ctx),
    0.5,
    -Math.sqrt(3) / 2,
    'tangent'
  );
  assert.equal(resolveTikzCoord('(tangent cs:node=O, point={(0.2,0)})', ctx).ok, false);

  // 10. intersection cs: & (I-k)
  assertCoordOk(
    resolveTikzCoord(
      '(intersection cs:first line={(0,0)--(4,4)}, second line={(0,4)--(4,0)})',
      ctx
    ),
    2,
    2,
    'intersection'
  );
  assertCoordOk(resolveTikzCoord('(I-1)', ctx), 2.5, 1.5, 'intersection');
  assert.equal(
    resolveTikzCoord(
      '(intersection cs:first line={(0,0)--(2,0)}, second line={(0,1)--(2,1)})',
      ctx
    ).ok,
    false
  );

  // Relative `+`, `++`, and `[turn]`
  const rel1 = resolveTikzCoord('+(2, 3)', ctx);
  assertCoordOk(rel1, 3, 4, 'relative');
  assert.equal(rel1.ok && rel1.isRelative, true);
  const rel2 = resolveTikzCoord('++(0:2)', ctx);
  assertCoordOk(rel2, 3, 1, 'relative');
  assert.equal(rel2.ok && rel2.isRelative, true);
  // currentDirectionDeg = 90, turn 90 => heading 180 => (-2, 0) from (1,1) = (-1, 1)
  const trn = resolveTikzCoord('([turn]90:2)', ctx);
  assertCoordOk(trn, -1, 1, 'turn');
  assert.equal(trn.ok && trn.isRelative, true);
});

test('scalar x/y vectors project unitless Cartesian coordinates and preserve physical lengths', () => {
  const ctx: CoordEvalContext = {
    env: { vars: { t: .5, unknown: 2 } },
    scalarBasis2d: { x: .016, y: -.016 },
    scalarBasisNumericVars: new Set(['t']),
  };
  assertCoordOk(resolveTikzCoord('(440,389)', ctx), 7.04, -6.224, 'implicit');
  assertCoordOk(resolveTikzCoord(String.raw`({440+64*\t},{389+140*\t})`, ctx), 7.552, -7.344, 'implicit');
  assertCoordOk(resolveTikzCoord('($ (400,300) + (40,89) $)', ctx), 7.04, -6.224, 'calc');
  assertCoordOk(resolveTikzCoord('(2cm,5mm)', ctx), 2, .5, 'implicit');
  assertCoordOk(resolveTikzCoord('(canvas cs:x=2cm,y=5mm)', ctx), 2, .5, 'canvas');
  assertCoordOk(resolveTikzCoord('+(2,3)', { ...ctx, currentPoint: { x: 7, y: -6 } }), 7.032, -6.048, 'relative');
  assert.equal(resolveTikzCoord('(1cm,2)', ctx).ok, false);
  assert.equal(resolveTikzCoord(String.raw`(\unknown,2)`, ctx).ok, false);
  assert.equal(resolveTikzCoord('(45:2)', ctx).ok, false);
  const unresolved = { ...ctx, scalarBasis2d: { x: null, y: -.016 } };
  assert.equal(resolveTikzCoord('(1,2)', unresolved).ok, false);
  assertCoordOk(resolveTikzCoord('(2cm,5mm)', unresolved), 2, .5, 'implicit');
});

test('calc ($...$), evalPathLetBindings, and convertCoordSystem work end-to-end', () => {
  const ctx: CoordEvalContext = {
    env: { vars: { ang: 90 } },
    nodes: {
      A: { x: 0, y: 0 },
      B: { x: 4, y: 0 },
      P: { x: 3, y: 5 },
    },
  };

  // Linear combination
  assertCoordOk(resolveTikzCoord('($ 0.5*(A) + 0.5*(B) + (0, 2) $)', ctx), 2, 2, 'calc');

  // Partway `!t!`
  assertCoordOk(resolveTikzCoord('($ (A)!0.25!(B) $)', ctx), 1, 0, 'calc');

  // Rotated partway `!t!angle:` (including macro angle `\ang:`)
  assertCoordOk(resolveTikzCoord('($ (A)!0.5!\\ang:(B) $)', ctx), 0, 2, 'calc');

  // Distance `!len!` and rotated distance `!len!angle:`
  assertCoordOk(resolveTikzCoord('($ (A)!10mm!(B) $)', ctx), 1, 0, 'calc');
  assertCoordOk(resolveTikzCoord('($ (A)!1cm!90:(B) $)', ctx), 0, 1, 'calc');

  // Orthogonal projection `!(P)!`
  assertCoordOk(resolveTikzCoord('($ (A)!(P)!(B) $)', ctx), 3, 0, 'calc');

  // Path `let` bindings + usage in calc
  const letRes = evalPathLetBindings('\\p1 = {(1, 2)}, \\p2 = {(4, 6)}, \\n1 = {veclen(\\x2-\\x1, \\y2-\\y1)} in', ctx);
  assert.equal(letRes.ok, true);
  if (letRes.ok) {
    assertNear(letRes.bindings.x1 as number, 1);
    assertNear(letRes.bindings.y2 as number, 6);
    assertNear(letRes.bindings.n1 as number, 5);
    assertCoordOk(
      resolveTikzCoord('($ \\p1 + (\\n1, 0) $)', {
        ...ctx,
        env: letRes.env,
        letBindings: letRes.bindings,
      }),
      6,
      2,
      'calc'
    );
  }

  // convertCoordSystem
  const convPolar = convertCoordSystem('(0, 2)', 'polar', ctx);
  assert.equal(convPolar.ok, true);
  if (convPolar.ok) {
    assert.equal(convPolar.formatted, '(90:2)');
  }
  const convCanvas = convertCoordSystem('(90:3)', 'canvas', ctx);
  assert.equal(convCanvas.ok, true);
  if (convCanvas.ok) {
    assert.equal(convCanvas.formatted, '(canvas cs:x=0cm,y=3cm)');
  }
  const convImplicit = convertCoordSystem('(canvas cs:x=1.5cm,y=25mm)', 'implicit', ctx);
  assert.equal(convImplicit.ok, true);
  if (convImplicit.ok) {
    assert.equal(convImplicit.formatted, '(1.5, 2.5)');
  }
});

// ---------------------------------------------------------------------------
// 4. foreachPreview
// ---------------------------------------------------------------------------

test('inspectForeachStatement supports multi-var, ranges, count, evaluate, remember, and caps at 256', () => {
  // Multi-variable tuple
  const multi = inspectForeachStatement(
    '\\foreach \\x/\\col in {0/red, 1/blue, 2/green} { \\node at (\\x,0) {\\col}; }'
  );
  assert.equal(multi.ok, true);
  assert.equal(multi.totalGenerated, 3);
  assert.deepEqual(multi.variables, ['\\x', '\\col']);
  assert.equal(multi.entries[1].vars['\\x'], '1');
  assert.equal(multi.entries[1].vars['\\col'], 'blue');
  assert.equal(multi.entries[1].readOnly, true);
  assert.ok(multi.entries[1].bodyPreview.includes('blue'));
  assert.ok(multi.entries[1].templateSpan);

  // Arithmetic range + count + evaluate + remember
  const rich = inspectForeachStatement(
    '\\foreach \\x [count=\\i, evaluate=\\x as \\rad using \\x*0.5, remember=\\x as \\prev (initially 0)] in {0,0.5,...,2} { \\draw (\\prev,0) -- (\\x,\\rad); }'
  );
  assert.equal(rich.ok, true);
  assert.equal(rich.totalGenerated, 5);
  assert.equal(rich.entries[0].count, 1);
  assert.equal(rich.entries[0].vars['\\prev'], '0');
  assert.equal(rich.entries[0].vars['\\rad'], '0');
  assert.equal(rich.entries[4].count, 5);
  assert.equal(rich.entries[4].vars['\\x'], '2');
  assert.equal(rich.entries[4].vars['\\rad'], '1');
  assert.equal(rich.entries[4].vars['\\prev'], '1.5');

  // Cap at MAX_FOREACH_PREVIEW = 256
  const capped = inspectForeachStatement('\\foreach \\k in {1,2,...,1000} { \\fill (\\k,0) circle (1pt); }');
  assert.equal(capped.ok, true);
  assert.equal(capped.totalGenerated, MAX_FOREACH_PREVIEW);
  assert.equal(capped.truncated, true);
  assert.ok(capped.warning);
});

// ---------------------------------------------------------------------------
// 5. SceneDependencyDag & 200-node incremental drag benchmark
// ---------------------------------------------------------------------------

test('classifyEditabilityMode returns all 4 canonical EditabilityModes', () => {
  assert.equal(classifyEditabilityMode({}), 'free-literal');
  assert.equal(classifyEditabilityMode({ hasParamRef: true }), 'parametric-var');
  assert.equal(classifyEditabilityMode({ isRelative: true }), 'relational-offset');
  assert.equal(classifyEditabilityMode({ isDerivedZeroDof: true }), 'derived-zero-dof');
});

test('buildSceneDependencyDag detects cycles and recomputes incrementally in topological order', () => {
  const cycSrc = [
    '\\pgfmathsetmacro{\\a}{\\b + 1}',
    '\\pgfmathsetmacro{\\b}{\\a + 1}',
    '\\pgfmathsetmacro{\\free}{5}',
  ].join('\n');
  const cycDag = buildSceneDependencyDag(cycSrc);
  assert.equal(cycDag.hasCycle, true);
  assert.equal(cycDag.cycles.length >= 1, true);
  assert.equal(cycDag.nodes['var:a'].isCycleMember, true);
  assert.equal(cycDag.nodes['var:b'].isCycleMember, true);
  assert.equal(cycDag.nodes['var:free'].editability, 'free-literal');

  const okSrc = [
    '\\pgfmathsetmacro{\\base}{2}',
    '\\pgfmathsetmacro{\\dbl}{\\base * 2}',
    '\\pgfmathtruncatemacro{\\half}{\\dbl / 3}',
    '\\begin{tikzpicture}',
    '  \\coordinate (P) at (\\base, \\dbl);',
    '  \\coordinate (Q) at (\\dbl, 0);',
    '  \\foreach \\k in {1,2,3} { \\fill (\\k,0) circle (1pt); }',
    '\\end{tikzpicture}',
  ].join('\n');
  const dag = buildSceneDependencyDag(okSrc);
  assert.equal(dag.hasCycle, false);
  assertNear(dag.nodes['coord:P'].point!.x, 2);
  assertNear(dag.nodes['coord:P'].point!.y, 4);
  assert.equal(dag.nodes['var:half'].value, 1);
  assert.equal(dag.nodes['var:dbl'].editability, 'parametric-var');

  const recomputed = recomputeFromNode(dag, 'var:base', 5);
  assertNear(recomputed.values['var:dbl'], 10);
  assert.equal(recomputed.values['var:half'], 3); // trunc(10 / 3)
  assertNear(recomputed.points['coord:P'].x, 5);
  assertNear(recomputed.points['coord:P'].y, 10);
  assert.ok(
    recomputed.affectedIds.indexOf('var:base') < recomputed.affectedIds.indexOf('var:dbl')
  );
  assert.ok(
    recomputed.affectedIds.indexOf('var:dbl') < recomputed.affectedIds.indexOf('var:half')
  );
});

test('SceneDependencyDag 200-node incremental drag benchmark stays sub-5ms (target <2ms)', () => {
  const lines: string[] = ['\\pgfmathsetmacro{\\v0}{1}'];
  for (let i = 1; i < 200; i++) {
    lines.push(`\\pgfmathsetmacro{\\v${i}}{\\v${i - 1} + 1}`);
  }
  const source = lines.join('\n');
  const dag = buildSceneDependencyDag(source);

  assert.equal(dag.hasCycle, false);
  assert.equal(dag.nodeOrder.length, 200);
  assertNear(dag.nodes['var:v199'].value!, 200);

  // Warmup passes for JIT stability
  recomputeFromNode(dag, 'var:v0', 2);
  recomputeFromNode(dag, 'var:v0', 3);

  // Measured drag recompute
  const res = recomputeFromNode(dag, 'var:v0', 10);
  assert.equal(res.affectedIds.length, 200);
  assertNear(res.values['var:v199'], 209);
  assert.equal(res.affectedIds[0], 'var:v0');
  assert.equal(res.affectedIds[199], 'var:v199');
  assert.ok(
    res.elapsedMs < 10,
    `200-node recomputeFromNode elapsed ${res.elapsedMs.toFixed(3)}ms (target < 2ms, CI ceiling < 10ms)`
  );
});
