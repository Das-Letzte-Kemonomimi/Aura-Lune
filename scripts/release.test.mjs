// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertMainMerged,
  bumpSemver,
  collectVersionState,
  encodeShieldsPart,
  mergeReleaseIntoMain,
  nextDevVersion,
  prepareRelease,
  resolveTargetVersion,
  rewriteReadmeBadge,
  verifyVersionParity,
} from './release.mjs';

describe('scripts/release SemVer helpers', () => {
  it('bumps patch, minor, major, and next dev versions accurately', () => {
    expect(bumpSemver('1.1.5', 'patch')).toBe('1.1.6');
    expect(bumpSemver('1.1.5', 'minor')).toBe('1.2.0');
    expect(bumpSemver('1.1.5', 'major')).toBe('2.0.0');
    expect(nextDevVersion('1.2.0')).toBe('1.2.1-dev');
  });

  it('auto-recommends minor when dev changelog has added entries and patch otherwise', () => {
    expect(
      resolveTargetVersion({
        spec: 'auto',
        latestStableVersion: '1.1.5',
        unreleased: { added: [{}], changed: [], fixed: [] },
      }),
    ).toBe('1.2.0');

    expect(
      resolveTargetVersion({
        spec: 'auto',
        latestStableVersion: '1.1.5',
        unreleased: { added: [], changed: [{}], fixed: [{}] },
      }),
    ).toBe('1.1.6');

    expect(() =>
      resolveTargetVersion({
        spec: '1.1.5',
        latestStableVersion: '1.1.5',
        unreleased: { added: [], changed: [], fixed: [] },
      }),
    ).toThrow(/newer than/);
  });
});

describe('scripts/release README badge updater', () => {
  it('escapes shields characters and rewrites both English and Polish badges', () => {
    expect(encodeShieldsPart('“Dock & Wave-Mix_v2”')).toBe('“Dock_%26_Wave--Mix__v2”');

    const enReadme = `  <p>\n    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/v1.1.5"><img src="https://img.shields.io/badge/version-1.1.5_“Old_Name”-f43f5e.svg?style=flat-square" alt="Version" /></a>\n  </p>`;
    const updatedEn = rewriteReadmeBadge(enReadme, {
      version: '1.2.0',
      codename: 'Clear & Bright',
      readme: 'README.md',
    });
    expect(updatedEn).toContain('releases/tag/v1.2.0');
    expect(updatedEn).toContain('version-1.2.0_“Clear_%26_Bright”-f43f5e.svg?style=flat-square');

    const plReadme = `  <p>\n    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/v1.1.5"><img src="https://img.shields.io/badge/wersja-1.1.5_„Stary_Tytuł”-f43f5e.svg?style=flat-square" alt="Wersja" /></a>\n  </p>`;
    const updatedPl = rewriteReadmeBadge(plReadme, {
      version: '1.2.0',
      codename: 'Jasno i Czysto',
      readme: 'README.pl.md',
    });
    expect(updatedPl).toContain('releases/tag/v1.2.0');
    expect(updatedPl).toContain('wersja-1.2.0_„Jasno_i_Czysto”-f43f5e.svg');

    const plainEn = rewriteReadmeBadge(enReadme, { version: '1.2.1', readme: 'README.md' });
    expect(plainEn).toContain('releases/tag/v1.2.1');
    expect(plainEn).toContain('version-1.2.1-f43f5e.svg');

    const plainPl = rewriteReadmeBadge(plReadme, { version: '1.2.1', readme: 'README.pl.md' });
    expect(plainPl).toContain('releases/tag/v1.2.1');
    expect(plainPl).toContain('wersja-1.2.1-f43f5e.svg');
  });
});

describe('scripts/release dev -> main merge', () => {
  let repo;

  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (name) => {
    fs.writeFileSync(path.join(repo, name), `${name}\n`);
    git('add', '-A');
    git('commit', '-m', name);
  };

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'auralune-release-'));
    git('init', '--initial-branch=main');
    git('config', 'user.name', 'Release Test');
    git('config', 'user.email', 'release-test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    commit('initial');
    git('checkout', '-b', 'dev');
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it('allows consecutive releases without merging main back by hand', () => {
    for (const version of ['1.0.0', '1.1.0']) {
      commit(`feature-for-${version}`);
      assertMainMerged(repo, 'dev');
      mergeReleaseIntoMain(repo, { branch: 'dev', message: `Release v${version}` });
      commit(`start-dev-after-${version}`);
    }

    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('dev');
    expect(git('log', '-1', '--format=%s', 'main')).toBe('Release v1.1.0');
    expect(git('log', '-1', '--format=%P', 'main').split(' ')).toHaveLength(2);
    expect(git('rev-list', '--count', 'main..dev')).toBe('1');
  }, 15_000);

  it('still refuses to release when main has a commit of its own', () => {
    git('checkout', 'main');
    commit('hotfix-on-main');
    git('checkout', 'dev');

    expect(() => assertMainMerged(repo, 'dev')).toThrow(/"main" has commits not present on "dev"/);
  });
});

describe('scripts/release parity checker', () => {
  it('detects version mismatches and passes when all files align', () => {
    const badge = '<a href="https://github.com/o/r/releases/tag/v1.2.0">';
    const cleanState = {
      versions: { 'Cargo.toml': '1.2.0', 'install.sh': '1.2.0', 'DEVELOPMENT.md (.deb)': '1.2.0' },
      readmes: { 'README.md': badge, 'README.pl.md': badge },
      changelog: { unreleased: { added: [], changed: [], fixed: [] }, releases: [{ version: '1.2.0' }] },
    };

    expect(verifyVersionParity(cleanState, '1.2.0')).toEqual([]);
    expect(
      verifyVersionParity(
        {
          ...cleanState,
          versions: { ...cleanState.versions, 'Cargo.toml': '1.2.0-dev', 'install.sh': undefined },
          readmes: { ...cleanState.readmes, 'README.pl.md': badge.replace('v1.2.0', 'v1.2.01') },
        },
        '1.2.0',
      ),
    ).toEqual([
      'Cargo.toml: version is "1.2.0-dev", expected "1.2.0".',
      'install.sh: version is "undefined", expected "1.2.0".',
      'README.pl.md: missing releases/tag/v1.2.0 badge link.',
    ]);
  });

  it('reads current repo manifests and matches live README badge patterns', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const state = collectVersionState(root);
    const { 'Cargo.toml': app, 'install.sh': released, ...others } = state.versions;
    expect(app).toMatch(/^\d+\.\d+\.\d+(-dev)?$/);
    expect(released).toMatch(/^\d+\.\d+\.\d+$/);
    for (const [label, version] of Object.entries(others)) expect([app, released], label).toContain(version);

    const en = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
    const pl = fs.readFileSync(path.join(root, 'README.pl.md'), 'utf8');
    expect(
      rewriteReadmeBadge(en, { version: '1.2.0', codename: 'Test Echo', readme: 'README.md' }),
    ).toContain('releases/tag/v1.2.0');
    expect(
      rewriteReadmeBadge(pl, { version: '1.2.0', codename: 'Testowe Echo', readme: 'README.pl.md' }),
    ).toContain('releases/tag/v1.2.0');
  });
});

/** Runs the real version and changelog scripts in a copy of the files they touch; slow tools are stubs. */
describe.skipIf(process.platform === 'win32')('scripts/release prepareRelease', () => {
  const SOURCE = path.resolve(import.meta.dirname, '..');
  const FILES = [
    'Cargo.toml',
    'DEVELOPMENT.md',
    'README.md',
    'README.pl.md',
    'docs/FEATURE_MATRIX.md',
    'install.sh',
    'package-lock.json',
    'package.json',
    'packaging',
    'scripts',
    'src-tauri/tauri.conf.json',
    'src/data/changelog',
  ];
  const STUBS = {
    npm: `if [ "$1" = version ]; then sed -i -E "0,/\\"version\\": \\"[^\\"]*\\"/s//\\"version\\": \\"$2\\"/" package.json package-lock.json; fi`,
    gh: 'printf "%s\\n" "$@" > "$GH_LOG"',
  };
  let temp;
  let repo;
  let version;

  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const showVersion = (ref) => JSON.parse(git('show', `${ref}:package.json`)).version;

  beforeEach(() => {
    for (const method of ['log', 'warn']) vi.spyOn(console, method).mockImplementation(() => {});
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'auralune-prepare-'));
    repo = path.join(temp, 'repo');
    for (const file of FILES) fs.cpSync(path.join(SOURCE, file), path.join(repo, file), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'));
    fs.writeFileSync(path.join(repo, 'tests/run_all_tests.sh'), 'exit 0\n');
    const notes = { added: [{ en: 'A new thing.', pl: 'Nowa rzecz.' }], changed: [], fixed: [] };
    fs.writeFileSync(path.join(repo, 'src/data/changelog/unreleased.json'), `${JSON.stringify(notes)}\n`);
    fs.mkdirSync(path.join(temp, 'bin'));
    for (const [name, body] of Object.entries(STUBS)) {
      fs.writeFileSync(path.join(temp, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
    vi.stubEnv('PATH', `${path.join(temp, 'bin')}:${process.env.PATH}`);
    vi.stubEnv('GH_LOG', path.join(temp, 'gh.log'));

    git('init', '--initial-branch=main');
    git('config', 'user.name', 'Release Test');
    git('config', 'user.email', 'release-test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('add', '-A');
    git('commit', '-m', 'initial');
    git('checkout', '-b', 'dev');
    git('init', '--bare', path.join(temp, 'origin'));
    git('remote', 'add', 'origin', path.join(temp, 'origin'));
    version = resolveTargetVersion({
      latestStableVersion: collectVersionState(repo).changelog.releases[0].version,
      unreleased: notes,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it('commits the release, merges it into main and starts the next dev version', () => {
    prepareRelease(repo, { flags: { codename: 'Test Echo' }, positionals: ['minor'] });

    expect(git('log', '-1', '--format=%s', 'main')).toBe(`Release v${version} — Test Echo`);
    expect(git('log', '-3', '--format=%s', '--first-parent', 'dev').split('\n')).toContain(
      `chore: start ${nextDevVersion(version)}`,
    );
    expect(showVersion('main')).toBe(version);
    expect(showVersion('dev')).toBe(nextDevVersion(version));
    expect(git('status', '--porcelain')).toBe('');
  }, 30_000);

  it('opens a pull request with the notes of the release', () => {
    prepareRelease(repo, { flags: { pr: true, push: true }, positionals: [] });

    const args = fs.readFileSync(path.join(temp, 'gh.log'), 'utf8');
    expect(args).toContain(`release/v${version}`);
    expect(args).toContain('- A new thing.');
    expect(git('ls-remote', '--heads', 'origin')).toContain(`refs/heads/release/v${version}`);
  }, 30_000);

  it('changes nothing on --dry-run and explains how to recover when a step fails', () => {
    const before = git('rev-parse', 'HEAD');
    prepareRelease(repo, { flags: { 'dry-run': true }, positionals: [] });
    expect(git('status', '--porcelain')).toBe('');

    fs.writeFileSync(path.join(repo, 'tests/run_all_tests.sh'), 'exit 1\n');
    git('commit', '-am', 'break the tests');
    expect(() => prepareRelease(repo, { flags: {}, positionals: [] })).toThrow(
      `git reset --hard ${git('rev-parse', 'HEAD')}`,
    );
    expect(git('rev-parse', 'HEAD^')).toBe(before);
  }, 30_000);
});
