# ADR 0034: Add a portable archive and a Flatpak to the Linux packages

- **Status**: Accepted. Extends ADR 0009.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The AppImage needs FUSE, which not every system has. Why Flatpak was added: **rationale unknown**.

## Decision

The portable `.tar.gz` is the verified AppImage unpacked and packed again, not a separate build. The Flatpak is built from source with its own copies of the DSP libraries, and users build it themselves: it is not on Flathub.

## Consequences

- The portable archive contains the same program and libraries as the AppImage.
- The Flatpak needs its own handling in the app: updates, icons, file access and browser cookies all behave differently.
- The Flatpak is not a release asset, so releases do not cover it.

## Sources

- **Files**: `packaging/portable/build-portable.sh`, `packaging/portable/README.txt`, `packaging/flatpak/README.md`
- **Commits**: `a6fbd4e` (portable archive); `ab9f86a` (Flatpak)
