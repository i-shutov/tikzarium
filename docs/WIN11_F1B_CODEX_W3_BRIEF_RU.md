# Задание локальному Codex (Computer Use): интерактивная приёмка `Ф1B` / `W3` на `VM-15971F09-E44`

**Версия стенда:** Windows 11 Pro x64 (`VM-15971F09-E44`, `178.171.122.151`, `build 26200`) · активный интерактивный сеанс RDP (`Session 2`, `rdp-tcp#0`, `Admin`, `96 DPI / 100%`).  
**Базовые критерии `W3`:** [WIN11_W3_TESTER_BRIEF_RU.md](WIN11_W3_TESTER_BRIEF_RU.md) (блоки A–E: кириллица/латиница + `Undo`, 6 прямых инструментов, `F1`, `windows-cyrillic.tex`, `surface-gaussian.tex`, `XeLaTeX`/`LuaLaTeX`, `Doctor lualatex.fmt OK`, `CollectEvidence`; японский IME исключён решением владельца `2026-12-23`).  
**Среда и движки:**
- `POPPLER_BIN=C:\DevTools\Poppler\current\Library\bin` (`pdftoppm`, `pdftocairo`, `pdfinfo`, `pdffonts`, `pdftotext` — подхватывается студией и скриптами ворот автоматически без изменения `Machine PATH`; при ручном запуске PowerShell допускается `$env:PATH = "$env:POPPLER_BIN;$env:PATH"`).
- `MiKTeX 26.5` (`--disable-installer`, `-no-shell-escape`, `lualatex.fmt` собран, 7 пакетов Oberdiek установлены).
- `Asymptote 3.16` (`TIKZARIUM_ASY=C:\DevTools\Asymptote\current\asy.exe`, `ASYMPTOTE_DIR=C:\DevTools\Asymptote\current`).
- `typst 0.15.1` (`C:\DevTools\PortableCLI\typst.exe`) + оффлайн-кэш `@preview/cetz:0.5.3` и `@preview/oxifmt:1.0.0` в `%LOCALAPPDATA%\typst\packages\preview\`.

> **Жёсткие запреты (`AGENTS.md #8–9`):**
> - Не менять реестр Windows, UAC, `Machine PATH`, настройки MiKTeX (`--disable-installer` должен сохраняться), firewall, службы `actions.runner.*` и `FlowBridge`.
> - Не устанавливать и не обновлять программы/пакеты. Не включать `-shell-escape`.
> - Не подделывать `dpi-120.png` / `dpi-192.png`: если в активном RDP-сеансе переключатель масштаба Windows заблокирован, сохранить снимок заблокированных параметров `blocker-rdp-display.png`, честно оставить `dpi_120_confirmed=false`, `dpi_192_confirmed=false`, `all_steps_confirmed=false`, в `notes` указать `BLOCKED_BY_RDP_SCALING` **и полностью довести до конца Блок C, весь Блок D (D.1–D.3), дополнительный блок `v1.1.0` ниже и `CollectEvidence`**.

---

## 1. Стандартный контур `W3` (`w3-rdp\evidence\`)

Запустите приложение из `<QA_DIR>\w3-rdp\app\Tikzarium-Studio-Tauri\tikzarium-studio-tauri.exe` (при неповышенном запуске в RDP-сессии `Session 2`; дополнительно 1 раз убедитесь, что elevated-запуск показывает честное предупреждение о повышенных привилегиях без падения).

Выполните полностью Блоки **A → B → C → D (D.1, D.2, D.3) → E** из `WIN11_W3_TESTER_BRIEF_RU.md` (с актуальным `SourceSha` из `w3-rdp\w3-operator-checklist.json`):
1. `dpi-96.png` (проверьте 4 темы `Light`/`Paper`/`Dark`/`Midnight`, отсутствие клиппинга шапки).
2. Ввод кириллицы и латиницы + `Ctrl+Z` (`Undo`): японский/CJK IME исключён из обязательных ворот `W3` решением владельца (`2026-12-23`). Проверьте, что при обычной печати кириллицы (`Точка`) и латиницы в редакторе нет дублирования символов, курсор не перескакивает, а `Ctrl+Z` корректно откатывает правку.
3. `windows-cyrillic.tex`: Open → Edit → Undo (`Ctrl+Z`) → Save (`evidence\saved-source.tex`) → Build (`XeLaTeX`) → 6 инструментов (`line`, `arrow`, `rectangle`, `circle`, `node`, `cubic`) + `F1` (`evidence\tools-and-f1.png`) → Export (`evidence\exported.pdf`) → Reopen.
4. `surface-gaussian.tex`: `XeLaTeX` + `LuaLaTeX` (без всплывающего окна консоли), ошибка на строке 7 (`Ошибка (1)` → `К строке 7`, ведущий `\` не обрезан), `Ctrl+F`/`Ctrl+H`/`Ctrl+G` с вкладки `Преамбула`, `D.3.5` Undo полей `PGFPlots` (`width 10cm/11cm`, `height 6cm/7cm` → 2× `Ctrl+Z`), `D.3.6` `Doctor` (`lualatex.fmt OK`, `windows (x86_64)`).
5. Заполните `evidence\w3-operator-checklist.json` строго по факту и запустите:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "<QA_DIR>\kit\scripts\workstation\windows10\Invoke-TikZarium-Tauri-W3-Interactive.ps1" -Action CollectEvidence -OutDir "<QA_DIR>\w3-rdp" -SourceSha "<SOURCE_SHA>"
   ```

---

## 2. Интерактивный smoke `v1.1.0` (`ST-SCI` `Ф1A` + `UX-WS-01`) и `v1.2.0` (`Ф2 ST-UML` / `Ф3 ST-BPMN`) в `w3-rdp\evidence-v110\`

Создайте папку `<QA_DIR>\w3-rdp\evidence-v110\` и сохраните в неё оригинальные артефакты по каждому из 9 шагов:

1. **Однострочный `<header>` и пресет по умолчанию «Научный TikZ» (`UX-WS-01`):** убедитесь, что при `1366×768` / `1440×900` (или доступной ширине RDP) все кнопки шапки помещаются в 1 строку без клиппинга, а полоса вкладок вторичных доменов `Asy`/`Typst`/`UML`/`BPMN` схлопнута (`0 px`) → **`01-shell-sci-tikz.png`**.
2. **Образцы курсов МГУ (`CourseSamplesModal`):** откройте модалку образцов, выберите образец с внешней зависимостью (CSV/DAT), откройте как рабочую копию (исходный эталон не меняется), проверьте отображение SHA-256 зависимости в Инспекторе → **`02-course-samples.png`**.
3. **Публикационный экспорт SVG / PNG 300 DPI:** из актуально собранного PDF выполните экспорт векторного `SVG` (`pdftocairo`) и `PNG 300 DPI` (`pdftoppm`) → **`03-export.svg`**, **`03-export-300dpi.png`**.
4. **Настройка наборов (`⚙ Наборы`):** откройте `WorkspaceToolsetPopover`, переключитесь на пресет «Все инструменты» → убедитесь, что появились вкладки `Asy`, `Typst`, `UML`, `BPMN` → **`04-toolsets-popover.png`**.
5. **Asymptote (`3.16` через `TIKZARIUM_ASY`):** перейдите во вкладку `Asy`, соберите живой пресет в PDF → проверьте рендер, отсутствие всплывающей консоли и диагностики → **`05-asymptote-build.png`**.
6. **Typst / CeTZ (`typst 0.15.1` + оффлайн `@preview/cetz:0.5.3`):** перейдите во вкладку `Typst`, выберите CeTZ-пресет, выполните оффлайн-сборку в PDF → проверьте рендер → **`06-typst-cetz-build.png`**.
7. **UML (`Ф2`, `pgf-umlcd`):** перейдите во вкладку `UML`, проверьте предпросмотр диаграммы классов (без перекрытия подписей связей) и обратимое редактирование `ME-L3` + `Ctrl+Z` → **`07-uml-workbench.png`**.
8. **BPMN (`Ф3` + глобальный `Ctrl+K`):** перейдите во вкладку `BPMN`, проверьте аккуратную обрезку стрелок у границ фигур, затем нажмите **`Ctrl+K`** прямо внутри BPMN (палитра команд должна открываться поверх) → **`08-bpmn-and-ctrlk.png`**.
9. **Сброс набора:** вернитесь в `⚙ Наборы` → нажмите «Научный TikZ» (сброс к умолчанию) и убедитесь, что вторичная полоса доменов снова скрыта.

---

## 3. Короткий промпт для запуска в локальном `Codex` (RDP `Session 2`)

```text
Выполни интерактивную приёмку TikZarium Studio v1.1.0 (Ф1B / W3) на этой Windows 11 Pro VM-15971F09-E44 строго по файлу C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-<SHORT_SHA>\w3-rdp\WIN11_F1B_CODEX_W3_BRIEF_RU.md. Не меняй реестр, UAC, PATH, MiKTeX, firewall и службы runner'ов. Пройди все блоки W3 (при заблокированном масштабе RDP поставь BLOCKED_BY_RDP_SCALING и обязательно заверши Блоки C, D.1–D.3 и v1.1.0 01–09), запусти CollectEvidence, сохрани артефакты в w3-rdp\evidence\ и w3-rdp\evidence-v110\ и выведи итоговую сводку PASS/FAIL/BLOCKED с SHA-256 и найденными дефектами.
```
