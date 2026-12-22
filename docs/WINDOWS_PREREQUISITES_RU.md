# Пререквизиты Windows 11 Pro x64 для TikZarium Studio (`v1.0.1` / `v1.1.0` Tauri)

**Назначение:** единый перечень обязательных системных компонентов, пакетов TeX (MiKTeX для `XeLaTeX` и `LuaLaTeX`), шрифтов, утилит Poppler и языковых раскладок для работы и приёмки `W0/W1/W3/W4` на **Windows 11 Pro x64** (`v1.0.1`: `build 22631`; активный стенд `v1.1.0` / `Ф1B`: `VM-15971F09-E44`, `178.171.122.151`, `build 26200`).  
**Связанные документы:** [DEV_SETUP.md](DEV_SETUP.md) · [WINDOWS_1_0_RELEASE_CONTROL_RU.md](WINDOWS_1_0_RELEASE_CONTROL_RU.md) · [WIN11_W3_TESTER_BRIEF_RU.md](WIN11_W3_TESTER_BRIEF_RU.md)

> **Политика доверия (`AGENTS.md #8–9`):** TikZarium **не содержит** встроенный дистрибутив TeX, **не доустанавливает** пакеты в фоне (`--disable-installer`), не включает `shell-escape`, не правит реестр/UAC/системный `PATH` и не переносит системные шрифты. Все компоненты ниже устанавливаются владельцем или администратором стенда заранее до прогона.

---

## 1. Окружение выполнения GUI (`Tauri v2` / WebView2)

1. **ОС:** Windows 11 Pro x64 (`v1.0.1` проверен на `23H2 build 22631`; активный стенд `v1.1.0` / `Ф1B` — `VM-15971F09-E44`, `178.171.122.151`, `build 26200`; в реестре `HKLM\...\CurrentVersion\ProductName` может по-прежнему возвращаться строка `"Windows 10 Pro"`, а `Win32_OperatingSystem.Caption` — `"Microsoft Windows 11 Pro"` / `"Майкрософт Windows 11 Pro"`).
2. **Microsoft Edge WebView2 Runtime:** вечнозелёный системный runtime (`hklm_wow6432node_pv >= 158.0.4370.61`), так как portable-сборка собирается с политикой `webviewInstallMode: "skip"`.
3. **Запуск без повышенных привилегий (рекомендуется для рабочего профиля):** обычная пользовательская сессия без Elevation. При запуске из elevated-токена `Admin` приложение/CLI сохраняет явное предупреждение по `AGENTS.md #9`.

---

## 2. MiKTeX (`XeLaTeX` + `LuaLaTeX`, проверено на `MiKTeX 25.12`)

**Базовое условие:** установленный `MiKTeX` (например, `C:\DevTools\MiKTeX\install\miktex\bin\x64\`) с доступными в `PATH` `xelatex.exe`, `lualatex.exe`, `findtexmf.exe`, `miktex.exe`, `initexmf.exe`. Автоустановка при сборках в TikZarium отключена флагом `--disable-installer`.

### 2.1. Пакеты LaTeX/TikZ (проверяются `M4 Preflight` через `findtexmf`)
- `pgf` (`tikz.sty`) — графика TikZ и библиотеки;
- `pgfplots` (`pgfplots.sty`) — 2D/3D научные графики;
- `fontspec` (`fontspec.sty`) — системные шрифты и кириллица в `XeLaTeX`/`LuaLaTeX`;
- `booktabs` (`booktabs.sty`) — научные таблицы;
- `standalone` — компиляция автономных фигур.

### 2.2. Дополнительно обязательные пакеты MiKTeX для живой работы `LuaLaTeX` (выявлено на `win11-cloud` 2026-12-09 и `VM-15971F09-E44` 2026-12-22)
На чистой или минимальной установке `MiKTeX 25.12` без автоустановки формат `lualatex.fmt` падает с ошибкой `module 'lua-uni-data' not found`, если не установлены Lua-зависимости `expl3` / `luahbtex`.

На эталонной станции `win11-cloud` (`build 22631`) для `LuaLaTeX` потребовались:
- уже присутствовавшие: `luaotfload`, `lualibs`, `l3kernel`, `l3packages`;
- **обязательно доустановленные администратором:** **`lua-uni-algos`**, **`luatexbase`**, **`ctablestack`**.

На стенде `VM-15971F09-E44` (`build 26200`, `2026-12-22`) дополнительно выявлено: сам формат `lualatex.fmt` собирается и запускается, но компиляция автономных фигур `\documentclass[tikz]{standalone}` с `--disable-installer` завершается `rc=1` (`File 'infwarerr.sty' not found`), так как `standalone.cls` → `luatex85.sty`/`pdftexcmds.sty` и `graphicx` → `epstopdf-base.sty` требуют **7 разделённых пакетов Oberdiek**:
**`infwarerr`**, **`ltxcmds`**, **`etexcmds`**, **`kvoptions`**, **`kvsetkeys`**, **`kvdefinekeys`**, **`grfext`**.

Команды подготовки MiKTeX для `LuaLaTeX` (выполнять заранее от владельца MiKTeX):
```powershell
miktex packages update-package-database
miktex packages install lua-uni-algos luaotfload luatexbase lualibs ctablestack
miktex packages install infwarerr ltxcmds etexcmds kvoptions kvsetkeys kvdefinekeys grfext
initexmf --update-fndb
miktex formats build lualatex --engine luahbtex
```

Проверка офлайн-работы (без автодокачки):
```powershell
lualatex --disable-installer -interaction=nonstopmode -halt-on-error -file-line-error -no-shell-escape ./windows-cyrillic.tex
```

### 2.3. Поддерживаемые научные, электрические и химические пакеты LaTeX

Все перечисленные ниже пакеты являются опциональными и **никогда** не доустанавливаются TikZarium автоматически. Экран **Doctor** выполняет только read-only опрос 19 файлов в 4 предметных областях (`plots-physics`, `electrical`, `chemistry`, `math-optics-mech`).

| Группа | Пакет MiKTeX / TeX Live | Проверяемый файл (Doctor) | Примечания |
| --- | --- | --- | --- |
| **Графики / СИ** | `pgfplots` | `pgfplots.sty` | 2D/3D научные графики |
| **Графики / СИ** | `siunitx` | `siunitx.sty` | Единицы СИ и числовые таблицы |
| **Графики / СИ** | `mathtools` | `mathtools.sty` | Расширение `amsmath` для научных формул |
| **Графики / СИ** | `physics` | `physics.sty` | Физические обозначения и дифференциалы |
| **Графики / СИ** | `tikz-dimline` | `tikz-dimline.sty` | Размерные линии на чертежах |
| **Графики / СИ** | `tikz-3dplot` | `tikz-3dplot.sty` | Трёхмерные системы координат |
| **Графики / СИ** | `booktabs` | `booktabs.sty` | Публикационные таблицы |
| **Электрика и ПЛИС** | `circuitikz` | `circuitikz.sty` | Принципиальные электрические схемы |
| **Электрика и ПЛИС** | `tikz-timing` | `tikz-timing.sty` | Временные диаграммы цифровых сигналов / ПЛИС |
| **Электрика и ПЛИС** | `pgf` | `tikzlibrarycircuits.ee.IEC.code.tex` | Библиотека `\usetikzlibrary{circuits.ee.IEC}` |
| **Химия** | `chemfig` | `chemfig.sty` | Структурные химические формулы |
| **Химия** | `mhchem` (+ `chemgreek`) | `mhchem.sty` | Химические уравнения `\ce{...}` (требует `chemgreek`) |
| **Химия** | `modiagram` | `modiagram.sty` | Диаграммы молекулярных орбиталей (окружение `\begin{modiagram}` в нижнем регистре) |
| **Математика / Оптика / Механика** | `tikz-cd` | `tikz-cd.sty` | Коммутативные диаграммы |
| **Математика / Оптика / Механика** | `forest` | `forest.sty` | Деревья и таксономии |
| **Математика / Оптика / Механика** | `tkz-euclide` | `tkz-euclide.sty` | Евклидова геометрия |
| **Математика / Оптика / Механика** | `tikz-optics` | `tikzlibraryoptics.code.tex` | Подключается через `\usetikzlibrary{optics}` (а не `\usepackage{tikz-optics}`) |
| **Математика / Оптика / Механика** | `stanli` | `stanli.sty` | Строительная и теоретическая механика |
| **Математика / Оптика / Механика** | `quantikz` | `quantikz.sty` | Квантовые схемы |
| **Математика / Оптика / Механика** | `tikz-feynman` | *(доп. рекомендация)* | Диаграммы Фейнмана (не опрашивается текущим списком из 19 файлов) |
| **Математика / Оптика / Механика** | `pgfgantt` | *(доп. рекомендация)* | Диаграммы Ганта (не опрашивается текущим списком из 19 файлов) |

Копируемая команда ручной установки всех пакетов в PowerShell (MiKTeX):
```powershell
miktex packages install pgfplots siunitx mathtools physics tikz-dimline circuitikz tikz-timing chemfig mhchem chemgreek modiagram tikz-cd tikz-3dplot forest quantikz tikz-feynman tkz-euclide tikz-optics stanli pgfgantt booktabs
```

---

## 3. Системные шрифты

- Кириллический TrueType/OpenType шрифт **`Arial`** (стандартный системный `arial.ttf`), используемый фикстурой `examples\windows-cyrillic.tex` для доказательства встраивания шрифта и Unicode-маппинга (`ToUnicode` = `yes`, `emb` = `yes`).
- Запрещено копировать системные бинарники шрифтов (`.ttf`/`.otf`) в репозиторий или дистрибутив TikZarium.

---

## 4. Poppler PDF-утилиты

Должны быть доступны в `PATH` или через переменную окружения `POPPLER_BIN` (на стенде `VM-15971F09-E44`: `POPPLER_BIN=C:\DevTools\Poppler\current\Library\bin` без изменения `Machine PATH`, версия `Poppler 26.09.0-0`) для растеризации превью и строгого независимого аудита PDF:
- `pdftoppm.exe` — растеризация первой страницы PDF для подложки и превью;
- `pdfinfo.exe` — проверка структуры PDF и числа страниц;
- `pdftotext.exe` — извлечение текста в UTF-8 (подтверждение читаемости кириллицы `Точка` / `кириллица`);
- `pdffonts.exe` — проверка встраивания шрифтов (`emb=yes`) и наличия таблиц `ToUnicode` (`uni=yes`).

`TikZarium Studio` и скрипты ворот `M4-Gate.ps1` / `W3-Interactive.ps1` выполняют read-only поиск в `POPPLER_BIN` (при отсутствии явного override `TIKZARIUM_PDFTOCAIRO`), предпочитая независимый Poppler утилите `pdftotext.exe` из состава MiKTeX.

### 4.1. Опциональные бинарники `v1.1.0` (Волна D / Ф1B)

Эти утилиты не требуются для базового `XeLaTeX`/TikZ сценария `v1.0.1`, не входят в поставку TikZarium и подключаются только явно пользователем (без автоустановки и silent fallback):

- **`pdftocairo.exe`** (Poppler) — публикационный векторный экспорт эталонного PDF → SVG (поддерживается переменная `TIKZARIUM_PDFTOCAIRO` и `POPPLER_BIN`).
- **`asy.exe` / `miktex-asy.exe`** (Asymptote, лицензия **GPL-3+**) — внешний научный профиль `.asy → PDF` с явным выбором TeX-бэкенда (`xelatex` / `lualatex` / `none`, переменная `TIKZARIUM_ASY`). На стенде `VM-15971F09-E44` установлен `miktex-asy 2.88` (`C:\DevTools\MiKTeX\install\miktex\bin\x64\asy.exe`), однако в текущем состоянии MiKTeX обнаружено несоответствие версий бинарника и библиотеки модулей: `findtexmf plain.asy` пуст, `asy.exe` падает с `error: could not load module 'plain'`, а при явном `-dir C:\Users\Admin\AppData\Roaming\MiKTeX\asymptote` — с `plain_constants.asy: 73.1: no type of name 'using'` (синтаксис более новой версии Asymptote, не поддерживаемый `miktex-asy 2.88`). Для рабочей сборки `.asy` требуется либо синхронное обновление бинарника/пакетов Asymptote в MiKTeX, либо установка согласованной standalone-сборки Asymptote с явным `TIKZARIUM_ASY`. Встроенный `mgs.exe` (Ghostscript MiKTeX) присутствует (`C:\DevTools\MiKTeX\install\miktex\bin\x64\mgs.exe`).
- **`typst.exe`** (Typst) — внешний научный профиль `.typ → PDF` (`ST-SCI`, переменная `TIKZARIUM_TYPST`). На стенде `VM-15971F09-E44` установлен `typst 0.15.1` (`C:\DevTools\PortableCLI\typst.exe`). Для офлайн-сборки диаграмм CeTZ пакеты `@preview/cetz:0.5.3` и зависимость `@preview/oxifmt:1.0.0` должны быть заранее размещены в локальном кэше без сетевого обращения:
  - стандартный путь кэша Windows: **`%LOCALAPPDATA%\typst\packages\preview\cetz\0.5.3\typst.toml`** и **`%LOCALAPPDATA%\typst\packages\preview\oxifmt\1.0.0\typst.toml`** (также проверяются `%APPDATA%\typst\packages`, `TYPST_PACKAGE_CACHE_PATH`, `TYPST_PACKAGE_PATH` и `TIKZARIUM_TYPST_PACKAGE_PATH`).

---

## 5. Пререквизиты интерактивной приёмки `W3` на Windows 11 Pro x64

1. **Настоящий системный IME (`Блок C`):**
   - Обязательно включите в **Параметры → Время и язык → Язык и область** клавиатуру с окном кандидатов и активной композицией: **Microsoft Japanese IME** или **Microsoft Pinyin** (китайский упрощённый).
   - Раскладка `US-International` (*dead keys*) **не формирует** окно кандидатов/подчёркивание композиции и не даёт требуемого артефакта `ime-composition.png`.
2. **Масштабирование DPI (`100% / 125% / 200%`, `Блок B`):**
   - Внутри активной RDP-сессии Windows 11 отключает селектор `Параметры → Система → Дисплей → Масштаб` (*«Параметры дисплея невозможно изменить во время удалённого сеанса»*).
   - Для честной проверки `125%` (`120 DPI`) и `200%` (`192 DPI`) требуется либо **консоль гипервизора (VNC / местный дисплей)**, либо подключение через `.rdp`-файл с клиентским масштабированием (`desktopscalefactor:i:125` / `desktopscalefactor:i:200`, `smart sizing:i:0`, `use multimon:i:0`).

---

## 6. Пререквизиты для локальной сборки Windows portable ZIP из исходников (разработчикам)

Если portable-дистрибутив собирается непосредственно на Windows 11 (помимо GitHub Actions `windows-portable`):
- `Git`, `Python 3.13+`, `Node.js 24.x` + `npm`, `Rust` + `cargo` (toolchain `1.100+`), **Visual Studio Build Tools / MSVC x64 + Windows SDK**.
