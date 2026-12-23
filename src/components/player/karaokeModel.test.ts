// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { activeLineIndex, shiftLine, toLrcLine, wordProgress } from './karaokeModel';
import type { LyricLineDto } from './lyricsStore';

const line: LyricLineDto = {
  time_ms: 12_000,
  text: 'When the night',
  words: [
    { time_ms: 12_000, end_ms: 12_500, text: 'When ' },
    { time_ms: 12_500, end_ms: 13_000, text: 'the ' },
    { time_ms: 13_400, end_ms: null, text: 'night' },
  ],
};

describe('activeLineIndex', () => {
  const lines = [{ time_ms: 1_000, text: 'a' }, { time_ms: 5_000, text: 'b' }];

  it('is the last line that has started', () => {
    expect(activeLineIndex(lines, 999)).toBe(-1);
    expect(activeLineIndex(lines, 1_000)).toBe(0);
    expect(activeLineIndex(lines, 90_000)).toBe(1);
  });
});

describe('wordProgress', () => {
  it('fills a word between its start and end', () => {
    expect(wordProgress(line, 0, 11_000, null)).toBe(0);
    expect(wordProgress(line, 0, 12_250, null)).toBe(0.5);
    expect(wordProgress(line, 0, 12_900, null)).toBe(1);
  });

  it('waits through a pause before the next word', () => {
    expect(wordProgress(line, 1, 13_200, null)).toBe(1);
    expect(wordProgress(line, 2, 13_200, null)).toBe(0);
  });

  it('gives an open last word a short length, never past the next line', () => {
    expect(wordProgress(line, 2, 14_150, null)).toBe(0.5);
    expect(wordProgress(line, 2, 13_650, 13_900)).toBe(0.5);
  });

  it('is zero for a line without words', () => {
    expect(wordProgress({ time_ms: 0, text: 'a' }, 0, 500, null)).toBe(0);
  });
});

describe('writing LRC', () => {
  it('keeps word tags, with end tags only where there is a pause', () => {
    expect(toLrcLine(line)).toBe('[00:12.00] <00:12.00>When <00:12.50>the <00:13.00><00:13.40>night');
  });

  it('writes a plain synced line as before', () => {
    expect(toLrcLine({ time_ms: 61_230, text: 'Hello' })).toBe('[01:01.23] Hello');
  });

  it('writes the translation and the end of the singing as lines of their own', () => {
    const translated = { time_ms: 1_000, end_ms: 3_500, text: 'Hola', translation: 'Hello' };
    expect(toLrcLine(translated)).toBe('[00:01.00] Hola\n[00:01.00] Hello\n[00:03.50]');
    expect(shiftLine(translated, 500).end_ms).toBe(4_000);
  });

  it('moves the words with their line', () => {
    const moved = shiftLine(line, 1_000);
    expect(moved.time_ms).toBe(13_000);
    expect(moved.words?.map((w) => [w.time_ms, w.end_ms])).toEqual([
      [13_000, 13_500],
      [13_500, 14_000],
      [14_400, null],
    ]);
  });
});
