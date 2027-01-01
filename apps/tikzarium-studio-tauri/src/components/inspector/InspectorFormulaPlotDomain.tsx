import { useState } from 'react';
import { patchFormulaPlotDomainEndInSource, type EditableFormulaPlotDomain } from '../../domain/tikz-cst/formulaPlotDomainEdits';
import { computeSourceDigest } from '../../domain/sourceDigest';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function InspectorFormulaPlotDomain({ source, plot, apply }: {
  source: string;
  plot: EditableFormulaPlotDomain;
  apply: CheckedInspectorSourceEdit['apply'];
}) {
  const [end, setEnd] = useState(plot.upper.value);
  const [error, setError] = useState<string>();

  const commit = () => {
    const result = patchFormulaPlotDomainEndInSource(source, plot.statementId, plot.upper.value, end, computeSourceDigest(source));
    if (!result.ok) {
      setError(result.errorRu ?? 'Не удалось сохранить диапазон кривой.');
    } else if (!apply(result.nextSource, result.descriptionRu)) {
      setError('Исходник изменился. Выберите кривую снова и повторите правку.');
    } else {
      setError(undefined);
    }
  };

  return (
    <div className="space-y-1">
      <p className="text-[12px] text-[var(--tz-muted)]">
        Начало диапазона <code>{plot.lower}</code> · отсчётов {plot.samples}
      </p>
      <div className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[var(--tz-muted)]">Верхняя граница domain</span>
          <input
            data-testid="formula-plot-domain-end"
            type="text"
            value={end}
            onChange={(event) => setEnd(event.currentTarget.value)}
            className="min-h-[28px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1 font-mono text-[var(--tz-text)]"
          />
        </label>
        <button type="button" className="tz-btn px-2" data-testid="formula-plot-domain-apply"
          disabled={end.trim() === plot.upper.value} onClick={commit}>
          Применить
        </button>
      </div>
      {error && <p role="alert" className="text-[var(--tz-err)]">{error}</p>}
    </div>
  );
}
