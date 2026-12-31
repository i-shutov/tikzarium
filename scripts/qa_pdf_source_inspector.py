#!/usr/bin/env python3
"""Check PDF-mode source navigation against immutable SCI142 fixtures."""

import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source


CASES = {
    'SV-006': ('\\tikzfillbetween[of=floor line and A', '\\tikzfillbetween'),
    'SV-012': ('(-2,0) -- ++ (0,7)', '\\draw'),
    'SV-035': ('\\draw \\myrect;', 'Геометрия задана макросом'),
}


def verify_navigation_clears_previous_canvas_selection(page, url):
    page.goto(url)
    source = '\\begin{tikzpicture}\n  \\draw (0,0) -- (1,0);\n  \\draw (0,1) -- (1,1);\n\\end{tikzpicture}\n'
    editor = load_source(page, source)
    paths = page.get_by_test_id('canvas-clean-scene-layer').locator('path[data-cst-statement-id]')
    expect(paths).to_have_count(2)
    point = paths.last.evaluate('''el => {
      const local = el.getPointAtLength(el.getTotalLength() / 2);
      const point = local.matrixTransform(el.getScreenCTM());
      return [point.x, point.y];
    }''')
    page.mouse.click(*point)
    old_card = page.get_by_test_id('inspector-clean-primitive-card')
    expect(old_card.get_by_role('button', name='Стр. 3')).to_be_visible()

    page.get_by_test_id('canvas-mode-pdf-btn').click()
    expect(old_card.get_by_role('button', name='Стр. 3')).to_be_visible()
    card = page.get_by_test_id('inspector-pdf-source-card')
    card.get_by_role('button', name='Объекты исходника').click()
    row = card.get_by_role('button').filter(has=page.get_by_text('Стр. 2', exact=True))
    row.click()
    expect(editor).to_be_focused()
    expect(old_card).to_have_count(0)
    expect(editor).to_have_value(source)
    print('PDF source navigation clears the previous canvas selection without editing')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True, help='URL of the running Studio frontend')
    parser.add_argument('--browser-channel', default=None)
    parser.add_argument('--shots', type=Path)
    args = parser.parse_args()
    corpus = Path(__file__).resolve().parents[1] / 'roadmap/Tikzarium_Scientific_142_R4'
    manifest = json.loads((corpus / 'QA_MANIFEST.json').read_text(encoding='utf-8'))
    entries = {item['id']: item for item in manifest['figures']}
    if args.shots:
        args.shots.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        for case, (needle, label) in CASES.items():
            page = browser.new_page(viewport={'width': 1440, 'height': 900})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(args.url)
            source = (corpus / entries[case]['source_path']).read_text(encoding='utf-8')
            line = next(i for i, text in enumerate(source.splitlines(), 1) if needle in text)
            editor = load_source(page, source)

            page.get_by_test_id('canvas-mode-pdf-btn').click()
            card = page.get_by_test_id('inspector-pdf-source-card')
            expect(card).to_be_visible()
            expect(page.get_by_text('Объектов на холсте:', exact=False)).to_have_count(0)
            card.get_by_role('button', name='Объекты исходника').click()
            row = card.get_by_role('button').filter(has_text=label).filter(
                has=page.get_by_text(f'Стр. {line}', exact=True)
            )
            expect(row).to_have_count(1)
            row.click()
            expect(editor).to_be_focused()
            assert editor.evaluate('el => el.value.slice(0, el.selectionStart).split("\\n").length') == line
            expect(editor).to_have_value(source)
            if args.shots:
                page.screenshot(path=str(args.shots / f'{case}-pdf-source.png'))

            # A source change while the list is open must update its line targets.
            expect(card.get_by_role('button', name='Объекты исходника')).to_have_attribute('aria-expanded', 'true')
            updated = '\n' + source
            editor.fill(updated)
            moved = card.get_by_role('button').filter(has_text=label).filter(
                has=page.get_by_text(f'Стр. {line + 1}', exact=True)
            )
            moved.click()
            expect(editor).to_be_focused()
            assert editor.evaluate('el => el.value.slice(0, el.selectionStart).split("\\n").length') == line + 1
            expect(editor).to_have_value(updated)
            if case == 'SV-035':
                # The worker returns a bounded list even with many recognized paths.
                large = '\\begin{tikzpicture}\n' + '\\draw (0,0) -- (1,1);\n' * 100 + '\\end{tikzpicture}\n'
                editor.fill(large)
                expect(card.get_by_role('listitem')).to_have_count(80)
                expect(card.get_by_text('Список ограничен.', exact=False)).to_be_visible()
            page.get_by_test_id('canvas-mode-sketch-btn').click()
            expect(card).to_have_count(0)
            assert not errors, errors
            page.close()
            print(f'{case}: PDF source navigation, exact line, unchanged source, and updated line PASS')
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        verify_navigation_clears_previous_canvas_selection(page, args.url)
        browser.close()


if __name__ == '__main__':
    main()
