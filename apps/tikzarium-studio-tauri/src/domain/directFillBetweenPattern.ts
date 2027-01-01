import { ALLOWED_HATCH_PATTERNS } from './tikzEngine';
import type { TikzStatement } from './tikz-cst/model';
import { parseDirectFillBetweenStyle, type PgfKeyEntry } from './tikz-cst/pgfkeysCascade';

export const DIRECT_FILL_PATTERNS = ALLOWED_HATCH_PATTERNS.filter((name) => name !== '');

// An unknown pgfkeys style can change the pattern or the active key path.
const SUPPORTED_KEYS = new Set([
  'pattern', '/tikz/pattern', 'pattern color', 'opacity', 'fill opacity', 'draw opacity',
  'line width', 'even odd rule', 'nonzero rule',
]);

export interface DirectFillBetweenPattern {
  value: (typeof DIRECT_FILL_PATTERNS)[number];
  startOffset: number;
  endOffset: number;
}

export function getDirectFillBetweenPattern(
  source: string,
  statement: TikzStatement,
): DirectFillBetweenPattern | null {
  const entries = parseDirectFillBetweenStyle(source, statement);
  if (entries.some((entry) => !SUPPORTED_KEYS.has(entry.keyRaw))) return null;
  return getLiteralFillPattern(entries);
}

export function getLiteralFillPattern(entries: readonly PgfKeyEntry[]): DirectFillBetweenPattern | null {
  const patterns = entries.filter(
    (entry) => entry.keyRaw === 'pattern' || entry.keyRaw === '/tikz/pattern',
  );
  const [entry] = patterns;
  if (patterns.length !== 1 || entry.valueRaw === undefined || entry.valueStart === undefined) {
    return null;
  }

  const raw = entry.valueRaw;
  const braced = raw.startsWith('{') && raw.endsWith('}');
  const inner = braced ? raw.slice(1, -1) : raw;
  const value = DIRECT_FILL_PATTERNS.find((name) => name === inner.trim());
  if (!value) return null;

  const startOffset = entry.valueStart + Number(braced) + inner.length - inner.trimStart().length;
  return { value, startOffset, endOffset: startOffset + value.length };
}
