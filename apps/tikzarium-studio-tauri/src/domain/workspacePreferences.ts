/**
 * MOD-12: Unified versioned workspace preferences schema (`WorkspacePreferencesV2`).
 *
 * Consolidates scattered legacy v1 `localStorage` keys (`tikzarium_eframe_workspace_v1`,
 * `tikzarium_pinned_workshops_v1`) behind a single validated, clamped v2 record with:
 * - Graceful one-way migration from v1 when v2 is absent;
 * - Honest rejection of corrupt JSON (never silently treated as valid);
 * - Targeted reset that removes ONLY preference keys (NEVER touches `.tex` sources or disk files).
 */

import type { UiThemeId } from './catalog';
import { clampSplitterColumns } from './advancedCadBundle';

export const WORKSPACE_PREFS_V2_KEY = 'tikzarium.workspace.prefs.v2';
export const WORKSPACE_PREFS_SCHEMA_VERSION = 2 as const;

export const LEGACY_EFRAME_STORAGE_KEY = 'tikzarium_eframe_workspace_v1';
export const LEGACY_PINNED_WORKSHOPS_KEY = 'tikzarium_pinned_workshops_v1';

export const ALLOWED_UI_THEMES: readonly UiThemeId[] = [
  'midnight',
  'dark',
  'light',
  'paper',
] as const;

export type WorkspaceFontSizePt = 12 | 14 | 16 | 18 | 20 | 24;

export const ALLOWED_FONT_SIZES_PT: readonly WorkspaceFontSizePt[] = [
  12, 14, 16, 18, 20, 24,
] as const;

export const MAX_RECENT_FILES = 12;
export const MAX_PINNED_WORKSHOPS = 4;

export interface WorkspaceSplitterCols {
  canvas: number;
  code: number;
  inspector: number;
}

export interface WorkspacePreferencesV2 {
  schemaVersion: typeof WORKSPACE_PREFS_SCHEMA_VERSION;
  theme: UiThemeId;
  fontSizePt: WorkspaceFontSizePt;
  softWrap: boolean;
  inspectorCollapsed: boolean;
  splitterCols: WorkspaceSplitterCols;
  devtoolsEnabled: boolean;
  recentFiles: string[];
  pinnedWorkshopIds: string[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LoadWorkspacePreferencesResult {
  ok: boolean;
  prefs: WorkspacePreferencesV2;
  source: 'v2' | 'migrated-v1' | 'defaults';
  corruptJson: boolean;
  errorRu?: string;
}

export const DEFAULT_WORKSPACE_PREFERENCES_V2: WorkspacePreferencesV2 = {
  schemaVersion: WORKSPACE_PREFS_SCHEMA_VERSION,
  theme: 'midnight',
  fontSizePt: 14,
  softWrap: false,
  inspectorCollapsed: false,
  splitterCols: { canvas: 10, code: 8, inspector: 6 },
  devtoolsEnabled: false,
  recentFiles: [],
  pinnedWorkshopIds: ['hub-engineering', 'hub-geometry'],
};

function createDefaultPrefsClone(): WorkspacePreferencesV2 {
  return {
    ...DEFAULT_WORKSPACE_PREFERENCES_V2,
    splitterCols: { ...DEFAULT_WORKSPACE_PREFERENCES_V2.splitterCols },
    recentFiles: [...DEFAULT_WORKSPACE_PREFERENCES_V2.recentFiles],
    pinnedWorkshopIds: [...DEFAULT_WORKSPACE_PREFERENCES_V2.pinnedWorkshopIds],
  };
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function clampFontSizePt(val: unknown): WorkspaceFontSizePt {
  if (typeof val === 'number' && Number.isFinite(val)) {
    if ((ALLOWED_FONT_SIZES_PT as readonly number[]).includes(val)) {
      return val as WorkspaceFontSizePt;
    }
    // Snap numeric values to nearest allowed font size.
    let best: WorkspaceFontSizePt = ALLOWED_FONT_SIZES_PT[0];
    let bestDiff = Math.abs(val - best);
    for (const candidate of ALLOWED_FONT_SIZES_PT) {
      const diff = Math.abs(val - candidate);
      if (diff < bestDiff) {
        best = candidate;
        bestDiff = diff;
      }
    }
    return best;
  }
  return DEFAULT_WORKSPACE_PREFERENCES_V2.fontSizePt;
}

function clampTheme(val: unknown): UiThemeId {
  if (typeof val === 'string' && (ALLOWED_UI_THEMES as readonly string[]).includes(val)) {
    return val as UiThemeId;
  }
  return DEFAULT_WORKSPACE_PREFERENCES_V2.theme;
}

function clampUniqueStrings(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    let candidate: string | null = null;
    if (typeof item === 'string') {
      candidate = item.trim();
    } else if (
      item !== null &&
      typeof item === 'object' &&
      'filename' in item &&
      typeof (item as { filename?: unknown }).filename === 'string'
    ) {
      // Support migrating legacy v1 `{ filename, titleRu, openedAt }` entries.
      candidate = (item as { filename: string }).filename.trim();
    }
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    out.push(candidate);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function clampWorkspacePreferencesV2(raw: unknown): WorkspacePreferencesV2 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultPrefsClone();
  }
  const obj = raw as Record<string, unknown>;
  const inspectorCollapsed =
    typeof obj.inspectorCollapsed === 'boolean'
      ? obj.inspectorCollapsed
      : DEFAULT_WORKSPACE_PREFERENCES_V2.inspectorCollapsed;

  // Accept either `splitterCols` (v2) or `panelCols` (legacy v1)
  const rawCols =
    obj.splitterCols && typeof obj.splitterCols === 'object'
      ? (obj.splitterCols as Record<string, unknown>)
      : obj.panelCols && typeof obj.panelCols === 'object'
        ? (obj.panelCols as Record<string, unknown>)
        : null;
  const rawCanvas =
    rawCols && typeof rawCols.canvas === 'number' && Number.isFinite(rawCols.canvas)
      ? rawCols.canvas
      : DEFAULT_WORKSPACE_PREFERENCES_V2.splitterCols.canvas;
  const rawCode =
    rawCols && typeof rawCols.code === 'number' && Number.isFinite(rawCols.code)
      ? rawCols.code
      : DEFAULT_WORKSPACE_PREFERENCES_V2.splitterCols.code;
  const splitterCols = clampSplitterColumns(rawCanvas, rawCode, inspectorCollapsed);

  const hasPinnedField = Object.prototype.hasOwnProperty.call(obj, 'pinnedWorkshopIds');
  const pinnedWorkshopIds = hasPinnedField
    ? clampUniqueStrings(obj.pinnedWorkshopIds, MAX_PINNED_WORKSHOPS)
    : [...DEFAULT_WORKSPACE_PREFERENCES_V2.pinnedWorkshopIds];

  return {
    schemaVersion: WORKSPACE_PREFS_SCHEMA_VERSION,
    theme: clampTheme(obj.theme),
    fontSizePt: clampFontSizePt(obj.fontSizePt),
    softWrap:
      typeof obj.softWrap === 'boolean'
        ? obj.softWrap
        : DEFAULT_WORKSPACE_PREFERENCES_V2.softWrap,
    inspectorCollapsed,
    splitterCols,
    devtoolsEnabled:
      typeof obj.devtoolsEnabled === 'boolean'
        ? obj.devtoolsEnabled
        : DEFAULT_WORKSPACE_PREFERENCES_V2.devtoolsEnabled,
    recentFiles: clampUniqueStrings(obj.recentFiles, MAX_RECENT_FILES),
    pinnedWorkshopIds,
  };
}

export function loadWorkspacePreferencesV2(
  storage?: StorageLike | null
): LoadWorkspacePreferencesResult {
  const store = resolveStorage(storage);
  if (!store) {
    return {
      ok: true,
      prefs: createDefaultPrefsClone(),
      source: 'defaults',
      corruptJson: false,
    };
  }

  let rawV2: string | null = null;
  try {
    rawV2 = store.getItem(WORKSPACE_PREFS_V2_KEY);
  } catch (err) {
    return {
      ok: false,
      prefs: createDefaultPrefsClone(),
      source: 'defaults',
      corruptJson: false,
      errorRu: `Не удалось прочитать настройки v2: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (rawV2 !== null) {
    try {
      const parsed: unknown = JSON.parse(rawV2);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          ok: false,
          prefs: createDefaultPrefsClone(),
          source: 'defaults',
          corruptJson: true,
          errorRu: 'Повреждён формат настроек v2 (ожидается JSON-объект). Применены значения по умолчанию.',
        };
      }
      return {
        ok: true,
        prefs: clampWorkspacePreferencesV2(parsed),
        source: 'v2',
        corruptJson: false,
      };
    } catch {
      return {
        ok: false,
        prefs: createDefaultPrefsClone(),
        source: 'defaults',
        corruptJson: true,
        errorRu: 'Повреждён JSON настроек v2. Применены значения по умолчанию без перезаписи буфера.',
      };
    }
  }

  // Fallback: migrate legacy v1 keys gracefully when v2 is absent
  let rawLegacyEframe: string | null = null;
  let rawLegacyPinned: string | null = null;
  try {
    rawLegacyEframe = store.getItem(LEGACY_EFRAME_STORAGE_KEY);
    rawLegacyPinned = store.getItem(LEGACY_PINNED_WORKSHOPS_KEY);
  } catch {
    return {
      ok: true,
      prefs: createDefaultPrefsClone(),
      source: 'defaults',
      corruptJson: false,
    };
  }

  if (rawLegacyEframe === null && rawLegacyPinned === null) {
    return {
      ok: true,
      prefs: createDefaultPrefsClone(),
      source: 'defaults',
      corruptJson: false,
    };
  }

  let merged: Record<string, unknown> = {};
  let hadCorruptLegacy = false;

  if (rawLegacyEframe !== null) {
    try {
      const parsedEframe: unknown = JSON.parse(rawLegacyEframe);
      if (parsedEframe && typeof parsedEframe === 'object' && !Array.isArray(parsedEframe)) {
        merged = { ...(parsedEframe as Record<string, unknown>) };
      } else {
        hadCorruptLegacy = true;
      }
    } catch {
      hadCorruptLegacy = true;
    }
  }

  if (rawLegacyPinned !== null) {
    try {
      const parsedPinned: unknown = JSON.parse(rawLegacyPinned);
      if (Array.isArray(parsedPinned)) {
        merged.pinnedWorkshopIds = parsedPinned;
      } else {
        hadCorruptLegacy = true;
      }
    } catch {
      hadCorruptLegacy = true;
    }
  }

  if (hadCorruptLegacy && Object.keys(merged).length === 0) {
    return {
      ok: false,
      prefs: createDefaultPrefsClone(),
      source: 'defaults',
      corruptJson: true,
      errorRu: 'Повреждён JSON устаревших настроек v1. Применены значения по умолчанию.',
    };
  }

  return {
    ok: !hadCorruptLegacy,
    prefs: clampWorkspacePreferencesV2(merged),
    source: 'migrated-v1',
    corruptJson: hadCorruptLegacy,
    errorRu: hadCorruptLegacy
      ? 'Часть устаревших настроек v1 повреждена; валидные поля перенесены в v2.'
      : undefined,
  };
}

export function saveWorkspacePreferencesV2(
  prefs: WorkspacePreferencesV2,
  storage?: StorageLike | null
): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  const sanitized = clampWorkspacePreferencesV2(prefs);
  try {
    store.setItem(WORKSPACE_PREFS_V2_KEY, JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

/**
 * Resets ONLY workspace preference keys (v2 + legacy v1).
 * NEVER clears storage wholesale and NEVER touches `.tex` source buffers or disk files.
 */
export function resetWorkspacePreferencesToDefaults(
  storage?: StorageLike | null
): WorkspacePreferencesV2 {
  const store = resolveStorage(storage);
  if (store) {
    // Preserve user-authored customSnippets living inside LEGACY_EFRAME_STORAGE_KEY.
    let preservedSnippets: unknown[] | null = null;
    try {
      const legacyRaw = store.getItem(LEGACY_EFRAME_STORAGE_KEY);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Record<string, unknown> | null;
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.customSnippets) && parsed.customSnippets.length > 0) {
          preservedSnippets = parsed.customSnippets;
        }
      }
    } catch {
      preservedSnippets = null;
    }

    for (const key of [WORKSPACE_PREFS_V2_KEY, LEGACY_PINNED_WORKSHOPS_KEY]) {
      try {
        store.removeItem(key);
      } catch {
        // Ignore storage removal errors in restricted webviews.
      }
    }

    try {
      if (preservedSnippets) {
        store.setItem(
          LEGACY_EFRAME_STORAGE_KEY,
          JSON.stringify({ customSnippets: preservedSnippets })
        );
      } else {
        store.removeItem(LEGACY_EFRAME_STORAGE_KEY);
      }
    } catch {
      // Ignore storage write/removal errors in restricted webviews.
    }
  }
  return createDefaultPrefsClone();
}
