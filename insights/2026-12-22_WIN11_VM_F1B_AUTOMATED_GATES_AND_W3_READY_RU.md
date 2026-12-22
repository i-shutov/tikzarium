# Чекпойнт `Ф1B`: автоматические ворота Windows 11 Pro (`VM-15971F09-E44`), `ARCH-API-01` и готовность к интерактивному `W3`

Дата: `2026-12-22`
Ветка: `develop` (срез собранного бинарника `W0`: **`5946b5e3f8c432e95f2a12af34377bd509331556`**; `main` = **`934004a5d49074534e478b7dc007fedc559c2ceb`**).
Стенд: **`VM-15971F09-E44`** (`178.171.122.151`, SSH alias `win11-runners`, `Microsoft Windows 11 Pro 25H2 build 26200.10251`, 4 vCPU, 8 GiB RAM, `12.43 GiB` свободно на `C:`, активный RDP `Session 2` / `rdp-tcp#0` / `Admin` / `96 DPI (100%)`, локальный `OpenAI.Codex 26.1215.8310.0` + `codex-computer-use.exe`).

> [!IMPORTANT]
> **Честная граница (`AGENTS.md`):** этот чекпойнт фиксирует **зелёный CI/W0, Preflight, W4, корпус 20/20 на MiKTeX, `doctor`, Typst/CeTZ offline и Poppler export** на Windows 11 Pro `build 26200`. **Интерактивная GUI-приёмка `W3` (включая Microsoft Japanese IME `あ` → `か`, 6 инструментов, F1 и `v1.1.0`/`v1.2.0` smoke) ещё НЕ выполнена** и ждёт запуска в активной RDP-сессии `Session 2` после установки перечисленных ниже внешних пакетов MiKTeX. Старый узел `192.177.26.134` (`win11-cloud` / `VM-326272`) выведен из эксплуатации; версии всех 4 манифестов остаются `1.0.1`.

---

## 1. Подготовительные шаги и коммиты

| Шаг | Ссылка / SHA | Результат |
|---|---|---|
| Слияние PR #192 (`win11-runner-smoke.yml`) в `main` | `934004a5d49074534e478b7dc007fedc559c2ceb` | `SUCCESS` (squash-merge, теги `v1.0.1` не тронуты) |
| Smoke-прогон self-hosted runner `win11-tikzarium` | [Run `51015744109`](https://github.com/i-shutov/tikzarium/actions/runs/51015744109) | `SUCCESS` (`RUNNER_SMOKE_PASS`, `3/3` runner'ов репозитория квалифицированы) |
| Совместимость Win11 (`miktex-asy 2.88` + `POPPLER_BIN` + бриф Codex) | `05237fa62c9cc3a7f807f60410a941903e97a7cb` | `review-agent` `5533ed61` (5/5 исправлены); `shiny239` `17/17 = 0` |
| Инвариант паритета UI ↔ API (`ARCH-API-01`, `64` JSONL ops) + фикс PS 5.1 stderr в CI | `c04b8db` → `5946b5e3f8c432e95f2a12af34377bd509331556` | `c04b8db` ввёл `ARCH-API-01` и первичный фикс PS 5.1; `5946b5e` уточнил счётчик `64`, CLI-скоуп и hardening CI по `review-agent` `3b9058a8` (5/5 исправлены); `shiny239` `17/17 = 0`, `11/11` catalog, `7/7` release docs, `14/14` UX |

---

## 2. Нативная сборка `W0` на `win11-tikzarium` (`5946b5e3f8c432e95f2a12af34377bd509331556`)

- **GitHub Actions Run:** [`51022454531`](https://github.com/i-shutov/tikzarium/actions/runs/51022454531) (`tauri-win11-runner-build.yml`, `24m6s`, **`SUCCESS`**).
- **Политика упаковки:** `webview_install_mode: "skip"`, `tex_or_fonts_bundled: false`, `members_verified: 6`.

| Артефакт | Размер / подсистема | SHA-256 |
|---|---|---|
| `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip` | `4 500 409` B | `531134e7b53d02415d8e863279b2531e652aa96accbce6bc30b2bcb807c0bbb3` |
| `tikzarium-studio-tauri.exe` | PE subsystem `2` (GUI) | `074a8b7dabe25ab31194a274e712a9e14852fa42e519fbce881dc7a2a974f2d6` |
| `tikzarium-cli.exe` | PE subsystem `3` (CLI) | `28fb2fc74262f5523cfd924d7a020d2ac92ea6b782902503392c8a1b3723d09d` |
| `MANIFEST.sha256` | Manifest | `eb862b4e421b284ba2b01e0f87bf142dcbc8293c9b317a0616fb9115e69d69c8` |

---

## 3. Результаты автоматических ворот и CLI-смоуков на `VM-15971F09-E44`

Все запуски выполнены без модификации `Machine PATH`, реестра, UAC, firewall и настроек MiKTeX (`--disable-installer`, `-no-shell-escape`). Рабочий каталог: `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-5946b5e\`.

| Проверка | Статус | Ключевые факты и метрики |
|---|---|---|
| `W3 SelfTest` | **`PASS`** | `PASS_W3_SELFTEST` (`rc=0`, без ручного override `PATH`) |
| `M4 Preflight` | **`PASS`** | `PASS_M4_PREFLIGHT` (`rc=0`, `WebView2 159.0.4402.72`, `MiKTeX-XeTeX 4.16`, `LuaHBTeX 1.24.0`, авто-выбор независимого `Poppler 26.09.0` через `POPPLER_BIN`, `windows-cyrillic.tex` + `surface-gaussian.tex` = `PASS`) |
| `W4DeployRollback` | **`PASS`** | `PASS_W4_DEPLOY_ROLLBACK` (`rc=0`, `manifest_entries_verified=5`, `doctor_exit_code=0`, `rollback_clean_removal=true`, честное elevated-предупреждение) |
| `W3 PrepareWorkspace` | **`PASS`** | `PASS_W3_WORKSPACE_PREPARED` (`w3-rdp`, `96 DPI`, скопированы `WIN11_F1B_CODEX_W3_BRIEF_RU.md` и `W3_TESTER_BRIEF_RU.md`) |
| Корпус курсов МГУ (`20` образцов) | **`PASS`** | `20/20 PASS` (`82.94s`, `0` failed, `0` `nullfont` missing glyphs, все шрифты встроены) |
| `tikzarium-cli.exe doctor` (warm) | **`PASS`** | **`rc=0`**, без override `PATH`: `XeLaTeX`, `pdftoppm`, `pdftocairo`, `miktex-asy 2.88`, `typst 0.15.1 (9dfd3a08)`, оффлайн `CeTZ v0.5.3`, все `7` базовых файлов (`standalone.cls`, `tikz.sty`, `tikzlibrarycalc.code.tex`, `tikzlibrarypositioning.code.tex`, `pgflibraryarrows.meta.code.tex`, `fontspec.sty`, `unicode-math.sty`) и `7` опциональных `.sty` (`asymptote`, `circuitikz`, `tikz-timing`, `chemfig`, `mhchem`, `modiagram`, `siunitx`) = `present` |
| `typst 0.15.1` + `@preview/cetz:0.5.3` (offline) | **`PASS`** | `rc=0`, `smoke-cetz.pdf` = `3 321` B |
| Poppler векторный экспорт (`pdftocairo -svg`) | **`PASS`** | `rc=0`, `smoke-cetz.svg` = `1 664` B (`HAS_SVG_TAG=True`) |
| Poppler растровый экспорт (`pdftoppm -png -r 300`) | **`PASS`** | `rc=0`, `smoke-cetz-300dpi.png` = `6 673` B (`PNG_MAGIC=89-50-4E-47-0D-0A-1A-0A`) |
| `LuaLaTeX` offline (`windows-cyrillic.tex`) | **`BLOCKED` (хост MiKTeX)** | `rc=1`: `lualatex.fmt` на месте (`C:\Users\Admin\AppData\Local\MiKTeX\miktex\data\le\luahbtex\lualatex.fmt`), но отсутствуют **7 разделённых пакетов Oberdiek**: `infwarerr`, `ltxcmds`, `etexcmds`, `kvoptions`, `kvsetkeys`, `kvdefinekeys`, `grfext` (нужны `pdftexcmds.sty` и `epstopdf-base.sty`). **Не дефект TikZarium.** |
| `miktex-asy 2.88` (`build ... --tex none` / `--tex xelatex`) | **`BLOCKED` (хост MiKTeX) + UX-замечание CLI** | **1) Хост MiKTeX (внешняя проблема):** `tikzarium-cli.exe build smoke-xel.asy smoke-xel.pdf --tex xelatex` и **прямой** вызов `asy.exe -noV -f pdf` падают с `error: could not load module 'plain'` (`findtexmf plain.asy` пуст). При явном `-dir C:\Users\Admin\AppData\Roaming\MiKTeX\asymptote` `plain.asy` находится, но **`miktex-asy 2.88` падает с `plain_constants.asy: 73.1: no type of name 'using'`** — несоответствие версий бинарника (`2.88`) и библиотеки модулей (`2.90+`/`3.x`) в Roaming-профиле MiKTeX. `mgs.exe` присутствует (`C:\DevTools\MiKTeX\install\miktex\bin\x64\mgs.exe`). **2) Поведение TikZarium (зафиксировано в бэклог):** на холодном первом запуске `tikzarium-cli.exe build smoke-vec.asy smoke-vec.pdf --tex none` упёрся в фиксированный 5-секундный таймаут `inspect_asymptote_version` (`crates/tikzarium-core/src/asymptote.rs:145`), а `crates/tikzarium-core/src/probe_process.rs:79` вывел вводящее в заблуждение сообщение `TeX discovery child exceeded its deadline` даже при `--tex none`. |

> **Замечание по `shiny239`:** на момент проверки `/ext` заполнен на `98%` (`~6.7 GiB` свободно) — временные каталоги `/ext/temp/*` удалять сразу после каждого прогона.

---

## 4. Требуемые действия владельца на `VM-15971F09-E44` до старта `W3` (изменения вне зоны агента по `AGENTS.md #8–9`)

1. **Доустановить 7 пакетов Oberdiek для офлайн-`LuaLaTeX` (`Блок D.1` `W3`):**
   ```powershell
   miktex packages install infwarerr ltxcmds etexcmds kvoptions kvsetkeys kvdefinekeys grfext
   initexmf --update-fndb
   ```
   *(Подробности добавлены в [WINDOWS_PREREQUISITES_RU.md](../docs/WINDOWS_PREREQUISITES_RU.md) §2.2.)*
2. **Устранить несоответствие версий `miktex-asy 2.88` и Roaming-модулей Asymptote (шаг `05-asymptote-build.png`):**
   - Либо выполнить согласованное обновление бинарника/пакетов `miktex-asy` в MiKTeX (проверить `asy.exe --version` и `findtexmf plain.asy`), либо установить согласованную standalone-сборку Asymptote и задать `TIKZARIUM_ASY`. *(После этого перепроверка кода/пересборка `W0` не требуется.)*
3. **Остановить повторяющиеся блокировки `0xC0000234 STATUS_ACCOUNT_LOCKED_OUT` (SSH `Connection reset`):**
   - Даже при `PasswordAuthentication no` в OpenSSH порт **RDP `3389/tcp` (NLA)** открыт для `0.0.0.0/0`; брутфорс-боты по RDP выбивают лимит `10` попыток / `10` минут на учётной записи `admin`, что временно блокирует и `LsaLogonUser()` в `sshd.exe` при входе по ключу.
   - Рекомендация (выполнить владельцем в PowerShell от Admin, **локально-независимый** идентификатор группы `@FirewallAPI.dll,-28752`, подходит для любой локализации Windows): сначала проверить список затронутых правил (TCP/UDP/Shadow) и убедиться в наличии доступа через консоль гипервизора/VNC и актуальном внешнем IP (во избежание самоблокировки), затем ограничить `-RemoteAddress`:
     ```powershell
     Get-NetFirewallRule -Group "@FirewallAPI.dll,-28752" | Select-Object Name, DisplayName, Enabled, Direction
     # После проверки списка и резервного доступа через консоль/VNC:
     Get-NetFirewallRule -Group "@FirewallAPI.dll,-28752" | Set-NetFirewallRule -RemoteAddress "<ВАШ_IP>/32"
     ```

---

## 5. Готовность `w3-rdp` и запуск локального `OpenAI.Codex` Computer Use

- **Рабочая папка `W3`:** `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-5946b5e\w3-rdp\` (внутри `app\Tikzarium-Studio-Tauri\{tikzarium-studio-tauri.exe,tikzarium-cli.exe}`, `fixtures\{windows-cyrillic.tex,surface-gaussian.tex}`, `evidence\`, `w3-operator-checklist.json`, `W3_INSTRUCTIONS_RU.md`, `WIN11_F1B_CODEX_W3_BRIEF_RU.md`, `W3_TESTER_BRIEF_RU.md`).
- **Привязанный `SourceSha` бинарника:** **`5946b5e3f8c432e95f2a12af34377bd509331556`** (последующий docs-only коммит с этим отчётом и `WINDOWS_PREREQUISITES_RU.md` не меняет бинарник `W0`).
- **Команда для локального `OpenAI.Codex` (в активной RDP `Session 2`):**
  ```text
  Выполни интерактивную приёмку TikZarium Studio v1.1.0 (Ф1B / W3) на этой Windows 11 Pro VM-15971F09-E44 строго по файлу C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-5946b5e\w3-rdp\WIN11_F1B_CODEX_W3_BRIEF_RU.md (SourceSha = 5946b5e3f8c432e95f2a12af34377bd509331556). Не меняй реестр, UAC, PATH, MiKTeX, firewall и службы runner'ов. Пройди все блоки W3 (при заблокированном масштабе RDP поставь BLOCKED_BY_RDP_SCALING и обязательно заверши Блоки C с Microsoft Japanese IME, D.1–D.3 и v1.1.0 01–09), запусти CollectEvidence, сохрани артефакты в w3-rdp\evidence\ и w3-rdp\evidence-v110\ и выведи итоговую сводку PASS/FAIL/BLOCKED с SHA-256 и найденными дефектами.
  ```
