# Чекпойнт: «Оставшийся хвост Ф1C», Фаза `Ф2` (`ST-UML`) и Фаза `Ф3` (`ST-BPMN`)

Дата: `2026-12-21`
Ветка: `feat/v1.1.0-f1c-tail-f2-uml-f3-bpmn` → fast-forward в локальный `develop` (без `git push`).
Диапазон коммитов: `e688ce8..4d9ac8e` (+ этот коммит инсайта):
- `e326c8c` — `feat(v1.2.0): deliver F1C tail, Phase F2 ST-UML, and Phase F3 ST-BPMN`
- `ee927b5` — `fix(v1.2.0): address review-agent P0-P3 findings across Rust, IPC, UML, BPMN and shell`
- `4d9ac8e` — `fix(rust): resolve plantuml/bpmn API signatures, cargo fmt, and 3-part UML manifest semver`

## 1. Что реализовано

### «Оставшийся хвост Ф1C»
- Протокол пилота и шлюз Penrose: [T0_T8_USER_PILOT_PROTOCOL_AND_PENROSE_GATE_RU.md](../docs/T0_T8_USER_PILOT_PROTOCOL_AND_PENROSE_GATE_RU.md) (`T0–T8` = `NOT_MEASURED`, `C3 Penrose` = `BLOCKED`).
- `SC-DATA-005` — безопасное открытие дочернего файла из диагностики (`tz_open_relative_project_file` в `commands/documents.rs`, containment: запрет `..`, ведущего `-`, абсолютных/UNC путей, симлинков и выхода за canonical root; кнопка «Открыть файл» в `InspectorAndHelpPane.tsx`; отложенное переключение с сохранением `path`/`lineNumber` через `DirtyDocumentGuardModal` в `App.tsx`).
- `MOD-03` — выделены `CanvasRulersAndGridSvg.tsx` и `InspectorDataDependenciesCard.tsx`.
- Единая встроенная панель переключения доменов `WorkspaceDomainModeBar.tsx` (`LaTeX / TikZ (.tex)` | `Asymptote (.asy)` | `Typst / CeTZ (.typ)` | `UML (Ф2)` | `BPMN 2.0 (Ф3)`), inline-монтирование без конфликта с модалками и с сохранением состояния/истории при переключении вкладок.

### Фаза `Ф2` (`ST-UML`)
- Первичный аудит: [V1_2_0_F2_UML_PRIMARY_AUDIT_RU.md](../docs/V1_2_0_F2_UML_PRIMARY_AUDIT_RU.md).
- Расширения и Doctor: `extensions/pgf-umlcd.toml` (`v0.3.0`), `extensions/pgf-umlsd.toml` (`v0.7.0`), `extensions/PACKAGE_MATRIX.csv` (`11` bound rows), `crates/tikzarium-extensions/src/lib.rs`, `doctor_and_deps.rs` (`21` пакет + опциональный `plantuml` probe).
- Rust: `crates/tikzarium-core/src/plantuml.rs` (direct `argv`, `-Djava.awt.headless=true`, `-DPLANTUML_SECURITY_PROFILE=SANDBOX` + env, `-failfast2`, лимит `4 MiB`, расширенный санитайзер директив с учётом блочных комментариев и mid-line `%load_json`/`%getenv`/`%file_exists`/`!pragma`/`!theme`/`!include_once`, безопасное завершение дерева процессов без гонки PID-reuse, `audit_safe_publication_svg(&svg)`).
- Tauri IPC (`22` команды всего): добавлена `tz_render_plantuml` и таргет отмены `"plantuml"`.
- Frontend: `src/domain/umlStudio.ts` + `src/domain/umlStudio.test.ts` (`15/15`), `src/components/UmlWorkbenchModal.tsx` (`embedMode="inline"`, двойной формат `tikz-uml` / `plantuml`, `6` положительных XeLaTeX-пресетов, `2` `.puml`, `4` негативных пресета, `14` карточек F1, защита от гонок async-сборок и корректный `Ctrl+Z` вне input-полей).

### Фаза `Ф3` (`ST-BPMN`)
- Первичный аудит: [V1_2_0_F3_BPMN_PRIMARY_AUDIT_RU.md](../docs/V1_2_0_F3_BPMN_PRIMARY_AUDIT_RU.md).
- Rust: `crates/tikzarium-core/src/bpmn.rs` (zero-dep OMG BPMN 2.0 XML parser с линейным подсчётом строк, пропуском `<!-- -->`/`<? ?>`/`<![CDATA[...]]>`, лимитом `4 MiB`, XXE-отклонением `<!DOCTYPE`/`<!ENTITY`, проверкой `.is_finite()` для `dc:Bounds`, `audit_safe_publication_svg(out.as_bytes())`, экспортом standalone TikZ с именованными узлами для пулов `participant`).
- Tauri IPC: добавлена `tz_validate_and_export_bpmn` (с пробросом ошибок создания temp-каталога и записи файлов при `compile_pdf: true`).
- Frontend: `src/domain/bpmnStudio.ts` + `src/domain/bpmnStudio.test.ts` (`16/16`), `src/components/BpmnWorkbenchModal.tsx` (`embedMode="inline"`, span-preserving XML патчи с сохранением CRLF и `extensionElements`, интерактивный drag-canvas с `dragRef` и `onPointerCancel`, блокировка устаревшего PDF-скачивания с бейджем «Устарело», `12` карточек F1).

### Актуализация документов и реестров
- Обновлены `docs/PRODUCT_SPEC.md`, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`.
- Перегенерированы `docs/REQUIREMENTS_AND_FE_LEDGER_RU.md` и `docs/INSIGHTS_AND_PLANS_RU.md` (все `.md` нормализованы в LF, `0` управляющих байтов).

## 2. Независимое ревью (`review-agent`)
- Сессия: `24d1843d-db2a-414d-9bf9-a37830a5ecfa` (`research`, read-only) на `e688ce8..e326c8c`.
- Все замечания `P0` (`#[derive]` над `map_typst_diagnostics`), `3× P1` (санитайзер/`-D` в `plantuml.rs`, конфликт inline/modal в `App.tsx`, stale PDF download в `BpmnWorkbenchModal.tsx`), `7× P2` и `P3` устранены в `ee927b5`.
- Дополнительно по первому прогону `shiny239` исправлены сигнатуры `probe_process::run_probe`, `audit_safe_publication_svg(&[u8])`, `cargo fmt` и 3-компонентные semver-версии `pgf-umlcd.toml` / `pgf-umlsd.toml` (`4d9ac8e`).

## 3. Верификация на exact HEAD (`4d9ac8ed9030b3d8c5338334f27f08d468fa4b95`)

### Локально (Windows)
- `npm test`: `221/221 PASS` (`190 + 15 UML + 16 BPMN`).
- `tsc --noEmit`: `exit 0`.
- `vite build`: `1.20s`, `0` предупреждений, все чанки `< 500 kB` (`studio-uml`: `67.00 kB`, `studio-bpmn`: `87.57 kB`, `index`: `185.29 kB`, крупнейший `studio-modals`: `375.53 kB`).
- `extensions/qa/verify_catalog.py`: `accepted=true`, `manifest_count=11`, `bound_rows=11`, `errors=[]`.
- `test_release_1_0_docs_and_w2_focus.py`: `7/7 OK`.
- `qa_ux_f01_f14_audit.py`: `14/14 PASS`.
- Версии во всех 4 манифестах сохранены: `1.0.1`; охраняемые пути (`crates/tikzarium-app/src`, `roadmap`, lock-файлы, `TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`) не затронуты; новых Cargo/npm зависимостей нет.

### `shiny239` (`10.0.1.239`, `JOB_ID=tikzarium-f1c-f2-f3-4d9ac8e-20261221`)
- `shiny239_qa.sh`: **`17/17 = 0`**, `FAILURES=0` (`rustc 1.100.1`, `TeX Live 2023/Debian`, `frontend_*=0`, `rust_shared_{fmt,test,clippy}=0`, `tauri_rust_{fmt,test,clippy,build}=0`, `tauri_xvfb_{startup,viewports}=0`, `cli_*=0`).
- `tauri` тесты: `40/40` unit + `4/4` `e2e_scientific_vertical`.
- `cargo check --locked -p tikzarium-app`: `exit 0` (только предсуществующие future-compat предупреждения `float_literal_f32_fallback` в замороженном `tikzarium-app`).
- `qa_courses_tikz_corpus.py`: **`20/20 PASS`** (`7.76s`).
- `extensions/qa` unittest: **`29/29 OK`** (`0.154s`).
- Реальный `xelatex -no-shell-escape -halt-on-error` smoke:
  - Все **6 положительных `ST-UML` пресетов** (`uml_activity`, `uml_class`, `uml_component`, `uml_sequence`, `uml_state`, `uml_usecase`): **`Pages=1` OK**.
  - **`ST-BPMN` экспорт в standalone TikZ** (`BPMN_PRESETS[0]` / `order-fulfillment`, `nodes=8 flows=8 participants=0`): **`Pages=1` OK**.
  - Сценарий `participants=2` + `messageFlow` (`Pool_A` как именованный TikZ-узел) покрыт unit-тестами в `crates/tikzarium-core/src/bpmn.rs`.
- `qa_ux_f01_f14_audit.py --suite-a-dir`: **`14/14 PASS`**.
- Временный каталог `/ext/temp/tikzarium-f1c-f2-f3-20261221` удалён (`STAGE_REMOVED_OK`).

## 4. Честные границы статусов (`AGENTS.md`)
- `ST-UML` (`Ф2`) и `ST-BPMN` (`Ф3`): `partial` / `HOSTED_GUI` (не `INDEPENDENTLY_ACCEPTED`) — требуется нативная квалификация Windows 11/10 `W3`.
- `T0–T8` (5-human pilot): `NOT_MEASURED` (`proposal`).
- `C3 Penrose`: `BLOCKED` (ждёт утверждённый владельцем список операций).
- `tikz-uml.sty`, `plantuml`, `lua-tikz3dtools.sty`: `MISSING` / `NOT_INSTALLED` на `shiny239` (не автоустанавливаются).
- `Ф1B` Windows 11 `96 DPI` native qualification: `PLANNED`; Windows `120/192 DPI`, физический Windows 10 `W3`, `Authenticode`, `Linux R4–R5` и `macOS ARM` остаются открытыми.
- Проверки `shiny239` (Linux/Xvfb/TeX Live 2023) не заменяют нативную приёмку Windows 11/10.

## 5. Следующий шаг
- Подготовка и выполнение **`Ф1B`** (нативная квалификация Windows 11 Pro x64 `96 DPI`, сборка `W0/W1`, интерактивный `W3`, `W4`) на актуальном срезе `develop`.
