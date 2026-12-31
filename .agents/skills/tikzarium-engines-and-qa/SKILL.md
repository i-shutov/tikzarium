---
name: tikzarium-engines-and-qa
description: >-
  Offline-first external engine security contracts, symlink-safe .fls provenance
  rules, Tauri IPC build isolation, УТР technical documentation linting,
  shiny239 remote QA workflows, and honest platform qualification policy for
  TikZarium Studio. Use when touching TeX/Asymptote/Typst/UML/BPMN runners,
  PDF/SVG export, Tauri IPC commands, LaTeX docs, or running QA.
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

## 2. End-to-End Symlink-Safe `.fls` Provenance
- Never certify `dependency_hashes_verified = true` unless the build captured **pre-compile AND post-compile SHA-256 digests** of the canonicalized saved source and every project-local dependency recorded by TeX (`.fls`), rejecting symlink escapes outside `project_root`, intra-project symlinks, and capped/truncated scans (`false`).
- `crates/tikzarium-core` exposes **uncanonicalized** `BuildArtifact.recorded_inputs` (via `parse_fls_with_cwd_preserving_links`) separately from canonicalized `BuildArtifact.dependencies`, allowing `SnapshotProjectBaseline::verify` on telemetry-driver builds (`_tz_driver.tex`) to catch symlink escapes end-to-end and handle `./` / `..` components safely.
- Export of current PDF must reject stale revisions (`builtSource !== source` or stale digest); historical export requires a separate explicit action.
- Diagnostic navigation must map included-file errors to the actual file and remap wrapped telemetry/fragment line numbers back to user coordinates.

## 3. Technical Documentation QA (УТР / GOST R 58049-2017)
- When Russian documentation is requested in **УТР** style, follow `EDITORIAL/skills/controlled-technical-language-utr-ste/SKILL.md`: direct SVO word order, active voice, 1 concept = 1 term glossary, `<= 25` words (descriptions) / `<= 20` words (imperative procedures), `<= 6` sentences per paragraph, zero chancery/nominalizations, and zero `>= 3` genitive noun chains.
- Gate `.tex` manuals with `utr_ste_linter.py` (`0` errors), 2-pass `-no-shell-escape` `xelatex`, `pdffonts` (`100%` embedded fonts), and visual inspection of rasterized PDF pages (`pdftoppm -png`).

## 4. Running QA on `shiny239` (`10.0.1.239`)
1. Always preflight disk (`df -h /ext`), source `/ext/ruser/sandbox/env-tikzarium.sh 2>/dev/null || source /ext/ruser/sandbox/env.sh`, and export:
   `CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_BUILD_JOBS=4`.
2. Staging under `/ext/temp/<id>` uses `mkdir -p` + `chmod -R g+rwX` (never `mktemp -d` or `chmod 700`). Remove session staging dirs immediately after finishing.
3. **Full verification checkpoint:**
   - `bash scripts/shiny239_qa.sh --mode full --job-id <id> --source-sha <40-hex>` — require **`FAILURES=0`** across all 20 steps.
   - `py-playwright scripts/qa_ux_f01_f14_audit.py --workspace ... --out ... --source-sha <40-hex>` — require **`14/14 PASS`**.
   - `py-playwright scripts/qa_ui_ergonomics_metrics.py --app-dir ... --out ... --shots-dir ...` — record BEFORE/AFTER `M1–M5` metrics JSON and inspect rendered PNGs directly.
4. **Tiered iteration:** Use `--mode frontend` or `cargo test -p <crate>` during inner loops, and full `--mode full` at integration/review checkpoints.

## 5. Independent Review & Honest Platform Qualification
- Before declaring non-trivial changes complete, run a fresh read-only reviewer following `review-agent` over the full diff; fix every actionable `P0–P3` finding and re-verify.
- **Honest status reporting:** `shiny239` (Ubuntu 24.04, WebKitGTK/Xvfb, Chromium Playwright) proves Linux/headless parity and regression safety **only**. Never claim Linux/Xvfb passes as native **Windows 11 Pro x64** (`W0/W1/W3/W4`, WebView2/DWM, real IME) or Windows `120/192 DPI` qualification.
- Keep `AGENTS.md` / `docs/ARCHITECTURE.md` / `README.md` operation and IPC counts synced with actual code (`24` `#[tauri::command]` IPC endpoints, `162` canonical Control API ops + `18` aliases).

## 6. Win11 RDP: Keyboard Layout and Hotkey QA
- Run desktop input in the active interactive RDP session, not the non-interactive SSH session. Locate the test Studio window dynamically; verify the foreground PID and the focused child window before sending input. Never reuse saved PID/HWND values.
- To select an installed layout without changing global Windows preferences, load `00000409` (EN) or `00000419` (RU) with `LoadKeyboardLayoutW`, then post `WM_INPUTLANGCHANGEREQUEST` (`0x0050`) with the returned HKL to the focused child window and, when needed, the main window. Obtain the focused GUI thread with `GetGUIThreadInfo` and `GetWindowThreadProcessId`; verify its `GetKeyboardLayout` after the request and immediately before each test. In the 2026-12-30 run the observed HKLs were `0x04090409` and `0x04190419`. A posted request alone is not proof of a switch.
- Send hotkey key-down/up pairs through Win32 `SendInput` using scan codes. Use Unicode input only for test text, not as evidence of keyboard layout. Check delivery, modifiers, active document and DOM focus; preserve event logs as UTF-8. `isTrusted=true` is not proof of a human physical keypress.
- For Ctrl+S use a separate test copy per layout; verify a dirty marker, then exact disk bytes after the intended edit and the cleared dirty state. For Ctrl+F check initial search focus and repeat after returning focus to the editor; verify query preservation and focus return.
- Record source revision, EXE SHA-256, layout/thread readings, test method and artifacts. Do not transfer a PASS or FAIL to a different build. The archived 2026-12-30 run used `b4fd3a2` and demonstrated Ctrl+S in EN/RU and the older repeated-Ctrl+F defect; its event JSON preserves Russian key values in UTF-8 (a console display may misrepresent them), and its HKL readings lack a separate raw log. See `insights/2026-12-30_WIN11_HOTKEY_AUTONOMOUS_DIAGNOSTIC_RU.md` and the archived `native.py` / `input.py` as session-specific examples, not drop-in scripts.
- On 2026-12-30 the `8dd86fd` Win11 run recorded UTF-8 events and HKL around each hotkey; its test adapted click coordinates to `devicePixelRatio=1.25` and waited for the native open dialog to initialize. This targeted run does not qualify Windows scaling generally. See `insights/2026-12-30_WIN11_HOTKEY_8DD86FD_RU.md`.
- For this host, direct SSH and `ProxyJump shiny239` both worked on 2026-12-30 after the user independently verified the server's ED25519 fingerprint. Verify host identity and current routing; do not disable SSH host-key checking or assume old connectivity still applies.
