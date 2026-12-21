# Матрица CI (`.github/workflows/`) — актуализировано `2026-12-21`

> **Актуальный статус (`2026-12-21`):** релизы **`v1.0.0`** (`f3a5829a`) и **`v1.0.1`** (`66b80eaf`) выпущены на **`Tauri v2 + Rust`** (`Windows 11 Pro x64`, `96 DPI / 100%`). Цикл `v1.1.0` (`ST-SCI`) идёт на `develop`. В цикле чистки удалены `6` устаревших `egui`-воркфлоу на `Rust 1.91.0` (`i53-b38-live-libraries.yml`, `i57-n2-four-live-x11.yml`, `i61-b42-studio-x11.yml`, `n1-authoring.yml`, `n5-linux-portable.yml`, `qa-hosted-windows-native-gui.yml`), в `.github/workflows/` осталось **12** активных workflow.
>
> *Исторические записи `2026-10-31` / `2026-11-07` ниже сохранены для трассируемости.*

---

## Активные workflow (`.github/workflows/`, 12 файлов)

| Workflow | Класс | Назначение |
| --- | --- | --- |
| `tauri-primary.yml` | `ACTIVE_TAURI` | Сборка, тесты, `clippy` и portable-артефакты `Tauri v2 + Rust` (`windows-portable` + `native-linux`). |
| `tauri-win11-runner-build.yml` | `ACTIVE_TAURI` | Ручная (`workflow_dispatch`) сборка на self-hosted `win11-tikzarium` runner. |
| `ci.yml` | `ACTIVE_SHARED` | Общие проверки Rust workspace (`tikzarium-core`, `tikzarium-extensions`, `tikzarium-cli`) и legacy `egui` compile-check. |
| `qa-matrix.yml` | `ACTIVE_SHARED` | Кроссплатформенная матрица Rust + TeX Live (`ubuntu`, `windows`, `macos`). |
| `qa-miktex-windows.yml` | `ACTIVE_SHARED` | Изолированная проверка `MiKTeX` на Windows (`--disable-installer`). |
| `qa-w3-original-evidence.yml` | `ACTIVE_SHARED` | Проверка контрактов доказательств `W3`. |
| `scientific-142-corpus.yml` | `ACTIVE_SHARED` | Контроль целостности корпуса `Scientific-142 R4`. |
| `maintenance-win-toolchain.yml` | `WINDOWS_MAINTENANCE` | Диагностика Windows toolchain. |
| `qa-selfhosted-winserver.yml` | `WINDOWS_MAINTENANCE` | Исторический Windows Server контур (сохранён для обратной совместимости тестов). |
| `qa-w2b-readonly-wts.yml` | `WINDOWS_MAINTENANCE` | Ручная проверка WTS (cron каждые 30 минут снят `2026-12-19`). |
| `windows-owner-admin-acceptance.yml` | `WINDOWS_MAINTENANCE` | Проверка запуска под доверенным `Administrator` (`Rust 1.100.1`). |
| `windows10-bootstrap-syntax.yml` | `WINDOWS_MAINTENANCE` | Синтаксис и UTF-8 BOM PowerShell-скриптов `scripts/workstation/windows10/`. |

См. также: [scripts/README_RU.md](../scripts/README_RU.md) · [INDEX_RU.md](INDEX_RU.md) · [WINDOWS_1_0_RELEASE_CONTROL_RU.md](WINDOWS_1_0_RELEASE_CONTROL_RU.md) · [TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md](TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md).

---

## Исторический архив W01 / I06 / I10 / I11 (2026-10-31 — 2026-11-07)

| Job | Environment | What it can prove | What it cannot prove |
| --- | --- | --- | --- |
| rust-native / windows-2022 | GitHub-hosted Windows Server x64 | Cargo compilation, unit tests, Clippy and build artifact | That an unsigned GUI binary launches reliably on Windows **10** |
| rust-native / macos-15 | GitHub-hosted Apple Silicon arm64 (host verified) | Cargo compilation, unit tests and ARM64 binary artifact | Correct fonts, file picker, retina preview on user's **M1/M4** hardware |
| xelatex-linux-smoke | Ubuntu 24.04 with TeX Live installed in workflow | Rust CLI invokes XeLaTeX and generates real PDFs from fixtures | Reproducible equality of TeX environment across OSes or full PGF package support |

- PR #9 (`41173898838`), PR #16 (`41173786603`), D07 MiKTeX 25.12 (`41201660165`), post-merge `6d15d863` (`41203529736`, `41203529679`, `41203529698`) сохранены как исторические доказательства.
