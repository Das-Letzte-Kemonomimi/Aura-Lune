/**
 * AutoEQ headphone profiles for the 10-band graphic equalizer.
 *
 * The built-in catalog is generated from the AutoEq project (https://github.com/jaakkopasanen/AutoEq,
 * MIT licensed) by `npm run autoeq:generate`: for every headphone model it keeps the best available
 * `FixedBandEQ.txt`, whose ten filters sit at 31 Hz, 62 Hz ... 16 kHz, the same ten bands as the
 * engine. The measurements belong to their sources (oratory1990, crinacle, Rtings ...), so every
 * profile records its source. The catalog is a lazy chunk, so it never weighs on the main bundle.
 */

export const AUTO_EQ_FORMS = ['over-ear', 'in-ear', 'earbud'] as const;
export type AutoEqForm = (typeof AUTO_EQ_FORMS)[number];

export interface AutoEqProfile {
  /** Unique within a catalog: `<form>|<model name>` for the built-in one. */
  id: string;
  name: string;
  /** Who measured it (e.g. `oratory1990`, `crinacle`). */
  source: string;
  /** Measurement rig, when the source used several (e.g. `GRAS 43AG-7`); empty otherwise. */
  rig: string;
  form: AutoEqForm;
  /** Gains of the ten bands in dB. */
  bands: number[];
  /** Headroom cut that keeps the boosted bands from clipping (always <= 0). */
  preampDb: number;
  origin: 'bundled' | 'online';
}

/** Shape of `src/data/autoeq/bundle.json` (see `scripts/generate-autoeq-bundle.mjs`). */
export interface AutoEqBundleFile {
  schemaVersion: number;
  upstreamCommit: string;
  sources: string[];
  rigs: string[];
  forms: string[];
  /** `[name, sourceIndex, rigIndex, formIndex, preamp x10, ten gains x10]` per profile. */
  profiles: unknown[][];
}

export interface AutoEqBundle {
  upstreamCommit: string;
  profiles: AutoEqProfile[];
}

const SUPPORTED_SCHEMA = 1;

const isTenNumbers = (values: unknown[]): values is number[] => values.length === 10 && values.every(Number.isFinite);

/** Turns the compact bundle file into profiles; a malformed row is skipped, never thrown on. */
export function decodeAutoEqBundle(file: AutoEqBundleFile): AutoEqBundle {
  const { schemaVersion, upstreamCommit, sources, rigs, forms } = file;
  const profiles = new Map<string, AutoEqProfile>();
  for (const row of schemaVersion === SUPPORTED_SCHEMA ? file.profiles : []) {
    const [name, sourceIndex, rigIndex, formIndex, preamp, ...gains] = row;
    const source = sources.at(Number(sourceIndex));
    const rig = rigs.at(Number(rigIndex));
    const form = AUTO_EQ_FORMS.find((known) => known === forms.at(Number(formIndex)));
    if (typeof name !== 'string' || !name || source === undefined || rig === undefined || !form) continue;
    if (typeof preamp !== 'number' || !isTenNumbers(gains)) continue;

    const id = `${form}|${name}`;
    if (profiles.has(id)) continue;
    const bands = gains.map((gain) => gain / 10);
    profiles.set(id, { id, name, source, rig, form, bands, preampDb: Math.min(0, preamp / 10), origin: 'bundled' });
  }
  return { upstreamCommit, profiles: [...profiles.values()] };
}

let bundlePromise: Promise<AutoEqBundle> | null = null;

/** Loads the built-in catalog once; a failed load can be retried. */
export function loadAutoEqBundle(): Promise<AutoEqBundle> {
  bundlePromise ??= import('../data/autoeq/bundle.json')
    .then((module) => decodeAutoEqBundle(module.default))
    .catch((error: unknown) => {
      bundlePromise = null;
      throw error;
    });
  return bundlePromise;
}
