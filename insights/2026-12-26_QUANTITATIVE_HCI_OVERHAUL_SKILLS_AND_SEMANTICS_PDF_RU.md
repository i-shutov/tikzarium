# Чекпойнт: количественная эргономика HCI, английские скиллы, Clean-TikZ UI и монография TikZ/PGF (LaTeX/PDF)

- **Дата:** `2026-12-26`
- **Ветка:** `develop` (база `0762c9f`, промежуточные коммиты и `git push origin develop` выполнены; `main`, теги `v1.0.0`/`v1.0.1`/`v1.1.0` и версии манифестов `1.1.0` не изменялись)
- **Коммиты серии:**
  - `6347e3a` — Phase 0: мастер-план, жёсткий аудит (`ARCH-GAP-01..03`, `HCI-GAP-01..06`), 3 обобщённых английских проектных скилла в `.agents/skills/`, модуль `ergonomicsMetrics.{ts,test.ts}`, Playwright-оценщик `scripts/qa_ui_ergonomics_metrics.py`, замер `BEFORE`.
  - `f8e0732` — Phase 1+2 (мультиагентные срезы `W1`/`W2`/`W3` + интеграция): `cleanLatexPreview.{ts,test.ts}`, `InspectorCleanPrimitiveCard.tsx`, `SnapshotProjectBaseline` в `tex_underlay.rs`, монография `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.{tex,pdf}`, ссылка в `docs/INDEX_RU.md`, единое выделение Clean-TikZ, интерактивные drag-ручки на холсте, читаемая формула `F₁ (f = 20 мм)`, свёрнутая строка пакетов `[Пакеты]`, единый CTA сборки в пустом `Холст + PDF`, удаление дубликата `Стр. X/Y`, глобальный фикс целей `>= 24×24 px` (WCAG 2.2 SC 2.5.8).
  - `a56f2da` — исправление всех 8 находок независимого read-only `review-agent` (`1 P1`, `5 P2`, `2 P3`) и финальная пересборка PDF-монографии (`CLEAN_FINAL_PDF`).
- **Окружение QA:** `shiny239` (`ruser@10.0.1.239`, Ubuntu 24.04 / kernel `7.0.0-38-generic`, `rustc 1.100.1`, `node v22.23.5`, `npm 10.9.9`, `XeTeX 3.141592653-2.6-0.999995 (TeX Live 2023/Debian)`, Xvfb/Openbox/WebKitGTK, Chromium Playwright).

## 1. Количественные метрики эргономики (`BEFORE` → `AFTER`, live DOM)

Замер выполнен скриптом `scripts/qa_ui_ergonomics_metrics.py` (96 DPI CSS, дистанция наблюдения 600 мм, формулы Фиттса Шеннона 2D, KLM-GOMS, Хика–Хаймана, энтропия выравнивания Таллиса с шагом 4 px, WCAG 2.2 SC 2.5.8 `>= 24×24 px`).

| Метрика | `1360×820` `BEFORE` | `1360×820` `AFTER` | `1024×640` `BEFORE` | `1024×640` `AFTER` |
| --- | ---: | ---: | ---: | ---: |
| `inspectorEditableInputsCount` (`optics_lens.tex`) | `0` | **`7`** | `0` | **`7`** |
| `inspectorH2TopPx` (выше сгиба `< 200 px`) | `71.5` | **`68.2`** | `71.5` | **`68.2`** |
| `sub24pxTargetCount` (WCAG 2.2 SC 2.5.8) | `63` | **`0`** | `62` | **`0`** |
| `zoneCounts.canvas` (постоянные кнопки холста) | `28` | **`22`** | `28` | **`22`** |
| `lineBadgeCount` (дублирующие индикаторы строк) | `4` | **`2`** | `4` | **`2`** |
| `visibleInteractiveControls` (вкл. +7 полей инспектора) | `68` | `69` | `68` | `69` |
| `hickTotalBits` | `17.083` | `17.579` | `17.083` | `17.579` |
| `chromeAreaRatio` | `0.0792` | `0.0802` | `0.1015` | `0.1027` |
| `tullisAlignmentEntropyBits` (4 px сетка) | `8.987` | **`8.939`** | `8.987` | **`8.912`** |
| `statusScatterPerimeterPx` | `2132.5` | **`2114.5`** | `1624.8` | **`1610.2`** |
| `W1` edit clean object (клики / путь / `ID` / KLM) | *невозможно* | **`2 / 868.9 px (229.9 мм) / 3.600 bit / 2.440 с`** | *невозможно* | **`2 / 652.3 px (172.6 мм) / 3.205 bit / 2.381 с`** |
| `W3` `Холст + PDF` → `Собрать PDF` (путь / угол / `ID` / KLM) | `1038.2 px` / `25.79°` / `3.676 bit` / `2.051 с` | **`749.5 px` / `18.77°` / `3.540 bit` / `2.031 с`** | `783.0 px` / `19.59°` / `3.655 bit` / `2.048 с` | **`510.5 px` / `12.84°` / `3.109 bit` / `1.966 с`** |

- Небольшой рост `hickTotalBits` (`+0.496 bit`) ожидаем и полезен: в пустом ранее Инспекторе появились `7` реальных полей редактирования чистого `optics_lens.tex`, тогда как число постоянных кнопок холста снижено с `28` до `22`, а число целей `< 24×24 px` упало с **`63` до `0`**.

## 2. Обобщённые английские проектные скиллы (`.agents/skills/`)

1. [ui-ergonomics-metrics/SKILL.md](../.agents/skills/ui-ergonomics-metrics/SKILL.md) + [references/hci-models-and-formulas.md](../.agents/skills/ui-ergonomics-metrics/references/hci-models-and-formulas.md) — переиспользуемый скилл количественной эргономики (Fitts 2D, Steering Law, KLM-GOMS, зрительный угол саккад, энтропия Хика–Хаймана, энтропия выравнивания Таллиса, аудит WCAG 2.2 SC 2.5.8).
2. [tikzarium-architecture-cst/SKILL.md](../.agents/skills/tikzarium-architecture-cst/SKILL.md) — архитектурные инварианты TikZarium Studio, Clean-TikZ (отказ от `% tikzarium:n1:`), двухрантаймный CST (`tikz-cst-patch-contract-v1.json`), классы разрешимости A/B/C, `Tier 1`/`Tier 2`, строгие UTF-16 границы, `ARCH-API-01` (`162 + 18`), EOL/bundle-гигиена.
3. [tikzarium-engines-and-qa/SKILL.md](../.agents/skills/tikzarium-engines-and-qa/SKILL.md) — контракты `offline-first` (`-no-shell-escape`, `--disable-installer`, Poppler-only без Ghostscript, изоляция `active_bpmn_build`, fail-closed SVG, честная верификация хэшей), `shiny239` QA-процедура и политика честной квалификации платформ.

## 3. Монография по обобщённой семантике PGF/TikZ и поддержке в приложении (LaTeX/PDF)

- **Исходник:** [docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex](../docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex) (UTF-8, LF, портативный `\IfFontExistsTF` без копирования шрифтов, 3 нативные TikZ-диаграммы, карточки всех 18 `extensions/*.toml`, сводные `longtable`-матрицы).
- **Готовый PDF:** [docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf](../docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf)
- **Аудит сборки (`shiny239`, TeX Live 2023 Debian, `xelatex -no-shell-escape`):** `CLEAN_FINAL_PDF`, **`17` страниц A4** (`595.28 × 841.89 pts`), **`226 493` байт**, SHA-256 **`f0ff1453f8e0cbe5b2873f38c709e64bbe1882abee87ce1009a80a43ec306f34`**, 100% встроенных шрифтов (`NotoSans`, `NotoSerif`, `DejaVuSansMono`, `CM*`; ноль Type 3), `0` ошибок, `0` undefined control sequences, `0` missing characters, визуально осмотрены страницы 1, 4, 6, 12, 15, 16, 17 (включая чистый старт раздела 6 на стр. 16 после `\clearpage`).

## 4. Независимое код-ревью (`review-agent`) и исправления (`a56f2da`)

Свежий read-only субагент `Independent Code Reviewer` (`research`, `inherit`, `b2037311-0f2e-43f2-8e7e-d111c89e51bc`) проверил `0762c9f..f8e0732` и нашёл **8 реальных дефектов (`1 P1`, `5 P2`, `2 P3`)** — все исправлены:
1. **`[P1]`** `tex_underlay.rs`: `artifact.dependencies` предканонизируется `parse_fls_with_cwd` в `tikzarium-core`, поэтому выход симлинка за `project_root` маскировался под внешний путь; выставлен fail-closed `dependency_hashes_verified = false` для ветки `used_driver` (сам `SnapshotProjectBaseline` и его 3 теста сохранены).
2. **`[P2]`** `App.tsx` + `cleanLatexPreview.ts`: ранний выход при пустом выделении и переиспользование готового `packageObjects` (устранён двойной парсинг CST на каждое нажатие клавиши).
3. **`[P2]`** `CanvasStage.tsx`: добавлен флаг `moved` (`>= 0.01 cm`) для drag-ручек Clean-TikZ (клик без перетаскивания больше не переписывает координаты и не создаёт лишний шаг Undo).
4. **`[P2]`** `App.tsx`: `selectedCstInfo` вычисляется от единого `effectiveCstStatementId` (устранён рассинхрон для `InspectorStyleCascadeCard`).
5. **`[P2]`** `InspectorCleanPrimitiveCard.tsx` + `App.tsx`: удаление переведено на `handleDeleteCstStatement` (свежий `liveSourceRef`, диапазон до `Math.max(span.end, legacyN1Span?.end)`) с `onMouseDown(e => e.preventDefault())` против race между `onBlur` и удалением.
6. **`[P2]`** `cleanLatexPreview.ts`: при явном `opts.statementId` убран fallback на соседний/дочерний элемент той же строки (+ регрессионный тест).
7. **`[P3]`** `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex`: исправлены число библиотек (`32 → 42` в `TIKZ_LIBRARIES`) и имя константы (`MAX_FOR_STEPS → MAX_FOREACH_PREVIEW = 256`).
8. **`[P3]`** `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex`: устранено противоречие формулировки о статусе `SnapshotProjectBaseline` (честный fail-closed) и добавлен `\clearpage` перед разделом 6.

## 5. Финальная верификация на `shiny239` (`hci-final-full-qa`)

- **`scripts/shiny239_qa.sh --mode full`:** **`20/20` шагов `exit=0`, `FAILURES=0`**
  - Frontend: **`379/379 pass`** (`0 fail`, `4.09 s`), `lint=0` (`0` ошибок `tsc`/Hooks), `vite build` за **`762 ms`** (`0` предупреждений, макс. чанк `studio-modals` = **`418.70 kB < 500 kB`**), `playwright_smoke=0`
  - Shared Rust: `fmt=0`, `clippy -D warnings=0`, **`395 passed; 0 failed; 3 ignored`**
  - Tauri Rust: `fmt=0`, `clippy -D warnings=0`, **`52 + 4 = 56 passed; 0 failed; 0 ignored`** (включая Unix-тест `snapshot_baseline_rejects_symlink_escape_from_project_root ... ok`)
  - Xvfb & CLI: `tauri_xvfb_startup=0`, `tauri_xvfb_viewports=0`, `cli_build_bin=0`, `cli_doctor=0`, `cli_build_quickstart=0`, `cli_build_cyrillic=0`, `cli_build_fontspec_math=0`, `cargo_target_gc=0`
- **`scripts/qa_ux_f01_f14_audit.py`:** **`passed_items: 14, failed_items: 0`** (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`)
- Временные каталоги этой сессии на `shiny239` (`/ext/temp/tikz_semantics_pdf`, `/ext/ruser/sandbox/tmp/ergo-before`, `/ext/ruser/sandbox/tmp/ergo-after`) удалены (`CLEANUP_OK`).

## 6. Честные ограничения и следующий шаг

- **Платформа:** все проверки `shiny239` (Ubuntu 24.04 / Xvfb / WebKitGTK / Chromium Playwright) **не заменяют** нативную квалификацию Windows 11 Pro x64 (`W0/W1/W3/W4`, WebView2/DWM, реальный IME); `120/192 DPI` остаются в backlog.
- **Провенанс `.fls`:** на ветке `used_driver` в `tex_underlay.rs` `dependency_hashes_verified` честно остаётся `false` до экспорта неканонизированных путей `.fls` из `crates/tikzarium-core/src/build.rs`.
- **Остающиеся монолитные файлы:** `App.tsx`, `InspectorAndHelpPane.tsx`, `CanvasStage.tsx`, `TexSourceEditor.tsx` — при дальнейших фичах продолжать декомпозицию в модульные карточки/доменные утилиты.
- **Следующая исполняемая задача:** экспортировать неканонизированные `.fls`-пути в `crates/tikzarium-core` и замкнуть `SnapshotProjectBaseline::verify` на `used_driver`, затем провести нативную приёмку Windows 11 Pro x64 (`W0/W1/W3/W4`) перед релиз-кандидатом `v1.2.0`.
