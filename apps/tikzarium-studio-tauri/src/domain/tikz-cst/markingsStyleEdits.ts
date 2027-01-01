import { parseActivePackageCst } from '../packageCanvasSemantics';
import { applyCheckedSourcePatch } from '../sourcePatchEngine';
import type { CheckedSourcePatchResult } from '../sourcePatchEngine';
import { findMatchingBrace, findMatchingBracket, isEscapedAt, readControlWord, skipWsAndComments } from './lexer';
import type { TikzPictureBlock, TikzStatement } from './model';
import { parsePgfKeysAst } from './pgfkeysCascade';
import type { PgfKeyEntry } from './pgfkeysCascade';

export interface PictureMarkingsStyle {
  id: string;
  styleName: string;
  line: number;
  position: string;
  supportedPathCount: number;
}

interface PositionSpan {
  position: string;
  start: number;
  end: number;
}

type ActiveCst = ReturnType<typeof parseActivePackageCst>;

const STYLE_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const FRACTION = /^(?:0(?:\.[0-9]+)?|\.[0-9]+|1(?:\.0+)?)$/;
const DIMENSION = /^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:pt|bp|mm|cm|in)$/;
const MARK = /^at[ \t]+position[ \t]+([0-9.]+)[ \t]+with\s*\{\s*\\arrow(?:reversed)?\s*\{\s*Latex\s*(\[[^\][{}\\%#]+\])\s*\}\s*\}$/d;
const CARTESIAN = String.raw`\(\s*-?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*,\s*-?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*\)`;
const STRAIGHT_PATH = new RegExp(String.raw`^\s*${CARTESIAN}\s*--\s*${CARTESIAN}\s*;\s*$`);
const PREAMBLE_COMMANDS = new Set([
  '\\documentclass', '\\usepackage', '\\usetikzlibrary', '\\setmainfont', '\\setmathfont', '\\pagestyle', '\\tikzset',
]);
const PROTECTED_KEYS = /(?:^|[\s{,])(?:\/?(?:tikz|pgf)\/)?(?:decoration\/)?(?:decoration|decorate|preaction|postaction|markings|mark|mirror|Latex|length|width|line width|every[ \t]+(?:path|picture|scope|node))\s*\/\s*\./;
const DYNAMIC_COMMAND = /\\(?:[egx]?def|let|futurelet|newif|catcode|csname|expandafter|global|input|include|tikzstyle|pgfkeys[A-Za-z@]*|pgfdeclare(?:meta)?decoration|pgfdeclarearrow|newcommand|renewcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand|makeatletter|ExplSyntaxOn)(?![A-Za-z@])/g;

function hasUnsafeControls(syntax: string) {
  return syntax.includes('^^') || PROTECTED_KEYS.test(syntax) || /\/\s*\.(?!style\s*=)[A-Za-z]/.test(syntax) ||
    /\b(?:execute at (?:begin|end)|(?:append|prefix) after command)\b/.test(syntax) ||
    /\\(?:pgfmathsetmacro|pgfmathtruncatemacro|foreach)\s*\{?\s*\\(?:tikzset|draw|path|arrow|arrowreversed)(?![A-Za-z@])/.test(syntax) ||
    [...syntax.matchAll(DYNAMIC_COMMAND)].some(({ index }) => !isEscapedAt(syntax, index));
}

function hasCommentJoinedKey(source: string) {
  for (const match of source.matchAll(/[A-Za-z0-9_/-](%)[^\r\n]*\r?\n[ \t]*[A-Za-z0-9_/.-]/g)) {
    if (!isEscapedAt(source, match.index + 1)) return true;
  }
  return false;
}

function styleEntries(source: string, start: number, end: number) {
  const opening = skipWsAndComments(source, start, end);
  return findMatchingBrace(source, opening, end) === end
    ? parsePgfKeysAst(source.slice(opening + 1, end - 1), opening + 1)
    : [];
}

/** Limit the enclosing ownership to ordinary document source and explicit preamble commands. */
function readPreambleStyles(source: string, end: number) {
  const styles: PgfKeyEntry[] = [];
  let pos = skipWsAndComments(source, 0, end);
  let inDocument = false;
  while (pos < end) {
    const word = readControlWord(source, pos, end);
    if (!word) return;
    let opening = skipWsAndComments(source, word.end, end);
    if (source[opening] === '[') {
      const afterOptions = findMatchingBracket(source, opening, end);
      if (afterOptions < 0) return;
      opening = skipWsAndComments(source, afterOptions, end);
    }
    const afterArgument = findMatchingBrace(source, opening, end);
    if (afterArgument < 0) return;
    if (word.name === '\\begin' && !inDocument && source.slice(word.end, afterArgument).trim() === '{document}') {
      inDocument = true;
    } else if (PREAMBLE_COMMANDS.has(word.name)) {
      if (word.name === '\\tikzset') {
        if (inDocument || source[skipWsAndComments(source, word.end, end)] !== '{') return;
        for (const entry of styleEntries(source, word.end, afterArgument)) styles.push(entry);
      }
    } else {
      return;
    }
    pos = skipWsAndComments(source, afterArgument, end);
  }
  return styles;
}

function readValueEntries(entry: PgfKeyEntry) {
  const { valueRaw, valueStart } = entry;
  if (valueStart === undefined || !valueRaw?.startsWith('{') ||
      findMatchingBrace(valueRaw, 0, valueRaw.length) !== valueRaw.length) return [];
  return parsePgfKeysAst(valueRaw.slice(1, -1), valueStart + 1);
}

function isPositiveDimension(value: string | undefined) {
  if (value === undefined || !DIMENSION.test(value)) return false;
  const amount = Number.parseFloat(value);
  return Number.isFinite(amount) && amount > 0;
}

function readMarkPosition(style: PgfKeyEntry): PositionSpan | undefined {
  const styleKeys = readValueEntries(style);
  const postaction = styleKeys.at(-2);
  const decoration = styleKeys.at(-1);
  if (styleKeys.some(({ handler, keyRaw }) => handler || keyRaw.includes('%')) ||
      postaction?.keyName !== 'postaction' || !/^\{\s*decorate\s*\}$/.test(postaction.valueRaw ?? '') ||
      decoration?.keyName !== 'decoration' || (styleKeys.length !== 2 &&
        !(styleKeys.length === 3 && styleKeys[0].keyName === 'line width' && isPositiveDimension(styleKeys[0].valueRaw)))) return;

  const [kind, ...parameters] = readValueEntries(decoration);
  const marks = parameters.filter(({ keyName }) => keyName === 'mark');
  if (kind?.keyRaw !== 'markings' || kind.valueRaw !== undefined || marks.length !== 1 || parameters.length > 2 ||
      !parameters.every(({ handler, keyRaw, valueRaw }) => !handler &&
        (keyRaw === 'mark' || (keyRaw === 'mirror' && valueRaw === undefined)))) return;
  const [mark] = marks;
  if (mark.valueStart === undefined) return;
  const literal = MARK.exec(mark.valueRaw ?? '');
  const range = literal?.indices?.[1];
  if (!literal || !range || !FRACTION.test(literal[1])) return;
  const tipKeys = parsePgfKeysAst(literal[2].slice(1, -1));
  if (tipKeys.length !== 2 || !tipKeys.some(({ keyRaw }) => keyRaw === 'length') ||
      !tipKeys.some(({ keyRaw }) => keyRaw === 'width') ||
      !tipKeys.every(({ handler, valueRaw }) => !handler && isPositiveDimension(valueRaw))) return;
  return { position: literal[1], start: mark.valueStart + range[0], end: mark.valueStart + range[1] };
}

function isSimplePictureStatement(statement: TikzStatement): boolean {
  if (statement.decidability !== 'class-a') return false;
  if (statement.kind === 'path' || statement.kind === 'node') return true;
  if (statement.kind === 'foreach' || statement.kind === 'scope' || statement.kind === 'layer') {
    return statement.children.every(isSimplePictureStatement);
  }
  return statement.kind === 'package' && (statement.head === '\\tikzset' || statement.head === '\\pgfmathsetmacro');
}

function isActive(context: ActiveCst, statement: TikzStatement) {
  return context.statements.has(statement.span.start) &&
    !context.outerConditionals.some(({ start, end }) => start <= statement.span.start && statement.span.start < end);
}

function pathStyleUse(source: string, context: ActiveCst, statement: TikzStatement, name: string) {
  const { optionsSpan, span } = statement;
  if (!optionsSpan || statement.head !== '\\draw' || statement.kind !== 'path' || !isActive(context, statement) ||
      !STRAIGHT_PATH.test(context.syntax.slice(optionsSpan.end, span.end))) return;
  const entries = parsePgfKeysAst(source.slice(optionsSpan.start + 1, optionsSpan.end - 1), optionsSpan.start + 1);
  const [entry] = entries;
  if (entries.length === 1 && entry.keyRaw === name && entry.valueRaw === undefined) return entry.keyStart;
}

/** All references must be the exact declaration or a direct, counted draw using its bare name. */
function usesOnlyAllowedOffsets(syntax: string, name: string, allowed: ReadonlySet<number>, base = 0) {
  const references = new RegExp(String.raw`[\[{,=](\s*)((?:/?[A-Za-z0-9_-]+/)*${name})(?=\s*(?:[,\]}=]|/\s*\.))`, 'g');
  let matchCount = 0;
  for (const match of syntax.matchAll(references)) {
    if (!allowed.has(base + match.index + 1 + match[1].length)) return false;
    matchCount++;
  }
  return matchCount === allowed.size;
}

function scanPicture(source: string, context: ActiveCst, picture: TikzPictureBlock, prefix: string, preambleStyles: PgfKeyEntry[]) {
  const pictureSyntax = context.syntax.slice(picture.span.start, picture.span.end);
  if (!picture.closed || picture.span.end > Math.min(context.drawRedefinedAt, context.pathRedefinedAt, context.documentEnd) ||
      !picture.statements.every(isSimplePictureStatement)) return [];
  if (picture.optionsSpan) {
    const options = context.syntax.slice(picture.optionsSpan.start + 1, picture.optionsSpan.end - 1);
    if (!parsePgfKeysAst(options).every(({ keyName, valueRaw, handler }) => !handler &&
      /^(?:x|y|scale|line join|line cap)$/.test(keyName) && /^(?:-?[0-9.]+(?:pt|bp|mm|cm|in)?|round|butt|rect|bevel|miter)$/.test(valueRaw ?? ''))) return [];
  }
  const styles: (PictureMarkingsStyle & PositionSpan)[] = [];
  for (const statement of picture.statements) {
    if (statement.head !== '\\tikzset' || !isActive(context, statement)) continue;
    const entries = styleEntries(source, statement.span.start + statement.head.length, statement.span.end);
    const [style] = entries;
    if (entries.length !== 1 || style.handler !== 'style' || !STYLE_NAME.test(style.keyName)) continue;
    const position = readMarkPosition(style);
    if (!position) continue;

    const name = style.keyName;
    const global = preambleStyles.filter(({ keyName }) => keyName === name);
    if (global.length > 1 || global.some(({ handler }) => handler !== 'style') ||
        !usesOnlyAllowedOffsets(prefix, name, new Set(global.map(({ keyStart }) => keyStart)))) continue;

    const consumers = picture.statements
      .filter(({ span }) => span.start >= statement.span.end)
      .map((path) => pathStyleUse(source, context, path, name))
      .filter((offset): offset is number => offset !== undefined);
    if (!consumers.length || !usesOnlyAllowedOffsets(pictureSyntax, name, new Set([style.keyStart, ...consumers]), picture.span.start)) continue;
    styles.push({ ...position, id: `${picture.id}:${statement.id}`, styleName: name,
      line: statement.span.lineStart, supportedPathCount: consumers.length });
  }
  return styles;
}

function scanPictureMarkingSpans(source: string) {
  if (!source.includes('markings')) return [];
  const context = parseActivePackageCst(source, ({ head }) => head === '\\draw' || head === '\\tikzset');
  const [first] = context.cst.pictures;
  if (context.cst.truncated || !first) return [];
  const prefix = context.syntax.slice(0, first.span.start);
  const preambleStyles = readPreambleStyles(source, first.span.start);
  if (!preambleStyles || hasUnsafeControls(prefix) || hasCommentJoinedKey(source.slice(0, first.span.start))) return [];

  const result: (PictureMarkingsStyle & PositionSpan)[] = [];
  let previousEnd = first.span.start;
  for (const picture of context.cst.pictures) {
    if (context.syntax.slice(previousEnd, picture.span.start).trim() !== '') break;
    const pictureSyntax = context.syntax.slice(picture.span.start, picture.span.end);
    if (hasUnsafeControls(pictureSyntax) || hasCommentJoinedKey(source.slice(picture.span.start, picture.span.end))) break;
    result.push(...scanPicture(source, context, picture, prefix, preambleStyles));
    previousEnd = picture.span.end;
  }
  return result;
}

export function scanPictureMarkingsStyles(source: string): PictureMarkingsStyle[] {
  return scanPictureMarkingSpans(source).map(({ id, styleName, line, position, supportedPathCount }) =>
    ({ id, styleName, line, position, supportedPathCount }));
}

export function patchPictureMarkingsPosition(
  source: string,
  id: string,
  expectedPosition: string,
  replacement: string,
  expectedDigest: string,
): CheckedSourcePatchResult | { ok: false; nextSource: string; errorRu: string } {
  const fail = (errorRu: string) => ({ ok: false as const, nextSource: source, errorRu });
  if (!expectedDigest) return fail('Выберите стиль рисунка заново, чтобы проверить ревизию исходника.');
  const value = replacement.trim();
  if (!FRACTION.test(value)) return fail('Введите десятичную долю пути от 0 до 1.');
  const style = scanPictureMarkingSpans(source).find((candidate) => candidate.id === id);
  if (!style || style.position !== expectedPosition) return fail('Позиция метки изменилась. Выберите стиль рисунка заново.');
  return applyCheckedSourcePatch(source, {
    startOffset: style.start,
    endOffset: style.end,
    expectedText: style.position,
    replacement: value,
    descriptionRu: `Изменена позиция метки в стиле рисунка «${style.styleName}»`,
    lineEndingPolicy: 'exact',
  }, expectedDigest);
}
