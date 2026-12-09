// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import {
  AUTO_EQ_FORMS,
  decodeAutoEqBundle,
  loadAutoEqBundle,
  type AutoEqBundle,
  type AutoEqBundleFile,
} from './autoEqDatabase';

function file(overrides: Partial<AutoEqBundleFile> = {}): AutoEqBundleFile {
  return {
    schemaVersion: 1,
    upstreamCommit: 'abc',
    sources: ['oratory1990', 'crinacle'],
    rigs: ['', 'GRAS 43AG-7'],
    forms: ['over-ear', 'in-ear', 'earbud'],
    profiles: [['Sennheiser HD 600', 0, 0, 0, -75, 69, 33, -11, -16, 6, -8, 1, -10, 39, -65]],
    ...overrides,
  };
}

describe('decodeAutoEqBundle', () => {
  it('turns tenth-dB rows into profiles', () => {
    const { profiles } = decodeAutoEqBundle(file());
    expect(profiles).toEqual([
      {
        id: 'over-ear|Sennheiser HD 600',
        name: 'Sennheiser HD 600',
        source: 'oratory1990',
        rig: '',
        form: 'over-ear',
        bands: [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1, 3.9, -6.5],
        preampDb: -7.5,
        origin: 'bundled',
      },
    ]);
  });

  it('skips malformed rows instead of throwing', () => {
    const good = file().profiles[0];
    const { profiles } = decodeAutoEqBundle(
      file({
        profiles: [
          good,
          ['Short row', 0, 0, 0, -10],
          [42, 0, 0, 0, -75, 69, 33, -11, -16, 6, -8, 1, -10, 39, -65],
          ['Bad source', 9, 0, 0, -75, 69, 33, -11, -16, 6, -8, 1, -10, 39, -65],
          ['Bad form', 0, 0, 7, -75, 69, 33, -11, -16, 6, -8, 1, -10, 39, -65],
          ['NaN gain', 0, 0, 0, -75, 69, 33, -11, -16, 6, -8, 1, -10, 39, Number.NaN],
          ['Text gain', 0, 0, 0, -75, 69, 33, -11, -16, 6, -8, 1, -10, 39, '5'],
        ],
      }),
    );
    expect(profiles.map((p) => p.name)).toEqual(['Sennheiser HD 600']);
  });

  it('drops duplicate ids and never reports a positive preamp', () => {
    const row = ['Dup', 1, 1, 1, 25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const { profiles } = decodeAutoEqBundle(file({ profiles: [row, row] }));
    expect(profiles).toHaveLength(1);
    expect(profiles[0].preampDb).toBe(0);
    expect(profiles[0].rig).toBe('GRAS 43AG-7');
    expect(profiles[0].form).toBe('in-ear');
  });

  it('yields no profiles for an unknown schema version', () => {
    expect(decodeAutoEqBundle(file({ schemaVersion: 99 })).profiles).toEqual([]);
  });
});

describe('built-in AutoEQ catalog (generated from AutoEq)', () => {
  let bundle: AutoEqBundle;
  beforeAll(async () => {
    bundle = await loadAutoEqBundle();
  });

  it('holds thousands of profiles, pinned to an upstream commit', () => {
    expect(bundle.profiles.length).toBeGreaterThan(3000);
    expect(bundle.upstreamCommit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('has unique ids', () => {
    expect(new Set(bundle.profiles.map((p) => p.id)).size).toBe(bundle.profiles.length);
  });

  it('keeps every profile inside the engine range with a safe preamp', () => {
    for (const profile of bundle.profiles) {
      expect(profile.bands).toHaveLength(10);
      for (const gain of profile.bands) {
        expect(Number.isFinite(gain)).toBe(true);
        expect(gain).toBeGreaterThanOrEqual(-24);
        expect(gain).toBeLessThanOrEqual(12);
      }
      expect(profile.preampDb).toBeLessThanOrEqual(0);
      expect(profile.source).not.toBe('');
      expect(AUTO_EQ_FORMS).toContain(profile.form);
    }
  });

  it('contains the real Sennheiser HD 600 measurement from oratory1990', () => {
    const hd600 = bundle.profiles.find((p) => p.id === 'over-ear|Sennheiser HD 600');
    expect(hd600?.source).toBe('oratory1990');
    expect(hd600?.bands).toEqual([6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1, 3.9, -6.5]);
    expect(hd600?.preampDb).toBe(-7.5);
  });

  it('loads once and reuses the same result', async () => {
    expect(await loadAutoEqBundle()).toBe(bundle);
  });
});
