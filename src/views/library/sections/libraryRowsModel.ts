import type { LibraryTrackGroup } from '../../../types/library';

/** One line of the library table's body. `position` counts the tracks of the page, without headings. */
export type LibraryRowItem =
  | { kind: 'track'; position: number }
  /** `position` is the first track of the group. */
  | { kind: 'heading'; position: number; group: LibraryTrackGroup; key: string };

/** The lines of a page in order: its tracks, with a heading in front of every group. */
export function buildLibraryRows(trackCount: number, groups: readonly LibraryTrackGroup[]): LibraryRowItem[] {
  if (groups.length === 0) return Array.from({ length: trackCount }, (_, position) => ({ kind: 'track', position }));
  const items: LibraryRowItem[] = [];
  let position = 0;
  groups.forEach((group, i) => {
    if (position >= trackCount) return;
    items.push({ kind: 'heading', position, group, key: `${group.key}-${i}` });
    const end = Math.min(position + group.page_rows, trackCount);
    for (; position < end; position += 1) items.push({ kind: 'track', position });
  });
  return items;
}

/** Top (px) of every line, and the height of the whole list as the last value. Strides include the gap. */
export function rowOffsets(items: readonly LibraryRowItem[], trackStride: number, headingStride: number): number[] {
  const offsets = [0];
  for (const item of items) offsets.push(offsets[offsets.length - 1] + (item.kind === 'track' ? trackStride : headingStride));
  return offsets;
}

/** Index of the line that shows the track at `position`, or -1. */
export const itemIndexOf = (items: readonly LibraryRowItem[], position: number): number =>
  items.findIndex((item) => item.kind === 'track' && item.position === position);
