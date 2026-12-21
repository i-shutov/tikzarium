# Чекпойнт `v1.1.0`: рефакторинг, чистка и синхронизация (Фазы 1–4)

**Дата:** 2026-12-21  
**Ветка интеграции:** `develop` (fast-forward с `feat/v1.1.0-refactor-cleanup-sync`)  
**Базовый SHA (`develop` до работы):** `fc9747b`  
**Проверенный кодовый SHA (`shiny239`):** `3a45f3950dc47f993e73e356ca2b51fa10546ac8`  
**Статус релизных тегов и манифестов:** без изменений (`main`, `v1.0.0`, `v1.0.1` не затронуты; все 4 манифеста остаются `1.0.1`; `git push` не выполнялся).

## 1. Выполненные фазы и коммиты

1. **Фаза 1 — `1aa20a3` (`docs(sync)`):**
   - Синхронизированы `docs/PRODUCT_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md`, `README.md`, `docs/DEV_SETUP.md`, `docs/QA_ACCEPTANCE.md`, `docs/RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md`, `docs/WINDOWS_1_0_RELEASE_CONTROL_RU.md`.
   - Создан навигатор `docs/INDEX_RU.md`.
   - Обновлён `apps/tikzarium-studio-tauri/src/domain/insightsAndPlans.ts` (v2.5; убраны устаревшие упоминания `/api/render/pdf-underlay` и `Ghostscript 9.55`), обновлены статусы в `LibrariesAndUxViews.tsx`, перегенерирован `docs/INSIGHTS_AND_PLANS_RU.md` (строго LF).
2. **Фаза 2 — `47f465e` (`refactor(cleanup)`):**
   - Добавлены `__pycache__/` и `*.py[cod]` в `.gitignore`, удалён случайно попавший в `1aa20a3` файл `.pyc`.
   - Удалены 10 уже влитых локальных веток `feat/v1.1.0-*`.
   - Удалены мёртвые прототипные экраны `EguiNativeBlueprintView.tsx` и `TauriV2BranchWorkbenchView.tsx`; вычищены неработающие `/api/...` запросы в `App.tsx`, `PdfManualAnchorModal.tsx` и `sourcePatchEngine.ts` (строгий offline-first контур).
   - Актуализирован `requirementsLedger.ts` (удалены 25 записей `EGUI-BP-*` и `TAURI-V2-02`, сохранены все однострочные якоря `UX-F01..F14`), перегенерирован `docs/REQUIREMENTS_AND_FE_LEDGER_RU.md` (строго LF).
   - Удалены 6 устаревших `egui`-workflow в `.github/workflows/`; 17 неиспользуемых `egui` X11-скриптов и тестов перенесены в `scripts/archive/`; обновлены `docs/CI_MATRIX.md` (12 активных workflow) и добавлен `scripts/README_RU.md`.
3. **Фаза 3 — `ec8d885` (`refactor(rust)`):**
   - Выделен общий модуль `crates/tikzarium-core/src/process_util.rs` (`strip_windows_verbatim_prefix`, `configure_headless_process_group`, `kill_child_process_tree`, `read_file_bounded`, 2 unit-теста); на него переведены `asymptote.rs`, `typst.rs` и `publication_export.rs` (включая ограниченное чтение PDF в `asymptote.rs`).
   - Монолитный `apps/tikzarium-studio-tauri/src-tauri/src/commands.rs` разбит на 9 подмодулей `src-tauri/src/commands/{mod,state,tex_underlay,secondary_engines,documents,doctor_and_deps,export_and_manuals,scientific_and_samples,tests}.rs`.
   - Добавлен unit-тест `session_store::tests::external_disk_edit_is_rejected_even_when_session_baseline_matches`.
4. **Фаза 4 — `d5ba8ed` (`refactor(ui)`):**
   - Выделены общие компоненты вторичных верстаков `src/components/workbench/{workbenchTypes.ts,WorkbenchCodeEditor.tsx,WorkbenchDependenciesTab.tsx,WorkbenchExportButtons.tsx}` и чанк `studio-workbench-shared` в `vite.config.ts`.
   - `TypstWorkbenchModal.tsx` и `AsymptoteWorkbenchModal.tsx` переведены на общие модули.
   - Неиспользуемый черновик `useWorkbenchDependencies.ts` удалён (оба верстака напрямую координируют `docEpochRef`/`depSeqRef`/`liveRef`).
   - Из `App.tsx` вынесен `StudioCommandPaletteActions.ts` (убрано ~527 строк, удалено устаревшее ключевое слово `'ghostscript'`). Выделение `StudioSecondaryModals.tsx` осознанно пропущено, чтобы не плодить лишний prop-drilling вокруг ~75 локальных ref/setter и сохранить якоря `qa_ux_f01_f14_audit.py`.
   - Исправлен дефект в `App.tsx`: в обработчике внешнего file-watcher добавлен фильтр `targetDocId.startsWith('typst-workbench-')` по аналогии с `asy-workbench-`.
5. **Исправления по ревью и первому прогону `shiny239`:**
   - `739238e` (`fix(review)`): исправлены все находки независимого ревью (`P0` разрез между `scientific_and_samples.rs` и `doctor_and_deps.rs`, `P0` пропущенные импорты `Command`/`apply_no_window` в `export_and_manuals.rs`, `P1` `cfg(windows)`/`cfg(any(windows, test))` для `strip_windows_verbatim_prefix`, `P1` неиспользуемый `RecommendedWatcher` в `documents.rs`, `P2` отступы `commands/tests.rs` и порядок импортов `process_util.rs`).
   - `3a45f39` (`fix(rust)`): устранены оставшиеся замечания `rustfmt`, `clippy -D warnings` (`cfg` для `PathBuf` в `process_util.rs`) и 10 отсутствовавших импортов `tikzarium_core` в `commands/tests.rs`.

## 2. Независимое ревью (`review-agent`)

- **Субагент:** `93c3f18e-7879-44cb-9ad6-f0ca912d7a23` (`research`, read-only, `Model: inherit`, роль `Refactoring & Sync Diff Reviewer`).
- **Объём:** `git diff fc9747b..d5ba8ed` по всем 4 фазам, инварианты нетронутых путей и версий `1.0.1`, паритет 44/44 команд палитры, 0 битых ссылок в 14 markdown-файлах, отсутствие ссылок на удалённые/архивированные скрипты и workflow.
- **Итог:** 2×`P0`, 2×`P1`, 1×`P2` — все закрыты коммитами `739238e` и `3a45f39`.

## 3. Верификация на `shiny239` (точный SHA `3a45f3950dc47f993e73e356ca2b51fa10546ac8`)

- **Окружение:** `shiny` (Ubuntu 24.04 x86_64, `rustc 1.100.1`, `node v22.23.5`, TeX Live 2023 XeLaTeX, реальные `asy` и `typst`/`@preview/cetz`), `--jobs 6`, staging `/ext/temp/tikzarium-v110-refactor-20261221` (после прогона удалён: `STAGE_REMOVED_OK`).
- **`JOB_ID`:** `tikzarium-v110-refactor-3a45f395-20261221`
- **`scripts/shiny239_qa.sh` (`TIKZARIUM_REQUIRE_REAL_TEX=1 TIKZARIUM_REQUIRE_REAL_ASY=1 TIKZARIUM_REQUIRE_REAL_TYPST=1`):** **`17/17 = 0`, `FAILURES=0`**
  - `frontend_npm_ci=0`, `frontend_test=0` (`167/167 pass`), `frontend_lint=0` (`tsc --noEmit`), `frontend_build=0` (`0` предупреждений, макс. чанк `studio-modals` `373.35 kB < 500 kB`)
  - `rust_shared_fmt=0`, `rust_shared_test=0` (`305 passed; 0 failed; 3 ignored`), `rust_shared_clippy=0` (`-D warnings`)
  - `tauri_rust_fmt=0`, `tauri_rust_test=0` (`43 passed; 0 failed; 0 ignored`), `tauri_rust_clippy=0` (`-D warnings`), `tauri_rust_build=0`
  - `tauri_xvfb_startup=0`, `tauri_xvfb_viewports=0`
  - `cli_doctor=0`, `cli_build_quickstart=0`, `cli_build_cyrillic=0`, `cli_build_fontspec_math=0`
- **Подтверждённые новые и перенесённые тесты:**
  - `process_util::tests::strip_windows_verbatim_prefix_handles_drive_unc_and_plain_paths ... ok`
  - `process_util::tests::read_file_bounded_accepts_exact_limit_and_rejects_overflow ... ok`
  - `session_store::tests::external_disk_edit_is_rejected_even_when_session_baseline_matches ... ok`
  - `commands::tests::*`: `21` тест выполнен и прошёл.
- **Замороженный `egui` крейт (`cargo check --locked -p tikzarium-app`):** `exit 0`.
- **Корпус курсов (`scripts/qa_courses_tikz_corpus.py --jobs 6`):** **`20/20 PASS`** (`8.26s`).
- **Аудит `UX-F01..F14` (`scripts/qa_ux_f01_f14_audit.py` + `--suite-a-dir`):** **`14/14 PASS`** (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).
- **SHA-256 бинарника Tauri (Linux debug):** `b46e12ca6de16e56d0326651316c110be1efac8328795d7fd759e8b2fafb8620`.

### Инварианты (проверены)
- `0` изменений в `crates/tikzarium-app/src/**`, `roadmap/**`, `Cargo.lock`, `apps/tikzarium-studio-tauri/src-tauri/Cargo.lock`, `apps/tikzarium-studio-tauri/package-lock.json`, `docs/TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`.
- Версии манифестов: `1.0.1` во всех 4 файлах (`Cargo.toml`, `apps/tikzarium-studio-tauri/package.json`, `apps/tikzarium-studio-tauri/src-tauri/Cargo.toml`, `apps/tikzarium-studio-tauri/src-tauri/tauri.conf.json`).
- Строгий LF (`0` CRLF) в `docs/INSIGHTS_AND_PLANS_RU.md` и `docs/REQUIREMENTS_AND_FE_LEDGER_RU.md`.

## 4. Честные границы платформ

- Прогон `shiny239` (Ubuntu 24.04, WebKitGTK/GTK3/Xvfb) подтверждает только кроссплатформенную сборку и регрессионную работоспособность на Linux; он **не** заменяет нативную квалификацию Windows 11/10 (`W0–W4`).
- Windows **`120 DPI` (`125%`)** и **`192 DPI` (`200%`)**, физический **Windows 10 Pro x64 `W3`** и подпись кода **Authenticode** остаются в пост-`1.0` бэклоге и **не** заявляются как `PASS`.

## 5. Следующий исполнимый шаг

- **Волна D (`v1.1.0` / `ST-SCI`):** нативная сборка и интерактивная приёмка `W0/W1/W3/W4` на **Windows 11 Pro x64** (`win11-cloud`, `96 DPI / 100%`) с проверкой обновлённых модулей `process_util.rs`, `commands/*`, `TypstWorkbenchModal`, `AsymptoteWorkbenchModal` и реальных MiKTeX / Asymptote / Typst.
