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

export type AutoEqBands = [number, number, number, number, number, number, number, number, number, number];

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
  bands: AutoEqBands;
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

const BAND_COUNT = 10;
const ROW_LENGTH = 4 + 1 + BAND_COUNT;
const SUPPORTED_SCHEMA = 1;

const isIndex = (value: unknown, length: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length;

/** Turns the compact bundle file into profiles; a malformed row is skipped, never thrown on. */
export function decodeAutoEqBundle(file: AutoEqBundleFile): AutoEqBundle {
  if (file.schemaVersion !== SUPPORTED_SCHEMA) return { upstreamCommit: file.upstreamCommit ?? '', profiles: [] };

  const profiles: AutoEqProfile[] = [];
  const seen = new Set<string>();
  for (const row of file.profiles) {
    if (row.length !== ROW_LENGTH) continue;
    const [name, sourceIdx, rigIdx, formIdx, preamp, ...gains] = row;
    if (typeof name !== 'string' || name === '') continue;
    if (!isIndex(sourceIdx, file.sources.length) || !isIndex(rigIdx, file.rigs.length)) continue;
    const form = isIndex(formIdx, file.forms.length) ? file.forms[formIdx] : undefined;
    if (!(AUTO_EQ_FORMS as readonly string[]).includes(form ?? '')) continue;
    if (typeof preamp !== 'number' || !gains.every((g) => typeof g === 'number' && Number.isFinite(g))) continue;

    const id = `${form}|${name}`;
    if (seen.has(id)) continue;
    seen.add(id);
    profiles.push({
      id,
      name,
      source: file.sources[sourceIdx],
      rig: file.rigs[rigIdx],
      form: form as AutoEqForm,
      bands: (gains as number[]).map((g) => g / 10) as AutoEqBands,
      preampDb: Math.min(0, preamp / 10),
      origin: 'bundled',
    });
  }
  return { upstreamCommit: file.upstreamCommit, profiles };
}

let bundlePromise: Promise<AutoEqBundle> | null = null;

/** Loads the built-in catalog once; a failed load can be retried. */
export function loadAutoEqBundle(): Promise<AutoEqBundle> {
  if (!bundlePromise) {
    bundlePromise = import('../data/autoeq/bundle.json')
      .then((module) => decodeAutoEqBundle(module.default as unknown as AutoEqBundleFile))
      .catch((error: unknown) => {
        bundlePromise = null;
        throw error;
      });
  }
  return bundlePromise;
}
