const fs = require('fs');
(async()=>{
 const pages=await (await fetch('http://127.0.0.1:19461/json/list')).json();
 const page=pages.find(p=>p.url.startsWith('http://tauri.localhost/'));
 if(!page) throw Error('Studio target not found');
 const ws=new WebSocket(page.webSocketDebuggerUrl);
 await new Promise((ok,fail)=>{ws.onopen=ok;ws.onerror=fail});
 let n=1;
 function call(method,params={}){return new Promise((resolve,reject)=>{let id=n++; let timeout=setTimeout(()=>reject(Error('CDP timeout '+method)),8000); let f=e=>{let m=JSON.parse(e.data);if(m.id===id){clearTimeout(timeout);ws.removeEventListener('message',f);m.error?reject(m.error):resolve(m.result)}};ws.addEventListener('message',f);ws.send(JSON.stringify({id,method,params}))})}
 let method=process.argv[2];
 if(method==='eval') {let expression=Buffer.from(process.argv[3],'base64').toString('utf8'); let r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}); if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));console.log(JSON.stringify(r.result.value));}
 else if(method==='screenshot'){let r=await call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.argv[3],Buffer.from(r.data,'base64'));console.log('saved')}
 ws.close();
})().catch(e=>{console.error(e);process.exit(1)});
