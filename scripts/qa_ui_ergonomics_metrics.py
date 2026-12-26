#!/usr/bin/env python3
"""Quantitative UI ergonomics evaluator for TikZarium Studio using Playwright.

Measures live DOM bounding boxes at 1360x820 and 1024x640 to compute:
  - Visible interactive control count & Hick-Hyman choice entropy (bits)
  - Chrome area ratio & primary canvas area ratio
  - Tullis alignment-grid Shannon entropy (bits, 4px bins)
  - WCAG 2.2 SC 2.5.8 sub-24x24 px target-size violations
  - Inspector primary heading Y position (above-the-fold check)
  - Coupled-zone scanpath triad perimeter & visual angles (deg at 96 DPI / 600 mm)
  - Redundant status-indicator scatter perimeter
  - Canonical workflow Fitts ID, pointer travel (px & mm), clicks, and KLM-GOMS time (s)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import signal
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

PX_TO_MM = 25.4 / 96.0
VIEW_DIST_MM = 600.0
FITTS_A = 0.10
FITTS_B = 0.15
KLM_CLICK = 0.10
KLM_MENTAL = 1.20
KLM_HOMING = 0.40


def px_to_angle_deg(px: float) -> float:
    mm = max(0.0, px) * PX_TO_MM
    return 2.0 * math.atan(mm / (2.0 * VIEW_DIST_MM)) * (180.0 / math.pi)


def rect_center(r: dict[str, float]) -> tuple[float, float]:
    return (r["x"] + r["width"] / 2.0, r["y"] + r["height"] / 2.0)


def fitts_move(p_from: tuple[float, float], target: dict[str, float]) -> dict[str, float]:
    cx, cy = rect_center(target)
    dx = abs(cx - p_from[0])
    dy = abs(cy - p_from[1])
    d = math.hypot(dx, dy)
    if d < 1e-9:
        return {"distancePx": 0.0, "distanceMm": 0.0, "visualAngleDeg": 0.0, "idBits": 0.0, "pointingSec": 0.0}
    ux, uy = dx / d, dy / d
    w = max(1.0, float(target["width"]))
    h = max(1.0, float(target["height"]))
    wx = w / ux if ux > 1e-9 else float("inf")
    wy = h / uy if uy > 1e-9 else float("inf")
    w_eff = min(wx, wy)
    id_bits = math.log2(1.0 + d / w_eff)
    return {
        "distancePx": round(d, 1),
        "distanceMm": round(d * PX_TO_MM, 1),
        "visualAngleDeg": round(px_to_angle_deg(d), 2),
        "idBits": round(id_bits, 3),
        "pointingSec": round(FITTS_A + FITTS_B * id_bits, 3),
    }


def shannon_entropy(counts: list[int]) -> float:
    total = sum(counts)
    if total <= 0:
        return 0.0
    h = 0.0
    for c in counts:
        if c > 0:
            p = c / total
            h -= p * math.log2(p)
    return h


def measure_viewport(page: Page, width: int, height: int, shots_dir: Path | None, tag: str) -> dict[str, Any]:
    page.set_viewport_size({"width": width, "height": height})
    page.wait_for_timeout(250)

    raw = page.evaluate("""() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isVis = (el) => {
        if (!el) return false;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
      };
      const controls = Array.from(document.querySelectorAll('button, select, input, a[href], [role="tab"]'))
        .filter((el) => {
          if (!isVis(el)) return false;
          if (el.tagName === 'INPUT' && (el.type === 'hidden' || el.type === 'file')) return false;
          const r = el.getBoundingClientRect();
          // Skip giant full-editor textareas or invisible overlays
          return r.width < vw * 0.85 && r.height < vh * 0.85;
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          let zone = 'other';
          if (el.closest('header')) zone = 'header';
          else if (el.closest('footer')) zone = 'footer';
          else if (el.closest('aside')) zone = 'inspector';
          else if (el.closest('[data-testid="canvas-stage-root"]') || el.closest('section[aria-label*="Холст"]')) zone = 'canvas';
          else if (el.closest('[data-testid="tex-editor-root"]') || el.closest('section[aria-label*="Редактор"]')) zone = 'editor';
          const label = (
            el.getAttribute('data-testid') ||
            el.getAttribute('aria-label') ||
            el.getAttribute('title') ||
            el.textContent?.trim() ||
            el.tagName
          ).slice(0, 48);
          return {
            tag: el.tagName.toLowerCase(),
            zone,
            label,
            x: Math.round(r.left * 10) / 10,
            y: Math.round(r.top * 10) / 10,
            width: Math.round(r.width * 10) / 10,
            height: Math.round(r.height * 10) / 10,
          };
        });

      const zoneCounts = {};
      for (const c of controls) {
        zoneCounts[c.zone] = (zoneCounts[c.zone] || 0) + 1;
      }

      const sub24 = controls
        .filter((c) => c.width < 24 || c.height < 24)
        .filter((c) => !(c.tag === 'input' && (c.width === 16 || c.width === 13) && c.height === c.width));

      const rectOf = (sel) => {
        const el = document.querySelector(sel);
        if (!el || !isVis(el)) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      };

      const headerRect = rectOf('header');
      const footerRect = rectOf('footer');
      const canvasSvg = rectOf('[data-testid="tikz-sketch-canvas"]');
      const inspEl = rectOf('aside');
      const inspH2 = rectOf('aside h2');
      const editorTa = rectOf('[data-testid="tex-body-textarea"]');
      const pkgBar = rectOf('[data-testid="canvas-package-palette-bar"]');
      const pkgToggle = rectOf('[data-testid="canvas-package-palette-toggle"]');
      const buildBtn = rectOf('header [aria-label="Собрать PDF"]') || rectOf('header button:has(svg.lucide-play)');
      const modeSplitBtn = Array.from(document.querySelectorAll('button')).find((b) => isVis(b) && b.textContent?.trim() === 'Холст + PDF');
      const modeSplitRect = modeSplitBtn ? (() => {
        const r = modeSplitBtn.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      })() : null;

      // Editable inputs inside the right Inspector (above fold check)
      const inspInputs = Array.from(document.querySelectorAll('aside input, aside select'))
        .filter((el) => isVis(el))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, width: r.width, height: r.height, label: el.getAttribute('aria-label') || el.getAttribute('data-testid') || el.tagName };
        });

      // Status / line readouts across the UI (for status scatter perimeter)
      const statusPoints = [];
      const lineBadge = Array.from(document.querySelectorAll('button, span')).find(
        (el) => isVis(el) && /^Стр\\.\\s*\\d+/.test((el.textContent || '').trim())
      );
      if (lineBadge) {
        const r = lineBadge.getBoundingClientRect();
        statusPoints.push({ name: 'line_badge', x: r.left + r.width / 2, y: r.top + r.height / 2 });
      }
      const caretBar = rectOf('[data-testid="caret-syntax-pdf-bar"]');
      if (caretBar) statusPoints.push({ name: 'caret_bar', x: caretBar.x + caretBar.width / 2, y: caretBar.y + caretBar.height / 2 });
      if (footerRect) statusPoints.push({ name: 'footer', x: footerRect.x + footerRect.width * 0.9, y: footerRect.y + footerRect.height / 2 });
      if (headerRect) statusPoints.push({ name: 'header_build', x: headerRect.x + headerRect.width * 0.85, y: headerRect.y + headerRect.height / 2 });

      // Chrome height/area approximation
      const headerArea = headerRect ? headerRect.width * headerRect.height : 0;
      const footerArea = footerRect ? footerRect.width * footerRect.height : 0;
      const pkgBarArea = pkgBar ? pkgBar.width * pkgBar.height : 0;
      const caretBarArea = caretBar ? caretBar.width * caretBar.height : 0;

      // Exact row/col bins for Tullis alignment entropy (4px bins)
      const xBins = {};
      const yBins = {};
      for (const c of controls) {
        const xb = Math.round(c.x / 4);
        const yb = Math.round(c.y / 4);
        xBins[xb] = (xBins[xb] || 0) + 1;
        yBins[yb] = (yBins[yb] || 0) + 1;
      }

      // Line badge count (duplicate line indicator check)
      const lineBadgeCount = Array.from(document.querySelectorAll('button, span'))
        .filter((el) => isVis(el) && el.children.length === 0 && /^Стр\\.\\s*\\d+/.test((el.textContent || '').trim()))
        .length;

      return {
        viewport: { width: vw, height: vh },
        controlsCount: controls.length,
        zoneCounts,
        sub24Count: sub24.length,
        sub24Samples: sub24.slice(0, 12),
        xBinCounts: Object.values(xBins),
        yBinCounts: Object.values(yBins),
        distinctXCols: Object.keys(xBins).length,
        distinctYRows: Object.keys(yBins).length,
        chromeAreaPx2: Math.round(headerArea + footerArea + pkgBarArea + caretBarArea),
        canvasSvgRect: canvasSvg,
        editorRect: editorTa,
        inspectorRect: inspEl,
        inspectorH2Rect: inspH2,
        inspectorEditableInputsCount: inspInputs.length,
        inspectorFirstInputRect: inspInputs[0] || null,
        packageBarVisible: Boolean(pkgBar),
        packageBarHeightPx: pkgBar ? Math.round(pkgBar.height) : 0,
        packageToggleRect: pkgToggle,
        buildBtnRect: buildBtn,
        modeSplitRect,
        statusPoints,
        lineBadgeCount,
      };
    }""")

    vw, vh = raw["viewport"]["width"], raw["viewport"]["height"]
    hick_total = round(sum(math.log2(n + 1) for n in raw["zoneCounts"].values() if n > 0), 3)
    hx = shannon_entropy(raw["xBinCounts"])
    hy = shannon_entropy(raw["yBinCounts"])
    chrome_ratio = round(raw["chromeAreaPx2"] / max(1, vw * vh), 4)

    # Coupled triad perimeter (Canvas <-> Editor <-> Inspector)
    triad_pts = []
    for key in ("canvasSvgRect", "editorRect", "inspectorRect"):
        if raw[key]:
            triad_pts.append(rect_center(raw[key]))
    triad_perim = 0.0
    if len(triad_pts) >= 2:
        for i in range(len(triad_pts)):
            a = triad_pts[i]
            b = triad_pts[(i + 1) % len(triad_pts)]
            triad_perim += math.hypot(b[0] - a[0], b[1] - a[1])

    # Status scatter perimeter
    spts = raw["statusPoints"]
    status_perim = 0.0
    if len(spts) >= 2:
        for i in range(len(spts)):
            a, b = spts[i], spts[(i + 1) % len(spts)]
            status_perim += math.hypot(b["x"] - a["x"], b["y"] - a["y"])

    # Workflow W3: switch to "Холст + PDF" and click Build PDF
    w3_metrics = None
    mode_btn = page.locator('button:has-text("Холст + PDF")').first
    if mode_btn.count() > 0 and raw["modeSplitRect"] and raw["buildBtnRect"]:
        mode_btn.click()
        page.wait_for_timeout(200)
        inline_build_rect = page.evaluate("""() => {
          const el = document.querySelector('[data-testid="canvas-empty-pdf-build-btn"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return r.width > 1 && r.height > 1 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
        }""")
        target_build = inline_build_rect if inline_build_rect else raw["buildBtnRect"]
        mv = fitts_move(rect_center(raw["modeSplitRect"]), target_build)
        w3_metrics = {
            "usesInlineBuildCta": bool(inline_build_rect),
            "clicks": 2,
            "pointerTravelPx": mv["distancePx"],
            "pointerTravelMm": mv["distanceMm"],
            "visualAngleDeg": mv["visualAngleDeg"],
            "fittsIdBits": mv["idBits"],
            "klmPredictedSec": round(KLM_MENTAL + mv["pointingSec"] + 2 * KLM_CLICK, 3),
        }
        if shots_dir is not None and width == 1360:
            page.screenshot(path=str(shots_dir / f"{tag}-split-pdf-empty.png"))
        # Return to sketch mode
        sketch_btn = page.locator('button:has-text("Холст")').first
        if sketch_btn.count() > 0:
            sketch_btn.click()
            page.wait_for_timeout(150)

    # Workflow W1: edit active clean object in Inspector (Canvas center -> first editable input)
    w1_metrics = None
    if raw["canvasSvgRect"] and raw["inspectorFirstInputRect"]:
        mv1 = fitts_move(rect_center(raw["canvasSvgRect"]), raw["inspectorFirstInputRect"])
        w1_metrics = {
            "hasEditableCleanInputs": raw["inspectorEditableInputsCount"] > 0,
            "editableInputCount": raw["inspectorEditableInputsCount"],
            "clicks": 2,
            "pointerTravelPx": mv1["distancePx"],
            "pointerTravelMm": mv1["distanceMm"],
            "visualAngleDeg": mv1["visualAngleDeg"],
            "fittsIdBits": mv1["idBits"],
            "klmPredictedSec": round(KLM_MENTAL + mv1["pointingSec"] + 2 * KLM_CLICK + KLM_HOMING, 3),
        }
    else:
        w1_metrics = {
            "hasEditableCleanInputs": False,
            "editableInputCount": 0,
            "clicks": None,
            "pointerTravelPx": None,
            "klmPredictedSec": None,
        }

    if shots_dir is not None:
        page.screenshot(path=str(shots_dir / f"{tag}-{width}x{height}-light.png"))

    return {
        "viewport": raw["viewport"],
        "visibleInteractiveControls": raw["controlsCount"],
        "zoneCounts": raw["zoneCounts"],
        "hickTotalBits": hick_total,
        "chromeAreaRatio": chrome_ratio,
        "tullisAlignmentEntropyBits": round(hx + hy, 3),
        "tullisDistinctCols": raw["distinctXCols"],
        "tullisDistinctRows": raw["distinctYRows"],
        "sub24pxTargetCount": raw["sub24Count"],
        "sub24pxTargetSamples": raw["sub24Samples"],
        "inspectorH2TopPx": round(raw["inspectorH2Rect"]["y"], 1) if raw["inspectorH2Rect"] else None,
        "inspectorEditableInputsCount": raw["inspectorEditableInputsCount"],
        "packageBarVisibleByDefault": raw["packageBarVisible"],
        "packageBarHeightPx": raw["packageBarHeightPx"],
        "lineBadgeCount": raw["lineBadgeCount"],
        "coupledTriadScanpathPx": round(triad_perim, 1),
        "statusScatterPerimeterPx": round(status_perim, 1),
        "workflows": {
            "W1_edit_selected_clean_object": w1_metrics,
            "W3_switch_pdf_and_build": w3_metrics,
        },
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--app-dir", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--port", type=int, default=4196)
    ap.add_argument("--shots-dir", default="")
    ap.add_argument("--tag", default="metrics")
    args = ap.parse_args()

    app_dir = Path(args.app_dir)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    shots_dir = Path(args.shots_dir) if args.shots_dir else None
    if shots_dir is not None:
        shots_dir.mkdir(parents=True, exist_ok=True)

    vite_bin = app_dir / "node_modules" / ".bin" / "vite"
    proc = subprocess.Popen(
        [str(vite_bin), "preview", "--port", str(args.port), "--strictPort", "--host", "127.0.0.1"],
        cwd=str(app_dir),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    url = f"http://127.0.0.1:{args.port}/?automation=1"
    try:
        for _ in range(60):
            try:
                with urllib.request.urlopen(url, timeout=1) as resp:
                    if resp.status == 200:
                        break
            except Exception:
                time.sleep(0.25)

        errors: list[str] = []
        results: dict[str, Any] = {}
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1360, "height": 820})
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url, wait_until="networkidle")
            page.wait_for_timeout(450)
            page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('theme.set', { theme: 'light' })")
            page.wait_for_timeout(200)

            results["1360x820"] = measure_viewport(page, 1360, 820, shots_dir, args.tag)
            results["1024x640"] = measure_viewport(page, 1024, 640, shots_dir, args.tag)
            browser.close()

        payload = {
            "tag": args.tag,
            "viewports": results,
            "pageerrors": errors,
        }
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(payload, ensure_ascii=False))
        return 0 if len(errors) == 0 else 1
    finally:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(timeout=5)
        except Exception:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
