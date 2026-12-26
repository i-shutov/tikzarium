# Разбор приёмки Win11 VPS `.151` (`d45a782`), исправление 4 дефектов и повторный билд

- **Дата:** `2026-12-26`
- **Стенд:** `VM-15971F09-E44` (`178.171.122.151`, Windows 11 Pro `25H2 build 26200`, `96 DPI / 100%`, RDP `Session 2` `WinSta0\Default`, `MiKTeX 26.5`, `Poppler 26.09.0`, `Asymptote 3.16`, `typst 0.15.1` + оффлайн `@preview/cetz:0.5.3`, `WebView2 159.0.4402.78`).
- **Испытанный коммит (`W0`):** `d45a78263915e4c11554cb0c734436d1112330b2` (код+PDF: `1c278ff8bf7a26914a12886c3a5b2c4245079b49`).
- **Пакет доказательств (`Session 2`):** `TikZarium_W3_d45a782_evidence.zip` (`27 065 080` Б, SHA-256 `0c44bb2e19ad8bc6d811b43917a4e1a4481caf90b60b786bff576cabe898856c`, `testzip() = None`, `60` файлов, `0` symlink/traversal, `ARTIFACT_SHA256.txt` `59/59 OK`, `W3_MANIFEST.sha256` `5/5 OK`).

---

## 1. Контрольные суммы и автоматические ворота `d45a782` на `VM-15971F09-E44`

| Артефакт / проверка | Статус / SHA-256 |
| --- | --- |
| `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip` (`v1.1.0`) | `3ad87e98ba7cbf3ca4fecf6b420f55c14ba223b3befdeb6321096be624750ccf` |
| `tikzarium-studio-tauri.exe` (PE subsystem `2`, GUI) | `f7a17b697b3f71a5d70bdf6e307779230572a5e7e5182ee64c87373ee5bd3c72` |
| `tikzarium-cli.exe` (PE subsystem `3`, CLI) | `fc541fa520649daded30f0c1eafd2ea637a98b7a723438479fdbc4dbbdc6c8b8` |
| `MANIFEST.sha256` | `e58d89ddedba3bf75244a30a710b9fd242aff63ca203c830c232422d352ff1d0` |
| `W0` build + `--audit --run-extracted-cli` | **`PASS`** (`LOCKFILES_UNTOUCHED=OK`, `PASS_HELP_NO_XELATEX_HOSTED_WINDOWS`) |
| `M4 Preflight` | **`PASS`** (`PASS_M4_PREFLIGHT`, `MiKTeX-XeTeX 4.18` / `LuaHBTeX 1.25.7`, `Poppler 26.09.0`, `windows-cyrillic.tex` + `surface-gaussian.tex`) |
| `W4DeployRollback` (`Тест с пробелом`) | **`PASS`** (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`) |
| `tikzarium-cli.exe doctor` | **`PASS`** (`rc=0`, Poppler-only без Ghostscript, `Asymptote 3.16`, `typst 0.15.1` + `CeTZ v0.5.3`, все базовые и опциональные `.sty` `present`) |
| Корпус курсов МГУ (`20` образцов) | **`PASS`** (`20/20`, `56.26s`, `0` failed, `0` real `nullfont`) |
| `LuaLaTeX` / `Asymptote 3.16` / `Typst+CeTZ 0.5.3` / Poppler | **`PASS`** (все `rc=0`, `Точка`/`Кириллица` и `pdffonts` OK, SVG + PNG `300 DPI` валидны) |

---

## 2. Итог интерактивной приёмки `Session 2` (`96 DPI`)

- **Честные ограничения (не заявляются как `PASS`):**
  - `120 DPI (125%)` / `192 DPI (200%)`: **`NOT_RUN / BLOCKED_BY_RDP_SCALING`** (`blocker-rdp-display.png`).
  - Японский / CJK IME: исключён из обязательных ворот `W3` решением владельца `2026-12-23`.
  - Физическое нажатие `Ctrl+K` / `Ctrl+Z` в RU `ЙЦУКЕН` (синтетический ввод computer-use не подтверждает физическую раскладку), точный замер `>= 28×28 px` по растру Win11 и elevated-экземпляр — `NOT_RUN` в данном прогоне.
- **Прошло (`PASS`):**
  - Классический `W3`: `dpi-96.png`, 4 темы, кириллица/латиница + `Undo`, `windows-cyrillic.tex` (`Open → Edit → Undo → Save → XeLaTeX → 6 tools + F1 → Export exported.pdf → Reopen`; `pdf_audit.passed = true`), `surface-gaussian.tex` (`XeLaTeX` + `LuaLaTeX`, `Ctrl+F/H/G`, `Ctrl+Enter`, split/collapse), `Doctor` (`rc=0`, `lualatex.fmt OK`, `pdftoppm`/`pdftocairo` `PRESENT`, `[← В студию]` рядом с `[↻ Повторить проверку]`).
  - `v1.1.0` / `v1.2.0`: шаги `01–07`, `09` (`Научный TikZ`, `CourseSamples` + `data/rabi_time.dat` SHA-256 `08562254084c...` `Актуален`, `SVG` + `PNG 300 DPI`, `⚙ Наборы`, `Asymptote 3.16`, `Typst 0.15.1 + CeTZ 0.5.3`, `UML`, возврат `BPMN → Научный TikZ`).
  - Волны 1–2: `w2-01` (`optics_lens.tex` без `% tikzarium:n1:`, свёрнутые `[Пакеты]`), минимальная Clean-TikZ правка `draw=red` + `Ctrl+Z`, `w2-03` (inline `[▷ Собрать]` / `[↻ Обновить]` рядом с `PDF-подложка`, stale-баннер), `w2-04` (`Генераторы` inline `×` и `Сбросить`, `Проверка TeX` `[← В студию]`).

---

## 3. Выявленные и исправленные 4 дефекта

| # | Приоритет | Дефект (`d45a782`) | Корневая причина | Исправление |
| --- | :---: | --- | --- | --- |
| 1 | `P1` | `surface-scratch.tex:7` классифицирован как внешний `ce-scratch.tex:7` (скрыта кнопка `К строке 7`) | TeX (`max_print_line = 79`) переносит путь длиннее 79 символов (`.../surfa\r\nce-scratch.tex:7:`). `diagnostics.rs` читал строки без склейки переносов; `tex_underlay.rs` не очищал `file` для `wrapper_path`; `normDiagPath` не нормализовал регистр буквы диска / `\\?\` | `unwrap_tex_log_lines` + защита от склейки новой `file:line:error` к предупреждению в [diagnostics.rs](../crates/tikzarium-core/src/diagnostics.rs); сброс `file: None` при `diag_targets_wrapper` в [tex_underlay.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands/tex_underlay.rs); нормализация `\\?\UNC\`, `\\?\` и диска в [nativeBuildGate.ts](../apps/tikzarium-studio-tauri/src/domain/nativeBuildGate.ts) |
| 2 | `P1` | Экспорт `.svg` в `BPMN` не заблокирован при незакрытом `<broken` после `</bpmn:definitions>` | Оба парсера ([bpmnStudio.ts](../apps/tikzarium-studio-tauri/src/domain/bpmnStudio.ts), [bpmn.rs](../crates/tikzarium-core/src/bpmn.rs)) молча делали `break` при отсутствии `>` / незакрытых комментариях/PI/CDATA и не проверяли стек тегов и текст/элементы вне корня `<definitions>` | Введён код ошибки `BPMN-XML-MALFORMED` (в TS и Rust): строгий стек открытых тегов, проверка единственного корня `definitions`, запрет текста/тегов/`CDATA` вне корня, `find_tag_close` с учётом кавычек и запретом `<` внутри тега |
| 3 | `P1` | `D.3.5`: верхняя карточка `PGFPlots` показывала `8.20`/`4.80` вместо `10`/`6` и оставалась `11`/`7` после `2× Ctrl+Z` | `packageCanvasSemantics.ts` зажимал `wCm`/`hCm` до `8.2`/`4.8` без сохранения реальных `axisWidthCm`/`axisHeightCm`, а `InspectorAndHelpPane.tsx` использовал неконтролируемые `<input defaultValue key={objectId}>` (`objectId` не меняется при Undo) | Добавлены `axisWidthCm`/`axisHeightCm` и парсер/патчер `findAxisOptionListSpan` (поддержка однострочных `\begin{axis}...\addplot` и исключение `line width=`) в [packageCanvasSemantics.ts](../apps/tikzarium-studio-tauri/src/domain/packageCanvasSemantics.ts); переведено на контролируемый `axisDraft` с синхронизацией по Undo/Redo и защитой `Escape` от `onBlur`-коммита в [InspectorAndHelpPane.tsx](../apps/tikzarium-studio-tauri/src/components/InspectorAndHelpPane.tsx) |
| 4 | `P2` | `CanvasSelectionQuickBar` был закреплён внизу без `Дублировать`/`Копировать TikZ`/`К строке N`; в `InspectorCleanPrimitiveCard` не было `arrows`/`lineJoin`/`opacity` и были кнопки `24px` | Quick-bar рендерился в нижнем доке вместо плавающего оверлея над выделением; `cleanPrimitiveBridge.ts` не моделировал `line join`/`opacity` и перезаписывал `->` на `-{Stealth}` | Добавлены `line_join`, десятичная валидация `opacity` (fail-closed для `draw opacity=` и `0x0`), сохранение `->`/`<-`/`<->`/`|->` и `duplicateCleanPrimitiveInSource` в [cleanPrimitiveBridge.ts](../apps/tikzarium-studio-tauri/src/domain/tikz-cst/cleanPrimitiveBridge.ts); единая карточка из 7 стилей и кнопки `>= 28×28 px` в [InspectorCleanPrimitiveCard.tsx](../apps/tikzarium-studio-tauri/src/components/inspector/InspectorCleanPrimitiveCard.tsx); плавающий `CanvasSelectionQuickBar` с измерением через `ResizeObserver` в [CanvasStage.tsx](../apps/tikzarium-studio-tauri/src/components/CanvasStage.tsx) и [CanvasSelectionQuickBar.tsx](../apps/tikzarium-studio-tauri/src/components/canvas/CanvasSelectionQuickBar.tsx) |

---

## 4. Независимое ревью и верификация на `shiny239`

- **Независимый `review-agent` (`a5532e43`):** выявлены 1 `P1` (тест `seg1`), 6 `P2` (склейка `file:line:error` к предупреждению, `Escape`→`onBlur`, `draw opacity`, `0x0` в `opacity`, однострочный `axis` + `line width=`, измерение `CanvasSelectionQuickBar` через `ResizeObserver`) и 2 `P3` (объединение дублирующего `<select>` стрелок, запрет `CDATA` вне корня BPMN). **Все 9/9 замечаний исправлены.**
- **`shiny239_qa.sh --mode full` (`win11-w3-fixes-final`):** `19/20 = 0` (`rust_shared_{fmt,test,clippy}=0`, `tauri_rust_{fmt,test,clippy,build}=0`, `tauri_xvfb_{startup,viewports}=0`, `cli_{build_bin,doctor,build_quickstart,build_cyrillic,build_fontspec_math}=0`, `frontend_{npm_ci,lint,build,playwright_smoke}=0`, `cargo_target_gc=0`; единственный сбой `frontend_test` — транзиентный порог CPU `311.8 ms` на `tikzCstContract.test.ts:218`).
- **Повторный запуск фронтенд-тестов:** `npm test` — **`383/383 pass (0 fail)`** (`3.96s`); `tikzCstContract.test.ts` — **`48/48 pass (0 fail)`** (`460 ms`); `RUSTFMT_ALL_OK`.
- **`qa_ux_f01_f14_audit.py`:** **`14/14 PASS`** (`failed_items: 0`).
- **`qa_ui_ergonomics_metrics.py` (5 вьюпортов: `1440×900`, `1360×820`, `1280×800`, `1024×640`, `720×900`):**
  - `overflowX = 0`, `sub24pxTargetCount = 0`, `sub28pxTargetCount = 0`, `pageerrors = []`.
  - `canvas_to_object_action_edge_px = 0.0 px` (`center = 99.6 px` на `1440×900`, `69.9 px` на `720×900`).
  - `inspectorEditableInputsCount = 9` (`N_scroll = 0`), `underlay_to_build_edge_px = 1.6 px`, `J5 = 0.0 px`, `J6 = 6.5 px`.
  - Визуально проверены `metrics-1440x900-light.png` и `metrics-1024x640-light.png`: плавающий `CanvasSelectionQuickBar` и 7-атрибутный `InspectorCleanPrimitiveCard` не перекрывают выделенную окружность и ручки и не обрезаются.

---

## 5. Следующий шаг

Пересобрать обновлённый точный коммит на `VM-15971F09-E44` (`W0` + `M4` + `W4` + `W3 PrepareWorkspace`) и выполнить короткий прицельный 4-пунктовый ретест (`WIN11_RETEST_4_FIXES_BRIEF_RU.md`) в активной RDP `Session 2` (`96 DPI`).
