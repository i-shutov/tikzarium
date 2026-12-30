import React, { useId, useMemo } from 'react';
import { parsePgfKeysAst } from '../../domain/tikz-cst';
import { buildCanvasSceneGeometry } from './canvasSceneGeometry';
import type { CanvasSceneGeometry } from './canvasSceneGeometry';
import { resolveFillColorRgba, resolveHatchPatternUrl, resolveStrokeColorHex, resolveStrokeWidthPx } from './CanvasOverlayWidgets';

export interface CanvasCleanSceneLayerProps {
  source: string;
  cmToSvgX: (cm: number) => number;
  cmToSvgY: (cm: number) => number;
  pxPerCm: number;
  geometry?: CanvasSceneGeometry;
  clipPrefix?: string;
  excludedStatementIds?: ReadonlySet<string>;
  onSelectStatement?: (statementId: string) => void;
  getDragHandler?: (statementId: string) => React.PointerEventHandler<SVGPathElement> | undefined;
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

export const CanvasCleanSceneLayer: React.FC<CanvasCleanSceneLayerProps> = ({
  source, cmToSvgX, cmToSvgY, pxPerCm, geometry, clipPrefix, excludedStatementIds,
  onSelectStatement, getDragHandler, movingPath, selectedStatementId = null,
}) => {
  const id = useId();
  const prefix = clipPrefix ?? 'tz-scene-' + id;
  const scene = useMemo(
    () => geometry ?? buildCanvasSceneGeometry(source, cmToSvgX, cmToSvgY, pxPerCm),
    [geometry, source, cmToSvgX, cmToSvgY, pxPerCm],
  );
  if (scene.paths.length === 0 && scene.clips.length === 0) return null;

  return (
    <g data-testid="canvas-clean-scene-layer">
      <defs>
        {scene.clips.map((clip) => (
          <clipPath key={clip.id} id={prefix + '-' + clip.id} clipPathUnits="userSpaceOnUse">
            <path d={clip.d} transform={clip.transform} clipRule={clip.rule} />
          </clipPath>
        ))}
      </defs>
      {scene.paths.map(({ statement, d, graph, transform, clipIds, unsupportedClip }) => {
        if (!graph || excludedStatementIds?.has(statement.id)) return null;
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
        const width = options.find(({ keyName }) => keyName === 'thick' || keyName === 'very thick')?.keyName;
        const pointerClass = drag ? 'cursor-grab active:cursor-grabbing' : select ? 'cursor-pointer' : undefined;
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
                pointerEvents={(select || drag) && filled ? 'fill' : 'none'}
                className={filled ? pointerClass : undefined} onClick={select} onPointerDown={drag} />
            </g>
          </CanvasClipGroup>
        );
      })}
    </g>
  );
};
