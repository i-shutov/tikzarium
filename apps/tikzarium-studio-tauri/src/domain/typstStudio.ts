import { computeSourceDigest } from './sourceDigest';

export type TypstPresetCategoryId =
  | 'all'
  | 'cetz-plots'
  | 'cetz-physics'
  | 'cetz-geometry'
  | 'pure-typst';

export const TYPST_PRESET_CATEGORIES: ReadonlyArray<{
  id: TypstPresetCategoryId;
  labelRu: string;
}> = [
  { id: 'all', labelRu: 'Все' },
  { id: 'cetz-plots', labelRu: 'CeTZ Графики' },
  { id: 'cetz-physics', labelRu: 'CeTZ Физика' },
  { id: 'cetz-geometry', labelRu: 'CeTZ Геометрия' },
  { id: 'pure-typst', labelRu: 'Чистый Typst' },
];

export interface TypstPresetSpec {
  id: string;
  labelRu: string;
  shortHintRu: string;
  category: Exclude<TypstPresetCategoryId, 'all'>;
  categoryRu: string;
  suggestedFilename: string;
  usesCetz: boolean;
  source: string;
}

export const TYPST_CETZ_VERSION = '0.5.3';

export const TYPST_PRESETS: ReadonlyArray<TypstPresetSpec> = [
  {
    id: 'cetz-axes-wave',
    labelRu: 'CeTZ: Затухающие колебания',
    shortHintRu: 'Сетка, оси со стрелками, кривая exp(-0.3t)·cos(2πt) и формулы Typst',
    category: 'cetz-plots',
    categoryRu: 'CeTZ Графики',
    suggestedFilename: 'damped_wave_cetz.typ',
    usesCetz: true,
    source: [
      `#import "@preview/cetz:${TYPST_CETZ_VERSION}"`,
      '#set page(width: auto, height: auto, margin: 10pt)',
      '',
      '#cetz.canvas(length: 1.2cm, {',
      '  import cetz.draw: *',
      '  grid((0, -1.2), (6.0, 1.2), step: 0.5, stroke: 0.3pt + luma(220))',
      '  line((-0.2, 0), (6.3, 0), stroke: 0.8pt, mark: (end: ">", fill: black))',
      '  line((0, -1.3), (0, 1.4), stroke: 0.8pt, mark: (end: ">", fill: black))',
      '  content((6.3, 0), [$t$], anchor: "west", padding: 0.12)',
      '  content((0, 1.4), [$x(t)$], anchor: "south", padding: 0.12)',
      '',
      '  let pts = range(0, 181).map(i => {',
      '    let t = i * 6.0 / 180.0',
      '    (t, calc.exp(-0.32 * t) * calc.cos(2 * calc.pi * t / 2.0))',
      '  })',
      '  line(..pts, stroke: 1.3pt + rgb("#0b5394"))',
      '',
      '  let env = range(0, 91).map(i => {',
      '    let t = i * 6.0 / 90.0',
      '    (t, calc.exp(-0.32 * t))',
      '  })',
      '  line(..env, stroke: (paint: rgb("#b45309"), thickness: 0.7pt, dash: "dashed"))',
      '})',
      '',
    ].join('\n'),
  },
  {
    id: 'cetz-optics-lens',
    labelRu: 'CeTZ: Ход лучей в тонкой линзе',
    shortHintRu: 'Оптическая ось, фокусы F, предмет и действительное изображение',
    category: 'cetz-physics',
    categoryRu: 'CeTZ Физика',
    suggestedFilename: 'thin_lens_cetz.typ',
    usesCetz: true,
    source: [
      `#import "@preview/cetz:${TYPST_CETZ_VERSION}"`,
      '#set page(width: auto, height: auto, margin: 10pt)',
      '',
      '#cetz.canvas(length: 1cm, {',
      '  import cetz.draw: *',
      '  let f = 2.0',
      '  let do = 3.6',
      '  let ho = 1.4',
      '  let di = 1 / (1 / f - 1 / do)',
      '  let hi = -ho * di / do',
      '',
      '  // Оптическая ось и линза',
      '  line((-4.8, 0), (5.5, 0), stroke: (paint: gray, thickness: 0.7pt, dash: "dashed"))',
      '  line((0, -2.2), (0, 2.2), stroke: 1.4pt + rgb("#1d4ed8"), mark: (start: ">", end: ">", fill: rgb("#1d4ed8")))',
      '  for x in (-2 * f, -f, f, 2 * f) {',
      '    circle((x, 0), radius: 0.06, fill: black, stroke: none)',
      '  }',
      '  content((-f, -0.35), [$F$])',
      '  content((f, -0.35), [$F$])',
      '  content((-2 * f, -0.35), [$2F$])',
      '  content((2 * f, -0.35), [$2F$])',
      '',
      '  // Предмет и изображение',
      '  line((-do, 0), (-do, ho), stroke: 1.3pt + rgb("#047857"), mark: (end: ">", fill: rgb("#047857")))',
      '  line((di, 0), (di, hi), stroke: 1.3pt + rgb("#b91c1c"), mark: (end: ">", fill: rgb("#b91c1c")))',
      '  content((-do, ho + 0.35), [$A$])',
      '  content((di, hi - 0.35), [$A\'$])',
      '',
      '  // Главные лучи',
      '  line((-do, ho), (0, ho), (di, hi), stroke: 0.9pt + rgb("#dc2626"))',
      '  line((-do, ho), (di, hi), stroke: 0.9pt + rgb("#d97706"))',
      '})',
      '',
    ].join('\n'),
  },
  {
    id: 'cetz-vector-field',
    labelRu: 'CeTZ: 2D векторное поле и эквипотенциали',
    shortHintRu: 'Радиальные стрелки поля заряда и концентрические окружности',
    category: 'cetz-physics',
    categoryRu: 'CeTZ Физика',
    suggestedFilename: 'vector_field_cetz.typ',
    usesCetz: true,
    source: [
      `#import "@preview/cetz:${TYPST_CETZ_VERSION}"`,
      '#set page(width: auto, height: auto, margin: 10pt)',
      '',
      '#cetz.canvas(length: 0.95cm, {',
      '  import cetz.draw: *',
      '  for r in (0.9, 1.6, 2.3) {',
      '    circle((0, 0), radius: r, stroke: (paint: rgb("#93c5fd"), thickness: 0.6pt, dash: "dotted"))',
      '  }',
      '  for ix in range(-2, 3) {',
      '    for iy in range(-2, 3) {',
      '      if ix == 0 and iy == 0 { continue }',
      '      let x = ix * 1.0',
      '      let y = iy * 1.0',
      '      let norm = calc.sqrt(x * x + y * y)',
      '      let len = calc.min(0.45, 0.55 / norm)',
      '      let dx = len * x / norm',
      '      let dy = len * y / norm',
      '      line((x, y), (x + dx, y + dy), stroke: 0.8pt + rgb("#1e3a8a"), mark: (end: ">", length: 0.14, width: 0.1, fill: rgb("#1e3a8a")))',
      '    }',
      '  }',
      '  circle((0, 0), radius: 0.22, fill: rgb("#dc2626"), stroke: 0.6pt)',
      '  content((0, 0), text(fill: white, weight: "bold", size: 9pt)[$+$])',
      '})',
      '',
    ].join('\n'),
  },
  {
    id: 'cetz-geometry-triangle',
    labelRu: 'CeTZ: Треугольник, высота и описанная окружность',
    shortHintRu: 'Базовая геометрия CeTZ с заливкой, прямым углом и подписями вершин',
    category: 'cetz-geometry',
    categoryRu: 'CeTZ Геометрия',
    suggestedFilename: 'triangle_cetz.typ',
    usesCetz: true,
    source: [
      `#import "@preview/cetz:${TYPST_CETZ_VERSION}"`,
      '#set page(width: auto, height: auto, margin: 10pt)',
      '',
      '#cetz.canvas(length: 1.0cm, {',
      '  import cetz.draw: *',
      '  let A = (0, 0)',
      '  let B = (4, 0)',
      '  let C = (1.5, 2.4)',
      '  let H = (1.5, 0)',
      '',
      '  circle((2.0, 0.41875), radius: 2.0434, stroke: (paint: rgb("#9ca3af"), thickness: 0.7pt, dash: "dashed"))',
      '  line(A, B, C, close: true, fill: rgb("#dbeafe"), stroke: 1.2pt + rgb("#1d4ed8"))',
      '  line(C, H, stroke: 0.9pt + rgb("#dc2626"))',
      '  rect((1.5, 0), (1.75, 0.25), stroke: 0.6pt + rgb("#dc2626"))',
      '',
      '  for (pt, lbl, anc) in ((A, $A$, "north-east"), (B, $B$, "north-west"), (C, $C$, "south"), (H, $H$, "north")) {',
      '    circle(pt, radius: 0.06, fill: black, stroke: none)',
      '    content(pt, lbl, anchor: anc, padding: 0.14)',
      '  }',
      '})',
      '',
    ].join('\n'),
  },
  {
    id: 'typst-math-cyrillic',
    labelRu: 'Typst: Кириллица и уравнения Максвелла',
    shortHintRu: 'Чистый Typst без @preview/cetz — работает мгновенно и оффлайн',
    category: 'pure-typst',
    categoryRu: 'Чистый Typst',
    suggestedFilename: 'maxwell_cyrillic.typ',
    usesCetz: false,
    source: [
      '#set page(width: auto, height: auto, margin: 14pt)',
      '#set text(lang: "ru", size: 11pt)',
      '',
      '#box(stroke: 0.8pt + rgb("#1d4ed8"), fill: rgb("#eff6ff"), radius: 5pt, inset: 12pt)[',
      '  *Уравнения Максвелла в вакууме:*',
      '  $',
      '    nabla dot bold(E) &= rho / epsilon_0, &',
      '    nabla times bold(E) &= -(partial bold(B)) / (partial t), \\',
      '    nabla dot bold(B) &= 0, &',
      '    nabla times bold(B) &= mu_0 bold(J) + mu_0 epsilon_0 (partial bold(E)) / (partial t).',
      '  $',
      ']',
      '',
    ].join('\n'),
  },
  {
    id: 'typst-block-scheme',
    labelRu: 'Typst: Структурная блок-схема САУ',
    shortHintRu: 'Чистый Typst (grid/box/stack) — без внешних пакетов',
    category: 'pure-typst',
    categoryRu: 'Чистый Typst',
    suggestedFilename: 'block_scheme.typ',
    usesCetz: false,
    source: [
      '#set page(width: auto, height: auto, margin: 14pt)',
      '#set text(lang: "ru", size: 10pt)',
      '',
      '#let blk(body, fill: rgb("#f1f5f9"), stroke: rgb("#334155")) = box(',
      '  fill: fill, stroke: 0.8pt + stroke, radius: 4pt, inset: (x: 10pt, y: 7pt), body',
      ')',
      '',
      '#stack(dir: ltr, spacing: 8pt,',
      '  align(horizon)[$u(t)$],',
      '  align(horizon)[$-->$],',
      '  blk(fill: rgb("#dbeafe"), stroke: rgb("#1d4ed8"))[Регулятор $W_p(s)$],',
      '  align(horizon)[$-->$],',
      '  blk(fill: rgb("#dcfce7"), stroke: rgb("#15803d"))[Объект $W_o(s)$],',
      '  align(horizon)[$-->$],',
      '  align(horizon)[$y(t)$],',
      ')',
      '',
    ].join('\n'),
  },
];

export interface TypstF1Entry {
  id: string;
  token: string;
  categoryRu: string;
  syntax: string;
  effectRu: string;
  paramsRu: string;
  defaultValue: string;
  limitationsRu: string;
  manualLocatorRu: string;
  example: string;
}

export const TYPST_F1_CATALOG: ReadonlyArray<TypstF1Entry> = [
  {
    id: 'page-auto',
    token: '#set page',
    categoryRu: 'Компоновка',
    syntax: '#set page(width: auto, height: auto, margin: 10pt)',
    effectRu: 'Подгоняет размер страницы PDF ровно под размер рисунка/формулы.',
    paramsRu: 'width, height (length | auto), margin (length | dict), fill (color).',
    defaultValue: 'width: 210mm, height: 297mm (A4)',
    limitationsRu: 'Для многостраничных отчётов используйте явный формат страницы.',
    manualLocatorRu: 'Typst 0.15 · Reference / Layout / Page',
    example: '#set page(width: auto, height: auto, margin: 8pt)',
  },
  {
    id: 'cetz-canvas',
    token: 'cetz.canvas',
    categoryRu: 'CeTZ',
    syntax: '#cetz.canvas(length: 1cm, { import cetz.draw: *; ... })',
    effectRu: 'Создаёт векторный холст CeTZ в стиле TikZ.',
    paramsRu: 'length (масштаб единицы, default 1cm), background, padding, debug.',
    defaultValue: 'length: 1cm',
    limitationsRu: 'Требует локального пакета @preview/cetz (без автоскачивания в оффлайне).',
    manualLocatorRu: 'CeTZ 0.5.3 · API / canvas',
    example: '#cetz.canvas(length: 1cm, {\n  import cetz.draw: *\n  circle((0, 0), radius: 1)\n})',
  },
  {
    id: 'cetz-line',
    token: 'line',
    categoryRu: 'CeTZ',
    syntax: 'line(a, b, .., close: false, stroke: ..., fill: ..., mark: ...)',
    effectRu: 'Строит ломаную или замкнутый многоугольник с поддержкой стрелок.',
    paramsRu: 'координаты (x, y) | (x, y, z), close (bool), stroke, fill, mark: (end: ">").',
    defaultValue: 'close: false',
    limitationsRu: 'При передаче массива точек используйте распаковку `line(..pts)`.',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / line',
    example: 'line((0, 0), (3, 1), stroke: 1pt + blue, mark: (end: ">"))',
  },
  {
    id: 'cetz-circle',
    token: 'circle',
    categoryRu: 'CeTZ',
    syntax: 'circle(center, radius: 1, stroke: ..., fill: ...)',
    effectRu: 'Рисует окружность или эллипс (если radius: (rx, ry)).',
    paramsRu: 'center (coord), radius (number | (rx, ry)), name (anchor label).',
    defaultValue: 'radius: 1',
    limitationsRu: 'Отрицательные радиусы недопустимы.',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / circle',
    example: 'circle((0, 0), radius: (1.5, 0.8), stroke: 0.8pt + red)',
  },
  {
    id: 'cetz-rect',
    token: 'rect',
    categoryRu: 'CeTZ',
    syntax: 'rect(a, b, radius: 0, stroke: ..., fill: ...)',
    effectRu: 'Строит прямоугольник по двум противоположным углам.',
    paramsRu: 'a, b (coord), radius (скругление углов), stroke, fill, name.',
    defaultValue: 'radius: 0',
    limitationsRu: 'Углы задаются в текущих единицах `length` холста.',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / rect',
    example: 'rect((0, 0), (2, 1), radius: 0.15, fill: luma(240))',
  },
  {
    id: 'cetz-arc',
    token: 'arc',
    categoryRu: 'CeTZ',
    syntax: 'arc(position, start: 0deg, stop: 90deg, radius: 1)',
    effectRu: 'Строит дугу окружности или эллипса с углами Typst.',
    paramsRu: 'start, stop, delta (angle), radius (number | pair), mode: "OPEN"|"CLOSE"|"PIE".',
    defaultValue: 'mode: "OPEN", radius: 1',
    limitationsRu: 'Углы требуют явной единицы `deg` или `rad`.',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / arc',
    example: 'arc((0, 0), start: 0deg, stop: 60deg, radius: 0.8, mark: (end: ">"))',
  },
  {
    id: 'cetz-grid',
    token: 'grid',
    categoryRu: 'CeTZ',
    syntax: 'grid(from, to, step: 1, stroke: 0.3pt + gray)',
    effectRu: 'Рисует прямоугольную координатную сетку.',
    paramsRu: 'from, to (coord), step (number | pair), stroke.',
    defaultValue: 'step: 1',
    limitationsRu: 'Очень малый `step` на большом диапазоне увеличивает размер PDF.',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / grid',
    example: 'grid((-2, -2), (2, 2), step: 0.5, stroke: 0.3pt + luma(220))',
  },
  {
    id: 'cetz-content',
    token: 'content',
    categoryRu: 'CeTZ',
    syntax: 'content(pos, [Текст $x^2$], anchor: "south", padding: 0.1)',
    effectRu: 'Размещает разметку Typst и математические формулы в точке холста.',
    paramsRu: 'pos (coord), body (content), anchor ("center"|"north"|"south"|"east"|"west"), padding.',
    defaultValue: 'anchor: "center"',
    limitationsRu: 'Внутри math-режима `$...$` используйте `calc.pi` вне формулы, `pi` внутри.',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / content',
    example: 'content((1, 1), [$f(x) = e^(-x)$], anchor: "west", padding: 0.12)',
  },
  {
    id: 'cetz-bezier',
    token: 'bezier',
    categoryRu: 'CeTZ',
    syntax: 'bezier(start, end, ctrl1, ctrl2, stroke: ...)',
    effectRu: 'Строит квадратичную или кубическую кривую Безье.',
    paramsRu: 'start, end, ctrl1, [ctrl2] (coord), stroke, fill, mark.',
    defaultValue: 'UNKNOWN',
    limitationsRu: 'Обратите внимание на порядок аргументов: сначала `start, end`, затем контрольные точки!',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / bezier',
    example: 'bezier((0, 0), (3, 0), (1, 2), (2, -1), stroke: 1pt + purple)',
  },
  {
    id: 'cetz-group',
    token: 'group',
    categoryRu: 'CeTZ',
    syntax: 'group(name: "g", { translate((1, 0)); ... })',
    effectRu: 'Изолирует локальные трансформации и стили, как TikZ `scope`.',
    paramsRu: 'name (string), anchor, body (draw commands).',
    defaultValue: 'name: none',
    limitationsRu: 'Изменения стилей внутри `group` не протекают наружу.',
    manualLocatorRu: 'CeTZ 0.5.3 · Draw / group',
    example: 'group({ translate((2, 0)); rotate(30deg); rect((0, 0), (1, 1)) })',
  },
  {
    id: 'typst-import',
    token: '#import',
    categoryRu: 'Модули',
    syntax: '#import "helper.typ": *',
    effectRu: 'Импортирует функции/переменные из локального файла или пакета @preview.',
    paramsRu: 'путь в кавычках или `@preview/pkg:ver`, список имён или `*`.',
    defaultValue: 'UNKNOWN',
    limitationsRu: 'Ограничено `--root` (выход через `../` блокируется компилятором Typst).',
    manualLocatorRu: 'Typst 0.15 · Reference / Scripting / Modules',
    example: '#import "helper.typ": *',
  },
  {
    id: 'typst-math',
    token: 'calc',
    categoryRu: 'Математика',
    syntax: 'calc.sin(x), calc.cos(x), calc.exp(x), calc.sqrt(x)',
    effectRu: 'Вычисление элементарных функций в скриптах Typst и циклах CeTZ.',
    paramsRu: 'аргументы angle или float (тригонометрия принимает радианы `float` или `angle`).',
    defaultValue: 'UNKNOWN',
    limitationsRu: 'Целочисленное деление `1 / 2` в Typst возвращает float `0.5`.',
    manualLocatorRu: 'Typst 0.15 · Reference / Foundations / Calc',
    example: 'let y = calc.exp(-0.2 * t) * calc.sin(t)',
  },
];

export function resolveTypstF1AtCursor(source: string, caretOffset: number): TypstF1Entry | null {
  if (!source) return null;
  const clamped = Math.max(0, Math.min(source.length, caretOffset));
  let start = clamped;
  while (start > 0 && /[A-Za-z0-9_.#-]/u.test(source[start - 1])) start--;
  let end = clamped;
  while (end < source.length && /[A-Za-z0-9_.#-]/u.test(source[end])) end++;
  const raw = source.slice(start, end).trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  return (
    TYPST_F1_CATALOG.find((e) => e.token.toLowerCase() === lower) ??
    TYPST_F1_CATALOG.find((e) => e.token.replace(/^#/, '').toLowerCase() === lower.replace(/^#/, '')) ??
    TYPST_F1_CATALOG.find((e) => lower.startsWith(e.token.toLowerCase())) ??
    null
  );
}

export type TypstDependencyKind = 'import' | 'include' | 'image' | 'read';

export interface TypstDependencyRef {
  rawTarget: string;
  resolvedPath: string;
  kind: TypstDependencyKind;
  isPackage: boolean;
  isRelativeSafe: boolean;
  line: number;
}

function tailOfChunks(chunks: readonly string[], maxChars: number): string {
  let acc = '';
  for (let idx = chunks.length - 1; idx >= 0 && acc.length < maxChars; idx--) {
    acc = chunks[idx] + acc;
  }
  return acc.length > maxChars ? acc.slice(acc.length - maxChars) : acc;
}

function stripTypstCommentsAndStrings(source: string): string {
  // Typst supports `//` line comments and nested `/* ... */` block comments.
  const out: string[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      out.push('  ');
      i += 2;
      while (i < n && source[i] !== '\n') {
        out.push(source[i] === '\r' ? '\r' : ' ');
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      let depth = 1;
      out.push('  ');
      i += 2;
      while (i < n && depth > 0) {
        if (source[i] === '/' && source[i + 1] === '*') {
          depth++;
          out.push('  ');
          i += 2;
          continue;
        }
        if (source[i] === '*' && source[i + 1] === '/') {
          depth--;
          out.push('  ');
          i += 2;
          continue;
        }
        out.push(source[i] === '\n' || source[i] === '\r' ? source[i] : ' ');
        i++;
      }
      continue;
    }
    if (ch === '"') {
      const start = i;
      i++;
      while (i < n) {
        if (source[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (source[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      const rawLit = source.slice(start, i);
      const tail = tailOfChunks(out, 64);
      const isDirectiveArg =
        /(?:^|[\n;{}])[ \t]*#?(?:import|include)[ \t]+$/.test(tail) ||
        /(?:^|[^A-Za-z0-9_-])#?(?:image|read)\s*\(\s*$/.test(tail);
      if (isDirectiveArg) {
        out.push(rawLit);
      } else {
        out.push(rawLit.replace(/[^\r\n]/g, ' '));
      }
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

function isRelativeTypstPathSafe(normalized: string): boolean {
  if (!normalized || normalized.includes('\0')) return false;
  if (normalized.startsWith('/') || normalized.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(normalized)) return false;
  const parts = normalized.split('/');
  if (parts.some((seg) => seg === '..')) return false;
  return true;
}

/**
 * O(N) comment- and string-aware scanner for Typst `#import`/`#include`/`#image`/`#read`
 * references with exact 1-based line numbers and `@preview`/`@local` classification.
 */
export function scanTypstDependencies(source: string): TypstDependencyRef[] {
  const cleaned = stripTypstCommentsAndStrings(source);
  const results: TypstDependencyRef[] = [];
  const seen = new Set<string>();

  const patterns: Array<{ kind: TypstDependencyKind; re: RegExp }> = [
    { kind: 'import', re: /(^|[\n;{}])[ \t]*#?import\s+"([^"\r\n]+)"/g },
    { kind: 'include', re: /(^|[\n;{}])[ \t]*#?include\s+"([^"\r\n]+)"/g },
    { kind: 'image', re: /(^|[^A-Za-z0-9_-])#?image\s*\(\s*"([^"\r\n]+)"/g },
    { kind: 'read', re: /(^|[^A-Za-z0-9_-])#?read\s*\(\s*"([^"\r\n]+)"/g },
  ];

  for (const { kind, re } of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(cleaned)) !== null) {
      const rawTarget = (match[2] ?? '').trim();
      if (!rawTarget) continue;
      const directiveStart = match.index + (match[1] ?? '').length;
      let line = 1;
      for (let k = 0; k < directiveStart; k++) {
        if (cleaned[k] === '\n') line++;
      }

      const isPackage = rawTarget.startsWith('@');
      const resolvedPath = isPackage
        ? rawTarget
        : rawTarget
            .replace(/\\\\/g, '/')
            .replace(/\\/g, '/')
            .replace(/^(?:\.\/)+/, '');
      const isRelativeSafe = isPackage ? true : isRelativeTypstPathSafe(resolvedPath);
      const dedupKey = `${kind}:${resolvedPath}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      results.push({
        rawTarget,
        resolvedPath,
        kind,
        isPackage,
        isRelativeSafe,
        line,
      });
    }
  }
  results.sort((a, b) => a.line - b.line);
  return results;
}

export function collectLocalTypstDependencyPaths(
  deps: readonly TypstDependencyRef[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const dep of deps) {
    if (dep.isPackage) continue;
    if (seen.has(dep.resolvedPath)) continue;
    seen.add(dep.resolvedPath);
    out.push(dep.resolvedPath);
  }
  return out;
}

export interface TypstExportCheck {
  allowed: boolean;
  reasonRu: string;
  currentSourceSha256: string;
}

export function canExportCurrentTypstPdf(
  pdfBase64: string | null | undefined,
  builtSourceSha256: string | null | undefined,
  currentSource: string,
  staleDependencyReasonRu?: string | null
): TypstExportCheck {
  const currentSourceSha256 = computeSourceDigest(currentSource);
  if (!pdfBase64 || !pdfBase64.trim()) {
    return {
      allowed: false,
      reasonRu: 'Нет актуального PDF: сначала соберите .typ (Ctrl+Enter).',
      currentSourceSha256,
    };
  }
  if (!builtSourceSha256 || builtSourceSha256 !== currentSourceSha256) {
    return {
      allowed: false,
      reasonRu: 'PDF устарел: исходник .typ изменился после последней сборки.',
      currentSourceSha256,
    };
  }
  if (staleDependencyReasonRu && staleDependencyReasonRu.trim()) {
    return {
      allowed: false,
      reasonRu: staleDependencyReasonRu.trim(),
      currentSourceSha256,
    };
  }
  return {
    allowed: true,
    reasonRu: 'Экспорт актуального PDF (SHA-256 совпадает).',
    currentSourceSha256,
  };
}

export interface TypstHistoryEntry {
  textLf: string;
  caretOffset: number;
  labelRu: string;
  timestampMs: number;
}

export interface TypstHistoryStack {
  entries: TypstHistoryEntry[];
  index: number;
  maxEntries: number;
}

export function createTypstHistory(initialTextLf: string, labelRu = 'Начальное состояние'): TypstHistoryStack {
  return {
    entries: [{ textLf: initialTextLf, caretOffset: 0, labelRu, timestampMs: 0 }],
    index: 0,
    maxEntries: 80,
  };
}

export function pushTypstHistory(
  stack: TypstHistoryStack,
  textLf: string,
  caretOffset: number,
  labelRu: string,
  nowMs = Date.now(),
  coalesce = false
): TypstHistoryStack {
  const current = stack.entries[stack.index];
  if (current && current.textLf === textLf) return stack;
  if (coalesce && current && nowMs - current.timestampMs <= 600 && stack.index > 0) {
    const updated = stack.entries.slice(0, stack.index + 1);
    updated[stack.index] = { textLf, caretOffset, labelRu, timestampMs: nowMs };
    return { ...stack, entries: updated };
  }
  const truncated = stack.entries.slice(0, stack.index + 1);
  truncated.push({ textLf, caretOffset, labelRu, timestampMs: nowMs });
  const overflow = Math.max(0, truncated.length - stack.maxEntries);
  const nextEntries = overflow > 0 ? truncated.slice(overflow) : truncated;
  return { ...stack, entries: nextEntries, index: nextEntries.length - 1 };
}

export function canUndoTypstHistory(stack: TypstHistoryStack): boolean {
  return stack.index > 0;
}

export function canRedoTypstHistory(stack: TypstHistoryStack): boolean {
  return stack.index < stack.entries.length - 1;
}

export function undoTypstHistory(
  stack: TypstHistoryStack
): { stack: TypstHistoryStack; entry: TypstHistoryEntry } | null {
  if (!canUndoTypstHistory(stack)) return null;
  const nextIdx = stack.index - 1;
  return { stack: { ...stack, index: nextIdx }, entry: stack.entries[nextIdx] };
}

export function redoTypstHistory(
  stack: TypstHistoryStack
): { stack: TypstHistoryStack; entry: TypstHistoryEntry } | null {
  if (!canRedoTypstHistory(stack)) return null;
  const nextIdx = stack.index + 1;
  return { stack: { ...stack, index: nextIdx }, entry: stack.entries[nextIdx] };
}

export function restoreTypstLineEnding(rawTextareaValue: string, lineEnding: 'LF' | 'CRLF'): string {
  const lf = rawTextareaValue.replace(/\r\n/g, '\n');
  return lineEnding === 'CRLF' ? lf.replace(/\n/g, '\r\n') : lf;
}

export function parseTypstColumnFromMessage(message: string): number | null {
  const match = /^\s*колонка\s+(\d+)\s*:/iu.exec(message);
  if (!match) return null;
  const col = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(col) && col >= 1 ? col : null;
}

export function lineColumnToOffset(source: string, line1: number, column1 = 1): number {
  const safeLine = Math.max(1, Math.floor(line1));
  const safeCol = Math.max(1, Math.floor(column1));
  let currentLine = 1;
  let lineStart = 0;
  while (currentLine < safeLine) {
    const nl = source.indexOf('\n', lineStart);
    if (nl === -1) return source.length;
    lineStart = nl + 1;
    currentLine++;
  }
  const nextNl = source.indexOf('\n', lineStart);
  const rawEnd = nextNl === -1 ? source.length : nextNl;
  const lineEnd = rawEnd > lineStart && source[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
  return Math.min(lineEnd, lineStart + (safeCol - 1));
}

export function toggleTypstLineComments(
  textLf: string,
  selStart: number,
  selEnd: number
): { textLf: string; selStart: number; selEnd: number } {
  const start = Math.max(0, Math.min(textLf.length, selStart));
  let end = Math.max(start, Math.min(textLf.length, selEnd));
  if (end > start && textLf[end - 1] === '\n') end -= 1;

  const blockStart = textLf.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const nextNl = textLf.indexOf('\n', end);
  const blockEnd = nextNl === -1 ? textLf.length : nextNl;

  const lines = textLf.slice(blockStart, blockEnd).split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const shouldUncomment = nonEmpty.length > 0 && nonEmpty.every((l) => /^[ \t]*\/\//.test(l));

  const updated = lines.map((line) => {
    if (shouldUncomment) {
      return line.replace(/^([ \t]*)\/\/ ?/, '$1');
    }
    return line.length === 0 ? '// ' : `// ${line}`;
  });
  const replacement = updated.join('\n');
  const nextText = textLf.slice(0, blockStart) + replacement + textLf.slice(blockEnd);
  return {
    textLf: nextText,
    selStart: blockStart,
    selEnd: blockStart + replacement.length,
  };
}

function normalizeComparableTypstPath(raw: string): string {
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.');
  const resolved: string[] = [];
  for (const seg of parts) {
    if (seg === '..') {
      if (resolved.length > 0) resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  const hasRootSlash = raw.replace(/\\/g, '/').startsWith('/');
  return `${hasRootSlash ? '/' : ''}${resolved.join('/')}`;
}

export function isDiagnosticForActiveTypstBuffer(
  diagFile: string | null | undefined,
  activeSourcePath: string | null
): boolean {
  if (!diagFile || !diagFile.trim()) return true;
  const trimmedDiag = diagFile.trim();
  const diagSlash = trimmedDiag.replace(/\\/g, '/');
  const diagBase = diagSlash.split('/').pop() ?? '';
  if (!diagBase || diagBase === '<stdin>') return true;
  if (!activeSourcePath || !activeSourcePath.trim()) {
    return false;
  }
  const activeSlash = activeSourcePath.trim().replace(/\\/g, '/');
  const activeBase = activeSlash.split('/').pop() ?? '';
  const diagHasDir = diagSlash.includes('/');
  if (!diagHasDir) {
    return diagBase.toLowerCase() === activeBase.toLowerCase();
  }
  const activeDir = activeSlash.slice(0, Math.max(0, activeSlash.lastIndexOf('/')));
  const isAbsDiag = diagSlash.startsWith('/') || /^[A-Za-z]:\//.test(diagSlash);
  const fullDiag = isAbsDiag
    ? normalizeComparableTypstPath(diagSlash)
    : normalizeComparableTypstPath(`${activeDir}/${diagSlash}`);
  const fullActive = normalizeComparableTypstPath(activeSlash);
  return fullDiag.toLowerCase() === fullActive.toLowerCase();
}

export function formatPhysicalTypstPdfDimensionsRu(
  widthPt: number,
  heightPt: number
): string | null {
  if (!Number.isFinite(widthPt) || !Number.isFinite(heightPt) || !(widthPt > 0 && heightPt > 0)) {
    return null;
  }
  const mmPerPt = 25.4 / 72;
  return `${widthPt.toFixed(1)} × ${heightPt.toFixed(1)} pt (${(widthPt * mmPerPt).toFixed(1)} × ${(heightPt * mmPerPt).toFixed(1)} мм)`;
}
