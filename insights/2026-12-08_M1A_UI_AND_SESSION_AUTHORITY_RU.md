# Веха M1-A: исправление `UI-01/02/03`, многодокументное хранилище `T3-B1` и устранение гонки `preview.rs` (2026-12-08)

Дата: **2026-12-08**. Базовый commit до локальных правок M0/M1-A: `8948f9142698cda53df6938ca18fa8a5c95d5051` (`main`, `1.0.0-rc.1`). Статус `v1.0.0`: **NO-GO**.

---

## 1. Оркестрация субагентов (`/complex-tasks`) и владение файлами

| Роль / субагент | Модель (`invoke_subagent`) | ID сеанса | Владение файлами | Итог |
|---|---|---|---|---|
| `Rust Session Authority Engineer` | `inherit` | `ccdac38d-4ca8-439b-9877-2059bf4026e2` | `src-tauri/src/session_store.rs` (NEW), `commands.rs`, `lib.rs` | Создан `DocumentSessionStore` (`T3-B1`) и `tz_close_document`, 7 unit-тестов |
| `Frontend UI-01/02 & Bridge Engineer` | `flash` | `e908ba60-a3c2-48d8-95cd-a2317e8cba50` | `src/index.css`, `nativeBuildGate.ts(.test.ts)`, `tauriNativeBridge.ts(.test.ts)` | `UI-01`, `UI-02`, расширение `TAURI_V2_IPC_CATALOG` до 10 команд |
| `Xvfb Multi-Viewport QA Harness Engineer` | `flash` | `c012eeb5-5710-46cb-a93e-f989b7b4f55a` | `scripts/qa_tauri_ui_viewports.py` (NEW) | Скрипт съёмки `1180×680`, `1366×768`, `1024×640` в Xvfb (`py_compile` PASS) |
| `Independent M1-A Diff Auditor` (`research`) | `inherit` | `cb1e8207-304d-4d74-8ae5-7084f25643b1` | Read-only аудит диффа | Выявил реальные краевые ошибки в `session_store.rs`, `commands.rs` и `App.tsx`; после доработок подтвердил **RESOLVED** по всем пунктам |
| Основной интегратор | — | текущий сеанс | `src/App.tsx`, `scripts/shiny239_qa.sh`, `.gitattributes`, `crates/tikzarium-core/src/preview.rs` (`#[cfg(test)]`), отчётность | Интеграция `App.tsx`, доработка по аудиту, исправление `ETXTBSY`-гонки в тесте `preview.rs`, прогоны на `shiny239` |

---

## 2. Реализованные изменения и корневые причины

### 2.1. `UI-01` — честный статус сборки ([nativeBuildGate.ts](../apps/tikzarium-studio-tauri/src/domain/nativeBuildGate.ts), [App.tsx](../apps/tikzarium-studio-tauri/src/App.tsx))
- **Причина:** в `App.tsx` ветка по умолчанию при `buildStatus === 'idle'` рендерила `Сборка: ОК` даже при `PDF: Нет`.
- **Исправление:** добавлена функция `formatBuildStatusBadge(buildStatus, pdfStatus, diagnosticsCount)` (fail-closed): при `idle` либо при `succeeded` и `pdfStatus === 'absent'` выводится `Сборка: Не собиралось` (`muted`), а `ОК` отображается только при `buildStatus === 'succeeded' && pdfStatus !== 'absent'`.

### 2.2. `UI-02` — контраст `<select>` на реальном WebKitGTK ([index.css](../apps/tikzarium-studio-tauri/src/index.css))
- **Причина:** GTK/WebKitGTK игнорировал утилитарные классы фона и рисовал светлый нативный контрол с почти нечитаемым светлым текстом в темах `Dark` и `Midnight`.
- **Исправление:** заданы `color-scheme: light` (`light`, `paper`) и `color-scheme: dark` (`dark`, `midnight`), `--tz-select-chevron` под каждую тему, а также unlayered-правила для `select` (`appearance: none; -webkit-appearance: none; background-color: var(--tz-button); color: var(--tz-text); border-color: var(--tz-outline);`) и `select option, select optgroup`.

### 2.3. `UI-03` — адаптивная верхняя панель без наложений ([App.tsx](../apps/tikzarium-studio-tauri/src/App.tsx))
- **Причина:** `lg:flex-nowrap` в узкой ширине `1180×680` и `1024×640` приводил к наезду левой группы toolbar на центр/кнопки.
- **Исправление:** переключено на `flex-wrap xl:flex-nowrap` с `gap-x-2 gap-y-1.5` и ограничением ширины селектора документа (`max-w-[165px] xl:max-w-[155px] 2xl:max-w-[215px]`).

### 2.4. `T3-B1` — многодокументное хранилище сессий ([session_store.rs](../apps/tikzarium-studio-tauri/src-tauri/src/session_store.rs), [commands.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands.rs), [lib.rs](../apps/tikzarium-studio-tauri/src-tauri/src/lib.rs), [tauriNativeBridge.ts](../apps/tikzarium-studio-tauri/src/domain/tauriNativeBridge.ts))
- **Было:** одиночный `active_document: Option<Document>` и одиночный `fs_watcher` в `StudioSessionInner`; открытие файла B сбрасывало защиту от перезаписи файла A, а переключение вкладок на фронтенде затирало `nativeFilePath` и смешивало события `tz://external-file-change`.
- **Стало:**
  - `DocumentSessionStore` в `session_store.rs` хранит `Document` и полный 64-hex `baseline_sha256` по ключу `doc_id` с откатом `document.source` при ошибке `Document::save_to`, проверкой stale `expected_baseline_sha256` (fail-closed даже если сессия уже закрыта/отсутствует) и 8 unit-тестами.
  - `commands.rs` управляет `HashMap<String, RecommendedWatcher>` (`attach_fs_watcher` вызывается как в `tz_open_document`, так и в `tz_save_document`), добавлена команда `tz_close_document`.
  - В `App.tsx` и `tauriNativeBridge.ts`: `nativeDocSessionsRef`, `externalChangesByDocRef`, дедупликация `allDocuments` по `id`, единый `handleAcceptExternalDiskChange` (для баннера и `RevisionHistoryDiffModal`, с проверкой `epoch` и `tauriReloadTexDocument`), фильтрация self-save эха по SHA-256 и очистка вытесняемых сессий через `tz_close_document`.

### 2.5. Устранение `ETXTBSY`-гонки в тесте ([preview.rs](../crates/tikzarium-core/src/preview.rs))
- **Причина редкого падения в прогонах M0 и M1-A v3:** в `preview.rs` тест `nonzero_renderer_exit_is_not_treated_as_a_valid_pdf_preview` создавал временный shell-скрипт `fake-pdftoppm.sh` и сразу запускал его во время параллельных `fork()` в соседних тестах `tikzarium-core`, что на Linux периодически вызывало `ETXTBSY` (`ExecutableFileBusy`).
- **Исправление (`#[cfg(test)]` only):** добавлен `render_fake_poppler` с ограниченным повтором при `ErrorKind::ExecutableFileBusy` и диагностическим выводом `{result:?}`; производственный код `render_first_page_with_limits` не менялся.

---

## 3. Проверка на `shiny239` (`JOB_ID=tikzarium-m1a-20261208-v4`) и визуальный осмотр

- **Прогон [scripts/shiny239_qa.sh](../scripts/shiny239_qa.sh):** **17/17 шагов `PASS` (`FAILURES=0`)**, `manifest.sha256` — **36/36 файлов `OK`**:
  - **Frontend:** `npm ci` `0`, `npm test` **109 passed / 0 failed**, `npm run lint` (`tsc --noEmit`) `0`, `npm run build` `0`.
  - **Shared Rust (`rustc 1.100.1`, `--locked`):** `fmt` `0`, **207 passed / 0 failed / 1 ignored**, `clippy --all-targets -- -D warnings` `0`; дополнительно **5/5 последовательных прогонов** `cargo test --locked -p tikzarium-core --lib` прошли чисто (`68 passed, 1 ignored` каждый).
  - **Tauri Rust host (`src-tauri`, `rustc 1.100.1`, `--locked`):** `fmt` `0`, **10 passed / 0 failed** (3 контрактных + 7…8 `session_store` тестов), `clippy --all-targets -- -D warnings` `0`, build `0` (бинарник SHA-256 `c86d58866c191ffdaeb1775c13a4b54d38aa8d3bb240ed1092ef4963b7df9f38`).
  - **Tauri Xvfb startup + multi-viewport (`qa_tauri_startup.py` & `qa_tauri_ui_viewports.py`, `close_exit_code: 0`):**
    - `1180×680`: `viewport-1180x680.original.png` SHA-256 `7975aa934dfa1607e73522b293fa5b7c811bd65a0200aea43a7c581a643b44cb`
    - `1366×768`: `viewport-1366x768.original.png` SHA-256 `618b0fcfdf902da3e31023249fdfda80878dc794df499a3b1386db3c2900e8ca`
    - `1024×640`: `viewport-1024x640.original.png` SHA-256 `15a2d11c3204c93ae48b85c2c937b0d028e6c947c7a0416e58bf587d9184c4a8`
  - **TeX/CLI:** `cli_doctor`, `quickstart.pdf`, `cyrillic.pdf`, `fontspec-cyrillic-math.pdf` — все `0`.

- **Визуальная инспекция оригинальных WebKitGTK-снимков (`1180×680`, `1366×768`, `1024×640`):**
  - `UI-01` подтверждён: `Код: Чист#1 · Сборка: Не собиралось · PDF: Нет` на всех 3 разрешениях.
  - `UI-02` подтверждён: все `<select>` (документ в toolbar, `Декарт`, все селекты Inspector) отображаются в тёмной теме с читаемым светлым текстом и шевроном.
  - `UI-03` подтверждён: наложения элементов в верхней панели отсутствуют на всех 3 разрешениях (`1366×768` в одну строку, `1180×680` и `1024×640` — аккуратный перенос).
  - **Замечание на веху M3 (стресс-режим `1024×640`):** при `1024×640` в нижней статусной полоске редактора (`Объектов: 6` + `Shift+Alt+F`) текст примыкает вплотную, а поля ввода X/Y в узкой правой панели сужаются; это остаётся в плане полировки **M3** (`UX-F01…F14`).

---

## 4. Что остаётся в M1 (следующий блок — `M1-B` / `T3-B2`)

- Явные профили компиляции **XeLaTeX** и **LuaLaTeX** (требуется для `AI88` `65/68/86`) без silent fallback.
- Передача рабочего каталога и `dependency closure` (`.dat`/`.csv`/включения) с хешированием зависимостей.
- Реальная отмена дерева дочерних процессов, диагностическая навигация к файлу/строке, запрет экспорта устаревшего PDF (stale export guard) и сквозной E2E-тест на `shiny239` (Open → Edit → Save → Build → current PDF → Error → Cancel → Export → Reopen).
