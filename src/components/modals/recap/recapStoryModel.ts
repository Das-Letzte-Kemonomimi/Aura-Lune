/**
 * Pure rules of the Recap story: which slides exist and in what order, how long each one runs,
 * its colour scheme, which track the soundtrack plays behind it, titles, the album equivalent
 * and tap zones.
 */
import type { Translations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import { fmt } from '../../../utils/fmt';
import type { RangeSelection } from '../../../views/stats/rangeModel';
import { intlLocale } from '../../../views/stats/statsFormat';
import type { Language } from '../../../i18n';

export type SlideId =
  | 'intro'
  | 'minutes'
  | 'top_artists'
  | 'top_artist'
  | 'top_tracks'
  | 'top_track'
  | 'genre'
  | 'sound'
  | 'rhythm'
  | 'audio'
  | 'habits'
  | 'summary';

/** A recap with no listening at all has no story, only the empty state. */
export function hasListening(recap: Recap): boolean {
  return recap.totals.plays > 0 || recap.totals.listened_ms > 0;
}

/** The slides that have something to say, in story order. Slides without data are left out. */
export function buildSlides(recap: Recap): SlideId[] {
  if (!hasListening(recap)) return [];
  const { audiophile, sound, habits, rhythm, tops } = recap;
  const dspMs = audiophile.dsp.tempo_ms + audiophile.dsp.pitch_ms + audiophile.dsp.eq_ms + audiophile.dsp.stems_ms;
  const slides: Array<[SlideId, boolean]> = [
    ['intro', true],
    ['minutes', true],
    // A countdown needs someone to count down to: with a single entry only the reveal shows.
    ['top_artists', tops.artists.length > 1],
    ['top_artist', tops.artists.length > 0],
    ['top_tracks', tops.tracks.length > 1],
    ['top_track', tops.tracks.length > 0],
    ['genre', tops.genres.length > 0],
    ['sound', sound.median_bpm !== null || sound.decades.length > 0 || sound.keys.length > 0],
    ['rhythm', rhythm.peak_window !== null],
    ['audio', audiophile.hires_share > 0 || dspMs > 0],
    ['habits', habits.sessions > 0 || habits.longest_streak_days > 0 || (recap.totals.has_baseline && recap.totals.new_tracks > 0)],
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

/** The cover that fills the blurred background behind a slide; `null` when the slide has no subject. */
export function slideCover(id: SlideId, recap: Recap): string | null {
  const first = (items: Recap['tops']['tracks']) => items.find((item) => item.cover_path)?.cover_path ?? null;
  switch (id) {
    case 'top_artists':
    case 'top_artist':
      return first(recap.tops.artists) ?? first(recap.tops.albums);
    case 'top_tracks':
    case 'top_track':
      return first(recap.tops.tracks);
    default:
      return first(recap.tops.albums) ?? first(recap.tops.tracks) ?? first(recap.tops.artists);
  }
}

/** How long a slide runs before the story moves on; `null` waits for the listener (intro, the end). */
export function slideDurationMs(id: SlideId): number | null {
  switch (id) {
    case 'intro':
    case 'summary':
      return null;
    case 'top_artists':
    case 'top_tracks':
      return 9_000;
    case 'top_artist':
    case 'top_track':
    case 'rhythm':
      return 8_000;
    default:
      return 6_500;
  }
}

/** The colour schemes of the story; `stage/themes.ts` turns each into a gradient and blobs. */
export const SLIDE_THEMES = ['dusk', 'lagoon', 'ember', 'aurora', 'neon', 'sunrise'] as const;
export type SlideTheme = (typeof SLIDE_THEMES)[number];

const PREFERRED_THEME: Record<SlideId, SlideTheme> = {
  intro: 'dusk',
  minutes: 'lagoon',
  top_artists: 'ember',
  top_artist: 'aurora',
  top_tracks: 'neon',
  top_track: 'dusk',
  genre: 'sunrise',
  sound: 'lagoon',
  rhythm: 'aurora',
  audio: 'neon',
  habits: 'ember',
  summary: 'dusk',
};

/**
 * The colour scheme of every slide of a story. Each slide has its own, and when slides without data
 * drop out and two neighbours would match, the later one moves on to the next scheme.
 */
export function slideThemes(slides: SlideId[]): SlideTheme[] {
  const themes: SlideTheme[] = [];
  for (const id of slides) {
    let theme = PREFERRED_THEME[id];
    const previous = themes[themes.length - 1];
    if (theme === previous) theme = SLIDE_THEMES[(SLIDE_THEMES.indexOf(theme) + 1) % SLIDE_THEMES.length];
    themes.push(theme);
  }
  return themes;
}

/** Rank (0-based) in the top tracks that plays behind each slide; a short list falls back to its last entry. */
const SOUNDTRACK_RANK: Record<SlideId, number> = {
  intro: 1,
  minutes: 1,
  top_artists: 0,
  top_artist: 0,
  top_tracks: 0,
  top_track: 0,
  genre: 2,
  sound: 2,
  rhythm: 3,
  audio: 3,
  habits: 4,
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
  if (id === 'top_artists' || id === 'top_artist') {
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
