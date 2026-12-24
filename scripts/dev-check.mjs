#!/usr/bin/env node
// Diff-scoped pre-commit quality gate, AGENTS.md hygiene checker, Conventional Commit validator,
// and opt-in git hooks manager for Aura-Lune.
//
// Usage:
//   npm run check -- [--staged | --since <ref>] [--fix] [--fast] [--json]
//   npm run check:fix
//   node scripts/dev-check.mjs commit-msg <path-to-msg-file>
//   npm run hooks:install [-- --force]
//   npm run hooks:uninstall [-- --force]
//   node scripts/dev-check.mjs hooks status
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  checkCommandGenParity,
  parseGitStatusPaths,
  planStopChecks,
} from './agent-verify.mjs';

export const HOOK_MARKER = '# auralune-managed-hook';
const IGNORED_PREFIXES = ['.git/', 'target/', 'target-fedora/', 'dist/', 'node_modules/', '.plans/'];
const FAST_SKIP_LABELS = new Set([
  'cargo clippy',
  'vitest run',
  'vite build',
  'desktop_smoke_test',
]);
const FILE_LINE_WARN_LIMIT = 500;
const CONVENTIONAL_COMMIT_RE =
  /^(feat|fix|refactor|perf|test|docs|chore|build|ci|style|revert)(\([a-z0-9,./_-]+\))?(!)?: (?![A-Z]).{3,}$/;

const toPosix = (p) => p.split(path.sep).join('/');

const parseNullPathList = (raw) => {
  if (!raw) return [];
  const items = raw
    .split('\0')
    .filter(Boolean)
    .map(toPosix)
    .filter((f) => !IGNORED_PREFIXES.some((prefix) => f.startsWith(prefix)));
  return [...new Set(items)].sort();
};

/**
 * Returns changed repo-relative POSIX paths from working tree, `--staged`, or `--since <ref>`.
 * @param {string} root
 * @param {{ staged?: boolean, since?: string | null }} [options]
 */
export function collectChangedFiles(root, { staged = false, since = null } = {}) {
  let args;
  if (staged) {
    args = ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'];
  } else if (since) {
    args = ['diff', '--name-only', '-z', '--diff-filter=ACMR', `${since}...HEAD`];
  } else {
    args = ['status', '--porcelain=v1', '-z'];
  }
  const res = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(res.stderr ?? '').trim()}`);
  }
  return staged || since ? parseNullPathList(res.stdout) : parseGitStatusPaths(res.stdout);
}

/** Plans diff-scoped checks, adding i18n/IPC checks and filtering slow stages in `--fast` mode. */
export function planDevChecks(changedFiles, root, { fast = false, audioAvailable = false } = {}) {
  const checks = planStopChecks(changedFiles, root, { audioAvailable });

  const hasI18n = changedFiles.some(
    (f) => f.startsWith('src/locales/') || f === 'src/i18n.ts',
  );
  const hasIpc = changedFiles.some(
    (f) =>
      f.startsWith('src-tauri/src/') ||
      f.startsWith('src/api/') ||
      f === 'src/hooks/useTauriEvent.ts',
  );

  if (hasI18n) {
    checks.push({
      label: 'i18n:audit',
      cmd: process.execPath,
      args: ['scripts/i18n.mjs', 'audit'],
    });
  }
  if (hasIpc) {
    checks.push({
      label: 'ipc:check',
      cmd: process.execPath,
      args: ['scripts/ipc-sync.mjs', 'check', '--skip-docs'],
    });
  }

  if (!fast) return checks;

  return checks.filter((c) => {
    if (FAST_SKIP_LABELS.has(c.label)) return false;
    if (c.label.startsWith('cargo test ')) return false;
    return true;
  });
}

/** Runs safe auto-fixers for touched areas before verification. */
export function planAutoFixers(changedFiles) {
  const fixers = [];
  const hasRust = changedFiles.some(
    (f) =>
      f.startsWith('crates/') ||
      f.startsWith('src-tauri/') ||
      f === 'Cargo.toml' ||
      f === 'Cargo.lock',
  );
  const hasSrcTauri = changedFiles.some((f) => f.startsWith('src-tauri/src/'));
  const hasSkills = changedFiles.some(
    (f) => f.startsWith('skills/') || f === 'skills-lock.json' || f === 'scripts/skills.mjs',
  );

  if (hasRust) {
    fixers.push({ label: 'cargo fmt --all', cmd: 'cargo', args: ['fmt', '--all'] });
  }
  if (hasSrcTauri) {
    fixers.push({
      label: 'ipc:sync',
      cmd: process.execPath,
      args: ['scripts/ipc-sync.mjs', 'sync'],
    });
  }
  if (hasSkills) {
    fixers.push({
      label: 'skills:install',
      cmd: process.execPath,
      args: ['scripts/skills.mjs', 'install'],
    });
  }
  return fixers;
}

const isHostLogicRs = (rel) => {
  if (!rel.endsWith('.rs') || rel.endsWith('_test.rs')) return false;
  if (rel.startsWith('src-tauri/src/commands/')) return true;
  return (
    rel === 'src-tauri/src/setup/app_init.rs' ||
    rel === 'src-tauri/src/setup/playback_ticker.rs' ||
    rel === 'src-tauri/src/setup/shutdown.rs'
  );
};

const isNonTestRs = (rel) =>
  rel.endsWith('.rs') &&
  !rel.endsWith('_test.rs') &&
  !rel.includes('/tests/') &&
  (rel.startsWith('crates/') || rel.startsWith('src-tauri/src/'));

/** Runs fast in-process static AGENTS.md hygiene checks on changed files. */
export function checkRepoHygiene(changedFiles, root) {
  const errors = [];
  const warnings = [];

  for (const rel of changedFiles) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;

    if (isHostLogicRs(rel) || isNonTestRs(rel) || (rel.startsWith('src/views/') && rel.endsWith('.tsx') && !rel.includes('.test.'))) {
      const content = fs.readFileSync(abs, 'utf8');
      const lines = content.split('\n');

      if (isHostLogicRs(rel)) {
        for (let i = 0; i < lines.length; i += 1) {
          if (/#\[cfg\(.*(?:target_os|unix|windows)/.test(lines[i])) {
            errors.push(`${rel}:${i + 1}: avoid #[cfg(target_os|unix|windows)] in host logic; isolate under src-tauri/src/platform/.`);
          }
        }
      }

      if (isNonTestRs(rel)) {
        for (let i = 0; i < lines.length; i += 1) {
          if (/\bmod\s+tests\s*\{/.test(lines[i])) {
            errors.push(`${rel}:${i + 1}: inline 'mod tests { ... }' is forbidden; use tests/ or a companion *_test.rs file.`);
          }
          if (/format!\(\s*"file:\/\//.test(lines[i])) {
            errors.push(`${rel}:${i + 1}: avoid format!("file://..."); use audio_engine::uri helpers for cross-platform safety.`);
          }
        }
      }

      if (lines.length > FILE_LINE_WARN_LIMIT) {
        if (isNonTestRs(rel) || (rel.startsWith('src/views/') && rel.endsWith('.tsx') && !rel.includes('.test.'))) {
          warnings.push(`${rel}: ${lines.length} lines exceeds the ~${FILE_LINE_WARN_LIMIT}-line guideline.`);
        }
      }
    }
  }

  return { errors, warnings };
}

/** Validates a commit message against Aura-Lune's Conventional Commits rule. */
export function validateCommitMessage(rawMessage) {
  const cleaned = rawMessage
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .join('\n')
    .trim();
  const subject = cleaned.split('\n')[0]?.trim() ?? '';

  if (!subject) {
    return { valid: false, reason: 'Commit message is empty.' };
  }
  if (/^(Merge |Revert |Release v\d+\.\d+\.\d+)/.test(subject)) {
    return { valid: true, subject };
  }
  if (CONVENTIONAL_COMMIT_RE.test(subject)) {
    return { valid: true, subject };
  }
  return {
    valid: false,
    subject,
    reason:
      'Expected Conventional Commit format with a lowercase imperative summary (e.g. "fix(player): keep position on seek").',
  };
}

function resolveHooksDir(root) {
  const res = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: root, encoding: 'utf8' });
  if (res.status !== 0) throw new Error('Not inside a git repository.');
  const raw = res.stdout.trim();
  return path.isAbsolute(raw) ? raw : path.resolve(root, raw);
}

const HOOK_TEMPLATES = {
  'pre-commit': `#!/usr/bin/env sh
${HOOK_MARKER}
set -eu
node scripts/dev-check.mjs --staged --fast
`,
  'commit-msg': `#!/usr/bin/env sh
${HOOK_MARKER}
set -eu
node scripts/dev-check.mjs commit-msg "$1"
`,
};

/** Installs, uninstalls, or reports status of managed git hooks. */
export function manageHooks(root, action, { force = false } = {}) {
  const hooksDir = resolveHooksDir(root);
  const results = [];

  if (action === 'status') {
    for (const name of Object.keys(HOOK_TEMPLATES)) {
      const target = path.join(hooksDir, name);
      if (!fs.existsSync(target)) {
        results.push({ name, state: 'missing' });
      } else {
        const content = fs.readFileSync(target, 'utf8');
        results.push({ name, state: content.includes(HOOK_MARKER) ? 'installed' : 'custom' });
      }
    }
    return { hooksDir, results };
  }

  if (action === 'install') {
    fs.mkdirSync(hooksDir, { recursive: true });
    for (const [name, template] of Object.entries(HOOK_TEMPLATES)) {
      const target = path.join(hooksDir, name);
      if (fs.existsSync(target)) {
        const existing = fs.readFileSync(target, 'utf8');
        if (!existing.includes(HOOK_MARKER) && !force) {
          throw new Error(`Refusing to overwrite non-managed hook '${target}' without --force.`);
        }
      }
      fs.writeFileSync(target, template, { encoding: 'utf8', mode: 0o755 });
      fs.chmodSync(target, 0o755);
      results.push({ name, state: 'installed' });
    }
    return { hooksDir, results };
  }

  if (action === 'uninstall') {
    for (const name of Object.keys(HOOK_TEMPLATES)) {
      const target = path.join(hooksDir, name);
      if (!fs.existsSync(target)) {
        results.push({ name, state: 'missing' });
        continue;
      }
      const existing = fs.readFileSync(target, 'utf8');
      if (!existing.includes(HOOK_MARKER) && !force) {
        throw new Error(`Refusing to remove non-managed hook '${target}' without --force.`);
      }
      fs.unlinkSync(target);
      results.push({ name, state: 'removed' });
    }
    return { hooksDir, results };
  }

  throw new Error(`Unknown hooks action: ${action} (expected install, uninstall, or status).`);
}

function hasAudioDaemon() {
  const res = spawnSync('pactl', ['info'], { stdio: 'ignore', timeout: 2000 });
  return res.status === 0;
}

function runCommand(root, step) {
  const start = Date.now();
  const res = spawnSync(step.cmd, step.args, { cwd: root, encoding: 'utf8' });
  const durationMs = Date.now() - start;
  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  return {
    label: step.label,
    ok: res.status === 0,
    exitCode: res.status ?? 1,
    durationMs,
    output,
  };
}

function printUsage() {
  console.log(`Usage:
  node scripts/dev-check.mjs [--staged | --since <ref>] [--fix] [--fast] [--json]
  node scripts/dev-check.mjs commit-msg <path-to-msg-file>
  node scripts/dev-check.mjs hooks <install|uninstall|status> [--force]`);
}

function parseFlags(argv) {
  const flags = { staged: false, since: null, fix: false, fast: false, json: false, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--staged') flags.staged = true;
    else if (arg === '--since' && argv[i + 1]) flags.since = argv[++i];
    else if (arg === '--fix') flags.fix = true;
    else if (arg === '--fast') flags.fast = true;
    else if (arg === '--json') flags.json = true;
    else if (arg === '--force') flags.force = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return flags;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const argv = process.argv.slice(2);

  try {
    if (argv[0] === '--help' || argv[0] === '-h') {
      printUsage();
      process.exit(0);
    }

    if (argv[0] === 'commit-msg') {
      const msgFile = argv[1];
      if (!msgFile) throw new Error('Usage: node scripts/dev-check.mjs commit-msg <path-to-msg-file>');
      const raw = fs.readFileSync(msgFile, 'utf8');
      const res = validateCommitMessage(raw);
      if (!res.valid) {
        console.error(`Invalid commit message: ${res.reason}`);
        if (res.subject) console.error(`  Got: ${res.subject}`);
        console.error('  Valid examples: "feat(player): add loudness meter", "fix(library): handle empty tag"');
        process.exit(1);
      }
      process.exit(0);
    }

    if (argv[0] === 'hooks') {
      const action = argv[1] ?? 'status';
      const force = argv.includes('--force');
      const { hooksDir, results } = manageHooks(root, action, { force });
      console.log(`Git hooks (${hooksDir}):`);
      for (const r of results) console.log(`  ${r.name}: ${r.state}`);
      process.exit(0);
    }

    const flags = parseFlags(argv);
    const changedFiles = collectChangedFiles(root, { staged: flags.staged, since: flags.since });
    if (changedFiles.length === 0) {
      if (flags.json) {
        console.log(JSON.stringify({ changedFiles: [], stages: [], hygiene: { errors: [], warnings: [] } }, null, 2));
      } else {
        console.log('dev-check: no changed files to inspect.');
      }
      process.exit(0);
    }

    const fixed = [];
    if (flags.fix) {
      for (const fixer of planAutoFixers(changedFiles)) {
        const res = runCommand(root, fixer);
        fixed.push(res);
        if (!res.ok) {
          console.error(`[fix:${res.label}] failed:\n${res.output}`);
          process.exit(1);
        }
      }
    }

    const hygiene = checkRepoHygiene(changedFiles, root);
    if (changedFiles.includes('src-tauri/src/lib.rs') || changedFiles.includes('src/api/commands.generated.ts')) {
      const parityErr = checkCommandGenParity(root);
      if (parityErr) hygiene.errors.push(parityErr);
    }

    const audioAvailable = flags.fast ? false : hasAudioDaemon();
    const checks = planDevChecks(changedFiles, root, { fast: flags.fast, audioAvailable });
    const stages = [];
    for (const check of checks) {
      stages.push(runCommand(root, check));
    }

    const failed = hygiene.errors.length > 0 || stages.some((s) => !s.ok);

    if (flags.json) {
      console.log(JSON.stringify({ changedFiles, fixed, hygiene, stages, failed }, null, 2));
    } else {
      console.log(`dev-check (${flags.fast ? 'fast' : 'full'}): ${changedFiles.length} changed file(s)`);
      for (const f of fixed) console.log(`  [FIX ] ${f.label} (${f.durationMs}ms)`);
      for (const s of stages) {
        const tag = s.ok ? 'PASS' : 'FAIL';
        console.log(`  [${tag}] ${s.label} (${s.durationMs}ms)`);
        if (!s.ok && s.output) console.error(s.output.split('\n').slice(-25).join('\n'));
      }
      for (const err of hygiene.errors) console.error(`  [ERR ] ${err}`);
      for (const warn of hygiene.warnings) console.warn(`  [WARN] ${warn}`);
      if (!failed && hygiene.warnings.length === 0) {
        console.log('  All checks passed.');
      }
    }

    process.exit(failed ? 1 : 0);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
