---
name: ui-ergonomics-metrics
description: >-
  Evaluate and optimize graphical user interface ergonomics using the unified
  M1-M5 quantitative Human-Computer Interaction (HCI) framework: pointer travel
  and direction reversals (D_px, D_diag, R_dir), Fitts's Law and Steering Law
  with desktop 28x28 px / touch 44x44 px target floors, KLM-GOMS action cost,
  DOM AOI visual scanpath / coupled-pair gaps / convex-hull compactness,
  Hick-Hyman choice entropy, Tullis alignment entropy, and multi-viewport
  overflow audits. Use when auditing layouts, comparing before/after UI
  redesigns, or enforcing quantitative ergonomics gates.
---

# Quantitative UI & Visual Ergonomics (`M1–M5`)

Measure interface usability with reproducible geometry and cognitive models instead of subjective impressions alone. Pair every quantitative probe with visual inspection of rendered screenshots across realistic viewports (`1440×900`, `1360×820`, `1280×800`, `1024×640`, and `720×900` for 200% zoom).

For exact equations, constants, helper pseudocode, and citations, read [hci-models-and-formulas.md](./references/hci-models-and-formulas.md).

## Unified `M1–M5` Metric Families

### `M1` — Pointer Travel ("Mouse-Kilometers")
- Track cumulative Euclidean travel `D_px` (and physical `D_mm` at 96 DPI CSS reference).
- Compute viewport-normalized travel `D_diag = D_px / hypot(W_vp, H_vp)`:
  - Single-screen triage / filter / inspect journey: target `<= 1.2` diagonals.
  - Master-detail inspect + primary action: target `<= 0.8` diagonals.
- Count corner-to-corner direction reversals `R_dir` (consecutive hops `>= 300 px` turning `> 90°`, i.e., `cos θ < 0`). Target `R_dir = 0`.

### `M2` — Fitts's Law, Steering Law & Target-Size Floors (ISO 9241-9 / ISO 9241-411)
- Compute 2D ray-AABB directional effective width `W_eff` along the approach vector and Shannon Index of Difficulty `ID = log2(D / W_eff + 1)`.
  - Frequent actions: target `ID <= 4.5 bits`; flag `> 5.5 bits`.
- Model constrained drags/sliders with Accot-Zhai Steering `ID_steer = L / W`.
- Enforce interactive hit-box floors (excluding inline prose links):
  - **Desktop fine pointer:** target `>= 28×28 px`.
  - **Touch / coarse pointer:** `>= 44×44 px`.
  - **WCAG 2.2 SC 2.5.8 AA hard floor:** `>= 24×24 px` (`sub24Count == 0`).

### `M3` — Interaction Depth & KLM-GOMS Execution Time
- Count explicit clicks `N_clicks` (`0` passive triage, `1` row/object inspect or inline clear/reset, `2` guarded irreversible mutation), keyboard↔mouse homing switches `N_homing`, keystrokes `N_keys`, and scroll-before-act steps `N_scroll` (`rect.bottom > H_vp || rect.top < 0`).
- Sum Card-Moran-Newell `T_KLM` using standardized operators (`t_P = 0.10 + 0.15·ID s` or baseline `0.10 + 0.10·ID s` — keep one constant set consistent between BEFORE and AFTER comparisons, `t_click = 0.10 s` / `t_B = 0.20 s`, `t_K = 0.20 s`, `t_H = 0.40 s`, `t_M = 1.20 s`, `t_scroll = 0.50 s`). Report system response time `R` separately.

### `M4` — Visual Scanpath & Ocular Ergonomics ("Eye Wandering")
- Approximate perceptual scan cost from ordered DOM Areas of Interest (AOIs):
  - Total scanpath length `L_scan`, mean saccade amplitude `S_mean`, and visual angle `θ` at a `600 mm` desktop viewing distance (`foveal <= 2°`, `parafoveal <= 5°`, `near peripheral <= 15°`, `head-sweep risk > 15°`).
  - Backward gaze regressions `R_back` (`Δx < -0.25·W_vp` or `Δy < -0.15·H_vp`).
  - **Coupled-pair Euclidean gap `d_coupled`:** distance between semantically paired elements (selection ↔ quick action bar, mode toggle ↔ build trigger, search ↔ clear/reset/count, plot ↔ legend). Target `<= 240 px`; flag `> 350 px`.
  - **Convex-hull compactness `ρ_hull = A_hull / (W_vp · H_vp)`** over active task AOIs (Andrew's monotone chain). Lower ratio indicates tighter spatial locality.
- Always state explicitly that DOM AOI scanpath metrics are **geometric approximations**, not camera-based eye-tracking fixations.

### `M5` — Choice Entropy, Fold Budget & Alignment Stability
- Compute Hick-Hyman choice load `H_z = log2(n_z + 1)` per functional cluster (`<= 7` ungrouped choices in primary bars) and additive `H_total = Σ H_z`.
- Track persistent chrome area ratio `R_chrome <= 0.28` and above-the-fold data/control visibility.
- Compute Tullis 4px alignment-grid Shannon entropy `H_align = H_x + H_y`, enforce `font-variant-numeric: tabular-nums` on live counters/coordinates, and require `overflowX == 0` at every tested viewport (`1440×900`, `1360×820`, `1280×800`, `1024×640`, `720×900`).

## Evaluation Workflow & Remediation Playbook

1. **Define 5–8 canonical journeys** covering object selection & quick action, master-detail inspect & edit, mode switch + inline build, empty/stale recovery, catalog search/filter/clear/reset + `Escape`, and cross-screen Back navigation.
2. **Capture `BEFORE` baseline** from the live rendered DOM (Playwright bounding boxes, never guessed coordinates) as JSON + PNG screenshots across all viewports.
3. **Apply high-leverage structural fixes:**
   - Add **non-occluding contextual quick-bars** adjacent to active canvas selections (`d_coupled <= 240 px`, `R_dir = 0`).
   - Place **inline next-action CTAs** directly inside empty, absent, or stale states (e.g., inline Build beside underlay toggles).
   - **Eliminate `space-between` toolbar scattering:** group related filters, search, match count, and reset into tight left-aligned clusters.
   - **Collapse low-frequency toolbars** behind progressive disclosure to cut `N_vis`, `H_total`, and `R_chrome`.
   - **Make primary row titles clickable** for inspect/preview, add **1-click inline `×` clear & `Reset` chips**, and support **`ArrowUp`/`ArrowDown` + `Escape`** keyboard traversal.
   - **Upgrade interactive desktop targets to `>= 28×28 px`**, deduplicate scattered status/line badges, and render math/formatted labels human-readably in sketches.
4. **Re-measure (`AFTER`)** using the exact same probe, journeys, and viewports. Compare BEFORE → AFTER honestly (report regressions alongside wins), verify unit/E2E suites, and visually inspect screenshots side by side.
