/**
 * Product & Architectural Insights + Modernization Execution Roadmap (`docs/INSIGHTS_AND_PLANS_RU.md`).
 *
 * Captures the strategic product insights, feedback-loop architecture (Package-Semantic Direct
 * Canvas Authoring over Live Native TeX PDF Underlay), settled desktop stack decision
 * (`Tauri v2 + Rust`, with frozen `egui` donor `archive/egui-cp09-20261117`), block-by-block
 * functional/ergonomic specification (`ТЗ v2.5`), and wave-by-wave execution status for
 * TikZarium Studio (`v1.0.1` released on `main`, `v1.1.0` `ST-SCI` active on `develop`).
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
    | 'ГОТОВО НА DEVELOP (ЖДЁТ ВОЛНЫ D)'
    | 'СЛЕДУЮЩИЙ ЭТАП (WIN11 / НАТИВНАЯ ПРИЁМКА)';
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
      'Решением владельца от `2026-11-17` основной оболочкой зафиксирован **`Tauri v2 + Rust`** (`apps/tikzarium-studio-tauri/`). Чистая бизнес-логика вынесена в крейты `crates/tikzarium-core`, `crates/tikzarium-extensions` и `crates/tikzarium-cli` без UI-зависимостей; Tauri-хост экспортирует **19 команд `#[tauri::command]`** (включая `XeLaTeX`/`LuaLaTeX`, `Asymptote`, `Typst/CeTZ`, публикационный SVG/PNG экспорт и SHA-256 инспекцию зависимостей). Предыдущий `egui`-код заморожен в теге `archive/egui-cp09-20261117` как научный донор.',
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
];

export const EXECUTION_WAVES: ExecutionWaveItem[] = [
  {
    waveId: 'WAVE-1',
    titleRu: 'Волна 1 (`v1.0.0` → `v1.0.1`). TikZ/PGFPlots Scientific Studio на Tauri v2 + Rust',
    horizonRu: 'Выпущено `2026-12-10` (`v1.0.0`) / `2026-12-11` (`v1.0.1`)',
    statusRu: 'ВЫПУЩЕНО (MAIN)',
    deliverablesRu: [
      'Основная оболочка Tauri v2 + Rust (`apps/tikzarium-studio-tauri/`), 4 темы, UX-F01…F14, G3, редактор кода со сквозной нумерацией строк и 6 прямых инструментов TikZ поверх живой PDF-кальки 0–100%.',
      'Ядро `tikzarium-core` + `tikzarium-extensions`: безопасные патчи исходника, `DocumentSessionStore`, явные профили `XeLaTeX` и `LuaLaTeX` без silent fallback, `SCI142` (`142/142`) и `PGFPlots AT4` (`17/17`).',
      'Релиз `v1.0.1` (`66b80eaf`) выпущен на Windows 11 Pro x64 (`build 22631`, `96 DPI`); `120/192 DPI`, физический Win10 `W3` и Authenticode остаются в пост-`1.0` бэклоге.',
    ],
  },
  {
    waveId: 'WAVE-2',
    titleRu: 'Волна 2 (`v1.1.0` / `ST-SCI`). Волны A, B1–B3, C1 (Asymptote), C2 (Typst/CeTZ) и рефакторинг',
    horizonRu: 'Завершено на ветке `develop` (`2026-12-19`…`2026-12-21`)',
    statusRu: 'ГОТОВО НА DEVELOP (ЖДЁТ ВОЛНЫ D)',
    deliverablesRu: [
      'Волна A: минимальный корпус из 5 курсов МГУ (`fixtures/courses-tikz/`, `20` образцов, `73/73` выразительных средств, `20/20 PASS` на `shiny239` и Win MiKTeX).',
      'Волны B1–B3: `32` библиотеки TikZ, `4` библиотеки PGFPlots, `16` пакетов-компаньонов, шаблон `msu-scientific`, Doctor `optionalPackages`, многострочный `ME-L3` (`axis`/`groupplot`/`table`), 18-я IPC `tz_inspect_data_dependencies` (SHA-256).',
      'Публикационный экспорт SVG / PNG 300 / PNG 600 DPI (`tz_export_publication_graphic`, fail-closed аудит SVG) и фикс `P0` `InvalidProjectRoot` из ревью `v1.0.1`.',
      'Волна C1 (Asymptote `ME-L2/L3`): OpenGL 3D, `10` пресетов, `14` карточек F1, `ASYMPTOTE_DIR`, сканер зависимостей (`10/10` smoke на `asy 2.87`).',
      'Волна C2 (Typst / CeTZ `ME-L2`): `typst 0.15.1` + оффлайн-кэш `@preview/cetz:0.5.3`, 19-я IPC `tz_render_typst`, `6` пресетов, `12` карточек F1, сканер зависимостей (`6/6` оффлайн smoke, `17/17 = 0` QA на `shiny239`).',
      'Цикл синхронизации и рефакторинга (`2026-12-21`): единое ТЗ/архитектура/реестр, удаление мёртвых экранов прототипа и `/api/...` вызовов, архивирование легаси `egui` CI/скриптов, общий `process_util.rs`, разбиение `commands.rs` и общие компоненты мастерских `workbench/`.',
    ],
  },
  {
    waveId: 'WAVE-3',
    titleRu: 'Волна 3 (`v1.1.0` Волна D). Нативная квалификация Windows 11 и пост-`1.0` бэклог',
    horizonRu: 'Следующий исполнимый этап (`win11-cloud`, `build 22631`)',
    statusRu: 'СЛЕДУЮЩИЙ ЭТАП (WIN11 / НАТИВНАЯ ПРИЁМКА)',
    deliverablesRu: [
      'Exact-SHA сборка portable ZIP на Windows 11 Pro x64 (`W0/W1`): проверка `asy.exe`, `pdftocairo.exe`, `typst.exe`, `siunitx.sty`, прогон `20/20` корпуса курсов на MiKTeX (`--disable-installer`).',
      'Интерактивный `W3` smoke (IME, `CourseSamplesModal`, CSV-график с `extra_texinputs_dir`, экспорт SVG/PNG, мастерские `.asy`/`.typ`) и чистое развёртывание/откат `W4`.',
      'Пост-`1.0` бэклог: Windows `120/192 DPI`, физический Win10 `W3`, подпись Authenticode, а также `C3 Penrose` (только после утверждения списка операций владельцем) и следующие домены `ST-UML → … → ST-DATA`.',
    ],
  },
];

export function buildInsightsAndPlansMarkdownRu(): string {
  const lines: string[] = [
    '# Техническое задание (ТЗ v2.5), архитектурные инсайты и план развития TikZarium Studio (`INSIGHTS & PLANS`)',
    '',
    '> Автогенерируемый документ (источник: `apps/tikzarium-studio-tauri/src/domain/insightsAndPlans.ts`). Актуализировано **`2026-12-21`**: базовый релиз **`v1.0.1`** (`main`, Windows 11 Pro x64 `96 DPI`), активный цикл **`v1.1.0` (`ST-SCI`)** на `develop` (`19` IPC-команд `Tauri v2 + Rust`, без веб-сервера и без телеметрии). Полный навигатор документации: [INDEX_RU.md](INDEX_RU.md).',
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
  lines.push('- **Разделение слоёв:** чистые платформонезависимые крейты `tikzarium-core`, `tikzarium-extensions`, `tikzarium-cli` не зависят от `tauri` или `eframe`; оболочка общается с ядром строго через **19 типизированных команд `#[tauri::command]`** без локального HTTP-сервера и без сетевых fallback-запросов.');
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
  lines.push('## 3. Функционально-эргономическое ТЗ v2.5 по блокам рабочего окна');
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
  lines.push('## 4. Статус волн реализации (Execution Waves)');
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
