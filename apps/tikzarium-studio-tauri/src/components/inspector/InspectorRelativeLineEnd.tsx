import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import {
  parseTikzCoordLiteralToCm,
  planPatchPathSegmentCoord,
} from '../../domain/tikz-cst';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function getEditableRelativeLineEnds(coordinates: readonly string[]) {
  return coordinates.slice(1).flatMap((raw, index) => {
    const match = /^(\+\+?)([ \t]*\([ \t]*)([^,()\s]+)([ \t]*,[ \t]*)([^,()\s]+)([ \t]*\))$/.exec(raw);
    if (!match) return [];
    const [, mode, opening, x, separator, y, closing] = match;
    if (!isLiteral(x) || !isLiteral(y)) return [];
    return [{ segmentIndex: index + 1, mode, opening, x, separator, y, closing }];
  });
}

function isLiteral(value: string) {
  const coordinate = parseTikzCoordLiteralToCm(value);
  return coordinate !== null && Number.isFinite(coordinate);
}

interface InspectorRelativeLineEndProps {
  source: string;
  statementId: string;
  lineEnds: ReturnType<typeof getEditableRelativeLineEnds>;
  apply: CheckedInspectorSourceEdit['apply'];
}

export function InspectorRelativeLineEnd({ source, statementId, lineEnds, apply }: InspectorRelativeLineEndProps) {
  const [index, setIndex] = useState(0);
  const lineEnd = lineEnds[index];
  const [x, setX] = useState(lineEnd.x);
  const [y, setY] = useState(lineEnd.y);
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const changed = x.trim() !== lineEnd.x || y.trim() !== lineEnd.y;

  const applyEdit = () => {
    if (!changed) return;
    if (!isLiteral(x) || !isLiteral(y)) {
      setErrorRu('Допустимы числа и величины в cm, mm, pt, bp или in. Для дробной части используйте точку.');
      return;
    }

    const { mode, opening, separator, closing } = lineEnd;
    const coordinate = `${mode}${opening}${x.trim()}${separator}${y.trim()}${closing}`;
    const result = planPatchPathSegmentCoord(source, statementId, lineEnd.segmentIndex, coordinate, computeSourceDigest(source));
    if (!result.ok) {
      setErrorRu(result.errorRu ?? 'Не удалось изменить конец отрезка.');
      return;
    }
    if (!apply(result.nextSource, 'Смещение конца отрезка TikZ')) {
      setErrorRu('Исходник изменился. Выберите отрезок снова и повторите правку.');
    } else {
      setErrorRu(null);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposingEvent(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      applyEdit();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setX(lineEnd.x);
      setY(lineEnd.y);
      setErrorRu(null);
    }
  };

  const inputClass = 'w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono text-[var(--tz-text)]';

  return (
    <fieldset className="space-y-1">
      <legend className="text-[var(--tz-text)]">Смещение конца <code>{lineEnd.mode}</code></legend>
      {lineEnds.length > 1 && (
        <select aria-label="Относительный сегмент пути" value={index} className={inputClass} onChange={(event) => {
          const next = event.currentTarget.selectedIndex;
          setIndex(next);
          setX(lineEnds[next].x);
          setY(lineEnds[next].y);
          setErrorRu(null);
        }}>
          {lineEnds.map(({ segmentIndex, mode }, optionIndex) => (
            <option key={segmentIndex} value={optionIndex}>Сегмент {segmentIndex} ({mode})</option>
          ))}
        </select>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[var(--tz-muted)]">
          ΔX
          <input type="text" className={inputClass} value={x} onKeyDown={onKeyDown}
            onChange={(event) => { setX(event.target.value); setErrorRu(null); }} />
        </label>
        <label className="text-[var(--tz-muted)]">
          ΔY
          <input type="text" className={inputClass} value={y} onKeyDown={onKeyDown}
            onChange={(event) => { setY(event.target.value); setErrorRu(null); }} />
        </label>
      </div>
      <button type="button" className="tz-btn min-h-[28px] px-2" onClick={applyEdit} disabled={!changed}>
        Применить смещение
      </button>
      {errorRu && <p role="alert" className="text-[var(--tz-err)]">{errorRu}</p>}
    </fieldset>
  );
}
