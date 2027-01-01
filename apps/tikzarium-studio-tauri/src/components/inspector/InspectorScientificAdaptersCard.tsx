import React, { useMemo } from 'react';
import {
  INTERSECTION_LABEL_POSITIONS,
  patchAxisSeriesLiteralInSource,
  patchDeclaredFunctionCallLiteralArgInSource,
  patchPackageObjectInSource,
  patchSimpleForeachBoundsInSource,
  scanAxisSeriesLiterals,
  scanDeclaredFunctionCalls,
  scanDeclaredPgfMathFunctions,
  scanNamedPathsInSource,
  scanSimpleForeachLoops,
} from '../../domain/packageCanvasSemantics';
import type {
  ArrowTipKind,
  PackageObjectSemanticPatch,
  RecognizedPackageObject,
} from '../../domain/packageCanvasSemantics';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';
import { InspectorPgfplotsAxisOptions } from './InspectorPgfplotsAxisOptions';

export interface InspectorScientificAdaptersCardProps {
  selectedPackageObject: RecognizedPackageObject;
  source?: string;
  onPatchPackageObject: (objectId: string, patch: PackageObjectSemanticPatch) => void;
  onApplyDirectSourcePatch?: (nextSource: string, summaryRu: string) => void;
  sourceEdit?: CheckedInspectorSourceEdit;
}

const commitOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    e.currentTarget.blur();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.currentTarget.value = e.currentTarget.defaultValue;
    e.currentTarget.blur();
  }
};

/**
 * MOD-03 / Wave 2A: Cohesive Inspector sub-module for SC4–SC6 scientific adapters:
 * pgfplots fill between (split, segment style, name path list), \pic{angle},
 * name intersections, \dimline (tikz-dimline), arrows.meta tip length/width,
 * \addplot series literal options, and scope/relative-coordinate badges.
 */
export const InspectorScientificAdaptersCard: React.FC<
  InspectorScientificAdaptersCardProps
> = ({ selectedPackageObject, source, onPatchPackageObject, onApplyDirectSourcePatch, sourceEdit }) => {
  const availableNamedPaths = useMemo(
    () => (source ? scanNamedPathsInSource(source) : []),
    [source]
  );

  const axisSeriesLiterals = useMemo(
    () =>
      source && selectedPackageObject.kind === 'pgfplots-axis'
        ? scanAxisSeriesLiterals(source, selectedPackageObject.objectId)
        : [],
    [selectedPackageObject.kind, selectedPackageObject.objectId, source]
  );

  const datalistId = `${selectedPackageObject.objectId}-named-paths`;
  const axisIntersection = selectedPackageObject.kind === 'tikz-intersections' && !!selectedPackageObject.commandSpan;

  return (
    <>
      {selectedPackageObject.kind === 'pgfplots-axis' && source && sourceEdit && (
        <InspectorPgfplotsAxisOptions
          key={`${sourceEdit.revisionKey}:${selectedPackageObject.objectId}`}
          source={source}
          selected={selectedPackageObject}
          apply={sourceEdit.apply}
        />
      )}
      {(selectedPackageObject.props?.hasRelativeCoords ||
        selectedPackageObject.props?.enclosingScopeTransform) && (
        <div className="flex flex-wrap gap-1 text-[11px] font-mono">
          {selectedPackageObject.props?.hasRelativeCoords && (
            <span className="px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-[var(--tz-warn)]">
              ++ относительные координаты (защищены от перезаписи)
            </span>
          )}
          {selectedPackageObject.props?.enclosingScopeTransform && (
            <span
              title={selectedPackageObject.props.enclosingScopeTransform}
              className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[var(--tz-muted)] max-w-full truncate"
            >
              scope[{selectedPackageObject.props.enclosingScopeTransform}]
            </span>
          )}
        </div>
      )}

      {selectedPackageObject.kind === 'pgfplots-fillbetween' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2 text-[11px]">
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Кривая A (of=A)</span>
            <input
              type="text"
              list={datalistId}
              defaultValue={selectedPackageObject.props?.ofA ?? ''}
              key={`${selectedPackageObject.objectId}-ofa`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, { ofA: e.target.value })
              }
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Кривая B (and B)</span>
            <input
              type="text"
              list={datalistId}
              defaultValue={selectedPackageObject.props?.ofB ?? ''}
              key={`${selectedPackageObject.objectId}-ofb`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, { ofB: e.target.value })
              }
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5 xl:col-span-2">
            <span className="text-[var(--tz-muted)]">Область soft clip</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.softClip ?? ''}
              key={`${selectedPackageObject.objectId}-softclip`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, { softClip: e.target.value })
              }
              placeholder="domain=0:2"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 xl:col-span-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(selectedPackageObject.props?.split)}
              onChange={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, { split: e.target.checked })
              }
            />
            <span>Разделять сегменты (split)</span>
          </label>
          <label className="flex flex-col gap-0.5 xl:col-span-2">
            <span className="text-[var(--tz-muted)]">Стиль сегмента 0 (every segment no 0/.style)</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.segmentStyle ?? ''}
              key={`${selectedPackageObject.objectId}-seg0`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  segmentStyle: e.target.value,
                })
              }
              placeholder="fill=teal!20"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          {availableNamedPaths.length > 0 && (
            <>
              <datalist id={datalistId}>
                {availableNamedPaths.map((np) => (
                  <option key={`${np.name}-${np.lineNumber}`} value={np.name} />
                ))}
              </datalist>
              <div className="xl:col-span-2 flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-[11px] text-[var(--tz-muted)]">
                  Именованные пути (name path):
                </span>
                {availableNamedPaths.map((np) => (
                  <span
                    key={`${np.name}-${np.lineNumber}`}
                    title={`${np.kind}, стр. ${np.lineNumber}${np.isGlobal ? ' (global)' : ''}`}
                    className="px-1.5 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] font-mono text-[11px] text-[var(--tz-text)]"
                  >
                    {np.name} <span className="text-[var(--tz-muted)]">:{np.lineNumber}</span>
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {selectedPackageObject.kind === 'tikz-pic-angle' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2 text-[11px]">
          <div className="xl:col-span-2 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-[11px] text-[var(--tz-muted)]">
            {selectedPackageObject.props?.picKind ?? 'angle'}:{' '}
            {selectedPackageObject.props?.vA}--{selectedPackageObject.props?.vB}--
            {selectedPackageObject.props?.vC} (символьная тройка защищена)
          </div>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">angle radius</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.angleRadius ?? ''}
              key={`${selectedPackageObject.objectId}-angr`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  angleRadius: e.target.value,
                })
              }
              placeholder="0.8cm"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">angle eccentricity</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.angleEccentricity ?? ''}
              key={`${selectedPackageObject.objectId}-ange`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  angleEccentricity: e.target.value,
                })
              }
              placeholder="1.3"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5 xl:col-span-2">
            <span className="text-[var(--tz-muted)]">Подпись дуги (&quot;...&quot;)</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.label ?? ''}
              key={`${selectedPackageObject.objectId}-anglbl`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  angleQuoteLabel: e.target.value,
                })
              }
              placeholder="$\alpha$"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
        </div>
      )}

      {selectedPackageObject.kind === 'tikz-intersections' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2 text-[11px]">
          <div className="xl:col-span-2 px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] text-[11px] text-[var(--tz-muted)]">
            Аналитический расчёт пересечений выполняет XeLaTeX (координаты экрана не подменяют формулы).
          </div>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Путь A (of=A)</span>
            <input
              type="text"
              list={datalistId}
              defaultValue={selectedPackageObject.props?.ofA ?? ''}
              key={`${selectedPackageObject.objectId}-ix-a`}
              readOnly={axisIntersection}
              onKeyDown={axisIntersection ? undefined : commitOnEnter}
              onBlur={axisIntersection ? undefined : (e) =>
                onPatchPackageObject(selectedPackageObject.objectId, { ofA: e.target.value })
              }
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Путь B (and B)</span>
            <input
              type="text"
              list={datalistId}
              defaultValue={selectedPackageObject.props?.ofB ?? ''}
              key={`${selectedPackageObject.objectId}-ix-b`}
              readOnly={axisIntersection}
              onKeyDown={axisIntersection ? undefined : commitOnEnter}
              onBlur={axisIntersection ? undefined : (e) =>
                onPatchPackageObject(selectedPackageObject.objectId, { ofB: e.target.value })
              }
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Имена точек (by=...)</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.byNames ?? ''}
              key={`${selectedPackageObject.objectId}-ix-by`}
              readOnly={axisIntersection}
              onKeyDown={axisIntersection ? undefined : commitOnEnter}
              onBlur={axisIntersection ? undefined : (e) =>
                onPatchPackageObject(selectedPackageObject.objectId, { byNames: e.target.value })
              }
              placeholder="P, Q"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Префикс (name=...)</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.intersectionPrefix ?? ''}
              key={`${selectedPackageObject.objectId}-ix-name`}
              readOnly={axisIntersection}
              onKeyDown={axisIntersection ? undefined : commitOnEnter}
              onBlur={axisIntersection ? undefined : (e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  intersectionPrefix: e.target.value,
                })
              }
              placeholder="intersections"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          {selectedPackageObject.props?.intersectionLabel && (
            <label className="flex flex-col gap-0.5 xl:col-span-2">
              <span className="text-[var(--tz-muted)]">Положение подписи</span>
              <select
                aria-label="Положение подписи"
                value={selectedPackageObject.props.intersectionLabel.value}
                disabled={!sourceEdit}
                onChange={(event) => {
                  const position = INTERSECTION_LABEL_POSITIONS.find((option) => option === event.target.value);
                  if (position && source && sourceEdit) {
                    const result = patchPackageObjectInSource(source, selectedPackageObject.objectId, {
                      intersectionLabelPosition: position,
                    });
                    if (result.ok) sourceEdit.apply(result.nextSource, result.summaryRu);
                  }
                }}
                className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
              >
                {INTERSECTION_LABEL_POSITIONS.map((position) => (
                  <option key={position} value={position}>{position}</option>
                ))}
              </select>
            </label>
          )}
          {availableNamedPaths.length > 0 && (
            <datalist id={datalistId}>
              {availableNamedPaths.map((np) => (
                <option key={`${np.name}-${np.lineNumber}`} value={np.name} />
              ))}
            </datalist>
          )}
        </div>
      )}

      {selectedPackageObject.kind === 'tikz-dimline' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2 text-[11px]">
          <label className="flex flex-col gap-0.5 xl:col-span-2">
            <span className="text-[var(--tz-muted)]">Подпись измерения (\dimline)</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.dimLabel ?? ''}
              key={`${selectedPackageObject.objectId}-dim-lbl`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  dimLabel: e.target.value,
                })
              }
              placeholder="$4.0\,\mathrm{cm}$"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Выносная start</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.dimExtensionStart ?? ''}
              key={`${selectedPackageObject.objectId}-dim-ext1`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  dimExtensionStart: e.target.value,
                })
              }
              placeholder="0.3cm"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Выносная end</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.dimExtensionEnd ?? ''}
              key={`${selectedPackageObject.objectId}-dim-ext2`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  dimExtensionEnd: e.target.value,
                })
              }
              placeholder="0.3cm"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
        </div>
      )}

      {selectedPackageObject.kind === 'clean-arrow' && (
        <div
          data-testid="inspector-arrows-meta-card"
          className="grid grid-cols-1 xl:grid-cols-3 gap-2 text-[11px]"
        >
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">Наконечник</span>
            <select
              value={
                selectedPackageObject.props?.arrowTip === 'Latex' ? 'Latex' : 'Stealth'
              }
              onChange={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  arrowTip: e.target.value as ArrowTipKind,
                })
              }
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            >
              <option value="Stealth">Stealth</option>
              <option value="Latex">Latex</option>
            </select>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">length</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.arrowLength ?? ''}
              key={`${selectedPackageObject.objectId}-alen`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  arrowLength: e.target.value,
                })
              }
              placeholder="4pt"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[var(--tz-muted)]">width</span>
            <input
              type="text"
              defaultValue={selectedPackageObject.props?.arrowWidth ?? ''}
              key={`${selectedPackageObject.objectId}-awid`}
              onKeyDown={commitOnEnter}
              onBlur={(e) =>
                onPatchPackageObject(selectedPackageObject.objectId, {
                  arrowWidth: e.target.value,
                })
              }
              placeholder="2.5pt"
              className="px-2 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] font-mono text-xs"
            />
          </label>
        </div>
      )}

      {selectedPackageObject.kind === 'pgfplots-axis' &&
        source &&
        onApplyDirectSourcePatch &&
        axisSeriesLiterals.length > 0 && (
          <div className="flex flex-col gap-2 pt-1 border-t border-[var(--tz-outline)]">
            <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
              Серии \addplot (формулы не меняются)
            </div>
            {axisSeriesLiterals.map((ser) => (
              <div
                key={`${selectedPackageObject.objectId}-ser-${ser.seriesIndex}`}
                className="p-2 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] flex flex-col gap-1.5 text-[11px]"
              >
                <div className="font-mono text-[var(--tz-muted)] truncate" title={ser.formulaPreview}>
                  #{ser.seriesIndex + 1} · стр. {ser.lineNumber}: {ser.formulaPreview}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    defaultValue={ser.domain ?? ''}
                    key={`${ser.lineNumber}-dom-${ser.domain ?? ''}`}
                    placeholder="domain=0:2"
                    onKeyDown={commitOnEnter}
                    onBlur={(e) => {
                      const next = e.target.value;
                      if (next.trim() === (ser.domain ?? '')) return;
                      const res = patchAxisSeriesLiteralInSource(
                        source,
                        selectedPackageObject.objectId,
                        ser.seriesIndex,
                        { domain: next }
                      );
                      if (res.ok) onApplyDirectSourcePatch(res.nextSource, `Обновлён domain серии #${ser.seriesIndex + 1}`);
                    }}
                    className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono"
                  />
                  <input
                    type="text"
                    defaultValue={ser.samples ?? ''}
                    key={`${ser.lineNumber}-smp-${ser.samples ?? ''}`}
                    placeholder="samples"
                    onKeyDown={commitOnEnter}
                    onBlur={(e) => {
                      const next = e.target.value;
                      if (next.trim() === (ser.samples ?? '')) return;
                      const res = patchAxisSeriesLiteralInSource(
                        source,
                        selectedPackageObject.objectId,
                        ser.seriesIndex,
                        { samples: next }
                      );
                      if (res.ok) onApplyDirectSourcePatch(res.nextSource, `Обновлён samples серии #${ser.seriesIndex + 1}`);
                    }}
                    className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono"
                  />
                  <input
                    type="text"
                    defaultValue={ser.color ?? ''}
                    key={`${ser.lineNumber}-col-${ser.color ?? ''}`}
                    placeholder="color"
                    onKeyDown={commitOnEnter}
                    onBlur={(e) => {
                      const next = e.target.value;
                      if (next.trim() === (ser.color ?? '')) return;
                      const res = patchAxisSeriesLiteralInSource(
                        source,
                        selectedPackageObject.objectId,
                        ser.seriesIndex,
                        { color: next }
                      );
                      if (res.ok) onApplyDirectSourcePatch(res.nextSource, `Обновлён color серии #${ser.seriesIndex + 1}`);
                    }}
                    className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono"
                  />
                  <input
                    type="text"
                    defaultValue={ser.mark ?? ''}
                    key={`${ser.lineNumber}-mrk-${ser.mark ?? ''}`}
                    placeholder="mark=*"
                    onKeyDown={commitOnEnter}
                    onBlur={(e) => {
                      const next = e.target.value;
                      if (next.trim() === (ser.mark ?? '')) return;
                      const res = patchAxisSeriesLiteralInSource(
                        source,
                        selectedPackageObject.objectId,
                        ser.seriesIndex,
                        { mark: next }
                      );
                      if (res.ok) onApplyDirectSourcePatch(res.nextSource, `Обновлён mark серии #${ser.seriesIndex + 1}`);
                    }}
                    className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono"
                  />
                  <input
                    type="text"
                    defaultValue={ser.lineWidth ?? ''}
                    key={`${ser.lineNumber}-lw-${ser.lineWidth ?? ''}`}
                    placeholder="line width=1pt"
                    onKeyDown={commitOnEnter}
                    onBlur={(e) => {
                      const next = e.target.value;
                      if (next.trim() === (ser.lineWidth ?? '')) return;
                      const res = patchAxisSeriesLiteralInSource(
                        source,
                        selectedPackageObject.objectId,
                        ser.seriesIndex,
                        { lineWidth: next }
                      );
                      if (res.ok) onApplyDirectSourcePatch(res.nextSource, `Обновлён line width серии #${ser.seriesIndex + 1}`);
                    }}
                    className="col-span-2 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
    </>
  );
};

export interface InspectorMathAndForeachCardProps {
  source: string;
  onApplyDirectSourcePatch: (nextSource: string, summaryRu: string) => void;
}

/**
 * Compact document-level Inspector card for SC-MATH-002/003 (\pgfmathdeclarefunction)
 * and SC-MATH-004 (\foreach simple numeric ranges without unrolling).
 */
export const InspectorMathAndForeachCard: React.FC<InspectorMathAndForeachCardProps> = ({
  source,
  onApplyDirectSourcePatch,
}) => {
  const declaredFns = useMemo(() => scanDeclaredPgfMathFunctions(source), [source]);
  const foreachLoops = useMemo(() => scanSimpleForeachLoops(source), [source]);

  if (declaredFns.length === 0 && foreachLoops.length === 0) return null;

  return (
    <div
      data-testid="inspector-math-foreach-card"
      className="p-3 border-b border-[var(--tz-outline)] bg-[var(--tz-window)] flex flex-col gap-2 text-[11px]"
    >
      {declaredFns.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="font-semibold text-[var(--tz-text)]">
            Функции PGF Math
          </div>
          {declaredFns.map((fn) => {
            const calls = scanDeclaredFunctionCalls(source, fn.name, fn.arity);
            return (
              <div
                key={`${fn.name}-${fn.lineNumber}`}
                className="p-2 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)] flex flex-col gap-1"
              >
                <div className="font-mono text-[11px]">
                  <span className="text-[var(--tz-link)]">{fn.name}/{fn.arity}</span>{' '}
                  <span className="text-[var(--tz-muted)]">стр. {fn.lineNumber}</span>
                </div>
                {calls.slice(0, 3).map((call) => (
                  <div key={`${fn.name}-c-${call.callIndex}`} className="flex flex-wrap gap-1 items-center">
                    <span className="text-[11px] text-[var(--tz-muted)] font-mono">
                      стр.{call.lineNumber}:
                    </span>
                    {call.args.map((arg) =>
                      arg.isNumericLiteral ? (
                        <input
                          key={`${call.callIndex}-a-${arg.index}-${arg.raw}`}
                          type="text"
                          defaultValue={arg.raw}
                          title={`Аргумент #${arg.index + 1} (числовой литерал)`}
                          onKeyDown={commitOnEnter}
                          onBlur={(e) => {
                            const next = e.target.value.trim();
                            if (!next || next === arg.raw) return;
                            const res = patchDeclaredFunctionCallLiteralArgInSource(
                              source,
                              fn.name,
                              call.callIndex,
                              arg.index,
                              next
                            );
                            if (res.ok) {
                              onApplyDirectSourcePatch(
                                res.nextSource,
                                `Изменён аргумент #${arg.index + 1} вызова ${fn.name}`
                              );
                            }
                          }}
                          className="w-14 px-1 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
                        />
                      ) : (
                        <span
                          key={`${call.callIndex}-a-${arg.index}`}
                          title="Выражение PGF Math (только в коде — не перезаписывается числом)"
                          className="px-1.5 py-0.5 rounded border border-dashed border-[var(--tz-outline)] font-mono text-[11px] text-[var(--tz-muted)]"
                        >
                          {arg.raw}
                        </span>
                      )
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {foreachLoops.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="font-semibold text-[var(--tz-text)]">
            Циклы \foreach (без разворачивания)
          </div>
          {foreachLoops.slice(0, 4).map((lp) => (
            <div
              key={`fe-${lp.lineNumber}`}
              className="flex items-center gap-1 font-mono text-[11px] p-1.5 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]"
            >
              <span className="text-[var(--tz-link)]">{lp.variable}</span>
              <input
                type="text"
                defaultValue={lp.start}
                key={`fe-${lp.lineNumber}-s-${lp.start}`}
                onKeyDown={commitOnEnter}
                onBlur={(e) => {
                  const res = patchSimpleForeachBoundsInSource(
                    source,
                    lp.lineNumber,
                    e.target.value,
                    lp.next ?? '',
                    lp.end
                  );
                  if (res.ok && res.nextSource !== source) {
                    onApplyDirectSourcePatch(res.nextSource, `Обновлён диапазон \\foreach (стр. ${lp.lineNumber})`);
                  }
                }}
                className="w-11 px-1 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)]"
              />
              <span className="text-[var(--tz-muted)]">…</span>
              <input
                type="text"
                defaultValue={lp.end}
                key={`fe-${lp.lineNumber}-e-${lp.end}`}
                onKeyDown={commitOnEnter}
                onBlur={(e) => {
                  const res = patchSimpleForeachBoundsInSource(
                    source,
                    lp.lineNumber,
                    lp.start,
                    lp.next ?? '',
                    e.target.value
                  );
                  if (res.ok && res.nextSource !== source) {
                    onApplyDirectSourcePatch(res.nextSource, `Обновлён диапазон \\foreach (стр. ${lp.lineNumber})`);
                  }
                }}
                className="w-11 px-1 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)]"
              />
              <span className="text-[11px] text-[var(--tz-muted)] ml-auto">:{lp.lineNumber}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
