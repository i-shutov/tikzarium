#!/usr/bin/env python3
"""Verify that a delayed CP09 patch stays bound to its original Studio document."""
import argparse
import hashlib
import json

from playwright.sync_api import expect, sync_playwright


SOURCE = r"""\documentclass[tikz]{standalone}
\begin{document}
\begin{tikzpicture}
\draw[blue!50!black,smooth,thick] plot[domain=-1.6:1.6,samples=50] (\x,{exp(-\x*\x)});
\end{tikzpicture}
\end{document}
"""
UPDATED = SOURCE.replace('samples=50', 'samples=80')
DIGEST = hashlib.sha256(SOURCE.encode()).hexdigest()
COPY_A = 'cp09-a.tex'
COPY_B = 'cp09-b.tex'

IPC_STUB = r"""
config => {
  const pending = [];
  const copies = [...config.copies];
  const root = '/cp09-fixtures/';
  const digest = async source => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  };
  window.cp09Probe = {
    requests: () => pending.map(item => item.req),
    finish: async index => {
      const { req, resolve } = pending[index];
      const key = req.key + '=';
      const start = req.source.indexOf(key) + key.length;
      const end = start + req.expectedOld.length;
      if (start < key.length || req.source.slice(start, end) !== req.expectedOld) {
        throw new Error('Unsupported CP09 mock plan span');
      }
      const byteStart = new TextEncoder().encode(req.source.slice(0, start)).length;
      const byteEnd = new TextEncoder().encode(req.source.slice(0, end)).length;
      resolve({
        ok: true, refusalCode: null, refusalRu: null, sourceRevision: req.revision,
        beforeSha256: await digest(req.source), utf16Start: start, utf16End: end,
        byteStart, byteEnd, expectedOld: req.expectedOld, replacement: req.replacement,
        descriptionRu: 'CP09: изменено samples',
      });
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    },
  };
  window.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      if (command === 'plugin:dialog|open') {
        const filename = copies.shift();
        if (!filename) throw new Error('Unexpected extra Open');
        return root + filename;
      }
      if (command === 'tz_open_document') {
        const filename = args.path.slice(root.length);
        if (!config.copies.includes(filename) || !args.docId) throw new Error('Unexpected Open DTO');
        return {
          docId: args.docId, path: args.path, filename, source: config.source,
          sourceSha256: config.digest, classDeclared: true, lineEnding: 'LF',
        };
      }
      if (command === 'tz_scan_scientific_source') {
        const { source, revision } = args;
        const pattern = /\\draw[^\n]*samples=([0-9]+)[^\n]*;/;
        const match = pattern.exec(source);
        const start = match?.index;
        const end = match ? start + match[0].length : 0;
        const instances = match ? [{
          index: 0, kind: 'native_plot', kindLabelRu: 'Нативный график TikZ (plot)',
          confidence: 'lexical', parentAxis: null, byteStart: start, byteEnd: end,
          utf16Start: start, utf16End: end,
          lineStart: source.slice(0, start).split('\n').length,
          lineEnd: source.slice(0, end).split('\n').length,
          optionUtf16Start: null, optionUtf16End: null,
          properties: [{ key: 'samples', currentValue: match[1], help: null }],
        }] : [];
        return {
          ok: true, revision, sourceSha256: await digest(source),
          refusalCode: null, refusalRu: null, instances, resources: [], resourcesRefusalRu: null,
        };
      }
      if (command === 'tz_plan_scientific_literal_edit') {
        return new Promise(resolve => pending.push({ req: args.req, resolve }));
      }
      return null;
    },
  };
}
"""


def verify(page, url, *, switch_document):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    config = {'source': SOURCE, 'digest': DIGEST, 'copies': [COPY_A, COPY_B] if switch_document else [COPY_A]}
    page.add_init_script(f'({IPC_STUB})({json.dumps(config)})')
    page.goto(url)
    open_file = page.get_by_role('button', name='Открыть файл .tex', exact=True)
    document = page.get_by_label('Выбор активного документа .tex')
    editor = page.get_by_test_id('tex-body-textarea')
    footer = page.get_by_role('contentinfo')
    undo = page.get_by_role('button', name='Отменить правку (Undo)', exact=True)
    dirty = page.get_by_label('Есть несохранённые изменения')

    def option(filename):
        return f'{filename} (диск ОС)'

    def expect_document(filename):
        expect(document.locator('option:checked')).to_have_text(option(filename))
        expect(editor).to_have_value(SOURCE)
        expect(footer.get_by_text('PDF: не собран (ред. #1)', exact=False)).to_be_visible()
        expect(undo).to_be_disabled()
        expect(dirty).to_have_count(0)

    open_file.click()
    page.get_by_test_id('editor-tab-full').click()
    expect_document(COPY_A)
    if switch_document:
        open_file.click()
        expect_document(COPY_B)
        document.select_option(label=option(COPY_A))
        expect_document(COPY_A)

    page.get_by_test_id('inspector-tab-layers-objects').click()
    card = page.get_by_test_id('cp09-scientific-inspector-card')
    card.get_by_role('button', name='Нативный график TikZ (plot)', exact=True).click()
    samples = card.get_by_role('textbox')
    applied_marker = card.get_by_text('✓ Применено', exact=True)
    expect(samples).to_have_value('50')
    samples.fill('80')
    samples.press('Enter')
    page.wait_for_function('cp09Probe.requests().length === 1')
    assert page.evaluate('cp09Probe.requests()') == [{
        'source': SOURCE, 'revision': 1, 'instanceIndex': 0, 'key': 'samples',
        'expectedOld': '50', 'replacement': '80',
    }]
    expect_document(COPY_A)

    if switch_document:
        document.select_option(label=option(COPY_B))
        expect_document(COPY_B)
        expect(samples).to_be_visible()
        marker_while_pending = applied_marker.count()
        page.evaluate('cp09Probe.finish(0)')
        assert editor.input_value() == SOURCE, (
            'CP09 reply for A changed equal-revision document B after the switch'
        )
        assert marker_while_pending == 0, 'CP09 card B showed an applied marker while A was pending'
        expect_document(COPY_B)
        expect(samples).to_have_value('50')
        expect(applied_marker).to_have_count(0)
        document.select_option(label=option(COPY_A))
        expect_document(COPY_A)
    else:
        page.evaluate('cp09Probe.finish(0)')
        expect(document.locator('option:checked')).to_have_text(option(COPY_A))
        expect(editor).to_have_value(UPDATED)
        expect(footer.get_by_text('PDF: не собран (ред. #2)', exact=False)).to_be_visible()
        expect(dirty).to_be_visible()
        expect(applied_marker).to_be_visible()
        undo.click()
        expect_document(COPY_A)
    assert len(page.evaluate('cp09Probe.requests()')) == 1
    assert not errors, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        for switch_document in (False, True):
            page = browser.new_page(viewport={'width': 1440, 'height': 900})
            verify(page, args.url, switch_document=switch_document)
            page.close()
            print(f'CP09: {"stale A→B response rejected" if switch_document else "same-document reply and one Undo"} PASS')
        browser.close()


if __name__ == '__main__':
    main()
