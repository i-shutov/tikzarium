#!/usr/bin/env python3
"""Verify exact byte edits and one Undo for the SCI142 Sarov SV-039 and SV-027 fixtures."""
import argparse
import hashlib
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source
from qa_relative_line_inspector import visible_midpoint


ROOT = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR'
FIXTURES = {
    'SV-039': (
        '7a98b2c96d5b4038c66b0e1615eb8e629b490b19fb7c1f54b5bdf98cf144ae73',
        'end angle=-90, radius = 3]',
        'end angle=-90, radius = 2.5]',
    ),
    'SV-027': (
        'da6a5712ab4cdd6949b55ac0cb05571e96418c47fca4398208b931921c3ac608',
        'of=xaxis and S]',
        'of=xaxis and S, soft clip={domain=-3:-2}]',
    ),
}


def verify(page, url, fixture, source, expected, out):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    editor = load_source(page, source)
    if fixture == 'SV-039':
        scene = page.get_by_test_id('canvas-clean-scene-layer')
        arc = scene.locator('path[stroke="#0000ff"][data-cst-statement-id]')
        expect(arc).to_have_count(1)
        statement = arc.get_attribute('data-cst-statement-id')
        geometry = arc.get_attribute('d')
        page.mouse.click(*visible_midpoint(page, arc))
        card = page.get_by_test_id('inspector-path-curves')
        radius = card.get_by_label('Радиус', exact=True)
        expect(radius).to_have_value('3')
        expect(card.get_by_label('Начальный угол')).to_have_value('90')
        expect(card.get_by_label('Конечный угол')).to_have_value('-90')
        radius.fill('2.5')
        card.get_by_role('button', name='Применить параметры').click()
        assert statement and geometry
        arc_geometry = scene.locator(f'path[data-cst-statement-id="{statement}"][d]:not([stroke="transparent"])')
        expect(arc_geometry).not_to_have_attribute('d', geometry)
    else:
        page.get_by_test_id('inspector-tab-layers-objects').click()
        explorer = page.get_by_test_id('inspector-figure-explorer')
        explorer.get_by_role('button', name='Заливка xaxis–S', exact=True).click()
        card = page.get_by_test_id('inspector-package-object-card')
        expect(card.get_by_label('Кривая A (of=A)')).to_have_value('xaxis')
        expect(card.get_by_label('Кривая B (and B)')).to_have_value('S')
        clip = card.get_by_label('Область soft clip')
        expect(clip).to_have_value('')
        clip.fill('domain=-3:-2')
        clip.press('Enter')

    expect(editor).to_have_value(expected)
    edited = editor.input_value()
    if out:
        out.mkdir(parents=True)
        page.screenshot(path=str(out / 'inspector.png'))
    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(source)
    if fixture == 'SV-039':
        expect(arc_geometry).to_have_attribute('d', geometry)
    assert not errors, errors
    if out:
        for phase, text in [('before', source), ('edited', edited), ('undo', editor.input_value())]:
            target = out / phase
            target.mkdir()
            (target / 'figure.tex').write_bytes(text.encode('utf-8'))
    print(f'{fixture}: exact Inspector edit and one Undo PASS (hosted)')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        for fixture, (digest, old, new) in FIXTURES.items():
            path = ROOT / fixture / 'figure.tex'
            original = path.read_bytes()
            assert hashlib.sha256(original).hexdigest() == digest, fixture
            source = original.decode('utf-8')
            assert source.count(old) == 1, (fixture, old)
            page = browser.new_page(viewport={'width': 1440, 'height': 900})
            verify(page, args.url, fixture, source, source.replace(old, new, 1),
                   (args.out / fixture) if args.out else None)
            page.close()
            assert path.read_bytes() == original, fixture
        browser.close()


if __name__ == '__main__':
    main()
