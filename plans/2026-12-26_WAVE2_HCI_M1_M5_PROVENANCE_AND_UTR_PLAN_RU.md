# Wave 2 Plan: Ruthless Architecture, M1–M5 HCI Ergonomics, Generalized English Skills & УТР Monograph

- **Date:** 2026-12-26
- **Branch:** `develop` (baseline `HEAD = f79e55d`)
- **Scope:** `ST-SCI` enabling foundation & documentation (`ST-DATA` remains `QUEUED_BY_PRIORITY`)
- **Authorized actions:** Intermediate commits and `git push origin develop` (no merge/push to `main`, no tag/version changes)

## 1. Objectives & Audit Targets

1. **Close End-to-End `.fls` Symlink-Safe Provenance (`tikzarium-core` + `tex_underlay.rs`):**
   - Expose `BuildArtifact.recorded_inputs` (uncanonicalized `.fls` paths preserving symlinks) from `crates/tikzarium-core/src/build.rs`.
   - Harden `has_symlink_under_root` in `apps/tikzarium-studio-tauri/src-tauri/src/commands/tex_underlay.rs` for `.` and `..` components, remove `#[allow(dead_code)]`, and wire `SnapshotProjectBaseline::verify` for `compile_from_saved && used_driver`.
   - Add unit + real-XeLaTeX integration tests covering clean relative `./curve.dat`, symlink escape outside `project_root`, intra-project symlink, and post-capture mutation.
2. **Unify & Generalize Project Skills in English (`.agents/skills/**`):**
   - Upgrade `ui-ergonomics-metrics` (+ `references/hci-models-and-formulas.md`) to the full `M1–M5` quantitative framework (`D_diag`, `R_dir`, `28×28 px` desktop target floor, `N_scroll`, AOI scanpath `L_scan`/`S_mean`/`R_back`, `d_coupled <= 240 px`, `hullRatio`, `overflowX == 0` at `1440×900`, `1360×820`, `1280×800`, `1024×640`, `720×900`).
   - Enrich `tikzarium-architecture-cst` and `tikzarium-engines-and-qa` with Clean-TikZ CST, Tier 1/2 geometry, `CanvasSelectionQuickBar`, end-to-end `.fls` provenance, УТР linting gate, and honest platform qualification boundaries.
3. **M1–M5 Quantitative Ergonomics Overhaul (Studio Canvas, Catalogs & Doctor):**
   - **Desktop fine-pointer floor `>= 28×28 px`** (`index.css` `@layer base`, `.tz-btn`, `.tz-btn-primary`, toolbar/rail controls).
   - **Canvas Selection Quick-Bar (`CanvasSelectionQuickBar.tsx`)**: reduce Canvas Selection ↔ Quick Action `d_coupled` from `~869 px` to `< 180 px` (quick stroke color, stroke width, duplicate, jump-to-line, delete for `OwnedPrimitive`, Clean-TikZ, and Package objects).
   - **Inline `[▷ Собрать]` / `[↻ Обновить]` CTA** directly inside `pdf-underlay-controls` when PDF is `absent` or `stale`, cutting `PDF-подложка` ↔ Build `d_coupled` from `~951 px` to `< 24 px`.
   - **Catalogs, Search & Doctor (`CourseSamplesModal`, `StudioWorkshopsHubModal`, `LibrariesAndUxViews`, `ConnectionsAuditView`)**: eliminate `space-between` filter scattering, add 1-click inline `×` clear + `Сбросить` chips + `tabular-nums` match counters, clickable row previews, `ArrowUp`/`ArrowDown` stepping, and prominent `[← В студию]` button in Doctor.
4. **Rewrite Technical Monograph Strictly in УТР (`ГОСТ Р 58049-2017`):**
   - Rewrite `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex` using `EDITORIAL/skills/controlled-technical-language-utr-ste/SKILL.md` rules: SVO direct word order, active voice, 1 concept = 1 term glossary, `<= 25` words (descriptions) / `<= 20` words (imperative procedures), `<= 6` sentences per paragraph, zero chancery/nominalizations, zero `>= 3` genitive noun chains.
   - Verify `0` errors via `EDITORIAL/tools/utr_ste_linter.py`, compile 2-pass XeLaTeX on `shiny239`, confirm `100%` embedded fonts (`pdffonts`), and inspect rasterized pages visually.

## 2. Multi-Agent Disjoint File Ownership

| Owner | Exclusive Paths |
| --- | --- |
| Lead Agent | `plans/2026-12-26_WAVE2_*`, `insights/2026-12-26_WAVE2_*`, `.agents/skills/**`, `src/domain/ergonomicsMetrics.{ts,test.ts}`, `scripts/qa_ui_ergonomics_metrics.py`, `src/index.css`, `src/components/CanvasStage.tsx`, `src/App.tsx`, `docs/INDEX_RU.md`, compiled `.pdf` |
| Subagent A (`Rust Provenance & Core Engineer`) | `crates/tikzarium-core/src/build.rs`, `apps/tikzarium-studio-tauri/src-tauri/src/commands/tex_underlay.rs` |
| Subagent B (`Catalog, Search & Doctor Ergonomics Engineer`) | `src/components/CourseSamplesModal.tsx`, `src/components/StudioWorkshopsHubModal.tsx`, `src/components/LibrariesAndUxViews.tsx`, `src/components/ConnectionsAuditView.tsx` |
| Subagent C (`Canvas Selection Quick-Bar Engineer`) | `src/components/canvas/CanvasSelectionQuickBar.tsx`, `src/components/canvas/CanvasSelectionQuickBar.test.tsx` |
| Subagent D (`УТР LaTeX Monograph Author`) | `docs/TIKZ_PGF_SEMANTICS_AND_STUDIO_SUPPORT_RU.tex` |

## 3. Verification Gates & Honesty Disclosures

- `ergonomicsMetrics.test.ts` + `CanvasSelectionQuickBar.test.tsx` + full Vitest/ESLint/`tsc -b`/Vite bundle (`< 500 kB`, `0` warnings).
- `BEFORE` (`f79e55d`) vs `AFTER` quantitative `M1–M5` JSON + PNG screenshots across 5 viewports (`1440×900`, `1360×820`, `1280×800`, `1024×640`, `720×900`) and 6 journeys (`J1`–`J6`).
- `utr_ste_linter.py` (`0` errors) + 2-pass XeLaTeX build + `pdffonts` `100%` embedded + visual page PNG audit.
- `scripts/shiny239_qa.sh --mode full` (`20/20 = 0`, `FAILURES=0`) + `scripts/qa_ux_f01_f14_audit.py` (`14/14 PASS`).
- Fresh read-only `review-agent` over `f79e55d..HEAD` with all `P0–P3` findings resolved.
- **Honest scope disclosure:** `shiny239` (Ubuntu 24.04 x86_64, Xvfb/WebKitGTK, Chromium Playwright) verifies Linux/headless parity only — it does **not** substitute for native Windows 11 Pro x64 (`W0/W1/W3/W4`) or `120/192 DPI` qualification. DOM AOI scanpath metrics are geometric approximations, not camera-based eye-tracking fixations.
