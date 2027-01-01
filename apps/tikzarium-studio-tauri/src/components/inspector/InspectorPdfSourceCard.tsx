import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { DIRECT_FILL_PATTERNS } from '../../domain/directFillBetweenPattern';
import type { DirectFillBetweenPattern } from '../../domain/directFillBetweenPattern';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { applyCheckedSourcePatch } from '../../domain/sourcePatchEngine';
import type { PdfSourceListing } from '../../workers/pdfSourceListing.worker';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

function sourceRowLabel(row: PdfSourceListing['rows'][number]): string | null {
  if (row.macroGeometry) return 'Геометрия задана макросом';
  if (row.decidability === 'class-b') return 'Только исходник';
  if (row.decidability === 'class-c') return 'Визуальная правка недоступна';
  return null;
}

export function DirectFillPatternEditor({ source, pattern, digest, sourceEdit, onClose, local }: {
  source: string;
  pattern: DirectFillBetweenPattern;
  digest: string;
  sourceEdit: CheckedInspectorSourceEdit;
  onClose?: () => void;
  local?: boolean;
}) {
  const [value, setValue] = useState(pattern.value);
  const [errorRu, setErrorRu] = useState<string | null>(null);

  return (
    <form className="space-y-1 px-1 pb-2 text-[12px]" onSubmit={(event) => {
      event.preventDefault();
      if (value === pattern.value) return;
      const patch = applyCheckedSourcePatch(source, {
        startOffset: pattern.startOffset,
        endOffset: pattern.endOffset,
        expectedText: pattern.value,
        replacement: value,
        descriptionRu: local ? 'Штриховка выбранного контура' : 'Штриховка области между кривыми',
      }, digest);
      if (!patch.ok) {
        setErrorRu(patch.errorRu ?? 'Не удалось изменить штриховку.');
      } else if (!sourceEdit.apply(patch.nextSource, patch.descriptionRu)) {
        setErrorRu('Исходник изменился. Откройте настройки штриховки снова.');
      } else {
        onClose?.();
      }
    }}>
      <label className="flex flex-col gap-1">
        <span className="text-[var(--tz-muted)]">Рисунок штриховки</span>
        <select
          data-testid={local ? 'local-fill-pattern' : undefined}
          value={value}
          className="min-h-[28px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1 text-[var(--tz-text)]"
          onChange={(event) => {
            const selected = DIRECT_FILL_PATTERNS.find((name) => name === event.target.value);
            if (selected) setValue(selected);
            setErrorRu(null);
          }}
        >
          {DIRECT_FILL_PATTERNS.map((name) => <option key={name}>{name}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-1">
        <button type="submit" data-testid={local ? 'local-fill-pattern-apply' : undefined}
          className="tz-btn min-h-[28px] px-2" disabled={value === pattern.value}>
          Применить
        </button>
        {onClose && <button type="button" className="tz-btn min-h-[28px] px-2" onClick={onClose}>Отмена</button>}
      </div>
      {errorRu && <p role="alert" className="text-[var(--tz-err)]">{errorRu}</p>}
    </form>
  );
}

export function InspectorPdfSourceCard({ source, onJumpToLine, sourceEdit }: {
  source: string;
  onJumpToLine: (line: number) => void;
  sourceEdit?: CheckedInspectorSourceEdit;
}) {
  const [expanded, setExpanded] = useState(false);
  const [completed, setCompleted] = useState<{ source: string; listing: PdfSourceListing | null } | null>(null);
  const [edit, setEdit] = useState<{ id: string; revisionKey: string; digest: string } | null>(null);
  const current = completed?.source === source ? completed : null;
  const listing = current?.listing;
  useEffect(() => {
    if (!expanded) return;
    let worker: Worker | undefined;
    let active = true;
    const timer = window.setTimeout(() => {
      const finish = (result: PdfSourceListing | null) => {
        worker?.terminate();
        if (active) setCompleted({ source, listing: result });
      };
      try {
        worker = new Worker(new URL('../../workers/pdfSourceListing.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<PdfSourceListing>) => finish(data);
        worker.onerror = () => finish(null);
        worker.onmessageerror = () => finish(null);
        worker.postMessage(source);
      } catch {
        finish(null);
      }
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [expanded, source]);

  return (
    <section data-testid="inspector-pdf-source-card" className="space-y-2 border-b border-[var(--tz-outline)] px-3 py-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          setExpanded((open) => !open);
          setEdit(null);
        }}
        className="flex min-h-[32px] w-full items-center justify-between gap-2 rounded text-left text-[14px] font-semibold text-[var(--tz-text)] hover:bg-[var(--tz-hover)] focus-visible:outline-2 focus-visible:outline-[var(--tz-link)]"
      >
        Объекты исходника
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${expanded ? '' : '-rotate-90'}`} />
      </button>
      <p className="text-[12px] leading-[18px] text-[var(--tz-muted)]">
        PDF показывает результат сборки. Чтобы найти конструкцию, перейдите к её строке в коде.
      </p>
      {expanded && (!current ? (
        <p role="status" className="text-[12px] text-[var(--tz-muted)]">Обновляем список по исходнику…</p>
      ) : !listing ? (
        <p role="status" className="text-[12px] text-[var(--tz-muted)]">Список недоступен. Используйте поиск по коду.</p>
      ) : (
        <>
          {listing.rows.length > 0 && (
            <ul className="max-h-64 divide-y divide-[var(--tz-outline)] overflow-auto">
              {listing.rows.map((row) => {
                const label = sourceRowLabel(row);
                const editing = edit?.id === row.id && edit.revisionKey === sourceEdit?.revisionKey;
                return (
                  <li key={row.id}>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEdit(null);
                          onJumpToLine(row.line);
                        }}
                        className="flex min-h-[32px] min-w-0 flex-1 items-center justify-between gap-2 px-1 py-1 text-left text-[12px] hover:bg-[var(--tz-hover)] focus-visible:outline-2 focus-visible:outline-[var(--tz-link)]"
                      >
                        <span className="min-w-0">
                          <code className="block truncate text-[var(--tz-text)]">{row.head}</code>
                          {label && <span className="text-[var(--tz-muted)]">{label}</span>}
                        </span>
                        <span className="shrink-0 tabular-nums text-[var(--tz-link)]">Стр. {row.line}</span>
                      </button>
                      {row.directFillPattern && sourceEdit && (
                        <button
                          type="button"
                          aria-label={`Штриховка, строка ${row.line}`}
                          aria-expanded={editing}
                          onClick={() => setEdit(editing ? null : {
                            id: row.id,
                            revisionKey: sourceEdit.revisionKey,
                            digest: computeSourceDigest(source),
                          })}
                          className="tz-btn min-h-[28px] shrink-0 px-1 text-[12px]"
                        >
                          Штриховка
                        </button>
                      )}
                    </div>
                    {editing && row.directFillPattern && sourceEdit && (
                      <DirectFillPatternEditor
                        source={source}
                        pattern={row.directFillPattern}
                        digest={edit.digest}
                        sourceEdit={sourceEdit}
                        onClose={() => setEdit(null)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {listing.limited ? (
            <p className="text-[12px] text-[var(--tz-muted)]">Список ограничен. Остальные конструкции доступны через поиск по коду.</p>
          ) : listing.rows.length === 0 && (
            <p className="text-[12px] text-[var(--tz-muted)]">В исходнике не найдено конструкций TikZ для перехода.</p>
          )}
        </>
      ))}
    </section>
  );
}
