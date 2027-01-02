import { computeSourceDigest } from './sourceDigest';
import type {
  BuildDiagnosticItem,
  EngineAdapter,
  PdfUnderlayRenderRequest,
  PdfUnderlayRenderResponse,
  TexEngineId,
} from './sourcePatchEngine';
import type { TexDiagnostic } from './tikzEngine';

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

/** Fail-closed badge: never claims 'PDF актуален' before an authoritative PDF exists. */
export function formatBuildStatusBadge(
  buildStatus: BuildStatusKind,
  pdfStatus: PdfStatusKind,
  diagnosticsCount: number
): BuildStatusBadge {
  if (buildStatus === 'running') return { labelRu: 'Сборка…', tone: 'running' };
  if (buildStatus === 'failed') return { labelRu: `Ошибка (${diagnosticsCount})`, tone: 'error' };
  if (buildStatus === 'cancelled') return { labelRu: 'Отмена', tone: 'warning' };
  if (buildStatus === 'succeeded' && pdfStatus === 'current') {
    return { labelRu: 'PDF актуален', tone: 'success' };
  }
  if (buildStatus === 'succeeded' && pdfStatus === 'stale') {
    return { labelRu: 'PDF устарел', tone: 'warning' };
  }
  return { labelRu: 'Не собиралось', tone: 'muted' };
}

/** A cancelled/failed save cannot mark a revision saved or launch compilation. */
export async function saveThenContinue<T extends { ok: boolean; sha256Short: string; sha256?: string }>(
  source: string, save: () => Promise<T | null>, isCurrent: () => boolean,
  onSaved: (saved: T) => void, build: (saved: T) => Promise<void>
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
  await build(saved);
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

function normDiagPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/^\/\/\?\/UNC\//i, '//')
    .replace(/^\/\/\?\//, '')
    .replace(/^\.\//, '')
    .replace(/^([A-Za-z]):\//, (_m, drive: string) => `${drive.toLowerCase()}:/`);
}

/** Determine whether a compiler diagnostic's file path matches the active editor buffer. */
export function isDiagnosticInActiveBuffer(
  diagFile: string | null | undefined,
  nativeFilePath: string | null | undefined,
  filename: string
): boolean {
  const diagNorm = diagFile ? normDiagPath(diagFile) : null;
  if (!diagNorm) return true;
  if (nativeFilePath) {
    const nativeNorm = normDiagPath(nativeFilePath);
    return diagNorm.includes('/')
      ? nativeNorm === diagNorm
      : nativeNorm.split('/').pop() === diagNorm;
  }
  return diagNorm === 'figure.tex' || diagNorm === normDiagPath(filename).split('/').pop();
}

/** Detects benign informational warnings emitted because the studio enforces -no-shell-escape. */
export function isBenignShellEscapeWarning(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('package shellesc warning:') && lower.includes('shell escape disabled');
}

/** Detects the generic trailing TeX summary line emitted alongside a real compiler error (handles 79-col LuaLaTeX wraps). */
export function isRedundantFatalErrorSummary(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('==> fatal error occurred') ||
    lower.includes('fatal error occurred, no output pdf')
  );
}

/** Counts actionable error diagnostics (falling back to total if none have severity === 'error'). */
export function countActionableErrors(
  diagnostics: ReadonlyArray<{ severity?: string }>
): number {
  const errors = diagnostics.filter((item) => item.severity === 'error').length;
  return errors > 0 ? errors : diagnostics.length;
}

/** Map compiler diagnostics (plus optional fallback error message) into TexDiagnostic items. */
export function mapBuildDiagnosticsToTexDiagnostics(params: {
  engine: TexEngineId;
  diagnostics?: BuildDiagnosticItem[] | null;
  errorMessage?: string | null;
  nativeFilePath: string | null | undefined;
  filename: string;
}): TexDiagnostic[] {
  const engineDisplay = params.engine === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX';
  const errCode = params.engine === 'lualatex' ? 'LUALATEX-ERR' : 'XELATEX-ERR';
  const failCode = params.engine === 'lualatex' ? 'LUALATEX-FAIL' : 'XELATEX-FAIL';
  const withoutShellEsc = (params.diagnostics ?? []).filter(
    (diag) => !(diag.severity === 'warning' && isBenignShellEscapeWarning(diag.message))
  );
  const hasSpecificError = withoutShellEsc.some(
    (diag) => diag.severity === 'error' && !isRedundantFatalErrorSummary(diag.message)
  );
  const rawList = withoutShellEsc.filter(
    (diag) =>
      !(
        hasSpecificError &&
        diag.severity === 'error' &&
        isRedundantFatalErrorSummary(diag.message)
      )
  );

  if (rawList.length > 0) {
    return rawList.map((diag) => {
      const inActive = isDiagnosticInActiveBuffer(diag.file, params.nativeFilePath, params.filename);
      const line = typeof diag.line === 'number' && diag.line > 0 ? diag.line : 0;
      const severity = diag.severity === 'warning' ? 'warning' : 'error';
      const fileLabel = diag.file ? normDiagPath(diag.file) : undefined;
      return {
        severity,
        lineNumber: line,
        code: severity === 'warning' ? 'TEX-WARN' : errCode,
        messageRu: `${engineDisplay}: ${diag.message}`,
        hintRu: !inActive && fileLabel
          ? `Ошибка во внешнем/подключённом файле ${fileLabel}${line > 0 ? ` (стр. ${line})` : ''}.`
          : line > 0
            ? `Ошибка компилятора ${engineDisplay} в активном документе на строке ${line}.`
            : `Сообщение компилятора ${engineDisplay}.`,
        file: fileLabel,
        isActiveBuffer: inActive,
        sourceKind: 'compiler',
      };
    });
  }

  // If raw compiler diagnostics consisted solely of filtered benign shellesc warnings
  // on an otherwise clean failure check, fall through only when errorMessage exists and isn't shellesc itself.
  const trimmed = params.errorMessage?.trim();
  if (!trimmed) return [];

  return [
    {
      severity: 'error',
      lineNumber: 0,
      code: failCode,
      messageRu: trimmed,
      hintRu: `Сбой запуска/выполнения ${engineDisplay} без привязки к строке исходника.`,
      isActiveBuffer: false,
      sourceKind: 'compiler',
    },
  ];
}
