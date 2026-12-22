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
import { fileURLToPath, pathToFileURL } from 'node:url';

export const BASE_SKILLS_DIR = 'skills';
export const SKILLS_CLI = 'skills@1.9.0';
export const MIN_NODE = [22, 20, 0];
const AGENTS = ['claude-code', 'antigravity'];
const AGENTS_DIR = path.join('.agents', 'skills');
const CLAUDE_DIR = path.join('.claude', 'skills');
const IS_WIN = process.platform === 'win32';

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const toPosix = (p) => p.split(path.sep).join('/');

const frontmatterName = (skillFile) => {
  const head = fs.readFileSync(skillFile, 'utf8').split(/^---\s*$/m)[1] ?? '';
  return /^name:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m.exec(head)?.[1] ?? null;
};

/** Canonical repo-owned base skills under `skills/<area>/<name>/SKILL.md`. */
export function discoverAuthored(root) {
  const base = path.join(root, BASE_SKILLS_DIR);
  if (!isDir(base)) return [];
  const found = [];
  for (const area of fs.readdirSync(base).sort()) {
    const areaDir = path.join(base, area);
    if (!isDir(areaDir)) continue;
    if (fs.existsSync(path.join(areaDir, 'SKILL.md'))) {
      found.push({
        name: area,
        dir: path.posix.join(BASE_SKILLS_DIR, area),
      });
      continue;
    }
    for (const name of fs.readdirSync(areaDir).sort()) {
      const dir = path.join(areaDir, name);
      if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
      found.push({
        name,
        area,
        dir: path.posix.join(BASE_SKILLS_DIR, area, name),
      });
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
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

/** Creates symlinks in `.agents/skills/` and `.claude/skills/` and prunes dangling/retired base links. */
export function linkAuthored(root, authored) {
  fs.mkdirSync(path.join(root, AGENTS_DIR), { recursive: true });
  fs.mkdirSync(path.join(root, CLAUDE_DIR), { recursive: true });

  const place = (linkPath, target) => {
    const resolvedTarget = path.resolve(path.dirname(linkPath), target);
    const existing = fs.lstatSync(linkPath, { throwIfNoEntry: false });
    if (existing && !existing.isSymbolicLink()) {
      throw new Error(`${linkPath} exists and is not a symlink; remove it (or rename the skill) and retry`);
    }
    if (existing) {
      const current = path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath));
      if (current === resolvedTarget) return;
      fs.rmSync(linkPath);
    }
    if (IS_WIN) {
      fs.symlinkSync(resolvedTarget, linkPath, 'junction');
    } else {
      fs.symlinkSync(target, linkPath, 'dir');
    }
  };

  const authoredNames = new Set(authored.map((s) => s.name));
  const baseDirPrefix = `${path.resolve(root, BASE_SKILLS_DIR)}${path.sep}`;

  for (const { name, dir } of authored) {
    place(path.join(root, AGENTS_DIR, name), path.posix.join('..', '..', dir));
    place(path.join(root, CLAUDE_DIR, name), path.posix.join('..', '..', '.agents', 'skills', name));
  }

  for (const dir of [AGENTS_DIR, CLAUDE_DIR]) {
    for (const entry of fs.readdirSync(path.join(root, dir))) {
      const full = path.join(root, dir, entry);
      const stat = fs.lstatSync(full);
      if (!stat.isSymbolicLink()) continue;
      const resolved = path.resolve(path.dirname(full), fs.readlinkSync(full));
      const isManagedBaseLink = resolved.startsWith(baseDirPrefix);
      if (!fs.existsSync(full) || (isManagedBaseLink && !authoredNames.has(entry))) {
        fs.rmSync(full);
      }
    }
  }
}

/** Verifies every authored and locked skill resolves in both `.agents/skills/` and `.claude/skills/`. */
export function checkSkills(root) {
  const authored = discoverAuthored(root);
  const lockSkills = readLock(root);
  const expected = expectedSkills(lockSkills, authored);
  const missing = [];
  const problems = [];

  for (const name of expected) {
    for (const targetDir of [AGENTS_DIR, CLAUDE_DIR]) {
      if (!fs.existsSync(path.join(root, targetDir, name, 'SKILL.md'))) {
        missing.push(`${toPosix(targetDir)}/${name}`);
      }
    }
  }

  for (const { name, dir } of authored) {
    const declared = frontmatterName(path.join(root, dir, 'SKILL.md'));
    if (declared !== name) {
      problems.push(`${dir}/SKILL.md declares name "${declared}", expected "${name}"`);
    }
  }

  const known = new Set(expected);
  const extra = [];
  for (const targetDir of [AGENTS_DIR, CLAUDE_DIR]) {
    const abs = path.join(root, targetDir);
    if (!isDir(abs)) continue;
    for (const name of fs.readdirSync(abs)) {
      if (!known.has(name)) extra.push(`${toPosix(targetDir)}/${name}`);
    }
  }

  return { expected, authoredCount: authored.length, lockCount: Object.keys(lockSkills).length, missing, problems, extra: extra.sort() };
}

const nodeIsNewEnough = (version = process.versions.node) => {
  const have = version.split('.').map(Number);
  for (let i = 0; i < MIN_NODE.length; i += 1) {
    if ((have[i] ?? 0) !== MIN_NODE[i]) return (have[i] ?? 0) > MIN_NODE[i];
  }
  return true;
};

const hasMissingLockedSkill = (root) => {
  const lockNames = Object.keys(readLock(root));
  return lockNames.some((name) =>
    [AGENTS_DIR, CLAUDE_DIR].some((dir) => !fs.existsSync(path.join(root, dir, name, 'SKILL.md'))),
  );
};

const runCli = (root, args) => {
  if (!nodeIsNewEnough()) {
    console.error(`The skills CLI needs Node >= ${MIN_NODE.join('.')} (found ${process.versions.node}). Run: nvm install 22`);
    process.exit(1);
  }
  const result = spawnSync(IS_WIN ? 'npx.cmd' : 'npx', ['--yes', SKILLS_CLI, ...args], {
    cwd: root,
    stdio: 'inherit',
    shell: IS_WIN,
    env: { ...process.env, DISABLE_TELEMETRY: '1' },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

const report = (root) => {
  const { expected, authoredCount, lockCount, missing, problems, extra } = checkSkills(root);
  for (const entry of extra) console.warn(`note: unmanaged skill ${entry} (not in skills/ or skills-lock.json)`);
  for (const issue of problems) console.error(`problem: ${issue}`);
  if (missing.length > 0) {
    console.error(
      `Missing skill entries:\n${missing.map((m) => `  ${m}`).join('\n')}\nRun: npm run skills:install, then reload skills (/skills reload or start a new session).`,
    );
  }
  if (expected.length === 0) {
    console.error(`No skills found under ${BASE_SKILLS_DIR}/ or skills-lock.json.`);
    return false;
  }
  if (missing.length > 0 || problems.length > 0) return false;
  console.log(
    `OK: ${authoredCount} repo skills + ${lockCount} locked external skills available to Antigravity, Claude Code, and Codex.`,
  );
  return true;
};

const main = () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const command = process.argv[2] ?? 'check';
  const agentFlags = AGENTS.flatMap((a) => ['-a', a]);

  if (command === 'check') {
    process.exit(report(root) ? 0 : 1);
  } else if (command === 'install') {
    if (hasMissingLockedSkill(root)) {
      runCli(root, ['experimental_install', ...agentFlags]);
    }
    linkAuthored(root, discoverAuthored(root));
    process.exit(report(root) ? 0 : 1);
  } else {
    console.error('Usage: node scripts/skills.mjs [check|install]');
    process.exit(2);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
