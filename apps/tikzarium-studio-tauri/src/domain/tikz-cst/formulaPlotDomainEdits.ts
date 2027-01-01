import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch, type CheckedSourcePatchResult } from '../sourcePatchEngine';
import { scanTopLevelPreamble } from './activePreamble';
import { isEscapedAt } from './lexer';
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
const UNSAFE_CONTROL = /\\(?:[egx]def|let|futurelet|newif|catcode|csname|expandafter|scantokens|global|input|include|tikzstyle|tikzoption|pgf(?:keys|set|declare|register)[A-Za-z@]*|pgfmath(?:declarefunction|declarefunctionalias|truncatemacro)|newcommand|renewcommand|providecommand|newenvironment|renewenvironment|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?Document(?:Command|Environment)|makeatletter|ExplSyntaxOn)(?![A-Za-z@])/g;
const PLOT_KEY_HANDLER = /(?:^|[\s{,])(?:\/?(?:tikz|pgf)\/)?(?:domain|samples(?:\s+at)?|variable|plot|smooth|sharp\s+plot|every\s+(?:plot|path|picture|scope))\s*\/\s*\./;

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

function hasDynamicPlotContext(source: string, syntax: string) {
  if (source.includes('^^') || PLOT_KEY_HANDLER.test(syntax) || /\/\s*\.(?!style\s*=)[A-Za-z]/.test(syntax) ||
      /\b(?:execute at (?:begin|end)|(?:append|prefix) after command)\b/.test(syntax)) return true;
  if ([...syntax.matchAll(UNSAFE_CONTROL)].some(({ index }) => !isEscapedAt(syntax, index))) return true;
  // TeX deletes the entire line ending after %, which can join two halves of a key or control word.
  for (let cursor = source.indexOf('%'); cursor >= 0;) {
    if (isEscapedAt(source, cursor)) {
      cursor = source.indexOf('%', cursor + 1);
      continue;
    }
    const newline = source.indexOf('\n', cursor + 1);
    if (newline < 0) return false;
    let next = newline + 1;
    while (source[next] === ' ' || source[next] === '\t') next++;
    if (/[A-Za-z0-9_/-]/.test(source.charAt(cursor - 1)) && /[A-Za-z0-9_/.-]/.test(source.charAt(next))) return true;
    cursor = source.indexOf('%', newline + 1);
  }
  return false;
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

function hasOnlyPreambleStyleDeclarations(source: string, context: ReturnType<typeof parseActivePackageCst>) {
  const top = scanTopLevelPreamble(context.syntax, context.outerConditionals, '\\tikzset')?.offsets;
  const declarations = new Set(context.cst.preamble.filter((item) => {
    const arg = item.argSpan;
    return item.kind === 'tikzset' && arg && top?.has(item.span.start) &&
      parsePgfKeysAst(source.slice(arg.start + 1, arg.end - 1)).every((entry) =>
        entry.handler === 'style' && /^[A-Za-z][A-Za-z0-9_-]*$/.test(normalizeStrokeKey(entry.keyName)));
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
  source: string, syntax: string, statement: TikzStatement, definitions: Definitions, constants: ReadonlySet<string>,
): EditableFormulaPlotDomain | null {
  const { span, optionsSpan } = statement;
  if (!optionsSpan) return null;
  const graph = parsePathActionGraph(source.slice(span.start, span.end), span.start);
  const segment = graph?.segments[0];
  if (graph?.segments.length !== 1 || segment?.kind !== 'plot' || segment.optionsRaw || segment.inlineNodes.length ||
      syntax.slice(optionsSpan.end, segment.startOffset).trim() !== '' || syntax.slice(segment.endOffset, span.end).trim() !== ';' ||
      !isFormulaPair(segment.plotBodyRaw ?? '', constants)) return null;

  let domain: PgfKeyEntry | undefined;
  let samples: number | undefined;
  for (const entry of entriesIn(source, optionsSpan)) {
    const key = normalizeStrokeKey(entry.keyName);
    if (entry.handler || /[%\\]/.test(entry.keyRaw)) return null;
    if (key === 'domain') {
      if (domain) return null;
      domain = entry;
    } else if (key === 'samples') {
      if (samples !== undefined || !/^[1-9]\d*$/.test(entry.valueRaw ?? '')) return null;
      samples = Number(entry.valueRaw);
      if (samples < 2 || samples > MAX_PGF_NUMBER) return null;
    } else if (key === 'smooth' && entry.valueRaw === undefined) {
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
  if (cst.truncated || hasDynamicPlotContext(source, syntax) || !hasOnlyPreambleStyleDeclarations(source, context)) return [];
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
        const plot = readFormulaPlot(source, syntax, statement, definitions, bindings);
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
