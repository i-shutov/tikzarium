import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { TauriDataDependencyStatusDto } from '../../domain/tauriNativeBridge';
import { WORKBENCH_MAX_DEP_PATHS, dependencyBadgeClass } from './workbenchTypes';

export interface WorkbenchDependencyItem {
  key: string;
  displayPath: string;
  resolvedPath: string;
  kindLabel: string;
  line: number;
  rawTarget: string;
  isRelativeSafe: boolean;
}

export interface WorkbenchDependenciesTabProps {
  summaryLabel: string;
  emptyNotice: React.ReactNode;
  saveToCheckNotice: React.ReactNode;
  localDeps: WorkbenchDependencyItem[];
  localDepPaths: string[];
  depStatusByPath: Map<string, TauriDataDependencyStatusDto>;
  depChecking: boolean;
  depErrorRu: string | null;
  nativePath: string | null;
  inTauri: boolean;
  maxPaths?: number;
  refreshButtonTestId?: string;
  onRefresh: () => void;
  onJumpToLine: (line: number, message: string) => void;
  extraFooter?: React.ReactNode;
}

export const WorkbenchDependenciesTab: React.FC<WorkbenchDependenciesTabProps> = ({
  summaryLabel,
  emptyNotice,
  saveToCheckNotice,
  localDeps,
  localDepPaths,
  depStatusByPath,
  depChecking,
  depErrorRu,
  nativePath,
  inTauri,
  maxPaths = WORKBENCH_MAX_DEP_PATHS,
  refreshButtonTestId,
  onRefresh,
  onJumpToLine,
  extraFooter,
}) => {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-[var(--tz-muted)]">{summaryLabel}</span>
        <button
          type="button"
          data-testid={refreshButtonTestId}
          disabled={depChecking || localDeps.length === 0 || !inTauri}
          onClick={onRefresh}
          className="h-6 px-2 inline-flex items-center gap-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] hover:bg-[var(--tz-hover)] disabled:opacity-40 text-[10px]"
        >
          <RefreshCw className={`w-3 h-3 ${depChecking ? 'animate-spin' : ''}`} />
          <span>SHA-256</span>
        </button>
      </div>

      {depErrorRu && (
        <div className="p-2 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)] text-[10.5px]">
          {depErrorRu}
        </div>
      )}

      {localDepPaths.length > maxPaths && (
        <div className="p-2 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)] text-[10.5px]">
          Найдено {localDepPaths.length} локальных зависимостей (лимит: {maxPaths}). Экспорт заблокирован.
        </div>
      )}

      {localDeps.length > 0 && !nativePath && (
        <div className="p-2 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-[10.5px]">
          {saveToCheckNotice}
        </div>
      )}

      {localDeps.length === 0 ? (
        <div className="text-[11px] text-[var(--tz-muted)] py-1">{emptyNotice}</div>
      ) : (
        <div className="space-y-1.5">
          {localDeps.map((dep) => {
            const row = depStatusByPath.get(dep.resolvedPath);
            const uniqueIdx = localDepPaths.indexOf(dep.resolvedPath);
            const statusLabel = !dep.isRelativeSafe
              ? 'UNSAFE_PATH'
              : row?.status ??
                (uniqueIdx >= maxPaths
                  ? 'OVER_LIMIT'
                  : !nativePath
                    ? 'NO_BASE_DIR'
                    : inTauri
                      ? '—'
                      : 'WEB');
            return (
              <div
                key={dep.key}
                className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] truncate">{dep.displayPath}</span>
                  <button
                    type="button"
                    onClick={() => onJumpToLine(dep.line, dep.rawTarget)}
                    className="font-mono text-[10px] text-[var(--tz-link)] hover:underline"
                  >
                    L{dep.line}
                  </button>
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-mono text-[var(--tz-muted)]">{dep.kindLabel}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded border font-mono text-[10.5px] ${dependencyBadgeClass(statusLabel)}`}
                  >
                    {statusLabel}
                  </span>
                </div>
                {row?.sha256 && (
                  <div className="text-[10.5px] font-mono text-[var(--tz-muted)] truncate">
                    sha256:{row.sha256.slice(0, 12)}
                    {typeof row.bytes === 'number' ? ` · ${row.bytes} Б` : ''}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {extraFooter}
    </div>
  );
};
