import assert from 'node:assert/strict';
import test from 'node:test';
import { dirnameOfPath } from '../components/workbench/workbenchTypes';
import {
  NativeBuildGate,
  LiveBuildAdmission,
  requestAuthoritativePdf,
  assertAuthoritativePdf,
  canExportCurrentPdf,
  saveThenContinue,
  formatBuildStatusBadge,
  isBenignShellEscapeWarning,
  isDiagnosticInActiveBuffer,
  countActionableErrors,
  mapBuildDiagnosticsToTexDiagnostics,
} from './nativeBuildGate';
import { computeSourceDigest } from './sourceDigest';
import { tauriApplyCheckedSourcePatch } from './tauriNativeBridge';
import type { EngineAdapter, PdfUnderlayRenderResponse } from './sourcePatchEngine';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
const req = { source: 'Я😀\r\n', revision: 7, minXCm:0, maxXCm:1, minYCm:0, maxYCm:1 };
const valid = (): PdfUnderlayRenderResponse => ({ok:true, revision:7, sourceDigest:computeSourceDigest(req.source),engine:'xelatex',engineLabelRu:'test only',pngDataUrl:'data:image/png;base64,',pdfBase64:btoa('%PDF-1.7\nfixture'),pageWidthPt:1,pageHeightPt:1,renderMs:1,objectsRendered:0,hitboxes:[]});

test('Build response requires XeLaTeX, exact source SHA-256/revision and actual PDF signature', () => {
  assert.doesNotThrow(() => assertAuthoritativePdf(req, valid()));
  for (const patch of [{ok:false},{engine:'svg-vector-fallback'},{revision:6},{sourceDigest:'0'.repeat(64)},
    {sourceDigest:computeSourceDigest(req.source).slice(0,16)},{pdfBase64:null},{pdfBase64:'%%%%'}, {pdfBase64:btoa('not a pdf')}]) {
    assert.throws(() => assertAuthoritativePdf(req, {...valid(),...patch} as PdfUnderlayRenderResponse));
  }
});

test('Preview adapter cannot issue a native PASS; no rendering call is made', async () => {
  let calls=0;
  const adapter = {adapterId:'web-express-gs-xelatex',applyPatch:applyCheckedSourcePatch,renderPdfUnderlay:async()=>{calls++;return valid();}} as EngineAdapter;
  await assert.rejects(requestAuthoritativePdf(adapter,req)); assert.equal(calls,0);
});

test('Native adapter response is awaited and validated, with IPC errors preserved', async () => {
  const adapter={adapterId:'rust-tauri-v2-ipc',applyPatch:applyCheckedSourcePatch,renderPdfUnderlay:async()=>valid()} as EngineAdapter;
  assert.equal((await requestAuthoritativePdf(adapter,req)).engine,'xelatex');
  adapter.renderPdfUnderlay=async()=>{throw new Error('IPC rejected');};
  await assert.rejects(requestAuthoritativePdf(adapter,req),/IPC rejected/);
});

test('New requests, cancel, source changes and document switches reject late results', () => {
  const gate=new NativeBuildGate(); const t=gate.begin('a',1,0);
  assert.equal(gate.isCurrent(t,'a',1,0),true);
  for(const args of [['b',1,0],['a',2,0],['a',1,1]] as const) assert.equal(gate.isCurrent(t,args[0],args[1],args[2]),false);
  gate.invalidate(); assert.equal(gate.isCurrent(t,'a',1,0),false);
  const a=gate.begin('a',1,0),b=gate.begin('a',1,0);
  assert.equal(gate.isCurrent(a,'a',1,0),false); assert.equal(gate.isCurrent(b,'a',1,0),true);
});

test('Cancelled, rejected, superseded and mismatched saves never trigger Build', async () => {
  let savedCalls=0,buildCalls=0;
  const saved={ok:true,sha256Short:computeSourceDigest(req.source).slice(0,16)};
  const onSaved=()=>{savedCalls++;},build=async()=>{buildCalls++;};
  assert.equal(await saveThenContinue(req.source,async()=>null,()=>true,onSaved,build),'cancelled');
  await assert.rejects(saveThenContinue(req.source,async()=>{throw new Error('disk');},()=>true,onSaved,build));
  await assert.rejects(saveThenContinue(req.source,async()=>({...saved,sha256Short:'wrong'}),()=>true,onSaved,build));
  await assert.rejects(saveThenContinue(req.source,async()=>({...saved,sha256:'0'.repeat(64)}),()=>true,onSaved,build));
  assert.equal(await saveThenContinue(req.source,async()=>saved,()=>false,onSaved,build),'superseded');
  assert.equal(savedCalls,0);assert.equal(buildCalls,0);
  assert.equal(await saveThenContinue(req.source,async()=>({...saved,sha256:computeSourceDigest(req.source)}),()=>true,onSaved,build),'continued');
  assert.equal(savedCalls,1);assert.equal(buildCalls,1);
});

test('Save must settle before publication and render; deferred errors do not race a timer', async () => {
  const calls:string[]=[];
  let release!: (v:{ok:boolean;sha256Short:string})=>void;
  const pending=new Promise<{ok:boolean;sha256Short:string}>(resolve=>{release=resolve;});
  const run=saveThenContinue(req.source,()=>pending,()=>true,()=>calls.push('saved'),async()=>{calls.push('build');});
  await Promise.resolve();assert.deepEqual(calls,[]);
  release({ok:true,sha256Short:computeSourceDigest(req.source).slice(0,16)});
  await run;assert.deepEqual(calls,['saved','build']);
});

test('Save+Build uses the verified destination returned by the native save dialog', async () => {
  const saved = {
    ok: true,
    sha256Short: computeSourceDigest(req.source).slice(0, 16),
    path: 'C:\\Тест Пробел\\renamed.tex',
  };
  let publishedPath: string | undefined;
  let buildPath: string | undefined;
  const outcome = await saveThenContinue(
    req.source,
    async () => saved,
    () => true,
    (receipt) => { publishedPath = receipt.path; },
    async (receipt) => { buildPath = receipt.path; },
  );
  assert.equal(outcome, 'continued');
  assert.equal(publishedPath, saved.path);
  assert.equal(buildPath, saved.path);
});

test('Build dependency audit preserves drive and POSIX roots of saved TeX paths', () => {
  assert.equal(dirnameOfPath('C:\\figure.tex'), 'C:\\');
  assert.equal(dirnameOfPath('/figure.tex'), '/');
  assert.equal(dirnameOfPath('C:\\Тест Пробел\\figure.tex'), 'C:\\Тест Пробел');
});

test('Async SourcePatch bridge invokes actual command contract, not synchronous preview', async () => {
  const calls: unknown[]=[];
  const patch={startOffset:0,endOffset:1,replacement:'Z',descriptionRu:'test'};
  const digest=computeSourceDigest('abc');
  const env={__TAURI_INTERNALS__:{invoke:async(cmd:string,args:unknown)=>{calls.push({cmd,args});return {ok:false,errorRu:'expected rejection'};}}};
  const result=await tauriApplyCheckedSourcePatch('abc',patch,digest,env);
  assert.equal(result.ok,false);
  assert.deepEqual(calls,[{cmd:'tz_apply_checked_patch',args:{source:'abc',patch,expectedDigest:digest}}]);
  await assert.rejects(tauriApplyCheckedSourcePatch('abc',patch,digest,{}));
});

test('Live build does not retry the same failed or cancelled revision in a loop', () => {
  const gate = new LiveBuildAdmission();
  assert.equal(gate.shouldSchedule('a', 1, 0), true);
  gate.remember('a', 1, 0);
  assert.equal(gate.shouldSchedule('a', 1, 0), false);
  assert.equal(gate.shouldSchedule('b', 1, 0), true);
  assert.equal(gate.shouldSchedule('a', 2, 0), true);
  assert.equal(gate.shouldSchedule('a', 1, 1), true);
  gate.reset();
  assert.equal(gate.shouldSchedule('a', 1, 0), true);
});

test('formatBuildStatusBadge never shows PDF актуален when idle or PDF is absent', () => {
  for (const pdfStatus of ['absent', 'current', 'stale'] as const) {
    assert.deepEqual(formatBuildStatusBadge('idle', pdfStatus, 0), {
      labelRu: 'Не собиралось',
      tone: 'muted',
    });
    assert.deepEqual(formatBuildStatusBadge('running', pdfStatus, 2), {
      labelRu: 'Сборка…',
      tone: 'running',
    });
    assert.deepEqual(formatBuildStatusBadge('failed', pdfStatus, 3), {
      labelRu: 'Ошибка (3)',
      tone: 'error',
    });
    assert.deepEqual(formatBuildStatusBadge('cancelled', pdfStatus, 1), {
      labelRu: 'Отмена',
      tone: 'warning',
    });
  }

  assert.deepEqual(formatBuildStatusBadge('succeeded', 'absent', 0), {
    labelRu: 'Не собиралось',
    tone: 'muted',
  });
  assert.deepEqual(formatBuildStatusBadge('succeeded', 'current', 0), {
    labelRu: 'PDF актуален',
    tone: 'success',
  });
  assert.deepEqual(formatBuildStatusBadge('succeeded', 'stale', 0), {
    labelRu: 'PDF устарел',
    tone: 'warning',
  });
});

test('assertAuthoritativePdf accepts explicit lualatex and rejects silent engine fallback', () => {
  const luaReq = { ...req, engine: 'lualatex' as const };
  const luaResp: PdfUnderlayRenderResponse = { ...valid(), engine: 'lualatex' };
  assert.doesNotThrow(() => assertAuthoritativePdf(luaReq, luaResp));
  assert.throws(() => assertAuthoritativePdf(luaReq, valid()));
  assert.throws(() => assertAuthoritativePdf(req, luaResp));
});

test('mapBuildDiagnosticsToTexDiagnostics suppresses redundant LuaLaTeX fatal summary when a real error exists', () => {
  const mapped = mapBuildDiagnosticsToTexDiagnostics({
    engine: 'lualatex',
    diagnostics: [
      {
        file: './surface-gaussian.tex',
        line: 7,
        severity: 'error',
        message: 'Undefined control sequence.',
      },
      {
        file: './surface-gaussian.tex',
        line: 7,
        severity: 'error',
        message: ' ==> Fatal error occurred, no output PDF file produc',
      },
      {
        file: null,
        line: null,
        severity: 'error',
        message: ' ==> Fatal error occurred, no output PDF file produced!',
      },
      {
        file: null,
        line: null,
        severity: 'warning',
        message: 'Package epstopdf Warning: Shell escape feature is not enabled.',
      },
    ],
    errorMessage: 'Строка 7: Undefined control sequence.',
    nativeFilePath: 'C:/tmp/surface-gaussian.tex',
    filename: 'surface-gaussian.tex',
  });
  assert.equal(mapped.length, 2);
  assert.equal(countActionableErrors(mapped), 1);
  assert.equal(formatBuildStatusBadge('failed', 'stale', countActionableErrors(mapped)).labelRu, 'Ошибка (1)');

  const soloFatal = mapBuildDiagnosticsToTexDiagnostics({
    engine: 'lualatex',
    diagnostics: [
      {
        file: null,
        line: null,
        severity: 'error',
        message: ' ==> Fatal error occurred, no output PDF file produced!',
      },
    ],
    errorMessage: 'Fatal error',
    nativeFilePath: null,
    filename: 'surface-gaussian.tex',
  });
  assert.equal(soloFatal.length, 1);
  assert.equal(countActionableErrors(soloFatal), 1);
});

test('canExportCurrentPdf allows current matching %PDF- artifact and blocks stale/absent/mismatched ones', () => {
  const validPdfB64 = btoa('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
  const currentSha = computeSourceDigest(req.source);

  assert.deepEqual(canExportCurrentPdf('current', validPdfB64, currentSha, req.source), {
    allowed: true,
    reasonRu: null,
  });

  for (const [status, b64, sha, src] of [
    ['stale', validPdfB64, currentSha, req.source],
    ['absent', validPdfB64, currentSha, req.source],
    ['current', null, currentSha, req.source],
    ['current', '   ', currentSha, req.source],
    ['current', '%%%not-base64%%%', currentSha, req.source],
    ['current', btoa('not-a-pdf-header'), currentSha, req.source],
    ['current', validPdfB64, null, req.source],
    ['current', validPdfB64, '0'.repeat(64), req.source],
    ['current', validPdfB64, currentSha, `${req.source} `],
  ] as const) {
    const verdict = canExportCurrentPdf(status, b64, sha, src);
    assert.equal(verdict.allowed, false);
    assert.ok(verdict.reasonRu && verdict.reasonRu.length > 0);
  }
});

test('mapBuildDiagnosticsToTexDiagnostics maps active buffer, included file, and LuaLaTeX fallback', () => {
  const active = mapBuildDiagnosticsToTexDiagnostics({
    engine: 'xelatex',
    diagnostics: [{ file: 'surface-gaussian.tex', line: 7, severity: 'error', message: 'Undefined control sequence.' }],
    nativeFilePath: 'C:\\QA\\surface-gaussian.tex',
    filename: 'surface-gaussian.tex',
  });
  assert.equal(active.length, 1);
  assert.equal(active[0].code, 'XELATEX-ERR');
  assert.equal(active[0].lineNumber, 7);
  assert.equal(active[0].isActiveBuffer, true);
  assert.equal(active[0].sourceKind, 'compiler');

  const included = mapBuildDiagnosticsToTexDiagnostics({
    engine: 'xelatex',
    diagnostics: [{ file: 'chapters/chapter2.tex', line: 42, severity: 'error', message: 'Missing $ inserted.' }],
    nativeFilePath: 'C:\\QA\\main.tex',
    filename: 'main.tex',
  });
  assert.equal(included.length, 1);
  assert.equal(included[0].lineNumber, 42);
  assert.equal(included[0].file, 'chapters/chapter2.tex');
  assert.equal(included[0].isActiveBuffer, false);

  const luaFallback = mapBuildDiagnosticsToTexDiagnostics({
    engine: 'lualatex',
    diagnostics: [],
    errorMessage: "LuaLaTeX exited with Some(1): module 'lua-uni-data' not found",
    nativeFilePath: 'C:\\QA\\surface-gaussian.tex',
    filename: 'surface-gaussian.tex',
  });
  assert.equal(luaFallback.length, 1);
  assert.equal(luaFallback[0].code, 'LUALATEX-FAIL');
  assert.equal(luaFallback[0].lineNumber, 0);
  assert.equal(luaFallback[0].isActiveBuffer, false);
  assert.equal(formatBuildStatusBadge('failed', 'absent', luaFallback.length).labelRu, 'Ошибка (1)');
});

test('mapBuildDiagnosticsToTexDiagnostics filters benign shellesc warnings and countActionableErrors prioritizes errors', () => {
  assert.equal(
    isBenignShellEscapeWarning('Package shellesc Warning: Shell escape disabled on input line 73.'),
    true
  );
  assert.equal(
    isBenignShellEscapeWarning('Undefined control sequence.'),
    false
  );

  const filtered = mapBuildDiagnosticsToTexDiagnostics({
    engine: 'xelatex',
    diagnostics: [
      {
        file: 'surface-gaussian.tex',
        line: 73,
        severity: 'warning',
        message: 'Package shellesc Warning: Shell escape disabled on input line 73.',
      },
      {
        file: 'surface-gaussian.tex',
        line: 7,
        severity: 'error',
        message: 'Undefined control sequence.',
      },
    ],
    nativeFilePath: 'C:\\QA\\surface-gaussian.tex',
    filename: 'surface-gaussian.tex',
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].lineNumber, 7);
  assert.equal(filtered[0].severity, 'error');
  assert.equal(
    countActionableErrors([
      { severity: 'warning' },
      { severity: 'error' },
    ]),
    1
  );
  assert.equal(countActionableErrors([{ severity: 'warning' }]), 1);
});

test('isDiagnosticInActiveBuffer normalizes Windows drive-letter case, backslashes, and verbatim prefix', () => {
  assert.equal(
    isDiagnosticInActiveBuffer(
      'c:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-d45a782/w3-rdp/evidence/surface-scratch.tex',
      'C:\\Users\\Admin\\Documents\\TikZarium-QA\\Win11-Tauri-d45a782\\w3-rdp\\evidence\\surface-scratch.tex',
      'surface-scratch.tex'
    ),
    true
  );
  assert.equal(
    isDiagnosticInActiveBuffer(
      '\\\\?\\C:\\Users\\Admin\\surface-scratch.tex',
      'c:/Users/Admin/surface-scratch.tex',
      'surface-scratch.tex'
    ),
    true
  );
  assert.equal(
    isDiagnosticInActiveBuffer(null, 'C:\\Users\\Admin\\surface-scratch.tex', 'surface-scratch.tex'),
    true
  );
  assert.equal(
    isDiagnosticInActiveBuffer(
      'C:/Users/Admin/child.tex',
      'C:\\Users\\Admin\\surface-scratch.tex',
      'surface-scratch.tex'
    ),
    false
  );
});
