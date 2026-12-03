Auralune — portable build for any Linux distribution (x86_64)
==============================================================

This folder is self-contained: it bundles WebKitGTK and GStreamer, so it
needs no extra packages and no FUSE.

Run:
    ./auralune

Add it to your app menu (optional, writes one file to ~/.local/share/applications):
    ./install-desktop-entry.sh
    ./install-desktop-entry.sh --uninstall    # remove it again

Updates are manual: download the newest auralune-*-x86_64.tar.gz from
https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest,
unpack it, and delete this folder. Your library and settings live in your
home directory, not here, so nothing is lost. If you added a menu entry,
run the new folder's install-desktop-entry.sh once.
