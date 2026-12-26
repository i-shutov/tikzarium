---
name: tikzarium-engines-and-qa
description: >-
  Offline-first external engine security contracts, provenance rules, Tauri IPC
  build isolation, shiny239 remote QA workflows, and honest platform
  qualification policy for TikZarium Studio. Use when touching TeX/Asymptote/
  Typst/UML/BPMN runners, PDF/SVG export, Tauri IPC commands, or running QA.
---

# TikZarium Engine Security, Provenance & QA Workflow

## 1. Offline-First & External Engine Security
- **Direct `argv` invocation only**, bounded logs/memory (`MAX_PUBLICATION_EXPORT_BYTES = 32 MiB`), child-process-tree cancellation (`killpg` / `taskkill /T /F`), explicit engine choice (never silent fallback between `XeLaTeX` and `LuaLaTeX`; preserve cases `65/68/86` as explicit LuaLaTeX).
- **TeX (`XeLaTeX` / `LuaLaTeX`):** Always pass `-no-shell-escape` and `--disable-installer`. Never bundle a second TeX distribution, auto-install packages, or modify global TeX settings.
- **Rasterization / SVG:** Poppler-only (`pdftoppm` / `pdftocairo`). **Ghostscript (`gs`) fallback is removed.** Surface real Poppler `error_ru` messages on failure and fail closed (`ok: false`). Audit exported SVGs against active scripts/remote loads.
- **Secondary engines:**
  - *Asymptote:* `-safe -noglobalread -noglobalwrite`, explicit `-tex` backend.
  - *Typst/CeTZ:* fail-closed offline `@preview/*` cache verification; no runtime downloads.
  - *UML (`preview / HOSTED_GUI`):* gate negative test demos behind `devtoolsEnabled`; handle Save-dialog cancel without fake success toasts.
  - *BPMN (`preview / HOSTED_GUI`):* isolate builds in dedicated `active_bpmn_build: Arc<BuildService>` so cancelling BPMN never cancels `.tex`; fail closed on SVG export if **either** client TS validation **or** native Rust validation (`nativeResult.ok === false`) rejects the current XML revision.
- **Fonts:** Never copy or redistribute user font binaries in repo or tests. Use portable `\IfFontExistsTF` system font fallbacks (e.g., `Noto Serif`/`DejaVu Serif`, `Noto Sans`/`DejaVu Sans`, `DejaVu Sans Mono`).

## 2. Provenance & Dependency Hash Honesty
- Never certify `dependency_hashes_verified = true` unless the build captured **pre-compile AND post-compile SHA-256 digests** of the canonicalized saved source and every canonicalized project-local dependency recorded by TeX (`.fls`), rejecting symlink escapes outside `project_root` and marking capped/truncated scans incomplete (`false`).
- Export of current PDF must reject stale revisions (`builtSource !== source` or stale digest); historical export requires a separate explicit action.
- Diagnostic navigation must map included-file errors to the actual file and remap wrapped telemetry/fragment line numbers back to user coordinates.

## 3. Running QA on `shiny239` (`10.0.1.239`)
1. Always preflight disk (`df -h /ext`), source `/ext/ruser/sandbox/env-tikzarium.sh 2>/dev/null || source /ext/ruser/sandbox/env.sh`, and export:
   `CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_BUILD_JOBS=4`.
2. Staging under `/ext/temp/<id>` uses `mkdir -p` + `chmod g+rwX` (never `mktemp -d` or `chmod 700`). Remove your session staging dirs immediately after finishing.
3. **Full verification checkpoint:**
   - `bash scripts/shiny239_qa.sh --mode full --job-id <id> --source-sha <40-hex>` — require **`FAILURES=0`** across all 20 steps (frontend `npm ci`/test/lint/build/Playwright smoke, shared Rust fmt/test/clippy, Tauri Rust fmt/test/clippy/build, Xvfb startup/viewports, CLI doctor/build/PDF audit, `cargo_target_gc`).
   - `py-playwright scripts/qa_ux_f01_f14_audit.py --workspace ... --out ... --source-sha <40-hex>` — require **`14/14 PASS`**.
   - `py-playwright scripts/qa_ui_ergonomics_metrics.py --app-dir ... --out ...` — record BEFORE/AFTER metrics JSON and inspect rendered PNGs directly.
4. **Tiered iteration:** Use `--mode frontend` or `cargo test -p <crate>` during inner loops, and full `--mode full` at integration/review checkpoints.

## 4. Independent Review & Honest Platform Qualification
- Before declaring non-trivial changes complete, run a fresh read-only reviewer following `review-agent` over the full diff; fix every actionable `P0–P3` finding and re-verify.
- **Honest status reporting:** `shiny239` (Ubuntu 24.04, WebKitGTK/Xvfb, Chromium Playwright) proves Linux/headless parity and regression safety **only**. Never claim Linux/Xvfb passes as native **Windows 11 Pro x64** (`W0/W1/W3/W4`, WebView2/DWM, real IME) or Windows `120/192 DPI` qualification.
- Keep `AGENTS.md` / `docs/ARCHITECTURE.md` / `README.md` operation counts and IPC endpoint counts strictly synced with actual code (`24` `#[tauri::command]` IPC endpoints, `162` canonical Control API ops + `18` aliases).
