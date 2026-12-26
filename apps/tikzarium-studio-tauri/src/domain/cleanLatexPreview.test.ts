import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findMatchingCleanSelection,
  formatLatexForCanvasSketch,
} from './cleanLatexPreview';
import { parseScenePackageObjects } from './packageCanvasSemantics';
import { parseScenePrimitives, parseTikzCst } from './tikz-cst';

test('formatLatexForCanvasSketch formats optics node label accurately', () => {
  assert.equal(
    formatLatexForCanvasSketch('$F_1 (f = 20\\,\\text{мм})$'),
    'F₁ (f = 20 мм)'
  );
});

test('formatLatexForCanvasSketch handles Greek letters, operators, arrows and spacing', () => {
  assert.equal(
    formatLatexForCanvasSketch('$\\alpha + \\beta \\le \\Omega \\cdot \\gamma$'),
    'α + β ≤ Ω · γ'
  );
  assert.equal(
    formatLatexForCanvasSketch('$A \\to B \\leftrightarrow C \\neq D \\approx E \\equiv F$'),
    'A → B ↔ C ≠ D ≈ E ≡ F'
  );
  assert.equal(
    formatLatexForCanvasSketch('$\\pm 5\\times 10^{-3}\\,\\text{м}\\mp 1\\!\\;\\text{с}~\\infty$'),
    '± 5× 10⁻³ м∓ 1 с\u00A0∞'
  );
  assert.equal(
    formatLatexForCanvasSketch('$\\partial u \\nabla \\theta = 45^\\circ = 45\\degree, 50\\%$'),
    '∂ u ∇ θ = 45° = 45°, 50%'
  );
  assert.equal(
    formatLatexForCanvasSketch('$\\vec{F} = m\\vec{a}$'),
    'F\u20D7 = ma\u20D7'
  );
  assert.equal(
    formatLatexForCanvasSketch('$\\geq \\leq \\rightarrow \\leftarrow$'),
    '≥ ≤ → ←'
  );
});

test('formatLatexForCanvasSketch handles nested wrapper commands and fractions', () => {
  assert.equal(
    formatLatexForCanvasSketch('$\\mathbf{\\text{Сила } \\mathrm{F}_{\\text{max}}}$'),
    'Сила Fₘₐₓ'
  );
  assert.equal(
    formatLatexForCanvasSketch('$F_{\\text{eff}}$'),
    'F_(eff)'
  );
  assert.equal(
    formatLatexForCanvasSketch('$\\operatorname{sin}(\\varphi) = \\frac{1}{2}$'),
    'sin(φ) = 1/2'
  );
  assert.equal(
    formatLatexForCanvasSketch('$\\frac{a+b}{c-d} + x^2 + y_n + F_y$'),
    '(a+b)/(c-d) + x² + yₙ + F_y'
  );
});

test('formatLatexForCanvasSketch preserves plain text and mixed inline math', () => {
  assert.equal(formatLatexForCanvasSketch('Линза L'), 'Линза L');
  assert.equal(formatLatexForCanvasSketch('Точка $F_1$ (фокус)'), 'Точка F₁ (фокус)');
  assert.equal(formatLatexForCanvasSketch('Цена: 100\\$'), 'Цена: 100$');
  assert.equal(formatLatexForCanvasSketch(''), '');
  assert.equal(formatLatexForCanvasSketch('   '), '');
});

test('formatLatexForCanvasSketch never crashes on unmatched braces or stray syntax', () => {
  assert.doesNotThrow(() => formatLatexForCanvasSketch('$\\text{незакрыто'));
  assert.doesNotThrow(() => formatLatexForCanvasSketch('a}b{c\\'));
  assert.doesNotThrow(() => formatLatexForCanvasSketch('x_'));
  assert.doesNotThrow(() => formatLatexForCanvasSketch('x^'));
  assert.doesNotThrow(() => formatLatexForCanvasSketch('{{{{{{{{{{{{{{{{{{{{x}}}}}}}}}}}}}}}}}}}}'));
  assert.equal(formatLatexForCanvasSketch('$\\text{незакрыто'), 'незакрыто');
});

test('findMatchingCleanSelection resolves clean TikZ with Cyrillic & CRLF by line, statementId, and packageObjectId', () => {
  const source = [
    '\\documentclass{standalone}',
    '\\usepackage{tikz}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\draw[thick, blue] (0cm,0cm) -- (4cm,0cm);',
    '  \\node (F1) at (2cm,0.5cm) {$F_1 (f = 20\\,\\text{мм})$};',
    '  \\begin{scope}[red]',
    '    \\draw (0cm,1cm) circle [radius=0.5cm];',
    '    \\draw (0cm,0cm) -- (1cm,1cm) node[above] {Подпись} -- (2cm,0cm);',
    '  \\end{scope}',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\r\n');

  const primitives = parseScenePrimitives(source);
  const pkgObjects = parseScenePackageObjects(source);
  assert.ok(primitives.length >= 3, 'Expected at least 3 clean primitives');

  const linePrim = primitives.find((p) => p.tool === 'line' && !p.hasInlineNode);
  const nodePrim = primitives.find((p) => p.tool === 'node');
  const circlePrim = primitives.find((p) => p.tool === 'circle');
  assert.ok(linePrim && nodePrim && circlePrim);

  // Match by statementId (node with Cyrillic formula)
  const byStmt = findMatchingCleanSelection(source, { statementId: nodePrim.statementId });
  assert.equal(byStmt.cleanPrimitive?.statementId, nodePrim.statementId);
  assert.equal(byStmt.cstStatement?.id, nodePrim.statementId);
  assert.equal(byStmt.lineNumber, 6);
  assert.equal(byStmt.cleanPrimitive?.values.content, 'F_1 (f = 20\\,\\text{мм})');

  // Match by line inside nested scope (must resolve to circle, NOT enclosing scope)
  const byLineCircle = findMatchingCleanSelection(source, { line: 8 });
  assert.equal(byLineCircle.cleanPrimitive?.statementId, circlePrim.statementId);
  assert.equal(byLineCircle.cstStatement?.id, circlePrim.statementId);
  assert.equal(byLineCircle.lineNumber, 8);

  // Match by packageObjectId
  const linePkg = pkgObjects.find((po) => po.startLine === 5);
  assert.ok(linePkg, 'Expected package object on line 5');
  const byPkg = findMatchingCleanSelection(source, { packageObjectId: linePkg.objectId });
  assert.equal(byPkg.packageObject?.objectId, linePkg.objectId);
  assert.equal(byPkg.cleanPrimitive?.statementId, linePrim.statementId);
  assert.equal(byPkg.lineNumber, 5);

  // Complex inline-node multi-segment path on line 9 resolves CST statement
  const byInlineLine = findMatchingCleanSelection(source, { line: 9 });
  assert.ok(byInlineLine.cstStatement !== null);
  assert.equal(byInlineLine.cstStatement?.span.lineStart, 9);
  assert.equal(byInlineLine.lineNumber, 9);

  // Non-matching line outside tikzpicture
  const miss = findMatchingCleanSelection(source, { line: 1 });
  assert.equal(miss.cleanPrimitive, null);
  assert.equal(miss.cstStatement, null);
  assert.equal(miss.packageObject, null);
  assert.equal(miss.lineNumber, 1);

  // Explicit statementId pointing to a non-simple scope sharing line with a clean primitive
  // must NOT silently bind cleanPrimitive to the sibling/child primitive.
  const sharedLineSrc = '\\begin{tikzpicture}\n\\begin{scope} \\draw (0,0) -- (1,1); \\end{scope}\n\\end{tikzpicture}\n';
  const scopeStmt = parseTikzCst(sharedLineSrc).pictures[0].statements.find((s) => s.kind === 'scope');
  assert.ok(scopeStmt, 'Expected scope statement');
  const scopeMatch = findMatchingCleanSelection(sharedLineSrc, { statementId: scopeStmt.id });
  assert.equal(scopeMatch.cstStatement?.kind, 'scope');
  assert.equal(scopeMatch.cleanPrimitive, null);
});
