import { parseSteamProfile } from '../src/core/profiles.js';
import { Cache } from '../src/core/cache.js';
import { SearchController } from '../src/core/search.js';
import { memoryStorage,idA,idB,steamA,matchA,profile,smallMatch } from './helpers.js';
const results=[];
function assert(condition,message){if(!condition)throw new Error(message);}
async function test(name,fn){try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.message});}}
const html=summary=>`<html><script>var g_rgProfileData = {"steamid":"${steamA}"};<\/script><div class="profile_summary">${summary}</div><div class="commentthread_comment_text"><a href="https://twitch.tv/not_the_owner">other user</a></div></html>`;
await test('Steam DOM: public owner link confirmed, comments ignored',()=>{
  const out=parseSteamProfile(html('<a href="https://twitch.tv/Owner_Channel">Twitch</a>'),steamA);
  assert(out.evidence.length===1 && out.evidence[0].login==='owner_channel','Wrong owner links');
});
await test('Steam DOM: text links, linkfilter, duplicate links and multiple candidates',()=>{
  const out=parseSteamProfile(html('<a href="https://steamcommunity.com/linkfilter/?u=https%3A%2F%2Fwww.twitch.tv%2Ffirst_channel">Twitch</a> twitch.tv/second_channel <a href="https://www.twitch.tv/first_channel">duplicate</a>'),steamA);
  assert(out.evidence.length===2,'Expected two unique channels');
});
await test('Steam DOM: no Twitch is empty, spoofed domain is empty',()=>{
  assert(parseSteamProfile(html('No social links'),steamA).evidence.length===0,'No links');
  assert(parseSteamProfile(html('<a href="https://evil.twitch.tv/owner">Twitch</a>'),steamA).evidence.length===0,'Spoofed host');
});
await test('Steam DOM: private, identity mismatch and changed layout are errors',()=>{
  for(const [body,id,code] of [[html('No links')+'<div class="profile_private_info">Private</div>',steamA,'STEAM_PRIVATE'],[html('x'),'76561198000000002','STEAM_IDENTITY'],[`<script>g_rgProfileData={"steamid":"${steamA}"}<\/script>`,steamA,'STEAM_SCHEMA']]){
    let error;try{parseSteamProfile(body,id);}catch(e){error=e;}assert(error?.code===code,`Expected ${code}, got ${error?.code}`);
  }
});
window.__browserResults=results;

// Test the actual popup against a local WebExtension API adapter. No external requests.
const frame=document.createElement('iframe');frame.style='width:510px;height:900px;border:0';document.body.append(frame);
const storage=memoryStorage(),cache=new Cache(storage);
let portListener=()=>{};
const engine=new SearchController({cache,bindFaceit:async()=>({tabId:1,fetch:async path=>path.includes('/match/')?smallMatch():profile(path.endsWith(idA)?idA:idB,'fixture_channel')}),steam:async()=>({evidence:[]}),emit:state=>portListener({type:'STATE',state})});
const mock={storage:{local:storage},i18n:{getUILanguage:()=> 'ru-RU'},tabs:{query:async()=>[{id:1,url:`https://www.faceit.com/ru/cs2/room/${matchA}`}]},runtime:{connect:()=>({onMessage:{addListener:fn=>portListener=fn},onDisconnect:{addListener:()=>{}}}),sendMessage:async msg=>{
  if(msg.type==='TWITCH_STATUS')return {connected:false, clientId:'', redirectUri:'https://example.test/redirect'};
  if(msg.type==='TWITCH_CONNECT')return {error:{message:'Вставьте Client ID приложения Twitch (латиница и цифры)'}};
  if(msg.type==='GET_STATE')return {state:structuredClone(engine.state)};
  if(msg.type==='START')await engine.start(msg.request);
  if(msg.type==='EXCLUDE')await engine.exclude(msg.id,msg.value);
  if(msg.type==='SAVE_MANUAL')await engine.setManual(msg.id,msg.login,msg.source,msg.sourceUrl);
  if(msg.type==='DELETE_MANUAL')await engine.deleteManual(msg.id);
  return {ok:true};
}}};
const loaded=new Promise(resolve=>frame.onload=resolve);
frame.srcdoc=window.__popupHtml;await loaded;
const w=frame.contentWindow;w.browser=mock;
w.__copied='';Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{w.__copied=text;}}});
const script=w.document.createElement('script');script.type='module';script.textContent=window.__popupBundle;w.document.body.append(script);
const tick=()=>new Promise(r=>setTimeout(r,25));
for(let i=0;i<80 && !w.document.querySelector('#match-url').value;i++)await tick();
await test('Popup: current-tab URL, two-team cards and duplicate-free copy',async()=>{
  const d=w.document;assert(d.querySelector('#match-url').value.includes(matchA),'URL not detected: '+d.querySelector('#notice').textContent+' script='+script.textContent.length);
  d.querySelector('#search-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert(d.querySelectorAll('.player').length===2,'Missing player cards');assert(d.querySelectorAll('h2').length===2,'Missing teams');
  d.querySelector('#copy').click();await tick();assert(w.__copied==='@fixture_channel','Duplicate copy output');
});
await test('Popup: individual exclusions update clipboard selection',async()=>{
  const d=w.document;const box=d.querySelector('.select-copy input');box.checked=false;box.dispatchEvent(new w.Event('change',{bubbles:true}));await tick();
  assert(engine.state.excluded.includes(idA),'Missing persisted exclusion');
  d.querySelector('#copy').click();await tick();assert(w.__copied==='@fixture_channel','Second player must remain');
});
await test('Popup: manual correction is saved with ID/source/date and removable',async()=>{
  const d=w.document;const form=d.querySelector('.manual-form');const fields=form.querySelectorAll('input');fields[0].value='manual_channel';fields[1].value='Fixture proof';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  const mapping=await cache.manual(idA);assert(mapping.twitchLogin==='manual_channel' && mapping.checkedAt && mapping.source==='Fixture proof','Missing manual metadata');
  assert(d.querySelector('.danger'),'Remove binding missing');d.querySelector('.danger').click();await tick();assert(await cache.manual(idA)===null,'Manual delete failed');
});
await test('Settings replace the match screen; help, drafts, language and selection survive back navigation', async()=>{
  const d=w.document, q=selector=>d.querySelector(selector);
  const url=q('#match-url').value, preview=q('#copy-preview').textContent;
  q('.more').open=true; q('.edit').open=true;
  q('.manual-form input').value='unsaved_draft';
  q('#settings-toggle').click(); await tick();
  assert(q('#match-screen').hidden && !q('#settings').hidden, 'Settings must replace the match screen');
  assert(d.activeElement===q('#settings-back'), 'Back must receive focus');
  const help=q('[aria-controls="format-help"]');
  help.click(); assert(!q('#format-help').hidden && help.getAttribute('aria-expanded')==='true','Missing inline help');
  q('#enemy-prefix').value='against'; q('#enemy-prefix').dispatchEvent(new w.Event('input'));
  assert(q('#format-example').textContent.includes('against @opponent'),'Format preview stale');
  for(const [lang,title,find] of [['en','Settings','Find Twitch'],['uk','Налаштування','Знайти Twitch'],['ru','Настройки','Найти Twitch']]) {
    q('#language').value=lang; q('#language').dispatchEvent(new w.Event('change')); await tick();
    assert(d.documentElement.lang===lang && q('#settings-heading').textContent===title && q('#start').textContent===find,'Localization failed for '+lang);
    assert((await storage.get('uiLanguage')).uiLanguage===lang, 'Choice not saved');
    assert(d.documentElement.scrollWidth<=d.documentElement.clientWidth, 'Popup overflows horizontally');
  }
  q('#connection-setup').open=true; q('#twitch-connect').click(); await tick();
  assert(q('#settings-notice').textContent.includes('Client ID'),'Connection error must appear on settings screen');
  q('#settings-back').click();
  assert(q('#settings').hidden && !q('#match-screen').hidden && d.activeElement===q('#settings-toggle'),'Back failed');
  assert(q('#match-url').value===url && q('#copy-preview').textContent===preview && !q('.select-copy input').checked,'Match selection changed');
  assert(q('.manual-form input').value==='unsaved_draft' && q('.more').open && q('.edit').open,'Draft lost');
  q('#settings-toggle').click(); d.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  assert(q('#settings').hidden,'Escape did not return to the match');
});
await test('One persistent streamer across refresh, absent lobbies and manual replacement', async()=>{
  const d=w.document, select=d.querySelector('#streamer');
  const star=(doc,id)=>doc.querySelector('[data-id="'+id+'"] .star');
  const marked=doc=>[...doc.querySelectorAll('.star[aria-pressed="true"]')];
  // Both fixture players share a Twitch handle. The choice belongs to one FACEIT ID.
  star(d,idA).click(); star(d,idB).click(); star(d,idB).click(); await tick();
  assert(select.value===idB && marked(d).length===1 && marked(d)[0]===star(d,idB),'Last star must replace the first');
  assert((await storage.get('selectedStreamer')).selectedStreamer.id===idB,'Selection not persisted');
  const other=structuredClone(engine.state);
  other.matchId='1-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  other.results=other.results.filter(row=>row.faceitId!==idB);
  portListener({type:'STATE',state:other});
  assert(!marked(d).length && select.value===idB && select.selectedOptions[0].disabled,'Absent streamer replaced or forgotten');
  assert(!d.querySelector('#copy-preview').textContent.includes('against'),'Applied team format with no streamer');
  const previousListener=portListener;
  const fresh=document.createElement('iframe'); document.body.append(fresh);
  try {
    const ready=new Promise(resolve=>fresh.onload=resolve);
    fresh.srcdoc=window.__popupHtml; await ready;
    const app=fresh.contentWindow; app.browser=mock;
    const doc=app.document, script=doc.createElement('script');
    script.type='module'; script.textContent=window.__popupBundle; doc.body.append(script);
    for(let i=0;i<80 && !star(doc,idB);i++) await tick();
    assert(marked(doc).length===1 && marked(doc)[0]===star(doc,idB),'Fresh popup did not restore streamer');
    const returned=structuredClone(engine.state); returned.matchId=other.matchId;
    const row=returned.results.find(r=>r.faceitId===idB);
    row.lobbyNick='NewLobbyAlias'; row.twitchLogin=null;
    portListener({type:'STATE',state:returned});
    assert(marked(doc)[0]===star(doc,idB),'Alias change lost identity');
    const pick=doc.querySelector('#streamer');
    pick.value=idA;pick.dispatchEvent(new app.Event('change'));await tick();
    assert(marked(doc).length===1 && marked(doc)[0]===star(doc,idA),'Dropdown and stars disagree');
    assert(!star(doc,idB).classList.contains('on'),'Previous streamer still highlighted');
    pick.value='';pick.dispatchEvent(new app.Event('change'));await tick();
    assert(!marked(doc).length && (await storage.get('selectedStreamer')).selectedStreamer===null,'Explicit clear failed');
  } finally {
    fresh.remove(); portListener=previousListener;
    portListener({type:'STATE',state:structuredClone(engine.state)});
    select.value='';select.dispatchEvent(new w.Event('change'));await tick();
  }
});
await test('Popup: untrusted nickname is text, no injected elements',async()=>{
  const next=structuredClone(engine.state);next.results[0].lobbyNick='<img src=x onerror=alert(1)>';
  portListener({type:'STATE',state:next});await tick();assert(!w.document.querySelector('.player-nick img'),'HTML injection');
  assert(w.document.querySelector('.player-nick').textContent.includes('<img'),'Nickname should be literal text');
});
await test('Popup: candidates, unavailable source and no-result have distinct displays',async()=>{
  const next=structuredClone(engine.state);next.results[0]={...next.results[0],status:'review',twitchLogin:null,evidence:[{login:'first_channel',source:'FACEIT',detail:'First',url:'https://www.faceit.com/'},{login:'second_channel',source:'FACEIT',detail:'Second',url:'https://www.faceit.com/'}]};
  next.results[1]={...next.results[1],status:'error',twitchLogin:null,evidence:[],issues:[{source:'Steam',code:'STEAM_PRIVATE',message:'Профиль закрыт'}]};
  portListener({type:'STATE',state:next});await tick();
  assert(w.document.querySelectorAll('.candidate').length===2,'Missing candidates');assert([...w.document.querySelectorAll('.issue')].some(n=>n.textContent.includes('Профиль закрыт')),'Missing error');assert(w.document.querySelector('#copy').disabled,'Candidates must not copy');
  next.results[1].status='not-found';next.results[1].issues=[];portListener({type:'STATE',state:next});await tick();
  assert(w.document.querySelector('#results').textContent.includes('Нет Twitch'),'Missing no-result display');
  portListener({type:'STATE',state:structuredClone(engine.state)});
});
await test('Search controls follow visual and keyboard order in all three languages', async()=>{
  const d=w.document, next={...structuredClone(engine.state),phase:'searching'};
  portListener({type:'STATE',state:next});
  const controls=[...d.querySelectorAll('.actions input,.actions button')];
  assert(controls.map(n=>n.id).join(',')==='force,cancel,start','Wrong keyboard order');
  for(const locale of ['en','uk','ru']){
    const picker=d.querySelector('#language');picker.value=locale;picker.dispatchEvent(new w.Event('change'));await tick();
    const [cache,stop,find]=controls.map(node=>node.getBoundingClientRect());
    assert(cache.right<stop.left && stop.right<=find.left && find.right>stop.right,'Wrong action positions '+locale);
    assert(Math.abs(stop.top-find.top)<2,'Unexpected button wrap '+locale);
  }
  portListener({type:'STATE',state:structuredClone(engine.state)});
  assert(d.querySelector('#cancel').hidden,'Stop must hide on completion');
});
await test('Popup: clipboard failure offers selected text for manual copy',async()=>{
  w.navigator.clipboard.writeText=async()=>{throw Error('Clipboard unavailable');};w.document.querySelector('#copy').click();await tick();
  const box=w.document.querySelector('#copy-fallback');assert(!box.hidden && box.value==='@fixture_channel','Missing fallback');
  assert(box.selectionStart===0 && box.selectionEnd===box.value.length,'Fallback not selected');
});
await test('Popup: SPA stale results cannot be copied',async()=>{
  engine.navigate(1,'https://www.faceit.com/ru/cs2/room/1-22222222-2222-4222-8222-222222222222');await tick();
  assert(w.document.querySelector('#copy').disabled,'Stale copy should be disabled');
});
portListener({type:'STATE',state:{...structuredClone(engine.state),phase:'done'}});
document.querySelector('#report').textContent=JSON.stringify(results,null,2);
window.__browserResults=results;window.__browserDone=true;
const receipt=document.createElement('script');receipt.id='test-receipt';receipt.type='application/json';receipt.textContent=JSON.stringify({done:true,results});document.body.append(receipt);
