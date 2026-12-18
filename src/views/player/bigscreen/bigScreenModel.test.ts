import { describe, expect, it } from 'vitest';
import type { ChordSegment } from '../../../types/analysis';
import type { PlaybackQueue, QueueItem } from '../../../types/queue';
import {
  cycleBackdropMode,
  cycleVisualMode,
  findActiveChord,
  isTextInputTarget,
  isUpNextWindow,
  resolveBigScreenShortcut,
  resolveNextTrackEntry,
  resolveUpcomingQueueEntries,
} from './bigScreenModel';

const makeItem = (id: string, title = `Track ${id}`): QueueItem => ({
  id,
  track_id: Number(id),
  uri: `/music/${id}.flac`,
  title,
  artist: 'Artist',
  album: 'Album',
  duration_ms: 180_000,
});

const makeQueue = (overrides: Partial<PlaybackQueue> = {}): PlaybackQueue => ({
  items: [makeItem('1'), makeItem('2'), makeItem('3'), makeItem('4')],
  current_index: 1,
  loop_mode: 'None',
  shuffle: false,
  shuffle_order: [],
  shuffle_cursor: 0,
  ...overrides,
});

describe('bigScreenModel', () => {
  it('cycles visual showcase modes through all 4 modes', () => {
    expect(cycleVisualMode('cover')).toBe('turntable');
    expect(cycleVisualMode('turntable')).toBe('tape');
    expect(cycleVisualMode('tape')).toBe('vumeter');
    expect(cycleVisualMode('vumeter')).toBe('cover');
  });

  it('cycles backdrop modes cleanly', () => {
    expect(cycleBackdropMode('cover-aura')).toBe('wallpaper');
    expect(cycleBackdropMode('wallpaper')).toBe('void');
    expect(cycleBackdropMode('void')).toBe('cover-aura');
  });

  it('resolves upcoming tracks in linear and loop-queue order', () => {
    const linear = resolveUpcomingQueueEntries(makeQueue({ current_index: 1, loop_mode: 'None' }));
    expect(linear.map((e) => e.item.id)).toEqual(['3', '4']);

    const looped = resolveUpcomingQueueEntries(makeQueue({ current_index: 2, loop_mode: 'Queue' }));
    expect(looped.map((e) => e.item.id)).toEqual(['4', '1', '2']);
  });

  it('resolves upcoming tracks along shuffle_order when shuffle is active', () => {
    const shuffled = makeQueue({
      shuffle: true,
      shuffle_order: [3, 0, 2, 1],
      shuffle_cursor: 1,
      loop_mode: 'Queue',
    });
    expect(resolveUpcomingQueueEntries(shuffled).map((e) => e.item.id)).toEqual(['3', '2', '4']);
  });

  it('resolves next track entry and suppresses it in Track repeat mode', () => {
    expect(resolveNextTrackEntry(makeQueue({ current_index: 1 }))?.item.id).toBe('3');
    expect(resolveNextTrackEntry(makeQueue({ current_index: 3, loop_mode: 'None' }))).toBeNull();
    expect(resolveNextTrackEntry(makeQueue({ current_index: 3, loop_mode: 'Queue' }))?.item.id).toBe('1');
    expect(resolveNextTrackEntry(makeQueue({ current_index: 1, loop_mode: 'Track' }))).toBeNull();
  });

  it('detects the final 10-second Up Next window on non-radio tracks > 20 s', () => {
    expect(isUpNextWindow(172_000, 180_000, false)).toBe(true);
    expect(isUpNextWindow(160_000, 180_000, false)).toBe(false);
    expect(isUpNextWindow(15_000, 18_000, false)).toBe(false);
    expect(isUpNextWindow(175_000, 180_000, true)).toBe(false);
    expect(isUpNextWindow(0, 180_000, false)).toBe(false);
  });

  it('maps unmodified Full-Screen shortcuts and ignores modifier combos', () => {
    expect(resolveBigScreenShortcut({ key: 'Escape', ctrlKey: false, metaKey: false, altKey: false })).toBe('close');
    expect(resolveBigScreenShortcut({ key: 'F11', ctrlKey: false, metaKey: false, altKey: false })).toBe('close');
    expect(resolveBigScreenShortcut({ key: 'v', ctrlKey: false, metaKey: false, altKey: false })).toBe('cycleVisual');
    expect(resolveBigScreenShortcut({ key: 'L', ctrlKey: false, metaKey: false, altKey: false })).toBe('toggleLyrics');
    expect(resolveBigScreenShortcut({ key: 'k', ctrlKey: false, metaKey: false, altKey: false })).toBe('toggleKaraoke');
    expect(resolveBigScreenShortcut({ key: 'q', ctrlKey: false, metaKey: false, altKey: false })).toBe('toggleQueue');
    expect(resolveBigScreenShortcut({ key: 'b', ctrlKey: false, metaKey: false, altKey: false })).toBe('cycleBackdrop');
    expect(resolveBigScreenShortcut({ key: 'h', ctrlKey: false, metaKey: false, altKey: false })).toBe('togglePinHud');
    expect(resolveBigScreenShortcut({ key: 'k', ctrlKey: true, metaKey: false, altKey: false })).toBeNull();
  });

  it('identifies text input elements', () => {
    const input = document.createElement('input');
    const div = document.createElement('div');
    expect(isTextInputTarget(input)).toBe(true);
    expect(isTextInputTarget(div)).toBe(false);
    expect(isTextInputTarget(null)).toBe(false);
  });

  it('binary-searches chord segments and ignores empty/N segments', () => {
    const chords: ChordSegment[] = [
      { start_ms: 0, end_ms: 2000, chord: 'N', root_note: '', quality: '', confidence: 1, beat: 1, bar: 1 },
      { start_ms: 2000, end_ms: 4500, chord: 'Am7', root_note: 'A', quality: 'm7', confidence: 0.9, beat: 2, bar: 1 },
      { start_ms: 4500, end_ms: 8000, chord: 'Fmaj7', root_note: 'F', quality: 'maj7', confidence: 0.95, beat: 3, bar: 2 },
    ];
    expect(findActiveChord(chords, 1000)).toBeNull();
    expect(findActiveChord(chords, 2500)).toBe('Am7');
    expect(findActiveChord(chords, 5000)).toBe('Fmaj7');
    expect(findActiveChord(chords, 9000)).toBeNull();
  });
});
