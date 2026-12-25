# Flatpak

A Flatpak build of Auralune for the GNOME 51 runtime. It is **not on Flathub**: you build it
yourself.

## Build and install

You need `flatpak` and Node.js. Install the build tools and runtimes once:

```bash
flatpak install --user flathub org.flatpak.Builder org.gnome.Platform//51 org.gnome.Sdk//51 org.freedesktop.Sdk.Extension.rust-stable//26.08 org.freedesktop.Sdk.Extension.node24//26.08
```

Then, from the repository root:

```bash
packaging/flatpak/build.sh --install
```

`--install` also updates the GNOME runtime if Flathub has a newer version.

```bash
flatpak run com.auralune.player
```

To remove it again (add `--delete-data` to drop its library and settings too):

```bash
flatpak uninstall --user com.auralune.player
```

## What is different in the Flatpak

| Area | Behaviour |
|---|---|
| Updates | Flatpak handles them. The in-app updater is off and **Settings → Updates** says so. |
| Library and settings | Kept in `~/.var/app/com.auralune.player/`, separate from an AppImage or distro install. Use the profile backup export and import to move them. |
| Music folders | `~/Music`, `~/Downloads`, `/run/media`, `/media` and `/mnt`. See below for others. |
| YouTube tools | Install `yt-dlp` and Deno in **Settings → External tools**. Copies installed on your system are not visible inside the sandbox. |
| YouTube sign-in | The app cannot read your browser's cookies; paste them by hand. |
| Control socket, FIFO, Waybar file | Same place as always: `$XDG_RUNTIME_DIR/auralune/`. |
| Media keys (MPRIS) | Same name as always: `org.mpris.MediaPlayer2.auralune`. |
| Second copy | Only one Auralune runs at a time, whichever way it was installed. |

### Music somewhere else

Give the app access to the folder, then restart it:

```bash
flatpak override --user --filesystem=/path/to/your/music com.auralune.player
```

A folder picked in the file dialog without this still opens, through the desktop's document
portal, but new files in it may not be noticed on their own.

A single file picked outside these folders gives the app that file only. It cannot rename it or save
anything beside it, such as lyrics or a converted copy: choose where to save the copy instead.

## How the build works

Flatpak builds without network access, so every dependency is listed up front with its checksum:

- `scripts/flatpak-sources.mjs` turns `Cargo.lock` and `package-lock.json` into
  `generated/cargo-sources.json` and `generated/node-sources.json`. `build.sh` runs it every
  time; the output is not committed.
- The manifest, [`com.auralune.player.yml`](com.auralune.player.yml), also builds what the GNOME
  runtime does not include: Rubber Band, SoundTouch, the bs2b crossfeed plugin, `fpcalc`,
  zenity (file dialogs) and the tray icon libraries.
- Build output goes to `target/flatpak/`.

When you move to a newer GNOME runtime, change `runtime-version`, use the SDK extensions of the
matching freedesktop version, and keep the `gst-plugins-bad` version at or below the runtime's
GStreamer.

## Before submitting to Flathub

Not done, and needed first:

- An app ID Flathub can verify. `com.auralune.player` needs control of `auralune.com`; otherwise
  rename it to an `io.github.…` ID.
- Replace the `dir` source with a `git` source pinned to a release tag, and commit `Cargo.lock`
  (not tracked here) and the generated source lists next to the manifest.
- Screenshots in the AppStream file.
- A justification for each filesystem permission.
