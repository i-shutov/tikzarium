import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import {
  parsePathActionGraph,
  parseTikzCoordLiteralToCm,
  planPatchPathSegmentCoord,
} from '../../domain/tikz-cst';
import type { TikzStatement } from '../../domain/tikz-cst';
import { isImeComposingEvent } from '../StudioModalShell';

export interface CheckedInspectorSourceEdit {
  revisionKey: string;
  apply: (nextSource: string, labelRu: string) => boolean;
}

export function getEditableRelativeLineEnd(source: string, statement: TikzStatement) {
  if (statement.kind !== 'path' || statement.decidability !== 'class-a') return null;

  const { start, end } = statement.span;
  const graph = parsePathActionGraph(source.slice(start, end), start);
  if (!graph || graph.action !== 'draw' || graph.segments.length !== 2) return null;
  const [origin, line] = graph.segments;
  if (origin.kind !== 'moveTo' || !origin.coordSpan || line.kind !== 'lineTo' || !line.coordSpan) return null;
  if (source.slice(line.startOffset, line.startOffset + 2) !== '--') return null;

  const options = statement.optionsSpan;
  if (source.slice(start, options?.start ?? origin.coordSpan.start).trim() !== '\\draw') return null;
  const decorations = [...origin.inlineNodes, ...line.inlineNodes];
  if (decorations.some(({ kind }) => kind === 'pic')) return null;
  const spans = [
    origin.coordSpan,
    line.coordSpan,
    { start: line.startOffset, end: line.startOffset + 2 },
    ...decorations.map(({ startOffset, endOffset }) => ({ start: startOffset, end: endOffset })),
  ].sort((a, b) => a.start - b.start);
  // The graph also supports sketching paths with skipped tokens. A writable path must account for each span.
  let scanned = options?.end ?? origin.coordSpan.start;
  for (const span of spans) {
    if (span.start < scanned || source.slice(scanned, span.start).trim() !== '') return null;
    scanned = span.end;
  }
  if (source.slice(scanned, end).trim() !== ';') return null;

  const raw = source.slice(line.coordSpan.start, line.coordSpan.end);
  const match = /^(\+\+?)([ \t]*\([ \t]*)([^,()\s]+)([ \t]*,[ \t]*)([^,()\s]+)([ \t]*\))$/.exec(raw);
  if (!match) return null;
  const [, mode, opening, x, separator, y, closing] = match;
  if (!isLiteral(x) || !isLiteral(y)) return null;

  return { mode, opening, x, separator, y, closing };
}

function isLiteral(value: string) {
  const coordinate = parseTikzCoordLiteralToCm(value);
  return coordinate !== null && Number.isFinite(coordinate);
}

interface InspectorRelativeLineEndProps {
  source: string;
  statementId: string;
  lineEnd: NonNullable<ReturnType<typeof getEditableRelativeLineEnd>>;
  apply: CheckedInspectorSourceEdit['apply'];
}

export function InspectorRelativeLineEnd({ source, statementId, lineEnd, apply }: InspectorRelativeLineEndProps) {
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
    const result = planPatchPathSegmentCoord(source, statementId, 1, coordinate, computeSourceDigest(source));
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
