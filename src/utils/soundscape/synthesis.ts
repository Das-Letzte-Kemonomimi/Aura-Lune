import { addLfo, createBrownNoiseBuffer, createFilter, createGain, createPinkNoiseBuffer, playBuffer } from './noise';
import type { SoundscapeChannel } from './presets';

/** One short sound on top of a layer's steady noise. `volume` is the one of the layer. */
type PlaySound = (ctx: AudioContext, out: GainNode, volume: number) => void;

interface SoundscapeLayer {
  /** Starts the steady sound; it runs until the context stops. */
  start: (ctx: AudioContext, out: GainNode) => void;
  /** The short sounds, `minGapMs` to `minGapMs + spreadMs` apart. */
  event?: { play: PlaySound; minGapMs: number; spreadMs: number };
}

// Wind chime notes in the traditional Japanese Insen / Hirajoshi scale (Hz)
const CHIME_PITCHES = [523.25, 587.33, 622.25, 783.99, 880.0, 1046.5];

const playRaindrop: PlaySound = (ctx, out, volume) => {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(1400 + Math.random() * 1800, now);
  osc.frequency.exponentialRampToValueAtTime(400, now + 0.035);

  const gain = createGain(ctx, (0.01 + Math.random() * 0.03) * volume);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);

  osc.connect(gain);
  gain.connect(out);
  osc.start(now);
  osc.stop(now + 0.04);
};

/** One crackle of the record: a very short needle impulse. */
const playVinylCrackle: PlaySound = (ctx, out) => {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.008), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const amp = (Math.random() > 0.88 ? 0.45 : 0.18) * (Math.random() * 2 - 1);
  for (let i = 0; i < data.length; i++) data[i] = amp * Math.exp(-i / 8);

  playBuffer(ctx, buffer, [
    createFilter(ctx, 'bandpass', 2200 + Math.random() * 3000, 3.5),
    createGain(ctx, 0.28),
    out,
  ]);
};

/** One pop of the fire, now and then a loud one. */
const playCampfireSpark: PlaySound = (ctx, out) => {
  const isLoudPop = Math.random() > 0.85;
  const seconds = isLoudPop ? 0.06 : 0.025;
  const decay = isLoudPop ? 400 : 120;

  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / decay);

  playBuffer(ctx, buffer, [
    createFilter(ctx, 'bandpass', isLoudPop ? 1100 : 2400 + Math.random() * 1200, 2.0),
    createGain(ctx, isLoudPop ? 0.35 : 0.16),
    out,
  ]);
};

/** One stroke of a glass wind chime: a fundamental and an inharmonic partial. */
const playWindChime: PlaySound = (ctx, out, volume) => {
  const now = ctx.currentTime;
  const fundamental = CHIME_PITCHES[Math.floor(Math.random() * CHIME_PITCHES.length)];

  for (const [ratio, level] of [[1.0, 0.08], [2.76, 0.035]]) {
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(fundamental * ratio, now);

    const gain = createGain(ctx, level * volume);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 1.85);
  }
};

export const SOUNDSCAPE_LAYERS: Readonly<Record<SoundscapeChannel, SoundscapeLayer>> = {
  /** Steady rain with slow gusts. */
  rain: {
    start: (ctx, out) => {
      const lowpass = createFilter(ctx, 'lowpass', 800);
      addLfo(ctx, lowpass.frequency, 0.18, 260);
      playBuffer(ctx, createPinkNoiseBuffer(ctx, 6), [lowpass, out], true);
    },
    event: { play: playRaindrop, minGapMs: 120, spreadMs: 340 },
  },
  /** Quiet needle noise of a turntable. */
  vinyl: {
    start: (ctx, out) => {
      const chain = [createFilter(ctx, 'highpass', 3200), createGain(ctx, 0.12), out];
      playBuffer(ctx, createPinkNoiseBuffer(ctx, 4), chain, true);
    },
    event: { play: playVinylCrackle, minGapMs: 40, spreadMs: 180 },
  },
  /** Warm low rumble of a fire. */
  campfire: {
    start: (ctx, out) => {
      const chain = [createFilter(ctx, 'lowpass', 380), createGain(ctx, 0.35), out];
      playBuffer(ctx, createBrownNoiseBuffer(ctx, 5), chain, true);
    },
    event: { play: playCampfireSpark, minGapMs: 120, spreadMs: 550 },
  },
  /** Gentle, undulating wind. */
  wind_chimes: {
    start: (ctx, out) => {
      const whistle = createFilter(ctx, 'bandpass', 520, 2.8);
      addLfo(ctx, whistle.frequency, 0.12, 320);
      playBuffer(ctx, createPinkNoiseBuffer(ctx, 6), [whistle, createGain(ctx, 0.25), out], true);
    },
    event: { play: playWindChime, minGapMs: 1800, spreadMs: 3800 },
  },
  /** Low murmur of a café. */
  cafe_brown: {
    start: (ctx, out) => {
      const chain = [createFilter(ctx, 'lowpass', 500), createGain(ctx, 0.42), out];
      playBuffer(ctx, createBrownNoiseBuffer(ctx, 6), chain, true);
    },
  },
};
