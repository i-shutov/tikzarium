# Волна E: нативная семантика языка TikZ — переменные, якоря/`positioning`, реляционная геометрия и пакеты (2026-12-23)

- **Контекст:** ответ на обратную связь владельца: *"и нет логики tikz пакетов и языка в редакторе. Привязки объектов, выравнивания, через понятие TikZ. Геометрические точки через взаимодействия элементов (пересечения, перпендикуляры, дуги,...). работа с переменными. только тупые физические размеры."*
- **Базовый коммит:** `a9e8404` (Волна D на локальной ветке `develop`).

## 1. Реализованные подсистемы
1. **`apps/tikzarium-studio-tauri/src/domain/tikzSemanticEngine.ts` (+ `tikzSemanticEngine.test.ts`):**
   - **Переменные и безопасный `pgfmath`-вычислитель (без `eval`/`Function`):** `extractTikzVariables` (`\pgfmathsetmacro`, `\def`, `\newcommand`), `evaluateTikzExprToCm` (`+ - * /`, скобки, `cm/mm/pt/in`, `sqrt/sin/cos/tan/abs` в градусах, ограничение глубины `<= 16` и защита от циклов), `isSafeSymbolicTikzDimension` (отвергает `%`, `;`, `[`, `]`, `$`, несбалансированные скобки и опасные примитивы `\input/\include/\write/\catcode/\csname/\expandafter`), `formatTikzCoordComponent` (`2*\R` → `{2*\R}`), `upsertTikzVariable`, `bindPrimitiveParamToVariable`.
   - **Координаты, якоря и `positioning`:** `extractNamedTikzAnchors`, `applyTikzRelativePositioning` (`right=0.8cm of N1` + автоподключение `\usetikzlibrary{positioning}`), `applyTikzOrthogonalAlignment` (`(A |- B)` / `(A -| B)`).
   - **Реляционная геометрия (настоящий идиоматический TikZ вместо «мёртвых» чисел JS):**
     - `constructTikzRelationalIntersection`: `name path=pA` + `\path[name intersections={of=pA and pB, name=I, total=\t}];`
     - `constructTikzRelationalPerpendicular`: `\coordinate (H1) at ($(A1)!(P1)!(B1)$);` + `\pic[draw, angle radius=5pt] {right angle = P1--H1--B1};`
     - `constructTikzRelationalMidpoint`: `\coordinate (M1) at ($(A)!0.5!(B)$);`
     - `constructTikzAnglePic`: `\pic["$\alpha$", draw, ->, angle radius=0.65cm] {angle = A--O--B};`
     - `insertTikzParametricArc`: `\draw ... arc [start angle=..., end angle=..., radius=\R];`
   - **Детектор и 1-клик автоподключение пакетов/библиотек:** `detectMissingTikzLibrariesAndPackages` и `autoConnectMissingTikzDependencies` (`calc`, `intersections`, `positioning`, `angles`, `quotes`, `arrows.meta`, `patterns`, `decorations.*`, `tkz-euclide`, `circuitikz`, `chemfig`, `pgfplots`).
2. **Интеграция в ядро, Инспектор, Холст и Редактор:**
   - `tikzEngine.ts`: полные якоря TikZ (`north`/`south`/`east`/`west`/`base`/...), `name_path`, `at_ref`, `relative_of`, безопасные символьные размерности в `validateParameterLiteral` (все существующие negative-case тесты сохранены) и `parseDimensionWithVarsToCm`.
   - `InspectorTikzSemanticsCard.tsx` + `InspectorAndHelpPane.tsx`: карточка **«Переменные и геометрия TikZ»** прямо в `Свойства`, отображение `= X.XX см` и кнопка `ƒ` привязки на каждом размерном поле, управление `=of #N`, `(A |- B)`, пересечениями, перпендикулярами `∟`, серединой, углами `∠` и дугами `arc`.
   - `CanvasStage.tsx`: динамическое вычисление `\R`/`2*\R`, `at_ref` и `relative_of` при рендере + отображение меток именованных координат.
   - `TexSourceEditor.tsx` + `ergonomicsBundle.ts`: автодополнение переменных документа, координат `(M)` и идиом `intersections`/`calc`/`angles` + 1-клик полоса автоподключения недостающих библиотек/пакетов.
3. **`ARCH-API-01`:** добавлено `13` операций `tikz.*` в `studioMultiDomainOps.ts` (**`111`** операций в `StudioControlEngine`).
