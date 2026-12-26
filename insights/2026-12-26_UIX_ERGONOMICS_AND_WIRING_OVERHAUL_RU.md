# Чекпойнт: аудит и переработка UIX, эргономики и сшивки бэкенда TikZarium Studio (`UIX-0…UIX-5` + ревью)

- **Дата:** `2026-12-26`
- **Ветка:** `develop` (база `f20c861`, без слияния в `main`, без `git push`, теги `v1.0.0`/`v1.0.1`/`v1.1.0` и версии манифестов `1.1.0` не изменялись)
- **Диапазон коммитов:** `f20c861..1efda08` (7 коммитов кода + настоящий отчёт)
- **Окружение QA:** `shiny239` (`ruser@10.0.1.239`, Ubuntu 24.04 / kernel `7.0.0-38-generic`, `rustc 1.100.1`, `node v22.23.5`, `npm 10.9.9`, `XeTeX 3.141592653-2.6-0.999995 (TeX Live 2023/Debian)`, Xvfb/Openbox/WebKitGTK, Chromium Playwright)
- **Ограничение квалификации:** прогоны `shiny239` (Linux/Xvfb/Playwright) и статический аудит `qa_ux_f01_f14_audit.py` **не заменяют** нативную квалификацию Windows 11 Pro x64 (`W0/W1/W3/W4`, WebView2/DWM, реальный IME, `96 DPI`) и не подтверждают `120/192 DPI` (`NOT_RUN / post-1.1 backlog`).

## 1. Серия коммитов (`f20c861..1efda08`)

| Коммит | Волна | Ключевые изменения |
| --- | --- | --- |
| `390c869` | `UIX-0` | Восстановлен усечённый до 0 байт `insights/2026-12-19_V1_1_0_ASYMPTOTE_L3_CLI_AND_OPENGL3D_RU.md`, восстановлены 5 повреждённых loose git-объектов (`git fsck --no-dangling` = 0), `scripts/qa_ux_f01_f14_audit.py` переведён на layout-независимые `ev.code` хоткеи (`14/14 PASS`). |
| `6157f21` | `UIX-1` | Исправлены popover компоновки панелей (`layoutPopoverRef`), обрезка `WorkspaceToolsetPopover` на `1024×640`, перехват `Tab`, focus/Escape/IME-ограничения в модалках. Инспектор (`InspectorAndHelpPane.tsx` и `src/components/inspector/*`) перестроен по принципу selection-first выше сгиба (`text-[11px]`, 6 CST-карточек свёрнуты в disclosure, `\pgfdeclarelayer` перенесён во вкладку «Слои», убраны мёртвые кнопки). В `TexSourceEditor.tsx` выстроен порядок панели, `compactMetaPreview` по умолчанию `false`, удалено скрытое destructive adopt по клику на gutter, `navNotice` вынесен из `searchBarOpen`; в `StudioStatusBar` добавлен `ред. #N`. |
| `4910afc` | `UIX-2` | Очищены дубли в `ConnectionsAuditView.tsx`; в `WorkspaceToolsetPopover` / `WorkspaceDomainModeBar` добавлены компактная вёрстка для `640px` и честные бейджи `preview` для `UML 2.5` и `BPMN 2.0`. `CanvasPdfUnderlayLayer.tsx`: безусловный `preserveAspectRatio="xMidYMid meet"`. `CanvasCleanSceneLayer.tsx`: кликабельный 10px hit-path (`data-cst-statement-id`). `CanvasStage.tsx`: тематический стол (`--tz-inset`) и лист (`--tz-canvas-sheet`), корректный учёт кортежа `underlayBoundsCm`, контекстные меню в screen-space HTML (`176×176` при 150% зуме), профиль фигуры в меню «Вид ▾». Из `<header>` на вкладках Doctor/Libraries/UX убраны `.tex`-контролы. Начальная каретка синхронизирована с активной строкой. |
| `616b56b` | `UIX-3` | Запущен чистый Clean-TikZ UX по умолчанию на поверхности Студии без поломки 18 legacy-`n1` тестов: добавлен чистый образец `optics-clean` (`optics_lens.tex`, `0` маркеров `% tikzarium:n1:`), `emitLegacyN1: false` в шаблонах Студии, вставка чистых примитивов через `insertCleanPrimitiveIntoSource`, «Очистить метки» подключён к Rust `tz_plan_tikz_constraint_patch` (`mode: 'clean_legacy_n1'`). В `tex_underlay.rs`: проброс реальных `error_ru` Poppler (`pdftoppm`/`pdftocairo`), `remap_telemetry_node_lines` через sentinel wrapper path. В `scientific_and_samples.rs`: camelCase + UTF-16 IPC DTO для `tz_parse_tikz_cst` и `tz_plan_tikz_constraint_patch`. В `CanvasRelationalSnapOverlay.tsx` и `CanvasStage.tsx`: потребление реальных TeX `telemetryNodes`/`telemetryAxes` и кликабельные `canvas-pdf-hitbox`. `handleDownloadRenderedPdf` переведён на `tauriExportAuthoritativePdf`. |
| `44a1590` | `UIX-4` | Изолирован `active_bpmn_build: Arc<BuildService>` в `state.rs` / `secondary_engines.rs` / `tests.rs` (сборка BPMN не отменяет `.tex` и поддерживает `cancel_builds_by_target("bpmn")`). В `App.tsx` убраны пустые `<Suspense fallback={null}>` вокруг 4 ленивых студий и дублирующая кнопка `← К LaTeX / TikZ` из `<header>`. Добавлены `flex-wrap` в `WorkbenchDependenciesTab.tsx` (Typst «Проверить файлы») и `UmlWorkbenchModal.tsx` (`1024×640`). `Alt+Z` для soft-wrap в `WorkbenchCodeEditor.tsx`. В `UmlWorkbenchModal.tsx`: «Негативные тесты…» скрыты под `devtoolsEnabled`, обработка отмены Save-диалога, проверка `pdftocairoPresent`. В `BpmnWorkbenchModal.tsx`: кнопка отмены `bpmn-cancel-build-btn`, `tauriExportAuthoritativePdf`, fail-closed экспорт SVG при ошибках и показ `nativeResult.diagnostics`. |
| `bd738fa` | `UIX-5` | В `studioMultiDomainOps.ts` добавлены 18 алиасов ТЗ v3.2 §5 (`resolveMultiDomainOperation`); подтверждено точное число операций: **162 канонические** (`64` v1/v2 + `98` multi-domain) + **18 алиасов**. `liveStudioAutomationBridge.ts` и `studioControlApi.ts` автоматически прокидывают `source` в `tikz.*` и коммитят `nextSource` в undoable-транзакцию (с уважением `dryRun: true` и явного `params.source`). Устранён жаргон `web-preview` (`→ браузерный режим`) и добавлены регрессионные гарды в `ergonomicsCssAndJargon.test.ts`. В `InspectorAndHelpPane.tsx` форма ручной вставки сворачивается в `select`/`marquee` при выбранном чистом объекте, но мгновенно разворачивается при выборе инструмента рисования. Актуализированы `apps/tikzarium-studio-tauri/README.md` (`24` IPC, Poppler-only), `docs/ARCHITECTURE.md` (`2026-12-26`, `162` операции + `18` алиасов), `scripts/qa_tauri_playwright_smoke.py` и `rustfmt` в `scientific_and_samples.rs`. |
| `1efda08` | `review-fixes` | Устранены все 5 находок независимого read-only `review-agent` (`1 P1`, `2 P2`, `2 P3`): см. раздел 3. |

## 2. Верификация на `shiny239` (после всех правок)

### Полный прогон `scripts/shiny239_qa.sh --mode full --job-id uix-review-fixes-qa`
- **Итог:** **`FAILURES=0` (`20/20` шагов `exit=0`)**, `SOURCE_SHA=bd738fa94baf66cc9808cc0eaeee2ca52cf13733` (+ незакоммиченный на момент прогона diff `1efda08`).
- **Frontend (`apps/tikzarium-studio-tauri`):**
  - `frontend_npm_ci=0`, `frontend_lint=0` (`0` ошибок `tsc` и React Hooks rules)
  - `frontend_test=0`: **`370/370 pass`** (`0 fail`, `5.44 s`)
  - `frontend_build=0`: **`vite build` за `2.19 s`, `0` предупреждений**, макс. чанк `studio-modals` = **`418.70 kB < 500 kB`**
  - `frontend_playwright_smoke=0`: `PLAYWRIGHT_SMOKE_PASS` (включая `optics_lens.tex`, `0` маркеров `tikzarium:n1:`, layout popover, Инспектор выше сгиба `< 200px`, live API `tikz.style.upsert` + Undo, чистоту `<header>` в Doctor)
- **Общие Rust-крейты (`tikzarium-core`, `tikzarium-extensions`, `tikzarium-cli`):**
  - `rust_shared_fmt=0`, `rust_shared_clippy=0` (`-D warnings`)
  - `rust_shared_test=0`: **`395 passed; 0 failed; 3 ignored`**
- **Нативный хост Tauri (`apps/tikzarium-studio-tauri/src-tauri`):**
  - `tauri_rust_fmt=0`, `tauri_rust_clippy=0` (`-D warnings`), `tauri_rust_build=0`
  - `tauri_rust_test=0`: **`49 + 4 = 53 passed; 0 failed; 0 ignored`** (включая новый тест `utf16_span_replace_refuses_mid_surrogate_and_oob_offsets`)
  - `tauri_xvfb_startup=0`, `tauri_xvfb_viewports=0` (`1180x680, 1366x768, 1024x640`)
  - Бинарник: `584fcec76dfa779d8be0d26d50ac86faee234b9060021cbc9d3211d7ad21fbb3`
- **CLI & TeX/PDF-аудит:** `cli_build_bin=0`, `cli_doctor=0`, `cli_build_quickstart=0`, `cli_build_cyrillic=0`, `cli_build_fontspec_math=0`, `cargo_target_gc=0`.
- **Аудит UX F01–F14 (`scripts/qa_ux_f01_f14_audit.py`):** **`passed_items: 14, failed_items: 0`** (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).

> Примечание о стабильности тестов: один раз при высокой нагрузке на хост (`load average: 4.81`) бенчмарк `10k-line clean TikZ parses in under 150 ms under tsx` превысил порог `250 ms` (`375.7 ms`), при одиночном запуске выполнился за `93.6 ms` и в финальном прогоне `uix-review-fixes-qa` прошёл (`370/370 pass`).

### Визуальный осмотр реального UI (Playwright PNG)
- Волны `UIX-2`..`UIX-4`: проверены скриншоты светлой/тёмной/полуночной тем, доменного бара с бейджами `preview`, чистого старта `optics_lens.tex`, рисования чистого примитива и 4 вторичных студий (`Asymptote`, `Typst/CeTZ`, `UML 2.5`, `BPMN 2.0`).
- Финальный осмотр волны `UIX-5`:
  - `01-final-clean-light.png` (`1360×820`): на `optics_lens.tex` активный объект «Окружность TikZ · tikz» и заголовок выше сгиба (`y = 71.5 px`), ручная вставка свёрнута в `+ Вставить примитив по точным координатам`, в строке каретки `\draw · Окружность (tikz.circle) | PDF: pgfmanual.pdf · стр. 167 · Shift+F1`, в статусе `PDF: не собран (ред. #1)`.
  - `02-final-circle-tool.png` (`1360×820`): после выбора инструмента «Окружность» форма координат (`Центр X`, `Центр Y`, `Радиус`, `✓ Добавить «Круг» в .tex`) сразу раскрывается в Инспекторе.
  - `03-uml-1024.png` (`1024×640`): панель предпросмотра UML 2.5 переносится без наложений и обрезки; дублирующей кнопки `← К LaTeX / TikZ` в `<header>` нет; селектор негативных тестов скрыт.

## 3. Независимое код-ревью (`review-agent`) и исправления (`1efda08`)

Свежий read-only субагент `Independent Code Reviewer` (`research`, модель `inherit`, сессия `747e9c9f-9d04-4166-8dfe-e483884927c5`) проверил весь дифф `f20c861..bd738fa` по правилам `review-agent/SKILL.md` и выявил 5 реальных дефектов — **все 5 исправлены и перепроверены**:

1. **`[P1]` `tex_underlay.rs` — ложная сертификация `dependency_hashes_verified` на ветке `used_driver`:** удалены неиспользуемые переменные `pre_compile_sha`, `canonical_compile_source`, `canonical_project_root`; флаг `dependency_hashes_verified` теперь остаётся строго `false` для `used_driver` (т.к. `build_req` передаёт `project_root: None` без pre/post SHA-256 снимка локальных зависимостей `.dat`/`.csv`/`\input`).
2. **`[P2]` `TexSourceEditor.tsx` — O(N)-сканирование с нуля на каждое нажатие клавиши и сброс каретки при Enter/IME:** `useEffect([activeLine, source])` заменён на эффект по `[activeLine, filename, lineJumpRequest?.nonce]` с `latestSourceRef` и `internalActiveLineRef` (обновление каретки только при внешних переходах/смене документа).
3. **`[P2]` `BpmnWorkbenchModal.tsx` — отсутствие fail-closed блокировки SVG-экспорта при отказе Rust-валидатора:** добавлен `nativeValidationFailed = Boolean(nativeResult && !nativeResult.ok && nativeResultXml === xml)`, блокирующий кнопку `.svg` и `handleExportSvg` с переводом во вкладку «Валидация».
4. **`[P3]` `scientific_and_samples.rs` — молчаливое округление некорректных UTF-16 смещений:** `utf16_to_utf8_byte` переведён на `Option<usize>` с явным отказом (`refusal_ru`) при попадании внутрь суррогатной пары или за конец буфера; добавлен unit-тест `utf16_span_replace_refuses_mid_surrogate_and_oob_offsets`.
5. **`[P3]` `App.tsx` — остаточный `selectedCstStatementId`:** добавлен сброс `setSelectedCstStatementId(null)` в legacy-ветке `handleCreatePrimitive` и обеих ветках `handleInsertPrimitiveFromInspector`.

## 4. Оставшиеся ограничения и следующий шаг

- **Не выполнено в этом цикле (честное раскрытие):**
  - Нативная интерактивная квалификация Windows 11 Pro x64 (`W0/W3/W4`, WebView2, реальный IME) для нового `HEAD` не запускалась; `120/192 DPI` остаются в backlog.
  - На SVG-холсте предварительного просмотра `clean-node` отображается сырой LaTeX (напр. `F_1 (f = 20\,\text{мм})`), пока не собрана PDF-подложка XeLaTeX — это ожидаемое ограничение эскизного слоя.
  - В `tex_underlay.rs` `dependency_hashes_verified` для сборок через `used_driver` честно равен `false` до реализации полноценного pre/post SHA-256 снимка канонических локальных зависимостей.
  - Автоматические тесты на 10k/100k-строчный бюджет задержки ввода `TexSourceEditor` и E2E-тест блокировки SVG в BPMN при `nativeResult.ok === false` остаются полезными дополнительными тестами.
  - В `/ext/temp` на `shiny239` оставлены более ранние чужие каталоги `tikzarium-*` (удалён только созданный этой сессией `/ext/temp/uix5_verify`).
- **Следующая исполняемая задача:** при подготовке следующего релизного кандидата прогнать нативный Windows 11 Pro x64 (`W0/W1/W3/W4`) на актуальном SHA ветки `develop` и/или добавить pre/post SHA-256 валидацию локальных зависимостей для `used_driver`-сборок в `tex_underlay.rs`.
