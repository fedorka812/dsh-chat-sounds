# Changelog

All notable changes to **DSH Chat sounds** are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.3.1] — 2026-12-21

### Fixed
- Sounds now survive a client hot-reload. The Web Audio graph is kept on `window.__dshChatSoundsRuntime` and reused by the next module instance instead of closing into a suspended context.
- A second, React-driven watcher for the open chat (standard slot hooks) backs up the Session-log watcher; both paths meet in one dedupe point.
- Newly attached Session bindings are watched without waiting for a status change.
- A late `dispose()` from an older module instance can no longer close the audio graph owned by a newer one.

### Added
- `__dshChatSounds.dump()` and `__dshChatSounds.history()` for diagnosing a missed sound.
- Periodic reconciliation of Session bindings.

## [1.3.0] — 2026-12-20

### Added
- Collapsed-sidebar status lamp (amber waiting, red failed, blue working, green unread).
- Sound for a chat starting work and a separate sound for a stopped turn.
- Right-click settings panel: volume, per-event timbre, preview, reset. Preferences persist in `localStorage`.
- Four timbres: Classic, Bell, Pop, Soft, plus Silent.
- Diagnostics API `__dshChatSounds`.

## [1.2.0] — 2026-12-20

### Added
- Session-row markers: warm pulsing halo for attention, blue rotating arc for working chats, faint ring for failures.
- Row tint via `:has()` with reduced-motion support.

## [1.1.1] — 2026-12-20

### Fixed
- Completion is read from the durable `turn/end` event instead of the Chat timeline.
- Audio context is created eagerly and woken on focus and visibility changes; the latest blocked sound is held for up to a minute.

## [1.1.0] — 2026-12-20

### Added
- Sounds for background chats, not only the open one.
- Mute button in the composer toolbar.
- Completion fallback through the Session status table with deduplication.

## [1.0.0] — 2026-12-19

### Added
- First release: synthesized chimes for attention, completed turns and errors.
- Web Audio only; no audio files, no network requests.
