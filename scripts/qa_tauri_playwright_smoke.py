#!/usr/bin/env python3
"""Playwright interactive regression smoke for TikZarium Studio frontend (`dist/`).

Verifies:
1. Windows 11 font stacks & ClearType CSS hygiene (Cascadia Mono, Segoe UI Variable Text,
   no `antialiased` on `<body>`, no `font-mono` on status bar `<footer>`).
2. Full 5-domain switching & return (`Все модули -> Asy -> Typst -> UML -> BPMN ->
   Научный TikZ -> К LaTeX / TikZ`) with 0 uncaught page errors and domain bar hidden.
3. Russian ЙЦУКЕН keyboard layout (`ctrlKey + code='KeyK' + key='л'`) opens Command Palette
   in both LaTeX/TikZ and BPMN modes.
4. `Escape` inside inline Asymptote & Typst tabs never kicks back to LaTeX/TikZ.
5. First and repeated jump to line 7 resets horizontal `scrollLeft` to 0.
"""
import argparse
import os
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright


def wait_for_server(url: str, proc: subprocess.Popen[bytes], timeout_s: float = 15.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"vite preview exited early with code {proc.returncode}")
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"vite preview did not start at {url} within {timeout_s}s")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app-dir", required=True, help="Path to apps/tikzarium-studio-tauri")
    parser.add_argument("--port", type=int, default=4179)
    args = parser.parse_args()

    app_dir = Path(args.app_dir).resolve()
    if not (app_dir / "dist" / "index.html").is_file():
        print(f"ERROR: dist/index.html missing under {app_dir}", file=sys.stderr)
        return 2

    vite_bin = app_dir / "node_modules" / ".bin" / ("vite.cmd" if os.name == "nt" else "vite")
    cmd = (
        [str(vite_bin), "preview", "--port", str(args.port), "--strictPort", "--host", "127.0.0.1"]
        if vite_bin.is_file()
        else ["npx", "vite", "preview", "--port", str(args.port), "--strictPort", "--host", "127.0.0.1"]
    )
    url = f"http://127.0.0.1:{args.port}/"
    proc = subprocess.Popen(
        cmd,
        cwd=str(app_dir),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=(os.name != "nt"),
    )
    try:
        wait_for_server(url, proc)
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1360, "height": 820})
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url, wait_until="networkidle")
            page.wait_for_timeout(400)

            # 1. Fonts & ClearType CSS hygiene
            info = page.evaluate("""() => {
              const cs = getComputedStyle(document.documentElement);
              const footer = document.querySelector('footer');
              return {
                fontMono: cs.getPropertyValue('--font-mono').trim(),
                fontSans: cs.getPropertyValue('--font-sans').trim(),
                bodyHasAntialiased: document.body.classList.contains('antialiased'),
                footerHasFontMono: footer ? footer.classList.contains('font-mono') : null,
              };
            }""")
            print("FONTS_INFO:", info)
            assert info["fontMono"].startswith(('"Cascadia Mono"', "Cascadia Mono")), info
            assert info["fontSans"].startswith(('"Segoe UI Variable Text"', "Segoe UI Variable Text")), info
            assert info["bodyHasAntialiased"] is False, info
            assert info["footerHasFontMono"] is False, info

            # 2. Russian ЙЦУКЕН Ctrl+K opens Command Palette in LaTeX/TikZ
            def dispatch_ru_ctrl_k():
                page.evaluate("""() => {
                  window.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'л', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true
                  }));
                }""")

            palette_sel = '[role="dialog"][aria-labelledby="cmd-palette-title"]'
            dispatch_ru_ctrl_k()
            page.locator(palette_sel).wait_for(state="visible", timeout=5000)
            page.keyboard.press("Escape")
            page.locator(palette_sel).wait_for(state="hidden", timeout=5000)

            # 3. Domain bar starts hidden
            assert page.locator('[data-testid="workspace-domain-mode-bar"]').count() == 0

            # 4. Enable all modules and switch Asy -> Typst -> UML -> BPMN
            page.locator('[data-testid="workspace-toolset-btn"]').click()
            page.locator('[data-testid="toolset-preset-all"]').click()
            page.keyboard.press("Escape")
            page.wait_for_timeout(120)

            # Asy inline Escape must NOT exit to LaTeX/TikZ
            page.locator('[data-testid="domain-mode-tab-asy"]').click()
            page.wait_for_timeout(200)
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            assert page.locator('[data-testid="asymptote-source-editor"]').is_visible(), "Esc exited inline Asymptote!"

            # Typst inline Escape must NOT exit to LaTeX/TikZ
            page.locator('[data-testid="domain-mode-tab-typ"]').click()
            page.wait_for_timeout(200)
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            assert page.locator('[data-testid="domain-mode-tab-typ"]').get_attribute("aria-pressed") == "true", "Esc exited inline Typst!"

            # UML & BPMN + RU Ctrl+K inside BPMN
            page.locator('[data-testid="domain-mode-tab-uml"]').click()
            page.locator('[data-testid="uml-workbench-panel"]').wait_for(state="visible", timeout=5000)
            page.locator('[data-testid="domain-mode-tab-bpmn"]').click()
            page.locator('[data-testid="bpmn-workbench"]').wait_for(state="visible", timeout=5000)
            dispatch_ru_ctrl_k()
            page.locator(palette_sel).wait_for(state="visible", timeout=5000)
            page.keyboard.press("Escape")
            page.locator(palette_sel).wait_for(state="hidden", timeout=5000)

            # Switch back to sci-tikz while in BPMN, then click К LaTeX / TikZ
            page.locator('[data-testid="workspace-toolset-btn"]').click()
            page.locator('[data-testid="toolset-preset-sci-tikz"]').click()
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            page.get_by_role("button", name="К LaTeX / TikZ").click()
            page.wait_for_timeout(300)

            root_len = page.evaluate("() => document.getElementById('root')?.innerHTML.length || 0")
            domain_bar_after = page.locator('[data-testid="workspace-domain-mode-bar"]').count()
            print(f"RETURN_CHECK: errors={len(errors)} root_len={root_len} domain_bar_after={domain_bar_after}")
            assert len(errors) == 0, f"pageerrors: {errors}"
            assert root_len > 5000, f"root_len too small: {root_len}"
            assert domain_bar_after == 0, f"domain_bar_after={domain_bar_after}"

            # 5. Repeated jump to line 7 resets horizontal scrollLeft to 0
            page.locator('[data-testid="editor-tab-full"]').click()
            page.wait_for_timeout(150)
            if page.locator('[data-testid="tex-body-textarea"]').count() == 0:
                page.locator('[data-testid="editor-goto-line-trigger"]').click()
                page.wait_for_timeout(150)
                goto_input = page.locator('input[type="number"], input[placeholder*="строк"]').first
                goto_input.fill("7")
                goto_input.press("Enter")
                page.wait_for_timeout(200)

            ta = page.locator('[data-testid="tex-body-textarea"]')
            ta.wait_for(state="visible", timeout=5000)
            if ta.evaluate("el => el.getAttribute('wrap')") != "off":
                page.locator('[data-testid="editor-softwrap-toggle"]').click()
                page.wait_for_timeout(120)

            ta.click()
            page.keyboard.press("Control+End")
            page.keyboard.press("Enter")
            page.keyboard.insert_text("% " + "x" * 350)
            page.wait_for_timeout(120)

            for attempt in (1, 2):
                before = ta.evaluate("el => { el.scrollLeft = 200; return el.scrollLeft; }")
                assert before > 0, f"attempt {attempt}: could not scroll horizontally"
                page.locator('[data-testid="editor-goto-line-trigger"]').click()
                page.wait_for_timeout(120)
                goto_input = page.locator('input[type="number"], input[placeholder*="строк"]').first
                goto_input.fill("7")
                goto_input.press("Enter")
                page.wait_for_timeout(250)
                after = ta.evaluate("el => el.scrollLeft")
                print(f"SCROLL_CHECK_{attempt}: before={before} after={after}")
                assert after == 0, f"attempt {attempt}: expected scrollLeft=0, got {after}"

            assert len(errors) == 0, f"pageerrors at end: {errors}"
            browser.close()
        print("PLAYWRIGHT_SMOKE_PASS")
        return 0
    finally:
        if os.name != "nt":
            try:
                os.killpg(proc.pid, signal.SIGTERM)
                proc.wait(timeout=5)
            except (ProcessLookupError, subprocess.TimeoutExpired):
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        else:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
