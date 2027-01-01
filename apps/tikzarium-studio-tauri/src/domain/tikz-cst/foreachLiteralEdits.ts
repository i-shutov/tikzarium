import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch, type CheckedSourcePatchResult } from '../sourcePatchEngine';
import { MAX_FOREACH_PREVIEW } from './foreachPreview';
import { findMatchingBrace, isEscapedAt, readControlWord, skipWsAndComments } from './lexer';
import type { TikzStatement } from './model';

const NUMBER_LITERAL = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const NAME_LITERAL = /^[A-Za-z][A-Za-z0-9_-]*$/;
const CONTROL_WORD = /^\\[A-Za-z]+$/;
// Plain math labels may have one literal subscript and superscript per symbol.
const LABEL_LITERAL = /^(?:[A-Za-z0-9](?:_[A-Za-z0-9](?:\^[A-Za-z0-9])?|\^[A-Za-z0-9](?:_[A-Za-z0-9])?)?|[ ,.+()-])+$/;
const UNGROUPED_FIELD = /[^\s{},%/]+/y;
const GEOMETRY_WORDS = new Set(['\\draw', '\\fill', '\\filldraw', '\\path', '\\node', '\\coordinate', '\\clip', '\\mathit']);
const RESERVED_BINDINGS = /^\\(?:if\w*|else|fi|foreach|pgfmathsetmacro|input|include|endinput|write|catcode|def|let|tikzset|pgfkeys|csname|expandafter)$/;

interface TextSpan {
  start: number;
  end: number;
}

export interface ForeachLiteralCell extends TextSpan {
  kind: 'number' | 'label' | 'read-only';
  value: string;
}

export interface ForeachLiteralRow {
  cells: readonly ForeachLiteralCell[];
  removal?: TextSpan;
}

export interface ForeachLiteralLoop {
  statementId: string;
  lineNumber: number;
  variables: readonly string[];
  rows: readonly ForeachLiteralRow[];
}

export interface ForeachRange {
  statementId: string;
  lineNumber: number;
  variable: string;
  first: string;
  step: number;
  lastSeed: number;
  seedCount: number;
  end: TextSpan & { value: string };
}

export type ForeachLiteralEdit =
  | { kind: 'replace'; rowIndex: number; columnIndex: number; expectedValue: string; replacement: string }
  | { kind: 'remove'; rowIndex: number; expectedValue: string };

function isNumberLiteral(value: string): boolean {
  return NUMBER_LITERAL.test(value) && Number.isFinite(Number(value));
}

function isLabelLiteral(value: string): boolean {
  return value.length <= 64 && value.trim().length > 0 && LABEL_LITERAL.test(value);
}

function readCell(source: string, start: number, limit: number): { cell: ForeachLiteralCell; end: number } | null {
  if (source[start] === '{') {
    const end = findMatchingBrace(source, start, limit);
    if (end === -1) return null;
    const label = source.slice(start + 1, end - 1);
    const number = label.trim();
    if (isNumberLiteral(number)) {
      const numberStart = start + 1 + label.length - label.trimStart().length;
      return { cell: { kind: 'number', start: numberStart, end: numberStart + number.length, value: number }, end };
    }
    const cell: ForeachLiteralCell = isLabelLiteral(label)
      ? { kind: 'label', start: start + 1, end: end - 1, value: label }
      : { kind: 'read-only', start, end, value: source.slice(start, end) };
    return { cell, end };
  }
  UNGROUPED_FIELD.lastIndex = start;
  const token = UNGROUPED_FIELD.exec(source)?.[0];
  if (token === undefined || start + token.length > limit) return null;
  const end = start + token.length;
  if (isNumberLiteral(token)) return { cell: { kind: 'number', start, end, value: token }, end };
  if (NAME_LITERAL.test(token) || CONTROL_WORD.test(token)) {
    return { cell: { kind: 'read-only', start, end, value: token }, end };
  }
  return null;
}

function safeBinding(name: string): boolean {
  return !GEOMETRY_WORDS.has(name) && !RESERVED_BINDINGS.test(name);
}

function readLoopHeader(source: string, afterCommand: number, limit: number) {
  let pos = skipWsAndComments(source, afterCommand, limit);
  const variables: string[] = [];
  for (;;) {
    const variable = readControlWord(source, pos, limit);
    if (!variable || !safeBinding(variable.name) || variables.includes(variable.name)) return null;
    variables.push(variable.name);
    pos = skipWsAndComments(source, variable.end, limit);
    if (source[pos] !== '/') break;
    pos = skipWsAndComments(source, pos + 1, limit);
  }
  if (!source.startsWith('in', pos)) return null;
  const listStart = skipWsAndComments(source, pos + 2, limit);
  const listEnd = findMatchingBrace(source, listStart, limit);
  if (listEnd === -1) return null;
  const bodyStart = skipWsAndComments(source, listEnd, limit);
  const bodyEnd = findMatchingBrace(source, bodyStart, limit);
  if (bodyEnd === -1) return null;
  return { variables, listStart, listEnd, bodyStart, bodyEnd };
}

type LoopHeader = NonNullable<ReturnType<typeof readLoopHeader>>;
type AscendingRange = Omit<ForeachRange, 'statementId' | 'lineNumber'>;
const RANGE_ITEM = /[+-]?\d+|\.\.\./y;
// PGF stores integer range values as TeX dimensions in pt.
const MAX_RANGE_PT = 16_383;

function rangeSize(range: AscendingRange, end: string): number {
  const endValue = Number(end);
  if (!/^[+-]?\d+$/.test(end) || Math.abs(endValue) > MAX_RANGE_PT || endValue < range.lastSeed) return Infinity;
  if (range.seedCount === 1 && endValue === -MAX_RANGE_PT && endValue === range.lastSeed) return Infinity;
  const advances = Math.floor((endValue - range.lastSeed) / range.step);
  // The iterator advances once more before testing whether it passed the end.
  if (range.lastSeed + (advances + 1) * range.step > MAX_RANGE_PT) return Infinity;
  return range.seedCount + advances;
}

function readAscendingRange(source: string, { variables, listStart, listEnd }: LoopHeader): AscendingRange | null {
  if (variables.length !== 1) return null;
  const limit = listEnd - 1;
  const items: AscendingRange['end'][] = [];
  for (let start = skipWsAndComments(source, listStart + 1, limit); start < limit;) {
    RANGE_ITEM.lastIndex = start;
    const value = RANGE_ITEM.exec(source)?.[0];
    if (!value || items.length >= MAX_FOREACH_PREVIEW + 2) return null;
    const end = start + value.length;
    // PGF treats characters between the dots and comma as part of the range context.
    if (value === '...' && source[end] !== ',') return null;
    items.push({ start, end, value });
    start = skipWsAndComments(source, end, limit);
    if (start === limit) break;
    if (source[start] !== ',') return null;
    start = skipWsAndComments(source, start + 1, limit);
    if (start === limit) return null;
  }
  const end = items.at(-1);
  if (!end || items.length < 3 || items.at(-2)?.value !== '...') return null;
  const seeds = items.slice(0, -2).map(({ value }) => Number(value));
  if (!seeds.every((seed) => Math.abs(seed) <= MAX_RANGE_PT)) return null;
  const step = seeds.length === 1 ? 1 : seeds[1] - seeds[0];
  if (step <= 0 || step > MAX_RANGE_PT || !seeds.every((seed, index) => !index || seed - seeds[index - 1] === step)) return null;
  const range = { variable: variables[0], first: items[0].value, step, lastSeed: seeds[seeds.length - 1], seedCount: seeds.length, end };
  return rangeSize(range, end.value) <= MAX_FOREACH_PREVIEW ? range : null;
}

function isArithmetic(raw: string, bindings: ReadonlySet<string>): boolean {
  let safe = true;
  const expression = raw.replace(/\\[A-Za-z]+/g, (name) => {
    safe &&= bindings.has(name);
    return '0';
  });
  return safe && /^[\s\d.+*/()-]+$/.test(expression);
}

function numericBindingsBefore(syntax: string, start: number, conditions: readonly TextSpan[]): Set<string> | null {
  const bindings = new Set<string>();
  const seen = new Set<string>();
  const definitions = /\\(def|pgfmathsetmacro|[egx]def|let|futurelet|newcommand|renewcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand)\s*\*?\s*(?:\{\s*)?(\\[A-Za-z]+)(?![A-Za-z@])/g;
  for (const match of syntax.slice(0, start).matchAll(definitions)) {
    const [, command, name] = match;
    if (isEscapedAt(syntax, match.index) || conditions.some((span) => span.start <= match.index && match.index < span.end)) continue;
    if (!safeBinding(name)) return null;
    if (seen.has(name)) {
      bindings.delete(name);
      continue;
    }
    seen.add(name);
    if (command !== 'def' && command !== 'pgfmathsetmacro') continue;
    const open = skipWsAndComments(syntax, match.index + match[0].length, start);
    const close = findMatchingBrace(syntax, open, start);
    if (close === -1) continue;
    const value = syntax.slice(open + 1, close - 1);
    if (command === 'def' ? isNumberLiteral(value.trim()) : isArithmetic(value, bindings)) bindings.add(name);
  }
  return bindings;
}

function isSafeLoop(
  source: string,
  header: LoopHeader,
  inherited: ReadonlySet<string>,
  comparisonOperands: Set<string>,
  insideConditional = false,
  rangeBudget?: number,
): boolean {
  const { variables, listStart, listEnd, bodyStart, bodyEnd } = header;
  if (source.slice(listStart, bodyEnd).includes('^^')) return false;
  let safeList = true;
  const list = source.slice(listStart + 1, listEnd - 1).replace(/%[^\r\n]*/g, '').replace(/\\[A-Za-z]+/g, (name) => {
    safeList &&= inherited.has(name);
    return '0';
  });
  const range = rangeBudget !== undefined && list.includes('...') ? readAscendingRange(source, header) : null;
  const iterations = range ? rangeSize(range, range.end.value) : list.split(',').length;
  if (!safeList || (!range && list.includes('...')) || iterations > (rangeBudget ?? MAX_FOREACH_PREVIEW) ||
      !/^[A-Za-z\d\s{},._^()+/-]+$/.test(list)) return false;
  const childBudget = rangeBudget === undefined ? undefined : Math.floor(rangeBudget / iterations);

  const bindings = new Set([...inherited, ...variables]);
  const conditionals: boolean[] = [];
  const limit = bodyEnd - 1;
  for (let pos = bodyStart + 1; pos < limit;) {
    pos = skipWsAndComments(source, pos, limit);
    if (pos >= limit) break;
    if (source[pos] === '#') return false;
    if (source[pos] === '/' && source[skipWsAndComments(source, pos + 1, limit)] === '.') return false;
    if (source[pos] !== '\\') {
      pos++;
      continue;
    }
    const word = readControlWord(source, pos, limit);
    if (!word) return false;
    pos = word.end;
    if (word.name === '\\foreach') {
      const nested = readLoopHeader(source, pos, limit);
      if (!nested || !isSafeLoop(source, nested, bindings, comparisonOperands,
        insideConditional || conditionals.length > 0, childBudget)) return false;
      pos = nested.bodyEnd;
    } else if (word.name === '\\pgfmathsetmacro') {
      if (insideConditional || conditionals.length > 0) return false;
      const start = skipWsAndComments(source, pos, limit);
      const braced = source[start] === '{';
      const target = readControlWord(source, braced ? skipWsAndComments(source, start + 1, limit) : start, limit);
      if (!target || !safeBinding(target.name)) return false;
      const targetEnd = skipWsAndComments(source, target.end, limit);
      if (braced && source[targetEnd] !== '}') return false;
      const open = braced ? skipWsAndComments(source, targetEnd + 1, limit) : targetEnd;
      const close = findMatchingBrace(source, open, limit);
      if (close === -1 || !isArithmetic(source.slice(open + 1, close - 1), bindings)) return false;
      bindings.add(target.name);
      pos = close;
    } else if (word.name === '\\ifnum') {
      pos = skipWsAndComments(source, pos, limit);
      const comparison = /^(\\[A-Za-z]+|[+-]?\d+)\s*[<=>]\s*(\\[A-Za-z]+|[+-]?\d+)/.exec(source.slice(pos, limit));
      if (!comparison) return false;
      for (const operand of [comparison[1], comparison[2]]) {
        if (!operand.startsWith('\\')) continue;
        if (!bindings.has(operand)) return false;
        comparisonOperands.add(operand);
      }
      pos += comparison[0].length;
      conditionals.push(false);
    } else if (word.name === '\\else') {
      if (conditionals.at(-1) !== false) return false;
      conditionals[conditionals.length - 1] = true;
    } else if (word.name === '\\fi') {
      if (conditionals.pop() === undefined) return false;
    } else if (!GEOMETRY_WORDS.has(word.name) && !bindings.has(word.name)) {
      return false;
    }
  }
  return conditionals.length === 0;
}

function readLiteralRows(source: string, header: LoopHeader, comparisonOperands: ReadonlySet<string>) {
  const { variables, listStart, listEnd } = header;

  const listLimit = listEnd - 1;
  const parsedRows: Array<TextSpan & { cells: ForeachLiteralCell[]; comma: number }> = [];
  let pos = skipWsAndComments(source, listStart + 1, listLimit);
  while (pos < listLimit) {
    if (parsedRows.length >= MAX_FOREACH_PREVIEW) return null;
    const start = pos;
    const cells: ForeachLiteralCell[] = [];
    let end = pos;
    for (let column = 0; column < variables.length; column++) {
      const field = readCell(source, pos, listLimit);
      if (!field) return null;
      cells.push(comparisonOperands.has(variables[column]) ? { ...field.cell, kind: 'read-only' } : field.cell);
      end = field.end;
      pos = skipWsAndComments(source, end, listLimit);
      if (column < variables.length - 1) {
        if (source[pos] !== '/') return null;
        pos = skipWsAndComments(source, pos + 1, listLimit);
      }
    }
    const comma = pos < listLimit ? pos : -1;
    if (comma !== -1 && source[comma] !== ',') return null;
    parsedRows.push({ start, end, cells, comma });
    if (comma !== -1) {
      pos = skipWsAndComments(source, comma + 1, listLimit);
      if (pos === listLimit) return null;
    }
  }

  return parsedRows;
}

function readLoop(source: string, statement: TikzStatement, header: LoopHeader, bindings: ReadonlySet<string>): ForeachLiteralLoop | null {
  const comparisonOperands = new Set<string>();
  if (!isSafeLoop(source, header, bindings, comparisonOperands)) return null;
  const parsedRows = readLiteralRows(source, header, comparisonOperands);
  if (!parsedRows) return null;
  const { variables } = header;
  // Only an explicit list of names may omit an entry. Tuple and macro lists retain their shape.
  const canRemoveRow = variables.length === 1 && !comparisonOperands.has(variables[0]) && parsedRows.length > 1 && parsedRows.every(({ cells }) =>
    cells[0].kind === 'read-only' && NAME_LITERAL.test(cells[0].value));
  const rows = parsedRows.map(({ cells, start, end, comma }, rowIndex): ForeachLiteralRow => {
    if (!canRemoveRow) return { cells };
    const removal = comma !== -1
      ? { start, end: comma + 1 }
      : { start: parsedRows[rowIndex - 1].comma, end };
    return source.slice(removal.start, removal.end).includes('%') ? { cells } : { cells, removal };
  });
  if (!rows.some(({ cells, removal }) => removal || cells.some(({ kind }) => kind !== 'read-only'))) return null;
  return { statementId: statement.id, lineNumber: statement.span.lineStart, variables, rows };
}

/** An editable nested range has a direct, braced parent with a static numeric list. */
function readOwnedRanges(
  source: string, statement: TikzStatement, header: LoopHeader, statementId?: string,
): ForeachRange[] {
  const selected = (candidate: TikzStatement) => statementId === undefined || candidate.id === statementId;
  const direct = selected(statement) ? readAscendingRange(source, header) : null;
  if (direct) return [{ ...direct, statementId: statement.id, lineNumber: statement.span.lineStart }];
  const children = statement.children.filter((child) => child.kind === 'foreach' && child.decidability === 'class-a' && selected(child));
  if (children.length === 0) return [];
  const parentRows = readLiteralRows(source, header, new Set());
  if (!parentRows?.length || !parentRows.every(({ cells }) => cells.every(({ kind }) => kind === 'number'))) return [];
  return children.flatMap((child) => {
    const nested = readLoopHeader(source, child.span.start + child.head.length, child.span.end);
    const range = nested?.bodyEnd === child.span.end ? readAscendingRange(source, nested) : null;
    return range ? [{ ...range, statementId: child.id, lineNumber: child.span.lineStart }] : [];
  });
}

/** Finds source-owned loops once for both the Code tree and the selected Inspector. */
export function scanEditableForeachTargets(source: string, statementId?: string) {
  const lists: ForeachLiteralLoop[] = [];
  const ranges: ForeachRange[] = [];
  if (!source.includes('\\foreach')) return { lists, ranges };
  const { statements, syntax, foreachRedefinedAt, drawRedefinedAt, pathRedefinedAt, nodeRedefinedAt, markerRedefinedAt,
    outerConditionals } = parseActivePackageCst(source, ({ kind }) => kind === 'foreach');
  const redefinedAt = Math.min(foreachRedefinedAt, drawRedefinedAt, pathRedefinedAt, nodeRedefinedAt, markerRedefinedAt);
  const canScanRanges = source.includes('...') && !source.includes('^^');
  const inConditional = (start: number) => outerConditionals.some((span) => span.start <= start && start < span.end);
  for (const statement of statements.values()) {
    const start = statement.span.start;
    if (statement.kind !== 'foreach' || start >= redefinedAt || inConditional(start)) continue;
    const wantsList = statementId === undefined || statement.id === statementId;
    if (!wantsList && !(canScanRanges && statement.children.some((child) => child.id === statementId))) continue;
    const header = readLoopHeader(source, start + statement.head.length, statement.span.end);
    if (!header || header.bodyEnd !== statement.span.end) continue;
    const bindings = numericBindingsBefore(syntax, start, outerConditionals);
    if (!bindings) continue;
    if (wantsList) {
      const loop = readLoop(source, statement, header, bindings);
      if (loop) lists.push(loop);
    }
    if (canScanRanges) {
      const candidates = readOwnedRanges(source, statement, header, statementId);
      const comparisonOperands = new Set<string>();
      if (candidates.length && isSafeLoop(source, header, bindings, comparisonOperands, false, MAX_FOREACH_PREVIEW)) {
        for (const range of candidates) {
          if (range.end.start < redefinedAt && !inConditional(range.end.start) && !comparisonOperands.has(range.variable)) ranges.push(range);
        }
      }
    }
  }
  return { lists, ranges };
}

export function scanEditableForeachLists(source: string, statementId?: string): ForeachLiteralLoop[] {
  return scanEditableForeachTargets(source, statementId).lists;
}

export function patchForeachRangeEndInSource(
  source: string,
  statementId: string,
  expectedEnd: string,
  replacement: string,
  expectedDigest: string,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите цикл заново, чтобы проверить ревизию исходника.');
  const [range] = scanEditableForeachTargets(source, statementId).ranges;
  if (!range || range.end.value !== expectedEnd) return fail('Проверьте выбранный диапазон цикла.');
  const value = replacement.trim();
  if (rangeSize(range, value) > MAX_FOREACH_PREVIEW) {
    return fail(`Укажите целую границу от последнего явного значения в пределах TeX и до ${MAX_FOREACH_PREVIEW} итераций.`);
  }
  const result = applyCheckedSourcePatch(source, {
    startOffset: range.end.start,
    endOffset: range.end.end,
    expectedText: expectedEnd,
    replacement: value,
    descriptionRu: 'Правка верхней границы цикла \\foreach',
    lineEndingPolicy: 'exact',
  }, expectedDigest);
  if (result.ok && !scanEditableForeachTargets(result.nextSource, statementId).ranges.length) {
    return fail('После правки превышен предел итераций вложенного цикла.');
  }
  return result;
}

export function patchForeachLiteralInSource(
  source: string,
  statementId: string,
  edit: ForeachLiteralEdit,
  expectedDigest: string,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите цикл заново, чтобы проверить ревизию исходника.');
  const [loop] = scanEditableForeachLists(source, statementId);
  const row = loop?.rows[edit.rowIndex];
  if (!row) return fail('Позиция в списке цикла не найдена.');

  let target: TextSpan;
  let replacement = '';
  if (edit.kind === 'remove') {
    if (!row.removal || row.cells[0].value !== edit.expectedValue) {
      return fail('Эту позицию нельзя удалить из списка цикла.');
    }
    target = row.removal;
  } else {
    const cell = row.cells[edit.columnIndex];
    if (!cell || cell.kind === 'read-only' || cell.value !== edit.expectedValue) {
      return fail('Проверьте выбранное литеральное значение цикла.');
    }
    replacement = edit.replacement.trim();
    const introducesMathScript = !/[_^]/.test(cell.value) && /[_^]/.test(replacement);
    if (cell.kind === 'number' ? !isNumberLiteral(replacement) : !isLabelLiteral(replacement) || introducesMathScript) {
      return fail(cell.kind === 'number' ? 'Укажите число.' : 'Укажите простую подпись без команд TeX.');
    }
    target = cell;
  }
  return applyCheckedSourcePatch(source, {
    startOffset: target.start,
    endOffset: target.end,
    expectedText: source.slice(target.start, target.end),
    replacement,
    descriptionRu: 'Правка литерального списка \\foreach',
    lineEndingPolicy: 'exact',
  }, expectedDigest);
}
