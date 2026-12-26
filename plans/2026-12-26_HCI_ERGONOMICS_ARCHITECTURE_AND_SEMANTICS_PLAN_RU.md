# План: количественная эргономика HCI, архитектурная унификация, обобщённые английские скиллы и монография TikZ/PGF (LaTeX/PDF)

- **Дата:** `2026-12-26`
- **Ветка:** `develop` (база `0762c9f`, промежуточные коммиты и `git push origin develop` явно разрешены владельцем; `main`, теги `v1.0.0`/`v1.0.1`/`v1.1.0` и версии манифестов `1.1.0` не изменяются)
- **Связанные документы:** [Аудит архитектуры и HCI](../insights/2026-12-26_RUTHLESS_ARCHITECTURE_AND_HCI_AUDIT_RU.md) · [ТЗ v3.2](../docs/TIKZ_FULL_SEMANTICS_SPEC_RU.md) · [ARCHITECTURE.md](../docs/ARCHITECTURE.md) · [AGENTS.md](../AGENTS.md)

## Цели и волны

| Фаза | Содержание | Владение файлами | Ворота проверки |
| --- | --- | --- | --- |
| **Phase 0** | Push базы `0762c9f`, план и аудит, 3 обобщённых английских проектных скилла в `.agents/skills/`, детерминированный модуль `ergonomicsMetrics.ts` (+ тесты) и Playwright-стенд `scripts/qa_ui_ergonomics_metrics.py`, замер `BEFORE` на `shiny239` | `plans/`, `insights/`, `.agents/skills/**`, `src/domain/ergonomicsMetrics{,.test}.ts`, `scripts/qa_ui_ergonomics_metrics.py` | `npm test`, `ergonomics-before.json`, commit & push |
| **Phase 1 (W1)** | Модульный Clean-TikZ редактор `InspectorCleanPrimitiveCard.tsx`, читаемый SVG-форматтер формул и единый резолвер выделения `cleanLatexPreview.ts` (+ тесты) | `src/components/inspector/InspectorCleanPrimitiveCard.tsx`, `src/domain/cleanLatexPreview{,.test}.ts` | Отчёт субагента W1, интеграция в Phase 2 |
| **Phase 1 (W2)** | Честная pre/post SHA-256 верификация локальных зависимостей `SnapshotProjectBaseline` в `tex_underlay.rs` для ветки `used_driver` (+ unit-тесты на неизменный `.dat`, изменённый `.dat` и выход за `project_root`) | `src-tauri/src/commands/tex_underlay.rs` | `cargo test` (`src-tauri`), `clippy -D warnings`, `rustfmt` |
| **Phase 1 (W3)** | Публикационный XeLaTeX-документ (обобщённая семантика PGF/TikZ 3.1.10–3.1.12, научные пакеты, архитектура CST/телеметрии и матрица поддержки элементов в TikZarium Studio) с нативными TikZ-диаграммами | `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex` | 2-pass `xelatex -no-shell-escape`, `pdfinfo`/`pdffonts`/`pdftotext`, визуальный осмотр PNG |
| **Phase 2** | Интеграция W1 в `App.tsx`, `InspectorAndHelpPane.tsx`, `CanvasStage.tsx`, `TexSourceEditor.tsx`: единое выделение Clean-TikZ, прямые ручки на холсте, свёрнутая строка пакетов (`[Пакеты ▾]`), кнопка сборки в пустом `Холст + PDF`, устранение дублей статуса, цели `>= 24×24 px`; сборка и визуальная проверка PDF + замер `AFTER` + скриншоты | `App.tsx`, `InspectorAndHelpPane.tsx`, `CanvasStage.tsx`, `TexSourceEditor.tsx`, `docs/INDEX_RU.md`, `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.pdf` | `npm run lint/test/build` (`< 500 kB`), `ergonomics-after.json` vs `before`, визуальный осмотр PNG, commit & push |
| **Phase 3** | Полный прогон `scripts/shiny239_qa.sh --mode full` (`FAILURES=0`), `qa_ux_f01_f14_audit.py` (`14/14 PASS`), независимое read-only `review-agent` ревью `0762c9f..HEAD`, исправление всех P0–P3 находок, финальный инсайт, очистка `/ext/temp/*`, commit & push | `insights/2026-12-26_QUANTITATIVE_HCI_OVERHAUL_SKILLS_AND_SEMANTICS_PDF_RU.md` + точечные фиксы ревью | `FAILURES=0`, `14/14 PASS`, чистый `git status`, `origin/develop` синхронизирован |

## Модель количественных метрик эргономики (`ui-ergonomics-metrics`)

1. **Двигательная эффективность (закон Фиттса, ISO 9241-411, WCAG 2.2 SC 2.5.8):** путь курсора $D_{\text{task}}$ (px и мм при 96 DPI), направленная эффективная ширина $W_{\text{eff}}(\phi)$, индекс сложности Шеннона $ID_k = \log_2(1 + D_k / W_{\text{eff},k})$, число целей $< 24\times 24$ px.
2. **Стоимость действий (KLM-GOMS):** число кликов, число переносов рука клавиатура ↔ мышь ($t_H = 0.40$ с), предсказанное время $T_{\text{KLM}} = \sum (t_K + t_P + t_H + t_M)$.
3. **Окуломоторные метрики (scanpath):** амплитуда саккад $S$ в px и угловых градусах $\theta = 2\arctan(S_{\text{мм}} / (2\cdot 600\text{ мм}))$, периметр связанной триады (`холст ↔ код ↔ инспектор`), периметр разброса дублирующих индикаторов статуса, положение заголовка активного объекта ($y < 200$ px).
4. **Когнитивная нагрузка и загромождённость (Хик–Хайман, Таллис):** число одновременно видимых интерактивных контролов $N_{\text{vis}}$, энтропия выбора по зонам $H_z = \log_2(n_z + 1)$, доля площади хрома $R_{\text{chrome}}$, энтропия выравнивания краёв Таллиса $H_{\text{align}}$ (биты).

## Ограничения
- Ноль новых зависимостей (`Cargo.lock`, `package.json`, `package-lock.json` не трогать).
- Запрещённые пути: `crates/tikzarium-app/src/**`, `roadmap/**`, `docs/WINDOWS_1_0_RELEASE_CONTROL_RU.md`, `docs/TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md`.
- Строго LF (`\n`) на всех изменённых и новых файлах.
- Результаты `shiny239` (Linux/Xvfb/Playwright) **не** объявляются нативной квалификацией Windows 11/10 (`W3`/`W4`).
