/**
 * Atomic, revision-checked multi-span source patch engine (TS-1).
 *
 * Guarantees:
 * - SHA-256 `expectedDigest` verification;
 * - Valid non-negative UTF-16 boundary offsets (no split surrogates, no split CRLF);
 * - Strictly disjoint spans (rejects any overlap or ambiguous duplicate empty insertion);
 * - Exact `expectedText` verification per span;
 * - Single-pass splice preserving untouched bytes, comments, and CRLF/LF;
 * - Composite `inverseItems` restoring 100% byte-identical original source (`SHA-256` match).
 */

import { computeSourceDigest, isSourceBoundary, isWellFormedUnicode } from '../sourceDigest';

export interface MultiSpanPatchItem {
  startOffset: number;
  endOffset: number;
  replacement: string;
  expectedText?: string;
  lineEndingPolicy?: 'document' | 'exact';
  descriptionRu: string;
}

export interface MultiSpanPatchResult {
  ok: boolean;
  nextSource: string;
  lineEnding: '\r\n' | '\n';
  beforeDigest: string;
  afterDigest: string;
  byteDelta: number;
  changedStartLine: number;
  changedEndLine: number;
  appliedCount: number;
  inverseItems: MultiSpanPatchItem[];
  errorRu?: string;
}

const UTF8_ENCODER = new TextEncoder();

function utf8Len(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

function detectEol(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

function normalizeEol(fragment: string, targetEol: '\r\n' | '\n'): string {
  const lf = fragment.replace(/\r\n/g, '\n');
  return targetEol === '\r\n' ? lf.replace(/\n/g, '\r\n') : lf;
}

function countLinesUpTo(source: string, offset: number): number {
  const clamped = Math.max(0, Math.min(source.length, offset));
  let line = 1;
  let pos = 0;
  while (true) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1 || nl >= clamped) break;
    line++;
    pos = nl + 1;
  }
  return line;
}

function fail(
  source: string,
  lineEnding: '\r\n' | '\n',
  beforeDigest: string,
  errorRu: string
): MultiSpanPatchResult {
  return {
    ok: false,
    nextSource: source,
    lineEnding,
    beforeDigest,
    afterDigest: beforeDigest,
    byteDelta: 0,
    changedStartLine: 1,
    changedEndLine: 1,
    appliedCount: 0,
    inverseItems: [],
    errorRu,
  };
}

/**
 * Applies multiple strictly disjoint, revision-checked patches atomically and produces
 * an exact `inverseItems` list for 1× Undo back to the byte-identical original source.
 */
export function applyMultiSpanCheckedPatch(
  source: string,
  items: readonly MultiSpanPatchItem[],
  expectedDigest?: string
): MultiSpanPatchResult {
  const lineEnding = detectEol(source);
  const beforeDigest = computeSourceDigest(source);

  if (expectedDigest !== undefined && expectedDigest !== beforeDigest) {
    return fail(
      source,
      lineEnding,
      beforeDigest,
      'Отклонён мульти-патч устаревшей ревизии исходника (несовпадение SHA-256 дайджеста).'
    );
  }

  if (!isWellFormedUnicode(source)) {
    return fail(
      source,
      lineEnding,
      beforeDigest,
      'Исходный буфер содержит некорректные UTF-16 суррогатные коды.'
    );
  }

  if (items.length === 0) {
    return {
      ok: true,
      nextSource: source,
      lineEnding,
      beforeDigest,
      afterDigest: beforeDigest,
      byteDelta: 0,
      changedStartLine: 1,
      changedEndLine: 1,
      appliedCount: 0,
      inverseItems: [],
    };
  }

  // Validate individual items first.
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (
      !isSourceBoundary(source, item.startOffset) ||
      !isSourceBoundary(source, item.endOffset) ||
      item.endOffset < item.startOffset
    ) {
      return fail(
        source,
        lineEnding,
        beforeDigest,
        `Некорректный диапазон MultiSpanPatch [${item.startOffset}..${item.endOffset}] для буфера длины ${source.length}.`
      );
    }
    if (!isWellFormedUnicode(item.replacement)) {
      return fail(
        source,
        lineEnding,
        beforeDigest,
        `Некорректный Unicode в замене фрагмента [${item.startOffset}..${item.endOffset}].`
      );
    }
    if (
      item.lineEndingPolicy !== undefined &&
      item.lineEndingPolicy !== 'document' &&
      item.lineEndingPolicy !== 'exact'
    ) {
      return fail(
        source,
        lineEnding,
        beforeDigest,
        `Недопустимая политика концов строк lineEndingPolicy в фрагменте [${item.startOffset}..${item.endOffset}].`
      );
    }
    if (item.expectedText !== undefined) {
      const actual = source.slice(item.startOffset, item.endOffset);
      if (actual !== item.expectedText) {
        return fail(
          source,
          lineEnding,
          beforeDigest,
          `Несовпадение expectedText в диапазоне [${item.startOffset}..${item.endOffset}].`
        );
      }
    }
  }

  // Sort ascending to enforce strict disjointness.
  const sortedAsc = items.slice().sort((a, b) => {
    if (a.startOffset !== b.startOffset) return a.startOffset - b.startOffset;
    return a.endOffset - b.endOffset;
  });

  for (let i = 1; i < sortedAsc.length; i++) {
    const prev = sortedAsc[i - 1];
    const curr = sortedAsc[i];
    const overlaps = curr.startOffset < prev.endOffset;
    const duplicateEmpty =
      curr.startOffset === prev.startOffset && curr.endOffset === prev.endOffset;
    if (overlaps || duplicateEmpty) {
      return fail(
        source,
        lineEnding,
        beforeDigest,
        `Обнаружено пересечение диапазонов MultiSpanPatch: [${prev.startOffset}..${prev.endOffset}] и [${curr.startOffset}..${curr.endOffset}].`
      );
    }
  }

  // Normalize replacements and verify exact splice by building from descending-ordered offsets.
  const normalized = sortedAsc.map((item) => {
    const oldSlice = source.slice(item.startOffset, item.endOffset);
    const replacement =
      item.lineEndingPolicy === 'exact' || item.replacement === oldSlice
        ? item.replacement
        : normalizeEol(item.replacement, lineEnding);
    return { item, oldSlice, replacement };
  });

  // Assemble in ascending order (O(N), equivalent to descending splice with disjoint spans).
  const chunks: string[] = [];
  let cursor = 0;
  for (let i = 0; i < normalized.length; i++) {
    const { item, replacement } = normalized[i];
    if (item.startOffset > cursor) {
      chunks.push(source.slice(cursor, item.startOffset));
    }
    if (replacement.length > 0) {
      chunks.push(replacement);
    }
    cursor = item.endOffset;
  }
  if (cursor < source.length) {
    chunks.push(source.slice(cursor));
  }
  const nextSource = chunks.join('');

  // Build exact inverse items in ascending order (using cumulative delta in `nextSource`)
  // and verify no patch seam creates a split CRLF or surrogate pair in `nextSource`.
  const inverseItems: MultiSpanPatchItem[] = [];
  let delta = 0;
  let byteDelta = 0;
  let lastNextEnd = 0;

  for (let i = 0; i < normalized.length; i++) {
    const { item, oldSlice, replacement } = normalized[i];
    const newStart = item.startOffset + delta;
    const newEnd = newStart + replacement.length;

    if (!isSourceBoundary(nextSource, newStart) || !isSourceBoundary(nextSource, newEnd)) {
      return fail(
        source,
        lineEnding,
        beforeDigest,
        'Правка образует разрываемый токен CRLF или суррогатную пару на границе обратного патча.'
      );
    }

    inverseItems.push({
      startOffset: newStart,
      endOffset: newEnd,
      replacement: oldSlice,
      expectedText: replacement,
      lineEndingPolicy: 'exact',
      descriptionRu: `Отмена: ${item.descriptionRu}`,
    });

    if (replacement !== oldSlice) {
      byteDelta += utf8Len(replacement) - utf8Len(oldSlice);
    }
    delta += replacement.length - oldSlice.length;
    lastNextEnd = newEnd;
  }

  const afterDigest = computeSourceDigest(nextSource);
  const changedStartLine = countLinesUpTo(source, sortedAsc[0].startOffset);
  const changedEndLine = countLinesUpTo(nextSource, lastNextEnd);

  return {
    ok: true,
    nextSource,
    lineEnding,
    beforeDigest,
    afterDigest,
    byteDelta,
    changedStartLine,
    changedEndLine,
    appliedCount: normalized.length,
    inverseItems,
  };
}
