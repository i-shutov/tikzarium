import { getLiteralFillPattern, type DirectFillBetweenPattern } from '../directFillBetweenPattern';
import { parseActivePackageCst } from '../packageCanvasSemantics';
import { scanTopLevelPreamble } from './activePreamble';
import { hasCommentJoinedToken } from './lexer';
import type { CharSpan, TikzStatement } from './model';
import { parsePathActionGraph } from './pathActionGraph';
import { parsePgfKeysAst } from './pgfkeysCascade';

const GEOMETRY_KEYS = new Set(['domain', 'samples', 'variable', 'smooth']);
const LOCAL_KEYS = new Set(['pattern', '/tikz/pattern', 'pattern color']);
const CLOSED_SEGMENTS = new Set(['rectangle', 'ellipse', 'cycle']);
const PATH_SEGMENTS = new Set(['moveTo', 'lineTo', 'plot', ...CLOSED_SEGMENTS]);
const SAFE_CONTAINER_KEYS = new Set(['x', 'y', 'xshift', 'yshift', 'scale', 'line join']);
const DYNAMIC_PATTERN = /(?:\b(?:pattern(?:\s+color)?|every\s+(?:path|picture|scope))\s*\/\s*\.|\\(?:pgf(?:keys|declarepattern|setfillpattern)[A-Za-z@]*|tikzstyle|input|include|catcode|csname|scantokens|makeatletter|ExplSyntaxOn)(?![A-Za-z@]))/;

export interface LocalFillPattern extends DirectFillBetweenPattern {
  statementId: string;
  lineNumber: number;
}

function safeContainer(source: string, span?: CharSpan): boolean {
  if (!span) return true;
  return parsePgfKeysAst(source.slice(span.start + 1, span.end - 1)).every((entry) =>
    SAFE_CONTAINER_KEYS.has(entry.keyRaw) && !entry.handler && /^[\w.+-]+$/.test(entry.valueRaw ?? ''));
}

function readLocalPattern(source: string, syntax: string, statement: TikzStatement): LocalFillPattern | null {
  const { span, optionsSpan } = statement;
  if (!optionsSpan) return null;
  const entries = parsePgfKeysAst(source.slice(optionsSpan.start + 1, optionsSpan.end - 1), optionsSpan.start + 1);
  if (entries.some((entry) => !LOCAL_KEYS.has(entry.keyRaw) || entry.handler ||
      (entry.keyRaw === 'pattern color' && !/^[\w!-]+$/.test(entry.valueRaw ?? '')))) return null;
  const pattern = getLiteralFillPattern(entries);
  if (!pattern) return null;

  const graph = parsePathActionGraph(source.slice(span.start, span.end), span.start);
  const last = graph?.segments.at(-1);
  if (!graph || !last || !CLOSED_SEGMENTS.has(last.kind) || graph.preactions.length || graph.postactions.length ||
      syntax.slice(last.endOffset, span.end).trim() !== ';' ||
      graph.segments.some((segment, i) => !PATH_SEGMENTS.has(segment.kind) || segment.inlineNodes.length ||
        syntax.slice(graph.segments[i - 1]?.endOffset ?? optionsSpan.end, segment.startOffset).trim() !== '' ||
        (segment.optionsRaw && (segment.kind !== 'plot' ||
          parsePgfKeysAst(segment.optionsRaw.slice(1, -1)).some((entry) => !GEOMETRY_KEYS.has(entry.keyRaw) || entry.handler))))) return null;

  return { ...pattern, statementId: statement.id, lineNumber: span.lineStart };
}

export function scanLocalFillPatterns(source: string, statementId?: string): LocalFillPattern[] {
  if (!source.includes('pattern')) return [];
  const matches = ({ head, id }: TikzStatement) => (head === '\\fill' || head === '\\path') &&
    (statementId === undefined || statementId === id);
  const context = parseActivePackageCst(source, matches);
  const { cst, syntax, outerConditionals } = context;
  // Avoid TeX line continuations that can splice a hidden handler or command name.
  if (cst.truncated || source.includes('^^') || DYNAMIC_PATTERN.test(syntax) || hasCommentJoinedToken(source)) return [];
  const libraryOffsets = scanTopLevelPreamble(syntax, outerConditionals, '\\usetikzlibrary')?.offsets;
  const hasPatterns = cst.preamble.some(({ kind, span, argSpan }) => kind === 'usetikzlibrary' && argSpan &&
    libraryOffsets?.has(span.start) && syntax.slice(argSpan.start + 1, argSpan.end - 1).split(',').some((name) => name.trim() === 'patterns'));
  if (!hasPatterns) return [];

  const candidates: LocalFillPattern[] = [];
  const visit = (statements: readonly TikzStatement[]) => {
    for (const statement of statements) {
      if (statement.decidability !== 'class-a') continue;
      if (statement.kind === 'scope' && safeContainer(source, statement.optionsSpan)) visit(statement.children);
      const start = statement.span.start;
      if (!matches(statement) || !context.statements.has(start) ||
          start >= Math.min(context.pathRedefinedAt, context.markerRedefinedAt) ||
          outerConditionals.some(({ start: begin, end }) => begin <= start && start < end)) continue;
      const pattern = readLocalPattern(source, syntax, statement);
      if (pattern) candidates.push(pattern);
    }
  };
  for (const picture of cst.pictures) {
    if (safeContainer(source, picture.optionsSpan)) visit(picture.statements);
  }
  return candidates;
}
