# Primary-source аудит фазы `Ф2` (`ST-UML`): профили `TikZ/UML` и `PlantUML`

- **Дата:** `2026-12-21`
- **Контур проверки:** `shiny239` (Ubuntu 24.04 x86_64, `ruser`, TeX Live 2023/Debian, OpenJDK `21.0.13.1`)
- **Приоритет:** `Ф2 (ST-UML)` — структурные и поведенческие UML-диаграммы (строго после `ST-SCI`, до `Ф3 ST-BPMN`).

---

## 1. Подтверждённые факты установленной среды (`shiny239`)

| Компонент | Фактический путь / статус | Версия / лицензия | Живой smoke `xelatex -no-shell-escape` |
| --- | --- | --- | --- |
| `pgf-umlcd` | `/usr/share/texlive/texmf-dist/tex/latex/pgf-umlcd/pgf-umlcd.sty` + `tikzlibraryumlcd.code.tex` | `v0.3` (`2022/05/22`), `GPL-2.0-only OR LPPL-1.3c` | **`PASS`** (`Pages=1`, `308.4 x 173.2 pts`) |
| `pgf-umlsd` | `/usr/share/texlive/texmf-dist/tex/latex/pgf-umlsd/pgf-umlsd.sty` | `v0.7` (`2012/03/05`) | **`PASS`** (`Pages=1`, `270.08 x 176.18 pts`) |
| Core TikZ (`shapes.multipart`, `arrows.meta`, `positioning`, `fit`, `automata`) | Штатный TeX Live 2023 | LPPL / GPL (системный пакет пользователя) | **`PASS`** (используется для Component, Use Case, State, Activity) |
| `tikz-uml.sty` | **`MISSING`** в штатном Debian/Ubuntu TeX Live 2023 | Внешний CTAN/архив (не поставляется и не автоустанавливается) | `NOT_RUN` (честно отсутствует) |
| `plantuml` CLI | **`MISSING`** (`command -v plantuml`) | Внешний CLI/JAR (`GPL-3.0` и др., не линкуется и не поставляется) | `NOT_INSTALLED` |
| `java` runtime | `/usr/bin/java` | OpenJDK `21.0.13.1` (`2026-11-17`) | Готов для пользовательского `TIKZARIUM_PLANTUML_JAR` |
| `dot` (Graphviz) | **`MISSING`** | Не требуется для Smetana/ELK-подмножества и для `pgf-umlcd`/`pgf-umlsd` | `NOT_INSTALLED` |

> **Честная граница:** Наличие `uml.sty` в TeX Live 2023 проверено (`kpsewhich`), но предпочтительными штатными профилями `XeLaTeX` выбраны **`pgf-umlcd`** (классы/интерфейсы/объекты/пакеты) и **`pgf-umlsd`** (диаграммы последовательностей с потоками, вызовами и блоками `sdblock`), так как они используют чистый TikZ и подтверждены реальным рендером.

---

## 2. Поддерживаемая архитектура `Ф2 (ST-UML)`

1. **Два явных нативных формата (без тихого переключения между движками):**
   - **`tikz-uml` (`.tex`):** использует `pgf-umlcd`, `pgf-umlsd` и профильные стереотипы/макросы TikZ под явным **`XeLaTeX`** (`-no-shell-escape`, `--disable-installer`).
   - **`plantuml` (`.puml`):** внешний CLI/JAR (`TIKZARIUM_PLANTUML` или `TIKZARIUM_PLANTUML_JAR` + `java`, иначе fail-closed без тихого fallback).
2. **Контракт безопасности `PlantUmlBuildService` (`crates/tikzarium-core/src/plantuml.rs`):**
   - Статическая блокировка небезопасных директив **до** запуска процесса: `!include`, `!includeurl`, `!includesub`, `!import`, `%load_json`.
   - Прямой `argv` запуск (без shell) с `-Djava.awt.headless=true`, `-DPLANTUML_SECURITY_PROFILE=SANDBOX`, `-charset`, `UTF-8`, `-noerror`, `-tsvg`.
   - При заданном `TIKZARIUM_PLANTUML` (или `TIKZARIUM_PLANTUML_JAR`) путь считается авторитетным: при отсутствии файла нет скрытого отката к `PATH`.
   - Каждый выходной SVG проходит fail-closed аудит `audit_safe_publication_svg`.
   - Таймауты и отмена дерева процессов выполняются через `process_util`.
3. **Заявленное подмножество UML 2.5 (`6` видов диаграмм, `ME-L2/L3`):**
   - `class` (классы, интерфейсы, абстрактные классы, наследование, реализация, композиция, агрегация, ассоциация, кратности).
   - `sequence` (участники, потоки, синхронные/возвратные вызовы, блоки `alt`/`loop`/`opt` через `sdblock`).
   - `component` (компоненты `<<component>>`, интерфейсы, развёртывание `<<node>>`).
   - `usecase` (актёры, варианты использования, `<<include>>`, `<<extend>>`).
   - `state` (начальное/конечное состояния, переходы с триггером/guard).
   - `activity` (узлы действий, решения, fork/join, потоки управления).
4. **Негативные семантические проверки (generic flowchart не засчитывается как UML):**
   - `UML-INHERIT-CYCLE` (цикл наследования),
   - `UML-INTERFACE-INHERIT-CLASS` (интерфейс наследует обычный класс),
   - `UML-DANGLING-TARGET` (связь указывает на несуществующий классификатор/участник),
   - `UML-DUPLICATE-CLASSIFIER` (дублирующееся имя классификатора/участника),
   - `UML-USECASE-ACTOR-INCLUDE` (недопустимая связь `<<include>>` между актёрами),
   - `UML-UNSAFE-DIRECTIVE` (`!include` / `%load_json`),
   - `UML-GENERIC-FLOWCHART-REJECTED` (прямоугольники и стрелки без UML-конструкций).

---

## 3. Ограничения и статус приёмки

- **Запрещено:** обещать поддержку 100% спецификации OMG UML 2.5; поставлять или автоустанавливать `plantuml.jar` или `tikz-uml.sty`; называть JVM-запуск «песочницей ОС».
- **Статус после реализации и `shiny239`:** `HOSTED_GUI` (не `INDEPENDENTLY_ACCEPTED`, пока не выполнена нативная приёмка Windows desktop `W3`).
