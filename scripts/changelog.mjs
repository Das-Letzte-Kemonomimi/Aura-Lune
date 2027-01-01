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
import { ROOT, isMain, isRecord, runCli, throwErrors } from './lib/cli.mjs';

/** Release notes ship in these languages only; every other UI language shows `en`. */
const LANGUAGES = ['en', 'pl'];
const RELEASE_FIELDS = ['version', 'codename', 'date', 'author', ...SECTIONS];

const TECHNICAL_PATTERNS = [
  { label: 'internal source filename', re: /\b[A-Za-z0-9_-]+\.(rs|tsx|ts|mjs|sh|ya?ml)\b/ },
  { label: 'Rust module path (::)', re: /\b[a-z_][a-z0-9_]*::[A-Za-z0-9_]+/ },
  { label: 'repo directory path', re: /\b(src-tauri|crates|tests)\/[A-Za-z0-9_./-]+/ },
  { label: 'internal hook/symbol identifier', re: /\buse[A-Z][A-Za-z0-9]{4,}\b/ },
  { label: 'IPC/internal tooling jargon', re: /\b(IPC|CSP|SQLx|clippy|oxlint|rustfmt|vitest)\b/ },
];

export const todayIsoDate = () => new Date().toISOString().slice(0, 10);

/** Flags overly technical phrasing that should be simplified for non-technical listeners. */
export function humanizeWarnings(item) {
  return LANGUAGES.flatMap((lang) =>
    TECHNICAL_PATTERNS.flatMap(({ label, re }) => {
      const match = re.exec(item?.[lang]);
      return match ? [`[${lang}] Mentions ${label} ("${match[0]}") — simplify for everyday listeners if possible.`] : [];
    }),
  );
}

function isRealDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function noteItemErrors(label, item) {
  if (!isRecord(item)) return [`${label} must be an object with en and pl texts.`];
  return [
    ...LANGUAGES.filter((lang) => !isText(item[lang])).map((lang) => `${label} is missing its '${lang}' text.`),
    ...Object.keys(item)
      .filter((key) => !LANGUAGES.includes(key))
      .map((key) => `${label} has an unsupported language '${key}' (only ${LANGUAGES.join(', ')}).`),
  ];
}

/** Checks the added/changed/fixed lists that a release and `unreleased.json` share. */
const noteErrors = (file, notes) =>
  SECTIONS.filter((section) => notes[section] !== undefined).flatMap((section) =>
    Array.isArray(notes[section])
      ? notes[section].flatMap((item, i) => noteItemErrors(`${file}: ${section}[${i}]`, item))
      : [`${file}: '${section}' must be an array.`],
  );

function unknownFieldErrors(file, value, allowed) {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => `${file}: unknown field '${key}'.`);
}

function releaseErrors(file, release) {
  if (!isRecord(release)) return [`${file}: must be an object.`];
  const errors = [...unknownFieldErrors(file, release, RELEASE_FIELDS), ...noteErrors(file, release)];
  if (typeof release.version !== 'string' || !parseSemver(release.version)) {
    errors.push(`${file}: 'version' must be X.Y.Z.`);
  } else if (file !== releasePath(release.version)) {
    errors.push(`${file}: file name does not match version '${release.version}'.`);
  }
  if (typeof release.date !== 'string' || !isRealDate(release.date)) {
    errors.push(`${file}: 'date' must be a real date in YYYY-MM-DD format.`);
  }
  if (!isText(release.author)) errors.push(`${file}: missing 'author'.`);
  if (release.codename !== undefined && !isText(release.codename)) {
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
  if (!isRecord(unreleased)) {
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
    if (!isText(item?.[lang])) throw new Error(`Missing or empty "${lang}" translation in changelog item.`);
    note[lang] = item[lang].trim();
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
  const release = { version, ...(isText(codename) ? { codename: codename.trim() } : {}), date, author };
  for (const section of SECTIONS) {
    if (unreleased[section]?.length > 0) release[section] = unreleased[section];
  }
  throwErrors(releaseErrors(releasePath(version), release));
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

const HEADINGS = { added: '### ✨ Added', changed: '### 🔄 Changed', fixed: '### 🛠️ Fixed' };

/** Renders a single release's bullets as clean Markdown release notes. */
export function formatReleaseNotes(release, lang = 'en') {
  return SECTIONS.filter((section) => release[section]?.length > 0)
    .map((section) => [HEADINGS[section], ...release[section].map((item) => `- ${item[lang] ?? item.en}`)].join('\n'))
    .join('\n\n');
}

/** Extracts `codename`, `date`, or `notes` for a specific version. */
export function extractReleaseField(releases, version, field, lang = 'en') {
  const release = releases.find((candidate) => candidate.version === version);
  if (!release) throw new Error(`Version "${version}" not found in ${RELEASES_DIR}.`);
  switch (field) {
    case 'codename':
      return release.codename ?? '';
    case 'date':
      return release.date;
    case 'notes':
      return formatReleaseNotes(release, lang);
    default:
      throw new Error(`Unknown field "${field}" (expected codename|date|notes).`);
  }
}

const warnAll = (warnings) => {
  for (const warning of warnings) console.warn(`⚠️  ${warning}`);
};

/** Prints the warnings of the changelog in `root` and throws its errors. */
export function assertValidChangelog(root) {
  const releaseFiles = readReleaseFiles(root);
  const { errors, warnings } = validateChangelog({ unreleased: readUnreleased(root), releaseFiles });
  warnAll(warnings);
  throwErrors(errors);
  return { releases: releaseFiles.length, warnings };
}

function runValidate({ flags }) {
  const { releases, warnings } = assertValidChangelog(ROOT);
  if (flags['strict-human'] && warnings.length > 0) {
    throw new Error(`Failing due to ${warnings.length} humanization warning(s).`);
  }
  console.log(`✅ Validated ${releases} releases and the unreleased notes.`);
}

function readPayload({ stdin, file, type, en, pl }) {
  if (stdin) return JSON.parse(fs.readFileSync(0, 'utf8'));
  if (file) return JSON.parse(fs.readFileSync(path.resolve(ROOT, file), 'utf8'));
  return { type, item: { en, pl } };
}

function runAdd({ flags }) {
  const payload = readPayload(flags);
  const section = payload.type ?? payload.section;
  const item = payload.item ?? payload;
  writeUnreleased(ROOT, addNote(readUnreleased(ROOT), { section, item }));
  warnAll(humanizeWarnings(item));
  console.log(`✅ Added ${section} note to ${UNRELEASED_PATH}.`);
}

function runPromote({ flags, positionals: [version, codename] }) {
  const release = promoteUnreleased(ROOT, { version, codename, ...flags });
  console.log(`✅ Moved the unreleased notes to ${releasePath(release.version)}.`);
}

function runCheckRelease({ positionals: [version] }) {
  throwErrors(releaseReadinessErrors({ unreleased: readUnreleased(ROOT), releases: readReleases(ROOT) }, version));
}

function runNotes({ flags, positionals: [version, field = 'notes'] }) {
  if (!version) throw new Error('Usage: node scripts/changelog.mjs notes <X.Y.Z> <codename|date|notes>');
  console.log(extractReleaseField(readReleases(ROOT), version, field, flags.lang));
}

const COMMANDS = {
  validate: { switches: ['strict-human'], run: runValidate },
  add: { switches: ['stdin'], values: ['file', 'type', 'en', 'pl'], run: runAdd },
  promote: { values: ['version', 'codename', 'date', 'author'], run: runPromote },
  notes: { values: ['lang'], run: runNotes },
  'check-release': { run: runCheckRelease },
};

const USAGE = 'Usage: node scripts/changelog.mjs <validate|add|promote|notes|check-release>';

if (isMain(import.meta)) runCli({ commands: COMMANDS, usage: USAGE });
