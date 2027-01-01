// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HOOK_MARKER,
  checkRepoHygiene,
  collectChangedFiles,
  manageHooks,
  planAutoFixers,
  planDevChecks,
  validateCommitMessage,
} from './dev-check.mjs';

let root;

const writeFile = (rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-check-test-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('validateCommitMessage', () => {
  it('accepts valid Conventional Commits, merges, reverts, and release commits', () => {
    expect(validateCommitMessage('feat(player): add loudness meter').valid).toBe(true);
    expect(validateCommitMessage('fix(library,player): handle empty tag\n\n- details').valid).toBe(true);
    expect(validateCommitMessage('chore!: drop legacy api').valid).toBe(true);
    expect(validateCommitMessage('Merge branch \'dev\' into main').valid).toBe(true);
    expect(validateCommitMessage('Release v3.1.0').valid).toBe(true);
    expect(validateCommitMessage('# comment line\nfix(ui): align button').valid).toBe(true);
  });

  it('rejects empty messages, missing types, and uppercase summaries', () => {
    expect(validateCommitMessage('').valid).toBe(false);
    expect(validateCommitMessage('update stuff').valid).toBe(false);
    expect(validateCommitMessage('fix(player): Capitalized summary').valid).toBe(false);
  });
});

describe('collectChangedFiles', () => {
  it('lists the files of a new folder, not only the folder', () => {
    spawnSync('git', ['init'], { cwd: root });
    writeFile('crates/new/src/lib.rs', 'mod tests {}\n');
    expect(collectChangedFiles(root)).toEqual(['crates/new/src/lib.rs']);
  });
});

describe('checkRepoHygiene', () => {
  it('flags host #[cfg], inline mod tests, format!("file://"), and warns over 500 lines', () => {
    writeFile('src-tauri/src/commands/bad.rs', '#[cfg(target_os = "linux")]\npub fn x() {}\nmod tests {}\n');
    writeFile('src-tauri/src/commands/bad_test.rs', '#[cfg(target_os = "linux")]\nfn t() {}\n');
    writeFile('src-tauri/src/platform/linux.rs', '#[cfg(target_os = "linux")]\npub fn ok() {}\n');
    writeFile('crates/domain/src/uri_bad.rs', 'let u = format!("file://{p}");\n');
    writeFile('src/views/BigView.tsx', `${Array(505).fill('// line').join('\n')}\n`);

    const res = checkRepoHygiene(
      [
        'src-tauri/src/commands/bad.rs',
        'src-tauri/src/commands/bad_test.rs',
        'src-tauri/src/platform/linux.rs',
        'crates/domain/src/uri_bad.rs',
        'src/views/BigView.tsx',
      ],
      root,
    );

    expect(res.errors.some((e) => e.includes('commands/bad.rs:1') && e.includes('platform/'))).toBe(true);
    expect(res.errors.some((e) => e.includes('commands/bad.rs:3') && e.includes('mod tests'))).toBe(true);
    expect(res.errors.some((e) => e.includes('uri_bad.rs:1') && e.includes('file://'))).toBe(true);
    expect(res.errors.some((e) => e.includes('bad_test.rs'))).toBe(false);
    expect(res.errors.some((e) => e.includes('platform/linux.rs'))).toBe(false);
    expect(res.warnings.some((w) => w.includes('src/views/BigView.tsx'))).toBe(true);
  });
});

describe('planDevChecks & planAutoFixers', () => {
  it('adds i18n/ipc checks and filters heavy steps in fast mode', () => {
    const files = ['src/locales/en.json', 'src-tauri/src/lib.rs', 'crates/domain/src/lib.rs', 'install.sh'];
    writeFile('install.sh', 'true\n');
    const fullLabels = planDevChecks(files, root, { fast: false }).map((c) => c.label);
    expect(fullLabels).toContain('cargo clippy');
    expect(fullLabels).toContain('vitest run');
    expect(fullLabels).toContain('i18n:audit');
    expect(fullLabels).toContain('ipc:check');

    const fastLabels = planDevChecks(files, root, { fast: true }).map((c) => c.label);
    expect(fastLabels).toContain('cargo fmt --check');
    expect(fastLabels).toContain('oxlint');
    expect(fastLabels).toContain('tsc -b');
    expect(fastLabels).toContain('i18n:audit');
    expect(fastLabels).toContain('ipc:check');
    expect(fastLabels).toContain('bash -n install.sh');
    expect(fastLabels).not.toContain('cargo clippy');
    expect(fastLabels).not.toContain('vitest run');
    expect(fastLabels.some((l) => l.startsWith('cargo test '))).toBe(false);

    expect(planDevChecks(['src/data/changelog/unreleased.json'], root, { fast: true }).map((c) => c.label)).toContain(
      'changelog:validate',
    );

    expect(planAutoFixers(['src-tauri/src/lib.rs', 'skills/a/SKILL.md']).map((f) => f.label)).toEqual([
      'cargo fmt --all',
      'ipc:sync',
      'skills:install',
    ]);
  });
});

describe('manageHooks', () => {
  it('installs, reports, and uninstalls managed hooks while refusing to touch foreign hooks', () => {
    const init = spawnSync('git', ['init'], { cwd: root, encoding: 'utf8' });
    expect(init.status).toBe(0);

    expect(manageHooks(root, 'status').results).toEqual([
      { name: 'pre-commit', state: 'missing' },
      { name: 'commit-msg', state: 'missing' },
    ]);

    manageHooks(root, 'install');
    expect(manageHooks(root, 'status').results).toEqual([
      { name: 'pre-commit', state: 'installed' },
      { name: 'commit-msg', state: 'installed' },
    ]);
    const hookContent = fs.readFileSync(path.join(root, '.git', 'hooks', 'pre-commit'), 'utf8');
    expect(hookContent).toContain(HOOK_MARKER);

    manageHooks(root, 'uninstall');
    expect(manageHooks(root, 'status').results).toEqual([
      { name: 'pre-commit', state: 'missing' },
      { name: 'commit-msg', state: 'missing' },
    ]);

    const foreign = path.join(root, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(foreign, '#!/bin/sh\necho custom\n', { mode: 0o755 });
    expect(() => manageHooks(root, 'install')).toThrow(/Refusing to overwrite/);
    expect(() => manageHooks(root, 'uninstall')).toThrow(/Refusing to remove/);

    manageHooks(root, 'install', { force: true });
    expect(manageHooks(root, 'status').results[0].state).toBe('installed');
  });
});
