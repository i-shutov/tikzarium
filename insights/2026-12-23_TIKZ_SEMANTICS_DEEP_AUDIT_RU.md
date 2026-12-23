# Глубинный аудит семантики TikZ в TikZarium Studio (`2026-12-23`)

Сводка трёх независимых read-only исследований кодовой базы (`dbbb2dff`), таксономии PGF/TikZ 3.1.10–3.1.12 по корпусам (`41b1fc2f`) и подсистемы авторитетной геометрии движка (`10d1236d`) перед стартом программы **`TS-0…TS-8`**.

## 1. Четыре изолированных мира TikZ (причина фрагментации)

1. **`% tikzarium:n1:<hex>` (`OwnedPrimitive`, `tikzEngine.ts:9,900-980`):** читает дублирующий JSON из hex-комментария, игнорируя реальный TeX-код строки (split-brain при ручной правке), занимает до `68.6%` длины строки, ограничен 6 примитивами и затирает строку целиком при патче.
2. **Однострочные regex (`RecognizedPackageObject`, `packageCanvasSemantics.ts:334-353,1923-3425`):** ломается на многострочных командах и inline-узлах `node[above]{...}`, исключён из marquee/smart-snap/`relative_of`, использует `source.split('')` в `maskCommentsPreservingOffsets` (`L1205`).
3. **Лексический сканер Rust CP09 (`scientific_scan.rs:189-243,1581-1658`):** все 9 базовых видов TikZ (`Draw..ForeachOpaque`) возвращают `properties: []` и `EditRefusal::Opaque`; `NativePlot` жёстко залочен на строку `(\x,{exp(-\x*\x)});` (`SV-040`); `\begin{scope}` помечается opaque; `primitive_edit.rs` не подключён к IPC.
4. **Односторонние генераторы (`tikzExtensionsSuite.ts:34,2513-2604`) и запекание CAD:** режимы `canvas-n1` (фейковые палочки) и `hybrid` (двойная графика в PDF), запекание дуг/эллипсов/сплайнов/графиков в числовые `n1`-полигоны.
5. **Рассинхрон PDF-подложки (`tex_underlay.rs:494-495,718-719`, `CanvasStage.tsx:3379-3391`):** `hitboxes` всегда пуст, `page_width_pt`/`page_height_pt` копируются из запроса вместо `/CropBox` (хотя `inspect_pdf_page_geometry` уже есть в `asymptote.rs:368`), а PNG растягивается с `preserveAspectRatio="none"`.

## 2. Покрытие корпусов и слепые пятна PGF/TikZ 3.1.10–3.1.12

- **`SCI142` R4:** `142` файла (`100 AK + 42 SR`), `103` требования `SC-*` (`38/142` содержат сырые TeX-макросы).
- **`AI88`:** `88` сценариев (`85 XeLaTeX + 3 LuaLaTeX`: `#65`, `#68`, `#86`), `35` пакетов, `23` библиотеки, `13` skill-контрактов.
- **`courses-tikz` МГУ:** `999` вхождений → `573` уникальных рисунка → `20` минимальных образцов (`73/73` выразительных средств; топ библиотек: `arrows.meta` = `428`, `calc` = `299`, `positioning` = `78`, `patterns` = `65`, `shapes.geometric` = `58`, `quotes` = `55`, `intersections` = `47`, `angles` = `46`).
- **Слепые пятна (`0` фикстур в корпусах, обязаны быть в `TS-0…TS-5`):** `barycentric cs:`, `tangent cs:`, `node cs:`, `[turn]`, `(θ:rx and ry)`, `xslant/yslant/cm/reset cm`, `transform canvas`, `calc` `!len!angle:`, `parabola`, `svg "..."`, `double`, `shapes.multipart`, `shapes.symbols`, `trees`, `through`, `on grid`, `fadings`, `shadows`, `spy`, `blend mode`, `math` (`\tikzmath{...}`), `decorations.text`, `turtle`, `\pgfmathtruncatemacro`.
- **Дрейф манифестов:** `11` TOML в `crates/tikzarium-extensions/src/lib.rs` против `19` в `catalog.ts` и `21` в `Doctor` (отсутствуют `tikz-dimline.toml` по `SC-PKG-004`, `tkz-euclide.toml`, `forest.toml`, `tikz-3dplot.toml`, `tikz-optics.toml`, `stanli.toml`, `quantikz.toml`); `pgf-umlcd`/`pgf-umlsd` не в `EXTENSION_MANIFESTS`; `AI88-PKG-02/24/27` в `requirementsLedger.ts` помечены `'proposal'` несмотря на `'implemented'` кейсы.

## 3. Решение

Принят и утверждён владельцем мастер-план [2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md](../plans/2026-12-23_TIKZ_FULL_SEMANTICS_MASTER_PLAN_RU.md) и нормативное ТЗ [TIKZ_FULL_SEMANTICS_SPEC_RU.md](../docs/TIKZ_FULL_SEMANTICS_SPEC_RU.md) (`TS-0` → `TS-8`, `ТЗ v3.2`).
