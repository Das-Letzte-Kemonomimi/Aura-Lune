#!/usr/bin/env bash
# Builds the Flatpak into target/flatpak/. Extra arguments go to flatpak-builder:
#   packaging/flatpak/build.sh --install    # also install it for the current user
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="${ROOT_DIR}/target/flatpak"
APP_ID="com.auralune.player"

if ! flatpak info org.flatpak.Builder > /dev/null 2>&1; then
    echo "The Flatpak build tools are missing. See packaging/flatpak/README.md." >&2
    exit 1
fi

# Cargo.lock is not tracked in git, so a fresh checkout has to create it first.
if [ ! -f "${ROOT_DIR}/Cargo.lock" ]; then
    (cd "${ROOT_DIR}" && cargo generate-lockfile)
fi

node "${ROOT_DIR}/scripts/flatpak-sources.mjs"

flatpak run org.flatpak.Builder \
    --user \
    --force-clean \
    --state-dir="${OUT_DIR}/state" \
    --repo="${OUT_DIR}/repo" \
    "$@" \
    "${OUT_DIR}/build" \
    "${ROOT_DIR}/packaging/flatpak/${APP_ID}.yml"
