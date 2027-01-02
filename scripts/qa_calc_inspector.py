#!/usr/bin/env python3
"""Verify the calc interpolation edit on straight paths and SCI142 labels."""
import argparse
import re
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
NAMED_SOURCE = SOURCE.replace(
    r'\draw[blue,thick]',
    '\n'.join([r'\coordinate (A) at (0,0); % начало', r'\coordinate (B-1) at (4cm,0cm);', r'\draw[blue,thick]']),
).replace('$(0,0)!0.25!(4,0)$', '$(A)!0.25!(B-1)$')
LABEL_FIXTURE = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F9_3/figure.tex'


def verify(page, url, source):
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    editor = load_source(page, source)
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    path = scene.locator('path[data-cst-statement-id]').last
    before_path = path.get_attribute('d')
    assert before_path and 'L ' in before_path, before_path
    page.mouse.click(*visible_midpoint(page, path))
    card = page.get_by_test_id('inspector-calc-interpolation')
    factor = card.get_by_role('textbox', name='Коэффициент calc')
    apply = card.get_by_role('button', name='Применить коэффициент')
    expect(factor).to_have_value('0.25')
    expect(apply).to_be_disabled()

    factor.fill('1/2')
    apply.click()
    expect(card.get_by_role('alert')).to_be_visible()
    expect(editor).to_have_value(source)
    factor.press('Escape')
    expect(factor).to_have_value('0.25')
    factor.fill('0.75')
    factor.press('Control+Enter')
    expect(editor).to_have_value(source)
    apply.click()
    expect(editor).to_have_value(source.replace('!0.25!', '!0.75!'))
    expect(path).not_to_have_attribute('d', before_path)
    edited = editor.input_value()

    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(source)
    expect(path).to_have_attribute('d', before_path)
    restored = editor.input_value()

    page.mouse.click(*visible_midpoint(page, path))
    factor.fill('0.5')
    changed = source.replace('\\draw[blue,thick]', '\\draw[gray] (0,0) -- (0,-1);\n\\draw[blue,thick]', 1)
    editor.fill(changed)
    expect(card).to_have_count(0)
    expect(editor).to_have_value(changed)

    return {'baseline': source, 'edited': edited, 'undo': restored}


def verify_labels(page, url, out):
    source = LABEL_FIXTURE.read_text(encoding='utf-8')
    labels = [(line, text) for line, text in enumerate(source.splitlines(), 1)
              if re.search(r'\(D[123]b\)!\.5!\(D[123]s\)', text)]
    assert len(labels) == 3
    page.goto(url)
    editor = load_source(page, source)
    for line, text in labels:
        page.get_by_test_id('inspector-tab-layers-objects').click()
        page.get_by_role('button', name=re.compile(r'^Код \(')).click()
        row = page.locator(f'[data-testid^="figure-cst-row-"][data-source-line="{line}"]')
        row.filter(has_text='Положение узла').click()
        card = page.get_by_test_id('inspector-calc-interpolation')
        factor = card.get_by_role('textbox', name='Коэффициент calc')
        apply = card.get_by_role('button', name='Применить коэффициент')
        expect(factor).to_have_value('.5')
        for invalid in ('1/2', '1.01'):
            factor.fill(invalid)
            apply.click()
            expect(card.get_by_role('alert')).to_be_visible()
            expect(editor).to_have_value(source)
        factor.fill('.75')
        apply.click()
        edited = source.replace(text, text.replace('!.5!', '!.75!'))
        expect(editor).to_have_value(edited)
        page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
        expect(editor).to_have_value(source)
        if out:
            for phase, contents in {'baseline': source, 'edited': edited, 'undo': editor.input_value()}.items():
                path = out / f'AK-F9_3-L{line}' / phase / 'figure.tex'
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(contents.encode('utf-8'))
        print(f'AK-F9_3 line {line}: exact factor edit, refused inputs and one Undo')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        for variant, source in [('literal', SOURCE), ('named', NAMED_SOURCE)]:
            page = browser.new_page(viewport={'width': 1440, 'height': 900})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            copies = verify(page, args.url, source)
            assert not errors, errors
            if args.out:
                root = args.out if variant == 'literal' else args.out / variant
                for phase, text in copies.items():
                    path = root / phase / 'figure.tex'
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(text.encode('utf-8'))
            page.close()
            print(f'calc {variant}: selected path, exact factor edit, changed sketch, one Undo, stale draft refused')
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        verify_labels(page, args.url, args.out)
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    main()
