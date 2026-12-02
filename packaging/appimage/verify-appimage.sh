#!/usr/bin/env bash
set -euo pipefail

# Verifies that a built .AppImage is a real Auralune bundle rather than a
# linuxdeploy/appimagetool helper binary from target/release/bundle/appimage/tools/.

if [[ $# -ne 1 ]]; then
    echo "Usage: $0 <path-to-AppImage>" >&2
    exit 1
fi

APPIMAGE="$(readlink -f "$1")"
if [[ ! -f "$APPIMAGE" ]]; then
    echo "::error::AppImage file not found: $1" >&2
    exit 1
fi

MAGIC="$(od -An -tx1 -N4 "$APPIMAGE" | tr -d ' \n')"
if [[ "$MAGIC" != "7f454c46" ]]; then
    echo "::error::Not a valid ELF AppImage (magic=$MAGIC): $APPIMAGE" >&2
    exit 1
fi

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

TARGET_BIN="$APPIMAGE"
if [[ ! -x "$TARGET_BIN" ]]; then
    TARGET_BIN="$WORKDIR/check.AppImage"
    cp "$APPIMAGE" "$TARGET_BIN"
    chmod +x "$TARGET_BIN"
fi

# Extract only the entrypoints/metadata we inspect (works without FUSE).
(
    cd "$WORKDIR"
    for pattern in \
        "AppRun" \
        "usr/bin/auralune-desktop" \
        "usr/share/applications/Auralune.desktop" \
        "usr/bin/appimagetool" \
        "usr/bin/linuxdeploy"; do
        "$TARGET_BIN" --appimage-extract "$pattern" >/dev/null 2>&1 || true
    done
)

ROOT="$WORKDIR/squashfs-root"
if [[ -e "$ROOT/usr/bin/appimagetool" || -e "$ROOT/usr/bin/linuxdeploy" ]]; then
    echo "::error::Refusing bundler tool AppImage instead of Auralune: $APPIMAGE" >&2
    exit 1
fi

if [[ ! -x "$ROOT/AppRun" ]]; then
    echo "::error::AppImage missing executable AppRun: $APPIMAGE" >&2
    exit 1
fi

if [[ ! -x "$ROOT/usr/bin/auralune-desktop" ]]; then
    echo "::error::AppImage missing executable usr/bin/auralune-desktop: $APPIMAGE" >&2
    exit 1
fi

DESKTOP_FILE="$ROOT/usr/share/applications/Auralune.desktop"
if [[ ! -f "$DESKTOP_FILE" ]] || ! grep -q "^Exec=auralune-desktop$" "$DESKTOP_FILE"; then
    echo "::error::AppImage missing valid Auralune.desktop entry: $APPIMAGE" >&2
    exit 1
fi

echo "Verified Auralune AppImage payload: $(basename "$APPIMAGE")"
