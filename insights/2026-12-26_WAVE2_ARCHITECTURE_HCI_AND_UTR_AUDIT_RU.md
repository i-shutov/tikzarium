# Волна 2: Архитектурная проверка, эргономика `M1–M5`, английские скиллы и УТР-монография PGF/TikZ

- **Дата:** `2026-12-26`
- **Ветка:** `develop` (база `f79e55d` → промежуточные `4572e65`, `9e60a87` → `1c278ff`)
- **Этап:** `ST-SCI` (`ST-DATA` остаётся `QUEUED_BY_PRIORITY` за флагом `devtoolsEnabled`)
- **Мультиагентное исполнение:** 4 параллельных `self`-субагента с непересекающимся владением файлами + независимый read-only ревьюер `review-agent` (`research`).

---

## 1. Сквозная верификация `.fls` и архитектурные правки

1. **Закрыт разрыв `dependency_hashes_verified` на драйверном пути `_tz_driver.tex`:**
   - В [build.rs](../crates/tikzarium-core/src/build.rs) добавлено поле `BuildArtifact.recorded_inputs: Vec<PathBuf>` с исходными неканонизированными путями `INPUT` из `.fls` (через `parse_fls_with_cwd_preserving_links`, с фильтрацией `out_dir`). Обновлён литерал `BuildArtifact` в [scientific_142_one_figure_session.rs](../crates/tikzarium-core/tests/scientific_142_one_figure_session.rs#L212).
   - В [tex_underlay.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands/tex_underlay.rs) усилена `has_symlink_under_root` (явный разбор `Component::CurDir`, `Normal`, `ParentDir`, `RootDir`/`Prefix`, плюс пропуск `symlink_metadata` при возврате `current == root` по замечанию `review-agent` `[P3]`).
   - Снят `#[allow(dead_code)]` с `SnapshotProjectBaseline::verify`; верификатор подключён в `tz_render_pdf_underlay` для ветки `compile_from_saved && used_driver` (fail-closed при выходе симлинка за `project_root`, внутрипроектном симлинке, изменении файла или неполном рекордере).
   - Добавлен fallback `error_references_dot_slash_missing` (`File './...' not found`), чтобы сохранённые `.tex`-файлы с `\input{./...}` (которые kpathsea ищет только от `cwd = work_dir` мимо `TEXINPUTS`) автоматически откатывались на прямую сборку `compile_source`.
   - Реальный интеграционный тест `real_xelatex_driver_verifies_clean_project_and_rejects_symlink_escape` (с `sub/curve.dat` и симлинк-выходом `escape.tex`) и все 6 остальных тестов `snapshot_baseline_*` прошли на `shiny239` (**`PASS`**, `60/60` Tauri Rust tests).

---

## 2. Обобщённые английские проектные скиллы (`.agents/skills/**`)

- [ui-ergonomics-metrics/SKILL.md](../.agents/skills/ui-ergonomics-metrics/SKILL.md) и [hci-models-and-formulas.md](../.agents/skills/ui-ergonomics-metrics/references/hci-models-and-formulas.md) — унифицированы под полную методику **`M1–M5`** (`D_px`/`D_mm`/`D_diag`/`R_dir`, Fitts `W_eff` и пол `28×28 px` desktop / `44×44 px` touch / `24×24 px` WCAG, Steering Law, KLM-GOMS + `N_scroll`, DOM AOI `L_scan`/`S_mean`/`R_back`/`d_coupled <= 240 px`/`ρ_hull`, Hick-Hyman, Tullis, `overflowX == 0`).
- [tikzarium-architecture-cst/SKILL.md](../.agents/skills/tikzarium-architecture-cst/SKILL.md) — обобщены правила Clean-TikZ (ноль `n1`), паритета Rust/TS CST, 3 классов разрешимости, 4 режимов редактируемости, строгого UTF-16 ↔ UTF-8, `Tier 1`/`Tier 2`, 4-сторонней синхронизации выделения, `CanvasSelectionQuickBar`, `ARCH-API-01` (`162 + 18`), CSS-токенов `--tz-*` и LF EOL.
- [tikzarium-engines-and-qa/SKILL.md](../.agents/skills/tikzarium-engines-and-qa/SKILL.md) — обобщены контракты оффлайн-безопасности, Poppler-only (без Ghostscript), сквозной `.fls` верификации (`BuildArtifact.recorded_inputs`), УТР-линтинга (`utr_ste_linter.py`), `shiny239` QA и честной квалификации платформ.

---

## 3. Количественные метрики эргономики `M1–M5` (`BEFORE f79e55d` → `AFTER 1c278ff`)

Измерено скриптом [qa_ui_ergonomics_metrics.py](../scripts/qa_ui_ergonomics_metrics.py) на живом DOM (`vite preview` + Chromium Playwright, тема `light`, `96 DPI`, дистанция `600 мм`, `pageerrors = []`).

> **Честная оговорка:** метрики AOI-сканпаса (`L_scan`, `meanSaccade`, `R_back`, `hullRatio`) — **геометрические аппроксимации по DOM**, а не аппаратный айтрекинг.

### 3.1 Сводка по 5 вьюпортам

| Вьюпорт | `overflowX` | `sub24px` | `sub28px` | `Hick` (бит) | `chromeRatio` | `quickBar` | `inlineBuild` | `d_coupled` холст → действие (край / центр, px) | `d_coupled` подложка → сборка (край / центр, px) |
| --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: | --- | --- |
| `1440×900` | `0 → 0` | `0 → 0` | **`64 → 0`** | `17.579 → 17.863` | `0.0730 → 0.0745` | `Нет → Да` | `Нет → Да` | **`517.7 → 6.5`** / `928.1 → 382.5` | **`898.1 → 1.6`** / `990.8 → 86.3` |
| `1360×820` | `0 → 0` | `0 → 0` | **`64 → 0`** | `17.579 → 17.863` | `0.0802 → 0.0818` | `Нет → Да` | `Нет → Да` | **`491.1 → 6.5`** / `868.9 → 326.1` | **`818.1 → 1.6`** / `910.9 → 86.3` |
| `1280×800` | `0 → 0` | `0 → 0` | **`64 → 0`** | `17.579 → 17.863` | `0.0822 → 0.0838` | `Нет → Да` | `Нет → Да` | **`464.4 → 6.5`** / `820.0 → 316.1` | **`738.1 → 1.6`** / `830.9 → 86.3` |
| `1024×640` | `0 → 0` | `0 → 0` | **`63 → 0`** | `17.579 → 17.863` | `0.1027 → 0.1048` | `Нет → Да` | `Нет → Да` | **`379.1 → 6.5`** / `652.3 → 219.6` | **`571.4 → 1.6`** / `654.1 → 86.3` |
| `720×900` (200%) | `0 → 0` | `0 → 0` | **`62 → 0`** | `17.164 → 17.448` | `0.0963 → 0.1008` | `Нет → Да` | `Нет → Да` | **`388.5 → 6.5`** / `542.1 → 112.0` | **`267.5 → 1.6`** / `350.9 → 86.3` |

### 3.2 Сценарии `J1–J6` на `1440×900`

| Сценарий | `D_px` | `D_diag` | `θ` (°) | Fitts `ID` (бит) | `T_KLM` (с) | Примечание |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `J1` Холст → быстрое действие | **`928.1 → 382.5`** | **`0.55 → 0.23`** | **`23.13 → 9.64`** | `3.773 → 3.558` | `2.066 → 2.034` | `CanvasSelectionQuickBar`; `R_dir`: `0 → 1` (честно: вертикальный разворот вниз к панели и вверх к `▷ Собрать`, на `1024×640`/`720×900` `R_dir = 0`) |
| `J2` Холст → карточка инспектора | `928.1 → 921.6` | `0.55 → 0.54` | `23.13 → 22.97` | `3.773 → 3.596` | `2.466 → 2.439` | 7 полей `clean-prim-field-*` выше сгиба (`N_scroll = 0`), все `>= 28 px` |
| `J3` `PDF-подложка` → `Собрать` | **`990.8 → 86.3`** | **`0.58 → 0.05`** | **`24.65 → 2.18`** | **`3.614 → 1.127`** | **`1.942 → 1.569`** | `edgeGap`: `898.1 → 1.6 px` (`disabled` во время сборки) |
| `J4` `Холст + PDF` → CTA | `820.9 → 820.9` | `0.48 → 0.48` | `20.52 → 20.52` | `3.696 → 3.696` | `2.054 → 2.054` | Центрированная `canvas-empty-pdf-build-btn` сохранена |
| `J5` Мастерские: поиск → `×` / `Сбросить` | — | — | — | — | — | `edgeGap`: **`698.3 → 0.0 px`** (`hasInlineClearBtn=True`, `hasResetChip=True`, `coupledWithin240px=True`) |
| `J6` Doctor: `Повторить опрос` → `В студию` | — | — | — | — | — | `edgeGap`: **`912.7 → 6.5 px`**, `center`: **`1010.8 → 107.8 px`** |

> **Честные компромиссы (зафиксированы без приукрашивания):**
> - Добавление `CanvasSelectionQuickBar` и кнопки `▷ Собрать` увеличило `visibleInteractiveControls` на `1440×900` с `69` до `74` (`Hick`: `17.579 → 17.863`, `chromeRatio`: `0.0730 → 0.0745`, `Tullis`: `8.91 → 9.15`), а 6-й AOI в `scanpathApprox` поднял `L_scan` (`1694.5 → 2182.4 px`) и `R_dir` (`0 → 1` на высоких десктопах для маршрута `центр холста → нижний quick-bar → верхний [▷ Собрать]`). В следующей волне `CanvasSelectionQuickBar` можно перенести в верхнюю зону листа (или плавающий якорь над объектом), чтобы свести `R_dir` к `0` на всех разрешениях.
> - `CourseSamplesModal`, `StudioWorkshopsHubModal`, `LibrariesAndUxViews` и `ConnectionsAuditView` получили лево-сгруппированные фильтры без `justify-between`, кнопки очистки `×`, чипы `Сбросить`, `tabular-nums`, клавиатурную навигацию `ArrowUp`/`ArrowDown` и цели `>= 28×28 px`.

---

## 4. Монография по правилам УТР (ГОСТ Р 58049-2017)

- Файлы: [TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex](../docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex) и [TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf](../docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf) (ссылка в [INDEX_RU.md](../docs/INDEX_RU.md)).
- **`utr_ste_linter.py --lang ru --doc-type descriptive --mode strict`:** **`108` нарушений (`FAIL`) → `0` нарушений (`PASS`)** по **`774` сегментам** (средняя длина `7.5` слов, максимум `24 <= 25`). Все `20/20` процедурных шагов §7.3 `<= 10` слов (лимит `<= 20`, повелительное наклонение).
- **Сборка XeLaTeX (`-no-shell-escape`, 2 прохода, TeX Live 2023 на `shiny239`):** **`15` страниц A4**, **`186 454` Б**, `0` ошибок, `0` `Overfull \hbox`, `0` `Undefined`, **`18/18` шрифтов встроены (`emb=yes, sub=yes, uni=yes`)**.
- **Визуальный аудит PNG:** проверены титул, содержание, §1 словарь УТР, все 4 нативные TikZ-диаграммы (`fig:pgf-layers`, `fig:coord-ctm` с белым ореолом `(N.32)`, `fig:cst-dataflow`, `fig:fls-verify` с `SnapshotProjectBaseline::capture`), матрицы библиотек/пакетов (`\leavevmode` в `\code`), таблица `24` IPC-команд (`LTcapwidth=\linewidth`) и §7 процедуры/ограничения.

---

## 5. Результаты независимого ревью и проверок

- **Независимый `review-agent` (`5a371aa4`, `git diff f79e55d..9e60a87`):** **`0` P0/P1/P2**, **`2` P3** — оба устранены в `1c278ff`:
  1. `[P3]` `has_symlink_under_root` пропускает `symlink_metadata` на `current == root` при `ParentDir`.
  2. `[P3]` В монографии §4.3 и `fig:fls-verify` разделены `SnapshotProjectBaseline::capture` (драйверный путь) и `ProjectBuildBaseline` (прямой путь).
  3. Дополнительно: `disabled={Boolean(pdfUnderlay.loading)}` на `canvas-underlay-inline-build-btn` и реальный вызов `count_direction_reversals(...)` в `qa_ui_ergonomics_metrics.py`.
- **`shiny239_qa.sh --mode full` (`wave2-final-qa`, SHA `1c278ff`):** **`19/20` = `0`** на первом прогоне (`rust_shared_fmt=0`, `rust_shared_test=0`, `rust_shared_clippy=0`, `tauri_rust_fmt=0`, `tauri_rust_test=0` [`60/60`], `tauri_rust_clippy=0`, `tauri_rust_build=0`, `tauri_xvfb_startup=0`, `tauri_xvfb_viewports=0`, все 5 CLI-шагов `=0`, `frontend_npm_ci=0`, `frontend_lint=0`, `frontend_build=0` [max chunk `421.02 kB < 500 kB`, `0` warnings], `frontend_playwright_smoke=0`, `cargo_target_gc=0`).
  - Единственный сбой в параллельном прогоне — известный wall-clock тест под нагрузкой общего хоста `tikzCstContract.test.ts:217` (`286.5 ms` против `< 250 ms`); при повторном запуске на том же SHA все **`67/67`** тестов из `tikzCstContract` + `tikzCstTs3MathCalcDag` + `CanvasSelectionQuickBar.test.tsx` прошли (**`10k-line parse = 132.5 ms`**).
- **`CanvasSelectionQuickBar.test.tsx`:** **`7/7 PASS`** (вызывается отдельно от `package.json` glob `src/domain/*.test.ts`).
- **`qa_ux_f01_f14_audit.py`:** **`14/14 PASS`, `0` failed** (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).
- **Остаточная оговорка по платформе:** проверки на `shiny239` (Ubuntu 24.04 x86_64, Xvfb/WebKitGTK, Chromium Playwright) подтверждают Linux/headless-паритет и отсутствие регрессий, но **не заменяют** нативную приёмку на **Windows 11 Pro x64** (`W0/W1/W3/W4`, WebView2/DWM, реальный IME) и **не квалифицируют** режимы `120/192 DPI` (`NOT_RUN / BLOCKED_BY_RDP_SCALING`).
