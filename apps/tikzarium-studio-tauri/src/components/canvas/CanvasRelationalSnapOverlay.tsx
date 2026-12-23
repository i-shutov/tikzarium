import React, { useMemo } from 'react';
import {
  extractPgfMathEnvFromSource,
  parseCleanNodeSpec,
  parseTikzCst,
  resolveTikzCoord,
} from '../../domain/tikz-cst';
import type { TikzStatement } from '../../domain/tikz-cst';

export interface CanvasRelationalSnapOverlayProps {
  source: string;
  enabled: boolean;
  cmToSvgX: (cm: number) => number;
  cmToSvgY: (cm: number) => number;
  pxPerCm: number;
}

interface SnapNodeItem {
  picIdx: number;
  stmtId: string;
  name: string;
  cx: number;
  cy: number;
  halfW: number;
  halfH: number;
  isFit: boolean;
  posTarget?: string;
}

function collectNodeStatements(list: readonly TikzStatement[], out: TikzStatement[]): void {
  for (let i = 0; i < list.length; i++) {
    const stmt = list[i];
    if (stmt.kind === 'node') out.push(stmt);
    if (stmt.children.length > 0) collectNodeStatements(stmt.children, out);
  }
}

/**
 * Wave TS-5: Non-blocking magnetic compass anchors (.center/.north/.south/.east/.west)
 * and relational `positioning`/`fit` indicators parsed directly from clean `.tex` CST.
 */
export const CanvasRelationalSnapOverlay: React.FC<CanvasRelationalSnapOverlayProps> = ({
  source,
  enabled,
  cmToSvgX,
  cmToSvgY,
  pxPerCm,
}) => {
  const nodes = useMemo<SnapNodeItem[]>(() => {
    if (!enabled || !source || source.length > 200_000) return [];
    try {
      const doc = parseTikzCst(source);
      const env = extractPgfMathEnvFromSource(source);
      const out: SnapNodeItem[] = [];

      for (let picIdx = 0; picIdx < doc.pictures.length && out.length < 48; picIdx++) {
        const stmts: TikzStatement[] = [];
        collectNodeStatements(doc.pictures[picIdx].statements, stmts);
        const resolvedCenters = new Map<string, { x: number; y: number }>();

        for (let i = 0; i < stmts.length && out.length < 48; i++) {
          const stmt = stmts[i];
          if (stmt.legacyN1Span) continue;
          const raw = source.slice(stmt.span.start, stmt.span.end);
          const spec = parseCleanNodeSpec(raw, stmt.span.start);
          if (!spec || !spec.name) continue;
          if (!spec.atRaw && spec.fitTargets.length === 0 && !spec.positioning) continue;

          let cx: number | null = null;
          let cy: number | null = null;
          if (spec.atRaw) {
            const coord = resolveTikzCoord(spec.atRaw, { env });
            if (coord.ok) {
              cx = coord.x;
              cy = coord.y;
            }
          } else if (spec.positioning) {
            const ref = resolvedCenters.get(spec.positioning.target);
            if (ref) {
              const d = spec.positioning.distanceCm || 1;
              const dx = spec.positioning.distanceXCm ?? d;
              const dir = spec.positioning.dir;
              cx = ref.x + (dir.includes('right') ? dx : dir.includes('left') ? -dx : 0);
              cy = ref.y + (dir.includes('above') ? d : dir.includes('below') ? -d : 0);
            }
          }

          if (cx === null || cy === null || !Number.isFinite(cx) || !Number.isFinite(cy)) continue;
          resolvedCenters.set(spec.name, { x: cx, y: cy });

          out.push({
            picIdx,
            stmtId: stmt.id,
            name: spec.name,
            cx,
            cy,
            halfW: 0.45,
            halfH: 0.28,
            isFit: spec.fitTargets.length > 0,
            posTarget: spec.positioning?.target,
          });
        }
      }
      return out;
    } catch {
      return [];
    }
  }, [enabled, source]);

  if (!enabled || nodes.length === 0) return null;

  const centerByPicAndName = new Map(nodes.map((n) => [`${n.picIdx}:${n.name}`, n]));

  return (
    <g
      data-testid="canvas-relational-snap-overlay"
      className="pointer-events-none"
      aria-hidden="true"
    >
      {nodes.map((node) => {
        const sx = cmToSvgX(node.cx);
        const sy = cmToSvgY(node.cy);
        const hw = node.halfW * pxPerCm;
        const hh = node.halfH * pxPerCm;
        const target = node.posTarget
          ? centerByPicAndName.get(`${node.picIdx}:${node.posTarget}`)
          : undefined;
        const compass = [
          { k: 'north', x: sx, y: sy - hh },
          { k: 'south', x: sx, y: sy + hh },
          { k: 'east', x: sx + hw, y: sy },
          { k: 'west', x: sx - hw, y: sy },
        ];
        return (
          <g key={`rel-snap-${node.picIdx}-${node.stmtId}`}>
            {target && (
              <line
                x1={cmToSvgX(target.cx)}
                y1={cmToSvgY(target.cy)}
                x2={sx}
                y2={sy}
                stroke="var(--tz-link)"
                strokeWidth={0.9}
                strokeDasharray="3 3"
                strokeOpacity={0.55}
              />
            )}
            {node.isFit && (
              <rect
                x={sx - hw - 4}
                y={sy - hh - 4}
                width={(hw + 4) * 2}
                height={(hh + 4) * 2}
                fill="none"
                stroke="var(--tz-accent)"
                strokeWidth={1}
                strokeDasharray="4 2"
                strokeOpacity={0.5}
              />
            )}
            <circle
              cx={sx}
              cy={sy}
              r={2.1}
              fill="var(--tz-accent)"
              fillOpacity={0.45}
            />
            {compass.map((pt) => (
              <rect
                key={`${node.name}-${pt.k}`}
                x={pt.x - 1.5}
                y={pt.y - 1.5}
                width={3}
                height={3}
                fill="var(--tz-window)"
                stroke="var(--tz-link)"
                strokeWidth={0.8}
                strokeOpacity={0.7}
              />
            ))}
          </g>
        );
      })}
    </g>
  );
};
