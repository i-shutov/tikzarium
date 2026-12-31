/// <reference lib="webworker" />
import type { TikzStatement } from '../domain/tikz-cst/model';
import { parseTikzCst } from '../domain/tikz-cst/parser';
import { getDirectFillBetweenPattern } from '../domain/directFillBetweenPattern';
import type { DirectFillBetweenPattern } from '../domain/directFillBetweenPattern';

const MAX_SOURCE_ROWS = 80;

export interface PdfSourceListing {
  rows: {
    id: string;
    head: string;
    line: number;
    decidability: TikzStatement['decidability'];
    macroGeometry: boolean;
    directFillPattern: DirectFillBetweenPattern | null;
  }[];
  limited: boolean;
}

self.onmessage = ({ data: source }: MessageEvent<string>) => {
  const document = parseTikzCst(source);
  const rows: PdfSourceListing['rows'] = [];
  function collect(statements: readonly TikzStatement[]) {
    for (const statement of statements) {
      if (rows.length > MAX_SOURCE_ROWS) return;
      rows.push({
        id: statement.id,
        head: statement.head,
        line: statement.span.lineStart,
        decidability: statement.decidability,
        macroGeometry: statement.reason === 'macro-path-geometry',
        directFillPattern: statement.head === '\\tikzfillbetween'
          ? getDirectFillBetweenPattern(source, statement)
          : null,
      });
      collect(statement.children);
    }
  }
  for (const picture of document.pictures) {
    collect(picture.statements);
    if (rows.length > MAX_SOURCE_ROWS) break;
  }
  self.postMessage({
    rows: rows.slice(0, MAX_SOURCE_ROWS),
    limited: document.truncated || rows.length > MAX_SOURCE_ROWS,
  } satisfies PdfSourceListing);
};
