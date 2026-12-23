#!/usr/bin/env node
// Recreates the pictures of the README from the real app, off screen and without sound.
//
//   npm run media:update -- [options]      (--help lists them)
//
// The app runs on a copy of the library with a generated listening history, so nothing personal
// ends up in a picture and the user's own Auralune may stay open. Linux only.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { App } from './readme-media/app.mjs';
import { encodeAnimation, encodeStill, recordDisplay } from './readme-media/encode.mjs';
import { createDemoLibrary, findLibrary, readTracks, relocateTrack } from './readme-media/profile.mjs';
import { readTags, updateCredit } from './readme-media/readme.mjs';
import { COMMON_PREFS, SCENES, selectScenes } from './readme-media/scenes.mjs';
import { Cleanup, createWorkspace, openApp } from './readme-media/session.mjs';
import { matchTracks, parseTime, pickSong, resolveSong } from './readme-media/song.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const MEDIA = path.join(ROOT, 'docs/media');
const BINARY = path.join(ROOT, 'target/debug/auralune-desktop');
const DEFAULT_SONG = path.join(ROOT, 'tests/fixtures/Skrzydła Białe.flac');
const DEFAULT_LYRICS = { query: 'Omnia Sol Temperat In Extremo', file: path.join(ROOT, 'tests/fixtures/08. Omnia Sol Temperat.lrc') };
const WINDOW = { width: 1240, height: 860, scale: 2 };
const PROGRAMS = ['bwrap', 'dbus-run-session', 'ffmpeg', 'ffprobe', 'kwin_wayland', 'pactl', 'WebKitWebDriver', 'Xwayland'];

const HELP = `Recreates the pictures of the README in docs/media.

  npm run media:update -- [options]

  --song <file or words>         Song in the pictures (default: the bundled one)
  --pick                         Search the library for the song
  --start <time>                 Where in the song, such as 1:23
  --lyrics-song <file or words>  Song of the lyrics picture
  --only <names>                 Some pictures: --only library,stats_*
  --list                         Names of all pictures
  --no-build                     Use the last build
  --keep-temp                    Keep the temporary profile and log`;

export function parseOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    allowNegative: true,
    options: {
      song: { type: 'string' },
      pick: { type: 'boolean' },
      start: { type: 'string' },
      'lyrics-song': { type: 'string' },
      only: { type: 'string' },
      list: { type: 'boolean' },
      build: { type: 'boolean', default: true },
      'keep-temp': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.song && values.pick) throw new Error('Use either --song or --pick.');
  return {
    ...values,
    scenes: selectScenes(values.only),
    startMs: values.start === undefined ? undefined : parseTime(values.start),
  };
}

const onPath = (program) =>
  (process.env.PATH ?? '').split(path.delimiter).some((dir) => dir && fs.existsSync(path.join(dir, program)));

const hasLyricsFile = (song) => fs.existsSync(`${song.slice(0, -path.extname(song).length)}.lrc`);

/** The song of the lyrics picture, or `null`. The default one gets a copy with the lyrics beside it. */
function chooseLyricsSong({ option, song, tracks, dirs }) {
  if (option) return resolveSong(option, tracks);
  if (hasLyricsFile(song)) return song;
  const [track] = matchTracks(tracks, DEFAULT_LYRICS.query);
  if (!track) return null;
  if (hasLyricsFile(track.path)) return track.path;
  const copy = path.join(dirs.root, `lyrics-song${path.extname(track.path)}`);
  fs.copyFileSync(track.path, copy);
  fs.copyFileSync(DEFAULT_LYRICS.file, path.join(dirs.root, 'lyrics-song.lrc'));
  relocateTrack(dirs.appData, track.id, copy);
  return copy;
}

/** Records one scene and returns the raw file with the area to keep. */
async function capture(scene, app, display, dirs) {
  await app.closeDialogs();
  try {
    await app.setPrefs({ ...COMMON_PREFS, ...scene.prefs });
    const crop = await scene.show(app);
    await app.settle();
    await app.assertDialogs(scene.dialogs ?? 0);
    const raw = path.join(dirs.out, `${scene.id}.${scene.seconds ? 'mkv' : 'png'}`);
    if (scene.seconds) {
      const area = { width: WINDOW.width * WINDOW.scale, height: WINDOW.height * WINDOW.scale, seconds: scene.seconds };
      await Promise.all([recordDisplay(display, area, raw), scene.during?.(app)]);
    } else {
      fs.writeFileSync(raw, await app.driver.screenshot());
    }
    return { scene, raw, crop };
  } finally {
    await scene.after?.(app);
  }
}

/** Encodes a capture. Only a picture that passes every check replaces the old one. */
async function encode({ scene, raw, crop }, dirs) {
  const output = path.join(dirs.out, `${scene.id}.webp`);
  const result = scene.seconds ? await encodeAnimation(raw, output) : await encodeStill(raw, output, crop);
  fs.copyFileSync(output, path.join(MEDIA, `${scene.id}.webp`));
  return result;
}

function creditSong(song) {
  const tags = readTags(song);
  if (!tags.title || !tags.artist) {
    console.warn('The song has no title or artist tag, so the README still names the old one.');
    return;
  }
  for (const [name, by] of [['README.md', 'by'], ['README.pl.md', '–']]) {
    const file = path.join(ROOT, name);
    const text = fs.readFileSync(file, 'utf8');
    const updated = updateCredit(text, tags, by);
    if (updated !== text) fs.writeFileSync(file, updated);
  }
}

/** Returns how many pictures failed. */
async function update(options, cleanup, signal) {
  const missing = PROGRAMS.filter((program) => !onPath(program));
  if (missing.length > 0) throw new Error(`Missing programs: ${missing.join(', ')}. See "README pictures" in DEVELOPMENT.md.`);

  const library = findLibrary();
  const tracks = library ? readTracks(library) : [];
  const song = options.pick ? await pickSong(tracks, { signal }) : resolveSong(options.song ?? DEFAULT_SONG, tracks);

  if (options.build) {
    console.log('Building the app…');
    execFileSync('npx', ['tauri', 'build', '--debug', '--no-bundle'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  if (!fs.existsSync(BINARY)) throw new Error('There is no build yet. Run again without --no-build.');

  const dirs = createWorkspace(cleanup, { keep: options['keep-temp'] });
  if (library) await createDemoLibrary(library, dirs.appData);
  const needsLyrics = options.scenes.some(({ needs }) => needs === 'lyrics');
  const lyricsSong = needsLyrics ? chooseLyricsSong({ option: options['lyrics-song'], song, tracks, dirs }) : null;
  const songs = [...new Set([song, lyricsSong].filter(Boolean))];

  const { driver, display } = await openApp(cleanup, dirs, { binary: BINARY, args: songs, ...WINDOW });
  const app = new App(driver, WINDOW.scale);
  app.lyricsIndex = songs.indexOf(lyricsSong);
  await app.prepare();
  const { title, artist } = await app.play(0, options.startMs);
  console.log(`Playing ${artist} – ${title}`);

  const available = { library: library !== null, lyrics: lyricsSong !== null };
  let failed = 0;
  const fail = (scene, error) => {
    signal.throwIfAborted();
    failed += 1;
    console.error(`  ✗ ${scene.id.padEnd(24)} ${error.message}`);
  };

  // Encoding waits until the end: it would take the processor away from the recordings.
  const captures = [];
  for (const scene of options.scenes) {
    signal.throwIfAborted();
    if (scene.needs && !available[scene.needs]) {
      console.warn(`  - ${scene.id.padEnd(24)} skipped: no ${scene.needs} on this computer`);
      continue;
    }
    try {
      captures.push(await capture(scene, app, display, dirs));
    } catch (e) {
      fail(scene, e);
    }
  }
  await driver.stop();

  console.log(`Optimizing ${captures.length} pictures…`);
  const queue = captures.values();
  const work = async () => {
    for (const item of queue) {
      try {
        const { size, width, height, step } = await encode(item, dirs);
        const kilobytes = String(Math.round(size / 1000)).padStart(5);
        console.log(`  ✓ ${item.scene.id.padEnd(24)} ${`${width}×${height}`.padEnd(10)} ${kilobytes} kB  quality ${step.quality}`);
        if (item.scene.id === 'demo_nowplaying') creditSong(song);
      } catch (e) {
        fail(item.scene, e);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, work));
  return failed;
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) return console.log(HELP);
  if (options.list) return console.log(SCENES.map(({ id, seconds }) => (seconds ? `${id} (animated)` : id)).join('\n'));
  if (process.platform !== 'linux') throw new Error('This script needs Linux.');

  const cleanup = new Cleanup();
  const stopped = new AbortController();
  for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.once(name, async () => {
      stopped.abort(new Error('Stopped'));
      await cleanup.run();
      process.exit(code);
    });
  }
  try {
    const failed = await update(options, cleanup, stopped.signal);
    if (failed > 0) throw new Error(`${failed} picture(s) failed and kept their old version.`);
  } catch (e) {
    // Whatever broke while shutting down is not worth reporting.
    throw stopped.signal.aborted ? stopped.signal.reason : e;
  } finally {
    await cleanup.run();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
