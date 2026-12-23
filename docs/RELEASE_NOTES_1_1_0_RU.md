# TikZarium Scientific Studio `v1.1.0` — релизные заметки

**Версия:** `1.1.0` (`2026-12-23`) · **База:** все возможности [`v1.0.0`](RELEASE_NOTES_1_0_0_RU.md) и [`v1.0.1`](RELEASE_NOTES_1_0_1_RU.md) + фазы `Ф1A`, `Ф1C` (программные волны 1–2), эргономическая волна `E1–E4` (`UX-WS-01`), Волны A и B.  
**Основная оболочка:** Tauri v2 + Rust (`apps/tikzarium-studio-tauri/`, **`22`** типизированные команды `#[tauri::command]`).  
**Квалифицированная настольная платформа:** **Windows 11 Pro x64 (`build 26200` / `22631`, масштаб `96 DPI / 100%`, WebView2, внешний MiKTeX + Poppler `pdftoppm`/`pdftocairo`, опционально `Asymptote 3.16` и `Typst 0.15.1` + оффлайн `@preview/cetz:0.5.3`)** — неподписанный переносимый ZIP-дистрибутив.  
**Связанные документы:** [Smoke-чек-лист Win11 `v1.1.0`](WIN11_V1_1_0_SMOKE_CHECKLIST_RU.md) · [Известные ограничения](KNOWN_ISSUES_WINDOWS_1_0_RU.md) · [Релизные заметки `v1.0.1`](RELEASE_NOTES_1_0_1_RU.md) · [Релизные заметки `v1.0.0`](RELEASE_NOTES_1_0_0_RU.md) · [Пререквизиты Windows 11](WINDOWS_PREREQUISITES_RU.md) · [Спецификация ТЗ v3.0](PRODUCT_SPEC.md) · [Мастер-план](../plans/2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md)

---

## Что нового в `v1.1.0`

### 1. Расширение `LaTeX/TikZ` и `PGFPlots` (`Ф1A` + `Ф1C`)
- **Минимальный корпус из 5 курсов МГУ (`fixtures/courses-tikz/`):** `999` вхождений → `573` уникальные фигуры → **`20` инклюзивно-минимальных образцов** (`0.86 MiB`, `73/73` выразительных средств, `20/20 PASS` на `shiny239` и MiKTeX), портативная поставка вместе с рабочим копированием `.dat` и защитой эталона (`CourseSamplesModal`, `tz_list_course_samples`).
- **Библиотеки, пакеты и шаблоны:** **`32`** библиотеки TikZ + **`4`** библиотеки PGFPlots (`groupplots`, `fillbetween`, `statistics`, `polar`), **`16`** пакетов-компаньонов (включая химию `chemfig`/`mhchem`/`modiagram` и электрику `circuitikz`/`tikz-timing`), **`21`** опциональный пакет в `Проверка TeX` (`Doctor`: `19` научных + `2` UML `pgf-umlcd`/`pgf-umlsd`), `17` генераторов/студий, шаблоны `msu-scientific`, `circuit` и `chemistry`.
- **Интеллектуальный разбор и инспекция данных:** многострочный `ME-L3` для `axis`/`groupplot`/`table` (`semilog`/`loglog`/`polaraxis`), адаптеры `SC4–SC6` (`tikz-intersections`, `tikz-dimline`, `fillbetween[split]`, `\pic{angle}`, `arrows.meta`, `pgfmathdeclarefunction`, `\foreach`), read-only SHA-256 инспектор зависимостей (`tz_inspect_data_dependencies`), бейдж `SC-DATA-005` и рабочее копирование `.dat`.
- **Публикационный экспорт SVG / PNG:** новая IPC-команда `tz_export_publication_graphic` для экспорта в **SVG**, **PNG 300 DPI** и **PNG 600 DPI** с fail-closed аудитом SVG и лимитом размера `32 MiB`.
- **Масштабируемость и навигация:** детерминированный `SourceTransactionStore`, фоновый Web Worker диагностик + двойная виртуализация редактора (`MOD-10`), `React.lazy` вторичных модалок и навигатор коллекций `FigureCollectionExplorerModal` (`SCI142` / `AI88`, включая явные шаблоны `LuaLaTeX #65/#68/#86`).

### 2. Вторичные научные движки (`ST-SCI`)
- **Asymptote (`ME-L2/L3`):** встроенная вкладка/мастерская с `10` категоризированными пресетами, `14` карточками `F1`, сканером зависимостей `import`/`include`/`from ... access`, `-safe -noglobalread -noglobalwrite`, OpenGL 3D и увеличенным холодным таймаутом проверки `--version` (`12 с`).
- **Typst / CeTZ (`ME-L2`):** `tz_render_typst` (`6` пресетов, `12` карточек `F1`, сканер зависимостей) с fail-closed проверкой локального оффлайн-кэша `@preview/cetz:0.5.3` (без скачивания из сети).

### 3. Эргономика, UIX и настраиваемые наборы (`Waves E1–E4`, `UX-WS-01`, Волны A и B)
- **Настраиваемые наборы инструментов (`UX-WS-01`):** поповер `⚙ Наборы` (`WorkspaceToolsetPopover`) с `6` пресетами и режимом `custom`. Профиль по умолчанию **`Научный TikZ`** скрывает вторичные домены (`Asymptote`, `Typst`, `UML`, `BPMN`) из панелей инструментов.
- **Типографика Windows 11 и доступность:** шрифты `Cascadia Mono` / `Segoe UI Variable Text` + ClearType, стартовое окно `1360×820`, **WCAG 2.1 AA** во всех `4` темах (`Light`, `Paper`, `Dark`, `Midnight`), `StudioErrorBoundary` (устранён `P0` сбой React #300 при возврате `BPMN → LaTeX/TikZ`).
- **Раскладконезависимые горячие клавиши (`ЙЦУКЕН`):** единый сопоставитель по `ev.code` (`keyboardShortcuts.ts`) во всех `5` режимах (`Ctrl+K/F/H/G/Z/Y/S/O/Enter`), унифицированный `Ctrl+Z`/`Ctrl+Y` в редакторе `.tex` (с защитой IME), контекстная палитра команд `Ctrl+K`, подтверждение смены шаблона при несохранённых правках (`UML`/`BPMN`), исправлены ложные подсказки `Ctrl+Shift+G` / `Ctrl+Shift+Alt+G` / `Ctrl+Enter`.
- **Чистый русский копирайтинг и полировка Волны B:** устранены все `6` визуальных дефектов Win11-прогона `cc77001` (перенос строк и подписи в `WorkspaceToolsetPopover`, единый кегль редактора в `5` режимах, перенос уведомлений `FloatingToastBanner` в правый нижний угол, адаптивный тулбар и поиск), **`100%` `disabled`-кнопок снабжены понятной причиной**, убраны сырые коды/жаргон (`Калька → PDF-подложка`, `Мастерские → Генераторы`, чистые статусы `Актуален` / `Изменён`).

### 4. Безопасность, доверие и предохранители CI (Волна A)
- **Полное удаление Ghostscript (`gs`) fallback:** растрирование PDF-подложки и публикационный экспорт работают **только через Poppler** (`pdftoppm` / `pdftocairo`) с ограниченным таймаутом.
- **Единый контроль привилегий и доверия:** `require_safe_external_document_child()` применён ко всем внешним запускам (`pdftoppm`, `pdftocairo`, `plantuml`, `doctor`); предупреждение о запуске под повышенными правами **`Administrator` (только доверенные документы)** передаётся через `tz_runtime_info` и явно отображается в баннере `StudioChromeBanners` и экране `Проверка TeX`.
- **Предохранители регрессий:** добавлен zero-dependency AST-линтер **React Rules of Hooks** (`apps/tikzarium-studio-tauri/scripts/check_react_hooks_rules.mjs`) в `npm run lint` и автоматический Playwright-smoke (`scripts/qa_tauri_playwright_smoke.py`) в `scripts/shiny239_qa.sh` (**`20/20 = 0`**).

### 5. Предварительные домены за флагом `UX-WS-01` (`preview / HOSTED_GUI`, НЕ полная нативная приёмка)
- **`UML` (`Ф2`):** `6` видов UML 2.5 (`pgf-umlcd` v0.3, `pgf-umlsd` v0.7, component/usecase/state/activity + опциональный `PlantUML SANDBOX`), `7` негативных проверок, `ME-L3` `SourcePatch` + `Undo`, `14` карточек `F1` (`tz_render_plantuml`).
- **`BPMN` (`Ф3`):** нативный zero-dep span-preserving OMG BPMN 2.0 XML + BPMNDI (`bpmn.rs` + `bpmnStudio.ts`, отказ от XXE, сохранение `extensionElements`, комментариев и CRLF), интерактивный SVG-холст, экспорт SVG/TikZ/PDF, `12` карточек `F1` (`tz_validate_and_export_bpmn`).
- Оба домена по умолчанию **скрыты** в профиле `Научный TikZ` и честно маркируются как **`preview / HOSTED_GUI`** (полная нативная приёмка переносится на соответствующие этапы).

---

## Честные ограничения и неизменные условия выпуска (`v1.1.0`)

1. **Масштабирование Windows (`96 DPI` PASS; `120 / 192 DPI` = `NOT_RUN / BLOCKED_BY_RDP_SCALING`):** интерактивная приёмка `W3` на Windows 11 Pro x64 (`cc77001`, Run `51279119534`) выполнена и принята при масштабе **`96 DPI (100%)`**. Режимы **`120 DPI (125%)`** и **`192 DPI (200%)`** недостижимы по стандартному RDP и остаются неквалифицированными (никогда не заявляются как `PASS`).
2. **Японский / CJK IME исключён из активных ворот `W3`:** по явному решению владельца от **`2026-12-23`** японский и CJK IME не входят в активные релизные ворота `W3` (историческое свидетельство `v1.0.0` `a878b3ac` сохранено без изменений).
3. **Пост-`v1.1.0` бэклог:** физический интерактивный `W3` на **Windows 10 Pro x64**, подпись кода **Authenticode** (артефакт — неподписанный переносимый ZIP), пользовательский пилот **`T0–T8`** (5 человек), нативный замер **`U-G3`** `10k/100k` `p95` на Windows 11 WebView2, исследовательский кандидат **`Penrose`** (`BLOCKED` до утверждения списка операций), а также нативные релизы `Linux R4–R5` и `macOS ARM M1/M4`.
4. **Оффлайн-контур и `22` IPC-команды:** приложение работает строго локально без телеметрии, облака, обязательного аккаунта и без встроенных TeX/Poppler/шрифтов (см. [WINDOWS_PREREQUISITES_RU.md](WINDOWS_PREREQUISITES_RU.md)).

---

## Проверенные артефакты и приёмка Windows 11 (`96 DPI`)

- **Точный SHA собранных бинарников (`W0`):** `857740b3717646212b57aa76f68a4f9526adbc07` (финальный коммит тега `v1.1.0` добавляет только документацию с хэшами и итогами smoke без изменений кода, манифестов и lock-файлов).
- **GitHub Actions Win11 `W0` Run:** **`51329715002`** — https://github.com/i-shutov/tikzarium/actions/runs/51329715002 (`15m16s`, все `12/12` шагов PASS, `Verify lockfiles untouched` PASS, артефакт `tauri-win11-runner-portable-51329715002-1`, `status: PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10`, `version: 1.1.0`, `members_verified: 6`).
- **Контрольные суммы (SHA-256):**
  - `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip` (`4 504 728` B): `9659c94cb6f8acb871f6d6ffaa3188137a99540e5454809cf8724de77eb341ef`
  - `tikzarium-studio-tauri.exe` (PE2): `046834296f125b9dd27b55481570b022f3641a110ca7bc7215c3fbf0c9db3dd8`
  - `tikzarium-cli.exe` (PE3): `355b32c2292721db47e58da789b74ca1a8c5174838b6a0bf9d325c66acd1e3de`
  - `MANIFEST.sha256`: `a6ded23232c098efcf5f01ee6717c31d4dc77b93ad65b9bfb8bd97b04c4e487d`
- **`shiny239` full QA (`tikzarium-wavec-20261223`):** **`20/20 = 0`**, `FAILURES=0`, все 3 lock-файла неизменны (`sha256sum -c OK`).
- **`W4` на `VM-15971F09-E44` (`w4-temp\Тест Пробел`):** `W4_MANIFEST_VERIFIED=5`, `W4_CLI_DOCTOR_RC=0`, `W4_REMOVED_CLEAN=True`; `CLI doctor` в `w3-rdp` (`POPPLER_BIN` в `PATH` сеанса) — **`CLI_DOCTOR_RC=0`** (Poppler `pdftoppm`/`pdftocairo`, без Ghostscript).
- **Прицельный интерактивный smoke Win11 `96 DPI`:** `TikZarium_v1.1.0_857740b_smoke.zip` (`SHA-256: ae615f9b89f3492a11cbe19f8742e6836f6142e5ca01ece2ab1272884f1220d0`) — **PASS** (баннер `Administrator`, GUI `Проверка TeX` `rc=0` без Ghostscript, физический RU `Ctrl+K` + `Ctrl+Z` + `Ctrl+Enter`, `WorkspaceToolsetPopover`, единый `Cascadia Mono` в 5 редакторах, `Генераторы`/`PDF-подложка`, тост в правом нижнем углу и возврат `BPMN → LaTeX/TikZ`; синтезированные `Ctrl+F/H/G/S` не подтвердили дефект и не перепроверялись вручную). Подробности: [2026-12-23_V1_1_0_WIN11_SMOKE_AND_RELEASE_GO_RU.md](../insights/2026-12-23_V1_1_0_WIN11_SMOKE_AND_RELEASE_GO_RU.md).
