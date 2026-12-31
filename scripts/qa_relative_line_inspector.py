#!/usr/bin/env python3
"""Verify the SV-012 relative line endpoint transaction in Studio's frontend."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source


FIXTURE = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-012/figure.tex'


def visible_midpoint(page, path):
    def geometry():
        return path.evaluate("""el => {
            const point = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM());
            const rect = el.ownerSVGElement.getBoundingClientRect();
            return { point: [point.x, point.y], rect: rect.toJSON() };
        }""")

    frame = geometry()
    x, y = frame['point']
    rect = frame['rect']
    if x < rect['left'] or x > rect['right']:
        start = rect['left'] + 32
        pan = rect['left'] + rect['width'] / 4 - x
        center = rect['top'] + rect['height'] / 2
        page.mouse.move(start, center)
        page.mouse.down(button='middle')
        page.mouse.move(start + pan, center, steps=8)
        page.mouse.up(button='middle')
        x, y = geometry()['point']
    assert rect['left'] < x < rect['right'] and rect['top'] < y < rect['bottom'], (x, y)
    return x, y


def verify(page, url):
    source = FIXTURE.read_bytes().decode('utf-8')
    expected = source.replace('++ (0,7)', '++ (0,6)', 1)
    line = next(number for number, text in enumerate(source.splitlines(), 1) if '++ (0,7)' in text)
    assert source.count('++ (0,7)') == 1
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    editor = load_source(page, source)
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    path = scene.locator('path[data-cst-statement-id][d="M -200 380 L -200 -320"]')
    page.mouse.click(*visible_midpoint(page, path))
    card = page.get_by_test_id('inspector-clean-primitive-card')
    expect(card.get_by_role('button', name=f'Стр. {line}')).to_be_visible()
    x = card.get_by_role('textbox', name='ΔX')
    y = card.get_by_role('textbox', name='ΔY')
    apply = card.get_by_role('button', name='Применить смещение')
    expect(x).to_have_value('0')
    expect(y).to_have_value('7')
    expect(apply).to_be_disabled()

    y.fill(r'\bad')
    apply.click()
    expect(card.get_by_role('alert')).to_be_visible()
    expect(editor).to_have_value(source)
    y.press('Escape')
    expect(y).to_have_value('7')
    expect(card.get_by_role('alert')).to_have_count(0)

    y.fill('6')
    expect(editor).to_have_value(source)
    y.press('Control+Enter')
    expect(editor).to_have_value(source)
    apply.click()
    expect(editor).to_have_value(expected)
    expect(scene.locator('path[data-cst-statement-id][d="M -200 380 L -200 -220"]')).to_have_count(1)
    edited = editor.input_value()

    page.get_by_test_id('inspector-undo').click()
    expect(editor).to_have_value(source)
    expect(path).to_have_count(1)
    restored = editor.input_value()

    page.mouse.click(*visible_midpoint(page, path))
    expect(y).to_have_value('7')
    y.fill('5')
    opening = '\\begin{tikzpicture}\n'
    updated = source.replace(opening, opening + '  \\draw (-4,0) -- ++(0,2);\n', 1)
    editor.fill(updated)
    expect(card.get_by_role('textbox', name='ΔY')).to_have_count(0)
    reindexed_path = scene.locator('path[data-cst-statement-id="stmt-2"]')
    page.mouse.click(*visible_midpoint(page, reindexed_path))
    expect(card.get_by_role('button', name=f'Стр. {line + 1}')).to_be_visible()
    expect(y).to_have_value('7')
    expect(apply).to_be_disabled()
    expect(editor).to_have_value(updated)

    return {'baseline': source, 'edited': edited, 'undo': restored}


def verify_chain(page, url):
    source = r"""\begin{tikzpicture}
\draw[blue,thick] (0,0) -- + (1,0) -- ++ (0,1) -- +(2,0); % keep both relative modes
\end{tikzpicture}
"""
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    editor = load_source(page, source)
    path = page.get_by_test_id('canvas-clean-scene-layer').locator('path[data-cst-statement-id]').last
    before = path.get_attribute('d')
    card = page.get_by_test_id('inspector-clean-primitive-card')
    segments = card.get_by_role('combobox', name='Относительный сегмент пути')
    y = card.get_by_role('textbox', name='ΔY')
    apply = card.get_by_role('button', name='Применить смещение')

    page.mouse.click(*visible_midpoint(page, path))
    expect(segments).to_have_value('0')
    y.fill('.2')
    segments.select_option('1')
    expect(y).to_have_value('1')
    expect(apply).to_be_disabled()
    y.fill('1.5')
    apply.click()
    expect(editor).to_have_value(source.replace('++ (0,1)', '++ (0,1.5)'))
    expect(path).not_to_have_attribute('d', before)
    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(source)
    expect(path).to_have_attribute('d', before)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    parser.add_argument('--check-chain', action='store_true')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        copies = verify(page, args.url)
        if args.check_chain:
            verify_chain(page, args.url)
        assert not errors, errors
        browser.close()
    if args.out:
        for phase, text in copies.items():
            path = args.out / phase / 'figure.tex'
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(text.encode('utf-8'))
    print('SV-012: canvas selection, literal validation, exact Inspector patch, SVG change, Undo and draft reset PASS')


if __name__ == '__main__':
    main()
