import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { computeSourceDigest } from '../../domain/sourceDigest';
import type { TauriDataDependencyStatusDto } from '../../domain/tauriNativeBridge';
import {
  isVerifiedOpticalTemplate, OPTICAL_PLATE_LABELS, OPTICAL_TEMPLATE, patchOpticalPlateLiteral, scanOpticalPlate,
} from '../../domain/tikz-cst/opticalPlateEdits';
import type { OpticalPlateKey } from '../../domain/tikz-cst/opticalPlateEdits';
import { isImeComposingEvent } from '../StudioModalShell';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';

type InspectDependency = (path: string) => Promise<TauriDataDependencyStatusDto | undefined>;
type DependencyContext = { scope?: string; inspect: InspectDependency };
type Audit = { context: DependencyContext; item?: TauriDataDependencyStatusDto };

export function InspectorOpticalPlateFields({ source, sourceEdit, inspect, runEdit }: {
  source: string;
  sourceEdit: CheckedInspectorSourceEdit;
  inspect: InspectDependency;
  runEdit: (edit: () => Promise<void>) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [audit, setAudit] = useState<Audit>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState<{ context: DependencyContext; text: string }>();
  const [applying, setApplying] = useState(false);
  const pending = useRef(false);
  const mayHavePlate = source.includes('\\PlateParameters') && source.includes(OPTICAL_TEMPLATE.path);
  const indexedSource = useDeferredValue(expanded && mayHavePlate ? source : undefined);
  const indexedPlate = useMemo(() => indexedSource ? scanOpticalPlate(indexedSource) : undefined, [indexedSource]);
  const plate = indexedSource === source ? indexedPlate : undefined;
  const scope = plate ? `${sourceEdit.revisionKey}:${plate.id}` : undefined;
  const context = useMemo(() => ({ scope, inspect }), [scope, inspect]);
  const activeContext = useRef<DependencyContext | null>(null);
  const currentAudit = audit?.context === context ? audit : undefined;
  const verified = isVerifiedOpticalTemplate(currentAudit?.item);

  useLayoutEffect(() => {
    activeContext.current = context;
    return () => { activeContext.current = null; };
  }, [context]);

  useEffect(() => {
    if (!context.scope) return;
    let active = true;
    void context.inspect(OPTICAL_TEMPLATE.path).then(
      (item) => { if (active) setAudit({ context, item }); },
      () => { if (active) setAudit({ context }); },
    );
    return () => { active = false; };
  }, [context, refresh]);

  if (!mayHavePlate) return null;

  const commit = async (key: OpticalPlateKey, before: string, value: string) => {
    if (!plate || !scope || !verified || pending.current || value === before) return;
    pending.current = true;
    setApplying(true);
    try {
      await runEdit(async () => {
        const item = await context.inspect(OPTICAL_TEMPLATE.path);
        if (activeContext.current !== context) return;
        setAudit({ context, item });
        const result = patchOpticalPlateLiteral(source, plate.id, key, before, value, computeSourceDigest(source), item);
        if (!result.ok) {
          setError({ context, text: result.errorRu ?? 'Не удалось изменить параметр пластинки.' });
        } else if (!sourceEdit.apply(result.nextSource, result.descriptionRu)) {
          setError({ context, text: 'Исходник изменился. Повторите правку в текущей ревизии.' });
        } else {
          setError(undefined);
        }
      });
    } catch {
      if (activeContext.current === context) {
        setError({ context, text: 'Не удалось перепроверить локальный шаблон пластинки.' });
        setAudit({ context });
      }
    } finally {
      pending.current = false;
      if (activeContext.current) setApplying(false);
    }
  };

  return (
    <details open={expanded} className="border-b border-[var(--tz-outline)] px-3 py-2 text-[14px]"
      data-testid="inspector-optical-plate-card"
      data-template-status={verified ? 'verified' : currentAudit ? 'unverified' : 'pending'}
      onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Параметры оптической пластинки</summary>
      {expanded && indexedSource === source && !plate && (
        <p className="mt-1 text-[var(--tz-muted)]">Подходящий вызов параметров пластинки не найден.</p>
      )}
      {expanded && plate && (
        <fieldset key={scope} className="mt-2 space-y-1">
          <legend className="font-mono text-[var(--tz-muted)]">{`\\PlateParameters · стр. ${plate.line}`}</legend>
          <p className="text-[var(--tz-muted)]">Наклон {plate.tilt}° · <code>{OPTICAL_TEMPLATE.path}</code></p>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[var(--tz-muted)]" role="status">{applying ? 'Проверка перед применением…' :
              verified ? 'Шаблон проверен' :
              !currentAudit ? 'Проверка шаблона…' : currentAudit.item?.status === 'MISSING'
                ? 'Локальный шаблон не найден' : 'Версия локального шаблона не подтверждена'}</p>
            {currentAudit && !verified && (
              <button type="button" className="tz-btn px-2" onClick={() => {
                setAudit(undefined);
                setRefresh((attempt) => attempt + 1);
              }}>Проверить шаблон</button>
            )}
          </div>
          {(['index', 'thickness'] as const).map((key) => {
            const before = plate.parameters[key].value;
            const label = OPTICAL_PLATE_LABELS[key];
            return (
              <form key={key} className="flex items-end gap-2" onSubmit={(event) => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get(key);
                if (typeof value === 'string') void commit(key, before, value.trim());
              }}>
                <label className="flex flex-1 flex-col gap-0.5">
                  <span>{label}{key === 'thickness' ? ', см' : ''}</span>
                  <input type="text" name={key} aria-label={label} defaultValue={before} disabled={!verified || applying}
                    className="w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 font-mono disabled:opacity-60"
                    onKeyDown={(event) => {
                      if (isImeComposingEvent(event)) return;
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void commit(key, before, event.currentTarget.value.trim());
                      } else if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        event.currentTarget.value = before;
                        setError(undefined);
                      }
                    }}
                  />
                </label>
                <button type="submit" className="tz-btn min-h-[32px] px-2" aria-label={`Применить: ${label}`}
                  disabled={!verified || applying}>Применить</button>
              </form>
            );
          })}
        </fieldset>
      )}
      {error && error.context === context && <p role="alert" className="text-[var(--tz-err)]">{error.text}</p>}
    </details>
  );
}
