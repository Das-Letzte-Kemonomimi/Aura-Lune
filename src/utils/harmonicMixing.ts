/**
 * Harmonic mixing module (Camelot Wheel & BPM matching) for Auralune.
 * 
 * Camelot wheel rules (Mixed In Key):
 * - 12 positions (1 - 12), each with two modes: 'A' (minor) and 'B' (major).
 * - Perfect mix: the same code (e.g. 8A -> 8A, 100%).
 * - Mood change (relative major/minor): the same number, the opposite letter (e.g. 8A <-> 8B, 95%).
 * - Energy change (adjacent steps): ±1 on the Camelot wheel (e.g. 8A -> 7A or 9A, 90%).
 * - Diagonal: ±1 and the opposite letter (e.g. 8A -> 7B or 9B, 85%).
 * - Energy Boost (+1 semitone): +7 hours on the Camelot wheel (e.g. 8A -> 3A, 80%).
 * 
 * Tempo (BPM) compatibility:
 * - Direct match: difference <= 3% (100%), <= 6% (85%), <= 10% (60%), <= 15% (30%).
 * - Half-time / double-time match: e.g. 70 BPM to 140 BPM, or 175 BPM (DnB) to 87.5 BPM (halftime).
 */

export interface CamelotKey {
  number: number; // 1 - 12
  letter: 'A' | 'B';
  raw: string; // e.g. "8A"
  keyName: string; // e.g. "A min" or "C Maj"
}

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

export interface HarmonicMatchResult {
  score: number; // 0 - 100
  keyScore: number; // 0 - 100
  bpmScore: number; // 0 - 100
  matchType:
    | 'perfect' // The same key (100%)
    | 'relative' // Relative minor <-> major (95%)
    | 'adjacent' // Energy step ±1 (90%)
    | 'diagonal' // Diagonal step ±1 (85%)
    | 'energy_boost' // Energy boost +1 semitone / +7 (80%)
    | 'half_double' // Half/double BPM match
    | 'compatible' // Acceptable mix
    | 'dissonant'; // Risk of dissonance
  /** Translation key (under `harmonicSuggester`) of the badge describing the key relation. */
  badgeKey: HarmonicBadgeKey;
  badgeColor: string;
  bpmDiffPercent: number;
  bpmRelation: 'direct' | 'half' | 'double';
  suggestedCrossfadeMs: number;
}

// Musical key to Camelot code mapping
export const CHROMATIC_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const CAMELOT_KEY_MAP: Record<string, CamelotKey> = {
  // Minor (A)
  'G#m': { number: 1, letter: 'A', raw: '1A', keyName: 'G# min' },
  'Abm': { number: 1, letter: 'A', raw: '1A', keyName: 'Ab min' },
  'D#m': { number: 2, letter: 'A', raw: '2A', keyName: 'D# min' },
  'Ebm': { number: 2, letter: 'A', raw: '2A', keyName: 'Eb min' },
  'A#m': { number: 3, letter: 'A', raw: '3A', keyName: 'A# min' },
  'Bbm': { number: 3, letter: 'A', raw: '3A', keyName: 'Bb min' },
  'Fm': { number: 4, letter: 'A', raw: '4A', keyName: 'F min' },
  'Cm': { number: 5, letter: 'A', raw: '5A', keyName: 'C min' },
  'Gm': { number: 6, letter: 'A', raw: '6A', keyName: 'G min' },
  'Dm': { number: 7, letter: 'A', raw: '7A', keyName: 'D min' },
  'Am': { number: 8, letter: 'A', raw: '8A', keyName: 'A min' },
  'Em': { number: 9, letter: 'A', raw: '9A', keyName: 'E min' },
  'Bm': { number: 10, letter: 'A', raw: '10A', keyName: 'B min' },
  'F#m': { number: 11, letter: 'A', raw: '11A', keyName: 'F# min' },
  'Gbm': { number: 11, letter: 'A', raw: '11A', keyName: 'Gb min' },
  'C#m': { number: 12, letter: 'A', raw: '12A', keyName: 'C# min' },
  'Dbm': { number: 12, letter: 'A', raw: '12A', keyName: 'Db min' },

  // Major (B)
  'B': { number: 1, letter: 'B', raw: '1B', keyName: 'B Maj' },
  'F#': { number: 2, letter: 'B', raw: '2B', keyName: 'F# Maj' },
  'Gb': { number: 2, letter: 'B', raw: '2B', keyName: 'Gb Maj' },
  'C#': { number: 3, letter: 'B', raw: '3B', keyName: 'C# Maj' },
  'Db': { number: 3, letter: 'B', raw: '3B', keyName: 'Db Maj' },
  'G#': { number: 4, letter: 'B', raw: '4B', keyName: 'G# Maj' },
  'Ab': { number: 4, letter: 'B', raw: '4B', keyName: 'Ab Maj' },
  'D#': { number: 5, letter: 'B', raw: '5B', keyName: 'D# Maj' },
  'Eb': { number: 5, letter: 'B', raw: '5B', keyName: 'Eb Maj' },
  'A#': { number: 6, letter: 'B', raw: '6B', keyName: 'A# Maj' },
  'Bb': { number: 6, letter: 'B', raw: '6B', keyName: 'Bb Maj' },
  'F': { number: 7, letter: 'B', raw: '7B', keyName: 'F Maj' },
  'C': { number: 8, letter: 'B', raw: '8B', keyName: 'C Maj' },
  'G': { number: 9, letter: 'B', raw: '9B', keyName: 'G Maj' },
  'D': { number: 10, letter: 'B', raw: '10B', keyName: 'D Maj' },
  'A': { number: 11, letter: 'B', raw: '11B', keyName: 'A Maj' },
  'E': { number: 12, letter: 'B', raw: '12B', keyName: 'E Maj' },
};

/**
 * Parses a Camelot code (e.g. "8A", "11B") or standard notation (e.g. "Am", "A m", "A min", "C Maj", "F# m")
 */
export function parseCamelotKey(raw?: string | null): CamelotKey | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // 1. Check for a Camelot code (e.g. 8A, 12B, 11a, 4b)
  const camelotMatch = s.match(/^(\d{1,2})\s*([ABab])$/);
  if (camelotMatch) {
    const num = parseInt(camelotMatch[1], 10);
    const letter = camelotMatch[2].toUpperCase() as 'A' | 'B';
    if (num >= 1 && num <= 12) {
      for (const val of Object.values(CAMELOT_KEY_MAP)) {
        if (val.number === num && val.letter === letter) {
          return { number: num, letter, raw: `${num}${letter}`, keyName: val.keyName };
        }
      }
      return { number: num, letter, raw: `${num}${letter}`, keyName: `${num}${letter}` };
    }
  }

  // 2. Normalise standard notation (e.g. "A min", "A m", "Am", "C Maj", "F# m", "F# minor", "Bb moll")
  const upper = s.toUpperCase();
  const isMinor =
    upper.includes('MIN') ||
    upper.includes('MOLL') ||
    (upper.includes('M') && !upper.includes('MAJ') && !upper.includes('DUR'));

  // Extract the root note (e.g. "C", "C#", "Db", "F#", "Bb", etc.)
  const noteMatch = s.match(/^([A-Ga-g][#b]?)/);
  if (!noteMatch) return null;

  // Normalise the note case: first letter upper case, the second (sharp or flat) lower case/#
  let rootNote = noteMatch[1].charAt(0).toUpperCase();
  if (noteMatch[1].length > 1) {
    rootNote += noteMatch[1].charAt(1) === 'b' || noteMatch[1].charAt(1) === 'B' ? 'b' : '#';
  }

  const lookupKey = isMinor ? `${rootNote}m` : rootNote;
  if (CAMELOT_KEY_MAP[lookupKey]) {
    return CAMELOT_KEY_MAP[lookupKey];
  }

  // Fallback: direct lookup without spaces
  const noSpaces = s.replace(/\s+/g, '');
  if (CAMELOT_KEY_MAP[noSpaces]) {
    return CAMELOT_KEY_MAP[noSpaces];
  }

  return null;
}

/**
 * Computes the key after transposing by the given number of semitones (fractional ones included).
 */
export function getTransposedKey(
  baseKeyStr?: string | null,
  semitonesDelta: number = 0
): { camelot: string; keyName: string; centsOffset: number } | null {
  const base = parseCamelotKey(baseKeyStr);
  if (!base) return null;

  const roundedSt = Math.round(semitonesDelta);
  const centsOffset = Math.round((semitonesDelta - roundedSt) * 100);

  const match = base.keyName.match(/^([A-Ga-g][#b]?)/);
  if (!match) return null;

  let root = match[1].charAt(0).toUpperCase();
  if (match[1].length > 1) {
    root += match[1].charAt(1) === 'b' || match[1].charAt(1) === 'B' ? 'b' : '#';
  }

  const FLAT_TO_SHARP: Record<string, string> = {
    'Db': 'C#',
    'Eb': 'D#',
    'Gb': 'F#',
    'Ab': 'G#',
    'Bb': 'A#',
  };
  const normalizedRoot = FLAT_TO_SHARP[root] || root;
  const rootIndex = (CHROMATIC_NOTES as readonly string[]).indexOf(normalizedRoot);
  if (rootIndex === -1) return null;

  const isMinor = base.letter === 'A';
  const newRootIndex = ((rootIndex + roundedSt) % 12 + 12) % 12;
  const newRoot = CHROMATIC_NOTES[newRootIndex];

  const lookupKey = isMinor ? `${newRoot}m` : newRoot;
  const mapped = CAMELOT_KEY_MAP[lookupKey];

  return {
    camelot: mapped ? mapped.raw : base.raw,
    keyName: mapped ? mapped.keyName : `${newRoot} ${isMinor ? 'min' : 'Maj'}`,
    centsOffset,
  };
}

/**
 * Computes the shortest distance on the 12-hour Camelot clock wheel (0 - 6)
 */
export function getCamelotDistance(num1: number, num2: number): number {
  const diff = Math.abs(num1 - num2);
  return Math.min(diff, 12 - diff);
}

/**
 * Computes the harmonic key match on the Camelot wheel (0 - 100%)
 */
export function calculateKeyHarmonicScore(
  k1: CamelotKey,
  k2: CamelotKey
): { score: number; type: HarmonicMatchResult['matchType']; badgeKey: HarmonicBadgeKey } {
  // The same key (e.g. 8A -> 8A)
  if (k1.number === k2.number && k1.letter === k2.letter) {
    return { score: 100, type: 'perfect', badgeKey: 'badgePerfect' };
  }

  // Relative minor <-> major (e.g. 8A <-> 8B)
  if (k1.number === k2.number && k1.letter !== k2.letter) {
    return { score: 95, type: 'relative', badgeKey: 'badgeRelative' };
  }

  const dist = getCamelotDistance(k1.number, k2.number);

  // Energy step ±1 on the Camelot wheel (e.g. 8A -> 7A or 9A)
  if (dist === 1 && k1.letter === k2.letter) {
    const isStepUp = (k1.number % 12) + 1 === k2.number || (k1.number === 12 && k2.number === 1);
    return {
      score: 90,
      type: 'adjacent',
      badgeKey: isStepUp ? 'badgeStepUp' : 'badgeStepDown',
    };
  }

  // Diagonal: ±1 and a letter change (e.g. 8A -> 7B or 9B)
  if (dist === 1 && k1.letter !== k2.letter) {
    return { score: 85, type: 'diagonal', badgeKey: 'badgeDiagonal' };
  }

  // Energy boost +1 semitone (+7 hours on the Camelot wheel, e.g. 8A -> 3A)
  if (dist === 5 || dist === 7) {
    return { score: 80, type: 'energy_boost', badgeKey: 'badgeSemitone' };
  }

  if (dist === 2 && k1.letter === k2.letter) {
    return { score: 65, type: 'compatible', badgeKey: 'badgeTwoSteps' };
  }

  return { score: Math.max(10, 50 - dist * 8), type: 'dissonant', badgeKey: 'badgeContrast' };
}

/**
 * Computes tempo (BPM) compatibility with a ±6% tolerance and half-time / double-time relations
 */
export function calculateBpmMatchScore(
  bpm1: number,
  bpm2: number
): { score: number; diffPercent: number; relation: 'direct' | 'half' | 'double' } {
  if (bpm1 <= 0 || bpm2 <= 0) {
    return { score: 50, diffPercent: 0, relation: 'direct' };
  }

  const directDiff = Math.abs(bpm1 - bpm2) / bpm1;
  const halfDiff = Math.abs(bpm1 - bpm2 * 2) / bpm1;
  const doubleDiff = Math.abs(bpm1 - bpm2 / 2) / bpm1;

  let bestDiff = directDiff;
  let relation: 'direct' | 'half' | 'double' = 'direct';

  if (halfDiff < bestDiff) {
    bestDiff = halfDiff;
    relation = 'half';
  }
  if (doubleDiff < bestDiff) {
    bestDiff = doubleDiff;
    relation = 'double';
  }

  const diffPercent = Math.round(bestDiff * 1000) / 10; // e.g. 2.4%

  // Scoring:
  // <= 1% = 100
  // <= 3% = 95
  // <= 6% = 85 (the standard DJ pitch fader limit without distortion)
  // <= 10% = 65
  // <= 15% = 40
  // > 15% = 15
  let score: number;
  if (bestDiff <= 0.01) {
    score = 100;
  } else if (bestDiff <= 0.03) {
    score = 95 - ((bestDiff - 0.01) / 0.02) * 10;
  } else if (bestDiff <= 0.06) {
    score = 85 - ((bestDiff - 0.03) / 0.03) * 20;
  } else if (bestDiff <= 0.1) {
    score = 65 - ((bestDiff - 0.06) / 0.04) * 25;
  } else if (bestDiff <= 0.15) {
    score = 40 - ((bestDiff - 0.1) / 0.05) * 25;
  } else {
    score = Math.max(0, 15 - (bestDiff - 0.15) * 50);
  }

  return { score: Math.round(score), diffPercent, relation };
}

/**
 * Computes a crossfade time in milliseconds synced to the track tempo (in bars/beats)
 */
export function calculateBeatMatchedCrossfadeMs(
  bpm: number,
  beats: number = 8 // default 8 beats = 2 bars in 4/4
): number {
  if (bpm <= 40 || bpm > 260) {
    return 3000;
  }
  const beatDurationSec = 60 / bpm;
  const targetMs = Math.round(beatDurationSec * beats * 1000);
  // Clamp to a safe range [1000ms, 8000ms]
  return Math.min(8000, Math.max(1000, targetMs));
}

/**
 * Main function comparing two tracks for harmonic mixing
 */
export function evaluateHarmonicMatch(
  currentKeyStr?: string | null,
  currentBpm?: number | null,
  candidateKeyStr?: string | null,
  candidateBpm?: number | null
): HarmonicMatchResult {
  const currentKey = parseCamelotKey(currentKeyStr);
  const candidateKey = parseCamelotKey(candidateKeyStr);

  const cBpm = currentBpm && currentBpm > 0 ? currentBpm : 128;
  const candBpm = candidateBpm && candidateBpm > 0 ? candidateBpm : 128;

  let keyScore = 50;
  let matchType: HarmonicMatchResult['matchType'] = 'compatible';
  let badgeKey: HarmonicBadgeKey = 'badgeDefault';
  let badgeColor = '#60a5fa'; // Blue

  if (currentKey && candidateKey) {
    const keyEval = calculateKeyHarmonicScore(currentKey, candidateKey);
    keyScore = keyEval.score;
    matchType = keyEval.type;
    badgeKey = keyEval.badgeKey;

    if (matchType === 'perfect') {
      badgeColor = '#10b981'; // Emerald green
    } else if (matchType === 'relative') {
      badgeColor = '#8b5cf6'; // Purple
    } else if (matchType === 'adjacent') {
      badgeColor = '#06b6d4'; // Cyan
    } else if (matchType === 'diagonal') {
      badgeColor = '#3b82f6'; // Blue
    } else if (matchType === 'energy_boost') {
      badgeColor = '#f59e0b'; // Amber
    } else if (matchType === 'dissonant') {
      badgeColor = '#ef4444'; // Red
    }
  }

  const bpmEval = calculateBpmMatchScore(cBpm, candBpm);
  let bpmScore = bpmEval.score;

  if (bpmEval.relation !== 'direct') {
    if (matchType === 'perfect' || matchType === 'adjacent') {
      matchType = 'half_double';
    }
  }

  // Weighted final score: 60% key, 40% tempo
  const finalScore = Math.round(keyScore * 0.6 + bpmScore * 0.4);
  const suggestedCrossfadeMs = calculateBeatMatchedCrossfadeMs(cBpm, 8);

  return {
    score: finalScore,
    keyScore,
    bpmScore,
    matchType,
    badgeKey,
    badgeColor,
    bpmDiffPercent: bpmEval.diffPercent,
    bpmRelation: bpmEval.relation,
    suggestedCrossfadeMs,
  };
}

/** Labels needed to render a match badge (a slice of `loc.harmonicSuggester`). */
export type HarmonicBadgeLabels = Record<HarmonicBadgeKey, string> & {
  badgeHalfTime: string;
  badgeDoubleTime: string;
};

/** Localized badge text, e.g. "Perfect key match (Half-time)". */
export function harmonicBadgeLabel(
  match: Pick<HarmonicMatchResult, 'badgeKey' | 'matchType' | 'bpmRelation'>,
  labels: HarmonicBadgeLabels,
): string {
  const base = labels[match.badgeKey];
  if (match.matchType !== 'half_double') return base;
  return `${base} (${match.bpmRelation === 'half' ? labels.badgeHalfTime : labels.badgeDoubleTime})`;
}
