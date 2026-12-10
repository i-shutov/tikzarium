# План UX/UI-модернизации TikZarium Studio `1.0.0-rc.1` (P0 + P1)

**Дата:** 2026-12-10 · **Базовая ветка:** `develop` (от ревизии `1feaf369`) · **Источник аудита:** [Отчёт тотального UX-аудита `1.0.0-rc.1`](../insights/2026-12-10_UX_AUDIT_ROAST_1_0_0_RC1_RU.md) · **Целевой релиз:** `v1.0.0` (`Tauri v2 + Rust`, TikZ/PGFPlots Scientific Studio)

---

## 1. Согласованные решения по итогам `/grill-me` (2026-12-10)

1. **Объём работ перед `v1.0.0`:** Выполняем **P0 + P1 целиком** — устраняем все 12 критических и структурных UX-дефектов, переходим на 1-строчный `App Bar` (`40px`), горизонтальный `Сплит (Холст | PDF)`, 2-колоночный Master-Detail в «Мастерских», 2-вкладочный «Мастер экспорта» и автоприменение параметров `PGFPlots`.
2. **Карантин DevTools и точечные правки `src-tauri`:** Весь отладочный, QA- и миграционный UI (`API & GitHub`, `Tauri v2`, `Спецификация egui 0.33.3`, `Реестр требований`, dev-вкладки PDF-мануала, dev-команды в `Ctrl+K`) скрывается за флагом `devtoolsEnabled = import.meta.env.VITE_DEVTOOLS === 'true' || runtimeInfo?.devtoolsEnabled === true` (CLI `--devtools` или `TIKZARIUM_DEVTOOLS=1`). Допускаются точечные правки только в `apps/tikzarium-studio-tauri/src-tauri/src/{commands,lib}.rs` и `tauri.conf.json`:
   - `devtools_enabled` в `tz_runtime_info`;
   - честный UTC ISO-8601 `checkedAt` в `tz_doctor_environment` (устранение `Invalid Date` в `W3-04`);
   - read-only проба MiKTeX-пакетов `LuaLaTeX` (`lua-uni-data.lua`, `luatexbase.sty`, `ctablestack.sty`, `lualatex.fmt`) в `Doctor`;
   - команда `tz_set_window_title` для динамического заголовка окна `[*] <имя_файла.tex> — TikZarium Studio`.
   - `crates/tikzarium-core/`, `crates/tikzarium-app/src/`, `Cargo.lock` и `package-lock.json` **не изменяются**.
3. **Разделение циклов сохранения и сборки PDF:**
   - `Ctrl+S` и кнопка `[💾]` — быстрое сохранение `.tex` на диск (фоновая пересборка запускается только при включённом тумблере `⚡ Авто`).
   - `Ctrl+Enter` и `[▶ Собрать PDF]` — сохранение буфера + сборка PDF без принудительного переключения режима просмотра (`Холст` / `Сплит` не сбрасываются в `PDF`).
   - Раздельные оверлеи и сочетания клавиш: `Ctrl+F` (Поиск), `Ctrl+H` (Замена), `Ctrl+G` (Переход к строке) и `Ctrl+N` (с фолбэком `Alt+N`).
4. **Горизонтальный режим `Сплит (Холст | PDF)`:** По умолчанию `Холст` и `PDF` располагаются рядом (`50% / 50%`), а редактор `.tex` автоматически складывается в компактный сворачиваемый нижний док (~8–10 строк с синхро-подсветкой активной строки). В шапке Сплита остаётся переключатель `[◫ Рядом / ⬒ Сверху-снизу]`, правый Инспектор сворачивается кнопкой раскладки.
5. **Состав окна «Мастерские и пакеты» (`v1.0.0`):** По инварианту `SCIENCE_FIRST_DATA_LAST` из пользовательской витрины `v1.0.0` скрываются и **`МНК и BoxPlot (ST-DATA)`**, и **`pgfgantt` (`+ Гант НИР`)** (доменный код и тесты сохраняются). Три режима генерации сворачиваются в компактный выпадающий список `Режим вставки ▾` с дефолтом `Чистый LaTeX пакета` (для геометрических генераторов — управляемые примитивы).
6. **Порядок доставки и приёмка:** Фиксируем отчёт в `insights/` и данный план в `plans/`, реализуем P0+P1 на ветке `develop`, прогоняем полный контур проверок на `shiny239` + GitHub Actions CI, после чего коммитим и пушим в `origin/develop`. Версии строго остаются `1.0.0-rc.1`; слияние в `main` и тег `v1.0.0` выполняются только после отдельного решения владельца (`GO`).

---

## 2. Маппинг 12 дефектов аудита и задач P0/P1 на модули

| № / ID | Суть проблемы и целевое решение | Целевые файлы | Волна |
| :--- | :--- | :--- | :---: |
| **#1** | Утечка `API & GitHub`, `Tauri v2`, `egui 0.33.3`, `AGENTS.md #5`, `64 API op`, суффикса `Tauri v2 + Rust` в заголовке окна → карантин за `--devtools` / `VITE_DEVTOOLS`, динамический `title` | `commands.rs`, `lib.rs`, `tauri.conf.json`, `index.html`, `App.tsx`, `PdfManualAnchorModal.tsx`, `NewDocumentTemplateModal.tsx` | 1, 2D, 3 |
| **#2, P1-1** | 5-этажная шапка, перенос сиротской кнопки `⌘`, обрезка нижнего статус-бара при открытом баннере → 1-строчный App Bar (`40px`), `h-screen flex-col overflow-hidden`, `min-h-0`, floating toast + единый `24px` Status Bar | `App.tsx`, `index.css` | 3 |
| **#3** | Обрезка ведущего `\` при прыжке к строке (`scrollLeft > 0`), раздавленная панель `Ctrl+F` и кнопка `Все (n1)` → сброс `scrollLeft = 0`, жёсткий `gutter`/`padding-left`, раздельные `Ctrl+F` / `Ctrl+H` / `Ctrl+G`, `Заменить все` | `TexSourceEditor.tsx`, `App.tsx` | 2A, 3 |
| **#4** | Ложно-активная `Калька 65%` по умолчанию, работа на `PDF: Нет`, тихое двоение на устаревшем PDF → выключена по умолчанию, `disabled` при `absent`, скрыта в режиме `PDF`, янтарная `⚠ Калька (старый PDF)` + оверлей-подсказка на холсте | `App.tsx`, `CanvasStage.tsx` | 2B, 3 |
| **#5, P1-4** | `LEXICAL #0/#2` vs `#3`, `CP09 (Rust)`, тройное дублирование списка объектов, 4 кнопки `[Применить]` в PGFPlots → единая нумерация `#1..#N`, чистые параметры в `Свойства`, список только в `Объекты и слои`, автоприменение по `Enter`/`onBlur` | `InspectorAndHelpPane.tsx` | 2C |
| **#6, P1-2** | Вертикальная нарезка `2 окна` (`230px`) → горизонтальный `Сплит Холст \| PDF` (`50/50`) + сворачиваемый нижний док кода и переключатель `Рядом / Сверху-снизу` | `CanvasStage.tsx`, `TexSourceEditor.tsx`, `App.tsx` | 2A, 2B, 3 |
| **#7, P1-3** | `ST-DATA` + `pgfgantt` в витрине, 3 этажа табов и 3 кнопки режима вставки → Master-Detail (`v1.0.0` научные домены + пакеты), `ST-DATA` и `pgfgantt` скрыты, `Режим вставки ▾` | `StudioWorkshopsHubModal.tsx` | 2D |
| **#8, P1-3** | Блокировка сохранения рабочего `.tex` при устаревшем PDF, нумерация с `0.`, хардкод `fig:optics_lens_n1`, глагол «Скачать» → разблокировка `.tex`, синхронизация `figLabel`/`figCaption`, кнопка сборки PDF внутри карточки, 2 вкладки | `PublicationAndHistoryModals.tsx`, `CommandPaletteAndGuards.tsx`, `App.tsx` | 2D, 3 |
| **#9, P1-3** | Дублирование базовых примитивов `tikz-clean` над холстом и 4 экрана управления пакетами → один левый рельс примитивов, перенос каталога библиотек в `Мастерские` / `Преамбулу`, снятие глобальных вкладок из шапки | `CanvasStage.tsx`, `StudioWorkshopsHubModal.tsx`, `App.tsx` | 2B, 2D, 3 |
| **#10** | «Hex скрыт», вкладка `Чертёж` vs `Чертёж`/`Шапка`, зелёный спам `+Привязать`, `+Взять`, безымянный степпер → `Метки холста`, `Код рисунка \| Преамбула \| Весь .tex`, hover-иконка `На холст`, `Значение:` | `TexSourceEditor.tsx`, `NewDocumentTemplateModal.tsx` | 2A, 2D |
| **#11, W3-04** | `Окружение XeLaTeX` при LuaLaTeX, `Фактический хост (Linux)`, `Эталон Win10`, `Invalid Date`, карточки `API`/`GitHub`, нет пробы LuaLaTeX-пакетов → `Окружение TeX`, реальный ISO timestamp, скрытие dev-стенда, блок `Готовность LuaLaTeX` | `commands.rs`, `tauriNativeBridge.ts`, `ConnectionsAuditView.tsx` | 1, 2C |
| **#12** | `Package shellesc Warning` раздувает `Сбой(N)`, двойная рамка `Внимание (T6)`, кнопка `Правило в PDF` без якоря, нет `Ctrl+S` / `💾` → фильтр `shellesc` + подсчёт ошибок, одна янтарная полоса, кнопка `💾` + индикатор `●` | `nativeBuildGate.ts`, `nativeBuildGate.test.ts`, `CanvasStage.tsx`, `InspectorAndHelpPane.tsx`, `App.tsx` | 1, 2B, 2C, 3 |

---

## 3. План верификации и приёмки (на `develop`)

1. **Синхронизация QA-аудита:** Актуализировать `scripts/qa_ux_f01_f14_audit.py` под очищенные пользовательские формулировки (`UX-F07`, `UX-F09`, `UX-F10`, `UX-F11`), сохранив жёсткую проверку запрета экспорта устаревшего PDF (`disabled={!canExportCurrentPdf}`).
2. **Проверки на `shiny239` (`/ext/ruser/sandbox/workspace/tikzarium`, `CARGO_BUILD_JOBS=4`):**
   - `cd apps/tikzarium-studio-tauri && npm test`
   - `cd apps/tikzarium-studio-tauri && npm run build` (контроль `UX-F12 < 500 kB` на чанки Vite)
   - `cargo fmt --all -- --check`
   - `cargo check --manifest-path apps/tikzarium-studio-tauri/src-tauri/Cargo.toml`
   - `cargo clippy --manifest-path apps/tikzarium-studio-tauri/src-tauri/Cargo.toml -- -D warnings`
   - `cargo test -p tikzarium-core`
   - `cargo test --manifest-path apps/tikzarium-studio-tauri/src-tauri/Cargo.toml`
   - `python3 scripts/qa_ux_f01_f14_audit.py`
3. **Независимый ревью-аудит `git diff`:** проверка неизменности замороженных контуров (`crates/tikzarium-app/src/`, `crates/tikzarium-core/`, `Cargo.lock`, `package-lock.json`), сохранения `1.0.0-rc.1` и отсутствия бинарных/скриншотных хвостов.
4. **GitHub Actions CI:** пуш в `origin/develop` и проверка зелёных прогонов `Tauri primary`, `TikZarium CI`, `Scientific-142`.
5. **Post-CI шаг (по готовности `develop`):** пересборка точного SHA на `win11-cloud` и контрольный визуальный прогон `W3` (`120`/`192 DPI` при доступности не-RDP сессии или согласовании владельца) перед итоговым решением `GO` для `v1.0.0`.
