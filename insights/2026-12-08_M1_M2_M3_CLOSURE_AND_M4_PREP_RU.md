# TikZarium Studio (`v1.0.0` Tauri) — закрытие DoD вех M1/M2/M3 на `shiny239` и подготовка Win10 Gate Kit (`M4`)

**Дата:** `2026-12-08`  
**Базовый `HEAD`:** `8948f9142698cda53df6938ca18fa8a5c95d5051` (`1.0.0-rc.1`)  
**Вердикт `v1.0.0`:** **`NO-GO`** (закрыты DoD-матрицы `M1`/`M2`/`M3` в Rust/JS и hosted X11 `shiny239` + подготовлен комплект `M4` и read-only Win10 Preflight; обязательный физический gate **Windows 10 Pro x64 `W0/W1/W3/W4`** на финальном exact SHA ещё не выполнен).

---

## 1. Исполнение в параллельных субагентах и независимый аудит

| Роль | `conversationId` | Модель | Область владения | Результат |
| --- | --- | --- | --- | --- |
| E2E Vertical & 17-AT4/142-SCI142 Rust Test Engineer | `487bfd22-c77a-4a88-9917-ea2fb7000403` | `inherit` | [apps/tikzarium-studio-tauri/src-tauri/tests/e2e_scientific_vertical.rs](../apps/tikzarium-studio-tauri/src-tauri/tests/e2e_scientific_vertical.rs) | 4 E2E-теста (`AT4 17/17`, `SCI142 142/142`, `XeLaTeX` + `LuaLaTeX` вертикаль, `export_pdf_bytes` stale guard) + интеграторская правка top-level литералов `SR/SV-001/022/029` и `rustfmt` |
| Visual Guide 8-Shot & UX-F01..F14 Audit Engineer | `a36ffb03-9117-4430-ac7a-0131358405ff` | `flash` | [scripts/qa_tauri_visual_guide.py](../scripts/qa_tauri_visual_guide.py), [scripts/qa_ux_f01_f14_audit.py](../scripts/qa_ux_f01_f14_audit.py) | Расширение Visual Guide до 8 кадров (`1920×1080`, `F1`, `Shift+F1`) и матрица `UX-F01…F14` + интеграторская синхронизация `UX-F02…F13` с каноническим ledger |
| M4 Windows 10 Packaging & Gate Kit Engineer | `be5d214f-f364-4c20-be27-658c0f5187ee` | `inherit` | [scripts/package_tauri_windows_portable.py](../scripts/package_tauri_windows_portable.py), [scripts/workstation/windows10/Invoke-TikZarium-Tauri-M4-Gate.ps1](../scripts/workstation/windows10/Invoke-TikZarium-Tauri-M4-Gate.ps1), [.github/workflows/tauri-primary.yml](../.github/workflows/tauri-primary.yml) | Portable PE64 ZIP packer + `MANIFEST.sha256` + `PROVENANCE.json`, PS1 Win10 M4 Gate (`Preflight`/`AuditPortable`/`W4DeployRollback`), CI-джоба `windows-portable` + интеграторский hardening (`build < 22000`, `pdffonts` per-font, `GetFullPath`) |
| Independent M4 Kit & DoD Diff Auditor | `8a29c9b6-795b-40ce-9f86-c92a05fe62ed` | `inherit` (`research`) | Независимый diff-аудит всех новых скриптов и тестов | Выявил смещённые ID `UX-F02…F13`, нестрогую проверку `source_sha`, допуски Win11 build и строку `pdffonts`; все замечания устранены и перепроверены |

---

## 2. Сводка проверок на `shiny239` (после всех правок)

### 2.1. Suite A v3 — `tikzarium-m2c3c-20261208-v3`
- Каталог артефактов на `shiny239`: `/ext/ruser/sandbox/artifacts/tikzarium-m2c3c-20261208-v3`
- **`exit_codes.txt`: `17/17` шагов `= 0`** (`FAILURES=0`), **`manifest-verify.log`: `36/36 OK`**, **`WORKSPACE_CHECK_OK`** (`HOME` без артефактов сборки).
- **Frontend:** `frontend_npm_ci=0`, `frontend_test=0` (`117/117 passed, 0 failed`), `frontend_lint=0`, `frontend_build=0` (`vite v8.3.8`, `0` предупреждений, 11 JS-чанков, максимум `domain-ledgers` `461.33 kB < 500 kB`).
- **Rust shared workspace:** `rust_shared_fmt=0`, `rust_shared_clippy=0`, `rust_shared_test=0` (**`281 passed, 0 failed, 3 ignored`**).
- **Rust Tauri (`apps/tikzarium-studio-tauri/src-tauri`):** `tauri_rust_fmt=0`, `tauri_rust_clippy=0`, **`tauri_rust_test=0` (`21 passed` unit/IPC + `4 passed` `tests/e2e_scientific_vertical.rs` за `1.20s` с `TIKZARIUM_REQUIRE_REAL_TEX=1`)**.
  - `e2e_scientific_vertical.rs` подтверждает:
    1. Все `17/17` примеров `AT4` (`scan` + буквальный `Apply` + `Undo`).
    2. Все `142/142` фикстур `SCI142` (`100 AK + 42 SR`, внешние ресурсы `AK/F14_3`, граница `SR/SV-040`, 5 канонических V2 round-trip с реальными top-level литералами `SR/SV-001/022/029`).
    3. Сквозной сценарий `DocumentSessionStore` → `Apply` → `Save` → реальный `XeLaTeX` (`BuildService::run` + dependency closure) → `export_pdf_bytes` (отказ на stale до пересборки, успех на актуальном состоянии) → `Undo` → детектирование внешнего изменения на диске.
    4. Явная сборка через реальный `LuaLaTeX` без fallback на `XeLaTeX`.
- **Сборка и `CLI` / Xvfb:** `tauri_rust_build=0` (`binary.sha256` `3167792a46ca033ad80e36cf9e2bc10f32244efa1dc5585da86e6ba8ba8f028b`), `tauri_xvfb_startup=0`, `tauri_xvfb_viewports=0`, `cli_doctor=0`, `cli_build_quickstart=0`, `cli_build_cyrillic=0`, `cli_build_fontspec_math=0`.
- **Portable packer self-test на `shiny239`:** `scripts/package_tauri_windows_portable.py --self-test` → `SELF_TEST_PASS` (`packaged_archive_sha256`: `506bb13e998ffa7c1126830b9b7576bee2a8986aeed1cb6370fe72e32e3ea7c4`).

### 2.2. Suite D2 — `tikzarium-vguide-8shot-20261208` (Xvfb 8 кадров)
- Каталог артефактов на `shiny239`: `/ext/ruser/sandbox/artifacts/tikzarium-vguide-8shot-20261208`
- Отчёт: `visual-guide-report.json` (SHA-256 `9257a8321983f031a02738c79c8336a76e52d401d9fd45bcbd2a213a39695f4e`), `status: "HOSTED_LINUX_X11_VISUAL_GUIDE_NOT_WIN10"`, `desktop: "1920x1080"`, `close_exit_code: 0`, `12/12` записей `manifest.sha256 OK`.
- Кадры и SHA-256:
  1. `01-studio-default-1180x680.original.png` — `de6c73be4e92623421f37a4ee6d82761a259180b71abff5296e81920d3987768`
  2. `02-studio-wide-1366x768.original.png` — `94373b4463fa78322f6cef0ed1c0a775d65be2373c244e519b618307989a4921`
  3. `03-studio-fhd-1920x1080.original.png` — `d68451e7a545c45befd609f299ea4d7d808e62380500aa78a2c3d126cf1513f6` (визуально проверено локально: чистая Full HD вёрстка, без наложений, активный «Научный инспектор CP09 (Rust) · 6» и `#3 Окружность`)
  4. `04-studio-compact-1024x640.original.png` — `4c4bacd1bb85957688d6b1a8f068031eff1a259d3721708e6205347bb2977556`
  5. `05-editor-search-1180x680.original.png` — `9d7298390039e53089a637acfb0625e0199fc9b199e184269ce8eac17865a1a6`
  6. `06-command-palette-1180x680.original.png` — `7e8551d9d55a11deff054e9acc850a7169b9886c8a536c1845473fc4c28fd307`
  7. `07-f1-help-inspector-1180x680.original.png` — `d60517b4f70b30b38de0637ff71d1b1737854a6699afbec1abafada9a751e57c` (визуально проверено локально: `F1` переключил вкладку инспектора на `F1 · Аудит`, показана контекстная справка «Окружность» и `pgfmanual.pdf · стр. 167`)
  8. `08-manual-reader-1180x680.original.png` — `f2717d4e1fd7725d43a8846b046002d944d6d6a3a2c8e597e94e715d297c6c8f` (визуально проверено локально: `Shift+F1` открыл «Оригинальные PDF-мануалы PGF/TikZ», `pgfmanual.pdf · стр. 128 / 1322` растеризована через `tz_render_manual_page`)
- **Честные мелкие наблюдения (не блокеры функциональности):**
  1. Панель Find/Replace в `TexSourceEditor.tsx` не закрывается по `Escape` (видна под кадрами 6–8).
  2. В нижней правой карточке окна мануала сохранилась устаревшая формулировка «в нативном Rust/egui» (можно обновить полировкой позже).

### 2.3. Suite E — `tikzarium-ux-matrix-20261208` (`UX-F01…F14`)
- Отчёт на `shiny239`: `/ext/ruser/sandbox/artifacts/tikzarium-ux-matrix-20261208/ux-f01-f14-matrix.json`
- `status: "VERIFIED_UNIT_AND_HOSTED_X11_NOT_WIN10"`, `win10_physical_gate: "NOT_RUN"`.
- Сверен 1-в-1 с каноническим реестром [requirementsLedger.ts](../apps/tikzarium-studio-tauri/src/domain/requirementsLedger.ts): **`14/14` пунктов `UX-F01…UX-F14` = `PASS`**, `0` ошибок.
- Подтверждена связка с:
  - **Suite A v3:** `frontend_build` (`0` предупреждений, `461.33 kB < 500 kB`), `frontend_test` (`117/117`).
  - **Suite C (`G3`):** `tikzarium-g3-m3b-20261208/g3-bench-report.json` (`10k` rolling-edit `p95 = 20.862 ms <= 50 ms`).
  - **Suite D2:** `8` кадров, `close_exit_code = 0`, `viewports_verified: ["1180x680", "1366x768", "1920x1080", "1024x640"]`.

---

## 3. Сводка комплекта `M4` и read-only Win10 Preflight

1. **Packaging & CI:**
   - [scripts/package_tauri_windows_portable.py](../scripts/package_tauri_windows_portable.py) проверяет PE64 заголовки (subsystem GUI/console), собирает детерминированный portable ZIP c `MANIFEST.sha256` и `PROVENANCE.json` (`webview_install_mode: "skip"`, без автоустановки WebView2 и системных изменений), поддерживает `--audit` и `--self-test`.
   - [.github/workflows/tauri-primary.yml](../.github/workflows/tauri-primary.yml) дополнен джобой `windows-portable` (сборка release `tikzarium-studio-tauri.exe` и `tikzarium-cli.exe` с `webviewInstallMode: skip` и упаковкой артефакта).
   - [scripts/workstation/windows10/Invoke-TikZarium-Tauri-M4-Gate.ps1](../scripts/workstation/windows10/Invoke-TikZarium-Tauri-M4-Gate.ps1) (UTF-8 BOM) реализует режимы `-Action Preflight`, `-Action AuditPortable` и `-Action W4DeployRollback` (проверка сборки Windows 10 `< 22000`, per-font `emb=yes & uni=yes` в `pdffonts`, изоляция путей `GetFullPath`).
2. **Локальный read-only `Preflight` на текущей рабочей станции Windows 10 Pro x64:**
   - Запущен в изолированный `OutDir` (без записи в рабочую копию, реестр и MiKTeX):
     - **`status: "PASS_M4_PREFLIGHT"`**
     - **`Windows 10 Pro 22H2` (`current_build: "19045"`, `is_64bit_os: true`)**
     - **`WebView2`: `158.0.4370.61`** (`present: true`)
     - **`MiKTeX 26.5`:** `MiKTeX-XeTeX 4.18 (MiKTeX 26.5)`, `LuaHBTeX 1.25.7 (MiKTeX 26.5)`, `pdftoppm`/`pdftotext`/`pdffonts` `24.04.0`
     - `findtexmf`: `tikz.sty`, `pgfplots.sty`, `fontspec.sty`, `booktabs.sty` — все найдены (`exit_code: 0`)
     - Контрольные компиляции: `windows-cyrillic` (`PASS`, `fonts_embedded=true`, `utf8_valid=true`, кириллические токены найдены) и `surface-gaussian` (`PASS`, `fonts_embedded=true`, `utf8_valid=true`).
   - **Граница факта:** `PASS_M4_PREFLIGHT` проверяет готовность целевого хоста Win10/MiKTeX/WebView2 и не заменяет прохождение **`W0/W1` (exact-SHA PE), `W3` (интерактивный GUI + IME + `96/120/192 DPI`) и `W4` (portable deploy/rollback)**.

---

## 4. Единственное следующее исполнимое действие

1. Зафиксировать кандидатный `HEAD` commit SHA, собрать/получить exact-SHA release portable ZIP через джобу `windows-portable` ([.github/workflows/tauri-primary.yml](../.github/workflows/tauri-primary.yml)) или локальный релизный прогон.
2. Провести финальный gate на физическом **Windows 10 Pro x64**: `Invoke-TikZarium-Tauri-M4-Gate.ps1 -Action AuditPortable` и `-Action W4DeployRollback`, плюс короткий интерактивный прогон `W3` (реальный **IME**, масштабы **`100%/125%/200%` (`96/120/192 DPI`)**, `Open → Edit → Undo → Save → Build → Export`) с сохранением оригинальных артефактов для решения о **`v1.0.0 GO`**.
