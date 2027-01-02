import React, { useId, useMemo } from 'react';
import {
  applyAffinePoint, buildStyleCascadeFromSource, extractPgfMathEnvFromSource, multiplyAffine,
  parseCleanNodeSpec, parsePgfKeysAst, resolveTikzCoord,
} from '../../domain/tikz-cst';
import type { Affine2D } from '../../domain/tikz-cst';
import { resolveArrowNodeSketch } from '../../domain/tikz-cst/relationalGeometrySolver';
import type { ArrowNodeSketch, Point2D } from '../../domain/tikz-cst/relationalGeometrySolver';
import { TIKZ_STROKE_WIDTH_PRESETS } from '../../domain/tikz-cst/cleanPrimitiveBridge';
import { buildCanvasSceneGeometry, usesNonDefaultScalarBasis } from './canvasSceneGeometry';
import type { CanvasSceneGeometry, CanvasSceneStatement } from './canvasSceneGeometry';
import { resolveFillColorRgba, resolveHatchPatternUrl, resolveStrokeColorHex, resolveStrokeWidthPx } from './CanvasOverlayWidgets';

export interface CanvasCleanSceneLayerProps {
  source: string;
  cmToSvgX: (cm: number) => number;
  cmToSvgY: (cm: number) => number;
  pxPerCm: number;
  geometry?: CanvasSceneGeometry;
  arrowNodes?: readonly ArrowSceneStatement[];
  packageItems?: readonly CanvasPackageSceneStatement[];
  renderPackageItem?: (item: CanvasPackageSceneStatement) => React.ReactNode;
  clipPrefix?: string;
  excludedStatementIds?: ReadonlySet<string>;
  onSelectStatement?: (statementId: string) => void;
  getDragHandler?: (statementId: string) => React.PointerEventHandler<SVGElement> | undefined;
  interiorDragIds?: ReadonlySet<string>;
  movingPath?: { statementId: string; dx: number; dy: number };
  selectedStatementId?: string | null;
}

export function CanvasClipGroup({ ids, prefix, children }: {
  ids: readonly string[];
  prefix: string;
  children: React.ReactNode;
}) {
  return ids.reduceRight<React.ReactNode>((content, id) => (
    <g clipPath={'url(#' + prefix + '-' + id + ')'}>{content}</g>
  ), children);
}

const BASIC_INKS: Readonly<Record<string, string>> = {
  blue: '#0000ff', red: '#ff0000', black: '#000000', gray: '#808080',
  green: '#008000', cyan: '#00ffff', magenta: '#ff00ff', white: '#ffffff',
};

const SKETCH_STROKE_PRESETS: ReadonlySet<string> = new Set(TIKZ_STROKE_WIDTH_PRESETS);

function sketchColor(raw: string | undefined, fallback: (raw: string | undefined) => string): string {
  if (!raw) return fallback(raw);
  if (Object.hasOwn(BASIC_INKS, raw)) return BASIC_INKS[raw];
  const mixed = /^([a-z]+)!(\d+(?:\.\d+)?)$/.exec(raw);
  if (mixed && Object.hasOwn(BASIC_INKS, mixed[1])) {
    const weight = Math.max(0, Math.min(Number(mixed[2]) / 100, 1));
    const ink = BASIC_INKS[mixed[1]];
    const channels = [1, 3, 5].map((i) => Math.round(255 + (Number.parseInt(ink.slice(i, i + 2), 16) - 255) * weight));
    return 'rgb(' + channels.join(', ') + ')';
  }
  return fallback(raw);
}

export interface ArrowSceneStatement extends CanvasSceneStatement {
  arrow: ArrowNodeSketch;
  outline: Point2D[];
  anchorTransform?: Affine2D;
}

export interface CanvasPackageSceneStatement extends CanvasSceneStatement {
  packageObjectId: string;
}

export function collectArrowNodes(source: string, scene: CanvasSceneGeometry): ArrowSceneStatement[] {
  if (!scene.byLine.size || !/\b(?:(?:single|double)\s+arrow|arrow\s+box)\b/.test(source)) return [];
  const styles = buildStyleCascadeFromSource(source);
  if (styles.everyNode.length || styles.everyPicture.length || styles.everyScope.length) return [];
  const env = extractPgfMathEnvFromSource(source);
  const result: ArrowSceneStatement[] = [];
  for (const line of scene.byLine.values()) {
    for (const item of line) {
      const { statement, raw, ctm } = item;
      if (result.length >= 128) return result;
      if (statement.kind !== 'node' || statement.decidability !== 'class-a' || statement.legacyN1Span
        || item.sourceOnlyProjection || ctm?.hasTransformCanvasWarning || ctm?.canvasPlane || usesNonDefaultScalarBasis(ctm)) continue;
      const spec = parseCleanNodeSpec(raw, statement.span.start);
      const arrow = spec && resolveArrowNodeSketch(spec);
      if (!arrow || !spec?.atRaw || raw.slice(spec.endOffset - statement.span.start).trim() !== ';') continue;
      if (Object.hasOwn(styles.styles, arrow.shape) || Object.hasOwn(styles.styles, `every ${arrow.shape} node`)) continue;
      const at = resolveTikzCoord(spec.atRaw, { env });
      if (!at.ok || at.isRelative) continue;
      const radians = (arrow.rotationDeg * Math.PI) / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      // The node's own rotation rotates the shape around its anchor, not its `at` coordinate.
      // The statement CTM already includes that rotation, so remove it only for `at`.
      const anchorTransform = ctm && multiplyAffine(ctm.ctm, [cos, -sin, sin, cos, 0, 0]);
      const base = anchorTransform ? applyAffinePoint(anchorTransform, at.x, at.y) : at;
      const outline = arrow.points.map(({ x, y }) => {
        if (ctm?.transformShape) {
          const [a, b, c, d] = ctm.ctm;
          return { x: base.x + a * x + c * y, y: base.y + b * x + d * y };
        }
        return { x: base.x + cos * x - sin * y, y: base.y + sin * x + cos * y };
      });
      if (outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) {
        result.push({ ...item, arrow, outline, anchorTransform });
      }
    }
  }
  return result;
}

export const CanvasCleanSceneLayer: React.FC<CanvasCleanSceneLayerProps> = ({
  source, cmToSvgX, cmToSvgY, pxPerCm, geometry, arrowNodes, packageItems, clipPrefix, excludedStatementIds,
  renderPackageItem, onSelectStatement, getDragHandler, interiorDragIds, movingPath, selectedStatementId = null,
}) => {
  const id = useId();
  const prefix = clipPrefix ?? 'tz-scene-' + id;
  const scene = useMemo(
    () => geometry ?? buildCanvasSceneGeometry(source, cmToSvgX, cmToSvgY, pxPerCm),
    [geometry, source, cmToSvgX, cmToSvgY, pxPerCm],
  );
  const items = useMemo<readonly (CanvasSceneStatement | ArrowSceneStatement | CanvasPackageSceneStatement)[]>(() => {
    const arrows = arrowNodes ?? collectArrowNodes(source, scene);
    if (!arrows.length && !packageItems?.length) return scene.paths;
    const packageIds = new Set(packageItems?.map(({ statement }) => statement.id));
    const paths = scene.paths.filter(({ statement }) => !packageIds.has(statement.id));
    return [...paths, ...arrows, ...(packageItems ?? [])].sort((a, b) =>
      (a.layerRank ?? 0) - (b.layerRank ?? 0) || a.statement.span.start - b.statement.span.start);
  }, [source, scene, arrowNodes, packageItems]);
  if (items.length === 0 && scene.clips.length === 0) return null;

  return (
    <g data-testid="canvas-clean-scene-layer">
      <defs>
        {scene.clips.map((clip) => (
          <clipPath key={clip.id} id={prefix + '-' + clip.id} clipPathUnits="userSpaceOnUse">
            <path d={clip.d} transform={clip.transform} clipRule={clip.rule} />
          </clipPath>
        ))}
      </defs>
      {items.map((item) => {
        const { statement, d, graph, transform, clipIds, unsupportedClip } = item;
        if ('packageObjectId' in item) {
          return <React.Fragment key={statement.id}>{renderPackageItem?.(item)}</React.Fragment>;
        }
        if (excludedStatementIds?.has(statement.id)) return null;
        if (item.foreachHatch) {
          const { strokes, stroke, widthCm } = item.foreachHatch;
          const selected = statement.id === selectedStatementId;
          const select = onSelectStatement ? (event: React.MouseEvent) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            onSelectStatement(statement.id);
          } : undefined;
          const ink = selected ? 'var(--tz-link)' : stroke === 'green' ? '#00ff00'
            : sketchColor(stroke, (raw) => resolveStrokeColorHex(raw, '#0f172a'));
          return (
            <CanvasClipGroup key={statement.id} ids={clipIds} prefix={prefix}>
              <g transform={transform}>
                {select && <path data-foreach-statement-id={statement.id}
                  d={strokes.map(({ d: path }) => path).join(' ')} fill="none" stroke="transparent"
                  strokeWidth={Math.max(6, widthCm * pxPerCm)} pointerEvents="stroke"
                  className="cursor-pointer" onClick={select} />}
                {strokes.map(({ value, d: path }) => <path key={value} data-foreach-statement-id={statement.id}
                  data-foreach-value={value} d={path} fill="none" stroke={ink}
                  strokeWidth={Math.max(selected ? 2.2 : 0, widthCm * pxPerCm)} pointerEvents="none" />)}
              </g>
            </CanvasClipGroup>
          );
        }
        if ('arrow' in item) {
          const { arrow, outline, anchorTransform } = item;
          const drag = unsupportedClip ? undefined : getDragHandler?.(statement.id);
          const selectable = onSelectStatement && !unsupportedClip && !drag;
          const selected = statement.id === selectedStatementId;
          const points = outline.map(({ x, y }) => `${cmToSvgX(x)},${cmToSvgY(y)}`).join(' ');
          const stroke = selected ? 'var(--tz-link)' : arrow.stroke
            ? sketchColor(arrow.stroke, (color) => resolveStrokeColorHex(color, '#0f172a')) : 'none';
          const fill = arrow.fill ? sketchColor(arrow.fill, (color) => resolveFillColorRgba(color, selected)) : 'none';
          const onClick = selectable ? (event: React.MouseEvent) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            onSelectStatement(statement.id);
          } : undefined;
          const pointerClass = drag ? 'cursor-grab active:cursor-grabbing' : onClick ? 'cursor-pointer' : undefined;
          let offset: string | undefined;
          if (movingPath?.statementId === statement.id) {
            const { dx, dy } = movingPath;
            const [a, b, c, d] = anchorTransform ?? [1, 0, 0, 1];
            offset = `translate(${(a * dx + c * dy) * pxPerCm} ${-(b * dx + d * dy) * pxPerCm})`;
          }
          return (
            <CanvasClipGroup key={statement.id} ids={clipIds} prefix={prefix}>
              <g transform={offset} opacity={unsupportedClip ? 0.45 : undefined}>
                {pointerClass && arrow.stroke && (
                  <polygon points={points} fill="none" stroke="transparent" strokeWidth={10}
                    pointerEvents="stroke" className={pointerClass} onClick={onClick} onPointerDown={drag} />
                )}
                <polygon data-cst-statement-id={statement.id} data-node-shape={arrow.shape} points={points}
                  fill={fill} stroke={stroke} strokeWidth={Math.max(selected ? 2.2 : 0, arrow.lineWidthCm * pxPerCm)}
                  strokeDasharray={arrow.dashed ? '4 3' : undefined}
                  pointerEvents={pointerClass && arrow.fill ? 'fill' : 'none'}
                  className={arrow.fill ? pointerClass : undefined} onClick={onClick} onPointerDown={drag} />
              </g>
            </CanvasClipGroup>
          );
        }
        if (!graph) return null;
        const options = graph.optionsRaw ? parsePgfKeysAst(graph.optionsRaw.slice(1, -1)) : [];
        const color = options.find(({ keyName }) => Object.hasOwn(BASIC_INKS, keyName) || /^[a-z]+!\d/.test(keyName))?.keyName;
        const fillKey = options.find(({ keyName }) => keyName === 'fill');
        const drawKey = options.find(({ keyName }) => keyName === 'draw');
        const hatch = resolveHatchPatternUrl(options.find(({ keyName }) => keyName === 'pattern')?.valueRaw, 'sketch-hatch');
        const filled = hatch !== undefined || (fillKey ? fillKey.valueRaw !== 'none' : graph.action === 'fill' || graph.action === 'filldraw' || graph.action === 'shade' || graph.action === 'shadedraw');
        const drawn = drawKey ? drawKey.valueRaw !== 'none' : graph.action !== 'fill' && graph.action !== 'shade' && graph.action !== 'path';
        if (!filled && !drawn) return null;

        const isSelected = selectedStatementId === statement.id;
        const drag = unsupportedClip ? undefined : getDragHandler?.(statement.id);
        const select = !unsupportedClip && !drag && onSelectStatement ? (event: React.MouseEvent) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          onSelectStatement(statement.id);
        } : undefined;
        const stroke = isSelected
          ? 'var(--tz-link)'
          : drawn ? sketchColor(drawKey?.valueRaw ?? color, (raw) => resolveStrokeColorHex(raw, '#0f172a')) : 'none';
        const fill = hatch ?? (filled ? sketchColor(fillKey?.valueRaw ?? color, (raw) => resolveFillColorRgba(raw ?? 'blue!8', isSelected)) : 'none');
        const localOffset = movingPath?.statementId === statement.id
          ? 'translate(' + (movingPath.dx * pxPerCm) + ' ' + (-movingPath.dy * pxPerCm) + ')'
          : undefined;
        const widthEntry = options.filter(({ keyRaw, valueRaw }) => keyRaw === 'line width'
          || (valueRaw === undefined && SKETCH_STROKE_PRESETS.has(keyRaw))).at(-1);
        const width = widthEntry?.keyRaw;
        const pointerClass = drag ? 'cursor-grab active:cursor-grabbing' : select ? 'cursor-pointer' : undefined;
        const interiorHit = filled || Boolean(drag && interiorDragIds?.has(statement.id));
        return (
          <CanvasClipGroup key={statement.id} ids={clipIds} prefix={prefix}>
            <g transform={[transform, localOffset].filter(Boolean).join(' ') || undefined} opacity={unsupportedClip ? 0.45 : undefined}>
              {(select || drag) && drawn && (
                <path d={d} fill="none" stroke="transparent" strokeWidth={10} strokeLinecap="round"
                  strokeLinejoin="round" pointerEvents="stroke" className={pointerClass} onClick={select} onPointerDown={drag} />
              )}
              <path data-cst-statement-id={statement.id}
                d={d} fill={fill} stroke={stroke} strokeWidth={resolveStrokeWidthPx(width, isSelected ? 2.2 : 1.1)}
                strokeDasharray={options.some(({ keyName }) => keyName === 'dashed' || keyName === 'dotted') ? '4 3' : undefined}
                pointerEvents={(select || drag) && interiorHit ? 'fill' : 'none'}
                className={interiorHit ? pointerClass : undefined} onClick={select} onPointerDown={drag} />
            </g>
          </CanvasClipGroup>
        );
      })}
    </g>
  );
};
