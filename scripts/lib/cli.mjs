// What the command-line scripts share: the repository root, source files, flags and subcommands.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');

/** Whether Node was started with the module of `meta` (its `import.meta`), not with one that imports it. */
export function isMain(meta) {
  const script = process.argv.at(1);
  return script !== undefined && fs.realpathSync(script) === meta.filename;
}

export const toPosix = (file) => file.split(path.sep).join('/');

export const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const readSources = (root, patterns, test) =>
  fs
    .globSync(patterns, { cwd: root })
    .map(toPosix)
    .filter((rel) => !test.test(rel))
    .sort()
    .map((rel) => ({ rel, text: fs.readFileSync(path.join(root, rel), 'utf8') }));

/** Path and text of every TypeScript file of the frontend, without tests. */
export const frontendSources = (root) => readSources(root, 'src/**/*.{ts,tsx}', /\.(test|spec)\.[^/]*$/);

/** Path and text of every Rust file under `folders`, without `_test.rs` companions. */
export const rustSources = (root, ...folders) =>
  readSources(root, folders.map((folder) => `${folder}/**/*.rs`), /_test\.rs$/);

/** Throws all `errors` at once, one line each. */
export function throwErrors(errors) {
  if (errors.length > 0) throw new Error(errors.join('\n❌ '));
}

/**
 * Splits arguments into `positionals` and `flags`. `switches` stand alone and `values` take the next
 * argument. An unknown flag is an error: a typo such as `--dryrun` must not start the real thing.
 */
export function parseFlags(argv, { switches = [], values = [] } = {}) {
  const flags = {};
  const positionals = [];
  const rest = [...argv];
  while (rest.length > 0) {
    const arg = rest.shift();
    const name = arg.slice(2);
    if (!arg.startsWith('-')) {
      positionals.push(arg);
    } else if (arg.startsWith('--') && switches.includes(name)) {
      flags[name] = true;
    } else if (!arg.startsWith('--') || !values.includes(name)) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (rest.length === 0 || rest[0].startsWith('--')) {
      throw new Error(`${arg} needs a value.`);
    } else {
      flags[name] = rest.shift();
    }
  }
  return { flags, positionals };
}

const HELP = ['--help', '-h'];

/**
 * Runs the command named first in `argv`; without a name, `fallback`. Each command lists its
 * `switches` and `values` for `parseFlags`, and its `run` returns `false` or throws to exit with 1.
 */
export function runCli({ commands, usage, fallback, unknownExitCode = 2, argv = process.argv.slice(2) }) {
  const named = argv.length > 0 && !argv[0].startsWith('-');
  const name = named ? argv[0] : fallback;
  if (HELP.includes(argv[0]) || HELP.includes(name)) {
    console.log(usage);
    return;
  }
  if (name === undefined || !Object.hasOwn(commands, name)) {
    if (name !== undefined) console.error(`Unknown command: ${name}`);
    console.error(usage);
    process.exitCode = unknownExitCode;
    return;
  }
  const { run, ...options } = commands[name];
  try {
    if (run(parseFlags(named ? argv.slice(1) : argv, options)) === false) process.exitCode = 1;
  } catch (e) {
    console.error(`❌ ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
