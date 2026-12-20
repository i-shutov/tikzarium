# Инсайт: Волна B2 (пакеты-компаньоны `tikz-dimline`, `siunitx`, `physics`, `mathtools`, Doctor UI и сплит `domain-extensions`)

Дата: **`2026-12-20`**
Ветка: `feat/v1.1.0-wave-b2-companion-packages-and-doctor` (база: `develop` @ `00d835a35b61c42f73f919c5e143efffa229b822`)
Релизные границы: `main` / тег `v1.0.1` (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`) не изменялись; все 4 активных манифеста остаются **`1.0.1`**.

---

## 1. Коммиты волны

1. **`5fafa3b`** (`5fafa3b873ad6e59a2cea4e00526022e4c813212`) — `feat(tikz): add Wave B2 companion packages (dimline/siunitx/physics/mathtools), Doctor UI, macro suppression & Vite chunk split`:
   - Выделен отдельный чанк **`domain-extensions`** в [vite.config.ts](../apps/tikzarium-studio-tauri/vite.config.ts) (`priority: 22`); `domain-ledgers` снизился с **`480.41 kB` → `318.61 kB`**.
   - Расширен `optional_course_pkgs` в `tz_doctor_environment` ([commands.rs](../apps/tikzarium-studio-tauri/src-tauri/src/commands.rs)): `siunitx.sty`, `tikz-dimline.sty`, `physics.sty`, `mathtools.sty` (без изменения `TexEnvironment`, `tikzarium-cli doctor`, `exit_code` и offline-политики).
   - Добавлена секция **`optional-packages-section`** в [ConnectionsAuditView.tsx](../apps/tikzarium-studio-tauri/src/components/ConnectionsAuditView.tsx) с честными read-only статусами и отдельными подсказками ручной установки для MiKTeX / TeX Live без автоустановки.
   - Расширен `TIKZ_EXTENSION_PACKAGES` (`12 → 16`) в [tikzExtensionsSuite.ts](../apps/tikzarium-studio-tauri/src/domain/tikzExtensionsSuite.ts): добавлены `tikz-dimline`, `siunitx`, `physics`, `mathtools` (по `2` пресета, `>= 3` `n1`-примитива, `hybrid`/`native-tex`/`canvas-n1`, `EXTENSION_BODY_SIGNATURES`), обновлены [StudioWorkshopsHubModal.tsx](../apps/tikzarium-studio-tauri/src/components/StudioWorkshopsHubModal.tsx) и [pdfManualAnchors.ts](../apps/tikzarium-studio-tauri/src/domain/pdfManualAnchors.ts).
   - Добавлен сбор авторских макросов преамбулы (`definedPreambleMacros`) и проверки `siunitx`, `physics`, `mathtools`, `tikz-dimline` в [tikzEngine.ts](../apps/tikzarium-studio-tauri/src/domain/tikzEngine.ts) (авторский `\providecommand{\ket}` в `qm_source_seminar-13_figures_pgfplots_sources_f02.tex` не вызывает ложных ошибок).
   - Добавлены русские hover/F1 карточки для `\ket`/`\bra`/`\braket`, `\dv`/`\pdv`, `\coloneqq`/`\DeclarePairedDelimiter` и поддержка `mathCmdHit` внутри `$...$` в [texHoverHelp.ts](../apps/tikzarium-studio-tauri/src/domain/texHoverHelp.ts).
   - В шаблоне `msu-scientific` ([documentTemplates.ts](../apps/tikzarium-studio-tauri/src/domain/documentTemplates.ts)) добавлен `\IfFontExistsTF{DejaVu Sans Mono}{\setmonofont{DejaVu Sans Mono}}{}`.
   - Обновлены [COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md](../docs/COURSES_TIKZ_PACKAGES_AND_EXTENSIONS_RU.md) и [2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md).
2. **`51f5d1d`** (`51f5d1d1eba758c1e1d70d08ab1032a4a0b6d674`) — `fix(tikz): address Wave B2 review findings (cmdSpan math hover, siunitx anchors, physics/siunitx \qty clash, Doctor shell commands, \\def guard)`:
   - Исправлены все **`4 P2 + 4 P3`** находки независимого ревью и добавлены регрессионные тесты.

---

## 2. Независимое ревью (`review-agent`)

- **Субагент:** `Wave B2 Companion Packages Diff Reviewer` (`research`, `Model: "inherit"`, фактически `gemini-helium-high`, `conversationId: 5cfbadb3-081c-4251-8042-ff332c8a2aa2`).
- **Устранённые находки (`4 P2 + 4 P3`, `0 P0/P1`):**
  1. **`[P2]` `texHoverHelp.ts`**: `hitSpan.start/end` заменены на `cmdSpan.start/end` на 46 строках после строки 622, чтобы команды внутри `$...$` (в т.ч. `\qty`, `\unit`, `\num`, `\text`) подсвечивали именно токен и извлекали свои аргументы.
  2. **`[P2]` `pdfManualAnchors.ts`**: из `ext.circuitikz.bipoles.matchedTokens` удалены перехватывавшие поиск `'siunitx'`, `'\\qty'`, `'\\unit'`, `'\\SI'` (теперь все 5 токенов ведут на `docId === 'siunitx'`).
  3. **`[P2]` `pdfManualAnchors.ts`**: убраны фейковые non-hex значения `sha256Short` (заменены на `'UNKNOWN'`), исправлено имя файла `tikz-dimline-doc.pdf`, для `siunitx` версия честно отмечена `'UNKNOWN'`.
  4. **`[P2]` `tikzEngine.ts` + `tikzExtensionsSuite.ts`**: устранена коллизия `\qty` при одновременно подключённом `physics` (подавляется ложное требование `siunitx` в диагностике и `detectActiveExtensionsInSource`, но сохраняется для `\SI`/`\unit`/`\num`); конфликт отмечен в `physics.xelatexNoteRu`.
  5. **`[P3]` `ConnectionsAuditView.tsx`**: единая строка с `&&` и `#`-комментарием заменена на отдельные shell-безопасные команды `miktex packages install <pkgs>` (без устаревшего `mpm --install`) и `tlmgr install <pkgs>` с отдельными кнопками копирования и allowlist `/^[a-z0-9-]+$/i`.
  6. **`[P3]` `texHoverHelp.ts`**: новые hover-карточки `physics` и `mathtools` обёрнуты в `withAnchorMeta(..., 'ext.physics.dirac' | 'ext.mathtools.amsmath')`.
  7. **`[P3]` `tikzEngine.ts`**: добавлена проверка `isEscapedByBackslash` для `\\def` (чтобы перенос строки `\\def \ket` не подавлял диагностику) и добавлены `\edef`/`\gdef`/`\xdef`/`\NewDocumentCommand`.
  8. **`[P3]` `tikzExtensionsSuite.ts` + `ConnectionsAuditView.tsx`**: обновлён JSDoc `12 → 16`, а для `optionalPackages` добавлен явный статус `UNVERIFIED` / `{pkg.status}`.

---

## 3. Локальные проверки (Windows)

- `npm test`: **`157/157 pass, 0 fail`** (`5.02s`, включая `coursesCorpus.test.ts` `20/20`, `pdfManualAnchors.test.ts`, `tikzExtensionsSuite.test.ts` `16` студий, тесты `Wave B2` и регрессии ревью).
- `npm run lint` (`tsc --noEmit`): **`0` ошибок**.
- `npm run build` (`vite build`): **`911ms`, `0` предупреждений**:
  - `studio-modals-jq5oXES4.js`: `383.68 kB` (gzip `83.23 kB`)
  - `domain-ledgers-BG9VBf3y.js`: **`318.61 kB`** (gzip `91.22 kB`, было `480.41 kB`)
  - `vendor-react-BIuw6VVY.js`: `218.74 kB` (gzip `68.27 kB`)
  - `studio-canvas-B_UYl7pK.js`: `212.75 kB` (gzip `59.36 kB`)
  - `domain-extensions-BzLGUI5b.js`: **`173.77 kB`** (gzip `46.69 kB`)
  - `index-VqTwL1vW.js`: `159.33 kB` (gzip `42.86 kB`)
- **XeLaTeX smoke-компиляция шаблона `msu-scientific`** (локальный MiKTeX, `--disable-installer -interaction=nonstopmode -halt-on-error -no-shell-escape`): **`PASS`** (`pdf_bytes=9180`).

---

## 4. `shiny239` QA на точном SHA `51f5d1d1eba758c1e1d70d08ab1032a4a0b6d674`

*(Linux/Xvfb — регрессионный контур, НЕ нативная квалификация Windows 11/10.)*

- `JOB_ID`: **`tikzarium-v110-waveb2-51f5d1d-20261220`**
- `SOURCE_SHA`: **`51f5d1d1eba758c1e1d70d08ab1032a4a0b6d674`**
- `TAURI_BIN`: `/ext/ruser/sandbox/cache/cargo-target/tikzarium/debug/tikzarium-studio-tauri`
- `TAURI_BIN` SHA-256: **`224f641ed2cbd88b94bcc73feae409b00ffd3fafbd73dd11c0ebe27d8fc0b2cc`**
- `shiny239_qa.sh`: **`17/17 = 0, FAILURES=0`** (`rustc 1.100.1`, `node v22.23.5`, `TeX Live 2023/Debian`)
  - `frontend_test`: **`157/157 pass`**
  - `rust_shared_test`: `0 failed` (`tikzarium-core` `90 passed; 0 failed; 1 ignored`)
  - `tauri_rust_test`: `37 passed; 0 failed` + `4 passed; 0 failed`
- Дополнительные гейты:
  - `cargo check --locked -p tikzarium-app`: exit `0`
  - `scripts/package_tauri_windows_portable.py --self-test`: `SELF_TEST_PASS` (exit `0`)
  - `scripts/qa_ux_f01_f14_audit.py`: `14/14, 0 failed` (exit `0`)
  - `scripts/tests/test_qa_cargo_lock.py`: `8/8 OK` (exit `0`)
  - `scripts/tools/test_qa_windows_token.py`: `7/7 OK` (exit `0`)
  - `scripts/qa_courses_tikz_corpus.py --jobs 6`: **`20/20 PASS`** (`7.58s`, fail-closed `pdffonts`)
- Временный каталог `/ext/temp/tikzarium-v110-waveb2-20261220` удалён (`CLEANUP_DONE=1`); артефакты сохранены в `/ext/ruser/sandbox/artifacts/tikzarium-v110-waveb2-51f5d1d-20261220`.

---

## 5. Следующий исполняемый шаг (Волна B3)

- Провести реальную XeLaTeX smoke-компиляцию 8 новых пресетов `tikz-dimline`/`siunitx`/`physics`/`mathtools` (проверить `siunitx` v3 `\qty{532 \pm 0.3}` компактный vs `uncertainty-mode=separate`).
- Индексировать реальные `totalPages`/`page`/`namedDest`/`sha256Short` для 4 новых мануалов в `pdfManualAnchors.ts` при наличии build-time скрипта.
- Выполнить **Волну B3** по [плану разработки](../plans/2026-12-20_V1_1_0_LATEX_TIKZ_FIRST_DEVELOPMENT_PLAN_RU.md): углубление многострочного `ME-L3` парсинга (`scientific_scan` + `packageCanvasSemantics.ts`) и панель `.csv`/`.dat` зависимостей открытого рисунка с отображением SHA-256 и статуса свежести (`stale`).
