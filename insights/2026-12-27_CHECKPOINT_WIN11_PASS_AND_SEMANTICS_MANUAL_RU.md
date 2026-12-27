# Чекпойнт `2026-12-27`: Win11 `.151` `4/4 PASS` (`96 DPI`) и справочник PGF/TikZ (`38` стр.)

## 1. Состояние Git

- **Рабочая ветка:** `develop` @ `c96b3560fd872e35a87dbd881ddf83f73a7b6fde` (`origin/develop` синхронизирована).
- **Стабильная ветка `main`:** не изменялась, сохранена на теге `v1.1.0` (`857740b3717646212b57aa76f68a4f9526adbc07`).
- **Цепочка последних коммитов на `develop`:**
  - `1c278ff` — правки Волны 2 (`rustfmt`, `./`-fallback драйвера, P3 симлинк-корня, доки `SnapshotProjectBaseline::capture`).
  - `d45a782` — финальный отчёт Волны 2 (`M1–M5` BEFORE/AFTER, `.fls` provenance, УТР-аудит).
  - `ff39e2d` — исправление 4 дефектов Win11 `W3` (`79`-col wrap, `BPMN-XML-MALFORMED`, `PGFPlots` Undo `10.00/6.00`, плавающий `CanvasSelectionQuickBar` и 7 стилей `InspectorCleanPrimitiveCard`).
  - `24316c0` — исправление 80-колоночного переноса `.log` в `LuaHBTeX 1.25.7` (`diagnostics.rs`, 4 новых теста, `review-agent` `f0bcac37`).
  - `eaea772` — фиксация приёмки Win11 VPS `.151` (`24316c0`, `4/4 PASS` на `96 DPI`).
  - `c96b356` — переработка справочника `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.{tex,pdf}` в 3-главный стиль PGF Manual (`38` стр. A4).

## 2. Подтверждённые результаты (`2026-12-26..27`)

### Приёмка Windows 11 Pro x64 (`VM-15971F09-E44`, `25H2 build 26200`, `96 DPI`)

| Этап / коммит | Статус | Ключевые контрольные суммы и доказательства |
| --- | :---: | --- |
| Базовый прогон `d45a782` | **`PASS`** | Классический `W3`, `v1.1.0/v1.2.0` (`01–07`, `09`), Волны 1–2, корпус курсов МГУ `20/20` (`56.26s`, `0` real `nullfont`), `W4DeployRollback`. Отчёт: [2026-12-26_WIN11_VPS_151_D45A782_TRIAGE_AND_FIXES_RU.md](2026-12-26_WIN11_VPS_151_D45A782_TRIAGE_AND_FIXES_RU.md). |
| Дельта-ретест `ff39e2d` | **`3/4 PASS`** | `TikZarium_W3_ff39e2d_retest.zip` (`6 595 918` Б, SHA-256 `d211db68ee57644f0efdbf7065f99ea304e4f98ebbf994e7ed27fc15589062a1`, `ARTIFACT_SHA256 18/18 OK`). Ретесты 2 (`BPMN-XML-MALFORMED`), 3 (`PGFPlots 10.00/6.00`, `Escape`, `2× Ctrl+Z`), 4 (плавающий `CanvasSelectionQuickBar`, 7 полей, `Дублировать` + `Ctrl+Z`) и XeLaTeX-ветка Ретеста 1 — `PASS`. |
| Фикс `LuaHBTeX` и точечный ретест `24316c0` | **`PASS` (`4/4` закрыто)** | `Win11-Tauri-24316c0`: `archive_sha256` = `d3f095373e1bdfb4035f01c61ed20004b62732009ecb7628f558dc2b756caebd`, `app_sha256` = `30ddceb294c515cab60394a4cdc63bf75ee6f661c1be9c9d3a1ade2b899cc500`, `cli_sha256` = `65e822ffb2d4ebd0f5bef10504e198c16ceb836278373d9f531f29689d7c99bc`, `MANIFEST.sha256` = `ffb42b361598ab9ef51aa9b04ecea80f6f9dafa0bae173c65db54914841f7f32`. `M4 Preflight`, `W4DeployRollback` (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`), `W3 PrepareWorkspace` — `PASS`. `TikZarium_W3_24316c0_retest1.zip` (`1 044 203` Б, SHA-256 `57f9dbeff91de90c078c6bcc0a92c4934b29cfa9aa0df78008f8b03d54d9c0a3`, `ARTIFACT_SHA256 6/6 OK`): **оба движка `XeLaTeX` и `LuaLaTeX` — `PASS`** (`directory_path_length=80`, активный буфер `Строка 7`, кнопка `К строке 7 →`). Отчёт: [2026-12-27_WIN11_VPS_151_FF39E2D_RETEST_AND_LUALATEX_80COL_FIX_RU.md](2026-12-27_WIN11_VPS_151_FF39E2D_RETEST_AND_LUALATEX_80COL_FIX_RU.md). |

- **Проверки Rust на `shiny239` (коммит `24316c0`):** `cargo fmt --all -- --check` = `FMT_OK`; `tikzarium-core`: `126` unit (`1 ignored`) + `19` (`runner_unix`) + `2` (`scientific_142_dependencies`) + `8` (`scientific_142_one_figure_session`); `tikzarium-studio-tauri`: `57` unit + `4` (`e2e_scientific_vertical`); `clippy --all-targets -- -D warnings` = `0` предупреждений.

### Справочник по семантике PGF/TikZ в стиле PGF Manual (`c96b356`)

- **Файлы:** [TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex](../docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex) (`188 127` Б, LF, UTF-8 без BOM) и [TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf](../docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf) (`344 990` Б, **`38` стр. A4**).
- **Структура:**
  - Стр. 1–3: титульная страница, «Как читать справочник» (`ME-L1..ME-L4` и полный словарь 15 терминов УТР на стр. 2), компактное 1-страничное оглавление (стр. 3).
  - Глава 1 (стр. 4–12): базовый PGF/TikZ (`core.toml`) и стандартные библиотеки (`1.1–1.6`, таблицы + разбор синтаксиса + 13 живых векторных примеров).
  - Глава 2 (стр. 13–30): пакеты расширений (`2.1–2.10` + матрица всех **18 TOML-манифестов** в `2.11`).
  - Глава 3 (стр. 31–38): всё «под капотом» (4 слоя и метрика `pt`/`bp`/`sp`, Clean-TikZ CST `14` Rust / `17` TS, Tier 1/2 и `.fls`, 3 векторные диаграммы, `ARCH-API-01` `162+18` и **24** IPC-команды, `79/80`-колоночный парсер `.log`, 4 императивные процедуры оператора, безопасность и честные ограничения).
- **Проверки:**
  - `utr_ste_linter.py` (`--lang ru --doc-type descriptive --mode strict --fail-on-error`): **`PASS — 0 замечаний`** (`1 641` предложение, средняя `8.6`, макс. `25 ≤ 25`).
  - 2-проходный `xelatex -no-shell-escape` на `shiny239`: `PASS1_RC=0`, `PASS2_RC=0`, `ERRORS=0`, `UNDEFINED=0`, `MISSING_CHAR=0`, `FONTS_EMBEDDED=25/25` (`NON_EMBEDDED=0`), 1 субпиксельный `Overfull \hbox` (`0.1125 pt`).
  - Независимый `review-agent` (`477c5c1c`): все замечания устранены (`#86 lua-tikz3dtools`, `resolveAnchorOffset`/`anchorOffsetX`/`anchorOffsetY`, `\directlua` как `Class C` в CST, путь `apps/tikzarium-studio-tauri/tests/tikz-cst-patch-contract-v1.json`, `arrows` UI / `tip` патч, `(O)`/`(X)` в Примере `1.5a`, `tikz.spy.insert`, деление абзацев `<= 6` предложений, `TZP:O` / лимит `4096` на коллекцию, обратный апостроф `File \``).
  - Визуальная проверка обновлённых PNG (`p-02`, `03`, `04`, `11`, `29`, `35`, `38`): пройдена, временные каталоги `/ext/temp/*` на `shiny239` удалены.

## 3. Заметки по стендам (без секретов)

- **`shiny239`:** основной контур сборок, Rust/TS/Playwright QA и `XeLaTeX`-сборки PDF; staging `/ext/temp/<id>` с последующим удалением.
- **Win11 VPS `VM-15971F09-E44`:** доступ SSH через `ProxyJump shiny239`, рабочий каталог последнего прогона `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-24316c0\` (`C:` свободно `10.63 GB`), `MiKTeX 26.5` (`XeTeX 4.18`, `LuaHBTeX 1.25.7`), `Poppler 26.09.0`, `Asymptote 3.16`, `typst 0.15.1` + оффлайн `@preview/cetz:0.5.3`, `WebView2 159.0.4402.78`.
- **Запрещено трогать на `.151`:** реестр, UAC, `Machine PATH` / `User PATH`, глобальные настройки MiKTeX, фаервол, `C:\GitHubRunners`, сервисы `actions.runner.*`, `FlowBridge`, чужие процессы `Session 2`.

## 4. Честные границы квалификации

- **`120 DPI (125%)` / `192 DPI (200%)`:** `NOT_RUN / BLOCKED_BY_RDP_SCALING`.
- **Японский / CJK IME:** исключён из активных ворот `W3` решением владельца `2026-12-23`.
- **Физический Windows 10 Pro x64 `W3` и подпись `Authenticode`:** остаются в пост-`1.0` бэклоге.
- **`UML 2.5` / `BPMN 2.0`:** работают за флагом `UX-WS-01` со статусом `preview / HOSTED_GUI`.
- **`Ghostscript`:** fallback полностью удалён (только `Poppler`).
- **`shiny239` (Linux/Xvfb/Playwright):** не подменяет нативную приёмку Windows 11 WebView2/DWM.

## 5. Следующая конкретная задача (выбор владельца)

Ветка `develop` чиста и полностью зелёная. Ожидается решение владельца между двумя вариантами:
- **Вариант A — Подготовка релиза `v1.2.0`:** релизные заметки (`RELEASE_NOTES`), обновление версий в манифестах, финальная проверка CI / точного SHA, слияние `develop → main` и аннотированный тег `v1.2.0`.
- **Вариант B — Волна 3 (декомпозиция крупных UI-модулей):** плановое разбиение `App.tsx` (`285 kB`), `CanvasStage.tsx` (`216 kB`), `InspectorAndHelpPane.tsx` (`201 kB`) и `TexSourceEditor.tsx` (`131 kB`) без изменения поведения.
