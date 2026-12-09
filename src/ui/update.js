// Update notice for installs that the browser cannot update itself (unpacked Chrome builds).
export const RELEASES_API = 'https://api.github.com/repos/heeetz/lobby-stream-finder/releases/latest';
const CHECK_EVERY = 6 * 60 * 60 * 1000;

export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

// Firefox (browser_specific_settings) and store installs (update_url) update on their own.
export function needsUpdateCheck(manifest) {
  return !!manifest && !manifest.browser_specific_settings && !manifest.update_url;
}

export async function checkForUpdate({ current, storage, fetcher = fetch, now = Date.now() }) {
  const saved = (await storage.get('updateCheck'))?.updateCheck;
  let latest = saved?.version, url = saved?.url;
  if (!saved || !(now - saved.checkedAt < CHECK_EVERY)) {
    try {
      const response = await fetcher(RELEASES_API, { credentials: 'omit', cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
      if (response.ok) {
        const data = await response.json();
        const version = String(data.tag_name || '').replace(/^v/, '');
        const page = String(data.html_url || '');
        if (/^\d+\.\d+\.\d+$/.test(version) && page.startsWith('https://github.com/heeetz/lobby-stream-finder/releases/')) {
          latest = version; url = page;
          await storage.set({ updateCheck: { version, url, checkedAt: now } });
        }
      }
    } catch { /* offline or rate-limited: try again next time */ }
  }
  return latest && compareVersions(latest, current) > 0 ? { version: latest, url } : null;
}
