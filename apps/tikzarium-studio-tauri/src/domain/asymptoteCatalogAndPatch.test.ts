import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASYMPTOTE_F1_CATALOG,
  canRedoAsymptoteHistory,
  canUndoAsymptoteHistory,
  createAsymptoteHistory,
  pushAsymptoteHistory,
  redoAsymptoteHistory,
  resolveAsymptoteF1AtCursor,
  scanAsymptoteEditableLiterals,
  undoAsymptoteHistory,
  validateAndApplyAsymptoteLiteralPatch,
} from './asymptoteCatalogAndPatch';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';

test('ASYMPTOTE_F1_CATALOG exposes all 14 entries with verified Asymptote 2.87 defaults', () => {
  assert.equal(ASYMPTOTE_F1_CATALOG.length, 14);

  const ids = ASYMPTOTE_F1_CATALOG.map((e) => e.id);
  assert.deepEqual(ids, [
    'size',
    'draw',
    'filldraw',
    'label',
    'dot',
    'import-graph',
    'xaxis-yaxis',
    'import-three',
    'settings-render',
    'settings-prc',
    'settings-outformat',
    'texpreamble',
    'arrow',
    'safe-flags',
  ]);

  const byId = new Map(ASYMPTOTE_F1_CATALOG.map((e) => [e.id, e]));
  for (const entry of ASYMPTOTE_F1_CATALOG) {
    assert.equal(entry.engineVersion, 'Asymptote 2.87');
    assert.ok(entry.manualSectionRu.length > 0);
    assert.ok(entry.verifiedDefault.length > 0);
    assert.ok(entry.syntax.length > 0);
    assert.ok(entry.effectRu.length > 0);
    assert.ok(entry.limitationsRu.length > 0);
  }

  assert.match(byId.get('settings-render')!.verifiedDefault, /^-1\b/);
  assert.match(byId.get('settings-prc')!.verifiedDefault, /^false\b/);
  assert.match(byId.get('import-graph')!.verifiedDefault, /^UNKNOWN\b/);
  assert.equal(byId.get('settings-outformat')!.verifiedDefault, '""');
  assert.equal(byId.get('texpreamble')!.verifiedDefault, '""');
  assert.match(byId.get('size')!.verifiedDefault, /keepAspect=true/);
  assert.match(byId.get('safe-flags')!.verifiedDefault, /safe=true/);
  assert.match(byId.get('safe-flags')!.verifiedDefault, /globalwrite=false/);
});

test('resolveAsymptoteF1AtCursor resolves dotted tokens, imports, aliases, and returns null on unknown/whitespace', () => {
  const src = [
    'import three;',
    'settings.render = 0;',
    'xaxis("$t$", BottomTop);',
    'draw(unitcube, blue + 0.7pt);',
    'unknownSymbol   ',
  ].join('\n');

  const importIdx = src.indexOf('import three;') + 2;
  assert.equal(resolveAsymptoteF1AtCursor(src, importIdx)?.id, 'import-three');

  const threeIdx = src.indexOf('three');
  assert.equal(resolveAsymptoteF1AtCursor(src, threeIdx + 2)?.id, 'import-three');

  const renderIdx = src.indexOf('settings.render');
  assert.equal(resolveAsymptoteF1AtCursor(src, renderIdx + 3)?.id, 'settings-render');
  assert.equal(resolveAsymptoteF1AtCursor(src, renderIdx + 10)?.id, 'settings-render');

  const xaxisIdx = src.indexOf('xaxis');
  assert.equal(resolveAsymptoteF1AtCursor(src, xaxisIdx + 1)?.id, 'xaxis-yaxis');

  const unitcubeIdx = src.indexOf('unitcube');
  assert.equal(resolveAsymptoteF1AtCursor(src, unitcubeIdx + 4)?.id, 'import-three');

  const unknownIdx = src.indexOf('unknownSymbol');
  assert.equal(resolveAsymptoteF1AtCursor(src, unknownIdx + 3), null);

  // Whitespace at end of line
  assert.equal(resolveAsymptoteF1AtCursor(src, src.length - 1), null);
  assert.equal(resolveAsymptoteF1AtCursor('   \n   ', 1), null);
  assert.equal(resolveAsymptoteF1AtCursor('', 0), null);

  // Case-insensitive fallback
  assert.equal(resolveAsymptoteF1AtCursor('XAXIS("$x$");', 2)?.id, 'xaxis-yaxis');
  assert.equal(resolveAsymptoteF1AtCursor('asy -safe', 6)?.id, 'safe-flags');
});

test('scanAsymptoteEditableLiterals ignores comments/strings with escapes and preserves LF/CRLF offsets', () => {
  const lf = [
    '// size(9cm); settings.render = 7;',
    '/* multi-line',
    '   settings.render = 8; size(5cm); */',
    'label("size(3cm) \\"escaped\\" \\\\", (0,0)); size(7cm, 4.5cm, IgnoreAspect);',
    'label(\'settings.prc = true;\', (1,0));',
    'settings.prc = false;',
    'settings.render = 0;',
    'draw(graph(f, 0, 3, n=180), blue + 1.1pt);',
  ].join('\n');

  const scanLf = scanAsymptoteEditableLiterals(lf);
  assert.equal(scanLf.sourceDigest, computeSourceDigest(lf));
  assert.equal(scanLf.opaqueNotices.length, 0);

  // Verify exact slice equality and unique IDs for every literal
  const ids = new Set<string>();
  for (const lit of scanLf.literals) {
    assert.ok(!ids.has(lit.id), `duplicate literal id: ${lit.id}`);
    ids.add(lit.id);
    assert.equal(lf.slice(lit.startOffset, lit.endOffset), lit.currentValue);
    assert.equal(lit.confidence, 'lexical');
  }

  assert.deepEqual(
    scanLf.literals.map((l) => [l.kind, l.currentValue, l.unit, l.line]),
    [
      ['size-width', '7cm', 'cm', 4],
      ['size-height', '4.5cm', 'cm', 4],
      ['settings-prc', 'false', '', 6],
      ['settings-render', '0', '', 7],
      ['graph-samples-n', '180', '', 8],
      ['pen-linewidth', '1.1pt', 'pt', 8],
    ]
  );

  // Identical results with CRLF line endings and exact slice matching
  const crlf = lf.replace(/\n/g, '\r\n');
  const scanCrlf = scanAsymptoteEditableLiterals(crlf);
  assert.equal(scanCrlf.sourceDigest, computeSourceDigest(crlf));
  assert.notEqual(scanCrlf.sourceDigest, scanLf.sourceDigest);
  assert.equal(scanCrlf.literals.length, scanLf.literals.length);
  for (const lit of scanCrlf.literals) {
    assert.equal(crlf.slice(lit.startOffset, lit.endOffset), lit.currentValue);
  }
  assert.deepEqual(
    scanCrlf.literals.map((l) => [l.kind, l.currentValue, l.line]),
    scanLf.literals.map((l) => [l.kind, l.currentValue, l.line])
  );
});

test('scanAsymptoteEditableLiterals records OPAQUE notices and caps pen-linewidth at 8', () => {
  const src = [
    'size(2*w);',
    'settings.render = myVar;',
    'draw(graph(f, 0, 1, n=9999), 1pt);',
    'draw(a, blue + 0.5pt);',
    'draw(b, red + 0.6pt);',
    'draw(c, green + 0.7pt);',
    'draw(d, black + 0.8pt);',
    'draw(e, gray + 0.9pt);',
    'draw(f, cyan + 1.0pt);',
    'draw(g, orange + 1.2bp);',
    'draw(h, purple + 1.3bp);',
    'draw(i, brown + 1.4pt);',
    'foo.size(5cm);',
    'label("Точка 😀", (0,0)); size(6cm);',
  ].join('\n');

  const scan = scanAsymptoteEditableLiterals(src);
  assert.ok(scan.opaqueNotices.some((n) => n.line === 1 && n.reasonRu.includes('OPAQUE')));
  assert.ok(scan.opaqueNotices.some((n) => n.line === 2 && n.reasonRu.includes('OPAQUE')));
  assert.ok(scan.opaqueNotices.some((n) => n.line === 3 && n.reasonRu.includes('OPAQUE')));

  const penLiterals = scan.literals.filter((l) => l.kind === 'pen-linewidth');
  assert.equal(penLiterals.length, 8);
  assert.deepEqual(
    penLiterals.map((l) => l.currentValue),
    ['1pt', '0.5pt', '0.6pt', '0.7pt', '0.8pt', '0.9pt', '1.0pt', '1.2bp']
  );

  // Surrogate pair in string before size(6cm) must not shift offset; foo.size(5cm) skipped
  const sizeWidths = scan.literals.filter((l) => l.kind === 'size-width');
  assert.equal(sizeWidths.length, 1);
  assert.equal(sizeWidths[0].currentValue, '6cm');
  assert.equal(src.slice(sizeWidths[0].startOffset, sizeWidths[0].endOffset), '6cm');
});

test('validateAndApplyAsymptoteLiteralPatch validates strictly, fails closed on stale/mismatch, preserves CRLF and round-trips inverse patch', () => {
  const crlf = [
    '// Комментарий с кириллицей',
    'settings.prc = false;',
    'settings.render = 0;',
    'size(7cm, 4.5cm, IgnoreAspect);',
    'draw(graph(f, 0, 3, n=180), blue + 1.1pt);',
    '',
  ].join('\r\n');

  const originalDigest = computeSourceDigest(crlf);
  const scan = scanAsymptoteEditableLiterals(crlf);
  const byKind = (k: string) => scan.literals.find((l) => l.kind === k)!;

  // Reject invalid values
  assert.equal(validateAndApplyAsymptoteLiteralPatch(crlf, originalDigest, byKind('size-width'), '0cm').ok, false);
  assert.equal(validateAndApplyAsymptoteLiteralPatch(crlf, originalDigest, byKind('settings-render'), '-2').ok, false);
  assert.equal(validateAndApplyAsymptoteLiteralPatch(crlf, originalDigest, byKind('settings-render'), '99').ok, false);
  assert.equal(validateAndApplyAsymptoteLiteralPatch(crlf, originalDigest, byKind('settings-prc'), 'abc').ok, false);
  assert.equal(validateAndApplyAsymptoteLiteralPatch(crlf, originalDigest, byKind('graph-samples-n'), '1').ok, false);
  assert.equal(validateAndApplyAsymptoteLiteralPatch(crlf, originalDigest, byKind('graph-samples-n'), '9999').ok, false);

  // Reject stale digest
  const staleRes = validateAndApplyAsymptoteLiteralPatch(
    crlf,
    '0'.repeat(64),
    byKind('size-width'),
    '9cm'
  );
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.nextSource, crlf);

  // Reject mismatched currentValue
  const badLiteral = { ...byKind('size-width'), currentValue: '999cm' };
  const mismatchRes = validateAndApplyAsymptoteLiteralPatch(
    crlf,
    originalDigest,
    badLiteral,
    '9cm'
  );
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.nextSource, crlf);

  // Valid patch keeping implicit unit when omitted, preserving CRLF verbatim
  const okSize = validateAndApplyAsymptoteLiteralPatch(
    crlf,
    originalDigest,
    byKind('size-width'),
    '8.5'
  );
  assert.equal(okSize.ok, true);
  assert.equal(okSize.lineEnding, '\r\n');
  assert.ok(okSize.nextSource.includes('size(8.5cm, 4.5cm, IgnoreAspect);'));
  assert.equal(okSize.nextSource.replace(/\r\n/g, '').includes('\n'), false);
  assert.equal(okSize.nextSource.replace(/\r\n/g, '').includes('\r'), false);
  assert.ok(okSize.inversePatch);

  // Inverse patch restores exact original bytes & SHA-256
  const restored = applyCheckedSourcePatch(okSize.nextSource, okSize.inversePatch!, okSize.afterDigest);
  assert.equal(restored.ok, true);
  assert.equal(restored.nextSource, crlf);
  assert.equal(restored.afterDigest, originalDigest);
});

test('AsymptoteHistoryStack coalesces typing within 600ms, separates non-coalesced edits, truncates redo, and caps maxEntries', () => {
  let stack = createAsymptoteHistory('size(5cm);', 'Исходник', 4);
  assert.equal(canUndoAsymptoteHistory(stack), false);
  assert.equal(canRedoAsymptoteHistory(stack), false);

  // No-op push
  const unchanged = pushAsymptoteHistory(stack, 'size(5cm);', 10, 'Без изменений', { nowMs: 100 });
  assert.equal(unchanged, stack);

  // Coalescing within 600ms
  stack = pushAsymptoteHistory(stack, 'size(5cm);\n// a', 15, 'Ввод', {
    coalesceKey: 'typing',
    nowMs: 1000,
  });
  stack = pushAsymptoteHistory(stack, 'size(5cm);\n// ab', 16, 'Ввод', {
    coalesceKey: 'typing',
    nowMs: 1400,
  });
  assert.equal(stack.entries.length, 2);
  assert.equal(stack.entries[1].textLf, 'size(5cm);\n// ab');

  // Separated after 600ms
  stack = pushAsymptoteHistory(stack, 'size(5cm);\n// abc', 17, 'Ввод', {
    coalesceKey: 'typing',
    nowMs: 2100,
  });
  assert.equal(stack.entries.length, 3);

  // Non-coalesced ME-L3 patch
  stack = pushAsymptoteHistory(stack, 'size(8cm);\n// abc', 17, 'ME-L3: size', {
    nowMs: 2150,
  });
  assert.equal(stack.entries.length, 4);

  // Undo & Redo roundtrip
  const u1 = undoAsymptoteHistory(stack)!;
  assert.equal(u1.entry.textLf, 'size(5cm);\n// abc');
  assert.equal(canRedoAsymptoteHistory(u1.stack), true);

  const r1 = redoAsymptoteHistory(u1.stack)!;
  assert.equal(r1.entry.textLf, 'size(8cm);\n// abc');
  assert.equal(canRedoAsymptoteHistory(r1.stack), false);

  // Undo two steps and push a new edit -> truncates redo branch
  const u2 = undoAsymptoteHistory(u1.stack)!;
  const branched = pushAsymptoteHistory(u2.stack, 'size(9cm);', 10, 'Новая ветка', { nowMs: 3000 });
  assert.equal(canRedoAsymptoteHistory(branched), false);
  assert.equal(branched.entries.length, 3);
  assert.equal(branched.entries[branched.index].textLf, 'size(9cm);');

  // Do not coalesce after undo
  const afterUndo = undoAsymptoteHistory(
    pushAsymptoteHistory(createAsymptoteHistory('v0'), 'v1', 2, 'Ввод', {
      coalesceKey: 'typing',
      nowMs: 1000,
    })
  )!;
  const freshAfterUndo = pushAsymptoteHistory(afterUndo.stack, 'v2', 2, 'Ввод', {
    coalesceKey: 'typing',
    nowMs: 1100,
  });
  assert.equal(freshAfterUndo.entries.length, 2);
  assert.equal(freshAfterUndo.entries[0].textLf, 'v0');
  assert.equal(freshAfterUndo.entries[1].textLf, 'v2');

  // maxEntries cap (4)
  let capped = branched;
  capped = pushAsymptoteHistory(capped, 'v3', 2, 'Шаг 3', { nowMs: 4000 });
  capped = pushAsymptoteHistory(capped, 'v4', 2, 'Шаг 4', { nowMs: 5000 });
  capped = pushAsymptoteHistory(capped, 'v5', 2, 'Шаг 5', { nowMs: 6000 });
  assert.equal(capped.entries.length, 4);
  assert.equal(capped.index, 3);
  assert.equal(capped.entries[3].textLf, 'v5');
});
