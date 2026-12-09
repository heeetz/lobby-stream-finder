import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStorage, ask } from './helpers.js';

test('Twitch Client ID survives a failed or cancelled sign-in and a reopened popup', async () => {
  const listeners = [];
  const local = memoryStorage();
  globalThis.browser = {
    storage: { local, session: memoryStorage(), onChanged: { addListener: () => {} } },
    runtime: { id: 'test-extension', getURL: path => 'moz-extension://test/' + path,
      onMessage: { addListener: fn => listeners.push(fn) }, onConnect: { addListener: () => {} } },
    tabs: { get: async () => ({}), query: async () => [], onUpdated: { addListener: () => {} }, onRemoved: { addListener: () => {} } },
    scripting: { executeScript: async () => {} },
    identity: { getRedirectURL: () => 'https://x.extensions.allizom.org/', launchWebAuthFlow: async () => { throw new Error('User cancelled'); } }
  };
  try {
    await import('../src/background.js?twitch-auth');
    const sender = { id: 'test-extension', url: 'moz-extension://test/popup.html' };
    const send = msg => ask(listeners[0], msg, sender);
    const clientId = 'abcdefghijklmnopqrstuvwxyz0123';
    await send({ type: 'TWITCH_CONNECT', clientId });
    assert.equal((await send({ type: 'TWITCH_STATUS' })).clientId, clientId);
    await local.set({ twitchAuth: { clientId, token: 't', login: 'me' } });
    await send({ type: 'TWITCH_SET_CLIENT', clientId });
    assert.equal((await local.get('twitchAuth')).twitchAuth.token, 't', 'same ID keeps the token');
    await send({ type: 'TWITCH_SET_CLIENT', clientId: 'zyxwvutsrqponmlkjihgfedcba9876' });
    assert.deepEqual((await local.get('twitchAuth')).twitchAuth, { clientId: 'zyxwvutsrqponmlkjihgfedcba9876' });
    await send({ type: 'TWITCH_SET_CLIENT', clientId: 'bad id' });
    assert.equal((await local.get('twitchAuth')).twitchAuth.clientId, 'zyxwvutsrqponmlkjihgfedcba9876');
  } finally { delete globalThis.browser; }
});
