# TikZarium Studio — единый roadmap: научная графика первой, данные последними

Функциональные работы внутри `ST-SCI` идут по [плану от 2027-01-02](../plans/2027-01-02_ST_SCI_FUNCTIONAL_COMPLETION_RU.md). Нативно приняты проекция и штриховка AK-F20_2, операции SV-011 и SV-012 и векторные проверки SV-035 и SV-036. Текущий этап охватывает отмену сборки, ограничения материалов сборки и актуальность PDF.

## Current release & QA update — 2026-12-23 (`v1.1.0` released on `main`, tag `v1.1.0`)

- **Released (`v1.1.0`):** стабильный релиз **`v1.1.0` (`ST-SCI`)** выпущен на `main` (точные бинарники `857740b3717646212b57aa76f68a4f9526adbc07`, `shiny239` **`20/20 = 0`**, `22` IPC, Win11 `W0` Run **`51329715002`**, `W4` PASS, прицельный Win11 `96 DPI` smoke `ae615f9b...` PASS). См. [RELEASE_NOTES_1_1_0_RU.md](RELEASE_NOTES_1_1_0_RU.md) · [2026-12-23_V1_1_0_WIN11_SMOKE_AND_RELEASE_GO_RU.md](../insights/2026-12-23_V1_1_0_WIN11_SMOKE_AND_RELEASE_GO_RU.md) · [2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md](../plans/2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md).
- **Scope updates (`2026-12-23`):** Ghostscript fallback удалён (Poppler-only); японский / CJK IME исключён из активных ворот `W3` (исторический `v1.0.0` `a878b3ac` сохранён); `120 / 192 DPI` честно остаются **`NOT_RUN / BLOCKED_BY_RDP_SCALING`**; `Ф2 ST-UML` и `Ф3 ST-BPMN` остаются **`preview / HOSTED_GUI`** за профилем `UX-WS-01`.
- **Next step:** **Волна D (`0b4ce1d`) и стартовая Волна E (`7074ad4`) выполнены на `develop`** → **Программа полной нативной семантики PGF/TikZ 3.1.10–3.1.12 `TS-0…TS-8` (`ТЗ v3.2`, целевой скоуп `v1.2.0` внутри `ST-SCI`, приоритет №1 перед `Ф4 ST-ENG`)**: [TIKZ_FULL_SEMANTICS_SPEC_RU.md](TIKZ_FULL_SEMANTICS_SPEC_RU.md) · [2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md](../plans/2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md) · далее `T0–T8`, не-RDP `120/192 DPI`, затем `Ф4 ST-ENG`.

## Historical release & QA update — 2026-12-23 (`cc77001` Win11 `96 DPI` W3 + UIX/Arch audit)

- **Active master plan & consolidated audit:** [2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md](../plans/2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md) · [2026-12-23_WIN11_CC77001_ACCEPTANCE_AND_UIX_ARCH_AUDIT_RU.md](../insights/2026-12-23_WIN11_CC77001_ACCEPTANCE_AND_UIX_ARCH_AUDIT_RU.md).
- **Latest verified checkpoint (`develop @ cc77001`):** `shiny239` **`19/19 = 0`**, `22` IPC-команды `#[tauri::command]`, `Waves E1–E4` + `UX-WS-01` **DONE** (`dd65528`), `Ф2 ST-UML` и `Ф3 ST-BPMN` в статусе **`HOSTED_GUI`**, все 5 дефектов из `5946b5e` (включая `P0` BPMN React #300 и шрифты Windows 11 `Cascadia Mono` / `Segoe UI Variable Text` + ClearType) закрыты и подтверждены на `VM-15971F09-E44` (`build 26200`, `96 DPI`, Run `51279119534`).
- **Scope updates (`2026-12-23`):** японский / CJK IME исключён из активных ворот `W3` решением владельца (историческое свидетельство `v1.0.0` `a878b3ac` сохранено); `120 / 192 DPI` честно остаются **`NOT_RUN / BLOCKED_BY_RDP_SCALING`** (недостижимы через RDP).
- **Next step:** Волны **A** (`P0`: `ev.code` под русскую раскладку `ЙЦУКЕН`, баннер elevated `Administrator`, `require_safe_external_document_child`, React Rules-of-Hooks / Playwright в CI) → **B** (`P1`: 6 визуальных правок, тултипы `>= 90%`, `disabled = 100%`, чистый русский копирайтинг, консистентность 5 режимов) → **C** (релиз `v1.1.0`) → **D** (реальный `ARCH-API-01` и общий каркас верстаков) → **E** (`MOD-03`, `U-G3`, `T0–T8`, не-RDP `120/192 DPI`, затем `Ф4 ST-ENG`).

## Historical release & QA update — 2026-12-21 (`LaTeX/TikZ` #1 + Waves A/B/C1/C2 merged on `develop`; `v1.0.1` released)

- **Active spec & plan (`ТЗ v3.0`, phases `Ф0–Ф9`, Priority #1 = LaTeX/TikZ + PGFPlots):** [PRODUCT_SPEC.md](PRODUCT_SPEC.md) · [2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md) · [Реестр рисунков из 5 курсов](COURSES_TIKZ_REGISTRY_RU.md) · [Свод пакетов и расширений](COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md) · [Индекс документации](INDEX_RU.md).
- **Latest checkpoint (`Ф1A`, `develop` @ `af7a169`):** [2026-12-21_V1_1_0_REFACTORING_CLEANUP_AND_SYNC_RU.md](../insights/2026-12-21_V1_1_0_REFACTORING_CLEANUP_AND_SYNC_RU.md) — Фазы 1–4 рефакторинга/чистки/синхронизации, **`shiny239` `17/17 = 0`**, `305 + 43` Rust-тестов, `167/167` фронтенд-тестов, `20/20` корпус курсов МГУ, `14/14` `UX-F01…F14`.
- **Minimal courses test corpus (`fixtures/courses-tikz/`):** `999` raw occurrences → `573` unique figures (`426` excluded) → **`20` inclusion-minimal test samples** (`0.86 MiB`, `73/73 = 100%` выразительных средств, `5/5` курсов, `0` ошибок анализатора, `20/20` PASS на `shiny239`, `20/20` PASS на локальном Win MiKTeX после установки `siunitx`).
- **Waves B1–B3 (`00d835a`, `efaad8e`, `4ef256b`):** `32` TikZ libraries, `4` PGFPlots libraries, `16` companion packages, `msu-scientific` template, Doctor `optionalPackages`, multiline `ME-L3` `axis`/`groupplot`/`table`, 18th IPC `tz_inspect_data_dependencies` (SHA-256).
- **Secondary `v1.1.0` profiles (`ST-SCI`, Waves C1–C2 merged on `develop`):** **Asymptote** (Wave C1 @ `3ba99e0`: 10 presets, `ASYMPTOTE_DIR`, dependency scanner, `10/10` smoke on `asy 2.87`) → **Typst / CeTZ** (Wave C2 @ `fc9747b`: `typst 0.15.1` + offline `@preview/cetz:0.5.3` on `shiny239`, 19th IPC `tz_render_typst`, 6 presets, 12 F1 cards, `6/6` offline smoke, `17/17 = 0` QA) + **Penrose** (`BLOCKED` — awaiting owner-approved operation list).
- **Released (`v1.0.0` → `v1.0.1`):** Stable **TikZ/PGFPlots Scientific Studio** on **Tauri v2 + Rust** shipped at `v1.0.0` (`f3a5829a`, `2026-12-10`) and patch `v1.0.1` (`66b80eaf`, `2026-12-11`) — [RELEASE_NOTES_1_0_1_RU.md](RELEASE_NOTES_1_0_1_RU.md), [RELEASE_NOTES_1_0_0_RU.md](RELEASE_NOTES_1_0_0_RU.md), [KNOWN_ISSUES_WINDOWS_1_0_RU.md](KNOWN_ISSUES_WINDOWS_1_0_RU.md).
- **Qualified desktop platform:** **Windows 11 Pro x64 (`build 22631`, `96 DPI / 100%`)**; post-`1.0` backlog (`120/192 DPI`, physical Win10 `W3`, Authenticode) remains open.
- **Next step:** **Эргономическая консолидация (`Waves E1–E4` + настраиваемые наборы элементов `UX-WS-01`, см. [план](../plans/2026-12-21_ERGONOMICS_AND_WORKSPACE_TOOLSETS_PLAN_RU.md) и [аудит](../insights/2026-12-21_RUTHLESS_ERGONOMICS_AUDIT_RU.md))**, затем **Фаза `Ф1B` (Wave D)** — native Windows 11 Pro x64 qualification (`win11-cloud`, `build 22631`: portable ZIP, `asy.exe`/`pdftocairo.exe`/`typst.exe`, `siunitx.sty`, `20/20` corpus, interactive `W3`, `W4`).

## Historical release & QA update — 2026-12-19 (`v1.0.0` & `v1.0.1` released; `v1.1.0` open)

- **Released (`v1.0.0` → `v1.0.1`):** Stable **TikZ/PGFPlots Scientific Studio** on **Tauri v2 + Rust** shipped at `v1.0.0` (`f3a5829a`, `2026-12-10`) and patch `v1.0.1` (`66b80eaf`, `2026-12-11`) — [RELEASE_NOTES_1_0_1_RU.md](RELEASE_NOTES_1_0_1_RU.md), [RELEASE_NOTES_1_0_0_RU.md](RELEASE_NOTES_1_0_0_RU.md), [KNOWN_ISSUES_WINDOWS_1_0_RU.md](KNOWN_ISSUES_WINDOWS_1_0_RU.md).
- **Qualified desktop platform:** **Windows 11 Pro x64 (`build 22631`, `96 DPI / 100%`)** (latest full interactive `W3` with real Japanese IME on `a878b3ac`; automated gates `Win11-Tauri-v1.0.1` passed on `66b80eaf`; manual Win11 `W3` smoke for `v1.0.1` patch changes remains open).
- **Post-`1.0` platform backlog (NOT qualified):** Windows **`120 DPI (125%)` / `192 DPI (200%)`**, physical **Windows 10 Pro x64 `W3`**, Authenticode signing, and native Linux/macOS desktop releases (`shiny239` / CI remain regression contours). Mandatory **Server 2025 `W2b`** was removed from `v1.0.0` hard gates.
- **Active release cycle (`v1.1.0`, inside `ST-SCI`, before `ST-UML`):** **Asymptote** ([primary-source audit](V1_1_0_ASYMPTOTE_PRIMARY_AUDIT_RU.md), `crates/tikzarium-core/src/asymptote.rs`) → **Typst/CeTZ** (`NO_TYPST` on `shiny239`, pending install/audit) + **Penrose** feasibility research.

## Historical release & QA update — 2026-12-08

- **v1.0.0 target (updated 2026-12-08):** Full **TikZ/PGFPlots Scientific Studio** on **Tauri v2 + Rust** (`UX-F01…F14`, `G3`, 4 themes, `UI-01/02/03`, multi-document Save/Build/PDF/Export, CP09 parity, `PGFPlots SC3/AT4`, `SCI142 142/103`, scientific `AI88` `85 XeLaTeX + 3 LuaLaTeX` `65/68/86`).
- **v1.1.0 (inside `ST-SCI`, before `ST-UML`):** **Asymptote** and **Typst/CeTZ** (+ Penrose feasibility).
- **Testing & gates:** Primary daily build/QA contour is **`shiny239`** (Ubuntu 24.04 x86_64, latest stable Rust); mandatory **Server 2025 `W2b`** is removed from `v1.0.0` hard gates; physical **Windows 10 Pro x64** (`W0/W1/W3` IME + `96/120/192 DPI` + `W4`) remains mandatory before stable `v1.0.0` GO.
- **Canonical execution plan:** [2026-12-08_RELEASE_1_0_PLAN_RU.md](../plans/2026-12-08_RELEASE_1_0_PLAN_RU.md) · [2026-12-08_REPO_REVIEW_AND_SHINY239_AUDIT_RU.md](../insights/2026-12-08_REPO_REVIEW_AND_SHINY239_AUDIT_RU.md).

## Current UI override — 17.11.2026

**Tauri + Rust is the owner-selected primary interface.** The code is in `apps/tikzarium-studio-tauri/`, merged into main at `2a59631e`. egui is retained only as the tagged legacy/CP09 donor. Earlier egui-only or no-web-shell wording below is historical for the shell choice, not an instruction to reverse this transition. Source integrity, scientific scope, offline/trust requirements and independent platform evidence are unchanged.

Current execution: [Tauri migration plan](../plans/2026-11-17_TAURI_PRIMARY_MIGRATION_RU.md). Current findings: [source/build contracts](../insights/2026-11-17_TAURI_SOURCE_BUILD_CONTRACTS_RU.md). Build success must be tied to actual external XeLaTeX output, not a timer or TypeScript syntax scan. Opening a document is not permission to compile it. Never transfer the old CP09 GUI acceptance to a new Tauri executable.


## 1.0 REBASE — scientific Studio is the actual stable release target

**Owner-approved 11.11.2026:** TikZarium stable v1.0.0 now means **the entire agreed ST-SCI scientific first release**, NOT the historical limited six-tool/UX Windows release. Normative [MUST/excludes and release gates](RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md), [execution plan](../plans/2026-11-11_SCI_1_0_EXECUTION.md), [Windows Codex QA assignment](../plans/2026-11-11_WIN10_CODEX_SCI_1_0_QA_RU.md). Complete ST-SCI includes premium multi-document native Studio and UX-F01…F14/G3; TikZ and PGFPlots scientific source edits, SCI142 142/103, scientific AI88 cases, scoped Asymptote and Typst/CeTZ verified GUI + build/export, scientific-quality publication outputs. Penrose is research/candidate, not automatically a universal solver gate. Full Data Figure/import/analysis remains last; the already-required PGFPlots .dat/.csv dependencies remain.

Release state **NO-GO** until science corpus, engine/operation matrix, all source/UX/G3 and native W0…W4 + real Win10/Server GUI/IME/96/120/192 are independently accepted on exact source. The former statements below "release number not assigned"/"Scientific-142 after 1.0"/"only UX in Windows 1.0" are historical as release scope. All future domain priority remains ST-SCI→ST-UML→ST-BPMN→ST-ENG→ST-CHEMBIO→ST-ANIM→ST-OTHER→ST-DATA.


**Редакция SCIENCE_FIRST_DATA_LAST, 11 ноября 2026.** Последняя команда владельца задаёт порядок: «научную графику, потом UML, BPMN, потом инженерию, потом химию и биологию, потом анимацию и потом все остальное. данные -- в конец».

Полноценная Multi-Engine Scientific Studio остаётся целью. Меняется последовательность поставок, а не качество, полнота прежних обязательств или факт их приёмки. Этот документ — единственный текущий roadmap; [исполнительский план](../plans/2026-11-11_STUDIO_REBASE.md) задаёт ближайшие задачи. Нумерация ST0–ST8 и порядок из PR #173 сохранены только в [историческом snapshot](https://github.com/i-shutov/tikzarium/blob/a2a6c79ee14c58282da8a4a1106392faf9643029/docs/ROADMAP.md).

## 1. Обязательная очередь

| Приоритет | Постоянный ID | Фаза ТЗ (`PRODUCT_SPEC`) | Предметная поставка | Состояние планирования |
| --- | --- | --- | --- | --- |
| 1 | ST-SCI | **`Ф0` / `Ф1A` / `Ф1B` / `Ф1C`** | Научная графика, математика, статическая 2D/3D-графика | **`Ф0` выпущен (`v1.0.1`, Win11 `96 DPI`); `Ф1A` готов на `develop` (`af7a169`); далее `Ф1B` (Волна D Win11)** |
| 2 | ST-UML | **`Ф2`** | UML: структурные и поведенческие диаграммы | **`HOSTED_GUI`** (`develop` + `shiny239`, ждёт Win11/10 `W3`) |
| 3 | ST-BPMN | **`Ф3`** | BPMN: моделирование бизнес-процессов | **`HOSTED_GUI`** (`develop` + `shiny239`, ждёт Win11/10 `W3`) |
| 4 | ST-ENG | **`Ф4`** | Инженерные схемы | QUEUED_BY_PRIORITY |
| 5 | ST-CHEMBIO | **`Ф5`** | Химия и биология | QUEUED_BY_PRIORITY |
| 6 | ST-ANIM | **`Ф6`** | Научная анимация | QUEUED_BY_PRIORITY |
| 7 | ST-OTHER | **`Ф7`** | Остальные направления и общие расширенные средства | QUEUED_BY_PRIORITY |
| 8 | ST-DATA | **`Ф8`** | Данные, анализ и Data Figure | **ПОСЛЕДНИЙ ПРЕДМЕТНЫЙ ЭТАП** (затем **`Ф9`** консолидация) |

UML и BPMN выделены в самостоятельные последовательные этапы внутри запрошенной второй предметной волны. BPMN больше не спрятан в поздней инженерии. Анимация идёт до «всего остального». Работа с данными не находится ни в первой научной поставке, ни между инженерией и анимацией.

**ST-BASE — не отдельная предварительная продуктовая очередь.** Красивый shell, проекты/вкладки, source editor, общий engine API, сборка/preview/export и QA развиваются ровно настолько, насколько нужны текущему научному сценарию. Нельзя сначала месяцами делать универсальную платформу, три общих диаграммных движка или Publication Studio и только затем приступать к научной графике. Контракты должны допускать остальные этапы, но их реализации не конкурируют с ST-SCI.

## 2. Что пересмотрено по отношению к PR #173

- Отменена обязательная связка «Graphviz → D2 → Mermaid» как первый проверочный многодвижковый продукт. Сначала сохраняемый XeLaTeX/TikZ, затем научный Asymptote и Typst/CeTZ. Общий контракт доказывается научным результатом.
- Убран объединённый ранний блок «Scientific + Data». PGFPlots/научные исходники остаются рано; новый Data Figure, CSV import UI, обработка и анализ — строго ST-DATA.
- UML повышен из общего списка диаграмм до явной поставки; PlantUML — кандидат профильного адаптера, а не только пример gateway. Выбор конкретных инструментов требует upstream-проверки и не является утверждением готовой поддержки.
- BPMN выделен до инженерии со своим native source и критериями, а не принимается по изображению блок-схемы.
- Полная междвижковая публикационная композиция, общий graph/C4/vector обмен и необязательный gateway относятся к ST-OTHER; качественный экспорт научного рисунка и требуемые исходными корпусами композиции нужны уже ST-SCI.
- Реестр будущих профилей сохраняется; приоритет не означает удаление соответствующего scope. Исторические source/QA доказательства не переписываются.

## 3. Точная граница «научная графика» / «данные в конце»

**В ST-SCI:** научная геометрия, формулы, координатные/параметрические графики, поверхности/проекции, подписи, слои, размеры, выбранные семантические математические объекты; PGFPlots axis/addplot и его существующие табличные/статические fixtures, error bars и прочие обязательные конструкции корпуса. Существующий .dat/.csv — зависимость исходного рисунка; сохраняем его bytes/hash, путь и invalidation. Нельзя ломать существующий пример или отложить SCI142 MUST только потому, что TeX читает таблицу.

**Только в ST-DATA:** новый мастер загрузки и предпросмотра таблиц, GUI mapping столбцов/типов/единиц, очистка, преобразования, статистический анализ, интерактивные аналитические панели, Data Figure и новые продуктовые интеграции Vega-Lite/Matplotlib/Gnuplot/Plotly. До этого не создавать их панели, модули или отдельные runtime-поставки под видом общего scientific foundation.

Это инженерная граница реализации последней команды, а не новая просьба владельца об исключениях. Она сохраняет уже обязательную совместимость и не переносит новый data-продукт вперёд. Спорный corpus case классифицируется письменно по его исходному требованию, без переименования ради обхода приоритета.

## 4. ST-SCI — первая полноценная предметная поставка

### 4.1. Рабочая Studio и исходники

Довести UX1/UX2/UX3/UX4: подсветка, номера строк, поиск/замена, Go to line, Undo, шесть прямых инструментов, компактные свойства с одним Apply, единая F1, native Save/Open, понятные причины disabled и состояния PDF absent/current/stale/error. Сохранить панели source + preview рядом, проекты и безопасное переключение документов. Профили разных движков не должны навечно зависеть от единственного .tex в main.rs.

Дизайн-система Light/Dark/Midnight/Paper, типографика, отступы, иконки, focus/hover/disabled/error и читаемость — приёмочные требования, не украшение после реализации. Проверять пустой проект, насыщенный научный рисунок, длинные свойства, ошибку, stale preview, F1 и экспорт на настоящем приложении.

G3 остаётся обязательным: 10k строк/до 1 MiB, p95 native input-to-frame <=50 ms, первый доступный для редактирования кадр <=2 s; 100k строк/10 MiB без потери ввода. CPU-harness и быстрый idle не доказывают эти цели; полнодокументная геометрия с неограниченной памятью не принимается как решение.

### 4.2. Научные инструменты и движки

Основной порядок внутри первого направления:

1. Существующий TikZ/XeLaTeX без регрессий; безопасное распознавание/редактирование нужных научных конструкций и shared SC1–SC2 source/dependency contracts.
2. **PGFPlots SC3/AT4**: один адаптер для SCI142 и соответствующих AI88, axis/series/formula/static-data, диапазоны, ticks, labels, стили, затем остальные обязательные семейства исходных корпусов. Сохранить compat, исходные данные, формулы и Unicode.
3. SC4–SC6: пути/пересечения/fill/layers/clip, углы/размеры/формы, поддержанные PGF Math/macros/foreach; неизвестное не регенерировать.
4. Первый дополнительный профиль — **Asymptote**; затем **Typst/CeTZ**. Проверить upstream, executable/version/licence/platform/output и выполнить настоящий source→build→preview→edit→Undo→export. Общий build API сначала сохраняет XeLaTeX-проверки.
5. **Penrose** — научно-математический кандидат внутри ST-SCI для ограниченного согласованного набора семантических операций. Его исследования не превращать в обязательный универсальный solver до первого полезного результата. Ipe можно использовать как UX-референс; полноценный обмен с редактором — ST-OTHER.

Перечень возможностей новых кандидатов — план, не проверенная характеристика их текущих версий. ME-L2 source/render и ME-L3/ME-L4 visual subsets принимаются раздельно; не выдавать запуск движка за готовый предметный редактор.

### 4.3. Научная приёмка и первая поставка

Законченный маршрут: создать/открыть научный проект → выбрать фигуру → изменить геометрию/формулу/подпись/стиль → увидеть минимальный source patch → Undo → сборка → исправить ошибку → получить актуальный публикационный результат → повторно открыть проект без потерь.

SCI142 принимается отдельно: **142 = 100 AK + 42 Sarov, 103 требования**. Обязательны originals, source integrity, содержательные GUI-операции, внешний результат, визуальные и применимые физико-математические инварианты. Растровое сходство не является самостоятельной научной приёмкой. Научные AI88 cases принимаются по исходным ID и S0–S4, остальные переходят в свои предметные этапы, но не исчезают.

Внутренние сборки допустимы по проверенным подсценариям, однако переход к следующей продуктовой волне требует принятия согласованного scope ST-SCI; существующие MUST не понижать без решения владельца. Windows 10 Pro и Server 2025 имеют отдельные проверки. Номер версии и stable GO не устанавливаются этим roadmap.

## 5. ST-UML — после научной графики

Выделить спецификацию UML-подмножества и операционную матрицу до кода: предлагаемые семейства — классы/объекты, компоненты/развёртывание, варианты использования, последовательности, состояния и деятельности. Это декомпозиция проекта, не заявление поддержки всех UML-возможностей.

Кандидаты: профильные TikZ/UML-пакеты, отдельный PlantUML adapter; Mermaid или иные движки — только для подтверждённого подмножества. Graphviz/D2 — возможные вспомогательные средства layout/связей, не доказательство соответствия UML. Сохраняются native text, идентичность элементов/связей, Inspector, safe patches/Undo, source mapping, подписи и экспорт.

Приёмка: выбранные diagram kinds имеют проверенные семантику/операции и негативные fixtures; переименование/связь/параметр изменяют правильный native source, ручная правка инвалидирует устаревшие handles, round-trip сохраняет неподдержанное. Нельзя заменить UML набором произвольных прямоугольников или PNG.

## 6. ST-BPMN — после UML, до инженерии

Самостоятельный профиль процессов: native .bpmn/XML, идентичность элементов/связей, геометрия/расположение как отдельные данные представления, palette/Inspector, навигация, валидация поддержанного подмножества, import/save/Undo/export. Предлагаемый scope для спецификации: события, задачи/подпроцессы, шлюзы, потоки, pools/lanes; точные правила уточняются по первичной документации перед реализацией.

bpmn-js — кандидат frontend/integration, с отдельной проверкой лицензии, offline resources, WebView либо внешнего режима и возврата в общий Studio workflow. Не создавать обязательный облачный editor. Редактор модели не объявляется BPMN execution engine.

Приёмка: import→edit→save→reopen с сохранением IDs, поддержанной семантики и неизвестных extensions; no-op не переписывает документ. Проверить связность/ограничения подмножества и реальные canvas/Inspector операции. Изображение BPMN без редактируемого исходника не закрывает этап.

## 7. ST-ENG — инженерия

После UML/BPMN: Circuitikz и прежние engineering-пакеты, WaveDrom, SchemDraw, WireViz; электрические/временные/соединительные/механические и иные утверждённые инженерные семейства. Требования математической геометрии/оптики, уже обязательные для SCI142, не откладываются сюда задним числом.

Содержательные предметные операции, единицы и связи, источник/данные изделия, reusable components, Inspector/F1, Undo и export. Наличие красивого символа не доказывает правильность соединений/параметров. Исполняемые Python-профили требуют явной политики доверия; auto-run при открытии запрещён. BPMN не повторяется здесь как ещё не начатая задача.

## 8. ST-CHEMBIO — химия и биология

RDKit и ранее утверждённые chemistry-пакеты, структурные формулы/реакционные представления в поддержанном scope; биологические схемы и шаблоны, позже ограниченные предметные адаптеры. Graphviz/D2 могут использоваться как конкретная зависимость биологического сценария, но не меняют его научную семантику.

Приёмка — корректность поддержанных атомов/связей/отношений/обозначений, native format, revision/Undo, labels/formulas и export. Проверки предметных инвариантов отдельны от layout. Схема из шаблона не объявляется научной моделью, если такой семантики нет.

## 9. ST-ANIM — анимация до остальных расширений

Manim и поддержанные научные animation-профили: сцены, параметры, временная шкала, keyframes/frames в заявленном подмножестве, preview, очередь/отмена и media export. Исходный script/scene сохраняется; timeline не обещает декомпиляцию произвольного Python. Статическая 3D-научная графика остаётся ST-SCI, движение и время — здесь.

Приёмка: воспроизводимая научная сцена, реальная правка параметров/времени и Undo, deterministic inputs либо явные ограничения, корректная отмена, проверенные кадры/MP4/GIF по фактически поддержанному маршруту и лицензиям. Не откладывать этот этап за универсальный vector editor, C4 или Data Figure.

## 10. ST-OTHER — затем всё остальное

Общие графы/деревья/сети и архитектурные схемы вне уже принятых UML/BPMN; самостоятельные Graphviz/D2/Mermaid профили, LikeC4/Structurizr; расширенная междвижковая Publication Studio; обмен/интеграция с SVG/PDF, Excalidraw, diagrams.net, Ipe; optional local/user Kroki; tldraw и Blender bridge только после отдельной feasibility/licence/security оценки.

Publication связывает исходные документы и артефакты: физические размеры, layout/alignment, labels, typography, export profiles и invalidation. Это не блокер первого научного экспорта и не способ перенести data pipeline раньше. Редакторский обмен сохраняет native files и возврат в Studio; нет обязательных iframe/облака и вымышленных произвольных cross-language round-trips.

Перед стартом этапа зафиксировать конечный перечень его операций/кандидатов. «Всё остальное» не означает бесконечное накопление новых идей: новые факультативные пожелания не должны вечно блокировать последний этап данных без решения владельца.

## 11. ST-DATA — строго последним предметным этапом

Теперь добавить Data Figure и новые профили Vega-Lite, Matplotlib, Gnuplot, Plotly: загрузка/предпросмотр таблиц, column mapping, типы/единицы, transformations/statistics, научные графики и error bars, интерактивные представления и воспроизводимые specifications. Поддержанные форматы и операции проверяются отдельно.

Приёмка: original dataset не изменён; provenance и parameters записаны; преобразования дают отдельный результат; source specification, series/axes/units/error model, hashes и export воспроизводимы в заявленном окружении. Numerical correctness проверяется отдельно от изображения. Таблицы/сцены прежних корпусов, уже обязательные как inputs, не требуют ждать этого нового UI.

После ST-DATA — только итоговая эксплуатационная консолидация/поставка, а не ещё одно предметное направление. Native packaging, документация, обновление/откат и QA выполняются на каждом этапе и в конце; «данные последними» относится к продуктовой очереди, не отменяет финальную проверку.

## 12. Что выполняем сейчас: рабочий маршрут ST-SCI

**SCI-01:** актуализировать и довести #172 до корректной проверяемой базы на свежем main. Не сливать draft из-за одного зелёного теста; исправить кодовые замечания, проверить реальные расположения controls перед обновлением GUI QA, сохранить F1/Undo/source/Build.

**SCI-02:** #169/#170 — дизайн-система и полноценная научная рабочая область. Выделить action/document/state contracts минимально, без переписывания всего ядра. Compact Inspector/единый Apply, четыре темы, tabs/view state и восстановление документа.

**SCI-03:** source/performance + existing XeLaTeX build contract. Ограничить память и full-layout churn, measure native G3. Обернуть текущую сборку в общий API, сохранив dependency/stale/cancel/diagnostic tests. Это не отдельная Graphviz-first программа.

**SCI-04:** shared SC1–SC3/AT4 распознавание/SourcePatch/PGFPlots с корпусными примерами, затем SC4–SC6 и научная матрица; общий каталог параметров/F1.

**SCI-05:** upstream audit и Asymptote vertical в реальной Studio; затем Typst/CeTZ, ограниченная математическая семантика по отдельному scope. Поздние data/diagram/engineering реализации не начинаются параллельно этому пакету.

**SCI-QA:** #171 — независимые scientific/UX/source/engine и Windows оригиналы. Нативный Win10 100/125/200%, Server отдельно; W0–W4 и IME не подменяются hosted evidence. Если прямой доступ отсутствует, записать BLOCKED/NOT_RUN и продолжать независимую часть текущего научного этапа.

Параллельно допускаются design, editor/G3, build contract, научные fixtures/адаптеры и independent QA с разными файлами. main.rs и интеграция общих схем принадлежат одному исполнителю. Последующие домены — очередь, а не фоновые реализации под видом research.

## 13. Сохранение обязательств и уровней приёмки

| Обязательство | Где закрываем | Что нельзя потерять |
| --- | --- | --- |
| UX-F01…F14, T0–T8, G1–G6 | ST-BASE внутри ST-SCI; регрессии во всех поставках | Настоящий код/навигация, визуальные действия, F1, компактность, localised states и user pilot |
| UX1 G3 | ST-SCI/editor | 10k/1MiB p95<=50ms, first editable<=2s; 100k/10MiB stress; native и CPU раздельно |
| W0–W4, IME, DPI | Каждая заявленная Windows-поставка | Exact SHA/EXE/originals, независимые Server/Win10 проверки, без переноса старого PASS |
| SCI142: 142=100AK+42Sarov; 103 requirements | **ST-SCI** | Полная corpus/scientific/source/GUI приёмка; обязательные static data inputs сохраняются |
| AI88: 88 cases/35 packages/23 libraries/13 skills | Научные cases в ST-SCI, затем по предметной очереди; общая финальная сверка | Исходные IDs и S0–S4, полное покрытие без дубликатов и понижения MUST |
| AI88 engines | Явно в этапах соответствующих cases | 85 XeLaTeX и 3 LuaLaTeX: 65/68/86; никакого silent fallback |
| SC3 + AT4 | ST-SCI | Один общий PGFPlots adapter, две независимые ведомости |
| AT6 Figure Explorer | Минимальная научная навигация сейчас, полная коллекция по этапам | Нет отдельного 88-оконного UI; source/result/requirements и возврат без потерь |

Новая многодвижковая матрица ME-L1…ME-L4 не заменяет SCI-L0…L4 или AI-S0…S4. ME-L1 — открыть/показать, ME-L2 — source/build/diagnostics/export, ME-L3 — предметные source-preserving операции, ME-L4 — проверенный двусторонний subset. OPAQUE/UNKNOWN честны, но не являются выполненным GUI MUST. Не обещать произвольную конвертацию языков и восстановление TeX из PDF.

AI88 cases требуют явной классификации по исходным требованиям до распределения: данный roadmap не выдумывает число случаев в каждой категории и не меняет CSV fixtures. Пересекающий несколько областей case отмечается зависимостями, не засчитывается дважды. Отложенное не значит принятое или удалённое.

## 14. Единая Definition of Done и управление выпуском

Приёмка блока: работающий пользовательский маршрут в Studio; exact-source/revision/Undo/dependency tests; доказанные engine/version/licence facts; ошибки/cancel/last-good; original source/PDF/SVG/PNG/log/hash; visual и применимые scientific/domain проверки; нативная заявленная платформа; инструкция/ограничения/rollback. Каждая полезная поставка имеет собственный ограниченный scope. Изменение приоритетов само по себе ничего не принимает.

«Премиальный» UI проверяется в четырёх темах, compact 1180×680/1366×768/1920×1080, stress1024×640, real96/120/192 DPI, focus/keyboard/IME/assistive. Пользовательский пилот на пяти людях не заменять пятью агентами. Продуктовую готовность не выводить из количества кнопок/движков, PR или процентов тестов.

Windows 10 Pro — главный пользовательский стенд, Server 2025 — отдельный интеграционный/GUI стенд, macOS ARM M1/M4 и Linux сохраняются с самостоятельной native квалификацией. Никаких скрытых изменений ОС/UAC/RDP/MiKTeX/FlowBridge, автоустановок, cloud отправки или shell escape. Existing Administrator/HIGH требует честного trust warning, не называется sandbox. Хранить native sources и права на сторонние ресурсы/шрифты.

Субагентам — ограниченные задачи текущего этапа, ясные входы/files/DoD; младшие модели только из доступного launcher, независимый review отдельно. Issue/план не является запущенной моделью. Checkpoint после содержательного блока: base/head SHA, код и tests, реальные originals, ограничения, следующая одна задача. Сроки не выдумывать. Переход на следующий предметный этап — после согласованной приёмки предыдущего; изменение порядка — только по владельцу.

## 15. Срез этой редакции и нормативные указатели

Проверенный main перед правкой: `a2a6c79ee14c58282da8a4a1106392faf9643029` (PR #173). UX1 #167 интегрирован; #172 по API OPEN/DRAFT на `fef081d7481bd095182c2e74e5eb830cbd1e6612`, не merged и не принят. Эта редакция меняет документы и постановки, не Rust/fixtures/workflows/Cargo.lock, не запускает Windows, не выпускает версию и не заявляет новых runtime PASS.

- [Product spec](PRODUCT_SPEC.md), [architecture](ARCHITECTURE.md), [AGENTS](../AGENTS.md), [current execution/checkpoint](../plans/2026-11-11_STUDIO_REBASE.md).
- [Windows evidence ledger](WINDOWS_1_0_RELEASE_CONTROL_RU.md); [UX criteria](../roadmap/WINDOWS_1_0_UIX_OWNER_OVERRIDE_20261110_RU.md), [detailed UX plan](../roadmap/UX_2026-11-10_RELEASE_PLAN_RU.md), [original audit](../insights/2026-11-10_CRITICAL_UX_AUDIT_RU.md).
- [Scientific-142 R4](../roadmap/Tikzarium_Scientific_142_R4/README.md), [requirements](../roadmap/Tikzarium_Scientific_142_R4/REQUIREMENTS.csv), [TRD](../roadmap/Tikzarium_Scientific_142_R4/docs/SCIENTIFIC_142_TRD_R4.md).
- [AI88 support plan](../roadmap/AI_TIKZ_SKILLS_2026-11-10_SUPPORT_ROADMAP.md), [88-case ledger](../roadmap/AI_TIKZ_SKILLS_2026-11-10_88_CASES.csv).
- [PR #173 strategy snapshot](https://github.com/i-shutov/tikzarium/blob/a2a6c79ee14c58282da8a4a1106392faf9643029/docs/ROADMAP.md), [pre-Studio roadmap](https://github.com/i-shutov/tikzarium/blob/19187fc17968659267540fe279702bf77eeb77e6/docs/ROADMAP.md): исторические очереди, не конкурирующие планы.

Исходная приложенная концепция сохраняет реестр направлений и принцип native formats; её прежний Graphviz-first/Data-middle порядок заменён последней командой. Дополнительная технологическая декомпозиция здесь является планом исполнителя; актуальные upstream возможности/версии/лицензии ещё подлежат проверке перед реализацией.
