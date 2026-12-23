import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIKZ_EXTENSION_PACKAGES,
  buildTikzExtensionBundle,
  detectActiveExtensionsInSource,
  insertTikzExtensionIntoSource,
} from './tikzExtensionsSuite';
import { analyzeTexDiagnostics, parseOwnedPrimitives } from './tikzEngine';
import { formatTikzDocumentSource } from './formatterRefactorAndCadBundle';
import { applyDiagnosticQuickFix } from './ergonomicsBundle';
import {
  joinPreambleAndBodyToSource,
  splitTexDocumentIntoPreambleAndBody,
} from './workspaceAndEngineeringStageBundle';

const BASE_STANDALONE_TEX = `\\documentclass[tikz,border=6pt]{standalone}
\\usepackage{fontspec}
\\setmainfont{DejaVu Serif}
\\begin{document}
\\begin{tikzpicture}
  \\draw (0cm,0cm) -- (1cm,0cm);
\\end{tikzpicture}
\\end{document}
`;

test('TIKZ_EXTENSION_PACKAGES covers all 17 extension studios and generates pure native-tex (zero n1) with zero errors for every preset', () => {
  assert.equal(TIKZ_EXTENSION_PACKAGES.length, 17);

  for (const pkg of TIKZ_EXTENSION_PACKAGES) {
    assert.ok(pkg.presets.length >= 2, `Expected >=2 presets for ${pkg.id}`);

    for (const preset of pkg.presets) {
      const nativeRes = insertTikzExtensionIntoSource(BASE_STANDALONE_TEX, {
        extensionId: pkg.id,
        presetId: preset.id,
        outputMode: 'native-tex',
      });
      assert.equal(nativeRes.ok, true, `Failed native-tex insert for ${pkg.id}/${preset.id}`);
      assert.deepEqual(nativeRes.insertedIds, []);
      assert.equal(parseOwnedPrimitives(nativeRes.nextSource).length, 0);
      assert.equal(
        nativeRes.nextSource.includes('tikzarium:n1:'),
        false,
        `Unexpected legacy n1 marker for ${pkg.id}/${preset.id}`
      );

      const diags = analyzeTexDiagnostics(nativeRes.nextSource);
      const errors = diags.filter((d) => d.severity === 'error');
      assert.deepEqual(
        errors,
        [],
        `Unexpected diagnostic errors for ${pkg.id}/${preset.id}: ${JSON.stringify(errors)}`
      );

      // Formatter round-trip preserves pure clean-TeX without errors
      const formatted = formatTikzDocumentSource(nativeRes.nextSource);
      assert.equal(formatted.preservedOwnedCount, 0);
      const postFormatErrors = analyzeTexDiagnostics(formatted.nextSource).filter(
        (d) => d.severity === 'error'
      );
      assert.deepEqual(postFormatErrors, []);
    }
  }
});

test('insertTikzExtensionIntoSource emits pure native-tex (legacy canvas-n1/hybrid retired) and preserves CRLF + preamble splitter invariant', () => {
  const crlfSource = BASE_STANDALONE_TEX.replace(/\n/g, '\r\n');

  const pureNative = insertTikzExtensionIntoSource(crlfSource, {
    extensionId: 'chemfig',
    presetId: 'chem-scheme',
    outputMode: 'native-tex',
    params: { substituent: 'NO_2', catalyst: '\\ce{H2SO4}', byproduct: '\\ce{-H2O}' },
  });
  assert.equal(pureNative.ok, true);
  assert.equal(pureNative.insertedIds.length, 0);
  assert.equal(parseOwnedPrimitives(pureNative.nextSource).length, 0);
  assert.equal(pureNative.nextSource.includes('tikzarium:n1:'), false);
  assert.ok(pureNative.nextSource.includes('\\usepackage{chemfig}'));
  assert.ok(pureNative.nextSource.includes('\\usepackage[version=4]{mhchem}'));
  assert.ok(pureNative.nextSource.includes('\\schemestart'));
  assert.ok(pureNative.nextSource.includes('\r\n'));

  const split = splitTexDocumentIntoPreambleAndBody(pureNative.nextSource);
  assert.equal(split.hasPreamble, true);
  assert.equal(
    joinPreambleAndBodyToSource(split.preambleText, split.bodyText, split.lineEnding),
    pureNative.nextSource
  );
});

test('feynman-qed preset provides honest XeLaTeX compatibility warning while compiling with explicit vertex coordinates', () => {
  const bundle = buildTikzExtensionBundle({
    extensionId: 'quantikz',
    presetId: 'feynman-qed',
    outputMode: 'native-tex',
  });
  assert.ok(bundle.engineWarningRu && bundle.engineWarningRu.includes('LuaLaTeX'));
  assert.ok(bundle.nativeTexLines.some((l) => l.includes('\\vertex')));
});

test('analyzeTexDiagnostics flags missing extension package and applyDiagnosticQuickFix connects it in 1 click', () => {
  const brokenForestTex = `\\documentclass[tikz,border=6pt]{standalone}
\\begin{document}
\\begin{tikzpicture}
  \\node[inner sep=0pt] at (2cm,2cm) {
    \\begin{forest}
      [Root [A] [B]]
    \\end{forest}
  };
\\end{tikzpicture}
\\end{document}
`;
  const diags = analyzeTexDiagnostics(brokenForestTex);
  const missingForest = diags.find((d) => d.code === 'TEX-MISSING-EXT-PKG');
  assert.ok(missingForest, 'Expected TEX-MISSING-EXT-PKG for \\begin{forest} without \\usepackage{forest}');

  const fixed = applyDiagnosticQuickFix(brokenForestTex, missingForest);
  assert.equal(fixed.ok, true);
  assert.ok(fixed.nextSource.includes('\\usepackage[edges]{forest}'));
  const remainingErrors = analyzeTexDiagnostics(fixed.nextSource).filter(
    (d) => d.severity === 'error'
  );
  assert.deepEqual(remainingErrors, []);
});

test('detectActiveExtensionsInSource identifies loaded preamble packages and pure native-tex extension environments', () => {
  assert.deepEqual(detectActiveExtensionsInSource(BASE_STANDALONE_TEX), []);

  const nativePgfplotsAndChem = insertTikzExtensionIntoSource(BASE_STANDALONE_TEX, {
    extensionId: 'pgfplots',
    presetId: 'pgf-fillbetween',
    outputMode: 'native-tex',
  });
  const detectedIds = detectActiveExtensionsInSource(nativePgfplotsAndChem.nextSource).map(
    (s) => s.id
  );
  assert.ok(detectedIds.includes('pgfplots'));
});

test('Wave B2 companion packages (tikz-dimline, siunitx, physics, mathtools) support native-tex insertion and detection', () => {
  const cases: { extId: 'tikz-dimline' | 'siunitx' | 'physics' | 'mathtools'; presetId: string; expectPkg: string; expectToken: string }[] = [
    { extId: 'tikz-dimline', presetId: 'dimline-span', expectPkg: '\\usepackage{tikz-dimline}', expectToken: '\\dimline' },
    { extId: 'siunitx', presetId: 'siunitx-laser', expectPkg: '\\usepackage{siunitx}', expectToken: '\\qty{' },
    { extId: 'physics', presetId: 'physics-bloch', expectPkg: '\\usepackage{physics}', expectToken: '\\ket{' },
    { extId: 'mathtools', presetId: 'mathtools-mapping', expectPkg: '\\usepackage{mathtools}', expectToken: '\\coloneqq' },
  ];
  for (const c of cases) {
    const res = insertTikzExtensionIntoSource(BASE_STANDALONE_TEX, {
      extensionId: c.extId,
      presetId: c.presetId,
      outputMode: 'native-tex',
    });
    assert.equal(res.ok, true, `Expected ok for ${c.extId}/${c.presetId}`);
    assert.ok(res.nextSource.includes(c.expectPkg), `Expected ${c.expectPkg} in ${c.extId}`);
    assert.ok(res.nextSource.includes(c.expectToken), `Expected ${c.expectToken} in ${c.extId}`);
    const errs = analyzeTexDiagnostics(res.nextSource).filter((d) => d.severity === 'error');
    assert.deepEqual(errs, [], `Unexpected errors for ${c.extId}: ${JSON.stringify(errs)}`);
    const detected = detectActiveExtensionsInSource(res.nextSource).map((s) => s.id);
    assert.ok(detected.includes(c.extId), `Expected ${c.extId} to be detected`);
  }
});

test('modiagram studio generates lowercase \\begin{modiagram} presets (mo-h2, mo-o2, mo-co) outside tikzpicture via lrbox', () => {
  for (const presetId of ['mo-h2', 'mo-o2', 'mo-co'] as const) {
    const res = insertTikzExtensionIntoSource(BASE_STANDALONE_TEX, {
      extensionId: 'modiagram',
      presetId,
      outputMode: 'native-tex',
    });
    assert.equal(res.ok, true, `Expected ok for modiagram/${presetId}`);
    assert.ok(res.nextSource.includes('\\usepackage{modiagram}'), `Expected \\usepackage{modiagram} for ${presetId}`);
    assert.ok(res.nextSource.includes('\\usepackage[version=4]{mhchem}'), `Expected mhchem v4 for ${presetId}`);
    assert.ok(res.nextSource.includes('\\begin{modiagram}'), `Expected lowercase \\begin{modiagram} for ${presetId}`);
    assert.ok(!res.nextSource.includes('MOdiagram'), `Must not emit deprecated MOdiagram for ${presetId}`);
    const moIdx = res.nextSource.indexOf('\\begin{modiagram}');
    const tikzIdx = res.nextSource.indexOf('\\begin{tikzpicture}');
    assert.ok(moIdx !== -1 && tikzIdx !== -1 && moIdx < tikzIdx, `modiagram must NOT be nested inside tikzpicture for ${presetId}`);
    assert.ok(res.nextSource.slice(tikzIdx).includes('\\usebox{'), `Expected \\usebox inside tikzpicture for ${presetId}`);
    const errs = analyzeTexDiagnostics(res.nextSource).filter((d) => d.severity === 'error');
    assert.deepEqual(errs, [], `Unexpected errors for modiagram/${presetId}: ${JSON.stringify(errs)}`);
    const detected = detectActiveExtensionsInSource(res.nextSource).map((s) => s.id);
    assert.ok(detected.includes('modiagram'), `Expected modiagram to be detected for ${presetId}`);
  }

  // Verify custom atomLeft/atomRight/moleculeLabel override mo-o2 and mo-co defaults.
  for (const presetId of ['mo-o2', 'mo-co'] as const) {
    const custom = insertTikzExtensionIntoSource(BASE_STANDALONE_TEX, {
      extensionId: 'modiagram',
      presetId,
      outputMode: 'native-tex',
      params: { atomLeft: '\\ce{N}', atomRight: '\\ce{F}', moleculeLabel: '\\ce{NF}' },
    });
    assert.ok(custom.nextSource.includes('\\atom[\\ce{N}]{left}'));
    assert.ok(custom.nextSource.includes('\\atom[\\ce{F}]{right}'));
    assert.ok(custom.nextSource.includes('\\molecule[\\ce{NF}]{'));
  }
});

