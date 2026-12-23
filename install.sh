#!/usr/bin/env bash
# Auralune installer for Linux (x86_64, glibc). Installs into ~/.local, without root.
#
#   curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash
#
# Everything runs from main(), called on the last line, so a partly downloaded script does nothing.

set -euo pipefail

# Latest release at the time of writing. Rewritten by packaging/bump-version.sh, and used only when
# the newest version cannot be looked up.
VERSION="3.0.1"

REPO="Das-Letzte-Kemonomimi/Aura-Lune"
RELEASES="https://github.com/${REPO}/releases"
ICON_URL="https://raw.githubusercontent.com/${REPO}/main/src-tauri/icons/icon_lineout.png"
# The oldest glibc the release binaries start on (they are built on Ubuntu 24.04).
MIN_GLIBC="2.39"

# The in-app updater only manages an AppImage in exactly this folder, whatever XDG_DATA_HOME says.
DATA_DIR="${HOME}/.local/share/auralune"
APPIMAGE="${DATA_DIR}/auralune.AppImage"
BIN_DIR="${HOME}/.local/bin"
LAUNCHER="${BIN_DIR}/auralune"
APPS_DIR="${HOME}/.local/share/applications"
ICONS_DIR="${HOME}/.local/share/icons/hicolor"

TMP_DIR=""

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
    BOLD=$'\033[1m' ACCENT=$'\033[1;35m' GREEN=$'\033[1;32m' YELLOW=$'\033[1;33m' RESET=$'\033[0m'
else
    BOLD="" ACCENT="" GREEN="" YELLOW="" RESET=""
fi

step() { echo "${ACCENT}==>${RESET} $*"; }
warn() { echo "${YELLOW}Warning:${RESET} $*" >&2; }
die() {
    echo "Error: $*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Auralune installer for Linux

Usage: install.sh [option]

  (no option)         Install Auralune, or update it to the latest release
  --version X.Y.Z     Install this release instead of the latest one
  --appimage FILE     Install a local AppImage instead of downloading one
  --uninstall, -u     Remove Auralune (keeps your library, settings and AI models)
  --help, -h          Show this help

With the one-line command, pass options after "bash -s --":
  curl -fsSL <install.sh URL> | bash -s -- --version X.Y.Z

Once installed, "auralune --uninstall" also removes it.
EOF
}

refresh_menu() {
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
    fi
    if command -v gtk-update-icon-cache >/dev/null 2>&1; then
        gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true
    fi
}

# Copied into the launcher with `declare -f`, so it may only use $HOME and refresh_menu.
remove_app() {
    local share="$HOME/.local/share" size
    rm -f "$share/auralune/auralune.AppImage" "$HOME/.local/bin/auralune"
    # The app writes every icon size itself when it starts. Versions up to 3.0.1 added a second menu entry.
    rm -f "$share/applications/auralune.desktop" "$share/applications/auralune-desktop.desktop"
    for size in 16 24 32 48 64 128 256 512 1024; do
        rm -f "$share/icons/hicolor/${size}x${size}/apps/auralune.png" \
            "$share/icons/hicolor/${size}x${size}/apps/auralune-desktop.png"
    done
    rmdir "$share/auralune" 2>/dev/null || true
    refresh_menu

    echo "Auralune has been removed."
    local data="${XDG_DATA_HOME:-$share}" cache="${XDG_CACHE_HOME:-$HOME/.cache}" dir kept=()
    for dir in "$data/com.auralune.player" "$data/auralune" "$cache/auralune"; do
        if [[ -d "$dir" ]]; then kept+=("$dir"); fi
    done
    if ((${#kept[@]})); then
        echo "Your library, settings, AI models and cache were kept. To delete them too, remove:"
        printf '  %s\n' "${kept[@]}"
    fi
}

check_system() {
    local arch glibc
    arch="$(uname -m)"
    [[ "$arch" == "x86_64" ]] || die "Auralune needs an x86_64 processor, this one is $arch."

    if glibc="$(getconf GNU_LIBC_VERSION 2>/dev/null)"; then
        glibc="${glibc##* }"
        if [[ "$(printf '%s\n' "$MIN_GLIBC" "$glibc" | sort -V | head -n 1)" != "$MIN_GLIBC" ]]; then
            warn "Auralune needs glibc $MIN_GLIBC or newer and this system has $glibc, so it may not start."
        fi
    elif [[ "$(ldd --version 2>&1 || true)" == *musl* ]]; then
        die "Auralune needs a glibc distribution, musl is not supported."
    fi
}

# fetch URL FILE [progress]
fetch() {
    local progress=false
    if [[ "${3:-}" == "progress" && -t 2 ]]; then progress=true; fi
    if command -v curl >/dev/null 2>&1; then
        if $progress; then
            curl -fL --retry 3 --progress-bar -o "$2" "$1"
        else
            curl -fsSL --retry 3 -o "$2" "$1"
        fi
    elif command -v wget >/dev/null 2>&1; then
        if $progress; then
            wget -q --show-progress -O "$2" "$1"
        else
            wget -q -O "$2" "$1"
        fi
    else
        die "curl or wget is needed to download Auralune."
    fi
}

sha256_of() { sha256sum "$1" | cut -d ' ' -f 1; }

download_release() { # [version]
    local sums="$TMP_DIR/SHA256SUMS" line expected file
    command -v sha256sum >/dev/null 2>&1 || die "sha256sum is needed to check the download."

    if [[ -n "${1:-}" ]]; then
        VERSION="$1"
        fetch "$RELEASES/download/v$VERSION/SHA256SUMS" "$sums" ||
            die "Could not find release $VERSION. See $RELEASES"
    else
        step "Looking up the latest release"
        if ! fetch "$RELEASES/latest/download/SHA256SUMS" "$sums"; then
            warn "Could not look up the latest release, trying $VERSION."
            fetch "$RELEASES/download/v$VERSION/SHA256SUMS" "$sums" ||
                die "Could not reach GitHub. Check your connection and try again."
        fi
    fi

    # The checksum list names the file, and so the version: "<sha256>  Auralune_X.Y.Z_amd64.AppImage".
    line="$(grep -m1 -E '^[0-9a-f]{64} [ *]Auralune_[0-9]+\.[0-9]+\.[0-9]+_amd64\.AppImage$' "$sums" || true)"
    [[ -n "$line" ]] || die "The release has no checksum for its AppImage, so it was not installed."
    expected="${line%% *}"
    file="${line:66}"
    VERSION="${file#Auralune_}"
    VERSION="${VERSION%_amd64.AppImage}"

    if [[ -f "$APPIMAGE" && "$(sha256_of "$APPIMAGE")" == "$expected" ]]; then
        step "Auralune $VERSION is already downloaded"
        return
    fi

    step "Downloading Auralune $VERSION"
    fetch "$RELEASES/download/v$VERSION/$file" "$TMP_DIR/$file" progress ||
        die "The download failed. Your current installation was not changed."
    [[ "$(sha256_of "$TMP_DIR/$file")" == "$expected" ]] ||
        die "The downloaded file does not match its checksum. Your current installation was not changed."
    install_appimage "$TMP_DIR/$file"
}

# Renames into place, so replacing the AppImage is safe while Auralune is running.
install_appimage() {
    chmod 755 "$1"
    mv -f "$1" "$APPIMAGE"
}

write_launcher() {
    local new="$TMP_DIR/launcher"
    {
        cat <<'EOF'
#!/usr/bin/env bash
# Auralune launcher, written by install.sh.

EOF
        declare -f refresh_menu remove_app
        cat <<'EOF'

if [[ "${1:-}" == "--uninstall" ]]; then
    remove_app
    exit 0
fi

APPIMAGE="$HOME/.local/share/auralune/auralune.AppImage"
if [[ ! -f "$APPIMAGE" ]]; then
    echo "Auralune is missing ($APPIMAGE). Run the installer again." >&2
    exit 1
fi

# Let the bundled GStreamer find the system's plugins too (PipeWire and ALSA outputs).
if [[ -z "${GST_PLUGIN_SYSTEM_PATH_1_0:-}" ]]; then
    for dir in /usr/lib/gstreamer-1.0 /usr/lib64/gstreamer-1.0 /usr/lib/x86_64-linux-gnu/gstreamer-1.0; do
        if [[ -d "$dir" ]]; then
            export GST_PLUGIN_SYSTEM_PATH_1_0="$dir"
            break
        fi
    done
fi

# An AppImage mounts itself through FUSE. Where that is not possible, unpack it to run.
if [[ -r /dev/fuse && -w /dev/fuse ]] && { command -v fusermount3 || command -v fusermount; } >/dev/null 2>&1; then
    exec "$APPIMAGE" "$@"
fi
exec "$APPIMAGE" --appimage-extract-and-run "$@"
EOF
    } >"$new"
    chmod 755 "$new"
    mv -f "$new" "$LAUNCHER"
}

# The app rewrites this entry, and the icon in the style chosen in Settings, when it starts.
write_menu_entry() {
    local icon="$ICONS_DIR/512x512/apps/auralune.png"
    if [[ ! -f "$icon" ]]; then
        if fetch "$ICON_URL" "$TMP_DIR/icon.png" 2>/dev/null; then
            mv -f "$TMP_DIR/icon.png" "$icon"
        else
            warn "Could not download the icon. Auralune adds it the first time it starts."
        fi
    fi

    cat >"$APPS_DIR/auralune.desktop" <<EOF
[Desktop Entry]
Name=Auralune
GenericName=Music Player
GenericName[pl]=Odtwarzacz muzyki
Comment=Poweramp & foobar2000 inspired Linux music player with anime aesthetics and real-time DSP
Comment[pl]=Inspirowany Powerampem i foobar2000 odtwarzacz muzyki dla Linuksa z estetyką anime i silnikiem DSP
Exec="$LAUNCHER" %U
Icon=auralune
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Player;
MimeType=audio/flac;audio/mpeg;audio/ogg;audio/opus;audio/x-wav;audio/aac;audio/m4a;audio/x-m4a;
StartupNotify=true
StartupWMClass=auralune
Keywords=audio;music;player;dsp;soundtouch;rubberband;mpris;pipewire;
EOF
    refresh_menu
}

path_hint() {
    case ":$PATH:" in
        *":$BIN_DIR:"*) return ;;
    esac
    echo
    echo "${BOLD}~/.local/bin is not in your PATH.${RESET} To start Auralune from a terminal, run this once:"
    case "${SHELL##*/}" in
        fish) echo '  fish_add_path ~/.local/bin' ;;
        zsh) echo "  echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.zshrc" ;;
        *) echo "  echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.bashrc" ;;
    esac
}

main() {
    local action=install version="" appimage=""
    while (($#)); do
        case "$1" in
            --uninstall | -u) action=uninstall ;;
            --help | -h)
                usage
                exit 0
                ;;
            --version)
                version="${2:-}"
                version="${version#v}"
                [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "--version needs a version like X.Y.Z."
                shift
                ;;
            --appimage)
                appimage="${2:-}"
                [[ -f "$appimage" ]] || die "--appimage needs an existing file."
                shift
                ;;
            *) die "Unknown option: $1 (see --help)" ;;
        esac
        shift
    done
    [[ -z "$version" || -z "$appimage" ]] || die "Use either --version or --appimage, not both."

    if [[ "$EUID" -eq 0 && -n "${SUDO_USER:-}" ]]; then
        die "Run this without sudo. Auralune is installed for your own user."
    fi

    if [[ "$action" == "uninstall" ]]; then
        remove_app
        return
    fi

    check_system
    mkdir -p "$DATA_DIR" "$BIN_DIR" "$APPS_DIR" "$ICONS_DIR/512x512/apps"
    # Inside the install folder, so the final step is a rename on the same file system.
    TMP_DIR="$(mktemp -d "$DATA_DIR/.install.XXXXXX")"
    trap 'rm -rf "$TMP_DIR"' EXIT

    local installed="Auralune"
    if [[ -n "$appimage" ]]; then
        step "Installing $appimage"
        cp "$appimage" "$TMP_DIR/local.AppImage"
        install_appimage "$TMP_DIR/local.AppImage"
    else
        download_release "$version"
        installed="Auralune $VERSION"
    fi

    step "Adding the launcher and menu entry"
    write_launcher
    write_menu_entry

    echo
    echo "${GREEN}$installed is installed.${RESET} Open it from your app menu or run: ${BOLD}auralune${RESET}"
    path_hint
}

main "$@"
