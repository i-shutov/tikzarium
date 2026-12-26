# HCI Quantitative Ergonomics Models, Formulas & Reference Thresholds

## 1. Coordinate & Viewing Geometry Assumptions (Desktop Reference)

- **Logical Pixel Pitch (96 DPI CSS reference):** `p_mm = 25.4 / 96 ≈ 0.264583 mm/px`.
- **Standard Desktop Viewing Distance:** `V_mm = 600 mm` (~23.6 in).
- **Physical Distance:** `D_mm = D_px * p_mm`.
- **Visual Angle (Saccade Amplitude in Degrees):**
  $$\theta(S_{\text{px}}) = 2 \arctan\!\left(\frac{S_{\text{px}} \cdot p_{\text{mm}}}{2 \cdot V_{\text{mm}}}\right) \cdot \frac{180}{\pi}$$
  - Foveal vision: `θ <= 2°` (`<= ~79 px` at 96 DPI, 600 mm)
  - Parafoveal vision: `2° < θ <= 5°` (`~79–198 px`)
  - Near peripheral scan: `5° < θ <= 15°` (`~198–598 px`)
  - Large sweep / head movement risk: `θ > 15°` (`> ~598 px`)

## 2. Fitts's Law (Shannon Formulation, ISO 9241-411)

For a pointer move from center `(x_1, y_1)` to target rectangle `(x_2, y_2, w, h)`:
- Euclidean distance: `D = hypot(x_2 - x_1, y_2 - y_1)`
- Approach direction unit vector: `(ux, uy) = ((x_2 - x_1)/D, (y_2 - y_1)/D)` (if `D == 0`, return `ID = 0`).
- **2D Directional Effective Width** (extent of target rectangle along the ray of approach):
  $$W_{\text{eff}} = \min\!\left(\frac{w}{|u_x|},\; \frac{h}{|u_y|}\right)$$
  (with division-by-zero guarded so strictly horizontal moves yield `w` and strictly vertical moves yield `h`).
- **Shannon Index of Difficulty (bits):**
  $$ID = \log_2\!\left(1 + \frac{D}{W_{\text{eff}}}\right)$$
- **Predicted Pointing Time (seconds):**
  $$t_P = a + b \cdot ID, \quad a = 0.10\text{ s},\; b = 0.15\text{ s/bit}$$
  (Typical desktop mouse throughput ≈ `4.5–6.7 bit/s`; MacKenzie & Buxton, 1992).

## 3. Target Size Audit (WCAG 2.2 SC 2.5.8 — Minimum AA)

- Interactive controls (`button`, `a`, `select`, `input`, `[role="tab"]`, `[role="menuitem"]`) with `width < 24 px` or `height < 24 px` fail the minimum AA target-size guideline (unless exempted as inline text or user-agent default with sufficient spacing).
- Dense scientific desktop toolbars should target `>= 26–28 px` height and `>= 24–26 px` width for icon-only buttons.

## 4. Steering Law (Dragging / Sliders / Paths)

For dragging a handle or traversing a constrained tunnel of length `L` and width `W`:
$$ID_s = \frac{L}{W}$$
Larger handles (`W`) and shorter mandatory drag excursions (`L`) reduce error rates and strain.

## 5. Keystroke-Level Model (KLM-GOMS, Card, Moran & Newell 1983)

| Operator | Symbol | Default Duration | When Applied |
| --- | :---: | :---: | --- |
| Keystroke | `K` | `0.20 s` | Average non-expert typing speed (per key or shortcut chord press) |
| Pointing | `P` | `0.10 + 0.15·ID s` | Moving mouse cursor to a target (computed via Fitts's Law above) |
| Homing | `H` | `0.40 s` | Switching hands between keyboard and mouse |
| Mental preparation | `M` | `1.20 s` | Cognitive decision before starting a new un-chunked sub-task |
| System response | `R` | Measured | Actual app/compiler latency (kept separate from pure human `T_KLM`) |

Total predicted human execution time:
$$T_{\text{KLM}} = \sum (t_K + t_P + t_H + t_M)$$

## 6. Hick-Hyman Choice Entropy

For a visual region/bar presenting `n_z` mutually competing visible interactive controls:
$$H_z = \log_2(n_z + 1)\;\text{bits}$$
Across `Z` distinct toolbar/panel zones, total zone choice entropy is `H_total = Σ H_z`.
Progressive disclosure moves low-frequency controls behind compact triggers, trading an occasional extra click for a sharp reduction in constant `H_total` and visual scanning time on every task.

## 7. Tullis Alignment Entropy & Visual Clutter

Quantize the left (`x`) and top (`y`) bounding-box coordinates of all visible interactive controls onto a `g = 4 px` grid:
- Count frequency `c_i` of each occupied column bin `x_bin = round(x / g)` and row bin `y_bin = round(y / g)`.
- Shannon entropy of alignment lines:
  $$H_x = -\sum p_i \log_2 p_i, \quad H_y = -\sum q_j \log_2 q_j, \quad H_{\text{align}} = H_x + H_y$$
- Fewer, crisper grid axes concentrate counts into fewer bins, lowering `H_align`.
- **Chrome Area Ratio:** `R_chrome = A_chrome / A_viewport`, where `A_chrome` is the union/sum area of persistent non-canvas/non-editor bars (header, toolbars, tab strips, status bars).

## 8. Scanpath & Status-Scatter Perimeters

- **Coupled Triad Perimeter:** closed Euclidean perimeter between centroids of the three primary coupled views (`Canvas ↔ Source Editor ↔ Inspector`).
- **Status Scatter Perimeter:** closed perimeter connecting visible status/line indicators across header, editor bars, and status bar. Lower scatter and removing duplicate readouts reduce confirmatory eye jumps.

## 9. Limitations & Honesty

- Quantitative DOM/KLM models predict relative efficiency gains and detect glaring spatial/target defects; they do **not** measure real user comprehension, domain expertise, color perception, or OS-level DPI/IME behavior.
- Always pair metric tables with actual visual inspection of rendered screenshots and note viewport resolution, DPI assumption, and platform.
