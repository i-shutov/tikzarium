import test from 'node:test';
import assert from 'node:assert/strict';
import { StudioControlEngine, ALL_CONTROL_OPERATIONS_V2 } from './studioControlApi';
import { MULTI_DOMAIN_OPERATIONS } from './studioMultiDomainOps';
import {
  createLiveStudioAutomationApi,
  isLiveAutomationEnabled,
} from './liveStudioAutomationBridge';
import type { LiveStudioSnapshot } from './liveStudioAutomationBridge';

test('StudioControlEngine exposes all multi-domain ARCH-API-01 operations without mocks', () => {
  const engine = new StudioControlEngine();
  for (const op of MULTI_DOMAIN_OPERATIONS) {
    assert.ok(
      (ALL_CONTROL_OPERATIONS_V2 as readonly string[]).includes(op),
      `Missing ${op} in ALL_CONTROL_OPERATIONS_V2`
    );
  }

  const call = (op: string, params: Record<string, unknown> = {}) =>
    engine.runJsonl(JSON.stringify({ op, params }))[0];

  const domains = call('domain.list');
  assert.equal(domains.ok, true);
  assert.equal((domains.result as { domains: unknown[] }).domains.length, 5);

  const preset = call('toolset.apply_preset', { preset: 'all' });
  assert.equal(preset.ok, true);
  assert.equal(
    (preset.result as { toolset: { enabledDomains: string[] } }).toolset.enabledDomains.length,
    4
  );

  const reset = call('toolset.reset');
  assert.equal(reset.ok, true);
  assert.equal(
    (reset.result as { toolset: { presetId: string } }).toolset.presetId,
    'sci-tikz'
  );

  const umlInspect = call('uml.inspect');
  assert.equal(umlInspect.ok, true);
  assert.ok(((umlInspect.result as { model: { elements: unknown[] } }).model.elements.length) >= 2);

  const bpmnVal = call('bpmn.validate');
  assert.equal(bpmnVal.ok, true);
  assert.equal((bpmnVal.result as { ok: boolean }).ok, true);

  const bpmnSvg = call('bpmn.export_svg');
  assert.equal(bpmnSvg.ok, true);
  assert.ok(String((bpmnSvg.result as { svg: string }).svg).includes('<svg'));

  const docContract = call('doctor.contract');
  assert.equal(docContract.ok, true);
  assert.equal((docContract.result as { ghostscriptFallback: boolean }).ghostscriptFallback, false);
  assert.equal((docContract.result as { ipcCommandsCount: number }).ipcCommandsCount, 24);

  const badCustom = call('toolset.set_custom', { enabledDomains: ['invalid-domain'] });
  assert.equal(badCustom.ok, false);

  const courses = call('courses.summary');
  assert.equal(courses.ok, true);
  assert.equal((courses.result as { minimalSamples: number }).minimalSamples, 20);

  const badXxe = call('bpmn.set_source', {
    xml: '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><definitions/>',
  });
  assert.equal(badXxe.ok, true);
  const blockedSvg = call('bpmn.export_svg');
  assert.equal(blockedSvg.ok, false);

  const upVar = call('tikz.variables.upsert', {
    source: '\\begin{tikzpicture}\n\\end{tikzpicture}\n',
    name: 'R',
    expr: '0.90',
  });
  assert.equal(upVar.ok, true);
  assert.ok(String((upVar.result as { nextSource: string }).nextSource).includes('\\pgfmathsetmacro{\\R}{0.90}'));
});

test('isLiveAutomationEnabled is strictly opt-in and createLiveStudioAutomationApi drives bindings', () => {
  assert.equal(isLiveAutomationEnabled(false, { location: { search: '' } as Location }), false);
  assert.equal(isLiveAutomationEnabled(false, { location: { search: '?automation=1' } as Location }), true);
  assert.equal(isLiveAutomationEnabled(false, { __TIKZARIUM_ENABLE_AUTOMATION__: true }), true);
  assert.equal(isLiveAutomationEnabled(true, { location: { search: '' } as Location }), true);

  let snap: LiveStudioSnapshot = {
    activeTab: 'studio',
    domainMode: 'tex',
    specimenId: 's1',
    filename: 'fig.tex',
    revision: 1,
    source: '\\draw (0,0)--(1,1);',
    isDirty: false,
    texEngine: 'xelatex',
    buildStatus: 'idle',
    pdfStatus: 'unbuilt',
    diagnosticsCount: 0,
    theme: 'light',
    fontSizePt: 13,
    softWrap: false,
    toolsetPresetId: 'sci-tikz',
    enabledDomains: [],
  };
  let undoCount = 0;
  const api = createLiveStudioAutomationApi(() => ({
    getSnapshot: () => snap,
    switchDomain: (domain) => {
      snap = { ...snap, domainMode: domain };
    },
    applyToolsetPreset: (preset) => {
      snap = { ...snap, toolsetPresetId: preset, enabledDomains: preset === 'all' ? ['asy', 'typ', 'uml', 'bpmn'] : [] };
    },
    setTheme: (theme) => {
      snap = { ...snap, theme };
    },
    setSource: (next) => {
      snap = { ...snap, source: next, revision: snap.revision + 1, isDirty: true };
    },
    undo: () => {
      undoCount += 1;
    },
    redo: () => {},
    gotoLine: () => {},
    openDoctor: () => {
      snap = { ...snap, activeTab: 'connections' };
    },
    togglePalette: () => {},
  }));

  assert.equal(api.execute('domain.switch', { domain: 'bpmn' }).ok, true);
  assert.equal(api.getSnapshot().domainMode, 'bpmn');
  assert.equal(api.execute('source.patch', { find: '(1,1)', replace: '(2,2)', expectedRevision: 1 }).ok, true);
  assert.equal(api.getSnapshot().source, '\\draw (0,0)--(2,2);');
  assert.equal(api.execute('source.patch', { find: '(2,2)', replace: '$$x^2$$ $&', expectedRevision: 2 }).ok, true);
  assert.equal(api.getSnapshot().source, '\\draw (0,0)--$$x^2$$ $&;');
  assert.equal(api.execute('source.patch', { find: '(2,2)', replace: '(3,3)', expectedRevision: 1 }).ok, false);
  assert.equal(api.execute('authoring.undo').ok, true);
  assert.equal(undoCount, 1);

  assert.equal(JSON.parse(api.executeJsonl('{"op":"doctor.contract","params":[]}')).ok, false);
  const jsonlResp = JSON.parse(api.executeJsonl(JSON.stringify({ op: 'doctor.contract', params: {} })));
  assert.equal(jsonlResp.ok, true);
  assert.equal(jsonlResp.result.ghostscriptFallback, false);
});
