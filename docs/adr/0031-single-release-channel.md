# ADR 0031: One release channel, published by pushing `main`

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The project used to publish rolling `dev` builds next to stable releases. The Windows plan judged that this added updater code, a second app identity and large build caches for little benefit.

## Decision

Only `main` publishes. A local command prepares the version, changelog, tests and merge; pushing `main` then releases it. Pushes to `dev` do not start CI. Why CI was turned off for `dev`: **rationale unknown** (the commit gives no reason).

## Consequences

- The updater compares against one version only.
- Every push of a new version to `main` is public, so it needs a person's approval.
- Problems on `dev` surface only through local checks or a manual CI run.

## Sources

- **Files**: `.github/workflows/ci.yml`, `scripts/release.mjs`, `docs/developer/release-pipeline.md`, `docs/developer/plans/windows-support.md`
- **Commits**: `3704e0a` (release by pushing `main`); `469d34a` (dev builds only on request); `a84630b` (retires dev releases); `e96a703` (turns off CI on `dev`); `17cd5f8` (Windows checks required)
