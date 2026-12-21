# План исправления эргономики (`Waves E1–E4`) и настраиваемых наборов элементов (`UX-WS-01`)

Дата: `2026-12-21`
Ветка: `feat/v1.2.0-ergonomics-and-workspace-toolsets` (от `develop @ f8e90b0`).
Основание: [2026-12-21_RUTHLESS_ERGONOMICS_AUDIT_RU.md](../insights/2026-12-21_RUTHLESS_ERGONOMICS_AUDIT_RU.md) (`3.1 / 10` по 8 осям эргономики; живые X11/Xvfb снимки на `shiny239`) и прямое требование владельца от `2026-12-21` о настройке активных наборов инструментов/вкладок под конкретный сценарий работы (например, чистый `Sci TikZ` без `Typst` и `BPMN` в тулбарах).

---

## 1. Цель и критерии приёмки

1. **Zero-clipping `<header>` от `1024×640` до `1920×1080` (`ERGO-01`):** `Меню`, активный документ, `Save`/`Undo`/`Redo`, `Собрать PDF`, `Наборы`, `Ctrl+K`, `Doctor` и `Theme`/`Layout` полностью видимы без ухода за правый край даже на `1024×640`.
2. **Единый контекстный shell без split-brain (`ERGO-02`, `ERGO-03`, `ERGO-13`):**
   - В не-`.tex` режимах (`Asymptote`, `Typst`, `UML`, `BPMN`) скрываются чужие `.tex`-контролы в `<header>` и `.tex`-статус-бар `<StudioStatusBar>`; показывается компактный бейдж активного домена и возврат `← LaTeX / TikZ`.
   - Дубли кнопок `Asy .asy` / `Typst .typ` удаляются из `<header>`.
   - Глобальный **`Ctrl+K`** (палитра команд) работает **во всех 5 доменах** (проверяется живым X11 `diff > 50%` в `BPMN`).
3. **Настраиваемые наборы элементов рабочей среды (`UX-WS-01`, `WorkspaceToolsetConfig`):**
   - Хранятся в `WorkspacePreferencesV2.toolset` (`localStorage`, clamp/reset/обратная совместимость со старыми записями v2 без `toolset`).
   - **6 готовых пресетов + `custom`:**
     - `sci-tikz` *(по умолчанию)* — только `LaTeX / TikZ` (`WorkspaceDomainModeBar` схлопывается в `0 px`!), семейства холста `pgfplots`, `physics-optics`, `mechanics`, быстрые кнопки `workshops`, `manual`, `autobuild`.
     - `sci-multi` — `.tex` + `.asy` + `.typ`, все 6 семейств холста.
     - `chem-elec` — `.tex` + семейства `chemfig`, `circuitikz`, `pgfplots`, `physics-optics`.
     - `uml-bpmn` — `.tex` + `UML` + `BPMN 2.0`.
     - `minimal` — только `LaTeX / TikZ` без палитры пакетов на холсте и без второстепенных кнопок.
     - `all` — все 5 вкладок, все 6 семейств, все кнопки шапки.
   - Поповер `⚙ Наборы` (`WorkspaceToolsetPopover.tsx`) доступен из `<header>`, `Меню` и `Ctrl+K`. Временное открытие скрытого домена через `Ctrl+K`/`Меню` показывает вкладку с кнопкой «Закрепить».
4. **WCAG 2.1 AA контраст и CSS-гигиена (`ERGO-04`, `ERGO-05`, `ERGO-06`, `ERGO-10`, `ERGO-12`, `ERGO-23`):**
   - `0` неопределённых `var(--tz-*)` в `src/**/*.tsx` (заменены все `29` обращений к `--tz-bg`/`--tz-surface`/`--tz-input`/`--tz-panel-header` + добавлены защитные алиасы в `index.css`).
   - Семантические токены `--tz-ok`, `--tz-warn`, `--tz-err`, `--tz-info` (+ `-bg`/`-border`) с контрастом `>= 4.5:1` во всех 4 темах (`Light`, `Paper`, `Dark`, `Midnight`).
   - `#ffffff` на `--tz-accent` `>= 4.5:1` во всех 4 темах (`Dark`/`Midnight` подняты с `3.68/3.93:1`).
   - Поднят контраст `--tz-syn-comment` и `--tz-syn-meta`; `EXT_STROKE_HEX['black']` переведён на `var(--tz-text)`.
   - Мягкая адаптивная подложка холста `--tz-canvas-sheet` (без изменения авторских цветов PDF/SVG согласно `AGENTS.md` #7).
   - `0` классов `py-0.2` и `0` микро-текстов `text-[9px]`/`text-[9.5px]`.
   - Автотест `src/domain/ergonomicsCssAndJargon.test.ts` страхует эти инварианты в CI.
5. **Воздух редактора, паритет верстаков и чистка превью (`ERGO-07..09`, `ERGO-11`, `ERGO-14..22`, `ERGO-24`):**
   - Тулбар `TexSourceEditor` в **1 строку** (`h-8`), 1-строчный футер, `compactMetaPreview = true` по умолчанию (байты `.tex` не меняются).
   - Короткие подписи вкладок Инспектора на узких экранах (без `Свойст... | Объекты и ... | F1 · А...`, с сохранением литерала `"Объекты и слои"` для `UX-F10`).
   - Сплиттеры `>= 12 px` интерактивная зона + `tabIndex={0}` + `ArrowLeft`/`ArrowRight`/`Home` + вертикальный ресайз нижнего дока в `canvasMode === 'split'`.
   - `onBlur`-ловушка 9 полей Инспектора: flush перед `Ctrl+S`/`Ctrl+Enter` + откат по `Esc`.
   - `UML` SVG: динамическая ширина карточек классов и подложки подписей связей без перекрытий; `Ctrl+S`/`F1`.
   - `BPMN` SVG: обрезка концов стрелок по границе фигур (`rect`/`circle`/`diamond`), чтобы наконечники `markerEnd` были чётко видны; `Ctrl+S`/`F1`.
   - `Typst`: `Ctrl+Z`/`Ctrl+Y`/`Ctrl+Shift+Z` вне input-полей.
   - Подавление системного `title` при открытых поповерах; auto-dismiss error-тостов (`8000 ms`) и перенос в верхний правый угол (`top-12 right-4`) без перекрытия кнопок Инспектора.
   - Чистка внутреннего жаргона (`ST-SCI`, `ST-DATA`, `ST-ENG`, `ST-UML`, `U-G5`, `v1.1.0`, `Ф1C/Ф2/Ф3`) в пользовательских строках.
   - `StudioWorkshopsHubModal`: выравнивание сетки параметров (без сиротливой ячейки `Y₀ (см)`).
   - `PublicationExportModal`: вкладки/компактная компоновка без двойного скролла на `768 px`.

---

## 2. Неизменяемые ограничения

- Все 4 манифеста остаются на версии **`1.0.1`**; **0** новых Cargo/npm зависимостей.
- Охраняемые пути не затрагиваются (`main`, теги, `crates/tikzarium-app/src/**`, `roadmap/**`, lockfiles, `docs/TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`).
- Сохраняются все литералы `scripts/qa_ux_f01_f14_audit.py` (`14/14`) и бюджет Vite-чанков `< 500 kB` при `0` предупреждений.
- Все `.md` файлы строго UTF-8 LF (`CRLF=0`, `0` управляющих байтов).
- Верификация на `shiny239` (Linux/Xvfb/WebKitGTK) доказывает hosted Linux GUI эргономику и не заменяет нативную приёмку Windows 11/10 (`Ф1B` `96 DPI`, backlog `120/192 DPI`).

---

## 3. Порядок выполнения

1. **Этап 1:** Ветка, план (`plans/2026-12-21_ERGONOMICS_AND_WORKSPACE_TOOLSETS_PLAN_RU.md`), обновление `ТЗ` (`docs/PRODUCT_SPEC.md`, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`).
2. **Этап 2:** `WorkspaceToolsetConfig` в `workspacePreferences.ts` (+ тесты), `WorkspaceToolsetPopover.tsx`, WCAG AA токены в `src/index.css`.
3. **Этап 3:** Параллельные непересекающиеся слайсы:
   - **Slice A (субагент):** `Asymptote`, `Typst`, `UML`, `BPMN`, `WorkbenchCodeEditor`, `WorkbenchDependenciesTab`, `CourseSamplesModal`, `StudioWorkshopsHubModal`, `PublicationAndHistoryModals`, `AdvancedCadAndLayersModal`, `ConnectionsAuditView`, `FigureCollectionExplorerModal`, `FormatterRefactorAndCadModal`, `NewDocumentTemplateModal`.
   - **Slice B (ведущий агент):** `App.tsx`, `WorkspaceDomainModeBar.tsx`, `StudioChromeBanners.tsx`, `StudioCommandPaletteActions.ts`, `ViewportFrameBar.tsx`, `TexSourceEditor.tsx`, `CanvasStage.tsx`, `InspectorAndHelpPane.tsx`, `InspectorDataDependenciesCard.tsx`, `LibrariesAndUxViews.tsx`, `ergonomicsCssAndJargon.test.ts`.
4. **Этап 4:** Обновление `requirementsLedger.ts`/`insightsAndPlans.ts` и перегенерация `.md`, локальные проверки (`npm test && npm run lint && npm run build`, `verify_catalog.py`, `test_release_1_0_docs_and_w2_focus.py`, `qa_ux_f01_f14_audit.py`), независимое ревью `review-agent`, фиксы.
5. **Этап 5:** Exact-HEAD проверка на `shiny239` (`shiny239_qa.sh 17/17`, `20/20` корпус, `29/29` `extensions/qa`, `14/14` UX-аудит) + **живой повторный визуальный X11/Xvfb аудит** (до/после на `1024×640`, `1366×768`, 4 темы, `Наборы`, `UML`/`BPMN`, `Ctrl+K` в `BPMN`).
6. **Этап 6:** Отчёт в `insights/2026-12-21_ERGONOMICS_REMEDIATION_AND_TOOLSETS_RU.md`, fast-forward в локальный `develop` (без `git push`).
