#!/usr/bin/env node
// Shared verification runner for Antigravity and Claude Code lifecycle hooks.
//
// Usage:
//   node scripts/agent-verify.mjs --phase post-tool --harness claude
//   node scripts/agent-verify.mjs --phase stop --harness antigravity
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { extractRegisteredCommands } from './ipc-sync.mjs';
import { ROOT, isMain, isRecord, parseFlags, toPosix } from './lib/cli.mjs';

/** Node stops a child that prints more than 1 MiB by default. */
export const MAX_BUFFER = 64 * 1024 * 1024;
const MAX_OUTPUT_LINES = 40;
const COMMAND_NAMES_FILE = 'src/api/commands.generated.ts';
const IGNORED_PATH = /^(\.git|target|target-fedora|dist|node_modules|\.plans)\//;
/** Their tests need a sound server, so only the desktop smoke test covers them here. */
const AUDIO_CRATES = new Set(['audio-engine', 'dsp-rubberband', 'dsp-soundtouch']);

/** Parts of the repository by path. A file can belong to several. */
const AREAS = {
  frontend: /^(src\/|scripts\/|(package\.json|vite\.config\.ts|\.oxlintrc\.json)$|tsconfig.*\.json$)/,
  buildConfig: /^(package\.json|vite\.config\.ts|tsconfig.*\.json)$/,
  locales: /^src\/(locales\/|i18n\.ts$)/,
  changelog: /^src\/data\/changelog\//,
  skills: /^(skills\/|skills-lock\.json$|scripts\/skills\.mjs$)/,
  rust: /^(crates\/|src-tauri\/|Cargo\.(toml|lock)$)/,
  desktop: /^src-tauri\//,
  desktopSource: /^src-tauri\/src\//,
  contracts: /^(src-tauri|src\/api)\//,
  ipc: /^(src-tauri\/src\/|src\/api\/|src\/hooks\/useTauriEvent\.ts$)/,
};

export const touches = (changedFiles, area) => changedFiles.some((file) => AREAS[area].test(file));

export const cargoStep = (label, ...args) => ({ label, cmd: 'cargo', args });

export const scriptStep = (label, script, ...args) => ({
  label,
  cmd: process.execPath,
  args: [`scripts/${script}`, ...args],
});

const shellStep = (file) => ({ label: `bash -n ${file}`, cmd: 'bash', args: ['-n', file] });

/** A program from `node_modules`. */
function binStep(root, label, bin, ...args) {
  const local = path.join(root, 'node_modules', '.bin', bin);
  return { label, cmd: fs.existsSync(local) ? local : bin, args };
}

/** Runs one step and returns its outcome with everything it printed. */
export function runStep(root, { label, cmd, args }) {
  const start = Date.now();
  const res = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  const output = [res.stdout, res.stderr, res.error?.message].filter(Boolean).join('\n').trim();
  return { label, ok: res.status === 0, exitCode: res.status ?? 1, durationMs: Date.now() - start, output };
}

const changedPaths = (files) => [...new Set(files.map(toPosix))].filter((file) => !IGNORED_PATH.test(file)).sort();

/** Parses `git diff --name-only -z` output into repo-relative POSIX paths. */
export const parseGitDiffPaths = (raw) => changedPaths(raw.split('\0').filter(Boolean));

/** Parses `git status --porcelain -z` output into repo-relative POSIX paths. */
export function parseGitStatusPaths(raw) {
  const entries = raw.split('\0').filter(Boolean);
  const files = [];
  while (entries.length > 0) {
    const entry = entries.shift();
    files.push(entry.slice(3));
    // The next entry of a rename or copy, in the index or the work tree, is the old path.
    if (/[RC]/.test(entry.slice(0, 2))) entries.shift();
  }
  return changedPaths(files);
}

/** Lists files in new folders one by one: without `all`, git names only the folder. */
export const GIT_STATUS_ARGS = ['status', '--porcelain=v1', '-z', '--untracked-files=all'];

/** Extracts the edited file path from an Antigravity or Claude Code hook payload. */
export function extractEditedFile(payload, root) {
  const { file_path: filePath, path: toolPath } = payload?.tool_input ?? {};
  const args = payload?.toolCall?.args ?? {};
  const raw = filePath ?? toolPath ?? args.Path ?? args.TargetFile ?? args.path;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const rel = toPosix(path.relative(root, path.resolve(root, raw)));
  return !rel || rel.startsWith('..') || IGNORED_PATH.test(rel) ? null : rel;
}

/** Returns true when a Stop hook should skip re-checking to prevent infinite continuation loops. */
export function shouldBypassStopHook({ continuationActive, stop_hook_active: stopHookActive, terminationReason }) {
  return continuationActive === true || stopHookActive === true || (terminationReason || 'NO_TOOL_CALL') !== 'NO_TOOL_CALL';
}

/** Errors when `commands.generated.ts` differs from the commands registered in `generate_handler![...]`. */
export function commandGenErrors(changedFiles, root) {
  if (!changedFiles.includes('src-tauri/src/lib.rs') && !changedFiles.includes(COMMAND_NAMES_FILE)) return [];
  const file = path.join(root, COMMAND_NAMES_FILE);
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const generated = new Set([...text.matchAll(/^\s*'(\w+)',$/gm)].map((match) => match[1]));
  let registered;
  try {
    registered = new Set(extractRegisteredCommands(root));
  } catch (e) {
    // `lib.rs` may be half edited; the other checks must still report.
    return [`Cannot read the registered commands: ${e.message}`];
  }
  const missing = registered.difference(generated).size;
  const stale = generated.difference(registered).size;
  if (missing === 0 && stale === 0) return [];
  return [
    `${COMMAND_NAMES_FILE} is out of sync with generate_handler! (missing: ${missing}, stale: ${stale}). Run: npm run gen:commands`,
  ];
}

/** Single-file rustfmt has no Cargo context, so it needs the edition of the workspace. */
const workspaceEdition = (root) =>
  /^edition\s*=\s*"(\d+)"/m.exec(fs.readFileSync(path.join(root, 'Cargo.toml'), 'utf8'))[1];

/** Builds fast, single-file checks for `PostToolUse`. */
export function planPostToolChecks(relPath, root) {
  if (relPath.endsWith('.rs')) {
    const args = ['--edition', workspaceEdition(root), '--check', relPath];
    return [{ label: `rustfmt ${relPath}`, cmd: 'rustfmt', args }];
  }
  if (relPath.endsWith('.sh')) return [shellStep(relPath)];
  if (touches([relPath], 'changelog')) return [scriptStep('changelog:validate', 'changelog.mjs', 'validate')];
  if (/^(src|scripts)\/.*\.(ts|tsx|js|mjs)$/.test(relPath) && relPath !== COMMAND_NAMES_FILE) {
    return [binStep(root, `oxlint ${relPath}`, 'oxlint', relPath)];
  }
  return [];
}

/** Plans diff-scoped verification checks for `Stop`. Vitest also validates the changelog and locales. */
export function planStopChecks(changedFiles, root, { audioAvailable = false } = {}) {
  const touched = (area) => touches(changedFiles, area);
  const isCrate = (name) => name !== undefined && fs.existsSync(path.join(root, 'crates', name, 'Cargo.toml'));
  const crates = new Set(changedFiles.map((file) => /^crates\/([^/]+)\//.exec(file)?.[1]).filter(isCrate));
  const checks = [];

  if (touched('skills')) checks.push(scriptStep('skills:check', 'skills.mjs', 'check'));
  const scripts = changedFiles.filter((file) => file.endsWith('.sh') && fs.existsSync(path.join(root, file)));
  checks.push(...scripts.map(shellStep));
  if (touched('frontend')) {
    checks.push(
      binStep(root, 'oxlint', 'oxlint'),
      binStep(root, 'tsc -b', 'tsc', '-b'),
      binStep(root, 'vitest run', 'vitest', 'run'),
    );
  }
  if (touched('buildConfig')) checks.push(binStep(root, 'vite build', 'vite', 'build'));
  if (!touched('rust')) return checks;

  checks.push(
    cargoStep('cargo fmt --check', 'fmt', '--all', '--', '--check'),
    cargoStep('cargo clippy', 'clippy', '--workspace', '--all-targets', '--all-features', '--', '-D', 'warnings'),
    ...[...crates.difference(AUDIO_CRATES)]
      .sort()
      .map((crate) => cargoStep(`cargo test -p ${crate}`, 'test', '-p', crate, '--', '--test-threads=1')),
  );
  if (touched('contracts')) {
    const tests = ['ipc_contract_test', 'command_error_test', 'commands_dto_test', 'security_config_test'];
    checks.push(
      cargoStep('auralune-desktop contracts', 'test', '-p', 'auralune-desktop', '--test', 'it', '--', ...tests),
    );
  }
  if (audioAvailable && (touched('desktop') || !crates.isDisjointFrom(AUDIO_CRATES))) {
    checks.push(cargoStep('desktop_smoke_test', 'test', '-p', 'auralune-desktop', '--test', 'desktop_smoke_test'));
  }
  return checks;
}

export const hasAudioDaemon = () =>
  spawnSync('pactl', ['info'], { stdio: 'ignore', timeout: 2000 }).status === 0;

function readPayload() {
  try {
    const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
    return isRecord(payload) ? payload : {};
  } catch {
    return {};
  }
}

/** Runs the checks of a hook phase and returns a message for each one that failed. */
function collectFailures(phase, payload) {
  let changedFiles;
  let checks;
  if (phase === 'post-tool') {
    const edited = extractEditedFile(payload, ROOT);
    if (edited === null) return [];
    changedFiles = [edited];
    checks = planPostToolChecks(edited, ROOT);
  } else {
    if (shouldBypassStopHook(payload)) return [];
    const git = spawnSync('git', GIT_STATUS_ARGS, { cwd: ROOT, encoding: 'utf8', maxBuffer: MAX_BUFFER });
    if (git.error) return [`Cannot list the changed files: ${git.error.message}`];
    if (git.status !== 0) return [];
    changedFiles = parseGitStatusPaths(git.stdout);
    checks = planStopChecks(changedFiles, ROOT, { audioAvailable: hasAudioDaemon() });
  }
  const failed = checks.map((check) => runStep(ROOT, check)).filter((step) => !step.ok);
  return [
    ...commandGenErrors(changedFiles, ROOT),
    ...failed.map(({ label, exitCode, output }) => `[${label}] failed (exit ${exitCode}):\n${lastLines(output)}`),
  ];
}

function lastLines(text) {
  const lines = text.split('\n').filter(Boolean);
  return (lines.length > MAX_OUTPUT_LINES ? ['...(truncated)', ...lines.slice(-MAX_OUTPUT_LINES)] : lines).join('\n');
}

function main() {
  const { phase = 'stop', harness = 'antigravity' } = parseFlags(process.argv.slice(2), {
    values: ['phase', 'harness'],
  }).flags;
  const failures = collectFailures(phase, readPayload());
  const message = failures.join('\n\n');

  if (harness === 'claude') {
    if (failures.length === 0) return;
    console.error(message);
    process.exitCode = 2;
    return;
  }
  // Antigravity contract: PostToolUse always expects `{}`; Stop returns continue + reason on failure.
  const reason = `Verification checks failed after recent edits. Fix these issues before finishing:\n\n${message}`;
  const answer = phase === 'stop' && failures.length > 0 ? { decision: 'continue', reason } : {};
  process.stdout.write(JSON.stringify(answer));
}

if (isMain(import.meta)) main();
