---
name: ui-ergonomics-metrics
description: >-
  Evaluate and optimize graphical user interface ergonomics using quantitative
  Human-Computer Interaction (HCI) metrics: Fitts's Law pointer travel and Index
  of Difficulty, KLM-GOMS action cost, WCAG 2.2 SC 2.5.8 target-size audits,
  visual-angle saccade/scanpath amplitude, Hick-Hyman decision entropy, chrome
  area ratio, and Tullis alignment entropy. Use when auditing layouts, comparing
  before/after UI redesigns, or enforcing quantitative ergonomics gates.
---

# Quantitative UI Ergonomics Metrics

Measure interface usability with reproducible geometry and cognitive models instead of subjective impressions alone. Pair every quantitative check with actual screenshot inspection at representative desktop viewports (for example `1360×820` and `1024×640`).

For exact equations, empirical constants, thresholds, and citations, read [hci-models-and-formulas.md](./references/hci-models-and-formulas.md).

## Core Metric Families

1. **Motor Efficiency (Fitts's Law & Target Size — ISO 9241-411, WCAG 2.2 SC 2.5.8)**
   - Measure Euclidean pointer travel distance `D` in pixels and physical millimeters at 96 DPI (`0.26458 mm/px`).
   - Compute 2D directional effective width `W_eff(φ)` along the actual approach angle `φ` between consecutive target centers, and Shannon Index of Difficulty `ID = log2(1 + D / W_eff)`.
   - Flag every visible interactive control with bounding box smaller than `24×24 px` (excluding inline prose links).
2. **Task Action Cost (KLM-GOMS)**
   - Count explicit clicks (`N_clicks`), keyboard↔mouse homing switches (`N_homing`), and keystrokes (`N_keys`) for canonical user workflows.
   - Sum predicted execution time `T_KLM = Σ (t_K + t_P + t_H + t_M)` using standardized constants (`t_K = 0.20 s`, `t_P = 0.10 + 0.15·ID s`, `t_H = 0.40 s`, `t_M = 1.20 s` only before un-chunked decisions).
3. **Ocular-Motor Load (Scanpath & Visual Angle)**
   - Convert inter-element saccade distances `S` (px) to visual angle `θ` (degrees) at a typical `600 mm` desktop viewing distance (`θ = 2·atan(S_mm / 1200)`).
   - Track coupled-zone scanpath perimeter (e.g., canvas ↔ editor ↔ inspector), redundant status-indicator scatter perimeter, and above-the-fold primary target height (`y < 200 px`).
   - Aim to keep tightly coupled cause-and-effect controls within parafoveal/near-peripheral reach (`<= 5–10°`) and avoid forcing full-width sweeps (`> 15°`) for routine next steps.
4. **Cognitive Load & Structural Clutter (Hick-Hyman & Tullis)**
   - Count simultaneously visible interactive controls (`N_vis`), segmented by functional zone (`n_z`), and compute additive choice entropy `H_total = Σ log2(n_z + 1)`.
   - Track chrome area ratio `R_chrome = A_chrome / A_viewport` and primary work-canvas area ratio.
   - Compute Tullis alignment-grid Shannon entropy `H_align` over quantized (`4 px` bin) left/top edges of visible controls; lower `H_align` indicates cleaner visual columns and rows.

## Evaluation Workflow

1. **Define canonical tasks** (3–5 frequent workflows reflecting real user goals, e.g. edit active object, create object + undo, switch preview mode + rebuild, toggle secondary tool palette).
2. **Capture BEFORE baseline** from the live rendered DOM (Playwright bounding boxes + element visibility, never guessed pixel coordinates) and save JSON + PNG screenshots for each viewport.
3. **Apply targeted structural improvements:**
   - Collapse secondary/rare toolbars via progressive disclosure to lower `N_vis`, `H_total`, and `R_chrome`.
   - Place inline next-action CTAs directly inside empty/stale states to shrink cross-screen Fitts `D`, `ID`, and `θ`.
   - Eliminate duplicate readouts scattered across multiple bars.
   - Widen sub-`24 px` icon buttons and micro-steppers to `>= 24×24 px` (ideally `26–28 px` height in dense desktop toolbars).
   - Keep active object controls above the fold (`y < 200 px`) and render math/formatted text human-readably in sketch previews.
4. **Capture AFTER metrics & screenshots**, compare BEFORE → AFTER deltas honestly (report regressions alongside improvements), and assert hard invariants in automated QA (zero unexpected regressions, `pageerrors == []`, clean layout at narrow viewport).
