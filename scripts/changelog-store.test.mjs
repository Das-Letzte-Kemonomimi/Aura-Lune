// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RELEASES_DIR,
  UNRELEASED_PATH,
  emptyNotes,
  readReleases,
  readUnreleased,
  summarize,
  writeRelease,
  writeUnreleased,
} from './changelog-store.mjs';
import { promoteUnreleased } from './changelog.mjs';

const NOTE = { en: 'Smooth volume changes.', pl: 'Płynna zmiana głośności.' };
const release = (version) => ({ version, date: '2026-01-01', author: 'Tester', fixed: [NOTE] });

describe('changelog store', () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'auralune-changelog-'));
    for (const version of ['1.9.0', '1.10.0', '1.2.0']) writeRelease(root, release(version));
    writeUnreleased(root, emptyNotes());
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('lists releases newest first by version number, not by file name', () => {
    expect(readReleases(root).map((r) => r.version)).toEqual(['1.10.0', '1.9.0', '1.2.0']);
  });

  it('names the broken file when JSON does not parse', () => {
    fs.writeFileSync(path.join(root, RELEASES_DIR, '1.2.0.json'), '{ oops');
    expect(() => readReleases(root)).toThrow(/releases\/1\.2\.0\.json/);
  });

  it('summarizes a release without its text', () => {
    expect(summarize({ ...release('1.0.0'), codename: 'Echo' })).toEqual({
      version: '1.0.0',
      codename: 'Echo',
      date: '2026-01-01',
      author: 'Tester',
      counts: { added: 0, changed: 0, fixed: 1 },
    });
  });

  it('promotes the unreleased notes into a release file and empties the inbox', () => {
    writeUnreleased(root, { added: [NOTE], changed: [], fixed: [] });
    promoteUnreleased(root, { version: '1.11.0', codename: 'Echo', date: '2026-02-02', author: 'Tester' });

    expect(readReleases(root)[0]).toEqual({
      version: '1.11.0',
      codename: 'Echo',
      date: '2026-02-02',
      author: 'Tester',
      added: [NOTE],
    });
    expect(readUnreleased(root)).toEqual(emptyNotes());
  });

  it('changes nothing when a promotion is refused', () => {
    const notes = { added: [NOTE], changed: [], fixed: [] };
    writeUnreleased(root, notes);
    const before = fs.readFileSync(path.join(root, UNRELEASED_PATH), 'utf8');

    expect(() => promoteUnreleased(root, { version: '1.10.0' })).toThrow(/newer than 1\.10\.0/);
    expect(fs.readFileSync(path.join(root, UNRELEASED_PATH), 'utf8')).toBe(before);
    expect(readReleases(root)).toHaveLength(3);
  });
});
