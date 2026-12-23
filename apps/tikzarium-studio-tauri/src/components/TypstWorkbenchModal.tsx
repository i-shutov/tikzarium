import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchesPhysicalKey } from '../domain/keyboardShortcuts';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  FileCode2,
  FolderOpen,
  Play,
  Redo2,
  Save,
  ShieldAlert,
  Square,
  Stethoscope,
  Undo2,
  WrapText,
  X,
} from 'lucide-react';
import { computeSourceDigest } from '../domain/sourceDigest';
import type { BuildDiagnosticItem } from '../domain/sourcePatchEngine';
import {
  isTauriRuntime,
  subscribeTauriExternalFileChanges,
  tauriCancelActiveBuild,
  tauriCloseTexDocument,
  tauriExportAuthoritativePdf,
  tauriExportAuthoritativePng,
  tauriExportAuthoritativeSvg,
  tauriInspectDataDependencies,
  tauriPickAndOpenTypstFile,
  tauriRenderTypst,
  tauriSaveTypstDocument,
} from '../domain/tauriNativeBridge';
import type {
  TauriDataDependencyStatusDto,
  TauriRuntimeInfo,
} from '../domain/tauriNativeBridge';
import { WorkbenchCodeEditor } from './workbench/WorkbenchCodeEditor';
import { WorkbenchDependenciesTab } from './workbench/WorkbenchDependenciesTab';
import { WorkbenchExportButtons } from './workbench/WorkbenchExportButtons';
import {
  WORKBENCH_MAX_DEP_PATHS,
  defaultExportFilename,
  dirnameOfPath,
  getLineColAtOffset,
  toLf,
} from './workbench/workbenchTypes';
import type { WorkbenchZoomMode } from './workbench/workbenchTypes';
import { isImeComposingEvent } from './StudioModalShell';
import {
  TYPST_F1_CATALOG,
  TYPST_PRESET_CATEGORIES,
  TYPST_PRESETS,
  canExportCurrentTypstPdf,
  canRedoTypstHistory,
  canUndoTypstHistory,
  collectLocalTypstDependencyPaths,
  createTypstHistory,
  formatPhysicalTypstPdfDimensionsRu,
  isDiagnosticForActiveTypstBuffer,
  lineColumnToOffset,
  parseTypstColumnFromMessage,
  pushTypstHistory,
  redoTypstHistory,
  resolveTypstF1AtCursor,
  restoreTypstLineEnding,
  scanTypstDependencies,
  toggleTypstLineComments,
  undoTypstHistory,
} from '../domain/typstStudio';
import type {
  TypstF1Entry,
  TypstHistoryStack,
  TypstPresetCategoryId,
  TypstPresetSpec,
} from '../domain/typstStudio';

export interface TypstWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  runtimeInfo: TauriRuntimeInfo | null;
  fontSizePt: number;
  embedMode?: 'modal' | 'inline';
  onOpenDoctor: () => void;
  onNotify?: (message: string) => void;
}

type PreviewZoomMode = WorkbenchZoomMode;
type DrawerTab = 'deps' | 'f1';

interface ExternalTypConflict {
  diskSource: string;
  filename: string;
  externalEditor: string;
}

const DEFAULT_PRESET = TYPST_PRESETS[0];
const MAX_TYPST_DEP_PATHS = WORKBENCH_MAX_DEP_PATHS;

function defaultExtNameFor(typFilename: string, ext: 'pdf' | 'svg' | 'png'): string {
  return defaultExportFilename(typFilename, '.typ', ext, 300);
}

export const TypstWorkbenchModal: React.FC<TypstWorkbenchModalProps> = ({
  open,
  onClose,
  runtimeInfo,
  fontSizePt,
  embedMode = 'modal',
  onOpenDoctor,
  onNotify,
}) => {
  const [filename, setFilename] = useState<string>(DEFAULT_PRESET.suggestedFilename);
  const [nativePath, setNativePath] = useState<string | null>(null);
  const [baselineSha256, setBaselineSha256] = useState<string | null>(null);
  const [lineEnding, setLineEnding] = useState<'LF' | 'CRLF'>('LF');
  const [history, setHistory] = useState<TypstHistoryStack>(() =>
    createTypstHistory(toLf(DEFAULT_PRESET.source), 'Шаблон по умолчанию')
  );
  const [savedSource, setSavedSource] = useState<string>(DEFAULT_PRESET.source);
  const [softWrap, setSoftWrap] = useState<boolean>(false);
  const [presetsOpen, setPresetsOpen] = useState<boolean>(false);
  const [presetCategory, setPresetCategory] = useState<TypstPresetCategoryId>('all');
  const [zoomMode, setZoomMode] = useState<PreviewZoomMode>('fit');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(true);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('deps');
  const [selectedF1Id, setSelectedF1Id] = useState<string | null>(null);
  const [depRows, setDepRows] = useState<TauriDataDependencyStatusDto[]>([]);
  const [builtDepDigests, setBuiltDepDigests] = useState<Record<string, string>>({});
  const [depChecking, setDepChecking] = useState<boolean>(false);
  const [depErrorRu, setDepErrorRu] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [building, setBuilding] = useState<boolean>(false);
  const [diagnostics, setDiagnostics] = useState<BuildDiagnosticItem[]>([]);
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const [lastGoodPng, setLastGoodPng] = useState<string | null>(null);
  const [lastGoodPdfBase64, setLastGoodPdfBase64] = useState<string | null>(null);
  const [lastBuiltSha256, setLastBuiltSha256] = useState<string | null>(null);
  const [lastRenderMs, setLastRenderMs] = useState<number | null>(null);
  const [lastPageDimsPt, setLastPageDimsPt] = useState<{
    widthPt: number;
    heightPt: number;
  } | null>(null);
  const [lastEngineLabelRu, setLastEngineLabelRu] = useState<string | null>(null);
  const [caretOffset, setCaretOffset] = useState<number>(0);
  const [caretPos, setCaretPos] = useState<{ line: number; col: number }>({
    line: 1,
    col: 1,
  });
  const [pendingPreset, setPendingPreset] = useState<TypstPresetSpec | null>(null);
  const [pendingOpenConfirm, setPendingOpenConfirm] = useState<boolean>(false);
  const [externalConflict, setExternalConflict] = useState<ExternalTypConflict | null>(null);

  const editorText = history.entries[history.index]?.textLf ?? '';
  const savedTextLf = useMemo(() => toLf(savedSource), [savedSource]);
  const hasEdits = editorText !== savedTextLf;
  const effectiveSource = useMemo(
    () => (hasEdits ? restoreTypstLineEnding(editorText, lineEnding) : savedSource),
    [editorText, hasEdits, lineEnding, savedSource]
  );
  const dirty = hasEdits && effectiveSource !== savedSource;

  const revisionRef = useRef<number>(1);
  const buildTicketRef = useRef<number>(0);
  const sessionSeqRef = useRef<number>(1);
  const docIdRef = useRef<string>('typst-workbench-1');
  const depSeqRef = useRef<number>(0);
  const docEpochRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const presetMenuRef = useRef<HTMLDivElement | null>(null);
  const liveRef = useRef({
    effectiveSource,
    nativePath,
    filename,
    baselineSha256,
    history,
    builtDepDigests,
    localDepPaths: [] as string[],
  });
  liveRef.current = {
    effectiveSource,
    nativePath,
    filename,
    baselineSha256,
    history,
    builtDepDigests,
    localDepPaths: liveRef.current.localDepPaths,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      buildTicketRef.current += 1;
      depSeqRef.current += 1;
      if (isTauriRuntime() && liveRef.current.nativePath) {
        void tauriCloseTexDocument(docIdRef.current).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [open]);

  useEffect(() => {
    if (!presetsOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (presetMenuRef.current && !presetMenuRef.current.contains(ev.target as Node)) {
        setPresetsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [presetsOpen]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void subscribeTauriExternalFileChanges((payload) => {
      if (!mountedRef.current || payload.docId !== docIdRef.current) return;
      if (payload.diskSource === liveRef.current.effectiveSource) return;
      setExternalConflict({
        diskSource: payload.diskSource,
        filename: payload.filename,
        externalEditor: payload.externalEditor,
      });
      setStatusMessage(`Обнаружено внешнее изменение файла ${payload.filename}.`);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const lineCount = useMemo(() => editorText.split('\n').length, [editorText]);
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, idx) => idx + 1),
    [lineCount]
  );

  const typstDeps = useMemo(() => scanTypstDependencies(effectiveSource), [effectiveSource]);
  const localDeps = useMemo(() => typstDeps.filter((d) => !d.isPackage), [typstDeps]);
  const packageDeps = useMemo(() => typstDeps.filter((d) => d.isPackage), [typstDeps]);
  const usesCetz = useMemo(
    () => packageDeps.some((d) => d.rawTarget.toLowerCase().startsWith('@preview/cetz')),
    [packageDeps]
  );
  const localDepPaths = useMemo(() => collectLocalTypstDependencyPaths(localDeps), [localDeps]);
  const localDepPathsKey = useMemo(() => localDepPaths.join('\0'), [localDepPaths]);
  liveRef.current.localDepPaths = localDepPaths;

  const depStatusByPath = useMemo(() => {
    const map = new Map<string, TauriDataDependencyStatusDto>();
    for (const row of depRows) map.set(row.path, row);
    return map;
  }, [depRows]);

  const filteredPresets = useMemo(
    () =>
      presetCategory === 'all'
        ? TYPST_PRESETS
        : TYPST_PRESETS.filter((p) => p.category === presetCategory),
    [presetCategory]
  );

  const depHasWarning = useMemo(() => {
    if (depErrorRu) return true;
    if (localDepPaths.length > MAX_TYPST_DEP_PATHS) return true;
    if (localDeps.some((d) => !d.isRelativeSafe)) return true;
    return depRows.some(
      (r) =>
        r.status === 'STALE' ||
        r.status === 'MISSING' ||
        r.status === 'UNSAFE_PATH' ||
        r.status === 'TOO_LARGE' ||
        (lastBuiltSha256 !== null && (r.status === 'UNBUILT' || r.status === 'NO_BASE_DIR'))
    );
  }, [depErrorRu, depRows, lastBuiltSha256, localDeps, localDepPaths.length]);

  const staleDependencyReasonRu = useMemo(() => {
    if (depErrorRu) return `Экспорт заблокирован: ${depErrorRu}`;
    if (localDepPaths.length > MAX_TYPST_DEP_PATHS) {
      return `Экспорт заблокирован: найдено ${localDepPaths.length} локальных зависимостей (лимит SHA-256: ${MAX_TYPST_DEP_PATHS}).`;
    }
    const unsafe = localDeps.find((d) => !d.isRelativeSafe);
    if (unsafe) {
      return `Экспорт заблокирован: небезопасный путь зависимости «${unsafe.resolvedPath}».`;
    }
    if (depChecking && lastBuiltSha256 !== null && localDepPaths.length > 0) {
      return 'Экспорт временно заблокирован: выполняется проверка SHA-256 зависимостей…';
    }
    const problem = depRows.find(
      (r) =>
        r.status === 'STALE' ||
        r.status === 'MISSING' ||
        r.status === 'UNSAFE_PATH' ||
        r.status === 'TOO_LARGE' ||
        (lastBuiltSha256 !== null && (r.status === 'UNBUILT' || r.status === 'NO_BASE_DIR'))
    );
    if (!problem) return null;
    switch (problem.status) {
      case 'STALE':
        return `PDF устарел: зависимость «${problem.path}» изменилась после сборки.`;
      case 'MISSING':
        return `Экспорт заблокирован: не найдена зависимость «${problem.path}».`;
      case 'UNSAFE_PATH':
        return `Экспорт заблокирован: небезопасный путь зависимости «${problem.path}».`;
      case 'TOO_LARGE':
        return `Экспорт заблокирован: зависимость «${problem.path}» превышает 16 МиБ.`;
      case 'UNBUILT':
        return `PDF устарел: зависимость «${problem.path}» добавлена после сборки.`;
      case 'NO_BASE_DIR':
        return `Экспорт заблокирован: сохраните .typ рядом с зависимостью «${problem.path}» для проверки SHA-256.`;
      default:
        return null;
    }
  }, [depChecking, depErrorRu, depRows, lastBuiltSha256, localDeps, localDepPaths.length]);

  const refreshDependencies = useCallback(
    async (overrideBuiltDigests?: Record<string, string>) => {
      const paths = liveRef.current.localDepPaths;
      if (!open || paths.length === 0 || !isTauriRuntime()) {
        depSeqRef.current += 1;
        setDepRows([]);
        setDepErrorRu(null);
        setDepChecking(false);
        return;
      }
      const seq = ++depSeqRef.current;
      const epoch = docEpochRef.current;
      setDepChecking(true);
      setDepErrorRu(null);
      try {
        const resp = await tauriInspectDataDependencies({
          baseDir: dirnameOfPath(liveRef.current.nativePath),
          paths,
          builtHashes: overrideBuiltDigests ?? liveRef.current.builtDepDigests,
        });
        if (!mountedRef.current || seq !== depSeqRef.current || epoch !== docEpochRef.current) {
          return;
        }
        setDepRows(resp.items);
      } catch (err) {
        if (!mountedRef.current || seq !== depSeqRef.current || epoch !== docEpochRef.current) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        setDepRows([]);
        setDepErrorRu(`Ошибка проверки SHA-256 зависимостей: ${msg}`);
      } finally {
        if (mountedRef.current && seq === depSeqRef.current && epoch === docEpochRef.current) {
          setDepChecking(false);
        }
      }
    },
    [open]
  );

  useEffect(() => {
    if (!open || localDepPaths.length === 0) {
      depSeqRef.current += 1;
      setDepRows([]);
      setDepErrorRu(null);
      setDepChecking(false);
      return;
    }
    if (!isTauriRuntime()) return;
    const timer = window.setTimeout(() => {
      void refreshDependencies();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [open, nativePath, localDepPathsKey, localDepPaths.length, builtDepDigests, refreshDependencies]);

  const exportCheck = useMemo(
    () =>
      canExportCurrentTypstPdf(
        lastGoodPdfBase64,
        lastBuiltSha256,
        effectiveSource,
        staleDependencyReasonRu
      ),
    [lastGoodPdfBase64, lastBuiltSha256, effectiveSource, staleDependencyReasonRu]
  );

  const cursorF1Entry = useMemo(
    () => resolveTypstF1AtCursor(editorText, caretOffset),
    [editorText, caretOffset]
  );
  const activeF1Entry: TypstF1Entry | null = useMemo(() => {
    if (selectedF1Id) {
      const picked = TYPST_F1_CATALOG.find((item) => item.id === selectedF1Id);
      if (picked) return picked;
    }
    return cursorF1Entry ?? TYPST_F1_CATALOG[0] ?? null;
  }, [selectedF1Id, cursorF1Entry]);

  const physicalDimsLabel = useMemo(
    () =>
      lastPageDimsPt
        ? formatPhysicalTypstPdfDimensionsRu(lastPageDimsPt.widthPt, lastPageDimsPt.heightPt)
        : null,
    [lastPageDimsPt]
  );

  const invalidateInFlightBuild = useCallback(() => {
    buildTicketRef.current += 1;
    setBuilding(false);
  }, []);

  const rotateSessionDocId = useCallback(() => {
    const prevId = docIdRef.current;
    if (isTauriRuntime() && liveRef.current.nativePath) {
      void tauriCloseTexDocument(prevId).catch(() => {});
    }
    sessionSeqRef.current += 1;
    docIdRef.current = `typst-workbench-${sessionSeqRef.current}`;
    liveRef.current.nativePath = null;
  }, []);

  const restoreCaret = useCallback((offset: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(el.value.length, offset));
      el.focus();
      el.setSelectionRange(clamped, clamped);
      setCaretOffset(clamped);
      setCaretPos(getLineColAtOffset(el.value, clamped));
    });
  }, []);

  const handleUndo = useCallback(() => {
    const res = undoTypstHistory(liveRef.current.history);
    if (!res) return;
    liveRef.current.history = res.stack;
    setHistory(res.stack);
    restoreCaret(res.entry.caretOffset);
    setStatusMessage(`Отмена: ${res.entry.labelRu}`);
  }, [restoreCaret]);

  const handleRedo = useCallback(() => {
    const res = redoTypstHistory(liveRef.current.history);
    if (!res) return;
    liveRef.current.history = res.stack;
    setHistory(res.stack);
    restoreCaret(res.entry.caretOffset);
    setStatusMessage(`Повтор: ${res.entry.labelRu}`);
  }, [restoreCaret]);

  const applyPresetNow = useCallback(
    (preset: TypstPresetSpec) => {
      invalidateInFlightBuild();
      rotateSessionDocId();
      docEpochRef.current += 1;
      depSeqRef.current += 1;
      revisionRef.current += 1;
      setFilename(preset.suggestedFilename);
      setNativePath(null);
      setBaselineSha256(null);
      setLineEnding('LF');
      setHistory(createTypstHistory(toLf(preset.source), `Шаблон «${preset.labelRu}»`));
      setSavedSource(preset.source);
      setDepRows([]);
      setBuiltDepDigests({});
      setDepErrorRu(null);
      setDepChecking(false);
      setExternalConflict(null);
      setDiagnostics([]);
      setErrorRu(null);
      setPendingPreset(null);
      setPendingOpenConfirm(false);
      setPresetsOpen(false);
      setCaretOffset(0);
      setCaretPos({ line: 1, col: 1 });
      setStatusMessage(`Загружен шаблон «${preset.labelRu}».`);
    },
    [invalidateInFlightBuild, rotateSessionDocId]
  );

  const requestPreset = useCallback(
    (preset: TypstPresetSpec) => {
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
      setStatusMessage('Открытие .typ доступно только в нативном окне Tauri v2.');
      return;
    }
    const candidateSeq = ++sessionSeqRef.current;
    const candidateDocId = `typst-workbench-${candidateSeq}`;
    try {
      const opened = await tauriPickAndOpenTypstFile(undefined, candidateDocId);
      if (!opened) return;
      if (!mountedRef.current || candidateSeq !== sessionSeqRef.current) {
        void tauriCloseTexDocument(candidateDocId).catch(() => {});
        return;
      }
      const prevId = docIdRef.current;
      if (liveRef.current.nativePath && prevId !== candidateDocId) {
        void tauriCloseTexDocument(prevId).catch(() => {});
      }
      docIdRef.current = candidateDocId;
      liveRef.current.nativePath = opened.path;
      docEpochRef.current += 1;
      depSeqRef.current += 1;
      invalidateInFlightBuild();
      revisionRef.current += 1;
      setFilename(opened.filename);
      setNativePath(opened.path);
      setBaselineSha256(opened.sourceSha256 ?? computeSourceDigest(opened.source));
      setLineEnding(opened.lineEnding === 'CRLF' ? 'CRLF' : 'LF');
      setHistory(createTypstHistory(toLf(opened.source), `Открыт ${opened.filename}`));
      setSavedSource(opened.source);
      setDepRows([]);
      setBuiltDepDigests({});
      setDepErrorRu(null);
      setDepChecking(false);
      setExternalConflict(null);
      setDiagnostics([]);
      setErrorRu(null);
      setCaretOffset(0);
      setCaretPos({ line: 1, col: 1 });
      setStatusMessage(`Открыт ${opened.filename} (${opened.lineEnding}).`);
    } catch (err) {
      if (!mountedRef.current) return;
      setStatusMessage(
        `Не удалось открыть .typ: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [invalidateInFlightBuild]);

  const handleSave = useCallback(async () => {
    if (!isTauriRuntime()) {
      setStatusMessage('Сохранение .typ доступно только в нативном окне Tauri v2.');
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
      const saved = await tauriSaveTypstDocument(snapSource, snapPath, snapName, undefined, {
        docId: snapDocId,
        expectedBaselineSha256: snapSha,
      });
      if (!saved) return;
      if (!mountedRef.current || docIdRef.current !== snapDocId) {
        void tauriCloseTexDocument(snapDocId).catch(() => {});
        return;
      }
      const nextName = saved.path.split(/[\\/]/).pop() || snapName;
      const pathChanged = saved.path !== snapPath;
      liveRef.current.nativePath = saved.path;
      setNativePath(saved.path);
      setFilename(nextName);
      setBaselineSha256(saved.sha256 ?? computeSourceDigest(snapSource));
      setExternalConflict(null);
      if (pathChanged) {
        depSeqRef.current += 1;
        setDepRows([]);
        setBuiltDepDigests({});
        setDepErrorRu(null);
        setDepChecking(false);
      }
      if (liveRef.current.effectiveSource === snapSource) {
        setSavedSource(snapSource);
      }
      const msg = `Сохранён ${nextName} (SHA-256 ${saved.sha256Short}).`;
      setStatusMessage(msg);
      onNotify?.(msg);
    } catch (err) {
      if (!mountedRef.current) return;
      setStatusMessage(
        `Ошибка сохранения .typ: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [onNotify]);

  const handleBuild = useCallback(async () => {
    const ticket = ++buildTicketRef.current;
    const rev = ++revisionRef.current;
    const epoch = docEpochRef.current;
    const snapSource = liveRef.current.effectiveSource;
    const snapPath = liveRef.current.nativePath;
    const snapLocalPaths = [...liveRef.current.localDepPaths];
    setBuilding(true);
    setErrorRu(null);
    setDiagnostics([]);
    setStatusMessage('Сборка Typst / CeTZ (.typ)…');

    let preBuildDigests: Record<string, string> | null = {};
    const buildBaseDir = dirnameOfPath(snapPath);
    if (isTauriRuntime() && buildBaseDir && snapLocalPaths.length > 0) {
      try {
        const snapResp = await tauriInspectDataDependencies({
          baseDir: buildBaseDir,
          paths: snapLocalPaths,
          builtHashes: {},
        });
        for (const row of snapResp.items) {
          if (row.sha256 && (row.status === 'FRESH' || row.status === 'UNBUILT')) {
            preBuildDigests[row.path] = row.sha256;
          }
        }
      } catch {
        preBuildDigests = null;
      }
      if (!mountedRef.current || ticket !== buildTicketRef.current || epoch !== docEpochRef.current) {
        return;
      }
    }

    const resp = await tauriRenderTypst({
      source: snapSource,
      revision: rev,
      dpi: 144,
      sourcePath: snapPath,
    });

    if (!mountedRef.current || ticket !== buildTicketRef.current || epoch !== docEpochRef.current) {
      return;
    }
    setBuilding(false);

    if (resp.diagnostics && resp.diagnostics.length > 0) {
      setDiagnostics(resp.diagnostics);
    }

    if (resp.ok && resp.pngDataUrl && resp.pdfBase64) {
      setLastGoodPng(resp.pngDataUrl);
      setLastGoodPdfBase64(resp.pdfBase64);
      setLastBuiltSha256(resp.sourceDigest);
      setLastRenderMs(resp.renderMs);
      setLastPageDimsPt(
        resp.pageWidthPt > 0 && resp.pageHeightPt > 0
          ? { widthPt: resp.pageWidthPt, heightPt: resp.pageHeightPt }
          : null
      );
      setLastEngineLabelRu(resp.engineLabelRu);
      if (preBuildDigests === null) {
        depSeqRef.current += 1;
        setDepRows([]);
        setBuiltDepDigests({});
        setDepChecking(false);
        setDepErrorRu('Не удалось снять SHA-256 зависимостей перед сборкой.');
      } else {
        setDepRows([]);
        setDepErrorRu(null);
        setBuiltDepDigests(preBuildDigests);
        if (isTauriRuntime() && snapLocalPaths.length > 0) {
          setDepChecking(true);
          void refreshDependencies(preBuildDigests);
        }
      }
      setErrorRu(null);
      setStatusMessage(`Готово за ${resp.renderMs} мс (${resp.engineLabelRu}).`);
    } else {
      setErrorRu(resp.errorRu ?? 'Не удалось собрать Typst (.typ).');
      setStatusMessage('Сборка завершилась ошибкой. Прежний предпросмотр сохранён.');
    }
  }, [refreshDependencies]);

  const handleStopBuild = useCallback(async () => {
    invalidateInFlightBuild();
    setStatusMessage('Отмена сборки Typst…');
    if (isTauriRuntime()) {
      try {
        await tauriCancelActiveBuild(undefined, 'typst');
      } catch {
        // UI ticket already invalidated.
      }
    }
    if (mountedRef.current) setStatusMessage('Сборка Typst отменена.');
  }, [invalidateInFlightBuild]);

  const handleExport = useCallback(
    async (kind: 'pdf' | 'svg' | 'png300' | 'png600') => {
      if (!exportCheck.allowed || !lastGoodPdfBase64 || !lastBuiltSha256) {
        setStatusMessage(exportCheck.reasonRu);
        return;
      }
      if (!isTauriRuntime()) {
        setStatusMessage('Экспорт доступен только в нативном окне Tauri v2.');
        return;
      }
      try {
        if (kind === 'pdf') {
          const res = await tauriExportAuthoritativePdf(
            lastGoodPdfBase64,
            defaultExtNameFor(filename, 'pdf'),
            exportCheck.currentSourceSha256,
            lastBuiltSha256
          );
          if (res) {
            const msg = `Экспортирован PDF: ${res.path} (${res.bytes} Б).`;
            setStatusMessage(msg);
            onNotify?.(msg);
          }
        } else if (kind === 'svg') {
          if (runtimeInfo?.pdftocairoPresent === false) {
            setStatusMessage('Экспорт SVG недоступен: Poppler pdftocairo не найден.');
            return;
          }
          const res = await tauriExportAuthoritativeSvg(
            lastGoodPdfBase64,
            defaultExtNameFor(filename, 'svg'),
            exportCheck.currentSourceSha256,
            lastBuiltSha256
          );
          if (res) {
            const msg = `Экспортирован SVG: ${res.path} (${res.bytes} Б).`;
            setStatusMessage(msg);
            onNotify?.(msg);
          }
        } else {
          const dpi: 300 | 600 = kind === 'png600' ? 600 : 300;
          const res = await tauriExportAuthoritativePng(
            lastGoodPdfBase64,
            defaultExtNameFor(filename, 'png').replace('_300dpi', `_${dpi}dpi`),
            dpi,
            exportCheck.currentSourceSha256,
            lastBuiltSha256
          );
          if (res) {
            const msg = `Экспортирован PNG ${dpi} DPI: ${res.path} (${res.bytes} Б).`;
            setStatusMessage(msg);
            onNotify?.(msg);
          }
        }
      } catch (err) {
        setStatusMessage(
          `Ошибка экспорта: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    },
    [exportCheck, filename, lastBuiltSha256, lastGoodPdfBase64, onNotify, runtimeInfo?.pdftocairoPresent]
  );

  const handleAcceptExternalConflict = useCallback(() => {
    if (!externalConflict) return;
    invalidateInFlightBuild();
    docEpochRef.current += 1;
    depSeqRef.current += 1;
    revisionRef.current += 1;
    const disk = externalConflict.diskSource;
    const nextLf = toLf(disk);
    setLineEnding(disk.includes('\r\n') ? 'CRLF' : 'LF');
    setSavedSource(disk);
    setBaselineSha256(computeSourceDigest(disk));
    setHistory((prev) => pushTypstHistory(prev, nextLf, 0, 'Принята внешняя версия с диска'));
    setDepRows([]);
    setBuiltDepDigests({});
    setDepErrorRu(null);
    setDepChecking(false);
    setExternalConflict(null);
    setStatusMessage(`Принята обновлённая версия ${externalConflict.filename} с диска.`);
  }, [externalConflict, invalidateInFlightBuild]);

  const jumpToDiagnostic = useCallback(
    (diag: BuildDiagnosticItem) => {
      if (!isDiagnosticForActiveTypstBuffer(diag.file, nativePath)) {
        setStatusMessage(
          `Диагностика относится к другому файлу «${diag.file}» — переход в активном буфере отклонён.`
        );
        return;
      }
      const el = textareaRef.current;
      if (!el || !diag.line || diag.line < 1) return;
      const col = parseTypstColumnFromMessage(diag.message) ?? 1;
      const offset = lineColumnToOffset(el.value, diag.line, col);
      el.focus();
      el.setSelectionRange(offset, offset);
      setCaretOffset(offset);
      setCaretPos({ line: diag.line, col });
      const lineHeightPx = Math.round(fontSizePt * 1.45);
      el.scrollTop = Math.max(0, (diag.line - 3) * lineHeightPx);
      if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
    },
    [fontSizePt, nativePath]
  );

  const handleInsertF1Example = useCallback(
    (entry: TypstF1Entry) => {
      const el = textareaRef.current;
      const curText = liveRef.current.history.entries[liveRef.current.history.index]?.textLf ?? '';
      const start = el ? (el.selectionStart ?? caretOffset) : curText.length;
      const end = el ? (el.selectionEnd ?? start) : start;
      const prefix = start > 0 && curText[start - 1] !== '\n' ? '\n' : '';
      const suffix = end < curText.length && curText[end] !== '\n' ? '\n' : '';
      const insertion = `${prefix}${entry.example}${suffix}`;
      const nextLf = curText.slice(0, start) + insertion + curText.slice(end);
      const nextCaret = start + insertion.length;
      setHistory((prev) => pushTypstHistory(prev, nextLf, nextCaret, `Вставка ${entry.token}`));
      restoreCaret(nextCaret);
      setStatusMessage(`Вставлен пример «${entry.token}» (Ctrl+Z для отмены).`);
    },
    [caretOffset, restoreCaret]
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isImeComposingEvent(ev)) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (presetsOpen) {
          setPresetsOpen(false);
          return;
        }
        if (pendingPreset || pendingOpenConfirm) {
          setPendingPreset(null);
          setPendingOpenConfirm(false);
          return;
        }
        // In inline workspace tab mode, Esc must never kick the user back to LaTeX/TikZ.
        if (embedMode !== 'inline') {
          onClose();
        }
        return;
      }
      if (ev.key === 'F1') {
        ev.preventDefault();
        setDrawerOpen(true);
        setDrawerTab('f1');
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        void handleBuild();
        return;
      }
      if (
        (ev.ctrlKey || ev.metaKey) &&
        !ev.shiftKey &&
        !ev.altKey &&
        matchesPhysicalKey(ev, 'KeyO', 'o')
      ) {
        if (presetsOpen || pendingPreset || pendingOpenConfirm) return;
        if (embedMode === 'inline' && document.querySelector('[role="dialog"][aria-modal="true"]')) {
          return;
        }
        ev.preventDefault();
        if (dirty) setPendingOpenConfirm(true);
        else void runOpenFile();
        return;
      }
      if (
        (ev.ctrlKey || ev.metaKey) &&
        !ev.shiftKey &&
        !ev.altKey &&
        matchesPhysicalKey(ev, 'KeyS', 's')
      ) {
        ev.preventDefault();
        void handleSave();
        return;
      }
      if (
        (ev.ctrlKey || ev.metaKey) &&
        matchesPhysicalKey(ev, 'Slash', '/') &&
        ev.target === textareaRef.current
      ) {
        ev.preventDefault();
        const el = textareaRef.current;
        if (!el) return;
        const toggled = toggleTypstLineComments(
          el.value,
          el.selectionStart ?? 0,
          el.selectionEnd ?? 0
        );
        setHistory((prev) =>
          pushTypstHistory(prev, toggled.textLf, toggled.selEnd, 'Комментирование //')
        );
        requestAnimationFrame(() => {
          if (!textareaRef.current) return;
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(toggled.selStart, toggled.selEnd);
        });
        return;
      }
      const target = ev.target as HTMLElement | null;
      const inOtherField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (!inOtherField && (ev.ctrlKey || ev.metaKey) && !ev.altKey) {
        const isZ = ev.code === 'KeyZ' || ev.key.toLowerCase() === 'z';
        const isY = ev.code === 'KeyY' || ev.key.toLowerCase() === 'y';
        if (isZ && !ev.shiftKey) {
          ev.preventDefault();
          handleUndo();
          return;
        }
        if ((isZ && ev.shiftKey) || (isY && !ev.shiftKey)) {
          ev.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dirty, embedMode, handleBuild, handleRedo, handleSave, handleUndo, onClose, open, pendingOpenConfirm, pendingPreset, presetsOpen, runOpenFile]);

  if (!open) return null;

  const inTauri = isTauriRuntime();
  const hasPreview = Boolean(lastGoodPng);
  const previewIsStale = hasPreview && !exportCheck.allowed;
  const typstMissing = inTauri && runtimeInfo?.typstPresent === false;
  const cetzMissing = inTauri && usesCetz && runtimeInfo?.typstCetzPresent === false;
  const previewScaleStyle =
    zoomMode === 'fit'
      ? { maxWidth: '100%', maxHeight: '100%' }
      : { width: `${zoomMode}%`, maxWidth: 'none' };

  return (
    <div
      data-testid="typst-workbench-modal"
      className={
        embedMode === 'inline'
          ? 'flex-1 min-h-0 flex flex-col bg-[var(--tz-panel)] text-[var(--tz-text)] overflow-hidden'
          : 'fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-3'
      }
    >
      <div
        role={embedMode === 'inline' ? 'region' : 'dialog'}
        aria-modal={embedMode === 'inline' ? undefined : true}
        aria-label="Генератор Typst / CeTZ (.typ)"
        className={
          embedMode === 'inline'
            ? 'w-full h-full min-h-0 bg-[var(--tz-panel)] text-[var(--tz-text)] flex flex-col overflow-hidden'
            : 'w-full h-full max-w-[1440px] max-h-[92vh] rounded-lg border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-text)] shadow-2xl flex flex-col overflow-hidden'
        }
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--tz-outline)] bg-[var(--tz-panel)]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-[var(--tz-info-bg)] text-[var(--tz-info)] border border-[var(--tz-info-border)] font-mono text-[10px] font-bold">
              Typst / CeTZ
            </span>
            <span className="font-mono text-xs font-semibold truncate">
              {filename}
              {dirty ? ' *' : ''}
            </span>
            <span className="text-[10px] text-[var(--tz-muted)] font-mono shrink-0">
              {lineEnding} · стр. {caretPos.line}:{caretPos.col}
            </span>
            {runtimeInfo?.typstVersion && (
              <span className="hidden md:inline text-[10px] text-[var(--tz-ok)] font-mono truncate">
                {runtimeInfo.typstVersion}
                {runtimeInfo.typstCetzVersion ? ` · CeTZ ${runtimeInfo.typstCetzVersion}` : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end text-xs">
            <button
              type="button"
              onClick={() => (dirty ? setPendingOpenConfirm(true) : void runOpenFile())}
              title="Открыть файл .typ с диска (Ctrl+O)"
              className="h-7 inline-flex items-center gap-1 px-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Открыть</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              title="Сохранить файл .typ на диск (Ctrl+S)"
              className="h-7 inline-flex items-center gap-1 px-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Сохранить</span>
            </button>
            <button
              type="button"
              disabled={!canUndoTypstHistory(history)}
              onClick={handleUndo}
              title={canUndoTypstHistory(history) ? 'Отменить правку Typst (Ctrl+Z)' : 'Нет правок для отмены'}
              aria-label="Отменить правку Typst"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-40 border border-[var(--tz-outline)]"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedoTypstHistory(history)}
              onClick={handleRedo}
              title={canRedoTypstHistory(history) ? 'Повторить правку Typst (Ctrl+Y)' : 'Нет отменённых правок для повтора'}
              aria-label="Повторить правку Typst"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-40 border border-[var(--tz-outline)]"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <div ref={presetMenuRef} className="relative">
              <button
                type="button"
                data-testid="typst-presets-btn"
                aria-expanded={presetsOpen}
                title={presetsOpen ? undefined : 'Открыть галерею шаблонов Typst / CeTZ'}
                onClick={() => setPresetsOpen((v) => !v)}
                className="h-7 inline-flex items-center gap-1 px-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
              >
                <span>Шаблоны ({TYPST_PRESETS.length})</span>
                <ChevronDown className="w-3 h-3" />
              </button>
              {presetsOpen && (
                <div
                  data-testid="typst-presets-gallery"
                  className="absolute right-0 top-full mt-1 w-96 max-h-[26rem] z-50 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] shadow-2xl flex flex-col overflow-hidden"
                >
                  <div className="px-2.5 py-2 border-b border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-wrap gap-1">
                    {TYPST_PRESET_CATEGORIES.map((cat) => {
                      const active = presetCategory === cat.id;
                      const count =
                        cat.id === 'all'
                          ? TYPST_PRESETS.length
                          : TYPST_PRESETS.filter((p) => p.category === cat.id).length;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setPresetCategory(cat.id)}
                          className={`px-2 py-0.5 rounded-full text-[10px] border ${
                            active
                              ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                              : 'border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-muted)]'
                          }`}
                        >
                          {cat.labelRu} ({count})
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto py-1">
                    {filteredPresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`typst-preset-${preset.id}`}
                        onClick={() => requestPreset(preset)}
                        className="w-full text-left px-3 py-2 hover:bg-[var(--tz-hover)] flex flex-col gap-0.5 border-b border-[var(--tz-outline)]/40 last:border-b-0"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs truncate">{preset.labelRu}</span>
                          <span className="shrink-0 text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[var(--tz-muted)]">
                            {preset.usesCetz ? '@preview/cetz' : 'pure typst'}
                          </span>
                        </div>
                        <span className="text-[10px] text-[var(--tz-muted)]">
                          {preset.categoryRu} · {preset.shortHintRu}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              className={`h-7 inline-flex items-center gap-1 px-2 rounded border border-[var(--tz-outline)] ${
                drawerOpen
                  ? 'bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                  : 'bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Файлы / F1</span>
            </button>
            <button
              type="button"
              onClick={() => setSoftWrap((v) => !v)}
              title="Перенос строк"
              aria-label="Перенос строк Typst"
              className={`h-7 w-7 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] ${
                softWrap ? 'bg-[var(--tz-accent)]/20 text-[var(--tz-link)]' : 'bg-[var(--tz-button)]'
              }`}
            >
              <WrapText className="w-3.5 h-3.5" />
            </button>
            {building ? (
              <button
                type="button"
                onClick={() => void handleStopBuild()}
                className="h-7 inline-flex items-center gap-1 px-2.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold"
              >
                <Square className="w-3 h-3" />
                <span>Стоп</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="typst-build-btn"
                onClick={() => void handleBuild()}
                className="h-7 inline-flex items-center gap-1 px-2.5 rounded bg-[var(--tz-accent)] hover:opacity-90 text-white font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Собрать PDF</span>
              </button>
            )}
            {embedMode !== 'inline' && (
              <button
                type="button"
                onClick={onClose}
                title="Закрыть (Esc)"
                aria-label="Закрыть генератор Typst"
                className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Missing Engine / CeTZ / Conflict / Confirm Banners */}
        {(typstMissing || cetzMissing) && (
          <div className="px-3 py-1.5 border-b border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-xs flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Stethoscope className="w-3.5 h-3.5 shrink-0" />
              {typstMissing
                ? 'Внешний Typst CLI не найден. Тихая автоустановка запрещена — установите typst локально и проверьте в разделе «Проверка TeX».'
                : 'Локальный кэш @preview/cetz не обнаружен. Для оффлайн-рендера CeTZ предзагрузите пакет или выберите шаблон «Чистый Typst».'}
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDoctor();
              }}
              className="px-2 py-0.5 rounded border border-amber-400/50 bg-amber-500/20 hover:bg-amber-500/30 font-semibold shrink-0"
            >
              Открыть Доктор
            </button>
          </div>
        )}

        {externalConflict && (
          <div className="px-3 py-1.5 border-b border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-xs flex items-center justify-between gap-2">
            <span>
              Файл <strong>{externalConflict.filename}</strong> изменён вне студии ({externalConflict.externalEditor}).
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleAcceptExternalConflict}
                className="px-2 py-0.5 rounded bg-amber-500/30 border border-amber-400/60 font-semibold"
              >
                Перезагрузить с диска
              </button>
              <button
                type="button"
                onClick={() => setExternalConflict(null)}
                className="px-2 py-0.5 rounded border border-[var(--tz-outline)]"
              >
                Оставить буфер
              </button>
            </div>
          </div>
        )}

        {(pendingPreset || pendingOpenConfirm) && (
          <div className="px-3 py-1.5 border-b border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)] text-xs flex items-center justify-between gap-2">
            <span>Есть несохранённые правки в {filename}. Заменить содержимое буфера?</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  pendingPreset ? applyPresetNow(pendingPreset) : void runOpenFile()
                }
                className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold"
              >
                Да, заменить
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingPreset(null);
                  setPendingOpenConfirm(false);
                }}
                className="px-2 py-0.5 rounded border border-[var(--tz-outline)]"
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        {/* Main Split Body */}
        <div className="flex-1 min-h-0 flex">
          {/* Source Editor */}
          <div className="w-[46%] min-w-[280px] border-r border-[var(--tz-outline)] flex flex-col min-h-0">
            <WorkbenchCodeEditor
              textareaRef={textareaRef}
              gutterRef={gutterRef}
              lineNumbers={lineNumbers}
              value={editorText}
              fontSizePt={fontSizePt}
              softWrap={softWrap}
              ariaLabel="Редактор исходного кода Typst / CeTZ"
              onChange={(nextLf, pos) => {
                setHistory((prev) =>
                  pushTypstHistory(prev, nextLf, pos, 'Правка кода Typst', Date.now(), true)
                );
                setCaretOffset(pos);
                setCaretPos(getLineColAtOffset(nextLf, pos));
              }}
              onCaretMove={(pos, val) => {
                setCaretOffset(pos);
                setCaretPos(getLineColAtOffset(val, pos));
              }}
            />

            {/* Diagnostics strip */}
            {(errorRu || diagnostics.length > 0) && (
              <div className="max-h-36 overflow-y-auto border-t border-[var(--tz-outline)] bg-[var(--tz-panel)] p-2 space-y-1 text-[11px]">
                {errorRu && (
                  <div className="flex items-start gap-1.5 text-[var(--tz-err)] font-medium">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{errorRu}</span>
                  </div>
                )}
                {diagnostics.map((d, idx) => (
                  <button
                    key={`${d.file ?? 'stdin'}-${d.line ?? 0}-${idx}`}
                    type="button"
                    onClick={() => jumpToDiagnostic(d)}
                    className={`w-full text-left px-2 py-1 rounded border flex items-center justify-between gap-2 ${
                      d.severity === 'error'
                        ? 'border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)]'
                        : 'border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)]'
                    }`}
                  >
                    <span className="truncate">{d.message}</span>
                    <span className="font-mono text-[10px] shrink-0">
                      {d.file ? `${d.file.split(/[\\/]/).pop()}:` : ''}
                      {d.line ?? '?'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Authoritative Preview Pane */}
          <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-[var(--tz-inset)]">
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[11px] flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                {previewIsStale ? (
                  <span className="inline-flex items-center gap-1 text-[var(--tz-warn)] font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Устарел</span>
                  </span>
                ) : hasPreview ? (
                  <span className="inline-flex items-center gap-1 text-[var(--tz-ok)] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Актуален</span>
                  </span>
                ) : (
                  <span className="text-[var(--tz-muted)]">Нет сборки</span>
                )}
                {lastRenderMs !== null && (
                  <span className="font-mono text-[10px] text-[var(--tz-muted)]">
                    {lastRenderMs} мс
                  </span>
                )}
                {physicalDimsLabel && (
                  <span className="font-mono text-[10px] text-[var(--tz-muted)] hidden xl:inline">
                    {physicalDimsLabel}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                <select
                  aria-label="Масштаб предпросмотра Typst"
                  value={zoomMode}
                  onChange={(ev) => setZoomMode(ev.target.value as PreviewZoomMode)}
                  className="h-6 px-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[10px]"
                >
                  <option value="fit">Вписать</option>
                  <option value="75">75%</option>
                  <option value="100">100%</option>
                  <option value="150">150%</option>
                  <option value="200">200%</option>
                </select>
                <WorkbenchExportButtons
                  disabled={!exportCheck.allowed}
                  reasonRu={exportCheck.reasonRu}
                  onExport={(fmt) => void handleExport(fmt)}
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-4 flex items-center justify-center">
              {hasPreview && lastGoodPng ? (
                <img
                  src={lastGoodPng}
                  alt={lastEngineLabelRu ?? 'Предпросмотр Typst / CeTZ'}
                  style={previewScaleStyle}
                  className={`bg-[var(--tz-canvas-sheet)] rounded shadow-lg ${previewIsStale ? 'opacity-70 ring-2 ring-amber-400/70' : ''}`}
                />
              ) : (
                <div className="max-w-sm text-center text-xs text-[var(--tz-muted)] space-y-2">
                  <p>
                    Нажмите <strong>Собрать PDF</strong> (<code className="font-mono">Ctrl+Enter</code>),
                    чтобы скомпилировать <code className="font-mono">.typ</code> через внешний CLI{' '}
                    <code className="font-mono">typst</code>.
                  </p>
                  <p className="text-[11px]">
                    Пресеты <strong>CeTZ</strong> и чистого <strong>Typst</strong> доступны в меню{' '}
                    <strong>Шаблоны ({TYPST_PRESETS.length})</strong>.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right Drawer: Dependencies & Russian F1 */}
          {drawerOpen && (
            <aside className="w-76 shrink-0 border-l border-[var(--tz-outline)] bg-[var(--tz-panel)] flex flex-col min-h-0 text-xs">
              <div className="flex items-center border-b border-[var(--tz-outline)] bg-[var(--tz-panel)]">
                <button
                  type="button"
                  data-testid="typst-drawer-deps-tab"
                  onClick={() => setDrawerTab('deps')}
                  className={`flex-1 py-1.5 px-2 inline-flex items-center justify-center gap-1 border-b-2 font-semibold text-[11px] ${
                    drawerTab === 'deps'
                      ? 'border-[var(--tz-accent)] text-[var(--tz-link)]'
                      : depHasWarning
                        ? 'border-transparent text-[var(--tz-warn)]'
                        : 'border-transparent text-[var(--tz-muted)]'
                  }`}
                >
                  <FileCode2 className="w-3 h-3" />
                  <span>Файлы ({localDeps.length})</span>
                </button>
                <button
                  type="button"
                  data-testid="typst-drawer-f1-tab"
                  onClick={() => setDrawerTab('f1')}
                  className={`flex-1 py-1.5 px-2 inline-flex items-center justify-center gap-1 border-b-2 font-semibold text-[11px] ${
                    drawerTab === 'f1'
                      ? 'border-[var(--tz-accent)] text-[var(--tz-link)]'
                      : 'border-transparent text-[var(--tz-muted)]'
                  }`}
                >
                  <BookOpen className="w-3 h-3" />
                  <span>F1 ({TYPST_F1_CATALOG.length})</span>
                </button>
              </div>

              {drawerTab === 'deps' ? (
                <WorkbenchDependenciesTab
                  summaryLabel={`Локальные: ${localDeps.length} · Пакеты: ${packageDeps.length}`}
                  emptyNotice={
                    <>
                      Локальных зависимостей (<code>#import</code>/<code>#include</code>/<code>#image</code>/<code>#read</code>) не найдено.
                    </>
                  }
                  saveToCheckNotice={
                    <>
                      Сохраните <code>.typ</code> на диск для проверки SHA-256 локальных файлов.
                    </>
                  }
                  localDeps={localDeps.map((dep) => ({
                    key: `${dep.kind}-${dep.resolvedPath}-${dep.line}`,
                    displayPath: dep.resolvedPath,
                    resolvedPath: dep.resolvedPath,
                    kindLabel: dep.kind,
                    line: dep.line,
                    rawTarget: dep.rawTarget,
                    isRelativeSafe: dep.isRelativeSafe,
                  }))}
                  localDepPaths={localDepPaths}
                  depStatusByPath={depStatusByPath}
                  depChecking={depChecking}
                  depErrorRu={depErrorRu}
                  nativePath={nativePath}
                  inTauri={inTauri}
                  maxPaths={MAX_TYPST_DEP_PATHS}
                  onRefresh={() => void refreshDependencies()}
                  onJumpToLine={(line, message) =>
                    jumpToDiagnostic({ line, severity: 'warning', message })
                  }
                  extraFooter={
                    packageDeps.length > 0 ? (
                      <div className="space-y-1 pt-1 border-t border-[var(--tz-outline)]">
                        <div className="text-[10px] text-[var(--tz-muted)]">Пакеты Typst Universe:</div>
                        <div className="flex flex-wrap gap-1">
                          {packageDeps.map((dep) => (
                            <span
                              key={`pkg-${dep.resolvedPath}`}
                              className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] font-mono text-[10px]"
                            >
                              {dep.resolvedPath}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : undefined
                  }
                />
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
                  <div className="flex flex-wrap gap-1">
                    {TYPST_F1_CATALOG.map((entry) => {
                      const isActive = activeF1Entry?.id === entry.id;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => setSelectedF1Id(entry.id)}
                          className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                            isActive
                              ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/20 text-[var(--tz-link)] font-semibold'
                              : 'border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-muted)]'
                          }`}
                        >
                          {entry.token}
                        </button>
                      );
                    })}
                  </div>
                  {activeF1Entry && (
                    <div className="p-2.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-xs text-[var(--tz-link)]">
                          {activeF1Entry.token}
                        </span>
                        <span className="text-[10px] text-[var(--tz-muted)]">
                          {activeF1Entry.categoryRu}
                        </span>
                      </div>
                      <pre className="p-1.5 rounded bg-[var(--tz-inset)] font-mono text-[10px] whitespace-pre-wrap break-words border border-[var(--tz-outline)]">
                        {activeF1Entry.syntax}
                      </pre>
                      <div>
                        <span className="text-[var(--tz-muted)]">Эффект: </span>
                        {activeF1Entry.effectRu}
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">Параметры: </span>
                        {activeF1Entry.paramsRu}
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">Дефолт: </span>
                        <code className="font-mono">{activeF1Entry.defaultValue}</code>
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">Ограничения: </span>
                        {activeF1Entry.limitationsRu}
                      </div>
                      <div className="text-[10px] text-[var(--tz-muted)]">
                        {activeF1Entry.manualLocatorRu}
                      </div>
                      <pre className="p-1.5 rounded bg-[var(--tz-inset)] font-mono text-[10px] whitespace-pre-wrap break-words border border-[var(--tz-outline)]">
                        {activeF1Entry.example}
                      </pre>
                      <button
                        type="button"
                        onClick={() => handleInsertF1Example(activeF1Entry)}
                        className="w-full h-7 rounded bg-[var(--tz-accent)] hover:opacity-90 text-white font-semibold"
                      >
                        Вставить пример
                      </button>
                    </div>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-3 py-1 border-t border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[11px] text-[var(--tz-muted)]">
          <span className="truncate">{statusMessage ?? 'Готово.'}</span>
          <span className="font-mono shrink-0">
            Ctrl+Enter сборка · Ctrl+S сохр. · Ctrl+/ комм. · Ctrl+Z/Y · F1 · Esc
          </span>
        </div>
      </div>
    </div>
  );
};
