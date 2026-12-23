import React from 'react';
import { HardDrive, ShieldAlert, X } from 'lucide-react';

export interface ElevatedPrivilegeBannerProps {
  notice: string;
}

/** Persistent honest warning when the Studio runs under elevated Windows Administrator rights. */
export const ElevatedPrivilegeBanner: React.FC<ElevatedPrivilegeBannerProps> = ({ notice }) => (
  <div
    role="status"
    data-testid="elevated-privilege-banner"
    className="px-4 py-1 bg-[var(--tz-warn-bg)] border-b border-[var(--tz-warn-border)] text-[11px] flex items-center gap-2 text-[var(--tz-warn)] shrink-0"
  >
    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
    <span className="leading-tight">{notice}</span>
  </div>
);

export interface ExternalDiskConflictInfo {
  docId?: string;
  filename: string;
  path?: string;
  diskSource: string;
  updatedAt?: string;
  externalEditor: string;
}

export interface ExternalDiskConflictBannerProps {
  conflict: ExternalDiskConflictInfo;
  onCompareDiff: () => void;
  onReloadFromDisk: () => void;
  onKeepBuffer: () => void;
}

/** Banner shown when the OS file watcher detects an external edit to the open document. */
export const ExternalDiskConflictBanner: React.FC<ExternalDiskConflictBannerProps> = ({
  conflict,
  onCompareDiff,
  onReloadFromDisk,
  onKeepBuffer,
}) => (
  <div
    role="alert"
    data-testid="external-disk-banner"
    className="px-4 py-1.5 bg-[var(--tz-warn-bg)] border-b border-[var(--tz-warn-border)] text-xs flex flex-wrap items-center justify-between gap-2 shrink-0"
  >
    <div className="flex items-center gap-2 text-[var(--tz-warn)]">
      <HardDrive className="w-3.5 h-3.5 shrink-0" />
      <span>
        Файл <code className="font-mono">{conflict.filename}</code> изменён на диске внешним редактором ({conflict.externalEditor})
      </span>
    </div>
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={onCompareDiff}
        className="px-2.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] border border-[var(--tz-outline)] whitespace-nowrap"
      >
        Сравнить Diff
      </button>
      <button
        type="button"
        onClick={onReloadFromDisk}
        className="px-2.5 py-0.5 rounded bg-[var(--tz-accent)] text-white font-medium whitespace-nowrap"
      >
        Перезагрузить с диска
      </button>
      <button
        type="button"
        onClick={onKeepBuffer}
        className="px-2 py-0.5 text-[var(--tz-muted)] hover:text-[var(--tz-text)] whitespace-nowrap"
      >
        Оставить буфер
      </button>
    </div>
  </div>
);

export interface FloatingToastBannerProps {
  message: string;
  isError: boolean;
  onDismiss: () => void;
}

/** Non-blocking toast pinned above the status bar so it never covers Inspector tabs or header actions. */
export const FloatingToastBanner: React.FC<FloatingToastBannerProps> = ({
  message,
  isError,
  onDismiss,
}) => (
  <div
    role={isError ? 'alert' : 'status'}
    data-testid="floating-toast-banner"
    className={`fixed bottom-9 right-4 z-40 max-w-md px-3 py-2 rounded border shadow-2xl text-xs flex items-start justify-between gap-3 ${
      isError
        ? 'bg-[var(--tz-panel)] border-[var(--tz-err-border)] text-[var(--tz-err)]'
        : 'bg-[var(--tz-panel)]/95 border-[var(--tz-outline)] text-[var(--tz-text)]'
    }`}
  >
    <span className="leading-snug">{message}</span>
    <button
      type="button"
      onClick={onDismiss}
      title="Скрыть уведомление"
      aria-label="Скрыть уведомление"
      className="text-[var(--tz-muted)] hover:text-[var(--tz-text)] shrink-0 mt-0.5"
    >
      <X className="w-3.5 h-3.5" />
    </button>
  </div>
);

export interface StudioStatusBarProps {
  engineLabel: string;
  toolchainReady: boolean;
  filename: string;
  isDirtyDocument: boolean;
  objectCount: number;
  showLineButton: boolean;
  activeLine: number;
  pdfStatusLabel: string;
  pdfStatusToneClass: string;
  onOpenDoctor: () => void;
  onOpenGotoLine: () => void;
}

/** Unified 28px bottom status bar displaying engine health, document state, line, and PDF status. */
export const StudioStatusBar: React.FC<StudioStatusBarProps> = ({
  engineLabel,
  toolchainReady,
  filename,
  isDirtyDocument,
  objectCount,
  showLineButton,
  activeLine,
  pdfStatusLabel,
  pdfStatusToneClass,
  onOpenDoctor,
  onOpenGotoLine,
}) => (
  <footer
    data-testid="app-status-bar"
    className="h-7 shrink-0 px-3 border-t border-[var(--tz-outline)] bg-[var(--tz-window)] flex items-center justify-between gap-3 text-[11.5px] text-[var(--tz-muted)] tabular-nums whitespace-nowrap"
  >
    <div className="flex items-center gap-2 min-w-0">
      <button
        type="button"
        onClick={onOpenDoctor}
        className="inline-flex items-center gap-1 hover:text-[var(--tz-text)]"
        title="Открыть диагностику окружения TeX (Doctor)"
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            toolchainReady ? 'bg-emerald-500' : 'bg-amber-500'
          }`}
        />
        <span>{engineLabel}</span>
      </button>
      <span aria-hidden="true">·</span>
      <span className="truncate text-[var(--tz-text)]">
        {filename}
        {isDirtyDocument ? ' ● не сохранён' : ''}
      </span>
      <span aria-hidden="true" className="hidden sm:inline">
        ·
      </span>
      <span className="hidden sm:inline">Объектов: {objectCount}</span>
    </div>

    <div className="flex items-center gap-2 shrink-0">
      {showLineButton && (
        <button
          type="button"
          onClick={onOpenGotoLine}
          title="Перейти к строке (Ctrl+G)"
          className="hover:text-[var(--tz-text)]"
        >
          Стр. {activeLine}
        </button>
      )}
      <span aria-hidden="true">·</span>
      <span className={pdfStatusToneClass}>{pdfStatusLabel}</span>
    </div>
  </footer>
);
