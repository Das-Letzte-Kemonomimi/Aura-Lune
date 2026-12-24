#!/usr/bin/env node
// Tauri IPC & event contract synchronizer, auditor, and command index generator.
//
// Usage:
//   npm run ipc:sync              # Regenerate commands.generated.ts & events.generated.ts
//   npm run ipc:check -- [--json] [--skip-docs]
//   npm run ipc:docs -- [--check] # Generate/verify docs/developer/tauri-commands-index.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const BUILTIN_TAURI_EVENTS = ['tauri://drag-drop'];

const IGNORED_DIRS = new Set(['node_modules', 'target', 'dist', '.git']);
const toPosix = (p) => p.split(path.sep).join('/');

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (predicate(entry.name, full)) {
      out.push(full);
    }
  }
  return out;
}

const isRustNonTest = (name) => name.endsWith('.rs') && !name.endsWith('_test.rs');
const isTsNonTest = (name) =>
  /\.(ts|tsx)$/.test(name) && !name.includes('.test.') && !name.includes('.spec.');

function pascalToSnake(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/** Extracts sorted, unique command names registered in `tauri::generate_handler![...]` in `src-tauri/src/lib.rs`. */
export function extractRegisteredCommands(root) {
  const libPath = path.join(root, 'src-tauri', 'src', 'lib.rs');
  if (!fs.existsSync(libPath)) throw new Error('src-tauri/src/lib.rs not found');
  const libRs = fs.readFileSync(libPath, 'utf8');
  const start = libRs.indexOf('generate_handler![');
  if (start < 0) throw new Error('generate_handler! not found in src-tauri/src/lib.rs');
  const bodyStart = start + 'generate_handler!['.length;
  const bodyEnd = libRs.indexOf(']', bodyStart);
  if (bodyEnd < 0) throw new Error('Closing bracket of generate_handler! not found');
  const body = libRs.slice(bodyStart, bodyEnd);
  return [
    ...new Set(
      body
        .split(',')
        .map((s) => s.replace(/\/\/.*$/gm, '').trim())
        .filter(Boolean)
        .map((s) => s.split('::').pop()),
    ),
  ].sort();
}

/** Extracts the first concise doc-comment sentence immediately preceding a line index. */
function extractDocSummary(lines, startLineIdx) {
  const docLines = [];
  for (let i = startLineIdx - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('///')) {
      docLines.unshift(trimmed.replace(/^\/\/\/\s?/, '').trim());
    } else if (trimmed.startsWith('#[')) {
      continue;
    } else {
      break;
    }
  }
  const joined = docLines.filter(Boolean).join(' ').trim();
  if (!joined) return '';
  const sentence = joined.split(/(?<=[.!?])\s+/)[0] ?? joined;
  return sentence.replace(/\|/g, '\\|');
}

/** Extracts all `#[tauri::command]` definitions from `src-tauri/src/commands/`. */
export function extractDefinedCommands(root) {
  const cmdDir = path.join(root, 'src-tauri', 'src', 'commands');
  const files = walkFiles(cmdDir, isRustNonTest).sort();
  const commands = [];

  for (const file of files) {
    const rel = toPosix(path.relative(root, file));
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');

    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!/^#\[tauri::command\b/.test(trimmed)) continue;

      let attrDoc = extractDocSummary(lines, i);
      // Scan forward over multi-line attributes, inner doc comments, or other attributes to find `fn`.
      let fnIdx = -1;
      const innerDocs = [];
      for (let j = i + 1; j < Math.min(lines.length, i + 25); j += 1) {
        const line = lines[j].trim();
        if (!line || line.startsWith('//')) {
          if (line.startsWith('///')) innerDocs.push(line.replace(/^\/\/\/\s?/, '').trim());
          continue;
        }
        if (line.startsWith('#[')) continue;
        if (/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)/.test(line)) {
          fnIdx = j;
          break;
        }
        // Handle multi-line #[tauri::command(\n...\n)] options.
        if (line.includes(')') || line.includes(']')) continue;
        if (/^[a-zA-Z_]+/.test(line) && !line.includes('fn ')) continue;
        break;
      }

      if (fnIdx < 0) continue;
      const fnMatch = /^(?:pub(?:\([^)]*\))?\s+)?(async\s+)?fn\s+([a-zA-Z0-9_]+)/.exec(lines[fnIdx].trim());
      if (!fnMatch) continue;

      if (!attrDoc && innerDocs.length > 0) {
        const joined = innerDocs.filter(Boolean).join(' ').trim();
        attrDoc = (joined.split(/(?<=[.!?])\s+/)[0] ?? joined).replace(/\|/g, '\\|');
      }

      commands.push({
        name: fnMatch[2],
        file: rel,
        isAsync: Boolean(fnMatch[1]),
        doc: attrDoc,
      });
    }
  }

  return commands.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Discovers backend Tauri event names and emitter files across `src-tauri/src/` and `crates/`.
 * Resolves `const *_EVENT: &str = "..."` constants across files so `.emit(CONST, ...)` credits every emitter.
 */
export function extractBackendEvents(root) {
  const rustFiles = [
    ...walkFiles(path.join(root, 'src-tauri', 'src'), isRustNonTest),
    ...walkFiles(path.join(root, 'crates'), isRustNonTest),
  ].sort();

  const constToEvent = new Map();
  const sources = [];

  for (const file of rustFiles) {
    const rel = toPosix(path.relative(root, file));
    const src = fs.readFileSync(file, 'utf8');
    sources.push({ rel, src });
    for (const m of src.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*:\s*(?:&'static\s+str|&str)\s*=\s*"([^"]+)"/g)) {
      const [, constName, value] = m;
      if (value.startsWith('auralune://') || constName.endsWith('_EVENT')) {
        constToEvent.set(constName, value);
      }
    }
  }

  const emittersByEvent = new Map();
  const addEmitter = (eventName, rel) => {
    if (!emittersByEvent.has(eventName)) emittersByEvent.set(eventName, new Set());
    emittersByEvent.get(eventName).add(rel);
  };

  for (const { rel, src } of sources) {
    // 1. Direct string-literal `.emit("...")` calls.
    for (const m of src.matchAll(/\.emit(?:_to)?\s*\(\s*(?:[^,)]+,\s*)?"([a-zA-Z0-9_:/-]+)"/g)) {
      // Only treat single-arg `.emit("name", ...)` or `emit_to(target, "name", ...)`.
      const name = m[1];
      if (name && !name.includes(' ')) addEmitter(name, rel);
    }

    // 2. `.emit(EVENT_CONST, ...)` calls resolved via the repo-wide constant table.
    for (const m of src.matchAll(/\.emit\s*\(\s*(?:[a-zA-Z0-9_]+::)*([A-Z][A-Z0-9_]*)\s*,/g)) {
      const eventName = constToEvent.get(m[1]);
      if (eventName) addEmitter(eventName, rel);
    }

    // 3. Ensure every defined `auralune://*` literal is tracked even if emitted via helper.
    for (const m of src.matchAll(/"(auralune:\/\/[a-z0-9-]+)"/g)) {
      if (!emittersByEvent.has(m[1])) emittersByEvent.set(m[1], new Set());
      // Record defining file only if nothing emitted it directly yet.
    }
  }

  // Fill empty emitter sets with the file that declares the constant/literal.
  for (const { rel, src } of sources) {
    for (const m of src.matchAll(/"(auralune:\/\/[a-z0-9-]+)"/g)) {
      const set = emittersByEvent.get(m[1]);
      if (set && set.size === 0) set.add(rel);
    }
  }

  return { emittersByEvent, constToEvent };
}

/** Matches `ipc_contract_test.rs`: scans non-test `.ts`/`.tsx` files under `src/` for `invoke('...')` calls. */
function invokedCommandsIn(source) {
  const found = [];
  let searchFrom = 0;
  while (searchFrom < source.length) {
    const rel = source.indexOf('invoke', searchFrom);
    if (rel < 0) break;
    searchFrom = rel + 'invoke'.length;
    if (rel > 0 && /[a-zA-Z0-9_]/.test(source[rel - 1])) continue;
    let i = searchFrom;
    while (i < source.length && /\s/.test(source[i])) i += 1;
    if (i < source.length && source[i] === '<') {
      let depth = 0;
      while (i < source.length) {
        if (source[i] === '<') depth += 1;
        else if (source[i] === '>') {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        i += 1;
      }
      while (i < source.length && /\s/.test(source[i])) i += 1;
    }
    if (i >= source.length || source[i] !== '(') continue;
    i += 1;
    while (i < source.length && /\s/.test(source[i])) i += 1;
    const quote = source[i];
    if (quote !== "'" && quote !== '"' && quote !== '`') continue;
    const nameStart = i + 1;
    let j = nameStart;
    while (j < source.length && /[a-zA-Z0-9_]/.test(source[j])) j += 1;
    if (j < source.length && source[j] === quote && j > nameStart) {
      found.push(source.slice(nameStart, j));
    }
  }
  return found;
}

/** Returns Map<commandName, Set<relPath>> of frontend `invoke(...)` callers and optional indirect `CommandName` literals. */
export function extractFrontendInvokes(root, registeredSet = null) {
  const srcDir = path.join(root, 'src');
  const files = walkFiles(srcDir, isTsNonTest).sort();
  const callers = new Map();

  for (const file of files) {
    const rel = toPosix(path.relative(root, file));
    if (rel === 'src/api/commands.generated.ts') continue;
    const src = fs.readFileSync(file, 'utf8');
    for (const cmd of invokedCommandsIn(src)) {
      if (!callers.has(cmd)) callers.set(cmd, new Set());
      callers.get(cmd).add(rel);
    }
    if (registeredSet) {
      // Catch commands passed indirectly as string literals (e.g. generic wrapper hooks typed with `CommandName`).
      for (const m of src.matchAll(/['"`]([a-z][a-z0-9_]+)['"`]/g)) {
        const name = m[1];
        if (!registeredSet.has(name)) continue;
        if (!callers.has(name)) callers.set(name, new Set());
        callers.get(name).add(rel);
      }
    }
  }
  return callers;
}

/** Returns Map<eventName, Set<relPath>> of frontend `useTauriEvent(...)` subscribers. */
export function extractFrontendEvents(root) {
  const srcDir = path.join(root, 'src');
  const files = walkFiles(srcDir, isTsNonTest).sort();
  const constToEvent = new Map();
  const sources = [];

  for (const file of files) {
    const rel = toPosix(path.relative(root, file));
    if (rel === 'src/api/events.generated.ts') continue;
    const src = fs.readFileSync(file, 'utf8');
    sources.push({ rel, src });
    for (const m of src.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*(?::\s*[^=]+)?=\s*['"]([a-zA-Z0-9_:/-]+)['"]/g)) {
      const [, name, val] = m;
      if (val.startsWith('auralune://') || val.startsWith('tauri://') || name.endsWith('_EVENT')) {
        constToEvent.set(name, val);
      }
    }
  }

  const subscribersByEvent = new Map();
  const addSub = (eventName, rel) => {
    if (!subscribersByEvent.has(eventName)) subscribersByEvent.set(eventName, new Set());
    subscribersByEvent.get(eventName).add(rel);
  };

  for (const { rel, src } of sources) {
    if (!src.includes('useTauriEvent')) continue;
    // Literal call: useTauriEvent<...>('event-name', ...)
    for (const m of src.matchAll(/\buseTauriEvent(?:<[^>(]*>)?\s*\(\s*['"]([a-zA-Z0-9_:/-]+)['"]/g)) {
      addSub(m[1], rel);
    }
    // Constant call: useTauriEvent<...>(EVENT_CONST, ...)
    for (const m of src.matchAll(/\buseTauriEvent(?:<[^>(]*>)?\s*\(\s*([A-Z][A-Z0-9_]*)\s*,/g)) {
      const resolved = constToEvent.get(m[1]);
      if (resolved) addSub(resolved, rel);
    }
  }

  return subscribersByEvent;
}

/** Extracts Rust `ErrorCode` variants and TS `IpcErrorCode` members for parity checking. */
export function extractErrorCodes(root) {
  const errorRsPath = path.join(root, 'src-tauri', 'src', 'commands', 'error.rs');
  const ipcTsPath = path.join(root, 'src', 'api', 'ipc.ts');
  const rustCodes = [];
  const tsCodes = [];

  if (fs.existsSync(errorRsPath)) {
    const src = fs.readFileSync(errorRsPath, 'utf8');
    const enumMatch = /pub enum ErrorCode\s*\{([\s\S]*?)\}/.exec(src);
    if (enumMatch) {
      for (const line of enumMatch[1].split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#[')) continue;
        const m = /^([A-Z][A-Za-z0-9]*)\s*,?/.exec(trimmed);
        if (m) rustCodes.push(pascalToSnake(m[1]));
      }
    }
  }

  if (fs.existsSync(ipcTsPath)) {
    const raw = fs.readFileSync(ipcTsPath, 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const unionMatch = /export type IpcErrorCode\s*=([\s\S]*?);/.exec(src);
    if (unionMatch) {
      for (const m of unionMatch[1].matchAll(/'([a-z_]+)'/g)) {
        if (m[1] !== 'unknown') tsCodes.push(m[1]);
      }
    }
  }

  return { rustCodes: [...new Set(rustCodes)].sort(), tsCodes: [...new Set(tsCodes)].sort() };
}

export function renderCommandNamesTs(names) {
  return `// AUTO-GENERATED by scripts/generate-command-names.mjs — do not edit by hand.
// Source: src-tauri/src/lib.rs (tauri::generate_handler!). Regenerate: npm run gen:commands

export const COMMAND_NAMES = [
${names.map((n) => `  '${n}',`).join('\n')}
] as const;

export type CommandName = (typeof COMMAND_NAMES)[number];
`;
}

export function renderEventNamesTs(names) {
  return `// AUTO-GENERATED by scripts/ipc-sync.mjs — do not edit by hand.
// Source: src-tauri/src/ & crates/ event emitters + built-in Tauri events. Regenerate: npm run ipc:sync

export const TAURI_EVENT_NAMES = [
${names.map((n) => `  '${n}',`).join('\n')}
] as const;

export type TauriEventName = (typeof TAURI_EVENT_NAMES)[number];
`;
}

function collectEventList(root) {
  const { emittersByEvent } = extractBackendEvents(root);
  const all = new Set([...emittersByEvent.keys(), ...BUILTIN_TAURI_EVENTS]);
  return { names: [...all].sort(), emittersByEvent };
}

export function syncCommandNames(root) {
  const names = extractRegisteredCommands(root);
  const outPath = path.join(root, 'src', 'api', 'commands.generated.ts');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, renderCommandNamesTs(names), 'utf8');
  return names;
}

export function syncEventNames(root) {
  const { names } = collectEventList(root);
  const outPath = path.join(root, 'src', 'api', 'events.generated.ts');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, renderEventNamesTs(names), 'utf8');
  return names;
}

/** Renders deterministic Markdown documentation for all registered commands and events. */
export function renderCommandIndexMarkdown(root) {
  const registered = extractRegisteredCommands(root);
  const defined = extractDefinedCommands(root);
  const definedByName = new Map(defined.map((c) => [c.name, c]));
  const callers = extractFrontendInvokes(root, new Set(registered));
  const { names: eventNames, emittersByEvent } = collectEventList(root);
  const subscribersByEvent = extractFrontendEvents(root);

  const byModule = new Map();
  for (const name of registered) {
    const def = definedByName.get(name);
    const modKey = def ? def.file : 'src-tauri/src/lib.rs';
    if (!byModule.has(modKey)) byModule.set(modKey, []);
    byModule.get(modKey).push({
      name,
      isAsync: def ? def.isAsync : false,
      doc: def?.doc || '—',
      callers: callers.get(name)?.size ?? 0,
    });
  }

  const moduleKeys = [...byModule.keys()].sort();
  const lines = [
    '# Tauri Commands & Events Index',
    '',
    '<!-- AUTO-GENERATED by scripts/ipc-sync.mjs — do not edit by hand. Regenerate: npm run ipc:docs -->',
    '',
    'Complete generated index of every registered Tauri command and event. For host architecture, contracts, and guides, see [`tauri-commands.md`](tauri-commands.md).',
    '',
    `- **Registered commands:** ${registered.length}`,
    `- **Command modules:** ${moduleKeys.length}`,
    `- **Events:** ${eventNames.length} (${BUILTIN_TAURI_EVENTS.length} built-in Tauri)`,
    '',
    '## Events',
    '',
    '| Event | Source | Backend Emitters | Frontend Subscribers |',
    '|---|---|---|---|',
  ];

  for (const ev of eventNames) {
    const isBuiltin = BUILTIN_TAURI_EVENTS.includes(ev);
    const emitters = [...(emittersByEvent.get(ev) ?? [])].sort();
    const subs = [...(subscribersByEvent.get(ev) ?? [])].sort();
    const emitterCell = emitters.length > 0 ? emitters.map((f) => `\`${f}\``).join(', ') : '—';
    const subCell = subs.length > 0 ? subs.map((f) => `\`${f}\``).join(', ') : '—';
    lines.push(`| \`${ev}\` | ${isBuiltin ? 'Tauri built-in' : 'Backend'} | ${emitterCell} | ${subCell} |`);
  }

  lines.push('', '## Commands by Module', '');

  for (const mod of moduleKeys) {
    const entries = byModule.get(mod);
    lines.push(`### \`${mod}\``, '');
    lines.push('| Command | Mode | Frontend Callers | Description |');
    lines.push('|---|---|---:|---|');
    for (const c of entries) {
      lines.push(`| \`${c.name}\` | ${c.isAsync ? 'async' : 'sync'} | ${c.callers} | ${c.doc} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function writeCommandIndexDocs(root) {
  const outPath = path.join(root, 'docs', 'developer', 'tauri-commands-index.md');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const content = renderCommandIndexMarkdown(root);
  fs.writeFileSync(outPath, content, 'utf8');
  return { outPath, content };
}

/** Audits IPC command/event codegen, dead/unregistered commands, error-code parity, and docs. */
export function auditIpc(root, { skipDocs = false } = {}) {
  const errors = [];
  const warnings = [];

  const registered = extractRegisteredCommands(root);
  const registeredSet = new Set(registered);
  const defined = extractDefinedCommands(root);
  const definedSet = new Set(defined.map((c) => c.name));
  const directCallers = extractFrontendInvokes(root);
  const allCallers = extractFrontendInvokes(root, registeredSet);
  const { names: eventNames, emittersByEvent } = collectEventList(root);
  const eventSet = new Set(eventNames);
  const subscribersByEvent = extractFrontendEvents(root);

  // 1. commands.generated.ts parity
  const cmdGenPath = path.join(root, 'src', 'api', 'commands.generated.ts');
  const expectedCmdTs = renderCommandNamesTs(registered);
  if (!fs.existsSync(cmdGenPath)) {
    errors.push('src/api/commands.generated.ts is missing. Run: npm run ipc:sync');
  } else if (fs.readFileSync(cmdGenPath, 'utf8') !== expectedCmdTs) {
    errors.push('src/api/commands.generated.ts is out of sync with src-tauri/src/lib.rs. Run: npm run ipc:sync');
  }

  // 2. events.generated.ts parity
  const evGenPath = path.join(root, 'src', 'api', 'events.generated.ts');
  const expectedEvTs = renderEventNamesTs(eventNames);
  if (!fs.existsSync(evGenPath)) {
    errors.push('src/api/events.generated.ts is missing. Run: npm run ipc:sync');
  } else if (fs.readFileSync(evGenPath, 'utf8') !== expectedEvTs) {
    errors.push('src/api/events.generated.ts is out of sync with backend events. Run: npm run ipc:sync');
  }

  // 3. Unregistered #[tauri::command] & missing definitions
  for (const c of defined) {
    if (!registeredSet.has(c.name)) {
      errors.push(`Unregistered #[tauri::command] '${c.name}' in ${c.file}`);
    }
  }
  for (const name of registered) {
    if (!definedSet.has(name)) {
      errors.push(`Registered command '${name}' has no #[tauri::command] definition under src-tauri/src/commands/`);
    }
  }

  // 4. Frontend invoke() targeting unregistered commands & dead registered commands
  for (const [cmd, files] of directCallers) {
    if (!registeredSet.has(cmd)) {
      errors.push(`Frontend invoke('${cmd}') targets unregistered command (${[...files].join(', ')})`);
    }
  }
  for (const name of registered) {
    if (!allCallers.has(name)) {
      errors.push(`Dead registered command '${name}' has 0 non-test references in src/`);
    }
  }

  // 5. Event parity
  for (const [ev, files] of subscribersByEvent) {
    if (!eventSet.has(ev)) {
      errors.push(`Frontend subscribes to unknown event '${ev}' (${[...files].join(', ')})`);
    }
  }
  for (const ev of emittersByEvent.keys()) {
    if (!subscribersByEvent.has(ev)) {
      warnings.push(`Backend event '${ev}' has 0 frontend useTauriEvent() subscribers.`);
    }
  }

  // 6. ErrorCode ↔ IpcErrorCode parity
  const { rustCodes, tsCodes } = extractErrorCodes(root);
  if (rustCodes.length > 0 && tsCodes.length > 0) {
    const missingInTs = rustCodes.filter((c) => !tsCodes.includes(c));
    const extraInTs = tsCodes.filter((c) => !rustCodes.includes(c));
    if (missingInTs.length > 0 || extraInTs.length > 0) {
      errors.push(
        `ErrorCode mismatch between error.rs and src/api/ipc.ts (missing in TS: [${missingInTs.join(', ')}], extra in TS: [${extraInTs.join(', ')}])`,
      );
    }
  }

  // 7. Generated docs freshness
  if (!skipDocs) {
    const docPath = path.join(root, 'docs', 'developer', 'tauri-commands-index.md');
    const expectedDoc = renderCommandIndexMarkdown(root);
    if (!fs.existsSync(docPath)) {
      errors.push('docs/developer/tauri-commands-index.md is missing. Run: npm run ipc:docs');
    } else if (fs.readFileSync(docPath, 'utf8') !== expectedDoc) {
      errors.push('docs/developer/tauri-commands-index.md is out of date. Run: npm run ipc:docs');
    }
  }

  return {
    errors,
    warnings,
    stats: {
      registeredCommands: registered.length,
      definedCommands: defined.length,
      events: eventNames.length,
    },
  };
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...rest] = process.argv.slice(2);
  const flags = new Set(rest);

  try {
    if (!command || command === '--help' || command === '-h') {
      console.log(`Usage:
  node scripts/ipc-sync.mjs sync
  node scripts/ipc-sync.mjs check [--json] [--skip-docs]
  node scripts/ipc-sync.mjs docs [--check]`);
      process.exit(0);
    }

    if (command === 'sync') {
      const commands = syncCommandNames(root);
      const events = syncEventNames(root);
      console.log(`Wrote ${commands.length} command names to src/api/commands.generated.ts`);
      console.log(`Wrote ${events.length} event names to src/api/events.generated.ts`);
      process.exit(0);
    }

    if (command === 'docs') {
      const docPath = path.join(root, 'docs', 'developer', 'tauri-commands-index.md');
      const expected = renderCommandIndexMarkdown(root);
      if (flags.has('--check')) {
        if (!fs.existsSync(docPath) || fs.readFileSync(docPath, 'utf8') !== expected) {
          console.error('docs/developer/tauri-commands-index.md is out of date. Run: npm run ipc:docs');
          process.exit(1);
        }
        console.log('docs/developer/tauri-commands-index.md is up to date.');
        process.exit(0);
      }
      writeCommandIndexDocs(root);
      console.log('Wrote docs/developer/tauri-commands-index.md');
      process.exit(0);
    }

    if (command === 'check') {
      const result = auditIpc(root, { skipDocs: flags.has('--skip-docs') });
      if (flags.has('--json')) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `IPC check: ${result.stats.registeredCommands} commands, ${result.stats.events} events`,
        );
        for (const err of result.errors) console.error(`  ERROR: ${err}`);
        for (const warn of result.warnings) console.warn(`  WARN:  ${warn}`);
        if (result.errors.length === 0 && result.warnings.length === 0) {
          console.log('  All IPC contracts are in sync.');
        }
      }
      process.exit(result.errors.length > 0 ? 1 : 0);
    }

    console.error(`Unknown subcommand: ${command}`);
    process.exit(1);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
