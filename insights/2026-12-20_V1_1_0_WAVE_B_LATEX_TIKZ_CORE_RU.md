# Инсайт: Волна B1 (`LaTeX/TikZ + PGFPlots` приоритет №1) и `20/20` MiKTeX с `siunitx`

Дата: **`2026-12-20`**
Ветка: `feat/v1.1.0-wave-b-latex-tikz-core` (база: `develop` @ `596661b63422a353857ddd57725e90bfa4a96b13`)
Релизные границы: `main` / тег `v1.0.1` (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`) не изменялись; все 4 активных манифеста остаются **`1.0.1`**.

---

## 1. Коммиты волны

1. **`14fdeef`** (`14fdeefb1ddc2ae7869a917b2456f8d22489dbeb`) — `feat(tikz): add Wave B1 course libraries, PGFPlots manager, diagnostics, msu-scientific template & 20/20 MiKTeX record`:
   - Расширен каталог `TIKZ_LIBRARIES` (`26 → 32`): добавлены `decorations.markings`, `3d`, `patterns.meta`, `shapes.arrows`, `shadings`, `babel` ([catalog.ts](../apps/tikzarium-studio-tauri/src/domain/catalog.ts)).
   - Добавлен каталог `PGFPLOTS_LIBRARIES` (`groupplots`, `fillbetween`, `statistics`, `polar`) и безопасные операции `proposePgfplotsLibraryConnect` / `proposePgfplotsLibraryDisconnect` ([tikzEngine.ts](../apps/tikzarium-studio-tauri/src/domain/tikzEngine.ts)).
   - Добавлены `connect-tikz-lib:*` и `connect-pgfplots-lib:*` в `QuickFixKind` и `applyDiagnosticQuickFix` ([ergonomicsBundle.ts](../apps/tikzarium-studio-tauri/src/domain/ergonomicsBundle.ts)), новые диагностики `PGF-DECOR-MARKINGS`, `PGF-PATTERNS-META`, `PGF-3D-LIB`, `PGFPLOTS-MISSING-LIB`, а также `tikz-dimline` в `extChecks`.
   - Добавлен раздел **«Библиотеки PGFPlots (`\usepgfplotslibrary`) — Волна B1»** в [LibrariesAndUxViews.tsx](../apps/tikzarium-studio-tauri/src/components/LibrariesAndUxViews.tsx) (исправлено дублирование `return (` из черновика, вынесен `preambleInspection` за пределы `.map()`).
   - Добавлены русские справки/hover/F1 для `\usepgfplotslibrary`, `\nextgroupplot`, `\dimline`, `\SI`/`\qty`/`\unit`, `\tdplotsetmaincoords`, `\pgfmathdeclarefunction` ([texHoverHelp.ts](../apps/tikzarium-studio-tauri/src/domain/texHoverHelp.ts)).
   - Добавлен шаблон **`msu-scientific`** («Научный чертёж МГУ / ГОСТ») с иконкой `BookOpen` ([documentTemplates.ts](../apps/tikzarium-studio-tauri/src/domain/documentTemplates.ts), [NewDocumentTemplateModal.tsx](../apps/tikzarium-studio-tauri/src/components/NewDocumentTemplateModal.tsx)), исправлены имена параметров `cubic` (`control1_x/y`, `control2_x/y`).
   - В `tz_doctor_environment` ([commands.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands.rs)) добавлен опциональный срез `optionalPackages` (`siunitx.sty`, `tikz-dimline.sty`) через существующий read-only `probe_package` — без изменения `TexEnvironment`, `tikzarium-cli doctor` (`7` обязательных проб в `main.rs`) и `exit_code`.
   - Обновлены [registry.json](../fixtures/courses-tikz/registry.json), [registry.csv](../fixtures/courses-tikz/registry.csv), [COURSES_TIKZ_REGISTRY_RU.md](../docs/COURSES_TIKZ_REGISTRY_RU.md), [COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md](../docs/COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md) и [ROADMAP.md](../docs/ROADMAP.md) под `20/20 PASS` на локальном Windows MiKTeX и новый статус каталога.
2. **`6b35fc9`** (`6b35fc9408a0c0aca6635818d4bfcc25e906b0eb`) — `fix(tikz): address Wave B1 review findings (probeFiles, hover afterIdx, PGFPlots spacing/EOL/compat, pattern & 3d precision)`:
   - Все `4 P2 + 2 P3` замечания независимого ревью устранены и покрыты регрессионным тестом в [tikzEngine.test.ts](../apps/tikzarium-studio-tauri/src/domain/tikzEngine.test.ts).

---

## 2. Независимое ревью (`review-agent`)

- **Субагент:** `Wave B LaTeX/TikZ Diff Reviewer` (`research`, `Model: "inherit"`, фактически `gemini-helium-high`, `conversationId: 8bcfcbad-8046-4c4c-96d5-f7a26f59b19d`).
- **Примечание:** фоновая проверка `task-90` (`npx --prefix ... tsx -e ...`) внутри субагента зависла и была принудительно завершена по инструкции; отчёт собран по полному диффу, исходникам, локальному `kpsewhich`, `pgflibrarypatterns.meta.code.tex` и проверке JSON/CSV.
- **Устранённые находки (`4 P2 + 2 P3`):**
  1. **`[P2]` `catalog.ts`**: заменены несуществующие `probeFiles` `pgfplotslibrary*.code.tex` на реальные `tikzlibrarypgfplots.{groupplots,fillbetween,statistics,polar}.code.tex` (подтверждены через `kpsewhich`).
  2. **`[P2]` `texHoverHelp.ts`**: передан `afterIdx = hitSpan.end` во всех 6 новых вызовах `extractFirstBraceArg` / `extractFirstBracketOpt`, чтобы не захватывать предыдущие `{...}` / `[...]` в той же строке (например `\node {\qty{532}{\nano\meter}}`).
  3. **`[P2]` `tikzEngine.ts`**: синхронизирован разбор `\usepgfplotslibrary` между `inspectPreambleConnections` (разделение строго по `,`) и `proposePgfplotsLibraryDisconnect` (допуск `\s*` перед `\{`), а также сохранение исходного разделителя строки `source.slice(cleanEnd, termEnd)` для смешанных LF/CRLF файлов; удалена ставшая лишней локальная `eol` в `proposePgfplotsLibraryDisconnect`.
  4. **`[P2]` `tikzEngine.ts`**: `PGF-PATTERNS-META` ограничен контекстом `pattern\s*=\s*\{?\s*(?:Lines|Dots|Hatch|Stars)\[` (убран несуществующий `CrossHatch`, добавлен `Stars`, исключено ложное срабатывание на `\node {Lines[0]};`), подавлена одновременная выдача `PGF-PATTERNS-LIB`; для `PGF-3D-LIB` `[xyz]{2}` сужено до `(?:xy|xz|yx|yz|zx|zy)`.
  5. **`[P3]` `tikzEngine.ts`**: в `proposePgfplotsLibraryConnect` вставка `\pgfplotsset{compat=1.18}` теперь пропускается, если в преамбуле (без комментариев) уже есть `\pgfplotsset`.
  6. **`[P3]` `documentTemplates.ts`**: из `summaryRu` шаблона `msu-scientific` удалено неточное упоминание `Okabe–Ito` (фактически объявляются только 4 цвета `CourseScience`).

---

## 3. Проверка локального Windows MiKTeX (`siunitx.sty`)

- Установлен локально через `mpm --install=siunitx` (`kpsewhich siunitx.sty` → `C:/Users/Ilya/AppData/Local/Programs/MiKTeX/tex/latex/siunitx/siunitx.sty`).
- Глобальная автоустановка MiKTeX **не включалась**.
- Прогон `xelatex --disable-installer -interaction=nonstopmode -halt-on-error -no-shell-escape` по `fixtures/courses-tikz/` (`task-1313`): **`passed=20/20 failed=0`**.

---

## 4. Локальная сборка и `shiny239` QA на точном SHA `6b35fc9408a0c0aca6635818d4bfcc25e906b0eb`

### Локальный фронтенд (Windows)
- `npm test`: **`154/154 pass, 0 fail`** (`4.85s`).
- `npm run lint` (`tsc --noEmit`): **`0` ошибок**.
- `npm run build` (`vite build`): **`1.32s`, `0` предупреждений**, все чанки `< 500 kB`:
  - `domain-ledgers-BSDMy6kv.js`: **`480.41 kB`** (gzip `133.44 kB`)
  - `studio-modals-DO-HTHY3.js`: `383.58 kB` (gzip `83.20 kB`)
  - `vendor-react-BIuw6VVY.js`: `218.74 kB` (gzip `68.27 kB`)
  - `studio-canvas-C73G2ytw.js`: `212.73 kB` (gzip `59.35 kB`)
  - `index-BmERy-Mh.js`: `153.82 kB` (gzip `42.29 kB`)

### `shiny239` (Ubuntu Linux / Xvfb — регрессионный контур, НЕ нативная квалификация Windows 11/10)
- `JOB_ID`: **`tikzarium-v110-waveb-6b35fc9-20261220`**
- `SOURCE_SHA`: **`6b35fc9408a0c0aca6635818d4bfcc25e906b0eb`**
- `TAURI_BIN`: `/ext/ruser/sandbox/cache/cargo-target/tikzarium/debug/tikzarium-studio-tauri`
- `TAURI_BIN` SHA-256: **`0f58f7cff2848550581258284a4b8680b5d87c309f034c5bc4c6cabb2eb2a07f`**
- `shiny239_qa.sh`: **`17/17 = 0, FAILURES=0`** (`rustc 1.100.1`, `node v22.23.5`, `TeX Live 2023/Debian`)
  - `frontend_test`: **`154/154 pass`** (`3.51s`)
  - `rust_shared_test`: `0 failed` (`tikzarium-core` `90 passed; 0 failed; 1 ignored` и все остальные крейты/тесты)
  - `tauri_rust_test`: `37 passed; 0 failed` + `4 passed; 0 failed`
- Дополнительные гейты:
  - `cargo check --locked -p tikzarium-app`: exit `0` (15 pre-existing `float_literal_f32_fallback` warnings в замороженном `egui` donor)
  - `scripts/package_tauri_windows_portable.py --self-test`: `SELF_TEST_PASS` (exit `0`)
  - `scripts/qa_ux_f01_f14_audit.py`: `14/14, 0 failed` (exit `0`)
  - `scripts/tests/test_qa_cargo_lock.py`: `8/8 OK` (exit `0`)
  - `scripts/tools/test_qa_windows_token.py`: `7/7 OK` (exit `0`)
  - `scripts/qa_courses_tikz_corpus.py --jobs 6`: **`20/20 PASS`** (`14.44s`, fail-closed `pdffonts`)
- Временный каталог `/ext/temp/tikzarium-v110-waveb-20261220` удалён (`CLEANUP_DONE=1`); артефакты сохранены в `/ext/ruser/sandbox/artifacts/tikzarium-v110-waveb-6b35fc9-20261220`.

---

## 5. Открытые пробелы и следующий исполняемый шаг

- `ConnectionsAuditView.tsx` ещё не типизирует и не отображает новое поле `doctor.optionalPackages` (`siunitx.sty`, `tikz-dimline.sty`).
- Шаблон `msu-scientific` проверен статически (`0` ошибок анализатора, `4` `n1`-примитива), но ещё не компилировался отдельным smoke-тестом через реальный `xelatex`; также `\setmonofont{DejaVu Sans Mono}` задаётся безусловно при `includeCyrillicFontspec`.
- Вне диффа Волны B1 исторические файлы `insights/2026-12-20_COURSES_TIKZ_CORPUS_AND_PLAN_UPDATE_RU.md:46` и `plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md:26,84` всё ещё упоминают прежний результат `19/20` Windows MiKTeX.
- **`domain-ledgers` (`480.41 kB`)** приближается к порогу `500 kB` — перед крупным расширением каталогов потребуется разбиение чанка.
- **Следующий исполняемый шаг (Волна B2):** вывести `doctor.optionalPackages` в `ConnectionsAuditView.tsx`, добавить XeLaTeX smoke-проверку для `msu-scientific` (с `\IfFontExistsTF` для моноширинного шрифта) и продолжить по [плану приоритета LaTeX/TikZ](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md) (`physics`, `mathtools`, `tikz-dimline`, `siunitx` в `EXTENSION_PACKAGES` + `ME-L3` на 20 образцах курсов).
