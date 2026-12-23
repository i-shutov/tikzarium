/**
 * Layout-independent keyboard shortcut matching (`ev.code` with `ev.key` fallback).
 * Ensures Ctrl/Alt/Shift shortcuts and single-key canvas tools work identically
 * on English QWERTY and Russian ЙЦУКЕН (or any non-Latin) layouts in Windows/Linux WebViews.
 */

export interface KeyEventLike {
  code?: string;
  key: string;
}

/**
 * Matches a physical key via `KeyboardEvent.code` (e.g. `'KeyK'`, `'Slash'`, `'BracketRight'`)
 * with fallback to `KeyboardEvent.key` for synthetic events lacking `code`.
 */
export function matchesPhysicalKey(
  ev: KeyEventLike,
  code: string,
  fallbackKey: string
): boolean {
  if (ev.code) {
    if (ev.code === code) return true;
    // Allow matching fallback key only when code doesn't clearly map to another letter/symbol
    // (Wait: if an event carries a real physical code like 'KeyS' on RU layout with key='ы',
    // the exact match above already handles it; falling back on non-matching code would misroute
    // remapped layouts, so only fall back when ev.code is empty.)
    return false;
  }
  return ev.key.toLowerCase() === fallbackKey.toLowerCase();
}

/**
 * Resolves an uppercase ASCII letter `'A'..'Z'` from `KeyboardEvent.code` (`KeyA..KeyZ`)
 * when available, falling back to `ev.key.toUpperCase()` if `ev.code` is absent.
 */
export function resolvePhysicalLetter(ev: KeyEventLike): string {
  if (ev.code) {
    const m = /^Key([A-Z])$/.exec(ev.code);
    return m ? m[1] : '';
  }
  return ev.key.toUpperCase();
}
