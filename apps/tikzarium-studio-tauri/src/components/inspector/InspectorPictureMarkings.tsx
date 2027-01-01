import { useDeferredValue, useMemo, useState } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { patchPictureMarkingsPosition, scanPictureMarkingsStyles } from '../../domain/tikz-cst/markingsStyleEdits';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function InspectorPictureMarkings({ source, sourceEdit }: {
  source: string;
  sourceEdit: CheckedInspectorSourceEdit;
}) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<{ key: string; message: string }>();
  const mayHaveMarkings = source.includes('\\tikzset') && source.includes('markings');
  const indexedSource = useDeferredValue(expanded && mayHaveMarkings ? source : undefined);
  const styles = useMemo(() => indexedSource ? scanPictureMarkingsStyles(indexedSource) : [], [indexedSource]);
  if (!mayHaveMarkings) return null;

  return (
    <details open={expanded} className="border-b border-[var(--tz-outline)] px-3 py-2 text-[14px]"
      data-testid="inspector-picture-markings-card" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Положение стрелок на пути</summary>
      {expanded && indexedSource === source && styles.length === 0 && (
        <p className="mt-1 text-[var(--tz-muted)]">Подходящих стилей стрелок в рисунке нет.</p>
      )}
      {expanded && indexedSource === source && styles.map(({ id, styleName, line, position, supportedPathCount }) => {
        const key = `${sourceEdit.revisionKey}:${id}`;
        return (
          <form key={key} className="mt-2 space-y-1" onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get('position');
            if (typeof value !== 'string' || value.trim() === position) return;
            const result = patchPictureMarkingsPosition(source, id, position, value.trim(), computeSourceDigest(source));
            if (!result.ok) {
              setError({ key, message: result.errorRu ?? 'Положение стрелок не изменено.' });
            } else if (!sourceEdit.apply(result.nextSource, result.descriptionRu)) {
              setError({ key, message: 'Исходник изменился. Повторите правку в текущей ревизии.' });
            } else {
              setError(undefined);
            }
          }}>
            <fieldset className="space-y-1">
              <legend className="font-mono text-[var(--tz-muted)]">{`${styleName} · стр. ${line}`}</legend>
              <p className="text-[var(--tz-muted)]">{`Пути с этим стилем в рисунке · ${supportedPathCount}`}</p>
              <div className="flex items-end gap-2">
                <label className="flex flex-1 flex-col gap-0.5">
                  <span>Положение стрелки на пути</span>
                  <input type="text" inputMode="decimal" name="position" aria-label="Положение стрелки на пути"
                    defaultValue={position} className="w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono"
                    onKeyDown={(event) => {
                      if (isImeComposingEvent(event)) {
                        if (event.key === 'Enter') event.preventDefault();
                        return;
                      }
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        event.currentTarget.value = position;
                        setError(undefined);
                      }
                    }} />
                </label>
                <button type="submit" className="tz-btn min-h-[32px] px-2">Применить</button>
              </div>
              <p className="text-[var(--tz-muted)]">Доля длины пути от 0 до 1.</p>
            </fieldset>
            {error?.key === key && <p role="alert" className="text-[var(--tz-err)]">{error.message}</p>}
          </form>
        );
      })}
    </details>
  );
}
