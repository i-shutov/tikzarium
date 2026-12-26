import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, FolderOpen, Search, CheckCircle2, AlertTriangle, FileCode2, Database } from 'lucide-react';
import {
  isTauriRuntime,
  tauriListCourseSamples,
  type CourseSampleInfo,
  type CourseSamplesCatalog,
} from '../domain/tauriNativeBridge';
import { useModalFocusAndEscape } from './StudioModalShell';

interface CourseSamplesModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSample: (sample: CourseSampleInfo) => Promise<string | null>;
}

const COURSE_LABELS_RU: Record<string, string> = {
  all: 'Все курсы',
  'fsl-course': 'FSL (Лазеры и когерентная оптика)',
  'usp-course': 'USP (Ультракороткие импульсы)',
  'lsm-course': 'LSM (Микроскопия)',
  'qm-seminars': 'QM Seminars (Квантовая механика)',
  'course-template': 'Шаблон курса МГУ',
};

const CATEGORIES = ['all', 'TikZ 2D', 'PGFPlots', 'PGFPlots + CSV', 'TikZ 3D'] as const;

export const CourseSamplesModal: React.FC<CourseSamplesModalProps> = ({
  open,
  onClose,
  onOpenSample,
}) => {
  const [catalog, setCatalog] = useState<CourseSamplesCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const openSeqRef = React.useRef(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  useModalFocusAndEscape({
    open,
    onClose,
    containerRef: panelRef,
    initialFocusRef: searchInputRef,
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    tauriListCourseSamples()
      .then((res) => {
        if (cancelled) return;
        setCatalog(res);
        setSelectedId((prev) => prev ?? res.samples[0]?.id ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        setCatalog({
          available: false,
          rootDir: null,
          totalCount: 0,
          samples: [],
          errorRu: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setOpenError(null);
  }, [open]);

  const filtered = useMemo(() => {
    const samples = catalog?.samples ?? [];
    const q = query.trim().toLowerCase();
    return samples.filter((s) => {
      if (courseFilter !== 'all' && s.course !== courseFilter) return false;
      if (categoryFilter !== 'all' && s.category !== categoryFilter) return false;
      if (!q) return true;
      const haystack = [
        s.id,
        s.sourceFile,
        s.course,
        s.category,
        ...s.packages,
        ...s.tikzLibraries,
        ...s.pgfplotsLibraries,
        ...s.dataDependencies,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [catalog, courseFilter, categoryFilter, query]);

  const selected = useMemo(
    () => filtered.find((s) => s.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  const hasActiveFilters =
    query.trim().length > 0 || courseFilter !== 'all' || categoryFilter !== 'all';

  const handleResetFilters = () => {
    setQuery('');
    setCourseFilter('all');
    setCategoryFilter('all');
    searchInputRef.current?.focus();
  };

  const handleOpenSample = async (sample: CourseSampleInfo) => {
    if (opening) return;
    const seq = ++openSeqRef.current;
    setOpening(true);
    setOpenError(null);
    try {
      const err = await onOpenSample(sample);
      if (seq === openSeqRef.current && err) {
        setOpenError(err);
      }
    } finally {
      if (seq === openSeqRef.current) setOpening(false);
    }
  };

  const handleStepSelection = (delta: 1 | -1) => {
    if (filtered.length === 0) return;
    const currentIdx = filtered.findIndex((s) => s.id === (selected?.id ?? selectedId));
    const nextIdx =
      currentIdx < 0 ? 0 : Math.max(0, Math.min(filtered.length - 1, currentIdx + delta));
    const next = filtered[nextIdx];
    if (!next) return;
    setSelectedId(next.id);
    rowRefs.current.get(next.id)?.scrollIntoView({ block: 'nearest' });
  };

  const handleNavigationKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleStepSelection(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleStepSelection(-1);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Образцы TikZ из курсов"
      data-testid="course-samples-modal"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-lg border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-text)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--tz-outline)] bg-[var(--tz-panel)]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-[var(--tz-link)] shrink-0" />
              <span>Примеры TikZ из учебных курсов</span>
            </h2>
            <p className="text-[11px] text-[var(--tz-muted)] truncate mt-0.5">
              Подборка примеров, охватывающая основные пакеты, библиотеки и графики из 5 курсов.
              {catalog?.available ? ` Найдено: ${catalog.totalCount}.` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Закрыть окно примеров (Esc)"
            aria-label="Закрыть окно образцов курсов"
            className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center p-1.5 rounded hover:bg-[var(--tz-hover)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-[var(--tz-outline)] bg-[var(--tz-window)]">
          <div className="relative w-64 sm:w-72 md:w-80 max-w-full">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--tz-muted)] pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleNavigationKeyDown}
              placeholder="Поиск по ID, файлу, пакету, библиотеке…"
              aria-label="Поиск образцов по ID, файлу, пакету или библиотеке"
              className="w-full min-h-[28px] h-8 pl-8 pr-9 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-xs text-[var(--tz-text)] focus:outline-none focus:ring-1 focus:ring-[var(--tz-accent)]"
            />
            {query.trim().length > 0 && (
              <button
                type="button"
                data-testid="course-samples-clear-query-btn"
                aria-label="Очистить поиск образцов"
                title="Очистить поиск"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded text-[var(--tz-muted)] hover:text-[var(--tz-text)] hover:bg-[var(--tz-hover)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            aria-label="Фильтр по курсу"
            className="min-h-[28px] h-8 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-xs text-[var(--tz-text)]"
          >
            {Object.entries(COURSE_LABELS_RU).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Фильтр по категории"
            className="min-h-[28px] h-8 px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-xs text-[var(--tz-text)]"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c === 'all' ? 'Все категории' : c}
              </option>
            ))}
          </select>
          {catalog?.available && (
            <span className="text-[11px] text-[var(--tz-muted)] whitespace-nowrap tabular-nums">
              Показано {filtered.length} из {catalog.totalCount}
            </span>
          )}
          {hasActiveFilters && (
            <button
              type="button"
              data-testid="course-samples-reset-filters-btn"
              onClick={handleResetFilters}
              className="min-h-[28px] min-w-[28px] inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)] text-xs font-medium whitespace-nowrap"
            >
              <X className="w-3 h-3" />
              <span>Сбросить</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-[280px] grid grid-cols-1 md:grid-cols-[1.25fr_1fr] overflow-hidden">
          <div
            onKeyDown={handleNavigationKeyDown}
            className="overflow-y-auto border-b md:border-b-0 md:border-r border-[var(--tz-outline)] divide-y divide-[var(--tz-outline)]/50"
          >
            {loading && (
              <div className="p-6 text-xs text-[var(--tz-muted)]">Загрузка реестра образцов…</div>
            )}
            {!loading && !catalog?.available && (
              <div className="p-6 text-xs space-y-2">
                <div className="flex items-center gap-2 text-[var(--tz-warn)] font-medium">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Реестр образцов недоступен</span>
                </div>
                <p className="text-[var(--tz-muted)]">
                  {catalog?.errorRu ??
                    (isTauriRuntime()
                      ? 'Встроенная коллекция примеров не найдена рядом с приложением.'
                      : 'Откройте настольное приложение для доступа к локальным примерам из курсов.')}
                </p>
              </div>
            )}
            {!loading && catalog?.available && filtered.length === 0 && (
              <div className="p-6 text-xs text-[var(--tz-muted)]">
                По заданным фильтрам образцы не найдены.
              </div>
            )}
            {!loading &&
              filtered.map((s) => {
                const active = selected?.id === s.id;
                return (
                  <button
                    key={s.id}
                    ref={(el) => {
                      rowRefs.current.set(s.id, el);
                    }}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedId(s.id)}
                    onDoubleClick={() => {
                      setSelectedId(s.id);
                      void handleOpenSample(s);
                    }}
                    title="Клик — просмотр деталей, двойной клик — открыть копию в редакторе"
                    className={`w-full min-h-[28px] text-left px-3.5 py-2.5 transition-colors ${
                      active
                        ? 'bg-[var(--tz-accent)]/15 border-l-2 border-l-[var(--tz-accent)]'
                        : 'hover:bg-[var(--tz-hover)] border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold truncate">{s.id}</span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--tz-button)] border border-[var(--tz-outline)] shrink-0">
                        {s.category}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--tz-muted)] truncate mt-0.5">
                      {s.sourceFile}
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-[var(--tz-muted)] tabular-nums">
                      <span>{s.course}</span>
                      <span>• {s.lineCount} стр.</span>
                      {s.dataDependencies.length > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[var(--tz-link)]">
                          <Database className="w-3 h-3" />
                          {s.dataDependencies.length} CSV/DAT
                        </span>
                      )}
                      {s.compileStatus === 'PASS' && (
                        <span className="inline-flex items-center gap-0.5 text-[var(--tz-ok)]">
                          <CheckCircle2 className="w-3 h-3" />
                          Проверено
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
          </div>

          <div className="overflow-y-auto p-4 space-y-3 text-xs bg-[var(--tz-window)]">
            {selected ? (
              <>
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-[var(--tz-muted)]">
                    Выбранный образец
                  </div>
                  <div className="font-mono text-xs font-semibold break-all mt-0.5">
                    {selected.id}
                  </div>
                  <div className="text-[11px] text-[var(--tz-muted)] break-all mt-1">
                    Исходник: {selected.sourceFile}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-[var(--tz-button)] border border-[var(--tz-outline)] text-[11px]">
                    {selected.course}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[var(--tz-button)] border border-[var(--tz-outline)] text-[11px]">
                    {selected.category}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[var(--tz-button)] border border-[var(--tz-outline)] text-[11px] tabular-nums">
                    {selected.bytes} Б
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] ${
                      selected.compileStatus === 'PASS'
                        ? 'bg-[var(--tz-ok-bg)] border-[var(--tz-ok-border)] text-[var(--tz-ok)]'
                        : 'bg-[var(--tz-button)] border-[var(--tz-outline)] text-[var(--tz-muted)]'
                    }`}
                  >
                    Сборка: {selected.compileStatus === 'PASS' ? 'ОК' : selected.compileStatus}
                  </span>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] mb-1">
                    Пакеты ({selected.packages.length})
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {selected.packages.map((p) => (
                      <span
                        key={p}
                        className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--tz-panel)] border border-[var(--tz-outline)]"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] mb-1">
                    Библиотеки TikZ ({selected.tikzLibraries.length})
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {selected.tikzLibraries.length > 0 ? (
                      selected.tikzLibraries.map((lib) => (
                        <span
                          key={lib}
                          className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--tz-accent)]/10 border border-[var(--tz-accent)]/40 text-[var(--tz-link)]"
                        >
                          {lib}
                        </span>
                      ))
                    ) : (
                      <span className="text-[11px] text-[var(--tz-muted)]">Только ядро TikZ</span>
                    )}
                  </div>
                </div>

                {selected.pgfplotsLibraries.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] mb-1">
                      Библиотеки PGFPlots
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {selected.pgfplotsLibraries.map((lib) => (
                        <span
                          key={lib}
                          className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--tz-warn-bg)] border border-[var(--tz-warn-border)] text-[var(--tz-warn)]"
                        >
                          {lib}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {selected.dataDependencies.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] mb-1">
                      Табличные зависимости ({selected.dataDependencies.length})
                    </div>
                    <ul className="space-y-0.5 font-mono text-[11px] text-[var(--tz-muted)]">
                      {selected.dataDependencies.map((dep) => (
                        <li key={dep} className="break-all">
                          • {dep}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {openError && (
                  <div
                    role="alert"
                    className="p-2.5 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[11px] text-[var(--tz-err)]"
                  >
                    {openError}
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="button"
                    data-testid="open-selected-course-sample-btn"
                    disabled={opening}
                    title={
                      opening
                        ? 'Открывается рабочая копия примера…'
                        : 'Открыть выбранный пример как отдельную рабочую копию'
                    }
                    onClick={() => void handleOpenSample(selected)}
                    className="w-full min-h-[28px] h-9 inline-flex items-center justify-center gap-2 rounded bg-[var(--tz-accent)] hover:opacity-90 disabled:opacity-60 text-white font-semibold text-xs px-3"
                  >
                    <FolderOpen className="w-4 h-4" />
                    <span>{opening ? 'Открытие…' : 'Открыть копию в редакторе'}</span>
                  </button>
                  <p className="text-[11px] text-[var(--tz-muted)] mt-1.5">
                    Открывается как отдельная рабочая копия: «Сохранить» предложит выбрать новый путь и не перезапишет эталонный файл корпуса.
                  </p>
                </div>
              </>
            ) : (
              <div className="text-[var(--tz-muted)]">Выберите образец слева для просмотра деталей.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
