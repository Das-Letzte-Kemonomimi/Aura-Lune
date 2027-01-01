#!/usr/bin/env node
// End-to-end release & dev->main merge preparation pipeline.
//
// Commands:
//   npm run release:prepare -- [patch|minor|major|X.Y.Z] --codename "..." [--codename-pl "..."] [--dry-run] [--push]
//   npm run release:check [-- X.Y.Z]
//   npm run release:aur [-- X.Y.Z]
//
// Full guide: docs/developer/release-pipeline.md
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHANGELOG_DIR,
  UNRELEASED_PATH,
  compareSemver,
  hasNotes,
  parseSemver,
  readReleases,
  readUnreleased,
} from './changelog-store.mjs';
import {
  assertValidChangelog,
  formatReleaseNotes,
  promoteUnreleased,
  releaseReadinessErrors,
  todayIsoDate,
} from './changelog.mjs';
import { ROOT, isMain, runCli, throwErrors } from './lib/cli.mjs';

const REPO = 'Das-Letzte-Kemonomimi/Aura-Lune';

export function bumpSemver(baseVersion, kind) {
  const parts = parseSemver(baseVersion);
  if (!parts) throw new Error(`Invalid base version "${baseVersion}".`);
  const [maj, min, pat] = parts;
  switch (kind) {
    case 'major':
      return `${maj + 1}.0.0`;
    case 'minor':
      return `${maj}.${min + 1}.0`;
    case 'patch':
      return `${maj}.${min}.${pat + 1}`;
    default:
      throw new Error(`Unsupported SemVer bump kind "${kind}".`);
  }
}

export function nextDevVersion(stableVersion) {
  return `${bumpSemver(stableVersion, 'patch')}-dev`;
}

/** The version to release: `spec` itself, a bump of the latest release, or by default the bump the notes need. */
export function resolveTargetVersion({ spec = 'auto', latestStableVersion, unreleased }) {
  const wanted = spec.trim() || 'auto';
  if (parseSemver(wanted)) {
    if (latestStableVersion && compareSemver(wanted, latestStableVersion) <= 0) {
      throw new Error(`Target version ${wanted} must be newer than latest release ${latestStableVersion}.`);
    }
    return wanted;
  }
  const kind = wanted === 'auto' ? (unreleased.added?.length > 0 ? 'minor' : 'patch') : wanted;
  if (!['major', 'minor', 'patch'].includes(kind)) {
    throw new Error(`Invalid version spec "${wanted}". Use X.Y.Z, patch, minor, or major.`);
  }
  return bumpSemver(latestStableVersion ?? '0.0.0', kind);
}

/** Shields.io path segment encoder preserving curly quotes cleanly. */
export function encodeShieldsPart(text) {
  const escaped = String(text).replace(/-/g, '--').replace(/_/g, '__').replace(/ /g, '_');
  return encodeURIComponent(escaped)
    .replace(/%E2%80%9C/g, '“')
    .replace(/%E2%80%9D/g, '”')
    .replace(/%E2%80%9E/g, '„');
}

/** What differs between the version badges of the two READMEs. */
const READMES = {
  'README.md': { label: 'version', alt: 'Version', openQuote: '“' },
  'README.pl.md': { label: 'wersja', alt: 'Wersja', openQuote: '„' },
};
const BADGE_LINE =
  /^[ \t]*<a href="https:\/\/github\.com\/[^"]+\/releases\/tag\/v[^"]+"><img src="https:\/\/img\.shields\.io\/badge\/(?:version|wersja)-[^"]+"[^>]*><\/a>/m;

/** Updates version tag link + shields badge line inside README.md or README.pl.md. */
export function rewriteReadmeBadge(content, { readme, version, codename = '' }) {
  const { label, alt, openQuote } = READMES[readme];
  if (!BADGE_LINE.test(content)) throw new Error(`Could not locate existing '${label}' shields badge line in README.`);
  const name = codename.trim();
  const badgeText = name ? `${version}_${encodeShieldsPart(`${openQuote}${name}”`)}` : version;
  return content.replace(
    BADGE_LINE,
    `    <a href="https://github.com/${REPO}/releases/tag/v${version}"><img src="https://img.shields.io/badge/${label}-${badgeText}-f43f5e.svg?style=flat-square" alt="${alt}" /></a>`,
  );
}

/** Where each file states the version. The label starts with the path. */
const VERSION_PATTERNS = {
  'Cargo.toml': /^version = "([^"]+)"/m,
  'package.json': /^ {2}"version": "([^"]+)"/m,
  'package-lock.json': /^ {2}"version": "([^"]+)"/m,
  'src-tauri/tauri.conf.json': /^ {2}"version": "([^"]+)"/m,
  'install.sh': /^VERSION="([^"]+)"/m,
  'packaging/archlinux/PKGBUILD': /^pkgver=(\S+)/m,
  'packaging/archlinux/PKGBUILD-bin': /^pkgver=(\S+)/m,
  'packaging/archlinux/.SRCINFO': /^\s*pkgver\s*=\s*(\S+)/m,
  'docs/FEATURE_MATRIX.md': /\(v(\d+\.\d+\.\d+[^)]*)\)/,
  'DEVELOPMENT.md (AppImage)': /Auralune_(\d+\.\d+\.\d+)_amd64\.AppImage/,
  'DEVELOPMENT.md (.deb)': /auralune_(\d+\.\d+\.\d+)_amd64\.deb/,
};

/** Reads declared versions across manifests, installer, Arch packages, docs, and changelog. */
export function collectVersionState(root) {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const versions = Object.entries(VERSION_PATTERNS).map(([label, pattern]) => [
    label,
    pattern.exec(read(label.split(' ')[0]))?.[1],
  ]);
  return {
    versions: Object.fromEntries(versions),
    readmes: Object.fromEntries(Object.keys(READMES).map((file) => [file, read(file)])),
    changelog: { unreleased: readUnreleased(root), releases: readReleases(root) },
  };
}

/** Verifies every release file matches exact stable version `expected`. */
export function verifyVersionParity({ versions, readmes, changelog }, expected) {
  if (!parseSemver(expected)) return [`Expected stable X.Y.Z version, got "${expected}".`];
  return [
    ...Object.entries(versions)
      .filter(([, actual]) => actual !== expected)
      .map(([label, actual]) => `${label}: version is "${actual}", expected "${expected}".`),
    ...Object.entries(readmes)
      .filter(([, text]) => !text.includes(`releases/tag/v${expected}"`))
      .map(([file]) => `${file}: missing releases/tag/v${expected} badge link.`),
    ...releaseReadinessErrors(changelog, expected),
  ];
}

function runGit(root, args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch (err) {
    if (allowFail) return null;
    throw err;
  }
}

function findGitBash() {
  try {
    let dir = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    for (let previous; dir !== previous; dir = path.dirname(dir)) {
      const bash = path.join(dir, 'bin', 'bash.exe');
      if (fs.existsSync(bash) && fs.existsSync(path.join(dir, 'cmd', 'git.exe'))) return bash;
      previous = dir;
    }
  } catch {
    // Fall back to PATH lookup.
  }
  return 'bash';
}

function runShell(root, cmd, args) {
  const isWindows = process.platform === 'win32';
  const bin = isWindows && cmd === 'bash' ? findGitBash() : cmd;
  // npm is a .cmd file there, which only a shell can start.
  const res = spawnSync(bin, args, { cwd: root, stdio: 'inherit', shell: isWindows && cmd === 'npm' });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

/** Refuses to release while `main` holds commits that the checked-out `branch` lacks. */
export function assertMainMerged(root, branch) {
  const res = spawnSync('git', ['merge-base', '--is-ancestor', 'main', 'HEAD'], { cwd: root });
  if (res.status === 0) return;
  throw new Error(
    `"main" has commits not present on "${branch}". Run "git merge main" on ${branch} first `
    + '(after merging a release PR on GitHub: "git fetch origin && git merge origin/main").',
  );
}

/** Merges `branch` into `main` with a release merge commit, then brings `branch` up to it. */
export function mergeReleaseIntoMain(root, { branch, message }) {
  runGit(root, ['checkout', 'main']);
  runGit(root, ['merge', '--no-ff', branch, '-m', message]);
  runGit(root, ['checkout', branch]);
  // The merge commit would otherwise exist only on main and fail the next release's
  // assertMainMerged. `branch` is one of its parents, so this is always a fast-forward.
  runGit(root, ['merge', '--ff-only', 'main']);
}

function latestGitTagVersion(root) {
  const tags = runGit(root, ['tag', '--list', 'v[0-9]*.[0-9]*.[0-9]*', '--sort=-v:refname'], { allowFail: true });
  return tags?.split(/\r?\n/)[0].replace(/^v/, '') || null;
}

function checkRelease(root, requested) {
  const state = collectVersionState(root);
  const version = requested ?? state.versions['Cargo.toml'];
  if (!parseSemver(version)) throw new Error(`Current version "${version}" is not a stable X.Y.Z version.`);
  assertValidChangelog(root);
  throwErrors(verifyVersionParity(state, version));
  console.log(`✅ Release parity verified cleanly for v${version}.`);
}

/** Refuses to start a release that could not be finished, and returns the branch it starts from. */
function assertReadyToPrepare(root, flags) {
  const branch = runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== 'dev' && branch !== 'develop') {
    throw new Error(`Must run release:prepare from branch 'dev' (currently on '${branch}').`);
  }
  if (runGit(root, ['status', '--porcelain'])) {
    throw new Error('Working tree is not clean. Commit or stash existing edits before releasing.');
  }
  if (!flags['no-fetch']) {
    runGit(root, ['fetch', 'origin', '--tags', '--quiet'], { allowFail: true });
    const behind = runGit(root, ['rev-list', '--count', 'HEAD..origin/dev'], { allowFail: true });
    if (Number(behind) > 0) {
      throw new Error(`Local dev is ${behind} commit(s) behind origin/dev. Pull/rebase first.`);
    }
  }
  if (!flags.pr && !flags['no-merge']) {
    if (!runGit(root, ['rev-parse', '--verify', 'refs/heads/main'], { allowFail: true })) {
      throw new Error('Local branch "main" does not exist. Create/track "main" first or pass --pr / --no-merge.');
    }
    assertMainMerged(root, branch);
  }
  runShell(root, 'npm', ['run', 'skills:check']);
  return branch;
}

/** Everything about the release that its steps need, decided and printed before anything changes. */
function planRelease(root, { flags, positionals }) {
  const branch = assertReadyToPrepare(root, flags);
  const unreleased = readUnreleased(root);
  if (!hasNotes(unreleased)) {
    throw new Error(`No notes in ${UNRELEASED_PATH}. Add release highlights first via npm run changelog:add.`);
  }
  const latest = latestGitTagVersion(root) ?? readReleases(root).at(0)?.version;
  const version = resolveTargetVersion({
    spec: flags.version ?? positionals[0],
    latestStableVersion: latest,
    unreleased,
  });
  const nextDev = flags.next?.trim() ?? nextDevVersion(version);
  if (!/^\d+\.\d+\.\d+-dev$/.test(nextDev)) {
    throw new Error(`Invalid --next dev version "${nextDev}" (expected X.Y.Z-dev).`);
  }
  if (runGit(root, ['rev-parse', '-q', '--verify', `refs/tags/v${version}`], { allowFail: true })) {
    throw new Error(`Tag v${version} already exists locally.`);
  }

  const codename = flags.codename?.trim() ?? '';
  const codenamePl = flags['codename-pl']?.trim() || codename;
  const releaseBranch = `release/v${version}`;
  let mode = { finish: finishWithMerge, label: 'local merge dev -> main (--no-ff)' };
  if (flags['no-merge']) mode = { finish: finishOnDev, label: 'dev only (--no-merge)' };
  if (flags.pr) mode = { finish: finishWithPullRequest, label: `PR branch ${releaseBranch} -> main` };

  console.log(`\n🌸 Release Plan: v${version}${codename && ` — „${codename}” (PL badge: „${codenamePl}”)`}`);
  console.log(`   Base stable : v${latest ?? 'none'}`);
  console.log(`   Next dev    : v${nextDev}`);
  console.log(`   Merge mode  : ${mode.label}\n`);

  const date = flags.date?.trim() ?? todayIsoDate();
  const { finish } = mode;
  return { branch, releaseBranch, version, nextDev, codename, codenamePl, date, finish, push: flags.push, fast: flags.fast };
}

function commitAll(root, message) {
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-m', message]);
}

const commitPrepared = (root, { version, codename }) =>
  commitAll(root, `chore(release): prepare v${version}${codename && ` (${codename})`}`);

const releaseTitle = ({ version, codename }) => `Release v${version}${codename && ` — ${codename}`}`;

function startNextDev(root, { nextDev }) {
  runShell(root, 'bash', ['packaging/bump-version.sh', nextDev]);
  commitAll(root, `chore: start ${nextDev}`);
}

/** Writes the release into every file, checks it and runs the full test suite. Returns the release. */
function writeReleaseFiles(root, { version, codename, codenamePl, date, fast }) {
  const release = promoteUnreleased(root, { version, codename, date });
  // Staged at once: the release file is new, and the `git reset --hard` recovery leaves untracked files behind.
  runGit(root, ['add', '--', CHANGELOG_DIR]);
  for (const [readme, name] of [['README.md', codename], ['README.pl.md', codenamePl]]) {
    const file = path.join(root, readme);
    const content = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, rewriteReadmeBadge(content, { readme, version, codename: name }), 'utf8');
  }
  runShell(root, 'bash', ['packaging/bump-version.sh', version]);
  runShell(root, 'bash', ['packaging/check-release-content.sh', version]);
  checkRelease(root, version);

  if (process.platform === 'win32') {
    const args = ['-ExecutionPolicy', 'Bypass', '-File', 'tests\\run_all_tests.ps1', '-Fix', ...(fast ? ['-Fast'] : [])];
    runShell(root, 'powershell', args);
  } else {
    runShell(root, 'bash', ['tests/run_all_tests.sh', '--fix', ...(fast ? ['--fast'] : [])]);
  }
  return release;
}

function finishWithPullRequest(root, plan, release) {
  const { branch, releaseBranch, version, codename, nextDev, push } = plan;
  runGit(root, ['checkout', '-b', releaseBranch]);
  commitPrepared(root, plan);
  runGit(root, ['checkout', branch]);
  startNextDev(root, plan);
  if (!push) {
    console.log(`\n✅ Prepared ${releaseBranch} and started ${nextDev} on ${branch}.`);
    console.log(`   Next: git push origin ${releaseBranch} ${branch} && gh pr create --base main --head ${releaseBranch}`);
    return;
  }
  runShell(root, 'git', ['push', 'origin', releaseBranch, branch]);
  const heading = `**v${version}${codename && ` — „${codename}”`}**`;
  const body = `Release ${heading}.\n\nMerging this PR automatically builds and publishes \`v${version}\` on \`main\`.\n\n${formatReleaseNotes(release)}\n`;
  const title = releaseTitle(plan);
  runShell(root, 'gh', ['pr', 'create', '--base', 'main', '--head', releaseBranch, '--title', title, '--body', body]);
}

function finishOnDev(root, plan) {
  commitPrepared(root, plan);
  console.log(`\n✅ Prepared v${plan.version} on ${plan.branch} (--no-merge).`);
}

function finishWithMerge(root, plan) {
  const { branch, version, nextDev, push } = plan;
  commitPrepared(root, plan);
  mergeReleaseIntoMain(root, { branch, message: releaseTitle(plan) });
  startNextDev(root, plan);
  if (push) {
    runShell(root, 'git', ['push', 'origin', 'main', branch]);
    console.log(`\n🚀 Pushed main (v${version}) and ${branch} (v${nextDev}). CI will now build & publish.`);
    return;
  }
  console.log(`\n✅ Release v${version} merged cleanly into main and ${branch} bumped to ${nextDev}.`);
  console.log(`   Review with: git log --graph --oneline -n 6 main ${branch}`);
  console.log(`   Publish by pushing both branches: git push origin main ${branch}`);
}

export function prepareRelease(root, options) {
  const plan = planRelease(root, options);
  if (options.flags['dry-run']) {
    console.log('🧪 --dry-run enabled: no files or git commits were modified.');
    return;
  }
  const startDevSha = runGit(root, ['rev-parse', 'HEAD']);
  const startMainSha = plan.finish === finishWithMerge ? runGit(root, ['rev-parse', 'main']) : null;
  try {
    plan.finish(root, plan, writeReleaseFiles(root, plan));
  } catch (e) {
    const recovery = [
      `Release preparation failed: ${e instanceof Error ? e.message : String(e)}`,
      '↩️  Inspect changes or reset cleanly to pre-release commit if needed:',
      '    git merge --abort 2>/dev/null || true',
      `    git checkout ${plan.branch} && git reset --hard ${startDevSha}`,
      ...(startMainSha ? [`    git branch -f main ${startMainSha}`] : []),
    ];
    throw new Error(recovery.join('\n'), { cause: e });
  }
}

function updateAur(root, requested) {
  const files = ['packaging/archlinux/PKGBUILD-bin', 'packaging/archlinux/.SRCINFO'];
  const version = requested ?? collectVersionState(root).versions['packaging/archlinux/PKGBUILD-bin'];
  if (!parseSemver(version)) throw new Error(`Invalid AUR version "${version}" (expected X.Y.Z).`);
  runShell(root, 'bash', ['packaging/archlinux/update-aur-checksum.sh', version]);
  if (runGit(root, ['status', '--porcelain', ...files])) {
    runGit(root, ['add', ...files]);
    runGit(root, ['commit', '-m', `chore(aur): update AppImage sha256 checksum for v${version}`]);
  }
  runShell(root, 'bash', ['packaging/archlinux/publish-to-aur.sh']);
}

const COMMANDS = {
  prepare: {
    switches: ['dry-run', 'push', 'pr', 'no-merge', 'no-fetch', 'fast'],
    values: ['version', 'codename', 'codename-pl', 'date', 'next'],
    run: (options) => prepareRelease(ROOT, options),
  },
  check: {
    values: ['version'],
    run: ({ flags, positionals }) => checkRelease(ROOT, flags.version ?? positionals[0]),
  },
  aur: {
    values: ['version'],
    run: ({ flags, positionals }) => updateAur(ROOT, flags.version ?? positionals[0]),
  },
};

if (isMain(import.meta)) runCli({ commands: COMMANDS, usage: 'Usage: node scripts/release.mjs <prepare|check|aur>' });
