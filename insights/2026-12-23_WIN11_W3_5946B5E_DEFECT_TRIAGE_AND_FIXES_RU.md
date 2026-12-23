# Разбор интерактивной приёмки Win11 `W3` (`5946b5e`), исправление 5 дефектов, шрифтов и исключение японского IME

Дата: `2026-12-23`
Входной пакет: `TikZarium_W3_5946b5e_evidence.zip` (SHA-256: `925c567c7b1f2f9029d8332aa32b9052d0da5d739ade5a52f7a92cef0660a83`, `SourceSha = 5946b5e3f8c432e95f2a12af34377bd509331556`, `VM-15971F09-E44`, Windows 11 Pro `build 26200`, `RDP Session 2`, `96 DPI`, `MiKTeX 26.5`, `Asymptote 3.16`, `Typst 0.15.1 + CeTZ 0.5.3`).

> [!IMPORTANT]
> **Решение владельца (`2026-12-23`):** проверка **японского / CJK IME** (`ime-composition.png`, `ime_composition_confirmed`) исключена из активных ворот `W3` (`v1.1.0+`). Вместо неё в Блоке C проверяется чистый ввод кириллицы/латиницы и откат `Ctrl+Z`. Историческое свидетельство `v1.0.0` (`a878b3ac`) сохранено без изменений.

---

## 1. Подтверждённые и исправленные дефекты (`5946b5e`)

| № | Приоритет | Дефект в `W3` (`5946b5e`) | Коренная причина | Исправление |
|---|---|---|---|---|
| 1 | **`P0`** | **Пустой экран при возврате в LaTeX/TikZ** (`09-blank-after-return.png`, `09-blank-reproduced.jpg`) | Воспроизведено через Playwright на `shiny239`: **`Minified React error #300`** (`ROOT_HTML_LEN: 0`). В [BpmnWorkbenchModal.tsx](../apps/tikzarium-studio-tauri/src/components/BpmnWorkbenchModal.tsx) `useMemo` (`shapeKindById`) вызывался **после** `if (!open) return null;`. | `useMemo` перенесён до раннего `return null`. Дополнительно добавлен корневой [StudioErrorBoundary.tsx](../apps/tikzarium-studio-tauri/src/components/StudioErrorBoundary.tsx) (обёртка в `main.tsx`) с экраном восстановления вместо пустого окна. |
| 2 | **`P1`** | **«Всратые шрифты» на Windows 11 `96 DPI`** (`dpi-96.png`, `01-shell-sci-tikz.png`, `06-typst-cetz-build.png`) | `--font-mono` начинался с `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace` — на Windows 11 ни один из них не установлен, WebView2 падал в тонкий **`Courier New`**. `<body class="antialiased">` гасил ClearType. В SVG были захардкожены `"JetBrains Mono, monospace"` / `"monospace"`. `StudioStatusBar` использовал `font-mono` для русского текста. Окно `1440×900` слегка подрезало низ статус-бара за таскбаром RDP. | В [index.css](../apps/tikzarium-studio-tauri/src/index.css) заданы нативные стеки Windows 11 (`"Segoe UI Variable Text", "Segoe UI", ...` и `"Cascadia Mono", "Cascadia Code", "Consolas", ...`), `-webkit-font-smoothing: auto`. Убран `antialiased` в [index.html](../apps/tikzarium-studio-tauri/index.html) (возвращён ClearType). SVG-атрибуты `fontFamily` в `CanvasStage`, `UmlWorkbenchModal`, `PdfManualAnchorModal`, `ScientificNotationsAndOutlinerModal` переведены на `var(--font-mono)` / `var(--font-sans)`. Убран `font-mono` со `StudioStatusBar`. Стартовый размер окна в `tauri.conf.json`: `1360×820`. |
| 3 | **`P1`** | **Дубль карточки `LuaLaTeX` `Fatal error occurred`** (`d2-lua-error-duplicate.jpg`) | `LuaLaTeX` переносит строку лога на 79-м символе (`==> Fatal error occurred, no output PDF file produc`), обходя точную проверку `"fatal error occurred, no output pdf file produced"`. | Уточнена проверка в [tex_underlay.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands/tex_underlay.rs) и [nativeBuildGate.ts](../apps/tikzarium-studio-tauri/src/domain/nativeBuildGate.ts) (`==> fatal error occurred` или `fatal error occurred, no output pdf`). Добавлены unit-тесты с точной 79-символьной строкой. |
| 4 | **`P1`** | **`К строке 7` оставлял начало строк и `\` скрытыми** (`d2-error-line7.png`) | `App.tsx` передавал в `TexSourceEditor` только `setActiveLine(ln)`; повторный клик при уже активной строке `7` не вызывал `jumpToPhysicalLine(7)` и не сбрасывал `scrollLeft = 0`. | Добавлен явный сигнал `lineJumpRequest: { line, nonce }` в `App.tsx` → `TexSourceEditor.tsx` (для `К строке N`, `handleFocusFirstDiagnostic`, дочерних файлов и таблицы объектов) с повторным сбросом `scrollLeft = 0` в `requestAnimationFrame`. |
| 5 | **`P1`** | **Образцы курсов не находились из portable-каталога, `.dat` не копировался и SHA-256 не был виден** (`02-course-samples-missing.png`, `02-course-build-missing-dat.jpg`) | `find_courses_corpus_dir()` не искал `kit/fixtures/courses-tikz`; `PrepareWorkspace` не копировал корпус в `w3-rdp\fixtures\courses-tikz`; рабочая копия не хранила `resourceBaseDir` (ни `tz_inspect_data_dependencies`, ни сборка до сохранения, ни `Save As` не видели `data/rabi_time.dat`); карточка зависимостей была только во вкладке `Слои`. | `scientific_and_samples.rs` проверяет также `kit/fixtures/courses-tikz`; `PrepareWorkspace` копирует корпус в `w3-rdp\fixtures\courses-tikz`. Добавлены `source_dir` в `PdfUnderlayRenderRequest` (`tex_underlay.rs`), `copy_safe_relative_resources` (`documents.rs` + расширенные unit-тесты) с усилениями после `review-agent`: проверка symlink на всех промежуточных каталогах источника и назначения + `canonicalize`/`starts_with`, одноразовый `File::open` с ограниченным чтением `.take(MAX+1)`, дедупликация, лимиты `64` файла / `10 MiB` на файл / `32 MiB` суммарно, `persist_noclobber`. В `SpecimenDocument`/`App.tsx` добавлен `resourceBaseDir` (сброс при сохранении, приоритет родителя `nativeFilePath` при повторном `Save As`, удалён избыточный stale-closure вызов refresh) и авто-обновление SHA-256. Карточка `InspectorDataDependenciesCard` теперь отображается и на вкладке `Свойства` по умолчанию. |

---

## 2. Исключение японского IME (`2026-12-23`)

Обновлены (без изменения исторических отчётов `v1.0.0`):
- [Invoke-TikZarium-Tauri-W3-Interactive.ps1](../scripts/workstation/windows10/Invoke-TikZarium-Tauri-W3-Interactive.ps1) (UTF-8 BOM + CRLF, `7` обязательных файлов вместо `8`, `6` булевых проверок, копирование `fixtures\courses-tikz` в `PrepareWorkspace`, `SelfTest` `PASS_W3_SELFTEST`);
- [WIN11_F1B_CODEX_W3_BRIEF_RU.md](../docs/WIN11_F1B_CODEX_W3_BRIEF_RU.md) (`MiKTeX 26.5`, `Asymptote 3.16`);
- [WIN11_W3_TESTER_BRIEF_RU.md](../docs/WIN11_W3_TESTER_BRIEF_RU.md);
- [WINDOWS_PREREQUISITES_RU.md](../docs/WINDOWS_PREREQUISITES_RU.md);
- [PRODUCT_SPEC.md](../docs/PRODUCT_SPEC.md).

---

## 3. Верификация исправлений (`shiny239` + локальные проверки)

Независимое ревью `review-agent` (`884e833d-095a-4226-a89a-0b5d49b5ad2b`): все 4 находки (`1 P1`, `2 P2`, `1 P3`) закрыты; все 4 манифеста остались `1.0.1`, `Cargo.lock` и защищённые пути не изменены; хуков после раннего `return null` в `*WorkbenchModal.tsx` не осталось.

Дополнительно в `documents.rs` добавлены `#[allow(clippy::too_many_arguments)]` на `tz_save_document` (без изменения плоского IPC-контракта Tauri) и `pub(super)` для `MAX_COPIED_RESOURCE_BYTES` (используется в `commands/tests.rs`), файлы выровнены `cargo fmt --all`.

- **Полный QA `shiny239`** (`job_id=tikzarium-w3-fixes-final-20261223`, база `34b522d`): **`19/19 = 0`, `FAILURES=0`** (`frontend_*`, `rust_shared_*`, `tauri_rust_fmt/test/clippy/build`, `tauri_xvfb_startup/viewports`, `cli_*`, `cargo_target_gc`).
- **Python-аудиты (`shiny239`)**:
  - `scripts/tools/test_release_1_0_docs_and_w2_focus.py`: `7/7 OK`;
  - `extensions/qa/verify_catalog.py`: `accepted: true, manifest_count: 11, matrix_rows: 20, bound_rows: 11, fixture_bindings: 5, errors: []`;
  - `scripts/qa_ux_f01_f14_audit.py`: `14/14 passed, 0 failed` (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).
- **Playwright-регрессия (`shiny239`, `vite preview`, `1360×820`)**:
  - `--font-mono`: `"Cascadia Mono", ...`; `--font-sans`: `"Segoe UI Variable Text", ...`; `body.antialiased = false`; `footer.font-mono = false`;
  - маршрут `Все модули → Asy → Typst → UML → BPMN → Научный TikZ → К LaTeX / TikZ`: `errors=0`, `root_len=118061`, `domain_bar_after=0`;
  - горизонтальный скролл при переходе к строке `7` (`tex-body-textarea`, `wrap=off`): `scrollLeft: 200 → 0` (первый и повторный переход к той же строке `7`, `selectionStart: 183`, `errors=0`).
- **Локальная гигиена**: `Invoke-TikZarium-Tauri-W3-Interactive.ps1` (`BOM=True`, `CRLF=True`, `PASS_W3_SELFTEST`), остальные 29 файлов — чистый UTF-8 без BOM.

---

## 4. Что прошло на `5946b5e` (не сломалось)

- `dpi-96.png` + 4 темы, однострочная шапка, `UX-WS-01` (скрытая полоса доменов по умолчанию).
- Полный маршрут `D.1` на `windows-cyrillic.tex`: `Open → Edit → Undo → Save → XeLaTeX Build → 6 tools + F1 → Export → Reopen`, `stale` блокирует экспорт.
- `D.2`/`D.3`: 3D `XeLaTeX`/`LuaLaTeX` без консоли, `Ctrl+F/H/G`, `Split`, `Doctor` (`windows x86_64`, `lualatex.fmt OK`), Undo `PGFPlots` `10cm↔11cm`, `6cm↔7cm`.
- `v1.1.0` / `v1.2.0`: экспорт `PDF`/`SVG`/`PNG 300 DPI`, `Asymptote 3.16`, `Typst 0.15.1 + CeTZ 0.5.3`, `UML` (`ME-L3` + Undo), `BPMN` (`Ctrl+K` поверх верстака).

## 5. Открытый пункт (`BLOCKED_BY_RDP_SCALING`)

- `125% (120 DPI)` и `200% (192 DPI)` по-прежнему недоступны внутри обычной RDP-сессии Windows 11 (`Параметры дисплея невозможно изменить во время удалённого сеанса`). Для их приёмки требуется консоль гипервизора (VNC) либо `.rdp`-подключение с `desktopscalefactor:i:125` / `desktopscalefactor:i:200`.
