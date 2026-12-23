import { describe, expect, it } from 'vitest';
import type { LibraryTrackGroup } from '../../../types/library';
import { buildLibraryRows, itemIndexOf, rowOffsets } from './libraryRowsModel';

const group = (key: string, page_rows: number): LibraryTrackGroup => ({ key, page_rows, track_count: page_rows, duration_ms: 0 });

describe('libraryRowsModel', () => {
  it('lists the tracks alone when nothing is grouped', () => {
    const items = buildLibraryRows(3, []);
    expect(items.map((item) => item.position)).toEqual([0, 1, 2]);
    expect(items.every((item) => item.kind === 'track')).toBe(true);
    expect(rowOffsets(items, 46, 72)).toEqual([0, 46, 92, 138]);
  });

  it('puts a heading in front of each group and counts its height', () => {
    const items = buildLibraryRows(3, [group('A', 2), group('B', 1)]);
    expect(items.map((item) => `${item.kind} ${item.position}`)).toEqual(['heading 0', 'track 0', 'track 1', 'heading 2', 'track 2']);
    expect(rowOffsets(items, 46, 72)).toEqual([0, 72, 118, 164, 236, 282]);
  });

  it('finds the item of a track behind the headings', () => {
    const items = buildLibraryRows(3, [group('A', 2), group('B', 1)]);
    expect(itemIndexOf(items, 0)).toBe(1);
    expect(itemIndexOf(items, 2)).toBe(4);
    expect(itemIndexOf(items, 9)).toBe(-1);
  });

  it('leaves out groups that reach past the loaded tracks', () => {
    const items = buildLibraryRows(2, [group('A', 5), group('B', 1)]);
    expect(items.map((item) => `${item.kind} ${item.position}`)).toEqual(['heading 0', 'track 0', 'track 1']);
  });
});
