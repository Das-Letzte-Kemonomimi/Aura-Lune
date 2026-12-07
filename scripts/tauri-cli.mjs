import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundleConfigPath = resolve(rootDir, 'src-tauri/tauri.bundle.conf.json');
const stagedYtdlpPath = resolve(rootDir, 'src-tauri/resources/bin/yt-dlp');
const fetchScriptPath = resolve(rootDir, 'packaging/fetch-ytdlp.sh');
const tauriBin = resolve(
  rootDir,
  process.platform === 'win32' ? 'node_modules/.bin/tauri.cmd' : 'node_modules/.bin/tauri',
);

const args = process.argv.slice(2);
const subcommandIdx = args.findIndex((arg) => !arg.startsWith('-'));
const subcommand = subcommandIdx >= 0 ? args[subcommandIdx] : '';

let forwardedArgs = [...args];

if (subcommand === 'build' && !args.includes('--no-bundle')) {
  const fetchArgs = [fetchScriptPath, '--if-missing'];
  fetchArgs.push(process.env.CI ? '--strict' : '--allow-system-fallback');
  const fetchRes = spawnSync('bash', fetchArgs, {
    cwd: rootDir,
    stdio: 'inherit',
  });
  if ((fetchRes.status ?? 1) !== 0) {
    process.exit(fetchRes.status ?? 1);
  }
  forwardedArgs = [
    ...args.slice(0, subcommandIdx + 1),
    '--config',
    bundleConfigPath,
    ...args.slice(subcommandIdx + 1),
  ];
} else if (subcommand === 'dev' && existsSync(stagedYtdlpPath)) {
  forwardedArgs = [
    ...args.slice(0, subcommandIdx + 1),
    '--config',
    bundleConfigPath,
    ...args.slice(subcommandIdx + 1),
  ];
}

const result = spawnSync(tauriBin, forwardedArgs, {
  cwd: rootDir,
  stdio: 'inherit',
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
