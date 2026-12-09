import { canRetryPlayer } from './core/errors.js';
import { ext } from './platform/api.js';
import { matchIdFromUrl } from './core/match.js';
import { twitchUrl, safeSourceUrl, copyText, safeAvatar } from './core/twitch.js';

import { preferredLanguage, translator } from './ui/i18n.js';
import { checkForUpdate, needsUpdateCheck } from './ui/update.js';

const $ = selector => document.querySelector(selector);
let state = { phase:'idle', results:[], teams:[], excluded:[] };
let activeTabId, inputFromTab = false;
let shownMatch, lastSignature, copiedFlash = false;
const store = ext.storage.local;
let availableUpdate = null;
let format = { teamPrefix:'w/', enemyPrefix:'vs/' };
let selectedStreamer = null;
async function loadFormat() {
  const prefs = await store.get(['copyFormat', 'selectedStreamer']);
  format = { ...format, ...prefs.copyFormat };
  // Read older installations in place until the user first changes the selection.
  selectedStreamer = Object.hasOwn(prefs, 'selectedStreamer') ? prefs.selectedStreamer
    : format.streamerId ? { id:format.streamerId, label:format.streamerLogin && '@'+format.streamerLogin } : null;
}
function saveFormat() { return store.set({ copyFormat:format }); }
let selectionRevision = 0;
async function setStreamer(row) {
  const previous = selectedStreamer;
  const next = row ? { id:row.faceitId, label:row.twitchLogin ? '@'+row.twitchLogin : row.realNick || row.lobbyNick } : null;
  if (next?.id === previous?.id) return;
  const revision = ++selectionRevision;
  selectedStreamer = next;
  const saved = store.set({ selectedStreamer:next });
  render(state);
  try { await saved; }
  catch {
    if (revision !== selectionRevision) return;
    selectedStreamer = previous;
    render(state);
    $('#notice').textContent = t('Could not save the streamer. Please try again.');
  }
}
const labels = { pending:'Searching…', confirmed:'Confirmed', review:'Needs review', 'not-found':'No Twitch', error:'Error' };
let language, t, diagnostic;
function applyLanguage(choice) {
  language = preferredLanguage(choice, ext.i18n?.getUILanguage() || navigator.language);
  ({ t, diagnostic } = translator(language));
  document.documentElement.lang = language;
  $('#language').value = ['uk','ru','en'].includes(choice) ? choice : 'auto';
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
  for (const node of document.querySelectorAll('[data-label]')) {
    node.setAttribute('aria-label', t(node.dataset.label));
    node.title = t(node.dataset.label);
  }
  for (const node of document.querySelectorAll('[data-title]')) node.title = t(node.dataset.title);
  for (const node of document.querySelectorAll('[data-placeholder]')) node.placeholder = t(node.dataset.placeholder);
  lastSignature = null;
}
const actionable = () => !['stale','loading'].includes(state.phase);

function element(tag, className, value) {
  const node = document.createElement(tag); if (className) node.className = className;
  if (value != null) node.textContent = value; return node;
}
function link(label,url) {
  const node = element('a','',label); node.href = safeSourceUrl(url) || '#'; node.target='_blank'; node.rel='noopener noreferrer'; return node;
}
async function command(message, notice = $('#notice')) {
  try {
    const answer = await ext.runtime.sendMessage(message);
    if (answer?.error) throw new Error(answer.error.message);
    return answer;
  } catch (error) { notice.textContent = diagnostic(error.message) || t('Connection lost. Reopen the extension.'); }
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

function evidenceLabel(e) {
  const detail = e.strength === 'manual' ? e.detail : diagnostic(e.detail);
  return [diagnostic(e.source), detail].filter(Boolean).join(' · ');
}
const ICONS = {
  person: 'M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 1.5c-2.7 0-5 1.4-5 3.2V14h10v-1.3c0-1.8-2.3-3.2-5-3.2Z',
  eye: 'M8 3.5C4.6 3.5 2 6.3 1.2 8c.8 1.7 3.4 4.5 6.8 4.5s6-2.8 6.8-4.5C14 6.3 11.4 3.5 8 3.5Zm0 7.2A2.7 2.7 0 1 1 8 5.3a2.7 2.7 0 0 1 0 5.4Z'
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 16 16'); svg.setAttribute('aria-hidden','true'); svg.classList.add('icon');
  path.setAttribute('d', ICONS[name]); svg.append(path); return svg;
}
function compact(value) { return new Intl.NumberFormat('en', { notation:'compact', maximumFractionDigits:1 }).format(value); }
function channelChip(login, row) {
  const info = state.channels?.[login];
  const wrap = element('div','channel');
  const chip = link('', twitchUrl(login));
  chip.className = 'twitch';
  chip.append(element('span','login','@' + login));
  wrap.append(chip);
  const parts = (row.evidence || []).filter(e => e.login === login).map(evidenceLabel);
  if (info?.exists) {
    const stats = element('span','stats');
    if (info.followers != null) {
      const followers = element('span','followers'); followers.append(icon('person'), document.createTextNode(compact(info.followers)));
      stats.append(followers);
      parts.push(t('Followers: {0}', info.followers.toLocaleString(language)));
    }
    if (info.live) {
      chip.classList.add('is-live');
      const live = element('span','live-badge'); live.append(element('span','dot'), document.createTextNode('LIVE'));
      if (info.viewers != null) { live.append(icon('eye'), document.createTextNode(compact(info.viewers))); }
      stats.append(live);
      parts.push(t('Live'), info.game);
    }
    if (info.viewers != null) parts.push(t('Viewers: {0}', info.viewers.toLocaleString(language)));
    parts.push(info.displayName, info.type);
    if (stats.childElementCount) wrap.append(stats);
  }
  if (info?.exists === false) {
    chip.classList.add('missing');
    const stats = element('span','stats'); stats.append(element('span','gone',t('No channel'))); wrap.append(stats);
    parts.push(t('Channel unavailable on Twitch. Excluded from copy.'));
  }
  chip.title = parts.filter(Boolean).join('\n') || t('Open channel');
  return wrap;
}

function playerCard(row) {
  const excluded = state.excluded.includes(row.faceitId);
  const isStreamer = selectedStreamer?.id === row.faceitId;
  const missing = !!row.twitchLogin && state.channels?.[row.twitchLogin]?.exists === false;
  const card = element('article',`player is-${row.status}${excluded && row.status==='confirmed' ? ' is-excluded' : ''}${isStreamer ? ' is-streamer' : ''}`); card.dataset.id = row.faceitId;
  const copyLabel = element('label','check select-copy'); copyLabel.title = t('Include in copy');
  const checkbox = element('input'); checkbox.type='checkbox'; checkbox.checked=row.status==='confirmed' && !excluded && !missing && !isStreamer; checkbox.disabled=row.status!=='confirmed' || !actionable() || isStreamer || missing;
  checkbox.setAttribute('aria-label',t('Copy channel for {0}', row.lobbyNick));
  checkbox.addEventListener('change',()=>{ command({type:'EXCLUDE',id:row.faceitId,value:!checkbox.checked}); });
  copyLabel.append(checkbox);
  const nick = element('div','player-nick',row.lobbyNick); nick.title = row.lobbyNick;
  const sub = row.realNick && row.realNick !== row.lobbyNick ? `FACEIT: ${row.realNick}` : row.gameNick && row.gameNick !== row.lobbyNick ? t('In game: {0}', row.gameNick) : '';
  card.append(copyLabel, avatar(row), nick);
  if (sub) { const subLine = element('div','player-sub',sub); subLine.title = sub; card.append(subLine); }
  const steamOnly = !row.twitchLogin && row.status === 'error' && row.issues?.length === 1 && row.issues[0].source === 'Steam';
  if (row.twitchLogin) {
    const channel = channelChip(row.twitchLogin,row), pill = channel.querySelector('.twitch'), stats = channel.querySelector('.stats');
    pill.setAttribute('aria-label', t(labels[row.status]) + ' · @' + row.twitchLogin);
    card.append(pill); if (stats) card.append(stats);
  }
  else {
    const steamLabels = {STEAM_PRIVATE:'Private Steam profile', STEAM_PARTIAL:'Partially checked'};
    const label = steamOnly ? steamLabels[row.issues[0].code] || 'Steam unavailable' : labels[row.status];
    card.append(element('span',`badge ${steamOnly ? 'review' : row.status}`,t(label || row.status)));
  }
  const star = element('button',`star${isStreamer ? ' on' : ''}`, isStreamer ? '★' : '☆'); star.type='button';
  star.title = isStreamer ? t('Selected streamer') : t('Select streamer');
  star.setAttribute('aria-label', star.title);
  star.setAttribute('aria-pressed', String(isStreamer));
  star.addEventListener('click',()=>setStreamer(row));
  const toggle = element('button','toggle-more'); toggle.type='button';
  toggle.title = t('Details'); toggle.setAttribute('aria-label', t('Details')); toggle.setAttribute('aria-expanded','false');
  card.append(star, toggle);

  const meta = element('div','meta');
  const more = element('details','more');
  more.append(element('summary','',t('Details')));
  toggle.addEventListener('click',()=>{ more.open = !more.open; });
  more.addEventListener('toggle',()=>{ toggle.setAttribute('aria-expanded', String(more.open)); card.classList.toggle('is-open', more.open); });
  meta.append(more);
  const links = element('div','links');
  if (row.faceitUrl) links.append(link('FACEIT',row.faceitUrl));
  if (row.steamId) links.append(link('Steam',`https://steamcommunity.com/profiles/${row.steamId}/`));
  if (!row.twitchLogin && row.status !== 'pending') links.append(link(t('Search Twitch'),`https://www.twitch.tv/search?term=${encodeURIComponent(row.realNick || row.lobbyNick)}`));
  more.append(links);
  for (const e of row.evidence || []) {
    const proof = element('p','evidence');
    if (e.url) proof.append(link(evidenceLabel(e), e.url));
    else proof.textContent = evidenceLabel(e);
    more.append(proof);
  }
  if (row.checkedAt && Number.isFinite(Date.parse(row.checkedAt))) {
    more.append(element('p','muted',t('Checked: {0}', new Date(row.checkedAt).toLocaleString(language))));
  }
  const candidates = [...new Set((row.evidence || []).map(e=>e.login))];
  for(const login of candidates) {
    if(row.status !== 'review') break;
    const line = element('div','candidate'); line.append(channelChip(login,row));
    const choose = element('button','',t('Select channel')); choose.type='button';
    choose.addEventListener('click',()=> { more.open=true; details.open=true; loginInput.value=login; sourceInput.value=t('Manual link check'); loginInput.focus(); });
    line.append(choose); meta.append(line);
  }
  if (missing) more.append(element('p','hint',t('Channel unavailable on Twitch. Excluded from copy.')));
  for(const hint of row.hints || []) more.append(element('p','hint',diagnostic(hint)));
  if(row.note) more.append(element('p','hint',diagnostic(row.note)));
  for(const error of row.issues || []) {
    const retry = error.retryAt ? ' · ' + t('Retry after {0}', new Date(error.retryAt).toLocaleTimeString(language)) : '';
    (steamOnly ? more : meta).append(element('p', steamOnly ? 'hint' : 'issue',`${diagnostic(error.source)}: ${diagnostic(error.message)}${retry}`));
  }
  const small = (row.notes || []).map(diagnostic);
  if (row.cached) small.push(t('Cached'));
  if (small.length && row.status !== 'pending') more.append(element('p','muted',small.join(' · ')));
  card.append(meta);

  const details = element('details','edit'); details.append(element('summary','',row.twitchLogin ? t('Edit channel') : t('Add manually')));
  const form = element('form','manual-form');
  const loginInput = element('input'); loginInput.type='text'; loginInput.required=true; loginInput.maxLength=150; loginInput.value=row.twitchLogin || ''; loginInput.placeholder='@login';
  const sourceInput=element('input'); sourceInput.type='text'; sourceInput.required=true; sourceInput.maxLength=200; sourceInput.placeholder=t('Verification source'); sourceInput.value=row.manual?.source || '';
  const urlInput=element('input'); urlInput.type='url'; urlInput.placeholder=t('Source URL (optional)'); urlInput.value=row.manual?.sourceUrl || '';
  for(const [title,input] of [['Twitch',loginInput],[t('Verification source'),sourceInput],[t('Source URL (optional)'),urlInput]]) {
    const label=element('label','',title); label.append(input); form.append(label);
  }
  const actions=element('div','manual-actions');
  const save=element('button','primary',t('Save')); save.type='submit'; actions.append(save);
  if(row.manual) {
    const remove=element('button','danger',t('Remove link')); remove.type='button';
    remove.addEventListener('click',async()=>{ remove.disabled=true; await command({type:'DELETE_MANUAL',id:row.faceitId}); remove.disabled=false; }); actions.append(remove);
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault(); save.disabled=true;
    await command({type:'SAVE_MANUAL',id:row.faceitId,login:loginInput.value,source:sourceInput.value,sourceUrl:urlInput.value}); save.disabled=false;
  });
  actions.prepend(element('p','ids',`FACEIT ID: ${row.faceitId}${row.steamId ? ' · SteamID: '+row.steamId : ''}`));
  form.append(actions); details.append(form);
  more.append(details); return card;
}

function currentCopy() { return copyText(state.results, state.excluded, state.channels || {}, {...format, streamerId:selectedStreamer?.id}); }
function renderTools(text) {
  const has = state.results.length > 0;
  $('#tools').hidden = !has;
  if (!has) return;
  const select = $('#streamer');
  const current = selectedStreamer?.id || '';
  const options = [new Option(t('Plain list'),'')];
  if (current && !state.results.some(row => row.faceitId === current)) {
    const absent = new Option(t('{0} · outside this lobby', selectedStreamer.label || current), current);
    absent.disabled = true;
    options.push(absent);
  }
  for (const team of state.teams || []) {
    const group = document.createElement('optgroup'); group.label = team.name;
    for (const r of state.results.filter(x => x.team === team.id)) group.append(new Option(`${r.lobbyNick}${r.twitchLogin ? ' · @'+r.twitchLogin : ''}`, r.faceitId));
    options.push(group);
  }
  select.replaceChildren(...options); select.value = current;
  $('#copy-preview').textContent = text || t('Nothing selected');
  $('#copy-preview').classList.toggle('empty-preview', !text);
}

function render(next) {
  // Keep open editors and typed corrections while other players finish loading.
  const drafts=new Map([...document.querySelectorAll('.player')].map(card=>[card.dataset.id,{
    more:card.querySelector('.more')?.open,
    open:card.querySelector('.edit')?.open,
    values:[...card.querySelectorAll('.manual-form input')].map(n=>n.value),
    focus:[...card.querySelectorAll('.manual-form input')].indexOf(document.activeElement)
  }]));
  state=next;
  if(shownMatch!==state.matchId) { drafts.clear(); shownMatch=state.matchId; }
  const text=currentCopy();
  const confirmed=state.results.filter(r=>r.status==='confirmed').length, failed=state.results.filter(canRetryPlayer).length;
  const copyCount=(text.match(/@/g)||[]).length;
  renderTools(text);
  $('#found-count').textContent=t('Found: {0}/{1}',confirmed,state.results.length);
  const phases = {
    idle:'', loading:t('Loading roster…'), searching:t('Checked {0}/{1}',state.completed,state.total),
    done:state.twitchError ? 'Twitch: ' + diagnostic(state.twitchError) : t('Selected: {0}',copyCount),
    cancelled:t('Search stopped. Partial results are available.'), stale:t('The lobby changed. Run a new search.'),
    interrupted:t('Search interrupted. Try again.'), error:t('Could not load the roster')
  };
  const chips = { idle:t('Ready'), loading:t('Loading…'), searching:state.completed+'/'+state.total,
    done:t('Ready'), cancelled:t('Stopped'), stale:t('Match changed'), interrupted:t('Interrupted'), error:t('Error') };
  $('#progress').textContent=phases[state.phase] ?? state.phase;
  $('#phase').textContent=chips[state.phase] || state.phase; $('#phase').dataset.phase=state.phase;
  const pct=state.phase==='loading'?8:state.total?Math.round(100*state.completed/state.total):0;
  $('#progress-bar').style.width=(['loading','searching'].includes(state.phase)||state.phase==='done'&&state.total?pct:0)+'%';
  const busy=['loading','searching'].includes(state.phase);
  $('#cancel').hidden=!busy; $('#start').disabled=busy;
  $('#retry').hidden=busy || !failed || state.phase==='stale'; $('#retry').textContent=t('Retry errors ({0})',failed);
  $('#allow-steam').hidden=!state.results.some(row=>row.issues?.some(issue=>issue.code==='STEAM_PERMISSION'));
  $('#copy').disabled=!text || !actionable();
  $('#copy').textContent=copyCount ? t('Copy {0}',copyCount) : t('Copy');
  $('#empty').hidden=state.results.length>0 || state.phase==='loading';
  if(state.errors?.length) $('#notice').textContent=state.errors.map(e=>diagnostic(e.message)).join(' · ');
  else if(!copiedFlash) $('#notice').textContent='';
  $('#tools').parentElement.hidden = !state.results.length && !busy && !state.errors?.length;
  const signature=JSON.stringify([state.results,state.excluded,state.phase==='stale',state.channels,selectedStreamer?.id]);
  if(signature===lastSignature) return; lastSignature=signature;
  const fragment=document.createDocumentFragment();
  for(const team of state.teams || []) {
    const rows=state.results.filter(r=>r.team===team.id);
    const section=element('section','team'), head=element('div','team-head');
    head.append(element('h2','',team.name),element('span','team-count',`Twitch: ${rows.filter(r=>r.status==='confirmed').length}/${rows.length}`));
    const list=element('div','team-list');
    for(const row of rows) {
      const card=playerCard(row), draft=drafts.get(row.faceitId);
      if(draft?.more) card.querySelector('.more').open=true;
      if(draft?.open) { card.querySelector('.edit').open=true; [...card.querySelectorAll('.manual-form input')].forEach((input,i)=>input.value=draft.values[i] || ''); }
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
$('#current-tab').addEventListener('click',async()=>{ if(!await currentTab()) $('#notice').textContent=t('No FACEIT CS2 lobby in this tab'); });
$('#search-form').addEventListener('submit',event=>{
  event.preventDefault(); $('#copy-fallback').hidden=true;
  const url=$('#match-url').value.trim();
  if(!matchIdFromUrl(url)) { $('#notice').textContent=t('Enter an HTTPS link to a FACEIT CS2 lobby'); return; }
  command({type:'START',request:{url,tabId:inputFromTab?activeTabId:undefined,followTab:inputFromTab,force:$('#force').checked}});
});
$('#cancel').addEventListener('click',()=>command({type:'CANCEL'}));
$('#allow-steam').addEventListener('click', async () => {
  try {
    if (await ext.permissions.request({origins:['https://steamcommunity.com/*']})) {
      if (!['loading','searching','stale'].includes(state.phase)) await command({type:'RETRY_FAILED'});
    } else $('#notice').textContent=t('Enable Steam access in the extension permissions.');
  } catch { $('#notice').textContent=t('Enable Steam access in the extension permissions.'); }
});
$('#retry').addEventListener('click',()=>command({type:'RETRY_FAILED'}));
$('#copy').addEventListener('click',async()=>{
  if(!actionable()) return;
  const text=currentCopy();
  try {
    await navigator.clipboard.writeText(text); $('#notice').textContent='';
    const button=$('#copy'); button.textContent=t('Copied ✓'); copiedFlash=true;
    setTimeout(()=>{ copiedFlash=false; if(button.textContent===t('Copied ✓')) render(state); },1600);
  }
  catch { const box=$('#copy-fallback');box.hidden=false;box.value=text;box.focus();box.select();$('#notice').textContent=t('Press Ctrl+C to copy the selected text.'); }
});

$('#streamer').addEventListener('change',event=>{ const row=state.results.find(r=>r.faceitId===event.target.value); setStreamer(row||null); });
let twitchStatus;
let settingsRequest = 0;
function showSettings(open) {
  $('#settings').hidden = !open;
  $('#match-screen').hidden = open;
  (open ? $('#settings-back') : $('#settings-toggle')).focus({preventScroll:true});
  if (open) refreshTwitch();
}
$('#settings-toggle').addEventListener('click', () => showSettings(true));
$('#settings-back').addEventListener('click', () => showSettings(false));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('#settings').hidden && !event.defaultPrevented) {
    event.preventDefault();
    showSettings(false);
  }
});
for (const button of document.querySelectorAll('.help')) {
  button.addEventListener('click', () => {
    const note = document.getElementById(button.getAttribute('aria-controls'));
    note.hidden = !note.hidden;
    button.setAttribute('aria-expanded', String(!note.hidden));
  });
}
function renderExample() {
  $('#format-example').textContent = [format.teamPrefix, '@teammate', format.enemyPrefix, '@opponent'].filter(Boolean).join(' ');
}
for (const [id,key] of [['#team-prefix','teamPrefix'],['#enemy-prefix','enemyPrefix']]) {
  $(id).addEventListener('input', event => {
    format = {...format,[key]:event.target.value.slice(0,20)};
    saveFormat(); renderExample(); render(state);
  });
}
function renderTwitch() {
  const status = twitchStatus;
  $('#twitch-state').textContent = !status ? t('Loading…') : status.connected
    ? (status.login ? t('Connected as {0}',status.login) : t('Connected')) : t('Not connected');
  $('#twitch-state').classList.toggle('ok', !!status?.connected);
  $('#twitch-disconnect').hidden = !status?.connected;
  $('#connection-setup').hidden = !!status?.connected;
  $('#redirect-uri').value = status?.redirectUri || t('Sign-in unavailable in this browser');
}
async function refreshTwitch() {
  const request = ++settingsRequest;
  const status = await command({type:'TWITCH_STATUS'}, $('#settings-notice'));
  if (request !== settingsRequest || !status) return;
  if (twitchStatus === undefined && !$('#client-id').value) $('#client-id').value = status.clientId || '';
  twitchStatus = status;
  renderTwitch();
}
$('#client-id').addEventListener('change', () => { command({type:'TWITCH_SET_CLIENT',clientId:$('#client-id').value}, $('#settings-notice')); });
$('#twitch-connect').addEventListener('click', async () => {
  const button = $('#twitch-connect');
  button.disabled = true;
  $('#settings-notice').textContent = '';
  $('#twitch-state').textContent = t('Opening Twitch…');
  await command({type:'TWITCH_CONNECT',clientId:$('#client-id').value}, $('#settings-notice'));
  button.disabled = false;
  await refreshTwitch();
});
$('#twitch-disconnect').addEventListener('click', async () => {
  $('#settings-notice').textContent = '';
  await command({type:'TWITCH_DISCONNECT'}, $('#settings-notice'));
  await refreshTwitch();
});
$('#copy-redirect').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#redirect-uri').value);
    $('#copy-redirect').textContent = '✓';
    setTimeout(() => $('#copy-redirect').textContent = t('Copy'),1200);
  } catch { $('#redirect-uri').select(); }
});
$('#language').addEventListener('change', async event => {
  const choice = event.target.value;
  applyLanguage(choice);
  $('#settings-notice').textContent = '';
  renderTwitch(); render(state); renderUpdate();
  await store?.set({uiLanguage:choice});
});

await loadFormat();
const preferences = await store?.get('uiLanguage');
applyLanguage(preferences?.uiLanguage);
$('#team-prefix').value = format.teamPrefix ?? 'w/';
$('#enemy-prefix').value = format.enemyPrefix ?? 'vs/';
renderExample(); renderTwitch(); render(state);
ext.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local' || !changes.selectedStreamer) return;
  selectedStreamer = changes.selectedStreamer.newValue ?? null;
  render(state);
});
const port=ext.runtime.connect({name:'popup'});
port.onMessage.addListener(message=>{if(message.type==='STATE') render(message.state);});
port.onDisconnect.addListener(()=>{$('#notice').textContent=t('Connection lost. Reopen the extension.');});
function renderUpdate() {
  const banner = $('#update'); banner.hidden = !availableUpdate; if (!availableUpdate) return;
  banner.href = availableUpdate.url; banner.textContent = '';
  banner.append(element('span','update-dot'), element('span','update-text',t('Version {0} is available', availableUpdate.version)), element('span','update-action',t('Download')));
}
const manifest = ext.runtime.getManifest?.();
if (needsUpdateCheck(manifest)) checkForUpdate({ current: manifest.version, storage: store }).then(update => { availableUpdate = update; renderUpdate(); });
await currentTab();
const answer=await command({type:'GET_STATE'});
if(answer?.state) {render(answer.state);if(!$('#match-url').value && answer.state.url) $('#match-url').value=answer.state.url;}
