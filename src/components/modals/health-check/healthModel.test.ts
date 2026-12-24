import { describe, expect, it } from 'vitest';
import { getTranslations } from '../../../i18n';
import type { AudioSystemHealth } from '../../../types/diagnostics';
import { fmt } from '../../../utils/fmt';
import { HEALTHY, plugin } from './healthFixture';
import { healthResult } from './healthModel';
import { healthReport } from './healthReport';

const loc = getTranslations('en');
const t = loc.healthCheck;
const check = (change: Partial<AudioSystemHealth> = {}) => healthResult({ ...HEALTHY, ...change }, loc);
const passedValue = (result: ReturnType<typeof check>, id: string) => result.passed.find((row) => row.id === id)?.value;

describe('healthResult', () => {
  it('finds no problem on a healthy system, even with the optional integrations off', () => {
    const result = check();

    expect(result.problems).toEqual([]);
    expect(passedValue(result, 'output')).toBe('PipeWire 1.4.2');
    expect(passedValue(result, 'engines')).toBe('Rubber Band R2, Rubber Band R3, SoundTouch');
    expect(passedValue(result, 'database')).toContain('4210');
  });

  it('accepts PulseAudio, and devices that could not be listed', () => {
    const output = { element: 'pulsesink', backend_name: 'PulseAudio', backend_version: null, device_count: null };
    expect(check({ output }).problems).toEqual([]);
  });

  it('reports a system without a sound device', () => {
    const result = check({ output: { ...HEALTHY.output, device_count: 0 } });

    expect(result.problems).toMatchObject([{ severity: 'error', title: t.noOutput }]);
    expect(passedValue(result, 'output')).toBeUndefined();
  });

  it('groups the formats that one plugin set brings back', () => {
    const result = check({
      formats: [plugin('flac', ['flacdec']), plugin('aac', ['qtdemux'], ['libav']), plugin('ape', [], ['libav'])],
    });

    expect(result.problems).toMatchObject([
      { severity: 'warning', title: fmt(t.formatsMissing, 'AAC / M4A, APE'), fix: fmt(t.installPlugins, 'libav') },
    ]);
    expect(passedValue(result, 'formats')).toBe('FLAC');
  });

  it('does not tell the user of a bundled build to install plugins', () => {
    const [problem] = check({ bundled_plugins: true, streaming: plugin('streaming', [], ['good']) }).problems;

    expect(problem).toMatchObject({ title: t.streamingMissing, fix: t.reinstallApp });
  });

  it('reports a DSP engine that fails its test and still lists the other one', () => {
    const result = check({
      engines: [
        { engine: 'RubberBand', error: 'The output is silent' },
        { engine: 'SoundTouch', error: null },
      ],
    });

    expect(result.problems).toMatchObject([
      { severity: 'error', title: fmt(t.engineBroken, 'Rubber Band R2'), reason: 'The output is silent' },
    ]);
    expect(passedValue(result, 'engines')).toBe('SoundTouch');
  });

  it('reports a damaged database instead of its track count', () => {
    const result = check({ database: { problems: ['Tree 5 page 5: invalid'], tracks_count: 10, albums_count: null } });

    expect(result.problems).toMatchObject([{ severity: 'error', title: t.databaseDamaged }]);
    expect(passedValue(result, 'database')).toBeUndefined();
  });

  it('leaves out integrations that the platform does not have', () => {
    const capabilities = {
      ...HEALTHY.capabilities,
      platform: 'windows' as const,
      supports_waybar_ipc: false,
      supports_fifo_ipc: false,
    };
    const ids = check({ capabilities }).details.map((row) => row.id);

    expect(ids).toContain('media');
    expect(ids).not.toContain('waybar');
    expect(ids).not.toContain('fifo');
  });
});

describe('healthReport', () => {
  it('names what failed and what is missing', () => {
    const report = healthReport(
      {
        ...HEALTHY,
        engines: [{ engine: 'SoundTouch', error: 'The output is silent' }],
        formats: [plugin('aac', ['qtdemux'], ['libav'])],
        database: { problems: ['page 5 is broken'], tracks_count: null, albums_count: null },
      },
      new Date(0),
    );

    expect(report).toContain('[FAILED] SoundTouch: The output is silent');
    expect(report).toContain('[MISSING] AAC / M4A: qtdemux (needs GStreamer plugins: libav)');
    expect(report).toContain('page 5 is broken');
    expect(report).toContain('Library: unknown tracks');
  });
});
