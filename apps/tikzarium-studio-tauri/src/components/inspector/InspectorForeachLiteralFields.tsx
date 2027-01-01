import { useState } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { patchForeachLiteralInSource } from '../../domain/tikz-cst/foreachLiteralEdits';
import type { ForeachLiteralEdit, ForeachLiteralLoop } from '../../domain/tikz-cst/foreachLiteralEdits';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

export function InspectorForeachLiteralFields({ source, loop, apply }: {
  source: string;
  loop: ForeachLiteralLoop;
  apply: CheckedInspectorSourceEdit['apply'];
}) {
  const [error, setError] = useState<string>();

  const commit = (edit: ForeachLiteralEdit) => {
    const result = patchForeachLiteralInSource(source, loop.statementId, edit, computeSourceDigest(source));
    if (!result.ok) {
      setError(result.errorRu ?? 'Не удалось сохранить список цикла.');
    } else if (!apply(result.nextSource, result.descriptionRu)) {
      setError('Исходник изменился. Выберите цикл снова и повторите правку.');
    } else {
      setError(undefined);
    }
  };

  const showRemove = loop.rows.some(({ removal }) => removal);
  return (
    <div className="space-y-1">
      <div className="max-h-64 overflow-auto">
        <table className="min-w-full text-left text-[12px]">
          <caption className="pb-1 text-left text-[var(--tz-muted)]">Литеральный список цикла</caption>
          <thead>
            <tr>
              {loop.variables.map((name) => <th key={name} scope="col" className="p-0.5 font-mono">{name}</th>)}
              {showRemove && <th scope="col" className="sr-only">Действие</th>}
            </tr>
          </thead>
          <tbody>
            {loop.rows.map(({ cells, removal }, rowIndex) => (
              <tr key={cells[0].start}>
                {cells.map(({ kind, value, start }, columnIndex) => (
                  <td key={start} className="p-0.5">
                    {kind === 'read-only' ? <code>{value}</code> : (
                      <input
                        type="text"
                        aria-label={`Позиция ${rowIndex + 1}, ${loop.variables[columnIndex]}`}
                        data-testid={`foreach-literal-field-${rowIndex}-${columnIndex}`}
                        className="w-full min-w-[4rem] min-h-[28px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1 font-mono text-[var(--tz-text)]"
                        defaultValue={value}
                        onBlur={(event) => {
                          const replacement = event.currentTarget.value.trim();
                          if (replacement !== value) {
                            commit({ kind: 'replace', rowIndex, columnIndex, expectedValue: value, replacement });
                          }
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
                    )}
                  </td>
                ))}
                {showRemove && (
                  <td className="p-0.5">
                    {removal && (
                      <button type="button" className="tz-btn px-1"
                        aria-label={`Убрать ${cells[0].value} из цикла`}
                        onClick={() => commit({ kind: 'remove', rowIndex, expectedValue: cells[0].value })}>
                        Убрать
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <p role="alert" className="text-[var(--tz-err)]">{error}</p>}
    </div>
  );
}
