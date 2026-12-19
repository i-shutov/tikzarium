# Инсайты: мастерская Asymptote (`.asy`), 3D `import three;`, чистка техдолга и прогон `shiny239` (`v1.1.0` / `ST-SCI`)

**Дата:** `2026-12-19` · **Ветка:** `feat/v1.1.0-asymptote-ui-3d` (база: `feat/v1.1.0-kickoff-and-hygiene` @ `96332c1`, база релиза: `v1.0.1` @ `66b80ea`).  
**Контур проверки:** `shiny239` (Ubuntu 24.04 x86_64, `rustc 1.100.1`, `node v22.23.5`, TeX Live 2023/Debian, Asymptote `2.87`, Xvfb/WebKitGTK).  
**Честный статус:** Linux/Xvfb и статический аудит являются разработческой и регрессионной проверкой, **не** заменой нативной квалификации Windows 11 (`96/120/192 DPI`, WebView2, IME) или Windows 10 `W3`. Версии всех активных манифестов оставлены `1.0.1`; ветка `main` и теги `v1.0.0`/`v1.0.1` не изменялись.

---

## 1. История коммитов (цепочка `96332c1..11f3d76`)

| Коммит | Содержание |
| :--- | :--- |
| `50459c4` | **Волна 1 (техдолг и архитектура):** удалены 8 устаревших workflow/ci файлов, снят отработавший 30-мин cron в `qa-w2b-readonly-wts.yml` (+ тест), обновлены ссылки Rust `1.91.0 -> 1.100.1` / MSRV `1.100`, синхронизированы `apps/tikzarium-studio-tauri/README.md` и комментарии, выделен `StudioChromeBanners.tsx`, лениво загружены `SaveAndBuildModal`, `LibrariesManagerView`, `UxAuditMatrixView`, `EguiNativeBlueprintView`. |
| `08eea55` | **Волна 2 (Asymptote 3D и UI):** добавлен живой 3D-тест (`import three; settings.render=0;`) в `crates/tikzarium-core/src/asymptote.rs`, обновлён `docs/V1_1_0_ASYMPTOTE_PRIMARY_AUDIT_RU.md`, добавлены `.asy`-хелперы `tauriPickAndOpenAsymptoteFile` / `tauriSaveAsymptoteDocument`, созданы `src/domain/asymptoteStudio.ts` (+ тесты) и лениво загружаемый `src/components/AsymptoteWorkbenchModal.tsx`, подключён в `vite.config.ts` (`studio-modals`) и `App.tsx` (кнопка `Asy .asy` и палитра команд). |
| `09833ea` | **Усиление инвариантов (Step 0):** `restoreAsymptoteLineEnding`, `isDiagnosticForActiveAsymptoteBuffer`, `diagnosticFileBadge`, ротация и закрытие сессий `DocumentSessionStore`. |
| `11f3d76` | **Исправления по независимому `review-agent` (`4 P2 + 2 P3`):** нормализация временного `figure.asy` → `None` в `commands.rs::map_asymptote_diagnostics` (+ юнит-тест), защита `handleSave` от устаревшей ротации `docId` и синхронное обновление `liveRef.current.nativePath`, блокировка утечки горячих клавиш `App.tsx` (`if (asymptoteModalOpen) return;`), LF-нормализованный `editorText` в контролируемом `<textarea>` (сохранение нативного стека `Ctrl+Z` для CRLF-файлов и точных байтов при no-op Open/Save), резервирование `sessionSeqRef` до `await`, `Escape` сначала закрывает inline-подтверждение, раскладочно-независимые `ev.code` (`KeyS`/`KeyZ`) и сохранение/возврат фокуса. |

---

## 2. Чистка CI и техдолга

Удалены 8 неиспользуемых файлов (подтверждено независимым поиском — ссылок вне исторических `docs/`/`insights/`/`plans/`/`roadmap/` нет):
- `apps/tikzarium-studio-tauri/ci/tauri-v2-studio.workflow.yml`
- `.github/workflows/b42-studio-x11.yml`
- `.github/workflows/codex-ux2-worker-parser.yml`
- `.github/workflows/figure-font-proof.yml`
- `.github/workflows/i46-b34-dirty-open-x11.yml`
- `.github/workflows/i60-b41-pinned-apply-live-x11.yml`
- `.github/workflows/n1-desktop-smoke.yml`
- `.github/workflows/tauri-migration-bootstrap.yml`

В `.github/workflows/` осталось **18** актуальных workflow. В `.github/workflows/qa-w2b-readonly-wts.yml` убрано 30-минутное `schedule:` (контрактный тест `test_qa_w2b_readonly_wts_workflow.py` обновлён — `5/5 OK`).  
В `.github/workflows/{qa-matrix,qa-miktex-windows,windows-owner-admin-acceptance}.yml` и `apps/tikzarium-studio-tauri/src-tauri/Cargo.toml` версия Rust приведена к `1.100.1` / MSRV `1.100`.

---

## 3. Оптимизация бандла Vite (0 предупреждений, все чанки `< 500 kB`)

| Чанк | До волны 1 (`96332c1`) | После волны 1 (`50459c4`) | Финал (`11f3d76`) | Комментарий |
| :--- | :---: | :---: | :---: | :--- |
| `index-*.js` (eager) | `241.46 kB` | `149.15 kB` (`-38.2%`) | **`150.23 kB`** (`-37.8%`) | Вынесен `StudioChromeBanners`, лениво загружены DevTools/Save/Asymptote модалки |
| `studio-modals-*.js` | — | `390.72 kB` | **`416.99 kB`** | Включён `AsymptoteWorkbenchModal` (запас до лимита `500 kB`) |
| `domain-ledgers-*.js` | `462.39 kB` | `462.39 kB` | **`462.39 kB`** | Без изменений |
| `LibrariesAndUxViews-*.js` | — | `30.81 kB` | **`30.81 kB`** | Выгружено из eager-бандла |
| `EguiNativeBlueprintView-*.js` | — | `63.51 kB` | **`63.51 kB`** | Выгружено из eager-бандла |

Предупреждения Vite (`[INEFFECTIVE_DYNAMIC_IMPORT]` и др.): **`0`**. Время сборки: `~1.0 s` локально.

---

## 4. Asymptote 3D (`import three;`) и эргономика мастерской `.asy`

- **Причина более раннего сбоя 3D:** ошибка `error: could not load module './f3d.asy'` возникала только из-за размещения тестового `f3d.asy` вне `cwd`. После исправления размещения все 4 варианта (`-noglobalread`/`-globalread` × `-tex none`/`-tex xelatex`) с `settings.render=0; import three;` вернули `RC=0` и валидный векторный PDF (`2 834` Б) без побочных файлов в каталоге исходника.
- **Проверка в ядре:** подтест #6 добавлен в `crates/tikzarium-core/src/asymptote.rs::real_asymptote_safe_mode_pdf_and_diagnostics_when_present`.
- **Эргономика и безопасность `AsymptoteWorkbenchModal`:**
  - Доступен из App Bar (`Asy .asy`) и палитры команд; монтируется лениво при первом открытии и сохраняет черновик при закрытии (`Esc`) / повторном открытии.
  - 4 проверенных шаблона (включая `vector-3d-unitcube` и кириллический пример с подсказкой про шрифт `DejaVu Sans` / `Arial`).
  - Явный выбор `-tex` (`XeLaTeX` / `LuaLaTeX` / `Без TeX`) без тихого отката; смена бэкенда инвалидирует летящую сборку и помечает PDF устаревшим.
  - Однострочное честное предупреждение `GPL-3+` / `-safe -noglobalread -noglobalwrite` / не-песочница ОС.
  - Живой бейдж `asymptotePresent` / `asymptoteVersion` с переходом к вкладке `Doctor`.
  - Синхронизированная нумерация строк, `Tab` → 2 пробела, строка:колонка, кликабельные диагностики с защитой от чужих файлов (`./helper.asy`) и поддержкой временной обёртки `figure.asy` на грязном/изменённом файле.
  - Масштаб `Fit / 75% / 100% / 150% / 200%`, сохранение последнего успешного превью с жёлтым баннером устаревания, fail-closed экспорт PDF только при совпадении SHA-256 и `-tex`.
  - Внутренняя inline-плашка подтверждения при замене несохранённых правок шаблоном или другим `.asy` (без блокирующего `window.confirm`).

---

## 5. Результаты верификации `shiny239` и операционный урок

- **Итоговый чистый прогон для `11f3d76cb3408a50d0c17eaf1b1217b55daf342e`:**
  - **`JOB_ID=tikzarium-v110-11f3d76-r2-20261219`** (`/ext/ruser/sandbox/artifacts/tikzarium-v110-11f3d76-r2-20261219/`, `manifest.sha256`: `36` файлов).
  - **`scripts/shiny239_qa.sh`: `17/17 = 0`, `FAILURES=0`** (`frontend_npm_ci`, `frontend_test`, `frontend_lint`, `frontend_build`, `rust_shared_fmt`, `rust_shared_test`, `rust_shared_clippy`, `tauri_rust_fmt`, `tauri_rust_test`, `tauri_rust_clippy`, `tauri_rust_build`, `tauri_xvfb_startup`, `tauri_xvfb_viewports`, `cli_doctor`, `cli_build_quickstart`, `cli_build_cyrillic`, `cli_build_fontspec_math`).
  - `frontend_test`: **`135 passed, 0 failed`**.
  - `rust_shared_test`: включает **`test asymptote::tests::real_asymptote_safe_mode_pdf_and_diagnostics_when_present ... ok`** (с новым 3D-подтестом #6; все наборы зелёные).
  - `tauri_rust_test`: **`31 passed, 0 failed`** + **`4 passed, 0 failed`** (включает новый **`test commands::tests::map_asymptote_diagnostics_strips_temp_wrapper_filename_only ... ok`**).
  - SHA-256 бинарника Tauri (Linux/Xvfb): `37dabd8e1e7cc323891635e7fe7fc8617323a6486636a7f3945c34c189b33264`.
  - Дополнительные проверки: `package_tauri_windows_portable.py --self-test` → `SELF_TEST_PASS`; `qa_ux_f01_f14_audit.py` → `14/14 PASS` (`VERIFIED_STATIC_CODE_AUDIT_ONLY_NOT_WIN10`).
  - Контрактные тесты Python (прогнаны на `09833ea`, файлы не менялись в `11f3d76`): `test_qa_cargo_lock.py` (`8/8 OK`), `test_qa_w2b_readonly_wts_workflow.py` (`5/5 OK`), `test_qa_windows_token.py` (`7/7 OK`).
  - Временные каталоги `/ext/temp/tikzarium-v110-wave-20261219`, `/ext/temp/tikzarium-v110-qa-20261219`, `/ext/temp/tikzarium-v110-11f3d76-r2` удалены (`/ext` свободно `61G`).
- **Операционный урок (`tarfile.TarInfo` + общий `CARGO_TARGET_DIR`):** при создании дельта-архивов через Python `tarfile.TarInfo` по умолчанию ставится `mtime = 0` (`1970-01-01`). На `shiny239` это привело к тому, что Cargo в первом прогоне `11f3d76` пропустил перекомпиляцию `commands.rs` (обнаружено по отсутствию нового теста в `tauri-rust-test.log`). Исправлено в `r2` явным `ti.mtime = int(time.time())`, распаковкой `tar -mxzf` и `touch` изменённых Rust-файлов, после чего `tauri_rust_test` вырос с `30` до `31` и оба новых теста подтверждены в логе. **Рекомендация:** всегда задавать `mtime` в delta-архивах и проверять имена новых тестов в логе прогона.

---

## 6. Независимое ревью `review-agent` и инварианты

- Read-only `research` субагент (`Wave 1-2 Diff Reviewer`) проверил `git diff 96332c1..09833ea` и инварианты `66b80ea..09833ea`:
  - `crates/tikzarium-app/src/**` (замороженный `egui`), `Cargo.lock`, `src-tauri/Cargo.lock`, `package-lock.json`, `/roadmap/**` — **без изменений (`PASS`)**.
  - Все активные манифесты остались на версии **`1.0.1` (`PASS`)**.
  - Удалённые 8 workflow нигде не используются вне архивных документов (`PASS`).
  - Безопасность (`GPL-3+`/не-песочница, fail-closed экспорт PDF, отсутствие XSS/shell) — **`PASS`**.
  - Все 4 `P2` + 2 `P3` замечания по `AsymptoteWorkbenchModal` / `commands.rs` / `App.tsx` устранены в `11f3d76` и повторно верифицированы на `shiny239`.
  - Отдельные перекрёстные заметки на будущее (не регрессия этого среза): `tz_cancel_active_build` отменяет обе активные сборки (`active_build` и `active_asy_build`); `externalChangesByDocRef` в `App.tsx` удерживает запись, если открытый `.asy` изменён извне; `DocumentSessionStore::save_document` сверяет in-memory `baseline_sha256`, а не хэш с диска.

---

## 7. Что честно остаётся открытым (следующие шаги)

1. **Продвижение `develop` и CI-сборка под Windows:** fast-forward `develop` → запуск GitHub Actions `tauri-primary.yml` (`windows-portable` + `native-linux`) и `ci.yml` (`windows-2022` / `macos-15` / `Linux`).
2. **Нативная проверка Windows 11:** ручной `W3` smoke по [WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md](../docs/WIN11_V1_0_1_SMOKE_CHECKLIST_RU.md) и проверка реального `asy.exe` (при наличии) на Windows 11 (`96 DPI`). В данной сессии прямой канал к Win11 VM и авторизованный `gh` CLI отсутствовали.
3. **Растеризованный OpenGL 3D в Asymptote (`settings.render > 0` под headless Xvfb/Mesa)** — отдельная будущая задача `v1.1.0`.
4. **Следующий научный профиль `v1.1.0` (`ST-SCI`):** **`Typst / CeTZ`** (на `shiny239` сейчас `NO_TYPST`; тихая установка запрещена правилами `AGENTS.md`).
5. **Разделение отмены сборок:** отвязать `Стоп` в `AsymptoteWorkbenchModal` от отмены фоновой TikZ-сборки.
6. **Отложенный post-`1.0` бэклог:** Windows `120 DPI (125%)` / `192 DPI (200%)`, физический Windows 10 `W3`, подпись Authenticode, а также более поздние этапы `ST-UML → ST-BPMN → ... → ST-DATA`.
