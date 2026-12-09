export class SourceError extends Error {
  constructor(code, message, status, retryAt) {
    super(message);
    this.name = 'SourceError';
    this.code = code;
    this.status = status;
    this.retryAt = retryAt;
  }
}

export function httpError(status, retryAt, source = 'FACEIT') {
  const messages = {
    401: source === 'FACEIT' ? '401: войдите в FACEIT в этой вкладке' : '401: источник требует авторизацию',
    403: '403: источник закрыл доступ; откройте сайт и проверьте доступ вручную',
    404: '404: профиль или матч недоступен',
    429: '429: слишком много запросов; повторите позже'
  };
  return new SourceError('HTTP_' + status, messages[status] || `Ошибка источника: HTTP ${status}`, status, retryAt);
}

export function abortError() { return new DOMException('Поиск отменён', 'AbortError'); }
export function checkAbort(signal) { if (signal?.aborted) throw abortError(); }
export function issue(source, error) {
  return { source, code: error.code || 'NETWORK', message: error.message || 'Источник недоступен',
    ...(error.status ? { status: error.status } : {}), ...(error.retryAt ? { retryAt: error.retryAt } : {}) };
}

export function retryTime(value, now = Date.now(), fallback = 60_000) {
  if (!value) return now + fallback;
  const seconds = Number(value);
  const date = Number.isFinite(seconds) ? now + Math.max(0, seconds) * 1000 : Date.parse(value);
  return Number.isFinite(date) ? Math.max(now, date) : now + fallback;
}

export function canRetryPlayer(row) {
  if (row.status === 'pending' || row.manual) return false;
  if (!row.issues?.length) return row.status === 'error';
  return row.issues.some(issue => issue.code !== 'STEAM_PRIVATE');
}
