import { useDeferredValue, useMemo, useState } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import {
  patchAffineMacroLiteralInSource,
  scanEditableAffineMacros,
} from '../../domain/tikz-cst/affineMacroEdits';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

const COEFFICIENTS = [
  ['offset', 'Свободный член'],
  ['firstCoefficient', 'Коэффициент первого аргумента'],
  ['secondCoefficient', 'Коэффициент второго аргумента'],
] as const;

export function InspectorAffineMacroFields({ source, sourceEdit }: {
  source: string;
  sourceEdit: CheckedInspectorSourceEdit;
}) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string>();
  const mayHaveAffine = source.includes('\\newcommand') && source.includes('#2');
  const indexedSource = useDeferredValue(expanded && mayHaveAffine ? source : undefined);
  const candidates = useMemo(() => indexedSource ? scanEditableAffineMacros(indexedSource) : [], [indexedSource]);
  if (!mayHaveAffine) return null;

  return (
    <details open={expanded} className="border-b border-[var(--tz-outline)] px-3 py-2 text-[14px]"
      data-testid="inspector-affine-macros-card" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Коэффициенты формул</summary>
      {expanded && indexedSource === source && candidates.length === 0 && (
        <p className="mt-1 text-[var(--tz-muted)]">Подходящих формул с двумя аргументами нет.</p>
      )}
      {expanded && indexedSource === source && candidates.map(({ id, name, lineNumber, coefficients }) => (
        <fieldset key={`${sourceEdit.revisionKey}:${id}`} className="mt-2 space-y-1">
          <legend className="font-mono text-[var(--tz-muted)]">{`\\${name} · стр. ${lineNumber}`}</legend>
          {COEFFICIENTS.map(([coefficient, label]) => {
            const { value } = coefficients[coefficient];
            return (
              <label key={coefficient} className="flex flex-col gap-0.5">
                <span>{label}</span>
                <input type="text" aria-label={`${name} · ${label}`} defaultValue={value}
                  className="w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono"
                  onBlur={(event) => {
                    const replacement = event.currentTarget.value.trim();
                    if (replacement === value) return;
                    const result = patchAffineMacroLiteralInSource(source, id,
                      { coefficient, expectedValue: value, replacement }, computeSourceDigest(source));
                    if (!result.ok) {
                      setError(result.errorRu ?? 'Коэффициент не изменён.');
                    } else if (!sourceEdit.apply(result.nextSource, result.descriptionRu)) {
                      setError('Исходник изменился. Повторите правку в текущей ревизии.');
                    } else {
                      setError(undefined);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (isImeComposingEvent(event)) return;
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      event.preventDefault();
                      if (event.key === 'Escape') {
                        event.stopPropagation();
                        event.currentTarget.value = value;
                        setError(undefined);
                      }
                      event.currentTarget.blur();
                    }
                  }}
                />
              </label>
            );
          })}
        </fieldset>
      ))}
      {error && <p role="alert" className="text-[var(--tz-err)]">{error}</p>}
    </details>
  );
}
