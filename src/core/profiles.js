import { SourceError } from './errors.js';
import { isSteamId } from './match.js';
import { twitchLogin, linksInText, uniqueEvidence, safeAvatar } from './twitch.js';

export function parseFaceitProfile(data, faceitId) {
  const p = data?.payload;
  if (!p || typeof p.id !== 'string' || p.id.toLowerCase() !== faceitId) throw new SourceError('PROFILE_IDENTITY', 'ID публичного профиля не совпадает с ID игрока');
  const url = `https://www.faceit.com/ru/players/${encodeURIComponent(p.nickname || faceitId)}`;
  const evidence = [];
  function add(value, field, handle = false) {
    const logins = handle ? [twitchLogin(value)].filter(Boolean) : linksInText(value);
    const details = { 'streaming.twitchId':'Привязка Twitch в профиле', 'socials.twitch':'Социальные ссылки профиля', website:'Ссылка в поле «Сайт»', about:'Ссылка в описании профиля' };
    for (const login of logins) evidence.push({ login, source: 'FACEIT', url, detail: details[field], strength: 'explicit' });
  }
  // Fields used by the saved FACEIT frontend. A boolean roster.streaming is never a channel.
  add(p.streaming?.twitchId ?? p.streaming?.twitch_id, 'streaming.twitchId', true);
  if (p.socials?.twitch) add(typeof p.socials.twitch === 'string' ? p.socials.twitch : p.socials.twitch.value, 'socials.twitch', true);
  add(p.website, 'website');
  add(p.about, 'about');
  const steam = p.platforms?.steam?.id64;
  return { realNick: typeof p.nickname === 'string' ? p.nickname.slice(0, 100) : null,
    steamId: isSteamId(steam) ? steam : null, faceitUrl: url, evidence: uniqueEvidence(evidence),
    avatar: safeAvatar(p.avatar), anonymous: p.anonymous === true };
}

export async function getFaceitProfile(faceit, player, signal) {
  return parseFaceitProfile(await faceit(`/api/users/v1/users/${player.faceitId}`, signal), player.faceitId);
}

const ENTITIES = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", '#39':"'", '#47':'/', nbsp:' ' };
function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] === '#') { const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10); return Number.isFinite(code) ? String.fromCodePoint(code) : all; }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}
function unwrapLinkfilter(href, base) {
  try {
    const u = new URL(href, base);
    if (u.hostname === 'steamcommunity.com' && /^\/linkfilter\/?$/.test(u.pathname)) return u.searchParams.get('url') || u.searchParams.get('u') || '';
    return u.href;
  } catch { return href; }
}

// Only owner-authored parts of the page: summary, showcases and nickname/history header.
// Comments, friends and groups are cut out. String-based so it also works in a Chrome service worker (no DOMParser).
export function parseSteamProfile(html, steamId) {
  if (typeof html !== 'string') throw new SourceError('STEAM_SCHEMA', 'Steam вернул пустой ответ');
  const id = html.match(/g_rgProfileData\s*=\s*\{[\s\S]{0,4000}?["']steamid["']\s*:\s*["'](\d{17})["']/)?.[1];
  if (id !== steamId) {
    if (/class="[^"]*profile_private_info/.test(html)) throw new SourceError('STEAM_PRIVATE', 'Steam-профиль закрыт: наличие Twitch проверить нельзя');
    throw new SourceError('STEAM_IDENTITY', 'Steam не вернул подтверждённый профиль владельца: закрытый профиль, блокировка или другая страница');
  }
  const url = `https://steamcommunity.com/profiles/${steamId}/`;
  let page = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  for (const marker of ['profile_comment_area', 'commentthread']) {
    const cut = page.search(new RegExp(`class="[^"]*${marker}`)); if (cut > 0) page = page.slice(0, cut);
  }
  page = page.replace(/<div class="[^"]*profile_(?:friend_links|group_links)[\s\S]*$/i, ' ');
  const markers = /class="[^"]*(profile_summary|customtext_showcase|showcase_content_bg|showcase_notes|profile_header_summary)/g;
  const hasBlocks = markers.test(page);
  const evidence = [];
  const values = [];
  for (const m of page.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1/gi)) values.push(unwrapLinkfilter(decode(m[2]), url));
  values.push(decode(page.replace(/<[^>]+>/g, ' ')));
  // The summary is also embedded in g_rgProfileData as escaped HTML.
  const summary = html.match(/g_rgProfileData\s*=\s*\{[\s\S]{0,8000}?"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1];
  if (summary) { try { const plain = decode(JSON.parse(`"${summary}"`)); values.push(plain);
    for (const m of plain.matchAll(/href\s*=\s*(["'])(.*?)\1/gi)) values.push(unwrapLinkfilter(decode(m[2]), url)); } catch { /* malformed */ } }
  for (const value of values) for (const login of linksInText(value)) evidence.push({ login, source: 'Steam', url, detail: 'Публичная ссылка владельца профиля', strength: 'explicit' });
  if (!evidence.length && /class="[^"]*profile_private_info/.test(html)) throw new SourceError('STEAM_PRIVATE', 'Steam-профиль закрыт: наличие Twitch проверить нельзя');
  if (!evidence.length && !hasBlocks && !summary) throw new SourceError('STEAM_SCHEMA', 'Steam вернул профиль без ожидаемых публичных блоков; наличие Twitch проверить нельзя');
  return { evidence: uniqueEvidence(evidence) };
}
