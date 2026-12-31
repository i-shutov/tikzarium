#!/usr/bin/env python3
"""Check real sketch paint and pointer selection for explicit PGF layer order."""

import argparse
from io import BytesIO

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source, world_position


SOURCE = r"""\documentclass[tikz]{standalone}
\pgfdeclarelayer{background}
\pgfdeclarelayer{foreground}
\pgfsetlayers{background,main,foreground}
\begin{document}
\begin{tikzpicture}
  \begin{pgfonlayer}{foreground}
    \fill[blue] (0,0) -- (3,0) -- (3,3) -- (0,3) -- cycle;
  \end{pgfonlayer}
  \begin{pgfonlayer}{background}
    \fill[red] (1,1) -- (4,1) -- (4,4) -- (1,4) -- cycle;
  \end{pgfonlayer}
\end{tikzpicture}
\end{document}
"""


def verify(page, url):
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    paths = scene.locator('path[data-cst-statement-id]')
    blue = scene.locator('path[data-cst-statement-id][fill="#0000ff"]')
    card = page.get_by_test_id('inspector-clean-primitive-card')
    for source, top_color, hex_color, rgb in (
        (SOURCE, 'blue', '#0000ff', (0, 0, 255)),
        (SOURCE.replace('background,main,foreground', 'foreground,main,background'),
         'red', '#ff0000', (255, 0, 0)),
    ):
        editor = load_source(page, source)
        expect(paths).to_have_count(2)
        x, y = world_position(blue, 2.15, 1.65)
        hit_color = page.evaluate('([x,y]) => document.elementFromPoint(x,y)?.getAttribute("fill")', [x, y])
        assert hit_color == hex_color, (top_color, hit_color, x, y)
        with Image.open(BytesIO(page.screenshot(scale='css'))) as screen:
            pixel = screen.convert('RGB').getpixel((round(x), round(y)))
        assert pixel == rgb, (top_color, pixel, x, y)

        page.mouse.click(x, y)
        line = next(i for i, text in enumerate(source.splitlines(), 1) if f'fill[{top_color}]' in text)
        expect(card).to_contain_text(f'Стр. {line}')
        expect(card).to_contain_text(top_color)
        expect(editor).to_have_value(source)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        verify(page, args.url)
        assert not errors, errors
        browser.close()
    print('PGF layers: changing only pgfsetlayers changes the painted overlap and picked source line PASS')


if __name__ == '__main__':
    main()
