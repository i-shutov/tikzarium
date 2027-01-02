import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { listOpaqueMacroReferences } from './tikz-cst/opaqueMacroReferences';

const source = readFileSync(new URL(
  '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-035/figure.tex', import.meta.url,
), 'utf8');

test('SV-035 locates both source-only calls and their common declaration', () => {
  const rows = listOpaqueMacroReferences(source);
  assert.deepEqual(rows.map(({ line, definitionLine, title }) => [line, definitionLine, title]), [
    [55, 49, 'Вызов \\myarrow (7,-4) · исходник'],
    [56, 49, 'Вызов \\myarrow (0,-7) · исходник'],
  ]);
});

test('an ambiguous or out-of-scope declaration is unavailable for navigation', () => {
  for (const variant of [
    source.replace('\\myarrow (7,-4);', '\\let\\myarrow\\someOtherCommand\n\\myarrow (7,-4);'),
    source.replace('\\def\\myarrow', '\\begin{scope}\n\\def\\myarrow').replace('\\myarrow (7,-4);', '\\end{scope}\n\\myarrow (7,-4);'),
    source.replace('\\def\\myarrow', '\\begingroup\n\\def\\myarrow').replace('\\myarrow (7,-4);', '\\endgroup\n\\myarrow (7,-4);'),
    source.replace('\\def\\myarrow', '\\let\\def\\otherDefinition\n\\def\\myarrow'),
    source.replace('\\myarrow (7,-4);', '\\myarrow (authorX,-4);').replace('\\myarrow (0,-7);', '\\myarrow (0,authorY);'),
    source.replace('\\myarrow (7,-4);', '\\expandafter\\def\\csname myarrow\\endcsname(#1){}\n\\myarrow (7,-4);'),
  ]) {
    assert.deepEqual(listOpaqueMacroReferences(variant), []);
  }
});
