# Lobby Stream Finder

[![Скачать для Firefox](https://img.shields.io/badge/Firefox-скачать-FF7139)](https://github.com/heeetz/lobby-stream-finder/releases/latest)
[![Chrome](https://img.shields.io/badge/Chrome-ZIP-4285F4)](https://github.com/heeetz/lobby-stream-finder/releases/latest)

Расширение для Firefox и Chrome: открываешь комнату матча CS2 на FACEIT и одним кликом получаешь Twitch-каналы всех десяти игроков. Удобно модераторам стримеров: строка `w/ @тиммейты vs/ @соперники` копируется сразу.

Не связано с FACEIT, Twitch или Valve.

## Возможности

- **Обе команды сразу.** Поиск по постоянным FACEIT ID и SteamID, а не по нику из лобби.
- **Источники:** профиль FACEIT и привязанный Steam-профиль. Нет ссылки — «Нет Twitch», ничего не угадывается.
- **Формат модератора.** Отметь ☆ стримера, и копируется `w/ @тиммейты vs/ @соперники`. Выбор запоминается для следующих лобби.
- **Проверка каналов (необязательно).** Через официальный Twitch API со своим Client ID: фолловеры, LIVE, несуществующие каналы зачёркиваются.
- **Ручные привязки** и исключение игроков из копирования.

## Установка

**Firefox 140+:** в [последнем релизе](https://github.com/heeetz/lobby-stream-finder/releases/latest) нажми на `.xpi` и подтверди установку. Расширение подписано Mozilla и обновляется само.

**Chrome / Edge / Brave:** распакуй `-chrome.zip` в постоянную папку → `chrome://extensions` → «Режим разработчика» → «Загрузить распакованное расширение». Обновление — новый ZIP в ту же папку и ⟳.

После установки обнови вкладку FACEIT (F5).

## Данные

Cookies, токены и пароли не читаются и не сохраняются. Запросы к FACEIT идут из открытой вкладки, к Steam — анонимно. Всё хранится локально в браузере.

---

[Релизы](https://github.com/heeetz/lobby-stream-finder/releases) · [Конфиденциальность](docs/privacy.md) · [Разработка](docs/development.md) · [MIT](LICENSE)
