// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parsePlainLyrics, placeLines, type SingingTimes } from './lyricsPlacement';

const vocals = (...stretches: [number, number][]): SingingTimes => ({
  from_vocals: true,
  stretches: stretches.map(([start_ms, end_ms]) => ({ start_ms, end_ms })),
});
const place = (plain: string, singing: SingingTimes | null, durationMs = 200_000) =>
  placeLines(parsePlainLyrics(plain), singing, durationMs, false);

describe('parsePlainLyrics', () => {
  it('drops section labels and remembers where stanzas start', () => {
    expect(parsePlainLyrics('[Verse 1]\r\none\ntwo\n\n[Chorus]\nthree [x2]\n')).toEqual([
      { text: 'one', startsStanza: true },
      { text: 'two', startsStanza: false },
      { text: 'three [x2]', startsStanza: true },
    ]);
  });
});

describe('placing lines without vocals', () => {
  it('gives long lines more time and pauses between stanzas', () => {
    const lines = place('la\nla la la la\n\nla la', null);
    expect(lines[0].time_ms).toBe(10_000); // the assumed intro
    const [first, second] = [lines[1].time_ms - lines[0].time_ms, lines[1].end_ms! - lines[1].time_ms];
    expect(second / first).toBeCloseTo(4, 2);
    expect(lines[2].time_ms).toBeGreaterThan(lines[1].end_ms!);
    expect(lines[2].end_ms).toBe(188_000);
  });

  it('stays inside the audible part of the song', () => {
    const lines = place('one\ntwo\nthree', { from_vocals: false, stretches: [{ start_ms: 50_000, end_ms: 100_000 }] });
    expect(lines[0].time_ms).toBe(53_000);
    expect(lines[2].end_ms).toBe(97_000);
  });
});

describe('placing lines on separated vocals', () => {
  it('starts lines at vocal entries and ends them where the singing stops', () => {
    const lines = place(
      'la la la la\nla la la la\n\nla la la la\nla la la la',
      vocals([15_000, 17_100], [17_600, 19_500], [60_000, 62_000], [62_500, 64_500]),
    );
    expect(lines.map((line) => line.time_ms)).toEqual([15_000, 17_600, 60_000, 62_500]);
    expect(lines.map((line) => line.end_ms)).toEqual([17_100, 19_500, 62_000, 64_500]);
  });

  it('splits a phrase that holds several lines by their length', () => {
    const lines = place('la la la la la la\nla la', vocals([10_000, 18_000]));
    expect(lines[0].time_ms).toBe(10_000);
    expect(lines[1].time_ms).toBeCloseTo(16_000, -3);
    expect(lines[1].end_ms).toBe(18_000);
  });

  it('starts a stanza after a real pause even when the lengths disagree a little', () => {
    const lines = place('la la la\nla la la\n\nla la la la', vocals([0, 7_000], [30_000, 33_500]));
    expect(lines[2].time_ms).toBe(30_000);
  });

  it('keeps lines in order inside the singing, for any song', () => {
    // A small fixed-seed generator, so a failure can be repeated.
    let seed = 7;
    const random = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max;
    for (let song = 0; song < 20; song++) {
      let at = random(20_000);
      const stretches = Array.from({ length: 5 + random(40) }, () => {
        const start = at + 400 + random(6_000);
        at = start + 300 + random(6_000);
        return [start, at] as [number, number];
      });
      const text = Array.from({ length: 1 + random(60) }, () => 'la '.repeat(1 + random(12)) + (random(5) ? '' : '\n')).join('\n');
      const lines = place(text, vocals(...stretches));
      lines.forEach((line, i) => {
        const next = lines[i + 1]?.time_ms ?? Infinity;
        expect(line.time_ms).toBeLessThan(next);
        if (line.end_ms != null) {
          expect(line.end_ms).toBeGreaterThan(line.time_ms);
          expect(line.end_ms).toBeLessThan(next);
        }
      });
    }
  });

  it('uses the whole song when there is too little singing for the lines', () => {
    const lines = place('la\n'.repeat(50), vocals([100_000, 101_000]));
    expect(lines).toHaveLength(50);
    expect([lines[0].time_ms, lines[49].end_ms]).toEqual([10_000, 188_000]);
  });
});
