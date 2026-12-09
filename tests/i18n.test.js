import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { preferredLanguage, translator } from '../src/ui/i18n.js';
import { messages } from '../src/ui/messages.js';

test('Locale selection honors a manual override, browser variants and fallback', () => {
  assert.equal(preferredLanguage('uk','ru-RU'), 'uk');
  assert.equal(preferredLanguage('auto','uk-UA'), 'uk');
  assert.equal(preferredLanguage(undefined,'ru-RU'), 'ru');
  assert.equal(preferredLanguage('obsolete','fr-CA'), 'en');
});

test('Popup labels, tooltips and manifest descriptions exist in every locale', () => {
  const read = path => readFileSync(new URL('../src/' + path, import.meta.url),'utf8');
  const keys = [...read('popup.html').matchAll(/data-(?:t|label|title|placeholder)="([^"]+)"/g)].map(m => m[1]);
  for (const key of keys) assert.ok(Object.hasOwn(messages,key),key);
  for (const [key, translations] of Object.entries(messages)) {
    for (const lang of ['ru','uk']) {
      assert.ok(translations[lang],key);
      assert.deepEqual(translations[lang].match(/\{\d+\}/g),key.match(/\{\d+\}/g),key);
    }
  }
  for (const lang of ['ru','en','uk']) assert.ok(JSON.parse(read('_locales/'+lang+'/messages.json')).description.message);
});

test('Cached diagnostics and fresh results use the chosen language', () => {
  assert.match(translator('en').diagnostic('Привязка Twitch в профиле'),/Linked Twitch/);
  assert.match(translator('uk').diagnostic('401: войдите в FACEIT в этой вкладке'),/увійди/);
  assert.equal(translator('uk').diagnostic('Ошибка источника: HTTP 503'),'HTTP 503');
  assert.equal(translator('en').t('Checked {0}/{1}',0,10),'Checked 0/10');
});
