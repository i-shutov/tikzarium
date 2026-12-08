import { computeSourceDigest } from './sourceDigest';
import type { EngineAdapter, PdfUnderlayRenderRequest, PdfUnderlayRenderResponse } from './sourcePatchEngine';

export interface BuildTicket { generation: number; source: string; revision: number; documentEpoch: number }
/** Prevents old documents/jobs, edit-undo cycles and cancelled jobs publishing a result. */
export class NativeBuildGate {
  private generation = 0;
  invalidate(): void { this.generation++; }
  begin(source: string, revision: number, documentEpoch: number): BuildTicket {
    return { generation: ++this.generation, source, revision, documentEpoch };
  }
  isCurrent(ticket: BuildTicket, source: string, revision: number, documentEpoch: number): boolean {
    return ticket.generation === this.generation && ticket.documentEpoch === documentEpoch
      && ticket.source === source && ticket.revision === revision;
  }
}

export function assertAuthoritativePdf(request: PdfUnderlayRenderRequest, result: PdfUnderlayRenderResponse): void {
  const expectedEngine = request.engine ?? 'xelatex';
  if (!result.ok || result.engine !== expectedEngine || result.revision !== request.revision ||
      result.sourceDigest !== computeSourceDigest(request.source) || !result.pdfBase64) {
    throw new Error(
      result.errorRu ||
      `PDF не подтверждён внешним ${expectedEngine === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX'} для этой ревизии исходника.`
    );
  }
  let header = '';
  try { header = atob(result.pdfBase64.slice(0, 16)); } catch { /* rejected below */ }
  if (!/^%PDF-[0-9]\.[0-9]/.test(header)) throw new Error('Некорректный заголовок PDF-артефакта.');
}

export async function requestAuthoritativePdf(adapter: EngineAdapter, request: PdfUnderlayRenderRequest): Promise<PdfUnderlayRenderResponse> {
  if (adapter.adapterId !== 'rust-tauri-v2-ipc') {
    throw new Error('Browser preview не подтверждает нативную сборку. Откройте Studio в Tauri.');
  }
  const result = await adapter.renderPdfUnderlay(request);
  assertAuthoritativePdf(request, result);
  return result;
}

export type BuildStatusKind = 'idle' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type PdfStatusKind = 'absent' | 'current' | 'stale';

/** Fail-closed guard blocking export of missing, corrupted or stale PDF artifacts. */
export function canExportCurrentPdf(
  pdfStatus: PdfStatusKind,
  pdfBase64: string | null | undefined,
  builtSourceSha256: string | null | undefined,
  currentSource: string
): { allowed: boolean; reasonRu: string | null } {
  if (pdfStatus !== 'current') {
    return {
      allowed: false,
      reasonRu: 'Экспорт актуального PDF заблокирован: PDF отсутствует или устарел. Пересоберите документ перед экспортом.',
    };
  }
  const trimmedBase64 = typeof pdfBase64 === 'string' ? pdfBase64.trim() : '';
  if (!trimmedBase64) {
    return {
      allowed: false,
      reasonRu: 'Экспорт актуального PDF заблокирован: буфер PDF пуст.',
    };
  }
  let header = '';
  try {
    header = atob(trimmedBase64.slice(0, 16));
  } catch {
    header = '';
  }
  if (!header.startsWith('%PDF-')) {
    return {
      allowed: false,
      reasonRu: 'Экспорт актуального PDF заблокирован: отсутствует корректный заголовок %PDF-.',
    };
  }
  const currentSha = computeSourceDigest(currentSource);
  if (!builtSourceSha256 || builtSourceSha256 !== currentSha) {
    return {
      allowed: false,
      reasonRu: 'Экспорт актуального PDF заблокирован: исходник изменён после последней сборки (несовпадение SHA-256).',
    };
  }
  return { allowed: true, reasonRu: null };
}

export interface BuildStatusBadge {
  labelRu: string;
  tone: 'running' | 'error' | 'warning' | 'success' | 'muted';
}

/** Fail-closed badge: never claims 'ОК' before an authoritative PDF exists. */
export function formatBuildStatusBadge(
  buildStatus: BuildStatusKind,
  pdfStatus: PdfStatusKind,
  diagnosticsCount: number
): BuildStatusBadge {
  if (buildStatus === 'running') return { labelRu: 'Идёт…', tone: 'running' };
  if (buildStatus === 'failed') return { labelRu: `Сбой(${diagnosticsCount})`, tone: 'error' };
  if (buildStatus === 'cancelled') return { labelRu: 'Отмена', tone: 'warning' };
  if (buildStatus === 'succeeded' && pdfStatus !== 'absent') {
    return { labelRu: 'ОК', tone: 'success' };
  }
  return { labelRu: 'Не собиралось', tone: 'muted' };
}

/** A cancelled/failed save cannot mark a revision saved or launch compilation. */
export async function saveThenContinue<T extends { ok: boolean; sha256Short: string; sha256?: string }>(
  source: string, save: () => Promise<T | null>, isCurrent: () => boolean,
  onSaved: (saved: T) => void, build: () => Promise<void>
): Promise<'cancelled' | 'superseded' | 'continued'> {
  const saved = await save();
  if (!saved) return 'cancelled';
  const expectedSha = computeSourceDigest(source);
  if (
    !saved.ok ||
    saved.sha256Short !== expectedSha.slice(0, 16) ||
    (typeof saved.sha256 === 'string' && saved.sha256 !== expectedSha)
  ) {
    throw new Error('Сохранённый файл не соответствует отправленному исходнику.');
  }
  if (!isCurrent()) return 'superseded';
  onSaved(saved);
  await build();
  return 'continued';
}

/** At most one automatic attempt per document/source revision, including failures. */
export class LiveBuildAdmission {
  private previous: { source: string; revision: number; epoch: number } | null = null;
  reset(): void { this.previous = null; }
  remember(source: string, revision: number, epoch: number): void { this.previous = { source, revision, epoch }; }
  shouldSchedule(source: string, revision: number, epoch: number): boolean {
    const p = this.previous;
    return !p || p.source !== source || p.revision !== revision || p.epoch !== epoch;
  }
}
