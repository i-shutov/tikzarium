import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch, type CheckedSourcePatchResult } from '../sourcePatchEngine';
import { isEscapedAt } from './lexer';

const DECIMAL = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const AFFINE_DECLARATION = new RegExp(
  String.raw`^\\newcommand\s*\{\s*\\([A-Za-z]+)\s*\}\s*\[\s*2\s*\]\s*\{\s*([+-]?${DECIMAL})\s*\+` +
  String.raw`\s*(${DECIMAL})\s*\*\s*\(\s*#1\s*\)\s*\+\s*(${DECIMAL})\s*\*\s*\(\s*#2\s*\)\s*\}$`,
  'd',
);
const SIGNED_LITERAL = new RegExp(`^[+-]?${DECIMAL}$`);
const UNSIGNED_LITERAL = new RegExp(`^${DECIMAL}$`);

export type AffineMacroCoefficient = 'offset' | 'firstCoefficient' | 'secondCoefficient';

export interface AffineMacroLiteral {
  value: string;
  start: number;
  end: number;
}

export interface EditableAffineMacro {
  id: string;
  name: string;
  lineNumber: number;
  coefficients: Readonly<Record<AffineMacroCoefficient, AffineMacroLiteral>>;
}

export interface AffineMacroLiteralEdit {
  coefficient: AffineMacroCoefficient;
  expectedValue: string;
  replacement: string;
}

/** Preamble definitions inside an ordinary TeX group or a conditional are not global owners. */
function preambleDefinitionStarts(syntax: string, conditionals: readonly { start: number; end: number }[]): Set<number> {
  const starts = new Set<number>();
  const tokens = /\\(begin|end)\s*\{\s*([A-Za-z]+\*?)\s*\}|\\[A-Za-z]+|\\[^\r\n]|[{}]/g;
  let groups = 0;
  let conditionalIndex = 0;
  for (const match of syntax.matchAll(tokens)) {
    const [token, environmentCommand, environment] = match;
    const offset = match.index;
    if (token === '\\newif') return new Set();
    while (conditionalIndex < conditionals.length && conditionals[conditionalIndex].end <= offset) conditionalIndex++;
    const conditional = conditionals[conditionalIndex];
    if (conditional && conditional.start <= offset) continue;
    if (groups === 0 && environmentCommand === 'begin' && environment === 'document') return starts;
    if (groups === 0 && (token === '\\endinput' || (environmentCommand === 'end' && environment === 'document'))) break;
    if (groups === 0 && token === '\\newcommand') starts.add(offset);
    if (token === '{' || token === '\\begingroup' || token === '\\bgroup' || environmentCommand === 'begin') {
      groups++;
    } else if (token === '}' || token === '\\endgroup' || token === '\\egroup' || environmentCommand === 'end') {
      if (groups === 0) break;
      groups--;
    }
  }
  return new Set();
}

function directDefinitions(syntax: string): Map<string, number[]> {
  const definitions = /\\(?:[egx]?def|let|futurelet|newcommand|renewcommand|providecommand|(?:new|renew|provide)robustcmd|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand|DeclareMathOperator|pgfmath(?:set|truncate|setlength)macro|(?:mathchar|char|count|dimen|skip|muskip|toks)def)(?![A-Za-z@])\s*\*?\s*(?:\{\s*)?\\([A-Za-z]+)(?![A-Za-z@])/g;
  const byName = new Map<string, number[]>();
  for (const match of syntax.matchAll(definitions)) {
    if (isEscapedAt(syntax, match.index)) continue;
    const existing = byName.get(match[1]);
    if (existing) existing.push(match.index);
    else byName.set(match[1], [match.index]);
  }
  return byName;
}

/** Finds directly declared affine formulas without expanding math or touching their call sites. */
export function scanEditableAffineMacros(source: string): EditableAffineMacro[] {
  if (!source.includes('\\newcommand')) return [];
  const { cst, syntax, outerConditionals } = parseActivePackageCst(source);
  const starts = preambleDefinitionStarts(syntax, outerConditionals);
  if (starts.size === 0) return [];
  const definitions = directDefinitions(syntax);
  const indirectNames = new Set([...syntax.matchAll(/\\csname\s*([A-Za-z]+)\s*\\endcsname\b/g)]
    .filter(({ index }) => !isEscapedAt(syntax, index)).map((match) => match[1]));
  if (definitions.has('newcommand') || indirectNames.has('newcommand')) return [];
  const macros: EditableAffineMacro[] = [];
  for (const item of cst.preamble) {
    const { start, end, lineStart } = item.span;
    if (item.kind !== 'command-def' || item.decidability === 'class-c' || !starts.has(start)) continue;
    const match = AFFINE_DECLARATION.exec(syntax.slice(start, end));
    if (!match?.indices) continue;
    const name = match[1];
    const owners = definitions.get(name);
    if (owners?.length !== 1 || owners[0] !== start || indirectNames.has(name)) continue;
    if (![match[2], match[3], match[4]].every((value) => Number.isFinite(Number(value)))) continue;
    const [, , offsetSpan, firstSpan, secondSpan] = match.indices;
    if (!offsetSpan || !firstSpan || !secondSpan) continue;
    const literal = (value: string, span: [number, number]): AffineMacroLiteral => ({
      value, start: start + span[0], end: start + span[1],
    });
    macros.push({
      id: item.id,
      name,
      lineNumber: lineStart,
      coefficients: {
        offset: literal(match[2], offsetSpan),
        firstCoefficient: literal(match[3], firstSpan),
        secondCoefficient: literal(match[4], secondSpan),
      },
    });
  }
  return macros;
}

export function patchAffineMacroLiteralInSource(
  source: string,
  id: string,
  edit: AffineMacroLiteralEdit,
  expectedDigest: string,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите формулу заново, чтобы проверить ревизию исходника.');
  const macro = scanEditableAffineMacros(source).find((candidate) => candidate.id === id);
  if (!macro || !Object.hasOwn(macro.coefficients, edit.coefficient)) return fail('Литерал формулы не найден.');
  const literal = macro.coefficients[edit.coefficient];
  if (literal.value !== edit.expectedValue) return fail('Литерал формулы изменился. Выберите формулу заново.');

  const replacement = edit.replacement.trim();
  const pattern = edit.coefficient === 'offset' ? SIGNED_LITERAL : UNSIGNED_LITERAL;
  if (!pattern.test(replacement) || !Number.isFinite(Number(replacement))) {
    const type = edit.coefficient === 'offset' ? 'десятичное' : 'неотрицательное десятичное';
    return fail(`Укажите ${type} число.`);
  }
  return applyCheckedSourcePatch(source, {
    startOffset: literal.start,
    endOffset: literal.end,
    expectedText: literal.value,
    replacement,
    descriptionRu: `Изменён коэффициент формулы \\${macro.name}`,
    lineEndingPolicy: 'exact',
  }, expectedDigest);
}
