import { computeSourceDigest } from './sourceDigest';

export type AsymptoteTexBackendId = 'xelatex' | 'lualatex' | 'none';

export interface AsymptotePresetSpec {
  id: string;
  labelRu: string;
  shortHintRu: string;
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
];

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
  currentBackend: AsymptoteTexBackendId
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
