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


def verify_package_fill_order(page):
    background = r'\filldraw[fill=blue,draw=blue] (0,0) rectangle (4,3);'
    clipped = (
        r'\begin{scope}',
        r'\clip (1,0) rectangle (3,3);',
        r'\fill[red] (0,.5) -- (4,.5) -- (4,2.5) -- (0,2.5) -- cycle;',
        r'\end{scope}',
    )
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    card = page.get_by_test_id('inspector-clean-primitive-card')
    for commands, clipped_in_front in (((background, *clipped), True), ((*clipped, background), False)):
        source = '\n'.join((r'\begin{tikzpicture}', *commands, r'\end{tikzpicture}', ''))
        editor = load_source(page, source)
        blue = scene.locator('path[data-cst-statement-id][fill="#0000ff"]')
        red = scene.locator('path[data-cst-statement-id][fill="#ff0000"]')
        expect(blue).to_have_count(1)
        expect(red).to_have_count(1)
        for world, expected in (((2, 1.5), red if clipped_in_front else blue), ((.5, 1.5), blue)):
            point = world_position(blue, *world)
            color = expected.get_attribute('fill')
            assert hit(page, point) == expected.get_attribute('data-cst-statement-id'), (world, clipped_in_front, color)
            with Image.open(BytesIO(page.screenshot(scale='css'))) as screen:
                expected_pixel = (255, 0, 0) if color == '#ff0000' else (0, 0, 255)
                assert screen.convert('RGB').getpixel(tuple(map(round, point))) == expected_pixel
            command = clipped[2] if color == '#ff0000' else background
            line = source.splitlines().index(command) + 1
            page.mouse.click(*point)
            expect(card.get_by_role('button', name=f'Стр. {line}', exact=True)).to_be_visible()
            expect(editor).to_have_value(source)


def verify_outline_selection_with_unrelated_clip(page):
    source = '\n'.join((
        r'\begin{tikzpicture}',
        r'\draw[blue] (0,0) rectangle (4,3);',
        r'\draw[red] (6,1.5) circle (1);',
        r'\begin{scope}',
        r'\clip (8,8) rectangle (9,9);',
        r'\end{scope}',
        r'\end{tikzpicture}',
        '',
    ))
    editor = load_source(page, source)
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    rectangle = scene.locator('path[data-cst-statement-id="stmt-0"]')
    card = page.get_by_test_id('inspector-clean-primitive-card')
    for statement, line, world in (('stmt-0', 2, (2, 1.5)), ('stmt-1', 3, (6, 1.5))):
        point = world_position(rectangle, *world)
        assert hit(page, point) == statement
        page.mouse.click(*point)
        expect(card.get_by_role('button', name=f'Стр. {line}', exact=True)).to_be_visible()
        expect(editor).to_have_value(source)


def verify_compound_clip(page):
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    card = page.get_by_test_id('inspector-clean-primitive-card')
    rectangle = '(2,1.5) rectangle (3,2.5)'
    triangle = '(2,1.5) -- (3,1.5) -- (2.5,2.7) -- cycle'
    reversed_triangle = '(2,1.5) -- (2.5,2.7) -- (3,1.5) -- cycle'
    for rule, inner, hole in (
        ('even odd rule', rectangle, True),
        ('nonzero rule', rectangle, False),
        ('even odd rule', triangle, True),
        ('nonzero rule', triangle, True),
        ('nonzero rule', reversed_triangle, False),
    ):
        source = '\n'.join((
            r'\begin{tikzpicture}',
            r'\filldraw[fill=blue,draw=blue] (0,0) rectangle (5,4);',
            rf'\begin{{scope}}[{rule}]',
            rf'\clip (1,.5) rectangle (4,3.5) {inner};',
            r'\fill[red] (0,0) -- (5,0) -- (5,4) -- (0,4) -- cycle;',
            r'\end{scope}',
            r'\end{tikzpicture}',
            '',
        ))
        editor = load_source(page, source)
        blue = scene.locator('path[data-cst-statement-id][fill="#0000ff"]')
        red = scene.locator('path[data-cst-statement-id][fill="#ff0000"]')
        expect(scene.locator('clipPath path')).to_have_count(1)
        expect(blue).to_have_count(1)
        expect(red).to_have_count(1)
        samples = (
            ((.5, 2), blue, (0, 0, 255), 2),
            ((1.5, 2), red, (255, 0, 0), 5),
            ((2.5, 2), blue, (0, 0, 255), 2) if hole else ((2.5, 2), red, (255, 0, 0), 5),
        )
        with Image.open(BytesIO(page.screenshot(scale='css'))) as screen:
            pixels = screen.convert('RGB')
            for world, path, color, line in samples:
                point = world_position(blue, *world)
                assert pixels.getpixel(tuple(map(round, point))) == color, (rule, world)
                assert hit(page, point) == path.get_attribute('data-cst-statement-id'), (rule, world)
                page.mouse.click(*point)
                expect(card.get_by_role('button', name=f'Стр. {line}', exact=True)).to_be_visible()
                expect(editor).to_have_value(source)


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
    verify_package_fill_order(page)
    verify_outline_selection_with_unrelated_clip(page)
    verify_compound_clip(page)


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
    print('Implicit, cubic and compound clip paint, picking, exact source, and scope boundaries PASS')


if __name__ == '__main__':
    main()
