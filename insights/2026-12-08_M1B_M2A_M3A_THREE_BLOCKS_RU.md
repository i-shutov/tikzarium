# Отчёт по параллельной реализации и верификации трёх блоков (`M1-B`, `M2-A`, `M3-A`) на `shiny239`

**Дата:** 2026-12-08
**Базовый коммит (`HEAD`):** `8948f9142698cda53df6938ca18fa8a5c95d5051` (`1.0.0-rc.1`, рабочее дерево с незафиксированными изменениями).
**Итоговый статус `v1.0.0`:** **`NO-GO`** (выполнены `M0`, `M1-A`, `M1-B`, `M2-A`, `M3-A`; открыты `M2-B`, `M3-B` и обязательный физический gate **Windows 10 Pro x64 `M4`**; прогоны Linux/Xvfb/WebKitGTK на `shiny239` являются доказательством разработки и регрессии, но **не** квалификацией Windows 10).

---

## 1. Участники оркестрации (`/complex-tasks`, без неиспользованных агентов)

| Роль | Тип | Модель | Conversation ID | Область владения и итог |
| --- | --- | --- | --- | --- |
| Build Engine & T3-B2 Engineer | `self` | `inherit` (модель координатора) | `0b4e751a-46a8-4fd9-91fa-5f4ed6288200` | Явные профили `XeLaTeX`/`LuaLaTeX` без silent fallback, `ProjectBuildBaseline`, Unix process-group kill, компиляция с `source_path`, `tz_export_pdf` |
| Scientific Core & Corpus Engineer | `self` | `inherit` (модель координатора) | `aa670099-1d38-49ba-9444-0cbd356b8b38` | Чистый Rust-перенос `scientific_scan.rs` + `scientific_resources.rs` (без `egui`), 7 наборов `scientific_*`, `scripts/qa_shiny239_corpus.py` |
| Frontend Bundle, Export Guard & G3 Engineer | `self` | `flash` | `82e55861-7f96-4c36-ad5e-3b6926d89033` | `vite.config.ts` (`import.meta.dirname`, Rolldown `codeSplitting`), `sourcePatchEngine.ts`, `nativeBuildGate.ts`, `tauriNativeBridge.ts`, `PublicationAndHistoryModals.tsx`, правки `1024×640`, `scripts/qa_tauri_g3_bench.py` |
| Independent 3-Block Diff Auditor | `research` | `inherit` (модель координатора) | `3b7906ef-2f69-4819-b4b4-87f59eee5adf` | Read-only аудит безопасности, IPC-контрактов и замороженных инвариантов — выявил 1 критическое несовпадение IPC-ключа (`destinationPath` vs `path`) и 2 пограничных случая в `App.tsx`; все 3 устранены и перепроверены |

> Поверх работ субагентов основной агент-интегратор выполнил: сохранение обратной совместимости `TexEnvironment` для замороженного `crates/tikzarium-app`, восстановление 20 оригинальных AT4-файлов `roadmap/AI_TIKZ_SKILLS_2026-11-10/` из `archive/egui-cp09-20261117` (с `-text` в `.gitattributes`), правку `util-linux kill -s KILL -- -pgid`, интеграцию в [App.tsx](../apps/tikzarium-studio-tauri/src/App.tsx) и устранение замечаний аудита.

---

## 2. Что реализовано по трём блокам

### Блок 1 (`M1-B` / `T3-B2`): Явные движки, зависимости, отмена дерева и fail-closed PDF-экспорт
- **[crates/tikzarium-core/src/discovery.rs](../crates/tikzarium-core/src/discovery.rs):** добавлен `TexEngineKind` (`XeLaTeX` | `LuaLaTeX`), `inspect_tex_engine`, `discover_tex_engine`, методы `TexEnvironment::engine_executable` и `TexEnvironment::engine_version` без скрытого fallback. Четыре публичных поля `TexEnvironment` сохранены неизменными, чтобы замороженный [crates/tikzarium-app/](../crates/tikzarium-app/) собирался без правок.
- **[crates/tikzarium-core/src/dependencies.rs](../crates/tikzarium-core/src/dependencies.rs), [build.rs](../crates/tikzarium-core/src/build.rs), [lib.rs](../crates/tikzarium-core/src/lib.rs):** портирован `ProjectBuildBaseline` / `BuildInputVerification` / `read_fls_recorder` / `BuildOptions::project_root`; добавлен `BuildOptions::engine`; для Unix включены `process_group(0)` и `kill -s KILL -- -{pgid}` в `terminate_child` (проверено на Ubuntu 24.04 `util-linux kill`, где `kill -9 -pgid` без `--` оставлял внука живым).
- **[crates/tikzarium-core/tests/runner_unix.rs](../crates/tikzarium-core/tests/runner_unix.rs):** портированы 3 теста baseline и добавлены `cancelling_active_compilation_kills_grandchild_process_group` и `explicit_lualatex_discovery_and_invocation_never_falls_back_to_xelatex`.
- **[apps/tikzarium-studio-tauri/src-tauri/src/commands.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands.rs), [lib.rs](../apps/tikzarium-studio-tauri/src-tauri/src/lib.rs):** добавлена диагностика `lualatex` в `tz_doctor_environment`, компиляция сохранённого `.tex` с `project_root` и проверкой хешей зависимостей в `tz_render_pdf_underlay`, а также fail-closed команда `tz_export_pdf` / `export_pdf_bytes` (проверка 64-hex SHA-256, `%PDF-`, отказ на symlink/dir/readonly, атомарный `NamedTempFile::persist`) и 4 unit-теста.

### Блок 2 (`M2-A`): Чистое научное ядро CP09 и корпусной раннер `shiny239`
- **[crates/tikzarium-extensions/src/scientific_scan.rs](../crates/tikzarium-extensions/src/scientific_scan.rs), [scientific_resources.rs](../crates/tikzarium-extensions/src/scientific_resources.rs), [lib.rs](../crates/tikzarium-extensions/src/lib.rs):** портирован чистый Rust-сканер `Axis`/`AddPlot`/`GroupPlot`/`Table`/`NativePlot` и резолвер `.dat`/`.csv`-ресурсов из `archive/egui-cp09-20261117` при нуле `egui`-зависимостей и с сохранением `manual_anchors`.
- **Восстановление оригиналов AT4 и тесты:** из `archive/egui-cp09-20261117` восстановлены 20 файлов `roadmap/AI_TIKZ_SKILLS_2026-11-10/` (`-text` в [.gitattributes](../.gitattributes), SHA-256 `surface-gaussian.tex` = `19a9b97e...` и `parametric-helix.tex` = `f8b30197...` подтверждены); перенесены все 7 интеграционных тестовых наборов `scientific_142_axis_limits`, `scientific_142_lexical_coverage`, `scientific_142_option_comments`, `scientific_142_scan`, `scientific_142_style_literals`, `scientific_addplot3_literals`, `scientific_resources`.
- **[scripts/qa_shiny239_corpus.py](../scripts/qa_shiny239_corpus.py):** добавлен параллельный корпус-раннер с `XeLaTeX`, `LuaLaTeX`-smoke, классификацией недостающих пакетов, `pdffonts`/`pdfinfo`/`pdftotext` и генерацией `corpus-report.json` + `manifest.sha256`.

### Блок 3 (`M3-A`): Бандл Vite F12, контракты экспорта, интерфейс `1024×640` и G3-бенчмарк
- **[apps/tikzarium-studio-tauri/vite.config.ts](../apps/tikzarium-studio-tauri/vite.config.ts):** переход на `import.meta.dirname` и `build.rolldownOptions.output.codeSplitting.groups` устранил предупреждения Vite `__dirname` и чанков `> 500 kB`.
- **[apps/tikzarium-studio-tauri/src/domain/nativeBuildGate.ts](../apps/tikzarium-studio-tauri/src/domain/nativeBuildGate.ts), [tauriNativeBridge.ts](../apps/tikzarium-studio-tauri/src/domain/tauriNativeBridge.ts), [sourcePatchEngine.ts](../apps/tikzarium-studio-tauri/src/domain/sourcePatchEngine.ts):** добавлены типы `TexEngineId` и `BuildDiagnosticItem`, строгая проверка `result.engine === request.engine` в `assertAuthoritativePdf`, `canExportCurrentPdf`, IPC-мост `tz_export_pdf` (11-я команда в `TAURI_V2_IPC_CATALOG`) и unit-тесты.
- **[apps/tikzarium-studio-tauri/src/components/PublicationAndHistoryModals.tsx](../apps/tikzarium-studio-tauri/src/components/PublicationAndHistoryModals.tsx), [TexSourceEditor.tsx](../apps/tikzarium-studio-tauri/src/components/TexSourceEditor.tsx), [InspectorAndHelpPane.tsx](../apps/tikzarium-studio-tauri/src/components/InspectorAndHelpPane.tsx), [App.tsx](../apps/tikzarium-studio-tauri/src/App.tsx):** добавлена карточка «0. Авторитетный PDF (XeLaTeX / LuaLaTeX)» с блокировкой устаревшего экспорта, переключатель `XeLaTeX`/`LuaLaTeX` (с инвалидацией PDF и отменой активной сборки), path-aware диагностический переход к активному буферу и адаптация `1024×640` (перенос футера редактора и `min-w-0` числовых степперов Инспектора).
- **[scripts/qa_tauri_g3_bench.py](../scripts/qa_tauri_g3_bench.py):** добавлен воспроизводимый бенчмарк парсинга/редактирования `10k/1MiB` и `100k/10MiB` с маркировкой `UNIT_EVENT_LINUX_SHINY239_NOT_WIN10_G3`.

---

## 3. Проверенные результаты на `shiny239`

### Suite A v4 (`JOB_ID=tikzarium-3blk-20261208-v4`, после всех правок аудита)
- Каталог артефактов на `shiny239`: `/ext/ruser/sandbox/artifacts/tikzarium-3blk-20261208-v4/`
- **Итог:** `17/17` шагов `PASS` (`FAILURES=0`), `WORKSPACE_CHECK_OK`, **`36/36` `manifest.sha256` `OK`**.
- **Frontend:** `npm ci` `0`, `node --test` **`112/112` pass**, `tsc --noEmit` **`0` ошибок**, `vite build` за `553 ms` (**`0` предупреждений**, крупнейший чанк `domain-ledgers-YE3L7v6b.js` = **`461.33 kB` < `500 kB`**).
- **Shared Rust (`rustc 1.100.1`):** `cargo fmt --check` `0`, `cargo clippy --all-targets -- -D warnings` `0`, **`281` passed, `3` ignored, `0` failed** (`tikzarium-cli` 6 + 5; `tikzarium-core` 77 + 19 `runner_unix` + 2 + 8; `tikzarium-extensions` 43 + 68 + **53 passed / 2 ignored** по 7 наборам `scientific_*`).
- **Tauri Rust (`src-tauri`):** `cargo fmt --check` `0`, `cargo clippy --all-targets -- -D warnings` `0`, **`14/14` passed**, новый бинарник `tikzarium-studio-tauri` SHA-256 `bbc38e3496744d4a61022922c81251ae3d24bba9571a32b6404cef28f9ca2bd4`.
- **Xvfb WebKitGTK & CLI:** `tauri_xvfb_startup=0` (`startup-report.json`: `1180×680`, `close_exit_code=0`, PNG SHA-256 `764bce8f...`), `tauri_xvfb_viewports=0`, `cli_doctor=0` + `quickstart` / `cyrillic` / `fontspec-cyrillic-math` PDF/font audit `0`.
- **Визуальная проверка PNG (прогон `v3`, бинарник `66fcfe6f...`; CSS/вёрстка между `v3` и `v4` не менялись):**
  - `viewport-1024x640.original.png` (SHA-256 `24908aa453f750f74d943846c133a3d95d49a6c8896764e8da982583429994f2`): панель инструментов с селектором `XeLaTeX`, перенесённый statusbar редактора и степперы Инспектора помещаются без обрезания и наложений.
  - `viewport-1180x680.original.png` (SHA-256 `22f7eae83680cdd9da3b2023f5ddfce00553638af208962e236b6efb8dba0296`): полная читаемость всех вкладок и панелей.

### Suite B — Корпус `SCI142` и `LuaLaTeX` (`/ext/ruser/sandbox/artifacts/tikzarium-corpus-20261208/`)
- **`manifest.sha256`:** `corpus-report.json: OK`.
- **XeLaTeX (`XeTeX 3.141592653-2.6-0.999995 (TeX Live 2023/Debian)`, `--jobs 4`):** **`142/142` PASS** (`100 AK + 42 Sarov`), `2` задокументированных включаемых файла `AK/F6_4/optics-common.tex` и `AK/F6_5/optics-common.tex` корректно пропущены как несамостоятельные.
- **`FAIL_MISSING_PKG=0`, `FAIL_TEX=0`, `FAIL_PDF_AUDIT=0`, `TIMEOUT=0`**, суммарное время по фикстурам `270.97 s` (макс. `5.09 s`), **`100%` PDF со встроенными шрифтами (`pdffonts`)**.
- **Зафиксировано для `M2-B`:** `13` фикстур Sarov (`SR-SV-003`, `006`, `007`, `009`, `010`, `024`, `025`, `027`, `028`, `029`, `030`, `035`, `038`) выводят в TeX-лог предупреждения `Missing character ... in font nullfont!`, подлежащие проверке в ходе научного аудита шрифтов/формул в `M2-B`.
- **`lualatex_smoke` (`LuaHBTeX, Version 1.17.0 (TeX Live 2023/Debian)`):** **`PASS`** (`13.02 s`, `3444 B`, `1` страница, встроенный шрифт, `8` символов текста, `nullfont_warnings=0`).

### Suite C — Базовый бенчмарк `G3` (`/ext/ruser/sandbox/artifacts/tikzarium-g3-20261208/`)
- **Маркировка:** `UNIT_EVENT_LINUX_SHINY239_NOT_WIN10_G3` (`manifest.sha256` — `3/3 OK`).
- **`10k` (`10 006` строк, `1.2018 MiB`, 50 итераций):** `min=130.374 ms`, `p50=137.021 ms`, **`p95=148.155 ms` (`within_unit_budget: false` при цели `<= 50 ms`)**, `rss=171.652 MB`.
- **`100k` (`100 006` строк, `12.0164 MiB`, 20 итераций):** `min=1361.558 ms`, `p50=1383.903 ms`, `p95=1440.971 ms`, `peak_rss=266.473 MB`.
- **Инженерный вывод:** синхронный полный перепарсинг `parseTikzScene` + `applySingleSourceEdit` на каждом нажатии клавиши не укладывается в бюджет `50 ms`; для `M3-B` требуется инкрементальный парсинг / debounce / Rust-вынос.

---

## 4. Исправления по итогам независимого аудита и контроль границ

1. **Критический IPC-дефект (`tz_export_pdf`):** [tauriNativeBridge.ts](../apps/tikzarium-studio-tauri/src/domain/tauriNativeBridge.ts) передавал ключ `path` вместо `destinationPath` (требуемого командой `tz_export_pdf(..., destination_path: String, ...)` в Tauri v2). Исправлено на `destinationPath` и закреплено в [tauriNativeBridge.test.ts](../apps/tikzarium-studio-tauri/src/domain/tauriNativeBridge.test.ts).
2. **Пограничные случаи в [App.tsx](../apps/tikzarium-studio-tauri/src/App.tsx):**
   - переключение движка `XeLaTeX`/`LuaLaTeX` во время активной сборки теперь отменяет фоновый процесс через `tauriCancelActiveBuild()` и сбрасывает индикатор загрузки;
   - диагностический переход к строке нормализует слеши и не перепрыгивает в активный буфер при ошибке в одноимённом подкаталоге `./sub/main.tex` или внешнем `./figure.tex` (если открыт другой сохранённый файл);
   - модальный экспорт дополнительно проверяет `pdfUnderlayResponse?.engine === texEngine`.
3. **Замороженные ограничения:** не изменялись `Cargo.lock`, `apps/tikzarium-studio-tauri/src-tauri/Cargo.lock`, `apps/tikzarium-studio-tauri/package-lock.json`, [crates/tikzarium-app/src/](../crates/tikzarium-app/src/) и версия `1.0.0-rc.1`.

---

## 5. Следующие шаги
1. **`M2-B`:** подключить Rust-сканер `scientific_scan`/`scientific_resources` к Tauri IPC + Canvas/Inspector (`AT4`/`SV-040`, `17 AT4` / `27 V2`, разбор `13` Sarov `nullfont`-предупреждений и научный `AI88` `85 XeLaTeX + 3 LuaLaTeX`).
2. **`M3-B`:** инкрементальный парсинг `10k` до `p95 <= 50 ms` + проверка интерактивного ввода в WebKitGTK/Tauri и снятие Tauri Visual Guide.
3. **`M4`:** перенос финального кандидата на физический **Windows 10 Pro x64** (`W0/W1/W3` IME + `96/120/192 DPI` + `W4`) перед любым `v1.0.0 GO`.
