import React from 'react';
import type { DataDependencyAuditEntry } from '../../domain/packageCanvasSemantics';
import type { TauriDataDependencyStatusDto } from '../../domain/tauriNativeBridge';

export interface InspectorDataDependenciesCardProps {
  dataAuditEntries: DataDependencyAuditEntry[];
  dataDependencyStatuses: TauriDataDependencyStatusDto[];
  dataDependencyLoading: boolean;
  onRefreshDataDependencies?: () => void;
  onJumpToLine: (line: number) => void;
}

/**
 * MOD-03: Extracted SC-DATA external table dependency containment & SHA-256
 * freshness audit card from InspectorAndHelpPane.tsx.
 */
export const InspectorDataDependenciesCard: React.FC<InspectorDataDependenciesCardProps> = ({
  dataAuditEntries,
  dataDependencyStatuses,
  dataDependencyLoading,
  onRefreshDataDependencies,
  onJumpToLine,
}) => {
  if (dataAuditEntries.length === 0 && dataDependencyStatuses.length === 0) {
    return null;
  }
  const matchedPaths = new Set(dataAuditEntries.map((e) => e.path));
  const statusesByPath = new Map(dataDependencyStatuses.map((status) => [status.path, status]));
  const unmatchedStatuses = dataDependencyStatuses.filter((it) => !matchedPaths.has(it.path));
  const badgeClassFor = (status?: TauriDataDependencyStatusDto['status']) =>
    status === 'FRESH'
      ? 'text-[var(--tz-ok)] border-[var(--tz-ok-border)] bg-[var(--tz-ok-bg)]'
      : status === 'STALE'
        ? 'text-[var(--tz-warn)] border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)]'
        : status === 'MISSING' || status === 'UNSAFE_PATH' || status === 'TOO_LARGE'
          ? 'text-[var(--tz-err)] border-[var(--tz-err-border)] bg-[var(--tz-err-bg)]'
          : 'text-[var(--tz-muted)] border-[var(--tz-outline)] bg-[var(--tz-inset)]';

  const badgeLabelFor = (status?: TauriDataDependencyStatusDto['status']) => {
    switch (status) {
      case 'FRESH':
        return 'Актуален';
      case 'STALE':
        return 'Изменён';
      case 'UNBUILT':
        return 'Не собирался';
      case 'MISSING':
        return 'Не найден';
      case 'UNSAFE_PATH':
        return 'Небезопасный путь';
      case 'TOO_LARGE':
        return 'Лимит превышен';
      default:
        return status ?? '—';
    }
  };

  return (
    <div
      data-testid="inspector-data-audit"
      className="p-3 bg-[var(--tz-window)] text-[11px] flex flex-col gap-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold text-[var(--tz-text)]">
          Файлы данных таблицы ({dataAuditEntries.length + unmatchedStatuses.length})
        </div>
        {onRefreshDataDependencies && (
          <button
            type="button"
            disabled={dataDependencyLoading}
            title={
              dataDependencyLoading
                ? 'Выполняется проверка контрольных сумм файлов данных…'
                : 'Перепроверить контрольные суммы (SHA-256) файлов данных'
            }
            onClick={onRefreshDataDependencies}
            className="px-2 py-0.5 rounded text-[11px] font-medium border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] disabled:opacity-50"
          >
            {dataDependencyLoading ? 'Проверка…' : 'Проверить файлы'}
          </button>
        )}
      </div>
      {dataAuditEntries.map((entry, idx) => {
        const statusItem = entry.conditional ? undefined : statusesByPath.get(entry.path);
        const unknownDetail = entry.conditional
          ? 'Исходник TeX содержит ссылку в условной ветке или непрозрачном фрагменте. Статическая проверка не определяет, загружался ли файл.'
          : undefined;
        return (
          <div
            key={`${entry.path}-${idx}`}
            data-dependency-path={entry.path}
            data-dependency-line={entry.lineNumber}
            className="flex flex-col gap-0.5 py-1 border-t border-[var(--tz-outline)]/60 first:border-t-0"
          >
            <div className="flex items-center justify-between gap-2 tabular-nums">
              <span
                className={
                  !entry.isRelativeSafe ? 'text-[var(--tz-err)] truncate'
                    : entry.conditional ? 'text-[var(--tz-muted)] truncate' : 'text-[var(--tz-ok)] truncate'
                }
                title={entry.violationRu ?? unknownDetail ?? statusItem?.detailRu ?? entry.command}
              >
                {entry.path}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {entry.conditional ? (
                  <span data-dependency-status="UNKNOWN" title={unknownDetail}
                    className={`px-1 py-0 rounded border text-[11px] font-semibold ${badgeClassFor()}`}>
                    Неизвестно (UNKNOWN)
                  </span>
                ) : statusItem && (
                  <span
                    data-dependency-status={statusItem.status}
                    title={statusItem.detailRu}
                    className={`px-1 py-0 rounded border text-[11px] font-semibold ${badgeClassFor(statusItem.status)}`}
                  >
                    {badgeLabelFor(statusItem.status)}
                  </span>
                )}
                <button
                  type="button"
                  title={`Перейти к строке ${entry.lineNumber} в редакторе`}
                  onClick={() => onJumpToLine(entry.lineNumber)}
                  className="text-[11px] text-[var(--tz-link)] hover:underline"
                >
                  стр.{entry.lineNumber}
                </button>
              </div>
            </div>
            {statusItem && (statusItem.sha256 || statusItem.bytes !== null) && (
              <div
                className="text-[11px] font-mono text-[var(--tz-muted)] truncate tabular-nums"
                title={statusItem.sha256 ?? statusItem.detailRu}
              >
                {statusItem.sha256 ? `sha256: ${statusItem.sha256.slice(0, 12)}…` : ''}
                {statusItem.bytes !== null ? ` · ${statusItem.bytes} Б` : ''}
              </div>
            )}
          </div>
        );
      })}
      {unmatchedStatuses.map((statusItem) => (
        <div
          key={`unmatched-${statusItem.path}`}
          className="flex flex-col gap-0.5 py-1 border-t border-[var(--tz-outline)]/60"
        >
          <div className="flex items-center justify-between gap-2 tabular-nums">
            <span className="text-[var(--tz-text)] truncate" title={statusItem.detailRu}>
              {statusItem.path}
            </span>
            <span
              title={statusItem.detailRu}
              className={`px-1 py-0 rounded border text-[11px] font-semibold shrink-0 ${badgeClassFor(statusItem.status)}`}
            >
              {badgeLabelFor(statusItem.status)}
            </span>
          </div>
          {(statusItem.sha256 || statusItem.bytes !== null) && (
            <div
              className="text-[11px] font-mono text-[var(--tz-muted)] truncate tabular-nums"
              title={statusItem.sha256 ?? statusItem.detailRu}
            >
              {statusItem.sha256 ? `sha256: ${statusItem.sha256.slice(0, 12)}…` : ''}
              {statusItem.bytes !== null ? ` · ${statusItem.bytes} Б` : ''}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
