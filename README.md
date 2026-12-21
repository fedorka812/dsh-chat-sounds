# DSH Chat sounds

[Русский](README.ru.md) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/fedorka812/dsh-chat-sounds/issues)

**Know when a chat needs you — without opening it.**

A [DSH] plugin that plays short, locally synthesized chimes for chat events, marks busy chats in the sidebar, and keeps a status lamp on the collapsed-sidebar button.

![DSH Chat sounds](docs/banner.svg)

## What it does

| Event | Sound (default) | What it means |
|---|---|---|
| Needs your answer | rising two-note chime | a chat has a pending question or approval |
| Task finished | three-note arpeggio | a turn ended with `completed` |
| Error | falling low notes | a turn ended with `error` or `max-tokens` |
| Chat started working | short pop | a chat began a turn |
| Turn stopped | soft descending pair | a turn was cancelled — clearly not a success |

Blocked, interrupted and forked turns stay silent. All sounds are synthesized in the browser with the Web Audio API: no audio files, no network requests, no telemetry.

### Sidebar markers

Every chat row gets a small moving marker beside its timestamp:

- **Warm expanding halo** — waits for your answer or approval.
- **Blue rotating arc** — working right now.
- **Faint pulsing ring** — finished with an error.

The row also gets a tinted left edge in the same colour, which stays visible while the pointer hovers the row. Idle chats get no extra marker; the built-in status dot keeps its own meaning.

### Collapsed-sidebar lamp

Collapse the sidebar and a lamp appears on the corner of the expand button:

| Lamp | Meaning |
|---|---|
| Amber, pulsing | some chat waits for your answer or approval |
| Red, pulsing | some chat finished with an error |
| Blue | some chat is working |
| Green | some chat finished and is unread |

One lamp reports the most important state across all chats. It disappears while the sidebar is expanded, because the per-row markers are already visible there.

### Sound settings

- **Left-click** the speaker button in the composer toolbar to mute or unmute.
- **Right-click** it to open the settings panel: enable/disable, volume 0–100 %, and a separate timbre for each of the five events (`Classic`, `Bell`, `Pop`, `Soft`, `Silent`) with a preview button.
- Settings are stored in this browser; **Reset** restores the defaults. `Escape` or a click outside closes the panel.

## Install

Requires **[DSH] 0.3.0-rc.4 or newer** (declared in `engines.dsh`).

### From GitHub

```sh
dsh plugin --profile web add github:fedorka812/dsh-chat-sounds
```

Then restart the DSH window or reload it (`Ctrl+R`).

### From a local clone

```sh
git clone https://github.com/fedorka812/dsh-chat-sounds.git
dsh plugin --profile web add ./dsh-chat-sounds
```

Or, inside the DSH UI: **Plugins → Add plugin** and point it at the cloned directory.

### From the DSH Discover tab

Add the plugin's own index source to the Discover tab:

```
https://raw.githubusercontent.com/fedorka812/dsh-chat-sounds/main/index.json
```

The index is [format 1](https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market) and pins this repository at a commit.

## Use

After installation, DSH loads the plugin for every profile where the bundle is enabled. No configuration is required.

- **Mute / unmute:** left-click the speaker button in the composer toolbar.
- **Configure:** right-click that button.
- **Disable completely:** turn the bundle off in **Plugins**.

The first sound after opening the window may wait for the first click or keypress: browsers block audio until a page receives a user gesture. The plugin creates its audio context eagerly and retries it on focus and visibility changes, so this is rare in the desktop app.

## Troubleshooting

Open the browser console in the DSH window:

| Command | Effect |
|---|---|
| `__dshChatSounds.play('complete')` | play a scenario (`attention`, `complete`, `error`, `started`, `stopped`) |
| `__dshChatSounds.preview('error', 'bell')` | audition a timbre |
| `__dshChatSounds.setSettings({ muted: false })` | change the same settings as the panel |
| `__dshChatSounds.getSettings()` | read current settings |
| `__dshChatSounds.dump()` | list the last notification decisions |
| `__dshChatSounds.history()` | the same as objects |

If a sound is ever missing, `dump()` shows whether the scenario was announced, deduplicated as a duplicate, or queued because the audio context was suspended.

### Compatibility

Built and tested against **DSH 0.3.0-rc.4** in the desktop app. It relies on the client slots `conversation.input.right`, `conversation.composer.dock`, `sidebar.session.row.trailing`, `shell.overlay` and the standard `useSessionStatus`, `useSession` and `useConversation` hooks. DSH is a developer preview; a future release may change these.

## Development

```
dsh-chat-sounds/
├── client.js          # the whole client: sounds, markers, lamp, settings panel
├── index.js           # host half (empty; kept for the bundle)
├── cordis.patch.yml   # inserts the plugin row
├── package.json       # bundle manifest, engines.dsh
├── locale/            # display metadata (en, ru)
├── index.json         # DSH plugin market index (format 1)
├── docs/banner.svg    # README illustration
└── scripts/validate-index.mjs
```

There is no build step: `client.js` is the source. Check it with `node --check client.js` and validate the index with `npm run validate`.

## License

[MIT](LICENSE) © 2026 fedorka812

The [DSH] name and logo belong to their respective owners. This is a community plugin, not an official DeepSeek package.

[DSH]: https://github.com/deepseek-ai/deepseek-harness
