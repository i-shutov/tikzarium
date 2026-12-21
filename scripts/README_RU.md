# Карта скриптов (`scripts/README_RU.md`)

Актуализировано: **`2026-12-21`**.

## 1. Активные скрипты QA, корпуса и упаковки (`Tauri v2 + Rust`)

- `scripts/shiny239_qa.sh` — основной конвейер регрессионной проверки (`17` шагов: frontend, Rust core/extensions/cli, Tauri Rust, Xvfb startup/viewports, CLI PDF audit, `manifest.sha256`).
- `scripts/qa_courses_tikz_corpus.py` и `scripts/import_courses_tikz_corpus.py` — импорт и проверка `20` минимальных образцов из 5 курсов МГУ (`fixtures/courses-tikz/`).
- `scripts/qa_ux_f01_f14_audit.py` — статический и runtime-аудитор `UX-F01…F14`.
- `scripts/qa_tauri_startup.py`, `scripts/qa_tauri_ui_viewports.py`, `scripts/qa_tauri_g3_bench.py`, `scripts/qa_tauri_visual_guide.py` — проверки Tauri/WebKitGTK под `Xvfb`.
- `scripts/qa_shiny239_corpus.py` — прогон `SCI142` / `AT4` на `shiny239`.
- `scripts/package_tauri_windows_portable.py` — сборка и `--self-test` portable ZIP для Windows x64 (`Tauri`).
- `scripts/package_n5_preview.py` — **сохранён в корне**, так как активно вызывается из `.github/workflows/ci.yml` (`check_binary` / упаковка).
- `scripts/workstation/windows10/` — PowerShell-скрипты нативного Windows 11/10 `W0–W4` (`Invoke-TikZarium-Tauri-M4-Gate.ps1`, `Invoke-TikZarium-Tauri-W3-Interactive.ps1` и др.).
- `scripts/tests/` и `scripts/tools/` — активные Python unit/contract тесты CI и документации.

## 2. Архивные скрипты (`scripts/archive/`)

Перенесены `2026-12-21` после удаления 6 устаревших `egui`-воркфлоу (`i53`, `i57`, `i61`, `n1-authoring`, `n5-linux-portable`, `qa-hosted-windows-native-gui`). Ни один активный workflow `.github/workflows/*.yml` и `shiny239_qa.sh` на них не ссылается.

- `scripts/archive/qa_{i46_dirty_open,i53_live_libraries,i57_four_libs,i60_b41_inspector,i61_b42_studio,b42_studio,n2_studio,r1_dirty_close,r3_native_picker}_x11.py` — исторические X11-драйверы замороженного `egui`.
- `scripts/archive/tests/` — соответствующие им модульные тесты (`test_qa_i46_*`, `test_qa_i53_*`, `test_qa_i57_*`, `test_qa_i60_*`, `test_qa_i61_*`, `test_qa_n1_desktop.py`, `test_qa_n2_four_libs.py`, `test_linux_release_candidate.py`).
