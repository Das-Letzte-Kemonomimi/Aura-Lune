import { createBrownNoiseBuffer, createPinkNoiseBuffer } from './noise';

// The sound of each layer. A `start…` function runs until the context stops; a `play…` function makes one short sound.

// Wind chime notes in the traditional Japanese Insen / Hirajoshi scale (Hz)
const CHIME_PITCHES = [523.25, 587.33, 622.25, 783.99, 880.0, 1046.5];

/** Steady rain with slow gusts. */
export function startRain(ctx: AudioContext, out: GainNode) {
  const pinkBuffer = createPinkNoiseBuffer(ctx, 6);
  const source = ctx.createBufferSource();
  source.buffer = pinkBuffer;
  source.loop = true;

  // Low-pass filter with slow wind modulation
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(800, ctx.currentTime);

  // LFO modulating the rain gusts
  const lfo = ctx.createOscillator();
  lfo.frequency.setValueAtTime(0.18, ctx.currentTime);
  const lfoGain = ctx.createGain();
  lfoGain.gain.setValueAtTime(260, ctx.currentTime);
  lfo.connect(lfoGain);
  lfoGain.connect(filter.frequency);
  lfo.start();

  source.connect(filter);
  filter.connect(out);
  source.start();
}

/** One raindrop. */
export function playDropletClick(ctx: AudioContext, out: GainNode, volume: number) {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  // Random drop hit frequency
  osc.frequency.setValueAtTime(1400 + Math.random() * 1800, now);
  osc.frequency.exponentialRampToValueAtTime(400, now + 0.035);

  const clickVol = (0.01 + Math.random() * 0.03) * volume;
  gain.gain.setValueAtTime(clickVol, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);

  osc.connect(gain);
  gain.connect(out);
  osc.start(now);
  osc.stop(now + 0.04);
}

/** Quiet needle noise of a turntable. */
export function startVinyl(ctx: AudioContext, out: GainNode) {
  // Smooth, quiet turntable needle noise (high-pass)
  const pinkBuffer = createPinkNoiseBuffer(ctx, 4);
  const source = ctx.createBufferSource();
  source.buffer = pinkBuffer;
  source.loop = true;

  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.setValueAtTime(3200, ctx.currentTime);

  const hissGain = ctx.createGain();
  hissGain.gain.setValueAtTime(0.12, ctx.currentTime);

  source.connect(highpass);
  highpass.connect(hissGain);
  hissGain.connect(out);
  source.start();
}

/** One crackle of the record. */
export function playVinylCrackle(ctx: AudioContext, out: GainNode) {
  const now = ctx.currentTime;

  // Very short needle impulse (Dirac-like impulse click)
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.008), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const amp = (Math.random() > 0.88 ? 0.45 : 0.18) * (Math.random() * 2 - 1);
  for (let i = 0; i < data.length; i++) {
    data[i] = amp * Math.exp(-i / 8);
  }

  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(2200 + Math.random() * 3000, now);
  filter.Q.setValueAtTime(3.5, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.28, now);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  src.start(now);
}

/** Warm low rumble of a fire. */
export function startCampfire(ctx: AudioContext, out: GainNode) {
  // Warm low rumble of the fire (brown noise low-pass)
  const brownBuffer = createBrownNoiseBuffer(ctx, 5);
  const source = ctx.createBufferSource();
  source.buffer = brownBuffer;
  source.loop = true;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.setValueAtTime(380, ctx.currentTime);

  const rumbleGain = ctx.createGain();
  rumbleGain.gain.setValueAtTime(0.35, ctx.currentTime);

  source.connect(lowpass);
  lowpass.connect(rumbleGain);
  rumbleGain.connect(out);
  source.start();
}

/** One pop of the fire, now and then a loud one. */
export function playCampfireSpark(ctx: AudioContext, out: GainNode) {
  const now = ctx.currentTime;
  const isLoudPop = Math.random() > 0.85;
  const dur = isLoudPop ? 0.06 : 0.025;

  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (isLoudPop ? 400 : 120));
  }

  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(isLoudPop ? 1100 : 2400 + Math.random() * 1200, now);
  filter.Q.setValueAtTime(2.0, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(isLoudPop ? 0.35 : 0.16, now);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  src.start(now);
}

/** Gentle, undulating wind. */
export function startWindChimes(ctx: AudioContext, out: GainNode) {
  // Gentle, undulating wind
  const pinkBuffer = createPinkNoiseBuffer(ctx, 6);
  const source = ctx.createBufferSource();
  source.buffer = pinkBuffer;
  source.loop = true;

  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'bandpass';
  windFilter.frequency.setValueAtTime(520, ctx.currentTime);
  windFilter.Q.setValueAtTime(2.8, ctx.currentTime);

  // LFO modulating the wind whistle
  const windLfo = ctx.createOscillator();
  windLfo.frequency.setValueAtTime(0.12, ctx.currentTime);
  const windLfoGain = ctx.createGain();
  windLfoGain.gain.setValueAtTime(320, ctx.currentTime);
  windLfo.connect(windLfoGain);
  windLfoGain.connect(windFilter.frequency);
  windLfo.start();

  const windGain = ctx.createGain();
  windGain.gain.setValueAtTime(0.25, ctx.currentTime);

  source.connect(windFilter);
  windFilter.connect(windGain);
  windGain.connect(out);
  source.start();
}

/** One stroke of a glass wind chime. */
export function playWindChimeTing(ctx: AudioContext, out: GainNode, volume: number) {
  const now = ctx.currentTime;
  const fundamental = CHIME_PITCHES[Math.floor(Math.random() * CHIME_PITCHES.length)];

  // A glass/metal Furin chime consists of a fundamental and an inharmonic partial
  [1.0, 2.76].forEach((mult, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(fundamental * mult, now);

    const vol = (idx === 0 ? 0.08 : 0.035) * volume;
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 1.85);
  });
}

/** Low murmur of a café. */
export function startCafeBrown(ctx: AudioContext, out: GainNode) {
  const brownBuffer = createBrownNoiseBuffer(ctx, 6);
  const source = ctx.createBufferSource();
  source.buffer = brownBuffer;
  source.loop = true;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.setValueAtTime(500, ctx.currentTime);

  const brownGain = ctx.createGain();
  brownGain.gain.setValueAtTime(0.42, ctx.currentTime);

  source.connect(lowpass);
  lowpass.connect(brownGain);
  brownGain.connect(out);
  source.start();
}
