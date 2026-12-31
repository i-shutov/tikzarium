#!/usr/bin/env python3
"""Verify that PGFPlots axis options are edited as separate source transactions."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source


SOURCE = r"""\documentclass[tikz,border=5pt]{standalone}
\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\pgfplotsset{author axes/.style={grid=major}}
\begin{document}
\begin{tikzpicture}
\begin{axis}[
  at={(1cm,1cm)}, anchor=south west, scale only axis,
  width=5cm, height=3cm, xmin=0, xmax=2, ymin=0, ymax=2,
  author axes, xtick={0,1,2}, axis y line=left, axis x line=bottom,
  xlabel={$x$}, ylabel={$y$}, % preserve original axes
]
\addplot coordinates {(0,0) (1,2) (2,1)};
\end{axis}
\end{tikzpicture}
\end{document}
"""


def verify(page, url):
    page.goto(url)
    page.get_by_test_id('canvas-mode-sketch-btn').click()
    editor = load_source(page, SOURCE)
    axis = page.locator('[data-testid^="canvas-pkg-object-"]').filter(has_text='pgfplots·axis')
    expect(axis).to_have_count(1)
    axis.locator('rect').click(position={'x': 40, 'y': 35})
    controls = page.get_by_test_id('pgfplots-axis-options')
    chooser = controls.get_by_role('combobox', name='Параметр оси')
    apply = controls.get_by_role('button', name='Применить', exact=True)
    ticks = controls.get_by_role('textbox', name='Деления X (xtick)')
    expect(ticks).to_have_value('{0,1,2}')
    expect(apply).to_be_disabled()
    ticks.fill('0, compat=1.10')
    apply.click()
    expect(controls.get_by_role('alert')).to_be_visible()
    expect(editor).to_have_value(SOURCE)
    ticks.fill('0, .5, 1, 2')
    ticks.press('Control+Enter')
    expect(editor).to_have_value(SOURCE)
    apply.click()
    expected_ticks = SOURCE.replace('xtick={0,1,2}', 'xtick={0, .5, 1, 2}')
    expect(editor).to_have_value(expected_ticks)
    edited_ticks = editor.input_value()

    undo = page.get_by_role('button', name='Отменить правку (Undo)', exact=True)
    undo.click()
    expect(editor).to_have_value(SOURCE)
    axis.locator('rect').click(position={'x': 40, 'y': 35})
    chooser.select_option('axis y line')
    position = controls.get_by_role('combobox', name='Расположение оси Y (axis y line)')
    expect(position).to_have_value('left')
    position.select_option('right')
    apply.click()
    expect(editor).to_have_value(SOURCE.replace('axis y line=left', 'axis y line=right'))
    edited_position = editor.input_value()
    undo.click()
    expect(editor).to_have_value(SOURCE)
    restored = editor.input_value()

    axis.locator('rect').click(position={'x': 40, 'y': 35})
    chooser.select_option('xticklabels')
    labels = controls.get_by_role('textbox', name='Подписи делений X (xticklabels)')
    labels.fill('zero, one')
    apply.click()
    expect(controls.get_by_role('alert')).to_be_visible()
    expect(editor).to_have_value(SOURCE)
    labels.fill('zero, one, two')
    apply.click()
    expect(editor).to_have_value(SOURCE.replace(
        'ylabel={$y$}, %', 'ylabel={$y$}, xticklabels={zero, one, two} %',
    ))
    edited_labels = editor.input_value()
    undo.click()
    expect(editor).to_have_value(SOURCE)

    axis.locator('rect').click(position={'x': 40, 'y': 35})
    ticks.fill('4, 5')
    changed_source = SOURCE.replace(
        '\\begin{axis}[\n',
        '\\begin{axis}[xtick={4,5}]\\end{axis}\n\\begin{axis}[\n',
        1,
    )
    editor.fill(changed_source)
    expect(axis).to_have_count(2)
    expect(controls).to_have_count(0)
    expect(editor).to_have_value(changed_source)

    return {
        'baseline': SOURCE, 'edited-ticks': edited_ticks, 'edited-position': edited_position,
        'edited-labels': edited_labels, 'undo': restored,
    }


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
    print('PGFPlots: exact tick/label/axis position patches, one Undo per edit and stale axis refusal PASS')


if __name__ == '__main__':
    main()
