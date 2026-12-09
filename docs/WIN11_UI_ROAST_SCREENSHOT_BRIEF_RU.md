# Задание тестировщику: доснять скриншоты UI для тотальной «прожарки» в AI Studio

**Цель:** собрать полный визуальный комплект экранов и модальных окон **TikZarium Studio `0c8d9864`** на Windows 11 Pro x64, чтобы передать его вместе с досье [AI_STUDIO_UX_ROAST_KIT_RU.md](AI_STUDIO_UX_ROAST_KIT_RU.md) в Google AI Studio на комплексный UX/UI-аудит.  
**Стенд:** `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-0c8d9864\w3-rdp\app\Tikzarium-Studio-Tauri\tikzarium-studio-tauri.exe`  
**Масштаб ОС:** обычный `100%` (`96 DPI`) — переключать DPI в RDP **не требуется**.  
**Время выполнения:** ~10–15 минут.

---

## 0. Что УЖЕ есть из прошлых прогонов (повторно снимать не нужно)

Эти экраны уже собраны на `0c8d9864` / `27542349` и войдут в итоговый архив автоматически:
1. Главный экран студии (`Midnight`, 3 панели, PDF + код + инспектор): `w3-rdp\evidence\dpi-96.png`
2. Инструменты + подчёркивание ошибки + `F1` справка: `w3-rdp\evidence\tools-and-f1.png`
3. Ошибка сборки `Сбой(2)` + карточки «Диагностика TeX / PGF» + «Устарел»: `w3-rdp\evidence\w3-01-xelatex-line-7.png`
4. 3D PGFPlots + `LuaLaTeX` + строка поиска `Ctrl+F`: `w3-rdp\evidence\w3-03-lualatex-3d.png`
5. Активная композиция IME + панель поиска: `w3-rdp\evidence\ime-composition.png`
6. Вкладка «Окружение XeLaTeX»: `w3-rdp\evidence\observation-tex-environment.png`
7. Светлая тема (`Light`) + широкое окно и модалка «Мастер экспорта»: уже сохранены локально из прогона №1.

---

## 1. Список недостающих скриншотов (снять в каталог `roast-shots\`)

Создайте каталог **`C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-0c8d9864\roast-shots\`** и сохраните **12 PNG-снимков всего окна Studio** (идеально — в **светлой теме `Light` или `Paper`** для части снимков и **тёмной `Dark`/`Midnight`** для остальных, чтобы AI Studio увидел контраст обеих тем; без ручной обрезки интерфейса):

| № | Файл в `roast-shots\` | Как открыть и что обязательно должно быть в кадре |
| :-: | :--- | :--- |
| **01** | `01-new-doc-modal.png` | Нажмите **`Новый…`** в левом верхнем углу панели документа. Должен быть виден весь диалог создания документа и выбор шаблонов. |
| **02** | `02-workshops-hub.png` | Нажмите **`Мастерские`** (`Ctrl+Shift+T`). Должен быть виден весь хаб мастерских, список пакетов расширений и закрепления `★`. |
| **03** | `03-editor-preamble-tab.png` | Закройте модалку, откройте фикстуру `surface-gaussian.tex` и переключите вкладку редактора на **`Шапка (2)`**. Должен быть виден код преамбулы и контролы шапки. |
| **04** | `04-mode-split-2windows.png` | На левой панели нажмите **`2 окна`**, предварительно построив PDF (`Собрать`). Должны быть одновременно видны и векторный холст, и превью PDF рядом. |
| **05** | `05-mode-onion-skin.png` | На левой панели включите режим **`Калька`** (ползунок прозрачности в активном состоянии, поверх холста наложена полупрозрачная PDF-подложка). |
| **06** | `06-inspector-layers-tab.png` | Переключитесь в светлую тему **`Light`** (через `Меню и тема`), откройте `optics_lens_n1.tex` (или стандартный документ со слоями) и выберите в Инспекторе вкладку **`Слои (N)`**. |
| **07** | `07-command-palette-ctrl-k.png` | Нажмите **`Ctrl+K`**. Снимите открытую палитру команд поверх студии (желательно с введённым запросом, например `pdf` или `pgf`). |
| **08** | `08-menu-theme-dropdown.png` | Нажмите **`Меню и тема`** в правом верхнем углу, чтобы раскрылось выпадающее меню с темами и пунктами настроек. |
| **09** | `09-pdf-manual-modal.png` | Нажмите **`PDF-мануал`** (`Shift+F1`). Должна быть видна открытая модалка оригинального PDF-мануала с навигацией и страницей мануала. |
| **10** | `10-tab-packages-libs.png` | В верхней навигации нажмите **`Пакеты и библиотеки`**. Снимите весь экран этой вкладки. |
| **11** | `11-tab-api-and-tauri-dev.png` | Нажмите вкладку **`Tauri v2`** в верхнем меню (или `API & GitHub`) — важно показать AI Studio, как сейчас выглядят технические вкладки в основном меню пользователя. |
| **12** | `12-compact-1280x720.png` | Вернитесь в **`Рабочая студия`**, измените размер окна приложения примерно до **ноутбучных `1280×720`** (не на весь экран!), откройте строку поиска **`Ctrl+F`** и панель свойств — этот кадр покажет сжатие/наложение шапок и панелей в тесном окне. |

### Бонус (очень желательно для AI Studio): короткое видео рабочего цикла
- **`00-workflow-60s.mp4`** *(45–90 секунд, 15–30 fps, без звука, MP4/H.264):*
  1. Открытие `windows-cyrillic.tex` → 2. Добавление 1 примитива (например, `arrow` + смена параметра в Инспекторе) → 3. Показ статуса `Устарел` → 4. Клик `Собрать` → 5. Проверка превью PDF → 6. Нажатие `F1` и открытие `Экспорт` → закрытие.
  *(Если запись видео неудобна в текущей RDP-сессии — достаточно 12 скриншотов выше.)*

---

## 2. Сборка готового архива для передачи в AI Studio

После снятия 12 PNG-файлов в `C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-0c8d9864\roast-shots\` выполните в PowerShell на `VM-326272` одну команду — она проверит наличие снимков и упакует **единый готовый архив** (новые 12 снимков + лучшие 6 снимков прогона №2 + промпт-досье `AI_STUDIO_UX_ROAST_KIT_RU.md`):

```powershell
$ErrorActionPreference = 'Stop'
$base = 'C:\Users\Admin\Documents\TikZarium-QA\Win11-Tauri-0c8d9864'
$shots = Join-Path $base 'roast-shots'
$ev = Join-Path $base 'w3-rdp\evidence'
$stage = Join-Path $base 'aistudio-pack-staging'
$outZip = Join-Path $base 'TikZarium-AIStudio-UX-Roast-0c8d9864.zip'

if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path (Join-Path $stage 'new-shots'), (Join-Path $stage 'existing-w3-shots') -Force | Out-Null

$expected = @(
  '01-new-doc-modal.png','02-workshops-hub.png','03-editor-preamble-tab.png',
  '04-mode-split-2windows.png','05-mode-onion-skin.png','06-inspector-layers-tab.png',
  '07-command-palette-ctrl-k.png','08-menu-theme-dropdown.png','09-pdf-manual-modal.png',
  '10-tab-packages-libs.png','11-tab-api-and-tauri-dev.png','12-compact-1280x720.png'
)
$missing = @($expected | Where-Object { -not (Test-Path (Join-Path $shots $_)) })
if ($missing.Count -gt 0) { Write-Warning ("Отсутствуют файлы: " + ($missing -join ', ')) }

Get-ChildItem -File $shots | Copy-Item -Destination (Join-Path $stage 'new-shots') -Force
foreach ($f in @('dpi-96.png','tools-and-f1.png','w3-01-xelatex-line-7.png','w3-03-lualatex-3d.png','ime-composition.png','observation-tex-environment.png')) {
  $p = Join-Path $ev $f
  if (Test-Path $p) { Copy-Item -LiteralPath $p -Destination (Join-Path $stage 'existing-w3-shots') -Force }
}
$kit = Join-Path $base 'ui-roast-capture\AI_STUDIO_UX_ROAST_KIT_RU.md'
if (Test-Path $kit) { Copy-Item -LiteralPath $kit -Destination (Join-Path $stage 'AI_STUDIO_UX_ROAST_KIT_RU.md') -Force }

if (Test-Path $outZip) { Remove-Item -Force $outZip }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $outZip
Write-Host ("READY_ZIP: " + $outZip + " (" + (Get-Item $outZip).Length + " bytes)")
```

После этого передайте **`TikZarium-AIStudio-UX-Roast-0c8d9864.zip`** владельцу.
