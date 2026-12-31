#!/usr/bin/env python3
"""Check TeX editor tab fallback and source preservation in hosted Studio."""

import argparse

from playwright.sync_api import expect, sync_playwright


WRAPPED = "\n".join([
    r"\documentclass{article}",
    r"\usepackage{tikz}",
    r"\begin{document}",
    r"\begin{tikzpicture}",
    r"\draw (0,0) -- (1,1);",
    r"\end{tikzpicture}",
    r"\end{document}",
    "",
])
BARE = "\r\n".join([
    r"\begin{tikzpicture}",
    "% Байты — маркер 🧪",
    r"\draw (0,0) -- (1,1);",
    r"\end{tikzpicture}",
    "",
])


def open_tex(target, name, source):
    target.evaluate("""(element, {name, source}) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([source], name, {type: 'text/plain'}));
      element.dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer}));
    }""", {"name": name, "source": source})


def verify_source(page, filename, source):
    page.wait_for_function("""({filename, source}) => {
      const snapshot = window.__TIKZARIUM_STUDIO_API__?.execute('source.get')?.result;
      return snapshot?.filename === filename && snapshot.source === source;
    }""", arg={"filename": filename, "source": source})


def verify(page, url):
    page.add_init_script("window.__TIKZARIUM_ENABLE_AUTOMATION__ = true;")
    page.goto(url)
    body = page.get_by_test_id('tex-body-textarea')
    preamble = page.get_by_test_id('tex-preamble-textarea')
    body_tab = page.get_by_test_id('editor-tab-body')
    full_tab = page.get_by_test_id('editor-tab-full')
    preamble_tab = page.get_by_test_id('editor-tab-preamble')
    chooser = page.get_by_role('combobox', name='Выбор активного документа .tex')

    for tab in ('preamble', 'full'):
        wrapped_name, bare_name = f'{tab}-wrapped.tex', f'{tab}-bare.tex'
        open_tex(body, wrapped_name, WRAPPED)
        verify_source(page, wrapped_name, WRAPPED)
        page.get_by_test_id(f'editor-tab-{tab}').click()
        previous = preamble if tab == 'preamble' else body
        previous.focus()
        open_tex(previous, bare_name, BARE)
        verify_source(page, bare_name, BARE)
        expect(body_tab).to_have_attribute('aria-selected', 'true')
        expect(preamble_tab).to_have_count(0)
        expect(full_tab).to_have_count(0)
        expect(body).to_have_value(BARE.replace('\r\n', '\n'))
        expect(body).to_be_focused()

        marker = 'маркер 🧪'
        body.evaluate("""(element, marker) => {
          const end = element.value.indexOf(marker) + marker.length;
          element.setSelectionRange(end, end);
        }""", marker)
        page.keyboard.insert_text(' + α')
        verify_source(page, bare_name, BARE.replace(marker, marker + ' + α'))
        page.get_by_role('button', name='Отменить правку (Undo)', exact=True).click()
        verify_source(page, bare_name, BARE)

        chooser.select_option(label=f'{wrapped_name} (с диска ОС)')
        verify_source(page, wrapped_name, WRAPPED)
        expect(body_tab).to_have_attribute('aria-selected', 'true')

    preamble_tab.click()
    chooser.focus()
    chooser.select_option(label='full-bare.tex (с диска ОС)')
    verify_source(page, 'full-bare.tex', BARE)
    expect(body).to_be_visible()
    expect(chooser).to_be_focused()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--browser-channel')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.browser_channel)
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        page.set_default_timeout(8_000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        verify(page, args.url)
        assert not errors, errors
        browser.close()
    print('Editor tabs: Preamble/Full fallback, focus, exact CRLF/Unicode edits and Undo PASS')


if __name__ == '__main__':
    main()
