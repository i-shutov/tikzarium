# Win11 WebView2 · именованные точки calc и диагностика шрифтов

**PASS (`NATIVE_PLATFORM`).** Сборка `47f30e317e81a07e59c427acd4969446c4c610b1`, `dev/custom-protocol`, с вшитым production-фронтендом. SHA-256 EXE `1101384724219d7a7b5e18c5b79d6b1543a3db2b9a93ed71ec2ce4d54f90bac8`. Win11 Pro 26200, WebView2 `159.0.4402.78`, RDP Session 2, CSS viewport 1440 × 900. Cargo завершился с кодом 0.

- **`SC-PATH-005`.** Клик по штриху выбрал путь с `($(A)!0.25!(B-1)$)`. Инспектор изменил коэффициент на `0.75`, сохранил оба объявления `\coordinate` и остальные байты файла. Save предшествовал штатному Build. Растр свежего PDF изменился. Один Undo, Save и повторный Build восстановили исходник и растр побайтно.
- **`SC-BUILD-007`.** Штатный Build точного SCI142 SV-006 вернул свежий одностраничный PDF и два предупреждения `Missing character: There is no ; in font nullfont!`. Ответ IPC содержал уровень warning и пустые поля файла и строки. В Studio одновременно видны актуальный PDF и `TEX-WARN`. На другой проверке Poppler подтвердил 142/142 PDF со встроенными используемыми шрифтами. [Сверка шрифтов SCI142](evidence/2026-12-31-functional-curves-axis/SCI142-Win11-font-embedding.json).

Сверены четыре отдельных результата Build и 39 записей манифеста. Разовое задание завершилось с кодом 0 и удалено. SHA-256 архива `882858b154f618bfe7a3fcb08fa171f81de9598963623bac2d6aea0f7939fb37`. [Нативный сценарий, PDF, диагностика и кадры](evidence/2026-12-31-functional-curves-axis/Win11-WebView2-47f30e3.zip).
