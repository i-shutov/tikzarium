/**
 * Scoped Asymptote `ME-L3` catalog (Russian F1), comment/string-aware lexical
 * literal scanner, revision-checked literal patcher, and deterministic bounded
 * Undo/Redo history stack (`v1.1.0` / `ST-SCI`).
 *
 * Verified defaults are taken directly from `asy -h` / `plain.asy` on
 * Asymptote 2.87 (`shiny239` audit); unknown/context-dependent defaults are
 * marked explicitly as `UNKNOWN`.
 */

import { computeSourceDigest } from './sourceDigest';
import {
  applyCheckedSourcePatch,
  detectDocumentLineEnding,
  type CheckedSourcePatchResult,
} from './sourcePatchEngine';

export type AsymptoteF1CategoryRu =
  | 'Геометрия 2D'
  | 'Графики (graph)'
  | '3D (three)'
  | 'Настройки и TeX';

export interface AsymptoteF1Entry {
  id: string;
  token: string;
  aliases: string[];
  categoryRu: AsymptoteF1CategoryRu;
  syntax: string;
  paramsAndUnitsRu: string;
  allowedValuesRu: string;
  verifiedDefault: string;
  editorPreset: string;
  effectRu: string;
  limitationsRu: string;
  example: string;
  dependenciesRu: string;
  engineVersion: 'Asymptote 2.87';
  manualSectionRu: string;
}

export const ASYMPTOTE_F1_CATALOG: ReadonlyArray<AsymptoteF1Entry> = [
  {
    id: 'size',
    token: 'size',
    aliases: ['IgnoreAspect', 'KeepAspect'],
    categoryRu: 'Геометрия 2D',
    syntax: 'size(real x, real y=x, bool keepAspect=true)',
    paramsAndUnitsRu:
      'x, y — желаемые ширина и высота готового рисунка (единицы bp, cm, mm, pt); keepAspect — сохранять пропорции (true / KeepAspect или false / IgnoreAspect).',
    allowedValuesRu: 'Положительные размеры с единицей bp/cm/mm/pt; логические константы KeepAspect (true) и IgnoreAspect (false).',
    verifiedDefault: '0 / unconstrained (keepAspect=true)',
    editorPreset: 'size(7cm, 4.5cm, IgnoreAspect);',
    effectRu: 'Масштабирует итоговую картинку currentpicture к заданным физическим размерам при экспорте PDF.',
    limitationsRu: 'Выражения вида size(2*w) или size(w*cm) не редактируются визуально (режим OPAQUE — правка в исходнике).',
    example: 'size(7cm, 4.5cm, IgnoreAspect);',
    dependenciesRu: 'Встроено (модуль plain)',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 3: Drawing commands / size',
  },
  {
    id: 'draw',
    token: 'draw',
    aliases: [],
    categoryRu: 'Геометрия 2D',
    syntax: 'draw(picture pic=currentpicture, Label L="", path g, align align=NoAlign, pen p=currentpen, arrowbar arrow=None, ...)',
    paramsAndUnitsRu:
      'pic — целевой холст; L — необязательная подпись; g — контур/кривая path (в модуле three также draw(surface s, ...)); p — перо (цвет + толщина в pt/bp); arrow — стрелка.',
    allowedValuesRu: 'Корректный path (или surface при import three;), pen, arrowbar.',
    verifiedDefault: 'p=currentpen, arrow=None',
    editorPreset: 'draw(A--B, deepblue + 1pt, Arrow);',
    effectRu: 'Отрисовывает кривую, отрезок, границу области или 3D-поверхность на currentpicture.',
    limitationsRu: 'Перегрузка draw(surface s, ...) доступна только после import three;.',
    example: 'draw((0,0)--(3,1.5), blue + 1pt, Arrow);',
    dependenciesRu: 'Встроено (модуль plain); surface — import three;',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 3: draw',
  },
  {
    id: 'filldraw',
    token: 'filldraw',
    aliases: ['cycle'],
    categoryRu: 'Геометрия 2D',
    syntax: 'filldraw(path g, pen fillpen=currentpen, pen drawpen=currentpen)',
    paramsAndUnitsRu: 'g — замкнутый контур (завершается --cycle); fillpen — перо заливки; drawpen — перо обводки.',
    allowedValuesRu: 'Циклический path (с --cycle), допустимые объекты pen.',
    verifiedDefault: 'fillpen=currentpen, drawpen=currentpen',
    editorPreset: 'filldraw(tri, paleblue, deepblue + 1pt);',
    effectRu: 'Заливает внутренность замкнутого контура fillpen и обводит границу drawpen.',
    limitationsRu: 'Незамкнутый путь без --cycle не образует корректную замкнутую заливку.',
    example: 'path tri = (0,0)--(3,0)--(1.1,2.2)--cycle;\nfilldraw(tri, paleblue, deepblue + 1pt);',
    dependenciesRu: 'Встроено (модуль plain)',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 3: filldraw',
  },
  {
    id: 'label',
    token: 'label',
    aliases: ['Label'],
    categoryRu: 'Геометрия 2D',
    syntax: 'label(Label L, pair position, align align=NoAlign, pen p=currentpen)',
    paramsAndUnitsRu: 'L — текст или формула LaTeX; position — координаты (x, y); align — направление смещения (N, S, E, W, NE, SW и др.); p — цвет/перо текста.',
    allowedValuesRu: 'Строка/Label, pair, align, pen.',
    verifiedDefault: 'align=NoAlign, p=currentpen',
    editorPreset: 'label("Точка $A(\\alpha)$", A, SW);',
    effectRu: 'Размещает текстовую или математическую подпись относительно заданной точки.',
    limitationsRu: 'Для формул LaTeX ($...$) и кириллицы через fontspec требуется -tex xelatex или -tex lualatex; при -tex none TeX-разметка не компилируется.',
    example: 'label("Точка $A(\\alpha)$", (0, 0), SW);',
    dependenciesRu: 'Встроено; формулы и кириллица — -tex xelatex / -tex lualatex',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 3: label',
  },
  {
    id: 'dot',
    token: 'dot',
    aliases: [],
    categoryRu: 'Геометрия 2D',
    syntax: 'dot(pair z, pen p=currentpen)',
    paramsAndUnitsRu: 'z — координаты точки (x, y); p — перо (цвет/толщина, определяющая диаметр точки).',
    allowedValuesRu: 'pair (или path/массив пар в перегрузках), pen.',
    verifiedDefault: 'p=currentpen',
    editorPreset: 'dot(A, red);',
    effectRu: 'Рисует закрашенный маркер точки в заданных координатах.',
    limitationsRu: 'Не заменяет явный размер узла в единицах TikZ без настройки dotfactor.',
    example: 'dot((1.35, 0.75), darkred);',
    dependenciesRu: 'Встроено (модуль plain)',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 3: dot',
  },
  {
    id: 'import-graph',
    token: 'graph',
    aliases: ['import graph'],
    categoryRu: 'Графики (graph)',
    syntax: 'graph(real f(real), real a, real b, int n=ngraph, ...)',
    paramsAndUnitsRu: 'f — функция одной переменной; a, b — границы интервала; n — число точек дискретизации (целое).',
    allowedValuesRu: 'a, b — вещественные числа; n — целое число (редактор ME-L3 допускает 2..5000).',
    verifiedDefault: 'UNKNOWN (ngraph в модуле graph)',
    editorPreset: 'n=180',
    effectRu: 'Строит кусочно-гладкий path графика функции f(x) на отрезке [a, b].',
    limitationsRu: 'Слишком малое n огрубляет осциллирующие кривые; очень большое n замедляет сборку.',
    example: 'import graph;\nreal f(real x) { return exp(-0.3 * x) * sin(2 * pi * x); }\ndraw(graph(f, 0, 3, n=180), blue + 1.1pt);',
    dependenciesRu: 'import graph;',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 8.15: graph',
  },
  {
    id: 'xaxis-yaxis',
    token: 'xaxis',
    aliases: ['yaxis'],
    categoryRu: 'Графики (graph)',
    syntax: 'xaxis(Label L="", axis axis=YZero, pen p=currentpen, ticks ticks=NoTicks, ...)',
    paramsAndUnitsRu: 'L — подпись оси; axis — положение оси (YZero, BottomTop, LeftRight и др.); p — перо оси; ticks — деления (NoTicks, LeftTicks, RightTicks и др.).',
    allowedValuesRu: 'Положение оси из модуля graph, pen, ticks, необязательные arrowbar.',
    verifiedDefault: 'axis=YZero, ticks=NoTicks',
    editorPreset: 'xaxis("$t$", BottomTop, LeftTicks);',
    effectRu: 'Добавляет координатную ось x (или y для yaxis) с подписями и делениями.',
    limitationsRu: 'Математические подписи осей требуют выбранного TeX-бэкенда (-tex xelatex или lualatex).',
    example: 'xaxis("$t$", BottomTop, LeftTicks);\nyaxis("$x(t)$", LeftRight, RightTicks);',
    dependenciesRu: 'import graph; + TeX-бэкенд для математических подписей',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 8.15: graph',
  },
  {
    id: 'import-three',
    token: 'three',
    aliases: ['import three', 'unitcube', 'unitsphere'],
    categoryRu: '3D (three)',
    syntax: 'import three; draw(unitcube, blue + 0.7pt); draw(O--1.4*X, red + 1pt, Arrow3);',
    paramsAndUnitsRu: 'Модуль трёхмерной графики: примитивы unitcube, unitsphere, оси X/Y/Z, начало O, трёхмерная стрелка Arrow3.',
    allowedValuesRu: 'Векторный режим settings.render = 0; или растровый OpenGL settings.prc = false; settings.render = 4;.',
    verifiedDefault: 'UNKNOWN (зависит от settings.render и settings.prc)',
    editorPreset: 'settings.render = 0;\nimport three;',
    effectRu: 'Включает 3D-сцену и векторную/растровую проекцию в PDF.',
    limitationsRu: 'Векторный режим settings.render = 0 работает headless без OpenGL. Затенённый растровый режим settings.prc = false; settings.render = 4 требует активный дисплей/OpenGL (или Xvfb + Ghostscript).',
    example: 'settings.render = 0;\nimport three;\nsize(6cm);\ndraw(unitcube, blue + 0.7pt);\ndraw(O--1.4*Z, deepblue + 1pt, Arrow3);',
    dependenciesRu: 'import three; (для render > 0 — OpenGL/freeglut и дисплей + gs)',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 8.26: three',
  },
  {
    id: 'settings-render',
    token: 'settings.render',
    aliases: ['render'],
    categoryRu: 'Настройки и TeX',
    syntax: 'settings.render = <int>;',
    paramsAndUnitsRu: 'Целое число: плотность растрирования OpenGL для 3D в пикселях на 1 bp (тип int).',
    allowedValuesRu: '0 (векторный 3D без OpenGL), -1 (авто), 1..16 (растр OpenGL с суперсэмплингом).',
    verifiedDefault: '-1 (auto; asy -h: -render n ... [-1])',
    editorPreset: 'settings.render = 0;',
    effectRu: 'Управляет способом вывода 3D-сцен: векторная проекция (0) или растровый OpenGL-рендер (> 0).',
    limitationsRu: 'При render > 0 вызывается OpenGL/freeglut, необходим дисплей X11/Wayland/Windows и settings.prc = false для статического PDF. Без DISPLAY asy 2.87 может вернуть код 0 без PDF (ошибка freeglut); TikZarium защищает это проверкой fail-closed.',
    example: 'settings.prc = false;\nsettings.render = 0;',
    dependenciesRu: 'Встроено (структура settings); render > 0 требует OpenGL/freeglut',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 8.26 / Options: -render',
  },
  {
    id: 'settings-prc',
    token: 'settings.prc',
    aliases: ['prc'],
    categoryRu: 'Настройки и TeX',
    syntax: 'settings.prc = <bool>;',
    paramsAndUnitsRu: 'Логический флаг встраивания интерактивной 3D-модели Adobe PRC в PDF (тип bool).',
    allowedValuesRu: 'true, false.',
    verifiedDefault: 'false (asy -h: -prc ... [false])',
    editorPreset: 'settings.prc = false;',
    effectRu: 'Явное settings.prc = false отключает встраивание Adobe PRC, чтобы PDF корректно отображался в Poppler pdftoppm.',
    limitationsRu: 'Интерактивный PRC не поддерживается в Poppler и статическом предпросмотре TikZarium.',
    example: 'settings.prc = false;',
    dependenciesRu: 'Встроено (структура settings)',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Options: -prc',
  },
  {
    id: 'settings-outformat',
    token: 'settings.outformat',
    aliases: ['outformat'],
    categoryRu: 'Настройки и TeX',
    syntax: 'settings.outformat = "<format>";',
    paramsAndUnitsRu: 'Строковое имя формата вывода (тип string).',
    allowedValuesRu: '"pdf", "eps", "svg", "png" (и др., поддерживаемые asy).',
    verifiedDefault: '""',
    editorPreset: 'settings.outformat = "pdf";',
    effectRu: 'Задаёт формат выходного файла по умолчанию внутри скрипта .asy.',
    limitationsRu: 'TikZarium всегда передаёт -f pdf явно в аргументах CLI для авторитетного предпросмотра Poppler и экспорта PDF.',
    example: 'settings.outformat = "pdf";',
    dependenciesRu: 'Встроено (структура settings)',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Options: -outformat',
  },
  {
    id: 'texpreamble',
    token: 'texpreamble',
    aliases: [],
    categoryRu: 'Настройки и TeX',
    syntax: 'texpreamble(string s)',
    paramsAndUnitsRu: 's — фрагмент преамбулы LaTeX (например, подключение fontspec и системного шрифта).',
    allowedValuesRu: 'Строка с допустимыми командами преамбулы XeLaTeX/LuaLaTeX.',
    verifiedDefault: '""',
    editorPreset: 'texpreamble("\\usepackage{fontspec}\\setmainfont{DejaVu Sans}");',
    effectRu: 'Вставляет заданную преамбулу LaTeX при генерации текстовых и математических подписей.',
    limitationsRu: 'Игнорируется при запуске с -tex none. Наличие шрифта зависит от ОС (на Linux обычно DejaVu Sans, на Windows может потребоваться Arial или другой установленный шрифт).',
    example: 'texpreamble("\\usepackage{fontspec}\\setmainfont{DejaVu Sans}");',
    dependenciesRu: '-tex xelatex или -tex lualatex',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 4: LaTeX / texpreamble',
  },
  {
    id: 'arrow',
    token: 'Arrow',
    aliases: ['Arrows', 'EndArrow', 'Arrow3'],
    categoryRu: 'Геометрия 2D',
    syntax: 'draw(path g, arrowbar arrow=Arrow)',
    paramsAndUnitsRu: 'arrowbar — тип наконечника стрелки для 2D (Arrow, Arrows, EndArrow) или 3D (Arrow3 из модуля three).',
    allowedValuesRu: 'None, Arrow, Arrows, EndArrow, Arrow3 (в 3D) и их параметризованные вызовы.',
    verifiedDefault: 'None (в draw); стиль задаётся модулем plain/three',
    editorPreset: 'draw(A--B, deepblue + 1pt, Arrow);',
    effectRu: 'Добавляет наконечники стрелок к концам двумерной или трёхмерной кривой.',
    limitationsRu: 'Arrow3 доступен только после import three;.',
    example: 'draw((0,0)--(3,1.8), deepblue + 1pt, Arrow);',
    dependenciesRu: 'plain (2D); import three; (Arrow3)',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Section 6.4: Arrows',
  },
  {
    id: 'safe-flags',
    token: 'system',
    aliases: ['-safe', '-noglobalread', '-noglobalwrite'],
    categoryRu: 'Настройки и TeX',
    syntax: 'asy -safe -noglobalread -noglobalwrite ...',
    paramsAndUnitsRu: 'Политика CLI: -safe блокирует system(), -noglobalread запрещает чтение вне cwd/sysdir, -noglobalwrite запрещает запись вне cwd/-o.',
    allowedValuesRu: 'Флаги запуска CLI; принудительно выставляются TikZarium при каждом вызове asy.',
    verifiedDefault: 'safe=true, globalwrite=false',
    editorPreset: '-safe -noglobalread -noglobalwrite',
    effectRu: 'Снижает риск побочных эффектов скриптов .asy (блокирует system() и внешние пути записи).',
    limitationsRu: 'НЕ является песочницей ОС! Asymptote — Тьюринг-полный язык: код может потреблять CPU/RAM (ограничивается таймаутом и завершением группы процессов). При -tex xelatex/lualatex запускается внешний TeX; открывайте только доверенные документы.',
    example: 'asy -safe -noglobalread -noglobalwrite -noV -f pdf -tex xelatex ./figure.asy',
    dependenciesRu: 'Встроенные флаги CLI Asymptote 2.87',
    engineVersion: 'Asymptote 2.87',
    manualSectionRu: 'Options: -safe',
  },
];

function isF1TokenChar(ch: string): boolean {
  return /[A-Za-z0-9_.-]/.test(ch);
}

function findCatalogEntry(token: string): AsymptoteF1Entry | null {
  if (!token) return null;
  for (const entry of ASYMPTOTE_F1_CATALOG) {
    if (entry.token === token || entry.aliases.includes(token)) {
      return entry;
    }
  }
  const lower = token.toLowerCase();
  for (const entry of ASYMPTOTE_F1_CATALOG) {
    if (
      entry.token.toLowerCase() === lower ||
      entry.aliases.some((alias) => alias.toLowerCase() === lower)
    ) {
      return entry;
    }
  }
  return null;
}

/**
 * Resolves the Asymptote F1 reference entry at the given UTF-16 caret offset.
 * Extracts dotted/hyphenated tokens (`settings.render`, `-safe`, `unitcube`,
 * `texpreamble`) or matches `import <module>` on the active line.
 */
export function resolveAsymptoteF1AtCursor(
  sourceLf: string,
  caretOffset: number
): AsymptoteF1Entry | null {
  const len = sourceLf.length;
  if (len === 0) return null;
  const caret = Math.max(0, Math.min(len, Math.floor(caretOffset)));

  const atCaret = caret < len ? isF1TokenChar(sourceLf[caret]) : false;
  const beforeCaret = caret > 0 ? isF1TokenChar(sourceLf[caret - 1]) : false;

  if (atCaret || beforeCaret) {
    let start = caret;
    let end = caret;
    while (start > 0 && isF1TokenChar(sourceLf[start - 1])) start--;
    while (end < len && isF1TokenChar(sourceLf[end])) end++;
    const token = sourceLf.slice(start, end);
    const direct = findCatalogEntry(token);
    if (direct) return direct;
  }

  // Fallback: check `import <mod>` on the active line when caret falls inside it.
  const prevNl = sourceLf.lastIndexOf('\n', caret > 0 ? caret - 1 : 0);
  const lineStart = prevNl === -1 ? 0 : prevNl + 1;
  const nextNl = sourceLf.indexOf('\n', caret);
  const lineEnd = nextNl === -1 ? len : nextNl;
  const line = sourceLf.slice(lineStart, lineEnd);

  const importRe = /\bimport\s+([A-Za-z_][A-Za-z0-9_]*)\b;?/g;
  let match: RegExpExecArray | null;
  while ((match = importRe.exec(line)) !== null) {
    const spanStart = lineStart + match.index;
    const spanEnd = spanStart + match[0].length;
    if (caret >= spanStart && caret <= spanEnd) {
      const mod = match[1];
      return findCatalogEntry(`import ${mod}`) ?? findCatalogEntry(mod);
    }
  }

  return null;
}

// ============================================================================
// Scoped ME-L3 Lexical Scanner & Checked Literal Patcher
// ============================================================================

export type AsymptoteLiteralKind =
  | 'size-width'
  | 'size-height'
  | 'settings-render'
  | 'settings-prc'
  | 'graph-samples-n'
  | 'pen-linewidth';

export interface AsymptoteEditableLiteral {
  id: string;
  kind: AsymptoteLiteralKind;
  labelRu: string;
  line: number;
  currentValue: string;
  unit: '' | 'cm' | 'mm' | 'pt' | 'bp';
  startOffset: number;
  endOffset: number;
  confidence: 'lexical';
}

export interface AsymptoteOpaqueNotice {
  line: number;
  construct: string;
  reasonRu: string;
}

export interface AsymptoteScanResult {
  sourceDigest: string;
  literals: AsymptoteEditableLiteral[];
  opaqueNotices: AsymptoteOpaqueNotice[];
}

function appendMaskedPreservingEol(parts: string[], source: string, start: number, end: number): void {
  let segStart = start;
  for (let i = start; i < end; i++) {
    const ch = source[i];
    if (ch === '\r' || ch === '\n') {
      if (i > segStart) {
        parts.push(' '.repeat(i - segStart));
      }
      parts.push(ch);
      segStart = i + 1;
    }
  }
  if (end > segStart) {
    parts.push(' '.repeat(end - segStart));
  }
}

/**
 * Replaces `// ...`, `/* ... *\/`, and `"..."` / `'...'` (respecting `\"`, `\'`,
 * `\\` escapes) with spaces of identical UTF-16 length while preserving `\r` and
 * `\n` verbatim so every offset and 1-based line number matches `source` 1-to-1.
 */
function maskCommentsAndStrings(source: string): string {
  const parts: string[] = [];
  const len = source.length;
  let plainStart = 0;
  let i = 0;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (ch === '/' && next === '/') {
      if (i > plainStart) parts.push(source.slice(plainStart, i));
      const start = i;
      i += 2;
      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        i++;
      }
      appendMaskedPreservingEol(parts, source, start, i);
      plainStart = i;
      continue;
    }

    if (ch === '/' && next === '*') {
      if (i > plainStart) parts.push(source.slice(plainStart, i));
      const start = i;
      i += 2;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          i += 2;
          break;
        }
        i++;
      }
      appendMaskedPreservingEol(parts, source, start, i);
      plainStart = i;
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (i > plainStart) parts.push(source.slice(plainStart, i));
      const start = i;
      const quote = ch;
      i++;
      while (i < len) {
        const c = source[i];
        if (c === '\\') {
          i += i + 1 < len ? 2 : 1;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      appendMaskedPreservingEol(parts, source, start, i);
      plainStart = i;
      continue;
    }

    i++;
  }

  if (plainStart < len) {
    parts.push(source.slice(plainStart, len));
  }
  return parts.join('');
}

function buildLineOffsetTable(source: string): number[] {
  const starts = [0];
  let pos = 0;
  while (true) {
    const nl = source.indexOf('\n', pos);
    if (nl === -1) break;
    starts.push(nl + 1);
    pos = nl + 1;
  }
  return starts;
}

function offsetToLine1WithTable(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return hi + 1;
}

function isPrecededByDot(masked: string, index: number): boolean {
  let pos = index - 1;
  while (pos >= 0 && /\s/.test(masked[pos])) pos--;
  return pos >= 0 && masked[pos] === '.';
}

function findMatchingParen(masked: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

interface ArgSlice {
  start: number;
  end: number;
  raw: string;
}

function trimSlice(text: string, start: number, end: number): ArgSlice {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return { start: s, end: e, raw: text.slice(s, e) };
}

function splitTopLevelArgs(masked: string, innerStart: number, innerEnd: number): ArgSlice[] {
  const args: ArgSlice[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let argStart = innerStart;

  for (let i = innerStart; i < innerEnd; i++) {
    const ch = masked[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      args.push(trimSlice(masked, argStart, i));
      argStart = i + 1;
    }
  }

  const tail = trimSlice(masked, argStart, innerEnd);
  if (tail.raw.length > 0 || args.length > 0) {
    args.push(tail);
  }
  return args;
}

const MAX_PEN_LINEWIDTH_LITERALS = 8;
const DIMENSION_LITERAL_RE = /^(\d+(?:\.\d+)?)\s*(cm|mm|pt|bp)$/;
const SIZE_FLAG_RE = /^(IgnoreAspect|KeepAspect|true|false)$/;

/**
 * Scans an Asymptote source buffer for safe `ME-L3` editable literals while
 * ignoring comments and string literals and recording `OPAQUE` notices for
 * non-literal expressions in `size(...)` and `settings.render`.
 */
export function scanAsymptoteEditableLiterals(source: string): AsymptoteScanResult {
  const sourceDigest = computeSourceDigest(source);
  const masked = maskCommentsAndStrings(source);
  const lineStarts = buildLineOffsetTable(source);
  const literals: AsymptoteEditableLiteral[] = [];
  const opaqueNotices: AsymptoteOpaqueNotice[] = [];
  const sizeArgRanges: Array<{ start: number; end: number }> = [];

  // a) size(<arg1>[, <arg2>[, ...]])
  const sizeRe = /\bsize\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = sizeRe.exec(masked)) !== null) {
    if (isPrecededByDot(masked, match.index)) continue;
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingParen(masked, openIdx);
    if (closeIdx === -1) continue;

    sizeArgRanges.push({ start: openIdx, end: closeIdx + 1 });
    const args = splitTopLevelArgs(masked, openIdx + 1, closeIdx);
    if (args.length === 0) continue;

    const first = args[0];
    const firstDim = DIMENSION_LITERAL_RE.exec(first.raw);
    if (firstDim) {
      const currentValue = source.slice(first.start, first.end);
      literals.push({
        id: `size-width-${first.start}`,
        kind: 'size-width',
        labelRu: 'Ширина size()',
        line: offsetToLine1WithTable(lineStarts, first.start),
        currentValue,
        unit: firstDim[2] as 'cm' | 'mm' | 'pt' | 'bp',
        startOffset: first.start,
        endOffset: first.end,
        confidence: 'lexical',
      });
    } else if (first.raw.length > 0) {
      opaqueNotices.push({
        line: offsetToLine1WithTable(lineStarts, first.start),
        construct: `size(${source.slice(first.start, first.end).trim()})`,
        reasonRu: 'OPAQUE: нелитеральное выражение ширины size(); редактируйте вручную в исходнике .asy.',
      });
    }

    if (args.length >= 2) {
      const second = args[1];
      if (second.raw.length > 0 && !SIZE_FLAG_RE.test(second.raw)) {
        const secondDim = DIMENSION_LITERAL_RE.exec(second.raw);
        if (secondDim) {
          const currentValue = source.slice(second.start, second.end);
          literals.push({
            id: `size-height-${second.start}`,
            kind: 'size-height',
            labelRu: 'Высота size()',
            line: offsetToLine1WithTable(lineStarts, second.start),
            currentValue,
            unit: secondDim[2] as 'cm' | 'mm' | 'pt' | 'bp',
            startOffset: second.start,
            endOffset: second.end,
            confidence: 'lexical',
          });
        } else {
          opaqueNotices.push({
            line: offsetToLine1WithTable(lineStarts, second.start),
            construct: `size(..., ${source.slice(second.start, second.end).trim()})`,
            reasonRu: 'OPAQUE: нелитеральное выражение высоты size(); редактируйте вручную в исходнике .asy.',
          });
        }
      }
    }
  }

  // b) settings.render = <rhs>;
  const renderRe = /\bsettings\.render\s*=\s*([^;]+);/g;
  while ((match = renderRe.exec(masked)) !== null) {
    if (isPrecededByDot(masked, match.index)) continue;
    const rhsRawStart = match.index + match[0].indexOf('=') + 1;
    const rhsRawEnd = match.index + match[0].length - 1;
    const rhs = trimSlice(masked, rhsRawStart, rhsRawEnd);
    const line = offsetToLine1WithTable(lineStarts, rhs.start);

    if (/^-?\d+$/.test(rhs.raw)) {
      const currentValue = source.slice(rhs.start, rhs.end);
      const parsed = Number.parseInt(rhs.raw, 10);
      if (Number.isSafeInteger(parsed) && parsed >= -1 && parsed <= 16) {
        literals.push({
          id: `settings-render-${rhs.start}`,
          kind: 'settings-render',
          labelRu: 'Режим 3D (settings.render)',
          line,
          currentValue,
          unit: '',
          startOffset: rhs.start,
          endOffset: rhs.end,
          confidence: 'lexical',
        });
      } else {
        opaqueNotices.push({
          line,
          construct: `settings.render = ${currentValue.trim()};`,
          reasonRu: 'Значение settings.render вне диапазона -1..16 (режим OPAQUE — правка вручную)',
        });
      }
    } else {
      opaqueNotices.push({
        line,
        construct: `settings.render = ${source.slice(rhs.start, rhs.end).trim()};`,
        reasonRu: 'OPAQUE: settings.render задан нецелым выражением; редактируйте вручную в исходнике .asy.',
      });
    }
  }

  // c) settings.prc = true|false;
  const prcRe = /\bsettings\.prc\s*=\s*(true|false)\s*;/g;
  while ((match = prcRe.exec(masked)) !== null) {
    if (isPrecededByDot(masked, match.index)) continue;
    const eqIdx = match[0].indexOf('=');
    const valOffsetInMatch = match[0].indexOf(match[1], eqIdx + 1);
    const startOffset = match.index + valOffsetInMatch;
    const endOffset = startOffset + match[1].length;
    literals.push({
      id: `settings-prc-${startOffset}`,
      kind: 'settings-prc',
      labelRu: 'Встраивание Adobe PRC (settings.prc)',
      line: offsetToLine1WithTable(lineStarts, startOffset),
      currentValue: source.slice(startOffset, endOffset),
      unit: '',
      startOffset,
      endOffset,
      confidence: 'lexical',
    });
  }

  // d) graph(..., n=<int>, ...)
  const graphRe = /\bgraph\s*\(/g;
  while ((match = graphRe.exec(masked)) !== null) {
    if (isPrecededByDot(masked, match.index)) continue;
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingParen(masked, openIdx);
    if (closeIdx === -1) continue;

    const args = splitTopLevelArgs(masked, openIdx + 1, closeIdx);
    for (const arg of args) {
      const nMatch = /^n\s*=\s*(\d+)$/.exec(arg.raw);
      if (!nMatch) continue;
      const digits = nMatch[1];
      const digitsStart = arg.end - digits.length;
      const digitsEnd = arg.end;
      const parsed = Number.parseInt(digits, 10);
      const line = offsetToLine1WithTable(lineStarts, digitsStart);
      if (Number.isSafeInteger(parsed) && parsed >= 2 && parsed <= 5000) {
        literals.push({
          id: `graph-samples-n-${digitsStart}`,
          kind: 'graph-samples-n',
          labelRu: 'Число точек graph (n)',
          line,
          currentValue: source.slice(digitsStart, digitsEnd),
          unit: '',
          startOffset: digitsStart,
          endOffset: digitsEnd,
          confidence: 'lexical',
        });
      } else {
        opaqueNotices.push({
          line,
          construct: `n=${digits}`,
          reasonRu: 'OPAQUE: значение n вне допустимого диапазона 2..5000.',
        });
      }
    }
  }

  // e) Pen line-width:
  //    (1) `<num>(pt|bp)` adjacent to a pen `+` operator (`+ <num>(pt|bp)` or `<num>(pt|bp) +`,
  //        allowing optional spaces/tabs around `+`), OR
  //    (2) inside `linewidth(<num>(pt|bp)?)` (skipping dot-prefixed method calls).
  //    Outside `size(...)`, deduplicated by offset and capped at 8 in document order.
  const penCandidates: AsymptoteEditableLiteral[] = [];
  const seenPenStarts = new Set<number>();

  const addPenCandidate = (
    startOffset: number,
    endOffset: number,
    unit: '' | 'pt' | 'bp'
  ): void => {
    if (seenPenStarts.has(startOffset)) return;
    const insideSize = sizeArgRanges.some(
      (range) => startOffset >= range.start && startOffset < range.end
    );
    if (insideSize) return;
    seenPenStarts.add(startOffset);
    penCandidates.push({
      id: `pen-linewidth-${startOffset}`,
      kind: 'pen-linewidth',
      labelRu: 'Толщина пера',
      line: offsetToLine1WithTable(lineStarts, startOffset),
      currentValue: source.slice(startOffset, endOffset),
      unit,
      startOffset,
      endOffset,
      confidence: 'lexical',
    });
  };

  // e.1) `<num>(pt|bp)` adjacent to `+` with optional spaces/tabs
  const penDimRe = /(?<![A-Za-z0-9_.])(\d+(?:\.\d+)?)[ \t]*(pt|bp)\b/g;
  while ((match = penDimRe.exec(masked)) !== null) {
    const startOffset = match.index;
    const endOffset = startOffset + match[0].length;

    let left = startOffset - 1;
    while (left >= 0 && (masked[left] === ' ' || masked[left] === '\t')) left--;
    const hasLeadingPlus =
      left >= 0 && masked[left] === '+' && (left === 0 || masked[left - 1] !== '+');

    let right = endOffset;
    while (right < masked.length && (masked[right] === ' ' || masked[right] === '\t')) right++;
    const hasTrailingPlus =
      right < masked.length &&
      masked[right] === '+' &&
      (right + 1 === masked.length || masked[right + 1] !== '+');

    if (hasLeadingPlus || hasTrailingPlus) {
      addPenCandidate(startOffset, endOffset, match[2] as 'pt' | 'bp');
    }
  }

  // e.2) `linewidth(<num>(pt|bp)?)`
  const linewidthCallRe = /\blinewidth\s*\(/g;
  while ((match = linewidthCallRe.exec(masked)) !== null) {
    if (isPrecededByDot(masked, match.index)) continue;
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingParen(masked, openIdx);
    if (closeIdx === -1) continue;

    const inner = trimSlice(masked, openIdx + 1, closeIdx);
    const lwMatch = /^(\d+(?:\.\d+)?)(?:[ \t]*(pt|bp))?$/.exec(inner.raw);
    if (!lwMatch) continue;
    const unit = (lwMatch[2] ?? '') as '' | 'pt' | 'bp';
    addPenCandidate(inner.start, inner.end, unit);
  }

  penCandidates.sort((a, b) => a.startOffset - b.startOffset);
  for (let i = 0; i < Math.min(penCandidates.length, MAX_PEN_LINEWIDTH_LITERALS); i++) {
    literals.push(penCandidates[i]);
  }

  literals.sort((a, b) => a.startOffset - b.startOffset);
  opaqueNotices.sort((a, b) => a.line - b.line);

  return { sourceDigest, literals, opaqueNotices };
}

function buildFailClosedPatchResult(
  source: string,
  literal: AsymptoteEditableLiteral,
  descriptionRu: string,
  errorRu: string
): CheckedSourcePatchResult {
  const lineEnding = detectDocumentLineEnding(source);
  const beforeDigest = computeSourceDigest(source);
  return {
    ok: false,
    nextSource: source,
    lineEnding,
    beforeDigest,
    afterDigest: beforeDigest,
    byteDelta: 0,
    changedStartLine: literal.line,
    changedEndLine: literal.line,
    descriptionRu,
    errorRu,
  };
}

/**
 * Strictly validates `rawNextValue` for `literal.kind`, verifies digest and
 * exact slice equality, and applies a minimal checked patch that preserves
 * comments, unrelated bytes, Unicode, and LF/CRLF line endings.
 */
export function validateAndApplyAsymptoteLiteralPatch(
  source: string,
  expectedDigest: string,
  literal: AsymptoteEditableLiteral,
  rawNextValue: string
): CheckedSourcePatchResult {
  const descriptionRu = `ME-L3: ${literal.labelRu} (${literal.currentValue} → ${rawNextValue.trim()})`;
  const trimmed = rawNextValue.trim();
  let formattedValue = '';

  switch (literal.kind) {
    case 'pen-linewidth': {
      const m = /^(\d+(?:\.\d+)?)\s*(pt|bp)?$/.exec(trimmed);
      if (!m) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'Недопустимая толщина: ожидается положительное число (с необязательной единицей pt или bp).'
        );
      }
      const numStr = m[1];
      const num = Number(numStr);
      if (!Number.isFinite(num) || num <= 0 || num > 5000) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'Толщина пера должна быть конечным числом в диапазоне (0; 5000].'
        );
      }
      const unit = (m[2] ?? literal.unit) as '' | 'pt' | 'bp';
      formattedValue = `${numStr}${unit}`;
      break;
    }
    case 'size-width':
    case 'size-height': {
      const m = /^(\d+(?:\.\d+)?)\s*(cm|mm|pt|bp)?$/.exec(trimmed);
      if (!m) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'Недопустимый размер: ожидается положительное число с единицей cm, mm, pt или bp.'
        );
      }
      const numStr = m[1];
      const num = Number(numStr);
      if (!Number.isFinite(num) || num <= 0 || num > 5000) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'Размер должен быть конечным числом в диапазоне (0; 5000].'
        );
      }
      const unit = (m[2] ?? literal.unit) as '' | 'cm' | 'mm' | 'pt' | 'bp';
      if (!unit) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'Не указана единица измерения (cm, mm, pt или bp).'
        );
      }
      formattedValue = `${numStr}${unit}`;
      break;
    }
    case 'settings-render': {
      if (!/^-?\d+$/.test(trimmed)) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'settings.render должен быть целым числом от -1 до 16.'
        );
      }
      const num = Number.parseInt(trimmed, 10);
      if (!Number.isSafeInteger(num) || num < -1 || num > 16) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'settings.render вне допустимого диапазона -1..16.'
        );
      }
      formattedValue = String(num);
      break;
    }
    case 'settings-prc': {
      if (trimmed !== 'true' && trimmed !== 'false') {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'settings.prc принимает только значения true или false.'
        );
      }
      formattedValue = trimmed;
      break;
    }
    case 'graph-samples-n': {
      if (!/^\d+$/.test(trimmed)) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'Параметр n должен быть целым числом от 2 до 5000.'
        );
      }
      const num = Number.parseInt(trimmed, 10);
      if (!Number.isSafeInteger(num) || num < 2 || num > 5000) {
        return buildFailClosedPatchResult(
          source,
          literal,
          descriptionRu,
          'Параметр n вне допустимого диапазона 2..5000.'
        );
      }
      formattedValue = String(num);
      break;
    }
  }

  const currentDigest = computeSourceDigest(source);
  if (currentDigest !== expectedDigest) {
    return buildFailClosedPatchResult(
      source,
      literal,
      descriptionRu,
      'Отклонён патч устаревшей ревизии исходника (несовпадение дайджеста).'
    );
  }

  if (source.slice(literal.startOffset, literal.endOffset) !== literal.currentValue) {
    return buildFailClosedPatchResult(
      source,
      literal,
      descriptionRu,
      `Несовпадение исходного фрагмента в диапазоне [${literal.startOffset}..${literal.endOffset}].`
    );
  }

  return applyCheckedSourcePatch(
    source,
    {
      startOffset: literal.startOffset,
      endOffset: literal.endOffset,
      replacement: formattedValue,
      expectedText: literal.currentValue,
      descriptionRu,
    },
    expectedDigest
  );
}

// ============================================================================
// Deterministic Bounded Undo/Redo Transaction Stack
// ============================================================================

export interface AsymptoteHistoryEntry {
  textLf: string;
  caretOffset: number;
  labelRu: string;
  coalesceKey?: string;
  timestampMs: number;
}

export interface AsymptoteHistoryStack {
  entries: AsymptoteHistoryEntry[];
  index: number;
  maxEntries: number;
}

export function createAsymptoteHistory(
  initialTextLf: string,
  labelRu = 'Исходное состояние',
  maxEntries = 100
): AsymptoteHistoryStack {
  const safeMax = Math.max(1, Math.floor(maxEntries));
  return {
    entries: [
      {
        textLf: initialTextLf,
        caretOffset: 0,
        labelRu,
        timestampMs: 0,
      },
    ],
    index: 0,
    maxEntries: safeMax,
  };
}

export function pushAsymptoteHistory(
  state: AsymptoteHistoryStack,
  nextTextLf: string,
  caretOffset: number,
  labelRu: string,
  options?: {
    coalesceKey?: string;
    nowMs?: number;
    coalesceWindowMs?: number;
  }
): AsymptoteHistoryStack {
  const current = state.entries[state.index];
  if (current && current.textLf === nextTextLf) {
    return state;
  }

  const nowMs = options?.nowMs ?? Date.now();
  const coalesceWindowMs = options?.coalesceWindowMs ?? 600;
  const coalesceKey = options?.coalesceKey;
  const atTip = state.index === state.entries.length - 1;

  if (
    atTip &&
    current &&
    coalesceKey !== undefined &&
    current.coalesceKey === coalesceKey &&
    nowMs >= current.timestampMs &&
    nowMs - current.timestampMs <= coalesceWindowMs
  ) {
    const nextEntries = state.entries.slice(0, state.index + 1);
    nextEntries[state.index] = {
      textLf: nextTextLf,
      caretOffset,
      labelRu: current.labelRu,
      coalesceKey,
      timestampMs: nowMs,
    };
    return {
      entries: nextEntries,
      index: state.index,
      maxEntries: state.maxEntries,
    };
  }

  const nextEntries = state.entries.slice(0, state.index + 1);
  nextEntries.push({
    textLf: nextTextLf,
    caretOffset,
    labelRu,
    coalesceKey,
    timestampMs: nowMs,
  });

  if (nextEntries.length > state.maxEntries) {
    const overflow = nextEntries.length - state.maxEntries;
    nextEntries.splice(0, overflow);
  }

  return {
    entries: nextEntries,
    index: nextEntries.length - 1,
    maxEntries: state.maxEntries,
  };
}

export function canUndoAsymptoteHistory(state: AsymptoteHistoryStack): boolean {
  return state.index > 0;
}

export function canRedoAsymptoteHistory(state: AsymptoteHistoryStack): boolean {
  return state.index < state.entries.length - 1;
}

export function undoAsymptoteHistory(
  state: AsymptoteHistoryStack
): { stack: AsymptoteHistoryStack; entry: AsymptoteHistoryEntry } | null {
  if (!canUndoAsymptoteHistory(state)) return null;
  const nextIndex = state.index - 1;
  return {
    stack: { ...state, index: nextIndex },
    entry: state.entries[nextIndex],
  };
}

export function redoAsymptoteHistory(
  state: AsymptoteHistoryStack
): { stack: AsymptoteHistoryStack; entry: AsymptoteHistoryEntry } | null {
  if (!canRedoAsymptoteHistory(state)) return null;
  const nextIndex = state.index + 1;
  return {
    stack: { ...state, index: nextIndex },
    entry: state.entries[nextIndex],
  };
}

// ============================================================================
// Line-Comment Toggle Helper (`Ctrl+/`)
// ============================================================================

export interface AsymptoteCommentToggleResult {
  nextTextLf: string;
  nextSelStart: number;
  nextSelEnd: number;
  toggledLines: number;
  action: 'comment' | 'uncomment';
}

/**
 * Toggles Asymptote `// ` line comments across all lines covered by
 * `[selStart, selEnd]` in an LF-normalized buffer, preserving empty lines when
 * non-empty lines are present, aligning inserted `// ` at the minimum
 * indentation of non-empty lines, and tracking exact selection offset shifts.
 */
export function toggleAsymptoteLineComments(
  textLf: string,
  selStart: number,
  selEnd: number
): AsymptoteCommentToggleResult {
  const len = textLf.length;
  const a = Math.max(0, Math.min(len, Math.floor(Number.isFinite(selStart) ? selStart : 0)));
  const b = Math.max(0, Math.min(len, Math.floor(Number.isFinite(selEnd) ? selEnd : a)));
  const start = Math.min(a, b);
  const end = Math.max(a, b);

  const effectiveEnd = end > start && textLf[end - 1] === '\n' ? end - 1 : end;
  const rangeStart = start === 0 ? 0 : textLf.lastIndexOf('\n', start - 1) + 1;
  const nextNl = textLf.indexOf('\n', effectiveEnd);
  const rangeEnd = nextNl === -1 ? len : nextNl;

  const lines = textLf.slice(rangeStart, rangeEnd).split('\n');
  const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
  const allNonEmptyCommented =
    nonEmptyLines.length > 0 && nonEmptyLines.every((line) => /^[ \t]*\/\//.test(line));
  const action: 'comment' | 'uncomment' = allNonEmptyCommented ? 'uncomment' : 'comment';

  let minIndent = 0;
  if (action === 'comment' && nonEmptyLines.length > 0) {
    minIndent = Infinity;
    for (const line of nonEmptyLines) {
      const indentMatch = /^[ \t]*/.exec(line);
      const indentLen = indentMatch ? indentMatch[0].length : 0;
      if (indentLen < minIndent) minIndent = indentLen;
    }
  }

  let startShift = 0;
  let endShift = 0;
  let toggledLines = 0;
  let lineOffset = rangeStart;
  const updatedLines: string[] = [];

  for (const line of lines) {
    if (action === 'uncomment') {
      if (line.trim().length === 0) {
        updatedLines.push(line);
      } else {
        const m = /^([ \t]*)(\/\/ ?)/.exec(line);
        if (m) {
          const delStart = lineOffset + m[1].length;
          const delLen = m[2].length;
          const delEnd = delStart + delLen;
          if (start >= delEnd) startShift -= delLen;
          else if (start > delStart) startShift -= start - delStart;
          if (end >= delEnd) endShift -= delLen;
          else if (end > delStart) endShift -= end - delStart;
          updatedLines.push(line.slice(0, m[1].length) + line.slice(m[1].length + delLen));
          toggledLines++;
        } else {
          updatedLines.push(line);
        }
      }
    } else {
      const shouldComment = nonEmptyLines.length === 0 || line.trim().length > 0;
      if (!shouldComment) {
        updatedLines.push(line);
      } else {
        const insertCol = nonEmptyLines.length === 0 ? 0 : minIndent;
        const insertPos = lineOffset + insertCol;
        if (start >= insertPos) startShift += 3;
        if (end >= insertPos) endShift += 3;
        updatedLines.push(line.slice(0, insertCol) + '// ' + line.slice(insertCol));
        toggledLines++;
      }
    }
    lineOffset += line.length + 1;
  }

  const nextTextLf = textLf.slice(0, rangeStart) + updatedLines.join('\n') + textLf.slice(rangeEnd);
  return {
    nextTextLf,
    nextSelStart: Math.max(0, Math.min(nextTextLf.length, start + startShift)),
    nextSelEnd: Math.max(0, Math.min(nextTextLf.length, end + endShift)),
    toggledLines,
    action,
  };
}
