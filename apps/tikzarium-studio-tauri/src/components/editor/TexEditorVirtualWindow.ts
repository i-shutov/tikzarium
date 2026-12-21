/**
 * MOD-03 / MOD-10: Pure fixed-row virtual window math for TexSourceEditor
 * gutter and syntax backdrop on 10k / 100k line buffers.
 */
export interface FixedRowVirtualWindow {
  virtualized: boolean;
  startIdx: number;
  endIdx: number; // exclusive
  topSpacerPx: number;
  bottomSpacerPx: number;
  renderedRows: number;
  totalHeightPx: number;
}

export function computeFixedRowVirtualWindow(
  totalLines: number,
  scrollTopPx: number,
  lineHeightPx: number,
  softWrap: boolean,
  threshold = 300,
  windowRows = 220
): FixedRowVirtualWindow {
  const safeTotal = Math.max(0, Math.floor(totalLines));
  const safeLineH = Math.max(1, lineHeightPx);
  const totalHeightPx = safeTotal * safeLineH;

  if (softWrap || safeTotal <= threshold) {
    return {
      virtualized: false,
      startIdx: 0,
      endIdx: safeTotal,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      renderedRows: safeTotal,
      totalHeightPx,
    };
  }

  const maxRows = Math.max(1, Math.min(safeTotal, Math.floor(windowRows)));
  const overscan = Math.min(36, Math.floor(maxRows / 5));
  const firstVisible = Math.max(0, Math.floor(Math.max(0, scrollTopPx) / safeLineH));
  const maxStart = Math.max(0, safeTotal - maxRows);
  const startIdx = Math.max(0, Math.min(maxStart, firstVisible - overscan));
  const endIdx = Math.min(safeTotal, startIdx + maxRows);
  const renderedRows = endIdx - startIdx;

  return {
    virtualized: true,
    startIdx,
    endIdx,
    topSpacerPx: startIdx * safeLineH,
    bottomSpacerPx: (safeTotal - endIdx) * safeLineH,
    renderedRows,
    totalHeightPx,
  };
}
