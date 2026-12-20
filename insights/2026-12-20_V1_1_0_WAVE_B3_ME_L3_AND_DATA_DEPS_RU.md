# Инсайт: Волна B3 (многострочный `ME-L3` PGFPlots, 18-я IPC `tz_inspect_data_dependencies` и smoke `8/8` пресетов B2)

Дата: **`2026-12-20`**
Ветка: `feat/v1.1.0-wave-b3-me-l3-and-data-deps` (база: `develop` @ `efaad8e`)
Релизные границы: `main` / тег `v1.0.1` (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`) не изменялись; все 4 активных манифеста остаются **`1.0.1`**.

---

## 1. Коммиты волны

1. **`cc9ef4a`** (`cc9ef4a96a8217bd5bcbe3407a6142757d25a08d`) — `feat(me-l3): support PGFPlots axis variants, multiline addplot/table & read-only SHA-256 data dependency IPC`:
   - `crates/tikzarium-extensions/src/scientific_scan.rs`: добавлены `is_pgfplots_axis_env` (`axis`, `semilogxaxis`, `semilogyaxis`, `loglogaxis`, `polaraxis`) и парная проверка `axis_stack: Vec<(usize, &str)>` с отказом `ScanRefusal::UnbalancedSource` на несовпадении `\end{...}` или пустом стеке.
   - `apps/tikzarium-studio-tauri/src/domain/packageCanvasSemantics.ts`: тип `PgfplotsAxisEnv` (`+ semilogyaxis`, `polaraxis`, `groupplot`), многострочный сбор `\addplot...;` (`collectMultilineAddplotStatements`), распознавание `table[...]{path}` и многострочный `inspectDataFileDependencies` (с проверкой `..`, абсолютных путей, drive letters и управляющих символов).
   - `apps/tikzarium-studio-tauri/src/domain/coursesCorpus.test.ts` + `packageCanvasSemantics.test.ts`: обязательные проверки реальных курсовых `semilogyaxis` (`>= 3`), `groupplot` (`>= 4`), `loglogaxis` (`>= 2`) и 100% детекции объявленных `.csv`/`.dat` зависимостей.
   - `apps/tikzarium-studio-tauri/src-tauri/src/commands.rs` + `lib.rs`: 18-я Tauri IPC **`tz_inspect_data_dependencies`** (`FRESH` / `STALE` / `UNBUILT` / `MISSING` / `UNSAFE_PATH` / `TOO_LARGE` / `NO_BASE_DIR`, лимит `64` уникальных пути, `16 МиБ`).
   - `apps/tikzarium-studio-tauri/src/domain/tauriNativeBridge.ts` + `tauriNativeBridge.test.ts` (`17 → 18`), `InspectorAndHelpPane.tsx` (обновлённый блок `inspector-data-audit` с SHA-256 и кнопкой «Обновить SHA-256»), `App.tsx` (хранение `builtDataDepHashes`, сброс при смене документа, учёт устаревших данных в `pdfStatus`).
   - Обновлён [2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md).
2. **`e4169ce`** (`e4169ced178680bb32034bf06c7a89f90a710da4`) — `fix(me-l3): resolve Wave B3 review findings (sha256_bytes_hex, tauri spawn_blocking, TOCTOU, dataDepSeqRef, groupplot guard)`:
   - Устранены все **`2 P0 + 1 P1 + 4 P2 + 3 P3`** замечания независимого ревью.
3. **`140372d`** (`140372da6beb6240f7a8b7d63156607fffc52114`) — `test(extensions): fix LiteralEditRequest field name in pgfplots_axis_variants test` (`source:` → `view:`).
4. **`c4d09f9`** (`c4d09f96ae808132a411c9713b261576585ad45f`) — `test(extensions): use cm units within existing dimension_parts 50.0 scalar cap` (`7.5cm` → `9cm`, `height=4.3cm`).

---

## 2. Независимое ревью (`review-agent`)

- **Субагент:** `Wave B3 ME-L3 & Data Deps Diff Reviewer` (`research`, `Model: "inherit"`, фактически `gemini-helium-high`, `conversationId: 79e437ce-214e-4a08-ba3e-c05612b20a80`).
- **Устранённые находки (`2 P0 + 1 P1 + 4 P2 + 3 P3`):**
  1. **`[P0]` `patch_engine.rs` + `commands.rs`**: добавлен `sha256_bytes_hex(&[u8]) -> String` и использован вместо строкового `sha256_hex` в `inspect_data_dependencies_sync` и тесте.
  2. **`[P0]` `commands.rs`**: `tokio::task::spawn_blocking` заменён на `tauri::async_runtime::spawn_blocking`.
  3. **`[P1]` `App.tsx`**: `handleRefreshDataDependencies` защищён `documentEpochRef.current` + монотонным `dataDepSeqRef.current` + `try/catch` (toast при ошибке, `finally` только для актуального seq).
  4. **`[P2]` `commands.rs`**: устранён TOCTOU лимита `16 МиБ` — одиночное `File::open(&file_canon)`, проверка `file.metadata().is_file()` на дескрипторе, чтение через `file.take(MAX_DATA_DEP_BYTES + 1).read_to_end(&mut bytes)`.
  5. **`[P2]` `App.tsx`**: `builtDataDepHashes` теперь снимается **до** запуска `renderPdfUnderlay` (изменение файла во время компиляции обнаруживается post-build проверкой как `STALE`), защищён `dataDepSeqRef` и при ошибке снимка явно сбрасывается с предупреждением.
  6. **`[P2]` `packageCanvasSemantics.ts` + `InspectorAndHelpPane.tsx`**: запрещено автоматическое преобразование `groupplot ↔ axis` в `patchPackageObjectInSource`; для `groupplot` селектор шкалы показывает read-only метку `groupplot (матрица)`.
  7. **`[P2]` `InspectorAndHelpPane.tsx` + `App.tsx`**: отображаются несопоставленные записи `dataDependencyStatuses` с честным общим счётчиком; в `hasStaleDataDep` учтены `MISSING`/`UNSAFE_PATH`/`TOO_LARGE` при наличии `builtSha256`.
  8. **`[P3]` `commands.rs`**: добавлена проверка `fs::symlink_metadata(&candidate)` (битый симлинк → `UNSAFE_PATH` вместо `MISSING`) и дедупликация/фильтрация пустых строк **до** лимита `64` путей; добавлен Unix-тест на битый симлинк.
  9. **`[P3]` `scientific_scan.rs`**: `is_pgfplots_axis_env` перенесён выше doc-comment функции `scan_scientific_source`.
  10. **`[P3]` `packageCanvasSemantics.ts`**: добавлена проверка `isEscapedByBackslash` для `\\addplot` в `collectMultilineAddplotStatements`.

---

## 3. Локальные проверки (Windows)

- **XeLaTeX smoke всех 8 пресетов Волны B2** (`xelatex --disable-installer -interaction=nonstopmode -halt-on-error -no-shell-escape`): **`8/8 PASS`**:
  - `tikz-dimline/dimline-span`: `3306 Б`
  - `tikz-dimline/dimline-aligned`: `3045 Б`
  - `siunitx/siunitx-laser`: `7413 Б`
  - `siunitx/siunitx-uncertainty`: `5850 Б`
  - `physics/physics-bloch`: `3294 Б`
  - `physics/physics-derivatives`: `7901 Б`
  - `mathtools/mathtools-mapping`: `8528 Б`
  - `mathtools/mathtools-cases`: `8655 Б`
- `npm test`: **`159/159 pass, 0 fail`** (`4.29s`).
- `npm run lint` (`tsc --noEmit`): **`0` ошибок**.
- `npm run build` (`vite build`): **`1.61s`, `0` предупреждений**, все чанки `< 500 kB` (`studio-modals` `383.68 kB`, `domain-ledgers` `318.61 kB`, `vendor-react` `218.74 kB`, `studio-canvas` `214.25 kB`, `domain-extensions` `173.77 kB`, `index` `161.02 kB`).

---

## 4. `shiny239` QA на точном SHA `c4d09f96ae808132a411c9713b261576585ad45f`

*(Linux/Xvfb — регрессионный контур, НЕ нативная квалификация Windows 11/10.)*

- `JOB_ID`: **`tikzarium-v110-waveb3-c4d09f9-20261220`**
- `SOURCE_SHA`: **`c4d09f96ae808132a411c9713b261576585ad45f`**
- `TAURI_BIN`: `/ext/ruser/sandbox/cache/cargo-target/tikzarium/debug/tikzarium-studio-tauri`
- `TAURI_BIN` SHA-256: **`ed258b03c26cdff6b74e5f5d0aadd460f41c1dc92c53c3523bd81c135764c7b5`**
- `shiny239_qa.sh`: **`17/17 = 0, FAILURES=0`** (`rustc 1.100.1`, `node v22.23.5`, `TeX Live 2023/Debian`)
  - `frontend_test`: **`159/159 pass`**
  - `rust_shared_test`: `0 failed` (`tikzarium-core` `90 passed; 0 failed; 1 ignored`, `tikzarium-extensions` `44 passed; 0 failed`)
  - `tauri_rust_test`: `38 passed; 0 failed` + `4 passed; 0 failed`
- Дополнительные гейты:
  - `cargo check --locked -p tikzarium-app`: exit `0`
  - `scripts/package_tauri_windows_portable.py --self-test`: `SELF_TEST_PASS` (exit `0`)
  - `scripts/qa_ux_f01_f14_audit.py`: `14/14, 0 failed` (exit `0`)
  - `scripts/tests/test_qa_cargo_lock.py`: `8/8 OK` (exit `0`)
  - `scripts/tools/test_qa_windows_token.py`: `7/7 OK` (exit `0`)
  - `scripts/qa_courses_tikz_corpus.py --jobs 6`: **`20/20 PASS`** (`8.06s`, fail-closed `pdffonts`)
- Временный каталог `/ext/temp/tikzarium-v110-waveb3-20261220` удалён (`CLEANUP_DONE=1`); артефакты сохранены в `/ext/ruser/sandbox/artifacts/tikzarium-v110-waveb3-c4d09f9-20261220`.

---

## 5. Наблюдения и следующий исполняемый шаг (Волна C)

- **Наблюдение по `dimension_parts` (`crates/tikzarium-extensions/src/scientific_scan.rs:1485`):** предсуществующий контракт ограничивает числовой скаляр абсолютных единиц (`cm`, `mm`, `pt`, `in`, `em`, `ex`) порогом `<= 50.0`. Поэтому реальные курсовые значения вроде `width=75mm` сейчас отклоняются как `InvalidLiteral` при попытке литерального патча (сознательно не меняли существующий контракт в Волне B3; при необходимости расширить предел отдельно для `mm`/`pt` с отдельными тестами).
- **Следующий исполняемый шаг (Волна C — вторичные научные профили `ST-SCI`):** галерея научных шаблонов `.asy` и трекинг многофайловых зависимостей `import`/`include`, затем **Typst/CeTZ** (только после явного разрешения владельца на установку бинарника `typst` на `shiny239`).
