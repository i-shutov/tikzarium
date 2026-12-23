import { useCallback, useMemo, useRef, useState } from 'react';

export interface WorkbenchHistoryEntry {
  text: string;
  caret: number;
  labelRu: string;
}

export interface WorkbenchHistoryState {
  entries: WorkbenchHistoryEntry[];
  index: number;
  savedText: string;
  lineEnding: 'LF' | 'CRLF';
  revision: number;
}

export function detectLineEnding(text: string): 'LF' | 'CRLF' {
  return text.includes('\r\n') ? 'CRLF' : 'LF';
}

export function createWorkbenchHistory(
  initialText: string,
  labelRu = 'Начальное состояние',
  lineEnding?: 'LF' | 'CRLF'
): WorkbenchHistoryState {
  return {
    entries: [{ text: initialText, caret: 0, labelRu }],
    index: 0,
    savedText: initialText,
    lineEnding: lineEnding ?? detectLineEnding(initialText),
    revision: 0,
  };
}

export function pushWorkbenchHistory(
  state: WorkbenchHistoryState,
  nextText: string,
  caret: number,
  labelRu: string,
  maxEntries = 100
): WorkbenchHistoryState {
  const current = state.entries[state.index];
  if (current && current.text === nextText) return state;
  const trimmed = state.entries.slice(0, state.index + 1);
  trimmed.push({ text: nextText, caret, labelRu });
  const overflow = Math.max(0, trimmed.length - maxEntries);
  const entries = overflow > 0 ? trimmed.slice(overflow) : trimmed;
  return {
    ...state,
    entries,
    index: entries.length - 1,
    revision: state.revision + 1,
  };
}

export function undoWorkbenchHistory(state: WorkbenchHistoryState): WorkbenchHistoryState {
  if (state.index <= 0) return state;
  return {
    ...state,
    index: state.index - 1,
    revision: state.revision + 1,
  };
}

export function redoWorkbenchHistory(state: WorkbenchHistoryState): WorkbenchHistoryState {
  if (state.index >= state.entries.length - 1) return state;
  return {
    ...state,
    index: state.index + 1,
    revision: state.revision + 1,
  };
}

export function useWorkbenchDocument(initialText: string, initialLabelRu = 'Начальное состояние') {
  const [history, setHistory] = useState<WorkbenchHistoryState>(() =>
    createWorkbenchHistory(initialText, initialLabelRu)
  );
  const docEpochRef = useRef(0);
  const buildTicketRef = useRef(0);

  const currentEntry = history.entries[history.index] ?? { text: '', caret: 0, labelRu: '' };
  const isDirty = currentEntry.text !== history.savedText;
  const canUndo = history.index > 0;
  const canRedo = history.index < history.entries.length - 1;

  const commit = useCallback((nextText: string, labelRu: string, caret = 0) => {
    setHistory((prev) => pushWorkbenchHistory(prev, nextText, caret, labelRu));
  }, []);

  const undo = useCallback(() => {
    setHistory((prev) => undoWorkbenchHistory(prev));
  }, []);

  const redo = useCallback(() => {
    setHistory((prev) => redoWorkbenchHistory(prev));
  }, []);

  const loadSource = useCallback(
    (nextText: string, labelRu = 'Открыт документ', lineEnding?: 'LF' | 'CRLF') => {
      docEpochRef.current += 1;
      buildTicketRef.current += 1;
      setHistory(createWorkbenchHistory(nextText, labelRu, lineEnding));
    },
    []
  );

  const markSaved = useCallback((savedText?: string) => {
    setHistory((prev) => {
      const current = prev.entries[prev.index]?.text ?? prev.savedText;
      return { ...prev, savedText: savedText ?? current };
    });
  }, []);

  const invalidateBuild = useCallback(() => {
    buildTicketRef.current += 1;
    return buildTicketRef.current;
  }, []);

  return useMemo(
    () => ({
      history,
      source: currentEntry.text,
      caret: currentEntry.caret,
      revision: history.revision,
      lineEnding: history.lineEnding,
      isDirty,
      canUndo,
      canRedo,
      docEpochRef,
      buildTicketRef,
      commit,
      undo,
      redo,
      loadSource,
      markSaved,
      invalidateBuild,
    }),
    [
      canRedo,
      canUndo,
      commit,
      currentEntry.caret,
      currentEntry.text,
      history,
      invalidateBuild,
      isDirty,
      loadSource,
      markSaved,
      redo,
      undo,
    ]
  );
}
