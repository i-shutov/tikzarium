# TikZarium Studio (`v1.0.0` Tauri) — полировка UI, аудит корпусов под физическим Windows 10 MiKTeX 26.5 и Win10 W3 Kit (`M4`)

**Дата:** `2026-12-08`  
**Базовый `HEAD`:** `8948f9142698cda53df6938ca18fa8a5c95d5051` (`1.0.0-rc.1`)  
**Вердикт `v1.0.0`:** **`NO-GO`** (закрыты UI-полировка, перепроверка на `shiny239`, интерактивный Win10 сценарий `W3` и реальный аудит корпусов под физическим **Windows 10 Pro x64 / MiKTeX 26.5**; сборка exact-SHA Windows x64 PE и физические ворота `W0/W1/W3/W4` ожидают решения владельца).

---

## 1. Исполнение в параллельных субагентах и независимый аудит

| Роль | `conversationId` | Модель | Область владения | Результат |
| --- | --- | --- | --- | --- |
| Frontend Visual Polish Engineer | `feb2f358-aa47-4385-9a0d-0d93f8f9e250` | `flash` | [TexSourceEditor.tsx](../apps/tikzarium-studio-tauri/src/components/TexSourceEditor.tsx), [PdfManualAnchorModal.tsx](../apps/tikzarium-studio-tauri/src/components/PdfManualAnchorModal.tsx) | Закрытие Find/Replace по `Escape`, замена текста карточки на `Tauri v2 + Rust`, `tsc` `0`, `vite build` `0` предупреждений (на Windows CRLF два предсуществующих doc-sync теста дают `115/117`, на Linux `117/117`) |
| Cross-Platform MiKTeX Corpus Engineer | `43ded9d4-03d6-4e8d-921b-5e1f281baf50` | `inherit` | [scripts/qa_shiny239_corpus.py](../scripts/qa_shiny239_corpus.py) | Автодетект MiKTeX и `--disable-installer`, fallback `kpsewhich → findtexmf` с полем `resource_locator`, поля `platform` и `miktex_disable_installer`, LF-only |
| Win10 W3 Interactive Gate Engineer | `23a45f6f-6370-4676-acfb-2d0432916769` | `inherit` | [Invoke-TikZarium-Tauri-W3-Interactive.ps1](../scripts/workstation/windows10/Invoke-TikZarium-Tauri-W3-Interactive.ps1) | UTF-8 BOM, PS5.1 AST `0` ошибок, `PrepareWorkspace` + fail-closed `CollectEvidence` (`96/120/192 DPI`, IME, PNG, `pdffonts` `emb=yes & uni=yes`, `pdftotext` кириллица, 7 boolean чек-листа), `PASS_W3_SELFTEST` |
| Independent M4 Polish & W3 Kit Auditor | `124dabda-9279-420a-b3d9-fc50ca95d24d` | `inherit` (`research`) | Независимый diff-аудит 4 изменённых/новых файлов | Подтвердил безопасность MiKTeX/`W3`/freeze; выявил приоритет `Escape` (`moreMenuOpen` и открытые диалоги) и `EXIT_`-проверку `kpsewhich` — исправлено и перепроверено |

---

## 2. Физический аудит корпусов на Windows 10 Pro x64 / MiKTeX 26.5

- **Окружение:** локальный хост `Windows 10 Pro 22H2 (build 19045)` x64, `MiKTeX-XeTeX 4.18 (MiKTeX 26.5)`, `LuaHBTeX 1.25.7 (MiKTeX 26.5)`, `poppler 24.04.0`, режим `miktex_disable_installer: {"xelatex": true, "lualatex": true}` (**при сборе отчёта ни один пакет не доустанавливался на лету**).
- **Доустановка среды по прямому разрешению владельца (до контрольного прогона `v3`):**
  1. Установлены 4 начертания шрифта **`Charis SIL`** (`Regular`, `Bold`, `Italic`, `BoldItalic`; скопированы во временную scratch-папку, **не в репозиторий**) в профиль пользователя Windows (`%LOCALAPPDATA%\Microsoft\Windows\Fonts` + `HKCU\...\Fonts` + `AddFontResourceW=1`), подтверждено `fc-list ":family=Charis SIL"`.
  2. Обновлён каталог MiKTeX 26.5 (`miktex packages update-package-database`) и установлены недостававшие пакеты `AI88`: `tkz-tab`, `tkz-elements`, `tikzphysics`, `tikz-feynman`, `tikz-feynhand`, `blochsphere`, `tikz-dimline`, `tikz-network`, `tikz-timing`, `tkz-graph` (и `initexmf --update-fndb`).
- **Контрольный полный прогон на физическом Win10 MiKTeX 26.5 (`win10-miktex-corpus-v3-20261208`, `--jobs 2`, `corpus-report.json` SHA-256 `a7416f409530d10c1b45d3e7dfa8273772b3568e589624a3ce0ac73faf3e50a4`):**
  - **`status: "PASS"` (exit code `0`)**
  - **`SCI142`: `142/142 PASS`** (`100 AK + 42 Sarov`, `0` `FAIL_MISSING_PKG`, `0` `FAIL_TEX`, `0` `FAIL_PDF_AUDIT`, `0` `TIMEOUT`, `50` stray-пунктуационных `nullfont` на 13 фикстурах `SR`, **`0` потерянных реальных глифов**). *(Примечание: предыдущий прогон `v2` при `--jobs 4` на холодном первом кэше шрифтов давал `133 PASS / 9 TIMEOUT` по 30-секундному лимиту на первых 4 конкурентных запусках `AK` и тяжёлых графиках при `42/42 SR PASS`; на `--jobs 2` прошли все `142/142`.)*
  - **`AT4` (17 эталонных примеров PGFPlots):** **`17/17 PASS`** (`0` предупреждений, `0` ошибок).
  - **`LuaLaTeX` smoke (`LuaHBTeX 1.25.7`):** **`PASS`**.
  - **`AI88` (`88` примеров всего, `56` `ST-SCI`):** **`23/23`** библиотек и **`36/37`** `.sty` разрешены (`55/56` `ST-SCI`); единственная строка `ai88_packages_missing: ["tikz-optics"]` связана с тем, что скрипт проверяет `tikz-optics.sty`, тогда как пакет `tikz-optics` в MiKTeX 26.5 уже установлен и предоставляет `tikzlibraryoptics.code.tex` (подтверждено через `findtexmf`).

---

## 3. Перепроверка на `shiny239` (после всех правок аудита)

1. **`Suite A v4` (`tikzarium-m4prep-20261208-v4`):** `17/17` шагов `= 0` (`FAILURES=0`), frontend `117/117`, `tsc` `0`, `vite build` `0` предупреждений, Rust shared + Tauri (`281` + `25`) `PASS`, `clippy -D warnings = 0`, новый бинарь SHA-256 `563dae438df6efe182fdf9204ff7155a7ae0c325a3acef351e0d60f050cb8825`.
2. **`Suite D2 v2` (`tikzarium-vguide-8shot-v2-20261208`):** `8/8` PNG (`1920x1080`, `close_exit_code=0`, `12/12 manifest.sha256 OK`). Визуальный осмотр загруженных оригиналов подтвердил оба исправления:
   - `07-f1-help-inspector-1180x680.original.png` (SHA-256 `5c3456dab0cb5295acb10dd27660c820132754c84889bd557202dcccf27de01f`): панель Find/Replace закрыта по `Escape`, редактор и вкладка `F1 · Аудит` отображаются чисто.
   - `08-manual-reader-1180x680.original.png` (SHA-256 `7d4250f68a27958df61421924edf8b46f0d81994eb1a2151bf73c7aa5f120965`): модальное окно мануалов отображает обновлённый текст «Как это работает в TikZarium Studio (Tauri v2 + Rust...)».
3. **`Suite E v2` (`tikzarium-ux-matrix-v2-20261208`):** `UX-F01…F14` **`14/14 PASS`** (`status: "VERIFIED_UNIT_AND_HOSTED_X11_NOT_WIN10"`, `viewports_verified: ["1180x680", "1366x768", "1920x1080", "1024x640"]`).
4. **Linux corpus smoke v2 (`tikzarium-corpus-smoke-v2-20261208`):** `platform: "linux"`, `miktex_disable_installer: {"xelatex": false, "lualatex": false}`, `3/3` SCI142 + `17/17` AT4 + `lualatex_smoke` `PASS`, `resource_locator: "kpsewhich"`, `manifest.sha256 OK`.

---

## 4. Win11 runner workflow и выбор пути сборки exact-SHA PE для `M4`

1. Добавлен workflow [.github/workflows/tauri-win11-runner-build.yml](../.github/workflows/tauri-win11-runner-build.yml) (строго `workflow_dispatch`, без `pull_request`/`pull_request_target`, закреплённые commit-SHA для `actions/checkout` и `actions/upload-artifact`, целевой раннер `[self-hosted, Windows, X64, win11-tikzarium]` с проверкой хоста Windows 11 x64, `--locked` release-сборкой `tikzarium-studio-tauri.exe` и `tikzarium-cli.exe` и упаковкой/аудитом `package_tauri_windows_portable.py`). Проверен синтаксис YAML (`yaml.safe_load`) и целостность пинов.
2. Локальная станция **Windows 10 Pro x64 (`build 19045`)** полностью готова по среде (`VS 2022 BuildTools`, `Node v22.23.2`, `MiKTeX 26.5` с **`142/142 SCI142`** + **`17/17 AT4`**, `WebView2 158.0.4370.61`, `PASS_M4_PREFLIGHT`, `PASS_W3_SELFTEST`), но на Win10 нет локального `rustc`/`cargo`, а изменения ещё не зафиксированы в репозитории.
3. **Запрос владельцу на commit/push и выбор раннера сборки exact-SHA PE:**
   - **Вариант A1 (сборка на вашем self-hosted Win11 runner `192.177.26.134` / `win11-tikzarium`):** разрешить commit + push в `main`, чтобы запустить `workflow_dispatch` для [.github/workflows/tauri-win11-runner-build.yml](../.github/workflows/tauri-win11-runner-build.yml) (в GitHub `workflow_dispatch` требует наличия файла workflow на дефолтной ветке `main`).
   - **Вариант A2 (сборка на GitHub `windows-latest` в отдельной ветке):** создать ветку (например `release/v1.0.0-tauri-rc2`), закоммитить и запушить без прямого коммита в `main`, запустив джобу `windows-portable` ([.github/workflows/tauri-primary.yml](../.github/workflows/tauri-primary.yml)), затем скачать ZIP на эту Win10 для `AuditPortable`, `W4DeployRollback` и физического `W3`.
