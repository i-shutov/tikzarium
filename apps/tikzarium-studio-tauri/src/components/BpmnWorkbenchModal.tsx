import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Diamond,
  Download,
  FileCode2,
  GitBranch,
  Link2,
  Play,
  Plus,
  Redo2,
  ShieldCheck,
  Square,
  Stethoscope,
  Trash2,
  Undo2,
  WrapText,
} from 'lucide-react';
import {
  BPMN_F1_CATALOG,
  BPMN_PRESETS,
  buildBpmnPreviewSvg,
  canRedoBpmnHistory,
  canUndoBpmnHistory,
  clipBpmnEdgeEndpoints,
  createBpmnHistory,
  deleteBpmnElementFromXml,
  insertBpmnFlowInXml,
  insertBpmnNodeInXml,
  moveBpmnShapeBoundsInXml,
  parseBpmnDocument,
  pushBpmnHistory,
  redoBpmnHistory,
  renameBpmnElementInXml,
  undoBpmnHistory,
  updateBpmnSequenceFlowConditionInXml,
} from '../domain/bpmnStudio';
import type {
  BpmnBounds,
  BpmnDiagnostic,
  BpmnHistoryStack,
  BpmnNode,
  BpmnNodeTag,
  BpmnPresetSpec,
  BpmnShapeKind,
} from '../domain/bpmnStudio';
import { computeSourceDigest } from '../domain/sourceDigest';
import {
  isTauriRuntime,
  tauriCancelActiveBuild,
  tauriExportAuthoritativePdf,
  tauriValidateAndExportBpmn,
} from '../domain/tauriNativeBridge';
import type { TauriBpmnValidateExportResponse, TauriRuntimeInfo } from '../domain/tauriNativeBridge';
import { isImeComposingEvent, useModalFocusAndEscape } from './StudioModalShell';
import { WorkbenchCodeEditor } from './workbench/WorkbenchCodeEditor';
import { WorkbenchInlineShell } from './workbench/WorkbenchInlineShell';
import { useWorkbenchShortcuts } from './workbench/useWorkbenchShortcuts';
import { getLineColAtOffset, toLf } from './workbench/workbenchTypes';

export interface BpmnWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  runtimeInfo: TauriRuntimeInfo | null;
  fontSizePt: number;
  embedMode?: 'modal' | 'inline';
  onOpenDoctor: () => void;
  onNotify?: (msg: string) => void;
}

type DockTab = 'inspector' | 'validation' | 'f1';
type ConnectMode = null | 'sequence' | 'message';
type CanvasZoom = 'fit' | '75' | '100' | '150';

interface DragState {
  elementId: string;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  originW: number;
  originH: number;
  dx: number;
  dy: number;
  moved: boolean;
  scale: number;
}

const DEFAULT_PRESET = BPMN_PRESETS[0];
const BTN_CLS =
  'h-7 px-2 inline-flex items-center gap-1 rounded text-[11px] border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-40';
const ICON_BTN_CLS =
  'h-7 w-7 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-40';

const PALETTE_NODES: readonly { tag: BpmnNodeTag; shortRu: string }[] = [
  { tag: 'userTask', shortRu: 'Задача' },
  { tag: 'serviceTask', shortRu: 'Сервис' },
  { tag: 'exclusiveGateway', shortRu: 'Шлюз ×' },
  { tag: 'parallelGateway', shortRu: 'Шлюз +' },
  { tag: 'endEvent', shortRu: 'Конец' },
];

function downloadBlob(data: BlobPart, filename: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBase64(base64: string, filename: string, mime: string): void {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  downloadBlob(bytes, filename, mime);
}

function fallbackBounds(idx: number, tag: BpmnNodeTag): BpmnBounds {
  const isEv = tag.endsWith('Event');
  const isGw = tag.endsWith('Gateway');
  return {
    x: 60 + (idx % 5) * 160,
    y: 80 + Math.floor(idx / 5) * 120,
    width: isEv ? 36 : isGw ? 50 : tag === 'subProcess' ? 160 : 120,
    height: isEv ? 36 : isGw ? 50 : tag === 'subProcess' ? 96 : 64,
  };
}

function offsetAtLine(source: string, line1: number): number {
  if (line1 <= 1) return 0;
  let line = 1;
  let pos = 0;
  while (pos < source.length) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1) return source.length;
    if (++line === line1) return nl + 1;
    pos = nl + 1;
  }
  return source.length;
}

function nextUniqueId(existing: Set<string>, prefix: string): string {
  let n = 1;
  while (existing.has(`${prefix}_${n}`)) n++;
  return `${prefix}_${n}`;
}

function renderNodeGlyph(n: BpmnNode, b: BpmnBounds, isSel: boolean, isErr: boolean): React.ReactNode {
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const label = n.name || n.id;

  if (n.tag.endsWith('Event')) {
    const r = Math.min(26, Math.max(14, Math.min(b.width, b.height) / 2));
    return (
      <>
        <circle cx={cx} cy={cy} r={r} fill="#fff" stroke={isErr ? '#dc2626' : isSel ? '#2563eb' : '#0f172a'} strokeWidth={n.tag === 'endEvent' ? 3.2 : isSel ? 2.4 : 1.6} />
        {(n.tag.startsWith('intermediate') || n.tag === 'boundaryEvent') && (
          <circle cx={cx} cy={cy} r={Math.max(8, r - 3.5)} fill="none" stroke={isErr ? '#dc2626' : '#0f172a'} strokeWidth="1.2" />
        )}
        {n.hasTimerEventDefinition && (
          <>
            <circle cx={cx} cy={cy} r="6" fill="none" stroke="#0f172a" strokeWidth="1" />
            <path d={`M ${cx} ${cy - 4} L ${cx} ${cy} L ${cx + 3} ${cy + 2}`} fill="none" stroke="#0f172a" strokeWidth="1" />
          </>
        )}
        <text x={cx} y={cy + r + 13} textAnchor="middle" fontSize="10" fill="#0f172a">{label}</text>
      </>
    );
  }
  if (n.tag.endsWith('Gateway')) {
    const hw = b.width / 2;
    const hh = b.height / 2;
    const sym = n.tag === 'parallelGateway' ? '+' : n.tag === 'inclusiveGateway' ? '○' : n.tag === 'exclusiveGateway' ? '×' : '◇';
    return (
      <>
        <polygon points={`${cx},${cy - hh} ${cx + hw},${cy} ${cx},${cy + hh} ${cx - hw},${cy}`} fill="#fef3c7" stroke={isErr ? '#dc2626' : isSel ? '#2563eb' : '#92400e'} strokeWidth={isSel ? 2.6 : 1.8} />
        <text x={cx} y={cy + 5.5} textAnchor="middle" fontSize="16" fontWeight="bold" fill="#78350f">{sym}</text>
        <text x={cx} y={cy + hh + 12} textAnchor="middle" fontSize="10" fill="#0f172a">{label}</text>
      </>
    );
  }
  if (n.tag === 'textAnnotation') {
    return (
      <>
        <path d={`M ${b.x + 12} ${b.y} L ${b.x} ${b.y} L ${b.x} ${b.y + b.height} L ${b.x + 12} ${b.y + b.height}`} fill="none" stroke={isSel ? '#2563eb' : '#475569'} strokeWidth="1.4" />
        <text x={b.x + 10} y={cy + 4} fontSize="10" fill="#334155">{label}</text>
      </>
    );
  }
  const stroke = isErr ? '#dc2626' : isSel ? '#2563eb' : n.tag === 'subProcess' ? '#15803d' : '#1d4ed8';
  return (
    <>
      <rect x={b.x} y={b.y} width={b.width} height={b.height} rx="8" ry="8" fill={n.tag === 'subProcess' ? '#f0fdf4' : '#eff6ff'} stroke={stroke} strokeWidth={isSel ? 2.4 : 1.6} />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize="11" fill="#0f172a">{label}</text>
      {n.tag === 'subProcess' && (
        <>
          <rect x={cx - 6} y={b.y + b.height - 15} width="12" height="12" fill="#fff" stroke="#15803d" strokeWidth="1" />
          <text x={cx} y={b.y + b.height - 5.5} textAnchor="middle" fontSize="10" fill="#15803d">+</text>
        </>
      )}
      {n.hasExtensionElements && <circle cx={b.x + b.width - 9} cy={b.y + 9} r="4" fill="#0d9488" aria-label="extensionElements" />}
    </>
  );
}

export const BpmnWorkbenchModal: React.FC<BpmnWorkbenchModalProps> = ({
  open,
  onClose,
  runtimeInfo,
  fontSizePt,
  embedMode = 'modal',
  onOpenDoctor,
  onNotify,
}) => {
  const isInline = embedMode === 'inline';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const revisionRef = useRef<number>(1);
  const dragRef = useRef<DragState | null>(null);
  const nativeReqSeqRef = useRef<number>(0);

  useModalFocusAndEscape({ open: open && !isInline, onClose, containerRef });

  const [presetId, setPresetId] = useState<string>(DEFAULT_PRESET.id);
  const [filename, setFilename] = useState<string>(DEFAULT_PRESET.suggestedFilename);
  const [history, setHistory] = useState<BpmnHistoryStack>(() =>
    createBpmnHistory(DEFAULT_PRESET.xml, `Шаблон «${DEFAULT_PRESET.labelRu}»`)
  );
  const [selectedId, setSelectedId] = useState<string | null>('Task_Review');
  const [dockTab, setDockTab] = useState<DockTab>('inspector');
  const [connectMode, setConnectMode] = useState<ConnectMode>(null);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<CanvasZoom>('fit');
  const [softWrap, setSoftWrap] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [selectedF1Id, setSelectedF1Id] = useState<string>(BPMN_F1_CATALOG[0].id);
  const [caretPos, setCaretPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [exportingNative, setExportingNative] = useState<boolean>(false);
  const [nativeResult, setNativeResult] = useState<TauriBpmnValidateExportResponse | null>(null);
  const [nativeResultXml, setNativeResultXml] = useState<string | null>(null);
  const [draftName, setDraftName] = useState<string>('');
  const [draftCondition, setDraftCondition] = useState<string>('');
  const [draftBounds, setDraftBounds] = useState({ x: '', y: '', w: '', h: '' });

  const xml = history.entries[history.index]?.xml ?? '';
  const model = useMemo(() => parseBpmnDocument(xml), [xml]);
  const errorCount = useMemo(() => model.diagnostics.filter((d) => d.severity === 'error').length, [model.diagnostics]);
  const warningCount = useMemo(() => model.diagnostics.filter((d) => d.severity === 'warning').length, [model.diagnostics]);
  const lineNumbers = useMemo(() => Array.from({ length: toLf(xml).split('\n').length }, (_, i) => i + 1), [xml]);

  const allExistingIds = useMemo(() => {
    const s = new Set<string>();
    for (const arr of [model.processes, model.participants, model.lanes, model.nodes, model.flows]) {
      for (const item of arr) s.add(item.id);
    }
    return s;
  }, [model]);

  const selectedNode = useMemo(() => model.nodes.find((n) => n.id === selectedId) ?? null, [model.nodes, selectedId]);
  const selectedFlow = useMemo(() => model.flows.find((f) => f.id === selectedId) ?? null, [model.flows, selectedId]);
  const selectedParticipant = useMemo(() => model.participants.find((p) => p.id === selectedId) ?? null, [model.participants, selectedId]);
  const selectedLane = useMemo(() => model.lanes.find((l) => l.id === selectedId) ?? null, [model.lanes, selectedId]);
  const selectedShape = selectedId ? model.shapeByElement[selectedId] ?? null : null;

  useEffect(() => {
    setDraftName(selectedNode?.name ?? selectedFlow?.name ?? selectedParticipant?.name ?? selectedLane?.name ?? '');
    setDraftCondition(selectedFlow?.condition ?? '');
    setDraftBounds(
      selectedShape
        ? { x: String(selectedShape.bounds.x), y: String(selectedShape.bounds.y), w: String(selectedShape.bounds.width), h: String(selectedShape.bounds.height) }
        : { x: '', y: '', w: '', h: '' }
    );
  }, [selectedId, selectedNode, selectedFlow, selectedParticipant, selectedLane, selectedShape]);

  const pushXml = useCallback((nextXml: string, labelRu: string) => {
    revisionRef.current += 1;
    setHistory((prev) => pushBpmnHistory(prev, nextXml, labelRu));
    setStatusMessage(labelRu);
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      const res = undoBpmnHistory(prev);
      if (!res) return prev;
      revisionRef.current += 1;
      setStatusMessage(`Отмена: ${res.entry.labelRu}`);
      return res.stack;
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      const res = redoBpmnHistory(prev);
      if (!res) return prev;
      revisionRef.current += 1;
      setStatusMessage(`Повтор: ${res.entry.labelRu}`);
      return res.stack;
    });
  }, []);

  const [savedXml, setSavedXml] = useState<string>(() => xml);
  const [pendingPreset, setPendingPreset] = useState<BpmnPresetSpec | null>(null);
  const isDirty = xml !== savedXml;

  const handleExportXml = useCallback(() => {
    downloadBlob(xml, filename, 'application/xml;charset=utf-8');
    setSavedXml(xml);
    setPendingPreset(null);
    const msg = `Экспортирован ${filename} (${xml.length} симв.).`;
    setStatusMessage(msg);
    onNotify?.(msg);
  }, [filename, onNotify, xml]);

  const nativeExportPdfRef = useRef<() => Promise<void>>(async () => {});
  const exportingNativeRef = useRef(false);

  useEffect(() => {
    exportingNativeRef.current = exportingNative;
  }, [exportingNative]);

  useWorkbenchShortcuts({
    enabled: open,
    embedMode,
    capture: false,
    modalGuardOpen: Boolean(pendingPreset),
    onHelp: () => setDockTab('f1'),
    onBuild: () => {
      if (!exportingNativeRef.current) void nativeExportPdfRef.current();
    },
    onSave: handleExportXml,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onEscapeOverlay: () => {
      if (pendingPreset) {
        setPendingPreset(null);
        return true;
      }
      return false;
    },
  });

  const applyPresetNow = useCallback((preset: BpmnPresetSpec) => {
    revisionRef.current += 1;
    setPresetId(preset.id);
    setFilename(preset.suggestedFilename);
    setHistory(createBpmnHistory(preset.xml, `Шаблон «${preset.labelRu}»`));
    setSavedXml(preset.xml);
    setPendingPreset(null);
    const parsed = parseBpmnDocument(preset.xml);
    setSelectedId(parsed.nodes[0]?.id ?? parsed.participants[0]?.id ?? null);
    setConnectMode(null);
    setConnectSourceId(null);
    setNativeResult(null);
    setNativeResultXml(null);
    setDockTab(preset.expectedInvalid ? 'validation' : 'inspector');
    setStatusMessage(`Загружен шаблон «${preset.labelRu}».`);
  }, []);

  const handleLoadPreset = useCallback(
    (preset: BpmnPresetSpec) => {
      if (xml !== savedXml) {
        setPendingPreset(preset);
        return;
      }
      applyPresetNow(preset);
    },
    [applyPresetNow, savedXml, xml]
  );

  const handleEditorChange = useCallback((nextLf: string, caretOffset: number) => {
    const nextXml = xml.includes('\r\n') ? nextLf.replace(/\r?\n/g, '\r\n') : nextLf;
    if (nextXml !== xml) pushXml(nextXml, 'Правка XML');
    setCaretPos(getLineColAtOffset(nextLf, caretOffset));
  }, [pushXml, xml]);

  const jumpToLine = useCallback((line1: number) => {
    const el = textareaRef.current;
    if (!el || line1 < 1) return;
    const offset = offsetAtLine(el.value, line1);
    el.focus();
    el.setSelectionRange(offset, offset);
    setCaretPos(getLineColAtOffset(el.value, offset));
    el.scrollTop = Math.max(0, (line1 - 3) * Math.round(fontSizePt * 1.45));
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
  }, [fontSizePt]);

  const handleInsertNode = useCallback((tag: BpmnNodeTag, shortRu: string) => {
    const targetProc = selectedNode?.processId ?? model.processes[0]?.id;
    if (!targetProc) return setStatusMessage('В документе отсутствует <bpmn:process>.');
    const id = nextUniqueId(allExistingIds, tag.replace(/^[a-z]/, (c) => c.toUpperCase()));
    const idx = model.nodes.length;
    const res = insertBpmnNodeInXml(xml, {
      processId: targetProc,
      tag,
      id,
      name: shortRu,
      x: 80 + (idx % 5) * 140,
      y: 120 + Math.floor(idx / 5) * 100,
    });
    if (!res.ok) return setStatusMessage(res.errorRu ?? 'Ошибка вставки узла.');
    pushXml(res.nextXml, res.summaryRu);
    setSelectedId(id);
    setDockTab('inspector');
  }, [allExistingIds, model.nodes.length, model.processes, pushXml, selectedNode?.processId, xml]);

  const handleConnectClick = useCallback((elementId: string) => {
    if (!connectMode) return false;
    if (!connectSourceId) {
      setConnectSourceId(elementId);
      setStatusMessage(`Источник «${elementId}». Выберите целевой элемент для ${connectMode === 'message' ? 'messageFlow' : 'sequenceFlow'}.`);
      return true;
    }
    if (connectSourceId === elementId) {
      setConnectSourceId(null);
      setConnectMode(null);
      setStatusMessage('Режим соединения отменён.');
      return true;
    }
    const isMessage = connectMode === 'message';
    const id = nextUniqueId(allExistingIds, isMessage ? 'Msg' : 'Flow');
    const res = insertBpmnFlowInXml(xml, { isMessage, id, sourceRef: connectSourceId, targetRef: elementId });
    setConnectSourceId(null);
    setConnectMode(null);
    if (!res.ok) {
      setStatusMessage(res.errorRu ?? 'Не удалось создать поток.');
      return true;
    }
    pushXml(res.nextXml, res.summaryRu);
    setSelectedId(id);
    return true;
  }, [allExistingIds, connectMode, connectSourceId, pushXml, xml]);

  const handleApplyName = useCallback(() => {
    if (!selectedId) return;
    const res = renameBpmnElementInXml(xml, selectedId, draftName);
    if (!res.ok) return setStatusMessage(res.errorRu ?? 'Ошибка переименования.');
    if (res.nextXml !== xml) pushXml(res.nextXml, res.summaryRu);
    else setStatusMessage('Имя не изменилось (байт-в-байт).');
  }, [draftName, pushXml, selectedId, xml]);

  const handleApplyBounds = useCallback(() => {
    if (!selectedId) return;
    const nx = Number(draftBounds.x);
    const ny = Number(draftBounds.y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return setStatusMessage('Координаты x/y должны быть числами.');
    const res = moveBpmnShapeBoundsInXml(
      xml,
      selectedId,
      nx,
      ny,
      draftBounds.w.trim() ? Number(draftBounds.w) : undefined,
      draftBounds.h.trim() ? Number(draftBounds.h) : undefined
    );
    if (!res.ok) return setStatusMessage(res.errorRu ?? 'Ошибка обновления dc:Bounds.');
    if (res.nextXml !== xml) pushXml(res.nextXml, res.summaryRu);
    else setStatusMessage('Координаты без изменений (байт-в-байт).');
  }, [draftBounds, pushXml, selectedId, xml]);

  const handleApplyCondition = useCallback(() => {
    if (!selectedFlow || selectedFlow.isMessage) return;
    const res = updateBpmnSequenceFlowConditionInXml(xml, selectedFlow.id, draftCondition);
    if (!res.ok) return setStatusMessage(res.errorRu ?? 'Ошибка обновления условия.');
    if (res.nextXml !== xml) pushXml(res.nextXml, res.summaryRu);
    else setStatusMessage('Условие без изменений (байт-в-байт).');
  }, [draftCondition, pushXml, selectedFlow, xml]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;
    const res = deleteBpmnElementFromXml(xml, selectedId);
    if (!res.ok) return setStatusMessage(res.errorRu ?? 'Ошибка удаления элемента.');
    pushXml(res.nextXml, res.summaryRu);
    setSelectedId(null);
  }, [pushXml, selectedId, xml]);

  const nativeValidationFailed = Boolean(
    nativeResult && !nativeResult.ok && nativeResultXml === xml
  );

  const handleExportSvg = useCallback(() => {
    if (errorCount > 0 || nativeValidationFailed) {
      const msg = nativeValidationFailed
        ? 'Экспорт SVG заблокирован: нативная проверка Rust BPMN завершилась с ошибками для текущей ревизии XML. Исправьте ошибки во вкладке «Валидация».'
        : `Экспорт SVG заблокирован: в схеме BPMN есть ошибки валидации (${errorCount}). Исправьте ошибки XML/BPMN перед экспортом.`;
      setStatusMessage(msg);
      setDockTab('validation');
      onNotify?.(msg);
      return;
    }
    const isNativeFresh =
      nativeResult?.ok && nativeResult.svgMarkup && nativeResultXml === xml;
    const svgName = `${filename.replace(/\.bpmn$/i, '')}.svg`;
    const markup = isNativeFresh ? nativeResult.svgMarkup! : buildBpmnPreviewSvg(model);
    downloadBlob(markup, svgName, 'image/svg+xml;charset=utf-8');
    const msg = isNativeFresh
      ? `Экспортирован проверенный SVG (Rust BPMN): ${svgName}.`
      : `Экспортирован предпросмотр SVG: ${svgName}.`;
    setStatusMessage(msg);
    onNotify?.(msg);
  }, [errorCount, filename, model, nativeResult, nativeResultXml, nativeValidationFailed, onNotify, xml]);

  const handleCancelNativeBuild = useCallback(async () => {
    nativeReqSeqRef.current += 1;
    await tauriCancelActiveBuild(undefined, 'bpmn');
    setExportingNative(false);
    setStatusMessage('Сборка BPMN отменена.');
    onNotify?.('Сборка BPMN отменена.');
  }, [onNotify]);

  const handleDownloadNativePdf = useCallback(async () => {
    if (!nativeResult?.pdfBase64 || !nativeResult.ok || nativeResultXml !== xml) {
      setStatusMessage('Экспорт PDF заблокирован: нет актуального PDF для текущей ревизии BPMN.');
      return;
    }
    const targetName = `${filename.replace(/\.bpmn$/i, '')}.pdf`;
    if (isTauriRuntime()) {
      try {
        const digest = computeSourceDigest(xml);
        const exported = await tauriExportAuthoritativePdf(
          nativeResult.pdfBase64,
          targetName,
          digest,
          digest
        );
        if (!exported) return;
        const msg = `Экспортирован PDF BPMN: ${exported.path}`;
        setStatusMessage(msg);
        onNotify?.(msg);
      } catch (err) {
        const msg = `Ошибка экспорта PDF BPMN: ${err instanceof Error ? err.message : String(err)}`;
        setStatusMessage(msg);
        onNotify?.(msg);
      }
      return;
    }
    downloadBase64(nativeResult.pdfBase64, targetName, 'application/pdf');
  }, [filename, nativeResult, nativeResultXml, onNotify, xml]);

  const handleNativeExportPdf = useCallback(async () => {
    if (!isTauriRuntime()) return setStatusMessage('Экспорт PDF через XeLaTeX доступен только в окне Tauri v2.');
    const reqSeq = ++nativeReqSeqRef.current;
    const reqXml = xml;
    setExportingNative(true);
    setStatusMessage('Валидация Rust и сборка XeLaTeX PDF/PNG…');
    try {
      const resp = await tauriValidateAndExportBpmn({ xml: reqXml, revision: revisionRef.current, compilePdf: true });
      if (reqSeq !== nativeReqSeqRef.current) return;
      setNativeResult(resp);
      setNativeResultXml(reqXml);
      if (resp.ok) {
        const msg = `Rust BPMN OK за ${resp.renderMs} мс (${resp.nodeCount} узл., ${resp.flowCount} пот., ext=${resp.extensionElementsCount}).`;
        setStatusMessage(msg);
        onNotify?.(msg);
      } else {
        setStatusMessage(resp.errorRu ?? 'Нативная проверка BPMN вернула ошибки.');
        setDockTab('validation');
      }
    } catch (err) {
      if (reqSeq !== nativeReqSeqRef.current) return;
      setStatusMessage(`Ошибка IPC BPMN: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (reqSeq === nativeReqSeqRef.current) setExportingNative(false);
    }
  }, [onNotify, xml]);

  useEffect(() => {
    nativeExportPdfRef.current = handleNativeExportPdf;
  }, [handleNativeExportPdf]);

  const layout = useMemo(() => {
    const boundsMap = new Map<string, BpmnBounds>();
    let minX = 0, minY = 0, maxX = 760, maxY = 380;
    for (const p of model.participants) {
      const b = model.shapeByElement[p.id]?.bounds;
      if (!b) continue;
      minX = Math.min(minX, b.x - 24); minY = Math.min(minY, b.y - 24);
      maxX = Math.max(maxX, b.x + b.width + 24); maxY = Math.max(maxY, b.y + b.height + 24);
      boundsMap.set(p.id, b);
    }
    for (const l of model.lanes) {
      const b = model.shapeByElement[l.id]?.bounds;
      if (b) boundsMap.set(l.id, b);
    }
    model.nodes.forEach((n, idx) => {
      const b = model.shapeByElement[n.id]?.bounds ?? fallbackBounds(idx, n.tag);
      minX = Math.min(minX, b.x - 32); minY = Math.min(minY, b.y - 32);
      maxX = Math.max(maxX, b.x + b.width + 32); maxY = Math.max(maxY, b.y + b.height + 32);
      boundsMap.set(n.id, b);
    });
    return { boundsMap, minX, minY, w: Math.max(360, maxX - minX), h: Math.max(220, maxY - minY) };
  }, [model]);

  const getDisplayBounds = useCallback((id: string): BpmnBounds | undefined => {
    const base = layout.boundsMap.get(id);
    if (!base) return undefined;
    return drag && drag.elementId === id ? { ...base, x: base.x + drag.dx, y: base.y + drag.dy } : base;
  }, [drag, layout.boundsMap]);

  const startShapeDrag = useCallback((ev: React.PointerEvent<SVGGElement>, elementId: string) => {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    if (handleConnectClick(elementId)) return;
    setSelectedId(elementId);
    const b = layout.boundsMap.get(elementId);
    const svg = svgRef.current;
    if (!b || !svg) return;
    const rect = svg.getBoundingClientRect();
    const scale = Math.max(0.05, Math.min(rect.width / layout.w, rect.height / layout.h));
    (ev.currentTarget as SVGGElement).setPointerCapture?.(ev.pointerId);
    const nextDrag: DragState = { elementId, startClientX: ev.clientX, startClientY: ev.clientY, originX: b.x, originY: b.y, originW: b.width, originH: b.height, dx: 0, dy: 0, moved: false, scale };
    dragRef.current = nextDrag;
    setDrag(nextDrag);
  }, [handleConnectClick, layout.boundsMap, layout.h, layout.w]);

  const moveShapeDrag = useCallback((ev: React.PointerEvent<SVGGElement>) => {
    const prev = dragRef.current;
    if (!prev) return;
    const dx = Math.round((ev.clientX - prev.startClientX) / prev.scale);
    const dy = Math.round((ev.clientY - prev.startClientY) / prev.scale);
    const nextDrag: DragState = { ...prev, dx, dy, moved: prev.moved || Math.abs(dx) >= 2 || Math.abs(dy) >= 2 };
    dragRef.current = nextDrag;
    setDrag(nextDrag);
  }, []);

  const endShapeDrag = useCallback((ev: React.PointerEvent<SVGGElement>) => {
    (ev.currentTarget as SVGGElement).releasePointerCapture?.(ev.pointerId);
    const prev = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (prev && prev.moved) {
      const res = moveBpmnShapeBoundsInXml(xml, prev.elementId, prev.originX + prev.dx, prev.originY + prev.dy, prev.originW, prev.originH);
      if (res.ok && res.nextXml !== xml) pushXml(res.nextXml, res.summaryRu);
      else if (!res.ok) setStatusMessage(res.errorRu ?? 'Не удалось сохранить dc:Bounds.');
    }
  }, [pushXml, xml]);

  const cancelShapeDrag = useCallback((ev: React.PointerEvent<SVGGElement>) => {
    (ev.currentTarget as SVGGElement).releasePointerCapture?.(ev.pointerId);
    dragRef.current = null;
    setDrag(null);
  }, []);

  const shapeKindById = useMemo(() => {
    const map = new Map<string, BpmnShapeKind>();
    for (const n of model.nodes) {
      map.set(
        n.id,
        n.tag.endsWith('Event') ? 'circle' : n.tag.endsWith('Gateway') ? 'diamond' : 'rect'
      );
    }
    return map;
  }, [model.nodes]);

  if (!open) return null;

  const activeF1 = BPMN_F1_CATALOG.find((e) => e.id === selectedF1Id) ?? BPMN_F1_CATALOG[0];
  const svgStyle: React.CSSProperties =
    zoomMode === 'fit'
      ? { width: '100%', height: '100%', maxHeight: '100%' }
      : { width: `${Math.round((layout.w * Number(zoomMode)) / 100)}px`, height: `${Math.round((layout.h * Number(zoomMode)) / 100)}px` };

  const sortedNodes = model.nodes.slice().sort((a, b) => (a.tag === 'subProcess' ? 0 : 1) - (b.tag === 'subProcess' ? 0 : 1));
  const selectedEntity = selectedNode ?? selectedFlow ?? selectedParticipant ?? selectedLane;

  return (
    <WorkbenchInlineShell
      embedMode={embedMode}
      frameRef={containerRef}
      testId="bpmn-workbench"
      modalTestId="bpmn-workbench-modal"
      ariaLabel="BPMN 2.0 Студия"
      icon={<GitBranch className="w-4 h-4" />}
      titleRu="Студия BPMN 2.0"
      filename={filename}
      isDirty={isDirty}
      onClose={onClose}
      statusBadge={
        model.extensionElementsCount > 0 ? (
          <span className="tz-badge border-[var(--tz-syn-opt)] text-[var(--tz-syn-opt)]">
            <ShieldCheck className="w-3 h-3" /> ext: {model.extensionElementsCount}
          </span>
        ) : (
          <span className="tz-badge">XML + диаграмма</span>
        )
      }
      toolbarRight={
        <>
          <select
            aria-label="Выбор шаблона BPMN 2.0"
            value={presetId}
            onChange={(ev) => { const found = BPMN_PRESETS.find((p) => p.id === ev.target.value); if (found) handleLoadPreset(found); }}
            className="h-7 px-2 pr-7 rounded-[5px] text-xs border border-[var(--tz-outline)] bg-[var(--tz-button)] text-[var(--tz-text)]"
          >
            {BPMN_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.labelRu}</option>)}
          </select>
          <button type="button" onClick={handleUndo} disabled={!canUndoBpmnHistory(history)} title={canUndoBpmnHistory(history) ? 'Отменить правку BPMN (Ctrl+Z)' : 'Нет правок для отмены'} className="tz-btn w-7 px-0"><Undo2 className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={handleRedo} disabled={!canRedoBpmnHistory(history)} title={canRedoBpmnHistory(history) ? 'Повторить правку BPMN (Ctrl+Shift+Z)' : 'Нет отменённых правок для повтора'} className="tz-btn w-7 px-0"><Redo2 className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={handleExportXml} title="Сохранить схему BPMN 2.0 XML (.bpmn, Ctrl+S)" className="tz-btn"><Download className="w-3 h-3" />.bpmn</button>
          <button
            type="button"
            onClick={handleExportSvg}
            disabled={errorCount > 0 || nativeValidationFailed}
            title={
              nativeValidationFailed
                ? 'Экспорт SVG заблокирован: ошибки нативной проверки Rust BPMN'
                : errorCount > 0
                  ? `Экспорт SVG заблокирован (${errorCount} ош.)`
                  : 'Экспортировать векторный SVG-снимок схемы'
            }
            className="tz-btn disabled:opacity-40"
          ><Download className="w-3 h-3" />.svg</button>
          {exportingNative ? (
            <button
              type="button"
              data-testid="bpmn-cancel-build-btn"
              onClick={() => void handleCancelNativeBuild()}
              className="tz-btn border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)]"
            >
              <Square className="w-3 h-3" /><span>Отмена</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleNativeExportPdf}
              disabled={!isTauriRuntime()}
              title={
                isTauriRuntime()
                  ? 'Проверить схему и собрать PDF/PNG через XeLaTeX (Ctrl+Enter)'
                  : 'Экспорт PDF доступен только в настольном приложении'
              }
              className="tz-btn-primary"
            >
              <Play className="w-3 h-3" />XeLaTeX PDF
            </button>
          )}
          <button type="button" onClick={onOpenDoctor} title="Проверка TeX и доступных движков" className="tz-btn w-7 px-0"><Stethoscope className="w-3.5 h-3.5" /></button>
        </>
      }
      notice={
        isDirty && pendingPreset ? (
          <div
            role="alert"
            data-testid="bpmn-preset-dirty-guard"
            className="shrink-0 px-3 py-1.5 border-b border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-[11px] flex flex-wrap items-center justify-between gap-2"
          >
            <span>В схеме BPMN есть несохранённые правки. Заменить их шаблоном «{pendingPreset.labelRu}»?</span>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setPendingPreset(null)} className="tz-btn h-6">Отмена</button>
              <button type="button" onClick={() => applyPresetNow(pendingPreset)} className="h-6 px-2 rounded-[5px] border border-[var(--tz-warn-border)] bg-amber-600 text-white font-medium">Заменить</button>
            </div>
          </div>
        ) : undefined
      }
      subToolbar={
        <div className="tz-subbar bg-[var(--tz-inset)] flex-wrap text-[11px]">
          <span className="text-[var(--tz-muted)] mr-1">Вставить:</span>
          {PALETTE_NODES.map((item) => (
            <button key={item.tag} type="button" onClick={() => handleInsertNode(item.tag, item.shortRu)} title={`Добавить <bpmn:${item.tag}>`} className="h-6 px-2 inline-flex items-center gap-1 rounded-[5px] border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]">
              <Plus className="w-3 h-3 text-[var(--tz-link)]" />{item.shortRu}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-[var(--tz-outline)]" />
          {(['sequence', 'message'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => { setConnectSourceId(null); setConnectMode((m) => (m === mode ? null : mode)); }}
              className={`h-6 px-2 inline-flex items-center gap-1 rounded-[5px] border ${connectMode === mode ? 'border-[var(--tz-accent)] bg-[var(--tz-active)] font-medium' : 'border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'}`}
            >
              {mode === 'sequence' ? <ArrowRight className="w-3 h-3" /> : <Link2 className="w-3 h-3" />}
              {mode === 'sequence' ? 'Поток управления' : 'Поток сообщений'}
            </button>
          ))}
          {connectMode && (
            <span className="text-[var(--tz-link)] font-medium ml-1">
              {connectSourceId ? `Источник: ${connectSourceId} → выберите цель` : 'Выберите источник…'}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1">
            {(['fit', '75', '100', '150'] as const).map((z) => (
              <button key={z} type="button" onClick={() => setZoomMode(z)} className={`h-6 px-1.5 rounded-[5px] text-[11px] border ${zoomMode === z ? 'border-[var(--tz-accent)] bg-[var(--tz-active)] font-medium' : 'border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]'}`}>
                {z === 'fit' ? 'Вписать' : `${z}%`}
              </button>
            ))}
          </div>
        </div>
      }
      statusLeft={
        <span>
          Узлы: {model.nodes.length} · Потоки: {model.flows.length} · Пулы: {model.participants.length} · Дорожки: {model.lanes.length} · XeLaTeX: {runtimeInfo?.xelatexPresent ? 'доступен' : isTauriRuntime() ? 'не найден' : 'браузерный режим'}
        </span>
      }
      statusCenter={statusMessage ?? 'Готово. Перетащите фигуру или выберите элемент.'}
      statusRight={<span>Ctrl+Enter PDF · Ctrl+S XML · Ctrl+Z/Y · F1</span>}
    >

      {/* Main split workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden border-r border-[var(--tz-outline)]">
          {/* Interactive SVG Canvas */}
          <div className="flex-[1.35] min-h-[200px] overflow-auto bg-[var(--tz-inset)] p-2 flex items-center justify-center">
            {model.hasXxe || model.hasSizeLimitExceeded ? (
              <div className="max-w-md p-4 rounded border border-[var(--tz-syn-math)] bg-[var(--tz-window)] text-center space-y-1.5">
                <AlertTriangle className="w-6 h-6 mx-auto text-[var(--tz-syn-math)]" />
                <div className="text-[13px] font-semibold">Рендер отклонён защитой безопасности</div>
                <div className="text-[11px] text-[var(--tz-muted)]">{model.diagnostics[0]?.messageRu}</div>
              </div>
            ) : (
              <svg ref={svgRef} viewBox={`${layout.minX} ${layout.minY} ${layout.w} ${layout.h}`} style={svgStyle} className="select-none rounded border border-[var(--tz-outline)] bg-[var(--tz-canvas-sheet)] shadow-sm" onClick={() => { if (!connectMode) setSelectedId(null); }}>
                <defs>
                  <marker id="bpmn-ui-seq" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#1e293b" /></marker>
                  <marker id="bpmn-ui-msg" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#fff" stroke="#475569" strokeWidth="1.2" /></marker>
                </defs>
                {model.participants.map((p) => {
                  const b = getDisplayBounds(p.id);
                  if (!b) return null;
                  const isSel = selectedId === p.id;
                  return (
                    <g key={p.id} style={{ cursor: connectMode ? 'crosshair' : 'move' }} onPointerDown={(ev) => startShapeDrag(ev, p.id)} onPointerMove={moveShapeDrag} onPointerUp={endShapeDrag} onPointerCancel={cancelShapeDrag} onClick={(ev) => ev.stopPropagation()}>
                      <rect x={b.x} y={b.y} width={b.width} height={b.height} fill="#f8fafc" stroke={isSel ? '#2563eb' : '#64748b'} strokeWidth={isSel ? 2.4 : 1.5} />
                      <line x1={b.x + 28} y1={b.y} x2={b.x + 28} y2={b.y + b.height} stroke="#64748b" strokeWidth="1.2" />
                      <text x={b.x + 36} y={b.y + 18} fontSize="12" fontWeight="bold" fill="#0f172a">{p.name || p.id}</text>
                    </g>
                  );
                })}
                {model.lanes.map((l) => {
                  const b = getDisplayBounds(l.id);
                  if (!b) return null;
                  const isSel = selectedId === l.id;
                  return (
                    <g key={l.id} style={{ cursor: 'pointer' }} onClick={(ev) => { ev.stopPropagation(); setSelectedId(l.id); }}>
                      <rect x={b.x} y={b.y} width={b.width} height={b.height} fill="transparent" stroke={isSel ? '#2563eb' : '#94a3b8'} strokeWidth={isSel ? 2 : 1} strokeDasharray="4 3" />
                      <text x={b.x + 10} y={b.y + 16} fontSize="10" fill="#475569">{l.name || l.id}</text>
                    </g>
                  );
                })}
                {model.flows.map((f) => {
                  const sb = getDisplayBounds(f.sourceRef);
                  const tb = getDisplayBounds(f.targetRef);
                  if (!sb || !tb) return null;
                  const seg = clipBpmnEdgeEndpoints(
                    sb,
                    shapeKindById.get(f.sourceRef) ?? 'rect',
                    tb,
                    shapeKindById.get(f.targetRef) ?? 'rect',
                    0,
                    2
                  );
                  const { x1, y1, x2, y2 } = seg;
                  const isSel = selectedId === f.id;
                  const isBad = model.diagnostics.some((d) => d.elementId === f.id && d.severity === 'error');
                  const stroke = isBad ? '#dc2626' : isSel ? '#2563eb' : f.isMessage ? '#475569' : '#1e293b';
                  const lbl = f.name || (f.condition ? `[${f.condition}]` : '');
                  const mx = (x1 + x2) / 2;
                  const my = (y1 + y2) / 2;
                  const lblW = Math.max(28, lbl.length * 6.4 + 10);
                  return (
                    <g key={f.id} style={{ cursor: 'pointer' }} onClick={(ev) => { ev.stopPropagation(); setSelectedId(f.id); setDockTab('inspector'); }}>
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth="12" />
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={isSel ? 2.4 : 1.7} strokeDasharray={f.isMessage ? '5 4' : undefined} markerEnd={`url(#${f.isMessage ? 'bpmn-ui-msg' : 'bpmn-ui-seq'})`} />
                      {lbl && (
                        <g>
                          <rect x={mx - lblW / 2} y={my - 17} width={lblW} height={15} rx="3" fill="var(--tz-canvas-sheet)" stroke="#cbd5e1" strokeWidth="0.7" />
                          <text x={mx} y={my - 6} textAnchor="middle" fontSize="10.5" fill={isBad ? '#dc2626' : '#1e293b'}>{lbl}</text>
                        </g>
                      )}
                    </g>
                  );
                })}
                {sortedNodes.map((n) => {
                  const b = getDisplayBounds(n.id);
                  if (!b) return null;
                  const isSel = selectedId === n.id || connectSourceId === n.id;
                  const isErr = model.diagnostics.some((d) => d.elementId === n.id && d.severity === 'error');
                  return (
                    <g key={n.id} style={{ cursor: connectMode ? 'crosshair' : 'grab' }} onPointerDown={(ev) => startShapeDrag(ev, n.id)} onPointerMove={moveShapeDrag} onPointerUp={endShapeDrag} onPointerCancel={cancelShapeDrag} onClick={(ev) => ev.stopPropagation()}>
                      {renderNodeGlyph(n, b, isSel, isErr)}
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          {/* Split XML Source Editor */}
          <div className="flex-1 min-h-[160px] flex flex-col border-t border-[var(--tz-outline)] bg-[var(--tz-window)]">
            <div className="shrink-0 flex items-center gap-2 px-2.5 py-1 border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[11px]">
              <FileCode2 className="w-3.5 h-3.5 text-[var(--tz-link)]" />
              <span className="font-mono">{filename}</span>
              <span className="text-[var(--tz-muted)]">{xml.includes('\r\n') ? 'CRLF' : 'LF'} · Стр {caretPos.line}:{caretPos.col}</span>
              <button type="button" onClick={() => setSoftWrap((w) => !w)} className={`ml-auto h-5 px-1.5 inline-flex items-center gap-1 rounded border text-[11px] ${softWrap ? 'border-[var(--tz-accent)] bg-[var(--tz-active)]' : 'border-[var(--tz-outline)] bg-[var(--tz-button)]'}`}>
                <WrapText className="w-3 h-3" />Перенос
              </button>
            </div>
            <div className="flex-1 min-h-0 flex bg-[var(--tz-inset)]">
              <WorkbenchCodeEditor textareaRef={textareaRef} gutterRef={gutterRef} lineNumbers={lineNumbers} value={toLf(xml)} fontSizePt={fontSizePt} softWrap={softWrap} ariaLabel="Редактор исходника BPMN 2.0 XML" onChange={handleEditorChange} onCaretMove={(off, val) => setCaretPos(getLineColAtOffset(val, off))} />
            </div>
          </div>
        </div>

        {/* Right Dock: Inspector / Validation / F1 */}
        <div className="w-[330px] shrink-0 flex flex-col bg-[var(--tz-panel)] overflow-hidden">
          <div className="shrink-0 grid grid-cols-3 border-b border-[var(--tz-outline)] text-[11px]">
            {([
              ['inspector', 'Инспектор', <Square key="i" className="w-3 h-3" />],
              ['validation', 'Валидация', <AlertTriangle key="v" className="w-3 h-3" />],
              ['f1', 'F1 (12)', <BookOpen key="f" className="w-3 h-3" />],
            ] as const).map(([id, label, icon]) => (
              <button key={id} type="button" onClick={() => setDockTab(id)} className={`py-2 px-1 flex items-center justify-center gap-1 border-b-2 ${dockTab === id ? 'border-[var(--tz-accent)] bg-[var(--tz-window)] font-medium' : 'border-transparent text-[var(--tz-muted)] hover:bg-[var(--tz-hover)]'}`}>
                {icon}{label}
                {id === 'validation' && errorCount > 0 && <span className="px-1 rounded bg-[var(--tz-syn-math)] text-white text-[11px] tabular-nums">{errorCount}</span>}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 text-[11px]">
            {dockTab === 'inspector' && (
              <>
                {!selectedId ? (
                  <div className="p-3 rounded border border-dashed border-[var(--tz-outline)] text-[var(--tz-muted)] space-y-1">
                    <div className="font-medium text-[var(--tz-text)]">Выберите элемент на схеме</div>
                    <div>Кликните пул, узел или поток. Перетаскивание фигуры обновит <code>&lt;dc:Bounds&gt;</code> одной обратимой транзакцией.</div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold truncate">{selectedId}</span>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[11px] text-[var(--tz-muted)]">
                          {selectedNode?.tag ?? (selectedFlow ? (selectedFlow.isMessage ? 'messageFlow' : 'sequenceFlow') : selectedParticipant ? 'participant' : selectedLane ? 'lane' : 'element')}
                        </span>
                      </div>
                      {(selectedNode?.hasExtensionElements || selectedFlow?.hasExtensionElements) && (
                        <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] border border-[var(--tz-syn-opt)] text-[var(--tz-syn-opt)] bg-[var(--tz-inset)]">
                          <ShieldCheck className="w-3 h-3" />extensionElements сохранены байт-в-байт
                        </div>
                      )}
                      {selectedEntity && (
                        <button type="button" onClick={() => jumpToLine(selectedEntity.line)} className="text-[11px] text-[var(--tz-link)] hover:underline">
                          Перейти к строке XML ({selectedEntity.line})
                        </button>
                      )}
                    </div>

                    <div className="space-y-1">
                      <label className="block font-medium text-[var(--tz-muted)]">Название</label>
                      <div className="flex gap-1.5">
                        <input type="text" value={draftName} onChange={(ev) => setDraftName(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter' && !isImeComposingEvent(ev)) handleApplyName(); }} className="flex-1 min-w-0 h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)]" />
                        <button type="button" onClick={handleApplyName} className={BTN_CLS}>OK</button>
                      </div>
                    </div>

                    {(selectedNode || selectedParticipant || selectedShape) && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[var(--tz-muted)]">Положение и размер</span>
                          <button type="button" onClick={handleApplyBounds} className="text-[11px] text-[var(--tz-link)] hover:underline">Применить</button>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(['x', 'y', 'w', 'h'] as const).map((k) => (
                            <label key={k} className="flex items-center gap-1 bg-[var(--tz-window)] px-2 h-7 rounded border border-[var(--tz-outline)]">
                              <span className="text-[var(--tz-muted)] w-4">{k}:</span>
                              <input type="number" value={draftBounds[k]} onChange={(ev) => setDraftBounds((b) => ({ ...b, [k]: ev.target.value }))} onKeyDown={(ev) => { if (ev.key === 'Enter' && !isImeComposingEvent(ev)) handleApplyBounds(); }} className="w-full min-w-0 bg-transparent outline-none tabular-nums" />
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    {selectedFlow && !selectedFlow.isMessage && (
                      <div className="space-y-1">
                        <label className="block font-medium text-[var(--tz-muted)]">Условие (&lt;conditionExpression&gt;)</label>
                        <textarea rows={2} value={draftCondition} onChange={(ev) => setDraftCondition(ev.target.value)} placeholder="например: approved == true" className="w-full p-2 rounded font-mono border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] resize-none" />
                        <button type="button" onClick={handleApplyCondition} className={BTN_CLS}>Обновить условие</button>
                      </div>
                    )}

                    <div className="pt-2 border-t border-[var(--tz-outline)]">
                      <button type="button" onClick={handleDeleteSelected} className="w-full h-7 inline-flex items-center justify-center gap-1.5 rounded border border-[var(--tz-syn-math)] text-[var(--tz-syn-math)] hover:bg-[var(--tz-hover)]">
                        <Trash2 className="w-3.5 h-3.5" />Удалить элемент и связи
                      </button>
                    </div>
                  </div>
                )}

                {nativeResult && (() => {
                  const isNativeStale = nativeResultXml !== null && nativeResultXml !== xml;
                  return (
                    <div className="p-2.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-1.5">
                      <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                        {nativeResult.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-[var(--tz-syn-opt)]" /> : <AlertTriangle className="w-3.5 h-3.5 text-[var(--tz-syn-math)]" />}
                        <span>Ответ Rust BPMN ({nativeResult.renderMs} мс)</span>
                        {isNativeStale && (
                          <span data-testid="bpmn-native-stale-badge" className="px-1.5 py-0.5 rounded bg-[var(--tz-warn-bg)] border border-[var(--tz-warn-border)] text-[11px] text-[var(--tz-warn)]">
                            Устарело
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--tz-muted)] tabular-nums">
                        Узлы: {nativeResult.nodeCount} · Потоки: {nativeResult.flowCount} · Пулы: {nativeResult.participantCount} · ext: {nativeResult.extensionElementsCount}
                      </div>
                      {nativeResult.pdfBase64 && (
                        <button
                          type="button"
                          disabled={isNativeStale || !nativeResult.ok}
                          title={isNativeStale ? 'XML изменён после последней сборки — пересоберите для актуального PDF.' : undefined}
                          onClick={() => void handleDownloadNativePdf()}
                          className="h-6 px-2 rounded border border-[var(--tz-accent)] text-[var(--tz-link)] text-[11px] hover:bg-[var(--tz-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Экспорт XeLaTeX PDF
                        </button>
                      )}
                    </div>
                  );
                })()}
              </>
            )}

            {dockTab === 'validation' && (
              <div className="space-y-2">
                <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] flex items-center justify-between tabular-nums">
                  <span>Ошибок: <strong className={errorCount > 0 ? 'text-[var(--tz-syn-math)]' : 'text-[var(--tz-syn-opt)]'}>{errorCount}</strong></span>
                  <span>Пред.: <strong className={warningCount > 0 ? 'text-[var(--tz-syn-num)]' : ''}>{warningCount}</strong></span>
                  <span>Узл.: {model.nodes.length}</span>
                </div>
                {model.diagnostics.length === 0 ? (
                  <div className="p-3 rounded border border-[var(--tz-syn-opt)] bg-[var(--tz-window)] flex items-center gap-2 text-[var(--tz-syn-opt)]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" /><span>OMG BPMN 2.0 XML валиден (0 ошибок, 0 предупреждений).</span>
                  </div>
                ) : (
                  model.diagnostics.map((d: BpmnDiagnostic, idx) => (
                    <button key={`${d.code}-${d.elementId ?? 'doc'}-${idx}`} type="button" onClick={() => { if (d.elementId) setSelectedId(d.elementId); jumpToLine(d.line); }} className="w-full text-left p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:bg-[var(--tz-hover)] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold" style={{ color: d.severity === 'error' ? 'var(--tz-syn-math)' : 'var(--tz-syn-num)' }}>{d.code}</span>
                        <span className="text-[11px] text-[var(--tz-muted)] tabular-nums">стр. {d.line}</span>
                      </div>
                      <div className="leading-snug">{d.messageRu}</div>
                    </button>
                  ))
                )}
                {nativeResult?.diagnostics && nativeResult.diagnostics.length > 0 && (
                  <div className="space-y-1.5 pt-1 border-t border-[var(--tz-outline)]">
                    <div className="text-[11px] font-semibold text-[var(--tz-muted)]">Диагностика Rust BPMN</div>
                    {nativeResult.diagnostics.map((d, idx) => (
                      <button
                        key={`rust-${d.code}-${d.elementId ?? 'doc'}-${idx}`}
                        type="button"
                        onClick={() => { if (d.elementId) setSelectedId(d.elementId); jumpToLine(d.line); }}
                        className="w-full text-left p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:bg-[var(--tz-hover)] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold" style={{ color: d.severity === 'error' ? 'var(--tz-syn-math)' : 'var(--tz-syn-num)' }}>{d.code}</span>
                          <span className="text-[11px] text-[var(--tz-muted)] tabular-nums">стр. {d.line}</span>
                        </div>
                        <div className="leading-snug">{d.messageRu}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {dockTab === 'f1' && (
              <div className="space-y-2">
                <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                  {BPMN_F1_CATALOG.map((card) => (
                    <button key={card.id} type="button" onClick={() => setSelectedF1Id(card.id)} className={`w-full text-left px-2 py-1.5 rounded border ${activeF1.id === card.id ? 'border-[var(--tz-accent)] bg-[var(--tz-active)] font-medium' : 'border-[var(--tz-outline)] bg-[var(--tz-window)] hover:bg-[var(--tz-hover)]'}`}>
                      <div className="truncate">{card.titleRu}</div>
                      <div className="text-[11px] font-mono text-[var(--tz-muted)] truncate">{card.tagOrCode}</div>
                    </button>
                  ))}
                </div>
                <div className="p-2.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-1.5">
                  <div className="text-[11px] text-[var(--tz-link)] font-medium flex items-center gap-1"><Diamond className="w-3 h-3" />{activeF1.categoryRu}</div>
                  <div className="font-semibold text-xs">{activeF1.titleRu}</div>
                  <div className="font-mono text-[11px] text-[var(--tz-muted)]">{activeF1.tagOrCode}</div>
                  <div className="leading-snug">{activeF1.summaryRu}</div>
                  <div className="text-[var(--tz-muted)] leading-snug">{activeF1.rulesRu}</div>
                  <pre className="p-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-[11px] whitespace-pre-wrap break-all">{activeF1.snippet}</pre>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </WorkbenchInlineShell>
  );
};
