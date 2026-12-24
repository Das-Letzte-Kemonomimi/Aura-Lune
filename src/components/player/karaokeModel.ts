/**
 * Synced lyrics: which line is being sung, moving lines in time, and writing them back as LRC
 * without losing word timing. The timing inside a line is in `lyricsTiming.ts`.
 */
import type { LyricLineDto } from './lyricsStore';

/** Index of the line being sung at `lyricMs`, or -1 before the first one. */
export function activeLineIndex(lines: readonly LyricLineDto[], lyricMs: number): number {
  let found = -1;
  for (let i = 0; i < lines.length && lines[i].time_ms <= lyricMs; i++) found = i;
  return found;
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

/** Drops a line's `end_ms` when it is not strictly before the next line's start. */
export function cleanLineEnds(lines: readonly LyricLineDto[]): LyricLineDto[] {
  return lines.map((line, i) => {
    const next = lines[i + 1];
    if (line.end_ms == null || !next || line.end_ms < next.time_ms) return line;
    const cleaned = { ...line };
    delete cleaned.end_ms;
    return cleaned;
  });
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
