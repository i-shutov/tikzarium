import { useState } from 'react';
import { patchForeachRangeEndInSource, type ForeachRange } from '../../domain/tikz-cst/foreachLiteralEdits';
import { computeSourceDigest } from '../../domain/sourceDigest';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function InspectorForeachRange({ source, range, apply }: {
  source: string;
  range: ForeachRange;
  apply: CheckedInspectorSourceEdit['apply'];
}) {
  const [end, setEnd] = useState(range.end.value);
  const [error, setError] = useState<string>();

  const commit = () => {
    const result = patchForeachRangeEndInSource(source, range.statementId, range.end.value, end, computeSourceDigest(source));
    if (!result.ok) {
      setError(result.errorRu ?? 'Не удалось сохранить границу цикла.');
    } else if (!apply(result.nextSource, result.descriptionRu)) {
      setError('Исходник изменился. Выберите цикл снова и повторите правку.');
    } else {
      setError(undefined);
    }
  };

  return (
    <div className="space-y-1">
      <p className="text-[12px] text-[var(--tz-muted)]">
        <code>{range.variable}</code> · начало {range.first} · шаг {range.step}
      </p>
      <div className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[var(--tz-muted)]">Верхняя граница</span>
          <input
            data-testid="foreach-range-end"
            type="text"
            value={end}
            onChange={(event) => setEnd(event.currentTarget.value)}
            className="min-h-[28px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1 font-mono text-[var(--tz-text)]"
          />
        </label>
        <button type="button" className="tz-btn px-2" data-testid="foreach-range-apply"
          disabled={end.trim() === range.end.value} onClick={commit}>
          Применить
        </button>
      </div>
      {error && <p role="alert" className="text-[var(--tz-err)]">{error}</p>}
    </div>
  );
}
