import { computeSourceDigest } from './sourceDigest';

export type AsymptoteTexBackendId = 'xelatex' | 'lualatex' | 'none';

export type AsymptotePresetCategoryId =
  | 'all'
  | 'graphs-2d'
  | 'optics-physics'
  | 'geometry-2d'
  | 'vector-3d'
  | 'opengl-3d';

export const ASYMPTOTE_PRESET_CATEGORIES: ReadonlyArray<{
  id: AsymptotePresetCategoryId;
  labelRu: string;
}> = [
  { id: 'all', labelRu: 'Все' },
  { id: 'graphs-2d', labelRu: 'Графики 2D' },
  { id: 'optics-physics', labelRu: 'Оптика и физика' },
  { id: 'geometry-2d', labelRu: 'Геометрия 2D' },
  { id: 'vector-3d', labelRu: '3D Вектор' },
  { id: 'opengl-3d', labelRu: '3D OpenGL' },
];

export interface AsymptotePresetSpec {
  id: string;
  labelRu: string;
  shortHintRu: string;
  category: Exclude<AsymptotePresetCategoryId, 'all'>;
  categoryRu: string;
  suggestedFilename: string;
  texBackend: AsymptoteTexBackendId;
  source: string;
}

export const ASYMPTOTE_TEX_BACKENDS: ReadonlyArray<{
  id: AsymptoteTexBackendId;
  labelRu: string;
  descriptionRu: string;
}> = [
  {
    id: 'xelatex',
    labelRu: 'XeLaTeX',
    descriptionRu: 'Шрифты fontspec, кириллица и формулы LaTeX (без тихого отката).',
  },
  {
    id: 'lualatex',
    labelRu: 'LuaLaTeX',
    descriptionRu: 'Совместимость с LuaHBTeX, формулы и OpenType-шрифты.',
  },
  {
    id: 'none',
    labelRu: 'Без TeX (-tex none)',
    descriptionRu: 'Чистый векторный вывод без запуска TeX-движка.',
  },
];

export const ASYMPTOTE_PRESETS: ReadonlyArray<AsymptotePresetSpec> = [
  {
    id: 'damped-graph-2d',
    labelRu: '2D-график затухающих колебаний',
    shortHintRu: 'import graph; формулы x, t через XeLaTeX',
    category: 'graphs-2d',
    categoryRu: 'Графики 2D',
    suggestedFilename: 'damped_oscillation.asy',
    texBackend: 'xelatex',
    source: [
      'import graph;',
      'size(7cm, 4.5cm, IgnoreAspect);',
      '',
      'real f(real x) { return exp(-0.3 * x) * sin(2 * pi * x); }',
      'draw(graph(f, 0, 3, n=180), blue + 1.1pt);',
      'xaxis("$t$", BottomTop, LeftTicks);',
      'yaxis("$x(t)$", LeftRight, RightTicks);',
      '',
    ].join('\n'),
  },
  {
    id: 'cyrillic-optics-2d',
    labelRu: 'Кириллица и формулы (XeLaTeX)',
    shortHintRu: 'fontspec (DejaVu Sans / Windows: замените на Arial при необходимости)',
    category: 'optics-physics',
    categoryRu: 'Оптика и физика',
    suggestedFilename: 'cyrillic_point.asy',
    texBackend: 'xelatex',
    source: [
      '// Под Linux/TeX Live установлен DejaVu Sans; на Windows можно заменить на Arial.',
      'texpreamble("\\usepackage{fontspec}\\setmainfont{DejaVu Sans}");',
      'size(7cm, 4cm);',
      '',
      'pair A = (0, 0);',
      'pair B = (3, 1.8);',
      'draw(A--B, deepblue + 1pt, Arrow);',
      'dot(A, red);',
      'dot(B, red);',
      'label("Точка $A(\\alpha)$", A, SW);',
      'label("Вектор $\\vec{r}$", B, NE);',
      '',
    ].join('\n'),
  },
  {
    id: 'pure-vector-geometry',
    labelRu: 'Чистый вектор без TeX (-tex none)',
    shortHintRu: 'Быстрая сборка геометрии без запуска XeLaTeX/LuaLaTeX',
    category: 'geometry-2d',
    categoryRu: 'Геометрия 2D',
    suggestedFilename: 'vector_geometry.asy',
    texBackend: 'none',
    source: [
      'size(6cm);',
      '',
      'path tri = (0,0)--(3,0)--(1.1,2.2)--cycle;',
      'filldraw(tri, paleblue, deepblue + 1pt);',
      'draw(circle((1.35,0.75), 0.72), darkred + 0.8pt);',
      'dot((1.35,0.75), darkred);',
      '',
    ].join('\n'),
  },
  {
    id: 'vector-3d-unitcube',
    labelRu: 'Векторный 3D-куб (render=0)',
    shortHintRu: 'import three; settings.render=0; работает под -safe -noglobalread',
    category: 'vector-3d',
    categoryRu: '3D Вектор',
    suggestedFilename: 'unitcube_3d.asy',
    texBackend: 'none',
    source: [
      'settings.outformat = "pdf";',
      'settings.render = 0;',
      'import three;',
      'size(6cm);',
      '',
      'draw(unitcube, blue + 0.7pt);',
      'draw(O--1.4*X, red + 1pt, Arrow3);',
      'draw(O--1.4*Y, heavygreen + 1pt, Arrow3);',
      'draw(O--1.4*Z, deepblue + 1pt, Arrow3);',
      '',
    ].join('\n'),
  },
  {
    id: 'shaded-3d-sphere-opengl',
    labelRu: '3D-сфера с освещением (OpenGL render=4)',
    shortHintRu: 'import three; settings.prc=false; settings.render=4; (нужен дисплей / Xvfb)',
    category: 'opengl-3d',
    categoryRu: '3D OpenGL',
    suggestedFilename: 'shaded_sphere_3d.asy',
    texBackend: 'none',
    source: [
      'settings.outformat = "pdf";',
      'settings.prc = false;',
      'settings.render = 4;',
      'import three;',
      'size(5cm);',
      '',
      'draw(unitsphere, lightblue);',
      'draw(O--1.5*Z, deepblue + 1pt, Arrow3);',
      '',
    ].join('\n'),
  },
  {
    id: 'parametric-phase-portrait',
    labelRu: 'Фазовый портрет осциллятора',
    shortHintRu: 'import graph; параметрическая спираль (x, dx/dt) и фокус',
    category: 'graphs-2d',
    categoryRu: 'Графики 2D',
    suggestedFilename: 'phase_portrait_2d.asy',
    texBackend: 'xelatex',
    source: [
      'import graph;',
      'size(7cm, 5cm, IgnoreAspect);',
      '',
      'real gamma = 0.16;',
      'real fx(real t) { return exp(-gamma * t) * cos(t); }',
      'real fy(real t) { return -exp(-gamma * t) * (gamma * cos(t) + sin(t)); }',
      '',
      'path spiral = graph(fx, fy, 0, 5 * pi, n=260);',
      'draw(spiral, deepblue + 1.1pt, Arrow(Relative(0.08)));',
      'draw(spiral, deepblue + 1.1pt, Arrow(Relative(0.35)));',
      'dot((1, -gamma), darkgreen + 3.5pt);',
      'dot((0, 0), red + 3.5pt);',
      '',
      'xaxis("$x$", BottomTop, LeftTicks, Arrow);',
      'yaxis("$\\dot{x}$", LeftRight, RightTicks, Arrow);',
      '',
    ].join('\n'),
  },
  {
    id: 'fourier-harmonics-2d',
    labelRu: 'Частичные суммы ряда Фурье',
    shortHintRu: 'import graph; S1, S3, S9 для меандра на [-pi, pi]',
    category: 'graphs-2d',
    categoryRu: 'Графики 2D',
    suggestedFilename: 'fourier_harmonics_2d.asy',
    texBackend: 'xelatex',
    source: [
      'import graph;',
      'size(8cm, 4.8cm, IgnoreAspect);',
      '',
      'real sN(real x, int nmax) {',
      '  real sum = 0;',
      '  for (int k = 1; k <= nmax; k += 2) {',
      '    sum += sin(k * x) / k;',
      '  }',
      '  return (4 / pi) * sum;',
      '}',
      '',
      'draw(graph(new real(real x) { return sN(x, 1); }, -pi, pi, n=180), gray + dashed + 0.8pt, "$S_1$");',
      'draw(graph(new real(real x) { return sN(x, 3); }, -pi, pi, n=220), heavygreen + 0.9pt, "$S_3$");',
      'draw(graph(new real(real x) { return sN(x, 9); }, -pi, pi, n=320), deepblue + 1.1pt, "$S_9$");',
      '',
      'xaxis("$x$", BottomTop, LeftTicks);',
      'yaxis("$S_N(x)$", LeftRight, RightTicks);',
      'add(legend(), point(NE), 10 * SW, UnFill);',
      '',
    ].join('\n'),
  },
  {
    id: 'optics-snell-refraction',
    labelRu: 'Преломление Снеллиуса (n1 → n2)',
    shortHintRu: 'Нормаль, углы theta1/theta2, отражённый и преломлённый лучи',
    category: 'optics-physics',
    categoryRu: 'Оптика и физика',
    suggestedFilename: 'snell_refraction.asy',
    texBackend: 'xelatex',
    source: [
      'size(7cm, 5cm);',
      '',
      'real n1 = 1.0;',
      'real n2 = 1.5;',
      'real th1 = radians(45);',
      'real th2 = asin(n1 * sin(th1) / n2);',
      '',
      'fill((-2.4,0)--(2.4,0)--(2.4,-1.8)--(-2.4,-1.8)--cycle, paleblue);',
      'draw((-2.4,0)--(2.4,0), deepblue + 1pt);',
      'draw((0,-1.8)--(0,1.8), gray + dashed + 0.7pt);',
      '',
      'pair inc = (-1.7 * sin(th1), 1.7 * cos(th1));',
      'pair refl = (1.5 * sin(th1), 1.5 * cos(th1));',
      'pair refr = (1.7 * sin(th2), -1.7 * cos(th2));',
      '',
      'draw(inc--(0,0), red + 1.2pt, MidArrow);',
      'draw((0,0)--refl, orange + 0.9pt, MidArrow);',
      'draw((0,0)--refr, darkred + 1.2pt, MidArrow);',
      '',
      'draw(arc((0,0), 0.65, 90, 90 + degrees(th1)), black + 0.7pt);',
      'draw(arc((0,0), 0.75, 270, 270 + degrees(th2)), black + 0.7pt);',
      '',
      'label("$\\theta_1$", (-0.28, 0.85));',
      'label("$\\theta_2$", (0.24, -0.95));',
      'label("$n_1 = 1.0$", (-1.85, 0.35));',
      'label("$n_2 = 1.5$", (-1.85, -0.35));',
      '',
    ].join('\n'),
  },
  {
    id: 'vector-3d-helix-field',
    labelRu: '3D-спираль и касательный вектор',
    shortHintRu: 'import three; import graph3; settings.render=0 (без Xvfb)',
    category: 'vector-3d',
    categoryRu: '3D Вектор',
    suggestedFilename: 'helix_3d_vector.asy',
    texBackend: 'none',
    source: [
      'settings.outformat = "pdf";',
      'settings.render = 0;',
      'import three;',
      'import graph3;',
      'size(6cm);',
      '',
      'currentprojection = perspective(5, 4, 3);',
      'triple helix(real t) { return (cos(t), sin(t), 0.22 * t); }',
      '',
      'draw(graph(helix, 0, 4 * pi, n=180, operator ..), deepblue + 1pt);',
      'real t0 = 2.4 * pi;',
      'triple p0 = helix(t0);',
      'triple tan0 = (-sin(t0), cos(t0), 0.22);',
      'dot(p0, red + 3pt);',
      'draw(p0--(p0 + 0.85 * unit(tan0)), darkred + 1.1pt, Arrow3);',
      '',
      'draw(O--1.6*X, red + 0.8pt, Arrow3);',
      'draw(O--1.6*Y, heavygreen + 0.8pt, Arrow3);',
      'draw(O--3.1*Z, black + 0.8pt, Arrow3);',
      '',
    ].join('\n'),
  },
  {
    id: 'shaded-3d-paraboloid-opengl',
    labelRu: '3D-параболоид с сеткой (OpenGL render=4)',
    shortHintRu: 'import graph3; surface(..., Spline); нужен дисплей / Xvfb',
    category: 'opengl-3d',
    categoryRu: '3D OpenGL',
    suggestedFilename: 'paraboloid_3d_opengl.asy',
    texBackend: 'none',
    source: [
      'settings.outformat = "pdf";',
      'settings.prc = false;',
      'settings.render = 4;',
      'import three;',
      'import graph3;',
      'size(6cm);',
      '',
      'currentprojection = perspective(4.2, 3.6, 2.8);',
      'real f(pair p) { return 0.5 * (p.x^2 + 0.7 * p.y^2); }',
      '',
      'surface s = surface(f, (-1.2, -1.2), (1.2, 1.2), nx=20, ny=20, Spline);',
      'draw(s, lightblue + opacity(0.85), meshpen=deepblue + 0.35pt);',
      'draw(O--1.8*X, red + 0.8pt, Arrow3);',
      'draw(O--1.8*Y, heavygreen + 0.8pt, Arrow3);',
      'draw(O--1.6*Z, black + 0.8pt, Arrow3);',
      '',
    ].join('\n'),
  },
];

export type AsymptoteDependencyKind = 'import' | 'include' | 'from-access';

export interface AsymptoteDependencyRef {
  rawTarget: string;
  resolvedPath: string;
  kind: AsymptoteDependencyKind;
  isStdlib: boolean;
  isRelativeSafe: boolean;
  line: number;
}

/** Standard Asymptote distribution modules recognized as stdlib (not local project files). */
export const ASYMPTOTE_STDLIB_MODULES: ReadonlySet<string> = new Set([
  'plain',
  'graph',
  'graph3',
  'three',
  'solids',
  'contour',
  'contour3',
  'palette',
  'markers',
  'math',
  'stats',
  'geometry',
  'feynman',
  'flowchart',
  'patterns',
  'roundedpath',
  'slopefield',
  'ode',
  'grid3',
  'tube',
  'bsp',
  'smoothcontour3',
  'animate',
  'animation',
  'babel',
  'bezulate',
  'binarytree',
  'cad',
  'chem',
  'embed',
  'external',
  'fontsize',
  'graph_settings',
  'graph_splinetype',
  'interpolate',
  'labelpath',
  'labelpath3',
  'map',
  'metapost',
  'obj',
  'pstoedit',
  'rational',
  'rationalSimplex',
  'simplex',
  'slide',
  'syzygy',
  'texcolors',
  'trembling',
  'unicode',
  'v3d',
  'v3dhead',
  'v3dtypes',
  'x11colors',
  'webgl',
]);

function tailOfChunks(chunks: readonly string[], maxChars: number): string {
  let acc = '';
  for (let idx = chunks.length - 1; idx >= 0 && acc.length < maxChars; idx--) {
    acc = chunks[idx] + acc;
  }
  return acc.length > maxChars ? acc.slice(acc.length - maxChars) : acc;
}

function stripAsymptoteCommentsAndStrings(source: string): string {
  // Replace `// ...` and `/* ... */` comments with spaces while preserving `\n` so
  // line numbers stay exact; keep quoted string targets only immediately after
  // statement-level `import` / `include` / `from`.
  const out: string[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    // Line comment
    if (ch === '/' && next === '/') {
      out.push('  ');
      i += 2;
      while (i < n && source[i] !== '\n') {
        out.push(source[i] === '\r' ? '\r' : ' ');
        i++;
      }
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      out.push('  ');
      i += 2;
      while (i < n) {
        if (source[i] === '*' && source[i + 1] === '/') {
          out.push('  ');
          i += 2;
          break;
        }
        out.push(source[i] === '\n' || source[i] === '\r' ? source[i] : ' ');
        i++;
      }
      continue;
    }
    // String literal: preserve exact token so statement-start parser can distinguish
    // `import "foo.asy"` from `label("import foo.asy")`.
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      while (i < n) {
        if (source[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      const rawLit = source.slice(start, i);
      const tail = tailOfChunks(out, 64);
      const isDirectiveTarget = /(?:^|[\n;{}])[ \t]*(?:import|include|from)[ \t]+$/.test(tail);
      if (isDirectiveTarget) {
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

function isRelativeAsyPathSafe(normalized: string): boolean {
  if (!normalized || normalized.includes('\0')) return false;
  if (normalized.startsWith('/') || normalized.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(normalized)) return false;
  const parts = normalized.split('/');
  if (parts.some((seg) => seg === '..')) return false;
  return true;
}

/**
 * Comment- and string-aware scanner for Asymptote `import`, `include`, and `from ... access`
 * dependencies with exact 1-based line numbers and stdlib vs. local classification.
 */
export function scanAsymptoteDependencies(source: string): AsymptoteDependencyRef[] {
  const cleaned = stripAsymptoteCommentsAndStrings(source);
  const results: AsymptoteDependencyRef[] = [];
  const seen = new Set<string>();
  const re =
    /(^|[\n;{}])[ \t]*(import|include|from)[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([A-Za-z_][A-Za-z0-9_]*))(?=[ \t]*(?:as\b|access\b|;|$|\r?\n))/g;

  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const prefix = match[1] ?? '';
    const keyword = match[2];
    const quotedTarget = match[3] ?? match[4];
    const identTarget = match[5];
    const rawTarget = (quotedTarget ?? identTarget ?? '').trim();
    if (!rawTarget) continue;

    // For `from`, require the `access` keyword on the same logical statement.
    const matchEnd = match.index + match[0].length;
    if (keyword === 'from' && !/^[ \t]+access\b/.test(cleaned.slice(matchEnd, matchEnd + 32))) {
      continue;
    }

    const kind: AsymptoteDependencyKind =
      keyword === 'include'
        ? 'include'
        : keyword === 'from'
          ? 'from-access'
          : 'import';

    const directiveStart = match.index + prefix.length;
    let line = 1;
    for (let k = 0; k < directiveStart; k++) {
      if (cleaned[k] === '\n') line++;
    }

    const hasSlash = rawTarget.includes('/') || rawTarget.includes('\\');
    const bareName = rawTarget.replace(/\.asy$/i, '');
    const isStdlib = !hasSlash && ASYMPTOTE_STDLIB_MODULES.has(bareName);

    let resolvedPath: string;
    let isRelativeSafe: boolean;
    if (isStdlib) {
      resolvedPath = bareName;
      isRelativeSafe = true;
    } else {
      const normRaw = rawTarget
        .replace(/\\\\/g, '/')
        .replace(/\\/g, '/')
        .replace(/^(?:\.\/)+/, '');
      const safeBeforeExt = isRelativeAsyPathSafe(normRaw);
      const norm = /\.asy$/i.test(normRaw) ? normRaw : `${normRaw}.asy`;
      resolvedPath = norm;
      isRelativeSafe = safeBeforeExt && isRelativeAsyPathSafe(norm);
    }

    const dedupKey = `${kind}:${resolvedPath}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    results.push({
      rawTarget,
      resolvedPath,
      kind,
      isStdlib,
      isRelativeSafe,
      line,
    });
  }
  return results;
}

/**
 * Collects unique normalized relative paths for non-stdlib Asymptote dependencies
 * suitable for `tz_inspect_data_dependencies`.
 */
export function collectLocalAsymptoteDependencyPaths(
  deps: readonly AsymptoteDependencyRef[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const dep of deps) {
    if (dep.isStdlib) continue;
    if (seen.has(dep.resolvedPath)) continue;
    seen.add(dep.resolvedPath);
    out.push(dep.resolvedPath);
  }
  return out;
}

export interface AsymptoteExportCheck {
  allowed: boolean;
  reasonRu: string;
  currentSourceSha256: string;
}

/**
 * Fail-closed check before exporting the last built Asymptote PDF.
 * Export is allowed only when the PDF matches the exact current UTF-8 source SHA-256
 * and the currently selected explicit `-tex` backend.
 */
export function canExportCurrentAsymptotePdf(
  pdfBase64: string | null | undefined,
  builtSourceSha256: string | null | undefined,
  currentSource: string,
  builtBackend: AsymptoteTexBackendId | null | undefined,
  currentBackend: AsymptoteTexBackendId,
  staleDependencyReasonRu?: string | null
): AsymptoteExportCheck {
  const currentSourceSha256 = computeSourceDigest(currentSource);
  if (!pdfBase64 || !pdfBase64.trim()) {
    return {
      allowed: false,
      reasonRu: 'Нет актуального PDF: сначала соберите .asy (Ctrl+Enter).',
      currentSourceSha256,
    };
  }
  if (!builtSourceSha256 || builtSourceSha256 !== currentSourceSha256) {
    return {
      allowed: false,
      reasonRu: 'PDF устарел: исходник .asy изменился после последней сборки.',
      currentSourceSha256,
    };
  }
  if (!builtBackend || builtBackend !== currentBackend) {
    return {
      allowed: false,
      reasonRu: 'PDF устарел: выбран другой бэкенд -tex. Пересоберите документ.',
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
    reasonRu: 'Экспорт актуального PDF (SHA-256 и -tex совпадают).',
    currentSourceSha256,
  };
}

/**
 * Parses the 1-based column number embedded by Rust `commands::map_asymptote_diagnostics`
 * (`"колонка C: <msg>"`), returning `null` if absent or invalid.
 */
export function parseAsymptoteColumnFromMessage(message: string): number | null {
  const match = /^\s*колонка\s+(\d+)\s*:/iu.exec(message);
  if (!match) return null;
  const col = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(col) && col >= 1 ? col : null;
}

/**
 * Computes the UTF-16 offset for a 1-based `(line, column)` caret jump in plain text.
 */
export function lineColumnToOffset(source: string, line1: number, column1 = 1): number {
  const safeLine = Math.max(1, Math.floor(line1));
  const safeCol = Math.max(1, Math.floor(column1));
  let currentLine = 1;
  let lineStart = 0;
  while (currentLine < safeLine) {
    const nl = source.indexOf('\n', lineStart);
    if (nl === -1) {
      return source.length;
    }
    lineStart = nl + 1;
    currentLine++;
  }
  const nextNl = source.indexOf('\n', lineStart);
  const rawLineEnd = nextNl === -1 ? source.length : nextNl;
  const lineEnd =
    rawLineEnd > lineStart && source[rawLineEnd - 1] === '\r'
      ? rawLineEnd - 1
      : rawLineEnd;
  return Math.min(lineEnd, lineStart + (safeCol - 1));
}

/**
 * Restores the document's line-ending convention after HTML `<textarea>` normalizes CRLF to LF.
 */
export function restoreAsymptoteLineEnding(
  rawTextareaValue: string,
  lineEnding: 'LF' | 'CRLF'
): string {
  const lf = rawTextareaValue.replace(/\r\n/g, '\n');
  return lineEnding === 'CRLF' ? lf.replace(/\n/g, '\r\n') : lf;
}

/**
 * Extracts the basename of a diagnostic path for compact UI display.
 */
export function diagnosticFileBadge(diagFile: string | null | undefined): string | null {
  if (!diagFile || !diagFile.trim()) return null;
  const base = diagFile.trim().split(/[\\/]/).pop() ?? '';
  return base || null;
}

/**
 * Guards against jumping the active Asymptote editor buffer to a line number
 * originating from a different included module (e.g. `helper.asy`).
 */
export function isDiagnosticForActiveAsymptoteBuffer(
  diagFile: string | null | undefined,
  activeSourcePath: string | null
): boolean {
  const diagBase = diagnosticFileBadge(diagFile);
  if (!diagBase) return true;
  const activeBase =
    (activeSourcePath ? activeSourcePath.trim().split(/[\\/]/).pop() : null) ||
    'figure.asy';
  return diagBase.toLowerCase() === activeBase.toLowerCase();
}

/**
 * Formats physical PDF page dimensions (PostScript `bp`/`pt` -> `mm`, 1 pt = 25.4 / 72 mm).
 */
export function formatPhysicalPdfDimensionsRu(
  widthPt: number,
  heightPt: number
): string | null {
  if (
    !Number.isFinite(widthPt) ||
    !Number.isFinite(heightPt) ||
    !(widthPt > 0 && heightPt > 0)
  ) {
    return null;
  }
  const mmPerPt = 25.4 / 72;
  const widthMm = widthPt * mmPerPt;
  const heightMm = heightPt * mmPerPt;
  return `${widthPt.toFixed(1)} × ${heightPt.toFixed(1)} pt (${widthMm.toFixed(1)} × ${heightMm.toFixed(1)} мм)`;
}

export interface AsymptoteDiffRow {
  kind: 'same' | 'added' | 'removed';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface AsymptoteLineDiffResult {
  addedCount: number;
  removedCount: number;
  rows: AsymptoteDiffRow[];
  truncated: boolean;
}

/**
 * Self-contained LCS line diff helper for the Asymptote workbench `Diff` tab
 * (keeps `studio-asymptote` decoupled from `ergonomicsBundle`).
 */
export function computeAsymptoteLineDiff(
  baseLf: string,
  targetLf: string,
  maxMatrixCells = 160_000
): AsymptoteLineDiffResult {
  if (baseLf === targetLf) {
    const lines = baseLf.split('\n');
    return {
      addedCount: 0,
      removedCount: 0,
      rows: lines.map((text, idx) => ({
        kind: 'same',
        oldLine: idx + 1,
        newLine: idx + 1,
        text,
      })),
      truncated: false,
    };
  }
  const a = baseLf.split('\n');
  const b = targetLf.split('\n');
  const m = a.length;
  const n = b.length;

  // Fallback to simple prefix/suffix diff on very large files to bound memory.
  if (m * n > maxMatrixCells) {
    let prefix = 0;
    while (prefix < m && prefix < n && a[prefix] === b[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < m - prefix &&
      suffix < n - prefix &&
      a[m - 1 - suffix] === b[n - 1 - suffix]
    ) {
      suffix++;
    }
    const rows: AsymptoteDiffRow[] = [];
    for (let i = 0; i < prefix; i++) {
      rows.push({ kind: 'same', oldLine: i + 1, newLine: i + 1, text: a[i] });
    }
    const removedCount = m - prefix - suffix;
    const addedCount = n - prefix - suffix;
    for (let i = prefix; i < m - suffix; i++) {
      rows.push({ kind: 'removed', oldLine: i + 1, newLine: null, text: a[i] });
    }
    for (let j = prefix; j < n - suffix; j++) {
      rows.push({ kind: 'added', oldLine: null, newLine: j + 1, text: b[j] });
    }
    for (let s = 0; s < suffix; s++) {
      rows.push({
        kind: 'same',
        oldLine: m - suffix + s + 1,
        newLine: n - suffix + s + 1,
        text: a[m - suffix + s],
      });
    }
    return { addedCount, removedCount, rows, truncated: true };
  }

  const dp = new Uint32Array((m + 1) * (n + 1));
  const stride = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i * stride + j] = dp[(i + 1) * stride + j + 1] + 1;
      } else {
        const down = dp[(i + 1) * stride + j];
        const right = dp[i * stride + j + 1];
        dp[i * stride + j] = down >= right ? down : right;
      }
    }
  }

  const rows: AsymptoteDiffRow[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'same', oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
      rows.push({ kind: 'removed', oldLine: i + 1, newLine: null, text: a[i] });
      removedCount++;
      i++;
    } else {
      rows.push({ kind: 'added', oldLine: null, newLine: j + 1, text: b[j] });
      addedCount++;
      j++;
    }
  }
  while (i < m) {
    rows.push({ kind: 'removed', oldLine: i + 1, newLine: null, text: a[i] });
    removedCount++;
    i++;
  }
  while (j < n) {
    rows.push({ kind: 'added', oldLine: null, newLine: j + 1, text: b[j] });
    addedCount++;
    j++;
  }
  return { addedCount, removedCount, rows, truncated: false };
}
