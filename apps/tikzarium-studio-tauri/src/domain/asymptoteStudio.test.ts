import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASYMPTOTE_PRESET_CATEGORIES,
  ASYMPTOTE_PRESETS,
  ASYMPTOTE_TEX_BACKENDS,
  canExportCurrentAsymptotePdf,
  collectLocalAsymptoteDependencyPaths,
  computeAsymptoteLineDiff,
  diagnosticFileBadge,
  formatPhysicalPdfDimensionsRu,
  isDiagnosticForActiveAsymptoteBuffer,
  lineColumnToOffset,
  parseAsymptoteColumnFromMessage,
  restoreAsymptoteLineEnding,
  scanAsymptoteDependencies,
} from './asymptoteStudio';
import { computeSourceDigest } from './sourceDigest';

test('ASYMPTOTE_PRESETS includes 10 categorized scientific presets covering 2D, optics, vector 3D, and OpenGL 3D', () => {
  assert.equal(ASYMPTOTE_PRESETS.length, 10);
  assert.deepEqual(
    ASYMPTOTE_TEX_BACKENDS.map((b) => b.id),
    ['xelatex', 'lualatex', 'none']
  );
  const validCategories = new Set(
    ASYMPTOTE_PRESET_CATEGORIES.filter((c) => c.id !== 'all').map((c) => c.id)
  );
  const ids = ASYMPTOTE_PRESETS.map((p) => p.id);
  assert.deepEqual(ids.slice(0, 5), [
    'damped-graph-2d',
    'cyrillic-optics-2d',
    'pure-vector-geometry',
    'vector-3d-unitcube',
    'shaded-3d-sphere-opengl',
  ]);
  assert.equal(new Set(ids).size, 10);
  for (const preset of ASYMPTOTE_PRESETS) {
    assert.ok(validCategories.has(preset.category), `invalid category for ${preset.id}`);
    assert.ok(preset.categoryRu.trim().length > 0);
    assert.ok(preset.source.trim().length > 0);
  }

  const preset3d = ASYMPTOTE_PRESETS.find((p) => p.id === 'vector-3d-unitcube');
  assert.ok(preset3d);
  assert.equal(preset3d.texBackend, 'none');
  assert.match(preset3d.source, /import three;/);
  assert.match(preset3d.source, /settings\.render\s*=\s*0;/);

  const presetGl = ASYMPTOTE_PRESETS.find((p) => p.id === 'shaded-3d-sphere-opengl');
  assert.ok(presetGl);
  assert.equal(presetGl.texBackend, 'none');
  assert.match(presetGl.source, /settings\.prc\s*=\s*false;/);
  assert.match(presetGl.source, /settings\.render\s*=\s*4;/);

  const helix = ASYMPTOTE_PRESETS.find((p) => p.id === 'vector-3d-helix-field');
  assert.ok(helix);
  assert.equal(helix.texBackend, 'none');
  assert.match(helix.source, /settings\.render\s*=\s*0;/);
  assert.match(helix.source, /import graph3;/);

  const paraboloid = ASYMPTOTE_PRESETS.find((p) => p.id === 'shaded-3d-paraboloid-opengl');
  assert.ok(paraboloid);
  assert.equal(paraboloid.texBackend, 'none');
  assert.match(paraboloid.source, /settings\.prc\s*=\s*false;/);
  assert.match(paraboloid.source, /settings\.render\s*=\s*4;/);

  const fourier = ASYMPTOTE_PRESETS.find((p) => p.id === 'fourier-harmonics-2d');
  assert.ok(fourier);
  assert.match(fourier.shortHintRu, /S9/);
});

test('scanAsymptoteDependencies parses import/include/from while ignoring comments and strings', () => {
  const src = [
    '// import commented_out;',
    '/* multiline',
    '   include "also_commented.asy";',
    '*/',
    'import graph;',
    'import helper as h;',
    'import "sub/util.asy";',
    'from "lib/vec" access norm;',
    'include "common/defs.asy";',
    'label("import not_a_dep; // ok", (0,0));',
    'import "../escape.asy";',
    'include "/abs/path.asy";',
    'import "C:\\win\\abs.asy";',
    'import helper;',
  ].join('\n');

  const deps = scanAsymptoteDependencies(src);
  assert.deepEqual(
    deps.map((d) => ({
      kind: d.kind,
      resolvedPath: d.resolvedPath,
      isStdlib: d.isStdlib,
      isRelativeSafe: d.isRelativeSafe,
      line: d.line,
    })),
    [
      { kind: 'import', resolvedPath: 'graph', isStdlib: true, isRelativeSafe: true, line: 5 },
      { kind: 'import', resolvedPath: 'helper.asy', isStdlib: false, isRelativeSafe: true, line: 6 },
      { kind: 'import', resolvedPath: 'sub/util.asy', isStdlib: false, isRelativeSafe: true, line: 7 },
      { kind: 'from-access', resolvedPath: 'lib/vec.asy', isStdlib: false, isRelativeSafe: true, line: 8 },
      { kind: 'include', resolvedPath: 'common/defs.asy', isStdlib: false, isRelativeSafe: true, line: 9 },
      { kind: 'import', resolvedPath: '../escape.asy', isStdlib: false, isRelativeSafe: false, line: 11 },
      { kind: 'include', resolvedPath: '/abs/path.asy', isStdlib: false, isRelativeSafe: false, line: 12 },
      { kind: 'import', resolvedPath: 'C:/win/abs.asy', isStdlib: false, isRelativeSafe: false, line: 13 },
    ]
  );

  assert.deepEqual(collectLocalAsymptoteDependencyPaths(deps), [
    'helper.asy',
    'sub/util.asy',
    'lib/vec.asy',
    'common/defs.asy',
    '../escape.asy',
    '/abs/path.asy',
    'C:/win/abs.asy',
  ]);
});

test('scanAsymptoteDependencies preserves case-sensitive files, handles {}-blocks, and flags pre-extension traversal', () => {
  const src = [
    'import "Foo.asy";',
    'import "foo.asy";',
    'if (true) { include "scoped/mod.asy"; }',
    '{ import inline_mod; }',
    'import "sub/..";',
  ].join('\n');
  const deps = scanAsymptoteDependencies(src);
  assert.deepEqual(
    deps.map((d) => ({
      kind: d.kind,
      resolvedPath: d.resolvedPath,
      isRelativeSafe: d.isRelativeSafe,
      line: d.line,
    })),
    [
      { kind: 'import', resolvedPath: 'Foo.asy', isRelativeSafe: true, line: 1 },
      { kind: 'import', resolvedPath: 'foo.asy', isRelativeSafe: true, line: 2 },
      { kind: 'include', resolvedPath: 'scoped/mod.asy', isRelativeSafe: true, line: 3 },
      { kind: 'import', resolvedPath: 'inline_mod.asy', isRelativeSafe: true, line: 4 },
      { kind: 'import', resolvedPath: 'sub/...asy', isRelativeSafe: false, line: 5 },
    ]
  );
});

test('canExportCurrentAsymptotePdf fails closed on missing PDF, source mismatch, or backend mismatch', () => {
  const src = 'size(4cm);\ndraw((0,0)--(1,1));\n';
  const digest = computeSourceDigest(src);

  assert.equal(
    canExportCurrentAsymptotePdf(null, digest, src, 'none', 'none').allowed,
    false
  );
  assert.equal(
    canExportCurrentAsymptotePdf('   ', digest, src, 'none', 'none').allowed,
    false
  );
  assert.equal(
    canExportCurrentAsymptotePdf('JVBERi0=', digest, src + '% edit', 'none', 'none').allowed,
    false
  );
  assert.equal(
    canExportCurrentAsymptotePdf('JVBERi0=', digest, src, 'xelatex', 'none').allowed,
    false
  );
  assert.equal(
    canExportCurrentAsymptotePdf('JVBERi0=', null, src, 'none', 'none').allowed,
    false
  );

  const ok = canExportCurrentAsymptotePdf('JVBERi0=', digest, src, 'xelatex', 'xelatex');
  assert.equal(ok.allowed, true);
  assert.equal(ok.currentSourceSha256, digest);

  const blockedByDep = canExportCurrentAsymptotePdf(
    'JVBERi0=',
    digest,
    src,
    'xelatex',
    'xelatex',
    'Зависимость helper.asy изменилась после сборки.'
  );
  assert.equal(blockedByDep.allowed, false);
  assert.match(blockedByDep.reasonRu, /helper\.asy/);
});

test('parseAsymptoteColumnFromMessage extracts 1-based column from Rust diagnostic text', () => {
  assert.equal(parseAsymptoteColumnFromMessage("колонка 1: no matching variable 'foo'"), 1);
  assert.equal(parseAsymptoteColumnFromMessage('  колонка 14: syntax error'), 14);
  assert.equal(parseAsymptoteColumnFromMessage('колонка 0: bad'), null);
  assert.equal(parseAsymptoteColumnFromMessage('error: could not load module'), null);
});

test('lineColumnToOffset jumps accurately with LF and CRLF line endings', () => {
  const lf = 'abc\ndefg\nhi';
  assert.equal(lineColumnToOffset(lf, 1, 1), 0);
  assert.equal(lineColumnToOffset(lf, 2, 3), 6);
  assert.equal(lineColumnToOffset(lf, 3, 99), lf.length);

  const crlf = 'abc\r\ndefg\r\nhi';
  assert.equal(lineColumnToOffset(crlf, 2, 1), 5);
  assert.equal(lineColumnToOffset(crlf, 2, 10), 9); // stops before \r\n
});

test('restoreAsymptoteLineEnding preserves CRLF, LF, and mixed pastes', () => {
  assert.equal(restoreAsymptoteLineEnding('a\nb\nc', 'LF'), 'a\nb\nc');
  assert.equal(restoreAsymptoteLineEnding('a\nb\nc', 'CRLF'), 'a\r\nb\r\nc');
  assert.equal(restoreAsymptoteLineEnding('a\r\nb\nc', 'CRLF'), 'a\r\nb\r\nc');
  assert.equal(restoreAsymptoteLineEnding('a\r\nb\nc', 'LF'), 'a\nb\nc');
});

test('isDiagnosticForActiveAsymptoteBuffer matches active file and rejects included modules', () => {
  assert.equal(isDiagnosticForActiveAsymptoteBuffer(null, null), true);
  assert.equal(isDiagnosticForActiveAsymptoteBuffer('', '/tmp/plot.asy'), true);
  assert.equal(isDiagnosticForActiveAsymptoteBuffer('./figure.asy', null), true);
  assert.equal(isDiagnosticForActiveAsymptoteBuffer('figure.asy', null), true);
  assert.equal(
    isDiagnosticForActiveAsymptoteBuffer('C:\\figs\\Plot.ASY', 'c:/figs/plot.asy'),
    true
  );
  assert.equal(
    isDiagnosticForActiveAsymptoteBuffer('/tmp/dir/helper.asy', '/tmp/dir/plot.asy'),
    false
  );
  assert.equal(isDiagnosticForActiveAsymptoteBuffer('./helper.asy', null), false);
  assert.equal(diagnosticFileBadge('./helper.asy'), 'helper.asy');
  assert.equal(diagnosticFileBadge('  '), null);
});

test('formatPhysicalPdfDimensionsRu converts pt to mm and rejects non-positive/non-finite sizes', () => {
  assert.equal(formatPhysicalPdfDimensionsRu(0, 100), null);
  assert.equal(formatPhysicalPdfDimensionsRu(-10, 50), null);
  assert.equal(formatPhysicalPdfDimensionsRu(Number.NaN, 50), null);
  assert.equal(
    formatPhysicalPdfDimensionsRu(198.425, 127.559),
    '198.4 × 127.6 pt (70.0 × 45.0 мм)'
  );
});

test('computeAsymptoteLineDiff computes exact LCS rows and handles bounded fallback', () => {
  const same = computeAsymptoteLineDiff('a\nb', 'a\nb');
  assert.equal(same.addedCount, 0);
  assert.equal(same.removedCount, 0);
  assert.equal(same.truncated, false);

  const lcs = computeAsymptoteLineDiff('size(4cm);\ndraw(a);\nlabel("x");', 'size(6cm);\ndraw(a);\nlabel("x");\n// ok');
  assert.equal(lcs.removedCount, 1);
  assert.equal(lcs.addedCount, 2);
  assert.equal(lcs.truncated, false);
  assert.equal(lcs.rows[0].kind, 'removed');
  assert.equal(lcs.rows[1].kind, 'added');
  assert.equal(lcs.rows[2].kind, 'same');

  const fb = computeAsymptoteLineDiff('a\nb\nc', 'a\nX\nc', 1);
  assert.equal(fb.truncated, true);
  assert.equal(fb.removedCount, 1);
  assert.equal(fb.addedCount, 1);
});
