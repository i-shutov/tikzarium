import React from 'react';
import { Crosshair } from 'lucide-react';

/**
 * MOD-03: Pure styling helpers and lightweight SVG/footer overlay widgets extracted
 * from CanvasStage.tsx to keep canvas rendering modular and maintainable.
 */

export function resolveStrokeColorHex(rawColor: string | undefined, defaultColor: string): string {
  if (rawColor && (rawColor.startsWith('#') || rawColor.startsWith('rgb'))) {
    return rawColor;
  }
  switch (rawColor) {
    case 'blue!75!black':
      return '#1d4ed8';
    case 'red!75!black':
      return '#b91c1c';
    case 'teal!80!black':
      return '#0f766e';
    case 'orange!85!black':
      return '#c2410c';
    case 'violet!80!black':
      return '#6d28d9';
    case 'oiBlue':
      return '#0072B2';
    case 'oiVermilion':
      return '#D55E00';
    case 'oiBluishGreen':
      return '#009E73';
    case 'oiOrange':
      return '#E69F00';
    case 'oiPurple':
      return '#CC79A7';
    case 'oiSkyBlue':
      return '#56B4E9';
    case 'black':
      return '#0f172a';
    default:
      return defaultColor;
  }
}

export function resolveFillColorRgba(rawFill: string | undefined, isSelected: boolean): string {
  if (rawFill && (rawFill.startsWith('#') || rawFill.startsWith('rgb'))) {
    return rawFill;
  }
  switch (rawFill) {
    case 'cyan!10':
      return 'rgba(6, 182, 212, 0.18)';
    case 'blue!8':
      return 'rgba(37, 99, 235, 0.14)';
    case 'emerald!10':
      return 'rgba(16, 185, 129, 0.16)';
    case 'amber!14':
      return 'rgba(245, 158, 11, 0.20)';
    case 'rose!10':
      return 'rgba(244, 63, 94, 0.16)';
    case 'slate!12':
      return 'rgba(100, 116, 139, 0.18)';
    case 'oiBlue!12':
      return 'rgba(0, 114, 178, 0.16)';
    case 'oiVermilion!12':
      return 'rgba(213, 94, 0, 0.16)';
    case 'oiBluishGreen!12':
      return 'rgba(0, 158, 115, 0.16)';
    case 'oiOrange!14':
      return 'rgba(230, 159, 0, 0.20)';
    case 'none':
      return 'none';
    default:
      return isSelected ? 'rgba(2, 132, 199, 0.08)' : 'rgba(148, 163, 184, 0.03)';
  }
}

export function resolveStrokeWidthPx(rawWidth: string | undefined, base: number): number {
  switch (rawWidth) {
    case 'thin':
      return Math.max(1.1, base - 0.6);
    case 'semithick':
      return base;
    case 'thick':
      return base + 0.85;
    case 'very thick':
      return base + 1.8;
    default:
      return base;
  }
}

export function resolveDashArray(rawStyle: string | undefined): string | undefined {
  if (rawStyle === 'dashed') return '7 4';
  if (rawStyle === 'dotted') return '2.2 3.2';
  return undefined;
}

export const CanvasPdfHatchDefs: React.FC = () => (
  <defs>
    <marker
      id="pdf-arrow"
      viewBox="0 0 10 10"
      refX="8.5"
      refY="5"
      markerWidth="6.5"
      markerHeight="6.5"
      orient="auto-start-reverse"
    >
      <path d="M 0 1.5 L 10 5 L 0 8.5 L 2.2 5 z" fill="#000000" />
    </marker>
    <pattern id="pdf-hatch-ne" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4" stroke="#1e293b" strokeWidth="1" />
    </pattern>
    <pattern id="pdf-hatch-nw" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M-2,6 l4,4 M0,0 l8,8 M6,-2 l4,4" stroke="#1e293b" strokeWidth="1" />
    </pattern>
    <pattern id="pdf-hatch-cross" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M0,8 l8,-8 M0,0 l8,8" stroke="#334155" strokeWidth="0.9" />
    </pattern>
    <pattern id="pdf-hatch-dots" width="6" height="6" patternUnits="userSpaceOnUse">
      <circle cx="3" cy="3" r="1" fill="#1e293b" />
    </pattern>
    <pattern id="pdf-hatch-horiz" width="8" height="6" patternUnits="userSpaceOnUse">
      <line x1="0" y1="3" x2="8" y2="3" stroke="#1e293b" strokeWidth="1" />
    </pattern>
  </defs>
);

import { extractPgfLayersAndClips, parseTikzCoordLiteralToCm } from '../../domain/tikz-cst';

export interface ParsedClipSvgDef {
  id: string;
  kind: 'rect' | 'circle';
  xCm: number;
  yCm: number;
  wCm: number;
  hCm: number;
  rCm: number;
}

/**
 * Extracts literal rectangle/circle `\clip` definitions for SVG `<clipPath>` rendering (SC-GEO-007).
 */
export function extractLiteralClipSvgDefs(source: string): ParsedClipSvgDef[] {
  const { clipStatements } = extractPgfLayersAndClips(source);
  const out: ParsedClipSvgDef[] = [];
  for (let i = 0; i < clipStatements.length; i++) {
    const raw = clipStatements[i].rawCommand;
    const rectMatch =
      /\(\s*([^,()]+)\s*,\s*([^,()]+)\s*\)\s*rectangle\s*\(\s*([^,()]+)\s*,\s*([^,()]+)\s*\)/.exec(
        raw
      );
    if (rectMatch) {
      const x1 = parseTikzCoordLiteralToCm(rectMatch[1]);
      const y1 = parseTikzCoordLiteralToCm(rectMatch[2]);
      const x2 = parseTikzCoordLiteralToCm(rectMatch[3]);
      const y2 = parseTikzCoordLiteralToCm(rectMatch[4]);
      if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
        out.push({
          id: `tz-clip-${clipStatements[i].statementId}`,
          kind: 'rect',
          xCm: Math.min(x1, x2),
          yCm: Math.min(y1, y2),
          wCm: Math.abs(x2 - x1),
          hCm: Math.abs(y2 - y1),
          rCm: 0,
        });
      }
      continue;
    }
    const circMatch =
      /\(\s*([^,()]+)\s*,\s*([^,()]+)\s*\)\s*circle\s*(?:\[\s*radius\s*=\s*([^\]]+)\s*\]|\(\s*([^)]+)\s*\))/.exec(
        raw
      );
    if (circMatch) {
      const cx = parseTikzCoordLiteralToCm(circMatch[1]);
      const cy = parseTikzCoordLiteralToCm(circMatch[2]);
      const r = parseTikzCoordLiteralToCm(circMatch[3] ?? circMatch[4]);
      if (cx !== null && cy !== null && r !== null && r > 0) {
        out.push({
          id: `tz-clip-${clipStatements[i].statementId}`,
          kind: 'circle',
          xCm: cx,
          yCm: cy,
          wCm: r * 2,
          hCm: r * 2,
          rCm: r,
        });
      }
    }
  }
  return out;
}

export const CanvasScopedClipsDefs: React.FC<{
  source: string;
  cmToSvgX: (cm: number) => number;
  cmToSvgY: (cm: number) => number;
  pxPerCm: number;
}> = ({ source, cmToSvgX, cmToSvgY, pxPerCm }) => {
  const defs = extractLiteralClipSvgDefs(source);
  if (defs.length === 0) return null;
  return (
    <defs>
      {defs.map((d) =>
        d.kind === 'rect' ? (
          <clipPath key={d.id} id={d.id}>
            <rect
              x={cmToSvgX(d.xCm)}
              y={cmToSvgY(d.yCm + d.hCm)}
              width={d.wCm * pxPerCm}
              height={d.hCm * pxPerCm}
            />
          </clipPath>
        ) : (
          <clipPath key={d.id} id={d.id}>
            <circle cx={cmToSvgX(d.xCm)} cy={cmToSvgY(d.yCm)} r={d.rCm * pxPerCm} />
          </clipPath>
        )
      )}
    </defs>
  );
};

export const CanvasSyncTexFooter: React.FC<{ builtAt: string | null }> = ({ builtAt }) => (
  <div className="mt-2 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
    <span className="inline-flex items-center gap-1">
      <Crosshair className="w-3 h-3 text-[var(--tz-info)]" />
      <span>SyncTeX: кликните по фигуре или подписи в PDF для перехода к строке .tex</span>
    </span>
    <span>{builtAt ?? ''}</span>
  </div>
);
