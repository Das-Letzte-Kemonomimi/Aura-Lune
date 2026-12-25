# ADR 0026: Serve media to the WebView through a private protocol

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The WebView has to show covers and wallpapers and play a few audio and video files. These were previously embedded as base64 text. The commits that replaced this are marked as performance work but explain no further. Why addresses must not contain paths: **rationale unknown**.

## Decision

The host serves media over its own `auralune-media` protocol. Addresses carry only database ids or content hashes, never file paths. How much is sent per request depends on the platform: Linux gets songs and videos up to a size limit in full, because WebKitGTK mistakes a partial answer for the whole file. Windows gets small chunks.

## Consequences

- The content security policy can keep `asset:` and plain `http:` closed.
- On Linux one request can hold up to 128 MiB in memory, and a larger song plays only its first chunk.
- Code and tests must not hardcode the address, because it differs between Linux and Windows.

## Sources

- **Files**: `src-tauri/src/media_protocol/mod.rs`, `src-tauri/src/media_protocol/range.rs`, `src-tauri/tauri.conf.json`, `docs/developer/tauri-commands.md`
- **Commits**: `ae59e6f` (covers); `3cd4c82` (wallpapers); `b82c0c5` (chunked answers); `0c13a74` (whole videos on Linux); `e2812ee` (whole songs on Linux)
