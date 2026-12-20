#!/usr/bin/env python3
"""Read-only deterministic extractor for TikZ figures in Q:\\iwork-sci.GL\\science-work\\courses.

Outputs:
  fixtures/courses-tikz/<course>/<sample_id>.tex   (self-contained standalone XeLaTeX samples)
  fixtures/courses-tikz/<course>/data/...          (referenced CSV/DAT tables only)
  fixtures/courses-tikz/registry.json              (full sample & exclusion ledger)
  fixtures/courses-tikz/registry.csv               (flat registry table)
  fixtures/courses-tikz/packages_summary.json      (raw + sample package/library/font/macro counts)

Never modifies the external courses directory and never copies font binaries.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

DEFAULT_COURSES_ROOT = Path(r"Q:\iwork-sci.GL\science-work\courses")
DEFAULT_OUT_DIR = Path("fixtures/courses-tikz")
FSL_CSV_RECOVERY_REVS = (
    "fa39ed9198995bc7b01879f218505557d9393caa~1",
    "e90c5dc179b4~1",
)
COURSES = ("fsl-course", "usp-course", "lsm-course", "qm-seminars", "course-template")
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "target", ".obsidian"}
TEX_EXTS = {".tex", ".tikz", ".sty", ".cls"}

TIKZ_ENV_RE = re.compile(r"\\begin\{tikzpicture\}(.*?)\\end\{tikzpicture\}", re.DOTALL)
PKG_RE = re.compile(r"\\usepackage(?:\[([^\]]*)\])?\{([^}]+)\}")
TLIB_RE = re.compile(r"\\usetikzlibrary\{([^}]+)\}")
PLIB_RE = re.compile(r"\\usepgfplotslibrary\{([^}]+)\}")
FONT_RE = re.compile(r"\\set(?:main|sans|mono|math)font(?:\[[^\]]*\])?\{([^}]+)\}")
NEWFONT_RE = re.compile(r"\\newfontfamily\\[A-Za-z]+(?:\[[^\]]*\])?\{([^}]+)\}")
TABLE_RE = re.compile(r"table(?:\[[^\]]*\])?\s*\{([^}]+)\}")
INC_RE = re.compile(r"\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}")
AXIS_RE = re.compile(
    r"\\begin\{(?:axis|semilogyaxis|semilogxaxis|loglogaxis|polaraxis|groupplot)\}"
)
THREE_D_RE = re.compile(
    r"\\tdplotsetmaincoords|\\begin\{axis\}\[[^\]]*(?:view|surf|mesh|plot3)|\\addplot3\b|\bcanvas is [xyz]{2} plane|\b3d\b"
)
BEAMER_PAGE_RE = re.compile(r"\bcurrent page\b|\bremember picture\b")
INLINE_MACRO_ARG_RE = re.compile(r"#[1-9]")

# Known course palette + utility macros extracted from the actual course .sty / preamble files
COMMON_MSU_PREAMBLE = r"""% Course palette & shared styles (derived from course-koma.sty & beamercolorthemeCourseScience.sty)
\definecolor{ScienceBG}{HTML}{FAF7F0}
\definecolor{ScienceHeaderBG}{HTML}{FAF7F0}
\definecolor{ScienceSurface}{HTML}{F5F0E6}
\definecolor{ScienceTitle}{HTML}{162E52}
\definecolor{ScienceDeep}{HTML}{102342}
\definecolor{ScienceFooterBG}{HTML}{162E52}
\definecolor{ScienceFooterFG}{HTML}{FFFFFF}
\definecolor{ScienceFG}{HTML}{1E2530}
\definecolor{ScienceMuted}{HTML}{5A6577}
\definecolor{SciencePlotA}{HTML}{1E5B88}
\definecolor{SciencePlotB}{HTML}{B85022}
\definecolor{SciencePlotC}{HTML}{16735F}
\definecolor{ScienceAlert}{HTML}{A62B2B}
\definecolor{ScienceRefBadge}{HTML}{C48B14}
\definecolor{ScienceRule}{HTML}{DBD2C2}
\definecolor{ScienceBadgeWarm}{HTML}{FFF1BF}
\definecolor{ScienceBadgeCool}{HTML}{DDEED3}
\definecolor{SciencePaleAlert}{HTML}{FDF2F2}
\definecolor{SciencePaleBlue}{HTML}{EEF4FA}
\definecolor{SciencePaleTeal}{HTML}{EDF7F4}
\definecolor{CourseNavy}{HTML}{162E52}
\definecolor{CourseDeep}{HTML}{102342}
\definecolor{CourseBlue}{HTML}{1E5B88}
\definecolor{CourseTerra}{HTML}{B85022}
\definecolor{CourseTeal}{HTML}{16735F}
\definecolor{CourseSurf}{HTML}{F5F0E6}
\definecolor{CourseWarm}{HTML}{FAF7F0}
\definecolor{CourseRule}{HTML}{DBD2C2}
\definecolor{CourseMuted}{HTML}{5A6577}
\definecolor{CourseInk}{HTML}{1E2530}
\definecolor{CourseAlert}{HTML}{A62B2B}
\definecolor{MSUSlideGreen}{HTML}{169C4B}
\definecolor{MSUStickyBg}{HTML}{FFFBEB}
\definecolor{FslOrange}{HTML}{DC5A08}
\definecolor{FslOrangeDeep}{HTML}{A84000}
\definecolor{FslOrangeTrack}{HTML}{FBD7B5}
\definecolor{PalIdeaBg}{HTML}{E4F7F4}
\definecolor{PalIdeaAcc}{HTML}{0D7A6F}
\definecolor{PalSlideBg}{HTML}{FDECEC}
\definecolor{PalSlideAcc}{HTML}{B52323}
\definecolor{PalThmBg}{HTML}{E8EEF8}
\definecolor{PalThmAcc}{HTML}{1B3A6B}
\definecolor{PalQualBg}{HTML}{E3F4FD}
\definecolor{PalQualAcc}{HTML}{0284C7}
\definecolor{PalExpBg}{HTML}{FEF7DB}
\definecolor{PalExpAcc}{HTML}{A16207}
\definecolor{PalHistBg}{HTML}{F3ECFA}
\definecolor{PalHistAcc}{HTML}{6B3FA0}
\definecolor{PalAppBg}{HTML}{E8F6E9}
\definecolor{PalAppAcc}{HTML}{2E7D32}
\definecolor{PalEstBg}{HTML}{F6EFE6}
\definecolor{PalEstAcc}{HTML}{7C4A1D}
\definecolor{PalWarnBg}{HTML}{FDECE4}
\definecolor{PalWarnAcc}{HTML}{C84B11}
\definecolor{PalWLBg}{HTML}{F1F3F6}
\definecolor{PalWLAcc}{HTML}{374151}
\definecolor{PalLecBg}{HTML}{FCEAF3}
\definecolor{PalLecAcc}{HTML}{A62666}
\colorlet{MSUNavy}{CourseNavy}
\colorlet{MSUBlue}{CourseBlue}
\colorlet{MSUTerra}{CourseTerra}
\colorlet{MSUTeal}{CourseTeal}
\colorlet{MSUSurf}{CourseSurf}
\colorlet{MSUWarm}{CourseWarm}
\colorlet{MSURule}{CourseRule}
\colorlet{MSUMuted}{CourseMuted}
\colorlet{MSUInk}{CourseInk}
\colorlet{MSUAlert}{CourseAlert}
\definecolor{OlyaNavy}{HTML}{182B43}
\definecolor{OlyaTeal}{HTML}{087E87}
\definecolor{OlyaGold}{HTML}{B77917}
\definecolor{OlyaCoral}{HTML}{BC454A}
\definecolor{OlyaViolet}{HTML}{6950A1}
\definecolor{OlyaInk}{HTML}{253346}
\definecolor{OlyaMuted}{HTML}{596777}
\definecolor{OlyaPaper}{HTML}{FAFBFD}
\definecolor{OlyaSoft}{HTML}{EEF3F7}
\definecolor{OlyaRule}{HTML}{D9E0E6}
\definecolor{Ink}{HTML}{242933}
\definecolor{Navy}{HTML}{1B365D}
\definecolor{Blue}{HTML}{1E5B88}
\definecolor{Orange}{HTML}{B85022}
\definecolor{Green}{HTML}{16735F}
\definecolor{Muted}{HTML}{5C6470}
\definecolor{Rule}{HTML}{C9BFA9}
\definecolor{Surface}{HTML}{F4EEE2}
\definecolor{CodeBg}{HTML}{F8FAFC}
\definecolor{CodeHeadBg}{HTML}{EBF1F6}
\definecolor{CodeFrame}{HTML}{C2D1DE}
\definecolor{CodeInk}{HTML}{1E293B}
\definecolor{CodeKw}{HTML}{6B21A8}
\definecolor{CodeFn}{HTML}{0369A1}
\definecolor{CodeStr}{HTML}{15803D}
\definecolor{CodeNum}{HTML}{B45309}
\definecolor{CodeCmt}{HTML}{5E7185}
\providecommand{\dif}{\mathrm{d}}
\providecommand{\dd}{\mathop{}\!\mathrm{d}}
\providecommand{\ee}{\mathrm{e}}
\providecommand{\ii}{\mathrm{i}}
\providecommand{\bfr}{\mathbf{r}}
\providecommand{\bfk}{\mathbf{k}}
\providecommand{\bfn}{\mathbf{n}}
\providecommand{\RePart}{\operatorname{Re}}
\providecommand{\ImPart}{\operatorname{Im}}
\providecommand{\arctg}{\operatorname{arctg}}
\providecommand{\arcch}{\operatorname{arcch}}
\providecommand{\CourseSans}{\sffamily}
\providecommand{\ScienceSans}{\sffamily}
\providecommand{\CourseTableNum}{}
\providecommand{\ScienceTableNum}{}
\providecommand{\TNum}[1]{#1}
\providecommand{\ket}[1]{\lvert #1\rangle}
\providecommand{\bra}[1]{\langle #1\rvert}
\providecommand{\braket}[2]{\langle #1\vert #2\rangle}
\providecommand{\avg}[1]{\langle #1\rangle}
\providecommand{\symbf}[1]{\boldsymbol{#1}}
\providecommand{\gauss}[2]{1/(#2*sqrt(2*pi))*exp(-((x-#1)^2)/(2*#2^2))}
\pgfmathdeclarefunction{gauss}{3}{%
  \pgfmathparse{1/(#3*sqrt(2*pi))*exp(-((#1-#2)^2)/(2*#3^2))}%
}
\tikzset{
  >=Stealth,
  lbl/.style={font=\sffamily\fontsize{7.8}{9.4}\selectfont, text=ScienceFG},
  lblB/.style={font=\sffamily\bfseries\fontsize{8.2}{9.8}\selectfont, text=ScienceTitle},
  smalllbl/.style={font=\sffamily\fontsize{7.2}{8.6}\selectfont, text=ScienceMuted},
  boxcard/.style={draw=ScienceRule, fill=ScienceBG, rounded corners=2pt, line width=0.5pt},
  optic/.style={draw=ScienceTitle, fill=SciencePlotA!18, line width=0.7pt},
  mirror/.style={draw=ScienceTitle, fill=ScienceTitle!25, line width=0.8pt},
  arr/.style={-{Latex[length=2.2mm,width=1.5mm]}},
  ray/.style={arr,line width=1.0pt},
  axis/.style={arr,draw=Ink},
  small/.style={font=\sffamily\fontsize{8.5}{10.5}\selectfont},
  tinylabel/.style={font=\sffamily\fontsize{7.8}{9.4}\selectfont},
  title/.style={text=Navy,font=\sffamily\bfseries\fontsize{11}{13}\selectfont},
  box/.style={draw=Rule,rounded corners=1.3mm,fill=Surface,align=center,inner sep=6pt},
  add reference/.style={insert path={%
    coordinate [pos=0,xshift=-0.5\pgflinewidth,yshift=-0.5\pgflinewidth] (#1 south west)
    coordinate [pos=0,xshift=-0.5\pgflinewidth,yshift=0.5\pgflinewidth] (#1 north west)
    coordinate [pos=0,xshift=0.5\pgflinewidth,yshift=0.5\pgflinewidth] (#1 north east)
    coordinate [pos=0,xshift=0.5\pgflinewidth,yshift=-0.5\pgflinewidth] (#1 south east)
  }}
}"""

OLYA_AXIS_STYLE = r"""\pgfplotsset{olyaaxis/.style={axis background/.style={fill=OlyaPaper},
  axis lines=left,grid=major,grid style={OlyaRule,thin},
  ticklabel style={font=\small,color=OlyaMuted},label style={font=\small,color=OlyaNavy},
  legend style={font=\scriptsize,fill=white,draw=OlyaRule,rounded corners=1pt},
  width=120mm,height=64mm,scale only axis=false,
  line join=round,clip=true,filter discard warning=false}}"""

# Library feature detectors (applied directly to each figure body)
LIB_DETECTORS: list[tuple[str, re.Pattern[str]]] = [
    ("arrows.meta", re.compile(r"\b(?:Stealth|Latex|Triangle|Circle|Square|Bar|Bracket|Straight Barb|Rays|Kite|Diamond|Hooks)\b|\b>=Stealth|\b>=Latex")),
    ("calc", re.compile(r"\(\$[^$]+\$\)|!\s*[0-9.]+\s*!|let\s+\\p")),
    ("positioning", re.compile(r"\b(?:above|below|left|right|above left|above right|below left|below right)\s*=\s*[^,\]]*\bof\b|\bpositioning\b")),
    ("patterns.meta", re.compile(r"\bLines\[|\bDots\[|\bHatch\[|\bCrossHatch\[|patterns\.meta")),
    ("patterns", re.compile(r"\bpattern\s*=")),
    ("decorations.pathmorphing", re.compile(r"\b(?:snake|zigzag|coil|random steps|bumps|saw|bent)\b")),
    ("decorations.pathreplacing", re.compile(r"\b(?:brace|ticks|border|show path construction|expanding waves)\b")),
    ("decorations.markings", re.compile(r"\bmarkings\b|postaction=\{decorate|mark=at position|mark=between positions")),
    ("shapes.geometric", re.compile(r"\b(?:diamond|trapezium|parallelogram|regular polygon|cylinder|semicircle|isosceles triangle|ellipse)\b")),
    ("shapes.arrows", re.compile(r"\bsingle arrow\b|\bdouble arrow\b|\barrow box\b")),
    ("fit", re.compile(r"\bfit\s*=")),
    ("backgrounds", re.compile(r"\bon background layer\b|\bshow background rectangle\b|\bbackground rectangle\b")),
    ("3d", re.compile(r"\bcanvas is [xyz]{2} plane\b|\bxyz cylindrical cs\b")),
    ("angles", re.compile(r"\bpic\s*\[[^\]]*\]\s*\{angle\b|\bpic\s*\{angle\b|\bpic\s*\[[^\]]*\]\s*\{right angle\b|\bpic\s*\{right angle\b")),
    ("quotes", re.compile(r'\bangle\s*=|"[^"]*"\s*(?:=|above|below|left|right|sloped|pos)')),
    ("intersections", re.compile(r"\bname path\b|\bname intersections\b")),
    ("matrix", re.compile(r"\bmatrix of\b|\\matrix\b")),
    ("shadings", re.compile(r"\bball color\b|\btop color\b|\bleft color\b|\binner color\b")),
    ("spy", re.compile(r"\bspy\b")),
]

PGFPLOTS_LIB_DETECTORS: list[tuple[str, re.Pattern[str]]] = [
    ("groupplots", re.compile(r"\\begin\{groupplot\}|\\nextgroupplot\b")),
    ("fillbetween", re.compile(r"\bfill between\b|\bname path\s*=")),
    ("statistics", re.compile(r"\bboxplot\b|\bhist\b")),
    ("polar", re.compile(r"\\begin\{polaraxis\}")),
    ("colorbrewer", re.compile(r"\bcolorbrewer\b|\bcycle list/Set")),
]

PKG_DETECTORS: list[tuple[str, re.Pattern[str]]] = [
    ("pgfplots", re.compile(r"\\begin\{(?:axis|semilogyaxis|semilogxaxis|loglogaxis|polaraxis|groupplot)\}|\\addplot3?\b|\\pgfplotsset\b")),
    ("tikz-3dplot", re.compile(r"\\tdplotsetmaincoords|\\tdplot|tdplot_main_coords|tdplot_rotated_coords")),
    ("tikz-dimline", re.compile(r"\\dimline\b")),
    ("physics", re.compile(r"\\(?:bra|ket|braket|ev|mel|dv|pdv|grad|curl|div|abs|norm|comm|acomm|qq|qb|qty|vu|vb)\b")),
    ("siunitx", re.compile(r"\\(?:SI|si|num|qty|unit|ang)\b")),
    ("booktabs", re.compile(r"\\(?:toprule|midrule|bottomrule)\b")),
    ("array", re.compile(r"\\begin\{tabular\}")),
    ("adjustbox", re.compile(r"\\adjustbox\b")),
    ("tcolorbox", re.compile(r"\\begin\{tcolorbox\}")),
]

# Expressive-feature detectors for minimal set-cover test selection
FEATURE_CONSTRUCTS: list[tuple[str, re.Pattern[str]]] = [
    ("pkg:pgfplots", re.compile(r"\\usepackage\{pgfplots\}")),
    ("pkg:tikz-3dplot", re.compile(r"\\usepackage\{tikz-3dplot\}")),
    ("pkg:tikz-dimline", re.compile(r"\\usepackage\{tikz-dimline\}")),
    ("pkg:physics", re.compile(r"\\usepackage\{physics\}")),
    ("pkg:siunitx", re.compile(r"\\usepackage\{siunitx\}")),
    ("pkg:booktabs", re.compile(r"\\usepackage\{booktabs\}")),
    ("pkg:array_tabular", re.compile(r"\\begin\{tabular\}")),
    ("pkg:adjustbox", re.compile(r"\\adjustbox\b")),
    ("pgf:axis", re.compile(r"\\begin\{axis\}")),
    ("pgf:groupplot", re.compile(r"\\begin\{groupplot\}")),
    ("pgf:semilogyaxis", re.compile(r"\\begin\{semilogyaxis\}")),
    ("pgf:semilogxaxis", re.compile(r"\\begin\{semilogxaxis\}")),
    ("pgf:loglogaxis", re.compile(r"\\begin\{loglogaxis\}")),
    ("pgf:polaraxis", re.compile(r"\\begin\{polaraxis\}")),
    ("pgf:addplot_expr", re.compile(r"\\addplot3?(?:\[[^\]]*\])?\s*(?:\{[^}]+\}|\([^)]+\))")),
    ("pgf:addplot_table_csv", re.compile(r"\\addplot3?(?:\[[^\]]*\])?\s*table")),
    ("pgf:addplot_coords", re.compile(r"\\addplot3?(?:\[[^\]]*\])?\s*coordinates")),
    ("pgf:addplot3_surf_mesh", re.compile(r"\\addplot3\b|\bsurf\b|\bmesh\b")),
    ("pgf:fillbetween", re.compile(r"\bfill between\b")),
    ("pgf:axis_cs", re.compile(r"\baxis cs:")),
    ("pgf:rel_axis_cs", re.compile(r"\brel axis cs:")),
    ("pgf:legend", re.compile(r"\\addlegendentry|\\legend\{")),
    ("pgf:colorbar_colormap", re.compile(r"\bcolorbar\b|\bcolormap\b")),
    ("pgf:ybar_xbar", re.compile(r"\b[xy]bar\b|\bconst plot\b|\bcomb\b")),
    ("pgf:extra_ticks_nodes", re.compile(r"\bextra [xy] ticks\b|\bxticklabels\b|\byticklabels\b")),
    ("tikz:line_segment", re.compile(r"--")),
    ("tikz:orthogonal_hv_vh", re.compile(r"-\||\|-")),
    ("tikz:rectangle", re.compile(r"\brectangle\b")),
    ("tikz:circle_ellipse", re.compile(r"\b(?:circle|ellipse)\b")),
    ("tikz:arc", re.compile(r"\barc\s*(?:\(|\[)")),
    ("tikz:bezier_controls", re.compile(r"\.\.\s*controls\b")),
    ("tikz:to_bend_out_in", re.compile(r"\bto\s*\[[^\]]*(?:bend|out=|in=|looseness)")),
    ("tikz:plot_smooth_expr", re.compile(r"\bplot\s*(?:\[[^\]]*\])?\s*(?:\(|coordinates)")),
    ("tikz:cycle_closed", re.compile(r"--\s*cycle\b")),
    ("tikz:grid", re.compile(r"\bgrid\b")),
    ("tikz:node_multiline_align", re.compile(r"\\node[^\n;]*\\\\")),
    ("tikz:node_pin_label", re.compile(r"\b(?:pin|label)\s*=")),
    ("tikz:coordinate_named", re.compile(r"\\coordinate\b")),
    ("tikz:shade_gradient", re.compile(r"\\shade|\\shadedraw|\bleft color=|\btop color=|\bball color=|\binner color=")),
    ("tikz:pattern_hatch", re.compile(r"\bpattern\s*=")),
    ("tikz:pattern_meta", re.compile(r"\b(?:Lines|Dots|Hatch|CrossHatch)\[")),
    ("tikz:clip", re.compile(r"\\clip\b")),
    ("tikz:scope_transform", re.compile(r"\\begin\{scope\}")),
    ("tikz:background_layer", re.compile(r"\\begin\{pgfonlayer\}|\bon background layer\b")),
    ("tikz:bounding_box_control", re.compile(r"\buse as bounding box\b|\\useasboundingbox|\\begin\{pgfinterruptboundingbox\}")),
    ("tikz:foreach_loop", re.compile(r"\\foreach\b")),
    ("tikz:pgfmath_macro", re.compile(r"\\pgfmathsetmacro|\\pgfmathparse|\\pgfmathresult")),
    ("tikz:calc_expr", re.compile(r"\(\$[^$]+\$\)|!\s*[0-9.]+\s*!")),
    ("tikz:let_path", re.compile(r"\blet\s+\\p")),
    ("tikz:intersections", re.compile(r"\bname path=|\bname intersections=")),
    ("tikz:pic_angle", re.compile(r"\bpic\s*(?:\[[^\]]*\])?\s*\{(?:right )?angle\b")),
    ("tikz:dimline", re.compile(r"\\dimline\b")),
    ("tikz:matrix_layout", re.compile(r"\\matrix\b|\bmatrix of\b")),
    ("tikz:fit_group", re.compile(r"\bfit\s*=")),
    ("tikz:decor_brace", re.compile(r"\bbrace\b")),
    ("tikz:decor_wave_snake_zigzag_coil", re.compile(r"\b(?:snake|zigzag|coil|saw|bumps)\b")),
    ("tikz:decor_markings", re.compile(r"\bmarkings\b|\bmark=at position\b")),
    ("tikz:shapes_geometric", re.compile(r"\b(?:diamond|trapezium|parallelogram|regular polygon|cylinder|isosceles triangle|semicircle)\b")),
    ("tikz:shapes_arrows", re.compile(r"\b(?:single arrow|double arrow|arrow box)\b")),
    ("tikz:3d_canvas_plane", re.compile(r"\bcanvas is [xyz]{2} plane\b")),
    ("tikz:3d_tdplot", re.compile(r"\\tdplotsetmaincoords|\\tdplot")),
    ("text:cyrillic", re.compile(r"[А-Яа-яЁё]")),
    ("text:math_display_or_frac", re.compile(r"\\(?:frac|dfrac|int|sum|prod|sqrt|partial|hbar|mathcal|mathbb)\b")),
    ("text:siunitx_qty", re.compile(r"\\(?:SI|si|qty|unit|num)\b")),
    ("text:opacity_transparency", re.compile(r"\b(?:opacity|fill opacity|draw opacity)\s*=")),
    ("text:dash_pattern", re.compile(r"\b(?:dashed|dotted|densely dashed|loosely dashed|dash pattern)\b")),
]

def collapse_blank_lines_in_brackets(body: str) -> str:
    """Remove empty lines inside [...] option lists (e.g. legacy Overleaf axis options)."""
    def _clean(match: re.Match[str]) -> str:
        inner = match.group(0)
        return re.sub(r"\n(?:[ \t]*\n)+", "\n", inner)
    return re.sub(r"\[[^\[\]]*\]", _clean, body)

def extract_expressive_features(body: str, packages: set[str], tlibs: set[str], plibs: set[str]) -> set[str]:
    feats: set[str] = set()
    for lib in tlibs:
        feats.add(f"tlib:{lib}")
    for plib in plibs:
        feats.add(f"plib:{plib}")
    for pkg in packages:
        feats.add(f"pkg:{pkg}")
    for name, pat in FEATURE_CONSTRUCTS:
        if name.startswith("pkg:"):
            continue
        if pat.search(body):
            feats.add(name)
    return feats

def compute_minimal_covering_set(records: list[dict]) -> list[str]:
    """Greedy weighted set cover + reverse-redundancy pruning over all expressive features and courses."""
    all_features: set[str] = set()
    feat_freq: Counter[str] = Counter()
    for r in records:
        for f in r["features"]:
            all_features.add(f)
            feat_freq[f] += 1

    uncovered_features = set(all_features)
    uncovered_courses = {r["course"] for r in records}
    selected: list[str] = []
    rec_by_id = {r["id"]: r for r in records}

    while uncovered_features or uncovered_courses:
        best_id: str | None = None
        best_score: tuple = (-1,)
        for r in records:
            sid = r["id"]
            if sid in selected:
                continue
            # Prefer clean samples without raw macro-definition parameters or undefined course-doc helpers
            clean_penalty = 0 if not r["has_macro_artifact"] else -1000
            gain_f = len(r["features"] & uncovered_features)
            gain_c = 1 if r["course"] in uncovered_courses else 0
            if gain_f == 0 and gain_c == 0:
                continue
            rarity = sum(1.0 / feat_freq[f] for f in (r["features"] & uncovered_features))
            tier_bonus = 1 if r["tier"] == "A_canonical" else 0
            score = (clean_penalty, gain_f + gain_c * 2, rarity, tier_bonus, -r["est_bytes"])
            if best_id is None or score > best_score:
                best_id = sid
                best_score = score
        if best_id is None:
            break
        selected.append(best_id)
        uncovered_features -= rec_by_id[best_id]["features"]
        uncovered_courses.discard(rec_by_id[best_id]["course"])

    # Reverse-redundancy pruning (drop any selected sample whose features & course are covered by the rest)
    pruned = list(selected)
    for sid in reversed(list(selected)):
        others = [x for x in pruned if x != sid]
        cov_f: set[str] = set()
        cov_c: set[str] = set()
        for o in others:
            cov_f |= rec_by_id[o]["features"]
            cov_c.add(rec_by_id[o]["course"])
        if cov_f >= all_features and cov_c >= {r["course"] for r in records}:
            pruned = others
    return pruned

UNICODE_MATH_CHARS = set("ℏℓ∂∇∑∏∫∞±×÷·≤≥≠≈≡∝→←↔⇒⇔αβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΥΦΨΩ∈∉⊂⊃∪∩∀∃∅′″⟨⟩‖℃°μÅ")


def read_text_smart(path: Path) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1251", "latin-1"):
        try:
            return path.read_text(encoding=enc)
        except UnicodeDecodeError:
            continue
    return path.read_text(encoding="latin-1", errors="replace")


def strip_comments(txt: str) -> str:
    # Keep \% intact
    return re.sub(r"(?<!\\)%.*", "", txt)


def slugify(value: str) -> str:
    s = re.sub(r"[^A-Za-z0-9._-]+", "_", value).strip("._-")
    return s[:72] if s else "fig"


def extract_balanced_defs(text: str, macro_names: set[str]) -> list[str]:
    """Extract simple single-line \\definecolor / \\colorlet / \\providecommand / \\newcommand defs from a standalone preamble."""
    kept: list[str] = []
    seen_defs: set[str] = set()
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("%"):
            continue
        if any(
            line.startswith(prefix)
            for prefix in (
                "\\definecolor{",
                "\\colorlet{",
                "\\DeclareMathOperator",
            )
        ):
            m = re.match(r"\\(?:definecolor|colorlet|DeclareMathOperator\*?)\{([^}]+)\}", line)
            if m and m.group(1) not in seen_defs and m.group(1) not in ("\\arctg", "\\arcch", "\\RePart", "\\ImPart"):
                seen_defs.add(m.group(1))
                kept.append(line)
        elif re.match(r"\\(?:providecommand|newcommand|renewcommand)\{\\[A-Za-z]+\}", line):
            # Only copy single-line complete definitions (balanced braces)
            if line.count("{") == line.count("}"):
                m = re.match(r"\\(?:providecommand|newcommand|renewcommand)\{\\([A-Za-z]+)\}", line)
                if m and m.group(1) not in macro_names and m.group(1) not in ("qty", "unit", "dif", "dd", "ee", "ii", "bfr", "bfk", "bfn", "RePart", "ImPart", "arctg", "arcch"):
                    macro_names.add(m.group(1))
                    # Replace \newcommand with \providecommand to avoid collisions
                    safe_line = re.sub(r"^\\(?:newcommand|renewcommand)", r"\\providecommand", line)
                    kept.append(safe_line)
    return kept


def classify_tier(rel: str) -> tuple[str, str | None]:
    r = rel.replace("\\", "/")
    if r.endswith((".sty", ".cls")):
        return "excluded", "style_theme_file"
    if r.startswith("build/"):
        return "excluded", "build_artifact"
    if "/_archive/" in f"/{r}/":
        return "excluded", "archive_legacy"
    if "/design-variants/" in f"/{r}/":
        return "excluded", "design_variant_sandbox"
    if "/insights/evidence/" in f"/{r}/":
        return "excluded", "qa_evidence_snapshot"
    if "/inline-tikz-previews/" in f"/{r}/":
        return "excluded", "generated_inline_preview"
    if "/evidence/course_integration/" in f"/{r}/":
        return "excluded", "generated_variant_snapshot"
    if "/editions/av-slides/source/tikz/" in f"/{r}/":
        return "B_editions_tikz", None
    if "/editions/" in f"/{r}/":
        return "excluded", "edition_slide_wrapper"
    if "/originals/" in f"/{r}/":
        return "B_originals", None
    if r.startswith("course-template/guide/"):
        return "B_guide", None
    return "A_canonical", None


def build_course_csv_index(courses_root: Path) -> dict[str, dict[str, list[Path]]]:
    idx: dict[str, dict[str, list[Path]]] = {}
    for course in COURSES:
        cdict: dict[str, list[Path]] = defaultdict(list)
        croot = courses_root / course
        if not croot.exists():
            idx[course] = cdict
            continue
        for dirpath, dirnames, filenames in os.walk(croot):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            parts_set = set(Path(dirpath).parts)
            if "_archive" in parts_set or "evidence" in parts_set:
                continue
            for fn in filenames:
                if fn.lower().endswith((".csv", ".dat", ".tsv")):
                    cdict[fn.lower()].append(Path(dirpath) / fn)
        idx[course] = cdict
    return idx


def recover_fsl_git_csv(
    fsl_root: Path, table_rel: str, dest: Path, cache: dict[tuple[str, str], bytes | None]
) -> str | None:
    """Read-only git show from known FSL_CSV_RECOVERY_REVS to recover deleted CSVs."""
    rel_clean = table_rel.replace("\\", "/").lstrip("./")
    candidates = [
        f"source/{rel_clean}",
        f"source/data/{rel_clean.removeprefix('data/')}",
    ]
    for rev in FSL_CSV_RECOVERY_REVS:
        for git_path in candidates:
            key = (rev, git_path)
            if key in cache:
                blob = cache[key]
            else:
                proc = subprocess.run(
                    ["git", "-C", str(fsl_root), "show", f"{rev}:{git_path}"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
                blob = proc.stdout if proc.returncode == 0 and proc.stdout else None
                cache[key] = blob
            if blob is not None:
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(blob)
                return rev
    return None


def resolve_and_copy_tables(
    course: str,
    courses_root: Path,
    source_file: Path,
    body: str,
    course_out_dir: Path,
    csv_index: dict[str, dict[str, list[Path]]],
    git_cache: dict[str, bytes | None],
) -> tuple[list[dict[str, str]], list[str]]:
    copied: list[dict[str, str]] = []
    unresolved: list[str] = []
    seen_refs: set[str] = set()
    for m in TABLE_RE.finditer(body):
        raw_ref = m.group(1).strip()
        if not raw_ref or raw_ref in seen_refs:
            continue
        seen_refs.add(raw_ref)

        # Expand \QMDataPath macro (qm-seminars) to portable relative path data/
        raw_ref = re.sub(r"\\QMDataPath\s*", "data/", raw_ref)
        # Expand \foreach wildcard like data/scattering_length_\j.csv
        refs_to_resolve: list[tuple[str, Path | None]] = []
        if "\\" in raw_ref:
            pat_name = Path(re.sub(r"\\[A-Za-z]+", "*", raw_ref)).name
            hits = sorted(
                h for h in (courses_root / course).rglob(pat_name)
                if "_archive" not in h.parts and "evidence" not in h.parts and h.is_file()
            )
            # Filter to sibling directory when possible
            sibling_dir = (source_file.parent / Path(raw_ref).parent).resolve()
            narrowed = [h for h in hits if h.parent.resolve() == sibling_dir]
            use_hits = narrowed or hits
            if not use_hits:
                unresolved.append(raw_ref)
                continue
            for h in use_hits:
                rel_dest = str(Path(raw_ref).parent / h.name).replace("\\", "/")
                refs_to_resolve.append((rel_dest, h))
        else:
            cands = [
                source_file.parent / raw_ref,
                source_file.parent.parent / raw_ref,
                courses_root / course / "source" / raw_ref,
                courses_root / course / "source" / "figures" / raw_ref,
                courses_root / course / "source" / "data" / raw_ref,
                courses_root / course / "source" / "data" / "usp_redraws_20261130" / raw_ref,
            ]
            found = next((c for c in cands if c.is_file()), None)
            if not found:
                hits = csv_index.get(course, {}).get(Path(raw_ref).name.lower(), [])
                found = sorted(hits, key=lambda p: ("_context" in p.parts, len(p.parts)))[0] if hits else None
            refs_to_resolve.append((raw_ref.replace("\\", "/"), found))

        for rel_dest, src_path in refs_to_resolve:
            rel_dest = rel_dest.lstrip("./")
            rel_path_obj = Path(rel_dest)
            if rel_path_obj.is_absolute() or ".." in rel_path_obj.parts:
                unresolved.append(rel_dest)
                continue
            dest_path = course_out_dir / rel_path_obj
            if not dest_path.resolve().is_relative_to(course_out_dir.resolve()):
                unresolved.append(rel_dest)
                continue
            if src_path is not None and src_path.is_file():
                if not dest_path.exists():
                    dest_path.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src_path, dest_path)
                origin = "course_git_context" if "_context" in src_path.parts else "course_source"
                copied.append({
                    "ref": rel_dest,
                    "origin": origin,
                    "sha256": hashlib.sha256(dest_path.read_bytes()).hexdigest()[:16],
                    "bytes": str(dest_path.stat().st_size),
                })
            elif course == "fsl-course":
                recovered_rev = recover_fsl_git_csv(
                    courses_root / "fsl-course", rel_dest, dest_path, git_cache
                )
                if recovered_rev is not None:
                    copied.append({
                        "ref": rel_dest,
                        "origin": f"git:{recovered_rev}",
                        "sha256": hashlib.sha256(dest_path.read_bytes()).hexdigest()[:16],
                        "bytes": str(dest_path.stat().st_size),
                    })
                else:
                    unresolved.append(rel_dest)
            else:
                unresolved.append(rel_dest)
    return copied, unresolved


def extract_category(body: str, packages: set[str], tikz_libs: set[str], tables: list[dict[str, str]]) -> str:
    if THREE_D_RE.search(body) or "tikz-3dplot" in packages or "3d" in tikz_libs:
        return "TikZ 3D"
    if AXIS_RE.search(body) or "pgfplots" in packages:
        return "PGFPlots + CSV" if tables else "PGFPlots"
    return "TikZ 2D"


def render_standalone_tex(
    sample_id: str,
    course: str,
    rel_source: str,
    fig_index: int,
    body: str,
    packages: set[str],
    tikz_libs: set[str],
    pgfplots_libs: set[str],
    extra_defs: list[str],
    needs_olya_axis: bool,
    source_is_fragment: bool,
) -> str:
    lines: list[str] = [
        f"% TikZarium Course Sample: {sample_id}",
        f"% Source: {course}/{rel_source} (figure #{fig_index})",
        r"\documentclass[tikz,border=4pt]{standalone}",
        r"\usepackage{fontspec}",
        r"\usepackage{amsmath,amssymb,mathtools}",
    ]
    uses_unicode_math_chars = any(ch in body for ch in UNICODE_MATH_CHARS)
    if uses_unicode_math_chars and "\\mathscr" not in body:
        # Still keep standard amsmath unless really needed; DejaVu handles Cyrillic in text.
        pass
    lines.append(r"\IfFontExistsTF{Noto Sans}{\setsansfont{Noto Sans}\setmainfont{Noto Sans}}{\setsansfont{DejaVu Sans}\setmainfont{DejaVu Serif}}")
    lines.append(r"\setmonofont{DejaVu Sans Mono}")
    lines.append(r"\usepackage{xcolor}")

    # Deterministic package order (keep packages strictly matching emitted \usepackage lines)
    pkg_order = ["pgfplots", "tikz-3dplot", "tikz-dimline", "physics", "siunitx", "booktabs", "array", "adjustbox", "tcolorbox"]
    for pkg in pkg_order:
        if pkg in packages:
            lines.append(f"\\usepackage{{{pkg}}}")
    if "pgfplots" in packages:
        lines.append(r"\pgfplotsset{compat=1.18}")
    if "siunitx" in packages:
        lines.append(r"\sisetup{output-decimal-marker={,},group-digits=integer,group-separator={\,},group-minimum-digits=4}")
        lines.append(r"\providecommand{\qty}[2]{\SI{#1}{#2}}")
        lines.append(r"\providecommand{\unit}[1]{\si{#1}}")
    elif "physics" not in packages:
        lines.append(r"\providecommand{\qty}[2]{#1\,#2}")
        lines.append(r"\providecommand{\unit}[1]{\mathrm{#1}}")

    # Always include arrows.meta because COMMON_MSU_PREAMBLE configures >=Stealth
    clean_tlibs = sorted((tikz_libs - {"babel", "overlay-beamer-styles"}) | {"arrows.meta"})
    if clean_tlibs:
        lines.append(f"\\usetikzlibrary{{{','.join(clean_tlibs)}}}")
    if "pgfplots" in packages and pgfplots_libs:
        lines.append(f"\\usepgfplotslibrary{{{','.join(sorted(pgfplots_libs))}}}")

    lines.append(COMMON_MSU_PREAMBLE)
    if "decorations.pathmorphing" in clean_tlibs:
        lines.append(r"\tikzset{spring/.style={decorate,decoration={zigzag,segment length=3.5pt,amplitude=2.3pt}}}")
    if needs_olya_axis:
        lines.append(OLYA_AXIS_STYLE)
    if extra_defs:
        lines.append("% Source-local definitions extracted verbatim")
        lines.extend(extra_defs)

    if "tikz-3dplot" in packages and "\\tdplotsetmaincoords" not in body:
        lines.append(r"\tdplotsetmaincoords{70}{110}")
    lines.append(r"\begin{document}")
    # Normalize \QMDataPath macro to portable relative data/ path and collapse blank lines in [...]
    norm_body = re.sub(r"\\QMDataPath\s*", "data/", body.replace("\r\n", "\n"))
    norm_body = collapse_blank_lines_in_brackets(norm_body)
    clean_body = "\n".join(line.rstrip() for line in norm_body.splitlines())
    lines.append(clean_body)
    lines.append(r"\end{document}")
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract all TikZ figures from science-work/courses")
    parser.add_argument("--courses-root", type=Path, default=DEFAULT_COURSES_ROOT)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    args = parser.parse_args()

    courses_root: Path = args.courses_root
    out_dir: Path = args.out_dir
    if not courses_root.is_dir():
        print(f"ERROR: courses root not found: {courses_root}", file=sys.stderr)
        return 1

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    csv_index = build_course_csv_index(courses_root)
    git_cache: dict[tuple[str, str], bytes | None] = {}

    # Raw pre-normalization inventory across ALL non-build/non-archive files
    raw_packages = Counter()
    raw_tikz_libs = Counter()
    raw_pgfplots_libs = Counter()
    raw_fonts = Counter()
    raw_occurrences_total = 0
    raw_by_course = Counter()

    # Collect candidate records grouped by tier priority
    candidates: list[dict] = []
    excluded_log: list[dict] = []

    for dirpath, dirnames, filenames in os.walk(courses_root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for fn in sorted(filenames):
            if os.path.splitext(fn)[1].lower() not in TEX_EXTS:
                continue
            p = Path(dirpath) / fn
            rel = str(p.relative_to(courses_root)).replace("\\", "/")
            top = rel.split("/")[0]
            txt = read_text_smart(p)
            nc = strip_comments(txt)

            # Raw package/library/font stats (exclude build/ and _archive/ and insights/evidence/)
            if (
                not rel.startswith("build/")
                and "/_archive/" not in f"/{rel}/"
                and "/insights/evidence/" not in f"/{rel}/"
            ):
                for m in PKG_RE.finditer(nc):
                    for pkg in m.group(2).split(","):
                        pkg = pkg.strip()
                        if pkg:
                            raw_packages[pkg] += 1
                for m in TLIB_RE.finditer(nc):
                    for lib in re.split(r"[,\s]+", m.group(1)):
                        lib = lib.strip()
                        if lib:
                            raw_tikz_libs[lib] += 1
                for m in PLIB_RE.finditer(nc):
                    for lib in re.split(r"[,\s]+", m.group(1)):
                        lib = lib.strip()
                        if lib:
                            raw_pgfplots_libs[lib] += 1
                for m in FONT_RE.finditer(nc):
                    raw_fonts[m.group(1).strip()] += 1
                for m in NEWFONT_RE.finditer(nc):
                    raw_fonts[m.group(1).strip()] += 1

            envs = list(TIKZ_ENV_RE.finditer(nc))
            if not envs:
                continue

            tier, excl_reason = classify_tier(rel)
            preamble_part = nc[: nc.index("\\begin{document}")] if "\\begin{document}" in nc else ""
            file_pkgs = {
                pkg.strip()
                for m in PKG_RE.finditer(preamble_part)
                for pkg in m.group(2).split(",")
                if pkg.strip()
            }
            file_tlibs = {
                lib.strip()
                for m in TLIB_RE.finditer(preamble_part)
                for lib in re.split(r"[,\s]+", m.group(1))
                if lib.strip()
            }
            file_plibs = {
                lib.strip()
                for m in PLIB_RE.finditer(preamble_part)
                for lib in re.split(r"[,\s]+", m.group(1))
                if lib.strip()
            }

            for idx, m in enumerate(envs, 1):
                raw_occurrences_total += 1
                raw_by_course[top] += 1
                body = m.group(0)
                norm = re.sub(r"\s+", " ", body).strip()
                body_hash = hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]

                if tier == "excluded":
                    excluded_log.append({
                        "source": rel,
                        "figure_index": idx,
                        "reason": excl_reason,
                        "hash": body_hash,
                    })
                    continue

                if BEAMER_PAGE_RE.search(body):
                    excluded_log.append({
                        "source": rel,
                        "figure_index": idx,
                        "reason": "beamer_page_overlay",
                        "hash": body_hash,
                    })
                    continue

                if INLINE_MACRO_ARG_RE.search(body) and "\\includegraphics" in body:
                    excluded_log.append({
                        "source": rel,
                        "figure_index": idx,
                        "reason": "macro_template_with_arg",
                        "hash": body_hash,
                    })
                    continue

                if "\\includegraphics" in body:
                    excluded_log.append({
                        "source": rel,
                        "figure_index": idx,
                        "reason": "external_raster_includegraphics",
                        "hash": body_hash,
                    })
                    continue

                candidates.append({
                    "tier": tier,
                    "course": top,
                    "source_file": p,
                    "rel_source": rel.removeprefix(f"{top}/"),
                    "full_rel": rel,
                    "fig_index": idx,
                    "total_in_file": len(envs),
                    "body": body,
                    "hash": body_hash,
                    "preamble_part": preamble_part,
                    "file_pkgs": file_pkgs,
                    "file_tlibs": file_tlibs,
                    "file_plibs": file_plibs,
                    "has_doc": "\\documentclass" in nc,
                })

    # Prioritize Tier A > B_editions_tikz > B_originals > B_guide
    tier_rank = {"A_canonical": 0, "B_editions_tikz": 1, "B_originals": 2, "B_guide": 3}
    candidates.sort(key=lambda c: (tier_rank[c["tier"]], c["full_rel"], c["fig_index"]))

    seen_hashes: dict[str, str] = {}
    used_ids: set[str] = set()
    prepared_records: list[dict] = []
    all_pkgs_counter = Counter()
    all_tlibs_counter = Counter()
    all_plibs_counter = Counter()

    for c in candidates:
        if c["hash"] in seen_hashes:
            excluded_log.append({
                "source": c["full_rel"],
                "figure_index": c["fig_index"],
                "reason": f"duplicate_of:{seen_hashes[c['hash']]}",
                "hash": c["hash"],
            })
            continue

        course = c["course"]
        rel_src = c["rel_source"]
        stem = slugify(Path(rel_src).with_suffix("").as_posix().replace("/", "_"))
        prefix_map = {
            "fsl-course": "fsl",
            "usp-course": "usp",
            "lsm-course": "lsm",
            "qm-seminars": "qm",
            "course-template": "tpl",
        }
        prefix = prefix_map.get(course, course[:3])
        if c["total_in_file"] > 1:
            base_id = f"{prefix}_{stem}_f{c['fig_index']:02d}"
        else:
            base_id = f"{prefix}_{stem}"
        sample_id = base_id
        suffix = 2
        while sample_id in used_ids:
            sample_id = f"{base_id}_{suffix}"
            suffix += 1
        used_ids.add(sample_id)
        seen_hashes[c["hash"]] = sample_id

        body = c["body"]
        pkgs = set()
        for pkg_name, pat in PKG_DETECTORS:
            if pat.search(body):
                pkgs.add(pkg_name)
        if "\\begin{axis}" in body or "\\begin{groupplot}" in body or "\\addplot" in body:
            pkgs.add("pgfplots")
        # Include pgfplots / tikz-3dplot / tikz-dimline / siunitx / physics only if actually used by body
        # (prevents dragging enclosing seminar preamble packages like tcolorbox into standalone figures).

        tlibs = {l for l in c["file_tlibs"] if l not in {"babel", "overlay-beamer-styles"}}
        for lib_name, pat in LIB_DETECTORS:
            if pat.search(body):
                tlibs.add(lib_name)

        plibs = set(c["file_plibs"])
        for plib_name, pat in PGFPLOTS_LIB_DETECTORS:
            if pat.search(body):
                plibs.add(plib_name)
                pkgs.add("pgfplots")

        # Avoid loading conflicting physics package alongside \providecommand{\ket}/\bra
        # (unless the figure explicitly uses physics-only macros not covered by amsmath).
        if "physics" in pkgs and not re.search(r"\\(?:dv|pdv|grad|curl|div|mel|ev|comm|acomm|qq|qb|vu|vb)\b", body):
            pkgs.discard("physics")

        features = extract_expressive_features(body, pkgs, tlibs, plibs)
        for p_name in pkgs:
            all_pkgs_counter[p_name] += 1
        for l_name in tlibs:
            all_tlibs_counter[l_name] += 1
        for pl_name in plibs:
            all_plibs_counter[pl_name] += 1

        has_macro_artifact = bool(
            re.search(r"##[1-9]|\\SchemePinNode\b", body)
        )
        local_defs = extract_balanced_defs(c["preamble_part"], set()) if c["preamble_part"] else []
        category = extract_category(body, pkgs, tlibs, [{"ref": "x"}] if TABLE_RE.search(body) else [])

        prepared_records.append({
            "id": sample_id,
            "course": course,
            "tier": c["tier"],
            "source_file": c["full_rel"],
            "rel_source": rel_src,
            "source_path_obj": c["source_file"],
            "figure_index": c["fig_index"],
            "category": category,
            "body": body,
            "body_sha256": c["hash"],
            "pkgs": pkgs,
            "tlibs": tlibs,
            "plibs": plibs,
            "local_defs": local_defs,
            "needs_olya_axis": "olyaaxis" in body,
            "source_is_fragment": not c["has_doc"],
            "features": features,
            "has_macro_artifact": has_macro_artifact,
            "est_bytes": len(body.encode("utf-8")),
        })

    # Compute inclusion-minimal expressive-feature covering set!
    minimal_ids = compute_minimal_covering_set(prepared_records)
    minimal_id_set = set(minimal_ids)
    print(f"MINIMAL_COVER_SELECTED={len(minimal_ids)} / {len(prepared_records)} unique figures", flush=True)

    # Feature matrix -> covering sample IDs (from minimal set)
    feature_matrix: dict[str, list[str]] = defaultdict(list)
    rec_by_id = {r["id"]: r for r in prepared_records}
    for sid in minimal_ids:
        for f in sorted(rec_by_id[sid]["features"]):
            feature_matrix[f].append(sid)

    # Emit ONLY the minimal covering test samples (.tex + only their referenced CSV/DAT files)!
    samples: list[dict] = []
    min_pkgs_counter = Counter()
    min_tlibs_counter = Counter()
    min_plibs_counter = Counter()
    unresolved_total: list[dict] = []

    for sid in minimal_ids:
        r = rec_by_id[sid]
        course = r["course"]
        course_dir = out_dir / course
        course_dir.mkdir(parents=True, exist_ok=True)
        tables, unresolved = resolve_and_copy_tables(
            course, courses_root, r["source_path_obj"], r["body"], course_dir, csv_index, git_cache
        )
        if unresolved:
            unresolved_total.append({"sample_id": sid, "source": r["source_file"], "tables": unresolved})

        tex_content = render_standalone_tex(
            sample_id=sid,
            course=course,
            rel_source=r["rel_source"],
            fig_index=r["figure_index"],
            body=r["body"],
            packages=r["pkgs"],
            tikz_libs=r["tlibs"],
            pgfplots_libs=r["plibs"],
            extra_defs=r["local_defs"],
            needs_olya_axis=r["needs_olya_axis"],
            source_is_fragment=r["source_is_fragment"],
        )
        out_path = course_dir / f"{sid}.tex"
        out_path.write_text(tex_content, encoding="utf-8", newline="\n")

        unique_feats = sorted(f for f in r["features"] if len(feature_matrix[f]) == 1)
        category = extract_category(r["body"], r["pkgs"], r["tlibs"], tables)
        for p_name in r["pkgs"]:
            min_pkgs_counter[p_name] += 1
        for l_name in r["tlibs"]:
            min_tlibs_counter[l_name] += 1
        for pl_name in r["plibs"]:
            min_plibs_counter[pl_name] += 1

        samples.append({
            "id": sid,
            "course": course,
            "tier": r["tier"],
            "source_file": r["source_file"],
            "figure_index": r["figure_index"],
            "sample_path": str(out_path.relative_to(out_dir)).replace("\\", "/"),
            "category": category,
            "body_sha256": r["body_sha256"],
            "packages": sorted(["tikz"] + sorted(r["pkgs"])),
            "tikz_libraries": sorted(r["tlibs"]),
            "pgfplots_libraries": sorted(r["plibs"]),
            "data_dependencies": [t["ref"] for t in tables],
            "data_origins": sorted({t["origin"] for t in tables}),
            "unresolved_tables": unresolved,
            "covered_features": sorted(r["features"]),
            "unique_features": unique_feats,
            "line_count": tex_content.count("\n"),
            "bytes": len(tex_content.encode("utf-8")),
            "compile_status": "PENDING",
        })

    # Full inventory of ALL 573 unique course figures (metadata only, mapped to minimal covering set)
    full_inventory: list[dict] = []
    for r in prepared_records:
        # Pick the sample in minimal_ids with maximum feature overlap
        best_cover = max(
            minimal_ids,
            key=lambda mid: (
                mid == r["id"],
                len(r["features"] & rec_by_id[mid]["features"]),
            ),
        )
        full_inventory.append({
            "id": r["id"],
            "course": r["course"],
            "tier": r["tier"],
            "source_file": r["source_file"],
            "figure_index": r["figure_index"],
            "category": r["category"],
            "body_sha256": r["body_sha256"],
            "packages": sorted(["tikz"] + sorted(r["pkgs"])),
            "tikz_libraries": sorted(r["tlibs"]),
            "pgfplots_libraries": sorted(r["plibs"]),
            "feature_count": len(r["features"]),
            "in_minimal_test_set": r["id"] in minimal_id_set,
            "covered_by_sample_id": r["id"] if r["id"] in minimal_id_set else best_cover,
        })

    excl_reasons = Counter(e["reason"].split(":")[0] for e in excluded_log)
    reconciliation = {
        "raw_occurrences_total": raw_occurrences_total,
        "unique_course_figures": len(prepared_records),
        "minimal_test_samples": len(samples),
        "excluded_total": len(excluded_log),
        "reconciled": raw_occurrences_total == len(prepared_records) + len(excluded_log),
        "total_expressive_features": len(feature_matrix),
        "covered_expressive_features": len(feature_matrix),
        "raw_by_course": dict(raw_by_course.most_common()),
        "unique_by_course": dict(Counter(r["course"] for r in prepared_records).most_common()),
        "minimal_by_course": dict(Counter(s["course"] for s in samples).most_common()),
        "minimal_by_tier": dict(Counter(s["tier"] for s in samples).most_common()),
        "minimal_by_category": dict(Counter(s["category"] for s in samples).most_common()),
        "excluded_by_reason": dict(excl_reasons.most_common()),
        "unresolved_table_samples": len(unresolved_total),
    }

    registry = {
        "schema_version": 2,
        "selection_strategy": "inclusion_minimal_expressive_feature_set_cover",
        "source_root": str(courses_root),
        "fsl_csv_recovery_git_revs": list(FSL_CSV_RECOVERY_REVS),
        "reconciliation": reconciliation,
        "feature_matrix": {k: feature_matrix[k] for k in sorted(feature_matrix)},
        "samples": samples,
        "full_inventory": full_inventory,
        "excluded": excluded_log,
    }
    (out_dir / "registry.json").write_text(
        json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )

    with (out_dir / "registry.csv").open("w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh, lineterminator="\n")
        writer.writerow([
            "id", "course", "tier", "source_file", "figure_index", "category",
            "packages", "tikz_libraries", "pgfplots_libraries", "feature_count",
            "in_minimal_test_set", "covered_by_sample_id",
        ])
        for item in full_inventory:
            writer.writerow([
                item["id"], item["course"], item["tier"], item["source_file"],
                item["figure_index"], item["category"], ";".join(item["packages"]),
                ";".join(item["tikz_libraries"]), ";".join(item["pgfplots_libraries"]),
                item["feature_count"], "YES" if item["in_minimal_test_set"] else "NO",
                item["covered_by_sample_id"],
            ])

    packages_summary = {
        "raw_packages_top": raw_packages.most_common(),
        "raw_tikz_libraries": raw_tikz_libs.most_common(),
        "raw_pgfplots_libraries": raw_pgfplots_libs.most_common(),
        "raw_fonts": raw_fonts.most_common(),
        "all_573_packages": all_pkgs_counter.most_common(),
        "all_573_tikz_libraries": all_tlibs_counter.most_common(),
        "all_573_pgfplots_libraries": all_plibs_counter.most_common(),
        "minimal_packages": min_pkgs_counter.most_common(),
        "minimal_tikz_libraries": min_tlibs_counter.most_common(),
        "minimal_pgfplots_libraries": min_plibs_counter.most_common(),
        "unresolved_tables": unresolved_total,
    }
    (out_dir / "packages_summary.json").write_text(
        json.dumps(packages_summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )

    print(json.dumps(reconciliation, ensure_ascii=False, indent=2))
    total_size_mb = sum(f.stat().st_size for f in out_dir.rglob("*") if f.is_file()) / 1048576
    print(f"OUT_DIR_TOTAL_MB={total_size_mb:.2f}")
    if unresolved_total:
        print(f"WARNING: {len(unresolved_total)} samples have unresolved tables:")
        for u in unresolved_total[:10]:
            print(" ", u)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
