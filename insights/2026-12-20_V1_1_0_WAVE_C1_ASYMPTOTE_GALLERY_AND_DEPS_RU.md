# Wave C1 — Галерея научных шаблонов Asymptote и многофайловые зависимости `import`/`include` (`v1.1.0` / `ST-SCI`)

**Дата:** `2026-12-20`
**Ветка:** `feat/v1.1.0-wave-c1-asymptote-gallery-and-deps` (база `develop` @ `4ef256b`, fast-forward merge в `develop`)
**Версия манифестов:** `1.0.1` (без бампов; `main` / тег `v1.0.1` == `66b80eaf34a0c5a79b8153583e37a301d2bccf14`)

---

## 1. Реализовано (коммиты `54eda52`, `22589f1`, `012f8aa`)

### Backend (Rust, `-safe -noglobalread -noglobalwrite`)
- **`crates/tikzarium-core/src/asymptote.rs`:**
  - В `AsymptoteBuildRequest` добавлено поле `extra_search_dir: Option<PathBuf>`.
  - Реализована fail-closed функция `resolve_extra_search_dir`: канонизация каталога, проверка `is_dir()`, очистка Windows verbatim-префикса `\\?\` (`strip_windows_verbatim_prefix`, без добавления `dunce` / правок `Cargo.lock`).
  - В `AsymptoteBuildService::run` при наличии `extra_search_dir` каталог добавляется в начало `ASYMPTOTE_DIR` через `env::join_paths` (с сохранением непустых записей унаследованного `ASYMPTOTE_DIR` и fail-closed `InvalidProjectRoot` при ошибке кодирования пути).
  - Обновлены все `8` тестовых литералов `AsymptoteBuildRequest` + добавлены `2` новых unit-теста:
    - `resolve_extra_search_dir_validates_directory`
    - `real_asymptote_dirty_buffer_resolves_local_import_and_include_via_extra_search_dir` (реальная сборка dirty-буфера с `import graph;`, `import helper;` и `include "lib/extra.asy";` под `-safe -noglobalread -noglobalwrite`).
- **`apps/tikzarium-studio-tauri/src-tauri/src/commands.rs`:**
  - В `tz_render_asymptote` при компиляции несохранённого (dirty) буфера во временном `figure.asy` передаётся `extra_search_dir = source_path.parent()` (если `.asy` и родительский каталог существует).
  - Обновлён тестовый литерал на строке `3311` (`extra_search_dir: None`).
- **`crates/tikzarium-core/src/publication_export.rs`**, **`crates/tikzarium-cli/src/main.rs`:** добавлено `extra_search_dir: None`.

### Frontend Domain (`apps/tikzarium-studio-tauri/src/domain/`)
- **`asymptoteStudio.ts`:**
  - Добавлена категоризация `AsymptotePresetCategoryId` / `ASYMPTOTE_PRESET_CATEGORIES` и расширена `ASYMPTOTE_PRESETS` с **`5 → 10`** пресетов (все 5 исходных ID сохранены на позициях `0..4`):
    1. `parametric-phase-portrait` (`graphs-2d`, `-tex xelatex`)
    2. `fourier-harmonics-2d` (`graphs-2d`, `-tex xelatex`, подсказка `S1, S3, S9`)
    3. `optics-snell-refraction` (`optics-physics`, `-tex xelatex`)
    4. `vector-3d-helix-field` (`vector-3d`, `-tex none`, `settings.render=0`)
    5. `shaded-3d-paraboloid-opengl` (`opengl-3d`, `-tex none`, `settings.prc=false; settings.render=4`)
  - Добавлены O(1) comment-/string-aware сканер `scanAsymptoteDependencies` (`import`, `include`, `from ... access`, сохранение номеров строк через `/* ... */`, границы `{`/`}`, чувствительность к регистру на Linux/macOS, проверка безопасности пути **до и после** `.asy`), словарь `ASYMPTOTE_STDLIB_MODULES`, и `collectLocalAsymptoteDependencyPaths`.
  - `canExportCurrentAsymptotePdf` расширена опциональным 6-м аргументом `staleDependencyReasonRu?: string | null` (обратная совместимость сохранена).
- **`asymptoteStudio.test.ts`:** тесты на 10 категоризированных пресетов, сканер зависимостей, регистрозависимые файлы, `{}`-блоки, `sub/..` pre-extension traversal и блокировку экспорта по устаревшей зависимости.

### Frontend UI (`apps/tikzarium-studio-tauri/src/components/AsymptoteWorkbenchModal.tsx`)
- Кнопка и выпадающая **галерея научных шаблонов** (`Шаблоны (10)`) с фильтрами по категориям (`Все`, `Графики 2D`, `Оптика и физика`, `Геометрия 2D`, `3D Вектор`, `3D OpenGL`).
- Новая вкладка **`Файлы`** (`deps`) в инспекторе Asymptote с переиспользованием **существующего 18-го IPC `tz_inspect_data_dependencies`** (`TauriDataDependencyStatusDto`, `dirnameOfPath`, `{ baseDir, paths, builtHashes }`):
  - `depSeqRef` + `docEpochRef` + pre-build SHA-256 снимок (с явной ошибкой при сбое снимка);
  - fail-closed блокировка экспорта при `depErrorRu`, `localDepPaths.length > 64` (`OVER_LIMIT`), `!isRelativeSafe`, `STALE`/`MISSING`/`UNSAFE_PATH`/`TOO_LARGE`, а также `UNBUILT`/`NO_BASE_DIR` после сборки;
  - инвалидация/очистка `depRows` при смене пути в `handleSave`, в `handleBuild`, `applyPresetNow`, `runOpenFile` и `handleAcceptExternalConflict` (включая сброс `depChecking`);
  - кликабельный переход `L<line>`, отображение stdlib-модулей и кнопка «Обновить SHA-256».

---

## 2. Независимое ревью (`review-agent`)

- **Субагент:** `Wave C1 Asymptote Diff Reviewer` (`3c6362f2-6e5a-45d1-920a-e9fd8feff3af`, type `research`, model `inherit`)
- **Дифф:** `4ef256b..54eda52`
- **Находки:** `1 P1 + 5 P2 + 2 P3` + замечание по Windows verbatim `\\?\` в `ASYMPTOTE_DIR` — **все исправлены в `22589f1`** (+ `012f8aa` `rustfmt`):
  - **P1:** fail-closed при ошибке IPC `tauriInspectDataDependencies` (очистка `depRows` + блокировка по `depErrorRu`) и при `>64` локальных зависимостей (`OVER_LIMIT`, индексация по `localDepPaths.indexOf`).
  - **P2:** замена O(N²) `out.join('')` на O(1) `tailOfChunks(..., 64)`.
  - **P2:** fail-closed ошибка `InvalidProjectRoot` при отказе `env::join_paths(asy_dirs)`.
  - **P2:** инвалидация `depRows`/`builtDepDigests` при смене пути в `handleSave`; очистка `depRows` и fail-closed статус снимка (`null`) в `handleBuild` + блокировка экспорта во время post-build `depChecking`.
  - **P2:** регистрозависимая дедупликация, `{`/`}` границы директив, проверка `isRelativeAsyPathSafe` до и после `.asy`.
  - **P2:** блокировка экспорта при `NO_BASE_DIR` после успешной сборки.
  - **P3:** сброс `setDepChecking(false)` в `handleAcceptExternalConflict`.
  - **P3:** синхронизация подсказки `fourier-harmonics-2d` (`S1, S3, S9`).
  - **Windows-риск:** добавлена `strip_windows_verbatim_prefix` в `resolve_extra_search_dir` (требует нативной проверки на Win11 в Волне D).

---

## 3. Верификация на exact `HEAD` `012f8aa81e172d996dcd18256605e87a8859d894` (`shiny239`)

- **`JOB_ID`:** `tikzarium-v110-wavec1-012f8aa-20261220` (Ubuntu 24.04 x86_64, `rustc 1.100.1`, `node v22.23.5`, `XeTeX TeX Live 2023/Debian`, `Asymptote 2.87`)
- **`shiny239_qa.sh` (`TIKZARIUM_REQUIRE_REAL_ASY=1 TIKZARIUM_REQUIRE_REAL_TEX=1`):** **`17/17 = 0, FAILURES=0`**
  - `frontend_test`: **`161/161 pass, 0 fail`** (`tsc --noEmit`: 0 ошибок, `vite build`: 0 предупреждений, `studio-asymptote`: **`116.42 kB`**, все чанки `< 500 kB`)
  - `tikzarium-core`: **`92 passed; 0 failed`** (`resolve_extra_search_dir_validates_directory` ok, `real_asymptote_dirty_buffer_resolves_local_import_and_include_via_extra_search_dir` ok, `real_asymptote_safe_mode_pdf_and_diagnostics_when_present` ok)
  - `tikzarium-extensions`: **`44 passed; 0 failed`**
  - `tauri_rust_test`: **`38 + 4 passed; 0 failed`**
  - `rust_shared_fmt=0`, `rust_shared_clippy=0`, `tauri_rust_fmt=0`, `tauri_rust_clippy=0`, `tauri_rust_build=0`, `tauri_xvfb_startup=0`, `tauri_xvfb_viewports=0`, `cli_*=0`
  - **`TAURI_BIN` SHA-256:** `37874ba5f2e93455e9c12b7da13322a3b23b8311ed1e4cb41b18ed47ac94b5e9`
- **Дополнительные гейты:**
  - `cargo check --locked -p tikzarium-app`: **PASS** (только pre-existing `f32` warnings в нетронутом `crates/tikzarium-app`)
  - `scripts/tests/test_qa_cargo_lock.py`: **8/8 OK**
  - `scripts/tools/test_qa_windows_token.py`: **7/7 OK**
  - `scripts/qa_ux_f01_f14_audit.py`: **14 passed, 0 failed** (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`)
  - `scripts/qa_courses_tikz_corpus.py --jobs 6`: **`20/20 PASS`** (`7.68s`)
- **Живой smoke-тест всех пресетов `asy 2.87 -safe -noglobalread -noglobalwrite` (`xvfb-run -a` для `render=4`):**
  - **`ASY_PRESET_SMOKE=10/10 FAILURES=0`** (`damped-graph-2d` 7154 B, `cyrillic-optics-2d` 11964 B, `pure-vector-geometry` 2790 B, `vector-3d-unitcube` 2946 B, `shaded-3d-sphere-opengl` 32129 B, `parametric-phase-portrait` 7657 B, `fourier-harmonics-2d` 13649 B, `optics-snell-refraction` 5059 B, `vector-3d-helix-field` 58751 B, `shaded-3d-paraboloid-opengl` 74898 B)
- **Очистка:** `/ext/temp/tikzarium-v110-wavec1-20261220` удалён (`STAGE_REMOVED_OK`).

---

## 4. Честные ограничения и следующий шаг

- Прогоны на `shiny239` (Linux/Xvfb/TeX Live 2023/`asy 2.87`) подтверждают кроссплатформенную сборку и регрессию, но **НЕ заменяют** нативную квалификацию Windows 11/10 (`W0/W1/W3/W4`, `120/192 DPI`, физический Win10, Authenticode). Поведение `strip_windows_verbatim_prefix` + `ASYMPTOTE_DIR` на Windows `asy` следует дополнительно проверить в рамках Волны D (`W3`).
- **Волна C2 (`Typst / CeTZ`):** остаётся `BLOCKED` до явного разрешения владельца на установку бинарника `typst` на `shiny239`.
- **Волна C3 (`Penrose`):** остаётся `BLOCKED` до утверждения списка операций владельцем.
