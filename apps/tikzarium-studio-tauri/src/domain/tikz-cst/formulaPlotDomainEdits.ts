import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch, type CheckedSourcePatchResult } from '../sourcePatchEngine';
import { scanTopLevelPreamble } from './activePreamble';
import { findMatchingBracket, hasCommentJoinedToken, isEscapedAt, skipWsAndComments } from './lexer';
import type { CharSpan, TikzStatement } from './model';
import { parsePathActionGraph } from './pathActionGraph';
import { splitTopLevelCommas } from './pgfMathEvaluator';
import { parsePgfKeysAst, stripOuterBraces, type PgfKeyEntry } from './pgfkeysCascade';
import { getStyleDefinitions, normalizeStrokeKey, staticStrokeOption } from './staticPlotStrokeStyles';

// PGF interprets some leading-zero numerals as octal.
const DECIMAL = String.raw`[+-]?(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)`;
const NUMBER = new RegExp(`^${DECIMAL}$`);
const DOMAIN = new RegExp(`^(${DECIMAL})\\s*:\\s*(${DECIMAL})$`, 'd');
const AXIS_UNIT = new RegExp(`^${DECIMAL}(?:pt|bp|mm|cm|in)$`);
const SHIFT = new RegExp(String.raw`^\{\s*\(\s*${DECIMAL}\s*,\s*${DECIMAL}\s*\)\s*\}$`);
const NUMERIC_DEF = new RegExp(String.raw`^\\def\s*(\\[A-Z]+)\s*\{\s*(${DECIMAL})\s*\}`);
const NUMERIC_ASSIGNMENT = /^\\pgfmathsetmacro\s*(\\[A-Z]+)\s*\{([\d.,+*/() A-Za-z\s^-]+)\}/;
const MATH_FUNCTIONS = new Set(['cosh', 'exp', 'ln', 'sqrt', 'sin', 'cos', 'tan', 'abs', 'pi']);
const MAX_PGF_NUMBER = 16_383;
const SCALED_POINTS_PER_POINT = 65_536;
const MIN_PGF_PLOT_STEP = 0.0001;
const UNSAFE_CONTROL = /\\(?:[egx]def|(?:char|mathchar|count|dimen|skip|muskip|toks)def|let|futurelet|newif|catcode|csname|expandafter|scantokens|global|input|include|tikzstyle|tikzoption|pgfplotsset|pgf(?:keys|set|declare|register)[A-Za-z@]*|pgfmath(?:declarefunction|declarefunctionalias|truncatemacro)|newcommand|renewcommand|providecommand|newenvironment|renewenvironment|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?Document(?:Command|Environment)|makeatletter|ExplSyntaxOn)(?![A-Za-z@])/g;
const PLOT_KEY_HANDLER = /(?:^|[\s{,])(?:\/?(?:tikz|pgf)\/)?(?:domain|samples(?:\s+at)?|variable|plot|smooth|sharp\s+plot|every\s+(?:plot|path|picture|scope))\s*\/\s*\./;
// The common Sarov preamble sets layer names and declares a Gaussian function
// which neither the editable formula grammar nor the accepted path styles call.
const STATIC_PREAMBLE_DECLARATIONS = new Map([
  ['\\pgfdeclarelayer', /^\\pgfdeclarelayer\s*\{\s*[A-Za-z][A-Za-z0-9_-]*\s*\}$/],
  ['\\pgfsetlayers', /^\\pgfsetlayers\s*\{\s*[A-Za-z][A-Za-z0-9_-]*(?:\s*,\s*[A-Za-z][A-Za-z0-9_-]*)*\s*\}$/],
  ['\\pgfplotsset', /^\\pgfplotsset\s*\{\s*compat\s*=\s*(?:1\.\d+|newest)\s*\}$/],
  ['\\pgfmathdeclarefunction', /^\\pgfmathdeclarefunction\s*\{gauss\}\s*\{3\}\s*\{\s*\\pgfmathparse\s*\{1\/\(#3\*sqrt\(2\*pi\)\)\*exp\(-\(\(#1-#2\)\^2\)\/\(2\*#3\^2\)\)\}\s*\}$/],
]);
const REFERENCE_ANCHOR = String.raw`#1\s+(?:center|east|west|(?:north|south)(?:\s+(?:east|west))?)`;
const REFERENCE_POINT = String.raw`\(\s*${REFERENCE_ANCHOR}(?:\s*(?:\|-|-\|)\s*${REFERENCE_ANCHOR})?\s*\)`;
const REFERENCE_OPTION = String.raw`(?:pos\s*=\s*${DECIMAL}|[xy]shift\s*=\s*${DECIMAL}\\pgflinewidth)`;
const REFERENCE_PATH = new RegExp(String.raw`^\{(?:\s*(?:coordinate\s*(?:\[\s*${REFERENCE_OPTION}(?:\s*,\s*${REFERENCE_OPTION})*\s*\]\s*)?)?${REFERENCE_POINT})+\s*\}$`);

type ActiveCst = ReturnType<typeof parseActivePackageCst>;
type Definitions = ReturnType<typeof getStyleDefinitions>;

export interface EditableFormulaPlotDomain {
  statementId: string;
  lineNumber: number;
  lower: string;
  samples: number;
  upper: { value: string; start: number; end: number };
}

/** TikZ falls back to two points for tiny steps. The underlying foreach also advances past the end. */
function safeDomain(lower: string, upper: string, samples: number) {
  const start = Number(lower);
  const end = Number(upper);
  const width = end - start;
  const step = width / (samples - 1);
  const allowance = 1 / SCALED_POINTS_PER_POINT;
  return NUMBER.test(upper) && Math.abs(start) <= MAX_PGF_NUMBER && Math.abs(end) <= MAX_PGF_NUMBER &&
    width <= MAX_PGF_NUMBER && step >= MIN_PGF_PLOT_STEP + allowance && end + step + allowance <= MAX_PGF_NUMBER;
}

function hasDynamicPlotContext(source: string, context: ActiveCst) {
  const { syntax, cst, outerConditionals } = context;
  if (source.includes('^^') || PLOT_KEY_HANDLER.test(syntax) || /\/\s*\.(?!style\s*=)[A-Za-z]/.test(syntax) ||
      /\b(?:execute at (?:begin|end)|(?:append|prefix) after command)\b/.test(syntax)) return true;
  const preambleOffsets = new Map<string, ReadonlySet<number> | undefined>();
  let preambleEnds: ReadonlyMap<number, number> | undefined;
  for (const { index, 0: command } of syntax.matchAll(UNSAFE_CONTROL)) {
    if (isEscapedAt(syntax, index)) continue;
    const literal = STATIC_PREAMBLE_DECLARATIONS.get(command);
    if (!literal) return true;
    if (!preambleOffsets.has(command)) {
      preambleOffsets.set(command, scanTopLevelPreamble(syntax, outerConditionals, command)?.offsets);
    }
    preambleEnds ??= new Map(cst.preamble.map(({ span }) => [span.start, span.end]));
    const end = preambleEnds.get(index);
    if (end === undefined || !preambleOffsets.get(command)?.has(index) || !literal.test(syntax.slice(index, end))) return true;
  }
  return hasCommentJoinedToken(source);
}

function numericDefinitions(syntax: string) {
  const constants = new Map<string, number>();
  const assigned = new Set<string>();
  for (const { index, 0: command } of syntax.matchAll(/\\(?:def|pgfmathsetmacro)(?![A-Za-z@])/g)) {
    if (isEscapedAt(syntax, index)) continue;
    if (command === '\\pgfmathsetmacro') {
      const assignment = NUMERIC_ASSIGNMENT.exec(syntax.slice(index));
      if (!assignment || assigned.has(assignment[1]) ||
          [...assignment[2].matchAll(/[A-Za-z]+/g)].some(([word]) => !MATH_FUNCTIONS.has(word))) return;
      assigned.add(assignment[1]);
      // These evaluated values remain TeX-owned; only literal \def constants enter formulas here.
      continue;
    }
    const definition = NUMERIC_DEF.exec(syntax.slice(index));
    if (!definition || assigned.has(definition[1]) || Math.abs(Number(definition[2])) > MAX_PGF_NUMBER) return;
    assigned.add(definition[1]);
    constants.set(definition[1], index);
  }
  return constants;
}

function isStaticReferenceStyle(entry: PgfKeyEntry) {
  if (normalizeStrokeKey(entry.keyName) !== 'add reference' || !entry.valueRaw) return false;
  const fields = parsePgfKeysAst(stripOuterBraces(entry.valueRaw));
  const [field] = fields;
  return fields.length === 1 && field.keyRaw === 'insert path' && !!field.valueRaw &&
    field.valueRaw.length <= 2048 && REFERENCE_PATH.test(field.valueRaw);
}

function hasOnlyPreambleStyleDeclarations(source: string, context: ActiveCst) {
  const top = scanTopLevelPreamble(context.syntax, context.outerConditionals, '\\tikzset')?.offsets;
  const declarations = new Set(context.cst.preamble.filter((item) => {
    const arg = item.argSpan;
    return item.kind === 'tikzset' && arg && top?.has(item.span.start) &&
      parsePgfKeysAst(source.slice(arg.start + 1, arg.end - 1)).every((entry) =>
        entry.handler === 'style' && (/^[A-Za-z][A-Za-z0-9_-]*$/.test(normalizeStrokeKey(entry.keyName)) ||
          isStaticReferenceStyle(entry)));
  }).map(({ span }) => span.start));
  return [...context.syntax.matchAll(/\\tikzset(?![A-Za-z@])/g)].every(({ index }) =>
    isEscapedAt(context.syntax, index) || declarations.has(index));
}

function safeStroke(entry: PgfKeyEntry, definitions: Definitions, before: number) {
  if (entry.handler || /[%\\]/.test(entry.keyRaw)) return false;
  const key = normalizeStrokeKey(entry.keyName);
  if (staticStrokeOption(entry)) return !definitions.handlers.has(key);
  const style = entry.valueRaw === undefined ? definitions.styles.get(key) : undefined;
  return Boolean(style && style.before < before &&
    style.options.every((leaf) => !definitions.handlers.has(normalizeStrokeKey(leaf.keyName))));
}

function entriesIn(source: string, span: CharSpan | undefined) {
  return span ? parsePgfKeysAst(source.slice(span.start + 1, span.end - 1), span.start + 1) : [];
}

function safeContainerOptions(source: string, owner: { optionsSpan?: CharSpan; span: CharSpan }, definitions: Definitions) {
  return entriesIn(source, owner.optionsSpan).every((entry) => {
    if (safeStroke(entry, definitions, owner.span.start)) return true;
    const { keyRaw, valueRaw, handler } = entry;
    if (handler || valueRaw === undefined || definitions.handlers.has(keyRaw)) return false;
    switch (keyRaw) {
      case 'x': case 'y': return AXIS_UNIT.test(valueRaw);
      case 'shift': return SHIFT.test(valueRaw);
      case 'scale': case 'xscale': case 'yscale': return NUMBER.test(valueRaw);
      case '>': return valueRaw === 'Latex' || valueRaw === 'Stealth';
      case 'font': return /^\\fontsize\{[\d.]+\}\{[\d.]+\}\\selectfont$/.test(valueRaw);
      default: return false;
    }
  });
}

function isFormulaPair(raw: string, constants: ReadonlySet<string>) {
  if (!raw.startsWith('(') || !raw.endsWith(')') || !/\\x(?![A-Za-z@])/.test(raw)) return false;
  const coordinates = splitTopLevelCommas(raw.slice(1, -1));
  return coordinates.length === 2 && coordinates.every((coordinate) => {
    let known = true;
    const expression = stripOuterBraces(coordinate).replace(/\\[A-Za-z]+/g, (binding) => {
      known &&= binding === '\\x' || constants.has(binding);
      return '0';
    });
    return known && /^[\s\d.,+*/()A-Za-z^-]+$/.test(expression) &&
      [...expression.matchAll(/[A-Za-z]+/g)].every(([word]) => MATH_FUNCTIONS.has(word));
  });
}

function readFormulaPlot(
  source: string, statement: TikzStatement, definitions: Definitions, constants: ReadonlySet<string>,
): EditableFormulaPlotDomain | null {
  const { span, optionsSpan } = statement;
  if (!optionsSpan) return null;
  const graph = parsePathActionGraph(source.slice(span.start, span.end), span.start);
  const segment = graph?.segments[0];
  if (graph?.segments.length !== 1 || segment?.kind !== 'plot' || segment.optionsRaw || segment.inlineNodes.length ||
      source[span.end - 1] !== ';' || skipWsAndComments(source, segment.endOffset, span.end) !== span.end - 1 ||
      !isFormulaPair(segment.plotBodyRaw ?? '', constants)) return null;
  let headEnd = skipWsAndComments(source, optionsSpan.end, segment.startOffset);
  const entries = entriesIn(source, optionsSpan);
  if (source[headEnd] === '[') {
    const secondEnd = findMatchingBracket(source, headEnd, segment.startOffset);
    if (secondEnd === -1) return null;
    entries.push(...parsePgfKeysAst(source.slice(headEnd + 1, secondEnd - 1), headEnd + 1));
    headEnd = skipWsAndComments(source, secondEnd, segment.startOffset);
  }
  if (headEnd !== segment.startOffset) return null;

  let domain: PgfKeyEntry | undefined;
  let samples: number | undefined;
  for (const entry of entries) {
    const key = normalizeStrokeKey(entry.keyName);
    if (entry.handler || /[%\\]/.test(entry.keyRaw)) return null;
    if (key === 'domain') {
      if (domain) return null;
      domain = entry;
    } else if (key === 'samples') {
      if (samples !== undefined || !/^[1-9]\d*$/.test(entry.valueRaw ?? '')) return null;
      samples = Number(entry.valueRaw);
      if (samples < 2 || samples > MAX_PGF_NUMBER) return null;
    } else if ((key === 'smooth' || key === 'red' || key === 'blue') && entry.valueRaw === undefined) {
      if (definitions.handlers.has(key)) return null;
    } else if (!safeStroke(entry, definitions, span.start)) {
      return null;
    }
  }
  const values = DOMAIN.exec(domain?.valueRaw ?? '');
  const offsets = values?.indices?.[2];
  if (!values || !offsets || domain?.valueStart === undefined || samples === undefined ||
      !safeDomain(values[1], values[2], samples)) return null;
  return {
    statementId: statement.id, lineNumber: span.lineStart, lower: values[1], samples,
    upper: { value: values[2], start: domain.valueStart + offsets[0], end: domain.valueStart + offsets[1] },
  };
}

export function scanEditableFormulaPlotDomains(source: string, statementId?: string): EditableFormulaPlotDomain[] {
  if (!source.includes('domain') || !source.includes('plot')) return [];
  const matches = ({ head, id }: TikzStatement) => head === '\\draw' && (statementId === undefined || id === statementId);
  const context = parseActivePackageCst(source, matches);
  const { syntax, cst, outerConditionals } = context;
  if (cst.truncated || hasDynamicPlotContext(source, context) || !hasOnlyPreambleStyleDeclarations(source, context)) return [];
  const constants = numericDefinitions(syntax);
  if (!constants) return [];
  const definitions = getStyleDefinitions(source, context);
  const preamble = scanTopLevelPreamble(syntax, outerConditionals, '\\def')?.offsets;
  const inactive = (offset: number) => outerConditionals.some(({ start, end }) => start <= offset && offset < end);
  const cutoff = Math.min(context.drawRedefinedAt, context.pathRedefinedAt);
  const plots: EditableFormulaPlotDomain[] = [];

  for (const picture of cst.pictures) {
    if (!picture.closed || picture.span.end > context.documentEnd || inactive(picture.span.start) ||
        !safeContainerOptions(source, picture, definitions)) continue;
    const directDefinitions = new Set(picture.statements.filter(({ head }) => head === '\\def').map(({ span }) => span.start));
    const visit = (statements: TikzStatement[]) => {
      for (const statement of statements) {
        const start = statement.span.start;
        if (statement.decidability !== 'class-a' || start >= cutoff || inactive(start)) continue;
        if (statement.kind === 'scope' && safeContainerOptions(source, statement, definitions)) visit(statement.children);
        if (!matches(statement) || !context.statements.has(start) || !syntax.slice(start, statement.span.end).includes('plot')) continue;
        const bindings = new Set([...constants].filter(([, offset]) => offset < start && !inactive(offset) &&
          (directDefinitions.has(offset) || preamble?.has(offset))).map(([name]) => name));
        const plot = readFormulaPlot(source, statement, definitions, bindings);
        if (plot) plots.push(plot);
      }
    };
    visit(picture.statements);
  }
  return plots;
}

export function patchFormulaPlotDomainEndInSource(
  source: string, statementId: string, expectedUpper: string, input: string, expectedDigest: string,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите кривую заново, чтобы проверить ревизию исходника.');
  const [plot] = scanEditableFormulaPlotDomains(source, statementId);
  if (!plot || plot.upper.value !== expectedUpper) return fail('Диапазон выбранной кривой изменился.');
  const replacement = input.trim();
  if (!safeDomain(plot.lower, replacement, plot.samples)) {
    return fail('Введите верхнюю числовую границу выше начала диапазона. Проверьте предел TeX и шаг выборки.');
  }
  return applyCheckedSourcePatch(source, {
    startOffset: plot.upper.start,
    endOffset: plot.upper.end,
    expectedText: expectedUpper,
    replacement,
    descriptionRu: 'Правка верхней границы domain формульного графика',
    lineEndingPolicy: 'exact',
  }, expectedDigest);
}
