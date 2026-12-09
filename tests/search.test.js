import test from 'node:test';
import assert from 'node:assert/strict';
import { SearchController } from '../src/core/search.js';
import { Cache } from '../src/core/cache.js';
import { SourceError } from '../src/core/errors.js';
import { memoryStorage,deferred,idA,idB,matchA,matchB,smallMatch,profile } from './helpers.js';
const url=id=>`https://www.faceit.com/ru/cs2/room/${id}`;
function make(bindFaceit,emit=()=>{}) {return new SearchController({bindFaceit,emit,cache:new Cache(memoryStorage()),steam:async()=>({evidence:[]})});}
test('Новый матч не может быть перезаписан запоздалым старым запросом',async()=>{
  const old=deferred();const changes=[];
  const engine=make(async request=>({tabId:1,fetch:async path=>path.includes('/match/')?(request.url===url(matchA)?old.promise:smallMatch(matchB)):profile(path.endsWith(idA)?idA:idB)}),s=>changes.push(s));
  const first=engine.start({url:url(matchA)});await Promise.resolve();
  await engine.start({url:url(matchB)});old.resolve(smallMatch(matchA));await first;
  assert.equal(engine.state.matchId,matchB);assert.equal(engine.state.phase,'done');assert.equal(engine.state.results.length,2);
  const newIndex=changes.findIndex(s=>s.matchId===matchB);assert.ok(changes.slice(newIndex).every(s=>s.matchId===matchB));
});
test('SPA: смена комнаты отменяет поиск и блокирует старую выдачу',async()=>{
  const wait=deferred();const engine=make(async()=>({tabId:9,fetch:async()=>wait.promise}));
  const running=engine.start({url:url(matchA),tabId:9,followTab:true});await Promise.resolve();
  engine.navigate(9,url(matchB));wait.resolve(smallMatch());await running;
  assert.equal(engine.state.phase,'stale');assert.equal(engine.state.results.length,0);
});
test('Частичная выдача: ошибка одного игрока не останавливает остальных',async()=>{
  const engine=make(async()=>({tabId:1,fetch:async path=>{
    if(path.includes('/match/'))return smallMatch();
    if(path.endsWith(idB))throw new SourceError('HTTP_403','403',403);
    return profile(idA,'fixture_channel');
  }}));
  await engine.start({url:url(matchA)});
  assert.equal(engine.state.phase,'done');assert.equal(engine.state.completed,2);assert.equal(engine.state.results[0].status,'confirmed');assert.equal(engine.state.results[1].status,'error');
});
test('Ручное исправление во время поиска не затирается сетевым ответом',async()=>{
  const wait=deferred();const started=deferred();const engine=make(async()=>({tabId:1,fetch:async path=>{
    if(path.includes('/match/'))return smallMatch();if(path.endsWith(idA)){started.resolve();return wait.promise;}return profile(idB);
  }}));
  const running=engine.start({url:url(matchA)});await started.promise;
  await engine.setManual(idA,'manual_channel','Ссылка проверена');wait.resolve(profile(idA,'network_channel'));await running;
  assert.equal(engine.state.results[0].twitchLogin,'manual_channel');assert.equal(engine.state.results[0].status,'confirmed');
});
test('Отмена сохраняет только уже полученные частичные результаты',async()=>{
  const wait=deferred();const started=deferred();const engine=make(async()=>({tabId:1,fetch:async path=>{
    if(path.includes('/match/'))return smallMatch();started.resolve();return wait.promise;
  }}));const running=engine.start({url:url(matchA)});await started.promise;engine.cancel();wait.resolve(profile());await running;
  assert.equal(engine.state.phase,'cancelled');assert.equal(engine.state.completed,0);
});
test('Удаление ручной привязки запускает новую автоматическую проверку',async()=>{
  const engine=make(async()=>({tabId:1,fetch:async path=>path.includes('/match/')?smallMatch():profile(path.endsWith(idA)?idA:idB)}));
  await engine.start({url:url(matchA)});await engine.setManual(idA,'manual_channel','Проверено');
  assert.equal(engine.state.results[0].status,'confirmed');await engine.deleteManual(idA);
  assert.equal(engine.state.results[0].status,'not-found');assert.equal(await engine.cache.manual(idA),null);
});
