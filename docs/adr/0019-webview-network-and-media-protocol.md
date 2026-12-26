# ADR 0019: Network requests belong in Rust, and media URLs carry no file paths

- **Status**: Accepted
- **Date**: 2026-11-22 (content security policy), 2026-11-27 (media protocol)
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

The WebView had no content security policy (`"csp": null`). Covers and wallpapers reached the page as large base64 `data:` text.

## Decision

1. A strict content security policy applies. Scripts load only from the app, and page code can connect only to the app itself. Requests to online services are made in Rust.
2. The page loads covers, wallpapers and the Recap soundtrack through our own `auralune-media` protocol. Its URLs name a database ID, a content hash, a provider's cover ID or "the current cover", never a file path.

- **Why the policy**: the commit is marked as a security fix, but no specific threat is given. Rationale otherwise unknown.
- **Why the protocol**: stated in the 2.0.0 changelog: less memory and a faster album grid.
- **Why IDs and hashes instead of paths**: `AGENTS.md` treats paths from the page as untrusted, but neither commit gives this as the reason. Rationale unknown.

## Consequences

- Each new online service needs a Rust command. The policy must not be loosened instead, and tests guard it.
- The app implements what a web server normally provides: caching headers, byte ranges and size limits.
- On Linux, songs (up to 128 MB) and video wallpapers are sent in one piece instead of 2 MB chunks. WebKitGTK takes the first chunk for the whole file, so a larger song stops early.
- Windows uses a different origin (`https://auralune-media.localhost`), so the address must never be hard-coded.
- **Exception**: images may still load from any `https:` address. The cover picker shows remote thumbnails this way, so the page is not fully cut off from the network.

## Evidence

- [`src-tauri/tauri.conf.json`](../../src-tauri/tauri.conf.json), [`src-tauri/tests/it/security_config_test.rs`](../../src-tauri/tests/it/security_config_test.rs), [`src-tauri/src/media_protocol/mod.rs`](../../src-tauri/src/media_protocol/mod.rs), [`src-tauri/src/media_protocol/routes.rs`](../../src-tauri/src/media_protocol/routes.rs), [`src-tauri/src/media_protocol/range.rs`](../../src-tauri/src/media_protocol/range.rs), [`src/utils/mediaUrl.ts`](../../src/utils/mediaUrl.ts), [`src/components/modals/CoverArtPickerModal.tsx`](../../src/components/modals/CoverArtPickerModal.tsx), [`src/data/changelog/releases/2.0.0.json`](../../src/data/changelog/releases/2.0.0.json), [`AGENTS.md`](../../AGENTS.md) ("Security")
- [`6ffdb3ec`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/6ffdb3ec1a14f98fbc453358bced4d7c06ea2fce) (2026-11-22): adds the policy
- [`ae59e6f4`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/ae59e6f4fc89eaab4ef916fa1cd4a52cf7b2969d) (2026-11-27): serves covers through the protocol
- [`3cd4c828`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/3cd4c82851b3e54dcd71d72aaeeaa00d9e264600) (2026-11-27): serves wallpapers through the protocol
- [`0c13a740`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/0c13a7405ef3db0b7b837ca536a96d01d7c3a250) (2026-12-24): sends video wallpapers whole on Linux
- [`e2812ee1`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/e2812ee1f690f37630cd82ed823154cd253e69a6) (2026-12-24): does the same for songs
