import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { applyMultiSpanCheckedPatch, parseTikzCst } from './tikz-cst';
import type { MultiSpanPatchResult } from './tikz-cst';
import {
  MAX_TREE_DEPTH,
  detectGraphdrawingLuaLatexRequirement,
  detectMatrixBeamerAmpersandConflict,
  inspectChains,
  parseGraphSpec,
  parseMatrixSpec,
  parseTikzTree,
  planAppendChainNode,
  planAppendTreeChild,
  planFixMatrixBeamerAmpersand,
  planInsertMatrixCol,
  planInsertMatrixRow,
  planPatchMatrixCell,
} from './tikz-cst/structuralLayouts';
import {
  createDefaultMultiDomainState,
  executeMultiDomainOperation,
} from './studioMultiDomainOps';

function assertExactUndo(original: string, patchResult: MultiSpanPatchResult): void {
  assert.equal(patchResult.ok, true, patchResult.errorRu);
  assert.equal(patchResult.nextSource.includes('tikzarium:n1:'), false);
  const undo = applyMultiSpanCheckedPatch(
    patchResult.nextSource,
    patchResult.inverseItems,
    patchResult.afterDigest
  );
  assert.equal(undo.ok, true, undo.errorRu);
  assert.equal(undo.nextSource, original);
  assert.equal(computeSourceDigest(undo.nextSource), computeSourceDigest(original));
}

function firstStatementId(source: string, head: string): string {
  const cst = parseTikzCst(source);
  assert.ok(cst.pictures.length > 0, 'Expected at least one tikzpicture block');
  const stmt = cst.pictures[0].statements.find((s) => s.head === head);
  assert.ok(stmt, `Expected statement with head ${head}`);
  return stmt.id;
}

// ---------------------------------------------------------------------------
// 1. Matrices: parsing, cell/row/col surgical patches, exact Undo
// ---------------------------------------------------------------------------

test('parseMatrixSpec parses standard matrix, baseOffset, rowSkips, coordNames, and node-matrix', () => {
  const prefix = '% header\n\\begin{tikzpicture}\n  ';
  const stmt =
    '\\matrix[matrix of nodes, row sep=4pt, column sep=8pt] (M) { a & b \\\\[2mm] {c & d} & e \\\\ };';
  const full = prefix + stmt + '\n\\end{tikzpicture}\n';
  const spec = parseMatrixSpec(stmt, prefix.length);
  assert.ok(spec);
  assert.equal(spec.kind, 'matrix');
  assert.equal(spec.name, 'M');
  assert.equal(spec.delimiter, '&');
  assert.equal(spec.ampersandReplacement, undefined);
  assert.equal(spec.rowSep, '4pt');
  assert.equal(spec.columnSep, '8pt');
  assert.deepEqual(spec.rowSkips, ['2mm', undefined]);
  assert.equal(spec.rows.length, 2);
  assert.equal(spec.rows[0].length, 2);
  assert.equal(spec.rows[0][0].content, 'a');
  assert.equal(spec.rows[0][0].coordName, 'M-1-1');
  assert.equal(spec.rows[0][1].content, 'b');
  assert.equal(spec.rows[0][1].coordName, 'M-1-2');
  assert.equal(spec.rows[1][0].content, '{c & d}');
  assert.equal(spec.rows[1][0].coordName, 'M-2-1');
  assert.equal(spec.rows[1][1].content, 'e');
  assert.equal(spec.rows[1][1].coordName, 'M-2-2');
  // Verify exact UTF-16 offset with baseOffset applied.
  assert.equal(
    full.slice(spec.rows[0][1].contentStart, spec.rows[0][1].contentEnd),
    'b'
  );
  assert.equal(
    full.slice(spec.rows[1][0].contentStart, spec.rows[1][0].contentEnd),
    '{c & d}'
  );

  const nodeMatrix = '\\node[matrix, draw] (NM) { 1 & 2 \\\\ 3 & 4 \\\\ };';
  const nmSpec = parseMatrixSpec(nodeMatrix);
  assert.ok(nmSpec);
  assert.equal(nmSpec.kind, 'node-matrix');
  assert.equal(nmSpec.rows.length, 2);
  assert.equal(nmSpec.rows[1][1].coordName, 'NM-2-2');

  const plainNode = '\\node[draw] (P) {Not a matrix};';
  assert.equal(parseMatrixSpec(plainNode), null);
});

test('parseMatrixSpec handles custom ampersand replacement, comments, \\verb, verbatim, and \\\\*[<skip>]', () => {
  const stmt =
    '\\matrix[ampersand replacement=\\&] (M) {\n' +
    '  \\verb|x \\& y| \\& 50\\% % inline note\n' +
    '  \\\\*[3pt]\n' +
    '  \\begin{verbatim}a \\& b \\\\ c\\end{verbatim} \\& z \\\\\n' +
    '};';
  const spec = parseMatrixSpec(stmt);
  assert.ok(spec);
  assert.equal(spec.ampersandReplacement, '\\&');
  assert.equal(spec.delimiter, '\\&');
  assert.equal(spec.rows.length, 2);
  assert.equal(spec.rowSkips[0], '3pt');
  assert.equal(spec.rows[0][0].content, '\\verb|x \\& y|');
  assert.equal(spec.rows[0][1].content, '50\\%');
  assert.equal(spec.rows[1][0].content, '\\begin{verbatim}a \\& b \\\\ c\\end{verbatim}');
  assert.equal(spec.rows[1][1].content, 'z');
});

test('planPatchMatrixCell patches single cell (including empty cell) with exact SHA-256 Undo and CRLF preservation', () => {
  const source =
    '\\begin{tikzpicture}\r\n' +
    '  \\matrix (M) {\r\n' +
    '    a & b \\\\\r\n' +
    '     & d \\\\\r\n' +
    '  };\r\n' +
    '\\end{tikzpicture}\r\n';
  const id = firstStatementId(source, '\\matrix');
  const digest = computeSourceDigest(source);

  const p1 = planPatchMatrixCell(source, id, 0, 1, '$\\beta$', digest);
  assertExactUndo(source, p1);
  assert.equal(p1.lineEnding, '\r\n');
  assert.ok(p1.nextSource.includes('a & $\\beta$ \\\\\r\n'));

  // Empty cell insertion round-trip.
  const p2 = planPatchMatrixCell(source, id, 1, 0, 'c', digest);
  assertExactUndo(source, p2);
  assert.ok(p2.nextSource.includes('c & d \\\\\r\n'));

  // Stale digest rejected.
  const stale = planPatchMatrixCell(source, id, 0, 0, 'x', '0'.repeat(64));
  assert.equal(stale.ok, false);
});

test('planInsertMatrixRow respects active delimiter (default & and ampersand replacement=\\&) and exact Undo', () => {
  const srcAmp =
    '\\begin{tikzpicture}\n' +
    '  \\matrix (M) {\n' +
    '    a & b \\\\\n' +
    '    c & d \\\\\n' +
    '  };\n' +
    '\\end{tikzpicture}\n';
  const idAmp = firstStatementId(srcAmp, '\\matrix');

  // Append row at end.
  const append = planInsertMatrixRow(srcAmp, idAmp, ['e', 'f']);
  assertExactUndo(srcAmp, append);
  assert.ok(append.nextSource.includes('c & d \\\\\n    e & f \\\\'));

  // Insert after row 0.
  const mid = planInsertMatrixRow(srcAmp, idAmp, ['x', 'y'], 0);
  assertExactUndo(srcAmp, mid);
  assert.ok(mid.nextSource.includes('a & b \\\\\n    x & y \\\\\n    c & d \\\\'));

  // Insert before row 0 (`afterRow = -1`).
  const top = planInsertMatrixRow(srcAmp, idAmp, ['h1', 'h2'], -1);
  assertExactUndo(srcAmp, top);
  assert.ok(top.nextSource.includes('h1 & h2 \\\\\n    a & b \\\\'));

  // Custom delimiter `\&` + last row without trailing `\\` + comment on last row.
  const srcCustom =
    '\\begin{tikzpicture}\r\n' +
    '  \\matrix[ampersand replacement=\\&] (M) {\r\n' +
    '    a \\& b \\\\\r\n' +
    '    c \\& d % keep comment\r\n' +
    '  };\r\n' +
    '\\end{tikzpicture}\r\n';
  const idCustom = firstStatementId(srcCustom, '\\matrix');
  const addCustom = planInsertMatrixRow(srcCustom, idCustom, ['e', 'f']);
  assertExactUndo(srcCustom, addCustom);
  assert.ok(addCustom.nextSource.includes('c \\& d \\\\ % keep comment\r\n    e \\& f'));
});

test('planInsertMatrixCol appends/inserts columns across all rows with active delimiter and exact Undo', () => {
  const source =
    '\\begin{tikzpicture}\n' +
    '  \\matrix[ampersand replacement=\\&] (M) {\n' +
    '    a \\& b \\\\\n' +
    '    c \\& d \\\\\n' +
    '  };\n' +
    '\\end{tikzpicture}\n';
  const id = firstStatementId(source, '\\matrix');

  const append = planInsertMatrixCol(source, id, ['x', 'y']);
  assertExactUndo(source, append);
  assert.ok(append.nextSource.includes('a \\& b \\& x \\\\'));
  assert.ok(append.nextSource.includes('c \\& d \\& y \\\\'));

  const middle = planInsertMatrixCol(source, id, ['m1', 'm2'], 0);
  assertExactUndo(source, middle);
  assert.ok(middle.nextSource.includes('a \\& m1 \\& b \\\\'));
  assert.ok(middle.nextSource.includes('c \\& m2 \\& d \\\\'));

  const first = planInsertMatrixCol(source, id, ['f1', 'f2'], -1);
  assertExactUndo(source, first);
  assert.ok(first.nextSource.includes('f1 \\& a \\& b \\\\'));
  assert.ok(first.nextSource.includes('f2 \\& c \\& d \\\\'));
});

// ---------------------------------------------------------------------------
// 2. Beamer ampersand conflict detection & QuickFix round-trip
// ---------------------------------------------------------------------------

test('detectMatrixBeamerAmpersandConflict flags beamer/non-fragile matrices and masks fragile/comments/verbatim', () => {
  const conflictDoc =
    '\\documentclass{beamer}\n' +
    '\\begin{document}\n' +
    '\\begin{frame}{Slide 1}\n' +
    '  \\begin{tikzpicture}\n' +
    '    \\matrix[draw] (M1) { a & b \\\\ c & d \\\\ };\n' +
    '  \\end{tikzpicture}\n' +
    '\\end{frame}\n' +
    '\\begin{frame}[fragile]{Slide 2}\n' +
    '  \\begin{tikzpicture}\n' +
    '    \\matrix[draw] (M2) { a & b \\\\ c & d \\\\ };\n' +
    '  \\end{tikzpicture}\n' +
    '\\end{frame}\n' +
    '\\begin{frame}{Slide 3}\n' +
    '  \\begin{tikzpicture}\n' +
    '    \\node[matrix, ampersand replacement=\\&] (M3) { a \\& b \\\\ };\n' +
    '  \\end{tikzpicture}\n' +
    '\\end{frame}\n' +
    '\\end{document}\n';

  const conflicts = detectMatrixBeamerAmpersandConflict(conflictDoc);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].lineNumber, 5);

  // Commented, \verb, and verbatim \documentclass{beamer} / \begin{frame} must NOT trigger.
  const maskedDoc =
    '\\documentclass{article}\n' +
    '% \\documentclass{beamer}\n' +
    '\\begin{document}\n' +
    '\\verb|\\begin{frame}|\n' +
    '\\begin{verbatim}\n' +
    '\\begin{frame}{Fake}\n' +
    '\\end{verbatim}\n' +
    '\\begin{tikzpicture}\n' +
    '  \\matrix { a & b \\\\ };\n' +
    '\\end{tikzpicture}\n' +
    '\\end{document}\n';
  assert.deepEqual(detectMatrixBeamerAmpersandConflict(maskedDoc), []);
});

test('planFixMatrixBeamerAmpersand injects ampersand replacement=\\& and replaces ONLY top-level cell separators with exact Undo', () => {
  const source =
    '\\documentclass{beamer}\n' +
    '\\begin{frame}{Demo}\n' +
    '  \\begin{tikzpicture}\n' +
    '    \\matrix[draw] (M) {\n' +
    '      a & {x & y} % comment & keep\n' +
    '      \\\\\n' +
    '      \\verb|p&q| & \\begin{verbatim}r & s\\end{verbatim} \\\\\n' +
    '    };\n' +
    '  \\end{tikzpicture}\n' +
    '\\end{frame}\n';

  const conflicts = detectMatrixBeamerAmpersandConflict(source);
  assert.equal(conflicts.length, 1);

  const fix = planFixMatrixBeamerAmpersand(source, conflicts[0].lineNumber);
  assertExactUndo(source, fix);
  assert.ok(fix.nextSource.includes('\\matrix[draw, ampersand replacement=\\&] (M)'));
  assert.ok(fix.nextSource.includes('a \\& {x & y} % comment & keep'));
  assert.ok(fix.nextSource.includes('\\verb|p&q| \\& \\begin{verbatim}r & s\\end{verbatim} \\\\'));
  assert.deepEqual(detectMatrixBeamerAmpersandConflict(fix.nextSource), []);

  // Also test matrix with NO `[...]` options bracket yet.
  const noOptsSource =
    '\\documentclass{beamer}\n' +
    '\\begin{tikzpicture}\n' +
    '  \\matrix (M) { a & b \\\\ };\n' +
    '\\end{tikzpicture}\n';
  const fix2 = planFixMatrixBeamerAmpersand(noOptsSource, 3);
  assertExactUndo(noOptsSource, fix2);
  assert.ok(fix2.nextSource.includes('\\matrix[ampersand replacement=\\&] (M) { a \\& b \\\\ };'));
  assert.deepEqual(detectMatrixBeamerAmpersandConflict(fix2.nextSource), []);
});

// ---------------------------------------------------------------------------
// 3. Clean-TeX safety rejections (Class-C, newlines, unescaped %, n1, unbalanced)
// ---------------------------------------------------------------------------

test('structural patchers reject Class-C tokens, newlines, unescaped %, legacy n1, and unbalanced delimiters', () => {
  const source =
    '\\begin{tikzpicture}\n' +
    '  \\matrix (M) { a & b \\\\ };\n' +
    '  \\node {Root} child { node {A} };\n' +
    '\\end{tikzpicture}\n';
  const matrixId = firstStatementId(source, '\\matrix');
  const treeId = firstStatementId(source, '\\node');

  const badPayloads = [
    'line1\nline2',
    'line1\r\nline2',
    'value % comment',
    'x % tikzarium:n1:7b7d',
    '\\write18{id}',
    '\\directlua{print(1)}',
    '\\catcode`\\@=11',
    'unbalanced { brace',
    'unbalanced ] bracket',
  ];

  for (const bad of badPayloads) {
    assert.equal(planPatchMatrixCell(source, matrixId, 0, 0, bad).ok, false, `cell: ${bad}`);
    assert.equal(planInsertMatrixRow(source, matrixId, [bad, 'ok']).ok, false, `row: ${bad}`);
    assert.equal(planInsertMatrixCol(source, matrixId, [bad]).ok, false, `col: ${bad}`);
    assert.equal(planAppendChainNode(source, 'main', bad).ok, false, `chain: ${bad}`);
    assert.equal(planAppendTreeChild(source, treeId, bad).ok, false, `tree: ${bad}`);
  }
});

// ---------------------------------------------------------------------------
// 4. Chains (`chains` library)
// ---------------------------------------------------------------------------

test('inspectChains and planAppendChainNode handle scoped/named chains, join, and exact Undo', () => {
  const source =
    '\\begin{tikzpicture}[start chain=main going right]\n' +
    '  \\node[on chain, join] (n1) {Start};\n' +
    '  \\node[on chain, join=by {->, thick}] (n2) {Process};\n' +
    '  \\begin{scope}[start chain=aux going below]\n' +
    '    \\node[on chain] (a1) {Note};\n' +
    '  \\end{scope}\n' +
    '\\end{tikzpicture}\n';

  const chains = inspectChains(source);
  assert.equal(chains.length, 2);

  const mainChain = chains.find((c) => c.name === 'main');
  assert.ok(mainChain);
  assert.equal(mainChain.explicit, true);
  assert.equal(mainChain.direction, 'right');
  assert.equal(mainChain.nodes.length, 2);
  assert.equal(mainChain.nodes[0].name, 'n1');
  assert.equal(mainChain.nodes[0].label, 'Start');
  assert.equal(mainChain.nodes[0].hasJoin, true);
  assert.equal(mainChain.nodes[1].joinBy, 'by {->, thick}');

  const auxChain = chains.find((c) => c.name === 'aux');
  assert.ok(auxChain);
  assert.equal(auxChain.direction, 'below');
  assert.equal(auxChain.nodes.length, 1);
  assert.equal(auxChain.nodes[0].hasJoin, false);

  const patched = planAppendChainNode(source, 'main', 'End', {
    nodeName: 'n3',
    join: true,
    extraOpts: ['draw'],
  });
  assertExactUndo(source, patched);
  assert.ok(
    patched.nextSource.includes('\\node[on chain=main, join, draw] (n3) {End};')
  );

  // Single-line tikzpicture insertion stays strictly inside the env.
  const singleLine = '\\begin{tikzpicture}\\node[on chain] {A};\\end{tikzpicture}';
  const singlePatch = planAppendChainNode(singleLine, 'default', 'B', { join: false });
  assertExactUndo(singleLine, singlePatch);
  assert.ok(singlePatch.nextSource.includes('\\node[on chain] {B};'));
  assert.ok(singlePatch.nextSource.indexOf('\\node[on chain] {B};') < singlePatch.nextSource.indexOf('\\end{tikzpicture}'));
});

// ---------------------------------------------------------------------------
// 5. Trees & Mindmaps (`MAX_TREE_DEPTH` guard + surgical child append)
// ---------------------------------------------------------------------------

test('parseTikzTree parses nested trees and enforces MAX_TREE_DEPTH guard', () => {
  const treeSrc =
    '\\node[concept] (root) {Root}\n' +
    '  child[grow=right] { node {A} child { node {A1} } edge from parent[dashed] }\n' +
    '  child { node {B} };';
  const parsed = parseTikzTree(treeSrc);
  assert.ok(parsed);
  assert.equal(parsed.depth, 0);
  assert.equal(parsed.nodeName, 'root');
  assert.equal(parsed.nodeOptionsRaw, 'concept');
  assert.equal(parsed.label, 'Root');
  assert.equal(parsed.children.length, 2);
  assert.equal(parsed.children[0].childOptionsRaw, 'grow=right');
  assert.equal(parsed.children[0].label, 'A');
  assert.equal(parsed.children[0].edgeFromParentOptionsRaw, 'dashed');
  assert.equal(parsed.children[0].children.length, 1);
  assert.equal(parsed.children[0].children[0].depth, 2);
  assert.equal(parsed.children[0].children[0].label, 'A1');
  assert.equal(parsed.children[1].label, 'B');

  // Depth equal to MAX_TREE_DEPTH succeeds.
  let okDeep = '\\node {R}';
  for (let i = 0; i < MAX_TREE_DEPTH; i++) {
    okDeep += ` child { node {L${i + 1}}`;
  }
  for (let i = 0; i < MAX_TREE_DEPTH; i++) okDeep += ' }';
  okDeep += ';';
  assert.ok(parseTikzTree(okDeep));

  // Depth exceeding MAX_TREE_DEPTH fails closed (`null`).
  let tooDeep = '\\node {R}';
  for (let i = 0; i < MAX_TREE_DEPTH + 1; i++) {
    tooDeep += ` child { node {L${i + 1}}`;
  }
  for (let i = 0; i < MAX_TREE_DEPTH + 1; i++) tooDeep += ' }';
  tooDeep += ';';
  assert.equal(parseTikzTree(tooDeep), null);
});

test('planAppendTreeChild inserts child before closing semicolon preserving CRLF and Undo', () => {
  const source =
    '\\begin{tikzpicture}\r\n' +
    '  \\node {Root}\r\n' +
    '    child { node {A} };\r\n' +
    '\\end{tikzpicture}\r\n';
  const id = firstStatementId(source, '\\node');
  const patched = planAppendTreeChild(source, id, 'B', {
    childOpts: 'grow=down',
    nodeOpts: 'draw',
    edgeFromParentOpts: 'thick',
  });
  assertExactUndo(source, patched);
  assert.equal(patched.lineEnding, '\r\n');
  assert.ok(
    patched.nextSource.includes(
      '    child { node {A} }\r\n    child[grow=down] { node[draw] {B} edge from parent[thick] };\r\n'
    )
  );

  // Single-line tree.
  const single = '\\begin{tikzpicture}\\node {Root} child { node {A} };\\end{tikzpicture}';
  const singleId = firstStatementId(single, '\\node');
  const singlePatch = planAppendTreeChild(single, singleId, 'B');
  assertExactUndo(single, singlePatch);
  assert.ok(singlePatch.nextSource.includes('child { node {A} } child { node {B} };'));
});

// ---------------------------------------------------------------------------
// 6. Graphs (`graphs` expansion + LuaLaTeX `graphdrawing` `#68` guard)
// ---------------------------------------------------------------------------

test('parseGraphSpec expands group syntax `a -> {b, c} -> d`, nested chains, edge opts, and labels', () => {
  const g1 = parseGraphSpec('\\graph[layered layout] { a -> {b, c} -> d };');
  assert.ok(g1);
  assert.equal(g1.optionsRaw, 'layered layout');
  assert.deepEqual(g1.nodes, ['a', 'b', 'c', 'd']);
  assert.deepEqual(g1.edges, [
    { from: 'a', to: 'b', connector: '->' },
    { from: 'a', to: 'c', connector: '->' },
    { from: 'b', to: 'd', connector: '->' },
    { from: 'c', to: 'd', connector: '->' },
  ]);

  const g2 = parseGraphSpec('\\graph { a ->[bend left] {b/"B" -> e, c[draw]} -- d; };');
  assert.ok(g2);
  assert.deepEqual(g2.nodes, ['a', 'b', 'e', 'c', 'd']);
  assert.deepEqual(g2.edges, [
    { from: 'b', to: 'e', connector: '->' },
    { from: 'a', to: 'b', connector: '->', edgeOptionsRaw: 'bend left' },
    { from: 'a', to: 'c', connector: '->', edgeOptionsRaw: 'bend left' },
    { from: 'e', to: 'd', connector: '--' },
    { from: 'c', to: 'd', connector: '--' },
  ]);

  assert.equal(parseGraphSpec('\\draw (0,0) -- (1,1);'), null);
});

test('detectGraphdrawingLuaLatexRequirement detects AI88 #68 graphdrawing usages and masks comments/verb/verbatim/prose', () => {
  // 1. \usetikzlibrary{graphdrawing}
  const libHit = detectGraphdrawingLuaLatexRequirement(
    '\\documentclass{article}\n\\usetikzlibrary{arrows.meta, graphdrawing}\n'
  );
  assert.ok(libHit);
  assert.equal(libHit.lineNumber, 2);
  assert.equal(libHit.matchedToken, 'graphdrawing');

  // 2. \usegdlibrary{...}
  const gdHit = detectGraphdrawingLuaLatexRequirement('\\usegdlibrary{trees}\n');
  assert.ok(gdHit);
  assert.equal(gdHit.lineNumber, 1);
  assert.equal(gdHit.matchedToken, '\\usegdlibrary');

  // 3. All 7 GD layout keys inside options / \tikzset.
  const keys = [
    'layered layout',
    'tree layout',
    'spring layout',
    'spring electrical layout',
    'force layout',
    'circular layout',
    'phylogenetic layout',
  ];
  for (const key of keys) {
    const hit = detectGraphdrawingLuaLatexRequirement(
      `\\begin{tikzpicture}\n  \\graph[${key}] { a -> b };\n\\end{tikzpicture}\n`
    );
    assert.ok(hit, `Expected detection for ${key}`);
    assert.equal(hit.lineNumber, 2);
    assert.equal(hit.matchedToken, key);
  }

  const tikzsetHit = detectGraphdrawingLuaLatexRequirement(
    '\\tikzset{my graph/.style={spring layout}}\n'
  );
  assert.ok(tikzsetHit);
  assert.equal(tikzsetHit.matchedToken, 'spring layout');

  // 4. Masked comments, \verb, verbatim/lstlisting/minted, display math, and plain prose/labels.
  const cleanDoc =
    '\\documentclass{article}\n' +
    '% \\usetikzlibrary{graphdrawing}\n' +
    '\\usetikzlibrary{arrows.meta, % graphdrawing\n' +
    '  calc}\n' +
    '\\begin{document}\n' +
    '\\verb|\\usegdlibrary{trees}|\n' +
    '\\begin{verbatim}\n' +
    '\\graph[layered layout] { a -> b };\n' +
    '\\end{verbatim}\n' +
    '\\begin{lstlisting}\n' +
    '\\usegdlibrary{force}\n' +
    '\\end{lstlisting}\n' +
    '\\begin{tikzpicture}\n' +
    '  \\node[label=above:tree layout] {This describes layered layout};\n' +
    '\\end{tikzpicture}\n' +
    '\\end{document}\n';
  assert.equal(detectGraphdrawingLuaLatexRequirement(cleanDoc), null);
});

test('ARCH-API-01 TS-6 layout ops succeed cleanly through executeMultiDomainOperation', () => {
  const st = createDefaultMultiDomainState();
  const matDoc =
    '\\begin{tikzpicture}\n' +
    '  \\matrix[matrix of nodes] (M) { a & b \\\\ c & d \\\\ };\n' +
    '  \\node (root) {R} child { node {A} };\n' +
    '\\end{tikzpicture}\n';
  const cst = parseTikzCst(matDoc);
  const matStmtId = cst.pictures[0].statements[0].id;
  const treeStmtId = cst.pictures[0].statements[1].id;

  assert.equal(
    executeMultiDomainOperation(st, 'tikz.matrix.inspect', {
      statement: '\\matrix (M) { 1 & 2 \\\\ };',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.matrix.patch_cell', {
      source: matDoc,
      statementId: matStmtId,
      row: 0,
      col: 1,
      newContent: 'X',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.matrix.insert_row_col', {
      source: matDoc,
      statementId: matStmtId,
      axis: 'row',
      cells: ['e', 'f'],
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.matrix.insert_row_col', {
      source: matDoc,
      statementId: matStmtId,
      axis: 'col',
      cells: ['z1', 'z2'],
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.chain.append', {
      source: matDoc,
      chainName: 'main',
      labelTex: 'Next',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.tree.add_child', {
      source: matDoc,
      statementId: treeStmtId,
      labelTex: 'B',
    }).ok,
    true
  );
  assert.equal(
    executeMultiDomainOperation(st, 'tikz.graph.inspect', {
      statement: '\\graph { a -> {b, c} -> d };',
    }).ok,
    true
  );
});

test('review regression: planInsertMatrixRow clamps inside bodyEnd when closing brace shares last row line & graph caps edges', () => {
  const sharedCloseWithTerm =
    '\\begin{tikzpicture}\n  \\matrix (M) {\n    a & b \\\\\n    c & d \\\\};\n\\end{tikzpicture}\n';
  const cst1 = parseTikzCst(sharedCloseWithTerm);
  const r1 = planInsertMatrixRow(sharedCloseWithTerm, cst1.pictures[0].statements[0].id, ['e', 'f']);
  assert.equal(r1.ok, true, r1.errorRu);
  assert.ok(r1.nextSource.indexOf('e & f') < r1.nextSource.indexOf('};'));
  assertExactUndo(sharedCloseWithTerm, r1);

  const sharedCloseNoTerm =
    '\\begin{tikzpicture}\n  \\matrix (M) {\n    a & b \\\\\n    c & d };\n\\end{tikzpicture}\n';
  const cst2 = parseTikzCst(sharedCloseNoTerm);
  const r2 = planInsertMatrixRow(sharedCloseNoTerm, cst2.pictures[0].statements[0].id, ['e', 'f']);
  assert.equal(r2.ok, true, r2.errorRu);
  assert.ok(r2.nextSource.indexOf('e & f') < r2.nextSource.indexOf('};'));
  assertExactUndo(sharedCloseNoTerm, r2);

  // Huge Cartesian graph must stay bounded by MAX_GRAPH_GROUP_ITEMS / MAX_GRAPH_EDGES
  const left = Array.from({ length: 150 }, (_, i) => `a${i}`).join(', ');
  const right = Array.from({ length: 150 }, (_, i) => `b${i}`).join(', ');
  const g = parseGraphSpec(`\\graph { {${left}} -> {${right}} };`);
  assert.ok(g);
  assert.ok(g.edges.length <= 4096, `Expected bounded edges <= 4096, got ${g.edges.length}`);
});
