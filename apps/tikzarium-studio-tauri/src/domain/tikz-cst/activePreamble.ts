import { isEscapedAt } from './lexer';

/** Offsets in the masked source, before the active top-level document begins. */
export function scanTopLevelPreamble(
  syntax: string,
  conditionals: readonly { start: number; end: number }[],
  command: string,
) {
  const offsets = new Set<number>();
  const tokens = /\\(begin|end)\s*\{\s*([A-Za-z]+\*?)\s*\}|\\[A-Za-z]+|\\[^\r\n]|[{}]/g;
  let groups = 0;
  let conditionalIndex = 0;
  for (const match of syntax.matchAll(tokens)) {
    const [token, environmentCommand, environment] = match;
    const offset = match.index;
    if (token === '\\newif') return;
    while (conditionalIndex < conditionals.length && conditionals[conditionalIndex].end <= offset) conditionalIndex++;
    const conditional = conditionals[conditionalIndex];
    if (conditional && conditional.start <= offset) continue;
    if (groups === 0 && environmentCommand === 'begin' && environment === 'document') {
      return { offsets, documentStart: offset };
    }
    if (groups === 0 && (token === '\\endinput' || (environmentCommand === 'end' && environment === 'document'))) break;
    if (groups === 0 && token === command) offsets.add(offset);
    if (token === '{' || token === '\\begingroup' || token === '\\bgroup' || environmentCommand === 'begin') {
      groups++;
    } else if (token === '}' || token === '\\endgroup' || token === '\\egroup' || environmentCommand === 'end') {
      if (groups === 0) break;
      groups--;
    }
  }
}

/** Source offsets of direct macro bindings, including declarations that only alias a command. */
export function collectDirectMacroDefinitions(syntax: string): Map<string, number[]> {
  const definitions = /\\(?:[egx]?def|let|futurelet|newcommand|renewcommand|providecommand|(?:new|renew|provide)robustcmd|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand|DeclareMathOperator|pgfmath(?:set|truncate|setlength)macro|(?:mathchar|char|count|dimen|skip|muskip|toks)def)(?![A-Za-z@])\s*\*?\s*(?:\{\s*)?\\([A-Za-z]+)(?![A-Za-z@])/g;
  const byName = new Map<string, number[]>();
  for (const match of syntax.matchAll(definitions)) {
    if (isEscapedAt(syntax, match.index)) continue;
    const existing = byName.get(match[1]);
    if (existing) existing.push(match.index);
    else byName.set(match[1], [match.index]);
  }
  return byName;
}
