import { UUID } from './match.js';
import { twitchLogin, safeSourceUrl } from './twitch.js';
import { SourceError } from './errors.js';

export class Cache {
  constructor(storage, clock = () => Date.now()) { this.storage = storage; this.clock = clock; this.exclusionWrites = Promise.resolve(); }
  async manual(id) {
    const key = `manual:${id}`;
    const row = (await this.storage.get(key))[key];
    return row?.faceitId === id && twitchLogin(row.twitchLogin) && row.source && row.checkedAt ? row : null;
  }
  async saveManual(id, value, source, sourceUrl = '') {
    const login = twitchLogin(value);
    if (!UUID.test(id) || !login || typeof source !== 'string' || !source.trim()) throw new SourceError('INPUT', 'Укажите Twitch-логин и источник проверки');
    const row = { faceitId: id, twitchLogin: login, source: source.trim().slice(0, 200),
      sourceUrl: safeSourceUrl(sourceUrl), checkedAt: new Date(this.clock()).toISOString() };
    await this.storage.set({ [`manual:${id}`]: row }); return row;
  }
  async deleteManual(id) { await this.storage.remove(`manual:${id}`); }
  async auto(id) {
    const key = `auto:${id}`;
    const value = (await this.storage.get(key))[key];
    // Older negative entries combined private, missing-owner and layout errors.
    if (value?.result?.notes?.includes('Steam-профиль закрыт или пуст')) return null;
    return value?.expiresAt > this.clock() && value.result?.faceitId === id ? value.result : null;
  }
  async saveAuto(result) {
    if (result.status === 'error' || result.issues?.length || result.hints?.length) return;
    // A match alias is deliberately not cached across matches.
    const { lobbyNick, gameNick, team, streaming, lobbyAvatar, ...minimal } = result;
    const ttl = result.status === 'confirmed' ? 6 * 60 * 60_000 : 5 * 60_000;
    await this.storage.set({ [`auto:${result.faceitId}`]: { expiresAt: this.clock() + ttl, result: minimal } });
    const all = await this.storage.get(null);
    const keys = Object.keys(all).filter(k => k.startsWith('auto:')).sort((a,b) => all[b].expiresAt - all[a].expiresAt);
    const expired = keys.filter((key, index) => index >= 500 || all[key].expiresAt <= this.clock());
    if (expired.length) await this.storage.remove(expired);
  }
  async exclusions(matchId) { return (await this.storage.get(`excluded:${matchId}`))[`excluded:${matchId}`] || []; }
  async setExclusions(matchId, ids) {
    const value = [...new Set(ids)].filter(id => UUID.test(id));
    this.exclusionWrites = this.exclusionWrites.catch(() => {}).then(() => this.storage.set({ [`excluded:${matchId}`]:value }));
    await this.exclusionWrites;
  }
}
