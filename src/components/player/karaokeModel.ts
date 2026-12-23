/**
 * Timing of synced lyrics: which line and how much of each word has been sung, and writing the
 * lines back as LRC without losing word timing.
 */
import type { LyricLineDto } from './lyricsStore';

/** How long the last word of a line is filled when the file does not say where it ends. */
const OPEN_WORD_MS = 1_500;

/** Index of the line being sung at `lyricMs`, or -1 before the first one. */
export function activeLineIndex(lines: readonly LyricLineDto[], lyricMs: number): number {
  let found = -1;
  for (let i = 0; i < lines.length && lines[i].time_ms <= lyricMs; i++) found = i;
  return found;
}

/** How much (0..1) of word `index` has been sung at `lyricMs`. */
export function wordProgress(
  line: LyricLineDto,
  index: number,
  lyricMs: number,
  nextLineMs: number | null,
): number {
  const words = line.words ?? [];
  const word = words[index];
  if (!word || lyricMs <= word.time_ms) return 0;
  const end =
    word.end_ms ?? words[index + 1]?.time_ms ?? Math.min(nextLineMs ?? Infinity, word.time_ms + OPEN_WORD_MS);
  if (lyricMs >= end) return 1;
  return (lyricMs - word.time_ms) / (end - word.time_ms);
}

/** The line moved by `deltaMs`, its words with it. */
export function shiftLine(line: LyricLineDto, deltaMs: number): LyricLineDto {
  const shift = (ms: number) => Math.max(0, ms + deltaMs);
  return {
    ...line,
    time_ms: shift(line.time_ms),
    ...(line.end_ms != null && { end_ms: shift(line.end_ms) }),
    ...(line.words && {
      words: line.words.map((word) => ({
        ...word,
        time_ms: shift(word.time_ms),
        end_ms: word.end_ms == null ? word.end_ms : shift(word.end_ms),
      })),
    }),
  };
}

/** `mm:ss.xx`, the LRC time format. */
export function formatLrcTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  const centis = Math.floor((ms % 1000) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

/**
 * A lyrics line as LRC; word-timed lines keep their `<mm:ss.xx>` tags. A translation follows as a
 * second line with the same time, and the end of the singing as an empty line.
 */
export function toLrcLine(line: LyricLineDto): string {
  const time = `[${formatLrcTime(line.time_ms)}]`;
  const translations = (line.translation ?? '').split('\n').filter(Boolean).map((text) => `${time} ${text}`);
  const end = line.end_ms == null ? [] : [`[${formatLrcTime(line.end_ms)}]`];
  return [`${time} ${lrcText(line)}`, ...translations, ...end].join('\n');
}

function lrcText(line: LyricLineDto): string {
  const words = line.words ?? [];
  if (words.length === 0) return line.text;
  return words
    .map((word, i) => {
      const next = words[i + 1];
      // An end tag is only needed where the word stops before the next one starts.
      const ends = word.end_ms != null && (!next || word.end_ms < next.time_ms);
      return `<${formatLrcTime(word.time_ms)}>${word.text}${ends ? `<${formatLrcTime(word.end_ms!)}>` : ''}`;
    })
    .join('');
}
