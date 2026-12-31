#!/usr/bin/env python3
"""Exercise conditional data audit and late IPC replies in the production frontend."""

import argparse
import re

from playwright.sync_api import expect, sync_playwright

from qa_canvas_clip_inspector import load_source


AUDIT_STUB = '''
(() => {
  const pending = [];
  window.dataAuditProbe = {
    paths: () => pending.map(item => item.request.paths),
    finish: async (index, digest) => {
      const { request, resolve } = pending[index];
      resolve({ baseDir: request.baseDir, checkedAt: new Date().toISOString(), hasStale: false,
        items: request.paths.map(path => ({ path, status: 'FRESH', bytes: 42,
          sha256: digest.repeat(64), builtSha256: digest.repeat(64), modifiedUnixMs: 1,
          detailRu: 'Stub disk status' })) });
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    },
  };
  window.__TAURI_INTERNALS__ = {
    invoke(command, args) {
      if (command !== 'tz_inspect_data_dependencies') return Promise.resolve(null);
      return new Promise(resolve => pending.push({ request: args.request, resolve }));
    },
  };
})();
'''


def figure(statements):
    return '\n'.join((r'\documentclass[tikz]{standalone}', r'\usepackage{pgfplots}',
                      r'\begin{document}', r'\begin{tikzpicture}', r'\begin{axis}',
                      *statements, r'\end{axis}', r'\end{tikzpicture}', r'\end{document}', ''))


def verify(page, url):
    page.add_init_script(AUDIT_STUB)
    page.goto(url)
    page.get_by_test_id('inspector-tab-object').click()
    card = page.get_by_test_id('inspector-data-audit')
    refresh = card.get_by_role('button', name=re.compile(r'^(Проверить файлы|Проверка…)$'))

    def request(paths):
        index = page.evaluate('dataAuditProbe.paths().length')
        refresh.click()
        expect(refresh).to_be_disabled()
        page.wait_for_function('index => dataAuditProbe.paths().length > index', arg=index)
        assert page.evaluate('index => dataAuditProbe.paths()[index]', index) == paths
        return index

    def finish(index, marker):
        page.evaluate('([index, marker]) => dataAuditProbe.finish(index, marker)', [index, marker])

    def row(path, line):
        return card.locator(f'[data-dependency-path="{path}"][data-dependency-line="{line}"]')

    conditional = figure((r'\ifcase\Curve', r'\addplot table {shared.dat};',
                          r'\or', r'\addplot table {branch.dat};', r'\else',
                          r'\addplot table {fallback.dat};', r'\fi', r'\addplot table {shared.dat};',
                          r'\addplot table {direct.dat};'))
    conditional = conditional.replace(r'\begin{document}', '\n'.join((
        r'\ifdefined\LoadTable', r'\pgfplotstableread{pre.dat}\pre',
        r'\fi \pgfplotstableread{pre.dat}\pre', r'\begin{document}',
    ))).replace(r'\end{document}', '\n'.join((
        r'\iftrue', r'\pgfplotstableread{between.dat}\between', r'\fi',
        r'\begin{tikzpicture}\end{tikzpicture}', r'\end{document}',
    )))
    editor = load_source(page, conditional)
    finish(request(['shared.dat', 'branch.dat', 'fallback.dat', 'direct.dat', 'pre.dat', 'between.dat']), '1')
    for path, line in [('pre.dat', 4), ('shared.dat', 10), ('branch.dat', 12),
                       ('fallback.dat', 14), ('between.dat', 21)]:
        candidate = row(path, line)
        expect(candidate.locator('[data-dependency-status="UNKNOWN"]')).to_be_visible()
        expect(candidate.get_by_text('sha256:', exact=False)).to_have_count(0)
    for path, line in [('pre.dat', 5), ('shared.dat', 16), ('direct.dat', 17)]:
        expect(row(path, line).locator('[data-dependency-status="FRESH"]')).to_be_visible()
        expect(row(path, line).get_by_text('sha256: 111111111111…', exact=False)).to_be_visible()
    expect(card.get_by_text('branch.dat', exact=True)).to_have_count(1)

    initial = figure((r'\addplot table {late.dat};',))
    editor.fill(initial)
    expect(editor).to_have_value(initial)
    old = request(['late.dat'])
    changed = initial.replace('late.dat', 'new.dat')
    editor.fill(changed)
    expect(refresh).to_be_enabled()
    expect(card.get_by_text('late.dat', exact=True)).to_have_count(0)
    page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
    expect(editor).to_have_value(initial)

    active = request(['late.dat'])
    finish(old, '2')
    expect(refresh).to_be_disabled()
    expect(row('late.dat', 6).locator('[data-dependency-status]')).to_have_count(0)
    finish(active, '3')
    expect(refresh).to_be_enabled()
    expect(row('late.dat', 6).locator('[data-dependency-status="FRESH"]')).to_be_visible()
    expect(row('late.dat', 6).get_by_text('sha256: 333333333333…', exact=False)).to_be_visible()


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
    print('SC-DATA-006: conditional rows UNKNOWN, direct rows FRESH, stale replies rejected after edit/Undo (hosted IPC stub)')


if __name__ == '__main__':
    main()
