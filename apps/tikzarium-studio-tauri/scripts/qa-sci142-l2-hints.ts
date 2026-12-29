// Manual review of the mismatches reported by the SCI142 L2 audit at 4cbe48c.
// Match by fixture ID and manifest hint. Line numbers refer to the unchanged R4 corpus.
type Finding = 'false-hint' | 'different-construct' | 'opaque-macro' | 'parser-fix';

export const SCI142_HINT_REVIEW: readonly {
  hint: string;
  finding: Finding;
  reason: string;
  fixtures: Readonly<Record<string, readonly number[]>>;
}[] = [
  {
    hint: 'calc_coordinates',
    finding: 'false-hint',
    reason: 'Dollar-delimited mathematics inside node text, not a calc coordinate.',
    fixtures: { 'AK-F5_1': [39], 'AK-F12_1': [82], 'AK-F12_2': [40],
      'AK-F13_12': [42], 'AK-F14_11': [28], 'AK-F15_12': [25] },
  },
  {
    hint: 'math_definition',
    finding: 'false-hint',
    reason: 'The macro defines a data directory, including a conditional fallback, not a numeric PGF Math definition.',
    fixtures: { 'AK-F14_2': [18, 19], 'AK-F14_3': [18, 19], 'AK-F15_1': [18, 19],
      'AK-F15_6': [18, 19], 'AK-F21_2': [18, 19] },
  },
  {
    hint: 'patterns',
    finding: 'false-hint',
    reason: 'The matched key is dash pattern or the patterns library import, not an applied patterned fill.',
    fixtures: { 'AK-F9_9': [18, 42], 'AK-F9_10': [8, 54], 'AK-F12_5': [6, 50],
      'AK-F15_7': [6, 77], 'AK-F17_3': [6, 45], 'AK-F21_2': [6, 41] },
  },
  {
    hint: 'scope_transform',
    finding: 'false-hint',
    reason: 'A scope used for clipping has no transformation options.',
    fixtures: { 'AK-F6_6': [35], 'AK-F9_10': [53], 'AK-F14_6': [48],
      'AK-F15_3': [21], 'AK-F20_2': [62] },
  },
  {
    hint: 'scope_transform',
    finding: 'different-construct',
    reason: 'Offsets inside axis label styles or a declared insert-path style are not a scope transformation.',
    fixtures: { 'SV-002': [25, 55, 56, 59], 'SV-041': [25, 26, 44] },
  },
  {
    hint: 'clip',
    finding: 'different-construct',
    reason: 'The PGFPlots fill-between soft clip restricts the domain and is recognized by the scientific adapter. There is no TikZ clip command.',
    fixtures: { 'SV-007': [55] },
  },
  {
    hint: 'node',
    finding: 'opaque-macro',
    reason: 'The node is defined inside myarrow. Both parsers preserve the two invocations as opaque source rather than inventing editable nodes.',
    fixtures: { 'SV-035': [49, 50, 55, 56], 'SV-038': [49, 50, 55, 56] },
  },
  {
    hint: 'patterns',
    finding: 'parser-fix',
    reason: 'The two direct fill-between commands use a braced fill style. TypeScript now exposes that exact span and parses its pattern key.',
    fixtures: { 'SV-006': [57, 60, 63, 66] },
  },
];
