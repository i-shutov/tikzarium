import { splitTikzCommandSpansOnLine, type RecognizedPackageObject } from '../../domain/packageCanvasSemantics';
import type { CanvasSceneStatement } from './canvasSceneGeometry';

/** Index physical command positions before matching package IDs, including identical commands on one line. */
export function mapPackageSceneStatements(
  source: string,
  objects: readonly RecognizedPackageObject[],
  byLine: ReadonlyMap<number, readonly CanvasSceneStatement[]>,
) {
  const mapped = new Map<string, CanvasSceneStatement>();
  const lineIndexes = new Map<number, Map<string, CanvasSceneStatement>>();
  for (const object of objects) {
    const line = object.startLine;
    const candidates = byLine.get(line);
    if (!candidates?.length) continue;
    const snippet = object.rawSnippet.trim();
    const [first] = candidates;
    if (candidates.length === 1 && (first.raw.trim() !== snippet || first.statement.span.lineEnd !== line)) {
      mapped.set(object.objectId, first);
      continue;
    }

    let index = lineIndexes.get(line);
    if (!index) {
      index = new Map();
      lineIndexes.set(line, index);
      const start = source.lastIndexOf('\n', first.statement.span.start - 1) + 1;
      const end = source.indexOf('\n', first.statement.span.start);
      const lineId = `pkg-L${line}`;
      const byStart = new Map(candidates.filter(({ statement }) => statement.span.lineEnd === line)
        .map((item) => [item.statement.span.start, item]));
      for (const [ordinal, command] of splitTikzCommandSpansOnLine(source.slice(start, end === -1 ? undefined : end)).entries()) {
        const candidate = byStart.get(start + command.start);
        if (candidate?.statement.span.end !== start + command.end) continue;
        index.set(ordinal === 0 ? lineId : `${lineId}-c${ordinal}`, candidate);
      }
    }
    const item = index.get(object.objectId);
    if (item?.raw.trim() === snippet) mapped.set(object.objectId, item);
  }
  return mapped;
}
