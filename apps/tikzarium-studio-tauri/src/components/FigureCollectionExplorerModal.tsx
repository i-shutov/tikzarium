import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, BookOpen, Cpu, FileCode2, FolderSearch, Search, X } from 'lucide-react';
import {
  SCI142_CORPUS_SUMMARY,
  buildCollectionEntryTexSource,
  searchFigureCollection,
} from '../domain/figureCollectionCatalog';
import type {
  FigureCollectionEntry,
  FigureCorpusId,
  FigureEngineId,
} from '../domain/figureCollectionCatalog';
import type { TexEngineId } from '../domain/sourcePatchEngine';
import { useModalFocusAndEscape } from './StudioModalShell';

export interface FigureCollectionExplorerModalProps {
  open: boolean;
  onClose: () => void;
  activeTexEngine: TexEngineId;
  onOpenEntryAsDocument: (entry: FigureCollectionEntry, switchEngineTo?: FigureEngineId) => void;
}

const STATUS_BADGE_RU: Record<FigureCollectionEntry['status'], { label: string; cls: string }> = {
  implemented: {
    label: 'Реализовано',
    cls: 'text-[var(--tz-ok)] border-[var(--tz-ok-border)] bg-[var(--tz-ok-bg)]',
  },
  partial: {
    label: 'Частично',
    cls: 'text-[var(--tz-warn)] border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)]',
  },
  proposal: {
    label: 'В плане',
    cls: 'text-[var(--tz-muted)] border-[var(--tz-outline)] bg-[var(--tz-inset)]',
  },
};

export const FigureCollectionExplorerModal: React.FC<FigureCollectionExplorerModalProps> = ({
  open,
  onClose,
  activeTexEngine,
  onOpenEntryAsDocument,
}) => {
  const [query, setQuery] = useState('');
  const [corpus, setCorpus] = useState<'all' | FigureCorpusId>('all');
  const [engineFilter, setEngineFilter] = useState<'all' | FigureEngineId>('all');
  const [selectedId, setSelectedId] = useState<string>('AI88-CASE-65');
  const panelRef = useRef<HTMLDivElement | null>(null);

  useModalFocusAndEscape({
    open,
    onClose,
    containerRef: panelRef,
  });

  const filtered = useMemo(
    () => searchFigureCollection(query, { corpus, engine: engineFilter }),
    [corpus, engineFilter, query]
  );

  const selectedEntry = useMemo(
    () => filtered.find((e) => e.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  const previewTex = useMemo(
    () => (selectedEntry ? buildCollectionEntryTexSource(selectedEntry) : ''),
    [selectedEntry]
  );

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Навигатор коллекций SCI142 и AI88"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full max-w-5xl max-h-[86vh] flex flex-col rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[var(--tz-panel)] border-b border-[var(--tz-outline)]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <FolderSearch className="w-4 h-4 text-[var(--tz-link)] shrink-0" />
              <span>Навигатор коллекций SCI142 и AI88 (MOD-14 / T8)</span>
            </h2>
            <p className="text-[11px] text-[var(--tz-muted)] mt-0.5 font-mono tabular-nums">
              SCI142: {SCI142_CORPUS_SUMMARY.totalFigures} ({SCI142_CORPUS_SUMMARY.akCount} AK +{' '}
              {SCI142_CORPUS_SUMMARY.sarovCount} Sarov, {SCI142_CORPUS_SUMMARY.requirementCount} SC-*)
              {' · '}
              AI88: 88 (85 XeLaTeX + 3 LuaLaTeX: #65/#68/#86)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть навигатор коллекций"
            className="p-1 rounded hover:bg-[var(--tz-hover)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Filters */}
        <div className="px-4 py-2.5 bg-[var(--tz-panel)]/60 border-b border-[var(--tz-outline)] flex flex-wrap items-center gap-2 text-xs">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--tz-muted)] pointer-events-none" />
            <input
              type="text"
              data-testid="figure-collection-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по теме, пакету, ID или русскому описанию (например: граф lualatex, бензол, dimline)…"
              className="w-full h-8 pl-8 pr-2.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[var(--tz-text)] placeholder:text-[var(--tz-muted)] text-xs"
            />
          </div>

          <div className="inline-flex items-center p-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]">
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'ai88', label: 'AI88 (88)' },
                { id: 'sci142', label: 'SCI142 (142 · 103 SC-*)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCorpus(opt.id)}
                className={`px-2 py-1 rounded-sm whitespace-nowrap ${
                  corpus === opt.id
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)] font-medium'
                    : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center p-0.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]">
            {(
              [
                { id: 'all', label: 'Все движки' },
                { id: 'xelatex', label: 'XeLaTeX (85)' },
                { id: 'lualatex', label: 'LuaLaTeX (3: #65/#68/#86)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setEngineFilter(opt.id)}
                className={`px-2 py-1 rounded-sm whitespace-nowrap ${
                  engineFilter === opt.id
                    ? 'bg-[var(--tz-active)] text-[var(--tz-text)] font-medium'
                    : 'text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--tz-outline)] overflow-y-auto divide-y divide-[var(--tz-outline)]/50">
            {filtered.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--tz-muted)]">
                Ничего не найдено. Измените запрос или сбросьте фильтры.
              </div>
            ) : (
              filtered.map((item) => {
                const isActive = selectedEntry?.id === item.id;
                const badge = STATUS_BADGE_RU[item.status];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full px-3 py-2 text-left flex flex-col gap-1 transition-colors ${
                      isActive ? 'bg-[var(--tz-active)]' : 'hover:bg-[var(--tz-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono">
                      <span className="font-semibold text-[var(--tz-link)] truncate">
                        {item.id}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.requiredEngine === 'lualatex' && (
                          <span className="px-1.5 py-0.5 rounded border border-[var(--tz-info-border)] bg-[var(--tz-info-bg)] text-[var(--tz-info)]">
                            LuaLaTeX
                          </span>
                        )}
                        <span className={`px-1.5 py-0.5 rounded border ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11.5px] text-[var(--tz-text)] leading-snug line-clamp-2">
                      {item.titleRu}
                    </div>
                    <div className="text-[10.5px] text-[var(--tz-muted)] truncate">
                      {item.domainRu} · {item.packagesText}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="lg:col-span-7 flex flex-col min-h-0 overflow-hidden bg-[var(--tz-inset)]">
            {!selectedEntry ? (
              <div className="p-6 text-xs text-[var(--tz-muted)]">
                Выберите кейс или требование слева для просмотра шаблона.
              </div>
            ) : (
              <>
                <div className="p-3 bg-[var(--tz-window)] border-b border-[var(--tz-outline)] flex flex-col gap-2 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--tz-text)] leading-snug">
                        {selectedEntry.titleRu}
                      </div>
                      <div className="text-[11px] text-[var(--tz-muted)] mt-0.5">
                        {selectedEntry.domainRu} · Файл шаблона:{' '}
                        <code className="font-mono text-[var(--tz-text)]">
                          {selectedEntry.filename}
                        </code>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-panel)] font-mono text-[10.5px] shrink-0">
                      <Cpu className="w-3 h-3 text-[var(--tz-link)]" />
                      <span>
                        {selectedEntry.requiredEngine === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX'}
                      </span>
                    </span>
                  </div>

                  <p className="text-[11px] text-[var(--tz-muted)] leading-snug">
                    {selectedEntry.noteRu}
                  </p>

                  {selectedEntry.availabilityNoticeRu && (
                    <div className="p-2 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] text-[11px] flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{selectedEntry.availabilityNoticeRu}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {selectedEntry.requiredEngine === 'lualatex' &&
                    activeTexEngine === 'xelatex' ? (
                      <>
                        <button
                          type="button"
                          data-testid="explorer-open-lualatex-explicit-btn"
                          onClick={() => onOpenEntryAsDocument(selectedEntry, 'lualatex')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--tz-accent)] hover:opacity-95 text-white font-medium text-xs"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          <span>Открыть с профилем LuaLaTeX (явный выбор)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenEntryAsDocument(selectedEntry)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] text-xs"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Открыть без смены движка (XeLaTeX)</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        data-testid="explorer-open-copy-btn"
                        onClick={() => onOpenEntryAsDocument(selectedEntry)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--tz-accent)] hover:opacity-95 text-white font-medium text-xs"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        <span>Открыть рабочую копию в студии</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-auto p-3">
                  <pre className="p-3 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px] leading-relaxed text-[var(--tz-text)] whitespace-pre overflow-x-auto">
                    {previewTex}
                  </pre>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
