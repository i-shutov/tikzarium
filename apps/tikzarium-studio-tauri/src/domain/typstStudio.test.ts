import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSourceDigest } from './sourceDigest';
import {
  TYPST_F1_CATALOG,
  TYPST_PRESET_CATEGORIES,
  TYPST_PRESETS,
  canExportCurrentTypstPdf,
  collectLocalTypstDependencyPaths,
  createTypstHistory,
  formatPhysicalTypstPdfDimensionsRu,
  isDiagnosticForActiveTypstBuffer,
  parseTypstColumnFromMessage,
  pushTypstHistory,
  redoTypstHistory,
  resolveTypstF1AtCursor,
  restoreTypstLineEnding,
  scanTypstDependencies,
  toggleTypstLineComments,
  undoTypstHistory,
} from './typstStudio';

test('TYPST_PRESETS provides 6 categorized presets (4 CeTZ + 2 pure Typst)', () => {
  assert.equal(TYPST_PRESETS.length, 6);
  const validCategories = new Set(
    TYPST_PRESET_CATEGORIES.filter((c) => c.id !== 'all').map((c) => c.id)
  );
  const ids = TYPST_PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, 6);
  assert.equal(TYPST_PRESETS.filter((p) => p.usesCetz).length, 4);
  assert.equal(TYPST_PRESETS.filter((p) => !p.usesCetz).length, 2);
  for (const preset of TYPST_PRESETS) {
    assert.ok(validCategories.has(preset.category));
    assert.ok(preset.source.trim().length > 0);
  }
});

test('TYPST_F1_CATALOG exposes 12 Russian entries and resolves tokens at cursor', () => {
  assert.equal(TYPST_F1_CATALOG.length, 12);
  const src = '#cetz.canvas({ line((0, 0), (1, 1)) })';
  assert.equal(resolveTypstF1AtCursor(src, 3)?.id, 'cetz-canvas');
  assert.equal(resolveTypstF1AtCursor(src, 17)?.id, 'cetz-line');
  assert.equal(resolveTypstF1AtCursor('plain text', 2), null);
});

test('scanTypstDependencies handles packages, local imports/includes/image/read, nested comments, and traversal', () => {
  const src = [
    '// #import "commented.typ": *',
    '/* outer /* nested #include "hidden.typ" */ still comment */',
    '#import "@preview/cetz:0.5.3"',
    '#import "helper.typ": amp',
    '#include "chapters/sec1.typ"',
    '#image("figs/logo.svg")',
    '#read("data/curve.csv")',
    '#import "Foo.typ": a',
    '#import "foo.typ": b',
    '#import "../escape.typ": bad',
    '#import "/abs/path.typ": bad2',
    '#import "C:\\win\\abs.typ": bad3',
    '#let msg = "#import \\"fake.typ\\""',
  ].join('\n');

  const deps = scanTypstDependencies(src);
  assert.deepEqual(
    deps.map((d) => ({
      kind: d.kind,
      resolvedPath: d.resolvedPath,
      isPackage: d.isPackage,
      isRelativeSafe: d.isRelativeSafe,
      line: d.line,
    })),
    [
      { kind: 'import', resolvedPath: '@preview/cetz:0.5.3', isPackage: true, isRelativeSafe: true, line: 3 },
      { kind: 'import', resolvedPath: 'helper.typ', isPackage: false, isRelativeSafe: true, line: 4 },
      { kind: 'include', resolvedPath: 'chapters/sec1.typ', isPackage: false, isRelativeSafe: true, line: 5 },
      { kind: 'image', resolvedPath: 'figs/logo.svg', isPackage: false, isRelativeSafe: true, line: 6 },
      { kind: 'read', resolvedPath: 'data/curve.csv', isPackage: false, isRelativeSafe: true, line: 7 },
      { kind: 'import', resolvedPath: 'Foo.typ', isPackage: false, isRelativeSafe: true, line: 8 },
      { kind: 'import', resolvedPath: 'foo.typ', isPackage: false, isRelativeSafe: true, line: 9 },
      { kind: 'import', resolvedPath: '../escape.typ', isPackage: false, isRelativeSafe: false, line: 10 },
      { kind: 'import', resolvedPath: '/abs/path.typ', isPackage: false, isRelativeSafe: false, line: 11 },
      { kind: 'import', resolvedPath: 'C:/win/abs.typ', isPackage: false, isRelativeSafe: false, line: 12 },
    ]
  );

  assert.deepEqual(collectLocalTypstDependencyPaths(deps), [
    'helper.typ',
    'chapters/sec1.typ',
    'figs/logo.svg',
    'data/curve.csv',
    'Foo.typ',
    'foo.typ',
    '../escape.typ',
    '/abs/path.typ',
    'C:/win/abs.typ',
  ]);
});

test('canExportCurrentTypstPdf fails closed on missing PDF, mismatch, or stale dependency', () => {
  const src = '#set page(width: auto)\nПривет';
  const digest = computeSourceDigest(src);
  assert.equal(canExportCurrentTypstPdf(null, digest, src).allowed, false);
  assert.equal(canExportCurrentTypstPdf('JVBERi0=', digest, src + '!', null).allowed, false);
  assert.equal(
    canExportCurrentTypstPdf('JVBERi0=', digest, src, 'helper.typ изменился').allowed,
    false
  );
  assert.equal(canExportCurrentTypstPdf('JVBERi0=', digest, src).allowed, true);
});

test('Typst history, comments, CRLF, column parser, and active buffer diagnostic guard', () => {
  let stack = createTypstHistory('a', 'init');
  stack = pushTypstHistory(stack, 'ab', 2, 'edit1', 100);
  const undone = undoTypstHistory(stack);
  assert.ok(undone);
  assert.equal(undone.entry.textLf, 'a');
  const redone = redoTypstHistory(undone.stack);
  assert.ok(redone);
  assert.equal(redone.entry.textLf, 'ab');

  const commented = toggleTypstLineComments('line1\nline2', 0, 11);
  assert.equal(commented.textLf, '// line1\n// line2');
  const uncommented = toggleTypstLineComments(commented.textLf, 0, commented.textLf.length);
  assert.equal(uncommented.textLf, 'line1\nline2');

  assert.equal(restoreTypstLineEnding('a\nb', 'CRLF'), 'a\r\nb');
  assert.equal(parseTypstColumnFromMessage('колонка 7: unknown variable'), 7);
  assert.equal(isDiagnosticForActiveTypstBuffer('<stdin>', '/tmp/x.typ'), true);
  assert.equal(isDiagnosticForActiveTypstBuffer('/tmp/helper.typ', '/tmp/x.typ'), false);
  assert.equal(isDiagnosticForActiveTypstBuffer('sub/main.typ', '/proj/main.typ'), false);
  assert.equal(isDiagnosticForActiveTypstBuffer('figure.typ', null), false);
  assert.equal(isDiagnosticForActiveTypstBuffer('/proj/main.typ', '/proj/main.typ'), true);
  assert.equal(
    formatPhysicalTypstPdfDimensionsRu(144, 72),
    '144.0 × 72.0 pt (50.8 × 25.4 мм)'
  );
});

test('scanTypstDependencies ignores identifier suffixes and handles multiline image/read', () => {
  const src = [
    '#spread("not_a_read.txt")',
    '#my_image("not_an_image.png")',
    '#image(',
    '  "figs/multi.svg",',
    ')',
    '#read(',
    '  "data/multi.csv",',
    ')',
  ].join('\n');
  const deps = scanTypstDependencies(src);
  assert.deepEqual(
    deps.map((d) => ({ kind: d.kind, resolvedPath: d.resolvedPath, line: d.line })),
    [
      { kind: 'image', resolvedPath: 'figs/multi.svg', line: 3 },
      { kind: 'read', resolvedPath: 'data/multi.csv', line: 6 },
    ]
  );
});
