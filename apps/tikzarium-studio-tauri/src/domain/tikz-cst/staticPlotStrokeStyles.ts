import type { parseActivePackageCst } from '../packageCanvasSemantics';
import { scanTopLevelPreamble } from './activePreamble';
import { parsePgfKeysAst, stripOuterBraces, type PgfKeyEntry } from './pgfkeysCascade';

const WIDTH_LITERAL = /^(\d+(?:\.\d+)?|\.\d+)(pt|bp|mm|cm|in)$/;
const POINTS_PER_UNIT = { pt: [1, 1], bp: [803, 800], mm: [7227, 2540], cm: [7227, 254], in: [7227, 100] } as const;
const SCALED_POINTS_PER_POINT = 65_536;
const MAX_TEX_DIMENSION = 2 ** 30 - 1;
const STROKE_KEYS = new Set([
  'line width', 'draw', 'color', 'line cap', 'line join', 'miter limit', 'dash pattern', 'dash phase', 'opacity', 'draw opacity',
]);
export const WIDTH_PRESETS = new Set(['ultra thin', 'very thin', 'thin', 'semithick', 'thick', 'very thick', 'ultra thick']);
const DASH_PRESETS = new Set(['solid', 'dashed', 'densely dashed', 'loosely dashed', 'dotted', 'densely dotted', 'loosely dotted']);

export function safeWidth(value: string): boolean {
  const match = WIDTH_LITERAL.exec(value);
  if (!match) return false;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return false;
  const [numerator, denominator] = POINTS_PER_UNIT[match[2] as keyof typeof POINTS_PER_UNIT];
  // Round up in the input unit before conversion so TeX's fraction rounding cannot overflow maxdimen.
  const upperBound = Math.ceil(amount * SCALED_POINTS_PER_POINT);
  return upperBound * numerator < MAX_TEX_DIMENSION * denominator;
}

export function normalizeStrokeKey(key: string): string {
  return key.replace(/^\/tikz\//, '').replace(/[ \t]+/g, ' ');
}

export function staticStrokeOption(entry: PgfKeyEntry): boolean {
  if (entry.handler) return false;
  const key = normalizeStrokeKey(entry.keyName);
  if (entry.valueRaw === undefined) return WIDTH_PRESETS.has(key) || DASH_PRESETS.has(key);
  if (!STROKE_KEYS.has(key) || /[\\%#{}]|\^\^|\/\s*\./.test(entry.valueRaw)) return false;
  return key !== 'line width' || safeWidth(entry.valueRaw);
}

export function getStyleDefinitions(
  source: string,
  context: ReturnType<typeof parseActivePackageCst>,
  acceptOption = staticStrokeOption,
) {
  const handlers = new Map<string, number>();
  const handler = /(?:^|[,\s{])(?:\/tikz\/)?([A-Za-z](?:[A-Za-z0-9 _-]{0,62}[A-Za-z0-9_-])?)\s*\/\s*\./g;
  for (const match of context.syntax.matchAll(handler)) {
    const key = normalizeStrokeKey(match[1].trim());
    handlers.set(key, (handlers.get(key) ?? 0) + 1);
  }
  const firstPicture = context.cst.pictures[0]?.span.start ?? source.length;
  const prefix = context.syntax.slice(0, firstPicture);
  const globalStyles = scanTopLevelPreamble(`${prefix}\n\\begin{document}`, context.outerConditionals, '\\tikzset')?.offsets;
  const styles = new Map<string, { before: number; options: PgfKeyEntry[] }>();
  for (const item of context.cst.preamble) {
    const span = item.argSpan;
    if (item.kind !== 'tikzset' || !span || !globalStyles?.has(item.span.start)) continue;
    for (const entry of parsePgfKeysAst(source.slice(span.start + 1, span.end - 1))) {
      const key = normalizeStrokeKey(entry.keyName);
      if (entry.handler !== 'style' || !entry.valueRaw || handlers.get(key) !== 1) continue;
      const options = parsePgfKeysAst(stripOuterBraces(entry.valueRaw));
      if (options.length > 0 && options.every(acceptOption)) styles.set(key, { before: span.end, options });
    }
  }
  return { handlers, styles };
}
