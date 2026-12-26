# HCI Quantitative Ergonomics Models, Formulas & Reference Thresholds (`M1–M5`)

## 1. Coordinate & Viewing Geometry Assumptions (Desktop Reference)

- **Logical Pixel Pitch (96 DPI CSS reference):** `p_mm = 25.4 / 96 ≈ 0.264583 mm/px`.
- **Standard Desktop Viewing Distance:** `V_mm = 600 mm` (~23.6 in).
- **Physical Distance:** `D_mm = D_px * p_mm`.
- **Visual Angle (Saccade Amplitude in Degrees):**
  $$\theta(S_{\text{px}}) = 2 \arctan\!\left(\frac{S_{\text{px}} \cdot p_{\text{mm}}}{2 \cdot V_{\text{mm}}}\right) \cdot \frac{180}{\pi}$$
  - Foveal vision: `θ <= 2°` (`<= ~79 px`)
  - Parafoveal vision: `2° < θ <= 5°` (`~79–198 px`)
  - Near peripheral scan: `5° < θ <= 15°` (`~198–598 px`)
  - Large sweep / head movement risk: `θ > 15°` (`> ~598 px`)

## 2. `M1` — Pointer Travel & Direction Reversals

- **Cumulative path length:** `D_px = Σ ||c_{i+1} - c_i||_2` over interacted element centers.
- **Viewport-normalized travel:** `D_diag = D_px / hypot(W_vp, H_vp)` (targets: `<= 1.2` triage/filter, `<= 0.8` master-detail inspect + primary action).
- **Direction reversals (`R_dir`):** count of consecutive hop pairs `(v1, v2)` where `||v1|| >= 300 px`, `||v2|| >= 300 px`, and `dot(v1, v2) / (||v1||·||v2||) < 0` (turn angle `> 90°`). Flags corner-to-corner ping-pong layouts (target `0`).

## 3. `M2` — Fitts's Law (ISO 9241-9 / 9241-411), Steering Law & Target Floors

For a move from center `(x_1, y_1)` to target rectangle `(x_2, y_2, w, h)`:
- Euclidean distance: `D = hypot(x_2 - x_1, y_2 - y_1)`
- Unit direction: `(u_x, u_y) = (|x_2 - x_1|/D, |y_2 - y_1|/D)` (if `D == 0`, return `ID = 0`).
- **2D Directional Effective Width** (ray-AABB chord length):
  $$W_{\text{eff}} = \min\!\left(\frac{w}{u_x},\; \frac{h}{u_y}\right)$$
- **Shannon Index of Difficulty:**
  $$ID = \log_2\!\left(1 + \frac{D}{W_{\text{eff}}}\right)\;\text{bits}$$
  (Targets: `<= 4.5 bits` frequent actions; flag `> 5.5 bits`.)
- **Accot-Zhai Steering Law (drags/sliders):** `ID_steer = L / W`.
- **Target-Size Floors** (excluding inline prose links):
  - Desktop fine pointer: `>= 28×28 CSS px` (`sub28Count == 0` target).
  - Touch / coarse pointer: `>= 44×44 CSS px`.
  - WCAG 2.2 SC 2.5.8 AA absolute minimum: `>= 24×24 CSS px` (`sub24Count == 0` hard gate).

## 4. `M3` — Interaction Depth & KLM-GOMS (Card, Moran & Newell 1983)

| Operator | Symbol | Default Duration | When Applied |
| --- | :---: | :---: | --- |
| Keystroke | `K` | `0.20 s` | Key press or shortcut chord |
| Pointing | `P` | `0.10 + 0.15·ID s` | Pointer move via Fitts's Law (keep constants identical BEFORE vs AFTER) |
| Button click | `B` | `0.10 s` (tap) / `0.20 s` (press+release) | Explicit mouse click |
| Homing | `H` | `0.40 s` | Hand switch between keyboard and mouse |
| Scroll | `S` | `0.50 s` | Scrolling off-fold target (`rect.bottom > H_vp || rect.top < 0`) into view |
| Mental prep | `M` | `1.20 s` | Cognitive pause before an un-chunked decision |
| System response | `R` | Measured | Compiler/network latency (kept separate from human `T_KLM`) |

Recommended click depths: `0` passive triage, `1` row/object inspect or inline clear/reset, `2` guarded irreversible mutation.

## 5. `M4` — Visual Scanpath, Coupled-Pair Gap & Convex-Hull Compactness

- **Ordered AOI scanpath length:** `L_scan = Σ ||g_{j+1} - g_j||_2` across the reading/decision sequence.
- **Mean saccade amplitude:** `S_mean = L_scan / (m - 1)`.
- **Backward gaze regressions (`R_back`):** transitions where `Δx < -0.25·W_vp` or `Δy < -0.15·H_vp`.
- **Coupled-pair gap (`d_coupled`):** edge-to-edge or center-to-center Euclidean distance between paired controls/readouts (target `<= 240 px`; flag `> 350 px`).
  - Edge-to-edge gap: `dx = max(0, max(a.left - b.right, b.left - a.right))`, `dy = max(0, max(a.top - b.bottom, b.top - a.bottom))`, `d_edge = hypot(dx, dy)`.
- **Convex-hull compactness:** Andrew's monotone chain hull area divided by viewport area:
  $$\rho_{\text{hull}} = \frac{A_{\text{hull}}(\text{AOIs})}{W_{\text{vp}} \cdot H_{\text{vp}}}$$

## 6. `M5` — Hick-Hyman Entropy, Chrome Ratio, Tullis Alignment & Overflow

- **Hick-Hyman choice load:** `H_z = log2(n_z + 1)` bits (`<= 7` ungrouped choices per cluster); `H_total = Σ H_z`.
- **Chrome area ratio:** `R_chrome = A_chrome / A_viewport <= 0.28`.
- **Tullis alignment entropy (`4 px` bins):** `H_x = -Σ p_i log2(p_i)`, `H_y = -Σ q_j log2(q_j)`, `H_align = H_x + H_y`.
- **Visual stability:** `font-variant-numeric: tabular-nums` on dynamic counters/coordinates; `document.documentElement.scrollWidth <= window.innerWidth` (`overflowX == 0`) at `1440×900`, `1360×820`, `1280×800`, `1024×640`, and `720×900`.

## 7. Limitations & Honest Reporting

- DOM geometry, Fitts `ID`, KLM `T_KLM`, and AOI scanpaths predict relative layout efficiency and detect spatial/target defects; they do **not** measure real user comprehension, eye-tracking fixations, or OS-level DPI/IME behavior.
- Always pair metric tables with rendered screenshot inspection and explicitly state viewport dimensions, DPI assumption, and platform.
