# Scripts

How to use the scripts in this repository. Run every command from the repository root, after `npm install`.

With `npm run`, put `--` before the script's own options: `npm run clean:builds -- --dry-run`.

- [Quick reference](#quick-reference)
- [Everyday development](#everyday-development)
- [Tests](#tests)
- [Changelog](#changelog)
- [Generated files and pictures](#generated-files-and-pictures)
- [Releases](#releases)
- [Installing and packaging on Linux](#installing-and-packaging-on-linux)
- [Packaging on Windows](#packaging-on-windows)
- [Internal scripts](#internal-scripts)

## Quick reference

| I want to… | Run |
|---|---|
| Start the desktop app with live reload | `npm run tauri dev` |
| Check everything before finishing | `./tests/run_all_tests.sh --fix` |
| Update the command list after changing Tauri commands | `npm run gen:commands` |
| Sync commands, events, and check IPC contracts | `npm run ipc:sync && npm run ipc:check` |
| Generate the full Tauri commands & events index | `npm run ipc:docs` |
| Audit all 11 translation dictionaries | `npm run i18n:audit` |
| Run diff-scoped checks on changed files | `npm run check -- --fast` |
| Install opt-in pre-commit & commit-msg git hooks | `npm run hooks:install` |
| Add a changelog note | `npm run changelog:add -- --type fixed --en "…" --pl "…"` |
| Free disk space | `npm run clean:builds` |
| Repair missing agent skills | `npm run skills:install` |
| Preview a release | `npm run release:prepare -- minor --dry-run` |

> [!WARNING]
> These publish something: `release:prepare` with `--push`, `release:aur`, and `packaging/archlinux/publish-to-aur.sh`. Pushing `main` also publishes a release.

## Everyday development

| Command | What it does |
|---|---|
| `npm run tauri dev` | Full desktop app. Removes old builds first. |
| `npm run tauri build` | Release build with installers. Removes old builds first. |
| `npm run dev` | Frontend only, in a browser. Calls to the Rust side fail. |
| `npm run build` | Type check and production frontend build into `dist/`. |
| `npm run preview` | Serves the last frontend build. |
| `npm run lint` | Lints the frontend with oxlint. |
| `npm run typecheck` | Type check only. |

### `clean:builds`

Removes Cargo build output that newer builds have replaced, and output older than 30 days. Cargo rebuilds anything it still needs.

```bash
npm run clean:builds -- --dry-run   # only show the size
npm run clean:builds
```

It does nothing while Cargo is running, or in CI. It respects `CARGO_TARGET_DIR`.

### `check`, `check:fix` and git hooks

Runs diff-scoped checks on changed files, plus fast static `AGENTS.md` hygiene checks (no host `#[cfg(target_os|unix|windows)]`, no inline `mod tests`, no `format!("file://")`, and 500-line file-size warnings).

```bash
npm run check -- --fast              # Fast checks only (pre-commit friendly)
npm run check -- --staged --fast     # Check staged files only
npm run check -- --since HEAD~3      # Check files changed since a git ref
npm run check:fix                    # Auto-format Rust, sync IPC, repair skills, then check
npm run hooks:install                # Opt-in pre-commit & commit-msg hooks
npm run hooks:uninstall              # Remove managed hooks only
node scripts/dev-check.mjs hooks status
```

The `commit-msg` hook validates Conventional Commits with a lowercase imperative summary (for example `fix(player): keep position on seek`). Both hooks carry a `# auralune-managed-hook` marker; existing custom hooks are left alone unless `--force` is passed.

### `i18n`, `i18n:audit` and `i18n:sync`

Manages all translation files under `src/locales/` (read dynamically from `supportedLanguages` in `src/i18n.ts`).

```bash
npm run i18n:audit -- --unused --untranslated   # Check parity, order drift, unused/untranslated candidates
npm run i18n:sync -- --dry-run                  # Preview reordering to match en.json key order
npm run i18n -- add section.key --en "Save" --pl "Zapisz" --fill-en
npm run i18n -- rename section.oldKey section.newKey
npm run i18n -- remove section.oldKey           # Refuses if referenced in src/ unless --force
```

`audit` exits `1` on parity errors (or warnings with `--strict`). `sync` accepts `--prune-stale` and `--fill-missing`.

### `skills:check` and `skills:install`

`skills:check` verifies offline that every agent skill resolves in `.agents/skills/` and `.claude/skills/`. `skills:install` recreates the links and downloads missing external skills; the download needs Node 22.20 or newer. See [DEVELOPMENT.md](DEVELOPMENT.md#6-agent-skills-claude-code-and-antigravity).

### `scripts/perf-snapshot.sh`

Measures CPU, memory, GPU memory and threads of the running app and its WebKit processes, and prints a Markdown table. Linux only; start Auralune first.

```bash
scripts/perf-snapshot.sh                # 30 seconds
scripts/perf-snapshot.sh 60 "library"   # 60 seconds, with a label
```

## Tests

| Command | What it does |
|---|---|
| `npm test` | Frontend and script tests, once. |
| `npm run test:watch` | The same tests, rerun on every change. |
| `npx vitest run <file>` | One test file. |

### `tests/run_all_tests.sh`

Runs the same checks as CI and stops at the first failure: Rust formatting, frontend build, lint and tests, Clippy, Rust tests, and shell script syntax.

| Linux | Windows | Effect |
|---|---|---|
| `--fix` | `-Fix` | Formats the Rust code first. |
| `--fast` | `-Fast` | Replaces the Rust workspace tests with the desktop smoke test. |
| `--bundle` | `-Bundle` | Also builds the AppImage, or builds and verifies the NSIS installer. |
| `--help` | `-Help` | Shows the usage. |

```bash
./tests/run_all_tests.sh --fix
```

On Windows:

```powershell
powershell -ExecutionPolicy Bypass -File tests\run_all_tests.ps1 -Fix
```

The Windows script tests audio without a sound device. Set `AURALUNE_HEADLESS_AUDIO=0` to use the real one.

## Changelog

Notes live in `src/data/changelog/`. Write them for listeners, in English and Polish; the rules are in [CHANGELOG.md](CHANGELOG.md).

### `changelog:add`

Adds a note to `unreleased.json`. `--type` is `added`, `changed` or `fixed`.

```bash
npm run changelog:add -- --type fixed --en "Lyrics no longer overlap." --pl "Teksty utworów już się nie nakładają."
```

For text that is awkward to quote, pass JSON with `--file <path>` or `--stdin`:

```json
{ "type": "fixed", "item": { "en": "…", "pl": "…" } }
```

### `changelog:validate`

Checks every changelog file and warns about technical wording in unreleased notes. Add `-- --strict-human` to turn those warnings into a failure.

### `changelog:promote`

Moves the unreleased notes into `releases/X.Y.Z.json`. `release:prepare` does this for you, so you rarely need it.

```bash
npm run changelog:promote -- 3.1.0 "Codename"
```

`--date YYYY-MM-DD` and `--author "…"` replace the defaults.

### Reading release notes

```bash
node scripts/changelog.mjs notes 3.0.1 notes --lang pl
```

The second argument is `codename`, `date` or `notes`. `packaging/release-notes.sh <X.Y.Z> <field>` does the same in English, for CI.

## Generated files and pictures

### `gen:commands`, `ipc:sync`, `ipc:check` and `ipc:docs`

`gen:commands` rewrites `src/api/commands.generated.ts` from the commands registered in `src-tauri/src/lib.rs` (delegating to `scripts/ipc-sync.mjs`). Never edit generated files by hand.

```bash
npm run ipc:sync    # Regenerate src/api/commands.generated.ts and src/api/events.generated.ts
npm run ipc:check   # Verify codegen, dead/unregistered commands, events, ErrorCode parity, and docs
npm run ipc:docs    # Regenerate docs/developer/tauri-commands-index.md (-- --check to verify only)
```

### `autoeq:generate`

Rebuilds the headphone EQ catalog, `src/data/autoeq/bundle.json`, from [AutoEq](https://github.com/jaakkopasanen/AutoEq). It needs one of these sources:

```bash
npm run autoeq:generate -- --repo /path/to/AutoEq     # local checkout, faster
```

```bash
npm run autoeq:generate -- --commit <40-character sha>   # download
```

| Option | Effect |
|---|---|
| `--out <file>` | Writes somewhere else. |
| `--priority a,b,c` | Order of preferred measurement sources. |
| `--limit <n>` | Keeps only the first `n` profiles. |

### `media:update`

Builds the app and recreates the README pictures in `docs/media/`, using a copy of your library with a made-up listening history. Linux only. Look at the pictures before you commit them.

```bash
npm run media:update -- --only 'library,stats_*' --no-build
```

| Option | Effect |
|---|---|
| `--song <file or words>` | Song in the pictures. |
| `--pick` | Searches your library for the song. Not together with `--song`. |
| `--start <time>` | Position in the song, such as `1:23`. |
| `--lyrics-song <file or words>` | Song of the lyrics picture. |
| `--only <names>` | Only some pictures. |
| `--list` | Names of all pictures. |
| `--no-build` | Reuses the last build. |
| `--keep-temp` | Keeps the temporary profile and log. |

Required programs and more detail: [README pictures](DEVELOPMENT.md#readme-pictures).

## Releases

The full procedure is in [release-pipeline.md](docs/developer/release-pipeline.md).

### `release:prepare`

Run it on a clean `dev` that has unreleased notes. It updates the changelog, badges and versions, runs the full test suite, commits, merges `dev` into `main`, and starts the next `-dev` version. It pushes nothing unless you pass `--push`.

```bash
npm run release:prepare -- minor --codename "Harmonic Horizons" --codename-pl "Harmoniczne Horyzonty" --dry-run
```

The version is `patch`, `minor`, `major` or `X.Y.Z`. Without one, the script picks `minor` if there are `added` notes, otherwise `patch`.

The version may stand before or after options such as `--dry-run`. An unknown option stops the script.

| Option | Effect |
|---|---|
| `--dry-run` | Shows the plan and changes no files or commits. |
| `--codename "…"` | Release title. |
| `--codename-pl "…"` | Title on the Polish README badge. Defaults to `--codename`. |
| `--date YYYY-MM-DD` | Release date. Defaults to today. |
| `--next X.Y.Z-dev` | Next development version. Defaults to the next patch. |
| `--fast` | Runs the test suite with `--fast`. |
| `--pr` | Prepares a `release/vX.Y.Z` branch instead of merging into `main`. |
| `--no-merge` | Commits on `dev` only, without starting the next version. |
| `--no-fetch` | Skips `git fetch` and the check against `origin/dev`. |
| `--push` | Pushes the result, **which publishes the release**. With `--pr`, opens a pull request instead. |

If it fails partway, it prints the commands that restore the starting point. They include `git reset --hard`, so read them first.

### `release:check`

Checks that the changelog is valid and that every file names the same stable version. The version argument is optional and defaults to the version in `Cargo.toml`. It fails on a `-dev` version, so on `dev` that is expected.

```bash
npm run release:check -- 3.0.1
```

### `release:aur`

After the GitHub release is published, this fetches the AppImage checksum, commits it, and **pushes `auralune-bin` to the AUR**. The version argument is optional and defaults to `pkgver` in `packaging/archlinux/PKGBUILD-bin`. It needs an SSH key registered with your AUR account.

```bash
npm run release:aur -- 3.0.1
```

### Steps the release commands run for you

| Script | What it does |
|---|---|
| `packaging/bump-version.sh <X.Y.Z or X.Y.Z-dev>` | Writes the version into every file that holds it. A `-dev` version changes only the app's own files. |
| `packaging/check-release-content.sh <X.Y.Z> [--strict-versions]` | Checks the changelog and README badges, and optionally every version. |
| `packaging/archlinux/update-aur-checksum.sh <X.Y.Z>` | Writes the published AppImage checksum into the Arch package files. |
| `packaging/archlinux/publish-to-aur.sh` | Pushes the Arch package files to the AUR. |

## Installing and packaging on Linux

### `install.sh`

Installs or updates Auralune in `~/.local`. Run it without `sudo`. It needs x86_64 and glibc.

```bash
./install.sh                              # latest release
./install.sh --version 3.0.1              # a specific release
./install.sh --appimage path/to/file.AppImage   # a local build
./install.sh --uninstall                  # keeps your library and settings
```

A local build replaces the installed version.

### AppImage and portable archive

Release AppImages come from `npm run tauri build -- --bundles appimage`.

| Script | What it does |
|---|---|
| `packaging/appimage/verify-appimage.sh [--require-gstreamer] <AppImage>` | Checks that a Tauri-built AppImage really contains Auralune. |
| `packaging/portable/build-portable.sh <AppImage> <out-dir> <version>` | Turns that AppImage into a `.tar.gz` that runs without FUSE. |
| `packaging/appimage/build-appimage.sh` | Builds a simple AppDir in `target/AppDir`, and an AppImage if `appimagetool` is installed. `verify-appimage.sh` does not accept its layout. |
| `packaging/smoke-test.sh` | Checks the release binary, desktop entry, icons and AppDir, then runs the desktop smoke test. Needs a release build. |

`packaging/portable/install-desktop-entry.sh` ships inside the portable archive. Run it from the unpacked folder to add a menu entry, or with `--uninstall` to remove it.

### Flatpak

```bash
packaging/flatpak/build.sh --install
```

Builds into `target/flatpak/`. `--install` also installs it for your user; all options go to `flatpak-builder`. Setup: [packaging/flatpak/README.md](packaging/flatpak/README.md).

## Packaging on Windows

These PowerShell scripts are in `packaging\windows\`. Full setup is in [DEVELOPMENT.md](DEVELOPMENT.md).

| Script | What it does |
|---|---|
| `install-gstreamer.ps1 [-Version] [-Sha256] [-InstallDir]` | Downloads, verifies and installs GStreamer. Needs an elevated PowerShell. |
| `stage-deps.ps1 [-GstRoot] [-VcpkgBin] [-OutDir]` | Copies the GStreamer and vcpkg libraries into `src-tauri\resources\gstreamer`, replacing that folder. |
| `verify-bundle.ps1 -ExePath <exe> [-GstDir]` | Checks that the staged GStreamer works without the system one. |
| `build-portable.ps1 -ExePath <exe> -GstDir <dir> -OutDir <dir> -Version <X.Y.Z>` | Builds the portable `.zip`. |

Run `stage-deps.ps1` before the other two.

## Internal scripts

Other tools run these; you normally do not.

| Script | Used by |
|---|---|
| `scripts/agent-verify.mjs` | Optional hooks of coding agents (`--phase post-tool\|stop --harness claude\|antigravity`): checks changed files. See [agent-pipelines.md](docs/developer/agent-pipelines.md). |
| `scripts/lib/cli.mjs` | The other scripts: options, error messages and running programs. |
| `scripts/flatpak-sources.mjs` | `packaging/flatpak/build.sh`: lists the packages for the offline build. |
| `scripts/changelog-store.mjs` | The changelog and release scripts: reads and writes the changelog files. |
| `scripts/vite-plugin-changelog.mjs` | Vite: gives the app its list of releases. |
| `scripts/readme-media/` | `media:update`. |

The `*.test.mjs` files are tests for these scripts and run with `npm test`.
