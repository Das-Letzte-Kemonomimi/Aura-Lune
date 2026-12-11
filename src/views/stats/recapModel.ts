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
import type { Tone } from '../../components/ui';
import type { Recap } from '../../types/recap';

/** Percent change from `previous` to `current`, rounded; `null` when there is nothing to compare with. */
export function deltaPercent(current: number, previous: number | null | undefined): number | null {
  if (previous === null || previous === undefined || previous <= 0) return null;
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
  tone: Tone;
  icon: Icon;
  /** The number that justifies the persona: a share (`0..1`), a count or milliseconds (see `unit`). */
  value: number;
  unit: 'share' | 'count' | 'ms';
  /** How far past its threshold the persona is; used only to rank candidates. */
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
  tone: Tone;
  icon: Icon;
  unit: Persona['unit'];
  threshold: number;
  /** The measured value, or `null` when the data to judge it is missing. */
  measure: (recap: Recap) => number | null;
}

function hourShare(recap: Recap, hours: number[]): number {
  const total = recap.rhythm.by_hour.reduce((sum, ms) => sum + ms, 0);
  if (total <= 0) return 0;
  return hours.reduce((sum, hour) => sum + (recap.rhythm.by_hour[hour] ?? 0), 0) / total;
}

/** Listed in priority order: it breaks ties between equally strong personas. */
const PERSONA_RULES: PersonaRule[] = [
  { key: 'audiophile', tone: 'cyan', icon: Headphones, unit: 'share', threshold: 0.5, measure: (r) => r.audiophile.hires_share },
  {
    key: 'night_owl',
    tone: 'purple',
    icon: Moon,
    unit: 'share',
    threshold: 0.35,
    measure: (r) => hourShare(r, NIGHT_HOURS),
  },
  {
    key: 'early_bird',
    tone: 'amber',
    icon: Coffee,
    unit: 'share',
    threshold: 0.35,
    measure: (r) => hourShare(r, MORNING_HOURS),
  },
  {
    key: 'explorer',
    tone: 'green',
    icon: Globe,
    unit: 'share',
    threshold: 0.5,
    measure: (r) =>
      r.totals.distinct_tracks >= MIN_DISTINCT_TRACKS_FOR_EXPLORER ? r.totals.new_tracks / r.totals.distinct_tracks : null,
  },
  { key: 'loyalist', tone: 'pink', icon: Heart, unit: 'share', threshold: 0.25, measure: (r) => r.tops.artists[0]?.share ?? null },
  { key: 'on_repeat', tone: 'red', icon: Repeat1, unit: 'count', threshold: 5, measure: (r) => r.habits.on_repeat?.plays ?? null },
  {
    key: 'tempo_tinkerer',
    tone: 'cyan',
    icon: Gauge,
    unit: 'share',
    threshold: 0.1,
    measure: (r) =>
      r.totals.listened_ms > 0 ? Math.max(r.audiophile.dsp.tempo_ms, r.audiophile.dsp.pitch_ms) / r.totals.listened_ms : null,
  },
  {
    key: 'album_purist',
    tone: 'purple',
    icon: Disc,
    unit: 'share',
    threshold: 0.7,
    // Needs a mostly in-order listener, so the measure is the completion rate only while shuffle stays low.
    measure: (r) => (r.habits.shuffle_share <= 0.1 ? r.habits.completion_rate : null),
  },
  { key: 'shuffle_spirit', tone: 'pink', icon: Shuffle, unit: 'share', threshold: 0.6, measure: (r) => r.habits.shuffle_share },
  {
    key: 'marathoner',
    tone: 'amber',
    icon: Clock,
    unit: 'ms',
    threshold: 3 * HOUR_MS,
    measure: (r) => r.habits.longest_session?.ms ?? null,
  },
];

/** The one or two personas that fit the recap best, strongest first. Empty when there is too little data. */
export function derivePersonas(recap: Recap): Persona[] {
  if (recap.totals.listened_ms < MIN_LISTENED_MS) return [];
  const candidates: Persona[] = [];
  for (const rule of PERSONA_RULES) {
    const value = rule.measure(recap);
    if (value === null || !Number.isFinite(value) || value < rule.threshold) continue;
    candidates.push({
      key: rule.key,
      tone: rule.tone,
      icon: rule.icon,
      value,
      unit: rule.unit,
      score: value / rule.threshold,
    });
  }
  // Array.prototype.sort is stable, so equal scores keep the rule order above.
  return candidates.sort((a, b) => b.score - a.score).slice(0, MAX_PERSONAS);
}
