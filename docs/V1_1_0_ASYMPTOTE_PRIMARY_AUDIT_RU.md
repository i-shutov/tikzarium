# Primary-source аудит профиля **Asymptote** (`v1.1.0` / `ST-SCI`)

**Дата:** `2026-12-19` · **Контур проверки:** `shiny239` (Ubuntu 24.04 x86_64, `ruser`, `/ext/temp/tikzarium-asy-probe*-20261219`).  
**Статус онлайн-проверки последних upstream-версий:** `UNVERIFIED_OFFLINE` (исходящий `search_web` в данной сессии недоступен по таймауту; все факты ниже сняты непосредственно с установленного бинарного файла и пакета на `shiny239`).  
**Статус `Typst / CeTZ` на `shiny239`:** `NOT_INSTALLED` (`which typst` → отсутствует; тихая установка запрещена правилами `AGENTS.md`).

---

## 1. Подтверждённые факты установленной среды (`shiny239`)

| Параметр | Фактический результат | Источник |
| :--- | :--- | :--- |
| Бинарный файл | `/usr/bin/asy` | `which asy` |
| Версия | **`Asymptote version 2.87`** (`V3D`, `WebGL`) | `asy --version` |
| Лицензия основного пакета | **`GPL-3+`** (`LspCpp/*` — `MIT`, `cudareflect/tinyexr/*` — `Syoyo_Fujita`) | `/usr/share/doc/asymptote/copyright` |
| Архитектурное следствие лицензии | **Строго внешний CLI-процесс** (устанавливается пользователем самостоятельно). Код Asymptote **не линкуется** и **не поставляется** в составе TikZarium (`MIT OR Apache-2.0`). | `AGENTS.md #8, #11` |
| LaTeX-пакет | `/usr/share/texmf/tex/latex/asymptote/asymptote.sty` | `kpsewhich asymptote.sty` |
| Связанные инструменты | `xelatex` (TeX Live 2023/Debian), `lualatex` (LuaHBTeX 1.17.0), `gs`, `pdftoppm`, `pdffonts`, `pdftotext` | `which ...` |
| Системный каталог (`sysdir`) | `/usr/share/asymptote` | `asy -e` |
| Профиль Windows 11 (`win11-cloud`) | **`NOT_RUN`** (прямой канал к Win11 VM в текущей сессии не проверялся) | Честное ограничение |

---

## 2. Проверенный контракт запуска и безопасности (`asy` 2.87)

Запуск выполняется строго прямым `argv` (без shell), с временным каталогом вывода `-o <temp_out>/figure` и префиксом `./<filename>` (защита имён, начинающихся с `-`).

### Обязательные флаги
- `-safe` — отключает `system()` (по умолчанию включён, передаётся явно).
- `-noglobalread` — запрещает чтение произвольных файлов вне рабочего каталога и `sysdir`.
- `-noglobalwrite` — запрещает запись вне рабочего каталога / `-o`.
- `-noV`, `-nobatchView`, `-nointeractiveView` — запрещает открытие внешних окон просмотра.
- `-f pdf` — векторный PDF-выход для авторитетной растеризации Poppler `pdftoppm`.
- `-tex <none|xelatex|lualatex>` — явный выбор бэкенда без скрытого отката (`latex`/`pdflatex` не подставляются незаметно).

### Результаты живых проверок на `shiny239`
| Тест | Аргументы / сценарий | Код выхода | Фактический результат |
| :--- | :--- | :---: | :--- |
| 2D `graph` + `xelatex` | `-safe -noglobalread -noglobalwrite ... -f pdf -tex xelatex` | `0` | Векторный `sci.pdf` (`7 254` Б, `227.63×141.73 pt`, шрифты `CMSY10`/`CMR12`/`CMMI12` `emb=yes, sub=yes, uni=yes`). |
| Кириллица + математика (`xelatex`) | `texpreamble("\usepackage{fontspec}\setmainfont{DejaVu Sans}");` | `0` | `cyr.pdf` (`10 973` Б), `DejaVuSans Identity-H emb=yes, uni=yes`, `pdftotext` вернул `Точка A(α)`. |
| `LuaLaTeX` бэкенд + чистота `cwd` | `-tex lualatex -o <temp>/out/figure ./clean.asy` | `0` | `figure.pdf` (`16 975` Б, `Producer: LuaTeX-1.17.0`); в каталоге исходника остался только `clean.asy`. |
| Чистый вектор без TeX | `-tex none` | `0` | `vec.pdf` (`2 776` Б) без запуска TeX. |
| Имя с Unicode и пробелами | `папка с пробелом/рисунок 1.asy` | `0` | `figure.pdf` (`4 858` Б). |
| Имя с ведущим дефисом | `./-badname.asy` | `0` | `dash.pdf` (`2 637` Б). |
| Блокировка `system()` | `system("touch .../pwned");` при `-safe` | `1` | `SAFE_BLOCKED_SYSTEM=YES`: `system() call disabled; override with option -nosafe`. |
| Блокировка внешней записи | `output("/ext/temp/.../escaped.txt")` при `-noglobalwrite` | `1` | `NOGLOBALWRITE_BLOCKED=YES`: `runtime: Write to other directories disabled; override with option -globalwrite`. |
| Попытка `\immediate\write18` | `tex("\\immediate\\write18{touch ...}")` | `1` | `TEX_WRITE18_BLOCKED=YES` (в TeX Live 2023 действует `shell_escape = p`). |
| Формат ошибки | `undefinedSymbol();` на строке 3 | `1` | `./bad.asy: 3.1: no matching variable 'undefinedSymbol'`. |
| 3D `import three;` (`settings.render=0`) | `-safe -noglobalread -noglobalwrite -noV -nobatchView -nointeractiveView -f pdf -tex none` / `-tex xelatex` | `0` | **`PASS`:** векторный `figure.pdf` (`2 834` Б, `unitcube` + `Arrow3`) под обеими политиками `-tex none` и `-tex xelatex`, исходный каталог остался чистым. Более ранняя ошибка `could not load module './f3d.asy'` возникала только из-за размещения тестового `f3d.asy` вне `cwd`. Растеризованный OpenGL 3D (`settings.render > 0` под headless Xvfb/Mesa) остаётся отдельной будущей задачей. |

---

## 3. Честные ограничения безопасности и доверия

1. **`-safe` + `-noglobalread` + `-noglobalwrite` НЕ является песочницей ОС.** Asymptote — Тьюринг-полный язык: код может потреблять CPU/RAM (ограничивается таймаутом и убийством группы процессов `process_group(0)` / `kill -KILL -- -<pgid>` на Unix, `CREATE_NO_WINDOW` + `child.kill()` на Windows).
2. При `-tex xelatex` / `-tex lualatex` сама Asymptote вызывает внешний `xelatex`/`lualatex` и `gs` (в логе `-vv` подтверждён `gs -P -dSAFER ... -c .setsafe`, однако `xelatex` вызывается без явного `-no-shell-escape`, полагаясь на конфигурацию `texmf.cnf`, где в TeX Live 2023 установлен `shell_escape = p`). Поэтому для недоверенных `.asy` политика «только доверенные документы» обязательна.
3. При указании `TIKZARIUM_ASY` путь считается авторитетным: при ошибке или отсутствии файла **нет** скрытого перехода к другому `asy` из `PATH`.
4. При выборе `-tex xelatex` или `-tex lualatex` адаптер обязан явно подтвердить наличие выбранного TeX-движка до запуска `asy` и передать его каталог в начало `PATH` дочернего процесса, не допуская тихого отката к `pdflatex`/`latex`.

---

## 4. Область вертикального среза `v1.1.0` (ME-L2)

- **В текущем срезе `v1.1.0` (реализовано в `crates/tikzarium-core/src/asymptote.rs`, Tauri IPC `tz_render_asymptote` и UI `AsymptoteWorkbenchModal`):**
  - Обнаружение `AsymptoteEnvironment` (`TIKZARIUM_ASY` / `PATH`, read-only `--version` проверка идентичности `Asymptote`).
  - Исполнитель `AsymptoteBuildService` (`-safe -noglobalread -noglobalwrite -noV -nobatchView -nointeractiveView -f pdf -tex <none|xelatex|lualatex> -o <temp>/figure ./<name>`), отмена группы процессов, таймаут, сохранение чистоты `cwd`, опциональная растеризация через Poppler `pdftoppm`.
  - Парсер диагностик `extract_asymptote_diagnostics` (`<file>: <line>.<col>: <msg>` и `error: <msg>`).
  - Unit-тесты и реальные интеграционные тесты `asy` (`2D graph`, кириллица `xelatex`, `lualatex`, `-tex none`, векторный 3D `import three; settings.render=0;`, `-safe` блокирует `system()`, `-noglobalwrite` блокирует внешнюю запись, диагностика строки/колонки).
  - Паспорт рантайма (`tz_runtime_info` → `asymptotePresent`, `asymptoteVersion`) и запись `asymptote` в `tz_doctor_environment` (опциональный, `requiredForRelease: false`).
  - Эргономичная мастерская Asymptote (`.asy`): нативное открытие/сохранение `.asy` (`tz_open_document` / `tz_save_document`), 4 проверенных шаблона, явный выбор `-tex` без тихого отката, честное предупреждение `GPL-3+` / не-песочница, экспорт PDF только для актуального SHA-256 и выбранного `-tex`.
- **Не входит в этот срез (следующие задачи `v1.1.0`):**
  - Визуальное редактирование `.asy` (`ME-L3` / `ME-L4`), растеризованный OpenGL 3D (`settings.render > 0` под headless Xvfb/Mesa), нативная квалификация Windows 11 (`asy.exe` / MiKTeX), а также установка и аудит `Typst / CeTZ` (`NO_TYPST`).
