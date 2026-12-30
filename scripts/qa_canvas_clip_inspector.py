#!/usr/bin/env python3
"""Exercise scoped SVG picking and the Inspector transaction on Windows Edge or Tauri WebView2."""
import argparse
import subprocess
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_tauri_playwright_smoke import wait_for_server


def world_position(reference, x, y):
    return reference.evaluate(
        """(path, [x, y]) => {
          const start = path.getPointAtLength(0);
          const point = new DOMPoint(start.x + x * 100, start.y - y * 100)
            .matrixTransform(path.getScreenCTM());
          return [point.x, point.y];
        }""",
        [x, y],
    )


def click_world(page, x, y, reference):
    page.mouse.click(*world_position(reference, x, y))


def load_source(page, source):
    page.get_by_test_id("editor-tab-full").click()
    editor = page.get_by_test_id("tex-body-textarea")
    editor.fill(source)
    expect(editor).to_have_value(source)
    return editor


def verify(page, fixture, shots):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.get_by_test_id("canvas-mode-sketch-btn").click()
    original_fixture = fixture.read_text(encoding="utf-8")
    editor = load_source(page, original_fixture)
    scene = page.get_by_test_id("canvas-clean-scene-layer")
    paths = scene.locator("path[data-cst-statement-id]")
    expect(paths).to_have_count(3)
    reference = paths.last
    expected_clip = scene.locator("clipPath")
    expect(expected_clip).to_have_count(1)
    target = page.get_by_test_id("inspector-clean-primitive-card")
    empty = page.get_by_test_id("inspector-empty-summary")

    click_world(page, 3.25, 2.4, reference)
    expect(target).to_contain_text("blue!25")
    page.screenshot(path=str(shots / "01-visible-fill.png"))

    click_world(page, 5.4, -1.1, reference)
    expect(empty).to_be_visible()
    for x, y in [(4.5, 2.4), (5, 2.4), (0.25, 0.6)]:
        click_world(page, x, y, reference)
        expect(empty).to_be_visible()
    page.screenshot(path=str(shots / "02-hidden-edge.png"))

    click_world(page, 0.5, 0, reference)
    expect(target).to_contain_text("Outside")
    expect(target).not_to_contain_text("blue!25")
    click_world(page, 5.4, -1.1, reference)
    expect(empty).to_be_visible()
    start = world_position(reference, 3.2, 2.4)
    finish = world_position(reference, 3.5, 2.4)
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*finish, steps=6)
    page.mouse.up()
    expect(editor).not_to_have_value(original_fixture)
    previous = original_fixture.splitlines()
    moved = editor.input_value().splitlines()
    assert len(previous) == len(moved) and [i for i, pair in enumerate(zip(previous, moved)) if pair[0] != pair[1]] == [6], moved
    assert "(-1.00cm,-1.30cm)" in moved[6].replace(" ", ""), moved[6]
    page.get_by_test_id("inspector-undo").click()
    expect(editor).to_have_value(original_fixture)
    click_world(page, 5.4, -1.1, reference)
    expect(empty).to_be_visible()
    print("SC-GEO-007: visible fill selected, hidden edge and duplicate excluded, sibling selected, selection cleared, scoped drag and exact Undo")

    toggle = page.get_by_test_id("inspector-toggle-manual-insert-btn")
    expect(toggle).to_have_attribute("aria-expanded", "false")
    toggle.focus()
    page.keyboard.press("Enter")
    expect(toggle).to_have_attribute("aria-expanded", "true")
    page.keyboard.press("Space")
    expect(toggle).to_have_attribute("aria-expanded", "false")

    simple = "\\begin{tikzpicture}\n\\draw[blue] (0,0) rectangle (2,1);\n\\end{tikzpicture}\n"
    editor = load_source(page, simple)
    outline = scene.locator("path[data-cst-statement-id]").first
    click_world(page, 0.9, 0, outline)
    expect(target).to_contain_text("Прямоугольник")
    field = page.get_by_test_id("clean-prim-field-end_x")
    font = field.evaluate("element => getComputedStyle(element).fontSize")
    assert font == "14px", font
    original_value = field.input_value()
    undo = page.get_by_test_id("inspector-undo")
    field.fill("2.5")
    field.press("Enter")
    expect(field).to_have_value("2.5")
    expect(editor).not_to_have_value(simple)
    page.screenshot(path=str(shots / "03-edit.png"))
    undo.click()
    expect(editor).to_have_value(simple)
    expect(field).to_have_value(original_value)
    field.fill("9")
    field.press("Escape")
    expect(field).to_have_value(original_value)
    expect(editor).to_have_value(simple)

    handle = page.get_by_test_id("clean-handle-end")
    bounds = handle.bounding_box()
    assert bounds is not None, "No drag handle for a literal rectangle"
    hx = bounds["x"] + bounds["width"] / 2
    hy = bounds["y"] + bounds["height"] / 2
    page.mouse.move(hx, hy)
    page.mouse.down()
    page.mouse.move(hx + 25, hy - 16, steps=6)
    page.mouse.up()
    expect(editor).not_to_have_value(simple)
    undo.click()
    expect(editor).to_have_value(simple)

    splitter = page.get_by_test_id("splitter-code-inspector")
    bounds = splitter.bounding_box()
    assert bounds is not None
    sx, sy = bounds["x"] + bounds["width"] / 2, bounds["y"] + 30
    page.mouse.move(sx, sy)
    page.mouse.down()
    page.mouse.move(sx - 90, sy, steps=6)
    page.mouse.up()
    moved = splitter.bounding_box()
    assert moved is not None and moved["x"] < bounds["x"] - 20, (moved, bounds)
    splitter.focus()
    page.keyboard.press("Home")
    expect(page.get_by_test_id("inspector-clean-primitive-card")).to_be_visible()
    page.screenshot(path=str(shots / "04-drag-and-undo.png"))
    assert not errors, errors
    print("INSPECTOR: expand/collapse, select, edit, exact Undo, Escape, drag and exact Undo, splitter PASS")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app-dir", type=Path, required=True)
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument("--shots", type=Path, required=True)
    parser.add_argument("--port", type=int, default=4207)
    parser.add_argument("--native-cdp", help="Loopback CDP endpoint of a disposable native Tauri process")
    args = parser.parse_args()
    args.shots.mkdir(parents=True, exist_ok=True)
    proc = None
    try:
        with sync_playwright() as playwright:
            if args.native_cdp:
                browser = playwright.chromium.connect_over_cdp(args.native_cdp)
                candidates = [page for context in browser.contexts for page in context.pages
                              if "tauri" in page.url or "ipc.localhost" in page.url]
                assert len(candidates) == 1, [page.url for page in candidates]
                page = candidates[0]
                page.bring_to_front()
                width, height = page.evaluate("() => [innerWidth, innerHeight]")
                if width < 1100 or height < 720:
                    page.set_viewport_size({"width": 1440, "height": 900})
                    print(f"Native WebView2 viewport override: {width}x{height} -> 1440x900")
            else:
                vite = args.app_dir.resolve() / "node_modules/vite/bin/vite.js"
                proc = subprocess.Popen(
                    ["node", str(vite), "preview", "--host", "127.0.0.1", "--port", str(args.port), "--strictPort"],
                    cwd=args.app_dir,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                url = f"http://127.0.0.1:{args.port}/"
                wait_for_server(url, proc)
                browser = playwright.chromium.launch(channel="msedge")
                page = browser.new_page(viewport={"width": 1440, "height": 900})
                page.goto(url)
            verify(page, args.fixture, args.shots)
            if not args.native_cdp:
                browser.close()
    finally:
        if proc is not None:
            proc.terminate()
            proc.wait(timeout=10)


if __name__ == "__main__":
    main()
