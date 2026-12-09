# Разработка

Node.js 22+, npm-пакеты не нужны.

```text
npm test        # тесты
npm run check   # синтаксис, manifest, разрешения
npm run build   # dist/firefox, dist/chrome и архивы в release/
```

Код: `src/core/match.js` — состав; `profiles.js` — профили; `twitch.js` / `resolve.js` — связи; `cache.js` — хранение; `search.js` — поиск; `platform/transport.js` / `content.js` — запросы; `popup.*` — интерфейс.

## Выпуск версии

1. `npm run bump -- 1.2.2`
2. Напиши патчноут `docs/releases/v1.2.2.md` (первая строка `# Lobby Stream Finder v1.2.2`) — он становится текстом релиза.
3. Закоммить и запушь в `main`.
4. Actions → **Release** → **Run workflow**. Или `git tag v1.2.2 && git push origin v1.2.2`.

Workflow прогоняет тесты, подписывает Firefox-сборку на AMO (unlisted) и публикует релиз с `.xpi`, Chrome-ZIP и `updates.json`. Установленные Firefox подтягивают обновление по `update_url` из manifest.

Секреты репозитория: `AMO_JWT_ISSUER`, `AMO_JWT_SECRET` ([ключи AMO](https://addons.mozilla.org/developers/addon/api/key/)). Для Chrome Web Store — см. [chrome-web-store.md](chrome-web-store.md). Каждая версия должна быть больше предыдущей. Gecko ID `lobby-stream-finder@heeetz` не менять.
