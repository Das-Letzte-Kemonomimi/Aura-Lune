/**
 * Harmonic mixing: how well two songs mix by key (Camelot wheel) and tempo.
 *
 * The wheel has 12 positions, each with a minor ('A') and a major ('B') key. Neighbours sound good
 * together; one semitone up is seven positions further.
 */

export const CHROMATIC_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** The spellings of the note at each wheel position, 1 to 12; the first one is shown. */
const WHEEL: Record<'A' | 'B', readonly (readonly [string, string?])[]> = {
  A: [['G#', 'Ab'], ['D#', 'Eb'], ['A#', 'Bb'], ['F'], ['C'], ['G'], ['D'], ['A'], ['E'], ['B'], ['F#', 'Gb'], ['C#', 'Db']],
  B: [['B'], ['F#', 'Gb'], ['C#', 'Db'], ['G#', 'Ab'], ['D#', 'Eb'], ['A#', 'Bb'], ['F'], ['C'], ['G'], ['D'], ['A'], ['E']],
};

export interface CamelotKey {
  number: number; // 1 - 12
  letter: 'A' | 'B';
  raw: string; // e.g. "8A"
  keyName: string; // e.g. "A min" or "C Maj"
}

function camelotKey(number: number, letter: 'A' | 'B', note: string = WHEEL[letter][number - 1][0]): CamelotKey {
  return { number, letter, raw: `${number}${letter}`, keyName: `${note} ${letter === 'A' ? 'min' : 'Maj'}` };
}

/** Parses a Camelot code ("8A", "11b") or standard notation ("Am", "A min", "C Maj", "F# m", "Bb moll"). */
export function parseCamelotKey(raw?: string | null): CamelotKey | null {
  const text = raw?.trim();
  if (!text) return null;

  const code = /^(\d{1,2})\s*([AB])$/i.exec(text);
  const number = Number(code?.[1]);
  if (number >= 1 && number <= 12) return camelotKey(number, code?.[2].toUpperCase() === 'A' ? 'A' : 'B');

  const root = /^([A-Ga-g])([#b]?)/.exec(text);
  if (!root) return null;
  const note = root[1].toUpperCase() + root[2];
  const letter = /min|moll/i.test(text) || (/m/i.test(text) && !/maj|dur/i.test(text)) ? 'A' : 'B';
  const index = WHEEL[letter].findIndex((spellings) => spellings.includes(note));
  return index < 0 ? null : camelotKey(index + 1, letter, note);
}

/** The key after a shift by `semitones`; what is left of a whole semitone goes to `centsOffset`. */
export function getTransposedKey(
  baseKey: string | null | undefined,
  semitones: number,
): { camelot: string; keyName: string; centsOffset: number } | null {
  const base = parseCamelotKey(baseKey);
  if (!base) return null;
  const whole = Math.round(semitones);
  const position = (((base.number - 1 + 7 * whole) % 12) + 12) % 12;
  const { raw, keyName } = camelotKey(position + 1, base.letter);
  return { camelot: raw, keyName, centsOffset: Math.round((semitones - whole) * 100) };
}

/** The shortest way around the wheel (0 - 6). */
export function getCamelotDistance(num1: number, num2: number): number {
  const diff = Math.abs(num1 - num2);
  return Math.min(diff, 12 - diff);
}

type KeyRelation = 'perfect' | 'relative' | 'adjacent' | 'diagonal' | 'energy_boost' | 'compatible' | 'dissonant';

export type HarmonicBadgeKey =
  | 'badgePerfect'
  | 'badgeRelative'
  | 'badgeStepUp'
  | 'badgeStepDown'
  | 'badgeDiagonal'
  | 'badgeSemitone'
  | 'badgeTwoSteps'
  | 'badgeContrast'
  | 'badgeDefault';

interface KeyMatch {
  score: number; // 0 - 100
  type: KeyRelation;
  badgeKey: HarmonicBadgeKey;
}

const BADGE_COLORS: Record<KeyRelation, string> = {
  perfect: '#10b981',
  relative: '#8b5cf6',
  adjacent: '#06b6d4',
  diagonal: '#3b82f6',
  energy_boost: '#f59e0b',
  compatible: '#60a5fa',
  dissonant: '#ef4444',
};

/** How well two keys go together. */
export function calculateKeyHarmonicScore(from: CamelotKey, to: CamelotKey): KeyMatch {
  const distance = getCamelotDistance(from.number, to.number);
  const sameMode = from.letter === to.letter;

  if (distance === 0) {
    return sameMode
      ? { score: 100, type: 'perfect', badgeKey: 'badgePerfect' }
      : { score: 95, type: 'relative', badgeKey: 'badgeRelative' };
  }
  if (distance === 1) {
    if (!sameMode) return { score: 85, type: 'diagonal', badgeKey: 'badgeDiagonal' };
    const isStepUp = (from.number % 12) + 1 === to.number;
    return { score: 90, type: 'adjacent', badgeKey: isStepUp ? 'badgeStepUp' : 'badgeStepDown' };
  }
  if (distance === 5) return { score: 80, type: 'energy_boost', badgeKey: 'badgeSemitone' };
  if (distance === 2 && sameMode) return { score: 65, type: 'compatible', badgeKey: 'badgeTwoSteps' };
  return { score: Math.max(10, 50 - distance * 8), type: 'dissonant', badgeKey: 'badgeContrast' };
}

/** Score at the start and at the end of each range of tempo difference; it falls evenly in between. */
const TEMPO_RANGES = [
  { upTo: 0.01, scores: [100, 100] },
  { upTo: 0.03, scores: [95, 85] },
  { upTo: 0.06, scores: [85, 65] }, // the usual limit of a DJ pitch fader
  { upTo: 0.1, scores: [65, 40] },
  { upTo: 0.15, scores: [40, 15] },
] as const;

function tempoScore(difference: number): number {
  let start = 0;
  for (const { upTo, scores } of TEMPO_RANGES) {
    if (difference <= upTo) return scores[0] - ((difference - start) / (upTo - start)) * (scores[0] - scores[1]);
    start = upTo;
  }
  return Math.max(0, 15 - (difference - start) * 50);
}

type BpmRelation = 'direct' | 'half' | 'double';

/** How well two tempos go together, also where one is twice the other. */
export function calculateBpmMatchScore(
  bpm1: number,
  bpm2: number,
): { score: number; diffPercent: number; relation: BpmRelation } {
  if (bpm1 <= 0 || bpm2 <= 0) return { score: 50, diffPercent: 0, relation: 'direct' };

  const options: { relation: BpmRelation; bpm: number }[] = [
    { relation: 'direct', bpm: bpm2 },
    { relation: 'half', bpm: bpm2 * 2 },
    { relation: 'double', bpm: bpm2 / 2 },
  ];
  const [best] = options
    .map(({ relation, bpm }) => ({ relation, difference: Math.abs(bpm1 - bpm) / bpm1 }))
    .sort((a, b) => a.difference - b.difference);
  return {
    score: Math.round(tempoScore(best.difference)),
    diffPercent: Math.round(best.difference * 1000) / 10,
    relation: best.relation,
  };
}

/** Length of `beats` beats at `bpm`, kept within 1 to 8 s; 3 s for an implausible tempo. */
export function calculateBeatMatchedCrossfadeMs(bpm: number, beats = 8): number {
  if (bpm <= 40 || bpm > 260) return 3000;
  return Math.min(8000, Math.max(1000, Math.round((60 / bpm) * beats * 1000)));
}

export interface HarmonicMatchResult {
  score: number; // 0 - 100
  keyScore: number; // 0 - 100
  bpmScore: number; // 0 - 100
  matchType: KeyRelation | 'half_double';
  /** Translation key (under `harmonicSuggester`) of the badge describing the key relation. */
  badgeKey: HarmonicBadgeKey;
  badgeColor: string;
  bpmDiffPercent: number;
  bpmRelation: BpmRelation;
}

const UNKNOWN_KEY_MATCH: KeyMatch = { score: 50, type: 'compatible', badgeKey: 'badgeDefault' };
const tempoOf = (bpm: number | null | undefined) => (bpm && bpm > 0 ? bpm : 128);

/** Compares two songs for mixing: the key counts for 60%, the tempo for 40%. */
export function evaluateHarmonicMatch(
  currentKeyText?: string | null,
  currentBpm?: number | null,
  candidateKeyText?: string | null,
  candidateBpm?: number | null,
): HarmonicMatchResult {
  const currentKey = parseCamelotKey(currentKeyText);
  const candidateKey = parseCamelotKey(candidateKeyText);
  const key = currentKey && candidateKey ? calculateKeyHarmonicScore(currentKey, candidateKey) : UNKNOWN_KEY_MATCH;
  const tempo = calculateBpmMatchScore(tempoOf(currentBpm), tempoOf(candidateBpm));
  const isHalfDouble = tempo.relation !== 'direct' && (key.type === 'perfect' || key.type === 'adjacent');

  return {
    score: Math.round(key.score * 0.6 + tempo.score * 0.4),
    keyScore: key.score,
    bpmScore: tempo.score,
    matchType: isHalfDouble ? 'half_double' : key.type,
    badgeKey: key.badgeKey,
    badgeColor: BADGE_COLORS[key.type],
    bpmDiffPercent: tempo.diffPercent,
    bpmRelation: tempo.relation,
  };
}

/** Labels needed to render a match badge (a slice of `loc.harmonicSuggester`). */
type HarmonicBadgeLabels = Record<HarmonicBadgeKey | 'badgeHalfTime' | 'badgeDoubleTime', string>;

/** Localized badge text, e.g. "Perfect key match (Half-time)". */
export function harmonicBadgeLabel(
  match: Pick<HarmonicMatchResult, 'badgeKey' | 'matchType' | 'bpmRelation'>,
  labels: HarmonicBadgeLabels,
): string {
  const base = labels[match.badgeKey];
  if (match.matchType !== 'half_double') return base;
  return `${base} (${match.bpmRelation === 'half' ? labels.badgeHalfTime : labels.badgeDoubleTime})`;
}
