import React, { useEffect, useState } from 'react';
import { Monitor, RotateCcw } from 'lucide-react';

/**
 * MOD-16 / U-G5: Reference viewport acceptance frame presets (1024×640, 1180×680,
 * 1366×768, 1920×1080) for self-checking layout responsiveness inside the Studio shell.
 * Note: simulated frame bounds do NOT substitute native OS DPI qualification (120/192 DPI).
 */
export type ViewportAcceptanceFrameId =
  | 'fluid'
  | '1024x640'
  | '1180x680'
  | '1366x768'
  | '1920x1080';

export interface ViewportAcceptanceFrameSpec {
  id: ViewportAcceptanceFrameId;
  shortLabelRu: string;
  labelRu: string;
  width: number | null;
  height: number | null;
}

export const VIEWPORT_ACCEPTANCE_FRAMES: ViewportAcceptanceFrameSpec[] = [
  {
    id: 'fluid',
    shortLabelRu: 'Авто',
    labelRu: 'Авто (100% окна)',
    width: null,
    height: null,
  },
  {
    id: '1024x640',
    shortLabelRu: '1024×640',
    labelRu: '1024×640 · Компакт / U-G5 min',
    width: 1024,
    height: 640,
  },
  {
    id: '1180x680',
    shortLabelRu: '1180×680',
    labelRu: '1180×680 · Ноутбук 125–150%',
    width: 1180,
    height: 680,
  },
  {
    id: '1366x768',
    shortLabelRu: '1366×768',
    labelRu: '1366×768 · Базовый ноутбук',
    width: 1366,
    height: 768,
  },
  {
    id: '1920x1080',
    shortLabelRu: '1920×1080',
    labelRu: '1920×1080 · Full HD 100%',
    width: 1920,
    height: 1080,
  },
];

export function getViewportFrameSpec(
  id: ViewportAcceptanceFrameId
): ViewportAcceptanceFrameSpec {
  return (
    VIEWPORT_ACCEPTANCE_FRAMES.find((f) => f.id === id) ?? VIEWPORT_ACCEPTANCE_FRAMES[0]
  );
}

export interface ViewportFrameBannerProps {
  frameId: ViewportAcceptanceFrameId;
  onChangeFrame: (id: ViewportAcceptanceFrameId) => void;
}

export const ViewportFrameBanner: React.FC<ViewportFrameBannerProps> = ({
  frameId,
  onChangeFrame,
}) => {
  const [hostSize, setHostSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 0,
    h: typeof window !== 'undefined' ? window.innerHeight : 0,
  }));

  useEffect(() => {
    const onResize = () => setHostSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (frameId === 'fluid') return null;
  const spec = getViewportFrameSpec(frameId);

  return (
    <div
      data-testid="viewport-acceptance-frame-banner"
      className="px-3 py-1 bg-[var(--tz-panel)] border-b border-[var(--tz-outline)] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0"
    >
      <div className="inline-flex items-center gap-2 font-mono tabular-nums text-[var(--tz-muted)]">
        <Monitor className="w-3.5 h-3.5 text-[var(--tz-link)]" />
        <span>
          Рамка приёмки U-G5: <strong className="text-[var(--tz-text)]">{spec.labelRu}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          Окно хоста: {hostSize.w}×{hostSize.h}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {VIEWPORT_ACCEPTANCE_FRAMES.filter((f) => f.id !== 'fluid').map((f) => {
          const active = f.id === frameId;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => onChangeFrame(f.id)}
              className={`px-1.5 py-0.5 rounded border font-mono text-[10.5px] ${
                active
                  ? 'bg-[var(--tz-accent)] border-[var(--tz-accent)] text-white'
                  : 'bg-[var(--tz-button)] border-[var(--tz-outline)] text-[var(--tz-muted)] hover:text-[var(--tz-text)]'
              }`}
            >
              {f.shortLabelRu}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => onChangeFrame('fluid')}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--tz-outline)] bg-[var(--tz-button)] hover:bg-[var(--tz-hover)] text-[var(--tz-text)]"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Сбросить (100%)</span>
        </button>
      </div>
    </div>
  );
};
