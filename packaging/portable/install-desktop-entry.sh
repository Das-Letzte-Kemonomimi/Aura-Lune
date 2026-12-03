#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Auralune portable: install-desktop-entry.sh [--uninstall]
#
# Adds (or removes) an app-menu entry for this unpacked Auralune folder.
# Rootless: writes one file under ~/.local/share/applications. The entry points
# at this folder by absolute path, so run it again after moving the folder.
# ==============================================================================

# Logical path (no readlink -f): when run through a stable symlink such as
# /opt/auralune -> /opt/auralune-X.Y.Z-x86_64, the entry keeps pointing at the
# symlink and survives updates.
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$APPS_DIR/auralune-portable.desktop"

refresh_menu() {
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
    fi
}

if [[ "${1:-}" == "--uninstall" ]]; then
    rm -f "$DESKTOP_FILE"
    refresh_menu
    echo "Removed the Auralune (Portable) menu entry."
    exit 0
fi

if [[ -n "${1:-}" ]]; then
    echo "Usage: $0 [--uninstall]" >&2
    exit 2
fi

if [[ ! -x "$APP_DIR/auralune" ]]; then
    echo "Launcher not found next to this script ($APP_DIR/auralune)." >&2
    exit 1
fi

# Largest bundled icon first; .DirIcon (the AppImage's own icon) as the fallback.
ICON="audio-x-generic"
for candidate in \
    "$APP_DIR"/usr/share/icons/hicolor/512x512/apps/*.png \
    "$APP_DIR"/usr/share/icons/hicolor/256x256/apps/*.png \
    "$APP_DIR/.DirIcon"; do
    if [[ -f "$candidate" ]]; then
        ICON="$candidate"
        break
    fi
done

mkdir -p "$APPS_DIR"
cat >"$DESKTOP_FILE" <<ENTRY
[Desktop Entry]
Name=Auralune (Portable)
GenericName=Music Player
Comment=Poweramp & foobar2000 inspired Linux music player with anime aesthetics and real-time DSP
Exec="$APP_DIR/auralune" %U
Icon=$ICON
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Player;
MimeType=audio/flac;audio/mpeg;audio/ogg;audio/opus;audio/x-wav;audio/aac;audio/m4a;audio/x-m4a;
StartupNotify=true
StartupWMClass=auralune
ENTRY

refresh_menu
echo "Added Auralune (Portable) to your app menu: $DESKTOP_FILE"
