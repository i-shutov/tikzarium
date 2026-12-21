/**
 * Phase Ф2 (`ST-UML`): Dual-format UML 2.5 domain module.
 *
 * Supports two EXPLICIT native formats (no silent engine switching):
 * - `'tikz-uml'` (`.tex` / XeLaTeX with `pgf-umlcd` v0.3, `pgf-umlsd` v0.7, and TikZ UML stereotypes)
 * - `'plantuml'` (`.puml` / PlantUML SANDBOX)
 *
 * Provides:
 * - 6 standalone XeLaTeX presets (`class`, `sequence`, `component`, `usecase`, `state`, `activity`),
 *   PlantUML `.puml` presets, and negative validation showcase presets;
 * - Structural parser (`parseUmlModel`) with exact 1-based line numbers;
 * - Semantic validator (`validateUmlSemantics`) covering all 7 `UML-*` codes;
 * - Byte-preserving `ME-L3` patch operations backed by `applyCheckedSourcePatch`;
 * - Undo/Redo history stack (`UmlHistoryStack`);
 * - 14 Russian F1 documentation cards (`UML_F1_CATALOG`).
 */

import {
  applyCheckedSourcePatch,
  detectDocumentLineEnding,
} from './sourcePatchEngine';
import type { SourcePatchSpan } from './sourcePatchEngine';

export type UmlSourceFormat = 'tikz-uml' | 'plantuml';

export type UmlDiagramKind =
  | 'class'
  | 'sequence'
  | 'component'
  | 'usecase'
  | 'state'
  | 'activity';

export type UmlElementKind =
  | 'class'
  | 'abstractclass'
  | 'interface'
  | 'participant'
  | 'actor'
  | 'usecase'
  | 'component'
  | 'node'
  | 'state'
  | 'action'
  | 'decision';

export type UmlRelationKind =
  | 'inherit'
  | 'implement'
  | 'composition'
  | 'aggregation'
  | 'association'
  | 'call'
  | 'include'
  | 'extend'
  | 'transition';

export type UmlDiagnosticCode =
  | 'UML-INHERIT-CYCLE'
  | 'UML-INTERFACE-INHERIT-CLASS'
  | 'UML-DANGLING-TARGET'
  | 'UML-DUPLICATE-CLASSIFIER'
  | 'UML-USECASE-ACTOR-INCLUDE'
  | 'UML-UNSAFE-DIRECTIVE'
  | 'UML-GENERIC-FLOWCHART-REJECTED';

export interface UmlMember {
  kind: 'attribute' | 'operation';
  visibility: '+' | '-' | '#' | '~' | '';
  signature: string;
  line: number;
}

export interface UmlElement {
  id: string;
  name: string;
  kind: UmlElementKind;
  line: number;
  endLine?: number;
  label?: string;
  members: UmlMember[];
}

export interface UmlRelation {
  id: string;
  kind: UmlRelationKind;
  from: string;
  to: string;
  label?: string;
  line: number;
}

export interface UmlModel {
  format: UmlSourceFormat;
  kind: UmlDiagramKind;
  elements: UmlElement[];
  relations: UmlRelation[];
  hasUmlKeywordsOrStereotypes: boolean;
}

export interface UmlDiagnostic {
  code: UmlDiagnosticCode;
  severity: 'error' | 'warning';
  line: number;
  elementId?: string;
  messageRu: string;
}

export interface UmlPatchResult {
  ok: boolean;
  nextSource: string;
  inversePatch?: SourcePatchSpan;
  summaryRu: string;
  errorRu?: string;
  changedStartLine?: number;
  changedEndLine?: number;
  byteDelta?: number;
}

export interface UmlPresetSpec {
  id: string;
  titleRu: string;
  descriptionRu: string;
  format: UmlSourceFormat;
  kind: UmlDiagramKind;
  suggestedFilename: string;
  source: string;
  isNegativeDemo?: boolean;
  expectedDiagnosticCodes?: UmlDiagnosticCode[];
}

export interface UmlF1Entry {
  id: string;
  titleRu: string;
  category: 'pgf-umlcd' | 'pgf-umlsd' | 'uml25' | 'plantuml' | 'validation';
  syntax: string;
  summaryRu: string;
  detailsRu: string;
  example: string;
}

export interface UmlHistoryEntry {
  source: string;
  labelRu: string;
  timestampMs: number;
}

export interface UmlHistoryStack {
  entries: UmlHistoryEntry[];
  index: number;
}

// ============================================================================
// Presets (6 XeLaTeX UML 2.5 + 2 PlantUML + 4 Negative validation showcases)
// ============================================================================

export const UML_PRESETS: readonly UmlPresetSpec[] = [
  {
    id: 'tikz-class-orders',
    titleRu: 'Классы заказов (pgf-umlcd)',
    descriptionRu: 'Абстрактный класс, интерфейс, наследование, реализация и композиция.',
    format: 'tikz-uml',
    kind: 'class',
    suggestedFilename: 'uml_orders_class.tex',
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{fontspec}',
      '\\usepackage{pgf-umlcd}',
      '% UML 2.5 Class Diagram (pgf-umlcd v0.3, XeLaTeX)',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '  \\begin{abstractclass}[text width=4.2cm]{BaseService}{6,0}',
      '    \\attribute{- serviceId : string}',
      '    \\operation{+ healthCheck() : bool}',
      '  \\end{abstractclass}',
      '',
      '  \\begin{interface}[text width=4.0cm]{IRepository}{0,-3.8}',
      '    \\operation{+ save(entity : Order) : void}',
      '    \\operation{+ findById(id : int) : Order}',
      '  \\end{interface}',
      '',
      '  \\begin{class}[text width=4.4cm]{OrderService}{6,-3.8}',
      '    \\inherit{BaseService}',
      '    \\implement{IRepository}',
      '    \\attribute{- timeoutMs : int}',
      '    \\attribute{- maxRetries : int}',
      '    \\operation{+ submit() : void}',
      '    \\operation{+ cancel(reason : string) : bool}',
      '  \\end{class}',
      '',
      '  \\begin{class}[text width=3.8cm]{OrderLine}{12,-3.8}',
      '    \\attribute{- skuCode : string}',
      '    \\attribute{- qty : int}',
      '    \\operation{+ subtotal() : double}',
      '  \\end{class}',
      '',
      '  \\composition{OrderService}{lines}{1..*}{OrderLine}',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'tikz-sequence-orders',
    titleRu: 'Последовательность API (pgf-umlsd)',
    descriptionRu: 'Поток клиента, вызовы API/Repository и блок альтернативы sdblock.',
    format: 'tikz-uml',
    kind: 'sequence',
    suggestedFilename: 'uml_orders_sequence.tex',
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{fontspec}',
      '\\usepackage{pgf-umlsd}',
      '% UML 2.5 Sequence Diagram (pgf-umlsd v0.7, XeLaTeX)',
      '\\begin{document}',
      '\\begin{sequencediagram}',
      '  \\newthread{client}{Client}',
      '  \\newinst[1.8]{api}{OrderAPI}',
      '  \\newinst[1.8]{repo}{Repository}',
      '',
      '  \\begin{call}{client}{POST /orders}{api}{201 Created}',
      '    \\begin{sdblock}{alt}{[valid]}',
      '      \\begin{call}{api}{save(order)}{repo}{ok}',
      '      \\end{call}',
      '    \\end{sdblock}',
      '  \\end{call}',
      '\\end{sequencediagram}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'tikz-component-platform',
    titleRu: 'Компоненты платформы (TikZ UML)',
    descriptionRu: 'Стереотипы <<node>> и <<component>> со связями развёртывания и зависимостей.',
    format: 'tikz-uml',
    kind: 'component',
    suggestedFilename: 'uml_platform_component.tex',
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{fontspec}',
      '\\usepackage{tikz}',
      '\\usetikzlibrary{arrows.meta,positioning,shapes.multipart,fit}',
      '% UML 2.5 Component Diagram (<<component>>, <<node>>)',
      '\\begin{document}',
      '\\begin{tikzpicture}[',
      '  node distance=1.8cm and 2.4cm,',
      '  umlcomponent/.style={draw, rectangle, rounded corners=1pt, minimum width=3.2cm, minimum height=1.2cm, align=center, fill=blue!6},',
      '  umlnode/.style={draw, thick, dashed, rectangle, inner sep=10pt, align=center, fill=gray!5},',
      '  umldep/.style={-{Stealth[length=2.4mm]}, dashed, thick}',
      ']',
      '  \\node[umlcomponent] (WebClient) {\\small $\\langle\\!\\langle$component$\\rangle\\!\\rangle$\\\\WebClient};',
      '  \\node[umlcomponent, right=of WebClient] (OrderApi) {\\small $\\langle\\!\\langle$component$\\rangle\\!\\rangle$\\\\OrderApi};',
      '  \\node[umlcomponent, right=of OrderApi] (StorageDb) {\\small $\\langle\\!\\langle$component$\\rangle\\!\\rangle$\\\\StorageDb};',
      '  \\node[umlnode, fit=(OrderApi)(StorageDb), label=above:{\\small $\\langle\\!\\langle$node$\\rangle\\!\\rangle$ AppServer}] (AppServer) {};',
      '',
      '  \\draw[umldep] (WebClient) -- node[above]{\\scriptsize REST} (OrderApi);',
      '  \\draw[umldep] (OrderApi) -- node[above]{\\scriptsize SQL} (StorageDb);',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'tikz-usecase-library',
    titleRu: 'Прецеденты заказа (Use Case)',
    descriptionRu: 'Актёры, овалы прецедентов и отношения <<include>> / <<extend>>.',
    format: 'tikz-uml',
    kind: 'usecase',
    suggestedFilename: 'uml_orders_usecase.tex',
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{fontspec}',
      '\\usepackage{tikz}',
      '\\usetikzlibrary{arrows.meta,positioning,shapes.geometric}',
      '% UML 2.5 Use Case Diagram (<<include>>, <<extend>>)',
      '\\begin{document}',
      '\\begin{tikzpicture}[',
      '  node distance=1.4cm and 2.5cm,',
      '  usecase/.style={draw, ellipse, minimum width=3.1cm, minimum height=1.0cm, align=center, fill=blue!6},',
      '  actor/.style={draw, circle, minimum size=0.55cm, inner sep=1pt, label=below:{#1}},',
      '  inc/.style={-{Stealth[length=2.2mm]}, dashed},',
      '  ext/.style={-{Stealth[length=2.2mm]}, dashed}',
      ']',
      '  \\node[actor=Customer] (Customer) at (0,0) {};',
      '  \\draw (0,-0.28) -- (0,-0.95) (-0.3,-0.5) -- (0.3,-0.5) (0,-0.95) -- (-0.25,-1.35) (0,-0.95) -- (0.25,-1.35);',
      '',
      '  \\node[usecase] (PlaceOrder) at (3.6,0.4) {PlaceOrder};',
      '  \\node[usecase] (PayOrder) at (7.8,0.4) {PayOrder};',
      '  \\node[usecase] (ApplyCoupon) at (3.6,-1.6) {ApplyCoupon};',
      '',
      '  \\draw (Customer) -- (PlaceOrder);',
      '  \\draw[inc] (PlaceOrder) -- node[above]{\\scriptsize $\\langle\\!\\langle$include$\\rangle\\!\\rangle$} (PayOrder);',
      '  \\draw[ext] (ApplyCoupon) -- node[right]{\\scriptsize $\\langle\\!\\langle$extend$\\rangle\\!\\rangle$} (PlaceOrder);',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'tikz-state-order',
    titleRu: 'Конечный автомат заказа (State)',
    descriptionRu: 'Состояния, триггеры, сторожевые условия [guard] и финальное состояние.',
    format: 'tikz-uml',
    kind: 'state',
    suggestedFilename: 'uml_order_state.tex',
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{fontspec}',
      '\\usepackage{tikz}',
      '\\usetikzlibrary{arrows.meta,positioning}',
      '% UML 2.5 State Machine Diagram',
      '\\begin{document}',
      '\\begin{tikzpicture}[',
      '  node distance=2.6cm,',
      '  state/.style={draw, rounded corners=8pt, minimum width=2.4cm, minimum height=0.95cm, align=center, fill=green!6},',
      '  trans/.style={-{Stealth[length=2.4mm]}, thick}',
      ']',
      '  \\node[circle, fill=black, inner sep=3.5pt] (Start) at (-2.1,0) {};',
      '  \\node[state] (Draft) at (0,0) {Draft};',
      '  \\node[state, right=of Draft] (Paid) {Paid};',
      '  \\node[state, right=of Paid] (Shipped) {Shipped};',
      '  \\node[circle, draw, double, fill=black, inner sep=2.5pt, right=1.8cm of Shipped] (End) {};',
      '',
      '  \\draw[trans] (Start) -- (Draft);',
      '  \\draw[trans] (Draft) -- node[above]{\\scriptsize pay [valid]} (Paid);',
      '  \\draw[trans] (Paid) -- node[above]{\\scriptsize dispatch / notify} (Shipped);',
      '  \\draw[trans] (Shipped) -- node[above]{\\scriptsize deliver} (End);',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'tikz-activity-checkout',
    titleRu: 'Диаграмма активности (Activity)',
    descriptionRu: 'Действия, ромб решения, барьер fork/join и завершение потока.',
    format: 'tikz-uml',
    kind: 'activity',
    suggestedFilename: 'uml_checkout_activity.tex',
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{fontspec}',
      '\\usepackage{tikz}',
      '\\usetikzlibrary{arrows.meta,positioning,shapes.geometric}',
      '% UML 2.5 Activity Diagram',
      '\\begin{document}',
      '\\begin{tikzpicture}[',
      '  node distance=1.3cm and 1.8cm,',
      '  action/.style={draw, rounded corners=6pt, minimum width=2.8cm, minimum height=0.85cm, align=center, fill=orange!8},',
      '  decision/.style={draw, diamond, aspect=2.0, inner sep=2pt, align=center, fill=yellow!10},',
      '  flow/.style={-{Stealth[length=2.2mm]}, thick}',
      ']',
      '  \\node[circle, fill=black, inner sep=3.5pt] (Start) at (0,2.2) {};',
      '  \\node[action] (ValidateCart) at (0,0.8) {ValidateCart};',
      '  \\node[decision] (StockOk) at (0,-0.8) {in stock?};',
      '  \\node[action] (ReserveItems) at (-2.4,-2.5) {ReserveItems};',
      '  \\node[action] (RejectOrder) at (2.4,-2.5) {RejectOrder};',
      '  \\node[circle, draw, double, fill=black, inner sep=2.5pt] (End) at (0,-4.2) {};',
      '',
      '  \\draw[flow] (Start) -- (ValidateCart);',
      '  \\draw[flow] (ValidateCart) -- (StockOk);',
      '  \\draw[flow] (StockOk) -| node[above left]{\\scriptsize [yes]} (ReserveItems);',
      '  \\draw[flow] (StockOk) -| node[above right]{\\scriptsize [no]} (RejectOrder);',
      '  \\draw[flow] (ReserveItems) |- (End);',
      '  \\draw[flow] (RejectOrder) |- (End);',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'puml-class-orders',
    titleRu: 'Классы заказов (.puml)',
    descriptionRu: 'Диаграмма классов PlantUML в изолированном режиме SANDBOX.',
    format: 'plantuml',
    kind: 'class',
    suggestedFilename: 'uml_orders_class.puml',
    source: [
      '@startuml',
      "' UML 2.5 Class Diagram (PlantUML SANDBOX)",
      'abstract class BaseService {',
      '  - serviceId : string',
      '  + healthCheck() : bool',
      '}',
      '',
      'interface IRepository {',
      '  + save(entity : Order) : void',
      '  + findById(id : int) : Order',
      '}',
      '',
      'class OrderService {',
      '  - timeoutMs : int',
      '  + submit() : void',
      '}',
      '',
      'class OrderLine {',
      '  - skuCode : string',
      '  - qty : int',
      '}',
      '',
      'OrderService --|> BaseService',
      'OrderService ..|> IRepository',
      'OrderService *-- OrderLine : lines 1..*',
      '@enduml',
      '',
    ].join('\n'),
  },
  {
    id: 'puml-sequence-orders',
    titleRu: 'Последовательность API (.puml)',
    descriptionRu: 'Диаграмма последовательности PlantUML SANDBOX.',
    format: 'plantuml',
    kind: 'sequence',
    suggestedFilename: 'uml_orders_sequence.puml',
    source: [
      '@startuml',
      "' UML 2.5 Sequence Diagram (PlantUML SANDBOX)",
      'participant Client',
      'participant OrderAPI',
      'participant Repository',
      '',
      'Client -> OrderAPI : POST /orders',
      'alt valid payload',
      '  OrderAPI -> Repository : save(order)',
      '  Repository --> OrderAPI : ok',
      'end',
      'OrderAPI --> Client : 201 Created',
      '@enduml',
      '',
    ].join('\n'),
  },
  // Negative validation showcases
  {
    id: 'neg-inherit-cycle',
    titleRu: '[Тест] Цикл наследования',
    descriptionRu: 'Демонстрация диагностики UML-INHERIT-CYCLE (A -> B -> A).',
    format: 'tikz-uml',
    kind: 'class',
    suggestedFilename: 'neg_inherit_cycle.tex',
    isNegativeDemo: true,
    expectedDiagnosticCodes: ['UML-INHERIT-CYCLE'],
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{pgf-umlcd}',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '  \\begin{class}{NodeA}{0,0}',
      '    \\inherit{NodeB}',
      '  \\end{class}',
      '  \\begin{class}{NodeB}{5,0}',
      '    \\inherit{NodeA}',
      '  \\end{class}',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'neg-interface-inherit-class',
    titleRu: '[Тест] Интерфейс наследует класс',
    descriptionRu: 'Демонстрация UML-INTERFACE-INHERIT-CLASS.',
    format: 'tikz-uml',
    kind: 'class',
    suggestedFilename: 'neg_interface_inherit_class.tex',
    isNegativeDemo: true,
    expectedDiagnosticCodes: ['UML-INTERFACE-INHERIT-CLASS'],
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{pgf-umlcd}',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '  \\begin{class}{ConcreteBase}{0,0}',
      '    \\operation{+ run() : void}',
      '  \\end{class}',
      '  \\begin{interface}{IBadContract}{5,0}',
      '    \\inherit{ConcreteBase}',
      '  \\end{interface}',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
  {
    id: 'neg-unsafe-plantuml',
    titleRu: '[Тест] Небезопасная директива .puml',
    descriptionRu: 'Демонстрация UML-UNSAFE-DIRECTIVE (!include / !import).',
    format: 'plantuml',
    kind: 'class',
    suggestedFilename: 'neg_unsafe_directive.puml',
    isNegativeDemo: true,
    expectedDiagnosticCodes: ['UML-UNSAFE-DIRECTIVE'],
    source: [
      '@startuml',
      '!include https://example.invalid/evil.puml',
      'class SafeLocal {',
      '  + ping() : void',
      '}',
      '@enduml',
      '',
    ].join('\n'),
  },
  {
    id: 'neg-generic-flowchart',
    titleRu: '[Тест] Обычная блок-схема',
    descriptionRu: 'Демонстрация UML-GENERIC-FLOWCHART-REJECTED.',
    format: 'tikz-uml',
    kind: 'class',
    suggestedFilename: 'neg_generic_flowchart.tex',
    isNegativeDemo: true,
    expectedDiagnosticCodes: ['UML-GENERIC-FLOWCHART-REJECTED'],
    source: [
      '\\documentclass[tikz,border=6pt]{standalone}',
      '\\usepackage{tikz}',
      '\\begin{document}',
      '\\begin{tikzpicture}',
      '  \\node[draw, rectangle] (BoxA) at (0,0) {Step 1};',
      '  \\node[draw, rectangle] (BoxB) at (3,0) {Step 2};',
      '  \\draw[->] (BoxA) -- (BoxB);',
      '\\end{tikzpicture}',
      '\\end{document}',
      '',
    ].join('\n'),
  },
];

// ============================================================================
// Russian F1 Catalog — 14 cards
// ============================================================================

export const UML_F1_CATALOG: readonly UmlF1Entry[] = [
  {
    id: 'f1-umlcd-classifiers',
    titleRu: 'pgf-umlcd: классы, абстрактные классы и интерфейсы',
    category: 'pgf-umlcd',
    syntax: '\\begin{class|abstractclass|interface}[text width=...]{Name}{x,y} ... \\end{...}',
    summaryRu: 'Базовые классификаторы UML 2.5 в пакете pgf-umlcd v0.3 (XeLaTeX).',
    detailsRu: 'Указывайте ширину через [text width=4.2cm] и уникальные координаты {x,y}. Имена классификаторов проверяются на дубликаты.',
    example: '\\begin{class}[text width=4cm]{OrderService}{0,0}\n\\end{class}',
  },
  {
    id: 'f1-umlcd-members',
    titleRu: 'pgf-umlcd: атрибуты и операции (+, -, #)',
    category: 'pgf-umlcd',
    syntax: '\\attribute{- field : Type} | \\operation{+ method() : Ret}',
    summaryRu: 'Видимость членов класса и экранирование символов в TeX.',
    detailsRu: 'Используйте + (public), - (private), # (protected). Символы _ и # в подписях обязательно экранируйте как \\_ и \\#.',
    example: '\\attribute{- timeoutMs : int}\n\\operation{+ submit() : void}',
  },
  {
    id: 'f1-umlcd-inherit-implement',
    titleRu: 'pgf-umlcd: наследование и реализация',
    category: 'pgf-umlcd',
    syntax: '\\inherit{BaseClass} | \\implement{IInterface}',
    summaryRu: 'Обобщение и реализация интерфейса внутри блока классификатора.',
    detailsRu: 'Запрещены циклы наследования и наследование интерфейса от конкретного класса (проверяется валидатором ST-UML).',
    example: '\\inherit{BaseService}\n\\implement{IRepository}',
  },
  {
    id: 'f1-umlcd-comp-aggr',
    titleRu: 'pgf-umlcd: композиция и агрегация',
    category: 'pgf-umlcd',
    syntax: '\\composition{Whole}{role}{mult}{Part}',
    summaryRu: 'Отношения «часть-целое» с кратностью (1, 0..1, 1..*, *).',
    detailsRu: 'Композиция (закрашенный ромб) выражает сильное владение жизненным циклом; агрегация (пустой ромб) — слабое включение.',
    example: '\\composition{OrderService}{lines}{1..*}{OrderLine}',
  },
  {
    id: 'f1-umlcd-association',
    titleRu: 'pgf-umlcd: ассоциации и направленные связи',
    category: 'pgf-umlcd',
    syntax: '\\association{A}{r1}{m1}{B}{r2}{m2} | \\unidirectionalAssociation{A}{r}{m}{B}',
    summaryRu: 'Обычные и однонаправленные ассоциации между классификаторами.',
    detailsRu: 'Оба конца связи должны ссылаться на объявленные классификаторы, иначе появится ошибка UML-DANGLING-TARGET.',
    example: '\\unidirectionalAssociation{OrderService}{repo}{1}{IRepository}',
  },
  {
    id: 'f1-umlsd-lifelines',
    titleRu: 'pgf-umlsd: участники и линии жизни',
    category: 'pgf-umlsd',
    syntax: '\\newthread{id}{Label} | \\newinst[shift]{id}{Label}',
    summaryRu: 'Объявление активного потока и пассивных экземпляров в pgf-umlsd v0.7.',
    detailsRu: 'Первый параметр задаёт уникальный идентификатор, используемый в блоках call/messcall; необязательный [shift] задаёт шаг в см.',
    example: '\\newthread{client}{Client}\n\\newinst[1.8]{api}{OrderAPI}',
  },
  {
    id: 'f1-umlsd-call-sdblock',
    titleRu: 'pgf-umlsd: синхронные вызовы и блоки sdblock',
    category: 'pgf-umlsd',
    syntax: '\\begin{call}{from}{msg}{to}{ret} ... \\end{call}',
    summaryRu: 'Вложенные вызовы и комбинированные фрагменты alt / opt / loop.',
    detailsRu: 'Каждый вызов должен быть корректно закрыт \\end{call}. Блок \\begin{sdblock}{alt}{[guard]} группирует условные ветки.',
    example: '\\begin{sdblock}{alt}{[valid]}\n  \\begin{call}{api}{save()}{repo}{ok}\\end{call}\n\\end{sdblock}',
  },
  {
    id: 'f1-uml25-stereotypes',
    titleRu: 'UML 2.5: стереотипы Component / Use Case / State / Activity',
    category: 'uml25',
    syntax: '<<component>>, <<node>>, <<include>>, <<extend>>, [guard]',
    summaryRu: 'Семантика не-классовых диаграмм UML 2.5 в TikZ и PlantUML.',
    detailsRu: 'Обычные прямоугольники со стрелками без UML-ключевых слов или стереотипов отклоняются как не-UML блок-схема.',
    example: '\\node[umlcomponent] (Api) {<<component>>\\\\OrderApi};',
  },
  {
    id: 'f1-plantuml-sandbox',
    titleRu: 'PlantUML SANDBOX (.puml)',
    category: 'plantuml',
    syntax: '@startuml ... @enduml',
    summaryRu: 'Явный альтернативный движок с локальным изолированным выполнением.',
    detailsRu: 'Автоматический откат с XeLaTeX на PlantUML запрещён. Внешние директивы !include/!import/%load_json блокируются политикой доверия.',
    example: '@startuml\nclass Order {\n  + total() : double\n}\n@enduml',
  },
  {
    id: 'f1-val-inherit-cycle',
    titleRu: 'UML-INHERIT-CYCLE',
    category: 'validation',
    syntax: 'DFS cycle check on inherit / implement edges',
    summaryRu: 'Обнаружен цикл в иерархии наследования или реализации.',
    detailsRu: 'Класс или интерфейс не может прямо или косвенно наследовать сам себя. Удалите замыкающую связь \\inherit или --|>.',
    example: 'NodeA -> NodeB -> NodeA',
  },
  {
    id: 'f1-val-iface-inherit-class',
    titleRu: 'UML-INTERFACE-INHERIT-CLASS',
    category: 'validation',
    syntax: 'interface --|> class (запрещено)',
    summaryRu: 'Интерфейс не имеет права наследовать конкретный или абстрактный класс.',
    detailsRu: 'В UML 2.5 интерфейс может расширять только другой интерфейс, а класс реализует интерфейс через \\implement или ..|>.',
    example: '\\begin{interface}{IBad}{0,0}\\inherit{ConcreteBase}\\end{interface}',
  },
  {
    id: 'f1-val-dangling-duplicate',
    titleRu: 'UML-DANGLING-TARGET и UML-DUPLICATE-CLASSIFIER',
    category: 'validation',
    syntax: 'ссылка на неизвестный id или повторное объявление',
    summaryRu: 'Контроль целостности графа элементов UML.',
    detailsRu: 'Используйте атомарное переименование в Инспекторе, чтобы синхронно обновлять объявление и все ссылки в отношениях.',
    example: '\\composition{OrderService}{lines}{1..*}{MissingClass}',
  },
  {
    id: 'f1-val-actor-include',
    titleRu: 'UML-USECASE-ACTOR-INCLUDE',
    category: 'validation',
    syntax: 'actor ..> actor : <<include>> (запрещено)',
    summaryRu: 'Отношение <<include>> допустимо между прецедентами, но не между актёрами.',
    detailsRu: 'Связь <<include>> моделирует обязательное включение одного варианта использования в другой. Для актёров используйте обобщение.',
    example: 'Customer ..> Admin : <<include>>',
  },
  {
    id: 'f1-val-unsafe-flowchart',
    titleRu: 'UML-UNSAFE-DIRECTIVE и UML-GENERIC-FLOWCHART-REJECTED',
    category: 'validation',
    syntax: '!include / !import / %load_json | plain \\node + \\draw',
    summaryRu: 'Защита безопасности PlantUML и отказ от псевдо-UML блок-схем.',
    detailsRu: 'Внешние подключения файлов и URL в .puml запрещены. Простые прямоугольники без UML-семантики не принимаются как UML-диаграмма.',
    example: '!include https://example.invalid/evil.puml',
  },
];

// ============================================================================
// Helpers: comments, EOL, escaping, line index
// ============================================================================

function stripLineComment(line: string, format: UmlSourceFormat): string {
  if (format === 'plantuml') {
    const idx = line.indexOf("'");
    return idx >= 0 ? line.slice(0, idx) : line;
  }
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '%' && (i === 0 || line[i - 1] !== '\\')) {
      return line.slice(0, i);
    }
  }
  return line;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function escapeTikzUmlLabel(text: string): string {
  // Escape bare `_` and `#` that are not already preceded by `\`.
  return text.replace(/(?<!\\)([_#])/g, '\\$1');
}

function splitLinesWithOffsets(source: string): Array<{
  line: number;
  start: number;
  end: number;
  text: string;
}> {
  const result: Array<{ line: number; start: number; end: number; text: string }> = [];
  let pos = 0;
  let line = 1;
  while (pos <= source.length) {
    const nl = source.indexOf('\n', pos);
    const rawEnd = nl === -1 ? source.length : nl;
    const contentEnd = rawEnd > pos && source[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
    result.push({ line, start: pos, end: contentEnd, text: source.slice(pos, contentEnd) });
    if (nl === -1) break;
    pos = nl + 1;
    line++;
  }
  return result;
}

function isSpecialPseudoNode(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === '*' || lower === 'start' || lower === 'end' || lower === 'initial' || lower === 'final';
}

function parseVisibilityAndSig(raw: string): {
  visibility: '+' | '-' | '#' | '~' | '';
  signature: string;
} {
  const trimmed = raw.trim();
  const first = trimmed[0];
  if (first === '+' || first === '-' || first === '#' || first === '~') {
    return { visibility: first, signature: trimmed.slice(1).trim() };
  }
  return { visibility: '', signature: trimmed };
}

// ============================================================================
// Parser: parseUmlModel
// ============================================================================

export function parseUmlModel(
  source: string,
  format: UmlSourceFormat,
  kind: UmlDiagramKind
): UmlModel {
  const lines = splitLinesWithOffsets(source);
  const elements: UmlElement[] = [];
  const relations: UmlRelation[] = [];
  let hasUmlKeywordsOrStereotypes = false;
  let relSeq = 1;

  const pushRelation = (
    relKind: UmlRelationKind,
    from: string,
    to: string,
    line: number,
    label?: string
  ) => {
    const f = from.trim();
    const t = to.trim();
    if (!f || !t) return;
    relations.push({
      id: `rel-${relSeq++}`,
      kind: relKind,
      from: f,
      to: t,
      ...(label !== undefined && label.trim() ? { label: label.trim() } : {}),
      line,
    });
  };

  if (format === 'tikz-uml') {
    const hasPkgOrEnv =
      /\\usepackage(?:\[[^\]]*\])?\{(?:pgf-umlcd|pgf-umlsd|tikz-uml)\}/.test(source) ||
      /\\begin\{(?:class|abstractclass|interface|sequencediagram|umlclass|umlactor|umlusecase|umlcomponent|umlstate)\}/.test(
        source
      );
    const hasStereotype =
      /<<\s*(?:component|node|interface|include|extend|actor|usecase|stereotype|artifact|database)\s*>>/i.test(
        source
      ) ||
      /«\s*(?:component|node|interface|include|extend|actor|usecase|stereotype)\s*»/i.test(source) ||
      /\\langle\\!\\langle\s*(?:component|node|interface|include|extend|actor|usecase|stereotype)\s*\\rangle\\!\\rangle/i.test(
        source
      ) ||
      /\\node\[\s*(?:umlcomponent|umlnode|usecase|actor|state|action|decision)\b/i.test(source);
    hasUmlKeywordsOrStereotypes = hasPkgOrEnv || hasStereotype;

    let currentClassifier: UmlElement | null = null;
    const nodeLabelsById = new Map<string, string>();

    for (const entry of lines) {
      const code = stripLineComment(entry.text, 'tikz-uml');
      if (!code.trim()) continue;

      // pgf-umlcd class/abstractclass/interface begin
      let restCode = code;
      const clsBegin = code.match(
        /\\begin\{(class|abstractclass|interface)\}(?:\[[^\]]*\])?\{([^}]+)\}(.*)$/
      );
      if (clsBegin) {
        hasUmlKeywordsOrStereotypes = true;
        const elKind = clsBegin[1] as UmlElementKind;
        const name = clsBegin[2].trim();
        const el: UmlElement = {
          id: name,
          name,
          kind: elKind,
          line: entry.line,
          members: [],
        };
        elements.push(el);
        currentClassifier = el;
        restCode = clsBegin[3] ?? '';
        if (!restCode.trim()) continue;
      }

      if (currentClassifier) {
        const inhRe = /\\inherit\{([^}]+)\}/g;
        let m: RegExpExecArray | null;
        while ((m = inhRe.exec(restCode)) !== null) {
          pushRelation('inherit', currentClassifier.name, m[1], entry.line);
        }
        const impRe = /\\implement\{([^}]+)\}/g;
        while ((m = impRe.exec(restCode)) !== null) {
          pushRelation('implement', currentClassifier.name, m[1], entry.line);
        }
        const attrRe = /\\attribute\{([^}]+)\}/g;
        while ((m = attrRe.exec(restCode)) !== null) {
          const parsed = parseVisibilityAndSig(m[1]);
          currentClassifier.members.push({
            kind: 'attribute',
            visibility: parsed.visibility,
            signature: parsed.signature,
            line: entry.line,
          });
        }
        const opRe = /\\operation\{([^}]+)\}/g;
        while ((m = opRe.exec(restCode)) !== null) {
          const parsed = parseVisibilityAndSig(m[1]);
          currentClassifier.members.push({
            kind: 'operation',
            visibility: parsed.visibility,
            signature: parsed.signature,
            line: entry.line,
          });
        }
        if (/\\end\{(class|abstractclass|interface)\}/.test(restCode)) {
          currentClassifier.endLine = entry.line;
          currentClassifier = null;
          continue;
        }
      }

      // pgf-umlcd relations outside class blocks
      const comp = code.match(/\\composition\{([^}]+)\}\{([^}]*)\}\{([^}]*)\}\{([^}]+)\}/);
      if (comp) {
        hasUmlKeywordsOrStereotypes = true;
        pushRelation('composition', comp[1], comp[4], entry.line, `${comp[2]} ${comp[3]}`.trim());
      }
      const aggr = code.match(/\\aggregation\{([^}]+)\}\{([^}]*)\}\{([^}]*)\}\{([^}]+)\}/);
      if (aggr) {
        hasUmlKeywordsOrStereotypes = true;
        pushRelation('aggregation', aggr[1], aggr[4], entry.line, `${aggr[2]} ${aggr[3]}`.trim());
      }
      const assoc6 = code.match(
        /\\association\{([^}]+)\}\{([^}]*)\}\{([^}]*)\}\{([^}]+)\}\{([^}]*)\}\{([^}]*)\}/
      );
      if (assoc6) {
        hasUmlKeywordsOrStereotypes = true;
        pushRelation('association', assoc6[1], assoc6[4], entry.line, `${assoc6[2]} ${assoc6[3]}`.trim());
      }
      const uni = code.match(
        /\\unidirectionalAssociation\{([^}]+)\}\{([^}]*)\}\{([^}]*)\}\{([^}]+)\}/
      );
      if (uni) {
        hasUmlKeywordsOrStereotypes = true;
        pushRelation('association', uni[1], uni[4], entry.line, `${uni[2]} ${uni[3]}`.trim());
      }

      // pgf-umlsd lifelines and calls
      const thr = code.match(/\\new(?:thread|inst)(?:\[[^\]]*\])?\{([^}]+)\}\{([^}]+)\}/);
      if (thr) {
        hasUmlKeywordsOrStereotypes = true;
        const id = thr[1].trim();
        const label = thr[2].trim();
        elements.push({ id, name: id, label, kind: 'participant', line: entry.line, members: [] });
      }
      const call = code.match(
        /\\begin\{(?:call|messcall)\}(?:\[[^\]]*\])?\{([^}]+)\}\{([^}]*)\}\{([^}]+)\}/
      );
      if (call) {
        hasUmlKeywordsOrStereotypes = true;
        pushRelation('call', call[1], call[3], entry.line, call[2]);
      }

      // TikZ UML nodes (component, node, usecase, actor, state, action, decision)
      const nodeMatch = code.match(/\\node(?:\[([^\]]*)\])?\s*\(([^)]+)\)(?:[^{]*)\{([^}]*)\}/);
      if (nodeMatch) {
        const opts = (nodeMatch[1] ?? '').toLowerCase();
        const id = nodeMatch[2].trim();
        const rawBody = nodeMatch[3].trim();
        let elKind: UmlElementKind | null = null;
        if (opts.includes('umlcomponent') || /component/i.test(rawBody) && /<<|«|langle/.test(rawBody)) {
          elKind = 'component';
        } else if (opts.includes('umlnode') || /node/i.test(rawBody) && /<<|«|langle/.test(rawBody)) {
          elKind = 'node';
        } else if (opts.includes('usecase')) {
          elKind = 'usecase';
        } else if (opts.includes('actor')) {
          elKind = 'actor';
        } else if (opts.includes('state')) {
          elKind = 'state';
        } else if (opts.includes('action')) {
          elKind = 'action';
        } else if (opts.includes('decision')) {
          elKind = 'decision';
        }
        if (elKind) {
          hasUmlKeywordsOrStereotypes = true;
          const actorNameMatch = opts.match(/actor=([^,\]]+)/);
          const cleanLabel =
            elKind === 'actor' && actorNameMatch
              ? actorNameMatch[1].trim()
              : rawBody.replace(/\\[a-zA-Z]+/g, ' ').replace(/\s+/g, ' ').trim() || id;
          nodeLabelsById.set(id, cleanLabel);
          elements.push({
            id,
            name: id,
            label: cleanLabel,
            kind: elKind,
            line: entry.line,
            members: [],
          });
        }
      }

      // TikZ \draw relations between (A) and (B)
      const drawMatch = code.match(
        /\\draw(?:\[([^\]]*)\])?\s*\(([^)]+)\)\s*(?:--|\|-|-\|)\s*(?:node(?:\[[^\]]*\])?\{([^}]*)\}\s*)?\(([^)]+)\)/
      );
      if (drawMatch) {
        const from = drawMatch[2].trim();
        const to = drawMatch[4].trim();
        const coordRe = /^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/;
        if (!coordRe.test(from) && !coordRe.test(to)) {
          const opts = (drawMatch[1] ?? '').toLowerCase();
          const labelRaw = (drawMatch[3] ?? '').trim();
          let relKind: UmlRelationKind = kind === 'state' || kind === 'activity' ? 'transition' : 'association';
          if (/\binclude\b/i.test(labelRaw) || opts.includes('inc')) {
            relKind = 'include';
            hasUmlKeywordsOrStereotypes = true;
          } else if (/\bextend\b/i.test(labelRaw) || opts.includes('ext')) {
            relKind = 'extend';
            hasUmlKeywordsOrStereotypes = true;
          } else if (opts.includes('trans') || opts.includes('flow')) {
            relKind = 'transition';
          }
          pushRelation(relKind, from, to, entry.line, labelRaw);
        }
      }
    }
  } else {
    // PlantUML format
    let currentClassifier: UmlElement | null = null;
    for (const entry of lines) {
      const code = stripLineComment(entry.text, 'plantuml').trim();
      if (!code) continue;
      if (/^@startuml\b|^@enduml\b/i.test(code)) {
        hasUmlKeywordsOrStereotypes = true;
        continue;
      }

      if (currentClassifier) {
        if (code === '}') {
          currentClassifier.endLine = entry.line;
          currentClassifier = null;
          continue;
        }
        const parsed = parseVisibilityAndSig(code);
        const isOp = parsed.signature.includes('(');
        currentClassifier.members.push({
          kind: isOp ? 'operation' : 'attribute',
          visibility: parsed.visibility,
          signature: parsed.signature,
          line: entry.line,
        });
        continue;
      }

      const clsMatch = code.match(
        /^(abstract\s+class|class|interface|component|node|state|actor|participant|usecase)\s+(?:"([^"]+)"\s+as\s+)?([A-Za-z_][\w]*)\s*(\{)?/i
      );
      if (clsMatch) {
        hasUmlKeywordsOrStereotypes = true;
        const kw = clsMatch[1].toLowerCase().replace(/\s+/g, '');
        const elKind = (kw === 'abstractclass' ? 'abstractclass' : kw) as UmlElementKind;
        const id = clsMatch[3].trim();
        const label = clsMatch[2]?.trim() || id;
        const el: UmlElement = { id, name: id, label, kind: elKind, line: entry.line, members: [] };
        elements.push(el);
        if (clsMatch[4] === '{' && !code.includes('}')) {
          currentClassifier = el;
        } else if (clsMatch[4] === '{' && code.includes('}')) {
          el.endLine = entry.line;
        }
        continue;
      }

      // PlantUML relations
      const relMatch = code.match(
        /^([A-Za-z_][\w]*)\s*(<\|--|\|\.\.|--\|>|\.\.\|>|\*--|o--|--\*|--o|-->|->|\.\.>|--)\s*([A-Za-z_][\w]*)(?:\s*:\s*(.*))?$/
      );
      if (relMatch) {
        hasUmlKeywordsOrStereotypes = true;
        const rawFrom = relMatch[1];
        const op = relMatch[2];
        const rawTo = relMatch[3];
        const label = relMatch[4]?.trim();
        if (op === '--|>') pushRelation('inherit', rawFrom, rawTo, entry.line, label);
        else if (op === '<|--') pushRelation('inherit', rawTo, rawFrom, entry.line, label);
        else if (op === '..|>') pushRelation('implement', rawFrom, rawTo, entry.line, label);
        else if (op === '*--') pushRelation('composition', rawFrom, rawTo, entry.line, label);
        else if (op === '--*') pushRelation('composition', rawTo, rawFrom, entry.line, label);
        else if (op === 'o--') pushRelation('aggregation', rawFrom, rawTo, entry.line, label);
        else if (op === '--o') pushRelation('aggregation', rawTo, rawFrom, entry.line, label);
        else if (op === '..>') {
          const rk: UmlRelationKind =
            label && /<<\s*include\s*>>|«\s*include\s*»/i.test(label)
              ? 'include'
              : label && /<<\s*extend\s*>>|«\s*extend\s*»/i.test(label)
                ? 'extend'
                : 'association';
          pushRelation(rk, rawFrom, rawTo, entry.line, label);
        } else if (op === '->') {
          pushRelation(kind === 'sequence' ? 'call' : 'association', rawFrom, rawTo, entry.line, label);
        } else {
          pushRelation(kind === 'sequence' ? 'call' : 'association', rawFrom, rawTo, entry.line, label);
        }
      }
    }
  }

  return { format, kind, elements, relations, hasUmlKeywordsOrStereotypes };
}

// ============================================================================
// Validator: validateUmlSemantics (7 required UML-* codes)
// ============================================================================

export function validateUmlSemantics(
  source: string,
  format: UmlSourceFormat,
  kind: UmlDiagramKind
): UmlDiagnostic[] {
  const diagnostics: UmlDiagnostic[] = [];
  const lines = splitLinesWithOffsets(source);

  // 1. UML-UNSAFE-DIRECTIVE (PlantUML)
  if (format === 'plantuml') {
    const unsafeRe = /^\s*(!include(?:url|sub)?|!import)\b|%load_json\b/i;
    for (const entry of lines) {
      const code = stripLineComment(entry.text, 'plantuml');
      const m = code.match(unsafeRe);
      if (m) {
        diagnostics.push({
          code: 'UML-UNSAFE-DIRECTIVE',
          severity: 'error',
          line: entry.line,
          messageRu: `Запрещённая директива PlantUML SANDBOX: «${m[0].trim()}». Внешние включения отключены.`,
        });
      }
    }
  }

  const model = parseUmlModel(source, format, kind);

  // 2. UML-GENERIC-FLOWCHART-REJECTED
  const hasPlainFlowchartShapes =
    format === 'tikz-uml'
      ? /\\node\b/.test(source) && /\\draw\b/.test(source)
      : /\brectangle\b/i.test(source) && /->/.test(source);
  if (
    !model.hasUmlKeywordsOrStereotypes &&
    model.elements.length === 0 &&
    hasPlainFlowchartShapes
  ) {
    diagnostics.push({
      code: 'UML-GENERIC-FLOWCHART-REJECTED',
      severity: 'error',
      line: 1,
      messageRu:
        'Обнаружена обычная блок-схема без пакетов/ключевых слов/стереотипов UML 2.5. Такая диаграмма отклоняется как не-UML.',
    });
  }

  // 3. UML-DUPLICATE-CLASSIFIER
  const byId = new Map<string, UmlElement>();
  for (const el of model.elements) {
    const prev = byId.get(el.id);
    if (prev) {
      diagnostics.push({
        code: 'UML-DUPLICATE-CLASSIFIER',
        severity: 'error',
        line: el.line,
        elementId: el.id,
        messageRu: `Дубликат элемента UML «${el.id}» (первое объявление на строке ${prev.line}).`,
      });
    } else {
      byId.set(el.id, el);
    }
  }

  // 4. UML-DANGLING-TARGET
  for (const rel of model.relations) {
    if (!isSpecialPseudoNode(rel.from) && !byId.has(rel.from)) {
      diagnostics.push({
        code: 'UML-DANGLING-TARGET',
        severity: 'error',
        line: rel.line,
        elementId: rel.from,
        messageRu: `Отношение ссылается на необъявленный источник «${rel.from}».`,
      });
    }
    if (!isSpecialPseudoNode(rel.to) && !byId.has(rel.to)) {
      diagnostics.push({
        code: 'UML-DANGLING-TARGET',
        severity: 'error',
        line: rel.line,
        elementId: rel.to,
        messageRu: `Отношение ссылается на необъявленную цель «${rel.to}».`,
      });
    }
  }

  // 5. UML-INTERFACE-INHERIT-CLASS
  for (const rel of model.relations) {
    if (rel.kind !== 'inherit') continue;
    const fromEl = byId.get(rel.from);
    const toEl = byId.get(rel.to);
    if (
      fromEl &&
      toEl &&
      fromEl.kind === 'interface' &&
      (toEl.kind === 'class' || toEl.kind === 'abstractclass')
    ) {
      diagnostics.push({
        code: 'UML-INTERFACE-INHERIT-CLASS',
        severity: 'error',
        line: rel.line,
        elementId: fromEl.id,
        messageRu: `Интерфейс «${fromEl.id}» не может наследовать класс «${toEl.id}» (нарушение UML 2.5).`,
      });
    }
  }

  // 6. UML-USECASE-ACTOR-INCLUDE
  for (const rel of model.relations) {
    if (rel.kind !== 'include') continue;
    const fromEl = byId.get(rel.from);
    const toEl = byId.get(rel.to);
    if (fromEl && toEl && fromEl.kind === 'actor' && toEl.kind === 'actor') {
      diagnostics.push({
        code: 'UML-USECASE-ACTOR-INCLUDE',
        severity: 'error',
        line: rel.line,
        elementId: fromEl.id,
        messageRu: `Актёр «${fromEl.id}» не может иметь отношение <<include>> к актёру «${toEl.id}».`,
      });
    }
  }

  // 7. UML-INHERIT-CYCLE (DFS on inherit/implement edges)
  const adj = new Map<string, Array<{ to: string; line: number }>>();
  for (const rel of model.relations) {
    if (rel.kind === 'inherit' || rel.kind === 'implement') {
      const list = adj.get(rel.from) ?? [];
      list.push({ to: rel.to, line: rel.line });
      adj.set(rel.from, list);
    }
  }
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const reportedCycles = new Set<string>();
  const stack: string[] = [];

  const dfs = (node: string) => {
    color.set(node, 1);
    stack.push(node);
    for (const edge of adj.get(node) ?? []) {
      const st = color.get(edge.to) ?? 0;
      if (st === 1) {
        const idx = stack.indexOf(edge.to);
        const cycleNodes = [...stack.slice(idx), edge.to];
        const cycleKey = [...cycleNodes.slice(0, -1)].sort().join('|');
        if (!reportedCycles.has(cycleKey)) {
          reportedCycles.add(cycleKey);
          diagnostics.push({
            code: 'UML-INHERIT-CYCLE',
            severity: 'error',
            line: edge.line,
            elementId: node,
            messageRu: `Обнаружен цикл наследования/реализации: ${cycleNodes.join(' → ')}.`,
          });
        }
      } else if (st === 0) {
        dfs(edge.to);
      }
    }
    stack.pop();
    color.set(node, 2);
  };

  for (const node of adj.keys()) {
    if ((color.get(node) ?? 0) === 0) {
      dfs(node);
    }
  }

  return diagnostics;
}

// ============================================================================
// ME-L3 Source-preserving patch operations
// ============================================================================

export function renameUmlElementInSource(
  source: string,
  format: UmlSourceFormat,
  oldName: string,
  newName: string
): UmlPatchResult {
  const from = oldName.trim();
  const to = newName.trim();
  if (!from || !to) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Переименование отменено',
      errorRu: 'Укажите непустое старое и новое имя элемента UML.',
    };
  }
  if (from === to) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Без изменений',
      errorRu: 'Новое имя совпадает с текущим.',
    };
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(to)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Некорректное имя',
      errorRu: 'Имя идентификатора UML должно содержать только латинские буквы, цифры и «_».',
    };
  }

  const lines = splitLinesWithOffsets(source);
  const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(from)}(?![A-Za-z0-9_])`, 'g');
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (const entry of lines) {
    const code = stripLineComment(entry.text, format);
    if (!code.trim()) continue;
    // Skip preamble / non-UML lines in tikz-uml
    if (
      format === 'tikz-uml' &&
      /^\s*\\(?:documentclass|usepackage|usetikzlibrary)\b/.test(code)
    ) {
      continue;
    }
    const maxOffset = code.length;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) {
      if (m.index >= maxOffset) break;
      // Avoid replacing LaTeX macro names like \OrderService
      if (format === 'tikz-uml' && m.index > 0 && code[m.index - 1] === '\\') {
        continue;
      }
      replacements.push({
        start: entry.start + m.index,
        end: entry.start + m.index + from.length,
        text: to,
      });
    }
  }

  if (replacements.length === 0) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Элемент не найден',
      errorRu: `Элемент «${from}» не найден в коде (вне комментариев).`,
    };
  }

  // Collapse into a single minimal CheckedSourcePatch span so inversePatch restores exact bytes!
  const firstStart = replacements[0].start;
  const lastEnd = replacements[replacements.length - 1].end;
  let rebuilt = '';
  let cursor = firstStart;
  for (const r of replacements) {
    rebuilt += source.slice(cursor, r.start) + r.text;
    cursor = r.end;
  }
  rebuilt += source.slice(cursor, lastEnd);

  const patch = applyCheckedSourcePatch(source, {
    startOffset: firstStart,
    endOffset: lastEnd,
    replacement: rebuilt,
    lineEndingPolicy: 'exact',
    descriptionRu: `Переименование UML-элемента «${from}» → «${to}» (${replacements.length} вхождений)`,
  });

  if (!patch.ok) {
    return { ok: false, nextSource: source, summaryRu: patch.descriptionRu, errorRu: patch.errorRu };
  }
  return {
    ok: true,
    nextSource: patch.nextSource,
    inversePatch: patch.inversePatch,
    summaryRu: patch.descriptionRu,
    changedStartLine: patch.changedStartLine,
    changedEndLine: patch.changedEndLine,
    byteDelta: patch.byteDelta,
  };
}

export function insertUmlMemberInClass(
  source: string,
  format: UmlSourceFormat,
  className: string,
  memberKind: 'attribute' | 'operation',
  visibility: '+' | '-' | '#',
  signature: string
): UmlPatchResult {
  const cls = className.trim();
  const sig = signature.trim();
  if (!cls || !sig) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Вставка отменена',
      errorRu: 'Укажите имя класса и сигнатуру члена.',
    };
  }
  if (/[\r\n]/.test(cls) || /[\r\n]/.test(sig)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Вставка отменена',
      errorRu: 'Имя класса и сигнатура члена не должны содержать переводы строк.',
    };
  }

  const eol = detectDocumentLineEnding(source);
  const lines = splitLinesWithOffsets(source);

  if (format === 'tikz-uml') {
    const safeSig = escapeTikzUmlLabel(sig);
    const beginRe = new RegExp(
      `\\\\begin\\{(class|abstractclass|interface)\\}(?:\\[[^\\]]*\\])?\\{${escapeRegExp(cls)}\\}`
    );
    let activeEnv: string | null = null;
    for (const entry of lines) {
      const code = stripLineComment(entry.text, 'tikz-uml');
      if (!activeEnv) {
        const bm = code.match(beginRe);
        if (bm) activeEnv = bm[1];
        continue;
      }
      const endRe = new RegExp(`^(\\s*)\\\\end\\{${activeEnv}\\}`);
      const em = code.match(endRe);
      if (em) {
        const indent = `${em[1]}  `;
        const macro = memberKind === 'attribute' ? '\\attribute' : '\\operation';
        const insertLine = `${indent}${macro}{${visibility} ${safeSig}}${eol}`;
        const patch = applyCheckedSourcePatch(source, {
          startOffset: entry.start,
          endOffset: entry.start,
          replacement: insertLine,
          lineEndingPolicy: 'exact',
          descriptionRu: `Добавлен ${memberKind === 'attribute' ? 'атрибут' : 'метод'} «${visibility} ${sig}» в ${cls}`,
        });
        if (!patch.ok) {
          return { ok: false, nextSource: source, summaryRu: patch.descriptionRu, errorRu: patch.errorRu };
        }
        return {
          ok: true,
          nextSource: patch.nextSource,
          inversePatch: patch.inversePatch,
          summaryRu: patch.descriptionRu,
          changedStartLine: patch.changedStartLine,
          changedEndLine: patch.changedEndLine,
          byteDelta: patch.byteDelta,
        };
      }
    }
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Класс не найден',
      errorRu: `Не найден блок class/abstractclass/interface «${cls}» в документе TikZ/UML.`,
    };
  }

  // PlantUML
  const pumlStartRe = new RegExp(
    `^(?:abstract\\s+)?(?:class|interface)\\s+${escapeRegExp(cls)}\\b[^{]*\\{`
  );
  let inside = false;
  for (const entry of lines) {
    const code = stripLineComment(entry.text, 'plantuml').trim();
    if (!inside) {
      if (pumlStartRe.test(code)) {
        if (code.includes('}')) {
          const braceIdx = entry.text.lastIndexOf('}');
          const insertAt = entry.start + braceIdx;
          const insertText = `${eol}  ${visibility} ${sig}${eol}`;
          const patch = applyCheckedSourcePatch(source, {
            startOffset: insertAt,
            endOffset: insertAt,
            replacement: insertText,
            lineEndingPolicy: 'exact',
            descriptionRu: `Добавлен член «${visibility} ${sig}» в ${cls}`,
          });
          if (!patch.ok) {
            return { ok: false, nextSource: source, summaryRu: patch.descriptionRu, errorRu: patch.errorRu };
          }
          return {
            ok: true,
            nextSource: patch.nextSource,
            inversePatch: patch.inversePatch,
            summaryRu: patch.descriptionRu,
            changedStartLine: patch.changedStartLine,
            changedEndLine: patch.changedEndLine,
            byteDelta: patch.byteDelta,
          };
        }
        inside = true;
      }
      continue;
    }
    if (code === '}') {
      const insertText = `  ${visibility} ${sig}${eol}`;
      const patch = applyCheckedSourcePatch(source, {
        startOffset: entry.start,
        endOffset: entry.start,
        replacement: insertText,
        lineEndingPolicy: 'exact',
        descriptionRu: `Добавлен член «${visibility} ${sig}» в ${cls}`,
      });
      if (!patch.ok) {
        return { ok: false, nextSource: source, summaryRu: patch.descriptionRu, errorRu: patch.errorRu };
      }
      return {
        ok: true,
        nextSource: patch.nextSource,
        inversePatch: patch.inversePatch,
        summaryRu: patch.descriptionRu,
        changedStartLine: patch.changedStartLine,
        changedEndLine: patch.changedEndLine,
        byteDelta: patch.byteDelta,
      };
    }
  }
  return {
    ok: false,
    nextSource: source,
    summaryRu: 'Класс не найден',
    errorRu: `Не найден блок class/interface «${cls}» в документе PlantUML.`,
  };
}

export function insertUmlRelationInSource(
  source: string,
  format: UmlSourceFormat,
  relationKind: UmlRelationKind,
  fromName: string,
  toName: string,
  labelOrMultiplicity?: string
): UmlPatchResult {
  const from = fromName.trim();
  const to = toName.trim();
  const lbl = (labelOrMultiplicity ?? '').trim();
  if (!from || !to) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Добавление связи отменено',
      errorRu: 'Укажите источник и цель отношения UML.',
    };
  }
  if (/[\r\n]/.test(from) || /[\r\n]/.test(to) || /[\r\n]/.test(lbl)) {
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Добавление связи отменено',
      errorRu: 'Параметры отношения UML не должны содержать переводы строк.',
    };
  }

  const eol = detectDocumentLineEnding(source);
  const lines = splitLinesWithOffsets(source);

  if (format === 'tikz-uml') {
    const safeLbl = escapeTikzUmlLabel(lbl);
    // inherit / implement belong inside the `from` classifier block if present.
    if (relationKind === 'inherit' || relationKind === 'implement') {
      const beginRe = new RegExp(
        `\\\\begin\\{(class|abstractclass|interface)\\}(?:\\[[^\\]]*\\])?\\{${escapeRegExp(from)}\\}`
      );
      let activeEnv: string | null = null;
      for (const entry of lines) {
        const code = stripLineComment(entry.text, 'tikz-uml');
        if (!activeEnv) {
          const bm = code.match(beginRe);
          if (bm) activeEnv = bm[1];
          continue;
        }
        const endRe = new RegExp(`^(\\s*)\\\\end\\{${activeEnv}\\}`);
        const em = code.match(endRe);
        if (em) {
          const macro = relationKind === 'inherit' ? '\\inherit' : '\\implement';
          const lineText = `${em[1]}  ${macro}{${to}}${eol}`;
          const patch = applyCheckedSourcePatch(source, {
            startOffset: entry.start,
            endOffset: entry.start,
            replacement: lineText,
            lineEndingPolicy: 'exact',
            descriptionRu: `Добавлено отношение ${relationKind}: ${from} → ${to}`,
          });
          if (!patch.ok) {
            return { ok: false, nextSource: source, summaryRu: patch.descriptionRu, errorRu: patch.errorRu };
          }
          return {
            ok: true,
            nextSource: patch.nextSource,
            inversePatch: patch.inversePatch,
            summaryRu: patch.descriptionRu,
            changedStartLine: patch.changedStartLine,
            changedEndLine: patch.changedEndLine,
            byteDelta: patch.byteDelta,
          };
        }
      }
      return {
        ok: false,
        nextSource: source,
        summaryRu: 'Классификатор не найден',
        errorRu: `Для ${relationKind} не найден блок «${from}».`,
      };
    }

    let lineToInsert: string;
    let anchorRe: RegExp;
    if (relationKind === 'composition') {
      lineToInsert = `  \\composition{${from}}{}{${safeLbl || '1..*'}}{${to}}${eol}`;
      anchorRe = /\\end\{tikzpicture\}/;
    } else if (relationKind === 'aggregation') {
      lineToInsert = `  \\aggregation{${from}}{}{${safeLbl || '0..*'}}{${to}}${eol}`;
      anchorRe = /\\end\{tikzpicture\}/;
    } else if (relationKind === 'association') {
      lineToInsert = `  \\association{${from}}{${safeLbl}}{}{${to}}{}{}${eol}`;
      anchorRe = /\\end\{tikzpicture\}/;
    } else if (relationKind === 'call') {
      lineToInsert = `  \\begin{call}{${from}}{${safeLbl || 'call()'}}{${to}}{ok}${eol}  \\end{call}${eol}`;
      anchorRe = /\\end\{sequencediagram\}/;
    } else if (relationKind === 'include') {
      lineToInsert = `  \\draw[inc] (${from}) -- node[above]{\\scriptsize $\\langle\\!\\langle$include$\\rangle\\!\\rangle$} (${to});${eol}`;
      anchorRe = /\\end\{tikzpicture\}/;
    } else if (relationKind === 'extend') {
      lineToInsert = `  \\draw[ext] (${from}) -- node[above]{\\scriptsize $\\langle\\!\\langle$extend$\\rangle\\!\\rangle$} (${to});${eol}`;
      anchorRe = /\\end\{tikzpicture\}/;
    } else {
      lineToInsert = safeLbl
        ? `  \\draw[trans] (${from}) -- node[above]{\\scriptsize ${safeLbl}} (${to});${eol}`
        : `  \\draw[trans] (${from}) -- (${to});${eol}`;
      anchorRe = /\\end\{tikzpicture\}/;
    }

    for (let i = lines.length - 1; i >= 0; i--) {
      const code = stripLineComment(lines[i].text, 'tikz-uml');
      if (anchorRe.test(code)) {
        const patch = applyCheckedSourcePatch(source, {
          startOffset: lines[i].start,
          endOffset: lines[i].start,
          replacement: lineToInsert,
          lineEndingPolicy: 'exact',
          descriptionRu: `Добавлено отношение ${relationKind}: ${from} → ${to}`,
        });
        if (!patch.ok) {
          return { ok: false, nextSource: source, summaryRu: patch.descriptionRu, errorRu: patch.errorRu };
        }
        return {
          ok: true,
          nextSource: patch.nextSource,
          inversePatch: patch.inversePatch,
          summaryRu: patch.descriptionRu,
          changedStartLine: patch.changedStartLine,
          changedEndLine: patch.changedEndLine,
          byteDelta: patch.byteDelta,
        };
      }
    }
    return {
      ok: false,
      nextSource: source,
      summaryRu: 'Точка вставки не найдена',
      errorRu: 'Не найдено закрывающее окружение \\end{tikzpicture} или \\end{sequencediagram}.',
    };
  }

  // PlantUML
  const arrowMap: Record<UmlRelationKind, string> = {
    inherit: '--|>',
    implement: '..|>',
    composition: '*--',
    aggregation: 'o--',
    association: '-->',
    call: '->',
    include: '..>',
    extend: '..>',
    transition: '-->',
  };
  let suffix = lbl ? ` : ${lbl}` : '';
  if (relationKind === 'include') suffix = ` : <<include>>${lbl ? ` ${lbl}` : ''}`;
  if (relationKind === 'extend') suffix = ` : <<extend>>${lbl ? ` ${lbl}` : ''}`;
  const pumlLine = `${from} ${arrowMap[relationKind]} ${to}${suffix}${eol}`;

  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^\s*@enduml\b/i.test(lines[i].text)) {
      const patch = applyCheckedSourcePatch(source, {
        startOffset: lines[i].start,
        endOffset: lines[i].start,
        replacement: pumlLine,
        lineEndingPolicy: 'exact',
        descriptionRu: `Добавлено отношение ${relationKind}: ${from} → ${to}`,
      });
      if (!patch.ok) {
        return { ok: false, nextSource: source, summaryRu: patch.descriptionRu, errorRu: patch.errorRu };
      }
      return {
        ok: true,
        nextSource: patch.nextSource,
        inversePatch: patch.inversePatch,
        summaryRu: patch.descriptionRu,
        changedStartLine: patch.changedStartLine,
        changedEndLine: patch.changedEndLine,
        byteDelta: patch.byteDelta,
      };
    }
  }
  return {
    ok: false,
    nextSource: source,
    summaryRu: 'Точка вставки не найдена',
    errorRu: 'Не найдена директива @enduml.',
  };
}

// ============================================================================
// History stack (Undo / Redo)
// ============================================================================

export function createUmlHistory(
  initialSource: string,
  labelRu = 'Исходное состояние'
): UmlHistoryStack {
  return {
    entries: [{ source: initialSource, labelRu, timestampMs: Date.now() }],
    index: 0,
  };
}

export function pushUmlHistory(
  stack: UmlHistoryStack,
  nextSource: string,
  labelRu: string,
  maxEntries = 100
): UmlHistoryStack {
  const current = stack.entries[stack.index];
  if (current && current.source === nextSource) return stack;
  const sliced = stack.entries.slice(0, stack.index + 1);
  sliced.push({ source: nextSource, labelRu, timestampMs: Date.now() });
  const trimmed = sliced.length > maxEntries ? sliced.slice(sliced.length - maxEntries) : sliced;
  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}

export function canUndoUmlHistory(stack: UmlHistoryStack): boolean {
  return stack.index > 0;
}

export function canRedoUmlHistory(stack: UmlHistoryStack): boolean {
  return stack.index < stack.entries.length - 1;
}

export function undoUmlHistory(stack: UmlHistoryStack): UmlHistoryStack {
  if (!canUndoUmlHistory(stack)) return stack;
  return { ...stack, index: stack.index - 1 };
}

export function redoUmlHistory(stack: UmlHistoryStack): UmlHistoryStack {
  if (!canRedoUmlHistory(stack)) return stack;
  return { ...stack, index: stack.index + 1 };
}

export function currentUmlSource(stack: UmlHistoryStack): string {
  return stack.entries[stack.index]?.source ?? '';
}
