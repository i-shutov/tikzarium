# Отчёт по параллельной реализации и верификации **`M2-B`** и **`M3-B`** на `shiny239`

**Дата:** 2026-12-08
**Базовый коммит (`HEAD`):** `8948f9142698cda53df6938ca18fa8a5c95d5051` (`1.0.0-rc.1`, рабочее дерево с незафиксированными изменениями).
**Итоговый статус `v1.0.0`:** **`NO-GO`** (прогоны Linux/Xvfb/TeX Live на `shiny239` подтверждают сборку, IPC, корпусную компиляцию и `G3` на уровне разработки/регрессии, но **не** заменяют обязательный физический gate **Windows 10 Pro x64 `M4`** `W0/W1/W3 IME + 96/120/192 DPI + W4`).

---

## 1. Участники оркестрации (`/complex-tasks`)

| Роль | Тип | Модель | Conversation ID | Область владения и итог |
| --- | --- | --- | --- | --- |
| Rust Scientific Bridge & CP09 IPC Engineer | `self` | `inherit` (модель координатора) | `fd226aa4-41b6-484a-bc21-b9996919b4b0` | [scientific_bridge.rs](../apps/tikzarium-studio-tauri/src-tauri/src/scientific_bridge.rs), обёртки `tz_scan_scientific_source` и `tz_plan_scientific_literal_edit` в [commands.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands.rs) и [lib.rs](../apps/tikzarium-studio-tauri/src-tauri/src/lib.rs) |
| G3 Performance & Digest Engineer | `self` | `inherit` (модель координатора) | `803d3a57-8bea-44d4-983a-a2282bdf8e2d` | Бесшаблонный SHA-256 [sourceDigest.ts](../apps/tikzarium-studio-tauri/src/domain/sourceDigest.ts), `O(\|patch\|)` `byteDelta` и `indexOf` в [sourcePatchEngine.ts](../apps/tikzarium-studio-tauri/src/domain/sourcePatchEngine.ts), [sourceDigest.test.ts](../apps/tikzarium-studio-tauri/src/domain/sourceDigest.test.ts), rolling-бенчмарк в [qa_tauri_g3_bench.py](../scripts/qa_tauri_g3_bench.py) |
| Corpus AT4/AI88 & Visual Guide Harness Engineer | `self` | `flash` | `ab65d2ca-2cc2-435f-aeb9-c04e403e33fc` | Детализация `nullfont`, `--include-at4`, `--ai88-audit` в [qa_shiny239_corpus.py](../scripts/qa_shiny239_corpus.py) и Xvfb-стенд [qa_tauri_visual_guide.py](../scripts/qa_tauri_visual_guide.py) |
| Independent M2-B & M3-B Diff Auditor | `research` | `inherit` (модель координатора) | `717a1692-8dd6-48e1-a8f5-cf5fb22361eb` | Read-only аудит IPC-паритета `camelCase`, UTF-8↔UTF-16, Undo/stale guard, SHA-256, read-only `kpsewhich` и замороженных ограничений — **`OVERALL PASS`** |

> Основной агент-интегратор выполнил связывание [tauriNativeBridge.ts](../apps/tikzarium-studio-tauri/src/domain/tauriNativeBridge.ts) (13 IPC-команд), панели **«Научный инспектор CP09 (Rust)»** в [InspectorAndHelpPane.tsx](../apps/tikzarium-studio-tauri/src/components/InspectorAndHelpPane.tsx), [App.tsx](../apps/tikzarium-studio-tauri/src/App.tsx) (debounced scan с защитой от устаревших ответов + `applyCheckedSourcePatch` и единая Undo-транзакция), 3 правки `rustfmt` и уточнение `NULLFONT_CHAR_PATTERN` / `pgflibrary*.code.tex` в [qa_shiny239_corpus.py](../scripts/qa_shiny239_corpus.py).

---

## 2. Реализованные изменения (`M2-B` + `M3-B`)

- **Rust ↔ Tauri v2 IPC мост CP09 ([scientific_bridge.rs](../apps/tikzarium-studio-tauri/src-tauri/src/scientific_bridge.rs)):**
  - `byte_offset_to_utf16` и `OffsetMapper` переводят байтовые диапазоны UTF-8 в смещения UTF-16 для JS/React без `unwrap`/`expect`/`panic!` в рабочем коде.
  - `tz_scan_scientific_source` опрашивает только проверенный whitelist литеральных ключей через `literal_key_value` + `scientific_property_help_for_kind` (без выдумывания defaults) и лексические внешние ресурсы `.dat`/`.csv`/`\input`.
  - `tz_plan_scientific_literal_edit` возвращает минимальный `SourcePatch` в координатах UTF-8/UTF-16 и структурированные отказы (`source_conflict`, `opaque`, `unsupported_key`, `ambiguous_key`, `invalid_literal`, `instance_out_of_range`).
  - Покрыто 7 Rust unit-тестами в `scientific_bridge::tests` (все 4 AT4-оригинала `surface-gaussian`, `parametric-helix`, `group-plots`, `table-derived-column`; `SCI142` `SR/SV-040` и `AK/F14_3`; многобайтовый префикс кириллица+математика+emoji; негативные сценарии).
- **UI «Научный инспектор CP09 (Rust)» ([InspectorAndHelpPane.tsx](../apps/tikzarium-studio-tauri/src/components/InspectorAndHelpPane.tsx), [App.tsx](../apps/tikzarium-studio-tauri/src/App.tsx), [tauriNativeBridge.ts](../apps/tikzarium-studio-tauri/src/domain/tauriNativeBridge.ts)):**
  - Живой список распознанных конструкций (`Lexical` / `OPAQUE`), inline-редактирование безопасных литералов с подсказкой provenance (`verifiedTexDefault`, `editorLimit`, `manualSection`) через `applyCheckedSourcePatch` + одну Undo-транзакцию, и список внешних ресурсов со ссылкой перехода на строку.
- **Производительность G3 ([sourceDigest.ts](../apps/tikzarium-studio-tauri/src/domain/sourceDigest.ts), [sourcePatchEngine.ts](../apps/tikzarium-studio-tauri/src/domain/sourcePatchEngine.ts), [sourceDigest.test.ts](../apps/tikzarium-studio-tauri/src/domain/sourceDigest.test.ts)):**
  - Устранены построчные/поблочные аллокации (`DataView`, `Array.from`, `.entries()`), использован многоразовый буфер `encodeInto` и инлайн-раунды SHA-256 при побитовой эквивалентности с `node:crypto` (перекрёстные тесты `sourceDigest.test.ts` PASS).

---

## 3. Верификация на `shiny239` (оригинальные отчёты и SHA-256)

### Suite A v2 (`JOB_ID=tikzarium-m2b3b-20261208-v2`)
- Артефакты: `/ext/ruser/sandbox/artifacts/tikzarium-m2b3b-20261208-v2/`
- **Итог:** **`FAILURES=0` (17/17 PASS)**, `WORKSPACE_CHECK_OK`, **`36/36` `manifest.sha256` `OK`**.
- **Frontend:** `npm ci` `0`, `node --test` **`117/117` pass**, `tsc --noEmit` **`0` ошибок**, `vite build` за `702 ms` (**`0` предупреждений**, крупнейший чанк `domain-ledgers-YE3L7v6b.js` = `461.33 kB < 500 kB`).
- **Rust (`rustc 1.100.1`):** shared `fmt`/`clippy` `0` / **`281` passed, `3` ignored, `0` failed**; `src-tauri` `fmt`/`clippy` `0` / **`21/21` passed** (включая 7 тестов `scientific_bridge::tests`); новый Tauri-бинарник SHA-256 `3167792a46ca033ad80e36cf9e2bc10f32244efa1dc5585da86e6ba8ba8f028b`; Xvfb startup + 3 viewports + CLI `doctor`/`PDF` аудит `0`.

### Suite B v2 — Корпусная матрица и разбор `nullfont` (`/ext/ruser/sandbox/artifacts/tikzarium-corpus-m2b-20261208-v2/`)
- **`manifest.sha256`:** `corpus-report.json: OK`.
- **`SCI142` (`XeTeX 3.141592653-2.6-0.999995 (TeX Live 2023/Debian)`, `--jobs 4`):** **`142/142` PASS** (`FAIL_MISSING_PKG=0`, `FAIL_TEX=0`, `FAIL_PDF_AUDIT=0`, `TIMEOUT=0`, суммарное время `269.63 s` в первом полном проходе; все шрифты встроены).
- **Классификация `nullfont` (`nullfont_summary`):** из `120` предупреждений в 13 фикстурах Sarov (`SR-SV-003`, `006`, `007`, `009`, `010`, `024`, `025`, `027`, `028`, `029`, `030`, `035`, `038`) ровно **`120` = `stray_punct` (`;`, `.`, `0-9`, `p`, `t`)** и **`0` = `real_glyph` (`ids_with_real_glyphs: []`)** — потерянных авторских или математических глифов нет.
- **`AT4` (`roadmap/AI_TIKZ_SKILLS_2026-11-10/examples/*.tex`):** **`17/17` PASS** (`FAIL_MISSING_PKG=0`, `FAIL_TEX=0`, `FAIL_PDF_AUDIT=0`, `nullfont_warnings=0`).
- **`LuaLaTeX` smoke:** **`PASS`**; **`AI88` (`88` записей = `85 XeLaTeX` + `3 LuaLaTeX` `65/68/86`):** `ST-SCI=56`, отложено пост-1.0 `32` (`ST-ENG=14`, `ST-CHEMBIO=5`, `ST-OTHER=13`). Библиотеки TikZ/PGFPlots на `shiny239`: **`23/23` найдены (`libraries_missing: []`, включая `arrows.meta` → `pgflibraryarrows.meta.code.tex` и `optics` → `tikzlibraryoptics.code.tex`)**. Из `37` уникальных пакетов `.sty` найдено `31`, отсутствуют 6 deb-пакетов TeX Live 2023 (`chempid` пост-1.0, `lua-tikz3dtools` ID `86`, `optikz` ID `72`, `physketch` ID `70`, `tikz-optics.sty` при наличии `tikzlibraryoptics.code.tex` ID `33`, `tikzphysics` ID `69`) — зафиксировано честно без скрытой доустановки.

### Suite C — `G3` rolling-бенчмарк (`/ext/ruser/sandbox/artifacts/tikzarium-g3-m3b-20261208/`)
- **Маркировка:** `UNIT_EVENT_LINUX_SHINY239_NOT_WIN10_G3` (`3/3 manifest.sha256 OK`), честные последовательные мутации без попаданий в кэш.
- **`10k` (`10 006` строк, `1.2018 MiB`, 50 итераций):** `min=10.991 ms`, `p50=11.2 ms`, **`p95=20.862 ms` (`within_unit_budget: true` <= `50.0 ms`, ускорение 7.1x по сравнению с `148.155 ms`)**, cold SHA-256 `digest_p95=13.529 ms`, `rss=137.98 MB`.
- **`100k` (`100 006` строк, `12.0164 MiB`, 20 итераций):** `min=114.089 ms`, `p50=119.992 ms`, **`p95=138.957 ms` (ускорение 10.4x по сравнению с `1440.971 ms`)**, cold `digest_p95=122.84 ms`, `peak_rss=396.164 MB`.

### Suite D — Tauri Visual Guide на Xvfb (`/ext/ruser/sandbox/artifacts/tikzarium-vguide-m3b-20261208/`)
- **Отчёт:** `visual-guide-report.json` (`HOSTED_LINUX_X11_VISUAL_GUIDE_NOT_WIN10`, `close_exit_code=0`, **`9/9` `manifest.sha256` `OK`**, бинарник `3167792a...`).
- **Визуально проверены скачанные PNG (с совпадением SHA-256):**
  - `01-studio-default-1180x680.original.png` (`6a1848e4...`): в правой панели отображается живой **«Научный инспектор CP09 (Rust) · 6»** (`LEXICAL #0 Контур TikZ (draw) Стр.11` … `#5 Узел TikZ (node) Стр.16`), полученный из Rust IPC.
  - `04-editor-search-1180x680.original.png` (`53980940...`): `Ctrl+F` корректно открывает панель Find/Replace и Go to line.
  - `05-command-palette-1180x680.original.png` (`46be9319...`): `Ctrl+K` корректно открывает палитру команд поверх студии.

---

## 4. Следующие шаги перед **`v1.0.0` GO**
1. Интерактивный E2E-сценарий (Open → Edit → Save → Build → Cancel → Export → Reopen) + UX-F01…F14 матрица на `shiny239` для полного закрытия вех **`M2`/`M3`**, а также решение владельца по 5 недостающим `.sty` пакетам научного `AI88` в Ubuntu TeX Live vs целевом **MiKTeX на Windows 10** (`69/70/72/86` + `tikz-optics`).
2. Заморозка точного кандидатного `HEAD` SHA и физический **Windows 10 Pro x64 Gate (`M4`: `W0/W1/W3` IME + `96/120/192 DPI` + `W4`)**.
