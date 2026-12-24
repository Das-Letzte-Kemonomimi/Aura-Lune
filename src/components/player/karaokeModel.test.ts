// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { activeLineIndex, cleanLineEnds, shiftLine, toLrcLine } from './karaokeModel';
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

  it('drops end_ms when it overlaps or touches the next line start, keeping valid ends and the last line', () => {
    const lines: LyricLineDto[] = [
      { time_ms: 10_000, end_ms: 14_000, text: 'overlap' },
      { time_ms: 13_000, end_ms: 15_000, text: 'touching' },
      { time_ms: 15_000, end_ms: 16_500, text: 'valid gap' },
      { time_ms: 17_000, end_ms: 20_000, text: 'last' },
    ];
    expect(cleanLineEnds(lines)).toEqual([
      { time_ms: 10_000, text: 'overlap' },
      { time_ms: 13_000, text: 'touching' },
      { time_ms: 15_000, end_ms: 16_500, text: 'valid gap' },
      { time_ms: 17_000, end_ms: 20_000, text: 'last' },
    ]);
  });
});
