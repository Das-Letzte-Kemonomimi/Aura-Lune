export const NOTE_SECTIONS = ['added', 'changed', 'fixed'] as const;
export type NoteSection = (typeof NOTE_SECTIONS)[number];

export interface ChangelogNote {
  pl: string;
  en: string;
}

/** The text of one release, or of `unreleased.json`. */
export type ReleaseNotes = Partial<Record<NoteSection, ChangelogNote[]>>;

/** One line of the release history. */
export interface ReleaseEntry {
  version: string;
  codename?: string;
  /** `YYYY-MM-DD`; an unreleased entry has no date or author yet. */
  date?: string;
  author?: string;
  counts: Record<NoteSection, number>;
  unreleased?: boolean;
}

/** The entries a build channel shows: only `dev` sees unreleased notes, and only when there are some. */
export function visibleEntries(entries: readonly ReleaseEntry[], channel: string): ReleaseEntry[] {
  return entries.filter(
    (entry) => !entry.unreleased || (channel === 'dev' && NOTE_SECTIONS.some((section) => entry.counts[section] > 0)),
  );
}

export interface MajorGroup {
  major: string;
  entries: ReleaseEntry[];
}

/** Splits entries (newest first) into runs that share a major version. */
export function groupByMajor(entries: readonly ReleaseEntry[]): MajorGroup[] {
  const groups: MajorGroup[] = [];
  for (const entry of entries) {
    const major = entry.version.split('.')[0];
    const last = groups[groups.length - 1];
    if (last?.major === major) last.entries.push(entry);
    else groups.push({ major, entries: [entry] });
  }
  return groups;
}
