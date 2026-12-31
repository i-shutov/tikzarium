#!/usr/bin/env node
// Runs against an isolated native Studio instance on the same Win11 desktop.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const [rootArg, port, pid, scenario] = process.argv.slice(2);
const checkSelectionReset = scenario === '--selection-reset';
const root = path.resolve(rootArg);
const out = path.join(root, 'evidence');
const routes = [
  ['SV-006', '\\tikzfillbetween[of=floor line and A', '\\tikzfillbetween'],
  ['SV-012', '(-2,0) -- ++ (0,7)', '\\draw'],
  ['SV-035', '\\draw \\myrect;', 'Геометрия задана макросом'],
];
const sourceHashes = {
  'SV-006': 'ccded037c530b5c5e83569194da9473cce4ba9bfab3994325886f717a12e57ef',
  'SV-012': 'b6dec4b8b7ad31975a781ffe822b6d961b7aa42899ff6f5009c8623dbf513378',
  'SV-035': 'dd8d92bb0397cede60d621cd12d2a62ff408ffbc301d08a55da9478b2d53101e',
};
const editor = '[data-testid="tex-body-textarea"]';
const card = '[data-testid="inspector-pdf-source-card"]';
const raster = '[data-testid="pdf-pane-real-raster"]';
const freshness = '[data-testid="pdf-freshness-bar"]';
const testId = name => `[data-testid="${name}"]`;
const q = JSON.stringify;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const write = (file, value) => fs.writeFileSync(path.join(out, file), `${JSON.stringify(value, null, 2)}\n`);

async function until(callback, label, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await callback();
    if (result) return result;
    await delay(200);
  }
  throw new Error(`Timed out: ${label}`);
}

async function main() {
  fs.mkdirSync(out, { recursive: false });
  const endpoint = `http://127.0.0.1:${port}`;
  async function discovery(suffix) {
    try { return await (await fetch(endpoint + suffix, { signal: AbortSignal.timeout(1000) })).json(); }
    catch { return null; }
  }
  const page = await until(async () => (await discovery('/json/list'))?.find(p =>
    p.type === 'page' && /^https?:\/\/tauri\.localhost\//.test(p.url)), 'WebView2 target');
  const socketUrl = new URL(page.webSocketDebuggerUrl);
  assert.equal(socketUrl.hostname, '127.0.0.1');
  const ws = new WebSocket(socketUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let nextId = 0;
  const waiting = new Map();
  const errors = [];
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    const pending = waiting.get(message.id);
    if (pending) {
      waiting.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
      else pending.resolve(message.result);
    }
  };
  function cdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} timed out`)); }, 12_000);
      waiting.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function js(expression) {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function click(selector) {
    assert.equal(await js(`(() => {
      const el = document.querySelector(${q(selector)});
      if (!el || el.disabled || !el.getClientRects().length) return false;
      el.focus(); el.click(); return true;
    })()`), true, selector);
  }
  async function shot(name) {
    const img = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(img.data, 'base64'));
  }
  async function expandSourceList() {
    const selector = `${card} > button`;
    const expanded = await until(() => js(`document.querySelector(${q(selector)})?.getAttribute('aria-expanded')`), 'source list control');
    if (expanded === 'false') await click(selector);
  }
  async function selectedCards() {
    return js(`(() => {
      const read = id => document.querySelector('[data-testid="' + id + '"]')?.innerText ?? null;
      return {
        clean: read('inspector-clean-primitive-card'),
        package: read('inspector-package-object-card'),
        undoVisible: Boolean(document.querySelector('[data-testid="inspector-undo"]')?.getClientRects().length),
        objectTabSelected: document.querySelector('[data-testid="inspector-tab-object"]')?.getAttribute('aria-selected') === 'true',
        sourceListExpanded: document.querySelector(${q(`${card} > button`)})?.getAttribute('aria-expanded') === 'true' &&
          Boolean(document.querySelector(${q(`${card} li button`)})?.getClientRects().length),
      };
    })()`);
  }
  function verifyOldSelection(state) {
    assert.match(state.clean ?? '', /Отрезок TikZ/);
    assert.match(state.clean, /Стр\.\s*58\b/);
    assert.equal(state.undoVisible, true);
    assert.equal(state.objectTabSelected, true);
  }
  async function dialog(action, selector, target) {
    await click(selector);
    const done = spawnSync('C:\\DevTools\\Python313\\python.exe', [
      path.join(root, 'qa_native_pdf_dialog.py'), pid, action, target,
    ], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
    assert.equal(done.status, 0, `Native ${action} dialog: ${done.stdout || ''} ${done.stderr || ''} ${done.error || ''}`);
  }
  async function nativePdf(id, bytes) {
    const target = path.join(out, `${id}.pdf`);
    await click(testId('canvas-mode-sketch-btn'));
    await dialog('save', testId('download-rendered-pdf-btn'), target);
    const pdf = await until(() => fs.existsSync(target) && fs.statSync(target).size > 10 && fs.readFileSync(target), 'PDF export');
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
    const info = spawnSync('pdfinfo.exe', [target], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
    assert.equal(info.status, 0, info.stderr);
    assert.match(info.stdout, /^Pages:\s+1\s*$/m);
    fs.writeFileSync(path.join(out, `${id}-pdfinfo.txt`), info.stdout, 'utf8');
    assert.equal(sha(bytes), sha(fs.readFileSync(path.join(root, `${id}.tex`))), 'Source bytes on disk');
    return sha(pdf);
  }
  async function measureStale(source, href) {
    const probe = path.join(root, 'capture-stale.js');
    if (!fs.existsSync(probe)) return { status: 'NOT_RUN', reason: 'Geometry probe absent' };
    await click(testId('canvas-mode-pdf-btn'));
    const offset = source.indexOf('++ (0,7)') + '++ (0,'.length;
    assert.equal(source[offset], '7');
    await js(`(() => { const el = document.querySelector(${q(editor)}); el.focus(); el.setSelectionRange(${offset}, ${offset + 1}); })()`);
    await cdp('Input.insertText', { text: '6' });
    try {
      await until(() => js(`Boolean(document.querySelector(${q(testId('pdf-stale-header-notice'))}))`), 'stale PDF marker');
      assert.equal(await js(`document.querySelector(${q(raster)}).getAttribute('href')`), href);
      await expandSourceList();
      const rowSelector = `${card} li button`;
      await until(() => js(`Boolean([...document.querySelectorAll(${q(rowSelector)})].find(
        button => button.lastElementChild?.textContent.trim() === 'Стр. 46' && button.textContent.includes('\\\\draw'))) `), 'SV-012 source row');
      const measurements = [];
      for (const [width, height] of [[1440, 900], [1360, 820], [1024, 640]]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await js(`[...document.querySelectorAll(${q(rowSelector)})].find(
          button => button.lastElementChild?.textContent.trim() === 'Стр. 46' && button.textContent.includes('\\\\draw')).click()`);
        await until(() => js(`document.activeElement?.matches(${q(editor)}) &&
          document.querySelector('[data-backdrop-line="46"]')?.textContent.includes('++ (0,6)')`), `Stale route source at ${width}×${height}`);
        await delay(350);
        const measured = await js(fs.readFileSync(probe, 'utf8'));
        assert.deepEqual([measured.viewport.width, measured.viewport.height], [width, height]);
        measurements.push(measured);
        await shot(`SV-012-stale-${width}x${height}`);
      }
      write('stale-route.json', { measurements });
      return { status: 'PASS', count: measurements.length };
    } finally {
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await js(`document.querySelector(${q(editor)}).focus()`);
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
      await until(() => js(`document.querySelector(${q(editor)}).value === ${q(source)}`), 'restore source after measurement');
    }
  }

  const results = [];
  let staleRoute = { status: 'NOT_RUN' };
  try {
    await cdp('Runtime.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const version = await discovery('/json/version');
    assert.ok(version.Browser);
    write('webview.json', { browser: version.Browser, userAgent: version['User-Agent'], url: page.url, viewport: [1440, 900] });
    await until(async () => {
      try { return await js(`typeof window.__TAURI_INTERNALS__?.invoke === 'function' && Boolean(document.querySelector(${q(editor)}))`); }
      catch { return false; } // Initial WebView navigation can replace the execution context.
    }, 'native Studio editor');

    const cases = checkSelectionReset ? routes.filter(([id]) => id === 'SV-035') : routes;
    for (const [id, needle, label] of cases) {
      console.log(`${id} open`);
      const file = path.join(root, `${id}.tex`);
      const bytes = fs.readFileSync(file);
      assert.equal(sha(bytes), sourceHashes[id], `${id} must match the SCI142 manifest`);
      const source = bytes.toString('utf8').replace(/\r\n/g, '\n');
      const line = source.split('\n').findIndex(text => text.includes(needle)) + 1;
      assert.ok(line > 0);
      await dialog('open', 'button[aria-label="Открыть файл .tex"]', file);
      await until(() => js(`document.title.includes(${q(`${id}.tex`)})`), `active ${id}`);
      await click(testId('editor-tab-full'));
      assert.equal(await js(`document.querySelector(${q(editor)}).value`), source);
      const beforePdf = checkSelectionReset ? await selectedCards() : null;
      if (beforePdf) verifyOldSelection(beforePdf);
      await click(testId('canvas-mode-pdf-btn'));
      console.log(`${id} build`);
      await click(testId('canvas-empty-pdf-build-btn'));
      const href = await until(() => js(`(() => {
        const fresh = document.querySelector(${q(freshness)})?.textContent;
        return fresh?.includes('Актуален') && document.querySelector(${q(raster)})?.getAttribute('href');
      })()`), `${id} current native raster`, 90_000);
      assert.ok(href.startsWith('data:image/png;base64,'));
      const png = Buffer.from(href.split(',')[1], 'base64');
      assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
      fs.writeFileSync(path.join(out, `${id}-rendered.png`), png);
      await expandSourceList();
      const beforeJump = checkSelectionReset ? await until(async () => {
        const cards = await selectedCards();
        return cards.sourceListExpanded ? cards : false;
      }, 'expanded PDF source list with objects') : null;
      if (beforeJump) {
        verifyOldSelection(beforeJump);
        await shot(`${id}-before-jump`);
      }
      const clicked = await until(() => js(`(() => {
        const target = [...document.querySelectorAll(${q(`${card} li button`)})].find(button =>
          button.lastElementChild?.textContent.trim() === ${q(`Стр. ${line}`)} && button.textContent.includes(${q(label)}));
        if (!target) return null;
        target.scrollIntoView({ block: 'nearest' }); target.focus(); target.click();
        return target.textContent.trim();
      })()`), 'source row');
      const state = await until(() => js(`(() => {
        const e = document.querySelector(${q(editor)});
        const focusedLine = e.value.slice(0, e.selectionStart).split(String.fromCharCode(10)).length;
        if (document.activeElement !== e || focusedLine !== ${line}) return null;
        return { focusedLine, title: document.title, source: e.value, freshness: document.querySelector(${q(freshness)})?.textContent };
      })()`), 'editor focus and line');
      assert.equal(state.source, source);
      assert.match(state.freshness, /Актуален/);
      let selectionReset;
      if (checkSelectionReset) {
        const afterJump = await selectedCards();
        assert.deepEqual(afterJump, {
          clean: null, package: null, undoVisible: false,
          objectTabSelected: true, sourceListExpanded: true,
        });
        assert.equal(await js(`document.querySelector(${q(raster)}).getAttribute('href')`), href);
        selectionReset = { beforePdf, beforeJump, afterJump, pdfRasterUnchanged: true };
      }
      await shot(`${id}-inspector`);
      const pdfSha256 = await nativePdf(id, bytes);
      if (selectionReset) {
        const afterReturnToSketch = await selectedCards();
        assert.deepEqual(afterReturnToSketch, {
          clean: null, package: null, undoVisible: false,
          objectTabSelected: true, sourceListExpanded: false,
        });
        selectionReset.afterReturnToSketch = afterReturnToSketch;
      }
      const result = { id, status: 'PASS', clicked, ...state, source: undefined, selectionReset, sourceSha256: sha(bytes), rasterSha256: sha(png), pdfSha256 };
      results.push(result);
      write('results.json', { results, staleRoute, errors });
      console.log(`${id} PDF, source navigation, bytes and export PASS`);
      if (id === 'SV-012') {
        try { staleRoute = await measureStale(source, href); }
        catch (error) {
          staleRoute = { status: 'FAIL', reason: String(error) };
          assert.equal(await js(`document.querySelector(${q(editor)}).value`), source);
        }
        write('results.json', { results, staleRoute, errors });
      }
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    try {
      await shot('failure');
      write('failure-ui.json', { text: await js('document.body.innerText.slice(-12000)') });
    } catch { /* preserve original failure */ }
    write('results.json', { results, staleRoute, errors, failure: error.stack || String(error) });
    throw error;
  } finally { ws.close(); }
}

if (scenario !== undefined && !checkSelectionReset) throw new Error(`Unknown scenario: ${scenario}`);
main().catch(error => { console.error(error); process.exitCode = 1; });
