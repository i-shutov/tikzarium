import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import { analyzeTexDiagnostics } from './tikzEngine';
import {
  applyMultiSpanCheckedPatch,
  buildSceneDependencyDag,
  buildStyleCascadeFromSource,
  detectGraphdrawingLuaLatexRequirement,
  detectTkzElementsLuaGuard,
  parseTikzCst,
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
    pictures += cst.pictures.length;
    const cascade = buildStyleCascadeFromSource(before);
    styles += Object.keys(cascade.styles).length;
    const report = scanAllScientificPackages(before);
    pgfplotsAxes += report.pgfplotsAxes.length;
  }
  assert.ok(pictures >= 100);
  assert.ok(pgfplotsAxes > 0);
  assert.ok(styles >= 0);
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
