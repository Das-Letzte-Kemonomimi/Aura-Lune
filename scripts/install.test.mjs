// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const INSTALLER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../install.sh');
const LATEST = '9.8.7';
const OLDER = '9.0.0';

// Prints how it was started, so the launcher tests can see the arguments it passes on.
const appImage = (version) => `#!/bin/sh\necho "app ${version}: $*"\n`;

// Serves $FAKE_RELEASES/<path after /releases/> and logs each URL. Anything else fails like a 404.
const FAKE_CURL = `#!/usr/bin/env bash
while (($#)); do
  case "$1" in
    -o) out="$2"; shift ;;
    https://*) url="$1" ;;
  esac
  shift
done
echo "$url" >> "$FAKE_RELEASES/requests.log"
file="$FAKE_RELEASES/\${url#*/releases/}"
[[ "$url" == */releases/* && -f "$file" ]] || exit 22
cp "$file" "$out"
`;

let root;
let home;
let releases;
let bin;

const inHome = (rel) => path.join(home, rel);
const installedAppImage = () => inHome('.local/share/auralune/auralune.AppImage');
const launcher = () => inHome('.local/bin/auralune');
const requests = () => fs.readFileSync(path.join(releases, 'requests.log'), 'utf8').trim().split('\n');

function write(file, content, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode });
}

function publish(version, { latest = false, checksumOf = appImage(version) } = {}) {
  const name = `Auralune_${version}_amd64.AppImage`;
  const sha = crypto.createHash('sha256').update(checksumOf).digest('hex');
  const sums = `${'0'.repeat(64)}  Auralune_${version}_amd64.deb\n${sha}  ${name}\n`;
  write(path.join(releases, `download/v${version}`, name), appImage(version));
  write(path.join(releases, `download/v${version}/SHA256SUMS`), sums);
  if (latest) write(path.join(releases, 'latest/download/SHA256SUMS'), sums);
}

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: { HOME: home, PATH: `${bin}:${process.env.PATH}`, SHELL: '/bin/bash', FAKE_RELEASES: releases, ...env },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

const canUseFuse = () => {
  try {
    fs.accessSync('/dev/fuse', fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};
const install = (...args) => run('bash', [INSTALLER, ...args]);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'auralune-install-'));
  home = path.join(root, 'home');
  releases = path.join(root, 'releases');
  bin = path.join(root, 'bin');
  fs.mkdirSync(home);
  write(path.join(bin, 'curl'), FAKE_CURL, 0o755);
  publish(OLDER);
  publish(LATEST, { latest: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe.skipIf(process.platform !== 'linux')('install.sh', () => {
  it('installs the latest release with a launcher and a menu entry', () => {
    const { status, output } = install();

    expect(output).toContain(`Auralune ${LATEST} is installed.`);
    expect(status).toBe(0);
    expect(fs.readFileSync(installedAppImage(), 'utf8')).toBe(appImage(LATEST));
    expect(run(launcher(), ['song.flac']).output).toMatch(new RegExp(`^app ${LATEST}: .*song\\.flac$`, 'm'));
    expect(fs.readFileSync(inHome('.local/share/applications/auralune.desktop'), 'utf8')).toContain(
      `Exec="${launcher()}" %U`,
    );
    expect(fs.readdirSync(inHome('.local/share/auralune'))).toEqual(['auralune.AppImage']);
  });

  it('works when piped into bash, as in the one-line command', () => {
    const piped = `cat "${INSTALLER}" | bash -s -- --version ${OLDER}`;
    expect(run('bash', ['-c', piped]).status).toBe(0);
    expect(fs.readFileSync(installedAppImage(), 'utf8')).toBe(appImage(OLDER));
  });

  it('does nothing when the script was only partly downloaded', () => {
    const script = fs.readFileSync(INSTALLER, 'utf8');
    const partial = path.join(root, 'partial.sh');
    write(partial, script.slice(0, script.lastIndexOf('main "$@"')));
    run('bash', [partial]);
    expect(fs.readdirSync(home)).toEqual([]);
  });

  it('updates an older version, then skips the download when it is current', () => {
    install('--version', `v${OLDER}`);
    expect(fs.readFileSync(installedAppImage(), 'utf8')).toBe(appImage(OLDER));

    install();
    expect(fs.readFileSync(installedAppImage(), 'utf8')).toBe(appImage(LATEST));

    fs.rmSync(launcher());
    fs.rmSync(path.join(releases, 'requests.log'));
    expect(install().output).toContain('already downloaded');
    expect(requests().filter((url) => url.endsWith('.AppImage'))).toEqual([]);
    expect(fs.existsSync(launcher())).toBe(true);
  });

  it.each([
    ['does not match the checksum', () => publish(LATEST, { latest: true, checksumOf: 'something else' })],
    ['has no checksum', () => write(path.join(releases, 'latest/download/SHA256SUMS'), 'nothing useful\n')],
    ['is missing', () => fs.rmSync(path.join(releases, `download/v${LATEST}/Auralune_${LATEST}_amd64.AppImage`))],
  ])('keeps the current version when the new AppImage %s', (_, breakRelease) => {
    install('--version', OLDER);
    breakRelease();

    const { status, output } = install();
    expect(status).toBe(1);
    expect(output).toContain('Error:');
    expect(fs.readFileSync(installedAppImage(), 'utf8')).toBe(appImage(OLDER));
    expect(fs.readdirSync(inHome('.local/share/auralune'))).toEqual(['auralune.AppImage']);
  });

  it('installs a local AppImage only when asked to', () => {
    const local = path.join(root, 'Auralune.AppImage');
    write(local, appImage('local'));

    install();
    expect(fs.readFileSync(installedAppImage(), 'utf8')).toBe(appImage(LATEST));

    expect(install('--appimage', local).status).toBe(0);
    expect(fs.readFileSync(installedAppImage(), 'utf8')).toBe(appImage('local'));
    expect(fs.existsSync(local)).toBe(true);
  });

  it.each([
    [['--nope']],
    [['--version', 'latest']],
    [['--version']],
    [['--appimage', '/does/not/exist']],
    [['--version', OLDER, '--appimage', INSTALLER]],
  ])('refuses %j without touching anything', (args) => {
    expect(install(...args).status).toBe(1);
    expect(fs.readdirSync(home)).toEqual([]);
  });

  it('unpacks the AppImage to run it when there is no FUSE helper', () => {
    install();
    const noFuse = path.join(root, 'no-fuse');
    fs.mkdirSync(noFuse);
    const bash = execFileSync('bash', ['-c', 'command -v bash'], { encoding: 'utf8' }).trim();
    fs.symlinkSync(bash, path.join(noFuse, 'bash'));

    const start = () => run(launcher(), ['song.flac'], { PATH: noFuse }).output.trim();
    expect(start()).toBe(`app ${LATEST}: --appimage-extract-and-run song.flac`);

    if (canUseFuse()) {
      write(path.join(noFuse, 'fusermount3'), '#!/bin/sh\n', 0o755);
      expect(start()).toBe(`app ${LATEST}: song.flac`);
    }
  });

  it.each([
    ['install.sh', () => install('--uninstall')],
    ['the launcher', () => run(launcher(), ['--uninstall'])],
  ])('uninstalls through %s but keeps the user\'s data', (_, uninstall) => {
    install();
    const model = inHome('.local/share/auralune/models/htdemucs.onnx');
    const library = inHome('.local/share/com.auralune.player/library.db');
    const otherApp = inHome('.local/share/applications/other.desktop');
    for (const file of [model, library, otherApp]) write(file, 'keep');
    // Written by the app itself on start.
    write(inHome('.local/share/applications/auralune-desktop.desktop'), '');
    write(inHome('.local/share/icons/hicolor/1024x1024/apps/auralune.png'), '');
    write(inHome('.local/share/icons/hicolor/16x16/apps/auralune-desktop.png'), '');

    const { status, output } = uninstall();
    expect(status).toBe(0);
    expect(output).toContain(inHome('.local/share/auralune'));
    const left = fs
      .readdirSync(home, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => !file.endsWith('.cache')); // Made by the desktop tools.
    expect(left.sort()).toEqual([model, library, otherApp].sort());
  });
});
