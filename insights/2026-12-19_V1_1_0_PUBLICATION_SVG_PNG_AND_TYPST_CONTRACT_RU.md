# TikZarium Studio `v1.1.0` (`ST-SCI`) — Авторитетный публикационный экспорт SVG/PNG, контракт `TypstEnvironment` и точность Asymptote `ME-L3`

Дата: `2026-12-19`
Ветка: `feat/v1.1.0-publication-export-and-typst-contract` (от `develop` @ `9d9e20d095b32af305a07afdb2b7f6c93e10b97b`)
База релиза `v1.0.1`: `66b80eaf34a0c5a79b8153583e37a301d2bccf14` (не затронута; `main` и теги `v1.0.0`/`v1.0.1` не изменялись)

## 1. Коммиты ветки

| Коммит | Содержание |
| --- | --- |
| `05c2e6163cd658b50ac4cfe1b3f68f5880bea068` | `publication_export.rs`, `typst_discovery.rs`, 16-я IPC-команда `tz_export_publication_graphic`, UI-экспорт SVG/PNG в TikZ/PGFPlots и Asymptote, `ME-L3` precision + `Ctrl+/` + вкладка `Diff`, статус `UNVERIFIED` в Doctor |
| `cf9e9ab01983eea8755a6b4502c1b50640031db2` | Закрытие `1 P1 + 3 P2` замечаний независимого ревью + `OwnedExportChild` drop-guard |
| `5a9f282605812a7fb379832f52491b096034104b` | 7 переносов строк `rustfmt` в `publication_export.rs`, `typst_discovery.rs`, `commands.rs` |

## 2. Запущенные субагенты (`AGENTS.md`)

| Роль | Тип | Модель | Conversation ID | Область / результат |
| --- | --- | --- | --- | --- |
| `Asymptote L3 Precision Author` | `self` | `inherit` (`same`) | `da6c6343-2d6f-44de-9357-a3a916db3163` | Уточнение сканера `pen-linewidth` (`+`-смежность и `linewidth(...)`, отклонение координат `(3pt, 1.5pt)`), `settings.render = 99` → `OPAQUE`, `toggleAsymptoteLineComments` (`Ctrl+/`) в `asymptoteCatalogAndPatch.ts` и тестах |
| `PubExport & Typst Diff Reviewer` | `research` | `inherit` (`same`) | `49c66437-5aa2-49c3-933d-c272c049110d` | Независимое read-only ревью `git diff 9d9e20d..05c2e61`; подтверждены все инварианты vs `66b80ea`, найдено `1 P1 + 3 P2` (все исправлены в `cf9e9ab`) |

## 3. Архитектурные и эргономические изменения

### 3.1. Авторитетный публикационный экспорт SVG/PNG (`crates/tikzarium-core/src/publication_export.rs`)
- Экспорт векторного **SVG** (`pdftocairo -svg`, кривые `<path>` без зависимости от установленных шрифтов) и растрового **PNG** (`pdftoppm -png -r 300|600`) из реально скомпилированного PDF (одна первая страница).
- **Усиленный fail-closed аудит безопасности SVG (`audit_safe_publication_svg`)** после `P1`-находки ревью (`cf9e9ab`):
  - Проверка inline event-обработчиков с разделителями `/`, `"`, `'`, пробелами (`has_inline_event_handler`).
  - Декодирование XML-сущностей и удаление управляющих символов перед проверкой схем URI.
  - Блокировка SMIL (`<animate`, `<set`, `<animatetransform`, `<animatemotion`), `<?xml-stylesheet`, `@import`, `url(//`, `ftp://`, `file://`, `data:image/svg+xml`, `data:application/xhtml+xml`, `data:text/xml`, а также пробельно-терпимого `href = "//..."`.
  - Покрыто 19 негативными векторами в тесте `audit_safe_publication_svg_accepts_cairo_and_blocks_active_or_remote_content` и живым тестом `live_publication_svg_and_png_export_when_tools_present`.
- **`OwnedExportChild` drop-guard** для безопасного завершения дочернего процесса при таймауте/отмене.
- **16-я Tauri IPC-команда `tz_export_publication_graphic`** (`commands.rs`, `lib.rs`, `tauriNativeBridge.ts`):
  - Ограничение входного PDF (`MAX_PUBLICATION_EXPORT_BYTES = 32 MiB`, `P2`-фикс ревью) до записи `source.pdf`.
  - Проверка совпадения расширения, формата и актуальности PDF (`export_publication_graphic_rejects_stale_extension_mismatch_and_non_pdf`, `export_publication_graphic_real_svg_and_png_when_tools_present`).
  - Подключено одновременно в `PublicationExportModal` (TikZ/PGFPlots) и `AsymptoteWorkbenchModal` (Asymptote): кнопки `SVG`, `PNG 300 DPI`, `PNG 600 DPI`.
- `discover_pdftocairo` намеренно вынесен за пределы замороженной структуры `TexEnvironment` (совместимость с `crates/tikzarium-app/src/tex_discovery.rs`).

### 3.2. Read-only контракт обнаружения `Typst` (`crates/tikzarium-core/src/typst_discovery.rs`)
- Структура `TypstEnvironment` и функция `inspect_typst_version` (уважающая `TIKZARIUM_TYPST` без скрытого fallback, ноль `unsafe`, проверка на подменённый бинарник в `inspect_typst_version_accepts_typst_and_rejects_imposter`).
- Подключено к `tz_runtime_info` (`pdftocairo_present`, `typst_present`, `typst_version`), `tz_doctor_environment` и `tikzarium-cli doctor` без дополнительных вызовов `kpsewhich`.
- На `shiny239` инструмент `typst` **не установлен** и честно отображается как `not installed` (никакой тихой автоустановки).

### 3.3. Точность Asymptote `ME-L3` и эргономика редактора
- `pen-linewidth`: сканер требует `+`-смежность и `linewidth(...)`, отклоняет координаты `(3pt, 1.5pt)`; валидатор единиц выровнен со сканером (`pt|bp`, либо голое число при `literal.unit === ''`, `P2`-фикс ревью).
- Невалидное значение `settings.render = 99` переводит параметр в честный режим `OPAQUE`.
- Переключение однострочных комментариев `Ctrl+/` (`toggleAsymptoteLineComments`).
- Вкладка `Изменения (Diff)` в `AsymptoteWorkbenchModal` (`computeAsymptoteLineDiff` в `asymptoteStudio.ts`); вычисление `useMemo` закрыто условием `!open || !drawerOpen || drawerTab !== 'diff'` (`P2`-фикс ревью).
- В `ConnectionsAuditView.tsx` добавлен явный статус `UNVERIFIED`.

## 4. Результаты проверок

### 4.1. Локальные фронтенд-проверки (на `cf9e9ab`; в `5a9f282` менялись только 3 `.rs` файла)
- `npm test`: `148/148 PASS`
- `npm run lint` (`tsc --noEmit`): `0`
- `npm run build`: `1.23s`, `0` предупреждений, все чанки `< 500 kB` (`studio-asymptote` `96.80 kB`, `studio-modals` `381.84 kB`, `index` `152.15 kB`, `domain-ledgers` `462.39 kB`).

### 4.2. Полный прогон `shiny239` (`JOB_ID=tikzarium-v110-5a9f282-20261219`, `SOURCE_SHA=5a9f282605812a7fb379832f52491b096034104b`)
- Среда: `shiny 7.0.0-38-generic`, `rustc 1.100.1`, `cargo 1.100.1`, `Node v22.23.5`, `npm 10.9.9`, `XeTeX 3.141592653-2.6-0.999995 (TeX Live 2023/Debian)`, `asy 2.87`, `/usr/bin/pdftocairo`.
- **`shiny239_qa.sh`: `17/17 = 0`, `FAILURES=0`** (`frontend_npm_ci`, `frontend_test`, `frontend_lint`, `frontend_build`, `rust_shared_fmt`, `rust_shared_test`, `rust_shared_clippy`, `tauri_rust_fmt`, `tauri_rust_test`, `tauri_rust_clippy`, `tauri_rust_build`, `tauri_xvfb_startup`, `tauri_xvfb_viewports`, `cli_doctor`, `cli_build_quickstart`, `cli_build_cyrillic`, `cli_build_fontspec_math`).
- Собранный Tauri debug-бинарник: `/ext/ruser/sandbox/cache/cargo-target/tikzarium/debug/tikzarium-studio-tauri`, SHA-256 `d9520a7087b54aaa2ba145635b85bf5f6c3d4ea8f56e5fbeea7188ab070ca958`.
- Ключевые тесты в логах:
  - `rust-shared-test.log`: `audit_safe_publication_svg_accepts_cairo_and_blocks_active_or_remote_content ... ok`, `inspect_typst_version_accepts_typst_and_rejects_imposter ... ok`, `live_publication_svg_and_png_export_when_tools_present ... ok` (в т.ч. `tikzarium-core`: `89 passed; 0 failed; 1 ignored`).
  - `tauri-rust-test.log`: `export_publication_graphic_rejects_stale_extension_mismatch_and_non_pdf ... ok`, `export_publication_graphic_real_svg_and_png_when_tools_present ... ok` (`34 passed; 0 failed` + `4 passed; 0 failed`).
  - `frontend-test.log`: `148 pass / 0 fail`.
  - `cli-doctor.log`:
    - `Asymptote (optional v1.1.0): present (/usr/bin/asy, Asymptote version 2.87 [(C) 2004 Andy Hammerlindl, John C. Bowman, Tom Prince])`
    - `asymptote.sty (optional): present (/usr/share/texmf/tex/latex/asymptote/asymptote.sty)`
    - `Poppler SVG vector (pdftocairo, optional): present (/usr/bin/pdftocairo)`
    - `Typst (optional v1.1.0 ST-SCI): not installed`
- Дополнительные гейты:
  - `cargo check --locked -p tikzarium-app`: `exit 0` (только существующие предупреждения `float_literal_f32_fallback` в замороженном legacy `egui`).
  - `package_tauri_windows_portable.py --self-test`: `SELF_TEST_PASS` (`fe6373780ebbd117d0d853cf7ac96f80e33045f3e3a4324568d44a12a0fd2bce`).
  - `qa_ux_f01_f14_audit.py`: `VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10` (`14 passed / 0 failed`).
  - `test_qa_cargo_lock.py`: `8/8 OK`.
  - `test_qa_windows_token.py`: `7/7 OK`.
- Временный каталог `/ext/temp/tikzarium-v110-pub-20261219` на `shiny239` удалён; артефакты сохранены в `/ext/ruser/sandbox/artifacts/tikzarium-v110-5a9f282-20261219/`.

## 5. Честные ограничения и следующий исполнимый шаг
- Проверки `shiny239` (Ubuntu Linux / Xvfb / WebKitGTK) подтверждают кросс-платформенную сборку и регрессию, но **не заменяют** нативную квалификацию Windows 11/10 (`WebView2`, DWM DPI `120/192`, реальный IME).
- `Typst` на `shiny239` остаётся `NOT_INSTALLED` (контракт обнаружения готов, runtime-проверка отложена до явного разрешения владельца на установку бинарника/пакетов CeTZ).
- Замороженные артефакты не изменялись: версии всех 4 активных манифестов остаются `1.0.1`, `Cargo.lock` / `package-lock.json` / `crates/tikzarium-app/src/**` / `roadmap/**` без диффа к `66b80ea`.
- **Следующий шаг:**
  1. На `develop`: после явного согласования установки `typst` (+ CeTZ) на `shiny239` — реализовать вертикаль `Typst/CeTZ` (`typst compile --format pdf`, адаптер предпросмотра, `F1`-каталог); альтернативно — расширить рабочее пространство Asymptote (галерея научных шаблонов и многофайловые `.asy`-проекты с отслеживанием зависимостей).
  2. На `win11-cloud`: ручной интерактивный `W3` smoke для `v1.0.1` / текущего `develop` с проверкой `asy.exe` и `pdftocairo.exe`; в post-`1.0` бэклоге остаются `120/192 DPI`, физический Windows 10 `W3` и Authenticode.
