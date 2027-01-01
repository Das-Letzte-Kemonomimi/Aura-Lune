#!/usr/bin/env bash
set -e

# Automated smoke test for Auralune
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BINARY="${ROOT_DIR}/target/release/auralune-desktop"

echo "=========================================================="
echo "    AURALUNE (KITSUNE PLAYER): SMOKE TEST"
echo "=========================================================="

FAILED=0
ok() { echo "OK ($1)"; }
bad() {
    echo "ERROR: $1"
    FAILED=$((FAILED + 1))
}

echo -n "[1/6] Checking the release binary... "
if [ -x "$BINARY" ]; then ok "$BINARY"; else bad "executable $BINARY not found"; fi

echo -n "[2/6] Checking system library links (ldd)... "
if command -v ldd &> /dev/null && [ -f "$BINARY" ]; then
    MISSING_LIBS=$(ldd "$BINARY" | grep "not found" || true)
    if [ -z "$MISSING_LIBS" ]; then
        ok "all shared libraries resolved"
    else
        bad "missing libraries detected:"
        echo "$MISSING_LIBS"
    fi
else
    echo "SKIPPED (ldd unavailable or binary missing)"
fi

echo -n "[3/6] Validating the desktop entry (auralune.desktop)... "
DESKTOP_FILE="${ROOT_DIR}/packaging/auralune.desktop"
if [ ! -f "$DESKTOP_FILE" ]; then
    bad "$DESKTOP_FILE not found"
elif command -v desktop-file-validate &> /dev/null; then
    if desktop-file-validate "$DESKTOP_FILE"; then
        ok "desktop-file-validate passed"
    else
        bad "desktop file validation failed"
    fi
elif grep -q "Exec=auralune" "$DESKTOP_FILE" && grep -q "Icon=auralune" "$DESKTOP_FILE"; then
    ok "required fields present"
else
    bad "required fields missing in $DESKTOP_FILE"
fi

echo -n "[4/6] Checking the app icons... "
ICONS="${ROOT_DIR}/src-tauri/icons"
if [ -f "$ICONS/128x128.png" ] && [ -f "$ICONS/icon.png" ]; then
    ok "128x128 and 512x512 icons present"
else
    bad "required icon files missing in src-tauri/icons"
fi

echo -n "[5/6] Preparing and checking the AppDir package... "
APPDIR="${ROOT_DIR}/target/AppDir"
if ! "${ROOT_DIR}/packaging/appimage/build-appimage.sh" > /dev/null 2>&1; then
    bad "packaging/appimage/build-appimage.sh failed"
elif [ -x "${APPDIR}/AppRun" ] && [ -x "${APPDIR}/usr/bin/auralune" ] && [ -f "${APPDIR}/auralune.desktop" ]; then
    ok "AppDir structure valid"
else
    bad "incomplete AppDir structure"
fi

echo -n "[6/6] Running the desktop shell integration tests... "
export PATH="$HOME/.cargo/bin:$PATH"
if cargo test -p auralune-desktop --test desktop_smoke_test -- --nocapture > /dev/null 2>&1; then
    ok "desktop_smoke_test passed"
else
    bad "desktop_smoke_test failed"
fi

echo "=========================================================="
if [ "$FAILED" -eq 0 ]; then
    echo " RESULT: SMOKE TEST PASSED (0 ERRORS)"
    echo " The package is ready for Linux distribution!"
else
    echo " RESULT: SMOKE TEST FAILED ($FAILED ERRORS)"
fi
echo "=========================================================="
[ "$FAILED" -eq 0 ]
