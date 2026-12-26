import React, { useMemo, useState } from 'react';
import { GitFork, Grid2x2, Link2, Plus, AlertTriangle } from 'lucide-react';
import {
  detectGraphdrawingLuaLatexRequirement,
  inspectChains,
  parseGraphSpec,
  parseMatrixSpec,
  parseTikzCst,
  parseTikzTree,
  planAppendChainNode,
  planAppendTreeChild,
  planInsertMatrixRow,
  planPatchMatrixCell,
} from '../../domain/tikz-cst';
import type { TikzStatement } from '../../domain/tikz-cst';

interface InspectorStructuralLayoutCardProps {
  source: string;
  onApplySourcePatch: (nextSource: string, descriptionRu: string) => void;
}

function collectAllStatements(list: readonly TikzStatement[], out: TikzStatement[]): void {
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    out.push(s);
    if (s.children.length > 0) collectAllStatements(s.children, out);
  }
}

export const InspectorStructuralLayoutCard: React.FC<InspectorStructuralLayoutCardProps> = ({
  source,
  onApplySourcePatch,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [cellRow, setCellRow] = useState('0');
  const [cellCol, setCellCol] = useState('0');
  const [cellVal, setCellVal] = useState('');
  const [chainName, setChainName] = useState('going right');
  const [chainLabel, setChainLabel] = useState('Шаг');
  const [treeLabel, setTreeLabel] = useState('Потомок');
  const [feedback, setFeedback] = useState<string | null>(null);

  const summary = useMemo(() => {
    try {
      const doc = parseTikzCst(source);
      const stmts: TikzStatement[] = [];
      for (const pic of doc.pictures) collectAllStatements(pic.statements, stmts);
      let firstMatrixId: string | null = null;
      let matrixCount = 0;
      let matrixCols = 2;
      let firstTreeId: string | null = null;
      let treeCount = 0;
      let graphEdges = 0;
      let graphCount = 0;

      for (const stmt of stmts) {
        if (stmt.legacyN1Span) continue;
        const raw = source.slice(stmt.span.start, stmt.span.end);
        if (raw.includes('\\matrix') || raw.includes('matrix of')) {
          const mat = parseMatrixSpec(raw, stmt.span.start);
          if (mat) {
            matrixCount++;
            if (!firstMatrixId) {
              firstMatrixId = stmt.id;
              matrixCols = Math.max(1, mat.rows[0]?.length ?? 2);
            }
          }
        }
        if (raw.includes('child') && raw.includes('\\node')) {
          const tr = parseTikzTree(raw, stmt.span.start);
          if (tr) {
            treeCount++;
            if (!firstTreeId) firstTreeId = stmt.id;
          }
        }
        if (raw.includes('\\graph')) {
          const gr = parseGraphSpec(raw, stmt.span.start);
          if (gr) {
            graphCount++;
            graphEdges += gr.edges.length;
          }
        }
      }
      const chains = inspectChains(source);
      const luaGuard = detectGraphdrawingLuaLatexRequirement(source);
      return {
        firstMatrixId,
        matrixCount,
        matrixCols,
        firstTreeId,
        treeCount,
        graphCount,
        graphEdges,
        chains,
        luaGuard,
      };
    } catch {
      return {
        firstMatrixId: null,
        matrixCount: 0,
        matrixCols: 2,
        firstTreeId: null,
        treeCount: 0,
        graphCount: 0,
        graphEdges: 0,
        chains: [],
        luaGuard: null,
      };
    }
  }, [source]);

  const handlePatchMatrixCell = () => {
    try {
      if (!summary.firstMatrixId) {
        setFeedback('В документе нет \\matrix.');
        return;
      }
      const r = Number(cellRow);
      const c = Number(cellCol);
      const res = planPatchMatrixCell(source, summary.firstMatrixId, r, c, cellVal);
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось обновить ячейку.');
        return;
      }
      onApplySourcePatch(res.nextSource, `Обновлена ячейка (${r},${c}) матрицы`);
      setFeedback(`Ячейка (${r},${c}) обновлена.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка патча матрицы.');
    }
  };

  const handleAddMatrixRow = () => {
    try {
      if (!summary.firstMatrixId) {
        setFeedback('В документе нет \\matrix.');
        return;
      }
      const cells = Array.from({ length: summary.matrixCols }, (_, i) => `c${i + 1}`);
      const res = planInsertMatrixRow(source, summary.firstMatrixId, cells);
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось добавить строку матрицы.');
        return;
      }
      onApplySourcePatch(res.nextSource, 'Добавлена строка в \\matrix');
      setFeedback('Строка добавлена.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка добавления строки.');
    }
  };

  const handleAppendChain = () => {
    try {
      const targetChain = summary.chains[0]?.name || chainName.trim() || 'default';
      const res = planAppendChainNode(source, targetChain, chainLabel, { join: true });
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось добавить узел в цепочку.');
        return;
      }
      onApplySourcePatch(res.nextSource, `Добавлен узел в цепочку ${targetChain}`);
      setFeedback(`Узел добавлен в цепочку '${targetChain}'.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка цепочки.');
    }
  };

  const handleAppendTreeChild = () => {
    try {
      if (!summary.firstTreeId) {
        setFeedback('В документе нет дерева \\node ... child.');
        return;
      }
      const res = planAppendTreeChild(source, summary.firstTreeId, treeLabel);
      if (!res.ok) {
        setFeedback(res.errorRu ?? 'Не удалось добавить ветвь дерева.');
        return;
      }
      onApplySourcePatch(res.nextSource, 'Добавлена ветвь в дерево TikZ');
      setFeedback('Ветвь добавлена.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка добавления ветви.');
    }
  };

  return (
    <section
      data-testid="inspector-structural-layout-card"
      className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] px-3 py-2 text-[11px] text-[var(--tz-text)]"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left font-medium hover:text-[var(--tz-link)]"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Grid2x2 className="w-3.5 h-3.5 text-[var(--tz-link)] shrink-0" />
          <span className="truncate">Матрицы, цепочки, графы</span>
        </span>
        <span className="text-[11px] text-[var(--tz-muted)] tabular-nums whitespace-nowrap shrink-0">
          Матрицы: {summary.matrixCount} · Графы: {summary.graphCount} {expanded ? '▴' : '▾'}
        </span>
      </button>

      {expanded && (
        <div className="mt-2.5 flex flex-col gap-2">
          {summary.luaGuard && (
            <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[var(--tz-warn)] text-[11px] flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Строка {summary.luaGuard.lineNumber}: {summary.luaGuard.reasonRu}
              </span>
            </div>
          )}

          {/* Matrix editor */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] inline-flex items-center justify-between">
              <span className="inline-flex items-center gap-1">
                <Grid2x2 className="w-3 h-3" /> Матрица (\matrix)
              </span>
              <button
                type="button"
                onClick={handleAddMatrixRow}
                disabled={!summary.firstMatrixId}
                title={summary.firstMatrixId ? 'Добавить строку в найденную матрицу \\matrix' : 'В документе пока нет окружения \\matrix'}
                className="px-1.5 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px] disabled:opacity-40"
              >
                + строка
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              <input
                type="text"
                value={cellRow}
                onChange={(e) => setCellRow(e.target.value)}
                aria-label="Строка ячейки матрицы (0-индекс)"
                placeholder="row"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={cellCol}
                onChange={(e) => setCellCol(e.target.value)}
                aria-label="Столбец ячейки матрицы (0-индекс)"
                placeholder="col"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={cellVal}
                onChange={(e) => setCellVal(e.target.value)}
                aria-label="Новое значение ячейки матрицы"
                placeholder="значение"
                className="px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] text-[11px]"
              />
              <button
                type="button"
                onClick={handlePatchMatrixCell}
                disabled={!summary.firstMatrixId}
                title={summary.firstMatrixId ? 'Заменить значение указанной ячейки (0-индекс)' : 'В документе пока нет окружения \\matrix'}
                className="px-1.5 py-0.5 rounded bg-[var(--tz-accent)] text-white text-[11px] font-medium disabled:opacity-40"
              >
                Патч
              </button>
            </div>
          </div>

          {/* Chains */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] inline-flex items-center gap-1">
              <Link2 className="w-3 h-3" /> Цепочки (chains: {summary.chains.length})
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={chainName}
                onChange={(e) => setChainName(e.target.value)}
                aria-label="Имя цепочки"
                placeholder="chain"
                className="w-24 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] font-mono text-[11px]"
              />
              <input
                type="text"
                value={chainLabel}
                onChange={(e) => setChainLabel(e.target.value)}
                aria-label="Подпись нового узла цепочки"
                placeholder="Шаг"
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] text-[11px]"
              />
              <button
                type="button"
                onClick={handleAppendChain}
                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px]"
              >
                <Plus className="w-3 h-3" /> узел
              </button>
            </div>
          </div>

          {/* Trees & Graphs */}
          <div className="p-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] flex flex-col gap-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--tz-muted)] inline-flex items-center justify-between">
              <span className="inline-flex items-center gap-1">
                <GitFork className="w-3 h-3" /> Деревья / графы
              </span>
              <span className="font-mono text-[11px] tabular-nums">рёбер: {summary.graphEdges}</span>
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={treeLabel}
                onChange={(e) => setTreeLabel(e.target.value)}
                aria-label="Подпись новой ветви дерева"
                placeholder="Потомок"
                className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] text-[11px]"
              />
              <button
                type="button"
                onClick={handleAppendTreeChild}
                disabled={!summary.firstTreeId}
                title={summary.firstTreeId ? 'Добавить дочернюю ветвь к дереву TikZ' : 'В документе пока нет дерева \\node … child'}
                className="px-2 py-0.5 rounded bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] border border-[var(--tz-outline)] text-[11px] disabled:opacity-40"
              >
                + ветвь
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
