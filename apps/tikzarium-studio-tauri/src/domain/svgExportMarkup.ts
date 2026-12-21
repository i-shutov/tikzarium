/**
 * MOD-02: Lightweight standalone vector SVG markup generator extracted from
 * PublicationAndHistoryModals.tsx so App.tsx does not eagerly pull secondary
 * modal chunks into the initial bundle.
 */
import type { OwnedPrimitive } from './tikzEngine';
import { parseDimensionToCm, parsePolyPointsList } from './tikzEngine';
import { buildSvgDecorationPath } from './advancedCadBundle';

export function buildStandaloneVectorSvgMarkup(primitives: OwnedPrimitive[]): string {
  const w = 620;
  const h = 380;
  const cmX = (cm: number) => +(cm * 100).toFixed(1);
  const cmY = (cm: number) => +((3.8 - cm) * 100).toFixed(1);

  const elements = primitives.map((p) => {
    const v = p.values;
    const stroke =
      v.stroke_color === 'blue!75!black'
        ? '#1d4ed8'
        : v.stroke_color === 'red!75!black'
          ? '#b91c1c'
          : v.stroke_color === 'teal!80!black'
            ? '#0f766e'
            : v.stroke_color === 'orange!85!black'
              ? '#c2410c'
              : v.stroke_color === 'violet!80!black'
                ? '#6d28d9'
                : v.stroke_color === 'oiBlue'
                  ? '#0072B2'
                  : v.stroke_color === 'oiVermilion'
                    ? '#D55E00'
                    : v.stroke_color === 'oiBluishGreen'
                      ? '#009E73'
                      : v.stroke_color === 'oiOrange'
                        ? '#E69F00'
                        : v.stroke_color === 'oiPurple'
                          ? '#CC79A7'
                          : v.stroke_color === 'oiSkyBlue'
                            ? '#56B4E9'
                            : '#0f172a';
    const sw =
      v.stroke_width === 'thin'
        ? 1.2
        : v.stroke_width === 'semithick'
          ? 1.9
          : v.stroke_width === 'thick'
            ? 2.7
            : v.stroke_width === 'very thick'
              ? 3.8
              : 1.9;
    const dash =
      v.line_style === 'dashed'
        ? ' stroke-dasharray="7 4"'
        : v.line_style === 'dotted'
          ? ' stroke-dasharray="2 3"'
          : '';
    const fill =
      v.fill_color === 'cyan!10'
        ? 'rgba(6,182,212,0.16)'
        : v.fill_color === 'blue!8' || v.fill_color === 'oiBlue!12'
          ? 'rgba(0,114,178,0.14)'
          : v.fill_color === 'emerald!10' || v.fill_color === 'oiBluishGreen!12'
            ? 'rgba(0,158,115,0.15)'
            : v.fill_color === 'amber!14' || v.fill_color === 'oiOrange!14'
              ? 'rgba(230,159,0,0.18)'
              : v.fill_color === 'rose!10' || v.fill_color === 'oiVermilion!12'
                ? 'rgba(213,94,0,0.15)'
                : 'none';

    const hatchFill =
      v.hatch_pattern === 'north east lines'
        ? 'url(#pub-hatch-ne)'
        : v.hatch_pattern === 'north west lines'
          ? 'url(#pub-hatch-nw)'
          : v.hatch_pattern === 'crosshatch'
            ? 'url(#pub-hatch-cross)'
            : v.hatch_pattern === 'dots'
              ? 'url(#pub-hatch-dots)'
              : v.hatch_pattern === 'horizontal lines'
                ? 'url(#pub-hatch-horiz)'
                : fill;

    switch (p.tool) {
      case 'line':
      case 'arrow': {
        if (v.poly_points) {
          const pts = parsePolyPointsList(v.poly_points);
          if (pts.length >= 2) {
            const polyStr = pts.map((pt) => `${cmX(pt.xCm)},${cmY(pt.yCm)}`).join(' ');
            if (v.poly_closed === 'cycle') {
              return `  <polygon points="${polyStr}" fill="${hatchFill}" stroke="${stroke}" stroke-width="${sw}"${dash} />`;
            }
            return `  <polyline points="${polyStr}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`;
          }
        }
        const x1 = cmX(parseDimensionToCm(v.start_x) ?? 0.5);
        const y1 = cmY(parseDimensionToCm(v.start_y) ?? 0.5);
        const x2 = cmX(parseDimensionToCm(v.end_x) ?? 2.5);
        const y2 = cmY(parseDimensionToCm(v.end_y) ?? 1.5);
        if (v.decoration_kind) {
          const d = buildSvgDecorationPath(x1, y1, x2, y2, v.decoration_kind);
          return `  <path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" />`;
        }
        const marker = p.tool === 'arrow' ? ' marker-end="url(#pub-arrow)"' : '';
        if (v.routing === '|-') {
          return `  <polyline points="${x1},${y1} ${x1},${y2} ${x2},${y2}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash}${marker} />`;
        }
        if (v.routing === '-|') {
          return `  <polyline points="${x1},${y1} ${x2},${y1} ${x2},${y2}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash}${marker} />`;
        }
        return `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${sw}"${dash}${marker} />`;
      }
      case 'rectangle': {
        const ax = cmX(parseDimensionToCm(v.start_x) ?? 0.8);
        const ay = cmY(parseDimensionToCm(v.start_y) ?? 0.6);
        const bx = cmX(parseDimensionToCm(v.end_x) ?? 3.0);
        const by = cmY(parseDimensionToCm(v.end_y) ?? 2.0);
        return `  <rect x="${Math.min(ax, bx)}" y="${Math.min(ay, by)}" width="${Math.abs(bx - ax)}" height="${Math.abs(by - ay)}" fill="${hatchFill}" stroke="${stroke}" stroke-width="${sw}"${dash} />`;
      }
      case 'circle': {
        const cx = cmX(parseDimensionToCm(v.center_x) ?? 2.0);
        const cy = cmY(parseDimensionToCm(v.center_y) ?? 1.5);
        const r = +((parseDimensionToCm(v.radius) ?? 0.6) * 100).toFixed(1);
        return `  <circle cx="${cx}" cy="${cy}" r="${r}" fill="${hatchFill}" stroke="${stroke}" stroke-width="${sw}"${dash} />`;
      }
      case 'cubic': {
        const sx = cmX(parseDimensionToCm(v.start_x) ?? 0.6);
        const sy = cmY(parseDimensionToCm(v.start_y) ?? 0.8);
        const c1x = cmX(parseDimensionToCm(v.control1_x) ?? 1.6);
        const c1y = cmY(parseDimensionToCm(v.control1_y) ?? 2.4);
        const c2x = cmX(parseDimensionToCm(v.control2_x) ?? 3.2);
        const c2y = cmY(parseDimensionToCm(v.control2_y) ?? 2.4);
        const ex = cmX(parseDimensionToCm(v.end_x) ?? 4.4);
        const ey = cmY(parseDimensionToCm(v.end_y) ?? 1.1);
        return `  <path d="M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`;
      }
      case 'node': {
        const nx = cmX(parseDimensionToCm(v.x) ?? 2.4);
        const ny = cmY(parseDimensionToCm(v.y) ?? 2.0);
        const txt = (v.content ?? 'A')
          .replace(/\\text\{([^}]*)\}/g, '$1')
          .replace(/\\mathrm\{([^}]*)\}/g, '$1')
          .replace(/\\,/g, ' ')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;');
        return `  <text x="${nx}" y="${ny + 4}" text-anchor="middle" font-family="Georgia, serif" font-size="14" fill="${stroke}">${txt}</text>`;
      }
    }
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`,
    '  <defs>',
    '    <marker id="pub-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">',
    '      <path d="M 0 1.5 L 10 5 L 0 8.5 L 2.2 5 z" fill="#0f172a" />',
    '    </marker>',
    '    <pattern id="pub-hatch-ne" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4" stroke="#475569" stroke-width="1"/></pattern>',
    '    <pattern id="pub-hatch-nw" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M-2,6 l4,4 M0,0 l8,8 M6,-2 l4,4" stroke="#475569" stroke-width="1"/></pattern>',
    '    <pattern id="pub-hatch-cross" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0,8 l8,-8 M0,0 l8,8" stroke="#64748b" stroke-width="0.9"/></pattern>',
    '    <pattern id="pub-hatch-dots" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1" fill="#475569"/></pattern>',
    '    <pattern id="pub-hatch-horiz" width="8" height="6" patternUnits="userSpaceOnUse"><line x1="0" y1="3" x2="8" y2="3" stroke="#475569" stroke-width="1"/></pattern>',
    '  </defs>',
    `  <rect width="${w}" height="${h}" fill="#ffffff" />`,
    ...elements,
    '</svg>',
  ].join('\n');
}
