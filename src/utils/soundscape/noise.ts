/** Building blocks of the procedural sounds: noise buffers, and nodes with their start values. */

function noiseBuffer(ctx: AudioContext, seconds: number, nextSample: (white: number) => number): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = nextSample(Math.random() * 2 - 1);
  return buffer;
}

/** Pink noise (Paul Kellet's filter). */
export function createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  return noiseBuffer(ctx, seconds, (white) => {
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
    return sample;
  });
}

/** Brown (red) noise; `boost` makes up for how quiet it sounds. */
export function createBrownNoiseBuffer(ctx: AudioContext, seconds: number, boost = 3.2): AudioBuffer {
  let last = 0;
  return noiseBuffer(ctx, seconds, (white) => {
    last = (last + 0.02 * white) / 1.02;
    return last * boost;
  });
}

export function createGain(ctx: AudioContext, value: number): GainNode {
  const node = ctx.createGain();
  node.gain.setValueAtTime(value, ctx.currentTime);
  return node;
}

export function createFilter(ctx: AudioContext, type: BiquadFilterType, hz: number, q?: number): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.setValueAtTime(hz, ctx.currentTime);
  if (q !== undefined) node.Q.setValueAtTime(q, ctx.currentTime);
  return node;
}

/** Plays `buffer` through the nodes of `chain`, in order. */
export function playBuffer(ctx: AudioContext, buffer: AudioBuffer, chain: readonly AudioNode[], loop = false): void {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  let from: AudioNode = source;
  for (const node of chain) {
    from.connect(node);
    from = node;
  }
  source.start();
}

/** Lets `param` swing by `depth` around its value, `hz` times a second. */
export function addLfo(ctx: AudioContext, param: AudioParam, hz: number, depth: number): OscillatorNode {
  const lfo = ctx.createOscillator();
  lfo.frequency.setValueAtTime(hz, ctx.currentTime);
  const swing = createGain(ctx, depth);
  lfo.connect(swing);
  swing.connect(param);
  lfo.start();
  return lfo;
}
