import React, { useMemo, useState } from 'react';
import { Layers, Palette, Plus, Scissors, Sparkles } from 'lucide-react';
import {
  buildStyleCascadeFromSource,
  computeScopeCtmStack,
  extractPgfLayersAndClips,
  findTransformCanvasWarnings,
  planDeclarePgfLayer,
  planMoveStatementToLayer,
  planUpsertTikzStyle,
  resolveStatementStyle,
} from '../../domain/tikz-cst';
import type { StyleProvenanceSource } from '../../domain/tikz-cst';

interface InspectorStyleCascadeCardProps {
  source: string;
  onApplySourcePatch: (nextSource: string, descriptionRu: string) => void;
  selectedStatementId?: string | null;
  selectedStatementOptions?: string;
  selectedScopeOptions?: string[];
  selectedStatementKind?: 'path' | 'node' | 'label' | 'pin';
}

const PROVENANCE_LABEL_RU: Record<StyleProvenanceSource, string> = {
  'every-picture': 'every pic',
  'every-scope': 'every scope',
  'every-path': 'every path',
  'every-node': 'every node',
  'every-label': 'every label',
  'every-pin': 'every pin',
  'tikzset-style': 'style',
  'scope-option': 'scope',
  'statement-option': 'inline',
};

export const InspectorStyleCascadeCard: React.FC<InspectorStyleCascadeCardProps> = ({
  source,
  onApplySourcePatch,
  selectedStatementId = null,
  selectedStatementOptions = '',
  selectedScopeOptions = [],
  selectedStatementKind = 'path',
}) => {
  const [newStyleName, setNewStyleName] = useState('');
  const [newStyleBody, setNewStyleBody] = useState('draw=blue!70!black,thick');
  const [newLayerName, setNewLayerName] = useState('background');
  const [targetLayer, setTargetLayer] = useState('background');
  const [feedback, setFeedback] = useState<string | null>(null);

  const cascade = useMemo(() => buildStyleCascadeFromSource(source), [source]);
  const layers = useMemo(() => extractPgfLayersAndClips(source), [source]);
  const ctmMap = useMemo(() => computeScopeCtmStack(source), [source]);
  const canvasWarnings = useMemo(() => findTransformCanvasWarnings(source), [source]);

  const resolvedEntries = useMemo(() => {
    const resolved = resolveStatementStyle(
      cascade,
      selectedScopeOptions,
      selectedStatementOptions,
      selectedStatementKind
    );
    return Object.entries(resolved).slice(0, 12);
  }, [cascade, selectedScopeOptions, selectedStatementOptions, selectedStatementKind]);

  const styleNames = useMemo(() => Object.keys(cascade.styles), [cascade.styles]);
  const activeCtm = selectedStatementId ? ctmMap[selectedStatementId] : undefined;

  const handleUpsertStyle = () => {
    const name = newStyleName.trim();
    if (!name) {
      setFeedback('Укажите имя стиля \\tikzset.');
      return;
    }
    const res = planUpsertTikzStyle(source, name, newStyleBody.trim());
    if (!res.ok) {
      setFeedback(res.errorRu ?? 'Не удалось обновить стиль.');
      return;
    }
    onApplySourcePatch(res.nextSource, `Стиль \\tikzset: ${name}`);
    setFeedback(`Стиль «${name}» записан.`);
    setNewStyleName('');
  };

  const handleDeclareLayer = () => {
    const name = newLayerName.trim();
    if (!name) {
      setFeedback('Укажите имя слоя pgfonlayer.');
      return;
    }
    const res = planDeclarePgfLayer(source, name);
    if (!res.ok) {
      setFeedback(res.errorRu ?? 'Не удалось объявить слой.');
      return;
    }
    onApplySourcePatch(res.nextSource, `Слой \\pgfdeclarelayer{${name}}`);
    setFeedback(`Слой «${name}» объявлен.`);
  };

  const handleMoveToLayer = () => {
    if (!selectedStatementId) {
      setFeedback('Выберите CST-оператор для переноса.');
      return;
    }
    const res = planMoveStatementToLayer(source, selectedStatementId, targetLayer.trim());
    if (!res.ok) {
      setFeedback(res.errorRu ?? 'Не удалось перенести оператор.');
      return;
    }
    onApplySourcePatch(res.nextSource, `Перенос в pgfonlayer{${targetLayer.trim()}}`);
    setFeedback(`Перенесено в слой «${targetLayer.trim()}».`);
  };

  return (
    <div
      className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] p-2.5 space-y-2 text-[11px]"
      data-testid="inspector-style-cascade-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--tz-text)]">
          <Palette className="w-3.5 h-3.5 text-[var(--tz-link)]" />
          <span>Каскад \tikzset, CTM и слои PGF</span>
        </div>
        <div className="flex items-center gap-1 text-[10px] text-[var(--tz-muted)]">
          <span>стилей: {styleNames.length}</span>
          <span>·</span>
          <span>\clip: {layers.clipStatements.length}</span>
        </div>
      </div>

      {canvasWarnings.length > 0 && (
        <div className="rounded border border-[var(--tz-warn)] bg-[var(--tz-inset)] px-2 py-1 text-[10px] text-[var(--tz-warn)]">
          PGF-TRANSFORM-CANVAS: {canvasWarnings.length} (используйте shift/rotate вместо transform canvas)
        </div>
      )}

      {styleNames.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {styleNames.slice(0, 10).map((name) => {
            const def = cascade.styles[name];
            return (
              <span
                key={name}
                title={def.bodyRaw}
                className="inline-flex items-center gap-1 rounded bg-[var(--tz-window)] border border-[var(--tz-outline)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tz-text)]"
              >
                <span>{name}</span>
                {def.hasArgPlaceholder && (
                  <span className="text-[var(--tz-link)]">#1</span>
                )}
              </span>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] gap-1">
        <input
          type="text"
          value={newStyleName}
          onChange={(e) => setNewStyleName(e.target.value)}
          placeholder="имя стиля"
          className="min-w-0 w-full px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] font-mono text-[10px]"
        />
        <input
          type="text"
          value={newStyleBody}
          onChange={(e) => setNewStyleBody(e.target.value)}
          placeholder="draw=...,thick"
          className="min-w-0 w-full px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] font-mono text-[10px]"
        />
        <button
          type="button"
          onClick={handleUpsertStyle}
          title="Добавить или обновить стиль в \tikzset"
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[var(--tz-accent)] hover:opacity-90 text-white text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          Стиль
        </button>
      </div>

      {resolvedEntries.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center gap-1 text-[10px] text-[var(--tz-muted)]">
            <Sparkles className="w-3 h-3" />
            <span>Эффективные ключи (источник):</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {resolvedEntries.map(([key, prop]) => (
              <span
                key={key}
                className="inline-flex items-center gap-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] px-1.5 py-0.5 text-[10px] text-[var(--tz-text)]"
              >
                <span className="font-mono">{key}={prop.value}</span>
                <span className="rounded bg-[var(--tz-inset)] px-1 text-[10px] text-[var(--tz-muted)]">
                  {PROVENANCE_LABEL_RU[prop.source]}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="pt-1 border-t border-[var(--tz-outline)] space-y-1.5">
        <div className="flex items-center justify-between text-[10px] text-[var(--tz-text)]">
          <span className="inline-flex items-center gap-1 font-medium">
            <Layers className="w-3 h-3" />
            Слои: {layers.layerOrder.length > 0 ? layers.layerOrder.join(' → ') : 'main (по умолчанию)'}
          </span>
          {layers.clipStatements.length > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[var(--tz-muted)]">
              <Scissors className="w-3 h-3" />
              {layers.clipStatements.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={newLayerName}
            onChange={(e) => setNewLayerName(e.target.value)}
            placeholder="background"
            className="flex-1 min-w-0 px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] font-mono text-[10px]"
          />
          <button
            type="button"
            onClick={handleDeclareLayer}
            className="px-2 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] hover:bg-[var(--tz-inset)] text-[var(--tz-text)] text-[10px] cursor-pointer"
          >
            + Слой
          </button>
          {selectedStatementId && (
            <>
              <input
                type="text"
                value={targetLayer}
                onChange={(e) => setTargetLayer(e.target.value)}
                className="w-20 px-1.5 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-window)] text-[var(--tz-text)] font-mono text-[10px]"
              />
              <button
                type="button"
                onClick={handleMoveToLayer}
                className="px-2 py-1 rounded bg-[var(--tz-accent)] hover:opacity-90 text-white text-[10px] cursor-pointer"
              >
                Перенести
              </button>
            </>
          )}
        </div>
      </div>

      {activeCtm && (
        <div className="text-[10px] font-mono text-[var(--tz-muted)]">
          CTM: [{activeCtm.ctm.map((v) => v.toFixed(2)).join(', ')}]
          {activeCtm.canvasPlane ? ` · plane=${activeCtm.canvasPlane}` : ''}
        </div>
      )}

      {feedback && (
        <div className="text-[10px] text-[var(--tz-link)]">{feedback}</div>
      )}
    </div>
  );
};
