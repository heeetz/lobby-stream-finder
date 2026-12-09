import { ext } from './platform/api.js';
import { matchIdFromUrl } from './core/match.js';
import { twitchUrl, safeSourceUrl, copyText, copyable, safeAvatar } from './core/twitch.js';

const $ = selector => document.querySelector(selector);
let state = { phase:'idle', results:[], teams:[], excluded:[] };
let activeTabId, inputFromTab = false;
let shownMatch, lastSignature, copiedFlash = false;
// Copy format is a local preference: { streamerId, streamerLogin, teamPrefix, enemyPrefix }.
let format = { streamerId:null, streamerLogin:null, teamPrefix:'w/', enemyPrefix:'vs/' };
const store = ext.storage?.local;
async function loadFormat() { try { format = { ...format, ...((await store?.get('copyFormat'))?.copyFormat || {}) }; } catch { /* no storage in tests */ } }
function saveFormat() { try { store?.set({ copyFormat: format }); } catch { /* ignore */ } }
function setStreamer(row) {
  format = { ...format, streamerId: row?.faceitId || null, streamerLogin: row?.twitchLogin || null }; saveFormat();
  lastSignature = null; render(state);
}
// Remember the streamer across lobbies: same FACEIT ID, or the same Twitch login.
function matchStreamer() {
  if (!format.streamerId && !format.streamerLogin) return;
  if (state.results.some(r => r.faceitId === format.streamerId)) return;
  const byLogin = format.streamerLogin && state.results.find(r => r.twitchLogin === format.streamerLogin);
  if (byLogin) { format = { ...format, streamerId: byLogin.faceitId }; saveFormat(); }
}
const labels = { pending:'Ищу…', confirmed:'Найден', review:'Несколько', 'not-found':'Нет Twitch', error:'Ошибка' };
const actionable = () => !['stale','loading'].includes(state.phase);

function element(tag, className, value) {
  const node = document.createElement(tag); if (className) node.className = className;
  if (value != null) node.textContent = value; return node;
}
function link(label,url) {
  const node = element('a','',label); node.href = safeSourceUrl(url) || '#'; node.target='_blank'; node.rel='noopener noreferrer'; return node;
}
async function command(message) {
  try {
    const answer = await ext.runtime.sendMessage(message);
    if (answer?.error) throw new Error(answer.error.message);
    return answer;
  } catch (error) { $('#notice').textContent = error.message || 'Фоновая страница недоступна; откройте расширение заново'; }
}
async function currentTab() {
  const [tab] = await ext.tabs.query({active:true,currentWindow:true});
  const id = matchIdFromUrl(tab?.url || '');
  if (!id) return false;
  $('#match-url').value = tab.url; activeTabId=tab.id; inputFromTab=true; return true;
}

function avatar(row) {
  const src = safeAvatar(row.avatar) || safeAvatar(row.lobbyAvatar);
  if (src) { const img = element('img','avatar'); img.src = src; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(element('div','avatar',initial(row))), {once:true}); return img; }
  return element('div','avatar',initial(row));
}
function initial(row) { return ([...(row.realNick || row.lobbyNick || '?').replace(/[^\p{L}\p{N}]/gu,'')][0] || '?').toUpperCase(); }

const fmtNum = n => n == null ? '' : n >= 1e6 ? (n/1e6).toFixed(n>=1e7?0:1).replace('.',',')+' млн' : n >= 1e3 ? (n/1e3).toFixed(n>=1e4?0:1).replace('.',',')+' тыс.' : String(n);
function channelChip(login, row) {
  const info = state.channels?.[login];
  const chip = link('', twitchUrl(login)); chip.className = 'twitch';
  if (info?.live) chip.append(element('span','live','LIVE'));
  chip.append(element('span','login','@'+login));
  if (info?.exists && info.followers != null) chip.append(element('span','followers',fmtNum(info.followers)));
  const proof = (row.evidence || []).filter(e => e.login === login).map(e => `${e.source}: ${e.detail || ''}`).join('\n');
  const parts = [proof || 'Открыть канал'];
  if (info?.exists) parts.push(`${info.displayName}${info.followers != null ? ` · ${info.followers.toLocaleString('ru-RU')} фолловеров` : ''}${info.live ? ` · в эфире${info.viewers != null ? ', зрителей: '+info.viewers : ''}${info.game ? ' · '+info.game : ''}` : ''}${info.type ? ' · '+info.type : ''}`);
  if (info?.exists === false) { chip.classList.add('missing'); parts.push('Канал не найден на Twitch: ссылка устарела или канал переименован. В копирование не попадёт'); }
  chip.title = parts.join('\n'); return chip;
}

function playerCard(row) {
  const excluded = state.excluded.includes(row.faceitId);
  const isStreamer = format.streamerId === row.faceitId;
  const missing = !!row.twitchLogin && state.channels?.[row.twitchLogin]?.exists === false;
  const card = element('article',`player is-${row.status}${excluded && row.status==='confirmed' ? ' is-excluded' : ''}${isStreamer ? ' is-streamer' : ''}`); card.dataset.id = row.faceitId;
  const top = element('div','row');
  const copyLabel = element('label','check select-copy'); copyLabel.title = 'Включить в копирование';
  const checkbox = element('input'); checkbox.type='checkbox'; checkbox.checked=row.status==='confirmed' && !excluded && !missing && !isStreamer; checkbox.disabled=row.status!=='confirmed' || !actionable() || isStreamer || missing;
  checkbox.setAttribute('aria-label',`Копировать Twitch игрока ${row.lobbyNick}`);
  checkbox.addEventListener('change',()=>{ command({type:'EXCLUDE',id:row.faceitId,value:!checkbox.checked}); });
  copyLabel.append(checkbox);
  const nick = element('div','player-nick',row.lobbyNick); nick.title = row.lobbyNick;
  const sub = row.realNick && row.realNick !== row.lobbyNick ? `FACEIT: ${row.realNick}` : row.gameNick && row.gameNick !== row.lobbyNick ? `в игре: ${row.gameNick}` : '';
  if (sub) nick.append(element('span','real-nick',sub));
  top.append(copyLabel, avatar(row), nick);
  if (row.twitchLogin) top.append(channelChip(row.twitchLogin,row));
  else top.append(element('span',`badge ${row.status}`,labels[row.status] || row.status));
  const star = element('button',`star${isStreamer ? ' on' : ''}`, isStreamer ? '★' : '☆'); star.type='button';
  star.title = isStreamer ? 'Это стример, за которого вы модерируете (нажмите, чтобы снять)' : 'Я модерирую за этого стримера: копировать в формате «w/ … vs/ …»';
  star.setAttribute('aria-label', star.title);
  star.addEventListener('click',()=>setStreamer(isStreamer ? null : row));
  top.append(star);
  card.append(top);

  const meta = element('div','meta');
  const links = element('div','links');
  if (row.faceitUrl) links.append(link('FACEIT',row.faceitUrl));
  if (row.steamId) links.append(link('Steam',`https://steamcommunity.com/profiles/${row.steamId}/`));
  if (!row.twitchLogin && row.status !== 'pending') links.append(link('Поиск на Twitch',`https://www.twitch.tv/search?term=${encodeURIComponent(row.realNick || row.lobbyNick)}`));
  meta.append(links);
  const candidates = [...new Set((row.evidence || []).map(e=>e.login))];
  for(const login of candidates) {
    if(row.status !== 'review') break;
    const line = element('div','candidate'); line.append(channelChip(login,row));
    const choose = element('button','','Это он'); choose.type='button';
    choose.addEventListener('click',()=> { details.open=true; loginInput.value=login; sourceInput.value='Ручная проверка публичной ссылки'; loginInput.focus(); });
    line.append(choose); meta.append(line);
  }
  if (row.twitchLogin && state.channels?.[row.twitchLogin]?.exists === false) meta.append(element('p','issue','Twitch: канал не найден — ссылка в профиле устарела'));
  for(const hint of row.hints || []) meta.append(element('p','hint',hint));
  if(row.note) meta.append(element('p','hint',row.note));
  for(const error of row.issues || []) {
    const retry = error.retryAt ? ` Повтор после ${new Date(error.retryAt).toLocaleTimeString('ru-RU')}.` : '';
    meta.append(element('p','issue',`${error.source}: ${error.message}${retry}`));
  }
  const small = [...(row.notes || [])];
  if (row.manual) small.push(`вручную: ${row.manual.source}`);
  if (row.cached) small.push('из кэша');
  if (small.length && row.status !== 'pending') meta.append(element('p','muted',small.join(' · ')));
  card.append(meta);

  const details = element('details','edit'); details.append(element('summary','',row.twitchLogin ? 'Исправить' : 'Указать вручную'));
  const form = element('form','manual-form');
  const loginInput = element('input'); loginInput.type='text'; loginInput.required=true; loginInput.maxLength=150; loginInput.value=row.twitchLogin || ''; loginInput.placeholder='@login или https://www.twitch.tv/login';
  const sourceInput=element('input'); sourceInput.type='text'; sourceInput.required=true; sourceInput.maxLength=200; sourceInput.placeholder='Где проверена связь аккаунтов'; sourceInput.value=row.manual?.source || '';
  const urlInput=element('input'); urlInput.type='url'; urlInput.placeholder='Ссылка на источник (необязательно)'; urlInput.value=row.manual?.sourceUrl || '';
  for(const [title,input] of [['Twitch',loginInput],['Источник проверки',sourceInput],['Ссылка на источник',urlInput]]) {
    const label=element('label','',title); label.append(input); form.append(label);
  }
  const actions=element('div','manual-actions');
  const save=element('button','primary','Сохранить'); save.type='submit'; actions.append(save);
  if(row.manual) {
    const remove=element('button','danger','Удалить привязку'); remove.type='button';
    remove.addEventListener('click',async()=>{ remove.disabled=true; await command({type:'DELETE_MANUAL',id:row.faceitId}); remove.disabled=false; }); actions.append(remove);
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault(); save.disabled=true;
    await command({type:'SAVE_MANUAL',id:row.faceitId,login:loginInput.value,source:sourceInput.value,sourceUrl:urlInput.value}); save.disabled=false;
  });
  form.append(actions); details.append(form);
  details.append(element('p','ids',`FACEIT ID: ${row.faceitId}${row.steamId ? ' · SteamID: '+row.steamId : ''}`));
  links.append(details); return card;
}

function currentCopy() { return copyText(state.results, state.excluded, state.channels || {}, format); }
function renderTools(text) {
  const has = state.results.length > 0;
  $('#tools').hidden = !has;
  if (!has) return;
  const select = $('#streamer'), current = format.streamerId && state.results.some(r => r.faceitId === format.streamerId) ? format.streamerId : '';
  const options = [new Option('— без формата, просто список —','')];
  for (const team of state.teams || []) {
    const group = document.createElement('optgroup'); group.label = team.name;
    for (const r of state.results.filter(x => x.team === team.id)) group.append(new Option(`${r.lobbyNick}${r.twitchLogin ? ' · @'+r.twitchLogin : ''}`, r.faceitId));
    options.push(group);
  }
  select.replaceChildren(...options); select.value = current;
  $('#copy-preview').textContent = text || 'Нечего копировать: нет подтверждённых каналов';
  $('#copy-preview').classList.toggle('empty-preview', !text);
}

function render(next) {
  // Keep open editors and typed corrections while other players finish loading.
  const drafts=new Map([...document.querySelectorAll('.player')].map(card=>[card.dataset.id,{
    open:card.querySelector('details')?.open,
    values:[...card.querySelectorAll('.manual-form input')].map(n=>n.value),
    focus:[...card.querySelectorAll('.manual-form input')].indexOf(document.activeElement)
  }]));
  state=next;
  if(shownMatch!==state.matchId) { drafts.clear(); shownMatch=state.matchId; }
  matchStreamer();
  const text=currentCopy();
  const confirmed=state.results.filter(r=>r.status==='confirmed').length, failed=state.results.filter(r=>r.status==='error').length;
  const copyCount=(text.match(/@/g)||[]).length;
  renderTools(text);
  $('#found-count').textContent=state.results.length ? `Найдено: ${confirmed} из ${state.results.length}` : 'Найдено: 0';
  const phases={idle:'Откройте матч или вставьте ссылку',loading:'Получаю состав матча…',searching:`Проверено ${state.completed} из ${state.total}`,done:state.twitchError ? `Twitch: ${state.twitchError}` : `Готово · к копированию: ${copyCount}`,cancelled:'Поиск остановлен, показаны частичные результаты',stale:'Матч во вкладке сменился — запустите новый поиск',interrupted:'Поиск был прерван — запустите его ещё раз',error:'Не удалось получить состав'};
  const chips={idle:'Готово',loading:'Состав…',searching:`${state.completed}/${state.total}`,done:'Готово',cancelled:'Остановлен',stale:'Устарело',interrupted:'Прерван',error:'Ошибка'};
  $('#progress').textContent=phases[state.phase] || state.phase;
  $('#phase').textContent=chips[state.phase] || state.phase; $('#phase').dataset.phase=state.phase;
  const pct=state.phase==='loading'?8:state.total?Math.round(100*state.completed/state.total):0;
  $('#progress-bar').style.width=(['loading','searching'].includes(state.phase)||state.phase==='done'&&state.total?pct:0)+'%';
  const busy=['loading','searching'].includes(state.phase);
  $('#cancel').hidden=!busy; $('#start').disabled=busy;
  $('#retry').hidden=busy || !failed || state.phase==='stale'; $('#retry').textContent=`Повторить ошибки (${failed})`;
  $('#copy').disabled=!text || !actionable();
  $('#copy').textContent=copyCount ? `Копировать ${copyCount}` : 'Копировать';
  $('#empty').hidden=state.results.length>0 || state.phase==='loading';
  if(state.errors?.length) $('#notice').textContent=state.errors.map(e=>e.message).join(' · ');
  else if(state.phase==='stale') $('#notice').textContent='Результаты относятся к предыдущему матчу. Копирование отключено.';
  else if(state.phase==='loading') $('#notice').textContent='Подключаюсь к вкладке FACEIT. Если её нет, откроется новая в фоне.';
  else if(!copiedFlash) $('#notice').textContent='';
  const signature=JSON.stringify([state.results,state.excluded,state.phase==='stale',state.channels,format.streamerId]);
  if(signature===lastSignature) return; lastSignature=signature;
  const fragment=document.createDocumentFragment();
  for(const team of state.teams || []) {
    const rows=state.results.filter(r=>r.team===team.id);
    const section=element('section','team'), head=element('div','team-head');
    head.append(element('h2','',team.name),element('span','team-count',`Twitch: ${rows.filter(r=>r.status==='confirmed').length}/${rows.length}`));
    const list=element('div','team-list');
    for(const row of rows) {
      const card=playerCard(row), draft=drafts.get(row.faceitId);
      if(draft?.open) { card.querySelector('details').open=true; [...card.querySelectorAll('.manual-form input')].forEach((input,i)=>input.value=draft.values[i] || ''); }
      list.append(card);
    }
    section.append(head,list); fragment.append(section);
  }
  $('#results').replaceChildren(fragment);
  for(const [id,draft] of drafts) if(draft.open && draft.focus>=0) {
    const card=[...document.querySelectorAll('.player')].find(n=>n.dataset.id===id);
    card?.querySelectorAll('.manual-form input')[draft.focus]?.focus();
  }
}

$('#match-url').addEventListener('input',()=>{ inputFromTab=false; });
$('#current-tab').addEventListener('click',async()=>{ if(!await currentTab()) $('#notice').textContent='В текущей вкладке нет комнаты CS2 FACEIT'; });
$('#search-form').addEventListener('submit',event=>{
  event.preventDefault(); $('#copy-fallback').hidden=true;
  const url=$('#match-url').value.trim();
  if(!matchIdFromUrl(url)) { $('#notice').textContent='Нужна HTTPS-ссылка на комнату CS2 на faceit.com'; return; }
  command({type:'START',request:{url,tabId:inputFromTab?activeTabId:undefined,followTab:inputFromTab,force:$('#force').checked}});
});
$('#cancel').addEventListener('click',()=>command({type:'CANCEL'}));
$('#retry').addEventListener('click',()=>command({type:'RETRY_FAILED'}));
$('#copy').addEventListener('click',async()=>{
  if(!actionable()) return;
  const text=currentCopy();
  try {
    await navigator.clipboard.writeText(text); $('#notice').textContent=`Скопировано: ${text}`;
    const button=$('#copy'), label=button.textContent; button.textContent='Скопировано ✓'; copiedFlash=true;
    setTimeout(()=>{ copiedFlash=false; if(button.textContent==='Скопировано ✓') button.textContent=label; },1600);
  }
  catch { const box=$('#copy-fallback');box.hidden=false;box.value=text;box.focus();box.select();$('#notice').textContent='Буфер обмена недоступен. Нажмите Ctrl+C для выделенной строки.'; }
});

$('#streamer').addEventListener('change',event=>{ const row=state.results.find(r=>r.faceitId===event.target.value); setStreamer(row||null); });
$('#settings-toggle').addEventListener('click',async()=>{ const panel=$('#settings'); panel.hidden=!panel.hidden; $('#settings-toggle').setAttribute('aria-expanded',String(!panel.hidden)); if(!panel.hidden) await refreshTwitch(); });
for (const [id,key] of [['#team-prefix','teamPrefix'],['#enemy-prefix','enemyPrefix']]) $(id).addEventListener('input',event=>{ format={...format,[key]:event.target.value.slice(0,20)}; saveFormat(); renderTools(currentCopy()); });
async function refreshTwitch() {
  const status = await command({type:'TWITCH_STATUS'}); if (!status) return;
  $('#client-id').value = status.clientId; $('#redirect-uri').value = status.redirectUri || 'Браузер не поддерживает identity API';
  $('#twitch-state').textContent = status.connected ? `Подключено${status.login ? ' как '+status.login : ''}. Каналы проверяются автоматически.` : 'Не подключено: каналы не проверяются, фолловеры не показываются.';
  $('#twitch-state').classList.toggle('ok', status.connected);
  $('#twitch-connect').hidden = status.connected; $('#twitch-disconnect').hidden = !status.connected;
}
$('#twitch-connect').addEventListener('click',async()=>{ $('#twitch-connect').disabled=true; $('#twitch-state').textContent='Откроется окно входа Twitch…'; await command({type:'TWITCH_CONNECT',clientId:$('#client-id').value}); $('#twitch-connect').disabled=false; await refreshTwitch(); });
$('#twitch-disconnect').addEventListener('click',async()=>{ await command({type:'TWITCH_DISCONNECT'}); await refreshTwitch(); });
$('#copy-redirect').addEventListener('click',async()=>{ try { await navigator.clipboard.writeText($('#redirect-uri').value); $('#copy-redirect').textContent='✓'; setTimeout(()=>$('#copy-redirect').textContent='Копировать',1200);} catch { $('#redirect-uri').select(); } });

await loadFormat();
$('#team-prefix').value = format.teamPrefix ?? 'w/'; $('#enemy-prefix').value = format.enemyPrefix ?? 'vs/';
const port=ext.runtime.connect({name:'popup'});
port.onMessage.addListener(message=>{if(message.type==='STATE') render(message.state);});
port.onDisconnect.addListener(()=>{$('#notice').textContent='Связь с расширением прервана. Закройте и откройте окно снова.';});
await currentTab();
const answer=await command({type:'GET_STATE'});
if(answer?.state) {render(answer.state);if(!$('#match-url').value && answer.state.url) $('#match-url').value=answer.state.url;}
