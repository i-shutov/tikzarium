import React from 'react';

export interface WorkbenchCodeEditorProps {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  gutterRef: React.RefObject<HTMLDivElement | null>;
  lineNumbers: number[];
  value: string;
  fontSizePt: number;
  softWrap: boolean;
  ariaLabel?: string;
  onChange: (nextLf: string, caretOffset: number) => void;
  onCaretMove: (caretOffset: number, currentValue: string) => void;
  onToggleSoftWrap?: () => void;
}

export const WorkbenchCodeEditor: React.FC<WorkbenchCodeEditorProps> = ({
  textareaRef,
  gutterRef,
  lineNumbers,
  value,
  fontSizePt,
  softWrap,
  ariaLabel,
  onChange,
  onCaretMove,
  onToggleSoftWrap,
}) => {
  const fontPx = fontSizePt;
  const lineHeightPx = Math.round(fontSizePt * 1.45);
  return (
    <div className="flex-1 min-h-0 flex bg-[var(--tz-inset)] overflow-hidden">
      <div
        ref={gutterRef}
        className="w-10 shrink-0 select-none overflow-hidden py-2 pr-1.5 text-right font-mono tabular-nums text-[var(--tz-muted)] border-r border-[var(--tz-outline)]/60 bg-[var(--tz-panel)]/60"
        style={{ fontSize: `${fontPx}px`, lineHeight: `${lineHeightPx}px` }}
      >
        {lineNumbers.map((ln) => (
          <div key={ln}>{ln}</div>
        ))}
      </div>
      <textarea
        ref={textareaRef}
        aria-label={ariaLabel}
        spellCheck={false}
        wrap={softWrap ? 'soft' : 'off'}
        value={value}
        onScroll={(ev) => {
          if (gutterRef.current) gutterRef.current.scrollTop = ev.currentTarget.scrollTop;
        }}
        onChange={(ev) => {
          onChange(ev.target.value, ev.target.selectionStart ?? 0);
        }}
        onClick={(ev) => {
          onCaretMove(ev.currentTarget.selectionStart ?? 0, ev.currentTarget.value);
        }}
        onKeyUp={(ev) => {
          onCaretMove(ev.currentTarget.selectionStart ?? 0, ev.currentTarget.value);
        }}
        onKeyDown={(ev) => {
          if (onToggleSoftWrap && ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.code === 'KeyZ') {
            ev.preventDefault();
            onToggleSoftWrap();
          }
        }}
        className="flex-1 min-w-0 p-2 bg-transparent text-[var(--tz-text)] font-mono outline-none resize-none"
        style={{ fontSize: `${fontPx}px`, lineHeight: `${lineHeightPx}px` }}
      />
    </div>
  );
};
