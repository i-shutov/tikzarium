# TikZarium Studio — Десктопная редакция Tauri v2 + Rust (`apps/tikzarium-studio-tauri`)

Данная директория содержит нативную десктопную сборку **TikZarium Studio** на стеке **Tauri v2 + Rust (`edition = "2024"`)**, которая напрямую линкует доменные крейты репозитория:

- `crates/tikzarium-core` — строгий офлайн-запуск внешнего `xelatex` / `lualatex` (`-no-shell-escape`, запрет скрытой автоустановки пакетов MiKTeX `--disable-installer`), опционального внешнего `asy` (Asymptote `GPL-3+`, `-safe -noglobalread -noglobalwrite`), read-only `TexEnvironment::discover()` / `probe_package`, атомарное сохранение `Document::save_to` с защитой симлинков и внешних правок, `extract_diagnostics`;
- `crates/tikzarium-extensions` — декларативный каталог пакетов расширений, паспорт преамбулы `project_imports` и статический реестр прямых точек оригинальных PDF-мануалов `manual_anchors`.

При этом корневой `Cargo.toml`, `Cargo.lock` (`I40 qa_cargo_lock.py`) и нативный эталон `crates/tikzarium-app/src` (`egui = 0.33.3`, B42 lease) остаются нетронутыми, поэтому обе редакции (`egui` и `Tauri v2`) сосуществуют поверх одного чистого Rust-ядра.

## Архитектура IPC-моста (`#[tauri::command]`, 24 команды)

В десктопном окне Tauri v2 фронтенд общается с Rust напрямую по внутреннему IPC (`window.__TAURI_INTERNALS__.invoke`) **без Node.js и без локальных HTTP-портов**:

| Команда Rust (`src-tauri/src/lib.rs`) | Назначение и контракт безопасности |
| --- | --- |
| `tz_runtime_info` | Версия Tauri v2, платформа ОС, флаг `--devtools` и сводка обнаруженных `XeLaTeX` / `LuaLaTeX` / `Asymptote` / `Poppler`. |
| `tz_set_window_title` | Обновление заголовка нативного окна (`[*] <имя_файла> — TikZarium Studio`). |
| `tz_render_pdf_underlay` | Фоновая сборка `tikzarium_core::BuildService::run` (с временной обвязкой `standalone[tikz,border=6pt]` для голых сниппетов и `project_root: None` для временного `figure.tex`) + растеризация Poppler `pdftoppm`/`pdftocairo` (без Ghostscript) для живой кальки `0–100%` под холстом; привязана к ревизии и SHA-256 без source-only кэша. |
| `tz_render_asymptote` | Внешняя сборка `.asy` → PDF/PNG (`v1.1.0 / ST-SCI`) с явным `-tex none\|xelatex\|lualatex`, `-safe -noglobalread -noglobalwrite`, отменой процесса и без скрытого отката движка (не песочница ОС). |
| `tz_cancel_active_build` | Немедленная отмена активной сборки по цели (`tex`, `asymptote`, `typst`, `plantuml`, `bpmn`, `all`). |
| `tz_doctor_environment` | Read-only аудит `xelatex`, `lualatex` (`lualatex.fmt`), `kpsewhich`/`findtexmf`, `pdftoppm`, опционального `asymptote` и базовых пакетов TeX без сетевых загрузок. |
| `tz_open_document` | Чтение `.tex` / `.tikz` / `.asy` через `Document::load` с сохранением CRLF/LF и подписка `notify::RecommendedWatcher` (`tz://external-file-change`). |
| `tz_save_document` | Запись через `Document::save_to` с проверкой `expectedBaselineSha256` и защитой от перезаписи внешних изменений на диске. |
| `tz_close_document` | Закрытие сессии документа и снятие наблюдателя `notify::RecommendedWatcher` по `docId`. |
| `tz_apply_checked_patch` | Побайтово/UTF-16 выверенный `SourcePatch` с контролем SHA-256 ревизии и генерацией `inversePatch` для Undo. |
| `tz_render_manual_page` | Поиск локального лицензионного PDF через `kpsewhich` (`AGENTS.md п.5`) и рендер ровно одной страницы мануала `[page..page]`. |
| `tz_resolve_manual_token` | Разрешение команды LaTeX/TikZ в точную секцию, `NamedDest` и нормализованный `bbox` из `ManualAnchorCatalog::bundled()`. |
| `tz_export_pdf` | Экспорт подтверждённого актуального PDF на диск с проверкой SHA-256 исходника и сигнатуры `%PDF-`. |
| `tz_export_publication_graphic` | Публикационный экспорт актуального PDF → векторный SVG (`pdftocairo`, с проверкой безопасности SVG) или PNG 300/600 DPI (`pdftoppm`) с проверкой SHA-256. |
| `tz_list_course_samples` | Read-only каталог минимального множества уникальных TikZ-образцов из курсов (`fixtures/courses-tikz/registry.json`) с защитой от path traversal. |
| `tz_scan_scientific_source` | Лексическое распознавание научных конструкций CP09 (`PGFPlots`/`TableTypeset`/`NativePlot`) и `.dat`/`.csv` зависимостей с UTF-16 диапазонами. |
| `tz_plan_scientific_literal_edit` | Планирование минимального ревизионно-проверенного `SourcePatch` для литерального свойства научной конструкции (отклоняет `OPAQUE`). |
| `tz_render_typst` | Внешняя компиляция `.typ` (Typst / CeTZ) → PDF/PNG через `TypstBuildService`. |
| `tz_inspect_data_dependencies` | Read-only SHA-256 аудит локальных зависимостей данных (`.dat`/`.csv`) относительно файла проекта. |
| `tz_open_course_sample` | Безопасное открытие выбранного образца TikZ из каталога курсов. |
| `tz_open_relative_project_file` | Безопасное открытие относительного дочернего файла проекта для перехода по диагностике. |
| `tz_render_plantuml` | Внешняя компиляция PlantUML → SVG (`preview / HOSTED_GUI`). |
| `tz_validate_and_export_bpmn` | Нативная валидация OMG BPMN 2.0 XML + BPMNDI и экспорт SVG / standalone TikZ / XeLaTeX PDF (`preview / HOSTED_GUI`). |
| `tz_parse_tikz_cst` | Lossless многострочный Clean-TikZ CST парсер (`camelCase` + UTF-16 диапазоны). |
| `tz_plan_tikz_constraint_patch` | Планирование ревизионно-проверенной замены диапазона чистого TikZ или очистки устаревших `% tikzarium:n1:`. |

## Быстрый запуск разработки и сборки

### 1. Системные зависимости

- **Windows 10 / 11 (x64)**:
  - Rust **`1.100.1`** (из `rust-toolchain.toml`), Node.js `22+`
  - Системный Microsoft Edge **WebView2** (`webviewInstallMode: skip` — при отсутствии устанавливается владельцем отдельно и явно)
  - Локальный MiKTeX или TeX Live (`xelatex` / `lualatex` в `PATH` или `TIKZARIUM_XELATEX` / `TIKZARIUM_LUALATEX`), опционально `asy` (`TIKZARIUM_ASY`)

- **Ubuntu 22.04 / 24.04 (X11 / Wayland)**:
  ```bash
  sudo apt-get update
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev build-essential curl wget file \
    libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
    texlive-xetex texlive-pictures texlive-latex-extra poppler-utils
  ```

### 2. Запуск десктопного окна в режиме разработки

```bash
cd apps/tikzarium-studio-tauri
npm ci
npm test
npm run lint
npm run build
npm run tauri:dev
```

### 3. Сборка portable-артефактов (Windows x64 + Linux CI)

- Автоматическая сборка и проверка артефактов выполняются через [`.github/workflows/tauri-primary.yml`](../../.github/workflows/tauri-primary.yml) (джобы `frontend`, `native-linux` и **`windows-portable`**, собирающий и проверяющий `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip`) и ручной self-hosted [`.github/workflows/tauri-win11-runner-build.yml`](../../.github/workflows/tauri-win11-runner-build.yml).
- Самопроверка упаковщика Windows portable ZIP:
  ```bash
  python scripts/package_tauri_windows_portable.py --self-test
  ```
- Повседневная Linux/Xvfb-проверка на `shiny239` (не заменяет нативную квалификацию Windows WebView2):
  ```bash
  scripts/shiny239_qa.sh --workspace /path/to/ws --job-id <id> --source-sha <sha40>
  ```

## Источник, сборка и пределы текущей проверки

SourcePatch использует полный SHA-256 точных UTF-8 bytes и смещения UTF-16; 16-символьный digest остаётся только краткой квитанцией Save. Обратная правка помечается `lineEndingPolicy: exact`; no-op и Undo сохраняют смешанные LF/CRLF. Операции, разрезающие surrogate pair или CRLF, отклоняются.

PDF не существует до реального ответа внешнего компилятора (`XeLaTeX` / `LuaLaTeX` / `Asymptote`) с совпадающими исходником/revision и PDF-артефактом. Save/Build ожидает завершения записи; Cancel/ошибка Save не запускают сборку. Открытие и переключение PDF-панели не запускают компилятор. Старый source-only cache отключён.

Синхронный `EngineAdapter.applyPatch` — локальная проверка/preview. `tauriApplyCheckedSourcePatch` — отдельный async IPC-вызов Rust. Реальные native window/IME/DPI и научные PDF-проверки не заменяются unit/mock tests.
