# ADR 0018: The backend, not the UI, drives playback

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The GStreamer bus used to be drained only when the frontend asked for the status. A WebView that was hidden in the tray or throttled therefore stopped playback from moving to the next track.

## Decision

A ticker thread in the Tauri host is the only consumer of the engine bus. It advances the queue, caches the status and pushes events to the UI. Commands read the cached snapshot and never drain the bus.

## Consequences

- Playback continues whatever state the window is in.
- The UI is a follower: it polls only as a fallback when events stop.
- The event rate can drop for a background window, but A-B loops and the last seconds of a track must keep every tick.

## Sources

- **Files**: `src-tauri/src/setup/playback_ticker.rs`, `src-tauri/AGENTS.md` (Playback & state)
- **Commits**: `a44814b` (introduces the ticker); `ae660d0` (only the ticker drains the bus); `4ec04fb` (status events only on change); `46ba4c2` (event rate follows window visibility)
