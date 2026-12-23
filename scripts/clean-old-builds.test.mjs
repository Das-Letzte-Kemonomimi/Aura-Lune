// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findOldBuilds } from './clean-old-builds.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 23);
let target;

beforeEach(() => {
  target = fs.mkdtempSync(path.join(os.tmpdir(), 'auralune-target-'));
  fs.writeFileSync(path.join(target, 'CACHEDIR.TAG'), '');
});
afterEach(() => fs.rmSync(target, { recursive: true, force: true }));

function unit(pkg, hash, ageDays, fingerprint = {}, profile = 'debug') {
  const dir = path.join(target, profile, 'build', pkg, hash.padStart(16, '0'));
  fs.mkdirSync(path.join(dir, 'fingerprint'), { recursive: true });
  const file = path.join(dir, 'fingerprint', `lib-${pkg}.json`);
  fs.writeFileSync(file, JSON.stringify({ features: '[]', target: 1, profile: 1, path: 1, compile_kind: 0, ...fingerprint }));
  fs.utimesSync(file, NOW / 1000, (NOW - ageDays * DAY) / 1000);
  return dir;
}

function incremental(name, ageDays) {
  const dir = path.join(target, 'debug', 'incremental', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.utimesSync(dir, NOW / 1000, (NOW - ageDays * DAY) / 1000);
  return dir;
}

describe('findOldBuilds', () => {
  it('keeps the six newest builds of the same unit', () => {
    const oldest = unit('storage', 'a', 7);
    for (const age of [1, 2, 3, 4, 5, 6]) unit('storage', `b${age}`, age);
    expect(findOldBuilds(target, NOW)).toEqual([oldest]);
  });

  it('does not mix up versions, features or profiles of a crate', () => {
    unit('syn', '1', 1, { path: 1 });
    unit('syn', '2', 2, { path: 2 });
    unit('syn', '3', 3, { features: '["full"]' });
    unit('syn', '4', 4, { profile: 2 });
    unit('syn', '5', 5, {}, 'ci');
    expect(findOldBuilds(target, NOW)).toEqual([]);
  });

  it('removes what nothing has rebuilt for a month', () => {
    const forgotten = unit('walkdir', 'a', 31);
    unit('serde', 'b', 29);
    expect(findOldBuilds(target, NOW)).toEqual([forgotten]);
  });

  it('keeps twelve incremental folders per crate', () => {
    const oldest = incremental('storage-old', 13);
    for (let age = 1; age <= 12; age++) incremental(`storage-n${age}`, age);
    incremental('storage_test-x', 14);
    expect(findOldBuilds(target, NOW)).toEqual([oldest]);
  });

  it('leaves unfinished and unknown folders alone', () => {
    fs.mkdirSync(path.join(target, 'debug', 'build', 'storage', '0'.repeat(16), 'out'), { recursive: true });
    fs.mkdirSync(path.join(target, 'debug', 'build', 'storage', 'notes'), { recursive: true });
    expect(findOldBuilds(target, NOW)).toEqual([]);
  });

  it('touches nothing in a folder that is not a Cargo target', () => {
    unit('storage', 'a', 90);
    fs.rmSync(path.join(target, 'CACHEDIR.TAG'));
    expect(findOldBuilds(target, NOW)).toEqual([]);
  });
});
