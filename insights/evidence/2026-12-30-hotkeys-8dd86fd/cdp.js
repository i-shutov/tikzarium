const fs = require('fs');
(async () => {
  const pages = await (await fetch('http://127.0.0.1:19481/json/list')).json();
  const page = pages.find(p => p.url.startsWith('http://tauri.localhost/'));
  if (!page) throw Error('Studio page unavailable');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  const send = (method, params) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('CDP timeout')), 8000);
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id !== 1) return;
      clearTimeout(timer);
      m.error ? reject(Error(JSON.stringify(m.error))) : resolve(m.result);
    };
    ws.send(JSON.stringify({id: 1, method, params}));
  });
  if (process.argv[2] === 'screenshot') {
    const r = await send('Page.captureScreenshot', {format:'png'});
    fs.writeFileSync(process.argv[3], Buffer.from(r.data, 'base64'));
  } else {
    const expression = Buffer.from(process.argv[3], 'base64').toString('utf8');
    const r = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    process.stdout.write(JSON.stringify(r.result.value));
  }
  ws.close();
})().catch(e => { console.error(e); process.exitCode = 1; });
