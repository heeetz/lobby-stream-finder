import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { Transport } from '../src/platform/transport.js';
import { idA,steamA,profile,ask } from './helpers.js';

test('Сессия FACEIT используется во вкладке; headers/cookies не читаются',async()=>{
  let listener,received,options;
  const context={globalThis:{},location:{href:'https://www.faceit.com/ru/players/example'},URL,AbortController,Map,
    setInterval:()=>1,clearInterval:()=>{},setTimeout,clearTimeout,addEventListener:()=>{},
    browser:{runtime:{id:'test',onMessage:{addListener(fn){listener=fn;}},sendMessage:async()=>{}}},
    fetch:async(url,init)=>{
      received=String(url);options=init;
      return {ok:true,headers:{get:key=>key==='Content-Type'?'application/json':null},json:async()=>{
        const p=profile(idA,'fixture_channel');Object.assign(p.payload,{email:'private@example.test',firstname:'private',phone:'private'});return p;
      }};
    }
  };
  const script=fs.readFileSync(new URL('../src/content.js',import.meta.url),'utf8');
  vm.runInNewContext(script,context);
  const output=await ask(listener,{type:'FACEIT_FETCH',path:`/api/users/v1/users/${idA}`,requestId:'1'},{id:'test'});
  assert.equal(received,`https://www.faceit.com/api/users/v1/users/${idA}`);assert.equal(options.credentials,'include');assert.equal(options.headers.Cookie,undefined);assert.equal(options.headers.Authorization,undefined);
  assert.equal(output.data.payload.streaming.twitchId,'fixture_channel');assert.equal(output.data.payload.email,undefined);assert.equal(output.data.payload.firstname,undefined);
  const refused=await ask(listener,{type:'FACEIT_FETCH',path:'https://evil.test/',requestId:'2'},{id:'test'});assert.equal(refused.error.code,'INPUT');
  assert.equal(await ask(listener,{type:'FACEIT_FETCH',path:`/api/users/v1/users/${idA}`,requestId:'3'},{id:'other'}),undefined);
});
test('FACEIT: 429 учитывает Retry-After: воркеры ждут паузу и повторяют запрос',async()=>{
  let calls=0,now=1000;const waits=[];
  const api={tabs:{sendMessage:async()=>{calls++;return calls===1?{error:{status:429,retryAfter:'2'}}:{data:{payload:{ok:true}}};}}};
  const t=new Transport(api,undefined,()=>now,12000,{sleep:async ms=>{waits.push(ms);now+=ms;}});
  assert.deepEqual(await t.faceit(1,'/test'),{payload:{ok:true}});assert.equal(calls,2);assert.deepEqual(waits,[2000]);
  const strict=new Transport({tabs:{sendMessage:async()=>({error:{status:429,retryAfter:'2'}})}},undefined,()=>1000,12000,{retries:0});
  await assert.rejects(strict.faceit(1,'/test'),{status:429,retryAt:3000});
  const long=new Transport({tabs:{sendMessage:async()=>({error:{status:429,retryAfter:'120'}})}},undefined,()=>1000,12000,{retries:3,sleep:async()=>{}});
  await assert.rejects(long.faceit(1,'/test'),{status:429});
});
test('Реальный формат API: streaming.twitch_id (snake_case) превращается в Twitch-логин',async()=>{
  let listener;
  const context={globalThis:{},location:{href:'https://www.faceit.com/'},URL,AbortController,Map,setInterval:()=>1,clearInterval:()=>{},setTimeout,clearTimeout,addEventListener:()=>{},
    browser:{runtime:{id:'test',onMessage:{addListener(fn){listener=fn;}},sendMessage:async()=>{}}},
    fetch:async()=>({ok:true,headers:{get:()=> 'application/json'},json:async()=>({payload:{id:idA,nickname:'SampleUser',streaming:{twitch_id:'sample_twitch'},platforms:{steam:{id:'x',id64:steamA}}}})})};
  vm.runInNewContext(fs.readFileSync(new URL('../src/content.js',import.meta.url),'utf8'),context);
  const out=await ask(listener,{type:'FACEIT_FETCH',path:`/api/users/v1/users/${idA}`,requestId:'1'},{id:'test'});
  const {parseFaceitProfile}=await import('../src/core/profiles.js');
  const parsed=parseFaceitProfile(out.data,idA);
  assert.equal(parsed.evidence[0].login,'sample_twitch');assert.equal(parsed.steamId,steamA);
});
test('FACEIT: сбой сети/5xx повторяется, 403 — нет',async()=>{
  let calls=0;const t=new Transport({tabs:{sendMessage:async()=>(++calls<3?{error:{status:502}}:{data:{payload:1}})}},undefined,undefined,12000,{sleep:async()=>{}});
  assert.deepEqual(await t.faceit(1,'/x'),{payload:1});assert.equal(calls,3);
  let forbidden=0;const f=new Transport({tabs:{sendMessage:async()=>{forbidden++;return{error:{status:403}};}}},undefined,undefined,12000,{sleep:async()=>{}});
  await assert.rejects(f.faceit(1,'/x'),{status:403});assert.equal(forbidden,1);
});
test('Закрытая вкладка и пустой ответ дают конкретные ошибки',async()=>{
  const t=new Transport({tabs:{sendMessage:async()=>{throw Error('No receiver');}}},undefined,undefined,12000,{sleep:async()=>{}});
  await assert.rejects(t.faceit(1,'/test'),{code:'TAB_UNAVAILABLE'});
  const empty=new Transport({tabs:{sendMessage:async()=>({})}},undefined,undefined,12000,{sleep:async()=>{}});
  await assert.rejects(empty.faceit(1,'/test'),{code:'BAD_JSON'});
});
test('Отмена FACEIT передаётся в content script; запоздалый ответ отброшен',async()=>{
  let finish;const calls=[];
  const t=new Transport({tabs:{sendMessage:async(id,msg)=>{calls.push(msg);if(msg.type==='FACEIT_FETCH')return new Promise(r=>finish=r);return true;}}});
  const ctrl=new AbortController();const request=t.faceit(1,'/test',ctrl.signal);for(let i=0;i<5&&!finish;i++)await Promise.resolve();ctrl.abort();finish({data:{payload:{}}});
  await assert.rejects(request,{name:'AbortError'});assert.equal(calls[1].type,'CANCEL_FETCH');
});
test('Steam: таймаут, HTTP 403/429 и сетевой сбой не означают отсутствие Twitch',async()=>{
  const timeout=new Transport({},async(url,init)=>new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('abort')))),undefined,5,{sleep:async()=>{}});
  await assert.rejects(timeout.steam(steamA),{code:'TIMEOUT'});
  for(const status of [403,429]) {
    const t=new Transport({},async()=>({ok:false,status,headers:new Headers({'Retry-After':'5'})}),undefined,12000,{retries:0});
    await assert.rejects(t.steam(steamA),{status});
  }
  await assert.rejects(new Transport({},async()=>{throw Error('offline');},undefined,12000,{sleep:async()=>{}}).steam(steamA),{code:'NETWORK'});
});
test('Steam запрос анонимный и не уходит на произвольный внешний redirect',async()=>{
  let init;
  const t=new Transport({},async(url,options)=>{init=options;return {ok:true,url:'https://evil.test/',text:async()=>''};});
  await assert.rejects(t.steam(steamA),{code:'STEAM_REDIRECT'});assert.equal(init.credentials,'omit');
});
