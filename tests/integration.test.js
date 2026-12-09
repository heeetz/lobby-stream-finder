import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {memoryStorage,matchA,ask} from './helpers.js';

test('Полная цепочка модулей: HAR → content script → transport → background → выдача и ручная привязка',async()=>{
  const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/match-v4.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
  const players=Object.values(fixture.payload.teams).flatMap(t=>t.roster),requests=[];
  const runtimeListeners=[],connectListeners=[],updateListeners=[],removeListeners=[];
  let contentListener;
  const url=`https://www.faceit.com/ru/cs2/room/${matchA}`;
  const api={storage:{local:memoryStorage(),session:memoryStorage()},runtime:{id:'test-extension',
    getURL:path=>'moz-extension://test/'+path,
    onMessage:{addListener:fn=>runtimeListeners.push(fn)},onConnect:{addListener:fn=>connectListeners.push(fn)}},
    tabs:{get:async()=>({id:7,url}),query:async()=>[{id:7,url}],sendMessage:async(id,msg)=>ask(contentListener,msg,{id:'test-extension'}),
      onUpdated:{addListener:fn=>updateListeners.push(fn)},onRemoved:{addListener:fn=>removeListeners.push(fn)}},scripting:{executeScript:async()=>{}}};
  const context={globalThis:{},URL,AbortController,setTimeout,clearTimeout,setInterval:()=>1,clearInterval:()=>{},addEventListener:()=>{},location:{href:url},
    browser:{runtime:{id:'test-extension',onMessage:{addListener:fn=>contentListener=fn},sendMessage:async()=>{}}},
    fetch:async request=>{
      const path=new URL(request).pathname;requests.push(path);
      const data=path.includes('/api/match/')?fixture:{payload:{id:path.split('/').pop(),nickname:'Canonical_'+path.split('/').pop().slice(0,8),streaming:{twitchId:'fixture_'+path.split('/').pop().slice(0,8)}}};
      return {ok:true,headers:new Headers({'Content-Type':'application/json'}),json:async()=>data};
    }};
  vm.runInNewContext(fs.readFileSync(new URL('../src/content.js',import.meta.url),'utf8'),context);
  globalThis.browser=api;
  try{
    await import('../src/background.js?integration');
    const sender={id:'test-extension',url:'moz-extension://test/popup.html'};
    const message=msg=>ask(runtimeListeners[0],msg,sender);
    const states=[];connectListeners[0]({name:'popup',postMessage:msg=>states.push(msg.state),onDisconnect:{addListener:()=>{}}});
    await message({type:'GET_STATE'});
    const answer=await message({type:'START',request:{url,tabId:7,followTab:true}});
    assert.equal(answer.ok,true);
    let state=(await message({type:'GET_STATE'})).state;
    assert.equal(state.phase,'done');assert.equal(state.results.length,10);assert.equal(state.results.filter(r=>r.status==='confirmed').length,10);
    const hidden=state.results.find(p=>p.lobbyNick==='HiddenStreamer');
    assert.ok(hidden);assert.equal(hidden.realNick,'Canonical_a0000001');assert.equal(hidden.twitchLogin,'fixture_a0000001');
    assert.ok(requests.includes('/api/users/v1/users/'+hidden.faceitId));assert.ok(!requests.some(p=>p.includes('HiddenStreamer')));
    assert.ok(states.some(s=>s.phase==='searching'));
    await message({type:'SAVE_MANUAL',id:hidden.faceitId,login:'manually_checked',source:'Integration fixture'});
    state=(await message({type:'GET_STATE'})).state;assert.equal(state.results[0].twitchLogin,'manually_checked');
    assert.ok(api.storage.local.data['manual:'+hidden.faceitId].checkedAt);
    updateListeners[0](7,{url:'https://www.faceit.com/ru/players/Other'});await Promise.resolve();
    assert.equal((await message({type:'GET_STATE'})).state.phase,'stale');
    // Web pages cannot invoke the popup's mutating message protocol.
    assert.equal(await ask(runtimeListeners[0],{type:'SAVE_MANUAL',id:hidden.faceitId,login:'evil'},{id:'test-extension',url:'https://www.faceit.com/',tab:{id:7}}),undefined);
  }finally{await new Promise(resolve=>setImmediate(resolve));delete globalThis.browser;}
});
