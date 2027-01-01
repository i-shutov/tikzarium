import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch, type CheckedSourcePatchResult } from '../sourcePatchEngine';
import { isEscapedAt } from './lexer';
import type { TikzStatement } from './model';
import { parsePathActionGraph } from './pathActionGraph';
import { parsePgfKeysAst } from './pgfkeysCascade';
import { getStyleDefinitions, normalizeStrokeKey, safeWidth, staticStrokeOption, WIDTH_PRESETS } from './staticPlotStrokeStyles';

const FILE_BODY = /^plot\s+file\s*\{\s*((?:\\datadir\/)?[\p{L}\p{N}_.\/-]+\.(?:dat|csv|tsv))\s*\}\s*;$/du;

export interface EditableDataPlotStyle {
  statementId: string;
  lineNumber: number;
  /** Exact input token from the source. Its filesystem resolution belongs to the build. */
  resourcePath: string;
  resourceStart: number;
  resourceEnd: number;
  lineWidth:
    | { value: string; inherited: false; start: number; end: number }
    | { value: string | null; inherited: true; start: number; end: number; optionContext: 'append' | 'first' | 'create' };
}

export interface DataPlotLineWidthEdit {
  expectedPath: string;
  expectedWidth: string | null;
  replacement: string;
}

function readPlotStyle(
  source: string,
  syntax: string,
  statement: TikzStatement,
  definitions: ReturnType<typeof getStyleDefinitions>,
): EditableDataPlotStyle | null {
  const { span, optionsSpan } = statement;
  const graph = parsePathActionGraph(source.slice(span.start, span.end), span.start);
  const segment = graph?.segments[0];
  if (graph?.segments.length !== 1 || segment?.kind !== 'plot' || segment.optionsRaw || segment.inlineNodes.length > 0) return null;
  if (syntax.slice(optionsSpan?.end ?? span.start + statement.head.length, segment.startOffset).trim() !== '') return null;
  const file = FILE_BODY.exec(syntax.slice(segment.startOffset, span.end));
  const resourceOffsets = file?.indices?.[1];
  if (!file || !resourceOffsets) return null;
  const resourcePath = file[1];
  const pathParts = resourcePath.replace(/^\\datadir\//, '').split('/');
  if (pathParts.some((part) => !part || part === '.' || part === '..')) return null;
  const resourceStart = segment.startOffset + resourceOffsets[0];
  const resourceEnd = segment.startOffset + resourceOffsets[1];

  const entries = optionsSpan ? parsePgfKeysAst(source.slice(optionsSpan.start + 1, optionsSpan.end - 1), optionsSpan.start + 1) : [];
  const directWidths = entries.filter((entry) => normalizeStrokeKey(entry.keyName) === 'line width');
  if (directWidths.length > 1 || definitions.handlers.has('line width')) return null;
  const localWidth = directWidths[0];
  let inheritedWidth: string | null = null;
  let rewritten = false;
  for (const entry of entries) {
    const key = normalizeStrokeKey(entry.keyName);
    if (staticStrokeOption(entry)) {
      if (definitions.handlers.has(key)) return null;
      if (entry === localWidth) rewritten = true;
      else if (WIDTH_PRESETS.has(key)) {
        if (rewritten) return null;
        inheritedWidth = null;
      }
      continue;
    }
    const style = entry.valueRaw === undefined && !entry.handler && definitions.styles.get(key);
    if (!style || style.before >= span.start) return null;
    const lastWidth = style.options.filter((leaf) => normalizeStrokeKey(leaf.keyName) === 'line width' ||
      WIDTH_PRESETS.has(normalizeStrokeKey(leaf.keyName))).at(-1);
    if (style.options.some((leaf) => definitions.handlers.has(normalizeStrokeKey(leaf.keyName)))) return null;
    if (lastWidth) {
      if (rewritten) return null;
      inheritedWidth = lastWidth.valueRaw ?? null;
    }
  }

  const insertion = entries.at(-1)?.entryEnd ?? (optionsSpan ? optionsSpan.start + 1 : span.start + statement.head.length);
  const optionContext = entries.length > 0 ? 'append' : optionsSpan ? 'first' : 'create';
  const lineWidth: EditableDataPlotStyle['lineWidth'] =
    localWidth?.valueRaw !== undefined && localWidth.valueStart !== undefined && localWidth.valueEnd !== undefined
    ? { value: localWidth.valueRaw, inherited: false, start: localWidth.valueStart, end: localWidth.valueEnd }
    : { value: inheritedWidth, inherited: true, start: insertion, end: insertion, optionContext };
  return { statementId: statement.id, lineNumber: span.lineStart, resourcePath, resourceStart, resourceEnd, lineWidth };
}

/** Lists single TikZ file plots with a writable local stroke width. */
export function scanEditableDataPlotStyles(source: string, statementId?: string): EditableDataPlotStyle[] {
  if (!source.includes('plot') || !source.includes('file')) return [];
  const active = parseActivePackageCst(source, ({ head, id }) => head === '\\draw' && (statementId === undefined || id === statementId));
  const opaqueControl = [...active.syntax.matchAll(/\\(?:newif|catcode|csname)(?![A-Za-z@])/g)]
    .find(({ index }) => !isEscapedAt(active.syntax, index))?.index ?? source.length;
  const cutoff = Math.min(active.drawRedefinedAt, active.pathRedefinedAt, opaqueControl);
  const statements = [...active.statements.values()].filter(({ head, id, span }) => head === '\\draw' &&
    (statementId === undefined || id === statementId) && span.start < cutoff &&
    !active.outerConditionals.some(({ start, end }) => start <= span.start && span.start < end) &&
    active.syntax.slice(span.start, span.end).includes('plot'));
  if (statements.length === 0) return [];
  const definitions = getStyleDefinitions(source, active);
  const plots: EditableDataPlotStyle[] = [];
  for (const statement of statements) {
    const plot = readPlotStyle(source, active.syntax, statement, definitions);
    if (plot) plots.push(plot);
  }
  return plots;
}

export function patchDataPlotLineWidthInSource(
  source: string,
  statementId: string,
  edit: DataPlotLineWidthEdit,
  expectedDigest: string,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите кривую заново, чтобы проверить ревизию исходника.');
  const [plot] = scanEditableDataPlotStyles(source, statementId);
  if (!plot || plot.resourcePath !== edit.expectedPath || plot.lineWidth.value !== edit.expectedWidth) {
    return fail('Выбранная кривая или её локальная толщина изменилась.');
  }
  const value = edit.replacement.trim();
  if (!safeWidth(value)) return fail('Введите положительную толщину линии в пределах размера TeX с единицей pt, bp, mm, cm или in.');
  const { start, end, inherited } = plot.lineWidth;
  let replacement = value;
  if (plot.lineWidth.inherited) {
    const option = `line width=${value}`;
    switch (plot.lineWidth.optionContext) {
      case 'append': replacement = `,${option}`; break;
      case 'first': replacement = option; break;
      case 'create': replacement = `[${option}]`; break;
    }
  }
  return applyCheckedSourcePatch(source, {
    startOffset: start,
    endOffset: end,
    expectedText: inherited ? '' : plot.lineWidth.value ?? '',
    replacement,
    descriptionRu: 'Толщина линии кривой из файла',
    lineEndingPolicy: 'exact',
  }, expectedDigest);
}
