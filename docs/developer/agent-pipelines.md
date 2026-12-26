# Agent & Contributor Pipelines

A practical map of the automated pipelines in Aura-Lune so both human contributors and AI coding agents follow the exact same workflow. Repository rules remain in [`AGENTS.md`](../../AGENTS.md).

```
  1. Session Bootstrap ──▶ 2. Code & IPC Contract ──▶ 3. Changelog (dev) ──▶ 4. Quality Gates ──▶ 5. CI & Release
   (skills:check)           (gen:commands / tests)     (changelog:add)        (run_all_tests.sh)   (manual CI / release)
```

---

## 1. Session Bootstrap & Skills Pipeline

Aura-Lune commits its 5 repo-owned workflow skills inside `skills/` (paired with Context7 live docs and `scripts/agent-verify.mjs` verification hooks), and links `.agents/skills/` and `.claude/skills/` offline so Antigravity, Claude Code, and Codex share the exact same workflows:

```bash
npm run skills:check      # Fast offline check (symlinks + frontmatter under .agents/ & .claude/)
npm run skills:install    # Offline repair: recreate .agents/skills/* and .claude/skills/* symlinks
```

- **When `skills:check` fails**: run `npm run skills:install` (offline), then reload skills (`/skills reload` or start a new session).
- **Single source of truth**: edit repo-owned base skills only in `skills/<area>/<name>/SKILL.md`, never through the `.agents/skills/` or `.claude/skills/` symlinks. `skills-lock.json` is committed to pin the four external reference skills (`rust-best-practices`, `tauri-v2`, `vercel-react-best-practices`, `tailwind-design-system`), while downloaded files in `.agents/skills/` and `.claude/skills/` remain gitignored.

---

## 2. Typed IPC Contract Pipeline

Whenever you add, rename, or remove a `#[tauri::command]` in `src-tauri/src/lib.rs`:

```bash
npm run gen:commands      # Regenerates src/api/commands.generated.ts from generate_handler![...]
```

- `src/api/ipc.ts` restricts `invoke()` to names present in `commands.generated.ts`.
- `src-tauri/tests/it/ipc_contract_test.rs` enforces that every command called by the frontend exists in `generate_handler![...]` and is registered once.

---

## 3. Changelog & Dev Channel Pipeline

Aura-Lune uses **`src/data/changelog/`** as the **Single Source of Truth** for in-app changelogs and stable GitHub Releases. The rules live in [`CHANGELOG.md`](../../CHANGELOG.md).

| File | Holds |
|---|---|
| `unreleased.json` | Notes for the next release: `added`, `changed`, `fixed`. May be empty. |
| `releases/X.Y.Z.json` | One shipped release: `version`, optional `codename`, `date`, `author` and its notes. Not edited afterwards. |

The order and the latest release follow from the version numbers. [`scripts/changelog-store.mjs`](../../scripts/changelog-store.mjs) is the only code that reads or writes these files; scripts and `vite.config.ts` go through it. The app gets versions, dates and note counts from `virtual:changelog-summaries` ([`scripts/vite-plugin-changelog.mjs`](../../scripts/vite-plugin-changelog.mjs)) and loads the text of a release when it is opened.

### During active work on `dev`

1. If your change affects listeners (features, fixes, UX, speed, security), humanize the description (plain language, no internal file/function/IPC jargon) and add it to `unreleased.json`:
   ```bash
   npm run changelog:add -- --type added --en "..." --pl "..."
   # or: npm run changelog:add -- --stdin < payload.json
   ```
2. Validate the files:
   ```bash
   npm run changelog:validate
   ```
   `scripts/changelog.test.mjs` also runs automatically as part of `npm test` to enforce the schema, file names, `en`/`pl` completeness, and plain wording in unreleased notes.

### How `dev` vs `stable` builds read the changelog

| Build / Channel | Condition | In-App View (`Updates & Changelog`) | GitHub Releases |
|---|---|---|---|
| **Dev branch build** (`tauri dev`) | `buildInfo.channel === "dev"` or `-dev` version | Shows unreleased notes at the top with a `DEV BUILD` badge, plus every release | None: dev builds are not published |
| **Stable release build** (`main`, AUR `auralune-bin`) | `buildInfo.channel === "stable"` | Shows releases only | `packaging/release-notes.sh` reads `notes`/`codename`/`date` from `releases/X.Y.Z.json` |

### On release (`/release`)

1. Move the unreleased notes to the release file of the target version (the codename is optional):
   ```bash
   npm run changelog:promote -- X.Y.Z ["Release Codename"]
   ```
2. Update badges in `README.md` / `README.pl.md`, then verify release readiness:
   ```bash
   packaging/check-release-content.sh X.Y.Z
   ```

---

## 4. Verification & Quality Gate Pipeline

`scripts/agent-verify.mjs` is the deterministic verification loop. Local, gitignored hook configs (`.agents/plugins/auralune/hooks.json` for Antigravity, `.claude/settings.json` for Claude Code) can run it automatically (`PostToolUse` fast file checks in Claude Code + diff-scoped `Stop` checks). Before committing or concluding manual work, run the full CI-parity suite **after your final edit**:

```bash
# Single command matching CI (7 stages: fmt -> oxlint + vitest -> tsc + vite -> clippy -> cargo test -> smoke -> bash -n)
./tests/run_all_tests.sh --fix
```

Targeted checks during iteration:
- **Rust**: `cargo fmt --all && cargo fmt --all --check && cargo clippy --workspace --all-targets --all-features -- -D warnings && cargo nextest run --workspace --all-features` (or `cargo test --workspace -- --test-threads=1` without nextest)
- **Frontend & Scripts**: `npm run lint && npm run typecheck && npm test` (runs both `src/` and `scripts/*.test.mjs`)
- **Shell**: `bash -n <script>.sh`
- **Sandbox note**: Full GStreamer/PulseAudio audio playback tests and `desktop_smoke_test` require access to a running PulseAudio/PipeWire user socket (`DummyOutput` in headless environments).

---

## 5. CI & Push-Driven Release Pipeline

1. **Continuous Integration (`.github/workflows/ci.yml`)**:
   - Runs `frontend` (`bash -n`, `lint`, `test`, `build`) plus parallel Rust jobs: `rust-lint` (`fmt`, `clippy --profile ci`), `rust-test` (headless PulseAudio `cargo nextest run --cargo-profile ci --profile ci`, tests sharing the sound device or real timers serialised via `.config/nextest.toml`), `windows-check` (Clippy and tests on Windows, does not block a release) and `cargo-deny` (advisory only).
   - Runs on pushes and pull requests to `main`. Pushes to `dev` do not start CI: run the local quality gates, or start the workflow by hand (*Actions → Run workflow*, branch `dev`). A manual run on `dev` runs the checks and publishes nothing.
   - Pushes to `main` automatically run `verify-stable-release` → `build-stable-release` (AppImage, `.deb`, portable `.tar.gz`) and `build-stable-windows` (NSIS installer, portable `.zip`) → `publish-stable-release` when the version tag `vX.Y.Z` does not yet exist.
2. **Release Preparation (`dev` → `main`)**:
   - Full guide: [`release-pipeline.md`](release-pipeline.md).
   - Run `npm run release:prepare -- [patch|minor|major|X.Y.Z] [--codename "..."]` on `dev` to promote the unreleased notes, rewrite README badges, bump versions, run tests, merge `dev` → `main`, and start `X.Y.(Z+1)-dev` — then push (`git push origin main dev`) once approved.
   - Optional post-publish AUR sync: `npm run release:aur -- X.Y.Z`.
