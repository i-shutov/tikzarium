#!/usr/bin/env python3
"""Exercise arc and ellipse edits on one closed TikZ path in Studio."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source
from qa_relative_line_inspector import visible_midpoint


SOURCE = r"""\documentclass[tikz,border=4pt]{standalone}
\begin{document}
\begin{tikzpicture}
\useasboundingbox (-.5,-1) rectangle (7,3);
\draw[blue,thick] (0,0) -- (2,0)
  arc[start angle=0, end angle=90, radius=1cm] -- cycle
  (4,1) ellipse (.8 and .45); % оба сегмента сохраняют формат
\end{tikzpicture}
\end{document}
"""


def verify(page, url, check_stroke_width=False):
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    editor = load_source(page, SOURCE)
    scene = page.get_by_test_id('canvas-clean-scene-layer')
    path = scene.locator('path[data-cst-statement-id]').last
    expect(path).to_be_visible()
    baseline_path = path.get_attribute('d')
    assert 'Z' in baseline_path, baseline_path
    card = page.get_by_test_id('inspector-path-curves')
    undo = page.get_by_role('button', name='Отменить правку (Undo)', exact=True)
    apply = card.get_by_role('button', name='Применить параметры')
    copies = {'baseline': SOURCE}

    page.mouse.click(*visible_midpoint(page, path))
    angle = card.get_by_role('textbox', name='Конечный угол')
    radius = card.get_by_role('textbox', name='Радиус (cm)', exact=True)
    expect(angle).to_have_value('90')
    radius.fill('0')
    angle.fill('135')
    apply.click()
    expect(card.get_by_role('alert')).to_be_visible()
    expect(editor).to_have_value(SOURCE)
    radius.fill('1.4')
    angle.press('Control+Enter')
    expect(editor).to_have_value(SOURCE)
    apply.click()
    expect(editor).to_have_value(SOURCE.replace('end angle=90, radius=1cm', 'end angle=135, radius=1.4cm'))
    expect(path).not_to_have_attribute('d', baseline_path)
    copies['arc'] = editor.input_value()
    undo.click()
    expect(editor).to_have_value(SOURCE)
    expect(path).to_have_attribute('d', baseline_path)
    copies['undo-arc'] = editor.input_value()

    page.mouse.click(*visible_midpoint(page, path))
    card.get_by_role('combobox', name='Сегмент пути').select_option(index=1)
    ry = card.get_by_role('textbox', name='Радиус Y')
    expect(ry).to_have_value('.45')
    ry.fill('.75')
    apply.click()
    expect(editor).to_have_value(SOURCE.replace('ellipse (.8 and .45)', 'ellipse (.8 and .75)'))
    expect(path).not_to_have_attribute('d', baseline_path)
    copies['ellipse'] = editor.input_value()
    undo.click()
    expect(editor).to_have_value(SOURCE)
    expect(path).to_have_attribute('d', baseline_path)
    copies['undo-ellipse'] = editor.input_value()

    if check_stroke_width:
        page.mouse.click(*visible_midpoint(page, path))
        width = page.get_by_role('combobox', name='Локальная толщина обводки')
        expect(width).to_have_value('thick')
        thickness_before = float(path.get_attribute('stroke-width'))
        width.select_option('ultra thick')
        expect(editor).to_have_value(SOURCE.replace('[blue,thick]', '[blue,ultra thick]'))
        expect(path).to_have_attribute('d', baseline_path)
        page.mouse.click(*visible_midpoint(page, path))
        expect(width).to_have_value('ultra thick')
        assert float(path.get_attribute('stroke-width')) > thickness_before
        undo.click()
        expect(editor).to_have_value(SOURCE)

    page.mouse.click(*visible_midpoint(page, path))
    angle.fill('60')
    modified = SOURCE.replace('\\draw[blue', '\\draw (0,1) -- (1,1);\n\\draw[blue', 1)
    editor.fill(modified)
    expect(card).to_have_count(0)
    expect(editor).to_have_value(modified)
    return copies


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    parser.add_argument('--check-stroke-width', action='store_true')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        copies = verify(page, args.url, args.check_stroke_width)
        assert not errors, errors
        browser.close()
    if args.out:
        for phase, source in copies.items():
            path = args.out / phase / 'figure.tex'
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(source.encode('utf-8'))
    print('arc+ellipse: exact patches, changed sketch, one Undo each, rejected invalid and stale edits')


if __name__ == '__main__':
    main()
