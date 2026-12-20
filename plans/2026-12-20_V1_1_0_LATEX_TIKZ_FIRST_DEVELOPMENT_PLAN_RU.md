# Актуализированный план разработки TikZarium Studio (`v1.1.0+`, приоритет №1: LaTeX/TikZ + PGFPlots)

Дата: **`2026-12-20`**
Базовый релиз: **`v1.0.0`** (`f3a5829abf9368dd99647dab1372369c02edef54`, `2026-12-10`) → **`v1.0.1`** (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`, `2026-12-11`, `main`, Windows 11 Pro x64 `96 DPI`).
Текущая линия разработки: `develop` (`2207c7539b5233a74d5f962c8b6ac518ae46e646`) → ветка `feat/v1.1.0-courses-tikz-corpus-and-plan`.
Основание актуализации: [реестр TikZ-рисунков из 5 курсов](../docs/COURSES_TIKZ_REGISTRY_RU.md) и [свод используемых пакетов/расширений](../docs/COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md).

---

## 1. Ключевые решения и приоритет владельца (`2026-12-20`)

1. **LaTeX / TikZ + PGFPlots — приоритет №1** внутри активного научного этапа **`ST-SCI`**. Все улучшения парсера, диагностики, каталога `F1`, визуального редактирования `ME-L3` и проверки компиляции сначала закрывают **реальные авторские практики из курсов** (`fsl-course`, `usp-course`, `lsm-course`, `qm-seminars`, `course-template`).
2. **Минимальное покрывающее тестовое множество вместо раздувания репозитория:** в `fixtures/courses-tikz/` хранятся **только 20 инклюзивно-минимальных образцов** (`0.86 MiB`), покрывающих **100% (`73/73`) выразительных средств** и **все 5 курсов** (полный аудит всех `999` сырых вхождений / `573` уникальных рисунков / `426` исключений зафиксирован в реестре и `registry.json` / `registry.csv`).
3. **Неизменённая глобальная очередь доменов:** `ST-SCI → ST-UML → ST-BPMN → ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA` (данные — строго последним этапом).
4. **Неизменные правила качества и безопасности:** `offline` по умолчанию (`-no-shell-escape`, `--disable-installer`), никакого тихого fallback движка, никакой автоустановки пакетов/бинарников, честное разделение Linux/Xvfb (`shiny239`) и нативной квалификации Windows 11/10 (`WebView2`, `DPI`, `IME`), сохранение `SCI142` (`142/103`) и `AI88` (`85 XeLaTeX + 3 LuaLaTeX 65/68/86`).

---

## 2. Что уже выполнено в цикле `v1.1.0` (на `2026-12-20`)

| Волна / блок | Ветка / коммит | Содержание и статус |
| --- | --- | --- |
| Гигиена CI и базовый Asymptote | `96332c1`, `50459c4`, `6642106` | Удалены 8 мёртвых workflow, убран 30-мин cron, Rust `1.100.1`, `crates/tikzarium-core/src/asymptote.rs`, `AsymptoteWorkbenchModal`, `shiny239` `17/17 = 0` (`DONE` в `develop`). |
| Asymptote `ME-L3`, CLI & OpenGL 3D | `9d9e20d` | OpenGL 3D `settings.prc=false; settings.render=4;`, `inspect_pdf_page_geometry`, `tikzarium-cli` `.asy`, `asymptoteCatalogAndPatch.ts` (`14` `F1`), `shiny239` `17/17 = 0` (`DONE` в `develop`). |
| Публикационный SVG/PNG + контракт Typst | `2207c75` | `publication_export.rs` (`pdftocairo -svg`, `pdftoppm -png -r 300\|600`, hardened fail-closed аудит SVG, `32 MiB`), 16-я IPC `tz_export_publication_graphic`, read-only `typst_discovery.rs` (`NOT_INSTALLED` на `shiny239`), `shiny239` `17/17 = 0` (`DONE` в `develop`). |
| **Волна A — Корпус курсов LaTeX/TikZ** | `596661b` | Извлечены `999 → 573 → 20` минимальных образцов (`73/73` выразительных средств, `0` неразрешённых CSV/DAT, `0.86 MiB`), `tikzEngine.ts`, `extra_texinputs_dir`, 17-я IPC `tz_list_course_samples`, `CourseSamplesModal`, `coursesCorpus.test.ts` (`0` ошибок по всем `20/20`), **`shiny239` `20/20 PASS`**, **Win MiKTeX `20/20 PASS`** после локальной установки `siunitx` (`DONE` в `develop`). |
| **Волна B1 — Библиотеки TikZ/PGFPlots и шаблон `msu-scientific`** | `00d835a` | `TIKZ_LIBRARIES` `26 → 32` (`decorations.markings`, `3d`, `patterns.meta`, `shapes.arrows`, `shadings`, `babel`), `PGFPLOTS_LIBRARIES` (`groupplots`, `fillbetween`, `statistics`, `polar`), UI секция PGFPlots, диагностики + QuickFix, русские F1/hover, `msu-scientific`, опциональный срез `optionalPackages` в `tz_doctor_environment`, `shiny239` `17/17 = 0` + `20/20` (`DONE` в `develop`). |
| **Волна B2 — Пакеты-компаньоны и Doctor UI** | `efaad8e` | `TIKZ_EXTENSION_PACKAGES` `12 → 16` (`tikz-dimline`, `siunitx`, `physics`, `mathtools`), `optionalPackages` (`4` пакета) + UI секция с отдельными MiKTeX/TeX Live подсказками в `ConnectionsAuditView`, preamble-macro suppression в диагностике, F1/hover для `physics`/`mathtools`, `\IfFontExistsTF` guard для `DejaVu Sans Mono` в `msu-scientific`, выделение чанка `domain-extensions` в Vite, `shiny239` `17/17 = 0` + `20/20` (`DONE` в `develop`). |
| **Волна B3 — Многострочный `ME-L3` и SHA-256 зависимостей** | `feat/v1.1.0-wave-b3-me-l3-and-data-deps` | `scientific_scan.rs` (`semilogxaxis`/`semilogyaxis`/`loglogaxis`/`polaraxis` + `axis_stack` проверка парности), `packageCanvasSemantics.ts` (многострочный сбор `\addplot`/`table`, `groupplot`/`semilogyaxis`/`polaraxis`), 18-я IPC `tz_inspect_data_dependencies` (read-only SHA-256, `FRESH`/`STALE`/`UNBUILT`/`MISSING`/`UNSAFE_PATH`, symlink-containment), обновлённая панель в инспекторе, XeLaTeX smoke всех `8/8` пресетов B2 (`IN_PROGRESS`). |

---

## 3. Актуальный план ближайших волн (`v1.1.0`, `ST-SCI`)

### Волна B — Приоритет №1: покрытие реальных библиотек и пакетов LaTeX/TikZ + PGFPlots из курсов (`NEXT`)

Прямой результат сравнения [свода пакетов](../docs/COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md) с текущими `TIKZ_LIBRARIES` (`26`) и `EXTENSION_PACKAGES` (`12`):

1. **B1 — Расширение `TIKZ_LIBRARIES`, `F1`-справки и детекторов диагностики (`catalog.ts`, `tikzEngine.ts`, `texHoverHelp.ts`):**
   - Добавить отсутствующие реальные библиотеки из курсов с проверенным синтаксисом, ограничениями и русскими `F1`-статьями:
     - `decorations.markings` (`84` сырых объявления, `24` рисунка)
     - `3d` (`24` сырых объявления)
     - `patterns.meta` (`40` уникальных рисунков)
     - `shapes.arrows` (`40` уникальных рисунков)
     - `shadings` (`7` уникальных рисунков)
     - `babel` (`2` объявления — защита `quotes` при `polyglossia`)
   - Вывести библиотеки `PGFPlots` (`groupplots` `28×`, `fillbetween` `2×`, `statistics` `1×`) как отдельный типизированный раздел в менеджере подключений и статической диагностике (`PGFPLOTS-MISSING-LIB`).
2. **B2 — Поддержка пакетов-компаньонов научных рисунков (`tikzExtensionsSuite.ts`, `tikzEngine.ts`):**
   - Добавить паспорта/пресеты и проверки для `tikz-dimline` (`40` рисунков), `siunitx` (`4` рисунка + честное предупреждение в `Doctor` о его отсутствии на локальном Windows MiKTeX!), `physics` (`\ket`/`\bra`/`\braket` vs `amsmath`), `mathtools` (`82` объявления в курсах) *(пакет `tcolorbox` используется только в текстовых рамках конспектов вне `tikzpicture`)*.
   - Подсказка в `Doctor` / диагностике для отсутствующего пакета (напр. `siunitx.sty`) **без автоустановки**.
3. **B3 — Углубление многострочного `ME-L3` парсинга и работы с CSV-зависимостями:**
   - Расширить `crates/tikzarium-extensions` (`scientific_scan`) и `packageCanvasSemantics.ts` для безопасного чтения/редактирования многострочных `axis`/`groupplot`/`addplot table` из реальных курсовых файлов (проверка на всём 20-образцовом наборе).
   - Добавить панель просмотра/перезагрузки `.csv`/`.dat` зависимостей открытого рисунка с отображением SHA-256 и статуса свежести (`stale`).
   - Расширить шаблоны преамбулы (`documentTemplates.ts`): готовый научный пресет под стиль МГУ/ГОСТ (кириллица `Noto Sans`/`DejaVu Serif`, `siunitx`, `arrows.meta`, `calc`, `pgfplots compat=1.18`, палитра Okabe–Ito / CourseScience).
4. **DoD волны B:** все новые библиотеки/пакеты покрыты unit-тестами + `coursesCorpus.test.ts` (`20/20`, `0` ошибок) + `shiny239` `17/17 = 0` + `20/20` корпус + `cargo check --locked -p tikzarium-app` + независимый `review-agent`.

### Волна C — Вторичные научные профили `ST-SCI` (после Волны B; **B1–B3 завершены и влиты в `develop` @ `4ef256b`**)

1. **C1 — Asymptote (галерея научных шаблонов и многофайловые зависимости `import`/`include`, в работе):** расширение галереи с `5 → 10` категоризированных пресетов, `ASYMPTOTE_DIR` для dirty-сборки, сканер `import`/`include`/`from ... access`, вкладка «Файлы» с SHA-256 проверкой через `tz_inspect_data_dependencies` и блокировкой экспорта устаревшего PDF.
2. **C2 — Typst / CeTZ (BLOCKED — ждёт разрешения владельца):** после **явного разрешения владельца** на установку бинарника `typst` (+ CeTZ) на `shiny239` — вертикаль `typst compile --format pdf`, IPC-адаптер предпросмотра, `F1`-каталог. (Сейчас `typst_discovery.rs` готов, статус на `shiny239` честно `NOT_INSTALLED`.)
3. **C3 — Penrose (BLOCKED — ждёт списка операций владельца):** ограниченное исследование математических операций (только при утверждении списка операций владельцем).

### Волна D — Нативная квалификация Windows и выпуск `v1.1.0`

1. **`win11-cloud` (`build 22631`):**
   - `W0/W1`: exact-SHA релизная сборка portable ZIP, аудит `asy.exe`, `pdftocairo.exe`, проверка наличия `siunitx.sty` и прогон **20-образцового корпуса** на MiKTeX (`--disable-installer`).
   - `W3`: ручной интерактивный прогон `v1.0.1` / `v1.1.0` (реальный IME, `CourseSamplesModal`, редактирование CSV-графика с `extra_texinputs_dir`, экспорт SVG/PNG).
   - `W4`: чистое развёртывание / удаление / откат.
2. **Пост-`1.0` платформенный бэклог (остаётся открытым до реальной приёмки):**
   - Windows **`120 DPI (125%)`** и **`192 DPI (200%)`**;
   - физический **Windows 10 Pro x64 `W3`**;
   - **Authenticode**-подпись релизных `.exe`.

---

## 4. Последующие предметные этапы (без изменений порядка)

`ST-UML` → `ST-BPMN` → `ST-ENG` → `ST-CHEMBIO` → `ST-ANIM` → `ST-OTHER` → **`ST-DATA` (строго последним)**.

*(Полный historical context сохранён в [2026-12-08_RELEASE_1_0_PLAN_RU.md](2026-12-08_RELEASE_1_0_PLAN_RU.md) и [docs/ROADMAP.md](../docs/ROADMAP.md).)*

---

## 5. Следующая исполнимая задача (Next Executable Task)

1. **Волна B (`B1` @ `00d835a`, `B2` @ `efaad8e`, `B3` @ `4ef256b`) полностью завершена** и влита в `develop`.
2. Завершить **Волну C1** (галерея `10` шаблонов `.asy`, dirty-buffer `ASYMPTOTE_DIR`, многофайловый трекинг `import`/`include` + SHA-256 через `tz_inspect_data_dependencies`, независимое ревью + прогон `shiny239` `17/17 = 0` + `10/10` реальный smoke `asy 2.87` + `20/20` корпус + merge в `develop`), затем запросить у владельца разрешение на установку `typst` на `shiny239` для **Волны C2 (Typst / CeTZ)**.
3. **Локальный Windows MiKTeX:** `siunitx.sty` установлен локально (`2026-12-20`), корпус курсов **`20/20 PASS`**, все `8/8` пресетов Волны B2 — **`PASS`**.
