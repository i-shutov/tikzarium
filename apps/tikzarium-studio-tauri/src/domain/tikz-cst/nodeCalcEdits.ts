import { parseActivePackageCst } from '../packageCanvasSemantics';
import { hasCommentJoinedToken } from './lexer';
import type { TikzStatement } from './model';
import { applyMultiSpanCheckedPatch } from './multiSpanPatch';
import { parsePgfKeysAst } from './pgfkeysCascade';
import { parseCleanNodeSpec } from './relationalGeometrySolver';

const decimal = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const name = '[A-Za-z][A-Za-z0-9._-]*';
const interpolation = new RegExp(
  `^(\\(\\$[ \\t]*\\(${name}\\)[ \\t]*![ \\t]*)(${decimal})[ \\t]*![ \\t]*\\(${name}\\)` +
    `(?:[ \\t]*[+-][ \\t]*\\((${decimal})[ \\t]*,[ \\t]*(${decimal})\\))?[ \\t]*\\$\\)$`,
);
const decimalLiteral = new RegExp(`^${decimal}$`);

function isInterpolationFactor(value: string) {
  const number = Number(value);
  return value === value.trim() && decimalLiteral.test(value) && number >= 0 && number <= 1;
}

function readNodeCalcInterpolation(source: string, statement: TikzStatement) {
  const { start, end } = statement.span;
  const node = parseCleanNodeSpec(source.slice(start, end), start);
  if (!node?.atSpan || node.contentEnd === undefined || source.slice(node.endOffset, end).trim() !== ';') return;
  if (node.optionsRaw && parsePgfKeysAst(node.optionsRaw).some(({ keyName, handler }) =>
    handler !== undefined || /^(?:\/tikz\/)?at$/.test(keyName.trim()))) return;
  const coordinate = source.slice(node.atSpan.start, node.atSpan.end);
  const match = interpolation.exec(coordinate);
  if (!match || !isInterpolationFactor(match[2]) ||
      match.slice(3).some((value) => value !== undefined && !Number.isFinite(Number(value)))) return;
  const startOffset = node.atSpan.start + match[1].length;
  return { statementId: statement.id, lineNumber: statement.span.lineStart,
    factor: match[2], startOffset, endOffset: startOffset + match[2].length };
}

export function scanEditableNodeCalcInterpolations(source: string, statementId?: string) {
  if (!source.includes('\\node') || !source.includes('!')) return [];
  const context = parseActivePackageCst(source);
  if (context.cst.truncated || source.includes('^^') || hasCommentJoinedToken(source)) return [];
  const cutoff = Math.min(context.pathRedefinedAt, context.nodeRedefinedAt, context.documentEnd);
  return Array.from(context.statements.values()).flatMap((statement) => {
    const { start } = statement.span;
    if (statement.head !== '\\node' || statement.legacyN1Span || start >= cutoff ||
        (statementId !== undefined && statement.id !== statementId) ||
        context.outerConditionals.some(({ start: from, end }) => from <= start && start < end)) return [];
    const target = readNodeCalcInterpolation(source, statement);
    return target ? [target] : [];
  });
}

export function planPatchNodeCalcFactor(source: string, statementId: string, factor: string, expectedDigest: string) {
  const [target] = scanEditableNodeCalcInterpolations(source, statementId);
  if (!expectedDigest || !target) {
    return { ok: false as const, errorRu: 'Коэффициент выбранного узла недоступен. Выберите узел заново.' };
  }
  if (!isInterpolationFactor(factor)) {
    return { ok: false as const, errorRu: 'Введите числовой коэффициент от 0 до 1 с десятичной точкой.' };
  }
  return applyMultiSpanCheckedPatch(source, [{
    startOffset: target.startOffset,
    endOffset: target.endOffset,
    expectedText: target.factor,
    replacement: factor,
    lineEndingPolicy: 'exact',
    descriptionRu: 'Коэффициент интерполяции положения узла TikZ',
  }], expectedDigest);
}
