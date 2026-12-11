# План выпуска TikZarium Scientific Studio v1.0.0 (актуализация от 2026-12-08)

Дата: **2026-12-08** (cutover **`v1.0.0`**: **2026-12-10**; патч-релиз **`v1.0.1`**: **2026-12-11**). Базовый срез плана: `main` `8948f9142698cda53df6938ca18fa8a5c95d5051` → релизный срез **`v1.0.0`** (`f3a5829abf9368dd99647dab1372369c02edef54`, статус: **`RELEASED`**) → патч-релиз **`v1.0.1`** (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`, статус: **`RELEASED`** для Windows 11 Pro x64 `96 DPI`; `120/192 DPI` и Win10 `W3` в пост-`1.0` бэклоге).

Этот документ — единый актуальный исполнительский план до стабильного релиза `v1.0.0`. Он заменяет устаревший план эпохи `egui` ([2026-11-11_SCI_1_0_EXECUTION.md](2026-11-11_SCI_1_0_EXECUTION.md)) и конкретизирует дорожную карту после завершения `T3-A` в [2026-11-17_TAURI_PRIMARY_MIGRATION_RU.md](2026-11-17_TAURI_PRIMARY_MIGRATION_RU.md). Исторические планы и отчёты сохраняются без удаления.

---

## 1. Утверждённые решения владельца (2026-12-08)

1. **Оболочка:** `apps/tikzarium-studio-tauri/` (**Tauri v2 + Rust**) поверх общих крейтов `tikzarium-core` и `tikzarium-extensions`. `egui` (`archive/egui-cp09-20261117`, `crates/tikzarium-app`) остаётся замороженным научным донором без новых GUI-прогонов.
2. **Объём (scope) стабильного `v1.0.0`:** полноценная **TikZ/PGFPlots Scientific Studio**:
   - Все UX-F01…F14 + производительность **G3** + 4 темы (`Light`/`Dark`/`Midnight`/`Paper`) + исправление дефектов `UI-01/02/03` + multi-document authority + новый Tauri Visual Guide.
   - Научное ядро **CP09** (6 прямых примитивов TikZ, `PGFPlots SC3/AT4`: `Axis`/`AddPlot`/`GroupPlot`/`Table`/`NativePlot`, `17 AT4` / `27 V2` операций, сохранённые `.dat`/`.csv` зависимости).
   - Полные корпуса **SCI142** (`142 = 100 AK + 42 Sarov`, `103` требования) и научный **AI88** с явными независимыми профилями `85 XeLaTeX` + `3 LuaLaTeX` (IDs `65/68/86`).
   - **Asymptote** и **Typst/CeTZ** (+ исследования Penrose) перенесены в **`v1.1.0`** (внутри `ST-SCI`, до `ST-UML`). Очередь последующих доменов `ST-UML → ST-BPMN → ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA` (строго последним) сохраняется.
3. **Основной контур сборки и тестирования — `shiny239` (Ubuntu 24.04 x86_64):**
   - Вся повседневная разработка, unit/contract-тесты, строгий Clippy, Rust/frontend-сборка, прогон `XeLaTeX`/`LuaLaTeX`, `SCI142`/`AI88` и Linux/Xvfb GUI-прогоны Tauri выполняются на `shiny239` под `ruser` строго в `/ext/ruser/sandbox/` (`CARGO_BUILD_JOBS <= 6`).
   - Целевой Rust toolchain обновляется с `1.91.0` до **latest stable** (на момент аудита `rustc 1.100.1`).
4. **Финальные ворота Windows 11 Pro x64 и снятие `Server 2025 W2b` (обновлено 2026-12-09):**
   - Обязательный **Windows Server 2025 `W2b`** исключён из выпускных ворот `v1.0.0` (исторические свидетельства сохраняются).
   - По решению владельца от **2026-12-09** базовыми настольными воротами перед `v1.0.0 GO` является **Windows 11 Pro x64** (`win11-cloud` / `VM-326272`, `build 22631`): `W0/W1` (exact-SHA release PE + portable ZIP + SHA-256 + реальный MiKTeX PDF/Arial/ToUnicode), `W3` (интерактивный Tauri/WebView2 GUI, реальный IME, `96/120/192 DPI`, Open→Edit→Undo→Save→Build→Export, см. [WIN11_W3_TESTER_BRIEF_RU.md](../docs/WIN11_W3_TESTER_BRIEF_RU.md)), `W4` (clean deploy/remove/rollback).
   - Физический интерактивный `W3` на **Windows 10 Pro x64** перенесён в пост-релизный бэклог (уже полученные на Win10 `build 19045` результаты `AuditPortable` и `W4DeployRollback` сохранены).
   - По решению владельца от **2026-12-10** квалификация нативных масштабов **Windows `120 DPI` (`125%`)** и **`192 DPI` (`200%`)** также перенесена в **пост-релизный бэклог** (ввиду блокировки смены масштаба в RDP на `VM-326272` и того, что Linux/Xvfb WebKitGTK на `shiny239` не заменяет WebView2/DWM). Эти режимы не заявляются как пройденные и явно указываются как неквалифицированные в `RELEASE_NOTES` / `KNOWN_ISSUES` `v1.0.0`. Пройденный на **`a878b3ac`** полный интерактивный прогон `W3` на **Windows 11 Pro x64 (`96 DPI`)** с `0` дефектами приложения принят в зачёт `W3` перед cutover `v1.0.0`.

---

## 2. Базовое окружение на `shiny239` (снимок на 2026-12-08)

Подробный отчёт и SHA-256 артефактов baseline-прогона: [2026-12-08_REPO_REVIEW_AND_SHINY239_AUDIT_RU.md](../insights/2026-12-08_REPO_REVIEW_AND_SHINY239_AUDIT_RU.md).

- **Уже развёрнуто в `/ext/ruser/sandbox/` (`env-tikzarium.sh`):**
  - `rustc 1.100.1`, `cargo 1.100.1`, `clippy 0.1.100`, `rustfmt 1.11.0-stable`
  - `node v22.23.5`, `npm 10.9.9`
  - `Python 3.13.13` + `Pillow 13.0.0`
  - Системные TeX Live 2023 (`xelatex`, `lualatex`, `kpsewhich`, `standalone`/`tikz`/`pgfplots`/`fontspec`/`unicode-math`), Poppler (`pdftoppm`, `pdffonts`, `pdftotext`, `pdfinfo`), `gs`, `xvfb-run`, `dbus-run-session`, `gcc`/`g++`/`cmake`/`make`.
- **Одноразовый admin runbook на `shiny239` (выполняется владельцем с правами `sudo` для разблокировки нативного Tauri GUI + Xvfb):**

```bash
sudo apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev \
  libssl-dev libxdo-dev patchelf openbox xdotool wmctrl x11-utils
```

- **Ежедневный регламент прогона на `shiny239` (для `ruser`):**
  1. Синхронизировать рабочее дерево без артефактов/кэшей в `/ext/ruser/sandbox/workspace/tikzarium/` с учётом `LF` для markdown-файлов с byte-sync тестами (`git archive` или нормализация EOL у `docs/*.md`, не трогая бинарные/corpus-фикстуры под `-text` в `.gitattributes`).
  2. Подключать `source /ext/ruser/sandbox/env-tikzarium.sh` (`RUSTUP_HOME`, `CARGO_HOME`, `CARGO_TARGET_DIR`, `NPM_CONFIG_CACHE` строго в `/ext`, `CARGO_BUILD_JOBS=4`).
  3. Сохранять логи в `/ext/ruser/sandbox/logs/<job_id>.log`, выходные артефакты и `manifest.sha256` в `/ext/ruser/sandbox/artifacts/<job_id>/`.

---

## 3. Дорожная карта вех до стабильного `v1.0.0`

Используемый словарь статусов: `PLANNED`, `QUEUED_BY_PRIORITY`, `IMPLEMENTED_NOT_VERIFIED`, `UNIT_EVENT`, `HOSTED_GUI`, `NATIVE_PLATFORM`, `INDEPENDENTLY_ACCEPTED`, `BLOCKED`, `NOT_RUN`.

### Веха M0 — Инфраструктура `shiny239` и перевод проекта на latest stable Rust
- **Статус:** **`DONE`** (`HOSTED_GUI` startup и полный прогон на `shiny239` под `rustc 1.100.1` выполнены 2026-12-08, `JOB_ID=tikzarium-m0-20261208-v2`, `FAILURES=0`).
- **Владение файлами:** `rust-toolchain.toml`, `.gitattributes`, `.github/workflows/tauri-primary.yml`, `.github/workflows/ci.yml`, `scripts/shiny239_qa.sh`.
- **Выполнено:**
  1. Установлены системные `apt`-пакеты WebKitGTK/GTK3/X11 на `shiny239` (`webkit2gtk-4.1 2.52.6`, `gtk+-3.0 3.24.41`, `openbox`, `xdotool`, `wmctrl`, `x11-utils`, `patchelf`).
  2. Обновлены `rust-toolchain.toml`, `.github/workflows/tauri-primary.yml` и `.github/workflows/ci.yml` на `1.100.1`; в `.gitattributes` закреплены `eol=lf` для `docs/INSIGHTS_AND_PLANS_RU.md`, `docs/REQUIREMENTS_AND_FE_LEDGER_RU.md` и `scripts/shiny239_qa.sh`.
  3. Проверены `cargo fmt --check`, `cargo test --locked` (`207` shared + `3` `src-tauri`) и строгий `cargo clippy --all-targets -- -D warnings` на `rustc 1.100.1` — `0` предупреждений.
  4. Добавлен и выполнен `scripts/shiny239_qa.sh`: `107/107` frontend PASS, полный `src-tauri` build (SHA-256 `88627222...`), Xvfb `qa_tauri_startup.py` (`1180×680`, PNG SHA-256 `89a87c14...`, `close_exit_code: 0`), `manifest.sha256` (`29/29 OK`). Визуальный просмотр PNG подтвердил актуальность `UI-01/02/03` для вехи M1.

### Веха M1 — Tauri Core, исправление UI-01..03 и сквозная вертикаль Save → Build → PDF → Export (`T3-B`)
- **Статус:** `DONE_ON_SHINY239` — **`M1-A` (`UI-01/02/03` + `T3-B1`) = `DONE`**, **`M1-B` (`T3-B2`) = `DONE`**, **`DoD E2E` = `DONE_ON_SHINY239`** ([отчёт M1–M3 closure](../insights/2026-12-08_M1_M2_M3_CLOSURE_AND_M4_PREP_RU.md), `tikzarium-m2c3c-20261208-v3`); нативная валидация под Win10 WebView2 входит в финальный **`M4` (`W3`)**.
- **Владение файлами:** `apps/tikzarium-studio-tauri/src-tauri/src/{session_store.rs,commands.rs,lib.rs}`, `apps/tikzarium-studio-tauri/src/{App.tsx,index.css}`, `src/domain/{nativeBuildGate.ts,tauriNativeBridge.ts}`, `scripts/{qa_tauri_ui_viewports.py,shiny239_qa.sh}`.
- **Работы:**
  1. **`M1-A` — `UI-01 / UI-02 / UI-03` и `T3-B1` (Multi-document session authority & Save round-trip): `DONE`**
     - `UI-01`: `formatBuildStatusBadge` выводит «Не собиралось» при `idle`/`PDF: Нет`; `ОК` только после реальной квитанции сборки (`UNIT_EVENT` + визуально проверено на `shiny239`).
     - `UI-02`: `color-scheme` + явные стили `<select>/<option>` во всех 4 темах (`Light`/`Paper`/`Dark`/`Midnight`); проверено в реальном WebKitGTK на `shiny239`.
     - `UI-03`: адаптивный перенос toolbar без наложений на `1180×680`, `1366×768` и `1024×640` (`qa_tauri_ui_viewports.py`, `FAILURES=0`). *(Замечание на M3: нижний statusbar редактора и поля X/Y Inspector в стресс-режиме `1024×640`.)*
     - `T3-B1`: `DocumentSessionStore` (`session_store.rs` + 8 unit-тестов), `HashMap` `fs_watchers` и `tz_close_document` в `commands.rs`, per-`docId` маршрутизация внешних изменений и round-trip защита в `App.tsx` и `tauriNativeBridge.ts`.
     - Подробности и отчёт независимого аудита: [2026-12-08_M1A_UI_AND_SESSION_AUTHORITY_RU.md](../insights/2026-12-08_M1A_UI_AND_SESSION_AUTHORITY_RU.md).
  2. **`M1-B` — `T3-B2` (Реальный Build, LuaLaTeX, зависимости и Cancel): `DONE`**
     - Профили **XeLaTeX** и **LuaLaTeX** через явный выбор движка (без silent fallback; `explicit_lualatex_discovery_and_invocation_never_falls_back_to_xelatex` + UI-селектор + `App.tsx`).
     - Передача рабочего каталога и `dependency closure` (`ProjectBuildBaseline`, `read_fls_recorder`, `source_path` верификация) с хешированием зависимостей; запрет ложного переиспользования stale-кэша.
     - Реальная отмена группы дочерних процессов (`process_group(0)` + `kill -s KILL -- -{pgid}`), `cancelling_active_compilation_kills_grandchild_process_group`, path-aware переход к файлу/строке, fail-closed `tz_export_pdf` + `canExportCurrentPdf` (`11` IPC команд).
- **Критерий приёмки (DoD) для закрытия всей M1:** ядро/IPC/тесты `T3-B1 + T3-B2` закрыты на `shiny239` (`17/17 PASS`, `WORKSPACE_CHECK_OK`, `14/14` `src-tauri` + `19/19` `runner_unix`); интерактивный E2E-сценарий в работающем WebKitGTK-окне переходит в совместный контрольный прогон с `M2-B`/`M3-B` на физическом/Xvfb GUI перед `M4`.

### Веха M2 — Перенос научного ядра CP09, PGFPlots SC3/AT4, SCI142 и научный AI88
- **Статус:** `DONE_ON_SHINY239_AND_WIN10_MIKTEX` — **`M2-A` = `DONE`**, **`M2-B` + `DoD E2E` = `DONE_ON_SHINY239`** ([отчёт M1–M3 closure](../insights/2026-12-08_M1_M2_M3_CLOSURE_AND_M4_PREP_RU.md)); на физическом **Win10 MiKTeX 26.5** (`--disable-installer`, [отчёт M4 Win10 MiKTeX](../insights/2026-12-08_M4_WIN10_MIKTEX_W1_AND_W3_KIT_RU.md)) после установки `Charis SIL` и пакетов `AI88` получено **`status: "PASS"`**: **`142/142` SCI142 PASS** (`0` потерянных реальных глифов), **`17/17` AT4 PASS**, **`LuaHBTeX 1.25.7` PASS**, **`23/23` библиотек + `36/37` `.sty` (`tikz-optics` установлен как `tikzlibraryoptics.code.tex`)**.
- **Владение файлами:** `crates/tikzarium-core/`, `crates/tikzarium-extensions/`, `apps/tikzarium-studio-tauri/src-tauri/src/`, `apps/tikzarium-studio-tauri/src/domain/`, `apps/tikzarium-studio-tauri/src/components/`.
- **Работы:**
  1. Инвентаризировать и извлечь чистые Rust-контракты из донора `archive/egui-cp09-20261117` в `tikzarium-core` / `tikzarium-extensions` без `egui`-зависимостей: 6 прямых инструментов TikZ, `Axis` / `AddPlot` / `GroupPlot` / `Table` / `NativePlot`, `PGFPlots SC3/AT4`, единый Undo/Redo, UTF-8↔UTF-16 span bridge, общий каталог F1/параметров.
  2. Подключить их к Tauri-редактору, Canvas и Inspector через явный IPC и единый `Apply` (без дублирования логики парсинга независимо в TS и Rust). Сохранять авторские формулы, compat, `.dat`/`.csv` и неизвестные макросы (`OPAQUE` — честно маркировать, не засчитывать за L4).
  3. Повторить эталонный `AT4` и `SV-040`, затем пооперационно перенести и подтвердить все `17 AT4` / `27 V2` операций в Tauri на `shiny239`.
  4. Прогнать полную приёмку корпусов на `shiny239`:
     - **SCI142:** `142` рисунка (`100 AK + 42 Sarov`), `103` требования (`L0–L4`, исходники, GUI-операции, XeLaTeX PDF, аудит шрифтов/формул/кириллицы, физико-математические инварианты).
     - **Научный AI88:** все научные сценарии по исходным ID и `S0–S4` с раздельными прогонами `85 XeLaTeX` и `3 LuaLaTeX` (`65/68/86`); ненаучные домены явно классифицировать как отложенные на пост-1.0 волны без понижения обязательств.
- **Критерий приёмки (DoD):** закрытая пооперационная матрица parity CP09, `SCI142` `142/103` ledger и ведомость научного `AI88` на `shiny239` с сохранёнными оригинальными PDF/PNG/логами и SHA-256.

### Веха M3 — Эргономика UX-F01…F14, производительность G3 и Tauri Visual Guide
- **Статус:** `DONE_ON_SHINY239 (WIN10_M4_OPEN)` — **`M3-A` = `DONE`**, **`M3-B` (`10k p95=20.862 ms`) = `DONE_ON_SHINY239`**, **`Suite D2 v2` (`8` PNG, чистый `Escape` и карточка `Tauri v2 + Rust`) + `Suite E v2` (`UX-F01…F14` `14/14 PASS`) = `DONE_ON_SHINY239`** ([отчёт M4 Win10/W3](../insights/2026-12-08_M4_WIN10_MIKTEX_W1_AND_W3_KIT_RU.md)); нативный замер typing input-to-frame и реальный IME на Win10 WebView2 закрываются в **`M4` (`W3`)**.
- **Владение файлами:** `apps/tikzarium-studio-tauri/src/`, `apps/tikzarium-studio-tauri/vite.config.ts`, `docs/`, `scripts/qa_tauri_*`.
- **Работы:**
  1. Закрыть все **UX-F01…F14**: подсветка синтаксиса TeX, физическая колонка номеров строк, сворачиваемая преамбула, Find/Replace, Go to line, размер шрифта 12–24, перенос строк (`Перенос`), сохранение caret/scroll/focus при смене вкладок, 6 прямых инструментов, компактный Inspector, контекстная русская F1, клавиатурная навигация (`1024×640` и панели Find/Palette подтверждены в Xvfb Visual Guide).
  2. **`M3-A` (`DONE`):** Убраны предупреждения Vite (`F12`): `__dirname` в `vite.config.ts` заменён на `import.meta.dirname`, настроен `codeSplitting` (`0` предупреждений Vite, макс. чанк `461.33 kB < 500 kB`).
  3. **Измерение G3** (`M3-B` замер `tikzarium-g3-m3b-20261208`: честный rolling-edit `10k` **`p50=11.2 ms`, `p95=20.862 ms` `within_unit_budget=true` <= `50 ms`**, cold `digest_p95=13.529 ms`; `100k` **`p95=138.957 ms`**, `peak_rss=396.164 MB`) → финальная проверка интерактивного ввода в **`M4`** на Win10 WebView2.
  4. Проверить адаптивность в 4 темах на `1920×1080`, `1366×768`, `1180×680` и стресс `1024×640`.
  5. Снять с работающего Tauri новый **Tauri Visual Guide** (Open → Edit → Apply → Undo → Build → current PDF → error → stale → Cancel → F1 → Save/reopen → Export) с точным SHA, ОС и исходными PNG; legacy `egui` Guide сохранить отдельно.
- **Критерий приёмки (DoD):** отчёты G3 (`p95 <= 50 ms`), UX-F01…F14 matrix и полный комплект Tauri Visual Guide на `shiny239` с верифицированными SHA.

### Веха M4 — Финальный Windows 11 Pro x64 Gate и выпуск `v1.0.0` / `v1.0.1` GO
- **Статус (`2026-12-11`):** **`DONE_RELEASED_V1_0_0_AND_V1_0_1`** — релиз **`v1.0.0`** (`f3a5829abf9368dd99647dab1372369c02edef54`, `2026-12-10`) и патч-релиз **`v1.0.1`** (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`, `2026-12-11`) выпущены на `main` и тегами `v1.0.0` / `v1.0.1`; пройдены `shiny239` (вкл. живой WebKit2GTK под `xvfb-run`), оба CI ([`48793878183`](https://github.com/i-shutov/tikzarium/actions/runs/48793878183), [`48793878141`](https://github.com/i-shutov/tikzarium/actions/runs/48793878141)) и нативный контур `Win11-Tauri-v1.0.1` (`PASS_W3_SELFTEST`, `PASS_M4_PREFLIGHT`, `AuditPortable`, `W4DeployRollback`, `XeLaTeX`/`LuaLaTeX`, MiKTeX `xelatex` на голом TikZ без `varwidth.sty`, ZIP SHA-256 `f426143319765bb46e2a1f960b4574e628db88d9b72d1e9d3090d7d68fd3fa94`); `120/192 DPI` и физический Win10 `W3` остаются в пост-`1.0` бэклоге (подробности в [отчёте 2026-12-09..12-11](../insights/2026-12-09_M4_WIN10_AND_WIN11_PORTABLE_QA_RU.md)).
- **Работы:**
  1. **Exact-SHA freeze:** зафиксировать кандидатный commit SHA; прогнать полный CI на `shiny239` и Windows GitHub Actions.
  2. **W0 / W1 (Windows x64 native build & TeX audit):** собрать release `tikzarium-studio-tauri.exe` и `tikzarium-cli.exe` на exact SHA, упаковать portable ZIP (`MANIFEST.sha256`, `PROVENANCE.json`, `README_RU.md`, политика `webviewInstallMode: skip`), подтвердить реальный MiKTeX XeLaTeX/LuaLaTeX PDF со встроенным шрифтом/ToUnicode и кириллицей.
  3. **W3 (Windows 11 Pro x64 GUI gate):** интерактивная приёмка Tauri/WebView2 на `Windows 11 Pro x64` (`win11-cloud` / `VM-326272`, `build 22631`) по заданию [WIN11_W3_TESTER_BRIEF_RU.md](../docs/WIN11_W3_TESTER_BRIEF_RU.md):
     - реальный ввод с клавиатуры и **IME composition**;
     - масштабы **100% / 125% / 200%** (`96 / 120 / 192 DPI`);
     - сквозной маршрут: Open → Edit → Undo → Save → Build → current PDF → F1 → Export → Reopen + 6 прямых инструментов;
     - оригинальные скриншоты, `.tex`, `.pdf`, логи MiKTeX и SHA-256 + `CollectEvidence`.
  4. **W4 (Deploy/Rollback & GO):** чистое развёртывание portable-сборки, проверка удаления и отката (`PASS_W4_DEPLOY_ROLLBACK` пройден для `27542349`); финализация `CHANGELOG.md` / release notes; подписание **GO** владельцем, повышение версии с `1.0.0-rc.1` на `1.0.0`, мерж `develop → main` и создание release-тега `v1.0.0`.

---

## 4. Очередь после `v1.0.0`

1. **Платформенный бэклог (`QUEUED_POST_1_0`):**
   - **Windows `120 DPI (125%)` и `192 DPI (200%)`:** интерактивная квалификация перенесена с `v1.0.0` в пост-релизный бэклог по решению владельца от `2026-12-10` (честно указано как неквалифицированное ограничение в [RELEASE_NOTES_1_0_0_RU.md](../docs/RELEASE_NOTES_1_0_0_RU.md) и [KNOWN_ISSUES_WINDOWS_1_0_RU.md](../docs/KNOWN_ISSUES_WINDOWS_1_0_RU.md)).
   - **Windows 10 Pro x64 (`build 19045`):** дозакрыть ручной интерактивный прогон `W3` (перенесён с `v1.0.0` в пост-релизный бэклог по решению владельца от `2026-12-09`; `AuditPortable` и `W4DeployRollback` уже пройдены, стенд подготовлен в `C:\Users\Ilya\Documents\TikZarium-QA\W3-Tauri-27542349`).
2. **`v1.1.0` (завершение расширенных профилей `ST-SCI`, до `ST-UML`):**
   - **Asymptote:** upstream-аудит версий/лицензий/вывода, профиль сборки, ME-L2/L3 научные операции, негативные тесты.
   - **Typst / CeTZ:** upstream-аудит, локальный `typst`, научные фигуры/формулы, ME-L2/L3.
   - **Penrose:** исследовательский кандидат ограниченных математических операций (включается только при утверждении операций и независимом QA).
3. **Дальнейшие домены строго в порядке владельца:** `ST-UML` → `ST-BPMN` → `ST-ENG` → `ST-CHEMBIO` → `ST-ANIM` → `ST-OTHER` → `ST-DATA` (строго последним).

---

## 5. Текущий чекпойнт и следующее немедленное действие (Next Executable Task)

- **Текущий чекпойнт (`2026-12-11`):**
  - Выпущены стабильный релиз **`v1.0.0`** (`f3a5829abf9368dd99647dab1372369c02edef54`, `2026-12-10`) и патч-релиз **`v1.0.1`** (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`, `2026-12-11`) — см. [RELEASE_NOTES_1_0_1_RU.md](../docs/RELEASE_NOTES_1_0_1_RU.md), [RELEASE_NOTES_1_0_0_RU.md](../docs/RELEASE_NOTES_1_0_0_RU.md), [KNOWN_ISSUES_WINDOWS_1_0_RU.md](../docs/KNOWN_ISSUES_WINDOWS_1_0_RU.md) и [CHANGELOG.md](../CHANGELOG.md).
  - Подтверждённый портативный ZIP `v1.0.1`: `Tikzarium-Studio-Tauri-1.0.1-windows-x86_64-portable.zip` (`SHA-256 f426143319765bb46e2a1f960b4574e628db88d9b72d1e9d3090d7d68fd3fa94`), CI `48793878183` + `48793878141` (`success`), `shiny239` (`123/123` + `28/28` + `4/4` + `14/14` UX + WebKit2GTK `xvfb-run`). Масштабы Windows `120/192 DPI` и физический Win10 `W3` по-прежнему не квалифицированы и остаются в пост-`1.0` бэклоге.
- **Следующая исполняемая задача:** на ветке `develop` открыть цикл **`v1.1.0`** в приоритете **`ST-SCI`**: выполнить первичную проверку (primary-source audit) и спроектировать вертикальный срез для профиля **Asymptote** (версии/лицензии, CLI-адаптер без скрытого fallback, политика доверия и реальная компиляция на `shiny239`), после ручной пользовательской проверки патч-релиза `v1.0.1` на Windows 11.
