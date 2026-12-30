import {
  affineToSvgTransform,
  buildPathSvgD,
  computeScopeCtmStack,
  extractPgfMathEnvFromSource,
  parsePathActionGraph,
  parsePgfKeysAst,
  parseTikzCst,
  resolveTikzCoord,
} from '../../domain/tikz-cst';
import type { CtmState, PathActionGraph, TikzStatement } from '../../domain/tikz-cst';

export interface CanvasSceneStatement {
  statement: TikzStatement;
  raw: string;
  clipIds: readonly string[];
  unsupportedClip: boolean;
  ctm?: CtmState;
  transform?: string;
  d?: string;
  graph?: PathActionGraph;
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
  clips: readonly CanvasClipPath[];
  byLine: ReadonlyMap<number, readonly CanvasSceneStatement[]>;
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
  if (!source || source.length > 200_000) return { paths, clips, byLine, hasUnsupportedClip };

  const cst = parseTikzCst(source);
  const ctmByStatement = computeScopeCtmStack(source);
  const env = extractPgfMathEnvFromSource(source);
  const cmToSvg = (x: number, y: number) => ({ x: cmToSvgX(x), y: cmToSvgY(y) });
  const x0 = cmToSvgX(0);
  const y0 = cmToSvgY(0);

  const walk = (statements: readonly TikzStatement[], inherited: readonly string[], unresolved: boolean) => {
    let clipIds = inherited;
    let unsupportedClip = unresolved;
    for (const statement of statements) {
      const raw = source.slice(statement.span.start, statement.span.end);
      const graph = statement.kind === 'path' ? parsePathActionGraph(raw, statement.span.start) ?? undefined : undefined;
      const options = graph?.optionsRaw ? parsePgfKeysAst(graph.optionsRaw.slice(1, -1)) : [];
      const isClip = statement.head === '\\clip' || options.some(({ keyName }) => keyName === 'clip');
      const ctm = ctmByStatement[statement.id];
      const transform = toCanvasSvgTransform(ctm?.ctm, x0, y0, pxPerCm);
      const d = graph ? buildPathSvgD(graph, { env }, cmToSvg) || undefined : undefined;
      const item: CanvasSceneStatement = { statement, raw, clipIds, unsupportedClip, ctm, transform, d, graph, isClip };
      const line = byLine.get(statement.span.lineStart);
      if (line) line.push(item);
      else byLine.set(statement.span.lineStart, [item]);

      if (isClip) {
        const segments = graph?.segments ?? [];
        const [start, shape] = segments;
        const closedShape = segments.length === 2 && start.kind === 'moveTo' &&
          (shape.kind === 'rectangle' || shape.kind === 'circle' || shape.kind === 'ellipse');
        const closedPolygon = segments.length >= 4 && start.kind === 'moveTo' &&
          segments.at(-1)?.kind === 'cycle' && segments.slice(1, -1).every((segment) =>
            segment.kind === 'lineTo' || segment.kind === 'hvTo' || segment.kind === 'vhTo');
        const coordinatesResolve = (closedShape || closedPolygon) && segments.every((segment) =>
          !segment.coordRaw || resolveTikzCoord(segment.coordRaw, { env, currentPoint: { x: 0, y: 0 } }).ok);
        if (d && coordinatesResolve && !ctm?.hasTransformCanvasWarning && /[LA]/.test(d)) {
          const id = statement.id;
          clips.push({ id, d, transform, rule: options.some(({ keyName }) => keyName === 'even odd rule') ? 'evenodd' : undefined });
          clipIds = [...clipIds, id];
        } else {
          unsupportedClip = true;
          hasUnsupportedClip = true;
        }
      } else if (graph && d && !statement.legacyN1Span && graph.action !== 'useasboundingbox' && paths.length < 128) {
        paths.push(item);
      }
      if (statement.children.length > 0) walk(statement.children, clipIds, unsupportedClip);
    }
  };

  for (const picture of cst.pictures) walk(picture.statements, [], false);
  return { paths, clips, byLine, hasUnsupportedClip };
}
