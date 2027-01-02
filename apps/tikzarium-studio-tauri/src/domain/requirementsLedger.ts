export type ImplementationStatus = 'implemented' | 'partial' | 'proposal';

export type RustUpstreamStatus = 'rust-main' | 'rust-develop' | 'rust-pr-190' | 'rust-proposal';

export type LedgerGroupId =
  | 'core-acceptance'
  | 'roadmap-stages'
  | 'ux-audit'
  | 'sci142-reqs'
  | 'ai88-packages-libs'
  | 'ai88-cases'
  | 'studio-fe'
  | 'modernization-20';

export type LedgerEntryKind = 'REQ' | 'ROADMAP' | 'FE' | 'BLUEPRINT' | 'REFACTOR';

export interface LedgerEntry {
  id: string;
  group: LedgerGroupId;
  kind: LedgerEntryKind;
  titleRu: string;
  studioStatus: ImplementationStatus;
  rustStatus: RustUpstreamStatus;
  noteRu: string;
}

export interface ModernizationTaskSpec {
  id: string;
  trackRu: string;
  priority: 'P0' | 'P1' | 'P2';
  studioStatus: ImplementationStatus;
  titleRu: string;
  problemRu: string;
  scopeAndActionRu: string;
  statusNoteRu: string;
  relatedIds: string[];
}

export const LEDGER_GROUP_LABELS: Record<LedgerGroupId, string> = {
  'core-acceptance': '1. Базовые контракты, гейты приёмки и платформы (CORE / U-G / T / W / R)',
  'roadmap-stages': '2. Продуктовый Roadmap SCIENCE_FIRST_DATA_LAST (ST-SCI … ST-DATA)',
  'ux-audit': '3. Критический UX-аудит (UX-F01 … UX-F14)',
  'sci142-reqs': '4. Нормативные требования корпуса Scientific-142 R4 (103 требования SC-*)',
  'ai88-packages-libs': '5. Каталог AI88: 35 специализированных пакетов и 23 библиотеки TikZ',
  'ai88-cases': '6. Ведомость AI88: все 88 предметных сценариев (#01 … #88)',
  'studio-fe': '7. Функциональные элементы (FE) TikZarium Studio (N1, P01–P80, E01–E08, F01–F16, EXT, PDF, API)',
  'modernization-20': '8. План модернизации и рефакторинга (MOD-01 … MOD-20)',
};

export const IMPLEMENTATION_STATUS_LABELS: Record<ImplementationStatus, string> = {
  implemented: 'РЕАЛИЗОВАНО',
  partial: 'ЧАСТИЧНО (СТЕНД / ПОДМНОЖЕСТВО)',
  proposal: 'ОПИСАНИЕ-ПРЕДЛОЖЕНИЕ',
};

export const RUST_STATUS_LABELS: Record<RustUpstreamStatus, string> = {
  'rust-main': 'Реализовано в Rust main (v1.0.1)',
  'rust-develop': 'В develop (v1.1.0 / Ф1A–Ф1C)',
  'rust-pr-190': 'Интегрировано в main/develop',
  'rust-proposal': 'В очереди / не в Rust-ядре',
};

export const MODERNIZATION_TASKS_20: ModernizationTaskSpec[] = [
  {
    id: 'MOD-01',
    trackRu: 'I. Декомпозиция монолитов и архитектура состояния',
    priority: 'P0',
    studioStatus: 'implemented',
    titleRu: 'Декомпозиция управления ревизиями App.tsx на SourceTransactionStore',
    problemRu:
      'Корневой App.tsx концентрировал историю ревизий, выборку фигур, триаду статусов сборки/PDF, роутинг модальных окон и синхронизацию настроек в одном компоненте.',
    scopeAndActionRu:
      'Выделить детерминированный редьюсер транзакций документа (SourceTransactionStore) и изолированные хуки сессии/сборки/раскладки поверх существующего Rust `DocumentSessionStore`.',
    statusNoteRu: 'Реализовано в src/domain/sourceTransactionStore.ts (+ тест) и подключено через txState/txStateRef в App.tsx (Ф1C Волна 2C).',
    relatedIds: ['CORE-03', 'U-G1', 'API-V2'],
  },
  {
    id: 'MOD-02',
    trackRu: 'I. Декомпозиция монолитов и архитектура состояния',
    priority: 'P0',
    studioStatus: 'implemented',
    titleRu: 'Консолидация вторичных модальных окон и ленивое разделение чанков React.lazy',
    problemRu:
      'Рядом со StudioWorkshopsHubModal жили вторичные модальные окна с пересечением маршрутов PGFPlots и статической загрузкой в начальный бандл.',
    scopeAndActionRu:
      'Вынести вторичные модальные окна в асинхронные чанки React.lazy + условный рендер и извлечь генератор SVG в лёгкий модуль svgExportMarkup.ts.',
    statusNoteRu: 'Реализовано в App.tsx (React.lazy + conditional Suspense для NewDocumentTemplate/PublicationExport/RevisionHistoryDiff/WorkspaceSnippets/FigureCollectionExplorer) и src/domain/svgExportMarkup.ts (Ф1C Волна 2D).',
    relatedIds: ['E02', 'E07', 'EXT-01', 'EXT-02'],
  },
  {
    id: 'MOD-03',
    trackRu: 'I. Декомпозиция монолитов и архитектура состояния',
    priority: 'P1',
    studioStatus: 'partial',
    titleRu: 'Модульное разбиение CanvasStage, TexSourceEditor и InspectorAndHelpPane на подмодули',
    problemRu:
      'Три ключевые панели рабочей студии превышают 2 000–4 000 строк каждая, смешивая геометрию, ввод указателя, парсинг и отображение карточек.',
    scopeAndActionRu:
      'Разделить каждую панель на компактные подмодули (<450 строк): рендерер фигур, слой CAD-ручек/привязок и линеек для холста; сплиттер преамбулы и подсветка для редактора; свойства и F1 для инспектора.',
    statusNoteRu: 'Частично выполнено (Ф1C): вынесены InspectorScientificAdaptersCard.tsx, InspectorDataDependenciesCard.tsx, TexEditorVirtualWindow.ts, CanvasOverlayWidgets.tsx и CanvasRulersAndGridSvg.tsx; дальнейшее дробление до <450 строк продолжается итеративно.',
    relatedIds: ['E01', 'E03', 'UX-F07', 'UX-F08'],
  },
  {
    id: 'MOD-04',
    trackRu: 'I. Декомпозиция монолитов и архитектура состояния',
    priority: 'P0',
    studioStatus: 'implemented',
    titleRu: 'Единый ревизионный контракт SourcePatch с проверкой дайджеста и обратимым патчем Undo',
    problemRu:
      'Часть генераторов модифицировала исходник без атомарного байтового/диапазонного патча с проверкой старого текста, дайджеста ревизии и сохранением CRLF/LF.',
    scopeAndActionRu:
      'Ввести единый модуль sourcePatchEngine.ts (applyCheckedSourcePatch, applyCheckedLineRangePatch, expectedDigest, inversePatch, byteDelta) в соответствии с SC-SRC-005…008.',
    statusNoteRu: 'Реализовано в src/domain/sourcePatchEngine.ts и используется всеми операциями packageCanvasSemantics.ts.',
    relatedIds: ['SC-SRC-005', 'SC-SRC-006', 'SC-SRC-008', 'CORE-03'],
  },
  {
    id: 'MOD-05',
    trackRu: 'II. Выравнивание с продуктовым Roadmap SCIENCE_FIRST_DATA_LAST',
    priority: 'P0',
    studioStatus: 'implemented',
    titleRu: 'Продуктовое гейтирование этапов ST-SCI → ST-UML → ST-BPMN → ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA',
    problemRu:
      'В витрине «Мастерских» аналитические инструменты ST-DATA стояли без явной маркировки очереди рядом с базовой научной графикой ST-SCI.',
    scopeAndActionRu:
      'Ввести явную маркировку ROADMAP_STAGE_META во всех инструментах холста, Инспекторе и StudioWorkshopsHubModal с приоритетом 1. Наука (ST-SCI) и выносом 8. Статистика (ST-DATA) в конец очереди.',
    statusNoteRu: 'Реализовано в packageCanvasSemantics.ts, StudioWorkshopsHubModal.tsx и InspectorAndHelpPane.tsx.',
    relatedIds: ['ST-SCI', 'ST-DATA', 'P19', 'P35', 'F16'],
  },
  {
    id: 'MOD-06',
    trackRu: 'II. Выравнивание с продуктовым Roadmap SCIENCE_FIRST_DATA_LAST',
    priority: 'P0',
    studioStatus: 'implemented',
    titleRu: 'Прямое распознавание и рисование идиоматического TikZ/пакетов без комментариев % tikzarium:n1:<hex>',
    problemRu:
      'Интерактивные ручки холста ранее работали только для строк с hex-маркером % tikzarium:n1:, тогда как чистый авторский код TikZ оставался неинтерактивным до ручного усыновления.',
    scopeAndActionRu:
      'Реализовать прямой позиционный распознаватель и мутатор parseScenePackageObjects для чистых команд \\draw, \\node, rectangle, circle, цепей, автоматов, оптики и chemfig без записи % tikzarium:n1:.',
    statusNoteRu: 'Реализовано в src/domain/packageCanvasSemantics.ts, CanvasStage.tsx, InspectorAndHelpPane.tsx и JSONL API package_canvas.*.',
    relatedIds: ['SC-SRC-001', 'SC-SRC-002', 'SC-PATH-001', 'UX-F02', 'P12'],
  },
  {
    id: 'MOD-07',
    trackRu: 'II. Выравнивание с продуктовым Roadmap SCIENCE_FIRST_DATA_LAST',
    priority: 'P0',
    studioStatus: 'implemented',
    titleRu: 'Двусторонний адаптер PGFPlots SC3/AT4 для существующих окружений \\begin{axis} и серий \\addplot',
    problemRu:
      'Прежние модули генерировали шаблонный блок axis, но не читали и не патчили точечно произвольный существующий \\begin{axis} прямо с холста и из Инспектора.',
    scopeAndActionRu:
      'Реализовать распознавание и точечный SourcePatch ключей title, xlabel, ylabel, xmin/xmax/ymin/ymax, grid и серий \\addplot с отрисовкой на холсте и сохранением неизвестных pgfkeys.',
    statusNoteRu: 'Реализовано в packageCanvasSemantics.ts (инструменты pkg:pgfplots-axis / pkg:pgfplots-curve + карточка Инспектора).',
    relatedIds: ['SC-PLOT-001', 'SC-PLOT-003', 'SC-PLOT-010', 'P27', 'EXT-01'],
  },
  {
    id: 'MOD-08',
    trackRu: 'II. Выравнивание с продуктовым Roadmap SCIENCE_FIRST_DATA_LAST',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Полное покрытие всех 23 библиотек и 35 специализированных пакетов ведомости AI88 в едином каталоге',
    problemRu:
      'В TIKZ_LIBRARIES ранее было описано 10 из 23 нормативных библиотек AI88.',
    scopeAndActionRu:
      'Добавить все 23 библиотеки AI88 в TIKZ_LIBRARIES (angles, backgrounds, circuits.ee.IEC, decorations.*, graphs, intersections, matrix, mindmap, optics, quantikz2, quotes, shapes.callouts, shapes.gates.logic.US) с матрицей 5 статусов и преамбулой, сохранив поимённый учёт всех 35 пакетов AI88.',
    statusNoteRu: 'Реализовано в src/domain/catalog.ts (32 библиотеки TikZ + 4 PGFPlots, вкл. все 23 AI88, и 16 пакетов-компаньонов в Ф1A).',
    relatedIds: ['SC-PKG-001', 'UX-F14', 'AI88-LIB-01', 'AI88-PKG-01'],
  },
  {
    id: 'MOD-09',
    trackRu: 'III. Реальный сборочный контур, зависимости и производительность (U-G3)',
    priority: 'P0',
    studioStatus: 'implemented',
    titleRu: 'Нативный конвейер рендеринга реального PDF и живой PDF-подложки 144 DPI (`tz_render_pdf_underlay`)',
    problemRu:
      'Ранее прототип опирался на клиентскую SVG-проекцию без нативного вызова внешних компиляторов.',
    scopeAndActionRu:
      'Реализовать IPC-команду `tz_render_pdf_underlay` поверх `tikzarium-core::BuildService` (`XeLaTeX`/`LuaLaTeX`, `-no-shell-escape`, `--disable-installer`, без silent fallback) с растрированием 144 DPI.',
    statusNoteRu: 'Реализовано в `src-tauri/src/commands/` и `tikzarium-core::build` (выпущено в v1.0.1; без Ghostscript fallback).',
    relatedIds: ['CORE-02', 'SC-BUILD-001', 'SC-BUILD-002', 'SC-BUILD-007'],
  },
  {
    id: 'MOD-10',
    trackRu: 'III. Реальный сборочный контур, зависимости и производительность (U-G3)',
    priority: 'P0',
    studioStatus: 'partial',
    titleRu: 'Оконная виртуализация строк редактора и вынос лексера/диагностики в Web Worker под бюджет U-G3',
    problemRu:
      'Полный рендер тысяч строк подсветки в DOM снижал отзывчивость на крупных файлах .tex.',
    scopeAndActionRu:
      'Внедрить оконную виртуализацию видимого диапазона строк (VIRTUAL_WINDOW_SIZE = 180 для буферов > 240 строк) в TexSourceEditor и подготовить вынос лексера в фоновый Worker.',
    statusNoteRu: 'Частично реализовано (Ф1C Волна 2B): двойная виртуализация bodyGutter+bodyBackdrop (TexEditorVirtualWindow.ts), фоновый Web Worker диагностик (texAnalysis.worker.ts) и O(N) downsampler plot coordinates (<=512 точек); нативный замер p95 10k/100k на Windows 11 остаётся в гейте Ф1B/Ф1C.',
    relatedIds: ['U-G3', 'SC-PERF-001', 'SC-PLOT-012', 'UX-F01'],
  },
  {
    id: 'MOD-11',
    trackRu: 'III. Реальный сборочный контур, зависимости и производительность (U-G3)',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Аудитор внешних файловых зависимостей (.dat, .csv, \\input) с защитой контейнмента SC-DATA',
    problemRu:
      'Ссылки на внешние таблицы \\addplot table{...}, plot file{...} и \\input{...} в коде рисунка не сверялись автоматически с паспортом ресурсов и правилом запрета ../ (SC-DATA-004/007).',
    scopeAndActionRu:
      'Реализовать парсер inspectDataFileDependencies с проверкой обхода путей ../ и абсолютных путей, `.fls`-трекингом в Rust и read-only SHA-256 проверкой (`tz_inspect_data_dependencies`).',
    statusNoteRu: 'Реализовано в Ф1A: статический аудитор + `.fls` в tikzarium-core + 18-я IPC `tz_inspect_data_dependencies` (SHA-256 и symlink-containment).',
    relatedIds: ['SC-DATA-001', 'SC-DATA-003', 'SC-DATA-007', 'SC-UI-007'],
  },
  {
    id: 'MOD-12',
    trackRu: 'III. Реальный сборочный контур, зависимости и производительность (U-G3)',
    priority: 'P2',
    studioStatus: 'implemented',
    titleRu: 'Версионированная additive-схема пользовательских настроек WorkspacePreferencesV2 с безопасным откатом',
    problemRu:
      'Настройки разбросаны между несколькими ключами localStorage, а часть параметров сбрасывается при перезагрузке.',
    scopeAndActionRu:
      'Объединить локальные предпочтения в версионированную схему с обратной совместимостью, проверкой границ значений и кнопкой полного сброса оболочки без изменения файлов .tex.',
    statusNoteRu: 'Реализовано в src/domain/workspacePreferences.ts (+ тест), подключено в App.tsx и Палитре команд (workspace-prefs-reset) в Ф1C Волна 1.',
    relatedIds: ['P20', 'P49', 'E08', 'UX-F12'],
  },
  {
    id: 'MOD-13',
    trackRu: 'IV. Эргономика рабочего цикла, навигации и доступности (UX4 / U-G5)',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Компактный 3-вкладочный правый док («Свойства · Слои (N) · F1 · Аудит») со сворачиваемыми секциями',
    problemRu:
      'На экране 1366×768 правая колонка ранее выстраивала в одну длинную ленту геометрию, стили, диагностику и справку F1.',
    scopeAndActionRu:
      'Разделить правый док на три вкладки («Свойства», «Слои (N)» с непрозрачностью 0–100% и деревом сцены, «F1 · Аудит») с единственной кнопкой «Применить» и сохранением draft при чтении F1.',
    statusNoteRu: 'Реализовано в src/components/InspectorAndHelpPane.tsx (Ф0/Ф1A).',
    relatedIds: ['UX-F07', 'UX-F08', 'T4', 'SC-UI-001'],
  },
  {
    id: 'MOD-14',
    trackRu: 'IV. Эргономика рабочего цикла, навигации и доступности (UX4 / U-G5)',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Иерархическое «Дерево фигуры» (Figure Explorer) и навигатор коллекций SCI142 / AI88',
    problemRu:
      'Сложные чертежи со слоями scope / pgfonlayer, окружениями axis и объектами пакетов требовали ручного поиска строк в редакторе.',
    scopeAndActionRu:
      'Встроить в Инспектор иерархическое «Дерево фигуры» (buildFigureStructureTree) и модальный поисковый браузер коллекций SCI142 (100 AK + 42 Sarov, 103 SC-*) и AI88 (85 XeLaTeX + 3 LuaLaTeX #65/#68/#86).',
    statusNoteRu: 'Реализовано: buildFigureStructureTree в InspectorAndHelpPane.tsx + FigureCollectionExplorerModal.tsx и figureCollectionCatalog.ts (Ф1C Волна 2D).',
    relatedIds: ['T8', 'SC-QA-001', 'AI88-CASE-01'],
  },
  {
    id: 'MOD-15',
    trackRu: 'IV. Эргономика рабочего цикла, навигации и доступности (UX4 / U-G5)',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Единая оболочка доступности диалогов <StudioModalShell> (Focus Trap, возврат фокуса, IME-композиция)',
    problemRu:
      'Модальные окна свёрстаны индивидуально без удержания цикла Tab внутри открытого диалога и без общей обёртки IME.',
    scopeAndActionRu:
      'Выделить общий компонент модального окна с Focus Trap, возвратом фокуса на триггер при закрытии по Esc и обработкой compositionstart/compositionend (гейт U-G5).',
    statusNoteRu: 'Реализовано в StudioModalShell.tsx (общий стек активных модалок, useModalFocusAndEscape focus trap/возврат фокуса в CourseSamples/CommandPalette/Publication/NewDocument, isImeComposingEvent в Asymptote/Typst верстаках).',
    relatedIds: ['U-G5', 'UX-F13', 'ERG-03'],
  },
  {
    id: 'MOD-16',
    trackRu: 'IV. Эргономика рабочего цикла, навигации и доступности (UX4 / U-G5)',
    priority: 'P2',
    studioStatus: 'implemented',
    titleRu: 'Переключатель эталонных рамок приёмки 1024×640, 1180×680, 1366×768 и 1920×1080 (125%–200% DPI)',
    problemRu:
      'При ручной проверке адаптивности требуется быстрый самоконтроль габаритов под нормативные разрешения U-G5.',
    scopeAndActionRu:
      'Добавить переключатель эталонных рамок вьюпорта (ViewportFrameBar) с баннером, меню компоновки и командами Палитры; не подменяет нативную DPI-квалификацию ОС.',
    statusNoteRu: 'Реализовано в src/components/ViewportFrameBar.tsx, поповере компоновки App.tsx и StudioCommandPaletteActions.ts (Ф1C Волна 2C).',
    relatedIds: ['U-G5', 'UX-F12', 'SC-UI-001'],
  },
  {
    id: 'MOD-17',
    trackRu: 'V. Мультидвижковый контракт, мост к нативному Rust и трассируемость',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Унифицированный интерфейс профилей компиляции EngineAdapter (XeLaTeX / LuaLaTeX → Asymptote → Typst/CeTZ)',
    problemRu:
      'Вызовы проверки компилятора и рендера PDF ранее не были выделены в типизированный мультидвижковый адаптер.',
    scopeAndActionRu:
      'Выделить контракт EngineAdapter и createBrowserEngineAdapter в sourcePatchEngine.ts (detectCapabilities, renderPdfUnderlay, EngineProfileId) с сохранением приоритета XeLaTeX.',
    statusNoteRu: 'Реализовано в src/domain/sourcePatchEngine.ts и подключено в App.tsx.',
    relatedIds: ['ST-SCI', 'SCI-05', 'ME-L1-L4'],
  },
  {
    id: 'MOD-18',
    trackRu: 'V. Мультидвижковый контракт, мост к нативному Rust и трассируемость',
    priority: 'P2',
    studioStatus: 'implemented',
    titleRu: 'Выравнивание и чистка легаси-модулей egui после фиксации Tauri v2 + Rust',
    problemRu:
      'Строковые сниппеты EguiNativeBlueprintView и эндпоинты веб-прототипа утратили актуальность после выбора Tauri v2 + Rust (17.11.2026) и выпуска v1.0.1.',
    scopeAndActionRu:
      'Удалить мёртвые экраны прототипа (`EguiNativeBlueprintView`, `TauriV2BranchWorkbenchView`), сохранить `crates/tikzarium-app` как замороженный донор (`archive/egui-cp09-20261117`).',
    statusNoteRu: 'Выполнено в цикле рефакторинга 2026-12-21.',
    relatedIds: ['API-V2', 'ARCH-STACK'],
  },
  {
    id: 'MOD-19',
    trackRu: 'V. Мультидвижковый контракт, мост к нативному Rust и трассируемость',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Генеративное (Property-Based) тестирование целостности .tex и автоматические сценарии задач T0–T8',
    problemRu:
      'Модульные тесты проверяют детерминированные фикстуры, но ещё не генерируют тысячи случайных комбинаций \\verb|%|, verbatim и смешанных CRLF/LF.',
    scopeAndActionRu:
      'Добавить генеративный фаззинг инварианта побайтовой сохранности исходника (U-G1, SC-SRC-003/009) и сквозные сценарные тесты маршрутов T0–T8.',
    statusNoteRu: 'Реализовано в sourceIntegrityProperty.test.ts (500 детерминированных документов mulberry32: \\verb|%|, verbatim, CRLF/LF, Ф1C Волна 1); пилот на 5 людях T0–T8 остаётся NOT_MEASURED.',
    relatedIds: ['U-G1', 'SC-SRC-003', 'SC-SRC-009', 'T0'],
  },
  {
    id: 'MOD-20',
    trackRu: 'V. Мультидвижковый контракт, мост к нативному Rust и трассируемость',
    priority: 'P1',
    studioStatus: 'implemented',
    titleRu: 'Автоматический CI-гейт трассируемости требований и планов (Requirements, FE & Insights Traceability Gate)',
    problemRu:
      'При развитии функциональности markdown-документы в репозитории могут расходиться с исходным кодом и тестами.',
    scopeAndActionRu:
      'Связать docs/REQUIREMENTS_AND_FE_LEDGER_RU.md и docs/INSIGHTS_AND_PLANS_RU.md автотестами побайтовой синхронизации и проверки уникальности всех ID.',
    statusNoteRu: 'Реализовано в requirementsLedger.test.ts и packageCanvasSemantics.test.ts.',
    relatedIds: ['SC-QA-012', 'CORE-08'],
  },
];

type RawTuple = [
  id: string,
  group: LedgerGroupId,
  kind: LedgerEntryKind,
  titleRu: string,
  studioStatus: ImplementationStatus,
  rustStatus: RustUpstreamStatus,
  noteRu: string,
];

const CORE_AND_GATES_ROWS: RawTuple[] = [
  ['CORE-01', 'core-acceptance', 'REQ', 'Авторитетный обычный UTF-8 .tex/.tikz без проприетарного формата документа', 'implemented', 'rust-main', 'Обычный текстовый буфер .tex в редакторе и экспорте'],
  ['CORE-02', 'core-acceptance', 'REQ', 'Точный PDF строится только внешним XeLaTeX/LuaLaTeX без скрытой подмены компилятора и без -shell-escape', 'implemented', 'rust-main', 'Tauri IPC `tz_render_pdf_underlay` вызывает внешний `XeLaTeX`/`LuaLaTeX` (`-no-shell-escape`, `--disable-installer`) без fallback и без Ghostscript'],
  ['CORE-03', 'core-acceptance', 'REQ', 'Минимальный ревизионно-проверяемый патч исходника (SourcePatch) и обратимый Undo/Redo', 'implemented', 'rust-main', 'Контракт sourcePatchEngine.ts, защита устаревшей ревизии в Control API и стек Undo/Redo'],
  ['CORE-04', 'core-acceptance', 'REQ', 'Шесть базовых нативных генераторов каталога C (line, arrow, rectangle, circle, node, cubic)', 'implemented', 'rust-main', 'Полная реализация на холсте, в инспекторе и JSONL API'],
  ['CORE-05', 'core-acceptance', 'REQ', 'Пять независимых статусов библиотеки/пакета (установлен, подключён, движок, GUI-адаптер, справка F1)', 'implemented', 'rust-main', 'Таблица 32 библиотек TikZ + 4 PGFPlots + 16 пакетов-компаньонов и getLibraryFiveStatuses'],
  ['CORE-06', 'core-acceptance', 'REQ', 'Сохранение неизвестных макросов автора, комментариев, пробелов и переводов строк LF/CRLF', 'implemented', 'rust-main', 'Проверено модульными тестами целостности UTF-8 и CRLF'],
  ['CORE-07', 'core-acceptance', 'REQ', 'Отсутствие обязательного аккаунта, облака, телеметрии и скрытой доустановки пакетов TeX', 'implemented', 'rust-main', 'Строго локальная оффлайн работа без телеметрии и без сетевых вызовов `/api/*`'],
  ['CORE-08', 'core-acceptance', 'REQ', 'Запрет хранения и перераспределения чужих массивных PDF-руководств и бинарных шрифтов в Git', 'implemented', 'rust-main', 'Хранится только компактный JSON-индекс прямых точек + локальный поиск kpsewhich'],
  ['U-G1', 'core-acceptance', 'REQ', 'Гейт U-G1 (Source Contract): побайтовая сохранность UTF-8/CRLF/макросов при смене темы, кегля и переноса', 'implemented', 'rust-main', 'Токенизатор и визуальные режимы не мутируют исходник'],
  ['U-G2', 'core-acceptance', 'REQ', 'Гейт U-G2 (Native Editor): подсветка в редактируемом буфере, номера строк, Поиск/Замена, Go to line, хоткеи', 'implemented', 'rust-main', 'Реализовано в TexSourceEditor (Tauri v2 + Rust, выпущено в v1.0.1)'],
  ['U-G3', 'core-acceptance', 'REQ', 'Гейт U-G3 (Performance): 10 000 строк / 1 МБ p95 ≤ 50 мс, первый кадр ≤ 2 с; стресс 100k строк / 10 МБ', 'partial', 'rust-main', 'Оконная виртуализация и замер 10k p95 пройдены на shiny239; нативный Win10/100k замер остаётся открытым'],
  ['U-G4', 'core-acceptance', 'REQ', 'Гейт U-G4 (Workflow): полный маршрут Новый → 6 фигур → Инспектор/Undo → Сборка → Ошибка → Исправление → Экспорт', 'implemented', 'rust-main', 'Интерактивно подтверждён на Win11 Pro x64 96 DPI (a878b3ac) и E2E на shiny239'],
  ['U-G5', 'core-acceptance', 'REQ', 'Гейт U-G5 (Accessibility & Scale): Tab/Shift+Tab, focus-visible, 96/120/192 DPI, 1180×680..1920×1080, IME', 'partial', 'rust-main', 'focus-visible, IME и 96 DPI подтверждены на Win11; Windows 120/192 DPI в пост-1.0 бэклоге'],
  ['U-G6', 'core-acceptance', 'REQ', 'Гейт U-G6 (Distribution): финальный portable ZIP точного SHA, MANIFEST.sha256, проверка шрифтов MiKTeX и откат', 'implemented', 'rust-main', 'Выпущен portable ZIP v1.0.1 на Win11 Pro x64 (без Authenticode-подписи)'],
  ['T0', 'core-acceptance', 'REQ', 'Пилотная задача T0 (5 человек): открыть пример, выбрать папку и получить первый PDF ≤ 120 с без ручного пути', 'proposal', 'rust-proposal', 'Целевая пользовательская метрика (NOT_MEASURED на 5 реальных участниках)'],
  ['T1', 'core-acceptance', 'REQ', 'Пилотная задача T1 (5 человек): найти и изменить цвет/число среди 6 команд с метаданными ≤ 60 с', 'proposal', 'rust-proposal', 'Целевая пользовательская метрика (NOT_MEASURED)'],
  ['T2', 'core-acceptance', 'REQ', 'Пилотная задача T2 (5 человек): найти текст, перейти к строке, заменить одно совпадение и выполнить Undo', 'proposal', 'rust-proposal', 'Инструменты реализованы в UI, но пилот на 5 людях не проводился (NOT_MEASURED)'],
  ['T3', 'core-acceptance', 'REQ', 'Пилотная задача T3 (5 человек): найти окружность и кривую Безье ≤ 10 с и нарисовать жест', 'proposal', 'rust-proposal', 'Инструменты вынесены в прямой рельс; пилотный замер на людях NOT_MEASURED'],
  ['T4', 'core-acceptance', 'REQ', 'Пилотная задача T4 (5 человек): изменить радиус/координату, нажать Применить, проверить сохранность draft при F1', 'proposal', 'rust-proposal', 'Механизм реализован; пилотный замер на 5 людях NOT_MEASURED'],
  ['T5', 'core-acceptance', 'REQ', 'Пилотная задача T5 (5 человек): исправить намеренную ошибку TeX по диагностике ≤ 30 с', 'proposal', 'rust-proposal', 'Клик к строке и Quick Fix реализованы; пилот на людях NOT_MEASURED'],
  ['T6', 'core-acceptance', 'REQ', 'Пилотная задача T6 (5 человек): безошибочно отличить актуальный PDF от устаревшего после правки/ошибки', 'proposal', 'rust-proposal', 'Триада статусов с ревизиями реализована; пилот на людях NOT_MEASURED'],
  ['T7', 'core-acceptance', 'REQ', 'Пилотная задача T7 (5 человек): отменить диалог сохранения и длительную сборку без зависания и потери кода', 'proposal', 'rust-proposal', 'Кнопка Стоп в стенде работает; реальный обрыв процесса XeLaTeX на людях NOT_MEASURED'],
  ['T8', 'core-acceptance', 'REQ', 'Пилотная задача T8 (5 человек): найти заданный пример в 88-case Figure Explorer без знания имени файла', 'proposal', 'rust-proposal', 'Поисковый FigureCollectionExplorerModal (MOD-14) реализован в Ф1C Волна 2D; пилот на 5 людях NOT_MEASURED'],
  ['W0-W1', 'core-acceptance', 'REQ', 'Гейты Windows W0 / W1: нативная сборка PE, манифесты SHA256 и реальный MiKTeX PDF/шрифты', 'implemented', 'rust-main', 'Выполнено для v1.0.0 / v1.0.1 на win11-cloud (build 22631) и cc77001 (build 26200); exact-SHA W0 для v1.1.0 в Волне C'],
  ['W2a', 'core-acceptance', 'REQ', 'Гейт Windows W2a: исторический HWND на Windows Server при 125% DPI (1475×850 px) и проверка F1', 'proposal', 'rust-main', 'Архивное свидетельство (эпоха egui); Server 2025 W2b снят с релизных ворот 2026-12-08'],
  ['W2b', 'core-acceptance', 'REQ', 'Гейт Windows W2b: исторический Server 2025 GUI (снят с обязательных ворот v1.0.0)', 'proposal', 'rust-proposal', 'Исключён из ворот v1.0.0 по решению владельца 2026-12-08; архивные данные сохранены'],
  ['W3-W4', 'core-acceptance', 'REQ', 'Гейты Windows W3 / W4: Win11 Pro x64 (96 DPI принят в v1.0.0/v1.0.1 и cc77001); физический Win10 W3 в пост-1.1 бэклоге', 'partial', 'rust-main', 'Win11 96 DPI принят (a878b3ac, cc77001), японский/CJK IME исключён 2026-12-23; 120/192 DPI = BLOCKED_BY_RDP_SCALING и Win10 W3 открыты'],
  ['R1-R3', 'core-acceptance', 'REQ', 'Гейты Linux R1–R3: безопасное закрытие, границы при 200% DPI и системные диалоги GTK/XDG Open/Save/Export', 'proposal', 'rust-main', 'Принято в upstream для кандидата 1.0.0-rc.1 на X11'],
  ['R4-R5', 'core-acceptance', 'REQ', 'Гейты Linux R4–R5: физическая приёмка на десктопе Ubuntu 24.04 x86_64 X11 и финальный релиз', 'proposal', 'rust-proposal', 'Статус в upstream: NOT_RUN'],
  ['ME-L1-L4', 'core-acceptance', 'REQ', 'Матрица уровней многодвижковой интеграции ME-L1 (просмотр) … ME-L4 (двусторонний проверенный subset)', 'partial', 'rust-proposal', 'Нормативная шкала зрелости из PRODUCT_SPEC §6'],
  ['SCI-L0-L4', 'core-acceptance', 'REQ', 'Уровни приёмки корпуса SCI142: L0 (реестр) → L1 (XeLaTeX PDF) → L2 (распознавание) → L3 (GUI edit+Undo) → L4 (инвариант)', 'proposal', 'rust-proposal', 'Нормативная шкала приёмки 142 научных фигур'],
  ['AI-S0-S4', 'core-acceptance', 'REQ', 'Уровни приёмки ведомости AI88: S0 (каталог) → S1 (сборка) → S2 (диагностика/зависимости) → S3 (GUI SourcePatch) → S4 (верификация)', 'proposal', 'rust-proposal', 'Нормативная шкала приёмки 88 предметных сценариев'],
];

const ROADMAP_ROWS: RawTuple[] = [
  ['ST-SCI', 'roadmap-stages', 'ROADMAP', 'Фазы Ф0–Ф1C · Приоритет №1: Научная графика, математика, статическая 2D/3D-графика (TikZ, PGFPlots, Asymptote, Typst/CeTZ)', 'partial', 'rust-main', 'Ф0 выпущен (v1.0.1, Win11 96 DPI); Ф1A + Волны E1–E4/A/B готовы на develop (20/20 = 0, 22 IPC, курс МГУ 20/20, Asy 10/10, Typst/CeTZ 6/6); Волна C (v1.1.0) в подготовке'],
  ['SCI-01', 'roadmap-stages', 'ROADMAP', 'Фаза Ф0 · Маршрут ST-SCI / шаг 1: актуализация управляющего API и базовых контрактов F1 / Undo / Source / Build', 'implemented', 'rust-main', 'Реализовано и выпущено в main (v1.0.0 / v1.0.1)'],
  ['SCI-02', 'roadmap-stages', 'ROADMAP', 'Фаза Ф0 · Маршрут ST-SCI / шаг 2: дизайн-система (4 темы), компактный 3-вкладочный док и научная рабочая область', 'implemented', 'rust-main', 'Реализовано в Tauri v2 + Rust (4 темы Light/Paper/Dark/Midnight, триада статусов, сплиттеры)'],
  ['SCI-03', 'roadmap-stages', 'ROADMAP', 'Фаза Ф0/Ф1C · Маршрут ST-SCI / шаг 3: производительность редактора G3 (10k/100k строк) и общий контракт сборки вокруг XeLaTeX', 'partial', 'rust-main', 'Контракт сборки в tikzarium-core + оконная виртуализация + 10k G3; нативный Win10/100k замер — Ф1C'],
  ['SCI-04', 'roadmap-stages', 'ROADMAP', 'Фаза Ф0–Ф1C · Маршрут ST-SCI / шаг 4: контракты SC1–SC2, адаптер PGFPlots SC3/AT4 + геометрия SC4–SC6', 'partial', 'rust-main', 'PGFPlots AT4 17/17 + многострочный ME-L3 (Ф1A / Волна B3); полное покрытие SC4–SC6 — Ф1C'],
  ['SCI-05', 'roadmap-stages', 'ROADMAP', 'Фаза Ф1A–Ф1C · Маршрут ST-SCI / шаг 5: вертикаль Asymptote, профиль Typst/CeTZ и кандидат Penrose', 'partial', 'rust-main', 'Asymptote (10/10 на asy 2.87) и Typst/CeTZ (6/6 на typst 0.15.1 + cetz 0.5.3) готовы в Ф1A; ждут Ф1B (Win11); Penrose BLOCKED (Ф1C)'],
  ['SCI-QA', 'roadmap-stages', 'ROADMAP', 'Фаза Ф0/Ф1B/Ф1C · Маршрут ST-SCI / QA: независимая приёмка корпусов SCI142 и научных AI88 на Windows 11/10 (96/120/192 DPI)', 'partial', 'rust-main', 'Win11 96 DPI принят (a878b3ac, cc77001), японский/CJK IME исключён 2026-12-23; 120/192 DPI = BLOCKED_BY_RDP_SCALING и физический Win10 W3 (Ф1C) открыты'],
  ['ST-UML', 'roadmap-stages', 'ROADMAP', 'Фаза Ф2 · Приоритет №2: UML — структурные и поведенческие диаграммы (TikZ/UML pgf-umlcd/pgf-umlsd + PlantUML SANDBOX)', 'partial', 'rust-develop', 'preview / HOSTED_GUI на develop (shiny239, скрыт в профиле sci-tikz UX-WS-01): 6 видов UML 2.5, 7 негативных проверок, ME-L3 SourcePatch+Undo, plantuml.rs, 2 манифеста; полная нативная приёмка открыта'],
  ['ST-BPMN', 'roadmap-stages', 'ROADMAP', 'Фаза Ф3 · Приоритет №3: BPMN — моделирование процессов нативным OMG BPMN 2.0 XML + BPMNDI (до инженерии)', 'partial', 'rust-develop', 'preview / HOSTED_GUI на develop (shiny239, скрыт в профиле sci-tikz UX-WS-01): zero-dep span-preserving XML (bpmn.rs + bpmnStudio.ts), XXE-защита, extensionElements, интерактивный холст, TikZ/PDF; полная нативная приёмка открыта'],
  ['ST-ENG', 'roadmap-stages', 'ROADMAP', 'Фаза Ф4 · Приоритет №4: Инженерные схемы (Circuitikz, WaveDrom, SchemDraw, WireViz, контроль соединений и единиц)', 'partial', 'rust-proposal', 'В .tex-заделе есть сниппеты circuitikz/tikz-timing/stanli и F12–F15; самостоятельная фаза Ф4 не закрыта'],
  ['ST-CHEMBIO', 'roadmap-stages', 'ROADMAP', 'Фаза Ф5 · Приоритет №5: Химия и биология (chemfig, mhchem, modiagram, RDKit, биологические схемы)', 'partial', 'rust-proposal', 'В .tex-заделе есть студия chemfig+mhchem (EXT-04, P52); самостоятельная фаза Ф5 не закрыта'],
  ['ST-ANIM', 'roadmap-stages', 'ROADMAP', 'Фаза Ф6 · Приоритет №6: Научная анимация (Manim, временная шкала, ключевые кадры, экспорт MP4/GIF)', 'proposal', 'rust-proposal', 'QUEUED_BY_PRIORITY после Ф5 ST-CHEMBIO (статические оверлеи Beamer P47 не заменяют Manim)'],
  ['ST-OTHER', 'roadmap-stages', 'ROADMAP', 'Фаза Ф7 · Приоритет №7: Прочие направления (Graphviz/D2/Mermaid, LikeC4, обмен SVG/Ipe/Excalidraw, полная Publication Studio)', 'partial', 'rust-proposal', 'В .tex-заделе есть импорт SVG P78 и субфигуры P32; междвижковая Publication Studio и Graphviz/D2 — Ф7'],
  ['ST-DATA', 'roadmap-stages', 'ROADMAP', 'Фаза Ф8 · Приоритет №8 (строго последним): Data Figure, маппинг столбцов, статистика и Vega-Lite/Matplotlib/Gnuplot/Plotly', 'partial', 'rust-proposal', 'В .tex-заделе есть ранние вставки CSV/TSV (P19/P35) и МНК/BoxPlot (F16); новый data-продукт — строго в Ф8 (далее Ф9 консолидация)'],
];

const UX_AUDIT_ROWS: RawTuple[] = [
  ['UX-F01', 'ux-audit', 'REQ', 'P1 · Лексическая подсветка TeX/TikZ непосредственно в редактируемом буфере для всех 4 тем', 'implemented', 'rust-proposal', 'Побайтово-точная токенизация в TexSourceEditor без мутации байтов'],
  ['UX-F02', 'ux-audit', 'REQ', 'P1 · Укрощение служебных комментариев % tikzarium:n1: (приглушение, выключенный по умолчанию перенос, компактный вид)', 'implemented', 'rust-proposal', 'Реализовано в TexSourceEditor с индикатором доли метаданных'],
  ['UX-F03', 'ux-audit', 'REQ', 'P1 · Физические номера строк (gutter), подсветка активной/ошибочной строки, Поиск/Замена и Переход к строке', 'implemented', 'rust-proposal', 'Сквозная нумерация в обоих окнах редактора + панель поиска/перехода'],
  ['UX-F04', 'ux-audit', 'REQ', 'P1 · Явное разделение режимов «Интерактивный эскиз», «Точный PDF XeLaTeX» и «Сравнение»', 'implemented', 'rust-proposal', 'Переключатель в шапке CanvasStage + режим кальки Onion-Skin'],
  ['UX-F05', 'ux-audit', 'REQ', 'P1 · Удобный диалог сохранения с выбором рабочей папки, защитой расширения .tex и подтверждением перезаписи', 'implemented', 'rust-main', 'SaveAndBuildModal в стенде и build_save_dialog.rs в Rust'],
  ['UX-F06', 'ux-audit', 'REQ', 'P2 · Прямой доступ ко всем 6 базовым инструментам TikZ в 1 клик без перекрытия центра холста', 'implemented', 'rust-proposal', 'Закреплённый левый вертикальный рельс 38px + хоткеи L, A, R, C, N, K'],
  ['UX-F07', 'ux-audit', 'REQ', 'P1 · Компактный Инспектор с русскими подписями, единицами измерения и единственной кнопкой «Применить»', 'implemented', 'rust-proposal', 'Тактильные степперы −/+, автошаг и единственная кнопка подтверждения'],
  ['UX-F08', 'ux-audit', 'REQ', 'P2 · Контекстная русская справка F1 без дублирования карточек и с переходом в оригинальный мануал', 'implemented', 'rust-pr-190', 'Единая карточка F1 в Инспекторе + прямые точки PDF (Shift+F1) для ядра и 12 расширений'],
  ['UX-F09', 'ux-audit', 'REQ', 'P1 · Настоящее состояние disabled и явная русская причина недоступности действия', 'implemented', 'rust-proposal', 'Честная блокировка экспорта устаревшего/отсутствующего PDF с пояснением'],
  ['UX-F10', 'ux-audit', 'REQ', 'P2 · Единый русский интерфейс без англоязычных остатков и утечки системных Debug-строк Some(...)', 'implemented', 'rust-proposal', 'Согласованный русский словарь во всех панелях, меню и диагностике'],
  ['UX-F11', 'ux-audit', 'REQ', 'P1 · Раздельная триада состояний с номерами ревизий: Документ · Сборка · PDF (Актуален / Устарел / Отсутствует)', 'implemented', 'rust-proposal', 'Постоянно видна в правой части рабочей панели с tabular-nums ревизиями'],
  ['UX-F12', 'ux-audit', 'REQ', 'P2 · Регулятор кегля кода 12–24 pt, режимы фокуса раскладки и адаптация к компактным экранам', 'implemented', 'rust-proposal', 'Выбор 12–24 pt, перетаскиваемые сплиттеры и ролевые профили раскладки'],
  ['UX-F13', 'ux-audit', 'REQ', 'P2 · Семантические интерактивные контролы, клавиатурный обход Tab и видимое кольцо фокуса', 'implemented', 'rust-proposal', 'Нативные button/select/input, aria-label и глобальный контур :focus-visible во всех 4 темах'],
  ['UX-F14', 'ux-audit', 'REQ', 'P1 · Единый контракт редактора/инспектора и раздельное отображение 5 статусов библиотек до масштабирования', 'implemented', 'rust-main', 'Матрица 5 статусов в LibrariesManagerView и обратная связь преамбулы'],
  ['UX-WS-01', 'studio-fe', 'FE', 'P0 · Настраиваемые пользователем наборы инструментов (профили sci-tikz/sci-multi/chem-elec/uml-bpmn/minimal/all)', 'implemented', 'rust-develop', 'WorkspaceToolsetConfig + WorkspaceToolsetPopover + коллапс полосы доменов при sci-tikz (2026-12-21)'],
  ['ERGO-WAVE-E1-E4', 'studio-fe', 'FE', 'P0 · Комплексная эргономическая волна E1–E4 (WCAG AA 4 тем, компактный header 1024 px, Ctrl+K вне .tex, SVG UML/BPMN, сплиттеры)', 'partial', 'rust-develop', 'HOSTED_GUI-регрессия на shiny239; нативный Win11/Win10 W3 / 120–192 DPI остаются открытыми (Ф1B/пост-1.0)'],
];

const SCI142_ROWS: RawTuple[] = [
  ['SC-SCOPE-001', 'sci142-reqs', 'REQ', 'P0 · Один активный рисунок в редакторе (один файл, один холст, один PDF — не галерея окон)', 'implemented', 'rust-main', 'Архитектура одной активной сессии рисунка'],
  ['SC-SCOPE-002', 'sci142-reqs', 'REQ', 'P0 · Хранение обычного UTF-8 .tex / .tikz без обязательного собственного закрытого формата', 'implemented', 'rust-main', 'Чистый .tex при сохранении и экспорте'],
  ['SC-SCOPE-003', 'sci142-reqs', 'REQ', 'P0 · Редактируемый исходный текст постоянно доступен рядом с холстом', 'implemented', 'rust-main', 'Двухоконный редактор .tex рядом с холстом'],
  ['SC-SCOPE-004', 'sci142-reqs', 'REQ', 'P0 · Локальные .dat и подключаемые .tex учитываются как ресурсы одного активного рисунка', 'implemented', 'rust-main', 'Реализовано через .fls в tikzarium-core и SHA-256 инспектор зависимостей tz_inspect_data_dependencies (MOD-11, Ф1A)'],
  ['SC-SCOPE-005', 'sci142-reqs', 'REQ', 'P0 · Сводный Sarov main.tex не является мультиредактором — каждый SV-001…SV-042 открывается отдельно', 'implemented', 'rust-main', 'Реализовано в one_figure_session.rs в Rust'],
  ['SC-SCOPE-006', 'sci142-reqs', 'REQ', 'P0 · Отказ от Gnuplot и -shell-escape в поставке и плане адаптеров (построение средствами PGF Math)', 'implemented', 'rust-main', 'Плоттер F(x) P44 использует чистый PGF Math без Gnuplot'],
  ['SC-SRC-001', 'sci142-reqs', 'REQ', 'P0 · Распознаватель возвращает точный диапазон UTF-8 и ревизию для поддерживаемой конструкции', 'implemented', 'rust-main', 'Реализовано как для примитивов n1, так и для чистого TikZ/пакетов в parseScenePackageObjects + SourcePatch (MOD-04, MOD-06)'],
  ['SC-SRC-002', 'sci142-reqs', 'REQ', 'P0 · Различение литерала, вычисляемого выражения и неизвестной конструкции со статусом OPAQUE', 'partial', 'rust-develop', 'Rust и TS оставляют геометрию, заданную ведущим вызовом макроса, непрозрачной. SV-035 и SV-038: четыре пути через myrect не получают право визуальной правки. Полное вычисление пользовательских макросов не входит в этот режим.'],
  ['SC-SRC-003', 'sci142-reqs', 'REQ', 'P0 · Учёт вложенных скобок {}, [], экранированного \\% и комментариев при разборе параметров', 'implemented', 'rust-main', 'Реализовано в токенизаторе и поиске парных скобок P71'],
  ['SC-SRC-004', 'sci142-reqs', 'REQ', 'P0 · Запрет исполнения или раскрытия произвольных макросов автора (остаются OPAQUE)', 'implemented', 'rust-main', 'Макросы \\newcommand не раскрываются и не затираются'],
  ['SC-SRC-005', 'sci142-reqs', 'REQ', 'P0 · Идентификатор владения диапазоном и неизменность соседних команд при патче', 'implemented', 'rust-main', 'Гарантируется applyCheckedLineRangePatch и applyOwnedPrimitivePatch'],
  ['SC-SRC-006', 'sci142-reqs', 'REQ', 'P0 · Проверка старого текста и ожидаемой ревизии документа в SourcePatch (отказ при stale revision)', 'implemented', 'rust-main', 'Проверено в sourcePatchEngine.ts, StudioControlEngine и tikzarium-extensions'],
  ['SC-SRC-007', 'sci142-reqs', 'REQ', 'P0 · Аннулирование устаревших маркеров и повторное распознавание после ручной правки кода', 'implemented', 'rust-main', 'Реактивный пересчёт parseOwnedPrimitives и parseScenePackageObjects при любом изменении буфера'],
  ['SC-SRC-008', 'sci142-reqs', 'REQ', 'P0 · Одна операция Инспектора порождает ровно одну атомарную запись Undo с возвратом исходного SHA', 'implemented', 'rust-main', 'Стек транзакций истории документа + inversePatch'],
  ['SC-SRC-009', 'sci142-reqs', 'REQ', 'P0 · Побайтовая сохранность неизвестных команд, комментариев, пробелов и CRLF', 'implemented', 'rust-main', 'Подтверждено модульными тестами LF/CRLF'],
  ['SC-SRC-010', 'sci142-reqs', 'REQ', 'P0 · Атомарное сохранение файла исходника на диск с сохранением прежнего файла при сбое записи', 'implemented', 'rust-main', 'Реализовано в `Document::save_to` и `tz_save_document` (атомарная запись, проверка `baseline_sha256` и байтов на диске; выпущено в Ф0)'],
  ['SC-SRC-011', 'sci142-reqs', 'REQ', 'P0 · Отклонение правки при перекрывающихся диапазонах владения без частичной мутации', 'implemented', 'rust-main', 'Проверяется в applyCheckedSourcePatch и applyCheckedLineRangePatch (MOD-04)'],
  ['SC-SRC-012', 'sci142-reqs', 'REQ', 'P1 · Явное объяснение причины OPAQUE в Инспекторе без подмены формулы числовой геометрией', 'implemented', 'rust-proposal', 'Честные пояснения в Инспекторе для немаркированного кода и пакетов расширений'],
  ['SC-UI-001', 'sci142-reqs', 'REQ', 'P0 · Рабочая область одновременно показывает холст, исходник, свойства и PDF при 1366×768 (100/125/200%)', 'implemented', 'rust-proposal', 'Трёхпанельная студия с живой PDF-подложкой прямо на холсте и компактным Инспектором'],
  ['SC-UI-002', 'sci142-reqs', 'REQ', 'P0 · Выбор элемента на холсте подсвечивает его команду в исходном коде', 'implemented', 'rust-proposal', 'Двусторонняя привязка к строке для примитивов n1 и объектов пакетов. На 75ea534 в AK-F14_5 общая карточка Инспектора подтверждена для узла после стрелки на той же строке.'],
  ['SC-UI-003', 'sci142-reqs', 'REQ', 'P0 · Инспектор и справка F1 питаются от единого каталога команд и параметров без противоречий', 'implemented', 'rust-main', 'Единый PRIMITIVE_TOOLS / PACKAGE_CANVAS_TOOLS / TIKZ_LIBRARIES / PDF_MANUAL_ANCHORS'],
  ['SC-UI-004', 'sci142-reqs', 'REQ', 'P0 · Визуальное отличие предварительного эскиза холста от точного PDF внешнего XeLaTeX', 'implemented', 'rust-proposal', 'Явные переключатели режимов + честная маркировка контура PDF-подложки (XeLaTeX / LuaLaTeX)'],
  ['SC-UI-005', 'sci142-reqs', 'REQ', 'P0 · Отображение статуса PDF (актуален / устарел / ошибка) и защита от выдачи старого PDF за новый', 'implemented', 'rust-proposal', 'Триада статусов с блокировкой экспорта устаревшего результата'],
  ['SC-UI-006', 'sci142-reqs', 'REQ', 'P0 · Контекстная карточка F1 с синтаксисом, эффектом, ограничениями и ссылкой на руководство для каждого ключа', 'implemented', 'rust-pr-190', 'Карточка F1 + прямые точки PDF-мануалов'],
  ['SC-UI-007', 'sci142-reqs', 'REQ', 'P1 · Отображение внешних зависимостей рисунка (.dat, \\input) и ошибок поиска ресурсов', 'implemented', 'rust-main', 'Автоинспектор inspectDataFileDependencies в Инспекторе и диагностике окружения (MOD-11)'],
  ['SC-UI-008', 'sci142-reqs', 'REQ', 'P1 · Специализированный инспектор для угловой дуги и размерной линии (SV-005, SV-035)', 'implemented', 'rust-develop', 'На Win11 WebView2 подтверждены Save, Build и Undo для радиуса многострочного pic в SV-005 (cf48801) и обеих длин выносных линий в SV-035 (d931743, CP09).'],
  ['SC-PATH-001', 'sci142-reqs', 'REQ', 'P0 · Поддержка draw, path, fill, clip и стилевых ключей без повреждения точек пути при смене толщины', 'partial', 'rust-develop', 'На Win11 WebView2 ecf25f4 в SV-041 подтверждена локальная толщина контура rect при сохранении клипа и геометрии. На 929d494 проверены локальный пунктир AK-F9_9 и амплитуда декорации AK-F12_1. На 6a739b2 подтверждены четыре правки амплитуды brace с сохранением mirror, в том числе средняя команда строки 167 AK-F15_7. Save, Build и один Undo сохраняют общие стили, соседние пути и координаты. На ad01981 проверены локальные обводки SV-004/016/017/021/032/033 с выбором точного контура и восстановлением исходника и растра. На той же сборке подтверждены отрезки AK-F10_6, AK-F15_4, AK-F19_4 и AK-F20_3 с точной сверкой четырёх координат. На 4aa296b подтверждена смена толщины именованной дуги SV-039 с сохранением её контура и маркера пересечения.'],
  ['SC-PATH-002', 'sci142-reqs', 'REQ', 'P0 · Поддержка отрезков, стрелок, прямоугольников, окружностей и кубических кривых Безье без регрессий', 'implemented', 'rust-main', 'Шесть базовых примитивов N1'],
  ['SC-PATH-003', 'sci142-reqs', 'REQ', 'P0 · Распознавание и сохранение arc, ellipse, -- cycle и замыкания пути при редактировании', 'partial', 'rust-develop', 'В Win11 WebView2 на 7c59984 проверены точечная правка двух параметров дуги и радиуса эллипса внутри составного пути, точный Save, свежий PDF и один Undo. На 4aa296b эллиптический клип AK-F15_3 выбирается через дерево «Код». Save и Build изменяют только радиус X клипа, оставляя внешний эллипс и внутреннюю геометрию, один Undo восстанавливает исходник и растр. Нестандартные выражения и неоднозначные ключи редактируются в исходнике.'],
  ['SC-PATH-004', 'sci142-reqs', 'REQ', 'P0 · Сохранение относительных координат + и ++ без перезаписи абсолютными числами', 'partial', 'rust-develop', 'В Win11 WebView2 на 2040fe1 проверен перенос простых отрезков с + и ++ внутри вложенных преобразований и штриха AK-F13_13. Сдвигается только литеральное начало, Save и Build сохраняют относительный аргумент, один Undo восстанавливает исходник и PDF. На 7c59984 подтверждена правка относительного конца SV-012. На 06326e2 перенос начала цепочки сохранил 13 звеньев ++, скругления 8pt и зависимости z0. Save, Build и Undo проверены по трём PDF.'],
  ['SC-PATH-005', 'sci142-reqs', 'REQ', 'P0 · Адаптер calc меняет только подтверждённый литерал, оставляя пересчёт ($...$) компилятору XeLaTeX', 'partial', 'rust-develop', 'В Win11 WebView2 подтверждены Save, Build и один Undo для литерального коэффициента calc. На 7c59984 проверены литеральные координаты, на 47f30e3 проверены две именованные точки. На 1f5dd46 подпись строки 82 AK-F9_3 с литеральным смещением переместилась на 4,393 bp по PDF. Соседние подписи, смещение и контуры сохранились.'],
  ['SC-PATH-006', 'sci142-reqs', 'REQ', 'P0 · Учёт вложенных областей \\begin{scope} и локальных shift/rotate/scale без выноса команды из scope', 'partial', 'rust-develop', 'На Win11 WebView2 в 2040fe1 перетаскивание отрезков с + и ++ применяет обратную матрицу вложенных shift, rotate, scale. Save сохраняет исходный scope, два конца в PDF смещаются как единое целое, один Undo восстанавливает исходник и растр. Перетаскивание вложенного прямоугольника подтверждено отдельно на f1c3107.'],
  ['SC-PATH-007', 'sci142-reqs', 'REQ', 'P0 · Сохранение исходного порядка наложения команд path, fill и draw', 'implemented', 'rust-main', 'Порядок строк сохраняется и управляется явно через Z-order P06'],
  ['SC-PATH-008', 'sci142-reqs', 'REQ', 'P1 · Поддержка узлов node с ключами anchor, text, font, inner sep и сохранением кириллицы/формул', 'implemented', 'rust-develop', 'На Win11 WebView2 ecf25f4 подтверждены локальные якоря AK-F9_7 и AK-F10_1. На 929d494 проверена ширина многострочного цилиндра A в SV-036. Save, Build и один Undo сохраняют остальные стили, координаты, формулы, ссылки на якоря A и соседние узлы.'],
  ['SC-PATH-009', 'sci142-reqs', 'REQ', 'P1 · Точная настройка геометрии и размера наконечника из библиотеки arrows.meta', 'implemented', 'rust-proposal', 'Парсер/патчер (extractBalancedBrackets) и UI-поля tip/length/width в InspectorScientificAdaptersCard.tsx реализованы (Ф1C Волна 2A)'],
  ['SC-PATH-010', 'sci142-reqs', 'REQ', 'P1 · Поддержка общих стилей \\tikzset без разворачивания определения в каждую команду', 'implemented', 'rust-proposal', 'Мост \\tikzset преамбулы F07 и DRY-экстрактор P68. На ad01981 в AK-F14_7 одно определение flow внутри tikzpicture изменяет положение всех 42 наконечников. Стиль flow в преамбуле, сами пути и их концы сохраняются.'],
  ['SC-PLOT-001', 'sci142-reqs', 'REQ', 'P0 · Распознавание окружения \\begin{axis} и связанных с ним серий \\addplot', 'implemented', 'rust-proposal', 'Двусторонний адаптер осей и серий в packageCanvasSemantics.ts + отрисовка на холсте и в PDF-подложке (MOD-07)'],
  ['SC-PLOT-002', 'sci142-reqs', 'REQ', 'P0 · Сохранение декларации \\pgfplotsset{compat=...} автора без самовольной перезаписи', 'implemented', 'rust-proposal', 'Существующий compat в преамбуле никогда не перезаписывается'],
  ['SC-PLOT-003', 'sci142-reqs', 'REQ', 'P0 · Минимальный SourcePatch отдельных ключей axis: xmin, xmax, ymin, ymax, width, height', 'implemented', 'rust-proposal', 'Точечный патч отдельных ключей axis в patchPackageObjectInSource (MOD-07)'],
  ['SC-PLOT-004', 'sci142-reqs', 'REQ', 'P0 · Редактирование ticks, ticklabels, xlabel, ylabel и расположения осей axis lines', 'implemented', 'rust-develop', 'На Win11 WebView2 ae70ffe совместно подтверждены семь прямых ключей одной оси. Save, три Build и семь Undo сохраняют CRLF и восстанавливают растр. На канонических SV-001/003 отдельно подтверждены перенос оси X и добавление подписи Y с Save, Build и одним Undo. Во всех трёх сценариях текст и векторная геометрия сверены по PDF. Вычисляемые поля редактируются в исходнике.'],
  ['SC-PLOT-005', 'sci142-reqs', 'REQ', 'P0 · Распознавание \\addplot и \\addplot+ с формульной серией и подсветкой строки в исходнике', 'implemented', 'rust-proposal', 'Распознавание формульных серий \\addplot с рендером кривой и переходом к строке (MOD-07)'],
  ['SC-PLOT-006', 'sci142-reqs', 'REQ', 'P0 · Правка literal-параметров серии domain, samples, line width, color и mark с Undo', 'implemented', 'rust-develop', 'На Win11 WebView2 adad74f подтверждены domain в SV-009 и line width в SV-003 и SV-029. Инспектор меняет точную команду и сохраняет формулы, соседние серии и тело foreach. Для каждой правки проверены Save, актуальный PDF и один Undo. На d76c76e проверена верхняя граница пяти формульных кривых TikZ с сохранением начала, samples и соседних серий. На cf1472f в SV-031 и SV-034 подтверждён domain при двух раздельных блоках опций. Сверены отсчёты, подписи и соседний косинус.'],
  ['SC-PLOT-007', 'sci142-reqs', 'REQ', 'P0 · Поддержка plot coordinates без перестановки и потери порядка точек', 'implemented', 'rust-proposal', 'Точки координатных серий не пересортировываются'],
  ['SC-PLOT-008', 'sci142-reqs', 'REQ', 'P0 · Распознавание нативного TikZ \\draw plot[domain=...] по функции PGF Math без Gnuplot', 'implemented', 'rust-develop', 'TS-4: scan_general_native_plots и PathActionGraph. В Win11 WebView2 f1c3107 Инспектор меняет samples 50 → 12 в SV-040, Save и Build сохраняют формулу, один Undo возвращает байты и растр. На shiny239 проверен запуск XeLaTeX без Gnuplot.'],
  ['SC-PLOT-009', 'sci142-reqs', 'REQ', 'P0 · Сохранение математической формулы серии как исходного TeX без подмены приближёнными числами', 'implemented', 'rust-main', 'Формулы автора в исходнике никогда не заменяются численной аппроксимацией без запроса'],
  ['SC-PLOT-010', 'sci142-reqs', 'REQ', 'P0 · Неприкосновенность неизвестных опций plot и пользовательских pgfkeys', 'implemented', 'rust-proposal', 'patchPackageObjectInSource меняет только целевой ключ, сохраняя все пользовательские pgfkeys (MOD-07)'],
  ['SC-PLOT-011', 'sci142-reqs', 'REQ', 'P1 · Распознавание \\legend и name path серии без их повреждения при правке соседних свойств', 'implemented', 'rust-proposal', 'Соседние строки \\legend и name path внутри \\begin{axis} сохраняются побайтово (MOD-07)'],
  ['SC-PLOT-012', 'sci142-reqs', 'REQ', 'P1 · Ограничение затрат UI на сериях с тысячами точек без блокировки прокрутки', 'implemented', 'rust-proposal', 'O(N) downsamplePlotCoordinatesForPreview (<=512 точек) подключён в parseSampleSeriesForAxis + Web Worker диагностик (Ф1C Волна 2B)'],
  ['SC-GEO-001', 'sci142-reqs', 'REQ', 'P0 · Распознавание именованных путей name path=... с отображением имени в Инспекторе', 'implemented', 'rust-proposal', 'Реализовано в packageCanvasSemantics.ts (scanNamedPathsInSource, renameNamedPathAndFillBetweenRefs) и отображении/подсказках name path в карточке fill between Инспектора (Ф1C Волна 1)'],
  ['SC-GEO-002', 'sci142-reqs', 'REQ', 'P0 · Поддержка name intersections и ссылок intersection-N с пересчётом в XeLaTeX', 'partial', 'rust-develop', 'На Win11 WebView2 a43edd4 подтверждена правка положения подписи в SV-010 с сохранением curve∩xaxis и точки c. На adad74f радиус маркера SV-011 изменён с 2pt на 3pt, привязка intersection-1 → op1 сохранена. На a101219 в SV-011 правка литерала line1 30.64 → 31.64 сместила op1 к новому пересечению; связь с intersection-1 и радиус 2pt сохранены. Сценарии прошли Save, актуальный PDF и один Undo.'],
  ['SC-GEO-003', 'sci142-reqs', 'REQ', 'P0 · Запрет записи экранных пикселей вместо аналитического пересечения (непрозрачное = OPAQUE)', 'implemented', 'rust-main', 'Экранные пиксели никогда не записываются в .tex'],
  ['SC-GEO-004', 'sci142-reqs', 'REQ', 'P0 · Сохранение привязки fill between[of=A and B] к именам двух исходных серий', 'implemented', 'rust-develop', 'Нативно подтверждены штриховка SV-006 и правка soft clip SV-027 при сохранении привязок. Отдельные сборки XeLaTeX показали зависимость заливок обоих рисунков от каждой именованной границы.'],
  ['SC-GEO-005', 'sci142-reqs', 'REQ', 'P0 · Поддержка soft clip и параметров заливки между кривыми силами PGFPlots', 'implemented', 'rust-proposal', 'Реализованы softClip, split и segmentStyle в адаптере pgfplots-fillbetween и InspectorScientificAdaptersCard.tsx (Ф1C Волна 2A)'],
  ['SC-GEO-006', 'sci142-reqs', 'REQ', 'P1 · Изменение штриховки patterns / patterns.meta отдельно от геометрии контура', 'implemented', 'rust-develop', 'Свойство hatch_pattern в Инспекторе и мастерской P38 сохраняет вершины. На Win11 WebView2 9f75f38 подтверждена правка локального pattern в четырёх замкнутых контурах. Проверены внешний клип, неизменная соседняя штриховка и один Undo. На 070fc1f подтверждён AK-F21_1: 953 операции контура сохранены, вне него 0 изменённых пикселей.'],
  ['SC-GEO-007', 'sci142-reqs', 'REQ', 'P1 · Учёт слоёв pgf layers и областей clip при построении предварительного слоя и hit-test', 'partial', 'rust-develop', 'В Win11 WebView2 f1c3107 подтверждены вложенные клипы и замыкания, на 683d541 два порядка наложения. На 514810f подтверждён составной клип из двух прямоугольников. На e416f40 проверены 12 нативных точек для even odd и nonzero при обоих направлениях треугольника, сверены исходный PDF и 28 векторных рёбер. На 20a000f в AK-F20_2 подтверждены базис x/y, нативный выбор с кубическим клипом и 23 → 17 → 23 штриха по PDF с Save, Build и Undo.'],
  ['SC-GEO-008', 'sci142-reqs', 'REQ', 'P1 · Адаптер pic {angle=A--B--C} сохраняет ссылки на три точки при изменении радиуса дуги', 'implemented', 'rust-develop', 'На точном cf48801 в Win11 WebView2 Инспектор распознал обе многострочные дуги SV-005. Правка 1cm → 1.35cm сохранила обе тройки точек и вторую дугу. Три свежих PDF и точный Undo подтверждены.'],
  ['SC-GEO-009', 'sci142-reqs', 'REQ', 'P1 · Адаптер пакета tikz-dimline сохраняет выносные линии и подпись измерения', 'implemented', 'rust-proposal', 'Адаптер tikz-dimline (парсинг, SourcePatch и карточка Инспектора) реализован; компиляция проверена под XeLaTeX (Ф1C Волна 2A)'],
  ['SC-GEO-010', 'sci142-reqs', 'REQ', 'P1 · Адаптер shapes.geometric и shapes.arrows сохраняет векторные типы узлов без растеризации', 'partial', 'rust-develop', 'На Win11 WebView2 8e6da92 подтверждены выбор и перенос пустых литеральных double arrow и асимметричного arrow box. Save, три Build и два независимых Undo сохраняют исходник. В PDF сверены 10 и 11 вершин с отклонением до 0,00056 bp. На dd6303e подтверждены два векторных контура SV-035 и переход к определению макроса. Для SV-036 сверены контур цилиндра и связанная дуга после правки ширины и Undo. В четырёх PDF нет растровых объектов.'],
  ['SC-MATH-001', 'sci142-reqs', 'REQ', 'P0 · Различение \\def, \\newcommand и \\pgfmathsetmacro как объявлений без замены вычисленным числом', 'implemented', 'rust-develop', 'Менеджер макросов P40 и параметризатор F08 работают с объявлениями. На Win11 WebView2 9f75f38 штатный шаг литерального def подтверждён в AK-F11_1/2 и SV-024/025, с проверкой зависимой геометрии, Save, Build и одним Undo. На 4afea65 подтверждён шаг безаргументного newcommand в SV-008 и перенос связанной геометрии правого зеркала.'],
  ['SC-MATH-002', 'sci142-reqs', 'REQ', 'P0 · Распознавание \\pgfmathdeclarefunction и числа параметров (например, gauss/3 в SV-042)', 'implemented', 'rust-proposal', 'Реализовано в scanDeclaredPgfMathFunctions и InspectorMathAndForeachCard (Ф1C Волна 2A)'],
  ['SC-MATH-003', 'sci142-reqs', 'REQ', 'P0 · Изменение известного literal-аргумента функции без разворачивания выражений PGF Math', 'implemented', 'rust-develop', 'На Win11 WebView2 подтверждена правка третьего аргумента gauss в SV-042 (a43edd4), SV-001, SV-022 и SV-023 (adad74f). Декларации, соседние вызовы и вычисляемый x сохранены. Для каждой правки проверены Save, актуальный PDF и один Undo.'],
  ['SC-MATH-004', 'sci142-reqs', 'REQ', 'P1 · Распознавание простого диапазона \\foreach и правка границ цикла без записи развёрнутых копий', 'implemented', 'rust-develop', 'Помимо простого диапазона, Инспектор поддерживает точечную правку явных списков. На Win11 WebView2 864195c AK-F9_1–4 и AK-F10_4/5 прошли Save, Build и один Undo. Тела и соседние элементы сохранены. Прямые операнды ifnum доступны для чтения. На ad01981 проверены ещё девять литеральных списков. В AK-F9_6 подтверждена привязка пары стрелок к U5, в AK-F16_2 удалён только луч A → B2, в AK-F17_6 изменена подпись при сохранении штриха. На 6a7e024 в AK-F13_9, AK-F14_6, SV-018 и AK-F14_9 подтверждена правка только верхней границы, включая вложенный цикл и прогрессию с несколькими явными членами. Сверены сохранность клипа, соседние пути и один Undo.'],
  ['SC-MATH-005', 'sci142-reqs', 'REQ', 'P1 · Сохранение вложенных неподдерживаемых циклов \\foreach в исходнике без попытки их развернуть', 'implemented', 'rust-main', 'Неизвестные и вложенные циклы остаются в .tex нетронутыми'],
  ['SC-MATH-006', 'sci142-reqs', 'REQ', 'P0 · Автоматическая проверка формальных математических инвариантов сценария (например, нулевой интеграл AK-F3_3)', 'implemented', 'rust-develop', 'В серии d2743e0 отдельные проверяющие программы подтвердили все 11 заданных сценариев R4 по исходной формуле, векторам и растру PDF. Для AK-F3_3 отдельно сверены точный нулевой интеграл на полной области и площадь конечного окна PDF.'],
  ['SC-MATH-007', 'sci142-reqs', 'REQ', 'P0 · Разделение статуса физического инварианта L4 от статуса компиляции L1 и правки L3', 'implemented', 'rust-develop', 'Реестр SCI142 фиксирует штатный Build, точечную правку L3 и научную проверку L4 отдельными результатами. В исторической литеральной версии AK-F15_9 численное равенство уровней прошло проверку при отсутствии общей формулы. Формульная версия R4 прошла оба контроля.'],
  ['SC-DATA-001', 'sci142-reqs', 'REQ', 'P0 · Построение локального графа входных ресурсов из \\input, plot file и файла .fls', 'implemented', 'rust-main', 'В Win11 WebView2 cae40eb четыре сценария подтвердили сводную проверку хешей в Studio. Отдельные записи MiKTeX .fls подтвердили 13 файлов кривых и optics-common.tex. На 1bad7fb сверены 10 оригинальных .fls при локальной правке толщины в трёх файловых сериях.'],
  ['SC-DATA-002', 'sci142-reqs', 'REQ', 'P0 · Разрешение пути ресурса относительно файла и корня проекта с понятной ошибкой при отсутствии', 'implemented', 'rust-main', 'В Win11 WebView2 cae40eb при недоступном F14_3_middle.dat Build отказал с диагностикой файла и строки 24. Studio сохранила предыдущий PDF, а возврат ресурса восстановил свежую сборку. На 1bad7fb повторный сценарий сохранил SHA-256 предыдущего растра и показал причину отказа при той же ревизии исходника.'],
  ['SC-DATA-003', 'sci142-reqs', 'REQ', 'P0 · Автоматический перевод статуса PDF в «Устарел» при изменении внешнего файла данных .dat', 'implemented', 'rust-main', 'Реализовано в one_figure_session и проверке SHA-256 tz_inspect_data_dependencies (STALE блокирует экспорт, Ф1A)'],
  ['SC-DATA-004', 'sci142-reqs', 'REQ', 'P0 · Неизменность SHA-256 внешних файлов .dat при любых операциях редактирования на холсте', 'implemented', 'rust-main', 'Операции холста меняют только буфер .tex и никогда не перезаписывают внешние .dat'],
  ['SC-DATA-005', 'sci142-reqs', 'REQ', 'P1 · Указание точного дочернего файла источника ошибки TeX с переходом к нему из диагностики', 'implemented', 'rust-develop', 'Rust tz_open_relative_project_file (20-я IPC, защита ../ и симлинков) + кнопка «Открыть файл» в InspectorAndHelpPane через DirtyDocumentGuardModal (Ф1C хвост)'],
  ['SC-DATA-006', 'sci142-reqs', 'REQ', 'P1 · Присвоение статуса UNKNOWN непрозрачной условной загрузке файла без ложного подтверждения пути', 'implemented', 'rust-develop', 'На Win11 WebView2 в 2b80a46 условные вхождения остаются UNKNOWN, включая \\ifnum0=1. При подтверждённом .fls хэш сборки присваивается прочитанному ресурсу. Правка непрочитанного файла оставляет PDF актуальным. Для сборок без подтверждённого списка входов действует консервативная проверка.'],
  ['SC-DATA-007', 'sci142-reqs', 'REQ', 'P0 · Защита от выхода за пределы доверенного корня проекта через символические ссылки', 'implemented', 'rust-main', 'Проверка обхода путей ../ в Control API и защита симлинков в Rust core'],
  ['SC-PKG-001', 'sci142-reqs', 'REQ', 'P0 · Пять раздельных статусов пакета/библиотеки: установка, подключение, движок, GUI, справка', 'implemented', 'rust-main', 'Полностью реализовано в каталоге и матрице библиотек'],
  ['SC-PKG-002', 'sci142-reqs', 'REQ', 'P0 · Подключение пакета создаёт видимый обратимый SourcePatch преамбулы без скрытой установки из сети', 'implemented', 'rust-main', 'Предпросмотр диффа преамбулы и откат Undo'],
  ['SC-PKG-003', 'sci142-reqs', 'REQ', 'P0 · Версионированные сведения о синтаксисе и прямые ссылки на оригинальное руководство в F1', 'implemented', 'rust-pr-190', 'Индекс прямых точек PDF-мануалов с номерами страниц и секций'],
  ['SC-PKG-004', 'sci142-reqs', 'REQ', 'P0 · Раздельный учёт семейств PGFPlots и tikz-dimline (наличие .sty не означает GUI PASS)', 'implemented', 'rust-develop', 'TS-0/TS-7: extensions/tikz-dimline.toml отдельно от PGFPlots + scanDimlines/planInsertOrPatchDimline'],
  ['SC-PKG-005', 'sci142-reqs', 'REQ', 'P1 · Расширение каталога не меняет семантику существующих 6 примитивов и не ломает тесты N1/N2', 'implemented', 'rust-pr-190', 'Все контракты N1/N2 и 23/23 джоба CI зелёные'],
  ['SC-PKG-006', 'sci142-reqs', 'REQ', 'P0 · Декларативные манифесты расширений без динамической подгрузки DLL/dylib и сетевого кода', 'implemented', 'rust-main', 'Только статические декларативные описания TOML/TS'],
  ['SC-BUILD-001', 'sci142-reqs', 'REQ', 'P0 · Вызов установленного пользователем XeLaTeX напрямую без командной оболочки shell', 'implemented', 'rust-main', 'Нативная сборка Tauri использует Rust BuildService: внешний XeLaTeX запускается через Command::new и прямые аргументы.'],
  ['SC-BUILD-002', 'sci142-reqs', 'REQ', 'P0 · Отключение -shell-escape по умолчанию для всех сборок', 'implemented', 'rust-main', 'Строго соблюдается в Rust core и спецификациях стенда'],
  ['SC-BUILD-003', 'sci142-reqs', 'REQ', 'P0 · Запрет автоматической доустановки пакетов в MiKTeX и изменения глобальных настроек ОС', 'implemented', 'rust-main', 'Реализовано в windows_tex_security.rs в Rust'],
  ['SC-BUILD-004', 'sci142-reqs', 'REQ', 'P0 · Ограничение времени компиляции по таймауту и неблокирующая отмена сборки пользователем', 'implemented', 'rust-main', 'На 6064ca6 в Win11 WebView2 Stop отменяет нативный XeLaTeX Build после запуска miktex-dvipdfmx. До ответа сборки можно переключить документ. Таймаут действует в Rust core.'],
  ['SC-BUILD-005', 'sci142-reqs', 'REQ', 'P0 · Независимая проверка выходного PDF, числа страниц, шрифтов и растра помимо кода возврата 0', 'implemented', 'rust-main', 'Tauri/Rust проверяют `%PDF-`, размеры страницы, шрифты (`font_audit.rs` / `pdffonts`) и растрируют 144 DPI через Poppler'],
  ['SC-BUILD-006', 'sci142-reqs', 'REQ', 'P0 · Сохранение последнего успешного PDF при сбое сборки строго с пометкой «Устарел»', 'implemented', 'rust-main', 'На 6064ca6 в Win11 WebView2 правка прочитанного curve.dat помечает текущий PDF устаревшим при попытке экспорта. Нативный отказ сохраняет файл назначения. Build восстанавливает экспорт свежего PDF.'],
  ['SC-BUILD-007', 'sci142-reqs', 'REQ', 'P1 · Проверка встраивания шрифтов и отсутствия пропущенных глифов (предупреждения nullfont)', 'partial', 'rust-develop', 'На 47f30e3 в Win11 WebView2 успешная сборка SV-006 сохранила предупреждение nullfont рядом со свежим PDF. Poppler подтвердил встраивание в 142 из 142 PDF SCI142, предупреждения исходных журналов сохранены в отчёте.'],
  ['SC-BUILD-008', 'sci142-reqs', 'REQ', 'P0 · Честное предупреждение о доверенных документах при запуске с правами Administrator (без изменения UAC)', 'implemented', 'rust-main', 'Нативный privilege notice через tz_runtime_info и баннер Administrator подтверждены Win11 smoke v1.1.0 в акте от 23.12.2026.'],
  ['SC-BUILD-009', 'sci142-reqs', 'REQ', 'P0 · Сборка PDF не изменяет исходные .tex и локальные файлы зависимостей (неизменный SHA входов)', 'implemented', 'rust-main', 'Сборка работает в режиме только чтения для исходников'],
  ['SC-QA-001', 'sci142-reqs', 'REQ', 'P0 · Реестр корпуса из 142 уникальных идентификаторов (100 AK + 42 SR) с проверкой SHA-256', 'implemented', 'rust-main', 'Хеши и 142 уникальных идентификатора реестра проверяет validate_corpus.py; scientific-142-corpus.yml запускает L0.'],
  ['SC-QA-002', 'sci142-reqs', 'REQ', 'P0 · Валидация наличия ровно одного активного окружения tikzpicture в каждом тестовом исходнике', 'implemented', 'rust-develop', 'Win11 XeLaTeX фактически вошёл в одно tikzpicture в каждой из 142 фигур, исходники и зависимости сохранились. Контроли с нулём и двумя входами отклонены при нулевом коде XeLaTeX.'],
  ['SC-QA-003', 'sci142-reqs', 'REQ', 'P0 · Сценарий L1: фактическая компиляция всех 142 фигур внешним XeLaTeX в одностраничный PDF', 'implemented', 'rust-develop', 'Win11 Pro 26200, MiKTeX 26.5 / XeTeX 4.18: L1 142/142 одностраничных PDF, исходники и зависимости сохранены, SHA-256 всех PDF сверены. Манифест корпуса 26cf786 совпадает по содержимому с манифестом в develop 9c25a89. Предупреждения nullfont проверены отдельно.'],
  ['SC-QA-004', 'sci142-reqs', 'REQ', 'P0 · Сценарий L2: распознавание поддерживаемых конструкций всех 142 фигур рабочим парсером', 'partial', 'rust-develop', 'На Win11 проверены 142/142 файлов: рисунок, диапазоны Rust UTF-8 и TS UTF-16, ревизия и SHA-256. Разобраны 28 расхождений в 26 рисунках: 22 ошибочные метки, 3 другие конструкции, 2 непрозрачных макроса и 1 исправленный пробел SV-006. Полнота предметной семантики остаётся отдельной задачей.'],
  ['SC-QA-005', 'sci142-reqs', 'REQ', 'P0 · Сценарий L3: доказательство реального GUI-редактирования, SourcePatch, PDF и Undo по каждому рисунку', 'implemented', 'rust-develop', 'В серии Win11 WebView2 через Инспектор подтверждены SV-007, SV-037, SV-038, AK-F20_2, SV-026, AK-F3_3, SV-035, SV-005, AK-F3_1, AK-F9_5, SV-010, SV-028 и SV-042. На adad74f добавлены SV-011, SV-001, SV-022, SV-023, SV-009, SV-003 и SV-029. На ecf25f4 добавлены AK-F9_7, AK-F10_1 и SV-041. На 929d494 добавлены SV-036, AK-F9_9 и AK-F12_1. На 864195c добавлены AK-F9_1–4 и AK-F10_4/5. На 8f25255 проверены два коэффициента AK-F15_9. На c4b3ced подтверждены AK-F6_4 и AK-F6_5. На 1bad7fb подтверждены AK-F14_3, AK-F15_1 и AK-F21_2. На той же сборке подтверждены якоря AK-F13_1–6 и AK-F14_4. На 75ea534 подтверждены AK-F13_7/8/10/11/12 и AK-F14_5. На 37140a5 подтверждены оси SV-002, SV-013, SV-014, SV-015 и SV-030. На 6a739b2 подтверждены AK-F14_11, AK-F15_2, AK-F15_7 и AK-F17_2. На ad01981 подтверждены AK-F14_7 и локальные обводки SV-004/016/017/021/032/033. На той же сборке проверены списки SV-019, AK-F7_1, AK-F9_6, AK-F14_1/2/10, AK-F16_2/3 и AK-F17_6. На ad01981 проверены также отрезки AK-F10_6, AK-F15_4, AK-F19_4 и AK-F20_3. На 6a7e024 подтверждены верхние границы диапазонов AK-F13_9, AK-F14_6, SV-018 и AK-F14_9. На той же сборке подтверждены якоря AK-F3_4, AK-F6_8, AK-F9_8, AK-F10_2/3 и AK-F11_3. На d76c76e проверена верхняя граница domain в AK-F3_2, AK-F5_1 и AK-F6_1/2/3. На той же сборке подтверждены якоря подписи в AK-F12_2/3/4, AK-F15_5/6 и AK-F17_1. На 9f75f38 проверены штриховки AK-F6_6, AK-F14_8, AK-F16_5 и AK-F21_3. На той же сборке проверены связанные константы AK-F11_1/2 и SV-024/025. На 9f75f38 также подтверждены якоря AK-F6_7, AK-F9_10, AK-F11_4, AK-F13_13, AK-F15_10, AK-F16_1, AK-F17_3/5 и AK-F20_4. На 4afea65 в SV-008 подтверждён перенос правого зеркала с сохранением связанных лучей. На 070fc1f проверена штриховка длинного контура AK-F21_1. На 070fc1f также подтверждены якоря AK-F12_5, AK-F15_3, AK-F15_12, AK-F17_4, AK-F19_2 и AK-F20_1. На cf1472f подтверждены координаты AK-F9_11, AK-F15_8/11, AK-F16_4, AK-F17_7, AK-F19_1/3, AK-F20_5 и SV-020, а также domain в SV-031/034. Заключительная партия дала 54 штатных Build и 54 оригинальных .fls. Сверены 417 успешных штатных сборок в серии. Нативная операция подтверждена у всех 142 фигур по точным SHA протоколов.'],
  ['SC-QA-006', 'sci142-reqs', 'REQ', 'P0 · Сценарий L4: проверка формальных физических/математических инвариантов там, где задано правило', 'implemented', 'rust-develop', 'На d2743e0 в Win11 WebView2 прошли все 11 явно заданных сценариев R4. Сверены 11 канонических и 16 диагностических PDF со всеми 27 оригинальными .fls. Подтверждены импульсы, спектральные линии, преломление и отражение в заданном диапазоне, переходы, деревья, 55 формульных уровней, зависимости обеих заливок и нативный PGF Math в SV-040 с трассой процессов. Для остальных рисунков отдельного формализованного правила L4 в ТЗ нет.'],
  ['SC-QA-007', 'sci142-reqs', 'REQ', 'P0 · Раздельное хранение хэша эталонного PDF и хэша новой сборки', 'implemented', 'rust-main', 'compile_suite.py хранит отдельно reference_pdf_sha256 и compiled_pdf_sha256.'],
  ['SC-QA-008', 'sci142-reqs', 'REQ', 'P0 · Растровое сравнение на зафиксированном окружении отдельно от статуса компиляции', 'partial', 'rust-main', 'compare_reference.py сравнивает растры через PyMuPDF отдельно от компиляции. Полный прогон на зафиксированном Win11-окружении не подтверждён.'],
  ['SC-QA-009', 'sci142-reqs', 'REQ', 'P0 · Обязательный отказ негативного теста при повреждении SHA эталонного fixture', 'implemented', 'rust-main', 'test_negative.py и workflow Scientific-142 L0 проверяют отказ при повреждении исходника, данных или эталонного PDF.'],
  ['SC-QA-010', 'sci142-reqs', 'REQ', 'P0 · Строгое разделение статусов Hosted CI, Windows Server и физической Windows 10 без переноса PASS', 'implemented', 'rust-main', 'Явно разведено в ConnectionsAuditView (профили Linux vs Win10 MiKTeX) и документации'],
  ['SC-QA-011', 'sci142-reqs', 'REQ', 'P1 · Хранение воспроизводимого комплекта доказательств (PDF, логи, SHA, параметры среды)', 'implemented', 'rust-develop', 'Комплекты SCI142 L3 и L4 сохраняют оригинальные PDF, журналы .fls, SHA исходников и сборок и параметры Win11 WebView2. Для L4 на d2743e0 повтор проверки девяти оригинальных архивов воспроизвёл реестр всех 27 Build и три отчёта научных измерений.'],
  ['SC-QA-012', 'sci142-reqs', 'REQ', 'P1 · Независимый учёт статусов L0…L4 по каждой возможности без автоповышения L3 из L1', 'implemented', 'rust-main', 'Отражено в структуре настоящего реестра требований'],
  ['SC-PERF-001', 'sci142-reqs', 'REQ', 'P1 · Неблокирующая работа распознавателя на больших сериях plot coordinates без фризов UI', 'implemented', 'rust-proposal', 'Фоновый texAnalysis.worker.ts с проверкой digest/revision + O(N) downsamplePlotCoordinatesForPreview реализованы (Ф1C Волна 2B)'],
  ['SC-PERF-002', 'sci142-reqs', 'REQ', 'P1 · Ключевание кэша сборки хэшами исходника, ресурсов .dat, движка и версий пакетов', 'partial', 'rust-main', 'На ba3a059 нативная квитанция связывает текущий PDF с исходником, движком и хешами прочитанных входов. Подтверждена проверка экспорта при изменении .tex, .dat и PNG. Ключ окружения пакетов и повторное использование PDF открыты.'],
  ['SC-PERF-003', 'sci142-reqs', 'REQ', 'P1 · Ограничение максимального размера логов и выходных растров с отдельной диагностикой', 'partial', 'rust-main', 'Тесты ядра 6064ca6 на shiny239 подтвердили пределы логов TeX 16 МиБ и выходного PDF 32 МиБ с отдельной ошибкой. Исходник и прежний постоянный лог сохранены.'],
  ['SC-PERF-004', 'sci142-reqs', 'REQ', 'P1 · Отмена длительной сборки пользователем с завершением дочернего процесса и сохранностью файлов', 'partial', 'rust-main', 'На 6064ca6 в Win11 WebView2 Stop завершил живые xelatex и miktex-dvipdfmx. На 026df55 подтверждена отмена живого pdftoppm. Проверены исходники, переключение и повторный Build. Открыта адресная отмена при перестановке запросов сборки и Stop.'],
];

const AI88_PACKAGES_AND_LIBS_ROWS: RawTuple[] = [
  // 35 specialized packages of AI88
  ['AI88-PKG-01', 'ai88-packages-libs', 'REQ', 'Пакет tkz-euclide (планиметрия Евклида: вычисляемые точки, окружности, высоты)', 'implemented', 'rust-pr-190', 'Студия EXT-09 + прямая точка PDF tkz-euclide.pdf'],
  ['AI88-PKG-02', 'ai88-packages-libs', 'REQ', 'Пакет tkz-elements (объектная Lua-геометрия, кейс #65 — требует LuaLaTeX)', 'implemented', 'rust-proposal', 'Реализован шаблон кейса #65 в figureCollectionCatalog.ts с явным профилем LuaLaTeX и ENGINE-LUA-ONLY под XeLaTeX (Ф1C Волна 2D)'],
  ['AI88-PKG-03', 'ai88-packages-libs', 'REQ', 'Пакет tkz-tab (таблицы знаков и вариаций функции, кейс #64)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-04', 'ai88-packages-libs', 'REQ', 'Пакет tikz-cd (коммутативные диаграммы, точные последовательности, морфизмы)', 'implemented', 'rust-pr-190', 'Студия EXT-03 + прямая точка PDF tikz-cd-doc.pdf'],
  ['AI88-PKG-05', 'ai88-packages-libs', 'REQ', 'Пакет forest (компактные иерархические деревья и AST)', 'implemented', 'rust-pr-190', 'Студия EXT-06 + прямая точка PDF forest-doc.pdf'],
  ['AI88-PKG-06', 'ai88-packages-libs', 'REQ', 'Пакет tikz-network (взвешенные сетевые графы и многослойные сети)', 'implemented', 'rust-pr-190', 'Включён в студию EXT-09 (пресет взвешенного графа)'],
  ['AI88-PKG-07', 'ai88-packages-libs', 'REQ', 'Пакет tkz-graph (классические именованные графы Бержа, кейс #67)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-08', 'ai88-packages-libs', 'REQ', 'Пакет tikzphysics (физические блоки и поля, кейс #69)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-09', 'ai88-packages-libs', 'REQ', 'Пакет physketch (физические эскизы сил и механики, кейс #70)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-10', 'ai88-packages-libs', 'REQ', 'Пакет tikz-optics (оптические скамьи, линзы, зеркала, интерферометры)', 'implemented', 'rust-pr-190', 'Студия EXT-11 + прямая точка PDF tikz-optics.pdf'],
  ['AI88-PKG-11', 'ai88-packages-libs', 'REQ', 'Пакет simpleoptics (упрощённые линзовые системы, кейс #71)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-12', 'ai88-packages-libs', 'REQ', 'Пакет optikz (оптические линии задержки и лазерные схемы, кейс #72)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-13', 'ai88-packages-libs', 'REQ', 'Пакет pgf-spectra (эмиссионные и абсорбционные оптические спектры, кейс #73)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-14', 'ai88-packages-libs', 'REQ', 'Пакет pgf-interference (дифракционные и интерференционные картины Юнга, кейс #74)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-15', 'ai88-packages-libs', 'REQ', 'Пакет quantikz (квантовые регистры, вентили, измерения и SWAP)', 'implemented', 'rust-pr-190', 'Студия EXT-08 + нотации P51 + прямая точка PDF quantikz.pdf'],
  ['AI88-PKG-16', 'ai88-packages-libs', 'REQ', 'Пакет tikz-feynman (диаграммы Фейнмана с ручной раскладкой вершин под XeLaTeX, кейс #75)', 'implemented', 'rust-pr-190', 'Пресет в EXT-08 с честным предупреждением про автоукладку LuaTeX'],
  ['AI88-PKG-17', 'ai88-packages-libs', 'REQ', 'Пакет tikz-feynhand (ручные диаграммы Фейнмана без LuaTeX, кейс #76)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-18', 'ai88-packages-libs', 'REQ', 'Пакет blochsphere (квантовая сфера Блоха и векторы состояний, кейс #77)', 'partial', 'rust-proposal', 'В EXT-05 есть пресет сферы Блоха на tikz-3dplot; нативный адаптер blochsphere.sty — предложение'],
  ['AI88-PKG-19', 'ai88-packages-libs', 'REQ', 'Пакет circuitikz (принципиальные электрические схемы ГОСТ / IEC / ANSI)', 'implemented', 'rust-pr-190', 'Студия EXT-02 + прямая точка PDF circuitikzmanual.pdf'],
  ['AI88-PKG-20', 'ai88-packages-libs', 'REQ', 'Пакет tikz-timing (временные диаграммы цифровых шин SPI/I²C/AXI, кейс #78)', 'implemented', 'rust-pr-190', 'Студия EXT-10 + прямая точка PDF tikz-timing.pdf'],
  ['AI88-PKG-21', 'ai88-packages-libs', 'REQ', 'Пакет structmech (нагрузки и опоры строительной механики, кейс #79)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-22', 'ai88-packages-libs', 'REQ', 'Пакет stanli (стержневые системы и балки строительной механики, кейс #80)', 'implemented', 'rust-pr-190', 'Включён в студию EXT-11 (пресет балки stanli)'],
  ['AI88-PKG-23', 'ai88-packages-libs', 'REQ', 'Пакет kinematikz (кинематические цепи и шарнирные механизмы, кейс #81)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-24', 'ai88-packages-libs', 'REQ', 'Пакет tikz-dimline (связанные машиностроительные размерные линии, кейс #82)', 'implemented', 'rust-proposal', 'Адаптер tikz-dimline (парсинг, SourcePatch и карточка Инспектора) реализован (Ф1C Волна 2A, кейс #82); манифест extensions/tikz-dimline.toml'],
  ['AI88-PKG-25', 'ai88-packages-libs', 'REQ', 'Пакет chemfig (структурные формулы органической химии, циклы и схемы реакций)', 'implemented', 'rust-pr-190', 'Студия EXT-04 + прямая точка PDF chemfig-en.pdf'],
  ['AI88-PKG-26', 'ai88-packages-libs', 'REQ', 'Пакет mhchem (стехиометрические уравнения реакций и изотопы \\ce{...})', 'implemented', 'rust-pr-190', 'Включён в студию EXT-04 совместно с chemfig'],
  ['AI88-PKG-27', 'ai88-packages-libs', 'REQ', 'Пакет modiagram (диаграммы молекулярных орбиталей МО ЛКАО, кейс #85)', 'implemented', 'rust-proposal', '17-я студия EXT modiagram (пресеты mo-h2/mo-o2/mo-co + mhchem[version=4]), манифест extensions/modiagram.toml и Doctor (Ф1C Волна 1, кейс #85)'],
  ['AI88-PKG-28', 'ai88-packages-libs', 'REQ', 'Пакет chempid (трубопроводные и КИПиА схемы P&ID, кейс #83)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-29', 'ai88-packages-libs', 'REQ', 'Пакет chemplants (технологические аппараты химпроизводств, кейс #84)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],
  ['AI88-PKG-30', 'ai88-packages-libs', 'REQ', 'Пакет pgfplots (научные 2D/3D-оси, серии, коридоры погрешностей, groupplots)', 'implemented', 'rust-pr-190', 'Студия EXT-01 + P19 + P27 + прямые точки pgfplots.pdf (двусторонний парсер — MOD-07)'],
  ['AI88-PKG-31', 'ai88-packages-libs', 'REQ', 'Пакет pgfplotstable (таблицы с вычисляемыми столбцами из данных, кейс #60)', 'partial', 'rust-proposal', 'В P79 есть генератор booktabs+siunitx; нативный адаптер \\pgfplotstabletypeset — предложение'],
  ['AI88-PKG-32', 'ai88-packages-libs', 'REQ', 'Пакет tikz-3dplot (сферические 3D-координаты и углы Эйлера tdplot_main_coords)', 'implemented', 'rust-pr-190', 'Студия EXT-05 + 3D-проектор P54 + прямая точка tikz-3dplot_documentation.pdf'],
  ['AI88-PKG-33', 'ai88-packages-libs', 'REQ', 'Пакет lua-tikz3dtools (3D-поверхности с окклюзией в LuaLaTeX, кейс #86)', 'proposal', 'rust-proposal', 'Описание-предложение (требует движок LuaLaTeX)'],
  ['AI88-PKG-34', 'ai88-packages-libs', 'REQ', 'Пакет pgfgantt (календарные диаграммы Ганта, вехи и связи НИОКР, кейс #87)', 'implemented', 'rust-pr-190', 'Студия EXT-07 + прямая точка PDF pgfgantt.pdf'],
  ['AI88-PKG-35', 'ai88-packages-libs', 'REQ', 'Пакет pgf-pie (круговые и секторные диаграммы состава, кейс #88)', 'proposal', 'rust-proposal', 'Описание-предложение в ведомости AI88'],

  // 23 TikZ libraries of AI88
  ['AI88-LIB-01', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ angles (обозначение и подпись плоских углов)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES (5 статусов, преамбула, F1) и генератор углов P21 (MOD-08)'],
  ['AI88-LIB-02', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ arrows.meta (настраиваемые наконечники Stealth, Latex, Bar)', 'implemented', 'rust-main', 'Полная поддержка в N1/N2, палитре чистого TikZ, автофиксе P17 и матрице 5 статусов'],
  ['AI88-LIB-03', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ automata (конечные автоматы ДКА/НКА)', 'implemented', 'rust-pr-190', 'Инструменты холста pkg:automata-state / pkg:automata-edge, каталог TIKZ_LIBRARIES и студия EXT-12'],
  ['AI88-LIB-04', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ backgrounds (фоновые слои pgfonlayer)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES (5 статусов), Дерево фигуры и диспетчер слоёв P46 (MOD-08)'],
  ['AI88-LIB-05', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ calc (координатные выражения ($...$) и проекции)', 'implemented', 'rust-main', 'В каталоге N2, мастере перпендикуляров P37 и диагностике'],
  ['AI88-LIB-06', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ circuits.ee.IEC (штатные электротехнические УГО МЭК)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES с матрицей 5 статусов, преамбулой и справкой F1 (MOD-08)'],
  ['AI88-LIB-07', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ decorations.pathmorphing (волны snake, зигзаги пружин, катушки coil)', 'implemented', 'rust-proposal', 'Инструменты холста pkg:physics-spring / pkg:physics-wave, декорации P39 и каталог 5 статусов'],
  ['AI88-LIB-08', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ decorations.pathreplacing (фигурные скобки brace)', 'implemented', 'rust-proposal', 'В каталоге TIKZ_LIBRARIES, декорациях P39 и автофиксе диагностики P17'],
  ['AI88-LIB-09', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ fit (охватывающие контуры вокруг групп узлов)', 'implemented', 'rust-main', 'Включена в каталог N2 и матрицу 5 статусов'],
  ['AI88-LIB-10', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ graphdrawing (автоукладка графов — требует LuaLaTeX, кейс #68)', 'implemented', 'rust-main', 'Честно маркируется как несовместимая с профилем XeLaTeX в TIKZ_LIBRARIES и EXTENSION_MANIFESTS'],
  ['AI88-LIB-11', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ graphs (декларативный синтаксис графов \\graph)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES с матрицей 5 статусов, преамбулой и справкой F1 (MOD-08)'],
  ['AI88-LIB-12', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ intersections (именованные пересечения путей name intersections)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES и решатель пересечений P37'],
  ['AI88-LIB-13', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ matrix (матричная раскладка узлов matrix of math nodes)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES с матрицей 5 статусов и преамбулой (MOD-08)'],
  ['AI88-LIB-14', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ mindmap (иерархические интеллект-карты, кейс #24)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES с матрицей 5 статусов и преамбулой (MOD-08)'],
  ['AI88-LIB-15', 'ai88-packages-libs', 'REQ', 'Библиотека optics пакета tikz-optics ([use optics])', 'implemented', 'rust-pr-190', 'Включена в каталог TIKZ_LIBRARIES, инструмент холста pkg:optics-lens и студию EXT-11'],
  ['AI88-LIB-16', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ patterns (векторные штриховки сечений)', 'implemented', 'rust-proposal', 'Инструмент холста pkg:mechanics-support, штриховки ГОСТ P38 и каталог TIKZ_LIBRARIES'],
  ['AI88-LIB-17', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ petri (сети Петри: позиции place и переходы transition)', 'implemented', 'rust-pr-190', 'Включена в каталог TIKZ_LIBRARIES и студию EXT-12'],
  ['AI88-LIB-18', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ positioning (относительное размещение узлов right=of)', 'implemented', 'rust-main', 'Включена в каталог N2 и матрицу 5 статусов'],
  ['AI88-LIB-19', 'ai88-packages-libs', 'REQ', 'Библиотека quantikz2 (современное ядро пакета quantikz)', 'implemented', 'rust-pr-190', 'Включена в каталог TIKZ_LIBRARIES (MOD-08) и студию EXT-08'],
  ['AI88-LIB-20', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ quotes (короткие подписи дуг и углов в кавычках)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES (5 статусов) и угловые дуги P21 (MOD-08)'],
  ['AI88-LIB-21', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ shapes.callouts (выносные облака и плашки аннотаций, кейс #26)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES с матрицей 5 статусов и преамбулой (MOD-08)'],
  ['AI88-LIB-22', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ shapes.gates.logic.US (логические вентили И/ИЛИ/НЕ, кейс #40)', 'implemented', 'rust-proposal', 'Включена в каталог TIKZ_LIBRARIES с матрицей 5 статусов и преамбулой (MOD-08)'],
  ['AI88-LIB-23', 'ai88-packages-libs', 'REQ', 'Библиотека TikZ shapes.geometric (ромбы условий, трапеции, эллипсы)', 'implemented', 'rust-proposal', 'В каталоге TIKZ_LIBRARIES и генераторе блок-схем ГОСТ 19.701 (F15)'],
];

const AI88_RAW_CASES: [string, string, string, string, ImplementationStatus, string][] = [
  ['01', 'Геометрия', 'euclidean-circumcircle', 'tkz-euclide', 'partial', 'Есть пресет описанной окружности в студии EXT-09; полная верификация S4 не проводилась'],
  ['02', 'Механика', 'projectile-model', 'tikz + arrows.meta', 'partial', 'Строится примитивами N1 и аналитическим плоттером P44; отдельный fixture S4 в очереди'],
  ['03', 'Оптика', 'refraction-interface', 'tikz + angles,quotes', 'partial', 'Собирается примитивами N1 + дугой угла P21; предметный инвариант Снеллиуса S4 в очереди'],
  ['04', 'Квантовая физика', 'energy-transitions', 'tikz + calc', 'implemented', 'Реализован пресет диаграммы уровней Яблонского / переходов (P52)'],
  ['05', 'Электротехника', 'rc-circuit', 'circuitikz', 'implemented', 'Реализовано в студии EXT-02 и конструкторе цепей F12'],
  ['06', 'Химия', 'chemical-structure', 'chemfig', 'implemented', 'Реализовано в студии EXT-04 (chemfig)'],
  ['07', 'Графы и иерархии', 'tree-forest', 'forest', 'implemented', 'Реализовано в студии EXT-06 (forest)'],
  ['08', 'Пространство', 'three-dimensional-frame', 'tikz-3dplot', 'implemented', 'Реализовано в студии EXT-05 (tikz-3dplot) и проекторе P54'],
  ['09', 'Научные данные', 'scientific-plot', 'pgfplots', 'implemented', 'Реализовано в студии EXT-01 и инспекторе осей P27'],
  ['10', 'Квантовые вычисления', 'quantum-circuit', 'quantikz', 'implemented', 'Реализовано в студии EXT-08 и пресетах P51'],
  ['11', 'Геометрия', 'triangle-incircle', 'tkz-euclide', 'partial', 'Поддержан пакет tkz-euclide в EXT-09; отдельный пресет вписанной окружности — предложение'],
  ['12', 'Геометрия', 'triangle-altitudes', 'tkz-euclide', 'implemented', 'Пресет высот и ортоцентра треугольника в EXT-09'],
  ['13', 'Геометрия', 'line-circle-intersections', 'tikz + intersections', 'implemented', 'Решатель пересечений прямой и окружности P37'],
  ['14', 'Геометрия', 'projection-calc', 'tikz + calc,angles', 'implemented', 'Опускание перпендикуляра ∟ с прямым углом в P37'],
  ['15', 'Геометрия', 'affine-transform', 'tikz', 'implemented', 'Поворот, отражение и масштабирование групп фигур P22'],
  ['16', 'Геометрия', 'polar-rose', 'tikz', 'partial', 'Полярная сетка F05 и полярная ось в EXT-01; отдельный адаптер полярной розы — предложение'],
  ['17', 'Алгоритмы и структуры', 'flowchart', 'tikz + shapes.geometric', 'implemented', 'Автоукладка блок-схем ГОСТ 19.701 в F15'],
  ['18', 'Графы и иерархии', 'finite-automaton', 'tikz + automata', 'implemented', 'Пресеты ДКА/НКА в EXT-12 и нотациях P55'],
  ['19', 'Графы и иерархии', 'petri-net', 'tikz + petri', 'implemented', 'Пресет сети Петри с фишками в EXT-12'],
  ['20', 'Графы и иерархии', 'graph-cycle', 'tikz + graphs', 'proposal', 'Описание-предложение в ведомости AI88 (библиотека graphs)'],
  ['21', 'Математические структуры', 'commutative-square', 'tikz-cd', 'implemented', 'Пресет коммутативного квадрата и Pullback в EXT-03 и P55'],
  ['22', 'Математические структуры', 'exact-sequence', 'tikz-cd', 'implemented', 'Пресет короткой точной последовательности в EXT-03'],
  ['23', 'Графы и иерархии', 'syntax-tree', 'forest', 'implemented', 'Пресет синтаксического дерева разбора AST в EXT-06'],
  ['24', 'Алгоритмы и структуры', 'mind-map', 'tikz + mindmap', 'proposal', 'Описание-предложение в ведомости AI88 (библиотека mindmap)'],
  ['25', 'Алгоритмы и структуры', 'matrix-dataflow', 'tikz + matrix,fit', 'proposal', 'Описание-предложение в ведомости AI88 (связка matrix + fit)'],
  ['26', 'Типографика и оформление', 'layered-annotations', 'tikz + backgrounds,fit,shapes.callouts', 'partial', 'Слои P46 и полки выносок P59 есть; облака shapes.callouts — предложение'],
  ['27', 'Типографика и оформление', 'patterns-clipping', 'tikz + patterns', 'partial', 'Штриховки ГОСТ patterns P38 реализованы; произвольный \\clip — предложение'],
  ['28', 'Типографика и оформление', 'brace-dimensions', 'tikz + decorations.pathreplacing', 'implemented', 'Фигурные скобки brace P39 и размерные выноски P21'],
  ['29', 'Механика', 'spring-mass', 'tikz + decorations.pathmorphing', 'implemented', 'Штамп пружины P25 и декорации zigzag/coil P39'],
  ['30', 'Механика', 'pendulum', 'tikz', 'partial', 'Собирается из опоры ГОСТ P77, нити и груза N1; специализированный пресет маятника — предложение'],
  ['31', 'Механика', 'inclined-plane', 'tikz', 'partial', 'Клинья P36 + опора P77 + векторы сил; специализированный адаптер — предложение'],
  ['32', 'Оптика', 'thin-lens', 'tikz', 'implemented', 'Параксиальный трассировщик тонкой линзы F13 и образец лазера'],
  ['33', 'Оптика', 'optics-components', 'tikz-optics', 'implemented', 'Интерферометр и оптический стол в студии EXT-11'],
  ['34', 'Научные данные', 'diffraction-sinc', 'pgfplots', 'implemented', 'Аналитическая функция sinc(x) дифракции на щели в плоттере P44'],
  ['35', 'Научные данные', 'damped-oscillation', 'pgfplots', 'implemented', 'Затухающие колебания в плоттере P44 и студии EXT-01'],
  ['36', 'Оптика', 'wavefronts', 'tikz', 'partial', 'Дуги F02 и фотонные волны snake P39; специализированный генератор фронтов Гюйгенса — предложение'],
  ['37', 'Электротехника', 'rlc-series', 'circuitikz', 'implemented', 'Последовательный/параллельный RLC-контур в EXT-02 и F12'],
  ['38', 'Электротехника', 'opamp-feedback', 'circuitikz', 'implemented', 'Инвертирующий каскад на ОУ в студии EXT-02'],
  ['39', 'Электротехника', 'diode-rectifier', 'circuitikz', 'partial', 'Диод есть в конструкторе F12 и мостовой схеме EXT-02; отдельный пресет выпрямителя — предложение'],
  ['40', 'Электротехника', 'logic-gates', 'tikz + shapes.gates.logic.US', 'proposal', 'Описание-предложение в ведомости AI88 (логические вентили)'],
  ['41', 'Электротехника', 'iec-circuit', 'tikz + circuits.ee.IEC', 'proposal', 'Описание-предложение в ведомости AI88 (штатная библиотека circuits.ee.IEC)'],
  ['42', 'Инженерные схемы', 'feedback-control', 'tikz + positioning', 'implemented', 'Структурная схема замкнутого контура ТАУ W(s) с сумматором в P53'],
  ['43', 'Химия', 'benzene', 'chemfig', 'implemented', 'Ароматическое бензольное кольцо в EXT-04 и P52'],
  ['44', 'Химия', 'reaction-scheme', 'chemfig', 'implemented', 'Каталитическая схема реакции \\schemestart…\\schemestop в EXT-04'],
  ['45', 'Химия', 'balanced-reaction', 'tikz + mhchem', 'implemented', 'Уравнения реакций с \\ce{...} в студии EXT-04'],
  ['46', 'Квантовые вычисления', 'quantum-measurement', 'quantikz', 'implemented', 'Квантовое измерение \\meter{} в EXT-08 и P51'],
  ['47', 'Квантовые вычисления', 'quantum-swap', 'quantikz', 'partial', 'Ядро quantikz в EXT-08 поддержано; отдельный пресет вентиля \\swap — предложение'],
  ['48', 'Научные данные', 'error-bars', 'pgfplots', 'implemented', 'Серии с планками погрешностей error bars в EXT-01 и F16'],
  ['49', 'Научные данные', 'loglog-convergence', 'pgfplots', 'partial', 'Логарифмический режим осей поддержан в P27; отдельный пресет сходимости loglogaxis — предложение'],
  ['50', 'Научные данные', 'confidence-band', 'pgfplots', 'implemented', 'Коридор доверительного интервала ±σ в EXT-01 (fillbetween), P57 и F16'],
  ['51', 'Научные данные', 'grouped-bars', 'pgfplots', 'proposal', 'Описание-предложение в ведомости AI88 (сгруппированные столбчатые диаграммы ybar)'],
  ['52', 'Научные данные', 'histogram', 'pgfplots', 'implemented', 'Гистограмма частот выборки в мастерской статистики F16'],
  ['53', 'Научные данные', 'boxplot', 'pgfplots', 'implemented', 'Ящик с усами BoxPlot (медиана, IQR, выбросы) в мастерской F16'],
  ['54', 'Научные данные', 'heatmap', 'pgfplots', 'proposal', 'Описание-предложение в ведомости AI88 (тепловая карта matrix plot)'],
  ['55', 'Научные данные', 'surface-gaussian', 'pgfplots', 'implemented', '3D-поверхность \\addplot3[surf] в студии EXT-01'],
  ['56', 'Научные данные', 'parametric-helix', 'pgfplots', 'proposal', 'Описание-предложение в ведомости AI88 (3D параметрическая спираль)'],
  ['57', 'Научные данные', 'vector-field', 'pgfplots', 'implemented', 'Генератор векторных полей и фазовых портретов quiver P45'],
  ['58', 'Научные данные', 'discontinuous-function', 'pgfplots', 'proposal', 'Описание-предложение в ведомости AI88 (разрыв функции unbounded coords=jump)'],
  ['59', 'Научные данные', 'group-plots', 'pgfplots', 'implemented', 'Матрица субграфиков \\begin{groupplot}[2×2] в студии EXT-01'],
  ['60', 'Научные данные', 'table-derived-column', 'pgfplotstable + booktabs', 'partial', 'Таблицы booktabs+siunitx реализованы в P79; вычисляемые столбцы pgfplotstable — предложение'],
  ['61', 'Научные данные', 'bode-magnitude', 'pgfplots', 'proposal', 'Описание-предложение в ведомости AI88 (ЛАЧХ Боде)'],
  ['62', 'Пространство', 'cube-hidden-edges', 'tikz-3dplot', 'implemented', '3D-проекция куба с пунктирными невидимыми рёбрами в P54'],
  ['63', 'Пространство', 'spherical-coordinates', 'tikz-3dplot', 'implemented', 'Сферический радиус-вектор и дуги углов θ, φ в EXT-05 и P54'],
  ['64', 'Математические структуры', 'variation-table', 'tkz-tab', 'proposal', 'Описание-предложение в ведомости AI88 (таблица вариаций tkz-tab)'],
  ['65', 'Геометрия', 'lua-midpoint', 'tkz-euclide + tkz-elements', 'implemented', 'Реализован шаблон в figureCollectionCatalog.ts + явный профиль LuaLaTeX и ENGINE-LUA-ONLY под XeLaTeX (Ф1C Волна 2D)'],
  ['66', 'Графы и иерархии', 'network-weighted', 'tikz-network', 'implemented', 'Взвешенный сетевой граф в студии EXT-09'],
  ['67', 'Графы и иерархии', 'tkz-graph-triangle', 'tkz-graph', 'proposal', 'Описание-предложение в ведомости AI88 (пакет tkz-graph)'],
  ['68', 'Графы и иерархии', 'lua-graph-layout', 'tikz + graphdrawing', 'implemented', 'Реализован шаблон в figureCollectionCatalog.ts + явный профиль LuaLaTeX и ENGINE-LUA-ONLY под XeLaTeX (Ф1C Волна 2D)'],
  ['69', 'Механика', 'physics-native-block', 'tikzphysics', 'proposal', 'Описание-предложение в ведомости AI88 (пакет tikzphysics)'],
  ['70', 'Механика', 'physketch-force', 'physketch', 'proposal', 'Описание-предложение в ведомости AI88 (пакет physketch)'],
  ['71', 'Оптика', 'simpleoptics-lenses', 'simpleoptics', 'proposal', 'Описание-предложение в ведомости AI88 (пакет simpleoptics)'],
  ['72', 'Оптика', 'optikz-delay', 'optikz', 'proposal', 'Описание-предложение в ведомости AI88 (пакет optikz)'],
  ['73', 'Оптика', 'hydrogen-spectrum', 'pgf-spectra', 'proposal', 'Описание-предложение в ведомости AI88 (спектр водорода pgf-spectra)'],
  ['74', 'Оптика', 'double-slit-pattern', 'pgf-interference', 'proposal', 'Описание-предложение в ведомости AI88 (интерференция Юнга pgf-interference)'],
  ['75', 'Квантовая физика', 'feynman-scattering', 'tikz-feynman', 'implemented', 'КЭД вершина рассеяния с явными координатами под XeLaTeX в EXT-08 и P51'],
  ['76', 'Квантовая физика', 'feynhand-vertex', 'tikz-feynhand', 'proposal', 'Описание-предложение в ведомости AI88 (пакет tikz-feynhand)'],
  ['77', 'Квантовые вычисления', 'bloch-state', 'blochsphere', 'partial', 'Сфера Блоха реализована в EXT-05 через tikz-3dplot; адаптер пакета blochsphere — предложение'],
  ['78', 'Электротехника', 'timing-bus', 'tikz-timing', 'implemented', 'Временные диаграммы шин SPI / I²C / AXI в студии EXT-10'],
  ['79', 'Инженерные схемы', 'structmech-forces', 'structmech', 'proposal', 'Описание-предложение в ведомости AI88 (пакет structmech)'],
  ['80', 'Инженерные схемы', 'stanli-beam', 'stanli', 'implemented', 'Расчётная схема балки stanli в EXT-11 + эпюры Q/M в F14'],
  ['81', 'Инженерные схемы', 'kinematic-chain', 'kinematikz', 'proposal', 'Описание-предложение в ведомости AI88 (пакет kinematikz)'],
  ['82', 'Инженерные схемы', 'engineering-dimline', 'tikz-dimline', 'implemented', 'Адаптер tikz-dimline (парсинг, SourcePatch и карточка Инспектора) реализован (Ф1C Волна 2A)'],
  ['83', 'Технологические процессы', 'pid-pump', 'chempid', 'proposal', 'Описание-предложение в ведомости AI88 (схемы КИПиА chempid)'],
  ['84', 'Технологические процессы', 'chemical-plant', 'chemplants', 'proposal', 'Описание-предложение в ведомости AI88 (пакет chemplants)'],
  ['85', 'Химия', 'hydrogen-orbitals', 'modiagram', 'implemented', '17-я студия EXT modiagram (пресеты mo-h2/mo-o2/mo-co + mhchem[version=4]), манифест extensions/modiagram.toml и Doctor (Ф1C Волна 1)'],
  ['86', 'Пространство', 'lua-surface', 'lua-tikz3dtools', 'partial', 'Зарегистрирован в figureCollectionCatalog.ts с ENGINE-LUA-ONLY под XeLaTeX; lua-tikz3dtools.sty требует CTAN / TeX Live >= 2024 (отсутствует в TeX Live 2023)'],
  ['87', 'Планирование и коммуникация', 'gantt-project', 'pgfgantt', 'implemented', 'Диаграмма Ганта НИОКР в студии EXT-07 и мастерской F15'],
  ['88', 'Планирование и коммуникация', 'pie-composition', 'pgf-pie', 'proposal', 'Описание-предложение в ведомости AI88 (круговые диаграммы pgf-pie)'],
];

const AI88_CASES_ROWS: RawTuple[] = AI88_RAW_CASES.map(
  ([num, domain, stem, pkgs, stStatus, note]) => [
    `AI88-CASE-${num}`,
    'ai88-cases',
    'REQ',
    `Кейс AI88 #${num} (${domain}): ${stem} [${pkgs}]`,
    stStatus,
    'rust-proposal',
    note,
  ]
);

const STUDIO_FE_ROWS: RawTuple[] = [
  // N1 Core 6 primitives
  ['N1-01', 'studio-fe', 'FE', 'Примитив N1 «Отрезок» (tikz.line · хоткей L)', 'implemented', 'rust-main', 'Жест мыши, ручки концов, инспектор и JSONL tool.gesture'],
  ['N1-02', 'studio-fe', 'FE', 'Примитив N1 «Стрелка» (tikz.arrow · хоткей A · arrows.meta)', 'implemented', 'rust-main', 'Наконечники Stealth/Latex и автоподключение arrows.meta'],
  ['N1-03', 'studio-fe', 'FE', 'Примитив N1 «Прямоугольник» (tikz.rectangle · хоткей R)', 'implemented', 'rust-main', 'Жест по двум углам, 4 угловые ручки, скругления'],
  ['N1-04', 'studio-fe', 'FE', 'Примитив N1 «Окружность» (tikz.circle · хоткей C)', 'implemented', 'rust-main', 'Центр и строго положительный радиус с защитой > 0'],
  ['N1-05', 'studio-fe', 'FE', 'Примитив N1 «Узел текста/формулы» (tikz.node · хоткей N)', 'implemented', 'rust-main', 'Режимы text/math, быстрый редактор двойным кликом'],
  ['N1-06', 'studio-fe', 'FE', 'Примитив N1 «Кубическая кривая Безье» (tikz.bezier-cubic · хоткей K)', 'implemented', 'rust-main', 'Два рычага касательных control1 и control2'],

  // P01..P80
  ['P01', 'studio-fe', 'FE', 'Интерактивные узловые ручки изменения размеров и касательных Безье на холсте', 'implemented', 'rust-proposal', 'ergonomicsBundle.ts + CanvasStage.tsx'],
  ['P02', 'studio-fe', 'FE', 'Умные направляющие выравнивания (Smart Snap Guides) к центрам и краям фигур', 'implemented', 'rust-proposal', 'computeSmartSnap в ergonomicsBundle.ts'],
  ['P03', 'studio-fe', 'FE', 'Рамочное мультивыделение (Marquee Lasso) и пакетное выравнивание/распределение 8 режимов', 'implemented', 'rust-proposal', 'alignOwnedPrimitivesInSource + рельс холста'],
  ['P04', 'studio-fe', 'FE', 'Плавное панорамирование холста (Пробел+мышь / средняя кнопка) и масштабирование 50%–250%', 'implemented', 'rust-proposal', 'CanvasStage.tsx'],
  ['P05', 'studio-fe', 'FE', 'Сантиметровые линейки с отрицательными квадрантами и измеритель «Линейка-транспортир» (Δx, Δy, L, ∠)', 'implemented', 'rust-proposal', 'Инструмент рулетки и оси координат в CanvasStage.tsx'],
  ['P06', 'studio-fe', 'FE', 'Управление порядком наложения Z-Order (на передний/задний план) внутри tikzpicture', 'implemented', 'rust-proposal', 'reorderOwnedPrimitiveInSource'],
  ['P07', 'studio-fe', 'FE', 'Визуальные стили примитивов (толщина штриха, пунктир, цвет контура и заливки, скругление углов)', 'implemented', 'rust-proposal', 'Инспектор стилей + валидация в tikzEngine.ts'],
  ['P08', 'studio-fe', 'FE', 'Якоря позиционирования узлов (above/below/left/right), быстрые матсимволы и inline-правка по двойному клику', 'implemented', 'rust-proposal', 'CanvasStage.tsx + InspectorAndHelpPane.tsx'],
  ['P09', 'studio-fe', 'FE', 'Умные логические коннекторы между именованными узлами (from_node → to_node)', 'implemented', 'rust-proposal', 'resolveSmartConnectorEndpoints'],
  ['P10', 'studio-fe', 'FE', 'Определение диапазона преамбулы и сворачивание шапки документа (Code Folding)', 'implemented', 'rust-proposal', 'detectPreambleFoldRange + двухоконный редактор'],
  ['P11', 'studio-fe', 'FE', 'Контекстное автодополнение команд LaTeX/TikZ и пользовательских макросов \\newcommand (Ctrl+Space)', 'implemented', 'rust-proposal', 'getTexAutocompleteSuggestions в TexSourceEditor.tsx'],
  ['P12', 'studio-fe', 'FE', 'Двустороннее принятие чистого кода TikZ под управление холста (Adopt → n1) и отвязка (Detach)', 'implemented', 'rust-proposal', 'detectAdoptableTikzLines / adoptRawTikzLineIntoN1'],
  ['P13', 'studio-fe', 'FE', 'Построчный структурный предпросмотр изменений (Diff) и шкала истории ревизий', 'implemented', 'rust-proposal', 'RevisionHistoryDiffModal'],
  ['P14', 'studio-fe', 'FE', 'Режим полупрозрачной кальки (Onion-Skin) поверх эскиза для сверки геометрии', 'implemented', 'rust-proposal', 'Оверлей кальки в CanvasStage.tsx'],
  ['P15', 'studio-fe', 'FE', 'Опциональная автоматическая пересборка на паузе ввода (Live Auto-Build 900 мс)', 'implemented', 'rust-main', 'Дебаунс 900 мс в App.tsx вызывает нативный IPC `tz_render_pdf_underlay` (Tauri v2)'],
  ['P16', 'studio-fe', 'FE', 'Мастер чистого публикационного экспорта (чистый .tex для Overleaf без % tikzarium:n1:, SVG, PNG DPI)', 'implemented', 'rust-proposal', 'PublicationExportModal + stripOwnershipMarkersForExport'],
  ['P17', 'studio-fe', 'FE', 'Исправление типовых ошибок XeLaTeX в 1 клик (Quick Fix: arrows.meta, fontspec, пропущенная ; и незакрытый $)', 'implemented', 'rust-proposal', 'applyDiagnosticQuickFix + studioControlApi editor.quickfix'],
  ['P18', 'studio-fe', 'FE', 'Мониторинг внешних изменений файла на диске с выбором «Принять с диска / Оставить буфер»', 'implemented', 'rust-main', 'Нативный `notify::RecommendedWatcher` в `src-tauri/src/commands/` + событие IPC `external-file-change` + баннер конфликта'],
  ['P19', 'studio-fe', 'FE', 'Импорт таблиц CSV/TSV и Drag-and-Drop файлов (.tex, .csv → PGFPlots, .png → подложка кальки)', 'implemented', 'rust-proposal', 'convertCsvToPgfplotsDocument + обработчик Drag-and-Drop окна'],
  ['P20', 'studio-fe', 'FE', 'Персистентное хранилище настроек рабочей среды, недавних файлов и личной полки заготовок (Snippets)', 'implemented', 'rust-proposal', 'loadEframeStorage / saveEframeStorage + WorkspaceSnippetsAndOsModal'],
  ['P21', 'studio-fe', 'FE', 'Машиностроительные размерные выноски ГОСТ |<->| и обозначения плоских углов ∠α', 'implemented', 'rust-proposal', 'scientificCadBundle.ts + рендеринг выносок на холсте'],
  ['P22', 'studio-fe', 'FE', 'Геометрические преобразования выделенных объектов: поворот на угол, зеркало X/Y и масштабирование', 'implemented', 'rust-proposal', 'rotate / mirror / scaleOwnedPrimitivesInSource'],
  ['P23', 'studio-fe', 'FE', 'Генератор параметрических линейных и круговых массивов \\foreach', 'implemented', 'rust-proposal', 'generateForeachArrayInSource'],
  ['P24', 'studio-fe', 'FE', 'Конвертер полярных (θ:r) и относительных (++dx,dy) координат TikZ', 'implemented', 'rust-proposal', 'scientificCadBundle.ts'],
  ['P25', 'studio-fe', 'FE', 'Библиотека параметрических научных штампов (линзы, зеркала, резисторы, пружины, заделки)', 'implemented', 'rust-proposal', 'insertScientificStampIntoSource'],
  ['P26', 'studio-fe', 'FE', 'Ортогональная трассировка соединителей (прямая --, Г-образные манхэттенские трассы |- и -|)', 'implemented', 'rust-proposal', 'Ключ path_mode в Инспекторе и CanvasStage'],
  ['P27', 'studio-fe', 'FE', 'Визуальный конструктор параметров осей PGFPlots \\begin{axis} (подписи, сетка, легенда, шкалы)', 'implemented', 'rust-proposal', 'upsertPgfplotsAxisInSource'],
  ['P28', 'studio-fe', 'FE', 'Калибр ширины колонки научного журнала (Nature 89 мм,APS 86 мм, IEEE, ГОСТ 170 мм) и контроль кегля', 'implemented', 'rust-proposal', 'JOURNAL_COLUMN_GAUGES + вертикальная граница на холсте'],
  ['P29', 'studio-fe', 'FE', 'Дальтоник-безопасная научная палитра Okabe–Ito (\\definecolor) и экранная цветопроба Ч/Б печати / дейтеранопии', 'implemented', 'rust-proposal', 'ensureDefineColorInPreamble + фильтры цветопробы холста'],
  ['P30', 'studio-fe', 'FE', 'Двусторонний переход кликом с листа PDF на строку исходного кода .tex (резолвер SyncTeX)', 'partial', 'rust-proposal', 'Алгоритм сопоставления координат работает в стенде; вызов бинарного synctex — в Rust чертеже'],
  ['P31', 'studio-fe', 'FE', 'Единый стилевой паспорт серии иллюстраций статьи (shared_style.tikz)', 'implemented', 'rust-proposal', 'injectSharedStyleIntoDocument'],
  ['P32', 'studio-fe', 'FE', 'Компоновщик многопанельных рисунков рукописи с подписями (а), (б), (в) (subfigure)', 'implemented', 'rust-proposal', 'ArticleProjectModal + scientificCadBundle.ts'],
  ['P33', 'studio-fe', 'FE', 'Пакетный аудитор и профилировщик комплекта фигур проекта статьи', 'implemented', 'rust-proposal', 'scientificCadBundle.ts'],
  ['P34', 'studio-fe', 'FE', 'Контекстное меню правой кнопки мыши на холсте и примитивах с учётом активной цветовой темы', 'implemented', 'rust-proposal', 'CanvasStage.tsx (семантические токены всех 4 тем)'],
  ['P35', 'studio-fe', 'FE', 'Прямая вставка табличных колонок из буфера Excel / LibreOffice Calc (TSV) в кривую или \\addplot', 'implemented', 'rust-proposal', 'parseClipboardTableToSource'],
  ['P36', 'studio-fe', 'FE', 'Многовершинные ломаные и замкнутые полигоны (-- cycle: призмы, клинья, апертуры)', 'implemented', 'rust-proposal', 'insertPolygonContourIntoSource + инструмент Полигон на рельсе'],
  ['P37', 'studio-fe', 'FE', 'Геометрический решатель точных пересечений (∩) и перпендикуляров (⊥) с маркером прямого угла', 'implemented', 'rust-proposal', 'constructIntersectionOrPerpendicularInSource'],
  ['P38', 'studio-fe', 'FE', 'Векторные штриховки сечений по ГОСТ 2.306 (металл 45°, керамика крест, грунт/стекло)', 'implemented', 'rust-proposal', 'SVG pattern на холсте + генерация patterns в TikZ'],
  ['P39', 'studio-fe', 'FE', 'Декорации путей: фигурные скобки brace, фотонные волны snake, пружины zigzag и индуктивности coil', 'implemented', 'rust-proposal', 'PATH_DECORATION_SPECS + рендеринг на холсте'],
  ['P40', 'studio-fe', 'FE', 'Менеджер параметрических переменных преамбулы \\pgfmathsetmacro с живыми ползунками', 'implemented', 'rust-proposal', 'upsertPgfMathMacroInSource в AdvancedCadAndLayersModal'],
  ['P41', 'studio-fe', 'FE', 'Прямой скруббер числовых литералов с единицами в исходнике .tex (Alt+колесо / кнопки ±шаг)', 'implemented', 'rust-proposal', 'scrubNumericTokenAtCaret в TexSourceEditor.tsx'],
  ['P42', 'studio-fe', 'FE', 'Конструктор физических величин и прямых единиц СИ (ГОСТ 8.417 / пакет siunitx) + линтер курсивных единиц', 'implemented', 'rust-proposal', 'advancedCadBundle.ts + диагностика в tikzEngine.ts'],
  ['P43', 'studio-fe', 'FE', 'Оцифровщик растровых сканов графиков и осциллограмм по 2 реперным точкам осей', 'implemented', 'rust-proposal', 'mapCanvasPointsToPhysical + insertDigitizedCurveIntoSource'],
  ['P44', 'studio-fe', 'FE', 'Аналитический плоттер функций F(x) (Гаусс, Лоренц, sinc, затухание) с защитой от Dimension too large', 'implemented', 'rust-proposal', 'insertAnalyticalPlotIntoSource'],
  ['P45', 'studio-fe', 'FE', 'Генератор векторных полей и фазовых портретов (стрелочная сетка quiver E, B, v)', 'implemented', 'rust-proposal', 'insertVectorFieldIntoSource'],
  ['P46', 'studio-fe', 'FE', 'Диспетчер слоёв \\begin{scope} (bg, main, annotations) с блокировкой Lock и скрытием Hide на холсте', 'implemented', 'rust-proposal', 'hiddenLayers / lockedLayers в App и CanvasStage'],
  ['P47', 'studio-fe', 'FE', 'Пошаговый инспектор кадров презентаций Beamer (\\onslide<n->) прямо на холсте', 'implemented', 'rust-proposal', 'activeBeamerSlide + пошаговая фильтрация на холсте'],
  ['P48', 'studio-fe', 'FE', 'Генератор обёртки \\begin{figure}[htbp] с \\caption и \\label для рукописей IEEE / REVTeX / ГОСТ', 'implemented', 'rust-proposal', 'PublicationExportModal'],
  ['P49', 'studio-fe', 'FE', 'Перетаскиваемые мышью вертикальные сплиттеры 3 панелей студии (24-колоночная сетка) с автосохранением', 'implemented', 'rust-proposal', 'clampSplitterColumns + splitterDragRef в App.tsx'],
  ['P50', 'studio-fe', 'BLUEPRINT', 'Архивный донор eframe/egui = 0.33.3 (заморожен 17.11.2026 в archive/egui-cp09-20261117)', 'proposal', 'rust-proposal', 'UI-карточка EguiNativeBlueprintView удалена в цикле чистки 2026-12-21; код донора сохранён в crates/tikzarium-app'],
  ['P51', 'studio-fe', 'FE', 'Пресеты квантовых цепей и пропагаторов Фейнмана (КЭД / КХД)', 'implemented', 'rust-proposal', 'scientificNotationsAndAuditBundle.ts'],
  ['P52', 'studio-fe', 'FE', 'Энергетические диаграммы уровней Яблонского и органические циклы', 'implemented', 'rust-proposal', 'scientificNotationsAndAuditBundle.ts'],
  ['P53', 'studio-fe', 'FE', 'Контуры теории автоматического управления (ТАУ) и звенья ЦОС z⁻¹', 'implemented', 'rust-proposal', 'scientificNotationsAndAuditBundle.ts'],
  ['P54', 'studio-fe', 'FE', '3D-аксонометрический и сферический проектор базиса (ГОСТ 2.317 / tikz-3dplot → n1)', 'implemented', 'rust-proposal', 'project3dPointTo2dCm + insert3dProjectedSceneIntoSource'],
  ['P55', 'studio-fe', 'FE', 'Нотации конечных автоматов и коммутативных квадратов', 'implemented', 'rust-proposal', 'scientificNotationsAndAuditBundle.ts'],
  ['P56', 'studio-fe', 'FE', 'САПР-решатель касательных скруглений углов (Fillet R) и плоских фасок (Chamfer) между двумя отрезками', 'implemented', 'rust-proposal', 'constructFilletOrChamferInSource'],
  ['P57', 'studio-fe', 'FE', 'Заливка площади между двумя кривыми и доверительного коридора ±σ на фоновом слое', 'implemented', 'rust-proposal', 'insertFillBetweenCurvesIntoSource'],
  ['P58', 'studio-fe', 'FE', 'Интерактивный выносной элемент-лупа увеличенного узла (\\usetikzlibrary{spy} / ГОСТ 2.305)', 'implemented', 'rust-proposal', 'insertSpyMagnifierInsetIntoSource'],
  ['P59', 'studio-fe', 'FE', 'Патентные и конструкторские позиционные выноски-полки (1, 2, 3… по ГОСТ 2.316) со сборкой экспликации', 'implemented', 'rust-proposal', 'insertPositionalLeaderShelfIntoSource'],
  ['P60', 'studio-fe', 'FE', 'Радиальное кольцевое Pie-меню из 8 секторов на холсте без inline-стилей', 'implemented', 'rust-proposal', 'Геометрия кольцевых секторов в CanvasStage.tsx'],
  ['P61', 'studio-fe', 'FE', 'Инструмент «Пипетка стиля» (Style Passport): копирование и пакетное применение оформления между фигурами', 'implemented', 'rust-proposal', 'extractStylePassport / applyStylePassportToPrimitivesInSource'],
  ['P62', 'studio-fe', 'FE', 'Табличный реестр всех объектов сцены (Spreadsheet Outliner) с пакетной правкой координат и слоёв', 'implemented', 'rust-proposal', 'applySpreadsheetCellEditInSource'],
  ['P63', 'studio-fe', 'FE', 'Живой типографический шейпер формул на холсте (индексы SVG <tspan>, греческий алфавит, прямые единицы СИ)', 'implemented', 'rust-proposal', 'shapeMathLabelRuns в CanvasStage.tsx'],
  ['P64', 'studio-fe', 'FE', 'Геометрический и визуальный пре-принт линтер (коллизии подписей BBox, вылет за колонку, кириллические омоглифы в $...$)', 'implemented', 'rust-proposal', 'runVisualPreSubmissionAudit + автоисправление омоглифов'],
  ['P65', 'studio-fe', 'FE', 'Портативный JSON-пакет полной рабочей сессии .tikzproj для переноса между Linux и Windows 10', 'implemented', 'rust-proposal', 'serializeTikzprojSession / parseTikzprojSession'],
  ['P66', 'studio-fe', 'FE', 'AST-безопасный автоформатер кода TikZ/LaTeX с защитой % tikzarium:n1:, verbatim и CRLF', 'implemented', 'rust-pr-190', 'formatTikzDocumentSource + editor.format в Control API'],
  ['P67', 'studio-fe', 'FE', 'Пакетный конвертер единиц измерения и нормализатор координат документа (cm ↔ mm ↔ pt)', 'implemented', 'rust-proposal', 'convertDocumentUnitsInSource'],
  ['P68', 'studio-fe', 'FE', 'DRY-экстрактор повторяющихся визуальных опций в именованный стиль \\tikzset преамбулы', 'implemented', 'rust-proposal', 'extractRepeatedStyleToTikzset'],
  ['P69', 'studio-fe', 'FE', 'Органайзер преамбулы и безопасный детектор/очиститель неиспользуемых библиотек \\usetikzlibrary', 'implemented', 'rust-pr-190', 'cleanPreambleAndUnusedLibraries + preamble.clean_unused'],
  ['P70', 'studio-fe', 'FE', 'Защищённый пакетный Поиск и Замена с охраной служебных маркеров % tikzarium:n1:', 'implemented', 'rust-proposal', 'replaceAllSafeForN1 в formatterRefactorAndCadBundle.ts'],
  ['P71', 'studio-fe', 'FE', 'Подсветка парных скобок {} [] () и окружений \\begin…\\end под курсором с учётом комментариев и \\%', 'implemented', 'rust-proposal', 'findMatchingDelimiterOrEnvPair в TexSourceEditor.tsx'],
  ['P72', 'studio-fe', 'FE', 'Структурное оглавление документа .tex (Document Outline) с быстрым переходом к секциям и блокам', 'implemented', 'rust-pr-190', 'buildTexDocumentOutline + editor.outline'],
  ['P73', 'studio-fe', 'FE', 'Многострочные операции IDE в редакторе: переключение комментария Ctrl+/, сдвиг строк Alt+↑/↓ и выравнивание по &', 'implemented', 'rust-proposal', 'formatterRefactorAndCadBundle.ts + TexSourceEditor.tsx'],
  ['P74', 'studio-fe', 'FE', 'Параллельный отступ контура (эквидистанта Offset ±Δd см) для отрезков, прямоугольников, окружностей и полигонов', 'implemented', 'rust-pr-190', 'insertParallelOffsetContourIntoSource'],
  ['P75', 'studio-fe', 'FE', 'Гладкий интерполяционный сплайн Catmull–Rom → цепочка кубических кривых Безье C¹', 'implemented', 'rust-pr-190', 'insertCatmullRomSplineIntoSource'],
  ['P76', 'studio-fe', 'FE', 'Инструмент подрезки луча «Ножницы» (Trim) и дотягивания отрезка до секущей границы (Extend)', 'implemented', 'rust-proposal', 'trimOrExtendSegmentToBoundaryInSource'],
  ['P77', 'studio-fe', 'FE', 'Генератор гребёнки штриховки заделки, опоры и оптического зеркала по ГОСТ вдоль произвольного отрезка', 'implemented', 'rust-pr-190', 'insertGostSupportCombHatchIntoSource'],
  ['P78', 'studio-fe', 'FE', 'Векторный импортёр внешнего SVG (<line>, <rect>, <circle>, <polygon>, <path>) в примитивы n1 с инверсией оси Y', 'implemented', 'rust-proposal', 'importExternalSvgIntoSource'],
  ['P79', 'studio-fe', 'FE', 'Генератор академических таблиц booktabs + колонок siunitx S из CSV/TSV с выравниванием разделителей &', 'implemented', 'rust-pr-190', 'buildBooktabsTableLatex + workshop.booktabs_table'],
  ['P80', 'studio-fe', 'FE', 'Сборщик автономного однофайлового архива публикации с \\begin{filecontents*} для журналов и arXiv', 'implemented', 'rust-proposal', 'buildSingleFileBundleTex'],

  // E01..E08 Workspace Ergonomics
  ['E01', 'studio-fe', 'FE', 'Побайтово-точный двухоконный сплиттер .tex: Окно 1 «Преамбула» ↕ Окно 2 «Код рисунка»', 'implemented', 'rust-pr-190', 'splitTexDocumentIntoPreambleAndBody с сохранением LF/CRLF'],
  ['E02', 'studio-fe', 'FE', 'Единый поисковый хаб «Мастерские» (Ctrl+Shift+T) вместо россыпи модальных кнопок в тулбаре', 'implemented', 'rust-proposal', 'StudioWorkshopsHubModal.tsx'],
  ['E03', 'studio-fe', 'FE', 'Компактный вертикальный левый рельс CAD-инструментов шириной 38 px на холсте', 'implemented', 'rust-proposal', 'CanvasStage.tsx'],
  ['E04', 'studio-fe', 'FE', 'Однорядная шапка холста с поповером сетки/калибров/цветопробы без перегрузки высоты', 'implemented', 'rust-proposal', 'CanvasStage.tsx'],
  ['E05', 'studio-fe', 'FE', 'Чистые заголовки двух окон редактора со сквозной физической нумерацией строк 1…K и K+1…N', 'implemented', 'rust-proposal', 'TexSourceEditor.tsx'],
  ['E06', 'studio-fe', 'FE', 'Быстрые пресеты высоты окна преамбулы (Свёрнуто / Компакт / Баланс / Широко) + хоткей Alt+P', 'implemented', 'rust-pr-190', 'PreambleSplitterPresetId + preamble.toggle_collapse'],
  ['E07', 'studio-fe', 'FE', 'Ролевые профили рабочего места («Инженер 50/50», «Чертёж САПР», «Код + Преамбула», «Ноутбук 13″»)', 'implemented', 'rust-proposal', 'WORKSPACE_ROLE_PROFILES в тулбаре студии'],
  ['E08', 'studio-fe', 'FE', 'До 4 закрепляемых пользователем слотов избранных мастерских (★) на главной панели', 'implemented', 'rust-proposal', 'loadPinnedWorkshopIds / savePinnedWorkshopIds'],

  // F01..F16 Engineering Stages 2–4
  ['F01', 'studio-fe', 'FE', 'Срединные ручки рёбер полигона для вставки/удаления вершин в 1 клик и переключения -- cycle', 'implemented', 'rust-proposal', 'insertPolyVertexAtEdgeInSource / togglePolyClosedInSource'],
  ['F02', 'studio-fe', 'FE', 'Аналитическое построение круговой дуги по 3 точкам и повёрнутого эллипса в живых примитивах n1', 'implemented', 'rust-proposal', 'insertThreePointArcIntoSource / insertParametricEllipseIntoSource'],
  ['F03', 'studio-fe', 'FE', 'Топологическое автообновление координат связанных стрелок при перетаскивании узлов на холсте', 'implemented', 'rust-proposal', 'rerouteBoundConnectorsInSource'],
  ['F04', 'studio-fe', 'FE', 'Локальная группировка и разгруппировка примитивов на холсте (Ctrl+G / Ctrl+Shift+G)', 'implemented', 'rust-proposal', 'groupPrimitivesInSource / ungroupPrimitivesInSource'],
  ['F05', 'studio-fe', 'FE', 'Полярная (r–θ) и изометрическая (30°/60°) сетки холста с математической привязкой курсора', 'implemented', 'rust-proposal', 'snapPointToActiveGridMode + рендерер сеток CanvasStage'],
  ['F06', 'studio-fe', 'FE', 'Инженерные метрики выделенного контура (длина, периметр, площадь Гаусса, центроид с постановкой маркера)', 'implemented', 'rust-proposal', 'computeSelectionGeometryMetrics + insertCentroidMarkerIntoSource'],
  ['F07', 'studio-fe', 'FE', 'Живой мост пользовательских стилей \\tikzset между окном Преамбулы и селектором Инспектора', 'implemented', 'rust-proposal', 'extractTikzsetStylesFromPreamble + upsertTikzsetStyleInPreamble'],
  ['F08', 'studio-fe', 'FE', 'Детектор повторяющихся размеров («магических чисел») с выносом в константу \\pgfmathsetmacro преамбулы', 'implemented', 'rust-proposal', 'detectMagicNumberCandidates + parameterizeMagicNumberIntoMacro'],
  ['F09', 'studio-fe', 'FE', 'Калибровка масштаба всего чертежа по эталонному расстоянию между 2 точками', 'implemented', 'rust-proposal', 'calibrateSceneScaleByTwoPoints'],
  ['F10', 'studio-fe', 'FE', '2D булевы операции над контурами (∪, \\, ∩, ⊕) и аналитические общие касательные к окружностям', 'implemented', 'rust-proposal', 'booleanCombineTwoPrimitivesInSource + constructCircleTangentsInSource'],
  ['F11', 'studio-fe', 'FE', 'Визуальный Diff фигур на холсте и выборочный возврат одной конкретной фигуры из прошлой ревизии', 'implemented', 'rust-proposal', 'computeVisualPrimitiveDiff + revertSinglePrimitiveFromRevision'],
  ['F12', 'studio-fe', 'FE', 'Конструктор принципиальных электросхем ГОСТ ЕСКД и ANSI на сгруппированных живых примитивах n1', 'implemented', 'rust-proposal', 'insertElectricalCircuitComponentInSource'],
  ['F13', 'studio-fe', 'FE', 'Геометрическая оптика: параксиальная трассировка хода 3 главных лучей через тонкую линзу', 'implemented', 'rust-proposal', 'insertThinLensRayTraceInSource'],
  ['F14', 'studio-fe', 'FE', 'Строительная механика: расчётная схема балки с автоматическим построением эпюр Q(x) и M(x)', 'implemented', 'rust-proposal', 'insertBeamWithShearAndMomentDiagramsInSource'],
  ['F15', 'studio-fe', 'FE', 'Автоукладка блок-схем алгоритмов по ГОСТ 19.701 и научных диаграмм Ганта в n1', 'implemented', 'rust-proposal', 'insertGostFlowchartInSource / insertScientificGanttInSource'],
  ['F16', 'studio-fe', 'FE', 'Регрессия МНК (линейная/квадратичная/экспоненциальная + R² + коридор ±σ) и BoxPlot / Гистограмма', 'implemented', 'rust-proposal', 'insertOlsRegressionPlotInSource / insertStatisticalBoxOrHistInSource'],

  // EXT-01..EXT-12, Atomic Passport, PDF Manuals, Control API v2, GitHub OAuth & Ergonomics
  ['EXT-01', 'studio-fe', 'FE', 'Мастерская пакета PGFPlots 1.18 (2D, error bars, fillbetween, groupplots 2×2, polar, 3D surf)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts + extension.insert'],
  ['EXT-02', 'studio-fe', 'FE', 'Мастерская пакета CircuiTikZ (ОУ, RLC, мост Уитстона, ключ MOSFET в стандартах ГОСТ и ANSI)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-03', 'studio-fe', 'FE', 'Мастерская пакета tikz-cd (коммутативные квадраты, Pullback, точные последовательности, сопряжённые функторы)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-04', 'studio-fe', 'FE', 'Мастерская пакетов chemfig + mhchem (ароматика, пептидная связь, каталитический цикл)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-05', 'studio-fe', 'FE', 'Мастерская пакета tikz-3dplot (сферические оси Эйлера и квантовая сфера Блоха)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-06', 'studio-fe', 'FE', 'Мастерская пакета forest (компактные деревья AST, таксономии и разветвления с forked edges)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-07', 'studio-fe', 'FE', 'Мастерская пакета pgfgantt (календарные графики НИОКР, вехи и зависимости)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-08', 'studio-fe', 'FE', 'Мастерская пакетов quantikz + tikz-feynman (пара состояние Белла, телепортация, КЭД вершина под XeLaTeX)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-09', 'studio-fe', 'FE', 'Мастерская пакетов tkz-euclide + tikz-network (описанная окружность, ортоцентр, взвешенный граф)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-10', 'studio-fe', 'FE', 'Мастерская пакета tikz-timing (тайминги цифровых шин SPI, I²C и AXI-Stream)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-11', 'studio-fe', 'FE', 'Мастерская пакетов tikz-optics + stanli (интерферометр Майкельсона и балка со стержневыми опорами)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['EXT-12', 'studio-fe', 'FE', 'Мастерская штатных библиотек ядра PGF (automata ДКА, сети Петри, конвейеры chains, фракталы Коха)', 'implemented', 'rust-pr-190', 'tikzExtensionsSuite.ts'],
  ['AP-01', 'studio-fe', 'FE', 'Паспорт пакетов атомарного рисунка в шапке окна Преамбулы (класс документа, подключённые пакеты и библиотеки)', 'implemented', 'rust-pr-190', 'atomicFigureProfile.ts + TexSourceEditor.tsx'],
  ['AP-02', 'studio-fe', 'FE', 'Защита от отключения используемой примитивами библиотеки и удаление лишних деклараций в 1 клик', 'implemented', 'rust-pr-190', 'toggleTikzLibraryInPreamble с подсчётом зависимых объектов'],
  ['AP-03', 'studio-fe', 'FE', 'Шесть профилей специализации преамбулы атомарного рисунка (standalone, кириллица, оптика, графики, субфигура, Beamer)', 'implemented', 'rust-pr-190', 'ATOMIC_FIGURE_PROFILES'],
  ['AP-04', 'studio-fe', 'FE', 'Автораспознавание активных пакетов расширений в чистом TeX с прямым переходом из Инспектора в Мастерскую и PDF', 'implemented', 'rust-proposal', 'detectActiveExtensionsInSource + карточка активных расширений в Инспекторе'],
  ['PDF-01', 'studio-fe', 'FE', 'Реестр 12 оригинальных PDF-мануалов TeX Live и 44 прямых точек [page, section, namedDest, bboxNorm]', 'implemented', 'rust-pr-190', 'pdfManualAnchors.ts + manual_anchors.index.json'],
  ['PDF-02', 'studio-fe', 'FE', 'Окно просмотра прямой точки оригинального PDF-мануала с подсветкой области определения и 1-клик вставкой примера', 'implemented', 'rust-main', 'Нативный `tz_render_manual_page` (kpsewhich + pdftoppm) с резервной карточкой без PDF'],
  ['PDF-03', 'studio-fe', 'FE', 'Мгновенный вызов прямой точки PDF-руководства из позиции курсора в коде .tex по Shift+F1', 'implemented', 'rust-pr-190', 'TexSourceEditor.tsx + нижняя строка сигнатуры под курсором'],
  ['PDF-04', 'studio-fe', 'FE', 'Прямые ссылки из диагностики ошибок XeLaTeX и карточки F1 на страницу оригинального PDF-руководства', 'implemented', 'rust-pr-190', 'resolveManualAnchorForDiagnosticCode + InspectorAndHelpPane.tsx'],
  ['PDF-05', 'studio-fe', 'FE', 'Офлайн-скрипты сборки индекса kpsewhich + PyMuPDF (01_discover_texlive_manuals.sh, 02_extract_pdf_anchors.py)', 'implemented', 'rust-pr-190', 'Генерация и скачивание готовых артефактов индексации без коммита самих PDF'],
  ['API-V1', 'studio-fe', 'FE', 'Полная обратная совместимость со всеми 26 операциями и прямоугольниками виджетов tikzarium-qa-control v1', 'implemented', 'rust-main', 'Проверено контрактами studioControlApi.test.ts'],
  ['API-V2', 'studio-fe', 'FE', 'Расширенный JSONL-движок tikzarium-qa-control v2 (64 операции: 26 v1 + 38 новых v2, включая package_canvas.* и insights.inspect)', 'implemented', 'rust-pr-190', 'studioControlApi.ts + живая JSONL-консоль во вкладке 3 окна PDF-мануала'],
  ['ARCH-API-01', 'studio-fe', 'REQ', 'Инвариант ТЗ §2.13: 100% паритет UI ↔ API для тестов и ИИ-агентов с минимизацией GUI E2E (StudioControlEngine JSONL + tikzarium-core/IPC + tikzarium-cli)', 'partial', 'rust-develop', 'Волны D+E+TS-0…TS-8: tikzarium-cli control (1 MiB JSONL, +tikz.cst/style/layer/math/calc/path/plot/node/geom/matrix/graph/pkg.scan); StudioControlEngine / studioMultiDomainOps расширены операциями TS-1…TS-7 (clean.*, style.*, scope.*, layer.*, math.*, tikzmath.*, calc.*, coord.*, foreach.*, path.*, arrow_meta.*, decoration.*, pattern_meta.*, spy.*, node.*, geom.*, matrix.*, chain.*, tree.*, graph.*, pkg.*); Tauri IPC — 24 #[tauri::command] (+tz_parse_tikz_cst, +tz_plan_tikz_constraint_patch); остались домены Ф4–Ф9'],
  ['GH-03', 'studio-fe', 'FE', 'Генератор автономного shell-скрипта создания ветки и локального прогона cargo test --workspace', 'implemented', 'rust-proposal', 'buildSelfContainedGitSyncShellScript (серверные маршруты GitHub OAuth/PR удалены в пользу offline-first)'],
  ['ERG-01', 'studio-fe', 'FE', 'Трёхзонная верхняя шапка и разгруженная однорядная рабочая панель под ноутбуки 1280–1440px', 'implemented', 'rust-proposal', 'App.tsx (экономия ~130px горизонтальной ширины)'],
  ['ERG-02', 'studio-fe', 'FE', 'Полное устранение жёстко зашитого тёмного хрома в модальном окне PDF-мануала и ПКМ-меню холста на светлых темах', 'implemented', 'rust-proposal', 'Семантические CSS-переменные var(--tz-*) во всех 4 темах'],
  ['ERG-03', 'studio-fe', 'FE', 'Закрытие окна PDF-мануала по клавише Esc и клику по подложке + хоткей Alt+P сворачивания преамбулы', 'implemented', 'rust-proposal', 'PdfManualAnchorModal.tsx + TexSourceEditor.tsx'],
  ['ERG-04', 'studio-fe', 'FE', 'Контрастные кольца фокуса :focus-visible во всех 4 темах и уважение системной настройки prefers-reduced-motion', 'implemented', 'rust-proposal', 'src/index.css'],
  ['ERG-05', 'studio-fe', 'FE', 'Чистая научная типографика tabular-nums без декоративных кружков-индикаторов, боковых полос и лишних рамок-бейджей', 'implemented', 'rust-proposal', 'Приведено к инженерному стандарту во всех основных панелях'],
  ['PKG-01', 'studio-fe', 'FE', 'Палитра прямого рисования на холсте объектами и механиками 7 семейств пакетов (20 инструментов без модальных окон)', 'implemented', 'rust-proposal', 'PACKAGE_CANVAS_TOOLS в packageCanvasSemantics.ts + CanvasStage.tsx'],
  ['PKG-02', 'studio-fe', 'FE', 'Позиционный парсер и мутатор чистого идиоматического TikZ без комментариев % tikzarium:n1:', 'implemented', 'rust-proposal', 'parseScenePackageObjects + SourcePatch (MOD-04, MOD-06)'],
  ['PKG-03', 'studio-fe', 'FE', 'Двустороннее рисование и правка осей PGFPlots \\begin{axis} и серий \\addplot прямо на холсте и в Инспекторе', 'implemented', 'rust-proposal', 'pkg:pgfplots-axis + pkg:pgfplots-curve + карточка Инспектора (MOD-07)'],
  ['PKG-04', 'studio-fe', 'FE', 'Интерактивное рисование и семантическая правка двухполюсников CircuiTikZ (R, C, L, V, Do, ground) на холсте', 'implemented', 'rust-proposal', 'pkg:circuit-* + автоподключение \\usepackage[european]{circuitikz}'],
  ['PKG-05', 'studio-fe', 'FE', 'Интерактивные состояния \\node[state,initial,accepting] и дуги переходов конечных автоматов automata на холсте', 'implemented', 'rust-proposal', 'pkg:automata-state + pkg:automata-edge + правка флагов в Инспекторе'],
  ['PKG-06', 'studio-fe', 'FE', 'Прямые инструменты оптики, теоретической физики (coil, snake), опор ГОСТ и колец chemfig на холсте', 'implemented', 'rust-proposal', 'pkg:optics-lens, pkg:physics-*, pkg:mechanics-support, pkg:chemfig-ring'],
  ['PKG-07', 'studio-fe', 'FE', 'Иерархическое «Дерево фигуры» (Figure Explorer) и статический аудитор таблиц .dat/.csv (SC-DATA) в Инспекторе', 'implemented', 'rust-proposal', 'buildFigureStructureTree + inspectDataFileDependencies в InspectorAndHelpPane.tsx'],
  ['PDF-U01', 'studio-fe', 'FE', 'Нативный конвейер `tz_render_pdf_underlay`: реальный PDF + калиброванный PNG 144 DPI (XeLaTeX / LuaLaTeX)', 'implemented', 'rust-main', 'src-tauri/src/commands/ + tikzarium-core::build (без HTTP-сервера и Ghostscript fallback)'],
  ['PDF-U02', 'studio-fe', 'FE', 'Живая PDF-калька 1:1 под сеткой холста с плавным ползунком прозрачности 0–100% (как в Photoshop) и скачиванием .pdf', 'implemented', 'rust-proposal', 'canvas-tracing-opacity-slider + canvas-real-pdf-underlay в CanvasStage.tsx'],
  ['DOC-INS', 'studio-fe', 'FE', 'Инженерный документ архитектурных инсайтов, выбора стека egui vs Tauri и волн реализации (docs/INSIGHTS_AND_PLANS_RU.md)', 'implemented', 'rust-pr-190', 'insightsAndPlans.ts + вкладка «Инсайты и План» в Реестре требований'],
  ['ERG-06', 'studio-fe', 'FE', 'Плавный ползунок непрозрачности 0–100% в стиле Photoshop для 4 композитных слоёв (Чертёж, Калька PDF 1:1, Калька-скан PNG, Сетка)', 'implemented', 'rust-proposal', 'photoshop-layer-opacity-bar в InspectorAndHelpPane.tsx + верхний ползунок Калька в CanvasStage.tsx'],
  ['ERG-07', 'studio-fe', 'FE', 'Скрытие LaTeX-шапки (преамбулы) из постоянного просмотра в отдельную вкладку «Шапка» — 100% высоты отдано коду чертежа', 'implemented', 'rust-proposal', '3 вкладки редактора «Чертёж | Шапка (N) | Весь .tex» в TexSourceEditor.tsx с сохранением сквозной нумерации строк'],
  ['ERG-08', 'studio-fe', 'FE', 'Устранение задвоения отметки «0см» в левом нижнем углу координатной линейки листа', 'implemented', 'rust-proposal', 'Единый нулевой отсчёт (0,0) и размерность «см» на концевых делениях осей в CanvasStage.tsx'],
  ['ERG-09', 'studio-fe', 'FE', 'Схемотехническая иконографика ГОСТ / IEC 60617 / ChemFig вместо текстовых кнопок для электрических цепей, химии, оптики и механики', 'implemented', 'rust-proposal', 'PackageSchematicIcon.tsx (20 векторных УГО: резистор R, конденсатор C, катушка L, ЭДС U, земля GND, кольца C₆/C₅, опора ГОСТ и др.)'],
  ['ERG-10', 'studio-fe', 'FE', 'Полная ликвидация дублирования подложек, слоёв, списка объектов и кнопки «Таблица» между верхом/низом холста и правой панелью', 'implemented', 'rust-proposal', 'Единая вкладка «Слои (N)» в правом доке (4 композитных слоя + подслои CAD + единое дерево объектов + переход к Таблице)'],
  ['ARCH-STACK', 'studio-fe', 'REQ', 'Архитектурное обоснование выбора стека UI (egui 0.33.3 + Rust vs Tauri v2 + Rust) при общем чистом ядре tikzarium-core', 'implemented', 'rust-proposal', 'Сравнение и гибридная архитектура зафиксированы в INS-06 (docs/INSIGHTS_AND_PLANS_RU.md)'],
  ['TAURI-V2-01', 'studio-fe', 'FE', 'Нативная десктопная оболочка Tauri v2 + Rust (`apps/tikzarium-studio-tauri`) с 19 командами `#[tauri::command]` поверх `tikzarium-core` и `tikzarium-extensions`', 'implemented', 'rust-main', 'src-tauri/src/{lib,commands/,patch_engine,session_store,scientific_bridge}.rs + мост tauriNativeBridge.ts'],
  // v1.1.0 Phase Ф1A capabilities (merged on develop, awaiting Phase Ф1B Win11 native gate)
  ['ASY-01', 'studio-fe', 'FE', 'Фаза Ф1A · Верстак Asymptote (.asy, ME-L2/L3): OpenGL 3D, 10 пресетов, 14 карточек F1, ASYMPTOTE_DIR и сканер зависимостей', 'implemented', 'rust-develop', 'asymptote.rs + AsymptoteWorkbenchModal.tsx + asymptoteCatalogAndPatch.ts (10/10 smoke на asy 2.87)'],
  ['TYP-01', 'studio-fe', 'FE', 'Фаза Ф1A · Оффлайн-верстак Typst / CeTZ (.typ, ME-L2): fail-closed кэш @preview/cetz:0.5.3, 6 пресетов, 12 карточек F1', 'implemented', 'rust-develop', 'typst.rs + tz_render_typst + TypstWorkbenchModal.tsx + typstStudio.ts (6/6 оффлайн smoke на typst 0.15.1)'],
  ['EXP-PUB-01', 'studio-fe', 'FE', 'Фаза Ф1A · Публикационный экспорт SVG / PNG 300 / PNG 600 DPI с fail-closed аудитом SVG и лимитом 32 МиБ', 'implemented', 'rust-develop', 'publication_export.rs + 16-я IPC tz_export_publication_graphic (pdftocairo / pdftoppm)'],
  ['CORPUS-MSU-01', 'studio-fe', 'FE', 'Фаза Ф1A · Минимальный корпус из 5 курсов МГУ (20 образцов, 73/73 средств, 0.86 MiB) + CourseSamplesModal', 'implemented', 'rust-develop', 'fixtures/courses-tikz/ + 17-я IPC tz_list_course_samples + extra_texinputs_dir (20/20 PASS)'],
  ['DEP-SHA-01', 'studio-fe', 'FE', 'Фаза Ф1A · Read-only инспектор локальных зависимостей SHA-256 с symlink-containment и защитой экспорта', 'implemented', 'rust-develop', '18-я IPC tz_inspect_data_dependencies (FRESH/STALE/UNBUILT/MISSING/UNSAFE_PATH/TOO_LARGE)'],
  ['LIB-V110-01', 'studio-fe', 'FE', 'Фаза Ф1A · Расширение до 32 библиотек TikZ, 4 PGFPlots, 16 пакетов-компаньонов, шаблон msu-scientific и Doctor optionalPackages', 'implemented', 'rust-develop', 'catalog.ts + tikzExtensionsSuite.ts + documentTemplates.ts + ConnectionsAuditView (Волны B1–B2)'],
  ['CHEM-ELEC-01', 'studio-fe', 'FE', 'Фаза Ф1C · Видимость и поддержка химии/электрики LaTeX: 9 TOML-манифестов, Doctor (19 опциональных пакетов по 4 доменам), 17-я студия modiagram (lrbox без вложенного tikzpicture), шаблоны circuit/chemistry, профиль «Химия и молекулы» и матрица §3.1 ТЗ', 'implemented', 'rust-develop', 'extensions/{chemfig,modiagram,tikz-timing,siunitx}.toml + doctor_and_deps.rs + ConnectionsAuditView + catalog.ts + tikzExtensionsSuite.ts + PRODUCT_SPEC §3.1 (Ф1C Волна 1)'],
  ['F1C-W2-01', 'studio-fe', 'FE', 'Фаза Ф1C Волна 2 · Адаптеры SC4–SC6, Web Worker + виртуализация 100k + downsampler, SourceTransactionStore (MOD-01), рамки U-G5 (MOD-16), навигатор 88/142 (MOD-14), LuaLaTeX #65/#68/#86, React.lazy (MOD-02) и бейдж SC-DATA-005', 'implemented', 'rust-develop', 'Волны 2A–2D на develop (e688ce8, MOD: 18 implemented / 2 partial / 0 proposal)'],
  ['F1C-TAIL-01', 'studio-fe', 'FE', 'Фаза Ф1C (хвост) · Встроенные вкладки .asy/.typ (WorkspaceDomainModeBar), 20-я IPC tz_open_relative_project_file (SC-DATA-005), MOD-03 (CanvasRulersAndGridSvg, InspectorDataDependenciesCard), протокол пилота T0–T8 и гейт Penrose', 'implemented', 'rust-develop', 'T0–T8 остаётся NOT_MEASURED (нужны 5 людей); Penrose остаётся BLOCKED (ждёт списка операций)'],
  ['UML-F2-01', 'studio-fe', 'FE', 'Фаза Ф2 (ST-UML) · 6 видов UML 2.5 (pgf-umlcd v0.3, pgf-umlsd v0.7, component/usecase/state/activity + PlantUML SANDBOX), 21-я IPC tz_render_plantuml, 2 манифеста, 7 семантических правил, ME-L3 SourcePatch+Undo и 14 карточек F1', 'implemented', 'rust-develop', 'HOSTED_GUI на develop (shiny239); plantuml CLI и tikz-uml.sty не автоустанавливаются; нативный Win11/10 W3 открыт'],
  ['BPMN-F3-01', 'studio-fe', 'FE', 'Фаза Ф3 (ST-BPMN) · Нативный zero-dep OMG BPMN 2.0 XML + BPMNDI (bpmn.rs + bpmnStudio.ts), 22-я IPC tz_validate_and_export_bpmn, XXE-отказ, сохранность extensionElements/комментариев/CRLF, интерактивный холст, SVG/TikZ/PDF и 12 карточек F1', 'implemented', 'rust-develop', 'HOSTED_GUI на develop (shiny239); НЕ execution engine; нативный Win11/10 W3 открыт'],
  ['TIKZ-FULL-SEM-01', 'studio-fe', 'FE', 'Волны TS-0…TS-8 (ТЗ v3.2) · Полная семантика PGF/TikZ: Tier-2 телеметрия _tz_driver.tex (0.00000 pt /CropBox), dual-runtime zero-regex Clean-TikZ CST (37-кейс контракт), pgfkeys/CTM/pgfonlayer/clip, pgfmath/tikzmath/10 систем/calc/foreach/DAG, PathActionGraph, relational nodes + De Casteljau intersections, matrix/chains/trees/graph (+Lua #68), 11 научных пакетов (+Lua #65/#86), отказ от canvas-n1/hybrid', 'implemented', 'rust-develop', 'UNIT_EVENT / HOSTED_GUI на shiny239 (142 SCI142 + 20 MSU + 88 AI88 85 Xe/3 Lua); 24 #[tauri::command]; нативные Win11 120/192 DPI (NOT_RUN / BLOCKED_BY_RDP_SCALING) и ST-DATA остаются открытыми'],
];

const MODERNIZATION_ROWS: RawTuple[] = MODERNIZATION_TASKS_20.map((t) => [
  t.id,
  'modernization-20',
  'REFACTOR',
  `${t.priority} · ${t.titleRu}`,
  t.studioStatus,
  'rust-proposal',
  `${t.trackRu}. ${t.statusNoteRu}`,
]);

const ALL_RAW_TUPLES: RawTuple[] = [
  ...CORE_AND_GATES_ROWS,
  ...ROADMAP_ROWS,
  ...UX_AUDIT_ROWS,
  ...SCI142_ROWS,
  ...AI88_PACKAGES_AND_LIBS_ROWS,
  ...AI88_CASES_ROWS,
  ...STUDIO_FE_ROWS,
  ...MODERNIZATION_ROWS,
];

export const REQUIREMENTS_AND_FE_LEDGER: LedgerEntry[] = ALL_RAW_TUPLES.map(
  ([id, group, kind, titleRu, studioStatus, rustStatus, noteRu]) => ({
    id,
    group,
    kind,
    titleRu,
    studioStatus,
    rustStatus,
    noteRu,
  })
);

export interface LedgerSummaryStats {
  total: number;
  byStudioStatus: Record<ImplementationStatus, number>;
  byRustStatus: Record<RustUpstreamStatus, number>;
  byGroup: {
    group: LedgerGroupId;
    labelRu: string;
    total: number;
    implemented: number;
    partial: number;
    proposal: number;
  }[];
}

export function getRequirementsLedgerSummary(): LedgerSummaryStats {
  const byStudioStatus: Record<ImplementationStatus, number> = {
    implemented: 0,
    partial: 0,
    proposal: 0,
  };
  const byRustStatus: Record<RustUpstreamStatus, number> = {
    'rust-main': 0,
    'rust-develop': 0,
    'rust-pr-190': 0,
    'rust-proposal': 0,
  };

  for (const row of REQUIREMENTS_AND_FE_LEDGER) {
    byStudioStatus[row.studioStatus]++;
    byRustStatus[row.rustStatus]++;
  }

  const groupOrder: LedgerGroupId[] = [
    'core-acceptance',
    'roadmap-stages',
    'ux-audit',
    'sci142-reqs',
    'ai88-packages-libs',
    'ai88-cases',
    'studio-fe',
    'modernization-20',
  ];

  const byGroup = groupOrder.map((group) => {
    const items = REQUIREMENTS_AND_FE_LEDGER.filter((r) => r.group === group);
    return {
      group,
      labelRu: LEDGER_GROUP_LABELS[group],
      total: items.length,
      implemented: items.filter((i) => i.studioStatus === 'implemented').length,
      partial: items.filter((i) => i.studioStatus === 'partial').length,
      proposal: items.filter((i) => i.studioStatus === 'proposal').length,
    };
  });

  return {
    total: REQUIREMENTS_AND_FE_LEDGER.length,
    byStudioStatus,
    byRustStatus,
    byGroup,
  };
}

function escapeMdPipe(text: string): string {
  return text.replace(/\|/g, '\\|');
}

export function buildMarkdownLedgerDocumentRu(): string {
  const stats = getRequirementsLedgerSummary();
  const lines: string[] = [];

  lines.push('# Единый реестр ВСЕХ требований, этапов Roadmap и функциональных элементов (FE) TikZarium Studio');
  lines.push('');
  lines.push(
    '> Автогенерируемый документ (источник: `apps/tikzarium-studio-tauri/src/domain/requirementsLedger.ts`). Актуализировано **`2026-12-23`** (`v1.0.1` выпущен на `main`, `v1.1.0` Волна C подготовлена на `develop`, `22` IPC-команды, Poppler-only без Ghostscript, Волны `E1–E4`/A/B пройдены `20/20 = 0` на `shiny239`). Синхронизировано с отфазированным **ТЗ v3.0** (`PRODUCT_SPEC.md`, фазы `Ф0`–`Ф9`), `AGENTS.md`, `ROADMAP.md`, `UX-F01…F14`, `Scientific-142 R4` (`103` требования `SC-*`), `AI88` (`35` пакетов, `23` библиотеки, `88` сценариев), функциональными элементами (`FE`) и планом модернизации (`MOD-01…MOD-20`).'
  );
  lines.push('');
  lines.push('## Сводная статистика покрытия');
  lines.push('');
  lines.push(`- **Всего учтено требований и FE**: **${stats.total}**`);
  lines.push(
    `- **В текущем репозитории Studio**: Реализовано — **${stats.byStudioStatus.implemented}** · Частично (стенд / подмножество) — **${stats.byStudioStatus.partial}** · Описание-предложение (не реализовано) — **${stats.byStudioStatus.proposal}**`
  );
  lines.push(
    `- **В целевом Rust-репозитории \`i-shutov/tikzarium\`**: В \`main\` (\`v1.0.1\`) — **${stats.byRustStatus['rust-main']}** · В \`develop\` (\`v1.1.0\` / \`Ф1A–Ф1C\`) — **${stats.byRustStatus['rust-develop']}** · Интегрировано в \`main\`/\`develop\` — **${stats.byRustStatus['rust-pr-190']}** · Описание-предложение — **${stats.byRustStatus['rust-proposal']}**`
  );
  lines.push('');
  lines.push('| Раздел реестра | Всего | Реализовано | Частично (стенд) | Описание-предложение |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  for (const g of stats.byGroup) {
    lines.push(
      `| ${escapeMdPipe(g.labelRu)} | ${g.total} | ${g.implemented} | ${g.partial} | ${g.proposal} |`
    );
  }
  lines.push('');

  lines.push('## Легенда статусов');
  lines.push('');
  lines.push(
    '- **`РЕАЛИЗОВАНО`** — функция или требование имеет рабочий исполняемый код, UI и/или операцию JSONL API в данном репозитории, проверенные автотестами.'
  );
  lines.push(
    '- **`ЧАСТИЧНО (СТЕНД / ПОДМНОЖЕСТВО)`** — алгоритм или интерфейс реализован для поддерживаемого подмножества (либо подтверждён только на `shiny239` / Windows 11 `96 DPI` без закрытия пост-`1.0` платформ и фаз `Ф1C`/`Ф4`–`Ф8`), но не закрывает полный нормативный критерий.'
  );
  lines.push(
    '- **`ОПИСАНИЕ-ПРЕДЛОЖЕНИЕ`** — элемент пока не реализован в исполняемом коде: это плановый этап продуктового Roadmap, не проведённый пилот на 5 пользователях (`T0–T8`), физический релизный гейт (`120/192 DPI`, Win10 `W3`), ещё не адаптированный пакет `AI88` или задача модернизации `MOD-01…MOD-20`.'
  );
  lines.push('');

  for (const g of stats.byGroup) {
    lines.push(`## ${g.labelRu}`);
    lines.push('');
    lines.push(
      `Сводка раздела: всего **${g.total}** · реализовано **${g.implemented}** · частично **${g.partial}** · описание-предложение **${g.proposal}**.`
    );
    lines.push('');
    lines.push('| ID | Тип | Статус в Studio | Статус в Rust (`i-shutov/tikzarium`) | Наименование требования / FE | Примечание и трассировка |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    const items = REQUIREMENTS_AND_FE_LEDGER.filter((r) => r.group === g.group);
    for (const row of items) {
      lines.push(
        `| \`${row.id}\` | ${row.kind} | **${IMPLEMENTATION_STATUS_LABELS[row.studioStatus]}** | ${RUST_STATUS_LABELS[row.rustStatus]} | ${escapeMdPipe(row.titleRu)} | ${escapeMdPipe(row.noteRu)} |`
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
