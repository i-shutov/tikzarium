import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  MousePointer,
  BoxSelect,
  Ruler,
  Minus,
  MoveUpRight,
  Square,
  Circle as CircleIcon,
  Type,
  Spline,
  FileCheck2,
  AlertTriangle,
  Layers,
  Eye,
  Play,
  Copy,
  Trash2,
  Grid3x3,
  ZoomIn,
  Maximize,
  Check,
  X,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  MoveHorizontal,
  RotateCw,
  FlipHorizontal2,
  Repeat,
  Compass,
  Unlink,
  Crosshair,
  Pentagon,
  ScanLine,
  EyeOff,
  Pipette,
  SlidersHorizontal,
  GitCompareArrows,
  Link2,
  Download,
  Sparkles,
} from 'lucide-react';
import { PRIMITIVE_TOOLS } from '../domain/catalog';
import type { ToolId } from '../domain/catalog';
import { formatLatexForCanvasSketch } from '../domain/cleanLatexPreview';
import { applyAffinePoint, invertWorldDeltaToLocalCm, parsePgfKeysAst, parseTikzCoordLiteralToCm } from '../domain/tikz-cst';
import type { Affine2D, CleanParsedPrimitive } from '../domain/tikz-cst';
import {
  CanvasPdfHatchDefs,
  CanvasSyncTexFooter,
  resolveDashArray,
  resolveFillColorRgba,
  resolveHatchPatternUrl,
  resolveStrokeColorHex,
  resolveStrokeWidthPx,
} from './canvas/CanvasOverlayWidgets';
import { CanvasRulersAndGridSvg } from './canvas/CanvasRulersAndGridSvg';
import {
  CanvasPdfUnderlayLayer,
  computePdfUnderlaySvgRect,
} from './canvas/CanvasPdfUnderlayLayer';
import { CanvasCleanSceneLayer, CanvasClipGroup, collectArrowNodes } from './canvas/CanvasCleanSceneLayer';
import type { ArrowSceneStatement, CanvasPackageSceneStatement } from './canvas/CanvasCleanSceneLayer';
import { buildCanvasSceneGeometry, readScalarBasisPictureBounds, usesNonDefaultScalarBasis } from './canvas/canvasSceneGeometry';
import type { CanvasSceneStatement } from './canvas/canvasSceneGeometry';
import { CanvasRelationalSnapOverlay } from './canvas/CanvasRelationalSnapOverlay';
import { CanvasSelectionQuickBar } from './canvas/CanvasSelectionQuickBar';
import {
  ALLOWED_NODE_ANCHORS,
  computeGestureDraftPreview,
  parseDimensionToCm,
  parseDimensionWithVarsToCm,
  parsePolyPointsList,
  snapCoordinateCm,
  translateOwnedPrimitiveCm,
} from '../domain/tikzEngine';
import {
  extractNamedTikzAnchors,
  extractTikzVariables,
} from '../domain/tikzSemanticEngine';
import type { OwnedPrimitive } from '../domain/tikzEngine';
import {
  applyHandleDragToValues,
  computeSmartSnap,
  findPrimitivesInMarquee,
  getPrimitiveHandles,
  resolveSmartConnectorEndpoints,
} from '../domain/ergonomicsBundle';
import type { AlignmentMode, SnapGuide } from '../domain/ergonomicsBundle';
import {
  JOURNAL_COLUMN_GAUGES,
  computeOrthogonalConnectorPointsCm,
} from '../domain/scientificCadBundle';
import type { ColorProofMode, JournalGaugeId } from '../domain/scientificCadBundle';
import {
  buildSvgDecorationPath,
  isBeamerSpecVisibleOnSlide,
  resolveEffectiveLayer,
} from '../domain/advancedCadBundle';
import type { CadLayerId } from '../domain/advancedCadBundle';
import {
  RADIAL_PIE_SECTORS,
  buildAnnularSectorSvgPath,
  parseCornerRadiusPx,
  parseLatexToDisplayRuns,
} from '../domain/scientificNotationsAndAuditBundle';
import type { StylePassport } from '../domain/scientificNotationsAndAuditBundle';
import {
  computeThreePointArcGeometry,
  expandSelectionWithGroups,
  getPolyEdgeMidpoints,
  snapPointByGridMode,
} from '../domain/workspaceAndEngineeringStageBundle';
import type {
  CanvasGridMode,
  VisualPrimitiveDiffReport,
} from '../domain/workspaceAndEngineeringStageBundle';
import { ATOMIC_FIGURE_PROFILES } from '../domain/atomicFigureProfile';
import type {
  AtomicFigureProfileId,
  ContextualRailToolId,
} from '../domain/atomicFigureProfile';
import { PACKAGE_CANVAS_TOOLS, readRelativePackageLineMove } from '../domain/packageCanvasSemantics';
import { mapPackageSceneStatements } from './canvas/canvasPackageSelection';
import type {
  PackageCanvasToolSpec,
  PackageToolId,
  RecognizedPackageObject,
} from '../domain/packageCanvasSemantics';
import type { PdfUnderlayRenderResponse, TexEngineId } from '../domain/sourcePatchEngine';
import {
  PACKAGE_FAMILY_META,
  PACKAGE_TOOL_TECH_BADGE,
  PackageSchematicIcon,
} from './PackageSchematicIcon';
import type { CompositeCanvasLayersState } from './InspectorAndHelpPane';

export type ActiveCanvasTool =
  | ToolId
  | PackageToolId
  | 'select'
  | 'marquee'
  | 'measure'
  | 'callout'
  | 'polygon'
  | 'arc3'
  | 'digitize'
  | 'eyedropper';
export type CanvasMode = 'sketch' | 'pdf' | 'split' | 'onion';
export type GridSnapCm = 0.25 | 0.1 | 0;
export type StageBoundsPresetId = 'standard' | 'symmetric' | 'wide';

interface StageBoundsSpec {
  id: StageBoundsPresetId;
  labelRu: string;
  minXCm: number;
  maxXCm: number;
  minYCm: number;
  maxYCm: number;
}

const STAGE_BOUNDS_PRESETS: StageBoundsSpec[] = [
  { id: 'standard', labelRu: '0..6.2×3.8см', minXCm: 0, maxXCm: 6.2, minYCm: 0, maxYCm: 3.8 },
  { id: 'symmetric', labelRu: '±3.1×±1.9см (0,0)', minXCm: -3.1, maxXCm: 3.1, minYCm: -1.9, maxYCm: 1.9 },
  { id: 'wide', labelRu: '0..9.0×5.2см', minXCm: 0, maxXCm: 9.0, minYCm: 0, maxYCm: 5.2 },
];

interface CanvasStageProps {
  activeTool: ActiveCanvasTool;
  onSelectTool: (tool: ActiveCanvasTool) => void;
  canvasMode: CanvasMode;
  onChangeCanvasMode: (mode: CanvasMode) => void;
  ownedPrimitives: OwnedPrimitive[];
  selectedPrimitiveId: number | null;
  selectedPrimitiveIds: number[];
  onSelectPrimitive: (id: number | null, toggleMulti?: boolean) => void;
  onSelectMultiplePrimitives: (ids: number[]) => void;
  hoveredPrimitiveId: number | null;
  onHoverPrimitive: (id: number | null) => void;
  onCreatePrimitiveFromGesture: (
    tool: ToolId,
    startCm: { x: number; y: number },
    endCm: { x: number; y: number },
    constrainShift?: boolean,
    smartBind?: { fromNodeId?: string; toNodeId?: string }
  ) => void;
  onApplyPrimitivePatch: (primitiveId: number, nextValues: Record<string, string>, labelRu?: string) => void;
  onMovePrimitivesCm: (primitiveIds: number[], dxCm: number, dyCm: number) => void;
  onAlignSelected: (mode: AlignmentMode) => void;
  onDeleteSelectedPrimitives: () => void;
  onDuplicatePrimitive: (primitiveId: number) => void;
  onDeletePrimitive: (primitiveId: number) => void;
  onCreateCalloutFromGesture: (startCm: { x: number; y: number }, endCm: { x: number; y: number }) => void;
  onToggleCalloutOnPrimitive: (primitiveId: number) => void;
  onRotatePrimitives: (primitiveIds: number[], angleDeg: number) => void;
  onMirrorPrimitives: (primitiveIds: number[], axis: 'x' | 'y') => void;
  onDetachPrimitive: (primitiveId: number) => void;
  onQuickInsertStampAt: (stampId: string, xCm: number, yCm: number) => void;
  onOpenCadModal: (tab: 'stamps' | 'foreach' | 'pgfplots' | 'journal-palette') => void;
  onCreatePolygonFromGesture: (
    pointsCm: { xCm: number; yCm: number }[],
    closed: boolean
  ) => void;
  digitizerPointsCm: { x: number; y: number }[];
  onPickDigitizerPoint: (ptCm: { x: number; y: number }) => void;
  hiddenLayers: CadLayerId[];
  lockedLayers: CadLayerId[];
  onToggleHideLayer: (layerId: CadLayerId) => void;
  onToggleLockLayer: (layerId: CadLayerId) => void;
  activeBeamerSlide: number | null;
  onChangeActiveBeamerSlide: (slide: number | null) => void;
  journalGaugeId: JournalGaugeId;
  onChangeJournalGaugeId: (id: JournalGaugeId) => void;
  colorProofMode: ColorProofMode;
  onChangeColorProofMode: (mode: ColorProofMode) => void;
  onSyncTexJump: (clickCm: { x: number; y: number }) => void;
  referenceImageUrl: string | null;
  onClearReferenceImage: () => void;
  sourceRevision: number;
  pdfState: {
    status: 'absent' | 'current' | 'stale';
    builtRevision: number | null;
    builtAt: string | null;
    lastGoodPrimitives: OwnedPrimitive[];
    hasCustomNodesNote: string | null;
  };
  onTriggerBuild: () => void;
  onBuildPdfNow?: () => void;
  highlightedZone: boolean;
  copiedStylePassport?: StylePassport | null;
  onEyedropperClickPrimitive?: (primitiveId: number, forceSample: boolean) => void;
  onOpenOutlinerTable?: () => void;
  onInsertPolyVertexAtEdge?: (primitiveId: number, edgeIndex: number) => void;
  onDeletePolyVertexAtIndex?: (primitiveId: number, vertexIndex: number) => void;
  onTogglePolyClosed?: (primitiveId: number) => void;
  onCreateThreePointArc?: (
    p1: { x: number; y: number },
    pMid: { x: number; y: number },
    p2: { x: number; y: number }
  ) => void;
  onGroupSelected?: () => void;
  onUngroupSelected?: () => void;
  visualDiffReport?: VisualPrimitiveDiffReport | null;
  onRevertSinglePrimitiveFromDiff?: (primitiveId: number) => void;
  figureProfileId?: AtomicFigureProfileId;
  onChangeFigureProfile?: (id: AtomicFigureProfileId) => void;
  isBeamerActive?: boolean;
  onOpenProfileWorkshop?: () => void;
  selectedCstStatementId?: string | null;
  onSelectCstStatement?: (statementId: string | null, packageObjectId?: string) => void;
  selectedCleanPrimitive?: CleanParsedPrimitive | null;
  onPatchCleanPrimitive?: (statementId: string, values: Record<string, string>) => void;
  onDuplicateCleanPrimitive?: (statementId: string) => void;
  onCopyCleanTikz?: (statementId: string) => void;
  onDeleteCstStatement?: (statementId: string) => void;
  showLayersDockShortcut?: boolean;
  onJumpToLine?: (line: number) => void;
  packageObjects?: RecognizedPackageObject[];
  selectedPackageObjectId?: string | null;
  selectedPackageObject?: RecognizedPackageObject | null;
  onSelectPackageObject?: (objectId: string | null) => void;
  onCreatePackageObjectFromGesture?: (
    toolId: PackageToolId,
    startCm: { x: number; y: number },
    endCm: { x: number; y: number }
  ) => void;
  onMovePackageObjectCm?: (objectId: string, dxCm: number, dyCm: number, statementId?: string) => void;
  onDeletePackageObject?: (objectId: string) => void;
  pdfUnderlay?: {
    enabled: boolean;
    loading: boolean;
    opacity: number;
    response: PdfUnderlayRenderResponse | null;
  };
  onTogglePdfUnderlay?: () => void;
  onChangePdfUnderlayOpacity?: (opacity: number) => void;
  onDownloadRenderedPdf?: () => void;
  source?: string;
  sourceRevisionKey: string;
  onStageBoundsChange?: (bounds: {
    minXCm: number;
    maxXCm: number;
    minYCm: number;
    maxYCm: number;
  }) => void;
  compositeLayers?: CompositeCanvasLayersState;
  onChangeCompositeLayers?: (patch: Partial<CompositeCanvasLayersState>) => void;
  onOpenLayersObjectsDock?: () => void;
  texEngine?: TexEngineId;
  showCanvasPackageBar?: boolean;
  enabledCanvasFamilies?: readonly ('circuitikz' | 'chemfig' | 'pgfplots' | 'physics-optics' | 'mechanics' | 'automata')[];
  onOpenToolset?: () => void;
}

const TOOL_ICONS: Record<ToolId, React.ComponentType<{ className?: string }>> = {
  line: Minus,
  arrow: MoveUpRight,
  rectangle: Square,
  circle: CircleIcon,
  node: Type,
  cubic: Spline,
};

const PX_PER_CM = 100;

export const CanvasStage: React.FC<CanvasStageProps> = ({
  activeTool,
  onSelectTool,
  canvasMode,
  onChangeCanvasMode,
  ownedPrimitives,
  selectedPrimitiveId,
  selectedPrimitiveIds,
  onSelectPrimitive,
  onSelectMultiplePrimitives,
  hoveredPrimitiveId,
  onHoverPrimitive,
  onCreatePrimitiveFromGesture,
  onApplyPrimitivePatch,
  onMovePrimitivesCm,
  onAlignSelected,
  onDeleteSelectedPrimitives,
  onDuplicatePrimitive,
  onDeletePrimitive,
  onCreateCalloutFromGesture,
  onToggleCalloutOnPrimitive,
  onRotatePrimitives,
  onMirrorPrimitives,
  onDetachPrimitive,
  onQuickInsertStampAt,
  onOpenCadModal,
  onCreatePolygonFromGesture,
  digitizerPointsCm,
  onPickDigitizerPoint,
  hiddenLayers,
  lockedLayers,
  activeBeamerSlide,
  onChangeActiveBeamerSlide,
  journalGaugeId,
  onChangeJournalGaugeId,
  colorProofMode,
  onChangeColorProofMode,
  onSyncTexJump,
  referenceImageUrl,
  sourceRevision,
  pdfState,
  onTriggerBuild,
  onBuildPdfNow,
  highlightedZone,
  copiedStylePassport,
  onEyedropperClickPrimitive,
  onInsertPolyVertexAtEdge,
  onDeletePolyVertexAtIndex,
  onTogglePolyClosed,
  onCreateThreePointArc,
  onGroupSelected,
  onUngroupSelected,
  visualDiffReport,
  onRevertSinglePrimitiveFromDiff,
  figureProfileId = 'core-geometry',
  onChangeFigureProfile,
  isBeamerActive = false,
  onOpenProfileWorkshop,
  selectedCstStatementId = null,
  onSelectCstStatement,
  selectedCleanPrimitive = null,
  onPatchCleanPrimitive,
  onDuplicateCleanPrimitive,
  onCopyCleanTikz,
  onDeleteCstStatement,
  showLayersDockShortcut = false,
  onJumpToLine,
  packageObjects = [],
  selectedPackageObjectId = null,
  selectedPackageObject = null,
  onSelectPackageObject,
  onCreatePackageObjectFromGesture,
  onMovePackageObjectCm,
  onDeletePackageObject,
  pdfUnderlay,
  onTogglePdfUnderlay,
  onChangePdfUnderlayOpacity,
  onDownloadRenderedPdf,
  source = '',
  sourceRevisionKey,
  onStageBoundsChange,
  compositeLayers = {
    vectorVisible: true,
    vectorOpacity: 1,
    referenceVisible: true,
    referenceOpacity: 0.38,
    gridVisible: true,
    gridOpacity: 1,
  },
  onChangeCompositeLayers,
  onOpenLayersObjectsDock,
  texEngine = 'xelatex',
  showCanvasPackageBar = true,
  enabledCanvasFamilies,
  onOpenToolset,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pdfSvgRef = useRef<SVGSVGElement | null>(null);
  const sketchContainerRef = useRef<HTMLDivElement | null>(null);
  const viewPopoverContainerRef = useRef<HTMLDivElement | null>(null);
  const underlayPopoverContainerRef = useRef<HTMLDivElement | null>(null);
  const tikzVars = useMemo(() => extractTikzVariables(source).values, [source]);
  const namedTikzAnchors = useMemo(
    () => extractNamedTikzAnchors(source, ownedPrimitives, tikzVars).filter((a) => a.kind !== 'anchor'),
    [source, ownedPrimitives, tikzVars]
  );
  const anchorByName = useMemo(() => {
    const map = new Map<string, { xCm: number; yCm: number }>();
    for (const a of namedTikzAnchors) map.set(a.name, { xCm: a.xCm, yCm: a.yCm });
    return map;
  }, [namedTikzAnchors]);
  const resolveRefPointCm = (refRaw: string | undefined): { xCm: number; yCm: number } | null => {
    if (!refRaw) return null;
    const t = refRaw.trim();
    const ortho = /^([A-Za-z][A-Za-z0-9_.-]*)\s*(\|-|-\|)\s*([A-Za-z][A-Za-z0-9_.-]*)$/.exec(t);
    if (ortho) {
      const a = anchorByName.get(ortho[1].split('.')[0]);
      const b = anchorByName.get(ortho[3].split('.')[0]);
      if (a && b) {
        return ortho[2] === '|-' ? { xCm: a.xCm, yCm: b.yCm } : { xCm: b.xCm, yCm: a.yCm };
      }
    }
    return anchorByName.get(t.split('.')[0]) ?? null;
  };
  const dimCm = (raw: string | undefined, fallback: number): number =>
    parseDimensionWithVarsToCm(raw, tikzVars) ?? fallback;
  const [cursorCm, setCursorCm] = useState<{
    x: number;
    y: number;
    polarRadiusCm?: number;
    polarAngleDeg?: number;
  }>({ x: 0, y: 0 });
  const [gridSnap, setGridSnap] = useState<GridSnapCm>(0.1);
  const [gridMode, setGridMode] = useState<CanvasGridMode>('cartesian');
  const [smartSnapEnabled, setSmartSnapEnabled] = useState<boolean>(true);
  const [boundsPresetId, setBoundsPresetId] = useState<StageBoundsPresetId>('standard');
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [panOffsetSvg, setPanOffsetSvg] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [onionOpacity, setOnionOpacity] = useState<0.3 | 0.55 | 0.8>(0.55);
  const [isCanvasHovered, setIsCanvasHovered] = useState<boolean>(false);
  const [spaceHeld, setSpaceHeld] = useState<boolean>(false);
  const [shiftHeld, setShiftHeld] = useState<boolean>(false);
  const [viewPopoverOpen, setViewPopoverOpen] = useState<boolean>(false);
  const [pdfUnderlayPopoverOpen, setPdfUnderlayPopoverOpen] = useState<boolean>(false);
  const [splitOrientation, setSplitOrientation] = useState<'horizontal' | 'vertical'>('horizontal');
  const [showVisualDiffOverlay, setShowVisualDiffOverlay] = useState<boolean>(false);
  const [showAllRailTools, setShowAllRailTools] = useState<boolean>(false);
  const [pkgFamilyId, setPkgFamilyId] = useState<PackageCanvasToolSpec['familyId'] | 'none'>('none');
  const [packagePaletteExpanded, setPackagePaletteExpanded] = useState<boolean>(false);
  const [cleanHandleDrag, setCleanHandleDrag] = useState<{
    statementId: string;
    handleKey: 'start' | 'end' | 'radius';
    startXCm: number;
    startYCm: number;
    xCm: number;
    yCm: number;
    moved: boolean;
    origCenterX?: number;
    origCenterY?: number;
  } | null>(null);
  const cleanHandleDragRef = useRef<{
    statementId: string;
    handleKey: 'start' | 'end' | 'radius';
    startXCm: number;
    startYCm: number;
    xCm: number;
    yCm: number;
    moved: boolean;
    origCenterX?: number;
    origCenterY?: number;
  } | null>(null);
  cleanHandleDragRef.current = cleanHandleDrag;
  const [pkgMoveDrag, setPkgMoveDrag] = useState<{
    objectId: string;
    sourceAtPointerDown: string;
    revisionAtPointerDown: string;
    localTransform?: Affine2D;
    statementId?: string;
    relativeLine: boolean;
    originCm: { x: number; y: number };
    deltaCm: { x: number; y: number };
    moved: boolean;
  } | null>(null);
  const quickBarWrapRef = useRef<HTMLDivElement | null>(null);
  const [quickBarLayoutTick, setQuickBarLayoutTick] = useState<number>(0);

  useEffect(() => {
    const bump = () => setQuickBarLayoutTick((t) => (t + 1) % 1_000_000);
    bump();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(bump);
    if (sketchContainerRef.current) ro.observe(sketchContainerRef.current);
    if (quickBarWrapRef.current) ro.observe(quickBarWrapRef.current);
    return () => ro.disconnect();
  }, [
    selectedPrimitiveIds.length,
    selectedCleanPrimitive?.statementId,
    selectedPackageObjectId,
    canvasMode,
  ]);

  useEffect(() => {
    if (figureProfileId === 'plots-stats') setPkgFamilyId('pgfplots');
    else if (figureProfileId === 'circuits-control') setPkgFamilyId('circuitikz');
    else if (figureProfileId === 'optics-mechanics') setPkgFamilyId('physics-optics');
    else if (figureProfileId === 'flowchart-graphs') setPkgFamilyId('automata');
    else setPkgFamilyId('none');
  }, [figureProfileId]);

  useEffect(() => {
    if (!pdfUnderlayPopoverOpen) return;
    const handlePointerDownOutside = (ev: MouseEvent) => {
      if (
        underlayPopoverContainerRef.current &&
        !underlayPopoverContainerRef.current.contains(ev.target as Node)
      ) {
        setPdfUnderlayPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDownOutside);
    return () => window.removeEventListener('mousedown', handlePointerDownOutside);
  }, [pdfUnderlayPopoverOpen]);

  useEffect(() => {
    if (canvasMode === 'pdf' || canvasMode === 'split') {
      setPdfUnderlayPopoverOpen(false);
    }
    if (canvasMode === 'pdf') {
      setViewPopoverOpen(false);
    }
  }, [canvasMode]);

  useEffect(() => {
    if (!viewPopoverOpen) return;
    const handlePointerDownOutside = (ev: MouseEvent) => {
      if (
        viewPopoverContainerRef.current &&
        !viewPopoverContainerRef.current.contains(ev.target as Node)
      ) {
        setViewPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDownOutside);
    return () => window.removeEventListener('mousedown', handlePointerDownOutside);
  }, [viewPopoverOpen]);

  const activeProfileSpec = useMemo(
    () =>
      ATOMIC_FIGURE_PROFILES.find((p) => p.id === figureProfileId) ??
      ATOMIC_FIGURE_PROFILES[0],
    [figureProfileId]
  );

  const isContextualToolVisible = (toolId: ContextualRailToolId): boolean =>
    showAllRailTools ||
    activeTool === toolId ||
    activeProfileSpec.contextualRailTools.includes(toolId);

  // Gesture states: drawing, marquee, measure, pan, move, or handle-drag
  const [dragStart, setDragStart] = useState<{ x: number; y: number; startNodeId?: string } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number; endNodeId?: string } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const [measureRay, setMeasureRay] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const [panDrag, setPanDrag] = useState<{
    startClientX: number;
    startClientY: number;
    origPan: { x: number; y: number };
  } | null>(null);
  const [moveDrag, setMoveDrag] = useState<{
    ids: number[];
    originCm: { x: number; y: number };
    deltaCm: { x: number; y: number };
  } | null>(null);
  const [handleDrag, setHandleDrag] = useState<{
    primitiveId: number;
    handleId: string;
    currentValues: Record<string, string>;
    snappedNodeId?: string;
  } | null>(null);
  const [activeGuides, setActiveGuides] = useState<SnapGuide[]>([]);
  const [polyDraftPts, setPolyDraftPts] = useState<{ xCm: number; yCm: number }[]>([]);
  const [arc3DraftPts, setArc3DraftPts] = useState<{ x: number; y: number }[]>([]);

  // P34 + P60: Screen-space radial pie-menu + context list overlay (immune to SVG zoom distortion)
  const [contextMenu, setContextMenu] = useState<{
    localX: number;
    localY: number;
    clickCm: { x: number; y: number };
    primitiveId: number | null;
    mode: 'pie' | 'list';
  } | null>(null);

  // P08: Inline quick node editor bar on double-click
  const [inlineNodeEdit, setInlineNodeEdit] = useState<{
    primitiveId: number;
    content: string;
    mode: 'math' | 'text';
    anchor: string;
    nodeId: string;
  } | null>(null);

  // Auto-expand sheet to wide (0..9.0cm) when 86mm IEEE column gauge is turned on
  useEffect(() => {
    if (journalGaugeId === 'ieee-1col' && boundsPresetId === 'standard') {
      setBoundsPresetId('wide');
      setPanOffsetSvg({ x: 0, y: 0 });
    }
  }, [boundsPresetId, journalGaugeId]);

  const activeJournalGauge = useMemo(
    () => JOURNAL_COLUMN_GAUGES.find((g) => g.id === journalGaugeId) ?? JOURNAL_COLUMN_GAUGES[0],
    [journalGaugeId]
  );

  const stageBounds = useMemo(() => {
    const preset = STAGE_BOUNDS_PRESETS.find((b) => b.id === boundsPresetId) ?? STAGE_BOUNDS_PRESETS[0];
    let minX = preset.minXCm;
    let maxX = preset.maxXCm;
    let minY = preset.minYCm;
    let maxY = preset.maxYCm;
    const expandPoint = (xCm: number, yCm: number, pad: number) => {
      if (!Number.isFinite(xCm) || !Number.isFinite(yCm)) return;
      if (xCm - pad < minX) {
        minX = Math.max(-12, Math.floor((xCm - pad) * 2) / 2);
      }
      if (xCm + pad > maxX) {
        maxX = Math.min(18, Math.ceil((xCm + pad) * 2) / 2);
      }
      if (yCm - pad < minY) {
        minY = Math.max(-12, Math.floor((yCm - pad) * 2) / 2);
      }
      if (yCm + pad > maxY) {
        maxY = Math.min(14, Math.ceil((yCm + pad) * 2) / 2);
      }
    };
    for (const prim of ownedPrimitives) {
      const pad =
        prim.tool === 'circle'
          ? Math.max(0.5, (parseDimensionToCm(prim.values.radius) ?? 0.6) + 0.3)
          : 0.6;
      for (const h of getPrimitiveHandles(prim)) {
        expandPoint(h.xCm, h.yCm, pad);
      }
    }
    const authoredBounds = source && readScalarBasisPictureBounds(source);
    if (authoredBounds) {
      for (const point of authoredBounds) expandPoint(point.x, point.y, 0.6);
    } else {
      for (const pkg of packageObjects) {
        const pad =
          pkg.kind === 'clean-circle' || pkg.kind === 'automata-state'
            ? Math.max(0.5, (pkg.radiusCm ?? 0.42) + 0.3)
            : 0.6;
        expandPoint(pkg.x1Cm, pkg.y1Cm, pad);
        expandPoint(pkg.x2Cm, pkg.y2Cm, pad);
      }
    }
    const underlayBounds = pdfUnderlay?.response?.underlayBoundsCm;
    if (
      underlayBounds &&
      underlayBounds.length === 4 &&
      underlayBounds.every((v) => Number.isFinite(v))
    ) {
      expandPoint(underlayBounds[0], underlayBounds[1], 0.3);
      expandPoint(underlayBounds[2], underlayBounds[3], 0.3);
    }
    const expanded =
      minX !== preset.minXCm ||
      maxX !== preset.maxXCm ||
      minY !== preset.minYCm ||
      maxY !== preset.maxYCm;
    return {
      ...preset,
      minXCm: minX,
      maxXCm: maxX,
      minYCm: minY,
      maxYCm: maxY,
      labelRu: expanded ? `${minX}..${maxX}×${minY}..${maxY}см` : preset.labelRu,
    };
  }, [boundsPresetId, ownedPrimitives, packageObjects, pdfUnderlay?.response?.underlayBoundsCm, source]);

  useEffect(() => {
    onStageBoundsChange?.({
      minXCm: stageBounds.minXCm,
      maxXCm: stageBounds.maxXCm,
      minYCm: stageBounds.minYCm,
      maxYCm: stageBounds.maxYCm,
    });
  }, [onStageBoundsChange, stageBounds]);

  const baseW = (stageBounds.maxXCm - stageBounds.minXCm) * PX_PER_CM;
  const baseH = (stageBounds.maxYCm - stageBounds.minYCm) * PX_PER_CM;
  const zoomFactor = Math.max(0.5, Math.min(2.2, zoomPercent / 100));
  const vbW = +(baseW / zoomFactor).toFixed(1);
  const vbH = +(baseH / zoomFactor).toFixed(1);
  const vbX = +((baseW - vbW) / 2 + panOffsetSvg.x).toFixed(1);
  const vbY = +((baseH - vbH) / 2 + panOffsetSvg.y).toFixed(1);

  useEffect(() => {
    if (!cleanHandleDrag) return;
    const onMove = (ev: PointerEvent) => {
      const svg = svgRef.current;
      const cur = cleanHandleDragRef.current;
      if (!svg || !cur) return;
      const rect = svg.getBoundingClientRect();
      const normX = (ev.clientX - rect.left) / Math.max(1, rect.width);
      const normY = (ev.clientY - rect.top) / Math.max(1, rect.height);
      const svgX = vbX + normX * vbW;
      const svgY = vbY + normY * vbH;
      let xCm = stageBounds.minXCm + svgX / PX_PER_CM;
      let yCm = stageBounds.maxYCm - svgY / PX_PER_CM;
      if (gridSnap > 0) {
        xCm = Math.round(xCm / gridSnap) * gridSnap;
        yCm = Math.round(yCm / gridSnap) * gridSnap;
      }
      const nextX = +xCm.toFixed(2);
      const nextY = +yCm.toFixed(2);
      const moved =
        cur.moved ||
        Math.hypot(nextX - cur.startXCm, nextY - cur.startYCm) >= 0.01;
      setCleanHandleDrag({ ...cur, xCm: nextX, yCm: nextY, moved });
    };
    const onUp = () => {
      const cur = cleanHandleDragRef.current;
      setCleanHandleDrag(null);
      if (!cur || !onPatchCleanPrimitive || !cur.moved) return;
      if (cur.handleKey === 'radius') {
        const cx = cur.origCenterX ?? 0;
        const cy = cur.origCenterY ?? 0;
        const rCm = Math.max(0.1, Math.hypot(cur.xCm - cx, cur.yCm - cy));
        onPatchCleanPrimitive(cur.statementId, { radius: `${rCm.toFixed(2)}cm` });
      } else if (cur.handleKey === 'start') {
        onPatchCleanPrimitive(cur.statementId, {
          start_x: `${cur.xCm.toFixed(2)}cm`,
          start_y: `${cur.yCm.toFixed(2)}cm`,
        });
      } else if (cur.handleKey === 'end') {
        onPatchCleanPrimitive(cur.statementId, {
          end_x: `${cur.xCm.toFixed(2)}cm`,
          end_y: `${cur.yCm.toFixed(2)}cm`,
        });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    Boolean(cleanHandleDrag),
    gridSnap,
    onPatchCleanPrimitive,
    stageBounds.minXCm,
    stageBounds.maxYCm,
    vbH,
    vbW,
    vbX,
    vbY,
  ]);

  const cmToSvgX = (cm: number): number =>
    Math.round((cm - stageBounds.minXCm) * PX_PER_CM * 10) / 10;

  const cmToSvgY = (cm: number): number =>
    Math.round((stageBounds.maxYCm - cm) * PX_PER_CM * 10) / 10;

  const clipPrefix = 'tz-canvas-' + useId();
  const sceneGeometry = useMemo(() => buildCanvasSceneGeometry(
    source ?? '',
    (x) => (x - stageBounds.minXCm) * PX_PER_CM,
    (y) => (stageBounds.maxYCm - y) * PX_PER_CM,
    PX_PER_CM,
  ), [source, stageBounds.minXCm, stageBounds.maxYCm]);
  const arrowNodes = useMemo(() => collectArrowNodes(source ?? '', sceneGeometry), [source, sceneGeometry]);
  const arrowNodesById = useMemo(() => new Map(arrowNodes.map((item) => [item.statement.id, item])), [arrowNodes]);
  const packageSceneStatements = useMemo(
    () => mapPackageSceneStatements(source ?? '', packageObjects, sceneGeometry.byLine),
    [packageObjects, sceneGeometry, source],
  );
  const renderedSceneIds = useMemo(() => new Set(sceneGeometry.paths.map(({ statement }) => statement.id)), [sceneGeometry]);
  // Keep the clipped paths and package objects in one paint and hit-testing order.
  const hasResolvedClips = sceneGeometry.clips.length > 0;
  const paintInSceneOrderWithoutClips = useMemo(() => arrowNodes.length > 0 || sceneGeometry.hasExplicitLayerOrder ||
    packageObjects.some((object) => {
      if (object.kind !== 'clean-line' || !object.props?.hasRelativeCoords) return false;
      const item = packageSceneStatements.get(object.objectId);
      return item?.raw.trim() === object.rawSnippet.trim() && renderedSceneIds.has(item.statement.id);
    }), [arrowNodes.length, sceneGeometry.hasExplicitLayerOrder, packageObjects, packageSceneStatements, renderedSceneIds]);
  const paintInSceneOrder = paintInSceneOrderWithoutClips || hasResolvedClips;
  const suppressedPackagePaths = useMemo(() => new Set(packageObjects.filter((obj) => {
    const item = packageSceneStatements.get(obj.objectId);
    if (!item?.graph || !renderedSceneIds.has(item.statement.id) || item.raw.trim() !== obj.rawSnippet.trim()) return false;
    if (!paintInSceneOrder && !item.transform && item.clipIds.length === 0) return false;
    const commands = item.d?.match(/[A-Z]/g)?.join('');
    // An unresolved coordinate can leave only part of the SVG path command sequence.
    const hasCompleteGeometry = (obj.kind === 'clean-rect' && commands === 'MLLLZ') ||
        (obj.kind === 'clean-circle' && commands === 'MMAAZ') ||
        (obj.kind === 'clean-line' && commands === 'ML');
    if (!hasCompleteGeometry) return false;
    const { action, optionsRaw } = item.graph;
    const options = optionsRaw ? parsePgfKeysAst(optionsRaw.slice(1, -1)) : [];
    const draw = options.find(({ keyName }) => keyName === 'draw');
    const fill = options.find(({ keyName }) => keyName === 'fill');
    const pattern = options.find(({ keyName }) => keyName === 'pattern');
    const drawn = draw ? draw.valueRaw !== 'none' : action !== 'fill';
    const filled = fill ? fill.valueRaw !== 'none' : action === 'fill' || action === 'filldraw';
    return drawn || filled || resolveHatchPatternUrl(pattern?.valueRaw, 'sketch-hatch') !== undefined;
  }).map((obj) => obj.objectId)), [packageObjects, packageSceneStatements, renderedSceneIds, paintInSceneOrder]);
  const replacedArrowPackages = useMemo(() => new Set(packageObjects.filter((object) => {
    const item = packageSceneStatements.get(object.objectId);
    return object.kind === 'clean-node' && item && item.raw.trim() === object.rawSnippet.trim() &&
      arrowNodesById.has(item.statement.id);
  }).map(({ objectId }) => objectId)), [packageObjects, packageSceneStatements, arrowNodesById]);
  const orderedPackageObjects = useMemo(() => {
    const ordered = new Map<string, { object: RecognizedPackageObject; item: CanvasPackageSceneStatement }>();
    if (!paintInSceneOrder) return ordered;
    for (const object of packageObjects) {
      const { kind, objectId } = object;
      if (kind !== 'clean-node' && kind !== 'clean-arrow' && kind !== 'clean-rect' &&
          kind !== 'clean-circle' && kind !== 'clean-line') continue;
      const item = packageSceneStatements.get(objectId);
      if (!item || item.raw.trim() !== object.rawSnippet.trim() || item.isClip || item.unsupportedClip || item.sourceOnlyProjection || usesNonDefaultScalarBasis(item.ctm) ||
          replacedArrowPackages.has(objectId) || suppressedPackagePaths.has(objectId)) continue;
      ordered.set(objectId, { object, item: { ...item, packageObjectId: objectId } });
    }
    return ordered;
  }, [paintInSceneOrder, packageObjects, packageSceneStatements, replacedArrowPackages, suppressedPackagePaths]);
  const orderedPackageItems = useMemo(() => Array.from(orderedPackageObjects.values(), ({ item }) => item), [orderedPackageObjects]);
  const draggableSceneObjects = useMemo(() => new Map(packageObjects.flatMap((object) => {
    const item = packageSceneStatements.get(object.objectId);
    return item && !item.sourceOnlyProjection && !usesNonDefaultScalarBasis(item.ctm) &&
      (suppressedPackagePaths.has(object.objectId) || replacedArrowPackages.has(object.objectId))
      ? [[item.statement.id, object] as const] : [];
  })), [packageObjects, packageSceneStatements, suppressedPackagePaths, replacedArrowPackages]);
  const interiorDragIds = useMemo(() => {
    if (!hasResolvedClips || paintInSceneOrderWithoutClips) return undefined;
    // These outlines formerly used a package hit area that included their interiors.
    const ids = new Set<string>();
    for (const [statementId, object] of draggableSceneObjects) {
      const item = packageSceneStatements.get(object.objectId);
      if ((object.kind === 'clean-rect' || object.kind === 'clean-circle') &&
          item && !item.transform && item.clipIds.length === 0) ids.add(statementId);
    }
    return ids;
  }, [hasResolvedClips, paintInSceneOrderWithoutClips, draggableSceneObjects, packageSceneStatements]);
  const movingCstPath = pkgMoveDrag ? packageSceneStatements.get(pkgMoveDrag.objectId) : undefined;
  const movingScopedPath = pkgMoveDrag && movingCstPath && draggableSceneObjects.has(movingCstPath.statement.id)
    ? { statementId: movingCstPath.statement.id, dx: pkgMoveDrag.deltaCm.x, dy: pkgMoveDrag.deltaCm.y }
    : undefined;
  const excludedCstPaths = movingCstPath && !movingScopedPath ? new Set([movingCstPath.statement.id]) : undefined;
  const selectedSceneStatement = selectedCleanPrimitive
    ? sceneGeometry.byLine.get(selectedCleanPrimitive.lineNumber)?.find(({ statement }) => statement.id === selectedCleanPrimitive.statementId)
    : undefined;

  // Global keyboard modifiers for Space+drag pan & Escape gesture cancel
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const interactiveTarget = ev.target instanceof Element &&
        ev.target.closest('input, textarea, select, button, summary, a[href], [contenteditable="true"], [role="button"], [role="tab"], [role="separator"]');
      if (ev.code === 'Space' && !ev.defaultPrevented && !interactiveTarget && isCanvasHovered) {
        ev.preventDefault();
        setSpaceHeld(true);
      }
      if (ev.key === 'Shift') setShiftHeld(true);
      if (ev.key === 'Escape') {
        setDragStart(null);
        setDragCurrent(null);
        setMarqueeBox(null);
        setMeasureRay(null);
        setMoveDrag(null);
        setHandleDrag(null);
        setActiveGuides([]);
        setInlineNodeEdit(null);
        setContextMenu(null);
        setPolyDraftPts([]);
        setArc3DraftPts([]);
        setPkgMoveDrag(null);
        setCleanHandleDrag(null);
        setViewPopoverOpen(false);
      }
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') setSpaceHeld(false);
      if (ev.key === 'Shift') setShiftHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [isCanvasHovered]);

  useEffect(() => {
    setContextMenu(null);
  }, [zoomPercent, canvasMode]);

  const isPackageCanvasTool = (t: ActiveCanvasTool): t is PackageToolId =>
    typeof t === 'string' && t.startsWith('pkg:');

  const isDrawingPrimitiveTool = (t: ActiveCanvasTool): t is ToolId =>
    !isPackageCanvasTool(t) &&
    t !== 'select' &&
    t !== 'marquee' &&
    t !== 'measure' &&
    t !== 'callout' &&
    t !== 'polygon' &&
    t !== 'arc3' &&
    t !== 'digitize' &&
    t !== 'eyedropper';

  const draftPreview = useMemo(() => {
    if (activeTool === 'callout' && dragStart && dragCurrent) {
      return computeGestureDraftPreview('line', dragStart, dragCurrent, {
        constrainShift: shiftHeld,
        forCommit: false,
        stageWidthCm: stageBounds.maxXCm,
        stageHeightCm: stageBounds.maxYCm,
      });
    }
    if (!isDrawingPrimitiveTool(activeTool)) return null;
    if (dragStart && dragCurrent) {
      return computeGestureDraftPreview(activeTool, dragStart, dragCurrent, {
        constrainShift: shiftHeld,
        forCommit: false,
        stageWidthCm: stageBounds.maxXCm,
        stageHeightCm: stageBounds.maxYCm,
      });
    }
    if (activeTool === 'node' && isCanvasHovered && !spaceHeld) {
      return computeGestureDraftPreview('node', cursorCm, cursorCm, {
        constrainShift: false,
        forCommit: false,
        stageWidthCm: stageBounds.maxXCm,
        stageHeightCm: stageBounds.maxYCm,
      });
    }
    return null;
  }, [activeTool, cursorCm, dragCurrent, dragStart, isCanvasHovered, shiftHeld, spaceHeld, stageBounds]);

  const gridOriginCm = useMemo(
    () => ({
      x: +((stageBounds.minXCm + stageBounds.maxXCm) / 2).toFixed(2),
      y: +((stageBounds.minYCm + stageBounds.maxYCm) / 2).toFixed(2),
    }),
    [stageBounds]
  );

  const rawClientPointCm = (clientX: number, clientY: number) => {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix) return null;
    const position = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return {
      x: Math.max(stageBounds.minXCm, Math.min(stageBounds.maxXCm, stageBounds.minXCm + position.x / PX_PER_CM)),
      y: Math.max(stageBounds.minYCm, Math.min(stageBounds.maxYCm, stageBounds.maxYCm - position.y / PX_PER_CM)),
    };
  };

  const clientToCm = (
    clientX: number,
    clientY: number,
    applyGridSnap = true
  ): { x: number; y: number; polarRadiusCm?: number; polarAngleDeg?: number } => {
    const point = rawClientPointCm(clientX, clientY);
    if (!point) return { x: 1, y: 1 };
    const snapped = snapPointByGridMode(
      point,
      gridMode,
      applyGridSnap ? gridSnap : 0,
      gridOriginCm
    );
    return {
      x: Math.max(stageBounds.minXCm, Math.min(stageBounds.maxXCm, snapped.x)),
      y: Math.max(stageBounds.minYCm, Math.min(stageBounds.maxYCm, snapped.y)),
      polarRadiusCm: snapped.polarRadiusCm,
      polarAngleDeg: snapped.polarAngleDeg,
    };
  };

  const resolvePointWithSmartSnap = (
    clientX: number,
    clientY: number,
    excludeIds: number[] = [],
    snapAbsolutePoint = true,
  ): { pt: { x: number; y: number }; guides: SnapGuide[]; snappedNodeId?: string } => {
    const gridPt = snapAbsolutePoint ? clientToCm(clientX, clientY)
      : rawClientPointCm(clientX, clientY) ?? { x: 1, y: 1 };
    if (!smartSnapEnabled) {
      return { pt: gridPt, guides: [] };
    }
    const rawPt = snapAbsolutePoint ? clientToCm(clientX, clientY, false) : gridPt;
    const smart = computeSmartSnap(rawPt, ownedPrimitives, excludeIds, 0.13);
    return {
      pt: {
        x: smart.guides.some((g) => g.axis === 'x') ? smart.snappedCm.x : gridPt.x,
        y: smart.guides.some((g) => g.axis === 'y') ? smart.snappedCm.y : gridPt.y,
      },
      guides: smart.guides,
      snappedNodeId: smart.snappedNodeId,
    };
  };

  const handleWheelZoom = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && Math.abs(e.deltaY) < 4) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 15 : -15;
    setZoomPercent((prev) => Math.max(50, Math.min(200, prev + step)));
  };

  const handleFitView = () => {
    setZoomPercent(100);
    setPanOffsetSvg({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // Ignore right-click in pointerDown (handled by onContextMenu P34/P60)
    if (e.button === 2) return;
    if (contextMenu) {
      if (
        (e.target as Element | null)?.closest(
          '[data-testid="canvas-context-menu"], [data-testid="canvas-radial-pie-menu"]'
        )
      ) {
        return;
      }
      setContextMenu(null);
    }

    // P04: Middle button or Space+drag initiates smooth viewport pan
    if (e.button === 1 || spaceHeld) {
      e.preventDefault();
      setPanDrag({
        startClientX: e.clientX,
        startClientY: e.clientY,
        origPan: { ...panOffsetSvg },
      });
      return;
    }

    if (activeTool === 'eyedropper') {
      return;
    }

    if (activeTool === 'digitize') {
      const pt = clientToCm(e.clientX, e.clientY, false);
      onPickDigitizerPoint(pt);
      return;
    }

    if (activeTool === 'arc3') {
      const { pt, guides } = resolvePointWithSmartSnap(e.clientX, e.clientY);
      setActiveGuides(guides);
      if (arc3DraftPts.length < 2) {
        setArc3DraftPts((prev) => [...prev, { x: pt.x, y: pt.y }]);
      } else {
        onCreateThreePointArc?.(arc3DraftPts[0], arc3DraftPts[1], { x: pt.x, y: pt.y });
        setArc3DraftPts([]);
      }
      return;
    }

    if (activeTool === 'polygon') {
      const { pt, guides } = resolvePointWithSmartSnap(e.clientX, e.clientY);
      setActiveGuides(guides);
      if (polyDraftPts.length >= 3) {
        const first = polyDraftPts[0];
        if (Math.hypot(pt.x - first.xCm, pt.y - first.yCm) <= 0.24) {
          onCreatePolygonFromGesture(polyDraftPts, true);
          setPolyDraftPts([]);
          return;
        }
      }
      setPolyDraftPts((prev) => [...prev, { xCm: pt.x, yCm: pt.y }]);
      return;
    }

    if (activeTool === 'marquee') {
      const pt = clientToCm(e.clientX, e.clientY, false);
      setMarqueeBox({ a: pt, b: pt });
      return;
    }

    if (activeTool === 'measure') {
      const { pt, guides } = resolvePointWithSmartSnap(e.clientX, e.clientY);
      setActiveGuides(guides);
      setMeasureRay({ a: pt, b: pt });
      return;
    }

    if (activeTool === 'select') {
      if (e.target === svgRef.current || (e.target as Element).getAttribute('data-bg-surface') === 'true') {
        if (!e.shiftKey) {
          onSelectPrimitive(null);
          onSelectPackageObject?.(null);
          onSelectCstStatement?.(null);
        }
        // Dragging on empty canvas in select mode starts marquee lasso (P03)!
        const pt = clientToCm(e.clientX, e.clientY, false);
        setMarqueeBox({ a: pt, b: pt });
      }
      return;
    }

    setShiftHeld(e.shiftKey);
    const { pt, guides, snappedNodeId } = resolvePointWithSmartSnap(e.clientX, e.clientY);
    setActiveGuides(guides);
    setDragStart({ ...pt, startNodeId: snappedNodeId });
    setDragCurrent({ ...pt, endNodeId: snappedNodeId });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    setShiftHeld(e.shiftKey);

    if (panDrag && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const dxSvg = ((panDrag.startClientX - e.clientX) / Math.max(1, rect.width)) * vbW;
      const dySvg = ((panDrag.startClientY - e.clientY) / Math.max(1, rect.height)) * vbH;
      setPanOffsetSvg({
        x: Math.max(-baseW * 0.6, Math.min(baseW * 0.6, panDrag.origPan.x + dxSvg)),
        y: Math.max(-baseH * 0.6, Math.min(baseH * 0.6, panDrag.origPan.y + dySvg)),
      });
      return;
    }

    if (handleDrag) {
      const target = ownedPrimitives.find((p) => p.id === handleDrag.primitiveId);
      if (target) {
        const { pt, guides, snappedNodeId } = resolvePointWithSmartSnap(e.clientX, e.clientY, [target.id]);
        setCursorCm(pt);
        setActiveGuides(guides);
        const nextVals = applyHandleDragToValues(target, handleDrag.handleId, pt, 0);
        if ((target.tool === 'arrow' || target.tool === 'line') && snappedNodeId) {
          if (handleDrag.handleId === 'start') nextVals.from_node = snappedNodeId;
          if (handleDrag.handleId === 'end') nextVals.to_node = snappedNodeId;
        }
        setHandleDrag({
          ...handleDrag,
          currentValues: nextVals,
          snappedNodeId,
        });
      }
      return;
    }

    if (pkgMoveDrag) {
      // Round the displacement once. Rounding both mouse positions can shift an exact grid-sized gesture by one cell.
      const snapAbsolutePoint = !pkgMoveDrag.relativeLine || gridMode !== 'cartesian';
      const { pt, guides } = resolvePointWithSmartSnap(e.clientX, e.clientY, [], snapAbsolutePoint);
      setCursorCm(pt);
      setActiveGuides(guides);
      const dx = snapCoordinateCm(pt.x - pkgMoveDrag.originCm.x, gridSnap);
      const dy = snapCoordinateCm(pt.y - pkgMoveDrag.originCm.y, gridSnap);
      const offset = pkgMoveDrag.localTransform
        ? invertWorldDeltaToLocalCm(pkgMoveDrag.localTransform, dx, dy)
        : { dx, dy };
      if (offset) setPkgMoveDrag((prev) => prev ? {
        ...prev, deltaCm: { x: offset.dx, y: offset.dy },
        moved: prev.relativeLine ? Math.max(Math.abs(dx), Math.abs(dy)) >= 0.01
          : Math.max(Math.abs(offset.dx), Math.abs(offset.dy)) >= 0.01,
      } : null);
      return;
    }

    if (moveDrag) {
      const { pt, guides } = resolvePointWithSmartSnap(e.clientX, e.clientY, moveDrag.ids);
      setCursorCm(pt);
      setActiveGuides(guides);
      const dx = snapCoordinateCm(pt.x - moveDrag.originCm.x, gridSnap);
      const dy = snapCoordinateCm(pt.y - moveDrag.originCm.y, gridSnap);
      setMoveDrag((prev) => (prev ? { ...prev, deltaCm: { x: dx, y: dy } } : null));
      return;
    }

    if (marqueeBox) {
      const pt = clientToCm(e.clientX, e.clientY, false);
      setCursorCm(pt);
      setMarqueeBox((prev) => (prev ? { ...prev, b: pt } : null));
      return;
    }

    if (measureRay) {
      const { pt, guides } = resolvePointWithSmartSnap(e.clientX, e.clientY);
      setCursorCm(pt);
      setActiveGuides(guides);
      setMeasureRay((prev) => (prev ? { ...prev, b: pt } : null));
      return;
    }

    if (dragStart) {
      const { pt, guides, snappedNodeId } = resolvePointWithSmartSnap(e.clientX, e.clientY);
      setCursorCm(pt);
      setActiveGuides(guides);
      setDragCurrent({ ...pt, endNodeId: snappedNodeId });
      return;
    }

    const pt = clientToCm(e.clientX, e.clientY, true);
    setCursorCm(pt);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    setActiveGuides([]);

    if (panDrag) {
      setPanDrag(null);
      return;
    }

    if (handleDrag) {
      onApplyPrimitivePatch(
        handleDrag.primitiveId,
        handleDrag.currentValues,
        `Изменён узел/ручка «${handleDrag.handleId}» у #${handleDrag.primitiveId}`
      );
      setHandleDrag(null);
      return;
    }

    if (pkgMoveDrag) {
      if (pkgMoveDrag.sourceAtPointerDown !== source || pkgMoveDrag.revisionAtPointerDown !== sourceRevisionKey) {
        setPkgMoveDrag(null);
        return;
      }
      if (pkgMoveDrag.moved) {
        onMovePackageObjectCm?.(
          pkgMoveDrag.objectId,
          pkgMoveDrag.deltaCm.x,
          pkgMoveDrag.deltaCm.y,
          pkgMoveDrag.statementId,
        );
      } else if (pkgMoveDrag.statementId) {
        onSelectCstStatement?.(pkgMoveDrag.statementId, pkgMoveDrag.objectId);
      }
      setPkgMoveDrag(null);
      return;
    }

    if (moveDrag) {
      if (Math.abs(moveDrag.deltaCm.x) >= 0.01 || Math.abs(moveDrag.deltaCm.y) >= 0.01) {
        onMovePrimitivesCm(moveDrag.ids, moveDrag.deltaCm.x, moveDrag.deltaCm.y);
      }
      setMoveDrag(null);
      return;
    }

    if (marqueeBox) {
      const dx = Math.abs(marqueeBox.b.x - marqueeBox.a.x);
      const dy = Math.abs(marqueeBox.b.y - marqueeBox.a.y);
      if (dx > 0.08 || dy > 0.08) {
        const selectablePool = ownedPrimitives.filter((p) => {
          const lid = resolveEffectiveLayer(p);
          return (
            !hiddenLayers.includes(lid) &&
            !lockedLayers.includes(lid) &&
            isBeamerSpecVisibleOnSlide(p.values.beamer_spec, activeBeamerSlide)
          );
        });
        const hitIds = findPrimitivesInMarquee(selectablePool, marqueeBox.a, marqueeBox.b);
        onSelectMultiplePrimitives(hitIds);
      }
      setMarqueeBox(null);
      return;
    }

    if (measureRay) {
      // Keep measurement visible until next click or Escape, or clear if tiny click
      if (Math.hypot(measureRay.b.x - measureRay.a.x, measureRay.b.y - measureRay.a.y) < 0.05) {
        setMeasureRay(null);
      }
      return;
    }

    if (dragStart && dragCurrent && activeTool === 'callout') {
      onCreateCalloutFromGesture(
        { x: dragStart.x, y: dragStart.y },
        { x: dragCurrent.x, y: dragCurrent.y }
      );
      setDragStart(null);
      setDragCurrent(null);
      return;
    }

    if (dragStart && dragCurrent && isPackageCanvasTool(activeTool)) {
      onCreatePackageObjectFromGesture?.(
        activeTool,
        { x: dragStart.x, y: dragStart.y },
        { x: dragCurrent.x, y: dragCurrent.y }
      );
      setDragStart(null);
      setDragCurrent(null);
      return;
    }

    if (dragStart && dragCurrent && isDrawingPrimitiveTool(activeTool)) {
      const smartBind =
        (activeTool === 'arrow' || activeTool === 'line') &&
        (dragStart.startNodeId || dragCurrent.endNodeId) &&
        dragStart.startNodeId !== dragCurrent.endNodeId
          ? { fromNodeId: dragStart.startNodeId, toNodeId: dragCurrent.endNodeId }
          : undefined;
      onCreatePrimitiveFromGesture(
        activeTool,
        { x: dragStart.x, y: dragStart.y },
        { x: dragCurrent.x, y: dragCurrent.y },
        e.shiftKey,
        smartBind
      );
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    const svg = svgRef.current;
    const container = sketchContainerRef.current;
    if (!svg || !container) return;
    const cRect = container.getBoundingClientRect();
    const rawLocalX = e.clientX - cRect.left;
    const rawLocalY = e.clientY - cRect.top;
    const clickCm = clientToCm(e.clientX, e.clientY, true);

    const primEl = (e.target as Element | null)?.closest('[data-primitive-id]');
    const hitId = primEl ? Number(primEl.getAttribute('data-primitive-id')) : null;
    const pieMode: 'pie' | 'list' = e.shiftKey ? 'list' : 'pie';
    const clampedLocalX =
      pieMode === 'pie'
        ? Math.max(92, Math.min(Math.max(92, cRect.width - 92), rawLocalX))
        : Math.max(8, Math.min(Math.max(8, cRect.width - 248), rawLocalX));
    const clampedLocalY =
      pieMode === 'pie'
        ? Math.max(92, Math.min(Math.max(92, cRect.height - 92), rawLocalY))
        : Math.max(8, Math.min(Math.max(8, cRect.height - 268), rawLocalY));

    if (hitId !== null && Number.isFinite(hitId)) {
      if (!selectedPrimitiveIds.includes(hitId)) {
        onSelectPrimitive(hitId, false);
      }
      setContextMenu({
        localX: clampedLocalX,
        localY: clampedLocalY,
        clickCm,
        primitiveId: hitId,
        mode: pieMode,
      });
    } else {
      setContextMenu({
        localX: clampedLocalX,
        localY: clampedLocalY,
        clickCm,
        primitiveId: null,
        mode: pieMode,
      });
    }
  };

  const handlePointerLeave = () => {
    setIsCanvasHovered(false);
    setActiveGuides([]);
    setPanDrag(null);
    if (handleDrag) {
      onApplyPrimitivePatch(
        handleDrag.primitiveId,
        handleDrag.currentValues,
        `Изменён узел/ручка «${handleDrag.handleId}» у #${handleDrag.primitiveId}`
      );
      setHandleDrag(null);
    }
    if (moveDrag) {
      if (Math.abs(moveDrag.deltaCm.x) >= 0.01 || Math.abs(moveDrag.deltaCm.y) >= 0.01) {
        onMovePrimitivesCm(moveDrag.ids, moveDrag.deltaCm.x, moveDrag.deltaCm.y);
      }
      setMoveDrag(null);
    }
    if (dragStart) {
      setDragStart(null);
      setDragCurrent(null);
    }
    if (marqueeBox) {
      setMarqueeBox(null);
    }
  };

  // Compute live primitive list incorporating active moveDrag or handleDrag for real-time smart connectors!
  const livePrimitives = useMemo(() => {
    return ownedPrimitives.map((item) => {
      if (handleDrag && handleDrag.primitiveId === item.id) {
        return { ...item, values: handleDrag.currentValues };
      }
      if (moveDrag && moveDrag.ids.includes(item.id)) {
        return {
          ...item,
          values: translateOwnedPrimitiveCm(item.tool, item.values, moveDrag.deltaCm.x, moveDrag.deltaCm.y),
        };
      }
      return item;
    });
  }, [handleDrag, moveDrag, ownedPrimitives]);

  const primarySelectedLive = useMemo(
    () =>
      selectedPrimitiveId !== null && selectedPrimitiveIds.length <= 1
        ? livePrimitives.find((p) => p.id === selectedPrimitiveId) ?? null
        : null,
    [livePrimitives, selectedPrimitiveId, selectedPrimitiveIds.length]
  );

  const renderPrimitiveSvg = (
    item: OwnedPrimitive,
    allList: OwnedPrimitive[],
    interactive: boolean,
    defaultInkColor: string
  ) => {
    const effectiveLayer = resolveEffectiveLayer(item);
    if (interactive && hiddenLayers.includes(effectiveLayer)) {
      return null;
    }
    const isLocked = interactive && lockedLayers.includes(effectiveLayer);
    const v = item.values;
    const visibleOnSlide =
      !interactive || isBeamerSpecVisibleOnSlide(v.beamer_spec, activeBeamerSlide);

    const isSelected =
      interactive &&
      !isLocked &&
      (selectedPrimitiveId === item.id || selectedPrimitiveIds.includes(item.id));
    const isHovered = interactive && !isLocked && hoveredPrimitiveId === item.id;
    const authoredStroke = resolveStrokeColorHex(v.stroke_color, defaultInkColor);
    const stroke = isSelected ? '#0284c7' : isHovered ? '#0ea5e9' : authoredStroke;
    const baseW = isSelected ? 2.6 : isHovered ? 2.3 : 1.9;
    const strokeWidth = resolveStrokeWidthPx(v.stroke_width, baseW);
    const dashArray = resolveDashArray(v.line_style);
    const hatchPrefix = interactive ? 'sketch-hatch' : 'pdf-hatch';
    const fill = resolveHatchPatternUrl(v.hatch_pattern, hatchPrefix) ?? resolveFillColorRgba(v.fill_color, isSelected);

    const handleShapePointerDown = (ev: React.PointerEvent) => {
      if (!interactive || isLocked || !visibleOnSlide || spaceHeld) return;
      if (activeTool === 'eyedropper' || ev.altKey) {
        ev.stopPropagation();
        onEyedropperClickPrimitive?.(item.id, ev.altKey || !copiedStylePassport);
        return;
      }
      if (activeTool !== 'select') return;
      ev.stopPropagation();
      if (ev.shiftKey) {
        onSelectPrimitive(item.id, true);
        return;
      }
      const expandedSeed = expandSelectionWithGroups(ownedPrimitives, [item.id]);
      const groupIds = selectedPrimitiveIds.includes(item.id)
        ? expandSelectionWithGroups(ownedPrimitives, selectedPrimitiveIds)
        : expandedSeed;
      if (!selectedPrimitiveIds.includes(item.id)) {
        if (expandedSeed.length > 1) {
          onSelectMultiplePrimitives(expandedSeed);
        } else {
          onSelectPrimitive(item.id, false);
        }
      }
      const pt = clientToCm(ev.clientX, ev.clientY, true);
      setMoveDrag({ ids: groupIds, originCm: pt, deltaCm: { x: 0, y: 0 } });
    };

    const handleNodeDoubleClick = (ev: React.MouseEvent) => {
      if (!interactive || isLocked || item.tool !== 'node') return;
      ev.stopPropagation();
      setInlineNodeEdit({
        primitiveId: item.id,
        content: v.content ?? 'A',
        mode: v.mode === 'text' ? 'text' : 'math',
        anchor: v.anchor ?? '',
        nodeId: v.node_id ?? '',
      });
    };

    const shapeInteractionProps =
      interactive &&
      !isLocked &&
      visibleOnSlide &&
      (activeTool === 'select' || activeTool === 'eyedropper') &&
      !spaceHeld
        ? {
            'data-testid': `canvas-primitive-${item.id}`,
            'data-primitive-id': String(item.id),
            opacity: visibleOnSlide ? 1 : 0.16,
            onPointerDown: handleShapePointerDown,
            onDoubleClick: handleNodeDoubleClick,
            onMouseEnter: () => onHoverPrimitive(item.id),
            onMouseLeave: () => onHoverPrimitive(null),
            className:
              activeTool === 'eyedropper' ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing',
          }
        : interactive
          ? {
              'data-testid': `canvas-primitive-${item.id}`,
              'data-primitive-id': String(item.id),
              opacity: visibleOnSlide ? 1 : 0.16,
              className: 'pointer-events-none',
            }
          : {};

    switch (item.tool) {
      case 'line':
      case 'arrow': {
        // P36: Closed Polygons (-- cycle) & Multi-Vertex Polylines
        if (v.poly_points) {
          const polyPts = parsePolyPointsList(v.poly_points);
          if (polyPts.length >= 2) {
            const polySvgStr = polyPts
              .map((pt) => `${cmToSvgX(pt.xCm)},${cmToSvgY(pt.yCm)}`)
              .join(' ');
            const isClosed = v.poly_closed === 'cycle';
            return (
              <g key={item.id} {...shapeInteractionProps}>
                {isClosed ? (
                  <polygon
                    points={polySvgStr}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeDasharray={dashArray}
                    strokeLinejoin="round"
                  />
                ) : (
                  <>
                    {interactive && (
                      <polyline
                        points={polySvgStr}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                      />
                    )}
                    <polyline
                      points={polySvgStr}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={strokeWidth}
                      strokeDasharray={dashArray}
                      strokeLinejoin="round"
                    />
                  </>
                )}
              </g>
            );
          }
        }

        const resolved = resolveSmartConnectorEndpoints(item, allList);
        const routePtsCm = computeOrthogonalConnectorPointsCm(
          resolved.x1Cm,
          resolved.y1Cm,
          resolved.x2Cm,
          resolved.y2Cm,
          v.routing
        );
        const svgPts = routePtsCm.map((p) => ({ x: cmToSvgX(p.x), y: cmToSvgY(p.y) }));
        const x1 = svgPts[0].x;
        const y1 = svgPts[0].y;
        const x2 = svgPts[svgPts.length - 1].x;
        const y2 = svgPts[svgPts.length - 1].y;

        // P39: Path Decorations (brace / brace-mirror / snake / zigzag / coil)
        if (v.decoration_kind) {
          const decPath = buildSvgDecorationPath(x1, y1, x2, y2, v.decoration_kind);
          const dxD = x2 - x1;
          const dyD = y2 - y1;
          const lenD = Math.max(1, Math.hypot(dxD, dyD));
          const signD = v.decoration_kind === 'brace-mirror' ? -1 : 1;
          const nxD = (dyD / lenD) * signD;
          const nyD = (-dxD / lenD) * signD;
          const cleanDecLabel = (v.decoration_label ?? '')
            .replace(/\\text\{([^}]*)\}/g, '$1')
            .replace(/\\,/g, ' ');
          return (
            <g key={item.id} {...shapeInteractionProps}>
              {interactive && (
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={16} />
              )}
              <path
                d={decPath}
                fill="none"
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
              {cleanDecLabel && (
                <text
                  x={(x1 + x2) / 2 + nxD * 22}
                  y={(y1 + y2) / 2 + nyD * 22 + 3}
                  textAnchor="middle"
                  fontSize={11}
                  fontStyle="italic"
                  fontFamily="Georgia, serif"
                  fill={stroke}
                >
                  {cleanDecLabel}
                </text>
              )}
            </g>
          );
        }

        const markerEnd =
          item.tool === 'arrow' || v.callout === 'dim'
            ? interactive
              ? 'url(#sketch-arrow)'
              : 'url(#pdf-arrow)'
            : undefined;
        const markerStart =
          v.callout === 'dim'
            ? interactive
              ? 'url(#sketch-arrow)'
              : 'url(#pdf-arrow)'
            : undefined;
        const polyStr = svgPts.map((p) => `${p.x},${p.y}`).join(' ');

        // P21: Dimension callout perpendicular ticks & label
        const dxSvg = x2 - x1;
        const dySvg = y2 - y1;
        const lenSvg = Math.max(1, Math.hypot(dxSvg, dySvg));
        const nx = (-dySvg / lenSvg) * 6.5;
        const ny = (dxSvg / lenSvg) * 6.5;
        const distCm = Math.hypot(resolved.x2Cm - resolved.x1Cm, resolved.y2Cm - resolved.y1Cm);
        const calloutCleanText = (v.callout_label || `${distCm.toFixed(2)} см`)
          .replace(/\\text\{([^}]*)\}/g, '$1')
          .replace(/\\,/g, ' ');

        return (
          <g key={item.id} {...shapeInteractionProps}>
            {interactive && (
              <polyline points={polyStr} fill="none" stroke="transparent" strokeWidth={14} />
            )}
            <polyline
              points={polyStr}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dashArray}
              strokeLinejoin={v.rounded_corners ? 'round' : 'miter'}
              markerStart={markerStart}
              markerEnd={markerEnd}
            />
            {v.callout === 'dim' && (
              <g className="pointer-events-none">
                <line x1={x1 - nx} y1={y1 - ny} x2={x1 + nx} y2={y1 + ny} stroke={stroke} strokeWidth={1.4} />
                <line x1={x2 - nx} y1={y2 - ny} x2={x2 + nx} y2={y2 + ny} stroke={stroke} strokeWidth={1.4} />
                <text
                  x={(x1 + x2) / 2 + nx * 1.3}
                  y={(y1 + y2) / 2 + ny * 1.3 - 3}
                  textAnchor="middle"
                  fontSize={10.5}
                  fontFamily="var(--font-mono)"
                  fill={stroke}
                >
                  {calloutCleanText}
                </text>
              </g>
            )}
            {interactive && resolved.isBound && (
              <circle cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} r={2.6} fill="#0ea5e9" />
            )}
          </g>
        );
      }
      case 'rectangle': {
        const ax = cmToSvgX(dimCm(v.start_x, 0.8));
        const ay = cmToSvgY(dimCm(v.start_y, 0.6));
        const bx = cmToSvgX(dimCm(v.end_x, 3.0));
        const by = cmToSvgY(dimCm(v.end_y, 2.0));
        const rx = Math.min(ax, bx);
        const ry = Math.min(ay, by);
        const rw = Math.max(2, Math.abs(bx - ax));
        const rh = Math.max(2, Math.abs(by - ay));
        const rot = v.rotate_deg ? -Number(v.rotate_deg) : 0;
        return (
          <g
            key={item.id}
            transform={rot ? `rotate(${rot} ${rx + rw / 2} ${ry + rh / 2})` : undefined}
            {...shapeInteractionProps}
          >
            <rect
              x={rx}
              y={ry}
              width={rw}
              height={rh}
              rx={parseCornerRadiusPx(v.rounded_corners, PX_PER_CM)}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dashArray}
            />
          </g>
        );
      }
      case 'circle': {
        const refPt = resolveRefPointCm(v.at_ref);
        const cx = cmToSvgX(refPt ? refPt.xCm : dimCm(v.center_x, 2.0));
        const cy = cmToSvgY(refPt ? refPt.yCm : dimCm(v.center_y, 1.5));
        const r = Math.max(3, dimCm(v.radius, 0.6) * PX_PER_CM);
        return (
          <g key={item.id} {...shapeInteractionProps}>
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dashArray}
            />
          </g>
        );
      }
      case 'cubic': {
        const sx = cmToSvgX(parseDimensionToCm(v.start_x) ?? 0.6);
        const sy = cmToSvgY(parseDimensionToCm(v.start_y) ?? 0.8);
        const c1x = cmToSvgX(parseDimensionToCm(v.control1_x) ?? 1.6);
        const c1y = cmToSvgY(parseDimensionToCm(v.control1_y) ?? 2.4);
        const c2x = cmToSvgX(parseDimensionToCm(v.control2_x) ?? 3.2);
        const c2y = cmToSvgY(parseDimensionToCm(v.control2_y) ?? 2.4);
        const ex = cmToSvgX(parseDimensionToCm(v.end_x) ?? 4.4);
        const ey = cmToSvgY(parseDimensionToCm(v.end_y) ?? 1.1);
        const d = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
        return (
          <g key={item.id} {...shapeInteractionProps}>
            {interactive && <path d={d} fill="none" stroke="transparent" strokeWidth={14} />}
            <path d={d} fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dashArray} />
            {interactive && isSelected && (
              <>
                <line x1={sx} y1={sy} x2={c1x} y2={c1y} stroke="#f59e0b" strokeDasharray="3 3" strokeWidth={1.1} />
                <line x1={ex} y1={ey} x2={c2x} y2={c2y} stroke="#f59e0b" strokeDasharray="3 3" strokeWidth={1.1} />
              </>
            )}
          </g>
        );
      }
      case 'node': {
        const relPt = v.node_id && v.relative_of ? anchorByName.get(v.node_id) : undefined;
        const refPt = relPt ?? resolveRefPointCm(v.at_ref);
        const baseNx = cmToSvgX(refPt ? refPt.xCm : dimCm(v.x, 2.4));
        const baseNy = cmToSvgY(refPt ? refPt.yCm : dimCm(v.y, 2.0));
        const anchorOffsetY =
          v.anchor === 'above' || v.anchor === 'above left' || v.anchor === 'above right'
            ? -13
            : v.anchor === 'below' || v.anchor === 'below left' || v.anchor === 'below right'
              ? 13
              : 0;
        const anchorOffsetX =
          v.anchor === 'left' || v.anchor === 'above left' || v.anchor === 'below left'
            ? -22
            : v.anchor === 'right' || v.anchor === 'above right' || v.anchor === 'below right'
              ? 22
              : 0;
        const nx = baseNx + anchorOffsetX;
        const ny = baseNy + anchorOffsetY;

        // P63: Live SVG <tspan> math shaper (subscripts, superscripts, Greek & upright SI units)
        const mathRuns = parseLatexToDisplayRuns(v.content ?? 'A');
        const hasBoxFill = Boolean(v.fill_color && v.fill_color !== 'none');
        return (
          <g key={item.id} {...shapeInteractionProps}>
            {(isSelected || isHovered || hasBoxFill) && (
              <rect
                x={nx - 52}
                y={ny - 14}
                width={104}
                height={26}
                rx={4}
                fill={hasBoxFill ? fill : 'rgba(2, 132, 199, 0.09)'}
                stroke={isSelected ? '#0284c7' : isHovered ? '#0ea5e9' : authoredStroke}
                strokeWidth={hasBoxFill ? 1.2 : 1}
                strokeDasharray={hasBoxFill ? undefined : '3 2'}
              />
            )}
            <text
              x={nx}
              y={ny + 4}
              textAnchor="middle"
              fill={stroke}
              fontSize={13.5}
              fontStyle={v.mode === 'math' ? 'italic' : 'normal'}
              fontFamily={v.mode === 'math' ? 'Georgia, serif' : 'var(--font-sans)'}
            >
              {mathRuns.map((run, rIdx) => {
                const prevScript = rIdx > 0 ? mathRuns[rIdx - 1].script : 'normal';
                const curOffset = run.script === 'sub' ? 3.8 : run.script === 'sup' ? -4.6 : 0;
                const prevOffset = prevScript === 'sub' ? 3.8 : prevScript === 'sup' ? -4.6 : 0;
                const dyVal = +(curOffset - prevOffset).toFixed(1);
                const isUpright = v.mode !== 'math' || Boolean(run.upright);
                return (
                  <tspan
                    key={rIdx}
                    dy={dyVal !== 0 ? dyVal : undefined}
                    fontSize={run.script === 'normal' ? 13.5 : 9.6}
                    fontStyle={isUpright ? 'normal' : 'italic'}
                    fontWeight={run.bold ? '700' : undefined}
                    fontFamily={isUpright ? 'var(--font-sans)' : 'Georgia, serif'}
                  >
                    {run.text}
                  </tspan>
                );
              })}
            </text>
            {interactive && v.node_id && (
              <text
                x={nx + 44}
                y={ny - 8}
                fontSize={8.5}
                fontFamily="var(--font-mono)"
                fill="#0284c7"
              >
                ({v.node_id})
              </text>
            )}
          </g>
        );
      }
    }
  };

  // P01: Render interactive resize & Bezier control handles on primary selected primitive
  const renderInteractiveHandlesSvg = () => {
    if (!primarySelectedLive || activeTool !== 'select' || spaceHeld) return null;
    const primaryLayer = resolveEffectiveLayer(primarySelectedLive);
    if (hiddenLayers.includes(primaryLayer) || lockedLayers.includes(primaryLayer)) return null;
    if (!isBeamerSpecVisibleOnSlide(primarySelectedLive.values.beamer_spec, activeBeamerSlide)) {
      return null;
    }
    const handles = getPrimitiveHandles(primarySelectedLive);
    const polyMidpoints = getPolyEdgeMidpoints(primarySelectedLive);
    return (
      <g data-testid="canvas-handles-layer">
        {/* F01: Edge Midpoint "+" Handles for Direct Vertex Insertion on poly_points */}
        {polyMidpoints.map((mid) => {
          const mx = cmToSvgX(mid.xCm);
          const my = cmToSvgY(mid.yCm);
          return (
            <g
              key={`mid-${mid.edgeIndex}`}
              data-testid={`canvas-poly-midpoint-${mid.edgeIndex}`}
              onPointerDown={(ev) => {
                ev.stopPropagation();
                onInsertPolyVertexAtEdge?.(primarySelectedLive.id, mid.edgeIndex);
              }}
              className="cursor-pointer"
            >
              <title>Добавить вершину на ребро #{mid.edgeIndex + 1}</title>
              <circle cx={mx} cy={my} r={8.5} fill="transparent" />
              <circle cx={mx} cy={my} r={4.8} fill="#10b981" stroke="#ffffff" strokeWidth={1.3} />
              <path
                d={`M ${mx - 2.3} ${my} H ${mx + 2.3} M ${mx} ${my - 2.3} V ${my + 2.3}`}
                stroke="#ffffff"
                strokeWidth={1.2}
              />
            </g>
          );
        })}

        {handles.map((h) => {
          const hx = cmToSvgX(h.xCm);
          const hy = cmToSvgY(h.yCm);
          const isBezier = h.kind === 'bezier-control';
          const isRadius = h.kind === 'radius';
          const polyMatch = h.handleId.match(/^poly_(\d+)$/);
          return (
            <g
              key={h.handleId}
              data-testid={`canvas-handle-${h.handleId}`}
              onPointerDown={(ev) => {
                ev.stopPropagation();
                if (ev.altKey && polyMatch && onDeletePolyVertexAtIndex) {
                  onDeletePolyVertexAtIndex(primarySelectedLive.id, Number(polyMatch[1]));
                  return;
                }
                setHandleDrag({
                  primitiveId: primarySelectedLive.id,
                  handleId: h.handleId,
                  currentValues: { ...primarySelectedLive.values },
                });
              }}
              className="cursor-pointer"
            >
              {polyMatch && (
                <title>
                  Вершина #{Number(polyMatch[1]) + 1} (перетащите для сдвига, Alt+клик — удалить вершину · F01)
                </title>
              )}
              <circle cx={hx} cy={hy} r={10} fill="transparent" />
              {isBezier ? (
                <circle cx={hx} cy={hy} r={5} fill="#f59e0b" stroke="#ffffff" strokeWidth={1.6} />
              ) : isRadius ? (
                <rect
                  x={hx - 4.5}
                  y={hy - 4.5}
                  width={9}
                  height={9}
                  rx={2}
                  fill="#10b981"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                />
              ) : (
                <rect
                  x={hx - 4.5}
                  y={hy - 4.5}
                  width={9}
                  height={9}
                  rx={1.5}
                  fill="#0284c7"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                />
              )}
            </g>
          );
        })}
      </g>
    );
  };

  // P02: Render Smart Snap Alignment Guides
  const renderSmartSnapGuidesSvg = () => {
    if (activeGuides.length === 0) return null;
    return (
      <g data-testid="canvas-snap-guides" className="pointer-events-none">
        {activeGuides.map((g, i) => {
          if (g.axis === 'x') {
            const x = cmToSvgX(g.coordCm);
            const y1 = cmToSvgY(g.fromCm);
            const y2 = cmToSvgY(g.toCm);
            return (
              <g key={`gx-${i}`}>
                <line x1={x} y1={y1} x2={x} y2={y2} stroke="#06b6d4" strokeWidth={1.2} strokeDasharray="4 2" />
                <text x={x + 4} y={Math.min(y1, y2) + 10} fontSize={9} fontFamily="var(--font-mono)" fill="#0891b2">
                  {g.labelRu}
                </text>
              </g>
            );
          }
          const y = cmToSvgY(g.coordCm);
          const x1 = cmToSvgX(g.fromCm);
          const x2 = cmToSvgX(g.toCm);
          return (
            <g key={`gy-${i}`}>
              <line x1={x1} y1={y} x2={x2} y2={y} stroke="#06b6d4" strokeWidth={1.2} strokeDasharray="4 2" />
              <text x={Math.min(x1, x2) + 4} y={y - 4} fontSize={9} fontFamily="var(--font-mono)" fill="#0891b2">
                {g.labelRu}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  const renderGhostDraftSvg = () => {
    if (!draftPreview) return null;
    const v = draftPreview.values;
    const ghostStroke = 'rgba(2, 132, 199, 0.62)';
    const ghostFill = 'rgba(2, 132, 199, 0.09)';
    const guideStroke = 'rgba(100, 116, 139, 0.42)';

    switch (draftPreview.tool) {
      case 'line':
      case 'arrow': {
        const x1 = cmToSvgX(parseDimensionToCm(v.start_x) ?? 0);
        const y1 = cmToSvgY(parseDimensionToCm(v.start_y) ?? 0);
        const x2 = cmToSvgX(parseDimensionToCm(v.end_x) ?? 1);
        const y2 = cmToSvgY(parseDimensionToCm(v.end_y) ?? 1);
        const mx = (x1 + x2) / 2;
        const my = Math.max(vbY + 16, (y1 + y2) / 2 - 10);
        return (
          <g data-testid="tikz-ghost-preview" className="pointer-events-none">
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={ghostStroke}
              strokeWidth={2}
              strokeDasharray="6 3"
              markerEnd={draftPreview.tool === 'arrow' ? 'url(#ghost-arrow)' : undefined}
            />
            <circle cx={x1} cy={y1} r={3.5} fill="#ffffff" stroke={ghostStroke} strokeWidth={1.5} />
            <circle cx={x2} cy={y2} r={3.5} fill="#ffffff" stroke={ghostStroke} strokeWidth={1.5} />
            <text
              x={mx}
              y={my}
              textAnchor="middle"
              fontSize={10.5}
              fontFamily="var(--font-mono)"
              fill="#0369a1"
            >
              {draftPreview.metricsLabelRu}
            </text>
          </g>
        );
      }

      case 'rectangle': {
        const ax = cmToSvgX(parseDimensionToCm(v.start_x) ?? 0);
        const ay = cmToSvgY(parseDimensionToCm(v.start_y) ?? 0);
        const bx = cmToSvgX(parseDimensionToCm(v.end_x) ?? 1);
        const by = cmToSvgY(parseDimensionToCm(v.end_y) ?? 1);
        const rx = Math.min(ax, bx);
        const ry = Math.min(ay, by);
        const rw = Math.max(2, Math.abs(bx - ax));
        const rh = Math.max(2, Math.abs(by - ay));
        return (
          <g data-testid="tikz-ghost-preview" className="pointer-events-none">
            <rect
              x={rx}
              y={ry}
              width={rw}
              height={rh}
              fill={ghostFill}
              stroke={ghostStroke}
              strokeWidth={1.9}
              strokeDasharray="6 3"
            />
            <line x1={ax} y1={ay} x2={bx} y2={by} stroke={guideStroke} strokeWidth={1} strokeDasharray="3 3" />
            <circle cx={ax} cy={ay} r={3.5} fill="#ffffff" stroke={ghostStroke} strokeWidth={1.5} />
            <circle cx={bx} cy={by} r={3.5} fill="#ffffff" stroke={ghostStroke} strokeWidth={1.5} />
            <text
              x={rx + rw / 2}
              y={Math.max(vbY + 14, ry - 6)}
              textAnchor="middle"
              fontSize={10.5}
              fontFamily="var(--font-mono)"
              fill="#0369a1"
            >
              {draftPreview.metricsLabelRu}
            </text>
          </g>
        );
      }

      case 'circle': {
        const cx = cmToSvgX(parseDimensionToCm(v.center_x) ?? 1);
        const cy = cmToSvgY(parseDimensionToCm(v.center_y) ?? 1);
        const r = Math.max(4, (parseDimensionToCm(v.radius) ?? 0.25) * PX_PER_CM);
        const ex = cmToSvgX(draftPreview.effectiveEndCm.x);
        const ey = cmToSvgY(draftPreview.effectiveEndCm.y);
        return (
          <g data-testid="tikz-ghost-preview" className="pointer-events-none">
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill={ghostFill}
              stroke={ghostStroke}
              strokeWidth={1.9}
              strokeDasharray="6 3"
            />
            <line x1={cx} y1={cy} x2={ex} y2={ey} stroke={guideStroke} strokeWidth={1.2} strokeDasharray="3 3" />
            <circle cx={cx} cy={cy} r={3.5} fill={ghostStroke} />
            <circle cx={ex} cy={ey} r={3} fill="#ffffff" stroke={ghostStroke} strokeWidth={1.4} />
            <text
              x={cx}
              y={Math.max(vbY + 14, cy - r - 6)}
              textAnchor="middle"
              fontSize={10.5}
              fontFamily="var(--font-mono)"
              fill="#0369a1"
            >
              {draftPreview.metricsLabelRu}
            </text>
          </g>
        );
      }

      case 'cubic': {
        const sx = cmToSvgX(parseDimensionToCm(v.start_x) ?? 0);
        const sy = cmToSvgY(parseDimensionToCm(v.start_y) ?? 0);
        const c1x = cmToSvgX(parseDimensionToCm(v.control1_x) ?? 1);
        const c1y = cmToSvgY(parseDimensionToCm(v.control1_y) ?? 1);
        const c2x = cmToSvgX(parseDimensionToCm(v.control2_x) ?? 2);
        const c2y = cmToSvgY(parseDimensionToCm(v.control2_y) ?? 1);
        const ex = cmToSvgX(parseDimensionToCm(v.end_x) ?? 3);
        const ey = cmToSvgY(parseDimensionToCm(v.end_y) ?? 0);
        const d = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
        return (
          <g data-testid="tikz-ghost-preview" className="pointer-events-none">
            <line x1={sx} y1={sy} x2={c1x} y2={c1y} stroke="rgba(245, 158, 11, 0.50)" strokeDasharray="3 3" strokeWidth={1.1} />
            <line x1={ex} y1={ey} x2={c2x} y2={c2y} stroke="rgba(245, 158, 11, 0.50)" strokeDasharray="3 3" strokeWidth={1.1} />
            <path d={d} fill="none" stroke={ghostStroke} strokeWidth={2} strokeDasharray="6 3" />
            <circle cx={c1x} cy={c1y} r={3.5} fill="rgba(245, 158, 11, 0.65)" />
            <circle cx={c2x} cy={c2y} r={3.5} fill="rgba(245, 158, 11, 0.65)" />
            <circle cx={sx} cy={sy} r={3.5} fill="#ffffff" stroke={ghostStroke} strokeWidth={1.5} />
            <circle cx={ex} cy={ey} r={3.5} fill="#ffffff" stroke={ghostStroke} strokeWidth={1.5} />
            <text
              x={(sx + ex) / 2}
              y={Math.max(vbY + 14, Math.min(c1y, c2y) - 8)}
              textAnchor="middle"
              fontSize={10.5}
              fontFamily="var(--font-mono)"
              fill="#0369a1"
            >
              {draftPreview.metricsLabelRu}
            </text>
          </g>
        );
      }

      case 'node': {
        const nx = cmToSvgX(parseDimensionToCm(v.x) ?? 1);
        const ny = cmToSvgY(parseDimensionToCm(v.y) ?? 1);
        return (
          <g data-testid="tikz-ghost-preview" className="pointer-events-none">
            <rect
              x={nx - 42}
              y={ny - 14}
              width={84}
              height={26}
              rx={4}
              fill={ghostFill}
              stroke={ghostStroke}
              strokeWidth={1.4}
              strokeDasharray="4 3"
            />
            <text
              x={nx}
              y={ny + 4}
              textAnchor="middle"
              fill="rgba(15, 23, 42, 0.55)"
              fontSize={13}
              fontStyle="italic"
              fontFamily="Georgia, serif"
            >
              P_n
            </text>
            <text
              x={nx}
              y={Math.max(vbY + 14, ny - 19)}
              textAnchor="middle"
              fontSize={10}
              fontFamily="var(--font-mono)"
              fill="#0369a1"
            >
              {draftPreview.metricsLabelRu}
            </text>
          </g>
        );
      }
    }
  };

  const renderPackageGhostDraftSvg = () => {
    if (!isPackageCanvasTool(activeTool)) return null;
    const spec = PACKAGE_CANVAS_TOOLS.find((t) => t.id === activeTool);
    if (!spec) return null;
    const a = dragStart ?? (isCanvasHovered && !spaceHeld ? cursorCm : null);
    if (!a) return null;
    const b = dragCurrent ?? cursorCm;
    const x1 = cmToSvgX(a.x);
    const y1 = cmToSvgY(a.y);
    const x2 = cmToSvgX(b.x);
    const y2 = cmToSvgY(b.y);
    if (!dragStart && spec.gestureKind !== 'click') return null;
    return (
      <g data-testid="package-ghost-preview" className="pointer-events-none">
        {spec.gestureKind === 'drag-box' ? (
          <rect
            x={Math.min(x1, x2)}
            y={Math.min(y1, y2)}
            width={Math.max(36, Math.abs(x2 - x1))}
            height={Math.max(28, Math.abs(y2 - y1))}
            fill="rgba(14, 165, 233, 0.10)"
            stroke="#0284c7"
            strokeWidth={1.8}
            strokeDasharray="6 3"
          />
        ) : spec.gestureKind === 'click' ? (
          <circle
            cx={x1}
            cy={y1}
            r={22}
            fill="rgba(14, 165, 233, 0.10)"
            stroke="#0284c7"
            strokeWidth={1.6}
            strokeDasharray="4 3"
          />
        ) : (
          <>
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#0284c7"
              strokeWidth={2}
              strokeDasharray="6 3"
              markerEnd="url(#ghost-arrow)"
            />
            <circle cx={x1} cy={y1} r={3.5} fill="#ffffff" stroke="#0284c7" strokeWidth={1.5} />
            <circle cx={x2} cy={y2} r={3.5} fill="#ffffff" stroke="#0284c7" strokeWidth={1.5} />
          </>
        )}
        <text
          x={(x1 + x2) / 2}
          y={Math.max(vbY + 14, Math.min(y1, y2) - 8)}
          textAnchor="middle"
          fontSize={10}
          fontFamily="var(--font-mono)"
          fill="#0369a1"
        >
          {`${spec.familyLabelRu}: ${spec.shortLabelRu}`}
        </text>
      </g>
    );
  };

  const beginPackageDrag = (object: RecognizedPackageObject, event: React.PointerEvent, arrow?: ArrowSceneStatement) => {
    if (event.button !== 0 || spaceHeld || activeTool !== 'select') return;
    event.stopPropagation();
    onSelectPrimitive(null, false);
    onSelectPackageObject?.(object.objectId);
    if (!onMovePackageObjectCm) return;
    const item = packageSceneStatements.get(object.objectId);
    const relative = object.props?.hasRelativeCoords && item && !item.isClip && !item.unsupportedClip
      ? readRelativePackageLineMove(source, object, item.statement.span.start) : null;
    if (object.props?.hasRelativeCoords && !relative) return;
    svgRef.current?.setPointerCapture(event.pointerId);
    const originCm = relative && gridMode === 'cartesian'
      ? rawClientPointCm(event.clientX, event.clientY) ?? { x: 1, y: 1 }
      : clientToCm(event.clientX, event.clientY);
    const localTransform = relative?.ctm ?? arrow?.anchorTransform ??
      (object.kind.startsWith('clean-') && item?.transform ? item.ctm?.ctm : undefined);
    setPkgMoveDrag({
      objectId: object.objectId, sourceAtPointerDown: source, revisionAtPointerDown: sourceRevisionKey,
      localTransform, statementId: relative?.statementId ?? arrow?.statement.id, relativeLine: Boolean(relative),
      originCm, deltaCm: { x: 0, y: 0 }, moved: false,
    });
  };

  const renderPackageObjectSvg = (rawObj: RecognizedPackageObject) => {
    const isMoving = pkgMoveDrag && pkgMoveDrag.objectId === rawObj.objectId;
    const dxCm = isMoving ? pkgMoveDrag.deltaCm.x : 0;
    const dyCm = isMoving ? pkgMoveDrag.deltaCm.y : 0;
    const obj: RecognizedPackageObject = isMoving
      ? {
          ...rawObj,
          x1Cm: rawObj.x1Cm + dxCm,
          y1Cm: rawObj.y1Cm + dyCm,
          x2Cm: rawObj.x2Cm + dxCm,
          y2Cm: rawObj.y2Cm + dyCm,
        }
      : rawObj;

    const isSelected = selectedPackageObjectId === obj.objectId;
    const underPdf = Boolean(pdfUnderlay?.enabled && pdfUnderlay?.response?.pngDataUrl);
    const resolvedObjStroke = resolveStrokeColorHex(obj.strokeColor, '#0f172a');
    const stroke = isSelected
      ? '#0284c7'
      : underPdf
        ? 'rgba(2, 132, 199, 0.55)'
        : resolvedObjStroke;
    const x1 = cmToSvgX(obj.x1Cm);
    const y1 = cmToSvgY(obj.y1Cm);
    const x2 = cmToSvgX(obj.x2Cm);
    const y2 = cmToSvgY(obj.y2Cm);

    const onPkgPointerDown = (ev: React.PointerEvent) => beginPackageDrag(obj, ev);

    const interactiveProps =
      activeTool === 'select' && !spaceHeld
        ? {
            'data-testid': `canvas-pkg-object-${obj.objectId}`,
            onPointerDown: onPkgPointerDown,
            className: 'cursor-grab active:cursor-grabbing',
          }
        : {
            'data-testid': `canvas-pkg-object-${obj.objectId}`,
            className: 'pointer-events-none',
          };

    if (obj.kind === 'pgfplots-axis') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.max(40, Math.abs(x2 - x1));
      const rh = Math.max(32, Math.abs(y2 - y1));
      return (
        <g key={obj.objectId} {...interactiveProps}>
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill={isSelected ? 'rgba(2, 132, 199, 0.06)' : 'rgba(255,255,255,0.01)'}
            stroke={stroke}
            strokeWidth={isSelected ? 2 : underPdf ? 1.1 : 1.6}
            strokeDasharray={underPdf && !isSelected ? '5 3' : undefined}
          />
          {!underPdf &&
            (obj.axisSeries ?? []).map((ser, sIdx) => {
              const pts = ser.pointsNorm
                .map((p) => `${(rx + p.u * rw).toFixed(1)},${(ry + (1 - p.v) * rh).toFixed(1)}`)
                .join(' ');
              return (
                <polyline
                  key={sIdx}
                  points={pts}
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth={1.8}
                />
              );
            })}
          <text
            x={rx + 5}
            y={ry + 12}
            fontSize={9.5}
            fontFamily="var(--font-mono)"
            fill="#0284c7"
          >
            {`pgfplots·${obj.axisEnv ?? 'axis'} (${obj.axisSeries?.length ?? 0} сер.)`}
          </text>
        </g>
      );
    }

    if (obj.kind === 'automata-state' || obj.kind === 'clean-circle') {
      const rPx = Math.max(16, (obj.radiusCm ?? 0.34) * PX_PER_CM);
      return (
        <g key={obj.objectId} {...interactiveProps}>
          <circle
            cx={x1}
            cy={y1}
            r={rPx}
            fill={isSelected ? 'rgba(2, 132, 199, 0.08)' : 'rgba(255,255,255,0.01)'}
            stroke={stroke}
            strokeWidth={isSelected ? 2.1 : underPdf ? 1.1 : 1.7}
            strokeDasharray={underPdf && !isSelected ? '4 2' : undefined}
          />
          {obj.stateAccepting && !underPdf && (
            <circle cx={x1} cy={y1} r={Math.max(10, rPx - 4)} fill="none" stroke={stroke} strokeWidth={1.1} />
          )}
          {!underPdf && obj.labelLatex && (
            <text x={x1} y={y1 + 4} textAnchor="middle" fontSize={11} fontFamily="Georgia, serif" fill="#0f172a">
              {obj.labelLatex.replace(/\$/g, '')}
            </text>
          )}
        </g>
      );
    }

    if (obj.kind === 'clean-rect') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      return (
        <g key={obj.objectId} {...interactiveProps}>
          <rect
            x={rx}
            y={ry}
            width={Math.max(8, Math.abs(x2 - x1))}
            height={Math.max(8, Math.abs(y2 - y1))}
            fill={isSelected ? 'rgba(2, 132, 199, 0.08)' : 'rgba(255,255,255,0.01)'}
            stroke={stroke}
            strokeWidth={isSelected ? 2.1 : underPdf ? 1.1 : 1.7}
          />
        </g>
      );
    }

    if (obj.kind === 'clean-node') {
      const boxW = obj.widthCm ? Math.max(56, obj.widthCm * PX_PER_CM) : 56;
      const boxH = obj.heightCm ? Math.max(40, obj.heightCm * PX_PER_CM) : 40;
      const nodeRx = obj.roundedCorners ? 8 : 4;
      const nodeFill = obj.fillColor
        ? resolveFillColorRgba(obj.fillColor, isSelected)
        : isSelected
          ? 'rgba(2, 132, 199, 0.09)'
          : 'rgba(255,255,255,0.01)';
      const nodeStroke = isSelected
        ? '#0284c7'
        : obj.strokeColor
          ? resolvedObjStroke
          : 'rgba(2, 132, 199, 0.42)';
      const rawLines = (obj.labelLatex ?? 'node')
        .split('\\\\')
        .map((s) => formatLatexForCanvasSketch(s).trim());
      const lineStep = 13;
      const firstBaselineY = y1 - ((rawLines.length - 1) * lineStep) / 2 + 4;
      return (
        <g key={obj.objectId} {...interactiveProps}>
          {obj.labelLatex && <title>{obj.labelLatex}</title>}
          <rect
            x={x1 - boxW / 2}
            y={y1 - boxH / 2}
            width={boxW}
            height={boxH}
            rx={nodeRx}
            fill={nodeFill}
            stroke={nodeStroke}
            strokeWidth={isSelected ? 1.9 : obj.strokeColor ? 1.5 : 1}
            strokeDasharray={obj.strokeColor ? undefined : '4 2'}
          />
          {!underPdf && (
            <text x={x1} y={firstBaselineY} textAnchor="middle" fontSize={10.5} fontFamily="var(--font-mono)" fill="#0f172a">
              {rawLines.map((lineText, lineIdx) => (
                <tspan key={lineIdx} x={x1} dy={lineIdx === 0 ? 0 : lineStep}>
                  {lineText || '\u00a0'}
                </tspan>
              ))}
            </text>
          )}
        </g>
      );
    }

    if (obj.kind === 'chemfig-molecule' || obj.kind === 'circuit-ground' || obj.kind === 'mech-support') {
      return (
        <g key={obj.objectId} {...interactiveProps}>
          <rect
            x={x1 - 28}
            y={y1 - 20}
            width={56}
            height={40}
            rx={4}
            fill={isSelected ? 'rgba(2, 132, 199, 0.09)' : 'rgba(255,255,255,0.01)'}
            stroke={isSelected ? '#0284c7' : 'rgba(2, 132, 199, 0.42)'}
            strokeWidth={isSelected ? 1.9 : 1}
            strokeDasharray="4 2"
          />
          {!underPdf && (
            <text x={x1} y={y1 + 4} textAnchor="middle" fontSize={10.5} fontFamily="var(--font-mono)" fill="#0f172a">
              {obj.chemFormula ?? obj.labelLatex?.replace(/\$/g, '') ?? obj.kind}
            </text>
          )}
        </g>
      );
    }

    // Segment-like package objects (`circuit-bipole`, `automata-edge`, `physics-spring`, `physics-wave`, `optics-lens`, `clean-line`, `clean-arrow`)
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    return (
      <g key={obj.objectId} {...interactiveProps}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={16} />
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={stroke}
          strokeWidth={isSelected ? 2.2 : underPdf ? 1.1 : 1.8}
          strokeDasharray={underPdf && !isSelected ? '4 3' : undefined}
          markerEnd={obj.kind === 'clean-arrow' || obj.kind === 'automata-edge' ? 'url(#sketch-arrow)' : undefined}
        />
        {isSelected && (
          <>
            <circle cx={x1} cy={y1} r={4} fill="#ffffff" stroke="#0284c7" strokeWidth={1.6} />
            <circle cx={x2} cy={y2} r={4} fill="#ffffff" stroke="#0284c7" strokeWidth={1.6} />
          </>
        )}
        {(!underPdf || isSelected) && (obj.circuitKind || obj.labelLatex) && (
          <text
            x={mx}
            y={my - 8}
            textAnchor="middle"
            fontSize={10}
            fontFamily="var(--font-mono)"
            fill="#0284c7"
          >
            {`${obj.circuitKind ? `${obj.circuitKind}:` : ''}${(obj.labelLatex ?? '').replace(/\$/g, '')}`}
          </text>
        )}
      </g>
    );
  };

  function renderScenePackageObject(obj: RecognizedPackageObject, item?: CanvasSceneStatement) {
    let transform = obj.kind.startsWith('clean-') ? item?.transform : undefined;
    if (obj.kind === 'clean-node' && transform && item?.ctm && !item.ctm.transformShape) {
      const offset = pkgMoveDrag?.objectId === obj.objectId ? pkgMoveDrag.deltaCm : null;
      const x = obj.x1Cm + (offset?.x ?? 0);
      const y = obj.y1Cm + (offset?.y ?? 0);
      const anchor = applyAffinePoint(item.ctm.ctm, x, y);
      transform = 'translate(' + ((anchor.x - x) * PX_PER_CM) + ' ' + ((y - anchor.y) * PX_PER_CM) + ')';
    }
    return (
      <CanvasClipGroup key={obj.objectId} ids={item?.clipIds ?? []} prefix={clipPrefix}>
        <g transform={transform}>{renderPackageObjectSvg(obj)}</g>
      </CanvasClipGroup>
    );
  }

  // Integer centimeter ticks for dynamic stage bounds (P04 + P05)
  const xTickIntegers = useMemo(() => {
    const out: number[] = [];
    for (let cm = Math.ceil(stageBounds.minXCm); cm <= Math.floor(stageBounds.maxXCm); cm++) {
      out.push(cm);
    }
    return out;
  }, [stageBounds]);

  const yTickIntegers = useMemo(() => {
    const out: number[] = [];
    for (let cm = Math.ceil(stageBounds.minYCm); cm <= Math.floor(stageBounds.maxYCm); cm++) {
      out.push(cm);
    }
    return out;
  }, [stageBounds]);

  const showSketchPane = canvasMode === 'sketch' || canvasMode === 'split' || canvasMode === 'onion';
  const showPdfPane = canvasMode === 'pdf' || canvasMode === 'split';

  const commitInlineNodeEdit = () => {
    if (!inlineNodeEdit) return;
    const target = ownedPrimitives.find((p) => p.id === inlineNodeEdit.primitiveId);
    if (!target) {
      setInlineNodeEdit(null);
      return;
    }
    const nextVals: Record<string, string> = {
      ...target.values,
      content: inlineNodeEdit.content.trim() || 'A',
      mode: inlineNodeEdit.mode,
    };
    if (inlineNodeEdit.anchor) nextVals.anchor = inlineNodeEdit.anchor;
    else delete nextVals.anchor;
    if (inlineNodeEdit.nodeId.trim()) nextVals.node_id = inlineNodeEdit.nodeId.trim();
    else delete nextVals.node_id;
    onApplyPrimitivePatch(target.id, nextVals, `Обновлена формула узла #${target.id}`);
    setInlineNodeEdit(null);
  };

  const hasAnyBeamerSpecs = useMemo(
    () => ownedPrimitives.some((p) => Boolean(p.values.beamer_spec)),
    [ownedPrimitives]
  );

  const selectedHasGroup = useMemo(
    () =>
      ownedPrimitives.some(
        (p) =>
          (p.id === selectedPrimitiveId || selectedPrimitiveIds.includes(p.id)) &&
          Boolean(p.values.group_id)
      ),
    [ownedPrimitives, selectedPrimitiveId, selectedPrimitiveIds]
  );

  return (
    <section
      aria-label="Холст и базовые инструменты TikZ"
      className={`flex flex-col h-full min-h-0 bg-[var(--tz-window)] border-r border-[var(--tz-outline)] ${
        highlightedZone ? 'ring-2 ring-inset ring-sky-500' : ''
      }`}
    >
      {/* Row 1: Unified Stage Bar (32px compact bar) */}
      <div className="min-h-[32px] flex flex-wrap items-center justify-between gap-1.5 px-2 py-1 bg-[var(--tz-panel)] border-b border-[var(--tz-outline)] relative">
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            className="inline-flex items-center p-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
            role="group"
            aria-label="Режим отображения рисунка"
          >
            <button
              type="button"
              data-testid="canvas-mode-sketch-btn"
              onClick={() => onChangeCanvasMode('sketch')}
              title="Интерактивный холст с живой 1:1 PDF-подложкой под сеткой"
              className={`px-1.5 py-0.5 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                canvasMode === 'sketch' || canvasMode === 'onion'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                  : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
              }`}
            >
              Холст
            </button>
            <button
              type="button"
              data-testid="canvas-mode-split-btn"
              onClick={() => onChangeCanvasMode('split')}
              title="Два окна: интерактивный холст и скомпилированный PDF"
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                canvasMode === 'split'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                  : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
              }`}
            >
              <span>Холст + PDF</span>
            </button>
            <button
              type="button"
              data-testid="canvas-mode-pdf-btn"
              onClick={() => onChangeCanvasMode('pdf')}
              title="Полноэкранный просмотр скомпилированного PDF"
              className={`px-1.5 py-0.5 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                canvasMode === 'pdf'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                  : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
              }`}
            >
              PDF
            </button>
          </div>

          {canvasMode === 'split' && (
            <div
              role="group"
              aria-label="Ориентация сплита"
              data-testid="split-orientation-toggle"
              className="inline-flex items-center p-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
            >
              <button
                type="button"
                data-testid="split-orientation-horizontal-btn"
                onClick={() => setSplitOrientation('horizontal')}
                aria-pressed={splitOrientation === 'horizontal'}
                title="Расположить Холст и PDF рядом (50/50 по горизонтали)"
                className={`px-1.5 py-0.5 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  splitOrientation === 'horizontal'
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                    : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                }`}
              >
                ◫ Рядом
              </button>
              <button
                type="button"
                data-testid="split-orientation-vertical-btn"
                onClick={() => setSplitOrientation('vertical')}
                aria-pressed={splitOrientation === 'vertical'}
                title="Расположить Холст и PDF друг над другом"
                className={`px-1.5 py-0.5 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  splitOrientation === 'vertical'
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                    : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                }`}
              >
                ⬒ Сверху-снизу
              </button>
            </div>
          )}

          {/* Honest PDF Underlay (PDF-подложка) Control — ONLY in sketch / onion */}
          {pdfUnderlay && (canvasMode === 'sketch' || canvasMode === 'onion') && (() => {
            const isAbsent = pdfState.status === 'absent';
            const isStale = pdfState.status === 'stale';
            const isEnabled = Boolean(pdfUnderlay.enabled && !isAbsent);
            const isRefMode = Boolean(referenceImageUrl && !isEnabled);
            const activeOpacity = isRefMode
              ? compositeLayers.referenceOpacity
              : pdfUnderlay.opacity;
            const pct = Math.round(activeOpacity * 100);
            const showOpacityTrigger = isEnabled || isRefMode;

            return (
              <div
                ref={underlayPopoverContainerRef}
                data-testid="pdf-underlay-controls"
                className={`relative inline-flex items-center gap-0.5 px-1 py-0.5 rounded border text-[11px] ${
                  isStale && isEnabled
                    ? 'bg-[var(--tz-warn-bg)] border-[var(--tz-warn-border)] text-[var(--tz-warn)]'
                    : isEnabled
                      ? 'bg-[var(--tz-ok-bg)] border-[var(--tz-ok-border)] text-[var(--tz-ok)]'
                      : 'bg-[var(--tz-inset)] border-[var(--tz-outline)] text-[var(--tz-muted)]'
                }`}
              >
                <button
                  type="button"
                  data-testid="toggle-pdf-underlay-btn"
                  disabled={isAbsent}
                  aria-pressed={isEnabled}
                  onClick={() => {
                    if (isAbsent) return;
                    onTogglePdfUnderlay?.();
                  }}
                  title={
                    isAbsent
                      ? 'Сначала соберите PDF (Ctrl+Enter) — подложка накладывает готовый PDF 1:1 под сетку холста'
                      : isStale && isEnabled
                        ? 'Подложка PDF отстаёт от кода — пересоберите документ (Ctrl+Enter)'
                        : 'Показать или скрыть PDF-подложку 1:1 под сеткой холста для сверки формул и подписей'
                  }
                  className={`inline-flex items-center gap-1 px-1 py-0.5 rounded transition-colors whitespace-nowrap ${
                    isAbsent
                      ? 'text-[var(--tz-muted)] opacity-55 cursor-not-allowed'
                      : isStale && isEnabled
                        ? 'text-[var(--tz-warn)] font-semibold'
                        : isEnabled
                          ? 'text-[var(--tz-ok)] font-semibold'
                          : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  {isAbsent ? (
                    <EyeOff className="w-3 h-3 shrink-0" />
                  ) : isStale && isEnabled ? (
                    <AlertTriangle className="w-3 h-3 shrink-0 text-[var(--tz-warn)]" />
                  ) : isEnabled ? (
                    <Eye className="w-3 h-3 shrink-0" />
                  ) : (
                    <EyeOff className="w-3 h-3 shrink-0" />
                  )}
                  <span>
                    {isAbsent
                      ? 'PDF-подложка'
                      : pdfUnderlay.loading
                        ? 'Подложка…'
                        : isStale && isEnabled
                          ? 'PDF-подложка (старый)'
                          : 'PDF-подложка'}
                  </span>
                </button>

                {(isAbsent || isStale) && (
                  <button
                    type="button"
                    data-testid="canvas-underlay-inline-build-btn"
                    disabled={Boolean(pdfUnderlay.loading)}
                    onClick={() => {
                      if (isAbsent && !pdfUnderlay.enabled) {
                        onTogglePdfUnderlay?.();
                      }
                      (onBuildPdfNow ?? onTriggerBuild)();
                    }}
                    title={
                      isAbsent
                        ? 'Собрать PDF прямо здесь для включения подложки 1:1 (Ctrl+Enter)'
                        : 'Обновить устаревшую PDF-подложку (Ctrl+Enter)'
                    }
                    className={`inline-flex items-center gap-1 min-h-[28px] min-w-[28px] px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      isStale
                        ? 'bg-[var(--tz-warn-bg)] border-[var(--tz-warn-border)] text-[var(--tz-warn)] hover:bg-[var(--tz-hover)]'
                        : 'bg-[var(--tz-accent)] border-transparent text-white hover:opacity-95'
                    }`}
                  >
                    <Play className="w-3 h-3 shrink-0" />
                    <span>{isAbsent ? 'Собрать' : 'Обновить'}</span>
                  </button>
                )}

                {showOpacityTrigger && (
                  <button
                    type="button"
                    data-testid="pdf-underlay-opacity-popover-btn"
                    aria-expanded={pdfUnderlayPopoverOpen}
                    onClick={() => setPdfUnderlayPopoverOpen((v) => !v)}
                    title={
                      isRefMode
                        ? `Настроить прозрачность фонового скана (${pct}%)`
                        : `Настроить прозрачность PDF-подложки (${pct}%)`
                    }
                    className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded hover:bg-[var(--tz-hover)] tabular-nums text-[11px] whitespace-nowrap"
                  >
                    <span>{pct}% ▾</span>
                  </button>
                )}

                {!isAbsent && pdfUnderlay.response?.pdfBase64 && onDownloadRenderedPdf && (
                  <button
                    type="button"
                    data-testid="download-rendered-pdf-btn"
                    onClick={onDownloadRenderedPdf}
                    title={`Сохранить актуальный PDF (${pdfUnderlay.response.engineLabelRu}, ${pdfUnderlay.response.renderMs} мс)`}
                    className="p-0.5 rounded hover:bg-[var(--tz-hover)] text-[var(--tz-link)]"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                )}

                {pdfUnderlayPopoverOpen && showOpacityTrigger && (
                  <div
                    data-testid="pdf-underlay-opacity-popover"
                    className="absolute left-0 top-full mt-1 w-60 z-40 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] shadow-xl p-2.5 text-xs space-y-2 text-[var(--tz-text)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium">
                        {isRefMode ? 'Прозрачность фонового скана' : 'Прозрачность PDF-подложки'}
                      </span>
                      <span className="tabular-nums text-[11px] font-semibold">
                        {pct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      data-testid="canvas-tracing-opacity-slider"
                      aria-label="Прозрачность кальки на холсте (0–100%)"
                      value={pct}
                      onChange={(e) => {
                        const next = Number(e.target.value) / 100;
                        if (isRefMode) {
                          onChangeCompositeLayers?.({
                            referenceOpacity: next,
                            referenceVisible: next > 0,
                          });
                        } else {
                          if (!pdfUnderlay.enabled && next > 0) {
                            onTogglePdfUnderlay?.();
                          }
                          onChangePdfUnderlayOpacity?.(next);
                        }
                      }}
                      className="w-full h-1.5 accent-[var(--tz-accent)] cursor-pointer"
                    />
                    <div className="flex items-center justify-between gap-1">
                      {[25, 50, 65, 85].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            const next = preset / 100;
                            if (isRefMode) {
                              onChangeCompositeLayers?.({
                                referenceOpacity: next,
                                referenceVisible: true,
                              });
                            } else {
                              if (!pdfUnderlay.enabled) {
                                onTogglePdfUnderlay?.();
                              }
                              onChangePdfUnderlayOpacity?.(next);
                            }
                          }}
                          className={`flex-1 py-0.5 rounded border text-[11px] tabular-nums ${
                            Math.abs(pct - preset) <= 2
                              ? 'bg-[var(--tz-active)] border-[var(--tz-accent)] text-[var(--tz-text)]'
                              : 'bg-[var(--tz-inset)] border-[var(--tz-outline)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                          }`}
                        >
                          {preset}%
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {showSketchPane && (
            <>
              {/* Cartesian / Polar (r-theta) / Isometric (30°) Grid Selector */}
              <select
                aria-label="Тип координатной сетки холста"
                data-testid="canvas-grid-mode-select"
                title="Тип координатной сетки: Декартова, полярная (r·θ) или изометрическая (30°)"
                value={gridMode}
                onChange={(e) => setGridMode(e.target.value as CanvasGridMode)}
                className="px-1 py-0.5 rounded bg-[var(--tz-button)] text-[var(--tz-text)] border border-[var(--tz-outline)] text-[11px] font-medium"
              >
                <option value="cartesian">Декарт</option>
                <option value="polar">r·θ</option>
                <option value="isometric">30°</option>
              </select>

              <button
                type="button"
                onClick={() => setSmartSnapEnabled((v) => !v)}
                aria-pressed={smartSnapEnabled}
                title="Умное прилипание к центрам, узлам и краям фигур"
                className={`p-1 rounded border transition-colors ${
                  smartSnapEnabled
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                    : 'bg-[var(--tz-button)] text-[var(--tz-muted)] border-[var(--tz-outline)]'
                }`}
              >
                <Crosshair className="w-3 h-3" />
              </button>

              {visualDiffReport && visualDiffReport.totalChanges > 0 && (
                <button
                  type="button"
                  data-testid="toggle-visual-diff-overlay-btn"
                  onClick={() => setShowVisualDiffOverlay((v) => !v)}
                  aria-pressed={showVisualDiffOverlay}
                  title="Показать призрачный слой изменённых или удалённых фигур предыдущей ревизии с точечным откатом"
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono ${
                    showVisualDiffOverlay
                      ? 'bg-[var(--tz-err-bg)] text-[var(--tz-err)] border-[var(--tz-err-border)]'
                      : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] border-[var(--tz-outline)]'
                  }`}
                >
                  <GitCompareArrows className="w-3 h-3" />
                  <span>{visualDiffReport.totalChanges}</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Right side: Zoom / Page Indicator in PDF mode, or Fit 100% + Compact "Вид ▾" Popover */}
        <div className="flex items-center gap-1 text-[11px]">
          {canvasMode === 'pdf' ? (
            <>
              <span
                data-testid="pdf-page-indicator"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] tabular-nums text-[11px] text-[var(--tz-muted)] whitespace-nowrap"
              >
                {activeBeamerSlide !== null ? `Кадр ${activeBeamerSlide}` : 'Стр. 1/1'}
              </span>
              <select
                aria-label="Масштаб просмотра PDF"
                data-testid="pdf-zoom-select"
                value={String(zoomPercent)}
                onChange={(e) => setZoomPercent(Number(e.target.value))}
                className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] text-[var(--tz-text)] border border-[var(--tz-outline)] font-mono text-[11px]"
              >
                {[50, 75, 100, 125, 150, 200].map((z) => (
                  <option key={z} value={z}>
                    {z}%
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              {(zoomPercent !== 100 || panOffsetSvg.x !== 0 || panOffsetSvg.y !== 0) && (
                <button
                  type="button"
                  onClick={handleFitView}
                  title="Вписать лист в окно и сбросить панораму"
                  aria-label="Вписать лист в окно"
                  className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] border border-[var(--tz-outline)] text-[11px] whitespace-nowrap"
                >
                  <Maximize className="w-2.5 h-2.5" />
                  <span>100%</span>
                </button>
              )}

              {showCanvasPackageBar && (
                <button
                  type="button"
                  data-testid="canvas-package-palette-toggle"
                  aria-expanded={packagePaletteExpanded || isPackageCanvasTool(activeTool)}
                  onClick={() => setPackagePaletteExpanded((v) => !v)}
                  title="Показать или скрыть палитру инженерных штампов (графики, оптика, схемы, ГОСТ)"
                  className={`inline-flex items-center gap-1 min-h-[28px] min-w-[28px] px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap transition-colors ${
                    packagePaletteExpanded || isPackageCanvasTool(activeTool)
                      ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                      : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] border-[var(--tz-outline)]'
                  }`}
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span className="hidden xl:inline">Пакеты</span>
                </button>
              )}

              <div ref={viewPopoverContainerRef} className="relative">
                <button
                  type="button"
                  data-testid="canvas-view-sheet-popover-btn"
                  aria-expanded={viewPopoverOpen}
                  onClick={() => setViewPopoverOpen((v) => !v)}
                  title={viewPopoverOpen ? undefined : 'Параметры листа, шага привязки, масштаба камеры, колонки журнала и цветопробы'}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${
                    viewPopoverOpen || activeJournalGauge.id !== 'none' || colorProofMode !== 'normal'
                      ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                      : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] border-[var(--tz-outline)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>Вид ▾</span>
                </button>

                {viewPopoverOpen && (
                  <div
                    data-testid="canvas-view-sheet-popover"
                    className="absolute right-0 top-full mt-1 w-72 z-40 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] shadow-xl p-2.5 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--tz-muted)]">Диапазон листа:</span>
                      <select
                        aria-label="Диапазон координат холста и квадранты"
                        value={boundsPresetId}
                        onChange={(e) => {
                          setBoundsPresetId(e.target.value as StageBoundsPresetId);
                          setPanOffsetSvg({ x: 0, y: 0 });
                        }}
                        className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[var(--tz-text)] border border-[var(--tz-outline)] font-mono text-[11px]"
                      >
                        {STAGE_BOUNDS_PRESETS.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.labelRu}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[var(--tz-muted)]">
                        <Grid3x3 className="w-3 h-3" />
                        <span>Шаг привязки:</span>
                      </span>
                      <select
                        aria-label="Шаг привязки к сетке холста"
                        value={String(gridSnap)}
                        onChange={(e) => setGridSnap(Number(e.target.value) as GridSnapCm)}
                        className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[var(--tz-text)] border border-[var(--tz-outline)] font-mono text-[11px]"
                      >
                        <option value="0.25">0.25 см</option>
                        <option value="0.1">0.10 см</option>
                        <option value="0">Свободно</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[var(--tz-muted)]">
                        <ZoomIn className="w-3 h-3" />
                        <span>Масштаб камеры:</span>
                      </span>
                      <select
                        aria-label="Масштаб камеры холста"
                        value={String(zoomPercent)}
                        onChange={(e) => setZoomPercent(Number(e.target.value))}
                        className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[var(--tz-text)] border border-[var(--tz-outline)] font-mono text-[11px]"
                      >
                        {[50, 75, 100, 125, 150, 200].map((z) => (
                          <option key={z} value={z}>
                            {z}%
                          </option>
                        ))}
                      </select>
                    </div>

                    {onChangeFigureProfile && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--tz-muted)]">Профиль рисунка:</span>
                        <select
                          aria-label="Профиль специализации рисунка"
                          data-testid="view-popover-figure-profile-select"
                          value={figureProfileId}
                          onChange={(e) =>
                            onChangeFigureProfile(e.target.value as AtomicFigureProfileId)
                          }
                          className="max-w-[140px] px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[var(--tz-text)] border border-[var(--tz-outline)] text-[11px]"
                        >
                          {ATOMIC_FIGURE_PROFILES.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.shortLabelRu}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--tz-muted)]">Колонка журнала:</span>
                      <select
                        aria-label="Эталон полосы набора научного журнала"
                        value={journalGaugeId}
                        onChange={(e) => onChangeJournalGaugeId(e.target.value as JournalGaugeId)}
                        className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[var(--tz-text)] border border-[var(--tz-outline)] font-mono text-[11px]"
                      >
                        {JOURNAL_COLUMN_GAUGES.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.shortLabelRu}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--tz-muted)]">Цветопроба:</span>
                      <select
                        aria-label="Цветопроба холста для печати"
                        value={colorProofMode}
                        onChange={(e) => onChangeColorProofMode(e.target.value as ColorProofMode)}
                        className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[var(--tz-text)] border border-[var(--tz-outline)] text-[11px]"
                      >
                        <option value="normal">Цветная (норма)</option>
                        <option value="grayscale">Ч/Б печать</option>
                        <option value="deuteranopia">Дейтеранопия</option>
                      </select>
                    </div>

                    {canvasMode === 'onion' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--tz-muted)]">Прозрачность PDF:</span>
                        <select
                          aria-label="Прозрачность слоя PDF-подложки"
                          value={String(onionOpacity)}
                          onChange={(e) => setOnionOpacity(Number(e.target.value) as 0.3 | 0.55 | 0.8)}
                          className="px-1.5 py-0.5 rounded bg-[var(--tz-inset)] text-[var(--tz-text)] border border-[var(--tz-outline)] font-mono text-[11px]"
                        >
                          <option value="0.3">PDF 30%</option>
                          <option value="0.55">PDF 55%</option>
                          <option value="0.8">PDF 80%</option>
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Row 2: Domain Contextual Strip (progressive disclosure — collapsed by default!) */}
      {showSketchPane &&
        showCanvasPackageBar &&
        (packagePaletteExpanded || isPackageCanvasTool(activeTool)) &&
        (() => {
        const allFams = [
          'circuitikz',
          'chemfig',
          'pgfplots',
          'physics-optics',
          'mechanics',
          'automata',
        ] as const;
        const visibleFams = enabledCanvasFamilies
          ? allFams.filter((f) => enabledCanvasFamilies.includes(f))
          : allFams;
        if (visibleFams.length === 0 && !onOpenToolset) return null;
        return (
        <div
          data-testid="package-canvas-palette"
          className="flex flex-wrap items-center justify-between gap-1 px-2 py-1 bg-[var(--tz-window)] border-b border-[var(--tz-outline)] text-[11px]"
        >
          {/* Domain Family Icon Strip (genuine domain tool families only) */}
          <div
            role="tablist"
            aria-label="Семейство инженерных пакетов"
            className="inline-flex items-center p-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] gap-0.5"
          >
            {visibleFams.map((famId) => {
              const meta = PACKAGE_FAMILY_META[famId];
              const isFamActive = pkgFamilyId === famId;
              return (
                <button
                  key={famId}
                  type="button"
                  role="tab"
                  data-testid={`pkg-family-${famId}`}
                  aria-selected={isFamActive}
                  title={meta.tooltipRu}
                  onClick={() => setPkgFamilyId(isFamActive ? 'none' : famId)}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[11px] font-medium transition-colors whitespace-nowrap ${
                    isFamActive
                      ? 'bg-[var(--tz-panel)] text-[var(--tz-link)] shadow-xs font-semibold'
                      : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                  }`}
                >
                  <PackageSchematicIcon familyId={famId} className="w-3.5 h-3.5 shrink-0" />
                  <span className={isFamActive ? 'inline' : 'hidden xl:inline'}>{meta.shortRu}</span>
                </button>
              );
            })}
            {onOpenToolset && (
              <button
                type="button"
                onClick={onOpenToolset}
                title="Настроить видимые палитры пакетов («Наборы элементов»)"
                aria-label="Настроить палитры пакетов"
                className="px-1 py-0.5 rounded-sm text-[11px] text-[var(--tz-muted)] hover:text-[var(--tz-text)] hover:bg-[var(--tz-hover)]"
              >
                +
              </button>
            )}
          </div>

          {/* Schematic Symbol Tool Buttons for Active Domain Family */}
          {pkgFamilyId !== 'none' && pkgFamilyId !== 'tikz-clean' && visibleFams.includes(pkgFamilyId as typeof allFams[number]) && (
            <div className="flex flex-wrap items-center gap-1">
              {PACKAGE_CANVAS_TOOLS.filter((t) => t.familyId === pkgFamilyId).map((tool) => {
                const active = activeTool === tool.id;
                const techBadge = PACKAGE_TOOL_TECH_BADGE[tool.id];
                return (
                  <button
                    key={tool.id}
                    type="button"
                    data-testid={`pkg-tool-${tool.id}`}
                    aria-pressed={active}
                    aria-label={tool.titleRu}
                    title={`${tool.titleRu} — ${tool.conceptSummaryRu}`}
                    onClick={() => onSelectTool(active ? 'select' : tool.id)}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[var(--tz-accent)] text-white border-[var(--tz-accent)]'
                        : 'bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] border-[var(--tz-outline)]'
                    }`}
                  >
                    <PackageSchematicIcon toolId={tool.id} className="w-4 h-3.5 shrink-0" />
                    <span>{techBadge}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        );
      })()}

      {/* E03: Horizontal Split: 38px Left Vertical CAD Tool Rail + Main Stage Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {showSketchPane && (
        <div
          role="toolbar"
          aria-orientation="vertical"
          aria-label="Вертикальная палитра инструментов САПР"
          data-testid="canvas-vertical-tool-rail"
          className="w-10 shrink-0 flex flex-col items-center gap-1 py-1.5 px-1 bg-[var(--tz-panel)] border-r border-[var(--tz-outline)] overflow-y-auto"
        >
          {[
            { id: 'select' as const, label: 'Выбор и ручки (V)', key: 'V', Icon: MousePointer },
            { id: 'marquee' as const, label: 'Рамка выделения (B)', key: 'B', Icon: BoxSelect },
          ].map((item) => {
            const active = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTool(item.id)}
                aria-pressed={active}
                aria-label={item.label}
                title={item.label}
                className={`w-8 h-7 flex flex-col items-center justify-center rounded border transition-colors shrink-0 ${
                  active
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                    : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)] border-transparent'
                }`}
              >
                <item.Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}

          <div className="w-6 border-t border-[var(--tz-outline)] my-0.5" aria-hidden="true" />

          {PRIMITIVE_TOOLS.map((tool) => {
            const Icon = TOOL_ICONS[tool.id];
            const isActive = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onSelectTool(tool.id)}
                aria-pressed={isActive}
                aria-label={`Инструмент ${tool.titleRu} (${tool.hotkey})`}
                title={`${tool.titleRu} (${tool.hotkey})`}
                className={`w-8 h-7 flex items-center justify-center rounded border transition-colors shrink-0 ${
                  isActive
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                    : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)] border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}

          <div className="w-6 border-t border-[var(--tz-outline)] my-0.5" aria-hidden="true" />

          {/* Contextual tools filtered by the active Atomic Figure Specialization Profile */}
          {isContextualToolVisible('arc3') && (
            <button
              type="button"
              data-testid="tool-arc3-btn"
              onClick={() => {
                setArc3DraftPts([]);
                onSelectTool('arc3');
              }}
              aria-pressed={activeTool === 'arc3'}
              aria-label="Дуга окружности по 3 точкам (горячая клавиша G)"
              title="Дуга окружности по 3 точкам P1 → Pmid → P2 (G)"
              className={`w-8 h-7 flex items-center justify-center rounded border transition-colors shrink-0 ${
                activeTool === 'arc3'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                  : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)] border-transparent'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
            </button>
          )}

          {isContextualToolVisible('polygon') && (
            <button
              type="button"
              onClick={() => {
                setPolyDraftPts([]);
                onSelectTool('polygon');
              }}
              aria-pressed={activeTool === 'polygon'}
              aria-label="Замкнутый полигон -- cycle или ломаная по точкам (горячая клавиша P)"
              title="Многоугольник (-- cycle) или ломаная по точкам (P)"
              className={`w-8 h-7 flex items-center justify-center rounded border transition-colors shrink-0 ${
                activeTool === 'polygon'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                  : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)] border-transparent'
              }`}
            >
              <Pentagon className="w-3.5 h-3.5" />
            </button>
          )}

          {isContextualToolVisible('callout') && (
            <button
              type="button"
              onClick={() => onSelectTool('callout')}
              aria-pressed={activeTool === 'callout'}
              aria-label="Размерная выноска ГОСТ / ISO |<->| (горячая клавиша D)"
              title="Размерная выноска ГОСТ |<->| (D)"
              className={`w-8 h-7 flex items-center justify-center rounded border transition-colors shrink-0 ${
                activeTool === 'callout'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                  : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)] border-transparent'
              }`}
            >
              <MoveHorizontal className="w-3.5 h-3.5" />
            </button>
          )}

          {isContextualToolVisible('measure') && (
            <button
              type="button"
              onClick={() => {
                setMeasureRay(null);
                onSelectTool('measure');
              }}
              aria-pressed={activeTool === 'measure'}
              aria-label="Линейка-измеритель расстояний и углов (горячая клавиша M)"
              title="Линейка-транспортир ΔX, ΔY, L, ∠° (M)"
              className={`w-8 h-7 flex items-center justify-center rounded border transition-colors shrink-0 ${
                activeTool === 'measure'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                  : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)] border-transparent'
              }`}
            >
              <Ruler className="w-3.5 h-3.5" />
            </button>
          )}

          {isContextualToolVisible('eyedropper') && (
            <button
              type="button"
              onClick={() => onSelectTool('eyedropper')}
              aria-pressed={activeTool === 'eyedropper'}
              aria-label="Пипетка стиля контура и заливки (горячая клавиша I)"
              title="Пипетка стиля контура и заливки (I)"
              className={`w-8 h-7 flex items-center justify-center rounded border transition-colors shrink-0 ${
                activeTool === 'eyedropper'
                  ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)]'
                  : 'bg-[var(--tz-button)] text-[var(--tz-muted)] hover:bg-[var(--tz-hover)] hover:text-[var(--tz-text)] border-transparent'
              }`}
            >
              <Pipette className="w-3.5 h-3.5" />
            </button>
          )}

          {activeTool === 'digitize' && (
            <button
              type="button"
              onClick={() => onSelectTool('select')}
              title={`Оцифровка (${digitizerPointsCm.length}) · Стоп`}
              className="w-8 h-7 flex items-center justify-center rounded bg-[var(--tz-ok-bg)] text-[var(--tz-ok)] border border-[var(--tz-ok-border)] shrink-0"
            >
              <ScanLine className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="w-6 border-t border-[var(--tz-outline)] my-0.5" aria-hidden="true" />

          {onOpenProfileWorkshop && (
            <button
              type="button"
              data-testid="rail-profile-workshop-btn"
              onClick={onOpenProfileWorkshop}
              aria-label={`Генератор профиля: ${activeProfileSpec.quickWorkshopLabelRu}`}
              title={`Открыть генератор текущего профиля «${activeProfileSpec.shortLabelRu}»: ${activeProfileSpec.quickWorkshopLabelRu}`}
              className="w-8 h-7 flex items-center justify-center rounded border border-[var(--tz-accent)]/50 bg-[var(--tz-accent)]/15 hover:bg-[var(--tz-accent)]/25 text-[var(--tz-link)] shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            data-testid="rail-toggle-all-tools-btn"
            onClick={() => setShowAllRailTools((v) => !v)}
            aria-pressed={showAllRailTools}
            aria-label={
              showAllRailTools
                ? 'Оставить только инструменты текущего профиля рисунка'
                : 'Показать все дополнительные инструменты палитры'
            }
            title={
              showAllRailTools
                ? `Скрыть неиспользуемые инструменты (оставить профиль «${activeProfileSpec.shortLabelRu}»)`
                : 'Показать все дополнительные инструменты (Дуга, Полигон, Выноска, Линейка, Пипетка)'
            }
            className={`w-8 min-h-[28px] h-7 flex items-center justify-center rounded text-[11px] font-mono shrink-0 ${
              showAllRailTools
                ? 'bg-[var(--tz-active)] text-[var(--tz-text)]'
                : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
            }`}
          >
            {showAllRailTools ? '−' : '⋯'}
          </button>
        </div>
        )}

        {/* Main Stage Body */}
        <div
          data-testid="canvas-main-stage-body"
          className={`flex-1 min-w-0 min-h-0 gap-2 p-2 bg-[var(--tz-inset)] ${
            canvasMode === 'split' && splitOrientation === 'horizontal'
              ? 'grid grid-cols-2 overflow-hidden'
              : canvasMode === 'pdf'
                ? 'flex flex-col overflow-hidden'
                : 'flex flex-col overflow-y-auto'
          }`}
        >
          {showSketchPane && (
            <div
              className={`flex-1 flex flex-col rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] overflow-hidden ${
                canvasMode === 'split' && splitOrientation === 'horizontal'
                  ? 'min-w-0 min-h-0 h-full'
                  : 'min-h-[250px]'
              }`}
            >
              {(Boolean(handleDrag || moveDrag || (dragStart && draftPreview)) ||
                activeTool !== 'select') && (
                <div className="flex items-center justify-between gap-2 px-3 py-1 text-xs border-b border-[var(--tz-outline)] bg-[var(--tz-panel)]">
                  <div className="flex items-center gap-1.5 text-[var(--tz-muted)] min-w-0 truncate">
                    <span className="font-medium text-[var(--tz-text)] shrink-0">Инструмент</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate text-[11px] tabular-nums">
                      {handleDrag
                        ? `Правка ручки «${handleDrag.handleId}» у #${handleDrag.primitiveId}${handleDrag.snappedNodeId ? ` → привязка (${handleDrag.snappedNodeId})` : ''}`
                        : activeTool === 'arc3'
                          ? `Дуга по 3 точкам: кликните точку ${arc3DraftPts.length + 1}/3 на холсте`
                          : dragStart && draftPreview
                            ? `Черновик: ${draftPreview.metricsLabelRu} · ${draftPreview.tikzCommand}`
                            : moveDrag
                              ? `Сдвиг (${moveDrag.ids.length} шт.): ΔX ${moveDrag.deltaCm.x >= 0 ? '+' : ''}${moveDrag.deltaCm.x.toFixed(2)}см, ΔY ${moveDrag.deltaCm.y >= 0 ? '+' : ''}${moveDrag.deltaCm.y.toFixed(2)}см`
                              : activeTool === 'measure'
                                ? 'Потяните линейку между двумя точками для замера ΔX, ΔY, L и угла ∠°'
                                : activeTool === 'marquee'
                                  ? 'Растяните рамку для группового выделения и выравнивания примитивов'
                                  : `Растяните курсором на листе: «${
                                      PACKAGE_CANVAS_TOOLS.find((t) => t.id === activeTool)?.titleRu ??
                                      PRIMITIVE_TOOLS.find((t) => t.id === activeTool)?.titleRu ??
                                      activeTool
                                    }»`}
                    </span>
                  </div>
                </div>
              )}

            {/* P08: Quick Inline Node Formula Editor on Double-Click */}
            {inlineNodeEdit && (
              <form
                data-testid="inline-node-editor"
                onSubmit={(e) => {
                  e.preventDefault();
                  commitInlineNodeEdit();
                }}
                className="px-3 py-1.5 bg-[var(--tz-inset)] border-b border-[var(--tz-accent)] flex flex-wrap items-center gap-1.5 text-xs"
              >
                <span className="font-mono text-[11px] text-[var(--tz-link)] font-semibold shrink-0">
                  Узел #{inlineNodeEdit.primitiveId}:
                </span>
                <select
                  aria-label="Режим текста узла"
                  value={inlineNodeEdit.mode}
                  onChange={(e) =>
                    setInlineNodeEdit({ ...inlineNodeEdit, mode: e.target.value as 'math' | 'text' })
                  }
                  className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
                >
                  <option value="math">$math$</option>
                  <option value="text">text</option>
                </select>
                <input
                  type="text"
                  autoFocus
                  value={inlineNodeEdit.content}
                  onChange={(e) => setInlineNodeEdit({ ...inlineNodeEdit, content: e.target.value })}
                  aria-label="Формула или подпись узла"
                  className="flex-1 min-w-[130px] px-2 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-xs"
                />
                <input
                  type="text"
                  value={inlineNodeEdit.nodeId}
                  onChange={(e) => setInlineNodeEdit({ ...inlineNodeEdit, nodeId: e.target.value })}
                  placeholder="ID (напр. L1)"
                  aria-label="Символическое имя узла TikZ"
                  className="w-24 px-2 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
                />
                <select
                  aria-label="Якорь узла TikZ"
                  value={inlineNodeEdit.anchor}
                  onChange={(e) => setInlineNodeEdit({ ...inlineNodeEdit, anchor: e.target.value })}
                  className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
                >
                  {ALLOWED_NODE_ANCHORS.map((anc) => (
                    <option key={anc || 'default'} value={anc}>
                      {anc || 'center'}
                    </option>
                  ))}
                </select>
                <div className="inline-flex items-center gap-0.5">
                  {['\\alpha', '\\lambda', '\\omega', '\\Delta', '\\frac{a}{b}', '\\text{}'].map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() =>
                        setInlineNodeEdit((prev) =>
                          prev ? { ...prev, content: `${prev.content}${sym}` } : null
                        )
                      }
                      className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-mono text-[11px]"
                    >
                      {sym}
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  aria-label="Сохранить подпись узла"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tz-accent)] text-white font-medium"
                >
                  <Check className="w-3 h-3" />
                  <span>ОК</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInlineNodeEdit(null)}
                  aria-label="Отменить быструю правку узла"
                  className="p-0.5 rounded hover:bg-[var(--tz-hover)] text-[var(--tz-muted)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            {/* P36: Active Multi-Vertex Polygon / Polyline Commit Strip */}
            {activeTool === 'polygon' && polyDraftPts.length > 0 && (
              <div
                data-testid="polygon-draft-bar"
                className="px-3 py-1.5 bg-[var(--tz-inset)] border-b border-[var(--tz-accent)] flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="font-mono text-[11px] text-[var(--tz-text)]">
                  Контур: отмечено вершин <strong>{polyDraftPts.length}</strong> (кликните первую точку для замыкания)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={polyDraftPts.length < 3}
                    title={
                      polyDraftPts.length < 3
                        ? 'Для замкнутого многоугольника нужно минимум 3 вершины'
                        : 'Замкнуть контур в многоугольник (-- cycle)'
                    }
                    onClick={() => {
                      onCreatePolygonFromGesture(polyDraftPts, true);
                      setPolyDraftPts([]);
                    }}
                    className="px-2.5 py-0.5 rounded bg-[var(--tz-accent)] text-white disabled:opacity-45 font-medium whitespace-nowrap"
                  >
                    Замкнуть (-- cycle)
                  </button>
                  <button
                    type="button"
                    disabled={polyDraftPts.length < 2}
                    title={
                      polyDraftPts.length < 2
                        ? 'Для ломаной нужно минимум 2 вершины'
                        : 'Сохранить открытую ломаную линию'
                    }
                    onClick={() => {
                      onCreatePolygonFromGesture(polyDraftPts, false);
                      setPolyDraftPts([]);
                    }}
                    className="px-2.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-45 border border-[var(--tz-outline)] whitespace-nowrap"
                  >
                    Оставить ломаную
                  </button>
                  <button
                    type="button"
                    onClick={() => setPolyDraftPts([])}
                    className="px-2 py-0.5 text-[var(--tz-muted)] hover:text-[var(--tz-text)]"
                  >
                    Сброс
                  </button>
                </div>
              </div>
            )}

            <div
              ref={sketchContainerRef}
              className="relative flex-1 min-h-0 flex items-center justify-center p-2 bg-[var(--tz-inset)] text-slate-900 overflow-hidden"
            >
              {selectedPrimitiveIds.length < 2 &&
                (primarySelectedLive ||
                  selectedCleanPrimitive ||
                  selectedPackageObject ||
                  packageObjects.some((p) => p.objectId === selectedPackageObjectId)) &&
                (() => {
                  const activeClean = primarySelectedLive ? null : selectedCleanPrimitive;
                  const activePkg =
                    primarySelectedLive || selectedCleanPrimitive
                      ? null
                      : (selectedPackageObject ??
                          packageObjects.find((p) => p.objectId === selectedPackageObjectId) ??
                          null);

                  const boundsOfValues = (
                    tool: string,
                    v: Record<string, string | undefined>
                  ): { x1: number; y1: number; x2: number; y2: number } | null => {
                    if (tool === 'circle') {
                      const cx = parseTikzCoordLiteralToCm(v.center_x);
                      const cy = parseTikzCoordLiteralToCm(v.center_y);
                      const r = parseTikzCoordLiteralToCm(v.radius);
                      if (cx !== null && cy !== null && r !== null) {
                        return { x1: cx - r, y1: cy - r, x2: cx + r, y2: cy + r };
                      }
                      return null;
                    }
                    if (tool === 'node') {
                      const x = parseTikzCoordLiteralToCm(v.x);
                      const y = parseTikzCoordLiteralToCm(v.y);
                      if (x !== null && y !== null) {
                        return { x1: x - 0.5, y1: y - 0.3, x2: x + 0.5, y2: y + 0.3 };
                      }
                      return null;
                    }
                    if (tool === 'cubic') {
                      const xs = [
                        parseTikzCoordLiteralToCm(v.start_x),
                        parseTikzCoordLiteralToCm(v.control1_x),
                        parseTikzCoordLiteralToCm(v.control2_x),
                        parseTikzCoordLiteralToCm(v.end_x),
                      ].filter((n): n is number => n !== null);
                      const ys = [
                        parseTikzCoordLiteralToCm(v.start_y),
                        parseTikzCoordLiteralToCm(v.control1_y),
                        parseTikzCoordLiteralToCm(v.control2_y),
                        parseTikzCoordLiteralToCm(v.end_y),
                      ].filter((n): n is number => n !== null);
                      if (xs.length >= 2 && ys.length >= 2) {
                        return {
                          x1: Math.min(...xs),
                          y1: Math.min(...ys),
                          x2: Math.max(...xs),
                          y2: Math.max(...ys),
                        };
                      }
                      return null;
                    }
                    const x1 = parseTikzCoordLiteralToCm(v.start_x);
                    const y1 = parseTikzCoordLiteralToCm(v.start_y);
                    const x2 = parseTikzCoordLiteralToCm(v.end_x);
                    const y2 = parseTikzCoordLiteralToCm(v.end_y);
                    if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
                      return {
                        x1: Math.min(x1, x2),
                        y1: Math.min(y1, y2),
                        x2: Math.max(x1, x2),
                        y2: Math.max(y1, y2),
                      };
                    }
                    return null;
                  };

                  const getBoundsCm = (): { x1: number; y1: number; x2: number; y2: number } | null => {
                    if (activeClean) return boundsOfValues(activeClean.tool, activeClean.values);
                    if (activePkg) {
                      return {
                        x1: Math.min(activePkg.x1Cm, activePkg.x2Cm),
                        y1: Math.min(activePkg.y1Cm, activePkg.y2Cm),
                        x2: Math.max(activePkg.x1Cm, activePkg.x2Cm),
                        y2: Math.max(activePkg.y1Cm, activePkg.y2Cm),
                      };
                    }
                    if (primarySelectedLive) {
                      return boundsOfValues(primarySelectedLive.tool, primarySelectedLive.values);
                    }
                    return null;
                  };

                  void quickBarLayoutTick;
                  let floatingStyle: React.CSSProperties = { top: 8, left: 8 };
                  const boundsCm = getBoundsCm();
                  const svgEl = svgRef.current;
                  const containerEl = sketchContainerRef.current;
                  const barEl = quickBarWrapRef.current;
                  if (boundsCm && svgEl && containerEl && vbW > 0 && vbH > 0) {
                    const svgRect = svgEl.getBoundingClientRect();
                    const containerRect = containerEl.getBoundingClientRect();
                    if (svgRect.width > 0 && svgRect.height > 0 && containerRect.width > 0) {
                      const scale = Math.min(svgRect.width / vbW, svgRect.height / vbH);
                      const offX = (svgRect.width - vbW * scale) / 2;
                      const offY = (svgRect.height - vbH * scale) / 2;
                      const toScreenX = (cmX: number) =>
                        svgRect.left - containerRect.left + offX + (cmToSvgX(cmX) - vbX) * scale;
                      const toScreenY = (cmY: number) =>
                        svgRect.top - containerRect.top + offY + (cmToSvgY(cmY) - vbY) * scale;
                      const topY = Math.min(toScreenY(boundsCm.y1), toScreenY(boundsCm.y2));
                      const bottomY = Math.max(toScreenY(boundsCm.y1), toScreenY(boundsCm.y2));
                      const centerX = (toScreenX(boundsCm.x1) + toScreenX(boundsCm.x2)) / 2;
                      const measuredW = Math.min(
                        containerRect.width - 16,
                        barEl?.offsetWidth && barEl.offsetWidth > 0 ? barEl.offsetWidth : 460
                      );
                      const measuredH =
                        barEl?.offsetHeight && barEl.offsetHeight > 0 ? barEl.offsetHeight : 44;
                      const top =
                        topY >= measuredH + 14
                          ? topY - measuredH - 8
                          : Math.min(Math.max(8, containerRect.height - measuredH - 8), bottomY + 10);
                      const maxLeft = Math.max(8, containerRect.width - measuredW - 8);
                      const left = Math.max(8, Math.min(maxLeft, centerX - measuredW / 2));
                      floatingStyle = { top: Math.round(top), left: Math.round(left) };
                    }
                  }

                  return (
                    <div
                      ref={quickBarWrapRef}
                      style={floatingStyle}
                      className="absolute z-20 max-w-[calc(100%-16px)]"
                    >
                      <CanvasSelectionQuickBar
                        floating
                        selectedPrimitive={primarySelectedLive ?? null}
                        selectedCount={
                          selectedPrimitiveIds.length > 0
                            ? selectedPrimitiveIds.length
                            : primarySelectedLive
                              ? 1
                              : 0
                        }
                        selectedCleanPrimitive={activeClean}
                        selectedPackageObject={activePkg}
                        onApplyPrimitivePatch={onApplyPrimitivePatch}
                        onDuplicatePrimitive={onDuplicatePrimitive}
                        onDeletePrimitive={onDeletePrimitive}
                        onDeleteSelectedPrimitives={onDeleteSelectedPrimitives}
                        onPatchCleanPrimitive={onPatchCleanPrimitive}
                        onDuplicateCleanPrimitive={onDuplicateCleanPrimitive}
                        onCopyCleanTikz={onCopyCleanTikz}
                        onDeleteCleanStatement={onDeleteCstStatement}
                        onDeletePackageObject={onDeletePackageObject}
                        onJumpToLine={onJumpToLine}
                      />
                    </div>
                  );
                })()}
              {sceneGeometry.hasUnsupportedClip && compositeLayers.vectorVisible && (
                <div role="status" data-testid="canvas-unsupported-clip"
                  className="absolute left-3 top-3 z-20 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] px-2 py-1 text-xs text-[var(--tz-warn)] pointer-events-none">
                  Часть обрезки не вычислена. Точный результат в PDF.
                </div>
              )}
              {(canvasMode === 'sketch' || canvasMode === 'onion') &&
                pdfState.status === 'stale' &&
                pdfUnderlay?.enabled && (
                  <div
                    data-testid="stale-pdf-underlay-badge"
                    role="status"
                    className="absolute top-3 right-3 z-20 inline-flex items-center gap-2 px-2.5 py-1 rounded border border-amber-500/50 bg-amber-50/95 dark:bg-amber-950/90 text-amber-800 dark:text-[var(--tz-warn)] shadow-sm text-[11px] font-medium"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-[var(--tz-warn)] shrink-0" />
                    <span>Подложка PDF отстаёт от кода</span>
                    <button
                      type="button"
                      data-testid="stale-underlay-refresh-btn"
                      onClick={() => (onBuildPdfNow ?? onTriggerBuild)()}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-900 dark:text-[var(--tz-warn)] font-semibold whitespace-nowrap cursor-pointer"
                    >
                      ↻ Обновить
                    </button>
                  </div>
                )}
              <svg
                ref={svgRef}
                data-testid="tikz-sketch-canvas"
                viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
                onWheel={handleWheelZoom}
                onPointerEnter={() => setIsCanvasHovered(true)}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={() => {
                  setPkgMoveDrag(null);
                  setCleanHandleDrag(null);
                  setActiveGuides([]);
                }}
                onPointerLeave={handlePointerLeave}
                onContextMenu={handleCanvasContextMenu}
                className={`w-full h-full max-h-full select-none border border-[var(--tz-outline)] bg-[var(--tz-inset)] ${
                  colorProofMode === 'grayscale'
                    ? 'grayscale contrast-125'
                    : colorProofMode === 'deuteranopia'
                      ? 'hue-rotate-15 saturate-75'
                      : ''
                } ${
                  spaceHeld || panDrag
                    ? 'cursor-grabbing'
                    : activeTool === 'select'
                      ? 'cursor-default'
                      : 'cursor-crosshair'
                }`}
              >
                <defs>
                  <pattern id="cm-grid" width={PX_PER_CM} height={PX_PER_CM} patternUnits="userSpaceOnUse">
                    <path
                      d={`M ${PX_PER_CM} 0 L 0 0 0 ${PX_PER_CM}`}
                      fill="none"
                      stroke="#e2e8f0"
                      strokeWidth="1"
                    />
                    <path
                      d={`M ${PX_PER_CM / 2} 0 L ${PX_PER_CM / 2} ${PX_PER_CM} M 0 ${PX_PER_CM / 2} L ${PX_PER_CM} ${PX_PER_CM / 2}`}
                      fill="none"
                      stroke="#f1f5f9"
                      strokeWidth="0.75"
                    />
                  </pattern>
                  <marker
                    id="sketch-arrow"
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 L 2.2 5 z" fill="#0f172a" />
                  </marker>
                  <marker
                    id="onion-pdf-arrow"
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 L 2.2 5 z" fill="#7c3aed" />
                  </marker>
                  <marker
                    id="ghost-arrow"
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 L 2.2 5 z" fill="rgba(2, 132, 199, 0.62)" />
                  </marker>
                  {/* P38: ГОСТ 2.306 / TikZ patterns vector hatchings */}
                  <pattern id="sketch-hatch-ne" width="8" height="8" patternUnits="userSpaceOnUse">
                    <path d="M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4" stroke="#475569" strokeWidth="1" />
                  </pattern>
                  <pattern id="sketch-hatch-nw" width="8" height="8" patternUnits="userSpaceOnUse">
                    <path d="M-2,6 l4,4 M0,0 l8,8 M6,-2 l4,4" stroke="#475569" strokeWidth="1" />
                  </pattern>
                  <pattern id="sketch-hatch-cross" width="8" height="8" patternUnits="userSpaceOnUse">
                    <path d="M0,8 l8,-8 M0,0 l8,8" stroke="#64748b" strokeWidth="0.9" />
                  </pattern>
                  <pattern id="sketch-hatch-dots" width="6" height="6" patternUnits="userSpaceOnUse">
                    <circle cx="3" cy="3" r="1" fill="#475569" />
                  </pattern>
                  <pattern id="sketch-hatch-horiz" width="8" height="6" patternUnits="userSpaceOnUse">
                    <line x1="0" y1="3" x2="8" y2="3" stroke="#475569" strokeWidth="1" />
                  </pattern>
                </defs>

                {/* Outer desk hit surface (themed in Dark/Midnight) */}
                <rect
                  data-bg-surface="true"
                  x={-baseW}
                  y={-baseH}
                  width={baseW * 3}
                  height={baseH * 3}
                  fill="var(--tz-inset)"
                />

                {/* Physical figure sheet surface */}
                <rect
                  data-bg-surface="true"
                  x={0}
                  y={0}
                  width={baseW}
                  height={baseH}
                  fill="var(--tz-canvas-sheet)"
                />

                {/* Z1: Coordinate Grid & Non-Duplicated Centimeter Rulers */}
                {compositeLayers.gridVisible && (
                  <CanvasRulersAndGridSvg
                    gridMode={gridMode}
                    gridOpacity={compositeLayers.gridOpacity}
                    baseW={baseW}
                    baseH={baseH}
                    pxPerCm={PX_PER_CM}
                    minXCm={stageBounds.minXCm}
                    minYCm={stageBounds.minYCm}
                    gridOriginCm={gridOriginCm}
                    xTickIntegers={xTickIntegers}
                    yTickIntegers={yTickIntegers}
                    cmToSvgX={cmToSvgX}
                    cmToSvgY={cmToSvgY}
                  />
                )}

                {/* Stage Sheet Boundary */}
                <rect
                  data-bg-surface="true"
                  x={0}
                  y={0}
                  width={baseW}
                  height={baseH}
                  fill="none"
                  stroke="var(--tz-outline)"
                  strokeWidth={1.2}
                />

                {/* Z2: Reference Bitmap Scan / PNG Underlay with Continuous Opacity */}
                {referenceImageUrl && compositeLayers.referenceVisible && (
                  <image
                    data-testid="canvas-reference-scan-underlay"
                    href={referenceImageUrl}
                    x={0}
                    y={0}
                    width={baseW}
                    height={baseH}
                    preserveAspectRatio="xMidYMid meet"
                    opacity={compositeLayers.referenceOpacity}
                    className="pointer-events-none"
                  />
                )}

                {/* Z3: Live Server-Rendered PDF Underlay (1:1 Physical cm <-> PGF Telemetry & /CropBox) */}
                <CanvasPdfUnderlayLayer
                  enabled={Boolean(pdfUnderlay?.enabled)}
                  pngDataUrl={pdfUnderlay?.response?.pngDataUrl}
                  opacity={pdfUnderlay?.opacity ?? 1}
                  underlayBoundsCm={pdfUnderlay?.response?.underlayBoundsCm}
                  stageMinXCm={stageBounds.minXCm}
                  stageMaxYCm={stageBounds.maxYCm}
                  baseW={baseW}
                  baseH={baseH}
                  pxPerCm={PX_PER_CM}
                />

                {/* P14: Onion-Skin Semi-Transparent Compiled PDF Overlay */}
                {canvasMode === 'onion' && pdfState.lastGoodPrimitives.length > 0 && (
                  <g data-testid="tikz-onion-layer" opacity={onionOpacity} className="pointer-events-none">
                    {pdfState.lastGoodPrimitives.map((item) =>
                      renderPrimitiveSvg(item, pdfState.lastGoodPrimitives, false, '#6d28d9')
                    )}
                    {pdfState.hasCustomNodesNote && (
                      <text
                        x={40}
                        y={baseH - 22}
                        fontSize={11}
                        fontFamily="Georgia, serif"
                        fill="#6d28d9"
                      >
                        {pdfState.hasCustomNodesNote}
                      </text>
                    )}
                  </g>
                )}

                {/* Faint origin ghost when moving objects */}
                {moveDrag &&
                  moveDrag.ids.map((id) => {
                    const orig = ownedPrimitives.find((p) => p.id === id);
                    if (!orig) return null;
                    return (
                      <g key={`ghost-orig-${id}`} opacity={0.28} className="pointer-events-none">
                        {renderPrimitiveSvg(orig, ownedPrimitives, false, '#64748b')}
                      </g>
                    );
                  })}

                {/* F11: Visual Revision Diff Ghost Overlay + 1-Click Selective Revert */}
                {showVisualDiffOverlay && visualDiffReport && (
                  <g data-testid="canvas-visual-diff-ghosts">
                    {[
                      ...visualDiffReport.removed.map((p) => ({ prim: p, kind: 'removed' as const })),
                      ...visualDiffReport.modified.map((m) => ({ prim: m.before, kind: 'modified' as const })),
                    ].map(({ prim, kind }) => (
                      <g
                        key={`diff-${kind}-${prim.id}`}
                        opacity={0.45}
                        className="cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onRevertSinglePrimitiveFromDiff?.(prim.id);
                        }}
                      >
                        <title>
                          {kind === 'removed'
                            ? `Удалённый объект #${prim.id} — кликните для восстановления`
                            : `Прежние координаты #${prim.id} — кликните для возврата`}
                        </title>
                        {renderPrimitiveSvg(
                          prim,
                          ownedPrimitives,
                          false,
                          kind === 'removed' ? '#e11d48' : '#d97706'
                        )}
                      </g>
                    ))}
                  </g>
                )}

                {/* Z4: Interactive Vector Layer (Clean CST + Package Objects + Primitives + Handles) */}
                {compositeLayers.vectorVisible && (
                  <g data-testid="canvas-vector-layer" opacity={compositeLayers.vectorOpacity}>
                    {source && (
                      <CanvasCleanSceneLayer
                        source={source}
                        cmToSvgX={(cm) => (cm - stageBounds.minXCm) * PX_PER_CM}
                        cmToSvgY={(cm) => (stageBounds.maxYCm - cm) * PX_PER_CM}
                        pxPerCm={PX_PER_CM}
                        geometry={sceneGeometry}
                        arrowNodes={arrowNodes}
                        packageItems={orderedPackageItems}
                        renderPackageItem={(item) => {
                          const ordered = orderedPackageObjects.get(item.packageObjectId);
                          return ordered && renderScenePackageObject(ordered.object, item);
                        }}
                        clipPrefix={clipPrefix}
                        excludedStatementIds={excludedCstPaths}
                        movingPath={movingScopedPath}
                        interiorDragIds={interiorDragIds}
                        getDragHandler={activeTool === 'select' && !spaceHeld ? (id) => {
                          const object = draggableSceneObjects.get(id);
                          const arrow = arrowNodesById.get(id);
                          if (arrow && !onMovePackageObjectCm) return undefined;
                          return object ? (event) => beginPackageDrag(object, event, arrow) : undefined;
                        } : undefined}
                        selectedStatementId={pkgMoveDrag?.statementId ?? selectedCstStatementId}
                        onSelectStatement={activeTool === 'select' && !spaceHeld ? onSelectCstStatement : undefined}
                      />
                    )}
                    {packageObjects.map((obj) => {
                      const item = packageSceneStatements.get(obj.objectId);
                      if (item?.isClip || item?.unsupportedClip || item?.sourceOnlyProjection || usesNonDefaultScalarBasis(item?.ctm) || suppressedPackagePaths.has(obj.objectId) ||
                          orderedPackageObjects.has(obj.objectId)) return null;
                      if (replacedArrowPackages.has(obj.objectId)) return null;
                      return renderScenePackageObject(obj, item);
                    })}
                    {livePrimitives.map((item) => {
                      const statement = sceneGeometry.byLine.get(item.lineNumber)?.find(({ statement }) => statement.legacyN1Span);
                      if (statement?.isClip || statement?.unsupportedClip || statement?.sourceOnlyProjection || usesNonDefaultScalarBasis(statement?.ctm)) return null;
                      return (
                        <CanvasClipGroup key={item.id} ids={statement?.clipIds ?? []} prefix={clipPrefix}>
                          {renderPrimitiveSvg(item, livePrimitives, true, '#0f172a')}
                        </CanvasClipGroup>
                      );
                    })}
                    {/* Direct interactive SVG handles for active Clean-TikZ primitive */}
                    {selectedCleanPrimitive &&
                      onPatchCleanPrimitive &&
                      !selectedCleanPrimitive.hasInlineNode &&
                      !selectedSceneStatement?.transform &&
                      !selectedSceneStatement?.sourceOnlyProjection &&
                      !usesNonDefaultScalarBasis(selectedSceneStatement?.ctm) &&
                      !selectedSceneStatement?.clipIds.length &&
                      !selectedSceneStatement?.unsupportedClip &&
                      (() => {
                        const v = selectedCleanPrimitive.values;
                        const activeDrag =
                          cleanHandleDrag?.statementId === selectedCleanPrimitive.statementId
                            ? cleanHandleDrag
                            : null;
                        const handles: Array<{
                          key: 'start' | 'end' | 'radius';
                          xCm: number;
                          yCm: number;
                          label: string;
                          origCenterX?: number;
                          origCenterY?: number;
                        }> = [];
                        if (selectedCleanPrimitive.tool === 'circle') {
                          const cx = parseTikzCoordLiteralToCm(v.center_x);
                          const cy = parseTikzCoordLiteralToCm(v.center_y);
                          const r = parseTikzCoordLiteralToCm(v.radius);
                          if (cx !== null && cy !== null && r !== null) {
                            handles.push({
                              key: 'radius',
                              xCm: activeDrag?.handleKey === 'radius' ? activeDrag.xCm : cx + r,
                              yCm: activeDrag?.handleKey === 'radius' ? activeDrag.yCm : cy,
                              label: 'Потяните, чтобы изменить радиус',
                              origCenterX: cx,
                              origCenterY: cy,
                            });
                          }
                        } else if (
                          selectedCleanPrimitive.tool === 'line' ||
                          selectedCleanPrimitive.tool === 'arrow' ||
                          selectedCleanPrimitive.tool === 'rectangle'
                        ) {
                          const x1 = parseTikzCoordLiteralToCm(v.start_x);
                          const y1 = parseTikzCoordLiteralToCm(v.start_y);
                          const x2 = parseTikzCoordLiteralToCm(v.end_x);
                          const y2 = parseTikzCoordLiteralToCm(v.end_y);
                          if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
                            handles.push({
                              key: 'start',
                              xCm: activeDrag?.handleKey === 'start' ? activeDrag.xCm : x1,
                              yCm: activeDrag?.handleKey === 'start' ? activeDrag.yCm : y1,
                              label: 'Начальная точка / угол',
                            });
                            handles.push({
                              key: 'end',
                              xCm: activeDrag?.handleKey === 'end' ? activeDrag.xCm : x2,
                              yCm: activeDrag?.handleKey === 'end' ? activeDrag.yCm : y2,
                              label: 'Конечная точка / угол',
                            });
                          }
                        }
                        if (handles.length === 0) return null;
                        return (
                          <g data-testid="canvas-clean-primitive-handles">
                            {activeDrag?.handleKey === 'radius' &&
                              activeDrag.origCenterX !== undefined &&
                              activeDrag.origCenterY !== undefined && (
                                <circle
                                  cx={cmToSvgX(activeDrag.origCenterX)}
                                  cy={cmToSvgY(activeDrag.origCenterY)}
                                  r={
                                    Math.max(
                                      0.1,
                                      Math.hypot(
                                        activeDrag.xCm - activeDrag.origCenterX,
                                        activeDrag.yCm - activeDrag.origCenterY
                                      )
                                    ) * PX_PER_CM
                                  }
                                  fill="none"
                                  stroke="#0284c7"
                                  strokeWidth={1.6}
                                  strokeDasharray="4 3"
                                  className="pointer-events-none"
                                />
                              )}
                            {handles.map((h) => {
                              const hx = cmToSvgX(h.xCm);
                              const hy = cmToSvgY(h.yCm);
                              return (
                                <g
                                  key={h.key}
                                  data-testid={`clean-handle-${h.key}`}
                                  onPointerDown={(ev) => {
                                    if (ev.button !== 0) return;
                                    ev.stopPropagation();
                                    svgRef.current?.setPointerCapture(ev.pointerId);
                                    setCleanHandleDrag({
                                      statementId: selectedCleanPrimitive.statementId,
                                      handleKey: h.key,
                                      startXCm: h.xCm,
                                      startYCm: h.yCm,
                                      xCm: h.xCm,
                                      yCm: h.yCm,
                                      moved: false,
                                      origCenterX: h.origCenterX,
                                      origCenterY: h.origCenterY,
                                    });
                                  }}
                                  className="cursor-grab active:cursor-grabbing"
                                >
                                  <title>{h.label}</title>
                                  <circle cx={hx} cy={hy} r={10} fill="transparent" />
                                  <circle
                                    cx={hx}
                                    cy={hy}
                                    r={4.5}
                                    fill="#ffffff"
                                    stroke="#0284c7"
                                    strokeWidth={2}
                                  />
                                </g>
                              );
                            })}
                          </g>
                        );
                      })()}
                    {namedTikzAnchors.map((anc) => {
                      const ax = cmToSvgX(anc.xCm);
                      const ay = cmToSvgY(anc.yCm);
                      return (
                        <g
                          key={`tikz-anchor-${anc.name}`}
                          data-testid={`canvas-tikz-anchor-${anc.name}`}
                          className="pointer-events-none"
                        >
                          <circle
                            cx={ax}
                            cy={ay}
                            r={2.8}
                            fill="#0284c7"
                            fillOpacity={0.2}
                            stroke="#0284c7"
                            strokeWidth={1}
                          />
                          <text
                            x={ax + 5}
                            y={ay - 4}
                            fontSize={10.5}
                            fontFamily="var(--font-sans)"
                            fill="#0369a1"
                          >
                            {anc.name}
                          </text>
                        </g>
                      );
                    })}
                    <CanvasRelationalSnapOverlay
                      source={source}
                      enabled={smartSnapEnabled && compositeLayers.vectorVisible}
                      cmToSvgX={cmToSvgX}
                      cmToSvgY={cmToSvgY}
                      pxPerCm={PX_PER_CM}
                      telemetryNodes={pdfUnderlay?.response?.telemetryNodes}
                      telemetryAxes={pdfUnderlay?.response?.telemetryAxes}
                    />
                    {activeTool === 'select' &&
                      onJumpToLine &&
                      pdfUnderlay?.response?.hitboxes?.map((hb) => {
                        if (!hb.lineNumber || hb.lineNumber < 1) return null;
                        const hx = cmToSvgX(hb.minXCm);
                        const hy = cmToSvgY(hb.maxYCm);
                        const hw = Math.max(4, cmToSvgX(hb.maxXCm) - hx);
                        const hh = Math.max(4, cmToSvgY(hb.minYCm) - hy);
                        return (
                          <rect
                            key={`hitbox-${hb.objectId}`}
                            data-testid="canvas-pdf-hitbox"
                            x={hx}
                            y={hy}
                            width={hw}
                            height={hh}
                            fill="transparent"
                            stroke="transparent"
                            className="cursor-pointer hover:stroke-[var(--tz-ok)] hover:stroke-dasharray-[2,2]"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              onJumpToLine(hb.lineNumber);
                            }}
                          >
                            <title>{`${hb.labelRu} · стр. ${hb.lineNumber}`}</title>
                          </rect>
                        );
                      })}
                    {renderInteractiveHandlesSvg()}
                  </g>
                )}

                {/* P02: Smart Snap Alignment Guides */}
                {renderSmartSnapGuidesSvg()}

                {/* Muted Live Ghost Shape Preview while drawing */}
                {renderGhostDraftSvg()}
                {renderPackageGhostDraftSvg()}

                {/* F02: Live 3-Point Circular Arc Ghost Preview */}
                {activeTool === 'arc3' && arc3DraftPts.length > 0 && (
                  <g data-testid="canvas-arc3-draft" className="pointer-events-none">
                    {arc3DraftPts.length === 1 ? (
                      <line
                        x1={cmToSvgX(arc3DraftPts[0].x)}
                        y1={cmToSvgY(arc3DraftPts[0].y)}
                        x2={cmToSvgX(cursorCm.x)}
                        y2={cmToSvgY(cursorCm.y)}
                        stroke="#0284c7"
                        strokeWidth={1.7}
                        strokeDasharray="5 3"
                      />
                    ) : (
                      (() => {
                        const geom = computeThreePointArcGeometry(
                          arc3DraftPts[0],
                          arc3DraftPts[1],
                          { x: cursorCm.x, y: cursorCm.y },
                          24
                        );
                        return (
                          <polyline
                            points={geom.sampledPoints
                              .map((p) => `${cmToSvgX(p.xCm)},${cmToSvgY(p.yCm)}`)
                              .join(' ')}
                            fill="none"
                            stroke="#0284c7"
                            strokeWidth={2}
                            strokeDasharray="6 3"
                          />
                        );
                      })()
                    )}
                    {arc3DraftPts.map((pt, idx) => (
                      <circle
                        key={idx}
                        cx={cmToSvgX(pt.x)}
                        cy={cmToSvgY(pt.y)}
                        r={4.2}
                        fill="#ffffff"
                        stroke="#0284c7"
                        strokeWidth={1.6}
                      />
                    ))}
                  </g>
                )}

                {/* P36: Live Multi-Vertex Polygon Ghost Preview */}
                {activeTool === 'polygon' && polyDraftPts.length > 0 && (
                  <g data-testid="canvas-polygon-draft" className="pointer-events-none">
                    <polyline
                      points={[
                        ...polyDraftPts.map((p) => `${cmToSvgX(p.xCm)},${cmToSvgY(p.yCm)}`),
                        `${cmToSvgX(cursorCm.x)},${cmToSvgY(cursorCm.y)}`,
                      ].join(' ')}
                      fill="rgba(2, 132, 199, 0.08)"
                      stroke="rgba(2, 132, 199, 0.72)"
                      strokeWidth={1.9}
                      strokeDasharray="5 3"
                    />
                    {polyDraftPts.map((p, idx) => (
                      <circle
                        key={idx}
                        cx={cmToSvgX(p.xCm)}
                        cy={cmToSvgY(p.yCm)}
                        r={idx === 0 ? 4.8 : 3.5}
                        fill={idx === 0 ? '#10b981' : '#ffffff'}
                        stroke="#0284c7"
                        strokeWidth={1.5}
                      />
                    ))}
                  </g>
                )}

                {/* P43: Plot Digitizer Picked Points Overlay */}
                {digitizerPointsCm.length > 0 && (
                  <g data-testid="canvas-digitizer-points" className="pointer-events-none">
                    {digitizerPointsCm.map((pt, idx) => {
                      const px = cmToSvgX(pt.x);
                      const py = cmToSvgY(pt.y);
                      return (
                        <g key={idx}>
                          <circle cx={px} cy={py} r={4} fill="rgba(16, 185, 129, 0.25)" stroke="#059669" strokeWidth={1.4} />
                          <text x={px + 6} y={py - 4} fontSize={9} fontFamily="var(--font-mono)" fill="#047857">
                            #{idx + 1}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* P03: Marquee Multi-Selection Lasso Box */}
                {marqueeBox && (
                  <rect
                    data-testid="canvas-marquee-box"
                    x={Math.min(cmToSvgX(marqueeBox.a.x), cmToSvgX(marqueeBox.b.x))}
                    y={Math.min(cmToSvgY(marqueeBox.a.y), cmToSvgY(marqueeBox.b.y))}
                    width={Math.abs(cmToSvgX(marqueeBox.b.x) - cmToSvgX(marqueeBox.a.x))}
                    height={Math.abs(cmToSvgY(marqueeBox.b.y) - cmToSvgY(marqueeBox.a.y))}
                    fill="rgba(14, 165, 233, 0.12)"
                    stroke="#0284c7"
                    strokeWidth={1.3}
                    strokeDasharray="4 2"
                    className="pointer-events-none"
                  />
                )}

                {/* P05: Temporary Ruler-Protractor Measurement Overlay */}
                {measureRay && (
                  <g data-testid="canvas-measure-overlay" className="pointer-events-none">
                    {(() => {
                      const x1 = cmToSvgX(measureRay.a.x);
                      const y1 = cmToSvgY(measureRay.a.y);
                      const x2 = cmToSvgX(measureRay.b.x);
                      const y2 = cmToSvgY(measureRay.b.y);
                      const dx = measureRay.b.x - measureRay.a.x;
                      const dy = measureRay.b.y - measureRay.a.y;
                      const dist = Math.hypot(dx, dy);
                      const deg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
                      return (
                        <>
                          <line x1={x1} y1={y1} x2={x2} y2={y1} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
                          <line x1={x2} y1={y1} x2={x2} y2={y2} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
                          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#e11d48" strokeWidth={2} strokeDasharray="5 3" />
                          <circle cx={x1} cy={y1} r={3.5} fill="#e11d48" />
                          <circle cx={x2} cy={y2} r={3.5} fill="#e11d48" />
                          <rect
                            x={(x1 + x2) / 2 - 96}
                            y={Math.max(vbY + 6, (y1 + y2) / 2 - 26)}
                            width={192}
                            height={20}
                            rx={3}
                            fill="rgba(15, 23, 42, 0.86)"
                          />
                          <text
                            x={(x1 + x2) / 2}
                            y={Math.max(vbY + 19, (y1 + y2) / 2 - 13)}
                            textAnchor="middle"
                            fontSize={10}
                            fontFamily="var(--font-mono)"
                            fill="#f8fafc"
                          >
                            {`L=${dist.toFixed(2)}см · Δ(${dx.toFixed(2)},${dy.toFixed(2)}) · ${deg}°`}
                          </text>
                        </>
                      );
                    })()}
                  </g>
                )}

                {/* P28: Scientific Journal Column Gauge Boundary Overlay */}
                {activeJournalGauge.id !== 'none' && (
                  <g data-testid="canvas-journal-gauge" className="pointer-events-none">
                    {(() => {
                      const gaugeX = Math.min(baseW - 4, cmToSvgX(activeJournalGauge.widthCm));
                      return (
                        <>
                          <line
                            x1={gaugeX}
                            y1={0}
                            x2={gaugeX}
                            y2={baseH}
                            stroke="#d97706"
                            strokeWidth={1.6}
                            strokeDasharray="6 3"
                          />
                          <rect x={Math.max(4, gaugeX - 166)} y={6} width={162} height={18} rx={3} fill="rgba(254, 243, 199, 0.94)" stroke="#d97706" strokeWidth={0.8} />
                          <text
                            x={Math.max(85, gaugeX - 85)}
                            y={18}
                            textAnchor="middle"
                            fontSize={9.5}
                            fontFamily="var(--font-mono)"
                            fill="#92400e"
                          >
                            {`Полоса ${activeJournalGauge.shortLabelRu} (${activeJournalGauge.widthCm}см)`}
                          </text>
                        </>
                      );
                    })()}
                  </g>
                )}
              </svg>

              {/* Screen-space 8-Sector Radial Pie Menu Overlay (constant size at any zoom) */}
              {contextMenu && contextMenu.mode === 'pie' && (
                <div
                  style={{ left: contextMenu.localX - 88, top: contextMenu.localY - 88 }}
                  className="absolute z-30 w-[176px] h-[176px] pointer-events-none"
                >
                  <svg
                    data-testid="canvas-radial-pie-menu"
                    width={176}
                    height={176}
                    viewBox="-88 -88 176 176"
                    className="pointer-events-auto drop-shadow-lg"
                  >
                    {RADIAL_PIE_SECTORS.map((sec) => {
                      const geom = buildAnnularSectorSvgPath(
                        0,
                        0,
                        25,
                        80,
                        sec.startDeg,
                        sec.endDeg
                      );
                      return (
                        <g
                          key={sec.id}
                          role="button"
                          aria-label={`Сектор меню ${sec.shortLabelRu} (${sec.hotkeyLabel})`}
                          data-testid={`pie-sector-${sec.id}`}
                          className="cursor-pointer group"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            if (sec.id === 'tool-select') {
                              onSelectTool('select');
                              setContextMenu(null);
                            } else if (sec.id === 'tool-line') {
                              onSelectTool('line');
                              setContextMenu(null);
                            } else if (sec.id === 'tool-arrow') {
                              onSelectTool('arrow');
                              setContextMenu(null);
                            } else if (sec.id === 'tool-polygon') {
                              setPolyDraftPts([]);
                              onSelectTool('polygon');
                              setContextMenu(null);
                            } else if (sec.id === 'tool-node') {
                              onSelectTool('node');
                              setContextMenu(null);
                            } else if (sec.id === 'act-eyedropper') {
                              if (contextMenu.primitiveId !== null) {
                                onEyedropperClickPrimitive?.(contextMenu.primitiveId, true);
                              }
                              onSelectTool('eyedropper');
                              setContextMenu(null);
                            } else if (sec.id === 'act-rotate45') {
                              if (contextMenu.primitiveId !== null) {
                                onRotatePrimitives([contextMenu.primitiveId], 45);
                              } else if (selectedPrimitiveIds.length > 0) {
                                onRotatePrimitives(selectedPrimitiveIds, 45);
                              }
                              setContextMenu(null);
                            } else if (sec.id === 'act-clone-or-list') {
                              const cRect = sketchContainerRef.current?.getBoundingClientRect();
                              const maxW = cRect ? Math.max(8, cRect.width - 248) : contextMenu.localX;
                              const maxH = cRect ? Math.max(8, cRect.height - 268) : contextMenu.localY;
                              setContextMenu({
                                ...contextMenu,
                                localX: Math.max(8, Math.min(maxW, contextMenu.localX)),
                                localY: Math.max(8, Math.min(maxH, contextMenu.localY)),
                                mode: 'list',
                              });
                            }
                          }}
                        >
                          <path
                            d={geom.pathD}
                            fill="var(--tz-panel)"
                            stroke="var(--tz-outline)"
                            strokeWidth={1.2}
                            className="hover:fill-[var(--tz-active)] transition-colors"
                          />
                          <text
                            x={geom.labelX}
                            y={geom.labelY + 3}
                            textAnchor="middle"
                            fontSize={10}
                            fontFamily="var(--font-sans)"
                            fill="var(--tz-text)"
                            className="pointer-events-none font-medium"
                          >
                            {sec.shortLabelRu}
                          </text>
                        </g>
                      );
                    })}
                    <g
                      role="button"
                      aria-label="Закрыть радиальное меню"
                      className="cursor-pointer"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setContextMenu(null);
                      }}
                    >
                      <circle
                        cx={0}
                        cy={0}
                        r={23}
                        fill="var(--tz-accent)"
                        stroke="var(--tz-panel)"
                        strokeWidth={1.5}
                      />
                      <text
                        x={0}
                        y={3.5}
                        textAnchor="middle"
                        fontSize={10}
                        fontFamily="var(--font-mono)"
                        fill="#ffffff"
                        className="pointer-events-none"
                      >
                        ✕
                      </text>
                    </g>
                  </svg>
                </div>
              )}

              {/* Screen-space Context Menu List Overlay */}
              {contextMenu && contextMenu.mode === 'list' && (
                <div
                  data-testid="canvas-context-menu"
                  style={{ left: contextMenu.localX, top: contextMenu.localY }}
                  className="absolute z-30 w-[240px] rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-text)] shadow-xl p-1.5 text-[11.5px] flex flex-col gap-0.5 font-sans"
                >
                  {contextMenu.primitiveId !== null ? (
                    (() => {
                      const ctxPrim = ownedPrimitives.find(
                        (p) => p.id === contextMenu.primitiveId
                      );
                      const canTransformGeometry =
                        !ctxPrim ||
                        (ctxPrim.tool !== 'circle' && ctxPrim.tool !== 'node') ||
                        Boolean(ctxPrim.values.poly_points);
                      const canToggleCallout =
                        !ctxPrim || ctxPrim.tool === 'line' || ctxPrim.tool === 'arrow';
                      return (
                        <>
                          <div className="px-2 py-1 text-[11px] tabular-nums text-[var(--tz-muted)] border-b border-[var(--tz-outline)] flex items-center justify-between gap-2">
                            <span className="text-[var(--tz-text)] font-medium">Объект #{contextMenu.primitiveId}</span>
                            {ctxPrim && (
                              <span>Стр. {ctxPrim.lineNumber}</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onDuplicatePrimitive(contextMenu.primitiveId!);
                              setContextMenu(null);
                            }}
                            className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                          >
                            <Copy className="w-3 h-3 text-[var(--tz-link)]" />
                            <span>Дублировать со сдвигом</span>
                          </button>
                          {canTransformGeometry && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  onRotatePrimitives([contextMenu.primitiveId!], 45);
                                  setContextMenu(null);
                                }}
                                className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                              >
                                <RotateCw className="w-3 h-3 text-[var(--tz-link)]" />
                                <span>Повернуть +45°</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onMirrorPrimitives([contextMenu.primitiveId!], 'x');
                                  setContextMenu(null);
                                }}
                                className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                              >
                                <FlipHorizontal2 className="w-3 h-3 text-[var(--tz-link)]" />
                                <span>Отразить по оси X</span>
                              </button>
                            </>
                          )}
                          {canToggleCallout && (
                            <button
                              type="button"
                              onClick={() => {
                                onToggleCalloutOnPrimitive(contextMenu.primitiveId!);
                                setContextMenu(null);
                              }}
                              className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                            >
                              <MoveHorizontal className="w-3 h-3 text-[var(--tz-warn)]" />
                              <span>Размерная выноска |&lt;-&gt;|</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              onOpenCadModal('foreach');
                              setContextMenu(null);
                            }}
                            className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                          >
                            <Repeat className="w-3 h-3 text-[var(--tz-ok)]" />
                            <span>Массив \foreach…</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onDetachPrimitive(contextMenu.primitiveId!);
                              setContextMenu(null);
                            }}
                            className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                          >
                            <Unlink className="w-3 h-3 text-[var(--tz-muted)]" />
                            <span>Чистый TikZ без маркера</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onDeletePrimitive(contextMenu.primitiveId!);
                              setContextMenu(null);
                            }}
                            className="w-full px-2 py-1 rounded hover:bg-rose-500/15 text-[var(--tz-err)] flex items-center gap-1.5 text-left whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Удалить из .tex</span>
                          </button>
                        </>
                      );
                    })()
                  ) : (
                    <>
                      <div className="px-2 py-1 text-[11px] tabular-nums text-[var(--tz-muted)] border-b border-[var(--tz-outline)]">
                        Точка ({contextMenu.clickCm.x.toFixed(2)}, {contextMenu.clickCm.y.toFixed(2)} см)
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onQuickInsertStampAt(
                            'optics-convex-lens',
                            contextMenu.clickCm.x,
                            contextMenu.clickCm.y
                          );
                          setContextMenu(null);
                        }}
                        className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                      >
                        <Compass className="w-3 h-3 text-[var(--tz-link)]" />
                        <span>Штамп: Собирающая линза</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onQuickInsertStampAt(
                            'circuit-resistor-iec',
                            contextMenu.clickCm.x,
                            contextMenu.clickCm.y
                          );
                          setContextMenu(null);
                        }}
                        className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                      >
                        <Compass className="w-3 h-3 text-[var(--tz-ok)]" />
                        <span>Штамп: Резистор ГОСТ/IEC</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onCreateCalloutFromGesture(contextMenu.clickCm, {
                            x: +(contextMenu.clickCm.x + 1.8).toFixed(2),
                            y: contextMenu.clickCm.y,
                          });
                          setContextMenu(null);
                        }}
                        className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                      >
                        <MoveHorizontal className="w-3 h-3 text-[var(--tz-warn)]" />
                        <span>Размерная выноска здесь</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenCadModal('stamps');
                          setContextMenu(null);
                        }}
                        className="w-full px-2 py-1 rounded hover:bg-[var(--tz-hover)] flex items-center gap-1.5 text-left whitespace-nowrap"
                      >
                        <Repeat className="w-3 h-3 text-[var(--tz-link)]" />
                        <span>Все штампы и \foreach…</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Single Polyline/Polygon Cycle Toggle Strip */}
            {primarySelectedLive && primarySelectedLive.values.poly_points && (
              <div className="px-2.5 py-1 border-t border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--tz-muted)]">
                  Контур #{primarySelectedLive.id}: кликните зелёный «+» на ребре для вставки вершины, Alt+клик по вершине — удалить
                </span>
                {onTogglePolyClosed && (
                  <button
                    type="button"
                    data-testid="toggle-poly-closed-btn"
                    onClick={() => onTogglePolyClosed(primarySelectedLive.id)}
                    className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] font-mono text-[11px]"
                  >
                    {primarySelectedLive.values.poly_closed === 'cycle'
                      ? 'Разомкнуть контур'
                      : 'Замкнуть (-- cycle)'}
                  </button>
                )}
              </div>
            )}

            {/* Compact Multi-Selection Alignment & Group/Ungroup Bar */}
            {selectedPrimitiveIds.length >= 2 && (
              <div
                data-testid="multi-select-toolbar"
                className="px-2.5 py-1.5 border-t border-[var(--tz-accent)] bg-[var(--tz-inset)] flex flex-wrap items-center justify-between gap-1.5 text-[11px]"
              >
                <span className="font-medium text-[var(--tz-text)]">
                  Выбрано объектов: <strong className="tabular-nums">{selectedPrimitiveIds.length}</strong>
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {onGroupSelected && (
                    <button
                      type="button"
                      data-testid="group-selected-btn"
                      onClick={onGroupSelected}
                      title="Объединить выделенные объекты в единую группу (Ctrl+Shift+G)"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tz-accent)] text-white whitespace-nowrap"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>В группу</span>
                    </button>
                  )}
                  {selectedHasGroup && onUngroupSelected && (
                    <button
                      type="button"
                      data-testid="ungroup-selected-btn"
                      onClick={onUngroupSelected}
                      title="Разгруппировать выбранные объекты (Ctrl+Shift+Alt+G)"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] whitespace-nowrap"
                    >
                      <Unlink className="w-3 h-3" />
                      <span>Разгрупп.</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onAlignSelected('left')}
                    title="Выровнять по левому краю"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] whitespace-nowrap"
                  >
                    <AlignStartVertical className="w-3 h-3" />
                    <span>Влево</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAlignSelected('center-x')}
                    title="Выровнять центры по X"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] whitespace-nowrap"
                  >
                    <AlignCenterVertical className="w-3 h-3" />
                    <span>Центр X</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAlignSelected('right')}
                    title="Выровнять по правому краю"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] whitespace-nowrap"
                  >
                    <AlignEndVertical className="w-3 h-3" />
                    <span>Вправо</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAlignSelected('center-y')}
                    title="Выровнять центры по горизонтальной оси Y"
                    className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] whitespace-nowrap"
                  >
                    Ось Y
                  </button>
                  {selectedPrimitiveIds.length >= 3 && (
                    <button
                      type="button"
                      onClick={() => onAlignSelected('distribute-x')}
                      title="Равномерный шаг между центрами по X"
                      className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] whitespace-nowrap"
                    >
                      Шаг по X
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onDeleteSelectedPrimitives}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tz-err-bg)] hover:bg-[var(--tz-hover)] text-[var(--tz-err)] border border-[var(--tz-err-border)] whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Удалить ({selectedPrimitiveIds.length})</span>
                  </button>
                </div>
              </div>
            )}

            {/* Clean Single-Line CAD Telemetry Footer (Zero Layer/Tree Duplication) */}
            <div
              data-testid="canvas-layers-beamer-strip"
              className="px-2.5 py-1 border-t border-[var(--tz-outline)] bg-[var(--tz-panel)] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0"
            >
              <div className="flex flex-wrap items-center gap-2 tabular-nums text-[var(--tz-muted)]">
                <span className="text-[var(--tz-text)] font-medium">
                  {gridMode === 'polar' && cursorCm.polarRadiusCm !== undefined
                    ? `r=${cursorCm.polarRadiusCm.toFixed(2)} см · ∠${cursorCm.polarAngleDeg ?? 0}°`
                    : `X ${cursorCm.x.toFixed(2)} · Y ${cursorCm.y.toFixed(2)} см`}
                </span>
                <span aria-hidden="true">·</span>
                <span>{stageBounds.labelRu}</span>
                <span aria-hidden="true">·</span>
                <span>{gridSnap > 0 ? `шаг ${gridSnap} см` : 'свободно'}</span>

                {(isBeamerActive ||
                  figureProfileId === 'beamer-slides' ||
                  hasAnyBeamerSpecs ||
                  activeBeamerSlide !== null) && (
                  <div
                    data-testid="canvas-beamer-stepper"
                    className="inline-flex items-center gap-0.5 ml-1"
                  >
                    <span className="font-sans">Beamer:</span>
                    {[null, 1, 2, 3, 4].map((s) => {
                      const active = activeBeamerSlide === s;
                      return (
                        <button
                          key={s === null ? 'all' : s}
                          type="button"
                          onClick={() => onChangeActiveBeamerSlide(s)}
                          aria-label={s === null ? 'Beamer: все кадры' : `Beamer: кадр ${s}`}
                          className={`px-1 py-0.5 rounded border text-[11px] ${
                            active
                              ? 'bg-[var(--tz-active)] text-[var(--tz-text)] border-[var(--tz-accent)] font-semibold'
                              : 'bg-[var(--tz-window)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] border-[var(--tz-outline)]'
                          }`}
                        >
                          {s === null ? 'Все' : `<${s}>`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {showLayersDockShortcut && onOpenLayersObjectsDock && (
                <button
                  type="button"
                  data-testid="open-layers-objects-dock-btn"
                  onClick={onOpenLayersObjectsDock}
                  title="Открыть единую панель слоёв, прозрачности кальки и дерева объектов справа"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] font-medium whitespace-nowrap"
                >
                  <Layers className="w-3 h-3 text-[var(--tz-link)]" />
                  <span>
                    Слои и объекты ({ownedPrimitives.length + packageObjects.length})
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {showPdfPane && (
          <div
            data-testid="canvas-pdf-pane"
            className={`flex-1 flex flex-col rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] overflow-hidden ${
              canvasMode === 'pdf' || (canvasMode === 'split' && splitOrientation === 'horizontal')
                ? 'min-w-0 min-h-0 h-full'
                : 'min-h-[240px]'
            }`}
          >
            <div
              data-testid="pdf-freshness-bar"
              className={`flex items-center justify-between gap-3 px-3 py-1.5 text-xs border-b ${
                pdfState.status === 'stale'
                  ? 'border-amber-500/35 bg-amber-500/10'
                  : 'border-[var(--tz-outline)] bg-[var(--tz-panel)]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-medium text-[var(--tz-text)] whitespace-nowrap">
                  Предпросмотр PDF ({texEngine === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX'})
                </span>
                <span aria-hidden="true">·</span>
                {pdfState.status === 'current' && (
                  <span className="inline-flex items-center gap-1 text-[var(--tz-ok)] font-medium whitespace-nowrap">
                    <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Актуален · ревизия #{pdfState.builtRevision}</span>
                  </span>
                )}
                {pdfState.status === 'stale' && (
                  <span
                    data-testid="pdf-stale-header-notice"
                    title={`Показана сборка ревизии #${pdfState.builtRevision}, текущая ревизия кода #${sourceRevision}`}
                    className="inline-flex items-center gap-1 min-w-0 text-[var(--tz-warn)] font-medium"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--tz-warn)]" />
                    <span className="truncate">Показан предыдущий PDF</span>
                  </span>
                )}
                {pdfState.status === 'absent' && (
                  <span className="text-[var(--tz-muted)] truncate">PDF ещё не собран для этого документа</span>
                )}
              </div>

              {pdfState.status === 'stale' && (
                <button
                  type="button"
                  data-testid="pdf-stale-rebuild-btn"
                  onClick={() => (onBuildPdfNow ?? onTriggerBuild)()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-amber-800 dark:text-[var(--tz-warn)] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>↻ Пересобрать</span>
                </button>
              )}
            </div>

            {pdfState.status === 'absent' ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
                <p className="text-sm font-medium text-[var(--tz-text)]">
                  Точный PDF ещё не сгенерирован
                </p>
                <p className="text-xs text-[var(--tz-muted)] max-w-md">
                  В TikZarium авторитетным остаётся обычный файл <code className="font-mono">.tex</code>. Нажмите «Сохранить и собрать PDF», чтобы проверить ошибки и получить точный лист документа.
                </p>
                <button
                  type="button"
                  data-testid="canvas-empty-pdf-build-btn"
                  onClick={() => (onBuildPdfNow ?? onTriggerBuild)()}
                  className="inline-flex items-center gap-1.5 min-h-[30px] px-4 py-2 text-xs font-medium rounded bg-[var(--tz-accent)] text-white hover:opacity-95 transition-opacity whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Сохранить и собрать PDF (Ctrl+Enter)</span>
                </button>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col p-3 bg-slate-200/80 dark:bg-slate-900/60 relative overflow-auto">
                <div
                  style={
                    canvasMode === 'pdf' && zoomPercent !== 100
                      ? { width: `${zoomPercent}%`, maxWidth: zoomPercent > 100 ? 'none' : '900px' }
                      : undefined
                  }
                  className={`m-auto w-full bg-[var(--tz-canvas-sheet)] text-slate-950 shadow-sm border border-slate-300 p-4 flex flex-col ${
                    canvasMode === 'pdf'
                      ? zoomPercent > 100
                        ? 'max-w-none'
                        : 'flex-1 min-h-0 max-w-[900px]'
                      : canvasMode === 'split' && splitOrientation === 'horizontal'
                        ? 'flex-1 min-h-0 max-w-full'
                        : 'max-w-[540px]'
                  }`}
                >
                  <svg
                    ref={pdfSvgRef}
                    data-testid="tikz-pdf-preview"
                    viewBox={`0 0 ${baseW} ${baseH}`}
                    onClick={(e) => {
                      const svg = pdfSvgRef.current;
                      if (!svg) return;
                      const rect = svg.getBoundingClientRect();
                      const normX = (e.clientX - rect.left) / Math.max(1, rect.width);
                      const normY = (e.clientY - rect.top) / Math.max(1, rect.height);
                      const xCm = +(stageBounds.minXCm + (normX * baseW) / PX_PER_CM).toFixed(2);
                      const yCm = +(stageBounds.maxYCm - (normY * baseH) / PX_PER_CM).toFixed(2);
                      onSyncTexJump({ x: xCm, y: yCm });
                    }}
                    className={`w-full bg-[var(--tz-canvas-sheet)] cursor-crosshair ${
                      canvasMode === 'pdf' || (canvasMode === 'split' && splitOrientation === 'horizontal')
                        ? 'flex-1 min-h-0 h-full max-h-full'
                        : 'max-h-[280px]'
                    } ${
                      colorProofMode === 'grayscale'
                        ? 'grayscale contrast-125'
                        : colorProofMode === 'deuteranopia'
                          ? 'hue-rotate-15 saturate-75'
                          : ''
                    }`}
                  >
                    <CanvasPdfHatchDefs />
                    {pdfUnderlay?.response?.pngDataUrl ? (() => {
                      const pdfRect = computePdfUnderlaySvgRect(
                        pdfUnderlay.response.underlayBoundsCm,
                        stageBounds.minXCm,
                        stageBounds.maxYCm,
                        baseW,
                        baseH,
                        PX_PER_CM
                      );
                      return (
                        <image
                          data-testid="pdf-pane-real-raster"
                          data-calibrated={pdfRect.calibrated ? 'true' : 'false'}
                          href={pdfUnderlay.response.pngDataUrl}
                          x={pdfRect.x}
                          y={pdfRect.y}
                          width={pdfRect.width}
                          height={pdfRect.height}
                          preserveAspectRatio="xMidYMid meet"
                        />
                      );
                    })() : (
                      <>
                        {pdfState.lastGoodPrimitives.map((item) =>
                          renderPrimitiveSvg(item, pdfState.lastGoodPrimitives, false, '#000000')
                        )}
                        {pdfState.hasCustomNodesNote && (
                          <text
                            x={40}
                            y={baseH - 20}
                            fontSize={11}
                            fontFamily="Georgia, serif"
                            fill="#1e293b"
                          >
                            {pdfState.hasCustomNodesNote}
                          </text>
                        )}
                      </>
                    )}
                  </svg>
                  <CanvasSyncTexFooter builtAt={pdfState.builtAt} />
                </div>
              </div>
            )}
          </div>
        )}
        </div>
      </div>
    </section>
  );
};
