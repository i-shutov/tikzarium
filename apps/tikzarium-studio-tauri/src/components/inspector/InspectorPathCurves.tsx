import { useState } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import type { TikzStatement } from '../../domain/tikz-cst';
import { planPathCurveEdit, type readEditablePathCurves } from '../../domain/tikz-cst/pathCurveEdits';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

const FIELD_LABELS = {
  'start angle': 'Начальный угол',
  'end angle': 'Конечный угол',
  'delta angle': 'Угловой размах',
  radius: 'Радиус',
  'x radius': 'Радиус X',
  'y radius': 'Радиус Y',
};

interface InspectorPathCurvesProps {
  source: string;
  statement: TikzStatement;
  targets: ReturnType<typeof readEditablePathCurves>;
  apply: CheckedInspectorSourceEdit['apply'];
}

export function InspectorPathCurves({ source, statement, targets, apply }: InspectorPathCurvesProps) {
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const target = targets[index];
  if (!target) return null;

  const changes = new Map(target.fields.flatMap(({ key, number }) => {
    const draft = drafts.get(key);
    return draft !== undefined && draft.trim() !== number ? [[key, draft] as const] : [];
  }));
  const reset = () => {
    setDrafts(new Map());
    setErrorRu(null);
  };
  const applyEdits = () => {
    if (changes.size === 0) return;
    const result = planPathCurveEdit(source, statement, target.segmentIndex, changes, computeSourceDigest(source));
    if (result.nextSource === undefined) {
      setErrorRu(result.errorRu ?? 'Не удалось изменить сегмент.');
    } else if (!apply(result.nextSource, 'Параметры сегмента TikZ')) {
      setErrorRu('Исходник изменился. Выберите путь снова и повторите правку.');
    } else {
      reset();
    }
  };

  const inputClass = 'w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono text-[var(--tz-text)]';
  return (
    <fieldset className="space-y-1" data-testid="inspector-path-curves">
      <legend>{target.kind === 'arc' ? 'Параметры дуги' : 'Параметры эллипса'}</legend>
      {targets.length > 1 && (
        <select
          aria-label="Сегмент пути"
          className={inputClass}
          value={index}
          onChange={(event) => {
            setIndex(event.currentTarget.selectedIndex);
            reset();
          }}
        >
          {targets.map(({ segmentIndex, kind }, optionIndex) => (
            <option key={segmentIndex} value={optionIndex}>{kind === 'arc' ? 'Дуга' : 'Эллипс'} · {segmentIndex}</option>
          ))}
        </select>
      )}
      <div className="grid grid-cols-2 gap-1.5">
        {target.fields.map(({ key, number, unit }) => (
          <label key={key} className="flex flex-col gap-1 min-w-0">
            <span className="text-[var(--tz-muted)]">{FIELD_LABELS[key]}{unit ? ` (${unit})` : ''}</span>
            <input
              type="text"
              inputMode="decimal"
              className={inputClass}
              value={drafts.get(key) ?? number}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setDrafts((previous) => new Map(previous).set(key, value));
                setErrorRu(null);
              }}
              onKeyDown={(event) => {
                if (isImeComposingEvent(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyEdits();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  reset();
                }
              }}
            />
          </label>
        ))}
      </div>
      <button type="button" className="tz-btn min-h-[28px] px-2" onClick={applyEdits} disabled={changes.size === 0}>
        Применить параметры
      </button>
      {errorRu && <p role="alert" className="text-[var(--tz-err)]">{errorRu}</p>}
    </fieldset>
  );
}
