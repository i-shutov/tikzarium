# Приёмка волн `TS-0…TS-8` (ТЗ v3.2): полная семантика PGF/TikZ

**Дата:** `2026-12-23`  
**Ветка:** `develop` (база `v1.1.0` / `caa3b7f` на `main` не затронута, версии манифестов остаются `1.1.0` по правилу `AGENTS.md` §18)  
**Контур проверки:** `shiny239` (`Ubuntu 24.04 x86_64`, `ruser@10.0.1.239`, `UNIT_EVENT` / `HOSTED_GUI`).  
**Нормативная спецификация:** [TIKZ_FULL_SEMANTICS_SPEC_RU.md](../docs/TIKZ_FULL_SEMANTICS_SPEC_RU.md) · **План:** [2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md](../plans/2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md).

## 1. Реализация по волнам

| Волна | Коммит | Ключевое содержание |
| --- | --- | --- |
| Спецификация | `27c0974` | `ТЗ v3.2`, мастер-план `TS-0…TS-8`, аудит `2026-12-23_TIKZ_SEMANTICS_DEEP_AUDIT_RU.md` |
| `TS-0` | `56536d0` | Неразрушающая Tier-2 PGF-телеметрия (`_tz_driver.tex`, `TZP:` через `\wlog`/`\write-1`, `0.00000 pt` `/CropBox`, калибровка 1:1), 18 TOML-манифестов, 42 библиотеки TikZ |
| `TS-1` + `TS-2` | `d0b3717` | Dual-runtime zero-regex Clean-TikZ CST (Rust + TS, 37-кейс контракт), `+2` IPC (`24` `#[tauri::command]`), каскад `pgfkeys`, стек `CTM`, `pgfonlayer`, `CanvasScopedClipsDefs`, `InspectorStyleCascadeCard` |
| `TS-3` | `f10a4ca` | `pgfmath`, `\tikzmath`, все 10 систем координат, `calc`/`let`, `\foreach` preview, `< 2 мс` `SceneDependencyDag` |
| `TS-4` | `4b8fc59` | `PathActionGraph` (9 действий, 17 сегментов), `scan_general_native_plots` (`SC-PLOT-008`), `CanvasCleanSceneLayer`, `InspectorPathAndVisualsCard` |
| `TS-5` | `858ef6b` | `CleanNodeSpec` (`multipart`, `label`/`pin`, `fit`, `positioning`), 25 пар пересечений кривых (вкл. De Casteljau Cubic–Cubic), `PGF-QUOTES-BABEL`, `CanvasRelationalSnapOverlay`, `InspectorRelationalNodeCard` |
| `TS-6` | `f177f22` | `\matrix` (`ampersand replacement=\&`, `PGF-MATRIX-BEAMER-AMP` + QuickFix), `chains`, `trees`/`mindmap`, `\graph` + LuaLaTeX `graphdrawing` `#68` guard, `InspectorStructuralLayoutCard` |
| `TS-7` | `365c491` | 11 пакетных CST-адаптеров (`pgfplots`, `tkz-euclide` + Lua `#65`, `circuitikz`, `tikz-cd`, `forest`, `chemfig`/`modiagram`/`mhchem`, `tikz-3dplot`, `tikz-optics`, `stanli`, `tikz-dimline`, `quantikz`), удаление режимов `'canvas-n1'`/`'hybrid'` (чистый `'native-tex'`), `InspectorUnifiedScientificCard` |
| `TS-8` | *(текущий)* | Полные корпусные тесты (`142 SCI142 + 20 MSU + 88 AI88`), `G3`, синхронизация реестров, `shiny239_qa.sh --mode full`, визуальная проверка скриншотов Xvfb, финальный `review-agent` |

## 2. Независимые ревью (`review-agent`)

1. **`TS-0 + TS-1` (`d8828e7d`)**: исправлены `10/10` замечаний (`2 P1`, `5 P2`, `3 P3`).
2. **`TS-3 + TS-4` (`23c3f924`)**: исправлены `8/8` замечаний (`2 P1`, `4 P2`, `2 P3`).
3. **`TS-5 + TS-6 + TS-7` (`f5a4d94f`)**: исправлены `7/7` замечаний (`1 P1`, `4 P2`, `2 P3`), включая `bodyEnd`-clamping в `planInsertMatrixRow`, allowlist `CIRCUITIKZ_BIPOLES`, лимиты `MAX_GRAPH_EDGES = 4096` / `MAX_GRAPH_GROUP_ITEMS = 128`, bare `pic[...]` в `detectQuotesBabelWarning`, per-picture ключи в `CanvasRelationalSnapOverlay`, отступ многострочного `\chemmove` и `canvas_primitive_count: 0` в `extension.preview`.
4. **`TS-8` (`d25e4a96`)**: исправлены `3/3` замечаний точности реестра (`SC-GEO-007`, `SC-PATH-005`, `SC-GEO-010` честно оставлены в статусе `partial` с точным описанием открытой части); также по результатам визуальной инспекции скриншотов `Light`/`Midnight` устранены обрезка кнопки `+ Стиль` (`min-w-0`) и переносы счётчиков в заголовках карточек Инспектора.

## 3. Результаты проверок на `shiny239`

- **Корпусные тесты (read-only):**
  - `full_tikz_semantics_corpus` (`0.15s`): `SCI142` (`142` фикстуры, `142` `tikzpicture`, `2642` пути, `17` осей `pgfplots`, `302` `pgfkeys`), `MSU20` (`20/20` образцов, `20` `tikzpicture`, `0` ложных ошибок, SHA-256 Undo в памяти), `AI88` (`88` строк CSV: `85 XeLaTeX + 3 LuaLaTeX #65/#68/#86`, `17` `.tex`-примеров, явные Lua-гарды).
  - `tikzCstFullCorpusAcceptance.test.ts`: `21/21` в пакете с `requirementsLedger` и `packageCanvasSemantics` (`883 ms`), `G3` `10k`-строчный инкрементальный пересчёт DAG в пределах бюджета (`14.93 ms` включая сборку документа).
- **Tier-2 телеметрия и утилиты:** `pgf_telemetry` `5/5 PASS`, `test_release_1_0_docs_and_w2_focus.py` `7/7 OK`, `test_qa_cargo_lock.py` `8/8 OK`.
- **Полный прогон `shiny239_qa.sh --mode full` (`JOB_ID=ts8-full-qa`):** `20/21` шагов `exit=0` (`frontend_npm_ci/test/lint/build/playwright_smoke=0`, `rust_shared_fmt/test/clippy=0`, `tauri_rust_test/clippy/build=0`, `tauri_xvfb_startup/viewports=0`, `cli_build_bin/doctor/3 XeLaTeX PDF=0`, `cargo_target_gc=0`); единственное `tauri_rust_fmt=1` (`src-tauri/src/patch_engine.rs`) исправлено и проверено `cargo fmt --all -- --check`.
- **Playwright smoke + скриншоты (`1360×820`, Light/Midnight):** `PLAYWRIGHT_SMOKE_PASS` (5 доменов, `ЙЦУКЕН` `Ctrl+KeyK`, live API, `scrollLeft=0`); просмотрены `light-01-tex.png`, `midnight-01-tex.png`, `light-02-popover.png`.
- **Исторический аудит `qa_ux_f01_f14_audit.py`:** `12/14` (`UX-F03` и `UX-F13` ожидают буквальный `lower === 'f'/'k'/'z'`, тогда как `App.tsx` со времён Волны B намеренно использует `ev.code` для совместимости с русской раскладкой `ЙЦУКЕН`).

## 4. Честные границы платформы и приоритета

- Квалификация `TS-0…TS-8` выполнена на `shiny239` (`UNIT_EVENT` / `HOSTED_GUI`).
- Windows 11 Pro x64 `96 DPI` smoke относится к выпущенному бинарнику `v1.1.0` (`857740b`); режимы `120/192 DPI` остаются `NOT_RUN / BLOCKED_BY_RDP_SCALING`.
- Этап `ST-DATA` (табличный импорт, очистка, статистика, Data Figure) **не начинался** и остаётся строго последним (`QUEUED_BY_PRIORITY`).
- Сторонние файлы `roadmap/**`, `crates/tikzarium-app/src/**`, `Cargo.lock`, `package.json` не изменялись.
