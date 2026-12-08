# Ревизия репозитория, аудит `shiny239` и живой baseline smoke (2026-12-08)

Дата: **2026-12-08**. Проверенный `HEAD` репозитория: `8948f9142698cda53df6938ca18fa8a5c95d5051` (`main`).

Этот документ фиксирует фактические результаты ревизии кода/документации и живого развёртывания базового тестового контура на сервере `shiny239`. Исторические записи в других `insights/` не изменяются.

---

## 1. Итоги ревью кода и документации

### 1.1. Состояние кода (`HEAD` `8948f914`)
- **Основная оболочка (`Tauri v2 + Rust`):** [apps/tikzarium-studio-tauri](../apps/tikzarium-studio-tauri/package.json), версия в манифестах остаётся `1.0.0-rc.1`, `rust-toolchain.toml` по-прежнему закрепляет `1.91.0`.
- **Закрытый объём (`T3-A` на `cfe4715b`):** подтверждены source-patch контракты UTF-8/UTF-16/CRLF, полный SHA-256 `sourceDigest`, честный idle/absent-старт без таймерной имитации Build, удаление автоустановки WebView2 (`webviewInstallMode: skip`) и Google Fonts, а также факт старта Linux/X11 окна (`HOSTED_GUI` startup only).
- **Подтверждённые пробелы в коде до стабильного `v1.0.0`:**
  1. **Открытые UI-дефекты (`UI-01`, `UI-02`, `UI-03`):** из [ревью артефактов T3-A](2026-11-17_TAURI_FOUNDATION_ARTIFACT_REVIEW_RU.md) — надпись «Сборка: OK» при «PDF: Нет» (`UI-01`), нечитаемый контраст `<select>` в WebKitGTK (`UI-02`), перекрытия верхней панели на `1180×680` (`UI-03`), а также предупреждения Vite (`__dirname` в `vite.config.ts` и JS chunk `1,571.51 kB > 500 kB`).
  2. **T3-B1 / Multi-document authority:** в [commands.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands.rs) состояние сессии хранит один `active_document: Option<Document>` и один `fs_watcher`; нет multi-document таблицы с ревизиями, baseline внешнего файла, блокировки гонок Save As / переключения вкладок и сквозной верификации round-trip в реальном Tauri IPC.
  3. **T3-B2 / Build & Dependencies:** `tz_render_pdf_underlay` пишет один файл `figure.tex` во временный каталог без разрешения относительных `.dat`/`.csv`/включений (`dependency closure`), отсутствует отдельный профиль `LuaLaTeX` (нужен для `AI88` кейсов `65/68/86`), нет отложенной проверки отмены дерева дочерних процессов в реальном Tauri IPC и stale-export guard.
  4. **Научное ядро CP09:** не перенесены в Tauri без egui-зависимостей `Axis`/`AddPlot`/`GroupPlot`/`Table`/`NativePlot`, `PGFPlots SC3/AT4` (`17 AT4` / `27 V2` операций), не выполнена приёмка `SCI142` (`142 = 100 AK + 42 Sarov`, `103` требования) и научного `AI88` (`85 XeLaTeX + 3 LuaLaTeX`).
  5. **UX-F01…F14, G3 и Guide:** не измерены `p95 input-to-frame <= 50 ms` (`10k строк / 1 MiB`) и `stress 100k / 10 MiB` на нативном Tauri/WebView; нет нового Tauri-only Visual Guide.

### 1.2. Рассинхрон документации на момент ревью
- Документы от 11.11.2026 ([RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md](../docs/RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md), [RESUME.md](../docs/RESUME.md), [WINDOWS_1_0_RELEASE_CONTROL_RU.md](../docs/WINDOWS_1_0_RELEASE_CONTROL_RU.md), [2026-11-11_SCI_1_0_EXECUTION.md](../plans/2026-11-11_SCI_1_0_EXECUTION.md)) отставали от решения 17.11.2026 о переходе на Tauri: ссылались на `egui`, старые PR `#169–#172`, `Server 2025 W2b` и включали `Asymptote` + `Typst/CeTZ` в `v1.0.0`.
- По решению владельца от **2026-12-08**: основной контур разработки и тестирования переносится на `shiny239`, цель `v1.0.0` — полноценная **TikZ/PGFPlots Scientific Studio** на Tauri (`Asymptote` и `Typst/CeTZ` вынесены в `v1.1.0`), обязательный `Server 2025 W2b` снят с выпускных ворот `v1.0.0`, на финале остаётся чистый физический `Windows 10 Pro x64` gate (`W0/W1/W3/W4`), целевой Rust — **latest stable**.

---

## 2. Аудит сервера `shiny239` и развёрнутое user-space окружение

- **Хост:** `shiny` (`10.0.1.239`), Ubuntu `24.04` (`Linux 7.0.0-38-generic x86_64`), `8` vCPU, `~15 GiB` RAM, `/ext` свободно `173 GiB`, пользователь `ruser`.
- **Системно уже установлено:**
  - TeX Live 2023/Debian (`XeTeX 3.141592653-2.6-0.999995`), `lualatex`, `asy`, `kpsewhich`. Проверены все базовые пакеты (`standalone.cls`, `tikz.sty`, `pgfplots.sty`, `fontspec.sty`, `unicode-math.sty`, `circuitikz.sty`, `chemfig.sty` — все `PRESENT`).
  - Poppler & PDF/graphics: `pdftoppm`, `pdffonts`, `pdftotext`, `pdfinfo`, `gs`.
  - Компиляция и headless X11: `gcc`, `g++`, `cc`, `cmake`, `make`, `pkg-config`, `xvfb-run`, `dbus-run-session`, `python3`, `uv`.
- **Развёрнуто в user-space строго внутри `/ext/ruser/sandbox/` (записи в `$HOME/.cargo` / `.rustup` / `.npm` отсутствуют — `HOME_CLEAN_OK`):**
  - **Rust (latest stable):** `rustc 1.100.1 (20ddd0171 2026-11-25)`, `cargo 1.100.1 (3acc79c0c 2026-11-05)`, `clippy 0.1.100`, `rustfmt 1.11.0-stable` (`RUSTUP_HOME=/ext/ruser/sandbox/tools/rustup`, `CARGO_HOME=/ext/ruser/sandbox/tools/cargo`, `CARGO_TARGET_DIR=/ext/ruser/sandbox/cache/cargo-target/tikzarium`).
  - **Node.js 22 LTS:** `node v22.23.5`, `npm 10.9.9` в `/ext/ruser/sandbox/tools/node22` (архив `node-v22.23.5-linux-x64.tar.xz`, `SHASUMS256.txt` — `OK`), `NPM_CONFIG_CACHE=/ext/ruser/sandbox/cache/npm`.
  - **Python QA:** venv `/ext/ruser/sandbox/tools/py-qa` (CPython `3.13.13`) + `Pillow 13.0.0`.
  - **Единый env-файл:** `/ext/ruser/sandbox/env-tikzarium.sh` (`CARGO_BUILD_JOBS=4`).
- **Не хватает для нативной сборки/запуска GUI Tauri на `shiny239` (требует одноразовой установки администратором через `apt`):**
  - `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `libxdo-dev`, `patchelf`, `openbox`, `xdotool`, `wmctrl`, `x11-utils`.

---

## 3. Живой baseline smoke (`JOB_ID=tikzarium-baseline-20261208`)

- **Workspace на `shiny239`:** `/ext/ruser/sandbox/workspace/tikzarium/` (синхронизировано из `HEAD` `8948f9142698cda53df6938ca18fa8a5c95d5051`).
- **Логи и артефакты:** `/ext/ruser/sandbox/artifacts/tikzarium-baseline-20261208/` (`manifest.sha256` проверен `sha256sum -c` — все 20 файлов `OK`).

| Проверка | Команда / Контур | Результат | Фактические детали |
| --- | --- | --- | --- |
| Frontend install | `npm ci --no-audit --no-fund` | **PASS** (exit 0) | Node `v22.23.5`, `npm 10.9.9`, `package-lock.json` совместим |
| Frontend tests | `npm test` (`tsx --test`) | **105 PASS / 2 FAIL** (exit 1) | Обе ошибки — строгий `CRLF` vs `LF` mismatch в `packageCanvasSemantics.test.ts:274` (`docs/INSIGHTS_AND_PLANS_RU.md`) и `requirementsLedger.test.ts:84` (`docs/REQUIREMENTS_AND_FE_LEDGER_RU.md`) из-за передачи Windows working-tree через `tar` |
| Frontend typecheck | `npm run lint` (`tsc --noEmit`) | **PASS** (exit 0) | 0 ошибок TypeScript (`typescript ^7.0.2`) |
| Frontend build | `npm run build` (`vite v8.3.8`) | **PASS** (exit 0) | 1699 модулей за 824 мс; сохраняются 2 известных предупреждения (`__dirname` в `vite.config.ts`, `index-*.js` = `1,571.51 kB` / gzip `433.36 kB` > `500 kB`) |
| Rust format | `cargo fmt --all -- --check` (`1.100.1`) | **PASS** (exit 0) | Весь root workspace отформатирован чисто |
| Rust shared tests | `cargo test --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli` (`RUSTUP_TOOLCHAIN=stable`) | **PASS** (exit 0) | **207 passed, 0 failed, 1 ignored** (`cli`: 6+5; `core`: 68+14+2+8, 1 ignored; `extensions`: 25+7+17+4+6+9+7+18+11) |
| Rust shared Clippy | `cargo clippy --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli --all-targets -- -D warnings` (`1.100.1`) | **PASS** (exit 0) | 0 предупреждений на `rustc 1.100.1` |
| CLI doctor | `tikzarium-cli doctor` | **PASS** (exit 0) | `XeTeX 3.141592653-2.6-0.999995 (TeX Live 2023/Debian)`, `pdftoppm`, все 7 TeX-пакетов `present` |
| TeX → PDF + audit | `tikzarium-cli build` + `pdfinfo`/`pdffonts`/`pdftotext` | **PASS** (exit 0) | `quickstart.pdf` (`3701` B, `LMSans10-Regular` embedded+ToUnicode), `cyrillic.pdf` (`10612` B, `DejaVuSerif` embedded+ToUnicode, кириллица извлечена), `fontspec-cyrillic-math.pdf` (`20892` B, `DejaVuSerif`+`DejaVuSans`+`LatinModernMath-Regular` embedded+ToUnicode, кириллица и формула извлечены) |
| Tauri Rust host | `apps/tikzarium-studio-tauri/src-tauri`: `cargo test --locked` | **BLOCKED** (exit 101) | Ожидаемый отказ `gdk-sys`: `Package gdk-3.0 was not found in the pkg-config search path` до установки системных `apt`-пакетов |

### Ключевые артефакты (`manifest.sha256` на `shiny239`)
- `quickstart.pdf`: `86f0cc03d7bd26c69fcac91ddb836fe8a7101bf527b202087205b02aa1787c61` (`3701` B)
- `cyrillic.pdf`: `0589baf0cd9f93198d547b990b02e8f41aabed69ebcb95d9709e911f5bc42c9f` (`10612` B)
- `fontspec-cyrillic-math.pdf`: `be47371f61bccec556e0cac9ca305775bb684cdb30ea283213843f55d3240702` (`20892` B)
- `rust-shared-test.log`: `e2c320743fb9f47bcd510ae67f2809c7eec7e6ab2830cf4e678f39e9b3e8fff9`
- `frontend-test.log`: `c9cfd9d2528d5c480504049b9739728f649f1a33f4daa609e2950b36657b4872`
- `tauri-rust-test.log`: `c482b6ca3e61caa152b97d8c7f1f1d7879a1349750af25da7b88a9c18e84d322`

---

## 4. Практический вывод для процесса тестирования на `shiny239`
1. **Синхронизация с Windows на `shiny239`:** не передавать Windows working-tree напрямую обычным `tar` без учёта `CRLF` у markdown-файлов с byte-sync тестами (или использовать `git archive HEAD` / нормализовать `\r\n -> \n` для `.md`, кроме `.tex`/`.dat` фикстур из `.gitattributes`).
2. **Обновление Rust:** общий workspace (`core`, `extensions`, `cli`) уже чисто компилируется, проходит `fmt`, `test` и строгий `clippy -D warnings` на `rustc 1.100.1`. Проверку `src-tauri` на `1.100.1` необходимо выполнить в вехе **M0** сразу после установки системных `apt`-пакетов.
3. **Честная граница доказательств:** прогоны на `shiny239` (Ubuntu 24.04 / Xvfb) являются основным контуром разработки и регрессии, но **не заменяют** финальный нативный `Windows 10 Pro x64` gate (`W0/W1/W3/W4`, реальный IME и `96/120/192 DPI`). Независимая агентная приёмка не заявляется.

---

## 5. Закрытие вехи M0 — полная сборка Tauri + Xvfb на `shiny239` (`rustc 1.100.1`)

После одноразовой установки системных `apt`-пакетов на `shiny239` подтверждены: `webkit2gtk-4.1 2.52.6`, `gtk+-3.0 3.24.41`, `gdk-3.0 3.24.41`, `librsvg-2.0 2.58.0`, `javascriptcoregtk-4.1 2.52.6`, `patchelf`, `openbox`, `xdotool`, `wmctrl`, `xwininfo`, `xprop`, `xvfb-run`, `dbus-run-session`.

### Прогоны M0 через [scripts/shiny239_qa.sh](../scripts/shiny239_qa.sh)
1. **Первый прогон (`JOB_ID=tikzarium-m0-20261208`):** 15/16 шагов `PASS` (включая `107/107` frontend, `src-tauri` tests/clippy/build и `tauri_xvfb_startup`), но зафиксирован единичный отказ `rust_shared_test=101` в тесте `preview::tests::nonzero_renderer_exit_is_not_treated_as_a_valid_pdf_preview` ([preview.rs](../crates/tikzarium-core/src/preview.rs)). В 5 последовательных контрольных прогонах shared Rust и в повторном полном прогоне отказ не воспроизвёлся (взято на заметку как возможный редкий race при параллельной нагрузке).
2. **Чистый контрольный прогон (`JOB_ID=tikzarium-m0-20261208-v2`):** **16/16 шагов `PASS` (`FAILURES=0`)**, все 29 файлов в `manifest.sha256` прошли `sha256sum -c` (`OK`):
   - **Frontend:** `npm ci` `0`, `npm test` **107 passed / 0 failed**, `npm run lint` `0`, `npm run build` `0`.
   - **Shared Rust (`rustc 1.100.1`, `--locked`):** `fmt` `0`, **207 passed / 0 failed / 1 ignored**, `clippy --all-targets -- -D warnings` `0`.
   - **Tauri Rust host (`apps/tikzarium-studio-tauri/src-tauri`, `rustc 1.100.1`, `--locked`):** `fmt` `0`, **3 passed / 0 failed**, `clippy --all-targets -- -D warnings` `0`, `cargo build --locked --features tauri/custom-protocol --bin tikzarium-studio-tauri` `0` (бинарник SHA-256 `886272220ece870df4006eb8e6a6677c445f0defcdbb657deb608d403efb498e`).
   - **Tauri Xvfb startup (`qa_tauri_startup.py`):** статус `HOSTED_TAURI_STARTUP_OBSERVED_REQUIRES_VISUAL_REVIEW`, окно `1180×680` (`PID 419182`, `window_id 4194307`), `close_exit_code: 0`. Оригинальный PNG SHA-256: `89a87c146404656348bad9766bdad536a5f6c0e38acb726bc8ba13f52fd7a2cc`.
   - **CLI & XeLaTeX:** `cli_doctor` `0`, `quickstart.pdf`, `cyrillic.pdf`, `fontspec-cyrillic-math.pdf` `0`.
   - **Визуальный просмотр `desktop.original.png` (M0):** подтверждено реальное окно Tauri с оптической схемой на холсте, редактором и Inspector; дефекты `UI-01` («Сборка: OK» при «PDF: Нет»), `UI-02` (белый фон/бледный текст `<select>`) и `UI-03` (наложение в верхней панели на `1180×680`) воспроизведены и остаются целью вехи **M1**.

