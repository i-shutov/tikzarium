# Primary-source аудит фазы `Ф3` (`ST-BPMN`): нативный OMG BPMN 2.0 XML

- **Дата:** `2026-12-21`
- **Статус:** первичный аудит завершён перед реализацией `crates/tikzarium-core/src/bpmn.rs`, `src/domain/bpmnStudio.ts` и `BpmnWorkbenchModal.tsx`.
- **Позиция в очереди:** `Ф3 (ST-BPMN)` — строго после `Ф2 (ST-UML)` и **до** `Ф4 (ST-ENG)`.

---

## 1. Оценка кандидата `bpmn-js` vs нативного span-preserving движка

| Критерий | Кандидат `bpmn-js` / `bpmn-moddle` | Выбранный нативный движок TikZarium (`std` Rust + TS) |
| --- | --- | --- |
| **Лицензия и поставка** | `bpmn.io License`: содержит обязательное требование не удалять логотип/водяной знак `bpmn.io` (ограничение совместимости с чистой `MIT OR Apache-2.0` поставкой). | **`MIT OR Apache-2.0`**, **0 внешних npm/Cargo зависимостей**. |
| **Полный оффлайн** | Требует крупный JS-бандл (`> 500 kB` без дополнительного ручного разбиения). | Компактный ленивый чанк `studio-bpmn` (`< 500 kB`), 100% оффлайн. |
| **No-op и сохранность байтов** | `bpmn-moddle` пересобирает всё дерево XML при сохранении, меняя форматирование, порядок атрибутов и комментарии. | **Побайтово-идентичный no-op**; хирургические `SourcePatchSpan`-правки сохраняют `@id`, `<!-- комментарии -->`, `<bpmn:extensionElements>` (`camunda:*`, `zeebe:*`), неизвестные атрибуты и `CRLF`/`LF`. |
| **XXE-безопасность** | Зависит от DOMParser браузера/WebView. | Жёсткий отказ (`BPMN-XXE-DOCTYPE`) на `<!DOCTYPE` / `<!ENTITY` до разбора на обеих сторонах (Rust и TS). |
| **Публикационный экспорт** | Только SVG в браузере (нет нативного TikZ/PDF). | Аудируемый SVG (`audit_safe_publication_svg`) + генератор автономного **`XeLaTeX`/TikZ** `.tex` → PDF/PNG (`-no-shell-escape`). |

**Решение:** не добавлять `bpmn-js` в `package.json` (`package-lock.json` остаётся нетронутым); реализовать нативный **zero-dependency span-preserving OMG BPMN 2.0 XML + BPMNDI** модуль в `crates/tikzarium-core/src/bpmn.rs` и `apps/tikzarium-studio-tauri/src/domain/bpmnStudio.ts`.

---

## 2. Поддерживаемое подмножество OMG BPMN 2.0.2

- **Пространства имён:** `http://www.omg.org/spec/BPMN/20100524/MODEL`, `BPMNDI`, `DC`, `DI` (поддержка префиксов `bpmn:`, `bpmndi:`, `dc:`, `di:` и namespace по умолчанию).
- **Структура:** `definitions`, `collaboration`, `participant` (Pools), `process`, `laneSet`, `lane`, `flowNodeRef`.
- **Узлы:**
  - события: `startEvent`, `intermediateCatchEvent`, `intermediateThrowEvent`, `boundaryEvent`, `endEvent`;
  - действия: `task`, `userTask`, `serviceTask`, `scriptTask`, `subProcess`;
  - шлюзы: `exclusiveGateway` (`×`), `parallelGateway` (`+`), `inclusiveGateway` (`○`), `eventBasedGateway`;
  - аннотации: `textAnnotation`.
- **Связи:** `sequenceFlow` (вкл. `conditionExpression`), `messageFlow`, `association`.
- **DI-геометрия (отдельно от семантики):** `bpmndi:BPMNShape` + `dc:Bounds` (`x`, `y`, `width`, `height`), `bpmndi:BPMNEdge` + `di:waypoint`.
- **Расширения:** `<bpmn:extensionElements>` (в т. ч. `camunda:*`, `zeebe:*`, пользовательские namespace) сохраняются неприкосновенными (`OPAQUE`).

---

## 3. Семантическая валидация и безопасность

- `BPMN-XXE-DOCTYPE` — отказ при наличии `<!DOCTYPE` или `<!ENTITY` (регистронезависимо).
- `BPMN-SIZE-LIMIT` — лимит размера документа `4 MiB`.
- `BPMN-DUPLICATE-ID` — дублирующиеся атрибуты `id`.
- `BPMN-REF-BROKEN` — битые ссылки `sourceRef`, `targetRef`, `processRef`, `bpmnElement`, `flowNodeRef`.
- `BPMN-SEQ-CROSS-POOL` — запрещённый `sequenceFlow` между разными `process`/пулами.
- `BPMN-MSG-SAME-POOL` — запрещённый `messageFlow` внутри одного `process`/пула.
- `BPMN-START-INCOMING` — входящий `sequenceFlow` в `startEvent`.
- `BPMN-END-OUTGOING` — исходящий `sequenceFlow` из `endEvent`.
- `BPMN-ISOLATED-NODE` — изолированная задача или шлюз без потоков.
- `BPMN-MISSING-DI` — отсутствие `dc:Bounds` у узла диаграммы.

---

## 4. Явные Non-Goals и статус

- **НЕ является BPMN execution engine** (процессы не исполняются).
- Нет облачного редактора, автоустановки зависимостей или разрушительной перезаписи неизвестных XML-расширений.
- **Статус после реализации и прогона `shiny239`:** `HOSTED_GUI` (не `INDEPENDENTLY_ACCEPTED`, пока не пройдена нативная Windows desktop `W3` приёмка).
