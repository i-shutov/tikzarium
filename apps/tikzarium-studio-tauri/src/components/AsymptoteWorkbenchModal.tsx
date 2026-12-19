import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  FolderOpen,
  Play,
  Save,
  ShieldAlert,
  Square,
  Stethoscope,
  WrapText,
  X,
} from 'lucide-react';
import {
  ASYMPTOTE_PRESETS,
  ASYMPTOTE_TEX_BACKENDS,
  canExportCurrentAsymptotePdf,
  diagnosticFileBadge,
  isDiagnosticForActiveAsymptoteBuffer,
  lineColumnToOffset,
  parseAsymptoteColumnFromMessage,
  restoreAsymptoteLineEnding,
} from '../domain/asymptoteStudio';
import type {
  AsymptotePresetSpec,
  AsymptoteTexBackendId,
} from '../domain/asymptoteStudio';
import { computeSourceDigest } from '../domain/sourceDigest';
import type { BuildDiagnosticItem } from '../domain/sourcePatchEngine';
import {
  isTauriRuntime,
  tauriCancelActiveBuild,
  tauriCloseTexDocument,
  tauriExportAuthoritativePdf,
  tauriPickAndOpenAsymptoteFile,
  tauriRenderAsymptote,
  tauriSaveAsymptoteDocument,
} from '../domain/tauriNativeBridge';
import type { TauriRuntimeInfo } from '../domain/tauriNativeBridge';

export interface AsymptoteWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  runtimeInfo: TauriRuntimeInfo | null;
  fontSizePt: number;
  onOpenDoctor: () => void;
  onNotify?: (message: string) => void;
}

type PreviewZoomMode = 'fit' | '75' | '100' | '150' | '200';

const DEFAULT_PRESET = ASYMPTOTE_PRESETS[0];

function defaultPdfNameFor(asyFilename: string): string {
  const trimmed = asyFilename.trim() || 'figure.asy';
  return trimmed.toLowerCase().endsWith('.asy')
    ? `${trimmed.slice(0, -4)}.pdf`
    : `${trimmed}.pdf`;
}

function getLineColAtOffset(source: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(source.length, offset));
  let line = 1;
  let lineStart = 0;
  let pos = 0;
  while (true) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1 || nl >= clamped) break;
    line++;
    lineStart = nl + 1;
    pos = nl + 1;
  }
  return { line, col: clamped - lineStart + 1 };
}

export const AsymptoteWorkbenchModal: React.FC<AsymptoteWorkbenchModalProps> = ({
  open,
  onClose,
  runtimeInfo,
  fontSizePt,
  onOpenDoctor,
  onNotify,
}) => {
  const [filename, setFilename] = useState<string>(DEFAULT_PRESET.suggestedFilename);
  const [nativePath, setNativePath] = useState<string | null>(null);
  const [baselineSha256, setBaselineSha256] = useState<string | null>(null);
  const [lineEnding, setLineEnding] = useState<'LF' | 'CRLF'>('LF');
  // Controlled `<textarea>` stays LF-normalized so React 19 never reassigns CRLF and wipes native Undo.
  const [editorText, setEditorText] = useState<string>(() =>
    DEFAULT_PRESET.source.replace(/\r\n/g, '\n')
  );
  const [savedSource, setSavedSource] = useState<string>(DEFAULT_PRESET.source);
  const [hasEdits, setHasEdits] = useState<boolean>(false);
  const [texBackend, setTexBackend] = useState<AsymptoteTexBackendId>(
    DEFAULT_PRESET.texBackend
  );
  const [softWrap, setSoftWrap] = useState<boolean>(false);
  const [presetsOpen, setPresetsOpen] = useState<boolean>(false);
  const [zoomMode, setZoomMode] = useState<PreviewZoomMode>('fit');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [building, setBuilding] = useState<boolean>(false);
  const [diagnostics, setDiagnostics] = useState<BuildDiagnosticItem[]>([]);
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const [lastGoodPng, setLastGoodPng] = useState<string | null>(null);
  const [lastGoodPdfBase64, setLastGoodPdfBase64] = useState<string | null>(null);
  const [lastBuiltSha256, setLastBuiltSha256] = useState<string | null>(null);
  const [lastBuiltBackend, setLastBuiltBackend] =
    useState<AsymptoteTexBackendId | null>(null);
  const [lastRenderMs, setLastRenderMs] = useState<number | null>(null);
  const [lastEngineLabelRu, setLastEngineLabelRu] = useState<string | null>(null);
  const [caretPos, setCaretPos] = useState<{ line: number; col: number }>({
    line: 1,
    col: 1,
  });
  const [pendingPreset, setPendingPreset] = useState<AsymptotePresetSpec | null>(null);
  const [pendingOpenConfirm, setPendingOpenConfirm] = useState<boolean>(false);

  const effectiveSource = useMemo(
    () => (hasEdits ? restoreAsymptoteLineEnding(editorText, lineEnding) : savedSource),
    [editorText, hasEdits, lineEnding, savedSource]
  );

  const revisionRef = useRef<number>(1);
  const buildTicketRef = useRef<number>(0);
  const sessionSeqRef = useRef<number>(1);
  const docIdRef = useRef<string>('asy-workbench-1');
  const mountedRef = useRef<boolean>(true);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const presetMenuRef = useRef<HTMLDivElement | null>(null);
  const liveRef = useRef({
    effectiveSource,
    texBackend,
    nativePath,
    filename,
    baselineSha256,
  });
  liveRef.current = {
    effectiveSource,
    texBackend,
    nativePath,
    filename,
    baselineSha256,
  };

  useEffect(() => {
    if (open) {
      prevFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
        } else {
          dialogRef.current?.focus();
        }
      });
    } else if (prevFocusRef.current) {
      const target = prevFocusRef.current;
      prevFocusRef.current = null;
      requestAnimationFrame(() => {
        if (target.isConnected) target.focus();
      });
    }
  }, [open]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      buildTicketRef.current += 1;
      if (isTauriRuntime() && liveRef.current.nativePath) {
        void tauriCloseTexDocument(docIdRef.current).catch(() => {});
      }
    };
  }, []);

  const rotateSessionDocId = useCallback(() => {
    const prevId = docIdRef.current;
    if (isTauriRuntime() && liveRef.current.nativePath) {
      void tauriCloseTexDocument(prevId).catch(() => {});
    }
    sessionSeqRef.current += 1;
    docIdRef.current = `asy-workbench-${sessionSeqRef.current}`;
  }, []);

  useEffect(() => {
    if (!presetsOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        presetMenuRef.current &&
        !presetMenuRef.current.contains(ev.target as Node)
      ) {
        setPresetsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [presetsOpen]);

  const dirty = hasEdits && effectiveSource !== savedSource;
  const lineCount = useMemo(() => editorText.split('\n').length, [editorText]);
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, idx) => idx + 1),
    [lineCount]
  );

  const exportCheck = useMemo(
    () =>
      canExportCurrentAsymptotePdf(
        lastGoodPdfBase64,
        lastBuiltSha256,
        effectiveSource,
        lastBuiltBackend,
        texBackend
      ),
    [lastGoodPdfBase64, lastBuiltSha256, effectiveSource, lastBuiltBackend, texBackend]
  );

  const hasPreview = Boolean(lastGoodPng);
  const previewIsStale = hasPreview && !exportCheck.allowed;
  const inTauri = isTauriRuntime();

  const invalidateInFlightBuild = useCallback(() => {
    buildTicketRef.current += 1;
    setBuilding(false);
  }, []);

  const updateCaretFromEl = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    setCaretPos(getLineColAtOffset(el.value, el.selectionStart ?? 0));
  }, []);

  const applyPresetNow = useCallback(
    (preset: AsymptotePresetSpec) => {
      invalidateInFlightBuild();
      rotateSessionDocId();
      revisionRef.current += 1;
      setFilename(preset.suggestedFilename);
      setNativePath(null);
      setBaselineSha256(null);
      setLineEnding('LF');
      setEditorText(preset.source.replace(/\r\n/g, '\n'));
      setSavedSource(preset.source);
      setHasEdits(false);
      setTexBackend(preset.texBackend);
      setDiagnostics([]);
      setErrorRu(null);
      setPendingPreset(null);
      setPendingOpenConfirm(false);
      setPresetsOpen(false);
      setCaretPos({ line: 1, col: 1 });
      setStatusMessage(`Загружен шаблон «${preset.labelRu}».`);
    },
    [invalidateInFlightBuild, rotateSessionDocId]
  );

  const requestPreset = useCallback(
    (preset: AsymptotePresetSpec) => {
      setPresetsOpen(false);
      if (dirty) {
        setPendingOpenConfirm(false);
        setPendingPreset(preset);
        return;
      }
      applyPresetNow(preset);
    },
    [applyPresetNow, dirty]
  );

  const runOpenFile = useCallback(async () => {
    setPendingOpenConfirm(false);
    setPendingPreset(null);
    if (!isTauriRuntime()) {
      setStatusMessage('Открытие .asy доступно только в нативном окне Tauri v2.');
      return;
    }
    const candidateSeq = ++sessionSeqRef.current;
    const candidateDocId = `asy-workbench-${candidateSeq}`;
    try {
      const opened = await tauriPickAndOpenAsymptoteFile(undefined, candidateDocId);
      if (!opened) return;
      if (!mountedRef.current) {
        void tauriCloseTexDocument(candidateDocId).catch(() => {});
        return;
      }
      const prevId = docIdRef.current;
      if (liveRef.current.nativePath && prevId !== candidateDocId) {
        void tauriCloseTexDocument(prevId).catch(() => {});
      }
      docIdRef.current = candidateDocId;
      liveRef.current.nativePath = opened.path;
      invalidateInFlightBuild();
      revisionRef.current += 1;
      setFilename(opened.filename);
      setNativePath(opened.path);
      setBaselineSha256(opened.sourceSha256 ?? computeSourceDigest(opened.source));
      setLineEnding(opened.lineEnding === 'CRLF' ? 'CRLF' : 'LF');
      setEditorText(opened.source.replace(/\r\n/g, '\n'));
      setSavedSource(opened.source);
      setHasEdits(false);
      setDiagnostics([]);
      setErrorRu(null);
      setCaretPos({ line: 1, col: 1 });
      setStatusMessage(`Открыт ${opened.filename} (${opened.lineEnding}).`);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Не удалось открыть .asy: ${msg}`);
    }
  }, [invalidateInFlightBuild]);

  const requestOpenFile = useCallback(() => {
    if (dirty) {
      setPendingPreset(null);
      setPendingOpenConfirm(true);
      return;
    }
    void runOpenFile();
  }, [dirty, runOpenFile]);

  const handleSave = useCallback(async () => {
    if (!isTauriRuntime()) {
      setStatusMessage('Сохранение .asy доступно только в нативном окне Tauri v2.');
      return;
    }
    const snapDocId = docIdRef.current;
    const {
      effectiveSource: snapSource,
      nativePath: snapPath,
      filename: snapName,
      baselineSha256: snapSha,
    } = liveRef.current;
    try {
      const saved = await tauriSaveAsymptoteDocument(
        snapSource,
        snapPath,
        snapName,
        undefined,
        {
          docId: snapDocId,
          expectedBaselineSha256: snapSha,
        }
      );
      if (!saved) return;
      if (!mountedRef.current || docIdRef.current !== snapDocId) {
        void tauriCloseTexDocument(snapDocId).catch(() => {});
        return;
      }
      const nextName = saved.path.split(/[\\/]/).pop() || snapName;
      liveRef.current.nativePath = saved.path;
      setNativePath(saved.path);
      setFilename(nextName);
      setBaselineSha256(saved.sha256 ?? computeSourceDigest(snapSource));
      if (liveRef.current.effectiveSource === snapSource) {
        setSavedSource(snapSource);
        setHasEdits(false);
      }
      const msg = `Сохранён ${nextName} (SHA-256 ${saved.sha256Short}).`;
      setStatusMessage(msg);
      onNotify?.(msg);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Ошибка сохранения .asy: ${msg}`);
    }
  }, [onNotify]);

  const handleBuild = useCallback(async () => {
    const ticket = ++buildTicketRef.current;
    const rev = ++revisionRef.current;
    const snapSource = liveRef.current.effectiveSource;
    const snapBackend = liveRef.current.texBackend;
    const snapPath = liveRef.current.nativePath;
    setBuilding(true);
    setErrorRu(null);
    setDiagnostics([]);
    setStatusMessage(`Сборка .asy (-tex ${snapBackend})…`);

    const resp = await tauriRenderAsymptote({
      source: snapSource,
      revision: rev,
      dpi: 144,
      texBackend: snapBackend,
      sourcePath: snapPath,
    });

    if (!mountedRef.current || ticket !== buildTicketRef.current) return;
    setBuilding(false);

    if (resp.diagnostics && resp.diagnostics.length > 0) {
      setDiagnostics(resp.diagnostics);
    }

    if (resp.ok && resp.pngDataUrl && resp.pdfBase64) {
      setLastGoodPng(resp.pngDataUrl);
      setLastGoodPdfBase64(resp.pdfBase64);
      setLastBuiltSha256(resp.sourceDigest);
      setLastBuiltBackend(snapBackend);
      setLastRenderMs(resp.renderMs);
      setLastEngineLabelRu(resp.engineLabelRu);
      setErrorRu(null);
      setStatusMessage(
        `Готово за ${resp.renderMs} мс (${resp.engineLabelRu}).`
      );
    } else {
      setErrorRu(resp.errorRu ?? 'Не удалось собрать Asymptote (.asy).');
      setStatusMessage('Сборка завершилась ошибкой. Прежний предпросмотр сохранён.');
    }
  }, []);

  const handleStopBuild = useCallback(async () => {
    invalidateInFlightBuild();
    setStatusMessage('Отмена сборки Asymptote…');
    if (isTauriRuntime()) {
      try {
        await tauriCancelActiveBuild();
      } catch {
        // Non-fatal: UI ticket already invalidated.
      }
    }
    if (mountedRef.current) {
      setStatusMessage('Сборка отменена.');
    }
  }, [invalidateInFlightBuild]);

  const handleExportPdf = useCallback(async () => {
    if (!exportCheck.allowed || !lastGoodPdfBase64 || !lastBuiltSha256) {
      setStatusMessage(exportCheck.reasonRu);
      return;
    }
    if (!isTauriRuntime()) {
      setStatusMessage('Экспорт PDF доступен только в нативном окне Tauri v2.');
      return;
    }
    try {
      const exported = await tauriExportAuthoritativePdf(
        lastGoodPdfBase64,
        defaultPdfNameFor(filename),
        exportCheck.currentSourceSha256,
        lastBuiltSha256
      );
      if (!exported || !mountedRef.current) return;
      const msg = `Экспортирован PDF (${exported.bytes} Б, SHA-256 ${exported.pdfSha256.slice(0, 12)}…).`;
      setStatusMessage(msg);
      onNotify?.(msg);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Экспорт PDF отклонён: ${msg}`);
    }
  }, [exportCheck, filename, lastBuiltSha256, lastGoodPdfBase64, onNotify]);

  const handleBackendChange = useCallback(
    (nextBackend: AsymptoteTexBackendId) => {
      if (nextBackend === texBackend) return;
      invalidateInFlightBuild();
      revisionRef.current += 1;
      setTexBackend(nextBackend);
      setStatusMessage(
        `Выбран бэкенд -tex ${nextBackend}. Пересоберите для актуального PDF.`
      );
    },
    [invalidateInFlightBuild, texBackend]
  );

  const jumpToDiagnostic = useCallback(
    (diag: BuildDiagnosticItem) => {
      if (!isDiagnosticForActiveAsymptoteBuffer(diag.file, nativePath)) {
        const badge = diagnosticFileBadge(diag.file) ?? 'подключаемый файл';
        const linePart = diag.line ? ` (стр. ${diag.line})` : '';
        setStatusMessage(
          `Диагностика относится к другому файлу «${badge}»${linePart} — переход в активном буфере отклонён.`
        );
        return;
      }
      const el = textareaRef.current;
      if (!el || !diag.line || diag.line < 1) return;
      const col = parseAsymptoteColumnFromMessage(diag.message) ?? 1;
      const offset = lineColumnToOffset(el.value, diag.line, col);
      el.focus();
      el.setSelectionRange(offset, offset);
      setCaretPos({ line: diag.line, col });
      const lineHeightPx = Math.round(fontSizePt * 1.45);
      el.scrollTop = Math.max(0, (diag.line - 3) * lineHeightPx);
      if (gutterRef.current) {
        gutterRef.current.scrollTop = el.scrollTop;
      }
    },
    [fontSizePt, nativePath]
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (presetsOpen) {
          setPresetsOpen(false);
          return;
        }
        if (pendingPreset || pendingOpenConfirm) {
          setPendingPreset(null);
          setPendingOpenConfirm(false);
          return;
        }
        onClose();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        void handleBuild();
        return;
      }
      if (
        (ev.ctrlKey || ev.metaKey) &&
        !ev.shiftKey &&
        !ev.altKey &&
        (ev.code === 'KeyS' || ev.key.toLowerCase() === 's')
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        void handleSave();
        return;
      }
      if (
        ev.altKey &&
        !ev.ctrlKey &&
        !ev.metaKey &&
        !ev.shiftKey &&
        (ev.code === 'KeyZ' || ev.key.toLowerCase() === 'z')
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        setSoftWrap((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleBuild, handleSave, onClose, open, pendingOpenConfirm, pendingPreset, presetsOpen]);

  const handleEditorKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.key === 'Tab') {
      ev.preventDefault();
      const el = ev.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      const nextLf = el.value.slice(0, start) + '  ' + el.value.slice(end);
      setEditorText(nextLf);
      setHasEdits(true);
      requestAnimationFrame(() => {
        if (!textareaRef.current) return;
        textareaRef.current.setSelectionRange(start + 2, start + 2);
        updateCaretFromEl(textareaRef.current);
      });
    }
  };

  const handleEditorScroll = (ev: React.UIEvent<HTMLTextAreaElement>) => {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ev.currentTarget.scrollTop;
    }
  };

  const asyPresent = Boolean(runtimeInfo?.asymptotePresent);
  const asyBadgeLabel = !runtimeInfo
    ? 'Статус asy: неизвестен'
    : asyPresent
      ? runtimeInfo.asymptoteVersion || 'Asymptote найден'
      : 'Asymptote не найден';

  const previewImgStyle: React.CSSProperties =
    zoomMode === 'fit'
      ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }
      : { width: `${zoomMode}%`, maxWidth: 'none', height: 'auto' };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className={
        open
          ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3'
          : 'hidden'
      }
      role="dialog"
      aria-modal="true"
      aria-label="Мастерская Asymptote (.asy)"
      data-testid="asymptote-workbench-modal"
    >
      <div className="flex flex-col w-full max-w-6xl h-[88vh] rounded-lg border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-text)] shadow-2xl overflow-hidden">
        {/* Header / Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--tz-outline)] bg-[var(--tz-bg)] text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-bold text-sm whitespace-nowrap">
              Мастерская Asymptote (.asy) · v1.1.0 ST-SCI
            </span>
            <span
              className="px-1.5 py-0.5 rounded bg-[var(--tz-panel)] border border-[var(--tz-outline)] font-mono truncate max-w-[200px]"
              title={nativePath ?? filename}
            >
              {filename}
              {dirty ? ' ●' : ''}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[var(--tz-panel)] border border-[var(--tz-outline)] font-mono text-[10px] text-[var(--tz-muted)]">
              {lineEnding}
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDoctor();
              }}
              title="Открыть проверку окружения (Doctor)"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${
                asyPresent
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
              }`}
            >
              {asyPresent ? (
                <CheckCircle2 className="w-3 h-3 shrink-0" />
              ) : (
                <AlertTriangle className="w-3 h-3 shrink-0" />
              )}
              <span>{asyBadgeLabel}</span>
              <Stethoscope className="w-3 h-3 opacity-80 shrink-0" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <label className="inline-flex items-center gap-1 text-[11px] text-[var(--tz-muted)]">
              <span>-tex:</span>
              <select
                aria-label="Бэкенд TeX для Asymptote"
                data-testid="asymptote-tex-backend-select"
                value={texBackend}
                onChange={(ev) =>
                  handleBackendChange(ev.target.value as AsymptoteTexBackendId)
                }
                className="h-7 px-1.5 rounded bg-[var(--tz-panel)] border border-[var(--tz-outline)] text-[var(--tz-text)] text-xs"
              >
                {ASYMPTOTE_TEX_BACKENDS.map((item) => (
                  <option key={item.id} value={item.id} title={item.descriptionRu}>
                    {item.labelRu}
                  </option>
                ))}
              </select>
            </label>

            <div ref={presetMenuRef} className="relative">
              <button
                type="button"
                data-testid="asymptote-presets-btn"
                onClick={() => setPresetsOpen((v) => !v)}
                className="h-7 inline-flex items-center gap-1 px-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
              >
                <span>Шаблоны</span>
                <ChevronDown className="w-3 h-3" />
              </button>
              {presetsOpen && (
                <div className="absolute right-0 top-full mt-1 w-72 z-50 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] shadow-2xl py-1">
                  {ASYMPTOTE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`asymptote-preset-${preset.id}`}
                      onClick={() => requestPreset(preset)}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--tz-hover)] flex flex-col gap-0.5"
                    >
                      <span className="font-semibold text-xs">{preset.labelRu}</span>
                      <span className="text-[10px] text-[var(--tz-muted)]">
                        {preset.shortHintRu} · -tex {preset.texBackend}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={requestOpenFile}
              title="Открыть .asy с диска"
              className="h-7 inline-flex items-center gap-1 px-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Открыть</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSave()}
              title="Сохранить .asy (Ctrl+S)"
              className="h-7 inline-flex items-center gap-1 px-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Сохранить</span>
            </button>

            {building ? (
              <button
                type="button"
                onClick={() => void handleStopBuild()}
                title="Остановить сборку Asymptote"
                className="h-7 inline-flex items-center gap-1 px-2.5 rounded bg-rose-600/85 hover:bg-rose-600 text-white font-semibold"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Стоп</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="asymptote-build-btn"
                onClick={() => void handleBuild()}
                title="Собрать PDF через внешний Asymptote (Ctrl+Enter)"
                className="h-7 inline-flex items-center gap-1 px-2.5 rounded bg-[var(--tz-accent)] hover:opacity-90 text-white font-semibold"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Собрать PDF</span>
              </button>
            )}

            <button
              type="button"
              data-testid="asymptote-export-pdf-btn"
              disabled={!exportCheck.allowed}
              onClick={() => void handleExportPdf()}
              title={exportCheck.reasonRu}
              className="h-7 inline-flex items-center gap-1 px-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-45 border border-[var(--tz-outline)]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Экспорт PDF</span>
            </button>

            <button
              type="button"
              onClick={() => setSoftWrap((v) => !v)}
              title="Перенос длинных строк (Alt+Z)"
              className={`h-7 inline-flex items-center gap-1 px-2 rounded border border-[var(--tz-outline)] ${
                softWrap
                  ? 'bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                  : 'bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'
              }`}
            >
              <WrapText className="w-3.5 h-3.5" />
              <span>Перенос</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть мастерскую Asymptote"
              title="Закрыть (Esc)"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Honest trust & license banner */}
        <div className="flex items-center justify-between gap-2 px-3 py-1 border-b border-[var(--tz-outline)] bg-amber-500/10 text-[11px] text-amber-200">
          <div className="flex items-center gap-1.5 min-w-0">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-300" />
            <span className="truncate">
              Внешний процесс Asymptote (GPL-3+) · флаги{' '}
              <code className="font-mono">-safe -noglobalread -noglobalwrite</code> ·{' '}
              <strong>не является песочницей ОС</strong> · запускайте только доверенные файлы{' '}
              <code className="font-mono">.asy</code>.
            </span>
          </div>
          {!inTauri && (
            <span className="shrink-0 font-semibold text-amber-300">
              Браузерный режим: нативная сборка недоступна
            </span>
          )}
        </div>

        {/* Inline dirty guard banner for preset / open */}
        {(pendingPreset || pendingOpenConfirm) && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--tz-outline)] bg-rose-500/15 text-xs">
            <span>
              Есть несохранённые правки в <code className="font-mono">{filename}</code>.{' '}
              {pendingPreset
                ? `Заменить их шаблоном «${pendingPreset.labelRu}»?`
                : 'Заменить их содержимым другого файла .asy?'}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (pendingPreset) {
                    applyPresetNow(pendingPreset);
                  } else {
                    void runOpenFile();
                  }
                }}
                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold"
              >
                Заменить
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingPreset(null);
                  setPendingOpenConfirm(false);
                }}
                className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        {/* 50 / 50 Split Workspace */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--tz-outline)]">
          {/* Left: Source editor + Diagnostics */}
          <div className="flex flex-col min-h-0 bg-[var(--tz-bg)]">
            <div className="flex-1 min-h-0 flex relative overflow-hidden">
              <div
                ref={gutterRef}
                aria-hidden="true"
                style={{ fontSize: `${fontSizePt}px`, lineHeight: 1.45 }}
                className="w-11 shrink-0 py-2 pr-2 text-right font-mono select-none overflow-hidden text-[var(--tz-muted)] bg-[var(--tz-panel)]/50 border-r border-[var(--tz-outline)]"
              >
                {lineNumbers.map((num) => (
                  <div key={num}>{num}</div>
                ))}
              </div>
              <textarea
                ref={textareaRef}
                aria-label="Исходный код Asymptote (.asy)"
                data-testid="asymptote-source-editor"
                value={editorText}
                spellCheck={false}
                wrap={softWrap ? 'soft' : 'off'}
                style={{ fontSize: `${fontSizePt}px`, lineHeight: 1.45 }}
                onChange={(ev) => {
                  setEditorText(ev.target.value);
                  setHasEdits(true);
                  updateCaretFromEl(ev.target);
                }}
                onKeyDown={handleEditorKeyDown}
                onClick={(ev) => updateCaretFromEl(ev.currentTarget)}
                onKeyUp={(ev) => updateCaretFromEl(ev.currentTarget)}
                onScroll={handleEditorScroll}
                className={`flex-1 min-w-0 h-full p-2 font-mono bg-transparent text-[var(--tz-text)] outline-none resize-none ${
                  softWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
                }`}
              />
            </div>

            {/* Diagnostics drawer */}
            <div className="shrink-0 max-h-36 overflow-y-auto border-t border-[var(--tz-outline)] bg-[var(--tz-panel)] px-2.5 py-1.5 text-[11px]">
              <div className="flex items-center justify-between text-[var(--tz-muted)] mb-1">
                <span>
                  Диагностики ({diagnostics.length})
                  {errorRu ? ' · ошибка сборки' : ''}
                </span>
                <span className="font-mono">
                  стр. {caretPos.line}, кол. {caretPos.col} · {lineCount} строк
                </span>
              </div>
              {errorRu && diagnostics.length === 0 && (
                <div className="text-rose-300 font-mono whitespace-pre-wrap break-words">
                  {errorRu}
                </div>
              )}
              {diagnostics.length === 0 && !errorRu && (
                <div className="text-[var(--tz-muted)]">
                  Ошибок и предупреждений нет.
                </div>
              )}
              {diagnostics.map((diag, idx) => {
                const isForeign = !isDiagnosticForActiveAsymptoteBuffer(
                  diag.file,
                  nativePath
                );
                const foreignBadge = isForeign ? diagnosticFileBadge(diag.file) : null;
                return (
                  <button
                    key={`${diag.file ?? ''}-${diag.line ?? 'x'}-${idx}`}
                    type="button"
                    onClick={() => jumpToDiagnostic(diag)}
                    className="w-full text-left px-1.5 py-0.5 rounded hover:bg-[var(--tz-hover)] font-mono flex items-start gap-2"
                  >
                    <span
                      className={`shrink-0 font-semibold ${
                        diag.severity === 'error'
                          ? 'text-rose-300'
                          : diag.severity === 'warning'
                            ? 'text-amber-300'
                            : 'text-sky-300'
                      }`}
                    >
                      {foreignBadge ? `[${foreignBadge}] ` : ''}
                      {diag.line ? `L${diag.line}` : '•'}
                    </span>
                    <span className="break-words">{diag.message}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Authoritative preview */}
          <div className="flex flex-col min-h-0 bg-[var(--tz-panel)]/40">
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-[var(--tz-outline)] text-[11px]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold">Предпросмотр PDF</span>
                {lastRenderMs !== null && (
                  <span className="text-[var(--tz-muted)] font-mono">
                    {lastRenderMs} мс
                  </span>
                )}
                {lastEngineLabelRu && (
                  <span className="text-[var(--tz-muted)] truncate">
                    {lastEngineLabelRu}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {(['fit', '75', '100', '150', '200'] as PreviewZoomMode[]).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoomMode(z)}
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                      zoomMode === z
                        ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                        : 'border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'
                    }`}
                  >
                    {z === 'fit' ? 'Fit' : `${z}%`}
                  </button>
                ))}
              </div>
            </div>

            {previewIsStale && (
              <div
                data-testid="asymptote-stale-banner"
                className="flex items-center gap-1.5 px-2.5 py-1 border-b border-amber-500/40 bg-amber-500/15 text-[11px] text-amber-200"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Предпросмотр устарел ({exportCheck.reasonRu}) Показан последний успешный результат.
                </span>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-4 bg-[#1c1f26]">
              {lastGoodPng ? (
                <img
                  src={lastGoodPng}
                  alt="Предпросмотр рисунка Asymptote"
                  style={previewImgStyle}
                  className="bg-white rounded shadow-lg"
                />
              ) : (
                <div className="max-w-sm text-center text-xs text-[var(--tz-muted)] space-y-2">
                  <p>
                    Нажмите <strong>Собрать PDF</strong> (<code className="font-mono">Ctrl+Enter</code>),
                    чтобы скомпилировать исходник через внешний <code className="font-mono">asy</code>.
                  </p>
                  <p className="text-[11px]">
                    3D-вектор (<code className="font-mono">import three; settings.render=0;</code>)
                    доступен в меню <strong>Шаблоны</strong>.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer status line */}
        <div className="flex items-center justify-between gap-2 px-3 py-1 border-t border-[var(--tz-outline)] bg-[var(--tz-bg)] text-[11px] text-[var(--tz-muted)]">
          <span className="truncate">{statusMessage ?? 'Готово.'}</span>
          <span className="font-mono shrink-0">
            Ctrl+Enter сборка · Ctrl+S сохранить · Alt+Z перенос · Esc закрыть
          </span>
        </div>
      </div>
    </div>
  );
};
