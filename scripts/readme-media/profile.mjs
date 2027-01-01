// The demo library: a copy of the user's database without their settings, logins or listening
// history. The tracks and covers are real; plays, tempo and keys are generated.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

const DATABASE = 'auralune_library.db';
/** The app may be writing to its library at the same time, so wait for it. */
const SHARED = { readOnly: true, timeout: 10_000 };
const DAY = 86_400;
const HISTORY_DAYS = 365;

/** All settings of the demo app. Nothing is copied from the user's, so no login can slip through. */
export const DEMO_SETTINGS = {
  active_theme_id: 'cyber-kitsune',
  album_playback_mode: 'replace',
  app_language: 'en',
  auto_fetch_covers_bg: 'false',
  autoplay_enabled: 'false',
  desktop_notifications_enabled: 'false',
  discord_rpc_enabled: 'false',
  library_check_on_startup: 'false',
  library_watch_folders: 'false',
  listening_history_enabled: 'false',
  playback_volume: '1',
  restore_session_on_startup: 'false',
  sound_analysis_enabled: 'false',
  tempo_analysis_enabled: 'false',
  tools_auto_update: 'false',
  update_check_enabled: 'false',
};

/** Tables that say something about the user or their devices rather than about the music. */
const PRIVATE_TABLES = [
  'app_settings', 'device_sound_profiles', 'dsp_presets', 'play_events', 'playback_bookmarks', 'queue_state',
  'smart_playlists', 'stem_projects', 'track_bookmarks', 'track_path_aliases',
];

/** A small repeatable random generator (mulberry32). */
export function createRandom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (probability) => next() < probability,
    /** An index, each as likely as its weight. */
    weighted: (weights) => {
      let rest = next() * weights.reduce((sum, weight) => sum + weight, 0);
      const index = weights.findIndex((weight) => (rest -= weight) < 0);
      return index < 0 ? weights.length - 1 : index;
    },
  };
}

const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].flatMap((note) => [`${note} Maj`, `${note} m`]);
/** Listening by hour of the day: quiet nights, a small morning peak, long evenings. */
const HOUR_WEIGHTS = [2, 1, 0, 0, 0, 0, 1, 3, 5, 5, 4, 4, 5, 5, 5, 6, 8, 10, 12, 14, 16, 16, 12, 6];

/** When each track joined the library and how it sounds. Albums join whole, most before the history starts. */
function inventDetails(random, albums, now) {
  return albums.flatMap((album) => {
    const daysAgo = random.chance(0.35) ? random.int(HISTORY_DAYS, HISTORY_DAYS + 120) : random.int(4, HISTORY_DAYS);
    const tempo = random.int(82, 148);
    return album.map((track) => ({
      id: track.id,
      added_at: now - daysAgo * DAY,
      bpm: Math.min(196, Math.max(58, tempo + random.int(-26, 26))),
      initial_key: KEYS[random.weighted(KEYS.map((_, i) => 1 + ((i * 7) % 11)))],
      is_favorite: Number(random.chance(0.08)),
      rating: random.chance(0.15) ? random.int(3, 5) : 0,
    }));
  });
}

/** What plays in one sitting, and the settings every event of it shares. */
function inventSession(random, { albums, albumWeights, tracks, trackWeights }) {
  const album = random.chance(0.45) ? albums[random.weighted(albumWeights)] : null;
  const shuffle = album === null && random.chance(0.7);
  const sped = random.chance(0.25);
  const settings = {
    shuffle: Number(shuffle),
    loop_mode: 'none',
    dsp_engine: sped ? 'RubberBand' : 'Bypass',
    tempo_ratio: sped ? 1.15 : 1,
    pitch_semitones: 0,
    eq_enabled: Number(random.chance(0.3)),
    source_kind: 'queue',
  };
  const playlist = album
    ? album.slice(0, random.int(4, 16))
    : Array.from({ length: random.int(4, 14) }, () => tracks[random.weighted(trackWeights)]);
  return { settings, playlist };
}

/** Invents what the user's own data would reveal or lacks. Same tracks, day and seed: same result. */
export function generateHistory(tracks, { now, utcOffsetMin, seed = 20 }) {
  if (tracks.length === 0) return { details: [], events: [] };
  const random = createRandom(seed);
  const today = Math.floor((now + utcOffsetMin * 60) / DAY);
  const albums = [...Map.groupBy(tracks, (track) => track.album_id ?? `track-${track.id}`).values()];
  const details = inventDetails(random, albums, now);
  const addedAt = new Map(details.map((track) => [track.id, track.added_at]));
  // A few favourite albums and tracks get most of the plays, as in real listening.
  const albumWeights = albums.map(() => 1 / (random.int(1, albums.length) + 2));
  const trackWeights = tracks.map(() => 1 / (random.int(1, tracks.length) + 12));
  const library = { albums, albumWeights, tracks, trackWeights };
  const events = [];

  /** Plays one session from `clock` on and returns when it ends. */
  const play = (clock) => {
    const { settings, playlist } = inventSession(random, library);
    for (const track of playlist) {
      const skipped = random.chance(0.13);
      const listened = Math.round(track.duration_ms * (skipped ? 0.05 + random.next() * 0.3 : 1));
      const endedAt = clock + Math.max(1, Math.round(listened / 1000 / settings.tempo_ratio));
      if (endedAt > now) break;
      if (addedAt.get(track.id) <= clock) {
        events.push({
          play_key: `demo-${events.length}`,
          track_id: track.id,
          started_at: clock,
          ended_at: endedAt,
          utc_offset_min: utcOffsetMin,
          listened_ms: listened,
          track_duration_ms: track.duration_ms,
          end_position_ms: listened,
          end_reason: skipped ? 'skipped' : 'completed',
          counted: Number(!skipped),
          ...settings,
        });
      }
      clock = endedAt + random.int(1, 4);
    }
    return clock;
  };

  for (let daysAgo = HISTORY_DAYS; daysAgo >= 0; daysAgo -= 1) {
    const day = today - daysAgo;
    const weekend = [2, 3].includes(((day % 7) + 7) % 7); // Day 0, 1 January 1970, was a Thursday.
    if (daysAgo > 23 && !random.chance(weekend ? 0.9 : 0.78)) continue;

    const starts = Array.from({ length: random.int(1, weekend ? 3 : 2) }, () => random.weighted(HOUR_WEIGHTS));
    let clock = 0;
    for (const hour of starts.toSorted((a, b) => a - b)) {
      clock = play(Math.max(clock + 45 * 60, day * DAY - utcOffsetMin * 60 + hour * 3600 + random.int(0, 3000)));
    }
  }
  return { details, events };
}

function insertAll(db, table, rows) {
  if (rows.length === 0) return;
  const columns = Object.keys(rows[0]);
  const insert = db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((c) => `:${c}`).join(', ')})`);
  for (const row of rows) insert.run(row);
}

/** Turns a copy of a library into the demo library. */
export function anonymize(db, { now, utcOffsetMin, sourceDir, targetDir }) {
  const folders = JSON.parse(db.prepare("SELECT value FROM app_settings WHERE key = 'library.scanRoots'").get()?.value ?? '[]');
  const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({ name }) => name));

  db.exec('BEGIN');
  for (const table of PRIVATE_TABLES) if (existing.has(table)) db.exec(`DELETE FROM ${table}`);
  insertAll(db, 'app_settings', Object.entries(DEMO_SETTINGS).map(([key, value]) => ({ key, value })));

  // The generated tempo and keys take the place of the analysed ones.
  db.exec('DELETE FROM track_chords');

  // The wallpaper of a theme is the user's own picture.
  db.exec('UPDATE themes SET background_ref = NULL');

  // Files opened once from a download or desktop folder are not part of the collection.
  if (folders.length > 0) {
    const isInFolder = (file, folder) => {
      const sep = folder.includes('\\') ? '\\' : '/';
      const prefix = folder.endsWith(sep) ? folder : `${folder}${sep}`;
      return file.startsWith(prefix);
    };
    const remove = db.prepare('DELETE FROM tracks WHERE id = ?');
    for (const { id, path: file } of db.prepare('SELECT id, path FROM tracks').all()) {
      if (!folders.some((folder) => isInFolder(file, folder))) remove.run(id);
    }
  }
  db.prepare('UPDATE albums SET cover_path = replace(cover_path, ?, ?)').run(sourceDir, targetDir);

  const tracks = db.prepare('SELECT id, album_id, duration_ms FROM tracks WHERE duration_ms > 0 ORDER BY path').all();
  const { details, events } = generateHistory(tracks, { now, utcOffsetMin });
  const update = db.prepare(
    `UPDATE tracks SET added_at = :added_at, bpm = :bpm, initial_key = :initial_key,
       is_favorite = :is_favorite, rating = :rating WHERE id = :id`,
  );
  for (const row of details) update.run(row);
  insertAll(db, 'play_events', events);
  db.exec(`
    UPDATE tracks SET
      play_count = (SELECT COUNT(*) FROM play_events e WHERE e.track_id = tracks.id AND e.counted = 1),
      last_played_at = (SELECT MAX(started_at) FROM play_events e WHERE e.track_id = tracks.id AND e.counted = 1),
      total_play_time_ms = (SELECT COALESCE(SUM(listened_ms), 0) FROM play_events e WHERE e.track_id = tracks.id);
  `);
  db.exec('COMMIT');
  // Deleted rows stay readable in the file until it is rewritten.
  db.exec('VACUUM');
}

/** Where the installed app keeps its library, or `null` when there is none. */
export function findLibrary(env = process.env) {
  const base = env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
  const dir = path.join(base, 'com.auralune.player');
  return fs.existsSync(path.join(dir, DATABASE)) ? dir : null;
}

/** Local tracks of the library, for choosing a song. Never writes to it. */
export function readTracks(sourceDir) {
  const db = new DatabaseSync(path.join(sourceDir, DATABASE), SHARED);
  try {
    return db
      .prepare(
        `SELECT t.id, t.path, t.title, t.artist, a.title AS album, t.duration_ms
         FROM tracks t LEFT JOIN albums a ON a.id = t.album_id ORDER BY t.artist, a.title, t.track_no`,
      )
      .all()
      .filter((track) => fs.existsSync(track.path));
  } finally {
    db.close();
  }
}

/** Copies the library in `sourceDir` to `targetDir` and anonymizes the copy. */
export async function createDemoLibrary(sourceDir, targetDir) {
  const target = path.join(targetDir, DATABASE);
  const source = new DatabaseSync(path.join(sourceDir, DATABASE), SHARED);
  try {
    await backup(source, target);
  } finally {
    source.close();
  }
  for (const folder of ['cache/covers', 'cache/thumbs']) {
    const from = path.join(sourceDir, folder);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(targetDir, folder), { recursive: true });
  }
  const db = new DatabaseSync(target);
  try {
    const now = Math.floor(Date.now() / 1000);
    anonymize(db, { now, utcOffsetMin: -new Date().getTimezoneOffset(), sourceDir, targetDir });
  } finally {
    db.close();
  }
}

/** Points a track of the demo library at another file, e.g. a copy with lyrics next to it. */
export function relocateTrack(targetDir, id, file) {
  const db = new DatabaseSync(path.join(targetDir, DATABASE));
  try {
    db.prepare('UPDATE tracks SET path = ? WHERE id = ?').run(file, id);
  } finally {
    db.close();
  }
}
