# TikZarium Windows 1.0 — известные ограничения и непроверенные режимы

## TikZarium Scientific Studio `v1.1.0` (`2026-12-23`, `ST-SCI`, Tauri v2 + Rust, Windows 11 Pro x64 `96 DPI`)

Релизные заметки: [RELEASE_NOTES_1_1_0_RU.md](RELEASE_NOTES_1_1_0_RU.md) · Smoke-чек-лист Win11: [WIN11_V1_1_0_SMOKE_CHECKLIST_RU.md](WIN11_V1_1_0_SMOKE_CHECKLIST_RU.md) · Пререквизиты: [WINDOWS_PREREQUISITES_RU.md](WINDOWS_PREREQUISITES_RU.md).

1. **Масштабирование Windows выше `96 DPI (100%)` (`120 DPI / 125%`, `192 DPI / 200%`) — `NOT_RUN / BLOCKED_BY_RDP_SCALING`:**
   - Интерактивный `W3`-прогон на Windows 11 Pro x64 (`cc77001`, Run `51279119534`) выполнен и принят только при **`96 DPI (100%)`**. Режимы `120/192 DPI` недостижимы через стандартный RDP и никогда не заявляются как `PASS`.
2. **Японский / CJK IME исключён из активных ворот `W3` (`2026-12-23`):**
   - По явному решению владельца японский / CJK IME исключён из активных релизных проверок `W3`; историческое свидетельство `v1.0.0` (`a878b3ac`) сохранено неизменным.
3. **Предварительные домены `UML` (`Ф2`) и `BPMN` (`Ф3`) — `preview / HOSTED_GUI`:**
   - Скрыты по умолчанию за профилем `Научный TikZ` (`UX-WS-01`); проверены на `shiny239` (Linux/Xvfb/Playwright) и в дымовом прогоне `cc77001`, но **не** имеют полной нативной приёмки.
4. **Ghostscript (`gs`) fallback полностью удалён — требуется Poppler (`pdftoppm` / `pdftocairo`):**
   - При запуске на Windows каталог `POPPLER_BIN` должен быть доступен в `PATH` процесса; резервного вызова `gs` больше нет.
5. **Повышенные привилегии `Administrator` и доверенные документы:**
   - Запуск под учётной записью `Administrator` допустим только для доверенных документов (баннер отображается явно через `tz_runtime_info`, `-no-shell-escape` и `--disable-installer` принудительны, это **не** ОС-песочница).
6. **Сохраняющийся пост-`1.1` бэклог:**
   - Физический `W3` на **Windows 10 Pro x64**, подпись кода **Authenticode** (артефакт — неподписанный переносимый ZIP), пользовательский пилот **`T0–T8`** (`5` человек), нативный замер **`U-G3`** `10k/100k` `p95` на Windows 11 WebView2, кандидат **`Penrose`** (`BLOCKED`), а также нативные релизы `Linux R4–R5` и `macOS ARM M1/M4`.

## TikZarium Scientific Studio `v1.0.1` (`2026-12-11`, патч-релиз; актуализировано `2026-12-19`)

Релизные заметки: [RELEASE_NOTES_1_0_1_RU.md](RELEASE_NOTES_1_0_1_RU.md) · [RELEASE_NOTES_1_0_0_RU.md](RELEASE_NOTES_1_0_0_RU.md) · Пререквизиты: [WINDOWS_PREREQUISITES_RU.md](WINDOWS_PREREQUISITES_RU.md).

- Все ограничения `v1.0.0` ниже сохраняются для **`v1.0.1`** (`120/192 DPI` и физический `W3` на Windows 10 Pro x64 **не квалифицированы**; портативный ZIP **не подписан** Authenticode; внешние MiKTeX / LuaLaTeX / системные шрифты кириллицы и политика «только доверенные документы» без изменений).
- **Открытая проверка `v1.0.1` (`66b80ea`):** автоматические ворота `shiny239` (вкл. WebKit2GTK под `xvfb-run`), CI и `Win11-Tauri-v1.0.1` пройдены, однако последний полный **интерактивный** прогон `W3` на Windows 11 (`96 DPI`, Japanese IME, 6 инструментов, Export, Reopen) относится к `a878b3ac` (`2026-12-10`); ручная проверка изменений `v1.0.1` (`\\$`, скролл, Softwrap `Alt+Z`, вкладка `Код рисунка`, автообвязка без `varwidth.sty`) на Windows 11 остаётся рекомендуемым чеком.
- **Ограничения автообвязки `prepare_compile_source` (`v1.0.1`):** в `v1.0.1` директивы и библиотеки определяются по подстроке (`source.contains`); усиление с игнорированием `%`-комментариев и расширенным набором библиотек выполняется в цикле `v1.1.0` на `develop`.

## TikZarium Scientific Studio `v1.0.0` (`2026-12-10`, Tauri v2 + Rust, Windows 11 Pro x64)

Актуальные релизные заметки: [RELEASE_NOTES_1_0_0_RU.md](RELEASE_NOTES_1_0_0_RU.md) · Пререквизиты: [WINDOWS_PREREQUISITES_RU.md](WINDOWS_PREREQUISITES_RU.md).

1. **Масштабирование Windows выше `96 DPI (100%)` (`120 DPI / 125%`, `192 DPI / 200%`) не квалифицировано для `v1.0.0`:**
   - Интерактивный `W3`-прогон на Windows 11 Pro x64 (`build 22631`) выполнен и принят только при системном масштабе **`96 DPI (100%)`**.
   - Режимы **`120 DPI (125%)`** и **`192 DPI (200%)`** были заблокированы ограничением RDP-сеанса на контрольном стенде и по решению владельца от `2026-12-10` перенесены в пост-`1.0.0` бэклог (Linux/Xvfb WebKitGTK на `shiny239` не заменяет нативный DPI Windows WebView2/DWM).
2. **Физический интерактивный `W3` на Windows 10 Pro x64 перенесён в пост-`1.0.0` бэклог:**
   - В `v1.0.0` основной квалифицированной ОС является **Windows 11 Pro x64 (`build 22631`, `96 DPI`)**; на Windows 10 (`build 19045`) ранее подтверждены `AuditPortable` и `W4DeployRollback`.
3. **Неподписанный переносимый ZIP (без MSI/EXE-инсталлятора):**
   - Бинарные файлы `tikzarium-studio-tauri.exe` и `tikzarium-cli.exe` не имеют подписи кода Authenticode; при первом запуске Windows SmartScreen может показать стандартное предупреждение о неизвестном издателе.
4. **Внешние зависимости TeX, LuaLaTeX и системных шрифтов:**
   - TikZarium работает строго офлайн и не включает MiKTeX/TeX Live или шрифты; пользователь устанавливает их самостоятельно (см. [WINDOWS_PREREQUISITES_RU.md](WINDOWS_PREREQUISITES_RU.md)).
   - Для профиля **`LuaLaTeX`** в MiKTeX должны быть установлены пакеты `lua-uni-algos`, `luatexbase`, `ctablestack` и собран формат `luahbtex/lualatex.fmt`.
   - В документах `XeLaTeX` с кириллицей необходимо указывать установленный системный шрифт с кириллическими глифами (например, `\setmainfont{Arial}` или `\setsansfont{Arial}`).
5. **Повышенные привилегии и доверенные документы:**
   - Запуск под учётной записью `Administrator` допустим для локальной работы с предупреждением «только доверенные документы»; это не изолированная песочница (`-no-shell-escape` и `--disable-installer` сохраняются принудительно).

---

## Исторические записи (`10–11.11.2026`, эпоха egui)

## CURRENT SCIENTIFIC STUDIO v1.0.0 OPEN ITEMS — 11.11.2026

The [approved full ST-SCI release](RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md) has **NOT ACCEPTED** scientific corpus coverage (142/103, science AI88, PGFPlots), scientific Asymptote/Typst-CeTZ native editing/build/export, all UX/G3 and W2b/W3/IME/96-120-192/W4 on exact candidate. This previous issue list below documents only the historical narrow TikZ/Windows version and is incomplete for the new scientific release. No stable GO. The [execution plan](../plans/2026-11-11_SCI_1_0_EXECUTION.md) tracks current blockers with actual evidence. Old 96-DPI evidence is not new release acceptance.


> Релизный комплект находится на стадии подготовки. Действующий [scope UIX/1.0](../roadmap/WINDOWS_1_0_UIX_OWNER_OVERRIDE_20261110_RU.md) включает все UX-F01–F14, реальные **100%/125%/200% = 96/120/192 DPI**, W2b/W3/IME/W4. Историческое доказательство при 100% относится к source `488a9687`, а не к любому следующему EXE. Текущий порядок работ — [единый roadmap](ROADMAP.md).

## Дисплей и RDP

- **125% / 120 DPI** и **200% / 192 DPI**: испытания [#161](https://github.com/i-shutov/tikzarium/issues/161) обязательны для Windows 1.0 по последнему UIX-решению владельца. Физическое доказательство пока отсутствует; статус `NOT_RUN/BLOCKED` сохраняется до фактической проверки. Масштабирование RDP-картинки не заменяет DPI окна.
- GUI использует OpenGL2+; некоторые Windows RDP-сеансы не предоставляют подходящий OpenGL. Применявшаяся в лабораторных тестах Mesa llvmpipe работала с DLL только в каталоге QA и **не входит в пользовательский portable-дистрибутив**. Нативный запуск на совместимом GPU требуется проверить в W4 clean-machine.

## Шрифты / ввод

- XeLaTeX не гарантирует кириллицу в шрифте Latin Modern Sans, который может выбираться через `\sffamily` стартового примера. При вставке `Точка` получено `Missing character`; успешная физическая проверка PDF выполнялась с явно установленным Arial, embedded+ToUnicode. Пользователь должен выбрать реально установленный кириллический fontspec-шрифт; приложения не должны автоматически менять произвольные `.tex` и не распространяют Arial. См. [#159](https://github.com/i-shutov/tikzarium/issues/159).
- Русская клавиатурная раскладка проверена через физические события; сложный IME composition/preedit (например, для японского/китайского) не проверен. Не записывать IME composition как PASS на основании вставки из clipboard или русской раскладки.

## Дистрибутив / зависимости

- Подтверждённый CI-кандидат — **переносимый ZIP**, не полноценный MSI/EXE-инсталлятор; для stable требуется отдельно принять W4 на чистом Windows10 (развёртывание, запуск, удаление и откат).
- Внешние MiKTeX/XeLaTeX и необходимые пакеты пользователь устанавливает отдельно; программа не включает TeX и шрифты, shell escape по умолчанию отключён.
- Подпись исполняемого файла/инсталлятора пока не подтверждена. До реальной проверки сертификата не сообщать «подписано»; об отсутствии подписи предупреждать открыто.
- Физический Windows Server W2b full UI acceptance и clean-machine W4 — отдельные release gates и пока не подтверждены. Полный Windows10 W3 включает фактические 96/120/192 DPI и отдельный IME composition/preedit.

## Проверенная исходная точка

[Акт независимой W3-96DPI приёмки](W3_WIN10_20261110_INDEPENDENT_ORIGINAL_REVIEW_RU.md), source `488a9687c404f9714eecbcb8ccb4edbf97a54d89`, EXE SHA256 `f8f534d36d5fd26fcef5f8c47094871bc81882c3cfbb25411ad46975da3915a5`. После новых merge необходимо пересобрать/проверить точный конечный релизный SHA и затронутые регрессии.
