# Жёсткий аудит архитектуры и визуальной эргономики TikZarium Studio (`0762c9f`, `2026-12-26`)

## 1. Архитектурные дефекты

### `ARCH-GAP-01` (Critical): мёртвый Clean-TikZ мост в UI и тройное расщепление выделения
- Экспорты `parseScenePrimitives` и `patchCleanPrimitiveInSource` из `apps/tikzarium-studio-tauri/src/domain/tikz-cst/cleanPrimitiveBridge.ts` **не имеют ни одного вызова** в `App.tsx`, `InspectorAndHelpPane.tsx` и `CanvasStage.tsx` (вызываются только из `studioMultiDomainOps.ts` и `tikzCstContract.test.ts`).
- В `App.tsx` сосуществуют три независимых состояния выделения: `selectedPrimitiveId` (legacy `n1`), `selectedPackageObjectId` (regex-парсер `packageCanvasSemantics.ts`) и `selectedCstStatementId` (`CanvasCleanSceneLayer.tsx`).
- **Следствие для пользователя:** на стартовом чистом документе `optics_lens.tex` выделенный по умолчанию `clean-circle` показывает в Инспекторе лишь заголовок, номер строки и строку кода — **0 полей редактирования координат, радиуса, цвета, толщины или стиля**, а клик по пути на `CanvasCleanSceneLayer` сбрасывает `selectedPackageObjectId` и открывает пустую «Сводку рисунка».

### `ARCH-GAP-02` (High): перегруженные God-компоненты
- `App.tsx` (`280 кБ`), `InspectorAndHelpPane.tsx` (`195 кБ`), `CanvasStage.tsx` (`194 кБ`), `TexSourceEditor.tsx` (`131 кБ`), `packageCanvasSemantics.ts` (`160 кБ`).
- Любая новая логика должна выноситься в компактные изолированные модули (`InspectorCleanPrimitiveCard.tsx`, `cleanLatexPreview.ts`, `ergonomicsMetrics.ts`) без раздувания монолитов.

### `ARCH-GAP-03` (High): неполная верификация хэшей зависимостей в `tex_underlay.rs`
- После честного исправления `1efda08` флаг `dependency_hashes_verified` на основной телеметрийной ветке `used_driver` всегда равен `false`, потому что `build_req` передаёт `project_root: None` и не делает pre/post SHA-256 снимок локальных `.tex`/`.dat`/`.csv`/изображений под `project_root`.
- **Решение:** ограниченный безопасный `SnapshotProjectBaseline` (проверка канонического пути, отказ при выходе симлинка за `project_root`, лимиты глубины/числа файлов/размера, post-compile SHA-256 всех локальных зависимостей из `.fls`).

## 2. Количественные и визуальные дефекты эргономики (`HCI-GAP`)

| ID | Дефект | Количественное проявление на `0762c9f` (`1360×820`) |
| --- | --- | --- |
| **`HCI-GAP-01`** | Постоянная 3-я строка палитры пакетов (`[Графики \| Оптика \| ГОСТ \| +]`) поверх холста даже в режиме `select` | `+36 px` потерянной высоты холста, лишние постоянные кнопки выбора в зоне рисования |
| **`HCI-GAP-02`** | Разрыв `Холст + PDF` ↔ `Собрать PDF` при отсутствии собранного PDF | ~`1045 px` перенос курсора по диагонали через весь экран (`Fitts ID ≈ 4.3 bit`) вместо локальной кнопки прямо в пустом кадре подложки |
| **`HCI-GAP-03`** | Избыточные дублирующиеся полосы и индикаторы позиции/статуса | `Стр. 13/20` в верхней вкладке редактора **и** `Стр. 13, стлб. 3` в нижней полосе, статус в 3 точках экрана (`header`, `editor footer`, `StudioStatusBar`) |
| **`HCI-GAP-04`** | Мелкие кликабельные цели (`< 24×24 px`, нарушение WCAG 2.2 SC 2.5.8) | Кнопка избранных генераторов (`★`), индикатор статуса окружения, кнопки `-`/`+` скруббера чисел, мелкие кнопки `Стр.N` в Инспекторе |
| **`HCI-GAP-05`** | Сырой LaTeX на эскизном SVG-холсте | Узел отображает `F_1 (f = 20\,\text{мм})` вместо читаемого `F₁ (f = 20 мм)` до первой сборки XeLaTeX PDF (при сохранении исходного TeX в `<title>` и коде) |
| **`HCI-GAP-06`** | Отсутствие прямых интерактивных ручек для Clean-TikZ объектов на холсте | Для чистого круга/отрезка/прямоугольника нельзя потянуть радиус или вершину мышью прямо на SVG-холсте (работало только для legacy `% tikzarium:n1:`) |

## 3. План устранения
См. [2026-12-26_HCI_ERGONOMICS_ARCHITECTURE_AND_SEMANTICS_PLAN_RU.md](../plans/2026-12-26_HCI_ERGONOMICS_ARCHITECTURE_AND_SEMANTICS_PLAN_RU.md). Все изменения подтверждаются парой замеров `ergonomics-before.json` → `ergonomics-after.json`, визуальным осмотром скриншотов Light/Midnight/`1024×640`, полным `shiny239_qa.sh --mode full` и независимым `review-agent`.
