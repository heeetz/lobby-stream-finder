import { messages } from './messages.js';
import { diagnostics } from './diagnostics.js';

export function preferredLanguage(choice, browserLanguage) {
  const supported = ['en', 'uk', 'ru'];
  if (supported.includes(choice)) return choice;
  const primary = String(browserLanguage || '').toLowerCase().split('-')[0];
  return supported.includes(primary) ? primary : 'en';
}

export function translator(language) {
  function t(key, ...args) {
    const template = messages[key]?.[language] || key;
    return template.replace(/\{(\d+)\}/g, (_, index) => args[index] ?? '');
  }
  function diagnostic(value) {
    if (!value) return '';
    if (language !== 'ru' && /^Ошибка источника: HTTP \d+$/.test(value)) return value.slice(value.indexOf('HTTP'));
    return diagnostics[value]?.[language] || value;
  }
  return { t, diagnostic };
}
