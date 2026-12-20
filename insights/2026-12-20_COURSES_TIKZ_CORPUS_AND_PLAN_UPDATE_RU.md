# TikZarium Studio `v1.1.0` — Минимальный корпус TikZ из курсов (`20` образцов, `73/73` фич), реестр, свод пакетов и план `LaTeX/TikZ #1`

Дата: **`2026-12-20`**
Ветка: `feat/v1.1.0-courses-tikz-corpus-and-plan` (от `develop` @ `2207c7539b5233a74d5f962c8b6ac518ae46e646`)
База релиза `v1.0.1`: `66b80eaf34a0c5a79b8153583e37a301d2bccf14` (не затронута; `main` и теги `v1.0.0`/`v1.0.1` не изменялись)

## 1. Коммиты ветки

| Коммит | Содержание |
| --- | --- |
| `d37a1168d14c2a03d212a1ea54d2cbbac2e34fe1` | Минимальный корпус курсов (`fixtures/courses-tikz/`), `import_courses_tikz_corpus.py`, `qa_courses_tikz_corpus.py`, `extra_texinputs_dir` в `build.rs`, 17-я IPC-команда `tz_list_course_samples`, `CourseSamplesModal`, правки парсера/диагностики `tikzEngine.ts`, `coursesCorpus.test.ts`, реестр, свод пакетов и обновлённый план разработки |
| `d960aae3c9babe38b9f1dcc5be440ba38925b991` | Закрытие всех `2 P1 + 8 P2 + 2 P3` находок независимого ревью `review-agent`, `rustfmt`, `clippy unused_mut`, 7 инициализаторов `BuildOptions`, синхронизация 20-образцового набора (`73/73` фич, без лишнего `tcolorbox`) |
| `65706aae1a5003e6c7842c55089757dbecd532c4` | Использование `&str` вместо `char` для `OsString::push` в `compose_texinputs_value` (`build.rs`) и `lineterminator="\n"` для `registry.csv` |

## 2. Запущенный субагент (`AGENTS.md`)

| Роль | Тип | Модель | Conversation ID | Результат |
| --- | --- | --- | --- | --- |
| `Courses Corpus & Parser Diff Reviewer` | `research` | `inherit` (`same`) | `ac4e269d-2802-466a-a88b-59fafe5da743` | Независимое read-only ревью `develop..d37a116`; все инварианты vs `66b80ea` `PASS`; выявлено `2 P1 + 8 P2 + 2 P3` замечания — все исправлены в `d960aae` / `65706aa` |

## 3. Ключевые результаты

### 3.1. Инклюзивно-минимальный корпус TikZ из `Q:\iwork-sci.GL\science-work\courses`
- Просканировано `999` сырых вхождений `\begin{tikzpicture}` в 5 курсах (`fsl-course`, `usp-course`, `lsm-course`, `qm-seminars`, `course-template`) в режиме строго read-only.
- Баланс сведён полностью: `573` уникальных авторских рисунка + `426` задокументированных исключений (`= 999`).
- По уточнению владельца в репозитории сохранено **только инклюзивно-минимальное множество из `20` образцов** (`0.86 MiB / 0.90 МБ`, `899 140` Б), покрывающее **100% (`73/73`) выразительных средств** и **все 5 курсов** (`0` неразрешённых CSV/DAT, `0` скопированных бинарников шрифтов).
- Отсутствующие в рабочем дереве `fsl-course` CSV восстановлены read-only через `git show` из `fa39ed9198995bc7b01879f218505557d9393caa~1` и `e90c5dc179b4~1`; макрос `\QMDataPath` в `qm-seminars` нормализован к `data/`.
- Полные отчёты:
  - [COURSES_TIKZ_REGISTRY_RU.md](../docs/COURSES_TIKZ_REGISTRY_RU.md) (+ [registry.json](../fixtures/courses-tikz/registry.json), [registry.csv](../fixtures/courses-tikz/registry.csv));
  - [COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md](../docs/COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md) (+ [packages_summary.json](../fixtures/courses-tikz/packages_summary.json));
  - [2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md) и указатель в [ROADMAP.md](../docs/ROADMAP.md).

### 3.2. Исправления приложения и защита целостности корпуса
- **`crates/tikzarium-core/src/build.rs`:** добавлено `extra_texinputs_dir: Option<PathBuf>` для разрешения относительных CSV при компиляции несохранённых буферов (`normalize_texinputs_dir` для `\\?\UNC\`, отклонение разделителя `;`/`:`, `//` и `NUL`).
- **`apps/tikzarium-studio-tauri/src-tauri/src/commands.rs` и `lib.rs`:** проверка канонического регулярного `.tex` перед передачей `extra_texinputs_dir`, таймаут `45s`, 17-я IPC-команда `tz_list_course_samples` (лимит `registry.json` `16 MiB`, fail-closed `canonicalize`, запрет non-`Normal` компонентов и симлинк-побега).
- **`apps/tikzarium-studio-tauri/src/domain/tikzEngine.ts`:** многострочные `\usepackage`/`\usetikzlibrary`/`\usepgfplotslibrary` (в отдельном массиве `pgfplotsLibraries`), `\documentclass[tikz]`, многострочные `TIKZ-MISSING-SEMI` (с проверкой новой команды до `;`), многострочные `calc`-координаты (`openCalcDepth`), очистка логотипов `\XeLaTeX` вместо пропуска всей строки.
- **`CourseSamplesModal.tsx` + `App.tsx`:** отдельный ленивый чанк `studio-samples` (`11.62 kB`), поиск и фильтры, inline-отображение ошибок, защита от двойного клика, capture `Escape`, открытие образцов как **рабочих копий** (без перезаписи эталонных файлов в `fixtures/courses-tikz/`).
- **`coursesCorpus.test.ts`:** проверяет на всех `20/20` образцах байт-точную токенизацию, наличие всех `packages` из `registry.json` в `\usepackage`, наличие всех CSV/DAT, `parseScenePackageObjects`, `buildFigureStructureTree`, `inspectDataFileDependencies` и `0` ошибок `analyzeTexDiagnostics`.

## 4. Итоговые проверки (`65706aae1a5003e6c7842c55089757dbecd532c4`)

- **Локально (Windows):**
  - `npm test`: **`152/152 PASS`**
  - `npm run lint` (`tsc --noEmit`): **`0`**
  - `npm run build`: **`1.15s`, `0` предупреждений** (`studio-samples` `11.62 kB`, `studio-asymptote` `97.71 kB`, `studio-modals` `381.84 kB`, `index` `153.82 kB`, `domain-ledgers` `464.52 kB`).
  - **Windows MiKTeX (`xelatex --disable-installer`):** **`19/20 PASS`** (`1` честный пропуск: `siunitx.sty` не установлен в локальном MiKTeX — влияет только на `lsm_source_lectures_L06_diagrams_f02`).
- **`shiny239` (`JOB_ID=tikzarium-v110-courses-65706aa-20261220`):**
  - **`shiny239_qa.sh`: `17/17 = 0`, `FAILURES=0`**
  - Собранный Tauri debug-бинарник: SHA-256 `7279fc60a797c06668d5133d3fe8d3a20960ea677c5d8538998d68a6312bc195`
  - `tikzarium-core`: `90 passed; 0 failed; 1 ignored` (вкл. `compose_texinputs_prepends_dir_and_preserves_default_search_path`)
  - `tauri_rust_test`: `37 passed; 0 failed` + `4 passed; 0 failed` (вкл. `list_course_samples_discovers_corpus_and_blocks_traversal`, `dirty_buffer_csv_compiles_via_extra_texinputs_when_xelatex_present`, `courses_minimal_corpus_opens_and_compiles_with_preview_when_xelatex_present`)
  - `frontend_test`: `152/152 PASS`
  - **`qa_courses_tikz_corpus.py --jobs 6` (fail-closed `pdffonts`):** **`20/20 PASS` (`7.95s`, `0` пропущенных реальных глифов)**
  - `cargo check --locked -p tikzarium-app`: **`0`**
  - `package_tauri_windows_portable.py --self-test`: **`SELF_TEST_PASS`**
  - `qa_ux_f01_f14_audit.py`: **`14/0 PASS`** (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`)
  - `test_qa_cargo_lock.py`: **`8/8 OK`**
  - `test_qa_windows_token.py`: **`7/7 OK`**
  - Временный каталог `/ext/temp/tikzarium-v110-courses-20261220` на `shiny239` удалён; артефакты сохранены в `/ext/ruser/sandbox/artifacts/tikzarium-v110-courses-65706aa-20261220/`.

## 5. Следующая исполнимая задача
- После подтверждения владельцем — push и merge ветки `feat/v1.1.0-courses-tikz-corpus-and-plan` в `develop`.
- **Волна B1** (приоритет №1 `LaTeX/TikZ`): добавить `decorations.markings`, `3d`, `patterns.meta`, `shapes.arrows`, `shadings`, `babel` в `TIKZ_LIBRARIES` с русскими `F1`-карточками и выделить библиотеки `PGFPlots` (`groupplots`, `fillbetween`, `statistics`) в `LibrariesManagerView` / `analyzeTexDiagnostics`.
