/**
 * Unified Checked SourcePatch Engine (MOD-04) & EngineAdapter Contract (MOD-18).
 *
 * Enforces TikZarium's core byte-integrity invariants across every source mutation:
 * - Exact preservation of LF vs CRLF line endings;
 * - Refusal to mutate out-of-range offsets or stale document revisions;
 * - UTF-8 byte-length accounting and minimal line-span diff reporting;
 * - Clean EngineAdapter boundary between UI views and backend execution (TypeScript / Express / Rust).
 */

import { utf8ByteLength } from './tikzEngine';
import { computeSourceDigest as computeHexDigest, isSourceBoundary, isWellFormedUnicode } from './sourceDigest';

export interface SourcePatchSpan {
  startOffset: number;
  endOffset: number;
  replacement: string;
  descriptionRu: string;
  /** Forward editor input follows the document EOL; inverse patches restore exact bytes. */
  lineEndingPolicy?: 'document' | 'exact';
  expectedText?: string;
}

export interface CheckedSourcePatchResult {
  ok: boolean;
  nextSource: string;
  lineEnding: '\r\n' | '\n';
  beforeDigest: string;
  afterDigest: string;
  byteDelta: number;
  changedStartLine: number;
  changedEndLine: number;
  descriptionRu: string;
  inversePatch?: SourcePatchSpan;
  errorRu?: string;
}

export function detectDocumentLineEnding(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

export function normalizeFragmentEol(fragment: string, targetEol: '\r\n' | '\n'): string {
  const lf = fragment.replace(/\r\n/g, '\n');
  return targetEol === '\r\n' ? lf.replace(/\n/g, '\r\n') : lf;
}

function offsetToLine1(source: string, offset: number): number {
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

/**
 * Applies a minimal character/byte-span patch while preserving LF/CRLF invariants
 * and computing exact revision digests.
 */
export function applyCheckedSourcePatch(
  source: string,
  patch: SourcePatchSpan,
  expectedDigest?: string
): CheckedSourcePatchResult {
  const lineEnding = detectDocumentLineEnding(source);
  const beforeDigest = computeHexDigest(source);

  if (expectedDigest !== undefined && expectedDigest !== beforeDigest) {
    return {
      ok: false,
      nextSource: source,
      lineEnding,
      beforeDigest,
      afterDigest: beforeDigest,
      byteDelta: 0,
      changedStartLine: 1,
      changedEndLine: 1,
      descriptionRu: patch.descriptionRu,
      errorRu: 'Отклонён патч устаревшей ревизии исходника (несовпадение дайджеста).',
    };
  }

  if (
    !isSourceBoundary(source, patch.startOffset) ||
    !isSourceBoundary(source, patch.endOffset) ||
    patch.endOffset < patch.startOffset ||
    !isWellFormedUnicode(source) || !isWellFormedUnicode(patch.replacement) ||
    (patch.lineEndingPolicy !== undefined && patch.lineEndingPolicy !== 'document' && patch.lineEndingPolicy !== 'exact') ||
    (patch.expectedText !== undefined && source.slice(patch.startOffset, patch.endOffset) !== patch.expectedText)
  ) {
    return {
      ok: false,
      nextSource: source,
      lineEnding,
      beforeDigest,
      afterDigest: beforeDigest,
      byteDelta: 0,
      changedStartLine: 1,
      changedEndLine: 1,
      descriptionRu: patch.descriptionRu,
      errorRu: `Некорректный диапазон SourcePatch [${patch.startOffset}..${patch.endOffset}] для буфера длины ${source.length}.`,
    };
  }

  const oldSlice = source.slice(patch.startOffset, patch.endOffset);
  const normalizedReplacement = patch.lineEndingPolicy === 'exact' || patch.replacement === oldSlice
    ? patch.replacement : normalizeFragmentEol(patch.replacement, lineEnding);
  const nextSource =
    source.slice(0, patch.startOffset) + normalizedReplacement + source.slice(patch.endOffset);
  if (!isSourceBoundary(nextSource, patch.startOffset) ||
      !isSourceBoundary(nextSource, patch.startOffset + normalizedReplacement.length)) {
    return { ok: false, nextSource: source, lineEnding, beforeDigest, afterDigest: beforeDigest,
      byteDelta: 0, changedStartLine: 1, changedEndLine: 1, descriptionRu: patch.descriptionRu,
      errorRu: 'Правка образует CRLF на границе обратного патча.' };
  }
  const afterDigest = computeHexDigest(nextSource);
  const changedStartLine = offsetToLine1(source, patch.startOffset);
  const changedEndLine = offsetToLine1(
    nextSource,
    patch.startOffset + normalizedReplacement.length
  );

  const byteDelta =
    normalizedReplacement === oldSlice
      ? 0
      : utf8ByteLength(normalizedReplacement) - utf8ByteLength(oldSlice);

  return {
    ok: true,
    nextSource,
    lineEnding,
    beforeDigest,
    afterDigest,
    byteDelta,
    changedStartLine,
    changedEndLine,
    descriptionRu: patch.descriptionRu,
    inversePatch: {
      startOffset: patch.startOffset,
      endOffset: patch.startOffset + normalizedReplacement.length,
      replacement: oldSlice,
      lineEndingPolicy: 'exact',
      expectedText: normalizedReplacement,
      descriptionRu: `Отмена: ${patch.descriptionRu}`,
    },
  };
}

/**
 * Applies a minimal 1-based physical line-range replacement (`[startLine1..endLine1]` inclusive)
 * without touching neighboring lines, macros, or line-ending conventions.
 */
export function applyCheckedLineRangePatch(
  source: string,
  startLine1: number,
  endLine1: number,
  replacementLines: string[],
  descriptionRu: string
): CheckedSourcePatchResult {
  const lineEnding = detectDocumentLineEnding(source);
  // Offsets come from actual terminators, never from a document-wide EOL guess.
  const starts = [0];
  let scanPos = 0;
  while (true) {
    const nl = source.indexOf('\n', scanPos);
    if (nl === -1) break;
    starts.push(nl + 1);
    scanPos = nl + 1;
  }
  const contentEnd = (line: number) => {
    const next = starts[line + 1];
    if (next === undefined) return source.length;
    return source[next - 2] === '\r' ? next - 2 : next - 1;
  };
  if (!Number.isSafeInteger(startLine1) || !Number.isSafeInteger(endLine1) ||
      startLine1 < 1 || endLine1 < startLine1 || endLine1 > starts.length) {
    const digest = computeHexDigest(source);
    return { ok: false, nextSource: source, lineEnding, beforeDigest: digest, afterDigest: digest,
      byteDelta: 0, changedStartLine: 1, changedEndLine: 1, descriptionRu,
      errorRu: `Диапазон строк [${startLine1}..${endLine1}] вне документа.` };
  }
  let effectiveStart = starts[startLine1 - 1];
  let effectiveEnd = contentEnd(endLine1 - 1);
  if (replacementLines.length === 0) {
    if (starts[endLine1] !== undefined) effectiveEnd = starts[endLine1];
    else if (effectiveStart > 0) effectiveStart = contentEnd(startLine1 - 2);
  }

  const replacement = replacementLines.join(lineEnding);
  return applyCheckedSourcePatch(source, {
    startOffset: effectiveStart,
    endOffset: effectiveEnd,
    replacement,
    descriptionRu,
  });
}

// ============================================================================
// MOD-18: Abstract EngineAdapter Contract (TypeScript Web Stand <-> Native Rust)
// ============================================================================

export interface PdfUnderlayHitbox {
  objectId: string;
  lineNumber: number;
  packageOwner: string;
  labelRu: string;
  minXCm: number;
  minYCm: number;
  maxXCm: number;
  maxYCm: number;
}

export type TexEngineId = 'xelatex' | 'lualatex';

export interface BuildDiagnosticItem {
  file?: string | null;
  line?: number | null;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface PdfUnderlayRenderRequest {
  source: string;
  revision: number;
  minXCm: number;
  maxXCm: number;
  minYCm: number;
  maxYCm: number;
  dpi?: number;
  engine?: TexEngineId;
  sourcePath?: string | null;
  sourceDir?: string | null;
}

export interface PgfAnchorCm {
  name: string;
  xCm: number;
  yCm: number;
}

export interface PgfNodeTelemetry {
  picIdx: number;
  name: string;
  shape: string;
  line: number;
  cxCm: number;
  cyCm: number;
  minXCm: number;
  minYCm: number;
  maxXCm: number;
  maxYCm: number;
  anchors: PgfAnchorCm[];
}

export interface PgfAxisTelemetry {
  picIdx: number;
  axisIdx: number;
  swXCm: number;
  swYCm: number;
  neXCm: number;
  neYCm: number;
  xmin: number | null;
  xmax: number | null;
  ymin: number | null;
  ymax: number | null;
  xmode: string;
  ymode: string;
}

export interface PdfUnderlayRenderResponse {
  ok: boolean;
  revision: number;
  sourceDigest: string;
  engine: TexEngineId | 'asymptote' | 'typst' | 'gs-pdfwrite-9.55' | 'svg-vector-fallback';
  engineLabelRu: string;
  pngDataUrl: string | null;
  pdfBase64: string | null;
  pageWidthPt: number;
  pageHeightPt: number;
  renderMs: number;
  objectsRendered: number;
  hitboxes: PdfUnderlayHitbox[];
  underlayBoundsCm?: [number, number, number, number] | null;
  telemetryNodes?: PgfNodeTelemetry[];
  telemetryAxes?: PgfAxisTelemetry[];
  diagnostics?: BuildDiagnosticItem[];
  dependenciesCount?: number;
  dependencyHashesVerified?: boolean;
  recordedProjectInputs?: string[];
  buildReceipt?: {
    id: string;
    sourceSha256: string;
    pdfSha256: string;
    revision: number;
    engine: string;
    engineExecutable: string;
    engineVersion: string | null;
    sourcePath: string | null;
    projectRoot: string | null;
    texinputsDir: string | null;
    telemetryDriver: boolean;
    shellEscape: boolean;
    dpi: number;
    inputs: { path: string; sha256: string }[] | null;
  };
  errorRu?: string;
}

export {
  applyMultiSpanCheckedPatch,
  type MultiSpanPatchItem,
  type MultiSpanPatchResult,
} from './tikz-cst/multiSpanPatch';

export interface EngineAdapter {
  readonly adapterId: 'web-express-gs-xelatex' | 'rust-tauri-v2-ipc' | 'rust-native-bridge';
  applyPatch(
    source: string,
    patch: SourcePatchSpan,
    expectedDigest?: string
  ): CheckedSourcePatchResult;
  renderPdfUnderlay(req: PdfUnderlayRenderRequest): Promise<PdfUnderlayRenderResponse>;
}

export function createBrowserEngineAdapter(_apiBaseUrl = ''): EngineAdapter {
  return {
    adapterId: 'web-express-gs-xelatex',
    applyPatch(source, patch, expectedDigest) {
      return applyCheckedSourcePatch(source, patch, expectedDigest);
    },
    async renderPdfUnderlay(req) {
      return {
        ok: false,
        revision: req.revision,
        sourceDigest: computeHexDigest(req.source),
        engine: 'svg-vector-fallback',
        engineLabelRu: 'Требуется десктопная оболочка Tauri v2 + Rust',
        pngDataUrl: null,
        pdfBase64: null,
        pageWidthPt: 0,
        pageHeightPt: 0,
        renderMs: 0,
        objectsRendered: 0,
        hitboxes: [],
        errorRu:
          'Рендер PDF через внешний XeLaTeX/LuaLaTeX доступен только в нативном окне TikZarium Studio (Tauri v2). Сетевой HTTP-fallback отключён.',
      };
    },
  };
}
