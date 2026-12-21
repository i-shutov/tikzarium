import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_WORKSPACE_PREFERENCES_V2,
  LEGACY_EFRAME_STORAGE_KEY,
  LEGACY_PINNED_WORKSHOPS_KEY,
  MAX_PINNED_WORKSHOPS,
  MAX_RECENT_FILES,
  WORKSPACE_PREFS_SCHEMA_VERSION,
  WORKSPACE_PREFS_V2_KEY,
  WORKSPACE_TOOLSET_PRESETS,
  applyWorkspaceToolsetPreset,
  clampWorkspacePreferencesV2,
  clampWorkspaceToolsetConfig,
  loadWorkspacePreferencesV2,
  resetWorkspacePreferencesToDefaults,
  saveWorkspacePreferencesV2,
  type StorageLike,
} from './workspacePreferences';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

test('WorkspacePreferencesV2 loads defaults when storage is empty or absent', () => {
  const empty = createMemoryStorage();
  const res = loadWorkspacePreferencesV2(empty);
  assert.equal(res.ok, true);
  assert.equal(res.source, 'defaults');
  assert.equal(res.corruptJson, false);
  assert.equal(res.prefs.schemaVersion, WORKSPACE_PREFS_SCHEMA_VERSION);
  assert.deepEqual(res.prefs, DEFAULT_WORKSPACE_PREFERENCES_V2);

  const nullStore = loadWorkspacePreferencesV2(null);
  assert.equal(nullStore.ok, true);
  assert.equal(nullStore.source, 'defaults');
});

test('WorkspacePreferencesV2 saves, loads, and clamps invalid values strictly', () => {
  const store = createMemoryStorage();
  const saved = saveWorkspacePreferencesV2(
    {
      schemaVersion: 2,
      theme: 'paper',
      fontSizePt: 18,
      softWrap: true,
      inspectorCollapsed: false,
      splitterCols: { canvas: 11, code: 7, inspector: 6 },
      devtoolsEnabled: true,
      recentFiles: ['a.tex', 'b.tex', 'a.tex', '  '],
      pinnedWorkshopIds: ['hub-sci', 'hub-eng', 'hub-sci', 'hub-3', 'hub-4', 'hub-5'],
      toolset: applyWorkspaceToolsetPreset('chem-elec'),
    },
    store
  );
  assert.equal(saved, true);

  const raw = JSON.parse(store.getItem(WORKSPACE_PREFS_V2_KEY) ?? '{}');
  assert.equal(raw.schemaVersion, 2);
  assert.deepEqual(raw.recentFiles, ['a.tex', 'b.tex']);
  assert.equal(raw.pinnedWorkshopIds.length, MAX_PINNED_WORKSHOPS);

  const loaded = loadWorkspacePreferencesV2(store);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.source, 'v2');
  assert.equal(loaded.corruptJson, false);
  assert.equal(loaded.prefs.theme, 'paper');
  assert.equal(loaded.prefs.fontSizePt, 18);
  assert.equal(loaded.prefs.softWrap, true);
  assert.equal(loaded.prefs.devtoolsEnabled, true);
  assert.deepEqual(loaded.prefs.splitterCols, { canvas: 11, code: 7, inspector: 6 });

  const clamped = clampWorkspacePreferencesV2({
    theme: 'invalid-theme',
    fontSizePt: 19,
    softWrap: 'yes',
    splitterCols: { canvas: 99, code: -5, inspector: 0 },
    devtoolsEnabled: 1,
    recentFiles: Array.from({ length: 20 }, (_, i) => `fig_${i}.tex`),
    pinnedWorkshopIds: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'],
  });
  assert.equal(clamped.schemaVersion, 2);
  assert.equal(clamped.theme, DEFAULT_WORKSPACE_PREFERENCES_V2.theme);
  assert.equal(clamped.fontSizePt, 18); // nearest allowed to 19
  assert.equal(clamped.softWrap, false);
  assert.equal(clamped.devtoolsEnabled, false);
  assert.equal(clamped.splitterCols.canvas + clamped.splitterCols.code + clamped.splitterCols.inspector, 24);
  assert.equal(clamped.recentFiles.length, MAX_RECENT_FILES);
  assert.equal(clamped.pinnedWorkshopIds.length, MAX_PINNED_WORKSHOPS);
});

test('WorkspacePreferencesV2 migrates legacy v1 keys gracefully when v2 is absent', () => {
  const store = createMemoryStorage({
    [LEGACY_EFRAME_STORAGE_KEY]: JSON.stringify({
      theme: 'light',
      fontSizePt: 16,
      softWrap: true,
      inspectorCollapsed: true,
      panelCols: { canvas: 14, code: 10, inspector: 6 },
      recentFiles: [
        { filename: 'lesson1.tex', titleRu: 'Урок 1', openedAt: '10:00' },
        { filename: 'lesson2.tex', titleRu: 'Урок 2', openedAt: '10:05' },
        { filename: 'lesson1.tex', titleRu: 'Дубликат', openedAt: '10:10' },
      ],
    }),
    [LEGACY_PINNED_WORKSHOPS_KEY]: JSON.stringify(['hub-geometry', 'hub-export', 'hub-a', 'hub-b', 'hub-c']),
  });

  const res = loadWorkspacePreferencesV2(store);
  assert.equal(res.ok, true);
  assert.equal(res.source, 'migrated-v1');
  assert.equal(res.corruptJson, false);
  assert.equal(res.prefs.theme, 'light');
  assert.equal(res.prefs.fontSizePt, 16);
  assert.equal(res.prefs.softWrap, true);
  assert.equal(res.prefs.inspectorCollapsed, true);
  assert.deepEqual(res.prefs.splitterCols, { canvas: 14, code: 10, inspector: 6 });
  assert.deepEqual(res.prefs.recentFiles, ['lesson1.tex', 'lesson2.tex']);
  assert.deepEqual(res.prefs.pinnedWorkshopIds, ['hub-geometry', 'hub-export', 'hub-a', 'hub-b']);
});

test('WorkspacePreferencesV2 rejects corrupt JSON cleanly without silent corruption', () => {
  const badV2 = createMemoryStorage({
    [WORKSPACE_PREFS_V2_KEY]: '{not valid json!!!',
  });
  const res1 = loadWorkspacePreferencesV2(badV2);
  assert.equal(res1.ok, false);
  assert.equal(res1.corruptJson, true);
  assert.equal(res1.source, 'defaults');
  assert.ok(res1.errorRu);
  // Must NOT silently overwrite corrupt payload on read
  assert.equal(badV2.getItem(WORKSPACE_PREFS_V2_KEY), '{not valid json!!!');

  const arrayV2 = createMemoryStorage({
    [WORKSPACE_PREFS_V2_KEY]: '["not", "an", "object"]',
  });
  const res2 = loadWorkspacePreferencesV2(arrayV2);
  assert.equal(res2.ok, false);
  assert.equal(res2.corruptJson, true);
});

test('resetWorkspacePreferencesToDefaults removes ONLY preference keys and preserves .tex / custom keys', () => {
  const texKey = 'tikzarium.unsaved.buffer.figure1.tex';
  const snippetKey = 'tikzarium.user.snippets.v1';
  const store = createMemoryStorage({
    [WORKSPACE_PREFS_V2_KEY]: JSON.stringify({ schemaVersion: 2, theme: 'light' }),
    [LEGACY_EFRAME_STORAGE_KEY]: JSON.stringify({ theme: 'dark' }),
    [LEGACY_PINNED_WORKSHOPS_KEY]: JSON.stringify(['hub-engineering']),
    [texKey]: '\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}',
    [snippetKey]: '[{"id":"s1"}]',
  });

  const resetPrefs = resetWorkspacePreferencesToDefaults(store);
  assert.deepEqual(resetPrefs, DEFAULT_WORKSPACE_PREFERENCES_V2);

  const remaining = store.dump();
  assert.equal(remaining[WORKSPACE_PREFS_V2_KEY], undefined);
  assert.equal(remaining[LEGACY_EFRAME_STORAGE_KEY], undefined);
  assert.equal(remaining[LEGACY_PINNED_WORKSHOPS_KEY], undefined);
  assert.equal(remaining[texKey], '\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}');
  assert.equal(remaining[snippetKey], '[{"id":"s1"}]');

  // Legacy key carrying user customSnippets keeps ONLY customSnippets on reset.
  const storeWithSnippets = createMemoryStorage({
    [WORKSPACE_PREFS_V2_KEY]: JSON.stringify({ schemaVersion: 2, theme: 'paper' }),
    [LEGACY_EFRAME_STORAGE_KEY]: JSON.stringify({
      theme: 'light',
      fontSizePt: 20,
      customSnippets: [{ id: 'my-snip', title: 'Lens' }],
    }),
    [LEGACY_PINNED_WORKSHOPS_KEY]: JSON.stringify(['hub-engineering']),
  });
  resetWorkspacePreferencesToDefaults(storeWithSnippets);
  assert.equal(storeWithSnippets.getItem(WORKSPACE_PREFS_V2_KEY), null);
  assert.equal(storeWithSnippets.getItem(LEGACY_PINNED_WORKSHOPS_KEY), null);
  assert.deepEqual(
    JSON.parse(storeWithSnippets.getItem(LEGACY_EFRAME_STORAGE_KEY) ?? '{}'),
    { customSnippets: [{ id: 'my-snip', title: 'Lens' }] }
  );
});

test('WorkspaceToolsetConfig presets, clamping, and backward-compatible v2 load', () => {
  assert.equal(WORKSPACE_TOOLSET_PRESETS.length, 6);
  const sci = applyWorkspaceToolsetPreset('sci-tikz');
  assert.deepEqual(sci.enabledDomains, []);
  assert.equal(sci.showCanvasPackageBar, true);
  assert.deepEqual(sci.enabledCanvasFamilies, ['pgfplots', 'physics-optics', 'mechanics']);

  const all = applyWorkspaceToolsetPreset('all');
  assert.deepEqual(all.enabledDomains, ['asy', 'typ', 'uml', 'bpmn']);
  assert.equal(all.enabledCanvasFamilies.length, 6);

  const clamped = clampWorkspaceToolsetConfig({
    presetId: 'bogus',
    enabledDomains: ['uml', 'uml', 'invalid', 'bpmn'],
    showCanvasPackageBar: 'nope',
    enabledCanvasFamilies: ['chemfig', 'unknown'],
    enabledHeaderShortcuts: ['manual', 'bad'],
  });
  assert.equal(clamped.presetId, 'custom');
  assert.deepEqual(clamped.enabledDomains, ['uml', 'bpmn']);
  assert.equal(clamped.showCanvasPackageBar, true);
  assert.deepEqual(clamped.enabledCanvasFamilies, ['chemfig']);
  assert.deepEqual(clamped.enabledHeaderShortcuts, ['manual']);

  // Older v2 payload without `toolset` field must fill default `sci-tikz` toolset.
  const store = createMemoryStorage({
    [WORKSPACE_PREFS_V2_KEY]: JSON.stringify({
      schemaVersion: 2,
      theme: 'light',
      fontSizePt: 14,
      softWrap: false,
      inspectorCollapsed: false,
      splitterCols: { canvas: 10, code: 8, inspector: 6 },
      devtoolsEnabled: false,
      recentFiles: [],
      pinnedWorkshopIds: [],
    }),
  });
  const loaded = loadWorkspacePreferencesV2(store);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.prefs.toolset.presetId, 'sci-tikz');
  assert.deepEqual(loaded.prefs.toolset.enabledDomains, []);
});
