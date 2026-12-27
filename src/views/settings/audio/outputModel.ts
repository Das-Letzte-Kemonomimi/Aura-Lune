import type { AudioCardProfile, AudioOutputs, AudioSink } from '../../../types/audioDevices';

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

const CODEC_LABELS: Record<string, string> = {
  Ldac: 'Sony LDAC (High-Res 990 kbps)',
  AptxHd: 'aptX HD',
  Aptx: 'aptX',
  Aac: 'AAC',
  SbcXq: 'SBC-XQ (High Quality)',
  Sbc: 'SBC',
};

/** The card profiles that stand for a Bluetooth codec. No two of them share a label. */
export function codecChoices(profiles: readonly AudioCardProfile[]): Array<{ profile: string; label: string }> {
  const choices = profiles.flatMap(({ name, bluetooth_codec: codec }) => {
    if (!codec) return [];
    return [{ profile: name, label: typeof codec === 'string' ? (CODEC_LABELS[codec] ?? codec) : codec.Other }];
  });
  return choices.map((choice) => {
    const shared = choices.some((other) => other !== choice && other.label === choice.label);
    return shared ? { ...choice, label: `${choice.label} (${choice.profile})` } : choice;
  });
}
