#!/usr/bin/env python3
"""Playwright interactive regression smoke & visual capture for TikZarium Studio (`dist/`).

Verifies:
1. Windows 11 font stacks & ClearType CSS hygiene (Cascadia Mono, Segoe UI Variable Text,
   no `antialiased` on `<body>`, no `font-mono` on status bar `<footer>`).
2. Full 5-domain switching & return (`Все модули -> Asy -> Typst -> UML -> BPMN ->
   Научный TikZ -> К LaTeX / TikZ`) with 0 uncaught page errors and domain bar hidden.
3. Russian ЙЦУКЕН keyboard layout (`ctrlKey + code='KeyK' + key='л'`) opens Command Palette
   in both LaTeX/TikZ and BPMN modes.
4. `Escape` inside inline Asymptote & Typst tabs never kicks back to LaTeX/TikZ.
5. First and repeated jump to line 7 resets horizontal `scrollLeft` to 0.
6. Opt-in live automation bridge (`?automation=1` -> `window.__TIKZARIUM_STUDIO_API__`)
   controls domain switching, toolset presets, source patch + undo, and returns live snapshots.
7. Optional `--screenshots-dir` captures 1360x820 PNGs across all 5 domains + popover
   in both `light` and `midnight` themes for visual review.
"""
import argparse
import os
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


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
    parser.add_argument("--browser-channel", default=None, help="Optional installed Chromium channel, e.g. msedge")
    parser.add_argument("--screenshots-dir", default="", help="Optional dir for 1360x820 PNG visual review")
    args = parser.parse_args()

    app_dir = Path(args.app_dir).resolve()
    if not (app_dir / "dist" / "index.html").is_file():
        print(f"ERROR: dist/index.html missing under {app_dir}", file=sys.stderr)
        return 2

    shots_dir: Path | None = Path(args.screenshots_dir).resolve() if args.screenshots_dir else None
    if shots_dir is not None:
        shots_dir.mkdir(parents=True, exist_ok=True)

    vite_bin = app_dir / "node_modules" / ".bin" / ("vite.cmd" if os.name == "nt" else "vite")
    vite_entry = app_dir / "node_modules" / "vite" / "bin" / "vite.js"
    preview_args = ["preview", "--port", str(args.port), "--strictPort", "--host", "127.0.0.1"]
    if os.name == "nt" and vite_entry.is_file():
        # Own the Node process directly, so terminating preview also stops the server.
        cmd = ["node", str(vite_entry), *preview_args]
    else:
        cmd = ([str(vite_bin)] if vite_bin.is_file() else ["npx", "vite"]) + preview_args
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
            browser = p.chromium.launch(channel=args.browser_channel)
            page = browser.new_page(viewport={"width": 1360, "height": 820})
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url + "?automation=1", wait_until="networkidle")
            page.wait_for_timeout(450)

            # 1. Fonts & ClearType CSS hygiene
            info = page.evaluate("""() => {
              const cs = getComputedStyle(document.documentElement);
              const footer = document.querySelector('footer');
              return {
                fontMono: cs.getPropertyValue('--font-mono').trim(),
                fontSans: cs.getPropertyValue('--font-sans').trim(),
                bodyHasAntialiased: document.body.classList.contains('antialiased'),
                footerHasFontMono: footer ? footer.classList.contains('font-mono') : null,
                liveApiPresent: Boolean(window.__TIKZARIUM_STUDIO_API__),
              };
            }""")
            print("FONTS_INFO:", info)
            assert info["fontMono"].startswith(('"Cascadia Mono"', "Cascadia Mono")), info
            assert info["fontSans"].startswith(('"Segoe UI Variable Text"', "Segoe UI Variable Text")), info
            assert info["bodyHasAntialiased"] is False, info
            assert info["footerHasFontMono"] is False, info
            assert info["liveApiPresent"] is True, "window.__TIKZARIUM_STUDIO_API__ missing with ?automation=1"

            # Optional visual shots in Light theme
            if shots_dir is not None:
                page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('theme.set', { theme: 'light' })")
                page.wait_for_timeout(200)
                page.screenshot(path=str(shots_dir / "light-01-tex.png"))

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
            if shots_dir is not None:
                page.wait_for_timeout(150)
                page.screenshot(path=str(shots_dir / "light-02-popover.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(120)

            # Asy inline Escape must NOT exit to LaTeX/TikZ
            page.locator('[data-testid="domain-mode-tab-asy"]').click()
            page.locator('[data-testid="asymptote-source-editor"]').wait_for(state="visible", timeout=5000)
            if shots_dir is not None:
                page.wait_for_timeout(200)
                page.screenshot(path=str(shots_dir / "light-03-asy.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            assert page.locator('[data-testid="asymptote-source-editor"]').is_visible(), "Esc exited inline Asymptote!"

            # Typst inline Escape must NOT exit to LaTeX/TikZ
            page.locator('[data-testid="domain-mode-tab-typ"]').click()
            page.locator('[data-testid="typst-workbench-modal"]').wait_for(state="visible", timeout=5000)
            if shots_dir is not None:
                page.wait_for_timeout(200)
                page.screenshot(path=str(shots_dir / "light-04-typst.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            assert page.locator('[data-testid="domain-mode-tab-typ"]').get_attribute("aria-pressed") == "true", "Esc exited inline Typst!"

            # UML & BPMN + RU Ctrl+K inside BPMN
            page.locator('[data-testid="domain-mode-tab-uml"]').click()
            page.locator('[data-testid="uml-workbench-panel"]').wait_for(state="visible", timeout=5000)
            if shots_dir is not None:
                page.wait_for_timeout(200)
                page.screenshot(path=str(shots_dir / "light-05-uml.png"))
            page.locator('[data-testid="domain-mode-tab-bpmn"]').click()
            page.locator('[data-testid="bpmn-workbench"]').wait_for(state="visible", timeout=5000)
            if shots_dir is not None:
                page.wait_for_timeout(200)
                page.screenshot(path=str(shots_dir / "light-06-bpmn.png"))
            dispatch_ru_ctrl_k()
            page.locator(palette_sel).wait_for(state="visible", timeout=5000)
            page.keyboard.press("Escape")
            page.locator(palette_sel).wait_for(state="hidden", timeout=5000)

            # Live API round-trip: theme switch to midnight + domain switch + source patch + undo
            api_pre = page.evaluate("""() => {
              const api = window.__TIKZARIUM_STUDIO_API__;
              const r1 = api.execute('theme.set', { theme: 'midnight' });
              const r2 = api.execute('domain.switch', { domain: 'tex' });
              const r3 = api.execute('toolset.apply_preset', { preset: 'sci-tikz' });
              const before = api.getSnapshot();
              const r4 = api.execute('source.set', { source: before.source + '\\n% live-api-check' });
              return { r1, r2, r3, r4, beforeRev: before.revision, beforeSource: before.source };
            }""")
            page.wait_for_timeout(200)
            api_mid = page.evaluate("""() => {
              const api = window.__TIKZARIUM_STUDIO_API__;
              const afterSet = api.getSnapshot();
              const r5 = api.execute('authoring.undo');
              return { r5, afterSource: afterSet.source, afterRev: afterSet.revision };
            }""")
            page.wait_for_timeout(200)
            api_post = page.evaluate("""() => window.__TIKZARIUM_STUDIO_API__.getSnapshot()""")
            api_check = {
              "r1": api_pre["r1"],
              "r2": api_pre["r2"],
              "r3": api_pre["r3"],
              "r4": api_pre["r4"],
              "r5": api_mid["r5"],
              "changed": "% live-api-check" in api_mid["afterSource"],
              "revDelta": api_mid["afterRev"] - api_pre["beforeRev"],
              "reverted": "% live-api-check" not in api_post["source"],
            }
            print("LIVE_API_CHECK:", api_check)
            assert api_check["r1"]["ok"] and api_check["r2"]["ok"] and api_check["r3"]["ok"]
            assert api_check["r4"]["ok"] and api_check["r5"]["ok"] and api_check["changed"] and api_check["reverted"]
            page.wait_for_timeout(250)
            if shots_dir is not None:
                page.screenshot(path=str(shots_dir / "midnight-01-tex.png"))
                page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('toolset.apply_preset', { preset: 'all' })")
                page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('domain.switch', { domain: 'bpmn' })")
                page.wait_for_timeout(250)
                page.screenshot(path=str(shots_dir / "midnight-02-bpmn.png"))
                page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('domain.switch', { domain: 'tex' })")
                page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('toolset.apply_preset', { preset: 'sci-tikz' })")
                page.wait_for_timeout(200)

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

            # Wave UIX-1..5 checks: clean-TikZ startup, layout popover, Inspector above fold, live API sync, Doctor hygiene
            init_snap = page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('source.get', {})")
            assert init_snap["result"]["filename"] == "optics_lens.tex", f"unexpected startup file: {init_snap}"
            assert "tikzarium:n1:" not in init_snap["result"]["source"], "startup source must not emit legacy n1 markers"
            assert page.locator('[data-testid="toggle-compact-meta-btn"]').count() == 0, "legacy meta toggle must be hidden on clean doc"

            insp_h2 = page.locator("aside h2").first.bounding_box()
            assert insp_h2 and insp_h2["y"] < 200, f"active object heading should be above fold (<200px), got {insp_h2}"

            page.locator('button[aria-label="Режим компоновки панелей"]').click()
            page.wait_for_timeout(100)
            page.locator('button:has-text("Фокус на коде")').click()
            page.wait_for_timeout(120)
            page.locator('button[aria-label="Режим компоновки панелей"]').click()
            page.wait_for_timeout(100)
            page.locator('button:has-text("Три панели")').click()
            page.wait_for_timeout(120)

            styled = page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('tikz.style.upsert', { styleName: 'qaStyle', bodyRaw: 'thick' })")
            assert styled["ok"], f"live tikz.style.upsert failed: {styled}"
            page.wait_for_timeout(120)
            after_style = page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('source.get', {}).result.source")
            assert "qaStyle/.style={thick}" in after_style, "live API mutation did not reach live buffer"
            page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('authoring.undo', {})")
            page.wait_for_timeout(100)
            after_undo = page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('source.get', {}).result.source")
            assert "qaStyle/.style={thick}" not in after_undo, "undo did not revert live API mutation"

            page.evaluate("() => window.__TIKZARIUM_STUDIO_API__.execute('doctor.open', {})")
            page.wait_for_timeout(200)
            assert page.locator('header [data-testid="save-doc-btn"]').count() == 0, "Doctor leaked .tex Save button"
            page.locator('[data-testid="back-to-studio-btn"]').click()
            page.wait_for_timeout(150)

            # A match message belongs to the source and query that produced it.
            ta = page.get_by_test_id("tex-body-textarea")
            original = ta.input_value()
            token = "qa-search-notice-token"
            source_with_match = original + "\n% " + token
            ta.fill(source_with_match)
            search_button = page.get_by_role("button", name="Поиск", exact=True)
            if search_button.get_attribute("aria-expanded") == "true":
                search_button.click()
            search_button.click()
            query = page.get_by_role("textbox", name="Строка поиска в исходном коде")
            query.fill(token)
            ta.click()
            page.keyboard.press("Control+f")
            expect(query).to_be_focused()
            expect(query).to_have_value(token)
            ta.click()
            ta.evaluate("""editor => editor.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'а', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true
            }))""")
            expect(query).to_be_focused()
            expect(query).to_have_value(token)
            print("FIND_SHORTCUT_REFOCUS_EN_RU_PASS")
            next_hit = page.get_by_test_id("editor-find-next-btn")
            count = page.get_by_test_id("editor-search-match-count")
            notice = page.get_by_test_id("editor-nav-notice")
            previous_hit = notice.filter(has_text="Совпадение 1 из 1")
            query.fill(token)
            next_hit.click()
            expect(previous_hit).to_be_visible()
            ta.fill(original)
            expect(count).to_have_text("0")
            expect(previous_hit).to_have_count(0)

            ta.fill(source_with_match)
            next_hit.click()
            expect(previous_hit).to_be_visible()
            query.fill(token + "-missing")
            expect(count).to_have_text("0")
            expect(previous_hit).to_have_count(0)

            query.fill(token)
            page.get_by_test_id("editor-search-toggle-replace-btn").click()
            page.get_by_role("textbox", name="Текст замены").fill("qa-search-notice-updated")
            page.get_by_role("button", name="Заменить", exact=True).click()
            expect(count).to_have_text("0")
            expect(notice).to_contain_text("Заменено 1 вхождение")
            print("SEARCH_NOTICE_REGRESSION_PASS")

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
