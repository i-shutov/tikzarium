# Волна D: реальный `ARCH-API-01`, типизация IPC, единый каркас верстаков и типографика (2026-12-23)

- **Базовый коммит:** `caa3b7f` (выпуск `v1.1.0` на `main`, тег `v1.1.0`).
- **Область:** локальная ветка `develop` (без `git push` и без изменения `main`/`v1.1.0`).
- **Защищённые пути:** `crates/tikzarium-app/src/**`, `roadmap/**`, `docs/TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`, `docs/WINDOWS_1_0_RELEASE_CONTROL_RU.md` — не затронуты.

## 1. Что реализовано

### D1 — Реальный `ARCH-API-01` (CLI + `StudioControlEngine` + opt-in live bridge)
- **`crates/tikzarium-cli`** (`Cargo.lock` — только 3 ребра `serde`, `serde_json`, `sha2` для `tikzarium-cli`, сборка строго `--locked`):
  - `commands_ext.rs`: `doctor [--json]`, `build` (`.tex`/`.tikz` с явным `--engine xelatex|lualatex`, `.asy`, `.typ`, `.uml`/`.puml`/`.plantuml`, `.bpmn` → `.svg`/`.tex`/`.pdf`), `export` (`svg`/`png`, проверка `%PDF-`, лимит DPI `72..=600`), `scan`, `patch` (сохранение `CRLF`/незатронутых байтов, `Box<PatchJsonReport>` без `clippy::result_large_err`), `deps` (проверка `\input`/`\include`/`plot file` с symlink containment и отказом на `..`/абсолютные пути).
  - `control.rs`: ограниченный `1 MiB` stdio JSONL-сервер (`tikzarium-cli control`).
  - Сохранено точное сообщение `INVALID TIKZARIUM_XELATEX=... (no fallback to another PATH engine)` (`doctor_unix.rs` PASS).
- **`apps/tikzarium-studio-tauri/src/domain/studioMultiDomainOps.ts` + `studioControlApi.ts`**:
  - `34` мультидоменные операции (`98` всего: `64` v1/v2 + `34`), поддержка плоских и вложенных `params`.
  - Валидация allowlist для `toolset.set_custom`, `uml.add_relation` (`kind`), `bpmn.add_node` (`tag`, конечные `x`/`y`), `bpmn.move_node` (`width/height > 0`), fail-closed отказ `bpmn.export_svg` на `hasXxe` / error-диагностиках.
- **`apps/tikzarium-studio-tauri/src/domain/liveStudioAutomationBridge.ts`**:
  - Строго opt-in `window.__TIKZARIUM_STUDIO_API__` (`--devtools`/`TIKZARIUM_DEVTOOLS=1`, `?automation=1` или явный флаг).
  - Безопасная замена в `source.patch` через `indexOf`/`slice` (исключён разбор `$&`/`$$` в LaTeX-формулах), проверка UTF-8 байт (`TextEncoder`) и plain-object `params`.
- **`TAURI_V2_IPC_CATALOG` (`tauriNativeBridge.ts`)**: синхронизирован с `18` до всех **`22`** зарегистрированных `#[tauri::command]` из `src-tauri/src/lib.rs`.

### D2 — Типизированные IPC Request DTO и общий каркас верстаков
- В `apps/tikzarium-studio-tauri/src-tauri/src/commands/` добавлены `SaveDocumentRequest`, `ExportPublicationGraphicRequest`, `PlanScientificLiteralEditRequest`, `RenderFailureMeta` (`0` вхождений `too_many_arguments`).
- Все 4 вторичных верстака (`Asymptote`, `Typst / CeTZ`, `UML 2.5`, `BPMN 2.0`) переведены на общие `WorkbenchInlineShell` и `useWorkbenchShortcuts` (+ `useWorkbenchDocument`), каждый завёрнут в свой `<Suspense fallback={null}>` в `App.tsx`.
- В `UML` убраны дублирующиеся нижние статус-бары редактора и предпросмотра (единый `tz-status-bar`, как в `BPMN`, `Asymptote` и `Typst`).

### D0 — Системная чистка типографики и дизайна
- `index.css`: базовый sans-стек + `.tz-toolbar`, `.tz-subbar`, `.tz-btn`, `.tz-btn-primary`, `.tz-badge`, `.tz-status-bar`.
- `CanvasRulersAndGridSvg.tsx`: удалён хардкод `"JetBrains Mono, monospace"`, заменено на `var(--font-sans)` + `tabular-nums`.
- Поднято `320` микрошрифтов `< 11px` до `text-[11px]`; убран `font-mono` с кнопок, `<select>`, бейджей и статус-баров (включая дропдауны единиц/выбора/якорей/`from_node`/`to_node` в `InspectorAndHelpPane.tsx`).
- Укорочены длинные бейджи версий `Asymptote` и `Typst` (полная строка — в `title`), переведены оставшиеся английские кнопки и виды диаграмм UML (`Вписать`, `Классы`/`Последовательность`/…).

## 2. Проверка на `shiny239` и аудит скриншотов
- **Диск `shiny239`:** проведена чистка только артефактов TikZarium (`prune_cargo_target.py --keep 1` освободил `175.97 MiB`, `cargo-target/tikzarium` = **`2.4G`**; старые артефакты `Dec 8–20` удалены, остаток `29M`; 4 каталога `/ext/temp/tikzarium-*` удалены). Сторонние задачи (`29G` `20261223-read52-01a29d02` и зависшие `node summary-queue-api.test.mjs`) не затрагивались.
- **Фронтенд:** `npm run lint` (`tsc --noEmit` + `check_react_hooks_rules.mjs`) = **`0` ошибок / `0` нарушений** по `78` файлам; `npm test` = **`230/230 PASS`**; `npm run build` = **`0` предупреждений**, все чанки `< 500 kB`.
- **Rust CLI:** `cargo test --locked -p tikzarium-cli` = **`11/11` unit + `5/5` `doctor_unix.rs` PASS**; `cargo clippy --locked -p tikzarium-cli --all-targets -- -D warnings` = **`0` предупреждений**.
- **Playwright smoke (`1360×820`, 8 PNG):** `PLAYWRIGHT_SMOKE_PASS` (`liveApiPresent: True`, реальный цикл `source.set → wait → getSnapshot → authoring.undo → getSnapshot`, `changed: True, revDelta: 1, reverted: True`, `errors=0`, `domain_bar_after=0`, `SCROLL_CHECK_1/2: 200 → 0`).
- **Визуальный осмотр обновлённых PNG (`light-01-tex.png`, `light-03-asy.png`, `light-04-typst.png`, `light-05-uml.png`):** единые однострочные шапки и статус-бары во всех 5 режимах, чистый sans-хром без смешения с моноширинным шрифтом, отсутствие обрезаний.

## 3. Следующий шаг
**Волна E** (`feat(wave-e)`): нативная семантика TikZ в редакторе и на холсте — переменные `\pgfmathsetmacro`, именованные якоря и `positioning` (`right=of`, `|-`/`-|`), реляционные геометрические построения (`intersections`, `calc`, `angles`, `arc`) и автоподключение недостающих библиотек/пакетов.
