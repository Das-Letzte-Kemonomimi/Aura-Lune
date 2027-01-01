/** Release history as the app loads it: summaries up front, the text of a release on demand. */
import summaries from 'virtual:changelog-summaries';
import type { ReleaseEntry, ReleaseNotes } from './changelogModel';

const noteFiles: Partial<Record<string, () => Promise<ReleaseNotes>>> = import.meta.glob<ReleaseNotes>(
  '../../data/changelog/**/*.json',
  { import: 'default' },
);

/** Every entry, newest first. The notes of the next release come first, under this build's version. */
export const releaseEntries: ReleaseEntry[] = [
  { version: __APP_VERSION__, counts: summaries.unreleased, unreleased: true },
  ...summaries.releases,
];

export async function loadReleaseNotes(entry: ReleaseEntry): Promise<ReleaseNotes> {
  const file = entry.unreleased ? 'unreleased' : `releases/${entry.version}`;
  const load = noteFiles[`../../data/changelog/${file}.json`];
  if (!load) throw new Error(`No release notes for ${entry.version}`);
  return load();
}
