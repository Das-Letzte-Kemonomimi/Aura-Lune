# ADR 0005: Linux desktop integration through the MPRIS 2.2 standard on D-Bus

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Context**: The Auralune player must integrate with the Linux desktop environment (KDE Plasma Media Controller, GNOME Shell, Waybar/Hyprland, command-line tools such as `playerctl`) and support hardware media keys on keyboards and headphones.

---

## 1. Technology choice

The available D-Bus integration solutions in the Rust ecosystem were examined:

1. **Manual implementation with libdbus / zbus**:
   - Gives full flexibility, but requires tedious definition of D-Bus introspection XML signatures and manual mapping of the `org.mpris.MediaPlayer2` and `org.mpris.MediaPlayer2.Player` properties.
2. **The `mpris-server` library (based on `zbus`, with asynchronous Tokio support)**:
   - A dedicated, mature implementation of the full MPRIS v2.2 specification.
   - Supports strongly typed metadata (`mpris:trackid`, `xesam:title`, `xesam:artist`, `xesam:album`, `mpris:length`, `mpris:artUrl`).
   - Automatically generates and emits the D-Bus signals `PropertiesChanged` and `Seeked`.
   - Ensures full compliance with the freedesktop.org specification.

---

## 2. Decision

1. We create a dedicated module **`crates/desktop-integration`** that depends on `mpris-server = "0.10"` (with support for the `tokio` runtime).
2. D-Bus service name: `org.mpris.MediaPlayer2.auralune`.
3. Object path: `/org/mpris/MediaPlayer2`.
4. Two-way architecture:
   - **D-Bus -> Audio Engine**: events from the system panel or `playerctl` (e.g. `play`, `pause`, `play_pause`, `stop`, `seek`, `set_volume`) are delegated directly to `AudioEngine`.
   - **Audio Engine -> D-Bus**: the player state (`PlaybackState::Playing`, `Paused`, `Stopped`), the current position, the volume and the metadata of the active track are synchronised and emitted as D-Bus `PropertiesChanged` signals.
5. Safety and consistency:
   - In line with the overriding rule in `AGENTS.md`, the MPRIS state always reflects the real state of the backend (`audio-engine`), not the frontend's assumptions.
