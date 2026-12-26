#!/usr/bin/env python3
"""Quantitative M1-M5 UI ergonomics evaluator for TikZarium Studio using Playwright.

Measures live DOM bounding boxes across 5 viewports (1440x900, 1360x820, 1280x800,
1024x640, and 720x900 [200% zoom]) to compute:
  - M1: Pointer travel D_px, D_mm (96 DPI), viewport-normalized D_diag, reversals R_dir
  - M2: Fitts's Law 2D Shannon ID (ISO 9241-9 / 9241-411), WCAG 24x24 & desktop 28x28 floors
  - M3: Interaction depth (clicks, homing, scroll-before-act) & KLM-GOMS time (s)
  - M4: DOM AOI scanpath L_scan, mean saccade angle, backward regressions R_back,
        coupled-pair gaps (d_coupled <= 240 px target), and convex-hull compactness (rho_hull)
  - M5: Hick-Hyman choice entropy, chrome ratio, Tullis alignment entropy, overflowX == 0

Note: DOM AOI scanpath metrics are geometric approximations, not camera eye-tracking fixations.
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
KLM_SCROLL = 0.50

VIEWPORTS = [
    (1440, 900),
    (1360, 820),
    (1280, 800),
    (1024, 640),
    (720, 900),
]


def px_to_angle_deg(px: float) -> float:
    mm = max(0.0, px) * PX_TO_MM
    return 2.0 * math.atan(mm / (2.0 * VIEW_DIST_MM)) * (180.0 / math.pi)


def rect_center(r: dict[str, float]) -> tuple[float, float]:
    return (r["x"] + r["width"] / 2.0, r["y"] + r["height"] / 2.0)


def edge_gap_px(a: dict[str, float], b: dict[str, float]) -> float:
    dx = max(0.0, max(a["x"] - (b["x"] + b["width"]), b["x"] - (a["x"] + a["width"])))
    dy = max(0.0, max(a["y"] - (b["y"] + b["height"]), b["y"] - (a["y"] + a["height"])))
    return round(math.hypot(dx, dy), 1)


def center_gap_px(a: dict[str, float], b: dict[str, float]) -> float:
    ax, ay = rect_center(a)
    bx, by = rect_center(b)
    return round(math.hypot(bx - ax, by - ay), 1)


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


def count_direction_reversals(points: list[tuple[float, float]], min_hop_px: float = 300.0) -> int:
    reversals = 0
    for i in range(2, len(points)):
        v1x = points[i - 1][0] - points[i - 2][0]
        v1y = points[i - 1][1] - points[i - 2][1]
        v2x = points[i][0] - points[i - 1][0]
        v2y = points[i][1] - points[i - 1][1]
        l1 = math.hypot(v1x, v1y)
        l2 = math.hypot(v2x, v2y)
        if l1 >= min_hop_px and l2 >= min_hop_px and (v1x * v2x + v1y * v2y) < 0:
            reversals += 1
    return reversals


def convex_hull_area(points: list[tuple[float, float]]) -> float:
    if len(points) < 3:
        return 0.0
    pts = sorted(set(points))
    if len(pts) < 3:
        return 0.0

    def cross(o: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower: list[tuple[float, float]] = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper: list[tuple[float, float]] = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    hull = lower[:-1] + upper[:-1]
    area2 = 0.0
    for i in range(len(hull)):
        a = hull[i]
        b = hull[(i + 1) % len(hull)]
        area2 += a[0] * b[1] - b[0] * a[1]
    return abs(area2) / 2.0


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


def measure_rect(page: Page, selector: str) -> dict[str, float] | None:
    try:
        loc = page.locator(selector).first
        if loc.count() == 0 or not loc.is_visible():
            return None
        box = loc.bounding_box()
        if not box or box["width"] <= 1 or box["height"] <= 1:
            return None
        return {"x": box["x"], "y": box["y"], "width": box["width"], "height": box["height"]}
    except Exception:
        return None


def summarize_scanpath(rects: list[dict[str, float]], vw: int, vh: int) -> dict[str, Any]:
    pts = [rect_center(r) for r in rects]
    path_len = 0.0
    regressions = 0
    for i in range(1, len(pts)):
        dx = pts[i][0] - pts[i - 1][0]
        dy = pts[i][1] - pts[i - 1][1]
        path_len += math.hypot(dx, dy)
        if dx < -0.25 * vw or dy < -0.15 * vh:
            regressions += 1
    mean_sacc = path_len / (len(pts) - 1) if len(pts) > 1 else 0.0
    hull_ratio = convex_hull_area(pts) / max(1, vw * vh)
    return {
        "aoiCount": len(pts),
        "L_scan_px": round(path_len, 1),
        "meanSaccade_px": round(mean_sacc, 1),
        "meanSaccadeDeg": round(px_to_angle_deg(mean_sacc), 2),
        "R_back": regressions,
        "hullRatio": round(hull_ratio, 3),
    }


def measure_viewport(page: Page, width: int, height: int, shots_dir: Path | None, tag: str) -> dict[str, Any]:
    page.set_viewport_size({"width": width, "height": height})
    page.wait_for_timeout(250)

    raw = page.evaluate("""() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const overflowX = Math.max(0, Math.round(document.documentElement.scrollWidth - vw));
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
      for (const c of controls) zoneCounts[c.zone] = (zoneCounts[c.zone] || 0) + 1;

      const isTinyNativeCheckbox = (c) => c.tag === 'input' && (c.width === 16 || c.width === 13) && c.height === c.width;
      const sub24 = controls.filter((c) => (c.width < 24 || c.height < 24) && !isTinyNativeCheckbox(c));
      const sub28 = controls.filter((c) => (c.width < 28 || c.height < 28) && !isTinyNativeCheckbox(c));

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
      const pkgBar = rectOf('[data-testid="package-canvas-palette"]');
      const pkgToggle = rectOf('[data-testid="canvas-package-palette-toggle"]');
      const quickBar = rectOf('[data-testid="canvas-selection-quickbar"]');
      const underlayToggle = rectOf('[data-testid="toggle-pdf-underlay-btn"]');
      const underlayInlineBuild = rectOf('[data-testid="canvas-underlay-inline-build-btn"]');
      const buildBtn = rectOf('header [aria-label="Собрать PDF"]') || rectOf('header button:has(svg.lucide-play)');
      const modeSplitBtn = Array.from(document.querySelectorAll('button')).find((b) => isVis(b) && b.textContent?.trim() === 'Холст + PDF');
      const modeSplitRect = modeSplitBtn ? (() => {
        const r = modeSplitBtn.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      })() : null;

      const inspInputs = Array.from(document.querySelectorAll('aside input, aside select'))
        .filter((el) => isVis(el))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, width: r.width, height: r.height, label: el.getAttribute('aria-label') || el.getAttribute('data-testid') || el.tagName };
        });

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

      const headerArea = headerRect ? headerRect.width * headerRect.height : 0;
      const footerArea = footerRect ? footerRect.width * footerRect.height : 0;
      const pkgBarArea = pkgBar ? pkgBar.width * pkgBar.height : 0;
      const caretBarArea = caretBar ? caretBar.width * caretBar.height : 0;

      const xBins = {};
      const yBins = {};
      for (const c of controls) {
        const xb = Math.round(c.x / 4);
        const yb = Math.round(c.y / 4);
        xBins[xb] = (xBins[xb] || 0) + 1;
        yBins[yb] = (yBins[yb] || 0) + 1;
      }

      const lineBadgeCount = Array.from(document.querySelectorAll('button, span'))
        .filter((el) => isVis(el) && el.children.length === 0 && /^Стр\\.\\s*\\d+/.test((el.textContent || '').trim()))
        .length;

      return {
        viewport: { width: vw, height: vh },
        overflowX,
        controlsCount: controls.length,
        zoneCounts,
        sub24Count: sub24.length,
        sub28Count: sub28.length,
        sub24Samples: sub24.slice(0, 12),
        sub28Samples: sub28.slice(0, 12),
        xBinCounts: Object.values(xBins),
        yBinCounts: Object.values(yBins),
        distinctXCols: Object.keys(xBins).length,
        distinctYRows: Object.keys(yBins).length,
        chromeAreaPx2: Math.round(headerArea + footerArea + pkgBarArea + caretBarArea),
        headerRect,
        canvasSvgRect: canvasSvg,
        editorRect: editorTa,
        inspectorRect: inspEl,
        inspectorH2Rect: inspH2,
        inspectorEditableInputsCount: inspInputs.length,
        inspectorFirstInputRect: inspInputs[0] || null,
        packageBarVisible: Boolean(pkgBar),
        packageBarHeightPx: pkgBar ? Math.round(pkgBar.height) : 0,
        packageToggleRect: pkgToggle,
        quickBarRect: quickBar,
        underlayToggleRect: underlayToggle,
        underlayInlineBuildRect: underlayInlineBuild,
        buildBtnRect: buildBtn,
        modeSplitRect,
        statusPoints,
        lineBadgeCount,
      };
    }""")

    vw, vh = raw["viewport"]["width"], raw["viewport"]["height"]
    diag = math.hypot(vw, vh)
    hick_total = round(sum(math.log2(n + 1) for n in raw["zoneCounts"].values() if n > 0), 3)
    hx = shannon_entropy(raw["xBinCounts"])
    hy = shannon_entropy(raw["yBinCounts"])
    chrome_ratio = round(raw["chromeAreaPx2"] / max(1, vw * vh), 4)

    # Ordered AOI scanpath (geometric approximation)
    aois = [r for r in (raw["headerRect"], raw["canvasSvgRect"], raw["quickBarRect"], raw["editorRect"], raw["inspectorH2Rect"], raw["inspectorFirstInputRect"]) if r]
    scanpath = summarize_scanpath(aois, vw, vh)

    # Coupled triad perimeter (Canvas <-> Editor <-> Inspector)
    triad_pts = [rect_center(raw[k]) for k in ("canvasSvgRect", "editorRect", "inspectorRect") if raw[k]]
    triad_perim = 0.0
    if len(triad_pts) >= 2:
        for i in range(len(triad_pts)):
            a, b = triad_pts[i], triad_pts[(i + 1) % len(triad_pts)]
            triad_perim += math.hypot(b[0] - a[0], b[1] - a[1])

    # Status scatter perimeter
    spts = raw["statusPoints"]
    status_perim = 0.0
    if len(spts) >= 2:
        for i in range(len(spts)):
            a, b = spts[i], spts[(i + 1) % len(spts)]
            status_perim += math.hypot(b["x"] - a["x"], b["y"] - a["y"])

    # Coupled-pair gaps (M4)
    coupled_gaps: dict[str, Any] = {}
    if raw["canvasSvgRect"]:
        action_target = raw["quickBarRect"] or raw["inspectorFirstInputRect"]
        if action_target:
            coupled_gaps["canvas_to_object_action_edge_px"] = edge_gap_px(raw["canvasSvgRect"], action_target)
            coupled_gaps["canvas_to_object_action_center_px"] = center_gap_px(raw["canvasSvgRect"], action_target)
    if raw["underlayToggleRect"]:
        build_target = raw["underlayInlineBuildRect"] or raw["buildBtnRect"]
        if build_target:
            coupled_gaps["underlay_to_build_edge_px"] = edge_gap_px(raw["underlayToggleRect"], build_target)
            coupled_gaps["underlay_to_build_center_px"] = center_gap_px(raw["underlayToggleRect"], build_target)

    # J1: Canvas selection -> quickest object action (quickbar if present, else inspector input)
    j1_metrics = None
    if raw["canvasSvgRect"]:
        target_j1 = raw["quickBarRect"] or raw["inspectorFirstInputRect"]
        if target_j1:
            mv = fitts_move(rect_center(raw["canvasSvgRect"]), target_j1)
            build_ref = raw["underlayInlineBuildRect"] or raw["buildBtnRect"]
            seq_pts = [rect_center(raw["canvasSvgRect"]), rect_center(target_j1)]
            if build_ref:
                seq_pts.append(rect_center(build_ref))
            j1_metrics = {
                "usesQuickBar": bool(raw["quickBarRect"]),
                "clicks": 2,
                "D_px": mv["distancePx"],
                "D_diag": round(mv["distancePx"] / diag, 2),
                "R_dir": count_direction_reversals(seq_pts),
                "visualAngleDeg": mv["visualAngleDeg"],
                "fittsIdBits": mv["idBits"],
                "klmPredictedSec": round(KLM_MENTAL + mv["pointingSec"] + 2 * KLM_CLICK, 3),
            }

    # J2 (W1): Canvas center -> first editable input in Inspector
    j2_metrics = None
    if raw["canvasSvgRect"] and raw["inspectorFirstInputRect"]:
        mv1 = fitts_move(rect_center(raw["canvasSvgRect"]), raw["inspectorFirstInputRect"])
        scrolled = 1 if (raw["inspectorFirstInputRect"]["y"] + raw["inspectorFirstInputRect"]["height"] > vh) else 0
        j2_metrics = {
            "hasEditableCleanInputs": raw["inspectorEditableInputsCount"] > 0,
            "editableInputCount": raw["inspectorEditableInputsCount"],
            "clicks": 2,
            "N_scroll": scrolled,
            "D_px": mv1["distancePx"],
            "D_diag": round(mv1["distancePx"] / diag, 2),
            "visualAngleDeg": mv1["visualAngleDeg"],
            "fittsIdBits": mv1["idBits"],
            "klmPredictedSec": round(KLM_MENTAL + mv1["pointingSec"] + 2 * KLM_CLICK + KLM_HOMING + scrolled * KLM_SCROLL, 3),
        }

    # J3: PDF-подложка -> build CTA (inline chip if present, else header Build)
    j3_metrics = None
    if raw["underlayToggleRect"] and (raw["underlayInlineBuildRect"] or raw["buildBtnRect"]):
        target_j3 = raw["underlayInlineBuildRect"] or raw["buildBtnRect"]
        mv3 = fitts_move(rect_center(raw["underlayToggleRect"]), target_j3)
        j3_metrics = {
            "usesInlineUnderlayBuild": bool(raw["underlayInlineBuildRect"]),
            "clicks": 1,
            "D_px": mv3["distancePx"],
            "D_diag": round(mv3["distancePx"] / diag, 2),
            "edgeGapPx": edge_gap_px(raw["underlayToggleRect"], target_j3),
            "visualAngleDeg": mv3["visualAngleDeg"],
            "fittsIdBits": mv3["idBits"],
            "klmPredictedSec": round(KLM_MENTAL + mv3["pointingSec"] + KLM_CLICK, 3),
        }

    # J4 (W3): switch to "Холст + PDF" and click Build PDF
    j4_metrics = None
    try:
        mode_btn = page.locator('button:has-text("Холст + PDF")').first
        if mode_btn.count() > 0 and raw["modeSplitRect"] and raw["buildBtnRect"]:
            mode_btn.click(timeout=3000)
            page.wait_for_timeout(200)
            inline_build_rect = measure_rect(page, '[data-testid="canvas-empty-pdf-build-btn"]')
            target_build = inline_build_rect if inline_build_rect else raw["buildBtnRect"]
            mv = fitts_move(rect_center(raw["modeSplitRect"]), target_build)
            j4_metrics = {
                "usesInlineBuildCta": bool(inline_build_rect),
                "clicks": 2,
                "D_px": mv["distancePx"],
                "D_diag": round(mv["distancePx"] / diag, 2),
                "visualAngleDeg": mv["visualAngleDeg"],
                "fittsIdBits": mv["idBits"],
                "klmPredictedSec": round(KLM_MENTAL + mv["pointingSec"] + 2 * KLM_CLICK, 3),
            }
            if shots_dir is not None and width == 1440:
                page.screenshot(path=str(shots_dir / f"{tag}-1440-split-pdf-empty.png"))
            sketch_btn = page.locator('button:has-text("Холст")').first
            if sketch_btn.count() > 0:
                sketch_btn.click(timeout=3000)
                page.wait_for_timeout(150)
    except Exception:
        pass

    # Extra secondary-journey probes at primary desktop viewport (1440x900)
    j5_workshops = None
    j6_doctor = None
    if width == 1440:
        # J5: Workshops Hub search + clear/reset + Escape
        open_hub = page.locator('[data-testid="open-workshops-hub-btn"], button:has-text("Мастерские")').first
        if open_hub.count() > 0:
            try:
                open_hub.click()
                page.wait_for_timeout(250)
                search_rect = measure_rect(page, '[role="dialog"] input[type="text"], [role="dialog"] input[type="search"]')
                if search_rect:
                    page.locator('[role="dialog"] input[type="text"], [role="dialog"] input[type="search"]').first.fill("tikz")
                    page.wait_for_timeout(150)
                clear_rect = measure_rect(page, '[data-testid="workshops-hub-clear-search-btn"]')
                reset_rect = measure_rect(page, '[data-testid="workshops-hub-reset-filters-btn"]')
                close_rect = measure_rect(page, '[role="dialog"] button[aria-label*="Закрыть"]')
                gap_px = edge_gap_px(search_rect, clear_rect) if (search_rect and clear_rect) else (
                    edge_gap_px(search_rect, close_rect) if (search_rect and close_rect) else None
                )
                j5_workshops = {
                    "hasInlineClearBtn": bool(clear_rect),
                    "hasResetChip": bool(reset_rect),
                    "searchToClearOrCloseEdgePx": gap_px,
                    "coupledWithin240px": gap_px is not None and gap_px <= 240,
                }
                if shots_dir is not None:
                    page.screenshot(path=str(shots_dir / f"{tag}-1440-workshops.png"))
                page.keyboard.press("Escape")
                page.wait_for_timeout(150)
            except Exception:
                page.keyboard.press("Escape")

        # J6: Doctor view + Back to Studio button gap
        doc_btn = page.locator('footer button[aria-label*="Диагностика"], footer button:has-text("XeLaTeX"), footer button:has-text("LuaLaTeX")').first
        if doc_btn.count() > 0:
            try:
                doc_btn.click()
                page.wait_for_timeout(300)
                refresh_rect = measure_rect(page, 'button:has-text("Повторить опрос")') or measure_rect(page, 'button:has-text("Обновить проверку")')
                back_inline = measure_rect(page, '[data-testid="doctor-back-to-studio-btn"]')
                header_studio = measure_rect(page, '[data-testid="back-to-studio-btn"]')
                back_target = back_inline or header_studio
                j6_doctor = {
                    "hasInlineBackBtn": bool(back_inline),
                    "refreshToBackEdgePx": edge_gap_px(refresh_rect, back_target) if (refresh_rect and back_target) else None,
                    "refreshToBackCenterPx": center_gap_px(refresh_rect, back_target) if (refresh_rect and back_target) else None,
                }
                if shots_dir is not None:
                    page.screenshot(path=str(shots_dir / f"{tag}-1440-doctor.png"))
                if back_inline:
                    page.locator('[data-testid="doctor-back-to-studio-btn"]').first.click()
                elif header_studio:
                    page.locator('[data-testid="back-to-studio-btn"]').first.click()
                page.wait_for_timeout(200)
            except Exception:
                pass

    if shots_dir is not None:
        page.screenshot(path=str(shots_dir / f"{tag}-{width}x{height}-light.png"))

    return {
        "viewport": raw["viewport"],
        "overflowX": raw["overflowX"],
        "visibleInteractiveControls": raw["controlsCount"],
        "zoneCounts": raw["zoneCounts"],
        "hickTotalBits": hick_total,
        "chromeAreaRatio": chrome_ratio,
        "tullisAlignmentEntropyBits": round(hx + hy, 3),
        "tullisDistinctCols": raw["distinctXCols"],
        "tullisDistinctRows": raw["distinctYRows"],
        "sub24pxTargetCount": raw["sub24Count"],
        "sub28pxTargetCount": raw["sub28Count"],
        "sub24pxTargetSamples": raw["sub24Samples"],
        "sub28pxTargetSamples": raw["sub28Samples"],
        "inspectorH2TopPx": round(raw["inspectorH2Rect"]["y"], 1) if raw["inspectorH2Rect"] else None,
        "inspectorEditableInputsCount": raw["inspectorEditableInputsCount"],
        "packageBarVisibleByDefault": raw["packageBarVisible"],
        "packageBarHeightPx": raw["packageBarHeightPx"],
        "quickBarVisible": bool(raw["quickBarRect"]),
        "underlayInlineBuildVisible": bool(raw["underlayInlineBuildRect"]),
        "lineBadgeCount": raw["lineBadgeCount"],
        "coupledTriadScanpathPx": round(triad_perim, 1),
        "statusScatterPerimeterPx": round(status_perim, 1),
        "scanpathApprox": scanpath,
        "coupledGaps": coupled_gaps,
        "workflows": {
            "J1_canvas_to_object_action": j1_metrics,
            "J2_edit_selected_clean_object": j2_metrics,
            "J3_underlay_to_build": j3_metrics,
            "J4_switch_pdf_and_build": j4_metrics,
            "J5_workshops_search_clear": j5_workshops,
            "J6_doctor_refresh_and_back": j6_doctor,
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
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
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
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.set_default_timeout(5000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url, wait_until="networkidle", timeout=15000)
            page.wait_for_timeout(450)
            page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('theme.set', { theme: 'light' })")
            page.wait_for_timeout(200)

            for w, h in VIEWPORTS:
                results[f"{w}x{h}"] = measure_viewport(page, w, h, shots_dir, args.tag)
            browser.close()

        payload = {
            "tag": args.tag,
            "note": "DOM AOI scanpath metrics are geometric approximations, not camera eye-tracking fixations.",
            "viewports": results,
            "pageerrors": errors,
        }
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(payload, ensure_ascii=False))
        return 0 if len(errors) == 0 else 1
    finally:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(timeout=2)
        except Exception:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait(timeout=2)
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
