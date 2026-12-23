# Changelog Rules & Writing Guide

> **Looking for release history?**
> All release notes and unreleased development highlights live in [`src/data/changelog/`](src/data/changelog/) (Single Source of Truth) and are shown directly inside the app under **Settings → Updates & Changelog** and on **GitHub Releases**.

This file defines the rules AI coding agents and contributors **must follow** whenever making user-facing changes in Aura-Lune.

---

## 1. Where & When to Record Changes

- **File to update**: [`src/data/changelog/unreleased.json`](src/data/changelog/unreleased.json) (prefer using `npm run changelog:add` rather than editing JSON by hand).
- **What it holds**: only the notes for the next release, under `added`, `changed` and `fixed`. It has no version or date: the app shows the current `-dev` version, and the release sets the rest. It is empty right after a release.
  - Builds on the **`dev`** channel (`npm run tauri dev` or any `-dev` version) automatically display this entry at the top of **Settings → Updates & Changelog**.
  - Builds on the **`stable`** channel never show unreleased notes.
- **Shipped releases**: each one is its own file, `src/data/changelog/releases/X.Y.Z.json`, written by `changelog:promote`. Edit it later only to correct a mistake. The newest version number is the latest release; nothing else marks it.
- **Never duplicate**: Do not add historical markdown blocks back into this file, do not re-create `CHANGELOG_PENDING.md`, and never hardcode entries inside `ChangelogView.tsx`.

### What needs an entry vs. what does NOT

| Needs a changelog entry | Skip changelog entry |
|---|---|
| New user-facing features, settings, views, hotkeys, audio formats | Internal code refactors with no visible behavior or speed change |
| Audible/visual bug fixes or crash/hang fixes | Test additions, lint cleanups, CI caching, agent skills |
| Measurable performance, memory, or startup improvements listeners feel | Documentation-only edits (`AGENTS.md`, `DEVELOPMENT.md`, `docs/`) |
| Security hardening affecting file/URL handling or config locations | Dependency version bumps unless they fix/change user behavior |

---

## 2. Humanization Rules (Write for Everyday Listeners)

Aura-Lune's changelog is read by music listeners inside the desktop app — **not everyone reading it is a programmer**. Before adding a note:

1. **Describe the user benefit, not the code**: Say *what sounds better, looks cleaner, or works more reliably*, not *how* the code was wired.
2. **Avoid internal implementation jargon**:
   - No internal file names (`lib.rs`, `usePersistedState.ts`, `install.sh`, `pipeline/`).
   - No internal symbol/hook/IPC names (`seek_with_fade`, `invoke()`, `lock_safe`, `PlaybackQueue::set_active_item`, `React.lazy`, `oxlint`, `vitest`, `clippy`).
   - Keep external audio/music terms users know (`FLAC`, `MIDI`, `EQ`, `ReplayGain`, `Crossfeed`, `DSP`, `MPRIS`, `PipeWire`), but drop internal plumbing acronyms (`IPC`, `CSP`, `HMM`, `STFT`, `SQLx`).
3. **One crisp, plain sentence (or two max)** per item. Consolidate related micro-fixes into a single clear bullet instead of listing 5 internal steps.
4. **Humanize before importing**: If drafting notes from commits or technical summaries, rewrite and simplify them *before* running `npm run changelog:add`.

### Examples

| Don't write (too technical) | Do write (listener-friendly) |
|---|---|
| `Fixed seek_with_fade two-stage IPC throttling in WaveformCanvas.tsx.` | `Two-stage seeking on progress sliders and waveforms with smooth time preview while dragging and a pop-free jump on release.` |
| `Split lib.rs from 4914 to 300 lines and removed 11 unused crates.` | *(Omit if purely structural, or if startup improved:)* `Faster app startup and lower memory usage.` |
| `Enforced path check and moved FIFO/socket from /tmp to XDG_RUNTIME_DIR.` | `Moved local playback control files into a private per-user runtime folder and hardened file/cover path checks.` |

---

## 3. Sections & Required Languages

Notes are sorted into three sections:
- **`added`** — New features, views, controls, modes, or capabilities.
- **`changed`** — Improvements, redesigns, performance gains, or localization updates.
- **`fixed`** — Bug fixes, crash/hang prevention, audio/timing accuracy fixes, and security hardening.

Every item must provide non-empty strings in exactly **two** languages, which keeps the bundled file small. Validation rejects any other key.
- `en` (English — also used for GitHub Release notes and shown to every non-Polish interface language)
- `pl` (Polski)

---

## 4. Pipeline Commands (for Agents & Maintainers)

Full workflow reference: [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md).

```bash
# Add a humanized note to unreleased.json
npm run changelog:add -- \
  --type fixed \
  --en "Fixed gapless transitions stopping when the window is minimized." \
  --pl "Naprawiono przechodzenie między utworami przy zminimalizowanym oknie."

# Or pipe JSON via stdin to avoid shell-quoting issues
npm run changelog:add -- --stdin <<'EOF'
{
  "type": "changed",
  "item": {
    "en": "...",
    "pl": "..."
  }
}
EOF

# Validate every file: schema, file names, en/pl parity, and jargon in unreleased notes
npm run changelog:validate

# At release time (/release): move the unreleased notes to releases/X.Y.Z.json (codename optional)
npm run changelog:promote -- 1.2.0 "Release Codename"
```
