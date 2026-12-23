import type React from 'react';
import { PRIMITIVE_TOOLS, TIKZ_LIBRARIES, UI_THEMES } from '../domain/catalog';
import type { UiThemeId } from '../domain/catalog';
import { ATOMIC_FIGURE_PROFILES } from '../domain/atomicFigureProfile';
import type { AtomicFigureProfileId } from '../domain/atomicFigureProfile';
import { DOCUMENT_TEMPLATES } from '../domain/documentTemplates';
import type { DocumentTemplateId } from '../domain/documentTemplates';
import { PACKAGE_CANVAS_TOOLS } from '../domain/packageCanvasSemantics';
import { proposeLibraryConnect } from '../domain/tikzEngine';
import type { ActiveCanvasTool, CanvasMode } from './CanvasStage';
import type { CommandPaletteAction } from './CommandPaletteAndGuards';
import type { ManualModalTabId } from './PdfManualAnchorModal';
import type { ProjectModalTab, ScientificModalTab } from './ScientificAndProjectModals';
import type { StudioHubTabId } from './StudioWorkshopsHubModal';
import {
  VIEWPORT_ACCEPTANCE_FRAMES,
} from './ViewportFrameBar';
import type { ViewportAcceptanceFrameId } from './ViewportFrameBar';

export interface StudioCommandPaletteDeps {
  source: string;
  devtoolsEnabled: boolean;
  canvasMode: CanvasMode;
  layoutFocus: 'tri-pane' | 'focus-canvas' | 'focus-code';
  inspectorCollapsed: boolean;
  liveAutoBuild: boolean;
  pdfStatus: 'absent' | 'current' | 'stale';
  pdfUnderlayEnabled: boolean;
  connProfile: 'host-actual' | 'win10-miktex';
  caretManualAnchorId: string | null;
  activeManualAnchorId: string;
  setActiveTab: (tab: 'studio' | 'connections' | 'libraries' | 'ux-audit') => void;
  setSoftWrap: React.Dispatch<React.SetStateAction<boolean>>;
  setLayoutFocus: (focus: 'tri-pane' | 'focus-canvas' | 'focus-code') => void;
  setSplitCodeCollapsed: (collapsed: boolean) => void;
  setSearchMode: (mode: 'find' | 'replace' | 'goto') => void;
  setSearchBarOpen: (open: boolean) => void;
  setInspectorCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveTool: (tool: ActiveCanvasTool) => void;
  setCanvasMode: (mode: CanvasMode) => void;
  setPdfUnderlayEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveAutoBuild: React.Dispatch<React.SetStateAction<boolean>>;
  setToastBanner: (msg: string) => void;
  setTheme: (theme: UiThemeId) => void;
  setWorkshopsHubTab: (tab: StudioHubTabId) => void;
  setWorkshopsHubOpen: (open: boolean) => void;
  setInitialTemplateId: (id: DocumentTemplateId) => void;
  setNewTemplateModalOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setHistoryModalOpen: (open: boolean) => void;
  setSnippetsModalOpen: (open: boolean) => void;
  setCadModalTab: (tab: ScientificModalTab) => void;
  setCadModalOpen: (open: boolean) => void;
  setProjectModalTab: (tab: ProjectModalTab) => void;
  setProjectModalOpen: (open: boolean) => void;
  setAdvModalTab: (tab: 'geometry-gost' | 'digitizer' | 'layers-beamer') => void;
  setAdvModalOpen: (open: boolean) => void;
  setNotationsModalTab: (
    tab: 'notations' | 'cad-fillet-spy' | 'outliner-table' | 'audit-session'
  ) => void;
  setNotationsModalOpen: (open: boolean) => void;
  setFormatterModalTab: (
    tab: 'format-refactor' | 'cad-spline-offset' | 'svg-booktabs-bundle'
  ) => void;
  setFormatterModalOpen: (open: boolean) => void;
  handleSaveDocumentOnly: (silent?: boolean, forcePick?: boolean) => Promise<unknown> | void;
  handleSaveAndBuildClick: () => Promise<unknown> | void;
  handleDownloadRenderedPdf: () => void;
  handleOpenManualAnchor: (anchorId: string, tab?: ManualModalTabId) => void;
  openAsymptoteWorkbench: () => void;
  openTypstWorkbench: () => void;
  openUmlWorkbench: () => void;
  openBpmnWorkbench: () => void;
  handleGroupSelected: () => void;
  handleRunAutoFormat: () => void;
  runConnectionsCheck: (profile: 'host-actual' | 'win10-miktex') => void;
  pushSourceChange: (nextSource: string, summary: string) => void;
  handleSelectFigureProfile: (profileId: AtomicFigureProfileId) => void;
  handleResetWorkspacePreferences: () => void;
  viewportFrameId: ViewportAcceptanceFrameId;
  setViewportFrameId: (id: ViewportAcceptanceFrameId) => void;
  setFigureExplorerOpen: (open: boolean) => void;
  onOpenToolsetPopover?: () => void;
  workspaceDomainMode?: 'tex' | 'asy' | 'typ' | 'uml' | 'bpmn';
  onReturnToTex?: () => void;
}

export function buildStudioCommandPaletteActions(
  deps: StudioCommandPaletteDeps
): CommandPaletteAction[] {
  const {
    source,
    devtoolsEnabled,
    canvasMode,
    layoutFocus,
    inspectorCollapsed,
    liveAutoBuild,
    pdfStatus,
    pdfUnderlayEnabled,
    connProfile,
    caretManualAnchorId,
    activeManualAnchorId,
    setActiveTab,
    setSoftWrap,
    setLayoutFocus,
    setSplitCodeCollapsed,
    setSearchMode,
    setSearchBarOpen,
    setInspectorCollapsed,
    setActiveTool,
    setCanvasMode,
    setPdfUnderlayEnabled,
    setLiveAutoBuild,
    setToastBanner,
    setTheme,
    setWorkshopsHubTab,
    setWorkshopsHubOpen,
    setInitialTemplateId,
    setNewTemplateModalOpen,
    setExportModalOpen,
    setHistoryModalOpen,
    setSnippetsModalOpen,
    setCadModalTab,
    setCadModalOpen,
    setProjectModalTab,
    setProjectModalOpen,
    setAdvModalTab,
    setAdvModalOpen,
    setNotationsModalTab,
    setNotationsModalOpen,
    setFormatterModalTab,
    setFormatterModalOpen,
    handleSaveDocumentOnly,
    handleSaveAndBuildClick,
    handleDownloadRenderedPdf,
    handleOpenManualAnchor,
    openAsymptoteWorkbench,
    openTypstWorkbench,
    openUmlWorkbench,
    openBpmnWorkbench,
    handleGroupSelected,
    handleRunAutoFormat,
    runConnectionsCheck,
    pushSourceChange,
    handleSelectFigureProfile,
    handleResetWorkspacePreferences,
    viewportFrameId,
    setViewportFrameId,
    setFigureExplorerOpen,
    onOpenToolsetPopover,
  } = deps;

  const items: CommandPaletteAction[] = [
    {
      id: 'act-toggle-softwrap',
      categoryRu: 'Редактор',
      labelRu: 'Переключить перенос длинных строк (Softwrap)',
      shortcut: 'Alt+Z',
      keywords: 'softwrap wrap перенос строк редактор',
      run: () => setSoftWrap((v) => !v),
    },
    {
      id: 'act-save-doc',
      categoryRu: 'Файл',
      labelRu: 'Сохранить документ .tex на диск',
      shortcut: 'Ctrl+S',
      keywords: 'save file сохранить документ',
      run: () => void handleSaveDocumentOnly(false),
    },
    {
      id: 'act-pdf-manual-reader',
      categoryRu: 'PDF-мануал',
      labelRu:
        'Открыть оригинальный PDF-мануал PGF/TikZ и пакетов с переходом на секцию под курсором',
      shortcut: 'Shift+F1',
      keywords:
        'pdf manual pgfmanual pgfplots circuitikz chemfig tikz-cd anchor документация мануал страница',
      run: () => handleOpenManualAnchor(caretManualAnchorId ?? activeManualAnchorId, 'reader'),
    },
    ...(devtoolsEnabled
      ? [
          {
            id: 'act-pdf-build-index-pipeline',
            categoryRu: 'Сборка PDF-индекса',
            labelRu:
              'Инструкция и скрипты однократной предсборочной разметки PDF-мануалов (kpsewhich + PyMuPDF + build.rs)',
            keywords:
              'kpsewhich pymupdf fitz qpdf build.rs index anchors разметка сборка мануал индекс',
            run: () =>
              handleOpenManualAnchor(
                caretManualAnchorId ?? activeManualAnchorId,
                'build-pipeline'
              ),
          },
          {
            id: 'act-agent-api-github-sync',
            categoryRu: 'Control API',
            labelRu: 'Консоль оффлайн JSONL API агентов и матрица совместимости тестов',
            keywords: 'api jsonl qa-control agent tests тесты агент',
            run: () =>
              handleOpenManualAnchor(
                caretManualAnchorId ?? activeManualAnchorId,
                'agent-api-github'
              ),
          },
        ]
      : []),
    {
      id: 'act-tikz-extensions-suite',
      categoryRu: 'Пакеты TikZ',
      labelRu:
        'Открыть мастерскую «Пакеты расширений TikZ» (pgfplots, circuitikz, chemfig, tikz-cd, forest, quantikz, timing…)',
      shortcut: 'Ctrl+Shift+T',
      keywords:
        'extensions packages pgfplots circuitikz tikz-cd chemfig mhchem forest quantikz feynman tkz-euclide tikz-timing tikz-optics stanli пакеты расширений',
      run: () => {
        setWorkshopsHubTab('extensions');
        setWorkshopsHubOpen(true);
      },
    },
    {
      id: 'act-workshops-hub',
      categoryRu: 'Мастерские',
      labelRu:
        'Открыть каталог научных мастерских: Булевы 2D, Цепи/Оптика/Балки, Макросы и Пакеты',
      keywords: 'workshops hub boolean circuit optics beam мастерские булевы цепи оптика балка',
      run: () => {
        setWorkshopsHubTab('catalog');
        setWorkshopsHubOpen(true);
      },
    },
    {
      id: 'act-asymptote-workbench',
      categoryRu: 'Движки',
      labelRu: 'Открыть мастерскую Asymptote (.asy)',
      keywords: 'asymptote asy 3d three graph xelatex lualatex мастерская',
      run: () => openAsymptoteWorkbench(),
    },
    {
      id: 'act-typst-workbench',
      categoryRu: 'Движки',
      labelRu: 'Открыть мастерскую Typst / CeTZ (.typ)',
      keywords: 'typst cetz typ canvas диаграмма график мастерская',
      run: () => openTypstWorkbench(),
    },
    {
      id: 'act-group-primitives',
      categoryRu: 'Группы',
      labelRu: 'Сгруппировать выделенные объекты на холсте в единый блок',
      shortcut: 'Ctrl+Shift+G',
      keywords: 'group объединить группа примитивы',
      run: () => handleGroupSelected(),
    },
    {
      id: 'act-new-template',
      categoryRu: 'Файл',
      labelRu: 'Создать новый документ по шаблону (Диаграмма, График, Схема оптики…)',
      shortcut: 'Ctrl+N',
      keywords: 'new template новый файл шаблон диаграмма график оптика',
      run: () => {
        setInitialTemplateId('diagram');
        setNewTemplateModalOpen(true);
      },
    },
    {
      id: 'act-export-master',
      categoryRu: 'Публикация',
      labelRu: 'Открыть мастер экспорта: чистый .tex для Overleaf, tikzpicture, SVG, PNG 300/600 DPI',
      keywords: 'export overleaf svg png clean чистый экспорт статья',
      run: () => setExportModalOpen(true),
    },
    {
      id: 'act-history-diff',
      categoryRu: 'Ревизии',
      labelRu: 'Открыть историю ревизий и построчный предпросмотр изменений (Diff)',
      keywords: 'history diff ревизии история сравнение',
      run: () => setHistoryModalOpen(true),
    },
    {
      id: 'act-snippets-os',
      categoryRu: 'Заготовки и CSV',
      labelRu: 'Полка заготовок автора, импорт данных CSV→PGFPlots и мониторинг диска',
      keywords: 'snippets csv notify storage сниппеты данные диск',
      run: () => setSnippetsModalOpen(true),
    },
    {
      id: 'act-cad-stamps',
      categoryRu: 'Научный САПР',
      labelRu: 'Штампы (линзы, резисторы, пружины), угловые дуги, \\foreach, PGFPlots и буфер Excel',
      keywords: 'cad stamps foreach pgfplots lens resistor штампы массив график буфер',
      run: () => {
        setCadModalTab('stamps');
        setCadModalOpen(true);
      },
    },
    {
      id: 'act-cad-journal',
      categoryRu: 'Журнал и палитра',
      labelRu: 'Калибр колонки IEEE / Elsevier / ГОСТ, аудит кегля и палитра Okabe–Ito',
      keywords: 'journal ieee gost okabe ito grayscale журнал колонка цветопроба',
      run: () => {
        setCadModalTab('journal-palette');
        setCadModalOpen(true);
      },
    },
    {
      id: 'act-article-project',
      categoryRu: 'Проект статьи',
      labelRu: 'Дерево фигур статьи, матрица субфигур (а) (б) (в) и пакетный профилировщик XeLaTeX',
      keywords: 'project subfigure batch profiler проект статья субфигуры профилировщик',
      run: () => {
        setProjectModalTab('workspace');
        setProjectModalOpen(true);
      },
    },
    {
      id: 'act-adv-cad',
      categoryRu: 'Инженерия и слои',
      labelRu:
        'Контуры (-- cycle), пересечения ∩/⊥, штриховки ГОСТ, скруббер макросов, оцифровка графиков, F(x), поля и Beamer',
      keywords:
        'polygon hatch brace macro siunitx digitizer plot quiver layers beamer полигон штриховка оцифровка слои',
      run: () => {
        setAdvModalTab('geometry-gost');
        setAdvModalOpen(true);
      },
    },
    {
      id: 'act-adv-digitizer',
      categoryRu: 'Оцифровка',
      labelRu: 'Интерактивный оцифровщик экспериментального графика по референс-скану (Ref1 / Ref2)',
      keywords: 'digitizer scan calibration оцифровка график скан точки',
      run: () => {
        setAdvModalTab('digitizer');
        setAdvModalOpen(true);
      },
    },
    {
      id: 'act-adv-layers-beamer',
      categoryRu: 'Слои и Beamer',
      labelRu: 'Менеджер слоёв \\begin{scope} (Lock / Hide) и пошаговые слайды Beamer \\onslide<1->',
      keywords: 'layers scope lock hide beamer onslide слои презентация слайды',
      run: () => {
        setAdvModalTab('layers-beamer');
        setAdvModalOpen(true);
      },
    },
    {
      id: 'act-notations-suite',
      categoryRu: 'Нотации и 3D',
      labelRu: 'Квантовые цепи, диаграммы Фейнмана, уровни Яблонского, контуры ТАУ и 3D-проектор ГОСТ 2.317',
      keywords: 'quantum feynman jablonski chem control tau 3d automata кванты фейнман химия тау аксонометрия',
      run: () => {
        setNotationsModalTab('notations');
        setNotationsModalOpen(true);
      },
    },
    {
      id: 'act-cad-fillet-spy',
      categoryRu: 'Сопряжения и Лупа',
      labelRu: 'Касательные скругления R (Fillet), заливка FillBetween, лупа spy (×M) и полки ГОСТ 2.316',
      keywords: 'fillet chamfer fillbetween spy magnifier callout скругление фаска лупа выноски полка',
      run: () => {
        setNotationsModalTab('cad-fillet-spy');
        setNotationsModalOpen(true);
      },
    },
    {
      id: 'act-outliner-table',
      categoryRu: 'Таблица объектов',
      labelRu: 'Табличный реестр всех объектов чертежа и пипетка паспорта стиля',
      shortcut: 'Alt+T',
      keywords: 'table outliner spreadsheet eyedropper style таблица реестр пипетка стиль',
      run: () => {
        setNotationsModalTab('outliner-table');
        setNotationsModalOpen(true);
      },
    },
    {
      id: 'act-visual-audit-session',
      categoryRu: 'Пре-принт и Сессия',
      labelRu: 'Геометрический пре-принт аудит (омоглифы, коллизии BBox) и экспорт/импорт пакета .tikzproj',
      keywords: 'audit lint homoglyph bbox tikzproj session аудит омоглифы коллизии сессия',
      run: () => {
        setNotationsModalTab('audit-session');
        setNotationsModalOpen(true);
      },
    },
    {
      id: 'act-autoformat-now',
      categoryRu: 'Автоформат .tex',
      labelRu: 'AST-безопасное автоформатирование кода LaTeX/TikZ (отступы, опции [...], сохранение CRLF)',
      shortcut: 'Shift+Alt+F',
      keywords: 'format prettify indent autoformat автоформатирование отступы код рефакторинг',
      run: () => handleRunAutoFormat(),
    },
    {
      id: 'act-refactor-units-tikzset',
      categoryRu: 'Рефакторинг .tex',
      labelRu: 'Конвертер единиц cm↔mm↔pt, вынос стилей в \\tikzset и очистка преамбулы TikZ',
      keywords: 'units mm pt cm tikzset dry preamble рефакторинг единицы преамбула стили',
      run: () => {
        setFormatterModalTab('format-refactor');
        setFormatterModalOpen(true);
      },
    },
    {
      id: 'act-cad-spline-offset-trim',
      categoryRu: 'Сплайны и Offset',
      labelRu: 'Эквидистанта ±Δd, гладкий сплайн Catmull–Rom C¹, подрезка луча Trim/Extend и гребёнка ГОСТ',
      keywords: 'offset spline catmull rom trim extend gost comb эквидистанта сплайн подрезка гребенка',
      run: () => {
        setFormatterModalTab('cad-spline-offset');
        setFormatterModalOpen(true);
      },
    },
    {
      id: 'act-svg-booktabs-bundle',
      categoryRu: 'Импорт SVG и Архив',
      labelRu: 'Импорт векторного SVG в чертёж, конструктор таблиц booktabs+siunitx и автономный архив filecontents*',
      keywords: 'svg import booktabs siunitx table filecontents bundle импорт таблица архив',
      run: () => {
        setFormatterModalTab('svg-booktabs-bundle');
        setFormatterModalOpen(true);
      },
    },
    {
      id: 'tool-eyedropper',
      categoryRu: 'Инструмент',
      labelRu: 'Пипетка стиля контура, заливки, штриховки ГОСТ и скругления углов',
      shortcut: 'I',
      keywords: 'eyedropper style пипетка стиль копировать',
      run: () => {
        setActiveTab('studio');
        setActiveTool('eyedropper');
      },
    },
    {
      id: 'tool-polygon',
      categoryRu: 'Инструмент',
      labelRu: 'Замкнутый многоугольник (-- cycle) / многозвенный контур (призмы, клинья)',
      shortcut: 'P',
      keywords: 'polygon cycle contour призма клин полигон контур',
      run: () => {
        setActiveTab('studio');
        setActiveTool('polygon');
      },
    },
    {
      id: 'tool-callout',
      categoryRu: 'Инструмент',
      labelRu: 'Размерная выноска ГОСТ / ISO |<->| с авто-расчётом длины',
      shortcut: 'D',
      keywords: 'callout dimension выноска размер гост',
      run: () => {
        setActiveTab('studio');
        setActiveTool('callout');
      },
    },
    {
      id: 'act-onion-mode',
      categoryRu: 'Холст',
      labelRu: 'Включить подложку «Калька» (полупрозрачный PDF поверх интерактивного эскиза)',
      keywords: 'onion skin калька наложение pdf эскиз',
      run: () => {
        if (pdfStatus === 'absent') {
          setToastBanner('Сначала соберите PDF, чтобы включить подложку «Калька».');
          return;
        }
        setActiveTab('studio');
        setCanvasMode('sketch');
        setPdfUnderlayEnabled(true);
      },
    },
    {
      id: 'act-live-autobuild',
      categoryRu: 'Сборка',
      labelRu: liveAutoBuild
        ? 'Выключить фоновую автосборку PDF'
        : 'Включить фоновую автосборку PDF (пауза 900 мс)',
      keywords: 'live build auto автосборка pdf',
      run: () => setLiveAutoBuild((v) => !v),
    },
    ...DOCUMENT_TEMPLATES.map((tpl) => ({
      id: `act-tpl-${tpl.id}`,
      categoryRu: 'Шаблон документа',
      labelRu: `Новый файл из шаблона «${tpl.titleRu}» (${tpl.defaultFilename})`,
      keywords: `template шаблон ${tpl.id} ${tpl.titleRu} ${tpl.categoryRu} ${tpl.defaultFilename}`,
      run: () => {
        setInitialTemplateId(tpl.id);
        setNewTemplateModalOpen(true);
      },
    })),
    {
      id: 'act-build',
      categoryRu: 'Сборка',
      labelRu: 'Сохранить исходник .tex и собрать актуальный PDF',
      shortcut: 'Ctrl+Enter',
      keywords: 'build pdf xelatex save сохранить собрать',
      run: () => void handleSaveAndBuildClick(),
    },
    {
      id: 'act-search',
      categoryRu: 'Редактор',
      labelRu: 'Поиск по коду .tex',
      shortcut: 'Ctrl+F',
      keywords: 'search find поиск код',
      run: () => {
        setActiveTab('studio');
        if (layoutFocus === 'focus-canvas') setLayoutFocus('tri-pane');
        if (canvasMode === 'split') setSplitCodeCollapsed(false);
        setSearchMode('find');
        setSearchBarOpen(true);
      },
    },
    {
      id: 'act-replace',
      categoryRu: 'Редактор',
      labelRu: 'Найти и заменить в коде .tex',
      shortcut: 'Ctrl+H',
      keywords: 'replace замена поиск',
      run: () => {
        setActiveTab('studio');
        if (layoutFocus === 'focus-canvas') setLayoutFocus('tri-pane');
        if (canvasMode === 'split') setSplitCodeCollapsed(false);
        setSearchMode('replace');
        setSearchBarOpen(true);
      },
    },
    {
      id: 'act-goto-line',
      categoryRu: 'Редактор',
      labelRu: 'Перейти к физической строке .tex',
      shortcut: 'Ctrl+G',
      keywords: 'goto line строка переход',
      run: () => {
        setActiveTab('studio');
        if (layoutFocus === 'focus-canvas') setLayoutFocus('tri-pane');
        if (canvasMode === 'split') setSplitCodeCollapsed(false);
        setSearchMode('goto');
        setSearchBarOpen(true);
      },
    },
    {
      id: 'act-toggle-inspector',
      categoryRu: 'Раскладка',
      labelRu: inspectorCollapsed
        ? 'Показать правую панель Инспектора и F1'
        : 'Скрыть правую панель Инспектора (расширить Холст и Код)',
      keywords: 'inspector panel layout скрыть инспектор ширина',
      run: () => {
        setActiveTab('studio');
        setInspectorCollapsed((v) => !v);
      },
    },
    {
      id: 'act-connections',
      categoryRu: 'Диагностика',
      labelRu: 'Проверить окружение TeX (Doctor, компиляторы и преамбула)',
      keywords: 'doctor connections xelatex lualatex pdftoppm преамбула окружение',
      run: () => {
        setActiveTab('connections');
        runConnectionsCheck(connProfile);
      },
    },
    {
      id: 'tool-select',
      categoryRu: 'Инструмент',
      labelRu: 'Выбор и перетаскивание ручек фигур на холсте',
      shortcut: 'V',
      keywords: 'select move выбор курсор ручки',
      run: () => {
        setActiveTab('studio');
        setActiveTool('select');
      },
    },
    {
      id: 'tool-marquee',
      categoryRu: 'Инструмент',
      labelRu: 'Рамка группового выделения и пакетного выравнивания',
      shortcut: 'B',
      keywords: 'marquee lasso рамка группа выравнивание',
      run: () => {
        setActiveTab('studio');
        setActiveTool('marquee');
      },
    },
    {
      id: 'tool-measure',
      categoryRu: 'Инструмент',
      labelRu: 'Линейка-измеритель расстояний и углов (ΔX, ΔY, L, ∠°)',
      shortcut: 'M',
      keywords: 'measure ruler линейка угол расстояние',
      run: () => {
        setActiveTab('studio');
        setActiveTool('measure');
      },
    },
  ];

  for (const tool of PRIMITIVE_TOOLS) {
    items.push({
      id: `tool-${tool.id}`,
      categoryRu: 'Инструмент',
      labelRu: `Включить инструмент «${tool.titleRu}»`,
      shortcut: tool.hotkey,
      keywords: `${tool.id} ${tool.titleRu} ${tool.syntax}`,
      run: () => {
        setActiveTab('studio');
        setActiveTool(tool.id);
      },
    });
  }

  for (const pkgTool of PACKAGE_CANVAS_TOOLS) {
    items.push({
      id: `pkg-tool-${pkgTool.id}`,
      categoryRu: 'Инструмент пакета на холсте',
      labelRu: `Рисовать объектом пакета: ${pkgTool.titleRu} (${pkgTool.sampleSyntax})`,
      keywords: `package canvas ${pkgTool.id} ${pkgTool.familyId} ${pkgTool.familyLabelRu} ${pkgTool.titleRu} ${pkgTool.requiredPackages.join(' ')} ${pkgTool.requiredLibraries.join(' ')}`,
      run: () => {
        setActiveTab('studio');
        setCanvasMode('sketch');
        setActiveTool(pkgTool.id);
      },
    });
  }

  items.push(
    {
      id: 'act-toggle-pdf-underlay',
      categoryRu: 'PDF-подложка холста',
      labelRu: pdfUnderlayEnabled
        ? 'Скрыть живую PDF-подложку под сеткой холста'
        : 'Включить живую PDF-подложку 1:1 под сеткой холста (обратная связь рендера)',
      keywords: 'pdf underlay xelatex lualatex подложка рендер обратная связь холст',
      run: () => {
        setActiveTab('studio');
        setPdfUnderlayEnabled((v) => !v);
      },
    },
    {
      id: 'act-download-rendered-pdf',
      categoryRu: 'Экспорт PDF',
      labelRu: 'Сохранить отрендеренный PDF-файл текущего чертежа (.pdf)',
      keywords: 'pdf save export экспорт сохранить рендер',
      run: handleDownloadRenderedPdf,
    }
  );

  for (const lib of TIKZ_LIBRARIES) {
    items.push({
      id: `lib-${lib.name}`,
      categoryRu: 'Библиотека TikZ',
      labelRu: `Подключить \\usetikzlibrary{${lib.name}} в преамбулу`,
      keywords: `usetikzlibrary ${lib.name} ${lib.titleRu}`,
      run: () => {
        const plan = proposeLibraryConnect(source, lib.name);
        if (plan.ok) {
          pushSourceChange(plan.nextSource, `Подключена библиотека ${lib.name}`);
          setToastBanner(`Подключено \\usetikzlibrary{${lib.name}}.`);
        } else {
          setToastBanner(plan.reasonRu ?? `Библиотека ${lib.name} уже активна.`);
        }
      },
    });
  }

  for (const prof of ATOMIC_FIGURE_PROFILES) {
    items.push({
      id: `fig-prof-${prof.id}`,
      categoryRu: 'Специализация рисунка',
      labelRu: `Профиль атомарного рисунка: ${prof.shortLabelRu} (${prof.titleRu})`,
      keywords: `profile профиль пакеты ${prof.id} ${prof.shortLabelRu} ${prof.recommendedPackages.join(' ')}`,
      run: () => {
        setActiveTab('studio');
        handleSelectFigureProfile(prof.id);
      },
    });
  }

  for (const t of UI_THEMES) {
    items.push({
      id: `theme-${t.id}`,
      categoryRu: 'Тема GUI',
      labelRu: `Переключить тему интерфейса: ${t.labelRu} (${t.codeLabel})`,
      keywords: `theme ${t.id} ${t.labelRu}`,
      run: () => setTheme(t.id),
    });
  }

  for (const frame of VIEWPORT_ACCEPTANCE_FRAMES) {
    items.push({
      id: `viewport-frame-${frame.id}`,
      categoryRu: 'Рамка U-G5',
      labelRu: `Рамка приёмки окна: ${frame.labelRu}${viewportFrameId === frame.id ? ' (активно)' : ''}`,
      keywords: `viewport frame ug5 u-g5 рамка размер ${frame.id} ${frame.shortLabelRu} ${frame.labelRu}`,
      run: () => {
        setActiveTab('studio');
        setViewportFrameId(frame.id);
        setToastBanner(
          frame.id === 'fluid'
            ? 'Рамка приёмки U-G5 сброшена (100% окна).'
            : `Включена рамка приёмки U-G5: ${frame.labelRu}.`
        );
      },
    });
  }

  items.push({
    id: 'act-workspace-toolset',
    categoryRu: 'Интерфейс',
    labelRu: 'Настроить наборы элементов (форматы и палитры)…',
    keywords: 'наборы toolset профиль вкладки панели скрыть показать typst bpmn uml',
    run: () => {
      setActiveTab('studio');
      onOpenToolsetPopover?.();
    },
  });

  items.push({
    id: 'act-uml-workbench',
    categoryRu: 'UML',
    labelRu: 'Открыть студию UML 2.5 (диаграммы классов, последовательностей, состояний)',
    keywords: 'uml class sequence component usecase state activity pgf-umlcd pgf-umlsd plantuml диаграмма',
    run: () => openUmlWorkbench(),
  });

  items.push({
    id: 'act-bpmn-workbench',
    categoryRu: 'BPMN 2.0',
    labelRu: 'Открыть редактор схем BPMN 2.0 (XML + диаграмма)',
    keywords: 'bpmn xml bpmndi process pool lane gateway sequenceflow messageflow camunda zeebe процесс',
    run: () => openBpmnWorkbench(),
  });

  items.push({
    id: 'act-figure-collection-explorer',
    categoryRu: 'Коллекции',
    labelRu: 'Открыть галерею примеров научных фигур',
    keywords: 'sci142 ai88 explorer navigator коллекция кейсы 88 142 lualatex 65 68 86 примеры',
    run: () => setFigureExplorerOpen(true),
  });

  items.push({
    id: 'workspace-prefs-reset',
    categoryRu: 'Настройки интерфейса',
    labelRu: 'Сбросить настройки интерфейса по умолчанию (без изменения файла)',
    keywords: 'reset prefs preferences settings настройки сброс тема шрифт сплиттер',
    run: handleResetWorkspacePreferences,
  });

  const activeMode = deps.workspaceDomainMode ?? 'tex';
  if (activeMode !== 'tex') {
    if (deps.onReturnToTex) {
      items.unshift({
        id: 'act-return-to-tex',
        categoryRu: 'Навигация',
        labelRu: 'Вернуться в основную студию LaTeX / TikZ',
        keywords: 'latex tikz вернуться выход назад tex',
        run: deps.onReturnToTex,
      });
    }
    const domainKeepCategories = new Set([
      'Навигация',
      'Интерфейс',
      'Тема GUI',
      'Настройки интерфейса',
      'Диагностика',
      'Движки',
      'PDF-мануал',
      'UML',
      'BPMN 2.0',
      'Коллекции',
    ]);
    const filtered = items.filter((it) => {
      if (it.id === 'act-return-to-tex' || it.id === 'act-workspace-toolset') return true;
      if (it.id.startsWith('theme-')) return true;
      if (it.id.startsWith('act-uml') || it.id.startsWith('act-bpmn')) return true;
      if (it.id.startsWith('engine-') || it.id.startsWith('doctor-')) return true;
      return domainKeepCategories.has(it.categoryRu);
    });
    const priorityRank = (it: CommandPaletteAction) => {
      if (it.id === 'act-return-to-tex') return 0;
      if (it.id === 'act-workspace-toolset') return 1;
      if (activeMode === 'bpmn' && it.categoryRu === 'BPMN 2.0') return 2;
      if (activeMode === 'uml' && it.categoryRu === 'UML') return 2;
      if (activeMode === 'asy' && /asymptote|asy/i.test(`${it.id} ${it.categoryRu}`)) return 2;
      if (activeMode === 'typ' && /typst|cetz/i.test(`${it.id} ${it.categoryRu}`)) return 2;
      return 5;
    };
    return filtered.sort((a, b) => priorityRank(a) - priorityRank(b));
  }

  return items;
}
