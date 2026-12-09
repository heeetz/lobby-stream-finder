import { Transport } from '../src/platform/transport.js';
import { canRetryPlayer, SourceError } from '../src/core/errors.js';
import { copyText } from '../src/core/twitch.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSteamProfile, parseSteamXml } from '../src/core/profiles.js';
import { resolvePlayer } from '../src/core/resolve.js';
import { SearchController } from '../src/core/search.js';
import { Cache } from '../src/core/cache.js';
import { memoryStorage, steamA, idA, idB, matchA, smallMatch, profile } from './helpers.js';

const page = (body, summary = '') => `<html><script>g_rgProfileData = {"url":"https:\\/\\/steamcommunity.com\\/id\\/x\\/","steamid":"${steamA}","personaname":"a;b","summary":"${summary}"};</script>
<div class="profile_header_summary">x</div><div class="profile_summary">${body}</div>
<div class="profile_comment_area"><div class="commentthread_area"><a href="https://twitch.tv/stranger">x</a> twitch.tv/stranger2</div></div></html>`;

test('Steam без DOMParser (Chrome service worker): ссылки владельца, linkfilter ?url= и ?u=, комментарии игнорируются', () => {
  const out = parseSteamProfile(page('<a href="https://steamcommunity.com/linkfilter/?url=https%3A%2F%2Fwww.twitch.tv%2FNew_Style" target="_blank">x</a> <a href="https://steamcommunity.com/linkfilter/?u=https://twitch.tv/old_style">y</a>'), steamA);
  assert.deepEqual(out.evidence.map(e => e.login).sort(), ['new_style', 'old_style']);
});
test('Steam: ссылка только в g_rgProfileData.summary и HTML-сущности', () => {
  const out = parseSteamProfile(page('', 'Stream: <a href=\\"https:\\/\\/steamcommunity.com\\/linkfilter\\/?url=https:\\/\\/www.twitch.tv\\/summary_only\\">here<\\/a>'), steamA);
  assert.deepEqual(out.evidence.map(e => e.login), ['summary_only']);
  const amp = parseSteamProfile(page('<a href="https://steamcommunity.com/linkfilter/?foo=1&amp;url=https%3A%2F%2Ftwitch.tv%2Famp_case">z</a>'), steamA);
  assert.deepEqual(amp.evidence.map(e => e.login), ['amp_case']);
});
test('Steam: закрытый профиль и чужой ID', () => {
  assert.throws(() => parseSteamProfile(page('') + '<div class="profile_private_info">p</div>', steamA), { code: 'STEAM_PRIVATE' });
  assert.throws(() => parseSteamProfile(page(''), '76561198000000009'), { code: 'STEAM_IDENTITY' });
  assert.equal(parseSteamProfile(page('nothing here'), steamA).evidence.length, 0);
});
test('streaming=true без ссылки даёт подсказку и не кэшируется', async () => {
  const cache = new Cache(memoryStorage());
  const anon = { payload: { id: idA, nickname: 'P', anonymous: true } };
  const r = await resolvePlayer({ faceitId: idA, lobbyNick: 'P', steamId: null, streaming: true }, { faceit: async () => anon, steam: async () => ({ evidence: [] }), cache });
  assert.equal(r.hints.length, 1); assert.equal(r.status, 'not-found');
  assert.equal(await cache.auto(idA), null);
});
test('«Повторить с ошибками» перепроверяет только упавших игроков', async () => {
  let fail = true; const calls = [];
  const engine = new SearchController({ cache: new Cache(memoryStorage()), steam: async () => ({ evidence: [] }),
    bindFaceit: async () => ({ tabId: 1, fetch: async path => { calls.push(path);
      if (path.includes('/match/')) return smallMatch();
      if (path.endsWith(idB) && fail) { const e = new Error('down'); e.code = 'NETWORK'; throw e; }
      return profile(path.endsWith(idA) ? idA : idB, path.endsWith(idA) ? 'chan_a' : 'chan_b'); } }) });
  await engine.start({ url: `https://www.faceit.com/ru/cs2/room/${matchA}` });
  assert.deepEqual(engine.state.results.map(r => r.status), ['confirmed', 'error']);
  fail = false; calls.length = 0;
  await engine.retryFailed();
  assert.deepEqual(calls, [`/api/users/v1/users/${idB}`]);
  assert.deepEqual(engine.state.results.map(r => r.twitchLogin), ['chan_a', 'chan_b']);
  assert.equal(engine.state.phase, 'done');
});

test('Формат модератора: w/ тиммейты vs/ соперники, стример и пропавшие каналы не упоминаются', async () => {
  const { copyText } = await import('../src/core/twitch.js');
  const r = (id, team, login, status = 'confirmed') => ({ faceitId: id, team, twitchLogin: login, status });
  const rows = [r('s','faction1','streamer'), r('a','faction1','mate'), r('b','faction1','gone'), r('c','faction2','enemy1'), r('d','faction2','enemy2'), r('e','faction2',null,'not-found')];
  const channels = { gone: { exists: false } };
  assert.equal(copyText(rows, [], channels, { streamerId: 's', teamPrefix: 'w/', enemyPrefix: 'vs/' }), 'w/ @mate vs/ @enemy1 @enemy2');
  assert.equal(copyText(rows, ['d'], channels, { streamerId: 'c' }), 'vs/ @streamer @mate');
  assert.equal(copyText(rows, [], channels, {}), '@streamer @mate @enemy1 @enemy2');
});
test('Twitch API: существование, фолловеры, эфир; без входа — null', async () => {
  const { TwitchApi } = await import('../src/core/twitchApi.js');
  const calls = [];
  const fetcher = async url => { calls.push(url); const u = new URL(url);
    const body = u.pathname.endsWith('/users') ? { data: [{ id: '1', login: 'alive', display_name: 'Alive', broadcaster_type: 'affiliate' }] }
      : u.pathname.endsWith('/streams') ? { data: [{ user_id: '1', viewer_count: 42, game_name: 'Counter-Strike' }] } : { total: 1234, data: [] };
    return { ok: true, status: 200, json: async () => body }; };
  const api = new TwitchApi({ fetcher, getAuth: async () => ({ clientId: 'x', token: 't' }) });
  const out = await api.lookup(['Alive', 'https://twitch.tv/missing_one']);
  assert.deepEqual(out.get('alive'), { exists: true, login: 'alive', displayName: 'Alive', avatar: undefined, type: 'affiliate', followers: 1234, live: true, viewers: 42, game: 'Counter-Strike' });
  assert.equal(out.get('missing_one').exists, false);
  calls.length = 0; await api.lookup(['alive']); assert.equal(calls.length, 0, 'memoized');
  assert.equal(await new TwitchApi({ fetcher, getAuth: async () => null }).lookup(['alive']), null);
});

const xmlProfile = (summary, privacy = 'public', id = steamA) =>
  `<?xml version="1.0"?><profile><steamID64>${id}</steamID64><steamID><![CDATA[<summary>twitch.tv/spoof</summary>]]></steamID><privacyState>${privacy}</privacyState><summary><![CDATA[${summary}]]></summary><groups><group><summary>twitch.tv/other</summary></group></groups></profile>`;
const noRetries = { retries:0 };
function htmlThenXml(xml) {
  const calls = [];
  const transport = new Transport({}, async (url, options) => {
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    if (!url.endsWith('?xml=1')) throw new TypeError('Fetch failed');
    return new Response(xml);
  }, Date.now, 1000, noRetries);
  return {transport, calls};
}

test('Steam XML verifies owner and uses only the public bio', () => {
  const bio='<a href="https://steamcommunity.com/linkfilter/?u=https%3A%2F%2Ftwitch.tv%2Ftest_owner">stream</a>';
  assert.deepEqual(parseSteamXml(xmlProfile(bio),steamA).evidence.map(e=>e.login), ['test_owner']);
  assert.deepEqual(parseSteamXml(xmlProfile('plain bio'),steamA).evidence, []);
  assert.throws(()=>parseSteamXml(xmlProfile(bio,'public','76561198000000009'),steamA),{code:'STEAM_IDENTITY'});
  assert.throws(()=>parseSteamXml(xmlProfile(bio,'private'),steamA),{code:'STEAM_PRIVATE'});
  assert.throws(()=>parseSteamXml('<html>challenge</html>',steamA),{code:'STEAM_SCHEMA'});
  assert.throws(()=>parseSteamProfile(page('')+'<div class="profile_private_info"></div>','76561198000000009'),{code:'STEAM_IDENTITY'});
});

test('Steam fallback after network failure distinguishes linked, partial and private responses', async () => {
  const {transport,calls}=htmlThenXml(xmlProfile('twitch.tv/example_stream'));
  assert.deepEqual((await transport.steam(steamA)).evidence.map(e=>e.login),['example_stream']);
  assert.equal(calls.length,2);
  await assert.rejects(htmlThenXml(xmlProfile('no published link')).transport.steam(steamA),{code:'STEAM_PARTIAL'});
  await assert.rejects(htmlThenXml(xmlProfile('','private')).transport.steam(steamA),{code:'STEAM_PRIVATE'});
});

test('No Steam call without permission and no XML retry after a denial or rate limit', async () => {
  let calls=0;
  const blocked=new Transport({permissions:{contains:async()=>false}},async()=>{calls++;});
  await assert.rejects(blocked.steam(steamA),{code:'STEAM_PERMISSION'});
  assert.equal(calls,0);
  for(const status of [401,403,429]) {
    calls=0;
    const limited=new Transport({},async()=>{calls++;return new Response('',{status});},Date.now,1000,noRetries);
    await assert.rejects(limited.steam(steamA),{status});
    assert.equal(calls,1);
  }
});

test('In-game URL stays an unconfirmed match-local candidate on cached and failed lookups', async () => {
  const storage=memoryStorage(), cache=new Cache(storage);
  const player={faceitId:idA,steamId:steamA,lobbyNick:'Alias',gameNick:'twitch.tv/example_user'};
  const options={cache,faceit:async()=>profile(idA),steam:async()=>({evidence:[]})};
  const check=async(opts, gameNick=player.gameNick)=>resolvePlayer({...player,gameNick},opts);
  let row=await check(options);
  assert.equal(row.status,'review'); assert.equal(row.evidence[0].strength,'candidate');
  assert.equal(row.twitchLogin,null); assert.equal(copyText([row]),'');
  row=await check(options,'other_name'); assert.equal(row.status,'not-found');assert.equal(row.cached,true);
  row=await check({...options,force:true,steam:async()=>{throw new SourceError('NETWORK','offline');}});
  assert.equal(row.status,'review'); assert.equal(row.issues[0].code,'NETWORK'); assert.equal(canRetryPlayer(row),true);
  row=await check({...options,force:true,faceit:async()=>profile(idA,'official_account')});
  assert.equal(row.twitchLogin,'official_account'); assert.equal(row.evidence.length,1);
});

test('Ignore cached absence with a legacy ambiguous Steam privacy note', async () => {
  const storage=memoryStorage(), cache=new Cache(storage);
  await storage.set({['auto:'+idA]:{expiresAt:Date.now()+100000,result:{faceitId:idA,status:'not-found',notes:['Steam-профиль закрыт или пуст']}}});
  assert.equal(await cache.auto(idA),null);
});
