# ADR 0024: Database migrations are hand-written and tracked by `PRAGMA user_version`

- **Status**: Accepted
- **Date**: 2026-11-18, one transaction per step since 2026-11-25
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

[ADR 0003](0003-library-scanner-and-sqlite-schema.md) chose SQLite with `sqlx` but did not say how the schema changes over time. The app ran a series of `ALTER TABLE` statements at every start and ignored the results, which caused repeated "duplicate column name" errors.

## Decision

Each schema change is a numbered step written in Rust. SQLite's own `PRAGMA user_version` stores the number of the last step. At startup the app runs the missing steps in order, each in one transaction that also raises the number.

- **Why numbered steps**: stated in the commit's changelog entry: to end the repeated errors at startup.
- **Why not the migration tool that comes with `sqlx`**: rationale unknown. Its feature is enabled in `Cargo.toml`, but the code does not use it.

## Consequences

- A step that fails is rolled back and tried again at the next start.
- A step can run Rust code, not only SQL.
- Steps only go forward. There is no way back to an older schema.
- The basic `CREATE TABLE IF NOT EXISTS` statements still run at every start, before the steps. A table that is dropped must also be removed there, or it comes back.
- Restoring a copy made by a newer version is refused, but an older app that opens a newer database is not stopped.

## Evidence

- [`crates/storage/src/schema.rs`](../../crates/storage/src/schema.rs), [`crates/storage/src/schema_v1_v10.rs`](../../crates/storage/src/schema_v1_v10.rs), [`crates/storage/src/maintenance.rs`](../../crates/storage/src/maintenance.rs), [`crates/storage/tests/schema_migrations_test.rs`](../../crates/storage/tests/schema_migrations_test.rs), [`Cargo.toml`](../../Cargo.toml), [`crates/AGENTS.md`](../../crates/AGENTS.md) ("Per-Crate Rules")
- [`76492063`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/76492063fce3ec452d5c958b0d2e413516fa4b0a) (2026-11-18): introduces `user_version`
- [`ae660d08`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/ae660d08d1228912aa8b8c402f140d76d35dfb94) (2026-11-25): makes every step one transaction
- [`7a2efba3`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/7a2efba340ea670f0acb9d14c2d4d623ba95acdc) (2026-12-22): shows the dropped-table rule in practice
