const RESERVED = new Set(['videos', 'directory', 'downloads', 'settings', 'search', 'login', 'signup', 'subscriptions', 'p', 'jobs', 'turbo', 'wallet', 'inventory', 'friends', 'messages', 'moderator', 'popout', 'embed', 'clip', 'clips', 'products', 'collections']);

export function twitchLogin(value) {
  if (typeof value !== 'string') return null;
  let login = value.trim().replace(/^@/, '');
  if (/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\//i.test(login)) {
    try {
      const u = new URL(/^https?:/i.test(login) ? login : 'https://' + login);
      if (!['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(u.hostname.toLowerCase()) || u.username || u.password || u.port) return null;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length !== 1) return null;
      login = parts[0];
    } catch { return null; }
  }
  login = login.toLowerCase();
  return /^[a-z0-9_]{1,25}$/.test(login) && !RESERVED.has(login) ? login : null;
}

export function twitchUrl(login) { return `https://www.twitch.tv/${login}`; }
export function safeSourceUrl(value) {
  try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : null; }
  catch { return null; }
}

export function linksInText(value) {
  if (typeof value !== 'string') return [];
  const matches = [...value.matchAll(/(?:^|[\s(>"'])((?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/[a-z0-9_]+[^\s<>"']*)/gi)];
  return [...new Set(matches.map(m => twitchLogin(m[1].replace(/[),.;!\]]+$/, ''))).filter(Boolean))];
}

export function uniqueEvidence(evidence) {
  const seen = new Set();
  return evidence.filter(e => {
    const key = `${e.login}|${e.source}|${e.url}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

// Logins that may be copied: confirmed, not excluded, and not known to be missing on Twitch.
export function copyable(results, excluded = [], channels = {}) {
  const omit = new Set(excluded);
  return results.filter(r => r.status === 'confirmed' && !omit.has(r.faceitId) && twitchLogin(r.twitchLogin) && channels[twitchLogin(r.twitchLogin)]?.exists !== false);
}
const mention = rows => [...new Set(rows.map(r => twitchLogin(r.twitchLogin)))].map(n => '@' + n).join(' ');
export function copyLogins(results, excluded = [], channels = {}) { return mention(copyable(results, excluded, channels)); }

// Moderator format: teammates of the streamer, then opponents. The streamer is never mentioned.
// format = { streamerId, teamPrefix:'w/', enemyPrefix:'vs/' }
export function copyText(results, excluded = [], channels = {}, format = {}) {
  const streamer = format.streamerId && results.find(r => r.faceitId === format.streamerId);
  if (!streamer) return copyLogins(results, excluded, channels);
  const rows = copyable(results, excluded, channels).filter(r => r.faceitId !== streamer.faceitId);
  const team = mention(rows.filter(r => r.team === streamer.team)), enemy = mention(rows.filter(r => r.team !== streamer.team));
  return [team && `${(format.teamPrefix ?? 'w/').trim()} ${team}`.trim(), enemy && `${(format.enemyPrefix ?? 'vs/').trim()} ${enemy}`.trim()].filter(Boolean).join(' ');
}

export function safeAvatar(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && /(^|\.)faceit-cdn\.net$|(^|\.)faceit\.com$/.test(u.hostname) ? u.href : null; }
  catch { return null; }
}

