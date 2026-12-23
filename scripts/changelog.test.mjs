// @vitest-environment node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { emptyNotes, readReleaseFiles, readUnreleased } from './changelog-store.mjs';
import {
  addNote,
  buildRelease,
  extractReleaseField,
  formatReleaseNotes,
  humanizeWarnings,
  releaseReadinessErrors,
  validateChangelog,
} from './changelog.mjs';

const NOTE = {
  en: 'Smooth volume transitions without clicks.',
  pl: 'Płynna zmiana głośności bez trzasków.',
};
const RELEASE = {
  version: '1.1.5',
  codename: 'Stable Baseline',
  date: '2026-11-15',
  author: 'Das Letzte Kemonomimi',
  added: [NOTE],
};
const FILE = 'src/data/changelog/releases/1.1.5.json';

/** Validation errors of one release file. */
function errorsOf(release, file = FILE) {
  return validateChangelog({ unreleased: emptyNotes(), releaseFiles: [{ file, release }] }).errors;
}

describe('validateChangelog', () => {
  it('accepts a complete release and an empty inbox', () => {
    expect(errorsOf(RELEASE)).toEqual([]);
  });

  it.each([
    ['a file name that is not the version', { ...RELEASE, version: '1.1.6' }, /does not match version '1\.1\.6'/],
    ['a version that is not X.Y.Z', { ...RELEASE, version: '1.1.5-dev' }, /'version' must be X\.Y\.Z/],
    ['an impossible date', { ...RELEASE, date: '2026-02-30' }, /'date' must be a real date/],
    ['an unknown field', { ...RELEASE, fixes: [NOTE] }, /unknown field 'fixes'/],
    ['a release without notes', { ...RELEASE, added: [] }, /has no notes/],
    ['a missing translation', { ...RELEASE, added: [{ en: 'Text' }] }, /added\[0\] is missing its 'pl' text/],
    ['another language', { ...RELEASE, added: [{ ...NOTE, de: 'Text' }] }, /unsupported language 'de'/],
  ])('rejects %s and names the file', (_case, release, message) => {
    const errors = errorsOf(release);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(message);
    expect(errors[0]).toContain(FILE);
  });

  it('warns about technical wording in unreleased notes only', () => {
    const technical = { ...NOTE, en: 'Fixed IPC race in crates/audio-engine/src/lib.rs.' };
    expect(humanizeWarnings(technical).length).toBeGreaterThan(0);

    const releaseFiles = [{ file: FILE, release: { ...RELEASE, added: [technical] } }];
    expect(validateChangelog({ unreleased: emptyNotes(), releaseFiles }).warnings).toEqual([]);
    expect(
      validateChangelog({ unreleased: { ...emptyNotes(), fixed: [technical] }, releaseFiles }).warnings.length,
    ).toBeGreaterThan(0);
  });

  it('passes for the files in this repository', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    expect(
      validateChangelog({ unreleased: readUnreleased(root), releaseFiles: readReleaseFiles(root) }),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe('addNote', () => {
  it('adds a trimmed note once', () => {
    const once = addNote(emptyNotes(), { section: 'changed', item: { en: ` ${NOTE.en} `, pl: NOTE.pl } });
    expect(once.changed).toEqual([NOTE]);
    expect(addNote(once, { section: 'changed', item: NOTE }).changed).toHaveLength(1);
  });

  it('refuses an unknown section or a missing translation', () => {
    expect(() => addNote(emptyNotes(), { section: 'removed', item: NOTE })).toThrow(/Invalid section/);
    expect(() => addNote(emptyNotes(), { section: 'added', item: { en: 'Text' } })).toThrow(/"pl" translation/);
  });
});

describe('buildRelease', () => {
  const unreleased = { ...emptyNotes(), added: [NOTE] };

  it('keeps only sections with notes, and the codename only when given', () => {
    const release = buildRelease({ unreleased, releases: [RELEASE] }, { version: '1.2.0', date: '2026-12-01' });
    expect(Object.keys(release)).toEqual(['version', 'date', 'author', 'added']);
    expect(extractReleaseField([release], '1.2.0', 'codename')).toBe('');
    expect(formatReleaseNotes(release)).toBe(`### ✨ Added\n- ${NOTE.en}`);
  });

  it('refuses an empty inbox and a version that is not newer', () => {
    expect(() => buildRelease({ unreleased: emptyNotes(), releases: [] }, { version: '1.2.0' })).toThrow(/no notes/);
    expect(() => buildRelease({ unreleased, releases: [RELEASE] }, { version: '1.1.5' })).toThrow(/newer than/);
  });
});

describe('releaseReadinessErrors', () => {
  it('needs the version to be the newest release and the inbox to be empty', () => {
    expect(releaseReadinessErrors({ unreleased: emptyNotes(), releases: [RELEASE] }, '1.1.5')).toEqual([]);
    expect(
      releaseReadinessErrors({ unreleased: { ...emptyNotes(), fixed: [NOTE] }, releases: [RELEASE] }, '1.2.0'),
    ).toHaveLength(2);
  });
});
