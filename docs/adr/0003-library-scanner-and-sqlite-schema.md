# ADR 0003: SQLite database schema, incremental library scanner and cover art hierarchy

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Context**: The application needs a high-performance local music library (Artists, Albums, Tracks) that copes with large collections (tens of thousands of files), with incremental scanning, metadata extraction and loading of local album art.

---

## 1. Database engine and migrations (SQLite + sqlx)

### Decision
- Use an embedded **SQLite** database through the `sqlx` library (asynchronous `SqlitePool` connection pool).
- A relational schema with indexes:
  - `tracks`: identifier, absolute path, title, artist, album artist, foreign key to `albums`, disc/track number, duration in ms, format, sample rate, channels, bit depth, file size and modification time (mtime).
  - `albums`: identifier, title, album artist, release year, path to the cover in the cache or on disk.
  - `artists`: identifier, name.
  - `playback_bookmarks`: remembers the position per track for resuming playback.
  - `dsp_presets`: DSP presets (global, per album or per track).
- Indexes on: `tracks(path)` (unique), `tracks(album_id)`, `tracks(artist)`, `albums(title, album_artist)`.

---

## 2. Incremental library scanning

### Problem
Reading full headers and ID3/Vorbis tags for thousands of files on every launch would block I/O and the CPU.

### Decision
- The scanner checks file system metadata: `path`, `file_size` and `mtime` (last modification time).
- If a file with the given path is in the database and its `mtime` and `file_size` are identical, it is skipped immediately (the check takes microseconds).
- Only new or modified files go through full tag parsing by the `lofty` library.
- Files deleted from disk are detected and removed from the library index.

---

## 3. Metadata extraction and cover art hierarchy

### Decision
1. We use the pure-Rust `lofty` library to read tags (FLAC, MP3, OGG, Opus, WAV, M4A).
2. **Local cover art priority**:
   - **Step 1**: Check for embedded art (embedded picture / APIC / METADATA_BLOCK_PICTURE) in the audio file. If present, it is saved to the application's cache directory (`~/.cache/auralune/covers/<hash>.jpg`).
   - **Step 2**: Look for image files in the same directory as the track: `cover.jpg`, `cover.png`, `folder.jpg`, `folder.png`, `front.jpg`.
   - **Step 3**: If there is no local art, mark the cover as missing (placeholder / ready to be fetched from the Cover Art Archive in Stage 4).
