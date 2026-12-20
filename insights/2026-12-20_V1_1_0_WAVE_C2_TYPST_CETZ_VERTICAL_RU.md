# Wave C2 — Вертикаль Typst / CeTZ (`v1.1.0` / `ST-SCI`)

**Дата:** `2026-12-20`
**Ветка:** `feat/v1.1.0-wave-c2-typst-cetz-vertical` (база `develop` @ `3ba99e0`, fast-forward merge в `develop`)
**Версия манифестов:** `1.0.1` (без бампов; `main` / тег `v1.0.1` == `66b80eaf34a0c5a79b8153583e37a301d2bccf14`)

---

## 1. Окружение `shiny239` (по явному разрешению владельца)

- Установлен внешний бинарник **`typst 0.15.1 (9dfd3a08)`**: `/ext/ruser/sandbox/tools/typst/typst` (симлинк `/ext/ruser/sandbox/tools/cargo/bin/typst`).
- Предзагружен оффлайн-кэш **`@preview/cetz:0.5.3` + `@preview/oxifmt:1.0.0`**: `/ext/ruser/sandbox/cache/typst-packages` (в `/ext/ruser/sandbox/env-tikzarium.sh` добавлен `export TYPST_PACKAGE_CACHE_PATH=/ext/ruser/sandbox/cache/typst-packages`).
- Проверено эмпирически: `typst compile --format pdf --diagnostic-format short --root <proj> - <out.pdf>` разрешает `#import "helper.typ": *` через stdin без записи во временные файлы в каталоге проекта, а `--package-path <root>` работает при полностью отключённом кэше.

---

## 2. Реализовано (коммиты `91f53ad`, `947c076`, `95a573b`, `7dce8e5`)

### Backend (Rust)
- **`crates/tikzarium-core/src/typst_discovery.rs`:**
  - `TypstCetzPackageInfo`, `collect_typst_package_roots`, `discover_local_cetz_package` / `discover_local_cetz_package_in_roots` (read-only, без сети, выбор старшего semver с `typst.toml`).
- **`crates/tikzarium-core/src/typst.rs`:**
  - `TypstBuildService` (прямой argv `typst compile --format pdf --diagnostic-format short --root <root>`, process-group / `taskkill /T /F` drop-guard, ограниченный лог `256 KiB`, лимит чтения PDF `MAX_PUBLICATION_EXPORT_BYTES` = `32 MiB`, `strip_windows_verbatim_prefix` под Windows, `env::split_paths` для `TIKZARIUM_TYPST_PACKAGE_PATH`).
  - Fail-closed оффлайн-проверка `find_missing_offline_preview_packages`: парсит `@preview/<name>:<version>` (игнорируя комментарии и не-import строки) и отклоняет сборку до запуска `typst`, если пакет не кэширован локально (защита от тихих загрузок по `AGENTS.md #8`).
  - `extract_typst_diagnostics` (Unix, Windows `C:\...`, `<stdin>`, error/warning).
  - Unit-тесты: `extract_typst_diagnostics_handles_unix_windows_stdin_and_warnings`, `cancelled_typst_job_never_runs`, `offline_preview_package_check_rejects_uncached_and_ignores_comments`, `discover_local_cetz_picks_highest_semver_with_manifest`, `real_typst_pdf_diagnostics_root_jail_dirty_import_and_offline_cetz`.
- **`crates/tikzarium-core/src/lib.rs`, `crates/tikzarium-cli/src/main.rs`:** реэкспорт модуля `typst` и вывод статуса `Typst CeTZ (offline cache)` в `doctor`.
- **`apps/tikzarium-studio-tauri/src-tauri/src/commands.rs`, `lib.rs`:**
  - **19-я Tauri IPC-команда `tz_render_typst`** (saved file + dirty stdin `--root`, предпросмотр `144 DPI`, pre-check `metadata().len()` перед `fs::read`).
  - `active_typst_build` в `StudioSessionInner` и поддержка `"typst"` в `cancel_builds_by_target` / `tz_cancel_active_build`.
  - Поля `typstCetzPresent` / `typstCetzVersion` в `tz_runtime_info` и детали локального CeTZ в `tz_doctor_environment`.

### Frontend (`apps/tikzarium-studio-tauri/`)
- **`src/domain/typstStudio.ts` & `typstStudio.test.ts`:**
  - `TYPST_PRESETS`: `6` категоризированных научных пресетов (`4` `@preview/cetz:0.5.3` + `2` чистый Typst без внешних пакетов).
  - `TYPST_F1_CATALOG`: `12` русских справочных карточек Typst `0.15` / CeTZ `0.5.3` + `resolveTypstF1AtCursor`.
  - O(N) сканер `scanTypstDependencies` (`#import`/`#include`/`#image`/`#read`, вложенные `/* ... */`, границы идентификаторов, многострочные `\s*`, регистрозависимая дедупликация, `@preview` vs локальные файлы, `isRelativeSafe`).
  - Fail-closed `canExportCurrentTypstPdf`, `TypstHistoryStack`, `toggleTypstLineComments` (`//`), `restoreTypstLineEnding`, path-aware `isDiagnosticForActiveTypstBuffer`.
- **`src/domain/tauriNativeBridge.ts` & `sourcePatchEngine.ts`:** добавлены `typstCetzPresent`/`typstCetzVersion`, `'typst'` в union движка и отмены сборки, `tauriRenderTypst`, `tauriPickAndOpenTypstFile`, `tauriSaveTypstDocument`.
- **`src/components/TypstWorkbenchModal.tsx`, `vite.config.ts`, `App.tsx`:**
  - Выделенный lazy-чанк **`studio-typst` (`55.30 kB`)**.
  - Кнопка `Typst .typ` (`data-testid="open-typst-workbench-btn"`) и команда в палитре `Открыть мастерскую Typst / CeTZ (.typ) · v1.1.0 ST-SCI`.
  - Галерея `Шаблоны (6)`, Open/Save `.typ` с внешним watcher'ом, `Ctrl+Enter`/`Ctrl+S`/`Ctrl+/`/`Ctrl+Z/Y`/`F1`/`Esc`, Stop, экспорт **PDF / SVG / PNG 300 / PNG 600**, вкладка **`Файлы`** (`tz_inspect_data_dependencies`, fail-closed `depSeqRef`/`docEpochRef`/pre-build SHA-256/`MAX_TYPST_DEP_PATHS = 64`/`NO_BASE_DIR` после сборки/`depErrorRu`/`depChecking`), вкладка **`F1`**.

---

## 3. Независимое ревью (`review-agent`)

- **Субагент:** `Wave C2 Typst/CeTZ Diff Reviewer` (`f8e868bd-04bc-4803-91bd-804e56aec781`, type `research`, model `inherit`)
- **Дифф:** `3ba99e0..91f53ad`
- **Находки:** `1 P1 + 6 P2 + 3 P3` — **все 10 исправлены в `947c076`** (+ `95a573b` `Read::by_ref` + `rustfmt`, `7dce8e5` `clippy::unnecessary_cast`):
  - **P1:** оффлайн-проверка `@preview/*` до запуска `typst` (`find_missing_offline_preview_packages`).
  - **P2:** валидные ключи `mark` в CeTZ `0.5.3` (`start/end`, `length/width`).
  - **P2:** защита `runOpenFile` от устаревшей сессии (`candidateSeq !== sessionSeqRef.current`).
  - **P2:** сравнение полных/относительных путей в `isDiagnosticForActiveTypstBuffer`.
  - **P2:** границы идентификаторов и многострочные `\s*` в `scanTypstDependencies`.
  - **P2:** `strip_windows_verbatim_prefix` после `canonicalize()` в `typst.rs`.
  - **P2:** `env::split_paths` для `TIKZARIUM_TYPST_PACKAGE_PATH` в `typst.rs`.
  - **P3:** лимит `MAX_PUBLICATION_EXPORT_BYTES` при чтении `out_pdf` + pre-check `metadata().len()` в `commands.rs`.
  - **P3:** точный центр `(2.0, 0.41875)` и радиус `2.0434` описанной окружности в `cetz-geometry-triangle`.
  - **P3:** `.catch(() => {})` на `subscribeTauriExternalFileChanges`.

---

## 4. Верификация на exact `HEAD` `7dce8e5665c0a7738b4f6d837226714b06cb49f9` (`shiny239`)

- **`JOB_ID`:** `tikzarium-v110-wavec2-7dce8e5-20261220` (`rustc 1.100.1`, `node v22.23.5`, `XeTeX TeX Live 2023/Debian`, `asy 2.87`, `typst 0.15.1 (9dfd3a08)`, `@preview/cetz:0.5.3`)
- **`shiny239_qa.sh` (`TIKZARIUM_REQUIRE_REAL_ASY=1 TIKZARIUM_REQUIRE_REAL_TEX=1 TIKZARIUM_REQUIRE_REAL_TYPST=1`):** **`17/17 = 0, FAILURES=0`**
  - `frontend_test`: **`167/167 pass, 0 fail`**, `tsc --noEmit`: `0`, `vite build`: `0` предупреждений (`studio-typst`: **`55.30 kB`**, `studio-asymptote`: `117.96 kB`, все чанки `< 500 kB`)
  - `tikzarium-core`: **`97 passed; 0 failed`** (`offline_preview_package_check_rejects_uncached_and_ignores_comments`, `discover_local_cetz_picks_highest_semver_with_manifest`, `explicit_missing_typst_override_returns_none_without_path_fallback`, `inspect_typst_version_accepts_typst_and_rejects_imposter`, `real_typst_pdf_diagnostics_root_jail_dirty_import_and_offline_cetz` — все `ok`)
  - `tikzarium-extensions`: **`44 passed; 0 failed`**
  - `tauri_rust_test`: **`38 + 4 passed; 0 failed`**
  - `rust_shared_fmt=0`, `rust_shared_clippy=0`, `tauri_rust_fmt=0`, `tauri_rust_clippy=0`, `tauri_rust_build=0`, `tauri_xvfb_startup=0`, `tauri_xvfb_viewports=0`, `cli_*=0`
  - `cli-doctor.log`: `Typst (optional v1.1.0 ST-SCI): present (/ext/ruser/sandbox/tools/cargo/bin/typst, typst 0.15.1 (9dfd3a08))`, `Typst CeTZ (offline cache): present (v0.5.3, /ext/ruser/sandbox/cache/typst-packages/preview/cetz/0.5.3)`
  - **`TAURI_BIN` SHA-256:** `6e03750d432328d5cac83b99e3a29ddb8bb82c3a57b2165839162cf725b36bd4`
- **Дополнительные гейты:**
  - `cargo check --locked -p tikzarium-app`: **PASS** (только pre-existing `f32` warnings в нетронутом `crates/tikzarium-app`)
  - `scripts/tests/test_qa_cargo_lock.py`: **8/8 OK**
  - `scripts/tools/test_qa_windows_token.py`: **7/7 OK**
  - `scripts/qa_ux_f01_f14_audit.py`: **14 passed, 0 failed** (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`)
  - `scripts/qa_courses_tikz_corpus.py --jobs 6`: **`20/20 PASS`** (`8.02s`)
- **Живой оффлайн smoke-тест `TYPST_PRESET_SMOKE=6/6 FAILURES=0`** (`TYPST_PACKAGE_CACHE_PATH=/nonexistent-offline-check`, `--package-path /ext/ruser/sandbox/cache/typst-packages`):
  - `cetz-axes-wave`: 8714 B, 376 ms
  - `cetz-optics-lens`: 7086 B, 380 ms
  - `cetz-vector-field`: 6405 B, 464 ms
  - `cetz-geometry-triangle`: 6790 B, 345 ms
  - `typst-math-cyrillic`: 12384 B, 257 ms
  - `typst-block-scheme`: 11927 B, 251 ms
- **Очистка:** `/ext/temp/tikzarium-v110-wavec2-20261220` удалён (`STAGE_REMOVED_OK`).

---

## 5. Честные ограничения и следующий шаг

- Прогоны на `shiny239` (Linux/Xvfb/TeX Live 2023/`asy 2.87`/`typst 0.15.1`) подтверждают кроссплатформенную сборку и регрессию, но **НЕ заменяют** нативную квалификацию Windows 11/10 (`W0/W1/W3/W4`, `120/192 DPI`, физический Win10, Authenticode). Поведение `strip_windows_verbatim_prefix` в `typst.rs` и `asymptote.rs` требует проверки на Windows в Волне D.
- **Следующий шаг:** Волна **D** — нативная квалификация Windows 11 Pro x64 (`win11-cloud`, `build 22631`: сборка portable ZIP, `asy.exe`/`pdftocairo.exe`/`typst.exe`, `siunitx.sty`, прогон `20/20` корпуса курсов, интерактивный `W3`), либо **Волна C3 (`Penrose`)** после утверждения списка операций владельцем.
