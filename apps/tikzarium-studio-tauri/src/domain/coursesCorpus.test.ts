import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeTexDiagnostics,
  inspectPreambleConnections,
  parseOwnedPrimitives,
  tokenizeTexSource,
} from './tikzEngine';
import {
  buildFigureStructureTree,
  inspectDataFileDependencies,
  parseDefinedColors,
  parseScenePackageObjects,
} from './packageCanvasSemantics';

interface CourseSampleRecord {
  id: string;
  course: string;
  tier: string;
  source_file: string;
  sample_path: string;
  category: string;
  packages: string[];
  tikz_libraries: string[];
  pgfplots_libraries: string[];
  data_dependencies: string[];
  unresolved_tables: string[];
  covered_features: string[];
}

interface CourseRegistry {
  schema_version: number;
  selection_strategy: string;
  reconciliation: {
    raw_occurrences_total: number;
    unique_course_figures: number;
    minimal_test_samples: number;
    excluded_total: number;
    reconciled: boolean;
    total_expressive_features: number;
    covered_expressive_features: number;
    unresolved_table_samples: number;
  };
  feature_matrix: Record<string, string[]>;
  samples: CourseSampleRecord[];
}

const CORPUS_DIR = path.resolve(import.meta.dirname, '../../../../fixtures/courses-tikz');
const REGISTRY_PATH = path.join(CORPUS_DIR, 'registry.json');

test('courses-tikz minimal covering corpus: 100% of samples open, parse, display, and pass diagnostics without errors', () => {
  assert.ok(fs.existsSync(REGISTRY_PATH), `Missing corpus registry: ${REGISTRY_PATH}`);
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf-8')) as CourseRegistry;
  assert.equal(registry.selection_strategy, 'inclusion_minimal_expressive_feature_set_cover');
  assert.equal(registry.reconciliation.reconciled, true);
  assert.equal(registry.reconciliation.unresolved_table_samples, 0);
  assert.equal(
    registry.reconciliation.covered_expressive_features,
    registry.reconciliation.total_expressive_features
  );
  assert.equal(registry.samples.length, registry.reconciliation.minimal_test_samples);
  assert.ok(registry.samples.length > 0 && registry.samples.length <= 40);

  // Verify feature matrix covers every declared expressive feature
  const coveredSet = new Set<string>();
  const sampleIds = new Set(registry.samples.map((s) => s.id));
  for (const s of registry.samples) {
    for (const f of s.covered_features) coveredSet.add(f);
  }
  for (const [feat, providers] of Object.entries(registry.feature_matrix)) {
    assert.ok(coveredSet.has(feat), `Feature ${feat} is not covered by any minimal sample`);
    assert.ok(
      providers.some((id) => sampleIds.has(id)),
      `Feature ${feat} points to missing sample ID`
    );
  }

  const failures: string[] = [];
  for (const sample of registry.samples) {
    const filePath = path.join(CORPUS_DIR, sample.sample_path);
    if (!fs.existsSync(filePath)) {
      failures.push(`${sample.id}: missing file ${sample.sample_path}`);
      continue;
    }
    // Verify all referenced CSV/DAT dependencies exist next to the sample
    const sampleDir = path.dirname(filePath);
    for (const dep of sample.data_dependencies) {
      const depPath = path.join(sampleDir, dep);
      if (!fs.existsSync(depPath)) {
        failures.push(`${sample.id}: missing data dependency ${dep}`);
      }
    }

    const source = fs.readFileSync(filePath, 'utf-8');
    try {
      const spans = tokenizeTexSource(source);
      const rebuilt = spans.map((s) => s.text).join('');
      if (rebuilt !== source) {
        failures.push(`${sample.id}: tokenizeTexSource byte mismatch`);
        continue;
      }

      const preamble = inspectPreambleConnections(source);
      if (!preamble.hasBeginDocument) {
        failures.push(`${sample.id}: missing \\begin{document}`);
        continue;
      }
      if (!preamble.packages.some((p) => p.name === 'tikz')) {
        failures.push(`${sample.id}: tikz package not detected in preamble`);
        continue;
      }
      for (const declaredPkg of sample.packages) {
        if (!preamble.packages.some((p) => p.name === declaredPkg)) {
          failures.push(`${sample.id}: package '${declaredPkg}' listed in registry.json but not loaded in preamble`);
        }
      }

      const owned = parseOwnedPrimitives(source);
      parseDefinedColors(source);
      const pkgObjects = parseScenePackageObjects(source);
      buildFigureStructureTree(source, owned, pkgObjects);
      inspectDataFileDependencies(source, sample.data_dependencies);

      const errors = analyzeTexDiagnostics(source).filter((d) => d.severity === 'error');
      if (errors.length > 0) {
        failures.push(
          `${sample.id}: ${errors.length} error(s) — first: L${errors[0].lineNumber} [${errors[0].code}] ${errors[0].messageRu}`
        );
      }
    } catch (err) {
      failures.push(`${sample.id}: threw ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  assert.equal(
    failures.length,
    0,
    `${failures.length}/${registry.samples.length} course samples failed:\n${failures.join('\n')}`
  );
});
