# TikZarium Studio (`v1.0.0` Tauri) — прогон exact-SHA portable-сборки на `win11-cloud` и Win10 (`M4`)

**Дата:** `2026-12-09`  
**Ветка разработки:** `develop` (`main` сохранена на базовом `7397e681b03fe90fbe605f8118bbdeff8a55ac40` до релиза)  
**Проверенный portable-артефакт:** `0c8d9864d5230a17def6e0224665837f251d2416` (заменил `27542349` после фиксов `W3-01`–`W3-03` + `Ctrl+F` + `rustfmt`; зелёные CI `48304877478` / `48304877615` / `48304877431` и локальный portable build на `win11-cloud`)  
**Вердикт `v1.0.0`:** **`NO-GO`** (по решению владельца от `2026-12-09` целевыми настольными воротами `v1.0.0` назначена **Windows 11 Pro x64 (`build 22631`)**, физический `W3` на Windows 10 перенесён в пост-`v1.0.0` бэклог, а `125%/200%` DPI в RDP временно отложен владельцем [`RDP_DPI_DEFERRED_BY_OWNER`]; на **`0c8d9864`** пройдены `Preflight`, `AuditPortable`, `W4DeployRollback`, `XeLaTeX` CLI + `LuaLaTeX`, все фиксы `W3-01`–`W3-03` + `Ctrl+F` и реальный **Microsoft Japanese IME** на `96 DPI`, см. прогон №2).

---

## 1. Зелёный статус Node 24 GitHub Actions на `develop` (`3519ff4eca657eb19c40833545fdfa607b780808`)

- Все **25/25** файлов `.github/workflows/*.yml` переведены на проверенные commit-SHA версии GitHub Actions c runtime `node24` (`actions/checkout`, `actions/cache/restore`, `actions/cache/save`, `actions/upload-artifact`, `actions/download-artifact`, `actions/setup-python`).
- Автоматические прогоны на `develop`:
  - `Tauri primary` (`48254017347`): `frontend` = `success`, `windows-portable` = `success`, `native-linux` = `success` (`0` предупреждений `Node.js 20 is deprecated`).
  - `TikZarium CI` (`48254017356`): `macos-15` = `success`, `Linux` = `success`, `windows-2022` = `success` (`0` предупреждений `Node.js 20 is deprecated`).

---

## 2. Целевая станция Windows 11 Pro x64 (`win11-cloud` / `VM-326272`, `build 22631`) — `Preflight`, `AuditPortable`, `W4DeployRollback`, `CLI` и подготовка `W3`

**Область свидетельства:** **PRIMARY_V1_0_DESKTOP_GATE (`2026-12-09`)** — по решению владельца от `2026-12-09` именно `Windows 11 Pro x64` (`build 22631`) является обязательным настольным gate перед `v1.0.0 GO`.  
Окружение: `Майкрософт Windows 11 Pro` (`23H2`, `build 22631`), elevated `Admin`, `WebView2 158.0.4370.61`, `rustc 1.100.0`, `Node v24.22.3`, `MiKTeX-XeTeX 4.16 (MiKTeX 25.12)`, `LuaHBTeX 1.24.0`, `poppler`. В изолированном каталоге `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-27542349\` (без изменения реестра, PATH, MiKTeX и FlowBridge) получены:
1. **`Preflight` (обновлённый скрипт `Invoke-TikZarium-Tauri-M4-Gate.ps1`):** **`PASS_M4_PREFLIGHT`** — `os_caption="Майкрософт Windows 11 Pro"`, `win11_pro_x64_supported=true`, `windows_desktop_x64_supported=true`, `webview2.present=true` (`158.0.4370.61`), `xelatex`/`lualatex`/`pdftoppm`/`pdftotext`/`pdffonts` и `tikz`/`pgfplots`/`fontspec`/`booktabs` найдены; оба контрольных компил-чека `windows-cyrillic` (UTF-8 + `"Точка"` + `"Кириллица"` + embedded fonts) и `surface-gaussian` = **`PASS`**.
2. **`AuditPortable`:** `PASS` для `89c69d2d...` (`tikzarium-studio-tauri.exe`, subsystem `2`) / `1b758db0...` (`tikzarium-cli.exe`, subsystem `3`) и 6 файлов архива, `webview_install_mode: "skip"`.
3. **`W4DeployRollback`:** **`PASS_W4_DEPLOY_ROLLBACK`** (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`, в `stderr` зафиксировано реальное предупреждение о повышенных правах Administrator по `AGENTS.md #9`).
4. **Реальный `tikzarium-cli.exe` (`PASS_WIN11_CLI_DOCTOR_AND_BUILD_SUPPLEMENTARY`):**
   - `doctor`: `exit_code=0`, `MiKTeX 25.12`, `--disable-installer`, read-only `findtexmf`.
   - `build windows-cyrillic.tex`: `exit_code=0` (`16 447` байт за `2.22s`, SHA-256 `324d7c8df6ee03ec170ef3ce327b82c42884f6754cd66c036d0e0818ae714bca`), `1` страница, `1` встроенный шрифт с ToUnicode (`font_bad_rows=0`), `pdftotext` подтвердил валидный UTF-8 и токены `"Точка"`, `"кириллица"`.
   - `build surface-gaussian.tex`: `exit_code=0` (`13 484` байт за `2.22s`, SHA-256 `38d7db99e0b1974ec6feb0e84f07c642a7705f42dfe6af066600baa1bce575b8`), `1` страница, `3` встроенных шрифта с ToUnicode (`font_bad_rows=0`).
5. **`W3 PrepareWorkspace`:** **`PASS_W3_WORKSPACE_PREPARED`** (`C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-27542349\w3-rdp`, `system_dpi=96`, выложено задание тестировщику `ЗАДАНИЕ_ТЕСТИРОВЩИКУ_WIN11_RU.md`).
6. **Интерактивный прогон №1 `W3` на `VM-326272` (`TikZarium-W3-Win11-1.0.0-rc.1-27542349.zip`, SHA-256 `aafa1c2e7402...`, `2026-12-09 11:19 UTC`, оператор `Codex (OpenAI)`):** **`INCOMPLETE_W3_EVIDENCE` (`FAIL` / блокеры)**:
   - **Пройдено (`96 DPI`):** запуск/4 темы (`Light`/`Paper`/`Dark`/`Midnight`), `evidence/dpi-96.png` (`2202×832`), сквозной маршрут `Open → Edit → Undo → Redo → Save → Build → Stale Guard → Export → Reopen` (`evidence/saved-source.tex`, `evidence/exported.pdf` `16 140` Б с `Arial emb=yes, uni=yes` и кириллицей), 6 прямых инструментов (`line`/`arrow`/`rectangle`/`circle`/`node`/`cubic`), `CP09`, `F1` (`evidence/tools-and-f1.png`), `Ctrl+K`, `Shift+F1`, 3D PGFPlots `surface-gaussian.tex`.
   - **Найденные дефекты приложения (исправлены и покрыты тестами на `develop` сразу после прогона):**
     - `W3-01` (Major): ошибки компилятора не попадали в список «Диагностика TeX / PGF» и счётчик `Сбой(N)` (`App.tsx` + `nativeBuildGate.ts` + `InspectorAndHelpPane.tsx`).
     - `W3-02` (Minor): мигание окна Windows Terminal при сборке/рендере из-за отсутствия `CREATE_NO_WINDOW` (`0x0800_0000`) в `build.rs`, `preview.rs`, `commands.rs`.
     - `W3-03` (Minor): захардкоженная подпись `XeLaTeX` в заголовке `Предпросмотр PDF (...)` (`CanvasStage.tsx`) и в `BuildError::TeXFailure` (`build.rs`) при выбранном `LuaLaTeX`.
     - UX-замечание: `Ctrl+F` на вкладке «Шапка» не переключал редактор на «Весь `.tex`» (`TexSourceEditor.tsx`).
   - **Внешние/стендовые блокеры прогона №1:**
     - Внутри RDP-сеанса `125%`/`200%` заблокированы стандартными параметрами дисплея Windows (`Параметры → Дисплей`) — нужен клиентский RDP `desktopscalefactor:i:125` / `200` или консоль гипервизора.
     - Раскладка `US-International` не формирует окно композиции `IME` — нужен **Microsoft Japanese IME** или **Microsoft Pinyin**.
     - `LuaLaTeX` на `win11-cloud` действительно запускался (подмены не было), но в MiKTeX 25.12 отсутствовал пакет `lua-uni-algos` (`module 'lua-uni-data' not found`) для сборки `lualatex.fmt`.
   - **Повторный `W3` на новой portable-сборке `0c8d9864` с фиксами `W3-01`–`W3-03` и настроенным `LuaLaTeX`:** **`PENDING`**. **`v1.0.0` остаётся `NO-GO`.**
7. **Закрытие фиксов, установка пререквизитов `LuaLaTeX` и сборка `0c8d9864` на `win11-cloud` (`2026-12-09 12:54 UTC`):**
   - **GitHub Actions CI на `0c8d9864d5230a17def6e0224665837f251d2416` (`develop`):** все 3 workflow **`success`** — `Tauri primary` (`48304877478`), `TikZarium CI` (`48304877615`), `Scientific-142` (`48304877431`).
   - **Пререквизиты MiKTeX 25.12 для `LuaLaTeX` (зафиксировано в [WINDOWS_PREREQUISITES_RU.md](../docs/WINDOWS_PREREQUISITES_RU.md)):** доустановлены `lua-uni-algos`, `luatexbase`, `ctablestack` (при уже установленных `luaotfload`, `lualibs`), выполнен `initexmf --update-fndb` и пересобран `miktex formats build lualatex --engine luahbtex`.
   - **Нативная сборка и тесты exact SHA `0c8d9864` на `win11-cloud` (`1.100.1-x86_64-pc-windows-msvc`):**
     - `cargo test --locked -p tikzarium-core`: **`73 passed; 0 failed; 1 ignored`**;
     - release portable ZIP: SHA-256 `50f58e8a57c687976fea0a696ae1fe78bd31197a23478e4147df3095587ad1be` (`tikzarium-studio-tauri.exe` `bc4ece45d980...`, `tikzarium-cli.exe` `d4288a7b8cad...`);
     - `M4 Preflight`: **`PASS_M4_PREFLIGHT`** (`Win 11 Pro 23H2 build 22631`, `WebView2 158.0.4370.61`, `windows-cyrillic` + `surface-gaussian` = `PASS`);
     - `AuditPortable`: **`PASS`** (`members_verified=6`, `webview_install_mode: "skip"`);
     - `W4DeployRollback`: **`PASS_W4_DEPLOY_ROLLBACK`** (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`);
     - `tikzarium-cli build` (`XeLaTeX`) + прямой офлайн-`lualatex.exe --disable-installer -no-shell-escape`: оба движка успешно собрали `windows-cyrillic.tex` (`16 450` Б / `22 416` Б, шрифт `Arial` встроен с `ToUnicode`, `pdftotext` подтвердил `Точка` и `Кириллица`) и `surface-gaussian.tex` (`13 480` Б / `35 159` Б);
     - `W3 PrepareWorkspace`: **`PASS_W3_WORKSPACE_PREPARED`** в `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-0c8d9864\w3-rdp`.
8. **Интерактивный прогон №2 `W3` на `0c8d9864` (`TikZarium-W3-Win11-0c8d9864-results.zip`, SHA-256 `b05b3542d159...`, `2026-12-09 14:26 UTC`, оператор `Codex`):** **`INCOMPLETE_W3_EVIDENCE`** (6 из 8 обязательных файлов `W3_MANIFEST.sha256` пройдены на `96 DPI`; отсутствуют только `dpi-120.png` и `dpi-192.png`):
   - **Все фиксы прогона №1 подтверждены живым GUI:**
     - `W3-01` (`w3-01-xelatex-line-7.png`): ошибка компилятора на строке 7 показала **`Сбой(2)`**, в «Диагностика TeX / PGF (2)» появились карточки `TEX-WARN` + `XELATEX-ERR`, кнопка **`К строке 7`** перенесла редактор со строки 3 на 7, `Undo` + пересборка вернули `ОК`.
     - `W3-02` (`w3-02-xelatex-3d.png`): при сборке `XeLaTeX` и `LuaLaTeX` не появлялись окна Windows Terminal / `cmd` / MiKTeX.
     - `W3-03` (`w3-03-lualatex-3d.png`, `w3-03-lualatex-error.png`): селектор `LuaLaTeX` сразу обновляет заголовок превью на `Предпросмотр PDF (LuaLaTeX)`, живая 3D-сборка `surface-gaussian.tex` через `LuaLaTeX` прошла успешно, ошибки указывают `LuaLaTeX`.
     - `Ctrl+F` с вкладки «Шапка» (`w3-ctrl-f.png`): автоматически переключил на `Весь .tex` и открыл поиск.
   - **Реальный Microsoft Japanese IME (`PASS`, `ime_composition_confirmed=true`):** после установки базового ввода и японских шрифтов в строке 9 `windows-cyrillic.tex` подтверждена активная композиция `かんじ` + окно кандидатов (`ime-composition.png`), однократная фиксация `Enter` в `感じ` рядом с кириллицей `Точка` (`ime-commit.png`) и откат одним `Ctrl+Z` (`ime-undo.png`).
   - **Сквозной маршрут + 6 инструментов + F1 + PDF (`PASS`):** `dpi-96.png` (`1442×880`, 4 темы проверены), `tools-and-f1.png` (`1442×880`, все 6 инструментов + `arrows.meta` + `F1`), `saved-source.tex` (`400` Б, UTF-8 + 12 LF), `exported.pdf` (`17 466` Б, `1` стр., `Arial emb=yes, uni=yes`, `Точка W3` + `Кириллица`).
   - **Новые мелкие наблюдения (включая UX для AI Studio):**
     - `W3-04` (Minor, `ConnectionsAuditView.tsx:141`, `observation-tex-environment.png`): кнопка подписана `Фактический хост (Linux)` при реальном хосте `windows (x86_64)` и выводит `Проверено: Invalid Date`.
     - **UX/вёрстка на `1442×880`:** 4 яруса верхних панелей + технические вкладки (`API & GitHub`, `Tauri v2`) в основном меню; панель поиска/замены сжата до обрезки кнопки (`За...`); край `\` в первой колонке редактора слегка подрезан у нумерации строк.
   - **Статус DPI `125%/200%` (`RDP_DPI_DEFERRED_BY_OWNER`):** даже после переподключения в RDP сеанс №3 с `desktopscalefactor:i:125` `user32.GetDpiForSystem` оставался `96 DPI` (`blocker-rdp-display.png`). По указанию владельца от `2026-12-09` проверка `125%/200%` через RDP временно отложена (`v1.0.0` остаётся **`NO-GO`**, подготовлен комплект для AI Studio UX-ревью: [AI_STUDIO_UX_ROAST_KIT_RU.md](../docs/AI_STUDIO_UX_ROAST_KIT_RU.md) и [WIN11_UI_ROAST_SCREENSHOT_BRIEF_RU.md](../docs/WIN11_UI_ROAST_SCREENSHOT_BRIEF_RU.md)).

---

## 3. Ранее выполненная проверка на Windows 10 Pro x64 (`build 19045`, перенесена в пост-`v1.0.0` бэклог)

**Статус в релизе:** по решению владельца от `2026-12-09` финальный интерактивный прогон `W3` на Windows 10 перенесён в **пост-релизный бэклог**; полученные ранее результаты сохранены как валидные свидетельства:  
На локальной станции `Windows 10 Pro 22H2 (build 19045)` x64 (`WebView2 158.0.4370.61`, `MiKTeX-XeTeX 4.18 (MiKTeX 26.5)`) по архиву `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip` (SHA-256 `d21b0ca80baa9a0dd2d0b6e7b783602ee90f5851874cf3eb1948ee3b5966fd14`) пройдены:
- **`AuditPortable` (`W0/W1`):** `PASS` (`89c69d2d...` / `1b758db0...`, `members_verified=6`, `webview_install_mode: "skip"`, `tex_or_fonts_bundled: false`).
- **`W4DeployRollback` (`W4`):** **`PASS_W4_DEPLOY_ROLLBACK`** — развёртывание в каталог с пробелом и кириллицей (`Тест с пробелом`), `manifest_entries_verified=5`, `tikzarium-cli.exe doctor` с `MiKTeX-XeTeX 4.18` (`exit_code=0`), `rollback_clean_removal=true`.
- **`W3 PrepareWorkspace`:** **`PASS_W3_WORKSPACE_PREPARED`** в `C:\Users\Ilya\Documents\TikZarium-QA\W3-Tauri-27542349` (интерактивный `W3` ожидает в пост-`v1.0.0` очереди).

---

## 4. Единственный следующий шаг перед `v1.0.0 GO`

1. Снять 12 недостающих скриншотов UI по заданию [WIN11_UI_ROAST_SCREENSHOT_BRIEF_RU.md](../docs/WIN11_UI_ROAST_SCREENSHOT_BRIEF_RU.md) и провести тотальный аудит эргономики в AI Studio через [AI_STUDIO_UX_ROAST_KIT_RU.md](../docs/AI_STUDIO_UX_ROAST_KIT_RU.md) (плюс закрыть найденный минор `W3-04` в `ConnectionsAuditView.tsx`).
2. Для снятия **`v1.0.0 NO-GO`** (после UI-полировки и когда появится локальная/консольная сессия без ограничения RDP) дозакрыть `120` и `192 DPI` + финальный `CollectEvidence` (`PASS_W3_EVIDENCE_COLLECTED`), затем поднять версию до `1.0.0`, смержить `develop → main` и выпустить тег `v1.0.0`.

---

## 5. Нативная сборка и автоматический gate Windows 11 после UX-модернизации P0+P1 (`57442a67`, `2026-12-10`)

После фиксации отчёта UX-аудита ([2026-12-10_UX_AUDIT_ROAST_1_0_0_RC1_RU.md](2026-12-10_UX_AUDIT_ROAST_1_0_0_RC1_RU.md)) и реализации плана модернизации P0+P1 ([2026-12-10_UX_MODERNIZATION_P0_P1_PLAN_RU.md](../plans/2026-12-10_UX_MODERNIZATION_P0_P1_PLAN_RU.md)) в коммите **`57442a670dca4838ffe44e1e0a471cdd2f6072d7`** (`develop`) пройдены:

- **GitHub Actions CI (`57442a67`):** `Tauri primary` ([`48501355014`](https://github.com/i-shutov/tikzarium/actions/runs/48501355014)) = `success` (`frontend`, `native-linux`, `windows-portable`), `TikZarium CI` ([`48501354939`](https://github.com/i-shutov/tikzarium/actions/runs/48501354939)) = `success` (`XeLaTeX real fixtures / Linux`, `windows-2022`, `macos-15`).
- **`shiny239` (Linux):** `npm test` (`119/119`), `tsc --noEmit` + `vite build` (`851 ms`, макс. чанк `461.00 kB`), `cargo fmt --all -- --check` + `src-tauri`, `cargo clippy -- -D warnings`, `cargo test -p tikzarium-core` (`107` passed, `1` ignored), `cargo test` для `src-tauri` (`23/23` unit + `4/4` E2E), `qa_ux_f01_f14_audit.py` (`14/14` PASS).
- **Нативная сборка и QA на `win11-cloud` (`VM-326272`, Windows 11 Pro 23H2 `build 22631`, `2026-12-10 08:52 UTC`):**
  - **Фронтенд и Rust-тесты на Windows:** `npm run lint` + `vite build` (`923 ms`), `cargo test --locked -p tikzarium-core` (`73 passed; 0 failed; 1 ignored`), `cargo test --locked --manifest-path apps\tikzarium-studio-tauri\src-tauri\Cargo.toml --lib` (`23 passed; 0 failed`).
  - **Portable-артефакт и SHA-256 (`1.0.0-rc.1`, lockfiles без изменений):**
    - `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip`: `c04ae2bb2a433b98b312b3bee4c344282c30485d94316cbeef14f6a08c0b9658`
    - `tikzarium-studio-tauri.exe`: `5030697a621ae6b5f83e4f360db99c548aeb3822dfaf39e92205f445fd3abd23`
    - `tikzarium-cli.exe`: `b4585c51d7b005287b50ec068e106916920f5cdd003905c717f5e79906066440`
    - `manifest_sha256`: `7f1e3669f27d4ebb8bd60f235db6b3b5dd48a1358c9873f19aa5a3b7360618c7`
  - **Автоматические gate-проверки на `Win11-Tauri-57442a67`:**
    - `Preflight`: **`PASS_M4_PREFLIGHT`** (`WebView2 158.0.4370.61`, `MiKTeX-XeTeX 4.16`, `LuaHBTeX 1.24.0`, оба контрольных рендера `PASS`).
    - `AuditPortable`: **`PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10`** (`members_verified=6`, `webview_install_mode: "skip"`, `tex_or_fonts_bundled=false`).
    - `W4DeployRollback`: **`PASS_W4_DEPLOY_ROLLBACK`** (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`).
    - `CLI + LuaLaTeX build`: **`PASS_WIN11_CLI_AND_LUALATEX_BUILD`** (`windows-cyrillic.tex`: XeLaTeX `16 449` Б / LuaLaTeX `22 416` Б, встроенный `Arial` и UTF-8 кириллица; `surface-gaussian.tex`: XeLaTeX `13 479` Б / LuaLaTeX `35 159` Б).
    - `W3 PrepareWorkspace`: **`PASS_W3_WORKSPACE_PREPARED`** в `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-57442a67\w3-rdp\`.
- **Статус перед `v1.0.0 GO`:** автоматический контур Win11 (`W0/W1/W4/CLI/LuaLaTeX`) для `57442a67` полностью закрыт; ожидает контрольный интерактивный прогон `W3` (проверка UX P0+P1, `W3-04` и масштабов `120`/`192 DPI` вне ограничения RDP) по обновлённому заданию [WIN11_W3_TESTER_BRIEF_RU.md](../docs/WIN11_W3_TESTER_BRIEF_RU.md). **`v1.0.0` остаётся `NO-GO`.**

---

## 6. Контрольный прогон `W3` на `57442a67` (`NO-GO`) и фикс-кандидат `e65a68a2` (`2026-12-10`)

1. **Итог интерактивного прогона `W3` на `57442a67` (`TikZarium-W3-Win11-57442a67-NO-GO.zip`, SHA-256 `d6935a6983a1215c6a98c89e0cec2e99f4f7f3f97acc2a80dd98a456cd3c3a0e`, `2026-12-10 09:04 UTC`, оператор `Codex`):** **`INCOMPLETE_W3_EVIDENCE` (`NO-GO`, `exit_code=1`)**:
   - На `96 DPI` подтверждены запуск GUI, открытие кириллического исходника `windows-cyrillic.tex`, сборка `XeLaTeX`, актуальное превью PDF с кириллицей, отмена правок и совпадение SHA-256 фикстуры (`dpi-96.png`: `2202×833`, SHA-256 `f82530845481fdbac1354f0447cbb65e21884db905f5eedea60b64e9ca9d4e60`; `w3-operator-checklist.json`: SHA-256 `b53f3ed0c5aeb196c16479a925334f4a03178f2a0c7ff67eb3e9ea9da29f2e6d`).
   - **Средовые блокеры RDP-сеанса:** недоступность системного масштаба `120`/`192 DPI` (`BLOCKED_BY_RDP_SCALING`, `blocker-rdp-display.png`), а также неподтверждённая активная композиция японского IME в текущем сеансе (переключение `Alt+Shift` / `Alt+grave` вводило обычные `k` и `л`). Из-за остановки на блокерах и ошибки коллектора Блок D (сквозной маршрут, 6 инструментов, `saved-source.tex`, `exported.pdf`, `tools-and-f1.png`, `W3-01`–`W3-04`, UX P0+P1, `LuaLaTeX` в GUI) остался незавершённым.
   - **Обнаруженный дефект коллектора `Invoke-TikZarium-Tauri-W3-Interactive.ps1`:** функция `Invoke-W3PdfAudit` (`-Failures`) в Windows PowerShell 5.1 не имела `[AllowEmptyCollection()]`, из-за чего при передаче пустого списка `List[string]` падала с `ParameterArgumentValidationErrorEmptyCollectionNotAllowed` ещё до проверки `exported.pdf`.
   - **3 визуальных замечания на `dpi-96.png` (`2202×833`):**
     1. В горизонтальном режиме `Сплит` нижний статус-бар редактора дублировался над глобальным статус-баром окна и показывал `Объектов: 0` вместо `4`.
     2. Геометрия `(0,0) -- (4,0)` и `(1,0) circle[radius=0.3]` в `windows-cyrillic.tex` подрезалась по нижней границе холста `y = 0`.
     3. Вкладка `Объекты и слои (...)` и строка сводки `· В коде: 4` в правом доке обрезались с многоточием.
2. **Фиксы в коммите `e65a68a28b0d56cf556e649f0180879eb0c5fdaf` (`develop`) и верификация:**
   - **Исправления:** в `Invoke-TikZarium-Tauri-W3-Interactive.ps1` добавлен `[AllowEmptyCollection()]` для `-Failures`, убрано дублирование `missing_file:exported.pdf` и добавлена регрессионная проверка в `Invoke-W3SelfTest`; в `TexSourceEditor.tsx` + `App.tsx` убран дублирующий статус-бар при `compactDock` и передан реальный `totalObjectCount`; в `CanvasStage.tsx` добавлено авто-расширение `stageBounds` с шагом `0.5 см` по объектам на холсте; в `InspectorAndHelpPane.tsx` скорректирована сетка вкладок и перенос сводки.
   - **`shiny239` (Linux):** `npm test` (`119/119`), `tsc --noEmit`, `vite build` (`624 ms`, макс. чанк `461.00 kB`), `qa_ux_f01_f14_audit.py` (`14/14` PASS).
   - **GitHub Actions CI (`e65a68a2`):** `Tauri primary` ([`48514572572`](https://github.com/i-shutov/tikzarium/actions/runs/48514572572)) = `success`, `TikZarium CI` ([`48514572644`](https://github.com/i-shutov/tikzarium/actions/runs/48514572644)) = `success`.
   - **Нативная сборка и автоматические ворота на `win11-cloud` (`VM-326272`, Windows 11 Pro 23H2 `build 22631`, `2026-12-10 09:33–09:34 UTC`):**
     - **Тесты и сборка Windows (`lockfiles` не изменены):** `npm run lint` + `vite build` (`522 ms`), `cargo test --locked -p tikzarium-core` (`63 + 2 + 8 = 73 passed; 0 failed; 1 ignored`), `cargo test --locked src-tauri --lib` (`23 passed; 0 failed`).
     - **Portable-артефакт и SHA-256 (`1.0.0-rc.1`):**
       - `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip`: `500f134636766c675b695f10a224982f8aed1435c74a703cececdbfad4134cbd`
       - `tikzarium-studio-tauri.exe`: `8833a96150f41b7582f1edc1e840eef58a038e2447689d59d7031376570f51b8`
       - `tikzarium-cli.exe`: `dd698a351f1ed33cac943210fdee8bf7bfa4d688893203bb49d712dd3075c9e6`
       - `manifest_sha256`: `2f69467010b8662a7f31311db8a9407972d7b12429afa818761a5e53dec01c8a`
     - **Результаты гейтов в `Win11-Tauri-e65a68a2`:**
       - `W3 SelfTest` (PowerShell 5.1): **`PASS_W3_SELFTEST`** (`empty_dir_fail_closed.failure_count=9`, проверка пустого `List[string]` в `Invoke-W3PdfAudit` пройдена).
       - `Preflight`: **`PASS_M4_PREFLIGHT`** (`Win 11 Pro build 22631`, `WebView2 158.0.4370.61`, `MiKTeX-XeTeX 4.16`, `LuaHBTeX 1.24.0`, оба контрольных рендера `PASS`).
       - `AuditPortable`: **`PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10`** (`members_verified=6`, `webview_install_mode: "skip"`, `tex_or_fonts_bundled=false`).
       - `W4DeployRollback`: **`PASS_W4_DEPLOY_ROLLBACK`** (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`).
       - `CLI + LuaLaTeX build`: **`PASS_WIN11_CLI_AND_LUALATEX_BUILD`** (`windows-cyrillic.tex`: XeLaTeX `16 449` Б / `ed3368e499...` / `1543 ms`, LuaLaTeX `22 416` Б / `e1b84a727d...` / `1792 ms`, `has_arial=true`, `cyrillic_ok=true`; `surface-gaussian.tex`: XeLaTeX `13 482` Б / `c02c6a5509...` / `2243 ms`, LuaLaTeX `35 159` Б / `5a20489eeb...` / `1548 ms`).
       - `W3 PrepareWorkspace`: **`PASS_W3_WORKSPACE_PREPARED`** в `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-e65a68a2\w3-rdp\`.
     - Временный `build-src` удалён (`False`), свободно `11 946 782 720` Б (`~11.13 ГБ`).
- **Следующий шаг перед `v1.0.0 GO`:** повторный интерактивный прогон `W3` на стенде `Win11-Tauri-e65a68a2\w3-rdp\` по обновлённому заданию [WIN11_W3_TESTER_BRIEF_RU.md](../docs/WIN11_W3_TESTER_BRIEF_RU.md) (с обязательным полным прохождением Блока D при `96 DPI` даже при средовом ограничении RDP DPI/IME). **`v1.0.0` остаётся `NO-GO`.**

---

## 7. Повторный интерактивный прогон `W3` на `e65a68a2` (`NO-GO`) и фикс-кандидат `a878b3ac` (`2026-12-10`)

1. **Итог прогона `W3` на `e65a68a2` (`TikZarium-W3-Win11-e65a68a2-NO-GO.zip`, SHA-256 `8620561055935c3508c70ac19f08fcba97eaa2aa7041a996425e03af6367d197`, `12 602 536` Б, `2026-12-10 10:04 UTC`, оператор `Codex`):** **`INCOMPLETE_W3_EVIDENCE` (`NO-GO`, `exit_code=1`)**:
   - **Пройдено `6` из `8` обязательных файлов при `96 DPI` (с фиксацией исправления `CollectEvidence` на пустой коллекции `-Failures`):**
     - `dpi-96.png` (`2202×833`, `bf1308bd...`), `ime-composition.png` (`1442×880`, `db6d0fae...` — подтверждена активная композиция Microsoft Japanese IME Hiragana `か` и однократный `Ctrl+Z`), `tools-and-f1.png` (`1442×880`, `acf876e1...` — все 6 примитивов + `arrows.meta` + `F1`), `saved-source.tex` (`377` Б UTF-8 LF, `527114c3...`), `exported.pdf` (`18 004` Б, `1` стр., `Arial` встроен с `ToUnicode`, кириллица извлечена, `c3ecac20...`), `w3-operator-checklist.json` (`1 080` Б, `9c700f69...`).
     - Подтверждены `Block A` (4 темы), `Block D.1` (сквозной маршрут Open → Edit → Undo → Save → Build → F1 → Export → Reopen), `Block D.2` (PGFPlots 3D на `XeLaTeX` и `LuaLaTeX` без всплывающего окна консоли, `W3-01` на `XeLaTeX` `Ошибка (1)` → `К строке 7` с видимым `\`, `Ctrl+F`/`Ctrl+H`/`Ctrl+G`), `Block D.3` (1-строчный App Bar при `1280×720` и `1440×720`, карантин DevTools, `Ctrl+S` без автосборки, горизонтальный `Сплит`, калька, 2-колоночные Мастерские, защита экспорта актуального PDF).
   - **Средовые ограничения RDP-сеанса:** `120` и `192 DPI` недоступны (`BLOCKED_BY_RDP_SCALING`, `blocker-rdp-display.png`), а `1440×900` ограничен высотой виртуального RDP-дисплея `2202×880`.
   - **Выявленные дефекты приложения (исправлены далее в `a878b3ac`):**
     1. **`D.3.5` (`InspectorAndHelpPane.tsx`):** после правки `width` `10cm → 11cm` (`Enter`), затем `height` `6cm → 7cm` (`Tab`) и двойного `Ctrl+Z` исходник возвращался к `width=10cm,height=6cm`, а поле `width` в инспекторе оставалось с устаревшим черновиком `11cm` (`Enter/Tab`) из-за нечистившихся `sciDrafts` / `sciLastCommittedRef` при возврате ревизии.
     2. **`D.3.6` (`commands.rs` + `ConnectionsAuditView.tsx`):** при рабочем `lualatex.exe` и наличии `C:\DevTools\MiKTeX\data\miktex\data\le\luahbtex\lualatex.fmt` `Doctor` вызывал `findtexmf lualatex.fmt` без `--file-type=fmt --engine=luahbtex`, поэтому ошибочно показывал `lualatex.fmt — MISSING`, а подпись профиля `windows (x86_64)` скрывалась вместе с карточкой DevTools.
     3. **`D.2` (`LuaLaTeX Ошибка (2)`):** для одной синтаксической ошибки на строке 7 `LuaLaTeX` считал 2 ошибки из-за итоговой строки `==> Fatal error occurred, no output PDF file produced!`.
     4. **Визуальные недочёты на `96 DPI`:** `CanvasStage.stageBounds` не расширялся под сырые примитивы `packageObjects` (поэтому `windows-cyrillic.tex` обрезался у `y = 0`), бейдж устаревшего PDF в шапке превью выводил двойной значок `⚠ ⚠` и обрезался в `Показан предыдущий PD`, а нижний `24px` статус-бар `app-status-bar` имел малый нижний зазор (`24px` vs `28px`).
2. **Фиксы в коммите `a878b3acc7fbd00e35460d983c6f256163b5ab3a` (`develop`) и верификация:**
   - **Исправления:** `commands.rs` (добавлен read-only `probe_lualatex_format` с `--file-type=fmt --engine=luahbtex` без `--must-exist` и фильтрация вторичной строки `Fatal error occurred...` в `map_diagnostics`, +2 unit-теста); `InspectorAndHelpPane.tsx` (сброс `sciDrafts`/`sciLastCommittedRef` при смене `scientificScan.revision`/`sourceSha256` и при быстром `Undo` + сброс в `onChange`); `ConnectionsAuditView.tsx` (явный бейдж `Профиль хоста: windows (x86_64) · Tauri v2 IPC` и сохранение архитектуры в `formatActualHostLabel`); `nativeBuildGate.ts`/`.test.ts` (фильтр `isRedundantFatalErrorSummary` + 2 unit-теста); `CanvasStage.tsx` (учёт `packageObjects` в `stageBounds` и чистый бейдж `Показан предыдущий PDF`); `index.css` + `App.tsx` (`overflow: hidden`, `h-full`, `h-7`).
   - **`shiny239` (Linux):** `npm test` (`120/120`), `tsc --noEmit`, `vite build` (`559 ms`, макс. чанк `461.00 kB`), `cargo fmt --all -- --check` + `src-tauri`, `cargo clippy -- -D warnings`, `cargo test` для `src-tauri` (`25/25` unit + `4/4` E2E), `qa_ux_f01_f14_audit.py` (`14/14` PASS).
   - **GitHub Actions CI (`a878b3ac`):** `Tauri primary` ([`48524833597`](https://github.com/i-shutov/tikzarium/actions/runs/48524833597)) = `success`, `TikZarium CI` ([`48524833506`](https://github.com/i-shutov/tikzarium/actions/runs/48524833506)) = `success`.
   - **Нативная сборка и автоматические ворота на `win11-cloud` (`VM-326272`, Windows 11 Pro 23H2 `build 22631`, `2026-12-10 10:32 UTC`):**
     - **Тесты и сборка Windows (`lockfiles` не изменены):** `npm run lint` + `vite build` (`516 ms`), `cargo test --locked -p tikzarium-core` (`63 + 2 + 8 = 73 passed; 0 failed; 1 ignored`), `cargo test --locked src-tauri --lib` (`25 passed; 0 failed`).
     - **Portable-артефакт и SHA-256 (`1.0.0-rc.1`):**
       - `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip`: `7aad7c302ba7ada14ba389f6c016f32b6564741dab470f0c4560b948b4675ed3`
       - `tikzarium-studio-tauri.exe`: `4d8f864b438b3da4f49f798fcc64f85bee54bfe209f2d91ad4096a6459f9ce9e`
       - `tikzarium-cli.exe`: `9f259e63b04ed780afc774cc7cedf1b725aba0e97c2b622318f9ad58ee66442a`
       - `manifest_sha256`: `34c16e04e542e9302c9efb68c8268c846411af089123a538fc106293d31b7900`
     - **Результаты гейтов в `Win11-Tauri-a878b3ac`:**
       - `W3 SelfTest`: **`PASS_W3_SELFTEST`** (`empty_dir_fail_closed.failure_count=9`).
       - `Preflight`: **`PASS_M4_PREFLIGHT`** (`Win 11 Pro build 22631`, `WebView2 158.0.4370.61`, `MiKTeX-XeTeX 4.16`, `LuaHBTeX 1.24.0`).
       - `AuditPortable`: **`PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10`** (`members_verified=6`, `webview_install_mode: "skip"`, `tex_or_fonts_bundled=false`).
       - `W4DeployRollback`: **`PASS_W4_DEPLOY_ROLLBACK`** (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`).
       - `CLI + LuaLaTeX build`: **`PASS_WIN11_CLI_AND_LUALATEX_BUILD`** (`windows-cyrillic.tex`: XeLaTeX `16 449` Б / `b3a584be96...` / `1708 ms`, LuaLaTeX `22 416` Б / `d841450ef3...` / `1809 ms`, `has_arial=true`, `cyrillic_ok=true`; `surface-gaussian.tex`: XeLaTeX `13 479` Б / `fc6b87090a...` / `2199 ms`, LuaLaTeX `35 159` Б / `2dca5a424f...` / `1790 ms`).
       - `W3 PrepareWorkspace`: **`PASS_W3_WORKSPACE_PREPARED`** в `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-a878b3ac\w3-rdp\`.
     - Временный `build-src` удалён (`False`), свободно `11 827 523 584` Б (`~11.02 ГБ`).
3. **Итог контрольного прогона `W3` на `a878b3ac` (`TikZarium-W3-Win11-a878b3ac-NO-GO.zip`, SHA-256 `b42f2ecd02b3cb0739d56542e4a5d993e25b46bc522cf9d11674abe97a837d8f`, `14 452 397` Б, `2026-12-10 11:11 UTC`, оператор `Codex`):** **`INCOMPLETE_W3_EVIDENCE` (`NO-GO` строго по системному DPI, `exit_code=1`)**:
   - **Пройдено `6` из `8` обязательных файлов на `96 DPI`, дефектов приложения не обнаружено (`0` регрессий):**
     - `dpi-96.png` (`2202×833`, `40154186...`), `ime-composition.png` (`1442×880`, `312f0092...` — подтверждены Hiragana-композиция и 1× `Ctrl+Z` с сохранением кириллицы), `tools-and-f1.png` (`1442×880`, `dceeadeb...` — все 6 примитивов + `arrows.meta` + `F1`), `saved-source.tex` (`377` Б UTF-8 LF, `a7c3526f...`), `exported.pdf` (`17 912` Б, `1` стр., встроенный Unicode `ArialMT` + кириллица `Контроль W3`, `1c6b7f4a...`), `w3-operator-checklist.json` (`918` Б, `bbc29ace...`).
     - **Все 4 исправления из `a878b3ac` подтверждены живым GUI Windows 11:**
       - `D.3.5` (`pgfplots-after-undo.png`): после `10cm → 11cm` (`Enter`), `6cm → 7cm` (`Tab`) и 2× `Ctrl+Z` оба поля в инспекторе совпали с исходником (`10cm` и `6cm`) без остаточного черновика и подсказки `Enter/Tab`.
       - `D.3.6` (`doctor-lualatex-fmt.png`, `doctor-host.png`): `Doctor` показал `Готов к сборке` (`lualatex.fmt — OK`), локальное время и явную строку профиля `windows (x86_64) · Tauri v2 IPC`; ссылка «Управлять библиотеками →» открыла вкладку библиотек в Мастерских.
       - `D.2` (`lualatex-one-error.png`, `xelatex-one-error.png`): тестовая ошибка в строке 7 показала **`Ошибка (1)`** как на `XeLaTeX`, так и на `LuaLaTeX` (без дублирующей Fatal-карточки), переход `К строке 7`, видимый `\`, одну иконку `⚠ Показан предыдущий PDF` и 3D-сборку обоих движков без всплытия консоли.
       - `D.3.1` / `canvas-auto-bounds.png`: при открытии `windows-cyrillic.tex` холст автоматически расширился (`-1..6.2×-1..3.8см`), шапка в 1 строку и нижний статус-бар полностью видны на `1280×720` и максимальном доступном `2202×833` без сдвига уведомлениями.
   - **Единственный оставшийся блокер до `W3 PASS`:** системные масштабы **`120 DPI` (`125%`)** и **`192 DPI` (`200%`)** недоступны внутри текущего RDP-сеанса (`BLOCKED_BY_RDP_SCALING`, `blocker-rdp-display.png`).
- **Решение владельца и статус перед cutover `v1.0.0` (`2026-12-10`):**
  - **Почему `shiny239` не заменяет проверку Windows DPI:** `shiny239` (Ubuntu 24.04 x86_64, `WebKitGTK` + `GTK3` + `X11/Xvfb`) проверяет Linux-сборку и регрессии (`GDK_SCALE` поддерживает только целые `1`/`2` без дробного `125%` и без `WebView2`/DWM). Согласно правилам проекта, Linux-прогоны не приравниваются к нативной квалификации Windows.
  - **Решение владельца (`2026-12-10`):** проверка масштабов **`120 DPI` (`125%`)** и **`192 DPI` (`200%`)** на Windows перенесена в **пост-`v1.0.0` бэклог** (без отметки PASS и с явным указанием в `RELEASE_NOTES` / `KNOWN_ISSUES`, что для `1.0.0` квалифицирован только `96 DPI / 100%`).
  - **Текущий статус:** для `a878b3acc7fbd00e35460d983c6f256163b5ab3a` приняты `shiny239`, оба CI (`48524833597`, `48524833506`), нативный Win11 (`W0/W1/W4`) и полный интерактивный `W3` на `96 DPI` с нулём дефектов приложения — **`READY_FOR_1_0_0_CUTOVER`** (до команды на финальный bump `1.0.0`, exact-`1.0.0` сборку, merge `develop → main` и тег `v1.0.0`).

---

## 8. Выпуск стабильного релиза `v1.0.0` (`f3a5829abf9368dd99647dab1372369c02edef54`, `2026-12-10`)

По команде владельца (`2026-12-10`) выполнен финальный cutover **`v1.0.0`** на коммите **`f3a5829abf9368dd99647dab1372369c02edef54`**:

- **Версии и документация:** во всех манифестах и lock-файлах (`Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `tauri.conf.json`), `package_tauri_windows_portable.py` и GitHub Actions выставлена версия **`1.0.0`**; оформлены [RELEASE_NOTES_1_0_0_RU.md](../docs/RELEASE_NOTES_1_0_0_RU.md), [KNOWN_ISSUES_WINDOWS_1_0_RU.md](../docs/KNOWN_ISSUES_WINDOWS_1_0_RU.md) и [CHANGELOG.md](../CHANGELOG.md).
- **`shiny239` (Linux, `--locked` на `1.0.0`):** `package_tauri_windows_portable.py --self-test` = `SELF_TEST_PASS`, `npm ci` + `npm test` (`120/120`), `tsc --noEmit`, `vite build`, `cargo test --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli`, `cargo test --locked` для `src-tauri` (`25` unit + `4` E2E), `cargo clippy --locked -- -D warnings`, `qa_ux_f01_f14_audit.py` (`14/14` PASS).
- **GitHub Actions CI (`f3a5829a`):** `Tauri primary` ([`48542599493`](https://github.com/i-shutov/tikzarium/actions/runs/48542599493)) = `success`, `TikZarium CI` ([`48542599396`](https://github.com/i-shutov/tikzarium/actions/runs/48542599396)) = `success`.
- **Нативная Windows 11 (`win11-cloud`, `build 22631`, `Win11-Tauri-v1.0.0`, `2026-12-10 12:15 UTC`):**
  - `npm ci` + `tsc --noEmit` + `vite build` (`501 ms`), `cargo test --locked -p tikzarium-core` (`63 + 2 + 8 = 73 passed; 0 failed; 1 ignored`), `cargo test --locked src-tauri --lib` (`25 passed; 0 failed`).
  - **Финальные артефакты `v1.0.0` (SHA-256):**
    - `Tikzarium-Studio-Tauri-1.0.0-windows-x86_64-portable.zip`: `1fc99296730a78a55fb899bbcbf6b3fa95b00058d8a0d6e3cbe676d9e65a3dd2`
    - `tikzarium-studio-tauri.exe`: `b40079c6f75da74542afd81174df9c0c0aaec76998f146f506a24ca1cba9b5ee`
    - `tikzarium-cli.exe`: `2ab0013125d8bf398c4af938a2edd296e32e8536742d5d95f30e8fd658faddb5`
    - `manifest_sha256`: `3e92074bb35e2a4206a3393c212593fb1e40162541017236edb133f3bf0e9a63`
  - **Автоматические ворота `Win11-Tauri-v1.0.0`:** `PASS_W3_SELFTEST`, `PASS_M4_PREFLIGHT`, `PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10` (`version: "1.0.0"`, `members_verified=6`), `PASS_W4_DEPLOY_ROLLBACK` (`manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`), `PASS_WIN11_CLI_AND_LUALATEX_BUILD` (`windows-cyrillic.tex`: XeLaTeX `16 446` Б / LuaLaTeX `22 416` Б, `Arial` + UTF-8; `surface-gaussian.tex`: XeLaTeX `13 482` Б / LuaLaTeX `35 159` Б), `PASS_W3_WORKSPACE_PREPARED`. Временный `build-src` удалён (`~10.94 ГБ` свободно).
- **Публикация ветки и тега:** `main` промоутирован fast-forward до **`f3a5829abf9368dd99647dab1372369c02edef54`**, аннотированный тег **`v1.0.0`** создан и отправлен на `origin` (тег и `main` остаются неизменными на `f3a5829a`).

---

## 9. Выпуск патч-релиза `v1.0.1` (`66b80eaf34a0c5a79b8153583e37a301d2bccf14`, `2026-12-11`)

По команде владельца (`2026-12-11`) на базе исправлений `20f65ac8` (разбор `\\$`/`\node`/`\draw...; \draw...;`/`\definecolor`, нативный скролл редактора, видимый Softwrap `Alt+Z` с синхронным гаттером, чистый TikZ во вкладке `Код рисунка` + временная `standalone`-обвязка при сборке без `varwidth.sty`) выполнен выпуск патч-релиза **`v1.0.1`** на точном коммите **`66b80eaf34a0c5a79b8153583e37a301d2bccf14`**:

- **Версии и документация:** во всех манифестах и lock-файлах (`Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `tauri.conf.json`), `package_tauri_windows_portable.py` и GitHub Actions выставлена версия **`1.0.1`**; оформлены [RELEASE_NOTES_1_0_1_RU.md](../docs/RELEASE_NOTES_1_0_1_RU.md), [CHANGELOG.md](../CHANGELOG.md) и [README.md](../README.md).
- **`shiny239` (Linux, `--locked` на `66b80eaf`):** `package_tauri_windows_portable.py --self-test` = `SELF_TEST_PASS`, `npm ci` + `npm test` (`123/123`), `tsc --noEmit`, `vite build`, `cargo fmt --check`, `cargo test --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli`, `cargo test --locked` для `src-tauri` (`28` unit + `4` E2E с реальным `xelatex`), `cargo clippy --locked --all-targets -- -D warnings`, `qa_ux_f01_f14_audit.py` (`14/14` PASS), а также живой DOM-прогон `WebKit2GTK` под `xvfb-run`.
- **GitHub Actions CI (`66b80eaf`):** `Tauri primary` ([`48793878183`](https://github.com/i-shutov/tikzarium/actions/runs/48793878183)) = `success`, `TikZarium CI` ([`48793878141`](https://github.com/i-shutov/tikzarium/actions/runs/48793878141)) = `success`.
- **Нативная Windows 11 (`win11-cloud`, `build 22631`, `Win11-Tauri-v1.0.1`, `2026-12-11 13:44 UTC`):**
  - `npm ci` + `tsc --noEmit` + `vite build` (`589 ms`), `cargo test --locked -p tikzarium-core` (`63 + 2 + 8 = 73 passed; 0 failed; 1 ignored`), `cargo test --locked src-tauri --lib` (`28 passed; 0 failed`, включая реальный `xelatex` на голом TikZ без `varwidth.sty`).
  - **Финальные артефакты `v1.0.1` (SHA-256):**
    - `Tikzarium-Studio-Tauri-1.0.1-windows-x86_64-portable.zip`: `f426143319765bb46e2a1f960b4574e628db88d9b72d1e9d3090d7d68fd3fa94`
    - `tikzarium-studio-tauri.exe`: `359a448129ee91cfcde8b690e939c1dc466de5f353957bf34173d0f73ef3768b`
    - `tikzarium-cli.exe`: `b5fb4ee245d43ef251ddb99f2aa7281083edcbeb8a2d0f3ad1f30ef80c845d80`
    - `manifest_sha256`: `62d417368dcf3ab0601e7bb2209c755f4861c0457de0e6c5286c67a01f646bbf`
  - **Автоматические ворота `Win11-Tauri-v1.0.1`:** `PASS_W3_SELFTEST`, `PASS_M4_PREFLIGHT`, `PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10` (`version: "1.0.1"`, `members_verified=6`), `PASS_W4_DEPLOY_ROLLBACK` (`manifest_verified=5`, `doctor_exit=0`, `clean_removal=True`), `PASS_WIN11_CLI_AND_LUALATEX_BUILD` (`windows-cyrillic.tex`: XeLaTeX `16 450` Б / LuaLaTeX `22 416` Б, `Arial` + UTF-8; `surface-gaussian.tex`: XeLaTeX `13 481` Б / LuaLaTeX `35 159` Б), `PASS_W3_WORKSPACE_PREPARED`.
- **Публикация ветки и тега:** `main` промоутирован fast-forward до **`66b80eaf34a0c5a79b8153583e37a301d2bccf14`**, аннотированный тег **`v1.0.1`** создан и отправлен на `origin`. Локальная копия проверена побайтово в `C:\Users\Ilya\Downloads\TikZarium-v1.0.1\`.
