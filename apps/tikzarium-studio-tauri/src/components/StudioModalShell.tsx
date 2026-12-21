import React, { useEffect, useRef } from 'react';

/**
 * MOD-15: Shared accessible modal shell, focus trap, focus restoration,
 * and IME-safe Escape/keyboard guard for TikZarium Studio dialogs.
 */

export const MODAL_FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function isImeComposingEvent(ev: KeyboardEvent | React.KeyboardEvent): boolean {
  if ('nativeEvent' in ev) {
    return Boolean(ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229);
  }
  return Boolean(ev.isComposing || ev.keyCode === 229);
}

export interface UseModalFocusAndEscapeOptions {
  open: boolean;
  onClose: () => void;
  containerRef: React.RefObject<HTMLElement | null>;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

function getVisibleFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE_SELECTOR);
  const visible: HTMLElement[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (el.getClientRects().length > 0) {
      visible.push(el);
    }
  }
  return visible;
}

const activeModalStack: symbol[] = [];

export function useModalFocusAndEscape({
  open,
  onClose,
  containerRef,
  initialFocusRef,
}: UseModalFocusAndEscapeOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const previousActiveRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const modalToken = Symbol('studio-modal');
    activeModalStack.push(modalToken);

    previousActiveRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const rafId = requestAnimationFrame(() => {
      if (activeModalStack[activeModalStack.length - 1] !== modalToken) return;
      const initial = initialFocusRef?.current;
      if (initial && initial.isConnected) {
        initial.focus();
        return;
      }
      const container = containerRef.current;
      if (!container) return;
      const focusables = getVisibleFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    });

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (activeModalStack[activeModalStack.length - 1] !== modalToken) return;

      if (ev.key === 'Escape') {
        // Never dismiss a dialog while an IME composition/candidate list is active.
        if (isImeComposingEvent(ev)) return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }

      if (ev.key === 'Tab') {
        const container = containerRef.current;
        if (!container) return;
        const focusables = getVisibleFocusableElements(container);
        if (focusables.length === 0) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          container.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (ev.shiftKey) {
          if (active === first || !active || !container.contains(active)) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            last.focus();
          }
        } else if (active === last || !active || !container.contains(active)) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      const idx = activeModalStack.lastIndexOf(modalToken);
      if (idx !== -1) activeModalStack.splice(idx, 1);
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown, true);
      const prev = previousActiveRef.current;
      previousActiveRef.current = null;
      if (prev && prev.isConnected) {
        requestAnimationFrame(() => {
          if (prev.isConnected) prev.focus();
        });
      }
    };
  }, [open, containerRef, initialFocusRef]);
}

export interface StudioModalShellProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
  panelClassName?: string;
  testId?: string;
  closeOnBackdropClick?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

export const StudioModalShell: React.FC<StudioModalShellProps> = ({
  open,
  onClose,
  children,
  ariaLabel,
  ariaLabelledBy,
  className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4',
  panelClassName = 'w-full max-w-2xl max-h-[88vh] flex flex-col rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] shadow-xl overflow-hidden',
  testId,
  closeOnBackdropClick = false,
  initialFocusRef,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useModalFocusAndEscape({
    open,
    onClose,
    containerRef: panelRef,
    initialFocusRef,
  });

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      data-testid={testId}
      className={className}
      onClick={closeOnBackdropClick ? onClose : undefined}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={panelClassName}
        onClick={closeOnBackdropClick ? (e) => e.stopPropagation() : undefined}
      >
        {children}
      </div>
    </div>
  );
};
