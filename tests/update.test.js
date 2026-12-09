import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, needsUpdateCheck, checkForUpdate } from '../src/ui/update.js';
import { memoryStorage } from './helpers.js';

test('Version comparison', () => {
  assert.equal(compareVersions('1.3.10', '1.3.9'), 1);
  assert.equal(compareVersions('1.3.1', '1.3.1'), 0);
  assert.equal(compareVersions('1.2.9', '1.3.0'), -1);
});

test('Only unpacked Chromium builds check GitHub', () => {
  assert.equal(needsUpdateCheck({ version: '1.3.1' }), true);
  assert.equal(needsUpdateCheck({ version: '1.3.1', browser_specific_settings: { gecko: {} } }), false);
  assert.equal(needsUpdateCheck({ version: '1.3.1', update_url: 'https://clients2.google.com/service/update2/crx' }), false);
});

test('Update check: newer release, cache, foreign URL and network failure', async () => {
  const release = (tag, url = `https://github.com/heeetz/lobby-stream-finder/releases/tag/${tag}`) =>
    async () => ({ ok: true, json: async () => ({ tag_name: tag, html_url: url }) });
  const storage = memoryStorage();
  assert.deepEqual(await checkForUpdate({ current: '1.3.1', storage, fetcher: release('v1.4.0'), now: 1000 }),
    { version: '1.4.0', url: 'https://github.com/heeetz/lobby-stream-finder/releases/tag/v1.4.0' });
  let calls = 0;
  const counted = async () => { calls++; throw new Error('should be cached'); };
  assert.equal((await checkForUpdate({ current: '1.3.1', storage, fetcher: counted, now: 2000 })).version, '1.4.0');
  assert.equal(calls, 0);
  assert.equal(await checkForUpdate({ current: '1.4.0', storage, fetcher: counted, now: 3000 }), null);
  assert.equal(await checkForUpdate({ current: '1.3.1', storage: memoryStorage(), fetcher: release('v9.0.0', 'https://evil.example/'), now: 1 }), null);
  assert.equal(await checkForUpdate({ current: '1.3.1', storage: memoryStorage(), fetcher: async () => { throw new Error('offline'); }, now: 1 }), null);
});
