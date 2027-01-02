import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Crosshair, Lock, Sparkles, Trash2 } from 'lucide-react';
import { isImeComposingEvent } from '../StudioModalShell';
import { computeSourceDigest } from '../../domain/sourceDigest';
import { parseActivePackageCst } from '../../domain/packageCanvasSemantics';
import { readLocalTikzStyleFields } from '../../domain/localTikzStyleEdits';
import { scanEditableDataPlotStyles } from '../../domain/tikz-cst/dataPlotStyleEdits';
import { scanEditableForeachTargets } from '../../domain/tikz-cst/foreachLiteralEdits';
import { scanEditableFormulaPlotDomains } from '../../domain/tikz-cst/formulaPlotDomainEdits';
import { scanLocalFillPatterns } from '../../domain/tikz-cst/localFillPattern';
import { patchLiteralGeometry, scanLiteralGeometry } from '../../domain/tikz-cst/literalGeometryEdits';
import { canMoveDrawLineOrigin, getEditableDrawCalcInterpolations, readDrawLineCoordinates } from '../../domain/tikz-cst/drawLineEdits';
import { scanEditableNodeCalcInterpolations } from '../../domain/tikz-cst/nodeCalcEdits';
import { listOpaqueMacroReferences } from '../../domain/tikz-cst/opaqueMacroReferences';
import { readEditablePathCurves } from '../../domain/tikz-cst/pathCurveEdits';
import { readRelativeLineFrame } from '../../domain/tikz-cst/relativeLineMove';
import { readPathStrokeWidthPreset, TIKZ_STROKE_WIDTH_PRESETS } from '../../domain/tikz-cst/cleanPrimitiveBridge';
import { InspectorCalcInterpolation } from './InspectorCalcInterpolation';
import { InspectorPathCurves } from './InspectorPathCurves';
import { InspectorLocalTikzStyleFields } from './InspectorLocalTikzStyleFields';
import { InspectorForeachLiteralFields } from './InspectorForeachLiteralFields';
import { InspectorForeachRange } from './InspectorForeachRange';
import { InspectorFormulaPlotDomain } from './InspectorFormulaPlotDomain';
import { DirectFillPatternEditor } from './InspectorPdfSourceCard';
import { InspectorDataPlotStyleField } from './InspectorDataPlotStyleField';
import { getEditableRelativeLineEnds, InspectorRelativeLineEnd } from './InspectorRelativeLineEnd';
import type { CheckedInspectorSourceEdit } from './checkedInspectorSourceEdit';
import {
  parseDirectFillBetweenStyle,
  parsePgfKeysAst,
  patchCleanPrimitiveInSource,
} from '../../domain/tikz-cst';
import type { CleanParsedPrimitive, CleanPrimitiveTool, TikzStatement } from '../../domain/tikz-cst';

export interface InspectorCleanPrimitiveCardProps {
  source: string;
  cleanPrimitive: CleanParsedPrimitive | null;
  cstStatement: TikzStatement | null;
  onApplyDirectSourcePatch: (nextSource: string, summaryRu: string) => void;
  checkedSourceEdit?: CheckedInspectorSourceEdit;
  onJumpToLine: (line: number) => void;
  onDeleteRange?: (startOffset: number, endOffset: number, lineNumber: number) => void;
  onDeleteStatement?: (statementId: string, lineNumber: number) => void;
}

const TOOL_TITLES_RU: Readonly<Record<CleanPrimitiveTool, string>> = {
  line: 'Отрезок TikZ',
  arrow: 'Стрелка TikZ',
  rectangle: 'Прямоугольник TikZ',
  circle: 'Окружность TikZ',
  cubic: 'Кривая Безье TikZ',
  node: 'Подпись TikZ',
};

const STATEMENT_KIND_RU: Readonly<Record<TikzStatement['kind'], string>> = {
  scope: 'Блок scope',
  layer: 'Слой pgfonlayer',
  foreach: 'Цикл \\foreach',
  tikzmath: 'Вычисления \\tikzmath',
  axis: 'Оси PGFPlots',
  path: 'Сложный путь TikZ',
  node: 'Узел TikZ',
  package: 'Команда пакета',
  opaque: 'Непрозрачный блок (Class B)',
  refused: 'Ограниченный блок (Class C)',
};

const STROKE_WIDTH_OPTIONS: readonly string[] = [
  'thin',
  'semithick',
  'thick',
  'very thick',
];

const LINE_STYLE_OPTIONS: readonly string[] = [
  'solid',
  'dashed',
  'dotted',
];

const LINE_JOIN_OPTIONS: readonly string[] = [
  'miter',
  'round',
  'bevel',
];

const ARROW_TIP_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '->', label: '-> (базовая)' },
  { value: '<->', label: '<-> (двусторонняя)' },
  { value: 'Stealth', label: '-{Stealth}' },
  { value: 'Latex', label: '-{Latex}' },
  { value: 'Triangle', label: '-{Triangle}' },
  { value: 'To', label: '-{To}' },
  { value: 'Straight Barb', label: '-{Straight Barb}' },
];

interface FieldSpec {
  key: string;
  labelRu: string;
  placeholder?: string;
  fullWidth?: boolean;
}

function getGeometryFields(tool: CleanPrimitiveTool, isMathNode: boolean): FieldSpec[] {
  switch (tool) {
    case 'circle':
      return [
        { key: 'center_x', labelRu: 'Центр X', placeholder: '0cm' },
        { key: 'center_y', labelRu: 'Центр Y', placeholder: '0cm' },
        { key: 'radius', labelRu: 'Радиус', placeholder: '1cm', fullWidth: true },
      ];
    case 'line':
    case 'arrow':
    case 'rectangle':
      return [
        { key: 'start_x', labelRu: 'X₁', placeholder: '0cm' },
        { key: 'start_y', labelRu: 'Y₁', placeholder: '0cm' },
        { key: 'end_x', labelRu: 'X₂', placeholder: '2cm' },
        { key: 'end_y', labelRu: 'Y₂', placeholder: '2cm' },
      ];
    case 'cubic':
      return [
        { key: 'start_x', labelRu: 'Начало X', placeholder: '0cm' },
        { key: 'start_y', labelRu: 'Начало Y', placeholder: '0cm' },
        { key: 'control1_x', labelRu: 'Контроль 1 X', placeholder: '1cm' },
        { key: 'control1_y', labelRu: 'Контроль 1 Y', placeholder: '1cm' },
        { key: 'control2_x', labelRu: 'Контроль 2 X', placeholder: '2cm' },
        { key: 'control2_y', labelRu: 'Контроль 2 Y', placeholder: '1cm' },
        { key: 'end_x', labelRu: 'Конец X', placeholder: '3cm' },
        { key: 'end_y', labelRu: 'Конец Y', placeholder: '0cm' },
      ];
    case 'node':
      return [
        { key: 'x', labelRu: 'X', placeholder: '0cm' },
        { key: 'y', labelRu: 'Y', placeholder: '0cm' },
        {
          key: 'content',
          labelRu: isMathNode ? 'Формула (внутри $...$)' : 'Текст подписи',
          placeholder: isMathNode ? 'F_1 (f = 20\\,\\text{мм})' : 'Подпись',
          fullWidth: true,
        },
        { key: 'node_id', labelRu: 'Имя узла (id)', placeholder: 'например, P1', fullWidth: true },
      ];
  }
}

function buildInitialDraft(prim: CleanParsedPrimitive | null): Record<string, string> {
  if (!prim) return {};
  return {
    ...prim.values,
    node_id: prim.values.node_id ?? prim.nodeName ?? '',
  };
}

function explainLockedStatement(stmt: TikzStatement): string {
  if (stmt.reason === 'macro-path-geometry') {
    return 'Геометрия задана макросом. Перейдите к вызову в исходнике, чтобы отредактировать его.';
  }
  if (stmt.decidability === 'class-c') {
    return stmt.reason
      ? `Визуальное редактирование отключено (Class C): ${stmt.reason}`
      : 'Команда относится к ограниченному классу (Class C). Доступно прямое редактирование исходника .tex.';
  }
  if (stmt.decidability === 'class-b') {
    return stmt.reason
      ? `Непрозрачный фрагмент (Class B): ${stmt.reason}`
      : 'Фрагмент сохранён без разбора (Class B). Отредактируйте его вручную в исходнике .tex.';
  }
  if (stmt.hasInlineNode) {
    return 'Путь содержит встроенный node/coordinate/pic. Простые поля координат заблокированы, чтобы не потерять вложенную разметку.';
  }
  if (stmt.kind === 'path') {
    return 'Многосегментный или нестандартный путь TikZ. Редактируйте координаты напрямую в исходнике .tex.';
  }
  if (stmt.kind === 'node') {
    return 'Нестандартный синтаксис узла TikZ (например, относительное позиционирование). Редактирование доступно в исходнике .tex.';
  }
  return stmt.reason
    ? `Прямые поля недоступны: ${stmt.reason}`
    : 'Конструкция редактируется через исходник .tex или специализированную карточку.';
}

const INPUT_CLASS =
  'w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 py-0.5 text-[14px] leading-[20px] font-mono text-[var(--tz-text)] focus:outline-none focus:border-[var(--tz-link)]';

const SELECT_CLASS =
  'w-full min-h-[32px] rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1 py-0.5 text-[14px] leading-[20px] text-[var(--tz-text)] focus:outline-none focus:border-[var(--tz-link)]';

export const InspectorCleanPrimitiveCard: React.FC<InspectorCleanPrimitiveCardProps> = ({
  source,
  cleanPrimitive,
  cstStatement,
  onApplyDirectSourcePatch,
  checkedSourceEdit,
  onJumpToLine,
  onDeleteRange,
  onDeleteStatement,
}) => {
  const [draft, setDraft] = useState<Record<string, string>>(() => buildInitialDraft(cleanPrimitive));
  const [errorRu, setErrorRu] = useState<string | null>(null);
  const editableStyleStatementId = checkedSourceEdit && cstStatement?.optionsSpan ? cstStatement.id : undefined;
  const styleFields = useMemo(() => editableStyleStatementId
    ? readLocalTikzStyleFields(source, editableStyleStatementId)
    : [], [source, editableStyleStatementId]);
  const localStyleEditor = checkedSourceEdit && editableStyleStatementId && styleFields.length > 0 && (
    <InspectorLocalTikzStyleFields key={`${checkedSourceEdit.revisionKey}:${editableStyleStatementId}`}
      source={source} statementId={editableStyleStatementId} fields={styleFields} apply={checkedSourceEdit.apply} />
  );
  const selectedLoopId = checkedSourceEdit && cstStatement?.kind === 'foreach' ? cstStatement.id : undefined;
  const foreachTargets = useMemo(() => selectedLoopId
    ? scanEditableForeachTargets(source, selectedLoopId)
    : undefined, [source, selectedLoopId]);
  const selectedLoop = foreachTargets?.lists[0];
  const selectedRange = foreachTargets?.ranges[0];
  const drawId = checkedSourceEdit && cstStatement?.head === '\\draw' ? cstStatement.id : undefined;
  const drawStart = cstStatement?.span.start;
  const drawEnd = cstStatement?.span.end;
  const plotTargets = useMemo(() => {
    if (!drawId || drawStart === undefined || drawEnd === undefined) return undefined;
    const statementSource = source.slice(drawStart, drawEnd);
    if (!statementSource.includes('plot')) return undefined;
    return {
      data: statementSource.includes('file') ? scanEditableDataPlotStyles(source, drawId)[0] : undefined,
      formula: statementSource.includes('domain') ? scanEditableFormulaPlotDomains(source, drawId)[0] : undefined,
    };
  }, [source, drawId, drawStart, drawEnd]);
  const dataPlot = plotTargets?.data;
  const formulaPlot = plotTargets?.formula;
  const opaqueStatementId = cstStatement?.kind === 'opaque' ? cstStatement.id : undefined;
  const opaqueMacro = useMemo(() => opaqueStatementId
    ? listOpaqueMacroReferences(source).find(({ statementId }) => statementId === opaqueStatementId)
    : undefined, [source, opaqueStatementId]);
  const geometryId = checkedSourceEdit && cleanPrimitive?.statementId;
  const geometry = useMemo(() => geometryId ? scanLiteralGeometry(source, geometryId)[0] : undefined, [source, geometryId]);
  const fillId = checkedSourceEdit && (cstStatement?.head === '\\fill' || cstStatement?.head === '\\path')
    ? cstStatement.id : undefined;
  const fillPattern = useMemo(() => fillId ? scanLocalFillPatterns(source, fillId)[0] : undefined, [source, fillId]);
  const fillPatternEditor = fillPattern && checkedSourceEdit && (
    <DirectFillPatternEditor key={`${checkedSourceEdit.revisionKey}:${fillPattern.statementId}`}
      local source={source} pattern={fillPattern} digest={computeSourceDigest(source)} sourceEdit={checkedSourceEdit} />
  );
  const dataPlotEditor = dataPlot && checkedSourceEdit && (
    <InspectorDataPlotStyleField key={`${checkedSourceEdit.revisionKey}:${dataPlot.statementId}`}
      source={source} plot={dataPlot} apply={checkedSourceEdit.apply} />
  );

  const primValuesSig = cleanPrimitive
    ? `${cleanPrimitive.statementId}|${JSON.stringify(cleanPrimitive.values)}|${cleanPrimitive.nodeName ?? ''}`
    : '';

  useEffect(() => {
    setDraft(buildInitialDraft(cleanPrimitive));
    setErrorRu(null);
    // Sync draft whenever selected primitive or its parsed source values change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primValuesSig, cstStatement?.id]);

  if (!cleanPrimitive && !cstStatement) {
    return null;
  }

  const commitPatch = (patch: Record<string, string>, labelRu: string) => {
    if (!cleanPrimitive) return;
    const digest = computeSourceDigest(source);
    const res = patchCleanPrimitiveInSource(source, cleanPrimitive.statementId, patch, digest);
    if (!res.ok) {
      setErrorRu(res.errorRu ?? 'Не удалось применить правку к чистому .tex.');
      return;
    }
    setErrorRu(null);
    if (res.nextSource !== source) {
      onApplyDirectSourcePatch(res.nextSource, labelRu);
    }
  };

  const commitField = (key: string, labelRu: string) => {
    if (!cleanPrimitive) return;
    const nextVal = draft[key] ?? '';
    const prevVal = (key === 'node_id' ? (cleanPrimitive.values.node_id ?? cleanPrimitive.nodeName) : cleanPrimitive.values[key]) ?? '';
    if (nextVal === prevVal) return;
    const descriptionRu = `Изменение ${labelRu} (${TOOL_TITLES_RU[cleanPrimitive.tool]})`;
    if (geometry && checkedSourceEdit && Object.hasOwn(geometry.fields, key)) {
      const result = patchLiteralGeometry(source, geometry.statementId, key, nextVal, computeSourceDigest(source));
      if (!result.ok) setErrorRu(result.errorRu ?? 'Не удалось изменить координату.');
      else if (!checkedSourceEdit.apply(result.nextSource, descriptionRu)) setErrorRu('Исходник изменился. Выберите элемент заново.');
      else setErrorRu(null);
      return;
    }
    commitPatch({ [key]: nextVal }, descriptionRu);
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLInputElement>, key: string, labelRu: string) => {
    if (isImeComposingEvent(ev)) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      setDraft((prev) => ({ ...prev, [key]: buildInitialDraft(cleanPrimitive)[key] ?? '' }));
      setErrorRu(null);
      return;
    }
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    commitField(key, labelRu);
  };

  const nodeCalc = checkedSourceEdit && cstStatement?.head === '\\node'
    ? scanEditableNodeCalcInterpolations(source, cstStatement.id)[0]
    : undefined;
  const nodeCalcEditor = nodeCalc && checkedSourceEdit && (
    <InspectorCalcInterpolation key={`calc-node:${checkedSourceEdit.revisionKey}:${nodeCalc.statementId}`}
      source={source} statementId={nodeCalc.statementId} targets={[nodeCalc]} apply={checkedSourceEdit.apply} />
  );

  if (cleanPrimitive) {
    const isMathNode = cleanPrimitive.tool === 'node' && cleanPrimitive.values.mode === 'math';
    const geoFields = getGeometryFields(cleanPrimitive.tool, isMathNode)
      .filter(({ key }) => !nodeCalc || (key !== 'x' && key !== 'y'));
    const currentWidth = draft.stroke_width ?? '';
    const currentLineStyle = draft.line_style ?? 'solid';
    const currentTip = draft.tip ?? '';

    const widthOptions =
      currentWidth && !STROKE_WIDTH_OPTIONS.includes(currentWidth)
        ? [...STROKE_WIDTH_OPTIONS, currentWidth]
        : STROKE_WIDTH_OPTIONS;

    const lineStyleOptions =
      currentLineStyle && !LINE_STYLE_OPTIONS.includes(currentLineStyle)
        ? [...LINE_STYLE_OPTIONS, currentLineStyle]
        : LINE_STYLE_OPTIONS;

    const hasCustomTip =
      Boolean(currentTip) && !ARROW_TIP_OPTIONS.some((opt) => opt.value === currentTip);

    return (
      <section
        data-testid="inspector-clean-primitive-card"
        className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] px-3 py-2 text-[14px] leading-[20px] space-y-2"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-1.5 min-w-0">
            <Sparkles className="w-3.5 h-3.5 mt-0.5 text-[var(--tz-link)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[12px] font-semibold text-[var(--tz-text)] leading-tight truncate">
                {TOOL_TITLES_RU[cleanPrimitive.tool]}
              </h2>
              <p className="text-[12px] text-[var(--tz-muted)] leading-4">
                Поля исходника · чистый .tex
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onJumpToLine(cleanPrimitive.lineNumber)}
              title={`Перейти к строке ${cleanPrimitive.lineNumber}`}
              className="tz-btn min-h-[28px] min-w-[28px] px-2 text-[14px] leading-[20px] tabular-nums inline-flex items-center gap-1"
            >
              <Crosshair className="w-3 h-3" />
              <span>Стр. {cleanPrimitive.lineNumber}</span>
            </button>
            {(onDeleteStatement || onDeleteRange) && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setErrorRu(null);
                  if (onDeleteStatement) {
                    onDeleteStatement(cleanPrimitive.statementId, cleanPrimitive.lineNumber);
                  } else if (onDeleteRange) {
                    onDeleteRange(
                      cleanPrimitive.startOffset,
                      cleanPrimitive.endOffset,
                      cleanPrimitive.lineNumber
                    );
                  }
                }}
                title="Удалить элемент из исходника"
                aria-label="Удалить элемент"
                className="tz-btn min-h-[28px] min-w-[28px] px-1.5 text-[var(--tz-err)] inline-flex items-center justify-center"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {cleanPrimitive.hasInlineNode && (
          <div className="flex items-start gap-1.5 rounded border border-[var(--tz-warn-border)] bg-[var(--tz-warn-bg)] px-2 py-1 text-[14px] leading-[20px] text-[var(--tz-warn)]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Путь содержит встроенный node/coordinate/pic — прямая перезапись будет отклонена для защиты данных.
            </span>
          </div>
        )}

        {/* Geometry fields above the fold */}
        <div className="grid grid-cols-2 gap-1.5">
          {geoFields.map((field) => (
            <label
              key={field.key}
              className={`flex flex-col gap-0.5 ${field.fullWidth ? 'col-span-2' : ''}`}
            >
              <span className="text-[14px] leading-[20px] text-[var(--tz-muted)] truncate">{field.labelRu}</span>
              <input
                type="text"
                data-testid={`clean-prim-field-${field.key}`}
                value={draft[field.key] ?? ''}
                placeholder={field.placeholder}
                onChange={(ev) => {
                  const val = ev.target.value;
                  setDraft((prev) => ({ ...prev, [field.key]: val }));
                }}
                onBlur={() => commitField(field.key, field.labelRu)}
                onKeyDown={(ev) => handleKeyDown(ev, field.key, field.labelRu)}
                className={INPUT_CLASS}
              />
            </label>
          ))}
        </div>

        {/* Common style controls (7 editable attributes) */}
        <div className="pt-1 border-t border-[var(--tz-outline)]/60 grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-[14px] leading-[20px] text-[var(--tz-muted)]">Цвет линии</span>
            <input
              type="text"
              data-testid="clean-prim-field-stroke_color"
              value={draft.stroke_color ?? ''}
              placeholder="black"
              onChange={(ev) => {
                const val = ev.target.value;
                setDraft((prev) => ({ ...prev, stroke_color: val }));
              }}
              onBlur={() => commitField('stroke_color', 'цвета линии')}
              onKeyDown={(ev) => handleKeyDown(ev, 'stroke_color', 'цвета линии')}
              className={INPUT_CLASS}
            />
          </label>

          <label className="flex flex-col gap-0.5">
            <span className="text-[14px] leading-[20px] text-[var(--tz-muted)]">Заливка</span>
            <input
              type="text"
              data-testid="clean-prim-field-fill_color"
              value={draft.fill_color ?? ''}
              placeholder="none"
              onChange={(ev) => {
                const val = ev.target.value;
                setDraft((prev) => ({ ...prev, fill_color: val }));
              }}
              onBlur={() => commitField('fill_color', 'заливки')}
              onKeyDown={(ev) => handleKeyDown(ev, 'fill_color', 'заливки')}
              className={INPUT_CLASS}
            />
          </label>

          <label className="flex flex-col gap-0.5">
            <span className="text-[14px] leading-[20px] text-[var(--tz-muted)]">Толщина</span>
            <select
              data-testid="clean-prim-field-stroke_width"
              value={currentWidth}
              onChange={(ev) => {
                const val = ev.target.value;
                setDraft((prev) => ({ ...prev, stroke_width: val }));
                commitPatch({ stroke_width: val }, 'Изменение толщины линии');
              }}
              className={SELECT_CLASS}
            >
              <option value="">По умолчанию</option>
              {widthOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-0.5">
            <span className="text-[14px] leading-[20px] text-[var(--tz-muted)]">Штрих</span>
            <select
              data-testid="clean-prim-field-line_style"
              value={currentLineStyle}
              onChange={(ev) => {
                const val = ev.target.value;
                setDraft((prev) => ({ ...prev, line_style: val }));
                commitPatch({ line_style: val }, 'Изменение стиля линии');
              }}
              className={SELECT_CLASS}
            >
              {lineStyleOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>

          {(cleanPrimitive.tool === 'line' ||
            cleanPrimitive.tool === 'arrow' ||
            cleanPrimitive.tool === 'cubic') && (
            <label className="flex flex-col gap-0.5">
              <span className="text-[14px] leading-[20px] text-[var(--tz-muted)]">Стрелки (arrows)</span>
              <select
                data-testid="clean-prim-field-arrows"
                value={currentTip || (cleanPrimitive.tool === 'arrow' ? 'Stealth' : 'none')}
                onChange={(ev) => {
                  const nextTip = ev.target.value;
                  setDraft((prev) => ({ ...prev, tip: nextTip }));
                  commitPatch({ tip: nextTip }, 'Изменение стрелок');
                }}
                className={SELECT_CLASS}
              >
                <option value="none">Нет</option>
                {ARROW_TIP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                {hasCustomTip && (
                  <option value={currentTip}>{`-{${currentTip}}`}</option>
                )}
              </select>
            </label>
          )}

          {cleanPrimitive.tool !== 'node' && (
            <label className="flex flex-col gap-0.5">
              <span className="text-[14px] leading-[20px] text-[var(--tz-muted)]">Углы (lineJoin)</span>
              <select
                data-testid="clean-prim-field-line_join"
                value={draft.line_join ?? ''}
                onChange={(ev) => {
                  const val = ev.target.value;
                  setDraft((prev) => ({ ...prev, line_join: val }));
                  commitPatch({ line_join: val }, 'Изменение соединения линий');
                }}
                className={SELECT_CLASS}
              >
                <option value="">По умолч.</option>
                {LINE_JOIN_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="flex flex-col gap-0.5">
            <span className="text-[14px] leading-[20px] text-[var(--tz-muted)]">Непрозрачность (opacity)</span>
            <input
              type="text"
              data-testid="clean-prim-field-opacity"
              value={draft.opacity ?? ''}
              placeholder="1"
              onChange={(ev) => {
                const val = ev.target.value;
                setDraft((prev) => ({ ...prev, opacity: val }));
              }}
              onBlur={() => commitField('opacity', 'непрозрачности')}
              onKeyDown={(ev) => handleKeyDown(ev, 'opacity', 'непрозрачности')}
              className={INPUT_CLASS}
            />
          </label>
        </div>

        {nodeCalcEditor}
        {localStyleEditor}
        {dataPlotEditor}
        {fillPatternEditor}
        {errorRu && (
          <div
            role="alert"
            data-testid="clean-prim-error"
            className="rounded border border-[var(--tz-err-border)] bg-[var(--tz-err-bg)] px-2 py-1 text-[14px] leading-[20px] text-[var(--tz-err)]"
          >
            {errorRu}
          </div>
        )}
      </section>
    );
  }

  // Fallback: non-simple CST statement (multi-segment path, inline node, Class B/C, etc.)
  const stmt = cstStatement!;
  const drawCoordinates = checkedSourceEdit ? readDrawLineCoordinates(source, stmt) : null;
  const relativeLineEnds = drawCoordinates ? getEditableRelativeLineEnds(drawCoordinates) : [];
  const relativeOriginFrame = drawCoordinates && drawCoordinates.length > 2 &&
    drawCoordinates.slice(1).every((coordinate) => coordinate.startsWith('+'))
      ? readRelativeLineFrame(source, stmt.span.start, parseActivePackageCst(source,
        ({ span }) => span.start === stmt.span.start), true)
      : null;
  const originCtm = drawCoordinates && relativeOriginFrame && canMoveDrawLineOrigin(drawCoordinates, relativeOriginFrame.ctm)
    ? relativeOriginFrame.ctm : undefined;
  const calcInterpolations = drawCoordinates ? getEditableDrawCalcInterpolations(drawCoordinates) : [];
  const pathCurves = checkedSourceEdit && !drawCoordinates ? readEditablePathCurves(source, stmt) : [];
  const strokeWidth = checkedSourceEdit && !dataPlot ? readPathStrokeWidthPreset(source, stmt) : null;
  const hasEditableFields = Boolean(nodeCalc || originCtm) || relativeLineEnds.length > 0 || calcInterpolations.length > 0 ||
    pathCurves.length > 0 || strokeWidth !== null || styleFields.length > 0 || Boolean(selectedLoop || selectedRange || dataPlot || formulaPlot);
  const rawSnippet = source.slice(stmt.span.start, stmt.span.end).trim();
  const previewText = rawSnippet.length > 420 ? `${rawSnippet.slice(0, 420)}…` : rawSnippet;
  const rawOptions = stmt.optionsSpan
    ? source.slice(stmt.optionsSpan.start, stmt.optionsSpan.end).trim()
    : '';
  const innerOptions =
    rawOptions.startsWith('[') && rawOptions.endsWith(']')
      ? rawOptions.slice(1, -1)
      : rawOptions;
  const entryGroups = [
    { label: '', entries: innerOptions ? parsePgfKeysAst(innerOptions) : [] },
    { label: 'Стиль заливки', entries: parseDirectFillBetweenStyle(source, stmt) },
  ];

  return (
    <section
      data-testid="inspector-clean-primitive-card"
      className="border-b border-[var(--tz-outline)] bg-[var(--tz-panel)] px-3 py-2 text-[14px] leading-[20px] space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {hasEditableFields
            ? <Crosshair className="w-3.5 h-3.5 text-[var(--tz-muted)] shrink-0" />
            : <Lock className="w-3.5 h-3.5 text-[var(--tz-muted)] shrink-0" />}
          <h2 className="text-[12px] font-semibold text-[var(--tz-text)] truncate">
            {STATEMENT_KIND_RU[stmt.kind]}
          </h2>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onJumpToLine(stmt.span.lineStart)}
            title={`Перейти к строке ${stmt.span.lineStart}`}
            className="tz-btn min-h-[28px] min-w-[28px] px-2 text-[14px] leading-[20px] tabular-nums inline-flex items-center gap-1"
          >
            <Crosshair className="w-3 h-3" />
            <span>Стр. {stmt.span.lineStart}</span>
          </button>
          {(onDeleteStatement || onDeleteRange) && stmt.decidability === 'class-a' && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setErrorRu(null);
                if (onDeleteStatement) {
                  onDeleteStatement(stmt.id, stmt.span.lineStart);
                } else if (onDeleteRange) {
                  const end = Math.max(stmt.span.end, stmt.legacyN1Span?.end ?? 0);
                  onDeleteRange(stmt.span.start, end, stmt.span.lineStart);
                }
              }}
              title="Удалить фрагмент из исходника"
              aria-label="Удалить фрагмент"
              className="tz-btn min-h-[28px] min-w-[28px] px-1.5 text-[var(--tz-err)] inline-flex items-center justify-center"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {localStyleEditor}
      {dataPlotEditor}
      {fillPatternEditor}
      {opaqueMacro && (
        <button type="button" className="tz-btn min-h-[28px] px-2"
          data-testid="opaque-macro-jump-definition"
          onClick={() => onJumpToLine(opaqueMacro.definitionLine)}>
          Определение {opaqueMacro.name} · стр. {opaqueMacro.definitionLine}
        </button>
      )}
      {formulaPlot && checkedSourceEdit && (
        <InspectorFormulaPlotDomain key={`${checkedSourceEdit.revisionKey}:${formulaPlot.statementId}`}
          source={source} plot={formulaPlot} apply={checkedSourceEdit.apply} />
      )}
      {selectedLoop && checkedSourceEdit && (
        <InspectorForeachLiteralFields key={`${checkedSourceEdit.revisionKey}:${selectedLoop.statementId}`}
          source={source} loop={selectedLoop} apply={checkedSourceEdit.apply} />
      )}
      {selectedRange && checkedSourceEdit && (
        <InspectorForeachRange key={`${checkedSourceEdit.revisionKey}:${selectedRange.statementId}`}
          source={source} range={selectedRange} apply={checkedSourceEdit.apply} />
      )}
      {drawCoordinates && (relativeLineEnds.length > 0 || originCtm) && checkedSourceEdit && (
        <InspectorRelativeLineEnd
          key={`relative:${checkedSourceEdit.revisionKey}:${stmt.id}`}
          source={source}
          statementId={stmt.id}
          coordinates={drawCoordinates}
          originCtm={originCtm}
          lineEnds={relativeLineEnds}
          apply={checkedSourceEdit.apply}
        />
      )}
      {nodeCalcEditor}
      {calcInterpolations.length > 0 && checkedSourceEdit && (
        <InspectorCalcInterpolation
          key={`calc:${checkedSourceEdit.revisionKey}:${stmt.id}`}
          source={source}
          statementId={stmt.id}
          targets={calcInterpolations}
          apply={checkedSourceEdit.apply}
        />
      )}
      {pathCurves.length > 0 && checkedSourceEdit && (
        <InspectorPathCurves
          key={`curves:${checkedSourceEdit.revisionKey}:${stmt.id}`}
          source={source}
          statement={stmt}
          targets={pathCurves}
          apply={checkedSourceEdit.apply}
        />
      )}
      {strokeWidth !== null && checkedSourceEdit && (
        <label className="flex flex-col gap-1">
          <span className="text-[var(--tz-muted)]">Локальная толщина обводки</span>
          <select className={SELECT_CLASS} value={strokeWidth} onChange={(event) => {
            const result = patchCleanPrimitiveInSource(source, stmt.id, { stroke_width: event.currentTarget.value }, computeSourceDigest(source));
            if (!result.ok) {
              setErrorRu(result.errorRu ?? 'Не удалось изменить толщину.');
            } else if (!checkedSourceEdit.apply(result.nextSource, 'Толщина обводки пути TikZ')) {
              setErrorRu('Исходник изменился. Выберите путь снова и повторите правку.');
            } else {
              setErrorRu(null);
            }
          }}>
            <option value="" disabled>Выберите толщину</option>
            {TIKZ_STROKE_WIDTH_PRESETS.map((width) => <option key={width} value={width}>{width}</option>)}
          </select>
        </label>
      )}
      {errorRu && <p role="alert" className="text-[var(--tz-err)]">{errorRu}</p>}
      {!hasEditableFields && (
        <p className="text-[14px] leading-[20px] text-[var(--tz-muted)] leading-snug">
          {stmt.reason !== 'macro-path-geometry' && 'Параметры доступны для чтения. '}
          {explainLockedStatement(stmt)}
        </p>
      )}

      {entryGroups.filter(({ entries }) => entries.length > 0).map(({ label, entries }) => (
        <div key={label} className="space-y-1">
          {label && <p className="text-[var(--tz-muted)]">{label}</p>}
          <div className="flex flex-wrap gap-1">
            {entries.map((entry, idx) => (
              <span
                key={`${entry.keyStart}-${idx}`}
                className="inline-flex items-center rounded border border-[var(--tz-outline)] bg-[var(--tz-inset)] px-1.5 py-0.5 text-[14px] leading-[20px] font-mono text-[var(--tz-text)]"
              >
                {entry.valueRaw !== undefined ? `${entry.keyName}=${entry.valueRaw}` : entry.keyName}
              </span>
            ))}
          </div>
        </div>
      ))}

      {previewText && (
        <pre className="max-h-24 overflow-auto rounded border border-[var(--tz-outline)]/70 bg-[var(--tz-inset)] p-1.5 text-[14px] leading-[20px] font-mono text-[var(--tz-text)] whitespace-pre-wrap break-all">
          {previewText}
        </pre>
      )}
    </section>
  );
};
