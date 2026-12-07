#!/usr/bin/env bash
set -euo pipefail

# Verifies that a built .AppImage is a real Auralune bundle rather than a
# linuxdeploy/appimagetool helper binary from target/release/bundle/appimage/tools/.

REQUIRE_GSTREAMER=false
REQUIRE_YTDLP=false
APPIMAGE_ARG=""

for arg in "$@"; do
    case "$arg" in
        --require-gstreamer)
            REQUIRE_GSTREAMER=true
            ;;
        --require-ytdlp)
            REQUIRE_YTDLP=true
            ;;
        -h|--help)
            echo "Usage: $0 [--require-gstreamer] [--require-ytdlp] <path-to-AppImage>"
            exit 0
            ;;
        *)
            if [[ -n "$APPIMAGE_ARG" ]]; then
                echo "Usage: $0 [--require-gstreamer] [--require-ytdlp] <path-to-AppImage>" >&2
                exit 1
            fi
            APPIMAGE_ARG="$arg"
            ;;
    esac
done

if [[ -z "$APPIMAGE_ARG" ]]; then
    echo "Usage: $0 [--require-gstreamer] [--require-ytdlp] <path-to-AppImage>" >&2
    exit 1
fi

APPIMAGE="$(readlink -f "$APPIMAGE_ARG")"
if [[ ! -f "$APPIMAGE" ]]; then
    echo "::error::AppImage file not found: $APPIMAGE_ARG" >&2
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

PATTERNS=(
    "AppRun"
    "usr/bin/auralune-desktop"
    "usr/share/applications/Auralune.desktop"
    "usr/bin/appimagetool"
    "usr/bin/linuxdeploy"
)
if [[ "$REQUIRE_GSTREAMER" == true ]]; then
    PATTERNS+=(
        "apprun-hooks/linuxdeploy-plugin-gstreamer.sh"
        "usr/lib/gstreamer-1.0/libgstcoreelements.so"
    )
fi
if [[ "$REQUIRE_YTDLP" == true ]]; then
    PATTERNS+=(
        "usr/lib/Auralune/bin/yt-dlp"
    )
fi

# Extract only the entrypoints/metadata we inspect (works without FUSE).
(
    cd "$WORKDIR"
    for pattern in "${PATTERNS[@]}"; do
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

if [[ "$REQUIRE_GSTREAMER" == true ]]; then
    if [[ ! -f "$ROOT/apprun-hooks/linuxdeploy-plugin-gstreamer.sh" ]]; then
        echo "::error::AppImage missing bundled GStreamer AppRun hook: $APPIMAGE" >&2
        exit 1
    fi
    if [[ ! -f "$ROOT/usr/lib/gstreamer-1.0/libgstcoreelements.so" ]]; then
        echo "::error::AppImage missing bundled GStreamer coreelements plugin: $APPIMAGE" >&2
        exit 1
    fi
fi

if [[ "$REQUIRE_YTDLP" == true ]]; then
    if [[ ! -x "$ROOT/usr/lib/Auralune/bin/yt-dlp" ]]; then
        echo "::error::AppImage missing executable bundled yt-dlp (usr/lib/Auralune/bin/yt-dlp): $APPIMAGE" >&2
        exit 1
    fi
fi

echo "Verified Auralune AppImage payload: $(basename "$APPIMAGE")"
