# ADR 0019: Keep fast-changing state out of React state

- **Status**: Accepted. The Zustand and TanStack Query boxes in `docs/architecture.md` do not describe the code: neither is a dependency.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The backend sends the position about 20 times a second. Holding it in top-level React state would render the whole app at that rate.

## Decision

Position, volume, messages, countdowns and download progress live in small external stores that only the components showing them subscribe to. App contexts receive a status only when something structural changes. Why in-house stores were chosen over a state library: **rationale unknown**.

## Consequences

- Uninterrupted playback does not re-render the app.
- Reading `status.position_ms` or `status.volume` directly is a bug, because those copies go stale.
- A new status field must state how it is compared, or the code does not compile.

## Sources

- **Files**: `src/state/livePlayback.ts`, `src/state/volatileStores.ts`, `src/state/statusCommit.ts`, `package.json`
- **Commits**: `c138e72` (moves messages, countdown and downloads into stores); Introducing commit of `livePlayback`: not in the available history (shallow clone).
