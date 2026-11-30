/** Pure rules of the Recap story: which slides exist, their titles, the album equivalent and tap zones. */
import type { Translations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import { fmt } from '../../../utils/fmt';
import type { RangeSelection } from '../../../views/stats/rangeModel';
import { intlLocale } from '../../../views/stats/statsFormat';
import type { Language } from '../../../i18n';

export type SlideId =
  | 'intro'
  | 'minutes'
  | 'top_artist'
  | 'top_track'
  | 'rhythm'
  | 'sound'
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
    ['top_artist', tops.artists.length > 0],
    ['top_track', tops.tracks.length > 0],
    ['rhythm', rhythm.peak_hour !== null],
    [
      'sound',
      sound.avg_bpm !== null || sound.decades.length > 0 || sound.keys.length > 0 || tops.genres.length > 0,
    ],
    ['audio', audiophile.hires_share > 0 || dspMs > 0],
    ['habits', habits.sessions > 0 || habits.longest_streak_days > 0 || recap.totals.new_tracks > 0],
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

/** Which part of the story a tap at `x` (of `width`) acts on: the left third goes back, the right third forward. */
export function tapZone(x: number, width: number): TapZone {
  if (width <= 0) return 'none';
  if (x < width / 3) return 'prev';
  if (x > (width * 2) / 3) return 'next';
  return 'none';
}

/** Clamps a slide index into `0..count-1`. */
export function clampIndex(index: number, count: number): number {
  return Math.max(0, Math.min(index, Math.max(0, count - 1)));
}

/** The cover that fills the blurred background behind a slide; `null` when the slide has no subject. */
export function slideCover(id: SlideId, recap: Recap): string | null {
  const first = (items: Recap['tops']['tracks']) => items.find((item) => item.cover_path)?.cover_path ?? null;
  switch (id) {
    case 'top_artist':
      return first(recap.tops.artists) ?? first(recap.tops.albums);
    case 'top_track':
      return first(recap.tops.tracks);
    default:
      return first(recap.tops.albums) ?? first(recap.tops.tracks) ?? first(recap.tops.artists);
  }
}
