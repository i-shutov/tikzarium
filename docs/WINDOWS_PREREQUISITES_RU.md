# Пререквизиты Windows 11 Pro x64 для TikZarium Studio (`v1.0.0` Tauri)

**Назначение:** единый перечень обязательных системных компонентов, пакетов TeX (MiKTeX для `XeLaTeX` и `LuaLaTeX`), шрифтов, утилит Poppler и языковых раскладок для работы и приёмки `W0/W1/W3/W4` на **Windows 11 Pro x64** (`build 22631`).  
**Связанные документы:** [DEV_SETUP.md](DEV_SETUP.md) · [WINDOWS_1_0_RELEASE_CONTROL_RU.md](WINDOWS_1_0_RELEASE_CONTROL_RU.md) · [WIN11_W3_TESTER_BRIEF_RU.md](WIN11_W3_TESTER_BRIEF_RU.md)

> **Политика доверия (`AGENTS.md #8–9`):** TikZarium **не содержит** встроенный дистрибутив TeX, **не доустанавливает** пакеты в фоне (`--disable-installer`), не включает `shell-escape`, не правит реестр/UAC/системный `PATH` и не переносит системные шрифты. Все компоненты ниже устанавливаются владельцем или администратором стенда заранее до прогона.

---

## 1. Окружение выполнения GUI (`Tauri v2` / WebView2)

1. **ОС:** Windows 11 Pro x64 (проверено на `23H2`, `build 22631`, где `HKLM\...\CurrentVersion\ProductName` может по-прежнему возвращать строку `"Windows 10 Pro"`, а `Win32_OperatingSystem.Caption` — `"Майкрософт Windows 11 Pro"`).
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

### 2.2. Дополнительно обязательные пакеты MiKTeX для живой работы `LuaLaTeX` (выявлено на `win11-cloud` 2026-12-09)
На чистой или минимальной установке `MiKTeX 25.12` без автоустановки формат `lualatex.fmt` падает с ошибкой `module 'lua-uni-data' not found`, если не установлены Lua-зависимости `expl3` / `luahbtex`.

На эталонной станции `win11-cloud` (`build 22631`) для `LuaLaTeX` потребовались:
- уже присутствовавшие: `luaotfload`, `lualibs`, `l3kernel`, `l3packages`;
- **обязательно доустановленные администратором:** **`lua-uni-algos`**, **`luatexbase`**, **`ctablestack`**.

Команды подготовки MiKTeX для `LuaLaTeX` (выполнять заранее от владельца MiKTeX):
```powershell
miktex packages update-package-database
miktex packages install lua-uni-algos
miktex packages install luaotfload
miktex packages install luatexbase
miktex packages install lualibs
miktex packages install ctablestack
initexmf --update-fndb
miktex formats build lualatex --engine luahbtex
```

Проверка офлайн-работы (без автодокачки):
```powershell
lualatex --disable-installer -interaction=nonstopmode -halt-on-error -file-line-error -no-shell-escape ./windows-cyrillic.tex
```

---

## 3. Системные шрифты

- Кириллический TrueType/OpenType шрифт **`Arial`** (стандартный системный `arial.ttf`), используемый фикстурой `examples\windows-cyrillic.tex` для доказательства встраивания шрифта и Unicode-маппинга (`ToUnicode` = `yes`, `emb` = `yes`).
- Запрещено копировать системные бинарники шрифтов (`.ttf`/`.otf`) в репозиторий или дистрибутив TikZarium.

---

## 4. Poppler PDF-утилиты

Должны быть доступны в `PATH` (или в каталоге MiKTeX `miktex\bin\x64\`) для растеризации превью и строгого аудита PDF:
- `pdftoppm.exe` — растеризация первой страницы PDF для подложки и превью;
- `pdfinfo.exe` — проверка структуры PDF и числа страниц;
- `pdftotext.exe` — извлечение текста в UTF-8 (подтверждение читаемости кириллицы `Точка` / `кириллица`);
- `pdffonts.exe` — проверка встраивания шрифтов (`emb=yes`) и наличия таблиц `ToUnicode` (`uni=yes`).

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
