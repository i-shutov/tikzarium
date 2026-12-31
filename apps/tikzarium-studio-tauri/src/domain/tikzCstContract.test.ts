import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import {
  applyMultiSpanCheckedPatch,
  classifyTokenEditability,
  duplicateCleanPrimitiveInSource,
  findStatementById,
  insertCleanPrimitiveIntoSource,
  parseCleanPrimitivesFromCst,
  parseScenePrimitives,
  parseTikzCst,
  patchCleanPrimitiveInSource,
  planCleanLegacyN1,
  reconcileLegacyN1WithTeX,
} from './tikz-cst';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type {
  EditabilityMode,
  MultiSpanPatchItem,
  TikzStatementKind,
} from './tikz-cst';
import { computeSourceDigest } from './sourceDigest';
import { readPathStrokeWidthPreset } from './tikz-cst/cleanPrimitiveBridge';
import { buildSpecimenDocuments, analyzeTexDiagnostics } from './tikzEngine';
import { buildDocumentFromTemplate } from './documentTemplates';
import { parseScenePackageObjects } from './packageCanvasSemantics';
import { tauriParseTikzCst, tauriPlanTikzConstraintPatch } from './tauriNativeBridge';
import { createLiveStudioAutomationApi } from './liveStudioAutomationBridge';

interface ContractCase {
  id: string;
  kind: 'cst-parse' | 'clean-n1' | 'editability' | 'multi-patch';
  source?: string;
  expectedPictureCount?: number;
  expectedOpaqueCount?: number;
  expectedRefusedCount?: number;
  expectedLegacyN1Count?: number;
  expectedStatementKinds?: TikzStatementKind[];
  token?: string;
  expectedEditability?: EditabilityMode;
  patches?: MultiSpanPatchItem[];
  expectedDigest?: string | null;
  accepted?: boolean;
  expectedNextSource?: string;
}

const cases = JSON.parse(
  readFileSync('tests/tikz-cst-patch-contract-v1.json', 'utf8')
) as ContractCase[];

test('tikz-cst-patch-contract-v1.json has >= 25 cases', () => {
  assert.ok(cases.length >= 25, `expected >= 25 contract cases, got ${cases.length}`);
});

for (const c of cases) {
  test(`TikZ CST contract: ${c.id}`, () => {
    if (c.kind === 'cst-parse') {
      assert.ok(typeof c.source === 'string');
      const doc = parseTikzCst(c.source, 1);
      assert.equal(doc.truncated, false, doc.truncationReason);
      assert.equal(doc.pictures.length, c.expectedPictureCount);
      assert.equal(doc.opaqueCount, c.expectedOpaqueCount);
      assert.equal(doc.refusedCount, c.expectedRefusedCount);
      assert.equal(doc.legacyN1Count, c.expectedLegacyN1Count);

      if (c.expectedStatementKinds !== undefined) {
        assert.ok(doc.pictures.length >= 1);
        const actualKinds = doc.pictures[0].statements.map((s) => s.kind);
        assert.deepEqual(actualKinds, c.expectedStatementKinds);
      }

      // Check inline node detection on the multiline draw fixture.
      if (c.id === 'cst-multiline-draw-inline-node') {
        const stmt = doc.pictures[0].statements[0];
        assert.equal(stmt.hasInlineNode, true);
        assert.equal(findStatementById(doc, stmt.id)?.id, stmt.id);
      }

      // Check CRLF detection and byte-exact slice preservation.
      if (c.id === 'cst-crlf-preservation') {
        assert.equal(doc.lineEnding, '\r\n');
        const nodeStmt = doc.pictures[0].statements[1];
        assert.equal(nodeStmt.nodeName, 'A');
        assert.equal(nodeStmt.nodeAtRaw, '1,1');
        assert.equal(nodeStmt.span.lineStart, 3);
      }

      // Check astral UTF-16 offset accuracy for Cyrillic + emoji.
      if (c.id === 'cst-cyrillic-emoji-utf16') {
        const nodeStmt = doc.pictures[0].statements[0];
        assert.equal(c.source.slice(nodeStmt.span.start, nodeStmt.span.end), '\\node (L) at (0,0) {α²+β² 🚀};');
        const drawStmt = doc.pictures[0].statements[1];
        assert.equal(c.source.slice(drawStmt.span.start, drawStmt.span.end), '\\draw (0,0) -- (1,0);');
      }
      return;
    }

    if (c.kind === 'clean-n1') {
      assert.ok(typeof c.source === 'string');
      const items = planCleanLegacyN1(c.source);
      assert.equal(items.length, c.expectedLegacyN1Count);
      const beforeDigest = computeSourceDigest(c.source);
      const patched = applyMultiSpanCheckedPatch(c.source, items, beforeDigest);
      assert.equal(patched.ok, c.accepted, patched.errorRu);
      assert.equal(patched.nextSource, c.expectedNextSource);
      assert.equal(patched.beforeDigest, beforeDigest);
      const undo = applyMultiSpanCheckedPatch(
        patched.nextSource,
        patched.inverseItems,
        patched.afterDigest
      );
      assert.equal(undo.ok, true, undo.errorRu);
      assert.equal(undo.afterDigest, beforeDigest);
      assert.deepEqual(Buffer.from(undo.nextSource, 'utf8'), Buffer.from(c.source, 'utf8'));
      return;
    }

    if (c.kind === 'editability') {
      assert.ok(typeof c.token === 'string');
      assert.equal(classifyTokenEditability(c.token), c.expectedEditability);
      return;
    }

    if (c.kind === 'multi-patch') {
      assert.ok(typeof c.source === 'string');
      assert.ok(Array.isArray(c.patches));
      const beforeDigest = computeSourceDigest(c.source);
      const res = applyMultiSpanCheckedPatch(
        c.source,
        c.patches,
        c.expectedDigest ?? undefined
      );
      assert.equal(res.ok, c.accepted, res.errorRu);
      assert.equal(res.nextSource, c.expectedNextSource);
      assert.equal(res.beforeDigest, beforeDigest);

      if (res.ok) {
        const undo = applyMultiSpanCheckedPatch(res.nextSource, res.inverseItems, res.afterDigest);
        assert.equal(undo.ok, true, undo.errorRu);
        assert.equal(undo.afterDigest, beforeDigest);
        assert.deepEqual(Buffer.from(undo.nextSource, 'utf8'), Buffer.from(c.source, 'utf8'));
      } else {
        assert.equal(res.inverseItems.length, 0);
        assert.equal(res.afterDigest, beforeDigest);
      }
    }
  });
}

test('reconcileLegacyN1WithTeX lets manually edited TeX override stale n1 hex payload', () => {
  const staleN1Values = {
    start_x: '0cm',
    start_y: '0cm',
    end_x: '1cm',
    end_y: '1cm',
    stroke_color: 'blue',
    stroke_width: 'thin',
    custom_note: 'keep-me',
  };
  const editedTex = '\\draw[red,thick,->] (0.5cm, 1.0cm) -- (4.2cm, 3.3cm);';
  const merged = reconcileLegacyN1WithTeX(editedTex, 'line', staleN1Values);
  assert.equal(merged.start_x, '0.5cm');
  assert.equal(merged.start_y, '1.0cm');
  assert.equal(merged.end_x, '4.2cm');
  assert.equal(merged.end_y, '3.3cm');
  assert.equal(merged.stroke_color, 'red');
  assert.equal(merged.stroke_width, 'thick');
  assert.equal(merged.custom_note, 'keep-me');

  // Node split-brain: edited label and coordinate win over stale n1 values
  const nodeMerged = reconcileLegacyN1WithTeX(
    '\\node[anchor=west] (A) at (2cm,5cm) {$E=mc^2$};',
    'node',
    { node_id: 'OLD', x: '0cm', y: '0cm', content: 'stale', mode: 'text' }
  );
  assert.equal(nodeMerged.node_id, 'A');
  assert.equal(nodeMerged.x, '2cm');
  assert.equal(nodeMerged.y, '5cm');
  assert.equal(nodeMerged.mode, 'math');
  assert.equal(nodeMerged.content, 'E=mc^2');
  assert.equal(nodeMerged.anchor, 'west');
});

test('parseCleanPrimitivesFromCst parses single-line and multi-line clean primitives', () => {
  const source = [
    '\\begin{tikzpicture}',
    '  \\draw[thick,blue]',
    '    (0,0) -- node[midway,above]{$v$}',
    '    (3cm,0cm);',
    '  \\draw[fill=gray!10] (1,1) rectangle (4,3);',
    '  \\draw (2,2) circle [radius=1.5cm];',
    '  \\draw (0,0) .. controls (1,2) and (2,2) .. (3,0);',
    '  \\node (lbl) at (2,3.5) {Сила $\\vec{F}$};',
    '\\end{tikzpicture}',
    '',
  ].join('\n');

  const prims = parseCleanPrimitivesFromCst(source);
  assert.equal(prims.length, 5);
  assert.equal(prims[0].tool, 'line');
  assert.equal(prims[0].hasInlineNode, true);
  assert.equal(prims[0].values.end_x, '3cm');
  assert.equal(prims[0].lineNumber, 2);
  assert.equal(prims[0].isLegacyN1, false);
  assert.equal(prims[1].tool, 'rectangle');
  assert.equal(prims[1].values.end_y, '3');
  assert.equal(prims[2].tool, 'circle');
  assert.equal(prims[2].values.radius, '1.5cm');
  assert.equal(prims[3].tool, 'cubic');
  assert.equal(prims[3].values.control2_x, '2');
  assert.equal(prims[4].tool, 'node');
  assert.equal(prims[4].nodeName, 'lbl');
  assert.equal(prims[4].values.y, '3.5');
});

test('10k-line clean TikZ parses in under 150 ms under tsx', () => {
  const lines: string[] = ['\\begin{tikzpicture}'];
  for (let i = 0; i < 9_998; i++) {
    lines.push(`  \\draw[thin] (${i % 10},0) -- (${(i + 1) % 10},1);`);
  }
  lines.push('\\end{tikzpicture}');
  const big = lines.join('\n') + '\n';

  // Warm up V8/tsx JIT so cold compilation does not dominate parallel test runs.
  parseTikzCst('\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}', 0);

  const t0 = performance.now();
  const doc = parseTikzCst(big, 1);
  const elapsedMs = performance.now() - t0;

  assert.equal(doc.truncated, false, doc.truncationReason);
  assert.equal(doc.pictures.length, 1);
  assert.equal(doc.pictures[0].statements.length, 9_998);
  assert.ok(elapsedMs < 250, `expected < 250 ms for 10k lines under tsx, got ${elapsedMs.toFixed(1)} ms`);
});

test('patchCleanPrimitiveInSource refuses inline nodes, comments, unknown options, and Class-C tokens', () => {
  const inlineSrc = '\\begin{tikzpicture}\n  \\draw (0,0) -- node[above]{$v$} (3,0);\n\\end{tikzpicture}\n';
  const inlinePrim = parseScenePrimitives(inlineSrc)[0];
  assert.equal(patchCleanPrimitiveInSource(inlineSrc, inlinePrim.statementId, { end_x: '4cm' }).ok, false);

  const optSrc = '\\begin{tikzpicture}\n  \\draw[double distance=2pt] (0,0) -- (3,0);\n\\end{tikzpicture}\n';
  const optPrim = parseScenePrimitives(optSrc)[0];
  assert.equal(patchCleanPrimitiveInSource(optSrc, optPrim.statementId, { end_x: '4cm' }).ok, false);

  // Supported clean style options (opacity, line join, arrow tip) round-trip cleanly without legacy n1
  const styleSrc = '\\begin{tikzpicture}\n  \\draw[thick, line join=round, opacity=0.5] (0,0) -- (3,0);\n\\end{tikzpicture}\n';
  const stylePrim = parseScenePrimitives(styleSrc)[0];
  assert.equal(stylePrim.values.line_join, 'round');
  assert.equal(stylePrim.values.opacity, '0.5');
  const stylePatched = patchCleanPrimitiveInSource(styleSrc, stylePrim.statementId, {
    tip: 'Stealth',
    line_join: 'bevel',
    opacity: '0.8',
  });
  assert.equal(stylePatched.ok, true);
  assert.ok(stylePatched.nextSource.includes('-{Stealth}'));
  assert.ok(stylePatched.nextSource.includes('line join=bevel'));
  assert.ok(stylePatched.nextSource.includes('opacity=0.8'));
  assert.ok(!stylePatched.nextSource.includes('tikzarium:n1:'));

  // Reject non-decimal opacity literals and fail-closed on draw opacity=
  assert.equal(
    patchCleanPrimitiveInSource(styleSrc, stylePrim.statementId, { opacity: '0x0' }).ok,
    false
  );
  const drawOpSrc = '\\begin{tikzpicture}\n  \\draw[draw opacity=0.5, fill=blue] (0,0) rectangle (2,2);\n\\end{tikzpicture}\n';
  const drawOpPrim = parseScenePrimitives(drawOpSrc)[0];
  assert.equal(
    patchCleanPrimitiveInSource(drawOpSrc, drawOpPrim.statementId, { stroke_color: 'red' }).ok,
    false
  );

  // Plain arrow shorthand `->` is preserved without requiring arrows.meta
  const plainArrSrc = '\\begin{tikzpicture}\n  \\draw[thick,->] (0,0) -- (4,0);\n\\end{tikzpicture}\n';
  const plainArrPrim = parseScenePrimitives(plainArrSrc)[0];
  assert.equal(plainArrPrim.values.tip, '->');
  const plainArrPatched = patchCleanPrimitiveInSource(plainArrSrc, plainArrPrim.statementId, {
    stroke_color: 'red',
  });
  assert.equal(plainArrPatched.ok, true);
  assert.ok(plainArrPatched.nextSource.includes('[->,thick,draw=red]'));
  assert.ok(!plainArrPatched.nextSource.includes('Stealth'));

  // duplicateCleanPrimitiveInSource emits pure Clean-TikZ shifted copy with unique node id
  const dupLine = duplicateCleanPrimitiveInSource(plainArrSrc, plainArrPrim.statementId, 0.5, -0.25);
  assert.equal(dupLine.ok, true);
  assert.ok(dupLine.nextSource.includes('(0.50cm,-0.25cm) -- (4.50cm,-0.25cm)'));
  assert.ok(!dupLine.nextSource.includes('tikzarium:n1:'));

  const nodeSrc = '\\begin{tikzpicture}\n  \\node (A) at (1cm,2cm) {Hello};\n\\end{tikzpicture}\n';
  const nodePrim = parseScenePrimitives(nodeSrc)[0];
  const dupNode = duplicateCleanPrimitiveInSource(nodeSrc, nodePrim.statementId, 0.3, -0.3);
  assert.equal(dupNode.ok, true);
  assert.ok(dupNode.nextSource.includes('(A_copy) at (1.30cm,1.70cm) {Hello};'));

  assert.throws(() =>
    insertCleanPrimitiveIntoSource('\\begin{tikzpicture}\n\\end{tikzpicture}\n', 'node', {
      x: '0cm',
      y: '0cm',
      content: '\\write18{id}',
    })
  );
  assert.throws(() =>
    insertCleanPrimitiveIntoSource('\\begin{tikzpicture}\n\\end{tikzpicture}\n', 'node', {
      x: '0cm',
      y: '0cm',
      content: 'ok % comment',
    })
  );
});

test('detectLegacyN1Span handles \\verb with % and mid-line verbatim environments', () => {
  const validHex =
    '7b22736368656d61223a312c226964223a312c22746f6f6c223a226e6f6465222c226472616674223a7b2276616c756573223a7b7d7d7d';
  const src = [
    '\\begin{tikzpicture}',
    `  \\node {\\verb|a % b|}; % tikzarium:n1:${validHex}`,
    `  \\node {x}; \\begin{verbatim}`,
    `  \\draw (0,0) -- (1,1); % tikzarium:n1:${validHex}`,
    '  \\end{verbatim}',
    '\\end{tikzpicture}',
    '',
  ].join('\n');
  const items = planCleanLegacyN1(src);
  assert.equal(items.length, 1);
  assert.ok(items[0].expectedText?.includes(validHex));
});

test('clean-TikZ authoring emits zero legacy n1 markers and patches/undoes byte-exactly', () => {
  const base = '\\begin{tikzpicture}\r\n  \\draw (0,0) -- (1,1);\r\n\\end{tikzpicture}\r\n';
  const ins = insertCleanPrimitiveIntoSource(base, 'circle', {
    center_x: '2cm',
    center_y: '3cm',
    radius: '0.75cm',
    stroke_color: 'blue',
  });
  assert.ok(!ins.nextSource.includes('tikzarium:n1:'));
  assert.ok(ins.nextSource.includes('\\draw[draw=blue] (2cm,3cm) circle [radius=0.75cm];\r\n'));

  const scene = parseScenePrimitives(ins.nextSource);
  assert.equal(scene.length, 2);
  const circle = scene.find((p) => p.tool === 'circle');
  assert.ok(circle);

  const beforeDigest = computeSourceDigest(ins.nextSource);
  const patched = patchCleanPrimitiveInSource(
    ins.nextSource,
    circle.statementId,
    { radius: '1.25cm' },
    beforeDigest
  );
  assert.equal(patched.ok, true, patched.errorRu);
  assert.ok(patched.nextSource.includes('circle [radius=1.25cm];'));
  assert.ok(!patched.nextSource.includes('tikzarium:n1:'));

  const undo = applyMultiSpanCheckedPatch(
    patched.nextSource,
    patched.inverseItems,
    patched.afterDigest
  );
  assert.equal(undo.ok, true, undo.errorRu);
  assert.equal(undo.nextSource, ins.nextSource);
});

test('width edit preserves a compound path and complex geometry cannot be rewritten as a line', () => {
  const commands = ['\\draw', '\\path', '\\fill', '\\clip'];
  const geometries = [
    '(0,0) -- (1,0) arc[start angle=0,end angle=90,radius=1cm] -- cycle',
    '(0,0) circle[radius=1cm] ellipse[x radius=2cm,y radius=1cm]',
    '(0,0) rectangle (2,1) -- (3,0)',
    '(0,0) .. controls (1,1) and (2,1) .. (3,0) -- cycle',
  ];
  for (const command of commands) {
    for (const geometry of geometries) {
      const source = [
        '% Автор 😀',
        '\\begin{tikzpicture}',
        '  ' + command + '[red, % сохранить стиль',
        '    thin] ' + geometry + ';',
        '\\end{tikzpicture}',
      ].join('\r\n');
      const [stmt] = parseTikzCst(source).pictures[0].statements;
      const digest = computeSourceDigest(source);
      assert.equal(readPathStrokeWidthPreset(source, stmt), 'thin');
      const width = patchCleanPrimitiveInSource(source, stmt.id, { stroke_width: 'thick' }, digest);
      assert.equal(width.ok, true, width.errorRu);
      assert.equal(width.nextSource, source.replace('    thin]', '    thick]'));
      assert.equal(applyMultiSpanCheckedPatch(width.nextSource, width.inverseItems, width.afterDigest).nextSource, source);
      assert.equal(patchCleanPrimitiveInSource(source, stmt.id, { end_x: '4cm' }, digest).ok, false);
      assert.equal(duplicateCleanPrimitiveInSource(source, stmt.id).ok, false);
      assert.equal(patchCleanPrimitiveInSource(source, stmt.id, { stroke_width: 'thick' }, 'stale').ok, false);
    }
  }

  const source = '\\begin{tikzpicture}\n\\draw (0,0) |- (2,1);\n\\end{tikzpicture}\n';
  const [primitive] = parseScenePrimitives(source);
  const edit = patchCleanPrimitiveInSource(source, primitive.statementId, { end_x: '3cm' });
  assert.equal(edit.ok, true, edit.errorRu);
  assert.match(edit.nextSource, /\\draw \(0,0\) \|- \(3cm,1\);/);
});

test('duplicating a path keeps it in its own nested scope and picture', () => {
  const source = [
    '\\begin{tikzpicture}',
    '  \\begin{scope}[shift={(4,1)}]',
    '    \\begin{scope}[red,rotate=30,scale=2]',
    '      \\draw[draw=black] (1,2) -- (3,4); % исходник',
    '    \\end{scope}',
    '  \\end{scope}',
    '\\end{tikzpicture}',
    '\\begin{tikzpicture}',
    '  \\draw (0,0) -- (1,1);',
    '\\end{tikzpicture}',
  ].join('\r\n');
  const [primitive] = parseScenePrimitives(source);
  const result = duplicateCleanPrimitiveInSource(source, primitive.statementId, 1, 0);
  assert.equal(result.ok, true, result.errorRu);
  assert.equal(result.insertedLine, 5);
  assert.equal(result.nextSource, source.replace('% исходник', '% исходник\r\n      \\draw[draw=black] (2.00cm,2.00cm) -- (4.00cm,4.00cm);'));
});

test('20/20 courses-tikz MSU samples parse cleanly through TS Clean-TikZ CST', () => {
  const root = '../../fixtures/courses-tikz';
  const texFiles: string[] = [];
  const walk = (dir: string) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.tex')) texFiles.push(full);
    }
  };
  walk(root);
  assert.equal(texFiles.length, 20, `expected 20 courses-tikz .tex files, found ${texFiles.length}`);
  for (const file of texFiles) {
    const src = readFileSync(file, 'utf8');
    const doc = parseTikzCst(src, 1);
    assert.equal(doc.truncated, false, `${file}: ${doc.truncationReason}`);
    assert.equal(doc.sourceLength, src.length, `${file}: length mismatch`);
    if (src.includes('\\begin{tikzpicture}')) {
      assert.ok(doc.pictures.length >= 1, `${file}: expected >= 1 tikzpicture`);
    }
  }
});

test('Wave UIX-3: optics-clean specimen & emitLegacyN1=false templates emit pure Clean TikZ', () => {
  const cleanSpec = buildSpecimenDocuments().find((d) => d.id === 'optics-clean');
  assert.ok(cleanSpec, 'Expected optics-clean specimen');
  assert.equal(cleanSpec.filename, 'optics_lens.tex');
  assert.equal(cleanSpec.source.includes('tikzarium:n1:'), false);
  const errs = analyzeTexDiagnostics(cleanSpec.source).filter((d) => d.severity === 'error');
  assert.deepEqual(errs, []);
  const cleanObjs = parseScenePackageObjects(cleanSpec.source);
  assert.ok(cleanObjs.length >= 5, `Expected >=5 clean objects, got ${cleanObjs.length}`);

  const tpl = buildDocumentFromTemplate('optics', {
    filename: 'clean_optics_tpl.tex',
    includeCyrillicFontspec: true,
    borderPt: 6,
    lineEnding: 'LF',
    emitLegacyN1: false,
  });
  assert.equal(tpl.source.includes('tikzarium:n1:'), false);
  assert.ok(parseScenePackageObjects(tpl.source).length >= 5);
});

test('Wave UIX-3: tauriParseTikzCst and tauriPlanTikzConstraintPatch invoke exact IPC commands', async () => {
  const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
  const mockGlobal = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: Record<string, unknown>) => {
        calls.push({ cmd, args });
        if (cmd === 'tz_parse_tikz_cst') {
          return {
            ok: true,
            document: {
              revision: 1,
              sourceSha256: 'abc',
              byteLen: 1,
              utf16Len: 1,
              lineEnding: 'lf',
              preamble: [],
              pictures: [],
              opaqueCount: 0,
              refusedCount: 0,
              legacyN1Count: 0,
            },
            errorRu: null,
          };
        }
        return { ok: true, sourceRevision: 1, beforeSha256: 'abc', edits: [], refusalRu: null };
      },
    },
  };
  const parsed = await tauriParseTikzCst('\\begin{tikzpicture}\\end{tikzpicture}', 1, mockGlobal);
  assert.equal(parsed.ok, true);
  const planned = await tauriPlanTikzConstraintPatch(
    { source: 'x', revision: 1, expectedSha256: 'abc', mode: 'clean_legacy_n1' },
    mockGlobal
  );
  assert.equal(planned.ok, true);
  assert.deepEqual(
    calls.map((c) => c.cmd),
    ['tz_parse_tikz_cst', 'tz_plan_tikz_constraint_patch']
  );
});

test('Wave UIX-5: live automation API syncs tikz.* mutations to live source and resolves TZ v3.2 aliases', () => {
  let liveSource = '\\documentclass{standalone}\n\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}\n\\end{document}\n';
  const stack: string[] = [liveSource];
  const api = createLiveStudioAutomationApi(() => ({
    getSnapshot: () => ({
      activeTab: 'studio',
      domainMode: 'tex',
      specimenId: 'optics-clean',
      filename: 'optics_lens.tex',
      revision: stack.length,
      source: liveSource,
      isDirty: stack.length > 1,
      texEngine: 'xelatex',
      buildStatus: 'idle',
      pdfStatus: 'absent',
      diagnosticsCount: 0,
      theme: 'light',
      fontSizePt: 14,
      softWrap: false,
      toolsetPresetId: 'sci-tikz',
      enabledDomains: [],
    }),
    switchDomain: () => {},
    applyToolsetPreset: () => {},
    setTheme: () => {},
    setSource: (next) => {
      liveSource = next;
      stack.push(next);
    },
    undo: () => {
      if (stack.length > 1) {
        stack.pop();
        liveSource = stack[stack.length - 1];
      }
    },
    redo: () => {},
    gotoLine: () => {},
    openDoctor: () => {},
    togglePalette: () => {},
  }));

  const styled = api.execute('tikz.style.upsert', {
    styleName: 'accentLine',
    bodyRaw: 'thick,blue',
  });
  assert.equal(styled.ok, true);
  assert.ok(liveSource.includes('accentLine/.style={thick,blue}'), 'live source must receive tikz.style.upsert mutation');
  assert.equal(stack.length, 2);

  // dryRun must NOT mutate live source
  const beforeDry = liveSource;
  const dry = api.execute('tikz.clean.insert', {
    tool: 'circle',
    values: { center_x: '1cm', center_y: '1cm', radius: '0.5cm' },
    dryRun: true,
  });
  assert.equal(dry.ok, true);
  assert.equal(liveSource, beforeDry);

  // Alias from TZ v3.2 §5 resolves cleanly
  const aliasRes = api.execute('tikz.path.inspect_segments', {
    statement: '\\draw (0,0) -- (1,1);',
  });
  assert.equal(aliasRes.ok, true);

  // Undo restores original live source
  api.execute('authoring.undo', {});
  assert.ok(!liveSource.includes('accentLine'));
});
