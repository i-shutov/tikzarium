import React from 'react';
import { Download } from 'lucide-react';
import {
  WORKBENCH_EXPORT_FORMATS,
  exportFormatLabel,
} from './workbenchTypes';
import type { WorkbenchExportFormat } from './workbenchTypes';

export interface WorkbenchExportButtonsProps {
  disabled: boolean;
  reasonRu?: string;
  testIdPrefix?: string;
  onExport: (format: WorkbenchExportFormat) => void;
}

export const WorkbenchExportButtons: React.FC<WorkbenchExportButtonsProps> = ({
  disabled,
  reasonRu,
  testIdPrefix,
  onExport,
}) => {
  return (
    <>
      {WORKBENCH_EXPORT_FORMATS.map((fmt) => (
        <button
          key={fmt}
          type="button"
          data-testid={testIdPrefix ? `${testIdPrefix}-export-${fmt}` : undefined}
          disabled={disabled}
          title={reasonRu}
          onClick={() => onExport(fmt)}
          className="h-6 px-1.5 inline-flex items-center gap-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] disabled:opacity-40 text-[11px] font-mono"
        >
          <Download className="w-2.5 h-2.5" />
          <span>{exportFormatLabel(fmt)}</span>
        </button>
      ))}
    </>
  );
};
