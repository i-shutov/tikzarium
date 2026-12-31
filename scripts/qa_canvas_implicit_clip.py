#!/usr/bin/env python3
"""Check hosted Sketch paint and hit-testing for implicit and cubic clipping."""

import argparse
from io import BytesIO

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source, world_position


LINEAR = r'\clip (0,0) -- (2,0) -- (2,2);'
CUBIC = r'\clip (0,0) -- (2,0) .. controls (2,2) and (0,2) .. cycle;'
OPAQUE = r'\clip (0,0) -- (2,0) [rounded corners=1cm] -- (2,2);'


def figure(clip):
    return '\n'.join((
        r'\begin{tikzpicture}',
        r'\draw (0,0) -- (0,.5);',
        r'\begin{scope}[shift={(1,1)}]',
        r'\fill[blue] (0,1.3) rectangle (.3,1.6);',
        clip,
        r'\fill[red] (0,0) -- (2,0) -- (2,2) -- (0,2) -- cycle;',
        r'\end{scope}',
        r'\fill[green] (0,2) -- (.6,2) -- (.6,2.6) -- (0,2.6) -- cycle;',
        r'\end{tikzpicture}',
        '',
    ))


def hit(page, point):
    return page.evaluate('([x,y]) => document.elementFromPoint(x,y)?.getAttribute("data-cst-statement-id")', point)


def verify(page, url):
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    reference = scene.locator('path[data-cst-statement-id]').first
    card = page.get_by_test_id('inspector-clean-primitive-card')
    empty = page.get_by_test_id('inspector-empty-summary')
    for clip, included in ((LINEAR, (2.5, 1.25)), (CUBIC, (2, 2.2)), (OPAQUE, (2.5, 1.25))):
        source = figure(clip)
        editor = load_source(page, source)
        red = scene.locator('path[data-cst-statement-id][fill="#ff0000"]')
        red_id = red.get_attribute('data-cst-statement-id')
        outside = world_position(reference, 1.5, 2.72)
        inside = world_position(reference, *included)
        previous = world_position(reference, 1.15, 2.45)
        sibling = world_position(reference, .3, 2.3)
        assert hit(page, previous) == scene.locator('path[fill="#0000ff"]').get_attribute('data-cst-statement-id')
        assert hit(page, sibling) == scene.locator('path[fill="#008000"]').get_attribute('data-cst-statement-id')
        assert hit(page, outside) != red_id
        if clip == OPAQUE:
            expect(scene.locator('clipPath')).to_have_count(0)
            expect(red).to_have_attribute('pointer-events', 'none')
            assert hit(page, inside) != red_id
            page.mouse.click(*inside)
            expect(empty).to_be_visible()
        else:
            expect(scene.locator('clipPath')).to_have_count(1)
            assert hit(page, inside) == red_id
            with Image.open(BytesIO(page.screenshot(scale='css'))) as screen:
                pixels = screen.convert('RGB')
                assert pixels.getpixel(tuple(map(round, inside))) == (255, 0, 0)
                assert pixels.getpixel(tuple(map(round, outside))) != (255, 0, 0)
                assert pixels.getpixel(tuple(map(round, previous))) == (0, 0, 255)
                assert pixels.getpixel(tuple(map(round, sibling))) == (0, 128, 0)
            page.mouse.click(*inside)
            expect(card.get_by_role('button', name='Стр. 6', exact=True)).to_be_visible()
            page.mouse.click(*outside)
            expect(empty).to_be_visible()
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
    print('Implicit and cubic clip paint, picking, exact source, and scope boundaries PASS')


if __name__ == '__main__':
    main()
