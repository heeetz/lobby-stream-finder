import { SourceError } from './errors.js';
import { twitchLogin } from './twitch.js';

// Official Twitch Helix API with the user's own app Client ID and their own user token (implicit grant, no secret).
export class TwitchApi {
  constructor({ fetcher = globalThis.fetch?.bind(globalThis), getAuth, onUnauthorized = () => {}, clock = () => Date.now(), ttlMs = 30 * 60_000 } = {}) {
    Object.assign(this, { fetcher, getAuth, onUnauthorized, clock, ttlMs }); this.memo = new Map();
  }
  async get(path, auth, signal) {
    const response = await this.fetcher(`https://api.twitch.tv/helix/${path}`, {
      headers: { 'Client-Id': auth.clientId, Authorization: `Bearer ${auth.token}` }, credentials: 'omit', signal, cache: 'no-store' });
    if (response.status === 401) { await this.onUnauthorized(); throw new SourceError('TWITCH_AUTH', 'Вход в Twitch истёк: войдите заново в настройках'); }
    if (!response.ok) throw new SourceError('HTTP_' + response.status, `Twitch API: HTTP ${response.status}`, response.status);
    return response.json();
  }
  // Returns Map login -> { exists, login, displayName, avatar, followers, live, viewers, type }.
  async lookup(values, signal) {
    const auth = await this.getAuth();
    if (!auth?.clientId || !auth?.token) return null;
    const logins = [...new Set(values.map(twitchLogin).filter(Boolean))];
    const out = new Map(), missing = [];
    for (const login of logins) {
      const hit = this.memo.get(login);
      if (hit && hit.at + this.ttlMs > this.clock()) out.set(login, hit.value); else missing.push(login);
    }
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      const users = (await this.get('users?' + chunk.map(l => 'login=' + encodeURIComponent(l)).join('&'), auth, signal)).data || [];
      const byLogin = new Map(users.map(u => [u.login.toLowerCase(), u]));
      const ids = users.map(u => u.id);
      const live = new Map();
      if (ids.length) for (const s of (await this.get('streams?' + ids.map(id => 'user_id=' + id).join('&') + '&first=100', auth, signal)).data || []) live.set(s.user_id, s);
      await Promise.all(chunk.map(async login => {
        const u = byLogin.get(login);
        let value = { exists: false, login };
        if (u) {
          let followers = null;
          try { followers = (await this.get(`channels/followers?broadcaster_id=${u.id}&first=1`, auth, signal)).total ?? null; } catch (e) { if (e.code === 'TWITCH_AUTH') throw e; }
          const stream = live.get(u.id);
          value = { exists: true, login, displayName: u.display_name, avatar: u.profile_image_url, type: u.broadcaster_type || '',
            followers, live: !!stream, viewers: stream?.viewer_count ?? null, game: stream?.game_name || null };
        }
        this.memo.set(login, { at: this.clock(), value }); out.set(login, value);
      }));
    }
    return out;
  }
}

export function authorizeUrl(clientId, redirectUri, state) {
  const u = new URL('https://id.twitch.tv/oauth2/authorize');
  u.search = new URLSearchParams({ response_type: 'token', client_id: clientId, redirect_uri: redirectUri, scope: '', state }).toString();
  return u.href;
}
export function tokenFromRedirect(url, state) {
  const params = new URLSearchParams(new URL(url).hash.slice(1));
  if (params.get('state') !== state) throw new SourceError('TWITCH_AUTH', 'Twitch вернул неверный ответ авторизации');
  const token = params.get('access_token');
  if (!token) throw new SourceError('TWITCH_AUTH', 'Twitch не выдал токен');
  return token;
}
