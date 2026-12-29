/**
 * Wave TS-2: `pgfkeys` Option AST, `\tikzset` style cascade with provenance,
 * real `pgfonlayer` & scoped `\clip` extraction, and atomic patch planners.
 *
 * Mirror of Rust `tikz_cst::pgfkeys` for TypeScript callers and `StudioControlEngine`.
 * Zero external dependencies, zero `eval`/`new Function`, preserves comments and CRLF/LF.
 */

import {
  findMatchingBrace,
  findMatchingBracket,
  findMatchingParen,
  isAsciiLetter,
  isHorizontalWhitespaceCode,
  isWhitespaceCode,
  skipLineComment,
  skipWsAndComments,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './lexer';
import type { CharSpan, TikzCstDocument, TikzStatement } from './model';
import { applyMultiSpanCheckedPatch } from './multiSpanPatch';
import type { MultiSpanPatchItem, MultiSpanPatchResult } from './multiSpanPatch';
import { findStatementById, parseTikzCst } from './parser';

const CC_PERCENT = 37;
const CC_LPAREN = 40;
const CC_RPAREN = 41;
const CC_COMMA = 44;
const CC_EQUAL = 61;
const CC_LBRACKET = 91;
const CC_BACKSLASH = 92;
const CC_RBRACKET = 93;
const CC_LBRACE = 123;
const CC_RBRACE = 125;

const MAX_STYLE_EXPAND_DEPTH = 16;

export type PgfKeyHandler =
  | 'style'
  | 'append-style'
  | 'prefix-style'
  | 'code'
  | 'default'
  | 'estore-in'
  | 'is-choice';

export interface PgfKeyEntry {
  keyRaw: string;
  keyName: string;
  valueRaw?: string;
  handler?: PgfKeyHandler;
  keyStart: number;
  keyEnd: number;
  valueStart?: number;
  valueEnd?: number;
  entryStart: number;
  entryEnd: number;
}

export type StyleProvenanceSource =
  | 'every-picture'
  | 'every-scope'
  | 'every-path'
  | 'every-node'
  | 'every-label'
  | 'every-pin'
  | 'tikzset-style'
  | 'scope-option'
  | 'statement-option';

export interface PropertyProvenance {
  value: string;
  source: StyleProvenanceSource;
  sourceName?: string;
  rawKey: string;
  span?: CharSpan;
}

export type ResolvedStyleMap = Record<string, PropertyProvenance>;

export interface TikzStyleDefinition {
  name: string;
  bodyRaw: string;
  argDefault?: string;
  hasArgPlaceholder: boolean;
  span?: CharSpan;
}

export interface StyleCascade {
  styles: Record<string, TikzStyleDefinition>;
  everyPicture: string[];
  everyScope: string[];
  everyPath: string[];
  everyNode: string[];
  everyLabel: string[];
  everyPin: string[];
}

export interface PgfLayerBlock {
  statementId: string;
  layerName: string;
  span: CharSpan;
}

export interface ClipStatementInfo {
  statementId: string;
  scopeId: string | null;
  rawCommand: string;
  span: CharSpan;
}

export interface PgfLayersAndClipsResult {
  declaredLayers: string[];
  layerOrder: string[];
  pgfonlayerBlocks: PgfLayerBlock[];
  clipStatements: ClipStatementInfo[];
}

const HANDLER_SUFFIXES: readonly { suffix: string; handler: PgfKeyHandler }[] = [
  { suffix: '/.append style', handler: 'append-style' },
  { suffix: '/.prefix style', handler: 'prefix-style' },
  { suffix: '/.estore in', handler: 'estore-in' },
  { suffix: '/.is choice', handler: 'is-choice' },
  { suffix: '/.default', handler: 'default' },
  { suffix: '/.style', handler: 'style' },
  { suffix: '/.code', handler: 'code' },
];

function splitKeyAndHandler(keyRaw: string): { keyName: string; handler?: PgfKeyHandler } {
  for (let i = 0; i < HANDLER_SUFFIXES.length; i++) {
    const { suffix, handler } = HANDLER_SUFFIXES[i];
    if (keyRaw.endsWith(suffix)) {
      const keyName = keyRaw.slice(0, keyRaw.length - suffix.length).trim();
      return { keyName: keyName || keyRaw, handler };
    }
  }
  return { keyName: keyRaw };
}

function normalizeStyleLookupKey(name: string): string {
  const trimmed = name.trim();
  if (trimmed.startsWith('/tikz/')) {
    return trimmed.slice(6).trim();
  }
  return trimmed;
}

/** Removes a single balanced outer `{...}` pair when it spans the entire trimmed string. */
export function stripOuterBraces(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.charCodeAt(0) === CC_LBRACE) {
    const close = findMatchingBrace(trimmed, 0, trimmed.length);
    if (close === trimmed.length) {
      return trimmed.slice(1, trimmed.length - 1);
    }
  }
  return trimmed;
}

function stripOuterBrackets(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.charCodeAt(0) === CC_LBRACKET) {
    const close = findMatchingBracket(trimmed, 0, trimmed.length);
    if (close === trimmed.length) {
      return trimmed.slice(1, trimmed.length - 1);
    }
  }
  return trimmed;
}

function wrapBracesIfNeeded(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.charCodeAt(0) === CC_LBRACE) {
    const close = findMatchingBrace(trimmed, 0, trimmed.length);
    if (close === trimmed.length) {
      return trimmed;
    }
  }
  return `{${trimmed}}`;
}

function detectEol(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

function lineStartAt(source: string, offset: number): number {
  const nl = offset > 0 ? source.lastIndexOf('\n', offset - 1) : -1;
  return nl === -1 ? 0 : nl + 1;
}

function leadingHorizontalIndent(source: string, offset: number): string {
  const ls = lineStartAt(source, offset);
  let p = ls;
  while (p < offset && isHorizontalWhitespaceCode(source.charCodeAt(p))) {
    p++;
  }
  return source.slice(ls, p);
}

/**
 * Parses a comma-separated `pgfkeys` option list into exact span-preserving AST entries.
 * Respects balanced `{}`, `[]`, `()`, `xcolor` mixes (`blue!40!black`), `%` comments,
 * escaped punctuation (`\,`, `\=`, `\%`), `\verb`, and trailing commas.
 */
export function parsePgfKeysAst(raw: string, baseOffset = 0): PgfKeyEntry[] {
  const entries: PgfKeyEntry[] = [];
  const len = raw.length;
  let pos = 0;

  while (pos < len) {
    pos = skipWsAndComments(raw, pos, len);
    if (pos >= len) break;

    if (raw.charCodeAt(pos) === CC_COMMA) {
      pos++;
      continue;
    }

    const entryStart = pos;
    let keyEnd = -1;
    let eqPos = -1;
    let valueStart = -1;
    let lastSigEnd = pos;
    let braceDepth = 0;
    let bracketDepth = 0;
    let parenDepth = 0;

    while (pos < len) {
      const ch = raw.charCodeAt(pos);

      if (ch === CC_PERCENT) {
        pos = skipLineComment(raw, pos, len);
        continue;
      }

      if (ch === CC_BACKSLASH) {
        const verbEnd = trySkipVerb(raw, pos, len);
        if (verbEnd !== -1) {
          pos = verbEnd;
          lastSigEnd = pos;
          continue;
        }
        const envSkip = trySkipVerbatimEnv(raw, pos, len);
        if (envSkip !== null) {
          pos = envSkip.end;
          lastSigEnd = pos;
          continue;
        }
        if (pos + 1 < len && !isAsciiLetter(raw.charCodeAt(pos + 1))) {
          pos += 2;
          lastSigEnd = pos;
          continue;
        }
        pos++;
        lastSigEnd = pos;
        continue;
      }

      if (ch === CC_LBRACE) {
        braceDepth++;
        pos++;
        lastSigEnd = pos;
        continue;
      }
      if (ch === CC_RBRACE) {
        if (braceDepth > 0) braceDepth--;
        pos++;
        lastSigEnd = pos;
        continue;
      }

      if (braceDepth === 0) {
        if (ch === CC_LBRACKET) {
          bracketDepth++;
          pos++;
          lastSigEnd = pos;
          continue;
        }
        if (ch === CC_RBRACKET) {
          if (bracketDepth > 0) bracketDepth--;
          pos++;
          lastSigEnd = pos;
          continue;
        }
        if (bracketDepth === 0) {
          if (ch === CC_LPAREN) {
            parenDepth++;
            pos++;
            lastSigEnd = pos;
            continue;
          }
          if (ch === CC_RPAREN) {
            if (parenDepth > 0) parenDepth--;
            pos++;
            lastSigEnd = pos;
            continue;
          }
          if (parenDepth === 0) {
            if (ch === CC_COMMA) {
              break;
            }
            if (ch === CC_EQUAL && eqPos === -1) {
              eqPos = pos;
              keyEnd = lastSigEnd;
              pos++;
              pos = skipWsAndComments(raw, pos, len);
              valueStart = pos;
              lastSigEnd = pos;
              continue;
            }
          }
        }
      }

      if (!isWhitespaceCode(ch)) {
        pos++;
        lastSigEnd = pos;
      } else {
        pos++;
      }
    }

    const entryEnd = lastSigEnd;
    if (eqPos === -1) {
      const kEnd = entryEnd;
      if (kEnd > entryStart) {
        const keyRaw = raw.slice(entryStart, kEnd);
        const { keyName, handler } = splitKeyAndHandler(keyRaw);
        const entry: PgfKeyEntry = {
          keyRaw,
          keyName,
          keyStart: baseOffset + entryStart,
          keyEnd: baseOffset + kEnd,
          entryStart: baseOffset + entryStart,
          entryEnd: baseOffset + kEnd,
        };
        if (handler !== undefined) entry.handler = handler;
        entries.push(entry);
      }
    } else {
      const kEnd = keyEnd >= entryStart ? keyEnd : eqPos;
      const vStart = valueStart === -1 ? eqPos + 1 : valueStart;
      const vEnd = entryEnd >= vStart ? entryEnd : vStart;
      const keyRaw = raw.slice(entryStart, kEnd);
      const { keyName, handler } = splitKeyAndHandler(keyRaw);
      const entry: PgfKeyEntry = {
        keyRaw,
        keyName,
        valueRaw: raw.slice(vStart, vEnd),
        keyStart: baseOffset + entryStart,
        keyEnd: baseOffset + kEnd,
        valueStart: baseOffset + vStart,
        valueEnd: baseOffset + vEnd,
        entryStart: baseOffset + entryStart,
        entryEnd: baseOffset + vEnd,
      };
      if (handler !== undefined) entry.handler = handler;
      entries.push(entry);
    }

    if (pos < len && raw.charCodeAt(pos) === CC_COMMA) {
      pos++;
    }
  }

  return entries;
}

function findNextCommaOutsideComment(src: string, from: number, limit: number): number {
  let p = from;
  while (p < limit) {
    const ch = src.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(src, p, limit);
      continue;
    }
    if (ch === CC_COMMA) return p;
    if (!isWhitespaceCode(ch)) return -1;
    p++;
  }
  return -1;
}

/** Reads the braced paint-style argument, separate from the path/layer options. */
export function parseDirectFillBetweenStyle(source: string, stmt: TikzStatement): PgfKeyEntry[] {
  const span = stmt.bodySpan;
  if (stmt.kind !== 'package' || stmt.decidability !== 'class-a'
    || stmt.head !== '\\tikzfillbetween' || !span
    || span.start < stmt.span.start || span.end > stmt.span.end || span.end - span.start < 2
    || source[span.start] !== '{' || source[span.end - 1] !== '}') return [];
  return parsePgfKeysAst(source.slice(span.start + 1, span.end - 1), span.start + 1);
}

function findPrevCommaOutsideComment(src: string, from: number, startLimit: number): number {
  let p = from - 1;
  while (p >= startLimit) {
    const ch = src.charCodeAt(p);
    if (ch === CC_COMMA) return p;
    if (!isWhitespaceCode(ch)) return -1;
    p--;
  }
  return -1;
}

/**
 * Surgically updates, inserts, or removes a single key inside a `[...]` TikZ option bracket
 * while preserving untouched keys, formatting, whitespace, and `%` comments.
 */
export function patchPgfKeyInBracket(
  bracketSrc: string,
  key: string,
  newValue: string | null
): string {
  const targetKey = key.trim();
  if (!targetKey) return bracketSrc;
  if (
    bracketSrc.length < 2 ||
    bracketSrc.charCodeAt(0) !== CC_LBRACKET ||
    bracketSrc.charCodeAt(bracketSrc.length - 1) !== CC_RBRACKET
  ) {
    return bracketSrc;
  }

  const innerStart = 1;
  const innerEnd = bracketSrc.length - 1;
  const inner = bracketSrc.slice(innerStart, innerEnd);
  const entries = parsePgfKeysAst(inner, innerStart);

  const matchIdx = entries.findIndex(
    (entry) => entry.keyRaw === targetKey || entry.keyName === targetKey
  );

  if (newValue === null) {
    if (matchIdx === -1) return bracketSrc;
    const entry = entries[matchIdx];

    if (entries.length === 1) {
      // If there are comments inside the bracket, keep them and strip only the entry + trailing comma.
      const hasComment = inner.includes('%');
      if (!hasComment) return '[]';
      let removeStart = entry.entryStart;
      let removeEnd = entry.entryEnd;
      const nextComma = findNextCommaOutsideComment(bracketSrc, removeEnd, innerEnd);
      if (nextComma !== -1) {
        removeEnd = nextComma + 1;
      }
      while (removeEnd < innerEnd && isHorizontalWhitespaceCode(bracketSrc.charCodeAt(removeEnd))) {
        removeEnd++;
      }
      while (
        removeStart > innerStart &&
        isHorizontalWhitespaceCode(bracketSrc.charCodeAt(removeStart - 1))
      ) {
        removeStart--;
      }
      return bracketSrc.slice(0, removeStart) + bracketSrc.slice(removeEnd);
    }

    const isLast = matchIdx === entries.length - 1;
    let removeStart = entry.entryStart;
    let removeEnd = entry.entryEnd;

    if (!isLast) {
      // Remove entry and the following comma + minimal horizontal spaces.
      const nextComma = findNextCommaOutsideComment(bracketSrc, removeEnd, innerEnd);
      if (nextComma !== -1) {
        removeEnd = nextComma + 1;
        while (
          removeEnd < innerEnd &&
          isHorizontalWhitespaceCode(bracketSrc.charCodeAt(removeEnd))
        ) {
          removeEnd++;
        }
      }
    } else {
      // Last entry: remove the preceding comma and horizontal spaces up to the entry.
      const prevComma = findPrevCommaOutsideComment(bracketSrc, removeStart, innerStart);
      if (prevComma !== -1) {
        removeStart = prevComma;
        while (
          removeStart > innerStart &&
          isHorizontalWhitespaceCode(bracketSrc.charCodeAt(removeStart - 1))
        ) {
          removeStart--;
        }
      }
    }

    return bracketSrc.slice(0, removeStart) + bracketSrc.slice(removeEnd);
  }

  // Upsert (replace or insert).
  const formattedEntry = newValue === '' ? targetKey : `${targetKey}=${newValue}`;

  if (matchIdx !== -1) {
    const entry = entries[matchIdx];
    if (newValue === '') {
      // Convert to bare flag (or keep existing bare flag untouched).
      if (entry.valueStart === undefined) return bracketSrc;
      return (
        bracketSrc.slice(0, entry.entryStart) +
        entry.keyRaw +
        bracketSrc.slice(entry.entryEnd)
      );
    }
    if (entry.valueStart !== undefined && entry.valueEnd !== undefined) {
      return (
        bracketSrc.slice(0, entry.valueStart) +
        newValue +
        bracketSrc.slice(entry.valueEnd)
      );
    }
    return (
      bracketSrc.slice(0, entry.keyEnd) +
      `=${newValue}` +
      bracketSrc.slice(entry.entryEnd)
    );
  }

  if (entries.length === 0) {
    const trimmedInner = inner.trim();
    if (trimmedInner.length === 0) {
      return `[${formattedEntry}]`;
    }
    // Preserve comment-only contents by inserting before closing `]`.
    return bracketSrc.slice(0, innerEnd) + formattedEntry + bracketSrc.slice(innerEnd);
  }

  const last = entries[entries.length - 1];
  const trailingComma = findNextCommaOutsideComment(bracketSrc, last.entryEnd, innerEnd);
  if (trailingComma !== -1) {
    return (
      bracketSrc.slice(0, trailingComma + 1) +
      ` ${formattedEntry}` +
      bracketSrc.slice(trailingComma + 1)
    );
  }
  return (
    bracketSrc.slice(0, last.entryEnd) +
    `, ${formattedEntry}` +
    bracketSrc.slice(last.entryEnd)
  );
}

function getEveryBucket(
  cascade: StyleCascade,
  normalizedName: string
): string[] | null {
  switch (normalizedName) {
    case 'every picture':
      return cascade.everyPicture;
    case 'every scope':
      return cascade.everyScope;
    case 'every path':
      return cascade.everyPath;
    case 'every node':
      return cascade.everyNode;
    case 'every label':
      return cascade.everyLabel;
    case 'every pin':
      return cascade.everyPin;
    default:
      return null;
  }
}

function applyStyleEntriesToCascade(
  cascade: StyleCascade,
  entries: readonly PgfKeyEntry[],
  span?: CharSpan
): void {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry.handler) continue;
    const normName = normalizeStyleLookupKey(entry.keyName);
    const valRaw = entry.valueRaw ?? '';
    const body = stripOuterBraces(valRaw);

    if (entry.handler === 'style') {
      const prev = cascade.styles[normName];
      cascade.styles[normName] = {
        name: normName,
        bodyRaw: body,
        hasArgPlaceholder: body.includes('#1'),
        argDefault: prev?.argDefault,
        span,
      };
      const bucket = getEveryBucket(cascade, normName);
      if (bucket) {
        bucket.length = 0;
        if (body.trim()) bucket.push(body);
      }
    } else if (entry.handler === 'append-style') {
      const prev = cascade.styles[normName];
      const nextBody = prev?.bodyRaw?.trim()
        ? `${prev.bodyRaw}, ${body}`
        : body;
      cascade.styles[normName] = {
        name: normName,
        bodyRaw: nextBody,
        hasArgPlaceholder: nextBody.includes('#1'),
        argDefault: prev?.argDefault,
        span,
      };
      const bucket = getEveryBucket(cascade, normName);
      if (bucket && body.trim()) {
        bucket.push(body);
      }
    } else if (entry.handler === 'prefix-style') {
      const prev = cascade.styles[normName];
      const nextBody = prev?.bodyRaw?.trim()
        ? `${body}, ${prev.bodyRaw}`
        : body;
      cascade.styles[normName] = {
        name: normName,
        bodyRaw: nextBody,
        hasArgPlaceholder: nextBody.includes('#1'),
        argDefault: prev?.argDefault,
        span,
      };
      const bucket = getEveryBucket(cascade, normName);
      if (bucket && body.trim()) {
        bucket.unshift(body);
      }
    } else if (entry.handler === 'default') {
      const prev = cascade.styles[normName];
      cascade.styles[normName] = {
        name: normName,
        bodyRaw: prev?.bodyRaw ?? '',
        hasArgPlaceholder: prev?.hasArgPlaceholder ?? false,
        argDefault: body,
        span: prev?.span ?? span,
      };
    }
  }
}

function collectTikzsetStatements(
  source: string,
  statements: readonly TikzStatement[],
  cascade: StyleCascade
): void {
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    if (stmt.kind === 'package' && stmt.head === '\\tikzset') {
      const raw = source.slice(stmt.span.start, stmt.span.end);
      const braceOpen = raw.indexOf('{');
      if (braceOpen !== -1) {
        const braceClose = findMatchingBrace(raw, braceOpen, raw.length);
        if (braceClose !== -1) {
          const inner = raw.slice(braceOpen + 1, braceClose - 1);
          const entries = parsePgfKeysAst(inner, stmt.span.start + braceOpen + 1);
          applyStyleEntriesToCascade(cascade, entries, stmt.span);
        }
      }
    }
    if (stmt.children.length > 0) {
      collectTikzsetStatements(source, stmt.children, cascade);
    }
  }
}

/**
 * Extracts `\tikzset` style definitions (`/.style`, `/.append style`, `/.prefix style`,
 * `/.default`) and `every picture/scope/path/node/label/pin` hooks from a document.
 */
export function buildStyleCascadeFromSource(source: string): StyleCascade {
  const doc = parseTikzCst(source);
  const cascade: StyleCascade = {
    styles: {},
    everyPicture: [],
    everyScope: [],
    everyPath: [],
    everyNode: [],
    everyLabel: [],
    everyPin: [],
  };

  // 1. Preamble `\tikzset{...}` directives in source order.
  for (let i = 0; i < doc.preamble.length; i++) {
    const item = doc.preamble[i];
    if (item.kind === 'tikzset' && item.argSpan) {
      const inner = source.slice(item.argSpan.start + 1, item.argSpan.end - 1);
      const entries = parsePgfKeysAst(inner, item.argSpan.start + 1);
      applyStyleEntriesToCascade(cascade, entries, item.span);
    }
  }

  // 2. Picture header options and in-picture `\tikzset{...}` statements.
  for (let i = 0; i < doc.pictures.length; i++) {
    const pic = doc.pictures[i];
    if (pic.optionsSpan) {
      const inner = source.slice(pic.optionsSpan.start + 1, pic.optionsSpan.end - 1);
      const entries = parsePgfKeysAst(inner, pic.optionsSpan.start + 1);
      applyStyleEntriesToCascade(cascade, entries, pic.optionsSpan);
    }
    collectTikzsetStatements(source, pic.statements, cascade);
  }

  return cascade;
}

function cloneCascade(cascade: StyleCascade): StyleCascade {
  const styles: Record<string, TikzStyleDefinition> = {};
  for (const [k, v] of Object.entries(cascade.styles)) {
    styles[k] = { ...v };
  }
  return {
    styles,
    everyPicture: [...cascade.everyPicture],
    everyScope: [...cascade.everyScope],
    everyPath: [...cascade.everyPath],
    everyNode: [...cascade.everyNode],
    everyLabel: [...cascade.everyLabel],
    everyPin: [...cascade.everyPin],
  };
}

function expandOptionString(
  rawOptions: string,
  cascade: StyleCascade,
  resolved: ResolvedStyleMap,
  source: StyleProvenanceSource,
  sourceName: string | undefined,
  depth: number,
  visiting: Set<string>,
  allowLocalStyleDefs: boolean
): void {
  if (depth > MAX_STYLE_EXPAND_DEPTH) return;
  const inner = stripOuterBrackets(rawOptions);
  if (!inner.trim()) return;
  const entries = parsePgfKeysAst(inner, 0);

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.handler) {
      if (allowLocalStyleDefs) {
        applyStyleEntriesToCascade(cascade, [entry]);
      }
      continue;
    }

    const normName = normalizeStyleLookupKey(entry.keyName);
    const styleDef = cascade.styles[normName];

    if (styleDef && !visiting.has(normName)) {
      const arg =
        entry.valueRaw !== undefined
          ? stripOuterBraces(entry.valueRaw)
          : (styleDef.argDefault ?? '');
      const expandedBody = styleDef.hasArgPlaceholder
        ? styleDef.bodyRaw.replace(/#1/g, () => arg)
        : styleDef.bodyRaw;

      visiting.add(normName);
      expandOptionString(
        expandedBody,
        cascade,
        resolved,
        'tikzset-style',
        styleDef.name,
        depth + 1,
        visiting,
        false
      );
      visiting.delete(normName);
      continue;
    }

    const prov: PropertyProvenance = {
      value: entry.valueRaw !== undefined ? stripOuterBraces(entry.valueRaw) : 'true',
      source,
      rawKey: entry.keyRaw,
    };
    if (sourceName !== undefined) prov.sourceName = sourceName;
    resolved[normName] = prov;
  }
}

/**
 * Resolves effective TikZ style properties with full provenance following exact cascade order:
 * `every picture` → `every scope` → `every path/node/label/pin` → enclosing scopes → statement.
 */
export function resolveStatementStyle(
  cascade: StyleCascade,
  scopeOptionsList: readonly string[],
  statementOptions: string,
  kind: 'path' | 'node' | 'label' | 'pin'
): ResolvedStyleMap {
  const effective = cloneCascade(cascade);
  const resolved: ResolvedStyleMap = {};
  const visiting = new Set<string>();

  for (let i = 0; i < effective.everyPicture.length; i++) {
    expandOptionString(
      effective.everyPicture[i],
      effective,
      resolved,
      'every-picture',
      'every picture',
      0,
      visiting,
      false
    );
  }

  if (scopeOptionsList.length > 0) {
    for (let i = 0; i < effective.everyScope.length; i++) {
      expandOptionString(
        effective.everyScope[i],
        effective,
        resolved,
        'every-scope',
        'every scope',
        0,
        visiting,
        false
      );
    }
  }

  const kindEvery =
    kind === 'path'
      ? { items: effective.everyPath, source: 'every-path' as const, name: 'every path' }
      : kind === 'node'
        ? { items: effective.everyNode, source: 'every-node' as const, name: 'every node' }
        : kind === 'label'
          ? { items: effective.everyLabel, source: 'every-label' as const, name: 'every label' }
          : { items: effective.everyPin, source: 'every-pin' as const, name: 'every pin' };

  for (let i = 0; i < kindEvery.items.length; i++) {
    expandOptionString(
      kindEvery.items[i],
      effective,
      resolved,
      kindEvery.source,
      kindEvery.name,
      0,
      visiting,
      false
    );
  }

  for (let i = 0; i < scopeOptionsList.length; i++) {
    expandOptionString(
      scopeOptionsList[i],
      effective,
      resolved,
      'scope-option',
      `scope[${i}]`,
      0,
      visiting,
      true
    );
  }

  if (statementOptions.trim()) {
    expandOptionString(
      statementOptions,
      effective,
      resolved,
      'statement-option',
      kind,
      0,
      visiting,
      true
    );
  }

  return resolved;
}

function extractBracedArgFromText(raw: string): string | null {
  const open = raw.indexOf('{');
  if (open === -1) return null;
  const close = findMatchingBrace(raw, open, raw.length);
  if (close === -1) return null;
  return raw.slice(open + 1, close - 1).trim();
}

function extractLayerNameFromStatement(source: string, stmt: TikzStatement): string {
  if (stmt.reason && stmt.reason.trim()) return stmt.reason.trim();
  const raw = source.slice(stmt.span.start, stmt.span.end);
  const beginClose = raw.indexOf('}');
  if (beginClose === -1) return '';
  const tail = raw.slice(beginClose + 1);
  return extractBracedArgFromText(tail) ?? '';
}

function isClipStatement(source: string, stmt: TikzStatement): boolean {
  if (stmt.kind !== 'path') return false;
  if (stmt.head === '\\clip') return true;
  if (stmt.optionsSpan) {
    const inner = source.slice(stmt.optionsSpan.start + 1, stmt.optionsSpan.end - 1);
    const entries = parsePgfKeysAst(inner, 0);
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].keyName === 'clip' && entries[i].valueRaw === undefined) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Extracts declared PGF layers (`\pgfdeclarelayer`), layer order (`\pgfsetlayers`),
 * `\begin{pgfonlayer}{name}` blocks, and scoped `\clip` / `\path[clip]` statements.
 */
export function extractPgfLayersAndClips(source: string): PgfLayersAndClipsResult {
  const doc = parseTikzCst(source);
  const declaredLayers: string[] = [];
  const seenDeclared = new Set<string>();
  let layerOrder: string[] = [];
  const pgfonlayerBlocks: PgfLayerBlock[] = [];
  const clipStatements: ClipStatementInfo[] = [];

  const pushDeclared = (name: string): void => {
    const clean = name.trim();
    if (!clean || seenDeclared.has(clean)) return;
    seenDeclared.add(clean);
    declaredLayers.push(clean);
  };

  const applyLayerOrder = (csv: string): void => {
    layerOrder = csv
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  };

  for (let i = 0; i < doc.preamble.length; i++) {
    const item = doc.preamble[i];
    if (item.kind === 'pgfdeclarelayer' && item.name) {
      pushDeclared(item.name);
    } else if (item.kind === 'pgfsetlayers' && item.argSpan) {
      applyLayerOrder(source.slice(item.argSpan.start + 1, item.argSpan.end - 1));
    }
  }

  const walk = (statements: readonly TikzStatement[], currentScopeId: string | null): void => {
    for (let i = 0; i < statements.length; i++) {
      const stmt = statements[i];
      if (stmt.kind === 'package' && stmt.head === '\\pgfdeclarelayer') {
        const arg = extractBracedArgFromText(source.slice(stmt.span.start, stmt.span.end));
        if (arg) pushDeclared(arg);
      } else if (stmt.kind === 'package' && stmt.head === '\\pgfsetlayers') {
        const arg = extractBracedArgFromText(source.slice(stmt.span.start, stmt.span.end));
        if (arg !== null) applyLayerOrder(arg);
      } else if (stmt.kind === 'layer') {
        pgfonlayerBlocks.push({
          statementId: stmt.id,
          layerName: extractLayerNameFromStatement(source, stmt),
          span: stmt.span,
        });
      } else if (isClipStatement(source, stmt)) {
        clipStatements.push({
          statementId: stmt.id,
          scopeId: currentScopeId,
          rawCommand: source.slice(stmt.span.start, stmt.span.end),
          span: stmt.span,
        });
      }

      if (stmt.children.length > 0) {
        const nextScopeId = stmt.kind === 'scope' ? stmt.id : currentScopeId;
        walk(stmt.children, nextScopeId);
      }
    }
  };

  for (let i = 0; i < doc.pictures.length; i++) {
    walk(doc.pictures[i].statements, null);
  }

  return {
    declaredLayers,
    layerOrder,
    pgfonlayerBlocks,
    clipStatements,
  };
}

function findPreambleInsertOffset(source: string, doc: TikzCstDocument): number {
  const beginDocIdx = source.indexOf('\\begin{document}');
  if (beginDocIdx !== -1) {
    return lineStartAt(source, beginDocIdx);
  }
  if (doc.pictures.length > 0) {
    return lineStartAt(source, doc.pictures[0].span.start);
  }
  return 0;
}

function failPatch(source: string, errorRu: string): MultiSpanPatchResult {
  const base = applyMultiSpanCheckedPatch(source, []);
  return {
    ...base,
    ok: false,
    errorRu,
  };
}

function validateLayerName(layerName: string): string | null {
  const clean = layerName.trim();
  if (!clean) return null;
  if (/[{}\\\r\n,]/.test(clean)) return null;
  return clean;
}

function buildDeclareLayerPatchItems(
  source: string,
  doc: TikzCstDocument,
  layerName: string
): MultiSpanPatchItem[] {
  const eol = detectEol(source);
  const { declaredLayers, layerOrder } = extractPgfLayersAndClips(source);
  const needDeclare = !declaredLayers.includes(layerName);
  const needOrder = !layerOrder.includes(layerName);
  if (!needDeclare && !needOrder) return [];

  const items: MultiSpanPatchItem[] = [];
  const insertPos = findPreambleInsertOffset(source, doc);

  // Locate the last `\pgfsetlayers{...}` if any exists in preamble.
  let lastSetLayersArg: CharSpan | undefined;
  for (let i = 0; i < doc.preamble.length; i++) {
    const p = doc.preamble[i];
    if (p.kind === 'pgfsetlayers' && p.argSpan) {
      lastSetLayersArg = p.argSpan;
    }
  }

  if (needDeclare && needOrder && !lastSetLayersArg) {
    const orderText = layerName === 'main' ? 'main' : `${layerName},main`;
    items.push({
      startOffset: insertPos,
      endOffset: insertPos,
      replacement: `\\pgfdeclarelayer{${layerName}}${eol}\\pgfsetlayers{${orderText}}${eol}`,
      expectedText: '',
      lineEndingPolicy: 'document',
      descriptionRu: `Объявление слоя PGF '${layerName}' и порядка слоёв`,
    });
    return items;
  }

  if (needDeclare) {
    items.push({
      startOffset: insertPos,
      endOffset: insertPos,
      replacement: `\\pgfdeclarelayer{${layerName}}${eol}`,
      expectedText: '',
      lineEndingPolicy: 'document',
      descriptionRu: `Объявление слоя PGF '${layerName}'`,
    });
  }

  if (needOrder) {
    if (lastSetLayersArg) {
      const inner = source.slice(lastSetLayersArg.start + 1, lastSetLayersArg.end - 1);
      const existing = inner
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      let nextList: string[];
      const mainIdx = existing.indexOf('main');
      if (layerName === 'background' && mainIdx !== -1) {
        nextList = [...existing.slice(0, mainIdx), layerName, ...existing.slice(mainIdx)];
      } else {
        nextList = [...existing, layerName];
      }
      items.push({
        startOffset: lastSetLayersArg.start + 1,
        endOffset: lastSetLayersArg.end - 1,
        replacement: nextList.join(','),
        expectedText: inner,
        lineEndingPolicy: 'exact',
        descriptionRu: `Добавление слоя '${layerName}' в \\pgfsetlayers`,
      });
    } else {
      const orderText = layerName === 'main' ? 'main' : `${layerName},main`;
      items.push({
        startOffset: insertPos,
        endOffset: insertPos,
        replacement: `\\pgfsetlayers{${orderText}}${eol}`,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu: `Добавление порядка слоёв \\pgfsetlayers для '${layerName}'`,
      });
    }
  }

  return items;
}

/**
 * Plans an atomic `\tikzset` upsert for `styleName/.style={bodyRaw}` (and optional `/.default`).
 * Updates in-place if the style already exists, appends to the last preamble `\tikzset`,
 * or inserts a new `\tikzset{...}` block before `\begin{document}` / `\begin{tikzpicture}`.
 */
export function planUpsertTikzStyle(
  source: string,
  styleName: string,
  bodyRaw: string,
  argDefault?: string
): MultiSpanPatchResult {
  const cleanName = styleName.trim();
  if (!cleanName) {
    return failPatch(source, 'Имя стиля TikZ не может быть пустым.');
  }
  const normName = normalizeStyleLookupKey(cleanName);
  const bracedBody = wrapBracesIfNeeded(bodyRaw);
  const defaultSuffix =
    argDefault !== undefined ? `, ${normName}/.default=${wrapBracesIfNeeded(argDefault)}` : '';
  const styleDef = `${normName}/.style=${bracedBody}${defaultSuffix}`;

  const doc = parseTikzCst(source);
  const eol = detectEol(source);

  const tikzsetArgSpans: CharSpan[] = [];
  for (let i = 0; i < doc.preamble.length; i++) {
    const item = doc.preamble[i];
    if (item.kind === 'tikzset' && item.argSpan) {
      tikzsetArgSpans.push(item.argSpan);
    }
  }

  // 1. Update an existing `styleName/.style` entry in place.
  for (let i = 0; i < tikzsetArgSpans.length; i++) {
    const argSpan = tikzsetArgSpans[i];
    const inner = source.slice(argSpan.start + 1, argSpan.end - 1);
    const entries = parsePgfKeysAst(inner, argSpan.start + 1);
    const styleEntry = entries.find(
      (e) => normalizeStyleLookupKey(e.keyName) === normName && e.handler === 'style'
    );
    if (!styleEntry) continue;

    const defaultEntry =
      argDefault !== undefined
        ? entries.find(
            (e) => normalizeStyleLookupKey(e.keyName) === normName && e.handler === 'default'
          )
        : undefined;

    const items: MultiSpanPatchItem[] = [];
    if (argDefault !== undefined && !defaultEntry) {
      const replaceStart = styleEntry.valueStart ?? styleEntry.entryStart;
      const replacement =
        styleEntry.valueStart !== undefined
          ? `${bracedBody}${defaultSuffix}`
          : styleDef;
      items.push({
        startOffset: replaceStart,
        endOffset: styleEntry.entryEnd,
        replacement,
        expectedText: source.slice(replaceStart, styleEntry.entryEnd),
        lineEndingPolicy: 'document',
        descriptionRu: `Обновление стиля '${normName}' и значения по умолчанию`,
      });
    } else {
      const replaceStart = styleEntry.valueStart ?? styleEntry.entryStart;
      const replacement = styleEntry.valueStart !== undefined ? bracedBody : `${normName}/.style=${bracedBody}`;
      items.push({
        startOffset: replaceStart,
        endOffset: styleEntry.entryEnd,
        replacement,
        expectedText: source.slice(replaceStart, styleEntry.entryEnd),
        lineEndingPolicy: 'document',
        descriptionRu: `Обновление стиля '${normName}'`,
      });
      if (argDefault !== undefined && defaultEntry) {
        const dStart = defaultEntry.valueStart ?? defaultEntry.entryStart;
        const dRepl =
          defaultEntry.valueStart !== undefined
            ? wrapBracesIfNeeded(argDefault)
            : `${normName}/.default=${wrapBracesIfNeeded(argDefault)}`;
        items.push({
          startOffset: dStart,
          endOffset: defaultEntry.entryEnd,
          replacement: dRepl,
          expectedText: source.slice(dStart, defaultEntry.entryEnd),
          lineEndingPolicy: 'document',
          descriptionRu: `Обновление /.default для стиля '${normName}'`,
        });
      }
    }
    return applyMultiSpanCheckedPatch(source, items);
  }

  // 2. Append to the last preamble `\tikzset{...}`.
  if (tikzsetArgSpans.length > 0) {
    const argSpan = tikzsetArgSpans[tikzsetArgSpans.length - 1];
    const inner = source.slice(argSpan.start + 1, argSpan.end - 1);
    const entries = parsePgfKeysAst(inner, argSpan.start + 1);
    if (entries.length === 0) {
      return applyMultiSpanCheckedPatch(source, [
        {
          startOffset: argSpan.start + 1,
          endOffset: argSpan.end - 1,
          replacement: styleDef,
          expectedText: inner,
          lineEndingPolicy: 'document',
          descriptionRu: `Добавление стиля '${normName}' в \\tikzset`,
        },
      ]);
    }
    const last = entries[entries.length - 1];
    const trailingComma = findNextCommaOutsideComment(source, last.entryEnd, argSpan.end - 1);
    const insertAt = trailingComma !== -1 ? trailingComma + 1 : last.entryEnd;
    const prefix = trailingComma !== -1 ? ' ' : ', ';
    return applyMultiSpanCheckedPatch(source, [
      {
        startOffset: insertAt,
        endOffset: insertAt,
        replacement: `${prefix}${styleDef}`,
        expectedText: '',
        lineEndingPolicy: 'document',
        descriptionRu: `Добавление стиля '${normName}' в \\tikzset`,
      },
    ]);
  }

  // 3. Insert a fresh `\tikzset{...}` block before `\begin{document}` or `\begin{tikzpicture}`.
  const insertPos = findPreambleInsertOffset(source, doc);
  return applyMultiSpanCheckedPatch(source, [
    {
      startOffset: insertPos,
      endOffset: insertPos,
      replacement: `\\tikzset{${styleDef}}${eol}`,
      expectedText: '',
      lineEndingPolicy: 'document',
      descriptionRu: `Создание \\tikzset со стилем '${normName}'`,
    },
  ]);
}

/**
 * Plans an atomic patch wrapping `[startOffset, endOffset)` inside `\begin{scope}[optionsRaw] ... \end{scope}`
 * while preserving exact inner bytes, comments, and CRLF/LF line endings.
 */
export function planWrapStatementsInScope(
  source: string,
  startOffset: number,
  endOffset: number,
  optionsRaw: string
): MultiSpanPatchResult {
  if (
    startOffset < 0 ||
    endOffset > source.length ||
    endOffset <= startOffset
  ) {
    return failPatch(
      source,
      `Некорректный диапазон для оборачивания в scope: [${startOffset}..${endOffset}].`
    );
  }

  const eol = detectEol(source);
  const indent = leadingHorizontalIndent(source, startOffset);
  const trimmedOpts = optionsRaw.trim();
  const optPart = trimmedOpts
    ? trimmedOpts.startsWith('[') && trimmedOpts.endsWith(']')
      ? trimmedOpts
      : `[${trimmedOpts}]`
    : '';
  const inner = source.slice(startOffset, endOffset);
  const endsWithNewline = inner.endsWith('\n') || inner.endsWith('\r');

  const closeReplacement = endsWithNewline
    ? `${indent}\\end{scope}${eol}`
    : `${eol}${indent}\\end{scope}`;

  return applyMultiSpanCheckedPatch(source, [
    {
      startOffset,
      endOffset: startOffset,
      replacement: `\\begin{scope}${optPart}${eol}${indent}`,
      expectedText: '',
      lineEndingPolicy: 'document',
      descriptionRu: 'Открытие среды \\begin{scope}',
    },
    {
      startOffset: endOffset,
      endOffset,
      replacement: closeReplacement,
      expectedText: '',
      lineEndingPolicy: 'document',
      descriptionRu: 'Закрытие среды \\end{scope}',
    },
  ]);
}

/**
 * Plans an atomic patch ensuring `\pgfdeclarelayer{layerName}` and `\pgfsetlayers{...}`
 * include `layerName`. No-op if already declared and ordered.
 */
export function planDeclarePgfLayer(
  source: string,
  layerName: string
): MultiSpanPatchResult {
  const clean = validateLayerName(layerName);
  if (!clean) {
    return failPatch(source, `Недопустимое имя слоя PGF: '${layerName}'.`);
  }
  const doc = parseTikzCst(source);
  const items = buildDeclareLayerPatchItems(source, doc, clean);
  return applyMultiSpanCheckedPatch(source, items);
}

function findParentStatement(
  statements: readonly TikzStatement[],
  targetId: string,
  parent: TikzStatement | null
): TikzStatement | null | undefined {
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    if (stmt.id === targetId) return parent;
    if (stmt.children.length > 0) {
      const found = findParentStatement(stmt.children, targetId, stmt);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Plans an atomic patch moving a CST statement into `\begin{pgfonlayer}{layerName}`,
 * declaring the layer and updating `\pgfsetlayers` in the same Undo-able transaction if needed.
 */
export function planMoveStatementToLayer(
  source: string,
  statementId: string,
  layerName: string
): MultiSpanPatchResult {
  const clean = validateLayerName(layerName);
  if (!clean) {
    return failPatch(source, `Недопустимое имя слоя PGF: '${layerName}'.`);
  }

  const doc = parseTikzCst(source);
  const stmt = findStatementById(doc, statementId);
  if (!stmt) {
    return failPatch(source, `Узел CST '${statementId}' не найден в документе.`);
  }

  let parent: TikzStatement | null = null;
  for (let i = 0; i < doc.pictures.length; i++) {
    const found = findParentStatement(doc.pictures[i].statements, statementId, null);
    if (found !== undefined) {
      parent = found;
      break;
    }
  }

  const declareItems = buildDeclareLayerPatchItems(source, doc, clean);

  // Already in the target layer.
  if (parent && parent.kind === 'layer') {
    const currentLayer = extractLayerNameFromStatement(source, parent);
    if (currentLayer === clean) {
      return applyMultiSpanCheckedPatch(source, declareItems);
    }

    // Sole child of an existing pgfonlayer: rename the layer header cleanly.
    if (parent.children.length === 1) {
      const headerRaw = source.slice(parent.span.start, stmt.span.start);
      const envOpenEnd = headerRaw.indexOf('}');
      if (envOpenEnd !== -1) {
        const argOpenRel = headerRaw.indexOf('{', envOpenEnd + 1);
        if (argOpenRel !== -1) {
          const argCloseRel = findMatchingBrace(headerRaw, argOpenRel, headerRaw.length);
          if (argCloseRel !== -1) {
            const absStart = parent.span.start + argOpenRel + 1;
            const absEnd = parent.span.start + argCloseRel - 1;
            return applyMultiSpanCheckedPatch(source, [
              ...declareItems,
              {
                startOffset: absStart,
                endOffset: absEnd,
                replacement: clean,
                expectedText: source.slice(absStart, absEnd),
                lineEndingPolicy: 'exact',
                descriptionRu: `Перенос оператора '${statementId}' на слой '${clean}'`,
              },
            ]);
          }
        }
      }
    }
  }

  const eol = detectEol(source);
  const indent = leadingHorizontalIndent(source, stmt.span.start);
  const stmtText = source.slice(stmt.span.start, stmt.span.end);

  return applyMultiSpanCheckedPatch(source, [
    ...declareItems,
    {
      startOffset: stmt.span.start,
      endOffset: stmt.span.end,
      replacement: `\\begin{pgfonlayer}{${clean}}${eol}${indent}${stmtText}${eol}${indent}\\end{pgfonlayer}`,
      expectedText: stmtText,
      lineEndingPolicy: 'document',
      descriptionRu: `Перенос оператора '${statementId}' на слой '${clean}'`,
    },
  ]);
}
