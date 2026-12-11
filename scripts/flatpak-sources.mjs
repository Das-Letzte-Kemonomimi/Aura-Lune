#!/usr/bin/env node
// Generates what the Flatpak build needs and cannot fetch itself, in `packaging/flatpak/generated/`:
//   cargo-sources.json   every crate in Cargo.lock, laid out as a Cargo vendor directory
//   node-sources.json    every npm package in package-lock.json, laid out as an npm cache
//   com.auralune.player.metainfo.xml   the AppStream file, with releases from the changelog
//   build-commit         the commit being built (the sandbox gets no `.git`)
//
// flatpak-builder downloads these with the checksums from the lockfiles, then builds without
// network access. `packaging/flatpak/build.sh` runs this first, so the files are never stale.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CRATES_IO = 'registry+https://github.com/rust-lang/crates.io-index';
const NPM_CACHE = 'flatpak-node/npm-cache/_cacache';
/** npm's `cpu` names for the architectures Flathub builds, mapped to Flatpak's names. */
const FLATPAK_ARCH = { x64: 'x86_64', arm64: 'aarch64' };
const METAINFO_RELEASES = 5;

const sha = (algorithm, data) => createHash(algorithm).update(data).digest('hex');

/** `[[package]]` tables of a Cargo.lock as `{ name, version, source, checksum }`. */
export function parseCargoLock(text) {
  return text
    .split(/^\[\[package\]\]$/m)
    .slice(1)
    .map((block) => {
      const field = (key) => block.match(new RegExp(`^${key} = "([^"]*)"$`, 'm'))?.[1];
      return {
        name: field('name'),
        version: field('version'),
        source: field('source'),
        checksum: field('checksum'),
      };
    });
}

export function cargoSources(lockText) {
  const sources = [];
  for (const { name, version, source, checksum } of parseCargoLock(lockText)) {
    // Workspace members have no source.
    if (!source) continue;
    if (source !== CRATES_IO || !checksum) {
      throw new Error(`${name} ${version}: only crates.io dependencies are supported, got ${source}`);
    }
    const dest = `cargo/vendor/${name}-${version}`;
    sources.push(
      {
        type: 'archive',
        'archive-type': 'tar-gzip',
        url: `https://static.crates.io/crates/${name}/${name}-${version}.crate`,
        sha256: checksum,
        dest,
      },
      {
        type: 'inline',
        contents: JSON.stringify({ package: checksum, files: {} }),
        dest,
        'dest-filename': '.cargo-checksum.json',
      },
    );
  }
  sources.push({
    type: 'inline',
    contents: '[source.crates-io]\nreplace-with = "vendored-sources"\n\n[source.vendored-sources]\ndirectory = "cargo/vendor"\n',
    dest: 'cargo',
    'dest-filename': 'config.toml',
  });
  return sources;
}

/**
 * Which Flatpak builds need a package: `null` for none (another OS, libc or CPU), `[]` for all,
 * else the list of architectures.
 */
export function packageArches({ os, cpu, libc }) {
  if (os && !os.includes('linux')) return null;
  if (libc && !libc.includes('glibc')) return null;
  if (!cpu) return [];
  const arches = cpu.map((name) => FLATPAK_ARCH[name]).filter(Boolean);
  return arches.length ? arches : null;
}

/** The two cache entries that make `npm ci --offline` find a tarball it never downloaded itself. */
function npmCacheSources(url, integrity, arches) {
  const [algorithm, base64] = integrity.split('-');
  const digest = Buffer.from(base64, 'base64').toString('hex');
  const key = `make-fetch-happen:request-cache:${url}`;
  const entry = JSON.stringify({
    key,
    integrity,
    time: 0,
    metadata: { url, reqHeaders: {}, resHeaders: {} },
  });
  const keyHash = sha('sha256', key);
  const only = arches.length ? { 'only-arches': arches } : {};
  return [
    {
      type: 'file',
      url,
      [algorithm]: digest,
      dest: `${NPM_CACHE}/content-v2/${algorithm}/${digest.slice(0, 2)}/${digest.slice(2, 4)}`,
      'dest-filename': digest.slice(4),
      ...only,
    },
    {
      type: 'inline',
      contents: `\n${sha('sha1', entry)}\t${entry}`,
      dest: `${NPM_CACHE}/index-v5/${keyHash.slice(0, 2)}/${keyHash.slice(2, 4)}`,
      'dest-filename': keyHash.slice(4),
      ...only,
    },
  ];
}

export function nodeSources(lock) {
  const sources = [];
  const seen = new Set();
  for (const [location, pkg] of Object.entries(lock.packages)) {
    // The root project, and packages shipped inside another package's tarball.
    if (!location || pkg.inBundle) continue;
    const arches = packageArches(pkg);
    if (!arches || seen.has(pkg.resolved)) continue;
    if (!pkg.resolved?.startsWith('https://') || !pkg.integrity?.startsWith('sha512-')) {
      throw new Error(`${location}: needs an https "resolved" URL and a sha512 "integrity"`);
    }
    seen.add(pkg.resolved);
    sources.push(...npmCacheSources(pkg.resolved, pkg.integrity, arches));
  }
  return sources;
}

/** `<release>` elements for the latest stable versions in `src/data/changelog.json`. */
export function metainfoReleases(changelog) {
  return changelog
    .filter((release) => !release.isDev)
    .slice(0, METAINFO_RELEASES)
    .map((release) => `    <release version="${release.version}" date="${release.date}"/>`)
    .join('\n');
}

function buildCommit(root) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const out = path.join(root, 'packaging/flatpak/generated');
  fs.mkdirSync(out, { recursive: true });
  const write = (file, content) => fs.writeFileSync(path.join(out, file), content);
  const writeJson = (file, value) => write(file, `${JSON.stringify(value, null, 2)}\n`);

  const cargo = cargoSources(read('Cargo.lock'));
  const node = nodeSources(JSON.parse(read('package-lock.json')));
  writeJson('cargo-sources.json', cargo);
  writeJson('node-sources.json', node);
  write(
    'com.auralune.player.metainfo.xml',
    read('packaging/flatpak/com.auralune.player.metainfo.xml.in').replace(
      '@RELEASES@',
      metainfoReleases(JSON.parse(read('src/data/changelog.json'))),
    ),
  );
  write('build-commit', `${buildCommit(root)}\n`);

  const count = (sources, type) => sources.filter((s) => s.type === type).length;
  console.log(`Flatpak sources: ${count(cargo, 'archive')} crates, ${count(node, 'file')} npm packages`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
