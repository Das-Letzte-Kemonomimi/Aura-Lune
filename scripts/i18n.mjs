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
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REFERENCE_LANG = 'en';
export const LABEL_BUDGET = 20;

export const NAV_KEYS = [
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

const UNTRANSLATED_ALLOWLIST = new Set([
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
]);

const ALLOWLIST_LOWER = new Set([...UNTRANSLATED_ALLOWLIST].map((t) => t.toLowerCase()));
const IGNORED_SRC_DIRS = new Set(['node_modules', 'target', 'dist', '.git']);

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const toPosix = (p) => p.split(path.sep).join('/');

/** Reads locale codes from `supportedLanguages` in `src/i18n.ts`, falling back to `src/locales/*.json`. */
export function readSupportedLanguages(root) {
  const i18nPath = path.join(root, 'src', 'i18n.ts');
  if (fs.existsSync(i18nPath)) {
    const src = fs.readFileSync(i18nPath, 'utf8');
    const blockMatch = /supportedLanguages\s*=\s*\[([\s\S]*?)\]\s*as\s*const/.exec(src);
    if (blockMatch) {
      const codes = [...blockMatch[1].matchAll(/code:\s*'([^']+)'/g)].map((m) => m[1]);
      if (codes.length > 0) return codes;
    }
  }
  const localesDir = path.join(root, 'src', 'locales');
  if (!fs.existsSync(localesDir)) return [];
  return fs
    .readdirSync(localesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
}

const localeFilePath = (root, lang) => path.join(root, 'src', 'locales', `${lang}.json`);

export function readLocale(root, lang) {
  return JSON.parse(fs.readFileSync(localeFilePath(root, lang), 'utf8'));
}

export function writeLocale(root, lang, data) {
  const file = localeFilePath(root, lang);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

/** Flattens nested plain objects into ordered `[dotPath, value]` leaf entries. */
export function flattenLeaves(obj, prefix = '') {
  const out = [];
  if (!isPlainObject(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      out.push([full, v]);
    } else if (isPlainObject(v)) {
      out.push(...flattenLeaves(v, full));
    }
  }
  return out;
}

/** Collects leaf entries and flags non-string/non-object nodes. */
function collectEntries(obj, prefix = '', leaves = new Map(), order = [], invalidTypes = []) {
  if (!isPlainObject(obj)) return { leaves, order, invalidTypes };
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      leaves.set(full, v);
      order.push(full);
    } else if (isPlainObject(v)) {
      collectEntries(v, full, leaves, order, invalidTypes);
    } else {
      invalidTypes.push(full);
    }
  }
  return { leaves, order, invalidTypes };
}

export function extractPlaceholders(str) {
  return [...str.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(',');
}

export function getByPath(obj, dotPath) {
  const parts = dotPath.split('.');
  let cur = obj;
  for (const part of parts) {
    if (!isPlainObject(cur) || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function setByPath(obj, dotPath, value) {
  const parts = dotPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!isPlainObject(cur[part])) {
      cur[part] = {};
    }
    cur = cur[part];
  }
  cur[parts[parts.length - 1]] = value;
}

/** Deletes a key or subtree at `dotPath`, pruning empty parent objects. Returns true if deleted. */
export function deleteByPath(obj, dotPath) {
  const parts = dotPath.split('.');
  const stack = [];
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!isPlainObject(cur) || !Object.hasOwn(cur, part)) return false;
    stack.push([cur, part]);
    cur = cur[part];
  }
  const leaf = parts[parts.length - 1];
  if (!isPlainObject(cur) || !Object.hasOwn(cur, leaf)) return false;
  delete cur[leaf];
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const [parent, key] = stack[i];
    if (isPlainObject(parent[key]) && Object.keys(parent[key]).length === 0) {
      delete parent[key];
    } else {
      break;
    }
  }
  return true;
}

/** Recursively reorders `target` keys to match `reference`. */
export function reorderLike(target, reference, { pruneStale = false, fillMissing = false } = {}) {
  const stats = { pruned: 0, filled: 0 };

  const walk = (tgt, ref) => {
    const out = {};
    for (const [k, refVal] of Object.entries(ref)) {
      if (Object.hasOwn(tgt, k)) {
        const tgtVal = tgt[k];
        if (isPlainObject(refVal) && isPlainObject(tgtVal)) {
          out[k] = walk(tgtVal, refVal);
        } else {
          out[k] = tgtVal;
        }
      } else if (fillMissing) {
        out[k] = structuredClone(refVal);
        stats.filled += isPlainObject(refVal) ? flattenLeaves(refVal).length : 1;
      }
    }
    for (const [k, tgtVal] of Object.entries(tgt)) {
      if (Object.hasOwn(ref, k)) continue;
      if (pruneStale) {
        stats.pruned += isPlainObject(tgtVal) ? flattenLeaves(tgtVal).length : 1;
      } else {
        out[k] = tgtVal;
      }
    }
    return out;
  };

  const result = walk(target, reference);
  return { result, stats };
}

function walkFrontendFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_SRC_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFrontendFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes('.test.') && !entry.name.includes('.spec.')) {
      out.push(full);
    }
  }
  return out;
}

/** Returns a Map of repo-relative POSIX path -> source text for non-test `.ts`/`.tsx` files under `src/`. */
export function collectFrontendSourceText(root) {
  const srcDir = path.join(root, 'src');
  const map = new Map();
  for (const file of walkFrontendFiles(srcDir)) {
    const rel = toPosix(path.relative(root, file));
    map.set(rel, fs.readFileSync(file, 'utf8'));
  }
  return map;
}

function findLeafReferences(sourceMap, dotPath) {
  const leaf = dotPath.split('.').pop();
  const matches = [];
  for (const [rel, content] of sourceMap) {
    if (content.includes(leaf)) matches.push(rel);
  }
  return matches.sort();
}

function isLabelBudgetKey(dotPath) {
  if (dotPath.startsWith('settings.nav.') && dotPath.split('.').length === 3) return true;
  if (dotPath.startsWith('nav.') && dotPath.split('.').length === 2) {
    return NAV_KEYS.includes(dotPath.slice('nav.'.length));
  }
  return false;
}

function isAllowlistedOrNonWord(text) {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (ALLOWLIST_LOWER.has(trimmed.toLowerCase())) return true;
  // Strip placeholders, digits, units, punctuation and whitespace; skip if nothing meaningful remains.
  const stripped = trimmed
    .replace(/\{\d+\}/g, '')
    .replace(/[0-9\s.,:;!?/\\()[\]{}<>+\-_=*&%$#@|~`"'"'"'—–·•…]/g, '');
  if (stripped.length < 3) return true;
  // Skip strings that consist solely of allowlisted terms and punctuation/digits.
  let residual = trimmed;
  for (const term of UNTRANSLATED_ALLOWLIST) {
    residual = residual.replaceAll(term, '');
  }
  residual = residual
    .replace(/\{\d+\}/g, '')
    .replace(/[0-9\s.,:;!?/\\()[\]{}<>+\-_=*&%$#@|~`"'"'"'—–·•…]/g, '');
  return residual.length < 3;
}

/** Counts how many keys are out of position relative to the reference order. */
function countOrderDrift(targetOrder, refOrder) {
  const refIndex = new Map(refOrder.map((k, i) => [k, i]));
  const shared = targetOrder.filter((k) => refIndex.has(k));
  const refShared = refOrder.filter((k) => shared.includes(k));
  let drifted = 0;
  for (let i = 0; i < shared.length; i += 1) {
    if (shared[i] !== refShared[i]) drifted += 1;
  }
  return drifted;
}

/** Audits all locale files against `en.json` and returns structured errors, warnings, and stats. */
export function auditI18n(root, { unused = false, untranslated = false } = {}) {
  const languages = readSupportedLanguages(root);
  const errors = [];
  const warnings = [];
  const stats = {
    languages,
    enLeafKeys: 0,
    orderDrift: {},
    unusedKeys: [],
    untranslated: {},
  };

  if (!languages.includes(REFERENCE_LANG)) {
    errors.push(`Reference locale '${REFERENCE_LANG}' not found.`);
    return { errors, warnings, stats };
  }

  const dicts = {};
  for (const lang of languages) {
    const file = localeFilePath(root, lang);
    if (!fs.existsSync(file)) {
      errors.push(`[${lang}] Missing locale file: src/locales/${lang}.json`);
      continue;
    }
    try {
      dicts[lang] = readLocale(root, lang);
    } catch (err) {
      errors.push(`[${lang}] Invalid JSON in src/locales/${lang}.json: ${err.message}`);
    }
  }

  if (!dicts[REFERENCE_LANG]) return { errors, warnings, stats };

  const enInfo = collectEntries(dicts[REFERENCE_LANG]);
  stats.enLeafKeys = enInfo.leaves.size;
  for (const bad of enInfo.invalidTypes) {
    errors.push(`[${REFERENCE_LANG}] Non-string/non-object value at '${bad}'`);
  }
  for (const [key, val] of enInfo.leaves) {
    if (val.trim().length === 0) {
      errors.push(`[${REFERENCE_LANG}] Empty string at '${key}'`);
    }
    if (isLabelBudgetKey(key) && val.length > LABEL_BUDGET) {
      errors.push(`[${REFERENCE_LANG}] Label '${key}' exceeds ${LABEL_BUDGET} chars (${val.length}): "${val}"`);
    }
  }

  for (const lang of languages) {
    if (lang === REFERENCE_LANG || !dicts[lang]) continue;
    const info = collectEntries(dicts[lang]);
    for (const bad of info.invalidTypes) {
      errors.push(`[${lang}] Non-string/non-object value at '${bad}'`);
    }
    for (const [enKey, enVal] of enInfo.leaves) {
      if (!info.leaves.has(enKey)) {
        errors.push(`[${lang}] Missing key '${enKey}'`);
        continue;
      }
      const val = info.leaves.get(enKey);
      if (val.trim().length === 0) {
        errors.push(`[${lang}] Empty string at '${enKey}'`);
      }
      const enPh = extractPlaceholders(enVal);
      const langPh = extractPlaceholders(val);
      if (enPh !== langPh) {
        errors.push(`[${lang}] Placeholder mismatch at '${enKey}': en {${enPh}} vs ${lang} {${langPh}}`);
      }
      if (isLabelBudgetKey(enKey) && val.length > LABEL_BUDGET) {
        errors.push(`[${lang}] Label '${enKey}' exceeds ${LABEL_BUDGET} chars (${val.length}): "${val}"`);
      }
    }
    for (const key of info.leaves.keys()) {
      if (!enInfo.leaves.has(key)) {
        errors.push(`[${lang}] Stale extra key '${key}'`);
      }
    }

    const driftCount = countOrderDrift(info.order, enInfo.order);
    if (driftCount > 0) {
      stats.orderDrift[lang] = driftCount;
      warnings.push(`[${lang}] Key order drifts from ${REFERENCE_LANG}.json (${driftCount} misplaced keys). Run: npm run i18n:sync`);
    }

    if (untranslated) {
      const same = [];
      for (const [enKey, enVal] of enInfo.leaves) {
        if (enVal.length < 6 || isAllowlistedOrNonWord(enVal)) continue;
        if (info.leaves.get(enKey) === enVal) same.push(enKey);
      }
      if (same.length > 0) {
        stats.untranslated[lang] = same;
        warnings.push(`[${lang}] ${same.length} string(s) (>= 6 chars) match ${REFERENCE_LANG}.json verbatim.`);
      }
    }
  }

  if (unused) {
    const sourceMap = collectFrontendSourceText(root);
    const allSrc = [...sourceMap.values()].join('\n');
    const unusedKeys = [];
    for (const key of enInfo.leaves.keys()) {
      const leaf = key.split('.').pop();
      if (!allSrc.includes(leaf)) unusedKeys.push(key);
    }
    stats.unusedKeys = unusedKeys;
    if (unusedKeys.length > 0) {
      warnings.push(`Found ${unusedKeys.length} candidate unused key(s) whose leaf name never appears in src/.`);
    }
  }

  return { errors, warnings, stats };
}

/** Reorders all non-reference locales to match `en.json` key order. */
export function syncI18n(root, { dryRun = false, pruneStale = false, fillMissing = false } = {}) {
  const languages = readSupportedLanguages(root);
  const enDict = readLocale(root, REFERENCE_LANG);
  const report = [];

  for (const lang of languages) {
    if (lang === REFERENCE_LANG) continue;
    const file = localeFilePath(root, lang);
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    const current = JSON.parse(raw);
    const { result, stats } = reorderLike(current, enDict, { pruneStale, fillMissing });
    const nextRaw = `${JSON.stringify(result, null, 2)}\n`;
    const changed = nextRaw !== raw;
    if (changed && !dryRun) {
      fs.writeFileSync(file, nextRaw, 'utf8');
    }
    report.push({ lang, changed, pruned: stats.pruned, filled: stats.filled });
  }
  return report;
}

/** Adds a nested key across all supported locales atomically after validation. */
export function addI18nKey(root, dotPath, valuesByLang, { fillEn = false, overwrite = false } = {}) {
  if (!dotPath || !dotPath.trim() || dotPath.split('.').some((s) => !s)) {
    throw new Error(`Invalid key path: "${dotPath}"`);
  }
  const languages = readSupportedLanguages(root);
  const enValue = valuesByLang[REFERENCE_LANG];
  if (typeof enValue !== 'string' || enValue.trim().length === 0) {
    throw new Error(`Missing required '${REFERENCE_LANG}' translation for '${dotPath}'.`);
  }

  const dicts = {};
  for (const lang of languages) {
    dicts[lang] = readLocale(root, lang);
  }
  if (!overwrite && getByPath(dicts[REFERENCE_LANG], dotPath) !== undefined) {
    throw new Error(`Key '${dotPath}' already exists in ${REFERENCE_LANG}.json (use --overwrite to replace).`);
  }

  const enPh = extractPlaceholders(enValue);
  const filledWithEn = [];
  const nextValues = {};
  const validationErrors = [];

  for (const lang of languages) {
    let val = valuesByLang[lang];
    if (val === undefined) {
      if (fillEn) {
        val = enValue;
        if (lang !== REFERENCE_LANG) filledWithEn.push(lang);
      } else {
        validationErrors.push(`[${lang}] Missing translation (pass --${lang} "..." or --fill-en).`);
        continue;
      }
    }
    if (typeof val !== 'string' || val.trim().length === 0) {
      validationErrors.push(`[${lang}] Translation must be a non-empty string.`);
      continue;
    }
    const ph = extractPlaceholders(val);
    if (ph !== enPh) {
      validationErrors.push(`[${lang}] Placeholder mismatch: en {${enPh}} vs ${lang} {${ph}}`);
    }
    if (isLabelBudgetKey(dotPath) && val.length > LABEL_BUDGET) {
      validationErrors.push(`[${lang}] Label '${dotPath}' exceeds ${LABEL_BUDGET} chars (${val.length}): "${val}"`);
    }
    nextValues[lang] = val;
  }

  if (validationErrors.length > 0) {
    throw new Error(`Validation failed for '${dotPath}':\n  ${validationErrors.join('\n  ')}`);
  }

  for (const lang of languages) {
    setByPath(dicts[lang], dotPath, nextValues[lang]);
    writeLocale(root, lang, dicts[lang]);
  }

  return { dotPath, languages, filledWithEn };
}

/** Renames a key or subtree across all supported locales in place. */
export function renameI18nKey(root, oldPath, newPath, { dryRun = false } = {}) {
  if (!oldPath || !newPath) {
    throw new Error('Both <old.dot.path> and <new.dot.path> are required.');
  }
  const languages = readSupportedLanguages(root);
  const dicts = {};
  for (const lang of languages) {
    dicts[lang] = readLocale(root, lang);
  }
  if (getByPath(dicts[REFERENCE_LANG], oldPath) === undefined) {
    throw new Error(`Key '${oldPath}' not found in ${REFERENCE_LANG}.json.`);
  }
  if (getByPath(dicts[REFERENCE_LANG], newPath) !== undefined) {
    throw new Error(`Target key '${newPath}' already exists in ${REFERENCE_LANG}.json.`);
  }

  const updated = [];
  for (const lang of languages) {
    const val = getByPath(dicts[lang], oldPath);
    if (val === undefined) continue;
    const renamed = renameObjectKeyOrder(dicts[lang], oldPath, newPath, val);
    if (!dryRun) writeLocale(root, lang, renamed);
    updated.push(lang);
  }

  const sourceMap = collectFrontendSourceText(root);
  const refs = findLeafReferences(sourceMap, oldPath);
  return { oldPath, newPath, updated, refs };
}

function renameObjectKeyOrder(obj, oldPath, newPath, value) {
  const oldParts = oldPath.split('.');
  const newParts = newPath.split('.');
  const sameParent =
    oldParts.length === newParts.length &&
    oldParts.slice(0, -1).every((seg, i) => seg === newParts[i]);

  if (sameParent) {
    const parentPath = oldParts.slice(0, -1);
    const oldLeaf = oldParts[oldParts.length - 1];
    const newLeaf = newParts[newParts.length - 1];
    const replaceIn = (node, depth) => {
      if (depth === parentPath.length) {
        const next = {};
        for (const [k, v] of Object.entries(node)) {
          if (k === oldLeaf) next[newLeaf] = value;
          else next[k] = v;
        }
        return next;
      }
      const key = parentPath[depth];
      return Object.fromEntries(
        Object.entries(node).map(([k, v]) => [k, k === key ? replaceIn(v, depth + 1) : v]),
      );
    };
    return replaceIn(obj, 0);
  }

  const clone = structuredClone(obj);
  deleteByPath(clone, oldPath);
  setByPath(clone, newPath, value);
  return clone;
}

/** Removes one or more keys across all supported locales, guarding against referenced keys. */
export function removeI18nKeys(root, paths, { dryRun = false, force = false } = {}) {
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new Error('Provide at least one key path to remove.');
  }
  const languages = readSupportedLanguages(root);
  const sourceMap = collectFrontendSourceText(root);
  const references = {};

  for (const dotPath of paths) {
    const refs = findLeafReferences(sourceMap, dotPath);
    if (refs.length > 0) references[dotPath] = refs;
  }

  if (!force && Object.keys(references).length > 0) {
    const lines = Object.entries(references).map(
      ([k, files]) => `  ${k} -> ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` (+${files.length - 5} more)` : ''}`,
    );
    throw new Error(`Refusing to remove referenced key(s) without --force:\n${lines.join('\n')}`);
  }

  const removedCounts = {};
  for (const lang of languages) {
    const dict = readLocale(root, lang);
    let count = 0;
    for (const dotPath of paths) {
      if (deleteByPath(dict, dotPath)) count += 1;
    }
    if (count > 0 && !dryRun) writeLocale(root, lang, dict);
    removedCounts[lang] = count;
  }

  return { paths, removedCounts, references };
}

function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--') && !['dry-run', 'prune-stale', 'fill-missing', 'unused', 'untranslated', 'strict', 'json', 'fill-en', 'overwrite', 'stdin', 'force'].includes(name)) {
      flags[name] = next;
      i += 1;
    } else {
      flags[name] = true;
    }
  }
  return { positionals, flags };
}

function printUsage() {
  console.log(`Usage:
  node scripts/i18n.mjs audit [--unused] [--untranslated] [--strict] [--json]
  node scripts/i18n.mjs sync [--dry-run] [--prune-stale] [--fill-missing]
  node scripts/i18n.mjs add <dot.path> --en "..." [--pl "..." ...] [--fill-en] [--overwrite] [--stdin]
  node scripts/i18n.mjs rename <old.dot.path> <new.dot.path> [--dry-run]
  node scripts/i18n.mjs remove <dot.path...> [--dry-run] [--force]`);
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    printUsage();
    process.exit(0);
  }

  const { positionals, flags } = parseCliArgs(rest);

  try {
    if (command === 'audit') {
      const result = auditI18n(root, {
        unused: Boolean(flags.unused),
        untranslated: Boolean(flags.untranslated),
      });
      if (flags.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`i18n audit: ${result.stats.languages.length} locales, ${result.stats.enLeafKeys} en keys`);
        for (const err of result.errors) console.error(`  ERROR: ${err}`);
        for (const warn of result.warnings) console.warn(`  WARN:  ${warn}`);
        if (flags.unused && result.stats.unusedKeys.length > 0) {
          console.log(`  Unused candidates (first 20): ${result.stats.unusedKeys.slice(0, 20).join(', ')}`);
        }
        if (flags.untranslated && Object.keys(result.stats.untranslated).length > 0) {
          for (const [lang, keys] of Object.entries(result.stats.untranslated)) {
            console.log(`  Untranslated [${lang}] (first 10): ${keys.slice(0, 10).join(', ')}`);
          }
        }
        if (result.errors.length === 0 && result.warnings.length === 0) {
          console.log('  All checks passed.');
        }
      }
      const failed = result.errors.length > 0 || (Boolean(flags.strict) && result.warnings.length > 0);
      process.exit(failed ? 1 : 0);
    }

    if (command === 'sync') {
      const report = syncI18n(root, {
        dryRun: Boolean(flags['dry-run']),
        pruneStale: Boolean(flags['prune-stale']),
        fillMissing: Boolean(flags['fill-missing']),
      });
      const verb = flags['dry-run'] ? 'Would update' : 'Updated';
      let changedCount = 0;
      for (const entry of report) {
        if (!entry.changed) continue;
        changedCount += 1;
        const extras = [];
        if (entry.pruned > 0) extras.push(`pruned ${entry.pruned}`);
        if (entry.filled > 0) extras.push(`filled ${entry.filled}`);
        console.log(`  ${verb} ${entry.lang}.json${extras.length ? ` (${extras.join(', ')})` : ''}`);
      }
      if (changedCount === 0) console.log('All locale files already match en.json key order.');
      process.exit(0);
    }

    if (command === 'add') {
      const dotPath = positionals[0];
      let values = {};
      if (flags.stdin) {
        const raw = fs.readFileSync(0, 'utf8').trim();
        values = raw ? JSON.parse(raw) : {};
      }
      const languages = readSupportedLanguages(root);
      for (const lang of languages) {
        if (typeof flags[lang] === 'string') values[lang] = flags[lang];
      }
      const res = addI18nKey(root, dotPath, values, {
        fillEn: Boolean(flags['fill-en']),
        overwrite: Boolean(flags.overwrite),
      });
      console.log(`Added '${res.dotPath}' across ${res.languages.length} locales.`);
      if (res.filledWithEn.length > 0) {
        console.log(`  Filled with English fallback (needs translation): ${res.filledWithEn.join(', ')}`);
      }
      process.exit(0);
    }

    if (command === 'rename') {
      const [oldPath, newPath] = positionals;
      const res = renameI18nKey(root, oldPath, newPath, { dryRun: Boolean(flags['dry-run']) });
      console.log(`${flags['dry-run'] ? 'Would rename' : 'Renamed'} '${res.oldPath}' -> '${res.newPath}' in ${res.updated.length} locales.`);
      if (res.refs.length > 0) {
        console.log(`  Frontend files referencing '${res.oldPath.split('.').pop()}':`);
        for (const f of res.refs) console.log(`    - ${f}`);
      }
      process.exit(0);
    }

    if (command === 'remove') {
      const res = removeI18nKeys(root, positionals, {
        dryRun: Boolean(flags['dry-run']),
        force: Boolean(flags.force),
      });
      console.log(`${flags['dry-run'] ? 'Would remove' : 'Removed'} ${res.paths.length} key(s) across ${Object.keys(res.removedCounts).length} locales.`);
      process.exit(0);
    }

    console.error(`Unknown subcommand: ${command}`);
    printUsage();
    process.exit(1);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
