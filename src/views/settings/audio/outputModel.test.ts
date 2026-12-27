// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AudioCardProfile, AudioOutputs, AudioSink } from '../../../types/audioDevices';
import { bitDepthLabel, codecChoices, currentSink, isChoiceMissing, routedThrough, sampleRateLabel } from './outputModel';

const sink = (name: string, kind: AudioSink['kind']): AudioSink => ({
  name,
  label: name,
  detail: null,
  kind,
  sample_rate_hz: 48000,
  sample_format: 's16le',
});

const state = (patch: Partial<AudioOutputs>): AudioOutputs => ({
  outputs: [sink('usb', 'usb'), sink('hdmi', 'hdmi'), sink('effects', 'virtual')],
  system_default: 'usb',
  selected: null,
  active: null,
  can_select: true,
  ...patch,
});

describe('outputModel', () => {
  it('prefers where the sound really is, then the choice, then the default', () => {
    expect(currentSink(state({ active: 'effects', selected: 'hdmi' }))?.name).toBe('effects');
    expect(currentSink(state({ selected: 'hdmi' }))?.name).toBe('hdmi');
    expect(currentSink(state({}))?.name).toBe('usb');
  });

  it('falls back to the default while the chosen device is unplugged', () => {
    const unplugged = state({ selected: 'headset' });
    expect(isChoiceMissing(unplugged)).toBe(true);
    expect(currentSink(unplugged)?.name).toBe('usb');
    expect(isChoiceMissing(state({ selected: 'hdmi' }))).toBe(false);
  });

  it('reports an effects app only when it took the stream away from the target', () => {
    expect(routedThrough(state({ active: 'effects' }))?.name).toBe('effects');
    expect(routedThrough(state({ active: 'effects', selected: 'effects' }))).toBeUndefined();
    expect(routedThrough(state({ active: 'hdmi', selected: 'hdmi' }))).toBeUndefined();
  });

  it('formats the sample format and rate', () => {
    expect(bitDepthLabel('s16le')).toBe('16-bit');
    expect(bitDepthLabel('S16LE')).toBe('16-bit');
    expect(bitDepthLabel('s24-32le')).toBe('24-bit');
    expect(bitDepthLabel('float32le')).toBe('32-bit float');
    expect(bitDepthLabel('F32LE')).toBe('32-bit float');
    expect(bitDepthLabel(null)).toBeNull();
    expect(sampleRateLabel(44100)).toBe('44.1 kHz');
    expect(sampleRateLabel(null)).toBeNull();
  });
});

describe('codecChoices', () => {
  const profile = (name: string, codec: AudioCardProfile['bluetooth_codec']): AudioCardProfile => ({
    name,
    description: name,
    available: true,
    is_pro_audio: false,
    bluetooth_codec: codec,
  });

  it('gives every codec profile a label of its own', () => {
    const choices = codecChoices([
      profile('off', null),
      profile('a2dp-sink', 'Aac'),
      profile('a2dp-sink-aptx_ll', { Other: 'aptX-LL' }),
      profile('a2dp-sink-aptx_ll_duplex', { Other: 'aptX-LL' }),
    ]);
    expect(choices).toEqual([
      { profile: 'a2dp-sink', label: 'AAC' },
      { profile: 'a2dp-sink-aptx_ll', label: 'aptX-LL (a2dp-sink-aptx_ll)' },
      { profile: 'a2dp-sink-aptx_ll_duplex', label: 'aptX-LL (a2dp-sink-aptx_ll_duplex)' },
    ]);
  });
});
