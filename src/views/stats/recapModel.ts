/** Pure rules behind the Stats dashboard and the Recap story: deltas, rank movement, personas, headlines. */
import {
  Clock,
  Coffee,
  Disc,
  Gauge,
  Globe,
  Headphones,
  Heart,
  Moon,
  Repeat1,
  Shuffle,
  type Icon,
} from '../../components/ui/icons';
import type { Recap } from '../../types/recap';

/** Percent change from `previous` to `current`, rounded; `null` when there is nothing to compare with. */
export function deltaPercent(current: number, previous: number | null | undefined): number | null {
  if (!previous || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

export type RankMovement =
  | { kind: 'none' }
  | { kind: 'new' }
  | { kind: 'same' }
  | { kind: 'up'; by: number }
  | { kind: 'down'; by: number };

/**
 * How a list entry moved against the previous period. `rank` is 1-based; `comparable` says whether
 * the previous period has any history (without it nothing is "new", there is just no comparison).
 */
export function rankMovement(rank: number, prevRank: number | null, comparable: boolean): RankMovement {
  if (!comparable) return { kind: 'none' };
  if (prevRank === null) return { kind: 'new' };
  if (prevRank === rank) return { kind: 'same' };
  return prevRank > rank ? { kind: 'up', by: prevRank - rank } : { kind: 'down', by: rank - prevRank };
}

export type PersonaKey =
  | 'night_owl'
  | 'early_bird'
  | 'explorer'
  | 'loyalist'
  | 'on_repeat'
  | 'audiophile'
  | 'tempo_tinkerer'
  | 'album_purist'
  | 'shuffle_spirit'
  | 'marathoner';

export interface Persona {
  key: PersonaKey;
  icon: Icon;
  /** The number that justifies the persona: a share (`0..1`), a count or milliseconds (see `unit`). */
  value: number;
  unit: 'share' | 'count' | 'ms';
  /** `0..1`: where the value lies between the threshold and the point where it is unmistakable. */
  score: number;
}

/** Below this much listening the personas would be noise. */
const MIN_LISTENED_MS = 10 * 60_000;
const MIN_DISTINCT_TRACKS_FOR_EXPLORER = 10;
const MAX_PERSONAS = 2;
const HOUR_MS = 3_600_000;

const NIGHT_HOURS = [22, 23, 0, 1, 2, 3];
const MORNING_HOURS = [5, 6, 7, 8];

interface PersonaRule {
  key: PersonaKey;
  icon: Icon;
  /** A share unless it says otherwise. */
  unit?: Persona['unit'];
  threshold: number;
  /** The value that fits the persona completely; it puts shares, counts and times on one scale. */
  full: number;
  /** The measured value, or `undefined` when the data to judge it is missing. */
  measure: (recap: Recap) => number | undefined;
}

function hourShare(recap: Recap, hours: number[]): number {
  const sum = (times: number[]) => times.reduce((total, ms) => total + ms, 0);
  const { by_hour: byHour } = recap.rhythm;
  return sum(hours.map((hour) => byHour[hour])) / (sum(byHour) || 1);
}

/** The single hour of day with the most listening; the earliest wins a tie. */
export function busiestHour(byHour: readonly number[]): number | null {
  const max = Math.max(0, ...byHour);
  return max > 0 ? byHour.indexOf(max) : null;
}

/** In a history that has just begun every track is new, so it says nothing. */
function newTrackShare({ totals }: Recap): number | undefined {
  if (!totals.has_baseline || totals.distinct_tracks < MIN_DISTINCT_TRACKS_FOR_EXPLORER) return undefined;
  return totals.new_tracks / totals.distinct_tracks;
}

function retunedShare({ audiophile: { dsp } }: Recap): number | undefined {
  return dsp.tracked_ms > 0 ? Math.max(dsp.tempo_ms, dsp.pitch_ms) / dsp.tracked_ms : undefined;
}

/** Listed in priority order: it breaks ties between equally strong personas. */
const PERSONA_RULES: PersonaRule[] = [
  { key: 'audiophile', icon: Headphones, threshold: 0.5, full: 1, measure: (r) => r.audiophile.hires_share },
  { key: 'night_owl', icon: Moon, threshold: 0.35, full: 0.8, measure: (r) => hourShare(r, NIGHT_HOURS) },
  { key: 'early_bird', icon: Coffee, threshold: 0.35, full: 0.8, measure: (r) => hourShare(r, MORNING_HOURS) },
  { key: 'explorer', icon: Globe, threshold: 0.5, full: 1, measure: newTrackShare },
  { key: 'loyalist', icon: Heart, threshold: 0.25, full: 0.6, measure: (r) => r.tops.artists.at(0)?.share },
  { key: 'on_repeat', icon: Repeat1, unit: 'count', threshold: 5, full: 15, measure: (r) => r.habits.on_repeat?.plays },
  { key: 'tempo_tinkerer', icon: Gauge, threshold: 0.1, full: 0.5, measure: retunedShare },
  { key: 'album_purist', icon: Disc, threshold: 0.5, full: 0.9, measure: (r) => r.habits.album_share },
  { key: 'shuffle_spirit', icon: Shuffle, threshold: 0.6, full: 1, measure: (r) => r.habits.shuffle_share },
  {
    key: 'marathoner',
    icon: Clock,
    unit: 'ms',
    threshold: 3 * HOUR_MS,
    full: 8 * HOUR_MS,
    measure: (r) => r.habits.longest_session?.ms,
  },
];

/** The one or two personas that fit the recap best, strongest first. Empty when there is too little data. */
export function derivePersonas(recap: Recap): Persona[] {
  if (recap.totals.listened_ms < MIN_LISTENED_MS) return [];
  const candidates = PERSONA_RULES.flatMap(({ key, icon, unit = 'share', threshold, full, measure }): Persona[] => {
    const value = measure(recap);
    if (value === undefined || value < threshold) return [];
    return [{ key, icon, value, unit, score: Math.min(1, (value - threshold) / (full - threshold)) }];
  });
  // Array.prototype.sort is stable, so equal scores keep the rule order above.
  return candidates.sort((a, b) => b.score - a.score).slice(0, MAX_PERSONAS);
}
