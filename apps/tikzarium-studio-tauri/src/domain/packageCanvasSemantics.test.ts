import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TIKZ_LIBRARIES } from './catalog';
import {
  ARCHITECTURAL_INSIGHTS,
  EXECUTION_WAVES,
  buildInsightsAndPlansMarkdownRu,
} from './insightsAndPlans';
import {
  PACKAGE_CANVAS_TOOLS,
  buildFigureStructureTree,
  deletePackageObjectFromSource,
  insertPackageCanvasObjectFromGesture,
  inspectDataFileDependencies,
  parseDefinedColors,
  parseScenePackageObjects,
  patchPackageObjectInSource,
  translatePackageObjectInSource,
} from './packageCanvasSemantics';
import { compileTikzSceneToPostScript } from './pdfUnderlayRenderer';
import {
  applyCheckedLineRangePatch,
  applyCheckedSourcePatch,
} from './sourcePatchEngine';
import { StudioControlEngine } from './studioControlApi';

const MINIMAL_DOC = [
  '\\documentclass[tikz,border=2pt]{standalone}',
  '\\begin{document}',
  '\\begin{tikzpicture}',
  '\\end{tikzpicture}',
  '\\end{document}',
  '',
].join('\n');

test('SourcePatch engine preserves CRLF/LF, rejects stale digests, and computes exact inversePatch', () => {
  const crlfDoc = MINIMAL_DOC.replace(/\n/g, '\r\n');

  const staleRes = applyCheckedSourcePatch(
    crlfDoc,
    {
      startOffset: 0,
      endOffset: 14,
      replacement: '\\documentclass',
      descriptionRu: 'Stale test',
    },
    'deadbeef'
  );
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.nextSource, crlfDoc);

  const linePatch = applyCheckedLineRangePatch(
    crlfDoc,
    4,
    4,
    ['  \\draw[thick] (0cm,0cm) -- (2cm,1cm);', '\\end{tikzpicture}'],
    'Вставка чистого отрезка'
  );
  assert.equal(linePatch.ok, true);
  assert.ok(linePatch.nextSource.includes('\r\n'), 'CRLF line endings must be preserved');
  assert.ok(!linePatch.nextSource.includes('tikzarium:n1:'), 'Must stay 100% clean TikZ');
  assert.ok(linePatch.inversePatch, 'Must return exact inversePatch');

  // Apply inversePatch to verify exact byte-for-byte Undo
  const undone = applyCheckedSourcePatch(linePatch.nextSource, linePatch.inversePatch!);
  assert.equal(undone.ok, true);
  assert.equal(undone.nextSource, crlfDoc, 'Inverse patch must restore exact original bytes');
});

test('TIKZ_LIBRARIES covers all 23 normative AI88 libraries', () => {
  assert.ok(TIKZ_LIBRARIES.length >= 23);
  const names = new Set(TIKZ_LIBRARIES.map((l) => l.name));
  for (const required of [
    'angles',
    'arrows.meta',
    'automata',
    'backgrounds',
    'calc',
    'circuits.ee.IEC',
    'decorations.pathmorphing',
    'decorations.pathreplacing',
    'fit',
    'graphdrawing',
    'graphs',
    'intersections',
    'matrix',
    'mindmap',
    'optics',
    'patterns',
    'petri',
    'positioning',
    'quantikz2',
    'quotes',
    'shapes.callouts',
    'shapes.gates.logic.US',
    'shapes.geometric',
  ]) {
    assert.ok(names.has(required), `Missing normative AI88 library: ${required}`);
  }
});

test('Package canvas semantics author, recognize, move, patch, and delete clean package objects without n1 comments', () => {
  assert.equal(PACKAGE_CANVAS_TOOLS.length, 20);

  // 1. Draw PGFPlots axis box
  const s1 = insertPackageCanvasObjectFromGesture(
    MINIMAL_DOC,
    'pkg:pgfplots-axis',
    { x: 0.6, y: 0.5 },
    { x: 5.2, y: 3.3 }
  );
  assert.equal(s1.ok, true);
  assert.ok(s1.nextSource.includes('\\usepackage{pgfplots}'));
  assert.ok(s1.nextSource.includes('\\begin{axis}'));
  assert.ok(!s1.nextSource.includes('tikzarium:n1:'));

  // 2. Draw CircuiTikZ resistor
  const s2 = insertPackageCanvasObjectFromGesture(
    s1.nextSource,
    'pkg:circuit-R',
    { x: 1.0, y: 3.5 },
    { x: 3.4, y: 3.5 }
  );
  assert.equal(s2.ok, true);
  assert.ok(s2.nextSource.includes('circuitikz'));
  assert.ok(s2.nextSource.includes('to[R'));

  // 3. Draw Automata state + ChemFig ring
  const s3 = insertPackageCanvasObjectFromGesture(
    s2.nextSource,
    'pkg:automata-state',
    { x: 4.5, y: 1.2 },
    { x: 5.1, y: 1.2 }
  );
  assert.equal(s3.ok, true);
  assert.ok(s3.nextSource.includes('automata'));

  const s4 = insertPackageCanvasObjectFromGesture(
    s3.nextSource,
    'pkg:chem-ring',
    { x: 4.8, y: 2.8 },
    { x: 5.4, y: 2.8 }
  );
  assert.equal(s4.ok, true);
  assert.ok(s4.nextSource.includes('\\usepackage{chemfig}'));
  assert.ok(!s4.nextSource.includes('tikzarium:n1:'), 'Zero n1 markers across all package gestures');

  const objects = parseScenePackageObjects(s4.nextSource);
  assert.ok(objects.some((o) => o.kind === 'pgfplots-axis'));
  assert.ok(objects.some((o) => o.kind === 'circuit-bipole'));
  assert.ok(objects.some((o) => o.kind === 'automata-state'));
  assert.ok(objects.some((o) => o.kind === 'chemfig-molecule'));

  // Patch PGFPlots axis xlabel/title without clobbering existing axis lines
  const axisObj = objects.find((o) => o.kind === 'pgfplots-axis')!;
  const patchedAxis = patchPackageObjectInSource(s4.nextSource, axisObj.objectId, {
    axisXLabel: '$t,\\,\\text{мс}$',
    axisTitle: 'Отклик контура',
  });
  assert.equal(patchedAxis.ok, true);
  assert.ok(patchedAxis.nextSource.includes('xlabel={$t,\\,\\text{мс}$}'));
  assert.ok(patchedAxis.nextSource.includes('title={Отклик контура}'));

  // Move resistor by (+0.5cm, -0.25cm)
  const afterAxisObjs = parseScenePackageObjects(patchedAxis.nextSource);
  const resObj = afterAxisObjs.find((o) => o.kind === 'circuit-bipole')!;
  const movedRes = translatePackageObjectInSource(patchedAxis.nextSource, resObj.objectId, 0.5, -0.25);
  assert.equal(movedRes.ok, true);
  assert.ok(movedRes.nextSource.includes('(1.50cm,3.25cm)') || movedRes.nextSource.includes('(1.5cm,3.25cm)'));

  // Figure Explorer structure tree & Data dependency containment check
  const afterMoveObjs = parseScenePackageObjects(movedRes.nextSource);
  const tree = buildFigureStructureTree(movedRes.nextSource, [], afterMoveObjs);
  assert.ok(tree.length >= 4);

  const unsafeDoc = movedRes.nextSource.replace(
    '\\end{axis}',
    '    \\addplot table {../outside_secret.dat};\n  \\end{axis}'
  );
  const depAudit = inspectDataFileDependencies(unsafeDoc, ['spectrum.dat']);
  assert.equal(depAudit.length, 1);
  assert.equal(depAudit[0].isRelativeSafe, false);

  // Delete resistor cleanly
  const resToDelete = afterMoveObjs.find((o) => o.kind === 'circuit-bipole')!;
  const deleted = deletePackageObjectFromSource(movedRes.nextSource, resToDelete.objectId);
  assert.equal(deleted.ok, true);
  assert.ok(!deleted.nextSource.includes('to[R'));
});

test('PostScript scene compiler + Ghostscript 9.55 produces real calibrated PDF bytes', () => {
  const richScene = insertPackageCanvasObjectFromGesture(
    MINIMAL_DOC,
    'pkg:pgfplots-axis',
    { x: 0.5, y: 0.5 },
    { x: 5.5, y: 3.3 }
  ).nextSource;

  const fontCandidates = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf',
  ];
  const fontPath = fontCandidates.find((p) => fs.existsSync(p));
  const compiled = compileTikzSceneToPostScript(
    richScene,
    { minXCm: 0, maxXCm: 6.2, minYCm: 0, maxYCm: 3.8 },
    fontPath
  );
  assert.ok(compiled.postScriptProgram.startsWith('%!PS-Adobe-3.0'));
  assert.ok(compiled.hitboxes.length >= 1);

  if (fs.existsSync('/usr/bin/gs')) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-gs-test-'));
    try {
      const psFile = path.join(tmpDir, 'scene.ps');
      const pdfFile = path.join(tmpDir, 'scene.pdf');
      fs.writeFileSync(psFile, compiled.postScriptProgram, 'utf8');
      execFileSync(
        '/usr/bin/gs',
        [
          '-dNOSAFER',
          '-dBATCH',
          '-dNOPAUSE',
          '-dQUIET',
          '-sDEVICE=pdfwrite',
          `-dDEVICEWIDTHPOINTS=${Math.round(compiled.pageWidthPt)}`,
          `-dDEVICEHEIGHTPOINTS=${Math.round(compiled.pageHeightPt)}`,
          '-dFIXEDMEDIA',
          `-sOutputFile=${pdfFile}`,
          psFile,
        ],
        { timeout: 6000 }
      );
      const pdfBytes = fs.readFileSync(pdfFile);
      assert.ok(pdfBytes.subarray(0, 5).toString('ascii') === '%PDF-', 'Must emit real PDF header');
      assert.ok(pdfBytes.length > 500, 'Rendered PDF must contain vector page stream');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('StudioControlEngine v2 exposes package_canvas.* and insights.inspect parity', () => {
  const engine = new StudioControlEngine(MINIMAL_DOC);
  const [catResp] = engine.runJsonl(JSON.stringify({ id: '1', op: 'package_canvas.catalog' }));
  assert.equal(catResp.ok, true);
  const catResult = catResp.result as { tools: unknown[] };
  assert.equal(catResult.tools.length, 20);

  const [insResp] = engine.runJsonl(
    JSON.stringify({
      id: '2',
      op: 'package_canvas.insert',
      tool: 'pkg:circuit-C',
      x1: 1.0,
      y1: 2.0,
      x2: 3.2,
      y2: 2.0,
    })
  );
  assert.equal(insResp.ok, true);
  assert.ok(engine.getSource().includes('to[C'));

  const [insightsResp] = engine.runJsonl(JSON.stringify({ id: '3', op: 'insights.inspect' }));
  assert.equal(insightsResp.ok, true);
  const insResult = insightsResp.result as { insights: unknown[]; waves: unknown[] };
  assert.equal(insResult.insights.length, ARCHITECTURAL_INSIGHTS.length);
  assert.equal(insResult.waves.length, EXECUTION_WAVES.length);
});

test('docs/INSIGHTS_AND_PLANS_RU.md is committed in repository and strictly synced', () => {
  const candidates = [
    path.resolve(process.cwd(), 'docs/INSIGHTS_AND_PLANS_RU.md'),
    path.resolve(process.cwd(), '../../docs/INSIGHTS_AND_PLANS_RU.md'),
  ];
  const mdPath = candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
  assert.ok(fs.existsSync(mdPath), 'docs/INSIGHTS_AND_PLANS_RU.md must exist in repo');
  const actualDiskMd = fs.readFileSync(mdPath, 'utf8');
  const expectedMd = buildInsightsAndPlansMarkdownRu();
  assert.equal(
    actualDiskMd,
    expectedMd,
    'docs/INSIGHTS_AND_PLANS_RU.md must stay 100% in sync with insightsAndPlans.ts'
  );
});

test('parseScenePackageObjects parses nested braces, multi-command lines, named node arrows, and \\definecolor', () => {
  const src = [
    '\\documentclass[tikz]{standalone}',
    '\\definecolor{OlyaNavy}{HTML}{1B365D}',
    '\\definecolor{OlyaTeal}{RGB}{14, 116, 144}',
    '\\definecolor{OlyaGold}{rgb}{0.7, 0.3, 0.05}',
    '\\begin{document}',
    '\\begin{tikzpicture}[>=Stealth]',
    '\\node[draw=OlyaNavy,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (w) at (0,0) {запись\\\\$|\\Omega_c|\\downarrow$};',
    '\\node[draw=OlyaTeal,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (s) at (4.2,0) {хранение\\\\$S(T)\\propto e^{-\\gamma_sT}$};',
    '\\node[draw=OlyaGold,rounded corners,align=center,minimum width=3cm,minimum height=1.2cm] (r) at (8.4,0) {считывание\\\\$|\\Omega_c|\\uparrow$};',
    '\\draw[->,thick] (w)--(s); \\draw[->,thick] (s)--(r);',
    '\\end{tikzpicture}\\par\\medskip',
    '\\end{document}',
  ].join('\n');

  const colors = parseDefinedColors(src);
  assert.equal(colors.OlyaNavy, '#1B365D');
  assert.equal(colors.OlyaTeal, 'rgb(14, 116, 144)');
  assert.equal(colors.OlyaGold, 'rgb(179, 77, 13)');

  const objs = parseScenePackageObjects(src);
  const nodes = objs.filter((o) => o.kind === 'clean-node');
  const arrows = objs.filter((o) => o.kind === 'clean-arrow');
  assert.equal(nodes.length, 3);
  assert.deepEqual(
    nodes.map((n) => n.nodeName),
    ['w', 's', 'r']
  );
  assert.equal(nodes[1].labelLatex, 'хранение\\\\$S(T)\\propto e^{-\\gamma_sT}$');
  assert.equal(nodes[0].strokeColor, '#1B365D');
  assert.equal(nodes[0].widthCm, 3);
  assert.equal(nodes[0].heightCm, 1.2);
  assert.equal(nodes[0].roundedCorners, true);

  assert.equal(arrows.length, 2);
  assert.equal(arrows[0].x1Cm, 0);
  assert.equal(arrows[0].x2Cm, 4.2);
  assert.equal(arrows[1].x1Cm, 4.2);
  assert.equal(arrows[1].x2Cm, 8.4);
});

test('multi-command lines: translate, patch, delete, and structure tree operate per command slice and preserve CRLF/comments', () => {
  const crlfDoc = [
    '\\documentclass[tikz]{standalone}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\draw (0,0)--(1,0); \\draw (2,0)--(3,0); \\draw (4,0)--(5,0); % keep (9,9)',
    '  \\node[font={\\small}] (a) at (0,2) {left}; \\node (b) at (3,2) {хранение\\\\$S(T)\\propto e^{-\\gamma_sT}$}; % tail',
    '  \\node[state] (q0) at (0,4) {old};',
    '  \\node at (2,4) {\\chemfig{C(-[2]H)(-[6]H)}};',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\r\n');

  const objs = parseScenePackageObjects(crlfDoc);
  const line4Objs = objs.filter((o) => o.startLine === 4);
  assert.deepEqual(
    line4Objs.map((o) => o.objectId),
    ['pkg-L4', 'pkg-L4-c1', 'pkg-L4-c2']
  );

  // Structure tree keeps every object on line 4 and line 5 without overwriting earlier entries
  const tree = buildFigureStructureTree(crlfDoc, [], objs);
  assert.deepEqual(
    tree.filter((item) => item.lineNumber === 4).map((item) => item.packageObjectId),
    ['pkg-L4', 'pkg-L4-c1', 'pkg-L4-c2']
  );
  assert.deepEqual(
    tree.filter((item) => item.lineNumber === 5).map((item) => item.packageObjectId),
    ['pkg-L5', 'pkg-L5-c1']
  );

  // Translate middle command only; siblings, comment (9,9), and CRLF stay intact
  const movedMid = translatePackageObjectInSource(crlfDoc, 'pkg-L4-c1', 0.5, 1.0);
  assert.equal(movedMid.ok, true);
  assert.equal(
    movedMid.nextSource.split('\r\n')[3],
    '  \\draw (0,0)--(1,0); \\draw (2.50cm,1.00cm)--(3.50cm,1.00cm); \\draw (4,0)--(5,0); % keep (9,9)'
  );
  assert.ok(!movedMid.nextSource.replace(/\r\n/g, '').includes('\n'));

  // Translate first and last commands independently
  const movedFirst = translatePackageObjectInSource(crlfDoc, 'pkg-L4', 1.0, 0);
  assert.equal(movedFirst.ok, true);
  assert.equal(
    movedFirst.nextSource.split('\r\n')[3],
    '  \\draw (1.00cm,0.00cm)--(2.00cm,0.00cm); \\draw (2,0)--(3,0); \\draw (4,0)--(5,0); % keep (9,9)'
  );
  const movedLast = translatePackageObjectInSource(crlfDoc, 'pkg-L4-c2', 0, -1.0);
  assert.equal(movedLast.ok, true);
  assert.equal(
    movedLast.nextSource.split('\r\n')[3],
    '  \\draw (0,0)--(1,0); \\draw (2,0)--(3,0); \\draw (4.00cm,-1.00cm)--(5.00cm,-1.00cm); % keep (9,9)'
  );

  // Patch nested-brace node on multi-command line (including $$ / $1 literal chars)
  const patchedNode = patchPackageObjectInSource(crlfDoc, 'pkg-L5-c1', {
    labelLatex: 'новое\\\\$$x_{1}$$',
  });
  assert.equal(patchedNode.ok, true);
  assert.equal(
    patchedNode.nextSource.split('\r\n')[4],
    '  \\node[font={\\small}] (a) at (0,2) {left}; \\node (b) at (3,2) {новое\\\\$$x_{1}$$}; % tail'
  );

  // Patching label on a command without a trailing braced label fails honestly instead of returning ok: true
  const badLabelPatch = patchPackageObjectInSource(crlfDoc, 'pkg-L4-c1', { labelLatex: 'oops' });
  assert.equal(badLabelPatch.ok, false);
  assert.equal(badLabelPatch.nextSource, crlfDoc);

  // Patch automata-state and chemfig-molecule (nested braces in replacement / \chemfig formula)
  assert.equal(objs.find((o) => o.objectId === 'pkg-L6')?.kind, 'automata-state');
  const patchedState = patchPackageObjectInSource(crlfDoc, 'pkg-L6', {
    stateInitial: true,
    labelLatex: '$$q_{0}^{1}$$',
  });
  assert.equal(patchedState.ok, true);
  assert.equal(
    patchedState.nextSource.split('\r\n')[5],
    '  \\node[state, initial] (q0) at (0,4) {$$q_{0}^{1}$$};'
  );
  // Second patch updates an automata-state label that already contains nested braces
  const patchedStateAgain = patchPackageObjectInSource(patchedState.nextSource, 'pkg-L6', {
    stateAccepting: true,
    labelLatex: '$q_f$',
  });
  // Note: parseScenePackageObjects classifies automata-state with nested braces as clean-node,
  // while patchPackageObjectInSource still patches its balanced-brace label cleanly.
  assert.equal(patchedStateAgain.ok, true);
  assert.ok(patchedStateAgain.nextSource.split('\r\n')[5].includes('{$q_f$};'));

  const patchedChem = patchPackageObjectInSource(crlfDoc, 'pkg-L7', {
    chemFormula: 'A(-[2]B{1})',
  });
  assert.equal(patchedChem.ok, true);
  assert.equal(
    patchedChem.nextSource.split('\r\n')[6],
    '  \\node at (2,4) {\\chemfig{A(-[2]B{1})}};'
  );

  // Delete middle, then first, then last command on line 4; line vanishes only after the last sibling
  const delMid = deletePackageObjectFromSource(crlfDoc, 'pkg-L4-c1');
  assert.equal(delMid.ok, true);
  assert.equal(
    delMid.nextSource.split('\r\n')[3],
    '  \\draw (0,0)--(1,0); \\draw (4,0)--(5,0); % keep (9,9)'
  );
  const delFirst = deletePackageObjectFromSource(delMid.nextSource, 'pkg-L4');
  assert.equal(delFirst.ok, true);
  assert.equal(delFirst.nextSource.split('\r\n')[3], '  \\draw (4,0)--(5,0); % keep (9,9)');
  const delLast = deletePackageObjectFromSource(delFirst.nextSource, 'pkg-L4');
  assert.equal(delLast.ok, true);
  assert.ok(!delLast.nextSource.includes('% keep (9,9)'));
  assert.equal(delLast.nextSource.split('\r\n')[3], crlfDoc.split('\r\n')[4]);
  assert.ok(!delLast.nextSource.replace(/\r\n/g, '').includes('\n'));
});

test('parseDefinedColors strips unescaped % comments and rejects empty RGB/rgb channels', () => {
  const src = [
    '% \\definecolor{Commented}{HTML}{FF0000}',
    '\\\\ % \\definecolor{EvenSlashComment}{RGB}{1, 2, 3}',
    '\\% \\definecolor{EscapedPercentLine}{HTML}{00FF00}',
    '\\definecolor{InlineReal}{HTML}{112233} % \\definecolor{TrailingComment}{HTML}{445566}',
    '\\definecolor{EmptyMidRGB}{RGB}{10, , 20}',
    '\\definecolor{EmptyLeadRGB}{RGB}{, 10, 20}',
    '\\definecolor{EmptyTrailRGB}{RGB}{10, 20, }',
    '\\definecolor{EmptyMidSmallRgb}{rgb}{0.1, , 0.5}',
    '\\definecolor{BadAlphaRGB}{RGB}{10, abc, 20}',
    '\\definecolor{ValidRGB}{RGB}{10, 20, 30}',
    '\\definecolor{ValidSmallRgb}{rgb}{0.5, 0, 1}',
  ].join('\n');

  const colors = parseDefinedColors(src);
  assert.equal(colors.Commented, undefined);
  assert.equal(colors.EvenSlashComment, undefined);
  assert.equal(colors.TrailingComment, undefined);
  assert.equal(colors.EmptyMidRGB, undefined);
  assert.equal(colors.EmptyLeadRGB, undefined);
  assert.equal(colors.EmptyTrailRGB, undefined);
  assert.equal(colors.EmptyMidSmallRgb, undefined);
  assert.equal(colors.BadAlphaRGB, undefined);
  assert.equal(colors.EscapedPercentLine, '#00FF00');
  assert.equal(colors.InlineReal, '#112233');
  assert.equal(colors.ValidRGB, 'rgb(10, 20, 30)');
  assert.equal(colors.ValidSmallRgb, 'rgb(128, 0, 255)');
});

test('Wave B3: multiline \\addplot table parsing and semilogyaxis/polaraxis/groupplot recognition', () => {
  const src = [
    '\\documentclass[tikz]{standalone}',
    '\\usepackage{pgfplots}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '\\begin{semilogyaxis}[width=7cm, height=4cm]',
    '  \\addplot[thick, blue]',
    '    table[col sep=comma, x=x, y=y]',
    '    {data/exp_curve.csv};',
    '  \\addplot[red, dashed] coordinates {',
    '    (0,1) (1,2) (2,4)',
    '  };',
    '\\end{semilogyaxis}',
    '\\begin{polaraxis}[width=5cm, height=5cm]',
    '  \\addplot[teal, domain=0:360] {abs(cos(x))};',
    '\\end{polaraxis}',
    '\\begin{groupplot}[group style={group size=1 by 2}]',
    '  \\nextgroupplot',
    '  \\addplot[blue] table {../escape.dat};',
    '  \\nextgroupplot',
    '  \\addplot[orange] {x^2};',
    '\\end{groupplot}',
    '\\end{tikzpicture}',
    '\\end{document}',
  ].join('\n');

  const objs = parseScenePackageObjects(src);
  assert.equal(objs.length, 3);
  assert.equal(objs[0].axisEnv, 'semilogyaxis');
  assert.equal(objs[0].axisSeries?.length, 2);
  assert.equal(objs[1].axisEnv, 'polaraxis');
  assert.equal(objs[1].axisSeries?.length, 1);
  assert.equal(objs[2].axisEnv, 'groupplot');
  assert.equal(objs[2].axisSeries?.length, 2);

  const deps = inspectDataFileDependencies(src, ['data/exp_curve.csv']);
  assert.equal(deps.length, 2);
  assert.equal(deps[0].path, 'data/exp_curve.csv');
  assert.equal(deps[0].lineNumber, 6);
  assert.equal(deps[0].isRelativeSafe, true);
  assert.equal(deps[0].isDeclaredInProject, true);
  assert.equal(deps[1].path, '../escape.dat');
  assert.equal(deps[1].isRelativeSafe, false);
  assert.ok(deps[1].violationRu);

  // Also ensure filenames with ".." inside a valid stem (e.g. a..b.csv) are NOT falsely rejected
  const stemDotDoc = '\\begin{tikzpicture}\\begin{axis}\\addplot table {data/a..b.csv};\\end{axis}\\end{tikzpicture}';
  const stemDeps = inspectDataFileDependencies(stemDotDoc, []);
  assert.equal(stemDeps[0].isRelativeSafe, true);

  // Refuse unsafe cross-conversion between groupplot and axis environments
  const groupObj = objs[2];
  const badToAxis = patchPackageObjectInSource(src, groupObj.objectId, { axisEnv: 'axis' });
  assert.equal(badToAxis.ok, false);
  const axisObj = objs[0];
  const badToGroup = patchPackageObjectInSource(src, axisObj.objectId, { axisEnv: 'groupplot' });
  assert.equal(badToGroup.ok, false);

  // Escaped newline \\addplot must NOT be parsed as an \addplot series
  const escapedAdd = '\\begin{tikzpicture}\\begin{axis}\n  \\\\addplot table {data/fake.csv};\n\\end{axis}\\end{tikzpicture}';
  assert.equal(inspectDataFileDependencies(escapedAdd, []).length, 0);
});
