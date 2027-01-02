import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TAURI_V2_IPC_CATALOG,
  createAdaptiveEngineAdapter,
  isTauriRuntime,
  subscribeTauriExternalFileChanges,
  tauriCancelActiveBuild,
  tauriCloseTexDocument,
  tauriDoctorEnvironment,
  tauriExportAuthoritativePdf,
  tauriExportAuthoritativePng,
  tauriExportAuthoritativeSvg,
  tauriInspectDataDependencies,
  tauriListCourseSamples,
  tauriPickAndOpenAsymptoteFile,
  tauriPickAndOpenTexFile,
  tauriPlanScientificLiteralEdit,
  tauriRenderAsymptote,
  tauriSaveAsymptoteDocument,
  tauriSaveTexDocument,
  tauriScanScientificSource,
} from './tauriNativeBridge';

test('Adaptive EngineAdapter selects web-express-gs-xelatex when __TAURI_INTERNALS__ is absent', () => {
  assert.equal(isTauriRuntime({}), false);
  const webAdapter = createAdaptiveEngineAdapter('', {});
  assert.equal(webAdapter.adapterId, 'web-express-gs-xelatex');
  assert.equal(TAURI_V2_IPC_CATALOG.length, 24);
  assert.equal(new Set(TAURI_V2_IPC_CATALOG.map((c) => c.command)).size, 24);
});

test('Adaptive EngineAdapter routes renderPdfUnderlay, doctor, save, and file watcher via Tauri v2 IPC', async () => {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const callbackBox: { fn: ((ev: unknown) => void) | null } = { fn: null };

  const mockTauriGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      transformCallback(cb: (ev: unknown) => void) {
        callbackBox.fn = cb;
        return 42;
      },
      async invoke(cmd: string, args?: Record<string, unknown>) {
        calls.push({ cmd, args });
        if (cmd === 'tz_render_pdf_underlay') {
          return {
            ok: true,
            revision: 7,
            sourceDigest: 'abc12345',
            engine: 'xelatex',
            engineLabelRu: 'Точный нативный XeLaTeX (TeX Live 2025)',
            pngDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
            pdfBase64: 'JVBERi0xLjU=',
            pageWidthPt: 175.7,
            pageHeightPt: 107.7,
            renderMs: 38,
            objectsRendered: 3,
            hitboxes: [],
          };
        }
        if (cmd === 'tz_doctor_environment') {
          return { doctor: { exitCode: 0 } };
        }
        if (cmd === 'plugin:dialog|save') {
          return '/tmp/circuit_filter.tex';
        }
        if (cmd === 'plugin:dialog|open') {
          return '/tmp/opened.tex';
        }
        if (cmd === 'tz_open_document') {
          return {
            docId: String(args?.docId ?? ''),
            path: String(args?.path ?? ''),
            filename: 'opened.tex',
            source: '\\documentclass{standalone}',
            sourceSha256: 'a'.repeat(64),
            classDeclared: true,
            lineEnding: 'LF',
          };
        }
        if (cmd === 'tz_save_document') {
          const req = (args?.req ?? {}) as Record<string, unknown>;
          return {
            ok: true,
            docId: typeof req.docId === 'string' ? req.docId : undefined,
            path: String(req.path ?? ''),
            dirty: false,
            sha256Short: '0123456789abcdef',
            sha256: '0123456789abcdef'.repeat(4),
          };
        }
        if (cmd === 'tz_close_document') {
          return true;
        }
        if (cmd === 'plugin:event|listen') {
          return 99;
        }
        return true;
      },
    },
  };

  assert.equal(isTauriRuntime(mockTauriGlobal), true);
  const tauriAdapter = createAdaptiveEngineAdapter('', mockTauriGlobal);
  assert.equal(tauriAdapter.adapterId, 'rust-tauri-v2-ipc');

  const renderOut = await tauriAdapter.renderPdfUnderlay({
    source: '\\documentclass{standalone}\\begin{document}ok\\end{document}',
    revision: 7,
    minXCm: 0,
    maxXCm: 6.2,
    minYCm: 0,
    maxYCm: 3.8,
    dpi: 144,
  });
  assert.equal(renderOut.ok, true);
  assert.equal(renderOut.engine, 'xelatex');

  const docReport = await tauriDoctorEnvironment<{ doctor: { exitCode: number } }>(mockTauriGlobal);
  assert.equal(docReport.doctor.exitCode, 0);

  const opened = await tauriPickAndOpenTexFile(mockTauriGlobal, 'doc-1');
  assert.equal(opened?.docId, 'doc-1');
  assert.equal(opened?.path, '/tmp/opened.tex');
  const openCall = calls.find((c) => c.cmd === 'tz_open_document');
  assert.deepEqual(openCall?.args, { path: '/tmp/opened.tex', docId: 'doc-1' });

  const saved = await tauriSaveTexDocument(
    '\\documentclass{standalone}',
    null,
    'circuit_filter.tex',
    mockTauriGlobal,
    { docId: 'doc-1', expectedBaselineSha256: 'b'.repeat(64) }
  );
  assert.ok(saved?.ok);
  assert.equal(saved?.docId, 'doc-1');
  assert.equal(saved?.path, '/tmp/circuit_filter.tex');
  const saveCall = calls.find((c) => c.cmd === 'tz_save_document');
  assert.deepEqual(saveCall?.args, {
    req: {
      path: '/tmp/circuit_filter.tex',
      source: '\\documentclass{standalone}',
      docId: 'doc-1',
      expectedBaselineSha256: 'b'.repeat(64),
    },
  });

  let receivedExternalFilename = '';
  let receivedExternalDocId: string | undefined;
  const unlisten = await subscribeTauriExternalFileChanges((ev) => {
    receivedExternalFilename = ev.filename;
    receivedExternalDocId = ev.docId;
  }, mockTauriGlobal);

  assert.ok(callbackBox.fn, 'Callback must be registered with transformCallback');
  callbackBox.fn({
    payload: {
      docId: 'doc-1',
      filename: 'circuit_filter.tex',
      path: '/tmp/circuit_filter.tex',
      diskSource: '% updated externally',
      externalEditor: 'Neovim',
    },
  });
  assert.equal(receivedExternalFilename, 'circuit_filter.tex');
  assert.equal(receivedExternalDocId, 'doc-1');

  const closed = await tauriCloseTexDocument('doc-1', mockTauriGlobal);
  assert.equal(closed, true);
  assert.deepEqual(
    calls.find((c) => c.cmd === 'tz_close_document')?.args,
    { docId: 'doc-1' }
  );

  unlisten();
  assert.ok(calls.some((c) => c.cmd === 'plugin:event|unlisten'));
});

test('Cancelling Save As dialog returns null without invoking tz_save_document', async () => {
  const calls: string[] = [];
  const cancelGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string) {
        calls.push(cmd);
        if (cmd === 'plugin:dialog|save') return null;
        throw new Error(`Unexpected IPC command: ${cmd}`);
      },
    },
  };

  const res = await tauriSaveTexDocument(
    '\\documentclass{standalone}',
    null,
    'cancelled.tex',
    cancelGlobal,
    { docId: 'doc-cancel' }
  );
  assert.equal(res, null);
  assert.deepEqual(calls, ['plugin:dialog|save']);
  assert.equal(await tauriCloseTexDocument('doc-cancel', {}), false);
});

test('tauriExportAuthoritativePdf exports current PDF via tz_export_pdf and returns null on dialog cancel', async () => {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const sha = 'a'.repeat(64);
  const pdfB64 = 'JVBERi0xLjU=';
  const okGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args?: Record<string, unknown>) {
        calls.push({ cmd, args });
        if (cmd === 'plugin:dialog|save') return '/tmp/diagram.pdf';
        if (cmd === 'tz_export_pdf') {
          return {
            ok: true,
            path: String(args?.destinationPath ?? ''),
            bytes: 128,
            pdfSha256: 'f'.repeat(64),
          };
        }
        throw new Error(`Unexpected IPC command: ${cmd}`);
      },
    },
  };

  const exported = await tauriExportAuthoritativePdf(pdfB64, 'diagram.pdf', sha, sha, okGlobal);
  assert.deepEqual(exported, {
    ok: true,
    path: '/tmp/diagram.pdf',
    bytes: 128,
    pdfSha256: 'f'.repeat(64),
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.cmd, 'plugin:dialog|save');
  assert.deepEqual(calls[1], {
    cmd: 'tz_export_pdf',
    args: {
      destinationPath: '/tmp/diagram.pdf',
      pdfBase64: pdfB64,
      expectedSourceSha256: sha,
      builtSourceSha256: sha,
    },
  });

  const cancelCalls: string[] = [];
  const cancelGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string) {
        cancelCalls.push(cmd);
        if (cmd === 'plugin:dialog|save') return null;
        throw new Error(`Unexpected IPC command: ${cmd}`);
      },
    },
  };
  const cancelled = await tauriExportAuthoritativePdf(pdfB64, 'diagram.pdf', sha, sha, cancelGlobal);
  assert.equal(cancelled, null);
  assert.deepEqual(cancelCalls, ['plugin:dialog|save']);

  await assert.rejects(
    tauriExportAuthoritativePdf(pdfB64, 'diagram.pdf', sha, 'b'.repeat(64), okGlobal),
    /устарел/
  );
  calls.length = 0;
  await assert.rejects(tauriExportAuthoritativePdf(pdfB64, 'diagram.pdf', sha, sha, okGlobal, {
    isCurrent: () => false,
  }), /ревизия изменились/);
  assert.deepEqual(calls.map(({ cmd }) => cmd), ['plugin:dialog|save']);
  const dataEvidence = { baseDir: '/tmp/project', builtHashes: { 'curve.dat': sha } };
  await tauriExportAuthoritativePdf(pdfB64, 'diagram.pdf', sha, sha, okGlobal, {
    isCurrent: () => true,
    dataEvidence,
  });
  assert.deepEqual(calls.at(-1)?.args?.dataEvidence, dataEvidence);
  await tauriExportAuthoritativePdf(pdfB64, 'diagram.pdf', sha, sha, okGlobal, {
    isCurrent: () => true,
    buildReceiptId: 'tex-7',
  });
  assert.equal(calls.at(-1)?.args?.buildReceiptId, 'tex-7');
  assert.equal(calls.at(-1)?.args?.dataEvidence, undefined);
});

test('tauriScanScientificSource and tauriPlanScientificLiteralEdit use exact Tauri v2 camelCase IPC args', async () => {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const mockGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args?: Record<string, unknown>) {
        calls.push({ cmd, args });
        if (cmd === 'tz_scan_scientific_source') {
          return {
            ok: true,
            revision: 12,
            sourceSha256: 'a'.repeat(64),
            refusalCode: null,
            refusalRu: null,
            instances: [],
            resources: [],
            resourcesRefusalRu: null,
          };
        }
        if (cmd === 'tz_plan_scientific_literal_edit') {
          return {
            ok: true,
            refusalCode: null,
            refusalRu: null,
            sourceRevision: 12,
            beforeSha256: 'a'.repeat(64),
            byteStart: 10,
            byteEnd: 12,
            utf16Start: 10,
            utf16End: 12,
            expectedOld: '21',
            replacement: '35',
            descriptionRu: 'CP09: изменено samples',
          };
        }
        throw new Error(`Unexpected IPC command: ${cmd}`);
      },
    },
  };

  const scanRes = await tauriScanScientificSource('\\addplot[samples=21]{x};', 12, mockGlobal);
  assert.equal(scanRes.ok, true);
  assert.deepEqual(calls[0], {
    cmd: 'tz_scan_scientific_source',
    args: { source: '\\addplot[samples=21]{x};', revision: 12 },
  });

  const patchRes = await tauriPlanScientificLiteralEdit(
    {
      source: '\\addplot[samples=21]{x};',
      revision: 12,
      instanceIndex: 1,
      key: 'samples',
      expectedOld: '21',
      replacement: '35',
    },
    mockGlobal
  );
  assert.equal(patchRes.ok, true);
  assert.deepEqual(calls[1], {
    cmd: 'tz_plan_scientific_literal_edit',
    args: {
      req: {
        source: '\\addplot[samples=21]{x};',
        revision: 12,
        instanceIndex: 1,
        key: 'samples',
        expectedOld: '21',
        replacement: '35',
      },
    },
  });
});

test('tauriRenderAsymptote routes via IPC and fails honestly outside Tauri', async () => {
  const browserOut = await tauriRenderAsymptote({ source: 'draw((0,0)--(1,1));', revision: 1, texBackend: 'none' }, {});
  assert.equal(browserOut.ok, false);
  assert.equal(browserOut.engine, 'asymptote');

  const seen: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const mockGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args?: Record<string, unknown>) {
        seen.push({ cmd, args });
        return {
          ok: true,
          revision: 3,
          sourceDigest: 'deadbeef',
          engine: 'asymptote',
          engineLabelRu: 'Внешний Asymptote version 2.87 (-tex none)',
          pngDataUrl: 'data:image/png;base64,AA==',
          pdfBase64: 'JVBERi0xLjU=',
          pageWidthPt: 0,
          pageHeightPt: 0,
          renderMs: 12,
          objectsRendered: 1,
          hitboxes: [],
        };
      },
    },
  };
  const out = await tauriRenderAsymptote(
    { source: 'size(3cm); draw((0,0)--(1,1));', revision: 3, texBackend: 'none' },
    mockGlobal
  );
  assert.equal(out.ok, true);
  assert.equal(out.engine, 'asymptote');
  assert.deepEqual(seen[0]?.cmd, 'tz_render_asymptote');
});

test('tauriPickAndOpenAsymptoteFile and tauriSaveAsymptoteDocument use .asy dialog filters and existing IPC commands', async () => {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const mockGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args?: Record<string, unknown>) {
        calls.push({ cmd, args });
        if (cmd === 'plugin:dialog|open') return '/tmp/plot.asy';
        if (cmd === 'plugin:dialog|save') return '/tmp/saved.asy';
        if (cmd === 'tz_open_document') {
          return {
            docId: String(args?.docId ?? ''),
            path: String(args?.path ?? ''),
            filename: 'plot.asy',
            source: 'size(4cm);\ndraw((0,0)--(1,1));\n',
            sourceSha256: 'c'.repeat(64),
            classDeclared: false,
            lineEnding: 'LF',
          };
        }
        if (cmd === 'tz_save_document') {
          const req = (args?.req ?? {}) as Record<string, unknown>;
          return {
            ok: true,
            docId: typeof req.docId === 'string' ? req.docId : undefined,
            path: String(req.path ?? ''),
            dirty: false,
            sha256Short: '0123456789abcdef',
            sha256: 'd'.repeat(64),
          };
        }
        throw new Error(`Unexpected IPC command: ${cmd}`);
      },
    },
  };

  const opened = await tauriPickAndOpenAsymptoteFile(mockGlobal, 'asy-1');
  assert.equal(opened?.filename, 'plot.asy');
  assert.equal(opened?.docId, 'asy-1');
  assert.deepEqual(
    (calls[0]?.args?.options as { filters?: unknown }).filters,
    [{ name: 'Документы Asymptote (.asy)', extensions: ['asy'] }]
  );
  assert.deepEqual(calls[1], {
    cmd: 'tz_open_document',
    args: { path: '/tmp/plot.asy', docId: 'asy-1' },
  });

  const savedNew = await tauriSaveAsymptoteDocument(
    'size(4cm);',
    null,
    'figure.asy',
    mockGlobal,
    { docId: 'asy-1', expectedBaselineSha256: 'c'.repeat(64) }
  );
  assert.equal(savedNew?.path, '/tmp/saved.asy');
  assert.deepEqual(
    (calls[2]?.args?.options as { filters?: unknown }).filters,
    [{ name: 'Документы Asymptote (.asy)', extensions: ['asy'] }]
  );
  assert.deepEqual(calls[3], {
    cmd: 'tz_save_document',
    args: {
      req: {
        path: '/tmp/saved.asy',
        source: 'size(4cm);',
        docId: 'asy-1',
        expectedBaselineSha256: 'c'.repeat(64),
      },
    },
  });

  // Saving an already bound path skips plugin:dialog|save.
  const callsBefore = calls.length;
  const savedExisting = await tauriSaveAsymptoteDocument(
    'size(5cm);',
    '/tmp/existing.asy',
    'existing.asy',
    mockGlobal,
    { docId: 'asy-1' }
  );
  assert.equal(savedExisting?.path, '/tmp/existing.asy');
  assert.equal(calls.length, callsBefore + 1);
  assert.equal(calls[callsBefore]?.cmd, 'tz_save_document');
});

test('tauriCancelActiveBuild passes optional target for decoupled TikZ/Asymptote cancel', async () => {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const mockGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args?: Record<string, unknown>) {
        calls.push({ cmd, args });
        return true;
      },
    },
  };

  assert.equal(await tauriCancelActiveBuild({}), false);
  assert.equal(await tauriCancelActiveBuild(mockGlobal), true);
  assert.equal(await tauriCancelActiveBuild(mockGlobal, 'tex'), true);
  assert.equal(await tauriCancelActiveBuild(mockGlobal, 'asymptote'), true);
  assert.deepEqual(calls, [
    { cmd: 'tz_cancel_active_build', args: {} },
    { cmd: 'tz_cancel_active_build', args: { target: 'tex' } },
    { cmd: 'tz_cancel_active_build', args: { target: 'asymptote' } },
  ]);
});

test('tauriExportAuthoritativeSvg and tauriExportAuthoritativePng fail closed and pass exact IPC args', async () => {
  const sha = 'a'.repeat(64);
  await assert.rejects(() => tauriExportAuthoritativeSvg('JVBERi0=', 'fig.svg', sha, 'b'.repeat(64), {}));
  await assert.rejects(() => tauriExportAuthoritativePng('', 'fig.png', 300, sha, sha, {}));

  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  let cancelNext = false;
  const mockGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args?: Record<string, unknown>) {
        calls.push({ cmd, args });
        if (cmd === 'plugin:dialog|save') {
          if (cancelNext) return null;
          return (args?.options as { defaultPath?: string }).defaultPath === 'fig.svg'
            ? '/tmp/fig.svg'
            : '/tmp/fig.png';
        }
        const req = (args?.req ?? {}) as Record<string, unknown>;
        return {
          ok: true,
          path: String(req.destinationPath ?? ''),
          bytes: 1234,
          artifactSha256: 'c'.repeat(64),
          format: String(req.format ?? ''),
          dpi: req.dpi ?? null,
        };
      },
    },
  };

  const svgRes = await tauriExportAuthoritativeSvg('JVBERi0=', 'fig.svg', sha, sha, mockGlobal);
  assert.equal(svgRes?.format, 'svg');
  assert.deepEqual(calls[1], {
    cmd: 'tz_export_publication_graphic',
    args: {
      req: {
        destinationPath: '/tmp/fig.svg',
        pdfBase64: 'JVBERi0=',
        format: 'svg',
        dpi: null,
        expectedSourceSha256: sha,
        builtSourceSha256: sha,
      },
    },
  });

  const pngRes = await tauriExportAuthoritativePng('JVBERi0=', 'fig.png', 600, sha, sha, mockGlobal);
  assert.equal(pngRes?.format, 'png');
  assert.equal(pngRes?.dpi, 600);
  assert.deepEqual(calls[3], {
    cmd: 'tz_export_publication_graphic',
    args: {
      req: {
        destinationPath: '/tmp/fig.png',
        pdfBase64: 'JVBERi0=',
        format: 'png',
        dpi: 600,
        expectedSourceSha256: sha,
        builtSourceSha256: sha,
      },
    },
  });

  calls.length = 0;
  const recheck = { isCurrent: () => true, buildReceiptId: 'tex-3' };
  await tauriExportAuthoritativeSvg('JVBERi0=', 'fig.svg', sha, sha, mockGlobal, recheck);
  await tauriExportAuthoritativePng('JVBERi0=', 'fig.png', 300, sha, sha, mockGlobal, recheck);
  assert.deepEqual(calls.filter(({ cmd }) => cmd === 'tz_export_publication_graphic').map(({ args }) =>
    (args?.req as { buildReceiptId: string }).buildReceiptId), ['tex-3', 'tex-3']);

  calls.length = 0;
  await assert.rejects(tauriExportAuthoritativePng('JVBERi0=', 'fig.png', 300, sha, sha, mockGlobal, {
    ...recheck,
    isCurrent: () => false,
  }), /ревизия изменились/);
  assert.deepEqual(calls.map(({ cmd }) => cmd), ['plugin:dialog|save']);

  cancelNext = true;
  assert.equal(await tauriExportAuthoritativeSvg('JVBERi0=', 'fig.svg', sha, sha, mockGlobal), null);
});

test('tauriListCourseSamples returns offline error outside Tauri and queries tz_list_course_samples inside Tauri', async () => {
  const offline = await tauriListCourseSamples({});
  assert.equal(offline.available, false);
  assert.equal(offline.samples.length, 0);

  const mockGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string) {
        if (cmd === 'tz_list_course_samples') {
          return {
            available: true,
            rootDir: '/tmp/courses-tikz',
            totalCount: 1,
            samples: [
              {
                id: 'sample-1',
                course: 'fsl-course',
                tier: 'A_canonical',
                sourceFile: 'fsl-course/source/a.tex',
                samplePath: 'fsl-course/sample-1.tex',
                absPath: '/tmp/courses-tikz/fsl-course/sample-1.tex',
                category: 'TikZ 2D',
                packages: ['tikz'],
                tikzLibraries: ['arrows.meta'],
                pgfplotsLibraries: [],
                dataDependencies: [],
                lineCount: 20,
                bytes: 512,
                compileStatus: 'PASS',
              },
            ],
            errorRu: null,
          };
        }
        throw new Error(`Unexpected IPC command: ${cmd}`);
      },
    },
  };
  const loaded = await tauriListCourseSamples(mockGlobal);
  assert.equal(loaded.available, true);
  assert.equal(loaded.totalCount, 1);
  assert.equal(loaded.samples[0]?.id, 'sample-1');
});

test('tauriInspectDataDependencies degrades cleanly offline and invokes tz_inspect_data_dependencies inside Tauri', async () => {
  const offline = await tauriInspectDataDependencies({
    baseDir: null,
    paths: ['data/curve.csv'],
    builtHashes: {},
  });
  assert.equal(offline.hasStale, false);
  assert.equal(offline.items.length, 1);
  assert.equal(offline.items[0].status, 'NO_BASE_DIR');

  let seenCmd = '';
  const mockGlobal: Record<string, unknown> = {
    __TAURI_INTERNALS__: {
      async invoke(cmd: string) {
        seenCmd = cmd;
        return {
          baseDir: '/tmp/fig',
          checkedAt: '2026-12-20T12:00:00Z',
          hasStale: true,
          items: [
            {
              path: 'data/curve.csv',
              status: 'STALE',
              bytes: 128,
              sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              builtSha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
              modifiedUnixMs: 1700000000000,
              detailRu: 'Файл данных изменился',
            },
          ],
        };
      },
    },
  };
  const res = await tauriInspectDataDependencies(
    {
      baseDir: '/tmp/fig',
      paths: ['data/curve.csv'],
      builtHashes: { 'data/curve.csv': 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
    },
    mockGlobal
  );
  assert.equal(seenCmd, 'tz_inspect_data_dependencies');
  assert.equal(res.hasStale, true);
  assert.equal(res.items[0].status, 'STALE');
});
