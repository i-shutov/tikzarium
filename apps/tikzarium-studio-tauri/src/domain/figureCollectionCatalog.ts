/**
 * MOD-14 / T8 / LuaLaTeX #65/#68/#86:
 * Unified catalog for browsing the 88 AI88 cases (85 XeLaTeX + 3 explicit LuaLaTeX)
 * and the 103 normative SCI142 requirements (corpus: 142 = 100 AK + 42 Sarov).
 * Derived directly from REQUIREMENTS_AND_FE_LEDGER so IDs and statuses never drift.
 */
import { REQUIREMENTS_AND_FE_LEDGER } from './requirementsLedger';
import type { ImplementationStatus } from './requirementsLedger';

export type FigureCorpusId = 'ai88' | 'sci142';
export type FigureEngineId = 'xelatex' | 'lualatex';

export interface FigureCollectionEntry {
  id: string;
  corpus: FigureCorpusId;
  caseNumber?: string;
  domainRu: string;
  stem: string;
  packagesText: string;
  titleRu: string;
  status: ImplementationStatus;
  requiredEngine: FigureEngineId;
  noteRu: string;
  availabilityNoticeRu?: string;
  filename: string;
}

export interface FigureCollectionSearchFilters {
  corpus?: 'all' | FigureCorpusId;
  engine?: 'all' | FigureEngineId;
  status?: 'all' | ImplementationStatus;
}

export const SCI142_CORPUS_SUMMARY = {
  totalFigures: 142,
  akCount: 100,
  sarovCount: 42,
  requirementCount: 103,
} as const;

export const AI88_LUA_CASE_NUMBERS = new Set<string>(['65', '68', '86']);

const AI88_TITLE_RE = /^Кейс AI88 #(\d{2}) \(([^)]+)\): ([^\s[]+)\s*\[([^\]]+)\]/;

export const AI88_COLLECTION_ENTRIES: FigureCollectionEntry[] = REQUIREMENTS_AND_FE_LEDGER.filter(
  (row) => row.group === 'ai88-cases'
).map((row) => {
  const m = AI88_TITLE_RE.exec(row.titleRu);
  const caseNumber = m?.[1] ?? row.id.replace('AI88-CASE-', '');
  const domainRu = m?.[2] ?? 'Научная графика';
  const stem = m?.[3] ?? row.id.toLowerCase();
  const packagesText = m?.[4] ?? 'tikz';
  const requiredEngine: FigureEngineId = AI88_LUA_CASE_NUMBERS.has(caseNumber)
    ? 'lualatex'
    : 'xelatex';

  let availabilityNoticeRu: string | undefined;
  if (caseNumber === '86') {
    availabilityNoticeRu =
      'Пакет lua-tikz3dtools.sty требует CTAN / TeX Live >= 2024 и отсутствует в штатном TeX Live 2023. ' +
      'Автоустановка запрещена; без установленного пакета сборка честно завершится ошибкой LaTeX.';
  } else if (requiredEngine === 'lualatex') {
    availabilityNoticeRu =
      'Требуется явный профиль LuaLaTeX (без автоматического переключения с XeLaTeX). ' +
      'Проверено с флагом -no-shell-escape на LuaHBTeX 1.17.0 (TeX Live 2023).';
  }

  return {
    id: row.id,
    corpus: 'ai88',
    caseNumber,
    domainRu,
    stem,
    packagesText,
    titleRu: row.titleRu,
    status: row.studioStatus,
    requiredEngine,
    noteRu: row.noteRu,
    availabilityNoticeRu,
    filename: `ai88_${caseNumber}_${stem.replace(/[^a-z0-9_-]/gi, '_')}.tex`,
  };
});

export const SCI142_REQUIREMENT_ENTRIES: FigureCollectionEntry[] = REQUIREMENTS_AND_FE_LEDGER.filter(
  (row) => row.group === 'sci142-reqs'
).map((row) => {
  const parts = row.id.split('-');
  const domainCode = parts[1] ?? 'SCI';
  const domainLabels: Record<string, string> = {
    SCOPE: 'Область (142: 100 AK + 42 Sarov)',
    SRC: 'Исходный код и SourcePatch',
    UI: 'Интерфейс и Инспектор',
    PATH: 'Пути и трансформации TikZ',
    PLOT: 'PGFPlots SC3/AT4',
    GEO: 'Геометрия и пересечения',
    MATH: 'PGF Math и циклы',
    DATA: 'Ресурсы .dat/.csv и зависимости',
    PKG: 'Пакеты и библиотеки',
    BUILD: 'Сборка XeLaTeX / PDF',
    QA: 'Верификация L0–L4',
    PERF: 'Производительность G3',
  };
  return {
    id: row.id,
    corpus: 'sci142',
    domainRu: domainLabels[domainCode] ?? `SCI142 · ${domainCode}`,
    stem: row.id.toLowerCase(),
    packagesText: 'tikz + pgfplots (XeLaTeX)',
    titleRu: row.titleRu,
    status: row.studioStatus,
    requiredEngine: 'xelatex',
    noteRu: row.noteRu,
    filename: `${row.id.toLowerCase()}.tex`,
  };
});

export const ALL_FIGURE_COLLECTION_ENTRIES: FigureCollectionEntry[] = [
  ...AI88_COLLECTION_ENTRIES,
  ...SCI142_REQUIREMENT_ENTRIES,
];

export function buildCollectionEntryTexSource(entry: FigureCollectionEntry): string {
  if (entry.corpus === 'ai88') {
    if (entry.caseNumber === '65') {
      return [
        '% AI88 #65 (lua-midpoint): требует явный профиль LuaLaTeX (-no-shell-escape)',
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{tkz-euclide}',
        '\\usepackage{tkz-elements}',
        '\\begin{document}',
        '\\begin{tkzelements}',
        '  z.A = point:new(0, 0)',
        '  z.B = point:new(4, 0)',
        '  z.C = point:new(1.5, 2.8)',
        '  L.AB = line:new(z.A, z.B)',
        '  z.M = L.AB.mid',
        '\\end{tkzelements}',
        '\\begin{tikzpicture}',
        '  \\tkzGetNodes',
        '  \\tkzDrawPolygon(A,B,C)',
        '  \\tkzDrawPoints(A,B,C,M)',
        '  \\tkzLabelPoints[below](A,M,B)',
        '  \\tkzLabelPoints[above](C)',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (entry.caseNumber === '68') {
      return [
        '% AI88 #68 (lua-graph-layout): требует явный профиль LuaLaTeX (-no-shell-escape)',
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{tikz}',
        '\\usetikzlibrary{graphs,graphdrawing,arrows.meta}',
        '\\usegdlibrary{trees}',
        '\\begin{document}',
        '\\begin{tikzpicture}',
        '  \\graph[tree layout, nodes={draw, circle, minimum size=6mm}, ->] {',
        '    r -> { a -> { c, d }, b }',
        '  };',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (entry.caseNumber === '86') {
      return [
        '% AI88 #86 (lua-surface): требует LuaLaTeX и пакет lua-tikz3dtools (CTAN / TeX Live >= 2024)',
        '% В штатном TeX Live 2023 пакет lua-tikz3dtools.sty отсутствует; автоустановка запрещена.',
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{lua-tikz3dtools}',
        '\\begin{document}',
        '\\begin{tikzpicture}',
        '  \\setobject[',
        '    name={surface},',
        '    object={',
        '      matrix_multiply(xscale(1), matrix_multiply(yscale(1), zscale(1)))',
        '    }',
        '  ]',
        '  \\draw[->] (-2,0,0) -- (2,0,0) node[right] {$x$};',
        '  \\draw[->] (0,-2,0) -- (0,2,0) node[above] {$y$};',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }

    const p = entry.packagesText.toLowerCase();
    if (p.includes('circuitikz')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage[european]{circuitikz}',
        '\\begin{document}',
        '\\begin{circuitikz}',
        '  \\draw (0,0) to[V, l=$U_0$] (0,2.2) to[R, l=$R_1$] (3,2.2) to[C, l=$C_1$] (3,0) -- (0,0);',
        '\\end{circuitikz}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('modiagram')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[border=4pt]{standalone}',
        '\\usepackage{modiagram}',
        '\\usepackage[version=4]{mhchem}',
        '\\begin{document}',
        '\\begin{modiagram}[style=fancy]',
        '  \\atom{left}{1s={0;pair}}',
        '  \\atom{right}{1s={0;pair}}',
        '  \\molecule{1sMO={-1/1;pair,pair}}',
        '\\end{modiagram}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('chemfig') || p.includes('mhchem')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{chemfig}',
        '\\usepackage[version=4]{mhchem}',
        '\\begin{document}',
        '\\begin{tikzpicture}',
        '  \\node (mol) at (0,0) {\\chemfig{*6(-=-(-OH)=-=-)}};',
        '  \\node[below=6mm of mol] {\\ce{C6H5OH + NaOH -> C6H5ONa + H2O}};',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('pgfplots')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{pgfplots}',
        '\\pgfplotsset{compat=1.18}',
        '\\usepgfplotslibrary{fillbetween}',
        '\\begin{document}',
        '\\begin{tikzpicture}',
        '  \\begin{axis}[width=8cm, height=5cm, grid=major, xlabel={$x$}, ylabel={$y$}]',
        '    \\addplot[blue, thick, domain=-3:3, samples=80, name path=A] {exp(-x^2)};',
        '    \\addplot[draw=none, domain=-3:3, name path=B] {0};',
        '    \\addplot[blue!15] fill between[of=A and B, split];',
        '  \\end{axis}',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('tikz-dimline')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{tikz}',
        '\\usepackage{tikz-dimline}',
        '\\begin{document}',
        '\\begin{tikzpicture}',
        '  \\draw[thick] (0,0) rectangle (4,2);',
        '  \\dimline[line style={-latex}] {(0,2.5)}{(4,2.5)}{$40\\,\\text{mm}$};',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('intersections')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{tikz}',
        '\\usetikzlibrary{intersections}',
        '\\begin{document}',
        '\\begin{tikzpicture}',
        '  \\draw[name path=line] (0,0) -- (3,2);',
        '  \\draw[name path=circ] (1.5,1) circle (1);',
        '  \\fill[red, name intersections={of=line and circ, by={I1,I2}}] (I1) circle (2pt) (I2) circle (2pt);',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('tikz-cd')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{tikz-cd}',
        '\\begin{document}',
        '\\begin{tikzcd}',
        '  A \\arrow[r, "f"] \\arrow[d, "g" swap] & B \\arrow[d, "h"] \\\\',
        '  C \\arrow[r, "k"] & D',
        '\\end{tikzcd}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('forest')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{forest}',
        '\\begin{document}',
        '\\begin{forest}',
        '  [S [NP [D] [N]] [VP [V] [NP]]]',
        '\\end{forest}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('tikz-3dplot')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{tikz-3dplot}',
        '\\begin{document}',
        '\\tdplotsetmaincoords{70}{110}',
        '\\begin{tikzpicture}[tdplot_main_coords]',
        '  \\draw[->] (0,0,0) -- (2,0,0) node[anchor=north east] {$x$};',
        '  \\draw[->] (0,0,0) -- (0,2,0) node[anchor=north west] {$y$};',
        '  \\draw[->] (0,0,0) -- (0,0,2) node[anchor=south] {$z$};',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('quantikz')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{quantikz}',
        '\\begin{document}',
        '\\begin{quantikz}',
        '  \\lstick{$\\ket{0}$} & \\gate{H} & \\ctrl{1} & \\meter{} \\\\',
        '  \\lstick{$\\ket{0}$} & \\qw      & \\targ{}  & \\meter{}',
        '\\end{quantikz}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('tkz-euclide')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[tikz,border=4pt]{standalone}',
        '\\usepackage{tkz-euclide}',
        '\\begin{document}',
        '\\begin{tikzpicture}',
        '  \\tkzDefPoint(0,0){A}',
        '  \\tkzDefPoint(4,0){B}',
        '  \\tkzDefPoint(1.2,2.5){C}',
        '  \\tkzDrawPolygon(A,B,C)',
        '  \\tkzDrawPoints(A,B,C)',
        '\\end{tikzpicture}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('tikz-timing')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[border=4pt]{standalone}',
        '\\usepackage{tikz-timing}',
        '\\begin{document}',
        '\\begin{tikztimingtable}',
        '  CLK & 8{c} \\\\',
        '  DAT & H 2L 2H 3L \\\\',
        '\\end{tikztimingtable}',
        '\\end{document}',
        '',
      ].join('\n');
    }
    if (p.includes('pgfgantt')) {
      return [
        `% ${entry.id}: ${entry.stem} (${entry.packagesText})`,
        '\\documentclass[border=4pt]{standalone}',
        '\\usepackage{pgfgantt}',
        '\\begin{document}',
        '\\begin{ganttchart}{1}{6}',
        '  \\gantttitlelist{1,...,6}{1} \\\\',
        '  \\ganttbar{Этап 1}{1}{3} \\\\',
        '  \\ganttbar{Этап 2}{3}{6}',
        '\\end{ganttchart}',
        '\\end{document}',
        '',
      ].join('\n');
    }
  }

  return [
    `% ${entry.id}: ${entry.titleRu}`,
    '\\documentclass[tikz,border=4pt]{standalone}',
    '\\usepackage{tikz}',
    '\\usetikzlibrary{arrows.meta,positioning}',
    '\\begin{document}',
    '\\begin{tikzpicture}',
    '  \\draw[help lines, gray!30] (0,0) grid (5,3);',
    '  \\draw[-{Stealth[length=4pt,width=2.5pt]}, thick] (0.5,0.5) -- (4.2,2.4);',
    `  \\node[above] at (2.3,1.5) {\\texttt{${entry.id}}};`,
    '\\end{tikzpicture}',
    '\\end{document}',
    '',
  ].join('\n');
}

export function searchFigureCollection(
  query: string,
  filters: FigureCollectionSearchFilters = {}
): FigureCollectionEntry[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return ALL_FIGURE_COLLECTION_ENTRIES.filter((entry) => {
    if (filters.corpus && filters.corpus !== 'all' && entry.corpus !== filters.corpus) {
      return false;
    }
    if (filters.engine && filters.engine !== 'all' && entry.requiredEngine !== filters.engine) {
      return false;
    }
    if (filters.status && filters.status !== 'all' && entry.status !== filters.status) {
      return false;
    }
    if (tokens.length === 0) return true;
    const haystack = [
      entry.id,
      entry.caseNumber ?? '',
      entry.domainRu,
      entry.stem,
      entry.packagesText,
      entry.titleRu,
      entry.noteRu,
      entry.requiredEngine,
      entry.filename,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}
