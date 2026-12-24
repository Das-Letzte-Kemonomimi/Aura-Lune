import { describe, expect, it } from 'vitest';
import type { VisualizerFrame } from '../../../state/visualizerFeed';
import { BAND_COUNT } from '../../../utils/spectrumBands';
import { BEAT_GAP_SEC, createMusicPulse, lit, STILL_PULSE, tempoOf } from './pulse';

const DT = 1 / 30;

function frameOf(level: number, lufs: number): VisualizerFrame {
  const bands = new Float32Array(BAND_COUNT).fill(level);
  return {
    left: bands,
    right: bands,
    peak: new Float32Array(2),
    rms: new Float32Array(2),
    loudness: new Float32Array([lufs, lufs]),
    scope: { left: new Float32Array(), right: new Float32Array() },
  };
}

/** Plays `seconds` of a kick drum at `bpm` and returns the pulse of every picture. */
function playKicks(bpm: number, seconds: number) {
  const pulse = createMusicPulse();
  const kick = 60 / bpm;
  return Array.from({ length: Math.round(seconds / DT) }, (_, i) => {
    const sinceKick = (i * DT) % kick;
    return { ...pulse(frameOf(0.2 + 0.6 * Math.exp(-sinceKick / 0.08), -12), DT) };
  });
}

describe('createMusicPulse', () => {
  it('stays at rest in silence', () => {
    const pulse = createMusicPulse();
    for (let i = 0; i < 60; i += 1) expect(pulse(frameOf(0, -Infinity), DT)).toEqual(STILL_PULSE);
  });

  it('lets the energy follow the loudness slowly and within 0 to 1', () => {
    const pulse = createMusicPulse();
    expect(pulse(frameOf(0.5, 0), DT).energy).toBeLessThan(0.1);
    for (let i = 0; i < 200; i += 1) pulse(frameOf(0.5, 0), DT);
    const { energy } = pulse(frameOf(0.5, 0), DT);
    expect(energy).toBeGreaterThan(0.95);
    expect(energy).toBeLessThanOrEqual(1);
    for (let i = 0; i < 200; i += 1) pulse(frameOf(0, -Infinity), DT);
    expect(pulse(frameOf(0, -Infinity), DT).energy).toBeLessThan(0.05);
  });

  it('hits on each kick, and the beat has faded after 0.3 seconds', () => {
    const pictures = playKicks(100, 6);
    const hits = pictures.flatMap(({ isHit }, i) => (isHit ? [i] : []));
    expect(hits.length).toBeGreaterThanOrEqual(8);
    expect(hits.length).toBeLessThanOrEqual(10);
    const last = hits[hits.length - 2];
    expect(pictures[last].beat).toBeGreaterThan(0.2);
    expect(pictures[last + 10].beat).toBeLessThan(pictures[last].beat * 0.06);
  });

  it('never beats three times a second, however fast the music is', () => {
    const pictures = playKicks(400, 6);
    const hits = pictures.flatMap(({ isHit }, i) => (isHit ? [i] : []));
    expect(hits.length).toBeGreaterThan(3);
    for (let i = 1; i < hits.length; i += 1) expect((hits[i] - hits[i - 1]) * DT).toBeGreaterThanOrEqual(BEAT_GAP_SEC - 1e-6);
  });
});

it('runs a scene up to 35% faster, and at its own speed without music', () => {
  expect(tempoOf(STILL_PULSE)).toBe(1);
  expect(tempoOf({ energy: 1, beat: 0, isHit: false })).toBeCloseTo(1.35);
});

it('brightens on a beat but never above full opacity', () => {
  expect(lit(0.5, STILL_PULSE, 0.3)).toBe(0.5);
  expect(lit(0.5, { energy: 0, beat: 0.5, isHit: false }, 0.3)).toBeCloseTo(0.65);
  expect(lit(0.9, { energy: 0, beat: 1, isHit: true }, 0.3)).toBe(1);
});
