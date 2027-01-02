import type { DuplicateFile, DuplicateGroup, DuplicateKind, SongMerge } from '../../../types/library';
import { isPathUnder } from '../../../utils/exportPaths';

/** The tabs, the surest first. */
export const DUPLICATE_KINDS = ['identical', 'versions', 'uncertain'] as const satisfies readonly DuplicateKind[];

export function songsByKind(groups: readonly DuplicateGroup[]): Record<DuplicateKind, DuplicateGroup[]> {
  const byKind: Record<DuplicateKind, DuplicateGroup[]> = { identical: [], versions: [], uncertain: [] };
  for (const group of groups) byKind[group.kind].push(group);
  return byKind;
}

/**
 * What the listener decided, as the difference to the defaults: with tens of thousands of songs
 * neither a tick nor "select all" may have to touch each of them.
 */
export interface DuplicateChoices {
  /** Whether the songs of a tab are ticked, except for those in `flipped`. */
  ticked: Readonly<Record<DuplicateKind, boolean>>;
  flipped: ReadonlySet<DuplicateGroup>;
  /** The best file in the preferred folder, for songs that have one there. */
  preferred: ReadonlyMap<DuplicateGroup, DuplicateFile>;
  /** Files the listener chose to keep for a single song. */
  picked: ReadonlyMap<DuplicateGroup, DuplicateFile>;
}

export const DEFAULT_CHOICES: DuplicateChoices = {
  ticked: { identical: true, versions: false, uncertain: false },
  flipped: new Set(),
  preferred: new Map(),
  picked: new Map(),
};

export const isTicked = (choices: DuplicateChoices, group: DuplicateGroup): boolean =>
  choices.ticked[group.kind] !== choices.flipped.has(group);

/** The file that stays: the one picked for this song, the one in the preferred folder, or the best one. */
export const keptFile = (choices: DuplicateChoices, group: DuplicateGroup): DuplicateFile =>
  choices.picked.get(group) ?? choices.preferred.get(group) ?? group.files[0];

const extraFiles = (choices: DuplicateChoices, group: DuplicateGroup): DuplicateFile[] => {
  const kept = keptFile(choices, group);
  return group.files.filter((file) => file !== kept);
};

/** Ticks or unticks some songs. */
export function tickSongs(choices: DuplicateChoices, groups: readonly DuplicateGroup[], on: boolean): DuplicateChoices {
  const flipped = new Set(choices.flipped);
  for (const group of groups) {
    if (choices.ticked[group.kind] === on) flipped.delete(group);
    else flipped.add(group);
  }
  return { ...choices, flipped };
}

/** Ticks or unticks a whole tab. */
export function tickKind(choices: DuplicateChoices, kind: DuplicateKind, on: boolean): DuplicateChoices {
  return {
    ...choices,
    ticked: { ...choices.ticked, [kind]: on },
    flipped: new Set([...choices.flipped].filter((group) => group.kind !== kind)),
  };
}

export const pickFile = (choices: DuplicateChoices, group: DuplicateGroup, file: DuplicateFile): DuplicateChoices => ({
  ...choices,
  picked: new Map(choices.picked).set(group, file),
});

/** Prefers the files in `folder`, or only the best ones when it is `null`. */
export function preferFolder(
  choices: DuplicateChoices,
  groups: readonly DuplicateGroup[],
  folder: string | null,
): DuplicateChoices {
  const preferred = new Map<DuplicateGroup, DuplicateFile>();
  if (folder !== null) {
    for (const group of groups) {
      const file = group.files.find(({ path }) => isPathUnder(path, folder));
      if (file) preferred.set(group, file);
    }
  }
  return { ...choices, preferred };
}

const filesKey = ({ kind, files }: DuplicateGroup) => `${kind} ${files.map(({ id }) => id).join(' ')}`;

/**
 * The choices for the songs of a new search. A song that is still there as it was keeps its tick and
 * its picked file; a new one starts with the defaults, so nobody merges what they have not seen.
 */
export function carryOver(
  choices: DuplicateChoices,
  before: readonly DuplicateGroup[],
  now: readonly DuplicateGroup[],
  folder: string | null,
): DuplicateChoices {
  const known = new Map(before.map((group) => [filesKey(group), group]));
  const flipped = new Set<DuplicateGroup>();
  const picked = new Map<DuplicateGroup, DuplicateFile>();
  for (const group of now) {
    const old = known.get(filesKey(group));
    if (!old) continue;
    if (isTicked(choices, old) !== DEFAULT_CHOICES.ticked[group.kind]) flipped.add(group);
    const pickedId = choices.picked.get(old)?.id;
    const file = group.files.find(({ id }) => id === pickedId);
    if (file) picked.set(group, file);
  }
  return preferFolder({ ...DEFAULT_CHOICES, flipped, picked }, now, folder);
}

/** The songs with `query` in their title, artist, an album or a path. */
export function searchSongs(groups: readonly DuplicateGroup[], query: string): readonly DuplicateGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return groups;
  const has = (text: string | null) => text?.toLowerCase().includes(needle) ?? false;
  return groups.filter(
    ({ title, artist, files }) => has(title) || has(artist) || files.some(({ album, path }) => has(album) || has(path)),
  );
}

/** The ticked songs as the backend takes them, and the files that leave the library. */
export interface DuplicateSelection {
  songs: SongMerge[];
  extras: DuplicateFile[];
  extraBytes: number;
}

export function selectionOf(choices: DuplicateChoices, groups: readonly DuplicateGroup[]): DuplicateSelection {
  const selection: DuplicateSelection = { songs: [], extras: [], extraBytes: 0 };
  for (const group of groups) {
    if (!isTicked(choices, group)) continue;
    const extras = extraFiles(choices, group);
    selection.songs.push({ keeper_id: keptFile(choices, group).id, dup_ids: extras.map(({ id }) => id) });
    for (const file of extras) {
      selection.extras.push(file);
      selection.extraBytes += file.file_size;
    }
  }
  return selection;
}

/** A line of the list. Each file has its own, so a song with hundreds of files scrolls as well. */
export type DuplicateRow =
  | { type: 'song'; group: DuplicateGroup }
  | { type: 'file'; group: DuplicateGroup; file: DuplicateFile; isLast: boolean };

export const rowsOf = (groups: readonly DuplicateGroup[]): DuplicateRow[] =>
  groups.flatMap((group) => [
    { type: 'song', group },
    ...group.files.map(
      (file, index): DuplicateRow => ({ type: 'file', group, file, isLast: index === group.files.length - 1 }),
    ),
  ]);

/** The top of each row, then the height of the whole list. `gap` follows each song. */
export function rowOffsets(rows: readonly DuplicateRow[], heights: { song: number; file: number; gap: number }): number[] {
  const offsets = [0];
  let top = 0;
  for (const row of rows) {
    top += heights[row.type];
    if (row.type === 'file' && row.isLast) top += heights.gap;
    offsets.push(top);
  }
  return offsets;
}
