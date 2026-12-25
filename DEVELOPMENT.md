# 🛠️ Aura-Lune — Development, Testing & Release Guide

This document provides complete instructions for setting up the development environment, running tests, and compiling production release artifacts for **Aura-Lune (Kitsune Music Player)** on Linux. For a quick usage reference of all repository scripts, see [SCRIPTS.md](SCRIPTS.md).

---

## 📑 Table of Contents

1. [System Prerequisites](#1-system-prerequisites)
   - [Ubuntu / Debian / Linux Mint / Pop!_OS](#ubuntu--debian--linux-mint--pop_os)
   - [Arch Linux / Manjaro / EndeavourOS](#arch-linux--manjaro--endeavouros)
   - [Fedora / RHEL](#fedora--rhel)
   - [openSUSE Tumbleweed](#opensuse-tumbleweed)
   - [Gentoo](#gentoo)
2. [Toolchain Setup](#2-toolchain-setup)
   - [Node.js & npm](#nodejs--npm)
   - [Rust Toolchain](#rust-toolchain)
3. [Repository Setup & Initialization](#3-repository-setup--initialization)
4. [Development Workflow](#4-development-workflow)
   - [Running Frontend in Browser Dev Mode](#running-frontend-in-browser-dev-mode)
   - [Running Full Desktop App in Dev Mode (Tauri)](#running-full-desktop-app-in-dev-mode-tauri)
   - [README pictures](#readme-pictures)
5. [Development Pipeline](#5-development-pipeline)
6. [Agent Skills (Claude Code and Antigravity)](#6-agent-skills-claude-code-and-antigravity)
   - [How the shared set works](#how-the-shared-set-works)
   - [Everyday commands](#everyday-commands)
   - [Adding or updating skills](#adding-or-updating-skills)
   - [Skill troubleshooting](#skill-troubleshooting)
7. [Code Quality & Linting](#7-code-quality--linting)
   - [Rust Code Formatting & Clippy](#rust-code-formatting--clippy)
   - [Frontend Linting (oxlint & TypeScript)](#frontend-linting-oxlint--typescript)
8. [Testing Protocols](#8-testing-protocols)
   - [Unified CI-Parity Test Runner](#unified-ci-parity-test-runner)
   - [Frontend Unit Tests (Vitest)](#frontend-unit-tests-vitest)
   - [Rust Workspace Unit & Integration Tests](#rust-workspace-unit--integration-tests)
   - [Desktop Smoke Test](#desktop-smoke-test)
9. [Building for Release](#9-building-for-release)
   - [Standard Release Build (AppImage & .deb)](#standard-release-build-appimage--deb)
   - [Optimized Standalone Binary](#optimized-standalone-binary)
   - [Release Artifact Outputs](#release-artifact-outputs)
10. [Troubleshooting & FAQs](#10-troubleshooting--faqs)
11. [Continuous Integration (CI/CD)](#11-continuous-integration-cicd)

---

## 1. System Prerequisites

Aura-Lune relies on modern Linux audio and GUI frameworks:
- **Audio**: GStreamer 1.0 (with `base`, `good`, `bad`, `ugly`, and `libav` plugins), PipeWire / ALSA.
- **DSP**: `librubberband` **3.0 or newer** (high-fidelity stretch, engines R2 and R3) and `libsoundtouch` (low-latency time/pitch).
- **GUI**: WebKit2GTK 4.1 (`libsoup-3.0`) **2.40 or newer** (the Tailwind CSS v4 stylesheet needs cascade layers, `@property` and `color-mix()`), GTK 3, and D-Bus (for MPRIS).
- **Database**: SQLite 3 (bundled/managed via `sqlx`).

Install the required system development headers for your distribution:

### Ubuntu / Debian / Linux Mint / Pop!_OS
```bash
sudo apt update
sudo apt install -y \
  build-essential \
  pkg-config \
  libssl-dev \
  libglib2.0-dev \
  libgtk-3-dev \
  libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  libgstreamer1.0-dev \
  libgstreamer-plugins-base1.0-dev \
  libgstreamer-plugins-good1.0-dev \
  gstreamer1.0-plugins-base \
  gstreamer1.0-plugins-good \
  gstreamer1.0-plugins-bad \
  gstreamer1.0-plugins-ugly \
  gstreamer1.0-libav \
  gstreamer1.0-pipewire \
  gstreamer1.0-alsa \
  librubberband-dev \
  libsoundtouch-dev \
  libasound2-dev
```

### Arch Linux / Manjaro / EndeavourOS
```bash
sudo pacman -Syu --needed \
  base-devel \
  pkgconf \
  openssl \
  glib2 \
  gtk3 \
  webkit2gtk-4.1 \
  libappindicator-gtk3 \
  librsvg \
  gstreamer \
  gst-plugins-base \
  gst-plugins-good \
  gst-plugins-bad \
  gst-plugins-ugly \
  gst-libav \
  gst-plugin-pipewire \
  rubberband \
  soundtouch \
  alsa-lib
```

### Fedora / RHEL
```bash
sudo dnf install -y \
  @development-tools \
  pkgconfig \
  openssl-devel \
  glib2-devel \
  gtk3-devel \
  webkit2gtk4.1-devel \
  libappindicator-gtk3-devel \
  librsvg2-devel \
  gstreamer1-devel \
  gstreamer1-plugins-base-devel \
  gstreamer1-plugins-good \
  gstreamer1-plugins-bad-free \
  gstreamer1-plugins-ugly-free \
  gstreamer1-libav \
  pipewire-gstreamer \
  rubberband-devel \
  soundtouch-devel \
  alsa-lib-devel
```

### openSUSE Tumbleweed
```bash
sudo zypper install -y \
  patterns-devel-base-devel_basis \
  pkg-config \
  libopenssl-devel \
  glib2-devel \
  gtk3-devel \
  webkit2gtk3-soup3-devel \
  libappindicator3-devel \
  librsvg-devel \
  gstreamer-devel \
  gstreamer-plugins-base-devel \
  gstreamer-plugins-good \
  gstreamer-plugins-bad \
  gstreamer-plugins-ugly \
  gstreamer-plugins-libav \
  rubberband-devel \
  libsoundtouch-devel \
  alsa-devel
```

### Gentoo
Enable the GStreamer integration of PipeWire first (Vorbis and Ogg come from `gst-plugins-base`, where they are on by default):
```bash
echo "media-video/pipewire gstreamer" | sudo tee /etc/portage/package.use/auralune
```
Then install the libraries (glibc profiles only; musl is not supported):
```bash
sudo emerge --ask --noreplace \
  virtual/pkgconfig \
  dev-libs/openssl \
  dev-libs/glib \
  x11-libs/gtk+:3 \
  net-libs/webkit-gtk:4.1 \
  dev-libs/libayatana-appindicator \
  gnome-base/librsvg \
  media-libs/gstreamer \
  media-libs/gst-plugins-base \
  media-libs/gst-plugins-good \
  media-libs/gst-plugins-bad \
  media-libs/gst-plugins-ugly \
  media-plugins/gst-plugins-libav \
  media-plugins/gst-plugins-flac \
  media-plugins/gst-plugins-opus \
  media-plugins/gst-plugins-mpg123 \
  media-video/pipewire \
  media-libs/rubberband \
  media-libs/libsoundtouch \
  media-libs/alsa-lib \
  net-libs/nodejs
```
`net-libs/nodejs` ships npm through its default `npm` USE flag. Install Rust with [rustup](https://rustup.rs) (see [Rust Toolchain](#rust-toolchain)) so the version matches `rust-toolchain.toml`. Running a prebuilt AppImage additionally needs FUSE 2: `sudo emerge --ask sys-fs/fuse:0`.

### Windows 10 / 11 (`x86_64-pc-windows-msvc`)
Native Windows builds use WebView2, GStreamer MSVC (`wasapi2sink`), and dynamically linked Rubber Band / SoundTouch via `vcpkg`:
1. Install **Visual Studio Build Tools** with the **Desktop development with C++** workload (MSVC x64 + Windows 10/11 SDK).
2. Install **Rust** (`rustup`, pinned version in `rust-toolchain.toml`) with the `x86_64-pc-windows-msvc` target, plus **Node.js 24 LTS**.
3. Install **GStreamer 1.28 MSVC 64-bit** to `C:\gstreamer\1.0\msvc_x86_64`: run `packaging\windows\install-gstreamer.ps1` from an elevated PowerShell, or the installer from the GStreamer website with the *Runtime and development headers* type. Uninstall an older 1.x (two MSI packages) first, so that no old plugins stay in the folder. Ensure `GSTREAMER_1_0_ROOT_MSVC_X86_64` is set, with `%GSTREAMER_1_0_ROOT_MSVC_X86_64%\bin` on `PATH` and `PKG_CONFIG_PATH=%GSTREAMER_1_0_ROOT_MSVC_X86_64%\lib\pkgconfig`.
4. Install **vcpkg**, set `VCPKG_ROOT`, and install the DSP libraries defined in `vcpkg.json`:
   ```powershell
   $env:VCPKG_DEFAULT_TRIPLET = "x64-windows"
   $env:VCPKGRS_TRIPLET = "x64-windows"
   & "$env:VCPKG_ROOT\vcpkg.exe" install --triplet x64-windows
   $env:PATH = "$PWD\vcpkg_installed\x64-windows\bin;$env:PATH"
   ```
5. Run `npm install` and `npm run tauri dev`. To stage GStreamer and vcpkg runtime DLLs and build release installers/portable archives, see `packaging\windows\stage-deps.ps1`, `verify-bundle.ps1`, and `build-portable.ps1`.

---

## 2. Toolchain Setup

### Node.js & npm
Aura-Lune targets **Node.js 24 LTS** and **npm >= 10**. A `.nvmrc` file is provided in the repository root. npm only: never pnpm, yarn or bun.

Check your installation:
```bash
node -v
npm -v
```

If you use [nvm](https://github.com/nvm-sh/nvm), load the configured version automatically:
```bash
nvm use
# or install it if not already present:
nvm install 24
```

### Rust Toolchain
Aura-Lune pins **Rust 1.100.1** in [`rust-toolchain.toml`](rust-toolchain.toml) (minimal profile plus `rustfmt` and `clippy`); `rustup` installs it automatically the first time you run `cargo` in the repository. The pin is deliberate: every new rustc invalidates the whole CI build cache, so bump it in its own commit (`chore(toolchain): bump Rust to 1.x.y`) after clippy passes on the new version.

Check your installation:
```bash
rustc --version
cargo --version
```

If needed, install or update via `rustup`:
```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"
rustup toolchain install   # installs the version pinned in rust-toolchain.toml
cargo install cargo-nextest --locked   # optional: the CI test runner
```

---

## 3. Repository Setup & Initialization

Clone the repository and install Node workspace dependencies:

```bash
git clone https://github.com/Das-Letzte-Kemonomimi/Aura-Lune.git
cd Aura-Lune

# Install frontend dependencies (single package.json at the repo root)
npm install
```

Verify that the Rust workspace compiles:
```bash
cargo check --workspace
```

Link the shared AI agent skills for Claude Code, Antigravity, and Codex from `skills/` (symlinks in `.agents/skills/` and `.claude/skills/` are gitignored and created offline; see [Agent Skills](#6-agent-skills-claude-code-and-antigravity)):
```bash
npm run skills:check || npm run skills:install
```

---

## 4. Development Workflow

### Running Frontend in Browser Dev Mode
You can develop UI components, layout, and theme styles in a regular browser window with hot-module reloading (HMR):

```bash
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser.
*(Note: Native audio playback, GStreamer, and database features require the Tauri desktop shell).*

### Running Full Desktop App in Dev Mode (Tauri)
To launch the complete native desktop application with live frontend HMR and native Rust audio backend:

```bash
npm run tauri dev
```
*Or equivalently from the root directory:*
```bash
npm exec tauri dev
```

During development:
- Edits in `src/**` automatically hot-reload in the desktop window.
- Edits in `src-tauri/**` or `crates/**` automatically trigger a Rust recompile and app restart.

### README pictures
`npm run media:update` builds the app and recreates every picture of the READMEs in `docs/media/`. Run it after visible UI changes, then look at the pictures before you commit them. It needs Linux.

```bash
npm run media:update                                   # all pictures, with the bundled song
npm run media:update -- --song "~/Music/song.flac"     # another song: a file, or words from its title
npm run media:update -- --pick                         # search your library for the song
npm run media:update -- --only 'library,stats_*'       # some pictures (--list names them all)
npm run media:update -- --no-build                     # reuse the last `tauri build --debug`
npm run media:update -- --help                         # all options
```

- **What is real**: the pictures show the titles, artists and covers of your own library. Listening history, ratings and favorites are generated. The script works on a temporary copy without your accounts, and never writes to your library.
- **Without a library**, the library and stats pictures are skipped and keep their old version. The lyrics picture needs a song with synced lyrics: `--lyrics-song`, the chosen song if it has a `.lrc` file beside it, or *Omnia Sol Temperat* by In Extremo from your library.
- **Song credit**: the script writes the song between the `media-song` comments of both READMEs. Keep those comments.
- **Programs**: `bwrap`, `dbus-run-session`, `ffmpeg` and `ffprobe` with `libwebp`, `kwin_wayland`, `pactl`, `WebKitWebDriver` and `Xwayland`. The script names the missing ones.
- **Adding a picture**: add a scene to `scripts/readme-media/scenes.mjs`, then show it in both READMEs.

---

## 5. Development Pipeline

This is the path every change takes, from a clean checkout to a published release. The rules behind it live in [`AGENTS.md`](AGENTS.md); this section is the how-to.

```
 branch ──▶ change ──▶ quality gates ──▶ changelog ──▶ commit ──▶ CI ──▶ release
 (dev)      + tests    (after the last    (if user-     (Conven-   (push/    (manual
                       edit)               facing)       tional)    PR)       workflows)
```

| # | Stage | What to do |
|---|---|---|
| 1 | **Prepare** | `git status`, then work on `dev` (large changes: a topic branch merged into `dev`). Read the nearest `AGENTS.md` for the area you touch. Run `npm run skills:check`. |
| 2 | **Change** | Follow the patterns in the area's `AGENTS.md` and `docs/developer/`. Write tests with the change: Rust tests in the crate's `tests/` dir (or a `_test.rs` companion), frontend tests next to the source as `*.test.ts(x)`. Everything is in English. After adding or removing a Tauri command run `npm run gen:commands`. |
| 3 | **Quality gates** | Run them **after your last edit**; CI fails on a single unformatted line. See the table below, or run everything with `./tests/run_all_tests.sh --fix`. |
| 4 | **Changelog** | Humanize user-facing changes and append them to `src/data/changelog/unreleased.json` via `npm run changelog:add` (`en` + `pl`; rules in [`CHANGELOG.md`](CHANGELOG.md), automation in [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md)). Developer tooling and pure refactors do not need an entry. |
| 5 | **Commit** | [Conventional Commits](https://www.conventionalcommits.org/) with a scope: `feat(updates): …`, `fix(player): …`, `refactor(storage): …`, `docs(agents): …`. Imperative, lowercase summary, bullets in the body. Never skip hooks (`--no-verify`) and never force-push `main`. |
| 6 | **CI** | Pushes and pull requests to `main` run the quality jobs described in [section 11](#11-continuous-integration-cicd). A push to `dev` does not start CI, so run the quality gates locally. To run the jobs on `dev`, push first, then use *Actions → Run workflow* and pick `dev`. |
| 7 | **Release** | Never tag or publish by hand. See below. |

Quality gates by language:

| You changed | Run |
|---|---|
| Rust (`.rs`, including tests) | `cargo fmt --all`, then `cargo fmt --all --check`, then `cargo clippy --workspace --all-targets --all-features -- -D warnings`, then `cargo nextest run --workspace --all-features` (or `cargo test --workspace -- --test-threads=1`) |
| Frontend (`src/`, `scripts/`, frontend config) | `npm run lint`, `npm run typecheck`, `npm test` (there is no JS/TS auto-formatter: match the surrounding style) |
| Changelog (`src/data/changelog/`) | `npm run changelog:validate` (also covered by `npm test`) |
| Shell scripts (`.sh`) | `bash -n <file>` |
| Skills (`skills/`) | `npm run skills:check` |
| Everything | `./tests/run_all_tests.sh --fix`, on Windows `.\tests\run_all_tests.ps1 -Fix` (formats Rust first, then runs the CI-parity suite) |

**Releasing** is prepared locally with one command; the stable release publishes automatically when pushing `main`:

1. On `dev`, run `npm run release:prepare -- [patch|minor|major|X.Y.Z]` (add `--codename "..."` for a titled release; moves the unreleased notes to `src/data/changelog/releases/X.Y.Z.json`, updates README badges, bumps all version files via `packaging/bump-version.sh`, runs `./tests/run_all_tests.sh --fix`, commits on `dev`, merges `dev` → `main` with `--no-ff`, fast-forwards `dev` to that merge, and bumps `dev` to `X.Y.(Z+1)-dev`).
2. Push both branches: `git push origin main dev`.
   - `origin/main` automatically runs CI, builds the Linux (`AppImage`, `.deb`, portable `.tar.gz`) and Windows (NSIS installer, portable `.zip`) packages, generates `SHA256SUMS`, and publishes GitHub Release `vX.Y.Z`.
   - `origin/dev` does not start CI.
3. Optional post-publish (AUR): `npm run release:aur -- X.Y.Z`.

The version bump follows the commit types: `fix`, `docs`, `chore`, `style`, `refactor` → patch; `feat` → minor; `feat!` or any breaking change → major. Full guides: [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md) and [`docs/RELEASING.md`](docs/RELEASING.md).

---

## 6. Agent Skills (Claude Code and Antigravity)

Aura-Lune uses a lean **3-piece baseline stack** shared across **Antigravity and Claude Code**:

1. **Context7 for live documentation**: Version-accurate docs (`React 19`, `Vite 8`, `Vitest 5`, `Tailwind v4`, `Tauri 2`, `gstreamer 0.25`, `sqlx 0.8`) via the Antigravity Marketplace `Context7` plugin (`antigravity-plugins-partners/plugin/context7`) and root `.mcp.json` for Claude Code, replacing static third-party framework skill dumps.
2. **Deterministic verification hooks**: `scripts/agent-verify.mjs` backs local, gitignored hook configs (`.agents/plugins/auralune/hooks.json` for `Stop`, `.claude/settings.json` for `PostToolUse` + `Stop`) so edits are checked automatically before an agent finishes. Point your own hooks at the script; the configs are not committed.
3. **5 repo-owned base workflow skills**: Procedural `SKILL.md` runbooks under `skills/<area>/<name>/`. See the table in [`AGENTS.md`](AGENTS.md#skills-live-docs--verification-hooks).

### How the shared set works

Both agents read the same [`SKILL.md`](https://agentskills.io) format; the repository commits the 5 base skills under `skills/` and links `.agents/skills/` and `.claude/skills/` offline via `npm run skills:install`:

| Agent | Reads skills & hooks from | How they get there |
|---|---|---|
| Antigravity (App and CLI) | `.agents/skills/`, `.agents/plugins/auralune/` | Committed `skills/` symlinked into gitignored `.agents/skills/*` via `npm run skills:install`; optional local `Stop` hook in gitignored `.agents/plugins/auralune/hooks.json`. |
| Claude Code | `.claude/skills/`, `.claude/settings.json`, `.mcp.json` | `.mcp.json` is committed; `.claude/settings.json` (hooks) is gitignored and personal; `.claude/skills/*` symlinks to `.agents/skills/` are gitignored and built by `npm run skills:install`. |

```text
skills/<area>/<name>/            committed · canonical repo-owned base skills
skills-lock.json                 committed · pinned external skills (source, commit, content hash)
.agents/plugins/auralune/        gitignored · optional local workspace plugin (plugin.json, hooks.json)
.agents/skills/<name>            gitignored · symlink to ../../skills/<area>/<name> (or downloaded from skills-lock.json)
.claude/skills/<name>            gitignored · symlink to ../../.agents/skills/<name>
.claude/settings.json            gitignored · optional local Claude Code hooks (PostToolUse + Stop -> scripts/agent-verify.mjs)
.mcp.json                        committed · Claude Code Context7 MCP config
```

Other agents that scan `.agents/skills/` (Codex, Cursor, GitHub Copilot, Gemini CLI) pick up the exact same skills automatically.

### Pinned external skills (`skills-lock.json`)

The downloaded skill files in `.agents/skills/` and `.claude/skills/` are never committed, while `skills-lock.json` pins the four reputable external reference skills (`rust-best-practices`, `tauri-v2`, `vercel-react-best-practices`, `tailwind-design-system`) so `npm run skills:install` restores the exact same versions on any checkout.

### Everyday commands

| Command | Needs network | What it does |
|---|---|---|
| `npm run skills:check` | no | Verifies every skill in `skills/` and `skills-lock.json` resolves in both `.agents/skills/` and `.claude/skills/` and that frontmatter `name` matches its directory (`scripts/skills.test.mjs` also runs under `npm test`). |
| `npm run skills:install` | only if missing locked skills | **Repair.** Installs any missing `skills-lock.json` entries via `npx skills@1.9.0`, recreates `.agents/skills/*` and `.claude/skills/*` symlinks from `skills/`, prunes dangling links, and runs `skills:check`. |

### Adding or updating skills

Keep the committed baseline small (3–5 core workflow skills). Add a new `SKILL.md` only when you notice yourself repeating the exact same correction twice across sessions, and keep it harness-neutral (no instructions that depend on a single client's proprietary tool names).

1. Create `skills/<area>/<name>/SKILL.md` with frontmatter `name: <name>` and a clear trigger `description`.
2. Keep `SKILL.md` concise (<150 lines) and place bulky tables or reference docs in `references/` (one level deep).
3. Run `npm run skills:install` to link both agents and pass `npm run skills:check`, then add a row to [`AGENTS.md`](AGENTS.md#skills-live-docs--verification-hooks).

**Personal skills** that should not be shared (one-off refactoring or debugging utilities) go in your home directory (`~/.claude/skills/` for Claude Code, `~/.gemini/config/skills/` for Antigravity) and are never committed.

### Skill troubleshooting

| Symptom | Fix |
|---|---|
| `skills:check` lists missing entries | `npm run skills:install` (offline). |
| A new or moved skill does not show up | Start a new conversation; in the Antigravity CLI run `/skills reload`. |
| Links are broken after cloning on a filesystem without symlinks | Enable symlinks (Windows: Developer Mode and `git config core.symlinks true`), re-clone, then `npm run skills:install`. |
| `.claude/settings.local.json` or `.claude/worktrees/` shows up in `git status` | Check `.gitignore` ignores `.agents/skills/`, `.claude/skills/`, `.claude/settings.local.json`, and `.claude/worktrees/`. |

---

## 7. Code Quality & Linting

### Rust Code Formatting & Clippy
Always maintain strict formatting and clippy compliance:

```bash
# Format all crates in the workspace
cargo fmt --all

# Check formatting without modifying files
cargo fmt --all -- --check

# Run Clippy linter across all workspace crates (zero warnings, same flags as CI)
cargo clippy --workspace --all-targets --all-features -- -D warnings
```

### Frontend Linting (oxlint & TypeScript)
Aura-Lune uses `oxlint` for high-speed JS/TS linting and TypeScript compiler (`tsc`) for strict type checks:

```bash
# Run oxlint on frontend code
npm run lint

# Run strict TypeScript compilation check (no emit)
npm run typecheck
```

There is no separate JS/TS auto-formatter: match the surrounding style and fix every lint finding.

---

## 8. Testing Protocols

### Unified CI-Parity Test Runner
The repository provides a single, zero-Python bash script that mirrors the CI jobs across both frontend and backend:

```bash
./tests/run_all_tests.sh           # full CI-parity suite
./tests/run_all_tests.sh --fix     # run `cargo fmt --all` first, then the suite
./tests/run_all_tests.sh --fast    # format, lint, typecheck and clippy only (skips the audio tests)
./tests/run_all_tests.sh --bundle  # also build the AppImage (mirrors the dev-release job)
```

On Windows, use the PowerShell version with the same stages. It finds GStreamer and `vcpkg_installed` itself (in a git worktree, the ones of the main checkout) and runs the audio tests without a sound device, as CI does:

```powershell
powershell -ExecutionPolicy Bypass -File tests\run_all_tests.ps1          # full suite
powershell -ExecutionPolicy Bypass -File tests\run_all_tests.ps1 -Fix     # format Rust first
powershell -ExecutionPolicy Bypass -File tests\run_all_tests.ps1 -Fast    # skip the audio tests
powershell -ExecutionPolicy Bypass -File tests\run_all_tests.ps1 -Bundle  # also build and verify the NSIS installer
```

The script executes seven stages and prints how long each one took. On Linux, stage 3 runs in the background while stage 4 compiles, and ends before the audio tests start; the Windows script runs everything in sequence, with stages 2 and 3 swapped:
1. **Rust formatting**: `cargo fmt --all --check`.
2. **Frontend type check and build**: `tsc -b && vite build`.
3. **Frontend lint and tests**: `oxlint` and the Vitest suites (unit tests plus the i18n parity checks).
4. **Clippy**: `cargo clippy --workspace --all-targets --all-features -- -D warnings`.
5. **Rust workspace tests**: all unit and integration tests via `cargo nextest run --workspace --all-features` (`.config/nextest.toml` runs the tests that share the sound device or wait on real timers one at a time, and up to four of the engine tests that play into their own fake output at once; on Windows all engine tests use a fake output), or single-threaded `cargo test` when nextest is not installed.
6. **Desktop smoke test** (run separately only with `--fast`; otherwise part of stage 5): `tests/desktop_smoke_test.rs` verifies that the audio engine boots, storage migrations run, and desktop commands respond.
7. **Shell syntax**: `bash -n` on every script.

### Frontend Unit Tests (Vitest)
To run frontend tests independently:

```bash
# Single run
npm test

# Watch mode for interactive TDD
npm run test:watch
```

### Rust Workspace Unit & Integration Tests
To run Rust tests across all crates:

```bash
cargo nextest run --workspace --all-features   # as in CI
cargo test --workspace -- --test-threads=1     # without nextest
```

To run tests for a specific crate:
```bash
cargo test -p audio-engine
cargo test -p domain
cargo test -p storage
cargo test -p metadata
cargo test -p downloads
```

### Desktop Smoke Test
To test the end-to-end desktop integration:

```bash
cargo test -p auralune-desktop --test desktop_smoke_test -- --nocapture
```

---

## 9. Building for Release

### Standard Release Build (AppImage & .deb)
To produce production-ready Linux distribution packages (AppImage and Debian package):

```bash
npm run tauri build
```

Tauri bundles the application using settings defined in [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json):
- Executes `beforeBuildCommand` (`npm run build`) to generate the optimized web bundle.
- Compiles the Rust backend with `--release` optimizations.
- Packages desktop entries, system icons, and dependencies into `.AppImage` and `.deb`.

### Optimized Standalone Binary
To compile only the optimized binary without building package bundles:

```bash
# Build frontend
npm run build

# Build release backend
cargo build --release -p auralune-desktop
```
The compiled binary will be located at:
```
target/release/auralune-desktop
```

### Release Artifact Outputs
After running `npm run tauri build`, the distribution artifacts are placed in the workspace `target/` directory:
```
target/release/bundle/
├── appimage/
│   └── Auralune_3.2.0_amd64.AppImage
└── deb/
    └── auralune_3.2.0_amd64.deb
```

To test the generated AppImage:
```bash
chmod +x target/release/bundle/appimage/Auralune_*.AppImage
./target/release/bundle/appimage/Auralune_*.AppImage
```

### Flatpak
```bash
packaging/flatpak/build.sh --install
```
Builds offline in the Flatpak sandbox, from source lists generated out of `Cargo.lock` and `package-lock.json`. Required runtimes, permissions and sandbox differences: [`packaging/flatpak/README.md`](packaging/flatpak/README.md).

### Universal Linux Installer (`install.sh`)

Aura-Lune provides a rootless installer script for the latest stable release:
```bash
curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash
```
- Reads the newest version and its SHA-256 from the release's `SHA256SUMS`, and refuses a download that does not match
- Stores the AppImage in `~/.local/share/auralune/auralune.AppImage`, the only place the in-app updater manages
- Writes the launcher `~/.local/bin/auralune` and the menu entry `~/.local/share/applications/auralune.desktop`

The launcher adds the host's GStreamer plugin path, which prevents missing audio sinks on minimal systems such as Arch Linux. Where FUSE is not available it starts the AppImage with `--appimage-extract-and-run`. `auralune --uninstall` removes the app but keeps the library, settings and AI models.

Options (`./install.sh --help`): `--version X.Y.Z` installs a specific release, and `--appimage FILE` installs a local build:
```bash
./install.sh --appimage target/release/bundle/appimage/Auralune_*_amd64.AppImage
```
There is no separate development channel. A local build **replaces** the stable installation, so for everyday development use `npm run tauri dev` or run the built AppImage directly.

Tests: `npx vitest run scripts/install.test.mjs` (a temporary home folder and a fake `curl`, no network).

---

## 10. Troubleshooting & FAQs

### Missing GStreamer Plugins at Runtime
**Symptom**: Audio files fail to play or decode with errors like `no element "uridecodebin"`, `audiodynamic missing`, `flacparse missing`, or `pulsesink missing`.  
**Fix**: Ensure all plugin packages (`gst-plugins-good`, `gst-plugins-bad`, `gst-plugins-ugly`, `gst-libav`) are installed. Aura-Lune's AppImage setup automatically scans `/usr/lib/gstreamer-1.0` and `/usr/lib64/gstreamer-1.0` and populates `GST_PLUGIN_SYSTEM_PATH_1_0`.

> **Headless / sandbox note**: Running the full GStreamer playback tests (`audio-engine`) and `desktop_smoke_test` requires a running PulseAudio/PipeWire session (CI starts `pulseaudio` with `module-null-sink`), and `crates/metadata`'s online Cover Art Archive test currently requires outbound internet access.

### WebKit2GTK ABI Mismatches
**Symptom**: Compilation errors referring to `webkit2gtk-4.0` vs `webkit2gtk-4.1`.  
**Fix**: Aura-Lune targets modern `webkit2gtk-4.1` (using libsoup3). Ensure `libwebkit2gtk-4.1-dev` (or `webkit2gtk4.1-devel`) is installed, rather than the legacy 4.0 (libsoup2) package.

### Audio Pipeline Safety Violations
**Rule**: The audio callback thread in `audio-engine` and `dsp-*` **must never perform heap allocations, file I/O, network requests, or mutex locks**.  
**Verification**: When modifying DSP or GStreamer buffer callbacks, ensure data structures are pre-allocated and communicate with the main thread via atomic counters or lock-free channels.

### Wayland & Desktop Icons
Aura-Lune installs themed icons into `~/.local/share/icons/hicolor` and triggers `gtk-update-icon-cache` automatically when toggling between `lineout` and `classic` styles in the Settings view.

### Testing In-App Updates
The updater (Settings → Updates, `src-tauri/src/updater/`) decides everything from the build identity and the environment, so it can be exercised without publishing a release:

- **Build identity** is embedded by `src-tauri/build.rs`: the commit comes from `AURALUNE_BUILD_COMMIT` (else `GITHUB_SHA`, else `git rev-parse HEAD`), and the channel is `dev` when the version has a `-dev` suffix, else `stable`.
- **What counts as an update**: there is a single stable track. The running version is compared with `releases/latest`, so to see an update offered, build with a version lower than the latest release.
- **Install kind** on Linux comes from `APPIMAGE` and the build profile. Self-update works only when the AppImage sits directly in `~/.local/share/auralune/` and is writable; an AppImage anywhere else gets a notice. With `APPIMAGE` unset, a release build is `system` and a debug build is `dev_server`. Exporting `APPIMAGE=~/.local/share/auralune/auralune.AppImage` for `npm run tauri dev` exercises the managed UI path, but do not press Install there: it would overwrite your real AppImage.
- **Throttling**: the last check time and result live in the `update_last_checked` / `update_last_result` settings; a non-forced check within 6 h returns the cached result. **Check now** always forces a request.
- **Checksums**: releases must ship `SHA256SUMS` (or an asset `digest` from the API). The installer refuses to proceed without either.
- Rust tests: `cargo test -p auralune-desktop --test updates_test --test install_identity_test` (a local HTTP server stands in for GitHub); `cargo test -p domain --test version_test`. Vitest: `useUpdateManager.test.ts`, `UpdatesSettingsView.test.tsx`.

---

## 11. Continuous Integration (CI/CD)

The GitHub Actions workflow is defined in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) and runs on pushes to `main`, pull requests to `main`, and manual triggers (`workflow_dispatch`).

**Checking `dev`:** a push to `dev` does not start the workflow. Run the quality gates locally, or use *Actions → CI/CD & Release Pipeline → Run workflow* and pick `dev`. A manual run executes every quality job and publishes nothing. A later push does not cancel it.

The pipeline runs these quality jobs concurrently (on `ubuntu-24.04`, except `windows-check`). Pull requests run only the jobs for the areas they change:

1. **`frontend` (Frontend Quality & Tests)**:
   - Sets up Node.js 24 LTS with `npm` caching.
   - Runs `npm ci`.
   - Runs `npm run lint` (`oxlint` code quality and React linting).
   - Runs `npm test` (Vitest unit and localization parity tests).
   - Runs `npm run build` (`tsc -b && vite build` TypeScript compilation and asset bundling).

2. **`rust-lint` (Rust Format & Clippy)**:
   - Installs the Rust version pinned in `rust-toolchain.toml` (`rustup toolchain install`).
   - Verifies formatting via `cargo fmt --all --check` before anything is compiled.
   - Installs system libraries through [`.github/actions/setup-system-deps`](.github/actions/setup-system-deps/action.yml) (GStreamer, WebKit2GTK 4.1, Rubber Band, SoundTouch, mold; cached `.deb`s, retried and time-boxed apt calls).
   - Writes a stub `dist/index.html` (Tauri's `frontendDist` only has to exist; the frontend and AppImage jobs build the real bundle).
   - Enforces zero-warning lints via `cargo clippy --workspace --all-targets --all-features --profile ci -- -D warnings`.

3. **`rust-test` (Rust Tests)**:
   - Same toolchain, system libraries (plus PulseAudio) and stub bundle; installs `cargo-nextest`.
   - Starts a headless audio daemon (`pulseaudio -D` with `module-null-sink`) for real pipeline execution.
   - Runs `cargo nextest run --workspace --all-features --cargo-profile ci --profile ci`: tests that share the sound device or real timers run one at a time, engine tests with their own fake output four at a time, the rest in parallel, a test hung for 2 minutes is killed (see [`.config/nextest.toml`](.config/nextest.toml)), and a JUnit report is uploaded.

4. **`windows-check` (Windows Clippy & Tests)**: runs Clippy and the workspace tests on `windows-latest` (x86_64-msvc). It is informational: a failure does not block a release.

5. **`cargo-deny` (Dependency Audit)**: advisories, licenses and bans; report only.

The Rust jobs build with the CI-only `[profile.ci]` from `Cargo.toml` (unoptimised dependencies, minimal debuginfo) and keep separate `Swatinem/rust-cache` entries, saved only from `dev` and `main`. After a push to `main` or a manual run, `prune-caches` deletes superseded cache entries on that branch so the repository stays under GitHub's 10 GB cache limit.

---
*Maintained by Das Letzte Kemonomimi & Aura-Lune Core Engineering Agents.*
