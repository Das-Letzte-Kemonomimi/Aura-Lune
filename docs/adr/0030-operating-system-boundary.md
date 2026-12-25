# ADR 0030: Keep operating-system code behind a boundary

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

Windows support was added to an app written for Linux. The plan rejects two extremes: OS checks scattered through business logic, which are hard to read and make it easy to break the other system, and one large platform interface.

## Decision

Application logic contains no OS checks. Differences sit behind a trait when there is state or a run-time fallback (media controls, secrets), and otherwise behind a module with one file per system. The UI asks which capabilities exist. On Windows the DSP libraries are linked dynamically, because the vcpkg port of Rubber Band does not allow static builds.

## Consequences

- Rules for both systems can be unit-tested on Linux.
- Some features exist on one system only and do nothing on the other, such as the Waybar and control-socket integration.
- The Windows package must ship the DSP libraries next to the program.

## Sources

- **Files**: `src-tauri/src/platform/mod.rs`, `crates/desktop-integration/src/lib.rs`, `docs/developer/plans/windows-support.md`
- **Commits**: `a84630b` (Windows support and the boundary); `bb3a46d` (static to dynamic libraries)
