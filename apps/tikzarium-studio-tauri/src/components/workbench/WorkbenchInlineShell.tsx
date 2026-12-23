import React from 'react';
import { X } from 'lucide-react';

export interface WorkbenchInlineShellProps {
  embedMode?: 'modal' | 'inline';
  testId?: string;
  modalTestId?: string;
  ariaLabel?: string;
  frameRef?: React.Ref<HTMLDivElement>;
  hidden?: boolean;
  icon: React.ReactNode;
  titleRu: string;
  filename?: string;
  filenameTitle?: string;
  isDirty?: boolean;
  lineEnding?: string;
  statusBadge?: React.ReactNode;
  toolbarLeft?: React.ReactNode;
  toolbarRight?: React.ReactNode;
  subToolbar?: React.ReactNode;
  notice?: React.ReactNode;
  statusLeft?: React.ReactNode;
  statusCenter?: React.ReactNode;
  statusRight?: React.ReactNode;
  onClose?: () => void;
  children: React.ReactNode;
}

/**
 * Shared visual frame uniting secondary scientific/domain workbenches
 * (`Asymptote`, `Typst / CeTZ`, `UML 2.5`, `BPMN 2.0`) with the main `LaTeX / TikZ` studio.
 */
export const WorkbenchInlineShell: React.FC<WorkbenchInlineShellProps> = ({
  embedMode = 'modal',
  testId,
  modalTestId,
  ariaLabel,
  frameRef,
  hidden = false,
  icon,
  titleRu,
  filename,
  filenameTitle,
  isDirty = false,
  lineEnding,
  statusBadge,
  toolbarLeft,
  toolbarRight,
  subToolbar,
  notice,
  statusLeft,
  statusCenter,
  statusRight,
  onClose,
  children,
}) => {
  const isInline = embedMode === 'inline';

  const frame = (
    <div
      ref={frameRef}
      tabIndex={-1}
      data-testid={testId}
      role={isInline ? 'region' : undefined}
      aria-label={isInline ? (ariaLabel ?? titleRu) : undefined}
      className={
        hidden
          ? 'hidden'
          : isInline
            ? 'w-full h-full min-h-0 flex-1 flex flex-col bg-[var(--tz-window)] text-[var(--tz-text)] overflow-hidden outline-none'
            : 'w-[96vw] max-w-[1520px] h-[92vh] flex flex-col rounded-md border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] shadow-2xl overflow-hidden outline-none'
      }
    >
      {/* Unified single-row header toolbar */}
      <header className="tz-toolbar justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <span className="text-[var(--tz-link)] shrink-0">{icon}</span>
          <span className="font-semibold text-[13px] text-[var(--tz-text)] whitespace-nowrap">
            {titleRu}
          </span>
          {filename && (
            <span
              className="tz-badge text-[var(--tz-text)] max-w-[210px] truncate"
              title={filenameTitle ?? filename}
            >
              <span className="truncate">{filename}</span>
              {isDirty && (
                <span className="text-[var(--tz-warn)] font-bold" title="Есть несохранённые правки">
                  ●
                </span>
              )}
            </span>
          )}
          {lineEnding && (
            <span className="tz-badge tabular-nums hidden md:inline-flex">{lineEnding}</span>
          )}
          {statusBadge}
          {toolbarLeft}
        </div>
        <div className="ml-auto flex items-center gap-1.5 shrink-0">
          {toolbarRight}
          {!isInline && onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Закрыть (Esc)"
              aria-label={`Закрыть ${titleRu}`}
              className="tz-btn w-7 px-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Optional secondary toolbar (templates / insert palette) */}
      {subToolbar}

      {/* Optional slim trust / engine / confirmation banner */}
      {notice}

      {/* Main workspace split */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>

      {/* Unified single-row status bar */}
      <div className="tz-status-bar">
        <div className="flex items-center gap-2 min-w-0 truncate">{statusLeft}</div>
        {statusCenter && <div className="truncate text-[var(--tz-text)]/80">{statusCenter}</div>}
        <div className="hidden lg:flex items-center gap-2 shrink-0">{statusRight}</div>
      </div>
    </div>
  );

  if (isInline || hidden) {
    return frame;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel ?? titleRu}
      data-testid={modalTestId}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-2"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget && onClose) onClose();
      }}
    >
      {frame}
    </div>
  );
};
