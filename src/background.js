import { ext } from './platform/api.js';
import { Cache } from './core/cache.js';
import { SearchController } from './core/search.js';
import { Transport } from './platform/transport.js';
import { issue, SourceError } from './core/errors.js';
import { TwitchApi, authorizeUrl, tokenFromRedirect } from './core/twitchApi.js';

const cache = new Cache(ext.storage.local);
const transport = new Transport(ext);
const ports = new Set();
const getAuth = async () => (await ext.storage.local.get('twitchAuth')).twitchAuth || null;
const twitchApi = new TwitchApi({ getAuth, onUnauthorized: async () => {
  const auth = await getAuth(); if (auth) await ext.storage.local.set({ twitchAuth: { clientId: auth.clientId } });
} });
// Keep the Client ID even if sign-in fails or is cancelled; a different ID drops the old token.
async function saveClientId(clientId) {
  const auth = await getAuth();
  if (auth?.clientId === clientId) return;
  await ext.storage.local.set({ twitchAuth: { clientId } });
}
let persistence = Promise.resolve();
const engine = new SearchController({ cache, twitch: (logins, signal) => twitchApi.lookup(logins, signal), bindFaceit: request => transport.bindFaceit(request),
  steam: (id,signal) => transport.steam(id,signal), emit: state => {
    for (const port of ports) { try { port.postMessage({type:'STATE',state}); } catch { ports.delete(port); } }
    persistence = persistence.catch(() => {}).then(() => ext.storage.session?.set({lastSearch:state}));
  }
});
const restored = Promise.resolve(ext.storage.session?.get('lastSearch')).then(value => {
  const lastSearch = value?.lastSearch;
  if (lastSearch) engine.state = { ...lastSearch, phase:['loading','searching'].includes(lastSearch.phase) ? 'interrupted' : lastSearch.phase };
}).catch(() => {});

ext.runtime.onConnect.addListener(port => {
  if (port.name !== 'popup') return;
  ports.add(port); port.onDisconnect.addListener(() => ports.delete(port));
  restored.then(() => { try { port.postMessage({type:'STATE', state:engine.state}); } catch { ports.delete(port); } });
});

async function handle(message) {
  await restored;
  try {
    if (message.type === 'GET_STATE') {
      if (engine.state.followTab && Number.isInteger(engine.state.tabId)) {
        let current; try { current = await ext.tabs.get(engine.state.tabId); } catch { /* closed */ }
        engine.navigate(engine.state.tabId, current?.url || '');
      }
      return { state:engine.state };
    }
    if (message.type === 'START') await engine.start(message.request);
    else if (message.type === 'CANCEL') engine.cancel();
    else if (message.type === 'RETRY_FAILED') await engine.retryFailed();
    else if (message.type === 'TWITCH_STATUS') {
      const auth = await getAuth();
      return { clientId: auth?.clientId || '', connected: !!auth?.token, login: auth?.login || '', redirectUri: ext.identity?.getRedirectURL?.() || '' };
    }
    else if (message.type === 'TWITCH_CONNECT') {
      const clientId = String(message.clientId || '').trim();
      if (!/^[a-z0-9]{20,40}$/i.test(clientId)) throw new SourceError('INPUT', 'Вставьте Client ID приложения Twitch (латиница и цифры)');
      await saveClientId(clientId);
      if (!ext.identity?.launchWebAuthFlow) throw new SourceError('INPUT', 'Браузер не поддерживает вход через окно авторизации');
      const state = crypto.randomUUID();
      const redirect = await ext.identity.launchWebAuthFlow({ url: authorizeUrl(clientId, ext.identity.getRedirectURL(), state), interactive: true });
      const token = tokenFromRedirect(redirect, state);
      const check = await fetch('https://id.twitch.tv/oauth2/validate', { headers: { Authorization: `OAuth ${token}` }, credentials: 'omit' });
      if (!check.ok) throw new SourceError('TWITCH_AUTH', 'Twitch не подтвердил токен');
      const info = await check.json();
      if (info.client_id !== clientId) throw new SourceError('TWITCH_AUTH', 'Токен выдан другому приложению');
      await ext.storage.local.set({ twitchAuth: { clientId, token, login: info.login || '' } });
      twitchApi.memo.clear(); engine.enrich().catch(() => {});
    }
    else if (message.type === 'TWITCH_SET_CLIENT') {
      const clientId = String(message.clientId || '').trim();
      if (/^[a-z0-9]{20,40}$/i.test(clientId)) await saveClientId(clientId);
    }
    else if (message.type === 'TWITCH_DISCONNECT') {
      const auth = await getAuth(); await ext.storage.local.set({ twitchAuth: { clientId: auth?.clientId || '' } });
      twitchApi.memo.clear(); engine.state = { ...engine.state, channels: {} }; engine.publish();
    }
    else if (message.type === 'TWITCH_REFRESH') { twitchApi.memo.clear(); await engine.enrich(); }
    else if (message.type === 'SAVE_MANUAL') await engine.setManual(message.id,message.login,message.source,message.sourceUrl);
    else if (message.type === 'DELETE_MANUAL') await engine.deleteManual(message.id);
    else if (message.type === 'EXCLUDE') await engine.exclude(message.id,message.value);
    else return {error:{message:'Неизвестная команда'}};
    return { ok:true };
  } catch (error) { return {error:issue('Расширение',error)}; }
}

// Register synchronously: the event page / service worker can restart on any of these events.
// sendResponse + `return true` is the form that works in both Chrome and Firefox.
ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== ext.runtime.id) return;
  if (message.type === 'NAVIGATED') {
    if (sender.tab) restored.then(() => engine.navigate(sender.tab.id, message.url));
    sendResponse(true); return;
  }
  // Only extension pages may start searches or modify saved bindings.
  if (sender.tab || !sender.url?.startsWith(ext.runtime.getURL(''))) return;
  handle(message).then(sendResponse);
  return true;
});
ext.tabs.onUpdated.addListener((id, change) => { if (change.url) restored.then(() => engine.navigate(id,change.url)); });
ext.tabs.onRemoved.addListener(id => { restored.then(() => engine.navigate(id,'')); });
