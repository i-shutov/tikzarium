#!/usr/bin/env node
// Profile a disposable exact native Studio. Preserve traces separately from the uninstrumented G3 measurements.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { client, delay, until } = require('./qa_native_g3.cjs');

const [rootArg, port, pidArg, python, onlyLines] = process.argv.slice(2);
const root = path.resolve(rootArg);
const pid = Number(pidArg);
const out = path.join(root, 'evidence');
const editor = '[data-testid="tex-body-textarea"]';
const anchor = '% G3NATIVE';
const q = JSON.stringify;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const write = (name, value) => fs.writeFileSync(path.join(out, name), `${JSON.stringify(value, null, 2)}\n`);

// Observe the loaded production app. Read only the timing of the named IPC requests.
function installProbe(editorSelector) {
  const mark = name => performance.mark(`g3:${name}`);
  const probe = { active: null, ipc: [], unexpectedInput: [] };
  const responses = new WeakMap();
  window.__tikzariumG3Trace = probe;

  function requestKind(address) {
    try {
      const url = new URL(address, location.href);
      if (url.hostname !== 'ipc.localhost') return null;
      const command = decodeURIComponent(url.pathname.slice(1));
      if (command === 'plugin:dialog|open') return 'dialog';
      if (command === 'tz_open_document') return 'ipc';
    } catch { return null; }
    return null;
  }

  const fetchOriginal = window.fetch;
  window.fetch = function (resource, ...args) {
    const kind = probe.active?.kind === 'open' && requestKind(typeof resource === 'string' ? resource : resource?.url);
    if (!kind) return Reflect.apply(fetchOriginal, this, [resource, ...args]);
    mark(`${kind}:begin`);
    return Reflect.apply(fetchOriginal, this, [resource, ...args]).then(response => {
      responses.set(response, kind);
      mark(`${kind}:headers`);
      probe.ipc.push({ kind, status: response.status, ok: response.headers.get('Tauri-Response') === 'ok' });
      return response;
    });
  };
  for (const method of ['json', 'text', 'arrayBuffer']) {
    const parse = Response.prototype[method];
    Response.prototype[method] = function (...args) {
      const kind = probe.active?.kind === 'open' && responses.get(this);
      if (!kind) return Reflect.apply(parse, this, args);
      mark(`${kind}:body:begin`);
      return Reflect.apply(parse, this, args).then(body => {
        mark(`${kind}:end`);
        return body;
      });
    };
  }

  function checkDom(origin) {
    const state = probe.active;
    if (!state || state.domSeen || (state.kind === 'edit' && !state.inputApplied)) return;
    if (document.querySelector('[data-backdrop-line="5"]')?.textContent !== state.row) return;
    const element = document.querySelector(editorSelector);
    if (!element || element.disabled || element.readOnly || element.value.length !== state.length) return;
    if (state.kind === 'open' && !element.getAttribute('aria-label')?.endsWith(state.file)) return;
    state.domSeen = true;
    state.domOrigin = origin;
    const name = state.kind === 'open' ? 'open' : `edit:${state.index}`;
    mark(state.kind === 'open' ? 'dom:open:commit' : `dom:${name}`);
    requestAnimationFrame(() => {
      mark(`raf:first:${name}`);
      requestAnimationFrame(() => {
        mark(`frame:${name}`);
        state.frameSeen = true;
      });
    });
  }

  new MutationObserver(() => checkDom('mutation-observer')).observe(document, {
    subtree: true, childList: true, characterData: true,
  });

  for (const [type, eventMark] of [['keydown', 'key'], ['beforeinput', 'input'], ['input', 'input:applied']]) {
    window.addEventListener(type, event => {
      const state = probe.active;
      if (state?.kind !== 'edit' || !event.isTrusted || !event.target.matches?.(editorSelector)) return;
      if (type !== 'keydown' && (event.inputType !== state.inputType || event.data !== state.data)) {
        probe.unexpectedInput.push({ type, inputType: event.inputType });
        return;
      }
      mark(`${eventMark}:${state.index}`);
      if (type === 'input') state.inputApplied = true;
    }, true);
  }
}

async function main() {
  fs.mkdirSync(out);
  const endpoint = `http://127.0.0.1:${port}`;
  async function discover(suffix) {
    try { return await (await fetch(endpoint + suffix, { signal: AbortSignal.timeout(1000) })).json(); }
    catch { return null; }
  }
  const target = await until(async () => (await discover('/json/list'))?.find(
    item => item.type === 'page' && /^https?:\/\/tauri\.localhost\//.test(item.url)), 'native Studio target');
  const url = new URL(target.webSocketDebuggerUrl);
  assert.equal(url.hostname, '127.0.0.1');
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const cdp = client(msg => ws.send(msg), 150_000);
  const errors = [];
  const scripts = new Map();
  let traceComplete;
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Tracing.tracingComplete') traceComplete?.(message.params);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    if (message.method === 'Debugger.scriptParsed' && /^https?:\/\/tauri\.localhost\/assets\/.+\.js$/.test(message.params.url)) {
      scripts.set(message.params.url, message.params.scriptId);
    }
    cdp.receive(message);
  };
  const helper = spawn(python, ['-B', '-u', path.join(root, 'qa_native_g3_win32.py')], { windowsHide: true });
  helper.on('error', error => console.error(error));
  helper.stderr.pipe(process.stderr);
  const win32 = client(msg => helper.stdin.write(`${msg}\n`), 30_000);
  readline.createInterface({ input: helper.stdout }).on('line', message => win32.receive(JSON.parse(message)));
  const native = (op, params = {}) => win32.request({ op, pid, ...params });
  const web = (method, params = {}) => cdp.request({ method, params });
  async function evaluate(expression) {
    const result = await web('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }

  async function click(selector) {
    assert.equal(await evaluate(`(() => {
      const element = document.querySelector(${q(selector)});
      if (!element || element.disabled || !element.getClientRects().length) return false;
      element.focus(); element.click(); return true;
    })()`), true, selector);
  }

  async function markClock(number) {
    const name = `g3:clock:${number}`;
    const before = await native('info');
    const entryStartMs = await evaluate(`performance.mark(${q(name)}).startTime`);
    const after = await native('info');
    return { name, loQpcNs: before.qpcNs, hiQpcNs: after.qpcNs, entryStartMs };
  }

  async function trace(phase, perform) {
    const done = new Promise(resolve => { traceComplete = resolve; });
    await evaluate('performance.clearMarks(); window.__tikzariumG3Trace.ipc = []; window.__tikzariumG3Trace.unexpectedInput = []');
    await web('Tracing.start', {
      categories: 'blink.user_timing,devtools.timeline,disabled-by-default-devtools.timeline,v8,toplevel,blink',
      transferMode: 'ReturnAsStream',
    });
    await web('Profiler.start');
    try {
      const clocks = [await markClock(1), await markClock(2)];
      const operation = await perform();
      clocks.push(await markClock(3), await markClock(4));
      const renderer = await evaluate(`({
        ipc: window.__tikzariumG3Trace.ipc,
        unexpectedInput: window.__tikzariumG3Trace.unexpectedInput,
        marks: performance.getEntriesByType('mark').filter(e => e.name.startsWith('g3:')).map(e => ({name:e.name, startTime:e.startTime}))
      })`);
      write(`${phase}-meta.json`, { operation, clocks, renderer });
    } finally {
      await evaluate('window.__tikzariumG3Trace.active = null');
      write(`${phase}.cpu.json`, await web('Profiler.stop'));
      await web('Tracing.end');
      let timeout;
      const completed = await Promise.race([done, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Tracing completion timed out')), 60_000);
      })]).finally(() => clearTimeout(timeout));
      assert.ok(completed.stream, 'Tracing stream missing');
      assert.notEqual(completed.dataLossOccurred, true, 'Tracing lost events');
      const fd = fs.openSync(path.join(out, `${phase}.trace.json`), 'wx');
      try {
        let chunk;
        do {
          chunk = await web('IO.read', { handle: completed.stream, size: 1024 * 1024 });
          fs.writeSync(fd, Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8'));
        } while (!chunk.eof);
      } finally {
        fs.closeSync(fd);
        await web('IO.close', { handle: completed.stream });
      }
    }
  }

  async function arm(state) {
    await evaluate(`window.__tikzariumG3Trace.active = ${q(state)}`);
  }

  async function waitFrame() {
    return until(() => evaluate(`(() => {
      const state = window.__tikzariumG3Trace.active;
      return state?.frameSeen ? { domOrigin: state.domOrigin, inputApplied: state.inputApplied ?? null } : false;
    })()`), 'expected DOM and second rAF', 120_000);
  }

  async function openFixture(file, length) {
    await arm({ kind: 'open', file: path.basename(file), row: anchor, length });
    await click('button[aria-label="Открыть файл .tex"]');
    const hwnd = await until(async () => {
      try {
        const info = await native('info');
        return info.foregroundKind === 'dialog' && info.foregroundHwnd;
      } catch { return false; }
    }, 'owned Win32 open dialog');
    await delay(3000);
    const guard = { foregroundKind: 'dialog', foregroundHwnd: hwnd };
    await native('send', { ...guard, key: 'Ctrl+A' });
    await native('send', { ...guard, text: file });
    await delay(120);
    const enter = await native('send', { ...guard, key: 'Enter' });
    const paint = await waitFrame();
    return { enterQpcNs: enter.inputQpcNs, paint };
  }

  async function placeCaret(offset) {
    assert.equal(await evaluate(`(() => {
      const el = document.querySelector(${q(editor)});
      el.setSelectionRange(${offset}, ${offset});
      el.focus({ preventScroll: true });
      el.scrollTop = 0; el.scrollLeft = 0;
      el.dispatchEvent(new Event('scroll')); el.click();
      return document.activeElement === el && el.selectionStart === ${offset};
    })()`), true, 'Focus on the test anchor');
    await until(() => evaluate(`document.querySelector('[data-backdrop-line="5"]')?.textContent === ${q(anchor)}`), 'visible anchor');
  }

  try {
    await web('Runtime.enable');
    await web('Page.enable');
    await web('Profiler.enable');
    await web('Profiler.setSamplingInterval', { interval: 2000 });
    await until(async () => {
      try { return await evaluate(`!!document.querySelector(${q(editor)})`); }
      catch { return false; }
    }, 'production Studio editor');
    await evaluate(`(${installProbe.toString()})(${q(editor)});\n//# sourceURL=tikzarium-g3-profile-probe.js`);

    const version = await discover('/json/version');
    write('environment.json', { browser: version.Browser, userAgent: version['User-Agent'], native: await native('info'), url: target.url });
    await click('[data-testid="editor-tab-full"]');
    const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'manifest.json'), 'utf8')).fixtures;
    assert.deepEqual(fixtures.map(({ lines, bytes }) => [lines, bytes]), [[10000, 1048576], [100000, 10485760]]);
    const cases = onlyLines === undefined ? fixtures : fixtures.filter(fixture => fixture.lines === Number(onlyLines));
    assert.ok(cases.length, 'Expected 10000 or 100000 lines');
    for (const fixture of cases) {
      const file = path.join(root, 'fixtures', fixture.file);
      const bytes = fs.readFileSync(file);
      assert.equal(bytes.length, fixture.bytes);
      assert.equal(sha(bytes), fixture.sha256);
      const caret = bytes.indexOf(anchor) + 2;
      assert.ok(caret > 2);
      console.log(`${fixture.lines} trace opening`);
      await trace(`${fixture.lines}-open`, () => openFixture(file, bytes.length));
      console.log(`${fixture.lines} trace input`);
      await placeCaret(caret);
      await trace(`${fixture.lines}-edit`, async () => {
        const inputs = [];
        for (const index of [1, 2, 3]) {
          const insert = index !== 2;
          await arm({ kind: 'edit', index, inputType: insert ? 'insertText' : 'deleteContentBackward', data: insert ? 'W' : null,
            row: insert ? '% WG3NATIVE' : anchor, length: bytes.length + Number(insert) });
          const timing = await native('send', { foregroundKind: 'main', ...(insert ? { text: 'W' } : { key: 'Backspace' }) });
          inputs.push({ index, action: insert ? 'insert' : 'backspace', ...timing, paint: await waitFrame() });
        }
        return inputs;
      });
      await native('send', { key: 'Backspace', foregroundKind: 'main' });
      await until(() => evaluate(`document.querySelector('[data-backdrop-line="5"]')?.textContent === ${q(anchor)}`), 'restored test buffer');
      assert.equal(sha(fs.readFileSync(file)), fixture.sha256);
    }

    // Enable the debugger only after profiling. Read sources for the app's embedded JS URLs.
    const assets = [];
    try {
      await web('Debugger.enable');
      for (const [assetUrl, scriptId] of scripts) {
        const { scriptSource } = await web('Debugger.getScriptSource', { scriptId });
        const bytes = Buffer.from(scriptSource, 'utf8');
        assets.push({ url: assetUrl, bytes: bytes.length, sha256: sha(bytes) });
      }
    } finally {
      write('embedded-assets.json', assets);
    }
    write('runtime-errors.json', errors);
  } catch (error) {
    write('failure.json', { error: error.stack, errors });
    throw error;
  } finally {
    helper.stdin.end();
    ws.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
