/**
 * Lossless, non-throwing Span-Preserving Clean-TikZ CST parser (TS-1).
 *
 * Mirrors the Rust `tikz_cst` module:
 * - Never fails or throws on Class-B (`OpaqueSpanNode`) or Class-C (`RefusedControlNode`)
 *   constructs — isolates only the affected statement and continues parsing siblings.
 * - Preserves exact UTF-16 code-unit spans and 1-based physical lines (`\r\n` = 1 newline).
 * - Provides `planCleanLegacyN1` to strip verified ` % tikzarium:n1:<hex>` suffixes cleanly.
 */

import {
  MAX_CST_NODES,
  MAX_CST_SOURCE_CHARS,
  MAX_GROUP_DEPTH,
} from './model';
import type {
  CharSpan,
  DecidabilityClass,
  EditabilityMode,
  PreambleItem,
  PreambleItemKind,
  TikzCstDocument,
  TikzPictureBlock,
  TikzStatement,
  TikzStatementKind,
} from './model';
import {
  CLASS_C_TOKENS,
  computeLineStarts,
  detectClassCToken,
  detectLegacyN1Span,
  detectLineEnding,
  extractNodeNameAndAt,
  findMatchingBrace,
  findMatchingBracket,
  findMatchingEnvEnd,
  findStatementEnd,
  hasInlineNodeInPath,
  isVerbatimEnvName,
  makeCharSpan,
  matchBeginOrEndEnv,
  readControlWord,
  relativeCoordinateParenAt,
  skipHorizontalWs,
  skipLineComment,
  skipWsAndComments,
  startsWithAt,
  trySkipVerb,
  trySkipVerbatimEnv,
} from './lexer';
import type { MultiSpanPatchItem } from './multiSpanPatch';

const CC_PERCENT = 37;
const CC_SEMI = 59;
const CC_LBRACKET = 91;
const CC_BACKSLASH = 92;
const CC_LBRACE = 123;
const CC_LF = 10;
const CC_CR = 13;

const PATH_COMMANDS: ReadonlySet<string> = new Set([
  '\\path',
  '\\draw',
  '\\fill',
  '\\filldraw',
  '\\pattern',
  '\\shade',
  '\\shadedraw',
  '\\clip',
  '\\useasboundingbox',
  '\\addplot',
  '\\addplot3',
]);

const NODE_COMMANDS: ReadonlySet<string> = new Set(['\\node', '\\coordinate', '\\pic']);

const CLASS_B_COMMANDS: ReadonlySet<string> = new Set([
  '\\newcommand',
  '\\renewcommand',
  '\\providecommand',
  '\\newenvironment',
  '\\renewenvironment',
  '\\def',
  '\\xdef',
  '\\edef',
  '\\gdef',
  '\\input',
  '\\include',
  '\\savebox',
  '\\lrbox',
  '\\sbox',
  '\\usebox',
]);

const IF_COMMANDS: ReadonlySet<string> = new Set([
  '\\if',
  '\\ifnum',
  '\\ifdim',
  '\\ifx',
  '\\ifdefined',
  '\\ifdef',
  '\\ifcsname',
  '\\ifbool',
  '\\iftoggle',
  '\\ifodd',
  '\\ifcat',
  '\\iftrue',
  '\\iffalse',
]);

const PACKAGE_COMMANDS: ReadonlySet<string> = new Set([
  '\\matrix',
  '\\graph',
  '\\tikzset',
  '\\pgfplotsset',
  '\\pgfmathsetmacro',
  '\\pgfmathtruncatemacro',
  '\\pgfmathparse',
  '\\pgfmathdeclarefunction',
  '\\pgfdeclarelayer',
  '\\pgfsetlayers',
  '\\definecolor',
  '\\colorlet',
  '\\scoped',
  '\\onslide',
  '\\only',
  '\\uncover',
  '\\visible',
  '\\alt',
  '\\circuitikz',
  '\\tikzfillbetween',
  '\\chemfig',
  '\\chemmove',
  '\\quantikz',
  '\\drawaxes',
  '\\nodepart',
]);

const AXIS_ENVS: ReadonlySet<string> = new Set([
  'axis',
  'semilogxaxis',
  'semilogyaxis',
  'loglogaxis',
  'polaraxis',
  'groupplot',
]);

const PACKAGE_ENVS: ReadonlySet<string> = new Set([
  'tikzcd',
  'forest',
  'circuitikz',
  'quantikz',
  'modiagram',
]);

const OPAQUE_ENVS: ReadonlySet<string> = new Set(['minipage', 'lrbox', 'savebox']);

const PREAMBLE_COMMAND_MAP: ReadonlyMap<string, { kind: PreambleItemKind; decidability: DecidabilityClass }> =
  new Map([
    ['\\usepackage', { kind: 'usepackage', decidability: 'class-a' }],
    ['\\usetikzlibrary', { kind: 'usetikzlibrary', decidability: 'class-a' }],
    ['\\usepgfplotslibrary', { kind: 'usepgfplotslibrary', decidability: 'class-a' }],
    ['\\tikzset', { kind: 'tikzset', decidability: 'class-a' }],
    ['\\pgfplotsset', { kind: 'pgfplotsset', decidability: 'class-a' }],
    ['\\pgfdeclarelayer', { kind: 'pgfdeclarelayer', decidability: 'class-a' }],
    ['\\pgfsetlayers', { kind: 'pgfsetlayers', decidability: 'class-a' }],
    ['\\definecolor', { kind: 'definecolor', decidability: 'class-a' }],
    ['\\colorlet', { kind: 'colorlet', decidability: 'class-a' }],
    ['\\pgfmathsetmacro', { kind: 'pgfmath-macro', decidability: 'class-a' }],
    ['\\pgfmathtruncatemacro', { kind: 'pgfmath-macro', decidability: 'class-a' }],
    ['\\pgfmathparse', { kind: 'pgfmath-macro', decidability: 'class-a' }],
    ['\\pgfmathdeclarefunction', { kind: 'pgfmath-macro', decidability: 'class-a' }],
    ['\\newcommand', { kind: 'command-def', decidability: 'class-b' }],
    ['\\renewcommand', { kind: 'command-def', decidability: 'class-b' }],
    ['\\providecommand', { kind: 'command-def', decidability: 'class-b' }],
    ['\\newenvironment', { kind: 'command-def', decidability: 'class-b' }],
    ['\\renewenvironment', { kind: 'command-def', decidability: 'class-b' }],
    ['\\def', { kind: 'command-def', decidability: 'class-b' }],
    ['\\xdef', { kind: 'command-def', decidability: 'class-b' }],
    ['\\edef', { kind: 'command-def', decidability: 'class-b' }],
    ['\\gdef', { kind: 'command-def', decidability: 'class-b' }],
    ['\\input', { kind: 'input', decidability: 'class-b' }],
    ['\\include', { kind: 'input', decidability: 'class-b' }],
  ]);

interface ParseCtx {
  source: string;
  lineStarts: number[];
  nextPreambleId: number;
  nextPicId: number;
  nextStmtId: number;
  totalNodes: number;
  truncated: boolean;
  truncationReason?: string;
}

function allocNode(ctx: ParseCtx): boolean {
  if (ctx.totalNodes >= MAX_CST_NODES) {
    ctx.truncated = true;
    ctx.truncationReason = `Достигнут лимит узлов CST (${MAX_CST_NODES}).`;
    return false;
  }
  ctx.totalNodes++;
  return true;
}

function isPackageControlWord(name: string): boolean {
  return (
    PACKAGE_COMMANDS.has(name) ||
    name.startsWith('\\tkz') ||
    name.startsWith('\\ctikz') ||
    name.startsWith('\\tdplot') ||
    name.startsWith('\\stanli')
  );
}

function consumeOptionalBracket(
  source: string,
  pos: number,
  limit: number
): { span?: { start: number; end: number }; end: number } {
  const start = skipWsAndComments(source, pos, limit);
  if (start < limit && source.charCodeAt(start) === CC_LBRACKET) {
    const close = findMatchingBracket(source, start, limit);
    if (close !== -1) {
      return { span: { start, end: close }, end: close };
    }
  }
  return { end: pos };
}

function consumeOptionalBrace(
  source: string,
  pos: number,
  limit: number
): { span?: { start: number; end: number }; end: number } {
  const start = skipWsAndComments(source, pos, limit);
  if (start < limit && source.charCodeAt(start) === CC_LBRACE) {
    const close = findMatchingBrace(source, start, limit);
    if (close !== -1) {
      return { span: { start, end: close }, end: close };
    }
  }
  return { end: pos };
}

/** Finds end of the physical line containing `pos` (excludes `\r\n`/`\n`). */
function lineContentEndAt(source: string, pos: number, limit: number): number {
  const nl = source.indexOf('\n', pos);
  if (nl === -1 || nl >= limit) return limit;
  if (nl > pos && source.charCodeAt(nl - 1) === CC_CR) return nl - 1;
  return nl;
}

/** Finds start of the physical line containing `pos`. */
function lineStartAt(source: string, pos: number): number {
  const prevNl = pos > 0 ? source.lastIndexOf('\n', pos - 1) : -1;
  return prevNl === -1 ? 0 : prevNl + 1;
}

/** Advances past a TeX conditional `\if...` up to its matching `\fi` (or `limit`). */
function findMatchingFi(source: string, start: number, limit: number): number {
  let depth = 1;
  let p = start;
  while (p < limit) {
    const ch = source.charCodeAt(p);
    if (ch === CC_PERCENT) {
      p = skipLineComment(source, p, limit);
      continue;
    }
    if (ch === CC_BACKSLASH) {
      const verbEnd = trySkipVerb(source, p, limit);
      if (verbEnd !== -1) {
        p = verbEnd;
        continue;
      }
      const envSkip = trySkipVerbatimEnv(source, p, limit);
      if (envSkip !== null) {
        p = envSkip.end;
        continue;
      }
      const cw = readControlWord(source, p, limit);
      if (cw) {
        if (IF_COMMANDS.has(cw.name)) {
          depth++;
        } else if (cw.name === '\\fi') {
          depth--;
          if (depth === 0) return cw.end;
        }
        p = cw.end;
        continue;
      }
      p += 2;
      continue;
    }
    p++;
  }
  return limit;
}

/** Advances past a Class-C command carefully without swallowing subsequent sibling lines. */
function consumeRefusedStatementEnd(source: string, cmdName: string, cmdEnd: number, limit: number): number {
  // `\directlua{...}`, `\latelua{...}`, `\pgfextra{...}`, `\write18{...}`
  let p = cmdEnd;
  if (cmdName === '\\write' && startsWithAt(source, p, limit, '18')) {
    p += 2;
  }
  if (cmdName === '\\csname') {
    const found = source.indexOf('\\endcsname', p);
    if (found !== -1 && found + 10 <= limit) {
      return found + 10;
    }
  }
  const afterWs = skipHorizontalWs(source, p, limit);
  if (afterWs < limit && source.charCodeAt(afterWs) === CC_LBRACE) {
    const close = findMatchingBrace(source, afterWs, limit);
    if (close !== -1) {
      const maybeSemi = skipHorizontalWs(source, close, limit);
      if (maybeSemi < limit && source.charCodeAt(maybeSemi) === CC_SEMI) {
        return maybeSemi + 1;
      }
      return close;
    }
  }
  const lineEnd = lineContentEndAt(source, p, limit);
  const stmt = findStatementEnd(source, p, lineEnd);
  return stmt.hasSemicolon ? stmt.end : lineEnd;
}

function consumeClassBEnd(source: string, cmdName: string, cmdEnd: number, limit: number): number {
  if (IF_COMMANDS.has(cmdName)) {
    return findMatchingFi(source, cmdEnd, limit);
  }
  if (cmdName === '\\input' || cmdName === '\\include') {
    const br = consumeOptionalBrace(source, cmdEnd, limit);
    if (br.span) return br.end;
    return lineContentEndAt(source, cmdEnd, limit);
  }
  if (
    cmdName === '\\newcommand' ||
    cmdName === '\\renewcommand' ||
    cmdName === '\\providecommand' ||
    cmdName === '\\newenvironment' ||
    cmdName === '\\renewenvironment'
  ) {
    let p = skipWsAndComments(source, cmdEnd, limit);
    if (p < limit && source.charCodeAt(p) === 42) p++; // optional '*'
    p = skipWsAndComments(source, p, limit);
    // Command name `{ \foo }` or `\foo`
    if (p < limit && source.charCodeAt(p) === CC_LBRACE) {
      const c = findMatchingBrace(source, p, limit);
      if (c === -1) return limit;
      p = c;
    } else if (p < limit && source.charCodeAt(p) === CC_BACKSLASH) {
      const cw = readControlWord(source, p, limit);
      p = cw ? cw.end : p + 2;
    }
    // Optional [nargs] and [default]
    for (let k = 0; k < 2; k++) {
      const opt = consumeOptionalBracket(source, p, limit);
      if (!opt.span) break;
      p = opt.end;
    }
    // Body `{...}` (and second `{...}` for *environment)
    const bodyCount = cmdName.endsWith('environment') ? 2 : 1;
    for (let k = 0; k < bodyCount; k++) {
      const br = consumeOptionalBrace(source, p, limit);
      if (!br.span) break;
      p = br.end;
    }
    return p;
  }
  if (cmdName === '\\def' || cmdName === '\\xdef' || cmdName === '\\edef' || cmdName === '\\gdef') {
    let p = skipWsAndComments(source, cmdEnd, limit);
    if (p < limit && source.charCodeAt(p) === CC_BACKSLASH) {
      const cw = readControlWord(source, p, limit);
      p = cw ? cw.end : p + 2;
    }
    // Skip parameter text until `{` (or line end if malformed).
    const lineEnd = lineContentEndAt(source, p, limit);
    while (p < limit && source.charCodeAt(p) !== CC_LBRACE) {
      const ch = source.charCodeAt(p);
      if (ch === CC_PERCENT) {
        p = skipLineComment(source, p, limit);
        continue;
      }
      if (ch === CC_LF && p >= lineEnd) break;
      p++;
    }
    if (p < limit && source.charCodeAt(p) === CC_LBRACE) {
      const close = findMatchingBrace(source, p, limit);
      if (close !== -1) return close;
    }
    return lineEnd;
  }
  // `\savebox`, `\lrbox`, `\sbox`, `\usebox`
  const lineEnd = lineContentEndAt(source, cmdEnd, limit);
  let p = cmdEnd;
  while (p < limit) {
    const br = consumeOptionalBrace(source, p, limit);
    if (!br.span) break;
    p = br.end;
  }
  return p > cmdEnd ? p : lineEnd;
}

function attachLegacyN1(ctx: ParseCtx, stmt: TikzStatement): void {
  const ls = lineStartAt(ctx.source, Math.max(0, stmt.span.end - 1));
  const le = lineContentEndAt(ctx.source, ls, ctx.source.length);
  const hit = detectLegacyN1Span(ctx.source, ls, le);
  if (hit) {
    stmt.legacyN1Span = makeCharSpan(ctx.lineStarts, hit.start, hit.end);
  }
}

function countLegacyN1InRange(source: string, start: number, end: number): number {
  let count = 0;
  let pos = start;
  let activeVerbatimEnd: string | null = null;

  while (pos < end) {
    const nl = source.indexOf('\n', pos);
    const rawEnd = nl === -1 || nl > end ? end : nl;
    const cleanEnd = rawEnd > pos && source.charCodeAt(rawEnd - 1) === CC_CR ? rawEnd - 1 : rawEnd;

    let lineScan = pos;
    if (activeVerbatimEnd !== null) {
      const idx = source.indexOf(activeVerbatimEnd, pos);
      if (idx !== -1 && idx + activeVerbatimEnd.length <= cleanEnd) {
        lineScan = idx + activeVerbatimEnd.length;
        activeVerbatimEnd = null;
      } else {
        if (nl === -1 || nl >= end) break;
        pos = nl + 1;
        continue;
      }
    }

    let checkStart = lineScan;
    let openedUnclosed = false;
    let cur = lineScan;
    while (cur < cleanEnd) {
      const ch = source.charCodeAt(cur);
      if (ch === CC_PERCENT) break;
      if (ch === CC_BACKSLASH) {
        const verbEnd = trySkipVerb(source, cur, cleanEnd);
        if (verbEnd !== -1) {
          cur = verbEnd;
          continue;
        }
        const envOpen = matchBeginOrEndEnv(source, cur, cleanEnd, '\\begin');
        if (envOpen && isVerbatimEnvName(envOpen.envName)) {
          const endMarker = `\\end{${envOpen.envName}}`;
          const sameLineClose = source.indexOf(endMarker, envOpen.end);
          if (sameLineClose !== -1 && sameLineClose < cleanEnd) {
            cur = sameLineClose + endMarker.length;
            checkStart = cur;
            continue;
          }
          activeVerbatimEnd = endMarker;
          openedUnclosed = true;
          break;
        }
        const cw = readControlWord(source, cur, cleanEnd);
        cur = cw ? cw.end : cur + 2;
        continue;
      }
      cur++;
    }
    if (!openedUnclosed && detectLegacyN1Span(source, checkStart, cleanEnd) !== null) {
      count++;
    }

    if (nl === -1 || nl >= end) break;
    pos = nl + 1;
  }

  return count;
}

function countDescendants(statements: readonly TikzStatement[]): {
  opaqueCount: number;
  refusedCount: number;
} {
  let opaqueCount = 0;
  let refusedCount = 0;
  for (let i = 0; i < statements.length; i++) {
    const s = statements[i];
    if (s.kind === 'opaque') opaqueCount++;
    else if (s.kind === 'refused') refusedCount++;
    if (s.children.length > 0) {
      const sub = countDescendants(s.children);
      opaqueCount += sub.opaqueCount;
      refusedCount += sub.refusedCount;
    }
  }
  return { opaqueCount, refusedCount };
}

function makeStmt(
  ctx: ParseCtx,
  kind: TikzStatementKind,
  decidability: DecidabilityClass,
  head: string,
  start: number,
  end: number,
  extra?: Partial<TikzStatement>
): TikzStatement {
  const id = `stmt-${ctx.nextStmtId++}`;
  return {
    id,
    kind,
    span: makeCharSpan(ctx.lineStarts, start, end),
    decidability,
    head,
    children: [],
    ...extra,
  };
}

function parseStatementSequence(
  ctx: ParseCtx,
  start: number,
  limit: number,
  depth: number
): TikzStatement[] {
  const source = ctx.source;
  const statements: TikzStatement[] = [];
  let pos = start;

  while (pos < limit) {
    pos = skipWsAndComments(source, pos, limit);
    if (pos >= limit) break;

    if (!allocNode(ctx)) break;

    if (depth >= MAX_GROUP_DEPTH) {
      statements.push(
        makeStmt(ctx, 'opaque', 'class-b', '<depth-limit>', pos, limit, {
          reason: `Превышена глубина вложенности (${MAX_GROUP_DEPTH}).`,
        })
      );
      break;
    }

    const ch = source.charCodeAt(pos);

    if (ch === CC_BACKSLASH) {
      // 1. `\verb*?<d>...<d>`
      const verbEnd = trySkipVerb(source, pos, limit);
      if (verbEnd !== -1) {
        statements.push(
          makeStmt(ctx, 'opaque', 'class-b', '\\verb', pos, verbEnd, { reason: 'verbatim' })
        );
        pos = verbEnd;
        continue;
      }

      // 2. `\begin{env} ... \end{env}`
      const envOpen = matchBeginOrEndEnv(source, pos, limit, '\\begin');
      if (envOpen) {
        if (isVerbatimEnvName(envOpen.envName)) {
          const skip = trySkipVerbatimEnv(source, pos, limit);
          const endPos = skip ? skip.end : limit;
          statements.push(
            makeStmt(ctx, 'opaque', 'class-b', envOpen.envName, pos, endPos, {
              reason: 'verbatim',
            })
          );
          pos = endPos;
          continue;
        }

        let bodyStart = envOpen.end;
        let optionsSpan: CharSpan | undefined;
        let envDecidability: DecidabilityClass = 'class-a';
        let envReason: string | undefined;

        if (envOpen.envName === 'pgfonlayer') {
          const layerArg = consumeOptionalBrace(source, bodyStart, limit);
          if (layerArg.span) {
            bodyStart = layerArg.end;
            envReason = source.slice(layerArg.span.start + 1, layerArg.span.end - 1).trim();
          }
        } else {
          const opt = consumeOptionalBracket(source, bodyStart, limit);
          if (opt.span) {
            optionsSpan = makeCharSpan(ctx.lineStarts, opt.span.start, opt.span.end);
            bodyStart = opt.end;
            const headerClassC = detectClassCToken(source, opt.span.start, opt.span.end);
            if (headerClassC) {
              envDecidability = 'class-c';
              envReason = headerClassC;
            }
          }
        }

        const envEnd = findMatchingEnvEnd(source, envOpen.envName, bodyStart, limit);

        if (OPAQUE_ENVS.has(envOpen.envName)) {
          statements.push(
            makeStmt(ctx, 'opaque', 'class-b', envOpen.envName, pos, envEnd.fullEnd, {
              optionsSpan,
              reason: 'boxed-environment',
            })
          );
          pos = envEnd.fullEnd;
          continue;
        }

        const isScope = envOpen.envName === 'scope' || envOpen.envName === 'scoped';
        const isLayer = envOpen.envName === 'pgfonlayer';
        const isAxis = AXIS_ENVS.has(envOpen.envName);
        const isPkgEnv = PACKAGE_ENVS.has(envOpen.envName);

        if (envDecidability === 'class-c') {
          statements.push(
            makeStmt(ctx, 'refused', 'class-c', envOpen.envName, pos, envEnd.fullEnd, {
              optionsSpan,
              reason: envReason,
            })
          );
          pos = envEnd.fullEnd;
          continue;
        }

        if (isScope || isLayer || isAxis) {
          const kind: TikzStatementKind = isScope ? 'scope' : isLayer ? 'layer' : 'axis';
          const children = parseStatementSequence(ctx, bodyStart, envEnd.bodyEnd, depth + 1);
          statements.push(
            makeStmt(ctx, kind, 'class-a', envOpen.envName, pos, envEnd.fullEnd, {
              optionsSpan,
              reason: envReason,
              children,
            })
          );
          pos = envEnd.fullEnd;
          continue;
        }

        if (isPkgEnv) {
          const bodyClassC = detectClassCToken(source, bodyStart, envEnd.bodyEnd);
          if (bodyClassC) {
            statements.push(
              makeStmt(ctx, 'refused', 'class-c', envOpen.envName, pos, envEnd.fullEnd, {
                optionsSpan,
                reason: bodyClassC,
              })
            );
          } else {
            statements.push(
              makeStmt(ctx, 'package', 'class-a', envOpen.envName, pos, envEnd.fullEnd, {
                optionsSpan,
              })
            );
          }
          pos = envEnd.fullEnd;
          continue;
        }

        // Unknown environment: isolate as Class-B opaque (or Class-C if body uses refused tokens).
        const unkClassC = detectClassCToken(source, bodyStart, envEnd.bodyEnd);
        statements.push(
          makeStmt(
            ctx,
            unkClassC ? 'refused' : 'opaque',
            unkClassC ? 'class-c' : 'class-b',
            envOpen.envName,
            pos,
            envEnd.fullEnd,
            {
              optionsSpan,
              reason: unkClassC ?? 'unknown-environment',
            }
          )
        );
        pos = envEnd.fullEnd;
        continue;
      }

      // Skip stray unmatched `\end{...}` safely without hanging.
      const strayEnd = matchBeginOrEndEnv(source, pos, limit, '\\end');
      if (strayEnd) {
        pos = strayEnd.end;
        continue;
      }

      // 3. Control word statement.
      const cw = readControlWord(source, pos, limit);
      if (!cw) {
        // Control symbol such as `\\`, `\%`, `\;`
        pos = Math.min(limit, pos + 2);
        continue;
      }

      const cmd = cw.name;

      // 3a. Exact Class-C command head
      if (
        CLASS_C_TOKENS.has(cmd) ||
        (cmd === '\\write' && startsWithAt(source, cw.end, limit, '18'))
      ) {
        const isWrite18 = cmd === '\\write' && startsWithAt(source, cw.end, limit, '18');
        const reason = isWrite18 ? '\\write18' : cmd;
        const endPos = consumeRefusedStatementEnd(source, cmd, cw.end, limit);
        statements.push(makeStmt(ctx, 'refused', 'class-c', cmd, pos, endPos, { reason }));
        pos = Math.max(pos + 1, endPos);
        continue;
      }

      // 3b. `\foreach`
      if (cmd === '\\foreach') {
        let p = cw.end;
        let braceStart = -1;
        while (p < limit) {
          const c = source.charCodeAt(p);
          if (c === CC_PERCENT) {
            p = skipLineComment(source, p, limit);
            continue;
          }
          if (c === CC_BACKSLASH) {
            const v = trySkipVerb(source, p, limit);
            if (v !== -1) {
              p = v;
              continue;
            }
            const nextCw = readControlWord(source, p, limit);
            if (nextCw && (PATH_COMMANDS.has(nextCw.name) || NODE_COMMANDS.has(nextCw.name))) {
              break;
            }
            p = nextCw ? nextCw.end : p + 2;
            continue;
          }
          if (c === CC_LBRACE) {
            // Check if this `{` is the `in {list}` or the loop body.
            const before = source.slice(cw.end, p);
            if (/\bin\s*$/.test(before) || /\[.*\]\s*$/.test(before)) {
              const closeList = findMatchingBrace(source, p, limit);
              if (closeList === -1) break;
              p = closeList;
              continue;
            }
            braceStart = p;
            break;
          }
          if (c === CC_SEMI) break;
          p++;
        }

        if (braceStart !== -1) {
          const bodyEnd = findMatchingBrace(source, braceStart, limit);
          const fullEnd = bodyEnd === -1 ? limit : bodyEnd;
          const headerClassC = detectClassCToken(source, cw.end, braceStart);
          if (headerClassC) {
            statements.push(
              makeStmt(ctx, 'refused', 'class-c', cmd, pos, fullEnd, { reason: headerClassC })
            );
          } else {
            const children =
              bodyEnd === -1
                ? []
                : parseStatementSequence(ctx, braceStart + 1, bodyEnd - 1, depth + 1);
            statements.push(makeStmt(ctx, 'foreach', 'class-a', cmd, pos, fullEnd, { children }));
          }
          pos = Math.max(pos + 1, fullEnd);
        } else {
          const stmtEnd = findStatementEnd(source, p, limit);
          const headerClassC = detectClassCToken(source, cw.end, stmtEnd.end);
          statements.push(
            makeStmt(
              ctx,
              headerClassC ? 'refused' : 'foreach',
              headerClassC ? 'class-c' : 'class-a',
              cmd,
              pos,
              stmtEnd.end,
              headerClassC ? { reason: headerClassC } : undefined
            )
          );
          pos = Math.max(pos + 1, stmtEnd.end);
        }
        continue;
      }

      // 3c. `\tikzmath{...}`
      if (cmd === '\\tikzmath') {
        const br = consumeOptionalBrace(source, cw.end, limit);
        const fullEnd = br.span ? br.end : lineContentEndAt(source, cw.end, limit);
        const innerClassC = detectClassCToken(source, cw.end, fullEnd);
        statements.push(
          makeStmt(
            ctx,
            innerClassC ? 'refused' : 'tikzmath',
            innerClassC ? 'class-c' : 'class-a',
            cmd,
            pos,
            fullEnd,
            innerClassC ? { reason: innerClassC } : undefined
          )
        );
        pos = Math.max(pos + 1, fullEnd);
        continue;
      }

      // 3d. Class-B constructs (`\newcommand`, `\def`, `\input`, `\if...`, boxes)
      if (CLASS_B_COMMANDS.has(cmd) || IF_COMMANDS.has(cmd)) {
        const endPos = consumeClassBEnd(source, cmd, cw.end, limit);
        const innerClassC = detectClassCToken(source, cw.end, endPos);
        statements.push(
          makeStmt(
            ctx,
            innerClassC ? 'refused' : 'opaque',
            innerClassC ? 'class-c' : 'class-b',
            cmd,
            pos,
            endPos,
            { reason: innerClassC ?? (IF_COMMANDS.has(cmd) ? 'conditional' : 'macro-or-input') }
          )
        );
        pos = Math.max(pos + 1, endPos);
        continue;
      }

      // 3e. Path statements (`\draw`, `\path`, `\fill`, ..., `\addplot`)
      if (PATH_COMMANDS.has(cmd)) {
        const stmtEnd = findStatementEnd(source, cw.end, limit);
        const innerClassC = detectClassCToken(source, cw.end, stmtEnd.end);
        const opt = consumeOptionalBracket(source, cw.end, stmtEnd.end);
        const optionsSpan = opt.span
          ? makeCharSpan(ctx.lineStarts, opt.span.start, opt.span.end)
          : undefined;

        const body = skipWsAndComments(source, opt.end, stmtEnd.end);
        const macroGeometry = readControlWord(source, body, stmtEnd.end);
        const opaqueReason = macroGeometry ? 'macro-path-geometry' : !stmtEnd.hasSemicolon ? 'unterminated-path' : undefined;
        const stmt = makeStmt(
          ctx,
          innerClassC ? 'refused' : opaqueReason ? 'opaque' : 'path',
          innerClassC ? 'class-c' : opaqueReason ? 'class-b' : 'class-a',
          cmd,
          pos,
          stmtEnd.end,
          {
            optionsSpan,
            hasInlineNode: innerClassC || opaqueReason ? undefined : hasInlineNodeInPath(source, pos, stmtEnd.end),
            reason: innerClassC ?? opaqueReason,
          }
        );
        attachLegacyN1(ctx, stmt);
        statements.push(stmt);
        pos = Math.max(pos + 1, stmtEnd.end);
        continue;
      }

      // 3f. Node statements (`\node`, `\coordinate`, `\pic`)
      if (NODE_COMMANDS.has(cmd)) {
        const stmtEnd = findStatementEnd(source, cw.end, limit);
        const innerClassC = detectClassCToken(source, cw.end, stmtEnd.end);
        const meta = extractNodeNameAndAt(source, pos, stmtEnd.end);
        const optionsSpan = meta.optionsSpan
          ? makeCharSpan(ctx.lineStarts, meta.optionsSpan.start, meta.optionsSpan.end)
          : undefined;

        const stmt = makeStmt(
          ctx,
          innerClassC ? 'refused' : 'node',
          innerClassC ? 'class-c' : 'class-a',
          cmd,
          pos,
          stmtEnd.end,
          {
            optionsSpan,
            nodeName: meta.nodeName,
            nodeAtRaw: meta.nodeAtRaw,
            reason: innerClassC ?? undefined,
          }
        );
        attachLegacyN1(ctx, stmt);
        statements.push(stmt);
        pos = Math.max(pos + 1, stmtEnd.end);
        continue;
      }

      // 3g. Package statements (`\matrix`, `\graph`, `\tikzset`, `\tkz...`, `\ctikz...`, ...)
      if (isPackageControlWord(cmd)) {
        let endPos: number;
        let optionsSpan: CharSpan | undefined;
        let bodySpan: CharSpan | undefined;
        if (cmd === '\\tikzfillbetween') {
          const opts = consumeOptionalBracket(source, cw.end, limit);
          const style = consumeOptionalBrace(source, opts.end, limit);
          endPos = style.end;
          if (opts.span) optionsSpan = makeCharSpan(ctx.lineStarts, opts.span.start, opts.span.end);
          if (style.span) bodySpan = makeCharSpan(ctx.lineStarts, style.span.start, style.span.end);
        } else if (
          cmd === '\\tikzset' ||
          cmd === '\\pgfplotsset' ||
          cmd === '\\scoped' ||
          cmd === '\\pgfdeclarelayer' ||
          cmd === '\\pgfsetlayers'
        ) {
          const opt = consumeOptionalBracket(source, cw.end, limit);
          const br = consumeOptionalBrace(source, opt.end, limit);
          endPos = br.span ? br.end : findStatementEnd(source, cw.end, limit).end;
        } else {
          const stmtEnd = findStatementEnd(source, cw.end, limit);
          const lineEnd = lineContentEndAt(source, cw.end, limit);
          endPos = stmtEnd.hasSemicolon ? stmtEnd.end : Math.min(stmtEnd.end, Math.max(cw.end, lineEnd));
        }
        const innerClassC = detectClassCToken(source, cw.end, endPos);
        const stmt = makeStmt(
          ctx,
          innerClassC ? 'refused' : 'package',
          innerClassC ? 'class-c' : 'class-a',
          cmd,
          pos,
          endPos,
          { optionsSpan, ...(bodySpan && !innerClassC ? { bodySpan } : {}), reason: innerClassC ?? undefined }
        );
        attachLegacyN1(ctx, stmt);
        statements.push(stmt);
        pos = Math.max(pos + 1, endPos);
        continue;
      }

      // 3h. Unknown command: isolate cleanly as Class-B opaque (or Class-C if it triggers refusal).
      const lineEnd = lineContentEndAt(source, cw.end, limit);
      const stmtEnd = findStatementEnd(source, cw.end, limit);
      const endPos =
        stmtEnd.hasSemicolon && stmtEnd.end <= lineEnd ? stmtEnd.end : lineEnd;
      const innerClassC = detectClassCToken(source, cw.end, endPos);
      statements.push(
        makeStmt(
          ctx,
          innerClassC ? 'refused' : 'opaque',
          innerClassC ? 'class-c' : 'class-b',
          cmd,
          pos,
          endPos,
          { reason: innerClassC ?? 'unknown-command' }
        )
      );
      pos = Math.max(pos + 1, endPos);
      continue;
    }

    if (ch === CC_LBRACE) {
      const close = findMatchingBrace(source, pos, limit);
      const endPos = close === -1 ? limit : close;
      const innerClassC = detectClassCToken(source, pos + 1, endPos);
      statements.push(
        makeStmt(
          ctx,
          innerClassC ? 'refused' : 'opaque',
          innerClassC ? 'class-c' : 'class-b',
          '{...}',
          pos,
          endPos,
          { reason: innerClassC ?? 'group' }
        )
      );
      pos = Math.max(pos + 1, endPos);
      continue;
    }

    // Any other non-command token inside a picture: advance to `;` or line end.
    const lineEnd = lineContentEndAt(source, pos, limit);
    const stmtEnd = findStatementEnd(source, pos, lineEnd);
    pos = Math.max(pos + 1, stmtEnd.hasSemicolon ? stmtEnd.end : lineEnd);
  }

  return statements;
}

/**
 * Parses a TeX/TikZ document into a lossless, span-preserving `TikzCstDocument`.
 * Never throws on malformed TeX, Class-B macros, or Class-C primitives.
 */
export function parseTikzCst(source: string, revision = 0): TikzCstDocument {
  const lineEnding = detectLineEnding(source);

  if (source.length > MAX_CST_SOURCE_CHARS) {
    return {
      schemaVersion: 1,
      revision,
      sourceLength: source.length,
      lineCount: 0,
      lineEnding,
      truncated: true,
      truncationReason: `Размер исходника превышает лимит ${MAX_CST_SOURCE_CHARS} символов UTF-16.`,
      preamble: [],
      pictures: [],
      opaqueCount: 0,
      refusedCount: 0,
      legacyN1Count: 0,
      totalNodes: 0,
    };
  }

  const lineStarts = computeLineStarts(source);
  const ctx: ParseCtx = {
    source,
    lineStarts,
    nextPreambleId: 0,
    nextPicId: 0,
    nextStmtId: 0,
    totalNodes: 0,
    truncated: false,
  };

  const preamble: PreambleItem[] = [];
  const pictures: TikzPictureBlock[] = [];
  let opaqueCount = 0;
  let refusedCount = 0;
  let legacyN1Count = 0;

  const limit = source.length;
  let pos = 0;

  while (pos < limit) {
    pos = skipWsAndComments(source, pos, limit);
    if (pos >= limit) break;

    const ch = source.charCodeAt(pos);
    if (ch !== CC_BACKSLASH) {
      // Fast-forward to next backslash or comment on this line.
      const nextBs = source.indexOf('\\', pos + 1);
      const nextPct = source.indexOf('%', pos + 1);
      if (nextBs === -1 && nextPct === -1) break;
      if (nextBs === -1) pos = nextPct;
      else if (nextPct === -1) pos = nextBs;
      else pos = nextBs < nextPct ? nextBs : nextPct;
      continue;
    }

    // Skip `\verb` and verbatim environments outside `tikzpicture`.
    const verbEnd = trySkipVerb(source, pos, limit);
    if (verbEnd !== -1) {
      pos = verbEnd;
      continue;
    }
    const envSkip = trySkipVerbatimEnv(source, pos, limit);
    if (envSkip !== null) {
      pos = envSkip.end;
      continue;
    }

    // Match `\begin{tikzpicture}`
    const envOpen = matchBeginOrEndEnv(source, pos, limit, '\\begin');
    if (envOpen && envOpen.envName === 'tikzpicture') {
      if (!allocNode(ctx)) break;
      const opt = consumeOptionalBracket(source, envOpen.end, limit);
      const optionsSpan = opt.span
        ? makeCharSpan(lineStarts, opt.span.start, opt.span.end)
        : undefined;
      const bodyStart = opt.end;
      const envEnd = findMatchingEnvEnd(source, 'tikzpicture', bodyStart, limit);
      const statements = parseStatementSequence(ctx, bodyStart, envEnd.bodyEnd, 0);
      const counts = countDescendants(statements);
      const picN1Count = countLegacyN1InRange(source, bodyStart, envEnd.bodyEnd);

      pictures.push({
        id: `pic-${ctx.nextPicId++}`,
        span: makeCharSpan(lineStarts, pos, envEnd.fullEnd),
        bodySpan: makeCharSpan(lineStarts, bodyStart, envEnd.bodyEnd),
        optionsSpan,
        closed: envEnd.closed,
        statements,
        opaqueCount: counts.opaqueCount,
        refusedCount: counts.refusedCount,
        legacyN1Count: picN1Count,
      });

      opaqueCount += counts.opaqueCount;
      refusedCount += counts.refusedCount;
      legacyN1Count += picN1Count;
      pos = Math.max(pos + 1, envEnd.fullEnd);
      continue;
    }

    const cw = readControlWord(source, pos, limit);
    if (!cw) {
      pos = Math.min(limit, pos + 2);
      continue;
    }

    // Class-C token outside `tikzpicture`
    if (
      CLASS_C_TOKENS.has(cw.name) ||
      (cw.name === '\\write' && startsWithAt(source, cw.end, limit, '18'))
    ) {
      if (!allocNode(ctx)) break;
      const refusedToken =
        cw.name === '\\write' && startsWithAt(source, cw.end, limit, '18') ? '\\write18' : cw.name;
      const endPos = consumeRefusedStatementEnd(source, cw.name, cw.end, limit);
      preamble.push({
        id: `pre-${ctx.nextPreambleId++}`,
        kind: 'other',
        span: makeCharSpan(lineStarts, pos, endPos),
        decidability: 'class-c',
        refusedToken,
      });
      refusedCount++;
      pos = Math.max(pos + 1, endPos);
      continue;
    }

    // Recognized preamble directive
    const preSpec = PREAMBLE_COMMAND_MAP.get(cw.name);
    if (preSpec) {
      if (!allocNode(ctx)) break;
      let cursor = cw.end;
      let optionsSpan: CharSpan | undefined;
      let argSpan: CharSpan | undefined;
      let name: string | undefined;

      if (preSpec.kind === 'command-def') {
        cursor = consumeClassBEnd(source, cw.name, cw.end, limit);
      } else {
        const opt = consumeOptionalBracket(source, cursor, limit);
        if (opt.span) {
          optionsSpan = makeCharSpan(lineStarts, opt.span.start, opt.span.end);
          cursor = opt.end;
        }
        const br = consumeOptionalBrace(source, cursor, limit);
        if (br.span) {
          argSpan = makeCharSpan(lineStarts, br.span.start, br.span.end);
          name = source.slice(br.span.start + 1, br.span.end - 1).trim();
          cursor = br.end;
        }
        // Consume extra braced args for `\definecolor{n}{model}{spec}`, `\colorlet{n}{e}`, `\pgfmathsetmacro{\R}{expr}`
        while (
          preSpec.kind === 'definecolor' ||
          preSpec.kind === 'colorlet' ||
          preSpec.kind === 'pgfmath-macro'
        ) {
          const extraBr = consumeOptionalBrace(source, cursor, limit);
          if (!extraBr.span) break;
          cursor = extraBr.end;
        }
      }

      const innerClassC = detectClassCToken(source, cw.end, cursor);
      const decidability: DecidabilityClass = innerClassC ? 'class-c' : preSpec.decidability;
      if (decidability === 'class-c') refusedCount++;
      else if (decidability === 'class-b') opaqueCount++;

      preamble.push({
        id: `pre-${ctx.nextPreambleId++}`,
        kind: preSpec.kind,
        span: makeCharSpan(lineStarts, pos, cursor),
        decidability,
        name,
        optionsSpan,
        argSpan,
        refusedToken: innerClassC ?? undefined,
      });

      pos = Math.max(pos + 1, cursor);
      continue;
    }

    pos = cw.end;
  }

  // If document has no `tikzpicture` blocks, still account for legacy markers? No —
  // `legacyN1Count` counts verified markers across pictures (and `planCleanLegacyN1` scans full doc).
  return {
    schemaVersion: 1,
    revision,
    sourceLength: source.length,
    lineCount: lineStarts.length,
    lineEnding,
    truncated: ctx.truncated,
    truncationReason: ctx.truncationReason,
    preamble,
    pictures,
    opaqueCount,
    refusedCount,
    legacyN1Count,
    totalNodes: ctx.totalNodes,
  };
}

function findInStatements(statements: readonly TikzStatement[], id: string): TikzStatement | undefined {
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    if (stmt.id === id) return stmt;
    if (stmt.children.length > 0) {
      const found = findInStatements(stmt.children, id);
      if (found) return found;
    }
  }
  return undefined;
}

/** Recursively looks up a statement by its CST `id` across all `tikzpicture` blocks. */
export function findStatementById(doc: TikzCstDocument, id: string): TikzStatement | undefined {
  for (let i = 0; i < doc.pictures.length; i++) {
    const found = findInStatements(doc.pictures[i].statements, id);
    if (found) return found;
  }
  return undefined;
}

const FREE_SCALAR_DIM_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|pt|bp|in|em|ex|pc|dd|cc|sp)?$/;
const FREE_PAIR_RE =
  /^\(\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|pt|bp|in|em|ex)?\s*,\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|pt|bp|in|em|ex)?\s*\)$/;
const RELATIONAL_POSITION_RE =
  /^(?:above|below|left|right|above left|above right|below left|below right|base left|base right|mid left|mid right)\s*=\s*.+\bof\b/i;
const POLAR_COORD_RE = /^\(\s*(?:\[turn\])?[^():]+:[^():]+\)$/;
const POLAR_BARE_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:deg)?\s*:\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:cm|mm|pt|bp|in|em|ex)?$/;
const INTERSECTION_OR_CS_RE =
  /(?:\|-|-\||intersection cs:|perpendicular cs:|tangent cs:|barycentric cs:|circle through\s*=)/i;
const INTERSECTION_NAME_RE = /^\(?(?:intersection-\d+|I-\d+)\)?$/i;
const NODE_ANCHOR_REF_RE = /^\(?[A-Za-z][A-Za-z0-9_-]*\.(?:north|south|east|west|center|base|mid|text|\d+(?:\.\d+)?)(?:\s+(?:east|west))?\)?$/;

/**
 * Classifies how a parameter or coordinate token may be edited on the canvas/inspector
 * (`TIKZ_FULL_SEMANTICS_SPEC_RU.md §4.1`).
 */
export function classifyTokenEditability(raw: string): EditabilityMode {
  const s = raw.trim();
  if (!s) return 'derived-zero-dof';

  // Zero-DOF derived geometry (`|-`, `-|`, intersections, anchors, `circle through`)
  if (INTERSECTION_OR_CS_RE.test(s) || INTERSECTION_NAME_RE.test(s)) {
    return 'derived-zero-dof';
  }
  if (NODE_ANCHOR_REF_RE.test(s)) {
    return 'derived-zero-dof';
  }

  // Relational offsets (`positioning`, `calc` `!t!`, polar `(θ:r)`, incremental `+/++`)
  if (
    RELATIONAL_POSITION_RE.test(s) ||
    relativeCoordinateParenAt(s, 0, s.length) !== -1 ||
    (s.includes('$') && s.includes('!')) ||
    POLAR_COORD_RE.test(s) ||
    POLAR_BARE_RE.test(s)
  ) {
    return 'relational-offset';
  }

  // Parametric variables / macros / `let` registers (`\R`, `2*\R`, `\n1`, `\x1`)
  if (/\\[A-Za-z]+/.test(s)) {
    return 'parametric-var';
  }

  // Plain numeric or dimensioned literal (`2.40cm`, `-45`, `(1.5cm, 2cm)`)
  if (FREE_SCALAR_DIM_RE.test(s) || FREE_PAIR_RE.test(s)) {
    return 'free-literal';
  }

  return 'derived-zero-dof';
}

/**
 * Builds an atomic list of `MultiSpanPatchItem` entries that strip every verified
 * ` % tikzarium:n1:<hex>` suffix from the document without touching TeX code, CRLF,
 * user comments, or verbatim environments.
 */
export function planCleanLegacyN1(source: string): MultiSpanPatchItem[] {
  const items: MultiSpanPatchItem[] = [];
  let pos = 0;
  let lineNumber = 1;
  let activeVerbatimEnd: string | null = null;
  const len = source.length;

  while (pos < len) {
    const nl = source.indexOf('\n', pos);
    const rawEnd = nl === -1 ? len : nl;
    const cleanEnd = rawEnd > pos && source.charCodeAt(rawEnd - 1) === CC_CR ? rawEnd - 1 : rawEnd;

    let lineScan = pos;
    if (activeVerbatimEnd !== null) {
      const idx = source.indexOf(activeVerbatimEnd, pos);
      if (idx !== -1 && idx + activeVerbatimEnd.length <= cleanEnd) {
        lineScan = idx + activeVerbatimEnd.length;
        activeVerbatimEnd = null;
      } else {
        if (nl === -1 || nl >= len) break;
        pos = nl + 1;
        lineNumber++;
        continue;
      }
    }

    let checkStart = lineScan;
    let openedUnclosed = false;
    let cur = lineScan;
    while (cur < cleanEnd) {
      const ch = source.charCodeAt(cur);
      if (ch === CC_PERCENT) break;
      if (ch === CC_BACKSLASH) {
        const verbEnd = trySkipVerb(source, cur, cleanEnd);
        if (verbEnd !== -1) {
          cur = verbEnd;
          continue;
        }
        const envOpen = matchBeginOrEndEnv(source, cur, cleanEnd, '\\begin');
        if (envOpen && isVerbatimEnvName(envOpen.envName)) {
          const endMarker = `\\end{${envOpen.envName}}`;
          const sameLineClose = source.indexOf(endMarker, envOpen.end);
          if (sameLineClose !== -1 && sameLineClose < cleanEnd) {
            cur = sameLineClose + endMarker.length;
            checkStart = cur;
            continue;
          }
          activeVerbatimEnd = endMarker;
          openedUnclosed = true;
          break;
        }
        const cw = readControlWord(source, cur, cleanEnd);
        cur = cw ? cw.end : cur + 2;
        continue;
      }
      cur++;
    }
    if (!openedUnclosed) {
      const hit = detectLegacyN1Span(source, checkStart, cleanEnd);
      if (hit !== null) {
        items.push({
          startOffset: hit.start,
          endOffset: hit.end,
          replacement: '',
          expectedText: source.slice(hit.start, hit.end),
          lineEndingPolicy: 'exact',
          descriptionRu: `Удаление устаревшего комментария % tikzarium:n1: (строка ${lineNumber})`,
        });
      }
    }

    if (nl === -1) break;
    pos = nl + 1;
    lineNumber++;
  }

  return items;
}

// Re-export helper guard check if consumers inspect whether a token is Class-C directly.
export function isClassCTokenName(token: string): boolean {
  return CLASS_C_TOKENS.has(token) || (token.startsWith('\\write18') && token.length === 8);
}
