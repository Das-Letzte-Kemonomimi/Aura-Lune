// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditIpc,
  extractBackendEvents,
  extractDefinedCommands,
  extractErrorCodes,
  extractFrontendEvents,
  extractFrontendInvokes,
  extractRegisteredCommands,
  renderCommandIndexMarkdown,
  syncCommandNames,
  syncEventNames,
  writeCommandIndexDocs,
} from './ipc-sync.mjs';

let root;

const writeFile = (rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
};

const seedFixture = () => {
  writeFile(
    'src-tauri/src/lib.rs',
    `pub fn run() {
  tauri::generate_handler![
    commands::play,
    commands::get_status,
  ];
}`,
  );
  writeFile(
    'src-tauri/src/commands/playback.rs',
    `/// Starts playback.
#[tauri::command]
pub async fn play() -> Result<(), CommandError> {
  let _ = app.emit(PLAY_EVENT, ());
  Ok(())
}

#[tauri::command]
/// Returns the current playback status snapshot.
pub fn get_status() -> Result<(), CommandError> {
  let _ = app.emit("queue_changed", ());
  Ok(())
}`,
  );
  writeFile(
    'src-tauri/src/commands/error.rs',
    `pub enum ErrorCode {
  Storage,
  ToolMissing,
}`,
  );
  writeFile(
    'src-tauri/src/setup/ticker.rs',
    `pub const PLAY_EVENT: &str = "auralune://playback-status";
pub fn tick() {
  let _ = app.emit(PLAY_EVENT, ());
}`,
  );
  writeFile(
    'src/api/ipc.ts',
    `const IPC_ERROR_CODES = [
  'storage',
  // Offer Settings.
  'tool_missing',
  'unknown',
] as const;`,
  );
  writeFile(
    'src/hooks/usePlayer.ts',
    `const STATUS_EVENT = 'auralune://playback-status';
export function usePlayer() {
  invoke('play');
  invoke<Status>('get_status');
  useTauriEvent(STATUS_EVENT, () => {});
  useTauriEvent('queue_changed', () => {});
  useTauriEvent('tauri://drag-drop', () => {});
}`,
  );
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-sync-test-'));
  seedFixture();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('ipc-sync extractors', () => {
  it('extracts registered commands, command metadata, events, invokes, and error codes', () => {
    expect(extractRegisteredCommands(root)).toEqual(['get_status', 'play']);

    const defined = extractDefinedCommands(root);
    expect(defined).toEqual([
      {
        name: 'get_status',
        file: 'src-tauri/src/commands/playback.rs',
        isAsync: false,
        doc: 'Returns the current playback status snapshot.',
      },
      {
        name: 'play',
        file: 'src-tauri/src/commands/playback.rs',
        isAsync: true,
        doc: 'Starts playback.',
      },
    ]);

    const { emittersByEvent } = extractBackendEvents(root);
    expect([...emittersByEvent.get('auralune://playback-status')].sort()).toEqual([
      'src-tauri/src/commands/playback.rs',
      'src-tauri/src/setup/ticker.rs',
    ]);
    expect([...emittersByEvent.get('queue_changed')]).toEqual(['src-tauri/src/commands/playback.rs']);

    expect([...extractFrontendInvokes(root).keys()].sort()).toEqual(['get_status', 'play']);
    expect([...extractFrontendEvents(root).keys()].sort()).toEqual([
      'auralune://playback-status',
      'queue_changed',
      'tauri://drag-drop',
    ]);
    expect(extractErrorCodes(root)).toEqual({
      rustCodes: ['storage', 'tool_missing'],
      tsCodes: ['storage', 'tool_missing'],
    });
  });
});

describe('ipc-sync sync, check, and docs', () => {
  it('generates commands, events, and docs that pass auditIpc', () => {
    syncCommandNames(root);
    syncEventNames(root);
    writeCommandIndexDocs(root);

    const audit = auditIpc(root);
    expect(audit.errors).toEqual([]);
    expect(audit.warnings).toEqual([]);

    const md = renderCommandIndexMarkdown(root);
    expect(md).toContain('| `play` | async | 1 | Starts playback. |');
    expect(md).toContain('| `auralune://playback-status` | Backend |');
    expect(md).toContain('| `tauri://drag-drop` | Tauri built-in |');
  });

  it('catches dead commands, unregistered commands, orphan events, and error-code drift', () => {
    syncCommandNames(root);
    syncEventNames(root);
    writeCommandIndexDocs(root);

    writeFile(
      'src-tauri/src/commands/extra.rs',
      `#[tauri::command]
pub fn orphan_cmd() {}`,
    );
    writeFile('src/hooks/usePlayer.ts', `invoke('play'); useTauriEvent('auralune://nope', () => {});`);
    writeFile('src/api/ipc.ts', `const IPC_ERROR_CODES = ['storage', 'unknown'] as const;`);

    const audit = auditIpc(root);
    expect(audit.errors.some((e) => e.includes("Unregistered #[tauri::command] 'orphan_cmd'"))).toBe(true);
    expect(audit.errors.some((e) => e.includes("Dead registered command 'get_status'"))).toBe(true);
    expect(audit.errors.some((e) => e.includes("unknown event 'auralune://nope'"))).toBe(true);
    expect(audit.errors.some((e) => e.includes('ErrorCode mismatch'))).toBe(true);
  });
});
