#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Auralune: build-portable.sh <AppImage> <out-dir> <version>
#
# Turns a verified Auralune AppImage into a portable tarball that runs on any
# Linux distribution without FUSE: the AppImage payload (AppRun + bundled
# WebKit/GStreamer libraries) is extracted and packed as
#   <out-dir>/auralune-<version>-x86_64.tar.gz
# with a top-level `auralune` launcher, an optional desktop-entry helper and a
# short README.
# ==============================================================================

usage() {
    echo "Usage: $0 <path-to-AppImage> <out-dir> <version>" >&2
    exit 2
}

[[ $# -eq 3 ]] || usage

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPIMAGE="$(readlink -f "$1")"
OUT_DIR="$2"
VERSION="$3"

if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
    echo "::error::Invalid version: $VERSION" >&2
    exit 2
fi

if [[ ! -f "$APPIMAGE" ]]; then
    echo "::error::AppImage file not found: $1" >&2
    exit 1
fi

MAGIC="$(od -An -tx1 -N4 "$APPIMAGE" | tr -d ' \n')"
if [[ "$MAGIC" != "7f454c46" ]]; then
    echo "::error::Not a valid ELF AppImage (magic=$MAGIC): $APPIMAGE" >&2
    exit 1
fi

NAME="auralune-${VERSION}-x86_64"
mkdir -p "$OUT_DIR"
TARBALL="$(cd "$OUT_DIR" && pwd)/${NAME}.tar.gz"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

# A copy keeps the source untouched and guarantees the exec bit.
cp "$APPIMAGE" "$WORKDIR/source.AppImage"
chmod +x "$WORKDIR/source.AppImage"

echo "--> Extracting $(basename "$APPIMAGE") (no FUSE needed)..."
(cd "$WORKDIR" && ./source.AppImage --appimage-extract >/dev/null)
rm -f "$WORKDIR/source.AppImage"

ROOT="$WORKDIR/$NAME"
mv "$WORKDIR/squashfs-root" "$ROOT"

for required in AppRun usr/bin/auralune-desktop; do
    if [[ ! -x "$ROOT/$required" ]]; then
        echo "::error::Extracted AppImage is missing executable $required" >&2
        exit 1
    fi
done

echo "--> Adding launcher, desktop-entry helper and README..."
install -m755 "$SCRIPT_DIR/auralune" "$ROOT/auralune"
install -m755 "$SCRIPT_DIR/install-desktop-entry.sh" "$ROOT/install-desktop-entry.sh"
install -m644 "$SCRIPT_DIR/README.txt" "$ROOT/README.txt"

# squashfs extraction leaves 0700 directories; make the tree readable for
# every user so it also works when unpacked system-wide (e.g. /opt).
chmod -R u+rwX,go+rX,go-w "$ROOT"

echo "--> Packing $(basename "$TARBALL")..."
tar --owner=0 --group=0 --numeric-owner --sort=name \
    -C "$WORKDIR" -czf "$TARBALL" "$NAME"

LISTING="$(tar -tzf "$TARBALL")"
for expected in AppRun auralune install-desktop-entry.sh README.txt usr/bin/auralune-desktop; do
    if ! grep -qx "$NAME/$expected" <<<"$LISTING"; then
        echo "::error::Portable tarball is missing $NAME/$expected" >&2
        exit 1
    fi
done
if ! grep -q "^$NAME/usr/lib/gstreamer-1.0/" <<<"$LISTING"; then
    echo "::warning::Portable tarball has no bundled GStreamer plugins (built without bundleMediaFramework?)." >&2
fi
if ! grep -qx "$NAME/usr/lib/Auralune/bin/yt-dlp" <<<"$LISTING"; then
    echo "::warning::Portable tarball is missing bundled yt-dlp ($NAME/usr/lib/Auralune/bin/yt-dlp)." >&2
fi

echo "Built portable tarball: $TARBALL ($(du -h "$TARBALL" | cut -f1))"
