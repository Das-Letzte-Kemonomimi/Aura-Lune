/**
 * Pure rules of the Recap story: which slides exist and in what order, how long each one runs,
 * its covers, which track the soundtrack plays behind it, titles, the album equivalent
 * and tap zones.
 */
import type { Translations } from '../../../i18n';
import type { Recap, TopItem } from '../../../types/recap';
import { fmt } from '../../../utils/fmt';
import type { RangeSelection } from '../../../views/stats/rangeModel';
import { intlLocale } from '../../../views/stats/statsFormat';
import type { Language } from '../../../i18n';

export type SlideId =
  | 'intro'
  | 'minutes'
  | 'top_artist'
  | 'more_artists'
  | 'top_track'
  | 'more_tracks'
  | 'genre'
  | 'rhythm'
  | 'summary';

/** A recap with no listening at all has no story, only the empty state. */
export function hasListening(recap: Recap): boolean {
  return recap.totals.plays > 0 || recap.totals.listened_ms > 0;
}

/** The slides that have something to say, in story order. Slides without data are left out. */
export function buildSlides(recap: Recap): SlideId[] {
  if (!hasListening(recap)) return [];
  const { rhythm, tops } = recap;
  const slides: Array<[SlideId, boolean]> = [
    ['intro', true],
    ['minutes', true],
    ['top_artist', tops.artists.length > 0],
    ['more_artists', tops.artists.length > 1],
    ['top_track', tops.tracks.length > 0],
    ['more_tracks', tops.tracks.length > 1],
    ['genre', tops.genres.length > 0 || topDecade(recap) !== null],
    ['rhythm', rhythm.peak_window !== null],
    ['summary', true],
  ];
  return slides.filter(([, present]) => present).map(([id]) => id);
}

/** "Your March 2024", "Your 2024", "Last 30 days" or "All Time". */
export function rangeTitle(selection: RangeSelection, loc: Translations, language: Language): string {
  switch (selection.preset) {
    case 'last_7_days':
      return loc.recapModal.period7d;
    case 'last_30_days':
      return loc.recapModal.period30d;
    case 'last_90_days':
      return loc.recapModal.period90d;
    case 'all_time':
      return loc.recapModal.periodAll;
    case 'year':
      return fmt(loc.recapModal.yourPeriod, String(selection.year));
    case 'month': {
      const month = new Intl.DateTimeFormat(intlLocale(language), {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(selection.year, selection.month - 1, 1)));
      return fmt(loc.recapModal.yourPeriod, month);
    }
  }
}

/** Tracks on a typical album, for the "about N full albums" line. */
const TRACKS_PER_ALBUM = 10;
/** Used when no average track length is known. */
const FALLBACK_TRACK_MS = 210_000;

/** How many whole albums the listening time adds up to; 0 when it is less than one. */
export function albumEquivalent(listenedMs: number, avgTrackMs: number): number {
  const track = avgTrackMs > 0 ? avgTrackMs : FALLBACK_TRACK_MS;
  return Math.floor(listenedMs / (track * TRACKS_PER_ALBUM));
}

export type TapZone = 'prev' | 'next' | 'none';

/** Which way a tap at `x` (of `width`) turns the story: the left third goes back, the rest forward (as in Wrapped). */
export function tapZone(x: number, width: number): TapZone {
  if (width <= 0) return 'none';
  return x < width / 3 ? 'prev' : 'next';
}

/** Clamps a slide index into `0..count-1`. */
export function clampIndex(index: number, count: number): number {
  return Math.max(0, Math.min(index, Math.max(0, count - 1)));
}

/** The distinct covers of a list, in order. */
function coversOf(items: readonly TopItem[]): string[] {
  return [...new Set(items.flatMap((item) => item.cover_path ?? []))];
}

/** Covers of the #1 artist's own music, most played first; never another artist's. */
export function artistCovers({ tops }: Recap): string[] {
  const top = tops.artists[0];
  if (!top) return [];
  const own = (item: TopItem) => item.subtitle === top.name;
  return coversOf([top, ...tops.albums.filter(own), ...tops.tracks.filter(own)]);
}

/** Covers of everything the story is about, for its first page. */
export function storyCovers({ tops }: Recap): string[] {
  return coversOf([...tops.albums, ...tops.tracks, ...tops.artists]);
}

/** The decade with the most plays; the older one wins a tie. */
export function topDecade({ sound }: Recap): number | null {
  const [top] = [...sound.decades].sort((a, b) => b.plays - a.plays || a.decade - b.decade);
  return top?.decade ?? null;
}

export type HeadlineSize = 'huge' | 'large' | 'medium';

/** The largest type in which a name still fits its column, judged by its length and its longest word. */
export function headlineSize(text: string): HeadlineSize {
  const longestWord = Math.max(0, ...text.split(/\s+/).map((word) => word.length));
  if (longestWord <= 8 && text.length <= 18) return 'huge';
  if (longestWord <= 14 && text.length <= 40) return 'large';
  return 'medium';
}

/** How long a slide runs before the story moves on; `null` waits for the listener (intro, the end). */
export function slideDurationMs(id: SlideId): number | null {
  switch (id) {
    case 'intro':
    case 'summary':
      return null;
    case 'minutes':
      return 6_500;
    default:
      return 8_000;
  }
}

/** Rank (0-based) in the top tracks that plays behind each slide; a short list falls back to its last entry. */
const SOUNDTRACK_RANK: Record<SlideId, number> = {
  intro: 1,
  minutes: 1,
  top_artist: 0,
  more_artists: 0,
  top_track: 0,
  more_tracks: 0,
  genre: 2,
  rhythm: 3,
  summary: 0,
};

/**
 * The library track the optional soundtrack plays behind a slide, or `null` when no top track
 * can be played. The artist slides play that artist's best track; neighbouring slides share a track,
 * so the music changes a few times per story instead of on every tap.
 */
export function soundtrackFor(id: SlideId, recap: Recap): number | null {
  const playable = recap.tops.tracks.filter((track): track is typeof track & { id: number } => track.id !== null);
  if (playable.length === 0) return null;
  if (id === 'top_artist' || id === 'more_artists') {
    const artist = recap.tops.artists[0]?.name;
    const byArtist = artist ? playable.find((track) => track.subtitle === artist) : undefined;
    if (byArtist) return byArtist.id;
  }
  return playable[Math.min(SOUNDTRACK_RANK[id], playable.length - 1)].id;
}

/** Where the soundtrack starts in a track (seconds): about a third in, near the chorus, never in the last 20 s. */
export function soundtrackStartSec(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.max(0, Math.min(durationSec * 0.3, durationSec - 20));
}
