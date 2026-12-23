/**
 * Timing inside a synced line. Sources time whole lines, some of them words, and Japanese "words" are
 * often whole phrases. What the source does not say is estimated from how long the text takes to sing:
 * one beat per mora or syllable. Times the source does give are never moved.
 */
import { toRomaji } from '../../utils/romaji';
import { activeLineIndex } from './karaokeModel';
import type { LyricReadings, LyricWord } from './lyricReadings';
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
/** Most kanji are read with two morae; used where the reading is not known. */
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

/** The weight of each character that has a reading, by its index in the line. */
function readingWeights(words: LyricWord[] | undefined): Map<number, number> {
  const weights = new Map<number, number>();
  let at = 0;
  for (const part of words?.flatMap((word) => word.parts) ?? []) {
    const characters = [...part.text];
    const each = part.reading ? textWeight(part.reading, true) / characters.length : null;
    for (const character of characters) {
      if (each !== null) weights.set(at, each);
      at += character.length;
    }
  }
  return weights;
}

/**
 * Splits text into the pieces that are sung one after another. Their texts join up to `text`.
 * `known` holds the weights of kanji whose reading is known, by index from `offset`.
 */
export function splitUnits(
  text: string,
  japanese: boolean,
  known?: ReadonlyMap<number, number>,
  offset = 0,
): Unit[] {
  const units: (Unit & { isWord?: boolean })[] = [];
  /** Punctuation before the first unit. */
  let lead = '';
  let previous = '';
  let at = offset;
  const start = (char: string, weight: number, isWord = false) => {
    units.push({ text: lead + char, weight, isWord });
    lead = '';
  };
  for (const char of text) {
    const last = units.at(-1);
    const weight = known?.get(at);
    at += char.length;
    if (weight !== undefined) {
      start(char, weight);
    } else if (KANA.test(char) || SMALL_KANA.test(char)) {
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
export function textWeight(text: string, japanese: boolean, words?: LyricWord[]): number {
  return totalWeight(splitUnits(text, japanese, words && readingWeights(words)));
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
export function timeLyrics(
  lines: readonly LyricLineDto[],
  japanese: boolean,
  readings?: LyricReadings,
): TimedLine[] {
  const known = lines.map((line) => readingWeights(readings?.get(line.text)));
  const lineUnits = lines.map((line, i) => splitUnits(line.text, japanese, known[i]));
  const weights = lineUnits.map(totalWeight);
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
      return { endMs: lineEnd, units: spread(lineUnits[i], line.time_ms, lineEnd) };
    }
    let offset = 0;
    const units = words.flatMap((word, w) => {
      const pieces = splitUnits(word.text, japanese, known[i], offset);
      offset += word.text.length;
      const openEnd = Math.min(nextMs, Math.max(lineEnd, word.time_ms + Math.max(1, totalWeight(pieces)) * pace));
      const end = word.end_ms ?? words[w + 1]?.time_ms ?? openEnd;
      return spread(pieces, word.time_ms, Math.max(word.time_ms, end));
    });
    return { endMs: units.at(-1)?.endMs ?? lineEnd, units };
  });
}

/** A piece of a line as it is drawn, and highlighted on its own. */
export interface LyricPiece extends TimedUnit {
  /** Furigana; the piece is then one group of kanji. */
  reading: string | null;
  /** A new phrase starts here, so the line may be broken before it. */
  breakBefore: boolean;
}

/**
 * Takes text off the front of `units`, cutting a unit where `length` ends inside it. Only punctuation
 * shares a unit with a kanji, and it takes no time of its own.
 */
function takeUnits(units: TimedUnit[], length: number): TimedUnit[] {
  const taken: TimedUnit[] = [];
  while (length > 0 && units.length > 0) {
    const unit = units[0];
    if (unit.text.length <= length) {
      taken.push(unit);
      units.shift();
      length -= unit.text.length;
      continue;
    }
    const head = unit.text.slice(0, length);
    const cutMs = WORD_CHARACTER.test(head) ? unit.endMs : unit.startMs;
    taken.push({ text: head, startMs: unit.startMs, endMs: cutMs });
    units[0] = { text: unit.text.slice(length), startMs: cutMs, endMs: unit.endMs };
    length = 0;
  }
  return taken;
}

const wordLength = (word: LyricWord) => word.parts.reduce((sum, part) => sum + part.text.length, 0);

/** The pieces of a line; their texts join up to it. With `furigana`, kanji are grouped under their readings. */
export function linePieces(
  units: readonly TimedUnit[],
  words: LyricWord[] | undefined,
  furigana: boolean,
): LyricPiece[] {
  if (!words) return units.map((unit) => ({ ...unit, reading: null, breakBefore: false }));
  const left = [...units];
  return words.flatMap((word, w) => {
    const pieces = word.parts.flatMap((part): LyricPiece[] => {
      const taken = takeUnits(left, part.text.length);
      if (!furigana || !part.reading || taken.length === 0) {
        return taken.map((unit) => ({ ...unit, reading: null, breakBefore: false }));
      }
      const { startMs } = taken[0];
      const { endMs } = taken[taken.length - 1];
      return [{ text: part.text, startMs, endMs, reading: part.reading, breakBefore: false }];
    });
    if (w > 0 && word.phrase_start && pieces.length > 0) pieces[0].breakBefore = true;
    return pieces;
  });
}

/** The romaji of a line, word by word with the times of the words. `romaji` is the whole line. */
export function romajiPieces({ units, endMs }: TimedLine, words: LyricWord[] | undefined, romaji: string): LyricPiece[] {
  const whole = { text: romaji, startMs: units[0]?.startMs ?? endMs, endMs, reading: null, breakBefore: false };
  if (!words) return [whole];
  const left = [...units];
  const pieces = words.flatMap((word): LyricPiece[] => {
    const taken = takeUnits(left, wordLength(word));
    const text = toRomaji(word.spoken ?? '');
    if (!text || taken.length === 0) return [];
    const { startMs } = taken[0];
    return [{ text: `${text} `, startMs, endMs: taken[taken.length - 1].endMs, reading: null, breakBefore: false }];
  });
  return pieces.length > 0 ? pieces : [whole];
}

/** How much (0..1) of a piece has been sung at `lyricMs`. */
export function sungShare({ startMs, endMs }: { startMs: number; endMs: number }, lyricMs: number): number {
  if (lyricMs < startMs) return 0;
  if (lyricMs >= endMs) return 1;
  return (lyricMs - startMs) / (endMs - startMs);
}

/** A pause without singing. */
export interface Interlude {
  startMs: number;
  endMs: number;
}

/** Shorter pauses are part of the singing. */
const MIN_INTERLUDE_MS = 5_000;

/** The long pauses by the index of the line after them; 0 is the intro. */
export function findInterludes(
  lines: readonly LyricLineDto[],
  timed: readonly TimedLine[],
): ReadonlyMap<number, Interlude> {
  const interludes = new Map<number, Interlude>();
  lines.forEach((line, i) => {
    const startMs = i === 0 ? 0 : timed[i - 1].endMs;
    if (line.time_ms - startMs >= MIN_INTERLUDE_MS) interludes.set(i, { startMs, endMs: line.time_ms });
  });
  return interludes;
}

/**
 * Where the song is: the index of the line being sung, or half a step more in the interlude after
 * it (2.5 lies between lines 2 and 3, -0.5 is the intro). -1 before a song that starts without one.
 */
export function lyricSpot(
  lines: readonly LyricLineDto[],
  interludes: ReadonlyMap<number, Interlude>,
  lyricMs: number,
): number {
  const line = activeLineIndex(lines, lyricMs);
  const interlude = interludes.get(line + 1);
  return interlude && lyricMs >= interlude.startMs ? line + 0.5 : line;
}
