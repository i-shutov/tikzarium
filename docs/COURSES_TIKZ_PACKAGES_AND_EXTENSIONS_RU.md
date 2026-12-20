# Свод используемых пакетов, библиотек и расширений TikZ из курсов

Дата генерации: **`2026-12-20`**
Источники: `Q:\iwork-sci.GL\science-work\courses` (5 курсов: `fsl-course`, `usp-course`, `lsm-course`, `qm-seminars`, `course-template`) и [packages_summary.json](../fixtures/courses-tikz/packages_summary.json).
Сравнение выполнено с текущим каталогом **TikZarium Studio**: `TIKZ_LIBRARIES` (`26` библиотек в [catalog.ts](../apps/tikzarium-studio-tauri/src/domain/catalog.ts)) и `TIKZ_EXTENSION_PACKAGES` (`12` пакетов в [tikzExtensionsSuite.ts](../apps/tikzarium-studio-tauri/src/domain/tikzExtensionsSuite.ts)).

---

## 1. Библиотеки TikZ (`\usetikzlibrary`)

| Библиотека | Сырые объявления (`.tex`/`.sty`) | В `573` рисунках | В мин. наборе (`19`) | В каталоге Studio (`TIKZ_LIBRARIES`) | Приоритет / действие |
| --- | ---: | ---: | ---: | :---: | --- |
| `arrows.meta` | 136 | 428 | 11 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `calc` | 135 | 299 | 9 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `patterns` | 120 | 65 | 3 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `positioning` | 103 | 78 | 4 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `decorations.pathmorphing` | 95 | 35 | 1 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `decorations.pathreplacing` | 93 | 24 | 3 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `decorations.markings` | 84 | 24 | 1 | ❌ **Нет** | **Волна B1**: добавить в `TIKZ_LIBRARIES` + `F1` + диагностика |
| `shapes.geometric` | 66 | 58 | 5 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `fit` | 62 | 0 | 0 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `backgrounds` | 34 | 25 | 1 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `3d` | 24 | 0 | 0 | ❌ **Нет** | **Волна B1**: добавить в `TIKZ_LIBRARIES` + `F1` + диагностика |
| `quotes` | 4 | 55 | 6 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `angles` | 4 | 46 | 5 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `intersections` | 2 | 47 | 3 | ✅ Есть | Сохранить; проверить `ME-L3` на 19 образцах |
| `patterns.meta` | 2 | 40 | 3 | ❌ **Нет** | **Волна B1**: добавить в `TIKZ_LIBRARIES` + `F1` + диагностика |
| `shapes.arrows` | 2 | 40 | 3 | ❌ **Нет** | **Волна B1**: добавить в `TIKZ_LIBRARIES` + `F1` + диагностика |
| `babel` | 2 | 0 | 0 | ❌ **Нет** | Документировать как compat-note (`polyglossia`/`Beamer`) |
| `overlay-beamer-styles` | 1 | 0 | 0 | ❌ **Нет** | Документировать как compat-note (`polyglossia`/`Beamer`) |
| `shadings` | 0 | 7 | 1 | ❌ **Нет** | **Волна B1**: добавить в `TIKZ_LIBRARIES` + `F1` + диагностика |

---

## 2. Библиотеки PGFPlots (`\usepgfplotslibrary`)

| Библиотека PGFPlots | Сырые объявления | В `573` рисунках | В мин. наборе (`19`) | Статус в Studio | Действие |
| --- | ---: | ---: | ---: | :---: | --- |
| `groupplots` | 28 | 5 | 1 | ⚠️ Частично (только парсинг преамбулы) | **Волна B1**: отдельный раздел PGFPlots + `PGFPLOTS-MISSING-LIB` |
| `fillbetween` | 2 | 47 | 3 | ⚠️ Частично (только парсинг преамбулы) | **Волна B1**: отдельный раздел PGFPlots + `PGFPLOTS-MISSING-LIB` |
| `statistics` | 1 | 6 | 1 | ⚠️ Частично (только парсинг преамбулы) | **Волна B1**: отдельный раздел PGFPlots + `PGFPLOTS-MISSING-LIB` |

---

## 3. Графические и научные пакеты LaTeX, задействованные рисунками

| Пакет | Сырые объявления | В `573` рисунках | В мин. наборе (`19`) | В `EXTENSION_PACKAGES` | `shiny239` (TeX Live) | Локальный Win MiKTeX |
| --- | ---: | ---: | ---: | :---: | :---: | :---: |
| `pgfplots` | 63 | 136 | 8 | ✅ Есть | ✅ OK | ✅ OK |
| `tikz-dimline` | 2 | 40 | 3 | ❌ **Нет** | ✅ OK | ✅ OK |
| `array` | 9 | 14 | 2 | (базовый LaTeX) | ✅ OK | ✅ OK |
| `booktabs` | 31 | 14 | 2 | (типографика) | ✅ OK | ✅ OK |
| `tcolorbox` | 4 | 10 | 2 | ❌ **Нет** | ✅ OK | — (не проверялось в 19) |
| `tikz-3dplot` | 2 | 5 | 2 | ✅ Есть | ✅ OK | ✅ OK |
| `siunitx` | 0 | 4 | 1 | ❌ **Нет** | ✅ OK | ⚠️ **MISSING** (`siunitx.sty`) |
| `physics` | 11 | 1 | 1 | ❌ **Нет** | ✅ OK | ✅ OK |

### Топ-25 всех пакетов LaTeX в исходниках курсов (сырая частота, вне `build`/`_archive`/`evidence`)

| Пакет | Объявлений | Роль |
| --- | ---: | --- |
| `fontspec` | 138 | Шрифты OpenType/TrueType в XeLaTeX |
| `amsmath` | 97 | Базовая математика AMS |
| `amssymb` | 93 | Символы AMS |
| `mathtools` | 82 | Расширенная математика (приоритет B2) |
| `babel` | 80 | Локализация (учёт конфликта с `quotes`) |
| `unicode-math` | 68 | Юникод-математика OpenType |
| `xcolor` | 64 | Палитры и модели цветов |
| `pgfplots` | 63 | Научные графики 2D/3D (приоритет №1) |
| `graphicx` | 62 | Вставка графики |
| `polyglossia` | 37 | Многоязычие XeLaTeX (конфликт с `quotes` без `babel` lib) |
| `booktabs` | 31 | Научные таблицы |
| `science-assets` | 24 | Вёрстка / оформление курса |
| `adjustbox` | 24 | Подгонка габаритов рисунков/блоков |
| `ccicons` | 20 | Вёрстка / оформление курса |
| `minted` | 20 | Вёрстка / оформление курса |
| `tabu` | 20 | Вёрстка / оформление курса |
| `course-koma` | 18 | Вёрстка / оформление курса |
| `geometry` | 17 | Вёрстка / оформление курса |
| `hyperref` | 17 | Вёрстка / оформление курса |
| `inputenc` | 15 | Вёрстка / оформление курса |
| `fsl-r4` | 12 | Вёрстка / оформление курса |
| `physics` | 11 | Квантовая/физ. нотация (`\ket`, `\bra`, `\dv`) |
| `array` | 9 | Вёрстка / оформление курса |
| `longtable` | 6 | Вёрстка / оформление курса |
| `tikz` | 5 | Базовый пакет TikZ (приоритет №1) |

---

## 4. Шрифты, упоминаемые в исходниках курсов (НЕ копируются в репозиторий)

| Шрифт | Упоминаний |
| --- | ---: |
| `NotoSans-Regular.ttf` | 196 |
| `STIXTwoMath-Regular.otf` | 95 |
| `Noto Sans` | 75 |
| `JetBrainsMonoNL-Regular.ttf` | 32 |
| `Nunito-Regular.ttf` | 30 |
| `LibertinusMath-Regular.otf` | 18 |
| `LibertinusSerif-Regular.otf` | 14 |
| `Charis SIL` | 13 |
| `NotoSerif-Regular.ttf` | 10 |
| `FiraMath-Regular.otf` | 8 |
| `Nunito-SemiBold.ttf` | 8 |
| `STIXTwoText-Regular.otf` | 6 |
| `FiraSans-Light.ttf` | 3 |
| `DejaVuSansMono.ttf` | 3 |
| `Noto Serif` | 3 |
| `DejaVu Sans Mono` | 3 |
| `STIX Two Math` | 3 |
| `DejaVuSansMono_0.ttf` | 2 |
| `Times New Roman` | 2 |
| `FreeSerif` | 1 |

> **Политика переносимости:** бинарные файлы шрифтов из курсов в `TikZarium` не копируются (`AGENTS.md` п.13). Все 19 тестовых образцов используют безопасный системный fallback через `\IfFontExistsTF{Noto Sans}{...}{DejaVu Sans}` и `DejaVu Sans Mono`, что даёт `0` пропущенных реальных глифов (`nullfont_real = 0`) на `shiny239` и `18/19` на локальном Windows MiKTeX (единственный пропуск — `siunitx.sty`).

---

## 5. Пользовательские палитры, стили и макросы курсов

- **Палитры:** `CourseScience` / `Warm Ivory v4` (`ScienceBG`, `ScienceTitle`, `ScienceFG`, `SciencePlotA/B/C`, `ScienceAlert`, `ScienceRule`), `Course*` (`CourseNavy`, `CourseBlue`, `CourseTerra`, `CourseTeal`), `Olya*` (`OlyaNavy`, `OlyaTeal`, `OlyaGold`, `OlyaCoral`, `OlyaViolet`, `OlyaSoft`, `OlyaPaper`, `OlyaRule` — `qm-seminars` и `fsl-course`), `Ink`/`Navy`/`Blue`/`Orange`/`Green` (`usp-course`).
- **Стили TikZ / PGFPlots:** `olyaaxis`, `lbl`/`lblB`/`smalllbl`, `boxcard`, `optic`, `mirror`, `arr`, `ray`, `axis`, `small`, `tinylabel`, `title`, `box`, `spring` (требует `decorations.pathmorphing`), `add reference`.
- **Математические макросы:** `\dif`, `\dd`, `\ee`, `\ii`, `\bfr`, `\bfk`, `\bfn`, `\RePart`, `\ImPart`, `\arctg`, `\arcch`, `\ket`, `\bra`, `\braket`, `\avg`, `\symbf`, `\gauss{μ}{σ}` + `\pgfmathdeclarefunction{gauss}{3}`.
- **Практический вывод для приоритета №1 (LaTeX/TikZ):** именно такой набор библиотек (`decorations.markings`, `3d`, `patterns.meta`, `shapes.arrows`, `shadings`, `groupplots`, `fillbetween`, `statistics`) и пакетов (`tikz-dimline`, `siunitx`, `physics`, `mathtools`) определяет **Волну B** в [обновлённом плане разработки](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md).
