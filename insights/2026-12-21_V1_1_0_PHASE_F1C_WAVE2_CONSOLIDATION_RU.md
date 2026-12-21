# Чекпойнт фазы `Ф1C` (Волна 2): консолидация `ST-SCI`, `SC4–SC6`, `MOD-01/02/14/16`, `LuaLaTeX #65/#68/#86` и проверка на `shiny239`

- **Дата:** `2026-12-21`
- **Ветка интеграции:** `feat/v1.1.0-f1c-wave2-complete` → fast-forward в локальный `develop` (база: `2499f49`, `main`/`v1.0.1` не затрагивались)
- **Кодовый SHA прогона `shiny239`:** `3879adb508b181d4dceb8b1db997e818a4ccbdce` (`3879adb`)
- **`JOB_ID` на `shiny239`:** `tikzarium-f1c-w2-3879adb-20261221`
- **Пост-smoke правка шаблона:** исправлен перенос `split` внутрь `fill between[of=A and B, split]` в `apps/tikzarium-studio-tauri/src/domain/figureCollectionCatalog.ts` (перепроверено `figureCollectionCatalog.test.ts`, `tsc --noEmit` и `xelatex -no-shell-escape`, `Pages=1`)

## 1. Выполненные коммиты Волны 2 (`2499f49..HEAD`)

1. **Wave 2A (`3cb3f1c`)** — адаптеры научной глубины `SC4–SC6`:
   - `tikz-intersections` (`SC-GEO-002`), `tikz-dimline` (`SC-GEO-009`/`SC-UI-008`), `split`/`segmentStyle` на `pgfplots-fillbetween` (`SC-GEO-005`), UI `tip`/`length`/`width` на `clean-arrow` через `extractBalancedBrackets` (`SC-PATH-009`).
   - Защита относительных координат `+/++` (`hasRelativeCoords`, `SC-PATH-004`) и отслеживание опций `\begin{scope}[...]` (`enclosingScopeTransform`, `SC-PATH-006`).
   - `scanAxisSeriesLiterals`/`patchAxisSeriesLiteralInSource` (`SC-PLOT-006`), `scanDeclaredPgfMathFunctions`/`scanDeclaredFunctionCalls`/`patchDeclaredFunctionCallLiteralArgInSource` (`SC-MATH-002/003`), `scanSimpleForeachLoops`/`patchSimpleForeachBoundsInSource` (`SC-MATH-004/005`), `InspectorScientificAdaptersCard.tsx`.
2. **Wave 2B (`51e8a1c`)** — неблокирующий анализ и виртуализация (`MOD-10` partial, `SC-PERF-001`, `SC-PLOT-012`):
   - `texAnalysis.worker.ts` + `texAnalysisWorkerClient.ts` с проверкой `revision`/`digest`.
   - `O(N)` `downsamplePlotCoordinatesForPreview(coordsText, 512)` в `parseSampleSeriesForAxis`.
   - Двойная виртуализация `bodyGutter` + `bodyBackdrop` (`TexEditorVirtualWindow.ts`) для буферов `> 300` строк (`!softWrap`).
3. **Wave 2C (`7c9f55f`)** — `SourceTransactionStore` (`MOD-01`) и рамки приёмки `U-G5` (`MOD-16`):
   - `sourceTransactionStore.ts` подключён в `App.tsx` через `txState`/`txStateRef` (`pushSourceChange`, `handleUndo`, `handleRedo`, `RevisionHistoryDiffModal`, `formatOnSave`, reload from disk, `.tikzproj`).
   - `ViewportFrameBar.tsx` (`fluid`, `1024x640`, `1180x680`, `1366x768`, `1920x1080`) встроен в поповер компоновки и `StudioCommandPaletteActions.ts` (без `overflow-x-auto` на `<header>`).
4. **Wave 2D (`899c732`)** — навигатор `SCI142/AI88` (`MOD-14`), `LuaLaTeX #65/#68/#86`, ленивые модалки (`MOD-02/03`), `SC-DATA-005` и синхронизация реестров:
   - `analyzeTexDiagnostics(source, activeEngine)` предупреждает `ENGINE-LUA-ONLY` для `graphdrawing`/`\usegdlibrary`, `tkz-elements`/`\begin{tkzelements}` и `lua-tikz3dtools` под `xelatex`, подавляет под `lualatex`.
   - `figureCollectionCatalog.ts` + `FigureCollectionExplorerModal.tsx` (`88` `AI88`: `85 XeLaTeX + 3 LuaLaTeX #65/#68/#86`, `103` требования `SCI142` по корпусу `142 = 100 AK + 42 Sarov`), явная кнопка переключения на `LuaLaTeX` без скрытого fallback.
   - `svgExportMarkup.ts` + `React.lazy` для `NewDocumentTemplateModal`, `PublicationExportModal`, `RevisionHistoryDiffModal`, `WorkspaceSnippetsAndOsModal`, `FigureCollectionExplorerModal` (`MOD-02`).
   - `CanvasOverlayWidgets.tsx` (`MOD-03`), бейдж внешнего файла и блокировка ошибочного прыжка в активный буфер (`SC-DATA-005`), `\fill`/`\filldraw` поддержка в `parseIntersectionsFromCommand` и `scanPathStatementsWithOffsets`.
   - `requirementsLedger.ts` (`MOD`: **`18 implemented / 2 partial [MOD-03, MOD-10] / 0 proposal`**), `insightsAndPlans.ts`, `docs/PRODUCT_SPEC.md`, перегенерация `docs/REQUIREMENTS_AND_FE_LEDGER_RU.md` и `docs/INSIGHTS_AND_PLANS_RU.md` (UTF-8 LF, `0` CRLF, `0` control-символов).
5. **Исправления независимого `review-agent` (`3879adb`)**:
   - `[P1]` `TexSourceEditor.tsx`: убран цикл сброса прокрутки виртуального окна при изменении `startIdx`/`endIdx`.
   - `[P2]` `TexSourceEditor.tsx`: чтение живого `bodyTextareaRef.current?.scrollTop` внутри `requestAnimationFrame`.
   - `[P2]` `App.tsx`: перенаправление открытия рабочей копии из `FigureCollectionExplorerModal` через `DirtyDocumentGuardModal` с отложенным явным переключением движка (`pendingEngineSwitchRef`).
   - `[P2]` `InspectorScientificAdaptersCard.tsx`: добавлено поле `line width` для `SC-PLOT-006`.
   - `[P2]` `insightsAndPlans.ts`: исправлен литерал `'\\foreach'` (убран сырой байт `0x0C`).
   - `[P3]` `App.tsx` + `texAnalysisWorkerClient.ts`: сброс `workerDiagnostics` при смене документа/движка, `terminate()` + сброс `workerInstance` при `onerror` и отклонение `pending` при `onmessageerror`.

## 2. Доказательная верификация (`3879adb` на `shiny239` + локальные проверки)

- **Окружение `shiny239`:** Ubuntu 24.04 x86_64 (`Linux 7.0.0-38-generic`), `rustc 1.100.1`, `Node v22.23.5`, `TeX Live 2023/Debian`.
- **`shiny239_qa.sh` (`TIKZARIUM_REQUIRE_REAL_TEX=1`, `ASY=1`, `TYPST=1`):** **`17/17 = 0`** (`FAILURES=0`).
- **`cargo check --locked -p tikzarium-app`:** **`exit 0`** (legacy warnings `float_literal_f32_fallback` без ошибок).
- **`qa_courses_tikz_corpus.py`:** **`20/20 PASS`** (`8.0s`).
- **`extensions/qa` (Linux):** **`29/29 OK`** (`0.148s`).
- **Real `XeLaTeX` smoke (`-no-shell-escape -halt-on-error`, `Pages=1`):** `xe_dimline`, `xe_intersections`, `xe_fillbetween_split`, `xe_pgfmath_foreach`, `xe_arrows_meta` (**`5/5 PASS`**) + исправленный шаблон `AI88 #50` (`fill between[of=A and B, split]`, **`Pages=1`**).
- **Real `LuaLaTeX` smoke (`-no-shell-escape -halt-on-error`, `Pages=1`, из `figureCollectionCatalog.ts`):** `AI88 #65` (`tkz-elements`), `AI88 #68` (`graphdrawing`) (**`2/2 PASS`**).
- **`kpsewhich lua-tikz3dtools.sty`:** **`ABSENT_HONEST`** (ожидаемо отсутствует в TeX Live 2023; автоустановка не выполняется).
- **`qa_ux_f01_f14_audit.py` (`--suite-a-dir`):** **`14/14 PASS`** (`failed_items: 0`, `VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).
- **Фронтенд (локально + `shiny239`):** `190/190` unit-тестов, `tsc --noEmit = 0`, `vite build = 0` (`0` warnings, макс. чанк `375.51 kB`, `studio-explorer` `20.51 kB`, `texAnalysis.worker` `18.97 kB`).
- **Манифесты:** все 4 версии сохранены на **`1.0.1`**; защищённые пути (`crates/tikzarium-app/src/**`, `roadmap/**`, lockfiles, `TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`) не изменены.
- **Очистка:** `/ext/temp/tikzarium-f1c-w2-20261221` удалён (`STAGE_REMOVED_OK`).

## 3. Честные границы и открытый хвост

- Прогон `shiny239` (Linux/Xvfb/TeX Live 2023) не заменяет нативную квалификацию Windows 11/10.
- Открытыми остаются:
  - **`Ф1B` (следующий шаг):** нативная квалификация Windows 11 Pro x64 (`build 22631`, `96 DPI`, `W0/W1/W3/W4`, `asy`/`pdftocairo`/`typst`/`siunitx`, `20/20` на MiKTeX) и релиз `v1.1.0`.
  - Пилот **`T0–T8`** на **5 реальных пользователях** (`NOT_MEASURED`).
  - Нативный замер `p95` `10k/100k` на Windows 11 (`MOD-10` — `partial`), дальнейшее разбиение панелей до `<450` строк (`MOD-03` — `partial`), автопереход по вкладкам файлов (`SC-DATA-005` — `partial`).
  - Пакет `lua-tikz3dtools.sty` (`AI88-CASE-86` — `partial`, нужен CTAN / TeX Live >= 2024).
  - Кандидат **`C3 Penrose`** (`BLOCKED` — ждёт списка операций владельца).
  - Платформенный бэклог: Windows `120/192 DPI`, физический Win10 `W3`, `Authenticode`, нативные `Linux R4–R5` и `macOS ARM M1/M4`.
