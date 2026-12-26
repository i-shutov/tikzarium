import React, { useMemo, useState } from 'react';
import { Compass, GitBranch, Maximize2, Plus, Target } from 'lucide-react';
import {
  parseCleanNodeSpec,
  parseTikzCst,
  planConstructPathIntersections,
  planInsertAnglePic,
  planInsertCircleThrough,
  planInsertFitNode,
  planInsertPerpendicularFoot,
  planInsertPositionedNode,
} from '../../domain/tikz-cst';
import type { PositioningDirection, TikzStatement } from '../../domain/tikz-cst';
import { ensureExtensionPreambleRequirements } from '../../domain/tikzExtensionsSuite';

interface InspectorRelationalNodeCardProps {
  source: string;
  onApplySourcePatch: (nextSource: string, descriptionRu: string) => void;
}

const POS_DIRS: PositioningDirection[] = [
  'right',
  'left',
  'above',
  'below',
  'above right',
  'above left',
  'below right',
  'below left',
];

function collectNodes(list: readonly TikzStatement[], out: TikzStatement[]): void {
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (s.kind === 'node') out.push(s);
    if (s.children.length > 0) collectNodes(s.children, out);
  }
}

export const InspectorRelationalNodeCard: React.FC<InspectorRelationalNodeCardProps> = ({
  source,
  onApplySourcePatch,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [posDir, setPosDir] = useState<PositioningDirection>('right');
  const [posDist, setPosDist] = useState('1.5');
  const [posTarget, setPosTarget] = useState('A');
  const [posName, setPosName] = useState('B');
  const [posLabel, setPosLabel] = useState('Узел');
  const [onGrid, setOnGrid] = useState(false);
  const [fitTargets, setFitTargets] = useState('A,B');
  const [fitName, setFitName] = useState('GroupBox');
  const [intPathA, setIntPathA] = useState('p1');
  const [intPathB, setIntPathB] = useState('p2');
  const [intBy, setIntBy] = useState('I1');
  const [circleCenter, setCircleCenter] = useState('A');
  const [circleThrough, setCircleThrough] = useState('B');
  const [angleRays, setAngleRays] = useState('A,O,B');
  const [angleRight, setAngleRight] = useState(false);
  const [perpPoint, setPerpPoint] = useState('P');
  const [perpSeg, setPerpSeg] = useState('A,B');
  const [perpFoot, setPerpFoot] = useState('H');
  const [feedback, setFeedback] = useState<string | null>(null);

  const nodeSummary = useMemo(() => {
    try {
      const doc = parseTikzCst(source);
      const nodes: TikzStatement[] = [];
      for (const pic of doc.pictures) collectNodes(pic.statements, nodes);
      const named: string[] = [];
      let multipartCount = 0;
      let fitCount = 0;
      let posCount = 0;
      for (let i = 0; i < nodes.length && i < 128; i++) {
        const spec = parseCleanNodeSpec(source.slice(nodes[i].span.start, nodes[i].span.end), nodes[i].span.start);
        if (!spec) continue;
        if (spec.name) named.push(spec.name);
        if (spec.multipartParts.length > 1) multipartCount++;
        if (spec.fitTargets.length > 0) fitCount++;
        if (spec.positioning) posCount++;
      }
      return { total: nodes.length, named, multipartCount, fitCount, posCount };
    } catch {
      return { total: 0, named: [], multipartCount: 0, fitCount: 0, posCount: 0 };
    }
  }, [source]);

  const applyWithLibs = (nextTex: string, libs: string[], descRu: string) => {
    const pre = ensureExtensionPreambleRequirements(nextTex, [], libs);
    const finalTex = pre.addedEntries.length > 0 ? pre.nextSource : nextTex;
    onApplySourcePatch(finalTex, descRu);
    setFeedback(
      pre.addedEntries.length > 0
        ? `${descRu} (+библиотеки: ${pre.addedEntries.join(', ')})`
        : descRu
    );
  };

  const handleInsertPositioned = () => {
    try {
      const dist = Number(posDist);
      const res = planInsertPositionedNode(source, {
        name: posName.trim() || undefined,
        dir: posDir,
        distanceCm: Number.isFinite(dist) && dist >= 0 ? dist : 1.5,
        target: posTarget.trim(),
        onGrid,
        content: posLabel,
        extraOpts: ['draw'],
      });
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить позиционированный узел.');
        return;
      }
      applyWithLibs(res.nextSource, ['positioning'], 'Добавлен узел (positioning)');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка вставки узла positioning.');
    }
  };

  const handleInsertFit = () => {
    try {
      const targets = fitTargets
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = planInsertFitNode(source, {
        name: fitName.trim() || undefined,
        targets,
        innerSep: '4pt',
        styleOpts: ['draw', 'dashed'],
      });
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить рамку fit.');
        return;
      }
      applyWithLibs(res.nextSource, ['fit'], 'Добавлена охватывающая рамка (fit)');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка вставки рамки fit.');
    }
  };

  const handleInsertIntersections = () => {
    try {
      const byNames = intBy
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = planConstructPathIntersections(source, intPathA.trim(), intPathB.trim(), byNames);
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить name intersections.');
        return;
      }
      applyWithLibs(res.nextSource, ['intersections'], 'Добавлено пересечение путей');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка intersections.');
    }
  };

  const handleInsertCircleThrough = () => {
    try {
      const res = planInsertCircleThrough(source, circleCenter.trim(), circleThrough.trim(), 'circ');
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить circle through.');
        return;
      }
      applyWithLibs(res.nextSource, ['through'], 'Добавлена окружность (through)');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка through.');
    }
  };

  const handleInsertAnglePic = () => {
    try {
      const parts = angleRays
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length !== 3) {
        setFeedback('Укажите 3 точки угла через запятую, например A,O,B.');
        return;
      }
      const res = planInsertAnglePic(source, {
        rayA: parts[0],
        vertexO: parts[1],
        rayB: parts[2],
        rightAngle: angleRight,
        labelTex: angleRight ? undefined : '$\\alpha$',
        radius: '0.6cm',
      });
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить маркер угла.');
        return;
      }
      const libs = angleRight ? ['angles'] : ['angles', 'quotes'];
      applyWithLibs(res.nextSource, libs, 'Добавлен маркер угла (\\pic)');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка вставки \\pic угла.');
    }
  };

  const handleInsertPerpFoot = () => {
    try {
      const seg = perpSeg
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (seg.length !== 2) {
        setFeedback('Укажите 2 точки отрезка через запятую, например A,B.');
        return;
      }
      const res = planInsertPerpendicularFoot(source, {
        pointCoord: perpPoint.trim(),
        segA: seg[0],
        segB: seg[1],
        footName: perpFoot.trim(),
      });
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить проекцию перпендикуляра.');
        return;
      }
      applyWithLibs(res.nextSource, ['calc'], 'Добавлено основание перпендикуляра (calc)');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка вставки проекции.');
    }
  };

  return (
    <section
      data-testid="inspector-relational-node-card"
      className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] px-3 py-2 text-[11px] text-[var(--tz-text)]"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left font-medium hover:text-[var(--tz-link)]"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Compass className="w-3.5 h-3.5 text-[var(--tz-link)] shrink-0" />
          <span className="truncate">Узлы positioning, fit и геометрия</span>
        </span>
        <span className="text-[11px] font-mono text-[var(--tz-muted)] tabular-nums whitespace-nowrap shrink-0">
          {nodeSummary.total} узл. · {expanded ? '▴' : '▾'}
        </span>
      </button>

      {expanded && (
        <div className="mt-2.5 flex flex-col gap-2.5">
          {nodeSummary.named.length > 0 && (
            <div className="text-[11px] text-[var(--tz-muted)] truncate">
              Имена: <span className="font-mono">{nodeSummary.named.slice(0, 8).join(', ')}</span>
              {nodeSummary.multipartCount > 0 ? ` · multipart: ${nodeSummary.multipartCount}` : ''}
              {nodeSummary.fitCount > 0 ? ` · fit: ${nodeSummary.fitCount}` : ''}
            </div>
          )}

          {/* Positioning */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] inline-flex items-center gap-1">
              <GitBranch className="w-3 h-3" /> Позиционирование (positioning)
            </div>
            <div className="grid grid-cols-3 gap-1">
              <select
                aria-label="Направление positioning"
                value={posDir}
                onChange={(e) => setPosDir(e.target.value as PositioningDirection)}
                className="px-1 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              >
                {POS_DIRS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={posDist}
                onChange={(e) => setPosDist(e.target.value)}
                aria-label="Расстояние в см"
                placeholder="1.5"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={posTarget}
                onChange={(e) => setPosTarget(e.target.value)}
                aria-label="Целевой узел"
                placeholder="A"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={posName}
                onChange={(e) => setPosName(e.target.value)}
                aria-label="Имя нового узла"
                placeholder="B"
                className="w-16 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={posLabel}
                onChange={(e) => setPosLabel(e.target.value)}
                aria-label="Подпись нового узла"
                placeholder="Текст"
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] text-[11px]"
              />
              <label className="inline-flex items-center gap-1 text-[11px] text-[var(--tz-muted)] whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={onGrid}
                  onChange={(e) => setOnGrid(e.target.checked)}
                />
                on grid
              </label>
            </div>
            <button
              type="button"
              onClick={handleInsertPositioned}
              className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded bg-[var(--tz-accent)] text-white text-[11px] font-medium hover:opacity-95"
            >
              <Plus className="w-3 h-3" /> Вставить узел positioning
            </button>
          </div>

          {/* Fit */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] inline-flex items-center gap-1">
              <Maximize2 className="w-3 h-3" /> Охват группы (fit)
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={fitTargets}
                onChange={(e) => setFitTargets(e.target.value)}
                aria-label="Целевые узлы fit через запятую"
                placeholder="A,B"
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={fitName}
                onChange={(e) => setFitName(e.target.value)}
                aria-label="Имя рамки fit"
                placeholder="Box"
                className="w-20 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleInsertFit}
                className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px] whitespace-nowrap"
              >
                Вставить
              </button>
            </div>
          </div>

          {/* Intersections / Through / Angles / Perpendicular Foot */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] inline-flex items-center gap-1">
              <Target className="w-3 h-3" /> Построения (intersections · through · angles · calc)
            </div>
            <div className="grid grid-cols-4 gap-1">
              <input
                type="text"
                value={intPathA}
                onChange={(e) => setIntPathA(e.target.value)}
                aria-label="Путь A"
                placeholder="p1"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={intPathB}
                onChange={(e) => setIntPathB(e.target.value)}
                aria-label="Путь B"
                placeholder="p2"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={intBy}
                onChange={(e) => setIntBy(e.target.value)}
                aria-label="Имена пересечений"
                placeholder="I1"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleInsertIntersections}
                title="Вставить name intersections={of=A and B, by={I1}} и подключить intersections"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                ∩
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              <input
                type="text"
                value={circleCenter}
                onChange={(e) => setCircleCenter(e.target.value)}
                aria-label="Центр circle through"
                placeholder="A"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={circleThrough}
                onChange={(e) => setCircleThrough(e.target.value)}
                aria-label="Точка на окружности"
                placeholder="B"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleInsertCircleThrough}
                className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                Окружность
              </button>
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={angleRays}
                onChange={(e) => setAngleRays(e.target.value)}
                aria-label="Точки угла A,O,B"
                placeholder="A,O,B"
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <label className="inline-flex items-center gap-1 text-[11px] text-[var(--tz-muted)] whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={angleRight}
                  onChange={(e) => setAngleRight(e.target.checked)}
                />
                90°
              </label>
              <button
                type="button"
                onClick={handleInsertAnglePic}
                className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                Угол
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              <input
                type="text"
                value={perpPoint}
                onChange={(e) => setPerpPoint(e.target.value)}
                aria-label="Точка P для перпендикуляра"
                placeholder="P"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={perpSeg}
                onChange={(e) => setPerpSeg(e.target.value)}
                aria-label="Отрезок A,B"
                placeholder="A,B"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={perpFoot}
                onChange={(e) => setPerpFoot(e.target.value)}
                aria-label="Имя основания H"
                placeholder="H"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleInsertPerpFoot}
                title="Вставить основание перпендикуляра ($(A)!(P)!(B)$) и подключить calc"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                ⊥
              </button>
            </div>
          </div>

          {feedback && (
            <div className="text-[11px] text-[var(--tz-link)] leading-snug">{feedback}</div>
          )}
        </div>
      )}
    </section>
  );
};
