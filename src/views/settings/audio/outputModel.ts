import type { AudioOutputs, AudioSink } from '../../../types/audioDevices';

export function findSink({ outputs }: AudioOutputs, name: string | null): AudioSink | undefined {
  return outputs.find((sink) => sink.name === name);
}

/** Where the user's choice points: the chosen device while connected, else the system default. */
export function targetSink(state: AudioOutputs): AudioSink | undefined {
  return findSink(state, state.selected) ?? findSink(state, state.system_default);
}

/** The device playback is on, or will use once it starts. */
export function currentSink(state: AudioOutputs): AudioSink | undefined {
  return findSink(state, state.active) ?? targetSink(state);
}

/** The virtual device (an effects app such as Easy Effects) that took over the stream, if any. */
export function routedThrough(state: AudioOutputs): AudioSink | undefined {
  const active = findSink(state, state.active);
  const target = targetSink(state);
  return active?.kind === 'virtual' && target && target.name !== active.name ? active : undefined;
}

/** Whether the chosen device is unplugged or switched off. */
export function isChoiceMissing(state: AudioOutputs): boolean {
  return state.selected !== null && !findSink(state, state.selected);
}

/** "16-bit" for `s16le`/`S16LE`, "32-bit float" for `float32le`/`F32LE`. */
export function bitDepthLabel(format: string | null): string | null {
  const match = format?.match(/^(float|f|s|u)(\d+)/i);
  if (!match) return null;
  return match[1].toLowerCase().startsWith('f') ? `${match[2]}-bit float` : `${match[2]}-bit`;
}

export function sampleRateLabel(hz: number | null): string | null {
  return hz ? `${hz / 1000} kHz` : null;
}
