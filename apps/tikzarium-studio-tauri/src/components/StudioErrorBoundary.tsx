import React from 'react';

interface StudioErrorBoundaryState {
  error: Error | null;
}

/**
 * Top-level React ErrorBoundary preventing blank/empty windows on unexpected
 * runtime rendering failures. Never modifies user files or localStorage.
 */
export class StudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  StudioErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): StudioErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[StudioErrorBoundary]', error, info.componentStack);
  }

  private handleRecover = (): void => {
    this.setState({ error: null });
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const message = error.message || String(error);
    return (
      <div
        role="alert"
        data-testid="studio-error-boundary"
        className="h-full w-full flex items-center justify-center p-6 bg-[var(--tz-panel)] text-[var(--tz-text)]"
      >
        <div className="w-full max-w-lg rounded-lg border border-[var(--tz-err-border)] bg-[var(--tz-window)] p-5 shadow-2xl space-y-3">
          <h1 className="text-sm font-semibold text-[var(--tz-err)]">
            Произошла непредвиденная ошибка интерфейса
          </h1>
          <p className="text-xs text-[var(--tz-muted)] leading-relaxed">
            Ваши файлы на диске не затронуты. Попробуйте восстановить окно студии или перезагрузить интерфейс.
          </p>
          <pre className="max-h-36 overflow-auto rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] p-2.5 text-[11px] font-mono whitespace-pre-wrap break-words text-[var(--tz-text)]">
            {message.slice(0, 800)}
          </pre>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRecover}
              className="h-8 px-3 rounded bg-[var(--tz-accent)] text-white text-xs font-medium hover:opacity-95"
            >
              Восстановить студию
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="h-8 px-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] text-[var(--tz-text)] text-xs hover:bg-[var(--tz-hover)]"
            >
              Перезагрузить окно
            </button>
          </div>
        </div>
      </div>
    );
  }
}
