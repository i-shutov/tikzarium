import React from 'react';
import { ClipboardCopy, Copy, Crosshair, Trash2 } from 'lucide-react';
import type { ToolId } from '../../domain/catalog';
import type { OwnedPrimitive } from '../../domain/tikzEngine';
import type { CleanParsedPrimitive, CleanPrimitiveTool } from '../../domain/tikz-cst';
import type { RecognizedPackageObject } from '../../domain/packageCanvasSemantics';
import { formatRecognizedPackageObjectLabelRu } from '../PackageSchematicIcon';

export interface CanvasSelectionQuickBarProps {
  selectedPrimitive: OwnedPrimitive | null;
  selectedCount: number;
  selectedCleanPrimitive: CleanParsedPrimitive | null;
  selectedPackageObject: RecognizedPackageObject | null;
  onApplyPrimitivePatch: (
    primitiveId: number,
    nextValues: Record<string, string>,
    labelRu?: string
  ) => void;
  onDuplicatePrimitive: (primitiveId: number) => void;
  onDeletePrimitive: (primitiveId: number) => void;
  onDeleteSelectedPrimitives: () => void;
  onPatchCleanPrimitive?: (statementId: string, values: Record<string, string>) => void;
  onDuplicateCleanPrimitive?: (statementId: string) => void;
  onCopyCleanTikz?: (statementId: string) => void;
  onDeleteCleanStatement?: (statementId: string) => void;
  onDeletePackageObject?: (objectId: string) => void;
  onJumpToLine?: (lineNumber: number) => void;
  floating?: boolean;
  floatingStyle?: React.CSSProperties;
}

const TOOL_LABELS_RU: Readonly<Record<ToolId | CleanPrimitiveTool, string>> = {
  line: 'Отрезок',
  arrow: 'Стрелка',
  rectangle: 'Прямоугольник',
  circle: 'Окружность',
  cubic: 'Кривая',
  node: 'Узел',
};

const QUICK_STROKE_COLORS: readonly { value: string; label: string }[] = [
  { value: 'black', label: 'Чёрный' },
  { value: 'blue!75!black', label: 'Синий' },
  { value: 'red!75!black', label: 'Красный' },
  { value: 'teal!80!black', label: 'Бирюзовый' },
  { value: 'orange!85!black', label: 'Оранжевый' },
];

const QUICK_STROKE_WIDTHS: readonly string[] = [
  'thin',
  'semithick',
  'thick',
  'very thick',
];

function buildColorOptions(currentColor: string): readonly { value: string; label: string }[] {
  if (currentColor && !QUICK_STROKE_COLORS.some((opt) => opt.value === currentColor)) {
    return [...QUICK_STROKE_COLORS, { value: currentColor, label: currentColor }];
  }
  return QUICK_STROKE_COLORS;
}

function buildWidthOptions(currentWidth: string): readonly string[] {
  if (currentWidth && !QUICK_STROKE_WIDTHS.includes(currentWidth)) {
    return [...QUICK_STROKE_WIDTHS, currentWidth];
  }
  return QUICK_STROKE_WIDTHS;
}

const BAR_CLASS =
  'flex flex-wrap items-center justify-start gap-1.5 px-2.5 py-1 bg-[var(--tz-panel)] border-b border-[var(--tz-outline)] text-[11px] text-[var(--tz-text)]';

const FLOATING_BAR_CLASS =
  'max-w-full flex flex-wrap items-center justify-start gap-1 px-2 py-1 rounded-md bg-[var(--tz-panel)]/95 backdrop-blur-sm border border-[var(--tz-outline)] shadow-md text-[11px] text-[var(--tz-text)]';

const BADGE_CLASS =
  'inline-flex items-center gap-1 min-h-[28px] px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] text-[11px] font-medium text-[var(--tz-text)] whitespace-nowrap';

const SELECT_CLASS =
  'min-h-[28px] min-w-[28px] h-[28px] rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] px-2 text-[11px] text-[var(--tz-text)] disabled:opacity-50 disabled:cursor-not-allowed';

const BTN_CLASS =
  'inline-flex items-center justify-center gap-1 min-h-[28px] min-w-[28px] h-[28px] px-2 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] active:bg-[var(--tz-active)] text-[11px] text-[var(--tz-text)] whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed';

const DELETE_BTN_CLASS =
  'inline-flex items-center justify-center gap-1 min-h-[28px] min-w-[28px] h-[28px] px-2 rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] hover:opacity-90 text-[11px] text-[var(--tz-err)] whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed';

export const CanvasSelectionQuickBar: React.FC<CanvasSelectionQuickBarProps> = ({
  selectedPrimitive,
  selectedCount,
  selectedCleanPrimitive,
  selectedPackageObject,
  onApplyPrimitivePatch,
  onDuplicatePrimitive,
  onDeletePrimitive,
  onDeleteSelectedPrimitives,
  onPatchCleanPrimitive,
  onDuplicateCleanPrimitive,
  onCopyCleanTikz,
  onDeleteCleanStatement,
  onDeletePackageObject,
  onJumpToLine,
  floating = false,
  floatingStyle,
}) => {
  const barClass = floating ? FLOATING_BAR_CLASS : BAR_CLASS;
  const barStyle = floating ? floatingStyle : undefined;
  if (selectedCount > 1) {
    return (
      <div
        data-testid="canvas-selection-quickbar"
        role="toolbar"
        aria-label="Быстрые действия для множественного выделения"
        style={barStyle}
        className={barClass}
      >
        <span className={`${BADGE_CLASS} tabular-nums`}>
          Выбрано: {selectedCount}
        </span>
        <button
          type="button"
          data-testid="quickbar-delete-multi-btn"
          onClick={onDeleteSelectedPrimitives}
          title={`Удалить все выбранные элементы (${selectedCount})`}
          aria-label={`Удалить все выбранные элементы (${selectedCount})`}
          className={DELETE_BTN_CLASS}
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" />
          <span>Удалить все</span>
        </button>
      </div>
    );
  }

  if (selectedPrimitive) {
    const labelRu = TOOL_LABELS_RU[selectedPrimitive.tool] ?? selectedPrimitive.tool;
    const isNode = selectedPrimitive.tool === 'node';
    const currentColor = selectedPrimitive.values.stroke_color?.trim() || 'black';
    const currentWidth = selectedPrimitive.values.stroke_width?.trim() || '';
    const colorOptions = buildColorOptions(currentColor);
    const widthOptions = buildWidthOptions(currentWidth);

    return (
      <div
        data-testid="canvas-selection-quickbar"
        role="toolbar"
        aria-label="Быстрые действия для выбранного примитива"
        style={barStyle}
        className={barClass}
      >
        <span className={`${BADGE_CLASS} tabular-nums`}>
          <span>{labelRu}</span>
          <span className="font-mono text-[var(--tz-link)]">#{selectedPrimitive.id}</span>
          {selectedPrimitive.lineNumber > 0 && (
            <span className="font-mono text-[var(--tz-muted)]">
              стр. {selectedPrimitive.lineNumber}
            </span>
          )}
        </span>

        <select
          data-testid="quickbar-stroke-color-select"
          value={currentColor}
          onChange={(e) => {
            const val = e.target.value;
            onApplyPrimitivePatch(
              selectedPrimitive.id,
              { stroke_color: val },
              `Цвет линии: ${val}`
            );
          }}
          title="Цвет линии выбранного элемента"
          aria-label="Цвет линии выбранного элемента"
          className={SELECT_CLASS}
        >
          {colorOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        {!isNode && (
          <select
            data-testid="quickbar-stroke-width-select"
            value={currentWidth}
            onChange={(e) => {
              const val = e.target.value;
              onApplyPrimitivePatch(
                selectedPrimitive.id,
                { stroke_width: val },
                `Толщина линии: ${val || 'по умолчанию'}`
              );
            }}
            title="Толщина линии выбранного элемента"
            aria-label="Толщина линии выбранного элемента"
            className={SELECT_CLASS}
          >
            <option value="">По умолч.</option>
            {widthOptions.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          data-testid="quickbar-duplicate-btn"
          onClick={() => onDuplicatePrimitive(selectedPrimitive.id)}
          title={`Дублировать ${labelRu} #${selectedPrimitive.id}`}
          aria-label={`Дублировать ${labelRu} #${selectedPrimitive.id}`}
          className={BTN_CLASS}
        >
          <Copy className="w-3.5 h-3.5 shrink-0" />
          <span>Дублировать</span>
        </button>

        {onJumpToLine && (
          <button
            type="button"
            data-testid="quickbar-jump-line-btn"
            onClick={() => onJumpToLine(selectedPrimitive.lineNumber)}
            title={`Перейти к строке ${selectedPrimitive.lineNumber} в редакторе кода`}
            aria-label={`Перейти к строке ${selectedPrimitive.lineNumber}`}
            className={`${BTN_CLASS} tabular-nums`}
          >
            <Crosshair className="w-3.5 h-3.5 shrink-0" />
            <span>Код ↗</span>
          </button>
        )}

        <button
          type="button"
          data-testid="quickbar-delete-btn"
          onClick={() => onDeletePrimitive(selectedPrimitive.id)}
          title={`Удалить ${labelRu} #${selectedPrimitive.id}`}
          aria-label={`Удалить ${labelRu} #${selectedPrimitive.id}`}
          className={DELETE_BTN_CLASS}
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" />
          <span>Удалить</span>
        </button>
      </div>
    );
  }

  if (selectedCleanPrimitive) {
    const labelRu = TOOL_LABELS_RU[selectedCleanPrimitive.tool] ?? selectedCleanPrimitive.tool;
    const isNode = selectedCleanPrimitive.tool === 'node';
    const currentColor = selectedCleanPrimitive.values.stroke_color?.trim() || 'black';
    const currentWidth = selectedCleanPrimitive.values.stroke_width?.trim() || '';
    const colorOptions = buildColorOptions(currentColor);
    const widthOptions = buildWidthOptions(currentWidth);

    return (
      <div
        data-testid="canvas-selection-quickbar"
        role="toolbar"
        aria-label="Быстрые действия для элемента чистого TikZ"
        style={barStyle}
        className={barClass}
      >
        <span className={`${BADGE_CLASS} tabular-nums`}>
          <span>{labelRu}</span>
          <span className="font-mono text-[var(--tz-muted)]">
            стр. {selectedCleanPrimitive.lineNumber}
          </span>
        </span>

        <select
          data-testid="quickbar-stroke-color-select"
          value={currentColor}
          disabled={!onPatchCleanPrimitive}
          onChange={(e) => {
            onPatchCleanPrimitive?.(selectedCleanPrimitive.statementId, {
              stroke_color: e.target.value,
            });
          }}
          title="Цвет линии выбранного элемента TikZ"
          aria-label="Цвет линии выбранного элемента TikZ"
          className={SELECT_CLASS}
        >
          {colorOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        {!isNode && (
          <select
            data-testid="quickbar-stroke-width-select"
            value={currentWidth}
            disabled={!onPatchCleanPrimitive}
            onChange={(e) => {
              onPatchCleanPrimitive?.(selectedCleanPrimitive.statementId, {
                stroke_width: e.target.value,
              });
            }}
            title="Толщина линии выбранного элемента TikZ"
            aria-label="Толщина линии выбранного элемента TikZ"
            className={SELECT_CLASS}
          >
            <option value="">По умолч.</option>
            {widthOptions.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        )}

        {onDuplicateCleanPrimitive && (
          <button
            type="button"
            data-testid="quickbar-duplicate-btn"
            onClick={() => onDuplicateCleanPrimitive(selectedCleanPrimitive.statementId)}
            title={`Дублировать ${labelRu} (чистый TikZ)`}
            aria-label={`Дублировать ${labelRu}`}
            className={BTN_CLASS}
          >
            <Copy className="w-3.5 h-3.5 shrink-0" />
            <span>Дублировать</span>
          </button>
        )}

        {onCopyCleanTikz && (
          <button
            type="button"
            data-testid="quickbar-copy-tikz-btn"
            onClick={() => onCopyCleanTikz(selectedCleanPrimitive.statementId)}
            title="Копировать команду TikZ в буфер обмена"
            aria-label="Копировать TikZ"
            className={BTN_CLASS}
          >
            <ClipboardCopy className="w-3.5 h-3.5 shrink-0" />
            <span>Копировать TikZ</span>
          </button>
        )}

        {onJumpToLine && (
          <button
            type="button"
            data-testid="quickbar-jump-line-btn"
            onClick={() => onJumpToLine(selectedCleanPrimitive.lineNumber)}
            title={`Перейти к строке ${selectedCleanPrimitive.lineNumber} в редакторе кода`}
            aria-label={`К строке ${selectedCleanPrimitive.lineNumber}`}
            className={`${BTN_CLASS} tabular-nums`}
          >
            <Crosshair className="w-3.5 h-3.5 shrink-0" />
            <span>К строке {selectedCleanPrimitive.lineNumber}</span>
          </button>
        )}

        <button
          type="button"
          data-testid="quickbar-delete-btn"
          disabled={!onDeleteCleanStatement}
          onClick={() => onDeleteCleanStatement?.(selectedCleanPrimitive.statementId)}
          title={`Удалить ${labelRu} (стр. ${selectedCleanPrimitive.lineNumber})`}
          aria-label={`Удалить ${labelRu} (стр. ${selectedCleanPrimitive.lineNumber})`}
          className={DELETE_BTN_CLASS}
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" />
          <span>Удалить</span>
        </button>
      </div>
    );
  }

  if (selectedPackageObject) {
    const labelRu = formatRecognizedPackageObjectLabelRu(selectedPackageObject);

    return (
      <div
        data-testid="canvas-selection-quickbar"
        role="toolbar"
        aria-label="Быстрые действия для объекта пакета"
        style={barStyle}
        className={barClass}
      >
        <span className={`${BADGE_CLASS} tabular-nums`}>
          <span>{labelRu}</span>
          <span className="font-mono text-[var(--tz-link)]">
            {selectedPackageObject.packageOwner}
          </span>
          <span className="font-mono text-[var(--tz-muted)]">
            стр. {selectedPackageObject.startLine}
          </span>
        </span>

        {onJumpToLine && (
          <button
            type="button"
            data-testid="quickbar-jump-line-btn"
            onClick={() => onJumpToLine(selectedPackageObject.startLine)}
            title={`Перейти к строке ${selectedPackageObject.startLine} в редакторе кода`}
            aria-label={`Перейти к строке ${selectedPackageObject.startLine}`}
            className={`${BTN_CLASS} tabular-nums`}
          >
            <Crosshair className="w-3.5 h-3.5 shrink-0" />
            <span>Код ↗</span>
          </button>
        )}

        <button
          type="button"
          data-testid="quickbar-delete-btn"
          disabled={!onDeletePackageObject}
          onClick={() => onDeletePackageObject?.(selectedPackageObject.objectId)}
          title={`Удалить ${labelRu} (стр. ${selectedPackageObject.startLine})`}
          aria-label={`Удалить ${labelRu} (стр. ${selectedPackageObject.startLine})`}
          className={DELETE_BTN_CLASS}
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" />
          <span>Удалить</span>
        </button>
      </div>
    );
  }

  return null;
};
