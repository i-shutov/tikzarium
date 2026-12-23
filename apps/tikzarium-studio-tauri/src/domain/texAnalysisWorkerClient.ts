/**
 * MOD-10 / SC-PERF-001 / SC-PLOT-012:
 * - O(N) bounded plot `coordinates { ... }` preview downsampler (<= 512 points)
 * - Typed Web Worker client for off-thread `analyzeTexDiagnostics` & slice tokenization
 *   with stale revision/digest rejection and graceful synchronous fallback.
 */
import { analyzeTexDiagnostics, tokenizeTexLine } from './tikzEngine';
import type { TexDiagnostic } from './tikzEngine';
import { computeSourceDigest } from './sourceDigest';
import { parseTikzCst } from './tikz-cst';

export type TexTokenSpan = ReturnType<typeof tokenizeTexLine>[number];

export interface PreviewPoint2D {
  x: number;
  y: number;
}

export interface DownsampledCoordsResult {
  points: PreviewPoint2D[];
  originalCount: number;
  downsampled: boolean;
}

/**
 * Single-pass linear scanner (no backtracking regex) extracting `(x, y)` numeric pairs
 * from PGFPlots `coordinates { ... }`, deterministically downsampled via bucketed
 * min/max + first/last decimation when `count > maxPoints` without mutating `.tex` bytes.
 */
export function downsamplePlotCoordinatesForPreview(
  coordsText: string,
  maxPoints = 512
): DownsampledCoordsResult {
  const cap = Math.max(4, Math.floor(maxPoints));
  const rawPts: PreviewPoint2D[] = [];
  const len = coordsText.length;
  let i = 0;

  while (i < len) {
    const open = coordsText.indexOf('(', i);
    if (open === -1) break;
    const close = coordsText.indexOf(')', open + 1);
    if (close === -1) break;
    const comma = coordsText.indexOf(',', open + 1);
    if (comma !== -1 && comma < close) {
      const xStr = coordsText.slice(open + 1, comma).trim();
      const yStr = coordsText.slice(comma + 1, close).trim();
      const x = Number(xStr);
      const y = Number(yStr);
      if (xStr !== '' && yStr !== '' && Number.isFinite(x) && Number.isFinite(y)) {
        rawPts.push({ x, y });
      }
    }
    i = close + 1;
  }

  const originalCount = rawPts.length;
  if (originalCount <= cap) {
    return { points: rawPts, originalCount, downsampled: false };
  }

  // Reserve first & last points; remaining budget splits into min/max pairs per bucket
  const out: PreviewPoint2D[] = [rawPts[0]];
  const interiorSlots = cap - 2;
  const bucketCount = Math.max(1, Math.floor(interiorSlots / 2));
  const interiorTotal = originalCount - 2;

  for (let b = 0; b < bucketCount; b++) {
    const bStart = 1 + Math.floor((b * interiorTotal) / bucketCount);
    const bEnd = 1 + Math.floor(((b + 1) * interiorTotal) / bucketCount);
    if (bStart >= bEnd) continue;
    let minIdx = bStart;
    let maxIdx = bStart;
    for (let k = bStart + 1; k < bEnd; k++) {
      if (rawPts[k].y < rawPts[minIdx].y) minIdx = k;
      if (rawPts[k].y > rawPts[maxIdx].y) maxIdx = k;
    }
    if (minIdx === maxIdx) {
      out.push(rawPts[minIdx]);
    } else if (minIdx < maxIdx) {
      out.push(rawPts[minIdx], rawPts[maxIdx]);
    } else {
      out.push(rawPts[maxIdx], rawPts[minIdx]);
    }
  }
  out.push(rawPts[originalCount - 1]);

  return {
    points: out.length > cap ? out.slice(0, cap) : out,
    originalCount,
    downsampled: true,
  };
}

export interface TexAnalysisWorkerRequest {
  reqId: number;
  source: string;
  revision: number;
  digest: string;
  activeEngine?: 'xelatex' | 'lualatex';
  includeCstSummary?: boolean;
  tokenizeWindow?: {
    startIdx: number;
    endIdx: number;
  };
}

export interface TexAnalysisCstSummary {
  pictureCount: number;
  statementCount: number;
  opaqueCount: number;
  refusedCount: number;
  legacyN1Count: number;
}

export interface TexAnalysisWorkerResponse {
  reqId: number;
  revision: number;
  digest: string;
  diagnostics: TexDiagnostic[];
  cstSummary?: TexAnalysisCstSummary;
  tokenizedLines?: TexTokenSpan[][];
  elapsedMs: number;
}

export function runTexAnalysisPayload(
  req: TexAnalysisWorkerRequest
): TexAnalysisWorkerResponse {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const diagnostics = analyzeTexDiagnostics(req.source, req.activeEngine ?? 'xelatex');

  let cstSummary: TexAnalysisCstSummary | undefined;
  if (req.includeCstSummary) {
    const doc = parseTikzCst(req.source, req.revision);
    let statementCount = 0;
    const countStmts = (list: readonly { children: readonly unknown[] }[]) => {
      for (const s of list) {
        statementCount++;
        if (s.children.length > 0) countStmts(s.children as { children: readonly unknown[] }[]);
      }
    };
    for (const pic of doc.pictures) countStmts(pic.statements);
    cstSummary = {
      pictureCount: doc.pictures.length,
      statementCount,
      opaqueCount: doc.opaqueCount,
      refusedCount: doc.refusedCount,
      legacyN1Count: doc.legacyN1Count,
    };
  }

  let tokenizedLines: TexTokenSpan[][] | undefined;
  if (req.tokenizeWindow) {
    const lines = req.source.split(/\r?\n/);
    const start = Math.max(0, Math.min(lines.length, req.tokenizeWindow.startIdx));
    const end = Math.max(start, Math.min(lines.length, req.tokenizeWindow.endIdx));
    tokenizedLines = new Array<TexTokenSpan[]>(end - start);
    for (let i = start; i < end; i++) {
      tokenizedLines[i - start] = tokenizeTexLine(lines[i]);
    }
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    reqId: req.reqId,
    revision: req.revision,
    digest: req.digest,
    diagnostics,
    cstSummary,
    tokenizedLines,
    elapsedMs: +(t1 - t0).toFixed(2),
  };
}

let nextReqId = 1;
let workerInstance: Worker | null | undefined = undefined;
const pending = new Map<
  number,
  {
    resolve: (res: TexAnalysisWorkerResponse) => void;
    reject: (err: unknown) => void;
  }
>();

function getOrCreateWorker(): Worker | null {
  if (workerInstance !== undefined) return workerInstance;
  if (typeof Worker === 'undefined') {
    workerInstance = null;
    return null;
  }
  try {
    const w = new Worker(new URL('../workers/texAnalysis.worker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (ev: MessageEvent<TexAnalysisWorkerResponse>) => {
      const data = ev.data;
      const entry = pending.get(data.reqId);
      if (!entry) return;
      pending.delete(data.reqId);
      entry.resolve(data);
    };
    w.onerror = (err) => {
      for (const [, entry] of pending) {
        entry.reject(err);
      }
      pending.clear();
      try {
        w.terminate();
      } catch {
        // ignore termination failures
      }
      if (workerInstance === w) {
        workerInstance = null;
      }
    };
    w.onmessageerror = (err) => {
      for (const [, entry] of pending) {
        entry.reject(err);
      }
      pending.clear();
    };
    workerInstance = w;
    return w;
  } catch {
    workerInstance = null;
    return null;
  }
}

export function isAnalysisResponseFresh(
  res: TexAnalysisWorkerResponse,
  liveRevision: number,
  liveSource: string
): boolean {
  if (res.revision !== liveRevision) return false;
  return res.digest === computeSourceDigest(liveSource);
}

export function requestTexAnalysisFromWorker(params: {
  source: string;
  revision: number;
  activeEngine?: 'xelatex' | 'lualatex';
  includeCstSummary?: boolean;
  tokenizeWindow?: { startIdx: number; endIdx: number };
}): Promise<TexAnalysisWorkerResponse> {
  const req: TexAnalysisWorkerRequest = {
    reqId: nextReqId++,
    source: params.source,
    revision: params.revision,
    digest: computeSourceDigest(params.source),
    activeEngine: params.activeEngine,
    includeCstSummary: params.includeCstSummary,
    tokenizeWindow: params.tokenizeWindow,
  };
  const worker = getOrCreateWorker();
  if (!worker) {
    return Promise.resolve(runTexAnalysisPayload(req));
  }
  return new Promise<TexAnalysisWorkerResponse>((resolve, reject) => {
    pending.set(req.reqId, { resolve, reject });
    try {
      worker.postMessage(req);
    } catch {
      pending.delete(req.reqId);
      resolve(runTexAnalysisPayload(req));
    }
  });
}
