import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchesPhysicalKey } from '../domain/keyboardShortcuts';
import {
  AlertTriangle, BookOpen, CheckCircle2, Download, Eye, Play, Plus, Redo2,
  RefreshCw, ShieldAlert, Square, Stethoscope, Undo2, WrapText, X,
} from 'lucide-react';
import { computeSourceDigest } from '../domain/sourceDigest';
import {
  createAdaptiveEngineAdapter, isTauriRuntime, tauriCancelActiveBuild,
  tauriExportAuthoritativePdf, tauriExportAuthoritativePng,
  tauriExportAuthoritativeSvg, tauriRenderPlantUml,
} from '../domain/tauriNativeBridge';
import type { TauriRuntimeInfo } from '../domain/tauriNativeBridge';
import {
  UML_F1_CATALOG, UML_PRESETS, canRedoUmlHistory, canUndoUmlHistory,
  createUmlHistory, currentUmlSource, insertUmlMemberInClass,
  insertUmlRelationInSource, parseUmlModel, pushUmlHistory, redoUmlHistory,
  renameUmlElementInSource, undoUmlHistory, validateUmlSemantics,
} from '../domain/umlStudio';
import type {
  UmlDiagramKind, UmlElement, UmlHistoryStack, UmlModel,
  UmlPresetSpec, UmlRelationKind, UmlSourceFormat,
} from '../domain/umlStudio';
import { isImeComposingEvent, useModalFocusAndEscape } from './StudioModalShell';
import { WorkbenchCodeEditor } from './workbench/WorkbenchCodeEditor';
import { WorkbenchExportButtons } from './workbench/WorkbenchExportButtons';
import { getLineColAtOffset } from './workbench/workbenchTypes';
import type { WorkbenchExportFormat } from './workbench/workbenchTypes';

export interface UmlWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  runtimeInfo: TauriRuntimeInfo | null;
  fontSizePt: number;
  embedMode?: 'modal' | 'inline';
  onOpenDoctor: () => void;
  onNotify?: (msg: string) => void;
}

type RightTab = 'inspector' | 'validation' | 'f1';
type PreviewMode = 'structure' | 'compiled';

const KIND_LABELS_RU: Record<UmlDiagramKind, string> = {
  class: 'Class', sequence: 'Sequence', component: 'Component',
  usecase: 'Use Case', state: 'State', activity: 'Activity',
};

const RELATION_OPTIONS: Array<{ value: UmlRelationKind; labelRu: string }> = [
  { value: 'inherit', labelRu: 'Наследование (inherit)' },
  { value: 'implement', labelRu: 'Реализация (implement)' },
  { value: 'composition', labelRu: 'Композиция (1..*)' },
  { value: 'aggregation', labelRu: 'Агрегация (0..*)' },
  { value: 'association', labelRu: 'Ассоциация' },
  { value: 'call', labelRu: 'Вызов (sequence)' },
  { value: 'include', labelRu: '«include» (use case)' },
  { value: 'extend', labelRu: '«extend» (use case)' },
  { value: 'transition', labelRu: 'Переход (state/activity)' },
];

const DEFAULT_PRESET: UmlPresetSpec = UML_PRESETS[0];

function defaultUmlExportName(filename: string, fmt: WorkbenchExportFormat): string {
  const base = filename.replace(/\.(tex|tikz|puml)$/i, '') || 'uml_diagram';
  return fmt === 'pdf' ? `${base}.pdf` : fmt === 'svg' ? `${base}.svg` : `${base}_300dpi.png`;
}

function lineToStartOffset(source: string, line1: number): number {
  if (line1 <= 1) return 0;
  let line = 1;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n' && ++line === line1) return i + 1;
  }
  return source.length;
}

function buildSafeSvgDataUrl(svgDataUrl: string | null, svgMarkup: string | null): string | null {
  if (svgDataUrl && svgDataUrl.startsWith('data:image/svg+xml')) return svgDataUrl;
  if (svgMarkup && svgMarkup.trim().startsWith('<svg')) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  }
  return null;
}

function clipRectRay(
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  w: number,
  h: number,
  pad: number
): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: cx, y: cy };
  const ux = dx / len;
  const uy = dy / len;
  const hw = w / 2 + pad;
  const hh = h / 2 + pad;
  const tx = Math.abs(ux) > 1e-6 ? hw / Math.abs(ux) : Number.POSITIVE_INFINITY;
  const ty = Math.abs(uy) > 1e-6 ? hh / Math.abs(uy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  return { x: cx + ux * t, y: cy + uy * t };
}

const StructureSvgPreview: React.FC<{
  model: UmlModel;
  selectedId: string | null;
  onSelectElement: (el: UmlElement) => void;
}> = ({ model, selectedId, onSelectElement }) => {
  const layout = useMemo(() => {
    const count = model.elements.length;
    const isSeq = model.kind === 'sequence';
    const cols = isSeq ? Math.max(1, count) : Math.max(1, Math.min(3, Math.ceil(Math.sqrt(Math.max(1, count)))));
    const baseBoxH = isSeq ? 56 : 86;
    const gapX = 136;
    const gapY = 58;
    const padX = 32;
    const padY = 30;
    const maxVisibleMembers = 6;

    const sized = model.elements.map((el, i) => {
      const col = isSeq ? i : i % cols;
      const row = isSeq ? 0 : Math.floor(i / cols);
      const stereo = `«${el.kind}» · L${el.line}`;
      const rawTitle = el.label || el.name;
      const rawMemberLines = el.members.slice(0, maxVisibleMembers).map((m) => `${m.visibility} ${m.signature}`);
      const hasMore = el.members.length > maxVisibleMembers;
      const stereoW = Math.ceil(stereo.length * 6.4) + 28;
      const titleW = Math.ceil(rawTitle.length * 7.8) + 32;
      const memberW = rawMemberLines.reduce(
        (max, line) => Math.max(max, Math.ceil(line.length * 6.6) + 28),
        0
      );
      const w = Math.max(200, Math.min(440, Math.max(stereoW, titleW, memberW)));
      const maxTitleChars = Math.max(10, Math.floor((w - 28) / 7.5));
      const maxMemberChars = Math.max(12, Math.floor((w - 24) / 6.4));
      const title =
        rawTitle.length > maxTitleChars ? `${rawTitle.slice(0, maxTitleChars - 1)}…` : rawTitle;
      const memberLines = rawMemberLines.map((line) =>
        line.length > maxMemberChars ? `${line.slice(0, maxMemberChars - 1)}…` : line
      );
      const h = isSeq
        ? baseBoxH
        : Math.max(baseBoxH, 50 + memberLines.length * 15 + (hasMore ? 13 : 0));
      return { el, col, row, w, h, stereo, title, memberLines, hasMore };
    });

    const rowCount = isSeq ? 1 : Math.max(1, Math.ceil(Math.max(1, count) / cols));
    const colWidths = Array.from({ length: cols }, (_, c) =>
      sized.filter((n) => n.col === c).reduce((m, n) => Math.max(m, n.w), 200)
    );
    const rowHeights = Array.from({ length: rowCount }, (_, r) =>
      sized.filter((n) => n.row === r).reduce((m, n) => Math.max(m, n.h), baseBoxH)
    );

    const colX: number[] = [];
    let curX = padX;
    for (let c = 0; c < cols; c++) {
      colX.push(curX);
      curX += colWidths[c] + gapX;
    }
    const rowY: number[] = [];
    let curY = padY;
    for (let r = 0; r < rowCount; r++) {
      rowY.push(curY);
      curY += rowHeights[r] + gapY;
    }

    const pos = new Map<string, { x: number; y: number; w: number; h: number }>();
    const nodes = sized.map((n) => {
      const x = colX[n.col] + (colWidths[n.col] - n.w) / 2;
      const y = rowY[n.row];
      pos.set(n.el.id, { x, y, w: n.w, h: n.h });
      return { ...n, x, y };
    });

    const edges = model.relations
      .map((rel, idx) => {
        const a = pos.get(rel.from), b = pos.get(rel.to);
        if (!a || !b) return null;
        const label = rel.label ? `${rel.kind}: ${rel.label.slice(0, 26)}` : rel.kind;
        if (isSeq) {
          const y = padY + baseBoxH + 38 + idx * 44;
          return { rel, x1: a.x + a.w / 2, y1: y, x2: b.x + b.w / 2, y2: y, label };
        }
        const ax = a.x + a.w / 2, ay = a.y + a.h / 2;
        const bx = b.x + b.w / 2, by = b.y + b.h / 2;
        const dx = bx - ax, dy = by - ay;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-6) return { rel, x1: ax, y1: ay, x2: bx, y2: by, label };
        const p1 = clipRectRay(ax, ay, dx, dy, a.w, a.h, 0);
        const p2 = clipRectRay(bx, by, -dx, -dy, b.w, b.h, 2);
        const clippedOk =
          Math.hypot(p1.x - ax, p1.y - ay) + Math.hypot(p2.x - bx, p2.y - by) < dist;
        return clippedOk
          ? { rel, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, label }
          : { rel, x1: ax, y1: ay, x2: bx, y2: by, label };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    let minX = 0;
    let maxX = padX * 2 + colWidths.reduce((s, w) => s + w, 0) + Math.max(0, cols - 1) * gapX;
    let maxY = isSeq
      ? Math.max(300, padY + baseBoxH + 80 + model.relations.length * 44)
      : Math.max(280, padY * 2 + rowHeights.reduce((s, h) => s + h, 0) + Math.max(0, rowCount - 1) * gapY);
    for (const edge of edges) {
      const mx = (edge.x1 + edge.x2) / 2;
      const my = (edge.y1 + edge.y2) / 2;
      const halfW = Math.ceil((edge.label.length * 6.3 + 14) / 2);
      minX = Math.min(minX, mx - halfW - 12);
      maxX = Math.max(maxX, mx + halfW + 16);
      maxY = Math.max(maxY, my + 20);
    }
    return { nodes, edges, minX, width: Math.max(520, maxX - minX), height: maxY, isSeq };
  }, [model]);

  if (model.elements.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 p-6 text-center text-[var(--tz-muted)] text-xs">
        <Eye className="w-6 h-6 opacity-60" />
        <span>В коде пока не распознаны элементы UML 2.5.</span>
        <span className="text-[11px] opacity-80">Выберите шаблон или проверьте вкладку «Валидация».</span>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-auto p-3 flex items-start justify-center bg-[var(--tz-inset)]">
      <svg
        viewBox={`${layout.minX} 0 ${layout.width} ${layout.height}`}
        className="w-full h-auto max-w-[1040px] rounded border border-[var(--tz-outline)]/60 bg-[var(--tz-panel)]/40"
        role="img"
        aria-label="Интерактивная структура UML"
      >
        <defs>
          <marker id="tz-uml-arrow" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
            <polygon points="0 0, 9 3.5, 0 7" fill="var(--tz-accent)" />
          </marker>
        </defs>
        {layout.isSeq && layout.nodes.map(({ el, x, y, w, h }) => (
          <line key={`l-${el.id}`} x1={x + w / 2} y1={y + h} x2={x + w / 2} y2={layout.height - 20} stroke="var(--tz-outline)" strokeDasharray="4 4" strokeWidth="1.2" />
        ))}
        {layout.edges.map(({ rel, x1, y1, x2, y2 }) => {
          const dashed = rel.kind === 'implement' || rel.kind === 'include' || rel.kind === 'extend';
          return (
            <line key={rel.id} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--tz-accent)" strokeWidth="1.5" strokeDasharray={dashed ? '5 3' : undefined} markerEnd="url(#tz-uml-arrow)" />
          );
        })}
        {layout.nodes.map(({ el, x, y, w, h, stereo, title, memberLines, hasMore }) => {
          const selected = el.id === selectedId;
          const rx = el.kind === 'usecase' ? h / 2 : el.kind === 'state' || el.kind === 'action' ? 12 : 4;
          return (
            <g key={el.id} onClick={() => onSelectElement(el)} style={{ cursor: 'pointer' }}>
              <rect x={x} y={y} width={w} height={h} rx={rx} fill="var(--tz-window)" stroke={selected ? 'var(--tz-accent)' : 'var(--tz-outline)'} strokeWidth={selected ? 2.2 : 1.2} strokeDasharray={el.kind === 'node' ? '5 3' : undefined} />
              <text x={x + w / 2} y={y + 15} textAnchor="middle" fontSize="10.5" fill="var(--tz-muted)" fontFamily="var(--font-mono)">{stereo}</text>
              <text x={x + w / 2} y={y + 32} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--tz-text)">{title}</text>
              {memberLines.length > 0 && (
                <>
                  <line x1={x + 8} y1={y + 39} x2={x + w - 8} y2={y + 39} stroke="var(--tz-outline)" strokeWidth="0.8" />
                  {memberLines.map((line, idx) => (
                    <text key={`${el.id}-m-${idx}`} x={x + 12} y={y + 54 + idx * 15} fontSize="10.5" fill="var(--tz-text)" fontFamily="var(--font-mono)">
                      {line}
                    </text>
                  ))}
                  {hasMore && (
                    <text x={x + 12} y={y + 54 + memberLines.length * 15} fontSize="10.5" fill="var(--tz-muted)" fontFamily="var(--font-mono)">
                      … (+{el.members.length - memberLines.length})
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}
        {layout.edges.map(({ rel, x1, y1, x2, y2, label }) => {
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const pillW = Math.max(44, Math.ceil(label.length * 6.3 + 12));
          return (
            <g key={`lbl-${rel.id}`} style={{ pointerEvents: 'none' }}>
              <rect x={mx - pillW / 2} y={my - 11} width={pillW} height={16} rx="4" fill="var(--tz-window)" stroke="var(--tz-outline)" strokeWidth="0.8" />
              <text x={mx} y={my + 1} textAnchor="middle" fontSize="10.5" fill="var(--tz-text)" fontFamily="var(--font-mono)">
                {label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const UmlWorkbenchModal: React.FC<UmlWorkbenchModalProps> = ({
  open, onClose, runtimeInfo, fontSizePt, embedMode = 'modal', onOpenDoctor, onNotify,
}) => {
  const modalPanelRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const compileReqSeqRef = useRef<number>(0);
  const lastSelectedIdForRelRef = useRef<string | null>(null);

  useModalFocusAndEscape({ open: open && embedMode === 'modal', onClose, containerRef: modalPanelRef });

  const [format, setFormat] = useState<UmlSourceFormat>(DEFAULT_PRESET.format);
  const [kind, setKind] = useState<UmlDiagramKind>(DEFAULT_PRESET.kind);
  const [activePresetId, setActivePresetId] = useState<string>(DEFAULT_PRESET.id);
  const [filename, setFilename] = useState<string>(DEFAULT_PRESET.suggestedFilename);
  const [history, setHistory] = useState<UmlHistoryStack>(() => createUmlHistory(DEFAULT_PRESET.source, 'Шаблон по умолчанию'));
  const [revision, setRevision] = useState<number>(1);
  const [softWrap, setSoftWrap] = useState<boolean>(false);
  const [caretLineCol, setCaretLineCol] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [rightTab, setRightTab] = useState<RightTab>('inspector');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('structure');
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<string>('');
  const [memberKind, setMemberKind] = useState<'attribute' | 'operation'>('attribute');
  const [memberVisibility, setMemberVisibility] = useState<'+' | '-' | '#'>('-');
  const [memberSignature, setMemberSignature] = useState<string>('code : string');
  const [relKind, setRelKind] = useState<UmlRelationKind>('association');
  const [relFrom, setRelFrom] = useState<string>('');
  const [relTo, setRelTo] = useState<string>('');
  const [relLabel, setRelLabel] = useState<string>('');
  const [patchFeedback, setPatchFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [f1Query, setF1Query] = useState<string>('');

  const [compiling, setCompiling] = useState<boolean>(false);
  const [compileErrorRu, setCompileErrorRu] = useState<string | null>(null);
  const [builtDigest, setBuiltDigest] = useState<string | null>(null);
  const [builtPngUrl, setBuiltPngUrl] = useState<string | null>(null);
  const [builtPdfBase64, setBuiltPdfBase64] = useState<string | null>(null);
  const [builtSvgUrl, setBuiltSvgUrl] = useState<string | null>(null);
  const [builtSvgMarkup, setBuiltSvgMarkup] = useState<string | null>(null);
  const [engineLabelRu, setEngineLabelRu] = useState<string>('Не запускалось');
  const [renderMs, setRenderMs] = useState<number>(0);

  const source = currentUmlSource(history);
  const currentDigest = useMemo(() => computeSourceDigest(source), [source]);
  const isStale = builtDigest !== null && builtDigest !== currentDigest;
  const model = useMemo(() => parseUmlModel(source, format, kind), [source, format, kind]);
  const diagnostics = useMemo(() => validateUmlSemantics(source, format, kind), [source, format, kind]);
  const lineNumbers = useMemo(() => Array.from({ length: source.split('\n').length }, (_, i) => i + 1), [source]);
  const selectedElement = useMemo(
    () => model.elements.find((e) => e.id === selectedElementId) ?? model.elements[0] ?? null,
    [model.elements, selectedElementId]
  );

  useEffect(() => {
    if (selectedElement) {
      setRenameTarget(selectedElement.name);
      if (lastSelectedIdForRelRef.current !== selectedElement.id) {
        lastSelectedIdForRelRef.current = selectedElement.id;
        setRelFrom(selectedElement.name);
      }
    }
  }, [selectedElement]);

  const filteredF1 = useMemo(() => {
    const q = f1Query.trim().toLowerCase();
    if (!q) return UML_F1_CATALOG;
    return UML_F1_CATALOG.filter((c) =>
      `${c.titleRu} ${c.summaryRu} ${c.syntax} ${c.detailsRu}`.toLowerCase().includes(q)
    );
  }, [f1Query]);

  const commitSource = useCallback((nextSource: string, labelRu: string) => {
    setHistory((prev) => pushUmlHistory(prev, nextSource, labelRu));
    setRevision((r) => r + 1);
  }, []);

  const jumpToLine = useCallback((line1: number) => {
    const el = textareaRef.current;
    const offset = lineToStartOffset(source, line1);
    setCaretLineCol({ line: Math.max(1, line1), col: 1 });
    if (!el) return;
    el.focus();
    el.setSelectionRange(offset, offset);
    el.scrollTop = Math.max(0, (line1 - 3) * Math.max(16, fontSizePt * 1.45 * 1.33));
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
  }, [fontSizePt, source]);

  const [savedSource, setSavedSource] = useState<string>(() => source);
  const [pendingPreset, setPendingPreset] = useState<UmlPresetSpec | null>(null);
  const isDirty = source !== savedSource;

  const applyPresetNow = useCallback((preset: UmlPresetSpec) => {
    compileReqSeqRef.current += 1;
    setCompiling(false);
    setFormat(preset.format);
    setKind(preset.kind);
    setActivePresetId(preset.id);
    setFilename(preset.suggestedFilename);
    setHistory(createUmlHistory(preset.source, `Шаблон: ${preset.titleRu}`));
    setSavedSource(preset.source);
    setPendingPreset(null);
    setRevision((r) => r + 1);
    setSelectedElementId(null);
    setRelFrom('');
    setRelTo('');
    setPatchFeedback(null);
    setCompileErrorRu(null);
    setBuiltDigest(null);
    setBuiltPngUrl(null);
    setBuiltPdfBase64(null);
    setBuiltSvgUrl(null);
    setBuiltSvgMarkup(null);
    onNotify?.(`Загружен UML-шаблон: ${preset.titleRu}`);
  }, [onNotify]);

  const loadPreset = useCallback(
    (preset: UmlPresetSpec) => {
      if (source !== savedSource) {
        setPendingPreset(preset);
        return;
      }
      applyPresetNow(preset);
    },
    [applyPresetNow, savedSource, source]
  );

  const switchFormatExplicit = useCallback((nextFormat: UmlSourceFormat) => {
    if (nextFormat === format) return;
    const candidate = UML_PRESETS.find((p) => p.format === nextFormat && !p.isNegativeDemo);
    if (candidate) loadPreset(candidate);
    else setFormat(nextFormat);
    if (source !== savedSource && candidate) return;
    onNotify?.(
      nextFormat === 'tikz-uml'
        ? 'Явное переключение на TikZ/UML (.tex · XeLaTeX). Автоподмена отключена.'
        : 'Явное переключение на PlantUML (изолированный режим). Автоподмена отключена.'
    );
  }, [format, loadPreset, onNotify, savedSource, source]);

  const handleCompile = useCallback(async () => {
    setPreviewMode('compiled');
    setCompileErrorRu(null);
    const reqDigest = computeSourceDigest(source);
    if (!isTauriRuntime()) {
      setCompileErrorRu(
        format === 'tikz-uml'
          ? 'Нативная сборка XeLaTeX доступна только в окне Tauri v2. Сейчас показан структурный SVG.'
          : 'Нативный рендер PlantUML доступен только в настольном приложении.'
      );
      return;
    }
    if (format === 'plantuml' && diagnostics.some((d) => d.code === 'UML-UNSAFE-DIRECTIVE')) {
      setCompileErrorRu('Сборка заблокирована политикой безопасности: UML-UNSAFE-DIRECTIVE.');
      setRightTab('validation');
      return;
    }
    const reqSeq = ++compileReqSeqRef.current;
    setCompiling(true);
    try {
      if (format === 'tikz-uml') {
        const res = await createAdaptiveEngineAdapter().renderPdfUnderlay({
          source, revision, minXCm: -8, maxXCm: 16, minYCm: -8, maxYCm: 8, dpi: 150, engine: 'xelatex',
        });
        if (reqSeq !== compileReqSeqRef.current) return;
        if (!res.ok) {
          setCompileErrorRu(res.errorRu || 'Ошибка компиляции XeLaTeX.');
          setEngineLabelRu(res.engineLabelRu);
          return;
        }
        setBuiltDigest(reqDigest);
        setBuiltPngUrl(res.pngDataUrl);
        setBuiltPdfBase64(res.pdfBase64);
        setBuiltSvgUrl(null);
        setBuiltSvgMarkup(null);
        setEngineLabelRu(res.engineLabelRu);
        setRenderMs(res.renderMs);
        onNotify?.(`Собрано через ${res.engineLabelRu} (${res.renderMs} мс)`);
      } else {
        const res = await tauriRenderPlantUml({ source, revision });
        if (reqSeq !== compileReqSeqRef.current) return;
        if (!res.ok) {
          setCompileErrorRu(res.errorRu || 'Ошибка рендера PlantUML.');
          setEngineLabelRu(res.engineLabelRu);
          return;
        }
        setBuiltDigest(reqDigest);
        setBuiltPngUrl(null);
        setBuiltPdfBase64(null);
        setBuiltSvgUrl(buildSafeSvgDataUrl(res.svgDataUrl, res.svgMarkup));
        setBuiltSvgMarkup(res.svgMarkup);
        setEngineLabelRu(res.engineLabelRu);
        setRenderMs(res.renderMs);
        onNotify?.(`Собрано через ${res.engineLabelRu} (${res.renderMs} мс)`);
      }
    } catch (err) {
      if (reqSeq !== compileReqSeqRef.current) return;
      setCompileErrorRu(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqSeq === compileReqSeqRef.current) setCompiling(false);
    }
  }, [diagnostics, format, onNotify, revision, source]);

  const handleCancelBuild = useCallback(async () => {
    compileReqSeqRef.current += 1;
    await tauriCancelActiveBuild(undefined, format === 'plantuml' ? 'plantuml' : 'tex');
    setCompiling(false);
    onNotify?.('Активная сборка UML отменена.');
  }, [format, onNotify]);

  const handleExport = useCallback(async (fmt: WorkbenchExportFormat) => {
    if (!builtPdfBase64 || !builtDigest || isStale) {
      onNotify?.('Экспорт заблокирован: нет актуального PDF для текущей ревизии.');
      return;
    }
    const targetName = defaultUmlExportName(filename, fmt);
    try {
      if (fmt === 'pdf') await tauriExportAuthoritativePdf(builtPdfBase64, targetName, currentDigest, builtDigest);
      else if (fmt === 'svg') await tauriExportAuthoritativeSvg(builtPdfBase64, targetName, currentDigest, builtDigest);
      else await tauriExportAuthoritativePng(builtPdfBase64, targetName, 300, currentDigest, builtDigest);
      onNotify?.(`Экспортирован ${fmt.toUpperCase()}: ${targetName}`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err));
    }
  }, [builtDigest, builtPdfBase64, currentDigest, filename, isStale, onNotify]);

  const handleDownloadPlantUmlSvg = useCallback(() => {
    if (!builtSvgMarkup || isStale) return;
    const blob = new Blob([builtSvgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultUmlExportName(filename, 'svg');
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.(`Сохранён SVG: ${a.download}`);
  }, [builtSvgMarkup, filename, isStale, onNotify]);

  const applyPatchFeedback = useCallback((res: { ok: boolean; nextSource: string; summaryRu: string; errorRu?: string }, newSelId?: string) => {
    if (!res.ok) {
      setPatchFeedback({ ok: false, text: res.errorRu || 'Операция не выполнена.' });
      return;
    }
    commitSource(res.nextSource, res.summaryRu);
    if (newSelId) setSelectedElementId(newSelId);
    setPatchFeedback({ ok: true, text: res.summaryRu });
    onNotify?.(res.summaryRu);
  }, [commitSource, onNotify]);

  const handleDownloadSource = useCallback(() => {
    const ext = format === 'plantuml' ? 'puml' : 'tex';
    const targetName = filename.match(/\.(tex|tikz|puml)$/i) ? filename : `${filename || 'uml_diagram'}.${ext}`;
    const blob = new Blob([source], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = targetName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setSavedSource(source);
    setPendingPreset(null);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify?.(`Сохранён исходник UML: ${targetName}`);
  }, [filename, format, onNotify, source]);

  useEffect(() => {
    if (!open) return;
    const onWindowKeyDown = (ev: KeyboardEvent) => {
      if (isImeComposingEvent(ev)) return;
      if (ev.key === 'F1') {
        ev.preventDefault();
        setRightTab('f1');
        return;
      }
      if (!(ev.ctrlKey || ev.metaKey)) return;
      if (matchesPhysicalKey(ev, 'KeyS', 's') && !ev.altKey && !ev.shiftKey) {
        ev.preventDefault();
        handleDownloadSource();
        return;
      }
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void handleCompile();
        return;
      }
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (matchesPhysicalKey(ev, 'KeyZ', 'z')) {
        ev.preventDefault();
        setHistory((prev) => {
          const next = ev.shiftKey ? redoUmlHistory(prev) : undoUmlHistory(prev);
          if (next !== prev) setRevision((r) => r + 1);
          return next;
        });
      } else if (matchesPhysicalKey(ev, 'KeyY', 'y')) {
        ev.preventDefault();
        setHistory((prev) => {
          const next = redoUmlHistory(prev);
          if (next !== prev) setRevision((r) => r + 1);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [open, handleCompile, handleDownloadSource]);

  const handleKeyDown = useCallback((_ev: React.KeyboardEvent) => {
    // Handled via window keydown listener so Ctrl+S / F1 / Ctrl+Enter work regardless of focus.
  }, []);

  if (!open) return null;

  const engineAvailable = format === 'tikz-uml' ? Boolean(runtimeInfo?.xelatexPresent) : Boolean(runtimeInfo?.plantumlPresent);
  const errorCount = diagnostics.length;
  const presetsForFormat = UML_PRESETS.filter((p) => p.format === format && !p.isNegativeDemo);
  const negativeDemos = UML_PRESETS.filter((p) => p.isNegativeDemo);

  const content = (
    <div
      data-testid="uml-workbench-panel"
      onKeyDown={handleKeyDown}
      className={
        embedMode === 'inline'
          ? 'w-full h-full min-h-0 flex flex-col bg-[var(--tz-window)] text-[var(--tz-text)] overflow-hidden'
          : 'w-[96vw] max-w-[1440px] h-[90vh] flex flex-col rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] shadow-2xl overflow-hidden'
      }
    >
      <header className="shrink-0 px-3 py-2 border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold tracking-wide text-[var(--tz-text)]">Студия UML 2.5</span>
          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[var(--tz-muted)]">
            {filename}
            {isDirty ? ' ●' : ''} · ред. {revision}
          </span>
          {errorCount > 0 ? (
            <button type="button" onClick={() => setRightTab('validation')} className="px-1.5 py-0.5 rounded text-[10px] inline-flex items-center gap-1 border border-[var(--tz-err-border)] text-[var(--tz-err)] bg-[var(--tz-err-bg)]">
              <AlertTriangle className="w-3 h-3" />{errorCount}
            </button>
          ) : (
            <span className="px-1.5 py-0.5 rounded text-[10px] inline-flex items-center gap-1 border border-[var(--tz-ok-border)] text-[var(--tz-ok)] bg-[var(--tz-ok-bg)]">
              <CheckCircle2 className="w-3 h-3" />UML OK
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" data-testid="uml-format-tikz" onClick={() => switchFormatExplicit('tikz-uml')} className={`h-7 px-2 rounded text-[11px] border ${format === 'tikz-uml' ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/15 text-[var(--tz-text)] font-medium' : 'border-[var(--tz-outline)] bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)]'}`}>
            TikZ/UML (.tex · XeLaTeX)
          </button>
          <button type="button" data-testid="uml-format-plantuml" onClick={() => switchFormatExplicit('plantuml')} className={`h-7 px-2 rounded text-[11px] border ${format === 'plantuml' ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/15 text-[var(--tz-text)] font-medium' : 'border-[var(--tz-outline)] bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)]'}`}>
            PlantUML (изолировано)
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          {!engineAvailable && (
            <button type="button" onClick={onOpenDoctor} className="h-7 px-2 inline-flex items-center gap-1 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-[11px]" title="Проверить установленные движки в Докторе среды">
              <Stethoscope className="w-3.5 h-3.5" /><span>Доктор</span>
            </button>
          )}
          {compiling ? (
            <button type="button" onClick={() => void handleCancelBuild()} className="h-7 px-2.5 inline-flex items-center gap-1 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)] text-[11px]">
              <Square className="w-3 h-3" /><span>Отмена</span>
            </button>
          ) : (
            <button type="button" data-testid="uml-build-btn" onClick={() => void handleCompile()} className="h-7 px-2.5 inline-flex items-center gap-1 rounded border border-[var(--tz-accent)] bg-[var(--tz-accent)] text-white text-[11px] hover:opacity-90">
              <Play className="w-3 h-3" /><span>Собрать</span>
            </button>
          )}
          {embedMode === 'modal' && (
            <button type="button" title="Закрыть (Esc)" aria-label="Закрыть студию UML" onClick={onClose} className="h-7 w-7 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      <div className="shrink-0 px-3 py-1.5 border-b border-[var(--tz-outline)]/80 bg-[var(--tz-inset)] flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-[var(--tz-muted)] mr-1">Шаблон:</span>
        {presetsForFormat.map((p) => (
          <button key={p.id} type="button" onClick={() => loadPreset(p)} title={p.descriptionRu} className={`h-6 px-2 rounded border ${activePresetId === p.id ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/15 text-[var(--tz-text)]' : 'border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'}`}>
            {KIND_LABELS_RU[p.kind]}
          </button>
        ))}
        <span className="text-[var(--tz-outline)] mx-1">|</span>
        <select
          aria-label="Негативные примеры валидации UML"
          value={negativeDemos.some((d) => d.id === activePresetId) ? activePresetId : ''}
          onChange={(ev) => { const hit = negativeDemos.find((d) => d.id === ev.target.value); if (hit) loadPreset(hit); }}
          className="h-6 px-1.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[10px] text-[var(--tz-muted)]"
        >
          <option value="">Негативные тесты…</option>
          {negativeDemos.map((d) => <option key={d.id} value={d.id}>{d.titleRu}</option>)}
        </select>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" disabled={!canUndoUmlHistory(history)} onClick={() => { setHistory((p) => undoUmlHistory(p)); setRevision((r) => r + 1); }} title={canUndoUmlHistory(history) ? 'Отменить правку UML (Ctrl+Z)' : 'Нет правок для отмены'} className="h-6 px-1.5 inline-flex items-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] disabled:opacity-40"><Undo2 className="w-3 h-3" /></button>
          <button type="button" disabled={!canRedoUmlHistory(history)} onClick={() => { setHistory((p) => redoUmlHistory(p)); setRevision((r) => r + 1); }} title={canRedoUmlHistory(history) ? 'Повторить правку UML (Ctrl+Shift+Z)' : 'Нет отменённых правок для повтора'} className="h-6 px-1.5 inline-flex items-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] disabled:opacity-40"><Redo2 className="w-3 h-3" /></button>
          <button type="button" onClick={() => setSoftWrap((w) => !w)} title="Переключить перенос длинных строк" className={`h-6 px-1.5 inline-flex items-center rounded border ${softWrap ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/15' : 'border-[var(--tz-outline)] bg-[var(--tz-button)]'}`}><WrapText className="w-3 h-3" /></button>
        </div>
      </div>

      {isDirty && pendingPreset && (
        <div
          role="alert"
          data-testid="uml-preset-dirty-guard"
          className="shrink-0 px-3 py-1.5 border-b border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-[11px] flex flex-wrap items-center justify-between gap-2"
        >
          <span>В UML-файле есть несохранённые правки. Заменить их шаблоном «{pendingPreset.titleRu}»?</span>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => setPendingPreset(null)} className="h-6 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] text-[var(--tz-text)]">Отмена</button>
            <button type="button" onClick={() => applyPresetNow(pendingPreset)} className="h-6 px-2 rounded border border-[var(--tz-warn-border)] bg-amber-600 text-white font-medium">Заменить</button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <section className="w-[36%] min-w-[280px] flex flex-col border-r border-[var(--tz-outline)] min-h-0">
          <WorkbenchCodeEditor
            textareaRef={textareaRef} gutterRef={gutterRef} lineNumbers={lineNumbers}
            value={source} fontSizePt={fontSizePt} softWrap={softWrap}
            ariaLabel={`Исходный код UML (${format})`}
            onChange={(next, caret) => { commitSource(next, 'Правка кода'); setCaretLineCol(getLineColAtOffset(next, caret)); }}
            onCaretMove={(caret, val) => setCaretLineCol(getLineColAtOffset(val, caret))}
          />
          <div className="shrink-0 px-2 py-1 border-t border-[var(--tz-outline)]/70 bg-[var(--tz-panel)] text-[10px] font-mono text-[var(--tz-muted)] flex items-center justify-between">
            <span>Стр {caretLineCol.line}, Кол {caretLineCol.col}</span>
            <span>{model.elements.length} эл. · {model.relations.length} связей</span>
          </div>
        </section>

        <section className="flex-1 min-w-[300px] flex flex-col border-r border-[var(--tz-outline)] min-h-0 bg-[var(--tz-inset)]">
          <div className="shrink-0 px-2 py-1 border-b border-[var(--tz-outline)]/70 bg-[var(--tz-panel)] flex items-center justify-between gap-2 text-[10px]">
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setPreviewMode('structure')} className={`h-6 px-2 rounded border ${previewMode === 'structure' ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/15 text-[var(--tz-text)]' : 'border-[var(--tz-outline)] text-[var(--tz-muted)]'}`}>Структура SVG</button>
              <button type="button" onClick={() => setPreviewMode('compiled')} className={`h-6 px-2 rounded border ${previewMode === 'compiled' ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/15 text-[var(--tz-text)]' : 'border-[var(--tz-outline)] text-[var(--tz-muted)]'}`}>{format === 'tikz-uml' ? 'Эталон PDF/PNG' : 'PlantUML SVG'}</button>
              {isStale && <span className="px-1.5 py-0.5 rounded bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] border border-[var(--tz-warn-border)]">Устарело</span>}
            </div>
            <div className="flex items-center gap-1">
              {format === 'tikz-uml' ? (
                <WorkbenchExportButtons
                  disabled={!builtPdfBase64 || isStale}
                  reasonRu={!builtPdfBase64 ? 'Сначала соберите документ через XeLaTeX' : isStale ? 'Код изменён — пересоберите перед экспортом' : 'Экспорт актуального артефакта'}
                  testIdPrefix="uml"
                  onExport={(fmt) => void handleExport(fmt)}
                />
              ) : (
                <button
                  type="button"
                  disabled={!builtSvgMarkup || isStale}
                  title={
                    !builtSvgMarkup
                      ? 'Сначала соберите диаграмму PlantUML'
                      : isStale
                        ? 'Код изменён — пересоберите диаграмму перед экспортом SVG'
                        : 'Сохранить актуальную диаграмму PlantUML в SVG'
                  }
                  onClick={handleDownloadPlantUmlSvg}
                  className="h-6 px-1.5 inline-flex items-center gap-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] disabled:opacity-40 text-[10px] font-mono"
                >
                  <Download className="w-2.5 h-2.5" />SVG
                </button>
              )}
            </div>
          </div>

          {previewMode === 'structure' ? (
            <StructureSvgPreview
              model={model} selectedId={selectedElement?.id ?? null}
              onSelectElement={(el) => { setSelectedElementId(el.id); setRightTab('inspector'); jumpToLine(el.line); }}
            />
          ) : (
            <div className="flex-1 min-h-0 overflow-auto p-4 flex flex-col items-center justify-center gap-3">
              {compiling && <div className="inline-flex items-center gap-2 text-xs text-[var(--tz-muted)]"><RefreshCw className="w-4 h-4 animate-spin" />Компиляция {format === 'tikz-uml' ? 'XeLaTeX' : 'PlantUML SANDBOX'}…</div>}
              {compileErrorRu && (
                <div className="max-w-md p-3 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-xs text-[var(--tz-text)] flex gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-[var(--tz-err)] mt-0.5" /><span>{compileErrorRu}</span>
                </div>
              )}
              {!compiling && builtPngUrl && format === 'tikz-uml' && <img src={builtPngUrl} alt="Скомпилированный предпросмотр UML (XeLaTeX)" className="max-w-full max-h-full rounded border border-[var(--tz-outline)] bg-[var(--tz-canvas-sheet)] shadow" />}
              {!compiling && builtSvgUrl && format === 'plantuml' && <img src={builtSvgUrl} alt="Скомпилированный предпросмотр PlantUML SANDBOX" className="max-w-full max-h-full rounded border border-[var(--tz-outline)] bg-[var(--tz-canvas-sheet)] shadow" />}
              {!compiling && !compileErrorRu && !builtPngUrl && !builtSvgUrl && <div className="text-xs text-[var(--tz-muted)] text-center">Нажмите «Собрать» (Ctrl+Enter) для получения эталонного рендера движка.</div>}
            </div>
          )}

          <div className="shrink-0 px-2 py-1 border-t border-[var(--tz-outline)]/70 bg-[var(--tz-panel)] text-[10px] text-[var(--tz-muted)] flex items-center justify-between">
            <span>Движок: {engineLabelRu}</span>
            <span>{renderMs > 0 ? `${renderMs} мс` : 'Локально (offline)'}</span>
          </div>
        </section>

        <aside className="w-[310px] shrink-0 flex flex-col min-h-0 bg-[var(--tz-panel)]">
          <div className="shrink-0 flex border-b border-[var(--tz-outline)] text-[11px]">
            {([['inspector', 'Инспектор'], ['validation', `Валидация${errorCount > 0 ? ` (${errorCount})` : ''}`], ['f1', `F1 (${UML_F1_CATALOG.length})`]] as Array<[RightTab, string]>).map(([tab, label]) => (
              <button key={tab} type="button" onClick={() => setRightTab(tab)} className={`flex-1 py-1.5 px-2 border-b-2 ${rightTab === tab ? 'border-[var(--tz-accent)] text-[var(--tz-text)] font-medium bg-[var(--tz-window)]' : 'border-transparent text-[var(--tz-muted)] hover:text-[var(--tz-text)]'}`}>{label}</button>
            ))}
          </div>
          <div className="flex-1 min-h-0 overflow-auto p-2.5 space-y-3 text-xs">
            {rightTab === 'inspector' && (
              <>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[var(--tz-muted)] mb-1">Элементы ({model.elements.length})</div>
                  <div className="max-h-32 overflow-auto space-y-1">
                    {model.elements.map((el) => (
                      <button key={`${el.id}-${el.line}`} type="button" onClick={() => { setSelectedElementId(el.id); jumpToLine(el.line); }} className={`w-full text-left px-2 py-1 rounded border text-[11px] flex items-center justify-between ${selectedElement?.id === el.id ? 'border-[var(--tz-accent)] bg-[var(--tz-accent)]/15' : 'border-[var(--tz-outline)]/60 bg-[var(--tz-inset)]'}`}>
                        <span className="truncate font-mono">{el.name}</span>
                        <span className="text-[10.5px] text-[var(--tz-muted)] ml-1 shrink-0">{el.kind} · L{el.line}</span>
                      </button>
                    ))}
                  </div>
                </div>
                {selectedElement && (
                  <div className="p-2 rounded border border-[var(--tz-outline)]/70 bg-[var(--tz-inset)] space-y-2">
                    <div className="text-[10px] font-semibold text-[var(--tz-muted)]">Переименование элемента</div>
                    <div className="flex gap-1">
                      <input type="text" value={renameTarget} onChange={(e) => setRenameTarget(e.target.value)} aria-label="Новое имя элемента UML" className="flex-1 min-w-0 h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]" />
                      <button type="button" onClick={() => applyPatchFeedback(renameUmlElementInSource(source, format, selectedElement.name, renameTarget), renameTarget.trim())} className="h-7 px-2 rounded border border-[var(--tz-accent)] bg-[var(--tz-accent)]/15 text-[11px] hover:bg-[var(--tz-accent)]/25">Применить</button>
                    </div>
                  </div>
                )}
                {selectedElement && (
                  <div className="p-2 rounded border border-[var(--tz-outline)]/70 bg-[var(--tz-inset)] space-y-2">
                    <div className="text-[10px] font-semibold text-[var(--tz-muted)]">Добавить член в «{selectedElement.name}»</div>
                    <div className="flex gap-1">
                      <select value={memberKind} onChange={(e) => setMemberKind(e.target.value as 'attribute' | 'operation')} aria-label="Тип члена класса" className="flex-1 h-7 px-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[11px]">
                        <option value="attribute">Атрибут</option><option value="operation">Операция</option>
                      </select>
                      <select value={memberVisibility} onChange={(e) => setMemberVisibility(e.target.value as '+' | '-' | '#')} aria-label="Видимость" className="w-14 h-7 px-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]">
                        <option value="+">+</option><option value="-">-</option><option value="#">#</option>
                      </select>
                    </div>
                    <div className="flex gap-1">
                      <input type="text" value={memberSignature} onChange={(e) => setMemberSignature(e.target.value)} aria-label="Сигнатура члена класса" className="flex-1 min-w-0 h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]" />
                      <button type="button" onClick={() => applyPatchFeedback(insertUmlMemberInClass(source, format, selectedElement.name, memberKind, memberVisibility, memberSignature))} className="h-7 px-2 inline-flex items-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]" title="Вставить"><Plus className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                )}
                <div className="p-2 rounded border border-[var(--tz-outline)]/70 bg-[var(--tz-inset)] space-y-2">
                  <div className="text-[10px] font-semibold text-[var(--tz-muted)]">Добавить отношение</div>
                  <select value={relKind} onChange={(e) => setRelKind(e.target.value as UmlRelationKind)} aria-label="Тип отношения UML" className="w-full h-7 px-1.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[11px]">
                    {RELATION_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.labelRu}</option>)}
                  </select>
                  <div className="grid grid-cols-2 gap-1">
                    <input type="text" placeholder="Откуда" value={relFrom} onChange={(e) => setRelFrom(e.target.value)} className="h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]" />
                    <input type="text" placeholder="Куда" value={relTo} onChange={(e) => setRelTo(e.target.value)} className="h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]" />
                  </div>
                  <div className="flex gap-1">
                    <input type="text" placeholder="Подпись / кратность" value={relLabel} onChange={(e) => setRelLabel(e.target.value)} className="flex-1 min-w-0 h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]" />
                    <button type="button" onClick={() => applyPatchFeedback(insertUmlRelationInSource(source, format, relKind, relFrom, relTo, relLabel))} className="h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[11px]">Добавить</button>
                  </div>
                </div>
                {patchFeedback && (
                  <div className={`p-2 rounded border text-[11px] ${patchFeedback.ok ? 'border-[var(--tz-ok-border)] bg-[var(--tz-ok-bg)] text-[var(--tz-text)]' : 'border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)]'}`}>
                    {patchFeedback.text}
                  </div>
                )}
              </>
            )}
            {rightTab === 'validation' && (
              <div className="space-y-2">
                {diagnostics.length === 0 ? (
                  <div className="p-3 rounded border border-[var(--tz-ok-border)] bg-[var(--tz-ok-bg)] text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[var(--tz-ok)] shrink-0" /><span>Семантических ошибок UML 2.5 не найдено.</span>
                  </div>
                ) : diagnostics.map((d, idx) => (
                  <button key={`${d.code}-${d.line}-${idx}`} type="button" onClick={() => jumpToLine(d.line)} className="w-full text-left p-2 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] hover:opacity-90 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono"><span className="font-semibold text-[var(--tz-err)]">{d.code}</span><span className="text-[var(--tz-muted)]">Стр {d.line}</span></div>
                    <div className="text-[11px] text-[var(--tz-text)]">{d.messageRu}</div>
                  </button>
                ))}
              </div>
            )}
            {rightTab === 'f1' && (
              <div className="space-y-2">
                <input type="search" placeholder="Поиск по 14 карточкам F1…" value={f1Query} onChange={(e) => setF1Query(e.target.value)} className="w-full h-7 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[11px]" />
                {filteredF1.map((card) => (
                  <article key={card.id} className="p-2 rounded border border-[var(--tz-outline)]/70 bg-[var(--tz-inset)] space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-[11px] text-[var(--tz-text)]"><BookOpen className="w-3 h-3 text-[var(--tz-link)] shrink-0" /><span>{card.titleRu}</span></div>
                    <code className="block px-1.5 py-0.5 rounded bg-[var(--tz-panel)] text-[10.5px] font-mono text-[var(--tz-link)] break-all">{card.syntax}</code>
                    <p className="text-[10.5px] text-[var(--tz-muted)]">{card.summaryRu}</p>
                    <p className="text-[10px] text-[var(--tz-text)]/90">{card.detailsRu}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );

  if (embedMode === 'inline') return content;
  return (
    <div role="dialog" aria-modal="true" aria-label="Студия UML 2.5" data-testid="uml-workbench-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <div ref={modalPanelRef} tabIndex={-1} className="outline-none">{content}</div>
    </div>
  );
};
