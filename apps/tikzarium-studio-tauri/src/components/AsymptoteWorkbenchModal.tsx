import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode2,
  FolderOpen,
  GitCompareArrows,
  Play,
  Redo2,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Stethoscope,
  Undo2,
  WrapText,
  X,
} from 'lucide-react';
import {
  ASYMPTOTE_F1_CATALOG,
  canRedoAsymptoteHistory,
  canUndoAsymptoteHistory,
  createAsymptoteHistory,
  pushAsymptoteHistory,
  redoAsymptoteHistory,
  resolveAsymptoteF1AtCursor,
  scanAsymptoteEditableLiterals,
  toggleAsymptoteLineComments,
  undoAsymptoteHistory,
  validateAndApplyAsymptoteLiteralPatch,
} from '../domain/asymptoteCatalogAndPatch';
import type {
  AsymptoteEditableLiteral,
  AsymptoteF1Entry,
  AsymptoteHistoryStack,
} from '../domain/asymptoteCatalogAndPatch';
import {
  ASYMPTOTE_PRESET_CATEGORIES,
  ASYMPTOTE_PRESETS,
  ASYMPTOTE_TEX_BACKENDS,
  canExportCurrentAsymptotePdf,
  collectLocalAsymptoteDependencyPaths,
  computeAsymptoteLineDiff,
  diagnosticFileBadge,
  formatPhysicalPdfDimensionsRu,
  isDiagnosticForActiveAsymptoteBuffer,
  lineColumnToOffset,
  parseAsymptoteColumnFromMessage,
  restoreAsymptoteLineEnding,
  scanAsymptoteDependencies,
} from '../domain/asymptoteStudio';
import type {
  AsymptotePresetCategoryId,
  AsymptotePresetSpec,
  AsymptoteTexBackendId,
} from '../domain/asymptoteStudio';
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
  tauriPickAndOpenAsymptoteFile,
  tauriRenderAsymptote,
  tauriSaveAsymptoteDocument,
} from '../domain/tauriNativeBridge';
import type {
  TauriDataDependencyStatusDto,
  TauriRuntimeInfo,
} from '../domain/tauriNativeBridge';

export interface AsymptoteWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  runtimeInfo: TauriRuntimeInfo | null;
  fontSizePt: number;
  onOpenDoctor: () => void;
  onNotify?: (message: string) => void;
}

type PreviewZoomMode = 'fit' | '75' | '100' | '150' | '200';
type SearchBarMode = null | 'find' | 'goto';
type DrawerTab = 'l3' | 'deps' | 'f1' | 'diff';
type DiffCompareMode = 'saved' | 'disk';

interface ExternalAsyConflict {
  diskSource: string;
  filename: string;
  externalEditor: string;
}

const DEFAULT_PRESET = ASYMPTOTE_PRESETS[0];
const MAX_ASY_DEP_PATHS = 64;

function toLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function defaultExtNameFor(asyFilename: string, ext: 'pdf' | 'svg' | 'png'): string {
  const trimmed = asyFilename.trim() || 'figure.asy';
  const stem = trimmed.toLowerCase().endsWith('.asy')
    ? trimmed.slice(0, -4)
    : trimmed;
  return ext === 'png' ? `${stem}_300dpi.png` : `${stem}.${ext}`;
}

function dirnameOfPath(filePath: string | null): string | null {
  if (!filePath) return null;
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (idx < 0) return null;
  if (idx === 0) return '/';
  const parent = filePath.slice(0, idx);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

function defaultPdfNameFor(asyFilename: string): string {
  return defaultExtNameFor(asyFilename, 'pdf');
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

function findMatchOffsets(text: string, query: string): number[] {
  if (!query) return [];
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const out: number[] = [];
  let pos = 0;
  while (pos <= lowerText.length - lowerQuery.length) {
    const idx = lowerText.indexOf(lowerQuery, pos);
    if (idx === -1) break;
    out.push(idx);
    pos = idx + Math.max(1, lowerQuery.length);
  }
  return out;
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
  // Controlled `<textarea>` stays LF-normalized so React 19 never reassigns CRLF.
  const [history, setHistory] = useState<AsymptoteHistoryStack>(() =>
    createAsymptoteHistory(toLf(DEFAULT_PRESET.source), 'Шаблон по умолчанию')
  );
  const [savedSource, setSavedSource] = useState<string>(DEFAULT_PRESET.source);
  const [texBackend, setTexBackend] = useState<AsymptoteTexBackendId>(
    DEFAULT_PRESET.texBackend
  );
  const [softWrap, setSoftWrap] = useState<boolean>(false);
  const [presetsOpen, setPresetsOpen] = useState<boolean>(false);
  const [presetCategory, setPresetCategory] = useState<AsymptotePresetCategoryId>('all');
  const [zoomMode, setZoomMode] = useState<PreviewZoomMode>('fit');
  const [searchMode, setSearchMode] = useState<SearchBarMode>(null);
  const [findQuery, setFindQuery] = useState<string>('');
  const [findIndex, setFindIndex] = useState<number>(0);
  const [gotoQuery, setGotoQuery] = useState<string>('');
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('l3');
  const [diffMode, setDiffMode] = useState<DiffCompareMode>('saved');
  const [selectedF1Id, setSelectedF1Id] = useState<string | null>(null);
  const [literalDrafts, setLiteralDrafts] = useState<Record<string, string>>({});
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
  const [lastBuiltBackend, setLastBuiltBackend] =
    useState<AsymptoteTexBackendId | null>(null);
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
  const [pendingPreset, setPendingPreset] = useState<AsymptotePresetSpec | null>(null);
  const [pendingOpenConfirm, setPendingOpenConfirm] = useState<boolean>(false);
  const [externalConflict, setExternalConflict] = useState<ExternalAsyConflict | null>(
    null
  );

  const editorText = history.entries[history.index]?.textLf ?? '';
  const savedTextLf = useMemo(() => toLf(savedSource), [savedSource]);
  const hasEdits = editorText !== savedTextLf;
  const effectiveSource = useMemo(
    () => (hasEdits ? restoreAsymptoteLineEnding(editorText, lineEnding) : savedSource),
    [editorText, hasEdits, lineEnding, savedSource]
  );
  const dirty = hasEdits && effectiveSource !== savedSource;

  const revisionRef = useRef<number>(1);
  const buildTicketRef = useRef<number>(0);
  const sessionSeqRef = useRef<number>(1);
  const docIdRef = useRef<string>('asy-workbench-1');
  const depSeqRef = useRef<number>(0);
  const docEpochRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const findConfirmedRef = useRef<boolean>(false);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const gotoInputRef = useRef<HTMLInputElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const presetMenuRef = useRef<HTMLDivElement | null>(null);
  const liveRef = useRef({
    effectiveSource,
    texBackend,
    nativePath,
    filename,
    baselineSha256,
    history,
    builtDepDigests,
    localDepPaths: [] as string[],
  });
  liveRef.current = {
    effectiveSource,
    texBackend,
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

  // Subscribe to external disk edits strictly for the active Asymptote session.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void subscribeTauriExternalFileChanges((payload) => {
      if (cancelled || !mountedRef.current) return;
      if (!payload.docId || payload.docId !== docIdRef.current) return;
      const diskSha = computeSourceDigest(payload.diskSource);
      const currentSha = computeSourceDigest(liveRef.current.effectiveSource);
      const baseline = liveRef.current.baselineSha256;
      if (diskSha === currentSha || (baseline && diskSha === baseline)) return;
      setExternalConflict({
        diskSource: payload.diskSource,
        filename: payload.filename,
        externalEditor: payload.externalEditor,
      });
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    if (searchMode === 'find') {
      requestAnimationFrame(() => findInputRef.current?.focus());
    } else if (searchMode === 'goto') {
      requestAnimationFrame(() => gotoInputRef.current?.focus());
    }
  }, [searchMode]);

  const rotateSessionDocId = useCallback(() => {
    const prevId = docIdRef.current;
    if (isTauriRuntime() && liveRef.current.nativePath) {
      void tauriCloseTexDocument(prevId).catch(() => {});
    }
    sessionSeqRef.current += 1;
    docIdRef.current = `asy-workbench-${sessionSeqRef.current}`;
    liveRef.current.nativePath = null;
  }, []);

  const lineCount = useMemo(() => editorText.split('\n').length, [editorText]);
  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, idx) => idx + 1),
    [lineCount]
  );

  const asyDependencies = useMemo(
    () => scanAsymptoteDependencies(effectiveSource),
    [effectiveSource]
  );
  const localAsyDeps = useMemo(
    () => asyDependencies.filter((d) => !d.isStdlib),
    [asyDependencies]
  );
  const stdlibAsyDeps = useMemo(
    () => asyDependencies.filter((d) => d.isStdlib),
    [asyDependencies]
  );
  const localDepPaths = useMemo(
    () => collectLocalAsymptoteDependencyPaths(localAsyDeps),
    [localAsyDeps]
  );
  const localDepPathsKey = useMemo(() => localDepPaths.join('\0'), [localDepPaths]);
  liveRef.current.localDepPaths = localDepPaths;

  const depStatusByPath = useMemo(() => {
    const map = new Map<string, TauriDataDependencyStatusDto>();
    for (const row of depRows) {
      map.set(row.path, row);
    }
    return map;
  }, [depRows]);

  const filteredPresets = useMemo(
    () =>
      presetCategory === 'all'
        ? ASYMPTOTE_PRESETS
        : ASYMPTOTE_PRESETS.filter((p) => p.category === presetCategory),
    [presetCategory]
  );

  const depHasWarning = useMemo(() => {
    if (depErrorRu) return true;
    if (localDepPaths.length > MAX_ASY_DEP_PATHS) return true;
    if (localAsyDeps.some((d) => !d.isRelativeSafe)) return true;
    return depRows.some(
      (r) =>
        r.status === 'STALE' ||
        r.status === 'MISSING' ||
        r.status === 'UNSAFE_PATH' ||
        r.status === 'TOO_LARGE' ||
        (lastBuiltSha256 !== null &&
          (r.status === 'UNBUILT' || r.status === 'NO_BASE_DIR'))
    );
  }, [depErrorRu, depRows, lastBuiltSha256, localAsyDeps, localDepPaths.length]);

  const staleDependencyReasonRu = useMemo(() => {
    if (depErrorRu) {
      return `Экспорт заблокирован: ${depErrorRu}`;
    }
    if (localDepPaths.length > MAX_ASY_DEP_PATHS) {
      return `Экспорт заблокирован: найдено ${localDepPaths.length} локальных зависимостей (лимит проверки SHA-256: ${MAX_ASY_DEP_PATHS}).`;
    }
    const unsafe = localAsyDeps.find((d) => !d.isRelativeSafe);
    if (unsafe) {
      return `Экспорт заблокирован: небезопасный путь зависимости «${unsafe.resolvedPath}».`;
    }
    if (depChecking && lastBuiltSha256 !== null && localDepPaths.length > 0) {
      return 'Экспорт временно заблокирован: выполняется проверка SHA-256 локальных зависимостей…';
    }
    const problem = depRows.find(
      (r) =>
        r.status === 'STALE' ||
        r.status === 'MISSING' ||
        r.status === 'UNSAFE_PATH' ||
        r.status === 'TOO_LARGE' ||
        (lastBuiltSha256 !== null &&
          (r.status === 'UNBUILT' || r.status === 'NO_BASE_DIR'))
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
        return `Экспорт заблокирован: зависимость «${problem.path}» превышает лимит 16 МиБ.`;
      case 'UNBUILT':
        return `PDF устарел: зависимость «${problem.path}» добавлена после сборки.`;
      case 'NO_BASE_DIR':
        return `Экспорт заблокирован: сохраните .asy рядом с зависимостью «${problem.path}» для проверки SHA-256.`;
      default:
        return null;
    }
  }, [depChecking, depErrorRu, depRows, lastBuiltSha256, localAsyDeps, localDepPaths.length]);

  const refreshDependencies = useCallback(
    async (overrideBuiltDigests?: Record<string, string>): Promise<Record<string, string>> => {
      const paths = liveRef.current.localDepPaths;
      if (!open || paths.length === 0) {
        depSeqRef.current += 1;
        setDepRows([]);
        setDepErrorRu(null);
        setDepChecking(false);
        return {};
      }
      if (!isTauriRuntime()) {
        setDepRows([]);
        setDepErrorRu(null);
        setDepChecking(false);
        return {};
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
          return {};
        }
        setDepRows(resp.items);
        const digests: Record<string, string> = {};
        for (const row of resp.items) {
          if (row.sha256 && (row.status === 'FRESH' || row.status === 'UNBUILT')) {
            digests[row.path] = row.sha256;
          }
        }
        return digests;
      } catch (err) {
        if (!mountedRef.current || seq !== depSeqRef.current || epoch !== docEpochRef.current) {
          return {};
        }
        const msg = err instanceof Error ? err.message : String(err);
        setDepRows([]);
        setDepErrorRu(`Ошибка проверки SHA-256 зависимостей: ${msg}`);
        return {};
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
      canExportCurrentAsymptotePdf(
        lastGoodPdfBase64,
        lastBuiltSha256,
        effectiveSource,
        lastBuiltBackend,
        texBackend,
        staleDependencyReasonRu
      ),
    [
      lastGoodPdfBase64,
      lastBuiltSha256,
      effectiveSource,
      lastBuiltBackend,
      texBackend,
      staleDependencyReasonRu,
    ]
  );

  const l3Scan = useMemo(
    () => scanAsymptoteEditableLiterals(effectiveSource),
    [effectiveSource]
  );

  const cursorF1Entry = useMemo(
    () => resolveAsymptoteF1AtCursor(editorText, caretOffset),
    [editorText, caretOffset]
  );

  const activeF1Entry: AsymptoteF1Entry | null = useMemo(() => {
    if (selectedF1Id) {
      const picked = ASYMPTOTE_F1_CATALOG.find((item) => item.id === selectedF1Id);
      if (picked) return picked;
    }
    return cursorF1Entry ?? ASYMPTOTE_F1_CATALOG[0] ?? null;
  }, [selectedF1Id, cursorF1Entry]);

  const matchOffsets = useMemo(
    () => (searchMode === 'find' ? findMatchOffsets(editorText, findQuery) : []),
    [editorText, findQuery, searchMode]
  );
  const effectiveFindIndex =
    matchOffsets.length > 0 ? Math.min(findIndex, matchOffsets.length - 1) : 0;

  const physicalDimsLabel = useMemo(
    () =>
      lastPageDimsPt
        ? formatPhysicalPdfDimensionsRu(lastPageDimsPt.widthPt, lastPageDimsPt.heightPt)
        : null,
    [lastPageDimsPt]
  );

  const hasPreview = Boolean(lastGoodPng);
  const previewIsStale = hasPreview && !exportCheck.allowed;
  const inTauri = isTauriRuntime();
  const canUndo = canUndoAsymptoteHistory(history);
  const canRedo = canRedoAsymptoteHistory(history);

  const invalidateInFlightBuild = useCallback(() => {
    buildTicketRef.current += 1;
    setBuilding(false);
  }, []);

  const updateCaretFromEl = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    const pos = el.selectionStart ?? 0;
    setCaretOffset(pos);
    setCaretPos(getLineColAtOffset(el.value, pos));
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
    const res = undoAsymptoteHistory(liveRef.current.history);
    if (!res) return;
    liveRef.current.history = res.stack;
    setHistory(res.stack);
    restoreCaret(res.entry.caretOffset);
    setStatusMessage(`Отмена: ${res.entry.labelRu}`);
  }, [restoreCaret]);

  const handleRedo = useCallback(() => {
    const res = redoAsymptoteHistory(liveRef.current.history);
    if (!res) return;
    liveRef.current.history = res.stack;
    setHistory(res.stack);
    restoreCaret(res.entry.caretOffset);
    setStatusMessage(`Повтор: ${res.entry.labelRu}`);
  }, [restoreCaret]);

  const applyPresetNow = useCallback(
    (preset: AsymptotePresetSpec) => {
      invalidateInFlightBuild();
      rotateSessionDocId();
      docEpochRef.current += 1;
      depSeqRef.current += 1;
      revisionRef.current += 1;
      setFilename(preset.suggestedFilename);
      setNativePath(null);
      setBaselineSha256(null);
      setLineEnding('LF');
      setHistory(createAsymptoteHistory(toLf(preset.source), `Шаблон «${preset.labelRu}»`));
      setSavedSource(preset.source);
      setLiteralDrafts({});
      setDepRows([]);
      setBuiltDepDigests({});
      setDepErrorRu(null);
      setDepChecking(false);
      setExternalConflict(null);
      setTexBackend(preset.texBackend);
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
      docEpochRef.current += 1;
      depSeqRef.current += 1;
      invalidateInFlightBuild();
      revisionRef.current += 1;
      setFilename(opened.filename);
      setNativePath(opened.path);
      setBaselineSha256(opened.sourceSha256 ?? computeSourceDigest(opened.source));
      setLineEnding(opened.lineEnding === 'CRLF' ? 'CRLF' : 'LF');
      setHistory(createAsymptoteHistory(toLf(opened.source), `Открыт ${opened.filename}`));
      setSavedSource(opened.source);
      setLiteralDrafts({});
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
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Ошибка сохранения .asy: ${msg}`);
    }
  }, [onNotify]);

  const handleBuild = useCallback(async () => {
    const ticket = ++buildTicketRef.current;
    const rev = ++revisionRef.current;
    const epoch = docEpochRef.current;
    const snapSource = liveRef.current.effectiveSource;
    const snapBackend = liveRef.current.texBackend;
    const snapPath = liveRef.current.nativePath;
    const snapLocalPaths = [...liveRef.current.localDepPaths];
    setBuilding(true);
    setErrorRu(null);
    setDiagnostics([]);
    setStatusMessage(`Сборка .asy (-tex ${snapBackend})…`);

    // Snapshot local dependency SHA-256 before build so concurrent edits are flagged STALE.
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

    const resp = await tauriRenderAsymptote({
      source: snapSource,
      revision: rev,
      dpi: 144,
      texBackend: snapBackend,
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
      setLastBuiltBackend(snapBackend);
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
      setErrorRu(resp.errorRu ?? 'Не удалось собрать Asymptote (.asy).');
      setStatusMessage('Сборка завершилась ошибкой. Прежний предпросмотр сохранён.');
    }
  }, [refreshDependencies]);

  const handleStopBuild = useCallback(async () => {
    invalidateInFlightBuild();
    setStatusMessage('Отмена сборки Asymptote…');
    if (isTauriRuntime()) {
      try {
        await tauriCancelActiveBuild(undefined, 'asymptote');
      } catch {
        // Non-fatal: UI ticket already invalidated.
      }
    }
    if (mountedRef.current) {
      setStatusMessage('Сборка Asymptote отменена.');
    }
  }, [invalidateInFlightBuild]);

  const lineDiff = useMemo(() => {
    if (!open || !drawerOpen || drawerTab !== 'diff') {
      return { addedCount: 0, removedCount: 0, rows: [], truncated: false };
    }
    if (diffMode === 'disk' && externalConflict) {
      return computeAsymptoteLineDiff(editorText, toLf(externalConflict.diskSource));
    }
    return computeAsymptoteLineDiff(savedTextLf, editorText);
  }, [diffMode, drawerOpen, drawerTab, editorText, externalConflict, open, savedTextLf]);

  const handleExportSvg = useCallback(async () => {
    if (!exportCheck.allowed || !lastGoodPdfBase64 || !lastBuiltSha256) {
      setStatusMessage(exportCheck.reasonRu);
      return;
    }
    if (runtimeInfo?.pdftocairoPresent === false) {
      setStatusMessage('Экспорт SVG недоступен: Poppler pdftocairo не найден в системе.');
      return;
    }
    if (!isTauriRuntime()) {
      setStatusMessage('Эталонный экспорт SVG доступен только в нативном окне Tauri v2.');
      return;
    }
    try {
      const exported = await tauriExportAuthoritativeSvg(
        lastGoodPdfBase64,
        defaultExtNameFor(filename, 'svg'),
        exportCheck.currentSourceSha256,
        lastBuiltSha256
      );
      if (!exported || !mountedRef.current) return;
      const msg = `Экспортирован SVG (${exported.bytes} Б, SHA-256 ${exported.artifactSha256.slice(0, 12)}…).`;
      setStatusMessage(msg);
      onNotify?.(msg);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Экспорт SVG отклонён: ${msg}`);
    }
  }, [exportCheck, filename, lastBuiltSha256, lastGoodPdfBase64, onNotify, runtimeInfo?.pdftocairoPresent]);

  const handleExportPng = useCallback(async () => {
    if (!exportCheck.allowed || !lastGoodPdfBase64 || !lastBuiltSha256) {
      setStatusMessage(exportCheck.reasonRu);
      return;
    }
    if (!isTauriRuntime()) {
      setStatusMessage('Эталонный экспорт PNG доступен только в нативном окне Tauri v2.');
      return;
    }
    try {
      const exported = await tauriExportAuthoritativePng(
        lastGoodPdfBase64,
        defaultExtNameFor(filename, 'png'),
        300,
        exportCheck.currentSourceSha256,
        lastBuiltSha256
      );
      if (!exported || !mountedRef.current) return;
      const msg = `Экспортирован PNG 300 DPI (${exported.bytes} Б, SHA-256 ${exported.artifactSha256.slice(0, 12)}…).`;
      setStatusMessage(msg);
      onNotify?.(msg);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Экспорт PNG отклонён: ${msg}`);
    }
  }, [exportCheck, filename, lastBuiltSha256, lastGoodPdfBase64, onNotify]);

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

  const handleApplyLiteralPatch = useCallback(
    (literal: AsymptoteEditableLiteral) => {
      const rawDraft = literalDrafts[literal.id] ?? literal.currentValue;
      const res = validateAndApplyAsymptoteLiteralPatch(
        effectiveSource,
        l3Scan.sourceDigest,
        literal,
        rawDraft
      );
      if (!res.ok) {
        setStatusMessage(res.errorRu ?? 'Параметр отклонён.');
        return;
      }
      const nextLf = toLf(res.nextSource);
      setHistory((prev) =>
        pushAsymptoteHistory(prev, nextLf, caretOffset, res.descriptionRu)
      );
      setLiteralDrafts((prev) => {
        const next = { ...prev };
        delete next[literal.id];
        return next;
      });
      setStatusMessage(`${res.descriptionRu} (можно отменить Ctrl+Z).`);
    },
    [caretOffset, effectiveSource, l3Scan.sourceDigest, literalDrafts]
  );

  const handleInsertF1Example = useCallback(
    (entry: AsymptoteF1Entry) => {
      const el = textareaRef.current;
      const curText = liveRef.current.history.entries[liveRef.current.history.index]?.textLf ?? '';
      const start = el ? (el.selectionStart ?? caretOffset) : curText.length;
      const end = el ? (el.selectionEnd ?? start) : start;
      const prefix = start > 0 && curText[start - 1] !== '\n' ? '\n' : '';
      const suffix = end < curText.length && curText[end] !== '\n' ? '\n' : '';
      const insertion = `${prefix}${entry.example}${suffix}`;
      const nextLf = curText.slice(0, start) + insertion + curText.slice(end);
      const nextCaret = start + insertion.length;
      setHistory((prev) =>
        pushAsymptoteHistory(prev, nextLf, nextCaret, `Вставка примера ${entry.token}`)
      );
      restoreCaret(nextCaret);
      setStatusMessage(`Вставлен пример «${entry.token}» (Ctrl+Z для отмены).`);
    },
    [caretOffset, restoreCaret]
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
    setHistory((prev) =>
      pushAsymptoteHistory(prev, nextLf, 0, 'Принята внешняя версия с диска')
    );
    setLiteralDrafts({});
    setDepRows([]);
    setBuiltDepDigests({});
    setDepErrorRu(null);
    setDepChecking(false);
    setExternalConflict(null);
    setStatusMessage(`Принята обновлённая версия ${externalConflict.filename} с диска.`);
  }, [externalConflict, invalidateInFlightBuild]);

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
      setCaretOffset(offset);
      setCaretPos({ line: diag.line, col });
      const lineHeightPx = Math.round(fontSizePt * 1.45);
      el.scrollTop = Math.max(0, (diag.line - 3) * lineHeightPx);
      if (gutterRef.current) {
        gutterRef.current.scrollTop = el.scrollTop;
      }
    },
    [fontSizePt, nativePath]
  );

  const jumpToFindMatch = useCallback(
    (direction: 1 | -1) => {
      if (matchOffsets.length === 0 || !findQuery) return;
      const nextIdx = !findConfirmedRef.current && direction === 1
        ? effectiveFindIndex
        : (effectiveFindIndex + direction + matchOffsets.length) % matchOffsets.length;
      findConfirmedRef.current = true;
      setFindIndex(nextIdx);
      const offset = matchOffsets[nextIdx];
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(offset, offset + findQuery.length);
      const pos = getLineColAtOffset(el.value, offset);
      setCaretOffset(offset);
      setCaretPos(pos);
      const lineHeightPx = Math.round(fontSizePt * 1.45);
      el.scrollTop = Math.max(0, (pos.line - 3) * lineHeightPx);
      if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
    },
    [effectiveFindIndex, findQuery, fontSizePt, matchOffsets]
  );

  const runGotoLine = useCallback(() => {
    const match = /^\s*(\d+)(?::(\d+))?\s*$/.exec(gotoQuery);
    if (!match) {
      setStatusMessage('Формат перехода: строка или строка:колонка (например, 12 или 12:5).');
      return;
    }
    const line1 = Math.max(1, Number.parseInt(match[1], 10));
    const col1 = match[2] ? Math.max(1, Number.parseInt(match[2], 10)) : 1;
    const el = textareaRef.current;
    if (!el) return;
    const offset = lineColumnToOffset(el.value, line1, col1);
    setSearchMode(null);
    el.focus();
    el.setSelectionRange(offset, offset);
    setCaretOffset(offset);
    setCaretPos(getLineColAtOffset(el.value, offset));
    const lineHeightPx = Math.round(fontSizePt * 1.45);
    el.scrollTop = Math.max(0, (line1 - 3) * lineHeightPx);
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
  }, [fontSizePt, gotoQuery]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing) return;
      const target = ev.target;
      const inEditor = target === textareaRef.current;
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
        if (searchMode !== null) {
          setSearchMode(null);
          textareaRef.current?.focus();
          return;
        }
        onClose();
        return;
      }
      if (ev.key === 'F1') {
        ev.preventDefault();
        ev.stopPropagation();
        setSelectedF1Id(null);
        setDrawerTab('f1');
        setDrawerOpen(true);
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
        (ev.ctrlKey || ev.metaKey) &&
        !ev.shiftKey &&
        !ev.altKey &&
        (ev.code === 'KeyF' || ev.key.toLowerCase() === 'f')
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        findConfirmedRef.current = false;
        setFindIndex(0);
        setSearchMode('find');
        return;
      }
      if (
        (ev.ctrlKey || ev.metaKey) &&
        !ev.shiftKey &&
        !ev.altKey &&
        (ev.code === 'KeyG' || ev.key.toLowerCase() === 'g')
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        setSearchMode('goto');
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
        return;
      }
      const inSecondaryInput =
        !inEditor &&
        (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement);
      if (!inSecondaryInput && (ev.ctrlKey || ev.metaKey) && !ev.altKey) {
        const isZ = ev.code === 'KeyZ' || ev.key.toLowerCase() === 'z';
        const isY = ev.code === 'KeyY' || ev.key.toLowerCase() === 'y';
        if (isZ && !ev.shiftKey) {
          ev.preventDefault();
          ev.stopPropagation();
          handleUndo();
          return;
        }
        if ((isZ && ev.shiftKey) || (isY && !ev.shiftKey)) {
          ev.preventDefault();
          ev.stopPropagation();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    handleBuild,
    handleRedo,
    handleSave,
    handleUndo,
    onClose,
    open,
    pendingOpenConfirm,
    pendingPreset,
    presetsOpen,
    searchMode,
  ]);

  const handleEditorKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.nativeEvent.isComposing) return;
    if (
      (ev.ctrlKey || ev.metaKey) &&
      !ev.shiftKey &&
      !ev.altKey &&
      (ev.code === 'Slash' || ev.key === '/')
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      const el = ev.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      const toggled = toggleAsymptoteLineComments(el.value, start, end);
      const labelRu =
        toggled.action === 'comment'
          ? `Комментарий // (${toggled.toggledLines} стр.)`
          : `Снят комментарий // (${toggled.toggledLines} стр.)`;
      setHistory((prev) =>
        pushAsymptoteHistory(prev, toggled.nextTextLf, toggled.nextSelStart, labelRu)
      );
      requestAnimationFrame(() => {
        const target = textareaRef.current;
        if (!target) return;
        target.focus();
        target.setSelectionRange(toggled.nextSelStart, toggled.nextSelEnd);
        setCaretOffset(toggled.nextSelStart);
        setCaretPos(getLineColAtOffset(target.value, toggled.nextSelStart));
      });
      return;
    }
    if (ev.key === 'Tab') {
      ev.preventDefault();
      const el = ev.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      const nextLf = el.value.slice(0, start) + '  ' + el.value.slice(end);
      setHistory((prev) =>
        pushAsymptoteHistory(prev, nextLf, start + 2, 'Отступ (Tab)')
      );
      restoreCaret(start + 2);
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
      <div className="flex flex-col w-full max-w-6xl h-[90vh] rounded-lg border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-text)] shadow-2xl overflow-hidden">
        {/* Header / Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--tz-outline)] bg-[var(--tz-bg)] text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-bold text-sm whitespace-nowrap">
              Мастерская Asymptote (.asy) · v1.1.0 ST-SCI
            </span>
            <span
              className="px-1.5 py-0.5 rounded bg-[var(--tz-panel)] border border-[var(--tz-outline)] font-mono truncate max-w-[180px]"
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

          <div className="flex flex-wrap items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="asymptote-undo-btn"
              disabled={!canUndo}
              onClick={handleUndo}
              title={
                canUndo
                  ? `Отменить: ${history.entries[history.index]?.labelRu ?? ''} (Ctrl+Z)`
                  : 'Нечего отменять (Ctrl+Z)'
              }
              aria-label="Отменить правку Asymptote"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-40 border border-[var(--tz-outline)]"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="asymptote-redo-btn"
              disabled={!canRedo}
              onClick={handleRedo}
              title={
                canRedo
                  ? `Повторить: ${history.entries[history.index + 1]?.labelRu ?? ''} (Ctrl+Y)`
                  : 'Нечего повторять (Ctrl+Y)'
              }
              aria-label="Повторить правку Asymptote"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-40 border border-[var(--tz-outline)]"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <label className="inline-flex items-center gap-1 text-[11px] text-[var(--tz-muted)] ml-1">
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
                <span>Шаблоны ({ASYMPTOTE_PRESETS.length})</span>
                <ChevronDown className="w-3 h-3" />
              </button>
              {presetsOpen && (
                <div
                  data-testid="asymptote-presets-gallery"
                  className="absolute right-0 top-full mt-1 w-96 max-h-[28rem] z-50 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] shadow-2xl flex flex-col overflow-hidden"
                >
                  <div className="px-2.5 py-2 border-b border-[var(--tz-outline)] bg-[var(--tz-bg)] flex flex-wrap gap-1">
                    {ASYMPTOTE_PRESET_CATEGORIES.map((cat) => {
                      const active = presetCategory === cat.id;
                      const count =
                        cat.id === 'all'
                          ? ASYMPTOTE_PRESETS.length
                          : ASYMPTOTE_PRESETS.filter((p) => p.category === cat.id).length;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          data-testid={`asymptote-preset-cat-${cat.id}`}
                          onClick={() => setPresetCategory(cat.id)}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors ${
                            active
                              ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                              : 'border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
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
                        data-testid={`asymptote-preset-${preset.id}`}
                        onClick={() => requestPreset(preset)}
                        className="w-full text-left px-3 py-2 hover:bg-[var(--tz-hover)] flex flex-col gap-0.5 border-b border-[var(--tz-outline)]/40 last:border-b-0"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs truncate">{preset.labelRu}</span>
                          <span className="shrink-0 text-[9px] font-mono px-1.5 py-0.5 rounded bg-[var(--tz-bg)] border border-[var(--tz-outline)] text-[var(--tz-muted)]">
                            -tex {preset.texBackend}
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
              data-testid="asymptote-drawer-toggle-btn"
              onClick={() => setDrawerOpen((v) => !v)}
              title="Параметры ME-L3 и русская справка F1"
              className={`h-7 inline-flex items-center gap-1 px-2 rounded border border-[var(--tz-outline)] ${
                drawerOpen
                  ? 'bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                  : 'bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Параметры / F1</span>
            </button>

            <button
              type="button"
              onClick={() => setSearchMode((m) => (m === 'find' ? null : 'find'))}
              title="Поиск по коду (Ctrl+F)"
              aria-label="Поиск в Asymptote"
              className={`h-7 w-7 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] ${
                searchMode === 'find'
                  ? 'bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                  : 'bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
            </button>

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
                data-testid="asymptote-stop-btn"
                onClick={() => void handleStopBuild()}
                title="Остановить только сборку Asymptote"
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
              <span>PDF</span>
            </button>
            <button
              type="button"
              data-testid="asymptote-export-svg-btn"
              disabled={!exportCheck.allowed || runtimeInfo?.pdftocairoPresent === false}
              onClick={() => void handleExportSvg()}
              title={
                runtimeInfo?.pdftocairoPresent === false
                  ? 'Poppler pdftocairo не найден в системе.'
                  : exportCheck.allowed
                    ? 'Экспортировать эталонный векторный SVG (pdftocairo).'
                    : exportCheck.reasonRu
              }
              className="h-7 inline-flex items-center px-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-45 border border-[var(--tz-outline)] font-mono text-[11px]"
            >
              SVG
            </button>
            <button
              type="button"
              data-testid="asymptote-export-png-btn"
              disabled={!exportCheck.allowed}
              onClick={() => void handleExportPng()}
              title={
                exportCheck.allowed
                  ? 'Экспортировать эталонный PNG 300 DPI (pdftoppm).'
                  : exportCheck.reasonRu
              }
              className="h-7 inline-flex items-center px-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-45 border border-[var(--tz-outline)] font-mono text-[11px]"
            >
              PNG
            </button>

            <button
              type="button"
              onClick={() => setSoftWrap((v) => !v)}
              title="Перенос длинных строк (Alt+Z)"
              aria-label="Перенос длинных строк Asymptote"
              className={`h-7 w-7 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] ${
                softWrap
                  ? 'bg-[var(--tz-accent)]/20 text-[var(--tz-link)]'
                  : 'bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'
              }`}
            >
              <WrapText className="w-3.5 h-3.5" />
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

        {/* External disk conflict banner */}
        {externalConflict && (
          <div
            data-testid="asymptote-external-conflict-banner"
            className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-amber-500/50 bg-amber-500/20 text-xs text-amber-100"
          >
            <span className="truncate">
              Файл <code className="font-mono">{externalConflict.filename}</code> изменён на диске (
              {externalConflict.externalEditor}).
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleAcceptExternalConflict}
                className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold"
              >
                Принять с диска
              </button>
              <button
                type="button"
                onClick={() => setExternalConflict(null)}
                className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)]"
              >
                Оставить буфер
              </button>
            </div>
          </div>
        )}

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

        {/* Main Workspace Split + Optional ME-L3 / F1 Drawer */}
        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--tz-outline)]">
            {/* Left: Source editor + Find/Goto + Diagnostics */}
            <div className="flex flex-col min-h-0 bg-[var(--tz-bg)]">
              {searchMode === 'find' && (
                <div className="flex items-center gap-1.5 px-2 py-1 border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] text-xs">
                  <Search className="w-3.5 h-3.5 text-[var(--tz-muted)] shrink-0" />
                  <input
                    ref={findInputRef}
                    type="text"
                    value={findQuery}
                    placeholder="Найти в .asy…"
                    onChange={(ev) => {
                      findConfirmedRef.current = false;
                      setFindQuery(ev.target.value);
                      setFindIndex(0);
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') {
                        ev.preventDefault();
                        jumpToFindMatch(ev.shiftKey ? -1 : 1);
                      }
                    }}
                    className="flex-1 min-w-0 h-6 px-1.5 rounded bg-[var(--tz-bg)] border border-[var(--tz-outline)] text-[var(--tz-text)] font-mono"
                  />
                  <span className="font-mono text-[10px] text-[var(--tz-muted)] shrink-0">
                    {matchOffsets.length > 0 ? `${effectiveFindIndex + 1} / ${matchOffsets.length}` : '0'}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToFindMatch(-1)}
                    aria-label="Предыдущее совпадение"
                    className="h-6 w-6 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)]"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToFindMatch(1)}
                    aria-label="Следующее совпадение"
                    className="h-6 w-6 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)]"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode(null)}
                    aria-label="Закрыть поиск"
                    className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-[var(--tz-hover)]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {searchMode === 'goto' && (
                <div className="flex items-center gap-1.5 px-2 py-1 border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] text-xs">
                  <span className="text-[var(--tz-muted)] shrink-0">Перейти к:</span>
                  <input
                    ref={gotoInputRef}
                    type="text"
                    value={gotoQuery}
                    placeholder="строка[:колонка]"
                    onChange={(ev) => setGotoQuery(ev.target.value)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') {
                        ev.preventDefault();
                        runGotoLine();
                      }
                    }}
                    className="w-40 h-6 px-1.5 rounded bg-[var(--tz-bg)] border border-[var(--tz-outline)] text-[var(--tz-text)] font-mono"
                  />
                  <button
                    type="button"
                    onClick={runGotoLine}
                    className="h-6 px-2 rounded bg-[var(--tz-accent)] text-white font-semibold"
                  >
                    Перейти
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode(null)}
                    aria-label="Закрыть переход к строке"
                    className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-[var(--tz-hover)] ml-auto"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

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
                    const nextLf = ev.target.value;
                    const pos = ev.target.selectionStart ?? 0;
                    setHistory((prev) =>
                      pushAsymptoteHistory(prev, nextLf, pos, 'Правка кода .asy', {
                        coalesceKey: 'typing',
                      })
                    );
                    updateCaretFromEl(ev.target);
                  }}
                  onKeyDown={handleEditorKeyDown}
                  onClick={(ev) => updateCaretFromEl(ev.currentTarget)}
                  onKeyUp={(ev) => updateCaretFromEl(ev.currentTarget)}
                  onScroll={handleEditorScroll}
                  className={`flex-1 min-w-0 h-full p-2 font-mono bg-transparent text-[var(--tz-text)] outline-none resize-none ${
                    softWrap
                      ? 'whitespace-pre-wrap break-words'
                      : 'whitespace-pre overflow-x-auto'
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
              <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 border-b border-[var(--tz-outline)] text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold">Предпросмотр PDF</span>
                  {lastRenderMs !== null && (
                    <span className="text-[var(--tz-muted)] font-mono">
                      {lastRenderMs} мс
                    </span>
                  )}
                  {physicalDimsLabel && (
                    <span
                      data-testid="asymptote-pdf-dims"
                      className="px-1.5 py-0.5 rounded bg-[var(--tz-bg)] border border-[var(--tz-outline)] font-mono text-[10px] text-[var(--tz-text)]"
                    >
                      {physicalDimsLabel}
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
                      Нажмите <strong>Собрать PDF</strong> (
                      <code className="font-mono">Ctrl+Enter</code>), чтобы скомпилировать исходник через внешний{' '}
                      <code className="font-mono">asy</code>.
                    </p>
                    <p className="text-[11px]">
                      Векторный 3D (<code className="font-mono">settings.render=0</code>) и OpenGL 3D (
                      <code className="font-mono">settings.render=4</code>) доступны в меню{' '}
                      <strong>Шаблоны</strong>.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Collapsible ME-L3 Inspector / Russian F1 Drawer */}
          {drawerOpen && (
            <aside
              data-testid="asymptote-inspector-drawer"
              className="w-80 shrink-0 border-l border-[var(--tz-outline)] bg-[var(--tz-bg)] flex flex-col min-h-0 text-xs"
            >
              <div className="flex items-center border-b border-[var(--tz-outline)] bg-[var(--tz-panel)]">
                <button
                  type="button"
                  onClick={() => setDrawerTab('l3')}
                  className={`flex-1 py-1.5 px-1 inline-flex items-center justify-center gap-1 border-b-2 font-semibold text-[11px] ${
                    drawerTab === 'l3'
                      ? 'border-[var(--tz-accent)] text-[var(--tz-link)]'
                      : 'border-transparent text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>L3 ({l3Scan.literals.length})</span>
                </button>
                <button
                  type="button"
                  data-testid="asymptote-drawer-deps-tab"
                  onClick={() => setDrawerTab('deps')}
                  className={`flex-1 py-1.5 px-1 inline-flex items-center justify-center gap-1 border-b-2 font-semibold text-[11px] ${
                    drawerTab === 'deps'
                      ? 'border-[var(--tz-accent)] text-[var(--tz-link)]'
                      : depHasWarning
                        ? 'border-transparent text-amber-300 hover:text-amber-200'
                        : 'border-transparent text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  <FileCode2 className="w-3 h-3" />
                  <span>Файлы ({localAsyDeps.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('f1')}
                  className={`flex-1 py-1.5 px-1 inline-flex items-center justify-center gap-1 border-b-2 font-semibold text-[11px] ${
                    drawerTab === 'f1'
                      ? 'border-[var(--tz-accent)] text-[var(--tz-link)]'
                      : 'border-transparent text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  <BookOpen className="w-3 h-3" />
                  <span>F1</span>
                </button>
                <button
                  type="button"
                  data-testid="asymptote-drawer-diff-tab"
                  onClick={() => setDrawerTab('diff')}
                  className={`flex-1 py-1.5 px-1 inline-flex items-center justify-center gap-1 border-b-2 font-semibold text-[11px] ${
                    drawerTab === 'diff'
                      ? 'border-[var(--tz-accent)] text-[var(--tz-link)]'
                      : 'border-transparent text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  <GitCompareArrows className="w-3 h-3" />
                  <span>Diff</span>
                </button>
              </div>

              {drawerTab === 'deps' ? (
                <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[var(--tz-muted)]">
                      Локальные: {localAsyDeps.length} · Stdlib: {stdlibAsyDeps.length}
                    </span>
                    <button
                      type="button"
                      data-testid="asymptote-deps-refresh-btn"
                      disabled={depChecking || localAsyDeps.length === 0 || !inTauri}
                      onClick={() => void refreshDependencies()}
                      className="h-6 px-2 inline-flex items-center gap-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] hover:bg-[var(--tz-hover)] disabled:opacity-40 text-[10px]"
                    >
                      <RefreshCw className={`w-3 h-3 ${depChecking ? 'animate-spin' : ''}`} />
                      <span>Обновить SHA-256</span>
                    </button>
                  </div>

                  {depErrorRu && (
                    <div className="p-2 rounded border border-rose-500/40 bg-rose-500/10 text-rose-200 text-[10px]">
                      {depErrorRu}
                    </div>
                  )}

                  {localAsyDeps.length > 0 && !nativePath && (
                    <div className="p-2 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200 text-[10px]">
                      Сохраните <code>.asy</code> на диск, чтобы проверять SHA-256 и подключать локальные{' '}
                      <code>import</code>/<code>include</code>.
                    </div>
                  )}

                  {localDepPaths.length > MAX_ASY_DEP_PATHS && (
                    <div className="p-2 rounded border border-rose-500/40 bg-rose-500/10 text-rose-200 text-[10px]">
                      Найдено {localDepPaths.length} локальных зависимостей (лимит проверки SHA-256:{' '}
                      {MAX_ASY_DEP_PATHS}). Экспорт заблокирован.
                    </div>
                  )}

                  {localAsyDeps.length === 0 ? (
                    <div className="text-[11px] text-[var(--tz-muted)] py-1">
                      Локальных зависимостей (<code>import</code>/<code>include</code>) не найдено.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {localAsyDeps.map((dep) => {
                        const statusRow = depStatusByPath.get(dep.resolvedPath);
                        const uniqueIdx = localDepPaths.indexOf(dep.resolvedPath);
                        const statusLabel = !dep.isRelativeSafe
                          ? 'UNSAFE_PATH'
                          : statusRow?.status ??
                            (uniqueIdx >= MAX_ASY_DEP_PATHS
                              ? 'OVER_LIMIT'
                              : !nativePath
                                ? 'NO_BASE_DIR'
                                : inTauri
                                  ? '—'
                                  : 'WEB');
                        const badgeClass =
                          statusLabel === 'FRESH'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            : statusLabel === 'STALE' ||
                                statusLabel === 'MISSING' ||
                                statusLabel === 'UNSAFE_PATH' ||
                                statusLabel === 'TOO_LARGE' ||
                                statusLabel === 'OVER_LIMIT'
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                              : statusLabel === 'UNBUILT' || statusLabel === 'NO_BASE_DIR'
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                : 'bg-[var(--tz-panel)] text-[var(--tz-muted)] border-[var(--tz-outline)]';
                        return (
                          <div
                            key={`${dep.kind}-${dep.resolvedPath}-${dep.line}`}
                            className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] truncate" title={dep.resolvedPath}>
                                {dep.resolvedPath}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  jumpToDiagnostic({
                                    line: dep.line,
                                    severity: 'warning',
                                    message: dep.rawTarget,
                                  })
                                }
                                className="shrink-0 font-mono text-[10px] text-[var(--tz-link)] hover:underline"
                              >
                                L{dep.line}
                              </button>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="text-[var(--tz-muted)] font-mono">{dep.kind}</span>
                              <span className={`px-1.5 py-0.5 rounded border font-mono text-[9px] ${badgeClass}`}>
                                {statusLabel}
                              </span>
                            </div>
                            {statusRow?.sha256 && (
                              <div className="text-[9px] font-mono text-[var(--tz-muted)] truncate">
                                sha256:{statusRow.sha256.slice(0, 12)}
                                {typeof statusRow.bytes === 'number'
                                  ? ` · ${statusRow.bytes} Б`
                                  : ''}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {stdlibAsyDeps.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-[var(--tz-outline)]">
                      <div className="text-[10px] text-[var(--tz-muted)]">
                        Стандартные модули Asymptote (stdlib):
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {stdlibAsyDeps.map((dep) => (
                          <span
                            key={`std-${dep.kind}-${dep.resolvedPath}`}
                            className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] font-mono text-[10px] text-[var(--tz-text)]"
                          >
                            {dep.resolvedPath}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : drawerTab === 'l3' ? (
                <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
                  <div className="text-[10px] text-[var(--tz-muted)]">
                    Безопасные литеральные параметры (ревизионно-проверенный SourcePatch + 1 шаг Undo).
                  </div>
                  {l3Scan.literals.length === 0 && (
                    <div className="text-[11px] text-[var(--tz-muted)] py-2">
                      Литеральные параметры не найдены — редактируйте код напрямую.
                    </div>
                  )}
                  {l3Scan.literals.map((lit) => {
                    const draft = literalDrafts[lit.id] ?? lit.currentValue;
                    return (
                      <div
                        key={lit.id}
                        className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[11px] truncate">
                            {lit.labelRu}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--tz-muted)]">
                            L{lit.line}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {lit.kind === 'settings-prc' ? (
                            <select
                              value={draft}
                              onChange={(ev) =>
                                setLiteralDrafts((prev) => ({
                                  ...prev,
                                  [lit.id]: ev.target.value,
                                }))
                              }
                              className="flex-1 h-7 px-1.5 rounded bg-[var(--tz-bg)] border border-[var(--tz-outline)] font-mono text-xs"
                            >
                              <option value="false">false</option>
                              <option value="true">true</option>
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={draft}
                              onChange={(ev) =>
                                setLiteralDrafts((prev) => ({
                                  ...prev,
                                  [lit.id]: ev.target.value,
                                }))
                              }
                              onKeyDown={(ev) => {
                                if (ev.key === 'Enter') {
                                  ev.preventDefault();
                                  handleApplyLiteralPatch(lit);
                                }
                              }}
                              className="flex-1 min-w-0 h-7 px-1.5 rounded bg-[var(--tz-bg)] border border-[var(--tz-outline)] font-mono text-xs"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => handleApplyLiteralPatch(lit)}
                            className="h-7 px-2 rounded bg-[var(--tz-accent)] text-white font-semibold shrink-0"
                          >
                            Применить
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {l3Scan.opaqueNotices.length > 0 && (
                    <div className="pt-2 border-t border-[var(--tz-outline)] space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                        OPAQUE (ручная правка)
                      </div>
                      {l3Scan.opaqueNotices.map((notice, idx) => (
                        <div
                          key={`${notice.line}-${idx}`}
                          className="p-2 rounded border border-amber-500/35 bg-amber-500/10 text-[11px] space-y-0.5"
                        >
                          <div className="font-mono text-amber-200">
                            L{notice.line}: {notice.construct}
                          </div>
                          <div className="text-[10px] text-amber-100/80">
                            {notice.reasonRu}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : drawerTab === 'diff' ? (
                <div className="flex-1 min-h-0 flex flex-col p-2.5 gap-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px]">
                      <span className="text-emerald-400">+{lineDiff.addedCount}</span>{' '}
                      <span className="text-rose-400">−{lineDiff.removedCount}</span>
                      {lineDiff.truncated ? ' (prefix/suffix)' : ''}
                    </span>
                    {externalConflict && (
                      <div className="inline-flex rounded border border-[var(--tz-outline)] overflow-hidden text-[10px]">
                        <button
                          type="button"
                          onClick={() => setDiffMode('saved')}
                          className={`px-1.5 py-0.5 ${
                            diffMode === 'saved'
                              ? 'bg-[var(--tz-accent)]/25 text-[var(--tz-link)]'
                              : 'bg-[var(--tz-panel)] text-[var(--tz-muted)]'
                          }`}
                        >
                          Сохр.
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiffMode('disk')}
                          className={`px-1.5 py-0.5 ${
                            diffMode === 'disk'
                              ? 'bg-amber-500/25 text-amber-200'
                              : 'bg-[var(--tz-panel)] text-[var(--tz-muted)]'
                          }`}
                        >
                          Диск
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="text-[10px] text-[var(--tz-muted)]">
                    {diffMode === 'disk' && externalConflict
                      ? 'Сравнение: Буфер ↔ Внешний диск'
                      : 'Сравнение: Сохранено ↔ Буфер'}
                  </div>
                  <div className="flex-1 min-h-0 overflow-auto rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] font-mono text-[10px]">
                    {lineDiff.addedCount === 0 && lineDiff.removedCount === 0 ? (
                      <div className="p-3 text-center text-[var(--tz-muted)] font-sans">
                        Отличий нет (построчное совпадение).
                      </div>
                    ) : (
                      lineDiff.rows.map((row, idx) => (
                        <div
                          key={`${row.kind}-${row.oldLine ?? 'n'}-${row.newLine ?? 'n'}-${idx}`}
                          className={`px-2 py-0.5 whitespace-pre ${
                            row.kind === 'added'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : row.kind === 'removed'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'text-[var(--tz-muted)]'
                          }`}
                        >
                          <span className="inline-block w-6 text-right opacity-60 mr-1.5">
                            {row.kind === 'added' ? row.newLine : row.oldLine}
                          </span>
                          <span className="inline-block w-3 font-bold">
                            {row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}
                          </span>
                          {row.text}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
                  <div className="flex flex-wrap gap-1">
                    {ASYMPTOTE_F1_CATALOG.map((entry) => {
                      const isActive = activeF1Entry?.id === entry.id;
                      const isCursor = cursorF1Entry?.id === entry.id;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => setSelectedF1Id(entry.id)}
                          className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                            isActive
                              ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/20 text-[var(--tz-link)] font-semibold'
                              : isCursor
                                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                                : 'border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                          }`}
                        >
                          {entry.token}
                        </button>
                      );
                    })}
                  </div>

                  {activeF1Entry && (
                    <div className="p-2.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] space-y-2 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-xs text-[var(--tz-link)]">
                          {activeF1Entry.token}
                        </span>
                        <span className="text-[10px] text-[var(--tz-muted)]">
                          {activeF1Entry.categoryRu}
                        </span>
                      </div>
                      <pre className="p-1.5 rounded bg-[var(--tz-bg)] font-mono text-[10px] whitespace-pre-wrap break-words border border-[var(--tz-outline)]">
                        {activeF1Entry.syntax}
                      </pre>
                      <div>
                        <span className="text-[var(--tz-muted)]">Эффект: </span>
                        {activeF1Entry.effectRu}
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">Параметры: </span>
                        {activeF1Entry.paramsAndUnitsRu}
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">Допустимые значения: </span>
                        {activeF1Entry.allowedValuesRu}
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">
                          Дефолт ({activeF1Entry.engineVersion}):{' '}
                        </span>
                        <code className="font-mono">{activeF1Entry.verifiedDefault}</code>
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">Ограничения: </span>
                        {activeF1Entry.limitationsRu}
                      </div>
                      <div>
                        <span className="text-[var(--tz-muted)]">Зависимости: </span>
                        {activeF1Entry.dependenciesRu}
                      </div>
                      <div className="text-[10px] text-[var(--tz-muted)]">
                        Секция мануала: {activeF1Entry.manualSectionRu}
                      </div>
                      <pre className="p-1.5 rounded bg-[var(--tz-bg)] font-mono text-[10px] whitespace-pre-wrap break-words border border-[var(--tz-outline)]">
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

        {/* Footer status line */}
        <div className="flex items-center justify-between gap-2 px-3 py-1 border-t border-[var(--tz-outline)] bg-[var(--tz-bg)] text-[11px] text-[var(--tz-muted)]">
          <span className="truncate">{statusMessage ?? 'Готово.'}</span>
          <span className="font-mono shrink-0">
            Ctrl+Enter сборка · Ctrl+S сохр. · Ctrl+/ комм. · Ctrl+Z/Y отмена · Ctrl+F/G поиск · F1 · Esc
          </span>
        </div>
      </div>
    </div>
  );
};
