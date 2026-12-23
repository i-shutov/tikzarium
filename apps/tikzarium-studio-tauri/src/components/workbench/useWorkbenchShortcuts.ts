import { useEffect } from 'react';
import { matchesPhysicalKey } from '../../domain/keyboardShortcuts';
import { isImeComposingEvent } from '../StudioModalShell';

export interface UseWorkbenchShortcutsOptions {
  enabled: boolean;
  embedMode?: 'modal' | 'inline';
  capture?: boolean;
  modalGuardOpen?: boolean;
  allowUndoInEditor?: boolean;
  editorRef?: React.RefObject<HTMLTextAreaElement | null>;
  onBuild?: () => void;
  onSave?: () => void;
  onOpen?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onFind?: () => void;
  onGoto?: () => void;
  onToggleWrap?: () => void;
  onCommentToggle?: () => void;
  onHelp?: () => void;
  onClose?: () => void;
  onEscapeOverlay?: () => boolean;
}

/**
 * Shared layout-independent (`ev.code`) keyboard shortcut hook for
 * secondary domain workbenches (`Asymptote`, `Typst`, `UML`, `BPMN`).
 */
export function useWorkbenchShortcuts({
  enabled,
  embedMode = 'modal',
  capture = true,
  modalGuardOpen = false,
  allowUndoInEditor = false,
  editorRef,
  onBuild,
  onSave,
  onOpen,
  onUndo,
  onRedo,
  onFind,
  onGoto,
  onToggleWrap,
  onCommentToggle,
  onHelp,
  onClose,
  onEscapeOverlay,
}: UseWorkbenchShortcutsOptions): void {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (isImeComposingEvent(ev)) return;
      const inlineModalOpen =
        embedMode === 'inline' && Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));

      if (ev.key === 'Escape') {
        if (inlineModalOpen) return;
        if (onEscapeOverlay?.()) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
        if (embedMode !== 'inline' && !modalGuardOpen && onClose) {
          ev.preventDefault();
          ev.stopPropagation();
          onClose();
        }
        return;
      }

      if (ev.key === 'F1' && onHelp) {
        if (inlineModalOpen) return;
        ev.preventDefault();
        ev.stopPropagation();
        onHelp();
        return;
      }

      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
        if (onToggleWrap && matchesPhysicalKey(ev, 'KeyZ', 'z')) {
          if (inlineModalOpen) return;
          ev.preventDefault();
          ev.stopPropagation();
          onToggleWrap();
        }
        return;
      }

      if (!(ev.ctrlKey || ev.metaKey)) return;

      if (ev.key === 'Enter' && !ev.altKey && onBuild) {
        if (inlineModalOpen) return;
        ev.preventDefault();
        ev.stopPropagation();
        onBuild();
        return;
      }

      if (onSave && !ev.shiftKey && !ev.altKey && matchesPhysicalKey(ev, 'KeyS', 's')) {
        if (inlineModalOpen) return;
        ev.preventDefault();
        ev.stopPropagation();
        onSave();
        return;
      }

      if (onOpen && !ev.shiftKey && !ev.altKey && matchesPhysicalKey(ev, 'KeyO', 'o')) {
        if (modalGuardOpen || inlineModalOpen) return;
        ev.preventDefault();
        ev.stopPropagation();
        onOpen();
        return;
      }

      if (onFind && !ev.shiftKey && !ev.altKey && matchesPhysicalKey(ev, 'KeyF', 'f')) {
        if (inlineModalOpen) return;
        ev.preventDefault();
        ev.stopPropagation();
        onFind();
        return;
      }

      if (onGoto && !ev.shiftKey && !ev.altKey && matchesPhysicalKey(ev, 'KeyG', 'g')) {
        if (inlineModalOpen) return;
        ev.preventDefault();
        ev.stopPropagation();
        onGoto();
        return;
      }

      if (onCommentToggle && matchesPhysicalKey(ev, 'Slash', '/') && editorRef?.current && ev.target === editorRef.current) {
        ev.preventDefault();
        ev.stopPropagation();
        onCommentToggle();
        return;
      }

      const target = ev.target as HTMLElement | null;
      const inEditor = Boolean(editorRef?.current && target === editorRef.current);
      const inSecondaryInput =
        !inEditor &&
        (target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement ||
          Boolean(target?.isContentEditable));
      const inBlockedInput =
        inSecondaryInput || (!allowUndoInEditor && inEditor);
      if (inBlockedInput || ev.altKey || inlineModalOpen) return;

      if (matchesPhysicalKey(ev, 'KeyZ', 'z')) {
        if (ev.shiftKey) {
          if (onRedo) {
            ev.preventDefault();
            ev.stopPropagation();
            onRedo();
          }
        } else if (onUndo) {
          ev.preventDefault();
          ev.stopPropagation();
          onUndo();
        }
      } else if (onRedo && !ev.shiftKey && matchesPhysicalKey(ev, 'KeyY', 'y')) {
        ev.preventDefault();
        ev.stopPropagation();
        onRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown, capture);
    return () => window.removeEventListener('keydown', handleKeyDown, capture);
  }, [
    allowUndoInEditor,
    capture,
    editorRef,
    embedMode,
    enabled,
    modalGuardOpen,
    onBuild,
    onClose,
    onCommentToggle,
    onEscapeOverlay,
    onFind,
    onGoto,
    onHelp,
    onOpen,
    onRedo,
    onSave,
    onToggleWrap,
    onUndo,
  ]);
}
