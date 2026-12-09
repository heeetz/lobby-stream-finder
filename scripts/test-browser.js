// Optional DOM/UI checks. Runs an isolated, offline HTML fixture in headless Chrome.
// npm install --no-save esbuild
// FACEIT_TEST_BROWSER = Chrome / Chrome Headless Shell executable.
// FACEIT_TEST_ESBUILD optionally selects an existing esbuild module.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'test-output');
fs.mkdirSync(out,{recursive:true});
const esbuild=await import(process.env.FACEIT_TEST_ESBUILD?pathToFileURL(process.env.FACEIT_TEST_ESBUILD):'esbuild');
async function bundle(file){return(await esbuild.build({entryPoints:[path.join(root,file)],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'})).outputFiles[0].text;}
const popupBundle=await bundle('src/popup.js'),suite=await bundle('tests/browser-suite.js');
const popupHtml=fs.readFileSync(path.join(root,'src/popup.html'),'utf8')
  .replace('<script type="module" src="popup.js"></script>','')
  .replace('<link rel="stylesheet" href="popup.css">',`<style>${fs.readFileSync(path.join(root,'src/popup.css'),'utf8')}</style>`)
  .replace('src="icons/icon-48.png"',`src="data:image/png;base64,${fs.readFileSync(path.join(root,'src/icons/icon-48.png')).toString('base64')}"`);
const string=value=>JSON.stringify(value).replaceAll('<','\\u003c');
const html=`<!doctype html><html><head><meta charset="utf-8"><title>Offline extension tests</title></head><body><pre id="report">Running…</pre><script>window.__popupHtml=${string(popupHtml)};window.__popupBundle=${string(popupBundle)};</script><script type="module">${suite.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
const file=path.join(out,'browser-harness.html');fs.writeFileSync(file,html);
const profile=fs.mkdtempSync(path.join(out,'test-profile-'));
const args=['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-pipe',`--user-data-dir=${profile}`];
// This opt-in is used only for the isolated fixture process in restricted test containers.
if(process.env.FACEIT_TEST_NO_SANDBOX==='1')args.push('--no-sandbox');
const child=spawn(process.env.FACEIT_TEST_BROWSER||'chrome',args,{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']});
let seq=0,buffer=Buffer.alloc(0),stderr='';const pending=new Map(),exceptions=[];
child.stderr.on('data',chunk=>{stderr+=chunk.toString();});
child.stdio[4].on('data',chunk=>{
  buffer=Buffer.concat([buffer,chunk]);
  for(;;){const end=buffer.indexOf(0);if(end<0)break;const msg=JSON.parse(buffer.subarray(0,end).toString());buffer=buffer.subarray(end+1);
    if(msg.method==='Runtime.exceptionThrown')exceptions.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if(msg.id&&pending.has(msg.id)){const job=pending.get(msg.id);pending.delete(msg.id);clearTimeout(job.timeout);msg.error?job.reject(Error(msg.error.message)):job.resolve(msg.result);}
  }
});
function call(method,params={},sessionId){return new Promise((resolve,reject)=>{
  const id=++seq,timeout=setTimeout(()=>{pending.delete(id);reject(Error(`Browser call timed out: ${method}. ${stderr.slice(0,500)}`));},20000);
  pending.set(id,{resolve,reject,timeout});child.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
});}
let finished=false;
try{
  const version=await call('Browser.getVersion');
  const {targetId}=await call('Target.createTarget',{url:pathToFileURL(file).href});
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
  await call('Runtime.enable',{},sessionId);
  const evaluate=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId)).result.value;
  let result;const deadline=Date.now()+15000;
  while(Date.now()<deadline){result=await evaluate('({done:window.__browserDone,results:window.__browserResults})');if(result?.done)break;await new Promise(r=>setTimeout(r,50));}
  if(!result?.done)throw Error('Browser tests did not finish: '+JSON.stringify({exceptions,result}));
  result.browser=version.product;result.exceptions=exceptions;
  fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
  if(result.results.some(r=>!r.pass)||exceptions.length)process.exitCode=1;
  await call('Emulation.setDeviceMetricsOverride',{width:520,height:850,deviceScaleFactor:1,mobile:false},sessionId);
  await evaluate("document.querySelector('#report').style.display='none';document.body.style.margin='0';document.querySelector('iframe').style.height='850px';true");
  const shot=await call('Page.captureScreenshot',{format:'png'},sessionId);fs.writeFileSync(path.join(out,'popup-preview.png'),Buffer.from(shot.data,'base64'));
  await call('Browser.close');finished=true;
}finally{
  if(!finished)child.kill();for(const job of pending.values())clearTimeout(job.timeout);
}
