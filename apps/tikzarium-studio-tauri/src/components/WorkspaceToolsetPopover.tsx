import React from 'react';
import { Check, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  WORKSPACE_TOOLSET_PRESETS,
  applyWorkspaceToolsetPreset,
} from '../domain/workspacePreferences';
import type {
  CanvasPackageFamilyId,
  HeaderShortcutId,
  OptionalDomainId,
  WorkspaceToolsetConfig,
} from '../domain/workspacePreferences';

export interface WorkspaceToolsetPopoverProps {
  toolset: WorkspaceToolsetConfig;
  onChangeToolset: (next: WorkspaceToolsetConfig) => void;
  onClose: () => void;
}

const DOMAIN_OPTIONS: readonly { id: OptionalDomainId; labelRu: string; ext: string; preview?: boolean }[] = [
  { id: 'asy', labelRu: 'Asymptote', ext: '.asy' },
  { id: 'typ', labelRu: 'Typst / CeTZ', ext: '.typ' },
  { id: 'uml', labelRu: 'UML 2.5', ext: '.uml', preview: true },
  { id: 'bpmn', labelRu: 'BPMN 2.0', ext: '.bpmn', preview: true },
];

const CANVAS_FAMILY_OPTIONS: readonly { id: CanvasPackageFamilyId; labelRu: string }[] = [
  { id: 'pgfplots', labelRu: 'Графики (PGFPlots)' },
  { id: 'physics-optics', labelRu: 'Оптика и физика' },
  { id: 'mechanics', labelRu: 'Механика (ГОСТ)' },
  { id: 'circuitikz', labelRu: 'Электрика (CircuiTikZ)' },
  { id: 'chemfig', labelRu: 'Химия (ChemFig)' },
  { id: 'automata', labelRu: 'Графы и автоматы' },
];

const HEADER_SHORTCUT_OPTIONS: readonly { id: HeaderShortcutId; labelRu: string }[] = [
  { id: 'workshops', labelRu: 'Генераторы' },
  { id: 'samples', labelRu: 'Образцы курсов' },
  { id: 'manual', labelRu: 'Мануал' },
  { id: 'autobuild', labelRu: 'Автосборка PDF' },
];

function toggleItem<T extends string>(list: readonly T[], id: T): T[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

export const WorkspaceToolsetPopover: React.FC<WorkspaceToolsetPopoverProps> = ({
  toolset,
  onChangeToolset,
  onClose,
}) => (
  <div
    role="dialog"
    aria-label="Настройка наборов инструментов рабочей среды"
    data-testid="workspace-toolset-popover"
    className="w-[500px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-56px)] overflow-y-auto rounded-lg border border-[var(--tz-outline)] bg-[var(--tz-panel)] text-[var(--tz-text)] shadow-2xl p-2.5 text-xs space-y-2"
  >
    <div className="flex items-start justify-between gap-2 pb-2 border-b border-[var(--tz-outline)]">
      <div className="min-w-0">
        <div className="font-semibold flex items-center gap-1.5 text-xs">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--tz-link)] shrink-0" />
          <span>Наборы элементов</span>
        </div>
        <p className="text-[11px] text-[var(--tz-muted)] mt-0.5 leading-snug whitespace-normal">
          Скройте ненужные форматы и палитры. Любой модуль всегда доступен через Ctrl+K.
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        title="Закрыть настройку наборов (Esc)"
        aria-label="Закрыть настройку наборов"
        className="p-1 rounded hover:bg-[var(--tz-hover)] text-[var(--tz-muted)] hover:text-[var(--tz-text)] shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>

    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold text-[var(--tz-muted)]">Быстрый профиль</div>
      <div className="grid grid-cols-2 gap-1.5">
        {WORKSPACE_TOOLSET_PRESETS.map((preset) => {
          const active = toolset.presetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`toolset-preset-${preset.id}`}
              aria-pressed={active}
              onClick={() => onChangeToolset(applyWorkspaceToolsetPreset(preset.id))}
              className={`px-2 py-1.5 rounded border text-left transition-colors ${
                active
                  ? 'bg-[var(--tz-active)] border-[var(--tz-accent)] text-[var(--tz-text)] font-semibold'
                  : 'bg-[var(--tz-button)] border-[var(--tz-outline)] text-[var(--tz-text)] hover:bg-[var(--tz-hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className="truncate">{preset.titleRu}</span>
                {active && <Check className="w-3 h-3 text-[var(--tz-link)] shrink-0" />}
              </div>
              <div className="text-[11px] font-normal text-[var(--tz-muted)] leading-snug mt-0.5 whitespace-normal">
                {preset.descriptionRu}
              </div>
            </button>
          );
        })}
      </div>
    </div>

    <div className="space-y-1.5 pt-2 border-t border-[var(--tz-outline)]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[var(--tz-muted)]">
          Форматы во вкладках
        </span>
        <span className="text-[11px] text-[var(--tz-muted)]">
          LaTeX / TikZ — база
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {DOMAIN_OPTIONS.map((opt) => {
          const checked = toolset.enabledDomains.includes(opt.id);
          return (
            <label
              key={opt.id}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[var(--tz-hover)] cursor-pointer text-[11px]"
            >
              <input
                type="checkbox"
                data-testid={`toolset-domain-${opt.id}`}
                checked={checked}
                onChange={() =>
                  onChangeToolset({
                    ...toolset,
                    presetId: 'custom',
                    enabledDomains: toggleItem(toolset.enabledDomains, opt.id),
                  })
                }
              />
              <span className="truncate">{opt.labelRu}</span>
              {opt.preview && (
                <span
                  title="Предварительный режим (HOSTED_GUI); нативная квалификация Win11/10 открыта"
                  className="px-1 rounded text-[11px] bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] border border-[var(--tz-warn-border)] shrink-0"
                >
                  preview
                </span>
              )}
              <span className="ml-auto text-[11px] text-[var(--tz-muted)]">{opt.ext}</span>
            </label>
          );
        })}
      </div>
    </div>

    <div className="space-y-1.5 pt-2 border-t border-[var(--tz-outline)]">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[var(--tz-muted)]">
          Палитры пакетов на холсте TikZ
        </span>
        <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-[var(--tz-muted)] hover:text-[var(--tz-text)] whitespace-nowrap">
          <input
            type="checkbox"
            data-testid="toolset-show-canvas-bar"
            title="Показать или скрыть панель палитр пакетов над холстом"
            checked={toolset.showCanvasPackageBar}
            onChange={(e) =>
              onChangeToolset({
                ...toolset,
                presetId: 'custom',
                showCanvasPackageBar: e.target.checked,
              })
            }
          />
          <span>Показать панель</span>
        </label>
      </div>
      {toolset.showCanvasPackageBar && (
        <div className="grid grid-cols-2 gap-1">
          {CANVAS_FAMILY_OPTIONS.map((fam) => {
            const checked = toolset.enabledCanvasFamilies.includes(fam.id);
            return (
              <label
                key={fam.id}
                className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[var(--tz-hover)] cursor-pointer text-[11px]"
              >
                <input
                  type="checkbox"
                  data-testid={`toolset-family-${fam.id}`}
                  checked={checked}
                  onChange={() =>
                    onChangeToolset({
                      ...toolset,
                      presetId: 'custom',
                      enabledCanvasFamilies: toggleItem(toolset.enabledCanvasFamilies, fam.id),
                    })
                  }
                />
                <span className="truncate">{fam.labelRu}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>

    <div className="space-y-1.5 pt-2 border-t border-[var(--tz-outline)]">
      <div className="text-[11px] font-semibold text-[var(--tz-muted)]">
        Кнопки в верхней панели
      </div>
      <div className="grid grid-cols-2 gap-1">
        {HEADER_SHORTCUT_OPTIONS.map((sc) => {
          const checked = toolset.enabledHeaderShortcuts.includes(sc.id);
          return (
            <label
              key={sc.id}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[var(--tz-hover)] cursor-pointer text-[11px]"
            >
              <input
                type="checkbox"
                data-testid={`toolset-header-${sc.id}`}
                checked={checked}
                onChange={() =>
                  onChangeToolset({
                    ...toolset,
                    presetId: 'custom',
                    enabledHeaderShortcuts: toggleItem(toolset.enabledHeaderShortcuts, sc.id),
                  })
                }
              />
              <span className="truncate">{sc.labelRu}</span>
            </label>
          );
        })}
      </div>
    </div>

    <div className="pt-2 border-t border-[var(--tz-outline)] flex items-center justify-between gap-2">
      <span className="text-[11px] text-[var(--tz-muted)]">
        Профиль:{' '}
        <strong className="text-[var(--tz-text)]">
          {WORKSPACE_TOOLSET_PRESETS.find((p) => p.id === toolset.presetId)?.titleRu ??
            'Свой набор'}
        </strong>
      </span>
      <button
        type="button"
        data-testid="toolset-reset-btn"
        title="Вернуть рекомендуемый минимальный научный набор «Научный TikZ»"
        onClick={() => onChangeToolset(applyWorkspaceToolsetPreset('sci-tikz'))}
        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[11px]"
      >
        <RotateCcw className="w-3 h-3" />
        <span>Сброс («Научный TikZ»)</span>
      </button>
    </div>
  </div>
);
