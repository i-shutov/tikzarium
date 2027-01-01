import { useState } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { patchDataPlotLineWidthInSource } from '../../domain/tikz-cst/dataPlotStyleEdits';
import type { EditableDataPlotStyle } from '../../domain/tikz-cst/dataPlotStyleEdits';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function InspectorDataPlotStyleField({ source, plot, apply }: {
  source: string;
  plot: EditableDataPlotStyle;
  apply: CheckedInspectorSourceEdit['apply'];
}) {
  const [error, setError] = useState<string>();
  const label = 'Толщина файловой серии';
  const before = plot.lineWidth.value ?? '';

  const commit = (replacement: string) => {
    if (replacement === before) return;
    const result = patchDataPlotLineWidthInSource(source, plot.statementId, {
      expectedPath: plot.resourcePath,
      expectedWidth: plot.lineWidth.value,
      replacement,
    }, computeSourceDigest(source));
    if (!result.ok) {
      setError(result.errorRu ?? 'Не удалось изменить толщину кривой.');
    } else if (!apply(result.nextSource, result.descriptionRu)) {
      setError('Исходник изменился. Выберите кривую снова и повторите правку.');
    } else {
      setError(undefined);
    }
  };

  return (
    <div className="space-y-1" data-testid="inspector-data-plot-style" data-resource-path={plot.resourcePath}>
      <p className="break-all font-mono text-[var(--tz-muted)]">{plot.resourcePath}</p>
      <label className="flex flex-col gap-0.5">
        <span>{label}</span>
        <input type="text" aria-label={label} defaultValue={before} placeholder="1pt"
          className="w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono text-[var(--tz-text)]"
          onBlur={(event) => commit(event.currentTarget.value.trim())}
          onKeyDown={(event) => {
            if (isImeComposingEvent(event)) return;
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault();
              if (event.key === 'Escape') {
                event.stopPropagation();
                event.currentTarget.value = before;
                setError(undefined);
              }
              event.currentTarget.blur();
            }
          }} />
      </label>
      {plot.lineWidth.inherited && (
        <p className="text-[11px] text-[var(--tz-muted)]">Правка толщины применяется только к выбранной серии.</p>
      )}
      {error && <p role="alert" className="text-[var(--tz-err)]">{error}</p>}
    </div>
  );
}
