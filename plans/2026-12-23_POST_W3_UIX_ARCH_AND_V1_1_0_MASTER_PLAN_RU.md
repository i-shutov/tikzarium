# Актуализированный мастер-план работ TikZarium Studio (`2026-12-23`, пост-`W3 cc77001` → `v1.1.0` → `ARCH-API-01` → `Ф4 ST-ENG`)

Дата: **`2026-12-23`**  
Базовая точка: `develop @ cc77001` (`shiny239` **`19/19 = 0`**, Win11 Pro `build 26200` `96 DPI` `W3` + `v1.1.0`/`v1.2.0` smoke, `120/192 DPI = BLOCKED_BY_RDP_SCALING`, японский IME исключён владельцем `2026-12-23`).  
Основание: [2026-12-23_WIN11_CC77001_ACCEPTANCE_AND_UIX_ARCH_AUDIT_RU.md](../insights/2026-12-23_WIN11_CC77001_ACCEPTANCE_AND_UIX_ARCH_AUDIT_RU.md).  
Заменяет блок «Следующая исполнимая задача» в [2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md](2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md) (прежний документ сохранён как история).  
Глобальная очередь доменов неизменна: **`ST-SCI → ST-UML → ST-BPMN → ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA`**.

---

## Утверждённые решения владельца (`2026-12-23`)

1. **Ghostscript fallback (`src-tauri/src/commands/state.rs:304-328`):** **удалить полностью**; оставить только Poppler `pdftoppm` с `require_safe_external_document_child()` и ограниченным таймаутом.
2. **Выпуск `v1.1.0` (`Ф1B`):** выпустить `v1.1.0` **после Волн A + B** (`UML`/`BPMN` за `UX-WS-01` явно помечены как `preview / HOSTED_GUI`).
3. **Переименование терминов UI (Волна B):** **`Калька` → `PDF-подложка`** и **`Мастерские` → `Генераторы`**.

---

## Волна A (`P0`) — Безопасность, русская раскладка `ЙЦУКЕН` и CI-предохранители

**Цель:** устранить реальные дефекты безопасности/управления, вскрытые приёмкой `cc77001`, и закрыть слепую зону CI, пропустившую `P0` React Error #300.

- **A1. Раскладконезависимые горячие клавиши (`ev.code`) и базовые баги ввода:**
  - Единый хелпер сопоставления `ev.code` (`KeyK`, `KeyF`, `KeyH`, `KeyG`, `KeyZ`, `KeyY`, `KeyS`, `KeyN`, `KeyD`, `KeyC`, `KeyT`, `KeyM`, `KeyP`, `KeyO`, `Slash`, `BracketRight`, инструменты `KeyV..KeyN`) во всех файлах: `App.tsx`, `TexSourceEditor.tsx`, `TypstWorkbenchModal.tsx`, `UmlWorkbenchModal.tsx`, `BpmnWorkbenchModal.tsx` (по образцу `AsymptoteWorkbenchModal.tsx`).
  - Исправить 3 неверные подсказки хоткеев: `В группу` (`Ctrl+Shift+G`), `Разгруппировать` (`Ctrl+Shift+Alt+G`), сборка в `PublicationAndHistoryModals.tsx:683` (`Ctrl+Enter` вместо `F5`).
  - Добавить `Ctrl+O` (открыть файл) во все поддерживаемые режимы.
  - Запретить `Esc` выбрасывать пользователя из встроенных вкладок `Asymptote` и `Typst` обратно в `.tex`.
  - В `DirtyDocumentGuardModal` (`App.tsx:6149,6228`) передавать `lineJumpRequest` при открытии дочернего файла.
- **A2. Паритет безопасности и доверия (`AGENTS.md #9`):**
  - Пробросить `tikzarium_core::external_document_privilege_notice()` через `tz_runtime_info` (`commands/state.rs`) и показать заметный честный баннер предупреждения о повышенных правах `Administrator` / доверенных документах в `StudioChromeBanners.tsx` и `ConnectionsAuditView.tsx`.
  - Добавить `require_safe_external_document_child()` в `crates/tikzarium-core/src/plantuml.rs` (`:140,145,497,499`) и прямые спавны `src-tauri/src/commands/{state.rs,export_and_manuals.rs,doctor_and_deps.rs}`.
  - Исправить `probe_process.rs:79` (нейтральное сообщение `"External tool discovery child exceeded its deadline"`) и увеличить холодный таймаут `asy --version` (`asymptote.rs:145`: `5 с → 12 с`).
  - Привести `gs`-fallback (`state.rs:304-328`) в соответствие с решением владельца (вопрос №1).
- **A3. Предохранители CI против крашей React:**
  - Включить статическую проверку **React Rules of Hooks** (ESLint `eslint-plugin-react-hooks` или строгий AST-чек) в `frontend_lint`.
  - Встроить Playwright-smoke в `shiny239_qa.sh` (`1360×820`): переключение всех 5 доменов и возврат `BPMN → Научный TikZ → К LaTeX / TikZ` (`0` pageerror), `RU`-раскладка (`ev.code` через `KeyboardEvent`), сброс `scrollLeft = 0` на повторном `К строке 7`.

**DoD Волны A:** `shiny239` `19/19 = 0` + новый Playwright-smoke PASS + unit-тесты на `ev.code` (RU) и privilege-notice + независимый `review-agent`.

---

## Волна B (`P1`) — Визуальная полировка, тултипы, чистый русский копирайтинг и единство 5 режимов

**Цель:** довести ежедневное удобство приложения до уровня зрелого научного десктоп-продукта на ноутбуке `1360×820` (`96 DPI`).

- **B1. Все 6 визуальных дефектов Win11-скриншотов `cc77001`:**
  - `WorkspaceToolsetPopover`: убрать клиппинг подзаголовка и описаний пресетов, подписать чекбокс «Выбрать все», вывести `titleRu` вместо сырого ID (`Профиль: Научный TikZ`).
  - Выровнять размер шрифта редактора кода в `Typst`, `UML` и `BPMN` под эталон `LaTeX/TikZ` и `Asymptote`.
  - Устранить сжатие `Поиск → Q П` при появлении `Значение: - 1.10cm +`; добавить понятные подписи/тултипы 4 иконкам семейств на полосе холста.
  - Убрать лишнюю кнопку закрытия `×` во встроенном режиме `Asymptote`/`Typst` и устранить клиппинг красной строки доверия `Asymptote`.
  - Сместить `FloatingToastBanner` так, чтобы уведомления не перекрывали вкладки Инспектора `Свойства | Слои | Ошибки`.
  - Показывать `⚡ Авто` и `Ошибки / F1` уже с `xl` (`1280 px`), расширить селектор документа минимум до `210 px`.
- **B2. Системное покрытие тултипами, disabled-причинами и empty states:**
  - Довести покрытие `<button title=...>` с `36.7%` до `>= 90%`, а динамические причины у `disabled`-кнопок — с `35.1%` до **`100%`** (`Undo`/`Redo`, `Экспорт PDF`, `Применить к исходнику`, `UML SVG`, `SHA-256`, `Заменить`, `Замкнуть`, глаз подложки, `Сохранить` заготовку).
  - Добавить тултипы на вкладки `Свойства` / `Слои` / `F1`, все 13 кнопок группового выделения, иконки глаза/замка, `<select>` сетки, скруббер `+`/`−` (с подсказкой `Shift`), футер `Shift+Alt+F` и всю шапку `Typst`.
  - Уточнить пустые состояния: отличать «сборка не запускалась» от «ошибок нет», подсказывать первый клик при невыбранном объекте, убрать техпути из fallback `CourseSamplesModal`.
- **B3. Полная зачистка жаргона и англицизмов (`19` классов):**
  - Убрать из обычного UI коды `SC-*`, `ST-*`, `n1`, `(P21)…(F12)`, `CP09`, `dirty-open`, `U-G5`, `ME-L3`, `OPAQUE`, `88/142`, `FRESH/STALE/UNBUILT/PRESENT` и прочие сырые константы (`devtoolsEnabled` оставляет техдетали для разработки).
  - Перевести/уточнить `В TikZ` → `Отвязать`, `Удал.` → `Удалить`, `Копия` → `Дублировать`, `Автошаг` → `Сразу в код`, `Сплит` → `Холст + PDF`, `Doctor`/`Доктор` → `Проверка TeX`, `rev #9` → `версия #9`, `sequenceFlow`/`messageFlow`/`Fit`/`SANDBOX`/`@name`/`dc:Bounds`, `минимальное покрывающее множество`/`PASS`, плюс `Калька`/`Мастерские` по решению вопроса №3.
- **B4. Консистентность 5 доменных режимов:**
  - Контекстная палитра `Ctrl+K` (в `BPMN`/`UML`/`Typst`/`Asymptote` приоритет команд активного режима без шума чужих инструментов).
  - Нативное `Open`/`Save`, dirty-индикатор и подтверждение смены шаблона в `UML` и `BPMN` (защита от случайной потери правок).
  - Поддержка `Ctrl+Enter` сборки и отмены в `BPMN`.
  - Единый `Ctrl+Z` внутри `<textarea>` редактора `.tex` (синхронизация с историей холста по образцу `Asymptote`/`Typst`).

**DoD Волны B:** повторный статический скан тултипов (`buttons >= 90%`, `disabled = 100%`), `0` утечек кодов `SC-*/ST-*/(Pxx)/(Fxx)/FRESH/UNBUILT`, Playwright-скриншоты `1360×820` для `WorkspaceToolsetPopover`, `Typst`/`UML`/`BPMN`, `Ctrl+K` в BPMN, `shiny239` `19/19 = 0`, независимый `review-agent`.

---

## Волна C (`P1`) — Выпуск `v1.1.0` (закрытие фазы `Ф1B`)

- Написать `docs/RELEASE_NOTES_1_1_0_RU.md` и обновить `KNOWN_ISSUES` (`96 DPI` PASS; `120/192 DPI = BLOCKED_BY_RDP_SCALING`; Win10 `W3`; Authenticode; исключение японского IME `2026-12-23`; честный статус `UML`/`BPMN`).
- Актуализировать счётчики и ссылки в `PRODUCT_SPEC.md`, `ROADMAP.md`, `requirementsLedger.ts` (`22` IPC, `Waves E1–E4`, `cc77001`).
- Поднять версию `1.0.1 → 1.1.0` во всех 4 манифестах (`Cargo.toml`, `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`).
- Выполнить exact-final-SHA CI + Win11 `W0/W4` и короткий прицельный Win11-smoke (русская раскладка `Ctrl+K/F/H/G/Z/S`, баннер `Administrator`, обновлённый поповер и шрифты в 5 вкладках).
- Слить `develop → main`, поставить тег `v1.1.0`.

---

## Волна D (`P1`) — Реальный `ARCH-API-01` и единый каркас верстаков (до старта `Ф4 ST-ENG`)

- **D1. Настоящий `ARCH-API-01` без моков:**
  - Расширить `crates/tikzarium-cli`: `--engine xelatex|lualatex` для `.tex` (`AI88 #65/#68/#86`), операции для `.typ`/`.uml`/`.bpmn`, `export --format svg|png --dpi`, `scan`/`patch`/`deps` (SHA-256), `--json` и stdio JSONL `control` поверх `tikzarium-core`/`tikzarium-extensions`.
  - Расширить `StudioControlEngine` (`src/domain/studioControlApi.ts`) на все 5 доменов, `WorkspaceToolset`, `Doctor`, `Export`, `CourseSamples` и подключить opt-in живой automation-мост (`window.__TIKZARIUM_STUDIO_API__` под тестовым флагом) в `App.tsx`, чтобы агенты и автотесты управляли реальным приложением, а не `.tex`-симулятором.
- **D2. Общий каркас верстаков и типизированные IPC DTO:**
  - Выделить `useWorkbenchDocument`, `useWorkbenchShortcuts`, `WorkbenchInlineShell` поверх `SourceTransactionStore` — убрать 5× дублирование Undo/Redo, `keydown`, build-sequence-guard и `Open`/`Save`/`DirtyGuard` до добавления `Ф4–Ф8`.
  - Перевести плоские IPC (`tz_save_document`, `tz_export_publication_graphic`, `tz_plan_scientific_literal_edit`) на единые `#[derive(Deserialize)]` Request-структуры (убрать `#[allow(clippy::too_many_arguments)]`).

---

## Волна E (`P2`) — `MOD-03`, нативный `U-G3`, пилот `T0–T8`, не-RDP DPI и переход к `Ф4 ST-ENG`

- Поэтапная декомпозиция `App.tsx` (`6 251 → < 1 500` LOC: `useDocumentSession`, `useNativeBuildPipeline`, `useModalRouter`), затем `CanvasStage.tsx`, `InspectorAndHelpPane.tsx`, `TexSourceEditor.tsx`, `packageCanvasSemantics.ts`.
- Нативный замер `U-G3` на Windows 11 WebView2 (`10k` строк / `1 MiB`, `p95 <= 50 мс`; `100k` / `10 MiB` без потери ввода).
- Проверка `120 / 192 DPI` вне обычного RDP (консоль гипервизора VNC или `.rdp` с `desktopscalefactor:i:125`/`200`).
- Пилот `T0–T8` (`5` человек) и решение владельца по `C3 Penrose` (`BLOCKED`).
- Активация **`Ф4 ST-ENG`** строго после закрытия Волн A–D (`ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA`).
