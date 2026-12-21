import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVAILABLE_PREAMBLE_PACKAGES,
  AVAILABLE_TIKZ_LIBRARIES,
  applyAtomicFigureProfileToPreamble,
  ensureRequiredLibsForInspectorPatch,
  inferAtomicFigureProfile,
  inspectFigurePackagePassport,
  togglePackageInPreamble,
  toggleTikzLibraryInPreamble,
} from './atomicFigureProfile';
import { buildSpecimenDocuments, insertOwnedPrimitiveIntoSource } from './tikzEngine';

test('inferAtomicFigureProfile detects optics, pgfplots, circuits, and beamer figures accurately', () => {
  const specimens = buildSpecimenDocuments();
  assert.equal(inferAtomicFigureProfile(specimens[0].source), 'optics-mechanics');

  const plotTex = `\\documentclass[border=6pt]{standalone}
\\usepackage{tikz}
\\usepackage{pgfplots}
\\pgfplotsset{compat=1.18}
\\begin{document}
\\begin{tikzpicture}
\\begin{axis}\\addplot coordinates {(0,0) (1,1)};\\end{axis}
\\end{tikzpicture}
\\end{document}
`;
  assert.equal(inferAtomicFigureProfile(plotTex), 'plots-stats');

  const circuitTex = `\\documentclass{standalone}
\\usepackage{circuitikz}
\\begin{document}
\\begin{circuitikz}\\draw (0,0) to[R] (2,0);\\end{circuitikz}
\\end{document}
`;
  assert.equal(inferAtomicFigureProfile(circuitTex), 'circuits-control');

  const beamerTex = `\\documentclass{beamer}
\\usepackage{tikz}
\\begin{document}
\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}
\\end{document}
`;
  assert.equal(inferAtomicFigureProfile(beamerTex), 'beamer-slides');
});

test('inspectFigurePackagePassport identifies unused and missing libraries and standalone non-Beamer mode', () => {
  const base = `\\documentclass[tikz,border=6pt]{standalone}
\\usetikzlibrary{calc,spy}
\\begin{document}
\\begin{tikzpicture}
\\draw[pattern=north east lines] (0,0) rectangle (2,1);
\\end{tikzpicture}
\\end{document}
`;
  const passport = inspectFigurePackagePassport(base);
  assert.equal(passport.docClass, 'standalone');
  assert.equal(passport.isBeamerActive, false);
  assert.ok(passport.unusedLibraries.includes('spy'));
  assert.ok(passport.missingRequiredLibraries.some((m) => m.name === 'patterns'));
});

test('toggleTikzLibraryInPreamble blocks LuaLaTeX-only graphdrawing and protects libraries in active n1 use', () => {
  const base = `\\documentclass[tikz,border=6pt]{standalone}
\\usetikzlibrary{arrows.meta,spy}
\\begin{document}
\\begin{tikzpicture}
\\end{tikzpicture}
\\end{document}
`;
  const withArrow = insertOwnedPrimitiveIntoSource(base, 'arrow', {
    start_x: '0cm',
    start_y: '0cm',
    end_x: '2cm',
    end_y: '1cm',
    tip: 'Stealth',
  }).nextSource;

  const luaBlocked = toggleTikzLibraryInPreamble(withArrow, 'graphdrawing', true);
  assert.equal(luaBlocked.ok, false);

  const protectedArrow = toggleTikzLibraryInPreamble(withArrow, 'arrows.meta', false);
  assert.equal(protectedArrow.ok, false);

  const removeUnusedSpy = toggleTikzLibraryInPreamble(withArrow, 'spy', false);
  assert.equal(removeUnusedSpy.ok, true);
  assert.ok(!removeUnusedSpy.nextSource.includes('spy'));
});

test('togglePackageInPreamble and applyAtomicFigureProfileToPreamble inject pgfplots + compat=1.18 cleanly', () => {
  const minimal = `\\documentclass[border=6pt]{standalone}
\\usepackage{tikz}
\\begin{document}
\\begin{tikzpicture}
  \\draw (0,0) -- (1,1);
\\end{tikzpicture}
\\end{document}
`;
  const profiled = applyAtomicFigureProfileToPreamble(minimal, 'plots-stats');
  assert.equal(profiled.ok, true);
  assert.ok(profiled.nextSource.includes('\\usepackage{pgfplots}'));
  assert.ok(profiled.nextSource.includes('\\pgfplotsset{compat=1.18}'));
  assert.ok(profiled.nextSource.includes('\\usepackage{siunitx}'));

  const disconnected = togglePackageInPreamble(profiled.nextSource, 'pgfplots', false);
  assert.equal(disconnected.ok, true);
  assert.ok(!disconnected.nextSource.includes('\\usepackage{pgfplots}'));
  assert.ok(!disconnected.nextSource.includes('\\pgfplotsset{compat=1.18}'));
});

test('ensureRequiredLibsForInspectorPatch auto-connects patterns and decorations when chosen in Inspector', () => {
  const minimal = `\\documentclass[border=6pt]{standalone}
\\usepackage{tikz}
\\begin{document}
\\begin{tikzpicture}
\\end{tikzpicture}
\\end{document}
`;
  const res1 = ensureRequiredLibsForInspectorPatch(minimal, 'rectangle', {
    start_x: '0cm',
    start_y: '0cm',
    end_x: '2cm',
    end_y: '1cm',
    hatch_pattern: 'north east lines',
  });
  assert.deepEqual(res1.autoConnectedLibs, ['patterns']);
  assert.ok(res1.nextSource.includes('\\usetikzlibrary{patterns}'));

  const res2 = ensureRequiredLibsForInspectorPatch(res1.nextSource, 'line', {
    start_x: '0cm',
    start_y: '0cm',
    end_x: '2cm',
    end_y: '0cm',
    decoration_kind: 'brace',
  });
  assert.deepEqual(res2.autoConnectedLibs, ['decorations.pathreplacing']);
  assert.ok(res2.nextSource.includes('decorations.pathreplacing'));
});

test('chemistry-molecules profile detects chemfig/mhchem/modiagram and injects mhchem[version=4] + modiagram', () => {
  const chemTex = `\\documentclass[border=6pt]{standalone}
\\usepackage{tikz}
\\usepackage{chemfig}
\\begin{document}
\\begin{tikzpicture}
  \\node{\\chemfig{*6(-=-=-=)}};
\\end{tikzpicture}
\\end{document}
`;
  const mhchemTex = `\\documentclass[border=6pt]{standalone}
\\usepackage[version=4]{mhchem}
\\begin{document}
\\ce{2H2 + O2 -> 2H2O}
\\end{document}
`;
  const moTex = `\\documentclass[border=6pt]{standalone}
\\usepackage{modiagram}
\\begin{document}
\\begin{modiagram}[names]
  \\atom[H]{left}{1s={0;up}}
  \\atom[H]{right}{1s={0;down}}
  \\molecule[H_2]{1sMO={0.75/0.75;pair}}
\\end{modiagram}
\\end{document}
`;
  assert.equal(inferAtomicFigureProfile(chemTex), 'chemistry-molecules');
  assert.equal(inferAtomicFigureProfile(mhchemTex), 'chemistry-molecules');
  assert.equal(inferAtomicFigureProfile(moTex), 'chemistry-molecules');

  const minimal = `\\documentclass[border=6pt]{standalone}
\\usepackage{tikz}
\\begin{document}
\\begin{tikzpicture}
  \\draw (0,0) -- (1,0);
\\end{tikzpicture}
\\end{document}
`;
  const appliedChem = applyAtomicFigureProfileToPreamble(minimal, 'chemistry-molecules');
  assert.equal(appliedChem.ok, true);
  assert.ok(appliedChem.nextSource.includes('\\usepackage{chemfig}'));
  assert.ok(appliedChem.nextSource.includes('\\usepackage[version=4]{mhchem}'));
  assert.ok(appliedChem.nextSource.includes('\\usepackage{modiagram}'));

  const circuitToggle = togglePackageInPreamble(minimal, 'circuitikz', true);
  assert.equal(circuitToggle.ok, true);
  assert.ok(circuitToggle.nextSource.includes('\\usepackage{circuitikz}'));
  assert.equal(inferAtomicFigureProfile(circuitToggle.nextSource), 'circuits-control');

  assert.ok(
    !AVAILABLE_PREAMBLE_PACKAGES.some((p) => p.name === 'tikz-optics'),
    'Broken \\usepackage{tikz-optics} must not be listed in AVAILABLE_PREAMBLE_PACKAGES'
  );
  assert.ok(
    AVAILABLE_TIKZ_LIBRARIES.some((l) => l.name === 'optics'),
    'optics must be present in AVAILABLE_TIKZ_LIBRARIES'
  );
});
