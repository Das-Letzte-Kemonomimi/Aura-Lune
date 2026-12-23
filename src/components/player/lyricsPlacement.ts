/**
 * Times for lyrics that have none. Lines share the singing time by their length; with separated
 * vocals they are also laid only where someone sings, starting where a phrase starts.
 */
import type { LyricReadings } from './lyricReadings';
import type { LyricLineDto } from './lyricsStore';
import { textWeight } from './lyricsTiming';

export interface VocalStretch {
  start_ms: number;
  end_ms: number;
}

/** Answer of `get_singing_times`. */
export interface SingingTimes {
  /** Whether the stretches come from separated vocals, or are only the audible part of the song. */
  from_vocals: boolean;
  stretches: VocalStretch[];
}

export interface UntimedLine {
  text: string;
  translation?: string | null;
  /** The line starts a verse or chorus. */
  startsStanza: boolean;
}

/** Length of the pause between stanzas, in syllables, when the singing itself cannot be heard. */
const STANZA_PAUSE_WEIGHT = 6;
/** Intro and outro assumed around the singing: a share of the song, up to a limit. */
const MARGIN_SHARE = 0.06;
const MAX_INTRO_MS = 10_000;
const MAX_OUTRO_MS = 12_000;

/** Distance between the moments where a line may start, and the most moments considered. */
const STEP_MS = 250;
const MAX_STARTS = 1_000;
/** A pause this long marks a new phrase clearly enough to start a stanza. */
const STANZA_GAP_MS = 1_000;

// Costs of a placement. A line twice as long as expected costs about 1.
const MID_PHRASE_START_COST = 0.15;
const STANZA_WITHOUT_PAUSE_COST = 0.4;
const PAUSE_INSIDE_LINE_COST = 0.5;

/** Plain lyrics as lines. Section labels such as `[Chorus]` are not sung. */
export function parsePlainLyrics(plain: string): UntimedLine[] {
  const lines: UntimedLine[] = [];
  let startsStanza = true;
  for (const raw of plain.split('\n')) {
    const text = raw.trim();
    if (!text || /^\[[^\]]*\]$/.test(text)) {
      startsStanza = true;
      continue;
    }
    lines.push({ text, startsStanza });
    startsStanza = false;
  }
  return lines;
}

/** Gives every line a time, in order. */
export function placeLines(
  lines: readonly UntimedLine[],
  singing: SingingTimes | null,
  durationMs: number,
  japanese: boolean,
  readings?: LyricReadings,
): LyricLineDto[] {
  if (lines.length === 0) return [];
  const weights = lines.map((line) => Math.max(1, textWeight(line.text, japanese, readings?.get(line.text))));
  const wholeSong = { start_ms: 0, end_ms: durationMs };
  if (singing?.from_vocals) {
    return placeOnVocals(lines, weights, singing.stretches) ?? placeEvenly(lines, weights, wholeSong);
  }
  return placeEvenly(lines, weights, singing?.stretches[0] ?? wholeSong);
}

function timedLine(line: UntimedLine, startMs: number, endMs: number | null): LyricLineDto {
  return {
    time_ms: Math.round(startMs),
    text: line.text,
    ...(endMs !== null && { end_ms: Math.round(endMs) }),
    ...(line.translation && { translation: line.translation }),
  };
}

function placeEvenly(lines: readonly UntimedLine[], weights: number[], audible: VocalStretch): LyricLineDto[] {
  const length = audible.end_ms - audible.start_ms;
  const start = audible.start_ms + Math.min(MAX_INTRO_MS, length * MARGIN_SHARE);
  const end = audible.end_ms - Math.min(MAX_OUTRO_MS, length * MARGIN_SHARE);
  const pauseBefore = lines.map((line, i) => (i > 0 && line.startsStanza ? STANZA_PAUSE_WEIGHT : 0));
  const total = [...weights, ...pauseBefore].reduce((sum, weight) => sum + weight, 0);
  const msPerWeight = (end - start) / total;

  let at = start;
  return lines.map((line, i) => {
    at += pauseBefore[i] * msPerWeight;
    const from = at;
    at += weights[i] * msPerWeight;
    const endsBeforePause = i === lines.length - 1 || pauseBefore[i + 1] > 0;
    return timedLine(line, from, endsBeforePause ? at : null);
  });
}

/** A moment where a line may start. */
interface Start {
  ms: number;
  /** Singing time before it, pauses left out. */
  sungMs: number;
  /** Length of the pause right before it, 0 inside a phrase. */
  gapMs: number;
  /** Cost of all pauses up to and including the one before it. */
  pausesCost: number;
}

function possibleStarts(stretches: readonly VocalStretch[], totalMs: number): Start[] {
  const step = Math.max(STEP_MS, totalMs / MAX_STARTS);
  const starts: Start[] = [];
  let sungBefore = 0;
  let pausesCost = 0;
  stretches.forEach((stretch, s) => {
    const length = stretch.end_ms - stretch.start_ms;
    const gapMs = s === 0 ? Infinity : stretch.start_ms - stretches[s - 1].end_ms;
    if (s > 0) pausesCost += PAUSE_INSIDE_LINE_COST * Math.min(1, gapMs / (2 * STANZA_GAP_MS));
    for (let offset = 0; offset < length; offset += step) {
      starts.push({
        ms: stretch.start_ms + offset,
        sungMs: sungBefore + offset,
        gapMs: offset === 0 ? gapMs : 0,
        pausesCost,
      });
    }
    sungBefore += length;
  });
  return starts;
}

/**
 * The cheapest way to start the lines in order: each about as long as its text, at the start of a
 * phrase, without a pause inside. `null` when there is not enough singing for them.
 */
function placeOnVocals(
  lines: readonly UntimedLine[],
  weights: number[],
  stretches: readonly VocalStretch[],
): LyricLineDto[] | null {
  const totalMs = stretches.reduce((sum, stretch) => sum + stretch.end_ms - stretch.start_ms, 0);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const starts = possibleStarts(stretches, totalMs);
  if (starts.length < lines.length) return null;
  const expected = weights.map((weight) => (weight / totalWeight) * totalMs);

  const lengthCost = (line: number, sungMs: number) => ((sungMs - expected[line]) / (expected[line] + 500)) ** 2;
  const startCost = (line: number, start: Start) => {
    if (lines[line].startsStanza) return start.gapMs >= STANZA_GAP_MS ? 0 : STANZA_WITHOUT_PAUSE_COST;
    return start.gapMs > 0 ? 0 : MID_PHRASE_START_COST;
  };

  // costs[s]: cheapest placement of the lines so far with the current one at starts[s].
  // Singing before the first line (humming, ad-libs) is possible but unlikely.
  let costs = starts.map((start) => startCost(0, start) + start.sungMs / 2_000);
  const cameFrom: Int32Array[] = [];
  for (let line = 1; line < lines.length; line++) {
    const next = new Array<number>(starts.length).fill(Infinity);
    const from = new Int32Array(starts.length).fill(-1);
    const longest = expected[line - 1] * 3 + 1_000;
    for (let a = 0; a < starts.length; a++) {
      if (costs[a] === Infinity) continue;
      for (let b = a + 1; b < starts.length; b++) {
        const sungMs = starts[b].sungMs - starts[a].sungMs;
        if (sungMs > longest) break;
        // The pause right before the next line is not inside this one.
        const ownPause = starts[b].gapMs > 0 ? starts[b].pausesCost - starts[b - 1].pausesCost : 0;
        const inside = starts[b].pausesCost - starts[a].pausesCost - ownPause;
        const cost = costs[a] + lengthCost(line - 1, sungMs) + inside + startCost(line, starts[b]);
        if (cost < next[b]) {
          next[b] = cost;
          from[b] = a;
        }
      }
    }
    cameFrom.push(from);
    costs = next;
  }

  const last = lines.length - 1;
  const allPauses = starts[starts.length - 1].pausesCost;
  let best = -1;
  let bestCost = Infinity;
  starts.forEach((start, s) => {
    const cost = costs[s] + lengthCost(last, totalMs - start.sungMs) + allPauses - start.pausesCost;
    if (cost < bestCost) {
      bestCost = cost;
      best = s;
    }
  });
  if (best < 0) return null;

  const chosen = [best];
  for (let line = last; line > 0; line--) {
    best = cameFrom[line - 1][best];
    chosen.push(best);
  }
  chosen.reverse();
  return lines.map((line, i) => {
    const startMs = starts[chosen[i]].ms;
    const nextMs = chosen[i + 1] === undefined ? Infinity : starts[chosen[i + 1]].ms;
    const lastSung = stretches.findLast((stretch) => stretch.start_ms < nextMs && stretch.end_ms > startMs);
    const endMs = lastSung && lastSung.end_ms < nextMs ? lastSung.end_ms : null;
    return timedLine(line, startMs, endMs);
  });
}
