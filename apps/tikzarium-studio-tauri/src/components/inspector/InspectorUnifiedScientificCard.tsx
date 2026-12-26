import React, { useMemo, useState } from 'react';
import { AlertTriangle, FlaskConical, Plus, Ruler } from 'lucide-react';
import {
  planConnectCircuitikzPins,
  planInsertOpticsElement,
  planInsertOrPatchDimline,
  planPatchPgfplotsAxis,
  planSetTdplotCamera,
  scanAllScientificPackages,
} from '../../domain/tikz-cst';
import type { OpticsElementKind } from '../../domain/tikz-cst';

interface InspectorUnifiedScientificCardProps {
  source: string;
  onApplySourcePatch: (nextSource: string, descriptionRu: string) => void;
}

const OPTICS_KINDS: OpticsElementKind[] = [
  'lens',
  'concave lens',
  'mirror',
  'beam splitter',
  'screen',
  'laser',
  'slit',
];

export const InspectorUnifiedScientificCard: React.FC<InspectorUnifiedScientificCardProps> = ({
  source,
  onApplySourcePatch,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [axisKey, setAxisKey] = useState('grid');
  const [axisVal, setAxisVal] = useState('major');
  const [pinFrom, setPinFrom] = useState('U1.out');
  const [pinTo, setPinTo] = useState('R1.west');
  const [tdTheta, setTdTheta] = useState('70');
  const [tdPhi, setTdPhi] = useState('110');
  const [opticsKind, setOpticsKind] = useState<OpticsElementKind>('lens');
  const [dimA, setDimA] = useState('(0,0)');
  const [dimB, setDimB] = useState('(2,0)');
  const [dimLabel, setDimLabel] = useState('$L$');
  const [feedback, setFeedback] = useState<string | null>(null);

  const report = useMemo(() => {
    try {
      return scanAllScientificPackages(source);
    } catch {
      return null;
    }
  }, [source]);

  const handlePatchAxis = () => {
    try {
      const res = planPatchPgfplotsAxis(source, 0, axisKey.trim(), axisVal.trim());
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось обновить ось pgfplots.');
        return;
      }
      onApplySourcePatch(res.nextSource, `Обновлён ключ ${axisKey} оси pgfplots`);
      setFeedback(`Ось pgfplots обновлена (${axisKey}=${axisVal}).`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка патча pgfplots.');
    }
  };

  const handleConnectPins = () => {
    try {
      const res = planConnectCircuitikzPins(source, pinFrom.trim(), pinTo.trim(), '|-');
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось соединить выводы circuitikz.');
        return;
      }
      onApplySourcePatch(res.nextSource, `Соединены выводы ${pinFrom} → ${pinTo}`);
      setFeedback(`Добавлено соединение ${pinFrom} |- ${pinTo}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка circuitikz.');
    }
  };

  const handleSetTdplot = () => {
    try {
      const th = Number(tdTheta);
      const ph = Number(tdPhi);
      const res = planSetTdplotCamera(source, th, ph);
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось обновить камеру 3dplot.');
        return;
      }
      onApplySourcePatch(res.nextSource, `Камера tikz-3dplot: (${th}°, ${ph}°)`);
      setFeedback(`Установлен ракурс 3dplot: θ=${th}°, φ=${ph}°.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка tikz-3dplot.');
    }
  };

  const handleInsertOptics = () => {
    try {
      const res = planInsertOpticsElement(source, opticsKind, '(2,0)');
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить элемент optics.');
        return;
      }
      onApplySourcePatch(res.nextSource, `Добавлен элемент optics: ${opticsKind}`);
      setFeedback(`Вставлен элемент '${opticsKind}'.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка tikz-optics.');
    }
  };

  const handleInsertDimline = () => {
    try {
      const res = planInsertOrPatchDimline(source, dimA.trim(), dimB.trim(), dimLabel);
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось вставить \\dimline.');
        return;
      }
      onApplySourcePatch(res.nextSource, `Добавлен размер \\dimline ${dimA}–${dimB}`);
      setFeedback('Добавлена размерная линия \\dimline.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка tikz-dimline.');
    }
  };

  const detectedCount = report?.detectedPackages.length ?? 0;

  return (
    <section
      data-testid="inspector-unified-scientific-card"
      className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] px-3 py-2 text-[11px] text-[var(--tz-text)]"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left font-medium hover:text-[var(--tz-link)]"
      >
        <span className="inline-flex items-center gap-1.5">
          <FlaskConical className="w-3.5 h-3.5 text-[var(--tz-link)] shrink-0" />
          <span>Пакеты и адаптеры рисунка</span>
        </span>
        <span className="text-[11px] text-[var(--tz-muted)] tabular-nums">
          {detectedCount} акт. · {expanded ? '▴' : '▾'}
        </span>
      </button>

      {expanded && (
        <div className="mt-2.5 flex flex-col gap-2">
          {report && report.detectedPackages.length > 0 && (
            <div className="text-[11px] text-[var(--tz-muted)]">
              Активны:{' '}
              <span className="font-mono text-[var(--tz-text)]">
                {report.detectedPackages.join(', ')}
              </span>
            </div>
          )}

          {report?.requiresLuaLatex && (
            <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[var(--tz-warn)] text-[11px] flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>Обнаружены конструкции, требующие LuaLaTeX (tkz-elements / directlua).</span>
            </div>
          )}

          {/* PGFPlots */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1">
            <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
              PGFPlots (осей: {report?.pgfplotsAxes.length ?? 0})
            </div>
            <div className="grid grid-cols-3 gap-1">
              <input
                type="text"
                value={axisKey}
                onChange={(e) => setAxisKey(e.target.value)}
                aria-label="Ключ оси pgfplots"
                placeholder="grid"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={axisVal}
                onChange={(e) => setAxisVal(e.target.value)}
                aria-label="Значение ключа оси pgfplots"
                placeholder="major"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handlePatchAxis}
                disabled={!report || report.pgfplotsAxes.length === 0}
                title={
                  report && report.pgfplotsAxes.length > 0
                    ? 'Обновить выбранный ключ у первой оси pgfplots'
                    : 'В документе не найдено окружение \\begin{axis} (PGFPlots)'
                }
                className="px-1.5 py-0.5 rounded bg-[var(--tz-accent)] text-white text-[11px] font-medium disabled:opacity-40"
              >
                Ось
              </button>
            </div>
          </div>

          {/* CircuiTikZ pin router */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1">
            <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
              CircuiTikZ: соединение выводов (|-)
            </div>
            <div className="grid grid-cols-3 gap-1">
              <input
                type="text"
                value={pinFrom}
                onChange={(e) => setPinFrom(e.target.value)}
                aria-label="Начальный вывод circuitikz"
                placeholder="U1.out"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={pinTo}
                onChange={(e) => setPinTo(e.target.value)}
                aria-label="Конечный вывод circuitikz"
                placeholder="R1.west"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleConnectPins}
                className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                Соединить
              </button>
            </div>
          </div>

          {/* tikz-3dplot & optics */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1.5">
            <div className="grid grid-cols-3 gap-1">
              <input
                type="text"
                value={tdTheta}
                onChange={(e) => setTdTheta(e.target.value)}
                aria-label="Угол theta 3dplot"
                placeholder="70"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={tdPhi}
                onChange={(e) => setTdPhi(e.target.value)}
                aria-label="Угол phi 3dplot"
                placeholder="110"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleSetTdplot}
                className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                3D камера
              </button>
            </div>
            <div className="flex items-center gap-1">
              <select
                aria-label="Оптический элемент tikz-optics"
                value={opticsKind}
                onChange={(e) => setOpticsKind(e.target.value as OpticsElementKind)}
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              >
                {OPTICS_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleInsertOptics}
                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                <Plus className="w-3 h-3" /> optics
              </button>
            </div>
          </div>

          {/* tikz-dimline */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1">
            <div className="text-[11px] font-semibold text-[var(--tz-muted)] inline-flex items-center gap-1">
              <Ruler className="w-3 h-3" /> Размер (tikz-dimline)
            </div>
            <div className="grid grid-cols-4 gap-1">
              <input
                type="text"
                value={dimA}
                onChange={(e) => setDimA(e.target.value)}
                aria-label="Точка A dimline"
                placeholder="(0,0)"
                className="px-1 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={dimB}
                onChange={(e) => setDimB(e.target.value)}
                aria-label="Точка B dimline"
                placeholder="(2,0)"
                className="px-1 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={dimLabel}
                onChange={(e) => setDimLabel(e.target.value)}
                aria-label="Подпись dimline"
                placeholder="$L$"
                className="px-1 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleInsertDimline}
                className="px-1 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                +dim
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
