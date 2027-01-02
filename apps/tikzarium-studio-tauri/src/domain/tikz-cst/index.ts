/**
 * Barrel exports for the Span-Preserving Clean-TikZ CST mirror (TS-1).
 */

export {
  LEGACY_N1_MARKER,
  MAX_CST_NODES,
  MAX_CST_SOURCE_CHARS,
  MAX_GROUP_DEPTH,
} from './model';
export type {
  CharSpan,
  DecidabilityClass,
  EditabilityMode,
  PreambleItem,
  PreambleItemKind,
  TikzCstDocument,
  TikzPictureBlock,
  TikzStatement,
  TikzStatementKind,
} from './model';

export {
  CLASS_C_TOKENS,
  computeLineStarts,
  decodeLegacyN1Hex,
  detectClassCToken,
  detectLegacyN1Span,
  detectLineEnding,
  extractNodeNameAndAt,
  findMatchingBrace,
  findMatchingBracket,
  findMatchingEnvEnd,
  findMatchingParen,
  findStatementEnd,
  hasInlineNodeInPath,
  isEscapedAt,
  isVerbatimEnvName,
  makeCharSpan,
  matchBeginOrEndEnv,
  offsetToLine,
  readControlWord,
  skipLineComment,
  skipWsAndComments,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './lexer';
export type { DecodedLegacyN1Payload, ExtractedNodeMeta, LegacyN1Hit } from './lexer';

export {
  classifyTokenEditability,
  findStatementById,
  isClassCTokenName,
  parseTikzCst,
  planCleanLegacyN1,
} from './parser';

export { applyMultiSpanCheckedPatch } from './multiSpanPatch';
export type { MultiSpanPatchItem, MultiSpanPatchResult } from './multiSpanPatch';

export {
  duplicateCleanPrimitiveInSource,
  generateCleanTikzPrimitive,
  insertCleanPrimitiveIntoSource,
  insertCheckedTikzCommandIntoFigure,
  parseCleanPrimitivesFromCst,
  parseScenePrimitives,
  parseTikzCoordLiteralToCm,
  patchCleanPrimitiveInSource,
  reconcileLegacyN1WithTeX,
} from './cleanPrimitiveBridge';
export type { CleanParsedPrimitive, CleanPrimitiveTool } from './cleanPrimitiveBridge';

export {
  buildStyleCascadeFromSource,
  extractPgfLayersAndClips,
  parseDirectFillBetweenStyle,
  parsePgfKeysAst,
  patchPgfKeyInBracket,
  planDeclarePgfLayer,
  planMoveStatementToLayer,
  planUpsertTikzStyle,
  planWrapStatementsInScope,
  resolveStatementStyle,
  stripOuterBraces,
} from './pgfkeysCascade';
export type {
  ClipStatementInfo,
  PgfKeyEntry,
  PgfKeyHandler,
  PgfLayerBlock,
  PgfLayersAndClipsResult,
  PropertyProvenance,
  ResolvedStyleMap,
  StyleCascade,
  StyleProvenanceSource,
  TikzStyleDefinition,
} from './pgfkeysCascade';

export {
  DEFAULT_BASIS_3D,
  IDENTITY_AFFINE,
  affineDeterminant,
  affineToSvgTransform,
  applyAffinePoint,
  computeScopeCtmStack,
  findTransformCanvasWarnings,
  invertAffine,
  invertWorldDeltaToLocalCm,
  isDefaultScalarBasis,
  multiplyAffine,
  parseScopeCtmDelta,
} from './ctmTransform';
export type {
  Affine2D,
  Basis3D,
  CtmState,
  TransformCanvasWarning,
} from './ctmTransform';

export {
  MAX_EXPR_DEPTH,
  TEX_UNIT_TO_CM,
  clonePgfMathEnv,
  evalPgfMath,
  extractPgfMathEnvFromSource,
  normalizePgfVarName,
  splitTopLevelCommas,
} from './pgfMathEvaluator';
export type {
  PgfMathEnv,
  PgfMathEvalResult,
  PgfMathFunctionDef,
} from './pgfMathEvaluator';

export {
  MAX_FOR_STEPS,
  expandNumericOrItemList,
  inspectAndEvalTikzMath,
  planPatchTikzMathVar,
} from './tikzMathInterpreter';
export type {
  TikzMathAssignment,
  TikzMathEvalResult,
  TikzMathFunctionDef,
  TikzMathVarKind,
} from './tikzMathInterpreter';

export {
  convertCoordSystem,
  evalPathLetBindings,
  resolveTikzCoord,
} from './coordAndCalcSolver';
export type {
  ConvertCoordResult,
  CoordEvalContext,
  CoordSystemKind,
  LetBindingsResult,
  NodeAnchorInfo,
  ResolvedCoord,
} from './coordAndCalcSolver';

export {
  MAX_FOREACH_PREVIEW,
  inspectForeachStatement,
} from './foreachPreview';
export type {
  ForeachEvaluateSpec,
  ForeachGhostEntry,
  ForeachPreviewResult,
  ForeachRememberSpec,
} from './foreachPreview';

export {
  buildSceneDependencyDag,
  classifyEditabilityMode,
  recomputeFromNode,
} from './dependencyDag';
export type {
  DagNode,
  DagNodeKind,
  DagRecomputeResult,
  EditabilityClassifierInput,
  SceneDependencyDag,
} from './dependencyDag';

export {
  buildCleanAnalyticalPlotTex,
  buildCleanRotatedEllipseTex,
  buildCleanSmoothSplineTex,
  buildCleanThreePointArcTex,
  buildPathSvgD,
  formatArrowMetaSpec,
  formatDecorationOption,
  formatPatternMetaSpec,
  formatSpyStatement,
  parseArrowMetaSpec,
  parsePathActionGraph,
  planAppendPathSegment,
  planPatchPathSegmentCoord,
} from './pathActionGraph';
export type {
  ArrowMetaSpec,
  ArrowMetaTipName,
  CadPoint2D,
  CleanAnalyticalPlotOptions,
  CleanCadStyleOptions,
  CleanSmoothSplineOptions,
  DecorationName,
  DecorationSpec,
  FormattedDecorationOption,
  InlinePathDecoration,
  OffsetSpan,
  PathActionGraph,
  PathActionKind,
  PathSegment,
  PathSegmentKind,
  PatternMetaName,
  PatternMetaSpec,
  SpySpec,
} from './pathActionGraph';

export {
  computeFitBounds,
  detectQuotesBabelWarning,
  intersectCurves,
  parseCleanNodeSpec,
  planConstructPathIntersections,
  planInsertAnglePic,
  planInsertCircleThrough,
  planInsertFitNode,
  planInsertPerpendicularFoot,
  planInsertPositionedNode,
  planPatchMultipartNode,
  resolvePositionedCenter,
} from './relationalGeometrySolver';
export type {
  ArcCurve2D,
  Box2D,
  CircleCurve2D,
  CleanNodeSpec,
  CubicCurve2D,
  Curve2D,
  EllipseCurve2D,
  FitBoundsResult,
  InsertAnglePicSpec,
  InsertFitNodeSpec,
  InsertPerpendicularFootSpec,
  InsertPositionedNodeSpec,
  LineCurve2D,
  NodeAttachmentSpec,
  NodePartSpan,
  Point2D,
  PositioningDirection,
  PositioningSpec,
  QuotesBabelWarning,
  Size2D,
} from './relationalGeometrySolver';

export {
  MAX_TREE_DEPTH,
  detectGraphdrawingLuaLatexRequirement,
  detectMatrixBeamerAmpersandConflict,
  inspectChains,
  parseGraphSpec,
  parseMatrixSpec,
  parseTikzTree,
  planAppendChainNode,
  planAppendTreeChild,
  planFixMatrixBeamerAmpersand,
  planInsertMatrixCol,
  planInsertMatrixRow,
  planPatchMatrixCell,
} from './structuralLayouts';
export type {
  ChainNodeSpec,
  ChainSpec,
  GraphEdgeSpec,
  GraphSpec,
  GraphdrawingLuaGuardResult,
  MatrixCellSpec,
  MatrixSpec,
  TreeNodeSpec,
} from './structuralLayouts';

export {
  CIRCUITIKZ_PIN_ANCHORS,
  MAX_FOREST_DEPTH,
  detectTkzElementsLuaGuard,
  mapAxisCsToSheetCm,
  mapRelAxisCsToSheetCm,
  parseForestTree,
  parseTdplotCamera,
  planAddChemfigChemmove,
  planConnectCircuitikzPins,
  planConstructTkzEuclide,
  planInsertOpticsElement,
  planInsertOrPatchDimline,
  planInsertStanliElement,
  planPatchForestNode,
  planPatchPgfplotsAxis,
  planPatchQuantikzCell,
  planPatchTikzCdArrow,
  planSetTdplotCamera,
  projectTdplot3d,
  scanAllScientificPackages,
  scanChemfigMarkers,
  scanCircuitikzComponents,
  scanDimlines,
  scanModiagramAndMhchem,
  scanOpticsElements,
  scanPgfplotsAxes,
  scanQuantikzBlocks,
  scanStanliElements,
  scanTikzCdBlocks,
} from './scientificPackageAdapters';
export type {
  AllScientificPackagesReport,
  ChemfigChemmoveOptions,
  ChemfigMarkerInfo,
  CircuitikzComponentInfo,
  CircuitikzPinAnchor,
  CircuitikzRouting,
  DimlineInfo,
  DimlinePatchOptions,
  ForestNodeInfo,
  ForestTreeInfo,
  MhchemCallInfo,
  ModiagramAndMhchemResult,
  ModiagramBlockInfo,
  ModiagramCommandInfo,
  OpticsElementInfo,
  OpticsElementKind,
  PgfplotsAxisBounds,
  PgfplotsAxisInfo,
  PgfplotsAxisMode,
  PgfplotsMapOptions,
  PgfplotsTelemetryBox,
  QuantikzBlockInfo,
  QuantikzCellInfo,
  QuantikzCellKind,
  SheetPointCmResult,
  StanliElementInfo,
  StanliElementKind,
  StanliInsertArgs,
  TdplotCameraInfo,
  TdplotProjectionResult,
  TikzCdArrowInfo,
  TikzCdBlockInfo,
  TkzElementsLuaGuardMatch,
  TkzElementsLuaGuardResult,
  TkzEuclideConstructArgs,
  TkzEuclideConstructKind,
} from './scientificPackageAdapters';
