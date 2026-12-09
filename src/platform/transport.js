import { SourceError, httpError, retryTime, checkAbort, abortError } from '../core/errors.js';
import { parseSteamProfile, parseSteamXml } from '../core/profiles.js';
import { isSteamId } from '../core/match.js';

const RETRYABLE = new Set(['HTTP_429', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504', 'TIMEOUT', 'NETWORK', 'TAB_UNAVAILABLE', 'BAD_JSON']);
const MAX_WAIT_MS = 15000;

export class Transport {
  constructor(api, fetcher = globalThis.fetch?.bind(globalThis), clock = () => Date.now(), timeoutMs = 12000,
    { retries = 2, backoffMs = 1200, sleep } = {}) {
    this.api = api; this.fetcher = fetcher; this.clock = clock; this.timeoutMs = timeoutMs;
    this.retries = retries; this.backoffMs = backoffMs; this.cooldown = new Map(); this.seq = 0;
    this.sleepImpl = sleep || ((ms, signal) => new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
    }));
  }
  // A short shared pause after 429 so parallel workers wait together instead of all failing.
  async waitCooldown(source, signal) {
    const until = this.cooldown.get(source) || 0, wait = until - this.clock();
    if (wait <= 0) return;
    if (wait > MAX_WAIT_MS) throw httpError(429, until, source);
    await this.sleepImpl(wait, signal);
  }
  error(source, data) {
    if (data.status === 429) {
      const until = retryTime(data.retryAfter, this.clock(), 5000); this.cooldown.set(source, until);
      return httpError(429, until, source);
    }
    return data.status ? httpError(data.status, undefined, source) : new SourceError(data.code || 'NETWORK', data.message || 'Источник недоступен');
  }
  async withRetry(source, signal, once) {
    for (let attempt = 0; ; attempt++) {
      await this.waitCooldown(source, signal); checkAbort(signal);
      try { return await once(attempt); }
      catch (error) {
        checkAbort(signal);
        if (!(error instanceof SourceError) || !RETRYABLE.has(error.code) || attempt >= this.retries) throw error;
        if (error.code !== 'HTTP_429') await this.sleepImpl(this.backoffMs * (attempt + 1), signal);
      }
    }
  }
  async bindFaceit({ url, tabId, signal }) {
    checkAbort(signal);
    let tab;
    if (Number.isInteger(tabId)) {
      try { const preferred = await this.api.tabs.get(tabId); if (preferred.url?.startsWith('https://www.faceit.com/')) tab = preferred; } catch { /* tab closed */ }
    }
    if (!tab) {
      const tabs = await this.api.tabs.query({ url:'https://www.faceit.com/*' });
      tab = tabs.find(t => t.url?.split('?')[0] === url) || tabs.find(t => t.active) || tabs.find(t => t.status === 'complete') || tabs[0];
    }
    let created = false;
    if (!tab) { tab = await this.api.tabs.create({ url, active:false }); created = true; }
    checkAbort(signal);
    const deadline = this.clock() + (created ? 25000 : 8000);
    let ready = false, lastInject = 0;
    do {
      try { ready = (await this.api.tabs.sendMessage(tab.id, {type:'PING'}))?.ready === true; } catch { /* no receiver yet */ }
      if (ready) break;
      // After an extension reload old tabs have no content script: inject it (retry every ~1.5 s while loading).
      if (this.clock() - lastInject > 1500) {
        lastInject = this.clock();
        try { await this.api.scripting.executeScript({ target:{tabId:tab.id}, files:['content.js'] }); } catch { /* still loading */ }
      }
      checkAbort(signal);
      await new Promise(resolve => setTimeout(resolve, 200));
    } while (this.clock() < deadline);
    if (!ready) throw new SourceError('TAB_UNAVAILABLE', 'Не удалось подключиться к вкладке FACEIT. Обновите страницу матча (F5) и повторите поиск');
    return { tabId:tab.id, fetch: (path, childSignal) => this.faceit(tab.id, path, childSignal) };
  }
  faceit(tabId, path, signal) { return this.withRetry('FACEIT', signal, () => this.faceitOnce(tabId, path, signal)); }
  async faceitOnce(tabId, path, signal) {
    checkAbort(signal);
    const requestId = `${this.clock()}-${++this.seq}`;
    const onAbort = () => { try { this.api.tabs.sendMessage(tabId, { type:'CANCEL_FETCH', requestId })?.catch?.(() => {}); } catch { /* tab gone */ } };
    signal?.addEventListener('abort', onAbort, {once:true});
    try {
      const answer = await this.api.tabs.sendMessage(tabId, { type:'FACEIT_FETCH', path, requestId });
      checkAbort(signal);
      if (answer?.error) throw this.error('FACEIT', answer.error);
      if (!answer?.data) throw new SourceError('BAD_JSON', 'FACEIT вернул пустой ответ');
      return answer.data;
    } catch (error) {
      checkAbort(signal);
      if (error instanceof SourceError) throw error;
      throw new SourceError('TAB_UNAVAILABLE', 'Вкладка FACEIT закрыта или обновляется; повторите поиск');
    } finally { signal?.removeEventListener('abort', onAbort); }
  }
  async steam(steamId, signal) {
    if (!isSteamId(steamId)) throw new SourceError('INPUT', 'Некорректный SteamID');
    const permission = { origins:['https://steamcommunity.com/*'] };
    if (this.api.permissions && !await this.api.permissions.contains(permission)) {
      throw new SourceError('STEAM_PERMISSION', 'Разрешите расширению доступ к steamcommunity.com');
    }
    let triedXml = false;
    return this.withRetry('Steam', signal, async () => {
      try { return await this.steamOnce(steamId, signal); }
      catch (original) {
        checkAbort(signal);
        if (triedXml || !['NETWORK','TIMEOUT','STEAM_SCHEMA','STEAM_IDENTITY'].includes(original.code)) throw original;
        triedXml = true;
        let summary;
        try { summary = await this.steamOnce(steamId, signal, true); }
        catch (fallback) {
          checkAbort(signal);
          if (fallback.code === 'STEAM_PRIVATE' || fallback.status) throw fallback;
          throw original;
        }
        if (summary.evidence.length) return summary;
        throw new SourceError('STEAM_PARTIAL', 'В публичном описании Steam нет ссылки. Полная страница недоступна');
      }
    });
  }
  async steamOnce(steamId, signal, xml = false) {
    checkAbort(signal);
    const ctrl = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; ctrl.abort(); }, this.timeoutMs);
    const onAbort = () => ctrl.abort(); signal?.addEventListener('abort', onAbort, {once:true});
    try {
      const url = `https://steamcommunity.com/profiles/${steamId}/${xml ? '?xml=1' : ''}`;
      const response = await this.fetcher(url, {
        credentials:'omit', signal:ctrl.signal, cache:'no-store', redirect:'follow'
      });
      checkAbort(signal);
      if (!response.ok) throw this.error('Steam', {status:response.status,retryAfter:response.headers.get('Retry-After')});
      const final = new URL(response.url || `https://steamcommunity.com/profiles/${steamId}/`);
      if (final.origin !== 'https://steamcommunity.com') throw new SourceError('STEAM_REDIRECT', 'Steam перенаправил запрос на другой сайт');
      const body = await response.text();
      checkAbort(signal);
      try { return xml ? parseSteamXml(body, steamId) : parseSteamProfile(body, steamId); }
      catch (error) {
        if (error instanceof SourceError) throw error;
        throw new SourceError('STEAM_SCHEMA', 'Steam вернул неизвестный формат профиля');
      }
    } catch (error) {
      checkAbort(signal);
      if (error instanceof SourceError) throw error;
      if (timedOut) throw new SourceError('TIMEOUT', 'Steam не ответил за 12 секунд');
      if (ctrl.signal.aborted) throw abortError();
      throw new SourceError('NETWORK', 'Ошибка сети при загрузке Steam. Повторите запрос или откройте профиль');
    } finally { clearTimeout(timeout); signal?.removeEventListener('abort', onAbort); }
  }
}
