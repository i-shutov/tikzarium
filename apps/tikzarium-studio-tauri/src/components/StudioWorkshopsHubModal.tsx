import React, { useMemo, useRef, useState } from 'react';
import { isImeComposingEvent } from './StudioModalShell';
import {
  X,
  Search,
  Star,
  Shapes,
  Cpu,
  TrendingUp,
  GitCompareArrows,
  ExternalLink,
  Package,
  Check,
  Plus,
  BookOpen,
  LineChart,
  Atom,
  SlidersHorizontal,
} from 'lucide-react';
import type { RevisionEntryInfo } from './PublicationAndHistoryModals';
import {
  WORKSHOP_CATALOG_ITEMS,
  calibratePrimitivesByTwoPointsInSource,
  computeBooleanContourInSource,
  computeSampleStatistics,
  computeVisualPrimitiveDiff,
  constructCircleTangentsInSource,
  detectRepeatedMagicNumbers,
  extractTikzsetStylesFromPreamble,
  insertElectricalCircuitElementIntoSource,
  insertGostFlowchartAutoLayoutIntoSource,
  insertLeastSquaresFitIntoSource,
  insertMechanicsBeamWithDiagramsIntoSource,
  insertOpticalBenchRayTraceIntoSource,
  insertParametricEllipseIntoSource,
  insertScientificGanttChartIntoSource,
  insertStatisticalPlotIntoSource,
  insertThreePointArcIntoSource,
  parameterizeMagicNumberIntoPreamble,
  revertSinglePrimitiveFromRevision,
  upsertQuickTikzsetStyleInPreamble,
} from '../domain/workspaceAndEngineeringStageBundle';
import type {
  BooleanOpKind,
  CircuitElementKind,
  RegressionModelKind,
  WorkshopCategoryId,
  WorkshopTargetId,
} from '../domain/workspaceAndEngineeringStageBundle';

import {
  ATOMIC_FIGURE_PROFILES,
  AVAILABLE_PREAMBLE_PACKAGES,
  AVAILABLE_TIKZ_LIBRARIES,
  togglePackageInPreamble,
  toggleTikzLibraryInPreamble,
} from '../domain/atomicFigureProfile';
import type { AtomicFigureProfileId } from '../domain/atomicFigureProfile';
import { inspectPreambleConnections, parseDimensionToCm } from '../domain/tikzEngine';
import {
  TIKZ_EXTENSION_PACKAGES,
  buildTikzExtensionBundle,
  ensureExtensionPreambleRequirements,
  insertTikzExtensionIntoSource,
} from '../domain/tikzExtensionsSuite';
import type {
  CanvasPrimitiveSeed,
  TikzExtensionId,
} from '../domain/tikzExtensionsSuite';
import {
  resolveManualAnchorForExtension,
  resolveManualDocumentMeta,
} from '../domain/pdfManualAnchors';
import { ROADMAP_STAGE_META } from '../domain/packageCanvasSemantics';
import type { RoadmapStageId } from '../domain/packageCanvasSemantics';

export type StudioHubTabId =
  | 'extensions'
  | 'catalog'
  | 'geometry'
  | 'engineering'
  | 'stats'
  | 'preamble-diff'
  | 'libraries';

type SidebarSectionId =
  | 'favorites'
  | 'plots-3d'
  | 'ext-engineering'
  | 'phys-chem'
  | 'geometry-math'
  | 'engineering-contours'
  | 'preamble-diff'
  | 'libraries'
  | 'stats';

interface StudioWorkshopsHubModalProps {
  isOpen: boolean;
  initialTab?: StudioHubTabId;
  initialExtensionId?: TikzExtensionId;
  devtoolsEnabled?: boolean;
  onClose: () => void;
  source: string;
  selectedPrimitiveIds: number[];
  revisions: RevisionEntryInfo[];
  pinnedIds: WorkshopTargetId[];
  onTogglePinWorkshop: (id: WorkshopTargetId) => void;
  onLaunchLegacyWorkshop: (id: WorkshopTargetId) => void;
  onApplyNewSource: (
    nextSource: string,
    summaryRu: string,
    selectIds?: number[]
  ) => void;
  onTogglePackageInPreamble?: (pkg: string) => void;
  figureProfileId?: AtomicFigureProfileId;
  onOpenManualAnchor?: (anchorId: string) => void;
}

const CATEGORY_LABELS: { id: WorkshopCategoryId; labelRu: string; stage: RoadmapStageId }[] = [
  { id: 'all', labelRu: 'Все научные модули', stage: 'ST-SCI' },
  { id: 'geometry-cad', labelRu: 'Геометрия', stage: 'ST-SCI' },
  { id: 'domain-engineering', labelRu: 'Инженерия', stage: 'ST-ENG' },
  { id: 'code-refactor', labelRu: 'Код и Преамбула', stage: 'ST-SCI' },
  { id: 'project-audit', labelRu: 'Аудит и Проект', stage: 'ST-SCI' },
  { id: 'plots-stats', labelRu: 'Статистика', stage: 'ST-DATA' },
];

const VISUAL_CAPABLE_PACKAGES = new Set(['tikz', 'pgfplots', 'circuitikz', 'chemfig']);
const VISUAL_CAPABLE_LIBRARIES = new Set([
  'arrows.meta',
  'calc',
  'patterns',
  'decorations.pathreplacing',
  'decorations.pathmorphing',
  'automata',
  'optics',
]);

function capabilityBadgeRu(isVisual: boolean): string {
  return isVisual ? 'Визуальные ручки + код' : 'Только в коде TeX';
}

function resolveSectionForExtension(extId: TikzExtensionId): SidebarSectionId {
  switch (extId) {
    case 'pgfplots':
    case 'tikz-3dplot':
      return 'plots-3d';
    case 'circuitikz':
    case 'tikz-timing':
    case 'pgfgantt':
    case 'tikz-dimline':
      return 'ext-engineering';
    case 'chemfig':
    case 'modiagram':
    case 'quantikz':
    case 'tikz-optics':
    case 'siunitx':
    case 'physics':
      return 'phys-chem';
    case 'tikz-cd':
    case 'forest':
    case 'tkz-euclide':
    case 'pgf-core-suites':
    case 'mathtools':
      return 'geometry-math';
  }
}

function resolveInitialSection(
  tab: StudioHubTabId,
  extId: TikzExtensionId,
  devtoolsEnabled: boolean
): SidebarSectionId {
  if (tab === 'catalog') return 'favorites';
  if (tab === 'geometry') return 'geometry-math';
  if (tab === 'engineering') return 'engineering-contours';
  if (tab === 'preamble-diff') return 'preamble-diff';
  if (tab === 'libraries') return 'libraries';
  if (tab === 'stats') return devtoolsEnabled ? 'stats' : 'plots-3d';
  return resolveSectionForExtension(extId);
}

const EXT_STROKE_HEX: Record<string, string> = {
  black: 'var(--tz-text)',
  'blue!75!black': '#38bdf8',
  'red!75!black': '#fb7185',
  'teal!80!black': '#2dd4bf',
  'orange!85!black': '#fbbf24',
  'violet!80!black': '#a78bfa',
  'blue!8': '#38bdf8',
  'emerald!10': '#2dd4bf',
  'amber!14': '#fbbf24',
};

const MiniCanvasBundlePreview: React.FC<{ seeds: CanvasPrimitiveSeed[] }> = ({ seeds }) => {
  const toSvgX = (cmRaw: string | undefined) => {
    const cm = parseDimensionToCm(cmRaw ?? '1cm') ?? 1;
    return 18 + cm * 42;
  };
  const toSvgY = (cmRaw: string | undefined) => {
    const cm = parseDimensionToCm(cmRaw ?? '1cm') ?? 1;
    return 162 - cm * 40;
  };

  return (
    <svg
      viewBox="0 0 260 176"
      className="w-full h-32 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)]"
      role="img"
      aria-label="Предпросмотр синхронного эскиза пакета расширения"
    >
      <defs>
        <marker
          id="ext-preview-arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#38bdf8" />
        </marker>
      </defs>
      {[36, 76, 116, 156, 196, 236].map((gx) => (
        <line
          key={`gx-${gx}`}
          x1={gx}
          y1={8}
          x2={gx}
          y2={168}
          stroke="currentColor"
          strokeOpacity="0.08"
          strokeWidth="1"
        />
      ))}
      {[28, 68, 108, 148].map((gy) => (
        <line
          key={`gy-${gy}`}
          x1={8}
          y1={gy}
          x2={252}
          y2={gy}
          stroke="currentColor"
          strokeOpacity="0.08"
          strokeWidth="1"
        />
      ))}

      {seeds.map((s, idx) => {
        const stroke = EXT_STROKE_HEX[s.values.stroke_color ?? 'black'] ?? 'var(--tz-text)';
        const dash = s.values.line_style === 'dashed' ? '4 3' : undefined;
        const sw =
          s.values.stroke_width === 'very thick'
            ? 2.4
            : s.values.stroke_width === 'thick'
              ? 1.8
              : 1.3;

        if (s.tool === 'line' || s.tool === 'arrow') {
          return (
            <line
              key={idx}
              x1={toSvgX(s.values.start_x)}
              y1={toSvgY(s.values.start_y)}
              x2={toSvgX(s.values.end_x)}
              y2={toSvgY(s.values.end_y)}
              stroke={stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
              markerEnd={s.tool === 'arrow' ? 'url(#ext-preview-arrow)' : undefined}
            />
          );
        }
        if (s.tool === 'rectangle') {
          const x1 = toSvgX(s.values.start_x);
          const y1 = toSvgY(s.values.start_y);
          const x2 = toSvgX(s.values.end_x);
          const y2 = toSvgY(s.values.end_y);
          const fill = s.values.fill_color
            ? EXT_STROKE_HEX[s.values.fill_color] ?? 'none'
            : 'none';
          return (
            <rect
              key={idx}
              x={Math.min(x1, x2)}
              y={Math.min(y1, y2)}
              width={Math.max(2, Math.abs(x2 - x1))}
              height={Math.max(2, Math.abs(y2 - y1))}
              stroke={stroke}
              strokeWidth={sw}
              fill={fill}
              fillOpacity={s.values.opacity ? Number(s.values.opacity) : fill === 'none' ? 0 : 0.2}
              rx="2"
            />
          );
        }
        if (s.tool === 'circle') {
          const cx = toSvgX(s.values.center_x);
          const cy = toSvgY(s.values.center_y);
          const rCm = parseDimensionToCm(s.values.radius ?? '0.35cm') ?? 0.35;
          const fill = s.values.fill_color
            ? EXT_STROKE_HEX[s.values.fill_color] ?? 'none'
            : 'none';
          return (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r={Math.max(3, rCm * 40)}
              stroke={stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
              fill={fill}
              fillOpacity={fill === 'none' ? 0 : 0.4}
            />
          );
        }
        if (s.tool === 'cubic') {
          const d = `M ${toSvgX(s.values.start_x)} ${toSvgY(s.values.start_y)} C ${toSvgX(
            s.values.control1_x
          )} ${toSvgY(s.values.control1_y)}, ${toSvgX(s.values.control2_x)} ${toSvgY(
            s.values.control2_y
          )}, ${toSvgX(s.values.end_x)} ${toSvgY(s.values.end_y)}`;
          return <path key={idx} d={d} stroke={stroke} strokeWidth={sw} fill="none" />;
        }
        if (s.tool === 'node') {
          const rawTxt = (s.values.content ?? '').replace(/\\[a-zA-Z]+/g, '').replace(/[{}]/g, '');
          return (
            <text
              key={idx}
              x={toSvgX(s.values.x)}
              y={toSvgY(s.values.y) + 3}
              textAnchor="middle"
              fontSize="10"
              fill="#f8fafc"
              className="font-mono"
            >
              {rawTxt.slice(0, 12) || 'node'}
            </text>
          );
        }
        return null;
      })}
    </svg>
  );
};

export const StudioWorkshopsHubModal: React.FC<StudioWorkshopsHubModalProps> = ({
  isOpen,
  initialTab = 'extensions',
  initialExtensionId,
  devtoolsEnabled = false,
  onClose,
  source,
  selectedPrimitiveIds,
  revisions,
  pinnedIds,
  onTogglePinWorkshop,
  onLaunchLegacyWorkshop,
  onApplyNewSource,
  onTogglePackageInPreamble,
  figureProfileId = 'core-geometry',
  onOpenManualAnchor,
}) => {
  const safeInitialExtId: TikzExtensionId =
    initialExtensionId && (devtoolsEnabled || initialExtensionId !== 'pgfgantt')
      ? initialExtensionId
      : 'pgfplots';

  const [activeSection, setActiveSection] = useState<SidebarSectionId>(() =>
    resolveInitialSection(initialTab, safeInitialExtId, devtoolsEnabled)
  );
  const [geometrySubView, setGeometrySubView] = useState<'packages' | 'canvas-2d'>(
    initialTab === 'geometry' ? 'canvas-2d' : 'packages'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<WorkshopCategoryId | 'profile'>('profile');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Extension Package Studio state
  const [selectedExtId, setSelectedExtId] = useState<TikzExtensionId>(safeInitialExtId);
  const [selectedPresetByExt, setSelectedPresetByExt] = useState<Record<string, string>>({});
  const [extParamsByExt, setExtParamsByExt] = useState<Record<string, Record<string, string>>>({});
  const [extOrigin, setExtOrigin] = useState({ x: '1.00', y: '0.90' });

  const preambleInspection = useMemo(() => inspectPreambleConnections(source), [source]);
  const loadedPkgSet = useMemo(
    () => new Set(preambleInspection.packages.map((p) => p.name)),
    [preambleInspection.packages]
  );
  const loadedLibSet = useMemo(
    () => new Set(preambleInspection.tikzLibraries.map((l) => l.name)),
    [preambleInspection.tikzLibraries]
  );

  // Strict SCIENCE_FIRST_DATA_LAST filtering
  const visibleExtensions = useMemo(
    () =>
      TIKZ_EXTENSION_PACKAGES.filter(
        (pkg) => devtoolsEnabled || pkg.id !== 'pgfgantt'
      ),
    [devtoolsEnabled]
  );

  const visibleCatalogCategories = useMemo(
    () => CATEGORY_LABELS.filter((cat) => devtoolsEnabled || cat.stage !== 'ST-DATA'),
    [devtoolsEnabled]
  );

  const visibleCatalogItems = useMemo(
    () =>
      WORKSHOP_CATALOG_ITEMS.filter(
        (item) => devtoolsEnabled || (item.category !== 'plots-stats' && item.id !== 'hub-stats')
      ),
    [devtoolsEnabled]
  );

  const visiblePreamblePackages = useMemo(
    () =>
      AVAILABLE_PREAMBLE_PACKAGES.filter(
        (pkg) => devtoolsEnabled || pkg.name !== 'pgfgantt'
      ),
    [devtoolsEnabled]
  );

  const sectionExtensions = useMemo(() => {
    const domainMap: Partial<Record<SidebarSectionId, string>> = {
      'plots-3d': 'plots-3d',
      'ext-engineering': 'engineering',
      'phys-chem': 'phys-chem',
      'geometry-math': 'math-cs',
    };
    const domainGroup = domainMap[activeSection];
    if (!domainGroup) return visibleExtensions;
    return visibleExtensions.filter((pkg) => pkg.domainGroup === domainGroup);
  }, [activeSection, visibleExtensions]);

  const activeExtSpec = useMemo(() => {
    const exact = visibleExtensions.find((p) => p.id === selectedExtId);
    if (
      exact &&
      (sectionExtensions.length === 0 || sectionExtensions.some((p) => p.id === exact.id))
    ) {
      return exact;
    }
    return sectionExtensions[0] ?? visibleExtensions[0];
  }, [sectionExtensions, selectedExtId, visibleExtensions]);

  const activePresetId =
    selectedPresetByExt[activeExtSpec.id] ?? activeExtSpec.presets[0].id;

  const activeExtParams = useMemo(() => {
    const defaults = Object.fromEntries(
      activeExtSpec.paramFields.map((f) => [f.key, f.defaultValue])
    );
    return { ...defaults, ...(extParamsByExt[activeExtSpec.id] ?? {}) };
  }, [activeExtSpec, extParamsByExt]);

  const liveExtensionBundle = useMemo(
    () =>
      buildTikzExtensionBundle({
        extensionId: activeExtSpec.id,
        presetId: activePresetId,
        outputMode: 'native-tex',
        originXCm: Number(extOrigin.x) || 1.0,
        originYCm: Number(extOrigin.y) || 0.9,
        params: activeExtParams,
      }),
    [activeExtParams, activeExtSpec.id, activePresetId, extOrigin.x, extOrigin.y]
  );

  const activeProfileSpec = useMemo(
    () =>
      ATOMIC_FIGURE_PROFILES.find((p) => p.id === figureProfileId) ??
      ATOMIC_FIGURE_PROFILES[0],
    [figureProfileId]
  );

  // Sync open state, initial tab/extension, and Escape key handling
  React.useEffect(() => {
    if (!isOpen) return;
    const nextExtId: TikzExtensionId =
      initialExtensionId && (devtoolsEnabled || initialExtensionId !== 'pgfgantt')
        ? initialExtensionId
        : initialTab === 'extensions'
          ? 'pgfplots'
          : 'circuitikz';

    if (initialExtensionId && (devtoolsEnabled || initialExtensionId !== 'pgfgantt')) {
      setSelectedExtId(initialExtensionId);
      setActiveSection(resolveSectionForExtension(initialExtensionId));
      setGeometrySubView('packages');
    } else {
      setActiveSection(resolveInitialSection(initialTab, nextExtId, devtoolsEnabled));
      setGeometrySubView(initialTab === 'geometry' ? 'canvas-2d' : 'packages');
      if (initialTab === 'extensions') {
        setSelectedExtId('pgfplots');
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isImeComposingEvent(e)) return;
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [devtoolsEnabled, initialExtensionId, initialTab, isOpen, onClose]);

  // 2D Booleans, Arcs/Ellipses, Tangents & 2-Point Calibration state
  const [boolReplaceOriginals, setBoolReplaceOriginals] = useState(false);
  const [boolHatch, setBoolHatch] = useState<string>('');
  const [tangentKind, setTangentKind] = useState<'outer' | 'inner' | 'both'>('outer');
  const [arcPts, setArcPts] = useState({
    x1: '1.10',
    y1: '1.60',
    xm: '2.40',
    ym: '2.85',
    x2: '3.70',
    y2: '1.60',
  });
  const [ellipseCfg, setEllipseCfg] = useState({
    cx: '3.10',
    cy: '1.90',
    rx: '1.35',
    ry: '0.75',
    rot: '25',
  });
  const [calCfg, setCalCfg] = useState({
    x1: '1.00',
    y1: '1.00',
    x2: '3.00',
    y2: '1.00',
    targetCm: '4.00',
    selectedOnly: false,
  });

  // Engineering Contours state
  const [circuitKind, setCircuitKind] = useState<CircuitElementKind>('resistor-gost');
  const [circuitLabel, setCircuitLabel] = useState('\\qty{4.7}{\\kilo\\ohm}');
  const [circuitOrigin, setCircuitOrigin] = useState({ x: '1.40', y: '2.10' });

  const [opticsCfg, setOpticsCfg] = useState({
    focalCm: '1.05',
    objDistCm: '1.85',
    objHeightCm: '0.75',
  });

  const [beamCfg, setBeamCfg] = useState<{
    supportKind: 'simply-supported' | 'cantilever';
    spanM: string;
    pointKn: string;
    distKnM: string;
  }>({
    supportKind: 'simply-supported',
    spanM: '4.0',
    pointKn: '12',
    distKnM: '3.5',
  });

  const [flowDsl, setFlowDsl] = useState(
    'Начало -> Ввод сетки -> Расчёт МКЭ -> Сходимость? -> Вывод полей'
  );
  const [flowDir, setFlowDir] = useState<'horizontal' | 'vertical'>('horizontal');
  const [ganttText, setGanttText] = useState(
    'Аналитика и модель;1;2\nЧисленный расчёт;2;4\nВерификация стенда;3;6\nРукопись статьи;5;7'
  );

  // ST-DATA (hidden when !devtoolsEnabled)
  const [olsData, setOlsData] = useState(
    '1.0  1.18\n2.0  2.05\n3.0  2.88\n4.0  3.92\n5.0  4.76\n6.0  5.71'
  );
  const [olsModel, setOlsModel] = useState<RegressionModelKind>('linear');
  const [sampleRaw, setSampleRaw] = useState(
    '12.4, 13.8, 14.2, 14.9, 15.1, 15.6, 16.0, 16.5, 17.2, 23.4'
  );

  // Preamble \tikzset, Magic Numbers & Selective Visual Diff state
  const [styleName, setStyleName] = useState('sensorNode');
  const [styleDef, setStyleDef] = useState('thick,draw=blue!75!black,fill=blue!8,rounded corners=3pt');
  const [customMacroNames, setCustomMacroNames] = useState<Record<string, string>>({});
  const [compareRevIdx, setCompareRevIdx] = useState<number>(0);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleCatalogItems.filter((item) => {
      if (!q && categoryFilter === 'profile') {
        if (
          activeProfileSpec.primaryWorkshopCategory === 'all' ||
          (!devtoolsEnabled && activeProfileSpec.primaryWorkshopCategory === 'plots-stats')
        ) {
          return true;
        }
        return (
          item.category === activeProfileSpec.primaryWorkshopCategory ||
          item.category === 'code-refactor' ||
          pinnedIds.includes(item.id)
        );
      }
      if (categoryFilter !== 'all' && categoryFilter !== 'profile' && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.titleRu.toLowerCase().includes(q) ||
        item.subtitleRu.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.shortPinLabelRu.toLowerCase().includes(q)
      );
    });
  }, [
    activeProfileSpec.primaryWorkshopCategory,
    categoryFilter,
    devtoolsEnabled,
    pinnedIds,
    searchQuery,
    visibleCatalogItems,
  ]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;

    const extensions = visibleExtensions.filter(
      (pkg) =>
        pkg.packageName.toLowerCase().includes(q) ||
        pkg.displayTitleRu.toLowerCase().includes(q) ||
        pkg.summaryRu.toLowerCase().includes(q) ||
        pkg.companionPackages.some((c) => c.toLowerCase().includes(q)) ||
        pkg.presets.some((pr) => pr.titleRu.toLowerCase().includes(q))
    );

    const workshops = visibleCatalogItems.filter(
      (item) =>
        item.titleRu.toLowerCase().includes(q) ||
        item.subtitleRu.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.shortPinLabelRu.toLowerCase().includes(q)
    );

    const packages = visiblePreamblePackages.filter(
      (pkg) => pkg.name.toLowerCase().includes(q) || pkg.titleRu.toLowerCase().includes(q)
    );

    const libraries = AVAILABLE_TIKZ_LIBRARIES.filter(
      (lib) => lib.name.toLowerCase().includes(q) || lib.titleRu.toLowerCase().includes(q)
    );

    return { extensions, workshops, packages, libraries };
  }, [searchQuery, visibleCatalogItems, visibleExtensions, visiblePreamblePackages]);

  const preambleStyles = useMemo(
    () => extractTikzsetStylesFromPreamble(source),
    [source]
  );

  const magicCandidates = useMemo(
    () => detectRepeatedMagicNumbers(source, selectedPrimitiveIds),
    [selectedPrimitiveIds, source]
  );

  const statsPreview = useMemo(() => computeSampleStatistics(sampleRaw), [sampleRaw]);

  const pastRevisions = useMemo(
    () => revisions.slice(0, Math.max(0, revisions.length - 1)).reverse(),
    [revisions]
  );
  const selectedPastRevision = pastRevisions[compareRevIdx] ?? pastRevisions[0] ?? null;

  const visualDiff = useMemo(() => {
    if (!selectedPastRevision) return null;
    return computeVisualPrimitiveDiff(selectedPastRevision.source, source);
  }, [selectedPastRevision, source]);

  if (!isOpen) return null;

  const sidebarItems: {
    id: SidebarSectionId;
    labelRu: string;
    icon: React.ComponentType<{ className?: string }>;
    testId: string;
  }[] = [
    { id: 'favorites', labelRu: '★ Избранное', icon: Star, testId: 'hub-tab-catalog' },
    { id: 'plots-3d', labelRu: 'Графики и 3D (PGFPlots)', icon: LineChart, testId: 'hub-tab-extensions' },
    { id: 'ext-engineering', labelRu: 'Электросхемы и логика', icon: Cpu, testId: 'hub-sec-ext-engineering' },
    { id: 'phys-chem', labelRu: 'Оптика, физика и химия', icon: Atom, testId: 'hub-sec-phys-chem' },
    { id: 'geometry-math', labelRu: 'Геометрия, графы и деревья', icon: Shapes, testId: 'hub-tab-geometry' },
    { id: 'engineering-contours', labelRu: 'Инженерные контуры', icon: SlidersHorizontal, testId: 'hub-tab-engineering' },
    { id: 'preamble-diff', labelRu: 'Макросы и Diff', icon: GitCompareArrows, testId: 'hub-tab-preamble-diff' },
    { id: 'libraries', labelRu: 'Пакеты и библиотеки (\\usetikzlibrary)', icon: Package, testId: 'hub-tab-libraries' },
    ...(devtoolsEnabled
      ? [{ id: 'stats' as const, labelRu: 'МНК и BoxPlot', icon: TrendingUp, testId: 'hub-tab-stats' }]
      : []),
  ];

  const handleSelectSidebarSection = (secId: SidebarSectionId) => {
    setActiveSection(secId);
    setSearchQuery('');
    if (secId === 'plots-3d') setSelectedExtId('pgfplots');
    if (secId === 'ext-engineering') setSelectedExtId('circuitikz');
    if (secId === 'phys-chem') setSelectedExtId('chemfig');
    if (secId === 'geometry-math') {
      setSelectedExtId('tikz-cd');
      setGeometrySubView('packages');
    }
  };

  const handleOpenCatalogItem = (id: WorkshopTargetId) => {
    if (id === 'hub-extensions') {
      setActiveSection('plots-3d');
      setSelectedExtId('pgfplots');
      return;
    }
    if (id === 'hub-geometry') {
      setActiveSection('geometry-math');
      setGeometrySubView('canvas-2d');
      return;
    }
    if (id === 'hub-engineering') {
      setActiveSection('engineering-contours');
      return;
    }
    if (id === 'hub-stats') {
      if (devtoolsEnabled) {
        setActiveSection('stats');
      }
      return;
    }
    if (id === 'hub-preamble-diff') {
      setActiveSection('preamble-diff');
      return;
    }
    onLaunchLegacyWorkshop(id);
  };

  const handleInsertActiveExtension = (closeAfter: boolean) => {
    const res = insertTikzExtensionIntoSource(source, {
      extensionId: activeExtSpec.id,
      presetId: activePresetId,
      outputMode: 'native-tex',
      originXCm: Number(extOrigin.x) || 1.0,
      originYCm: Number(extOrigin.y) || 0.9,
      params: activeExtParams,
    });
    setStatusBanner(res.summaryRu);
    if (res.ok) {
      onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
      if (closeAfter) {
        onClose();
      }
    }
  };

  const handleConnectOnlyExtensionPreamble = () => {
    if (activeExtSpec.packageName === 'tikz') {
      const preRes = ensureExtensionPreambleRequirements(
        source,
        [],
        liveExtensionBundle.tikzLibraries
      );
      const msg =
        preRes.addedEntries.length > 0
          ? `В преамбулу подключены библиотеки ядра PGF: [${preRes.addedEntries.join(', ')}].`
          : 'Все выбранные библиотеки ядра PGF уже подключены в преамбуле.';
      setStatusBanner(msg);
      if (preRes.addedEntries.length > 0) {
        onApplyNewSource(preRes.nextSource, msg);
      }
      return;
    }

    const isLoaded = loadedPkgSet.has(activeExtSpec.packageName);
    if (isLoaded) {
      if (onTogglePackageInPreamble) {
        onTogglePackageInPreamble(activeExtSpec.packageName);
        setStatusBanner(`Переключён пакет ${activeExtSpec.packageName} в преамбуле.`);
        return;
      }
      const disc = togglePackageInPreamble(source, activeExtSpec.packageName, false);
      setStatusBanner(disc.summaryRu);
      if (disc.ok) {
        onApplyNewSource(disc.nextSource, disc.summaryRu);
      }
      return;
    }

    if (onTogglePackageInPreamble && liveExtensionBundle.tikzLibraries.length === 0) {
      onTogglePackageInPreamble(activeExtSpec.packageName);
      setStatusBanner(`Пакет ${activeExtSpec.packageName} подключён в преамбулу.`);
      return;
    }

    const preRes = ensureExtensionPreambleRequirements(
      source,
      liveExtensionBundle.preambleRequirements,
      liveExtensionBundle.tikzLibraries
    );
    const msg =
      preRes.addedEntries.length > 0
        ? `В преамбулу рисунка подключены: [${preRes.addedEntries.join(', ')}].`
        : `Пакет ${activeExtSpec.packageName} уже подключён в преамбуле.`;
    setStatusBanner(msg);
    if (preRes.addedEntries.length > 0) {
      onApplyNewSource(preRes.nextSource, msg);
    }
  };

  const handleToggleChecklistPackage = (pkgName: string) => {
    if (onTogglePackageInPreamble) {
      onTogglePackageInPreamble(pkgName);
      return;
    }
    const isLoaded = loadedPkgSet.has(pkgName);
    const res = togglePackageInPreamble(source, pkgName, !isLoaded);
    setStatusBanner(res.summaryRu);
    if (res.ok) {
      onApplyNewSource(res.nextSource, res.summaryRu);
    }
  };

  const handleToggleChecklistLibrary = (libName: string) => {
    const isLoaded = loadedLibSet.has(libName);
    const res = toggleTikzLibraryInPreamble(source, libName, !isLoaded);
    setStatusBanner(res.summaryRu);
    if (res.ok) {
      onApplyNewSource(res.nextSource, res.summaryRu);
    }
  };

  const runBoolean = (op: BooleanOpKind) => {
    const res = computeBooleanContourInSource(source, selectedPrimitiveIds, op, {
      replaceOriginals: boolReplaceOriginals,
      hatchPattern: boolHatch || undefined,
    });
    setStatusBanner(res.summaryRu);
    if (res.ok) {
      onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
    }
  };

  const isExtensionSection =
    activeSection === 'plots-3d' ||
    activeSection === 'ext-engineering' ||
    activeSection === 'phys-chem' ||
    (activeSection === 'geometry-math' && geometrySubView === 'packages');

  const isActiveExtLoaded =
    activeExtSpec.packageName === 'tikz' || loadedPkgSet.has(activeExtSpec.packageName);

  const pinnedItems = visibleCatalogItems.filter((item) => pinnedIds.includes(item.id));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Каталог научных пакетов и мастерских TikZarium"
      data-testid="studio-workshops-hub-modal"
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl h-[88vh] flex flex-col rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-text)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Window Titlebar */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[var(--tz-window)] border-b border-[var(--tz-outline)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Package className="w-4 h-4 text-[var(--tz-link)] shrink-0" />
            <h2 className="text-sm font-semibold truncate">
              Генераторы, шаблоны и пакеты TikZ / PGFPlots
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-mono tabular-nums text-[var(--tz-muted)]">
              Выбрано объектов: {selectedPrimitiveIds.length} · ★ {pinnedItems.length}/4
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть окно мастерских"
              className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center p-1 rounded hover:bg-[var(--tz-hover)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {statusBanner && (
          <div className="px-4 py-1.5 bg-[var(--tz-window)] border-b border-[var(--tz-outline)] text-xs font-mono text-[var(--tz-link)] flex items-center justify-between gap-2 shrink-0">
            <span>{statusBanner}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="min-h-[28px] min-w-[28px] px-2 rounded text-[var(--tz-muted)] hover:text-[var(--tz-text)] hover:bg-[var(--tz-hover)]"
            >
              Скрыть
            </button>
          </div>
        )}

        {/* 2-Column Master-Detail Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Sidebar (w-64) */}
          <aside className="w-64 shrink-0 border-r border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col min-h-0">
            <div className="p-2.5 border-b border-[var(--tz-outline)]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--tz-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск шаблона, схемы, пакета…"
                  aria-label="Поиск шаблона, схемы или пакета"
                  className="w-full min-h-[28px] h-8 pl-8 pr-9 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] text-[var(--tz-text)] text-xs placeholder:text-[var(--tz-muted)]"
                />
                {searchQuery.length > 0 && (
                  <button
                    type="button"
                    data-testid="workshops-hub-clear-search-btn"
                    aria-label="Очистить поиск мастерских"
                    title="Очистить поиск"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded text-[var(--tz-muted)] hover:text-[var(--tz-text)] hover:bg-[var(--tz-hover)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <nav
              aria-label="Разделы мастерских"
              className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1"
            >
              {sidebarItems.map((sec) => {
                const Icon = sec.icon;
                const isSelected = !searchResults && activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    data-testid={sec.testId}
                    onClick={() => handleSelectSidebarSection(sec.id)}
                    className={`w-full min-h-[28px] text-left px-2.5 py-2 rounded border text-xs flex items-center gap-2 transition-colors ${
                      isSelected
                        ? 'bg-[var(--tz-active)] border-[var(--tz-accent)] text-[var(--tz-text)] font-semibold'
                        : 'bg-transparent border-transparent text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0 text-[var(--tz-link)]" />
                    <span className="leading-snug">{sec.labelRu}</span>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* Right Detail Workspace */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-[var(--tz-panel)]">
            {searchResults ? (
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs">
                <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-[var(--tz-outline)]">
                  <div className="font-semibold text-[var(--tz-text)]">
                    Результаты поиска по запросу «{searchQuery.trim()}»
                  </div>
                  <span className="text-[11px] text-[var(--tz-muted)] whitespace-nowrap tabular-nums">
                    Найдено:{' '}
                    {searchResults.extensions.length +
                      searchResults.workshops.length +
                      searchResults.packages.length +
                      searchResults.libraries.length}
                  </span>
                  <button
                    type="button"
                    data-testid="workshops-hub-reset-filters-btn"
                    onClick={() => {
                      setSearchQuery('');
                      setCategoryFilter('profile');
                      searchInputRef.current?.focus();
                    }}
                    className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[11px] font-medium whitespace-nowrap"
                  >
                    <X className="w-3 h-3" />
                    <span>Сбросить</span>
                  </button>
                </div>

                {searchResults.extensions.length === 0 &&
                searchResults.workshops.length === 0 &&
                searchResults.packages.length === 0 &&
                searchResults.libraries.length === 0 ? (
                  <p className="text-[var(--tz-muted)] py-6 text-center">
                    По этому запросу ничего не найдено. Попробуйте «pgfplots», «circuitikz», «линза» или «arrows.meta».
                  </p>
                ) : (
                  <>
                    {searchResults.extensions.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
                          Пакеты и шаблоны конструкций ({searchResults.extensions.length})
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {searchResults.extensions.map((pkg) => (
                            <button
                              key={pkg.id}
                              type="button"
                              onClick={() => {
                                setSelectedExtId(pkg.id);
                                setActiveSection(resolveSectionForExtension(pkg.id));
                                setGeometrySubView('packages');
                                setSearchQuery('');
                              }}
                              className="text-left p-2.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:border-[var(--tz-accent)] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-semibold text-[var(--tz-link)]">
                                  {pkg.shortBadgeRu}
                                </span>
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[var(--tz-muted)]">
                                  {capabilityBadgeRu(VISUAL_CAPABLE_PACKAGES.has(pkg.packageName))}
                                </span>
                              </div>
                              <div className="font-medium text-[var(--tz-text)]">{pkg.displayTitleRu}</div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {searchResults.workshops.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
                          Интерактивные генераторы ({searchResults.workshops.length})
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {searchResults.workshops.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setSearchQuery('');
                                handleOpenCatalogItem(item.id);
                              }}
                              className="text-left p-2.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:border-[var(--tz-accent)] space-y-1"
                            >
                              <div className="font-medium text-[var(--tz-text)]">{item.titleRu}</div>
                              <div className="text-[11px] text-[var(--tz-muted)]">{item.subtitleRu}</div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {(searchResults.packages.length > 0 || searchResults.libraries.length > 0) && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
                          Пакеты и библиотеки преамбулы ({searchResults.packages.length + searchResults.libraries.length})
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                          {searchResults.packages.map((pkg) => {
                            const loaded = loadedPkgSet.has(pkg.name);
                            return (
                              <button
                                key={`sr-pkg-${pkg.name}`}
                                type="button"
                                onClick={() => handleToggleChecklistPackage(pkg.name)}
                                className="flex items-center justify-between gap-2 p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:border-[var(--tz-accent)] text-left"
                              >
                                <div className="min-w-0">
                                  <div className="font-mono text-[11px] font-semibold text-[var(--tz-link)]">
                                    \usepackage&#123;{pkg.name}&#125;
                                  </div>
                                  <div className="text-[11px] text-[var(--tz-muted)] truncate">{pkg.titleRu}</div>
                                </div>
                                <span
                                  className={`shrink-0 text-[11px] font-mono ${
                                    loaded ? 'text-[var(--tz-ok)]' : 'text-[var(--tz-muted)]'
                                  }`}
                                >
                                  {loaded ? '✓ подключён' : '+ подключить'}
                                </span>
                              </button>
                            );
                          })}
                          {searchResults.libraries.map((lib) => {
                            const loaded = loadedLibSet.has(lib.name);
                            return (
                              <button
                                key={`sr-lib-${lib.name}`}
                                type="button"
                                onClick={() => handleToggleChecklistLibrary(lib.name)}
                                className="flex items-center justify-between gap-2 p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:border-[var(--tz-accent)] text-left"
                              >
                                <div className="min-w-0">
                                  <div className="font-mono text-[11px] font-semibold text-[var(--tz-link)]">
                                    {lib.name}
                                  </div>
                                  <div className="text-[11px] text-[var(--tz-muted)] truncate">{lib.titleRu}</div>
                                </div>
                                <span
                                  className={`shrink-0 text-[11px] font-mono ${
                                    loaded ? 'text-[var(--tz-ok)]' : 'text-[var(--tz-muted)]'
                                  }`}
                                >
                                  {loaded ? '✓ подключена' : '+ подключить'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <>
                {/* Extension Domain Views (plots-3d, ext-engineering, phys-chem, geometry-math) */}
                {(activeSection === 'plots-3d' ||
                  activeSection === 'ext-engineering' ||
                  activeSection === 'phys-chem' ||
                  activeSection === 'geometry-math') && (
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    {/* Compact Domain Item Selector Bar */}
                    <div className="px-4 py-2.5 bg-[var(--tz-window)] border-b border-[var(--tz-outline)] flex flex-wrap items-center gap-1.5 shrink-0">
                      {sectionExtensions.map((pkg) => {
                        const isSelected =
                          isExtensionSection && pkg.id === activeExtSpec.id;
                        const isLoaded =
                          pkg.packageName === 'tikz' || loadedPkgSet.has(pkg.packageName);
                        return (
                          <button
                            key={pkg.id}
                            type="button"
                            data-testid={`ext-pkg-btn-${pkg.id}`}
                            onClick={() => {
                              setSelectedExtId(pkg.id);
                              if (activeSection === 'geometry-math') {
                                setGeometrySubView('packages');
                              }
                            }}
                            className={`min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs transition-colors ${
                              isSelected
                                ? 'bg-[var(--tz-active)] border-[var(--tz-accent)] text-[var(--tz-text)] font-semibold'
                                : 'bg-[var(--tz-button)] border-[var(--tz-outline)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                            }`}
                          >
                            <span className="font-mono text-[11.5px] text-[var(--tz-link)]">
                              {pkg.shortBadgeRu}
                            </span>
                            {isLoaded && (
                              <span className="text-[11px] text-[var(--tz-ok)]" title="Подключён в преамбуле">
                                ●
                              </span>
                            )}
                          </button>
                        );
                      })}

                      {activeSection === 'geometry-math' && (
                        <button
                          type="button"
                          data-testid="geometry-canvas-2d-switch"
                          onClick={() => setGeometrySubView('canvas-2d')}
                          className={`min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs transition-colors ${
                            geometrySubView === 'canvas-2d'
                              ? 'bg-[var(--tz-active)] border-[var(--tz-accent)] text-[var(--tz-text)] font-semibold'
                              : 'bg-[var(--tz-button)] border-[var(--tz-outline)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                          }`}
                        >
                          <Shapes className="w-3.5 h-3.5 text-[var(--tz-info)]" />
                          <span>Булевы 2D, дуги и эллипсы (холст)</span>
                        </button>
                      )}
                    </div>

                    {/* Detail Content */}
                    {isExtensionSection ? (
                      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
                          {/* Package Header */}
                          <div className="flex flex-wrap items-start justify-between gap-3 pb-2.5 border-b border-[var(--tz-outline)]">
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-[13px] font-semibold text-[var(--tz-text)]">
                                  {activeExtSpec.displayTitleRu}
                                </h3>
                                <span className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[11px] text-[var(--tz-muted)]">
                                  {capabilityBadgeRu(
                                    VISUAL_CAPABLE_PACKAGES.has(activeExtSpec.packageName)
                                  )}
                                </span>
                              </div>
                              <p className="text-[11.5px] text-[var(--tz-muted)] leading-snug">
                                {activeExtSpec.summaryRu}
                              </p>
                              <div className="text-[11px] font-mono text-[var(--tz-ok)]">
                                XeLaTeX: {activeExtSpec.xelatexNoteRu}
                              </div>
                            </div>

                            {onOpenManualAnchor && (() => {
                              const extAnchor = resolveManualAnchorForExtension(activeExtSpec.id);
                              const extDoc = resolveManualDocumentMeta(extAnchor.docId);
                              return (
                                <button
                                  type="button"
                                  data-testid="ext-open-pdf-manual-anchor-btn"
                                  onClick={() => onOpenManualAnchor(extAnchor.id)}
                                  title={`Открыть раздел в руководстве ${extDoc.filename} (${extAnchor.section}, стр. ${extAnchor.page})`}
                                  className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--tz-info-border)] bg-[var(--tz-info-bg)] hover:opacity-90 text-[var(--tz-info)] text-[11px] font-medium whitespace-nowrap shrink-0 tabular-nums"
                                >
                                  <BookOpen className="w-3.5 h-3.5" />
                                  <span>
                                    PDF: {extDoc.filename} · стр. {extAnchor.page}
                                  </span>
                                </button>
                              );
                            })()}
                          </div>

                          {/* Preset Cards */}
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
                              Шаблон конструкции ({activeExtSpec.presets.length}):
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {activeExtSpec.presets.map((pr) => {
                                const active = pr.id === activePresetId;
                                return (
                                  <button
                                    key={pr.id}
                                    type="button"
                                    data-testid={`ext-preset-${pr.id}`}
                                    onClick={() =>
                                      setSelectedPresetByExt((prev) => ({
                                        ...prev,
                                        [activeExtSpec.id]: pr.id,
                                      }))
                                    }
                                    className={`text-left p-2.5 rounded border transition-colors ${
                                      active
                                        ? 'bg-[var(--tz-active)] border-[var(--tz-accent)] text-[var(--tz-text)]'
                                        : 'bg-[var(--tz-window)] border-[var(--tz-outline)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                                    }`}
                                  >
                                    <div className="font-semibold text-[11.5px] text-[var(--tz-text)]">
                                      {pr.titleRu}
                                    </div>
                                    <div className="text-[11px] text-[var(--tz-muted)] leading-snug mt-0.5">
                                      {pr.summaryRu}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Compact Parameter Inputs */}
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
                            {activeExtSpec.paramFields.map((field) => (
                              <label key={field.key} className="flex flex-col gap-0.5 text-[11px]">
                                <span className="text-[var(--tz-muted)] truncate">{field.labelRu}</span>
                                {field.kind === 'select' && field.options ? (
                                  <select
                                    value={activeExtParams[field.key] ?? field.defaultValue}
                                    onChange={(e) =>
                                      setExtParamsByExt((prev) => ({
                                        ...prev,
                                        [activeExtSpec.id]: {
                                          ...(prev[activeExtSpec.id] ?? {}),
                                          [field.key]: e.target.value,
                                        },
                                      }))
                                    }
                                    className="min-h-[28px] px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[var(--tz-text)] text-xs"
                                  >
                                    {field.options.map((o) => (
                                      <option key={o.value} value={o.value}>
                                        {o.labelRu}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    type={field.kind === 'number' ? 'number' : 'text'}
                                    value={activeExtParams[field.key] ?? field.defaultValue}
                                    onChange={(e) =>
                                      setExtParamsByExt((prev) => ({
                                        ...prev,
                                        [activeExtSpec.id]: {
                                          ...(prev[activeExtSpec.id] ?? {}),
                                          [field.key]: e.target.value,
                                        },
                                      }))
                                    }
                                    className="min-h-[28px] px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[var(--tz-text)] font-mono text-xs"
                                  />
                                )}
                              </label>
                            ))}

                            <label className="flex flex-col gap-0.5 text-[11px]">
                              <span className="text-[var(--tz-muted)]">X₀ (см)</span>
                              <input
                                type="number"
                                step="0.2"
                                value={extOrigin.x}
                                onChange={(e) => setExtOrigin((o) => ({ ...o, x: e.target.value }))}
                                className="min-h-[28px] px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[var(--tz-text)] font-mono tabular-nums text-xs"
                              />
                            </label>
                            <label className="flex flex-col gap-0.5 text-[11px]">
                              <span className="text-[var(--tz-muted)]">Y₀ (см)</span>
                              <input
                                type="number"
                                step="0.2"
                                value={extOrigin.y}
                                onChange={(e) => setExtOrigin((o) => ({ ...o, y: e.target.value }))}
                                className="min-h-[28px] px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[var(--tz-text)] font-mono tabular-nums text-xs"
                              />
                            </label>
                          </div>

                          {/* Live Side-by-Side Sketch + Code Preview */}
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                            <div className="md:col-span-5 space-y-1">
                              <div className="text-[11px] font-medium text-[var(--tz-muted)]">
                                Эскиз на холсте ({liveExtensionBundle.canvasPrimitives.length} объ.):
                              </div>
                              <MiniCanvasBundlePreview seeds={liveExtensionBundle.canvasPrimitives} />
                            </div>

                            <div className="md:col-span-7 space-y-1">
                              <div className="text-[11px] font-medium text-[var(--tz-muted)]">
                                Преамбула и LaTeX-код вставки:
                              </div>
                              <pre className="h-32 overflow-auto p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] font-mono text-[11px] leading-relaxed text-[var(--tz-text)]">
                                {[
                                  '% --- Преамбула ---',
                                  ...liveExtensionBundle.preamblePreviewLines,
                                  '',
                                  '% --- Код внутри tikzpicture ---',
                                  ...liveExtensionBundle.nativeTexLines,
                                ].join('\n')}
                              </pre>
                            </div>
                          </div>

                          {liveExtensionBundle.engineWarningRu && (
                            <div className="px-2.5 py-1.5 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-[11px]">
                              {liveExtensionBundle.engineWarningRu}
                            </div>
                          )}
                        </div>

                        {/* Clean Footer Toolbar */}
                        <div className="px-4 py-2.5 bg-[var(--tz-window)] border-t border-[var(--tz-outline)] flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
                          <span
                            data-testid="ext-output-mode-badge"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[11px] text-[var(--tz-muted)]"
                          >
                            <span>Режим вставки:</span>
                            <span className="font-medium text-[var(--tz-text)]">
                              Чистый LaTeX пакета (CST)
                            </span>
                          </span>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              data-testid="ext-connect-preamble-only-btn"
                              onClick={handleConnectOnlyExtensionPreamble}
                              className={`min-h-[28px] min-w-[28px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-medium ${
                                activeExtSpec.packageName !== 'tikz' && isActiveExtLoaded
                                  ? 'border-[var(--tz-ok-border)] bg-[var(--tz-ok-bg)] text-[var(--tz-ok)] hover:bg-[var(--tz-err-bg)] hover:text-[var(--tz-err)] hover:border-[var(--tz-err-border)]'
                                  : 'border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)]'
                              }`}
                            >
                              {activeExtSpec.packageName !== 'tikz' && isActiveExtLoaded ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Пакет в преамбуле</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Только подключить пакет</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              data-testid="insert-tikz-extension-btn"
                              onClick={() => handleInsertActiveExtension(true)}
                              className="min-h-[28px] min-w-[28px] px-3.5 py-1.5 rounded bg-[var(--tz-accent)] text-white hover:opacity-95 font-semibold text-xs"
                            >
                              Вставить в документ
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      /* 2D Geometry & Canvas Generators inside Геометрия, графы и деревья */
                      <div className="flex-1 min-h-0 overflow-y-auto p-4 text-xs">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {/* F10: 2D Boolean Operations */}
                          <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2.5">
                            <div className="font-semibold text-[12.5px]">
                              Булевы операции 2D над контурами
                            </div>
                            <p className="text-[11px] text-[var(--tz-muted)]">
                              Выделите на холсте 2 пересекающиеся замкнутые фигуры (прямоугольник, окружность или полигон{' '}
                              <code className="font-mono">-- cycle</code>). Текущее выделение:{' '}
                              <span className="font-mono tabular-nums font-semibold text-[var(--tz-text)]">
                                {selectedPrimitiveIds.length} шт.
                              </span>
                            </p>

                            <div className="flex flex-wrap items-center gap-2">
                              <label className="inline-flex items-center gap-1.5 text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={boolReplaceOriginals}
                                  onChange={(e) => setBoolReplaceOriginals(e.target.checked)}
                                />
                                <span>Удалить исходные 2 фигуры</span>
                              </label>
                              <select
                                value={boolHatch}
                                onChange={(e) => setBoolHatch(e.target.value)}
                                aria-label="Штриховка булева контура"
                                className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[11px]"
                              >
                                <option value="">Заливка cyan!10</option>
                                <option value="north east lines">Штриховка металл 45° (ГОСТ 2.306)</option>
                                <option value="crosshatch">Крестовая сетка (неметалл)</option>
                              </select>
                            </div>

                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                data-testid="boolean-union-btn"
                                onClick={() => runBoolean('union')}
                                className="px-2.5 py-1.5 rounded bg-[var(--tz-accent)] text-white font-medium hover:opacity-95"
                              >
                                ∪ Объединение (A ∪ B)
                              </button>
                              <button
                                type="button"
                                data-testid="boolean-diff-btn"
                                onClick={() => runBoolean('difference')}
                                className="px-2.5 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium"
                              >
                                \ Вычитание (A \ B)
                              </button>
                              <button
                                type="button"
                                data-testid="boolean-intersect-btn"
                                onClick={() => runBoolean('intersection')}
                                className="px-2.5 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium"
                              >
                                ∩ Пересечение (A ∩ B)
                              </button>
                              <button
                                type="button"
                                data-testid="boolean-xor-btn"
                                onClick={() => runBoolean('xor')}
                                className="px-2.5 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium"
                              >
                                ⊕ Симм. разность (XOR)
                              </button>
                            </div>

                            <div className="pt-2 border-t border-[var(--tz-outline)] space-y-1.5">
                              <div className="font-medium text-[11.5px]">
                                Общие касательные к окружностям
                              </div>
                              <div className="flex items-center gap-2">
                                <select
                                  value={tangentKind}
                                  onChange={(e) => setTangentKind(e.target.value as 'outer' | 'inner' | 'both')}
                                  className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[11px]"
                                >
                                  <option value="outer">Внешние касательные (2 шт.)</option>
                                  <option value="inner">Внутренние перекрёстные (2 шт.)</option>
                                  <option value="both">Все общие касательные (4 шт.)</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const res = constructCircleTangentsInSource(
                                      source,
                                      selectedPrimitiveIds,
                                      tangentKind
                                    );
                                    setStatusBanner(res.summaryRu);
                                    if (res.ok) onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                                  }}
                                  className="px-2.5 py-1 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium"
                                >
                                  Построить касательные
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* F02: Analytic 3-Point Arc & Rotated Ellipse */}
                          <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2.5">
                            <div className="font-semibold text-[12.5px]">
                              Дуга по 3 точкам и Повёрнутый эллипс
                            </div>
                            <div className="grid grid-cols-6 gap-1.5 font-mono tabular-nums text-[11px]">
                              <input
                                type="number"
                                step="0.1"
                                value={arcPts.x1}
                                onChange={(e) => setArcPts({ ...arcPts, x1: e.target.value })}
                                aria-label="Дуга X1"
                                className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={arcPts.y1}
                                onChange={(e) => setArcPts({ ...arcPts, y1: e.target.value })}
                                aria-label="Дуга Y1"
                                className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={arcPts.xm}
                                onChange={(e) => setArcPts({ ...arcPts, xm: e.target.value })}
                                aria-label="Дуга Xmid"
                                className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={arcPts.ym}
                                onChange={(e) => setArcPts({ ...arcPts, ym: e.target.value })}
                                aria-label="Дуга Ymid"
                                className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={arcPts.x2}
                                onChange={(e) => setArcPts({ ...arcPts, x2: e.target.value })}
                                aria-label="Дуга X2"
                                className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={arcPts.y2}
                                onChange={(e) => setArcPts({ ...arcPts, y2: e.target.value })}
                                aria-label="Дуга Y2"
                                className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                            </div>
                            <button
                              type="button"
                              data-testid="insert-arc3-btn"
                              onClick={() => {
                                const res = insertThreePointArcIntoSource(
                                  source,
                                  { x: Number(arcPts.x1) || 1, y: Number(arcPts.y1) || 1.5 },
                                  { x: Number(arcPts.xm) || 2.4, y: Number(arcPts.ym) || 2.8 },
                                  { x: Number(arcPts.x2) || 3.7, y: Number(arcPts.y2) || 1.5 },
                                  { strokeColor: 'blue!75!black', strokeWidth: 'thick' }
                                );
                                setStatusBanner(res.summaryRu);
                                onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                              }}
                              className="w-full px-2.5 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium"
                            >
                              + Вставить точную круговую дугу (P1 → Pmid → P2)
                            </button>

                            <div className="pt-2 border-t border-[var(--tz-outline)] space-y-1.5">
                              <div className="text-[11px] text-[var(--tz-muted)]">
                                Эллипс: центр (Xc, Yc), полуоси (Rx, Ry см) и угол поворота (°):
                              </div>
                              <div className="grid grid-cols-5 gap-1.5 font-mono tabular-nums text-[11px]">
                                <input
                                  type="number"
                                  step="0.1"
                                  value={ellipseCfg.cx}
                                  onChange={(e) => setEllipseCfg({ ...ellipseCfg, cx: e.target.value })}
                                  aria-label="Эллипс Xc"
                                  className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                                />
                                <input
                                  type="number"
                                  step="0.1"
                                  value={ellipseCfg.cy}
                                  onChange={(e) => setEllipseCfg({ ...ellipseCfg, cy: e.target.value })}
                                  aria-label="Эллипс Yc"
                                  className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                                />
                                <input
                                  type="number"
                                  step="0.1"
                                  value={ellipseCfg.rx}
                                  onChange={(e) => setEllipseCfg({ ...ellipseCfg, rx: e.target.value })}
                                  aria-label="Полуось Rx"
                                  className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                                />
                                <input
                                  type="number"
                                  step="0.1"
                                  value={ellipseCfg.ry}
                                  onChange={(e) => setEllipseCfg({ ...ellipseCfg, ry: e.target.value })}
                                  aria-label="Полуось Ry"
                                  className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                                />
                                <input
                                  type="number"
                                  step="5"
                                  value={ellipseCfg.rot}
                                  onChange={(e) => setEllipseCfg({ ...ellipseCfg, rot: e.target.value })}
                                  aria-label="Поворот эллипса"
                                  className="px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                                />
                              </div>
                              <button
                                type="button"
                                data-testid="insert-ellipse-btn"
                                onClick={() => {
                                  const res = insertParametricEllipseIntoSource(
                                    source,
                                    { x: Number(ellipseCfg.cx) || 3, y: Number(ellipseCfg.cy) || 2 },
                                    Number(ellipseCfg.rx) || 1.3,
                                    Number(ellipseCfg.ry) || 0.7,
                                    Number(ellipseCfg.rot) || 0,
                                    { strokeColor: 'teal!80!black', fillColor: 'emerald!10' }
                                  );
                                  setStatusBanner(res.summaryRu);
                                  onApplyNewSource(res.nextSource, res.summaryRu, [res.newId]);
                                }}
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--tz-accent)] text-white font-medium hover:opacity-95"
                              >
                                + Вставить параметрический эллипс (-- cycle)
                              </button>
                            </div>
                          </div>

                          {/* F09: 2-Point Scale Calibration */}
                          <div className="lg:col-span-2 p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                            <div className="font-semibold text-[12.5px]">
                              Калибровка масштаба чертежа по 2 эталонным точкам
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center font-mono tabular-nums text-[11px]">
                              <input
                                type="number"
                                step="0.1"
                                value={calCfg.x1}
                                onChange={(e) => setCalCfg({ ...calCfg, x1: e.target.value })}
                                placeholder="P1.x"
                                aria-label="Эталон P1 X"
                                className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={calCfg.y1}
                                onChange={(e) => setCalCfg({ ...calCfg, y1: e.target.value })}
                                placeholder="P1.y"
                                aria-label="Эталон P1 Y"
                                className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={calCfg.x2}
                                onChange={(e) => setCalCfg({ ...calCfg, x2: e.target.value })}
                                placeholder="P2.x"
                                aria-label="Эталон P2 X"
                                className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={calCfg.y2}
                                onChange={(e) => setCalCfg({ ...calCfg, y2: e.target.value })}
                                placeholder="P2.y"
                                aria-label="Эталон P2 Y"
                                className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <input
                                type="number"
                                step="0.1"
                                value={calCfg.targetCm}
                                onChange={(e) => setCalCfg({ ...calCfg, targetCm: e.target.value })}
                                placeholder="Истина (см)"
                                aria-label="Целевое расстояние в см"
                                className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const res = calibratePrimitivesByTwoPointsInSource(
                                    source,
                                    { x: Number(calCfg.x1) || 0, y: Number(calCfg.y1) || 0 },
                                    { x: Number(calCfg.x2) || 1, y: Number(calCfg.y2) || 0 },
                                    Number(calCfg.targetCm) || 2,
                                    calCfg.selectedOnly ? selectedPrimitiveIds : undefined
                                  );
                                  setStatusBanner(res.summaryRu);
                                  if (res.ok) onApplyNewSource(res.nextSource, res.summaryRu);
                                }}
                                className="px-2.5 py-1 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-sans font-medium"
                              >
                                Откалибровать
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ★ Favorites & Workshop Catalog */}
                {activeSection === 'favorites' && (
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[13px] font-semibold text-[var(--tz-text)]">
                          Закреплённые на верхней панели ({pinnedItems.length}/4)
                        </h3>
                        <span className="text-[11px] text-[var(--tz-muted)]">
                          Профиль документа: {activeProfileSpec.shortLabelRu}
                        </span>
                      </div>

                      {pinnedItems.length === 0 ? (
                        <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-muted)]">
                          Пока нет закреплённых мастерских. Отметьте ★ любую карточку ниже для быстрого запуска с панели.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {pinnedItems.map((item) => (
                            <div
                              key={`pin-${item.id}`}
                              className="p-2.5 rounded border border-amber-500/45 bg-[var(--tz-window)] flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-[var(--tz-text)] truncate">
                                  ★ {item.shortPinLabelRu}
                                </div>
                                <div className="text-[11px] text-[var(--tz-muted)] truncate">
                                  {item.titleRu}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => onTogglePinWorkshop(item.id)}
                                  className="min-h-[28px] min-w-[28px] px-2 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[11px]"
                                >
                                  Убрать
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenCatalogItem(item.id)}
                                  className="min-h-[28px] min-w-[28px] px-2.5 py-1 rounded bg-[var(--tz-accent)] text-white text-[11px] font-medium"
                                >
                                  Открыть
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[var(--tz-outline)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="hub-filter-profile-btn"
                          onClick={() => setCategoryFilter('profile')}
                          className={`min-h-[28px] min-w-[28px] px-2.5 py-1 rounded border text-[11px] ${
                            categoryFilter === 'profile'
                              ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)] font-medium'
                              : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] border-[var(--tz-outline)]'
                          }`}
                        >
                          По профилю «{activeProfileSpec.shortLabelRu}»
                        </button>
                        {visibleCatalogCategories.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            data-testid={`hub-filter-${cat.id}`}
                            onClick={() => setCategoryFilter(cat.id)}
                            className={`min-h-[28px] min-w-[28px] px-2.5 py-1 rounded border text-[11px] ${
                              categoryFilter === cat.id
                                ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)] font-medium'
                                : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] border-[var(--tz-outline)]'
                            }`}
                          >
                            {cat.labelRu}
                          </button>
                        ))}
                        <span className="text-[11px] text-[var(--tz-muted)] whitespace-nowrap tabular-nums ml-1">
                          Показано {filteredCatalog.length} из {visibleCatalogItems.length}
                        </span>
                        {categoryFilter !== 'profile' && (
                          <button
                            type="button"
                            data-testid="workshops-hub-reset-filters-btn"
                            onClick={() => {
                              setCategoryFilter('profile');
                              setSearchQuery('');
                            }}
                            className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] text-[11px] font-medium whitespace-nowrap"
                          >
                            <X className="w-3 h-3" />
                            <span>Сбросить</span>
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {filteredCatalog.map((item) => {
                          const isPinned = pinnedIds.includes(item.id);
                          return (
                            <div
                              key={item.id}
                              data-testid={`workshop-card-${item.id}`}
                              className="flex flex-col justify-between gap-2 p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:border-[var(--tz-accent)] transition-colors"
                            >
                              <div className="space-y-1">
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-semibold text-[12.5px] text-[var(--tz-text)] leading-snug">
                                    {item.titleRu}
                                  </span>
                                  <span className="text-[11px] font-mono text-[var(--tz-muted)] shrink-0">
                                    {(() => {
                                      const catMeta = visibleCatalogCategories.find((c) => c.id === item.category);
                                      const stageId = catMeta?.stage ?? 'ST-SCI';
                                      return ROADMAP_STAGE_META[stageId].shortRu;
                                    })()}
                                  </span>
                                </div>
                                <p className="text-[11.5px] text-[var(--tz-muted)] leading-snug">
                                  {item.subtitleRu}
                                </p>
                              </div>

                              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--tz-outline)]/60">
                                <button
                                  type="button"
                                  onClick={() => onTogglePinWorkshop(item.id)}
                                  aria-pressed={isPinned}
                                  title="Закрепить или открепить кнопку быстрого вызова на верхней панели (до 4 слотов)"
                                  className={`min-h-[28px] min-w-[28px] inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] ${
                                    isPinned
                                      ? 'border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] font-medium'
                                      : 'border-[var(--tz-outline)] bg-[var(--tz-button)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                                  }`}
                                >
                                  <Star className="w-3 h-3" />
                                  <span>{isPinned ? `★ На панели (${item.shortPinLabelRu})` : 'Закрепить ★'}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleOpenCatalogItem(item.id)}
                                  className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--tz-accent)] text-white hover:opacity-95 font-medium text-[11.5px]"
                                >
                                  <span>Открыть</span>
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* Engineering Contours */}
                {activeSection === 'engineering-contours' && (
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 text-xs">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {/* F12: Electrical Circuits */}
                      <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                        <div className="font-semibold text-[12.5px]">
                          Электрические схемы ГОСТ ЕСКД / ANSI + siunitx
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={circuitKind}
                            onChange={(e) => setCircuitKind(e.target.value as CircuitElementKind)}
                            aria-label="Тип радиоэлемента"
                            className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                          >
                            <option value="resistor-gost">Резистор ГОСТ ЕСКД (прямоуг.)</option>
                            <option value="resistor-ansi">Резистор ANSI/IEEE (зигзаг)</option>
                            <option value="capacitor">Конденсатор неполярный C</option>
                            <option value="inductor">Катушка индуктивности L</option>
                            <option value="diode">Полупроводниковый диод VD</option>
                            <option value="vsource">Источник ЭДС / тока E0</option>
                            <option value="opamp-stage">Операционный усилитель ОУ DA</option>
                          </select>
                          <input
                            type="text"
                            value={circuitLabel}
                            onChange={(e) => setCircuitLabel(e.target.value)}
                            placeholder="Номинал \qty{4.7}{\kilo\ohm}"
                            aria-label="Номинал элемента LaTeX"
                            className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="0.2"
                            value={circuitOrigin.x}
                            onChange={(e) => setCircuitOrigin({ ...circuitOrigin, x: e.target.value })}
                            aria-label="Позиция элемента X"
                            className="w-24 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums"
                          />
                          <input
                            type="number"
                            step="0.2"
                            value={circuitOrigin.y}
                            onChange={(e) => setCircuitOrigin({ ...circuitOrigin, y: e.target.value })}
                            aria-label="Позиция элемента Y"
                            className="w-24 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums"
                          />
                          <button
                            type="button"
                            data-testid="insert-circuit-element-btn"
                            onClick={() => {
                              const res = insertElectricalCircuitElementIntoSource(
                                source,
                                circuitKind,
                                { x: Number(circuitOrigin.x) || 1.4, y: Number(circuitOrigin.y) || 2.1 },
                                circuitLabel
                              );
                              setStatusBanner(res.summaryRu);
                              onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                            }}
                            className="flex-1 px-3 py-1.5 rounded bg-[var(--tz-accent)] text-white font-medium hover:opacity-95"
                          >
                            + Вставить узел цепи
                          </button>
                        </div>
                      </div>

                      {/* F13: Geometric Optics Ray Tracer */}
                      <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                        <div className="font-semibold text-[12.5px]">
                          Геометрическая оптика: тонкая линза и ход лучей
                        </div>
                        <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                          <label className="flex flex-col gap-0.5">
                            <span className="font-sans text-[var(--tz-muted)]">Фокус f (см, ±):</span>
                            <input
                              type="number"
                              step="0.15"
                              value={opticsCfg.focalCm}
                              onChange={(e) => setOpticsCfg({ ...opticsCfg, focalCm: e.target.value })}
                              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="font-sans text-[var(--tz-muted)]">Предмет d (см):</span>
                            <input
                              type="number"
                              step="0.15"
                              value={opticsCfg.objDistCm}
                              onChange={(e) => setOpticsCfg({ ...opticsCfg, objDistCm: e.target.value })}
                              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="font-sans text-[var(--tz-muted)]">Высота h (см):</span>
                            <input
                              type="number"
                              step="0.1"
                              value={opticsCfg.objHeightCm}
                              onChange={(e) => setOpticsCfg({ ...opticsCfg, objHeightCm: e.target.value })}
                              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                            />
                          </label>
                        </div>
                        <button
                          type="button"
                          data-testid="insert-optics-bench-btn"
                          onClick={() => {
                            const res = insertOpticalBenchRayTraceIntoSource(source, {
                              focalLengthCm: Number(opticsCfg.focalCm) || 1.0,
                              objectDistanceCm: Number(opticsCfg.objDistCm) || 1.8,
                              objectHeightCm: Number(opticsCfg.objHeightCm) || 0.75,
                            });
                            setStatusBanner(res.summaryRu);
                            onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                          }}
                          className="w-full px-3 py-1.5 rounded bg-[var(--tz-accent)] text-white font-medium hover:opacity-95"
                        >
                          + Рассчитать 1/f = 1/d + 1/d&apos; и построить ход лучей
                        </button>
                      </div>

                      {/* F14: Mechanics Beam + Q(x)/M(x) Diagrams */}
                      <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                        <div className="font-semibold text-[12.5px]">
                          Сопромат: балка и автоматические эпюры Q(x), M(x)
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                          <select
                            value={beamCfg.supportKind}
                            onChange={(e) =>
                              setBeamCfg({
                                ...beamCfg,
                                supportKind: e.target.value as 'simply-supported' | 'cantilever',
                              })
                            }
                            aria-label="Схема опирания балки"
                            className="col-span-2 sm:col-span-1 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                          >
                            <option value="simply-supported">Шарнирная балка</option>
                            <option value="cantilever">Жёсткая консоль</option>
                          </select>
                          <input
                            type="number"
                            step="0.5"
                            value={beamCfg.spanM}
                            onChange={(e) => setBeamCfg({ ...beamCfg, spanM: e.target.value })}
                            title="Пролёт L, м"
                            aria-label="Пролёт балки L"
                            className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums"
                          />
                          <input
                            type="number"
                            step="1"
                            value={beamCfg.pointKn}
                            onChange={(e) => setBeamCfg({ ...beamCfg, pointKn: e.target.value })}
                            title="Сила F, кН"
                            aria-label="Сосредоточенная сила F"
                            className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums"
                          />
                          <input
                            type="number"
                            step="0.5"
                            value={beamCfg.distKnM}
                            onChange={(e) => setBeamCfg({ ...beamCfg, distKnM: e.target.value })}
                            title="Погонная нагрузка q, кН/м"
                            aria-label="Распределённая нагрузка q"
                            className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums"
                          />
                        </div>
                        <button
                          type="button"
                          data-testid="insert-beam-diagrams-btn"
                          onClick={() => {
                            const res = insertMechanicsBeamWithDiagramsIntoSource(source, {
                              supportKind: beamCfg.supportKind,
                              spanLengthKnM: Number(beamCfg.spanM) || 4,
                              pointLoadKn: Number(beamCfg.pointKn) || 10,
                              distributedLoadKnPerM: Number(beamCfg.distKnM) || 2,
                            });
                            setStatusBanner(res.summaryRu);
                            onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                          }}
                          className="w-full px-3 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium"
                        >
                          + Построить расчётную схему балки и эпюры Q, M
                        </button>
                      </div>

                      {/* F15: ГОСТ 19.701 Flowchart (+ Gantt only when devtoolsEnabled) */}
                      <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                        <div className="font-semibold text-[12.5px]">
                          {devtoolsEnabled
                            ? 'Авто-укладка блок-схем ГОСТ 19.701 и Диаграмма Ганта НИР'
                            : 'Авто-укладка блок-схем ГОСТ 19.701'}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={flowDsl}
                            onChange={(e) => setFlowDsl(e.target.value)}
                            aria-label="Цепочка шагов блок-схемы"
                            className="flex-1 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-[11px]"
                          />
                          <select
                            value={flowDir}
                            onChange={(e) => setFlowDir(e.target.value as 'horizontal' | 'vertical')}
                            className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[11px]"
                          >
                            <option value="horizontal">Гориз.</option>
                            <option value="vertical">Верт.</option>
                          </select>
                          <button
                            type="button"
                            data-testid="insert-flowchart-btn"
                            onClick={() => {
                              const res = insertGostFlowchartAutoLayoutIntoSource(source, flowDsl, flowDir);
                              setStatusBanner(res.summaryRu);
                              onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                            }}
                            className="px-2.5 py-1 rounded bg-[var(--tz-accent)] text-white font-medium whitespace-nowrap"
                          >
                            + Блок-схема
                          </button>
                        </div>

                        {devtoolsEnabled && (
                          <div className="pt-1.5 border-t border-[var(--tz-outline)] flex items-start gap-2">
                            <textarea
                              rows={2}
                              value={ganttText}
                              onChange={(e) => setGanttText(e.target.value)}
                              aria-label="Этапы календарного плана НИР"
                              className="flex-1 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-[11px]"
                            />
                            <button
                              type="button"
                              data-testid="insert-gantt-btn"
                              onClick={() => {
                                const res = insertScientificGanttChartIntoSource(source, ganttText);
                                setStatusBanner(res.summaryRu);
                                onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                              }}
                              className="px-2.5 py-2 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium whitespace-nowrap"
                            >
                              + Гант НИР
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Preamble \tikzset, Magic Numbers & Selective Diff */}
                {activeSection === 'preamble-diff' && (
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
                    {/* F07: Quick Preamble \tikzset Creator */}
                    <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                      <div className="font-semibold text-[12.5px]">
                        Пользовательские стили \tikzset в преамбуле
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={styleName}
                          onChange={(e) => setStyleName(e.target.value)}
                          placeholder="Имя стиля (напр. sensorBox)"
                          aria-label="Имя стиля tikzset"
                          className="w-44 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono"
                        />
                        <input
                          type="text"
                          value={styleDef}
                          onChange={(e) => setStyleDef(e.target.value)}
                          placeholder="Опции TikZ: thick,draw=blue!75!black,fill=blue!8"
                          aria-label="Определение стиля tikzset"
                          className="flex-1 min-w-[220px] px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono"
                        />
                        <button
                          type="button"
                          data-testid="upsert-preamble-style-btn"
                          onClick={() => {
                            const res = upsertQuickTikzsetStyleInPreamble(source, styleName, styleDef);
                            setStatusBanner(res.summaryRu);
                            onApplyNewSource(res.nextSource, res.summaryRu);
                          }}
                          className="px-3 py-1 rounded bg-[var(--tz-accent)] text-white font-medium"
                        >
                          + Записать в Преамбулу
                        </button>
                      </div>
                      {preambleStyles.length > 0 && (
                        <div className="text-[11px] font-mono text-[var(--tz-muted)]">
                          Активные стили в преамбуле: {preambleStyles.map((s) => `${s.name} (стр.${s.lineNumber})`).join(' · ')}
                        </div>
                      )}
                    </div>

                    {/* F08: Magic Numbers -> Preamble \pgfmathsetmacro */}
                    <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                      <div className="font-semibold text-[12.5px]">
                        Параметризатор повторяющихся размеров → \pgfmathsetmacro
                      </div>
                      {magicCandidates.length === 0 ? (
                        <div className="text-[11px] text-[var(--tz-muted)]">
                          Повторяющихся одинаковых размерностей пока не обнаружено (добавьте 2+ фигуры с общими координатами или радиусами).
                        </div>
                      ) : (
                        <div className="divide-y divide-[var(--tz-outline)]/60 border border-[var(--tz-outline)] rounded bg-[var(--tz-inset)]">
                          {magicCandidates.slice(0, 6).map((cand) => {
                            const key = cand.valueCm.toFixed(2);
                            const mName = customMacroNames[key] ?? cand.suggestedMacroName;
                            return (
                              <div
                                key={key}
                                className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 font-mono tabular-nums text-[11px]"
                              >
                                <div>
                                  <span className="text-[var(--tz-syn-num)] font-semibold">
                                    {cand.valueCm.toFixed(2)} см
                                  </span>
                                  <span className="text-[var(--tz-muted)] font-sans ml-2">
                                    ({cand.occurrencesCount} вхожд.:{' '}
                                    {cand.occurrences
                                      .slice(0, 3)
                                      .map((o) => `#${o.primitiveId}.${o.paramKey}`)
                                      .join(', ')}
                                    )
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={mName}
                                    onChange={(e) =>
                                      setCustomMacroNames({ ...customMacroNames, [key]: e.target.value })
                                    }
                                    aria-label={`Имя макроса для ${key}`}
                                    className="w-28 px-2 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const res = parameterizeMagicNumberIntoPreamble(source, cand, mName);
                                      setStatusBanner(res.summaryRu);
                                      onApplyNewSource(res.nextSource, res.summaryRu);
                                    }}
                                    className="min-h-[28px] min-w-[28px] px-2.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-sans"
                                  >
                                    Вынести \\{mName}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* F11: Selective Single-Primitive Visual Diff & Revert */}
                    <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[12.5px]">
                          Поэлементный Diff ревизий и точечный возврат фигур
                        </span>
                        {pastRevisions.length > 0 && (
                          <select
                            value={compareRevIdx}
                            onChange={(e) => setCompareRevIdx(Number(e.target.value))}
                            aria-label="Сравнить с ревизией истории"
                            className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[11px]"
                          >
                            {pastRevisions.map((rev, idx) => (
                              <option key={rev.revision} value={idx}>
                                #{rev.revision} — {rev.labelRu.slice(0, 46)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      {!selectedPastRevision || !visualDiff ? (
                        <div className="text-[11px] text-[var(--tz-muted)]">
                          История изменений пока содержит только начальное состояние. Внесите правку на холсте, чтобы сравнивать и точечно возвращать отдельные фигуры без полного Undo.
                        </div>
                      ) : visualDiff.totalChanges === 0 ? (
                        <div className="text-[11px] text-[var(--tz-muted)]">
                          Фигуры совпадают с выбранной ревизией #{selectedPastRevision.revision}.
                        </div>
                      ) : (
                        <div className="divide-y divide-[var(--tz-outline)]/60 border border-[var(--tz-outline)] rounded bg-[var(--tz-inset)] font-mono tabular-nums text-[11px]">
                          {visualDiff.removed.map((rem) => (
                            <div key={`rem-${rem.id}`} className="flex items-center justify-between gap-2 px-3 py-1.5">
                              <span className="text-[var(--tz-err)]">
                                − Удалён #{rem.id} ({rem.tool})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const res = revertSinglePrimitiveFromRevision(
                                    source,
                                    selectedPastRevision.source,
                                    rem.id
                                  );
                                  setStatusBanner(res.summaryRu);
                                  if (res.ok) onApplyNewSource(res.nextSource, res.summaryRu, [rem.id]);
                                }}
                                className="min-h-[28px] min-w-[28px] px-2 py-0.5 rounded bg-[var(--tz-err-bg)] text-[var(--tz-err)] border border-[var(--tz-err-border)] font-sans"
                              >
                                Восстановить #{rem.id}
                              </button>
                            </div>
                          ))}
                          {visualDiff.modified.map((mod) => (
                            <div
                              key={`mod-${mod.current.id}`}
                              className="flex items-center justify-between gap-2 px-3 py-1.5"
                            >
                              <span className="text-[var(--tz-warn)]">
                                ~ Изменён #{mod.current.id} ({mod.current.tool})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const res = revertSinglePrimitiveFromRevision(
                                    source,
                                    selectedPastRevision.source,
                                    mod.current.id
                                  );
                                  setStatusBanner(res.summaryRu);
                                  if (res.ok)
                                    onApplyNewSource(res.nextSource, res.summaryRu, [mod.current.id]);
                                }}
                                className="min-h-[28px] min-w-[28px] px-2 py-0.5 rounded bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] border border-[var(--tz-warn-border)] font-sans"
                              >
                                Вернуть координаты #{mod.current.id}
                              </button>
                            </div>
                          ))}
                          {visualDiff.added.map((add) => (
                            <div key={`add-${add.id}`} className="flex items-center justify-between gap-2 px-3 py-1.5">
                              <span className="text-[var(--tz-ok)]">
                                + Добавлен #{add.id} ({add.tool})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const res = revertSinglePrimitiveFromRevision(
                                    source,
                                    selectedPastRevision.source,
                                    add.id
                                  );
                                  setStatusBanner(res.summaryRu);
                                  if (res.ok) onApplyNewSource(res.nextSource, res.summaryRu);
                                }}
                                className="min-h-[28px] min-w-[28px] px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-sans"
                              >
                                Убрать #{add.id}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Packages & \usetikzlibrary Interactive Checklist */}
                {activeSection === 'libraries' && (
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs" data-testid="hub-libraries-checklist">
                    <div className="space-y-2">
                      <div>
                        <h3 className="text-[13px] font-semibold text-[var(--tz-text)]">
                          Пакеты LaTeX (\usepackage&#123;...&#125;)
                        </h3>
                        <p className="text-[11px] text-[var(--tz-muted)]">
                          Отметьте нужные пакеты для подключения или отключения в преамбуле текущего документа.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {visiblePreamblePackages.map((pkg) => {
                          const isLoaded = loadedPkgSet.has(pkg.name);
                          const isVisual = VISUAL_CAPABLE_PACKAGES.has(pkg.name);
                          return (
                            <label
                              key={pkg.name}
                              data-testid={`checklist-pkg-${pkg.name}`}
                              className={`flex items-start justify-between gap-2.5 p-2.5 rounded border cursor-pointer transition-colors ${
                                isLoaded
                                  ? 'bg-[var(--tz-active)] border-[var(--tz-accent)]'
                                  : 'bg-[var(--tz-window)] border-[var(--tz-outline)] hover:border-[var(--tz-muted)]'
                              }`}
                            >
                              <div className="flex items-start gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isLoaded}
                                  onChange={() => handleToggleChecklistPackage(pkg.name)}
                                  className="mt-0.5 rounded border-[var(--tz-outline)]"
                                />
                                <div className="min-w-0">
                                  <div className="font-mono font-semibold text-[11.5px] text-[var(--tz-link)]">
                                    {pkg.name}
                                  </div>
                                  <div className="text-[11px] text-[var(--tz-muted)] leading-snug">
                                    {pkg.titleRu}
                                  </div>
                                </div>
                              </div>
                              <span className="shrink-0 px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[11px] text-[var(--tz-muted)] whitespace-nowrap">
                                {capabilityBadgeRu(isVisual)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[var(--tz-outline)]">
                      <div>
                        <h3 className="text-[13px] font-semibold text-[var(--tz-text)]">
                          Библиотеки TikZ (\usetikzlibrary&#123;...&#125;)
                        </h3>
                        <p className="text-[11px] text-[var(--tz-muted)]">
                          Включите или отключите нужные расширения ядра TikZ.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {AVAILABLE_TIKZ_LIBRARIES.map((lib) => {
                          const isLoaded = loadedLibSet.has(lib.name);
                          const isVisual = VISUAL_CAPABLE_LIBRARIES.has(lib.name);
                          return (
                            <label
                              key={lib.name}
                              data-testid={`checklist-lib-${lib.name}`}
                              className={`flex items-start justify-between gap-2.5 p-2.5 rounded border cursor-pointer transition-colors ${
                                isLoaded
                                  ? 'bg-[var(--tz-active)] border-[var(--tz-accent)]'
                                  : 'bg-[var(--tz-window)] border-[var(--tz-outline)] hover:border-[var(--tz-muted)]'
                              }`}
                            >
                              <div className="flex items-start gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isLoaded}
                                  onChange={() => handleToggleChecklistLibrary(lib.name)}
                                  className="mt-0.5 rounded border-[var(--tz-outline)]"
                                />
                                <div className="min-w-0">
                                  <div className="font-mono font-semibold text-[11.5px] text-[var(--tz-link)]">
                                    {lib.name}
                                  </div>
                                  <div className="text-[11px] text-[var(--tz-muted)] leading-snug">
                                    {lib.titleRu}
                                  </div>
                                </div>
                              </div>
                              <span className="shrink-0 px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[11px] text-[var(--tz-muted)] whitespace-nowrap">
                                {capabilityBadgeRu(isVisual)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* ST-DATA (visible ONLY when devtoolsEnabled) */}
                {devtoolsEnabled && activeSection === 'stats' && (
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 text-xs">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2.5">
                        <div className="font-semibold text-[12.5px]">
                          Аппроксимация МНК (OLS) + коридор ±σ и R²
                        </div>
                        <textarea
                          rows={5}
                          value={olsData}
                          onChange={(e) => setOlsData(e.target.value)}
                          aria-label="Экспериментальные точки X Y"
                          className="w-full px-2.5 py-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums text-xs"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={olsModel}
                            onChange={(e) => setOlsModel(e.target.value as RegressionModelKind)}
                            aria-label="Модель регрессии МНК"
                            className="min-h-[28px] px-2.5 py-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
                          >
                            <option value="linear">Линейная y = kx + b</option>
                            <option value="quadratic">Квадратичная y = ax² + bx + c</option>
                            <option value="exponential">Экспонента y = A·e^(kx)</option>
                          </select>
                          <button
                            type="button"
                            data-testid="insert-ols-fit-btn"
                            onClick={() => {
                              const res = insertLeastSquaresFitIntoSource(source, olsData, olsModel);
                              setStatusBanner(res.summaryRu);
                              onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                            }}
                            className="min-h-[28px] min-w-[28px] px-3 py-1.5 rounded bg-[var(--tz-accent)] text-white font-medium hover:opacity-95"
                          >
                            + Построить кривую МНК, точки ±σ и R²
                          </button>
                        </div>
                      </div>

                      <div className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] space-y-2.5">
                        <div className="font-semibold text-[12.5px]">
                          Статистический BoxPlot (ящик с усами) и Гистограмма
                        </div>
                        <textarea
                          rows={3}
                          value={sampleRaw}
                          onChange={(e) => setSampleRaw(e.target.value)}
                          aria-label="Выборка измерений"
                          className="w-full px-2.5 py-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums text-xs"
                        />
                        <div className="px-2.5 py-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono tabular-nums text-[11px] text-[var(--tz-muted)]">
                          N = {statsPreview.n} · Med = {statsPreview.median} · Q1 = {statsPreview.q1} · Q3 = {statsPreview.q3} · IQR = {statsPreview.iqr} · Выбросов: {statsPreview.outliers.length}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            data-testid="insert-boxplot-btn"
                            onClick={() => {
                              const res = insertStatisticalPlotIntoSource(source, sampleRaw, 'boxplot');
                              setStatusBanner(res.summaryRu);
                              onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                            }}
                            className="min-h-[28px] min-w-[28px] px-3 py-1.5 rounded bg-[var(--tz-accent)] text-white font-medium hover:opacity-95"
                          >
                            + BoxPlot (Q1–Med–Q3)
                          </button>
                          <button
                            type="button"
                            data-testid="insert-histogram-btn"
                            onClick={() => {
                              const res = insertStatisticalPlotIntoSource(source, sampleRaw, 'histogram');
                              setStatusBanner(res.summaryRu);
                              onApplyNewSource(res.nextSource, res.summaryRu, res.insertedIds);
                            }}
                            className="min-h-[28px] min-w-[28px] px-3 py-1.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-medium"
                          >
                            + Гистограмма частот
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
