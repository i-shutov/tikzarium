# Чекпойнт приёмки и выпуска TikZarium Scientific Studio **`v1.1.0`** (`2026-12-23`, Windows 11 Pro x64 `96 DPI`)

- **Решение владельца:** **`GO`** (`2026-12-23`) на слияние `develop → main` и публикацию аннотированного тега **`v1.1.0`**.
- **Точный SHA собранных бинарников (`W0`):** `857740b3717646212b57aa76f68a4f9526adbc07` (`release: prepare TikZarium Scientific Studio v1.1.0`). Финальный релизный коммит тега `v1.1.0` добавляет **исключительно документацию** (хэши, Run ID, итог smoke) без изменения кода, манифестов, lock-файлов или workflow.
- **Связанные документы:** [RELEASE_NOTES_1_1_0_RU.md](../docs/RELEASE_NOTES_1_1_0_RU.md) · [KNOWN_ISSUES_WINDOWS_1_0_RU.md](../docs/KNOWN_ISSUES_WINDOWS_1_0_RU.md) · [WIN11_V1_1_0_SMOKE_CHECKLIST_RU.md](../docs/WIN11_V1_1_0_SMOKE_CHECKLIST_RU.md) · [Мастер-план](../plans/2026-12-23_POST_W3_UIX_ARCH_AND_V1_1_0_MASTER_PLAN_RU.md).

---

## 1. Подтверждённые гейты и контрольные суммы

| Гейт / артефакт | Значение / статус |
| --- | --- |
| **`shiny239` full QA** (`tikzarium-wavec-20261223`) | **`20/20 = 0`**, `FAILURES=0` (`2m5s`), lock-файлы `sha256sum -c OK` |
| **Независимый `review-agent`** (`5b0c03d1`) | `3/3` замечания по новой документации исправлены до коммита `857740b` |
| **Windows 11 `W0` CI Run** | **`51329715002`** — https://github.com/i-shutov/tikzarium/actions/runs/51329715002 (`15m16s`, `12/12` шагов PASS, `Verify lockfiles untouched` PASS) |
| **Артефакт GitHub Actions** | `tauri-win11-runner-portable-51329715002-1` (`version: "1.1.0"`, `members_verified: 6`, `status: PASS_WINDOWS_PORTABLE_PACKAGE_NOT_PHYSICAL_WIN10`) |
| **ZIP SHA-256** (`4 504 728` B) | `9659c94cb6f8acb871f6d6ffaa3188137a99540e5454809cf8724de77eb341ef` |
| **`tikzarium-studio-tauri.exe` (PE2)** | `046834296f125b9dd27b55481570b022f3641a110ca7bc7215c3fbf0c9db3dd8` |
| **`tikzarium-cli.exe` (PE3)** | `355b32c2292721db47e58da789b74ca1a8c5174838b6a0bf9d325c66acd1e3de` |
| **`MANIFEST.sha256`** | `a6ded23232c098efcf5f01ee6717c31d4dc77b93ad65b9bfb8bd97b04c4e487d` |
| **`W4` (кириллица + пробел, `w4-temp\Тест Пробел`)** | `W4_MANIFEST_VERIFIED=5`, `W4_CLI_DOCTOR_RC=0`, `W4_REMOVED_CLEAN=True` (`C:` свободно `9.00 GB`) |
| **CLI `doctor` (`VM-15971F09-E44`, сессионный `POPPLER_BIN`)** | `CLI_DOCTOR_RC=0` (MiKTeX 26.5, `pdftoppm`/`pdftocairo` без Ghostscript, `Asymptote 3.16`, `Typst 0.15.1` + `@preview/cetz:0.5.3`, все пакеты `present`) |
| **Прицельный Win11 `96 DPI` smoke** | `TikZarium_v1.1.0_857740b_smoke.zip`, SHA-256 `ae615f9b89f3492a11cbe19f8742e6836f6142e5ca01ece2ab1272884f1220d0` |

---

## 2. Итог прицельного smoke (`TikZarium_v1.1.0_857740b_smoke.zip`)

1. **Баннер повышенных привилегий `Administrator` и GUI `Проверка TeX` — `PASS`:**
   - В повышенном окне постоянно виден баннер о режиме «только доверенные документы: это не песочница» (`01-administrator-banner.png`).
   - В GUI `Проверка TeX` получены `Код возврата: 0`, `XeLaTeX 4.18 (MiKTeX 26.5)`, `LuaLaTeX 1.25.7`, `kpsewhich`, `pdftoppm`, `Asymptote 3.16`, `pdftocairo` — **`PRESENT`**, без упоминаний Ghostscript (`01-doctor-top.png`). Дополнительный `doctor-cli.txt`, снятый в момент закрытия окон пользователем (`rc=2`), не подменяет успешные CLI `doctor` (`rc=0` в `w3-rdp` и `W4`) и GUI `Проверка TeX`.
2. **Русская раскладка `ЙЦУКЕН` (`ev.code`) — `PASS` для `Ctrl+K` / `Ctrl+Z` / `Ctrl+Enter`:**
   - Физическое нажатие **`Ctrl+K`** в раскладке RU открыло палитру команд (`02-ctrl-k-ru-physical.png`, видны исправленные `Ctrl+Shift+G` и `Ctrl+Enter`). `Ctrl+Z` и `Ctrl+Enter` отработали корректно.
   - Синтезированные нажатия `Ctrl+F`/`Ctrl+H`/`Ctrl+G`/`Ctrl+S` упирались в ограничение computer-use / перехват WebView и явно помечены в `SMOKE_REPORT_RU.md` как не подтверждающие дефект и требующие только опциональной физической выборочной проверки (`ev.code` покрыт unit-тестами и Playwright-smoke).
3. **Поповер `⚙ Наборы` (`WorkspaceToolsetPopover`) — `PASS`:**
   - Нулевой клиппинг подзаголовка и описаний пресетов, чекбокс **`Показать панель`**, русские профили **`Профиль: Научный TikZ`** → **`Профиль: Все модули`** (`03-popover.png`, `03-all-modules.png`).
4. **Единый шрифт, переименования, уведомления и возврат `BPMN → LaTeX/TikZ` — `PASS`:**
   - Визуально единый чёткий моноширинный `Cascadia Mono` во всех 5 редакторах (`04-{latex,asy,typst,uml,bpmn}-editor.png`), без лишней кнопки `×` во встроенных `Asymptote`/`Typst`, без клиппинга строки доверия `Asymptote`.
   - Подписи **`Генераторы`** и **`PDF-подложка`** активны; тост в правом нижнем углу (`04-toast-bottom-right.png`) не перекрывает вкладки Инспектора.
   - Переключение `BPMN → Научный TikZ → К LaTeX / TikZ` вернуло редактор чисто (`PDF актуален`, без `StudioErrorBoundary`, `04-bpmn-return.png`).

---

## 3. Неизменные честные ограничения и мелкий косметический хвост

- **`120 DPI (125%)` / `192 DPI (200%)`:** **`NOT_RUN / BLOCKED_BY_RDP_SCALING`** (никогда не заявляются как `PASS`).
- **Японский / CJK IME:** исключён из активных ворот `W3` решением владельца `2026-12-23` (историческое свидетельство `v1.0.0` `a878b3ac` сохранено).
- **`UML` (`Ф2`) и `BPMN` (`Ф3`):** `preview / HOSTED_GUI`, скрыты по умолчанию в профиле `Научный TikZ`.
- **Пост-`v1.1.0` бэклог:** физический `W3` на Windows 10 Pro x64, `Authenticode`, пилот `T0–T8`, нативный `U-G3` `10k/100k p95` на Windows 11, `Penrose` (`BLOCKED`), `Linux R4–R5` и `macOS ARM M1/M4`.
- **Мелкая косметика (не блокер):** кнопка `Fit` в превью `Asymptote`, англоязычные названия видов диаграмм (`Class`/`Sequence`/…) в `UML`, при случае физический спот-чек `Ctrl+F/H/G/S` в RU-раскладке.

---

## 4. Следующая исполнимая задача

**Волна D (`ARCH-API-01`)** на ветке `develop`: расширить `crates/tikzarium-cli` и `StudioControlEngine` (`src/domain/studioControlApi.ts`) на все 5 доменов (`LaTeX/TikZ`, `Asymptote`, `Typst/CeTZ`, `UML`, `BPMN`), `WorkspaceToolset`, `Doctor`, `Export`, `CourseSamples` и выделить общий каркас верстаков (`useWorkbenchDocument`, `useWorkbenchShortcuts`, `WorkbenchInlineShell`) поверх `SourceTransactionStore` до старта `Ф4 ST-ENG`.
