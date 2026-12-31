import type { CoordEvalContext, NodeAnchorInfo } from '../../domain/tikz-cst/coordAndCalcSolver';
import { resolveTikzCoord } from '../../domain/tikz-cst/coordAndCalcSolver';
import { readDrawLineCoordinates } from '../../domain/tikz-cst/drawLineEdits';
import { skipWsAndComments } from '../../domain/tikz-cst/lexer';
import type { TikzCstDocument } from '../../domain/tikz-cst/model';
import { parseLiteralCalcInterpolation } from '../../domain/tikz-cst/pathActionGraph';
import { parsePgfKeysAst } from '../../domain/tikz-cst/pgfkeysCascade';

const NAME = '[A-Za-z][A-Za-z0-9_-]*';
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const DIMENSION = `${NUMBER}\\s*(?:cm|mm|pt|bp|in)`;
const literalPoint = new RegExp(`^\\(\\s*(?:(?:${NUMBER})\\s*,\\s*(?:${NUMBER})|(?:${DIMENSION})\\s*,\\s*(?:${DIMENSION}))\\s*\\)$`);
const coordinateDefinition = new RegExp(`^\\\\coordinate\\s*\\(\\s*(${NAME})\\s*\\)\\s*at\\s*(\\([^()]*\\))\\s*;$`);
const leftName = new RegExp(`^\\(\\$\\s*\\(\\s*(${NAME})\\s*\\)\\s*!\\s*$`);
const rightName = new RegExp(`^\\s*!\\s*\\(\\s*(${NAME})\\s*\\)\\s*\\$\\)$`);
const standardPrelude = /\\(?:documentclass(?:\[[\w,.= -]+\])?\{(?:article|standalone)\}|usepackage\{tikz\}|usetikzlibrary\{calc\}|begin\{document\})/y;
const paintKeys = new Set([
  'draw', 'black', 'blue', 'cyan', 'gray', 'green', 'magenta', 'red', 'white', 'yellow',
  'thin', 'thick', 'very thin', 'very thick', 'ultra thin', 'ultra thick', 'semithick',
  'solid', 'dashed', 'dotted',
]);

function hasStandardPrelude(source: string, end: number) {
  for (let cursor = skipWsAndComments(source, 0, end); cursor < end;) {
    standardPrelude.lastIndex = cursor;
    if (!standardPrelude.test(source) || standardPrelude.lastIndex > end) return false;
    cursor = skipWsAndComments(source, standardPrelude.lastIndex, end);
  }
  return true;
}

function calcNodesForLine(coordinates: readonly string[], definitions: ReadonlyMap<string, NodeAnchorInfo>) {
  const nodes: NonNullable<CoordEvalContext['nodes']> = Object.create(null);
  let hasNamedCalc = false;
  for (const coordinate of coordinates) {
    if (literalPoint.test(coordinate)) continue;
    const calc = parseLiteralCalcInterpolation(coordinate);
    const start = calc && leftName.exec(calc.prefix)?.[1];
    const end = calc && rightName.exec(calc.suffix)?.[1];
    const a = start && definitions.get(start);
    const b = end && definitions.get(end);
    if (!start || !end || !a || !b) return undefined;
    nodes[start] = a;
    nodes[end] = b;
    hasNamedCalc = true;
  }
  return hasNamedCalc ? nodes : undefined;
}

export function collectNamedCalcSketchNodes(source: string, cst: TikzCstDocument, env: CoordEvalContext['env']) {
  const [picture] = cst.pictures;
  if (cst.pictures.length !== 1 || cst.truncated || !picture.closed || picture.optionsSpan
      || !hasStandardPrelude(source, picture.span.start)) return undefined;

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { nodeName } of picture.statements) {
    const name = nodeName?.trim();
    if (!name) continue;
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }

  const definitions = new Map<string, NodeAnchorInfo>();
  const byStatement = new Map<string, NonNullable<CoordEvalContext['nodes']>>();
  let cursor = picture.bodySpan.start;
  for (const statement of picture.statements) {
    const { start, end } = statement.span;
    if (statement.decidability !== 'class-a' || skipWsAndComments(source, cursor, start) !== start) break;
    cursor = end;
    const raw = source.slice(start, end);
    if (statement.head === '\\coordinate') {
      const match = coordinateDefinition.exec(raw);
      if (!match || !literalPoint.test(match[2])) break;
      const [, name, coordinate] = match;
      if (duplicates.has(name)) continue;
      const point = resolveTikzCoord(coordinate, { env });
      if (point.ok && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        definitions.set(name, { x: point.x, y: point.y, shape: 'coordinate' });
      }
      continue;
    }

    // Unknown commands, scopes, and inline node definitions can change the name or coordinate system.
    if (statement.kind !== 'path' || statement.hasInlineNode) break;
    const options = statement.optionsSpan;
    if (options && parsePgfKeysAst(source.slice(options.start + 1, options.end - 1))
      .some(({ keyRaw, valueRaw }) => !paintKeys.has(keyRaw) || valueRaw !== undefined)) break;
    const pathBody = source.slice(options?.end ?? start + statement.head.length, end).replace(/%[^\r\n]*/g, '');
    // Inline bracket options can change the anchor table, for example [local bounding box=A].
    if (/[\\[\]]/.test(pathBody)) break;
    const coordinates = pathBody.includes('($') ? readDrawLineCoordinates(source, statement) : null;
    if (!coordinates && /\b(?:plot|let|pic)\b/.test(pathBody)) break;
    if (definitions.size === 0) continue;
    const nodes = coordinates && calcNodesForLine(coordinates, definitions);
    if (nodes) byStatement.set(statement.id, nodes);
  }
  return byStatement;
}
