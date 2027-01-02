import { useState } from 'react';
import { patchAffineIntersectionInputInSource } from '../../domain/packageCanvasSemantics';
import { computeSourceDigest } from '../../domain/sourceDigest';
import type { AffineIntersectionInput } from '../../domain/tikz-cst/affineIntersectionInput';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function InspectorAffineIntersectionInput({ source, objectId, literal, apply }: {
  source: string;
  objectId: string;
  literal: AffineIntersectionInput;
  apply: CheckedInspectorSourceEdit['apply'];
}) {
  const [value, setValue] = useState(literal.value);
  const [error, setError] = useState<string>();

  const commit = () => {
    const result = patchAffineIntersectionInputInSource(source, objectId, literal.value, value, computeSourceDigest(source));
    if (!result.ok) {
      setError(result.errorRu ?? 'Не удалось сохранить свободный член формулы.');
    } else if (!apply(result.nextSource, result.descriptionRu)) {
      setError('Исходник изменился. Выберите пересечение заново.');
    }
  };

  return (
    <div className="space-y-1 xl:col-span-2">
      <div className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[var(--tz-muted)]">Свободный член числителя · {literal.path}</span>
          <input type="text" data-testid="intersection-affine-input" value={value}
            onChange={(event) => { setValue(event.currentTarget.value); setError(undefined); }}
            className="min-h-[28px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1 font-mono text-[var(--tz-text)]" />
        </label>
        <button type="button" className="tz-btn px-2" data-testid="intersection-affine-apply"
          disabled={value.trim() === literal.value} onClick={commit}>
          Применить
        </button>
      </div>
      {error && <p role="alert" className="text-[var(--tz-err)]">{error}</p>}
    </div>
  );
}
