#!/usr/bin/env node
// Changelog commands. The files live in `src/data/changelog/`; see `changelog-store.mjs`.
//
//   npm run changelog:validate               Check every file: schema, en/pl parity, plain wording
//   npm run changelog:add -- ...             Add a note to `unreleased.json`
//   npm run changelog:promote -- X.Y.Z "..." Turn the unreleased notes into `releases/X.Y.Z.json`
//   node scripts/changelog.mjs notes <ver> <codename|date|notes>
//   node scripts/changelog.mjs check-release <ver>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_AUTHOR,
  RELEASES_DIR,
  SECTIONS,
  UNRELEASED_PATH,
  compareSemver,
  emptyNotes,
  hasNotes,
  parseSemver,
  readReleaseFiles,
  readReleases,
  readUnreleased,
  releasePath,
  writeRelease,
  writeUnreleased,
} from './changelog-store.mjs';

/** Release notes ship in these languages only; every other UI language shows `en`. */
export const LANGUAGES = ['en', 'pl'];
const RELEASE_FIELDS = ['version', 'codename', 'date', 'author', ...SECTIONS];

const TECHNICAL_PATTERNS = [
  { label: 'internal source filename', re: /\b[A-Za-z0-9_-]+\.(rs|tsx|ts|mjs|sh|ya?ml)\b/g },
  { label: 'Rust module path (::)', re: /\b[a-z_][a-z0-9_]*::[A-Za-z0-9_]+/g },
  { label: 'repo directory path', re: /\b(src-tauri|crates|tests)\/[A-Za-z0-9_./-]+/g },
  { label: 'internal hook/symbol identifier', re: /\buse[A-Z][A-Za-z0-9]{4,}\b/g },
  { label: 'IPC/internal tooling jargon', re: /\b(IPC|CSP|SQLx|clippy|oxlint|rustfmt|vitest)\b/g },
];

export function todayIsoDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** Flags overly technical phrasing that should be simplified for non-technical listeners. */
export function humanizeWarnings(item) {
  const warnings = [];
  for (const lang of LANGUAGES) {
    const text = item?.[lang];
    if (typeof text !== 'string') continue;
    for (const { label, re } of TECHNICAL_PATTERNS) {
      re.lastIndex = 0;
      const match = re.exec(text);
      if (match) {
        warnings.push(`[${lang}] Mentions ${label} ("${match[0]}") — simplify for everyday listeners if possible.`);
      }
    }
  }
  return warnings;
}

function isRealDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Checks the added/changed/fixed lists that a release and `unreleased.json` share. */
function noteErrors(file, notes) {
  const errors = [];
  for (const section of SECTIONS) {
    const items = notes[section];
    if (items === undefined) continue;
    if (!Array.isArray(items)) {
      errors.push(`${file}: '${section}' must be an array.`);
      continue;
    }
    items.forEach((item, idx) => {
      const label = `${file}: ${section}[${idx}]`;
      if (!isObject(item)) {
        errors.push(`${label} must be an object with en and pl texts.`);
        return;
      }
      for (const lang of LANGUAGES) {
        if (typeof item[lang] !== 'string' || item[lang].trim().length === 0) {
          errors.push(`${label} is missing its '${lang}' text.`);
        }
      }
      for (const key of Object.keys(item)) {
        if (!LANGUAGES.includes(key)) {
          errors.push(`${label} has an unsupported language '${key}' (only ${LANGUAGES.join(', ')}).`);
        }
      }
    });
  }
  return errors;
}

function unknownFieldErrors(file, value, allowed) {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => `${file}: unknown field '${key}'.`);
}

function releaseErrors(file, release) {
  if (!isObject(release)) return [`${file}: must be an object.`];
  const errors = [...unknownFieldErrors(file, release, RELEASE_FIELDS), ...noteErrors(file, release)];
  if (typeof release.version !== 'string' || !parseSemver(release.version)) {
    errors.push(`${file}: 'version' must be X.Y.Z.`);
  } else if (file !== releasePath(release.version)) {
    errors.push(`${file}: file name does not match version '${release.version}'.`);
  }
  if (typeof release.date !== 'string' || !isRealDate(release.date)) {
    errors.push(`${file}: 'date' must be a real date in YYYY-MM-DD format.`);
  }
  if (typeof release.author !== 'string' || release.author.trim().length === 0) {
    errors.push(`${file}: missing 'author'.`);
  }
  if (release.codename !== undefined && (typeof release.codename !== 'string' || !release.codename.trim())) {
    errors.push(`${file}: 'codename' must be a non-empty string when present.`);
  }
  if (!hasNotes(release)) errors.push(`${file}: has no notes.`);
  return errors;
}

/**
 * Validates the unreleased notes and the release files (`{ file, release }`). Only unreleased notes
 * are checked for technical wording: shipped ones stay as they were published.
 */
export function validateChangelog({ unreleased, releaseFiles }) {
  const errors = releaseFiles.flatMap(({ file, release }) => releaseErrors(file, release));
  if (releaseFiles.length === 0) errors.push(`${RELEASES_DIR}: has no releases.`);
  if (!isObject(unreleased)) {
    return { errors: [...errors, `${UNRELEASED_PATH}: must be an object.`], warnings: [] };
  }
  errors.push(
    ...unknownFieldErrors(UNRELEASED_PATH, unreleased, SECTIONS),
    ...noteErrors(UNRELEASED_PATH, unreleased),
  );
  const warnings = SECTIONS.flatMap((section) =>
    (Array.isArray(unreleased[section]) ? unreleased[section] : []).flatMap((item, idx) =>
      humanizeWarnings(item).map((warning) => `${UNRELEASED_PATH}: ${section}[${idx}] ${warning}`),
    ),
  );
  return { errors, warnings };
}

/** Returns the unreleased notes with `item` added to `section`; an identical note is not repeated. */
export function addNote(unreleased, { section, item }) {
  if (!SECTIONS.includes(section)) {
    throw new Error(`Invalid section "${section}". Expected one of: ${SECTIONS.join(', ')}.`);
  }
  const note = {};
  for (const lang of LANGUAGES) {
    const text = typeof item?.[lang] === 'string' ? item[lang].trim() : '';
    if (!text) throw new Error(`Missing or empty "${lang}" translation in changelog item.`);
    note[lang] = text;
  }
  const next = { ...emptyNotes(), ...unreleased };
  if (next[section].some(({ en, pl }) => en === note.en && pl === note.pl)) return next;
  return { ...next, [section]: [...next[section], note] };
}

/** Builds the release that ships the unreleased notes. `releases` is every earlier one, newest first. */
export function buildRelease(
  { unreleased, releases },
  { version, codename, date = todayIsoDate(), author = DEFAULT_AUTHOR },
) {
  if (!parseSemver(version)) throw new Error(`Invalid release version "${version}" (expected X.Y.Z).`);
  if (!hasNotes(unreleased)) throw new Error(`${UNRELEASED_PATH} has no notes to release.`);
  const latest = releases[0]?.version;
  if (latest && compareSemver(version, latest) <= 0) {
    throw new Error(`Release ${version} must be newer than ${latest}.`);
  }
  const name = typeof codename === 'string' ? codename.trim() : '';
  const release = { version, ...(name ? { codename: name } : {}), date, author };
  for (const section of SECTIONS) {
    if (unreleased[section]?.length > 0) release[section] = unreleased[section];
  }
  const errors = releaseErrors(releasePath(version), release);
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return release;
}

/** Writes the unreleased notes to their release file and empties `unreleased.json`. */
export function promoteUnreleased(root, options) {
  const release = buildRelease({ unreleased: readUnreleased(root), releases: readReleases(root) }, options);
  writeRelease(root, release);
  writeUnreleased(root, emptyNotes());
  return release;
}

/** Problems that keep `version` from being published; empty when its notes are in place. */
export function releaseReadinessErrors({ unreleased, releases }, version) {
  const errors = [];
  if (releases[0]?.version !== version) {
    errors.push(`${RELEASES_DIR}: newest release is "${releases[0]?.version}", expected "${version}".`);
  }
  if (hasNotes(unreleased)) {
    errors.push(`${UNRELEASED_PATH}: still has notes that are not part of ${version}.`);
  }
  return errors;
}

/** Renders a single release's bullets as clean Markdown release notes. */
export function formatReleaseNotes(release, lang = 'en') {
  const headings = {
    added: '### ✨ Added',
    changed: '### 🔄 Changed',
    fixed: '### 🛠️ Fixed',
  };
  const blocks = [];
  for (const sec of SECTIONS) {
    const items = release?.[sec];
    if (!Array.isArray(items) || items.length === 0) continue;
    const lines = items.map((it) => `- ${it[lang] || it.en || it.pl}`);
    blocks.push(`${headings[sec]}\n${lines.join('\n')}`);
  }
  return blocks.join('\n\n');
}

/** Extracts `codename`, `date`, or `notes` for a specific version. */
export function extractReleaseField(releases, version, field, lang = 'en') {
  const rel = releases.find((r) => r.version === version);
  if (!rel) {
    throw new Error(`Version "${version}" not found in ${RELEASES_DIR}.`);
  }
  switch (field) {
    case 'codename':
      return rel.codename ?? '';
    case 'date':
      return rel.date;
    case 'notes':
      return formatReleaseNotes(rel, lang);
    default:
      throw new Error(`Unknown field "${field}" (expected codename|date|notes).`);
  }
}

function parseFlags(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      positional.push(token);
    }
  }
  return { flags, positional };
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [cmd, ...rest] = process.argv.slice(2);
  const { flags, positional } = parseFlags(rest);

  try {
    if (cmd === 'validate') {
      const releaseFiles = readReleaseFiles(root);
      const { errors, warnings } = validateChangelog({ unreleased: readUnreleased(root), releaseFiles });
      for (const w of warnings) console.warn(`⚠️  ${w}`);
      if (errors.length > 0) {
        for (const e of errors) console.error(`❌ ${e}`);
        process.exit(1);
      }
      if (flags['strict-human'] && warnings.length > 0) {
        console.error(`❌ Failing due to ${warnings.length} humanization warning(s).`);
        process.exit(1);
      }
      console.log(`✅ Validated ${releaseFiles.length} releases and the unreleased notes.`);
      return;
    }

    if (cmd === 'add') {
      let payload;
      if (flags.stdin) {
        payload = JSON.parse(fs.readFileSync(0, 'utf8'));
      } else if (typeof flags.file === 'string') {
        payload = JSON.parse(fs.readFileSync(path.resolve(root, flags.file), 'utf8'));
      } else {
        payload = { type: flags.type, item: { en: flags.en, pl: flags.pl } };
      }

      const section = payload.type ?? payload.section;
      const item = payload.item ?? payload;
      writeUnreleased(root, addNote(readUnreleased(root), { section, item }));
      for (const w of humanizeWarnings(item)) console.warn(`⚠️  ${w}`);
      console.log(`✅ Added ${section} note to ${UNRELEASED_PATH}.`);
      return;
    }

    if (cmd === 'promote') {
      const release = promoteUnreleased(root, {
        version: flags.version ?? positional[0],
        codename: flags.codename ?? positional[1],
        date: typeof flags.date === 'string' ? flags.date : undefined,
        author: typeof flags.author === 'string' ? flags.author : undefined,
      });
      console.log(`✅ Moved the unreleased notes to ${releasePath(release.version)}.`);
      return;
    }

    if (cmd === 'check-release') {
      const [version] = positional;
      const errors = releaseReadinessErrors(
        { unreleased: readUnreleased(root), releases: readReleases(root) },
        version,
      );
      for (const e of errors) console.error(`❌ ${e}`);
      if (errors.length > 0) process.exit(1);
      return;
    }

    if (cmd === 'notes') {
      const [version, field = 'notes'] = positional;
      if (!version) {
        throw new Error('Usage: node scripts/changelog.mjs notes <X.Y.Z> <codename|date|notes>');
      }
      const releases = readReleases(root);
      const lang = typeof flags.lang === 'string' ? flags.lang : 'en';
      process.stdout.write(`${extractReleaseField(releases, version, field, lang)}\n`);
      return;
    }

    console.error('Usage: node scripts/changelog.mjs <validate|add|promote|notes|check-release>');
    process.exit(2);
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
