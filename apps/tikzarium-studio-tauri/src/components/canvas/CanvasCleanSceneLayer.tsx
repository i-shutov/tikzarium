import React, { useMemo } from 'react';
import {
  affineToSvgTransform,
  buildPathSvgD,
  computeScopeCtmStack,
  extractPgfMathEnvFromSource,
  parsePathActionGraph,
  parseTikzCst,
} from '../../domain/tikz-cst';
import type { TikzStatement } from '../../domain/tikz-cst';

export interface CanvasCleanSceneLayerProps {
  source: string;
  cmToSvgX: (cm: number) => number;
  cmToSvgY: (cm: number) => number;
  pxPerCm: number;
  onSelectStatement?: (statementId: string) => void;
  selectedStatementId?: string | null;
}

interface CleanScenePathItem {
  statementId: string;
  d: string;
  stroke: string;
  fill: string;
  dashed: boolean;
  svgTransform?: string;
}

function flattenPathStatements(list: readonly TikzStatement[], out: TikzStatement[]): void {
  for (let i = 0; i < list.length; i++) {
    const stmt = list[i];
    if (stmt.kind === 'path') {
      out.push(stmt);
    }
    if (stmt.children.length > 0) {
      flattenPathStatements(stmt.children, out);
    }
  }
}

/**
 * Wave TS-4: Renders clean CST `\draw`/`\fill`/`\path` statements directly from pure `.tex`
 * (including heterogeneous `PathActionGraph` segments and scope CTM transforms) as a
 * non-destructive vector overlay inside the Canvas SVG sheet.
 */
export const CanvasCleanSceneLayer: React.FC<CanvasCleanSceneLayerProps> = ({
  source,
  cmToSvgX,
  cmToSvgY,
  pxPerCm,
  onSelectStatement,
  selectedStatementId = null,
}) => {
  const items = useMemo<CleanScenePathItem[]>(() => {
    if (!source || source.length > 200_000) return [];
    const doc = parseTikzCst(source);
    const env = extractPgfMathEnvFromSource(source);
    const ctmMap = computeScopeCtmStack(source);
    const pathStmts: TikzStatement[] = [];
    for (let i = 0; i < doc.pictures.length; i++) {
      flattenPathStatements(doc.pictures[i].statements, pathStmts);
    }

    const out: CleanScenePathItem[] = [];
    const cmToSvg = (x: number, y: number) => ({ x: cmToSvgX(x), y: cmToSvgY(y) });

    for (let i = 0; i < pathStmts.length && out.length < 128; i++) {
      const stmt = pathStmts[i];
      if (stmt.legacyN1Span) continue; // Legacy n1 primitives are already drawn by the primary layer.
      const raw = source.slice(stmt.span.start, stmt.span.end);
      const graph = parsePathActionGraph(raw, stmt.span.start);
      if (!graph || graph.action === 'clip' || graph.action === 'useasboundingbox') continue;

      const ctmState = ctmMap[stmt.id];
      const d = buildPathSvgD(graph, { env }, cmToSvg);
      if (!d) continue;

      const opts = graph.optionsRaw ?? '';
      const isSelected = selectedStatementId === stmt.id;
      const stroke = isSelected
        ? 'var(--tz-link)'
        : graph.action === 'fill'
          ? 'none'
          : 'var(--tz-muted)';
      const fill =
        graph.action === 'fill' || graph.action === 'filldraw'
          ? 'var(--tz-inset)'
          : 'none';
      const dashed = opts.includes('dashed') || opts.includes('dotted');
      let svgTransform: string | undefined;
      if (ctmState && ctmState.ctm) {
        const [a, b, c, dd, tx, ty] = ctmState.ctm;
        const minX = cmToSvgX(0) / -pxPerCm;
        const maxY = cmToSvgY(0) / pxPerCm;
        const isIdentity =
          Math.abs(a - 1) < 1e-9 &&
          Math.abs(b) < 1e-9 &&
          Math.abs(c) < 1e-9 &&
          Math.abs(dd - 1) < 1e-9 &&
          Math.abs(tx) < 1e-9 &&
          Math.abs(ty) < 1e-9;
        if (!isIdentity) {
          svgTransform = affineToSvgTransform([
            a,
            -b,
            -c,
            dd,
            (a * minX + c * maxY + tx - minX) * pxPerCm,
            (maxY - b * minX - dd * maxY - ty) * pxPerCm,
          ]);
        }
      }

      out.push({
        statementId: stmt.id,
        d,
        stroke,
        fill,
        dashed,
        svgTransform: svgTransform === 'matrix(1 0 0 1 0 0)' ? undefined : svgTransform,
      });
    }
    return out;
  }, [source, cmToSvgX, cmToSvgY, pxPerCm, selectedStatementId]);

  if (items.length === 0) return null;

  return (
    <g data-testid="canvas-clean-scene-layer">
      {items.map((item) => {
        const isSel = selectedStatementId === item.statementId;
        return (
          <g key={item.statementId} transform={item.svgTransform}>
            {onSelectStatement && (
              <path
                d={item.d}
                fill="none"
                stroke="transparent"
                strokeWidth={10}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="stroke"
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectStatement(item.statementId);
                }}
              />
            )}
            <path
              data-cst-statement-id={item.statementId}
              d={item.d}
              fill={item.fill}
              stroke={item.stroke}
              strokeWidth={isSel ? 2.2 : 1.1}
              strokeDasharray={item.dashed ? '4 3' : undefined}
              pointerEvents={onSelectStatement ? 'visibleStroke' : 'none'}
              style={onSelectStatement ? { cursor: 'pointer' } : undefined}
              onClick={
                onSelectStatement
                  ? (e) => {
                      e.stopPropagation();
                      onSelectStatement(item.statementId);
                    }
                  : undefined
              }
            />
          </g>
        );
      })}
    </g>
  );
};
