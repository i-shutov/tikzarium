# Приёмка Win11 `cc77001` (`96 DPI`), визуальная оценка, UIX/эргономика и аудит архитектуры против ТЗ v3.0

Дата: **`2026-12-23`**  
Входной пакет: `TikZarium_W3_cc77001_updated_evidence.zip` (SHA-256: `582aa41e7b4762930fa12f3c217bf098806825dc7d7567c89392263fc9ddc63e`, `35 528 769` Б)  
Сборка: `SourceSha = cc77001ca9f9346e9dea6d8ef8621059e6938e52` (`cc77001`), GitHub Actions Run [`51279119534`](https://github.com/i-shutov/tikzarium/actions/runs/51279119534) (`16m41s`, `win11-tikzarium`), Windows 11 Pro `build 26200` (`VM-15971F09-E44`, RDP `Session 2`, `96 DPI / 100%`).  
Связанный план работ: [2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md](../plans/2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md) · Предыдущий разбор (`5946b5e`): [2026-12-23_WIN11_W3_5946B5E_DEFECT_TRIAGE_AND_FIXES_RU.md](2026-12-23_WIN11_W3_5946B5E_DEFECT_TRIAGE_AND_FIXES_RU.md).

---

## 1. Фиксация приёмки `cc77001` на Windows 11 Pro (`96 DPI`, Вариант 2)

> [!IMPORTANT]
> **Позиция по DPI и IME (решения владельца от `2026-12-23`):**
> - На `VM-15971F09-E44` переключение масштаба Windows (`120 DPI / 125%`, `192 DPI / 200%`) технически невозможно через RDP (`blocker-rdp-display.png`). В соответствии с прецедентом `v1.0.0` принимается контур **`96 DPI (100%)`**, а режимы `120 / 192 DPI` честно остаются в статусе **`NOT_RUN / BLOCKED_BY_RDP_SCALING`** и **не заявляются как `PASS`**.
> - Проверка **японского / CJK IME** исключена из активных ворот `W3` (`HAS_IME_KEY=False`). Историческое свидетельство `v1.0.0` (`a878b3ac`) сохранено без изменений.

### 1.1. Контрольные суммы артефактов `cc77001`

| Артефакт | SHA-256 |
| --- | --- |
| `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip` (`4 499 949` Б, `v1.0.1`) | `08726b933507c6de7179313cbdf902ebf3635579f802935accfbe4050eaa32fc` |
| `tikzarium-studio-tauri.exe` (PE subsystem `2` GUI) | `7759e2aeb81c2b9fdd32dd3d06b2122d9c4b8c4ea98b9b8968764124d92dffe0` |
| `tikzarium-cli.exe` (PE subsystem `3` CLI) | `4cfdea2b4351f866cfa040ee9aeffebb357ae96a1323a105ae2f28e78c328925` |
| `TikZarium_W3_cc77001_updated_evidence.zip` | `582aa41e7b4762930fa12f3c217bf098806825dc7d7567c89392263fc9ddc63e` |
| `w3-rdp/evidence/exported.pdf` (`1` стр., встроенный шрифт + `ToUnicode`, кириллица) | `f3ffab38e9a5e07dd781aa50f98982efb6cdb70f09c8a7792089c916cceee759` |
| `w3-rdp/evidence-v110/data/rabi_time.dat` (`69 681` Б, совпал с эталоном) | `08562254084c07a9657f9784833e3a297daf83db61e520c29997c88ac4c1269f` |

### 1.2. Итоги проверок `cc77001`

- **Все 5 регрессий из `5946b5e` — `PASS`:**
  1. Возврат `BPMN → Наборы → Научный TikZ → К LaTeX / TikZ` (`09-return-scientific.png`): пустого экрана нет, исходный документ открыт, полоса вторичных доменов скрыта.
  2. Шрифты и окно (`dpi-96.png`, `theme-dark.png`, `windows-font-availability.txt`): `Cascadia Mono`, `Consolas`, `Segoe UI Variable Text` зарегистрированы в ОС, `FontSmoothingType=2` (ClearType), в коде отчётливо виден `Cascadia Mono` (перечёркнутый `0`), нижний статус-бар полностью помещается (на наблюдавшемся захвате `1362×852` / `1362×832`).
  3. Диагностика `LuaLaTeX` (`lualatex-error.png`, `lualatex-surface.png`): ровно одна карточка `LUALATEX-ERR` без дублирующей `Fatal error occurred`, исправленная 3D-поверхность рендерится в PDF.
  4. Переход `К строке 7` (`error-line7-first.png`, `error-line7-second.png`): оба нажатия после горизонтальной прокрутки вправо возвращают начало строки и ведущий `\`.
  5. Образцы курсов + `.dat` + SHA-256 (`02-course-properties-sha.png`, `course-copy.tex`, `data/rabi_time.dat`): найдены все `20` образцов, SHA-256 виден на вкладке `Свойства` по умолчанию, `Save As` скопировал `data/rabi_time.dat` рядом с документом, `XeLaTeX` собрал `FRESH`.
- **Контур `W3` (`96 DPI`) + `v1.1.0`/`v1.2.0` smoke (`01–09`):**
  - `PASS`: `tikzarium-cli.exe doctor` (`rc=0`, `MiKTeX 26.5`, `Poppler`, `Asymptote 3.16`, `Typst 0.15.1` + `@preview/cetz:0.5.3`, `circuitikz`/`tikz-timing`/`chemfig`/`mhchem`/`modiagram`/`siunitx`/`unicode-math`/`fontspec`), 4 темы, ввод кириллицы/латиницы + `Ctrl+Z`, полный цикл `Open → Edit → Undo → Save → XeLaTeX → 6 tools + F1 → Export → Reopen`, `Split`, `stale` блокирует экспорт, `Doctor lualatex.fmt OK`, `SVG`/`PNG 300 DPI`, `Asymptote 3.16` PDF, `Typst/CeTZ` PDF, `UML` preview + переименование + Undo-кнопка, `BPMN` схема + стрелки + палитра по кнопке шапки.
  - `CollectEvidence`: `INCOMPLETE_W3_EVIDENCE` **исключительно** из-за `dpi-120.png`/`dpi-192.png` (`BLOCKED_BY_RDP_SCALING`).
- **Два реальных дефекта кода, выявленные на `cc77001` (перенесены в Волну A нового плана):**
  1. **Горячие клавиши ломаются на русской раскладке (`ЙЦУКЕН`)**: `Ctrl+F/H/G/K/Z/S/Y/...` проверяют `ev.key` без `ev.code` (см. §3.3).
  2. **Отсутствует баннер повышенных прав `Administrator` в Tauri GUI (`AGENTS.md #9`)**: `tikzarium_core::external_document_privilege_notice()` не проброшен в Tauri IPC / `StudioChromeBanners.tsx` (см. §4.3).

---

## 2. Визуальная оценка реальных Win11-скриншотов `cc77001` (`1362×852`, `96 DPI`)

Просмотрены: `dpi-96.png`, `theme-dark.png`, `theme-paper.png`, `tools-and-f1.png`, `split-current-pdf.png`, `calka-stale.png`, `lualatex-error.png`, `error-line7-second.png`, `elevated-window-observed.png`, `doctor-windows.png`, `01-shell-sci-tikz.png`, `02-course-samples.png`, `02-course-properties-sha.png`, `04-toolsets-popover.png`, `05-asymptote-build.png`, `06-typst-cetz-build.png`, `07-uml-workbench.png`, `08-bpmn-and-ctrlk.png`, `08-bpmn-button-palette.png`, `09-return-scientific.png`.

**Что выглядит сильно:** нативная чёткость `Segoe UI Variable Text` + `Cascadia Mono` (с перечёркнутым `0`) + ClearType во всех 4 темах; аккуратная однострочная шапка `<header>` в режиме `Научный TikZ`; честный баннер устаревшей PDF-подложки (`calka-stale.png`); чистые рендеры `Asymptote 3.16` и `Typst 0.15.1 + CeTZ 0.5.3`.

**6 конкретных визуальных дефектов, видимых на скриншотах:**

1. **`WorkspaceToolsetPopover` (`04-toolsets-popover.png`):** подзаголовок (`«Скройте ненужные форматы и палитры. Любой модуль всегда доступен че…»`) и описания 5 из 6 пресетов обрезаны справа; справа от заголовка `Палитры пакетов на холсте TikZ` висит неподписанный синий чекбокс «Выбрать все»; внизу светится сырой идентификатор `Профиль: all`.
2. **Разнобой размера шрифта редактора (`06-typst-cetz-build.png`, `07-uml-workbench.png`, `08-bpmn-and-ctrlk.png`):** в `Typst`, `UML` и `BPMN` кегль кода заметно крупнее (`~15–16 px`), чем в `LaTeX/TikZ` и `Asymptote` (`~12.5 px`), из-за чего `\documentclass[tikz,border=4pt]{standalone}` и строки XML режутся уже около 40-й колонки.
3. **Сжатие тулбара редактора (`tools-and-f1.png`):** при выделении примитива и появлении контрола `Значение: - 1.10cm +` кнопка `Поиск` сжимается в нечитаемый обрубок **`Q П`**; слева на контекстной полосе семейств видны 4 крошечные безымянные иконки (`L`, `⫠`, `▲`, `+`).
4. **Двойная навигация и артефакты модального режима во встроенных вкладках (`05-asymptote-build.png`, `07-uml-workbench.png`, `08-bpmn-and-ctrlk.png`):** одновременно присутствуют кнопка `← К LaTeX / TikZ`, полная полоса вкладок доменов и лишняя кнопка закрытия `×` справа в `Asymptote`/`Typst`; красная строка доверия `Asymptote` справа обрезается на полуслове.
5. **Перекрытие вкладок Инспектора тостом (`FloatingToastBanner`):** уведомления в `top-12 right-4` ложатся прямо поверх вкладок `Свойства | Слои | Ошибки` в момент, когда пользователь хочет открыть диагностику.
6. **Контекстная слепота `Ctrl+K` (`08-bpmn-button-palette.png`):** палитра, открытая внутри `BPMN`, показывает TikZ-команды (`Пакеты TikZ`, `Мастерские: Булевы 2D, Цепи/Оптика`), не относящиеся к текущему `.bpmn`-документу.

---

## 3. UIX, эргономика, понятность надписей и тултипы (`4bd1d7fc`)

Сравнение с аудитом `2026-12-21` (`f8e90b0`) показывает, что `Waves E1–E4` + `UX-WS-01` сняли грубейшие поломки вёрстки и контраста, однако для русскоязычного учёного в Windows 11 остаются три системных пробела.

### 3.1. Количественное покрытие тултипами (`22` компонентных файла)

| Метрика | Покрыто `title=` / динамическим объяснением | Доля |
| --- | ---: | ---: |
| Все `<button>` | `150 / 409` | **`36.7%`** |
| Все `<select>` | `2 / 51` | **`3.9%`** |
| Все `<input>` | `1 / 74` | **`1.4%`** |
| `disabled`-кнопки с причиной блокировки | `13 / 37` (`13` без `title`, `11` со стат. `title`) | **`35.1%`** (`64.9%` не объясняют!) |

*(Единственный верстак, где все `5/5` disabled-кнопок честно объясняют причину блокировки, — `AsymptoteWorkbenchModal.tsx`.)*

**Ключевые пробелы в тултипах и empty states:**
- Вкладки Инспектора `Свойства` / `Слои` / `F1` (`InspectorAndHelpPane.tsx:644–701`): **нет `title=`**; при `< 1536 px` (`1360×820`) вкладка диагностики подписана просто **`F1`**.
- Все **13 кнопок группового выделения** (`InspectorAndHelpPane.tsx:1106–1251`: `↺ −45°`, `↻ +45°`, `\foreach…`, `⇄ Ось X`, `⇅ Ось Y`, `×1.25`, `∟`, `Скругление R`, `Заливка между`, `В группу`, `Разгруппировать`, `В сниппеты`, `Удалить`): **0 тултипов**.
- Кнопки закрытия `×`, стрелки поиска, `+`/`−` скруббера (`TexSourceEditor.tsx:1930,1941` — не сказано про `Shift+клик`), иконки глаза/замка слоёв (`InspectorAndHelpPane.tsx:2757,2816,2832,3044,3176`), голый текст **`Shift+Alt+F`** в футере редактора (`TexSourceEditor.tsx:2865`), `<select>` сетки `Декарт / r·θ / 30°` (`CanvasStage.tsx:2466`), кнопка `Стоп` сборки (`App.tsx:4609`), почти вся шапка `TypstWorkbenchModal.tsx`.
- `disabled`-кнопки без объяснения: `Undo`/`Redo` (статичный `title`), `Экспортировать актуальный PDF…` (`PublicationAndHistoryModals.tsx:701`), `Применить к исходнику` (`InspectorAndHelpPane.tsx:2023`), глаз растровой подложки (`:2937`), `UML SVG` (`UmlWorkbenchModal.tsx:708`), `Замкнуть` / `Оставить ломаную` (`CanvasStage.tsx:3132,3143`), `SHA-256` (`WorkbenchDependenciesTab.tsx:55`), `Заменить` (`TexSourceEditor.tsx:2340`), `Сохранить` заготовку (`PublicationAndHistoryModals.tsx:945`).
- Empty states: `InspectorAndHelpPane.tsx:3325` не различает «сборка ещё не запускалась» и «последняя сборка прошла чисто»; `:1272` при `sciInstancesCount > 0` прячет подсказку выбора объекта; `CourseSamplesModal.tsx:194` светит техпуть `fixtures/courses-tikz/registry.json`.

### 3.2. Утечки жаргона разработчиков и предлагаемые русские замены (`19` классов)

| Текущий текст в UI | Где встречается | Рекомендуемая замена (+ тултип) |
| --- | --- | --- |
| `SC-PATH-004`, `SC-GEO-005`, `SC-GEO-003`, `SC-PLOT-006`, `SC-MATH-002/003`, `SC-MATH-004` | `InspectorScientificAdaptersCard.tsx:60–624` | Убрать коды ТЗ: `Относительные координаты (++)`, `Серии \addplot`, `Функции PGF Math`, `Циклы \foreach` |
| `1. Наука (ST-SCI)`, `4. Инженерия (ST-ENG)`, `5. Химия и био (ST-CHEMBIO)` | `InspectorAndHelpPane.tsx:736`, `StudioWorkshopsHubModal.tsx:1814` | `Научная графика`, `Инженерные схемы`, `Химия и биология` |
| `n1`, `% tikzarium:n1:`, `n1 #3`, `в n1` | `App.tsx`, `TexSourceEditor.tsx`, `InspectorAndHelpPane.tsx:1747` | `интерактивный объект` / `метки холста` |
| `В TikZ` | `InspectorAndHelpPane.tsx:1751` | `Отвязать` (тултип: убрать метку холста, оставить чистый TikZ) |
| `Удал.` / `Копия` / `Вст. #3` | `InspectorAndHelpPane.tsx:758,1722,1741,1761` | `Удалить`, `Дублировать`, `Применить стиль` |
| `Автошаг` | `InspectorAndHelpPane.tsx:1670` | `Сразу в код` / `Автоприменение` |
| `Калька` / `Калька PDF 1:1` / `Калька-скан` | `CanvasStage.tsx:2357`, `InspectorAndHelpPane.tsx:2672,2893,2961` | `PDF-подложка` / `Фоновый скан (PNG/JPG)` *(требует подтверждения владельца)* |
| `Сплит` | `CanvasStage.tsx:2241` | `Холст + PDF` |
| `Мастерские` | `App.tsx:4406`, `WorkspaceToolsetPopover.tsx:37` | `Генераторы` / `Инструменты и пакеты` *(требует подтверждения владельца)* |
| `ME-L3`, `L3 (12)`, `OPAQUE (ручная правка)` | `AsymptoteWorkbenchModal.tsx`, `UmlWorkbenchModal.tsx:762`, `InspectorScientificAdaptersCard.tsx:606` | `Параметры (12)`, `Только в коде (формула/выражение)` |
| `FRESH`, `STALE`, `UNBUILT`, `MISSING`, `UNSAFE_PATH`, `NO_BASE_DIR`, `OVER_LIMIT`, `WEB`, `PRESENT` | `InspectorDataDependenciesCard.tsx`, `WorkbenchDependenciesTab.tsx`, `ConnectionsAuditView.tsx` | `Актуален`, `Изменён`, `Не собирался`, `Не найден`, `Небезопасный путь`, `Файл не сохранён`, `Лимит превышен`, `Только в десктопе`, `Установлен` |
| `rev #9`, `· r1` | `App.tsx:1365`, `UmlWorkbenchModal.tsx:610` | `версия #9` / `ред. 1` |
| `Doctor` / `Доктор` | `App.tsx`, `StudioChromeBanners.tsx:134`, `ConnectionsAuditView.tsx` | Единообразно: `Проверка TeX` / `Диагностика среды` |
| `Профиль: sci-tikz` / `all` / `custom` | `WorkspaceToolsetPopover.tsx:221` | Человекочитаемый `titleRu`: `Профиль: Научный TikZ` / `Все модули` / `Свой набор` |
| `(P21)…(P73)`, `(F04)…(F12)`, `CP09`, `dirty-open`, `U-G5` | `App.tsx`, `TexSourceEditor.tsx`, `CommandPaletteAndGuards.tsx:223`, `StudioCommandPaletteActions.ts` | Убрать из обычного UI (оставить только при `devtoolsEnabled`) |
| `Навигатор 88/142`, `SCI142 (100 AK + 42 Sarov) и AI88` | `InspectorAndHelpPane.tsx:3132`, `StudioCommandPaletteActions.ts:738` | `Примеры фигур` / `Галерея примеров` |
| `PlantUML (.puml · SANDBOX)`, `sequenceFlow`, `messageFlow`, `Fit`, `pure typst`, `SHA-256`, `Diff`, `(notify)`, `Poppler pdftocairo`, `@name`, `dc:Bounds` | `UmlWorkbenchModal.tsx`, `BpmnWorkbenchModal.tsx`, `AsymptoteWorkbenchModal.tsx`, `TypstWorkbenchModal.tsx`, `PublicationAndHistoryModals.tsx` | `PlantUML (изолировано)`, `Поток управления` / `Поток сообщений`, `Вписать`, `Чистый Typst`, `Проверить файлы`, `Изменения`, `Сравнить с файлом на диске`, `Векторный SVG…`, `Название`, `Положение и размер` |
| `Образцы TikZ из курсов (минимальное покрывающее множество)`, `PASS` | `CourseSamplesModal.tsx:130,240,275` | `Примеры TikZ из учебных курсов`, `Проверено` / `Собирается` |
| Усечения на `1360×820` (`xl < 2xl`) | `App.tsx:4309` (`180px`), `:4677` (`⚡` без `Авто`), `InspectorAndHelpPane.tsx:683,698`, `CanvasStage.tsx:2719` | Селектор документа `>= 210 px`, подпись `⚡ Авто` и `Ошибки / F1` с `xl` |

### 3.3. Поломка горячих клавиш на русской раскладке (`ЙЦУКЕН`) и 3 неверных подсказки

| Файл : строки | Затронутые клавиши | Статус на RU |
| --- | --- | --- |
| `App.tsx:3682–3841` | `Ctrl+K`, `Shift+Alt+F`, `Alt+Z`, `Ctrl+N`/`Alt+N`, `Ctrl+S`, `Ctrl+F/H/G`, `Ctrl+Shift+C`, `Ctrl+Z/Y`, `Ctrl+D`, `Ctrl+Shift+T`, `Alt+M/T`, `Ctrl+Shift+G`/`+Alt+G`, инструменты `V/B/M/D/P/G/I/L/A/R/C/N` | **СЛОМАНО** (`ev.key` вместо `ev.code`) |
| `TexSourceEditor.tsx:1080–1132, 1384–1392` | `Shift+Alt+F`, `Alt+P`, `Alt+Z`, `Ctrl+F/H/G`, `Ctrl+/`, `Alt+]` (`Ctrl+Space` — ОК) | **СЛОМАНО** |
| `TypstWorkbenchModal.tsx:851, 856` | `Ctrl+S`, `Ctrl+/` (`Ctrl+Z/Y` через `ev.code` — ОК) | **СЛОМАНО** |
| `UmlWorkbenchModal.tsx:550, 565, 572` | `Ctrl+S`, `Ctrl+Z`, `Ctrl+Y` | **СЛОМАНО** |
| `BpmnWorkbenchModal.tsx:322, 329, 333` | `Ctrl+S`, `Ctrl+Z`, `Ctrl+Y` | **СЛОМАНО** |
| `AsymptoteWorkbenchModal.tsx:1154–1247` | `Ctrl+S/F/G/Z/Y`, `Alt+Z`, `Ctrl+/` | **ОК (эталон `ev.code`)** |

**3 фактических расхождения подсказок в UI с реальным кодом:**
1. `InspectorAndHelpPane.tsx:1226`, `CanvasStage.tsx:3948,3960` (и `workspaceAndEngineeringStageBundle.ts:922,947`) пишут `В группу (Ctrl+G)` и `Разгруппировать (Ctrl+Shift+G)`, хотя реально `Ctrl+G` — переход к строке, `Ctrl+Shift+G` — группировка, `Ctrl+Shift+Alt+G` — разгруппировка (`App.tsx:3722,3807–3814`).
2. `PublicationAndHistoryModals.tsx:683` советует **`Запустите сборку PDF (F5)`** — несуществующий хоткей (сборка: `Ctrl+Enter`).
3. **`Ctrl+O`** (Открыть файл) не реализован ни в одном из 5 режимов.

### 3.4. Расхождения поведения между 5 режимами

- **`Ctrl+S` / Открыть / Dirty Guard:** `UML` и `BPMN` делают браузерный `download` вместо нативного сохранения, не имеют «Открыть», не показывают точку несохранённых правок и молча перезаписывают код при клике по шаблону.
- **`Ctrl+Enter` / Отмена:** `BPMN` не поддерживает сборку по `Ctrl+Enter` и отмену сборки.
- **`Ctrl+Z` в редакторе:** в `.tex` отдан нативному Undo `<textarea>` (рассинхрон с историей патчей холста); в `Asymptote`/`Typst` перехватывается кастомной историей.
- **`Esc` и лишний `×` во встроенных вкладках:** в `Asymptote` (`:1143,1613`) и `Typst` (`:837,1096`) случайный `Esc` выкидывает пользователя в `.tex`, а кнопка `×` дублирует `← К LaTeX / TikZ`.
- **`Ctrl+F` и сплиттеры:** отсутствуют в `Typst`/`UML`/`BPMN` (сплиттеры есть только в `.tex`).
- **6 главных точек трения UX:** (1) скрытые преамбула/другие форматы на старте; (2) три несовместимых типа объектов в одном Инспекторе (примитив `n1` / объект пакета / `OPAQUE`); (3) диагностика спрятана под `F1` и перекрывается тостом; (4) два разных режима коммита в «Свойствах» (`Применить` vs `onBlur`/`Enter`); (5) рассинхрон `Ctrl+Z` в `.tex` и `Esc` в `Asy`/`Typst`; (6) риск потери правок в `UML`/`BPMN`.

---

## 4. Архитектурный аудит и сверка с ТЗ v3.0 (`816aafdb`)

### 4.1. Матрица соответствия фаз (`develop @ cc77001`)

| Фаза | Статус в `PRODUCT_SPEC.md` | Факт в коде | Расхождения документации |
| --- | --- | --- | --- |
| **`Ф0`** (`v1.0.0`/`v1.0.1`) | `INDEPENDENTLY_ACCEPTED` (`96 DPI`) | Готово (`66b80eaf`, манифесты `1.0.1`) | — |
| **`Ф1A`** (`v1.1.0` dev) | `HOSTED_GUI` | Готово на `develop` (`shiny239` `19/19 = 0`) | `PRODUCT_SPEC.md` называет `af7a169` и `19` IPC (факт: `22`); `ROADMAP.md` указывает `Waves E1–E4` как следующий шаг; `requirementsLedger.ts:845` называет `19` IPC |
| **`Ф1B`** (Win11 `v1.1.0`) | `PLANNED` | `W0/W1/W3/W4` `96 DPI` на `cc77001` проведены; IME исключён; `120/192 DPI = BLOCKED_BY_RDP_SCALING` | Нет `RELEASE_NOTES_1_1_0_RU.md`, бампа 4 манифестов `1.0.1 → 1.1.0` и тега `v1.1.0` |
| **`Ф1C`** (`ST-SCI` консолидация) | `IN_PROGRESS` | `MOD: 18/2/0` реализованы | Открыты `MOD-03`, нативный `U-G3` (`10k/100k p95`), пилот `T0–T8`, `Penrose` (`BLOCKED`), `120/192 DPI`, Win10 `W3`, Authenticode, пробелы §4.3 |
| **`Ф2`** (`ST-UML`) | `HOSTED_GUI` | 6 видов UML 2.5 + Win11 `96 DPI` smoke | Нет `plantuml` CLI/JAR и `tikz-uml.sty` на `shiny239`; в `plantuml.rs` нет `require_safe_external_document_child()` |
| **`Ф3`** (`ST-BPMN`) | `HOSTED_GUI` | Zero-dep BPMN 2.0 XML + Win11 `96 DPI` smoke | Не принят полный нативный диск-раундтрип на Win11/10 |
| **`Ф4–Ф9`** | `QUEUED_BY_PRIORITY` | Корректно заблокированы до закрытия `Ф1B`/P0 | — |

### 4.2. Честный аудит **`ARCH-API-01`** (паритет UI ↔ API)

- **Что реально есть:** `22` нативные команды `#[tauri::command]` (`src-tauri/src/lib.rs:14-37`); изолированный in-memory TS-симулятор `StudioControlEngine` (`src/domain/studioControlApi.ts`, `1 843` LOC, `64` JSONL-операции — вызывается **только** в unit-тестах и DevTools-вкладке `PdfManualAnchorModal.tsx:251,268`); CLI `crates/tikzarium-cli/src/main.rs` (`582` LOC: только `doctor`, `help`, `build`).
- **Реальные пробелы `ARCH-API-01`:**
  1. Нет живого automation-моста к работающему окну Tauri (`window.__TIKZARIUM_STUDIO_API__` или headless JSONL-демон, аналог `tikzarium-qa-control` из замороженного `egui`).
  2. `0` JSONL-операций и `0` CLI-команд для `Typst/CeTZ`, `UML`, `BPMN`, `Asymptote ME-L3`, `WorkspaceToolset`, `Doctor`, `Export`, `CourseSamples`, `tz_inspect_data_dependencies`, `tz_open_relative_project_file`.
  3. `tikzarium-cli` отклоняет `--tex` для `.tex` файлов (`crates/tikzarium-cli/src/main.rs:91`) — т.е. CLI не умеет собирать `LuaLaTeX`-файлы (`AI88 #65/#68/#86`), а также не имеет `export`, `scan`/`patch`, `deps`, `--json` и stdio JSONL `control`.

### 4.3. Пробелы безопасности, IPC и доверия

1. **`external_document_privilege_notice()` не проброшен в Tauri GUI (`AGENTS.md #9`):** вызывается только в замороженном `crates/tikzarium-app/src/main.rs:929` (`0` ссылок в `apps/tikzarium-studio-tauri`). Под elevated `Administrator` на Windows в GUI нет видимого предупреждения о доверенных документах.
2. **Нет `require_safe_external_document_child()` в ряде дочерних запусков:** `crates/tikzarium-core/src/plantuml.rs:140,145,497,499`, `src-tauri/src/commands/state.rs:279,307` (`pdftoppm`/`gs`), `export_and_manuals.rs:33` (`kpsewhich`), `doctor_and_deps.rs:84` (`findtexmf`/`kpsewhich`).
3. **Недокументированный Ghostscript fallback:** `src-tauri/src/commands/state.rs:304-328` всё ещё падает на `gs -sDEVICE=pngalpha`, тогда как `requirementsLedger.ts:288` (`CORE-02`, `MOD-09`, `PDF-U01`) заявляет «без Ghostscript fallback».
4. **Таймаут и сообщение `probe_process.rs:79`:** всегда печатает `"TeX discovery child exceeded its deadline"` даже для `asy`/`typst`; холодный `asy --version` ограничен `5 с` (`asymptote.rs:145`).
5. **Плоские списки аргументов IPC:** `tz_save_document` (`8` аргументов, `#[allow(clippy::too_many_arguments)]`), `tz_export_publication_graphic` (`6`), `tz_plan_scientific_literal_edit` (`6`) вместо типизированных `Request` DTO.

### 4.4. Техдолг поддерживаемости и слепые зоны CI

| Файл | LOC | `useState` | `useCallback` | Замечание |
| --- | ---: | ---: | ---: | --- |
| `src/App.tsx` | **6 251** | **109** | **109** | `22+` модальных флагов; в `DirtyDocumentGuardModal` (`:6149,6228`) забыт `lineJumpRequest` |
| `src/components/CanvasStage.tsx` | **4 256** | 30 | 0 | Кандидат на поэтапный распил (`MOD-03`) |
| `src/domain/packageCanvasSemantics.ts` | **4 106** | — | — | Крупный монолитный модуль семантики |
| `src/components/InspectorAndHelpPane.tsx` | **3 601** | 12 | 0 | Два паттерна коммита + 3 вкладки |
| `src/components/TexSourceEditor.tsx` | **2 874** | 23 | 0 | Отдельный undo от холста |
| `src/components/AsymptoteWorkbenchModal.tsx` | **2 346** | 40 | 24 | Своя история, свои хоткеи, свой build-guard |
| `src/components/TypstWorkbenchModal.tsx` | **1 476** | 32 | 16 | Дублирует ту же инфраструктуру |
| `src/components/BpmnWorkbenchModal.tsx` | **964** | 19 | 20 | Дублирует ту же инфраструктуру |
| `src/components/UmlWorkbenchModal.tsx` | **846** | 30 | 11 | Дублирует ту же инфраструктуру |

- **Слепые зоны CI:** `0` компонентных тестов `.test.tsx`; `"lint": "tsc --noEmit"` не проверяет React Rules of Hooks (поэтому `P0` React Error #300 прошёл сквозь все `225` unit-тестов и `shiny239` `17/17`); Xvfb-скрипты (`qa_tauri_startup.py`, `qa_tauri_ui_viewports.py`) открывают только стартовый `.tex` без переключения 5 доменов и без проверки хоткеев на `RU`.

---

## 5. Следующие действия

Актуализированный план исполнения из 5 волн (`A`–`E`) и 3 вопроса на решение владельца зафиксированы в [2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md](../plans/2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md).
