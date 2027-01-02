import {
  affineToSvgTransform,
  applyAffinePoint,
  buildPathSvgD,
  buildStyleCascadeFromSource,
  computeScopeCtmStack,
  extractPgfLayersAndClips,
  extractPgfMathEnvFromSource,
  isDefaultScalarBasis,
  MAX_FOREACH_PREVIEW,
  parsePathActionGraph,
  parsePgfKeysAst,
  parseTikzCst,
  resolveTikzCoord,
  skipWsAndComments,
} from '../../domain/tikz-cst';
import type { CharSpan, CoordEvalContext, CtmState, PathActionGraph, PathSegment, PgfKeyEntry, TikzCstDocument, TikzStatement } from '../../domain/tikz-cst';
import { parseActivePackageCst } from '../../domain/packageCanvasSemantics';
import { getStyleDefinitions, staticStrokeOption } from '../../domain/tikz-cst/staticPlotStrokeStyles';
import { readForeachHatchSketch, readHatchStrokeStyles } from './foreachHatchSketch';
import type { ForeachHatchSketch } from './foreachHatchSketch';
import { collectNamedCalcSketchNodes } from './namedCalcSketch';

export interface CanvasSceneStatement {
  statement: TikzStatement;
  raw: string;
  clipIds: readonly string[];
  unsupportedClip: boolean;
  layerRank?: number;
  ctm?: CtmState;
  sourceOnlyProjection?: boolean;
  transform?: string;
  d?: string;
  graph?: PathActionGraph;
  foreachHatch?: ForeachHatchSketch;
  isClip: boolean;
}

interface CanvasClipPath {
  id: string;
  d: string;
  transform?: string;
  rule?: 'evenodd';
}

export interface CanvasSceneGeometry {
  paths: readonly CanvasSceneStatement[];
  hasUnsupportedClip: boolean;
  hasExplicitLayerOrder: boolean;
  clips: readonly CanvasClipPath[];
  byLine: ReadonlyMap<number, readonly CanvasSceneStatement[]>;
}

function resolveLiteralLayerOrder(source: string, cst: TikzCstDocument) {
  const [picture] = cst.pictures;
  if (cst.pictures.length !== 1 || !picture.closed || cst.truncated) return undefined;
  const orders = cst.preamble.filter((item) => item.kind === 'pgfsetlayers');
  const [order] = orders;
  if (orders.length !== 1 || !order.argSpan || order.optionsSpan || order.span.end > picture.span.start) return undefined;
  // The CST does not resolve TeX conditionals; leave the sketch in source order for those inputs.
  if (/\\(?:fi|else|unless)(?![A-Za-z@])/.test(source)) return undefined;

  const literalNames = source.slice(order.argSpan.start + 1, order.argSpan.end - 1).split(',').map((name) => name.trim());
  if (literalNames.some((name) => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(name))) return undefined;
  const { layerOrder, pgfonlayerBlocks } = extractPgfLayersAndClips(source, cst);
  if (layerOrder.join(',') !== literalNames.join(',') || pgfonlayerBlocks.length === 0) return undefined;
  const declarations = new Set(cst.preamble
    .filter((item) => item.kind === 'pgfdeclarelayer' && !item.optionsSpan && item.span.end <= picture.span.start)
    .map((item) => item.name));
  const ranks = new Map(layerOrder.map((name, rank) => [name, rank]));
  const mainRank = ranks.get('main');
  if (mainRank === undefined || ranks.size !== layerOrder.length ||
      layerOrder.some((name) => name !== 'main' && !declarations.has(name))) return undefined;

  const rankByBlock = new Map<string, number>();
  let previousBlockEnd = picture.bodySpan.start;
  for (const { statementId, layerName, span } of pgfonlayerBlocks) {
    const rank = ranks.get(layerName);
    if (rank === undefined || span.start < previousBlockEnd ||
        !/\\end\s*\{pgfonlayer\}$/.test(source.slice(span.start, span.end))) return undefined;
    rankByBlock.set(statementId, rank);
    previousBlockEnd = span.end;
  }
  return { mainRank, rankByBlock };
}

export function toCanvasSvgTransform(
  ctm: CtmState['ctm'] | undefined,
  x0: number,
  y0: number,
  pxPerCm: number,
): string | undefined {
  if (!ctm) return undefined;
  const [a, b, c, d, tx, ty] = ctm;
  if (a === 1 && b === 0 && c === 0 && d === 1 && tx === 0 && ty === 0) return undefined;
  // Conjugate the TikZ transform by the canvas origin, scale and inverted Y axis.
  return affineToSvgTransform([
    a, -b, -c, d,
    x0 - a * x0 + c * y0 + tx * pxPerCm,
    y0 + b * x0 - d * y0 - ty * pxPerCm,
  ]);
}

function isStraightClipSegment(segment: PathSegment) {
  return Boolean(segment.coordRaw) && (segment.kind === 'lineTo' || segment.kind === 'hvTo' || segment.kind === 'vhTo');
}

const literalCartesianPair = /^\(\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*,\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*\)$/u;

function hasLiteralCompoundContours(source: string, segments: readonly PathSegment[]) {
  let closedContours = 0;
  let vertices = 0;
  for (const { kind, coordRaw, optionsRaw, startOffset } of segments) {
    if (optionsRaw || (kind !== 'cycle' && (!coordRaw || !literalCartesianPair.test(coordRaw)))) return false;
    switch (kind) {
      case 'moveTo':
        if (vertices !== 0) return false;
        vertices = 1;
        break;
      case 'lineTo':
        if (vertices === 0) return false;
        vertices++;
        break;
      case 'rectangle':
        if (vertices !== 1) return false;
        closedContours++;
        vertices = 0;
        break;
      case 'cycle':
        if (vertices < 3 || !source.startsWith('--', startOffset)) return false;
        closedContours++;
        vertices = 0;
        break;
      default:
        return false;
    }
  }
  return closedContours > 1 && vertices === 0;
}

function hasCompleteClipPath(source: string, graph: PathActionGraph, start: number, end: number) {
  if (graph.endOffset !== end || source[end - 1] !== ';') return false;
  let cursor = start;
  return graph.segments.every((segment) => {
    if (segment.inlineNodes.length || skipWsAndComments(source, cursor, segment.startOffset) !== segment.startOffset) return false;
    cursor = segment.endOffset;
    return true;
  }) && skipWsAndComments(source, cursor, end - 1) === end - 1;
}

function pathCoordinatesResolve(segments: readonly PathSegment[], ctx: CoordEvalContext, absolute = false) {
  return segments.every(({ coordRaw, control1Raw, control2Raw }) =>
    [coordRaw, control1Raw, control2Raw].every((coordinate) => {
      if (!coordinate) return true;
      const point = resolveTikzCoord(coordinate, { ...ctx, currentPoint: { x: 0, y: 0 } });
      return point.ok && Number.isFinite(point.x) && Number.isFinite(point.y) && (!absolute || !point.isRelative);
    }));
}

const scalarBasisPathKinds: ReadonlySet<PathSegment['kind']> = new Set([
  'moveTo', 'lineTo', 'hvTo', 'vhTo', 'rectangle', 'bezierControls', 'cycle',
]);

function activeScalarBasis(ctm?: CtmState) {
  // A canvas plane already projects its local coordinates through the 3D basis in the CTM.
  const basis = ctm?.scalarBasis2d;
  return !basis || ctm.canvasPlane || (isDefaultScalarBasis(basis) && !ctm.hasUnresolvedScalarBasisShift)
    ? undefined : basis;
}

function hasUsableScalarBasis(ctm: CtmState | undefined) {
  const basis = activeScalarBasis(ctm);
  return Boolean(basis && basis.x !== null && basis.y !== null &&
    !ctm?.hasUnresolvedScalarBasisShift && !ctm?.hasTransformCanvasWarning);
}

function literalScalarFrame(source: string, span?: CharSpan) {
  if (!span) return true;
  return parsePgfKeysAst(source.slice(span.start + 1, span.end - 1)).every(literalScalarFrameOption);
}

function literalScalarFrameOption({ keyRaw, valueRaw, handler }: PgfKeyEntry) {
  if (handler) return false;
  if (keyRaw === 'x' || keyRaw === 'y' || keyRaw === 'shift') return valueRaw !== undefined;
  if (keyRaw === 'reset cm') return valueRaw === undefined;
  return /^(?:rotate|scale|xscale|yscale|xslant|yslant)$/u.test(keyRaw) && valueRaw !== undefined &&
    /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(valueRaw) && Number.isFinite(Number(valueRaw));
}

function scalarPathInkOption(entry: PgfKeyEntry) {
  const { keyRaw, valueRaw, handler } = entry;
  return staticStrokeOption(entry) || (!handler && valueRaw === undefined &&
    /^(?:(?:black|blue|red|cyan|gray|green|magenta|white)|-\{Latex\[length=\d+(?:\.\d+)?mm,width=\d+(?:\.\d+)?mm\]\})$/u.test(keyRaw));
}

export function usesNonDefaultScalarBasis(ctm?: CtmState) {
  return activeScalarBasis(ctm) !== undefined;
}

/** Use the authored page rectangle to include reflected and scaled source coordinates in the view. */
export function readScalarBasisPictureBounds(source: string) {
  if (!source.includes('use as bounding box') || source.length > 200_000) return undefined;
  const cst = parseTikzCst(source);
  const [picture] = cst.pictures;
  if (cst.truncated || cst.pictures.length !== 1 || !picture.closed || !literalScalarFrame(source, picture.optionsSpan)) return undefined;
  const bounding = picture.statements.find(({ kind, optionsSpan }) => kind === 'path' && optionsSpan &&
    source.slice(optionsSpan.start + 1, optionsSpan.end - 1).trim() === 'use as bounding box');
  if (!bounding || bounding.legacyN1Span) return undefined;
  const ctm = computeScopeCtmStack(source)[bounding.id];
  if (!hasUsableScalarBasis(ctm)) return undefined;
  const graph = parsePathActionGraph(source.slice(bounding.span.start, bounding.span.end), bounding.span.start);
  if (!graph || graph.segments.length !== 2 || graph.segments[0].kind !== 'moveTo' ||
      graph.segments[1].kind !== 'rectangle' || !bounding.optionsSpan ||
      !hasCompleteClipPath(source, graph, bounding.optionsSpan.end, bounding.span.end)) return undefined;
  const coordinates = graph.segments.map(({ coordRaw }) => coordRaw &&
    resolveTikzCoord(coordRaw, { env: { vars: {} }, scalarBasis2d: ctm.scalarBasis2d }));
  const [a, b] = coordinates;
  if (!a || !a.ok || a.isRelative || !b || !b.ok || b.isRelative) return undefined;
  return [a, { x: a.x, y: b.y }, b, { x: b.x, y: a.y }]
    .map(({ x, y }) => applyAffinePoint(ctm.ctm, x, y));
}

export function buildCanvasSceneGeometry(
  source: string,
  cmToSvgX: (cm: number) => number,
  cmToSvgY: (cm: number) => number,
  pxPerCm: number,
): CanvasSceneGeometry {
  const paths: CanvasSceneStatement[] = [];
  let hasUnsupportedClip = false;
  const clips: CanvasClipPath[] = [];
  const byLine = new Map<number, CanvasSceneStatement[]>();
  if (!source || source.length > 200_000) return { paths, clips, byLine, hasUnsupportedClip, hasExplicitLayerOrder: false };

  const cst = parseTikzCst(source);
  const layerOrder = source.includes('\\pgfsetlayers') ? resolveLiteralLayerOrder(source, cst) : undefined;
  const ctmByStatement = computeScopeCtmStack(source);
  const env = extractPgfMathEnvFromSource(source);
  const hasUnresolvedClipDefaults = /\\(?:tikzset|tikzstyle|pgfkeys|pgfset(?:[xyz]vec|cornersarced|eorule|nonzerorule))(?![A-Za-z@])/u.test(source);
  const namedCalcNodes = source.includes('\\coordinate') && source.includes('($')
    ? collectNamedCalcSketchNodes(source, cst, env) : undefined;
  const cmToSvg = (x: number, y: number) => ({ x: cmToSvgX(x), y: cmToSvgY(y) });
  const x0 = cmToSvgX(0);
  const y0 = cmToSvgY(0);
  let hatchStyles: ReturnType<typeof readHatchStrokeStyles> | null = null;
  let scalarStyles: ReturnType<typeof getStyleDefinitions> | undefined;
  let hasUnknownScalarDefaults: boolean | undefined;
  let remainingHatchStrokes = MAX_FOREACH_PREVIEW;

  function hasLiteralScalarPathOptions(options: readonly PgfKeyEntry[], isClip: boolean, start: number) {
    if (hasUnknownScalarDefaults === undefined) {
      const active = parseActivePackageCst(source);
      const cascade = buildStyleCascadeFromSource(source);
      hasUnknownScalarDefaults = Boolean(cascade.everyPicture.length || cascade.everyScope.length || cascade.everyPath.length ||
        /\\(?:pgfkeys|tikzstyle|pgfset[xyz]vec)(?![A-Za-z@])/u.test(active.syntax));
      scalarStyles = getStyleDefinitions(source, active, scalarPathInkOption);
    }
    if (hasUnknownScalarDefaults || !scalarStyles) return false;
    const { handlers, styles } = scalarStyles;
    return options.every((entry) => {
      const { keyRaw, valueRaw, handler } = entry;
      if (handler || /[%\\]/u.test(keyRaw)) return false;
      if (valueRaw === undefined && /^(?:clip|even odd rule|nonzero rule)$/u.test(keyRaw)) return !handlers.has(keyRaw);
      if (literalScalarFrameOption(entry) || (!isClip && scalarPathInkOption(entry))) return !handlers.has(keyRaw);
      const style = valueRaw === undefined && styles.get(keyRaw);
      return !isClip && style && style.before < start && style.options.every(({ keyName }) => !handlers.has(keyName));
    });
  }

  function getClipGeometry(item: CanvasSceneStatement): Pick<CanvasClipPath, 'd' | 'rule'> | undefined {
    const { statement, raw, graph, d, ctm } = item;
    const scalarBasis2d = activeScalarBasis(ctm);
    if (!graph || item.sourceOnlyProjection || statement.decidability !== 'class-a' || ctm?.hasTransformCanvasWarning ||
        (scalarBasis2d && (!hasUsableScalarBasis(ctm) ||
          !graph.segments.every(({ kind }) => scalarBasisPathKinds.has(kind))))) return undefined;
    const ctx = { env, scalarBasis2d };
    const { segments } = graph;
    const [start, shape] = segments;
    if (start?.kind !== 'moveTo' || !start.coordRaw) return undefined;
    const bodyStart = statement.optionsSpan?.end ?? statement.span.start + statement.head.length;
    const complete = hasCompleteClipPath(source, graph, bodyStart, statement.span.end);
    const last = segments.at(-1);
    const closedShape = segments.length === 2 &&
      (shape.kind === 'rectangle' || shape.kind === 'circle' || shape.kind === 'ellipse');
    const closedPolygon = segments.length >= 4 && last?.kind === 'cycle' && segments.slice(1, -1).every(isStraightClipSegment);
    if (complete && (closedShape || closedPolygon) && d && /[LA]/.test(d) && pathCoordinatesResolve(segments, ctx)) return { d };

    // The added geometry only covers pure clipping and literal fill-rule keys.
    const options = graph.optionsRaw ? parsePgfKeysAst(graph.optionsRaw.slice(1, -1)) : [];
    if (ctm?.canvasPlane || (graph.action !== 'clip' && graph.action !== 'path') || options.some(({ keyRaw, valueRaw }) =>
      valueRaw !== undefined || (keyRaw !== 'clip' && keyRaw !== 'even odd rule' && keyRaw !== 'nonzero rule'))) return undefined;

    // Keep all closed contours together and apply the literal rule inherited from their scope.
    if (ctm?.compoundClipRule && !hasUnresolvedClipDefaults && complete && d &&
        options.every(({ keyRaw }) => keyRaw === 'clip') && hasLiteralCompoundContours(source, segments) &&
        pathCoordinatesResolve(segments, ctx, true)) {
      const compoundD = buildPathSvgD(graph, ctx, cmToSvg, { pgfRectangleWinding: true });
      return { d: compoundD, rule: ctm.compoundClipRule === 'evenodd' ? 'evenodd' : undefined };
    }

    const edges = segments.slice(1);
    if (complete && d && (edges.length >= 2 || edges[0]?.kind === 'hvTo' || edges[0]?.kind === 'vhTo') &&
        edges.every(isStraightClipSegment) && pathCoordinatesResolve(segments, ctx)) return { d: `${d} Z` };

    if (last?.kind !== 'cycle' || source.slice(last.startOffset, last.endOffset) !== 'cycle') return undefined;
    // PGF substitutes the start of the subpath as the target of a terminal curve-to cycle.
    // Reparse only the SVG input. Keep the CST and its source offsets from the original path.
    const expanded = raw.slice(0, last.startOffset - statement.span.start) + start.coordRaw + ' -- cycle' +
      raw.slice(last.endOffset - statement.span.start);
    const curved = parsePathActionGraph(expanded);
    if (!curved || curved.segments.length < 4 || curved.segments.at(-2)?.kind !== 'bezierControls' ||
        curved.segments.at(-1)?.kind !== 'cycle' ||
        !curved.segments.slice(1, -2).every(isStraightClipSegment) ||
        !hasCompleteClipPath(expanded, curved, bodyStart - statement.span.start, expanded.length) ||
        !pathCoordinatesResolve(curved.segments, ctx, true)) return undefined;
    const curvedD = buildPathSvgD(curved, ctx, cmToSvg);
    return curvedD ? { d: curvedD } : undefined;
  }

  const literalHatchFrame = (options?: CharSpan) => !options || parsePgfKeysAst(source.slice(options.start + 1, options.end - 1))
    .every(({ keyRaw, valueRaw, handler }) => !handler && valueRaw !== undefined && (keyRaw === 'x' || keyRaw === 'y'));

  const walk = (statements: readonly TikzStatement[], inherited: readonly string[], unresolved: boolean,
    layerRank: number, hatchFrame: boolean, scalarFrame: boolean) => {
    let clipIds = inherited;
    let unsupportedClip = unresolved;
    for (const statement of statements) {
      const raw = source.slice(statement.span.start, statement.span.end);
      const graph = statement.kind === 'path' ? parsePathActionGraph(raw, statement.span.start) ?? undefined : undefined;
      const options = graph?.optionsRaw ? parsePgfKeysAst(graph.optionsRaw.slice(1, -1)) : [];
      const isClip = statement.head === '\\clip' || options.some(({ keyName }) => keyName === 'clip');
      const ctm = ctmByStatement[statement.id];
      const transform = toCanvasSvgTransform(ctm?.ctm, x0, y0, pxPerCm);
      const scalarBasis2d = activeScalarBasis(ctm);
      const ctx = { env, scalarBasis2d, nodes: namedCalcNodes?.get(statement.id) };
      const sourceOnlyProjection = Boolean(scalarBasis2d && (!scalarFrame || !hasUsableScalarBasis(ctm) ||
        (graph && !hasLiteralScalarPathOptions(options, isClip, statement.span.start))));
      const projectable = !sourceOnlyProjection && (!scalarBasis2d || (graph &&
        hasCompleteClipPath(source, graph, statement.optionsSpan?.end ?? statement.span.start + statement.head.length, statement.span.end) &&
        graph.segments.every(({ kind }) => scalarBasisPathKinds.has(kind)) && pathCoordinatesResolve(graph.segments, ctx)));
      const d = graph && projectable ? buildPathSvgD(graph, ctx, cmToSvg) || undefined : undefined;
      const item: CanvasSceneStatement = {
        statement, raw, clipIds, unsupportedClip, layerRank: layerOrder ? layerRank : undefined,
        ctm, sourceOnlyProjection, transform, d, graph, isClip,
      };
      const line = byLine.get(statement.span.lineStart);
      if (line) line.push(item);
      else byLine.set(statement.span.lineStart, [item]);

      if (isClip) {
        const clip = getClipGeometry(item);
        if (clip) {
          const id = statement.id;
          const rule = options.filter(({ keyRaw }) => keyRaw === 'even odd rule' || keyRaw === 'nonzero rule').at(-1)?.keyRaw;
          clips.push({ id, d: clip.d, transform, rule: rule === 'even odd rule' ? 'evenodd' : clip.rule });
          clipIds = [...clipIds, id];
        } else {
          unsupportedClip = true;
          hasUnsupportedClip = true;
        }
      } else if (statement.kind === 'foreach' && hatchFrame && !sourceOnlyProjection && !unsupportedClip &&
          clipIds.length > 0 && paths.length < 128 && remainingHatchStrokes > 0 &&
          (!scalarBasis2d || hasUsableScalarBasis(ctm))) {
        if (hatchStyles === null) hatchStyles = readHatchStrokeStyles(source);
        const hatch = hatchStyles && readForeachHatchSketch(raw, statement.span.start, scalarBasis2d, hatchStyles, cmToSvg, remainingHatchStrokes);
        if (hatch) {
          remainingHatchStrokes -= hatch.strokes.length;
          item.foreachHatch = hatch;
          paths.push(item);
          continue;
        }
      } else if (graph && d && !statement.legacyN1Span && graph.action !== 'useasboundingbox' && paths.length < 128) {
        paths.push(item);
      }
      if (statement.children.length > 0) {
        const childRank = layerOrder?.rankByBlock.get(statement.id) ?? layerRank;
        walk(statement.children, clipIds, unsupportedClip, childRank,
          hatchFrame && statement.kind === 'scope' && literalHatchFrame(statement.optionsSpan),
          scalarFrame && literalScalarFrame(source, statement.optionsSpan));
      }
    }
  };

  for (const picture of cst.pictures) walk(picture.statements, [], false, layerOrder?.mainRank ?? 0,
    literalHatchFrame(picture.optionsSpan), literalScalarFrame(source, picture.optionsSpan));
  // Traverse in source order for clip state and byLine. SVG paint and hit-testing share this stable layer order.
  if (layerOrder) paths.sort((a, b) => (a.layerRank ?? 0) - (b.layerRank ?? 0));
  return { paths, clips, byLine, hasUnsupportedClip, hasExplicitLayerOrder: layerOrder !== undefined };
}
