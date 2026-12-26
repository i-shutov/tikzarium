import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { clipBpmnEdgeEndpoints } from './bpmnStudio';

const DOMAIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(DOMAIN_DIR, '..');
const CSS_PATH = path.join(SRC_DIR, 'index.css');

function parseRgb(raw: string): [number, number, number] {
  const m = raw.trim().match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
  assert.ok(m, `Expected rgb(r, g, b), got: ${raw}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(parseRgb(fg));
  const l2 = relativeLuminance(parseRgb(bg));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractThemeBlocks(css: string): Record<string, Record<string, string>> {
  const themes: Record<string, Record<string, string>> = {};
  const headerRe = /(?::root,\s*)?\[data-tikz-theme="([^"]+)"\]\s*\{([^}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(css)) !== null) {
    const name = match[1];
    const body = match[2];
    const vars: Record<string, string> = {};
    const varRe = /(--tz-[a-z0-9-]+)\s*:\s*([^;]+);/g;
    let vm: RegExpExecArray | null;
    while ((vm = varRe.exec(body)) !== null) {
      vars[vm[1]] = vm[2].trim();
    }
    themes[name] = vars;
  }
  return themes;
}

function walkSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts')
    ) {
      out.push(full);
    }
  }
  return out;
}

test('all 4 UI themes satisfy WCAG 2.1 AA (>= 4.5:1) for text, semantic, syntax comment, and accent button tokens', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const themes = extractThemeBlocks(css);
  const expectedThemes = ['light', 'paper', 'dark', 'midnight'];
  assert.deepEqual(Object.keys(themes).sort(), [...expectedThemes].sort());

  const fgTokens = [
    '--tz-text',
    '--tz-muted',
    '--tz-link',
    '--tz-ok',
    '--tz-warn',
    '--tz-err',
    '--tz-info',
    '--tz-syn-comment',
    '--tz-syn-meta',
  ];
  const bgTokens = ['--tz-window', '--tz-panel'];

  const failures: string[] = [];
  for (const theme of expectedThemes) {
    const vars = themes[theme];
    for (const fg of fgTokens) {
      assert.ok(vars[fg], `Missing ${fg} in theme ${theme}`);
      for (const bg of bgTokens) {
        assert.ok(vars[bg], `Missing ${bg} in theme ${theme}`);
        const ratio = contrastRatio(vars[fg], vars[bg]);
        if (ratio < 4.5) {
          failures.push(`${theme}: ${fg} (${vars[fg]}) vs ${bg} (${vars[bg]}) = ${ratio.toFixed(2)}:1`);
        }
      }
    }
    const accentRatio = contrastRatio('rgb(255, 255, 255)', vars['--tz-accent']);
    if (accentRatio < 4.5) {
      failures.push(`${theme}: #fff vs --tz-accent (${vars['--tz-accent']}) = ${accentRatio.toFixed(2)}:1`);
    }
  }

  assert.deepEqual(failures, [], `WCAG AA contrast failures:\n${failures.join('\n')}`);
});

test('all src/**/*.ts(x) files have zero undefined --tz-* vars, zero py-0.2/px-0.2, zero sub-10px text, zero hardcoded -100..-600 status colors, and zero dark-accent fg text', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const definedVars = new Set(Array.from(css.matchAll(/(--tz-[a-z0-9-]+)\s*:/g), (m) => m[1]));
  const files = walkSourceFiles(SRC_DIR);

  const undefHits: string[] = [];
  const microHits: string[] = [];
  const badPadHits: string[] = [];
  const hardColorHits: string[] = [];

  const hardColorRe =
    /(?<![A-Za-z0-9-])text-(?:amber|emerald|rose|sky|red|violet|green|yellow|orange|blue)-(?:100|200|300|400|500|600)\b/;
  const accentFgRe = /text-\[var\(--tz-accent\)\]/;
  const accentFgHits: string[] = [];

  for (const file of files) {
    const rel = path.relative(SRC_DIR, file).replace(/\\/g, '/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const m of line.matchAll(/var\((--tz-[a-z0-9-]+)\)/g)) {
        if (!definedVars.has(m[1])) {
          undefHits.push(`${rel}:${idx + 1} ${m[1]}`);
        }
      }
      if (/text-\[9(?:\.5)?px\]/.test(line)) {
        microHits.push(`${rel}:${idx + 1}`);
      }
      if (rel.startsWith('components/inspector/') && /text-\[10px\]/.test(line)) {
        microHits.push(`${rel}:${idx + 1} (inspector text-[10px])`);
      }
      if (rel.startsWith('components/') && /\bweb-preview\b/.test(line)) {
        badPadHits.push(`${rel}:${idx + 1} (user-mode jargon: web-preview)`);
      }
      if (/\bp[xy]-0\.2\b/.test(line)) {
        badPadHits.push(`${rel}:${idx + 1}`);
      }
      if (hardColorRe.test(line)) {
        hardColorHits.push(`${rel}:${idx + 1} ${line.trim()}`);
      }
      if (accentFgRe.test(line)) {
        accentFgHits.push(`${rel}:${idx + 1} ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(undefHits, [], `Undefined CSS variables:\n${undefHits.join('\n')}`);
  assert.deepEqual(microHits, [], `Sub-10px micro-text classes:\n${microHits.join('\n')}`);
  assert.deepEqual(badPadHits, [], `Invalid py-0.2/px-0.2 Tailwind classes:\n${badPadHits.join('\n')}`);
  assert.deepEqual(hardColorHits, [], `Hardcoded status text colors:\n${hardColorHits.join('\n')}`);
  assert.deepEqual(accentFgHits, [], `Use text-[var(--tz-link)] instead of dark --tz-accent for foreground text:\n${accentFgHits.join('\n')}`);
});

test('clipBpmnEdgeEndpoints stops edges cleanly on rect, circle, and diamond perimeters', () => {
  const from = { x: 50, y: 70, width: 100, height: 60 };
  const to = { x: 282, y: 82, width: 36, height: 36 };
  const clipped = clipBpmnEdgeEndpoints(from, 'rect', to, 'circle', 0, 2);
  assert.equal(Math.round(clipped.x1), 150);
  assert.equal(Math.round(clipped.y1), 100);
  assert.equal(Math.round(clipped.x2), 280);
  assert.equal(Math.round(clipped.y2), 100);

  const circleFrom = { x: 82, y: 182, width: 36, height: 36 };
  const diamond = { x: 275, y: 175, width: 50, height: 50 };
  const toDiamond = clipBpmnEdgeEndpoints(circleFrom, 'circle', diamond, 'diamond', 0, 0);
  assert.equal(Math.round(toDiamond.x1), 118);
  assert.equal(Math.round(toDiamond.x2), 275);
});
