import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI88_COLLECTION_ENTRIES,
  SCI142_CORPUS_SUMMARY,
  SCI142_REQUIREMENT_ENTRIES,
  buildCollectionEntryTexSource,
  searchFigureCollection,
} from './figureCollectionCatalog';
import { analyzeTexDiagnostics } from './tikzEngine';

test('figureCollectionCatalog exposes exact 88 AI88 cases (85 XeLaTeX + 3 LuaLaTeX #65/#68/#86) and 103 SCI142 reqs', () => {
  assert.equal(AI88_COLLECTION_ENTRIES.length, 88);
  const luaCases = AI88_COLLECTION_ENTRIES.filter((e) => e.requiredEngine === 'lualatex');
  const xeCases = AI88_COLLECTION_ENTRIES.filter((e) => e.requiredEngine === 'xelatex');
  assert.deepEqual(
    luaCases.map((e) => e.caseNumber).sort(),
    ['65', '68', '86']
  );
  assert.equal(xeCases.length, 85);

  assert.equal(SCI142_CORPUS_SUMMARY.totalFigures, 142);
  assert.equal(SCI142_CORPUS_SUMMARY.akCount + SCI142_CORPUS_SUMMARY.sarovCount, 142);
  assert.equal(SCI142_REQUIREMENT_ENTRIES.length, 103);
});

test('analyzeTexDiagnostics flags ENGINE-LUA-ONLY under xelatex and suppresses under lualatex for #65/#68/#86', () => {
  for (const num of ['65', '68', '86']) {
    const entry = AI88_COLLECTION_ENTRIES.find((e) => e.caseNumber === num);
    assert.ok(entry, `Missing AI88 case #${num}`);
    const tex = buildCollectionEntryTexSource(entry);
    const xeDiags = analyzeTexDiagnostics(tex, 'xelatex').filter(
      (d) => d.code === 'ENGINE-LUA-ONLY'
    );
    const luaDiags = analyzeTexDiagnostics(tex, 'lualatex').filter(
      (d) => d.code === 'ENGINE-LUA-ONLY'
    );
    assert.ok(xeDiags.length >= 1, `Expected ENGINE-LUA-ONLY on AI88 #${num} under xelatex`);
    assert.equal(luaDiags.length, 0, `Expected 0 ENGINE-LUA-ONLY on AI88 #${num} under lualatex`);
  }

  const case86 = AI88_COLLECTION_ENTRIES.find((e) => e.caseNumber === '86')!;
  assert.match(case86.availabilityNoticeRu ?? '', /TeX Live >= 2024|CTAN/);
});

test('searchFigureCollection supports multi-token T8 queries without knowing exact filenames', () => {
  const r1 = searchFigureCollection('граф lualatex', { corpus: 'ai88' });
  assert.ok(r1.some((e) => e.caseNumber === '68'));

  const r2 = searchFigureCollection('бензол chemfig', { corpus: 'ai88' });
  assert.ok(r2.some((e) => e.caseNumber === '43'));

  const r3 = searchFigureCollection('orbital modiagram', { corpus: 'ai88' });
  assert.ok(r3.some((e) => e.caseNumber === '85'));

  const r4 = searchFigureCollection('fillbetween', { corpus: 'sci142' });
  assert.ok(r4.some((e) => e.id === 'SC-GEO-005'));

  const r5 = searchFigureCollection('', { corpus: 'ai88', engine: 'lualatex' });
  assert.equal(r5.length, 3);
});
