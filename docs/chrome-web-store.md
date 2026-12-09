# Chrome Web Store

## Один раз

1. Зарегистрируйся в [Developer Dashboard](https://chrome.google.com/webstore/devconsole) (разово $5, нужна двухэтапная проверка Google).
2. **New item** → загрузи `lobby-stream-finder-X.Y.Z-chrome.zip` из последнего релиза.
3. Заполни вкладки:
   - **Store listing:** описание ниже, категория «Инструменты», иконка 128 px (`src/icons/icon-128.png`), минимум один скриншот 1280×800.
   - **Privacy:** назначение и обоснования ниже; Privacy policy URL — `https://github.com/heeetz/lobby-stream-finder/blob/main/docs/privacy.md`. Data usage: отметь только «Authentication information» (токен Twitch, если подключён) и подтверди все три пункта.
   - **Distribution:** Public (или Unlisted — только по ссылке).
4. **Submit for review.** Ревью обычно от пары дней до недели.

## Автовыгрузка из Release

1. [Google Cloud Console](https://console.cloud.google.com/) → новый проект → включи **Chrome Web Store API**.
2. OAuth consent screen: External, добавь свой email в Test users. Затем **Publish app** (иначе refresh token живёт 7 дней).
3. Credentials → OAuth client ID → тип **Web application**, redirect URI `https://developers.google.com/oauthplayground`.
4. [OAuth Playground](https://developers.google.com/oauthplayground) → ⚙ → «Use your own OAuth credentials» → scope `https://www.googleapis.com/auth/chromewebstore` → Authorize → Exchange → скопируй refresh token.
5. Секреты репозитория (Settings → Secrets and variables → Actions):
   - `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` — из шага 3
   - `CWS_REFRESH_TOKEN` — из шага 4
   - `CWS_PUBLISHER_ID` — Dashboard → Account/Publisher settings
   - `CWS_EXTENSION_ID` — 32 буквы со страницы расширения в Dashboard

Без этих секретов шаг Chrome Web Store в Release просто пропускается.

## Тексты

**Краткое описание (до 132 символов):**
Twitch-каналы всех игроков матча FACEIT в один клик. Неофициальное расширение.

**Описание:**
Открой комнату матча CS2 на FACEIT и нажми на значок — расширение найдёт публичные Twitch-каналы всех десяти игроков по их профилям FACEIT и Steam.

• Обе команды сразу, поиск по постоянным ID, а не по нику из лобби
• Только явные ссылки из профилей, без угадывания
• Формат для модераторов: отметь стримера ☆ и скопируй «w/ @тиммейты vs/ @соперники»
• Необязательная проверка каналов через официальный Twitch API: фолловеры, LIVE
• Ручные привязки и исключение игроков

Не собирает данные, без рекламы и аналитики. Не связано с FACEIT, Twitch или Valve.

**Single purpose:**
Show public Twitch channels of the players in the FACEIT match the user opens.

**Обоснования разрешений:**
- `storage` — saves user settings, manual player→channel links and a short-lived results cache locally.
- `scripting` — injects the content script into an already open faceit.com tab right after install, so the user doesn't need to reload it.
- `identity` — optional: signs the user in to their own Twitch application (OAuth implicit grant) to check channels via the official Twitch API.
- Host `www.faceit.com` — reads the match roster and public player profiles from the open match page.
- Host `steamcommunity.com` — reads Twitch links from players' public Steam profiles.
- Hosts `api.twitch.tv`, `id.twitch.tv` — optional channel check and token validation via the official Twitch API.
- Remote code: No.
