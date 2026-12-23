/**
 * Product & Architectural Insights + Modernization Execution Roadmap (`docs/INSIGHTS_AND_PLANS_RU.md`).
 *
 * Captures the strategic product insights, feedback-loop architecture (Package-Semantic Direct
 * Canvas Authoring over Live Native TeX PDF Underlay), settled desktop stack decision
 * (`Tauri v2 + Rust`, with frozen `egui` donor `archive/egui-cp09-20261117`), block-by-block
 * functional/ergonomic specification (`ТЗ v3.0`, phases `Ф0`–`Ф9`), and phased execution status
 * for TikZarium Studio (`v1.0.1` released on `main`, `v1.1.0` `ST-SCI` active on `develop`).
 */

export interface ArchitecturalInsightCard {
  id: string;
  titleRu: string;
  problemObservedRu: string;
  architecturalShiftRu: string;
  measurableImpactRu: string;
}

export interface ExecutionWaveItem {
  waveId: string;
  titleRu: string;
  horizonRu: string;
  statusRu:
    | 'ВЫПУЩЕНО (MAIN)'
    | 'ГОТОВО НА DEVELOP'
    | 'ГОТОВО НА DEVELOP (ЖДЁТ Ф1B)'
    | 'СЛЕДУЮЩИЙ ЭТАП (WIN11)'
    | 'В РАБОТЕ (ВОЛНЫ 1–2 ГОТОВЫ)'
    | 'В ПЛАНЕ (Ф1C / ПОСТ-1.0)'
    | 'В ОЧЕРЕДИ ПРИОРИТЕТА';
  deliverablesRu: string[];
}

export const ARCHITECTURAL_INSIGHTS: ArchitecturalInsightCard[] = [
  {
    id: 'INS-01',
    titleRu: 'Замкнутый контур обратной связи: Рисование объектами пакетов поверх живой PDF-кальки 1:1',
    problemObservedRu:
      'Традиционные редакторы LaTeX разрывают цикл обратной связи: автор либо пишет код вслепую и ждёт ручной пересборки отдельного окна PDF, либо рисует абстрактные SVG-примитивы без понимания того, как их реально сверстает пакет (pgfplots, circuitikz, automata, chemfig).',
    architecturalShiftRu:
      'Холст работает как многослойный САПР с калькой: верхний интерактивный слой оперирует объектами подключённых пакетов (оси axis/groupplot, двухполюсники R/C/L/V/Do, состояния ДКА q_k, линзы, пружины coil, кольца chemfig), а непосредственно под сеткой с точностью 1:1 (1 см = 28.3465 pt) лежит PDF, собранный нативным IPC-вызовом `tz_render_pdf_underlay` через внешний `XeLaTeX` / `LuaLaTeX` (`-no-shell-escape`, `--disable-installer`), с плавным ползунком прозрачности 0–100%.',
    measurableImpactRu:
      'Честная визуальная верификация точного результата TeX прямо под курсором: любое смещение подписей, толщин линий или габаритов полосы набора видно при плавном кросс-фейде кальки без скрытой подмены движка.',
  },
  {
    id: 'INS-02',
    titleRu: 'Отказ от обязательных мета-тегов % tikzarium:n1: в пользу позиционного распознавания чистого TikZ',
    problemObservedRu:
      'Привязка интерактивности только к комментариям % tikzarium:n1:<hex> засоряет буфер .tex и делает внешние файлы из корпуса Scientific-142, AI88 и 5 курсов МГУ «немыми» на холсте до принудительного импорта.',
    architecturalShiftRu:
      'Используется прямой распознаватель и мутатор чистого идиоматического кода (`parseScenePackageObjects`, `crates/tikzarium-extensions::scientific_scan` + `SourcePatch`): команды \\draw, \\node, многострочные окружения \\begin{axis}...\\end{axis}, \\begin{groupplot}, \\addplot table, цепи to[R=...], автоматы \\node[state] и формулы \\chemfig читаются, выделяются и редактируются по строковым диапазонам без добавления служебных комментариев.',
    measurableImpactRu:
      '100% чистота экспортируемого .tex для Overleaf, arXiv и рецензируемых журналов при сохранении обратимого визуального редактирования через Инспектор и Undo.',
  },
  {
    id: 'INS-03',
    titleRu: 'Изоляция LaTeX-шапки во вкладку и 100% высоты под живой код чертежа',
    problemObservedRu:
      'Постоянно открытое верхнее подокно преамбулы (\\documentclass, \\usepackage, \\usetikzlibrary) отнимало 25–35% вертикальной высоты центрального редактора, хотя автор правит шапку редко, а 98% времени работает внутри \\begin{tikzpicture}.',
    architecturalShiftRu:
      'Вертикальный двухоконный сплиттер заменён на компактную 3-вкладочную полосу «Чертёж | Шапка (N) | Весь .tex». По умолчанию активна вкладка «Чертёж» на 100% высоты панели с сохранением реальных физических номеров строк файла; клик по ошибке в преамбуле автоматически переключает вкладку на «Шапка».',
    measurableImpactRu:
      '+35% полезной вертикальной ёмкости под код фигуры и полное исчезновение визуального шума служебной преамбулы.',
  },
  {
    id: 'INS-04',
    titleRu: 'Консолидация слоёв/кальки в стиле Photoshop и устранение тройного дублирования UI',
    problemObservedRu:
      'Управление подложкой находилось сверху холста (дискретный список 35/65/90% и плавающая кнопка «Убрать подложку»), CAD-слои и выдвижной ящик «Объекты (N) + Таблица» висели снизу под холстом, а «Дерево фигуры» дублировало их справа внизу Инспектора.',
    architecturalShiftRu:
      'Композитные слои сведены в единую вкладку «Слои (N)» правого дока в порядке наложения сверху вниз (1. Интерактивный чертёж + подслои CAD; 2. Калька PDF 1:1; 3. Калька-скан PNG/JPG; 4. Координатная сетка) с плавным ползунком непрозрачности 0–100% и единым «Деревом объектов сцены» (+ кнопка «Таблица»).',
    measurableImpactRu:
      'Единая ментальная модель слоёв, чистое поле чертежа и нулевое дублирование списков объектов.',
  },
  {
    id: 'INS-05',
    titleRu: 'Схемотехническая иконографика УГО (ГОСТ / IEC 60617 / ChemFig) вместо текстовой каши',
    problemObservedRu:
      'Длинные текстовые кнопки вроде «+Резистор R», «+Конденсатор C», «+Бензол C6H6» перегружали верхнюю палитру холста, переносились в несколько рядов и замедляли визуальный поиск.',
    architecturalShiftRu:
      'Текстовые выпадающие списки заменены на векторные условные графические обозначения (`PackageSchematicIcon`: резистор ГОСТ/IEC, конденсатор, индуктивность, источник ЭДС, земля GND, бензольное кольцо C₆, циклопентан C₅, скелетная связь R=O, линза, заделка ГОСТ) с кратким индексом и подробным русским тултипом.',
    measurableImpactRu:
      'Мгновенное считывание палитры периферическим зрением и экономия горизонтального пространства.',
  },
  {
    id: 'INS-06',
    titleRu: 'Принятое решение по стеку: Tauri v2 + Rust (при чистом ядре и замороженном egui-доноре)',
    problemObservedRu:
      'Развилка `egui 0.33.3 + Rust` против `Tauri v2 + Rust` требовала выбора единой первичной оболочки без потери нативного Rust-ядра, безопасности исходников и воспроизводимости сборки.',
    architecturalShiftRu:
      'Решением владельца от `2026-11-17` основной оболочкой зафиксирован **`Tauri v2 + Rust`** (`apps/tikzarium-studio-tauri/`). Чистая бизнес-логика вынесена в крейты `crates/tikzarium-core`, `crates/tikzarium-extensions` и `crates/tikzarium-cli` без UI-зависимостей; Tauri-хост экспортирует **`22` команды `#[tauri::command]`** (включая `XeLaTeX`/`LuaLaTeX`, `Asymptote`, `Typst/CeTZ`, `PlantUML`, `BPMN 2.0 XML`, публикационный SVG/PNG экспорт Poppler-only без Ghostscript и SHA-256 инспекцию зависимостей). Предыдущий `egui`-код заморожен в теге `archive/egui-cp09-20261117` как научный донор.',
    measurableImpactRu:
      'Опубликованы релизы `v1.0.0` и `v1.0.1` на Windows 11 Pro x64 (`96 DPI`); обеспечены строгая модульная сборка Vite (`< 500 kB`, 0 предупреждений) и полностью оффлайн работа без веб-сервера и телеметрии.',
  },
  {
    id: 'INS-07',
    titleRu: 'Честная оффлайн-архитектура и строгая очередь SCIENCE_FIRST_DATA_LAST',
    problemObservedRu:
      'Смешивание табличных CSV-визардов с базовой физико-математической графикой и непрозрачность контура компиляции подрывают доверие требовательного научного автора.',
    architecturalShiftRu:
      'Соблюдается строгий порядок этапов ST-SCI → ST-UML → ST-BPMN → ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA. Все внешние движки (`XeLaTeX`, `LuaLaTeX`, `Asymptote`, `Typst`, `pdftocairo`/`pdftoppm`) вызываются только локально через прямой `argv` с fail-closed проверками (без `-shell-escape`, `--disable-installer`, без автоустановки `@preview/*` и без скрытого fallback).',
    measurableImpactRu:
      'Воспроизводимый оффлайн-рендер реального PDF/SVG/PNG с контролем ревизий, SHA-256 зависимостей и честным разделением Linux/Xvfb-регрессий (`shiny239`) и нативной квалификации Windows 11.',
  },
  {
    id: 'INS-08',
    titleRu: 'API-First паритет UI ↔ API для ИИ-агентов и минимизации GUI E2E (ARCH-API-01)',
    problemObservedRu:
      'Проверка доменной логики, патчей исходника и Undo исключительно через хрупкие GUI E2E-тесты (Xvfb/Computer Use) замедляет разработку, повышает нестабильность и мешает надёжной работе ИИ-агентов с приложением.',
    architecturalShiftRu:
      'В ТЗ §2.13 (`ARCH-API-01`) зафиксирован обязательный инвариант: каждая UI-функция во всех предметных фазах `Ф0`–`Ф8` (с междоменной API-регрессией в `Ф9`) поставляется с детерминированным типизированным API (`StudioControlEngine` JSONL `v1/v2`: `64` операции, чистые доменные модули, GUI-независимое ядро `tikzarium-core`/`tikzarium-extensions`, `22` `#[tauri::command]` IPC и `tikzarium-cli`). GUI E2E резервируются только под WebView/окна ОС, темы, DPI, IME и короткий сквозной smoke.',
    measurableImpactRu:
      'Быстрые и воспроизводимые headless-контракты для всей предметной логики, минимальный объём тяжёлых GUI-прогонов и полноценное управление TikZarium Studio внешними ИИ-агентами и скриптами автоматизации.',
  },
];

export const EXECUTION_WAVES: ExecutionWaveItem[] = [
  {
    waveId: 'PHASE-F0',
    titleRu: 'Фаза Ф0 (`v1.0.0` → `v1.0.1`). TikZ/PGFPlots Scientific Studio на Tauri v2 + Rust',
    horizonRu: 'Выпущено `2026-12-10` (`v1.0.0`) / `2026-12-11` (`v1.0.1`) на `main`',
    statusRu: 'ВЫПУЩЕНО (MAIN)',
    deliverablesRu: [
      'Оболочка Tauri v2 + Rust (`apps/tikzarium-studio-tauri/`), 4 темы, UX-F01…F14, G3, редактор со сквозной нумерацией строк и 6 прямых инструментов TikZ поверх живой PDF-кальки 0–100%.',
      'Ядро `tikzarium-core` + `tikzarium-extensions`: безопасные патчи исходника, `DocumentSessionStore`, явные профили `XeLaTeX` и `LuaLaTeX` без silent fallback, `SCI142` (`142/142`) и `PGFPlots AT4` (`17/17`).',
      'Релиз `v1.0.1` (`66b80eaf`) принят на Windows 11 Pro x64 (`build 22631`, `96 DPI`); `120/192 DPI`, Win10 `W3` и Authenticode остаются в пост-`1.0` бэклоге (`Ф1C`).',
    ],
  },
  {
    waveId: 'PHASE-F1A',
    titleRu: 'Фаза Ф1A (`v1.1.0` / `ST-SCI`). Курсы МГУ, мастерские Asy/Typst и рефакторинг',
    horizonRu: 'Завершено на `develop` (`af7a169`, `2026-12-19`…`2026-12-21`)',
    statusRu: 'ГОТОВО НА DEVELOP (ЖДЁТ Ф1B)',
    deliverablesRu: [
      'Волна A: минимальный корпус из 5 курсов МГУ (`fixtures/courses-tikz/`, `20` образцов, `73/73` выразительных средств, `20/20 PASS` на `shiny239` и Win MiKTeX).',
      'Волны B1–B3: `32` библиотеки TikZ, `4` библиотеки PGFPlots, `16` пакетов-компаньонов, шаблон `msu-scientific`, Doctor `optionalPackages`, многострочный `ME-L3` (`axis`/`groupplot`/`table`), 18-я IPC `tz_inspect_data_dependencies` (SHA-256).',
      'Публикационный экспорт SVG / PNG 300 / PNG 600 DPI (`tz_export_publication_graphic`, fail-closed аудит SVG, `32 MiB`) и фикс `P0` `InvalidProjectRoot`.',
      'Волна C1 (`Asymptote` `ME-L2/L3`, `10/10` на `asy 2.87`) и Волна C2 (`Typst / CeTZ` `ME-L2`, 19-я IPC `tz_render_typst`, `6/6` оффлайн smoke на `typst 0.15.1` + `@preview/cetz:0.5.3`).',
      'Цикл рефакторинга (`1aa20a3..af7a169`): чистка мёртвых прототипов и `/api/*`, общий `process_util.rs`, разбиение `commands.rs` (9 модулей), `src/components/workbench/`, `StudioCommandPaletteActions.ts`, `shiny239` `17/17 = 0`.',
    ],
  },
  {
    waveId: 'PHASE-F1B',
    titleRu: 'Фаза Ф1B (Волна C). Нативная приёмка Windows 11 и релиз `v1.1.0`',
    horizonRu: 'Подготовка релиза `2026-12-23` (`VM-15971F09-E44`, `96 DPI`)',
    statusRu: 'СЛЕДУЮЩИЙ ЭТАП (WIN11)',
    deliverablesRu: [
      'Волны A (`1878634`) и B (`3701fce`) завершены (`shiny239` `20/20 = 0`, Playwright smoke + React Hooks AST linter, `ev.code` под `ЙЦУКЕН`, баннер `Administrator`, Poppler-only без Ghostscript, `100%` причин `disabled`, `PDF-подложка`/`Генераторы`).',
      'Exact-SHA сборка portable ZIP `v1.1.0` на Windows 11 Pro x64 (`W0/W4`): `asy.exe`, `pdftocairo.exe`/`pdftoppm.exe`, `typst.exe`, `@preview/cetz:0.5.3`, `siunitx.sty`; `96 DPI` `W3` PASS на `cc77001`, `120/192 DPI = BLOCKED_BY_RDP_SCALING`, японский/CJK IME исключён `2026-12-23`.',
      'Релизное закрытие `v1.1.0`: `RELEASE_NOTES_1_1_0_RU.md`, `KNOWN_ISSUES`, бамп 4 манифестов до `1.1.0`, прицельный 5-минутный Win11 smoke, merge `develop → main` и тег `v1.1.0`.',
    ],
  },
  {
    waveId: 'PHASE-F1C',
    titleRu: 'Фаза Ф1C. Консолидация `ST-SCI`, техдолг UI/ядра и пост-`1.0` платформы',
    horizonRu: 'Программные волны 1–2 выполнены; открыты пилот `T0–T8` и платформенный бэклог',
    statusRu: 'В РАБОТЕ (ВОЛНЫ 1–2 ГОТОВЫ)',
    deliverablesRu: [
      'Волна 1 (`Ф1C`, `2499f49`): матрица пакетов LaTeX (химия `chemfig`/`mhchem`/`modiagram`, электрика `circuitikz`/`tikz-timing`/`circuits.ee.IEC`, `9` TOML, `19` пакетов в `Doctor`, `17` мастерских, шаблоны `circuit`/`chemistry`, профиль `Химия и молекулы`), адаптеры `SC-GEO-001/004/008`, `SC-PATH-009`, `<StudioModalShell>` (`MOD-15`), `WorkspacePreferencesV2` (`MOD-12`), 500 property-тестов (`MOD-19`).',
      'Волна 2 (`Ф1C`, `MOD`: `18 implemented / 2 partial [MOD-03, MOD-10] / 0 proposal`): адаптеры `SC4–SC6` (`tikz-intersections`, `tikz-dimline`, `fillbetween[split]`, `arrows.meta` UI, `pgfmathdeclarefunction`, `\\foreach`, series literals, защита `+/++` и метаданные `scope`), Web Worker диагностик + двойная виртуализация `100k` + `O(N)` downsampler (`MOD-10`), `SourceTransactionStore` (`MOD-01`), рамки `U-G5` (`MOD-16`), навигатор `SCI142/AI88` + `LuaLaTeX #65/#68/#86` (`MOD-14`), `React.lazy` вторичных модалок (`MOD-02`) и бейдж `SC-DATA-005`.',
      'Остаются открытыми: пилот `T0–T8` на 5 реальных пользователях (`NOT_MEASURED`), кандидат `C3 Penrose` (`BLOCKED` — ждёт списка операций владельца), нативный `10k/100k` `p95`-замер на Windows 11, пакет `lua-tikz3dtools` (`CTAN` / `TeX Live >= 2024`), Windows `120/192 DPI`, физический Win10 `W3`, `Authenticode`, нативные `Linux R4–R5` и `macOS ARM M1/M4`.',
    ],
  },
  {
    waveId: 'PHASE-F2-F3',
    titleRu: 'Фазы Ф2–Ф3. `ST-UML` → `ST-BPMN` (`HOSTED_GUI` на `develop`)',
    horizonRu: 'Реализовано на `feat/v1.1.0-f1c-tail-f2-uml-f3-bpmn` + эргономическая волна E1–E4 (`UX-WS-01`); нативный Win11/10 `W3` открыт',
    statusRu: 'В РАБОТЕ (ВОЛНЫ 1–2 ГОТОВЫ)',
    deliverablesRu: [
      'Ф2 (`ST-UML`): 6 видов UML 2.5 (`pgf-umlcd` v0.3, `pgf-umlsd` v0.7, component/usecase/state/activity + внешний `PlantUML SANDBOX` без автоустановки), `plantuml.rs`, 21-я IPC `tz_render_plantuml`, 2 манифеста (`11` всего), 7 негативных правил (generic flowchart отклонён), `ME-L3` `SourcePatch`+Undo, `14` карточек `F1` и `UmlWorkbenchModal`.',
      'Ф3 (`ST-BPMN`, до инженерии): нативный zero-dep OMG BPMN 2.0 XML + BPMNDI (`bpmn.rs` + `bpmnStudio.ts`, отказ от `bpmn-js` из-за лицензии watermark и reserialization), 22-я IPC `tz_validate_and_export_bpmn`, XXE-отказ, сохранность `extensionElements` (`camunda:*`/`zeebe:*`)/комментариев/CRLF, интерактивный SVG-холст, экспорт audited SVG/TikZ/PDF и `12` карточек `F1` (НЕ execution engine).',
      'Эргономика и настраиваемые наборы элементов (`UX-WS-01`, волны `E1–E4`): 6 пресетов (`sci-tikz` по умолчанию скрывает лишние домены `Asy/Typst/UML/BPMN` из тулбаров), поповер `⚙ Наборы`, WCAG 2.1 AA для всех 4 тем, компактный header `1024 px`, `Ctrl+K` во всех доменах, динамические размеры UML SVG и perimeter-clipping стрелок BPMN, клавиатурные сплиттеры.',
    ],
  },
  {
    waveId: 'WAVE-D',
    titleRu: 'Волна D. Реальный `ARCH-API-01`, типизация IPC, единый каркас верстаков и типографика',
    horizonRu: 'Реализовано на `develop` после выпуска `v1.1.0` (`caa3b7f`)',
    statusRu: 'ГОТОВО НА DEVELOP',
    deliverablesRu: [
      '`crates/tikzarium-cli`: подкоманды `doctor [--json]`, `build --engine xelatex|lualatex` (`.tex`/`.tikz`/`.asy`/`.typ`/`.uml`/`.bpmn`), `export`, `scan`, `patch`, `deps`, `control` (ограниченный `1 MiB` stdio JSONL-сервер); `11/11` unit + `5/5` integration (`doctor_unix.rs`), `clippy -D warnings = 0`.',
      '`StudioControlEngine`: `98` операций (`64` v1/v2 + `34` мультидоменных в `studioMultiDomainOps.ts`), жёсткая allowlist/bounds-валидация и XXE fail-closed; opt-in живой мост `window.__TIKZARIUM_STUDIO_API__` (`liveStudioAutomationBridge.ts`, безопасный `indexOf`/`slice` патч вместо `String.replace`).',
      'Типизированные IPC Request DTO в `src-tauri/src/commands/` (`SaveDocumentRequest`, `ExportPublicationGraphicRequest`, `PlanScientificLiteralEditRequest`, `RenderFailureMeta` — `0` `too_many_arguments`); `TAURI_V2_IPC_CATALOG` синхронизирован со всеми `22` зарегистрированными `#[tauri::command]`.',
      'Единый каркас верстаков (`WorkbenchInlineShell`, `useWorkbenchShortcuts`, `useWorkbenchDocument`) во всех 4 вторичных студиях (`Asymptote`, `Typst/CeTZ`, `UML 2.5`, `BPMN 2.0`) с индивидуальными `<Suspense>`, единым статус-баром и единой UI-типографикой (`var(--font-sans)` + `tabular-nums`, линейки без хардкода `JetBrains Mono`, `320` микрошрифтов подняты до `>= 11px`).',
    ],
  },
  {
    waveId: 'WAVE-E',
    titleRu: 'Волна E. Нативная семантика TikZ: переменные, якоря/`positioning`, реляционная геометрия и автоподключение библиотек',
    horizonRu: 'Реализовано на `develop` сразу после Волны D (`a9e8404`)',
    statusRu: 'ГОТОВО НА DEVELOP',
    deliverablesRu: [
      '`tikzSemanticEngine.ts` (zero-`eval`): разбор `\\pgfmathsetmacro`/`\\def`/`\\newcommand`, безопасный рекурсивный `pgfmath`-оценщик (`+ - * /`, единицы, `sqrt/sin/cos/tan/abs` в градусах, проверка безопасности символьных размерностей и обёртка `{2*\\R}`).',
      'Позиционирование и якоря: именованные `\\coordinate`, узловые якоря (`north`/`south`/`east`/`west`/`base`/...), `positioning` (`right=0.8cm of N1`) и ортогональные проекции `(A |- B)` / `(A -| B)`.',
      'Реляционная геометрия (настоящий идиоматический TikZ): `name intersections={of=pA and pB}`, перпендикуляр `calc` `($(A)!(P)!(B)$)` + `\\pic {right angle}`, середина `($(A)!0.5!(B)$)`, дуга угла `\\pic {angle}` (`angles`+`quotes`) и параметрическая дуга `arc`.',
      'UI и `ARCH-API-01`: карточка «Переменные и геометрия TikZ» и кнопка `ƒ` привязки в `Свойства`, динамический рендер `\\R`/`at_ref`/`relative_of` и маркеры точек на `CanvasStage`, автодополнение переменных/координат/идиом и 1-клик баннер недостающих библиотек в `TexSourceEditor`, +`13` API-операций `tikz.*` (`111` всего в `StudioControlEngine`).',
    ],
  },
  {
    waveId: 'WAVE-TS',
    titleRu: 'Волны TS-0…TS-8 (ТЗ v3.2). Полная семантика PGF/TikZ, Clean-TikZ CST и 11 научных пакетов',
    horizonRu: 'Реализовано и проверено на `develop` (`shiny239` `UNIT_EVENT` / `HOSTED_GUI`)',
    statusRu: 'ГОТОВО НА DEVELOP',
    deliverablesRu: [
      '`TS-0` (`56536d0`): неразрушающая Tier-2 PGF-телеметрия (`_tz_driver.tex`, `TZP:` через `\\wlog`/`\\write-1`, `0.00000 pt` `/CropBox`, калибровка 1:1 `< 0.05 мм`), 18 TOML-манифестов, 42 библиотеки TikZ.',
      '`TS-1..TS-2` (`d0b3717`): dual-runtime zero-regex Clean-TikZ CST (Rust + TS, 37-кейс общий контракт), `24` IPC-команды (`+tz_parse_tikz_cst`, `+tz_plan_tikz_constraint_patch`), каскад `pgfkeys`, стек аффинных матриц `CTM`, `pgfonlayer`, `CanvasScopedClipsDefs` и `InspectorStyleCascadeCard`.',
      '`TS-3..TS-4` (`f10a4ca`, `4b8fc59`): `pgfmath`, `\\tikzmath`, все 10 систем координат, `calc`/`let`, `\\foreach` preview, `< 2 мс` `SceneDependencyDag`, `PathActionGraph` (9 действий / 17 сегментов), `scan_general_native_plots` (`SC-PLOT-008`), `CanvasCleanSceneLayer` и `InspectorPathAndVisualsCard`.',
      '`TS-5..TS-7` (`858ef6b`, `f177f22`, `365c491`): `parseCleanNodeSpec` (`multipart`, `label`/`pin`, `fit`, `positioning`), 25 пар пересечений кривых (вкл. De Casteljau Cubic–Cubic), `PGF-QUOTES-BABEL`, `\\matrix`/`chains`/`trees`/`\\graph` (+ `PGF-MATRIX-BEAMER-AMP` и Lua `#68`), 11 глубоких пакетных адаптеров (`pgfplots`, `tkz-euclide` + Lua `#65`, `circuitikz`, `tikz-cd`, `forest`, `chemfig`/`modiagram`/`mhchem`, `tikz-3dplot`, `tikz-optics`, `stanli`, `tikz-dimline`, `quantikz`), удаление режимов `canvas-n1`/`hybrid`.',
      '`TS-8`: квалификация `142/142 SCI142 + 20/20 MSU + 88/88 AI88` (`85 XeLaTeX + 3 LuaLaTeX #65/#68/#86`), стресс `G3`, 3 независимых цикла `review-agent` (`10+8+7` правок), синхронизация реестров и `shiny239_qa.sh --mode full`.',
    ],
  },
  {
    waveId: 'PHASE-F4-F9',
    titleRu: 'Фазы Ф4–Ф9. `ST-ENG` → `ST-CHEMBIO` → `ST-ANIM` → `ST-OTHER` → `ST-DATA` → консолидация',
    horizonRu: 'Последовательная очередь (`ST-DATA` строго последним)',
    statusRu: 'В ОЧЕРЕДИ ПРИОРИТЕТА',
    deliverablesRu: [
      'Ф4 (`ST-ENG`): `CircuiTikZ`, `WaveDrom`, `SchemDraw`, `WireViz` (контроль соединений/единиц, доверие для Python). Ф5 (`ST-CHEMBIO`): `chemfig`/`mhchem`/`modiagram`/`RDKit` и биологические схемы.',
      'Ф6 (`ST-ANIM`, до `ST-OTHER`): `Manim`, сцены, timeline, отмена и медиа-экспорт. Ф7 (`ST-OTHER`): `Graphviz`/`D2`/`Mermaid`/`LikeC4`, обмен SVG/Ipe/Excalidraw, междвижковая `Publication Studio`, opt-in `Kroki`.',
      'Ф8 (`ST-DATA`, строго последним): `Data Figure`, импорт/очистка/маппинг таблиц, статистика, `Vega-Lite`/`Matplotlib`/`Gnuplot`/`Plotly`. Ф9: финальная междоменная и мультиплатформенная консолидация.',
    ],
  },
];

export function buildInsightsAndPlansMarkdownRu(): string {
  const lines: string[] = [
    '# Техническое задание (ТЗ v3.0, отфазированное `Ф0`–`Ф9`), архитектурные инсайты и план развития TikZarium Studio (`INSIGHTS & PLANS`)',
    '',
    '> Автогенерируемый документ (источник: `apps/tikzarium-studio-tauri/src/domain/insightsAndPlans.ts`). Актуализировано **`2026-12-23`**: базовый релиз **`v1.0.1`** (`main`), подготовка **`v1.1.0` (Волна C)** на `develop` (`22` IPC-команды `Tauri v2 + Rust`, Poppler-only без Ghostscript, без веб-сервера и без телеметрии: `Ф1C` + Волны `E1–E4`/A/B + `Ф2 ST-UML` / `Ф3 ST-BPMN` `preview / HOSTED_GUI`). Полное нормативное ТЗ по фазам `Ф0`–`Ф9`: [PRODUCT_SPEC.md](PRODUCT_SPEC.md) · Навигатор: [INDEX_RU.md](INDEX_RU.md).',
    '',
    '---',
    '',
    '## 1. Ключевые продуктовые и архитектурные инсайты',
    '',
  ];

  for (const ins of ARCHITECTURAL_INSIGHTS) {
    lines.push(`### ${ins.id}. ${ins.titleRu}`);
    lines.push(`- **Наблюдаемая проблема**: ${ins.problemObservedRu}`);
    lines.push(`- **Архитектурное решение**: ${ins.architecturalShiftRu}`);
    lines.push(`- **Измеримый эффект для пользователя**: ${ins.measurableImpactRu}`);
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 2. Принятый стек: `Tauri v2 + Rust` (историческая фиксация выбора от `2026-11-17`)');
  lines.push('');
  lines.push('- **Выбранная первичная оболочка:** **`Tauri v2 + Rust`** (`apps/tikzarium-studio-tauri/`), релизы `v1.0.0` (`2026-12-10`) и `v1.0.1` (`2026-12-11`) на `main`.');
  lines.push('- **Замороженный донор:** исторический `egui`-интерфейс сохранён в теге `archive/egui-cp09-20261117` и крейте `crates/tikzarium-app` без новой разработки GUI.');
  lines.push('- **Разделение слоёв:** чистые платформонезависимые крейты `tikzarium-core`, `tikzarium-extensions`, `tikzarium-cli` не зависят от `tauri` или `eframe`; оболочка общается с ядром строго через **22 типизированные команды `#[tauri::command]`** без локального HTTP-сервера и без сетевых fallback-запросов.');
  lines.push('');
  lines.push('| Критерий | Итоговое решение в TikZarium Studio |');
  lines.push('| --- | --- |');
  lines.push('| **Оболочка и редактор кода** | `Tauri v2` + React 19 / TypeScript + Vite (`< 500 kB` на чанк, 0 предупреждений) |');
  lines.push('| **Ядро парсинга, патчей и сборки** | Чистый Rust (`tikzarium-core`, `tikzarium-extensions`, `src-tauri/src/commands/`) |');
  lines.push('| **Внешние научные движки (оффлайн)** | `XeLaTeX` / `LuaLaTeX` (`-no-shell-escape`, `--disable-installer`), `Asymptote` (`-safe`), `Typst` (оффлайн-проверка `@preview/*`), Poppler (`pdftocairo`/`pdftoppm`) |');
  lines.push('| **Защита исходников** | `DocumentSessionStore`, `baseline_sha256` + проверка байтов на диске, no-op Open/Save, явный Undo/Redo |');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 3. Функционально-эргономическое ТЗ v3.0 по блокам рабочего окна');
  lines.push('');
  lines.push('### Блок 1. Верхняя командная полоса приложения (`App Header`)');
  lines.push('- **Назначение**: переключение документа, профиль научной фигуры, раскладка экрана (`Холст`, `3 панели`, `Код`), вызов «Мастерских», образцов из курсов МГУ, мастерских `Asy .asy` и `Typst .typ`, PDF-мануала, Doctor, сборки и экспорта.');
  lines.push('- **Эргономический инвариант**: компактный ряд без дублирования настроек сетки или слоёв.');
  lines.push('');
  lines.push('### Блок 2. Верхняя полоса вида холста и кальки (`Canvas View & Tracing Bar`)');
  lines.push('- **Назначение**: переключение режима просмотра (`Чертёж` | `PDF` | `2 окна` | `Калька`), **плавный ползунок прозрачности `Калька [━━●━] 0–100%`**, выбор сетки (`Декарт` | `r·θ` | `30°`), магнит привязки и поповер `Вид ▾`.');
  lines.push('');
  lines.push('### Блок 3. Схемотехническая палитра пакетов (`Schematic Package Palette`)');
  lines.push('- **Назначение**: быстрые вставки вспомогательных TeX-сниппетов через векторные УГО-значки (`PackageSchematicIcon`) с подробными русскими тултипами. Вспомогательные сниппеты `CircuiTikZ`/`ChemFig` не означают закрытия этапов `ST-ENG`/`ST-CHEMBIO`.');
  lines.push('');
  lines.push('### Блок 4. Левый вертикальный рельс базовой геометрии (`38px CAD Rail`)');
  lines.push('- **Назначение**: курсор (`V`), рамка (`B`), 6 базовых примитивов TikZ (`L`, `A`, `R`, `C`, `N`, `S`) и контекстные чертёжные инструменты.');
  lines.push('');
  lines.push('### Блок 5. Рабочее поле листа 1:1 и строка телеметрии (`1:1 Stage & Telemetry Footer`)');
  lines.push('- **Назначение**: физический лист в сантиметрах (`1 см = 28.3465 pt`) с 4 композитными слоями (Сетка → Калька-скан → Калька PDF 1:1 → Векторный чертёж с узловыми ручками) и лаконичной строкой координат.');
  lines.push('');
  lines.push('### Блок 6. Центральный редактор кода `.tex` (`3-Tab Source Editor`)');
  lines.push('- **Назначение**: вкладки **`Чертёж`** (по умолчанию на 100% высоты со сквозными номерами строк), **`Шапка (N)`** и **`Весь .tex`**, подсветка для 4 тем, Softwrap `Alt+Z`, Поиск/Замена и `Shift+F1` PDF-мануал.');
  lines.push('');
  lines.push('### Блок 7. Правый 3-вкладочный инженерный док (`Свойства | Слои (N) | F1 · Аудит`)');
  lines.push('- **Вкладка `Свойства`**: контекстные параметры, единая кнопка «Применить к исходнику», CP09 Rust Inspector и read-only панель SHA-256 зависимостей данных.');
  lines.push('- **Вкладка `Слои (N)`**: непрозрачность слоёв 0–100%, 4 композитных слоя и единое дерево объектов сцены.');
  lines.push('- **Вкладка `F1 · Аудит`**: русская контекстная карточка F1, диагностика с переходом к точному файлу и Quick Fix.');
  lines.push('');
  lines.push('### Блок 8. Модальные мастерские вторичных научных профилей (`Asymptote` / `Typst / CeTZ`)');
  lines.push('- **Назначение**: в `v1.1.0` профили `.asy` и `.typ` работают в лениво загружаемых модальных мастерских поверх общих компонентов `src/components/workbench/` (LF/CRLF-редактор с gutter, трекинг зависимостей SHA-256, fail-closed экспорт `PDF / SVG / PNG 300 / PNG 600 DPI`, inline-подтверждение потери правок).');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 4. Отфазированный план реализации (`Ф0`–`Ф9`, синхронно с `PRODUCT_SPEC.md`)');
  lines.push('');

  for (const w of EXECUTION_WAVES) {
    lines.push(`### ${w.waveId}: ${w.titleRu}`);
    lines.push(`- **Горизонт**: ${w.horizonRu}`);
    lines.push(`- **Статус**: **${w.statusRu}**`);
    lines.push('- **Ключевые результаты**:');
    for (const d of w.deliverablesRu) {
      lines.push(`  - ${d}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
