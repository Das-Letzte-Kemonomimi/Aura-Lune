#!/usr/bin/env node
// Multi-locale i18n CLI for Aura-Lune (`src/locales/*.json`).
//
// Usage:
//   npm run i18n:audit -- [--unused] [--untranslated] [--strict] [--json]
//   npm run i18n:sync -- [--dry-run] [--prune-stale] [--fill-missing]
//   npm run i18n -- add <dot.path> --en "..." [--pl "..." ...] [--fill-en] [--overwrite] [--stdin]
//   npm run i18n -- rename <old.dot.path> <new.dot.path> [--dry-run]
//   npm run i18n -- remove <dot.path...> [--dry-run] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, frontendSources, isMain, isRecord, runCli } from './lib/cli.mjs';

const REFERENCE_LANG = 'en';
const LABEL_BUDGET = 20;

const NAV_KEYS = [
  'nowPlaying',
  'library',
  'playlists',
  'search',
  'stemProjects',
  'radio',
  'dsp',
  'export',
  'stats',
  'downloads',
  'recap',
  'keyBpmBtn',
  'analysisBtn',
  'harmonicDj',
  'lyrics',
  'desktopLrc',
  'effects',
  'soundscape',
  'miniPlayer',
  'queue',
];

const UNTRANSLATED_ALLOWLIST = [
  'ReplayGain',
  'PipeWire',
  'AutoEQ',
  'MusicBrainz',
  'ListenBrainz',
  'Last.fm',
  'Camelot',
  'EqualizerAPO',
  'Navidrome',
  'Jellyfin',
  'YouTube',
  'Discord',
  'AppImage',
  'Flatpak',
  'GStreamer',
  'Rubber Band',
  'SoundTouch',
  'LUFS',
  'dBFS',
  'FLAC',
  'Opus',
  'MPRIS',
  'Bit-Perfect',
  'LRCLIB',
  'HPSS',
  'Aura-Lune',
  'Auralune',
  'Hi-Fi',
  'VFD',
  'MIDI',
  'WAV',
  'MP3',
  'CUE',
  'M3U8',
  'yt-dlp',
  'Deno',
];

const ALLOWLIST_LOWER = new Set(UNTRANSLATED_ALLOWLIST.map((term) => term.toLowerCase()));
const PLACEHOLDERS_AND_SYMBOLS = /\{\d+\}|[0-9\s.,:;!?/\\()[\]{}<>+\-_=*&%$#@|~`"'—–·•…]/g;

/** Reads locale codes from `supportedLanguages` in `src/i18n.ts`, falling back to `src/locales/*.json`. */
export function readSupportedLanguages(root) {
  const source = path.join(root, 'src', 'i18n.ts');
  const text = fs.existsSync(source) ? fs.readFileSync(source, 'utf8') : '';
  const list = /supportedLanguages\s*=\s*\[([\s\S]*?)\]\s*as\s*const/.exec(text)?.[1] ?? '';
  const codes = [...list.matchAll(/code:\s*'([^']+)'/g)].map((match) => match[1]);
  if (codes.length > 0) return codes;
  return fs
    .globSync('*.json', { cwd: path.join(root, 'src', 'locales') })
    .map((file) => path.basename(file, '.json'))
    .sort();
}

const localeFilePath = (root, lang) => path.join(root, 'src', 'locales', `${lang}.json`);

export const readLocale = (root, lang) => JSON.parse(fs.readFileSync(localeFilePath(root, lang), 'utf8'));

const readAllLocales = (root) =>
  Object.fromEntries(readSupportedLanguages(root).map((lang) => [lang, readLocale(root, lang)]));

const serialize = (dict) => `${JSON.stringify(dict, null, 2)}\n`;

export function writeLocale(root, lang, dict) {
  const file = localeFilePath(root, lang);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, serialize(dict), 'utf8');
}

/** `[dotPath, value]` of every leaf, in file order. */
const flattenLeaves = (dict, prefix = '') =>
  Object.entries(dict).flatMap(([key, value]) =>
    isRecord(value) ? flattenLeaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]],
  );

const countLeaves = (value) => (isRecord(value) ? flattenLeaves(value).length : 1);

const leafName = (dotPath) => dotPath.split('.').at(-1);

const placeholders = (text) => [...String(text).matchAll(/\{(\d+)\}/g)].map((match) => match[1]).sort().join(',');

const getByPath = (dict, dotPath) =>
  dotPath.split('.').reduce((node, key) => (isRecord(node) && Object.hasOwn(node, key) ? node[key] : undefined), dict);

function setByPath(dict, dotPath, value) {
  const keys = dotPath.split('.');
  const leaf = keys.pop();
  let node = dict;
  for (const [depth, key] of keys.entries()) {
    node[key] ??= {};
    if (!isRecord(node[key])) {
      throw new Error(`'${keys.slice(0, depth + 1).join('.')}' is a text, so it cannot hold '${dotPath}'.`);
    }
    node = node[key];
  }
  node[leaf] = value;
}

/** Deletes a key or subtree and the parents it leaves empty. Returns whether it was there. */
function deleteByPath(dict, dotPath) {
  const [key, ...rest] = dotPath.split('.');
  if (!isRecord(dict) || !Object.hasOwn(dict, key)) return false;
  if (rest.length === 0) return delete dict[key];
  const deleted = deleteByPath(dict[key], rest.join('.'));
  if (deleted && Object.keys(dict[key]).length === 0) delete dict[key];
  return deleted;
}

/** Recursively reorders `target` keys to match `reference`. */
function reorderLike(target, reference, { pruneStale, fillMissing }) {
  const stats = { pruned: 0, filled: 0 };
  const walk = (tgt, ref) => {
    const out = {};
    for (const [key, refValue] of Object.entries(ref)) {
      if (Object.hasOwn(tgt, key)) {
        out[key] = isRecord(refValue) && isRecord(tgt[key]) ? walk(tgt[key], refValue) : tgt[key];
      } else if (fillMissing) {
        out[key] = refValue;
        stats.filled += countLeaves(refValue);
      }
    }
    for (const [key, value] of Object.entries(tgt)) {
      if (Object.hasOwn(ref, key)) continue;
      if (pruneStale) stats.pruned += countLeaves(value);
      else out[key] = value;
    }
    return out;
  };
  return { result: walk(target, reference), stats };
}

const findLeafReferences = (sources, dotPath) =>
  sources.filter(({ text }) => text.includes(leafName(dotPath))).map(({ rel }) => rel);

/** Labels of the navigation rails, which have room for `LABEL_BUDGET` characters. */
const isLabelBudgetKey = (dotPath) =>
  /^settings\.nav\.[^.]+$/.test(dotPath) || NAV_KEYS.some((key) => dotPath === `nav.${key}`);

/** Whether a text has fewer than three letters besides product names, numbers and punctuation. */
function needsNoTranslation(text) {
  if (ALLOWLIST_LOWER.has(text.trim().toLowerCase())) return true;
  const rest = UNTRANSLATED_ALLOWLIST.reduce((left, term) => left.replaceAll(term, ''), text);
  return rest.replace(PLACEHOLDERS_AND_SYMBOLS, '').length < 3;
}

/** How many of the keys both locales have are at another position than in the reference. */
function countOrderDrift(texts, enTexts) {
  const expected = [...enTexts.keys()].filter((key) => texts.has(key));
  return [...texts.keys()].filter((key) => enTexts.has(key)).filter((key, i) => key !== expected[i]).length;
}

/** What is wrong with one text, compared with the text of the reference locale. */
function textErrors(lang, key, text, enText) {
  if (typeof text !== 'string') return [`[${lang}] Non-string/non-object value at '${key}'`];
  const errors = [];
  if (!text.trim()) errors.push(`[${lang}] Empty string at '${key}'`);
  const expected = placeholders(enText);
  const actual = placeholders(text);
  if (expected !== actual) {
    errors.push(`[${lang}] Placeholder mismatch at '${key}': en {${expected}} vs ${lang} {${actual}}`);
  }
  if (isLabelBudgetKey(key) && text.length > LABEL_BUDGET) {
    errors.push(`[${lang}] Label '${key}' exceeds ${LABEL_BUDGET} chars (${text.length}): "${text}"`);
  }
  return errors;
}

const localeErrors = (lang, texts, enTexts) => [
  ...[...enTexts].flatMap(([key, enText]) =>
    texts.has(key) ? textErrors(lang, key, texts.get(key), enText) : [`[${lang}] Missing key '${key}'`],
  ),
  ...[...texts.keys()].filter((key) => !enTexts.has(key)).map((key) => `[${lang}] Stale extra key '${key}'`),
];

/** Texts by key of every locale that can be read; `errors` gets the others. */
function readTexts(root, languages, errors) {
  const texts = new Map();
  for (const lang of languages) {
    if (!fs.existsSync(localeFilePath(root, lang))) {
      errors.push(`[${lang}] Missing locale file: src/locales/${lang}.json`);
      continue;
    }
    try {
      texts.set(lang, new Map(flattenLeaves(readLocale(root, lang))));
    } catch (e) {
      errors.push(`[${lang}] Invalid JSON in src/locales/${lang}.json: ${e.message}`);
    }
  }
  return texts;
}

/** Audits all locale files against `en.json` and returns structured errors, warnings, and stats. */
export function auditI18n(root, { unused = false, untranslated = false } = {}) {
  const languages = readSupportedLanguages(root);
  const errors = [];
  const warnings = [];
  const stats = { languages, enLeafKeys: 0, orderDrift: {}, unusedKeys: [], untranslated: {} };

  if (!languages.includes(REFERENCE_LANG)) errors.push(`Reference locale '${REFERENCE_LANG}' not found.`);
  const locales = readTexts(root, languages, errors);
  const enTexts = locales.get(REFERENCE_LANG);
  if (!enTexts) return { errors, warnings, stats };
  stats.enLeafKeys = enTexts.size;

  for (const [lang, texts] of locales) {
    errors.push(...localeErrors(lang, texts, enTexts));
    if (lang === REFERENCE_LANG) continue;

    const drift = countOrderDrift(texts, enTexts);
    if (drift > 0) {
      stats.orderDrift[lang] = drift;
      warnings.push(`[${lang}] Key order drifts from ${REFERENCE_LANG}.json (${drift} misplaced keys). Run: npm run i18n:sync`);
    }
    const same = [...enTexts]
      .filter(([key, text]) => untranslated && text === texts.get(key) && text.length >= 6 && !needsNoTranslation(text))
      .map(([key]) => key);
    if (same.length > 0) {
      stats.untranslated[lang] = same;
      warnings.push(`[${lang}] ${same.length} string(s) (>= 6 chars) match ${REFERENCE_LANG}.json verbatim.`);
    }
  }

  if (unused) {
    const sources = frontendSources(root);
    stats.unusedKeys = [...enTexts.keys()].filter((key) => findLeafReferences(sources, key).length === 0);
    if (stats.unusedKeys.length > 0) {
      warnings.push(`Found ${stats.unusedKeys.length} candidate unused key(s) whose leaf name never appears in src/.`);
    }
  }
  return { errors, warnings, stats };
}

/** Reorders all non-reference locales to match `en.json` key order. */
export function syncI18n(root, { dryRun = false, pruneStale = false, fillMissing = false } = {}) {
  const enDict = readLocale(root, REFERENCE_LANG);
  return readSupportedLanguages(root)
    .filter((lang) => lang !== REFERENCE_LANG && fs.existsSync(localeFilePath(root, lang)))
    .map((lang) => {
      const raw = fs.readFileSync(localeFilePath(root, lang), 'utf8');
      const { result, stats } = reorderLike(JSON.parse(raw), enDict, { pruneStale, fillMissing });
      const changed = serialize(result) !== raw;
      if (changed && !dryRun) writeLocale(root, lang, result);
      return { lang, changed, ...stats };
    });
}

/** Adds a nested key across all supported locales atomically after validation. */
export function addI18nKey(root, dotPath, valuesByLang, { fillEn = false, overwrite = false } = {}) {
  if (!dotPath?.trim() || dotPath.split('.').includes('')) throw new Error(`Invalid key path: "${dotPath}"`);
  const enText = valuesByLang[REFERENCE_LANG];
  if (typeof enText !== 'string' || !enText.trim()) {
    throw new Error(`Missing required '${REFERENCE_LANG}' translation for '${dotPath}'.`);
  }
  const dicts = readAllLocales(root);
  const languages = Object.keys(dicts);
  if (!overwrite && getByPath(dicts[REFERENCE_LANG], dotPath) !== undefined) {
    throw new Error(`Key '${dotPath}' already exists in ${REFERENCE_LANG}.json (use --overwrite to replace).`);
  }

  const missing = languages.filter((lang) => valuesByLang[lang] === undefined);
  const errors = languages.flatMap((lang) => {
    if (!missing.includes(lang)) return textErrors(lang, dotPath, valuesByLang[lang], enText);
    return fillEn ? [] : [`[${lang}] Missing translation (pass --${lang} "..." or --fill-en).`];
  });
  if (errors.length > 0) throw new Error(`Validation failed for '${dotPath}':\n  ${errors.join('\n  ')}`);

  for (const lang of languages) setByPath(dicts[lang], dotPath, valuesByLang[lang] ?? enText);
  for (const lang of languages) writeLocale(root, lang, dicts[lang]);
  return { dotPath, languages, filledWithEn: missing };
}

/** Moves a value. A rename within the same parent keeps its place in the file. */
function moveKey(dict, oldPath, newPath, value) {
  const parentOf = (dotPath) => dotPath.split('.').slice(0, -1).join('.');
  if (parentOf(oldPath) !== parentOf(newPath)) {
    deleteByPath(dict, oldPath);
    setByPath(dict, newPath, value);
    return;
  }
  const parent = parentOf(oldPath) ? getByPath(dict, parentOf(oldPath)) : dict;
  const entries = Object.entries(parent);
  for (const [key] of entries) delete parent[key];
  for (const [key, old] of entries) parent[key === leafName(oldPath) ? leafName(newPath) : key] = old;
}

/** Renames a key or subtree across all supported locales in place. */
export function renameI18nKey(root, oldPath, newPath, { dryRun = false } = {}) {
  if (!oldPath || !newPath) throw new Error('Both <old.dot.path> and <new.dot.path> are required.');
  const dicts = readAllLocales(root);
  if (getByPath(dicts[REFERENCE_LANG], oldPath) === undefined) {
    throw new Error(`Key '${oldPath}' not found in ${REFERENCE_LANG}.json.`);
  }
  if (getByPath(dicts[REFERENCE_LANG], newPath) !== undefined) {
    throw new Error(`Target key '${newPath}' already exists in ${REFERENCE_LANG}.json.`);
  }
  const updated = Object.keys(dicts).filter((lang) => getByPath(dicts[lang], oldPath) !== undefined);
  for (const lang of updated) moveKey(dicts[lang], oldPath, newPath, getByPath(dicts[lang], oldPath));
  if (!dryRun) for (const lang of updated) writeLocale(root, lang, dicts[lang]);
  return { oldPath, newPath, updated, refs: findLeafReferences(frontendSources(root), oldPath) };
}

/** Removes one or more keys across all supported locales, guarding against referenced keys. */
export function removeI18nKeys(root, paths, { dryRun = false, force = false } = {}) {
  if (paths.length === 0) throw new Error('Provide at least one key path to remove.');
  const sources = frontendSources(root);
  const referenced = paths
    .map((dotPath) => [dotPath, findLeafReferences(sources, dotPath)])
    .filter(([, files]) => files.length > 0);
  if (!force && referenced.length > 0) {
    const lines = referenced.map(([dotPath, files]) => {
      const more = files.length > 5 ? ` (+${files.length - 5} more)` : '';
      return `  ${dotPath} -> ${files.slice(0, 5).join(', ')}${more}`;
    });
    throw new Error(`Refusing to remove referenced key(s) without --force:\n${lines.join('\n')}`);
  }

  const languages = readSupportedLanguages(root);
  for (const lang of languages) {
    const dict = readLocale(root, lang);
    const removed = paths.filter((dotPath) => deleteByPath(dict, dotPath));
    if (removed.length > 0 && !dryRun) writeLocale(root, lang, dict);
  }
  return { paths, languages };
}

function runAudit({ flags }) {
  const result = auditI18n(ROOT, flags);
  const { errors, warnings, stats } = result;
  const passed = errors.length === 0 && !(flags.strict && warnings.length > 0);
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return passed;
  }
  console.log(`i18n audit: ${stats.languages.length} locales, ${stats.enLeafKeys} en keys`);
  for (const error of errors) console.error(`  ERROR: ${error}`);
  for (const warning of warnings) console.warn(`  WARN:  ${warning}`);
  if (stats.unusedKeys.length > 0) {
    console.log(`  Unused candidates (first 20): ${stats.unusedKeys.slice(0, 20).join(', ')}`);
  }
  for (const [lang, keys] of Object.entries(stats.untranslated)) {
    console.log(`  Untranslated [${lang}] (first 10): ${keys.slice(0, 10).join(', ')}`);
  }
  if (errors.length === 0 && warnings.length === 0) console.log('  All checks passed.');
  return passed;
}

function runSync({ flags }) {
  const dryRun = flags['dry-run'];
  const report = syncI18n(ROOT, { dryRun, pruneStale: flags['prune-stale'], fillMissing: flags['fill-missing'] });
  const changed = report.filter((entry) => entry.changed);
  for (const { lang, pruned, filled } of changed) {
    const extras = [pruned > 0 && `pruned ${pruned}`, filled > 0 && `filled ${filled}`].filter(Boolean).join(', ');
    console.log(`  ${dryRun ? 'Would update' : 'Updated'} ${lang}.json${extras && ` (${extras})`}`);
  }
  if (changed.length === 0) console.log('All locale files already match en.json key order.');
}

function runAdd({ flags: { stdin, overwrite, 'fill-en': fillEn, ...texts }, positionals: [dotPath] }) {
  const piped = stdin ? JSON.parse(fs.readFileSync(0, 'utf8').trim() || '{}') : {};
  const { languages, filledWithEn } = addI18nKey(ROOT, dotPath, { ...piped, ...texts }, { fillEn, overwrite });
  console.log(`Added '${dotPath}' across ${languages.length} locales.`);
  if (filledWithEn.length > 0) {
    console.log(`  Filled with English fallback (needs translation): ${filledWithEn.join(', ')}`);
  }
}

function runRename({ flags, positionals: [oldPath, newPath] }) {
  const dryRun = flags['dry-run'];
  const { updated, refs } = renameI18nKey(ROOT, oldPath, newPath, { dryRun });
  console.log(`${dryRun ? 'Would rename' : 'Renamed'} '${oldPath}' -> '${newPath}' in ${updated.length} locales.`);
  if (refs.length > 0) console.log(`  Frontend files referencing '${leafName(oldPath)}':`);
  for (const file of refs) console.log(`    - ${file}`);
}

function runRemove({ flags, positionals }) {
  const dryRun = flags['dry-run'];
  const { paths, languages } = removeI18nKeys(ROOT, positionals, { dryRun, force: flags.force });
  console.log(`${dryRun ? 'Would remove' : 'Removed'} ${paths.length} key(s) across ${languages.length} locales.`);
}

const COMMANDS = {
  audit: { switches: ['unused', 'untranslated', 'strict', 'json'], run: runAudit },
  sync: { switches: ['dry-run', 'prune-stale', 'fill-missing'], run: runSync },
  add: {
    switches: ['fill-en', 'overwrite', 'stdin'],
    get values() {
      return readSupportedLanguages(ROOT);
    },
    run: runAdd,
  },
  rename: { switches: ['dry-run'], run: runRename },
  remove: { switches: ['dry-run', 'force'], run: runRemove },
};

const USAGE = `Usage:
  node scripts/i18n.mjs audit [--unused] [--untranslated] [--strict] [--json]
  node scripts/i18n.mjs sync [--dry-run] [--prune-stale] [--fill-missing]
  node scripts/i18n.mjs add <dot.path> --en "..." [--pl "..." ...] [--fill-en] [--overwrite] [--stdin]
  node scripts/i18n.mjs rename <old.dot.path> <new.dot.path> [--dry-run]
  node scripts/i18n.mjs remove <dot.path...> [--dry-run] [--force]`;

if (isMain(import.meta)) runCli({ commands: COMMANDS, usage: USAGE, fallback: '--help', unknownExitCode: 1 });
