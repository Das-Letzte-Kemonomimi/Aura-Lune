# ADR 0021: Operating system code sits behind platform modules

- **Status**: Accepted
- **Date**: 2026-12-22
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

Aura-Lune was written for Linux. Windows support needed other code for audio devices, media keys, stored passwords, dialogs and updates.

## Decision

1. Application logic in the Tauri host contains no operating system checks. Differences sit behind a module with a Linux and a Windows file that offer the same functions.
2. A trait is used only where there is state, a fallback at run time or a need for test doubles, for example media controls and stored secrets.
3. Rules that are pure logic, such as path safety, take the operating system as a value, so Linux can test the Windows rules.
4. The page asks which capabilities exist instead of checking the system name.

- **Why**: stated in the Windows plan. Scattered checks are hard to read and make it easy to break the other system, while one large platform service would add needless indirection.

## Consequences

- A new system-dependent feature needs a Linux and a Windows version behind the same functions, even if one of them does nothing.
- Some Linux features (Bluetooth codecs, sound card profiles, Waybar) are reported as unsupported on Windows.
- On Windows, Rubber Band and SoundTouch are separate DLLs that the installer must ship, because the `vcpkg` build of Rubber Band rejects static linking.
- The rule covers the host. Some crates still contain small checks outside such modules, for example in `library`, `downloads` and `domain`.
- The same plan ended the rolling development builds, so only stable releases from `main` are published. The stated reason is the cost of a second update channel and build cache.

## Evidence

- [`docs/developer/plans/windows-support.md`](../../docs/developer/plans/windows-support.md) (sections 1 and 2), [`src-tauri/src/platform/mod.rs`](../../src-tauri/src/platform/mod.rs), [`crates/desktop-integration/src/media_controls/mod.rs`](../../crates/desktop-integration/src/media_controls/mod.rs), [`crates/domain/src/paths.rs`](../../crates/domain/src/paths.rs), [`crates/library/src/mounts.rs`](../../crates/library/src/mounts.rs), [`src/utils/platform.ts`](../../src/utils/platform.ts), [`skills/audio/audio-dsp-change/SKILL.md`](../../skills/audio/audio-dsp-change/SKILL.md), [`src-tauri/AGENTS.md`](../../src-tauri/AGENTS.md) ("Cross-Platform Boundary & Plugins")
- [`a84630b4`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/a84630b4077adff53a2b874d46bf585fd7ddf70c) (2026-12-22): adds the plan, the modules and Windows support
- [`bb3a46d0`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/bb3a46d0e1f3497366125fb95aa524f0a92d8040) (2026-12-22): links the Windows DSP libraries dynamically
