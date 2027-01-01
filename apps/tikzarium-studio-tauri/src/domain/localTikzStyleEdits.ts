import { parseActivePackageCst } from './packageCanvasSemantics';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import { isEscapedAt } from './tikz-cst/lexer';
import type { TikzStatement } from './tikz-cst/model';
import { parsePgfKeysAst, stripOuterBraces } from './tikz-cst/pgfkeysCascade';
import type { PgfKeyEntry } from './tikz-cst/pgfkeysCascade';

export const LOCAL_TIKZ_STYLE_LABELS = {
  minimumWidth: 'Ширина узла',
  dashPattern: 'Рисунок пунктира',
  decorationAmplitude: 'Амплитуда декорации',
} as const;

export type LocalTikzStyleKey = keyof typeof LOCAL_TIKZ_STYLE_LABELS;

interface StyleField {
  key: LocalTikzStyleKey;
  value: string;
  start: number;
  end: number;
  inheritedFrom?: string;
  boundedDimension?: true;
}

const DIMENSION = /^(\d+(?:\.\d+)?|\.\d+)(pt|bp|mm|cm|in)$/;
const POINTS_PER_UNIT = { pt: 1, bp: 803 / 800, mm: 7227 / 2540, cm: 7227 / 254, in: 7227 / 100 } as const;
const DASH_PAIR = /^on[ \t]+([^\s]+)[ \t]+off[ \t]+([^\s]+)$/;
const WIDTH_TRAILING_KEYS = new Set([
  'shape border rotate', 'cylinder uses custom fill', 'cylinder body fill', 'cylinder end fill',
]);
const SNAKE_KEYS = new Set(['amplitude', 'segment length', 'pre length', 'post length']);

function isPositiveDimension(value: string) {
  const amount = Number.parseFloat(value);
  return DIMENSION.test(value) && Number.isFinite(amount) && amount > 0;
}

function isBraceAmplitude(value: string) {
  const literal = DIMENSION.exec(value);
  if (!literal) return false;
  const amount = Number(literal[1]);
  const unit = literal[2] as keyof typeof POINTS_PER_UNIT;
  // Round up in the input unit before conversion to avoid TeX maxdimen overflow.
  return amount > 0 && Math.ceil(amount * 65_536) * POINTS_PER_UNIT[unit] < 2 ** 30 - 1;
}

function isDashPair(value: string) {
  const match = DASH_PAIR.exec(value);
  return Boolean(match && isPositiveDimension(match[1]) && isPositiveDimension(match[2]));
}

function unsafeOptionKey({ keyRaw, handler }: PgfKeyEntry) {
  return Boolean(handler) || /[\\%]|\/\s*\./.test(keyRaw);
}

function matchingKeys(entries: PgfKeyEntry[], name: string) {
  return entries.filter(({ keyName }) => keyName === name || keyName === `/tikz/${name}` ||
    keyName === `/pgf/${name}`);
}

function wasKeyRedefined(context: StyleContext, key: string, before: number) {
  const offset = context.keyRedefinitions.get(key);
  return offset !== undefined && offset < before;
}

function literalField(key: LocalTikzStyleKey, entry: PgfKeyEntry, validate: (value: string) => boolean): StyleField | undefined {
  if (!entry.valueRaw || entry.valueStart === undefined || entry.valueEnd === undefined ||
      !validate(entry.valueRaw)) return;
  return { key, value: entry.valueRaw, start: entry.valueStart, end: entry.valueEnd };
}

function getStyleContext(source: string) {
  const active = parseActivePackageCst(source, ({ head }) => head === '\\draw');
  const braceControl = /\\(?:newif|catcode|csname)(?![A-Za-z@])|\\pgfdeclare(?:meta)?decoration\s*\{\s*brace\s*\}/g;
  let braceCutoff = source.length;
  for (const { index } of active.syntax.matchAll(braceControl)) {
    if (isEscapedAt(active.syntax, index)) continue;
    braceCutoff = index;
    break;
  }
  const keyRedefinitions = new Map<string, number>();
  const redefined = /(?:^|[,\s{])(?:\/tikz\/|\/pgf\/)?(?:decoration\/)?(minimum[ \t]+width|dash[ \t]+pattern|decorate|decoration|amplitude|brace|mirror)\s*\/\s*\./g;
  for (const match of active.syntax.matchAll(redefined)) {
    const key = match[1].replace(/[ \t]+/g, ' ');
    if (!keyRedefinitions.has(key)) keyRedefinitions.set(key, match.index);
  }
  const preambleStyles = new Map<string, PgfKeyEntry>();
  const styleRedefinitions = new Map<string, number>();
  if (active.syntax.includes('dash pattern')) {
    const definitions = /(?:^|[,\s{])(?:\/tikz\/)?([A-Za-z](?:[A-Za-z0-9 _-]{0,62}[A-Za-z0-9_-])?)\s*\/\s*\./g;
    for (const match of active.syntax.matchAll(definitions)) {
      const name = match[1];
      styleRedefinitions.set(name, (styleRedefinitions.get(name) ?? 0) + 1);
    }
    for (const item of active.cst.preamble) {
      const span = item.argSpan;
      if (item.kind !== 'tikzset' || !span || active.outerConditionals.some(({ start, end }) =>
        start <= item.span.start && item.span.start < end)) continue;
      const entries = parsePgfKeysAst(source.slice(span.start + 1, span.end - 1), span.start + 1);
      for (const entry of entries) {
        if (entry.handler === 'style' && styleRedefinitions.get(entry.keyName) === 1) {
          preambleStyles.set(entry.keyName, entry);
        }
      }
    }
  }
  return { ...active, keyRedefinitions, preambleStyles, braceCutoff };
}

type StyleContext = ReturnType<typeof getStyleContext>;

function getStyleFields(source: string, context: StyleContext, statement: TikzStatement): StyleField[] {
  const { span, optionsSpan, head } = statement;
  if (!optionsSpan || span.start >= context.pathRedefinedAt) return [];
  const isNode = head === '\\node' && span.start < context.nodeRedefinedAt;
  const isDraw = head === '\\draw' && span.start < context.drawRedefinedAt;
  if (!(isNode || isDraw)) return [];
  const optionStart = optionsSpan.start + 1;
  const options = source.slice(optionStart, optionsSpan.end - 1);
  if (isNode ? !options.includes('minimum') :
    context.preambleStyles.size === 0 && !/dash\s+pattern|decoration/.test(options)) return [];
  const entries = parsePgfKeysAst(options, optionStart);
  if (entries.some(unsafeOptionKey)) return [];
  const fields: StyleField[] = [];

  if (isNode) {
    const widths = matchingKeys(entries, 'minimum width');
    const [width] = widths;
    if (widths.length === 1 && !wasKeyRedefined(context, 'minimum width', span.start) &&
        entries.slice(entries.indexOf(width) + 1).every(({ keyName }) => WIDTH_TRAILING_KEYS.has(keyName))) {
      const field = literalField('minimumWidth', width, isPositiveDimension);
      if (field) fields.push(field);
    }
    return fields;
  }

  const last = entries.at(-1);
  if (!last) return fields;
  if (!wasKeyRedefined(context, 'dash pattern', span.start)) {
    const patterns = matchingKeys(entries, 'dash pattern');
    if (patterns.length === 1 && patterns[0] === last) {
      const field = literalField('dashPattern', last, isDashPair);
      if (field) fields.push(field);
    }
    if (patterns.length === 0 && last.valueRaw === undefined) {
      const style = context.preambleStyles.get(last.keyName);
      if (style?.valueRaw && !style.valueRaw.includes('#') && style.entryEnd < span.start) {
        const inheritedEntries = parsePgfKeysAst(stripOuterBraces(style.valueRaw));
        const inherited = matchingKeys(inheritedEntries, 'dash pattern');
        const pattern = inherited[0]?.valueRaw;
        if (inherited.length === 1 && inherited[0] === inheritedEntries.at(-1) &&
            !inheritedEntries.some(unsafeOptionKey) && pattern && isDashPair(pattern)) {
          fields.push({ key: 'dashPattern', value: pattern, start: last.entryEnd, end: last.entryEnd, inheritedFrom: last.keyName });
        }
      }
    }
  }

  const decorations = matchingKeys(entries, 'decoration');
  const decorate = matchingKeys(entries, 'decorate');
  if (decorations.length === 1 && decorations[0] === last && last.valueStart !== undefined &&
      !wasKeyRedefined(context, 'decoration', span.start) && !wasKeyRedefined(context, 'amplitude', span.start) &&
      !wasKeyRedefined(context, 'decorate', span.start) && decorate.length === 1 &&
      decorate[0] === entries.at(-2) && decorate[0].valueRaw === undefined &&
      last.valueRaw?.startsWith('{') && last.valueRaw.endsWith('}')) {
    const members = parsePgfKeysAst(last.valueRaw.slice(1, -1), last.valueStart + 1);
    const [name, ...parameters] = members;
    const amplitudes = matchingKeys(members, 'amplitude');
    if (!name || name.valueRaw !== undefined || members.some(unsafeOptionKey) || amplitudes.length !== 1) {
      return fields;
    }
    const isSnake = name.keyRaw === 'snake' && parameters.every(({ keyName, valueRaw }) =>
      valueRaw !== undefined && SNAKE_KEYS.has(keyName));
    const isBrace = name.keyRaw === 'brace' && span.start < context.braceCutoff &&
      (last.keyName === 'decoration' || last.keyName === '/tikz/decoration') &&
      (decorate[0].keyName === 'decorate' || decorate[0].keyName === '/tikz/decorate') &&
      !context.outerConditionals.some(({ start, end }) => start <= span.start && span.start < end) &&
      !wasKeyRedefined(context, 'brace', span.start) &&
      parameters.length <= 2 && parameters.every(({ keyName, valueRaw }) => keyName === 'amplitude' ||
        (keyName === 'mirror' && valueRaw === undefined && !wasKeyRedefined(context, 'mirror', span.start)));
    if (isSnake || isBrace) {
      const field = literalField('decorationAmplitude', amplitudes[0], isBrace ? isBraceAmplitude : isPositiveDimension);
      if (field) fields.push(isBrace ? { ...field, boundedDimension: true } : field);
    }
  }
  return fields;
}

export function listLocalTikzStyleCommands(source: string) {
  const context = getStyleContext(source);
  return [...context.statements.values()].flatMap((statement) => {
    const fields = getStyleFields(source, context, statement);
    if (!fields.length) return [];
    const [field] = fields;
    const name = statement.nodeName || field.inheritedFrom;
    return [{
      statementId: statement.id,
      line: statement.span.lineStart,
      title: name ? `${LOCAL_TIKZ_STYLE_LABELS[field.key]} · ${name}` : LOCAL_TIKZ_STYLE_LABELS[field.key],
    }];
  });
}

export function readLocalTikzStyleFields(source: string, statementId: string): StyleField[] {
  const context = getStyleContext(source);
  const statement = [...context.statements.values()].find(({ id }) => id === statementId);
  return statement ? getStyleFields(source, context, statement) : [];
}

export function patchLocalTikzStyle(
  source: string,
  statementId: string,
  key: LocalTikzStyleKey,
  replacement: string,
  expectedDigest: string,
) {
  const field = readLocalTikzStyleFields(source, statementId).find((candidate) => candidate.key === key);
  const value = replacement.trim();
  const valid = key === 'dashPattern' ? isDashPair(value) :
    field?.boundedDimension ? isBraceAmplitude(value) : isPositiveDimension(value);
  if (!field || !valid) {
    return { ok: false as const, errorRu: key === 'dashPattern'
      ? 'Введите один штрих и один пробел в формате on 5pt off 2.5pt.'
      : field?.boundedDimension ? 'Введите положительную амплитуду в пределах размера TeX с единицей pt, bp, mm, cm или in.'
      : 'Введите положительную величину с единицей pt, bp, mm, cm или in.' };
  }
  const expectedText = field.inheritedFrom ? '' : field.value;
  return applyCheckedSourcePatch(source, {
    startOffset: field.start,
    endOffset: field.end,
    expectedText,
    replacement: field.inheritedFrom ? `,dash pattern=${value}` : value,
    descriptionRu: LOCAL_TIKZ_STYLE_LABELS[key],
    lineEndingPolicy: 'exact',
  }, expectedDigest);
}
