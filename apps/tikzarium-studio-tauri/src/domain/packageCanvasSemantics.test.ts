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
  parseArrowTipGeometry,
  parseDefinedColors,
  parseScenePackageObjects,
  patchAffineIntersectionInputInSource,
  patchArrowTipGeometryInSource,
  patchAxisSeriesLiteralInSource,
  patchDeclaredFunctionCallLiteralArgInSource,
  patchPackageObjectInSource,
  patchSimpleForeachBoundsInSource,
  readPackageNodeAnchor,
  readRelativePackageLineMove,
  renameNamedPathAndFillBetweenRefs,
  scanAxisSeriesLiterals,
  scanDeclaredFunctionCalls,
  scanDeclaredPgfMathFunctions,
  scanNamedPathsInSource,
  scanSimpleForeachLoops,
  translatePackageObjectInSource,
} from './packageCanvasSemantics';
import { compileTikzSceneToPostScript } from './pdfUnderlayRenderer';
import {
  applyCheckedLineRangePatch,
  applyCheckedSourcePatch,
} from './sourcePatchEngine';
import { StudioControlEngine } from './studioControlApi';
import { invertWorldDeltaToLocalCm } from './tikz-cst/ctmTransform';
import { computeSourceDigest } from './sourceDigest';

const MINIMAL_DOC = [
  '\\documentclass[tikz,border=2pt]{standalone}',
  '\\begin{document}',
  '\\begin{tikzpicture}',
  '\\end{tikzpicture}',
  '\\end{document}',
  '',
].join('\n');

test('moving + and ++ lines maps the world delta into the nested scope and changes only the selected origin', () => {
  const command = '\\draw[blue,thick] ( 1.2345 , -0.5 ) -- + (0.25, 2);';
  const second = '\\draw[red] (10 mm,20mm) -- ++(8mm, 2 cm);';
  const source = [
    '\\begin{tikzpicture}', '\\begin{scope}[shift={(4,2)},rotate=90]', '\\begin{scope}[scale=2]',
    `  ${command} ${command} % образец 🧪`, `  ${second}`, '\\end{scope}', '\\end{scope}', '\\end{tikzpicture}', '',
  ].join('\r\n');
  const objects = parseScenePackageObjects(source).filter(({ props }) => props?.hasRelativeCoords);
  assert.equal(objects.length, 3);
  const target = readRelativePackageLineMove(source, objects[1]);
  assert.ok(target);
  assert.equal(readRelativePackageLineMove(source, objects[1], source.indexOf(command)), null);
  const delta = invertWorldDeltaToLocalCm(target.ctm, 1, 1);
  assert.ok(delta);
  const changedFirst = translatePackageObjectInSource(source, objects[1].objectId, delta.dx, delta.dy);
  assert.equal(changedFirst.ok, true);
  assert.equal(changedFirst.nextSource, source.replace(`${command} %`, `${command.replace('1.2345 , -0.5', '1.7345 , -1')} %`));

  const changedSecond = translatePackageObjectInSource(source, objects[2].objectId, -.5, .5);
  assert.equal(changedSecond.ok, true);
  assert.equal(changedSecond.nextSource, source.replace('(10 mm,20mm)', '(5 mm,25mm)'));
  assert.equal(translatePackageObjectInSource(source, objects[2].objectId, Number.POSITIVE_INFINITY, .5).nextSource, source);
  assert.equal(translatePackageObjectInSource(source, objects[2].objectId, 0, 0).nextSource, source);

  const nearZero = source.replace('(10 mm,20mm)', '(-0.0099999,1)');
  const tinyOrigin = translatePackageObjectInSource(nearZero, objects[2].objectId, .01, 0);
  assert.equal(tinyOrigin.nextSource, nearZero.replace('(-0.0099999,1)', '(0.0000001,1)'));
  assert.ok(translatePackageObjectInSource(tinyOrigin.nextSource, objects[2].objectId, .01, 0).ok);

  const magnified = nearZero.replace('scale=2', 'scale=100').replace('(-0.0099999,1)', '(0.01,0.01)')
    .replace('++(8mm, 2 cm)', '++(0.01,0.01)');
  const subtleMove = translatePackageObjectInSource(magnified, objects[2].objectId, .005, 0);
  assert.equal(subtleMove.nextSource, magnified.replace('(0.01,0.01)', '(0.015,0.01)'));
});

test('moving a relative line accepts the AK-F13_13 stroke style and refuses unknown transformation frames', () => {
  const source = fs.readFileSync(new URL(
    '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F13_13/figure.tex', import.meta.url,
  ), 'utf8');
  const object = parseScenePackageObjects(source).find(({ rawSnippet }) => rawSnippet.includes('(0.2500,7.9598)--++'));
  assert.ok(object);
  const moved = translatePackageObjectInSource(source, object.objectId, .5, 0);
  assert.equal(moved.ok, true);
  assert.equal(moved.nextSource, source.replace('(0.2500,7.9598)--++', '(0.75,7.9598)--++'));

  const path = '\\draw (1,1) -- +(2,0);';
  const base = '\\begin{tikzpicture}\n\\begin{scope}[scale=2]\n' + path + '\n\\end{scope}\n\\end{tikzpicture}';
  const refusals = [
    base.replace('scale=2', 'scale=0'),
    base.replace('scale=2', 'shift={(-.5,1)}'),
    base.replace('scale=2', 'unknown frame'),
    base.replace('scale=2', 'transform canvas={scale=2}'),
    base.replace('scale=2', 'x=2cm'),
    base.replace(path, '\\draw[unknown style] (1,1) -- +(2,0);'),
    base.replace(path, '\\ifnum0=1\n' + path + '\n\\fi'),
    '\\renewcommand{\\draw}[1]{}\n' + base,
    '\\tikzset{every path/.style={scale=2}}\n' + base,
    '\\tikzset{draw/.append style={scale=2}}\n' + base,
    base.replace(path, '\\draw (1cm,1) -- +(2,0);'),
  ];
  for (const candidate of refusals) {
    const [line] = parseScenePackageObjects(candidate).filter(({ props }) => props?.hasRelativeCoords);
    assert.ok(line, candidate);
    assert.equal(translatePackageObjectInSource(candidate, line.objectId, 1, 1).ok, false, candidate);
  }
});

test('a local node anchor changes one selected value among styled scientific labels', () => {
  const fixtures = [
    { folder: 'F9_7', line: 34, from: 'east', to: 'south east' },
    { folder: 'F10_1', line: 53, from: 'west', to: 'south west' },
  ];
  for (const { folder, line, from, to } of fixtures) {
    const source = fs.readFileSync(new URL(
      `../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/${folder}/figure.tex`, import.meta.url,
    ), 'utf8');
    const node = parseScenePackageObjects(source).find((object) => object.startLine === line && object.kind === 'clean-node');
    assert.ok(node);
    assert.equal(readPackageNodeAnchor(source, node)?.value, from);
    const patched = patchPackageObjectInSource(source, node.objectId, { nodeAnchor: to });
    const lines = source.split('\n');
    lines[line - 1] = lines[line - 1].replace(`anchor=${from}`, `anchor=${to}`);
    assert.equal(patched.nextSource, lines.join('\n'));
    assert.ok(patched.ok && patched.inversePatch);
    assert.equal(applyCheckedSourcePatch(patched.nextSource, patched.inversePatch).nextSource, source);
  }
});

test('a node anchor patch refuses an ambiguous key or inactive owner and preserves same-line neighbors and CRLF', () => {
  const build = (body: string) => MINIMAL_DOC.replace('\\end{tikzpicture}', `${body}\n\\end{tikzpicture}`).replace(/\n/g, '\r\n');
  const source = build('\\node[lab,anchor = west] at (0,0) {A}; \\node[tag,anchor=east] at (1,1) {B}; % keep');
  const nodes = parseScenePackageObjects(source).filter(({ kind }) => kind === 'clean-node');
  assert.equal(nodes.length, 2);
  const secondStart = source.indexOf('\\node[tag');
  assert.equal(readPackageNodeAnchor(source, nodes[0], secondStart), undefined);
  assert.equal(readPackageNodeAnchor(source, nodes[1], secondStart)?.value, 'east');
  assert.equal(patchPackageObjectInSource(source, nodes[1].objectId, { nodeAnchor: 'north' }).nextSource,
    source.replace('anchor=east', 'anchor=north'));
  assert.equal(patchPackageObjectInSource(source, nodes[0].objectId, { nodeAnchor: 'west, draw' }).ok, false);
  for (const inactive of [
    '\\node[anchor=east, anchor=west] at (0,0) {A};',
    '\\node[/tikz/anchor=east, anchor=west] at (0,0) {A};',
    '\\node[anchor=\\dynamic] at (0,0) {A};',
    '\\node[anchor=west,lab] at (0,0) {A};',
    '\\node[/other/.cd,anchor=west] at (0,0) {A};',
    '\\iffalse\n\\node[anchor=west] at (0,0) {A};\n\\fi',
    '\\def\\node#1{}\n\\node[anchor=west] at (0,0) {A};',
    '\\def\\path#1;{}\n\\node[anchor=west] at (0,0) {A};',
    '\\tikzset{anchor/.code={}}\n\\node[anchor=west] at (0,0) {A};',
  ]) {
    const original = build(inactive);
    const node = parseScenePackageObjects(original).find(({ kind }) => kind === 'clean-node');
    assert.ok(node);
    assert.equal(readPackageNodeAnchor(original, node), undefined);
    assert.equal(patchPackageObjectInSource(original, node.objectId, { nodeAnchor: 'north' }).ok, false);
  }
});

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

test('SC-DATA-006 keeps conditional occurrences distinct from a direct reference on the same line', () => {
  const source = [
    '\\begin{tikzpicture}',
    '\\begin{axis}',
    '  \\ifdefined\\UseOptional \\addplot table {shared.dat}; \\else \\addplot table {else.dat}; \\fi \\addplot table {shared.dat};',
    '  \\ifdefined\\UseOther % проверка CRLF',
    '    \\pgfplotstableread',
    '      {branch.dat}\\branchTable',
    '  \\fi',
    '  \\addplot table {direct.dat};',
    '\\end{axis}',
    '\\end{tikzpicture}',
  ].join('\r\n');
  const dependencies = inspectDataFileDependencies(source, ['shared.dat', 'branch.dat']);
  assert.deepEqual(dependencies.map(({ path, lineNumber, conditional, isRelativeSafe }) =>
    [path, lineNumber, conditional, isRelativeSafe]), [
    ['shared.dat', 3, true, true],
    ['else.dat', 3, true, true],
    ['shared.dat', 3, undefined, true],
    ['direct.dat', 8, undefined, true],
    ['branch.dat', 5, true, true],
  ]);
});

test('SC-DATA-006 recognizes all literal ifcase branches and document-level table reads', () => {
  const source = [
    '\\documentclass{article}',
    '\\ifdefined\\ifcase',
    '  \\pgfplotstableread{pre.dat}\\pre',
    '\\fi \\pgfplotstableread{pre.dat}\\pre',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '\\begin{axis}',
    '\\ifcase\\Curve',
    '  \\addplot table {zero.dat};',
    '\\or \\addplot table {one.dat};',
    '\\else \\addplot table {other.dat};',
    '\\fi \\addplot table {one.dat};',
    '\\end{axis}',
    '\\end{tikzpicture}',
    '% \\ifcase\\Ignored',
    '\\verb|\\iffalse|',
    '\\begin{verbatim}',
    '\\iftrue',
    '\\end{verbatim}',
    '\\newcommand{\\KeepToken}{\\iftrue}',
    '\\pgfplotstableread{direct.dat}\\direct',
    '\\iftrue',
    '  \\pgfplotstableread{between.dat}\\between',
    '\\fi',
    '\\begin{tikzpicture}\\end{tikzpicture}',
    '\\end{document}',
  ].join('\r\n');
  const dependencies = inspectDataFileDependencies(source);
  assert.deepEqual(dependencies.map(({ path, lineNumber, conditional }) => [path, lineNumber, conditional]), [
    ['zero.dat', 9, true],
    ['one.dat', 10, true],
    ['other.dat', 11, true],
    ['one.dat', 12, undefined],
    ['pre.dat', 3, true],
    ['pre.dat', 4, undefined],
    ['direct.dat', 21, undefined],
    ['between.dat', 23, true],
  ]);
});

test('SC-DATA-006 treats a digit immediately after a TeX conditional as an operand', () => {
  const source = String.raw`\begin{tikzpicture}
\begin{axis}
\ifnum0=1
  \addplot table {branch.dat};
  \addplot table {shared.dat};
\fi
\addplot table {shared.dat};
\end{axis}
\end{tikzpicture}`;
  assert.deepEqual(inspectDataFileDependencies(source).map(({ path, conditional }) => [path, conditional]), [
    ['branch.dat', true], ['shared.dat', true], ['shared.dat', undefined],
  ]);
});

test('SC-GEO-001 & SC-GEO-004: scanNamedPathsInSource, pgfplots-fillbetween, atomic rename, collision rejection, CRLF & inversePatch', () => {
  const docCrlf = [
    '\\documentclass[tikz]{standalone}',
    '\\usepackage{pgfplots}',
    '\\usepgfplotslibrary{fillbetween}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\begin{axis}[width=6cm, height=4cm]',
    '    \\addplot[name path=upperCurve, blue, domain=0:2] {x + 1}; % name path=ignoredInComment',
    '    \\addplot[name path global=lowerCurve, red, domain=0:2] {0.5*x};',
    '    \\addplot[blue!20, fill opacity=0.4, tzCustomKey=keepMe] fill between[of=upperCurve and lowerCurve, soft clip={domain=0:1.5}, every segment no 0/.style={fill=teal!20}];',
    '    % \\addplot[blue!10] fill between[of=upperCurve and ghost];',
    '  \\end{axis}',
    '  \\draw[name path=auxRay] (0,0) -- (2,1);',
    '  \\path[name path={bracedPath}] (0,1) -- (2,2);',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\r\n');

  const named = scanNamedPathsInSource(docCrlf);
  assert.deepEqual(
    named.map((n) => ({ name: n.name, kind: n.kind, isGlobal: n.isGlobal, lineNumber: n.lineNumber })),
    [
      { name: 'upperCurve', kind: 'addplot', isGlobal: false, lineNumber: 7 },
      { name: 'lowerCurve', kind: 'addplot', isGlobal: true, lineNumber: 8 },
      { name: 'auxRay', kind: 'draw', isGlobal: false, lineNumber: 12 },
      { name: 'bracedPath', kind: 'path', isGlobal: false, lineNumber: 13 },
    ]
  );

  // Parse fill between inside axis block
  const objs = parseScenePackageObjects(docCrlf);
  const fbObj = objs.find((o) => o.kind === 'pgfplots-fillbetween');
  assert.ok(fbObj, 'Must emit pgfplots-fillbetween object');
  assert.equal(fbObj.props?.ofA, 'upperCurve');
  assert.equal(fbObj.props?.ofB, 'lowerCurve');
  assert.equal(fbObj.props?.softClip, 'domain=0:1.5');
  assert.ok(fbObj.props?.style?.includes('tzCustomKey=keepMe'));

  // Atomic rename updates definition AND fill between ref, leaves comments and CRLF untouched
  const renamed = renameNamedPathAndFillBetweenRefs(docCrlf, 'upperCurve', 'topWave');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.renamedPathDefs, 1);
  assert.equal(renamed.renamedFillRefs, 1);
  assert.ok(renamed.nextSource.includes('name path=topWave'));
  assert.ok(renamed.nextSource.includes('of=topWave and lowerCurve'));
  assert.ok(renamed.nextSource.includes('% \\addplot[blue!10] fill between[of=upperCurve and ghost];'));
  assert.ok(!renamed.nextSource.replace(/\r\n/g, '').includes('\n'), 'CRLF must be preserved');

  // Exact Undo via inversePatch
  assert.ok(renamed.inversePatch);
  const undoneRename = applyCheckedSourcePatch(renamed.nextSource, renamed.inversePatch!);
  assert.equal(undoneRename.ok, true);
  assert.equal(undoneRename.nextSource, docCrlf);

  // Reject unsafe names, keyword `and`, and collisions
  assert.equal(renameNamedPathAndFillBetweenRefs(docCrlf, 'upperCurve', 'bad name').ok, false);
  assert.equal(renameNamedPathAndFillBetweenRefs(docCrlf, 'upperCurve', 'a,b').ok, false);
  assert.equal(renameNamedPathAndFillBetweenRefs(docCrlf, 'upperCurve', 'and').ok, false);
  assert.equal(renameNamedPathAndFillBetweenRefs(docCrlf, 'upperCurve', 'lowerCurve').ok, false);
  assert.equal(renameNamedPathAndFillBetweenRefs(docCrlf, 'missingPath', 'freshName').ok, false);
  assert.equal(renameNamedPathAndFillBetweenRefs(docCrlf, 'upperCurve', 'topWave', 'deadbeef').ok, false);

  // Patch ofA / ofB / softClip via patchPackageObjectInSource while keeping unknown pgfkeys
  const patchedFb = patchPackageObjectInSource(docCrlf, fbObj.objectId, {
    ofA: 'auxRay',
    ofB: 'bracedPath',
    softClip: 'domain=0.2:1.8',
  });
  assert.equal(patchedFb.ok, true);
  assert.ok(patchedFb.nextSource.includes('of=auxRay and bracedPath'));
  assert.ok(patchedFb.nextSource.includes('soft clip={domain=0.2:1.8}'));
  assert.ok(patchedFb.nextSource.includes('every segment no 0/.style={fill=teal!20}'));
  assert.ok(patchedFb.nextSource.includes('tzCustomKey=keepMe'));
  assert.ok(!patchedFb.nextSource.replace(/\r\n/g, '').includes('\n'), 'CRLF must be preserved');

  const undoneFb = applyCheckedSourcePatch(patchedFb.nextSource, patchedFb.inversePatch!);
  assert.equal(undoneFb.ok, true);
  assert.equal(undoneFb.nextSource, docCrlf);
});

test('SC-GEO-008: tikz-pic-angle parses angle & right angle and strictly preserves symbolic triple on patch', () => {
  const docLf = [
    '\\documentclass[tikz]{standalone}',
    '\\usetikzlibrary{angles,quotes}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\coordinate (A) at (2,0);',
    '  \\coordinate (B) at (0,0);',
    '  \\coordinate (C) at (1,1.7);',
    '  \\pic["$\\alpha$", draw=blue, angle radius=0.9cm, angle eccentricity=1.35, customKey=stay] {angle=A--B--C};',
    '  \\pic[draw, fill=gray!15] {right angle=A--B--C};',
    '  \\pic[draw] {malformed-not-an-angle};',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\n');

  const objs = parseScenePackageObjects(docLf);
  const angles = objs.filter((o) => o.kind === 'tikz-pic-angle');
  assert.equal(angles.length, 2, 'Malformed \\pic must be skipped');

  assert.equal(angles[0].props?.picKind, 'angle');
  assert.equal(angles[0].props?.vA, 'A');
  assert.equal(angles[0].props?.vB, 'B');
  assert.equal(angles[0].props?.vC, 'C');
  assert.equal(angles[0].props?.angleRadius, '0.9cm');
  assert.equal(angles[0].props?.angleEccentricity, '1.35');
  assert.equal(angles[0].props?.label, '$\\alpha$');

  assert.equal(angles[1].props?.picKind, 'right angle');

  const patched = patchPackageObjectInSource(docLf, angles[0].objectId, {
    angleRadius: '1.2cm',
    angleEccentricity: '1.5',
    strokeColor: 'red!80!black',
    fillColor: 'amber!20',
    angleQuoteLabel: '$\\theta_0$',
  });
  assert.equal(patched.ok, true);
  assert.ok(patched.nextSource.includes('{angle=A--B--C};'), 'Symbolic triple must never change');
  assert.ok(patched.nextSource.includes('angle radius=1.2cm'));
  assert.ok(patched.nextSource.includes('angle eccentricity=1.5'));
  assert.ok(patched.nextSource.includes('draw=red!80!black'));
  assert.ok(patched.nextSource.includes('fill=amber!20'));
  assert.ok(patched.nextSource.includes('"$\\theta_0$"'));
  assert.ok(patched.nextSource.includes('customKey=stay'), 'Unknown pgfkeys must stay untouched');

  // Exact Undo restoration
  const undone = applyCheckedSourcePatch(patched.nextSource, patched.inversePatch!);
  assert.equal(undone.ok, true);
  assert.equal(undone.nextSource, docLf);

  // Reject invalid dimension / quote injection
  assert.equal(patchPackageObjectInSource(docLf, angles[0].objectId, { angleRadius: '12px' }).ok, false);
  assert.equal(patchPackageObjectInSource(docLf, angles[0].objectId, { angleQuoteLabel: 'bad"quote' }).ok, false);
});

test('SV-005 exposes both multiline angles and edits only the chosen radius', () => {
  const source = fs.readFileSync(new URL(
    '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-005/figure.tex',
    import.meta.url
  ), 'utf8');
  const angles = parseScenePackageObjects(source).filter((object) => object.kind === 'tikz-pic-angle');
  assert.deepEqual(angles.map(({ startLine, endLine, props }) =>
    [startLine, endLine, props?.vA, props?.vB, props?.vC, props?.angleRadius]), [
    [48, 50, 'F1', 'O', 'S3', '1cm'],
    [53, 55, 'S1', 'O', 'F2', '1cm'],
  ]);
  const edited = patchPackageObjectInSource(source, angles[0].objectId, { angleRadius: '1.35cm' });
  assert.ok(edited.ok && edited.inversePatch);
  assert.equal(edited.nextSource, source.replace('angle radius = 1cm,', 'angle radius = 1.35cm,'));
  assert.equal(applyCheckedSourcePatch(edited.nextSource, edited.inversePatch).nextSource, source);
});

test('multiline angle commands preserve CRLF, comments, and adjacent commands', () => {
  const command = [
    '\\pic [draw, % размер, закрывающая скобка ]',
    '  angle radius = 1cm % комментарий, angle radius=9cm',
    '] {angle=A--O--B};',
  ].join('\r\n');
  const source = [
    '\\begin{tikzpicture}',
    `  \\draw (0,0) -- (1,1); ${command} \\draw (1,1) -- (2,1); % сосед`,
    '\\end{tikzpicture}',
    '',
  ].join('\r\n');
  const angle = parseScenePackageObjects(source).find((object) => object.kind === 'tikz-pic-angle');
  assert.ok(angle);
  assert.equal(angle.props?.angleRadius, '1cm');
  const changed = patchPackageObjectInSource(source, angle.objectId, { angleRadius: '2cm' });
  assert.ok(changed.ok);
  assert.equal(changed.nextSource, source.replace('radius = 1cm', 'radius = 2cm'));
  assert.equal(deletePackageObjectFromSource(source, angle.objectId).nextSource, source.replace(command, ''));
  assert.equal(translatePackageObjectInSource(source, angle.objectId, 1, 1).ok, false);

  const duplicate = source.replace('angle radius = 1cm %', 'angle radius = 1cm, angle radius=2cm %');
  assert.equal(patchPackageObjectInSource(duplicate, angle.objectId, { angleRadius: '3cm' }).ok, false);
  const absoluteAlias = duplicate.replace('angle radius=2cm', '/tikz/angle radius=2cm');
  assert.equal(patchPackageObjectInSource(absoluteAlias, angle.objectId, { angleRadius: '3cm' }).ok, false);
  const quotes = source.replace('draw, %', 'draw, "$a$", "$b$", %');
  const relabelled = patchPackageObjectInSource(quotes, angle.objectId, { angleQuoteLabel: '$c$' });
  assert.ok(relabelled.ok);
  assert.equal(relabelled.nextSource, quotes.replace('"$a$"', '"$c$"'));
});

test('multiline angles in skipped pictures or after local redefinition stay out of the Inspector', () => {
  const command = '\\pic [draw,\n  angle radius=1cm] {angle=A--O--B};';
  const picture = `\\begin{tikzpicture}\n${command}\n\\end{tikzpicture}\n`;
  const inactive = [
    `\\iffalse\n${picture}\\fi\n${picture}`,
    `\\begin{comment}\nAn inline \\end{comment} mention.\n\\end{comment}\t\n${picture}\\end{comment} \n${picture}`,
    `\\begin{document}\n${picture}\\end{document}\n${picture}`,
    `\\begin{tikzpicture}\n\\def\\pic[#1]#2;{}\n${command}\n\\end{tikzpicture}\n${picture}`,
    `\\begin{tikzpicture}\n\\iftrue\n\\def\\pic[#1]#2;{}\n\\fi\n${command}\n\\end{tikzpicture}`,
  ];
  assert.deepEqual(inactive.map((source) => parseScenePackageObjects(source)
    .filter((object) => object.kind === 'tikz-pic-angle').length), [1, 1, 1, 0, 0]);
});

test('SC-PATH-009: parseArrowTipGeometry and patchArrowTipGeometryInSource validate dims and preserve coords', () => {
  const docCrlf = [
    '\\begin{tikzpicture}',
    '  \\draw[-{Stealth[length=4pt,width=2.5pt,open]}, thick] (1.0cm,2.0cm) -- (3.5cm,4.0cm); % keep',
    '  \\draw[->, blue] (0,0) -- (2,1);',
    '  \\draw[{Latex}-{Latex}, semithick] (0,1) -- (3,1);',
    '  % \\draw[-{Stealth[length=5pt,width=3pt]}] (0,0) -- (1,1);',
    '\\end{tikzpicture}',
  ].join('\r\n');

  const lines = docCrlf.split('\r\n');
  const p2 = parseArrowTipGeometry(lines[1]);
  assert.ok(p2);
  assert.equal(p2.tip, 'Stealth');
  assert.equal(p2.direction, 'end');
  assert.equal(p2.length, '4pt');
  assert.equal(p2.width, '2.5pt');
  assert.equal(p2.isParameterized, true);

  const p3 = parseArrowTipGeometry(lines[2]);
  assert.ok(p3);
  assert.equal(p3.tip, '->');
  assert.equal(p3.isParameterized, false);

  assert.equal(parseArrowTipGeometry(lines[4]), null, 'Commented arrows must be ignored');

  // Patch parameterized tip keeping `open`, coordinates, comment, and CRLF intact
  const patched = patchArrowTipGeometryInSource(docCrlf, 2, 'Latex', '6.5pt', '3.2pt');
  assert.equal(patched.ok, true);
  assert.ok(
    patched.nextSource.includes('\\draw[-{Latex[length=6.5pt,width=3.2pt,open]}, thick] (1.0cm,2.0cm) -- (3.5cm,4.0cm); % keep')
  );
  assert.ok(!patched.nextSource.replace(/\r\n/g, '').includes('\n'));
  const undone = applyCheckedSourcePatch(patched.nextSource, patched.inversePatch!);
  assert.equal(undone.ok, true);
  assert.equal(undone.nextSource, docCrlf);

  // Bare tip refused unless upgradeBareTip is explicitly true
  assert.equal(patchArrowTipGeometryInSource(docCrlf, 3, 'Stealth', '3mm', '2mm').ok, false);
  const upgraded = patchArrowTipGeometryInSource(docCrlf, 3, 'Stealth', '3mm', '2mm', undefined, {
    upgradeBareTip: true,
  });
  assert.equal(upgraded.ok, true);
  assert.ok(upgraded.nextSource.includes('\\draw[-{Stealth[length=3mm,width=2mm]}, blue] (0,0) -- (2,1);'));

  // Reject invalid dimension units / zero / stale digest
  assert.equal(patchArrowTipGeometryInSource(docCrlf, 2, 'Stealth', '4px', '2pt').ok, false);
  assert.equal(patchArrowTipGeometryInSource(docCrlf, 2, 'Stealth', '0pt', '2pt').ok, false);
  assert.equal(patchArrowTipGeometryInSource(docCrlf, 2, 'Stealth', '4pt', '-1pt').ok, false);
  assert.equal(patchArrowTipGeometryInSource(docCrlf, 2, 'Stealth', '4pt', '2pt', 'deadbeef').ok, false);
});

test('Review regressions: option/comment injection guards, arrows.meta delimiters, verbatim masking & top-level of=', () => {
  // 1. Delimiter boundaries for arrows.meta tips (do not match inside style names)
  const styleArrow = '\\draw[->, foo-Latex] (0,0) -- (1,0);';
  const parsedStyleArrow = parseArrowTipGeometry(styleArrow);
  assert.ok(parsedStyleArrow);
  assert.equal(parsedStyleArrow.tip, '->');
  assert.equal(parsedStyleArrow.rawTipSpec, '->');

  const styleArrow2 = '\\draw[my-Latex-style, ->] (0,0) -- (1,0);';
  const parsedStyleArrow2 = parseArrowTipGeometry(styleArrow2);
  assert.ok(parsedStyleArrow2);
  assert.equal(parsedStyleArrow2.tip, '->');

  assert.equal(parseArrowTipGeometry('\\draw[Stealth[length=4pt]->] (0,0) -- (1,0);'), null);

  // 2. \verb and verbatim masking in scanNamedPathsInSource & renameNamedPathAndFillBetweenRefs
  const verbDoc = [
    '\\begin{axis}',
    '  \\verb|\\draw[name path=curveAlpha] (0,0);|',
    '  \\begin{verbatim}',
    '    \\addplot[name path=curveAlpha] {x};',
    '    \\addplot fill between[of=curveAlpha and curveBeta];',
    '  \\end{verbatim}',
    '  \\addplot[name path=curveAlpha] {x};',
    '  \\addplot[name path=curveBeta] {x^2};',
    '  \\addplot[every segment/.style={foo="bar, of=curveAlpha and curveBeta"}, of=curveAlpha and curveBeta] fill between[every s/.style={a="of=curveAlpha and curveBeta"}, of=curveAlpha and curveBeta];',
    '\\end{axis}',
  ].join('\n');
  const named = scanNamedPathsInSource(verbDoc);
  assert.equal(named.filter((n) => n.name === 'curveAlpha').length, 1);
  const ren = renameNamedPathAndFillBetweenRefs(verbDoc, 'curveAlpha', 'curveGamma');
  assert.equal(ren.ok, true);
  assert.equal(ren.renamedPathDefs, 1);
  assert.equal(ren.renamedFillRefs, 1);
  assert.ok(ren.nextSource.includes('\\verb|\\draw[name path=curveAlpha] (0,0);|'));
  assert.ok(ren.nextSource.includes('every s/.style={a="of=curveAlpha and curveBeta"}'));
  assert.ok(ren.nextSource.includes(', of=curveGamma and curveBeta]'));

  // 3. Balanced delimiter & comment injection guards on softClip, strokeColor, fillColor, angleQuoteLabel
  const fbDoc = [
    '\\begin{tikzpicture}',
    '  \\begin{axis}',
    '    \\addplot[name path=A] {x};',
    '    \\addplot[name path=B] {x^2};',
    '    \\addplot[blue!10] fill between[of=A and B, soft clip={domain=0:1}];',
    '  \\end{axis}',
    '  \\pic["$\\alpha$", draw=blue, angle radius=0.8cm] {angle=A--B--C};',
    '\\end{tikzpicture}',
  ].join('\n');
  const objs = parseScenePackageObjects(fbDoc);
  const fbObj = objs.find((o) => o.kind === 'pgfplots-fillbetween')!;
  const picObj = objs.find((o) => o.kind === 'tikz-pic-angle')!;
  assert.equal(patchPackageObjectInSource(fbDoc, fbObj.objectId, { softClip: 'domain=0:1}, foo=bar' }).ok, false);
  assert.equal(patchPackageObjectInSource(fbDoc, fbObj.objectId, { softClip: 'domain=0:1 % evil' }).ok, false);
  const safeMultiGroup = patchPackageObjectInSource(fbDoc, fbObj.objectId, { softClip: '{a}, {b}' });
  assert.equal(safeMultiGroup.ok, true);
  assert.ok(safeMultiGroup.nextSource.includes('soft clip={{a}, {b}}'));
  assert.equal(patchPackageObjectInSource(fbDoc, picObj.objectId, { angleQuoteLabel: 'bad]break' }).ok, false);
  assert.equal(patchPackageObjectInSource(fbDoc, picObj.objectId, { angleQuoteLabel: 'bad % comment' }).ok, false);
  assert.equal(patchPackageObjectInSource(fbDoc, picObj.objectId, { strokeColor: 'blue%comment' }).ok, false);
  assert.equal(patchPackageObjectInSource(fbDoc, picObj.objectId, { fillColor: 'red%comment' }).ok, false);
});

test('SV-010 exposes the intersection inside axis and edits only its linked label placement', () => {
  const source = fs.readFileSync(new URL(
    '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-010/figure.tex',
    import.meta.url
  ), 'utf8');
  for (const text of [source, source.replaceAll('\n', '\r\n')]) {
    const objects = parseScenePackageObjects(text);
    const axis = objects.find((object) => object.kind === 'pgfplots-axis');
    const intersection = objects.find((object) => object.kind === 'tikz-intersections');
    assert.ok(axis && intersection);
    assert.equal(intersection.sourceOnly, true);
    assert.deepEqual([axis.startLine, intersection.startLine, intersection.endLine], [50, 67, 68]);
    assert.equal(buildFigureStructureTree(text, [], objects).find(({ id }) =>
      id === intersection.objectId)?.titleRu, 'Пересечение curve∩xaxis');
    const props = intersection.props;
    assert.deepEqual([props?.ofA, props?.ofB, props?.byNames, props?.intersectionLabel?.value],
      ['curve', 'xaxis', 'c', 'below right']);
    const edited = patchPackageObjectInSource(text, intersection.objectId, { intersectionLabelPosition: 'above right' });
    assert.ok(edited.ok && edited.inversePatch);
    assert.equal(edited.nextSource, text.replace('node[below right] at (c)', 'node[above right] at (c)'));
    assert.equal(edited.inversePatch.expectedText, 'above right');
    assert.equal(applyCheckedSourcePatch(edited.nextSource, edited.inversePatch).nextSource, text);
    const schematic = compileTikzSceneToPostScript(text, { minXCm: 0, minYCm: 0, maxXCm: 10, maxYCm: 10 });
    assert.ok(schematic.hitboxes.some(({ objectId }) => objectId === axis.objectId));
    assert.ok(!schematic.hitboxes.some(({ objectId }) => objectId === intersection.objectId));
  }
});

test('Series edits keep the selected addplot when another starts on the same line', () => {
  const source = [
    '\\begin{tikzpicture}',
    '\\begin{axis}',
    '  \\addplot[samples=10] {x}; \\addplot+[',
    '    domain=0:2, samples=20,',
    '    color=blue',
    '  ] {sin(x)}; \\addplot3[samples=30] {x^2}; % соседние команды',
    '\\end{axis}',
    '\\end{tikzpicture}',
  ].join('\r\n').replace('domain=0:2, samples=20,\r\n', 'domain=0:2, samples=20,\n');
  const axis = parseScenePackageObjects(source).find(({ kind }) => kind === 'pgfplots-axis');
  assert.ok(axis);
  const series = scanAxisSeriesLiterals(source, axis.objectId);
  assert.deepEqual(series.map(({ samples }) => samples), ['10', '20', '30']);
  const result = patchAxisSeriesLiteralInSource(source, axis.objectId, series[1].seriesIndex, { samples: '25' });
  assert.ok(result.ok && result.inversePatch);
  assert.equal(result.nextSource, source.replace('samples=20', 'samples=25'));
  assert.equal(applyCheckedSourcePatch(result.nextSource, result.inversePatch).nextSource, source);
  assert.equal(patchAxisSeriesLiteralInSource(result.nextSource, axis.objectId, series[1].seriesIndex,
    { samples: '26' }, result.beforeDigest).ok, false);
});

test('Series resolves only active plots and preserves comments at exact PGF key values', () => {
  const first = '\\addplot[/pgfplots/samples=10 % измеренная сетка\n, domain=0:2] {x};';
  const hidden = [
    '\\iffalse \\addplot[samples=20] {x^2}; \\fi',
    '\\def\\Later{\\addplot[samples=20] {x^2};}',
    '\\verb|\\addplot[samples=20] {x^2};|',
    '\\foreach \\n in {1,2} {\\addplot[samples=20] {x^2};}',
  ];
  for (const fragment of hidden) {
    const source = `\\begin{tikzpicture}\n\\begin{axis}\n${first} ${fragment}\n\\end{axis}\n\\end{tikzpicture}\n`;
    const axis = parseScenePackageObjects(source).find(({ kind }) => kind === 'pgfplots-axis');
    assert.ok(axis);
    assert.deepEqual(scanAxisSeriesLiterals(source, axis.objectId).map(({ samples }) => samples), ['10']);
    const edited = patchAxisSeriesLiteralInSource(source, axis.objectId, 0, { samples: '25' });
    assert.ok(edited.ok);
    assert.equal(edited.nextSource, source.replace('samples=10', 'samples=25'));
    assert.equal(patchAxisSeriesLiteralInSource(source, axis.objectId, 1, { samples: '25' }).ok, false);
    const duplicate = source.replace('/pgfplots/samples=10', 'samples=8, /pgfplots/samples=10');
    assert.equal(patchAxisSeriesLiteralInSource(duplicate, axis.objectId, 0, { samples: '25' }).ok, false);
  }

  const axisSource = (body: string) => `\\begin{tikzpicture}\n\\begin{axis}\n${body}\n\\end{axis}\n\\end{tikzpicture}\n`;
  const source = axisSource(first + '\n\\iffalse\n\\addplot[samples=20]\n\\fi\n\\addplot[samples=30] {x^2};');
  const axis = parseScenePackageObjects(source).find(({ kind }) => kind === 'pgfplots-axis');
  assert.ok(axis);
  const series = scanAxisSeriesLiterals(source, axis.objectId);
  assert.deepEqual(series.map(({ samples }) => samples), ['10', '30']);
  const edited = patchAxisSeriesLiteralInSource(source, axis.objectId, series[1].seriesIndex, { samples: '35' });
  assert.equal(edited.nextSource, source.replace('samples=30', 'samples=35'));
  const unusable = [
    axisSource('\\def\\addplot#1;{}\n\\addplot[samples=30] {x^2};'),
    axisSource('\\addplot33[samples=30] {x^2};'),
  ];
  assert.deepEqual(unusable.map((text) => scanAxisSeriesLiterals(text, axis.objectId)), [[], []]);
});

test('SV-011 changes the marker radius without detaching it from the computed intersection', () => {
  const source = fs.readFileSync(new URL(
    '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-011/figure.tex',
    import.meta.url
  ), 'utf8');
  for (const text of [source, source.replaceAll('\n', '\r\n')]) {
    const intersection = parseScenePackageObjects(text).find(({ kind }) => kind === 'tikz-intersections');
    assert.ok(intersection?.sourceOnly);
    const marker = intersection.props?.intersectionMarker;
    assert.ok(marker);
    assert.deepEqual([marker.value, marker.point, marker.anchor], ['2pt', 'op1', 'intersection-1']);
    const edited = patchPackageObjectInSource(text, intersection.objectId, { intersectionMarkerRadius: '3pt' });
    assert.ok(edited.ok && edited.inversePatch);
    assert.equal(edited.nextSource, text.replace('circle (2pt)', 'circle (3pt)'));
    assert.equal(edited.inversePatch.expectedText, '3pt');
    assert.equal(applyCheckedSourcePatch(edited.nextSource, edited.inversePatch).nextSource, text);
    for (const radius of ['0pt', '-2pt', '2px']) {
      assert.equal(patchPackageObjectInSource(text, intersection.objectId, { intersectionMarkerRadius: radius }).ok, false);
    }
  }
});

test('axis intersection marker edits require one producer, alias, and direct literal circle', () => {
  const producer = '\\path [name intersections={of=A and B}];';
  const alias = '\\coordinate (op1) at (intersection-1);';
  const marker = '\\fill [red] (op1) circle (2pt);';
  const wrapped = (body: string) => '\\begin{tikzpicture}\n\\begin{axis}\n' +
    body + '\n\\end{axis}\n\\end{tikzpicture}\n';
  const readMarker = (body: string) => parseScenePackageObjects(wrapped(body))
    .find(({ kind }) => kind === 'tikz-intersections')?.props?.intersectionMarker;
  assert.equal(readMarker([producer, alias, marker].join('\n'))?.value, '2pt');
  const ambiguous = [
    [producer, producer, alias, marker],
    [producer, alias, '\\coordinate (op1) at (origin);', marker],
    [producer, alias, '\\coordinate (intersection-1) at (origin);', marker],
    [producer, alias, marker, marker],
    [producer, alias, marker, marker.replace('2pt', '\\Radius')],
    [producer, alias, marker, '\\fill[red] (op1) circle[radius=1pt];'],
    [producer, alias, '\\iffalse', marker, '\\fi'],
    [producer, alias, marker.replace('2pt', '\\Radius')],
    [producer, alias, '\\def\\fill#1;{}', marker],
    [producer, alias, '\\node[alias=op1] at (0,0) {};', marker],
    [producer, alias, '\\node[label={[red]left:A}] (op1) at (0,0) {};', marker],
    [producer, alias, '\\draw (0,0) node[label={[red]left:A}] (op1) {};', marker],
    [producer, alias, '\\def\\path#1;{}', marker],
    [producer, alias, marker.replace('[red]', '[red,name prefix=other]')],
  ];
  assert.deepEqual(ambiguous.map((statements) => readMarker(statements.join('\n'))),
    ambiguous.map(() => undefined));
});

test('SV-011 updates only the parent formula input and retains the marker dependency', () => {
  const source = fs.readFileSync(new URL(
    '../../../../roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-011/figure.tex',
    import.meta.url,
  ), 'utf8').replace(/\r?\n/g, '\r\n');
  const read = (text: string) => parseScenePackageObjects(text).find(({ kind }) => kind === 'tikz-intersections');
  const intersection = read(source);
  assert.ok(intersection);
  const literal = intersection.props?.intersectionInput;
  assert.ok(literal);
  assert.equal(literal.path, 'line1');
  assert.equal(source.slice(literal.start, literal.start + 5), '30.64');
  const digest = computeSourceDigest(source);
  const patch = patchAffineIntersectionInputInSource(source, intersection.objectId, '30.64', '31.64', digest);
  assert.ok(patch.ok && patch.inversePatch);
  assert.equal(patch.nextSource, source.replace('(30.64-4.44*x)', '(31.64-4.44*x)'));
  assert.equal(read(patch.nextSource)?.props?.intersectionInput?.value, '31.64');
  assert.deepEqual(read(patch.nextSource)?.props?.intersectionMarker, intersection.props?.intersectionMarker);
  assert.equal(applyCheckedSourcePatch(patch.nextSource, patch.inversePatch).nextSource, source);
  for (const value of ['0', '20000', '31.64+1', '03', '\\macro']) {
    const refused = patchAffineIntersectionInputInSource(source, intersection.objectId, '30.64', value, digest);
    assert.equal(refused.ok, false, value);
    assert.equal(refused.nextSource, source);
  }
  assert.equal(patchAffineIntersectionInputInSource(source + '% изменилось', intersection.objectId, '30.64', '31.64', digest).ok, false);
  for (const ambiguous of [
    source.replace('name path=S', 'name path=line1'),
    source.replace('(30.64-4.44*x)', '(30.64-4.44*x^2)'),
    source.replace('domain=2.5:6.5', 'domain=5:6.5'),
    source.replace('name path=line1,dashed', 'name path=line1,dashed,author style'),
    source.replace('clip=false', 'xmode=log,clip=false'),
    source.replace('clip=false', 'every axis plot no 3/.append style={name path=line1},clip=false')
      .replace('    \\path [name intersections', '    \\addplot[black,domain=2:6] {2.5};\r\n    \\path [name intersections'),
    source.replace('    \\path [name intersections', '    \\draw[name path=\\authorPath] (2,2)--(6,2);\r\n    \\path [name intersections'),
    source.replace('    \\fill [red]', '    \\authorMarker\r\n    \\fill [red]'),
  ]) {
    assert.equal(read(ambiguous)?.props?.intersectionInput, undefined);
  }
  const sameLine = source.replace(/;\r\n\s+(?=\\(?:addplot\[blue|path \[name intersections))/g, '; ');
  const sameIntersection = read(sameLine);
  assert.ok(sameIntersection);
  const shorter = patchAffineIntersectionInputInSource(sameLine, sameIntersection.objectId, '30.64', '31.7', computeSourceDigest(sameLine));
  assert.ok(shorter.ok);
  assert.equal(shorter.nextSource, sameLine.replace('30.64', '31.7'));
});

test('axis intersections require a direct unambiguous key and matching label point', () => {
  const path = '\\path [name intersections={of=curve and xaxis, by=c}]\n' +
    '  node[below right] at (c) {$R_0$};';
  const wrapped = (body: string) => '\\begin{tikzpicture}\n\\begin{axis}\n' +
    body + '\n\\end{axis}\n\\end{tikzpicture}\n';
  const intersections = (source: string) => parseScenePackageObjects(source)
    .filter(({ kind }) => kind === 'tikz-intersections');

  assert.equal(intersections(wrapped(path)).length, 1);
  assert.equal(intersections(wrapped(path.replace('by=c', 'by=c, by=d'))).length, 0);
  assert.equal(intersections(wrapped(path.replace('name intersections=', 'style/.style={name intersections=')
    .replace('by=c}]', 'by=c}}]'))).length, 0);
  assert.equal(intersections(wrapped(path.replace('by=c}]', 'by=c}, /tikz/name intersections={of=a and b}]'))).length, 0);
  assert.equal(intersections(wrapped('\\iffalse\n' + path + '\n\\fi')).length, 0);
  assert.equal(intersections('\\end{document}\n' + wrapped(path)).length, 0);
  assert.equal(intersections('\\endinput\n' + wrapped(path)).length, 0);
  assert.equal(intersections('\\begin{document}\n\\iftrue\n\\end{document}\n\\fi\n' + wrapped(path)).length, 0);

  const unrelated = wrapped(path.replace('at (c)', 'at (other)'));
  const [unbound] = intersections(unrelated);
  assert.ok(unbound);
  assert.equal(unbound.props?.intersectionLabel, undefined);
  assert.equal(patchPackageObjectInSource(unrelated, unbound.objectId, { intersectionLabelPosition: 'above right' }).ok, false);
  assert.equal(patchPackageObjectInSource(unrelated, unbound.objectId, { byNames: 'other' }).ok, false);
  assert.equal(deletePackageObjectFromSource(unrelated, unbound.objectId).ok, false);
});

test('Wave 2A: SC-GEO-002 intersections, SC-GEO-005 split/segment, SC-GEO-009 dimline, SC-PATH-004/006/009, SC-PLOT-006, SC-MATH-002/003/004', () => {
  const docCrlf = [
    '\\documentclass[tikz]{standalone}',
    '\\usepackage{pgfplots}',
    '\\usepgfplotslibrary{fillbetween}',
    '\\usepackage{tikz-dimline}',
    '\\usetikzlibrary{intersections,arrows.meta}',
    '\\pgfmathdeclarefunction{gauss}{3}{\\pgfmathparse{1/(#3*sqrt(2*pi))*exp(-((#1-#2)^2)/(2*#3^2))}}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\begin{axis}[width=6cm, height=4cm]',
    '    \\addplot[name path=fA, blue, domain=0:4, samples=25] {gauss(x, 2, 0.5)};',
    '    \\addplot[name path=fB, red, domain=0:4] {gauss(x, x+1, 0.8)};',
    '    \\addplot[teal!20] fill between[of=fA and fB, split, every segment no 0/.style={fill=blue!15}];',
    '  \\end{axis}',
    '  \\begin{scope}[shift={(1cm,0.5cm)}, scale=1.2]',
    '    \\draw[-{Stealth[length=4pt,width=2.5pt]}, thick] (0,0) -- ++(2,0);',
    '    \\path[name intersections={of=fA and fB, by={P, Q}, name=ix}];',
    '    \\dimline[extension start length=0.3cm, extension end length=0.3cm]{(0,1)}{(2,1)}{$L_0$};',
    '    \\foreach \\k in {0,2,...,10} { \\draw (\\k,0) -- (\\k,0.1); }',
    '    \\foreach \\i in {1,...,3} { \\foreach \\j in {1,...,2} { \\node at (\\i,\\j) {}; } }',
    '  \\end{scope}',
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\r\n');

  const objs = parseScenePackageObjects(docCrlf);

  // SC-GEO-005: split & every segment no 0/.style
  const fb = objs.find((o) => o.kind === 'pgfplots-fillbetween')!;
  assert.ok(fb);
  assert.equal(fb.props?.split, true);
  assert.equal(fb.props?.segmentStyle, 'fill=blue!15');
  const fbPatched = patchPackageObjectInSource(docCrlf, fb.objectId, {
    split: false,
    segmentStyle: 'fill=amber!25',
  });
  assert.equal(fbPatched.ok, true);
  assert.ok(!fbPatched.nextSource.includes('split,'));
  assert.ok(fbPatched.nextSource.includes('every segment no 0/.style={fill=amber!25}'));
  assert.equal(applyCheckedSourcePatch(fbPatched.nextSource, fbPatched.inversePatch!).nextSource, docCrlf);

  // SC-GEO-002: name intersections + atomic rename
  const ix = objs.find((o) => o.kind === 'tikz-intersections')!;
  assert.ok(ix);
  assert.equal(ix.props?.ofA, 'fA');
  assert.equal(ix.props?.ofB, 'fB');
  assert.equal(ix.props?.byNames, 'P, Q');
  assert.equal(ix.props?.intersectionPrefix, 'ix');
  assert.ok(ix.props?.enclosingScopeTransform?.includes('shift='));
  const ixRen = renameNamedPathAndFillBetweenRefs(docCrlf, 'fA', 'topCurve');
  assert.equal(ixRen.ok, true);
  assert.equal(ixRen.renamedPathDefs, 1);
  assert.equal(ixRen.renamedFillRefs, 2); // fill between + name intersections
  assert.ok(ixRen.nextSource.includes('name intersections={of=topCurve and fB'));
  assert.equal(applyCheckedSourcePatch(ixRen.nextSource, ixRen.inversePatch!).nextSource, docCrlf);

  // SC-GEO-009: tikz-dimline
  const dm = objs.find((o) => o.kind === 'tikz-dimline')!;
  assert.ok(dm);
  assert.equal(dm.props?.dimLabel, '$L_0$');
  assert.equal(dm.props?.dimExtensionStart, '0.3cm');
  const dmPatch = patchPackageObjectInSource(docCrlf, dm.objectId, {
    dimLabel: '$2.0\\,\\mathrm{cm}$',
    dimExtensionStart: '0.5cm',
  });
  assert.equal(dmPatch.ok, true);
  assert.ok(dmPatch.nextSource.includes('{$2.0\\,\\mathrm{cm}$}'));
  assert.ok(dmPatch.nextSource.includes('extension start length=0.5cm'));
  assert.equal(applyCheckedSourcePatch(dmPatch.nextSource, dmPatch.inversePatch!).nextSource, docCrlf);

  // SC-PATH-004 / 006 / 009: relative coords preserved, scope tracked, arrow patched in place
  const arr = objs.find((o) => o.kind === 'clean-arrow')!;
  assert.ok(arr);
  assert.equal(arr.props?.hasRelativeCoords, true);
  assert.equal(arr.props?.arrowTip, 'Stealth');
  assert.equal(arr.props?.arrowLength, '4pt');
  assert.ok(arr.props?.enclosingScopeTransform?.includes('scale=1.2'));
  assert.equal(translatePackageObjectInSource(docCrlf, arr.objectId, 1, 1).ok, false);
  const arrPatch = patchPackageObjectInSource(docCrlf, arr.objectId, {
    arrowTip: 'Latex',
    arrowLength: '6pt',
    arrowWidth: '3pt',
  });
  assert.equal(arrPatch.ok, true);
  assert.ok(arrPatch.nextSource.includes('++(2,0);'), 'Relative ++ coordinate must stay untouched');
  assert.ok(arrPatch.nextSource.includes('{Latex[length=6pt,width=3pt]}'));
  assert.equal(applyCheckedSourcePatch(arrPatch.nextSource, arrPatch.inversePatch!).nextSource, docCrlf);

  // SC-PLOT-006: \addplot series literals without altering math formula
  const axisObj = objs.find((o) => o.kind === 'pgfplots-axis')!;
  const serList = scanAxisSeriesLiterals(docCrlf, axisObj.objectId);
  assert.equal(serList.length, 2);
  assert.equal(serList[0].samples, '25');
  assert.equal(serList[0].color, 'blue');
  const serPatch = patchAxisSeriesLiteralInSource(docCrlf, axisObj.objectId, 0, {
    samples: '60',
    mark: '*',
    lineWidth: '1.2pt',
  });
  assert.equal(serPatch.ok, true);
  assert.ok(serPatch.nextSource.includes('samples=60'));
  assert.ok(serPatch.nextSource.includes('mark=*'));
  assert.ok(serPatch.nextSource.includes('line width=1.2pt'));
  assert.ok(serPatch.nextSource.includes('{gauss(x, 2, 0.5)};'), 'Formula must never change');
  assert.equal(applyCheckedSourcePatch(serPatch.nextSource, serPatch.inversePatch!).nextSource, docCrlf);

  // SC-MATH-002 / 003: \pgfmathdeclarefunction arity & literal-only patching
  const fns = scanDeclaredPgfMathFunctions(docCrlf);
  assert.equal(fns.length, 1);
  assert.equal(fns[0].name, 'gauss');
  assert.equal(fns[0].arity, 3);
  const calls = scanDeclaredFunctionCalls(docCrlf, 'gauss', 3);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].args[0].isNumericLiteral, false); // x -> OPAQUE
  assert.equal(calls[0].args[1].isNumericLiteral, true); // 2 -> literal
  assert.equal(patchDeclaredFunctionCallLiteralArgInSource(docCrlf, 'gauss', 0, 0, '1.5').ok, false);
  const fnPatch = patchDeclaredFunctionCallLiteralArgInSource(docCrlf, 'gauss', 0, 1, '2.5');
  assert.equal(fnPatch.ok, true);
  assert.ok(fnPatch.nextSource.includes('gauss(x, 2.5, 0.5)'));
  assert.equal(applyCheckedSourcePatch(fnPatch.nextSource, fnPatch.inversePatch!).nextSource, docCrlf);

  // SC-MATH-004 / 005: simple \foreach bounds edited without unrolling, nested untouched
  const loops = scanSimpleForeachLoops(docCrlf);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].variable, '\\k');
  assert.equal(loops[0].start, '0');
  assert.equal(loops[0].next, '2');
  assert.equal(loops[0].end, '10');
  const fePatch = patchSimpleForeachBoundsInSource(docCrlf, loops[0].lineNumber, '0', '2', '12');
  assert.equal(fePatch.ok, true);
  assert.ok(fePatch.nextSource.includes('\\foreach \\k in {0,2,...,12}'));
  assert.equal(applyCheckedSourcePatch(fePatch.nextSource, fePatch.inversePatch!).nextSource, docCrlf);
});

test('PGFPlots axis preserves true width/height (>8.2/4.8cm) and supports exact Undo round-trip', () => {
  const surfDoc = [
    '\\documentclass[border=5mm]{standalone}',
    '\\usepackage{pgfplots}',
    '\\begin{document}',
    '\\begin{tikzpicture}[>=Stealth]',
    '\\begin{axis}[width=10cm,height=6cm,grid=major,view={45}{30}]',
    '\\addplot3[surf,domain=-2:2]{exp(-x^2-y^2)};',
    '\\end{axis}',
    '\\end{tikzpicture}',
    '\\end{document}',
  ].join('\n');
  const objs = parseScenePackageObjects(surfDoc);
  const ax = objs.find((o) => o.kind === 'pgfplots-axis')!;
  assert.equal(ax.axisWidthCm, 10);
  assert.equal(ax.axisHeightCm, 6);
  // Schematic box remains clamped safely inside stage bounds
  assert.ok(ax.x2Cm - ax.x1Cm <= 8.21);
  assert.ok(ax.y2Cm - ax.y1Cm <= 4.81);

  const patched = patchPackageObjectInSource(surfDoc, ax.objectId, { widthCm: 11, heightCm: 7 });
  assert.equal(patched.ok, true);
  assert.ok(patched.nextSource.includes('width=11.00cm'));
  assert.ok(patched.nextSource.includes('height=7.00cm'));
  const axAfter = parseScenePackageObjects(patched.nextSource).find((o) => o.kind === 'pgfplots-axis')!;
  assert.equal(axAfter.axisWidthCm, 11);
  assert.equal(axAfter.axisHeightCm, 7);

  const undone = applyCheckedSourcePatch(patched.nextSource, patched.inversePatch!);
  assert.equal(undone.ok, true);
  assert.equal(undone.nextSource, surfDoc);
  const axUndone = parseScenePackageObjects(undone.nextSource).find((o) => o.kind === 'pgfplots-axis')!;
  assert.equal(axUndone.axisWidthCm, 10);
  assert.equal(axUndone.axisHeightCm, 6);

  // Single-line axis + line width= inside tick style must not confuse width= or drop the patch
  const singleLineDoc = [
    '\\begin{tikzpicture}',
    '\\begin{axis}[tick style={line width=1pt},width=10cm,height=6cm]\\addplot{x};\\end{axis}',
    '\\end{tikzpicture}',
  ].join('\n');
  const singleAx = parseScenePackageObjects(singleLineDoc).find((o) => o.kind === 'pgfplots-axis')!;
  assert.equal(singleAx.axisWidthCm, 10);
  assert.equal(singleAx.axisHeightCm, 6);
  const singlePatched = patchPackageObjectInSource(singleLineDoc, singleAx.objectId, {
    widthCm: 12,
    heightCm: 5,
  });
  assert.equal(singlePatched.ok, true);
  assert.ok(singlePatched.nextSource.includes('line width=1pt'), 'Must preserve line width=1pt');
  assert.ok(singlePatched.nextSource.includes('width=12.00cm'));
  assert.ok(singlePatched.nextSource.includes('height=5.00cm'));
});
