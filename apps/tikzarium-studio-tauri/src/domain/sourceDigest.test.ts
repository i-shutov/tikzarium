import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { computeSourceDigest, isSourceBoundary, isWellFormedUnicode } from './sourceDigest';
import { applyCheckedLineRangePatch, applyCheckedSourcePatch } from './sourcePatchEngine';

function nodeSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

test('computeSourceDigest matches node:crypto SHA-256 across boundaries, Unicode, CRLF/LF, and 10k buffer', () => {
  const samples: string[] = [
    '',
    'a',
    'abc',
    '\\draw (0,0) -- (1,1);',
    'Кириллица: график функции α²+β² и интеграл ∫, ракета 🚀',
    'line1\r\nline2\r\nα²+β² 🚀\r\n',
    'line1\nline2\nα²+β² 🚀\n',
  ];

  // Exact single-block and multi-block padding boundaries (55, 56, 63, 64, 65 and 119..129 bytes)
  for (const n of [54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129]) {
    samples.push('x'.repeat(n));
  }

  // Multibyte boundaries hitting padding transitions around 55..65 bytes
  samples.push('α'.repeat(27) + 'a'); // 55 bytes
  samples.push('α'.repeat(28)); // 56 bytes
  samples.push('🚀'.repeat(14)); // 56 bytes
  samples.push('🚀'.repeat(16)); // 64 bytes
  samples.push('∫'.repeat(21) + 'x'); // 64 bytes
  samples.push('∫'.repeat(21) + 'xy'); // 65 bytes

  // 10k-line (~1.2 MiB) buffer
  const lines10k: string[] = [];
  for (let i = 0; i < 10_000; i++) {
    lines10k.push(
      `\\draw[semithick, blue!75!black] (0.123, 1.456) -- (2.789, 3.012); % id=${String(i).padStart(6, '0')} α²+β² 🚀 g3-padding-line-${String(i).padStart(10, '0')}`
    );
  }
  samples.push(lines10k.join('\n') + '\n');

  for (const sample of samples) {
    assert.equal(computeSourceDigest(sample), nodeSha256(sample));
  }
});

test('computeSourceDigest 2-slot cache never collides across repeated and same-length edits', () => {
  const base = 'A'.repeat(2048) + 'MARKER' + 'B'.repeat(2048);
  const s1 = base.replace('MARKER', 'MARK_1');
  const s2 = base.replace('MARKER', 'MARK_2');
  const s3 = base.replace('MARKER', 'MARK_3');
  const s4 = 'Z' + s1.slice(1);
  const s5 = s1.slice(0, -1) + 'Z';

  // Populate and exercise MRU hits + evictions
  assert.equal(computeSourceDigest(s1), nodeSha256(s1));
  assert.equal(computeSourceDigest(s1), nodeSha256(s1));
  assert.equal(computeSourceDigest(s2), nodeSha256(s2));
  assert.equal(computeSourceDigest(s1), nodeSha256(s1)); // slot-1 promotion hit
  assert.equal(computeSourceDigest(s3), nodeSha256(s3)); // evicts s2
  assert.equal(computeSourceDigest(s2), nodeSha256(s2)); // recomputes s2 cleanly
  assert.equal(computeSourceDigest(s4), nodeSha256(s4)); // same length, diff at start
  assert.equal(computeSourceDigest(s5), nodeSha256(s5)); // same length, diff at end
  assert.equal(computeSourceDigest(''), nodeSha256(''));
  assert.equal(computeSourceDigest(''), nodeSha256(''));
});

test('isWellFormedUnicode and isSourceBoundary handle surrogates, CRLF, and 1-slot cache', () => {
  const valid = 'Кириллица α²+β² 🚀 ∫';
  const badHigh = 'abc\ud800def';
  const badLow = 'abc\udfffdef';

  assert.equal(isWellFormedUnicode(valid), true);
  assert.equal(isWellFormedUnicode(valid), true);
  assert.equal(isWellFormedUnicode(badHigh), false);
  assert.equal(isWellFormedUnicode(badHigh), false);
  assert.equal(isWellFormedUnicode(badLow), false);

  const astralAndCrlf = 'a🚀\r\nb';
  // 🚀 is at indices 1..2 (length 2)
  assert.equal(isSourceBoundary(astralAndCrlf, 1), true);
  assert.equal(isSourceBoundary(astralAndCrlf, 2), false);
  assert.equal(isSourceBoundary(astralAndCrlf, 3), true);
  // \r\n is at indices 3..4
  assert.equal(isSourceBoundary(astralAndCrlf, 4), false);
  assert.equal(isSourceBoundary(astralAndCrlf, 5), true);
});

test('applyCheckedSourcePatch byteDelta matches UTF-8 byte delta for ASCII, Cyrillic, emoji, and CRLF', () => {
  const docLf = '\\node at (0,0) {LABEL};\n\\draw (0,0) -- (1,1);\n';
  const docCrlf = '\\node at (0,0) {LABEL};\r\n\\draw (0,0) -- (1,1);\r\n';

  const replacements = [
    'ASCII_TEXT',
    'Кириллица α²+β²',
    '🚀∫🔥',
    'строка1\nстрока2 🚀',
    '',
  ];

  for (const doc of [docLf, docCrlf]) {
    const startOffset = doc.indexOf('LABEL');
    const endOffset = startOffset + 'LABEL'.length;
    for (const replacement of replacements) {
      const beforeDigest = computeSourceDigest(doc);
      const res = applyCheckedSourcePatch(
        doc,
        {
          startOffset,
          endOffset,
          replacement,
          descriptionRu: `test byteDelta ${replacement}`,
        },
        beforeDigest
      );
      assert.equal(res.ok, true, res.errorRu);
      assert.equal(res.afterDigest, nodeSha256(res.nextSource));
      assert.equal(
        res.byteDelta,
        Buffer.byteLength(res.nextSource, 'utf8') - Buffer.byteLength(doc, 'utf8')
      );
    }
  }

  // Also verify line-range patch spans and byteDelta
  const lineDoc = 'first\nsecond\nthird 🚀\nfourth';
  const lineRes = applyCheckedLineRangePatch(lineDoc, 2, 3, ['вторая α²', 'третья ∫'], 'replace lines 2..3');
  assert.equal(lineRes.ok, true, lineRes.errorRu);
  assert.equal(lineRes.changedStartLine, 2);
  assert.equal(lineRes.changedEndLine, 3);
  assert.equal(
    lineRes.byteDelta,
    Buffer.byteLength(lineRes.nextSource, 'utf8') - Buffer.byteLength(lineDoc, 'utf8')
  );
});
