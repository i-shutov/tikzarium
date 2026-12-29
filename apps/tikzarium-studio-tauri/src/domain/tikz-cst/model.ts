/**
 * Span-Preserving Clean-TikZ CST data model (TS-1, mirror of Rust `tikz_cst`).
 *
 * Uses UTF-16 code-unit offsets and 1-based physical line numbers (`\r\n` = 1 newline)
 * matching JavaScript strings and `sourceDigest.ts`.
 */

/** Maximum source size accepted by `parseTikzCst` before failing closed with `truncated: true`. */
export const MAX_CST_SOURCE_CHARS = 12 * 1024 * 1024;

/** Maximum nesting depth for braces/brackets/parens and container blocks. */
export const MAX_GROUP_DEPTH = 96;

/** Maximum total CST nodes emitted per parse to bound memory and latency on pathological inputs. */
export const MAX_CST_NODES = 16_384;

/** Legacy ownership metadata prefix retained strictly for read-compatibility and cleanup. */
export const LEGACY_N1_MARKER = ' % tikzarium:n1:';

export interface CharSpan {
  /** Inclusive UTF-16 code-unit offset from document start. */
  start: number;
  /** Exclusive UTF-16 code-unit offset from document start. */
  end: number;
  /** 1-based physical line containing `start`. */
  lineStart: number;
  /** 1-based physical line containing the last code unit of the span (or `lineStart` if empty). */
  lineEnd: number;
}

/** Three-class decidability boundary (`TIKZ_FULL_SEMANTICS_SPEC_RU.md §3`). */
export type DecidabilityClass = 'class-a' | 'class-b' | 'class-c';

/** Editability classification for a CST parameter token (`§4.1`). */
export type EditabilityMode =
  | 'free-literal'
  | 'parametric-var'
  | 'relational-offset'
  | 'derived-zero-dof';

export type PreambleItemKind =
  | 'usepackage'
  | 'usetikzlibrary'
  | 'usepgfplotslibrary'
  | 'tikzset'
  | 'pgfplotsset'
  | 'pgfdeclarelayer'
  | 'pgfsetlayers'
  | 'definecolor'
  | 'colorlet'
  | 'pgfmath-macro'
  | 'command-def'
  | 'input'
  | 'other';

export interface PreambleItem {
  id: string;
  kind: PreambleItemKind;
  span: CharSpan;
  decidability: DecidabilityClass;
  name?: string;
  optionsSpan?: CharSpan;
  argSpan?: CharSpan;
  refusedToken?: string;
}

export type TikzStatementKind =
  | 'scope'
  | 'layer'
  | 'foreach'
  | 'tikzmath'
  | 'axis'
  | 'path'
  | 'node'
  | 'package'
  | 'opaque'
  | 'refused';

export interface TikzStatement {
  id: string;
  kind: TikzStatementKind;
  span: CharSpan;
  decidability: DecidabilityClass;
  /** Leading command or environment name (e.g. `\\draw`, `scope`, `pgfonlayer`, `axis`). */
  head: string;
  optionsSpan?: CharSpan;
  /** Exact braced body of package statements that expose a separate argument. */
  bodySpan?: CharSpan;
  nodeName?: string;
  nodeAtRaw?: string;
  hasInlineNode?: boolean;
  legacyN1Span?: CharSpan;
  reason?: string;
  children: TikzStatement[];
}

export interface TikzPictureBlock {
  id: string;
  span: CharSpan;
  bodySpan: CharSpan;
  optionsSpan?: CharSpan;
  closed: boolean;
  statements: TikzStatement[];
  opaqueCount: number;
  refusedCount: number;
  legacyN1Count: number;
}

export interface TikzCstDocument {
  schemaVersion: 1;
  revision: number;
  sourceLength: number;
  lineCount: number;
  lineEnding: '\r\n' | '\n' | 'mixed';
  truncated: boolean;
  truncationReason?: string;
  preamble: PreambleItem[];
  pictures: TikzPictureBlock[];
  opaqueCount: number;
  refusedCount: number;
  legacyN1Count: number;
  totalNodes: number;
}
