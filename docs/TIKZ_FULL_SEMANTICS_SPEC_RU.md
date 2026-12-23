# TikZarium Studio — Нормативная спецификация полного нативного семантического ядра PGF/TikZ 3.1.10–3.1.12 (`ТЗ v3.2`)

- **Дата утверждения владельцем:** `2026-12-23`
- **Статус:** утверждённое нормативное приложение к [PRODUCT_SPEC.md](PRODUCT_SPEC.md) (`ТЗ v3.2`), активный приоритет №1 внутри этапа **`ST-SCI`** (ветка `develop`, целевой скоуп **`v1.2.0`**, выполняется строго **перед** `Ф4 ST-ENG`).
- **Связанные документы:** [Мастер-план `TS-0…TS-8`](../plans/2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md) · [Глубинный аудит и матрица пробелов](../insights/2026-12-23_TIKZ_SEMANTICS_DEEP_AUDIT_RU.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [ROADMAP.md](ROADMAP.md) · [AGENTS.md](../AGENTS.md).

---

## 1. Четыре утверждённых архитектурных решения

1. **Полный отказ от записи `% tikzarium:n1:<hex>` и режимов `'canvas-n1'` / `'hybrid'`:**
   - Все инструменты рисования, привязок, CAD-преображений, инспектора и мастерских пакетов записывают **исключительно чистый идиоматический `.tex` / `.tikz`** без служебных hex-комментариев.
   - Устаревшие файлы с `% tikzarium:n1:<hex>` остаются читаемыми для обратной совместимости, но **парсятся по реальным TeX-токенам команды** (ликвидация split-brain), а при правке или через явную операцию `tikz.clean_legacy_n1` очищаются до чистого `.tex`.
   - Режимы мастерских `'canvas-n1'` (бутафорские `n1`-палочки) и `'hybrid'` (дублирующая графика в PDF) **удаляются** в пользу единого редактируемого `'native-tex'` (волна `TS-7`).
2. **Двухрантаймный Span-Preserving Clean-TikZ CST (`ARCH-API-01` + 60fps без WASM в CI):**
   - Потоковый без-аллокационный парсер реализуется в Rust (`crates/tikzarium-extensions/src/tikz_cst/`) для Tauri IPC и `tikzarium-cli` (`scan --cst`, `patch --cst`, `control`) и зеркалируется индексным сканером в TypeScript (`apps/tikzarium-studio-tauri/src/domain/tikz-cst/`) для синхронного `< 2 ms` drag на холсте и headless-тестов `StudioControlEngine`.
   - Побитовая эквивалентность Rust ↔ TS гарантируется общим кросс-рантаймовым контрактным корпусом `apps/tikzarium-studio-tauri/tests/tikz-cst-patch-contract-v1.json` (по проверенному шаблону `source-patch-contract-v1.json`, без добавления `wasm-pack` / `wasm32-unknown-unknown` в CI).
3. **Неинвазивная авторитетная PGF-телеметрия (`Tier 2`) при `-no-shell-escape`:**
   - Включена по умолчанию для интерактивной подложки `tz_render_pdf_underlay` (пишет временный `_tz_pgf_telemetry.tex` и 2-строчный `_tz_driver.tex` исключительно в `work_dir` / `out_dir`).
   - Пользовательский `.tex` на диске и в буфере **никогда не изменяется**; номера строк в диагностике `-file-line-error` имеют нулевой сдвиг; каталог проекта остаётся чистым; используется поток `.log` `\wlog` (stream `-1`, `0` регистров `\newwrite`, чанки `< 64` символов, лимит `4096` записей, оверхед `< 5 ms`); `\tikzexternaldisable` нейтрализует рекурсивный externalize при `-no-shell-escape`.
   - Публикационный экспорт `tz_export_pdf` и `tikzarium-cli build` компилируют чистый исходник пользователя **без** обёртки телеметрии.
4. **Позиция в дорожной карте:**
   - Трек `TS-0…TS-8` выполняется на `develop` как приоритет №1 внутри `ST-SCI` перед переходом к `Ф4 ST-ENG`. Версии манифестов остаются `1.1.0` до отдельного релиз-решения `GO` на `v1.2.0`.

---

## 2. Полная 8-уровневая нормативная матрица PGF/TikZ 3.1.10–3.1.12

| Уровень | Подсистема / грамматика (`pgfmanual`) | Уровень поддержки | Ключевая волна |
| --- | --- | --- | --- |
| **1. Системы координат и CTM** (`§13, §25, §40`) | `canvas cs`, `xyz cs` (`x, y, z` базисы), `3d` (`canvas is xy/xz/yz plane at z=...`), полярные `(θ:r)` и эллиптические `(θ:rx and ry)`, `barycentric cs:`, `node cs:`, 9 базовых якорей + `base`/`mid` + углы границы `(N.35)`, `(A \|- B)` / `(A -\| B)` / `perpendicular cs:`, `tangent cs:`, `intersection cs:` / `(intersection-k)`, относительные `+` / `++`, касательные `([turn]angle:dist)`; аффинный стек `CTM` (`shift, x/yshift, rotate, rotate around, scale, x/yscale, x/yslant, cm, reset cm, transform shape`) + предупреждение `PGF-TRANSFORM-CANVAS` | `ME-L3/L4` (2D/CTM/`calc`/`positioning`/`\|-`); `ME-L2+telemetry` (3D) | `TS-2`, `TS-3` |
| **2. Алгебра `calc` и `let ... in`** (`§13.5, §14.15, §46`) | Полный `($...$)` (линейные комбинации, скалярные множители, доля `!t!`, фиксированный отступ с поворотом `!len!angle:`, ортогональная и повёрнутая проекции `!(P)!`, `!(P)!angle:`) и `let \p1=..., \n1=... in` (`\x1, \y1` в TeX `pt`) | `ME-L3/L4` | `TS-3` |
| **3. Автомат путей и действия** (`§14, §15, §22, §73`) | `PathActionGraph`: `\path, \draw, \fill, \filldraw, \pattern, \shade, \shadedraw, \clip, \useasboundingbox`, `preaction`/`postaction`; гетерогенные цепочки (`MoveTo`, `--`, `\|-`, `-\|`, 1/2-контрольный `.. controls ..`, `to[out,in,bend,looseness,relative,loop]`, `rectangle`, `circle`, `ellipse`, `arc[...]` и `(α:β:r)`, `grid`, `parabola`, `sin`/`cos`, `svg "..."`, обобщённый безопасный `plot[domain,samples,variable,smooth,tension,mark,const plot,ybar,comb]` без `gnuplot`, `edge[...]`, `-- cycle`); inline `node`/`coordinate`/`pic` (`pos, midway, near/very near/at start/end, sloped, allow upside down, auto, swap`) | `ME-L3/L4` (обобщённый `NativePlot` без хардкода `SV-040`) | `TS-4` |
| **4. Узлы, формы и структурные раскладки** (`§17–§21, §48, §54, §57–§58, §71`) | `\node, \coordinate, \pic`, метрики бокса, все `shapes.*` (`geometric, arrows, callouts, misc, symbols, multipart \nodepart, gates.logic.US/IEC`), `label=`/`pin=`, полный `positioning` (`dy and dx of N.anchor`, `node distance`, `on grid`), `fit=(A)(B)`, `\matrix` (`matrix of (math) nodes`, делимитеры, `ampersand replacement=\&`), `chains`, `trees` (`child`)/`mindmap`, `graphs` (`\graph` XeLaTeX vs `graphdrawing` строго LuaLaTeX `#68`) | `ME-L3/L4` + Tier-2 ячейки | `TS-5`, `TS-6` |
| **5. `pgfkeys`, стили, области, слои, `\clip`, визуал** (`§12, §15–§16, §23–§24, §45, §62–§72, §87`) | Потеря-свободный AST `pgfkeys`, каскад `\tikzset` (`/.style, /.append style, /.prefix style`, `#1` + `/.default`, `every picture/scope/path/node/label/pin`), `\begin{scope}` / `\scoped`, реальные `\pgfdeclarelayer` / `\pgfsetlayers` / `pgfonlayer` / `backgrounds`, стековый `<clipPath>` для `\clip`, полная грамматика `arrows.meta`, `dash pattern`, `double`, `xcolor`/`opacity`/`blend mode`, `patterns` + параметрический `patterns.meta`, `shadings`, `fadings`, `shadows`, `spy` | `ME-L3/L4` | `TS-2`, `TS-4` |
| **6. Реляционная геометрия и декорации** (`§13.3.2, §39–§43, §50, §55, §74–§75`) | `intersections` (`name path`, `name path global`, `name intersections`, `sort by`), `angles` + `quotes` + `babel` (`\pic["..."]{angle=...}`, `{right angle=...}`, `edge["..."]`), `through` (`circle through=(P)`), `decorations.pathmorphing`, `decorations.pathreplacing`, `decorations.markings`, `decorations.text`, `turtle`, `lindenmayersystems` | `ME-L3/L4` | `TS-4`, `TS-5` |
| **7. Программируемый TikZ** (`§59, §88, §92–§98`) | Безопасный zero-`eval` `pgfmath` (`\pgfmathsetmacro`, `\pgfmathtruncatemacro`, `\pgfmathparse`, `\pgfmathdeclarefunction`, `?:`/`ifthenelse`, градусы/`r`, `atan2`, `veclen`, `mod`, `Mod`, `min`, `max`, `round`, `floor`, `ceil`, `exp`, `ln`, `log10`, `pow`, `sign`, массивы `{...}[i]`), библиотека `math` (`\tikzmath{...}`), многопеременный `\foreach` (`count, evaluate, remember`) с ограниченным Tier-1 превью `<= 256` итераций без разворачивания `.tex` | `ME-L3` | `TS-3` |
| **8. Научные пакеты поверх CST и граница `OPAQUE`** | `pgfplots` (`axis cs:`, `rel axis cs:`, `fillbetween`, `groupplots`, `polar`), `tkz-euclide` (+ Lua `tkz-elements` `#65`), `circuitikz` (двухполюсники + пин-якоря многополюсников `.in 1/.out/.B/.C/.E/.G/.D/.S`), `tikz-cd`, `forest`, `chemfig` (`@{a}` + `\chemmove`) + `modiagram`, `tikz-3dplot` (`\tdplotsetmaincoords`), `tikz-optics`, `stanli`, `tikz-dimline`, `quantikz` | `ME-L3/L4` (с честной границей `OPAQUE`) | `TS-7` |

---

## 3. Трёхклассовая граница разрешимости (`OPAQUE` Contract)

1. **Класс A (Разрешимая декларативная грамматика — `ME-L3/L4`):** все конструкции Уровней 1–8 в сбалансированных диапазонах UTF-8/UTF-16. Полное визуальное редактирование, `SourcePatch` и атомарный `Undo`.
2. **Класс B (Локализованные `OpaqueSpanNode` — сохраняются байт-в-байт):** параметрические пользовательские макросы (`\newcommand{\f}[2]{...}`), внешние `\input{...}`, ветвления `\ifnum...\fi`, вложенные боксы (`\savebox`/`\lrbox`/`minipage`), циклы `\foreach` `> 256` итераций. Парсер **не** отклоняет весь документ: узел изолируется, его фактические координаты берутся из Tier-2 телеметрии PGF.
3. **Класс C (`RefusedControlNode` — отказ визуального патчера на затронутом блоке):** `\catcode`, `\csname...\endcsname`, `\expandafter`, `\noexpand`, `\let`, `\futurelet`, `\pgfextra`, переопределение `draw`/`node`/`axis`, `\write18`, `\ShellEscape`, `\openin`, `\openout`, `\directlua` (вне явных `LuaLaTeX`-профилей `#65/#68/#86`). Документ полностью доступен в `ME-L2` (текстовый редактор, внешняя сборка `-no-shell-escape`, диагностика, экспорт).

---

## 4. Модель редактирования параметров (`EditabilityMode`) и двухуровневая геометрия

### 4.1. Классы редактируемости листа CST
- **`FreeLiteral`:** свободный числовой/размерный литерал (`2.40cm`, `45`) → патчится только токен значения с сохранением единицы измерения автора.
- **`ParametricVar`:** ссылка на переменную (`\R`, `2*\R`) → drag в параметрическом режиме обновляет определение в `\pgfmathsetmacro`/`\pgfmathtruncatemacro`/`\tikzmath`, синхронно перестраивая все зависимые объекты; переход к литералу возможен только через явное действие «Отвязать от `\R`».
- **`RelationalOffset`:** свободный параметр отношения (`right=1.2cm of A`, `($(A)!0.35!90:(B)$)`, `(30:2cm)`) → drag обновляет числовой параметр отношения (`1.2cm`, `0.35`, угол/радиус), сохраняя саму символьную связь.
- **`DerivedZeroDof`:** полностью вычисляемая точка (`(I-1)` из `name intersections`, `(A |- B)`, координата от переменной цикла `\foreach`) → ручка помечается как зависимая (read-only для прямого drag; клик выделяет родительские кривые/шапку цикла).

### 4.2. Двухуровневая геометрия (`Tier 1` + `Tier 2`)
- **`Tier 2` (Авторитетная телеметрия XeLaTeX/LuaLaTeX + `.log` `TZP:`):**
  - Точный перевод единиц: TeX `pt` (`72.27 / 2.54 = 28.4527559 pt/cm`) vs PDF/PostScript `bp` (`72.0 / 2.54 = 28.3464567 bp/cm`), `ORIGIN` через `\pdfsavepos` / `\savepos` в `sp` (`65781.76 sp/bp`) + `/CropBox` / `/MediaBox` (`pdf_geom.rs`).
  - Гарантирует точность посадки PDF-подложки `< 0.05 мм` и поставляет `intrinsicAnchorOffsetsCm` (реальные габариты TeX-формул), ячейки `\matrix`/`forest`/`tikz-cd`, пины `circuitikz` и трансформы `AXIS` (`pgfplots` `axis cs:`).
- **`Tier 1` (`< 2 ms`, 60fps инкрементальный `SceneDependencyDag`):**
  - На `pointermove` **0** вызовов Tauri IPC: пересчитывается только грязный топологический конус зависимостей с повторным использованием закэшированных `intrinsicAnchorOffsetsCm` из `Tier 2`.
  - На `pointerup` формируется один атомарный `MultiSpanCheckedPatch` (проверка SHA-256, непересечения диапазонов, границ `CRLF` и `inversePatch` для 1× `Ctrl+Z`).

---

## 5. Полный реестр `ARCH-API-01` операций (`TS-1…TS-7`)

Все операции поставляются одновременно в `StudioControlEngine` (`window.__TIKZARIUM_STUDIO_API__`), Rust `crates/tikzarium-extensions` и `crates/tikzarium-cli` (`scan --cst`, `patch --cst`, `control`):
- `TS-1`: `tikz.cst.parse`, `tikz.cst.patch`, `tikz.clean_legacy_n1` + IPC `tz_parse_tikz_cst`, `tz_plan_tikz_constraint_patch` (`22 → 24`).
- `TS-2`: `tikz.style.list`, `tikz.style.upsert`, `tikz.style.patch_key`, `tikz.scope.wrap`, `tikz.layer.declare`, `tikz.layer.move_statement`.
- `TS-3`: `tikz.math.eval`, `tikz.tikzmath.inspect`, `tikz.tikzmath.patch_var`, `tikz.calc.construct`, `tikz.coord.convert_system`, `tikz.foreach.inspect`.
- `TS-4`: `tikz.path.inspect_segments`, `tikz.path.append_segment`, `tikz.path.convert_segment`, `tikz.path.upsert_inline_node`, `tikz.arrow_meta.patch`, `tikz.decoration.patch`, `tikz.pattern_meta.patch`, `tikz.spy.upsert`.
- `TS-5`: `tikz.node.set_positioning`, `tikz.node.upsert_fit`, `tikz.node.upsert_pin_label`, `tikz.node.patch_multipart`, `tikz.geom.intersect`, `tikz.geom.perpendicular`, `tikz.geom.circle_through`, `tikz.geom.angle_pic`.
- `TS-6`: `tikz.matrix.inspect`, `tikz.matrix.patch_cell`, `tikz.matrix.insert_row_col`, `tikz.chain.append_node`, `tikz.tree.add_child`, `tikz.graph.patch_edge`.
- `TS-7`: `tikz.pkg.pgfplots_annotate`, `tikz.pkg.tkz_euclide_op`, `tikz.pkg.circuitikz_wire_pin`, `tikz.pkg.tikzcd_arrow`, `tikz.pkg.forest_node`, `tikz.pkg.chemfig_chemmove`, `tikz.pkg.tdplot_camera`, `tikz.pkg.stanli_op`, `tikz.pkg.quantikz_gate`.

---

## 6. Критерии приёмки (`G3`, корпуса, безопасность, качество)

1. **`SCI142` (`142/142`, `103` `SC-*`)**, **`courses-tikz` МГУ (`20/20`, `73/73` выразительных средств из `573` рисунков)** и **`AI88` (`85 XeLaTeX + 3 LuaLaTeX` `#65/#68/#86`)**: `0` паник CST, `100%` byte-exact no-op round-trip (`SHA-256` и `CRLF`/`LF`), `patch → inversePatch == original SHA-256`.
2. **Инвариантность PDF телеметрии `Tier 2`:** `0.00000 pt` сдвига `/CropBox` при подключении `_tz_pgf_telemetry.tex` и точность совмещения SVG ↔ PDF `< 0.05 мм` на `standalone`, отрицательных координатах, `scope[shift, rotate]` и `article`.
3. **Бюджет `G3`:** `10k` строк / `1 MiB` (`Tier 1` drag `< 2 ms`, `p95 <= 50 ms`, первый редактируемый кадр `<= 2 s`), `100k` строк / `10 MiB` без потери ввода; все чанки Vite `< 500 kB`, `0` предупреждений.
4. **Безопасность и зависимости:** `0` новых Cargo/npm зависимостей, чистый LF `Cargo.lock`, `-no-shell-escape` / `--disable-installer`, `0` `eval`/`new Function`, обязательный `shiny239_qa.sh --mode full` (`FAILURES=0`), визуальный осмотр скриншотов и независимый `review-agent`.
