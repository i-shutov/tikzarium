import React from 'react';
import { Braces, FileCode2, GitBranch, Layers, Workflow } from 'lucide-react';

export type WorkspaceDomainMode = 'tex' | 'asy' | 'typ' | 'uml' | 'bpmn';

export interface WorkspaceDomainModeBarProps {
  activeMode: WorkspaceDomainMode;
  onSelectMode: (mode: WorkspaceDomainMode) => void;
}

const DOMAIN_TABS: {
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
    titleRu: 'Основная научная студия TikZ / PGFPlots (ST-SCI)',
  },
  {
    id: 'asy',
    labelRu: 'Asymptote',
    badge: '.asy',
    icon: Layers,
    titleRu: 'Векторная и 3D-графика Asymptote во вкладке главного окна (ST-SCI / Ф1C)',
  },
  {
    id: 'typ',
    labelRu: 'Typst / CeTZ',
    badge: '.typ',
    icon: Braces,
    titleRu: 'Оффлайн-верстак Typst / CeTZ во вкладке главного окна (ST-SCI / Ф1C)',
  },
  {
    id: 'uml',
    labelRu: 'UML',
    badge: 'Ф2',
    icon: GitBranch,
    titleRu: 'Структурные и поведенческие UML 2.5 диаграммы (TikZ/UML и PlantUML SANDBOX)',
  },
  {
    id: 'bpmn',
    labelRu: 'BPMN 2.0',
    badge: 'Ф3',
    icon: Workflow,
    titleRu: 'Нативный OMG BPMN 2.0 XML + BPMNDI редактор (не execution engine)',
  },
];

export const WorkspaceDomainModeBar: React.FC<WorkspaceDomainModeBarProps> = ({
  activeMode,
  onSelectMode,
}) => (
  <nav
    aria-label="Режимы и форматы документов"
    data-testid="workspace-domain-mode-bar"
    className="h-8 px-2.5 bg-[var(--tz-panel)] border-b border-[var(--tz-outline)] flex items-center gap-1 overflow-x-auto shrink-0 text-[11px]"
  >
    {DOMAIN_TABS.map((tab) => {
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
          <span className="font-mono text-[10px] opacity-75">{tab.badge}</span>
        </button>
      );
    })}
  </nav>
);
