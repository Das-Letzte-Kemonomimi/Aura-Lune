# AI Agent Instructions

## Overview

Aura-Lune is a Linux-first, Poweramp- and foobar2000-inspired music player with anime aesthetics, audiophile-grade DSP and real-time stem separation. It is a Tauri 2 desktop app: a React 19 + TypeScript frontend talks over typed IPC to a Rust host, which drives a GStreamer 0.25 audio engine and an SQLite library.

```
src/          React 19 frontend                      → src/AGENTS.md
src-tauri/    Tauri host crate `auralune-desktop`    → src-tauri/AGENTS.md
crates/       Core Rust crates (engine, storage, …)  → crates/AGENTS.md
tests/        CI-parity runner + fixtures
packaging/    AppImage, Arch packages, release helpers
docs/         developer/ reference, adr/, RELEASING.md
```

## Where instructions live

This file holds the rules for the whole repository. Each area has its own `AGENTS.md` with the rules for that code. Before you edit a file, read the nearest `AGENTS.md` above it, in addition to this one.

| Path | Guide | Covers |
|---|---|---|
| `src/` | [`src/AGENTS.md`](src/AGENTS.md) | React frontend: IPC, live playback state, views, modals, i18n, Vitest |
| `src-tauri/` | [`src-tauri/AGENTS.md`](src-tauri/AGENTS.md) | Tauri host: commands and their error, path and blocking contracts; setup; updater |
| `crates/` | [`crates/AGENTS.md`](crates/AGENTS.md) | Core crates: real-time audio safety, storage migrations, HTTP and path rules |
| deep reference | [`docs/developer/README.md`](docs/developer/README.md) | Module maps, hook lists, test matrix, updater design |
| agent pipelines | [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md) | End-to-end automated pipelines (skills, IPC codegen, changelog, quality gates) |
| release & merge | [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md) | Local `release:prepare` (`dev` → `main` merge + bump) and push-driven CI publishing |
| changelog rules | [`CHANGELOG.md`](CHANGELOG.md) | Humanization guide, `src/data/changelog.json` rules, and `npm run changelog:*` commands |
| setup, pipeline, skills | [`DEVELOPMENT.md`](DEVELOPMENT.md) | System packages, toolchain, the development pipeline, installing and updating the agent skills ([Agent skills](DEVELOPMENT.md#6-agent-skills-claude-code-and-antigravity)) |

`CLAUDE.md` and `GEMINI.md` files only point back to these `AGENTS.md` files. Put instructions in `AGENTS.md`, never in the pointer files.

## Core Rules

### New Sessions

- Read the `AGENTS.md` for the area you will touch and skim `docs/developer/README.md`.
- Check `git status` and the current branch. Day-to-day work happens on `dev`.
- Run `npm run skills:check` at session start if setting up a fresh checkout (links `.agents/skills/` and `.claude/skills/` offline from `skills/` via `npm run skills:install`).

### Development Practices

**CRITICAL:** Follow these strictly:

0. **Use npm only**: one `package.json` at the repo root. Use `npm install`, `npm run …`. Never pnpm, yarn or bun.
1. **Read Before Editing**: always read files first to understand context.
2. **Follow Established Patterns**: use the patterns in the `AGENTS.md` files and in `docs/developer/`.
3. **Senior Architect Mindset**: think about real-time audio safety, performance, maintainability and testability.
4. **Batch Operations**: use multiple tool calls in a single response.
5. **Match Code Style**: follow the formatting and patterns of the code around you.
6. **Test Coverage**: write tests for business logic and edge cases.
7. **Quality Gates**: run the checks below after significant changes and before finishing.
8. **No Unsolicited Commits**: commit only when explicitly asked.
9. **Early Returns**: prefer guard clauses over nested conditionals, in Rust and TypeScript.
10. **Zero Python**: tooling and tests stay native Rust (`cargo test`) and TypeScript (`vitest`). Never add Python scripts or harnesses.

**CRITICAL:** Use Tauri v2 docs only. Use Context7 for framework docs before web search. Use modern Rust formatting: `format!("{variable}")`.

> [!IMPORTANT]
> 1. **Pragmatic Testing (No Tests for Removed Features)**: Tests must strictly verify active invariants, working functionality, and edge cases. **Never write tests asserting that deliberately removed features, deprecated endpoints, or deleted UI elements do not exist**. Obsolete tests must simply be removed or updated.
> 2. **ALWAYS FORMAT, LINT & VERIFY BEFORE FINISHING (NON-NEGOTIABLE)**: Before committing, and before declaring any task done, **every agent MUST run the formatters and checks for every language it touched**. CI fails on a single unformatted line, and a task is *not finished* until all of these pass with 0 errors and 0 warnings:
>    - **Rust** (any `.rs` change, including tests): run `cargo fmt --all` (this *applies* formatting; then confirm with `cargo fmt --all --check`), then `cargo clippy --workspace --all-targets --all-features -- -D warnings`.
>    - **Frontend / Node.js** (any change under `src/`, `scripts/` or the frontend config files): run `npm run lint` (oxlint), `npm run typecheck` (`tsc -b`) and `npm test` (Vitest). There is no separate JS/TS auto-formatter. Match the surrounding code style and fix every lint finding.
>    - **Shell scripts** (any `.sh` change): `bash -n <file>`.
>    - Simplest path: `./tests/run_all_tests.sh --fix` from the repository root (runs `cargo fmt` first, then the full CI-parity suite).
>    - Re-run the formatters **after your last edit** (formatting after the final change, not before it) and commit the formatting result together with the work. Never hand work back with "CI will format it" or an unchecked formatting state.

## Build & Test Commands

```bash
# Setup (system packages: see DEVELOPMENT.md)
npm install                    # Frontend deps (root package.json)
cargo check --workspace        # Rust workspace compiles

# Dev
npm run tauri dev              # Full desktop app with Vite HMR on :5173
npm run dev                    # Frontend only in a browser (no Tauri APIs)

# Quality gates (run before committing)
cargo fmt --all
cargo clippy --workspace --all-targets --all-features -- -D warnings
npm run lint                   # oxlint
npm run typecheck              # tsc -b
npm test                       # Vitest (jsdom)
./tests/run_all_tests.sh --fix # Everything above + Rust tests + smoke test + bash -n

cargo nextest run --workspace --all-features   # Rust workspace tests as in CI (audio/desktop tests serialised)

# Single tests
npx vitest run src/hooks/useToasts.test.ts
cargo test -p storage --test schema_migrations_test
cargo test -p auralune-desktop --test ipc_contract_test

# Code generation & changelog
npm run gen:commands           # Refresh src/api/commands.generated.ts after adding/removing a command
npm run changelog:add          # Append a humanized en + pl entry to the active dev entry in changelog.json
npm run changelog:validate     # Check changelog.json schema, dev/latest flags, and en/pl parity
npm run changelog:promote      # Promote the active dev entry to a stable X.Y.Z release

# Agent skills (offline symlink check/repair from skills/)
npm run skills:check           # Verify both .agents/skills/ and .claude/skills/ links
npm run skills:install         # Repair local symlinks for Antigravity, Claude Code & Codex

# Builds
npm run build                  # tsc -b && vite build
npm run build:dev:remote       # CI: build & publish the rolling dev-build from origin/dev (gh CLI)
npm run tauri build -- --bundles appimage
./tests/run_all_tests.sh --bundle

# Release & merge pipeline (dev -> main, never push without explicit user yes)
npm run release:prepare        # Promote changelog, update badges, bump versions, test, merge dev->main, bump dev
npm run release:check          # Verify cross-file version parity & changelog validity
npm run release:aur            # Post-publish: sync AppImage SHA-256 checksum & push auralune-bin to AUR
packaging/bump-version.sh X.Y.Z
```

## Code Style

- **Formatting**: `rustfmt` defaults for Rust. TypeScript has no auto-formatter: match the surrounding style.
- **Errors**: crates return their own `thiserror` enums, and Tauri commands return `Result<T, CommandError>`. Never `Result<_, String>` in new code. In TypeScript use `catch (e: unknown)` with `errorMessage(e)`.
- **Tests outside production sources**: no inline `#[cfg(test)] mod tests` blocks. Use the crate's `tests/` dir, or a companion `_test.rs` referenced with `#[cfg(test)] #[path = "…"]`.
- **Language**: everything is in English: code, identifiers, code comments, docs, error contexts and commit messages. When you edit a file that still has Polish comments, translate the ones you touch. In [`src/data/changelog.json`](src/data/changelog.json), every entry ships in English and Polish only (`en`, `pl`); other UI languages show English.
- **Toolchain**: Node.js 22 LTS (`.nvmrc`), npm ≥ 10; Rust pinned in `rust-toolchain.toml` (currently 1.100.1, edition 2021) with `rustfmt` and `clippy`; bump it deliberately, since every new rustc invalidates the CI build cache. Optional but recommended: `cargo install cargo-nextest --locked` (the CI test runner).

## Testing

- Rust tests live in each crate's `tests/` directory (or `src/*_test.rs` companions). Frontend tests live next to their sources as `*.test.ts(x)` and run in Vitest with jsdom.
- `./tests/run_all_tests.sh` mirrors CI in seven stages: rustfmt check → oxlint + Vitest → `tsc -b && vite build` → clippy → workspace tests (`cargo nextest run --workspace --all-features`, falling back to `cargo test --workspace --all-features -- --test-threads=1` without nextest; the smoke test is included) → desktop smoke test (on its own only with `--fast`) → `bash -n` on every script. In CI, `rust-lint` and `rust-test` run in parallel with the `ci` cargo profile; `.config/nextest.toml` runs audio/desktop tests one at a time and kills a test hung for 2 minutes. Flags: `--fix` (format first), `--fast` (skip long audio tests), `--bundle` (also build the AppImage).
- GStreamer playback tests need the system plugins listed in `DEVELOPMENT.md`. Run the Rust suite single-threaded.
- The test matrix per crate is in [`docs/developer/testing.md`](docs/developer/testing.md).

## Security Considerations

- **User files are read-only**: the player never modifies a user's audio files except through explicit tag edits and renames, resolved from the database by `track_id` (see `docs/architecture.md` §7).
- **WebView CSP**: `src-tauri/tauri.conf.json` has a strict `csp` and `devCsp`, guarded by `src-tauri/tests/security_config_test.rs`. Never loosen `connect-src` to make network calls from the WebView. Network traffic belongs in Rust.
- **Paths from the UI** go through `commands/paths.rs` (`ensure_writable` / `ensure_readable`) and `domain::paths::check_write_target`. Never read or write a raw UI string path.
- **Outbound HTTP**: URLs chosen by the UI must pass `metadata::net_guard::ensure_public_https_url`. HTTP clients come from `metadata::http::build_client`, which refuses redirects to private hosts.
- **Updater**: GitHub hosts only. Installation needs a SHA-256 from the asset digest or `SHA256SUMS`, otherwise it is refused.
- **IPC files** live only in the private `$XDG_RUNTIME_DIR/auralune/` (0700), never directly in `/tmp`.
- **Secrets**: never commit tokens or API keys (Last.fm, ListenBrainz, AcoustID, `RELEASE_TOKEN`). User credentials live in the app settings database, not in the repo.

## Commits & Pull Requests

- **Conventional Commits** with a scope, as in the history: `feat(updates): …`, `fix(player): …`, `refactor(storage): …`, `ci(release): …`, `docs(agents): …`. Imperative, lowercase summary; bullets in the body for details.
- **Branches**: integrate on `dev`. Large changes go on a topic branch merged into `dev`. `main` only receives release PRs (`release/vX.Y.Z` → `main`, merge commit).
- **Changelog**: read [`CHANGELOG.md`](CHANGELOG.md) and follow [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md). For user-facing changes on `dev`, rewrite notes in plain, non-technical language for listeners and add them directly to [`src/data/changelog.json`](src/data/changelog.json) (`"isDev": true`) via `npm run changelog:add` (two languages only: `en`, `pl`), then verify with `npm run changelog:validate`. Do not add entries for internal-only refactors, tests, CI, or docs.
- **Never** force-push `main`, push tags by hand, skip hooks (`--no-verify`) or add a second release path.

## Releases: DO NOT push or publish without confirmation

Aura-Lune uses a **local-prepare, push-to-publish** pipeline defined in [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md) (overview: [`docs/RELEASING.md`](docs/RELEASING.md), [Polish](docs/RELEASING.pl.md); skill: [`release`](skills/system/release/SKILL.md)):

1. Prepare on `dev`: `npm run release:prepare -- [patch|minor|major|X.Y.Z] --codename "..."` (promotes `changelog.json`, updates README badges, bumps all manifests, runs full tests, commits, merges `dev` → `main` with `--no-ff`, fast-forwards `dev` to that merge, and starts `X.Y.(Z+1)-dev` on `dev`).
2. Only after user approval: `git push origin main dev`. Both pushes run CI. `main` publishes `vX.Y.Z` (AppImage + `.deb` + `SHA256SUMS`) automatically. `dev` only runs the checks: the rolling `dev-build` is built manually (`npm run build:dev:remote`, or *Actions → Run workflow* on `dev`).
3. Optional post-publish (AUR): `npm run release:aur -- X.Y.Z`.

### Version bump keywords (semantic versioning)

| Conventional commit type | Release type | Version bump |
|---|---|---|
| `fix:`, `docs:`, `chore:`, `style:`, `refactor:` | **patch release** | `Z` +1 (1.1.5 → 1.1.6) |
| `feat:` (backward-compatible) | **minor release** | `Y` +1 (1.1.5 → 1.2.0) |
| `feat!:` / breaking change (settings or DB format without migration, removed IPC behaviour, dropped install path) | **major release** | `X` +1 (1.1.5 → 2.0.0) |

**Rule of thumb:** only fixes, docs or internal refactors → patch. New features, views or commands that keep existing behaviour → minor. Breaking user data, installs or public behaviour → major.

## Skills, Live Docs & Verification Hooks

Aura-Lune keeps a lean **3-piece baseline stack** shared across Antigravity and Claude Code ([`DEVELOPMENT.md`](DEVELOPMENT.md#6-agent-skills-claude-code-and-antigravity)):

1. **Live Docs (Context7)**: Use Context7 (`resolve-library-id` → `query-docs`) with explicit library versions (`React 19`, `Vite 8`, `Vitest 5`, `Tailwind v4`, `Tauri 2`, `gstreamer 0.25`, `sqlx 0.8`) instead of static doc dumps or memory. Configured via the Antigravity Marketplace `Context7` plugin and root `.mcp.json` for Claude Code.
2. **Deterministic Verification Loop**: `scripts/agent-verify.mjs` is the entry point for local, untracked agent hooks (`Stop`, plus fast Claude Code `PostToolUse` checks) that run diff-scoped formatting, linting, typechecking, and tests before concluding. The hook configs (`.agents/plugins/auralune/`, `.claude/settings.json`) are gitignored and personal; the script is the shared part.
3. **5 Repo Base Skills** (`skills/<area>/<name>/SKILL.md`, symlinked to `.agents/skills/` and `.claude/skills/`): keep skills concise, procedural, and harness-neutral; only add a new skill after repeating the exact same correction twice. Additional external skills (Rust, Tauri, React, Tailwind) can be installed locally via `npx skills` and stay gitignored.

| Skill | Use when |
|---|---|
| `tailwind-v4` | Writing or migrating any `className`/`style`, theme token, or `components/ui/` primitive in `src/` |
| `tauri-ipc-feature` | Adding, renaming, or changing a Tauri command, `auralune://*` event, `SETTING_KEYS` entry, or SQLite schema migration |
| `audio-dsp-change` | Editing `crates/audio-engine`, `crates/dsp-*`, GStreamer pad probes/pipeline, or real-time DSP / analyzer code |
| `i18n-and-changelog` | Adding user-visible UI strings (`src/locales/*.json`) or recording listener-facing changes in `src/data/changelog.json` |
| `release` | Preparing or publishing `vX.Y.Z` (`release:prepare`, `dev` → `main` merge, CI release, AUR sync) |
