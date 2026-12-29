import type { TrackArtist } from '../../../types/library';

export type ArtistSegment =
  | { text: string; artistName: string }
  | { text: string; artistName: null };

const WORD_CHAR = /[\p{L}\p{N}]/u;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWordBoundary(text: string, start: number, end: number): boolean {
  const before = start > 0 ? text[start - 1] : '';
  const after = end < text.length ? text[end] : '';
  return !WORD_CHAR.test(before) && !WORD_CHAR.test(after);
}

/**
 * Splits `displayArtist` into clickable segments for each credited artist whose name
 * appears in the displayed text, keeping separators (`, `, ` & `, ` feat. `, …) plain.
 * Returns a single unlinked segment when no credited name matches literally.
 */
export function buildArtistSegments(
  displayArtist: string,
  artists: readonly TrackArtist[],
): ArtistSegment[] {
  if (!displayArtist) return [];

  // Deduplicate and match longest names first so "Foo Bar" wins over "Foo".
  const candidates = [...new Set(artists.map((artist) => artist.name.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  if (candidates.length === 0) return [{ text: displayArtist, artistName: null }];

  const spans: { start: number; end: number; artistName: string }[] = [];

  for (const name of candidates) {
    const matcher = new RegExp(escapeRegExp(name), 'giu');
    for (const match of displayArtist.matchAll(matcher)) {
      const start = match.index;
      const end = start + match[0].length;
      const overlaps = spans.some((span) => start < span.end && end > span.start);
      // Avoid matching a short name inside another word (e.g. "A" in "Alan").
      if (!overlaps && isWordBoundary(displayArtist, start, end)) {
        spans.push({ start, end, artistName: name });
      }
    }
  }

  if (spans.length === 0) return [{ text: displayArtist, artistName: null }];

  spans.sort((a, b) => a.start - b.start);

  const segments: ArtistSegment[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      segments.push({ text: displayArtist.slice(cursor, span.start), artistName: null });
    }
    segments.push({ text: displayArtist.slice(span.start, span.end), artistName: span.artistName });
    cursor = span.end;
  }
  if (cursor < displayArtist.length) {
    segments.push({ text: displayArtist.slice(cursor), artistName: null });
  }
  return segments;
}

/** Name of the first primary credited artist, or the first credited artist if none is marked primary. */
export function primaryArtistName(artists: readonly TrackArtist[]): string | null {
  return artists.find((artist) => artist.role === 'primary')?.name ?? artists[0]?.name ?? null;
}
