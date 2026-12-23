// Runs the app where it can neither see nor change the user's own Auralune: temporary home and
// XDG folders, its own D-Bus session, its own X display and a silent audio output.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebDriver } from './webdriver.mjs';

/** With the process id, so that two runs never share an output. */
const SINK_NAME = `auralune_media_${process.pid}`;

/** Undo steps, run newest first and only once, on success, failure and Ctrl+C alike. */
export class Cleanup {
  #steps = [];

  add(step) {
    this.#steps.push(step);
  }

  async run() {
    while (this.#steps.length > 0) {
      try {
        await this.#steps.pop()();
      } catch (e) {
        console.warn(`Cleanup: ${e.message}`);
      }
    }
  }
}

export function createWorkspace(cleanup, { keep = false } = {}) {
  // Short on purpose: Unix socket paths inside it may have at most 107 characters.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'auralune-media-'));
  cleanup.add(() => {
    if (keep) console.log(`Kept ${root}`);
    else fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const dirs = { root, home: path.join(root, 'home'), run: path.join(root, 'run'), out: path.join(root, 'out') };
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  dirs.appData = path.join(dirs.home, '.local/share/com.auralune.player');
  fs.mkdirSync(dirs.appData, { recursive: true });
  return dirs;
}

/** Locale, home and XDG folders of a program that must not read or write the user's own. */
function privateEnv(base, dirs, extra) {
  return {
    PATH: base.PATH,
    LANG: 'en_US.UTF-8',
    HOME: dirs.home,
    XDG_DATA_HOME: path.join(dirs.home, '.local/share'),
    XDG_CONFIG_HOME: path.join(dirs.home, '.config'),
    XDG_CACHE_HOME: path.join(dirs.home, '.cache'),
    XDG_STATE_HOME: path.join(dirs.home, '.local/state'),
    ...extra,
  };
}

/**
 * The command that runs `argv` with an empty runtime folder, except for the sound server. Setting
 * `XDG_RUNTIME_DIR` is not enough: the app also looks for Discord in `/run/user/<uid>` itself.
 */
export function sandboxed(runtimeDir, sockets, argv) {
  const binds = sockets.flatMap((name) => {
    const socket = path.posix.join(runtimeDir, name);
    return ['--bind', socket, socket];
  });
  return ['bwrap', '--die-with-parent', '--dev-bind', '/', '/', '--tmpfs', runtimeDir, ...binds, '--', ...argv];
}

/** A D-Bus session without activatable services: no keyring, portals or file system mounts. */
function writeBusConfig(dirs) {
  const file = path.join(dirs.root, 'session-bus.conf');
  fs.writeFileSync(
    file,
    `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:dir=${dirs.run}</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
`,
  );
  return file;
}

/** Starts a program in its own process group, so that its children end with it. */
function start(cleanup, command, args, options) {
  const child = spawn(command, args, { detached: true, ...options });
  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  const { pid } = child;
  // Without an id the program never started, and the `error` event says why.
  if (pid === undefined) return child;
  cleanup.add(async () => {
    const signal = (name) => {
      try {
        process.kill(-pid, name);
      } catch {
        // Already gone.
      }
    };
    signal('SIGTERM');
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
    signal('SIGKILL');
  });
  return child;
}

function createSilentOutput(cleanup) {
  const id = execFileSync(
    'pactl',
    ['load-module', 'module-null-sink', `sink_name=${SINK_NAME}`, 'sink_properties=device.description=Auralune-Demo', 'rate=48000'],
    { encoding: 'utf8' },
  ).trim();
  cleanup.add(() => execFileSync('pactl', ['unload-module', id]));
}

/** An X display that exists only in memory, so nothing shows up on or covers the user's desktop. */
async function startDisplay(cleanup, dirs, { width, height, busConfig, log }) {
  const socket = 'auralune-media';
  const env = privateEnv(process.env, dirs, { XDG_RUNTIME_DIR: dirs.run });
  const compositor = ['--virtual', '--no-lockscreen', '--no-global-shortcuts', '--no-kactivities'];
  start(
    cleanup,
    'dbus-run-session',
    ['--config-file', busConfig, '--', 'kwin_wayland', ...compositor, '--width', width, '--height', height, '--socket', socket].map(String),
    { env, stdio: ['ignore', log, log] },
  );
  await until('the virtual display', () => fs.existsSync(path.join(dirs.run, socket)));

  const child = start(cleanup, 'Xwayland', ['-displayfd', '3', '-geometry', `${width}x${height}`, '-fullscreen', '-noreset', '-ac'], {
    env: { ...env, WAYLAND_DISPLAY: socket },
    stdio: ['ignore', log, log, 'pipe'],
  });
  const number = await new Promise((resolve, reject) => {
    child.stdio[3].once('data', (data) => resolve(String(data).trim()));
    child.once('exit', (code) => reject(new Error(`Xwayland ended with code ${code}`)));
    child.once('error', reject);
  });
  return `:${number}`;
}

async function until(what, check, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Opens the app in its own display of `width`×`height` CSS pixels. */
export async function openApp(cleanup, dirs, { binary, args: appArgs = [], width, height, scale }) {
  const log = fs.openSync(path.join(dirs.root, 'session.log'), 'a');
  const busConfig = writeBusConfig(dirs);
  createSilentOutput(cleanup);
  const display = await startDisplay(cleanup, dirs, { width: width * scale, height: height * scale, busConfig, log });

  const port = await freePort();
  const runtimeDir = process.env.XDG_RUNTIME_DIR;
  const sockets = ['pulse', 'pipewire-0'].filter((name) => fs.existsSync(path.join(runtimeDir, name)));
  const [command, ...args] = sandboxed(runtimeDir, sockets, [
    'dbus-run-session', '--config-file', busConfig, '--', 'WebKitWebDriver', `--port=${port}`,
  ]);
  start(cleanup, command, args, {
    env: privateEnv(process.env, dirs, {
      XDG_RUNTIME_DIR: runtimeDir,
      PULSE_SINK: SINK_NAME,
      DISPLAY: display,
      GDK_BACKEND: 'x11',
      GDK_SCALE: String(scale),
      GTK_A11Y: 'none',
      NO_AT_BRIDGE: '1',
      GIO_USE_VFS: 'local',
      TAURI_WEBVIEW_AUTOMATION: 'true',
    }),
    stdio: ['ignore', log, log],
  });
  const driver = new WebDriver(`http://127.0.0.1:${port}`);
  await until('WebKitWebDriver', () => driver.request('GET', '/status').then(() => true, () => false));
  await driver.start(binary, appArgs);
  cleanup.add(() => driver.stop());
  await driver.command('POST', '/window/rect', { x: 0, y: 0, width, height });
  return { driver, display };
}
