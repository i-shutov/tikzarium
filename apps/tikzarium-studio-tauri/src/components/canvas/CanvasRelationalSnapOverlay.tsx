import React, { useMemo } from 'react';
import {
  extractPgfMathEnvFromSource,
  parseCleanNodeSpec,
  parseTikzCst,
  resolveTikzCoord,
} from '../../domain/tikz-cst';
import type { TikzStatement } from '../../domain/tikz-cst';
import type { PgfAxisTelemetry, PgfNodeTelemetry } from '../../domain/sourcePatchEngine';

export interface CanvasRelationalSnapOverlayProps {
  source: string;
  enabled: boolean;
  cmToSvgX: (cm: number) => number;
  cmToSvgY: (cm: number) => number;
  pxPerCm: number;
  telemetryNodes?: PgfNodeTelemetry[];
  telemetryAxes?: PgfAxisTelemetry[];
}

interface SnapNodeItem {
  picIdx: number;
  stmtId: string;
  name: string;
  cx: number;
  cy: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  measuredByTex: boolean;
  anchors: Array<{ k: string; xCm: number; yCm: number }>;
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
  telemetryNodes,
  telemetryAxes,
}) => {
  const nodes = useMemo<SnapNodeItem[]>(() => {
    if (!enabled || !source || source.length > 200_000) return [];
    const texByKey = new Map<string, PgfNodeTelemetry>();
    if (telemetryNodes) {
      for (const tn of telemetryNodes) {
        if (tn.name) texByKey.set(`${tn.picIdx}:${tn.name}`, tn);
      }
    }
    try {
      const doc = parseTikzCst(source);
      const env = extractPgfMathEnvFromSource(source);
      const out: SnapNodeItem[] = [];

      for (let picIdx = 0; picIdx < doc.pictures.length && out.length < 48; picIdx++) {
        const stmts: TikzStatement[] = [];
        collectNodeStatements(doc.pictures[picIdx].statements, stmts);
        const resolvedBoxes = new Map<
          string,
          { cx: number; cy: number; minX: number; minY: number; maxX: number; maxY: number }
        >();

        for (let i = 0; i < stmts.length && out.length < 48; i++) {
          const stmt = stmts[i];
          if (stmt.legacyN1Span) continue;
          const raw = source.slice(stmt.span.start, stmt.span.end);
          const spec = parseCleanNodeSpec(raw, stmt.span.start);
          if (!spec || !spec.name) continue;
          if (!spec.atRaw && spec.fitTargets.length === 0 && !spec.positioning) continue;

          const texHit = texByKey.get(`${picIdx}:${spec.name}`);
          let cx: number | null = null;
          let cy: number | null = null;
          let minX: number | null = null;
          let minY: number | null = null;
          let maxX: number | null = null;
          let maxY: number | null = null;

          if (texHit) {
            cx = texHit.cxCm;
            cy = texHit.cyCm;
            minX = texHit.minXCm;
            minY = texHit.minYCm;
            maxX = texHit.maxXCm;
            maxY = texHit.maxYCm;
          } else if (spec.atRaw) {
            const coord = resolveTikzCoord(spec.atRaw, { env });
            if (coord.ok) {
              cx = coord.x;
              cy = coord.y;
            }
          } else if (spec.positioning) {
            const ref =
              resolvedBoxes.get(spec.positioning.target) ??
              (() => {
                const tr = texByKey.get(`${picIdx}:${spec.positioning!.target}`);
                return tr
                  ? {
                      cx: tr.cxCm,
                      cy: tr.cyCm,
                      minX: tr.minXCm,
                      minY: tr.minYCm,
                      maxX: tr.maxXCm,
                      maxY: tr.maxYCm,
                    }
                  : undefined;
              })();
            if (ref) {
              const d = spec.positioning.distanceCm || 1;
              const dx = spec.positioning.distanceXCm ?? d;
              const dir = spec.positioning.dir;
              cx = ref.cx + (dir.includes('right') ? dx : dir.includes('left') ? -dx : 0);
              cy = ref.cy + (dir.includes('above') ? d : dir.includes('below') ? -d : 0);
            }
          } else if (spec.fitTargets.length > 0) {
            let bMinX = Infinity;
            let bMinY = Infinity;
            let bMaxX = -Infinity;
            let bMaxY = -Infinity;
            for (const targetName of spec.fitTargets) {
              const cleanName = targetName.replace(/^\(|\)$/g, '').split('.')[0].trim();
              const tr = texByKey.get(`${picIdx}:${cleanName}`);
              const rb =
                resolvedBoxes.get(cleanName) ??
                (tr
                  ? {
                      cx: tr.cxCm,
                      cy: tr.cyCm,
                      minX: tr.minXCm,
                      minY: tr.minYCm,
                      maxX: tr.maxXCm,
                      maxY: tr.maxYCm,
                    }
                  : undefined);
              if (rb) {
                bMinX = Math.min(bMinX, rb.minX);
                bMinY = Math.min(bMinY, rb.minY);
                bMaxX = Math.max(bMaxX, rb.maxX);
                bMaxY = Math.max(bMaxY, rb.maxY);
              }
            }
            if (Number.isFinite(bMinX) && Number.isFinite(bMaxX)) {
              const pad = 0.14;
              minX = bMinX - pad;
              minY = bMinY - pad;
              maxX = bMaxX + pad;
              maxY = bMaxY + pad;
              cx = (minX + maxX) / 2;
              cy = (minY + maxY) / 2;
            }
          }

          if (cx === null || cy === null || !Number.isFinite(cx) || !Number.isFinite(cy)) continue;
          const fMinX = minX ?? cx - 0.45;
          const fMinY = minY ?? cy - 0.28;
          const fMaxX = maxX ?? cx + 0.45;
          const fMaxY = maxY ?? cy + 0.28;
          resolvedBoxes.set(spec.name, { cx, cy, minX: fMinX, minY: fMinY, maxX: fMaxX, maxY: fMaxY });

          const texCompass = texHit
            ? texHit.anchors
                .filter((a) =>
                  a.name === 'north' ||
                  a.name === 'south' ||
                  a.name === 'east' ||
                  a.name === 'west'
                )
                .map((a) => ({ k: a.name, xCm: a.xCm, yCm: a.yCm }))
            : [];
          const anchors =
            texCompass.length > 0
              ? texCompass
              : [
                  { k: 'north', xCm: cx, yCm: fMaxY },
                  { k: 'south', xCm: cx, yCm: fMinY },
                  { k: 'east', xCm: fMaxX, yCm: cy },
                  { k: 'west', xCm: fMinX, yCm: cy },
                ];

          out.push({
            picIdx,
            stmtId: stmt.id,
            name: spec.name,
            cx,
            cy,
            minX: fMinX,
            minY: fMinY,
            maxX: fMaxX,
            maxY: fMaxY,
            measuredByTex: Boolean(texHit),
            anchors,
            isFit: spec.fitTargets.length > 0,
            posTarget: spec.positioning?.target,
          });
        }
      }
      return out;
    } catch {
      return [];
    }
  }, [enabled, source, telemetryNodes]);

  if (!enabled || (nodes.length === 0 && (!telemetryAxes || telemetryAxes.length === 0))) {
    return null;
  }

  const centerByPicAndName = new Map(nodes.map((n) => [`${n.picIdx}:${n.name}`, n]));

  return (
    <g
      data-testid="canvas-relational-snap-overlay"
      data-px-per-cm={pxPerCm}
      className="pointer-events-none"
      aria-hidden="true"
    >
      {telemetryAxes?.map((ax) => {
        const x1 = cmToSvgX(ax.swXCm);
        const y1 = cmToSvgY(ax.neYCm);
        const w = Math.max(0, cmToSvgX(ax.neXCm) - x1);
        const h = Math.max(0, cmToSvgY(ax.swYCm) - y1);
        return (
          <rect
            key={`tex-axis-${ax.picIdx}-${ax.axisIdx}`}
            data-testid="canvas-tex-axis-bounds"
            x={x1}
            y={y1}
            width={w}
            height={h}
            fill="none"
            stroke="var(--tz-ok)"
            strokeWidth={0.9}
            strokeDasharray="5 3"
            strokeOpacity={0.55}
          />
        );
      })}
      {nodes.map((node) => {
        const sx = cmToSvgX(node.cx);
        const sy = cmToSvgY(node.cy);
        const bx = cmToSvgX(node.minX);
        const by = cmToSvgY(node.maxY);
        const bw = Math.max(0, cmToSvgX(node.maxX) - bx);
        const bh = Math.max(0, cmToSvgY(node.minY) - by);
        const target = node.posTarget
          ? centerByPicAndName.get(`${node.picIdx}:${node.posTarget}`)
          : undefined;
        const anchorStroke = node.measuredByTex ? 'var(--tz-ok)' : 'var(--tz-link)';
        return (
          <g
            key={`rel-snap-${node.picIdx}-${node.stmtId}`}
            data-tex-telemetry={node.measuredByTex ? 'true' : 'false'}
          >
            {target && (
              <line
                x1={cmToSvgX(target.cx)}
                y1={cmToSvgY(target.cy)}
                x2={sx}
                y2={sy}
                stroke={anchorStroke}
                strokeWidth={0.9}
                strokeDasharray="3 3"
                strokeOpacity={0.55}
              />
            )}
            {node.isFit && (
              <rect
                x={bx - 3}
                y={by - 3}
                width={bw + 6}
                height={bh + 6}
                fill="none"
                stroke={node.measuredByTex ? 'var(--tz-ok)' : 'var(--tz-accent)'}
                strokeWidth={1}
                strokeDasharray="4 2"
                strokeOpacity={0.6}
              />
            )}
            <circle
              cx={sx}
              cy={sy}
              r={2.1}
              fill={node.measuredByTex ? 'var(--tz-ok)' : 'var(--tz-accent)'}
              fillOpacity={0.55}
            />
            {node.anchors.map((pt) => (
              <rect
                key={`${node.name}-${pt.k}`}
                x={cmToSvgX(pt.xCm) - 1.5}
                y={cmToSvgY(pt.yCm) - 1.5}
                width={3}
                height={3}
                fill="var(--tz-window)"
                stroke={anchorStroke}
                strokeWidth={0.8}
                strokeOpacity={0.8}
              />
            ))}
          </g>
        );
      })}
    </g>
  );
};
