import type React from 'react';

/**
 * Shared types, pure text/path helpers, and shortcut predicates for
 * secondary scientific workbench modals (`AsymptoteWorkbenchModal`, `TypstWorkbenchModal`).
 */

export type WorkbenchZoomMode = 'fit' | '75' | '100' | '150' | '200';

export const WORKBENCH_ZOOM_OPTIONS: readonly WorkbenchZoomMode[] = [
  'fit',
  '75',
  '100',
  '150',
  '200',
];

export const WORKBENCH_MAX_DEP_PATHS = 64;

export function toLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function dirnameOfPath(filePath: string | null): string | null {
  if (!filePath) return null;
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (idx < 0) return null;
  if (idx === 0) return '/';
  const parent = filePath.slice(0, idx);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

export function getLineColAtOffset(source: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(source.length, offset));
  let line = 1;
  let lineStart = 0;
  let pos = 0;
  while (true) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1 || nl >= clamped) break;
    line++;
    lineStart = nl + 1;
    pos = nl + 1;
  }
  return { line, col: clamped - lineStart + 1 };
}

export function defaultExportFilename(
  sourceFilename: string,
  extensionToStrip: '.asy' | '.typ',
  targetExt: 'pdf' | 'svg' | 'png',
  pngDpi?: 300 | 600
): string {
  const fallback = `figure${extensionToStrip}`;
  const trimmed = sourceFilename.trim() || fallback;
  const stem = trimmed.toLowerCase().endsWith(extensionToStrip)
    ? trimmed.slice(0, -extensionToStrip.length)
    : trimmed;
  if (targetExt === 'png') {
    return `${stem}_${pngDpi ?? 300}dpi.png`;
  }
  return `${stem}.${targetExt}`;
}

export function isModKeyPressed(ev: KeyboardEvent): boolean {
  return ev.ctrlKey || ev.metaKey;
}

export function previewZoomStyle(mode: WorkbenchZoomMode): React.CSSProperties {
  if (mode === 'fit') {
    return { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' };
  }
  const pct = Number(mode);
  return { width: `${pct}%`, maxWidth: 'none', height: 'auto' };
}

export type WorkbenchExportFormat = 'pdf' | 'svg' | 'png300' | 'png600';

export const WORKBENCH_EXPORT_FORMATS: readonly WorkbenchExportFormat[] = [
  'pdf',
  'svg',
  'png300',
  'png600',
];

export function exportFormatLabel(fmt: WorkbenchExportFormat): string {
  switch (fmt) {
    case 'pdf':
      return 'PDF';
    case 'svg':
      return 'SVG';
    case 'png300':
      return 'PNG300';
    case 'png600':
      return 'PNG600';
  }
}

export function dependencyBadgeClass(statusLabel: string): string {
  if (statusLabel === 'FRESH') {
    return 'bg-emerald-500/15 text-[var(--tz-ok)] border-emerald-500/40';
  }
  if (
    statusLabel === 'STALE' ||
    statusLabel === 'MISSING' ||
    statusLabel === 'UNSAFE_PATH' ||
    statusLabel === 'TOO_LARGE' ||
    statusLabel === 'OVER_LIMIT'
  ) {
    return 'bg-rose-500/15 text-[var(--tz-err)] border-rose-500/40';
  }
  if (statusLabel === 'UNBUILT' || statusLabel === 'NO_BASE_DIR') {
    return 'bg-amber-500/15 text-[var(--tz-warn)] border-amber-500/40';
  }
  return 'bg-[var(--tz-panel)] text-[var(--tz-muted)] border-[var(--tz-outline)]';
}
