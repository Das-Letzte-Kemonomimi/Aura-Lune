// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { LyricLineDto } from './lyricsStore';
import type { LyricWord } from './lyricReadings';
import {
  findInterludes,
  isJapaneseLyrics,
  linePieces,
  lyricSpot,
  romajiPieces,
  splitUnits,
  sungShare,
  textWeight,
  timeLyrics,
} from './lyricsTiming';

const pieces = (text: string, japanese = false) => splitUnits(text, japanese).map((unit) => unit.text);

describe('textWeight', () => {
  it('counts morae in Japanese', () => {
    expect(textWeight('きょうは', true)).toBe(3); // kyo-u-ha
    expect(textWeight('がっこう', true)).toBe(4);
    expect(textWeight('スーパー', true)).toBe(4);
    expect(textWeight('ｶﾞｸ', true)).toBe(2);
    expect(textWeight('月を見る', true)).toBe(6); // two morae per kanji
  });

  it('counts syllables elsewhere', () => {
    expect(textWeight('running over water', false)).toBe(6);
    expect(textWeight('Zażółć gęślą jaźń', false)).toBe(5);
    expect(textWeight('Привет', false)).toBe(2);
    expect(textWeight('月亮代表', false)).toBe(4);
    expect(textWeight('안녕하세요', false)).toBe(5);
    expect(textWeight('hmm 99', false)).toBe(3);
    expect(textWeight('… !', false)).toBe(0);
  });
});

describe('splitUnits', () => {
  it('keeps words whole and Japanese characters apart', () => {
    expect(pieces("Don't stop, now")).toEqual(["Don't ", 'stop, ', 'now']);
    expect(pieces('「きょう、月へ」 go!', true)).toEqual(['「きょ', 'う、', '月', 'へ」 ', 'go!']);
  });

  it('never loses a character', () => {
    for (const text of ['', '♪', '  (oh) yeah ', "rock 'n' roll", 'ぁあ゛ゃ', 'a😀b', '時々ヶ']) {
      expect(pieces(text, true).join('')).toBe(text);
    }
  });
});

describe('isJapaneseLyrics', () => {
  const song = (text: string, language?: string) => ({ lines: [{ time_ms: 0, text }], plain_lyrics: null, language });

  it('tells Japanese from Chinese by its kana, unless the source names the language', () => {
    expect(isJapaneseLyrics(song('月が綺麗'))).toBe(true);
    expect(isJapaneseLyrics(song('月亮代表'))).toBe(false);
    expect(isJapaneseLyrics(song('東京', 'ja'))).toBe(true);
    expect(isJapaneseLyrics(song('の歌', 'zh-CN'))).toBe(false);
  });
});

describe('timeLyrics', () => {
  it('never moves the times the source gives', () => {
    const line: LyricLineDto = {
      time_ms: 1_000,
      text: 'つきを みている',
      words: [
        { time_ms: 1_000, end_ms: 1_600, text: 'つきを ' },
        { time_ms: 2_000, end_ms: 4_000, text: 'みている' },
      ],
    };
    const { units, endMs } = timeLyrics([line, { time_ms: 9_000, text: 'あ' }], true)[0];
    expect(units.map((u) => u.startMs)).toEqual([1_000, 1_200, 1_400, 2_000, 2_500, 3_000, 3_500]);
    expect(units[2].endMs).toBe(1_600);
    expect(endMs).toBe(4_000);
  });

  it('ends a line before a long break instead of stretching it', () => {
    const lines = [0, 2_000, 4_000, 40_000, 42_000].map((time_ms) => ({ time_ms, text: 'la la la la' }));
    const timed = timeLyrics(lines, false);
    expect(timed[0].endMs).toBe(2_000);
    expect(timed[2].endMs).toBe(6_800); // 1.4 times the usual 500 ms a syllable
    expect(timed[4].endMs).toBe(44_800);
  });

  it('keeps every unit in order, inside the line and joined up to its text', () => {
    const lines: LyricLineDto[] = [
      { time_ms: 100, text: '…' },
      { time_ms: 900, end_ms: 1_500, text: 'one two' },
      { time_ms: 2_000, text: 'ab', words: [{ time_ms: 2_000, text: 'a' }, { time_ms: 2_050, text: 'b' }] },
      { time_ms: 2_060, text: 'きゃっ' },
    ];
    timeLyrics(lines, true).forEach(({ units, endMs }, i) => {
      expect(units.map((u) => u.text).join('')).toBe(lines[i].text);
      expect(endMs).toBeLessThanOrEqual(lines[i + 1]?.time_ms ?? Infinity);
      units.forEach((unit, u) => {
        expect(unit.endMs).toBeGreaterThanOrEqual(unit.startMs);
        expect(unit.startMs).toBeGreaterThanOrEqual(units[u - 1]?.endMs ?? lines[i].time_ms);
      });
    });
  });
});

describe('readings', () => {
  const words: LyricWord[] = [
    { parts: [{ text: '「', reading: null }, { text: '心', reading: 'こころ' }, { text: '」、', reading: null }], spoken: '「こころ」、', phrase_start: true },
    { parts: [{ text: '見', reading: 'み' }, { text: 'る', reading: null }], spoken: 'みる', phrase_start: true },
  ];
  const text = '「心」、見る';

  it('gives a kanji the time its reading takes', () => {
    expect(textWeight(text, true, words)).toBe(5);
    const line = { time_ms: 0, end_ms: 5_000, text };
    const readings = new Map([[text, words]]);
    expect(timeLyrics([line], true, readings)[0].units.map((unit) => unit.endMs)).toEqual([3_000, 4_000, 5_000]);
    // Also inside a phrase the source has timed.
    const timedWords = [{ time_ms: 0, text: '「心」、' }, { time_ms: 1_000, end_ms: 3_000, text: '見る' }];
    const { units } = timeLyrics([{ ...line, words: timedWords }], true, readings)[0];
    expect(units.map((unit) => unit.startMs)).toEqual([0, 1_000, 2_000]);
  });

  const [timed] = timeLyrics([{ time_ms: 0, end_ms: 5_000, text }], true, new Map([[text, words]]));

  it('puts a reading over its kanji without the punctuation around it', () => {
    const pieces = linePieces(timed.units, words, true);
    expect(pieces.map((piece) => [piece.text, piece.reading])).toEqual([
      ['「', null],
      ['心', 'こころ'],
      ['」、', null],
      ['見', 'み'],
      ['る', null],
    ]);
    expect(pieces[1]).toMatchObject({ startMs: 0, endMs: 3_000 });
  });

  it('allows a line break only where a phrase starts', () => {
    const breaks = linePieces(timed.units, words, false).filter((piece) => piece.breakBefore);
    expect(breaks.map((piece) => piece.text)).toEqual(['見']);
  });

  it('fills romaji word by word, or as a whole without the words', () => {
    const pieces = romajiPieces(timed, words, '"kokoro", miru');
    expect(pieces.map((piece) => [piece.text.trim(), piece.startMs, piece.endMs])).toEqual([
      ['"kokoro",', 0, 3_000],
      ['miru', 3_000, 5_000],
    ]);
    expect(romajiPieces(timed, undefined, 'miru')).toMatchObject([{ text: 'miru', startMs: 0, endMs: 5_000 }]);
  });
});

describe('interludes', () => {
  const lines = [
    { time_ms: 8_000, end_ms: 10_000, text: 'one' },
    { time_ms: 12_000, end_ms: 14_000, text: 'two' },
    { time_ms: 30_000, text: 'three' },
  ];
  const interludes = findInterludes(lines, timeLyrics(lines, false));

  it('are the intro and the long pauses, not the short ones', () => {
    expect([...interludes]).toEqual([
      [0, { startMs: 0, endMs: 8_000 }],
      [2, { startMs: 14_000, endMs: 30_000 }],
    ]);
  });

  it('lie half a step between the lines', () => {
    const at = (ms: number) => lyricSpot(lines, interludes, ms);
    expect([1_000, 9_000, 11_000, 13_000, 14_000, 29_000, 30_000].map(at)).toEqual([-0.5, 0, 0, 1, 1.5, 1.5, 2]);
    expect(lyricSpot(lines, new Map(), 1_000)).toBe(-1);
  });
});

describe('sungShare', () => {
  it('fills a unit between its start and end, also one without length', () => {
    const unit = { text: 'a', startMs: 100, endMs: 300 };
    expect([50, 100, 200, 300, 900].map((ms) => sungShare(unit, ms))).toEqual([0, 0, 0.5, 1, 1]);
    expect(sungShare({ startMs: 100, endMs: 100 }, 100)).toBe(1);
  });
});
