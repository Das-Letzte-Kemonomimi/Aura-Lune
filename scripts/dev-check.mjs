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
import {
  GIT_STATUS_ARGS,
  MAX_BUFFER,
  cargoStep,
  commandGenErrors,
  hasAudioDaemon,
  parseGitDiffPaths,
  parseGitStatusPaths,
  planStopChecks,
  runStep,
  scriptStep,
  touches,
} from './agent-verify.mjs';
import { ROOT, isMain, runCli } from './lib/cli.mjs';

export const HOOK_MARKER = '# auralune-managed-hook';
const SLOW_CHECK = /^(cargo clippy|cargo test .*|vitest run|vite build|desktop_smoke_test)$/;
const FILE_LINE_WARN_LIMIT = 500;
const CONVENTIONAL_COMMIT_RE =
  /^(feat|fix|refactor|perf|test|docs|chore|build|ci|style|revert)(\([a-z0-9,./_-]+\))?(!)?: (?![A-Z]).{3,}$/;

function git(root, args) {
  const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr.trim()}`);
  return res.stdout;
}

/** Returns changed repo-relative POSIX paths from the work tree, `--staged`, or `--since <ref>`. */
export function collectChangedFiles(root, { staged, since } = {}) {
  if (!staged && !since) return parseGitStatusPaths(git(root, GIT_STATUS_ARGS));
  const range = staged ? '--cached' : `${since}...HEAD`;
  return parseGitDiffPaths(git(root, ['diff', '--name-only', '-z', '--diff-filter=ACMR', range]));
}

/** Plans diff-scoped checks, adding changelog/i18n/IPC checks and dropping slow stages in `--fast` mode. */
export function planDevChecks(changedFiles, root, { fast = false, audioAvailable = false } = {}) {
  const checks = planStopChecks(changedFiles, root, { audioAvailable });
  if (touches(changedFiles, 'changelog')) checks.push(scriptStep('changelog:validate', 'changelog.mjs', 'validate'));
  if (touches(changedFiles, 'locales')) checks.push(scriptStep('i18n:audit', 'i18n.mjs', 'audit'));
  if (touches(changedFiles, 'ipc')) checks.push(scriptStep('ipc:check', 'ipc-sync.mjs', 'check', '--skip-docs'));
  return fast ? checks.filter(({ label }) => !SLOW_CHECK.test(label)) : checks;
}

/** Runs safe auto-fixers for touched areas before verification. */
export function planAutoFixers(changedFiles) {
  const fixers = [];
  if (touches(changedFiles, 'rust')) fixers.push(cargoStep('cargo fmt --all', 'fmt', '--all'));
  if (touches(changedFiles, 'desktopSource')) fixers.push(scriptStep('ipc:sync', 'ipc-sync.mjs', 'sync'));
  if (touches(changedFiles, 'skills')) fixers.push(scriptStep('skills:install', 'skills.mjs', 'install'));
  return fixers;
}

const HOST_LOGIC = /^src-tauri\/src\/(commands\/.*|setup\/(app_init|playback_ticker|shutdown))(?<!_test)\.rs$/;
const RUST_SOURCE = /^(crates|src-tauri\/src)\/(?!.*\/tests\/).*(?<!_test)\.rs$/;
const VIEW = /^src\/views\/(?!.*\.test\.).*\.tsx$/;

/** What a line of a file must not contain, by the files the rule is about. */
const LINE_RULES = [
  {
    files: HOST_LOGIC,
    line: /#\[cfg\(.*(?:target_os|unix|windows)/,
    message: 'avoid #[cfg(target_os|unix|windows)] in host logic; isolate under src-tauri/src/platform/.',
  },
  {
    files: RUST_SOURCE,
    line: /\bmod\s+tests\s*\{/,
    message: "inline 'mod tests { ... }' is forbidden; use tests/ or a companion *_test.rs file.",
  },
  {
    files: RUST_SOURCE,
    line: /format!\(\s*"file:\/\//,
    message: 'avoid format!("file://..."); use audio_engine::uri helpers for cross-platform safety.',
  },
];

/** Runs fast in-process static AGENTS.md hygiene checks on changed files. */
export function checkRepoHygiene(changedFiles, root) {
  const errors = [];
  const warnings = [];
  for (const rel of changedFiles) {
    const rules = LINE_RULES.filter(({ files }) => files.test(rel));
    const limited = RUST_SOURCE.test(rel) || VIEW.test(rel);
    if (!(limited || rules.length > 0) || !fs.existsSync(path.join(root, rel))) continue;

    const lines = fs.readFileSync(path.join(root, rel), 'utf8').split('\n');
    for (const { line, message } of rules) {
      for (const [i, text] of lines.entries()) if (line.test(text)) errors.push(`${rel}:${i + 1}: ${message}`);
    }
    if (limited && lines.length > FILE_LINE_WARN_LIMIT) {
      warnings.push(`${rel}: ${lines.length} lines exceeds the ~${FILE_LINE_WARN_LIMIT}-line guideline.`);
    }
  }
  return { errors, warnings };
}

/** Validates a commit message against Aura-Lune's Conventional Commits rule. */
export function validateCommitMessage(rawMessage) {
  const lines = rawMessage.split('\n').filter((line) => !line.startsWith('#'));
  const subject = lines.join('\n').trim().split('\n')[0].trim();
  if (!subject) return { valid: false, subject, reason: 'Commit message is empty.' };
  if (/^(Merge |Revert |Release v\d+\.\d+\.\d+)/.test(subject) || CONVENTIONAL_COMMIT_RE.test(subject)) {
    return { valid: true, subject };
  }
  return {
    valid: false,
    subject,
    reason:
      'Expected Conventional Commit format with a lowercase imperative summary (e.g. "fix(player): keep position on seek").',
  };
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
  const hooksDir = path.resolve(root, git(root, ['rev-parse', '--git-path', 'hooks']).trim());
  const stateOf = (target) => {
    if (!fs.existsSync(target)) return 'missing';
    return fs.readFileSync(target, 'utf8').includes(HOOK_MARKER) ? 'installed' : 'custom';
  };
  const guardCustom = (target, verb) => {
    if (stateOf(target) !== 'custom' || force) return;
    throw new Error(`Refusing to ${verb} non-managed hook '${target}' without --force.`);
  };
  const actions = {
    status: stateOf,
    install: (target, template) => {
      guardCustom(target, 'overwrite');
      fs.mkdirSync(hooksDir, { recursive: true });
      fs.writeFileSync(target, template, 'utf8');
      fs.chmodSync(target, 0o755);
      return 'installed';
    },
    uninstall: (target) => {
      guardCustom(target, 'remove');
      if (!fs.existsSync(target)) return 'missing';
      fs.unlinkSync(target);
      return 'removed';
    },
  };
  if (!Object.hasOwn(actions, action)) {
    throw new Error(`Unknown hooks action: ${action} (expected install, uninstall, or status).`);
  }
  const results = Object.entries(HOOK_TEMPLATES).map(([name, template]) => ({
    name,
    state: actions[action](path.join(hooksDir, name), template),
  }));
  return { hooksDir, results };
}

function runCommitMsg({ positionals: [file] }) {
  if (!file) throw new Error('Usage: node scripts/dev-check.mjs commit-msg <path-to-msg-file>');
  const { valid, subject, reason } = validateCommitMessage(fs.readFileSync(file, 'utf8'));
  if (valid) return;
  throw new Error(
    [
      `Invalid commit message: ${reason}`,
      ...(subject ? [`  Got: ${subject}`] : []),
      '  Valid examples: "feat(player): add loudness meter", "fix(library): handle empty tag"',
    ].join('\n'),
  );
}

function runHooks({ flags, positionals: [action = 'status'] }) {
  const { hooksDir, results } = manageHooks(ROOT, action, flags);
  console.log(`Git hooks (${hooksDir}):`);
  for (const { name, state } of results) console.log(`  ${name}: ${state}`);
}

function applyFixes(changedFiles) {
  return planAutoFixers(changedFiles).map((fixer) => {
    const step = runStep(ROOT, fixer);
    if (!step.ok) throw new Error(`[fix:${step.label}] failed:\n${step.output}`);
    return step;
  });
}

function printReport({ changedFiles, fixed, hygiene, stages, failed }, fast) {
  console.log(`dev-check (${fast ? 'fast' : 'full'}): ${changedFiles.length} changed file(s)`);
  for (const { label, durationMs } of fixed) console.log(`  [FIX ] ${label} (${durationMs}ms)`);
  for (const { ok, label, durationMs, output } of stages) {
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label} (${durationMs}ms)`);
    if (!ok && output) console.error(output.split('\n').slice(-25).join('\n'));
  }
  for (const error of hygiene.errors) console.error(`  [ERR ] ${error}`);
  for (const warning of hygiene.warnings) console.warn(`  [WARN] ${warning}`);
  if (!failed && hygiene.warnings.length === 0) console.log('  All checks passed.');
}

function runCheck({ flags, positionals }) {
  if (positionals.length > 0) throw new Error(`Unknown option: ${positionals[0]}`);
  const { fast, json } = flags;
  const changedFiles = collectChangedFiles(ROOT, flags);
  if (changedFiles.length === 0 && !json) {
    console.log('dev-check: no changed files to inspect.');
    return true;
  }
  const fixed = flags.fix ? applyFixes(changedFiles) : [];
  const hygiene = checkRepoHygiene(changedFiles, ROOT);
  hygiene.errors.push(...commandGenErrors(changedFiles, ROOT));
  const checks = planDevChecks(changedFiles, ROOT, { fast, audioAvailable: !fast && hasAudioDaemon() });
  const stages = checks.map((check) => runStep(ROOT, check));
  const failed = hygiene.errors.length > 0 || stages.some((stage) => !stage.ok);
  const report = { changedFiles, fixed, hygiene, stages, failed };
  if (json) console.log(JSON.stringify(report, null, 2));
  else printReport(report, fast);
  return !failed;
}

const COMMANDS = {
  check: { switches: ['staged', 'fix', 'fast', 'json', 'force'], values: ['since'], run: runCheck },
  'commit-msg': { run: runCommitMsg },
  hooks: { switches: ['force'], run: runHooks },
};

const USAGE = `Usage:
  node scripts/dev-check.mjs [--staged | --since <ref>] [--fix] [--fast] [--json]
  node scripts/dev-check.mjs commit-msg <path-to-msg-file>
  node scripts/dev-check.mjs hooks <install|uninstall|status> [--force]`;

if (isMain(import.meta)) runCli({ commands: COMMANDS, usage: USAGE, fallback: 'check', unknownExitCode: 1 });
