# Чекпойнт `2026-12-21`: Фаза `Ф1C` (Волна 1) и видимость/поддержка химии и электрики LaTeX

> Статус: проверено на `shiny239` (`Ubuntu 24.04 x86_64`, TeX Live 2023, `rustc 1.100.1`, `node v22.23.5`). Linux/Xvfb-прогон **не** заменяет нативную квалификацию Windows 11/10 (`Ф1B` / Волна D); Windows `120/192 DPI`, физический Windows 10 `W3` и Authenticode остаются в пост-`1.0` бэклоге (`NOT_RUN` / `BLOCKED`). Версии манифестов сохранены **`1.0.1`**.

## 1. Координаты ветки и коммитов

- Базовый коммит (`origin/develop`): `12bfcbe24d41a2a0f27bfe60edbee6f48c9d62d7` (`12bfcbe`)
- Feature-ветка: `feat/v1.1.0-f1c-latex-packages-and-ui` (сливается fast-forward в локальную `develop`)
- Коммиты:
  - `09449be` — `feat(f1c): Wave 1 - LaTeX chem/elec package visibility, modiagram, geometry adapters, a11y shell, prefs v2, and property tests`
  - `465eea6` — `fix(f1c): un-nest modiagram via lrbox, modal focus stack, prefs v2 startup, option/verbatim guards, and ledger sync`
  - `1b2e153` — `fix(f1c): update doctor_unix optional probe count (8->14) and fix clippy explicit_auto_deref`
  - `fb36d96` — `style(cli): apply rustfmt wrap in doctor_unix test` (верифицированный exact-HEAD `fb36d96cfa705771e84c441516e959678a9c6b60`)
- Незатронутые области: `main` (`66b80ea`, `v1.0.1`), теги `v1.0.0`/`v1.0.1`, `crates/tikzarium-app/src/**`, `roadmap/**`, lockfiles, `docs/TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`.

## 2. Агенты и роли (multi-agent orchestration)

- **Worker A** (`db6ca5d8-3fe3-489e-8b93-8f81ab760780`, `f1c-slice-worker`) — Rust-манифесты расширений (`extensions/{chemfig,modiagram,tikz-timing,siunitx}.toml`, `PACKAGE_MATRIX.csv`, `crates/tikzarium-extensions/src/lib.rs`), `Doctor` (19 опциональных пакетов по 4 доменам), `tikzarium-cli doctor` (6 новых read-only проб), `ConnectionsAuditView.tsx` и `docs/WINDOWS_PREREQUISITES_RU.md`.
- **Worker B** (`8b68b770-79d3-43ee-97ca-798366150c78`, `f1c-slice-worker`) — видимость химии и электрики в Studio UX: `catalog.ts` (19 `EXTENSION_MANIFESTS`, фикс `tikzlibraryoptics.code.tex`), 17-я студия `modiagram` (`mo-h2`/`mo-o2`/`mo-co` + `mhchem[version=4]`), `pdfManualAnchors.ts`, `atomicFigureProfile.ts` (`chemistry-molecules`), шаблоны `circuit`/`chemistry`, диагностика и hover-справка.
- **Worker C** (`0acc350a-49e7-4c07-8f87-63764082c7de`, `f1c-slice-worker`) — `Ф1C` Волна 1: `SC-GEO-001/004/008`, `SC-PATH-009`, `StudioModalShell.tsx` (`MOD-15`), `workspacePreferences.ts` (`MOD-12`), `sourceIntegrityProperty.test.ts` (`MOD-19`, 500 детерминированных документов `mulberry32`).
- **Независимый ревьюер** (`afd6cb87-6d9e-411a-b7fc-8f95cd9a6727`, `research`, read-only `review-agent`) — аудит `git diff 12bfcbe..09449be` (выявлено и устранено 11 замечаний: `2 P1`, `6 P2`, `3 P3`).

## 3. Ключевые исправления по итогам ревью (`465eea6`, `1b2e153`, `fb36d96`)

1. **`modiagram` без вложенного `tikzpicture` (`P1`):** генератор выносит `\begin{modiagram}[names,labels]` в `\begin{lrbox}{\tzMoBox*}` до `\begin{tikzpicture}` с `\advance\sa@internal\@ne` (совместимость с `standalone[tikz]`, `standalone` и `article`), а внутри `tikzpicture` вставляет `\node[inner sep=0pt]{\usebox{...}};`; поля `atomLeft`/`atomRight`/`moleculeLabel` работают для всех 3 пресетов (`mo-h2`, `mo-o2`, `mo-co`).
2. **Доступность модалок (`P1`, `P3`):** в `StudioModalShell.tsx` введён общий стек активных модалок + `stopImmediatePropagation()` для `Escape`/`Tab`; в `NewDocumentTemplateModal.tsx` добавлен `tabIndex={-1}`.
3. **`WorkspacePreferencesV2` (`P2`):** `loadWorkspacePreferencesV2` подключён в `App.tsx` на старте (миграция v1→v2, clamping, защита от битого JSON); `resetWorkspacePreferencesToDefaults` сохраняет `customSnippets`; `handleResetWorkspacePreferences` сбрасывает `layoutFocus`, `recentFiles` и `pinnedWorkshopIds` (`liveAutoBuild` остаётся строго session-scoped `false`).
4. **Инварианты парсера/патчера (`P2`):** в `packageCanvasSemantics.ts` добавлены проверка сбалансированных `{}`/`[]` и запрет `%`/переводов строк в `softClip`/`angleQuoteLabel`/`draw`/`fill`, границы разделителей в regex `arrows.meta`, маскировка `\verb`/`verbatim`/`lstlisting` и разбор `of=` на верхнем уровне CSV; добавлены регрессионные тесты и расширен 500-документный property-тест.
5. **Фильтры и трассируемость (`P2`, `P3`):** все 19 `EXTENSION_MANIFESTS` распределены по 4 доменным фильтрам в `LibrariesAndUxViews.tsx`; в `InspectorAndHelpPane.tsx` выведены обнаруженные `name path` (`SC-GEO-001`) с подсказками `<datalist>`; в `extensions/PACKAGE_MATRIX.csv` привязка `org.tikzarium.chemfig` перенесена на строку `chemfig`; в `requirementsLedger.ts` статус `SC-PATH-009` возвращён в `partial` (поля `length`/`width` в Инспекторе — Волна 2), подпись `rust-develop` обновлена до `Ф1A–Ф1C`.
6. **Rust QA (`1b2e153`, `fb36d96`):** обновлён счётчик опциональных проб в `crates/tikzarium-cli/tests/doctor_unix.rs` (`8 → 14` + проверки 6 строк химии/электрики), устранён `clippy::explicit_auto_deref` в `doctor_and_deps.rs` и применён `rustfmt`.

## 4. Результаты верификации exact-HEAD `fb36d96`

### Локально (Windows)
- `npm test`: `179/179 PASS`
- `npm run lint` (`tsc --noEmit`): `exit 0`
- `npm run build` (`vite build`): `exit 0`, `0` предупреждений, макс. чанк `375.32 kB` (`< 500 kB`)
- `python -B extensions/qa/verify_catalog.py`: `accepted: true`, `manifest_count: 9`, `matrix_rows: 18`, `bound_rows: 9`
- `extensions/qa`: `29/29 OK`; `test_release_1_0_docs_and_w2_focus.py`: `7/7 OK`
- `qa_ux_f01_f14_audit.py`: `14/14 PASS`
- `CRLF`: `0` в `PRODUCT_SPEC.md`, `WINDOWS_PREREQUISITES_RU.md`, `INSIGHTS_AND_PLANS_RU.md`, `REQUIREMENTS_AND_FE_LEDGER_RU.md`

### Удалённо на `shiny239` (`JOB_ID=tikzarium-f1c-w1-fb36d96-20261221`)
- `scripts/shiny239_qa.sh` (`TIKZARIUM_REQUIRE_REAL_TEX=1`, `ASY=1`, `TYPST=1`): **`17/17 = 0` (`FAILURES=0`)**, вкл. `scientific_extension_manifests_report_partial_and_present_states ... ok` и Xvfb startup/viewports.
- `cargo check --locked -p tikzarium-app`: `exit 0` (только существующие предупреждения `float_literal_f32_fallback` в замороженном доноре).
- `tikzarium-cli doctor`: все 6 новых опциональных проб (`circuitikz.sty`, `tikz-timing.sty`, `chemfig.sty`, `mhchem.sty`, `modiagram.sty`, `siunitx.sty`) — `present`.
- `qa_courses_tikz_corpus.py`: **`20/20 PASS`** (`failed=0`, `7.87s`).
- `qa_ux_f01_f14_audit.py --suite-a-dir`: **`14/14 PASS`**.
- Временный каталог `/ext/temp/tikzarium-f1c-w1-20261221` удалён (`STAGE_REMOVED_OK`).

### Реальный `XeLaTeX` smoke (`-no-shell-escape -halt-on-error`, TeX Live 2023)

| Сценарий | Результат | Страниц | Размер (`pdfinfo`) |
| --- | :---: | ---: | --- |
| `tpl_circuit` (шаблон `circuit`) | PASS | 1 | `196.37 x 122.66 pts` |
| `tpl_chemistry` (шаблон `chemistry`) | PASS | 1 | `120.75 x 105.09 pts` |
| `mo_mo-h2` (`modiagram` + `lrbox`) | PASS | 1 | `187.28 x 139.02 pts` |
| `mo_mo-o2` (`modiagram` + `lrbox`) | PASS | 1 | `251.86 x 200.5 pts` |
| `mo_mo-co` (`modiagram` + `lrbox`) | PASS | 1 | `251.86 x 227.49 pts` |
| `pkg_circuitikz` | PASS | 1 | `147.33 x 84.61 pts` |
| `pkg_tikz_timing` | PASS | 1 | `97 x 34.08 pts` |
| `pkg_chemfig_mhchem` | PASS | 1 | `285.02 x 71.35 pts` |
| `pkg_circuits_iec` (`circuits.ee.IEC`) | PASS | 1 | `150.1 x 37.46 pts` |
| `f1c_fillbetween` (`pgfplots fill between`) | PASS | 1 | `145.24 x 89.98 pts` |
| `f1c_pic_angle_and_stealth` (`\pic{angle}` + `Stealth[length,width]`) | PASS | 1 | `71.13 x 62.94 pts` |

## 5. Готовность к Волне D (`Ф1B` / Windows 11) и следующий шаг

- Актуальный чек-лист пакетов MiKTeX (химия/электрика/физика/математика), бинарников Волны D (`pdftocairo.exe`, `asy.exe`, `typst.exe`) и оффлайн-кэша `@preview/cetz:0.5.3` зафиксирован в [WINDOWS_PREREQUISITES_RU.md](../docs/WINDOWS_PREREQUISITES_RU.md).
- Следующий шаг: после готовности сервера Windows 11 Pro x64 выполнить `Ф1B` (Волна D), а в `Ф1C` Волна 2 — подключить UI-контролы `length`/`width` для `arrows.meta` (`SC-PATH-009`) и дальнейшую декомпозицию `App.tsx` / `TexSourceEditor` (`MOD-01`–`MOD-03`, `MOD-10`).
