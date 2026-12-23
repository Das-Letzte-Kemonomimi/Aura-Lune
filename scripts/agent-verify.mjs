#!/usr/bin/env node
// Shared verification runner for Antigravity and Claude Code lifecycle hooks.
//
// Usage:
//   node scripts/agent-verify.mjs --phase post-tool --harness claude
//   node scripts/agent-verify.mjs --phase stop --harness antigravity
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_OUTPUT_LINES = 40;
const IGNORED_PREFIXES = ['.git/', 'target/', 'target-fedora/', 'dist/', 'node_modules/', '.plans/'];
const NON_AUDIO_RUST_CRATES = new Set([
  'domain',
  'dsp-api',
  'storage',
  'library',
  'metadata',
  'downloads',
  'desktop-integration',
]);
const AUDIO_RUST_CRATES = new Set(['audio-engine', 'dsp-rubberband', 'dsp-soundtouch']);

const toPosix = (p) => p.split(path.sep).join('/');

const truncateTail = (text, maxLines = MAX_OUTPUT_LINES) => {
  const lines = text.trim().split('\n').filter(Boolean);
  if (lines.length <= maxLines) return lines.join('\n');
  return ['...(truncated)', ...lines.slice(-maxLines)].join('\n');
};

const localBin = (root, bin) => {
  const candidate = path.join(root, 'node_modules', '.bin', bin);
  return fs.existsSync(candidate) ? candidate : bin;
};

/** Parses CLI flags `--phase` and `--harness`. */
export function parseArgs(argv) {
  let phase = 'stop';
  let harness = 'antigravity';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--phase' && argv[i + 1]) phase = argv[++i];
    else if (argv[i] === '--harness' && argv[i + 1]) harness = argv[++i];
  }
  return { phase, harness };
}

/** Parses `git status --porcelain -z` output into repo-relative POSIX paths. */
export function parseGitStatusPaths(raw) {
  if (!raw) return [];
  const tokens = raw.split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const filePath = toPosix(entry.slice(3));
    if (status.startsWith('R') || status.startsWith('C')) i += 1;
    if (!IGNORED_PREFIXES.some((prefix) => filePath.startsWith(prefix))) {
      files.push(filePath);
    }
  }
  return [...new Set(files)].sort();
}

/** Extracts the edited file path from an Antigravity or Claude Code hook payload. */
export function extractEditedFile(payload, root) {
  if (!payload || typeof payload !== 'object') return null;
  const raw =
    payload.tool_input?.file_path ??
    payload.tool_input?.path ??
    payload.toolCall?.args?.Path ??
    payload.toolCall?.args?.TargetFile ??
    payload.toolCall?.args?.path ??
    null;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw);
  const rel = toPosix(path.relative(root, abs));
  if (!rel || rel.startsWith('..') || IGNORED_PREFIXES.some((p) => rel.startsWith(p))) {
    return null;
  }
  return rel;
}

/** Returns true when a Stop hook should skip re-checking to prevent infinite continuation loops. */
export function shouldBypassStopHook(payload) {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.continuationActive === true || payload.stop_hook_active === true) return true;
  const reason = payload.terminationReason;
  if (typeof reason === 'string' && reason && reason !== 'NO_TOOL_CALL') return true;
  return false;
}

/** Checks that every command registered in `generate_handler![...]` exists in `commands.generated.ts`. */
export function checkCommandGenParity(root) {
  const libPath = path.join(root, 'src-tauri', 'src', 'lib.rs');
  const genPath = path.join(root, 'src', 'api', 'commands.generated.ts');
  if (!fs.existsSync(libPath) || !fs.existsSync(genPath)) return null;

  const libRs = fs.readFileSync(libPath, 'utf8');
  const start = libRs.indexOf('generate_handler![');
  if (start < 0) return null;
  const bodyStart = start + 'generate_handler!['.length;
  const bodyEnd = libRs.indexOf(']', bodyStart);
  if (bodyEnd < 0) return null;

  const registered = new Set(
    libRs
      .slice(bodyStart, bodyEnd)
      .split(',')
      .map((s) => s.replace(/\/\/.*$/gm, '').trim())
      .filter(Boolean)
      .map((s) => s.split('::').pop()),
  );
  const genTs = fs.readFileSync(genPath, 'utf8');
  const generated = new Set(
    genTs
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith("'") && l.endsWith("',"))
      .map((l) => l.slice(1, -2)),
  );
  const missing = [...registered].filter((n) => !generated.has(n));
  const stale = [...generated].filter((n) => !registered.has(n));
  if (missing.length === 0 && stale.length === 0) return null;
  return `src/api/commands.generated.ts is out of sync with generate_handler! (missing: ${missing.length}, stale: ${stale.length}). Run: npm run gen:commands`;
}

/** Builds fast, single-file checks for `PostToolUse`. */
export function planPostToolChecks(relPath, root) {
  if (!relPath) return [];
  const checks = [];
  if (relPath.endsWith('.rs')) {
    // Single-file rustfmt has no Cargo context, so the workspace edition is passed explicitly.
    checks.push({
      label: `rustfmt ${relPath}`,
      cmd: 'rustfmt',
      args: ['--edition', '2021', '--check', relPath],
    });
  } else if (
    (relPath.startsWith('src/') || relPath.startsWith('scripts/')) &&
    /\.(ts|tsx|js|mjs)$/.test(relPath) &&
    relPath !== 'src/api/commands.generated.ts'
  ) {
    checks.push({ label: `oxlint ${relPath}`, cmd: localBin(root, 'oxlint'), args: [relPath] });
  } else if (relPath.endsWith('.sh')) {
    checks.push({ label: `bash -n ${relPath}`, cmd: 'bash', args: ['-n', relPath] });
  } else if (relPath.startsWith('src/data/changelog/')) {
    checks.push({
      label: 'changelog:validate',
      cmd: process.execPath,
      args: ['scripts/changelog.mjs', 'validate'],
    });
  }
  return checks;
}

/** Plans diff-scoped verification checks for `Stop`. */
export function planStopChecks(changedFiles, root, { audioAvailable = false } = {}) {
  const checks = [];
  if (changedFiles.length === 0) return checks;

  const hasFrontend = changedFiles.some(
    (f) =>
      f.startsWith('src/') ||
      f.startsWith('scripts/') ||
      f === 'package.json' ||
      f === 'vite.config.ts' ||
      f === '.oxlintrc.json' ||
      /^tsconfig.*\.json$/.test(f),
  );
  const hasBuildConfig = changedFiles.some(
    (f) => f === 'package.json' || f === 'vite.config.ts' || /^tsconfig.*\.json$/.test(f),
  );
  const hasChangelog = changedFiles.some((f) => f.startsWith('src/data/changelog/'));
  const hasSkills = changedFiles.some(
    (f) => f.startsWith('skills/') || f === 'skills-lock.json' || f === 'scripts/skills.mjs',
  );
  const shellScripts = changedFiles.filter((f) => f.endsWith('.sh'));
  const hasRust = changedFiles.some(
    (f) => f.startsWith('crates/') || f.startsWith('src-tauri/') || f === 'Cargo.toml' || f === 'Cargo.lock',
  );
  const hasIpcTouch = changedFiles.some(
    (f) => f.startsWith('src-tauri/') || f.startsWith('src/api/'),
  );

  if (hasSkills) {
    checks.push({
      label: 'skills:check',
      cmd: process.execPath,
      args: ['scripts/skills.mjs', 'check'],
    });
  }
  if (hasChangelog && !hasFrontend) {
    checks.push({
      label: 'changelog:validate',
      cmd: process.execPath,
      args: ['scripts/changelog.mjs', 'validate'],
    });
  }
  for (const script of shellScripts) {
    checks.push({ label: `bash -n ${script}`, cmd: 'bash', args: ['-n', script] });
  }
  if (hasFrontend) {
    checks.push({ label: 'oxlint', cmd: localBin(root, 'oxlint'), args: [] });
    checks.push({ label: 'tsc -b', cmd: localBin(root, 'tsc'), args: ['-b'] });
    checks.push({ label: 'vitest run', cmd: localBin(root, 'vitest'), args: ['run'] });
    if (hasBuildConfig) {
      checks.push({ label: 'vite build', cmd: localBin(root, 'vite'), args: ['build'] });
    }
  }
  if (hasRust) {
    checks.push({
      label: 'cargo fmt --check',
      cmd: 'cargo',
      args: ['fmt', '--all', '--', '--check'],
    });
    checks.push({
      label: 'cargo clippy',
      cmd: 'cargo',
      args: ['clippy', '--workspace', '--all-targets', '--all-features', '--', '-D', 'warnings'],
    });

    const touchedPureCrates = new Set();
    let touchedAudioCrate = false;
    for (const file of changedFiles) {
      const m = /^crates\/([^/]+)\//.exec(file);
      if (!m) continue;
      if (NON_AUDIO_RUST_CRATES.has(m[1])) touchedPureCrates.add(m[1]);
      if (AUDIO_RUST_CRATES.has(m[1])) touchedAudioCrate = true;
    }
    for (const crate of [...touchedPureCrates].sort()) {
      checks.push({
        label: `cargo test -p ${crate}`,
        cmd: 'cargo',
        args: ['test', '-p', crate, '--', '--test-threads=1'],
      });
    }
    if (hasIpcTouch) {
      checks.push({
        label: 'auralune-desktop contracts',
        cmd: 'cargo',
        args: [
          'test',
          '-p',
          'auralune-desktop',
          '--test',
          'ipc_contract_test',
          '--test',
          'command_error_test',
          '--test',
          'commands_dto_test',
          '--test',
          'security_config_test',
        ],
      });
    }
    if ((touchedAudioCrate || changedFiles.some((f) => f.startsWith('src-tauri/'))) && audioAvailable) {
      checks.push({
        label: 'desktop_smoke_test',
        cmd: 'cargo',
        args: ['test', '-p', 'auralune-desktop', '--test', 'desktop_smoke_test'],
      });
    }
  }

  return checks;
}

const hasAudioDaemon = () => {
  const res = spawnSync('pactl', ['info'], { stdio: 'ignore', timeout: 2000 });
  return res.status === 0;
};

const readStdinJson = () => {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const runCheck = (root, check) => {
  const res = spawnSync(check.cmd, check.args, { cwd: root, encoding: 'utf8' });
  if (res.status === 0) return null;
  const output = truncateTail(`${res.stdout ?? ''}\n${res.stderr ?? ''}`);
  return `[${check.label}] failed (exit ${res.status ?? 1}):\n${output}`;
};

const emitResult = (phase, harness, failures) => {
  if (harness === 'claude') {
    if (failures.length > 0) {
      process.stderr.write(`${failures.join('\n\n')}\n`);
      process.exit(2);
    }
    process.exit(0);
  }

  // Antigravity contract: PostToolUse always expects `{}`; Stop returns continue + reason on failure.
  if (phase === 'stop' && failures.length > 0) {
    process.stdout.write(
      JSON.stringify({
        decision: 'continue',
        reason: `Verification checks failed after recent edits. Fix these issues before finishing:\n\n${failures.join('\n\n')}`,
      }),
    );
  } else {
    process.stdout.write('{}');
  }
  process.exit(0);
};

const main = () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { phase, harness } = parseArgs(process.argv.slice(2));
  const payload = readStdinJson();

  if (phase === 'post-tool') {
    const relPath = extractEditedFile(payload, root);
    const failures = [];
    for (const check of planPostToolChecks(relPath, root)) {
      const err = runCheck(root, check);
      if (err) failures.push(err);
    }
    if (relPath === 'src-tauri/src/lib.rs') {
      const parityErr = checkCommandGenParity(root);
      if (parityErr) failures.push(parityErr);
    }
    emitResult(phase, harness, failures);
    return;
  }

  if (shouldBypassStopHook(payload)) {
    emitResult(phase, harness, []);
    return;
  }

  const gitRes = spawnSync('git', ['status', '--porcelain=v1', '-z'], { cwd: root, encoding: 'utf8' });
  if (gitRes.status !== 0) {
    emitResult(phase, harness, []);
    return;
  }
  const changedFiles = parseGitStatusPaths(gitRes.stdout);
  const audioAvailable = hasAudioDaemon();
  const checks = planStopChecks(changedFiles, root, { audioAvailable });

  const failures = [];
  if (changedFiles.includes('src-tauri/src/lib.rs') || changedFiles.includes('src/api/commands.generated.ts')) {
    const parityErr = checkCommandGenParity(root);
    if (parityErr) failures.push(parityErr);
  }
  for (const check of checks) {
    const err = runCheck(root, check);
    if (err) failures.push(err);
  }

  emitResult(phase, harness, failures);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
