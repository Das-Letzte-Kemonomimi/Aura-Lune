# ADR 0015: The Rust backend drives playback, not the web page

- **Status**: Accepted
- **Date**: 2026-11-22
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

The GStreamer bus reports the end of a track, loops and errors. It used to be read only when the web page called `get_status`. A page that was hidden in the tray or throttled by the WebView stopped calling, so playback stopped after the current track.

## Decision

One backend thread, the playback ticker, is the only code that reads the engine bus. It moves to the next track, records listening time, updates the desktop media controls and sends the status to the page as events. The page does not poll to keep playback going, and playback must never depend on the page.

- **Why the backend**: stated in the module and in the commit's changelog entry (the problem above).
- **Why a thread that ticks, and not a GStreamer bus watch**: rationale unknown.

## Consequences

- Tracks advance and statistics are counted while the window is hidden.
- The backend decides how often the page hears about the position. A hidden window gets one status per second.
- **Exception**: the page itself still performs the jump of an A-B loop, the practice metronome and the sleep timer at the end of a track. The ticker therefore sends every tick in those cases, even to a hidden window.
- The page still polls `get_status` as a fallback, only while it is visible and events have stopped.

## Evidence

- [`src-tauri/src/setup/playback_ticker.rs`](../../src-tauri/src/setup/playback_ticker.rs), [`src-tauri/src/commands/playback/status.rs`](../../src-tauri/src/commands/playback/status.rs), [`src/hooks/usePlaybackStatusSync.ts`](../../src/hooks/usePlaybackStatusSync.ts), [`src-tauri/AGENTS.md`](../../src-tauri/AGENTS.md) ("Playback & state")
- [`a44814bd`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/a44814bd6548504a4a435e06d03e7cbf4cfa8cd2) (2026-11-22): adds the ticker and its reason
- [`1855f17f`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/1855f17f72e47dc1c22be2b5fe528e5f4ba4ffbb) (2026-12-23): sends the position apart from the full status
- [`46ba4c2b`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/46ba4c2b8482b949621c87ad1e52edc625dc6536) (2026-12-24): slows the events for background and hidden windows
