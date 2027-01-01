import React, { useMemo, useState } from 'react';
import { Link2, Minus, Plus, Sigma, Sparkles, Waypoints } from 'lucide-react';
import type { OwnedPrimitive } from '../../domain/tikzEngine';
import {
  applyTikzOrthogonalAlignment,
  applyTikzRelativePositioning,
  autoConnectMissingTikzDependencies,
  bindPrimitiveParamToVariable,
  constructTikzAnglePic,
  constructTikzRelationalIntersection,
  constructTikzRelationalMidpoint,
  constructTikzRelationalPerpendicular,
  detectMissingTikzLibrariesAndPackages,
  extractNamedTikzAnchors,
  extractTikzVariables,
  getSteppableTikzVariables,
  insertTikzParametricArc,
  upsertTikzVariable,
} from '../../domain/tikzSemanticEngine';
import type { RelativeDirection, TikzVariableEntry } from '../../domain/tikzSemanticEngine';

export interface InspectorTikzSemanticsCardProps {
  source: string;
  ownedPrimitives: OwnedPrimitive[];
  selectedPrimitive: OwnedPrimitive | null;
  selectedPrimitives: OwnedPrimitive[];
  onApplyDirectSourcePatch: (nextSource: string, summaryRu: string) => void;
}

const DIRECTIONS: Array<{ id: RelativeDirection; labelRu: string }> = [
  { id: 'right', labelRu: 'Справа' },
  { id: 'left', labelRu: 'Слева' },
  { id: 'above', labelRu: 'Сверху' },
  { id: 'below', labelRu: 'Снизу' },
];

export const InspectorTikzSemanticsCard: React.FC<InspectorTikzSemanticsCardProps> = ({
  source,
  ownedPrimitives,
  selectedPrimitive,
  selectedPrimitives,
  onApplyDirectSourcePatch,
}) => {
  const [newVarName, setNewVarName] = useState('');
  const [newVarExpr, setNewVarExpr] = useState('1.00');
  const [posDir, setPosDir] = useState<RelativeDirection>('right');
  const [posDist, setPosDist] = useState('0.8cm');
  const [statusRu, setStatusRu] = useState<string | null>(null);
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const { entries: variables, values: varValues } = useMemo(
    () => extractTikzVariables(source),
    [source]
  );
  const steppableVariables = useMemo(
    () => expanded ? getSteppableTikzVariables(source, variables) : null,
    [expanded, source, variables]
  );
  const anchors = useMemo(
    () => extractNamedTikzAnchors(source, ownedPrimitives, varValues),
    [source, ownedPrimitives, varValues]
  );
  const baseAnchors = useMemo(
    () => anchors.filter((a) => a.kind !== 'anchor'),
    [anchors]
  );
  const missingDeps = useMemo(
    () => detectMissingTikzLibrariesAndPackages(source),
    [source]
  );

  const applyResult = (res: { ok: boolean; nextSource: string; summaryRu: string; errorRu?: string }) => {
    if (!res.ok) {
      setErrorRu(res.errorRu ?? 'Операция не выполнена.');
      setStatusRu(null);
      return;
    }
    setErrorRu(null);
    setStatusRu(res.summaryRu);
    onApplyDirectSourcePatch(res.nextSource, res.summaryRu);
  };

  const handleStepVar = (variable: TikzVariableEntry, delta: number) => {
    if (!steppableVariables?.has(variable)) return;
    const decimalPlaces = Math.max(2, variable.expr.split('.')[1]?.length ?? 0);
    applyResult(upsertTikzVariable(source, variable.name, (Number(variable.expr) + delta).toFixed(decimalPlaces)));
  };

  const handleAddVar = () => {
    const res = upsertTikzVariable(source, newVarName, newVarExpr, 'Параметр чертежа');
    applyResult(res);
    if (res.ok) {
      setNewVarName('');
    }
  };

  const canIntersect = selectedPrimitives.length >= 2;
  const pointPrim = selectedPrimitives.find((p) => p.tool === 'node');
  const segPrim = selectedPrimitives.find((p) => p.tool === 'line' || p.tool === 'arrow');

  return (
    <section
      data-testid="inspector-tikz-semantics-card"
      className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] px-3 py-2 text-[11px] space-y-2"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left font-semibold text-[var(--tz-text)]"
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <Sigma className="w-3.5 h-3.5 text-[var(--tz-link)] shrink-0" />
          <span>Переменные и геометрия TikZ</span>
          <span className="tz-badge tabular-nums">{variables.length}</span>
        </span>
        <span className="text-[var(--tz-muted)] tabular-nums">{expanded ? '−' : '+'}</span>
      </button>

      {expanded && (
        <div className="space-y-2.5">
          {/* Missing Preamble Libraries 1-click Auto-Connect */}
          {missingDeps.length > 0 && (
            <div
              data-testid="inspector-missing-tikz-libs"
              className="p-2 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] flex items-center justify-between gap-2"
            >
              <span className="min-w-0 truncate">
                Не подключены: <strong>{missingDeps.map((d) => d.name).join(', ')}</strong>
              </span>
              <button
                type="button"
                onClick={() => applyResult(autoConnectMissingTikzDependencies(source))}
                className="tz-btn h-6 border-[var(--tz-warn-border)] bg-[var(--tz-panel)] text-[var(--tz-warn)] shrink-0"
              >
                Подключить
              </button>
            </div>
          )}

          {/* Symbolic Variables (\pgfmathsetmacro) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[var(--tz-muted)]">
              <span>Переменные (\pgfmathsetmacro)</span>
              {baseAnchors.length > 0 && (
                <span className="tabular-nums" title={baseAnchors.map((a) => `(${a.name})`).join(', ')}>
                  Точек: {baseAnchors.length}
                </span>
              )}
            </div>

            {variables.length === 0 ? (
              <div className="text-[var(--tz-muted)] px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]/60">
                Пока нет переменных. Задайте параметр (например, <code>R = 0.85</code>), чтобы управлять размерами и связями.
              </div>
            ) : (
              <div className="space-y-1 max-h-32 overflow-y-auto pr-0.5">
                {variables.map((v, index) => (
                  <div
                    key={`${v.name}-${index}`}
                    className="flex items-center gap-1 px-1.5 py-1 rounded bg-[var(--tz-inset)] border border-[var(--tz-outline)]/70"
                  >
                    <code className="font-mono text-[var(--tz-link)] font-semibold shrink-0">
                      \{v.name}
                    </code>
                    <span className="text-[var(--tz-muted)]">=</span>
                    <code className="font-mono text-[var(--tz-text)] truncate flex-1 min-w-0" title={v.commentRu}>
                      {v.expr}
                    </code>
                    {steppableVariables?.has(v) && (
                      <>
                        <button
                          type="button"
                          aria-label={`Уменьшить переменную ${v.name}`}
                          onClick={() => handleStepVar(v, -0.1)}
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Увеличить переменную ${v.name}`}
                          onClick={() => handleStepVar(v, 0.1)}
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)]"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </>
                    )}
                    {selectedPrimitive?.tool === 'circle' && (
                      <button
                        type="button"
                        title={`Привязать радиус #${selectedPrimitive.id} к \\${v.name}`}
                        onClick={() =>
                          applyResult(
                            bindPrimitiveParamToVariable(source, selectedPrimitive.id, 'radius', v.name)
                          )
                        }
                        className="px-1 h-5 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-link)]"
                      >
                        →R
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1 pt-0.5">
              <input
                type="text"
                placeholder="Имя (R)"
                value={newVarName}
                onChange={(e) => setNewVarName(e.target.value)}
                aria-label="Имя новой переменной TikZ"
                className="w-20 h-6 px-1.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]"
              />
              <input
                type="text"
                placeholder="Значение / expr"
                value={newVarExpr}
                onChange={(e) => setNewVarExpr(e.target.value)}
                aria-label="Выражение новой переменной TikZ"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddVar();
                  }
                }}
                className="flex-1 min-w-0 h-6 px-1.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]"
              />
              <button
                type="button"
                data-testid="tikz-add-var-btn"
                onClick={handleAddVar}
                title="Создать или обновить \\pgfmathsetmacro"
                className="tz-btn h-6 px-2 shrink-0"
              >
                + Переменная
              </button>
            </div>
          </div>

          {/* Relative positioning & orthogonal alignment */}
          <div className="pt-1.5 border-t border-[var(--tz-outline)]/60 space-y-1.5">
            <div className="inline-flex items-center gap-1 text-[var(--tz-muted)]">
              <Link2 className="w-3 h-3" />
              <span>Привязки и построения TikZ</span>
            </div>

            {selectedPrimitives.length >= 2 && (
              <div className="flex items-center gap-1">
                <select
                  aria-label="Направление positioning"
                  value={posDir}
                  onChange={(e) => setPosDir(e.target.value as RelativeDirection)}
                  className="h-6 px-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[11px]"
                >
                  {DIRECTIONS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.labelRu}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={posDist}
                  onChange={(e) => setPosDist(e.target.value)}
                  aria-label="Смещение positioning"
                  className="w-16 h-6 px-1.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] font-mono text-[11px]"
                />
                <button
                  type="button"
                  data-testid="tikz-positioning-apply-btn"
                  onClick={() => {
                    const anchor = selectedPrimitives[0];
                    const targets = selectedPrimitives.slice(1).map((p) => p.id);
                    applyResult(applyTikzRelativePositioning(source, targets, anchor.id, posDir, posDist));
                  }}
                  title="Привязать через \\usetikzlibrary{positioning} (например, right=0.8cm of N1)"
                  className="tz-btn h-6 flex-1 justify-center"
                >
                  =of #{selectedPrimitives[0].id}
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                data-testid="tikz-rel-intersect-btn"
                disabled={!canIntersect}
                onClick={() =>
                  applyResult(
                    constructTikzRelationalIntersection(
                      source,
                      selectedPrimitives[0].id,
                      selectedPrimitives[1].id,
                      'I'
                    )
                  )
                }
                title={
                  canIntersect
                    ? 'Построить реляционное пересечение name intersections={of=pA and pB}'
                    : 'Выделите 2 пути на холсте'
                }
                className="tz-btn h-6 justify-center disabled:opacity-45"
              >
                <Waypoints className="w-3 h-3" />
                <span>Пересечение</span>
              </button>
              <button
                type="button"
                data-testid="tikz-rel-perp-btn"
                disabled={!(pointPrim && segPrim)}
                onClick={() =>
                  applyResult(
                    constructTikzRelationalPerpendicular(source, pointPrim!.id, segPrim!.id, 'H1')
                  )
                }
                title={
                  pointPrim && segPrim
                    ? 'Построить перпендикуляр ($(A)!(P)!(B)$) и знак 90° (angles)'
                    : 'Выделите узел (node) и отрезок (line/arrow)'
                }
                className="tz-btn h-6 justify-center disabled:opacity-45"
              >
                <span>Перпенд. ∟</span>
              </button>
              <button
                type="button"
                disabled={baseAnchors.length < 2}
                onClick={() =>
                  applyResult(
                    constructTikzRelationalMidpoint(
                      source,
                      baseAnchors[0].name,
                      baseAnchors[1].name,
                      '0.5',
                      'M1'
                    )
                  )
                }
                title={
                  baseAnchors.length >= 2
                    ? `Середина между (${baseAnchors[0].name}) и (${baseAnchors[1].name}) через calc`
                    : 'Нужны минимум 2 именованные точки'
                }
                className="tz-btn h-6 justify-center disabled:opacity-45"
              >
                <span>Середина (calc)</span>
              </button>
              <button
                type="button"
                disabled={baseAnchors.length < 3}
                onClick={() =>
                  applyResult(
                    constructTikzAnglePic(
                      source,
                      baseAnchors[0].name,
                      baseAnchors[1].name,
                      baseAnchors[2].name,
                      '\\alpha',
                      '0.6cm'
                    )
                  )
                }
                title={
                  baseAnchors.length >= 3
                    ? `Дуга угла ${baseAnchors[0].name}--${baseAnchors[1].name}--${baseAnchors[2].name}`
                    : 'Нужны минимум 3 именованные точки'
                }
                className="tz-btn h-6 justify-center disabled:opacity-45"
              >
                <span>Угол ∠ (pic)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const center = baseAnchors[0]?.name ?? '0,0';
                  const rExpr = variables[0] ? `\\${variables[0].name}` : '1.0cm';
                  applyResult(insertTikzParametricArc(source, center, '0', '60', rExpr));
                }}
                title="Вставить параметрическую дугу TikZ (arc [start angle, end angle, radius])"
                className="tz-btn h-6 justify-center"
              >
                <Sparkles className="w-3 h-3" />
                <span>Дуга (arc)</span>
              </button>
              <button
                type="button"
                disabled={!(selectedPrimitive && baseAnchors.length >= 2)}
                onClick={() =>
                  applyResult(
                    applyTikzOrthogonalAlignment(
                      source,
                      selectedPrimitive!.id,
                      baseAnchors[0].name,
                      baseAnchors[1].name,
                      '|-'
                    )
                  )
                }
                title="Выровнять выбранный узел/окружность по ортогональной точке (A |- B)"
                className="tz-btn h-6 justify-center disabled:opacity-45"
              >
                <span>(A |- B)</span>
              </button>
            </div>
          </div>

          {errorRu && (
            <div className="px-2 py-1 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] text-[var(--tz-err)]">
              {errorRu}
            </div>
          )}
          {statusRu && !errorRu && (
            <div className="px-2 py-1 rounded border border-[var(--tz-ok-border)] bg-[var(--tz-ok-bg)] text-[var(--tz-ok)]">
              {statusRu}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
