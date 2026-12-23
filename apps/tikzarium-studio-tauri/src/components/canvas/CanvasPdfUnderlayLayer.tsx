import React from 'react';

export interface CanvasPdfUnderlayBoundsProps {
  enabled: boolean;
  pngDataUrl: string | null | undefined;
  opacity: number;
  underlayBoundsCm?: [number, number, number, number] | null;
  stageMinXCm: number;
  stageMaxYCm: number;
  baseW: number;
  baseH: number;
  pxPerCm: number;
}

/**
 * Computes exact SVG `(x, y, width, height)` for the authoritative XeLaTeX/LuaLaTeX
 * PDF underlay image using Tier-2 PGF telemetry (`ORIGIN` `\pdfsavepos` + `/CropBox`).
 * Falls back to `(0, 0, baseW, baseH)` only when telemetry bounds are unavailable.
 */
export function computePdfUnderlaySvgRect(
  underlayBoundsCm: [number, number, number, number] | null | undefined,
  stageMinXCm: number,
  stageMaxYCm: number,
  baseW: number,
  baseH: number,
  pxPerCm: number
): { x: number; y: number; width: number; height: number; calibrated: boolean } {
  if (
    underlayBoundsCm &&
    underlayBoundsCm.length === 4 &&
    underlayBoundsCm.every((v) => Number.isFinite(v))
  ) {
    const [minXCm, minYCm, maxXCm, maxYCm] = underlayBoundsCm;
    const widthCm = maxXCm - minXCm;
    const heightCm = maxYCm - minYCm;
    if (widthCm > 0.05 && heightCm > 0.05 && pxPerCm > 0) {
      return {
        x: (minXCm - stageMinXCm) * pxPerCm,
        y: (stageMaxYCm - maxYCm) * pxPerCm,
        width: widthCm * pxPerCm,
        height: heightCm * pxPerCm,
        calibrated: true,
      };
    }
  }
  return { x: 0, y: 0, width: baseW, height: baseH, calibrated: false };
}

export const CanvasPdfUnderlayLayer: React.FC<CanvasPdfUnderlayBoundsProps> = ({
  enabled,
  pngDataUrl,
  opacity,
  underlayBoundsCm,
  stageMinXCm,
  stageMaxYCm,
  baseW,
  baseH,
  pxPerCm,
}) => {
  if (!enabled || !pngDataUrl) return null;
  const rect = computePdfUnderlaySvgRect(
    underlayBoundsCm,
    stageMinXCm,
    stageMaxYCm,
    baseW,
    baseH,
    pxPerCm
  );
  return (
    <image
      data-testid="canvas-real-pdf-underlay"
      data-calibrated={rect.calibrated ? 'true' : 'false'}
      href={pngDataUrl}
      x={rect.x}
      y={rect.y}
      width={rect.width}
      height={rect.height}
      preserveAspectRatio={rect.calibrated ? 'xMidYMid meet' : 'none'}
      opacity={opacity}
      className="pointer-events-none"
    />
  );
};
