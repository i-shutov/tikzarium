# Реестр TikZ-изображений из курсов (`Q:\iwork-sci.GL\science-work\courses`)

Дата генерации: **`2026-12-20`**
Машиночитаемые источники: [registry.json](../fixtures/courses-tikz/registry.json) · [registry.csv](../fixtures/courses-tikz/registry.csv) · [packages_summary.json](../fixtures/courses-tikz/packages_summary.json).
Стратегия отбора тестовых образцов: **инклюзивно-минимальное множество по набору выразительных средств** (жадное покрытие множества + обратная очистка избыточных элементов) — сохранены только **20** уникальных образцов (0.86 MiB (0.90 МБ  899 140 Б)), покрывающих **100% (73/73) выразительных средств** и **все 5 курсов**.

---

## 1. Сверка полноты корпуса (`999 → 573 → 20`)

| Метрика | Значение |
| --- | ---: |
| Всего сырых вхождений `\begin{tikzpicture}` | **999** |
| Уникальных авторских рисунков (Tier A + Tier B) | **573** |
| Исключено (дубликаты, архивы, темы Beamer, обёртки слайдов, evidence) | **426** |
| Баланс сходится (`573 + 426 == 999`) | **`Да`** |
| Сохранено минимальных тестовых образцов в `fixtures/courses-tikz/` | **20** |
| Покрыто выразительных средств | **73/73 (100%)** |
| Неразрешённых CSV/DAT зависимостей | **0** |
| Проверка `shiny239` (TeX Live 2023, `tikzarium-cli build` + fail-closed `pdffonts`/`pdfinfo`/`pdftoppm`/`nullfont`) | **`20/20 PASS`** (`7.94s`) |
| Проверка локального Windows MiKTeX (`xelatex --disable-installer`) | **`20/20 PASS`** (`siunitx.sty` установлен локально через `mpm --install=siunitx`, автоустановка отключена) |
| Проверка статического анализатора приложения (`coursesCorpus.test.ts`, вкл. сверку `\usepackage` ↔ `registry.json`) | **`20/20 PASS` (`0` ошибок)** |

### Распределение по курсам

| Курс | Сырые вхождения | Уникальные рисунки (`573`) | В минимальном наборе (`20`) |
| --- | ---: | ---: | ---: |
| `fsl-course` | 476 | 329 | 12 |
| `usp-course` | 351 | 126 | 3 |
| `lsm-course` | 96 | 83 | 1 |
| `qm-seminars` | 30 | 25 | 3 |
| `course-template` | 23 | 10 | 1 |
| `build` | 23 | 0 | 0 |

### Исключённые вхождения (`426`)

| Причина исключения | Кол-во |
| --- | ---: |
| `qa_evidence_snapshot` | 122 |
| `duplicate_of` | 95 |
| `style_theme_file` | 70 |
| `generated_inline_preview` | 53 |
| `design_variant_sandbox` | 26 |
| `edition_slide_wrapper` | 24 |
| `build_artifact` | 23 |
| `generated_variant_snapshot` | 6 |
| `external_raster_includegraphics` | 5 |
| `macro_template_with_arg` | 1 |
| `archive_legacy` | 1 |

> **Примечание по восстановленным CSV:** отсутствовавшие в текущем рабочем дереве `fsl-course` файлы данных (`source/data/...`) восстановлены строго read-only через `git show` из коммитов `fa39ed9198995bc7b01879f218505557d9393caa~1` и `e90c5dc179b4~1` (внешний каталог курсов не изменялся). В `qm-seminars` макрос `\QMDataPath` нормализован к переносимому относительному пути `data/`. Бинарные файлы шрифтов из курсов не копировались.

---

## 2. Минимальный набор тестовых образцов (`20` файлов в `fixtures/courses-tikz/`)

| # | ID образца | Курс | Категория | Исходный файл | Пакеты / библиотеки | CSV/DAT | Фич (уник.) | `shiny239` | Win MiKTeX |
| ---: | --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| 1 | [`fsl_originals_overleaf__tikz_images_f05`](../fixtures/courses-tikz/fsl-course/fsl_originals_overleaf__tikz_images_f05.tex) | `fsl-course` | PGFPlots | `fsl-course/originals/overleaf/_tikz_images.tex` (#5) | `pgfplots, tikz` / `angles, arrows.meta, calc, intersections, patterns, patterns.meta, positioning, quotes, shapes.arrows, shapes.geometric, pgf:fillbetween` | 0 | 23 (4) | `PASS` (1p, 10512 Б, nf=0) | `PASS` |
| 2 | [`usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`](../fixtures/courses-tikz/usp-course/usp_source_models_tikz-schematics_arch_L08_carrier_thermalization.tex) | `usp-course` | TikZ 2D | `usp-course/source/models/tikz-schematics/arch_L08_carrier_thermalization.tex` (#1) | `tikz` / `calc, decorations.pathmorphing` | 0 | 13 (3) | `PASS` (1p, 22090 Б, nf=0) | `PASS` |
| 3 | [`lsm_source_lectures_L06_diagrams_f02`](../fixtures/courses-tikz/lsm-course/lsm_source_lectures_L06_diagrams_f02.tex) | `lsm-course` | TikZ 2D | `lsm-course/source/lectures/L06/diagrams.tex` (#2) | `siunitx, tikz` / `arrows.meta, quotes` | 0 | 14 (1) | `PASS` (1p, 13231 Б, nf=0) | `PASS` |
| 4 | [`qm_source_seminar-14_seminar_14_f04`](../fixtures/courses-tikz/qm-seminars/qm_source_seminar-14_seminar_14_f04.tex) | `qm-seminars` | PGFPlots + CSV | `qm-seminars/source/seminar-14/seminar_14.tex` (#4) | `pgfplots, tikz` / `angles, arrows.meta, backgrounds, calc, decorations.pathreplacing, positioning, quotes` | 1 | 16 (2) | `PASS` (1p, 44594 Б, nf=0) | `PASS` |
| 5 | [`fsl_originals_overleaf__tikz_images_f34`](../fixtures/courses-tikz/fsl-course/fsl_originals_overleaf__tikz_images_f34.tex) | `fsl-course` | TikZ 2D | `fsl-course/originals/overleaf/_tikz_images.tex` (#34) | `tikz, tikz-dimline` / `angles, arrows.meta, calc, intersections, patterns, patterns.meta, positioning, quotes, shapes.arrows, shapes.geometric, pgf:fillbetween` | 0 | 21 (4) | `PASS` (1p, 3171 Б, nf=0) | `PASS` |
| 6 | [`qm_source_seminar-13_figures_pgfplots_sources_f02`](../fixtures/courses-tikz/qm-seminars/qm_source_seminar-13_figures_pgfplots_sources_f02.tex) | `qm-seminars` | TikZ 3D | `qm-seminars/source/seminar-13/figures/pgfplots_sources.tex` (#2) | `tikz, tikz-3dplot` / `arrows.meta, calc, shadings` | 0 | 14 (4) | `PASS` (1p, 29016 Б, nf=0) | `PASS` |
| 7 | [`fsl_editions_av-slides_source_tikz_lek3_20`](../fixtures/courses-tikz/fsl-course/fsl_editions_av-slides_source_tikz_lek3_20.tex) | `fsl-course` | PGFPlots | `fsl-course/editions/av-slides/source/tikz/lek3_20.tex` (#1) | `pgfplots, tikz` / `pgf:groupplots` | 0 | 6 (2) | `PASS` (1p, 13822 Б, nf=0) | `PASS` |
| 8 | [`tpl_source_lectures_L01_slides_f01`](../fixtures/courses-tikz/course-template/tpl_source_lectures_L01_slides_f01.tex) | `course-template` | TikZ 2D | `course-template/source/lectures/L01/slides.tex` (#1) | `tikz` / `arrows.meta` | 0 | 4 (0) | `PASS` (1p, 10837 Б, nf=0) | `PASS` |
| 9 | [`usp_source_models_tikz-schematics_arch_L12_frog_five_geometries`](../fixtures/courses-tikz/usp-course/usp_source_models_tikz-schematics_arch_L12_frog_five_geometries.tex) | `usp-course` | TikZ 2D | `usp-course/source/models/tikz-schematics/arch_L12_frog_five_geometries.tex` (#1) | `array, booktabs, tikz` / `—` | 0 | 4 (2) | `PASS` (1p, 24556 Б, nf=0) | `PASS` |
| 10 | [`fsl_originals_overleaf__tikz_images_f35`](../fixtures/courses-tikz/fsl-course/fsl_originals_overleaf__tikz_images_f35.tex) | `fsl-course` | TikZ 2D | `fsl-course/originals/overleaf/_tikz_images.tex` (#35) | `tikz` / `angles, arrows.meta, calc, decorations.pathreplacing, intersections, patterns, patterns.meta, positioning, quotes, shapes.arrows, shapes.geometric, pgf:fillbetween` | 0 | 17 (2) | `PASS` (1p, 5280 Б, nf=0) | `PASS` |
| 11 | [`fsl_originals_overleaf_ch6_andreev_f03`](../fixtures/courses-tikz/fsl-course/fsl_originals_overleaf_ch6_andreev_f03.tex) | `fsl-course` | TikZ 2D | `fsl-course/originals/overleaf/ch6_andreev.tex` (#3) | `tikz` / `angles, quotes, shapes.geometric` | 0 | 8 (2) | `PASS` (1p, 4189 Б, nf=0) | `PASS` |
| 12 | [`fsl_source_lectures_L01_diagrams_f08`](../fixtures/courses-tikz/fsl-course/fsl_source_lectures_L01_diagrams_f08.tex) | `fsl-course` | TikZ 2D | `fsl-course/source/lectures/L01/diagrams.tex` (#8) | `tikz` / `arrows.meta, calc, decorations.markings` | 0 | 10 (2) | `PASS` (1p, 23466 Б, nf=0) | `PASS` |
| 13 | [`fsl_source_figures_acceptance_L10-model`](../fixtures/courses-tikz/fsl-course/fsl_source_figures_acceptance_L10-model.tex) | `fsl-course` | PGFPlots + CSV | `fsl-course/source/figures/acceptance/L10-model.tex` (#1) | `pgfplots, tikz` / `—` | 1 | 8 (1) | `PASS` (1p, 14727 Б, nf=0) | `PASS` |
| 14 | [`fsl_source_figures_expansion-medium_L05-voigt`](../fixtures/courses-tikz/fsl-course/fsl_source_figures_expansion-medium_L05-voigt.tex) | `fsl-course` | PGFPlots + CSV | `fsl-course/source/figures/expansion-medium/L05-voigt.tex` (#1) | `pgfplots, tikz` / `—` | 1 | 6 (1) | `PASS` (1p, 17824 Б, nf=0) | `PASS` |
| 15 | [`fsl_source_lectures_L09_diagrams_f04`](../fixtures/courses-tikz/fsl-course/fsl_source_lectures_L09_diagrams_f04.tex) | `fsl-course` | TikZ 2D | `fsl-course/source/lectures/L09/diagrams.tex` (#4) | `tikz` / `arrows.meta` | 0 | 6 (1) | `PASS` (1p, 23905 Б, nf=0) | `PASS` |
| 16 | [`fsl_source_lectures_L01_diagrams_f11`](../fixtures/courses-tikz/fsl-course/fsl_source_lectures_L01_diagrams_f11.tex) | `fsl-course` | TikZ 2D | `fsl-course/source/lectures/L01/diagrams.tex` (#11) | `physics, tikz` / `arrows.meta` | 0 | 6 (1) | `PASS` (1p, 13782 Б, nf=0) | `PASS` |
| 17 | [`fsl_source_lectures_L01_diagrams_f12`](../fixtures/courses-tikz/fsl-course/fsl_source_lectures_L01_diagrams_f12.tex) | `fsl-course` | TikZ 2D | `fsl-course/source/lectures/L01/diagrams.tex` (#12) | `tikz` / `arrows.meta, calc, shapes.geometric` | 0 | 13 (1) | `PASS` (1p, 24200 Б, nf=0) | `PASS` |
| 18 | [`usp_source_models_tikz-schematics_arch_L07_vibronic_terms`](../fixtures/courses-tikz/usp-course/usp_source_models_tikz-schematics_arch_L07_vibronic_terms.tex) | `usp-course` | TikZ 2D | `usp-course/source/models/tikz-schematics/arch_L07_vibronic_terms.tex` (#1) | `tikz` / `calc, decorations.pathreplacing` | 0 | 9 (1) | `PASS` (1p, 9938 Б, nf=0) | `PASS` |
| 19 | [`qm_source_seminar-12_seminar_12_f05`](../fixtures/courses-tikz/qm-seminars/qm_source_seminar-12_seminar_12_f05.tex) | `qm-seminars` | PGFPlots + CSV | `qm-seminars/source/seminar-12/seminar_12.tex` (#5) | `pgfplots, tikz` / `pgf:statistics` | 1 | 8 (1) | `PASS` (1p, 22263 Б, nf=0) | `PASS` |
| 20 | [`fsl_source_figures_acceptance_L07-model`](../fixtures/courses-tikz/fsl-course/fsl_source_figures_acceptance_L07-model.tex) | `fsl-course` | TikZ 2D | `fsl-course/source/figures/acceptance/L07-model.tex` (#1) | `tikz` / `—` | 0 | 4 (1) | `PASS` (1p, 5912 Б, nf=0) | `PASS` |

---

## 3. Матрица покрытия выразительных средств (`73/73 = 100%`)

| Выразительное средство | Покрывающие образцы из минимального набора |
| --- | --- |
| `pgf:addplot3_surf_mesh` | `fsl_source_lectures_L09_diagrams_f04` |
| `pgf:addplot_coords` | `qm_source_seminar-14_seminar_14_f04` |
| `pgf:addplot_expr` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_editions_av-slides_source_tikz_lek3_20` |
| `pgf:addplot_table_csv` | `qm_source_seminar-14_seminar_14_f04`, `fsl_source_figures_acceptance_L10-model`, `fsl_source_figures_expansion-medium_L05-voigt`, `qm_source_seminar-12_seminar_12_f05` |
| `pgf:axis` | `fsl_originals_overleaf__tikz_images_f05`, `qm_source_seminar-14_seminar_14_f04`, `qm_source_seminar-12_seminar_12_f05` |
| `pgf:axis_cs` | `fsl_originals_overleaf__tikz_images_f05` |
| `pgf:extra_ticks_nodes` | `qm_source_seminar-14_seminar_14_f04`, `fsl_editions_av-slides_source_tikz_lek3_20`, `fsl_source_figures_acceptance_L10-model`, `qm_source_seminar-12_seminar_12_f05` |
| `pgf:fillbetween` | `fsl_originals_overleaf__tikz_images_f05` |
| `pgf:groupplot` | `fsl_editions_av-slides_source_tikz_lek3_20` |
| `pgf:legend` | `qm_source_seminar-14_seminar_14_f04`, `fsl_source_figures_acceptance_L10-model`, `fsl_source_figures_expansion-medium_L05-voigt`, `qm_source_seminar-12_seminar_12_f05` |
| `pgf:loglogaxis` | `fsl_source_figures_acceptance_L10-model` |
| `pgf:semilogyaxis` | `fsl_source_figures_expansion-medium_L05-voigt` |
| `pgf:ybar_xbar` | `fsl_source_lectures_L01_diagrams_f12` |
| `pkg:array` | `usp_source_models_tikz-schematics_arch_L12_frog_five_geometries` |
| `pkg:booktabs` | `usp_source_models_tikz-schematics_arch_L12_frog_five_geometries` |
| `pkg:pgfplots` | `fsl_originals_overleaf__tikz_images_f05`, `qm_source_seminar-14_seminar_14_f04`, `fsl_editions_av-slides_source_tikz_lek3_20`, `fsl_source_figures_acceptance_L10-model`, `fsl_source_figures_expansion-medium_L05-voigt`, `qm_source_seminar-12_seminar_12_f05` |
| `pkg:physics` | `fsl_source_lectures_L01_diagrams_f11` |
| `pkg:siunitx` | `lsm_source_lectures_L06_diagrams_f02` |
| `pkg:tikz-3dplot` | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `pkg:tikz-dimline` | `fsl_originals_overleaf__tikz_images_f34` |
| `plib:fillbetween` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35` |
| `plib:groupplots` | `fsl_editions_av-slides_source_tikz_lek3_20` |
| `plib:statistics` | `qm_source_seminar-12_seminar_12_f05` |
| `text:cyrillic` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `lsm_source_lectures_L06_diagrams_f02`, `qm_source_seminar-14_seminar_14_f04`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `tpl_source_lectures_L01_slides_f01`, `usp_source_models_tikz-schematics_arch_L12_frog_five_geometries`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_figures_acceptance_L10-model`, `fsl_source_lectures_L09_diagrams_f04`, `fsl_source_lectures_L01_diagrams_f11`, `fsl_source_lectures_L01_diagrams_f12`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms`, `qm_source_seminar-12_seminar_12_f05` |
| `text:dash_pattern` | `fsl_originals_overleaf__tikz_images_f05`, `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `lsm_source_lectures_L06_diagrams_f02`, `qm_source_seminar-14_seminar_14_f04`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `fsl_originals_overleaf__tikz_images_f35`, `fsl_originals_overleaf_ch6_andreev_f03`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_figures_acceptance_L10-model`, `fsl_source_figures_expansion-medium_L05-voigt`, `fsl_source_figures_acceptance_L07-model` |
| `text:math_display_or_frac` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `lsm_source_lectures_L06_diagrams_f02`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `usp_source_models_tikz-schematics_arch_L12_frog_five_geometries`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_lectures_L01_diagrams_f12` |
| `text:opacity_transparency` | `fsl_originals_overleaf__tikz_images_f05`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_figures_expansion-medium_L05-voigt`, `fsl_source_lectures_L01_diagrams_f12` |
| `tikz:3d_tdplot` | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `tikz:arc` | `lsm_source_lectures_L06_diagrams_f02`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35` |
| `tikz:bezier_controls` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `tikz:bounding_box_control` | `lsm_source_lectures_L06_diagrams_f02`, `fsl_source_lectures_L09_diagrams_f04` |
| `tikz:calc_expr` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `qm_source_seminar-14_seminar_14_f04`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `fsl_originals_overleaf__tikz_images_f35`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_lectures_L01_diagrams_f12`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `tikz:circle_ellipse` | `lsm_source_lectures_L06_diagrams_f02`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `fsl_originals_overleaf_ch6_andreev_f03`, `fsl_source_lectures_L01_diagrams_f12` |
| `tikz:clip` | `fsl_originals_overleaf__tikz_images_f34` |
| `tikz:coordinate_named` | `fsl_originals_overleaf__tikz_images_f05` |
| `tikz:cycle_closed` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `fsl_originals_overleaf__tikz_images_f34` |
| `tikz:decor_brace` | `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `tikz:decor_markings` | `fsl_source_lectures_L01_diagrams_f08` |
| `tikz:decor_wave_snake_zigzag_coil` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `tikz:dimline` | `fsl_originals_overleaf__tikz_images_f34` |
| `tikz:foreach_loop` | `fsl_originals_overleaf__tikz_images_f05`, `lsm_source_lectures_L06_diagrams_f02`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `tikz:grid` | `fsl_editions_av-slides_source_tikz_lek3_20`, `fsl_source_figures_acceptance_L10-model`, `qm_source_seminar-12_seminar_12_f05` |
| `tikz:intersections` | `fsl_originals_overleaf__tikz_images_f05` |
| `tikz:let_path` | `fsl_originals_overleaf__tikz_images_f35` |
| `tikz:line_segment` | `fsl_originals_overleaf__tikz_images_f05`, `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `lsm_source_lectures_L06_diagrams_f02`, `fsl_originals_overleaf__tikz_images_f34`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `fsl_originals_overleaf_ch6_andreev_f03`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_lectures_L09_diagrams_f04`, `fsl_source_lectures_L01_diagrams_f11`, `fsl_source_lectures_L01_diagrams_f12`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms`, `fsl_source_figures_acceptance_L07-model` |
| `tikz:node_multiline_align` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `lsm_source_lectures_L06_diagrams_f02`, `tpl_source_lectures_L01_slides_f01`, `fsl_source_lectures_L01_diagrams_f11`, `fsl_source_lectures_L01_diagrams_f12` |
| `tikz:node_pin_label` | `fsl_originals_overleaf_ch6_andreev_f03` |
| `tikz:orthogonal_hv_vh` | `fsl_source_figures_acceptance_L07-model` |
| `tikz:pattern_hatch` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_originals_overleaf__tikz_images_f34` |
| `tikz:pgfmath_macro` | `lsm_source_lectures_L06_diagrams_f02`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `tikz:pic_angle` | `fsl_originals_overleaf_ch6_andreev_f03` |
| `tikz:plot_smooth_expr` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `fsl_source_figures_acceptance_L07-model` |
| `tikz:rectangle` | `lsm_source_lectures_L06_diagrams_f02`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_source_lectures_L09_diagrams_f04`, `fsl_source_lectures_L01_diagrams_f12`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `tikz:scope_transform` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `fsl_originals_overleaf__tikz_images_f34`, `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `tikz:shade_gradient` | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `tikz:shapes_arrows` | `fsl_originals_overleaf__tikz_images_f34` |
| `tikz:shapes_geometric` | `fsl_originals_overleaf__tikz_images_f35` |
| `tikz:to_bend_out_in` | `tpl_source_lectures_L01_slides_f01`, `fsl_source_lectures_L01_diagrams_f11`, `fsl_source_lectures_L01_diagrams_f12` |
| `tlib:angles` | `fsl_originals_overleaf__tikz_images_f05`, `qm_source_seminar-14_seminar_14_f04`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35`, `fsl_originals_overleaf_ch6_andreev_f03` |
| `tlib:arrows.meta` | `fsl_originals_overleaf__tikz_images_f05`, `lsm_source_lectures_L06_diagrams_f02`, `qm_source_seminar-14_seminar_14_f04`, `fsl_originals_overleaf__tikz_images_f34`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `tpl_source_lectures_L01_slides_f01`, `fsl_originals_overleaf__tikz_images_f35`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_lectures_L09_diagrams_f04`, `fsl_source_lectures_L01_diagrams_f11`, `fsl_source_lectures_L01_diagrams_f12` |
| `tlib:backgrounds` | `qm_source_seminar-14_seminar_14_f04` |
| `tlib:calc` | `fsl_originals_overleaf__tikz_images_f05`, `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization`, `qm_source_seminar-14_seminar_14_f04`, `fsl_originals_overleaf__tikz_images_f34`, `qm_source_seminar-13_figures_pgfplots_sources_f02`, `fsl_originals_overleaf__tikz_images_f35`, `fsl_source_lectures_L01_diagrams_f08`, `fsl_source_lectures_L01_diagrams_f12`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `tlib:decorations.markings` | `fsl_source_lectures_L01_diagrams_f08` |
| `tlib:decorations.pathmorphing` | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `tlib:decorations.pathreplacing` | `qm_source_seminar-14_seminar_14_f04`, `fsl_originals_overleaf__tikz_images_f35`, `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `tlib:intersections` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35` |
| `tlib:patterns` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35` |
| `tlib:patterns.meta` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35` |
| `tlib:positioning` | `fsl_originals_overleaf__tikz_images_f05`, `qm_source_seminar-14_seminar_14_f04`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35` |
| `tlib:quotes` | `fsl_originals_overleaf__tikz_images_f05`, `lsm_source_lectures_L06_diagrams_f02`, `qm_source_seminar-14_seminar_14_f04`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35`, `fsl_originals_overleaf_ch6_andreev_f03` |
| `tlib:shadings` | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `tlib:shapes.arrows` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35` |
| `tlib:shapes.geometric` | `fsl_originals_overleaf__tikz_images_f05`, `fsl_originals_overleaf__tikz_images_f34`, `fsl_originals_overleaf__tikz_images_f35`, `fsl_originals_overleaf_ch6_andreev_f03`, `fsl_source_lectures_L01_diagrams_f12` |

---

## 4. Полный реестр всех `573` уникальных рисунков по курсам

### `fsl-course` (329 уникальных рисунков)

| ID | Исходник | № | Категория | Фич | В мин. наборе | Покрывается образцом |
| --- | --- | ---: | --- | ---: | :---: | --- |
| `fsl_source_docs_A1_course_program` | `fsl-course/source/docs/A1_course_program.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_L02-review` | `fsl-course/source/figures/L02-review.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L03-review` | `fsl-course/source/figures/L03-review.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L04-review` | `fsl-course/source/figures/L04-review.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L05-review` | `fsl-course/source/figures/L05-review.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L06-dressed-teaching` | `fsl-course/source/figures/L06-dressed-teaching.tex` | 1 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_L06-review` | `fsl-course/source/figures/L06-review.tex` | 1 | PGFPlots + CSV | 8 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L06-scheme` | `fsl-course/source/figures/L06-scheme.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_L07-memory-teaching` | `fsl-course/source/figures/L07-memory-teaching.tex` | 1 | TikZ 2D | 6 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_L07-review` | `fsl-course/source/figures/L07-review.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L08-phases-teaching` | `fsl-course/source/figures/L08-phases-teaching.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_L08-review` | `fsl-course/source/figures/L08-review.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-12_seminar_12_f05` |
| `fsl_source_figures_L09-causal-teaching` | `fsl-course/source/figures/L09-causal-teaching.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_L09-review` | `fsl-course/source/figures/L09-review.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-12_seminar_12_f05` |
| `fsl_source_figures_L10-return-teaching` | `fsl-course/source/figures/L10-return-teaching.tex` | 1 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_L10-review` | `fsl-course/source/figures/L10-review.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L14-review` | `fsl-course/source/figures/L14-review.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L14-scheme` | `fsl-course/source/figures/L14-scheme.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_L14-spin-phase` | `fsl-course/source/figures/L14-spin-phase.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_L15-review` | `fsl-course/source/figures/L15-review.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-12_seminar_12_f05` |
| `fsl_source_figures_L16-review` | `fsl-course/source/figures/L16-review.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_L16-scheme` | `fsl-course/source/figures/L16-scheme.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_acceptance_L02-concept` | `fsl-course/source/figures/acceptance/L02-concept.tex` | 1 | TikZ 2D | 3 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_acceptance_L03-concept` | `fsl-course/source/figures/acceptance/L03-concept.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_acceptance_L04-concept` | `fsl-course/source/figures/acceptance/L04-concept.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_acceptance_L05-concept` | `fsl-course/source/figures/acceptance/L05-concept.tex` | 1 | TikZ 2D | 4 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_source_figures_acceptance_L07-model` | `fsl-course/source/figures/acceptance/L07-model.tex` | 1 | TikZ 2D | 4 | **YES** | `fsl_source_figures_acceptance_L07-model` |
| `fsl_source_figures_acceptance_L08-model` | `fsl-course/source/figures/acceptance/L08-model.tex` | 1 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_acceptance_L09-model` | `fsl-course/source/figures/acceptance/L09-model.tex` | 1 | PGFPlots + CSV | 5 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_acceptance_L10-model` | `fsl-course/source/figures/acceptance/L10-model.tex` | 1 | PGFPlots + CSV | 8 | **YES** | `fsl_source_figures_acceptance_L10-model` |
| `fsl_source_figures_acceptance_L14-check` | `fsl-course/source/figures/acceptance/L14-check.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_acceptance_L15-check` | `fsl-course/source/figures/acceptance/L15-check.tex` | 1 | TikZ 2D | 2 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_acceptance_L16-check` | `fsl-course/source/figures/acceptance/L16-check.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_acceptance_course-map` | `fsl-course/source/figures/acceptance/course-map.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_figures_depth-session_L02` | `fsl-course/source/figures/depth-session/L02.tex` | 1 | TikZ 2D | 2 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_depth-session_L03` | `fsl-course/source/figures/depth-session/L03.tex` | 1 | TikZ 2D | 2 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_depth-session_L04` | `fsl-course/source/figures/depth-session/L04.tex` | 1 | TikZ 2D | 2 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_figures_depth-session_L05` | `fsl-course/source/figures/depth-session/L05.tex` | 1 | TikZ 2D | 1 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_source_figures_expansion-dynamics_L09-bloch-convergence` | `fsl-course/source/figures/expansion-dynamics/L09-bloch-convergence.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-dynamics_L09-ensemble-window` | `fsl-course/source/figures/expansion-dynamics/L09-ensemble-window.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-dynamics_L10-area-detuning` | `fsl-course/source/figures/expansion-dynamics/L10-area-detuning.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-dynamics_L10-sech-trajectories` | `fsl-course/source/figures/expansion-dynamics/L10-sech-trajectories.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-foundations_L02-paraxial` | `fsl-course/source/figures/expansion-foundations/L02-paraxial.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-foundations_L02-source` | `fsl-course/source/figures/expansion-foundations/L02-source.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-foundations_L03-rabi` | `fsl-course/source/figures/expansion-foundations/L03-rabi.tex` | 1 | PGFPlots + CSV | 5 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-foundations_L03-ramsey` | `fsl-course/source/figures/expansion-foundations/L03-ramsey.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-foundations_L04-decay` | `fsl-course/source/figures/expansion-foundations/L04-decay.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-foundations_L04-saturation` | `fsl-course/source/figures/expansion-foundations/L04-saturation.tex` | 1 | PGFPlots + CSV | 5 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-medium_L05-echo` | `fsl-course/source/figures/expansion-medium/L05-echo.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-medium_L05-voigt` | `fsl-course/source/figures/expansion-medium/L05-voigt.tex` | 1 | PGFPlots + CSV | 6 | **YES** | `fsl_source_figures_expansion-medium_L05-voigt` |
| `fsl_source_figures_expansion-medium_L06-coupled-spectrum` | `fsl-course/source/figures/expansion-medium/L06-coupled-spectrum.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-medium_L06-entanglement` | `fsl-course/source/figures/expansion-medium/L06-entanglement.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-medium_L07-frantz-nodvik` | `fsl-course/source/figures/expansion-medium/L07-frantz-nodvik.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-medium_L07-recovery` | `fsl-course/source/figures/expansion-medium/L07-recovery.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-medium_L08-critical-coupling` | `fsl-course/source/figures/expansion-medium/L08-critical-coupling.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-medium_L08-output-coupling` | `fsl-course/source/figures/expansion-medium/L08-output-coupling.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-memory_l14-motion-geometry` | `fsl-course/source/figures/expansion-memory/l14-motion-geometry.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-memory_l14-polariton-transport` | `fsl-course/source/figures/expansion-memory/l14-polariton-transport.tex` | 1 | PGFPlots + CSV | 8 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-memory_l15-acknowledgement` | `fsl-course/source/figures/expansion-memory/l15-acknowledgement.tex` | 1 | PGFPlots + CSV | 8 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-memory_l15-multiplexing` | `fsl-course/source/figures/expansion-memory/l15-multiplexing.tex` | 1 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-memory_l16-noise-fidelity` | `fsl-course/source/figures/expansion-memory/l16-noise-fidelity.tex` | 1 | PGFPlots + CSV | 8 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_expansion-memory_l16-time-gate` | `fsl-course/source/figures/expansion-memory/l16-time-gate.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L02-model` | `fsl-course/source/figures/integral-review/L02-model.tex` | 1 | PGFPlots + CSV | 5 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L03-model` | `fsl-course/source/figures/integral-review/L03-model.tex` | 1 | PGFPlots + CSV | 4 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L04-model` | `fsl-course/source/figures/integral-review/L04-model.tex` | 1 | PGFPlots + CSV | 5 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L05-model` | `fsl-course/source/figures/integral-review/L05-model.tex` | 1 | PGFPlots + CSV | 5 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L06-exchange` | `fsl-course/source/figures/integral-review/L06-exchange.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L07-absorption` | `fsl-course/source/figures/integral-review/L07-absorption.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L07-linewidth` | `fsl-course/source/figures/integral-review/L07-linewidth.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L08-ringdown` | `fsl-course/source/figures/integral-review/L08-ringdown.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L08-stability` | `fsl-course/source/figures/integral-review/L08-stability.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L09-recurrence` | `fsl-course/source/figures/integral-review/L09-recurrence.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L10-bloch` | `fsl-course/source/figures/integral-review/L10-bloch.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L14-decay` | `fsl-course/source/figures/integral-review/L14-decay.tex` | 1 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_source_figures_integral-review_L15-modes` | `fsl-course/source/figures/integral-review/L15-modes.tex` | 1 | PGFPlots + CSV | 4 | no | `qm_source_seminar-12_seminar_12_f05` |
| `fsl_source_figures_integral-review_L16-fidelity` | `fsl-course/source/figures/integral-review/L16-fidelity.tex` | 1 | PGFPlots + CSV | 4 | no | `qm_source_seminar-12_seminar_12_f05` |
| `fsl_source_lectures_L01_diagrams_f01` | `fsl-course/source/lectures/L01/diagrams.tex` | 1 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f11` |
| `fsl_source_lectures_L01_diagrams_f02` | `fsl-course/source/lectures/L01/diagrams.tex` | 2 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L01_diagrams_f03` | `fsl-course/source/lectures/L01/diagrams.tex` | 3 | TikZ 2D | 8 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_lectures_L01_diagrams_f04` | `fsl-course/source/lectures/L01/diagrams.tex` | 4 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L01_diagrams_f05` | `fsl-course/source/lectures/L01/diagrams.tex` | 5 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f11` |
| `fsl_source_lectures_L01_diagrams_f06` | `fsl-course/source/lectures/L01/diagrams.tex` | 6 | TikZ 2D | 11 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `fsl_source_lectures_L01_diagrams_f07` | `fsl-course/source/lectures/L01/diagrams.tex` | 7 | TikZ 2D | 6 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L01_diagrams_f08` | `fsl-course/source/lectures/L01/diagrams.tex` | 8 | TikZ 2D | 10 | **YES** | `fsl_source_lectures_L01_diagrams_f08` |
| `fsl_source_lectures_L01_diagrams_f09` | `fsl-course/source/lectures/L01/diagrams.tex` | 9 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L01_diagrams_f10` | `fsl-course/source/lectures/L01/diagrams.tex` | 10 | TikZ 2D | 12 | no | `fsl_source_lectures_L01_diagrams_f08` |
| `fsl_source_lectures_L01_diagrams_f11` | `fsl-course/source/lectures/L01/diagrams.tex` | 11 | TikZ 2D | 6 | **YES** | `fsl_source_lectures_L01_diagrams_f11` |
| `fsl_source_lectures_L01_diagrams_f12` | `fsl-course/source/lectures/L01/diagrams.tex` | 12 | TikZ 2D | 13 | **YES** | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L02_diagrams_f01` | `fsl-course/source/lectures/L02/diagrams.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L02_diagrams_f02` | `fsl-course/source/lectures/L02/diagrams.tex` | 2 | TikZ 2D | 9 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_lectures_L02_diagrams_f03` | `fsl-course/source/lectures/L02/diagrams.tex` | 3 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L02_diagrams_f04` | `fsl-course/source/lectures/L02/diagrams.tex` | 4 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L02_diagrams_f05` | `fsl-course/source/lectures/L02/diagrams.tex` | 5 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L02_diagrams_f06` | `fsl-course/source/lectures/L02/diagrams.tex` | 6 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L02_diagrams_f07` | `fsl-course/source/lectures/L02/diagrams.tex` | 7 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L02_diagrams_f08` | `fsl-course/source/lectures/L02/diagrams.tex` | 8 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L02_diagrams_f09` | `fsl-course/source/lectures/L02/diagrams.tex` | 9 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L02_diagrams_f10` | `fsl-course/source/lectures/L02/diagrams.tex` | 10 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L02_diagrams_f11` | `fsl-course/source/lectures/L02/diagrams.tex` | 11 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L02_diagrams_f12` | `fsl-course/source/lectures/L02/diagrams.tex` | 12 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L02_diagrams_f13` | `fsl-course/source/lectures/L02/diagrams.tex` | 13 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_lectures_L03_diagrams_f01` | `fsl-course/source/lectures/L03/diagrams.tex` | 1 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f02` | `fsl-course/source/lectures/L03/diagrams.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f03` | `fsl-course/source/lectures/L03/diagrams.tex` | 3 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f04` | `fsl-course/source/lectures/L03/diagrams.tex` | 4 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f05` | `fsl-course/source/lectures/L03/diagrams.tex` | 5 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f06` | `fsl-course/source/lectures/L03/diagrams.tex` | 6 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f07` | `fsl-course/source/lectures/L03/diagrams.tex` | 7 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f08` | `fsl-course/source/lectures/L03/diagrams.tex` | 8 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L03_diagrams_f09` | `fsl-course/source/lectures/L03/diagrams.tex` | 9 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f10` | `fsl-course/source/lectures/L03/diagrams.tex` | 10 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L03_diagrams_f11` | `fsl-course/source/lectures/L03/diagrams.tex` | 11 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L03_diagrams_f12` | `fsl-course/source/lectures/L03/diagrams.tex` | 12 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L04_diagrams_f01` | `fsl-course/source/lectures/L04/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f02` | `fsl-course/source/lectures/L04/diagrams.tex` | 2 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f03` | `fsl-course/source/lectures/L04/diagrams.tex` | 3 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f04` | `fsl-course/source/lectures/L04/diagrams.tex` | 4 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L04_diagrams_f05` | `fsl-course/source/lectures/L04/diagrams.tex` | 5 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f06` | `fsl-course/source/lectures/L04/diagrams.tex` | 6 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f07` | `fsl-course/source/lectures/L04/diagrams.tex` | 7 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f08` | `fsl-course/source/lectures/L04/diagrams.tex` | 8 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L04_diagrams_f09` | `fsl-course/source/lectures/L04/diagrams.tex` | 9 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L04_diagrams_f10` | `fsl-course/source/lectures/L04/diagrams.tex` | 10 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L04_diagrams_f11` | `fsl-course/source/lectures/L04/diagrams.tex` | 11 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f12` | `fsl-course/source/lectures/L04/diagrams.tex` | 12 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L04_diagrams_f13` | `fsl-course/source/lectures/L04/diagrams.tex` | 13 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_lectures_L05_diagrams_f01` | `fsl-course/source/lectures/L05/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L05_diagrams_f02` | `fsl-course/source/lectures/L05/diagrams.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L05_diagrams_f03` | `fsl-course/source/lectures/L05/diagrams.tex` | 3 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L05_diagrams_f04` | `fsl-course/source/lectures/L05/diagrams.tex` | 4 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L05_diagrams_f05` | `fsl-course/source/lectures/L05/diagrams.tex` | 5 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L05_diagrams_f06` | `fsl-course/source/lectures/L05/diagrams.tex` | 6 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L05_diagrams_f07` | `fsl-course/source/lectures/L05/diagrams.tex` | 7 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L05_diagrams_f08` | `fsl-course/source/lectures/L05/diagrams.tex` | 8 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L05_diagrams_f09` | `fsl-course/source/lectures/L05/diagrams.tex` | 9 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L05_diagrams_f10` | `fsl-course/source/lectures/L05/diagrams.tex` | 10 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L05_diagrams_f11` | `fsl-course/source/lectures/L05/diagrams.tex` | 11 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L06_diagrams_f01` | `fsl-course/source/lectures/L06/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L06_diagrams_f02` | `fsl-course/source/lectures/L06/diagrams.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L06_diagrams_f03` | `fsl-course/source/lectures/L06/diagrams.tex` | 3 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L06_diagrams_f04` | `fsl-course/source/lectures/L06/diagrams.tex` | 4 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L06_diagrams_f05` | `fsl-course/source/lectures/L06/diagrams.tex` | 5 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L06_diagrams_f06` | `fsl-course/source/lectures/L06/diagrams.tex` | 6 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L06_diagrams_f07` | `fsl-course/source/lectures/L06/diagrams.tex` | 7 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L06_diagrams_f08` | `fsl-course/source/lectures/L06/diagrams.tex` | 8 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L06_diagrams_f09` | `fsl-course/source/lectures/L06/diagrams.tex` | 9 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L06_diagrams_f10` | `fsl-course/source/lectures/L06/diagrams.tex` | 10 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L07_diagrams_f01` | `fsl-course/source/lectures/L07/diagrams.tex` | 1 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L07_diagrams_f02` | `fsl-course/source/lectures/L07/diagrams.tex` | 2 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L07_diagrams_f03` | `fsl-course/source/lectures/L07/diagrams.tex` | 3 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L07_diagrams_f04` | `fsl-course/source/lectures/L07/diagrams.tex` | 4 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L07_diagrams_f05` | `fsl-course/source/lectures/L07/diagrams.tex` | 5 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L07_diagrams_f06` | `fsl-course/source/lectures/L07/diagrams.tex` | 6 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L07_diagrams_f07` | `fsl-course/source/lectures/L07/diagrams.tex` | 7 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L07_diagrams_f08` | `fsl-course/source/lectures/L07/diagrams.tex` | 8 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L08_diagrams_f01` | `fsl-course/source/lectures/L08/diagrams.tex` | 1 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L08_diagrams_f02` | `fsl-course/source/lectures/L08/diagrams.tex` | 2 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L08_diagrams_f03` | `fsl-course/source/lectures/L08/diagrams.tex` | 3 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L08_diagrams_f04` | `fsl-course/source/lectures/L08/diagrams.tex` | 4 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L08_diagrams_f05` | `fsl-course/source/lectures/L08/diagrams.tex` | 5 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L08_diagrams_f06` | `fsl-course/source/lectures/L08/diagrams.tex` | 6 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L08_diagrams_f07` | `fsl-course/source/lectures/L08/diagrams.tex` | 7 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L09_diagrams_f01` | `fsl-course/source/lectures/L09/diagrams.tex` | 1 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L09_diagrams_f02` | `fsl-course/source/lectures/L09/diagrams.tex` | 2 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L09_diagrams_f03` | `fsl-course/source/lectures/L09/diagrams.tex` | 3 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L09_diagrams_f04` | `fsl-course/source/lectures/L09/diagrams.tex` | 4 | TikZ 2D | 6 | **YES** | `fsl_source_lectures_L09_diagrams_f04` |
| `fsl_source_lectures_L09_diagrams_f05` | `fsl-course/source/lectures/L09/diagrams.tex` | 5 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L09_diagrams_f06` | `fsl-course/source/lectures/L09/diagrams.tex` | 6 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L09_diagrams_f07` | `fsl-course/source/lectures/L09/diagrams.tex` | 7 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L10_diagrams_f01` | `fsl-course/source/lectures/L10/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L10_diagrams_f02` | `fsl-course/source/lectures/L10/diagrams.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L10_diagrams_f03` | `fsl-course/source/lectures/L10/diagrams.tex` | 3 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L10_diagrams_f04` | `fsl-course/source/lectures/L10/diagrams.tex` | 4 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L10_diagrams_f05` | `fsl-course/source/lectures/L10/diagrams.tex` | 5 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L10_diagrams_f06` | `fsl-course/source/lectures/L10/diagrams.tex` | 6 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L10_diagrams_f07` | `fsl-course/source/lectures/L10/diagrams.tex` | 7 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L11_diagrams_f01` | `fsl-course/source/lectures/L11/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L11_diagrams_f02` | `fsl-course/source/lectures/L11/diagrams.tex` | 2 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L11_diagrams_f03` | `fsl-course/source/lectures/L11/diagrams.tex` | 3 | TikZ 2D | 14 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L11_diagrams_f04` | `fsl-course/source/lectures/L11/diagrams.tex` | 4 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L12_diagrams_f01` | `fsl-course/source/lectures/L12/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L12_diagrams_f02` | `fsl-course/source/lectures/L12/diagrams.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L12_diagrams_f03` | `fsl-course/source/lectures/L12/diagrams.tex` | 3 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L12_diagrams_f04` | `fsl-course/source/lectures/L12/diagrams.tex` | 4 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L12_diagrams_f05` | `fsl-course/source/lectures/L12/diagrams.tex` | 5 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_lectures_L13_diagrams_f01` | `fsl-course/source/lectures/L13/diagrams.tex` | 1 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L13_diagrams_f02` | `fsl-course/source/lectures/L13/diagrams.tex` | 2 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L13_diagrams_f03` | `fsl-course/source/lectures/L13/diagrams.tex` | 3 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L13_diagrams_f04` | `fsl-course/source/lectures/L13/diagrams.tex` | 4 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L13_diagrams_f05` | `fsl-course/source/lectures/L13/diagrams.tex` | 5 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L14_diagrams_f01` | `fsl-course/source/lectures/L14/diagrams.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L14_diagrams_f02` | `fsl-course/source/lectures/L14/diagrams.tex` | 2 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_lectures_L15_diagrams_f01` | `fsl-course/source/lectures/L15/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L15_diagrams_f02` | `fsl-course/source/lectures/L15/diagrams.tex` | 2 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L16_diagrams_f01` | `fsl-course/source/lectures/L16/diagrams.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_lectures_L16_diagrams_f02` | `fsl-course/source/lectures/L16/diagrams.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L01_notes_f01` | `fsl-course/source/notes/L01_notes.tex` | 1 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L01_notes_f02` | `fsl-course/source/notes/L01_notes.tex` | 2 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L01_notes_f03` | `fsl-course/source/notes/L01_notes.tex` | 3 | TikZ 2D | 9 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L02_notes_f01` | `fsl-course/source/notes/L02_notes.tex` | 1 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L02_notes_f02` | `fsl-course/source/notes/L02_notes.tex` | 2 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L02_notes_f03` | `fsl-course/source/notes/L02_notes.tex` | 3 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L02_notes_f04` | `fsl-course/source/notes/L02_notes.tex` | 4 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L03_notes_f01` | `fsl-course/source/notes/L03_notes.tex` | 1 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L03_notes_f02` | `fsl-course/source/notes/L03_notes.tex` | 2 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L03_notes_f03` | `fsl-course/source/notes/L03_notes.tex` | 3 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L04_notes_f01` | `fsl-course/source/notes/L04_notes.tex` | 1 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L04_notes_f02` | `fsl-course/source/notes/L04_notes.tex` | 2 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L04_notes_f03` | `fsl-course/source/notes/L04_notes.tex` | 3 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L04_notes_f04` | `fsl-course/source/notes/L04_notes.tex` | 4 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L05_notes_f01` | `fsl-course/source/notes/L05_notes.tex` | 1 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L05_notes_f02` | `fsl-course/source/notes/L05_notes.tex` | 2 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L05_notes_f03` | `fsl-course/source/notes/L05_notes.tex` | 3 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L05_notes_f04` | `fsl-course/source/notes/L05_notes.tex` | 4 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L05_notes_f05` | `fsl-course/source/notes/L05_notes.tex` | 5 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L05_notes_f06` | `fsl-course/source/notes/L05_notes.tex` | 6 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L06_notes_f01` | `fsl-course/source/notes/L06_notes.tex` | 1 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L06_notes_f02` | `fsl-course/source/notes/L06_notes.tex` | 2 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L06_notes_f03` | `fsl-course/source/notes/L06_notes.tex` | 3 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L06_notes_f04` | `fsl-course/source/notes/L06_notes.tex` | 4 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L07_notes_f01` | `fsl-course/source/notes/L07_notes.tex` | 1 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L07_notes_f02` | `fsl-course/source/notes/L07_notes.tex` | 2 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L07_notes_f03` | `fsl-course/source/notes/L07_notes.tex` | 3 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L08_notes_f01` | `fsl-course/source/notes/L08_notes.tex` | 1 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L08_notes_f02` | `fsl-course/source/notes/L08_notes.tex` | 2 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L08_notes_f03` | `fsl-course/source/notes/L08_notes.tex` | 3 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L08_notes_f04` | `fsl-course/source/notes/L08_notes.tex` | 4 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L09_notes_f01` | `fsl-course/source/notes/L09_notes.tex` | 1 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L09_notes_f02` | `fsl-course/source/notes/L09_notes.tex` | 2 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L09_notes_f03` | `fsl-course/source/notes/L09_notes.tex` | 3 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L09_notes_f04` | `fsl-course/source/notes/L09_notes.tex` | 4 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L10_notes_f01` | `fsl-course/source/notes/L10_notes.tex` | 1 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L10_notes_f02` | `fsl-course/source/notes/L10_notes.tex` | 2 | TikZ 2D | 12 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L10_notes_f03` | `fsl-course/source/notes/L10_notes.tex` | 3 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L11_notes_f01` | `fsl-course/source/notes/L11_notes.tex` | 1 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L11_notes_f02` | `fsl-course/source/notes/L11_notes.tex` | 2 | TikZ 2D | 11 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L11_notes_f03` | `fsl-course/source/notes/L11_notes.tex` | 3 | TikZ 2D | 17 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L11_notes_f04` | `fsl-course/source/notes/L11_notes.tex` | 4 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L11_notes_f05` | `fsl-course/source/notes/L11_notes.tex` | 5 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L12_notes_f01` | `fsl-course/source/notes/L12_notes.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L12_notes_f02` | `fsl-course/source/notes/L12_notes.tex` | 2 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L12_notes_f03` | `fsl-course/source/notes/L12_notes.tex` | 3 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `fsl_source_notes_L12_notes_f04` | `fsl-course/source/notes/L12_notes.tex` | 4 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L13_notes_f01` | `fsl-course/source/notes/L13_notes.tex` | 1 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L13_notes_f02` | `fsl-course/source/notes/L13_notes.tex` | 2 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L13_notes_f03` | `fsl-course/source/notes/L13_notes.tex` | 3 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L13_notes_f04` | `fsl-course/source/notes/L13_notes.tex` | 4 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L14_notes_f01` | `fsl-course/source/notes/L14_notes.tex` | 1 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L14_notes_f02` | `fsl-course/source/notes/L14_notes.tex` | 2 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L14_notes_f03` | `fsl-course/source/notes/L14_notes.tex` | 3 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L14_notes_f04` | `fsl-course/source/notes/L14_notes.tex` | 4 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L15_notes_f01` | `fsl-course/source/notes/L15_notes.tex` | 1 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L15_notes_f02` | `fsl-course/source/notes/L15_notes.tex` | 2 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L15_notes_f03` | `fsl-course/source/notes/L15_notes.tex` | 3 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L15_notes_f04` | `fsl-course/source/notes/L15_notes.tex` | 4 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L16_notes_f01` | `fsl-course/source/notes/L16_notes.tex` | 1 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L16_notes_f02` | `fsl-course/source/notes/L16_notes.tex` | 2 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_source_notes_L16_notes_f03` | `fsl-course/source/notes/L16_notes.tex` | 3 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_source_notes_L16_notes_f04` | `fsl-course/source/notes/L16_notes.tex` | 4 | TikZ 2D | 10 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_editions_av-slides_source_tikz_dus_02` | `fsl-course/editions/av-slides/source/tikz/dus_02.tex` | 1 | TikZ 2D | 10 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `fsl_editions_av-slides_source_tikz_dus_03` | `fsl-course/editions/av-slides/source/tikz/dus_03.tex` | 1 | TikZ 2D | 6 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_editions_av-slides_source_tikz_dus_04` | `fsl-course/editions/av-slides/source/tikz/dus_04.tex` | 1 | TikZ 2D | 5 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_editions_av-slides_source_tikz_dus_05` | `fsl-course/editions/av-slides/source/tikz/dus_05.tex` | 1 | TikZ 2D | 6 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `fsl_editions_av-slides_source_tikz_dus_05_r2` | `fsl-course/editions/av-slides/source/tikz/dus_05_r2.tex` | 1 | PGFPlots | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_editions_av-slides_source_tikz_lek3_20` | `fsl-course/editions/av-slides/source/tikz/lek3_20.tex` | 1 | PGFPlots | 6 | **YES** | `fsl_editions_av-slides_source_tikz_lek3_20` |
| `fsl_editions_av-slides_source_tikz_pole_03` | `fsl-course/editions/av-slides/source/tikz/pole_03.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_editions_av-slides_source_tikz_pole_13` | `fsl-course/editions/av-slides/source/tikz/pole_13.tex` | 1 | PGFPlots | 8 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_editions_av-slides_source_tikz_pole_14` | `fsl-course/editions/av-slides/source/tikz/pole_14.tex` | 1 | TikZ 2D | 10 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_editions_av-slides_source_tikz_r3_lorenz_trajectory` | `fsl-course/editions/av-slides/source/tikz/r3_lorenz_trajectory.tex` | 1 | PGFPlots + CSV | 4 | no | `qm_source_seminar-12_seminar_12_f05` |
| `fsl_editions_av-slides_source_tikz_r3_peak_front` | `fsl-course/editions/av-slides/source/tikz/r3_peak_front.tex` | 1 | PGFPlots | 9 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_editions_av-slides_source_tikz_r3_sech_pulse` | `fsl-course/editions/av-slides/source/tikz/r3_sech_pulse.tex` | 1 | PGFPlots | 3 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_editions_av-slides_source_tikz_resonance_clean` | `fsl-course/editions/av-slides/source/tikz/resonance_clean.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_editions_av-slides_source_tikz_rezonans_05` | `fsl-course/editions/av-slides/source/tikz/rezonans_05.tex` | 1 | TikZ 2D | 8 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `fsl_editions_av-slides_source_tikz_rezonans_08` | `fsl-course/editions/av-slides/source/tikz/rezonans_08.tex` | 1 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_editions_av-slides_source_tikz_rezonans_16` | `fsl-course/editions/av-slides/source/tikz/rezonans_16.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `fsl_editions_av-slides_source_tikz_stats_02_r2` | `fsl-course/editions/av-slides/source/tikz/stats_02_r2.tex` | 1 | PGFPlots | 4 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_editions_av-slides_source_tikz_stats_03_r2` | `fsl-course/editions/av-slides/source/tikz/stats_03_r2.tex` | 1 | PGFPlots | 4 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_editions_av-slides_source_tikz_stats_06_r2` | `fsl-course/editions/av-slides/source/tikz/stats_06_r2.tex` | 1 | PGFPlots | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `fsl_originals_overleaf__tikz_images_f01` | `fsl-course/originals/overleaf/_tikz_images.tex` | 1 | PGFPlots | 18 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f02` | `fsl-course/originals/overleaf/_tikz_images.tex` | 2 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f03` | `fsl-course/originals/overleaf/_tikz_images.tex` | 3 | TikZ 2D | 15 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f04` | `fsl-course/originals/overleaf/_tikz_images.tex` | 4 | PGFPlots | 22 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f05` | `fsl-course/originals/overleaf/_tikz_images.tex` | 5 | PGFPlots | 23 | **YES** | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f06` | `fsl-course/originals/overleaf/_tikz_images.tex` | 6 | TikZ 2D | 15 | no | `fsl_originals_overleaf__tikz_images_f34` |
| `fsl_originals_overleaf__tikz_images_f07` | `fsl-course/originals/overleaf/_tikz_images.tex` | 7 | PGFPlots | 20 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f08` | `fsl-course/originals/overleaf/_tikz_images.tex` | 8 | PGFPlots | 18 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f09` | `fsl-course/originals/overleaf/_tikz_images.tex` | 9 | PGFPlots | 22 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f10` | `fsl-course/originals/overleaf/_tikz_images.tex` | 10 | TikZ 2D | 17 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f11` | `fsl-course/originals/overleaf/_tikz_images.tex` | 11 | PGFPlots | 15 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f12` | `fsl-course/originals/overleaf/_tikz_images.tex` | 12 | PGFPlots | 16 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f13` | `fsl-course/originals/overleaf/_tikz_images.tex` | 13 | PGFPlots | 20 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f14` | `fsl-course/originals/overleaf/_tikz_images.tex` | 14 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f15` | `fsl-course/originals/overleaf/_tikz_images.tex` | 15 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f16` | `fsl-course/originals/overleaf/_tikz_images.tex` | 16 | PGFPlots | 15 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f17` | `fsl-course/originals/overleaf/_tikz_images.tex` | 17 | TikZ 2D | 15 | no | `fsl_originals_overleaf__tikz_images_f34` |
| `fsl_originals_overleaf__tikz_images_f18` | `fsl-course/originals/overleaf/_tikz_images.tex` | 18 | TikZ 2D | 16 | no | `fsl_originals_overleaf__tikz_images_f34` |
| `fsl_originals_overleaf__tikz_images_f19` | `fsl-course/originals/overleaf/_tikz_images.tex` | 19 | TikZ 2D | 14 | no | `fsl_originals_overleaf__tikz_images_f34` |
| `fsl_originals_overleaf__tikz_images_f20` | `fsl-course/originals/overleaf/_tikz_images.tex` | 20 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f21` | `fsl-course/originals/overleaf/_tikz_images.tex` | 21 | PGFPlots | 17 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f22` | `fsl-course/originals/overleaf/_tikz_images.tex` | 22 | PGFPlots | 17 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f23` | `fsl-course/originals/overleaf/_tikz_images.tex` | 23 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f24` | `fsl-course/originals/overleaf/_tikz_images.tex` | 24 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f25` | `fsl-course/originals/overleaf/_tikz_images.tex` | 25 | TikZ 2D | 14 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f26` | `fsl-course/originals/overleaf/_tikz_images.tex` | 26 | PGFPlots | 21 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f27` | `fsl-course/originals/overleaf/_tikz_images.tex` | 27 | PGFPlots | 21 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f28` | `fsl-course/originals/overleaf/_tikz_images.tex` | 28 | PGFPlots | 18 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f29` | `fsl-course/originals/overleaf/_tikz_images.tex` | 29 | PGFPlots | 17 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f30` | `fsl-course/originals/overleaf/_tikz_images.tex` | 30 | TikZ 2D | 16 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f31` | `fsl-course/originals/overleaf/_tikz_images.tex` | 31 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f32` | `fsl-course/originals/overleaf/_tikz_images.tex` | 32 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f33` | `fsl-course/originals/overleaf/_tikz_images.tex` | 33 | TikZ 2D | 14 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f34` | `fsl-course/originals/overleaf/_tikz_images.tex` | 34 | TikZ 2D | 21 | **YES** | `fsl_originals_overleaf__tikz_images_f34` |
| `fsl_originals_overleaf__tikz_images_f35` | `fsl-course/originals/overleaf/_tikz_images.tex` | 35 | TikZ 2D | 17 | **YES** | `fsl_originals_overleaf__tikz_images_f35` |
| `fsl_originals_overleaf__tikz_images_f36` | `fsl-course/originals/overleaf/_tikz_images.tex` | 36 | PGFPlots | 16 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f38` | `fsl-course/originals/overleaf/_tikz_images.tex` | 38 | PGFPlots | 18 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f39` | `fsl-course/originals/overleaf/_tikz_images.tex` | 39 | TikZ 2D | 14 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf__tikz_images_f40` | `fsl-course/originals/overleaf/_tikz_images.tex` | 40 | PGFPlots | 21 | no | `fsl_originals_overleaf__tikz_images_f34` |
| `fsl_originals_overleaf__tikz_images_f41` | `fsl-course/originals/overleaf/_tikz_images.tex` | 41 | PGFPlots | 14 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch6_andreev_f02` | `fsl-course/originals/overleaf/ch6_andreev.tex` | 2 | TikZ 2D | 8 | no | `fsl_originals_overleaf_ch6_andreev_f03` |
| `fsl_originals_overleaf_ch6_andreev_f03` | `fsl-course/originals/overleaf/ch6_andreev.tex` | 3 | TikZ 2D | 8 | **YES** | `fsl_originals_overleaf_ch6_andreev_f03` |
| `fsl_originals_overleaf_ch_11_f01` | `fsl-course/originals/overleaf/ch_11.tex` | 1 | PGFPlots | 11 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_13_f01` | `fsl-course/originals/overleaf/ch_13.tex` | 1 | PGFPlots | 6 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_13_f02` | `fsl-course/originals/overleaf/ch_13.tex` | 2 | PGFPlots | 9 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_4` | `fsl-course/originals/overleaf/ch_4.tex` | 1 | TikZ 2D | 1 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_5_f04` | `fsl-course/originals/overleaf/ch_5.tex` | 4 | TikZ 2D | 1 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_7_f01` | `fsl-course/originals/overleaf/ch_7.tex` | 1 | PGFPlots | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_8_f01` | `fsl-course/originals/overleaf/ch_8.tex` | 1 | PGFPlots | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_8_f02` | `fsl-course/originals/overleaf/ch_8.tex` | 2 | PGFPlots | 8 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `fsl_originals_overleaf_ch_8_f03` | `fsl-course/originals/overleaf/ch_8.tex` | 3 | PGFPlots | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |

### `usp-course` (126 уникальных рисунков)

| ID | Исходник | № | Категория | Фич | В мин. наборе | Покрывается образцом |
| --- | --- | ---: | --- | ---: | :---: | --- |
| `usp_source_data_usp_redraws_20261130_figures_tikz_pgfplots_IAC_gaussian_slid` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/pgfplots/IAC_gaussian_slide.tex` | 1 | PGFPlots + CSV | 13 | no | `qm_source_seminar-14_seminar_14_f04` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_pgfplots_L12_IAC_component` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/pgfplots/L12_IAC_components_pgfplots.tex` | 1 | PGFPlots + CSV | 9 | no | `qm_source_seminar-14_seminar_14_f04` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_pgfplots_L12_IAC_gaussian_` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/pgfplots/L12_IAC_gaussian_pgfplots.tex` | 1 | PGFPlots + CSV | 10 | no | `qm_source_seminar-14_seminar_14_f04` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_pgfplots_L12_IAC_sech_pgfp` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/pgfplots/L12_IAC_sech_pgfplots.tex` | 1 | PGFPlots + CSV | 9 | no | `qm_source_seminar-14_seminar_14_f04` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_pgfplots_L15_hydrogen_matr` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/pgfplots/L15_hydrogen_matrix_pgfplots.tex` | 1 | TikZ 3D | 10 | no | `qm_source_seminar-14_seminar_14_f04` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_slide_variants_L07_co2_nor` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/slide_variants/L07_co2_normal_modes.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_slide_variants_L07_rotor_J` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/slide_variants/L07_rotor_Jm_levels.tex` | 1 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_slide_variants_L07_rotor_c` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/slide_variants/L07_rotor_coordinates.tex` | 1 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_slide_variants_L08_quasi_f` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/slide_variants/L08_quasi_fermi_bands.tex` | 1 | TikZ 2D | 8 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_slide_variants_L12_spatial` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/slide_variants/L12_spatial_delay_encoding.tex` | 1 | TikZ 2D | 15 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L04_echo_phase_matchin` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L04_echo_phase_matching.tex` | 1 | TikZ 2D | 13 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L04_echo_rephasing` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L04_echo_rephasing.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L04_fwm_directions` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L04_fwm_directions.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L07_co2_normal_modes` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L07_co2_normal_modes.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L07_rotor_Jm_levels` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L07_rotor_Jm_levels.tex` | 1 | TikZ 2D | 13 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L07_rotor_coordinates` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L07_rotor_coordinates.tex` | 1 | TikZ 2D | 15 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L08_acoustic_optic_mod` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L08_acoustic_optic_modes.tex` | 1 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L08_f_center` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L08_f_center.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L08_mass_spring_chains` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L08_mass_spring_chains.tex` | 1 | TikZ 2D | 14 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L08_normal_umklapp` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L08_normal_umklapp.tex` | 1 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L08_quasi_fermi_bands` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L08_quasi_fermi_bands.tex` | 1 | TikZ 2D | 14 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L08_superlattice_stack` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L08_superlattice_stack.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L09_bloch_reduced_zone` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L09_bloch_reduced_zone.tex` | 1 | TikZ 2D | 14 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L09_landau_subbands` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L09_landau_subbands.tex` | 1 | TikZ 2D | 13 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L09_periodic_potential` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L09_periodic_potential.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L09_wannier_stark_ladd` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L09_wannier_stark_ladder.tex` | 1 | TikZ 2D | 14 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L12_frog_constraint_se` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L12_frog_constraint_sets.tex` | 1 | TikZ 2D | 13 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L12_frog_projection_lo` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L12_frog_projection_loop.tex` | 1 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L12_pg_frog_setup` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L12_pg_frog_setup.tex` | 1 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_data_usp_redraws_20261130_figures_tikz_src_L12_spatial_delay_enco` | `usp-course/source/data/usp_redraws_20261130/figures/tikz/src/L12_spatial_delay_encoding.tex` | 1 | TikZ 2D | 15 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_docs_A1_course_program` | `usp-course/source/docs/A1_course_program.tex` | 1 | TikZ 2D | 5 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_docs_tex_01_USP_LECTURE_PLAN` | `usp-course/source/docs/tex/01_USP_LECTURE_PLAN.tex` | 1 | TikZ 2D | 5 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_lectures_L01_slides_f01` | `usp-course/source/lectures/L01/slides.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L01_slides_f02` | `usp-course/source/lectures/L01/slides.tex` | 2 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L01_slides_f03` | `usp-course/source/lectures/L01/slides.tex` | 3 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L02_slides_f01` | `usp-course/source/lectures/L02/slides.tex` | 1 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `usp_source_lectures_L02_slides_f02` | `usp-course/source/lectures/L02/slides.tex` | 2 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L02_slides_f03` | `usp-course/source/lectures/L02/slides.tex` | 3 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L03_slides_f01` | `usp-course/source/lectures/L03/slides.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L03_slides_f02` | `usp-course/source/lectures/L03/slides.tex` | 2 | TikZ 2D | 12 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_lectures_L04_slides_f01` | `usp-course/source/lectures/L04/slides.tex` | 1 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L04_slides_f02` | `usp-course/source/lectures/L04/slides.tex` | 2 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L04_slides_f03` | `usp-course/source/lectures/L04/slides.tex` | 3 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L04_slides_f04` | `usp-course/source/lectures/L04/slides.tex` | 4 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L05_slides_f01` | `usp-course/source/lectures/L05/slides.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L05_slides_f02` | `usp-course/source/lectures/L05/slides.tex` | 2 | TikZ 2D | 8 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_lectures_L06_slides_f01` | `usp-course/source/lectures/L06/slides.tex` | 1 | TikZ 2D | 6 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L06_slides_f02` | `usp-course/source/lectures/L06/slides.tex` | 2 | TikZ 2D | 4 | no | `fsl_source_figures_acceptance_L07-model` |
| `usp_source_lectures_L07_slides_f01` | `usp-course/source/lectures/L07/slides.tex` | 1 | TikZ 2D | 3 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L07_slides_f02` | `usp-course/source/lectures/L07/slides.tex` | 2 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L08_slides_f01` | `usp-course/source/lectures/L08/slides.tex` | 1 | TikZ 2D | 8 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L08_slides_f02` | `usp-course/source/lectures/L08/slides.tex` | 2 | TikZ 2D | 9 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L09_slides` | `usp-course/source/lectures/L09/slides.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L10_slides` | `usp-course/source/lectures/L10/slides.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L11_slides_f01` | `usp-course/source/lectures/L11/slides.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L11_slides_f02` | `usp-course/source/lectures/L11/slides.tex` | 2 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L11_slides_f03` | `usp-course/source/lectures/L11/slides.tex` | 3 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L12_slides` | `usp-course/source/lectures/L12/slides.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_lectures_L16_slides_f01` | `usp-course/source/lectures/L16/slides.tex` | 1 | TikZ 2D | 8 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_lectures_L16_slides_f02` | `usp-course/source/lectures/L16/slides.tex` | 2 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `usp_source_lectures_L17_slides_f01` | `usp-course/source/lectures/L17/slides.tex` | 1 | TikZ 2D | 9 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_lectures_L17_slides_f02` | `usp-course/source/lectures/L17/slides.tex` | 2 | TikZ 2D | 3 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L18_slides_f01` | `usp-course/source/lectures/L18/slides.tex` | 1 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_lectures_L18_slides_f02` | `usp-course/source/lectures/L18/slides.tex` | 2 | PGFPlots | 8 | no | `qm_source_seminar-14_seminar_14_f04` |
| `usp_source_models_tikz-schematics_arch_L01_wavepacket` | `usp-course/source/models/tikz-schematics/arch_L01_wavepacket.tex` | 1 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L02_active_passive_ml` | `usp-course/source/models/tikz-schematics/arch_L02_active_passive_ml.tex` | 1 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L02_mode_interference` | `usp-course/source/models/tikz-schematics/arch_L02_mode_interference.tex` | 1 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L02_pulse_train` | `usp-course/source/models/tikz-schematics/arch_L02_pulse_train.tex` | 1 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L02_ring_dye_cavity` | `usp-course/source/models/tikz-schematics/arch_L02_ring_dye_cavity.tex` | 1 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L04_pulse_breakup` | `usp-course/source/models/tikz-schematics/arch_L04_pulse_breakup.tex` | 1 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L04_zero_pi_pulse` | `usp-course/source/models/tikz-schematics/arch_L04_zero_pi_pulse.tex` | 1 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L06_berry_sphere` | `usp-course/source/models/tikz-schematics/arch_L06_berry_sphere.tex` | 1 | TikZ 2D | 8 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_models_tikz-schematics_arch_L07_jablonski_dye` | `usp-course/source/models/tikz-schematics/arch_L07_jablonski_dye.tex` | 1 | TikZ 2D | 8 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L07_morse_vs_harmonic` | `usp-course/source/models/tikz-schematics/arch_L07_morse_vs_harmonic.tex` | 1 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_models_tikz-schematics_arch_L07_rovib_branches` | `usp-course/source/models/tikz-schematics/arch_L07_rovib_branches.tex` | 1 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `usp_source_models_tikz-schematics_arch_L07_rovib_pr_spectrum` | `usp-course/source/models/tikz-schematics/arch_L07_rovib_pr_spectrum.tex` | 1 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` | `usp-course/source/models/tikz-schematics/arch_L07_vibronic_terms.tex` | 1 | TikZ 2D | 9 | **YES** | `usp_source_models_tikz-schematics_arch_L07_vibronic_terms` |
| `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` | `usp-course/source/models/tikz-schematics/arch_L08_carrier_thermalization.tex` | 1 | TikZ 2D | 13 | **YES** | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L08_kspace_shells` | `usp-course/source/models/tikz-schematics/arch_L08_kspace_shells.tex` | 1 | TikZ 2D | 10 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_models_tikz-schematics_arch_L09_cavity_types` | `usp-course/source/models/tikz-schematics/arch_L09_cavity_types.tex` | 1 | TikZ 2D | 6 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L09_sesam_bragg_qw` | `usp-course/source/models/tikz-schematics/arch_L09_sesam_bragg_qw.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_models_tikz-schematics_arch_L09_sesam_reflectivity` | `usp-course/source/models/tikz-schematics/arch_L09_sesam_reflectivity.tex` | 1 | TikZ 2D | 5 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L10_chirped_mirror` | `usp-course/source/models/tikz-schematics/arch_L10_chirped_mirror.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_models_tikz-schematics_arch_L10_prism_compressor` | `usp-course/source/models/tikz-schematics/arch_L10_prism_compressor.tex` | 1 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L11_grating_compressor` | `usp-course/source/models/tikz-schematics/arch_L11_grating_compressor.tex` | 1 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L12_autocorrelator_setup` | `usp-course/source/models/tikz-schematics/arch_L12_autocorrelator_setup.tex` | 1 | TikZ 2D | 6 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L12_deconv_factors` | `usp-course/source/models/tikz-schematics/arch_L12_deconv_factors.tex` | 1 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L12_frog_five_geometries` | `usp-course/source/models/tikz-schematics/arch_L12_frog_five_geometries.tex` | 1 | TikZ 2D | 4 | **YES** | `usp_source_models_tikz-schematics_arch_L12_frog_five_geometries` |
| `usp_source_models_tikz-schematics_arch_L12_shg_frog_setup` | `usp-course/source/models/tikz-schematics/arch_L12_shg_frog_setup.tex` | 1 | TikZ 2D | 9 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L12_spider_setup` | `usp-course/source/models/tikz-schematics/arch_L12_spider_setup.tex` | 1 | TikZ 2D | 9 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_arch_L13_intensity_scales` | `usp-course/source/models/tikz-schematics/arch_L13_intensity_scales.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_models_tikz-schematics_cpa_equal_energy` | `usp-course/source/models/tikz-schematics/cpa_equal_energy.tex` | 1 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_editorial_L01_attosecond_components` | `usp-course/source/models/tikz-schematics/editorial_L01_attosecond_components.tex` | 1 | TikZ 2D | 3 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_models_tikz-schematics_web_L09_klm_soft_aperture` | `usp-course/source/models/tikz-schematics/web_L09_klm_soft_aperture.tex` | 1 | TikZ 2D | 6 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_models_tikz-schematics_web_L11_freq_comb_ceo` | `usp-course/source/models/tikz-schematics/web_L11_freq_comb_ceo.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_models_tikz-schematics_web_L11_stretcher_compressor` | `usp-course/source/models/tikz-schematics/web_L11_stretcher_compressor.tex` | 1 | TikZ 2D | 9 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L01_notes` | `usp-course/source/notes/L01_notes.tex` | 1 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L02_notes` | `usp-course/source/notes/L02_notes.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_notes_L03_notes` | `usp-course/source/notes/L03_notes.tex` | 1 | TikZ 2D | 14 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_notes_L04_notes` | `usp-course/source/notes/L04_notes.tex` | 1 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_notes_L05_notes` | `usp-course/source/notes/L05_notes.tex` | 1 | TikZ 2D | 13 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L06_notes_f01` | `usp-course/source/notes/L06_notes.tex` | 1 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L06_notes_f02` | `usp-course/source/notes/L06_notes.tex` | 2 | TikZ 2D | 4 | no | `fsl_source_figures_acceptance_L07-model` |
| `usp_source_notes_L07_notes` | `usp-course/source/notes/L07_notes.tex` | 1 | TikZ 2D | 3 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L08_notes_f01` | `usp-course/source/notes/L08_notes.tex` | 1 | TikZ 2D | 6 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L08_notes_f02` | `usp-course/source/notes/L08_notes.tex` | 2 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L09_notes` | `usp-course/source/notes/L09_notes.tex` | 1 | TikZ 2D | 7 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L10_notes` | `usp-course/source/notes/L10_notes.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_notes_L11_notes_f01` | `usp-course/source/notes/L11_notes.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_notes_L11_notes_f02` | `usp-course/source/notes/L11_notes.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_notes_L12_notes` | `usp-course/source/notes/L12_notes.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_notes_L13_notes` | `usp-course/source/notes/L13_notes.tex` | 1 | TikZ 2D | 13 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L14_notes` | `usp-course/source/notes/L14_notes.tex` | 1 | TikZ 2D | 6 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `usp_source_notes_L15_notes` | `usp-course/source/notes/L15_notes.tex` | 1 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_notes_L16_notes` | `usp-course/source/notes/L16_notes.tex` | 1 | TikZ 2D | 8 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `usp_source_notes_L17_notes` | `usp-course/source/notes/L17_notes.tex` | 1 | TikZ 2D | 4 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_notes_L18_notes` | `usp-course/source/notes/L18_notes.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_shared_figures_tikz_rebuilt_L07_four_level_archive` | `usp-course/source/shared/figures/tikz_rebuilt_L07_four_level_archive.tex` | 1 | TikZ 2D | 5 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_shared_figures_tikz_rebuilt_L07_four_level_cycle` | `usp-course/source/shared/figures/tikz_rebuilt_L07_four_level_cycle.tex` | 1 | TikZ 2D | 4 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `usp_source_shared_figures_tikz_rebuilt_L10_mode_locking` | `usp-course/source/shared/figures/tikz_rebuilt_L10_mode_locking.tex` | 1 | TikZ 2D | 7 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_shared_figures_tikz_rebuilt_L12_frog_variants` | `usp-course/source/shared/figures/tikz_rebuilt_L12_frog_variants.tex` | 1 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_shared_figures_tikz_rebuilt_L12_spider_sfg` | `usp-course/source/shared/figures/tikz_rebuilt_L12_spider_sfg.tex` | 1 | TikZ 2D | 15 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `usp_source_shared_figures_tikz_rebuilt_review_mode_interference` | `usp-course/source/shared/figures/tikz_rebuilt_review_mode_interference.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_shared_figures_tikz_rebuilt_review_pulse_train` | `usp-course/source/shared/figures/tikz_rebuilt_review_pulse_train.tex` | 1 | TikZ 2D | 12 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_source_shared_figures_tikz_schematics_f33` | `usp-course/source/shared/figures/tikz_schematics.tex` | 33 | TikZ 2D | 10 | no | `fsl_originals_overleaf__tikz_images_f05` |
| `usp_originals_lectures_lection16a` | `usp-course/originals/lectures/lection16a.tex` | 1 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |

### `lsm-course` (83 уникальных рисунков)

| ID | Исходник | № | Категория | Фич | В мин. наборе | Покрывается образцом |
| --- | --- | ---: | --- | ---: | :---: | --- |
| `lsm_source_docs_A1_course_program` | `lsm-course/source/docs/A1_course_program.tex` | 1 | TikZ 2D | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `lsm_source_lectures_L01_diagrams_f01` | `lsm-course/source/lectures/L01/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L01_diagrams_f02` | `lsm-course/source/lectures/L01/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L01_diagrams_f03` | `lsm-course/source/lectures/L01/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L01_diagrams_f04` | `lsm-course/source/lectures/L01/diagrams.tex` | 4 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L01_diagrams_f05` | `lsm-course/source/lectures/L01/diagrams.tex` | 5 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L02_diagrams_f01` | `lsm-course/source/lectures/L02/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L02_diagrams_f02` | `lsm-course/source/lectures/L02/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L02_diagrams_f03` | `lsm-course/source/lectures/L02/diagrams.tex` | 3 | TikZ 2D | 8 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `lsm_source_lectures_L02_diagrams_f04` | `lsm-course/source/lectures/L02/diagrams.tex` | 4 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L02_diagrams_f05` | `lsm-course/source/lectures/L02/diagrams.tex` | 5 | TikZ 2D | 3 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L02_diagrams_f06` | `lsm-course/source/lectures/L02/diagrams.tex` | 6 | TikZ 2D | 6 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L03_diagrams_f01` | `lsm-course/source/lectures/L03/diagrams.tex` | 1 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L03_diagrams_f02` | `lsm-course/source/lectures/L03/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L03_diagrams_f03` | `lsm-course/source/lectures/L03/diagrams.tex` | 3 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L03_diagrams_f04` | `lsm-course/source/lectures/L03/diagrams.tex` | 4 | TikZ 2D | 11 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `lsm_source_lectures_L04_diagrams_f01` | `lsm-course/source/lectures/L04/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L04_diagrams_f02` | `lsm-course/source/lectures/L04/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L04_diagrams_f03` | `lsm-course/source/lectures/L04/diagrams.tex` | 3 | TikZ 2D | 10 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `lsm_source_lectures_L04_diagrams_f04` | `lsm-course/source/lectures/L04/diagrams.tex` | 4 | TikZ 2D | 12 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L04_diagrams_f05` | `lsm-course/source/lectures/L04/diagrams.tex` | 5 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L05_diagrams_f01` | `lsm-course/source/lectures/L05/diagrams.tex` | 1 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L05_diagrams_f02` | `lsm-course/source/lectures/L05/diagrams.tex` | 2 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L05_diagrams_f03` | `lsm-course/source/lectures/L05/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L05_diagrams_f04` | `lsm-course/source/lectures/L05/diagrams.tex` | 4 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L06_diagrams_f01` | `lsm-course/source/lectures/L06/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L06_diagrams_f02` | `lsm-course/source/lectures/L06/diagrams.tex` | 2 | TikZ 2D | 14 | **YES** | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L06_diagrams_f03` | `lsm-course/source/lectures/L06/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L06_diagrams_f04` | `lsm-course/source/lectures/L06/diagrams.tex` | 4 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L06_diagrams_f05` | `lsm-course/source/lectures/L06/diagrams.tex` | 5 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L07_diagrams_f01` | `lsm-course/source/lectures/L07/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L07_diagrams_f02` | `lsm-course/source/lectures/L07/diagrams.tex` | 2 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L07_diagrams_f03` | `lsm-course/source/lectures/L07/diagrams.tex` | 3 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L07_diagrams_f04` | `lsm-course/source/lectures/L07/diagrams.tex` | 4 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L07_part4` | `lsm-course/source/lectures/L07/part4.tex` | 1 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L08_diagrams_f01` | `lsm-course/source/lectures/L08/diagrams.tex` | 1 | TikZ 2D | 5 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L08_diagrams_f02` | `lsm-course/source/lectures/L08/diagrams.tex` | 2 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L08_diagrams_f03` | `lsm-course/source/lectures/L08/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L09_diagrams_f01` | `lsm-course/source/lectures/L09/diagrams.tex` | 1 | TikZ 2D | 8 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L09_diagrams_f02` | `lsm-course/source/lectures/L09/diagrams.tex` | 2 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L09_diagrams_f03` | `lsm-course/source/lectures/L09/diagrams.tex` | 3 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L09_diagrams_f04` | `lsm-course/source/lectures/L09/diagrams.tex` | 4 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L10_diagrams_f01` | `lsm-course/source/lectures/L10/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L10_diagrams_f02` | `lsm-course/source/lectures/L10/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L10_diagrams_f03` | `lsm-course/source/lectures/L10/diagrams.tex` | 3 | TikZ 2D | 8 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L10_diagrams_f04` | `lsm-course/source/lectures/L10/diagrams.tex` | 4 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L10_diagrams_f05` | `lsm-course/source/lectures/L10/diagrams.tex` | 5 | TikZ 2D | 10 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `lsm_source_lectures_L11_diagrams_f01` | `lsm-course/source/lectures/L11/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L11_diagrams_f02` | `lsm-course/source/lectures/L11/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L11_diagrams_f03` | `lsm-course/source/lectures/L11/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L12_diagrams_f01` | `lsm-course/source/lectures/L12/diagrams.tex` | 1 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L12_diagrams_f02` | `lsm-course/source/lectures/L12/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L12_diagrams_f03` | `lsm-course/source/lectures/L12/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L13_diagrams_f01` | `lsm-course/source/lectures/L13/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L13_diagrams_f02` | `lsm-course/source/lectures/L13/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L13_diagrams_f03` | `lsm-course/source/lectures/L13/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L14_diagrams_f01` | `lsm-course/source/lectures/L14/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L14_diagrams_f02` | `lsm-course/source/lectures/L14/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L14_diagrams_f03` | `lsm-course/source/lectures/L14/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L14_diagrams_f04` | `lsm-course/source/lectures/L14/diagrams.tex` | 4 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L14_diagrams_f05` | `lsm-course/source/lectures/L14/diagrams.tex` | 5 | TikZ 2D | 13 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L14_diagrams_f06` | `lsm-course/source/lectures/L14/diagrams.tex` | 6 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L15_diagrams_f01` | `lsm-course/source/lectures/L15/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L15_diagrams_f02` | `lsm-course/source/lectures/L15/diagrams.tex` | 2 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L15_diagrams_f03` | `lsm-course/source/lectures/L15/diagrams.tex` | 3 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L16_diagrams_f01` | `lsm-course/source/lectures/L16/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L16_diagrams_f02` | `lsm-course/source/lectures/L16/diagrams.tex` | 2 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L16_diagrams_f03` | `lsm-course/source/lectures/L16/diagrams.tex` | 3 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L16_diagrams_f04` | `lsm-course/source/lectures/L16/diagrams.tex` | 4 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L17_diagrams_f01` | `lsm-course/source/lectures/L17/diagrams.tex` | 1 | TikZ 2D | 4 | no | `tpl_source_lectures_L01_slides_f01` |
| `lsm_source_lectures_L17_diagrams_f02` | `lsm-course/source/lectures/L17/diagrams.tex` | 2 | TikZ 2D | 9 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L17_diagrams_f03` | `lsm-course/source/lectures/L17/diagrams.tex` | 3 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f11` |
| `lsm_source_lectures_L17_diagrams_f04` | `lsm-course/source/lectures/L17/diagrams.tex` | 4 | TikZ 2D | 10 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L17_diagrams_f05` | `lsm-course/source/lectures/L17/diagrams.tex` | 5 | TikZ 2D | 13 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L17_diagrams_f06` | `lsm-course/source/lectures/L17/diagrams.tex` | 6 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L18_diagrams_f01` | `lsm-course/source/lectures/L18/diagrams.tex` | 1 | TikZ 2D | 5 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L18_diagrams_f02` | `lsm-course/source/lectures/L18/diagrams.tex` | 2 | TikZ 2D | 12 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L18_diagrams_f03` | `lsm-course/source/lectures/L18/diagrams.tex` | 3 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L18_diagrams_f04` | `lsm-course/source/lectures/L18/diagrams.tex` | 4 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_lectures_L18_diagrams_f05` | `lsm-course/source/lectures/L18/diagrams.tex` | 5 | TikZ 2D | 6 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_lectures_L18_diagrams_f06` | `lsm-course/source/lectures/L18/diagrams.tex` | 6 | TikZ 2D | 9 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `lsm_source_notes_L01_notes` | `lsm-course/source/notes/L01_notes.tex` | 1 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `lsm_source_notes_L02_notes` | `lsm-course/source/notes/L02_notes.tex` | 1 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |

### `qm-seminars` (25 уникальных рисунков)

| ID | Исходник | № | Категория | Фич | В мин. наборе | Покрывается образцом |
| --- | --- | ---: | --- | ---: | :---: | --- |
| `qm_source_seminar-12_figures_pgfplots_sources_f01` | `qm-seminars/source/seminar-12/figures/pgfplots_sources.tex` | 1 | PGFPlots + CSV | 10 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_figures_pgfplots_sources_f02` | `qm-seminars/source/seminar-12/figures/pgfplots_sources.tex` | 2 | PGFPlots + CSV | 11 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_figures_pgfplots_sources_f03` | `qm-seminars/source/seminar-12/figures/pgfplots_sources.tex` | 3 | PGFPlots + CSV | 8 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_figures_pgfplots_sources_f04` | `qm-seminars/source/seminar-12/figures/pgfplots_sources.tex` | 4 | PGFPlots + CSV | 9 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_figures_pgfplots_sources_f05` | `qm-seminars/source/seminar-12/figures/pgfplots_sources.tex` | 5 | PGFPlots + CSV | 7 | no | `qm_source_seminar-12_seminar_12_f05` |
| `qm_source_seminar-12_figures_pgfplots_sources_f06` | `qm-seminars/source/seminar-12/figures/pgfplots_sources.tex` | 6 | PGFPlots + CSV | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_seminar_12_f01` | `qm-seminars/source/seminar-12/seminar_12.tex` | 1 | PGFPlots + CSV | 11 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_seminar_12_f02` | `qm-seminars/source/seminar-12/seminar_12.tex` | 2 | PGFPlots + CSV | 12 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_seminar_12_f03` | `qm-seminars/source/seminar-12/seminar_12.tex` | 3 | PGFPlots + CSV | 9 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_seminar_12_f04` | `qm-seminars/source/seminar-12/seminar_12.tex` | 4 | PGFPlots + CSV | 10 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-12_seminar_12_f05` | `qm-seminars/source/seminar-12/seminar_12.tex` | 5 | PGFPlots + CSV | 8 | **YES** | `qm_source_seminar-12_seminar_12_f05` |
| `qm_source_seminar-12_seminar_12_f06` | `qm-seminars/source/seminar-12/seminar_12.tex` | 6 | PGFPlots + CSV | 7 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-13_figures_pgfplots_sources_f01` | `qm-seminars/source/seminar-13/figures/pgfplots_sources.tex` | 1 | TikZ 2D | 12 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `qm_source_seminar-13_figures_pgfplots_sources_f02` | `qm-seminars/source/seminar-13/figures/pgfplots_sources.tex` | 2 | TikZ 3D | 14 | **YES** | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `qm_source_seminar-13_figures_pgfplots_sources_f03` | `qm-seminars/source/seminar-13/figures/pgfplots_sources.tex` | 3 | PGFPlots + CSV | 12 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-13_figures_pgfplots_sources_f04` | `qm-seminars/source/seminar-13/figures/pgfplots_sources.tex` | 4 | PGFPlots + CSV | 12 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-13_seminar_13_f02` | `qm-seminars/source/seminar-13/seminar_13.tex` | 2 | PGFPlots + CSV | 17 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-13_seminar_13_f04` | `qm-seminars/source/seminar-13/seminar_13.tex` | 4 | PGFPlots + CSV | 17 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-14_figures_pgfplots_sources_f01` | `qm-seminars/source/seminar-14/figures/pgfplots_sources.tex` | 1 | TikZ 2D | 7 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `qm_source_seminar-14_figures_pgfplots_sources_f02` | `qm-seminars/source/seminar-14/figures/pgfplots_sources.tex` | 2 | TikZ 2D | 11 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `qm_source_seminar-14_figures_pgfplots_sources_f03` | `qm-seminars/source/seminar-14/figures/pgfplots_sources.tex` | 3 | TikZ 2D | 9 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `qm_source_seminar-14_figures_pgfplots_sources_f04` | `qm-seminars/source/seminar-14/figures/pgfplots_sources.tex` | 4 | PGFPlots + CSV | 11 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-14_figures_pgfplots_sources_f05` | `qm-seminars/source/seminar-14/figures/pgfplots_sources.tex` | 5 | PGFPlots + CSV | 12 | no | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-14_seminar_14_f04` | `qm-seminars/source/seminar-14/seminar_14.tex` | 4 | PGFPlots + CSV | 16 | **YES** | `qm_source_seminar-14_seminar_14_f04` |
| `qm_source_seminar-14_seminar_14_f05` | `qm-seminars/source/seminar-14/seminar_14.tex` | 5 | PGFPlots + CSV | 17 | no | `qm_source_seminar-14_seminar_14_f04` |

### `course-template` (10 уникальных рисунков)

| ID | Исходник | № | Категория | Фич | В мин. наборе | Покрывается образцом |
| --- | --- | ---: | --- | ---: | :---: | --- |
| `tpl_source_docs_A1_course_program` | `course-template/source/docs/A1_course_program.tex` | 1 | TikZ 2D | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `tpl_source_lectures_L01_slides_f01` | `course-template/source/lectures/L01/slides.tex` | 1 | TikZ 2D | 4 | **YES** | `tpl_source_lectures_L01_slides_f01` |
| `tpl_source_lectures_L01_slides_f02` | `course-template/source/lectures/L01/slides.tex` | 2 | TikZ 2D | 4 | no | `lsm_source_lectures_L06_diagrams_f02` |
| `tpl_source_lectures_L02_slides` | `course-template/source/lectures/L02/slides.tex` | 1 | PGFPlots | 6 | no | `qm_source_seminar-14_seminar_14_f04` |
| `tpl_source_notes_L01_notes_f01` | `course-template/source/notes/L01_notes.tex` | 1 | PGFPlots | 9 | no | `qm_source_seminar-14_seminar_14_f04` |
| `tpl_source_notes_L01_notes_f02` | `course-template/source/notes/L01_notes.tex` | 2 | TikZ 2D | 6 | no | `usp_source_models_tikz-schematics_arch_L08_carrier_thermalization` |
| `tpl_guide_MSU_Course_Guide_f02` | `course-template/guide/MSU_Course_Guide.tex` | 2 | TikZ 2D | 7 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `tpl_guide_MSU_Course_Guide_f03` | `course-template/guide/MSU_Course_Guide.tex` | 3 | TikZ 2D | 6 | no | `fsl_source_lectures_L01_diagrams_f12` |
| `tpl_guide_MSU_Course_Guide_f06` | `course-template/guide/MSU_Course_Guide.tex` | 6 | TikZ 2D | 8 | no | `qm_source_seminar-13_figures_pgfplots_sources_f02` |
| `tpl_guide_MSU_Course_Guide_f07` | `course-template/guide/MSU_Course_Guide.tex` | 7 | TikZ 2D | 7 | no | `fsl_source_lectures_L01_diagrams_f12` |
