#!/usr/bin/env python3
"""Verify the calc interpolation edit on a selectable straight TikZ path."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source
from qa_relative_line_inspector import visible_midpoint


SOURCE = r"""\documentclass[tikz,border=4pt]{standalone}
\usetikzlibrary{calc}
\begin{document}
\begin{tikzpicture}
\useasboundingbox (-.5,-.5) rectangle (5,2);
\draw[blue,thick] (0,1) -- ($(0,0)!0.25!(4,0)$); % original endpoints
\end{tikzpicture}
\end{document}
"""


def verify(page, url):
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    editor = load_source(page, SOURCE)
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    path = scene.locator('path[data-cst-statement-id]').last
    before_path = path.get_attribute('d')
    page.mouse.click(*visible_midpoint(page, path))
    card = page.get_by_test_id('inspector-calc-interpolation')
    factor = card.get_by_role('textbox', name='Коэффициент calc')
    apply = card.get_by_role('button', name='Применить коэффициент')
    expect(factor).to_have_value('0.25')
    expect(apply).to_be_disabled()

    factor.fill('1/2')
    apply.click()
    expect(card.get_by_role('alert')).to_be_visible()
    expect(editor).to_have_value(SOURCE)
    factor.press('Escape')
    expect(factor).to_have_value('0.25')
    factor.fill('0.75')
    factor.press('Control+Enter')
    expect(editor).to_have_value(SOURCE)
    apply.click()
    expect(editor).to_have_value(SOURCE.replace('!0.25!', '!0.75!'))
    expect(path).not_to_have_attribute('d', before_path)
    edited = editor.input_value()

    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(SOURCE)
    expect(path).to_have_attribute('d', before_path)
    restored = editor.input_value()

    page.mouse.click(*visible_midpoint(page, path))
    factor.fill('0.5')
    changed = SOURCE.replace('\\draw[blue,thick]', '\\draw[gray] (0,0) -- (0,-1);\n\\draw[blue,thick]', 1)
    editor.fill(changed)
    expect(card).to_have_count(0)
    expect(editor).to_have_value(changed)

    return {'baseline': SOURCE, 'edited': edited, 'undo': restored}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        copies = verify(page, args.url)
        assert not errors, errors
        browser.close()
    if args.out:
        for phase, text in copies.items():
            path = args.out / phase / 'figure.tex'
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(text.encode('utf-8'))
    print('calc: selected path, exact factor edit, changed sketch, one Undo, stale draft refused')


if __name__ == '__main__':
    main()
