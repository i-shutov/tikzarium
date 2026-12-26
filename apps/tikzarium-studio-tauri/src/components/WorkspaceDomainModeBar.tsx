import React from 'react';
import { Braces, FileCode2, GitBranch, Pin, Plus, Workflow } from 'lucide-react';
import type { OptionalDomainId } from '../domain/workspacePreferences';

export type WorkspaceDomainMode = 'tex' | 'asy' | 'typ' | 'uml' | 'bpmn';

export interface WorkspaceDomainModeBarProps {
  activeMode: WorkspaceDomainMode;
  enabledDomains: readonly OptionalDomainId[];
  onSelectMode: (mode: WorkspaceDomainMode) => void;
  onPinDomain: (domain: OptionalDomainId) => void;
  onOpenToolset: () => void;
}

const DOMAIN_TABS: readonly {
  id: WorkspaceDomainMode;
  labelRu: string;
  badge: string;
  icon: React.ComponentType<{ className?: string }>;
  titleRu: string;
}[] = [
  {
    id: 'tex',
    labelRu: 'LaTeX / TikZ',
    badge: '.tex',
    icon: FileCode2,
    titleRu: 'Основная научная студия TikZ / PGFPlots',
  },
  {
    id: 'asy',
    labelRu: 'Asymptote',
    badge: '.asy',
    icon: FileCode2,
    titleRu: 'Векторная и 3D-графика Asymptote',
  },
  {
    id: 'typ',
    labelRu: 'Typst / CeTZ',
    badge: '.typ',
    icon: Braces,
    titleRu: 'Оффлайн-верстак Typst / CeTZ',
  },
  {
    id: 'uml',
    labelRu: 'UML',
    badge: '.uml',
    icon: GitBranch,
    titleRu: 'UML 2.5 диаграммы (preview / HOSTED_GUI)',
  },
  {
    id: 'bpmn',
    labelRu: 'BPMN 2.0',
    badge: '.bpmn',
    icon: Workflow,
    titleRu: 'Редактор OMG BPMN 2.0 XML + BPMNDI (preview / HOSTED_GUI)',
  },
];

export const WorkspaceDomainModeBar: React.FC<WorkspaceDomainModeBarProps> = ({
  activeMode,
  enabledDomains,
  onSelectMode,
  onPinDomain,
  onOpenToolset,
}) => {
  // Collapse completely (0 px) when user keeps only the base LaTeX / TikZ workspace.
  if (enabledDomains.length === 0 && activeMode === 'tex') {
    return null;
  }

  const visibleTabs = DOMAIN_TABS.filter(
    (tab) =>
      tab.id === 'tex' ||
      enabledDomains.includes(tab.id as OptionalDomainId) ||
      activeMode === tab.id
  );

  const activeIsTemporary =
    activeMode !== 'tex' && !enabledDomains.includes(activeMode as OptionalDomainId);

  return (
    <nav
      aria-label="Режимы и форматы документов"
      data-testid="workspace-domain-mode-bar"
      className="h-8 px-2.5 bg-[var(--tz-panel)] border-b border-[var(--tz-outline)] flex items-center gap-1 overflow-x-auto shrink-0 text-[11px]"
    >
      {visibleTabs.map((tab) => {
        const Icon = tab.icon;
        const active = activeMode === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            data-testid={`domain-mode-tab-${tab.id}`}
            title={tab.titleRu}
            aria-pressed={active}
            onClick={() => onSelectMode(tab.id)}
            className={`h-6 px-2.5 rounded inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-[var(--tz-active)] border-[var(--tz-accent)] text-[var(--tz-text)] font-semibold'
                : 'bg-transparent border-transparent text-[var(--tz-muted)] hover:text-[var(--tz-text)] hover:bg-[var(--tz-hover)]'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{tab.labelRu}</span>
            <span className="text-[11px] opacity-75">{tab.badge}</span>
            {(tab.id === 'uml' || tab.id === 'bpmn') && (
              <span className="text-[11px] px-1 rounded bg-[var(--tz-warn-bg)] text-[var(--tz-warn)] border border-[var(--tz-warn-border)]">
                preview
              </span>
            )}
          </button>
        );
      })}

      {activeIsTemporary && (
        <button
          type="button"
          data-testid="pin-temporary-domain-btn"
          onClick={() => onPinDomain(activeMode as OptionalDomainId)}
          title="Закрепить этот формат в панели вкладок"
          className="h-6 px-2 rounded inline-flex items-center gap-1 border border-[var(--tz-info-border)] bg-[var(--tz-info-bg)] text-[var(--tz-info)] hover:bg-[var(--tz-hover)] text-[11px] whitespace-nowrap shrink-0"
        >
          <Pin className="w-3 h-3 shrink-0" />
          <span>Закрепить</span>
        </button>
      )}

      <button
        type="button"
        data-testid="domain-bar-customize-btn"
        onClick={onOpenToolset}
        title="Настроить видимые форматы и палитры («Наборы элементов»)"
        aria-label="Настроить видимые форматы"
        className="ml-auto h-6 w-6 rounded inline-flex items-center justify-center border border-transparent text-[var(--tz-muted)] hover:text-[var(--tz-text)] hover:bg-[var(--tz-hover)] shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </nav>
  );
};
