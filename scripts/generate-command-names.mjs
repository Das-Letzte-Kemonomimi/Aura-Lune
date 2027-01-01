#!/usr/bin/env node
// Generates `src/api/commands.generated.ts`: a union of the names of every Tauri command
// registered in `src-tauri/src/lib.rs` (`tauri::generate_handler![...]`).
//
// Run after adding or removing a command:  npm run gen:commands
// `src-tauri/tests/it/ipc_contract_test.rs` checks that the file stays in sync.
import { syncCommandNames } from './ipc-sync.mjs';
import { ROOT } from './lib/cli.mjs';

const names = syncCommandNames(ROOT);
console.log(`Wrote ${names.length} command names to src/api/commands.generated.ts`);
