(() => {
  if (globalThis.__faceitTwitchFinder) return;
  globalThis.__faceitTwitchFinder = true;
  const ext = typeof browser !== 'undefined' ? browser : chrome;
  // Firefox: content.fetch runs the request as the page itself (same cookies, Origin, Cloudflare clearance).
  // Chrome: the content-script fetch already uses the page origin.
  const pageFetch = (typeof content !== 'undefined' && typeof content?.fetch === 'function') ? content.fetch.bind(content) : fetch;
  const jobs = new Map();
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const allowed = new RegExp(`^/api/(?:match/v(?:4|2)/match/[1-9]-${uuid}|users/v1/users/${uuid})$`, 'i');
  const timeoutMs = 12000;
  let lastHref = location.href;
  function navigation() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    try { ext.runtime.sendMessage({ type: 'NAVIGATED', url: lastHref })?.catch?.(() => {}); } catch { /* extension reloaded */ }
  }
  const timer = setInterval(navigation, 500);
  addEventListener('pagehide', () => { for (const ctrl of jobs.values()) ctrl.abort(); clearInterval(timer); });

  function pick(path, body) {
    const p = body?.payload;
    if (!p) return null;
    if (path.includes('/api/match/')) {
      return { id: p.id, teams: p.teams && Object.fromEntries(['faction1', 'faction2'].map(k => [k, {
        name: p.teams[k]?.name,
        roster: Array.isArray(p.teams[k]?.roster) ? p.teams[k].roster.map(r => ({ id:r?.id, nickname:r?.nickname, gameId:r?.gameId, gameName:r?.gameName, avatar:typeof r?.avatar === 'string' ? r.avatar : undefined, streaming:r?.streaming })) : undefined
      }])) };
    }
    // FACEIT strips socials/about/website for anonymous callers: report whether they were present at all.
    return { id:p.id, nickname:p.nickname, avatar:typeof p.avatar === 'string' ? p.avatar : undefined,
      // The raw API uses snake_case (streaming.twitch_id); the FACEIT frontend converts it to camelCase.
      streaming:p.streaming && {twitchId:p.streaming.twitch_id ?? p.streaming.twitchId},
      platforms:p.platforms?.steam ? {steam:{id64:p.platforms.steam.id64 ?? p.platforms.steam.id_64}} : {},
      socials:p.socials?.twitch ? {twitch:p.socials.twitch} : {}, website:p.website, about:p.about,
      anonymous: !('socials' in p) && !('about' in p) && !('website' in p) };
  }

  async function faceitFetch(message) {
    const controller = new AbortController();
    jobs.set(message.requestId, controller);
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const response = await pageFetch(new URL(message.path, 'https://www.faceit.com').href, {
        credentials: 'include', headers: { Accept: 'application/json, text/plain, */*', 'faceit-referer': 'web-next' },
        signal: controller.signal, cache: 'no-store', redirect: 'error'
      });
      if (!response.ok) return { error: { code: 'HTTP_' + response.status, status: response.status, retryAfter: response.headers.get('Retry-After') || response.headers.get('RateLimit-Reset') } };
      const type = response.headers.get('Content-Type') || '';
      if (!type.includes('json')) return { error: { code: 'BAD_JSON', message: 'FACEIT вернул страницу вместо JSON (возможно, проверка Cloudflare). Обновите вкладку FACEIT' } };
      let body;
      try { body = await response.json(); }
      catch { return { error: { code:'BAD_JSON', message:'FACEIT вернул некорректный JSON' } }; }
      return { data: { payload: pick(message.path, body) }, url: location.href };
    } catch {
      return { error: { code: timedOut ? 'TIMEOUT' : controller.signal.aborted ? 'ABORTED' : 'NETWORK',
        message: timedOut ? 'FACEIT не ответил за 12 секунд' : controller.signal.aborted ? 'Запрос отменён' : 'Не удалось получить ответ FACEIT' } };
    } finally { clearTimeout(timeout); jobs.delete(message.requestId); }
  }

  // sendResponse + `return true` works in both Chrome and Firefox.
  ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== ext.runtime.id) return;
    if (message.type === 'PING') { sendResponse({ ready: true, url: location.href }); return; }
    if (message.type === 'CANCEL_FETCH') { jobs.get(message.requestId)?.abort(); sendResponse(true); return; }
    if (message.type !== 'FACEIT_FETCH') return;
    if (!allowed.test(message.path) || typeof message.requestId !== 'string') { sendResponse({ error: { code: 'INPUT', message: 'Недопустимый запрос FACEIT' } }); return; }
    faceitFetch(message).then(sendResponse);
    return true;
  });
})();
