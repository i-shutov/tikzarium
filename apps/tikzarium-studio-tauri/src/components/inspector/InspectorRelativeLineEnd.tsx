import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { canMoveDrawLineOrigin } from '../../domain/tikz-cst/drawLineEdits';
import type { Affine2D } from '../../domain/tikz-cst/ctmTransform';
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
  coordinates: readonly string[];
  originCtm?: Affine2D;
  lineEnds: ReturnType<typeof getEditableRelativeLineEnds>;
  apply: CheckedInspectorSourceEdit['apply'];
}

export function InspectorRelativeLineEnd({ source, statementId, coordinates, originCtm, lineEnds, apply }: InspectorRelativeLineEndProps) {
  const origin = originCtm
    ? /^([ \t]*\([ \t]*)([^,()]+?)([ \t]*,[ \t]*)([^,()]+?)([ \t]*\))$/u.exec(coordinates[0])
    : null;
  const targets = origin ? [...lineEnds, {
    segmentIndex: 0, mode: '', opening: origin[1], x: origin[2], separator: origin[3], y: origin[4], closing: origin[5],
  }] : lineEnds;
  const [index, setIndex] = useState(0);
  const lineEnd = targets[index];
  const editingOrigin = lineEnd.segmentIndex === 0;
  const [x, setX] = useState(lineEnd.x);
  const [y, setY] = useState(lineEnd.y);
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const changed = x.trim() !== lineEnd.x || y.trim() !== lineEnd.y;

  const applyEdit = () => {
    if (!changed) return;
    if (!editingOrigin && (!isLiteral(x) || !isLiteral(y))) {
      setErrorRu('Допустимы числа и величины в cm, mm, pt, bp или in. Для дробной части используйте точку.');
      return;
    }

    const { mode, opening, separator, closing } = lineEnd;
    const coordinate = `${mode}${opening}${x.trim()}${separator}${y.trim()}${closing}`;
    if (editingOrigin && (!originCtm || !canMoveDrawLineOrigin(coordinates, originCtm, coordinate))) {
      setErrorRu('В новой позиции все вершины должны оставаться в допустимом диапазоне координат TeX.');
      return;
    }
    const result = planPatchPathSegmentCoord(source, statementId, lineEnd.segmentIndex, coordinate, computeSourceDigest(source));
    if (!result.ok) {
      setErrorRu(result.errorRu ?? 'Не удалось изменить конец отрезка.');
      return;
    }
    if (!apply(result.nextSource, editingOrigin ? 'Перенос относительной цепочки TikZ' : 'Смещение конца отрезка TikZ')) {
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
      <legend className="text-[var(--tz-text)]">{editingOrigin ? 'Начало цепочки' : <>Смещение конца <code>{lineEnd.mode}</code></>}</legend>
      {targets.length > 1 && (
        <select aria-label="Относительный сегмент пути" value={index} className={inputClass} onChange={(event) => {
          const next = event.currentTarget.selectedIndex;
          setIndex(next);
          setX(targets[next].x);
          setY(targets[next].y);
          setErrorRu(null);
        }}>
          {targets.map(({ segmentIndex, mode }, optionIndex) => (
            <option key={segmentIndex} value={optionIndex}>{segmentIndex === 0 ? 'Начало цепочки' : `Сегмент ${segmentIndex} (${mode})`}</option>
          ))}
        </select>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[var(--tz-muted)]">
          {editingOrigin ? 'X' : 'ΔX'}
          <input type="text" className={inputClass} value={x} onKeyDown={onKeyDown}
            onChange={(event) => { setX(event.target.value); setErrorRu(null); }} />
        </label>
        <label className="text-[var(--tz-muted)]">
          {editingOrigin ? 'Y' : 'ΔY'}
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
