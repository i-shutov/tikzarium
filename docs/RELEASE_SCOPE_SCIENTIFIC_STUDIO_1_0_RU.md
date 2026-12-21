# TikZarium 1.0 — Scientific Studio: нормативный состав релиза

> **Статус на `2026-12-21` (исторический документ состава `v1.0.0`):** релизы **`v1.0.0`** (`f3a5829a`, `2026-12-10`) и **`v1.0.1`** (`66b80eaf`, `2026-12-11`) **выпущены** на `main` (Windows 11 Pro x64 `build 22631`, `96 DPI / 100%`). Записи `NO-GO` / `1.0.0-rc.1` ниже сохранены как неизменяемый снимок подготовки релиза от `2026-12-08` / `2026-11-11`. Актуальный состав `v1.1.0` (`ST-SCI`) зафиксирован в [PRODUCT_SPEC.md](PRODUCT_SPEC.md), [ROADMAP.md](ROADMAP.md) и [INDEX_RU.md](INDEX_RU.md).

> **Owner scope & QA revision — 2026-12-08:**
> 1. **Оболочка:** `Tauri v2 + Rust` (`apps/tikzarium-studio-tauri/`), исторические упоминания `egui` ниже относятся к замороженному донору `archive/egui-cp09-20261117`.
> 2. **Уточнённый состав `v1.0.0`:** полноценная **TikZ/PGFPlots Scientific Studio** (`UX-F01…F14`, `G3`, 4 темы, исправления `UI-01/02/03`, multi-document authority, CP09 parity, `PGFPlots SC3/AT4`, `SCI142 142/103`, научный `AI88` `85 XeLaTeX + 3 LuaLaTeX` `65/68/86`). **Asymptote и Typst/CeTZ перенесены в `v1.1.0`** (внутри `ST-SCI`, до `ST-UML`).
> 3. **Контур тестирования:** основной повседневный контур (Rust latest stable, frontend, TeX/SCI142/AI88, Tauri Linux/Xvfb GUI) — **`shiny239`**; перед финальным `v1.0.0` GO обязателен физический **Windows 10 Pro x64** gate (`W0/W1`, `W3` Tauri/WebView2 + IME + `96/120/192 DPI`, `W4`). **Windows Server 2025 `W2b` исключён** из выпускных ворот `v1.0.0`.
> 4. Актуальный план: [2026-12-08_RELEASE_1_0_PLAN_RU.md](../plans/2026-12-08_RELEASE_1_0_PLAN_RU.md) · Аудит `shiny239`: [2026-12-08_REPO_REVIEW_AND_SHINY239_AUDIT_RU.md](../insights/2026-12-08_REPO_REVIEW_AND_SHINY239_AUDIT_RU.md).

**Owner decision 2026-11-11 (историческое основание, скорректировано 2026-12-08):** принять первый полноценный Scientific Studio как TikZarium **v1.0.0**, вместо исторического узкого TikZ-only Windows 1.0. Это решение отменяет только старые границы «для 1.0 исключительно UX» и «SC/AT/PGFPlots после 1.0». Все прежние функциональные, научные, source-integrity и физические QA-требования сохраняются.

**Состояние:** SCOPE_UPDATED_2026-12-08; T3-A_FOUNDATION_ONLY; stable v1.0.0 **NO-GO**. Текущий проверенный срез `main`: `8948f9142698cda53df6938ca18fa8a5c95d5051` (версия `1.0.0-rc.1`). Старый 1.0.0-rc.1 и прежний W3-96 снимок относятся к узким кандидатам прошлых SHA, **не к принятой Tauri Scientific Studio**. Никакого тега, стабильного ZIP/EXE и утверждения о готовности до закрытия вех M0–M4 и нового exact-source GO.

## 1.0 MUST — реальная работа пользователя

Нормальный маршрут: создать/открыть научный проект → переключаться между документами → создать или выбрать научную фигуру → править проверенные объекты и обычный source → использовать Inspector/Undo → собрать внешним движком → увидеть корректный актуальный PDF и диагностику → исправить ошибку → сохранить/экспортировать → закрыть и повторно открыть без потери исходников, зависимостей, курсора и свойств.

### A. Профессиональный GUI и документная основа

- Нативная Rust/egui Studio с четырьмя согласованными темами Light/Dark/Midnight/Paper, типографикой, прямыми основными действиями, грамотными панелями и качественной графической/клавиатурной доступностью. Не макет и не набор чужих окон.
- Project Hub/Explorer, несколько native документов/вкладок, отдельные revision/dirty/caret/selection/Undo/view/draft, безопасные Save/Open/Close, конфликт внешнего изменения, восстановление и no-op byte fidelity.
- **Все UX-F01…F14:** editable TeX highlighting, gutter и физические номера строк, Find/Replace, Go to line, font 12–24, wrap, six direct TikZ tools, компактный Inspector с одним Apply, единая контекстная русская F1, native Save & Build, состояния отсутствующий/актуальный/устаревший/ошибка PDF, понятные disabled/cancel/error, diagnostic jump в верный файл.
- Исходник авторитетен: no-op не переписывает Unicode/CRLF, whitespace, неизвестные макросы или комментарии; revision-checked SourcePatch и согласованные native/visual Undo.
- UX1 G3: настоящий native input-to-frame p95 <=50 мс для 10k строк/1 MiB, первый editable frame <=2 с, стресс 100k/10 MiB без потери ввода и неконтролируемой памяти. CPU-only benchmark не заменяет GUI p95.

### B. Полноценная научная предметная поддержка

- TikZ/XeLaTeX без регрессий. Примитивы: линия, стрелка, прямоугольник, окружность, текстовый/математический узел, кубическая кривая; дальше — научные paths/intersections/fill/clip/layers, размеры/углы, формулы, графики, математические объекты и поддержанные статические 2D/3D поверхности/проекции.
- **PGFPlots SC3/AT4** единым научным адаптером: axis/series/addplot/expressions, ranges/ticks/labels/styles, static-source tables, error bars и все corpus MUST, с реальным Inspector/source edits/Undo/внешней PDF приёмкой; не терять compat, данные, кириллицу, формулы.
- **Scientific-142:** 142 рисунка = 100 AK + 42 Sarov; 103 отдельные требования. Подлинные L0–L4, GUI source edits, компиляция, визуальная и физико-математическая независимая приёмка. Не прибавлять 100 к 142.
- **AI88:** научные примеры, относящиеся к ST-SCI, принимаются по собственным IDs и S0–S4. Весь базовый инвентарь 88 cases / 35 specialised packages / 23 libraries / 13 skill-contracts обязателен для программы, но несоответствующие научному этапу предметные части — в следующих приоритетных волнах, без скрытого понижения MUST. 85 XeLaTeX и 3 LuaLaTeX (IDs 65/68/86) имеют явные независимые engine profiles; нельзя скрыто переключать engine.
- **Asymptote и Typst/CeTZ** — обязательные дополнительные научные профили 1.0. Реальный native source→build→preview→error→fix→save/reopen→export, плюс определённые в утверждённой operation matrix осмысленные научные Inspector/Undo операции (ME-L3 и строго описанные ME-L4 subsets). Не выдавать простую компиляцию за L4 для всего языка.
- **Penrose** остаётся scoped scientific candidate/feasibility, не обязательным универсальным solver. Для превращения в 1.0 MUST нужна отдельно утверждённая операция и независимый QA, а не само упоминание в каталоге.

### C. Runtime, качество научного вывода, Windows qualification

- Общий descriptor/profile/request/result/artifact contract сначала покрывает внешний XeLaTeX/MiKTeX, затем дополнительные научные движки. Версии/лицензии/зависимости, явная совместимость и capabilities; bounded workers, реальные Cancel, dependency hashes, revision-aware stale/last-good/diagnostic state. Старый build никогда не перекрывает новый.
- Публикационное качество научного рисунка: векторный PDF, точная геометрия/размеры, кириллица, формулы, embedding/ToUnicode используемых шрифтов, проверенный экспорт. Корпусные required multi-panel layouts входят, но **полная общая multi-engine Publication Studio** для произвольных форматов относится к ST-OTHER.
- Основная поставка: физический Windows 10 Pro x64, отдельный личный Server 2025 W2b, W3 реальный native Desktop/IME и 100/125/200% (96/120/192 DPI), W4 чистый portable deploy/remove/rollback; строгие W0/W1, exact-source PE/ZIP/EXE SHA, реальные PDF/font/artifacts и независимая приёмка. Mac ARM и Linux архитектура+CI сохраняются; собственный физический релиз — после native qualification.
- Offline/local by default; независимые пользовательские TeX и другие executables, no silent install/update/package fallback, shell escape OFF, доверенный Administrator с видимым предупреждением (не sandbox). Не менять UAC, RDP, драйверы, SYSTEM, системный MiKTeX, FlowBridge; не включать исполняемые Python-источники при открытии проекта.

## Что НЕ входит в 1.0

Предметный порядок после принятого ST-SCI: **ST-UML → ST-BPMN → ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA (строго последний)**. UML/BPMN, новая инженерная и химико-биологическая GUI функциональность, анимация, Graphviz/D2/Mermaid general-diagram products, generic vector exchange, полный compositor, полноценный Data Figure/CSV import UI/column mapping/statistics/Vega-Lite/Matplotlib/Gnuplot/Plotly — вне Scientific Studio 1.0.

**Граница Data-last:** уже обязательные научные PGFPlots .dat/.csv файлы — обычные зависимости и нужны в 1.0. Это не разрешение делать сейчас новую платформу анализа данных.

## Release gates — единое состояние без выдуманного PASS (актуализация 2026-12-08)

| Gate | Требуется для v1.0.0 | Текущий вывод |
| --- | --- | --- |
| R-SCOPE | Этот документ + [план 1.0](../plans/2026-12-08_RELEASE_1_0_PLAN_RU.md) (TikZ/PGFPlots в `v1.0.0`; Asymptote и Typst/CeTZ в `v1.1.0`) | **UPDATED_2026-12-08**; операция CP09/PGFPlots matrix для Tauri открыта (M2) |
| SHINY239-M0 | `shiny239` user-space (`rustc 1.100.1`, Node `22`, Pillow) + `apt` WebKitGTK/X11 + Tauri Xvfb build/startup | **PASS (HOSTED_GUI)** (`tikzarium-m4prep-20261208-v4`: `17/17 PASS`, `WORKSPACE_CHECK_OK`, `117/117` JS, `281+25` Rust, `clippy -D warnings`, Vite `0` warn / `461.33 kB`, Visual Guide D2 v2 8 PNG) |
| UX+G3 | Все UX-F01…F14, 4 темы, `UI-01/02/03`, Tauri Visual Guide, `p95 <= 50 ms` (`10k/1MiB`), `100k/10MiB` stress | **PASS_HOSTED_UNIT_AND_VGUIDE** (`M1-A` + `M3-A` + `M3-B` + D2 v2 / E v2: `UX-F01…F14` `14/14 PASS`, G3 `10k p95=20.862 ms`, D2 v2 `Escape` & `Tauri v2 + Rust`; физический Win10/IME/DPI в `M4`) |
| SCI | Перенос CP09, `PGFPlots SC3/AT4`, `SCI142 142/103` и научный `AI88` в Tauri на `shiny239` + Win10 MiKTeX | **VERIFIED_SHINY239_AND_WIN10_MIKTEX** (`shiny239`: `142/142` + `17/17` AT4; **Win10 MiKTeX 26.5** `--disable-installer`: **`142/142 SCI142 PASS`**, **`17/17 AT4 PASS`**, **`LuaHBTeX 1.25.7 PASS`**, `23/23` библиотек + `36/37` `.sty` [`tikz-optics` найден как `tikzlibraryoptics.code.tex`]) |
| ENGINES | Явные профили `XeLaTeX` и `LuaLaTeX` (`85 + 3` AI88) без silent fallback; Asymptote и Typst/CeTZ в `v1.1.0` | **IMPLEMENTED_TESTED_ON_SHINY239_AND_MIKTEX** (`XeLaTeX` + `LuaLaTeX` без fallback в `discovery`/`build`/Tauri UI + `LuaHBTeX 1.25.7` PASS на Win10 + `e2e_scientific_vertical`) |
| DOCUMENT/BUILD | Multi-document session authority, dependency closure, cancel дерева, stale/last-good/error, export guard | **IMPLEMENTED_TESTED_ON_SHINY239** (`T3-B1` + `T3-B2` + `e2e_scientific_vertical`: `DocumentSessionStore → Save → XeLaTeX → export_pdf_bytes` stale guard → Undo → disk conflict + `19/19` `runner_unix`) |
| W0/W1 | Exact final SHA Windows 11 x64 Tauri/CLI PE + portable ZIP + SHA-256 + реальный MiKTeX PDF/font audit | **PARTIAL_VERIFIED (`AuditPortable` + `tikzarium-cli build` PASS на `27542349`)** (`windows-portable` `48086534556` PE `89c69d2d...`/`1b758db0...`, `webview_install_mode: skip`; `win11-cloud` `build 22631` real `tikzarium-cli doctor/build` PASS + исторический `142/142` Win10 MiKTeX; закрывается с живым `W3` на финальном теге) |
| W2b | Server 2025 GUI (исторические ворота) | **REMOVED_FROM_1_0_GATES** (2026-12-08; архивные свидетельства сохранены) |
| W3 | Windows 11 Pro x64 Tauri/WebView2 GUI, реальный IME, `96/120/192 DPI`, Open→Edit→Undo→Save→Build→Export | **NOT_RUN (WORKSPACE_PREPARED_ON_WIN11)** (стенд развёрнут на `win11-cloud` `build 22631` в `Win11-Tauri-27542349\w3-rdp`, задание [WIN11_W3_TESTER_BRIEF_RU.md](WIN11_W3_TESTER_BRIEF_RU.md); Win10 `W3` перенесён в пост-`v1.0.0` бэклог по решению владельца 2026-12-09) |
| W4 | Clean portable deploy/remove/rollback, provenance (`webviewInstallMode: skip`) | **PASS_WIN11_AND_WIN10 (`27542349`)** (`PASS_W4_DEPLOY_ROLLBACK` на целевом **Win11 `build 22631`** и дополнительно на Win10 `build 19045`: `manifest_entries_verified=5`, `doctor_exit=0`, `rollback_clean_removal=true`; исторические egui не переносятся) |
| Stable GO | Независимая приёмка M0–M4 и подтверждение владельца | **NO-GO** |

No previous 96-only or UX-only release paragraph may supersede this current owner scope. Historical documents remain as immutable evidence for previous SHA, not current release specifications. Do not reduce required operations silently to OPAQUE/NOT_RUN to achieve a percentage.

## Authoritative links

- Canonical 1.0 execution plan: [2026-12-08_RELEASE_1_0_PLAN_RU.md](../plans/2026-12-08_RELEASE_1_0_PLAN_RU.md) · [shiny239 audit](../insights/2026-12-08_REPO_REVIEW_AND_SHINY239_AUDIT_RU.md).
- Current science-first [ROADMAP](ROADMAP.md), [PRODUCT_SPEC](PRODUCT_SPEC.md), [ARCHITECTURE](ARCHITECTURE.md), [AGENTS](../AGENTS.md).
- Historical egui-era execution/QA plans: [SCI 1.0 execution](../plans/2026-11-11_SCI_1_0_EXECUTION.md), [Win10 Codex QA task](../plans/2026-11-11_WIN10_CODEX_SCI_1_0_QA_RU.md).
- [Windows release control](WINDOWS_1_0_RELEASE_CONTROL_RU.md), [UX gate matrix](../roadmap/WINDOWS_1_0_UIX_OWNER_OVERRIDE_20261110_RU.md), [SCI142 R4](../roadmap/Tikzarium_Scientific_142_R4/README.md), [AI88](../roadmap/AI_TIKZ_SKILLS_2026-11-10_SUPPORT_ROADMAP.md).
