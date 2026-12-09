import { checkAbort, issue } from './errors.js';
import { getFaceitProfile } from './profiles.js';
import { linksInText, uniqueEvidence } from './twitch.js';

export function withManual(result, mapping) {
  return { ...result, status: 'confirmed', twitchLogin: mapping.twitchLogin, manual: mapping,
    checkedAt: mapping.checkedAt, evidence: [{ login: mapping.twitchLogin, source: 'Вручную', url: mapping.sourceUrl,
      detail: mapping.source, strength: 'manual' }], cached: false };
}

// Match-specific nicknames cannot establish account ownership and must never enter the player cache.
function withGameNickCandidate(result) {
  if (result.evidence.length || result.manual) return result;
  const evidence = linksInText(result.gameNick).map(login => ({
    login, source:'FACEIT', detail:'Ссылка в игровом нике', strength:'candidate'
  }));
  return evidence.length ? { ...result, status:'review', evidence } : result;
}

export async function resolvePlayer(player, { faceit, steam, cache, signal, force = false, now = () => Date.now() }) {
  checkAbort(signal);
  const manual = await cache.manual(player.faceitId);
  const cached = !force && await cache.auto(player.faceitId);
  if (cached && !manual) return withGameNickCandidate({ ...cached, ...player, steamId: cached.steamId || player.steamId, cached: true });
  let result = { ...player, status: 'not-found', realNick: null, faceitUrl: null,
    twitchLogin: null, evidence: [], issues: [], hints: [], notes: [], checkedAt: new Date(now()).toISOString(), cached: false };
  try {
    const profile = await getFaceitProfile(faceit, player, signal);
    result = { ...result, ...profile, steamId: profile.steamId || player.steamId };
    if (profile.steamId && player.steamId && profile.steamId !== player.steamId) result.note = 'Steam в текущем профиле отличается от Steam в составе матча';
  } catch (error) {
    checkAbort(signal);
    result.issues.push(issue('FACEIT', error));
  }
  checkAbort(signal);
  // Explicit FACEIT links have priority. Steam is queried only if FACEIT had none.
  if (!result.evidence.length && result.steamId && !manual) {
    try { result.evidence.push(...(await steam(result.steamId, signal)).evidence); }
    catch (error) {
      checkAbort(signal);
      result.issues.push(issue('Steam', error));
    }
  }
  if (!result.evidence.length && !result.steamId && !manual) result.notes.push('Steam не привязан');
  checkAbort(signal);
  result.evidence = uniqueEvidence(result.evidence);
  const logins = [...new Set(result.evidence.map(e => e.login))];
  if (!logins.length && player.streaming && !manual) result.hints.push('FACEIT отмечает игрока как стримера, но ссылку на канал не отдал. Проверьте вручную');
  if (logins.length === 1) { result.status = 'confirmed'; result.twitchLogin = logins[0]; }
  else if (logins.length > 1) { result.status = 'review'; }
  else if (result.issues.length) result.status = 'error';
  if (manual) return withManual(result, manual);
  await cache.saveAuto(result);
  return withGameNickCandidate(result);
}
