import { describe, expect, it } from 'vitest';
import { getTranslations } from '../../../i18n';
import { audioReport } from '../../../test/audioReport';
import type { AudioFileReport } from '../../../types/audioReport';
import {
  buildReportGroups,
  decodePlane,
  formatHz,
  formatLevel,
  formatMoment,
  frequencyTicks,
  paintPlane,
  readPoint,
  timeTicks,
  type ReportGroup,
} from './audioReportModel';

const t = getTranslations('en').audioReport;

function row(group: ReportGroup | null, label: string) {
  const found = group?.rows.find((r) => r.label === label);
  if (!found) throw new Error(`no row "${label}"`);
  return found;
}

function withMeasurements(changes: Partial<AudioFileReport['measurements']>) {
  const report = audioReport();
  return { ...report, measurements: { ...report.measurements, ...changes } };
}

describe('value formats', () => {
  it('shows a missing value instead of a number', () => {
    expect(formatLevel(null, 'dB')).toBe('–');
  });

  it('never shows a negative zero', () => {
    expect(formatLevel(-0.001, 'dB')).toBe('0.00 dB');
    expect(formatLevel(0.001, 'dB', { signed: true })).toBe('0.00 dB');
  });

  it('marks a gain with its sign', () => {
    expect(formatLevel(2.5, 'dB', { signed: true })).toBe('+2.50 dB');
    expect(formatLevel(-2.5, 'dB', { signed: true })).toBe('-2.50 dB');
  });

  it('writes frequencies and moments', () => {
    expect(formatHz(440)).toBe('440 Hz');
    expect(formatHz(22_050)).toBe('22.05 kHz');
    expect(formatMoment(112_234)).toBe('1:52.2');
  });
});

describe('buildReportGroups', () => {
  it('says when a peak happens and warns above full scale', () => {
    const { levelGroup } = buildReportGroups(audioReport(), t);
    expect(row(levelGroup, t.peak)).toMatchObject({ value: '-0.12 dBFS', detail: 'at 1:52.2', warn: false });
    expect(row(levelGroup, t.truePeak).warn).toBe(true);
  });

  it('tells a full spectrum from one that ends early', () => {
    expect(row(buildReportGroups(audioReport(), t).fileGroup, t.cutoff).value).toBe('20.6 kHz');
    const full = withMeasurements({ cutoff: { kind: 'full_band' } });
    expect(row(buildReportGroups(full, t).fileGroup, t.cutoff).value).toBe(t.fullBand);
  });

  it('counts clipping, or says there is none', () => {
    const clipped = row(buildReportGroups(audioReport(), t).levelGroup, t.clipping);
    expect(clipped).toMatchObject({ value: '2', warn: true });
    expect(clipped.detail).toBe('7 samples, first at 1:01.0, longest at 1:30.5');
    const clean = withMeasurements({ clipping: { events: 0, samples: 0, first_at_ms: null, longest_at_ms: null } });
    expect(row(buildReportGroups(clean, t).levelGroup, t.clipping)).toMatchObject({ value: t.none, warn: false });
  });

  it('names the louder side', () => {
    const { stereoGroup } = buildReportGroups(audioReport(), t);
    expect(row(stereoGroup, t.balance).value).toBe('0.80 dB to the right');
    const even = withMeasurements({ stereo: { correlation: 1, balance_db: 0.001, side_mid_db: null } });
    expect(row(buildReportGroups(even, t).stereoGroup, t.balance).value).toBe(t.balanceCentred);
  });

  it('has no stereo values for a mono file', () => {
    expect(buildReportGroups(withMeasurements({ channels: 1, stereo: null }), t).stereoGroup).toBeNull();
  });

  it('shows the level after the tag gain only when the file has a tag', () => {
    const untagged = buildReportGroups(audioReport(), t).gainGroup;
    expect(row(untagged, t.tagGain).value).toBe(t.noTag);
    const report = audioReport();
    const tagged = { ...report, gain: { ...report.gain, tag_gain_db: 1.5, after_tag_dbtp: 1.85 } };
    const group = buildReportGroups(tagged, t).gainGroup;
    expect(row(group, t.tagGain).value).toBe('+1.50 dB');
    expect(row(group, t.afterTag)).toMatchObject({ value: '1.85 dBTP', warn: true });
  });

  it('lists the first silent gaps and counts the rest', () => {
    const gaps = Array.from({ length: 5 }, (_, i) => ({ start_ms: i * 10_000, end_ms: i * 10_000 + 1000 }));
    const report = withMeasurements({ silence: { leading_ms: 0, trailing_ms: 0, gaps } });
    const { value, detail } = row(buildReportGroups(report, t).silenceGroup, t.gaps);
    expect(value).toBe('5');
    expect(detail).toBe('0:00.0 – 0:01.0, 0:10.0 – 0:11.0, 0:20.0 – 0:21.0, and 2 more');
  });

  it('survives a silent file, which has no levels at all', () => {
    const silent = withMeasurements({ peak: null, true_peak: null, rms_db: null, dynamic_range: null, cutoff: null });
    const { levelGroup, fileGroup } = buildReportGroups(silent, t);
    expect(row(levelGroup, t.peak)).toMatchObject({ value: '–', detail: undefined });
    expect(row(levelGroup, t.dynamicRange).value).toBe('–');
    expect(row(fileGroup, t.cutoff).value).toBe('–');
  });
});

describe('the spectrogram picture', () => {
  const data = audioReport().spectrogram;
  const plane = decodePlane(data.all);

  it('puts high frequencies on top', () => {
    const lut = Uint8Array.from({ length: 256 * 3 }, (_, i) => Math.floor(i / 3));
    const pixels = new Uint8ClampedArray(2 * 3 * 4);
    paintPlane(pixels, plane, 2, 3, lut);
    const red = (x: number, y: number) => pixels[(y * 2 + x) * 4];
    // The first column is loud at the lowest row, the second at the highest.
    expect([red(0, 0), red(0, 2), red(1, 0), red(1, 2)]).toEqual([0, 255, 255, 0]);
  });

  it('reads the level under the pointer', () => {
    expect(readPoint(data, plane, 0.1, 0.99)).toBe('0:00.0 · 64 Hz · 0 dB');
    expect(readPoint(data, plane, 0.1, 0)).toContain('-120 dB');
    // Just outside the picture still reads its edge.
    expect(readPoint(data, plane, 1.2, -0.1)).toMatch(/^1:47\.0 .* 0 dB$/);
  });

  it('places ticks inside the axes', () => {
    const frequencies = frequencyTicks(data);
    expect(frequencies.map((tick) => tick.label)).toEqual(['50', '100', '200', '500', '1k', '2k', '5k', '10k', '20k']);
    expect(frequencies.every(({ at }) => at > 0 && at < 1)).toBe(true);
    expect(timeTicks(214_000).map((tick) => tick.label)).toEqual(['0:00', '0:30', '1:00', '1:30', '2:00', '2:30', '3:00']);
    expect(timeTicks(0)).toEqual([]);
  });
});
