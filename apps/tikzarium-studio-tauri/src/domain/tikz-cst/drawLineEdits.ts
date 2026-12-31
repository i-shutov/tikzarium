import type { TikzStatement } from './model';
import { parseLiteralCalcInterpolation, parsePathActionGraph } from './pathActionGraph';

/** Returns the coordinates only when the graph accounts for every token of the line chain. */
export function readDrawLineCoordinates(source: string, statement: TikzStatement): string[] | null {
  if (statement.kind !== 'path' || statement.decidability !== 'class-a') return null;

  const { start, end } = statement.span;
  const graph = parsePathActionGraph(source.slice(start, end), start);
  if (!graph || graph.action !== 'draw' || graph.segments.length < 2) return null;
  const origin = graph.segments[0];
  if (origin.kind !== 'moveTo' || !origin.coordSpan) return null;

  const options = statement.optionsSpan;
  if (source.slice(start, options?.start ?? origin.coordSpan.start).trim() !== '\\draw') return null;
  const spans = [];
  const coordinates = [];
  for (const [index, segment] of graph.segments.entries()) {
    const coordinate = segment.coordSpan;
    if (!coordinate || (index > 0 && (segment.kind !== 'lineTo'
      || source.slice(segment.startOffset, segment.startOffset + 2) !== '--'))) return null;
    if (index > 0) spans.push({ start: segment.startOffset, end: segment.startOffset + 2 });
    for (const decoration of segment.inlineNodes) {
      if (decoration.kind === 'pic') return null;
      spans.push({ start: decoration.startOffset, end: decoration.endOffset });
    }
    spans.push(coordinate);
    coordinates.push(source.slice(coordinate.start, coordinate.end));
  }
  spans.sort((a, b) => a.start - b.start);
  let scanned = options?.end ?? origin.coordSpan.start;
  for (const span of spans) {
    if (span.start < scanned || source.slice(scanned, span.start).trim() !== '') return null;
    scanned = span.end;
  }
  return source.slice(scanned, end).trim() === ';' ? coordinates : null;
}

export function getEditableDrawCalcInterpolations(coordinates: readonly string[]) {
  return coordinates.flatMap((coordinate, segmentIndex) => {
    const interpolation = parseLiteralCalcInterpolation(coordinate);
    if (!interpolation || /[\r\n%\\#]/.test(coordinate)) return [];
    return [{ ...interpolation, segmentIndex }];
  });
}
