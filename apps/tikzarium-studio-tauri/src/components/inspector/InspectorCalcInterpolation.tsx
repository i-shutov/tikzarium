import { useState } from 'react';
import { getEditableDrawCalcInterpolations } from '../../domain/tikz-cst/drawLineEdits';
import { planPatchNodeCalcFactor, scanEditableNodeCalcInterpolations } from '../../domain/tikz-cst/nodeCalcEdits';
import { parseLiteralCalcInterpolation, planPatchPathSegmentCoord } from '../../domain/tikz-cst/pathActionGraph';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

type Interpolation = ReturnType<typeof getEditableDrawCalcInterpolations>[number]
  | ReturnType<typeof scanEditableNodeCalcInterpolations>[number];

interface InspectorCalcInterpolationProps {
  source: string;
  statementId: string;
  targets: Interpolation[];
  apply: CheckedInspectorSourceEdit['apply'];
}

function describePoint(segmentIndex: number) {
  return segmentIndex === 0 ? 'Начальная точка' : `Конец сегмента ${segmentIndex}`;
}

export function InspectorCalcInterpolation({ source, statementId, targets, apply }: InspectorCalcInterpolationProps) {
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const target = targets[index];
  if (!target) return null;

  const value = draft ?? target.factor;
  const changed = value.trim() !== target.factor;
  const reset = () => {
    setDraft(null);
    setErrorRu(null);
  };
  const applyEdit = () => {
    if (!changed) return;
    const digest = computeSourceDigest(source);
    const factor = value.trim();
    let result;
    if ('segmentIndex' in target) {
      const coordinate = target.prefix + factor + target.suffix;
      if (parseLiteralCalcInterpolation(coordinate)?.factor !== factor) {
        setErrorRu('Введите числовой коэффициент с десятичной точкой, например 0.5.');
        return;
      }
      result = planPatchPathSegmentCoord(source, statementId, target.segmentIndex, coordinate, digest);
    } else {
      result = planPatchNodeCalcFactor(source, statementId, factor, digest);
    }

    if (!result.ok) {
      setErrorRu(result.errorRu ?? 'Не удалось изменить коэффициент calc.');
    } else if (!apply(result.nextSource, 'Коэффициент интерполяции TikZ')) {
      setErrorRu('Исходник изменился. Выберите элемент снова и повторите правку.');
    } else {
      reset();
    }
  };

  const inputClass = 'w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono text-[var(--tz-text)]';
  return (
    <fieldset className="space-y-1" data-testid="inspector-calc-interpolation">
      <legend>Интерполяция <code>calc</code></legend>
      {targets.length > 1 && (
        <select
          aria-label="Точка интерполяции"
          className={inputClass}
          value={index}
          onChange={(event) => {
            setIndex(event.currentTarget.selectedIndex);
            reset();
          }}
        >
          {targets.map((point, optionIndex) => 'segmentIndex' in point && (
            <option key={point.segmentIndex} value={optionIndex}>{describePoint(point.segmentIndex)}</option>
          ))}
        </select>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-[var(--tz-muted)]">Коэффициент calc</span>
        <input
          type="text"
          inputMode="decimal"
          className={inputClass}
          value={value}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setErrorRu(null);
          }}
          onKeyDown={(event) => {
            if (isImeComposingEvent(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              applyEdit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              reset();
            }
          }}
        />
      </label>
      <button type="button" className="tz-btn min-h-[28px] px-2" onClick={applyEdit} disabled={!changed}>
        Применить коэффициент
      </button>
      {errorRu && <p role="alert" className="text-[var(--tz-err)]">{errorRu}</p>}
    </fieldset>
  );
}
