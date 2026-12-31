import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { PdfSourceListing } from '../../workers/pdfSourceListing.worker';

function sourceRowLabel(row: PdfSourceListing['rows'][number]): string | null {
  if (row.macroGeometry) return 'Геометрия задана макросом';
  if (row.decidability === 'class-b') return 'Только исходник';
  if (row.decidability === 'class-c') return 'Визуальная правка недоступна';
  return null;
}

export function InspectorPdfSourceCard({ source, onJumpToLine }: {
  source: string;
  onJumpToLine: (line: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [completed, setCompleted] = useState<{ source: string; listing: PdfSourceListing | null } | null>(null);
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
        onClick={() => setExpanded((open) => !open)}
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
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => onJumpToLine(row.line)}
                      className="flex min-h-[32px] w-full items-center justify-between gap-2 px-1 py-1 text-left text-[12px] hover:bg-[var(--tz-hover)] focus-visible:outline-2 focus-visible:outline-[var(--tz-link)]"
                    >
                      <span className="min-w-0">
                        <code className="block truncate text-[var(--tz-text)]">{row.head}</code>
                        {label && <span className="text-[var(--tz-muted)]">{label}</span>}
                      </span>
                      <span className="shrink-0 tabular-nums text-[var(--tz-link)]">Стр. {row.line}</span>
                    </button>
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
