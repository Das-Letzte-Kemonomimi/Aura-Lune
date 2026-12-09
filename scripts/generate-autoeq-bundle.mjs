#!/usr/bin/env node
// Generates src/data/autoeq/bundle.json: one best AutoEq FixedBandEQ profile per headphone model.
//
//   npm run autoeq:generate -- --repo /path/to/AutoEq            # local checkout (fast, reproducible)
//   npm run autoeq:generate -- --commit <sha>                    # download from raw.githubusercontent.com
//
// Options: --out <file>  --priority a,b,c  --limit <n>
//
// AutoEq (https://github.com/jaakkopasanen/AutoEq) is MIT licensed. The measurements behind
// each profile belong to their sources (oratory1990, crinacle, Rtings, ...); the bundle records
// the source of every profile so the app can credit it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'src/data/autoeq/bundle.json');
const RAW_BASE = 'https://raw.githubusercontent.com/jaakkopasanen/AutoEq';

/** Centre frequencies of the ten FixedBandEQ filters; the engine bands are the same ten. */
export const FIXED_BAND_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const MIN_GAIN_DB = -24;
const MAX_GAIN_DB = 12;
/** Peak filter Q of every FixedBandEQ band. */
const FIXED_BAND_Q = 1.41;

export const FORMS = ['over-ear', 'in-ear', 'earbud'];

/** Best measurement first. Sources not listed rank after these, alphabetically. */
export const DEFAULT_SOURCE_PRIORITY = [
  'oratory1990',
  'crinacle',
  'Rtings',
  'HypetheSonics',
  'Innerfidelity',
  'Super Review',
  'Headphone.com Legacy',
  'Hi End Portable',
];

/** Preferred measurement rigs per source, best first; others rank after these. */
const RIG_PRIORITY = ['GRAS 43AG-7', 'GRAS RA0045', 'Bruel & Kjaer 5128', '711', 'HMS II.3', 'Bruel & Kjaer 4620', 'EARS + 711'];

/**
 * Parses the text of a `FixedBandEQ.txt` file.
 * Returns `null` unless it holds a preamp and exactly the ten expected peak filters.
 * Gains beyond the engine range are clamped and counted in `clamped`.
 */
export function parseFixedBandEq(text) {
  const preampMatch = /^\s*Preamp:\s*(-?\d+(?:\.\d+)?)\s*dB\s*$/im.exec(text);
  if (!preampMatch) return null;

  const filters = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Filter\s*\d*:\s*ON\s+PK\s+Fc\s+(\d+(?:\.\d+)?)\s*Hz\s+Gain\s+(-?\d+(?:\.\d+)?)\s*dB\s+Q\s+(\d+(?:\.\d+)?)\s*$/i.exec(line);
    if (m) filters.push({ fc: Number(m[1]), gain: Number(m[2]), q: Number(m[3]) });
  }
  if (filters.length !== FIXED_BAND_FREQS.length) return null;

  let clamped = 0;
  const bands = [];
  for (let i = 0; i < filters.length; i++) {
    const filter = filters[i];
    if (filter.fc !== FIXED_BAND_FREQS[i] || Math.abs(filter.q - FIXED_BAND_Q) > 0.01) return null;
    if (!Number.isFinite(filter.gain)) return null;
    const gain = Math.min(MAX_GAIN_DB, Math.max(MIN_GAIN_DB, filter.gain));
    if (gain !== filter.gain) clamped += 1;
    bands.push(gain);
  }

  const preamp = Number(preampMatch[1]);
  if (!Number.isFinite(preamp)) return null;
  return { preampDb: Math.min(0, preamp), bands, clamped };
}

/**
 * Parses `results/INDEX.md`. Each entry is `- [Name](./source/dir/Name) by ...`; the source, form
 * and rig come from the path (the trailing text is unreliable).
 */
export function parseIndexMd(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^- \[(.*?)\]\(\.\/(.*)\) by /.exec(line);
    if (!m) continue;
    let relative;
    try {
      relative = decodeURIComponent(m[2]);
    } catch {
      continue;
    }
    const segments = relative.split('/');
    if (segments.length !== 3 || segments.some((s) => s === '' || s === '.' || s === '..')) continue;
    const [source, dir, name] = segments;
    const form = FORMS.find((f) => dir === f || dir.endsWith(` ${f}`));
    if (!form) continue;
    const rig = dir === form ? '' : dir.slice(0, -form.length - 1);
    entries.push({ name, source, dir, form, rig });
  }
  return entries;
}

const normalizeName = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '');

function rankOf(list, value) {
  const i = list.indexOf(value);
  return i === -1 ? list.length : i;
}

/** Keeps the best entry for each (form, model name) according to source, then rig, priority. */
export function pickBestEntries(entries, priority = DEFAULT_SOURCE_PRIORITY) {
  const best = new Map();
  const compare = (a, b) =>
    rankOf(priority, a.source) - rankOf(priority, b.source) ||
    (rankOf(priority, a.source) === priority.length ? a.source.localeCompare(b.source) : 0) ||
    rankOf(RIG_PRIORITY, a.rig) - rankOf(RIG_PRIORITY, b.rig) ||
    a.rig.localeCompare(b.rig);
  for (const entry of entries) {
    const key = `${entry.form}|${normalizeName(entry.name)}`;
    const current = best.get(key);
    if (!current || compare(entry, current) < 0) best.set(key, entry);
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.form.localeCompare(b.form));
}

const tenths = (value) => Math.round(value * 10);

/**
 * Compact bundle: one row per profile, `[name, sourceIndex, rigIndex, formIndex, preamp x10, ten gains x10]`.
 * Gains are stored in tenths of a dB because AutoEq files carry one decimal.
 */
export function encodeBundle(profiles, upstreamCommit) {
  const sources = [...new Set(profiles.map((p) => p.source))].sort((a, b) => a.localeCompare(b));
  const rigs = ['', ...[...new Set(profiles.map((p) => p.rig).filter(Boolean))].sort((a, b) => a.localeCompare(b))];
  return {
    schemaVersion: 1,
    license: 'AutoEq by Jaakko Pasanen, MIT. Measurements belong to their sources.',
    upstreamCommit,
    sources,
    rigs,
    forms: FORMS,
    profiles: profiles.map((p) => [
      p.name,
      sources.indexOf(p.source),
      rigs.indexOf(p.rig),
      FORMS.indexOf(p.form),
      tenths(p.preampDb),
      ...p.bands.map(tenths),
    ]),
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    args[arg.slice(2)] = value;
    i += 1;
  }
  return args;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function fetchText(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url);
    if (res.ok) return res.text();
    if (res.status === 404) return null;
    if (attempt === 3) throw new Error(`${res.status} for ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
  }
  return null;
}

const profilePath = (entry) => `${entry.source}/${entry.dir}/${entry.name}/${entry.name} FixedBandEQ.txt`;

export async function generate(args) {
  const out = path.resolve(args.out ?? DEFAULT_OUT);
  const priority = args.priority ? args.priority.split(',').map((s) => s.trim()) : DEFAULT_SOURCE_PRIORITY;
  const limit = args.limit ? Number(args.limit) : Infinity;
  if (!(limit > 0)) throw new Error('--limit must be a positive number');

  let readIndex;
  let readProfile;
  let commit;
  if (args.repo) {
    const repo = path.resolve(args.repo);
    commit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    readIndex = async () => fs.readFileSync(path.join(repo, 'results/INDEX.md'), 'utf8');
    readProfile = async (entry) => {
      const file = path.join(repo, 'results', profilePath(entry));
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    };
  } else {
    commit = args.commit;
    if (!commit || !/^[0-9a-f]{40}$/.test(commit)) throw new Error('Pass --repo <checkout> or --commit <40-hex sha>');
    const base = `${RAW_BASE}/${commit}/results`;
    readIndex = () => fetchText(`${base}/INDEX.md`);
    readProfile = (entry) => fetchText(`${base}/${profilePath(entry).split('/').map(encodeURIComponent).join('/')}`);
  }

  const indexText = await readIndex();
  if (!indexText) throw new Error('INDEX.md not found');
  const entries = parseIndexMd(indexText);
  const chosen = pickBestEntries(entries, priority);
  console.log(`Index: ${entries.length} entries, ${chosen.length} distinct models.`);

  const parsed = await mapWithConcurrency(chosen, 12, async (entry) => {
    const text = await readProfile(entry);
    return { entry, data: text ? parseFixedBandEq(text) : null };
  });

  const profiles = [];
  let skipped = 0;
  let clampedProfiles = 0;
  for (const { entry, data } of parsed) {
    if (!data) {
      skipped += 1;
      continue;
    }
    if (data.clamped > 0) clampedProfiles += 1;
    profiles.push({ ...entry, preampDb: data.preampDb, bands: data.bands });
  }
  const kept = profiles.slice(0, Number.isFinite(limit) ? limit : undefined);

  const bundle = encodeBundle(kept, commit);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const json = `${JSON.stringify(bundle)}\n`;
  fs.writeFileSync(out, json);
  console.log(
    `Wrote ${kept.length} profiles (${skipped} skipped, ${clampedProfiles} with a gain clamped to ${MAX_GAIN_DB} dB) ` +
      `to ${path.relative(ROOT, out)}: ${(Buffer.byteLength(json) / 1024).toFixed(0)} KB, upstream ${commit.slice(0, 7)}.`,
  );
  return bundle;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  generate(parseArgs(process.argv.slice(2))).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
