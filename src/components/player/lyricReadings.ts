/**
 * How Japanese lyrics are read: words and readings from the downloaded dictionary, and romaji made
 * from them. Cached by the text of the line, so a chorus is looked up once and editing the times
 * of a song asks for nothing.
 */
import { useEffect, useMemo } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { LYRICS_DICTIONARY_ID } from '../../state/modelSettings';
import { aiModelsStore } from '../../state/settingsData';
import { createSnapshotStore, useSnapshot } from '../../state/snapshotStore';
import { hasJapaneseCharacters, hasKanji, toRomaji } from '../../utils/romaji';
import type { RomajiMode } from './lyricsModel';
import type { LyricsDto } from './lyricsStore';
import { isJapaneseLyrics } from './lyricsTiming';

export interface LyricTextPart {
  text: string;
  /** In hiragana; only for text written in kanji. */
  reading: string | null;
}

/** A word of a line. The texts of all parts of all words join up to the line. */
export interface LyricWord {
  parts: LyricTextPart[];
  /** The word in kana as it is said, or `null` if a kanji in it could not be read. */
  spoken: string | null;
  /** A line may be broken before this word. */
  phrase_start: boolean;
}

/** Words by the text of their line. */
export type LyricReadings = ReadonlyMap<string, LyricWord[]>;

const MAX_CACHED_LINES = 4_000;
const readingsStore = createSnapshotStore<LyricReadings>(new Map());
const dictionaryMissingStore = createSnapshotStore(false);
const inFlight = new Set<string>();

async function requestReadings(wanted: readonly string[]): Promise<void> {
  const lines = wanted.filter((line) => !readingsStore.get().has(line) && !inFlight.has(line));
  if (lines.length === 0) return;
  lines.forEach((line) => inFlight.add(line));
  try {
    const words = (await invoke<LyricWord[][] | null>('annotate_lyrics', { lines })) ?? null;
    dictionaryMissingStore.set(words === null);
    if (words === null) return;
    readingsStore.set((known) => {
      const kept = known.size + lines.length > MAX_CACHED_LINES ? wanted.filter((line) => known.has(line)) : known.keys();
      const next = new Map(Array.from(kept, (line) => [line, known.get(line)!]));
      lines.forEach((line, i) => next.set(line, words[i]));
      return next;
    });
  } catch (e: unknown) {
    // The lyrics are still shown, without readings.
    console.warn('Could not find how the lyrics are read:', errorMessage(e));
  } finally {
    lines.forEach((line) => inFlight.delete(line));
  }
}

/** Romaji of a line, or `null` if it holds a kanji whose reading is not known. */
export function romajiLine(text: string, words: LyricWord[] | undefined): string | null {
  if (!words) return hasKanji(text) ? null : toRomaji(text);
  const spoken = words.map((word) => word.spoken);
  return spoken.includes(null) ? null : toRomaji(spoken.join(' '));
}

/** The lines of untimed lyrics, as they are looked up and shown. */
export function plainLines(plain: string | null | undefined): string[] {
  return plain ? plain.split('\n').map((line) => line.trim()) : [];
}

export interface JapaneseLyrics {
  japanese: boolean;
  /** For the `lang` attribute: Han characters are drawn differently in Japanese and Chinese. */
  lang: string | undefined;
  readings: LyricReadings;
  /** Romaji by line, for lines that need one and can have one; empty in the other modes. */
  romaji: ReadonlyMap<string, string>;
  /** The song has kanji and the dictionary that reads them is not installed. */
  needsDictionary: boolean;
}

/** Readings and romaji of a song; shared by all lyrics views. */
export function useJapaneseLyrics(lyrics: LyricsDto | null, mode: RomajiMode): JapaneseLyrics {
  const readings = useSnapshot(readingsStore);
  const missing = useSnapshot(dictionaryMissingStore);
  const installed = useSnapshot(aiModelsStore)?.some((m) => m.id === LYRICS_DICTIONARY_ID && m.is_installed) ?? false;

  const lines = useMemo(() => {
    if (!lyrics || !isJapaneseLyrics(lyrics)) return null;
    const all = [...lyrics.lines.map((line) => line.text), ...plainLines(lyrics.plain_lyrics)];
    return [...new Set(all)].filter(hasJapaneseCharacters);
  }, [lyrics]);

  useEffect(() => {
    if (lines?.length && (!missing || installed)) void requestReadings(lines);
  }, [lines, missing, installed]);

  const romaji = useMemo(() => {
    const byLine = new Map<string, string>();
    if (mode !== 'dual' && mode !== 'romaji') return byLine;
    lines?.forEach((line) => {
      const text = romajiLine(line, readings.get(line));
      if (text !== null) byLine.set(line, text);
    });
    return byLine;
  }, [lines, readings, mode]);

  const needsDictionary = useMemo(
    () => missing && !installed && (lines?.some(hasKanji) ?? false),
    [missing, installed, lines],
  );
  const japanese = lines !== null;
  return { japanese, lang: lyrics?.language ?? (japanese ? 'ja' : undefined), readings, romaji, needsDictionary };
}

export function resetLyricReadingsForTests(): void {
  readingsStore.reset();
  dictionaryMissingStore.reset();
  inFlight.clear();
}
