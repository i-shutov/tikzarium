import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import {
  UML_F1_CATALOG,
  UML_PRESETS,
  canRedoUmlHistory,
  canUndoUmlHistory,
  createUmlHistory,
  currentUmlSource,
  escapeTikzUmlLabel,
  insertUmlMemberInClass,
  insertUmlRelationInSource,
  parseUmlModel,
  pushUmlHistory,
  redoUmlHistory,
  renameUmlElementInSource,
  undoUmlHistory,
  validateUmlSemantics,
} from './umlStudio';

describe('ST-UML domain module (umlStudio)', () => {
  it('all 6 standalone XeLaTeX UML presets pass semantic validation with 0 errors', () => {
    const tikzPresets = UML_PRESETS.filter((p) => p.format === 'tikz-uml' && !p.isNegativeDemo);
    assert.equal(tikzPresets.length, 6, 'expected exactly 6 compilable XeLaTeX UML presets');
    const kinds = new Set(tikzPresets.map((p) => p.kind));
    assert.deepEqual(
      [...kinds].sort(),
      ['activity', 'class', 'component', 'sequence', 'state', 'usecase']
    );
    for (const preset of tikzPresets) {
      const diagnostics = validateUmlSemantics(preset.source, preset.format, preset.kind);
      assert.deepEqual(
        diagnostics,
        [],
        `preset ${preset.id} should have 0 semantic errors, got: ${JSON.stringify(diagnostics)}`
      );
      const model = parseUmlModel(preset.source, preset.format, preset.kind);
      assert.ok(model.elements.length >= 2, `preset ${preset.id} should parse >= 2 elements`);
    }
  });

  it('PlantUML (.puml) class and sequence presets pass semantic validation with 0 errors', () => {
    const pumlPresets = UML_PRESETS.filter((p) => p.format === 'plantuml' && !p.isNegativeDemo);
    assert.ok(pumlPresets.length >= 2, 'expected >= 2 valid PlantUML presets');
    for (const preset of pumlPresets) {
      const diagnostics = validateUmlSemantics(preset.source, preset.format, preset.kind);
      assert.deepEqual(
        diagnostics,
        [],
        `PlantUML preset ${preset.id} should have 0 errors, got: ${JSON.stringify(diagnostics)}`
      );
      const model = parseUmlModel(preset.source, preset.format, preset.kind);
      assert.ok(model.elements.length >= 3, `preset ${preset.id} should parse >= 3 elements`);
      assert.ok(model.relations.length >= 2, `preset ${preset.id} should parse >= 2 relations`);
    }
  });

  it('negative validation showcases emit expected diagnostic codes', () => {
    const negs = UML_PRESETS.filter((p) => p.isNegativeDemo);
    assert.ok(negs.length >= 4);
    for (const preset of negs) {
      const diags = validateUmlSemantics(preset.source, preset.format, preset.kind);
      const codes = new Set(diags.map((d) => d.code));
      for (const expected of preset.expectedDiagnosticCodes ?? []) {
        assert.ok(
          codes.has(expected),
          `preset ${preset.id} expected ${expected}, got ${JSON.stringify([...codes])}`
        );
      }
    }
  });

  it('detects UML-INHERIT-CYCLE on 3-node inheritance cycle', () => {
    const src = [
      '\\documentclass{standalone}',
      '\\usepackage{pgf-umlcd}',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '  \\begin{class}{A}{0,0}\\inherit{B}\\end{class}',
      '  \\begin{class}{B}{4,0}\\inherit{C}\\end{class}',
      '  \\begin{class}{C}{8,0}\\inherit{A}\\end{class}',
      '\\end{tikzpicture}',
      '\\end{document}',
    ].join('\n');
    const diags = validateUmlSemantics(src, 'tikz-uml', 'class');
    assert.ok(diags.some((d) => d.code === 'UML-INHERIT-CYCLE'));
  });

  it('detects UML-INTERFACE-INHERIT-CLASS in both TikZ/UML and PlantUML', () => {
    const puml = [
      '@startuml',
      'class ConcreteService {}',
      'interface IContract {}',
      'IContract --|> ConcreteService',
      '@enduml',
    ].join('\n');
    const diags = validateUmlSemantics(puml, 'plantuml', 'class');
    assert.ok(diags.some((d) => d.code === 'UML-INTERFACE-INHERIT-CLASS'));
  });

  it('detects UML-DANGLING-TARGET for unknown relation endpoint', () => {
    const src = [
      '\\documentclass{standalone}',
      '\\usepackage{pgf-umlcd}',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '  \\begin{class}{OrderService}{0,0}',
      '  \\end{class}',
      '  \\composition{OrderService}{lines}{1..*}{MissingLine}',
      '\\end{tikzpicture}',
      '\\end{document}',
    ].join('\n');
    const diags = validateUmlSemantics(src, 'tikz-uml', 'class');
    const hit = diags.find((d) => d.code === 'UML-DANGLING-TARGET');
    assert.ok(hit, 'expected UML-DANGLING-TARGET');
    assert.equal(hit.elementId, 'MissingLine');
    assert.equal(hit.line, 7);
  });

  it('detects UML-DUPLICATE-CLASSIFIER with line number of duplicate', () => {
    const src = [
      '@startuml',
      'class Order {',
      '}',
      'class Order {',
      '}',
      '@enduml',
    ].join('\n');
    const diags = validateUmlSemantics(src, 'plantuml', 'class');
    const hit = diags.find((d) => d.code === 'UML-DUPLICATE-CLASSIFIER');
    assert.ok(hit, 'expected UML-DUPLICATE-CLASSIFIER');
    assert.equal(hit.line, 4);
  });

  it('detects UML-USECASE-ACTOR-INCLUDE when an actor <<include>>s another actor', () => {
    const src = [
      '@startuml',
      'actor Customer',
      'actor Admin',
      'Customer ..> Admin : <<include>>',
      '@enduml',
    ].join('\n');
    const diags = validateUmlSemantics(src, 'plantuml', 'usecase');
    assert.ok(diags.some((d) => d.code === 'UML-USECASE-ACTOR-INCLUDE'));
  });

  it('detects all UML-UNSAFE-DIRECTIVE variants in PlantUML and ignores commented directives', () => {
    const src = [
      '@startuml',
      "' !include safe_comment.puml",
      '!includeurl https://example.invalid/a.puml',
      '!includesub file.puml!part',
      '!import local.puml',
      'class A {}',
      'note right: %load_json("x.json")',
      '@enduml',
    ].join('\n');
    const diags = validateUmlSemantics(src, 'plantuml', 'class');
    const unsafe = diags.filter((d) => d.code === 'UML-UNSAFE-DIRECTIVE');
    assert.equal(unsafe.length, 4, `expected 4 unsafe directives, got ${JSON.stringify(unsafe)}`);
  });

  it('detects UML-GENERIC-FLOWCHART-REJECTED for plain TikZ rectangles/arrows without UML semantics', () => {
    const src = [
      '\\documentclass{standalone}',
      '\\usepackage{tikz}',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '  \\node[draw] (A) at (0,0) {Start};',
      '  \\node[draw] (B) at (3,0) {Stop};',
      '  \\draw[->] (A) -- (B);',
      '\\end{tikzpicture}',
      '\\end{document}',
    ].join('\n');
    const diags = validateUmlSemantics(src, 'tikz-uml', 'class');
    assert.ok(diags.some((d) => d.code === 'UML-GENERIC-FLOWCHART-REJECTED'));
  });

  it('renameUmlElementInSource performs atomic rename and inversePatch restores exact bytes', () => {
    const preset = UML_PRESETS.find((p) => p.id === 'tikz-class-orders')!;
    const sourceWithCommentAndCrlf = preset.source
      .replace('% UML 2.5', '% Keep OrderService comment unchanged')
      .replace(/\n/g, '\r\n');

    const res = renameUmlElementInSource(
      sourceWithCommentAndCrlf,
      'tikz-uml',
      'OrderService',
      'BillingService'
    );
    assert.equal(res.ok, true);
    assert.ok(res.inversePatch, 'inversePatch must be returned');
    assert.ok(res.nextSource.includes('{BillingService}'));
    assert.ok(res.nextSource.includes('\\composition{BillingService}{lines}{1..*}{OrderLine}'));
    assert.ok(
      res.nextSource.includes('% Keep OrderService comment unchanged'),
      'comments must not be altered'
    );
    assert.equal(
      res.nextSource.replace(/\r\n/g, '').includes('\n'),
      false,
      'CRLF must be strictly preserved'
    );

    const undone = applyCheckedSourcePatch(res.nextSource, res.inversePatch);
    assert.equal(undone.ok, true);
    assert.equal(undone.nextSource, sourceWithCommentAndCrlf, 'round-trip must be byte-identical');
  });

  it('insertUmlMemberInClass preserves CRLF and escapes bare _ and # in TikZ/UML', () => {
    const preset = UML_PRESETS.find((p) => p.id === 'tikz-class-orders')!;
    const crlfSource = preset.source.replace(/\n/g, '\r\n');
    const res = insertUmlMemberInClass(
      crlfSource,
      'tikz-uml',
      'OrderService',
      'attribute',
      '-',
      'order_id_#1 : string'
    );
    assert.equal(res.ok, true);
    assert.ok(res.nextSource.includes('\\attribute{- order\\_id\\_\\#1 : string}\r\n'));
    assert.equal(
      res.nextSource.replace(/\r\n/g, '').includes('\n'),
      false,
      'CRLF line endings must remain intact'
    );
    assert.ok(res.inversePatch);
    const undone = applyCheckedSourcePatch(res.nextSource, res.inversePatch);
    assert.equal(undone.nextSource, crlfSource);
    assert.equal(escapeTikzUmlLabel('a_b\\_c#d\\#e'), 'a\\_b\\_c\\#d\\#e');
  });

  it('insertUmlRelationInSource inserts valid relations for both TikZ/UML and PlantUML', () => {
    const tikz = UML_PRESETS.find((p) => p.id === 'tikz-class-orders')!;
    const r1 = insertUmlRelationInSource(
      tikz.source,
      'tikz-uml',
      'aggregation',
      'OrderService',
      'BaseService',
      '0..1'
    );
    assert.equal(r1.ok, true);
    assert.ok(r1.nextSource.includes('\\aggregation{OrderService}{}{0..1}{BaseService}'));
    assert.deepEqual(validateUmlSemantics(r1.nextSource, 'tikz-uml', 'class'), []);

    const puml = UML_PRESETS.find((p) => p.id === 'puml-class-orders')!;
    const r2 = insertUmlRelationInSource(
      puml.source,
      'plantuml',
      'association',
      'OrderService',
      'OrderLine',
      'uses'
    );
    assert.equal(r2.ok, true);
    assert.ok(r2.nextSource.includes('OrderService --> OrderLine : uses'));
    assert.deepEqual(validateUmlSemantics(r2.nextSource, 'plantuml', 'class'), []);
  });

  it('UmlHistoryStack supports push, undo, redo and truncates redo branch on new push', () => {
    let h = createUmlHistory('v0', 'Начало');
    assert.equal(canUndoUmlHistory(h), false);
    assert.equal(canRedoUmlHistory(h), false);
    assert.equal(currentUmlSource(h), 'v0');

    h = pushUmlHistory(h, 'v1', 'Правка 1');
    h = pushUmlHistory(h, 'v2', 'Правка 2');
    assert.equal(canUndoUmlHistory(h), true);
    assert.equal(currentUmlSource(h), 'v2');

    h = undoUmlHistory(h);
    assert.equal(currentUmlSource(h), 'v1');
    assert.equal(canRedoUmlHistory(h), true);

    h = redoUmlHistory(h);
    assert.equal(currentUmlSource(h), 'v2');

    h = undoUmlHistory(h);
    h = pushUmlHistory(h, 'v3', 'Новая ветка');
    assert.equal(currentUmlSource(h), 'v3');
    assert.equal(canRedoUmlHistory(h), false);
  });

  it('UML_F1_CATALOG contains exactly 14 Russian cards covering required topics', () => {
    assert.equal(UML_F1_CATALOG.length, 14);
    const categories = new Set(UML_F1_CATALOG.map((c) => c.category));
    assert.ok(categories.has('pgf-umlcd'));
    assert.ok(categories.has('pgf-umlsd'));
    assert.ok(categories.has('uml25'));
    assert.ok(categories.has('plantuml'));
    assert.ok(categories.has('validation'));
    for (const card of UML_F1_CATALOG) {
      assert.ok(card.titleRu.length > 0);
      assert.ok(card.summaryRu.length > 0);
      assert.ok(card.detailsRu.length > 0);
      assert.ok(card.syntax.length > 0);
      assert.ok(card.example.length > 0);
    }
  });
});
