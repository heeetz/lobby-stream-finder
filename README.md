# Lobby Stream Finder

**English** · [Русский](README.ru.md) · [Українська](README.uk.md)

[![Download for Firefox](https://img.shields.io/badge/Firefox-download-FF7139)](https://github.com/heeetz/lobby-stream-finder/releases/latest)
[![Chrome](https://img.shields.io/badge/Chrome-ZIP-4285F4)](https://github.com/heeetz/lobby-stream-finder/releases/latest)

A Firefox and Chrome extension: open a CS2 match room on FACEIT and get the Twitch channels of all ten players in one click. Made for streamer moderators: the `w/ @teammates vs/ @opponents` line is ready to copy.

Not affiliated with FACEIT, Twitch or Valve.

## Features

- **Both teams at once.** Lookup by permanent FACEIT ID and SteamID, not by the lobby nickname.
- **Sources:** the FACEIT profile and the linked Steam profile. If the Steam page fails to load, the extension checks the public Steam description via XML. Private profiles, network errors and partial checks are shown separately. A link found in an in-game nickname stays a candidate until you confirm it.
- **Moderator format.** Mark the streamer with ☆ and copy `w/ @teammates vs/ @opponents`. The choice carries over to the next lobbies.
- **Channel check (optional).** Through the official Twitch API with your own Client ID: followers, LIVE, non-existent channels are struck out.
- **Manual links** and excluding players from the copy. Source and check date are under “Details”.
- **Settings inside the popup.** Press ⚙ to pick the language (Українська, Русский or English), set the copy prefixes or connect Twitch. The back arrow or Esc returns to the match with your player selection intact.

## Install

**Firefox 140+:** open the `.xpi` in the [latest release](https://github.com/heeetz/lobby-stream-finder/releases/latest) and confirm. It is signed by Mozilla and updates automatically.

**Chrome / Edge / Brave:** unzip `-chrome.zip` into a permanent folder → `chrome://extensions` → “Developer mode” → “Load unpacked”. To update, unzip the new ZIP into the same folder and press ⟳.

Reload the FACEIT tab (F5) after installing.

## Data

Cookies and passwords are never read. FACEIT requests run from your open tab, Steam requests are anonymous. Settings, manual links and the Twitch token (if connected) stay in your browser only. No analytics, no developer servers.

---

[Releases](https://github.com/heeetz/lobby-stream-finder/releases) · [Privacy](docs/privacy.md) · [Development](docs/development.md) · [MIT](LICENSE)
