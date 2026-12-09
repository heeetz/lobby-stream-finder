import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { matchIdFromUrl, parseRoster, getRoster } from '../src/core/match.js';
import { twitchLogin, linksInText, copyLogins } from '../src/core/twitch.js';
import { parseFaceitProfile } from '../src/core/profiles.js';
import { Cache } from '../src/core/cache.js';
import { SourceError, retryTime } from '../src/core/errors.js';
import { resolvePlayer } from '../src/core/resolve.js';
import { memoryStorage, idA, idB, steamA, matchA, smallMatch, profile } from './helpers.js';

for(const version of [4,2]) test(`HAR v${version}: обе команды и скрытый игрок сохраняют ID`,()=>{
  const data=JSON.parse(fs.readFileSync(new URL(`./fixtures/match-v${version}.json`,import.meta.url),'utf8').replace(/^\uFEFF/,''));
  const roster=parseRoster(data,matchA); assert.equal(roster.teams.length,2);assert.equal(roster.teams.flatMap(t=>t.players).length,10);
  const hidden=roster.teams[0].players[0];
  assert.equal(hidden.lobbyNick,'HiddenStreamer');assert.equal(hidden.faceitId,'a0000001-0000-4000-8000-000000000001');
  assert.equal(hidden.steamId,'76561198000000101');assert.equal(hidden.streaming,true);assert.equal(hidden.realNick,undefined);
});

test('URL: локали, tabs/stats, query; отклонение поддельных хостов и HTTP',()=>{
  assert.equal(matchIdFromUrl(`https://www.faceit.com/ru/cs2/room/${matchA}/scoreboard?x=1`),matchA);
  assert.equal(matchIdFromUrl(`https://faceit.com/en/cs2/room/${matchA}`),matchA);
  for(const s of [`https://faceit.com.evil/ru/cs2/room/${matchA}`,`https://evil@www.faceit.com/ru/cs2/room/${matchA}`,`http://www.faceit.com/ru/cs2/room/${matchA}`,'javascript:alert(1)']) assert.equal(matchIdFromUrl(s),null);
});
test('Неполный/чужой состав и дубли ID отклоняются',()=>{
  const d=smallMatch();d.payload.teams.faction2.roster[0].id=idA;
  assert.throws(()=>parseRoster(d,matchA),{code:'MATCH_SCHEMA'});
  assert.throws(()=>parseRoster(smallMatch(), 'different'),{code:'MATCH_SCHEMA'});
});
test('v2 fallback на 404; 401/403/429 не вызывают обходной повтор',async()=>{
  const paths=[];const result=await getRoster(async p=>{paths.push(p);if(p.includes('/v4/'))throw new SourceError('HTTP_404','404');return smallMatch();},matchA);
  assert.equal(result.teams.length,2);assert.equal(paths.length,2);assert.match(paths[1],/\/v2\//);
  for(const code of [401,403,429]) {
    let count=0;await assert.rejects(getRoster(async()=>{count++;throw new SourceError('HTTP_'+code,'error');},matchA));assert.equal(count,1);
  }
});
test('Twitch: нормализация, зарезервированные URL и поддельные домены',()=>{
  for(const s of ['@Fixture_Channel','https://www.twitch.tv/Fixture_Channel/','twitch.tv/fixture_channel?ref=faceit'])assert.equal(twitchLogin(s),'fixture_channel');
  for(const s of ['https://twitch.tv.evil/x','https://evil.twitch.tv/x','https://twitch.tv/videos/123','https://twitch.tv/directory','alice-bob','12345678901234567890123456'])assert.equal(twitchLogin(s),null);
  assert.deepEqual(linksInText('Hello https://twitch.tv/Foo_bar and twitch.tv/Second.'),['foo_bar','second']);
  assert.deepEqual(linksInText('https://evil.twitch.tv/foo https://twitch.tv.evil/foo https://evil/x/twitch.tv/foo'),[]);
});
test('Публичный профиль по ID: реальный ник, платформы и явная ссылка',()=>{
  const p=parseFaceitProfile(profile(idA,'fixture_channel'),idA);
  assert.equal(p.realNick,'CanonicalPlayer');assert.equal(p.steamId,steamA);assert.equal(p.evidence[0].login,'fixture_channel');
  assert.throws(()=>parseFaceitProfile(profile(idB,'fixture_channel'),idA),{code:'PROFILE_IDENTITY'});
  assert.equal(parseFaceitProfile(profile(idA),idA).evidence.length,0);
});
const player={faceitId:idA,lobbyNick:'MaskedNick',steamId:steamA,team:'faction1',streaming:true};
function deps(options={}) {return {cache:new Cache(memoryStorage()),faceit:async()=>profile(idA),steam:async()=>({evidence:[]}),...options};}
test('Скрытый ник не участвует в запросе; Twitch FACEIT приоритетнее Steam',async()=>{
  const paths=[];let steamCalls=0;
  const row=await resolvePlayer(player,deps({faceit:async path=>{paths.push(path);return profile(idA,'fixture_channel');},steam:async()=>{steamCalls++;throw Error('should not run');}}));
  assert.deepEqual(paths,[`/api/users/v1/users/${idA}`]);assert.equal(row.lobbyNick,'MaskedNick');assert.equal(row.realNick,'CanonicalPlayer');
  assert.equal(row.twitchLogin,'fixture_channel');assert.equal(row.status,'confirmed');assert.equal(steamCalls,0);
});
test('Обычный игрок без Twitch: не найдено; streaming=true ничего не доказывает',async()=>{
  const row=await resolvePlayer(player,deps());assert.equal(row.status,'not-found');assert.equal(row.twitchLogin,null);
});
test('Steam fallback даёт источник; недоступный FACEIT остаётся видимой ошибкой',async()=>{
  const row=await resolvePlayer(player,deps({faceit:async()=>{throw new SourceError('HTTP_403','403',403);},steam:async id=>{
    assert.equal(id,steamA);return {evidence:[{login:'fixture_streamer',source:'Steam',url:`https://steamcommunity.com/profiles/${steamA}/`,strength:'explicit'}]};
  }}));assert.equal(row.status,'confirmed');assert.equal(row.evidence[0].source,'Steam');assert.equal(row.issues[0].status,403);
});
test('Несколько публичных кандидатов требуют проверки и не копируются',async()=>{
  const row=await resolvePlayer(player,deps({faceit:async()=>profile(idA,'first_channel',{website:'https://twitch.tv/second_channel'})}));
  assert.equal(row.status,'review');assert.equal(row.evidence.length,2);assert.equal(copyLogins([row]),'');
});
test('Ошибки 401/403/429 и сеть отличаются от отсутствия Twitch',async()=>{
  for(const code of ['HTTP_401','HTTP_403','HTTP_429','NETWORK','TIMEOUT']) {
    const row=await resolvePlayer(player,deps({steam:async()=>{throw new SourceError(code,'Источник недоступен');}}));
    assert.equal(row.status,'error');assert.equal(row.issues[0].code,code);
  }
  // Closed Steam after a successful FACEIT profile = nothing published, not an error.
  const closed=await resolvePlayer(player,deps({steam:async()=>{throw new SourceError('STEAM_PRIVATE','Закрыт');}}));
  assert.equal(closed.status,'not-found');assert.equal(closed.issues.length,0);assert.ok(closed.notes.length);
});
test('Кэш: TTL, без замаскированного ника, ошибки не сохраняются, ручная привязка имеет приоритет',async()=>{
  let now=1000000;const storage=memoryStorage();const cache=new Cache(storage,()=>now);
  const row=await resolvePlayer(player,deps({cache,faceit:async()=>profile(idA,'fixture_channel')}));
  const auto=await cache.auto(idA);assert.equal(auto.lobbyNick,undefined);assert.equal(auto.twitchLogin,'fixture_channel');
  const mapped=await cache.saveManual(idA,'@Corrected','Проверил публичный профиль','https://example.org/proof');
  assert.equal(mapped.faceitId,idA);assert.equal(mapped.checkedAt,new Date(now).toISOString());
  const corrected=await resolvePlayer(player,deps({cache,faceit:async()=>profile(idA,'other_channel')}));
  assert.equal(corrected.twitchLogin,'corrected');assert.ok(corrected.manual);
  await cache.deleteManual(idA);assert.equal(await cache.manual(idA),null);
  now+=7*60*60*1000;assert.equal(await cache.auto(idA),null);
  assert.equal(row.status,'confirmed');
});
test('Копирование: только подтверждённые, нормализация, исключения и отсутствие дублей',()=>{
  const rows=[{faceitId:idA,status:'confirmed',twitchLogin:'Test_User'},
    {faceitId:idB,status:'confirmed',twitchLogin:'test_user'},
    {faceitId:'c',status:'confirmed',twitchLogin:'Another'},
    {faceitId:'d',status:'review',twitchLogin:'candidate'},
    {faceitId:'e',status:'error',twitchLogin:'bad'}];
  assert.equal(copyLogins(rows),'@test_user @another');assert.equal(copyLogins(rows,['c']),'@test_user');
});
test('Retry-After: секунды, HTTP-date и некорректный ответ',()=>{
  assert.equal(retryTime('3',1000),4000);assert.equal(retryTime('bad',1000),61000);assert.equal(retryTime('Thu, 01 Jan 1970 00:01:00 GMT',0),60000);
});
