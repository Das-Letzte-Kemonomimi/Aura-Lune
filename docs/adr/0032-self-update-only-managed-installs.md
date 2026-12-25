# ADR 0032: The app updates itself only where it owns the installation

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The app ships in several formats. System packages are updated by the package manager, and Flatpak by Flatpak. The WebView is not allowed to contact GitHub.

## Decision

The Rust host checks for releases and installs them only for the AppImage set up by the installer script and for writable Windows installs. Other formats get a notice, and Flatpak does not check at all. An update without a SHA-256 checksum is refused, and nothing is downloaded until the user agrees.

## Consequences

- The app does not overwrite files that a package manager owns.
- Users of the portable Linux archive update by hand.
- A release published without checksums cannot be installed from inside the app.

## Sources

- **Files**: `src-tauri/src/updater/mod.rs`, `src-tauri/src/updater/install.rs`, `src-tauri/src/setup/update_checker.rs`, `src-tauri/AGENTS.md` (Updater)
- **Commits**: `ab9f86a` (off inside Flatpak); `a84630b` (Windows installs); `1333fe2` (Windows updates applied on quit); Introducing commit: not in the available history (shallow clone).
