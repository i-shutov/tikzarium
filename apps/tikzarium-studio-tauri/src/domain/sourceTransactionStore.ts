/**
 * MOD-01: Pure deterministic document history & revision transaction store.
 * Decouples source revision monotonicity, stale-digest guards, redo branch
 * truncation, Undo/Redo, and dirty tracking from App.tsx.
 */
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';
import type { SourcePatchSpan } from './sourcePatchEngine';

export interface SourceHistoryEntry {
  source: string;
  revision: number;
  labelRu: string;
}

export interface SourceTransactionState {
  entries: SourceHistoryEntry[];
  index: number;
  savedRevision: number;
  maxEntries: number;
}

export interface SourceTransactionResult {
  ok: boolean;
  state: SourceTransactionState;
  changed: boolean;
  errorRu?: string;
}

export const DEFAULT_MAX_HISTORY_ENTRIES = 200;

export function createSourceTransactionState(
  initialSource: string,
  labelRu = 'Исходный документ',
  savedRevision = 1,
  initialRevision = 1,
  maxEntries = DEFAULT_MAX_HISTORY_ENTRIES
): SourceTransactionState {
  return {
    entries: [{ source: initialSource, revision: initialRevision, labelRu }],
    index: 0,
    savedRevision,
    maxEntries: Math.max(2, Math.floor(maxEntries)),
  };
}

export function getActiveSourceEntry(state: SourceTransactionState): SourceHistoryEntry {
  return state.entries[Math.max(0, Math.min(state.entries.length - 1, state.index))];
}

export function isSourceTransactionDirty(state: SourceTransactionState): boolean {
  return getActiveSourceEntry(state).revision !== state.savedRevision;
}

export function commitSourceChange(
  state: SourceTransactionState,
  nextSource: string,
  labelRu: string,
  guard?: { expectedRevision?: number; expectedDigest?: string }
): SourceTransactionResult {
  const current = getActiveSourceEntry(state);
  if (guard?.expectedRevision !== undefined && guard.expectedRevision !== current.revision) {
    return {
      ok: false,
      state,
      changed: false,
      errorRu: `Устаревшая ревизия документа: ожидалась #${guard.expectedRevision}, активная #${current.revision}.`,
    };
  }
  if (
    guard?.expectedDigest !== undefined &&
    guard.expectedDigest !== computeSourceDigest(current.source)
  ) {
    return {
      ok: false,
      state,
      changed: false,
      errorRu: 'Устаревший дайджест документа: исходник был изменён другой операцией.',
    };
  }
  if (nextSource === current.source) {
    return { ok: true, state, changed: false };
  }

  const lastEntry = state.entries[state.entries.length - 1];
  const nextRevision = (lastEntry?.revision ?? current.revision) + 1;
  const truncated = state.entries.slice(0, state.index + 1);
  let nextEntries: SourceHistoryEntry[] = [
    ...truncated,
    { source: nextSource, revision: nextRevision, labelRu },
  ];
  let nextIndex = nextEntries.length - 1;

  if (nextEntries.length > state.maxEntries) {
    const dropCount = nextEntries.length - state.maxEntries;
    nextEntries = nextEntries.slice(dropCount);
    nextIndex = Math.max(0, nextEntries.length - 1);
  }

  return {
    ok: true,
    changed: true,
    state: {
      ...state,
      entries: nextEntries,
      index: nextIndex,
    },
  };
}

export function applyCheckedPatchToStore(
  state: SourceTransactionState,
  patch: SourcePatchSpan,
  expectedDigest?: string
): SourceTransactionResult {
  const current = getActiveSourceEntry(state);
  const res = applyCheckedSourcePatch(current.source, patch, expectedDigest);
  if (!res.ok) {
    return {
      ok: false,
      state,
      changed: false,
      errorRu: res.errorRu ?? 'Checked SourcePatch отклонён.',
    };
  }
  return commitSourceChange(state, res.nextSource, patch.descriptionRu, {
    expectedRevision: current.revision,
    expectedDigest: res.beforeDigest,
  });
}

export function undoSourceTransaction(state: SourceTransactionState): SourceTransactionState {
  if (state.index <= 0) return state;
  return { ...state, index: state.index - 1 };
}

export function redoSourceTransaction(state: SourceTransactionState): SourceTransactionState {
  if (state.index >= state.entries.length - 1) return state;
  return { ...state, index: state.index + 1 };
}

export function markSourceTransactionSaved(
  state: SourceTransactionState,
  revision?: number
): SourceTransactionState {
  const targetRev = revision ?? getActiveSourceEntry(state).revision;
  if (targetRev === state.savedRevision) return state;
  return { ...state, savedRevision: targetRev };
}
