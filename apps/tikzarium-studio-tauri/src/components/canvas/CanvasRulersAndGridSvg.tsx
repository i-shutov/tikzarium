import React from 'react';

export interface CanvasRulersAndGridSvgProps {
  gridMode: 'cartesian' | 'polar' | 'isometric';
  gridOpacity: number;
  baseW: number;
  baseH: number;
  pxPerCm: number;
  minXCm: number;
  minYCm: number;
  gridOriginCm: { x: number; y: number };
  xTickIntegers: number[];
  yTickIntegers: number[];
  cmToSvgX: (cm: number) => number;
  cmToSvgY: (cm: number) => number;
}

/**
 * MOD-03: Extracted Z1 coordinate grid (Cartesian / Polar r-theta / Isometric 30 deg)
 * and non-duplicated centimeter rulers from CanvasStage.tsx.
 */
export const CanvasRulersAndGridSvg: React.FC<CanvasRulersAndGridSvgProps> = ({
  gridMode,
  gridOpacity,
  baseW,
  baseH,
  pxPerCm,
  minXCm,
  minYCm,
  gridOriginCm,
  xTickIntegers,
  yTickIntegers,
  cmToSvgX,
  cmToSvgY,
}) => (
  <g data-testid="canvas-grid-layer" opacity={gridOpacity}>
    {gridMode === 'cartesian' && (
      <rect
        data-bg-surface="true"
        x={-baseW}
        y={-baseH}
        width={baseW * 3}
        height={baseH * 3}
        fill="url(#cm-grid)"
      />
    )}

    {gridMode === 'polar' && (
      <g data-testid="canvas-polar-grid" className="pointer-events-none">
        {[0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((rCm) => (
          <circle
            key={`pr-${rCm}`}
            cx={cmToSvgX(gridOriginCm.x)}
            cy={cmToSvgY(gridOriginCm.y)}
            r={rCm * pxPerCm}
            fill="none"
            stroke={Number.isInteger(rCm) ? '#cbd5e1' : '#f1f5f9'}
            strokeWidth={Number.isInteger(rCm) ? 1 : 0.75}
          />
        ))}
        {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const ox = cmToSvgX(gridOriginCm.x);
          const oy = cmToSvgY(gridOriginCm.y);
          return (
            <line
              key={`pa-${deg}`}
              x1={ox}
              y1={oy}
              x2={ox + Math.cos(rad) * 480}
              y2={oy - Math.sin(rad) * 480}
              stroke={deg % 90 === 0 ? '#cbd5e1' : '#e2e8f0'}
              strokeWidth={deg % 90 === 0 ? 1 : 0.7}
            />
          );
        })}
      </g>
    )}

    {gridMode === 'isometric' && (
      <g data-testid="canvas-isometric-grid" className="pointer-events-none">
        {Array.from({ length: 21 }, (_, idx) => idx - 10).map((k) => {
          const yOff = k * 50;
          const dx = 700;
          const dy = dx * Math.tan(Math.PI / 6);
          const cx = cmToSvgX(gridOriginCm.x);
          const cy = cmToSvgY(gridOriginCm.y) + yOff;
          return (
            <g key={`iso-${k}`}>
              <line x1={cx - dx} y1={cy + dy} x2={cx + dx} y2={cy - dy} stroke="#e2e8f0" strokeWidth={0.8} />
              <line x1={cx - dx} y1={cy - dy} x2={cx + dx} y2={cy + dy} stroke="#e2e8f0" strokeWidth={0.8} />
            </g>
          );
        })}
      </g>
    )}

    {minXCm < 0 && (
      <line
        x1={cmToSvgX(0)}
        y1={0}
        x2={cmToSvgX(0)}
        y2={baseH}
        stroke="#94a3b8"
        strokeWidth={1.3}
        strokeDasharray="4 3"
        className="pointer-events-none"
      />
    )}
    {minYCm < 0 && (
      <line
        x1={0}
        y1={cmToSvgY(0)}
        x2={baseW}
        y2={cmToSvgY(0)}
        stroke="#94a3b8"
        strokeWidth={1.3}
        strokeDasharray="4 3"
        className="pointer-events-none"
      />
    )}

    {xTickIntegers.map((cm, idx) => {
      const isLast = idx === xTickIntegers.length - 1;
      return (
        <text
          key={`x-${cm}`}
          x={cmToSvgX(cm) + 4}
          y={baseH - 5}
          fontSize={10.5}
          fontFamily="var(--font-sans)"
          style={{ fontVariantNumeric: 'tabular-nums' }}
          fill="var(--tz-muted)"
          className="pointer-events-none"
        >
          {isLast ? `${cm} см` : String(cm)}
        </text>
      );
    })}
    {yTickIntegers
      .filter((cm) => {
        if (cm === 0 && xTickIntegers.includes(0)) return false;
        if (cmToSvgY(cm) > baseH - 18) return false;
        return true;
      })
      .map((cm, idx) => {
        const isLast = idx === yTickIntegers.filter((c) => !(c === 0 && xTickIntegers.includes(0)) && cmToSvgY(c) <= baseH - 18).length - 1;
        return (
          <text
            key={`y-${cm}`}
            x={4}
            y={cmToSvgY(cm) - 4}
            fontSize={10.5}
            fontFamily="var(--font-sans)"
            style={{ fontVariantNumeric: 'tabular-nums' }}
            fill="var(--tz-muted)"
            className="pointer-events-none"
          >
            {isLast ? `${cm} см` : String(cm)}
          </text>
        );
      })}
  </g>
);
