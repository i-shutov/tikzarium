# Навигатор документации TikZarium Studio (`INDEX_RU`)

Актуализировано: **`2026-12-29`** (`main` = **`v1.1.0`**, тег `v1.1.0`; на `develop` утверждено **`ТЗ v3.2`** и мастер-план `TS-0…TS-8` полной нативной семантики PGF/TikZ 3.1.10–3.1.12).

---

## 1. Действующие нормативные документы (`v1.1.0`)

- [PRODUCT_SPEC.md](PRODUCT_SPEC.md) — **ТЗ v3.2 (отфазированная редакция `Ф0`–`Ф9` + Full Native TikZ Semantics `TS-0…TS-8`)**: приоритет `SCIENCE_FIRST_DATA_LAST`, 13 инвариантов (вкл. `ARCH-API-01`), шкалы `ME-L*`/`SCI-L*`/`AI-S*` и критерии входа/выхода по каждой фазе.
- [TIKZ_FULL_SEMANTICS_SPEC_RU.md](TIKZ_FULL_SEMANTICS_SPEC_RU.md) — **нормативная спецификация полного нативного семантического ядра PGF/TikZ 3.1.10–3.1.12** (8 уровней, граница `OPAQUE`, `Tier 1`/`Tier 2`, отказ от `n1`, полный реестр `ARCH-API-01`).
- [Справочник поддержки PGF/TikZ](TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf) ([исходник LaTeX](TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex)) — редакция 29.12.2026. Рабочая матрица, шесть сценариев правки, шесть регрессионных примеров из TeX Stack Exchange и каталог PGF/TikZ и пакетов. Статусы SCI142 разделены по уровням L1–L4.
- [Ревью эргономики и функциональности v1.2.0](../insights/2026-12-29_V1_2_0_ERGONOMICS_AND_FUNCTIONAL_REVIEW_RU.md) — наблюдения Win11, воспроизведённые расхождения и критерии закрытия.
- [2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md](../plans/2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md) — **мастер-план реализации волн `TS-0…TS-8`** и [глубинный аудит](../insights/2026-12-23_TIKZ_SEMANTICS_DEEP_AUDIT_RU.md).
- [ARCHITECTURE.md](ARCHITECTURE.md) — фактическая архитектура `Tauri v2 + Rust` (`tikzarium-core`, `tikzarium-extensions`, `tikzarium-cli`, `src-tauri` `24` IPC, Poppler-only без Ghostscript, Vite code-splitting).
- [ROADMAP.md](ROADMAP.md) — единый roadmap (`ST-SCI → ST-UML → ST-BPMN → ST-ENG → ST-CHEMBIO → ST-ANIM → ST-OTHER → ST-DATA`).
- [INSIGHTS_AND_PLANS_RU.md](INSIGHTS_AND_PLANS_RU.md) — автогенерируемая сводка архитектурных инсайтов, эргономического ТЗ и волн реализации (источник: `apps/tikzarium-studio-tauri/src/domain/insightsAndPlans.ts`).
- [REQUIREMENTS_AND_FE_LEDGER_RU.md](REQUIREMENTS_AND_FE_LEDGER_RU.md) — автогенерируемый единый реестр требований и FE (источник: `apps/tikzarium-studio-tauri/src/domain/requirementsLedger.ts`).
- [DEV_SETUP.md](DEV_SETUP.md) — сборка и зависимости разработчика.
- [QA_ACCEPTANCE.md](QA_ACCEPTANCE.md) — контракт QA и приёмки релизов.
- [CI_MATRIX.md](CI_MATRIX.md) — актуальная матрица GitHub Actions и `scripts/`.
- [AGENTS.md](../AGENTS.md) — инженерные и безопасностные правила репозитория.

## 2. Научный корпус и аудиты `v1.1.0` (`ST-SCI`)

- [2026-12-23_V1_1_0_WIN11_SMOKE_AND_RELEASE_GO_RU.md](../insights/2026-12-23_V1_1_0_WIN11_SMOKE_AND_RELEASE_GO_RU.md) — финальные хэши `v1.1.0`, Win11 `W0` Run `51329715002`, `W4` и прицельный smoke (`GO`).
- [2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md](../plans/2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md) — актуальный мастер-план (Волны A–E).
- [2026-12-23_WIN11_CC77001_ACCEPTANCE_AND_UIX_ARCH_AUDIT_RU.md](../insights/2026-12-23_WIN11_CC77001_ACCEPTANCE_AND_UIX_ARCH_AUDIT_RU.md) — приёмка `cc77001` (`96 DPI`) и сводный UIX/архитектурный аудит.
- [2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md) — исторический план старта `v1.1.0`.
- [COURSES_TIKZ_REGISTRY_RU.md](COURSES_TIKZ_REGISTRY_RU.md) — реестр `999 → 573 → 20` минимальных образцов из 5 курсов МГУ.
- [COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md](COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md) — свод библиотек и пакетов расширений в реальных курсах.
- [V1_1_0_ASYMPTOTE_PRIMARY_AUDIT_RU.md](V1_1_0_ASYMPTOTE_PRIMARY_AUDIT_RU.md) — primary-source аудит Asymptote.
- Свежие чекпойнты `insights/`:
  - [2026-12-21_V1_1_0_REFACTORING_CLEANUP_AND_SYNC_RU.md](../insights/2026-12-21_V1_1_0_REFACTORING_CLEANUP_AND_SYNC_RU.md)
  - [2026-12-20_V1_1_0_WAVE_C2_TYPST_CETZ_VERTICAL_RU.md](../insights/2026-12-20_V1_1_0_WAVE_C2_TYPST_CETZ_VERTICAL_RU.md)
  - [2026-12-20_V1_1_0_WAVE_C1_ASYMPTOTE_GALLERY_AND_DEPS_RU.md](../insights/2026-12-20_V1_1_0_WAVE_C1_ASYMPTOTE_GALLERY_AND_DEPS_RU.md)
  - [2026-12-20_V1_1_0_WAVE_B3_ME_L3_AND_DATA_DEPS_RU.md](../insights/2026-12-20_V1_1_0_WAVE_B3_ME_L3_AND_DATA_DEPS_RU.md)
  - [2026-12-20_V1_1_0_WAVE_B2_COMPANION_PACKAGES_RU.md](../insights/2026-12-20_V1_1_0_WAVE_B2_COMPANION_PACKAGES_RU.md)
  - [2026-12-20_V1_1_0_WAVE_B_LATEX_TIKZ_CORE_RU.md](../insights/2026-12-20_V1_1_0_WAVE_B_LATEX_TIKZ_CORE_RU.md)
  - [2026-12-20_COURSES_TIKZ_CORPUS_AND_PLAN_UPDATE_RU.md](../insights/2026-12-20_COURSES_TIKZ_CORPUS_AND_PLAN_UPDATE_RU.md)
  - [2026-12-19_V1_1_0_PUBLICATION_SVG_PNG_AND_TYPST_CONTRACT_RU.md](../insights/2026-12-19_V1_1_0_PUBLICATION_SVG_PNG_AND_TYPST_CONTRACT_RU.md)
  - [2026-12-19_V1_1_0_ASYMPTOTE_L3_CLI_AND_OPENGL3D_RU.md](../insights/2026-12-19_V1_1_0_ASYMPTOTE_L3_CLI_AND_OPENGL3D_RU.md)
  - [2026-12-19_V1_1_0_ASYMPTOTE_WORKBENCH_AND_TECH_DEBT_RU.md](../insights/2026-12-19_V1_1_0_ASYMPTOTE_WORKBENCH_AND_TECH_DEBT_RU.md)
  - [2026-12-19_V1_0_1_AUDIT_AND_WORKFLOW_INVENTORY_RU.md](../insights/2026-12-19_V1_0_1_AUDIT_AND_WORKFLOW_INVENTORY_RU.md)

## 3. Релизы `v1.1.0` / `v1.0.1` / `v1.0.0` и runbook'и Windows 11

- [RELEASE_NOTES_1_1_0_RU.md](RELEASE_NOTES_1_1_0_RU.md), [RELEASE_NOTES_1_0_1_RU.md](RELEASE_NOTES_1_0_1_RU.md) и [RELEASE_NOTES_1_0_0_RU.md](RELEASE_NOTES_1_0_0_RU.md)
- [WIN11_V1_1_0_SMOKE_CHECKLIST_RU.md](WIN11_V1_1_0_SMOKE_CHECKLIST_RU.md) — прицельный 5-минутный чек-лист проверки Волн A/B на Windows 11.
- [KNOWN_ISSUES_WINDOWS_1_0_RU.md](KNOWN_ISSUES_WINDOWS_1_0_RU.md) — честные ограничения и пост-`1.1` бэклог (`120/192 DPI = BLOCKED_BY_RDP_SCALING`, физический Win10 `W3`, Authenticode, исключение японского IME `2026-12-23`).
- [WINDOWS_PREREQUISITES_RU.md](WINDOWS_PREREQUISITES_RU.md) — пререквизиты MiKTeX / LuaLaTeX / WebView2 / Poppler.
- [WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md](WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md) — чеклист ручной проверки на Win11.
- [WIN11_W3_TESTER_BRIEF_RU.md](WIN11_W3_TESTER_BRIEF_RU.md) и [WIN11_UI_ROAST_SCREENSHOT_BRIEF_RU.md](WIN11_UI_ROAST_SCREENSHOT_BRIEF_RU.md).
- [WINDOWS_1_0_RELEASE_CONTROL_RU.md](WINDOWS_1_0_RELEASE_CONTROL_RU.md) — журнал гейтов `W0–W4`.

## 4. Справочники подсистем

- [EXTENSIONS.md](EXTENSIONS.md), [FONTS_THEMES.md](FONTS_THEMES.md), [HELP_SEARCH.md](HELP_SEARCH.md).
- [scripts/README_RU.md](../scripts/README_RU.md) — карта активных и архивных скриптов.

## 5. Неизменяемый исторический архив приёмки (не переписывать)

- [TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md](TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md) — реестр `79` инцидентов (покрыт автотестом `test_release_1_0_docs_and_w2_focus.py`).
- [RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md](RELEASE_SCOPE_SCIENTIFIC_STUDIO_1_0_RU.md), [RELEASE_PREP_WINDOWS_1_0_20261110_RU.md](RELEASE_PREP_WINDOWS_1_0_20261110_RU.md), [RELEASE_NOTES_WINDOWS_1_0_DRAFT_RU.md](RELEASE_NOTES_WINDOWS_1_0_DRAFT_RU.md).
- [W3_WIN10_20261110_INDEPENDENT_ORIGINAL_REVIEW_RU.md](W3_WIN10_20261110_INDEPENDENT_ORIGINAL_REVIEW_RU.md), [W3_WIN10_20261110_NATIVE_GUI_CHECKPOINT_RU.md](W3_WIN10_20261110_NATIVE_GUI_CHECKPOINT_RU.md), [WINDOWS_10_W3_PHYSICAL_QA_20261109_RU.md](WINDOWS_10_W3_PHYSICAL_QA_20261109_RU.md), [DOT_WINDOWS10_W3_GUI_HANDOFF_RU.md](DOT_WINDOWS10_W3_GUI_HANDOFF_RU.md).
- [LINUX_1_0_PHYSICAL_QA_RU.md](LINUX_1_0_PHYSICAL_QA_RU.md), [QA_WIN10_MACOS_ARM.md](QA_WIN10_MACOS_ARM.md), [STUDIO_UX_WINDOWS_QA.md](STUDIO_UX_WINDOWS_QA.md), [RESUME.md](RESUME.md).
- UX roast материалы: [AI_STUDIO_EXECUTIVE_SUMMARY_RU.md](AI_STUDIO_EXECUTIVE_SUMMARY_RU.md), [AI_STUDIO_ROAST_ASSIGNMENT_RU.md](AI_STUDIO_ROAST_ASSIGNMENT_RU.md), [AI_STUDIO_UX_ROAST_KIT_RU.md](AI_STUDIO_UX_ROAST_KIT_RU.md).
- Исторические планы и отчёты: каталоги `plans/` (`142` файла) и `insights/` (`150` файлов), а также нормативные корпуса в `roadmap/`.
