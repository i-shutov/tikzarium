# Разбор дельта-ретеста Win11 VPS `.151` (`ff39e2d`) и исправление 80-колоночного переноса `LuaHBTeX`

- **Дата:** `2026-12-27`
- **Стенд:** `VM-15971F09-E44` (`178.171.122.151`, Windows 11 Pro `25H2 build 26200`, `96 DPI / 100%`, RDP `Session 2` `WinSta0\Default`, `MiKTeX 26.5`, `MiKTeX-XeTeX 4.18`, `LuaHBTeX 1.25.7`, `Poppler 26.09.0`, `WebView2 159.0.4402.78`).
- **Испытанный коммит:** `ff39e2d9448e53462b43a6b0f6b99f603624dbd4` (`develop`).
- **Пакет доказательств (`Session 2`):** `TikZarium_W3_ff39e2d_retest.zip` (`6 595 918` Б, SHA-256 `d211db68ee57644f0efdbf7065f99ea304e4f98ebbf994e7ed27fc15589062a1`, `testzip() = None`, `19` файлов, `0` symlink/traversal, `ARTIFACT_SHA256.txt` `18/18 OK`, `binary-sha256.txt` совпал с `e50889199cead2e63e9e5af1b56782f78254a8673b6b7e797403d932a98f4da6`).

---

## 1. Итог 4-точечного дельта-ретеста (`ff39e2d`)

| Ретест | Статус | Фактическая проверка (`Session 2`, `96 DPI`) |
| --- | :---: | --- |
| **1 (`D.2` — перенос длинных путей)** | **`FAIL`** *(частичный)* | **XeLaTeX — `PASS`:** `Строка 7 · XELATEX-ERR`, кнопка `К строке 7 →` работает, ведущий `\` виден (`retest-01-line7-active-buffer.png`). **LuaLaTeX — `FAIL`:** `/surface-scratch.tex:7` классифицирован как внешний файл, переход в активный буфер заблокирован (`retest-01-lualatex-external.png`). |
| **2 (`BPMN-XML-MALFORMED`)** | **`PASS`** | После `<broken` после `</bpmn:definitions>` панель `Валидация 1` показывает `BPMN-XML-MALFORMED стр. 92`, кнопка SVG заблокирована (`Экспорт SVG заблокирован (1 ош.)`) (`retest-02-bpmn-malformed-blocked.png`). |
| **3 (`D.3.5` — `PGFPlots` `10/6` и Undo)** | **`PASS`** | Исходные `10.00`/`6.00`, изменение `11`/`7` (`Enter`/`Tab`), `Escape` отменил `99` без коммита, `2× Ctrl+Z` вернули и код, и верхнюю карточку на `10.00`/`6.00` (`retest-03-pgfplots-undo-synced.png`). |
| **4 (Плавающий `CanvasSelectionQuickBar` и 7 стилей)** | **`PASS`** | Тулбар плавает над выделенным отрезком без обрезки (`Дублировать`, `Копировать TikZ`, `К строке 11`, `Удалить`, цвет/толщина); видны все 7 полей стиля `InspectorCleanPrimitiveCard`; `Дублировать` + `Ctrl+Z` без `% tikzarium:n1:` (`retest-04-floating-quickbar-and-7styles.png`). |

*Честные ограничения:* `120/192 DPI` — `NOT_RUN / BLOCKED_BY_RDP_SCALING`; японский/CJK IME исключён решением владельца `2026-12-23`.

---

## 2. Корневая причина сбоя `LuaLaTeX` (подтверждена на живом `VM-15971F09-E44`)

Прямой зонд `xelatex.exe` и `lualatex.exe` (`MiKTeX 26.5`) на `.151` показал:
- **`MiKTeX-XeTeX 4.18`** переносит строки `.log` ровно на **79** символах (`LEN=079`).
- **`LuaHBTeX 1.25.7`** переносит строки `.log` ровно на **80** символах (`LEN=080`), а `stdout` — на 79.
- Обе программы под MiKTeX игнорируют переменную окружения `max_print_line=10000`.
- Каталог `C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-ff39e2d/w3-rdp/evidence-retest` имеет длину ровно **80** символов, поэтому `LuaHBTeX` переносил строку строго перед `/surface-scratch.tex:7: ...` (`LEN=080`), что не попадало под старую проверку `raw.len() == 79` в [diagnostics.rs](../crates/tikzarium-core/src/diagnostics.rs).

---

## 3. Исправление, ревью и верификация на `shiny239`

Изменения внесены только в [diagnostics.rs](../crates/tikzarium-core/src/diagnostics.rs) (LF, без правки lock-файлов):
- Добавлено определение ширины переноса движка по заголовку `.log`: `detect_tex_wrap_width` (`LuaHBTeX`/`LuaTeX` → `80`, `XeTeX`/`pdfTeX` → `79`, fallback без заголовка → `79..=80`).
- Синхронизированы префиксы `starts_new_tex_diagnostic_record` и `is_non_path_log_record` (`LaTeX Font Info:`, `File:`, `Document Class:`, `Class `).
- Добавлена обработка `(`-префикса, Windows/UNC (`\\?\`, `\\server\share\...`, `[A-Za-z]:[/\\]`) и Unix/относительных путей (`/` и `./` после `is_non_path_log_record`) с ограниченным 2-строчным просмотром вперёд (`starts_wrapped_file_line_error`), чтобы предупреждения с путями без `:line:` не обрезались.
- Добавлены 4 юнит-теста (в т.ч. точный 80-колоночный `LuaHBTeX`, двойной перенос сообщения, защита от склейки с 80-колоночной строкой `File:`, `(`-префикс, Unix-путь, 79-колоночная строка в логе `LuaHBTeX` и предупреждение с `C:/...`).

**Независимый `review-agent` (`f0bcac37`):** выявил 3 `P2` (`(`-префикс/UNC/Unix пути, рассинхрон `starts_new_tex_diagnostic_record`, ложное срабатывание `79..=80` в логе `LuaHBTeX` и 80-байтовые кириллические строки) и 1 `P3` (обрезка предупреждения перед `C:/...`). Все замечания устранены (упрощена `is_fresh_file_err_start` под `clippy::if-same-then-else`; ограничение с 40-символьной кириллической строкой при отсутствии live-данных о byte-vs-codepoint переносе `LuaHBTeX` честно отмечено в отчёте ревью).

**Проверки на `shiny239`:**
- `cargo fmt --all -- --check`: `FMT_OK`
- `cargo test -p tikzarium-core`: `126 passed; 0 failed; 1 ignored` (unit) + `19 passed` (`runner_unix`) + `2 passed` (`scientific_142_dependencies`) + `8 passed` (`scientific_142_one_figure_session`)
- `cargo test --manifest-path apps/tikzarium-studio-tauri/src-tauri/Cargo.toml`: `57 passed; 0 failed` (unit) + `4 passed; 0 failed` (`e2e_scientific_vertical`)
- `cargo clippy -p tikzarium-core --all-targets -- -D warnings`: `0` предупреждений
- `cargo clippy --manifest-path apps/tikzarium-studio-tauri/src-tauri/Cargo.toml --all-targets -- -D warnings`: `0` предупреждений

---

## 4. Следующий шаг

Пересобрать новый коммит `develop` на `VM-15971F09-E44` (`W0` + `M4` + `W4` + `W3 PrepareWorkspace`) и выполнить минимальный 1-пунктовый дельта-ретест **только Ретеста 1** (оба движка `XeLaTeX` и `LuaLaTeX` на пути каталога длиной `>= 80` символов) в RDP `Session 2` (`96 DPI`).

---

## 5. Итог приёмки Win11 VPS `.151` (`develop @ 24316c0`)

### Сборка и автоматические ворота (`Win11-Tauri-24316c0`)

| Артефакт / проверка | Статус / SHA-256 |
| --- | --- |
| `source_sha` | `24316c0ad2096076278a60b598c8be4e3f744602` (`LOCKFILES_UNTOUCHED=OK`, `C:` свободно `10.63 GB`) |
| `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip` (`v1.1.0`) | `d3f095373e1bdfb4035f01c61ed20004b62732009ecb7628f558dc2b756caebd` |
| `tikzarium-studio-tauri.exe` (PE subsystem `2`, GUI) | `30ddceb294c515cab60394a4cdc63bf75ee6f661c1be9c9d3a1ade2b899cc500` |
| `tikzarium-cli.exe` (PE subsystem `3`, CLI) | `65e822ffb2d4ebd0f5bef10504e198c16ceb836278373d9f531f29689d7c99bc` |
| `MANIFEST.sha256` | `ffb42b361598ab9ef51aa9b04ecea80f6f9dafa0bae173c65db54914841f7f32` |
| Portable Audit | **`PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10`** (`members_verified=6`, `PASS_HELP_NO_XELATEX_HOSTED_WINDOWS`) |
| `M4 Preflight` | **`PASS_M4_PREFLIGHT`** (`MiKTeX-XeTeX 4.18`, `LuaHBTeX 1.25.7`, `Poppler 26.09.0`, `WebView2 159.0.4402.78`, `windows-cyrillic` + `surface-gaussian` PASS) |
| `M4 W4DeployRollback` | **`PASS_W4_DEPLOY_ROLLBACK`** (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`) |
| `W3 PrepareWorkspace` | **`PASS_W3_WORKSPACE_PREPARED`** (`system_dpi=96`, `Get-GuiContext.ps1` и `evidence-retest\` готовы) |

### Интерактивный 1-пунктовый ретест (`TikZarium_W3_24316c0_retest1.zip`)

- **Целостность архива:** `1 044 203` Б, SHA-256 `57f9dbeff91de90c078c6bcc0a92c4934b29cfa9aa0df78008f8b03d54d9c0a3`, `testzip() = None`, `7` файлов, `0` traversal/symlink, `ARTIFACT_SHA256.txt` `6/6 OK`, `binary-sha256.txt` = `30ddceb294c515cab60394a4cdc63bf75ee6f661c1be9c9d3a1ade2b899cc500`.
- **Контекст сессии (`gui-context-session2.json`):** `Session 2`, `WinSta0\Default`, `input_desktop = Default`, `wts_state = 0`, `directory_path_length = 80`.
- **Ретест 1 (`D.2`, `surface-scratch.tex`, строка 7 `\nonexistentTikzCommandTest{}`):**
  - **`XeLaTeX` — `PASS`** (`retest-01-xelatex-active.png`): `Строка 7 · XELATEX-ERR`, кнопка `К строке 7 →` переводит курсор на `Стр. 7, стлб. 1`, ведущий `\` виден.
  - **`LuaLaTeX` — `PASS`** (`retest-01-lualatex-active.png`): `Строка 7 · LUALATEX-ERR` (НЕ внешний файл `/surface-scratch.tex`!), кнопка `К строке 7 →` переводит курсор на `Стр. 7, стлб. 1`, ведущий `\` виден.

### Сводное закрытие `4/4` дефектов Win11 VPS `.151` (`96 DPI`)

- **Базовый прогон `d45a782`:** классический `W3`, `v1.1.0/v1.2.0` (`01–07`, `09`), Волны 1–2 и корпус курсов МГУ `20/20` — `PASS` ([2026-12-26_WIN11_VPS_151_D45A782_TRIAGE_AND_FIXES_RU.md](2026-12-26_WIN11_VPS_151_D45A782_TRIAGE_AND_FIXES_RU.md)).
- **Дельта-ретест `ff39e2d`:** Ретесты 2 (`BPMN-XML-MALFORMED`), 3 (`PGFPlots` `10.00/6.00` + `Escape` + `2× Ctrl+Z`), 4 (плавающий `CanvasSelectionQuickBar` + 7 стилей `InspectorCleanPrimitiveCard` + `Дублировать`/`Ctrl+Z`) — **`PASS`**.
- **Точечный ретест `24316c0`:** Ретест 1 (`D.2` перенос длинных путей `79/80` колонок: `XeLaTeX` + `LuaLaTeX`) — **`PASS`**.

### Честные границы квалификации

- `120 DPI (125%)` / `192 DPI (200%)`: **`NOT_RUN / BLOCKED_BY_RDP_SCALING`**.
- Японский / CJK IME: исключён из обязательных ворот `W3` решением владельца `2026-12-23`.
- Физический `Windows 10 Pro x64` `W3` и подпись `Authenticode`: остаются в пост-`1.0` бэклоге (не заявляются как `PASS`).
- Ветка остаётся `develop` (слияние в `main` и создание тегов не выполнялись).

