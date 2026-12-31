#!/usr/bin/env python3
"""Check sketch paint order, picking, and drag for mixed CST and package objects."""

import argparse
from io import BytesIO

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source, world_position


RECT = r'\filldraw[fill=blue,draw=blue] (0,0) rectangle (3,3);'
ARROW = r'\node[single arrow,fill=red,minimum height=3cm] at (1.5,1.5) {};'
OTHER_NODE = r'\node[fill=blue!8,minimum size=2cm] at (1.5,1.5) {};'
PATH_ARROW = r'\draw[draw=blue,->,very thick] (0,1.5) -- (3,1.5);'
UNRESOLVED = r'\draw (3.4,0.2) -- (P);'
UNRESOLVED_START = r'\draw (P) -- (4.4,0.2);'
UNPAINTED = r'\draw[draw=none] (3.4,0.5) rectangle (4.2,0.8);'
RED_PATH = r'\fill[red] (1,1) -- (4,1) -- (4,4) -- (1,4) -- cycle;'


def figure(commands, preamble=()):
    return '\n'.join((r'\documentclass[tikz]{standalone}', r'\usetikzlibrary{shapes.arrows}',
                      *preamble, r'\begin{document}', r'\begin{tikzpicture}',
                      *commands, r'\end{tikzpicture}', r'\end{document}', ''))


def line_for(source, command):
    return source.splitlines().index(command) + 1


def verify_overlap(page, source, editor, target, color, rgb):
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    rect = scene.locator('path[data-cst-statement-id][fill="#0000ff"]')
    expect(rect).to_have_count(1)
    expect(page.get_by_test_id(f'canvas-pkg-object-pkg-L{line_for(source, RECT)}')).to_have_count(0)
    x, y = world_position(rect, 1.6, 1.5)
    assert page.evaluate('([x,y]) => document.elementFromPoint(x,y)?.getAttribute("fill")', [x, y]) == color
    with Image.open(BytesIO(page.screenshot(scale='css'))) as screen:
        assert screen.convert('RGB').getpixel((round(x), round(y))) == rgb
    page.mouse.click(x, y)
    card = page.get_by_test_id('inspector-clean-primitive-card')
    expect(card.get_by_role('button', name=f'Стр. {line_for(source, target)}', exact=True)).to_be_visible()
    expect(editor).to_have_value(source)


def verify_package_overlap(page, package_command):
    for package_in_front in (False, True):
        commands = (ARROW, package_command) if package_in_front else (package_command, ARROW)
        source = figure(commands)
        editor = load_source(page, source)
        scene = page.get_by_test_id('canvas-clean-scene-layer')
        arrow = scene.locator('polygon[data-node-shape="single arrow"]')
        package_line = line_for(source, package_command)
        package_id = f'canvas-pkg-object-pkg-L{package_line}'
        expect(page.get_by_test_id(package_id)).to_have_count(1)
        expect(scene.get_by_test_id(package_id)).to_have_count(1)
        if package_command == PATH_ARROW:
            expect(scene.locator('path[data-cst-statement-id]')).to_have_count(0)
            expect(scene.get_by_test_id(package_id).locator('line[marker-end]')).to_have_count(1)
        x, y = arrow.evaluate('''shape => {
          const box = shape.getBBox();
          const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(shape.getScreenCTM());
          return [point.x, point.y];
        }''')
        target = page.evaluate('''([x,y]) => {
          const element = document.elementFromPoint(x,y);
          return element?.closest('[data-testid^="canvas-pkg-object-"]')?.getAttribute('data-testid') ?? element?.getAttribute('data-node-shape');
        }''', [x, y])
        assert target == (package_id if package_in_front else 'single arrow')
        with Image.open(BytesIO(page.screenshot(scale='css'))) as screen:
            pixel = screen.convert('RGB').getpixel((round(x), round(y)))
            if package_in_front:
                assert pixel[0] < 255 and pixel[2] > 0, pixel
            else:
                assert pixel == (255, 0, 0), pixel
        page.mouse.click(x, y)
        clean_card = page.get_by_test_id('inspector-clean-primitive-card')
        if package_in_front:
            package_card = page.get_by_test_id('inspector-package-object-card')
            line = f'Стр. {package_line}'
            expect(clean_card.get_by_role('button', name=line, exact=True).or_(
                package_card.get_by_text(line, exact=True))).to_be_visible()
        else:
            expect(clean_card.get_by_role('button', name=f'Стр. {line_for(source, ARROW)}', exact=True)).to_be_visible()
        expect(editor).to_have_value(source)
        if package_in_front and package_command == PATH_ARROW:
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x + 30, y, steps=6)
            expect(scene.get_by_test_id(package_id)).to_be_visible()
            page.mouse.up()
            expect(editor).not_to_have_value(source)
            moved, original = editor.input_value().splitlines(), source.splitlines()
            assert len(moved) == len(original)
            assert [i + 1 for i, (before, after) in enumerate(zip(original, moved)) if before != after] == [package_line]
            page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
            expect(editor).to_have_value(source)


def verify_arrow_drag(page, focus_canvas=False):
    rotated = ARROW.replace('height=3cm]', 'height=3cm,rotate=90]')
    pair = f'{rotated} {rotated}'
    source = figure((r'\begin{scope}[xscale=2]', r'\clip (.5,.25) rectangle (2.5,2.25);', pair, r'\end{scope}'))
    editor = load_source(page, source)
    layout_button = page.get_by_role('button', name='Режим компоновки панелей')
    if focus_canvas:
        layout_button.click()
        page.get_by_role('button', name='Фокус на холсте').click()
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    arrows = scene.locator('polygon[data-node-shape="single arrow"]')
    expect(arrows).to_have_count(2)
    front = arrows.nth(1)
    package_line = line_for(source, pair)
    for package_id in (f'pkg-L{package_line}', f'pkg-L{package_line}-c1'):
        expect(page.get_by_test_id(f'canvas-pkg-object-{package_id}')).to_have_count(0)
    start, end = front.evaluate('''shape => {
      const box = shape.getBBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const matrix = shape.getScreenCTM();
      return [x, x + 40].map(value => {
        const point = new DOMPoint(value, y).matrixTransform(matrix);
        return [point.x, point.y];
      });
    }''')
    assert page.evaluate('([x,y]) => document.elementFromPoint(x,y)?.dataset.cstStatementId', start) == \
        front.get_attribute('data-cst-statement-id')
    initial_scale = front.evaluate('shape => shape.getScreenCTM().a')
    page.mouse.move(*start)
    page.mouse.down()
    assert abs(front.evaluate('shape => shape.getScreenCTM().a') - initial_scale) < 0.001
    page.mouse.move(*end, steps=6)
    if not focus_canvas:
        expect(editor).to_have_value(source)
    assert front.evaluate('shape => Math.abs(shape.parentElement.transform.baseVal.getItem(0).matrix.e - 40) < 0.1')
    assert arrows.first.evaluate('shape => shape.parentElement.transform.baseVal.numberOfItems') == 0
    page.mouse.up()
    if focus_canvas:
        assert abs(front.evaluate('shape => shape.getScreenCTM().a') - initial_scale) < 0.001
        layout_button.click()
        page.get_by_role('button', name='Три панели').click()
        page.get_by_test_id('editor-tab-full').click()
    expected = source.replace(pair, f"{rotated} {rotated.replace('(1.5,1.5)', '(1.70cm,1.50cm)')}")
    expect(editor).to_have_value(expected)
    expect(arrows).to_have_count(2)
    expect(front).to_have_attribute('stroke', 'var(--tz-link)')
    expect(arrows.first).not_to_have_attribute('stroke', 'var(--tz-link)')
    page.get_by_test_id('inspector-clean-primitive-card').get_by_role('button', name='Удалить элемент', exact=True).click()
    expect(editor).to_have_value(expected.replace(rotated.replace('(1.5,1.5)', '(1.70cm,1.50cm)'), '', 1))
    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(expected)
    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(source)


def verify_duplicate_package_arrows(page):
    pair = f'{PATH_ARROW} {PATH_ARROW}'
    source = figure((ARROW, pair))
    load_source(page, source)
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    line = line_for(source, pair)
    for package_id in (f'pkg-L{line}', f'pkg-L{line}-c1'):
        expect(scene.get_by_test_id(f'canvas-pkg-object-{package_id}').locator('line[marker-end]')).to_have_count(1)
    expect(scene.locator('path[data-cst-statement-id]')).to_have_count(0)


def verify(page, url):
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    fallback = (r'\coordinate (P) at (4,0.2);', UNRESOLVED, UNRESOLVED_START, UNPAINTED)
    for commands, target, color, rgb in (
        ((RECT, ARROW), ARROW, '#ff0000', (255, 0, 0)),
        ((ARROW, RECT), RECT, '#0000ff', (0, 0, 255)),
    ):
        source = figure((*commands, *fallback))
        editor = load_source(page, source)
        verify_overlap(page, source, editor, target, color, rgb)
        for command in (UNRESOLVED, UNRESOLVED_START, UNPAINTED):
            expect(page.get_by_test_id(f'canvas-pkg-object-pkg-L{line_for(source, command)}')).to_have_count(1)
        reverse_id = f'canvas-pkg-object-pkg-L{line_for(source, UNRESOLVED_START)}'
        reverse = page.get_by_test_id(reverse_id).locator('line').last
        x, y = reverse.evaluate('''line => {
          const point = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM());
          return [point.x, point.y];
        }''')
        assert page.evaluate('''([x,y]) => document.elementFromPoint(x,y)
            ?.closest('[data-testid^="canvas-pkg-object-"]')?.getAttribute('data-testid')''', [x, y]) == reverse_id

    rect = page.get_by_test_id('canvas-clean-scene-layer').locator('path[data-cst-statement-id][fill="#0000ff"]')
    start = world_position(rect, 0.6, 0.6)
    end = world_position(rect, 1.1, 0.6)
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*end, steps=6)
    page.mouse.up()
    expect(editor).not_to_have_value(source)
    moved = editor.input_value().splitlines()
    original = source.splitlines()
    assert len(moved) == len(original)
    assert [i + 1 for i, (before, after) in enumerate(zip(original, moved)) if before != after] == [line_for(source, RECT)]
    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(source)

    commands = (r'\begin{pgfonlayer}{back}', RECT, r'\end{pgfonlayer}', RED_PATH)
    order = (r'\pgfdeclarelayer{back}', r'\pgfsetlayers{back,main}')
    layered = figure(commands, order)
    editor = load_source(page, layered)
    verify_overlap(page, layered, editor, RED_PATH, '#ff0000', (255, 0, 0))
    verify_package_overlap(page, OTHER_NODE)
    verify_package_overlap(page, PATH_ARROW)
    verify_arrow_drag(page)
    verify_arrow_drag(page, focus_canvas=True)
    verify_duplicate_package_arrows(page)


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
    print('Paint and hit follow source and PGF layer order; unresolved package paths and drag with Undo PASS')


if __name__ == '__main__':
    main()
