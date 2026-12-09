// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOURCE_PRIORITY,
  FIXED_BAND_FREQS,
  encodeBundle,
  parseFixedBandEq,
  parseIndexMd,
  pickBestEntries,
} from './generate-autoeq-bundle.mjs';
import { decodeAutoEqBundle } from '../src/utils/autoEqDatabase.ts';

// Real upstream file: results/oratory1990/over-ear/Sennheiser HD 600/Sennheiser HD 600 FixedBandEQ.txt
const HD600 = `Preamp: -7.5 dB
Filter 1: ON PK Fc 31 Hz Gain 6.9 dB Q 1.41
Filter 2: ON PK Fc 62 Hz Gain 3.3 dB Q 1.41
Filter 3: ON PK Fc 125 Hz Gain -1.1 dB Q 1.41
Filter 4: ON PK Fc 250 Hz Gain -1.6 dB Q 1.41
Filter 5: ON PK Fc 500 Hz Gain 0.6 dB Q 1.41
Filter 6: ON PK Fc 1000 Hz Gain -0.8 dB Q 1.41
Filter 7: ON PK Fc 2000 Hz Gain 0.1 dB Q 1.41
Filter 8: ON PK Fc 4000 Hz Gain -1.0 dB Q 1.41
Filter 9: ON PK Fc 8000 Hz Gain 3.9 dB Q 1.41
Filter 10: ON PK Fc 16000 Hz Gain -6.5 dB Q 1.41
`;

const INDEX = `# Index
This is a list of all equalization profiles.

- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600) by oratory1990
- [Sennheiser HD 600](./crinacle/GRAS%2043AG-7%20over-ear/Sennheiser%20HD%20600) by crinacle on GRAS 43AG-7
- [Sennheiser HD 600](./Innerfidelity/over-ear/Sennheiser%20HD%20600) by Innerfidelity
- [Moondrop Aria](./crinacle/711%20in-ear/Moondrop%20Aria) by crinacle on 711
- [Moondrop Aria](./Super%20Review/in-ear/Moondrop%20Aria) by Super Review
- [Some Earbud](./Rtings/HMS%20II.3%20earbud/Some%20Earbud) by Rtings on HMS II.3
- [Weird](./a/b/c/d) by nobody
- [Traversal](./oratory1990/over-ear/..) by hacker
- [Unknown form](./oratory1990/headset/Thing) by oratory1990
`;

describe('parseFixedBandEq', () => {
  it('reads the real Sennheiser HD 600 profile', () => {
    expect(parseFixedBandEq(HD600)).toEqual({
      preampDb: -7.5,
      bands: [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1.0, 3.9, -6.5],
      clamped: 0,
    });
  });

  it('uses the same ten frequencies as the engine bands', () => {
    expect(FIXED_BAND_FREQS).toEqual([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
  });

  it('rejects a file without a preamp, with missing filters, or with other frequencies / types', () => {
    expect(parseFixedBandEq(HD600.replace('Preamp: -7.5 dB\n', ''))).toBeNull();
    expect(parseFixedBandEq(HD600.split('\n').slice(0, 9).join('\n'))).toBeNull();
    expect(parseFixedBandEq(HD600.replace('Fc 62 Hz', 'Fc 63 Hz'))).toBeNull();
    expect(parseFixedBandEq(HD600.replace('ON PK Fc 31', 'ON LSC Fc 31'))).toBeNull();
    expect(parseFixedBandEq(HD600.replace('Q 1.41', 'Q 4.00'))).toBeNull();
    expect(parseFixedBandEq('')).toBeNull();
  });

  it('clamps gains to the engine range and reports it', () => {
    const wild = HD600.replace('Gain 6.9 dB', 'Gain 30.0 dB').replace('Gain 3.3 dB', 'Gain -40.0 dB');
    const parsed = parseFixedBandEq(wild);
    expect(parsed.bands[0]).toBe(12);
    expect(parsed.bands[1]).toBe(-24);
    expect(parsed.clamped).toBe(2);
  });

  it('never returns a positive preamp', () => {
    expect(parseFixedBandEq(HD600.replace('-7.5', '2.0')).preampDb).toBe(0);
  });
});

describe('parseIndexMd', () => {
  const entries = parseIndexMd(INDEX);

  it('reads source, rig and form from the path', () => {
    expect(entries[0]).toEqual({ name: 'Sennheiser HD 600', source: 'oratory1990', dir: 'over-ear', form: 'over-ear', rig: '' });
    expect(entries[1]).toMatchObject({ source: 'crinacle', rig: 'GRAS 43AG-7', form: 'over-ear' });
    expect(entries.find((e) => e.name === 'Some Earbud')).toMatchObject({ form: 'earbud', rig: 'HMS II.3' });
  });

  it('skips malformed, traversing and unknown-form entries', () => {
    const names = entries.map((e) => e.name);
    expect(names).not.toContain('Weird');
    expect(names).not.toContain('Traversal');
    expect(names).not.toContain('Unknown form');
    expect(entries).toHaveLength(6);
  });
});

describe('pickBestEntries', () => {
  it('keeps one profile per model, preferring the higher-priority source', () => {
    const best = pickBestEntries(parseIndexMd(INDEX));
    const hd600 = best.filter((e) => e.name === 'Sennheiser HD 600');
    expect(hd600).toHaveLength(1);
    expect(hd600[0].source).toBe('oratory1990');
    expect(best.find((e) => e.name === 'Moondrop Aria').source).toBe('crinacle');
  });

  it('honours a custom priority', () => {
    const best = pickBestEntries(parseIndexMd(INDEX), ['Innerfidelity']);
    expect(best.find((e) => e.name === 'Sennheiser HD 600').source).toBe('Innerfidelity');
  });

  it('ranks sources of the default priority list ahead of unknown ones', () => {
    expect(DEFAULT_SOURCE_PRIORITY[0]).toBe('oratory1990');
  });

  it('treats the same model in different forms as different profiles', () => {
    const entries = parseIndexMd(
      '- [Foo](./oratory1990/over-ear/Foo) by a\n- [Foo](./oratory1990/in-ear/Foo) by a\n',
    );
    expect(pickBestEntries(entries)).toHaveLength(2);
  });
});

describe('encodeBundle / decodeAutoEqBundle', () => {
  it('round-trips a profile into one the app can use', () => {
    const [entry] = pickBestEntries(parseIndexMd(INDEX)).filter((e) => e.name === 'Sennheiser HD 600');
    const parsed = parseFixedBandEq(HD600);
    const file = encodeBundle([{ ...entry, ...parsed }], 'a'.repeat(40));
    const decoded = decodeAutoEqBundle(file);

    expect(decoded.upstreamCommit).toBe('a'.repeat(40));
    expect(decoded.profiles).toHaveLength(1);
    expect(decoded.profiles[0]).toMatchObject({
      id: 'over-ear|Sennheiser HD 600',
      name: 'Sennheiser HD 600',
      source: 'oratory1990',
      form: 'over-ear',
      preampDb: -7.5,
      bands: [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1, 3.9, -6.5],
      origin: 'bundled',
    });
  });
});
