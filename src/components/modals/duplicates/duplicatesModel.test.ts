import { describe, expect, it } from 'vitest';
import type { DuplicateFile, DuplicateGroup, DuplicateKind } from '../../../types/library';
import {
  DEFAULT_CHOICES,
  carryOver,
  isTicked,
  keptFile,
  pickFile,
  preferFolder,
  rowOffsets,
  rowsOf,
  searchSongs,
  selectionOf,
  songsByKind,
  tickKind,
  tickSongs,
} from './duplicatesModel';

const file = (id: number, path: string, size = 100): DuplicateFile => ({
  id,
  path,
  album: `Album ${id}`,
  duration_ms: 200_000,
  format: 'FLAC',
  sample_rate: 44_100,
  bit_depth: 16,
  file_size: size,
});

const song = (kind: DuplicateKind, title: string, files: DuplicateFile[]): DuplicateGroup => ({
  kind,
  title,
  artist: 'Artist',
  files,
});

const same = song('identical', 'Same', [file(1, '/music/a.flac'), file(2, '/downloads/a.flac', 30), file(3, '/old/a.flac', 20)]);
const other = song('versions', 'Other', [file(4, '/music/b.flac'), file(5, '/downloads/b.mp3', 7)]);
const second = song('versions', 'Second', [file(6, '/music/c.flac'), file(7, '/old/c.mp3', 5)]);
const all = [same, other, second];

describe('duplicatesModel', () => {
  it('ticks only identical copies at first and keeps the best file', () => {
    expect(all.map((group) => isTicked(DEFAULT_CHOICES, group))).toEqual([true, false, false]);
    expect(selectionOf(DEFAULT_CHOICES, all)).toEqual({
      songs: [{ keeper_id: 1, dup_ids: [2, 3] }],
      extras: [same.files[1], same.files[2]],
      extraBytes: 50,
    });
  });

  it('ticks single songs and whole tabs', () => {
    const one = tickSongs(DEFAULT_CHOICES, [other], true);
    expect(all.map((group) => isTicked(one, group))).toEqual([true, true, false]);
    const tab = tickKind(one, 'versions', true);
    expect(all.map((group) => isTicked(tab, group))).toEqual([true, true, true]);
    const without = tickSongs(tab, [second], false);
    expect(all.map((group) => isTicked(without, group))).toEqual([true, true, false]);
    expect(isTicked(tickSongs(without, [second], true), second)).toBe(true);
    expect(all.map((group) => isTicked(tickKind(without, 'identical', false), group))).toEqual([false, true, false]);
  });

  it('keeps files of the preferred folder, but a file picked for one song wins', () => {
    const preferred = preferFolder(DEFAULT_CHOICES, all, '/downloads/');
    expect(all.map((group) => keptFile(preferred, group).id)).toEqual([2, 5, 6]);
    const picked = pickFile(preferred, same, same.files[2]);
    expect(keptFile(picked, same).id).toBe(3);
    expect(selectionOf(picked, [same]).songs).toEqual([{ keeper_id: 3, dup_ids: [1, 2] }]);
    expect(all.map((group) => keptFile(preferFolder(picked, all, null), group).id)).toEqual([3, 4, 6]);
  });

  it('remembers after a new search what was chosen for songs that are still there', () => {
    const chosen = pickFile(tickSongs(tickKind(DEFAULT_CHOICES, 'versions', true), [same, second], false), same, same.files[2]);
    const sameNow = { ...same };
    const otherNow = { ...other };
    const secondNow = { ...second };
    const unseen = song('versions', 'Unseen', [file(8, '/music/d.flac'), file(9, '/old/d.mp3')]);
    const now = [sameNow, otherNow, secondNow, unseen];
    const carried = carryOver(chosen, all, now, '/old');
    expect(now.map((group) => isTicked(carried, group))).toEqual([false, true, false, false]);
    expect(now.map((group) => keptFile(carried, group).id)).toEqual([3, 4, 7, 9]);
  });

  it('searches titles, artists, albums and paths', () => {
    expect(searchSongs(all, '  ')).toBe(all);
    expect(searchSongs(all, 'SECOND')).toEqual([second]);
    expect(searchSongs(all, 'downloads/b')).toEqual([other]);
    expect(searchSongs(all, 'album 3')).toEqual([same]);
    expect(searchSongs(all, 'artist')).toHaveLength(3);
    expect(searchSongs(all, 'nothing')).toEqual([]);
  });

  it('sorts songs into tabs and lays out a line for each song and file', () => {
    expect(songsByKind(all)).toEqual({ identical: [same], versions: [other, second], uncertain: [] });
    const rows = rowsOf([other, second]);
    expect(rows.map((row) => (row.type === 'song' ? row.group.title : row.file.id))).toEqual(['Other', 4, 5, 'Second', 6, 7]);
    expect(rowOffsets(rows, { song: 40, file: 50, gap: 10 })).toEqual([0, 40, 90, 150, 190, 240, 300]);
  });
});
