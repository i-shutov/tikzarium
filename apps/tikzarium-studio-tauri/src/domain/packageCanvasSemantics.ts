/**
 * Package-Semantic Direct Canvas Drawing & Idiomatic TikZ/Package Object Engine
 * (MOD-06, MOD-07, MOD-08, MOD-09, MOD-12, MOD-15 + Package-Driven Canvas Mechanics).
 *
 * Enables two-way visual authoring directly in the canvas window using the actual
 * concepts, objects, and syntax of connected LaTeX/TikZ packages WITHOUT requiring
 * `% tikzarium:n1:` hex comments:
 * - Core TikZ (`tikz`, `arrows.meta`, `calc`): clean `\draw`, `\node`, `\filldraw`
 * - `pgfplots` (`ST-SCI`): positioned `\begin{axis}...\end{axis}` & `\addplot` curves
 * - `circuitikz` (`ST-SCI` / `ST-ENG`): two-terminal bipoles `to[R]`, `to[C]`, `to[L]`, `to[V]`, `to[Do]`, `node[ground]`
 * - `automata` (`ST-UML` / `ST-SCI`): state nodes `\node[state]` & curved transitions `to[bend left]`
 * - `decorations.pathmorphing` & `optics` (`ST-SCI`): mechanical springs `coil`, waves `snake`, thin lenses
 * - `patterns` (`ST-ENG`): ГОСТ/structural pinned supports
 * - `chemfig` (`ST-CHEMBIO`): organic rings & skeletal molecules `\chemfig{...}`
 */

import { OWNERSHIP_MARKER, inspectPreambleConnections, isEscapedByBackslash, proposeLibraryConnect } from './tikzEngine';
import type { OwnedPrimitive } from './tikzEngine';
import { togglePackageInPreamble } from './atomicFigureProfile';
import { computeSourceDigest } from './sourceDigest';
import { downsamplePlotCoordinatesForPreview } from './texAnalysisWorkerClient';
import {
  applyCheckedLineRangePatch,
  applyCheckedSourcePatch,
  detectDocumentLineEnding,
} from './sourcePatchEngine';
import type { CheckedSourcePatchResult, SourcePatchSpan } from './sourcePatchEngine';
import {
  findStatementEnd, hasCommentJoinedToken, matchBeginOrEndEnv, readControlWord, skipWsAndComments, trySkipVerb, trySkipVerbatimEnv,
} from './tikz-cst/lexer';
import { hasDynamicAffineIntersectionContext, isAffineIntersectionLiteral, readAffineIntersectionInput } from './tikz-cst/affineIntersectionInput';
import type { AffineIntersectionInput } from './tikz-cst/affineIntersectionInput';
import { parseTikzCst } from './tikz-cst/parser';
import { parsePgfKeysAst, patchPgfKeyInBracket } from './tikz-cst/pgfkeysCascade';
import { moveRelativeLineOrigin, readRelativeLineMove, readRelativeLinePair } from './tikz-cst/relativeLineMove';
import type { CharSpan, TikzStatement } from './tikz-cst/model';

export type RoadmapStageId =
  | 'ST-SCI'
  | 'ST-UML'
  | 'ST-BPMN'
  | 'ST-ENG'
  | 'ST-CHEMBIO'
  | 'ST-ANIM'
  | 'ST-OTHER'
  | 'ST-DATA';

export const ROADMAP_STAGE_META: Record<
  RoadmapStageId,
  { order: number; code: RoadmapStageId; shortRu: string; titleRu: string }
> = {
  'ST-SCI': {
    order: 1,
    code: 'ST-SCI',
    shortRu: 'Научная графика',
    titleRu: 'Приоритет №1: Научная графика, физика, математика и PGFPlots',
  },
  'ST-UML': {
    order: 2,
    code: 'ST-UML',
    shortRu: 'Автоматы и UML',
    titleRu: 'Этап 2: Конечные автоматы, графы состояний и диаграммы классов',
  },
  'ST-BPMN': {
    order: 3,
    code: 'ST-BPMN',
    shortRu: 'Процессы и сети',
    titleRu: 'Этап 3: Блок-схемы ГОСТ 19.701, сети Петри и конвейеры',
  },
  'ST-ENG': {
    order: 4,
    code: 'ST-ENG',
    shortRu: 'Инженерные схемы',
    titleRu: 'Этап 4: Электрические цепи CircuiTikZ, ТАУ, балки и опоры ГОСТ',
  },
  'ST-CHEMBIO': {
    order: 5,
    code: 'ST-CHEMBIO',
    shortRu: 'Химия и биология',
    titleRu: 'Этап 5: Структурные формулы ChemFig и уравнения mhchem',
  },
  'ST-ANIM': {
    order: 6,
    code: 'ST-ANIM',
    shortRu: '6. Кадры Beamer',
    titleRu: 'Этап 6: Пошаговые оверлеи презентаций Beamer <1->',
  },
  'ST-OTHER': {
    order: 7,
    code: 'ST-OTHER',
    shortRu: '7. Прочие схемы',
    titleRu: 'Этап 7: Деревья Forest, диаграммы Ганта и прочие нотации',
  },
  'ST-DATA': {
    order: 8,
    code: 'ST-DATA',
    shortRu: '8. Таблицы (ST-DATA, в конце)',
    titleRu: 'Завершающий этап 8: Интерактивные табличные визарды CSV/TSV',
  },
};

export type PackageToolId =
  | 'pkg:clean-line'
  | 'pkg:clean-arrow'
  | 'pkg:clean-rect'
  | 'pkg:clean-circle'
  | 'pkg:clean-node'
  | 'pkg:pgfplots-axis'
  | 'pkg:pgfplots-series'
  | 'pkg:circuit-R'
  | 'pkg:circuit-C'
  | 'pkg:circuit-L'
  | 'pkg:circuit-V'
  | 'pkg:circuit-Do'
  | 'pkg:circuit-ground'
  | 'pkg:automata-state'
  | 'pkg:automata-edge'
  | 'pkg:physics-spring'
  | 'pkg:physics-wave'
  | 'pkg:optics-lens'
  | 'pkg:mech-support'
  | 'pkg:chem-ring';

export interface PackageCanvasToolSpec {
  id: PackageToolId;
  familyId: 'tikz-clean' | 'pgfplots' | 'circuitikz' | 'automata' | 'physics-optics' | 'mechanics' | 'chemfig';
  familyLabelRu: string;
  shortLabelRu: string;
  titleRu: string;
  gestureKind: 'click' | 'drag-segment' | 'drag-box';
  roadmapStage: RoadmapStageId;
  requiredPackages: string[];
  requiredLibraries: string[];
  conceptSummaryRu: string;
  sampleSyntax: string;
}

export const PACKAGE_CANVAS_TOOLS: PackageCanvasToolSpec[] = [
  {
    id: 'pkg:clean-line',
    familyId: 'tikz-clean',
    familyLabelRu: 'TikZ (чистый)',
    shortLabelRu: 'Отрезок',
    titleRu: 'Чистый отрезок TikZ без служебного комментария',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Идиоматическая команда \\draw (x1,y1) -- (x2,y2); без % tikzarium:n1:',
    sampleSyntax: '\\draw[semithick] (1.00cm,1.00cm) -- (3.20cm,2.20cm);',
  },
  {
    id: 'pkg:clean-arrow',
    familyId: 'tikz-clean',
    familyLabelRu: 'TikZ (чистый)',
    shortLabelRu: 'Вектор',
    titleRu: 'Чистый вектор со стрелкой Stealth без мета-тегов',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: ['arrows.meta'],
    conceptSummaryRu: 'Вектор arrows.meta напрямую в чистом исходнике .tex',
    sampleSyntax: '\\draw[-{Stealth}, semithick] (1.00cm,1.00cm) -- (3.40cm,1.80cm);',
  },
  {
    id: 'pkg:clean-rect',
    familyId: 'tikz-clean',
    familyLabelRu: 'TikZ (чистый)',
    shortLabelRu: 'Блок',
    titleRu: 'Чистый прямоугольный контур rectangle',
    gestureKind: 'drag-box',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Прямоугольная область TikZ \\draw (x1,y1) rectangle (x2,y2);',
    sampleSyntax: '\\draw[semithick, fill=cyan!10] (1.00cm,1.00cm) rectangle (3.00cm,2.20cm);',
  },
  {
    id: 'pkg:clean-circle',
    familyId: 'tikz-clean',
    familyLabelRu: 'TikZ (чистый)',
    shortLabelRu: 'Круг',
    titleRu: 'Чистая окружность circle[radius=...]',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Окружность с центром и радиусом в физических сантиметрах',
    sampleSyntax: '\\draw[semithick] (2.50cm,2.00cm) circle[radius=0.80cm];',
  },
  {
    id: 'pkg:clean-node',
    familyId: 'tikz-clean',
    familyLabelRu: 'TikZ (чистый)',
    shortLabelRu: 'Формула',
    titleRu: 'Именованный математический узел \\node (id) at (x,y)',
    gestureKind: 'click',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Узел с символическим именем для привязки стрелок и подписей',
    sampleSyntax: '\\node (P1) at (2.00cm,2.40cm) {$\\psi(x)$};',
  },
  {
    id: 'pkg:pgfplots-axis',
    familyId: 'pgfplots',
    familyLabelRu: 'PGFPlots',
    shortLabelRu: 'Оси axis',
    titleRu: 'Координатная плоскость \\begin{axis} пакета pgfplots',
    gestureKind: 'drag-box',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['pgfplots'],
    requiredLibraries: [],
    conceptSummaryRu: 'Растяните прямоугольник на холсте — создастся окружение axis с сеткой и графиком',
    sampleSyntax: '\\begin{axis}[at={(0.8cm,0.6cm)}, anchor=south west, width=4.6cm, height=2.9cm] ... \\end{axis}',
  },
  {
    id: 'pkg:pgfplots-series',
    familyId: 'pgfplots',
    familyLabelRu: 'PGFPlots',
    shortLabelRu: '+Кривая',
    titleRu: 'Серия данных \\addplot внутри осей pgfplots',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['pgfplots'],
    requiredLibraries: [],
    conceptSummaryRu: 'Проведите линию тренда — добавится \\addplot coordinates {...} в активный axis',
    sampleSyntax: '\\addplot[thick, red!75!black, mark=*] coordinates {(0,0.2) (2,1.4) (4,2.1)};',
  },
  {
    id: 'pkg:physics-spring',
    familyId: 'physics-optics',
    familyLabelRu: 'Физика/Оптика',
    shortLabelRu: 'Пружина',
    titleRu: 'Упругая пружина / катушка (decorations.pathmorphing: coil)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: ['decorations.pathmorphing'],
    conceptSummaryRu: 'Механическая пружина жёсткости k между двумя точками подвеса',
    sampleSyntax: '\\draw[semithick, decorate, decoration={coil, aspect=0.45, segment length=5pt, amplitude=3.5pt}] (1cm,2cm) -- (3.5cm,2cm);',
  },
  {
    id: 'pkg:physics-wave',
    familyId: 'physics-optics',
    familyLabelRu: 'Физика/Оптика',
    shortLabelRu: 'Фотон/Волна',
    titleRu: 'Гармоническая волна / фотон (decorations.pathmorphing: snake)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: ['decorations.pathmorphing', 'arrows.meta'],
    conceptSummaryRu: 'Волновой луч \\hbar\\omega со стрелкой направления распространения',
    sampleSyntax: '\\draw[-{Stealth}, semithick, teal!80!black, decorate, decoration={snake, segment length=7pt, amplitude=2.5pt}] (1cm,2cm) -- (3.6cm,2cm);',
  },
  {
    id: 'pkg:optics-lens',
    familyId: 'physics-optics',
    familyLabelRu: 'Физика/Оптика',
    shortLabelRu: 'Линза',
    titleRu: 'Тонкая собирающая линза ГОСТ/оптика',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-SCI',
    requiredPackages: ['tikz'],
    requiredLibraries: ['arrows.meta'],
    conceptSummaryRu: 'Проведите вертикальную ось линзы — создастся двусторонняя стрелка {Stealth}-{Stealth} с меткой $L$',
    sampleSyntax: '\\draw[{Stealth}-{Stealth}, very thick, blue!75!black] (3.00cm,0.70cm) -- (3.00cm,3.10cm) node[above] {$L_1$};',
  },
  {
    id: 'pkg:automata-state',
    familyId: 'automata',
    familyLabelRu: 'Автоматы',
    shortLabelRu: 'Сост. q',
    titleRu: 'Состояние конечного автомата \\node[state] (automata)',
    gestureKind: 'click',
    roadmapStage: 'ST-UML',
    requiredPackages: ['tikz'],
    requiredLibraries: ['automata', 'arrows.meta'],
    conceptSummaryRu: 'Кликните на холсте — разместится состояние ДКА/НКА q_k (initial / accepting)',
    sampleSyntax: '\\node[state, initial] (q0) at (1.50cm,2.00cm) {$q_0$};',
  },
  {
    id: 'pkg:automata-edge',
    familyId: 'automata',
    familyLabelRu: 'Автоматы',
    shortLabelRu: 'Переход',
    titleRu: 'Дуга перехода между состояниями автомата (bend left / loop)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-UML',
    requiredPackages: ['tikz'],
    requiredLibraries: ['automata', 'arrows.meta'],
    conceptSummaryRu: 'Потяните от одного состояния q_i к другому q_j (или на себя для петли)',
    sampleSyntax: '\\draw[-{Stealth}, semithick] (q0) to[bend left=20] node[above] {$a$} (q1);',
  },
  {
    id: 'pkg:circuit-R',
    familyId: 'circuitikz',
    familyLabelRu: 'CircuiTikZ',
    shortLabelRu: 'Резистор R',
    titleRu: 'Двухполюсник резистор to[R, l=$R_1$] (circuitikz)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-ENG',
    requiredPackages: ['circuitikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Проведите ветвь между узлами схемы — вставится резистор R пакета circuitikz',
    sampleSyntax: '\\draw (1.00cm,2.00cm) to[R, l=$R_1$, *-*] (3.40cm,2.00cm);',
  },
  {
    id: 'pkg:circuit-C',
    familyId: 'circuitikz',
    familyLabelRu: 'CircuiTikZ',
    shortLabelRu: 'Конденс. C',
    titleRu: 'Конденсатор to[C, l=$C_1$] (circuitikz)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-ENG',
    requiredPackages: ['circuitikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Емкостной двухполюсник C между двумя точками цепи',
    sampleSyntax: '\\draw (1.00cm,2.00cm) to[C, l=$C_1$, *-*] (3.40cm,2.00cm);',
  },
  {
    id: 'pkg:circuit-L',
    familyId: 'circuitikz',
    familyLabelRu: 'CircuiTikZ',
    shortLabelRu: 'Индукт. L',
    titleRu: 'Катушка индуктивности to[L, l=$L_1$] (circuitikz)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-ENG',
    requiredPackages: ['circuitikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Индуктивный двухполюсник L пакета circuitikz',
    sampleSyntax: '\\draw (1.00cm,2.00cm) to[L, l=$L_1$, *-*] (3.40cm,2.00cm);',
  },
  {
    id: 'pkg:circuit-V',
    familyId: 'circuitikz',
    familyLabelRu: 'CircuiTikZ',
    shortLabelRu: 'Источн. U',
    titleRu: 'Источник ЭДС / напряжения to[V, v=$U_0$] (circuitikz)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-ENG',
    requiredPackages: ['circuitikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Идеальный источник напряжения пакета circuitikz',
    sampleSyntax: '\\draw (1.00cm,0.80cm) to[V, l=$U_0$] (1.00cm,2.80cm);',
  },
  {
    id: 'pkg:circuit-Do',
    familyId: 'circuitikz',
    familyLabelRu: 'CircuiTikZ',
    shortLabelRu: 'Диод VD',
    titleRu: 'Полупроводниковый диод to[Do, l=$VD_1$] (circuitikz)',
    gestureKind: 'drag-segment',
    roadmapStage: 'ST-ENG',
    requiredPackages: ['circuitikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Выпрямительный диод между двумя узлами цепи',
    sampleSyntax: '\\draw (1.20cm,2.00cm) to[Do, l=$VD_1$] (3.40cm,2.00cm);',
  },
  {
    id: 'pkg:circuit-ground',
    familyId: 'circuitikz',
    familyLabelRu: 'CircuiTikZ',
    shortLabelRu: 'Земля GND',
    titleRu: 'Узел заземления node[ground] (circuitikz)',
    gestureKind: 'click',
    roadmapStage: 'ST-ENG',
    requiredPackages: ['circuitikz'],
    requiredLibraries: [],
    conceptSummaryRu: 'Кликните по узлу цепи для подключения общего провода ground',
    sampleSyntax: '\\draw (2.20cm,0.90cm) node[ground] {};',
  },
  {
    id: 'pkg:mech-support',
    familyId: 'mechanics',
    familyLabelRu: 'Механика',
    shortLabelRu: 'Опора ГОСТ',
    titleRu: 'Шарнирно-неподвижная опора балки с штриховкой земли',
    gestureKind: 'click',
    roadmapStage: 'ST-ENG',
    requiredPackages: ['tikz'],
    requiredLibraries: ['patterns'],
    conceptSummaryRu: 'Треугольная шарнирная опора с гребёнкой штриховки ГОСТ',
    sampleSyntax: '\\draw[semithick, fill=slate!12] (2.00cm,1.40cm) -- (1.75cm,1.00cm) -- (2.25cm,1.00cm) -- cycle;',
  },
  {
    id: 'pkg:chem-ring',
    familyId: 'chemfig',
    familyLabelRu: 'ChemFig',
    shortLabelRu: 'Кольцо C6',
    titleRu: 'Ароматическое / скелетное кольцо \\chemfig{*6(-=-=-=)}',
    gestureKind: 'click',
    roadmapStage: 'ST-CHEMBIO',
    requiredPackages: ['chemfig'],
    requiredLibraries: [],
    conceptSummaryRu: 'Размещает структурную молекулу пакета chemfig в узле TikZ',
    sampleSyntax: '\\node at (3.00cm,2.00cm) {\\chemfig{*6(-=-=-=)}};',
  },
];

export type RecognizedPackageObjectKind =
  | 'clean-line'
  | 'clean-arrow'
  | 'clean-rect'
  | 'clean-circle'
  | 'clean-node'
  | 'pgfplots-axis'
  | 'pgfplots-fillbetween'
  | 'tikz-pic-angle'
  | 'tikz-intersections'
  | 'tikz-dimline'
  | 'circuit-bipole'
  | 'circuit-ground'
  | 'automata-state'
  | 'automata-edge'
  | 'physics-spring'
  | 'physics-wave'
  | 'optics-lens'
  | 'mech-support'
  | 'chemfig-molecule';

export interface PackageObjectSemanticProps {
  // SC-GEO-001 / SC-GEO-004 / SC-GEO-005: pgfplots-fillbetween
  ofA?: string;
  ofB?: string;
  softClip?: string;
  style?: string;
  split?: boolean;
  segmentStyle?: string;
  // SC-GEO-002: tikz-intersections
  byNames?: string;
  intersectionPrefix?: string;
  intersectionLabel?: { value: IntersectionLabelPosition; start: number };
  intersectionMarker?: { value: string; start: number; point: string; anchor: string };
  intersectionInput?: AffineIntersectionInput;
  nodeAnchorCandidate?: true;
  // SC-GEO-008: tikz-pic-angle
  picKind?: 'angle' | 'right angle';
  vA?: string;
  vB?: string;
  vC?: string;
  angleRadius?: string;
  angleEccentricity?: string;
  label?: string;
  // SC-GEO-009: tikz-dimline
  dimExtensionStart?: string;
  dimExtensionEnd?: string;
  dimLabel?: string;
  // SC-PATH-009: arrows.meta geometry on clean-arrow
  arrowTip?: ArrowTipKind | '->' | null;
  arrowLength?: string;
  arrowWidth?: string;
  arrowDirection?: 'end' | 'start' | 'both' | null;
  arrowParameterized?: boolean;
  // SC-PATH-004 / SC-PATH-006: relative coordinates and enclosing scope preservation
  hasRelativeCoords?: boolean;
  enclosingScopeTransform?: string;
}

export interface ScannedNamedPath {
  name: string;
  lineNumber: number; // 1-based start line
  startLine: number; // 1-based inclusive
  endLine: number; // 1-based inclusive
  kind: 'addplot' | 'draw' | 'path';
  isGlobal: boolean;
  raw: string;
}

export type ArrowTipKind = 'Stealth' | 'Latex';

export interface ParsedArrowTipGeometry {
  hasTip: boolean;
  rawTipSpec: string;
  tip: ArrowTipKind | '->' | null;
  direction: 'end' | 'start' | 'both' | null;
  length?: string;
  width?: string;
  startOffset: number;
  endOffset: number;
  isParameterized: boolean;
}

export interface PgfplotsSeriesPreview {
  rawLine: string;
  color: string;
  pointsNorm: { u: number; v: number }[]; // normalized 0..1 inside axis box
  legend?: string;
}

export type PgfplotsAxisEnv =
  | 'axis'
  | 'semilogxaxis'
  | 'semilogyaxis'
  | 'loglogaxis'
  | 'polaraxis'
  | 'groupplot';

export interface RecognizedPackageObject {
  objectId: string;
  kind: RecognizedPackageObjectKind;
  packageOwner: string;
  roadmapStage: RoadmapStageId;
  startLine: number; // 1-based inclusive
  endLine: number; // 1-based inclusive
  rawSnippet: string;
  commandSpan?: CharSpan;
  /** Exact UTF-16 command start for a clean node on a shared source line. */
  sourceCommandStart?: number;
  sourceOnly?: true;
  // Geometric coordinates in TikZ cm
  x1Cm: number;
  y1Cm: number;
  x2Cm: number;
  y2Cm: number;
  radiusCm?: number;
  widthCm?: number;
  heightCm?: number;
  roundedCorners?: boolean;
  // Semantic package attributes
  nodeName?: string;
  labelLatex?: string;
  strokeColor?: string;
  fillColor?: string;
  circuitKind?: 'R' | 'C' | 'L' | 'V' | 'I' | 'Do' | 'lamp';
  stateInitial?: boolean;
  stateAccepting?: boolean;
  fromStateId?: string;
  toStateId?: string;
  bendDeg?: number;
  isSelfLoop?: boolean;
  axisEnv?: PgfplotsAxisEnv;
  axisTitle?: string;
  axisXLabel?: string;
  axisYLabel?: string;
  axisWidthCm?: number;
  axisHeightCm?: number;
  axisGrid?: boolean;
  axisSeries?: PgfplotsSeriesPreview[];
  chemFormula?: string;
  props?: PackageObjectSemanticProps;
}

function fmtCm(val: number): string {
  return `${(Math.round(val * 100) / 100).toFixed(2)}cm`;
}

function parseScalarWithUnitToCm(raw: string, fallback = 0): number {
  const s = raw.trim();
  const m = /^([+-]?\d+(?:\.\d+)?)\s*(cm|mm|pt|in)?$/i.exec(s);
  if (!m) return fallback;
  const v = parseFloat(m[1]);
  const unit = (m[2] || 'cm').toLowerCase();
  if (unit === 'mm') return v / 10;
  if (unit === 'pt') return v * 0.0352778;
  if (unit === 'in') return v * 2.54;
  return v;
}

function parseCoordPairCm(insideParens: string): { x: number; y: number } | null {
  const parts = insideParens.split(',');
  if (parts.length !== 2) return null;
  const x = parseScalarWithUnitToCm(parts[0], NaN);
  const y = parseScalarWithUnitToCm(parts[1], NaN);
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  return { x, y };
}

function findAxisOptionListSpan(
  blockLines: readonly string[]
): { fullText: string; startOffset: number; endOffset: number } | null {
  const fullText = blockLines.join('\n');
  const m = /\\begin\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot)\}/.exec(fullText);
  if (!m) return null;
  let pos = m.index + m[0].length;
  while (pos < fullText.length && /\s/.test(fullText[pos])) pos++;
  if (fullText[pos] !== '[') return null;
  const startOffset = pos;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inComment = false;
  for (let i = startOffset; i < fullText.length; i++) {
    const ch = fullText[i];
    if (inComment) {
      if (ch === '\n') inComment = false;
      continue;
    }
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '%') {
      inComment = true;
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (braceDepth === 0) {
      if (ch === '[') bracketDepth++;
      else if (ch === ']') {
        bracketDepth--;
        if (bracketDepth === 0) {
          return { fullText, startOffset, endOffset: i };
        }
      }
    }
  }
  return null;
}

function findTopLevelAxisKeySpan(
  fullText: string,
  optStart: number,
  optEnd: number,
  key: 'width' | 'height'
): { valueStart: number; valueEnd: number; value: string } | null {
  let i = optStart + 1;
  while (i < optEnd) {
    // Skip whitespace & commas & comments
    while (i < optEnd) {
      const ch = fullText[i];
      if (ch === '%' ) {
        while (i < optEnd && fullText[i] !== '\n') i++;
      } else if (/\s|,/.test(ch)) {
        i++;
      } else {
        break;
      }
    }
    if (i >= optEnd) break;
    const tokStart = i;
    let braceDepth = 0;
    let bracketDepth = 0;
    let inComment = false;
    let eqPos = -1;
    while (i < optEnd) {
      const ch = fullText[i];
      if (inComment) {
        if (ch === '\n') inComment = false;
        i++;
        continue;
      }
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '%') {
        inComment = true;
        i++;
        continue;
      }
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === '[' && braceDepth === 0) bracketDepth++;
      else if (ch === ']' && braceDepth === 0) bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === '=' && braceDepth === 0 && bracketDepth === 0 && eqPos === -1) {
        eqPos = i;
      } else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
        break;
      }
      i++;
    }
    const tokEnd = i;
    if (eqPos !== -1) {
      const name = fullText.slice(tokStart, eqPos).trim();
      if (name === key) {
        let vStart = eqPos + 1;
        while (vStart < tokEnd && /\s/.test(fullText[vStart])) vStart++;
        let vEnd = tokEnd;
        while (vEnd > vStart && /\s/.test(fullText[vEnd - 1])) vEnd--;
        return {
          valueStart: vStart,
          valueEnd: vEnd,
          value: fullText.slice(vStart, vEnd),
        };
      }
    }
  }
  return null;
}

function extractTopLevelAxisDim(blockLines: readonly string[], key: 'width' | 'height'): string | null {
  const optSpan = findAxisOptionListSpan(blockLines);
  if (!optSpan) return null;
  const hit = findTopLevelAxisKeySpan(optSpan.fullText, optSpan.startOffset, optSpan.endOffset, key);
  return hit ? hit.value : null;
}

function replaceBlockSpan(block: string[], nextFullText: string): void {
  const nextLines = nextFullText.split('\n');
  block.splice(0, block.length, ...nextLines);
}

function splitInlineTexCommentRaw(line: string): { active: string; comment: string } {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '%' && !isEscapedByBackslash(line, i)) {
      return { active: line.slice(0, i), comment: line.slice(i) };
    }
  }
  return { active: line, comment: '' };
}

function stripInlineTexComment(line: string): string {
  return splitInlineTexCommentRaw(line).active.trim();
}

function ensurePackagesAndLibsInPreamble(
  source: string,
  packages: string[],
  libraries: string[]
): { nextSource: string; autoConnected: string[] } {
  let cur = source;
  const autoConnected: string[] = [];
  const insp = inspectPreambleConnections(cur);

  for (const pkg of packages) {
    if (pkg === 'tikz') continue;
    const already = insp.packages.some((p) => p.name === pkg);
    if (!already) {
      const toggled = togglePackageInPreamble(cur, pkg, true);
      if (toggled.ok && toggled.nextSource !== cur) {
        cur = toggled.nextSource;
        autoConnected.push(`\\usepackage{${pkg}}`);
      }
    }
  }

  for (const lib of libraries) {
    const curInsp = inspectPreambleConnections(cur);
    const already = curInsp.tikzLibraries.some((l) => l.name === lib);
    if (!already) {
      const plan = proposeLibraryConnect(cur, lib);
      if (plan.ok && plan.nextSource !== cur) {
        cur = plan.nextSource;
        autoConnected.push(`\\usetikzlibrary{${lib}}`);
      }
    }
  }

  return { nextSource: cur, autoConnected };
}

function collectMultilineAddplotStatements(
  lines: string[]
): { startLineOffset: number; startColumn: number; statement: string }[] {
  const out: { startLineOffset: number; startColumn: number; statement: string }[] = [];
  let buf = '';
  let startOffset = -1;
  let startColumn = 0;
  let braceDepth = 0;

  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed) {
      out.push({ startLineOffset: startOffset, startColumn, statement: trimmed });
    }
    buf = '';
    startOffset = -1;
    braceDepth = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const clean = stripInlineTexComment(lines[i]);
    if (!clean) continue;

    let pos = 0;
    while (pos < clean.length) {
      if (startOffset === -1) {
        const idx = clean.indexOf('\\addplot', pos);
        if (idx === -1) break;
        if (isEscapedByBackslash(clean, idx)) {
          pos = idx + 8;
          continue;
        }
        const after = clean[idx + 8];
        if (after && /[A-Za-z@]/.test(after) && after !== '3') {
          pos = idx + 8;
          continue;
        }
        startOffset = i;
        startColumn = lines[i].length - lines[i].trimStart().length + idx;
        buf = '';
        braceDepth = 0;
        pos = idx;
      }

      let foundSemi = -1;
      for (let j = pos; j < clean.length; j++) {
        const ch = clean[j];
        if (ch === '{' && !isEscapedByBackslash(clean, j)) braceDepth++;
        else if (ch === '}' && !isEscapedByBackslash(clean, j)) braceDepth = Math.max(0, braceDepth - 1);
        else if (ch === ';' && braceDepth === 0) {
          foundSemi = j;
          break;
        }
      }

      if (foundSemi !== -1) {
        buf += (buf ? ' ' : '') + clean.slice(pos, foundSemi + 1);
        flush();
        pos = foundSemi + 1;
      } else {
        buf += (buf ? ' ' : '') + clean.slice(pos);
        break;
      }
    }
  }
  if (startOffset !== -1) flush();
  return out;
}

function parseSampleSeriesForAxis(axisBlockLines: string[]): PgfplotsSeriesPreview[] {
  const out: PgfplotsSeriesPreview[] = [];
  const rawPtsAll: { x: number; y: number; seriesIdx: number }[] = [];
  const seriesRaw: { rawLine: string; color: string; pts: { x: number; y: number }[] }[] = [];

  for (const { statement: clean } of collectMultilineAddplotStatements(axisBlockLines)) {
    const optMatch = /^\\addplot3?\+?\s*\[([^\]]*)\]/.exec(clean);
    const opts = optMatch ? optMatch[1] : '';
    const color =
      opts.includes('red')
        ? '#b91c1c'
        : opts.includes('teal') || opts.includes('emerald')
          ? '#0f766e'
          : opts.includes('orange')
            ? '#c2410c'
            : opts.includes('violet')
              ? '#6d28d9'
              : '#1d4ed8';

    const coordsMatch = /coordinates\s*\{([^}]*)\}/.exec(clean);
    const isTableSeries = /\btable\b(?:\s*\[[^\]]*\])?\s*\{\s*([^}\s]+)\s*\}/.test(clean);
    const pts: { x: number; y: number }[] = [];
    if (coordsMatch) {
      const ds = downsamplePlotCoordinatesForPreview(coordsMatch[1], 512);
      for (const p of ds.points) pts.push(p);
    } else if (isTableSeries) {
      // Deterministic schematic placeholder curve when table points live in an external .csv/.dat file
      const phase = seriesRaw.length * 0.65;
      for (let k = 0; k <= 12; k++) {
        const x = (k / 12) * 4;
        pts.push({ x, y: 0.45 + 0.38 * Math.sin(0.9 * x + phase) + 0.12 * x });
      }
    } else {
      const exprMatch = /\{\s*([^}]+)\s*\}\s*;/.exec(clean);
      const domMatch = /domain\s*=\s*([+-]?\d+(?:\.\d+)?)\s*:\s*([+-]?\d+(?:\.\d+)?)/.exec(opts);
      const x0 = domMatch ? parseFloat(domMatch[1]) : 0;
      const x1 = domMatch ? parseFloat(domMatch[2]) : 4;
      const expr = exprMatch ? exprMatch[1] : 'x';
      for (let k = 0; k <= 16; k++) {
        const x = x0 + ((x1 - x0) * k) / 16;
        let y = 0.5 * x;
        if (expr.includes('sin')) {
          y = 0.55 * Math.sin(1.7 * x) + 0.35 * x;
        } else if (expr.includes('exp') || expr.includes('^2')) {
          y = expr.includes('-') ? Math.exp(-0.5 * x) : 0.18 * x * x;
        } else if (expr.includes('cos')) {
          y = 0.6 * Math.cos(1.6 * x) + 0.5;
        }
        pts.push({ x, y });
      }
    }

    if (pts.length >= 2) {
      const idx = seriesRaw.length;
      seriesRaw.push({ rawLine: clean, color, pts });
      for (const p of pts) rawPtsAll.push({ x: p.x, y: p.y, seriesIdx: idx });
    }
  }

  if (seriesRaw.length === 0) return out;
  const minX = Math.min(...rawPtsAll.map((p) => p.x));
  const maxX = Math.max(...rawPtsAll.map((p) => p.x));
  const minY = Math.min(...rawPtsAll.map((p) => p.y));
  const maxY = Math.max(...rawPtsAll.map((p) => p.y));
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);

  for (const s of seriesRaw) {
    out.push({
      rawLine: s.rawLine,
      color: s.color,
      pointsNorm: s.pts.map((p) => ({
        u: Math.max(0.04, Math.min(0.96, 0.06 + 0.88 * ((p.x - minX) / spanX))),
        v: Math.max(0.04, Math.min(0.96, 0.08 + 0.84 * ((p.y - minY) / spanY))),
      })),
    });
  }

  return out;
}

function extractBalancedBraces(
  text: string,
  openBraceIdx: number
): { content: string; endIdx: number } | null {
  if (openBraceIdx < 0 || text[openBraceIdx] !== '{') return null;
  let depth = 0;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{' && !isEscapedByBackslash(text, i)) {
      depth++;
    } else if (ch === '}' && !isEscapedByBackslash(text, i)) {
      depth--;
      if (depth === 0) {
        return {
          content: text.slice(openBraceIdx + 1, i),
          endIdx: i,
        };
      }
    }
  }
  return null;
}

function extractBalancedBrackets(
  text: string,
  openBracketIdx: number
): { content: string; endIdx: number } | null {
  if (openBracketIdx < 0 || text[openBracketIdx] !== '[') return null;
  let bracketDepth = 0;
  let braceDepth = 0;
  for (let i = openBracketIdx; i < text.length; i++) {
    const ch = text[i];
    if (isEscapedByBackslash(text, i)) continue;
    if (ch === '{') {
      braceDepth++;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (braceDepth === 0) {
      if (ch === '[') {
        bracketDepth++;
      } else if (ch === ']') {
        bracketDepth--;
        if (bracketDepth === 0) {
          return {
            content: text.slice(openBracketIdx + 1, i),
            endIdx: i,
          };
        }
      }
    }
  }
  return null;
}

const SAFE_NAMED_PATH_ID_RE = /^[A-Za-z][A-Za-z0-9_:-]*$/;
const SAFE_ARROW_DIM_RE = /^\d+(?:\.\d+)?(?:pt|mm|cm)$/;
const SAFE_POSITIVE_NUM_RE = /^\d+(?:\.\d+)?$/;

function isSafeNamedPathId(name: string): boolean {
  const trimmed = name.trim();
  return SAFE_NAMED_PATH_ID_RE.test(trimmed) && trimmed !== 'and';
}

function splitTopLevelCsv(content: string): string[] {
  const out: string[] = [];
  let braceDepth = 0;
  let bracketDepth = 0;
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (isEscapedByBackslash(content, i)) continue;
    if (ch === '"' && braceDepth === 0) {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === '[' && braceDepth === 0) bracketDepth++;
      else if (ch === ']' && braceDepth === 0) bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
        out.push(content.slice(start, i));
        start = i + 1;
      }
    }
  }
  out.push(content.slice(start));
  return out;
}

function upsertKeyInOptionList(optsContent: string, key: string, value: string): string {
  const escapedKey = key.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const keyRe = new RegExp(`^\\s*${escapedKey}\\s*=`);
  const parts = optsContent.trim() === '' ? [] : splitTopLevelCsv(optsContent);
  let found = false;
  const nextParts = parts.map((part) => {
    if (keyRe.test(part)) {
      found = true;
      const leadingWs = /^\s*/.exec(part)?.[0] ?? '';
      const trailingWs = /\s*$/.exec(part)?.[0] ?? '';
      return `${leadingWs}${key}=${value}${trailingWs}`;
    }
    return part;
  });
  if (!found) {
    if (nextParts.length === 0) return `${key}=${value}`;
    const trimmedLast = nextParts[nextParts.length - 1].trim();
    if (trimmedLast === '') {
      nextParts[nextParts.length - 1] = ` ${key}=${value}`;
    } else {
      nextParts.push(` ${key}=${value}`);
    }
  }
  return nextParts.join(',');
}

function removeKeyFromOptionList(optsContent: string, key: string): string {
  const escapedKey = key.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const keyRe = new RegExp(`^\\s*${escapedKey}\\s*=`);
  const parts = splitTopLevelCsv(optsContent);
  const kept = parts.filter((part) => !keyRe.test(part) && part.trim() !== '');
  return kept.map((p) => p.trim()).join(', ');
}

type PicOptionKey = 'angle radius' | 'angle eccentricity' | 'draw' | 'fill' | null;

function upsertPicOption(
  options: string,
  key: PicOptionKey,
  value: string
): string | undefined {
  const syntax = maskCommentsPreservingOffsets(options);
  const keyPattern = key === null ? null : new RegExp(`^\\s*(?:/tikz/)?${key.replace(' ', '\\s+')}\\s*=\\s*`);
  const spans: Array<{ start: number; end: number }> = [];
  let offset = 0;
  for (const part of splitTopLevelCsv(syntax)) {
    const content = part.trim();
    const prefix = keyPattern?.exec(part)?.[0];
    if (keyPattern && prefix !== undefined) {
      spans.push({ start: offset + prefix.length, end: offset + Math.max(prefix.length, part.trimEnd().length) });
    } else if (key === null && content.startsWith('"') && content.endsWith('"') && content.length >= 2) {
      const start = offset + part.indexOf(content);
      spans.push({ start, end: start + content.length });
    }
    offset += part.length + 1;
  }
  if (key !== null && spans.length > 1) return undefined;
  const replacement = key === null ? `"${value}"` : value;
  const span = spans[0];
  if (!span) {
    const option = key === null ? replacement : `${key}=${replacement}`;
    const delimiter = syntax.trim() && !syntax.trimEnd().endsWith(',') ? ', ' : '';
    return options + delimiter + option;
  }
  if (options.slice(span.start, span.end) !== syntax.slice(span.start, span.end)) return undefined;
  return options.slice(0, span.start) + replacement + options.slice(span.end);
}

function parseQuoteLabelFromOptionList(optsContent: string): string | undefined {
  for (const part of splitTopLevelCsv(optsContent)) {
    const trimmed = part.trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
      return trimmed.slice(1, -1);
    }
  }
  return undefined;
}

function parseOptionValue(optsContent: string, key: string): string | undefined {
  const escapedKey = key.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const keyRe = new RegExp(`^\\s*${escapedKey}\\s*=\\s*([\\s\\S]*)$`);
  for (const part of splitTopLevelCsv(optsContent)) {
    const m = keyRe.exec(part);
    if (m) {
      return m[1].trim();
    }
  }
  return undefined;
}

interface ParsedFillBetweenInfo {
  ofA: string;
  ofB: string;
  softClip?: string;
  style?: string;
  split?: boolean;
  segmentStyle?: string;
  fillBetweenOpenBracket: number;
  fillBetweenCloseBracket: number;
}

function isSingleOuterBalancedBraces(raw: string): boolean {
  if (raw.length < 2 || raw[0] !== '{' || raw[raw.length - 1] !== '}') return false;
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (isEscapedByBackslash(raw, i)) continue;
    if (raw[i] === '{') depth++;
    else if (raw[i] === '}') {
      depth--;
      if (depth === 0 && i < raw.length - 1) return false;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function hasUnescapedPercentOrNewline(raw: string): boolean {
  if (/[\r\n]/.test(raw)) return true;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '%' && !isEscapedByBackslash(raw, i)) return true;
  }
  return false;
}

function isBalancedOptionValue(raw: string): boolean {
  if (hasUnescapedPercentOrNewline(raw)) return false;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (isEscapedByBackslash(raw, i)) continue;
    const ch = raw[i];
    if (ch === '{') braceDepth++;
    else if (ch === '}') {
      braceDepth--;
      if (braceDepth < 0) return false;
    } else if (ch === '[') bracketDepth++;
    else if (ch === ']') {
      bracketDepth--;
      if (bracketDepth < 0) return false;
    }
  }
  return braceDepth === 0 && bracketDepth === 0;
}

function parseFillBetweenFromStatement(stmt: string): ParsedFillBetweenInfo | null {
  const head = /^\\addplot3?\+?/.exec(stmt);
  if (!head) return null;
  let pos = head[0].length;
  while (pos < stmt.length && /\s/.test(stmt[pos])) pos++;
  let style: string | undefined;
  if (stmt[pos] === '[') {
    const styleBr = extractBalancedBrackets(stmt, pos);
    if (!styleBr) return null;
    style = styleBr.content.trim();
    pos = styleBr.endIdx + 1;
  }
  const rest = stmt.slice(pos);
  const fbMatch = /\bfill\s+between\s*\[/.exec(rest);
  if (!fbMatch) return null;
  const openIdx = pos + fbMatch.index + fbMatch[0].length - 1;
  const fbBr = extractBalancedBrackets(stmt, openIdx);
  if (!fbBr) return null;
  const ofRaw = parseOptionValue(fbBr.content, 'of');
  if (!ofRaw) return null;
  const andMatch = /^([A-Za-z][A-Za-z0-9_:-]*)\s+and\s+([A-Za-z][A-Za-z0-9_:-]*)$/.exec(ofRaw);
  if (!andMatch) return null;
  const ofA = andMatch[1];
  const ofB = andMatch[2];
  if (!isSafeNamedPathId(ofA) || !isSafeNamedPathId(ofB)) return null;
  const softClipRaw = parseOptionValue(fbBr.content, 'soft clip');
  const softClip = softClipRaw
    ? (isSingleOuterBalancedBraces(softClipRaw)
        ? softClipRaw.slice(1, -1)
        : softClipRaw
      ).trim()
    : undefined;
  const splitParts = splitTopLevelCsv(fbBr.content);
  const split = splitParts.some((part) => /^\s*split(?:\s*=\s*true)?\s*$/i.test(part));
  const segRaw = parseOptionValue(fbBr.content, 'every segment no 0/.style');
  const segmentStyle = segRaw
    ? (isSingleOuterBalancedBraces(segRaw) ? segRaw.slice(1, -1) : segRaw).trim()
    : undefined;
  return {
    ofA,
    ofB,
    softClip,
    style,
    split: split || undefined,
    segmentStyle,
    fillBetweenOpenBracket: openIdx,
    fillBetweenCloseBracket: fbBr.endIdx,
  };
}

interface ParsedIntersectionsInfo {
  ofA: string;
  ofB: string;
  byNames?: string;
  intersectionPrefix?: string;
  openBraceIdx: number;
  closeBraceIdx: number;
}

export const INTERSECTION_LABEL_POSITIONS = [
  'above', 'above right', 'right', 'below right', 'below', 'below left', 'left', 'above left',
] as const;
type IntersectionLabelPosition = typeof INTERSECTION_LABEL_POSITIONS[number];

function parseIntersectionsFromCommand(cmd: string): ParsedIntersectionsInfo | null {
  if (!/^\\(?:path|draw|fill|filldraw)\b/.test(cmd)) return null;
  const match = /\bname\s+intersections\s*=\s*\{/.exec(cmd);
  if (!match) return null;
  const openBraceIdx = match.index + match[0].length - 1;
  return parseIntersectionOptions(cmd, openBraceIdx);
}

function parseIntersectionOptions(cmd: string, openBraceIdx: number): ParsedIntersectionsInfo | null {
  const br = extractBalancedBraces(cmd, openBraceIdx);
  if (!br) return null;
  const ofRaw = parseOptionValue(br.content, 'of');
  if (!ofRaw) return null;
  const andMatch = /^([A-Za-z][A-Za-z0-9_:-]*)\s+and\s+([A-Za-z][A-Za-z0-9_:-]*)$/.exec(ofRaw);
  if (!andMatch) return null;
  const ofA = andMatch[1];
  const ofB = andMatch[2];
  if (!isSafeNamedPathId(ofA) || !isSafeNamedPathId(ofB)) return null;
  const byRaw = parseOptionValue(br.content, 'by');
  const byNames = byRaw
    ? (isSingleOuterBalancedBraces(byRaw) ? byRaw.slice(1, -1) : byRaw).trim()
    : undefined;
  const nameRaw = parseOptionValue(br.content, 'name');
  const intersectionPrefix = nameRaw ? nameRaw.trim() : undefined;
  return {
    ofA,
    ofB,
    byNames,
    intersectionPrefix,
    openBraceIdx,
    closeBraceIdx: br.endIdx,
  };
}

function readAxisIntersection(syntax: string, statement: TikzStatement) {
  const { optionsSpan, span } = statement;
  if (statement.head !== '\\path' || statement.decidability !== 'class-a' || !optionsSpan) return null;
  const options = parsePgfKeysAst(syntax.slice(optionsSpan.start + 1, optionsSpan.end - 1), optionsSpan.start + 1);
  const [key] = options;
  if (options.length !== 1 || key.handler || !/^(?:\/tikz\/)?name\s+intersections$/.test(key.keyName) ||
      key.valueStart === undefined || key.valueEnd === undefined) return null;
  const ix = parseIntersectionOptions(syntax, key.valueStart);
  if (!ix || ix.closeBraceIdx + 1 !== key.valueEnd) return null;
  const inner = parsePgfKeysAst(syntax.slice(ix.openBraceIdx + 1, ix.closeBraceIdx));
  const keys = inner.map(({ keyName }) => keyName);
  if (new Set(keys).size !== keys.length || inner.some((option) => option.handler ||
      !['of', 'by', 'name', 'sort by'].includes(option.keyName))) return null;

  // Only a single literal node at the point bound by this intersection owns a placement edit.
  const tail = syntax.slice(optionsSpan.end, span.end);
  const label = /^(\s*node\s*\[\s*)(above(?: left| right)?|below(?: left| right)?|left|right)\s*\]\s*at\s*\(\s*([A-Za-z][A-Za-z0-9_:-]*)\s*\)\s*\{/.exec(tail);
  const body = label && extractBalancedBraces(tail, label[0].length - 1);
  const labelPosition = label && body && ix.byNames === label[3] && tail.slice(body.endIdx + 1).trim() === ';'
    ? { value: label[2] as IntersectionLabelPosition, start: optionsSpan.end + label[1].length }
    : undefined;
  return { ix, labelPosition };
}

function readIntersectionMarker(
  syntax: string,
  axis: TikzStatement,
  intersection: TikzStatement,
  ix: ParsedIntersectionsInfo,
  markerRedefinedAt: number
): PackageObjectSemanticProps['intersectionMarker'] {
  // The implicit PGF name has one producer in this axis. Another intersection
  // or an explicit name can change which computed coordinate the alias resolves to.
  const axisSyntax = syntax.slice(axis.span.start, axis.span.end);
  if (ix.intersectionPrefix !== undefined || ix.byNames !== undefined ||
      [...axisSyntax.matchAll(/\bname\s+intersections\b/g)].length !== 1 ||
      /\b(?:alias|name\s+(?:prefix|suffix))\s*=/.test(syntax.slice(0, axis.span.end))) return;
  const anchor = 'intersection-1';
  const aliases = axis.children.flatMap((statement) => {
    if (statement.head !== '\\coordinate' || statement.decidability !== 'class-a' ||
        statement.span.start < intersection.span.end) return [];
    const text = syntax.slice(statement.span.start, statement.span.end);
    const match = /^\\coordinate\s*\(\s*([A-Za-z][A-Za-z0-9_:-]*)\s*\)\s*at\s*\(\s*intersection-1\s*\)\s*;$/.exec(text);
    return match ? [{ point: match[1], end: statement.span.end }] : [];
  });
  if (aliases.length !== 1) return;
  const [{ point, end }] = aliases;
  if (axis.children.some((statement) => statement.nodeName === anchor ||
      (statement.nodeName === point && statement.span.end !== end))) return;
  // Named inline nodes can shadow the alias too, with balanced options before their name.
  const escapedPoint = point.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declaredName = new RegExp(`^\\(\\s*(${escapedPoint}|intersection-1)\\s*\\)`);
  const names: string[] = [];
  for (const token of axisSyntax.matchAll(/\\(?:node|coordinate)(?![A-Za-z@])|\b(?:node|coordinate)(?=[\s[(])/g)) {
    let pos = skipWsAndComments(axisSyntax, token.index + token[0].length, axisSyntax.length);
    if (axisSyntax[pos] === '[') {
      const options = extractBalancedBrackets(axisSyntax, pos);
      if (!options) return;
      pos = skipWsAndComments(axisSyntax, options.endIdx + 1, axisSyntax.length);
    }
    const name = declaredName.exec(axisSyntax.slice(pos));
    if (name) names.push(name[1]);
  }
  if (names.length !== 1 || names[0] !== point) return;
  const circles = new RegExp(`\\(\\s*${escapedPoint}\\s*\\)\\s*circle\\b`, 'g');
  if ([...axisSyntax.matchAll(circles)].length !== 1) return;

  const markers = axis.children.flatMap((statement) => {
    if (statement.head !== '\\fill' || statement.decidability !== 'class-a' ||
        statement.span.start < end || statement.span.start >= markerRedefinedAt) return [];
    const start = statement.optionsSpan?.end ?? statement.span.start + statement.head.length;
    const tail = syntax.slice(start, statement.span.end);
    const match = /^(\s*\(\s*([A-Za-z][A-Za-z0-9_:-]*)\s*\)\s*circle\s*\(\s*)(\d+(?:\.\d+)?(?:pt|mm|cm))\s*\)\s*;$/.exec(tail);
    if (!match || match[2] !== point || !Number.isFinite(parseFloat(match[3])) || parseFloat(match[3]) <= 0) return [];
    return [{ value: match[3], start: start + match[1].length, point, anchor }];
  });
  return markers.length === 1 ? markers[0] : undefined;
}

interface ParsedDimlineInfo {
  optsOpenBracket: number; // -1 if absent
  optsCloseBracket: number;
  extensionStart?: string;
  extensionEnd?: string;
  p1: { x: number; y: number };
  p2: { x: number; y: number };
  labelOpenBrace: number;
  labelCloseBrace: number;
  label: string;
}

function parseDimlineFromCommand(cmd: string): ParsedDimlineInfo | null {
  const head = /^\\dimline\b/.exec(cmd);
  if (!head) return null;
  let pos = head[0].length;
  while (pos < cmd.length && /\s/.test(cmd[pos])) pos++;
  let optsOpenBracket = -1;
  let optsCloseBracket = -1;
  let optsContent = '';
  if (cmd[pos] === '[') {
    const br = extractBalancedBrackets(cmd, pos);
    if (!br) return null;
    optsOpenBracket = pos;
    optsCloseBracket = br.endIdx;
    optsContent = br.content;
    pos = br.endIdx + 1;
    while (pos < cmd.length && /\s/.test(cmd[pos])) pos++;
  }
  if (cmd[pos] !== '{') return null;
  const p1Br = extractBalancedBraces(cmd, pos);
  if (!p1Br) return null;
  const p1Inner = p1Br.content.trim().replace(/^\(|\)$/g, '');
  const p1 = parseCoordPairCm(p1Inner);
  if (!p1) return null;
  pos = p1Br.endIdx + 1;
  while (pos < cmd.length && /\s/.test(cmd[pos])) pos++;
  if (cmd[pos] !== '{') return null;
  const p2Br = extractBalancedBraces(cmd, pos);
  if (!p2Br) return null;
  const p2Inner = p2Br.content.trim().replace(/^\(|\)$/g, '');
  const p2 = parseCoordPairCm(p2Inner);
  if (!p2) return null;
  pos = p2Br.endIdx + 1;
  while (pos < cmd.length && /\s/.test(cmd[pos])) pos++;
  if (cmd[pos] !== '{') return null;
  const lblBr = extractBalancedBraces(cmd, pos);
  if (!lblBr) return null;
  return {
    optsOpenBracket,
    optsCloseBracket,
    extensionStart: parseOptionValue(optsContent, 'extension start length'),
    extensionEnd: parseOptionValue(optsContent, 'extension end length'),
    p1,
    p2,
    labelOpenBrace: pos,
    labelCloseBrace: lblBr.endIdx,
    label: lblBr.content.trim(),
  };
}

interface ParsedPicAngleInfo {
  picKind: 'angle' | 'right angle';
  vA: string;
  vB: string;
  vC: string;
  angleRadius?: string;
  angleEccentricity?: string;
  label?: string;
  strokeColor?: string;
  fillColor?: string;
  optsOpenBracket: number; // -1 if absent
  optsCloseBracket: number; // -1 if absent
  specOpenBrace: number;
  specCloseBrace: number;
}

function parsePicAngleFromCommand(cmd: string): ParsedPicAngleInfo | null {
  const head = /^\\pic\b/.exec(cmd);
  if (!head) return null;
  let pos = head[0].length;
  while (pos < cmd.length && /\s/.test(cmd[pos])) pos++;
  let optsOpenBracket = -1;
  let optsCloseBracket = -1;
  let optsContent = '';
  if (cmd[pos] === '[') {
    const br = extractBalancedBrackets(cmd, pos);
    if (!br) return null;
    optsOpenBracket = pos;
    optsCloseBracket = br.endIdx;
    optsContent = br.content;
    pos = br.endIdx + 1;
    while (pos < cmd.length && /\s/.test(cmd[pos])) pos++;
  }
  if (cmd[pos] !== '{') return null;
  const brace = extractBalancedBraces(cmd, pos);
  if (!brace) return null;
  if (cmd.slice(brace.endIdx + 1).trim() !== ';') return null;
  const specMatch =
    /^\s*(right\s+angle|angle)\s*=\s*([A-Za-z0-9_.:-]+)\s*--\s*([A-Za-z0-9_.:-]+)\s*--\s*([A-Za-z0-9_.:-]+)\s*$/.exec(
      brace.content
    );
  if (!specMatch) return null;
  const picKind: 'angle' | 'right angle' = specMatch[1].startsWith('right') ? 'right angle' : 'angle';
  const strokeRaw = parseOptionValue(optsContent, 'draw');
  const fillRaw = parseOptionValue(optsContent, 'fill');
  return {
    picKind,
    vA: specMatch[2],
    vB: specMatch[3],
    vC: specMatch[4],
    angleRadius: parseOptionValue(optsContent, 'angle radius'),
    angleEccentricity: parseOptionValue(optsContent, 'angle eccentricity'),
    label: parseQuoteLabelFromOptionList(optsContent),
    strokeColor: strokeRaw,
    fillColor: fillRaw,
    optsOpenBracket,
    optsCloseBracket,
    specOpenBrace: pos,
    specCloseBrace: brace.endIdx,
  };
}

function computeLineStarts(source: string): number[] {
  const starts = [0];
  let pos = 0;
  while (true) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1) break;
    starts.push(nl + 1);
    pos = nl + 1;
  }
  return starts;
}

function offsetToLine1(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/**
 * Masks comments (unescaped `%` to end-of-line), `\verb*?<delim>...<delim>`, and
 * verbatim and comment environments with spaces while
 * keeping exact character offsets and `\r`/`\n` line endings untouched.
 */
function maskCommentsPreservingOffsets(source: string): string {
  const len = source.length;
  const out: string[] = [];
  let copyFrom = 0;

  const pushMaskedSpan = (start: number, end: number) => {
    if (start > copyFrom) out.push(source.slice(copyFrom, start));
    let segStart = start;
    for (let k = start; k < end; k++) {
      const code = source.charCodeAt(k);
      if (code === 10 || code === 13) {
        if (k > segStart) out.push(' '.repeat(k - segStart));
        out.push(source[k]);
        segStart = k + 1;
      }
    }
    if (end > segStart) out.push(' '.repeat(end - segStart));
    copyFrom = end;
  };

  let i = 0;
  while (i < len) {
    const code = source.charCodeAt(i);
    if (code === 92 && !isEscapedByBackslash(source, i)) {
      if (source.startsWith('\\begin', i)) {
        const verbatim = trySkipVerbatimEnv(source, i, len);
        const begin = matchBeginOrEndEnv(source, i, len, '\\begin');
        let end = verbatim?.end;
        if (begin?.envName === 'comment') {
          const endLine = /^\\end\{comment\} *\r?$/gm;
          endLine.lastIndex = begin.end;
          end = endLine.exec(source) ? endLine.lastIndex : len;
        }
        if (end !== undefined) {
          pushMaskedSpan(i, end);
          i = end;
          continue;
        }
      }
      // Mask \verb*?<delim>...<delim> on the same line
      if (
        source.startsWith('\\verb', i) &&
        i + 5 < len &&
        !/[A-Za-z@]/.test(source[i + 5])
      ) {
        const delimIdx = source[i + 5] === '*' ? i + 6 : i + 5;
        if (delimIdx < len) {
          const dCode = source.charCodeAt(delimIdx);
          if (dCode !== 10 && dCode !== 13) {
            const delim = source[delimIdx];
            let j = delimIdx + 1;
            while (
              j < len &&
              source[j] !== delim &&
              source.charCodeAt(j) !== 10 &&
              source.charCodeAt(j) !== 13
            ) {
              j++;
            }
            const spanEnd = j < len && source[j] === delim ? j + 1 : j;
            pushMaskedSpan(i, spanEnd);
            i = spanEnd;
            continue;
          }
        }
      }
    }
    if (code === 37 && !isEscapedByBackslash(source, i)) {
      let end = i;
      while (end < len) {
        const c = source.charCodeAt(end);
        if (c === 10 || c === 13) break;
        end++;
      }
      // The line comment span ends before the separator, so it needs no further scan.
      if (i > copyFrom) out.push(source.slice(copyFrom, i));
      out.push(' '.repeat(end - i));
      copyFrom = end;
      i = end;
      continue;
    }
    i++;
  }
  if (copyFrom === 0) return source;
  if (copyFrom < len) out.push(source.slice(copyFrom));
  return out.join('');
}

interface ScannedStatementSpan {
  kind: 'addplot' | 'draw' | 'path';
  startOffset: number;
  endOffset: number; // inclusive of `;` (or end of command if unterminated)
  startLine: number;
  endLine: number;
  text: string;
}

function scanPathStatementsWithOffsets(source: string): ScannedStatementSpan[] {
  const masked = maskCommentsPreservingOffsets(source);
  const starts = computeLineStarts(source);
  const out: ScannedStatementSpan[] = [];
  const cmdRe = /\\(addplot3?\+?|draw|path|filldraw|fill)(?![A-Za-z@])/g;
  let m: RegExpExecArray | null;
  while ((m = cmdRe.exec(masked)) !== null) {
    const cmdStart = m.index;
    if (isEscapedByBackslash(masked, cmdStart)) continue;
    const rawKind = m[1];
    const kind: 'addplot' | 'draw' | 'path' = rawKind.startsWith('addplot')
      ? 'addplot'
      : rawKind === 'draw'
        ? 'draw'
        : 'path';
    let braceDepth = 0;
    let bracketDepth = 0;
    let endOffset = masked.length;
    for (let i = cmdStart + m[0].length; i < masked.length; i++) {
      const ch = masked[i];
      if (isEscapedByBackslash(masked, i)) continue;
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === '[' && braceDepth === 0) bracketDepth++;
      else if (ch === ']' && braceDepth === 0) bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === ';' && braceDepth === 0 && bracketDepth === 0) {
        endOffset = i + 1;
        break;
      }
    }
    const startLine = offsetToLine1(starts, cmdStart);
    const endLine = offsetToLine1(starts, Math.max(cmdStart, endOffset - 1));
    out.push({
      kind,
      startOffset: cmdStart,
      endOffset,
      startLine,
      endLine,
      text: masked.slice(cmdStart, endOffset),
    });
    cmdRe.lastIndex = endOffset;
  }
  return out;
}

/**
 * SC-GEO-001: Scans all `name path=<id>` and `name path global=<id>` declarations on
 * `\addplot`, `\draw`, and `\path` commands, ignoring comments and escaped backslashes.
 */
export function scanNamedPathsInSource(source: string): ScannedNamedPath[] {
  const results: ScannedNamedPath[] = [];
  const nameRe = /\bname\s+path(\s+global)?\s*=\s*(?:\{([^}]+)\}|([^,\]\s;]+))/g;
  for (const stmt of scanPathStatementsWithOffsets(source)) {
    nameRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = nameRe.exec(stmt.text)) !== null) {
      const rawName = (m[2] ?? m[3] ?? '').trim();
      if (!rawName) continue;
      results.push({
        name: rawName,
        lineNumber: stmt.startLine,
        startLine: stmt.startLine,
        endLine: stmt.endLine,
        kind: stmt.kind,
        isGlobal: Boolean(m[1]),
        raw: stmt.text.trim(),
      });
    }
  }
  return results;
}

/**
 * SC-GEO-001 & SC-GEO-004: Atomically renames `name path=<oldName>` (and `name path global=<oldName>`)
 * AND every matching `fill between[of=<oldName> and <B>]` / `[of=<A> and <oldName>]` reference
 * via a single checked `SourcePatch` (enforcing safe identifiers, collision rejection, CRLF safety,
 * and single-step exact `inversePatch` Undo).
 */
export function renameNamedPathAndFillBetweenRefs(
  source: string,
  oldName: string,
  newName: string,
  expectedRevision?: string
): {
  ok: boolean;
  nextSource: string;
  renamedPathDefs: number;
  renamedFillRefs: number;
  inversePatch?: SourcePatchSpan;
  beforeDigest?: string;
  afterDigest?: string;
  errorRu?: string;
} {
  const oldTrim = oldName.trim();
  const newTrim = newName.trim();
  if (!isSafeNamedPathId(newTrim)) {
    return {
      ok: false,
      nextSource: source,
      renamedPathDefs: 0,
      renamedFillRefs: 0,
      errorRu: `Небезопасное или недопустимое имя пути «${newName}». Разрешены латинские буквы, цифры, _, :, - (кроме ключевого слова and).`,
    };
  }
  if (!oldTrim) {
    return {
      ok: false,
      nextSource: source,
      renamedPathDefs: 0,
      renamedFillRefs: 0,
      errorRu: 'Пустое исходное имя пути.',
    };
  }
  if (oldTrim === newTrim) {
    return {
      ok: false,
      nextSource: source,
      renamedPathDefs: 0,
      renamedFillRefs: 0,
      errorRu: `Новое имя совпадает с текущим («${oldTrim}»).`,
    };
  }

  const existingPaths = scanNamedPathsInSource(source);
  if (existingPaths.some((p) => p.name === newTrim)) {
    return {
      ok: false,
      nextSource: source,
      renamedPathDefs: 0,
      renamedFillRefs: 0,
      errorRu: `Конфликт имён: путь «${newTrim}» уже объявлен в документе.`,
    };
  }

  interface SpanEdit {
    start: number;
    end: number;
    replacement: string;
    kind: 'def' | 'ref';
  }
  const edits: SpanEdit[] = [];
  const nameDefRe = /\bname\s+path(?:\s+global)?\s*=\s*(?:\{([^}]+)\}|([^,\]\s;]+))/g;

  for (const stmt of scanPathStatementsWithOffsets(source)) {
    // 1. Definitions: `name path=<old>` / `name path global=<old>`
    nameDefRe.lastIndex = 0;
    let dm: RegExpExecArray | null;
    while ((dm = nameDefRe.exec(stmt.text)) !== null) {
      const groupIdx = dm[1] !== undefined ? 1 : 2;
      const val = dm[groupIdx].trim();
      if (val !== oldTrim) continue;
      const full = dm[0];
      const valPosInFull =
        groupIdx === 1
          ? full.indexOf(`{${dm[1]}}`) + 1
          : full.lastIndexOf(dm[2]);
      const absStart = stmt.startOffset + dm.index + valPosInFull;
      const absEnd = absStart + dm[groupIdx].length;
      const leadWs = /^\s*/.exec(dm[groupIdx])?.[0] ?? '';
      const trailWs = /\s*$/.exec(dm[groupIdx])?.[0] ?? '';
      edits.push({
        start: absStart,
        end: absEnd,
        replacement: `${leadWs}${newTrim}${trailWs}`,
        kind: 'def',
      });
    }

    // 2. References: top-level `of=<A> and <B>` inside `fill between[...]`
    if (stmt.kind === 'addplot') {
      const fb = parseFillBetweenFromStatement(stmt.text);
      if (fb) {
        const inner = stmt.text.slice(fb.fillBetweenOpenBracket + 1, fb.fillBetweenCloseBracket);
        // Split top-level CSV segments with exact offsets (tracking {}, [], and "...")
        const segments: { start: number; text: string }[] = [];
        let segStart = 0;
        let braceDepth = 0;
        let bracketDepth = 0;
        let inQuotes = false;
        for (let k = 0; k < inner.length; k++) {
          const ch = inner[k];
          if (isEscapedByBackslash(inner, k)) continue;
          if (ch === '"' && braceDepth === 0) inQuotes = !inQuotes;
          else if (!inQuotes) {
            if (ch === '{') braceDepth++;
            else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
            else if (ch === '[') bracketDepth++;
            else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
            else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
              segments.push({ start: segStart, text: inner.slice(segStart, k) });
              segStart = k + 1;
            }
          }
        }
        segments.push({ start: segStart, text: inner.slice(segStart) });

        for (const seg of segments) {
          const ofRe = /^\s*of\s*=\s*([A-Za-z][A-Za-z0-9_:-]*)\s+and\s+([A-Za-z][A-Za-z0-9_:-]*)\s*$/;
          const om = ofRe.exec(seg.text);
          if (!om) continue;
          const eqIdx = seg.text.indexOf('=');
          const afterEq = seg.text.slice(eqIdx + 1);
          const aMatch = /^\s*([A-Za-z][A-Za-z0-9_:-]*)/.exec(afterEq);
          const andMatch = /\s+and\s+([A-Za-z][A-Za-z0-9_:-]*)/.exec(afterEq);
          if (aMatch && andMatch) {
            const baseOf = stmt.startOffset + fb.fillBetweenOpenBracket + 1 + seg.start + eqIdx + 1;
            const aOffset = baseOf + aMatch[0].length - aMatch[1].length;
            const bOffset = baseOf + andMatch.index + andMatch[0].length - andMatch[1].length;
            if (aMatch[1] === oldTrim) {
              edits.push({
                start: aOffset,
                end: aOffset + aMatch[1].length,
                replacement: newTrim,
                kind: 'ref',
              });
            }
            if (andMatch[1] === oldTrim) {
              edits.push({
                start: bOffset,
                end: bOffset + andMatch[1].length,
                replacement: newTrim,
                kind: 'ref',
              });
            }
          }
          break;
        }
      }
    }

    // 2b. References: top-level `of=<A> and <B>` inside `name intersections={...}` (SC-GEO-002)
    if (stmt.kind === 'draw' || stmt.kind === 'path') {
      const ix = parseIntersectionsFromCommand(stmt.text);
      if (ix) {
        const inner = stmt.text.slice(ix.openBraceIdx + 1, ix.closeBraceIdx);
        const segments: { start: number; text: string }[] = [];
        let segStart = 0;
        let braceDepth = 0;
        let bracketDepth = 0;
        let inQuotes = false;
        for (let k = 0; k < inner.length; k++) {
          const ch = inner[k];
          if (isEscapedByBackslash(inner, k)) continue;
          if (ch === '"' && braceDepth === 0) inQuotes = !inQuotes;
          else if (!inQuotes) {
            if (ch === '{') braceDepth++;
            else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
            else if (ch === '[') bracketDepth++;
            else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
            else if (ch === ',' && braceDepth === 0 && bracketDepth === 0) {
              segments.push({ start: segStart, text: inner.slice(segStart, k) });
              segStart = k + 1;
            }
          }
        }
        segments.push({ start: segStart, text: inner.slice(segStart) });

        for (const seg of segments) {
          const ofRe = /^\s*of\s*=\s*([A-Za-z][A-Za-z0-9_:-]*)\s+and\s+([A-Za-z][A-Za-z0-9_:-]*)\s*$/;
          const om = ofRe.exec(seg.text);
          if (!om) continue;
          const eqIdx = seg.text.indexOf('=');
          const afterEq = seg.text.slice(eqIdx + 1);
          const aMatch = /^\s*([A-Za-z][A-Za-z0-9_:-]*)/.exec(afterEq);
          const andMatch = /\s+and\s+([A-Za-z][A-Za-z0-9_:-]*)/.exec(afterEq);
          if (aMatch && andMatch) {
            const baseOf = stmt.startOffset + ix.openBraceIdx + 1 + seg.start + eqIdx + 1;
            const aOffset = baseOf + aMatch[0].length - aMatch[1].length;
            const bOffset = baseOf + andMatch.index + andMatch[0].length - andMatch[1].length;
            if (aMatch[1] === oldTrim) {
              edits.push({
                start: aOffset,
                end: aOffset + aMatch[1].length,
                replacement: newTrim,
                kind: 'ref',
              });
            }
            if (andMatch[1] === oldTrim) {
              edits.push({
                start: bOffset,
                end: bOffset + andMatch[1].length,
                replacement: newTrim,
                kind: 'ref',
              });
            }
          }
          break;
        }
      }
    }
  }

  if (edits.length === 0) {
    return {
      ok: false,
      nextSource: source,
      renamedPathDefs: 0,
      renamedFillRefs: 0,
      errorRu: `Именованный путь «${oldTrim}» не найден в документе.`,
    };
  }

  edits.sort((a, b) => a.start - b.start);
  const minStart = edits[0].start;
  const maxEnd = edits[edits.length - 1].end;
  let merged = '';
  let cursor = minStart;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    merged += source.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  merged += source.slice(cursor, maxEnd);

  const patchRes = applyCheckedSourcePatch(
    source,
    {
      startOffset: minStart,
      endOffset: maxEnd,
      replacement: merged,
      descriptionRu: `Переименование именованного пути «${oldTrim}» → «${newTrim}»`,
      lineEndingPolicy: 'exact',
    },
    expectedRevision
  );

  if (!patchRes.ok) {
    return {
      ok: false,
      nextSource: source,
      renamedPathDefs: 0,
      renamedFillRefs: 0,
      beforeDigest: patchRes.beforeDigest,
      afterDigest: patchRes.afterDigest,
      errorRu: patchRes.errorRu,
    };
  }

  return {
    ok: true,
    nextSource: patchRes.nextSource,
    renamedPathDefs: edits.filter((e) => e.kind === 'def').length,
    renamedFillRefs: edits.filter((e) => e.kind === 'ref').length,
    inversePatch: patchRes.inversePatch,
    beforeDigest: patchRes.beforeDigest,
    afterDigest: patchRes.afterDigest,
  };
}

/**
 * SC-PATH-009: Parses `arrows.meta` tip geometry (`Stealth[length=<L>,width=<W>]`,
 * `Latex[length=<L>,width=<W>]`, or bare `Stealth`/`Latex`/`->`) inside the option bracket
 * of a TikZ path command without inspecting comments.
 */
export function parseArrowTipGeometry(line: string): ParsedArrowTipGeometry | null {
  const { active } = splitInlineTexCommentRaw(line);
  const cmdMatch = /\\(?:draw|path|filldraw|arrow)\b\s*\[/.exec(active);
  if (!cmdMatch) return null;
  if (isEscapedByBackslash(active, cmdMatch.index)) return null;
  const openBracketIdx = cmdMatch.index + cmdMatch[0].length - 1;
  const br = extractBalancedBrackets(active, openBracketIdx);
  if (!br) return null;
  const opts = br.content;
  const optsBase = openBracketIdx + 1;

  // 1. Parameterized arrows.meta tips (single or both ends), anchored to option delimiters
  const paramUnit = '(?:\\{\\s*(Stealth|Latex)\\s*\\[([^\\]]*)\\]\\s*\\}|(Stealth|Latex)\\s*\\[([^\\]]*)\\])';
  const bothParamRe = new RegExp(`(^|,|\\s)(${paramUnit}\\s*-\\s*${paramUnit})(?=\\s|,|$)`);
  const endParamRe = new RegExp(`(^|,|\\s)(-\\s*${paramUnit})(?=\\s|,|$)`);
  const startParamRe = new RegExp(`(^|,|\\s)(${paramUnit}\\s*-)(?=\\s|,|$)`);

  const readParams = (rawArgs: string): { length?: string; width?: string } => {
    const length = parseOptionValue(rawArgs, 'length');
    const width = parseOptionValue(rawArgs, 'width');
    return { length, width };
  };

  let m = bothParamRe.exec(opts);
  if (m) {
    const tokenStart = optsBase + m.index + m[1].length;
    const tip = (m[3] ?? m[5]) as ArrowTipKind;
    const args = m[4] ?? m[6] ?? '';
    return {
      hasTip: true,
      rawTipSpec: m[2],
      tip,
      direction: 'both',
      ...readParams(args),
      startOffset: tokenStart,
      endOffset: tokenStart + m[2].length,
      isParameterized: true,
    };
  }
  m = endParamRe.exec(opts);
  if (m) {
    const tokenStart = optsBase + m.index + m[1].length;
    const tip = (m[3] ?? m[5]) as ArrowTipKind;
    const args = m[4] ?? m[6] ?? '';
    return {
      hasTip: true,
      rawTipSpec: m[2],
      tip,
      direction: 'end',
      ...readParams(args),
      startOffset: tokenStart,
      endOffset: tokenStart + m[2].length,
      isParameterized: true,
    };
  }
  m = startParamRe.exec(opts);
  if (m) {
    const tokenStart = optsBase + m.index + m[1].length;
    const tip = (m[3] ?? m[5]) as ArrowTipKind;
    const args = m[4] ?? m[6] ?? '';
    return {
      hasTip: true,
      rawTipSpec: m[2],
      tip,
      direction: 'start',
      ...readParams(args),
      startOffset: tokenStart,
      endOffset: tokenStart + m[2].length,
      isParameterized: true,
    };
  }

  // 2. Bare `Stealth` / `Latex` tips, anchored to option delimiters
  const bareUnit = '(?:\\{\\s*(Stealth|Latex)\\s*\\}|(Stealth|Latex))';
  const bothBareRe = new RegExp(`(^|,|\\s)(${bareUnit}\\s*-\\s*${bareUnit})(?=\\s|,|$)`);
  const endBareRe = new RegExp(`(^|,|\\s)(-\\s*${bareUnit})(?=\\s|,|$)`);
  const startBareRe = new RegExp(`(^|,|\\s)(${bareUnit}\\s*-)(?=\\s|,|$)`);

  m = bothBareRe.exec(opts);
  if (m) {
    const tokenStart = optsBase + m.index + m[1].length;
    return {
      hasTip: true,
      rawTipSpec: m[2],
      tip: (m[3] ?? m[4]) as ArrowTipKind,
      direction: 'both',
      startOffset: tokenStart,
      endOffset: tokenStart + m[2].length,
      isParameterized: false,
    };
  }
  m = endBareRe.exec(opts);
  if (m) {
    const tokenStart = optsBase + m.index + m[1].length;
    return {
      hasTip: true,
      rawTipSpec: m[2],
      tip: (m[3] ?? m[4]) as ArrowTipKind,
      direction: 'end',
      startOffset: tokenStart,
      endOffset: tokenStart + m[2].length,
      isParameterized: false,
    };
  }
  m = startBareRe.exec(opts);
  if (m) {
    const tokenStart = optsBase + m.index + m[1].length;
    return {
      hasTip: true,
      rawTipSpec: m[2],
      tip: (m[3] ?? m[4]) as ArrowTipKind,
      direction: 'start',
      startOffset: tokenStart,
      endOffset: tokenStart + m[2].length,
      isParameterized: false,
    };
  }

  // 3. Bare `->`, `<-`, `<->`
  const classicRe = /(^|,|\s)(<->|->|<-)(?=\s|,|$)/;
  const cm = classicRe.exec(opts);
  if (cm) {
    const token = cm[2];
    const tokenStart = optsBase + cm.index + cm[1].length;
    return {
      hasTip: true,
      rawTipSpec: token,
      tip: '->',
      direction: token === '<->' ? 'both' : token === '<-' ? 'start' : 'end',
      startOffset: tokenStart,
      endOffset: tokenStart + token.length,
      isParameterized: false,
    };
  }

  return null;
}

/**
 * SC-PATH-009: Patches `arrows.meta` tip geometry strictly inside `[...]` options of `lineNumber`
 * without altering path coordinates, comments, or EOL conventions.
 * Literal dimensions MUST match `^\d+(?:\.\d+)?(?:pt|mm|cm)$` and be strictly positive.
 */
export function patchArrowTipGeometryInSource(
  source: string,
  lineNumber: number,
  tip: ArrowTipKind,
  length: string,
  width: string,
  expectedRevision?: string,
  options?: { upgradeBareTip?: boolean }
): {
  ok: boolean;
  nextSource: string;
  inversePatch?: SourcePatchSpan;
  beforeDigest?: string;
  afterDigest?: string;
  errorRu?: string;
} {
  if (tip !== 'Stealth' && tip !== 'Latex') {
    return {
      ok: false,
      nextSource: source,
      errorRu: `Неподдерживаемый тип наконечника стрелки: «${String(tip)}».`,
    };
  }
  const lenTrim = length.trim();
  const widTrim = width.trim();
  if (!SAFE_ARROW_DIM_RE.test(lenTrim) || !(parseFloat(lenTrim) > 0)) {
    return {
      ok: false,
      nextSource: source,
      errorRu: `Недопустимая длина наконечника «${length}». Ожидается положительный литерал pt/mm/cm (например, 3.5pt).`,
    };
  }
  if (!SAFE_ARROW_DIM_RE.test(widTrim) || !(parseFloat(widTrim) > 0)) {
    return {
      ok: false,
      nextSource: source,
      errorRu: `Недопустимая ширина наконечника «${width}». Ожидается положительный литерал pt/mm/cm (например, 2.2pt).`,
    };
  }

  const starts = computeLineStarts(source);
  if (!Number.isSafeInteger(lineNumber) || lineNumber < 1 || lineNumber > starts.length) {
    return {
      ok: false,
      nextSource: source,
      errorRu: `Строка ${lineNumber} вне границ документа (1..${starts.length}).`,
    };
  }
  const lineStart = starts[lineNumber - 1];
  const nextStart = starts[lineNumber];
  const lineEnd =
    nextStart === undefined
      ? source.length
      : source[nextStart - 2] === '\r'
        ? nextStart - 2
        : nextStart - 1;
  const rawLine = source.slice(lineStart, lineEnd);

  const parsed = parseArrowTipGeometry(rawLine);
  if (!parsed) {
    return {
      ok: false,
      nextSource: source,
      errorRu: `В строке ${lineNumber} не найден наконечник стрелки внутри опций [...].`,
    };
  }
  if (!parsed.isParameterized && !options?.upgradeBareTip) {
    return {
      ok: false,
      nextSource: source,
      errorRu: `Наконечник «${parsed.rawTipSpec}» не параметризован; передайте upgradeBareTip: true для явного обновления.`,
    };
  }

  const buildTipArgs = (rawExisting?: string) => {
    let args = rawExisting ?? '';
    args = upsertKeyInOptionList(args, 'length', lenTrim);
    args = upsertKeyInOptionList(args, 'width', widTrim);
    return args.trim();
  };

  let replacement: string;
  if (parsed.direction === 'both') {
    if (parsed.isParameterized) {
      const m = /(?:Stealth|Latex)\s*\[([^\]]*)\]\s*\}?\s*-\s*\{?\s*(?:Stealth|Latex)\s*\[([^\]]*)\]/.exec(
        parsed.rawTipSpec
      );
      const a1 = buildTipArgs(m?.[1]);
      const a2 = buildTipArgs(m?.[2]);
      replacement = `{${tip}[${a1}]}-{${tip}[${a2}]}`;
    } else {
      const a = `length=${lenTrim},width=${widTrim}`;
      replacement = `{${tip}[${a}]}-{${tip}[${a}]}`;
    }
  } else {
    const existingBracketMatch = parsed.isParameterized
      ? /\[([^\]]*)\]/.exec(parsed.rawTipSpec)
      : null;
    const args = existingBracketMatch
      ? buildTipArgs(existingBracketMatch[1])
      : `length=${lenTrim},width=${widTrim}`;
    const unit = `{${tip}[${args}]}`;
    replacement = parsed.direction === 'start' ? `${unit}-` : `-${unit}`;
  }

  const patchRes = applyCheckedSourcePatch(
    source,
    {
      startOffset: lineStart + parsed.startOffset,
      endOffset: lineStart + parsed.endOffset,
      replacement,
      descriptionRu: `Обновлён наконечник стрелки ${tip}[length=${lenTrim},width=${widTrim}] (стр. ${lineNumber})`,
      lineEndingPolicy: 'exact',
    },
    expectedRevision
  );
  return {
    ok: patchRes.ok,
    nextSource: patchRes.nextSource,
    inversePatch: patchRes.inversePatch,
    beforeDigest: patchRes.beforeDigest,
    afterDigest: patchRes.afterDigest,
    errorRu: patchRes.errorRu,
  };
}

interface LineCommandSpan {
  text: string;
  start: number;
  end: number;
}

export function splitTikzCommandSpansOnLine(line: string): LineCommandSpan[] {
  const out: LineCommandSpan[] = [];
  let braceDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  const pushTrimmed = (rawStart: number, rawEnd: number) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && /\s/.test(line[s])) s++;
    while (e > s && /\s/.test(line[e - 1])) e--;
    if (s < e) {
      out.push({ text: line.slice(s, e), start: s, end: e });
    }
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (!isEscapedByBackslash(line, i)) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === '[' && braceDepth === 0) bracketDepth++;
      else if (ch === ']' && braceDepth === 0) bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === ';' && braceDepth === 0 && bracketDepth === 0) {
        pushTrimmed(start, i + 1);
        start = i + 1;
      }
    }
  }
  pushTrimmed(start, line.length);
  return out;
}

export function splitTikzCommandsOnLine(cleanLine: string): string[] {
  return splitTikzCommandSpansOnLine(cleanLine).map((span) => span.text);
}

function parseObjectCommandIndex(objectId: string, startLine: number): number {
  if (objectId === `pkg-L${startLine}`) return 0;
  const prefix = `pkg-L${startLine}-c`;
  if (objectId.startsWith(prefix)) {
    const raw = objectId.slice(prefix.length);
    if (/^\d+$/.test(raw)) return Number.parseInt(raw, 10);
  }
  return -1;
}

function resolveObjectCommandSpan(
  rawLine: string,
  objectId: string,
  startLine: number
): { spans: LineCommandSpan[]; cmdIdx: number; span: LineCommandSpan } | null {
  const cmdIdx = parseObjectCommandIndex(objectId, startLine);
  if (cmdIdx < 0) return null;
  const { active } = splitInlineTexCommentRaw(rawLine);
  const spans = splitTikzCommandSpansOnLine(active);
  if (cmdIdx >= spans.length) return null;
  return { spans, cmdIdx, span: spans[cmdIdx] };
}

export const NODE_ANCHORS = [
  'center', 'north', 'north east', 'east', 'south east', 'south',
  'south west', 'west', 'north west',
] as const;
export type NodeAnchor = (typeof NODE_ANCHORS)[number];

function readLocalNodeAnchor(source: string, statement: TikzStatement | undefined) {
  const span = statement?.optionsSpan;
  if (statement?.kind !== 'node' || statement.head !== '\\node' || !span) return;
  const entries = parsePgfKeysAst(source.slice(span.start + 1, span.end - 1), span.start + 1);
  const last = entries.at(-1);
  // A later style can change the anchor. Expose only one final literal key.
  if (last?.keyRaw !== 'anchor' || last.valueStart === undefined ||
      entries.some(({ keyRaw }) => /[{}%\\]|\/\s*\./.test(keyRaw)) ||
      entries.filter(({ keyName }) => keyName === 'anchor' || keyName === '/tikz/anchor').length !== 1) return;
  const value = NODE_ANCHORS.find((anchor) => anchor === last.valueRaw);
  if (value) return { value, start: last.valueStart };
}

export function readPackageNodeAnchor(
  source: string,
  object: RecognizedPackageObject,
  expectedStatementStart?: number,
) {
  if (!object.props?.nodeAnchorCandidate) return;
  const starts = computeLineStarts(source);
  const lineStart = starts[object.startLine - 1];
  if (lineStart === undefined) return;
  const line = source.slice(lineStart, starts[object.startLine]);
  const command = resolveObjectCommandSpan(line, object.objectId, object.startLine)?.span;
  if (!command) return;
  const start = lineStart + command.start;
  if (expectedStatementStart !== undefined && start !== expectedStatementStart) return;
  const { statements, syntax, nodeRedefinedAt, pathRedefinedAt } = parseActivePackageCst(source);
  if (start >= Math.min(nodeRedefinedAt, pathRedefinedAt)) return;
  if (/(?:^|[,\s{])(?:\/tikz\/)?anchor\s*\/\s*\./.test(syntax.slice(0, start))) return;
  return readLocalNodeAnchor(source, statements.get(start));
}

export function parseActivePackageCst(source: string, includeStatement?: (statement: TikzStatement) => boolean) {
  const cst = parseTikzCst(source);
  const statements = new Map<number, TikzStatement>();
  const result = {
    cst, statements, syntax: '', outerConditionals: [] as DataDependencySourceRange[], documentEnd: 0,
    picRedefinedAt: source.length, pathRedefinedAt: source.length, clipRedefinedAt: source.length,
    drawRedefinedAt: source.length,
    markerRedefinedAt: source.length, addplotRedefinedAt: source.length, nodeRedefinedAt: source.length,
    foreachRedefinedAt: source.length,
  };
  if (cst.truncated) return result;
  const syntax = maskCommentsPreservingOffsets(source);
  const preamble = cst.preamble.map(({ span }) => span);
  const outerConditionals = syntax.includes('\\if') ? literalTexConditionalRanges(syntax, preamble, true) : [];
  const documentEnd = [...syntax.matchAll(/\\end\s*\{\s*document\s*\}|\\endinput(?![A-Za-z@])/g)].find(({ index }) =>
    !isEscapedByBackslash(syntax, index) &&
    !preamble.some(({ start, end }) => start <= index && index < end)
  )?.index ?? source.length;
  const redefinitions = [...syntax.matchAll(/\\(?:[egx]?def|let|newcommand|renewcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand)\b\s*\*?\s*(?:\{\s*)?\\(pic|path|clip|coordinate|fill|addplot|node|draw|foreach)(?![A-Za-z@])/g)]
    .filter(({ index }) => !isEscapedByBackslash(syntax, index));
  const visit = (owned: TikzStatement[]) => {
    for (const statement of owned) {
      if (statement.decidability !== 'class-a') continue;
      if (statement.kind === 'axis' || statement.kind === 'node' ||
          includeStatement?.(statement) ||
          (statement.head === '\\pic' && statement.span.lineEnd > statement.span.lineStart)) {
        statements.set(statement.span.start, statement);
      }
      if (statement.kind === 'scope' || statement.kind === 'layer') visit(statement.children);
    }
  };
  for (const picture of cst.pictures) {
    const { start, end } = picture.span;
    if (picture.closed && end <= documentEnd && syntax[start] === '\\' &&
        !outerConditionals.some((span) => span.start <= start && start < span.end)) {
      visit(picture.statements);
    }
  }
  return {
    cst,
    statements,
    syntax,
    outerConditionals,
    documentEnd,
    picRedefinedAt: redefinitions.find((item) => item[1] === 'pic')?.index ?? source.length,
    pathRedefinedAt: redefinitions.find((item) => item[1] === 'path')?.index ?? source.length,
    clipRedefinedAt: redefinitions.find((item) => item[1] === 'clip')?.index ?? source.length,
    drawRedefinedAt: redefinitions.find((item) => item[1] === 'draw')?.index ?? source.length,
    markerRedefinedAt: redefinitions.find((item) => item[1] === 'coordinate' || item[1] === 'fill')?.index ?? source.length,
    addplotRedefinedAt: redefinitions.find((item) => item[1] === 'addplot')?.index ?? source.length,
    nodeRedefinedAt: redefinitions.find((item) => item[1] === 'node')?.index ?? source.length,
    foreachRedefinedAt: redefinitions.find((item) => item[1] === 'foreach')?.index ?? source.length,
  };
}

function replaceTrailingBracedLabel(cmd: string, nextLabel: string): string | null {
  let bracketDepth = 0;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (isEscapedByBackslash(cmd, i)) continue;
    if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === '{') {
      const balanced = extractBalancedBraces(cmd, i);
      if (!balanced) return null;
      if (bracketDepth === 0 && cmd.slice(balanced.endIdx + 1).trim() === ';') {
        return `${cmd.slice(0, i)}{${nextLabel}}${cmd.slice(balanced.endIdx + 1)}`;
      }
      i = balanced.endIdx;
    }
  }
  return null;
}

function replaceChemfigFormula(cmd: string, nextFormula: string): string | null {
  const m = /\\chemfig\s*\{/.exec(cmd);
  if (!m) return null;
  const openIdx = m.index + m[0].length - 1;
  const balanced = extractBalancedBraces(cmd, openIdx);
  if (!balanced) return null;
  return `${cmd.slice(0, openIdx)}{${nextFormula}}${cmd.slice(balanced.endIdx + 1)}`;
}

export function parseDefinedColors(source: string): Record<string, string> {
  const colors: Record<string, string> = {};
  const activeSource = source
    .split(/\r?\n/)
    .map((line) => splitInlineTexCommentRaw(line).active)
    .join('\n');
  const re = /\\definecolor\s*\{\s*([^}\s]+)\s*\}\s*\{\s*(HTML|RGB|rgb)\s*\}\s*\{\s*([^}]+)\s*\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(activeSource)) !== null) {
    const name = m[1].trim();
    const model = m[2];
    const spec = m[3].trim();
    if (!name) continue;
    if (model === 'HTML' && /^[0-9a-fA-F]{6}$/.test(spec)) {
      colors[name] = `#${spec}`;
    } else if (model === 'RGB' || model === 'rgb') {
      const rawParts = spec.split(',').map((s) => s.trim());
      if (rawParts.length === 3 && rawParts.every((p) => p.length > 0)) {
        const nums = rawParts.map((p) => Number(p));
        if (nums.every((n) => Number.isFinite(n))) {
          const scaled =
            model === 'RGB'
              ? nums.map((n) => Math.max(0, Math.min(255, Math.round(n))))
              : nums.map((n) => Math.max(0, Math.min(255, Math.round(n * 255))));
          colors[name] = `rgb(${scaled[0]}, ${scaled[1]}, ${scaled[2]})`;
        }
      }
    }
  }
  return colors;
}

/**
 * Directly parses clean idiomatic TikZ & package constructs inside `\begin{tikzpicture}...\end{tikzpicture}`
 * WITHOUT requiring `% tikzarium:n1:` hex metadata comments (MOD-06 & MOD-07).
 */
export function parseScenePackageObjects(source: string): RecognizedPackageObject[] {
  const lines = source.split(/\r?\n/);
  const results: RecognizedPackageObject[] = [];
  const definedColors = parseDefinedColors(source);
  const resolveOptColor = (raw: string | undefined): string | undefined => {
    if (!raw) return undefined;
    const key = raw.trim();
    return definedColors[key] ?? key;
  };
  let inTikz = false;

  // First pass: collect known named node positions (both N1 and clean \node / \coordinate)
  const statePositions = new Map<string, { x: number; y: number }>();
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    if (raw.includes('\\begin{tikzpicture}')) inTikz = true;
    if (!inTikz) continue;
    if (raw.includes('\\end{tikzpicture}')) {
      inTikz = false;
      continue;
    }
    const clean = stripInlineTexComment(raw);
    for (const cmd of splitTikzCommandsOnLine(clean)) {
      const nodePosMatch =
        /^\\(?:node|coordinate)\b(?:\s*\[[^\]]*\])?\s*\(\s*([a-zA-Z0-9_:-]+)\s*\)\s*at\s*\(([^)]+)\)/.exec(
          cmd
        );
      if (nodePosMatch) {
        const pt = parseCoordPairCm(nodePosMatch[2]);
        if (pt) statePositions.set(nodePosMatch[1], pt);
      }
    }
  }

  inTikz = false;
  const scopeTransforms: string[] = [];
  let lineStarts: number[] | undefined;
  let packageCst: ReturnType<typeof parseActivePackageCst> | undefined;
  let canReadIntersectionInput: boolean | undefined;
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    if (rawLine.includes('\\begin{tikzpicture}')) {
      inTikz = true;
      scopeTransforms.length = 0;
      continue;
    }
    if (rawLine.includes('\\end{tikzpicture}')) {
      inTikz = false;
      scopeTransforms.length = 0;
      continue;
    }
    if (!inTikz) continue;

    // Skip lines already owned by `% tikzarium:n1:` so they aren't rendered twice
    if (rawLine.includes(OWNERSHIP_MARKER.trim())) continue;

    const clean = stripInlineTexComment(rawLine);
    if (!clean) continue;

    // Track \begin{scope}[shift/rotate/scale] nesting (SC-PATH-006)
    const scopeBegin = /^\\begin\{scope\}(?:\s*\[([^\]]*)\])?/.exec(clean);
    if (scopeBegin) {
      scopeTransforms.push(scopeBegin[1]?.trim() ?? '');
      continue;
    }
    if (/^\\end\{scope\}/.test(clean)) {
      if (scopeTransforms.length > 0) scopeTransforms.pop();
      continue;
    }
    const activeScopeTransform = scopeTransforms.filter(Boolean).join('; ') || undefined;

    // 1. Multi-line or single-line PGFPlots `\begin{axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot}` (MOD-07 / Wave B3)
    const axisBegin = /^\\begin\{(axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot)\}/.exec(clean);
    if (axisBegin) {
      const envName = axisBegin[1] as PgfplotsAxisEnv;
      let endIdx = i;
      while (endIdx < lines.length && !stripInlineTexComment(lines[endIdx]).includes(`\\end{${envName}}`)) {
        endIdx++;
      }
      if (endIdx >= lines.length) endIdx = i;
      const blockLines = lines.slice(i, endIdx + 1);
      const blockJoined = blockLines.map(stripInlineTexComment).join(' ');

      const atMatch = /at\s*=\s*\{\s*\(([^)]+)\)\s*\}/.exec(blockJoined);
      const atPt = atMatch ? parseCoordPairCm(atMatch[1]) : { x: 0.7, y: 0.55 };
      const x1 = atPt ? atPt.x : 0.7;
      const y1 = atPt ? atPt.y : 0.55;
      const wMatch = extractTopLevelAxisDim(blockLines, 'width');
      const hMatch = extractTopLevelAxisDim(blockLines, 'height');
      const rawWidthCm = wMatch !== null ? parseScalarWithUnitToCm(wMatch, 4.6) : undefined;
      const rawHeightCm = hMatch !== null ? parseScalarWithUnitToCm(hMatch, 2.9) : undefined;
      // PGFPlots `width`/`height` include label padding; clamp schematic box sensibly to stage
      // while preserving exact author dimensions in `axisWidthCm`/`axisHeightCm` for the Inspector.
      const wCm = Math.max(1.8, Math.min(8.2, rawWidthCm ?? 4.6));
      const hCm = Math.max(1.4, Math.min(4.8, rawHeightCm ?? 2.9));
      const xlabelMatch = /xlabel\s*=\s*\{([^}]*)\}/.exec(blockJoined);
      const ylabelMatch = /ylabel\s*=\s*\{([^}]*)\}/.exec(blockJoined);
      const titleMatch = /title\s*=\s*\{([^}]*)\}/.exec(blockJoined);
      const hasGrid = /grid\s*=\s*(?:both|major|minor)/.test(blockJoined);

      results.push({
        objectId: `pkg-L${lineNum}`,
        kind: 'pgfplots-axis',
        packageOwner: 'pgfplots',
        roadmapStage: 'ST-SCI',
        startLine: lineNum,
        endLine: endIdx + 1,
        rawSnippet: blockLines[0].trim(),
        x1Cm: x1,
        y1Cm: y1,
        x2Cm: +(x1 + wCm).toFixed(2),
        y2Cm: +(y1 + hCm).toFixed(2),
        axisEnv: envName,
        axisTitle: titleMatch?.[1]?.trim() ?? '',
        axisXLabel: xlabelMatch?.[1]?.trim() ?? '$x$',
        axisYLabel: ylabelMatch?.[1]?.trim() ?? '$y$',
        axisWidthCm: rawWidthCm !== undefined ? +rawWidthCm.toFixed(2) : undefined,
        axisHeightCm: rawHeightCm !== undefined ? +rawHeightCm.toFixed(2) : undefined,
        axisGrid: hasGrid,
        axisSeries: parseSampleSeriesForAxis(blockLines),
      });

      // SC-GEO-001/004: Also recognize `fill between` statements nested inside this axis block
      const fbStmts = collectMultilineAddplotStatements(blockLines);
      for (const { startLineOffset, statement } of fbStmts) {
        const fb = parseFillBetweenFromStatement(statement);
        if (!fb) continue;
        const fbStartLine = lineNum + startLineOffset;
        let fbEndLine = fbStartLine;
        for (let k = startLineOffset; k < blockLines.length; k++) {
          fbEndLine = lineNum + k;
          if (stripInlineTexComment(blockLines[k]).includes(';')) break;
        }
        results.push({
          objectId: `pkg-L${fbStartLine}-fb`,
          kind: 'pgfplots-fillbetween',
          packageOwner: 'pgfplots/fillbetween',
          roadmapStage: 'ST-SCI',
          startLine: fbStartLine,
          endLine: fbEndLine,
          rawSnippet: statement,
          x1Cm: x1,
          y1Cm: y1,
          x2Cm: +(x1 + wCm).toFixed(2),
          y2Cm: +(y1 + hCm).toFixed(2),
          labelLatex: `${fb.ofA}–${fb.ofB}`,
          props: {
            ofA: fb.ofA,
            ofB: fb.ofB,
            softClip: fb.softClip,
            style: fb.style,
            split: fb.split,
            segmentStyle: fb.segmentStyle,
            ...(activeScopeTransform ? { enclosingScopeTransform: activeScopeTransform } : {}),
          },
        });
      }

      if (/\bname\s+intersections\b/.test(blockJoined)) {
        lineStarts ??= computeLineStarts(source);
        packageCst ??= parseActivePackageCst(source);
        const axis = packageCst.statements.get(lineStarts[i] + rawLine.indexOf(clean));
        if (axis?.kind === 'axis') {
          for (const path of axis.children) {
            const { span } = path;
            if (span.start >= packageCst.pathRedefinedAt) continue;
            const intersection = readAxisIntersection(packageCst.syntax, path);
            if (!intersection) continue;
            const { ix, labelPosition } = intersection;
            const marker = readIntersectionMarker(packageCst.syntax, axis, path, ix,
              Math.min(packageCst.pathRedefinedAt, packageCst.markerRedefinedAt));
            if (marker) canReadIntersectionInput ??= !hasCommentJoinedToken(source) &&
              !hasDynamicAffineIntersectionContext(packageCst.syntax);
            results.push({
              objectId: `pkg-L${span.lineStart}-ix-${span.start - lineStarts[span.lineStart - 1]}`,
              kind: 'tikz-intersections',
              packageOwner: 'intersections',
              roadmapStage: 'ST-SCI',
              startLine: span.lineStart,
              endLine: span.lineEnd,
              rawSnippet: source.slice(span.start, span.end),
              commandSpan: span,
              sourceOnly: true,
              x1Cm: 0,
              y1Cm: 0,
              x2Cm: 0,
              y2Cm: 0,
              labelLatex: ix.byNames || `${ix.ofA}∩${ix.ofB}`,
              props: {
                ofA: ix.ofA,
                ofB: ix.ofB,
                byNames: ix.byNames,
                intersectionPrefix: ix.intersectionPrefix,
                intersectionLabel: labelPosition,
                intersectionMarker: marker,
                intersectionInput: marker && canReadIntersectionInput
                  ? readAffineIntersectionInput(packageCst.syntax, axis, path, ix.ofA, ix.ofB, packageCst.addplotRedefinedAt)
                  : undefined,
              },
            });
          }
        }
      }

      i = endIdx;
      continue;
    }

    const commandsOnLine = splitTikzCommandSpansOnLine(clean);
    for (let cmdIdx = 0; cmdIdx < commandsOnLine.length; cmdIdx++) {
      const { text: cmd, start: commandStart } = commandsOnLine[cmdIdx];
      const objectId = cmdIdx === 0 ? `pkg-L${lineNum}` : `pkg-L${lineNum}-c${cmdIdx}`;

    // 1.5. SC-GEO-001/004: Standalone `\addplot[...] fill between[of=<A> and <B> ...];` inside tikzpicture
    if (cmd.startsWith('\\addplot')) {
      const fb = parseFillBetweenFromStatement(cmd);
      if (fb) {
        results.push({
          objectId,
          kind: 'pgfplots-fillbetween',
          packageOwner: 'pgfplots/fillbetween',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: 0,
          y1Cm: 0,
          x2Cm: 0,
          y2Cm: 0,
          labelLatex: `${fb.ofA}–${fb.ofB}`,
          props: {
            ofA: fb.ofA,
            ofB: fb.ofB,
            softClip: fb.softClip,
            style: fb.style,
            split: fb.split,
            segmentStyle: fb.segmentStyle,
            ...(activeScopeTransform ? { enclosingScopeTransform: activeScopeTransform } : {}),
          },
        });
        continue;
      }
    }

    // 1.6. SC-GEO-008: `\pic[<opts>] {angle=<A>--<B>--<C>};` or `{right angle=<A>--<B>--<C>};`
    if (/^\\pic\b/.test(cmd)) {
      let pic = parsePicAngleFromCommand(cmd);
      let commandSpan: CharSpan | undefined;
      let rawSnippet = cmd;
      if (!pic && !findStatementEnd(cmd, 0, cmd.length).hasSemicolon) {
        lineStarts ??= computeLineStarts(source);
        packageCst ??= parseActivePackageCst(source);
        const command = resolveObjectCommandSpan(rawLine, objectId, lineNum)?.span;
        if (command) {
          const statement = packageCst.statements.get(lineStarts[i] + command.start);
          if (statement?.head === '\\pic' && statement.span.lineEnd > statement.span.lineStart &&
              statement.span.start < packageCst.picRedefinedAt) {
            commandSpan = statement.span;
            rawSnippet = source.slice(commandSpan.start, commandSpan.end);
            pic = parsePicAngleFromCommand(maskCommentsPreservingOffsets(rawSnippet));
          }
        }
      }
      if (pic) {
        const ptB = statePositions.get(pic.vB) ?? { x: 0, y: 0 };
        results.push({
          objectId,
          kind: 'tikz-pic-angle',
          packageOwner: 'angles',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: commandSpan?.lineEnd ?? lineNum,
          rawSnippet,
          ...(commandSpan ? { commandSpan } : {}),
          x1Cm: ptB.x,
          y1Cm: ptB.y,
          x2Cm: ptB.x,
          y2Cm: ptB.y,
          strokeColor: resolveOptColor(pic.strokeColor),
          fillColor: resolveOptColor(pic.fillColor),
          labelLatex: pic.label,
          props: {
            picKind: pic.picKind,
            vA: pic.vA,
            vB: pic.vB,
            vC: pic.vC,
            angleRadius: pic.angleRadius,
            angleEccentricity: pic.angleEccentricity,
            label: pic.label,
            ...(activeScopeTransform ? { enclosingScopeTransform: activeScopeTransform } : {}),
          },
        });
        continue;
      }
    }

    // 1.7. SC-GEO-002: `\path|\draw|\fill[name intersections={of=<A> and <B>, by=...}];`
    if (
      cmd.startsWith('\\path') ||
      cmd.startsWith('\\draw') ||
      cmd.startsWith('\\fill')
    ) {
      const ix = parseIntersectionsFromCommand(cmd);
      if (ix) {
        results.push({
          objectId,
          kind: 'tikz-intersections',
          packageOwner: 'intersections',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: 0,
          y1Cm: 0,
          x2Cm: 0,
          y2Cm: 0,
          labelLatex: ix.byNames || `${ix.ofA}∩${ix.ofB}`,
          props: {
            ofA: ix.ofA,
            ofB: ix.ofB,
            byNames: ix.byNames,
            intersectionPrefix: ix.intersectionPrefix,
            ...(activeScopeTransform ? { enclosingScopeTransform: activeScopeTransform } : {}),
          },
        });
        continue;
      }
    }

    // 1.8. SC-GEO-009 / SC-UI-008: `\dimline[opts]{(x1,y1)}{(x2,y2)}{label};`
    if (cmd.startsWith('\\dimline')) {
      const dm = parseDimlineFromCommand(cmd);
      if (dm) {
        results.push({
          objectId,
          kind: 'tikz-dimline',
          packageOwner: 'tikz-dimline',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: dm.p1.x,
          y1Cm: dm.p1.y,
          x2Cm: dm.p2.x,
          y2Cm: dm.p2.y,
          labelLatex: dm.label,
          props: {
            dimExtensionStart: dm.extensionStart,
            dimExtensionEnd: dm.extensionEnd,
            dimLabel: dm.label,
            ...(activeScopeTransform ? { enclosingScopeTransform: activeScopeTransform } : {}),
          },
        });
        continue;
      }
    }

    // 2. CircuiTikZ Ground `\draw (x,y) node[ground] {};`
    const gndMatch = /^\\draw\s*\(([^)]+)\)\s*node\s*\[\s*ground[^\]]*\]/.exec(cmd);
    if (gndMatch) {
      const pt = parseCoordPairCm(gndMatch[1]);
      if (pt) {
        results.push({
          objectId,
          kind: 'circuit-ground',
          packageOwner: 'circuitikz',
          roadmapStage: 'ST-ENG',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: pt.x,
          y1Cm: pt.y,
          x2Cm: pt.x,
          y2Cm: +(pt.y - 0.42).toFixed(2),
          labelLatex: 'GND',
        });
        continue;
      }
    }

    // 3. CircuiTikZ Bipole `\draw (x1,y1) to[R, l=$R_1$, ...] (x2,y2);`
    const bipoleMatch =
      /^\\draw(?:\s*\[[^\]]*\])?\s*\(([^)]+)\)\s*to\s*\[\s*(R|C|L|V|I|Do|D\*|lamp|american resistor|european resistor)([^\]]*)\]\s*\(([^)]+)\)\s*;/.exec(
        cmd
      );
    if (bipoleMatch) {
      const p1 = parseCoordPairCm(bipoleMatch[1]) ?? statePositions.get(bipoleMatch[1].trim());
      const p2 = parseCoordPairCm(bipoleMatch[4]) ?? statePositions.get(bipoleMatch[4].trim());
      if (p1 && p2) {
        const rawType = bipoleMatch[2];
        const circuitKind: RecognizedPackageObject['circuitKind'] =
          rawType.startsWith('R') || rawType.includes('resistor')
            ? 'R'
            : rawType === 'C'
              ? 'C'
              : rawType === 'L'
                ? 'L'
                : rawType === 'V'
                  ? 'V'
                  : rawType === 'I'
                    ? 'I'
                    : rawType === 'lamp'
                      ? 'lamp'
                      : 'Do';
        const restOpts = bipoleMatch[3] || '';
        const lblMatch = /(?:l|v|i)\s*=\s*([^,\]]+)/.exec(restOpts);
        results.push({
          objectId,
          kind: 'circuit-bipole',
          packageOwner: 'circuitikz',
          roadmapStage: 'ST-ENG',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: p1.x,
          y1Cm: p1.y,
          x2Cm: p2.x,
          y2Cm: p2.y,
          circuitKind,
          labelLatex: lblMatch ? lblMatch[1].trim().replace(/^\{|\}$/g, '') : `$${circuitKind}$`,
        });
        continue;
      }
    }

    // 4. ChemFig Molecule `\node ... at (x,y) {\chemfig{...}};`
    const chemMatch =
      /^\\node(?:\s*\[[^\]]*\])?(?:\s*\([^)]+\))?\s*at\s*\(([^)]+)\)\s*\{\s*\\chemfig\{([^}]*)\}\s*\}\s*;/.exec(
        cmd
      );
    if (chemMatch) {
      const pt = parseCoordPairCm(chemMatch[1]);
      if (pt) {
        results.push({
          objectId,
          kind: 'chemfig-molecule',
          packageOwner: 'chemfig',
          roadmapStage: 'ST-CHEMBIO',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: +(pt.x - 0.55).toFixed(2),
          y1Cm: +(pt.y - 0.55).toFixed(2),
          x2Cm: +(pt.x + 0.55).toFixed(2),
          y2Cm: +(pt.y + 0.55).toFixed(2),
          chemFormula: chemMatch[2].trim(),
          labelLatex: chemMatch[2].trim(),
        });
        continue;
      }
    }

    // 5. Automata State `\node[state, ...] (q0) at (x,y) {$q_0$};`
    const stateMatch =
      /^\\node\s*\[\s*([^\]]*\bstate\b[^\]]*)\]\s*(?:\(\s*([a-zA-Z0-9_:-]+)\s*\))?\s*at\s*\(([^)]+)\)\s*\{([^}]*)\}\s*;/.exec(
        cmd
      );
    if (stateMatch) {
      const pt = parseCoordPairCm(stateMatch[3]);
      if (pt) {
        const opts = stateMatch[1];
        const stateId = stateMatch[2] || `q${lineNum}`;
        statePositions.set(stateId, pt);
        results.push({
          objectId,
          kind: 'automata-state',
          packageOwner: 'automata',
          roadmapStage: 'ST-UML',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: pt.x,
          y1Cm: pt.y,
          x2Cm: pt.x,
          y2Cm: pt.y,
          radiusCm: 0.42,
          nodeName: stateId,
          labelLatex: stateMatch[4].trim() || `$${stateId}$`,
          stateInitial: /\binitial\b/.test(opts),
          stateAccepting: /\baccepting\b/.test(opts),
        });
        continue;
      }
    }

    // 6. Automata / Graph Transition `\draw[...] (q0) to[bend left=20] node[...] {a} (q1);` or `edge[loop above]`
    const edgeMatch =
      /^\\(?:draw|path)(?:\s*\[[^\]]*\])?\s*\(\s*([a-zA-Z0-9_:-]+)\s*\)\s*(?:to|edge)\s*\[([^\]]*)\]\s*(?:node(?:\s*\[[^\]]*\])?\s*\{([^}]*)\}\s*)?\(\s*([a-zA-Z0-9_:-]*)\s*\)\s*;/.exec(
        cmd
      );
    if (edgeMatch) {
      const fromId = edgeMatch[1];
      const toId = edgeMatch[4] || fromId;
      const p1 = statePositions.get(fromId);
      const p2 = statePositions.get(toId) ?? p1;
      if (p1 && p2) {
        const edgeOpts = edgeMatch[2];
        const isLoop = /\bloop\b/.test(edgeOpts) || fromId === toId;
        const bendM = /bend\s+(left|right)(?:\s*=\s*([+-]?\d+))?/.exec(edgeOpts);
        const bendMag = bendM ? (bendM[2] ? parseInt(bendM[2], 10) : 20) : 0;
        const bendDeg = bendM ? (bendM[1] === 'left' ? bendMag : -bendMag) : 0;
        results.push({
          objectId,
          kind: 'automata-edge',
          packageOwner: 'automata',
          roadmapStage: 'ST-UML',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: p1.x,
          y1Cm: p1.y,
          x2Cm: p2.x,
          y2Cm: p2.y,
          fromStateId: fromId,
          toStateId: toId,
          isSelfLoop: isLoop,
          bendDeg,
          labelLatex: edgeMatch[3]?.trim() ?? '',
        });
        continue;
      }
    }

    // 7. Physics Spring / Wave (`decoration={coil...}` or `decoration={snake...}`)
    const decoSegMatch =
      /^\\draw\s*\[([^\]]*decoration\s*=\s*\{\s*(coil|snake)[^\]]*)\]\s*\(([^)]+)\)\s*--\s*\(([^)]+)\)\s*;/.exec(
        cmd
      );
    if (decoSegMatch) {
      const p1 = parseCoordPairCm(decoSegMatch[3]);
      const p2 = parseCoordPairCm(decoSegMatch[4]);
      if (p1 && p2) {
        const isCoil = decoSegMatch[2] === 'coil';
        results.push({
          objectId,
          kind: isCoil ? 'physics-spring' : 'physics-wave',
          packageOwner: 'decorations.pathmorphing',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: p1.x,
          y1Cm: p1.y,
          x2Cm: p2.x,
          y2Cm: p2.y,
          strokeColor: decoSegMatch[1].includes('teal') ? 'teal!80!black' : 'black',
        });
        continue;
      }
    }

    // 8. Thin Optical Lens `\draw[{Stealth}-{Stealth}, ...] (x1,y1) -- (x2,y2) node[above] {$L$};`
    const lensMatch =
      /^\\draw\s*\[\s*(?:\{?Stealth\}?-\{?Stealth\}?|<->)([^\]]*)\]\s*\(([^)]+)\)\s*--\s*\(([^)]+)\)(?:\s*node(?:\s*\[[^\]]*\])?\s*\{([^}]*)\})?\s*;/.exec(
        cmd
      );
    if (lensMatch) {
      const p1 = parseCoordPairCm(lensMatch[2]);
      const p2 = parseCoordPairCm(lensMatch[3]);
      if (p1 && p2) {
        results.push({
          objectId,
          kind: 'optics-lens',
          packageOwner: 'arrows.meta',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: p1.x,
          y1Cm: p1.y,
          x2Cm: p2.x,
          y2Cm: p2.y,
          labelLatex: lensMatch[4]?.trim() || '$L$',
          strokeColor: 'blue!75!black',
        });
        continue;
      }
    }

    // 9. Clean TikZ Node `\node[...] (id) at (x,y) {text};` (supports nested braces in math/formatting!)
    const cleanNodePrefix =
      /^\\node(?:\s*\[([^\]]*)\])?(?:\s*\(\s*([a-zA-Z0-9_:-]+)\s*\))?\s*at\s*\(([^)]+)\)\s*\{/.exec(
        cmd
      );
    if (cleanNodePrefix) {
      const openBraceIdx = cleanNodePrefix[0].length - 1;
      const braceBlock = extractBalancedBraces(cmd, openBraceIdx);
      const afterBrace = braceBlock ? cmd.slice(braceBlock.endIdx + 1).trim() : '';
      const pt = parseCoordPairCm(cleanNodePrefix[3]);
      if (pt && braceBlock && afterBrace === ';') {
        const opts = cleanNodePrefix[1] || '';
        const drawM = /\bdraw\s*=\s*([^,\]]+)/.exec(opts);
        const fillM = /\bfill\s*=\s*([^,\]]+)/.exec(opts);
        const minWM = /\bminimum\s+width\s*=\s*([^,\]]+)/.exec(opts);
        const minHM = /\bminimum\s+height\s*=\s*([^,\]]+)/.exec(opts);
        const widthCm = minWM ? parseScalarWithUnitToCm(minWM[1].trim(), 0) : undefined;
        const heightCm = minHM ? parseScalarWithUnitToCm(minHM[1].trim(), 0) : undefined;
        lineStarts ??= computeLineStarts(source);
        results.push({
          objectId,
          kind: 'clean-node',
          packageOwner: 'tikz',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          sourceCommandStart: lineStarts[i] + rawLine.length - rawLine.trimStart().length + commandStart,
          x1Cm: pt.x,
          y1Cm: pt.y,
          x2Cm: pt.x,
          y2Cm: pt.y,
          widthCm: widthCm && widthCm > 0 ? widthCm : undefined,
          heightCm: heightCm && heightCm > 0 ? heightCm : undefined,
          roundedCorners: /\brounded\s+corners\b/.test(opts) || undefined,
          strokeColor: resolveOptColor(drawM?.[1]),
          fillColor: resolveOptColor(fillM?.[1]),
          nodeName: cleanNodePrefix[2] || undefined,
          labelLatex: braceBlock.content.trim(),
          ...(opts.includes('anchor') ? { props: { nodeAnchorCandidate: true } } : {}),
        });
        continue;
      }
    }

    // 10. Clean TikZ Rectangle `\draw[...] (x1,y1) rectangle (x2,y2);`
    const rectMatch =
      /^\\(?:draw|filldraw|fill)(?:\s*\[([^\]]*)\])?\s*\(([^)]+)\)\s*rectangle\s*\(([^)]+)\)\s*;/.exec(
        cmd
      );
    if (rectMatch) {
      const p1 = parseCoordPairCm(rectMatch[2]);
      const p2 = parseCoordPairCm(rectMatch[3]);
      if (p1 && p2) {
        const opts = rectMatch[1] || '';
        const fillM = /fill\s*=\s*([^,\]]+)/.exec(opts);
        const drawM = /draw\s*=\s*([^,\]]+)/.exec(opts);
        results.push({
          objectId,
          kind: 'clean-rect',
          packageOwner: 'tikz',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: p1.x,
          y1Cm: p1.y,
          x2Cm: p2.x,
          y2Cm: p2.y,
          strokeColor: resolveOptColor(drawM?.[1]),
          fillColor: resolveOptColor(fillM?.[1]),
        });
        continue;
      }
    }

    // 11. Clean TikZ Circle `\draw[...] (x,y) circle[radius=r];` or `circle (rcm);`
    const circleMatch =
      /^\\(?:draw|filldraw|fill)(?:\s*\[([^\]]*)\])?\s*\(([^)]+)\)\s*circle\s*(?:\[\s*radius\s*=\s*([^\]]+)\s*\]|\(\s*([^)]+)\s*\))\s*;/.exec(
        cmd
      );
    if (circleMatch) {
      const center = parseCoordPairCm(circleMatch[2]);
      const rRaw = circleMatch[3] || circleMatch[4] || '0.5cm';
      const rCm = parseScalarWithUnitToCm(rRaw, 0.5);
      if (center && rCm > 0) {
        results.push({
          objectId,
          kind: 'clean-circle',
          packageOwner: 'tikz',
          roadmapStage: 'ST-SCI',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: center.x,
          y1Cm: center.y,
          x2Cm: +(center.x + rCm).toFixed(2),
          y2Cm: center.y,
          radiusCm: rCm,
        });
        continue;
      }
    }

    // 12. Clean Mechanical Support Triangle (`-- ... -- ... -- cycle` with 3 vertices & small span)
    const triMatch =
      /^\\(?:draw|filldraw)(?:\s*\[([^\]]*)\])?\s*\(([^)]+)\)\s*--\s*\(([^)]+)\)\s*--\s*\(([^)]+)\)\s*--\s*cycle\s*;/.exec(
        cmd
      );
    if (triMatch && (triMatch[1] || '').includes('tz-support')) {
      const top = parseCoordPairCm(triMatch[2]);
      if (top) {
        results.push({
          objectId,
          kind: 'mech-support',
          packageOwner: 'patterns',
          roadmapStage: 'ST-ENG',
          startLine: lineNum,
          endLine: lineNum,
          rawSnippet: cmd,
          x1Cm: top.x,
          y1Cm: top.y,
          x2Cm: top.x,
          y2Cm: +(top.y - 0.4).toFixed(2),
          labelLatex: 'Опора',
        });
        continue;
      }
    }

    // 13. Clean TikZ Line / Arrow `\draw[...] (x1,y1) -- (x2,y2);` or relative `++(dx,dy)` / named nodes `(w)--(s);`
    // Uses extractBalancedBrackets so nested `[length=...,width=...]` inside arrows.meta tips parse cleanly.
    if (/^\\draw\b/.test(cmd)) {
      let opts = '';
      let restPos = 5;
      while (restPos < cmd.length && /\s/.test(cmd[restPos])) restPos++;
      if (cmd[restPos] === '[') {
        const br = extractBalancedBrackets(cmd, restPos);
        if (br) {
          opts = br.content;
          restPos = br.endIdx + 1;
        }
      }
      const segMatch = /^\s*\(([^)]+)\)\s*--\s*(\+{1,2})?\s*\(([^)]+)\)\s*;/.exec(cmd.slice(restPos));
      if (segMatch) {
        const isRel = Boolean(segMatch[2]);
        const p1 = (isRel ? readRelativeLinePair(`(${segMatch[1]})`) : null) ??
          parseCoordPairCm(segMatch[1]) ?? statePositions.get(segMatch[1].trim());
        const rawP2 = (isRel ? readRelativeLinePair(`(${segMatch[3]})`) : null) ??
          parseCoordPairCm(segMatch[3]) ?? statePositions.get(segMatch[3].trim());
        const p2 = rawP2 && isRel && p1
          ? { x: p1.x + rawP2.x, y: p1.y + rawP2.y }
          : rawP2;
        if (p1 && p2) {
          const isArrow = /->|<-|<->|Stealth|Latex/.test(opts);
          const arrowGeom = isArrow ? parseArrowTipGeometry(cmd) : null;
          results.push({
            objectId,
            kind: isArrow ? 'clean-arrow' : 'clean-line',
            packageOwner: isArrow && /Stealth|Latex/.test(opts) ? 'arrows.meta' : 'tikz',
            roadmapStage: 'ST-SCI',
            startLine: lineNum,
            endLine: lineNum,
            rawSnippet: cmd,
            x1Cm: p1.x,
            y1Cm: p1.y,
            x2Cm: p2.x,
            y2Cm: p2.y,
            props: {
              ...(arrowGeom
                ? {
                    arrowTip: arrowGeom.tip,
                    arrowLength: arrowGeom.length,
                    arrowWidth: arrowGeom.width,
                    arrowDirection: arrowGeom.direction,
                    arrowParameterized: arrowGeom.isParameterized,
                  }
                : {}),
              ...(isRel ? { hasRelativeCoords: true } : {}),
              ...(activeScopeTransform ? { enclosingScopeTransform: activeScopeTransform } : {}),
            },
          });
          continue;
        }
      }
    }
    }
  }

  return results;
}

/**
 * Inserts a newly drawn package-semantic object into `\begin{tikzpicture}...\end{tikzpicture}`
 * using pure idiomatic package syntax (NO `% tikzarium:n1:` hex metadata!) and auto-connecting
 * required `\usepackage` / `\usetikzlibrary` declarations in the preamble.
 */
export function insertPackageCanvasObjectFromGesture(
  source: string,
  toolId: PackageToolId,
  startCm: { x: number; y: number },
  endCm: { x: number; y: number }
): {
  ok: boolean;
  nextSource: string;
  insertedLine: number;
  autoConnected: string[];
  summaryRu: string;
} {
  const spec = PACKAGE_CANVAS_TOOLS.find((t) => t.id === toolId);
  if (!spec) {
    return {
      ok: false,
      nextSource: source,
      insertedLine: 1,
      autoConnected: [],
      summaryRu: `Неизвестный инструмент пакета: ${toolId}`,
    };
  }

  const ensured = ensurePackagesAndLibsInPreamble(
    source,
    spec.requiredPackages,
    spec.requiredLibraries
  );
  const curSource = ensured.nextSource;
  const eol = detectDocumentLineEnding(curSource);
  const existingObjs = parseScenePackageObjects(curSource);

  // Guard minimum span on drag tools
  const dx = endCm.x - startCm.x;
  const dy = endCm.y - startCm.y;
  const dist = Math.hypot(dx, dy);
  const p2 =
    spec.gestureKind !== 'click' && dist < 0.25
      ? {
          x: +(startCm.x + (spec.gestureKind === 'drag-box' ? 2.8 : 1.8)).toFixed(2),
          y: +(startCm.y + (spec.gestureKind === 'drag-box' ? 1.8 : 0)).toFixed(2),
        }
      : endCm;

  // Special case: `pkg:pgfplots-series` appends `\addplot` into an existing `axis` if one exists!
  if (toolId === 'pkg:pgfplots-series') {
    const existingAxis = existingObjs.find((o) => o.kind === 'pgfplots-axis');
    if (existingAxis) {
      const lines = curSource.split(/\r?\n/);
      const yA = +(0.3 + Math.max(0, startCm.y - existingAxis.y1Cm) * 0.6).toFixed(2);
      const yB = +(0.3 + Math.max(0, p2.y - existingAxis.y1Cm) * 0.6).toFixed(2);
      const yMid = +((yA + yB) / 2 + 0.35).toFixed(2);
      const seriesCount = (existingAxis.axisSeries?.length ?? 0) + 1;
      const palette = ['red!75!black', 'teal!80!black', 'orange!85!black', 'violet!80!black'];
      const col = palette[(seriesCount - 1) % palette.length];
      const plotLine = `    \\addplot[smooth, thick, ${col}, mark=*] coordinates {(0,${yA}) (1.3,${yMid}) (2.7,${+(yMid * 0.85).toFixed(2)}) (4,${yB})};`;
      const endLineIdx = existingAxis.endLine - 1;
      const patched = applyCheckedLineRangePatch(
        curSource,
        endLineIdx + 1,
        endLineIdx + 1,
        [plotLine, lines[endLineIdx]],
        'Добавлена серия \\addplot в окружение axis'
      );
      return {
        ok: patched.ok,
        nextSource: patched.nextSource,
        insertedLine: existingAxis.endLine,
        autoConnected: ensured.autoConnected,
        summaryRu: `Добавлена серия \\addplot #${seriesCount} в окружение \\begin{axis}`,
      };
    }
  }

  let newLines: string[] = [];
  const x1s = fmtCm(startCm.x);
  const y1s = fmtCm(startCm.y);
  const x2s = fmtCm(p2.x);
  const y2s = fmtCm(p2.y);

  switch (toolId) {
    case 'pkg:clean-line':
      newLines = [`  \\draw[semithick] (${x1s},${y1s}) -- (${x2s},${y2s});`];
      break;
    case 'pkg:clean-arrow':
      newLines = [`  \\draw[-{Stealth}, semithick] (${x1s},${y1s}) -- (${x2s},${y2s});`];
      break;
    case 'pkg:clean-rect': {
      const minX = fmtCm(Math.min(startCm.x, p2.x));
      const minY = fmtCm(Math.min(startCm.y, p2.y));
      const maxX = fmtCm(Math.max(startCm.x, p2.x));
      const maxY = fmtCm(Math.max(startCm.y, p2.y));
      newLines = [`  \\draw[semithick, fill=cyan!10] (${minX},${minY}) rectangle (${maxX},${maxY});`];
      break;
    }
    case 'pkg:clean-circle': {
      const r = Math.max(0.25, Math.hypot(p2.x - startCm.x, p2.y - startCm.y));
      newLines = [`  \\draw[semithick] (${x1s},${y1s}) circle[radius=${fmtCm(r)}];`];
      break;
    }
    case 'pkg:clean-node': {
      const idx = existingObjs.filter((o) => o.kind === 'clean-node').length + 1;
      newLines = [`  \\node (N${idx}) at (${x1s},${y1s}) {$f_${idx}(x)$};`];
      break;
    }
    case 'pkg:pgfplots-axis':
    case 'pkg:pgfplots-series': {
      const minX = Math.min(startCm.x, p2.x);
      const minY = Math.min(startCm.y, p2.y);
      const w = Math.max(2.6, Math.abs(p2.x - startCm.x));
      const h = Math.max(1.9, Math.abs(p2.y - startCm.y));
      newLines = [
        `  \\begin{axis}[at={(${fmtCm(minX)},${fmtCm(minY)})}, anchor=south west, scale only axis, width=${fmtCm(w)}, height=${fmtCm(h)}, xlabel={$x$}, ylabel={$f(x)$}, grid=both]`,
        `    \\addplot[smooth, thick, blue!75!black, domain=0:4, samples=33] {0.55*sin(deg(1.7*x)) + 0.35*x};`,
        `  \\end{axis}`,
      ];
      break;
    }
    case 'pkg:circuit-R': {
      const n = existingObjs.filter((o) => o.circuitKind === 'R').length + 1;
      newLines = [`  \\draw (${x1s},${y1s}) to[R, l=$R_${n}$, *-*] (${x2s},${y2s});`];
      break;
    }
    case 'pkg:circuit-C': {
      const n = existingObjs.filter((o) => o.circuitKind === 'C').length + 1;
      newLines = [`  \\draw (${x1s},${y1s}) to[C, l=$C_${n}$, *-*] (${x2s},${y2s});`];
      break;
    }
    case 'pkg:circuit-L': {
      const n = existingObjs.filter((o) => o.circuitKind === 'L').length + 1;
      newLines = [`  \\draw (${x1s},${y1s}) to[L, l=$L_${n}$, *-*] (${x2s},${y2s});`];
      break;
    }
    case 'pkg:circuit-V': {
      const n = existingObjs.filter((o) => o.circuitKind === 'V').length + 1;
      newLines = [`  \\draw (${x1s},${y1s}) to[V, l=$U_${n}$] (${x2s},${y2s});`];
      break;
    }
    case 'pkg:circuit-Do': {
      const n = existingObjs.filter((o) => o.circuitKind === 'Do').length + 1;
      newLines = [`  \\draw (${x1s},${y1s}) to[Do, l=$VD_${n}$] (${x2s},${y2s});`];
      break;
    }
    case 'pkg:circuit-ground':
      newLines = [`  \\draw (${x1s},${y1s}) node[ground] {};`];
      break;
    case 'pkg:automata-state': {
      const states = existingObjs.filter((o) => o.kind === 'automata-state');
      const idx = states.length;
      const flags = idx === 0 ? 'state, initial' : 'state';
      newLines = [`  \\node[${flags}] (q${idx}) at (${x1s},${y1s}) {$q_${idx}$};`];
      break;
    }
    case 'pkg:automata-edge': {
      const states = existingObjs.filter((o) => o.kind === 'automata-state');
      const nearest = (pt: { x: number; y: number }) => {
        let best: RecognizedPackageObject | null = null;
        let bestD = 1.4;
        for (const st of states) {
          const d = Math.hypot(st.x1Cm - pt.x, st.y1Cm - pt.y);
          if (d < bestD) {
            bestD = d;
            best = st;
          }
        }
        return best;
      };
      const sFrom = nearest(startCm);
      const sTo = nearest(p2);
      if (sFrom && sTo && sFrom.nodeName && sTo.nodeName) {
        if (sFrom.nodeName === sTo.nodeName) {
          newLines = [
            `  \\draw[-{Stealth}, semithick] (${sFrom.nodeName}) to[loop above] node[above] {$a$} (${sTo.nodeName});`,
          ];
        } else {
          newLines = [
            `  \\draw[-{Stealth}, semithick] (${sFrom.nodeName}) to[bend left=20] node[above] {$a$} (${sTo.nodeName});`,
          ];
        }
      } else {
        // Auto-create two connected states if none near endpoints
        const baseIdx = states.length;
        const idA = sFrom?.nodeName ?? `q${baseIdx}`;
        const idB = sTo?.nodeName ?? `q${baseIdx + (sFrom ? 0 : 1)}`;
        if (!sFrom) {
          newLines.push(`  \\node[state${baseIdx === 0 ? ', initial' : ''}] (${idA}) at (${x1s},${y1s}) {$q_${baseIdx}$};`);
        }
        if (!sTo) {
          const idxB = baseIdx + (sFrom ? 0 : 1);
          newLines.push(`  \\node[state, accepting] (${idB}) at (${x2s},${y2s}) {$q_${idxB}$};`);
        }
        newLines.push(`  \\draw[-{Stealth}, semithick] (${idA}) to[bend left=20] node[above] {$a$} (${idB});`);
      }
      break;
    }
    case 'pkg:physics-spring':
      newLines = [
        `  \\draw[semithick, decorate, decoration={coil, aspect=0.45, segment length=5pt, amplitude=3.5pt}] (${x1s},${y1s}) -- (${x2s},${y2s});`,
      ];
      break;
    case 'pkg:physics-wave':
      newLines = [
        `  \\draw[-{Stealth}, semithick, teal!80!black, decorate, decoration={snake, segment length=7pt, amplitude=2.5pt}] (${x1s},${y1s}) -- (${x2s},${y2s});`,
      ];
      break;
    case 'pkg:optics-lens': {
      const xMid = fmtCm(startCm.x);
      const yLow = fmtCm(Math.min(startCm.y, p2.y));
      const yHigh = fmtCm(Math.max(startCm.y, p2.y));
      newLines = [
        `  \\draw[{Stealth}-{Stealth}, very thick, blue!75!black] (${xMid},${yLow}) -- (${xMid},${yHigh}) node[above] {$L$};`,
      ];
      break;
    }
    case 'pkg:mech-support': {
      const topX = startCm.x;
      const topY = startCm.y;
      newLines = [
        `  \\draw[semithick, fill=black!10, % tz-support`,
        `  ] (${fmtCm(topX)},${fmtCm(topY)}) -- (${fmtCm(topX - 0.28)},${fmtCm(topY - 0.42)}) -- (${fmtCm(topX + 0.28)},${fmtCm(topY - 0.42)}) -- cycle;`,
      ];
      // Keep single-line clean idiom for easy dragging
      newLines = [
        `  \\draw[semithick, pattern=north east lines] (${fmtCm(topX)},${fmtCm(topY)}) -- (${fmtCm(topX - 0.26)},${fmtCm(topY - 0.38)}) -- (${fmtCm(topX + 0.26)},${fmtCm(topY - 0.38)}) -- cycle; % tz-support`,
      ];
      break;
    }
    case 'pkg:chem-ring':
      newLines = [`  \\node at (${x1s},${y1s}) {\\chemfig{*6(-=-=-=)}};`];
      break;
  }

  const lines = curSource.split(/\r?\n/);
  let endTikzLine1 = lines.findIndex((l) => l.includes('\\end{tikzpicture}')) + 1;
  if (endTikzLine1 === 0) {
    // Wrap into tikzpicture if missing
    const fallback = `${curSource}${eol}\\begin{tikzpicture}${eol}${newLines.join(eol)}${eol}\\end{tikzpicture}${eol}`;
    return {
      ok: true,
      nextSource: fallback,
      insertedLine: lines.length + 2,
      autoConnected: ensured.autoConnected,
      summaryRu: `Добавлен объект «${spec.shortLabelRu}» (${spec.familyLabelRu})`,
    };
  }

  const patched = applyCheckedLineRangePatch(
    curSource,
    endTikzLine1,
    endTikzLine1,
    [...newLines, lines[endTikzLine1 - 1]],
    `Добавлен объект пакета ${spec.familyLabelRu}: ${spec.shortLabelRu}`
  );

  const autoNote =
    ensured.autoConnected.length > 0
      ? ` · подключено: ${ensured.autoConnected.join(', ')}`
      : '';

  return {
    ok: patched.ok,
    nextSource: patched.nextSource,
    insertedLine: endTikzLine1,
    autoConnected: ensured.autoConnected,
    summaryRu: `Добавлен объект «${spec.shortLabelRu}» (${spec.familyLabelRu})${autoNote}`,
  };
}

export function readRelativePackageLineMove(source: string, object: RecognizedPackageObject, statementStart?: number) {
  if (object.kind !== 'clean-line' || !object.props?.hasRelativeCoords) return null;
  const starts = computeLineStarts(source);
  const lineStart = starts[object.startLine - 1];
  if (lineStart === undefined) return null;
  const line = source.slice(lineStart, starts[object.startLine]);
  const command = resolveObjectCommandSpan(line, object.objectId, object.startLine)?.span;
  if (!command || command.text.trim() !== object.rawSnippet.trim()) return null;
  const start = lineStart + command.start;
  if (statementStart !== undefined && start !== statementStart) return null;
  const context = parseActivePackageCst(source, (statement) => statement.span.start === start);
  return readRelativeLineMove(source, start, context);
}

/**
 * Translates a clean idiomatic TikZ / package object directly in `.tex` by `(dxCm, dyCm)`
 * without attaching `% tikzarium:n1:` comments!
 */
export function translatePackageObjectInSource(
  source: string,
  objectId: string,
  dxCm: number,
  dyCm: number
): { ok: boolean; nextSource: string; summaryRu: string } {
  const objs = parseScenePackageObjects(source);
  const obj = objs.find((o) => o.objectId === objectId);
  if (!obj) {
    return { ok: false, nextSource: source, summaryRu: 'Объект пакета не найден в исходнике.' };
  }

  if (obj.props?.hasRelativeCoords) {
    const target = readRelativePackageLineMove(source, obj);
    return target ? moveRelativeLineOrigin(source, target, dxCm, dyCm) : {
      ok: false, nextSource: source,
      summaryRu: 'Не удалось однозначно определить начало и преобразование относительного отрезка.',
    };
  }

  const lines = source.split(/\r?\n/);

  if (obj.kind === 'pgfplots-axis') {
    const block = lines.slice(obj.startLine - 1, obj.endLine);
    const nx = fmtCm(obj.x1Cm + dxCm);
    const ny = fmtCm(obj.y1Cm + dyCm);
    let updatedAt = false;
    const nextBlock = block.map((ln, idx) => {
      if (idx === 0 || /at\s*=\s*\{/.test(ln)) {
        if (/at\s*=\s*\{\s*\([^)]+\)\s*\}/.test(ln)) {
          updatedAt = true;
          return ln.replace(/at\s*=\s*\{\s*\([^)]+\)\s*\}/, `at={(${nx},${ny})}`);
        }
      }
      return ln;
    });
    if (!updatedAt && nextBlock[0].includes('[')) {
      nextBlock[0] = nextBlock[0].replace('[', `[at={(${nx},${ny})}, anchor=south west, `);
    } else if (!updatedAt) {
      nextBlock[0] = nextBlock[0].replace(
        `\\begin{${obj.axisEnv ?? 'axis'}}`,
        `\\begin{${obj.axisEnv ?? 'axis'}}[at={(${nx},${ny})}, anchor=south west]`
      );
    }
    const res = applyCheckedLineRangePatch(
      source,
      obj.startLine,
      obj.endLine,
      nextBlock,
      'Перемещены оси pgfplots'
    );
    return { ok: res.ok, nextSource: res.nextSource, summaryRu: 'Перемещена координатная плоскость pgfplots' };
  }

  const origLine = lines[obj.startLine - 1];
  if (obj.commandSpan) {
    return { ok: false, nextSource: source, summaryRu: 'Положение объекта задано именованными связями.' };
  }
  const spanInfo = resolveObjectCommandSpan(origLine, obj.objectId, obj.startLine);
  if (!spanInfo) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Не удалось точно сопоставить команду объекта в строке.',
    };
  }
  const { span } = spanInfo;
  // Shift every literal `(x,y)` coordinate pair inside this command slice while leaving siblings, comments, and symbolic `(q0)` untouched.
  const shiftedCmd = span.text.replace(/\(([^()]+)\)/g, (full, inner: string) => {
    const pt = parseCoordPairCm(inner);
    if (!pt) return full;
    return `(${fmtCm(pt.x + dxCm)},${fmtCm(pt.y + dyCm)})`;
  });

  if (shiftedCmd === span.text) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Координаты объекта заданы символически (переместите базовые узлы).',
    };
  }

  const shiftedLine = origLine.slice(0, span.start) + shiftedCmd + origLine.slice(span.end);
  const res = applyCheckedLineRangePatch(
    source,
    obj.startLine,
    obj.startLine,
    [shiftedLine],
    `Сдвинут объект ${obj.packageOwner}`
  );
  return {
    ok: res.ok,
    nextSource: res.nextSource,
    summaryRu: `Перемещён объект пакета ${obj.packageOwner} (строка ${obj.startLine})`,
  };
}

export interface PackageObjectSemanticPatch {
  labelLatex?: string;
  nodeAnchor?: string;
  circuitKind?: 'R' | 'C' | 'L' | 'V' | 'Do';
  stateInitial?: boolean;
  stateAccepting?: boolean;
  axisTitle?: string;
  axisXLabel?: string;
  axisYLabel?: string;
  axisEnv?: PgfplotsAxisEnv;
  widthCm?: number;
  heightCm?: number;
  chemFormula?: string;
  // SC-GEO-001/004/005: pgfplots-fillbetween
  ofA?: string;
  ofB?: string;
  softClip?: string;
  split?: boolean;
  segmentStyle?: string;
  // SC-GEO-002: tikz-intersections
  byNames?: string;
  intersectionPrefix?: string;
  intersectionLabelPosition?: IntersectionLabelPosition;
  intersectionMarkerRadius?: string;
  // SC-GEO-008: tikz-pic-angle
  angleRadius?: string;
  angleEccentricity?: string;
  strokeColor?: string;
  fillColor?: string;
  angleQuoteLabel?: string;
  // SC-GEO-009: tikz-dimline
  dimExtensionStart?: string;
  dimExtensionEnd?: string;
  dimLabel?: string;
  // SC-PATH-009: arrows.meta tip geometry on clean-arrow
  arrowTip?: ArrowTipKind;
  arrowLength?: string;
  arrowWidth?: string;
}

/**
 * Patches semantic package parameters (nominal label, bipole type R/C/L/V/Do, automata state flags,
 * pgfplots axis labels/scales, pgfplots fill between, tikz pic angle, chemfig formula) cleanly in `.tex`.
 */
export function patchPackageObjectInSource(
  source: string,
  objectId: string,
  patch: PackageObjectSemanticPatch
): {
  ok: boolean;
  nextSource: string;
  summaryRu: string;
  inversePatch?: SourcePatchSpan;
  beforeDigest?: string;
  afterDigest?: string;
} {
  const objs = parseScenePackageObjects(source);
  const obj = objs.find((o) => o.objectId === objectId);
  if (!obj) {
    return { ok: false, nextSource: source, summaryRu: 'Объект не найден.' };
  }
  if (patch.nodeAnchor !== undefined) {
    const anchor = readPackageNodeAnchor(source, obj);
    if (!anchor || !NODE_ANCHORS.some((value) => value === patch.nodeAnchor) ||
        Object.keys(patch).length !== 1) {
      return { ok: false, nextSource: source, summaryRu: 'Нужен узел с однозначным локальным якорем.' };
    }
    const result = applyCheckedSourcePatch(source, {
      startOffset: anchor.start,
      endOffset: anchor.start + anchor.value.length,
      expectedText: anchor.value,
      replacement: patch.nodeAnchor,
      lineEndingPolicy: 'exact',
      descriptionRu: 'Изменён локальный якорь узла',
    });
    return {
      ok: result.ok,
      nextSource: result.nextSource,
      summaryRu: result.errorRu ?? result.descriptionRu,
      inversePatch: result.inversePatch,
      beforeDigest: result.beforeDigest,
      afterDigest: result.afterDigest,
    };
  }
  if (obj.kind === 'tikz-intersections' && obj.commandSpan) {
    if (patch.ofA !== undefined || patch.ofB !== undefined || patch.byNames !== undefined ||
        patch.intersectionPrefix !== undefined) {
      return { ok: false, nextSource: source, summaryRu: 'Имена путей и точки пересечения сохранены.' };
    }
    const radius = patch.intersectionMarkerRadius;
    if (radius !== undefined && typeof radius !== 'string') {
      return { ok: false, nextSource: source, summaryRu: 'Укажите положительный радиус в pt, mm или cm.' };
    }
    const editingMarker = radius !== undefined;
    const literal = editingMarker ? obj.props?.intersectionMarker : obj.props?.intersectionLabel;
    const value = editingMarker ? radius.trim() : patch.intersectionLabelPosition;
    const invalidMarker = editingMarker && (!value || !SAFE_ARROW_DIM_RE.test(value) ||
      !Number.isFinite(parseFloat(value)) || parseFloat(value) <= 0 || patch.intersectionLabelPosition !== undefined);
    if (!literal || !value || invalidMarker ||
        (!editingMarker && !INTERSECTION_LABEL_POSITIONS.some((position) => position === value))) {
      return { ok: false, nextSource: source, summaryRu: 'Выберите однозначно связанную подпись или положительный радиус маркера в pt, mm или cm.' };
    }
    const res = applyCheckedSourcePatch(source, {
      startOffset: literal.start,
      endOffset: literal.start + literal.value.length,
      expectedText: literal.value,
      replacement: value,
      lineEndingPolicy: 'exact',
      descriptionRu: editingMarker ? 'Изменён радиус маркера пересечения' : 'Изменено положение подписи пересечения',
    });
    return {
      ok: res.ok,
      nextSource: res.nextSource,
      summaryRu: res.errorRu ?? res.descriptionRu,
      inversePatch: res.inversePatch,
      beforeDigest: res.beforeDigest,
      afterDigest: res.afterDigest,
    };
  }
  const lines = source.split(/\r?\n/);

  if (obj.kind === 'pgfplots-fillbetween') {
    const rawBlock = lines.slice(obj.startLine - 1, obj.endLine);
    const eol = detectDocumentLineEnding(source);
    const joined = rawBlock.join(eol);
    const maskedJoined = maskCommentsPreservingOffsets(joined);
    const fbMatch = /\bfill\s+between\s*\[/.exec(maskedJoined);
    if (!fbMatch) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Не удалось точно сопоставить блок fill between[...].',
      };
    }
    const openIdx = fbMatch.index + fbMatch[0].length - 1;
    const br = extractBalancedBrackets(maskedJoined, openIdx);
    if (!br) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Несбалансированные скобки в fill between[...].',
      };
    }
    let nextOpts = joined.slice(openIdx + 1, br.endIdx);
    const nextA = patch.ofA !== undefined ? patch.ofA.trim() : obj.props?.ofA;
    const nextB = patch.ofB !== undefined ? patch.ofB.trim() : obj.props?.ofB;
    if (patch.ofA !== undefined || patch.ofB !== undefined) {
      if (!nextA || !nextB || !isSafeNamedPathId(nextA) || !isSafeNamedPathId(nextB)) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: 'Недопустимые имена путей для fill between[of=... and ...].',
        };
      }
      nextOpts = upsertKeyInOptionList(nextOpts, 'of', `${nextA} and ${nextB}`);
    }
    if (patch.softClip !== undefined) {
      const scTrim = patch.softClip.trim();
      if (scTrim === '') {
        nextOpts = removeKeyFromOptionList(nextOpts, 'soft clip');
      } else {
        if (!isBalancedOptionValue(scTrim)) {
          return {
            ok: false,
            nextSource: source,
            summaryRu: 'Значение soft clip содержит несбалансированные скобки, % или перевод строки.',
          };
        }
        const wrapped = isSingleOuterBalancedBraces(scTrim) ? scTrim : `{${scTrim}}`;
        nextOpts = upsertKeyInOptionList(nextOpts, 'soft clip', wrapped);
      }
    }
    if (patch.split !== undefined) {
      const parts = nextOpts.trim() === '' ? [] : splitTopLevelCsv(nextOpts);
      const filtered = parts.filter((p) => !/^\s*split(?:\s*=\s*(?:true|false))?\s*$/i.test(p));
      if (patch.split) filtered.push(filtered.length === 0 ? 'split' : ' split');
      nextOpts = filtered.join(',');
    }
    if (patch.segmentStyle !== undefined) {
      const ssTrim = patch.segmentStyle.trim();
      if (ssTrim === '') {
        nextOpts = removeKeyFromOptionList(nextOpts, 'every segment no 0/.style');
      } else {
        if (!isBalancedOptionValue(ssTrim)) {
          return {
            ok: false,
            nextSource: source,
            summaryRu: 'Стиль сегмента содержит несбалансированные скобки, % или перевод строки.',
          };
        }
        const wrapped = isSingleOuterBalancedBraces(ssTrim) ? ssTrim : `{${ssTrim}}`;
        nextOpts = upsertKeyInOptionList(nextOpts, 'every segment no 0/.style', wrapped);
      }
    }
    const nextJoined =
      joined.slice(0, openIdx + 1) + nextOpts + joined.slice(br.endIdx);
    const res = applyCheckedLineRangePatch(
      source,
      obj.startLine,
      obj.endLine,
      nextJoined.split(eol),
      'Обновлены параметры fill between'
    );
    return {
      ok: res.ok,
      nextSource: res.nextSource,
      summaryRu: 'Обновлены параметры области fill between',
      inversePatch: res.inversePatch,
      beforeDigest: res.beforeDigest,
      afterDigest: res.afterDigest,
    };
  }

  if (obj.kind === 'pgfplots-axis') {
    const block = [...lines.slice(obj.startLine - 1, obj.endLine)];
    const targetEnv = patch.axisEnv ?? obj.axisEnv ?? 'axis';
    if (patch.axisEnv && patch.axisEnv !== obj.axisEnv) {
      if (obj.axisEnv === 'groupplot' || targetEnv === 'groupplot') {
        return {
          ok: false,
          nextSource: source,
          summaryRu:
            'Автоматическое преобразование groupplot ↔ axis отклонено (сохраняет структуру \\nextgroupplot). Отредактируйте окружение вручную.',
        };
      }
      block[0] = block[0].replace(`\\begin{${obj.axisEnv}}`, `\\begin{${targetEnv}}`);
      block[block.length - 1] = block[block.length - 1].replace(
        `\\end{${obj.axisEnv}}`,
        `\\end{${targetEnv}}`
      );
    }
    const upsertAxisKey = (key: string, val: string) => {
      const keyRe = new RegExp(`${key}\\s*=\\s*\\{[^}]*\\}`);
      const idx = block.findIndex((l) => keyRe.test(l));
      if (idx !== -1) {
        block[idx] = block[idx].replace(keyRe, `${key}={${val}}`);
      } else if (block[0].includes('[')) {
        block[0] = block[0].replace('[', `[${key}={${val}}, `);
      }
    };
    if (patch.axisXLabel !== undefined) upsertAxisKey('xlabel', patch.axisXLabel);
    if (patch.axisYLabel !== undefined) upsertAxisKey('ylabel', patch.axisYLabel);
    if (patch.axisTitle !== undefined) {
      if (patch.axisTitle.trim()) upsertAxisKey('title', patch.axisTitle.trim());
    }
    const upsertAxisDimension = (key: 'width' | 'height', valCm: number) => {
      const formatted = fmtCm(valCm);
      const optSpan = findAxisOptionListSpan(block);
      if (!optSpan) {
        const beginMatch = /^(\\begin\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot)\})/.exec(block[0]);
        if (beginMatch) {
          block[0] = block[0].replace(beginMatch[1], `${beginMatch[1]}[${key}=${formatted}]`);
        }
        return;
      }
      const keyHit = findTopLevelAxisKeySpan(optSpan.fullText, optSpan.startOffset, optSpan.endOffset, key);
      if (keyHit) {
        const nextFull =
          optSpan.fullText.slice(0, keyHit.valueStart) +
          formatted +
          optSpan.fullText.slice(keyHit.valueEnd);
        replaceBlockSpan(block, nextFull);
      } else {
        const insertAt = optSpan.startOffset + 1;
        const inner = optSpan.fullText.slice(optSpan.startOffset + 1, optSpan.endOffset).trim();
        const sep = inner.length > 0 ? ', ' : '';
        const nextFull =
          optSpan.fullText.slice(0, insertAt) +
          `${key}=${formatted}${sep}` +
          optSpan.fullText.slice(insertAt);
        replaceBlockSpan(block, nextFull);
      }
    };
    if (patch.widthCm !== undefined && patch.widthCm >= 1.0 && patch.widthCm <= 50) {
      upsertAxisDimension('width', patch.widthCm);
    }
    if (patch.heightCm !== undefined && patch.heightCm >= 1.0 && patch.heightCm <= 50) {
      upsertAxisDimension('height', patch.heightCm);
    }
    const res = applyCheckedLineRangePatch(
      source,
      obj.startLine,
      obj.endLine,
      block,
      'Обновлены параметры осей pgfplots'
    );
    return {
      ok: res.ok,
      nextSource: res.nextSource,
      summaryRu: 'Обновлён паспорт осей pgfplots',
      inversePatch: res.inversePatch,
      beforeDigest: res.beforeDigest,
      afterDigest: res.afterDigest,
    };
  }

  const origLine = lines[obj.startLine - 1];
  const spanInfo = resolveObjectCommandSpan(origLine, obj.objectId, obj.startLine);
  if (!spanInfo) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Не удалось точно сопоставить команду объекта в строке.',
    };
  }
  const { span } = spanInfo;
  let nextCmd = span.text;

  if (obj.kind === 'tikz-pic-angle') {
    const start = obj.commandSpan?.start ?? computeLineStarts(source)[obj.startLine - 1] + span.start;
    const end = obj.commandSpan?.end ?? start + span.text.length;
    const original = source.slice(start, end);
    const pic = parsePicAngleFromCommand(maskCommentsPreservingOffsets(original));
    if (!pic) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Не удалось разобрать команду \\pic {angle=...}.',
      };
    }
    const originalTripleBlock = original.slice(pic.specOpenBrace, pic.specCloseBrace + 1);
    let optsContent =
      pic.optsOpenBracket >= 0
        ? original.slice(pic.optsOpenBracket + 1, pic.optsCloseBracket)
        : '';
    const options: Array<[PicOptionKey, string]> = [];

    if (patch.angleRadius !== undefined) {
      const rTrim = patch.angleRadius.trim();
      if (!SAFE_ARROW_DIM_RE.test(rTrim) || !(parseFloat(rTrim) > 0)) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: `Недопустимый радиус угла «${patch.angleRadius}» (ожидается pt/mm/cm).`,
        };
      }
      options.push(['angle radius', rTrim]);
    }
    if (patch.angleEccentricity !== undefined) {
      const eTrim = patch.angleEccentricity.trim();
      if (!SAFE_POSITIVE_NUM_RE.test(eTrim) || !(parseFloat(eTrim) > 0)) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: `Недопустимый коэффициент angle eccentricity «${patch.angleEccentricity}».`,
        };
      }
      options.push(['angle eccentricity', eTrim]);
    }
    if (patch.strokeColor !== undefined) {
      const cTrim = patch.strokeColor.trim();
      if (!cTrim || /[,[\]{};%\r\n]/.test(cTrim)) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: `Недопустимое значение draw=«${patch.strokeColor}».`,
        };
      }
      options.push(['draw', cTrim]);
    }
    if (patch.fillColor !== undefined) {
      const fTrim = patch.fillColor.trim();
      if (!fTrim || /[,[\]{};%\r\n]/.test(fTrim)) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: `Недопустимое значение fill=«${patch.fillColor}».`,
        };
      }
      options.push(['fill', fTrim]);
    }
    const nextQuote =
      patch.angleQuoteLabel !== undefined ? patch.angleQuoteLabel : patch.labelLatex;
    if (nextQuote !== undefined) {
      if (/["\r\n]/.test(nextQuote) || !isBalancedOptionValue(nextQuote)) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: 'Подпись угла содержит кавычки ", неэкранированный %, несбалансированные скобки или перевод строк.',
        };
      }
      options.push([null, nextQuote]);
    }

    for (const [key, value] of options) {
      const updated = upsertPicOption(optsContent, key, value);
      if (updated === undefined) {
        return { ok: false, nextSource: source, summaryRu: 'У параметра угла нет однозначного диапазона правки.' };
      }
      optsContent = updated;
    }

    nextCmd = original;
    if (pic.optsOpenBracket >= 0) {
      nextCmd =
        nextCmd.slice(0, pic.optsOpenBracket + 1) +
        optsContent +
        nextCmd.slice(pic.optsCloseBracket);
    } else if (optsContent.trim() !== '') {
      nextCmd = nextCmd.replace(/^\\pic\b/, `\\pic[${optsContent.trim()}]`);
    }

    // Safety invariant: symbolic triple `{angle=<A>--<B>--<C>}` must NEVER change
    if (!nextCmd.includes(originalTripleBlock)) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Отклонён патч: нарушена неизменность символической тройки вершин угла.',
      };
    }

    const res = applyCheckedSourcePatch(source, {
      startOffset: start,
      endOffset: end,
      replacement: nextCmd,
      expectedText: original,
      lineEndingPolicy: 'exact',
      descriptionRu: 'Обновлены параметры \\pic {angle}',
    });
    return {
      ok: res.ok,
      nextSource: res.nextSource,
      summaryRu: 'Обновлены параметры угла \\pic (тройка вершин сохранена)',
      inversePatch: res.inversePatch,
      beforeDigest: res.beforeDigest,
      afterDigest: res.afterDigest,
    };
  }

  if (obj.kind === 'clean-arrow' && (patch.arrowTip || patch.arrowLength || patch.arrowWidth)) {
    const nextTip: ArrowTipKind =
      patch.arrowTip ??
      (obj.props?.arrowTip === 'Latex' ? 'Latex' : 'Stealth');
    const nextLen = patch.arrowLength?.trim() || obj.props?.arrowLength || '4pt';
    const nextWid = patch.arrowWidth?.trim() || obj.props?.arrowWidth || '2.5pt';
    const res = patchArrowTipGeometryInSource(
      source,
      obj.startLine,
      nextTip,
      nextLen,
      nextWid,
      undefined,
      { upgradeBareTip: true }
    );
    return {
      ok: res.ok,
      nextSource: res.nextSource,
      summaryRu: res.ok
        ? `Обновлён наконечник ${nextTip}[length=${nextLen},width=${nextWid}]`
        : (res.errorRu ?? 'Не удалось обновить наконечник стрелки.'),
      inversePatch: res.inversePatch,
      beforeDigest: res.beforeDigest,
      afterDigest: res.afterDigest,
    };
  }

  if (obj.kind === 'tikz-intersections') {
    const ix = parseIntersectionsFromCommand(nextCmd);
    if (!ix) {
      return { ok: false, nextSource: source, summaryRu: 'Не удалось разобрать name intersections={...}.' };
    }
    let inner = nextCmd.slice(ix.openBraceIdx + 1, ix.closeBraceIdx);
    const nextA = patch.ofA !== undefined ? patch.ofA.trim() : ix.ofA;
    const nextB = patch.ofB !== undefined ? patch.ofB.trim() : ix.ofB;
    if (patch.ofA !== undefined || patch.ofB !== undefined) {
      if (!nextA || !nextB || !isSafeNamedPathId(nextA) || !isSafeNamedPathId(nextB)) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: 'Недопустимые имена путей для name intersections={of=... and ...}.',
        };
      }
      inner = upsertKeyInOptionList(inner, 'of', `${nextA} and ${nextB}`);
    }
    if (patch.byNames !== undefined) {
      const byTrim = patch.byNames.trim();
      if (byTrim === '') {
        inner = removeKeyFromOptionList(inner, 'by');
      } else {
        if (!isBalancedOptionValue(byTrim)) {
          return { ok: false, nextSource: source, summaryRu: 'Недопустимое значение by={...}.' };
        }
        const wrapped = byTrim.includes(',') && !isSingleOuterBalancedBraces(byTrim) ? `{${byTrim}}` : byTrim;
        inner = upsertKeyInOptionList(inner, 'by', wrapped);
      }
    }
    if (patch.intersectionPrefix !== undefined) {
      const pTrim = patch.intersectionPrefix.trim();
      if (pTrim === '') {
        inner = removeKeyFromOptionList(inner, 'name');
      } else if (!isSafeNamedPathId(pTrim)) {
        return { ok: false, nextSource: source, summaryRu: `Недопустимый префикс name=«${pTrim}».` };
      } else {
        inner = upsertKeyInOptionList(inner, 'name', pTrim);
      }
    }
    nextCmd = nextCmd.slice(0, ix.openBraceIdx + 1) + inner + nextCmd.slice(ix.closeBraceIdx);
    const line = origLine.slice(0, span.start) + nextCmd + origLine.slice(span.end);
    const res = applyCheckedLineRangePatch(source, obj.startLine, obj.startLine, [line], 'Обновлены параметры пересечения путей');
    return {
      ok: res.ok,
      nextSource: res.nextSource,
      summaryRu: 'Обновлены ссылки name intersections (расчёт остаётся в TeX-движке)',
      inversePatch: res.inversePatch,
      beforeDigest: res.beforeDigest,
      afterDigest: res.afterDigest,
    };
  }

  if (obj.kind === 'tikz-dimline') {
    const dm = parseDimlineFromCommand(nextCmd);
    if (!dm) {
      return { ok: false, nextSource: source, summaryRu: 'Не удалось разобрать команду \\dimline.' };
    }
    const nextLbl = patch.dimLabel !== undefined ? patch.dimLabel : patch.labelLatex;
    if (nextLbl !== undefined && !isBalancedOptionValue(nextLbl)) {
      return { ok: false, nextSource: source, summaryRu: 'Подпись размерной линии содержит %, перевод строки или несбалансированные скобки.' };
    }
    let optsContent =
      dm.optsOpenBracket >= 0 ? nextCmd.slice(dm.optsOpenBracket + 1, dm.optsCloseBracket) : '';
    if (patch.dimExtensionStart !== undefined) {
      const sTrim = patch.dimExtensionStart.trim();
      if (sTrim === '') optsContent = removeKeyFromOptionList(optsContent, 'extension start length');
      else if (!SAFE_ARROW_DIM_RE.test(sTrim)) return { ok: false, nextSource: source, summaryRu: `Недопустимая длина выносной линии «${sTrim}».` };
      else optsContent = upsertKeyInOptionList(optsContent, 'extension start length', sTrim);
    }
    if (patch.dimExtensionEnd !== undefined) {
      const eTrim = patch.dimExtensionEnd.trim();
      if (eTrim === '') optsContent = removeKeyFromOptionList(optsContent, 'extension end length');
      else if (!SAFE_ARROW_DIM_RE.test(eTrim)) return { ok: false, nextSource: source, summaryRu: `Недопустимая длина выносной линии «${eTrim}».` };
      else optsContent = upsertKeyInOptionList(optsContent, 'extension end length', eTrim);
    }
    if (nextLbl !== undefined) {
      nextCmd = nextCmd.slice(0, dm.labelOpenBrace + 1) + nextLbl + nextCmd.slice(dm.labelCloseBrace);
    }
    if (dm.optsOpenBracket >= 0) {
      nextCmd = nextCmd.slice(0, dm.optsOpenBracket + 1) + optsContent + nextCmd.slice(dm.optsCloseBracket);
    } else if (optsContent.trim() !== '') {
      nextCmd = nextCmd.replace(/^\\dimline\b/, `\\dimline[${optsContent.trim()}]`);
    }
    const line = origLine.slice(0, span.start) + nextCmd + origLine.slice(span.end);
    const res = applyCheckedLineRangePatch(source, obj.startLine, obj.startLine, [line], 'Обновлена размерная линия \\dimline');
    return {
      ok: res.ok,
      nextSource: res.nextSource,
      summaryRu: 'Обновлены параметры размерной линии \\dimline',
      inversePatch: res.inversePatch,
      beforeDigest: res.beforeDigest,
      afterDigest: res.afterDigest,
    };
  }

  if (obj.kind === 'circuit-bipole') {
    const nextKind = patch.circuitKind ?? obj.circuitKind ?? 'R';
    const nextLbl = patch.labelLatex ?? obj.labelLatex ?? `$${nextKind}$`;
    const bipoleRe =
      /to\s*\[\s*(?:R|C|L|V|I|Do|D\*|lamp|american resistor|european resistor)[^\]]*\]/;
    if (!bipoleRe.test(nextCmd)) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Не удалось обновить параметры двухполюсника.',
      };
    }
    nextCmd = nextCmd.replace(
      bipoleRe,
      () => `to[${nextKind}, l=${nextLbl}${nextKind === 'V' || nextKind === 'Do' ? '' : ', *-*'}]`
    );
  } else if (obj.kind === 'automata-state') {
    const init = patch.stateInitial ?? obj.stateInitial ?? false;
    const acc = patch.stateAccepting ?? obj.stateAccepting ?? false;
    const flags = ['state', ...(init ? ['initial'] : []), ...(acc ? ['accepting'] : [])].join(', ');
    const nodeOptRe = /\\node\s*\[[^\]]*\]/;
    if (!nodeOptRe.test(nextCmd)) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Не удалось обновить опции состояния автомата.',
      };
    }
    nextCmd = nextCmd.replace(nodeOptRe, () => `\\node[${flags}]`);
    if (patch.labelLatex !== undefined) {
      const updated = replaceTrailingBracedLabel(nextCmd, patch.labelLatex);
      if (updated === null) {
        return {
          ok: false,
          nextSource: source,
          summaryRu: 'Не удалось обновить подпись состояния автомата.',
        };
      }
      nextCmd = updated;
    }
  } else if (obj.kind === 'chemfig-molecule' && patch.chemFormula !== undefined) {
    const updated = replaceChemfigFormula(nextCmd, patch.chemFormula);
    if (updated === null) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Не удалось обновить формулу \\chemfig.',
      };
    }
    nextCmd = updated;
  } else if (patch.labelLatex !== undefined) {
    const updated = replaceTrailingBracedLabel(nextCmd, patch.labelLatex);
    if (updated === null) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Не удалось обновить подпись объекта.',
      };
    }
    nextCmd = updated;
  }

  const line = origLine.slice(0, span.start) + nextCmd + origLine.slice(span.end);
  const res = applyCheckedLineRangePatch(
    source,
    obj.startLine,
    obj.startLine,
    [line],
    `Обновлён объект ${obj.packageOwner}`
  );
  return {
    ok: res.ok,
    nextSource: res.nextSource,
    summaryRu: `Обновлены свойства объекта ${obj.packageOwner}`,
    inversePatch: res.inversePatch,
    beforeDigest: res.beforeDigest,
    afterDigest: res.afterDigest,
  };
}

export function deletePackageObjectFromSource(
  source: string,
  objectId: string
): { ok: boolean; nextSource: string; summaryRu: string } {
  const objs = parseScenePackageObjects(source);
  const obj = objs.find((o) => o.objectId === objectId);
  if (!obj) {
    return { ok: false, nextSource: source, summaryRu: 'Объект не найден.' };
  }
  if (obj.commandSpan) {
    if (obj.kind === 'tikz-intersections') {
      return { ok: false, nextSource: source, summaryRu: 'Удалите связанные ссылки и пересечение в исходнике.' };
    }
    const res = applyCheckedSourcePatch(source, {
      startOffset: obj.commandSpan.start,
      endOffset: obj.commandSpan.end,
      expectedText: obj.rawSnippet,
      replacement: '',
      descriptionRu: 'Удалена команда \\pic {angle}',
    });
    return { ok: res.ok, nextSource: res.nextSource, summaryRu: res.errorRu ?? res.descriptionRu };
  }
  if (obj.kind !== 'pgfplots-axis' && obj.startLine === obj.endLine) {
    const lines = source.split(/\r?\n/);
    const origLine = lines[obj.startLine - 1];
    const spanInfo = resolveObjectCommandSpan(origLine, obj.objectId, obj.startLine);
    if (!spanInfo) {
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Не удалось точно сопоставить команду объекта в строке.',
      };
    }
    const { spans, cmdIdx } = spanInfo;
    if (spans.length > 1) {
      const nextLine =
        cmdIdx === 0
          ? origLine.slice(0, spans[0].start) + origLine.slice(spans[1].start)
          : origLine.slice(0, spans[cmdIdx - 1].end) + origLine.slice(spans[cmdIdx].end);
      const res = applyCheckedLineRangePatch(
        source,
        obj.startLine,
        obj.startLine,
        [nextLine],
        `Удалён объект ${obj.packageOwner}`
      );
      return {
        ok: res.ok,
        nextSource: res.nextSource,
        summaryRu: `Удалена команда объекта ${obj.packageOwner} (строка ${obj.startLine})`,
      };
    }
  }
  const res = applyCheckedLineRangePatch(
    source,
    obj.startLine,
    obj.endLine,
    [],
    `Удалён объект ${obj.packageOwner}`
  );
  return {
    ok: res.ok,
    nextSource: res.nextSource,
    summaryRu: `Удалён объект ${obj.packageOwner} (строки ${obj.startLine}..${obj.endLine})`,
  };
}

// ============================================================================
// MOD-15: Figure Structure Explorer (`scope`, `pgfonlayer`, `axis`, nodes, objects)
// ============================================================================

export interface FigureExplorerItem {
  id: string;
  kind: 'container' | 'package-object' | 'n1-primitive' | 'cst-statement';
  titleRu: string;
  packageBadge: string;
  lineNumber: number;
  depth: number;
  n1PrimitiveId?: number;
  packageObjectId?: string;
  cstStatementId?: string;
}

export function buildFigureStructureTree(
  source: string,
  ownedPrimitives: OwnedPrimitive[],
  packageObjects: RecognizedPackageObject[]
): FigureExplorerItem[] {
  const items: FigureExplorerItem[] = [];
  const lines = source.split(/\r?\n/);
  const byLineN1 = new Map<number, OwnedPrimitive>();
  for (const p of ownedPrimitives) byLineN1.set(p.lineNumber, p);
  const byLinePkg = new Map<number, RecognizedPackageObject[]>();
  for (const po of packageObjects) {
    const existing = byLinePkg.get(po.startLine);
    if (existing) existing.push(po);
    else byLinePkg.set(po.startLine, [po]);
  }

  let depth = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    const ln = idx + 1;
    const clean = stripInlineTexComment(lines[idx]);

    const beginScope = /^\\begin\{(tikzpicture|scope|pgfonlayer)\}(?:\{([^}]*)\})?(?:\[([^\]]*)\])?/.exec(
      clean
    );
    if (beginScope) {
      const env = beginScope[1];
      const arg = beginScope[2] || beginScope[3] || '';
      items.push({
        id: `env-${ln}`,
        kind: 'container',
        titleRu: arg ? `${env} [${arg.slice(0, 22)}]` : env,
        packageBadge: 'env',
        lineNumber: ln,
        depth,
      });
      depth++;
      continue;
    }

    if (/^\\end\{(tikzpicture|scope|pgfonlayer)\}/.test(clean)) {
      depth = Math.max(0, depth - 1);
      continue;
    }

    const pkgObjs = byLinePkg.get(ln);
    if (pkgObjs && pkgObjs.length > 0) {
      for (const pkgObj of pkgObjs) {
        items.push({
          id: pkgObj.objectId,
          kind: 'package-object',
          titleRu:
            pkgObj.kind === 'pgfplots-axis'
              ? `Оси ${pkgObj.axisEnv} (${pkgObj.axisSeries?.length ?? 0} сер.)`
              : pkgObj.kind === 'circuit-bipole'
                ? `Цепь ${pkgObj.circuitKind}: ${pkgObj.labelLatex ?? ''}`
                : pkgObj.kind === 'automata-state'
                  ? `Состояние ${pkgObj.nodeName}: ${pkgObj.labelLatex ?? ''}`
                  : pkgObj.kind === 'automata-edge'
                    ? `Переход ${pkgObj.fromStateId}→${pkgObj.toStateId}`
                    : pkgObj.kind === 'pgfplots-fillbetween'
                      ? `Заливка ${pkgObj.props?.ofA ?? '?'}–${pkgObj.props?.ofB ?? '?'}`
                      : pkgObj.kind === 'tikz-pic-angle'
                        ? `Угол ${pkgObj.props?.vA ?? ''}–${pkgObj.props?.vB ?? ''}–${pkgObj.props?.vC ?? ''}`
                        : pkgObj.kind === 'tikz-intersections'
                          ? `Пересечение ${pkgObj.props?.ofA ?? '?'}∩${pkgObj.props?.ofB ?? '?'}`
                          : pkgObj.kind === 'tikz-dimline'
                            ? `Размер ${pkgObj.props?.dimLabel ?? ''}`.trim()
                            : pkgObj.kind === 'chemfig-molecule'
                          ? `Молекула ${pkgObj.chemFormula ?? ''}`
                          : `${pkgObj.kind} ${pkgObj.labelLatex ?? ''}`.trim(),
          packageBadge: pkgObj.packageOwner,
          lineNumber: ln,
          depth,
          packageObjectId: pkgObj.objectId,
        });
      }
      continue;
    }

    const n1 = byLineN1.get(ln);
    if (n1) {
      const nameHint = n1.values.node_id ? ` (${n1.values.node_id})` : '';
      items.push({
        id: `n1-${n1.id}`,
        kind: 'n1-primitive',
        titleRu: `#${n1.id} ${n1.tool}${nameHint}`,
        packageBadge: 'tikz·n1',
        lineNumber: ln,
        depth,
        n1PrimitiveId: n1.id,
      });
    }
  }

  return items;
}

// ============================================================================
// MOD-12: Local Data Dependencies `.dat/.csv/.tsv` & `.fls` Containment Audit
// ============================================================================

export interface DataDependencyAuditEntry {
  path: string;
  lineNumber: number;
  command: string;
  isRelativeSafe: boolean;
  isDeclaredInProject: boolean;
  conditional?: true;
  violationRu?: string;
}

interface DataDependencySourceRange {
  start: number;
  end: number;
}

const LITERAL_TEX_CONDITIONALS = new Set([
  '\\if', '\\ifcat', '\\ifnum', '\\ifdim', '\\ifodd', '\\ifvmode', '\\ifhmode', '\\ifmmode',
  '\\ifinner', '\\ifvoid', '\\ifhbox', '\\ifvbox', '\\ifx', '\\ifeof', '\\iftrue', '\\iffalse',
  '\\ifcase', '\\ifdefined', '\\ifcsname', '\\iffontchar',
]);

function literalTexConditionalRanges(
  source: string,
  opaqueRanges: readonly DataDependencySourceRange[],
  includeUnclosed = false
) {
  const ranges: DataDependencySourceRange[] = [];
  const opens: number[] = [];
  let opaqueIndex = 0;
  const limit = source.length;
  let pos = 0;
  while (pos < limit) {
    pos = skipWsAndComments(source, pos, limit);
    if (pos >= limit) break;
    while (opaqueIndex < opaqueRanges.length && opaqueRanges[opaqueIndex].end <= pos) opaqueIndex++;
    const opaque = opaqueRanges[opaqueIndex];
    if (opaque && opaque.start <= pos) {
      pos = opaque.end;
      continue;
    }
    if (source[pos] !== '\\') {
      pos++;
      continue;
    }
    const verbEnd = trySkipVerb(source, pos, limit);
    if (verbEnd !== -1) {
      pos = verbEnd;
      continue;
    }
    const verbatim = trySkipVerbatimEnv(source, pos, limit);
    if (verbatim) {
      pos = verbatim.end;
      continue;
    }
    const word = readControlWord(source, pos, limit);
    if (!word) {
      pos += 2;
      continue;
    }

    if (LITERAL_TEX_CONDITIONALS.has(word.name)) {
      opens.push(pos);
    } else if (word.name === '\\fi') {
      const start = opens.pop();
      if (start !== undefined && opens.length === 0) ranges.push({ start, end: word.end });
    }
    // Both \or and \else stay inside the outer interval. This is a lexical
    // boundary only. For token comparisons, do not count operands as new opens.
    const operands = word.name === '\\ifdefined' ? 1 :
      (word.name === '\\ifx' || word.name === '\\if' || word.name === '\\ifcat') ? 2 : 0;
    pos = word.end;
    for (let i = 0; i < operands; i++) {
      pos = skipWsAndComments(source, pos, limit);
      pos = readControlWord(source, pos, limit)?.end ?? Math.min(limit, pos + (source[pos] === '\\' ? 2 : 1));
    }
  }
  if (includeUnclosed && opens.length > 0) ranges.push({ start: opens[0], end: limit });
  return ranges;
}

function opaqueDataDependencyRanges(source: string) {
  if (!/\\(?:if[A-Za-z]*|[egx]?def|(?:new|renew|provide)command|input|include|savebox|lrbox|sbox|usebox|foreach)(?![A-Za-z])/.test(source)) return [];
  const cst = parseTikzCst(source);
  const ranges: DataDependencySourceRange[] = cst.preamble
    .filter((item) => item.kind === 'command-def')
    .map((item) => item.span);
  const visit = (statements: readonly TikzStatement[]) => {
    for (const statement of statements) {
      if (LITERAL_TEX_CONDITIONALS.has(statement.head)) continue;
      if (statement.reason === 'conditional' || statement.reason === 'macro-or-input'
        || (statement.decidability !== 'class-a' && statement.head.startsWith('\\if'))) {
        ranges.push(statement.span);
      } else if (statement.children.length > 0) {
        visit(statement.children);
      }
    }
  };
  for (const picture of cst.pictures) visit(picture.statements);
  ranges.sort((a, b) => a.start - b.start);
  if (!source.includes('\\fi')) return ranges;
  const allRanges = [...ranges, ...literalTexConditionalRanges(source, ranges)]
    .sort((a, b) => a.start - b.start);
  const merged: DataDependencySourceRange[] = [];
  for (const range of allRanges) {
    const previous = merged.at(-1);
    if (previous && range.start < previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push({ start: range.start, end: range.end });
  }
  return merged;
}

export function inspectDataFileDependencies(
  source: string,
  declaredFiles: string[] = []
): DataDependencyAuditEntry[] {
  const entries: DataDependencyAuditEntry[] = [];
  const lines = source.split(/\r?\n/);
  const declaredSet = new Set(declaredFiles.map((f) => f.trim()));
  const seen = new Set<string>();
  let opaqueRanges: ReturnType<typeof opaqueDataDependencyRanges> | undefined;
  let lineStarts: number[] | undefined;

  const pushEntry = (rawPath: string, lineNumber: number, column: number, cmdPreview: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.includes('\\\\') || trimmed.includes(' ')) return;
    opaqueRanges ??= opaqueDataDependencyRanges(source);
    lineStarts ??= computeLineStarts(source);
    const offset = lineStarts[lineNumber - 1] + column;
    // Outer opaque CST statements own the entire source range of each branch.
    let first = 0;
    let last = opaqueRanges.length;
    while (first < last) {
      const mid = Math.floor((first + last) / 2);
      if (opaqueRanges[mid].end <= offset) first = mid + 1;
      else last = mid;
    }
    const range = opaqueRanges[first];
    const conditional = range !== undefined && range.start <= offset;
    const key = `${trimmed}@${lineNumber}@${conditional}`;
    if (seen.has(key)) return;
    seen.add(key);
    const hasControl = /[\x00-\x1f\x7f]/.test(trimmed);
    const hasTraversal =
      hasControl ||
      trimmed.split(/[\\/]/).includes('..') ||
      trimmed.startsWith('/') ||
      trimmed.startsWith('\\') ||
      /^[a-zA-Z]:/.test(trimmed);
    entries.push({
      path: trimmed,
      lineNumber,
      command: cmdPreview.slice(0, 42),
      isRelativeSafe: !hasTraversal,
      isDeclaredInProject: declaredSet.has(trimmed),
      ...(conditional ? { conditional: true } : {}),
      violationRu: hasTraversal
        ? 'Нарушение SC-DATA-004: запрещены абсолютные пути, управляющие символы и выход `..` за каталог фигуры.'
        : undefined,
    });
  };

  // 1. Multiline \addplot ... table[...]{path} statements
  const tableArgRe = /\btable\b(?:\s*\[[^\]]*\])?\s*\{\s*([^}\s]+)\s*\}/g;
  for (const { startLineOffset, startColumn, statement } of collectMultilineAddplotStatements(lines)) {
    tableArgRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = tableArgRe.exec(statement)) !== null) {
      pushEntry(m[1], startLineOffset + 1, startColumn, statement);
    }
  }

  // 2. \pgfplotstableread[...]{path} (single-line or path on next line)
  const readRe = /\\pgfplotstableread(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/g;
  for (let i = 0; i < lines.length; i++) {
    const clean = stripInlineTexComment(lines[i]);
    if (!clean.includes('\\pgfplotstableread')) continue;
    let window = clean;
    readRe.lastIndex = 0;
    if (!readRe.test(window) && i + 1 < lines.length) {
      window = `${clean} ${stripInlineTexComment(lines[i + 1])}`;
    }
    readRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = readRe.exec(window)) !== null) {
      if (m.index >= clean.length) break;
      const column = lines[i].length - lines[i].trimStart().length + m.index;
      pushEntry(m[1], i + 1, column, m[0]);
    }
  }

  return entries;
}

// ============================================================================
// Wave 2A: SC-PLOT-006 (\addplot literal options), SC-MATH-002/003 (\pgfmathdeclarefunction),
// and SC-MATH-004 (\foreach simple range bounds without unrolling).
// ============================================================================

export interface AxisSeriesLiteralItem {
  seriesIndex: number;
  lineNumber: number; // 1-based start line
  domain?: string;
  samples?: string;
  lineWidth?: string;
  color?: string;
  mark?: string;
  formulaPreview: string;
}

export function patchAffineIntersectionInputInSource(
  source: string, objectId: string, expectedValue: string, input: string, expectedDigest: string,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите пересечение заново, чтобы проверить ревизию исходника.');
  const replacement = input.trim();
  if (!isAffineIntersectionLiteral(replacement)) return fail('Введите числовой свободный член формулы.');
  const object = parseScenePackageObjects(source)
    .find((candidate) => candidate.objectId === objectId && candidate.kind === 'tikz-intersections');
  const literal = object?.props?.intersectionInput;
  if (!literal || literal.value !== expectedValue || !object.commandSpan) return fail('Литерал родительской кривой изменился.');
  const result = applyCheckedSourcePatch(source, {
    startOffset: literal.start,
    endOffset: literal.start + literal.value.length,
    expectedText: expectedValue,
    replacement,
    lineEndingPolicy: 'exact',
    descriptionRu: 'Правка свободного члена родительской кривой пересечения',
  }, expectedDigest);
  if (result.ok) {
    const updatedStart = object.commandSpan.start + replacement.length - literal.value.length;
    const updated = parseScenePackageObjects(result.nextSource)
      .find((candidate) => candidate.kind === 'tikz-intersections' && candidate.commandSpan?.start === updatedStart);
    if (updated?.props?.intersectionInput?.value !== replacement) {
      return fail('Пересечение должно оставаться внутри диапазона обеих кривых.');
    }
  }
  return result;
}

const SERIES_HEAD_RE = /^\\addplot3?\+?(?![A-Za-z0-9@])/;

function activeAxisPlotStatements(source: string, axisStartLine: number, blockLines: string[]) {
  const starts = computeLineStarts(source);
  const firstLine = blockLines[0];
  const axisStart = starts[axisStartLine - 1] + firstLine.length - firstLine.trimStart().length;
  const { statements, addplotRedefinedAt } = parseActivePackageCst(source);
  const axis = statements.get(axisStart);
  const plots = new Map<number, TikzStatement>();
  if (axis?.kind !== 'axis') return plots;
  const legacy = collectMultilineAddplotStatements(blockLines);
  const legacyIndices = new Map(legacy.map((plot, index) =>
    [starts[axisStartLine - 1 + plot.startLineOffset] + plot.startColumn, index]));
  let nextIndex = legacy.length;
  for (const statement of axis.children) {
    if (statement.decidability !== 'class-a' || statement.span.start >= addplotRedefinedAt ||
        (statement.head !== '\\addplot' && statement.head !== '\\addplot3')) continue;
    const text = maskCommentsPreservingOffsets(source.slice(statement.span.start, statement.span.end));
    if (!SERIES_HEAD_RE.test(text) || /\bfill\s+between\s*\[/.test(text)) continue;
    // Keep indices used by existing callers when the line scan found the same
    // owner. CST can also recover a direct plot missed after an opaque fragment.
    const index = legacyIndices.get(statement.span.start) ?? nextIndex++;
    plots.set(index, statement);
  }
  return plots;
}

function normalizedSeriesKey(keyName: string): string {
  return keyName.replace(/^\/pgfplots\//, '').replace(/\s+/g, ' ');
}

export function scanAxisSeriesLiterals(
  source: string,
  axisObjectId: string
): AxisSeriesLiteralItem[] {
  const objs = parseScenePackageObjects(source);
  const axisObj = objs.find((o) => o.objectId === axisObjectId && o.kind === 'pgfplots-axis');
  if (!axisObj) return [];
  const lines = source.split(/\r?\n/);
  const blockLines = lines.slice(axisObj.startLine - 1, axisObj.endLine);
  const active = activeAxisPlotStatements(source, axisObj.startLine, blockLines);
  const items: AxisSeriesLiteralItem[] = [];
  for (const [seriesIndex, plot] of active) {
    const statement = maskCommentsPreservingOffsets(source.slice(plot.span.start, plot.span.end));
    const head = SERIES_HEAD_RE.exec(statement);
    if (!head) continue;
    let pos = head[0].length;
    while (pos < statement.length && /\s/.test(statement[pos])) pos++;
    let opts = '';
    if (statement[pos] === '[') {
      const br = extractBalancedBrackets(statement, pos);
      if (br) {
        opts = br.content;
        pos = br.endIdx + 1;
      }
    }
    const bareColor = splitTopLevelCsv(opts)
      .map((p) => p.trim())
      .find((p) => /^[a-zA-Z]+(?:![a-zA-Z0-9!]+)?$/.test(p) && !/^(smooth|thick|thin|semithick|dashed|dotted|solid|forget)$/.test(p));
    const options = parsePgfKeysAst(opts);
    const optionValue = (key: string) => {
      const entries = options.filter((entry) => normalizedSeriesKey(entry.keyName) === key);
      return entries.length === 1 && !entries[0].handler ? entries[0].valueRaw : undefined;
    };
    items.push({
      seriesIndex,
      lineNumber: plot.span.lineStart,
      domain: optionValue('domain'),
      samples: optionValue('samples'),
      lineWidth: optionValue('line width'),
      color: optionValue('color') ?? bareColor,
      mark: optionValue('mark'),
      formulaPreview: statement.slice(pos).replace(/\s+/g, ' ').trim().slice(0, 48),
    });
  }
  return items;
}

export function patchAxisSeriesLiteralInSource(
  source: string,
  axisObjectId: string,
  seriesIndex: number,
  patch: { domain?: string; samples?: string; lineWidth?: string; color?: string; mark?: string },
  expectedDigest?: string
): {
  ok: boolean;
  nextSource: string;
  inversePatch?: SourcePatchSpan;
  beforeDigest?: string;
  afterDigest?: string;
  errorRu?: string;
} {
  const objs = parseScenePackageObjects(source);
  const axisObj = objs.find((o) => o.objectId === axisObjectId && o.kind === 'pgfplots-axis');
  if (!axisObj) return { ok: false, nextSource: source, errorRu: 'Окружение axis не найдено.' };
  const lines = source.split(/\r?\n/);
  const blockLines = lines.slice(axisObj.startLine - 1, axisObj.endLine);
  const target = activeAxisPlotStatements(source, axisObj.startLine, blockLines).get(seriesIndex);
  if (!target) return { ok: false, nextSource: source, errorRu: 'Прямая серия \\addplot в оси не найдена.' };
  const { start, end } = target.span;
  const rawSlice = source.slice(start, end);
  const maskedSlice = maskCommentsPreservingOffsets(rawSlice);
  const head = SERIES_HEAD_RE.exec(maskedSlice);
  if (!head || /\bfill\s+between\s*\[/.test(maskedSlice)) {
    return { ok: false, nextSource: source, errorRu: 'Редактируемая команда \\addplot не сопоставлена.' };
  }

  const headEnd = head[0].length;
  let optPos = headEnd;
  while (optPos < maskedSlice.length && /\s/.test(maskedSlice[optPos])) optPos++;
  const hasBrackets = maskedSlice[optPos] === '[';
  const br = hasBrackets ? extractBalancedBrackets(maskedSlice, optPos) : null;
  if (hasBrackets && !br) return { ok: false, nextSource: source, errorRu: 'Несбалансированные скобки в \\addplot[...].' };

  let opts = br ? rawSlice.slice(optPos, br.endIdx + 1) : '[]';
  const comments = (text: string) => text.split(/\r?\n/)
    .map((line) => splitInlineTexCommentRaw(line).comment)
    .filter(Boolean)
    .join('\n');
  const updateOpt = (key: string, value: string): string | null => {
    const entries = parsePgfKeysAst(opts.slice(1, -1));
    const matches = entries.filter((entry) => normalizedSeriesKey(entry.keyName) === key);
    if (matches.length > 1 || matches[0]?.handler || entries.some(({ keyRaw }) => keyRaw.endsWith('/.cd'))) {
      return `Параметр «${key}» задан неоднозначно.`;
    }
    const next = patchPgfKeyInBracket(opts, matches[0]?.keyRaw ?? key, value || null);
    if (comments(next) !== comments(opts)) return `Правка «${key}» затрагивает комментарий.`;
    opts = next;
    return null;
  };
  const validateOpt = (val: string, label: string): string | null => {
    if (!isBalancedOptionValue(val) || /[,[\]]/.test(val)) {
      return `Недопустимое значение ${label}=«${val}».`;
    }
    return null;
  };
  if (patch.domain !== undefined) {
    const d = patch.domain.trim();
    const err = (d && validateOpt(d, 'domain')) || updateOpt('domain', d);
    if (err) return { ok: false, nextSource: source, errorRu: err };
  }
  if (patch.samples !== undefined) {
    const s = patch.samples.trim();
    if (s && (!/^\d+$/.test(s) || Number(s) < 2 || Number(s) > 10000)) {
      return { ok: false, nextSource: source, errorRu: 'samples должен быть целым числом 2..10000.' };
    }
    const err = updateOpt('samples', s);
    if (err) return { ok: false, nextSource: source, errorRu: err };
  }
  if (patch.lineWidth !== undefined) {
    const lw = patch.lineWidth.trim();
    if (lw && (!SAFE_ARROW_DIM_RE.test(lw) || !(parseFloat(lw) > 0))) {
      return { ok: false, nextSource: source, errorRu: `Недопустимая толщина line width=«${lw}».` };
    }
    const err = updateOpt('line width', lw);
    if (err) return { ok: false, nextSource: source, errorRu: err };
  }
  if (patch.color !== undefined) {
    const col = patch.color.trim();
    const err = (col && validateOpt(col, 'color')) || updateOpt('color', col);
    if (err) return { ok: false, nextSource: source, errorRu: err };
  }
  if (patch.mark !== undefined) {
    const mk = patch.mark.trim();
    const err = (mk && validateOpt(mk, 'mark')) || updateOpt('mark', mk);
    if (err) return { ok: false, nextSource: source, errorRu: err };
  }

  if (expectedDigest && computeSourceDigest(source) !== expectedDigest) {
    return {
      ok: false,
      nextSource: source,
      errorRu: 'Устаревший дайджест исходника при обновлении серии \\addplot.',
    };
  }
  const optionStart = br ? optPos : headEnd;
  const optionEnd = br ? br.endIdx + 1 : headEnd;
  const res = applyCheckedSourcePatch(source, {
    startOffset: start + optionStart,
    endOffset: start + optionEnd,
    expectedText: rawSlice.slice(optionStart, optionEnd),
    replacement: !br && opts === '[]' ? '' : opts,
    descriptionRu: `Обновлены параметры серии \\addplot #${seriesIndex + 1}`,
    lineEndingPolicy: 'exact',
  });
  return {
    ok: res.ok,
    nextSource: res.nextSource,
    inversePatch: res.inversePatch,
    beforeDigest: res.beforeDigest,
    afterDigest: res.afterDigest,
    errorRu: res.errorRu,
  };
}

export interface DeclaredPgfMathFunction {
  name: string;
  arity: number;
  lineNumber: number;
  bodyPreview: string;
}

export interface DeclaredFunctionCallArg {
  index: number;
  raw: string;
  startOffset: number;
  endOffset: number;
  isNumericLiteral: boolean;
}

export interface DeclaredFunctionCall {
  callIndex: number;
  fnName: string;
  lineNumber: number;
  args: DeclaredFunctionCallArg[];
}

const NUMERIC_LITERAL_RE = /^[+-]?\d+(?:\.\d+)?$/;

export function scanDeclaredPgfMathFunctions(source: string): DeclaredPgfMathFunction[] {
  const masked = maskCommentsPreservingOffsets(source);
  const starts = computeLineStarts(source);
  const out: DeclaredPgfMathFunction[] = [];
  const re = /\\pgfmathdeclarefunction\s*\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\s*\{\s*(\d+)\s*\}\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    const br = extractBalancedBraces(masked, openIdx);
    if (!br) continue;
    out.push({
      name: m[1],
      arity: Number.parseInt(m[2], 10),
      lineNumber: offsetToLine1(starts, m.index),
      bodyPreview: source.slice(openIdx + 1, br.endIdx).replace(/\s+/g, ' ').trim().slice(0, 64),
    });
  }
  return out;
}

export function scanDeclaredFunctionCalls(
  source: string,
  fnName: string,
  arity: number
): DeclaredFunctionCall[] {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(fnName) || arity < 1) return [];
  const masked = maskCommentsPreservingOffsets(source);
  const starts = computeLineStarts(source);
  const escaped = fnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const callRe = new RegExp(`(?<![A-Za-z0-9_\\\\])${escaped}\\s*\\(`, 'g');
  const calls: DeclaredFunctionCall[] = [];
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(masked)) !== null) {
    const openIdx = m.index + m[0].length - 1;
    let depth = 0;
    let closeIdx = -1;
    const args: DeclaredFunctionCallArg[] = [];
    let argStart = openIdx + 1;
    for (let i = openIdx; i < masked.length; i++) {
      const ch = masked[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          args.push({
            index: args.length,
            raw: source.slice(argStart, i).trim(),
            startOffset: argStart,
            endOffset: i,
            isNumericLiteral: NUMERIC_LITERAL_RE.test(source.slice(argStart, i).trim()),
          });
          break;
        }
      } else if (ch === ',' && depth === 1) {
        args.push({
          index: args.length,
          raw: source.slice(argStart, i).trim(),
          startOffset: argStart,
          endOffset: i,
          isNumericLiteral: NUMERIC_LITERAL_RE.test(source.slice(argStart, i).trim()),
        });
        argStart = i + 1;
      }
    }
    if (closeIdx !== -1 && args.length === arity) {
      calls.push({
        callIndex: calls.length,
        fnName,
        lineNumber: offsetToLine1(starts, m.index),
        args,
      });
    }
  }
  return calls;
}

export function patchDeclaredFunctionCallLiteralArgInSource(
  source: string,
  fnName: string,
  callIndex: number,
  argIndex: number,
  nextNumericLiteral: string,
  expectedDigest?: string
): {
  ok: boolean;
  nextSource: string;
  inversePatch?: SourcePatchSpan;
  beforeDigest?: string;
  afterDigest?: string;
  errorRu?: string;
} {
  const nextTrim = nextNumericLiteral.trim();
  if (!NUMERIC_LITERAL_RE.test(nextTrim)) {
    return {
      ok: false,
      nextSource: source,
      errorRu: `Аргумент «${nextNumericLiteral}» не является числовым литералом (выражения PGF Math остаются OPAQUE).`,
    };
  }
  const decl = scanDeclaredPgfMathFunctions(source).find((d) => d.name === fnName);
  if (!decl) return { ok: false, nextSource: source, errorRu: `Функция ${fnName} не объявлена.` };
  const calls = scanDeclaredFunctionCalls(source, fnName, decl.arity);
  const call = calls[callIndex];
  const arg = call?.args[argIndex];
  if (!call || !arg) return { ok: false, nextSource: source, errorRu: 'Вызов или аргумент не найден.' };
  if (!arg.isNumericLiteral) {
    return {
      ok: false,
      nextSource: source,
      errorRu: `Аргумент #${argIndex + 1} («${arg.raw}») является выражением PGF Math (OPAQUE) и не перезаписывается.`,
    };
  }
  const rawSlice = source.slice(arg.startOffset, arg.endOffset);
  const leadWs = /^\s*/.exec(rawSlice)?.[0] ?? '';
  const trailWs = /\s*$/.exec(rawSlice)?.[0] ?? '';
  const res = applyCheckedSourcePatch(
    source,
    {
      startOffset: arg.startOffset,
      endOffset: arg.endOffset,
      replacement: `${leadWs}${nextTrim}${trailWs}`,
      descriptionRu: `Изменён числовой аргумент #${argIndex + 1} функции ${fnName} (стр. ${call.lineNumber})`,
      lineEndingPolicy: 'exact',
    },
    expectedDigest
  );
  return {
    ok: res.ok,
    nextSource: res.nextSource,
    inversePatch: res.inversePatch,
    beforeDigest: res.beforeDigest,
    afterDigest: res.afterDigest,
    errorRu: res.errorRu,
  };
}

export interface SimpleForeachLoop {
  lineNumber: number;
  variable: string;
  start: string;
  next?: string;
  end: string;
}

export function scanSimpleForeachLoops(source: string): SimpleForeachLoop[] {
  const masked = maskCommentsPreservingOffsets(source);
  const lines = masked.split(/\r?\n/);
  const out: SimpleForeachLoop[] = [];
  const re = /\\foreach\s+(\\[A-Za-z]+)\s+in\s*\{\s*([+-]?\d+(?:\.\d+)?)\s*(?:,\s*([+-]?\d+(?:\.\d+)?)\s*)?,\s*\.\.\.\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\}/;
  let foreachDepth = 0;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const m = re.exec(ln);
    const opens = (ln.match(/\\foreach\b/g) ?? []).length;
    // SC-MATH-005: only expose simple single-variable numeric ranges (skip nested/multi-variable loops)
    if (m && foreachDepth === 0 && opens === 1) {
      const hasMultiVar = /\\foreach\s+\\[A-Za-z]+\s*\/\s*\\/.test(ln);
      if (!hasMultiVar) {
        out.push({
          lineNumber: i + 1,
          variable: m[1],
          start: m[2],
          next: m[3] || undefined,
          end: m[4],
        });
      }
    }
    if (opens > 0 && ln.includes('{')) {
      const bracesDelta = (ln.match(/\{/g) ?? []).length - (ln.match(/\}/g) ?? []).length;
      foreachDepth = Math.max(0, foreachDepth + bracesDelta);
    } else if (foreachDepth > 0) {
      const bracesDelta = (ln.match(/\{/g) ?? []).length - (ln.match(/\}/g) ?? []).length;
      foreachDepth = Math.max(0, foreachDepth + bracesDelta);
    }
  }
  return out;
}

export function patchSimpleForeachBoundsInSource(
  source: string,
  lineNumber: number,
  nextStart: string,
  nextStepOrEmpty: string,
  nextEnd: string,
  expectedDigest?: string
): {
  ok: boolean;
  nextSource: string;
  inversePatch?: SourcePatchSpan;
  beforeDigest?: string;
  afterDigest?: string;
  errorRu?: string;
} {
  const sTrim = nextStart.trim();
  const nTrim = nextStepOrEmpty.trim();
  const eTrim = nextEnd.trim();
  if (!NUMERIC_LITERAL_RE.test(sTrim) || !NUMERIC_LITERAL_RE.test(eTrim) || (nTrim !== '' && !NUMERIC_LITERAL_RE.test(nTrim))) {
    return { ok: false, nextSource: source, errorRu: 'Границы цикла \\foreach должны быть числовыми литералами.' };
  }
  const lines = source.split(/\r?\n/);
  const origLine = lines[lineNumber - 1];
  if (origLine === undefined) return { ok: false, nextSource: source, errorRu: 'Строка не найдена.' };
  const maskedLine = maskCommentsPreservingOffsets(origLine);
  const re = /(\\foreach\s+\\[A-Za-z]+\s+in\s*\{)[^}]+(\})/;
  const m = re.exec(maskedLine);
  if (!m) return { ok: false, nextSource: source, errorRu: 'Простой диапазон \\foreach не найден в строке.' };
  const body = nTrim ? `${sTrim},${nTrim},...,${eTrim}` : `${sTrim},...,${eTrim}`;
  const updatedLine = origLine.slice(0, m.index + m[1].length) + body + origLine.slice(m.index + m[0].length - m[2].length);
  if (expectedDigest && computeSourceDigest(source) !== expectedDigest) {
    return {
      ok: false,
      nextSource: source,
      errorRu: 'Устаревший дайджест исходника при обновлении цикла \\foreach.',
    };
  }
  const res = applyCheckedLineRangePatch(
    source,
    lineNumber,
    lineNumber,
    [updatedLine],
    `Обновлены границы цикла \\foreach (стр. ${lineNumber})`
  );
  return {
    ok: res.ok,
    nextSource: res.nextSource,
    inversePatch: res.inversePatch,
    beforeDigest: res.beforeDigest,
    afterDigest: res.afterDigest,
    errorRu: res.errorRu,
  };
}
