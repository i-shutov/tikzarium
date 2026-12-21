import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { tokenizeTexLine } from './tikzEngine';
import {
  parseScenePackageObjects,
  patchArrowTipGeometryInSource,
  patchPackageObjectInSource,
  renameNamedPathAndFillBetweenRefs,
} from './packageCanvasSemantics';
import { applyCheckedLineRangePatch, applyCheckedSourcePatch } from './sourcePatchEngine';
import {
  extractInnerFigureBody,
  joinPreambleAndBodyToSource,
  rejoinInnerFigureBody,
  splitTexDocumentIntoPreambleAndBody,
} from './workspaceAndEngineeringStageBundle';

function sha256Utf8(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Deterministic seeded PRNG (`mulberry32`). */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

const CYRILLIC_COMMENTS = [
  '% Оптическая схема резонатора Фабри–Перо (λ = 532 нм)',
  '% Энергия связи молекулы: ΔE = 4.52 эВ \\% проверено',
  '% Волновая функция ψ(x,t) и плотность |ψ|²',
  '% Комментарий со скобками {nested [a, b]} и командой \\draw (9,9)--(8,8);',
  '% Подпись оси: Время отклика t, мкс',
] as const;

const PREAMBLE_SNIPPETS = [
  '\\usepackage{pgfplots}',
  '\\usepgfplotslibrary{fillbetween}',
  '\\usetikzlibrary{angles,quotes,arrows.meta}',
  '\\usepackage{circuitikz}',
  '\\usepackage{chemfig}',
  '\\usepackage[version=4]{mhchem}',
  '\\usepackage{modiagram}',
  '\\newcommand{\\ket}[1]{\\left|#1\\right\\rangle}',
  '\\newcommand{\\myPair}[2]{{\\color{#1}\\textbf{#2}}}',
  '\\definecolor{LabBlue}{HTML}{1B365D}',
] as const;

const BODY_SNIPPETS = [
  '  \\draw[-{Stealth[length=4pt,width=2.5pt]}, thick] (0.00cm,0.00cm) -- (2.50cm,1.20cm);',
  '  \\node (lbl) at (1.50cm,2.10cm) {Энергия $\\psi_0(x)$ \\verb|% not a comment|};',
  '  \\draw (0.50cm,1.00cm) to[R, l=$R_1$, *-*] (3.00cm,1.00cm);',
  '  \\draw (0.50cm,2.00cm) to[C, l=$C_1$] (3.00cm,2.00cm);',
  '  \\node at (4.20cm,1.50cm) {\\chemfig{*6(-=-=-=)}};',
  '  \\node at (2.00cm,0.40cm) {\\ce{H2SO4 + 2NaOH -> Na2SO4 + 2H2O}};',
  '  \\begin{modiagram}[style=fancy] \\atom{left}{1s={0;pair}} \\end{modiagram}',
  '  \\node[font={\\small}, align=center] (P) at (1.0cm,1.0cm) {\\myPair{LabBlue}{Уровень $[n=2]$}};',
  '  \\coordinate (A) at (2,0); \\coordinate (B) at (0,0); \\coordinate (C) at (1,1.6);',
  '  \\pic["$\\alpha$", draw=blue, angle radius=0.8cm, angle eccentricity=1.3] {angle=A--B--C};',
  '  \\pic[draw, fill=gray!10] {right angle=A--B--C};',
  '  \\verb|% \\draw (0,0)--(9,9); \\pic {angle=X--Y--Z};|',
  '  \\verb|\\draw[name path=curveAlpha] (0,0) -- (1,0);|',
  '  \\begin{verbatim}\n    \\addplot[name path=curveAlpha] {x};\n  \\end{verbatim}',
  '  \\draw[name path=rawPath] (0,0) -- (3,0);',
  '  % escaped \\% percent and literal braces {{[a]{b}}}',
] as const;

function generateSeededDocument(seed: number): {
  source: string;
  eol: '\n' | '\r\n';
  hasFillBetween: boolean;
  hasPicAngle: boolean;
  hasParamArrow: boolean;
  arrowLine1: number;
} {
  const rng = mulberry32(seed);
  const eol: '\n' | '\r\n' = rng() < 0.5 ? '\r\n' : '\n';
  const lines: string[] = [];

  lines.push('\\documentclass[tikz,border=2pt]{standalone}');
  const preCount = 2 + Math.floor(rng() * 5);
  for (let i = 0; i < preCount; i++) {
    lines.push(pick(rng, PREAMBLE_SNIPPETS));
    if (rng() < 0.35) lines.push(pick(rng, CYRILLIC_COMMENTS));
  }
  lines.push('\\begin{document}');
  lines.push('\\begin{tikzpicture}');

  let hasParamArrow = false;
  let arrowLine1 = -1;
  let hasPicAngle = false;

  const bodyCount = 4 + Math.floor(rng() * 8);
  for (let i = 0; i < bodyCount; i++) {
    const snippet = pick(rng, BODY_SNIPPETS);
    if (snippet.includes('{Stealth[length=4pt,width=2.5pt]}') && !hasParamArrow) {
      hasParamArrow = true;
      arrowLine1 = lines.length + 1;
    }
    if (snippet.includes('\\pic[') && snippet.includes('{angle=A--B--C}')) {
      hasPicAngle = true;
    }
    const trailing = rng() < 0.4 ? ` ${pick(rng, CYRILLIC_COMMENTS)}` : '';
    const snippetLines = snippet.split('\n');
    for (let li = 0; li < snippetLines.length; li++) {
      lines.push(li === snippetLines.length - 1 ? `${snippetLines[li]}${trailing}` : snippetLines[li]);
    }
  }

  const hasFillBetween = rng() < 0.65;
  if (hasFillBetween) {
    lines.push('  \\begin{axis}[width=6cm, height=4cm, xlabel={$x$}, ylabel={$y$}]');
    lines.push('    \\addplot[name path=curveAlpha, blue, domain=0:2] {x + 0.5};');
    lines.push('    \\addplot[name path=curveBeta, red, domain=0:2] {0.25*x^2};');
    lines.push(
      '    \\addplot[blue!20, customOpt=keep] fill between[of=curveAlpha and curveBeta, soft clip={domain=0:2}];'
    );
    lines.push('  \\end{axis}');
  }

  lines.push('\\end{tikzpicture}');
  lines.push('\\end{document}');

  const trailingNewline = rng() < 0.7 ? eol : '';
  return {
    source: lines.join(eol) + trailingNewline,
    eol,
    hasFillBetween,
    hasPicAngle,
    hasParamArrow,
    arrowLine1,
  };
}

test('MOD-19: 500 seeded .tex integrity property tests maintain 100% SHA-256 byte identity', () => {
  const SAMPLE_COUNT = 500;
  let checkedFillBetweenRenames = 0;
  let checkedPicPatches = 0;
  let checkedArrowPatches = 0;

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const doc = generateSeededDocument(0x20261221 + i * 97);
    const originalSha = sha256Utf8(doc.source);

    // 1. tokenizeTexLine round-trip exact SHA-256 per document
    const rawLines = doc.source.split(/\r?\n/);
    const rebuiltLines = rawLines.map((line) =>
      tokenizeTexLine(line)
        .map((span) => span.text)
        .join('')
    );
    assert.equal(
      sha256Utf8(rebuiltLines.join(doc.eol)),
      originalSha,
      `tokenizeTexLine round-trip mismatch on seed #${i}`
    );

    // 2. splitTexDocumentIntoPreambleAndBody + joinPreambleAndBodyToSource
    const split = splitTexDocumentIntoPreambleAndBody(doc.source);
    assert.equal(split.hasPreamble, true, `Expected preamble on seed #${i}`);
    const rejoinedSplit = joinPreambleAndBodyToSource(
      split.preambleText,
      split.bodyText,
      split.lineEnding
    );
    assert.equal(
      sha256Utf8(rejoinedSplit),
      originalSha,
      `Preamble/body split-join SHA-256 mismatch on seed #${i}`
    );

    // 3. extractInnerFigureBody + rejoinInnerFigureBody
    const extracted = extractInnerFigureBody(
      split.bodyText,
      split.bodyStartLine,
      split.bodyStartCharOffset
    );
    const rejoinedBody = rejoinInnerFigureBody(
      extracted,
      extracted.innerText,
      split.lineEnding
    );
    const fullRejoined = joinPreambleAndBodyToSource(
      split.preambleText,
      rejoinedBody,
      split.lineEnding
    );
    assert.equal(
      sha256Utf8(fullRejoined),
      originalSha,
      `Inner body extract-rejoin SHA-256 mismatch on seed #${i}`
    );

    // 4. parseScenePackageObjects no-op (never throws, never mutates)
    const parsedObjects = parseScenePackageObjects(doc.source);
    assert.ok(Array.isArray(parsedObjects));
    assert.equal(sha256Utf8(doc.source), originalSha);

    // 5. patch -> inversePatch exact SHA-256 Undo restoration
    const linePatch = applyCheckedLineRangePatch(
      doc.source,
      1,
      1,
      ['\\documentclass[tikz,border=4pt]{standalone}'],
      `Seed #${i} documentclass border tweak`
    );
    assert.equal(linePatch.ok, true);
    assert.ok(linePatch.inversePatch);
    assert.notEqual(sha256Utf8(linePatch.nextSource), originalSha);
    const undoneLine = applyCheckedSourcePatch(linePatch.nextSource, linePatch.inversePatch!);
    assert.equal(undoneLine.ok, true);
    assert.equal(
      sha256Utf8(undoneLine.nextSource),
      originalSha,
      `applyCheckedLineRangePatch undo SHA-256 mismatch on seed #${i}`
    );

    if (doc.hasFillBetween) {
      const ren = renameNamedPathAndFillBetweenRefs(doc.source, 'curveAlpha', 'curveGamma');
      assert.equal(ren.ok, true, `fillbetween rename failed on seed #${i}: ${ren.errorRu}`);
      assert.equal(ren.renamedPathDefs, 1, `verbatim/verb must not be counted on seed #${i}`);
      assert.ok(ren.inversePatch);
      const undoneRen = applyCheckedSourcePatch(ren.nextSource, ren.inversePatch!);
      assert.equal(undoneRen.ok, true);
      assert.equal(
        sha256Utf8(undoneRen.nextSource),
        originalSha,
        `fillbetween rename undo SHA-256 mismatch on seed #${i}`
      );

      // Also verify patchPackageObjectInSource on pgfplots-fillbetween round-trips cleanly
      const fbObj = parsedObjects.find((o) => o.kind === 'pgfplots-fillbetween');
      if (fbObj) {
        const fbPatch = patchPackageObjectInSource(doc.source, fbObj.objectId, {
          softClip: 'domain=0.25:1.75',
        });
        assert.equal(fbPatch.ok, true, `fillbetween patch failed on seed #${i}`);
        assert.ok(fbPatch.inversePatch);
        const undoneFb = applyCheckedSourcePatch(fbPatch.nextSource, fbPatch.inversePatch!);
        assert.equal(undoneFb.ok, true);
        assert.equal(sha256Utf8(undoneFb.nextSource), originalSha);
      }
      checkedFillBetweenRenames++;
    }

    if (doc.hasPicAngle) {
      const picObj = parsedObjects.find(
        (o) => o.kind === 'tikz-pic-angle' && o.props?.picKind === 'angle'
      );
      if (picObj) {
        const picPatch = patchPackageObjectInSource(doc.source, picObj.objectId, {
          angleRadius: '1.1cm',
          angleQuoteLabel: '$\\beta$',
        });
        assert.equal(picPatch.ok, true, `pic patch failed on seed #${i}`);
        assert.ok(picPatch.nextSource.includes('{angle=A--B--C};'));
        assert.ok(picPatch.inversePatch);
        const undonePic = applyCheckedSourcePatch(picPatch.nextSource, picPatch.inversePatch!);
        assert.equal(undonePic.ok, true);
        assert.equal(
          sha256Utf8(undonePic.nextSource),
          originalSha,
          `pic angle undo SHA-256 mismatch on seed #${i}`
        );
        checkedPicPatches++;
      }
    }

    if (doc.hasParamArrow && doc.arrowLine1 > 0) {
      const arrPatch = patchArrowTipGeometryInSource(
        doc.source,
        doc.arrowLine1,
        'Latex',
        '5.5pt',
        '3pt'
      );
      assert.equal(arrPatch.ok, true, `arrow patch failed on seed #${i}: ${arrPatch.errorRu}`);
      assert.ok(arrPatch.inversePatch);
      const undoneArr = applyCheckedSourcePatch(arrPatch.nextSource, arrPatch.inversePatch!);
      assert.equal(undoneArr.ok, true);
      assert.equal(
        sha256Utf8(undoneArr.nextSource),
        originalSha,
        `arrow tip undo SHA-256 mismatch on seed #${i}`
      );
      checkedArrowPatches++;
    }
  }

  assert.ok(checkedFillBetweenRenames > 200, `Expected >200 fillbetween checks, got ${checkedFillBetweenRenames}`);
  assert.ok(checkedPicPatches > 100, `Expected >100 pic checks, got ${checkedPicPatches}`);
  assert.ok(checkedArrowPatches > 100, `Expected >100 arrow checks, got ${checkedArrowPatches}`);
});
