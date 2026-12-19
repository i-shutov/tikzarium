import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASYMPTOTE_PRESETS,
  ASYMPTOTE_TEX_BACKENDS,
  canExportCurrentAsymptotePdf,
  computeAsymptoteLineDiff,
  diagnosticFileBadge,
  formatPhysicalPdfDimensionsRu,
  isDiagnosticForActiveAsymptoteBuffer,
  lineColumnToOffset,
  parseAsymptoteColumnFromMessage,
  restoreAsymptoteLineEnding,
} from './asymptoteStudio';
import { computeSourceDigest } from './sourceDigest';

test('ASYMPTOTE_PRESETS includes 5 verified presets covering xelatex, none, vector 3D, and OpenGL 3D', () => {
  assert.equal(ASYMPTOTE_PRESETS.length, 5);
  assert.deepEqual(
    ASYMPTOTE_TEX_BACKENDS.map((b) => b.id),
    ['xelatex', 'lualatex', 'none']
  );
  const ids = ASYMPTOTE_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, [
    'damped-graph-2d',
    'cyrillic-optics-2d',
    'pure-vector-geometry',
    'vector-3d-unitcube',
    'shaded-3d-sphere-opengl',
  ]);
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
