# AI Agent Instructions

Aura-Lune is a Linux-first music player (Windows is also supported) with audiophile-grade DSP and real-time stem separation. It is a Tauri 2 desktop app: a React 19 + TypeScript frontend talks over typed IPC to a Rust host, which drives a GStreamer 0.25 audio engine and an SQLite library.

## Where to look

This file holds the rules for the whole repository. Before you edit a file, also read the nearest `AGENTS.md` above it.

| Path | Guide |
|---|---|
| `src/` (React frontend) | [`src/AGENTS.md`](src/AGENTS.md): IPC, live playback state, views, modals, i18n, Vitest |
| `src-tauri/` (Tauri host, crate `auralune-desktop`) | [`src-tauri/AGENTS.md`](src-tauri/AGENTS.md): commands and their error, path and blocking contracts; setup; updater |
| `crates/` (engine, storage, …) | [`crates/AGENTS.md`](crates/AGENTS.md): real-time audio safety, storage migrations, HTTP and path rules |

Read these when the task needs them:

- [`DESIGN.md`](DESIGN.md): how the interface should look (colours, type, layout, components, do's and don'ts); read it before any visible change
- [`docs/developer/README.md`](docs/developer/README.md): index of module maps, hook lists, the test matrix and updater design
- [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md): IPC codegen, changelog and verification workflows, end to end
- [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md): releases and the `dev` → `main` merge
- [`CHANGELOG.md`](CHANGELOG.md): how to write changelog entries
- [`DEVELOPMENT.md`](DEVELOPMENT.md): system packages, toolchain, agent skills, troubleshooting
- [`SCRIPTS.md`](SCRIPTS.md): usage reference for all npm, test, release, and packaging scripts

`CLAUDE.md` and `GEMINI.md` only point to the `AGENTS.md` files. Put shared instructions in `AGENTS.md`, never in the pointer files.

## Commands

```bash
npm install                    # Frontend deps (one package.json, at the root)
npm run tauri dev              # Full desktop app with Vite HMR
npm run dev                    # Frontend only, in a browser (IPC calls fail)

# Single tests
npx vitest run src/hooks/useToasts.test.ts
cargo test -p storage --test schema_migrations_test

# After adding, renaming or removing a Tauri command
npm run gen:commands           # Refreshes src/api/commands.generated.ts

# Free disk space: removes builds that newer ones replaced (also runs before `npm run tauri` and the full test suite)
npm run clean:builds            # -- --dry-run only shows the size

# Skill links missing or broken (e.g. fresh checkout)
npm run skills:check
npm run skills:install
```

## Verify before finishing

Run the checks for every language you touched, after your last edit. A task is done when they pass with 0 errors and 0 warnings. Pushes to `dev` do not trigger CI, so nothing else catches a failure before `main`.

Run each check once. The "Several areas" row replaces the others: do not run them as well.

| Changed | Run |
|---|---|
| Rust (`.rs`, including tests) | `cargo fmt --all`, then `cargo clippy --workspace --all-targets --all-features -- -D warnings`, then the affected tests |
| `src/`, `scripts/` or frontend config | `npm run lint`, `npm run typecheck`, `npm test` |
| `src/data/changelog/` | `npm run changelog:validate` |
| `skills/` | `npm run skills:check` |
| Shell scripts | `bash -n <file>` |
| Several areas | `./tests/run_all_tests.sh --fix` (formats Rust, then runs the full CI-parity suite; `--fast` skips the long audio tests). On Windows: `.\tests\run_all_tests.ps1 -Fix` |

For the whole Rust workspace use `cargo nextest run --workspace --all-features`, as CI does. Without nextest, use `cargo test --workspace --all-features -- --test-threads=1`: audio and desktop tests share system state and fail when run in parallel. Playback tests need the GStreamer plugins listed in `DEVELOPMENT.md`.

If a check cannot run in your environment, say which one and why.

## Conventions

- **Package manager**: npm only, never pnpm, yarn or bun.
- **No Python**: tooling and tests are Rust or TypeScript/Node.
- **Language**: code, comments, docs, error contexts and commit messages are in English. Translate Polish comments when you edit the lines they describe.
- **Formatting**: `rustfmt` defaults for Rust. List commits that only reformat in `.git-blame-ignore-revs`. TypeScript has no auto-formatter, so match the surrounding code.
- **Control flow**: prefer early returns over nested conditionals.
- **Rust strings**: `format!("{variable}")`, not `format!("{}", variable)`.
- **Errors**: crates return their own `thiserror` enums and Tauri commands return `Result<T, CommandError>`, never `Result<_, String>`. In TypeScript use `catch (e: unknown)` with `errorMessage(e)`.
- **Tests**: cover business logic and edge cases of working behaviour. When a feature is removed, delete its tests; do not assert that it is absent.
- **Test location**: Rust tests go in the crate's `tests/` directory or a companion `_test.rs` included with `#[cfg(test)] #[path = "…"]`, never an inline `mod tests { … }`. Frontend tests sit next to their source as `*.test.ts(x)`.
- **Toolchain**: Rust is pinned in `rust-toolchain.toml`. Do not bump it as a side effect, because every new rustc invalidates the CI build cache.
- **Library docs**: look up APIs with Context7 before web search, using the versions in `package.json` and `Cargo.toml`. Use Tauri v2 docs only.

## Security

- **User audio files are read-only**, except for explicit tag edits, renames and the "Update YouTube Covers" action (it replaces only the embedded picture), which resolve the file from the database by `track_id`.
- **Network traffic belongs in Rust.** Never loosen the CSP in `src-tauri/tauri.conf.json` to make calls from the WebView.
- **Paths and URLs from the UI are untrusted.** Validate them with the helpers described in the `src-tauri/` and `crates/` guides before any read, write or request.
- **Secrets**: never commit tokens or API keys (Last.fm, ListenBrainz, AcoustID, `RELEASE_TOKEN`).

## Git and changelog

- Work on `dev`. Large changes go on a topic branch merged into `dev`. `main` only receives releases.
- Use Conventional Commits with a scope and an imperative, lowercase summary: `fix(player): …`, `refactor(storage): …`. Put details in body bullets.
- Never force-push `main`, push tags by hand or skip hooks (`--no-verify`).
- For changes listeners will notice, add a plain-language entry in English and Polish with `npm run changelog:add`. Skip it for refactors, tests, CI and docs.

## Releases

Pushing `main` publishes a release. Never push, merge to `main` or publish without the user's explicit confirmation.

1. On `dev`, run `npm run release:prepare -- [patch|minor|major|X.Y.Z]`. It handles the version bump, changelog, tests and the merge into `main`; do not edit version strings by hand.
2. After the user approves, run `git push origin main dev`.

Choose the bump from the changes: only fixes, docs or internal work → patch; new backward-compatible features → minor; anything that breaks user data, installs or public behaviour → major. Follow the `release` skill for the full procedure.

## Skills, Live Docs & Verification Hooks

Procedures live in skills. Use the matching one before you start:

| Skill | Use when |
|---|---|
| `tailwind-v4` | Writing any `className`/`style`, theme token or `components/ui/` primitive in `src/` |
| `tauri-ipc-feature` | Changing a Tauri command, `auralune://*` event, `SETTING_KEYS` entry or SQLite migration |
| `audio-dsp-change` | Editing `crates/audio-engine`, `crates/dsp-*`, the GStreamer pipeline or analyzer code |
| `i18n-and-changelog` | Adding user-visible strings (`src/locales/*.json`) or changelog entries |
| `release` | Preparing or publishing a version |

Edit skills only in `skills/<area>/<name>/SKILL.md`; `.agents/skills/` and `.claude/skills/` are generated links. `scripts/agent-verify.mjs` is the shared entry point for optional local agent hooks, whose configs are gitignored.
