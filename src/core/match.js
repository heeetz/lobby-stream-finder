import { SourceError } from './errors.js';
import { safeAvatar } from './twitch.js';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MATCH_ID = /^[1-9]-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isSteamId = value => typeof value === 'string' && /^7656119\d{10}$/.test(value);

export function matchIdFromUrl(value) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || !['faceit.com', 'www.faceit.com'].includes(url.hostname) || url.username || url.password || url.port) return null;
    const match = url.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cs2\/room\/([^/]+)(?:\/.*)?$/i);
    return match && MATCH_ID.test(match[1]) ? match[1].toLowerCase() : null;
  } catch { return null; }
}

export function canonicalMatchUrl(id) { return `https://www.faceit.com/ru/cs2/room/${id}`; }

export function parseRoster(data, matchId) {
  const payload = data?.payload;
  if (!payload?.teams || (payload.id && payload.id !== matchId)) throw new SourceError('MATCH_SCHEMA', 'FACEIT вернул неожиданный состав матча');
  const teams = [];
  const seen = new Set();
  for (const key of ['faction1', 'faction2']) {
    const team = payload.teams[key];
    if (!Array.isArray(team?.roster) || team.roster.length === 0 || team.roster.length > 20) throw new SourceError('MATCH_SCHEMA', 'В ответе FACEIT нет обеих команд');
    const players = team.roster.map(row => {
      if (!UUID.test(row.id) || typeof row.nickname !== 'string' || seen.has(row.id.toLowerCase())) throw new SourceError('MATCH_SCHEMA', 'В составе отсутствует постоянный ID игрока или ID повторяется');
      seen.add(row.id.toLowerCase());
      return { faceitId: row.id.toLowerCase(), lobbyNick: row.nickname.slice(0, 100), team: key,
        steamId: isSteamId(row.gameId) ? row.gameId : null,
        gameNick: typeof row.gameName === 'string' ? row.gameName.slice(0, 100) : null,
        lobbyAvatar: safeAvatar(row.avatar), streaming: row.streaming === true };
    });
    teams.push({ id: key, name: typeof team.name === 'string' ? team.name.slice(0, 100) : key, players });
  }
  return { matchId, teams };
}

export async function getRoster(faceit, matchId, signal) {
  try { return parseRoster(await faceit(`/api/match/v4/match/${matchId}`, signal), matchId); }
  catch (error) {
    if (!['HTTP_404', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'MATCH_SCHEMA', 'BAD_JSON'].includes(error.code)) throw error;
    return parseRoster(await faceit(`/api/match/v2/match/${matchId}`, signal), matchId);
  }
}
