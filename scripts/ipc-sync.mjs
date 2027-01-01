#!/usr/bin/env node
// Tauri IPC & event contract synchronizer, auditor, and command index generator.
//
// Usage:
//   npm run ipc:sync              # Regenerate commands.generated.ts & events.generated.ts
//   npm run ipc:check -- [--json] [--skip-docs]
//   npm run ipc:docs -- [--check] # Generate/verify docs/developer/tauri-commands-index.md
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, frontendSources, isMain, runCli, rustSources, throwErrors } from './lib/cli.mjs';

const BUILTIN_TAURI_EVENTS = ['tauri://drag-drop'];

const readText = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');

/** Adds `value` to the set that `map` holds for `key`. */
const addTo = (map, key, value) => map.set(key, new Set(map.get(key)).add(value));

/** Extracts sorted, unique command names registered in `tauri::generate_handler![...]` in `src-tauri/src/lib.rs`. */
export function extractRegisteredCommands(root) {
  const handler = /generate_handler!\[([^\]]*)\]/.exec(readText(root, 'src-tauri/src/lib.rs'));
  if (!handler) throw new Error('generate_handler! not found in src-tauri/src/lib.rs');
  const names = handler[1]
    .replace(/\/\/.*$/gm, '')
    .split(',')
    .map((command) => command.trim().split('::').at(-1))
    .filter(Boolean);
  return [...new Set(names)].sort();
}

/** The first sentence of the `///` lines among `lines`, ready for a Markdown table. */
function docSummary(lines) {
  const text = lines
    .filter((line) => /^\s*\/\/\/\s*\S/.test(line))
    .map((line) => line.trim().slice(3).trim())
    .join(' ');
  return text.split(/(?<=[.!?])\s+/)[0].replaceAll('|', '\\|');
}

const COMMAND_FN = /^[ \t]*#\[tauri::command\b[\s\S]*?^[ \t]*(?:pub(?:\([^)]*\))?\s+)?(async\s+)?fn\s+(\w+)/gm;

/** Extracts all `#[tauri::command]` definitions from `src-tauri/src/commands/`. */
export function extractDefinedCommands(root) {
  const commands = rustSources(root, 'src-tauri/src/commands').flatMap(({ rel, text }) =>
    [...text.matchAll(COMMAND_FN)].map((match) => {
      const above = text.slice(0, match.index).split('\n').slice(0, -1);
      const docStart = above.findLastIndex((line) => !/^\s*(\/\/\/|#\[)/.test(line)) + 1;
      return {
        name: match[2],
        file: rel,
        isAsync: Boolean(match[1]),
        doc: docSummary(above.slice(docStart)) || docSummary(match[0].split('\n')),
      };
    }),
  );
  return commands.sort((a, b) => a.name.localeCompare(b.name));
}

/** Values of the string constants in `sources` that `pattern` matches as `[, name, value]` and that name an event. */
function eventConstants(sources, pattern) {
  const constants = sources.flatMap(({ text }) => [...text.matchAll(pattern)].map(([, name, value]) => [name, value]));
  return new Map(constants.filter(([name, value]) => /^(auralune|tauri):\/\//.test(value) || name.endsWith('_EVENT')));
}

/**
 * Discovers backend Tauri event names and emitter files across `src-tauri/src/` and `crates/`.
 * Resolves `const *_EVENT: &str = "..."` constants across files so `.emit(CONST, ...)` credits every emitter.
 */
export function extractBackendEvents(root) {
  const sources = rustSources(root, 'src-tauri/src', 'crates');
  const constants = eventConstants(sources, /\bconst\s+([A-Z][A-Z0-9_]*)\s*:\s*&(?:'static\s+)?str\s*=\s*"([^"]+)"/g);
  const emittersByEvent = new Map();
  for (const { rel, text } of sources) {
    for (const [, event] of text.matchAll(/\.emit(?:_to)?\s*\(\s*(?:[^,)]+,\s*)?"([a-zA-Z0-9_:/-]+)"/g)) {
      addTo(emittersByEvent, event, rel);
    }
    for (const [, name] of text.matchAll(/\.emit\s*\(\s*(?:[a-zA-Z0-9_]+::)*([A-Z][A-Z0-9_]*)\s*,/g)) {
      if (constants.has(name)) addTo(emittersByEvent, constants.get(name), rel);
    }
  }
  // An event that only a helper emits is credited to the first file that names it.
  for (const { rel, text } of sources) {
    for (const [, event] of text.matchAll(/"(auralune:\/\/[a-z0-9-]+)"/g)) {
      if (!emittersByEvent.has(event)) addTo(emittersByEvent, event, rel);
    }
  }
  return { emittersByEvent };
}

// Matches `ipc_contract_test.rs`: `invoke('name'`, also with type arguments nested up to three deep.
const INVOKE = /(?<!\w)invoke\s*(?:<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>)?\s*\(\s*(['"`])(\w+)\1/g;

/**
 * Returns Map<commandName, Set<relPath>> of frontend `invoke(...)` callers. With `registered`, string
 * literals with the name of a command count too: generic hooks typed with `CommandName` take those.
 */
export function extractFrontendInvokes(root, registered = new Set()) {
  const callers = new Map();
  for (const { rel, text } of frontendSources(root)) {
    if (rel === GENERATED.commands.file) continue;
    for (const match of text.matchAll(INVOKE)) addTo(callers, match[2], rel);
    for (const [, name] of text.matchAll(/['"`]([a-z][a-z0-9_]+)['"`]/g)) {
      if (registered.has(name)) addTo(callers, name, rel);
    }
  }
  return callers;
}

/** Returns Map<eventName, Set<relPath>> of frontend `useTauriEvent(...)` subscribers. */
export function extractFrontendEvents(root) {
  const sources = frontendSources(root).filter(({ rel }) => rel !== GENERATED.events.file);
  const constants = eventConstants(
    sources,
    /\bconst\s+([A-Z][A-Z0-9_]*)\s*(?::\s*[^=]+)?=\s*['"]([a-zA-Z0-9_:/-]+)['"]/g,
  );
  const subscribersByEvent = new Map();
  for (const { rel, text } of sources) {
    for (const [, name] of text.matchAll(
      /\buseTauriEvent(?:<[^>(]*>)?\s*\(\s*(['"][a-zA-Z0-9_:/-]+['"]|[A-Z][A-Z0-9_]*(?=\s*,))/g,
    )) {
      const event = /^['"]/.test(name) ? name.slice(1, -1) : constants.get(name);
      if (event !== undefined) addTo(subscribersByEvent, event, rel);
    }
  }
  return subscribersByEvent;
}

/** Extracts Rust `ErrorCode` variants and TS `IpcErrorCode` members for parity checking. */
export function extractErrorCodes(root) {
  const codesIn = (file, block, code) => {
    const text = readText(root, file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    return [...(block.exec(text)?.[1] ?? '').matchAll(code)].map((match) => match[1]);
  };
  const rustCodes = codesIn('src-tauri/src/commands/error.rs', /pub enum ErrorCode\s*\{([\s\S]*?)\}/, /^\s*([A-Z]\w*)/gm)
    .map((name) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase());
  const tsCodes = codesIn('src/api/ipc.ts', /const IPC_ERROR_CODES\s*=\s*\[([\s\S]*?)\]/, /'([a-z_]+)'/g)
    .filter((code) => code !== 'unknown');
  return { rustCodes: rustCodes.sort(), tsCodes: tsCodes.sort() };
}

const renderNamesTs = ({ header, list, type }, names) => `${header}

export const ${list} = [
${names.map((name) => `  '${name}',`).join('\n')}
] as const;

export type ${type} = (typeof ${list})[number];
`;

const eventNames = (emittersByEvent) => [...new Set([...emittersByEvent.keys(), ...BUILTIN_TAURI_EVENTS])].sort();

/** Every generated file: how to render it from the sources, and what to say when it is stale. */
const GENERATED = {
  commands: {
    file: 'src/api/commands.generated.ts',
    header: `// AUTO-GENERATED by scripts/generate-command-names.mjs — do not edit by hand.
// Source: src-tauri/src/lib.rs (tauri::generate_handler!). Regenerate: npm run gen:commands`,
    list: 'COMMAND_NAMES',
    type: 'CommandName',
    names: extractRegisteredCommands,
    stale: 'is out of sync with src-tauri/src/lib.rs',
    fix: 'npm run ipc:sync',
  },
  events: {
    file: 'src/api/events.generated.ts',
    header: `// AUTO-GENERATED by scripts/ipc-sync.mjs — do not edit by hand.
// Source: src-tauri/src/ & crates/ event emitters + built-in Tauri events. Regenerate: npm run ipc:sync`,
    list: 'TAURI_EVENT_NAMES',
    type: 'TauriEventName',
    names: (root) => eventNames(extractBackendEvents(root).emittersByEvent),
    stale: 'is out of sync with backend events',
    fix: 'npm run ipc:sync',
  },
  docs: {
    file: 'docs/developer/tauri-commands-index.md',
    render: renderCommandIndexMarkdown,
    stale: 'is out of date',
    fix: 'npm run ipc:docs',
  },
};

const render = (root, generated) => generated.render?.(root) ?? renderNamesTs(generated, generated.names(root));

function writeGenerated(root, generated) {
  const file = path.join(root, generated.file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, render(root, generated), 'utf8');
}

function generatedErrors(root, generated) {
  const { file, stale, fix } = generated;
  if (!fs.existsSync(path.join(root, file))) return [`${file} is missing. Run: ${fix}`];
  return readText(root, file) === render(root, generated) ? [] : [`${file} ${stale}. Run: ${fix}`];
}

export function syncCommandNames(root) {
  writeGenerated(root, GENERATED.commands);
  return GENERATED.commands.names(root);
}

export function syncEventNames(root) {
  writeGenerated(root, GENERATED.events);
  return GENERATED.events.names(root);
}

export const writeCommandIndexDocs = (root) => writeGenerated(root, GENERATED.docs);

/** Renders deterministic Markdown documentation for all registered commands and events. */
export function renderCommandIndexMarkdown(root) {
  const registered = extractRegisteredCommands(root);
  const defined = new Map(extractDefinedCommands(root).map((command) => [command.name, command]));
  const callers = extractFrontendInvokes(root, new Set(registered));
  const { emittersByEvent } = extractBackendEvents(root);
  const events = eventNames(emittersByEvent);
  const subscribersByEvent = extractFrontendEvents(root);

  const byModule = Map.groupBy(registered, (name) => defined.get(name)?.file ?? 'src-tauri/src/lib.rs');
  const modules = [...byModule].sort(([a], [b]) => (a < b ? -1 : 1));
  const fileList = (files = new Set()) => [...files].sort().map((file) => `\`${file}\``).join(', ') || '—';
  const eventRow = (event) => {
    const source = BUILTIN_TAURI_EVENTS.includes(event) ? 'Tauri built-in' : 'Backend';
    const emitters = fileList(emittersByEvent.get(event));
    return `| \`${event}\` | ${source} | ${emitters} | ${fileList(subscribersByEvent.get(event))} |`;
  };
  const commandRow = (name) => {
    const { isAsync = false, doc = '' } = defined.get(name) ?? {};
    return `| \`${name}\` | ${isAsync ? 'async' : 'sync'} | ${callers.get(name)?.size ?? 0} | ${doc || '—'} |`;
  };

  return [
    '# Tauri Commands & Events Index',
    '',
    '<!-- AUTO-GENERATED by scripts/ipc-sync.mjs — do not edit by hand. Regenerate: npm run ipc:docs -->',
    '',
    'Complete generated index of every registered Tauri command and event. For host architecture, contracts, and guides, see [`tauri-commands.md`](tauri-commands.md).',
    '',
    `- **Registered commands:** ${registered.length}`,
    `- **Command modules:** ${modules.length}`,
    `- **Events:** ${events.length} (${BUILTIN_TAURI_EVENTS.length} built-in Tauri)`,
    '',
    '## Events',
    '',
    '| Event | Source | Backend Emitters | Frontend Subscribers |',
    '|---|---|---|---|',
    ...events.map(eventRow),
    '',
    '## Commands by Module',
    '',
    ...modules.flatMap(([file, names]) => [
      `### \`${file}\``,
      '',
      '| Command | Mode | Frontend Callers | Description |',
      '|---|---|---:|---|',
      ...names.map(commandRow),
      '',
    ]),
  ].join('\n');
}

/** Audits IPC command/event codegen, dead/unregistered commands, error-code parity, and docs. */
export function auditIpc(root, { skipDocs = false } = {}) {
  const registered = extractRegisteredCommands(root);
  const registeredSet = new Set(registered);
  const defined = extractDefinedCommands(root);
  const definedSet = new Set(defined.map((command) => command.name));
  const directCallers = extractFrontendInvokes(root);
  const allCallers = extractFrontendInvokes(root, registeredSet);
  const { emittersByEvent } = extractBackendEvents(root);
  const events = eventNames(emittersByEvent);
  const subscribersByEvent = extractFrontendEvents(root);
  const { rustCodes, tsCodes } = extractErrorCodes(root);
  const missingInTs = rustCodes.filter((code) => !tsCodes.includes(code));
  const extraInTs = tsCodes.filter((code) => !rustCodes.includes(code));

  const errors = [
    ...generatedErrors(root, GENERATED.commands),
    ...generatedErrors(root, GENERATED.events),
    ...defined
      .filter(({ name }) => !registeredSet.has(name))
      .map(({ name, file }) => `Unregistered #[tauri::command] '${name}' in ${file}`),
    ...registered
      .filter((name) => !definedSet.has(name))
      .map((name) => `Registered command '${name}' has no #[tauri::command] definition under src-tauri/src/commands/`),
    ...[...directCallers]
      .filter(([name]) => !registeredSet.has(name))
      .map(([name, files]) => `Frontend invoke('${name}') targets unregistered command (${[...files].join(', ')})`),
    ...registered
      .filter((name) => !allCallers.has(name))
      .map((name) => `Dead registered command '${name}' has 0 non-test references in src/`),
    ...[...subscribersByEvent]
      .filter(([event]) => !events.includes(event))
      .map(([event, files]) => `Frontend subscribes to unknown event '${event}' (${[...files].join(', ')})`),
  ];
  if (rustCodes.length === 0 || missingInTs.length > 0 || extraInTs.length > 0) {
    errors.push(
      `ErrorCode mismatch between error.rs and src/api/ipc.ts (missing in TS: [${missingInTs.join(', ')}], extra in TS: [${extraInTs.join(', ')}])`,
    );
  }
  if (!skipDocs) errors.push(...generatedErrors(root, GENERATED.docs));

  const warnings = [...emittersByEvent.keys()]
    .filter((event) => !subscribersByEvent.has(event))
    .map((event) => `Backend event '${event}' has 0 frontend useTauriEvent() subscribers.`);
  const stats = { registeredCommands: registered.length, definedCommands: defined.length, events: events.length };
  return { errors, warnings, stats };
}

function runSync() {
  console.log(`Wrote ${syncCommandNames(ROOT).length} command names to ${GENERATED.commands.file}`);
  console.log(`Wrote ${syncEventNames(ROOT).length} event names to ${GENERATED.events.file}`);
}

function runCheck({ flags }) {
  const result = auditIpc(ROOT, { skipDocs: flags['skip-docs'] });
  const { errors, warnings, stats } = result;
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return errors.length === 0;
  }
  console.log(`IPC check: ${stats.registeredCommands} commands, ${stats.events} events`);
  for (const error of errors) console.error(`  ERROR: ${error}`);
  for (const warning of warnings) console.warn(`  WARN:  ${warning}`);
  if (errors.length === 0 && warnings.length === 0) console.log('  All IPC contracts are in sync.');
  return errors.length === 0;
}

function runDocs({ flags }) {
  const { file } = GENERATED.docs;
  if (!flags.check) {
    writeCommandIndexDocs(ROOT);
    console.log(`Wrote ${file}`);
    return;
  }
  throwErrors(generatedErrors(ROOT, GENERATED.docs));
  console.log(`${file} is up to date.`);
}

const COMMANDS = {
  sync: { run: runSync },
  check: { switches: ['json', 'skip-docs'], run: runCheck },
  docs: { switches: ['check'], run: runDocs },
};

const USAGE = `Usage:
  node scripts/ipc-sync.mjs sync
  node scripts/ipc-sync.mjs check [--json] [--skip-docs]
  node scripts/ipc-sync.mjs docs [--check]`;

if (isMain(import.meta)) runCli({ commands: COMMANDS, usage: USAGE, fallback: '--help', unknownExitCode: 1 });
