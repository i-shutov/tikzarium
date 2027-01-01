import { useState } from 'react';
import { LOCAL_TIKZ_STYLE_LABELS, patchLocalTikzStyle } from '../../domain/localTikzStyleEdits';
import type { LocalTikzStyleKey, readLocalTikzStyleFields } from '../../domain/localTikzStyleEdits';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function InspectorLocalTikzStyleFields({ source, statementId, fields, apply }: {
  source: string;
  statementId: string;
  fields: ReturnType<typeof readLocalTikzStyleFields>;
  apply: CheckedInspectorSourceEdit['apply'];
}) {
  const [error, setError] = useState<string>();

  const commit = (key: LocalTikzStyleKey, replacement: string) => {
    const result = patchLocalTikzStyle(source, statementId, key, replacement, computeSourceDigest(source));
    if (!result.ok) {
      setError(result.errorRu ?? 'Не удалось сохранить параметр TikZ.');
    } else if (!apply(result.nextSource, result.descriptionRu)) {
      setError('Исходник изменился. Выберите команду снова и повторите правку.');
    } else {
      setError(undefined);
    }
  };

  return (
    <div className="space-y-2">
      {fields.map(({ key, value, inheritedFrom }) => (
        <label key={key} className="flex flex-col gap-0.5">
          <span className="text-[var(--tz-muted)]">{LOCAL_TIKZ_STYLE_LABELS[key]}</span>
          <input
            type="text"
            aria-label={LOCAL_TIKZ_STYLE_LABELS[key]}
            className="w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono text-[var(--tz-text)]"
            defaultValue={value}
            onBlur={(event) => {
              const next = event.currentTarget.value.trim();
              if (next !== value) commit(key, next);
            }}
            onKeyDown={(event) => {
              if (isImeComposingEvent(event)) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.value = value;
                event.currentTarget.blur();
                setError(undefined);
              }
            }}
          />
          {inheritedFrom && (
            <span className="text-[11px] text-[var(--tz-muted)]">
              Стиль <code>{inheritedFrom}</code>. Правка применяется к выбранному пути.
            </span>
          )}
        </label>
      ))}
      {error && <p role="alert" className="text-[var(--tz-err)]">{error}</p>}
    </div>
  );
}
