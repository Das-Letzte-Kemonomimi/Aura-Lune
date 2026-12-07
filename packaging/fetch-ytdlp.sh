#!/usr/bin/env bash
set -euo pipefail

# Stages the official standalone yt-dlp binary into src-tauri/resources/bin/yt-dlp
# for bundling into AppImage, .deb, and portable tarball releases.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="${ROOT_DIR}/src-tauri/resources/bin/yt-dlp"

IF_MISSING=false
STRICT=false
ALLOW_SYSTEM_FALLBACK=false

for arg in "$@"; do
    case "$arg" in
        --if-missing)
            IF_MISSING=true
            ;;
        --strict)
            STRICT=true
            ;;
        --allow-system-fallback)
            ALLOW_SYSTEM_FALLBACK=true
            ;;
        --force)
            IF_MISSING=false
            ;;
        -h|--help)
            echo "Usage: $0 [--if-missing] [--force] [--strict] [--allow-system-fallback]"
            exit 0
            ;;
        *)
            echo "Unknown argument: $arg" >&2
            exit 2
            ;;
    esac
done

if [[ "$STRICT" == true ]]; then
    ALLOW_SYSTEM_FALLBACK=false
fi

if [[ "$IF_MISSING" == true && -x "$DEST" && -s "$DEST" ]]; then
    echo "Bundled yt-dlp already staged at ${DEST}."
    exit 0
fi

ARCH="$(uname -m)"
case "$ARCH" in
    x86_64|amd64)
        ASSET_NAME="yt-dlp_linux"
        ;;
    aarch64|arm64)
        ASSET_NAME="yt-dlp_linux_aarch64"
        ;;
    *)
        echo "Unsupported architecture for standalone yt-dlp_linux: $ARCH" >&2
        exit 1
        ;;
esac

if [[ -n "${YTDLP_VERSION:-}" ]]; then
    BASE_URL="https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}"
else
    BASE_URL="https://github.com/yt-dlp/yt-dlp/releases/latest/download"
fi

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

download_verified_asset() {
    command -v curl >/dev/null 2>&1 || return 1
    echo "--> Fetching ${ASSET_NAME} and SHA2-256SUMS from yt-dlp releases..."
    curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 15 --max-time 180 \
        -o "${WORKDIR}/${ASSET_NAME}" "${BASE_URL}/${ASSET_NAME}" || return 1
    curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 15 --max-time 60 \
        -o "${WORKDIR}/SHA2-256SUMS" "${BASE_URL}/SHA2-256SUMS" || return 1

    local expected_line
    expected_line="$(grep -E "^[0-9a-fA-F]{64}[[:space:]]+${ASSET_NAME}$" "${WORKDIR}/SHA2-256SUMS" || true)"
    if [[ -z "$expected_line" ]]; then
        echo "SHA2-256SUMS did not contain a checksum entry for ${ASSET_NAME}." >&2
        return 1
    fi

    (
        cd "$WORKDIR"
        printf '%s\n' "$expected_line" | sha256sum -c -
    )
}

mkdir -p "$(dirname "$DEST")"

if download_verified_asset; then
    install -m755 "${WORKDIR}/${ASSET_NAME}" "$DEST"
    echo "✓ Staged verified standalone yt-dlp at ${DEST}."
    exit 0
fi

if [[ "$ALLOW_SYSTEM_FALLBACK" == true ]] && command -v yt-dlp >/dev/null 2>&1; then
    SYS_YTDLP="$(command -v yt-dlp)"
    echo "::warning::Could not download standalone yt-dlp; staging system binary from ${SYS_YTDLP}." >&2
    install -m755 "$SYS_YTDLP" "$DEST"
    exit 0
fi

echo "::error::Failed to download and verify ${ASSET_NAME} from ${BASE_URL}." >&2
exit 1
