# Итоги устранения дефектов эргономики (`ERGO-01..24`) и настраиваемых наборов элементов (`UX-WS-01`)

> Дата: **`2026-12-21`** · Базовая точка сравнения (ДО): `develop @ f8e90b0` (безжалостный аудит: [2026-12-21_RUTHLESS_ERGONOMICS_AUDIT_RU.md](2026-12-21_RUTHLESS_ERGONOMICS_AUDIT_RU.md), оценка **`3.1 / 10`**) · Финальный проверенный коммит (ПОСЛЕ): **`dd65528f30a779d972fe84e639009031d9774c78`** (`feat/v1.2.0-ergonomics-and-workspace-toolsets`, ветка вливается `ff-only` в локальный `develop`, без `git push`).
>
> **Честная граница платформ (`AGENTS.md`):** все визуальные скриншоты и прогоны ниже выполнены на **`shiny239` (Ubuntu 24.04 x86_64, WebKitGTK / GTK3 / Xvfb / Openbox)** и являются регрессионным доказательством уровня **`HOSTED_GUI`**, а **не** заменой нативной приёмки **Windows 11 / 10 Pro x64 (`WebView2`, `W3`, `96/120/192 DPI`)**. Фаза **`Ф1B`** (живой `W3` на Windows 11) остаётся **`PLANNED`**.

---

## 1. Настраиваемые наборы элементов рабочей среды (`UX-WS-01`)

По прямому запросу владельца (*«Если я работаю в sci TikZ, то мне Typst или BPMN вряд-ли нужны на постоянке в тулбарах»*) реализована система настраиваемых профилей (`src/domain/workspacePreferences.ts` + `src/components/WorkspaceToolsetPopover.tsx`):

- **6 встроенных профилей (`WORKSPACE_TOOLSET_PRESETS`):**
  - **`sci-tikz` («Научный TikZ», по умолчанию):** `enabledDomains: []`, `enabledCanvasFamilies: ['pgfplots', 'physics-optics', 'mechanics']`, `enabledHeaderShortcuts: ['workshops', 'manual', 'autobuild']`. Полоса доменов `WorkspaceDomainModeBar` полностью сворачивается до **`0 px`** в режиме `.tex`.
  - **`sci-multi` («Научный мульти»):** `TikZ` + `Asymptote .asy` + `Typst / CeTZ .typ`.
  - **`chem-elec` («Химия и электрика»):** `TikZ` + палитры `CircuiTikZ`, `ChemFig`, `PGFPlots`, `physics-optics`.
  - **`uml-bpmn` («Моделирование»):** `TikZ` + вкладки `UML 2.5 .uml` и `BPMN 2.0 .bpmn` без `Asy`/`Typst`.
  - **`minimal` («Минимальный фокус»):** только базовый холст `TikZ` и код.
  - **`all` («Все модули»):** все 5 форматов документов, все 6 семейств палитр и все кнопки `header`.
- **Гранулярная настройка и постоянный доступ через `Ctrl+K`:**
  - Поповер **`Наборы`** (`WorkspaceToolsetPopover`, `396 px`, `role="dialog"`, сброс к `sci-tikz`) позволяет включать/выключать отдельные форматы, палитры пакетов на холсте (`CanvasStage`), видимость самой полосы пакетов и кнопки верхней панели.
  - Если домен временно открыт через `Ctrl+K` без закрепления, `WorkspaceDomainModeBar` отображает его с кнопкой **`Закрепить`**.
  - Конфигурация сохраняется в `WorkspacePreferencesV2` с обратной совместимостью (старые сохранённые JSON без поля `toolset` безопасно инициализируются дефолтом `sci-tikz`) и строгим clamping enum-значений.

---

## 2. Сравнение ДО (`f8e90b0`) и ПОСЛЕ (`dd65528`)

| Ось / Метрика | ДО (`f8e90b0`) | ПОСЛЕ (`dd65528`) | Статус |
| --- | --- | --- | --- |
| `<header>` на **`1024×640`** | Обрезаны `Собрать PDF`, `Авто`, `Экспорт`, `Layout`, `Theme` | Все кнопки видны без клиппинга (`hidden xl:inline` на `Мастерские`/`Наборы`/`Мануал`, `aria-label` на каждой иконке) | `HOSTED_GUI` подтверждено (`vp-1024x640.png`) |
| `<header>` на **`1366×768`** | Обрезаны `Layout` и `Theme` (клик по `w-22,20` открывал `Экспорт`) | Все кнопки видны; клик по `Theme` циклит **4 различные темы** (`74.3% / 74.19% / 74.37%`, возврат к исходной `0.13%`) | `HOSTED_GUI` подтверждено (`vp-1366x768.png`, `theme-1..4.png`) |
| Чужие `.tex`-контролы вне `.tex` | В `Asy/Typst/UML/BPMN` висели `.tex` header и footer (двойной статус-бар в `Asy`) | Скрыты; показаны `← К LaTeX / TikZ`, бейдж домена, `Наборы`, `Ctrl+K`, `Theme` | `HOSTED_GUI` подтверждено (`uml-after.png`, `bpmn-after.png`) |
| **`Ctrl+K` вне `.tex` (`ERGO-03`)** | **Мёртв (`diff_vs_bpmn = 0.0%`)** | Поднят выше guard'а домена (`isImeComposingEvent` учтён); **`diff_vs_bpmn = 98.69%`** | `HOSTED_GUI` подтверждено (`ctrlk-in-bpmn-after.png`) |
| Неопределённые CSS-переменные (`var(--tz-*)`) | **`29` попаданий** (`--tz-bg`, `--tz-input`, `--tz-surface`, `--tz-panel-header`) | **`0` попаданий** (плюс автотест `ergonomicsCssAndJargon.test.ts`) | Автотест `225/225` |
| Контраст WCAG 2.1 AA во всех 4 темах | `143` жёстких dark-assumed `-200/-300/-400`, `#fff` на `--tz-accent` `3.68:1`/`3.93:1`, `--tz-syn-meta` `1.68–2.74:1` | **`0` попаданий** `-100..-600` и **`0` `text-[var(--tz-accent)]`**; все `9` fg-токенов + `#fff` на `--tz-accent` >= **`4.5:1`** во всех 4 темах | Автотест `225/225` |
| Микротекст `< 10 px` и `py-0.2` | `8×9px`, `7×9.5px`, `3×py-0.2` | **`0` попаданий** (автотест) | Автотест `225/225` |
| `TexSourceEditor` тулбар и футер | 4-рядная шапка (`~120 px`) + 3-строчный футер (`~70 px`) | Однострочная шапка `h-8` (`moreMenuContainerRef` вынесен **вне** `overflow-x-auto`, отступ `pr-1.5`) + однострочный футер `h-6` | `HOSTED_GUI` подтверждено (`vp-1024x640.png`, `vp-1366x768.png`, `vp-1440x900.png`) |
| `UmlWorkbenchModal` SVG (`ERGO-08`) | Клиппинг методов `IRepository`, перекрытие подписи `composition` | Динамические размеры (`<= 440 px` с усечением `…`), `minX` в `viewBox`, **`gapX = 136`**, плашки подписей поверх узлов, `Ctrl+S`/`F1` | `HOSTED_GUI` подтверждено (`uml-after.png`) |
| `BpmnWorkbenchModal` SVG (`ERGO-20`) | Белый фон `#FFFFFF` в `Midnight`, стрелки под фигурами | `--tz-canvas-sheet`, `clipBpmnEdgeEndpoints()` (`rect`/`circle`/`diamond`), чёткие наконечники `markerEnd`, `Ctrl+S`/`F1` | `HOSTED_GUI` подтверждено (`bpmn-after.png`) |
| `TypstWorkbenchModal` (`ERGO-09`) | Нет `Ctrl+Z`/`Ctrl+Y` | Добавлены `Ctrl+Z`/`Ctrl+Y`/`Ctrl+Shift+Z` с IME-защитой | Код + `tsc` + `review-agent` |
| Сплиттеры, тосты и Inspector | Сплиттеры `6 px` без клавиатуры, тост снизу справа, `onBlur`-only инпуты | `tabIndex={0}` + `ArrowLeft/Right/Home` + горизонтальный ресайзер в `split`-режиме (`pointercancel`, viewport-aware `maxH`); тост сверху `top-12 right-4` с автоскрытием `8 s`; `Escape`-откат и `blur()`-flush через `runDocumentSaveFlowRef` | Код + `review-agent` + `225/225` |
| Доменный жаргон (`Ф2/Ф3/ST-SCI/U-G5`) | `46` утечек в видимом UI | Очищено из видимых подписей (`StudioWorkshopsHubModal`, `WorkspaceDomainModeBar`, `ViewportFrameBar`, `StudioCommandPaletteActions`, `Uml`/`Asy`/`Publication`/`ConnectionsAudit`) | Код + `ctrlk-in-bpmn-after.png` |

---

## 3. Независимое ревью (`review-agent`) и доработки

Свежий read-only ревьюер (`f003aa7a-18f6-4d70-8ab0-7188726b901a`) проверил `git diff f8e90b0..72f03dc` и выявил **8** замечаний (`2 P1`, `3 P2`, `3 P3`). Все 8 устранены в **`2efe112`**:

1. **`P1` Stale closure после `blur()`-flush в `App.tsx`:** введён `runDocumentSaveFlowRef`, чтобы `Ctrl+S`/`Ctrl+Enter` из `<input>` Инспектора сохраняли и собирали свежий буфер.
2. **`P1` Контраст `text-[var(--tz-accent)]` в тёмных темах (`2.55–3.27:1`):** заменено на `text-[var(--tz-link)]` (`7` мест в `UmlWorkbenchModal.tsx` и `BpmnWorkbenchModal.tsx`); запрещено автотестом `ergonomicsCssAndJargon.test.ts`.
3. **`P2` `text-amber-600` в `CanvasStage.tsx:4121`:** заменено на `text-[var(--tz-warn)]`; регулярное выражение теста расширено до `-100..-600`, что дополнительно выявило и исправило `CanvasOverlayWidgets.tsx:130` (`text-sky-600` → `text-[var(--tz-info)]`).
4. **`P2` IME-защита (`isImeComposingEvent`):** добавлена на глобальный `Ctrl+K` (`App.tsx`) и `Escape`-откат (`InspectorAndHelpPane.tsx`).
5. **`P2` Границы текста и `viewBox` в `UmlWorkbenchModal.tsx`:** усечение заголовков/членов по ширине `440 px` + учёт `minX` в `viewBox`.
6. **`P3` `aria-label` на кнопках `Мастерские`, `Мануал`, `Наборы`** при скрытых подписях `< 1280 px`.
7. **`P3` Очистка `pointercancel`/unmount и `maxH` от `window.innerHeight * 0.55`** в ресайзере `split`-дока.
8. **`P3` `!ev.altKey && !ev.shiftKey` на `Ctrl+S`** в `UmlWorkbenchModal.tsx` и `BpmnWorkbenchModal.tsx`.

Дополнительно по итогам живого осмотра скриншотов в **`dd65528`** внесены 4 визуальных штриха: `UmlWorkbenchModal` `gapX: 68 → 136`, `WorkspaceToolsetPopover` `w-[340px] → w-[396px]` с короткими подписями кнопок `header`, `TexSourceEditor` `pr-1.5` перед `Код ▾`, удаление `· v1.1.0 ST-SCI` из `StudioCommandPaletteActions.ts`.

---

## 4. Доказательная база (`shiny239`, exact-HEAD `dd65528`)

- **Прогон `shiny239_qa.sh`:** `JOB_ID=tikzarium-ergo-dd65528-20261221`, **`17/17 = 0`** (`FAILURES=0`), `rustc 1.100.1`, `Node v22.23.5`, `XeTeX 3.141592653-2.6-0.999995 (TeX Live 2023/Debian)`.
- **UX-аудит `qa_ux_f01_f14_audit.py`:** **`14/14` PASS** (`0` fail) с `--suite-a-dir`.
- **Дополнительные прогоны на ветке (`2efe112`, без изменений Rust/каталога/корпуса в `dd65528`):** `cargo check --locked -p tikzarium-app` (`0`), корпус `qa_courses_tikz_corpus.py` (`20/20 PASS`), `extensions/qa` unittest (`29/29 OK`), `verify_catalog.py` (`11/11`), `test_release_1_0_docs_and_w2_focus.py` (`7/7 OK`).
- **Локальная сборка `dd65528`:** `npm test` **`225/225`** pass, `tsc --noEmit` **`0`**, `vite build` **`0` предупреждений** (макс. чанк `375.96 kB < 500 kB`).
- **Бинарник Tauri (`dd65528`):** SHA-256 `492a6dabaf62ddc4df06caa4db0e773b01d2258271ab3b05c7a105ea0ccf7bec`.
- **Постоянный архив скриншотов (`14` файлов + `manifest.sha256`):** `/ext/ruser/sandbox/artifacts/tikzarium-ergonomics-verified-dd65528-20261221/`
  - `vp-1024x640.png`: `791de8e9604af5ac9df605b01a30914490c44278c6c61a66f5eb96a092b13dd7`
  - `vp-1366x768.png`: `96ec347bf3d8c3136d54369c94986a47e47b906a7721b3cf07dff83e5a675ee9`
  - `vp-1440x900.png`: `abfe543f5d754b18de4dbab98cd19c1bd73367f51cf40408a3f3daaa8eb08b1f`
  - `theme-1.png`..`theme-4.png`: `b9c74839...`, `a5de42e6...`, `3d22b749...`, `9a7f37ab...` (`4` уникальных, diff `74.3% / 74.19% / 74.37%`, возврат `0.13%`)
  - `toolset-popover.png`: `aa3e41bd3c954da2104a3b0c7ca1e3bf7e48a740350fe05151d70624c269e324` (`diff = 17.91%`)
  - `domain-bar-all.png`: `af1baa9d7f91d3afbd334297c87d4d5a126b099cce2d27055e4c6ad3351ac5ad` (`diff = 22.45%`)
  - `uml-after.png`: `55a9e6334e508ad2aabbbee1871613b30f412f310023d868d4b2a82653ce627d` (`diff_vs_tex = 63.58%`)
  - `bpmn-after.png`: `a46db776e3e4ffdc690e9c379072b534354e1ce7da52e2fa5a8697bcaca3db89` (`diff_vs_uml = 54.12%`)
  - `ctrlk-in-bpmn-after.png`: `04e57770ba608002f04ee4896ca265f322a483c8c58c392f3fe0dd40323d9d40` (**`diff_vs_bpmn = 98.69%`**)
- **Очистка диска:** временная директория `/ext/temp/tikzarium-ergo-fix-20261221` и промежуточные артефакты `2efe112` удалены; сохранён базовый архив `f8e90b0` и финальный `dd65528`.

---

## 5. Следующие открытые шаги

1. **`Ф1B` (нативная приёмка Windows 11 Pro x64):** живой `W3` (`WebView2`, реальный IME, `96 DPI`) на свежем `develop`; Windows `120/192 DPI`, физический Win10 `W3` и `Authenticode` остаются в пост-`1.0` бэклоге.
2. По решению владельца: `git push origin develop`, затем переход к `Ф4` (`ST-ENG`) либо завершение `Ф1B` на подготовленном Win11-сервере.
3. Необязательный мелкий хвост: в `WorkspaceToolsetPopover.tsx` длинные описания внутри 2-колоночных карточек пресетов можно укоротить ещё на 1–2 слова при следующем касании UI.
