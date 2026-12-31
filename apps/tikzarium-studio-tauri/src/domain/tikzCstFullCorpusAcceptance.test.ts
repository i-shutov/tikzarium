import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { getDirectFillBetweenPattern } from './directFillBetweenPattern';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { analyzeTexDiagnostics } from './tikzEngine';
import {
  applyMultiSpanCheckedPatch,
  buildSceneDependencyDag,
  buildStyleCascadeFromSource,
  detectGraphdrawingLuaLatexRequirement,
  detectTkzElementsLuaGuard,
  parseTikzCst,
  parsePathActionGraph,
  parsePgfKeysAst,
  parseDirectFillBetweenStyle,
  planPatchPathSegmentCoord,
  resolveTikzCoord,
  planUpsertTikzStyle,
  recomputeFromNode,
  scanAllScientificPackages,
} from './tikz-cst';

function resolveRepoRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), '../..'),
    path.resolve(process.cwd()),
  ];
  return (
    candidates.find((dir) => fs.existsSync(path.join(dir, 'roadmap/AI_TIKZ_SKILLS_2026-11-10_88_CASES.csv'))) ??
    candidates[0]
  );
}

function collectTexFiles(dir: string, out: string[]): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTexFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.tex')) out.push(full);
  }
}

test('TS-8: all 142 SCI142 fixtures parse losslessly through CST, style cascade, and 11-package scanner (read-only)', () => {
  const root = resolveRepoRoot();
  const base = path.join(root, 'roadmap/Tikzarium_Scientific_142_R4/fixtures');
  const corpus: string[] = [];
  for (const label of ['AK', 'SR']) {
    const dir = path.join(base, label);
    const folders = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const f of folders) {
      const fig = path.join(dir, f.name, 'figure.tex');
      if (fs.existsSync(fig)) corpus.push(fig);
    }
  }
  assert.equal(corpus.length, 142, 'expected 142 SCI142 fixtures');

  let pictures = 0;
  let pgfplotsAxes = 0;
  let styles = 0;
  for (const figPath of corpus) {
    const before = fs.readFileSync(figPath, 'utf8');
    const cst = parseTikzCst(before);
    assert.equal(cst.sourceLength, before.length);
    assert.equal(cst.truncated, false, figPath);
    assert.equal(cst.pictures.length, 1, figPath);
    assert.ok(cst.pictures[0].closed, figPath);
    pictures += cst.pictures.length;
    const cascade = buildStyleCascadeFromSource(before);
    styles += Object.keys(cascade.styles).length;
    const report = scanAllScientificPackages(before);
    pgfplotsAxes += report.pgfplotsAxes.length;
  }
  assert.equal(pictures, 142);
  assert.ok(pgfplotsAxes > 0);
  assert.ok(styles >= 0);
});

test('SCI142 P0: the CST preserves relative, opaque macro, and fill-between ownership', () => {
  const fixtures = path.join(resolveRepoRoot(), 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR');
  const read = (id: string) => fs.readFileSync(path.join(fixtures, id, 'figure.tex'), 'utf8');

  const source = read('SV-012');
  const raw = (input: string, span: { start: number; end: number }) => input.slice(span.start, span.end);
  const draw = parseTikzCst(source).pictures[0].statements
    .find((s) => s.kind === 'path' && raw(source, s.span).includes('++ (0,7)'));
  assert.ok(draw);
  const graph = parsePathActionGraph(raw(source, draw.span), draw.span.start);
  assert.ok(graph);
  const segment = graph.segments.find((s) => s.coordRaw === '++ (0,7)');
  assert.ok(segment?.coordSpan);
  assert.equal(segment.kind, 'lineTo');
  assert.equal(raw(source, segment.coordSpan), '++ (0,7)');
  const endpoint = resolveTikzCoord(segment.coordRaw!, { env: { vars: {} }, currentPoint: { x: -2, y: 0 } });
  assert.ok(endpoint.ok);
  assert.deepEqual([endpoint.x, endpoint.y, endpoint.isRelative], [-2, 7, true]);
  const index = graph.segments.indexOf(segment);
  const edit = planPatchPathSegmentCoord(source, draw.id, index, '++ (0,8)', computeSourceDigest(source));
  assert.equal(edit.ok, true, edit.errorRu);
  assert.equal(edit.nextSource, source.replace('++ (0,7)', '++ (0,8)'));
  assert.equal(planPatchPathSegmentCoord(source, draw.id, index, '(0,8)').ok, false);

  for (const id of ['SV-035', 'SV-038']) {
    const input = read(id);
    const doc = parseTikzCst(input);
    const all = doc.pictures[0].statements.flatMap((stmt) => [stmt, ...stmt.children]);
    const macroPaths = all.filter((s) => /^(?:\\draw|\\fill)$/.test(s.head)
      && raw(input, s.span).endsWith('\\myrect;'));
    assert.equal(macroPaths.length, 2, id);
    for (const stmt of macroPaths) {
      assert.equal(stmt.decidability, 'class-b');
      assert.equal(stmt.kind, 'opaque');
      assert.equal(parsePathActionGraph(raw(input, stmt.span)), null);
    }
    assert.ok(all.some((s) => s.head === '\\clip' && s.kind === 'path'));
  }

  const fill = read('SV-006');
  const fills = parseTikzCst(fill).pictures[0].statements.filter((stmt) => stmt.head === '\\tikzfillbetween');
  assert.equal(fills.length, 2);
  assert.deepEqual(fills.map((stmt) => {
    assert.equal(stmt.kind, 'package');
    assert.ok(stmt.optionsSpan);
    assert.match(raw(fill, stmt.span), /\]\{pattern=north east lines\}$/);
    assert.ok(stmt.bodySpan);
    assert.equal(raw(fill, stmt.bodySpan), '{pattern=north east lines}');
    const keys = parseDirectFillBetweenStyle(fill, stmt);
    assert.equal(keys.length, 1);
    assert.equal(keys[0].keyName, 'pattern');
    assert.equal(keys[0].valueRaw, 'north east lines');
    assert.equal(fill.slice(keys[0].keyStart, keys[0].keyEnd), 'pattern');
    return parsePgfKeysAst(raw(fill, stmt.optionsSpan).slice(1, -1))
      .filter((e) => e.keyName === 'of' || e.keyName === 'on layer')
      .map((e) => e.valueRaw);
  }), [['floor line and A', 'ft'], ['ceil line and B', 'ft']]);
});

test('SV-006: the first hatching value has a checked span independent of both fill routes', () => {
  const file = path.join(resolveRepoRoot(), 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-006/figure.tex');
  const original = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n');
  const bracketed = original.replace(
    '{pattern=north east lines}',
    '{pattern = { north east lines }, % сохранить штриховку\r\n  even odd rule}',
  );
  const [first, second] = parseTikzCst(bracketed).pictures[0].statements
    .filter((statement) => statement.head === '\\tikzfillbetween');
  const pattern = getDirectFillBetweenPattern(bracketed, first);
  assert.ok(pattern);
  assert.equal(getDirectFillBetweenPattern(bracketed, second)?.value, 'north east lines');
  const digest = computeSourceDigest(bracketed);
  const span = {
    startOffset: pattern.startOffset,
    endOffset: pattern.endOffset,
    expectedText: pattern.value,
    replacement: 'north west lines',
    descriptionRu: 'Проба штриховки',
  };
  const result = applyCheckedSourcePatch(bracketed, span, digest);
  assert.equal(result.ok, true, result.errorRu);
  assert.equal(result.nextSource, bracketed.replace(' north east lines ', ' north west lines '));
  assert.equal(applyCheckedSourcePatch(bracketed + '% другая ревизия', span, digest).ok, false);
  assert.ok(result.inversePatch);
  assert.equal(applyCheckedSourcePatch(result.nextSource, result.inversePatch, result.afterDigest).nextSource, bracketed);

  for (const style of [
    'pattern=\\authorPattern',
    'pattern=unknown pattern',
    'pattern=north east lines, pattern=dots',
    'pattern=north east lines, /tikz/pattern=dots',
    'pattern=north east lines, pattern/.style={fill=red}',
    'pattern=north east lines, pattern/.expanded=dots',
    'pattern=north east lines, pattern/.try=dots',
    '/author/.cd, pattern=north east lines',
    'pattern=north east lines, pat% comment\r\ntern=dots',
    'pattern=north east lines, author style',
  ]) {
    const source = original.replace('{pattern=north east lines}', `{${style}}`);
    const statement = parseTikzCst(source).pictures[0].statements
      .find((item) => item.head === '\\tikzfillbetween');
    assert.ok(statement);
    assert.equal(getDirectFillBetweenPattern(source, statement), null, style);
  }
});

test('TS-8: all 20 MSU courses-tikz samples parse cleanly with in-memory surgical patch + SHA-256 Undo round-trip', () => {
  const root = resolveRepoRoot();
  const base = path.join(root, 'fixtures/courses-tikz');
  const files: string[] = [];
  collectTexFiles(base, files);
  assert.equal(files.length, 20, 'expected 20 MSU courses-tikz samples');

  let errorsTotal = 0;
  let undoVerified = 0;
  for (const filePath of files) {
    const src = fs.readFileSync(filePath, 'utf8');
    const cst = parseTikzCst(src);
    assert.equal(cst.sourceLength, src.length);
    scanAllScientificPackages(src);

    const errs = analyzeTexDiagnostics(src).filter((d) => d.severity === 'error');
    errorsTotal += errs.length;

    // In-memory surgical style patch + SHA-256 exact Undo (never writes to disk).
    if (src.includes('\\begin{tikzpicture}')) {
      const patched = planUpsertTikzStyle(src, 'tzAuditProbe', 'draw');
      if (patched.ok) {
        const undo = applyMultiSpanCheckedPatch(
          patched.nextSource,
          patched.inverseItems,
          patched.afterDigest
        );
        assert.equal(undo.ok, true, `Undo failed on ${filePath}: ${undo.errorRu}`);
        assert.equal(undo.nextSource, src);
        assert.equal(computeSourceDigest(undo.nextSource), computeSourceDigest(src));
        undoVerified++;
      }
    }
  }
  assert.equal(errorsTotal, 0, `Expected 0 false-positive error diagnostics across 20 MSU samples, got ${errorsTotal}`);
  assert.ok(undoVerified >= 15, `Expected >=15 in-memory undo round-trips, got ${undoVerified}`);
});

test('TS-8: AI88 CSV (85 XeLaTeX + 3 LuaLaTeX #65/#68/#86), examples CST parse, and explicit LuaLaTeX guards', () => {
  const root = resolveRepoRoot();
  const csvPath = path.join(root, 'roadmap/AI_TIKZ_SKILLS_2026-11-10_88_CASES.csv');
  const lines = fs
    .readFileSync(csvPath, 'utf8')
    .split(/\r?\n/)
    .slice(1)
    .filter((l) => l.trim().length > 0);
  assert.equal(lines.length, 88);
  const luaIds = lines
    .filter((l) => l.includes(',"lualatex",'))
    .map((l) => l.split(',')[0].replace(/^"|"$/g, ''));
  const xeCount = lines.filter((l) => l.includes(',"xelatex",')).length;
  assert.equal(xeCount, 85);
  assert.deepEqual(luaIds, ['65', '68', '86']);

  const exDir = path.join(root, 'roadmap/AI_TIKZ_SKILLS_2026-11-10/examples');
  const exFiles: string[] = [];
  collectTexFiles(exDir, exFiles);
  assert.ok(exFiles.length >= 15);
  for (const f of exFiles) {
    const src = fs.readFileSync(f, 'utf8');
    const cst = parseTikzCst(src);
    assert.equal(cst.sourceLength, src.length);
    scanAllScientificPackages(src);
  }

  assert.equal(detectTkzElementsLuaGuard('\\usepackage{tkz-elements}\n').requiresLuaLatex, true);
  assert.ok(detectGraphdrawingLuaLatexRequirement('\\usetikzlibrary{graphs,graphdrawing}\n'));
  assert.equal(detectTkzElementsLuaGuard('\\directlua{tex.print(1)}\n').requiresLuaLatex, true);
});

test('TS-8 G3: 10k-line document incremental DAG Tier-1 drag recomputes cleanly within budget', () => {
  const filler = Array.from(
    { length: 10_000 },
    (_, i) => `  % filler line ${i} keeping document at realistic 10k-line G3 scale`
  ).join('\n');
  const doc = [
    '\\documentclass{standalone}',
    '\\usepackage{tikz}',
    '\\pgfmathsetmacro{\\R}{2.0}',
    '\\pgfmathsetmacro{\\D}{2*\\R}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    filler,
    '  \\draw (0,0) circle (\\R);',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\n');
  assert.ok(doc.length > 500_000);

  const dag = buildSceneDependencyDag(doc);
  const rId = Object.keys(dag.nodes).find((id) => dag.nodes[id].label === '\\R' || id.endsWith('R'));
  assert.ok(rId, 'Expected \\R node in SceneDependencyDag');

  // Warmup pass for JIT.
  recomputeFromNode(dag, rId, 2.5);
  const res = recomputeFromNode(dag, rId, 3.0);
  assert.ok(res.affectedIds.length >= 1);
  assert.ok(res.elapsedMs < 15, `Expected fast incremental DAG drag recompute, got ${res.elapsedMs.toFixed(2)} ms`);
});
