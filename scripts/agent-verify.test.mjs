// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  commandGenErrors,
  extractEditedFile,
  parseGitStatusPaths,
  planPostToolChecks,
  planStopChecks,
  shouldBypassStopHook,
} from './agent-verify.mjs';

let root;

const write = (rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-verify-test-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('parseGitStatusPaths', () => {
  it('parses modified, untracked, and renamed paths while dropping ignored dirs', () => {
    const raw = [
      ' M src/App.tsx',
      '?? crates/domain/src/foo.rs',
      'R  src/new.ts',
      'src/old.ts',
      ' R src/moved.ts',
      'crates/domain/src/moved_from.rs',
      ' M target/debug/app',
      '?? .plans/note.md',
    ].join('\0') + '\0';
    expect(parseGitStatusPaths(raw)).toEqual([
      'crates/domain/src/foo.rs',
      'src/App.tsx',
      'src/moved.ts',
      'src/new.ts',
    ]);
  });
});

describe('extractEditedFile', () => {
  it('resolves Claude and Antigravity file paths relative to root and ignores out-of-repo files', () => {
    expect(extractEditedFile({ tool_input: { file_path: path.join(root, 'src/main.tsx') } }, root)).toBe(
      'src/main.tsx',
    );
    expect(extractEditedFile({ toolCall: { args: { Path: 'crates/domain/src/lib.rs' } } }, root)).toBe(
      'crates/domain/src/lib.rs',
    );
    expect(extractEditedFile({ toolCall: { args: { Path: '/tmp/outside.rs' } } }, root)).toBeNull();
  });
});

describe('shouldBypassStopHook', () => {
  it('guards against continuation loops and non-normal terminations', () => {
    expect(shouldBypassStopHook({})).toBe(false);
    expect(shouldBypassStopHook({ terminationReason: 'NO_TOOL_CALL', continuationActive: false })).toBe(false);
    expect(shouldBypassStopHook({ continuationActive: true })).toBe(true);
    expect(shouldBypassStopHook({ stop_hook_active: true })).toBe(true);
    expect(shouldBypassStopHook({ terminationReason: 'USER_CANCELED' })).toBe(true);
  });
});

describe('commandGenErrors', () => {
  it('flags missing or stale entries between lib.rs and commands.generated.ts', () => {
    write('src-tauri/src/lib.rs', 'tauri::generate_handler![commands::play, commands::pause]');
    write('src/api/commands.generated.ts', "  'play',\n  'old_cmd',\n");
    expect(commandGenErrors(['src-tauri/src/lib.rs'], root)).toEqual([expect.stringContaining('missing: 1, stale: 1')]);

    write('src/api/commands.generated.ts', "  'play',\n  'pause',\n");
    expect(commandGenErrors(['src-tauri/src/lib.rs'], root)).toEqual([]);
  });

  it('reports a half edited lib.rs instead of throwing away the other failures', () => {
    write('src-tauri/src/lib.rs', 'tauri::generate_handler![commands::play,');
    expect(commandGenErrors(['src-tauri/src/lib.rs'], root)).toEqual([expect.stringContaining('generate_handler!')]);
  });
});

describe('planPostToolChecks', () => {
  it('selects fast single-file checks by file type, with the edition of the workspace', () => {
    write('Cargo.toml', '[workspace.package]\nversion = "1.0.0"\nedition = "2024"\n');
    expect(planPostToolChecks('src/App.tsx', root).map((c) => c.label)).toEqual(['oxlint src/App.tsx']);
    expect(planPostToolChecks('src/api/commands.generated.ts', root)).toEqual([]);
    expect(planPostToolChecks('crates/domain/src/lib.rs', root).map((c) => c.label)).toEqual([
      'rustfmt crates/domain/src/lib.rs',
    ]);
    expect(planPostToolChecks('crates/domain/src/lib.rs', root)[0].args).toEqual([
      '--edition',
      '2024',
      '--check',
      'crates/domain/src/lib.rs',
    ]);
    expect(planPostToolChecks('tests/run_all_tests.sh', root).map((c) => c.label)).toEqual([
      'bash -n tests/run_all_tests.sh',
    ]);
    expect(planPostToolChecks('src/data/changelog/unreleased.json', root).map((c) => c.label)).toEqual([
      'changelog:validate',
    ]);
  });
});

describe('planStopChecks', () => {
  it('runs nothing for pure docs edits and scopes checks to changed subsystems', () => {
    expect(planStopChecks(['README.md', 'docs/developer/testing.md'], root)).toEqual([]);

    expect(
      planStopChecks(['src/App.tsx', 'skills/frontend/tailwind-v4/SKILL.md'], root).map(
        (c) => c.label,
      ),
    ).toEqual(['skills:check', 'oxlint', 'tsc -b', 'vitest run']);

    write('crates/storage/Cargo.toml', '');
    write('crates/audio-engine/Cargo.toml', '');
    expect(
      planStopChecks(['crates/storage/src/schema.rs', 'src-tauri/src/lib.rs'], root, {
        audioAvailable: false,
      }).map((c) => c.label),
    ).toEqual([
      'cargo fmt --check',
      'cargo clippy',
      'cargo test -p storage',
      'auralune-desktop contracts',
    ]);

    expect(
      planStopChecks(['crates/audio-engine/src/dsp_node.rs'], root, {
        audioAvailable: true,
      }).map((c) => c.label),
    ).toEqual(['cargo fmt --check', 'cargo clippy', 'desktop_smoke_test']);
  });

  it('tests every crate that needs no sound server and still exists', () => {
    write('crates/providers/Cargo.toml', '');
    write('crates/lyrics-text/Cargo.toml', '');
    const changed = ['crates/providers/src/lib.rs', 'crates/lyrics-text/src/lib.rs', 'crates/removed/src/lib.rs'];
    const labels = planStopChecks(changed, root).map((c) => c.label);
    expect(labels).not.toContain('cargo test -p removed');
    expect(labels).toContain('cargo test -p providers');
    expect(labels).toContain('cargo test -p lyrics-text');
  });

  it('checks the syntax of shell scripts that still exist', () => {
    write('install.sh', 'true\n');
    expect(planStopChecks(['install.sh', 'packaging/deleted.sh'], root).map((c) => c.label)).toEqual([
      'bash -n install.sh',
    ]);
  });
});
