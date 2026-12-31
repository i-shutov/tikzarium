#!/usr/bin/env node
// Native Win11 G3. CDP observes the editor and opens dialogs. QPC, input and frame hashes come from Win32.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const [rootArg, port, pidArg, python, onlyLines] = process.argv.slice(2);
const root = path.resolve(rootArg);
const pid = Number(pidArg);
const out = path.join(root, 'evidence');
const editor = '[data-testid="tex-body-textarea"]';
const line = '[data-backdrop-line="5"]';
const anchor = '% G3NATIVE';
const openSelector = 'button[aria-label="Открыть файл .tex"]';
const saveSelector = 'button[aria-label="Сохранить документ (Ctrl+S)"]';
const q = JSON.stringify;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const elapsed = (start, end) => Number(BigInt(end) - BigInt(start)) / 1e6;
const write = (file, value) => fs.writeFileSync(path.join(out, file), `${JSON.stringify(value, null, 2)}\n`);

async function until(fn, label, timeout = 45_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Timed out: ${label}`);
}

function client(send, timeout) {
  let serial = 0;
  const pending = new Map();
  return {
    receive(message) {
      const active = pending.get(message.id);
      if (!active) return;
      pending.delete(message.id);
      clearTimeout(active.timer);
      if (message.error) return active.reject(new Error(JSON.stringify(message.error)));
      active.resolve(message.result);
    },
    request(payload) {
      const id = ++serial;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Request timed out: ${payload.method || payload.op}`)); }, timeout);
        pending.set(id, { resolve, reject, timer });
        send(JSON.stringify({ id, ...payload }));
      });
    },
  };
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = fraction => sorted[Math.ceil(sorted.length * fraction) - 1];
  return { count: values.length, min: sorted[0], median: percentile(0.5), p95: percentile(0.95), max: sorted.at(-1) };
}

async function main() {
  fs.mkdirSync(out);
  const url = `http://127.0.0.1:${port}`;
  const discover = async suffix => {
    try { return await (await fetch(url + suffix, { signal: AbortSignal.timeout(1000) })).json(); }
    catch { return null; }
  };
  const target = await until(async () => (await discover('/json/list'))?.find(
    page => page.type === 'page' && /^https?:\/\/tauri\.localhost\//.test(page.url)), 'WebView2 target');
  const wsUrl = new URL(target.webSocketDebuggerUrl);
  assert.equal(wsUrl.hostname, '127.0.0.1');
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const cdp = client(msg => ws.send(msg), 300_000);
  const runtimeErrors = [];
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails.text);
    cdp.receive(message);
  };
  const helper = spawn(python, ['-B', '-u', path.join(root, 'qa_native_g3_win32.py')], { windowsHide: true });
  helper.on('error', error => console.error(error));
  helper.stderr.pipe(process.stderr);
  const win32 = client(msg => helper.stdin.write(`${msg}\n`), 135_000);
  readline.createInterface({ input: helper.stdout }).on('line', message => win32.receive(JSON.parse(message)));
  const native = (op, params = {}) => win32.request({ op, pid, ...params });
  const web = (method, params = {}) => cdp.request({ method, params });
  const evalJs = async expression => {
    const res = await web('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  };

  async function click(selector) {
    assert.equal(await evalJs(`(() => {
      const el = document.querySelector(${q(selector)});
      if (!el || el.disabled || !el.getClientRects().length) return false;
      el.focus(); el.click(); return true;
    })()`), true, selector);
  }

  async function dialog(file, reference) {
    await click(openSelector);
    const dialogHwnd = await until(async () => {
      try {
        const info = await native('info');
        return info.foregroundKind === 'dialog' && info.foregroundHwnd;
      }
      catch { return false; }
    }, 'owned Win32 open dialog');
    // Filename setup is outside the measured interval. The dialog may open before the filename field has focus.
    await delay(3000);
    const dialogGuard = { foregroundKind: 'dialog', foregroundHwnd: dialogHwnd };
    await native('send', { key: 'Ctrl+A', ...dialogGuard });
    await native('send', { text: file, ...dialogGuard });
    await delay(120);
    const timing = reference
      ? await native('watch', { ...reference, key: 'Enter', ...dialogGuard, timeoutMs: 120_000 })
      : await native('send', { key: 'Enter', ...dialogGuard });
    await until(() => evalJs(`document.title.includes(${q(`${path.basename(file)} —`)})`), `opened ${path.basename(file)}`);
    if (reference) assert.equal(timing.status, 'match', JSON.stringify(timing));
    return timing;
  }

  async function crop(characterIndex) {
    const coords = await evalJs(`(() => {
      const row = document.querySelector(${q(line)});
      if (!row?.textContent.startsWith('% ')) throw Error('Expected the G3 anchor row');
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      let character = ${characterIndex};
      let node = walker.nextNode();
      while (node && character >= node.length) { character -= node.length; node = walker.nextNode(); }
      if (!node) throw Error('Anchor glyph absent');
      const range = document.createRange();
      range.setStart(node, character); range.setEnd(node, character + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, dpr: devicePixelRatio,
        width: innerWidth, height: innerHeight, text: row.textContent };
    })()`);
    const { client: bounds } = await native('info');
    assert.ok(Math.abs(bounds.width - coords.width * coords.dpr) <= 3, 'WebView client width differs from screen mapping');
    assert.ok(Math.abs(bounds.height - coords.height * coords.dpr) <= 3, 'WebView client height differs from screen mapping');
    const x = Math.ceil(coords.x * coords.dpr) + 2;
    const y = Math.ceil(coords.y * coords.dpr) + 3;
    // Discard the character cell edges. The adjacent textarea caret must not qualify as a glyph change.
    const roi = [bounds.x + x, bounds.y + y, Math.floor(coords.right * coords.dpr) - x - 1,
      Math.floor(coords.bottom * coords.dpr) - y - 3];
    assert.ok(roi[2] >= 3 && roi[3] >= 5, JSON.stringify({ roi, coords }));
    return roi;
  }

  async function signature(roi, exclude = null) {
    let first = null;
    let count = 0;
    return until(async () => {
      const sample = await native('capture', { roi, debug: true });
      const rgb = Buffer.from(sample.rgbBase64, 'base64');
      assert.equal(rgb.length, roi[2] * roi[3] * 3);
      assert.equal(sha(rgb), sample.sha256);
      if (sample.sha256 === exclude) { first = null; count = 0; return false; }
      if (sample.sha256 !== first?.sha256) { first = sample; count = 0; }
      count += 1;
      return count >= 3 ? first : false;
    }, `stable, distinct screen glyph at ${roi.join(',')}`, 5000);
  }

  async function editorReady(length) {
    return until(() => evalJs(`(() => {
      const el = document.querySelector(${q(editor)});
      return !!el && !el.disabled && !el.readOnly && el.getClientRects().length > 0 && el.value.length === ${length};
    })()`), `editable full source, ${length} bytes`);
  }

  async function placeCaret(offset) {
    assert.equal(await evalJs(`(() => {
      const el = document.querySelector(${q(editor)});
      el.setSelectionRange(${offset}, ${offset});
      el.focus({ preventScroll: true });
      el.scrollTop = 0;
      el.scrollLeft = 0;
      el.dispatchEvent(new Event('scroll'));
      el.click();
      return document.activeElement === el && el.selectionStart === ${offset};
    })()`), true, 'Focus on the test anchor');
  }

  async function verifyAnchor(value, timeout) {
    await until(() => evalJs(`document.querySelector(${q(line)})?.textContent === ${q(value)}`), `painted editor line ${value}`, timeout);
  }

  const results = [];
  try {
    await web('Runtime.enable');
    await until(async () => {
      try { return await evalJs(`!!document.querySelector(${q(editor)})`); }
      catch { return false; }
    }, 'Studio editor');
    await click('[data-testid="editor-tab-full"]');
    const version = await discover('/json/version');
    write('environment.json', { browser: version.Browser, userAgent: version['User-Agent'], native: await native('info'), url: target.url });

    const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'manifest.json'), 'utf8')).fixtures;
    assert.deepEqual(fixtures.map(({ lines, bytes }) => [lines, bytes]), [[10000, 1048576], [100000, 10485760]]);
    const prefix = fs.readFileSync(path.join(root, 'fixtures', fixtures[0].file), 'ascii').split('\n').slice(0, 5).join('\n');
    const calibration = `${prefix}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}\n\\end{document}\n`;
    const referenceFile = path.join(root, 'g3-calibration.tex');
    const neutralFile = path.join(root, 'g3-neutral.tex');
    fs.writeFileSync(referenceFile, calibration, { flag: 'wx' });
    fs.writeFileSync(neutralFile, calibration.replace(anchor, '% neutral window'), { flag: 'wx' });
    await dialog(referenceFile);
    await editorReady(calibration.length);
    await verifyAnchor(anchor);
    const openRoi = await crop(5);
    const firstFrameReference = await signature(openRoi);
    write('open-reference.json', { roi: openRoi, signature: firstFrameReference });

    const cases = onlyLines === undefined ? fixtures : fixtures.filter(fixture => fixture.lines === Number(onlyLines));
    assert.ok(cases.length, 'Expected 10000 or 100000 lines');
    for (const fixture of cases) {
      console.log(`G3 ${fixture.file} open`);
      const originalFile = path.join(root, 'fixtures', fixture.file);
      const workFile = path.join(root, fixture.file);
      const original = fs.readFileSync(originalFile);
      assert.equal(sha(original), fixture.sha256);
      assert.equal(original.length, fixture.bytes);
      assert.equal(original.toString('ascii').split('\n').length - 1, fixture.lines);
      fs.copyFileSync(originalFile, workFile, fs.constants.COPYFILE_EXCL);

      await dialog(neutralFile);
      await verifyAnchor('% neutral window');
      assert.notEqual((await native('capture', { roi: openRoi })).sha256, firstFrameReference.sha256);
      const open = await dialog(workFile, { roi: openRoi, expected: [firstFrameReference.sha256] });
      write(`${fixture.lines}-open.json`, open);
      await editorReady(original.length);
      await verifyAnchor(anchor);

      const caret = original.indexOf(anchor) + 2;
      assert.ok(caret > 2);
      await placeCaret(caret);
      await verifyAnchor(anchor);
      const editRoi = await crop(2);
      const beforeW = await native('capture', { roi: editRoi });
      const firstInput = await native('send', { text: 'W', foregroundKind: 'main' });
      await verifyAnchor('% WG3NATIVE');
      const withW = await signature(editRoi, beforeW.sha256);
      const witness = { ...firstInput, capturedQpcNs: withW.qpcNs, openToVisibleEditMs: elapsed(open.inputQpcNs, withW.qpcNs) };
      await native('send', { key: 'Backspace', foregroundKind: 'main' });
      await verifyAnchor(anchor);
      const withoutW = await signature(editRoi, withW.sha256);
      write(`${fixture.lines}-reference.json`, { roi: editRoi, withW, withoutW });

      const samples = [];
      for (let cycle = 0; cycle < 20; cycle += 1) {
        for (const [action, input, expected, before] of [
          ['insert', { text: 'W' }, withW, withoutW],
          ['backspace', { key: 'Backspace' }, withoutW, withW],
        ]) {
          const sample = await native('watch', { roi: editRoi, ...input, expected: [expected.sha256], foregroundKind: 'main', timeoutMs: 20_000 });
          const ms = sample.status === 'match' ? elapsed(sample.inputQpcNs, sample.matchQpcNs) : null;
          const event = { cycle, action, ...sample, ms };
          fs.appendFileSync(path.join(out, `${fixture.lines}-samples.jsonl`), `${JSON.stringify(event)}\n`);
          assert.equal(sample.baselineSha256, before.sha256, 'Previous glyph absent before new input');
          assert.equal(sample.status, 'match', JSON.stringify(event));
          samples.push(event);
        }
      }

      const record = {
        fixture, open, firstAnchorFrameMs: elapsed(open.inputQpcNs, open.matchQpcNs), witness,
        edit: distribution(samples.map(sample => sample.ms)),
        insert: distribution(samples.filter(sample => sample.action === 'insert').map(sample => sample.ms)),
        backspace: distribution(samples.filter(sample => sample.action === 'backspace').map(sample => sample.ms)),
        maxPollGapMs: Math.max(...samples.map(sample => Number(sample.maxPollGapNs) / 1e6)),
      };
      write(`${fixture.lines}-timing.json`, record);

      const burst = Array.from({ length: 16 }, (_, i) => `[${String(i + 1).padStart(2, '0')}]`).join('');
      console.log(`G3 ${fixture.file} input burst and save`);
      const burstStart = await native('send', { text: burst, foregroundKind: 'main' });
      write(`${fixture.lines}-burst-start.json`, { burst, ...burstStart });
      await verifyAnchor(`% ${burst}G3NATIVE`, 300_000);
      await editorReady(original.length + burst.length);
      const accepted = await native('info');
      const expected = Buffer.concat([original.subarray(0, caret), Buffer.from(burst, 'ascii'), original.subarray(caret)]);
      await click(saveSelector);
      const saved = await until(() => {
        const bytes = fs.readFileSync(workFile);
        return bytes.length !== original.length ? bytes : null;
      }, 'native file save');
      assert.equal(sha(saved), sha(expected), 'Saved bytes differ from expected input sequence');
      record.input = {
        burst, count: burst.length, startQpcNs: burstStart.inputQpcNs, acceptedQpcNs: accepted.qpcNs,
        acceptedMs: elapsed(burstStart.inputQpcNs, accepted.qpcNs),
        expectedSha256: sha(expected), savedSha256: sha(saved), savedBytes: saved.length,
      };
      results.push(record);
      write('results.json', { results, runtimeErrors });
      console.log(JSON.stringify({ file: fixture.file, firstAnchorFrameMs: record.firstAnchorFrameMs, p95: record.edit.p95, saved: saved.length }));
    }
  } catch (error) {
    write('failure.json', { error: error.stack, results, runtimeErrors });
    try {
      const screenshot = await web('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, 'failure-webview.png'), Buffer.from(screenshot.data, 'base64'));
    } catch (screenshotError) { console.error(screenshotError.message); }
    throw error;
  } finally {
    helper.stdin.end();
    ws.close();
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
} else {
  module.exports = { client, delay, until };
}
