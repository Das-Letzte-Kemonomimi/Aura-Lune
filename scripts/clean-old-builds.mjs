#!/usr/bin/env node
// Removes Cargo build output that a newer build has replaced. Cargo never does this itself, so
// `target/` grows by gigabytes with every dependency, version or feature change.
//
//   node scripts/clean-old-builds.mjs [--dry-run]
//
// Runs before `npm run tauri …` and the full test suite. Deleting too much is harmless: Cargo
// compiles a missing unit again. It never fails the build it runs in front of.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Same crate, features and profile. The whole workspace, each `-p <crate>` and `tauri dev` can all
 * need their own build of it. With a lower limit they keep deleting each other's builds.
 */
const KEEP_UNITS = 6;
/** One full test run needs eight for `auralune_desktop`: library and app, their tests, a `check` of each. */
const KEEP_INCREMENTAL = 12;
/** Output of removed or upgraded dependencies has no newer version of itself. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const UNIT_HASH = /^[0-9a-f]{16}$/;

const subdirs = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
};

/** What a unit is a build of, and when it was built. `null` when Cargo did not finish it. */
function describeUnit(pkg, dir) {
  try {
    const name = fs.readdirSync(path.join(dir, 'fingerprint')).find((file) => file.endsWith('.json'));
    if (!name) return null;
    const file = path.join(dir, 'fingerprint', name);
    const { features, target, profile, path: source, compile_kind: kind } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { dir, key: [pkg, name, features, target, profile, source, kind].join('|'), time: fs.statSync(file).mtimeMs };
  } catch {
    return null;
  }
}

function replaced(entries, keep, now) {
  const groups = Map.groupBy(entries, (entry) => entry.key);
  return [...groups.values()].flatMap((group) =>
    group
      .toSorted((a, b) => b.time - a.time)
      .filter((entry, index) => index >= keep || now - entry.time > MAX_AGE_MS)
      .map((entry) => entry.dir),
  );
}

/** Directories in one Cargo target folder that newer builds have replaced. */
export function findOldBuilds(targetDir, now = Date.now()) {
  // Cargo writes this file; without it the folder is not Cargo's.
  if (!fs.existsSync(path.join(targetDir, 'CACHEDIR.TAG'))) return [];
  return subdirs(targetDir).flatMap((profile) => {
    const buildDir = path.join(targetDir, profile, 'build');
    const units = subdirs(buildDir).flatMap((pkg) =>
      subdirs(path.join(buildDir, pkg))
        .filter((hash) => UNIT_HASH.test(hash))
        .map((hash) => describeUnit(pkg, path.join(buildDir, pkg, hash)))
        .filter((unit) => unit !== null),
    );
    const incrementalDir = path.join(targetDir, profile, 'incremental');
    const sessions = subdirs(incrementalDir).map((name) => {
      const dir = path.join(incrementalDir, name);
      return { dir, key: name.replace(/-[^-]+$/, ''), time: fs.statSync(dir).mtimeMs };
    });
    return [...replaced(units, KEEP_UNITS, now), ...replaced(sessions, KEEP_INCREMENTAL, now)];
  });
}

function sizeOf(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + (fs.statSync(path.join(entry.parentPath, entry.name), { throwIfNoEntry: false })?.size ?? 0), 0);
}

/** A build in another terminal may be reading the files. */
function isCargoRunning() {
  if (process.platform === 'win32') {
    return /"(cargo|rustc)\.exe"/i.test(execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }));
  }
  const names = execFileSync('ps', ['-A', '-o', 'comm='], { encoding: 'utf8' });
  return /(^|\/)(cargo|rustc)$/m.test(names);
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  if (process.env.CI) return;
  const root = path.resolve(import.meta.dirname, '..');
  const targetDir = path.resolve(root, process.env.CARGO_TARGET_DIR ?? 'target');
  if (!dryRun && isCargoRunning()) {
    console.log('Old builds: skipped, Cargo is running.');
    return;
  }
  const old = findOldBuilds(targetDir);
  if (old.length === 0) return;
  console.log(`Old builds: ${dryRun ? 'found' : 'removing'} ${old.length} in ${targetDir} …`);
  let bytes = 0;
  for (const dir of old) {
    const size = sizeOf(dir);
    if (!dryRun) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
    bytes += size;
  }
  console.log(`Old builds: ${(bytes / 1e9).toFixed(1)} GB ${dryRun ? 'can be freed' : 'freed'}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.warn(`Old builds: not cleaned (${e instanceof Error ? e.message : String(e)}).`);
  }
}
