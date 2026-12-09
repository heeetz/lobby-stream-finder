import { matchIdFromUrl, canonicalMatchUrl, getRoster } from './match.js';
import { canRetryPlayer, checkAbort, issue, SourceError } from './errors.js';
import { resolvePlayer, withManual } from './resolve.js';

export class SearchController {
  constructor({ bindFaceit, steam, cache, emit = () => {}, twitch = null }) {
    Object.assign(this, { bindFaceit, steam, cache, emit, twitch });
    this.state = { phase: 'idle', results: [], teams: [], excluded: [] };
    this.serial = 0; this.revisions = new Map();
  }
  publish() { this.emit(structuredClone(this.state)); }
  cancel(phase = 'cancelled') {
    this.abort?.abort(); ++this.serial;
    if (this.state.phase === 'loading' || this.state.phase === 'searching' || phase === 'stale') {
      this.state = { ...this.state, phase }; this.publish();
    }
  }
  navigate(tabId, url) {
    if (this.state.followTab && this.state.tabId === tabId && matchIdFromUrl(url) !== this.state.matchId) this.cancel('stale');
  }
  async start({ url, tabId, followTab = false, force = false }) {
    const matchId = matchIdFromUrl(url);
    if (!matchId) throw new SourceError('INPUT', 'Вставьте HTTPS-ссылку на комнату CS2 на FACEIT');
    this.abort?.abort(); const serial = ++this.serial;
    const signal = (this.abort = new AbortController()).signal;
    this.state = { phase: 'loading', matchId, url: canonicalMatchUrl(matchId), tabId, followTab,
      results: [], teams: [], excluded: [], completed: 0, total: 0, errors: [] };
    this.publish();
    const alive = () => serial === this.serial && !signal.aborted;
    try {
      const bound = await this.bindFaceit({ url: this.state.url, tabId, signal });
      if (!alive()) return;
      this.state.tabId = bound.tabId;
      const faceit = bound.fetch;
      const roster = await getRoster(faceit, matchId, signal);
      const excluded = await this.cache.exclusions(matchId);
      if (!alive()) return;
      const players = roster.teams.flatMap(t => t.players);
      this.state = { ...this.state, phase: 'searching', teams: roster.teams.map(({id,name})=>({id,name})),
        excluded, total: players.length, results: players.map(p => ({ ...p, status: 'pending', evidence: [], issues: [] })) };
      this.publish();
      await this.runPlayers(players.map((_, i) => i), { faceit, force, signal, alive });
      if (alive()) { this.state = { ...this.state, phase: 'done' }; this.publish(); }
      if (alive()) await this.enrich(signal, alive);
    } catch (error) {
      if (!alive()) return;
      this.state = { ...this.state, phase: 'error', errors: [issue('FACEIT', error)] }; this.publish();
    }
  }
  async runPlayers(indices, { faceit, force, signal, alive }) {
    let cursor = 0;
    const worker = async () => {
      while (alive() && cursor < indices.length) {
        const index = indices[cursor++], player = this.state.results[index], revision = this.revisions.get(player.faceitId) || 0;
        const base = { faceitId: player.faceitId, lobbyNick: player.lobbyNick, team: player.team, steamId: player.steamId,
          gameNick: player.gameNick, lobbyAvatar: player.lobbyAvatar, streaming: player.streaming };
        let result;
        try { result = await resolvePlayer(base, { faceit, steam: this.steam, cache: this.cache, force, signal }); }
        catch (error) {
          if (!alive()) return;
          result = { ...base, status: 'error', evidence: [], issues: [issue('Поиск', error)] };
        }
        if (!alive()) return;
        if (revision === (this.revisions.get(player.faceitId) || 0)) this.state.results[index] = { ...result, lobbyAvatar: base.lobbyAvatar };
        this.state.completed++; this.publish();
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, indices.length) }, worker));
  }
  // Re-check only players whose sources failed, keeping everything else.
  async retryFailed() {
    const failed = this.state.results.map((r, i) => canRetryPlayer(r) ? i : -1).filter(i => i >= 0);
    if (!failed.length || !this.state.url || ['loading', 'searching'].includes(this.state.phase)) return;
    this.abort?.abort(); const serial = ++this.serial;
    const signal = (this.abort = new AbortController()).signal;
    const alive = () => serial === this.serial && !signal.aborted;
    for (const i of failed) this.state.results[i] = { ...this.state.results[i], status: 'pending', issues: [], hints: [] };
    this.state = { ...this.state, phase: 'searching', errors: [], completed: this.state.total - failed.length };
    this.publish();
    try {
      const bound = await this.bindFaceit({ url: this.state.url, tabId: this.state.tabId, signal });
      if (!alive()) return;
      await this.runPlayers(failed, { faceit: bound.fetch, force: true, signal, alive });
      if (alive()) { this.state = { ...this.state, phase: 'done' }; this.publish(); }
      if (alive()) await this.enrich(signal, alive);
    } catch (error) {
      if (!alive()) return;
      for (const i of failed) if (this.state.results[i].status === 'pending') this.state.results[i] = { ...this.state.results[i], status: 'error', issues: [issue('FACEIT', error)] };
      this.state = { ...this.state, phase: 'done', errors: [issue('FACEIT', error)] }; this.publish();
    }
  }
  // Optional: check found channels on Twitch (exists, followers, live). Never blocks the main result.
  async enrich(signal, alive = () => true) {
    if (!this.twitch) return;
    const logins = [...new Set(this.state.results.flatMap(r => r.twitchLogin ? [r.twitchLogin] : r.status === 'review' ? (r.evidence || []).map(e => e.login) : []))];
    if (!logins.length) return;
    let info;
    try { info = await this.twitch(logins, signal); }
    catch (error) { if (alive()) { this.state = { ...this.state, twitchError: error.message || 'Twitch недоступен' }; this.publish(); } return; }
    if (!info || !alive()) return;
    const channels = Object.fromEntries(info);
    this.state = { ...this.state, twitchError: null, channels: { ...(this.state.channels || {}), ...channels } };
    this.publish();
  }
  async setManual(id, login, source, sourceUrl) {
    const mapping = await this.cache.saveManual(id, login, source, sourceUrl);
    this.revisions.set(id, (this.revisions.get(id) || 0) + 1);
    this.state = { ...this.state, results: this.state.results.map(r => r.faceitId === id ? withManual(r, mapping) : r) };
    this.publish();
    this.enrich().catch(() => {});
    return mapping;
  }
  async deleteManual(id) {
    await this.cache.deleteManual(id);
    const {url, tabId, followTab} = this.state;
    if (url) await this.start({url, tabId, followTab, force:true});
  }
  async exclude(id, value) {
    const current = this.state;
    if (!current.results.some(r => r.faceitId === id)) return;
    const excluded = new Set(current.excluded);
    value ? excluded.add(id) : excluded.delete(id);
    this.state = { ...current, excluded: [...excluded] }; this.publish();
    await this.cache.setExclusions(current.matchId, [...excluded]);
  }
}
