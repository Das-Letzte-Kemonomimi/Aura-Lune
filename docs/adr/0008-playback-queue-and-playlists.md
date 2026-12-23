# ADR 0008: Playback queue and playlist management

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Context**: MVP requirement: full playback queue support (`play/pause/stop/next/previous/queue`), loop modes (`LoopMode`: None, Track, Queue), random playback (`Shuffle`), playlist management in the SQLite database, and synchronisation with the D-Bus MPRIS 2.2 interface.

---

## 1. Queue architecture (Domain Model)

1. **The `PlaybackQueue` structure**:
   - Pure, stateless domain logic in `crates/domain/src/queue.rs`:
     - `items: Vec<QueueItem>` – ordered list of items,
     - `current_index: Option<usize>` – pointer to the active track,
     - `loop_mode: LoopMode` – `None`, `Track` (loop one track), `Queue` (loop the whole queue),
     - `shuffle: bool` – random playback order based on a deterministic permutation of indexes, `shuffle_order`.
2. **`next` and `previous` navigation**:
   - `next()`:
     - With `LoopMode::Track`: repeats the current track from the beginning.
     - In `Shuffle` mode: moves to the next index in `shuffle_order`.
     - In sequential mode: increments `current_index`. If the end is reached and `LoopMode::Queue` is active, it returns to the start of the queue (index 0).
   - `previous()`:
     - Goes back to the previous track or (if playback has lasted > 3 seconds) resets the position of the current track.

---

## 2. SQLite database (Playlists and queue)

1. The `playlists` table:
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`,
   - `name TEXT NOT NULL UNIQUE`,
   - `created_at INTEGER NOT NULL`.
2. The `playlist_tracks` table:
   - An N:M relation that preserves order (`position INTEGER`).
   - Cascading delete when a playlist is deleted (`ON DELETE CASCADE`).
3. The `queue_state` table:
   - Persists the queue contents between program sessions.

---

## 3. Integration with the audio engine and MPRIS

- `AudioEngine` has direct access to `PlaybackQueue`.
- Detecting the `PlayerEvent::Eos` (End of Stream) signal automatically moves to the next track in the queue (`play_next()`).
- The D-Bus MPRIS events `Next` and `Previous` call the queue engine's methods and notify the desktop environment (KDE/GNOME).
