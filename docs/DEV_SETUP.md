# Development and runtime prerequisites — owner-corrected

> **Актуальный статус (`2026-12-21`, `v1.0.1` на `main` / `v1.1.0` на `develop`):** основной интерфейс — **Tauri v2 + Rust** (`apps/tikzarium-studio-tauri/`). Сборка фронтенда и CLI: `cd apps/tikzarium-studio-tauri && npm ci && npm test && npm run lint && npm run tauri:dev`; CLI: `cargo run --locked -p tikzarium-cli -- doctor`. Для профилей `v1.1.0` дополнительно поддерживаются внешние `asy` (Asymptote), `typst` + локальный оффлайн-кэш `@preview/cetz` и Poppler (`pdftocairo`/`pdftoppm`). Подробности для Windows 11 Pro x64 (`96 DPI`) — в [WINDOWS_PREREQUISITES_RU.md](WINDOWS_PREREQUISITES_RU.md) и [INDEX_RU.md](INDEX_RU.md).

*Историческая справка (`2026-11-07`, эпоха `egui`, сохранена для трассируемости):* **LATEST RELEASE STATUS (2026-11-07):** Windows 1.0 first. Current main 4b79d71a has W0 hosted native/ZIP PASS, W1 personal Server current-user MiKTeX PDF PASS, W2 actual RDP visible native HWND @125% but foreground/F1/PNG BLOCKED, physical Windows10 W3 NOT_RUN, installer/stable W4 BLOCKED. Existing HIGH Administrator is supported with visible trusted-document warning; old non-admin/HIGH restrictions below are historical, not release gates. [Canonical W0–W4](WINDOWS_1_0_RELEASE_CONTROL_RU.md) · [79 problems/solutions](TECHNICAL_INCIDENTS_AND_REMEDIATIONS_RU.md).


Updated 2026-10-31. TikZarium uses TeX; it does not include or reimplement it.

## Runtime on Windows 10 x64

**MiKTeX is installed and maintained independently by the user.** Use its XeLaTeX executable; configure PATH or `TIKZARIUM_XELATEX` with the full executable path. The current environment detector and future prerequisite UI must report the selected executable and distribution/version rather than silently picking another TeX installation.

Install the packages required by the actual project through MiKTeX Console. The basic drawing workflow needs TikZ; standalone examples additionally need their document class, and font examples need fontspec/unicode-math plus the chosen fonts. Package inventory and project `\usepackage`/`\usetikzlibrary` declarations are different states.

MiKTeX may automatically install missing packages depending on its settings. **Required new behavior, to be verified:** ordinary offline TikZarium builds must suppress hidden automatic package downloads using supported invocation-specific MiKTeX options, without modifying global user settings. The MiKTeX XeTeX manual documents `--disable-installer`; verify it with the configured XeLaTeX launcher and distribution. Do not claim this guard is implemented merely because it is documented here.

For the currently external PDF utilities, `pdftoppm` provides raster preview, `pdfinfo` page metadata/navigation, and `pdftotext`/`pdffonts` support glyph and embedded-font QA. Missing tools need explicit diagnostics; PDF production and raster preview are different capabilities. Do not bundle unreviewed binary dependencies.

## Building the application from source

End users of a packaged build do not need Rust or Visual Studio. Developers building Windows binaries need the native MSVC build prerequisites and the Rust toolchain pinned by `rust-toolchain.toml`.

```powershell
xelatex --version
cargo run -p tikzarium-cli -- doctor
cargo run -p tikzarium-cli -- build examples/quickstart.tex quickstart.pdf
cargo run -p tikzarium-app
```

These commands illustrate development use; they are not a report that the user's Win10/MiKTeX host has been tested. Before offline package tests, verify the configured MiKTeX automatic-install policy and the app's invocation guard.

## macOS Apple Silicon

Use an ARM64 application and the user's independently installed XeLaTeX (for example an existing MacTeX/TeX Live environment). Do not replace that installation. Source builds require the native Rust toolchain and Apple developer command-line tools. Configure the executable explicitly when a GUI launch has a different PATH from a terminal.

```sh
rustc -vV
xelatex --version
cargo run -p tikzarium-cli -- doctor
cargo run -p tikzarium-cli -- build examples/quickstart.tex quickstart.pdf
cargo run -p tikzarium-app
```

## Acceptance and troubleshooting

Wrong/missing engine: show selected path and distribution. Missing package: identify the requirement and direct the user to the external manager. Installed-but-unloaded library: offer an explicit undoable preamble edit, not installation. Missing glyph: report it even if XeLaTeX exited zero. Keep the exact PDF and source unchanged when switching GUI themes. Full `.tex` and fragment `.tikz` project/preamble handling must be tested separately; do not imply an arbitrary fragment compiles without a wrapper.

Real Windows 10 + MiKTeX and physical Mac M1/M4 GUI checks remain separate from hosted Windows Server or TeX Live CI. Record versions, exact SHA, actual interaction and screenshots. No TeX download, package mutation or physical acceptance has been performed by this documentation change.

References: https://miktex.org/howto/install-miktex ; https://miktex.org/howto/miktex-console ; https://docs.miktex.org/manual/miktex-xetex.html .
