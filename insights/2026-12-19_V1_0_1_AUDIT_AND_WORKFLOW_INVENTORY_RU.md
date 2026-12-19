# Аудит продукта, ревью `v1.0.1` и инвентаризация `.github/workflows` (`2026-12-19`)

**Дата:** `2026-12-19` · **Базовый `HEAD` перед правками:** `develop` `552bbd705cf994702a87706ebe5109f6b07eceb1` (`main` / тег `v1.0.1` = `66b80eaf34a0c5a79b8153583e37a301d2bccf14`, тег `v1.0.0` = `f3a5829abf9368dd99647dab1372369c02edef54`).  
**Рабочая ветка:** `feat/v1.1.0-kickoff-and-hygiene` (ответвлена от `develop` `552bbd7`).

---

## 1. Выводы аудита состояния продукта

1. **Версии и манифесты (`1.0.1`):** синхронизированы в `Cargo.toml`, `apps/tikzarium-studio-tauri/package.json`, `src-tauri/Cargo.toml`, `tauri.conf.json`, `scripts/package_tauri_windows_portable.py`, `tauri-primary.yml`, `tauri-win11-runner-build.yml`. Расхождение MSRV (`src-tauri/Cargo.toml`: `rust-version = "1.91"` против `rust-toolchain.toml`: `1.100.1`) отмечено как минорное.
2. **Локальный EOL-дрейф (устранён на этой машине):** `docs/INSIGHTS_AND_PLANS_RU.md` и `docs/REQUIREMENTS_AND_FE_LEDGER_RU.md` имели `i/lf w/crlf attr/text eol=lf`, из-за чего падали 2/123 `npm test` (`packageCanvasSemantics.test.ts:275`, `requirementsLedger.test.ts:84`). Восстановлены из индекса в `LF`.
3. **Устаревшие статусы документации (обновлены в этой ветке):** `AGENTS.md` (оставалась запись `Version remains 1.0.0-rc.1`), `docs/KNOWN_ISSUES_WINDOWS_1_0_RU.md` (только `v1.0.0`), `docs/ROADMAP.md` (срез `2026-12-08`), `README.md` (маркировка исторического хвоста `egui`).
4. **Недостающая ручная проверка `v1.0.1`:** подготовлен [WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md](../docs/WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md) для владельца / Win11 VM (прямого канала к Win11 VM в текущей сессии нет; `shiny239` Linux/Xvfb **не** заменяет Windows 11 WebView2 `W3`).
5. **Пост-`1.0` бэклог (без ложного `PASS`):** Windows `120 DPI (125%)` и `192 DPI (200%)`, физический Windows 10 Pro x64 `W3`, подпись кода Authenticode, нативные релизы Linux/macOS, очистка легаси-текстов прототипа (`server.ts`, `Ghostscript 9.55`, `POST /api/...`) в `requirementsLedger.ts` / `insightsAndPlans.ts` и декомпозиция крупных файлов (`App.tsx` `5 827` строк, `CanvasStage.tsx` `4 461`, `InspectorAndHelpPane.tsx` `3 525`).
6. **Старт `v1.1.0` (`ST-SCI`):** проведён живой primary-source аудит **Asymptote 2.87** на `shiny239` ([V1_1_0_ASYMPTOTE_PRIMARY_AUDIT_RU.md](../docs/V1_1_0_ASYMPTOTE_PRIMARY_AUDIT_RU.md)); `Typst` на `shiny239` отсутствует (`NO_TYPST`). Исходящий `search_web` недоступен (`UNVERIFIED_OFFLINE`).
7. **GitHub CLI:** `gh` не авторизован (`gh auth login`), поэтому живой статус GitHub Actions/PR/Releases из текущей сессии не запрашивался.

---

## 2. Инвентаризация `.github/workflows/*.yml` (25 файлов, read-only)

*(Ни один workflow не удалён — архивирование требует явного решения владельца.)*

| Файл | Назначение / класс | Триггеры (кратко) | Устаревшие версии / SHA | Рекомендация |
| :--- | :--- | :--- | :--- | :--- |
| `tauri-primary.yml` | `ACTIVE_TAURI` | `push`/`PR` (`main`, `develop`, Tauri/core/extensions), `dispatch`, `call` | Rust `1.100.1`, `--version 1.0.1` | Оставить |
| `tauri-win11-runner-build.yml` | `ACTIVE_TAURI` | `workflow_dispatch` (`win11-tikzarium`) | `--version 1.0.1` | Оставить |
| `ci.yml` | `ACTIVE_SHARED` | `push`/`PR` (`main`, `develop`, `feat/**`), `dispatch` | Rust `1.100.1`; также собирает legacy `egui` | Оставить |
| `qa-matrix.yml` | `ACTIVE_SHARED` | `push` (`main`), `PR` (`main`, `feat/w01-*`), `dispatch` | Rust **`1.91.0`**, старая ветка `feat/w01-xelatex-egui-core` | Обновить Rust до `1.100.1` |
| `qa-miktex-windows.yml` | `ACTIVE_SHARED` | `push`/`PR` (`main`), `dispatch` | Rust **`1.91.0`** | Обновить Rust до `1.100.1` |
| `qa-w3-original-evidence.yml` | `ACTIVE_SHARED` | `push`/`PR` (`main`), `dispatch` | Python `3.13` | Оставить |
| `scientific-142-corpus.yml` | `ACTIVE_SHARED` | `push`/`PR` (all), `dispatch` | Python `3.13` | Оставить |
| `maintenance-win-toolchain.yml` | `WINDOWS_MAINTENANCE` | `PR`/push (`main`), `dispatch` (`tikzarium-winserver`) | нет | Оставить или архивировать (по владельцу) |
| `qa-selfhosted-winserver.yml` | `WINDOWS_MAINTENANCE` | `workflow_run` (`ci.yml` на `main`), `dispatch` | legacy `tikzarium-app.exe` | Решить вопрос архивирования (по владельцу) |
| `qa-w2b-readonly-wts.yml` | `WINDOWS_MAINTENANCE` | **`schedule` (`3,33 * * * *`)**, `dispatch` (`main`) | Server 2025 `W2b` снят с gate `v1.0.0` | **Приоритетный кандидат в архив** (крон каждые 30 мин) |
| `windows-owner-admin-acceptance.yml` | `WINDOWS_MAINTENANCE` | `PR`/`push` (`main`), `workflow_run` | Rust **`1.91.0`** | Обновить Rust или архивировать (по владельцу) |
| `windows10-bootstrap-syntax.yml` | `WINDOWS_MAINTENANCE` | `PR`/push (`main`), `dispatch` | pinned `rustup 1.29.3`, `7zr 26.05`, `mesa3d 26.2.6` | Оставить |
| `b42-studio-x11.yml` | `LEGACY_EGUI` | `PR` (`main`), `dispatch` | Rust **`1.91.0`** | Кандидат в архив (`egui` заморожен) |
| `i61-b42-studio-x11.yml` | `LEGACY_EGUI` | `push`/`PR` (`main`), `dispatch` | Rust **`1.91.0`**, pinned `5ea9f8ce...` | Кандидат в архив |
| `n1-authoring.yml` | `LEGACY_EGUI` | `push`/`PR` (`main`), `dispatch` | Rust **`1.91.0`** | Кандидат в архив |
| `n5-linux-portable.yml` | `LEGACY_EGUI` | `push`/`PR` (`main`), `dispatch` | Rust **`1.91.0`**, жёсткий **`1.0.0-rc.1`** | Кандидат в архив (ссылка в историч. `README.md`) |
| `qa-hosted-windows-native-gui.yml` | `LEGACY_EGUI` | `PR` (`main`), `dispatch` | Rust **`1.91.0`** | Кандидат в архив |
| `codex-ux2-worker-parser.yml` | `HISTORICAL_PR_GATE` | `push`/`PR` (all), `dispatch` | нет | Кандидат в архив |
| `figure-font-proof.yml` | `HISTORICAL_PR_GATE` | `push`/`PR` (`feat/fontspec-*`, `feat/b02-*`, `main`) | нет | Кандидат в архив |
| `i46-b34-dirty-open-x11.yml` | `HISTORICAL_PR_GATE` | старые ветки `b32..qa/i60`, `dispatch` | Rust **`1.91.0`**, старый tree SHA `d290bdad...` | Кандидат в архив |
| `i53-b38-live-libraries.yml` | `HISTORICAL_PR_GATE` | старые ветки `b38..qa/i60`, `dispatch` | Rust **`1.91.0`**, `d290bdad...` | Кандидат в архив |
| `i57-n2-four-live-x11.yml` | `HISTORICAL_PR_GATE` | старые ветки `b40..qa/i60`, `dispatch` | Rust **`1.91.0`**, `d290bdad...` | Кандидат в архив |
| `i60-b41-pinned-apply-live-x11.yml` | `HISTORICAL_PR_GATE` | старые ветки `b41/qa/i60`, `dispatch` | Rust **`1.91.0`**, `d290bdad...` | Кандидат в архив |
| `n1-desktop-smoke.yml` | `HISTORICAL_PR_GATE` | старые ветки `b27..qa/i60`, `dispatch` | Rust **`1.91.0`**, `d290bdad...` | Кандидат в архив |
| `tauri-migration-bootstrap.yml` | `HISTORICAL_PR_GATE` | `push` (`integration/tauri-primary-20261117`), `dispatch` | Rust **`1.91.0`**, archive refs | Кандидат в архив |

*Итого: `2` `ACTIVE_TAURI`, `5` `ACTIVE_SHARED`, `5` `WINDOWS_MAINTENANCE`, `5` `LEGACY_EGUI`, `8` `HISTORICAL_PR_GATE`; **13** файлов всё ещё указывают старый Rust `1.91.0`, а `qa-w2b-readonly-wts.yml` запускается по крону каждые 30 минут.*

---

## 3. Проведённые раунды независимого `review-agent`, исправления и верификация на `shiny239`

### Ветка и коммиты (без push и без изменений `main`/`v1.0.1`)
- База: `develop` `552bbd705cf994702a87706ebe5109f6b07eceb1` → ветка **`feat/v1.1.0-kickoff-and-hygiene`**.
- `0569bb7483e1d720608f1a6c98717612d6e0dc4a`: устранение дефектов ревью `v1.0.1` (`20f65ac` + `66b80ea`), актуализация документации (`AGENTS.md`, `ROADMAP.md`, `KNOWN_ISSUES_WINDOWS_1_0_RU.md`, `README.md`), создание `WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md` и `V1_1_0_ASYMPTOTE_PRIMARY_AUDIT_RU.md`, реализация `crates/tikzarium-core/src/asymptote.rs` и IPC-среза `tz_render_asymptote`.
- `2139183a8607ce903ede6bfd0dd0230aafaf67cf`: устранение всех замечаний `P1`–`P3` второго независимого `review-agent` (`diag_targets_wrapper` для `./figure.tex`, размещение `\usepackage` до `\begin{document}` в голых сниппетах, глубина `[`/`]` и экранированные `\{`/`\}`, исключение `\input` из преамбулы, `fs::write`/`error_ru` при сбое растеризации Asymptote, защита от пустого `parent()`, повторная проверка отмены/таймаута перед `spawn`, `taskkill /PID /T /F` на Windows, статус `UNVERIFIED` при провале `--version`, `engine: "asymptote"`).
- `18599508cb3f82bbf9be590db6feecaf0e189c39`: `rustfmt`, Clippy `1.100` (`is_multiple_of(2)`, `assert!`) и точный тестовый сдвиг `injected_begin_line + 2/+3`.

### Закрытые дефекты `v1.0.1` (ревью 1: `0385d6c0-8c25-4fab-a007-670bfbb47649`)
- **`[P0]`** `commands.rs`: временный `work_dir/figure.tex` для dirty/обёрнутых сохранённых `.tex` переведён на `project_root: None` (контейнмент `build.rs:190` сохранён).
- **`[P1]`** `TexSourceEditor.tsx` + `App.tsx`: устранено обрезание меню `Код ▾` в `compactDock`.
- **`[P1]`** `packageCanvasSemantics.ts`: пооперационное разделение команд на одной строке (`translate`, `patch`, `delete`, `buildFigureStructureTree`) и замена подписей со вложенными `{}`/`\chemfig{...}`.
- **`[P1]`** `commands.rs`: переработан `prepare_compile_source` (игнор `%`-комментариев, корректная вставка `\begin{document}` после преамбулы, дедупликация `\usepackage`, библиотеки `fit`/`backgrounds`/`intersections`/`shapes.geometric`/`angles`/`quotes`/`polaraxis`/`groupplot`, `fontspec` только для не-ASCII вне комментариев, `Helvetica` на macOS).
- **`[P2]`** `TexSourceEditor.tsx` + `App.tsx`: убран двойной toggle `Alt+Z` (`stopPropagation` + `defaultPrevented`); в `syncPaneWrapGeometry` разделены чтения/записи и пропущен `querySelectorAll` при `!softWrap`.
- **`[P2]`** `commands.rs`: точное сопоставление с путём временного `figure.tex` и тег `[временная обвязка]` для строк `1..=offset`.
- **`[P3]`** `TexSourceEditor.tsx`, `packageCanvasSemantics.ts`, `tikzEngine.ts`, `workspaceAndEngineeringStageBundle.ts`: `scrollbarW` в deps `useLayoutEffect`, `isBodyTabActive`, переход с `preamble` на `\begin{document}`/`\end{document}`, `%`-комментарии и пустые каналы `RGB` в `parseDefinedColors`, `%`-комментарии в `hasDocumentClass`, перенос строки в `rejoinInnerFigureBody`.

### Результаты финального прогона на `shiny239` (`18599508cb3f82bbf9be590db6feecaf0e189c39`)
- **Job ID:** `tikzarium-v110-1859950-20261219` (`/ext/ruser/sandbox/artifacts/tikzarium-v110-1859950-20261219/`, `manifest.sha256`: **`36/36 OK`**).
- **Итог `scripts/shiny239_qa.sh` (`TIKZARIUM_REQUIRE_REAL_ASY=1`, `TIKZARIUM_REQUIRE_REAL_TEX=1`):** **`17/17` шагов `= 0`, `FAILURES=0`**:
  - `frontend`: `npm ci=0`, `npm test` **`128/128 PASS`**, `tsc --noEmit=0`, `vite build=0` (`1.06s`, макс. чанк `domain-ledgers-CA9LqI44.js` `462.39 kB < 500 kB`).
  - `rust_shared`: `fmt=0`, `clippy -D warnings=0`, `test` **`286 passed, 0 failed, 3 ignored`** (вкл. **`real_asymptote_safe_mode_pdf_and_diagnostics_when_present`** на `Asymptote 2.87`).
  - `tauri_rust`: `fmt=0`, `clippy -D warnings=0`, `test` **`30 passed` unit/IPC + `4 passed` E2E (`0 failed`)**, `build=0` (`SHA-256 b6c7674b49302cc2d4c5e85fc0c593fdc4da890b2ca091da19379af5013e846e`).
  - `Xvfb` (`WebKit2GTK`): `startup=0`, `viewports=0` (`1180×680`, `1366×768`, `1024×640`).
  - `CLI`: `doctor=0`, `quickstart.pdf` (`3 703` Б), `cyrillic.pdf` (`10 612` Б, кириллица `Точка` / `Кириллица`), `fontspec-cyrillic-math.pdf` (`20 894` Б).
- **`package_tauri_windows_portable.py --self-test`:** `SELF_TEST_PASS` (5 tamper-проверок).
- **`qa_ux_f01_f14_audit.py`:** `14/14 PASS` (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).
- **Примечание по SSH:** ранее в `pwsh` вызовы `ssh` без `-T -n` зависали после первого вывода; с `-T -n` и таймаутами Python `subprocess` все прогоны выполнялись штатно (~2 мин).

### Остаётся открытым (честные ограничения, не заявляются как PASS)
1. Ручная проверка **`v1.0.1` + фикс `P0`** на **Windows 11 Pro x64 (`96 DPI`)** по [WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md](../docs/WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md) (рекомендуется выпустить патч **`v1.0.2`** после проверки на Windows 11, т.к. в опубликованном `v1.0.1` присутствует `P0` `InvalidProjectRoot` на dirty/wrapped сохранённых `.tex`).
2. `Windows 120/192 DPI`, физический `Win10 W3`, подпись кода `Authenticode`, нативные релизы Linux/macOS.
3. `v1.1.0`: запуск `asy.exe` на Windows 11 (вкл. проверку MiKTeX `--disable-installer` / `shell_escape`), расследование 3D `import three;` под `-noglobalread`, UI-переключатель `.asy`, установка и аудит `Typst / CeTZ` (`NO_TYPST`).
4. Архивирование устаревших `.github/workflows/*.yml` и обновление Rust `1.91.0 → 1.100.1` в 13 файлах (по решению владельца).
