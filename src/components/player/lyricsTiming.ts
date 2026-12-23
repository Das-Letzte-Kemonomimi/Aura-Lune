/**
 * Timing inside a synced line. Sources time whole lines, some of them words, and Japanese "words" are
 * often whole phrases. What the source does not say is estimated from how long the text takes to sing:
 * one beat per mora or syllable. Times the source does give are never moved.
 */
import type { LyricLineDto, LyricsDto } from './lyricsStore';

/** The smallest piece that is highlighted on its own: a kana, a kanji or a word, with its spaces. */
export interface TimedUnit {
  text: string;
  startMs: number;
  endMs: number;
}

export interface TimedLine {
  /** When the singing stops: from the source, or estimated. */
  endMs: number;
  /** Their texts join up to the text of the line. */
  units: TimedUnit[];
}

interface Unit {
  text: string;
  /** Length in morae or syllables. */
  weight: number;
}

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const HAN = /[\p{Script=Han}々]/u;
const HANGUL = /\p{Script=Hangul}/u;
/** Kana that form one mora with the kana before them, and half-width voicing marks. */
const SMALL_KANA = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮｧｨｩｪｫｬｭｮﾞﾟ]/;
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;
const VOWEL_GROUPS = /[aeiouyæøœаеиоуыэюяіїєαεηιουω]+/g;
/** Most kanji are read with two morae. */
const KANJI_WEIGHT = 2;

/** Pace assumed for a song whose lines do not show one, in ms per mora or syllable. */
const DEFAULT_PACE_MS = 250;
const MIN_PACE_MS = 80;
const MAX_PACE_MS = 700;
/** A line may be sung this much slower than the song's usual pace before it counts as followed by a pause. */
const SLOW_LINE = 1.4;

/** Kana anywhere in the song means Japanese; Chinese lyrics have Han characters only. */
export function isJapaneseLyrics(lyrics: Pick<LyricsDto, 'lines' | 'plain_lyrics' | 'language'>): boolean {
  if (lyrics.language) return lyrics.language.toLowerCase().split('-')[0] === 'ja';
  const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
  return lyrics.lines.some((line) => kana.test(line.text)) || kana.test(lyrics.plain_lyrics ?? '');
}

function wordWeight(word: string): number {
  const plain = word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const digits = plain.match(/\p{N}/gu)?.length ?? 0;
  return Math.max(1, (plain.match(VOWEL_GROUPS)?.length ?? 0) + digits);
}

/** Splits text into the pieces that are sung one after another. Their texts join up to `text`. */
export function splitUnits(text: string, japanese: boolean): Unit[] {
  const units: (Unit & { isWord?: boolean })[] = [];
  /** Punctuation before the first unit. */
  let lead = '';
  let previous = '';
  const start = (char: string, weight: number, isWord = false) => {
    units.push({ text: lead + char, weight, isWord });
    lead = '';
  };
  for (const char of text) {
    const last = units.at(-1);
    if (KANA.test(char) || SMALL_KANA.test(char)) {
      if (last && SMALL_KANA.test(char) && KANA.test(previous)) last.text += char;
      else start(char, 1);
    } else if (HAN.test(char)) {
      start(char, japanese ? KANJI_WEIGHT : 1);
    } else if (HANGUL.test(char)) {
      start(char, 1);
    } else if (WORD_CHARACTER.test(char)) {
      // An apostrophe does not end a word: "don't".
      if (last?.isWord && /[\p{L}\p{M}\p{N}]['’]?$/u.test(last.text)) last.text += char;
      else start(char, 0, true);
    } else if (last) {
      last.text += char;
    } else {
      lead += char;
    }
    previous = char;
  }
  if (lead) units.push({ text: lead, weight: 0 });
  return units.map(({ text: unit, weight, isWord }) => ({ text: unit, weight: isWord ? wordWeight(unit) : weight }));
}

const totalWeight = (units: readonly Unit[]) => units.reduce((sum, unit) => sum + unit.weight, 0);

/** Length of a text in morae or syllables. */
export function textWeight(text: string, japanese: boolean): number {
  return totalWeight(splitUnits(text, japanese));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Shares the time from `startMs` to `endMs` between the units by weight. */
function spread(units: readonly Unit[], startMs: number, endMs: number): TimedUnit[] {
  // Text without a single letter is highlighted evenly.
  const total = totalWeight(units);
  let sung = 0;
  const at = () => startMs + ((endMs - startMs) * sung) / (total || units.length);
  return units.map((unit) => {
    const from = at();
    sung += total ? unit.weight : 1;
    return { text: unit.text, startMs: from, endMs: at() };
  });
}

/** The times of every unit of every line. Compute once per lyrics, not per position tick. */
export function timeLyrics(lines: readonly LyricLineDto[], japanese: boolean): TimedLine[] {
  const weights = lines.map((line) => textWeight(line.text, japanese));
  const paces = lines.flatMap((line, i) => {
    const until = line.end_ms ?? lines[i + 1]?.time_ms;
    return until !== undefined && weights[i] > 0 ? [(until - line.time_ms) / weights[i]] : [];
  });
  const pace = Math.min(MAX_PACE_MS, Math.max(MIN_PACE_MS, median(paces) ?? DEFAULT_PACE_MS));

  return lines.map((line, i) => {
    const nextMs = lines[i + 1]?.time_ms ?? Infinity;
    const lineEnd = line.end_ms ?? Math.min(nextMs, line.time_ms + Math.max(1, weights[i]) * pace * SLOW_LINE);
    const words = line.words ?? [];
    if (words.length === 0) {
      return { endMs: lineEnd, units: spread(splitUnits(line.text, japanese), line.time_ms, lineEnd) };
    }
    const units = words.flatMap((word, w) => {
      const pieces = splitUnits(word.text, japanese);
      const openEnd = Math.min(nextMs, Math.max(lineEnd, word.time_ms + Math.max(1, totalWeight(pieces)) * pace));
      const end = word.end_ms ?? words[w + 1]?.time_ms ?? openEnd;
      return spread(pieces, word.time_ms, Math.max(word.time_ms, end));
    });
    return { endMs: units.at(-1)?.endMs ?? lineEnd, units };
  });
}

/** How much (0..1) of a unit has been sung at `lyricMs`. */
export function unitProgress(unit: TimedUnit, lyricMs: number): number {
  if (lyricMs < unit.startMs) return 0;
  if (lyricMs >= unit.endMs) return 1;
  return (lyricMs - unit.startMs) / (unit.endMs - unit.startMs);
}
