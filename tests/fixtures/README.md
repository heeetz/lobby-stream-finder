# Тестовые данные

`match-v4.json` и `match-v2.json` повторяют структуру ответов FACEIT `/api/match/v4/match/{id}` и `/api/match/v2/match/{id}`, но все значения синтетические: ID матча, FACEIT ID, SteamID64 и ники заменены на вымышленные (`HiddenStreamer`, `Player02`…`Player10`, SteamID `765611980000001xx`). Реальных данных игроков, заголовков, cookies и токенов в репозитории нет.

Ответы профилей и HTML Steam в тестах тоже синтетические: `fixture_*`, `Canonical_*`, `manual_channel` не являются результатами реального поиска.
