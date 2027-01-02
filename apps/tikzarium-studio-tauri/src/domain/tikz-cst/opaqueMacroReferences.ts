import { parseActivePackageCst } from '../packageCanvasSemantics';
import { collectDirectMacroDefinitions } from './activePreamble';
import { findMatchingBrace, hasCommentJoinedToken } from './lexer';

const LOCAL_COORDINATE_MACRO = /^\\def\s*(\\[A-Za-z]+)\s*\(#1\)\s*\{/u;
const DIRECT_COORDINATE_CALL = /^\(\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*,\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*\)\s*;$/u;

/** Source navigation for literal calls to a uniquely written coordinate macro in the same picture. */
export function listOpaqueMacroReferences(source: string) {
  const result: { statementId: string; line: number; definitionLine: number; title: string; name: string }[] = [];
  if (!source.includes('\\def') || source.includes('^^') || source.length > 200_000 || hasCommentJoinedToken(source)) return result;
  const { cst, syntax, documentEnd, outerConditionals } = parseActivePackageCst(source);
  if (/\\(?:aftergroup|begingroup|bgroup|catcode|csname|egroup|endgroup|endlinechar|expandafter|newif|scantokens)(?![A-Za-z@])/u.test(syntax)) return result;
  const bindings = collectDirectMacroDefinitions(syntax);
  if (bindings.has('def')) return result;
  const inactive = (start: number) => outerConditionals.some((span) => span.start <= start && start < span.end);
  for (const picture of cst.pictures) {
    if (!picture.closed || picture.span.end > documentEnd || inactive(picture.span.start)) continue;
    const declarations = new Map<string, number>();
    for (const statement of picture.statements) {
      const { head, kind, span } = statement;
      if (kind !== 'opaque' || statement.decidability === 'class-c' || inactive(span.start)) continue;
      const raw = syntax.slice(span.start, span.end);
      if (head === '\\def') {
        const definition = LOCAL_COORDINATE_MACRO.exec(raw);
        if (!definition) continue;
        const [, name] = definition;
        const offsets = bindings.get(name.slice(1));
        const end = findMatchingBrace(raw, definition[0].length - 1, raw.length);
        if (offsets?.length === 1 && offsets[0] === span.start && end >= 0 && /^\s*;?\s*$/u.test(raw.slice(end))) {
          declarations.set(name, span.lineStart);
        }
      } else {
        const definitionLine = declarations.get(head);
        const argument = raw.slice(head.length).trim();
        if (definitionLine && DIRECT_COORDINATE_CALL.test(argument)) {
          result.push({ statementId: statement.id, line: span.lineStart, definitionLine, name: head,
            title: `Вызов ${head} ${argument.slice(0, -1).trim()} · исходник` });
        }
      }
    }
  }
  return result;
}
