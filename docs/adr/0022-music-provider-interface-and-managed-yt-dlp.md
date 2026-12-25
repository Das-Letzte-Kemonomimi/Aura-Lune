# ADR 0022: Streaming sources share one interface, and yt-dlp is downloaded, not bundled

- **Status**: Accepted
- **Date**: 2026-12-07 (interface), 2026-12-09 (yt-dlp)
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

The app plays music from YouTube Music, Navidrome and Jellyfin. YouTube needs `yt-dlp`, an external program, and `yt-dlp` needs a JavaScript runtime such as Deno. The packages first included `yt-dlp`. That was reversed two days later, before it reached a stable release.

## Decision

1. Every source implements the `MusicProvider` trait and is reached through a registry. Writing back to a user's own server is a separate, optional trait, `ServerSync`.
2. No package contains `yt-dlp` or Deno. The user installs them with one click in Settings, and the app downloads them from GitHub, verifies the checksum and keeps its own copies up to date. If the app has no copy, it uses the one installed on the system.

- **Why one interface**: stated in the module: the host and the page stay independent of how each source works.
- **Why `yt-dlp` is no longer bundled**: rationale unknown. The commits describe the change, not the reason.

## Consequences

- A new source needs an implementation of the trait, and it reports through capability flags what it can do.
- YouTube playback and import from a URL do not work until `yt-dlp` is installed. The app reports a missing tool and points to Settings.
- `yt-dlp` can be updated without a release of Aura-Lune.
- The app is responsible for downloading and checking executable files safely.
- `yt-dlp` is not trusted with paths. The app ignores the user's own `yt-dlp` settings when it streams or downloads, and accepts a returned file only inside the expected folder.

## Evidence

- [`crates/providers/src/provider.rs`](../../crates/providers/src/provider.rs), [`crates/providers/src/sync.rs`](../../crates/providers/src/sync.rs), [`crates/providers/src/lib.rs`](../../crates/providers/src/lib.rs), [`crates/providers/src/youtube/ytdlp.rs`](../../crates/providers/src/youtube/ytdlp.rs), [`src-tauri/src/commands/tools/mod.rs`](../../src-tauri/src/commands/tools/mod.rs), [`src-tauri/src/commands/tools/install.rs`](../../src-tauri/src/commands/tools/install.rs), [`src-tauri/src/commands/tools/auto_update.rs`](../../src-tauri/src/commands/tools/auto_update.rs), [`docs/developer/tauri-commands.md`](../../docs/developer/tauri-commands.md) ("External tools")
- [`d5043b7f`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/d5043b7f96705219cb4e65055a1bfbb39a1fb209) (2026-12-07): adds the interface, the three sources and the bundled `yt-dlp`
- [`a0f94cc6`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/a0f94cc6e2b14a40d40312ad4e95da5d406b39eb) (2026-12-09): lets the app install and update `yt-dlp` and Deno
- [`6254c5b9`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/6254c5b990a54199bc2bc184a24cc17614e24b72) (2026-12-09): removes `yt-dlp` from the packages
- [`cdc33760`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/cdc337601c58a0dfea775695d8fb35018294176a) (2026-12-10): adds `ServerSync`
- [`39813921`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/39813921b029e9917ee880318dce17ca4c84d2b1) (2026-12-09): ignores user settings and checks returned paths
