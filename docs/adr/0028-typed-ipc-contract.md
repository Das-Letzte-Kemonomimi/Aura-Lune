# ADR 0028: A checked contract between frontend and backend commands

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

Tauri commands are called by name. Calls to commands that did not exist, such as `set_shuffle`, once went nowhere without anyone noticing.

## Decision

Command names are generated from the Rust handler list into a TypeScript union, and one wrapper is the only allowed way to call them. A Rust test compares both sides. Every command fails with a typed error code, so the UI reacts to the category instead of the message text.

## Consequences

- A misspelt or removed command is a compile error.
- Contributors must regenerate the list after changing commands, or the test fails.
- Only command names and error codes are generated or checked. Argument and result types are still kept in step by hand.

## Sources

- **Files**: `src/api/ipc.ts`, `scripts/generate-command-names.mjs`, `src-tauri/tests/it/ipc_contract_test.rs`, `src-tauri/src/commands/error.rs`
- **Commits**: `f93b179` (generated names and the single wrapper); `00de2a1` (typed error codes); `7f9f6d9` (contract test and the missing commands); `6308a70` (shared IPC sync tooling)
