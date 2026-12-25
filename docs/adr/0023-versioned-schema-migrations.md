# ADR 0023: Hand-written migrations tracked by `PRAGMA user_version`

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

ADR 0003 chose SQLite through `sqlx` but did not say how the schema evolves. `sqlx` has its own migration system, which this project does not use. Why not: **rationale unknown**.

## Decision

Migrations are numbered steps in Rust code. Each step runs in one transaction and sets `PRAGMA user_version`. Unversioned schema changes at start-up are forbidden.

## Consequences

- A step can mix SQL with Rust logic, such as data repair and backfills.
- There is no down-migration, so older app versions are not catered for.
- Old steps must stay in the code. The schema is at version 29.

## Sources

- **Files**: `crates/storage/src/schema.rs`, `crates/storage/src/schema_v1_v10.rs` and the later `schema_v*.rs` files, `crates/AGENTS.md` (Per-Crate Rules)
- **Commits**: `97ca9fe` (v11, a typical step); `309a86b` (v10, with a backfill); Introducing commit: not in the available history (shallow clone).
