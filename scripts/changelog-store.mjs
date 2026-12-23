// The changelog on disk. Every script and the Vite build read it through this module, so nothing
// else needs to know the layout:
//
//   src/data/changelog/unreleased.json       notes waiting for the next release
//   src/data/changelog/releases/X.Y.Z.json   one shipped release, not edited afterwards
import fs from 'node:fs';
import path from 'node:path';

export const SECTIONS = ['added', 'changed', 'fixed'];
export const DEFAULT_AUTHOR = 'Das Letzte Kemonomimi & Kamuri';
export const CHANGELOG_DIR = 'src/data/changelog';
export const UNRELEASED_PATH = `${CHANGELOG_DIR}/unreleased.json`;
export const RELEASES_DIR = `${CHANGELOG_DIR}/releases`;

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseSemver(version) {
  const m = SEMVER_RE.exec((version ?? '').trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) throw new Error(`Invalid SemVer comparison: "${a}" vs "${b}".`);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

export function releasePath(version) {
  return `${RELEASES_DIR}/${version}.json`;
}

export function emptyNotes() {
  return { added: [], changed: [], fixed: [] };
}

function readJson(root, relPath) {
  const text = fs.readFileSync(path.join(root, relPath), 'utf8');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${relPath}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
}

function writeJson(root, relPath, value) {
  fs.writeFileSync(path.join(root, relPath), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function readUnreleased(root) {
  return readJson(root, UNRELEASED_PATH);
}

export function writeUnreleased(root, notes) {
  writeJson(root, UNRELEASED_PATH, notes);
}

/** Every release file as `{ file, release }`, unsorted and unchecked, for validation. */
export function readReleaseFiles(root) {
  return fs
    .readdirSync(path.join(root, RELEASES_DIR))
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      const file = `${RELEASES_DIR}/${name}`;
      return { file, release: readJson(root, file) };
    });
}

/** Every shipped release, newest first. */
export function readReleases(root) {
  return readReleaseFiles(root)
    .map(({ release }) => release)
    .sort((a, b) => compareSemver(b.version, a.version));
}

export function writeRelease(root, release) {
  fs.mkdirSync(path.join(root, RELEASES_DIR), { recursive: true });
  writeJson(root, releasePath(release.version), release);
}

/** Number of notes in each section, for `unreleased.json` or a release. */
export function countNotes(notes) {
  return Object.fromEntries(SECTIONS.map((section) => [section, notes?.[section]?.length ?? 0]));
}

export function hasNotes(notes) {
  return SECTIONS.some((section) => (notes?.[section]?.length ?? 0) > 0);
}

/** What the app needs to list a release without loading its text. */
export function summarize(release) {
  const { version, codename, date, author } = release;
  return { version, ...(codename ? { codename } : {}), date, author, counts: countNotes(release) };
}
