# Инсайты: OpenGL 3D Asymptote, CLI `.asy`, раздельная отмена, `ME-L3` / `F1` / Undo (`v1.1.0` / `ST-SCI`)

**Дата:** `2026-12-19` · **Ветка:** `feat/v1.1.0-asymptote-l3-ergonomics` (база: `develop` @ `6642106cc57d462ca83c1e25a65a9b464a55c4d3`, релизная база: `v1.0.1` @ `66b80ea`).  
**Контур проверки:** `shiny239` (Ubuntu 24.04 x86_64, `rustc 1.100.1`, `node v22.23.5`, TeX Live 2023/Debian, Asymptote `2.87`, Xvfb/Mesa/WebKitGTK).  
**Честный статус:** Linux/Xvfb и статический аудит не заменяют нативную квалификацию Windows 11 (`96/120/192 DPI`, WebView2, IME) или Windows 10 `W3`. Версии всех активных манифестов оставлены `1.0.1`; `main`, теги `v1.0.0`/`v1.0.1`, lock-файлы, замороженный `crates/tikzarium-app/src/**` и `/roadmap/**` не изменялись.

---

## 1. Коммиты и субагенты

| Коммит | Содержание |
| :--- | :--- |
| `c96c7c9` | Основной срез: `tikzarium-core` (OpenGL 3D `render=4`, защита от `exit 0` без `%PDF-`, `freeglut`/`runtime:` диагностики, `inspect_pdf_page_geometry`), `tikzarium-cli` (`.asy` в `build` и опциональный `Asymptote`/`asymptote.sty` в `doctor`), Tauri IPC (физические `page_width_pt`/`page_height_pt`, раздельная отмена `tz_cancel_active_build(target?)`), `asymptoteCatalogAndPatch.ts` (`ME-L3` + 14 карточек `F1` + `AsymptoteHistoryStack`), `studio-asymptote` чанк и расширенный `AsymptoteWorkbenchModal`. |
| `70f716f` | Исправление `asy_env.probe_error` в `tikzarium-cli`, `rustfmt` и всех `3 P2 + 3 P3` замечаний независимого `review-agent` (+ `invalidateInFlightBuild()` при принятии внешней версии, `ev.isComposing`, `is_finite()` для размеров PDF). |
| `581c8c4` | Финальная строка `rustfmt` в `crates/tikzarium-cli/src/main.rs` и обновление `crates/tikzarium-cli/tests/doctor_unix.rs` (`7 → 8` read-only вызовов из-за опционального `asymptote.sty`). |

**Фактически запущенные субагенты (согласно `AGENTS.md`):**
1. **`Asymptote L3 Domain Author`** — тип `self`, модель `inherit` (`same`), `conversationId: 8f2bb06b-4681-4c3a-ad4d-e403a6106239`, исключительное владение файлами `apps/tikzarium-studio-tauri/src/domain/asymptoteCatalogAndPatch.ts` и `asymptoteCatalogAndPatch.test.ts` (результат проверен ведущим агентом: `6/6` тестов, `tsc --noEmit` 0, интегрировано в `c96c7c9`).
2. **`Wave 1-2 L3 Diff Reviewer`** — тип `research` (read-only `review-agent`), модель `inherit` (`same`), `conversationId: 7de99621-9574-4a2a-835a-27b6ff52c567`, ревью `git diff 6642106..c96c7c9` и инвариантов `66b80ea..c96c7c9`: **0 `P0`/`P1`**, **`3 P2 + 3 P3`** (все устранены в `70f716f`).

---

## 2. Ключевые технические находки и улучшения

1. **OpenGL 3D (`settings.prc=false; settings.render=4;`) и ловушка `exit 0` без PDF:**
   - Под `LIBGL_ALWAYS_SOFTWARE=1 xvfb-run -a` на `shiny239` Asymptote `2.87` успешно рендерит 3D-сферу с освещением (`6` тайлов OpenGL, Ghostscript `.setsafe`, **`27 820` Б**, **`114.98 × 115 pt`**, PDF 1.4).
   - **Без `DISPLAY`** `asy 2.87` печатает `freeglut (asy): failed to open display ''` и завершается с **`RC=0` без создания `figure.pdf`**. В `AsymptoteBuildService::run` добавлена fail-closed защита: если PDF не создан (или не начинается с `%PDF-`) при непустых диагностиках/логе, возвращается `CompileFailure` с извлечёнными `freeglut`/`runtime:` диагностиками.
2. **Физические размеры PDF без новых зависимостей (`Cargo.lock` не изменён):**
   - В `crates/tikzarium-core/src/asymptote.rs` добавлен чистый байтовый сканер `inspect_pdf_page_geometry(pdf: &[u8]) -> Option<(f64, f64)>` (`/CropBox` с откатом к `/MediaBox`, `width.is_finite() && height.is_finite()`).
   - Размеры проброшены через `AsymptoteBuildArtifact::page_size_pt` в `tz_render_asymptote` (`page_width_pt`/`page_height_pt`) и отображаются в заголовке превью в `pt` и `мм` (`formatPhysicalPdfDimensionsRu`).
3. **Паритет `tikzarium-cli` для `.asy`:**
   - `tikzarium-cli doctor` сообщает опциональный статус `Asymptote` и `asymptote.sty` без изменения кода возврата XeLaTeX.
   - `tikzarium-cli build <src.asy> <out.pdf> [--tex xelatex|lualatex|none] [--log file.log]` строго валидирует флаги (отклоняет `--tex pdflatex`, `--tex` на `.tex`, не-`.log`), пишет лог с честным флагом `log_written` и публикует PDF атомарно.
4. **Раздельная отмена TikZ / Asymptote:**
   - `tz_cancel_active_build(target?)` принимает `None | "all" | "tex" | "asymptote"` (`cancel_builds_by_target`), сохраняя ровно **15** IPC-команд.
   - `App.tsx` (кнопка `Стоп` и переключение TeX-движка) передаёт `'tex'`, а `AsymptoteWorkbenchModal` — `'asymptote'`.
5. **Scoped `ME-L3`, проверенная русская `F1` и эргономика мастерской `.asy`:**
   - `asymptoteCatalogAndPatch.ts`: 14 карточек `F1` с проверенными дефолтами Asymptote `2.87` (`settings.render = -1`, `settings.prc = false`, `UNKNOWN` для `graph`/`three`, без выдуманных значений); убрана коллизия алиаса `'Arrow3'` (`arrow` владеет им единолично).
   - Комментарий-/строково-устойчивый лексический сканер (`//`, `/* */`, `"..."`, `'...'` с экранированием, точные UTF-16 оффсеты LF/CRLF, пропуск `foo.size(...)`, честные `OPAQUE`-уведомления для выражений вроде `size(2*w)`), ревизионно-проверенный патчер (`validateAndApplyAsymptoteLiteralPatch`).
   - Детерминированный `AsymptoteHistoryStack` (коалесинг печати в окне `600 ms`, не-коалесируемые `ME-L3` патчи/`Tab`/вставка примеров `F1`, без перезаписи ветки после `Undo`, лимит `100` шагов), синхронный `liveRef.current.history` для быстрого удержания `Ctrl+Z`/`Ctrl+Y`.
   - Компактный `Поиск` / `Переход к строке` (`Ctrl+F` / `Ctrl+G`, `effectiveFindIndex` + `findConfirmedRef` без пропуска первого совпадения), `F1`-панель с вставкой примера, внешний watcher с `baselineSha256`-защитой и `invalidateInFlightBuild()` при принятии диска, защита `ev.isComposing`.
   - В `App.tsx` отфильтрованы `asy-workbench-*` события watcher, чтобы не накапливались в `externalChangesByDocRef`.

---

## 3. Оптимизация чанков Vite (`0` предупреждений, все `< 500 kB`)

| Чанк | До (`6642106`) | После (`581c8c4`) | Комментарий |
| :--- | :---: | :---: | :--- |
| `studio-asymptote-*.js` | — | **`85.64 kB`** (`25.21 kB` gzip) | Изолированный ленивый чанк (`AsymptoteWorkbenchModal` + `asymptoteStudio` + `asymptoteCatalogAndPatch`) |
| `studio-modals-*.js` | `416.99 kB` | **`379.78 kB`** (`-37.21 kB`) | Разгружен после выноса `studio-asymptote` |
| `index-*.js` (eager) | `150.23 kB` | **`150.39 kB`** | Стабилен (`-37.8%` от исходных `241.46 kB`) |
| `domain-ledgers-*.js` | `462.39 kB` | **`462.39 kB`** | Без изменений |

---

## 4. Верификация `shiny239` (`581c8c458b5dd4bedfd151338326e2b8f4056add`)

- **`JOB_ID=tikzarium-v110-581c8c4-20261219`** (`/ext/ruser/sandbox/artifacts/tikzarium-v110-581c8c4-20261219/`, `manifest.sha256`: `36` записей).
- **`scripts/shiny239_qa.sh`: `17/17 = 0`, `FAILURES=0`**.
- **Подтверждённые в логах новые/обновлённые Rust-тесты** (заливка с `ti.mtime = now`, `tar -mxzf`, `touch`):
  - `test asymptote::tests::inspect_pdf_page_geometry_parses_cropbox_mediabox_and_rejects_invalid ... ok`
  - `test asymptote::tests::real_asymptote_safe_mode_pdf_and_diagnostics_when_present ... ok` (включая #6 векторный 3D и #7 OpenGL 3D / `freeglut`!)
  - `test tests::parse_build_args_supports_tex_and_asymptote_with_strict_validation ... ok`
  - `test doctor_reports_present_and_missing_without_installer_invocation ... ok` (8 read-only вызовов, `asymptote.sty (optional):`)
  - `test commands::tests::cancel_builds_by_target_isolates_tex_and_asymptote_jobs ... ok`
- **`tauri_rust_test`:** **`32 passed; 0 failed`** + **`4 passed; 0 failed`**.
- **`frontend_test`:** **`143 passed; 0 failed`**.
- **SHA-256 бинарника Tauri (Linux/Xvfb):** `21b65083ab54f1c2fd8fa814b30833aa4ce2cec5f997b958a3215c49cad11e73`.
- **Дополнительные проверки:**
  - Живой Xvfb OpenGL 3D CLI `.asy`: `Built Asymptote PDF: 27820 bytes (114.98x115.00 pt) in 703.761867ms (-tex none)`, `Pages: 1`, `Page size: 114.98 x 115 pts`, `CLI3D_CLEAN_SRC=YES`.
  - `package_tauri_windows_portable.py --self-test` → `SELF_TEST_PASS`.
  - `qa_ux_f01_f14_audit.py` → `14/14 PASS` (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).
  - `test_qa_cargo_lock.py` → `8/8 OK`.
  - `test_qa_windows_token.py` → `7/7 OK`.
- Временный каталог `/ext/temp/tikzarium-v110-l3-20261219` удалён (`/ext` свободно `54G`).

---

## 5. Честные ограничения и следующие шаги

- **Остаточные риски из `review-agent` (не блокеры):** `penRe` может захватывать `pt`/`bp` смещения в координатах (помечены как `confidence: 'lexical'`); `settings.render = 99` отображается как литерал, но отклоняется при `Применить`.
- **Не заявлено как PASS:** `ME-L4` (двусторонний визуальный canvas для `.asy`), нативная проверка Windows 11 (`asy.exe` / WebView2 / ручной `W3` smoke `v1.0.1`), `Typst / CeTZ` (`NO_TYPST` на `shiny239`), post-`1.0` бэклог (`120/192 DPI`, физический Win10 `W3`, Authenticode).
- **Следующий логический шаг `v1.1.0` (`ST-SCI`):**
  1. Проверка Windows/Linux/macOS CI на `develop` после продвижения этой ветки (при наличии авторизованного `gh` или через GitHub UI) + опциональный `win11-cloud` smoke.
  2. Установка/проверка (только с согласия владельца, без тихой автоустановки) и primary-source аудит **`Typst / CeTZ`** на `shiny239`, либо доработка `penRe` / интерактивных `ME-L3` шаблонов 2D/3D Asymptote.
