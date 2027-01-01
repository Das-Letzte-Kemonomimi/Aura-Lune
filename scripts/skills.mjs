#!/usr/bin/env node
// Keeps Aura-Lune's repo-owned base skills and locked external skills identical
// for Antigravity, Claude Code, and Codex.
//
// Layout (skills/ and skills-lock.json are committed; .agents/skills/ and .claude/skills/ are gitignored):
//   skills/<area>/<name>/    canonical repo-owned base skills (source of truth)
//   skills-lock.json         pinned external skills (source, commit, content hash)
//   .agents/skills/<name>    symlink -> ../../skills/<area>/<name> (or real dir from `npx skills`)
//   .claude/skills/<name>    symlink -> ../../.agents/skills/<name>
//
// Commands (see DEVELOPMENT.md, "Agent Skills"):
//   npm run skills:check     offline: verify every base & locked skill resolves for both agents
//   npm run skills:install   repair: install missing locked skills via `npx skills` (if needed) + relink base skills
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, isMain, runCli, toPosix } from './lib/cli.mjs';

const BASE_SKILLS_DIR = 'skills';
const SKILLS_CLI = 'skills@1.9.0';
const AGENTS = ['claude-code', 'antigravity'];
const AGENTS_DIR = path.join('.agents', 'skills');
const CLAUDE_DIR = path.join('.claude', 'skills');
const LINK_DIRS = [AGENTS_DIR, CLAUDE_DIR];
const IS_WIN = process.platform === 'win32';

/** Names of the entries of a folder in the repository; none when it does not exist. */
const listDir = (root, dir) => {
  const abs = path.join(root, dir);
  return fs.existsSync(abs) ? fs.readdirSync(abs).sort() : [];
};

const hasSkill = (root, dir) => fs.existsSync(path.join(root, dir, 'SKILL.md'));

const frontmatterName = (skillFile) => {
  const head = fs.readFileSync(skillFile, 'utf8').split(/^---\s*$/m)[1] ?? '';
  return /^name:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m.exec(head)?.[1] ?? null;
};

/** Canonical repo-owned base skills under `skills/<area>/<name>/SKILL.md`, or directly in `skills/<name>/`. */
export function discoverAuthored(root) {
  return fs
    .globSync([`${BASE_SKILLS_DIR}/*/SKILL.md`, `${BASE_SKILLS_DIR}/*/*/SKILL.md`], { cwd: root })
    .map((file) => toPosix(path.dirname(file)))
    .map((dir) => ({ name: path.posix.basename(dir), dir }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function readLock(root) {
  const file = path.join(root, 'skills-lock.json');
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf8')).skills ?? {};
}

/** Sorted union of locked third-party skills and authored base skills; a name clash is an error. */
export function expectedSkills(lockSkills, authored) {
  const names = new Set(Object.keys(lockSkills));
  for (const { name } of authored) {
    if (names.has(name)) {
      throw new Error(`Skill "${name}" is both authored in skills/ and locked in skills-lock.json`);
    }
    names.add(name);
  }
  return [...names].sort();
}

/** Where a symlink points, as an absolute path; `null` when there is none at `link`. */
function linkTarget(link) {
  const stat = fs.lstatSync(link, { throwIfNoEntry: false });
  return stat?.isSymbolicLink() ? path.resolve(path.dirname(link), fs.readlinkSync(link)) : null;
}

function placeLink(link, target) {
  const absolute = path.resolve(path.dirname(link), target);
  const current = linkTarget(link);
  if (current === absolute) return;
  if (current === null && fs.existsSync(link)) {
    throw new Error(`${link} exists and is not a symlink; remove it (or rename the skill) and retry`);
  }
  fs.rmSync(link, { force: true });
  if (IS_WIN) fs.symlinkSync(absolute, link, 'junction');
  else fs.symlinkSync(target, link, 'dir');
}

/** Creates symlinks in `.agents/skills/` and `.claude/skills/` and prunes dangling/retired base links. */
export function linkAuthored(root, authored) {
  for (const dir of LINK_DIRS) fs.mkdirSync(path.join(root, dir), { recursive: true });
  for (const { name, dir } of authored) {
    placeLink(path.join(root, AGENTS_DIR, name), path.posix.join('..', '..', dir));
    placeLink(path.join(root, CLAUDE_DIR, name), path.posix.join('..', '..', '.agents', 'skills', name));
  }

  const names = new Set(authored.map((skill) => skill.name));
  const baseDir = `${path.resolve(root, BASE_SKILLS_DIR)}${path.sep}`;
  for (const dir of LINK_DIRS) {
    for (const name of listDir(root, dir)) {
      const link = path.join(root, dir, name);
      const target = linkTarget(link);
      if (target === null) continue;
      const retired = target.startsWith(baseDir) && !names.has(name);
      if (retired || !fs.existsSync(link)) fs.rmSync(link);
    }
  }
}

const placesOf = (name) => LINK_DIRS.map((dir) => toPosix(path.join(dir, name)));

/** Verifies every authored and locked skill resolves in both `.agents/skills/` and `.claude/skills/`. */
export function checkSkills(root) {
  const authored = discoverAuthored(root);
  const lockSkills = readLock(root);
  const expected = expectedSkills(lockSkills, authored);
  const missing = expected.flatMap(placesOf).filter((place) => !hasSkill(root, place));
  const problems = authored
    .map(({ name, dir }) => ({ name, dir, declared: frontmatterName(path.join(root, dir, 'SKILL.md')) }))
    .filter(({ name, declared }) => declared !== name)
    .map(({ name, dir, declared }) => `${dir}/SKILL.md declares name "${declared}", expected "${name}"`);
  const extra = LINK_DIRS.flatMap((dir) => listDir(root, dir).filter((name) => !expected.includes(name)).map((name) => `${toPosix(dir)}/${name}`));
  return { expected, authoredCount: authored.length, lockCount: Object.keys(lockSkills).length, missing, problems, extra };
}

/** Installs the skills of `skills-lock.json` with the `skills` CLI. */
function installLocked() {
  const args = ['--yes', SKILLS_CLI, 'experimental_install', ...AGENTS.flatMap((agent) => ['-a', agent])];
  const env = { ...process.env, DISABLE_TELEMETRY: '1' };
  const { status } = spawnSync('npx', args, { cwd: ROOT, stdio: 'inherit', shell: IS_WIN, env });
  if (status !== 0) throw new Error(`The skills CLI failed (exit ${status ?? 1}).`);
}

function runCheck() {
  const { expected, authoredCount, lockCount, missing, problems, extra } = checkSkills(ROOT);
  for (const entry of extra) console.warn(`note: unmanaged skill ${entry} (not in skills/ or skills-lock.json)`);
  for (const issue of problems) console.error(`problem: ${issue}`);
  if (missing.length > 0) {
    const list = missing.map((place) => `  ${place}`).join('\n');
    console.error(
      `Missing skill entries:\n${list}\nRun: npm run skills:install, then reload skills (/skills reload or start a new session).`,
    );
  }
  if (expected.length === 0) console.error(`No skills found under ${BASE_SKILLS_DIR}/ or skills-lock.json.`);
  if (expected.length === 0 || missing.length > 0 || problems.length > 0) return false;
  console.log(
    `OK: ${authoredCount} repo skills + ${lockCount} locked external skills available to Antigravity, Claude Code, and Codex.`,
  );
  return true;
}

function runInstall() {
  const locked = Object.keys(readLock(ROOT)).flatMap(placesOf);
  if (!locked.every((place) => hasSkill(ROOT, place))) installLocked();
  linkAuthored(ROOT, discoverAuthored(ROOT));
  return runCheck();
}

const COMMANDS = { check: { run: runCheck }, install: { run: runInstall } };

if (isMain(import.meta)) {
  runCli({ commands: COMMANDS, usage: 'Usage: node scripts/skills.mjs [check|install]', fallback: 'check' });
}
