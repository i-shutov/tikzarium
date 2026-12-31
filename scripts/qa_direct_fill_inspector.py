#!/usr/bin/env python3
"""Verify SV-006 hatching, independent fill routes, and Undo in the source Inspector."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source


FIXTURE = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-006/figure.tex'


def verify(page, url):
    source = FIXTURE.read_bytes().decode('utf-8')
    expected = source.replace('{pattern=north east lines}', '{pattern=north west lines}', 1)
    lines = [number for number, line in enumerate(source.splitlines(), 1) if r'\tikzfillbetween[' in line]
    assert len(lines) == 2 and source.count('{pattern=north east lines}') == 2
    page.goto(url)
    editor = load_source(page, source)
    page.get_by_test_id('canvas-mode-pdf-btn').click()
    card = page.get_by_test_id('inspector-pdf-source-card')
    card.get_by_role('button', name='Объекты исходника').click()
    first = card.get_by_role('button', name=f'Штриховка, строка {lines[0]}')
    second = card.get_by_role('button', name=f'Штриховка, строка {lines[1]}')
    expect(first).to_be_visible()
    expect(second).to_be_visible()
    pattern = card.get_by_role('combobox', name='Рисунок штриховки')
    apply = card.get_by_role('button', name='Применить', exact=True)

    first.click()
    expect(pattern).to_have_value('north east lines')
    expect(apply).to_be_disabled()
    pattern.select_option('north west lines')
    expect(editor).to_have_value(source)
    apply.click()
    expect(editor).to_have_value(expected)
    edited = editor.input_value()

    second.click()
    expect(pattern).to_have_value('north east lines')
    card.get_by_role('button', name='Отмена', exact=True).click()
    expect(editor).to_have_value(expected)
    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(source)
    restored = editor.input_value()

    first.click()
    pattern.select_option('dots')
    next_source = '% новая ревизия\n' + source
    editor.fill(next_source)
    expect(pattern).to_have_count(0)
    card.get_by_role('button', name=f'Штриховка, строка {lines[0] + 1}').click()
    expect(pattern).to_have_value('north east lines')
    expect(apply).to_be_disabled()
    expect(editor).to_have_value(next_source)
    return {'baseline': source, 'edited': edited, 'undo': restored}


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
    print('SV-006: first fill pattern, unchanged second fill, exact Undo and stale draft reset PASS')


if __name__ == '__main__':
    main()
