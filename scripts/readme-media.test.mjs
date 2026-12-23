import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseOptions } from './readme-media.mjs';
import { toPixels } from './readme-media/app.mjs';
import { firstThatFits, readWebp } from './readme-media/encode.mjs';
import { DEMO_SETTINGS, anonymize, generateHistory } from './readme-media/profile.mjs';
import { updateCredit } from './readme-media/readme.mjs';
import { SCENES, selectScenes } from './readme-media/scenes.mjs';
import { Cleanup, sandboxed } from './readme-media/session.mjs';
import { matchTracks, parseTime, resolveSong } from './readme-media/song.mjs';

const TRACKS = [
  { id: 1, title: 'Omnia Sol Temperat', artist: 'In Extremo', album: 'Am Goldenen Rhein', path: '/m/cd/06.mp3' },
  { id: 2, title: 'Omnia Sol Temperat', artist: 'In Extremo', album: 'Live', path: '/m/dvd/19.mp3' },
  { id: 3, title: 'Skrzydła Białe', artist: 'Das Letzte Kemonomimi', album: null, path: '/m/s.flac' },
  { id: 4, title: '春泥棒', artist: 'ヨルシカ', album: '創作', path: '/m/h.flac' },
  { id: 5, title: '春泥棒 (Live)', artist: 'ヨルシカ', album: '月光', path: '/m/l.flac' },
];

describe('options', () => {
  it('builds and captures everything by default', () => {
    const options = parseOptions([]);
    expect(options.build).toBe(true);
    expect(options.scenes).toEqual(SCENES);
    expect(options.startMs).toBeUndefined();
  });

  it('reads flags, times and patterns', () => {
    const options = parseOptions(['--no-build', '--start', '1:23', '--only', 'library, stats_*']);
    expect(options.build).toBe(false);
    expect(options.startMs).toBe(83_000);
    expect(options.scenes.map(({ id }) => id).filter((id) => !id.startsWith('stats_'))).toEqual(['library']);
    expect(options.scenes.length).toBeGreaterThan(5);
  });

  it.each([[['--only', 'librari']], [['--only', ',']], [['--start', '1:75']], [['--song', 'a', '--pick']], [['--nope']]])('refuses %j', (argv) => {
    expect(() => parseOptions(argv)).toThrow();
  });

  it('matches whole names, not parts', () => {
    expect(() => selectScenes('stats')).toThrow('stats');
  });

  it.each([['83', 83_000], ['0:05', 5000], ['1:00:01', 3_601_000]])('reads the time %s', (text, ms) => {
    expect(parseTime(text)).toBe(ms);
  });
});

describe('choosing a song', () => {
  it('ignores case, accents and word order', () => {
    expect(resolveSong('BIALE skrzydla', TRACKS)).toBe('/m/s.flac');
  });

  it('prefers an exact title over longer ones', () => {
    expect(resolveSong('春泥棒', TRACKS)).toBe('/m/h.flac');
  });

  it('takes the path of any file', () => {
    expect(resolveSong(import.meta.filename, [])).toBe(import.meta.filename);
  });

  it('lists the choices instead of guessing', () => {
    expect(() => resolveSong('omnia', TRACKS)).toThrow(/2 tracks[\s\S]*06\.mp3[\s\S]*19\.mp3/);
    expect(resolveSong('omnia live', TRACKS)).toBe('/m/dvd/19.mp3');
  });

  it('says when nothing matches', () => {
    expect(() => resolveSong('pawane', TRACKS)).toThrow('pawane');
    expect(matchTracks(TRACKS, '  ')).toEqual([]);
  });
});

describe('demo library', () => {
  const NOW = 1_798_000_000;
  const tracks = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, album_id: Math.floor(i / 6), duration_ms: 200_000 }));

  it('is the same for the same day and different for another seed', () => {
    const history = generateHistory(tracks, { now: NOW, utcOffsetMin: 60 });
    expect(generateHistory(tracks, { now: NOW, utcOffsetMin: 60 })).toEqual(history);
    expect(generateHistory(tracks, { now: NOW, utcOffsetMin: 60, seed: 1 })).not.toEqual(history);
  });

  it('has a full, consistent year', () => {
    const { details, events } = generateHistory(tracks, { now: NOW, utcOffsetMin: 60 });
    const added = new Map(details.map((track) => [track.id, track.added_at]));
    expect(events.length).toBeGreaterThan(500);
    expect(NOW - events[0].started_at).toBeGreaterThan(300 * 86_400);
    let previousEnd = 0;
    for (const event of events) {
      expect(event.started_at).toBeGreaterThanOrEqual(Math.max(previousEnd, added.get(event.track_id)));
      expect(event.ended_at).toBeLessThanOrEqual(NOW);
      expect(event.listened_ms).toBeLessThanOrEqual(event.track_duration_ms);
      previousEnd = event.ended_at;
    }
  });

  it('keeps the music and nothing personal', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE albums (id INTEGER PRIMARY KEY, title TEXT, cover_path TEXT);
      CREATE TABLE themes (id TEXT, background_ref TEXT);
      CREATE TABLE track_chords (track_id INTEGER);
      CREATE TABLE queue_state (queue_json TEXT);
      CREATE TABLE tracks (id INTEGER PRIMARY KEY, path TEXT, title TEXT, album_id INTEGER, duration_ms INTEGER, added_at INTEGER,
        bpm REAL, initial_key TEXT, is_favorite INTEGER, rating INTEGER, play_count INTEGER, last_played_at INTEGER, total_play_time_ms INTEGER);
      CREATE TABLE play_events (play_key TEXT, track_id INTEGER, started_at INTEGER, ended_at INTEGER, utc_offset_min INTEGER,
        listened_ms INTEGER, track_duration_ms INTEGER, end_position_ms INTEGER, end_reason TEXT, counted INTEGER, shuffle INTEGER,
        loop_mode TEXT, dsp_engine TEXT, tempo_ratio REAL, pitch_semitones REAL, eq_enabled INTEGER, source_kind TEXT);
      INSERT INTO app_settings VALUES ('lastfm_session_key', 'secret'), ('library.scanRoots', '["/home/me/Music"]');
      INSERT INTO albums VALUES (1, 'Album', '/data/cache/covers/a.jpg');
      INSERT INTO themes VALUES ('cyber-kitsune', 'auralune-media://my-photo.png');
      INSERT INTO queue_state VALUES ('[]');
      INSERT INTO tracks (id, path, title, album_id, duration_ms) VALUES
        (1, '/home/me/Music/a.flac', 'Kept', 1, 200000), (2, '/home/me/Downloads/b.flac', 'Private', NULL, 200000),
        (3, '/home/me/Music2/c.flac', 'Elsewhere', NULL, 200000);
      INSERT INTO play_events (play_key, track_id) VALUES ('mine', 1);
    `);
    anonymize(db, { now: NOW, utcOffsetMin: 60, sourceDir: '/data', targetDir: '/tmp/demo' });

    const settings = db.prepare('SELECT key, value FROM app_settings').all();
    expect(Object.fromEntries(settings.map(({ key, value }) => [key, value]))).toEqual(DEMO_SETTINGS);
    expect(db.prepare('SELECT title FROM tracks').all().map(({ title }) => title)).toEqual(['Kept']);
    expect(db.prepare('SELECT cover_path FROM albums').get().cover_path).toBe('/tmp/demo/cache/covers/a.jpg');
    expect(db.prepare('SELECT background_ref FROM themes').get().background_ref).toBeNull();
    expect(db.prepare('SELECT COUNT(*) AS n FROM queue_state').get().n).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM play_events WHERE play_key = 'mine'").get().n).toBe(0);
    const { play_count: counted } = db.prepare('SELECT play_count FROM tracks').get();
    expect(counted).toBe(db.prepare('SELECT SUM(counted) AS n FROM play_events').get().n);
    db.close();
  });
});

describe('isolation', () => {
  it('hides the runtime folder and lets only the given sockets through', () => {
    const command = sandboxed('/run/user/1000', ['pulse'], ['app', '--flag']);
    expect(command.join(' ')).toContain('--tmpfs /run/user/1000 --bind /run/user/1000/pulse /run/user/1000/pulse -- app --flag');
  });

  it('undoes every step once, newest first, even when one fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cleanup = new Cleanup();
    const order = [];
    cleanup.add(() => order.push('first'));
    cleanup.add(() => {
      throw new Error('broken');
    });
    cleanup.add(() => order.push('last'));
    await Promise.all([cleanup.run(), cleanup.run()]);
    expect(order).toEqual(['last', 'first']);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('optimizing', () => {
  afterEach(() => vi.restoreAllMocks());

  it('stops at the first step that fits', async () => {
    const encode = vi.fn(async ({ quality }) => quality * 10);
    expect(await firstThatFits([{ quality: 90 }, { quality: 70 }, { quality: 50 }], 700, encode)).toEqual({ step: { quality: 70 }, size: 700 });
    expect(encode).toHaveBeenCalledTimes(2);
  });

  it('fails when even the last step is too large', async () => {
    await expect(firstThatFits([{ quality: 90 }], 10, async () => 5000)).rejects.toThrow('limit');
  });

  it('keeps the crop inside the panel', () => {
    expect(toPixels({ x: 10.3, y: 20, width: 100.4, height: 50 }, 2)).toEqual({ x: 21, y: 40, width: 200, height: 100 });
  });
});

describe('README', () => {
  const ROOT = path.resolve(import.meta.dirname, '..');

  it('names the song between the comments only', () => {
    const text = 'Playing <!-- media-song --><i>Old</i> by X<!-- /media-song -->. More';
    expect(updateCredit(text, { title: 'A & B', artist: 'Y$&' }, 'by')).toBe(
      'Playing <!-- media-song --><i>A &amp; B</i> by Y$&amp;<!-- /media-song -->. More',
    );
    expect(updateCredit('No comments', { title: 'A', artist: 'B' }, 'by')).toBe('No comments');
  });

  it.each(['README.md', 'README.pl.md'])('%s shows every picture once and credits the song', (name) => {
    const text = fs.readFileSync(path.join(ROOT, name), 'utf8');
    const shown = [...text.matchAll(/docs\/media\/([^"]+\.webp)/g)].map(([, file]) => file);
    expect(shown.sort()).toEqual(SCENES.map(({ id }) => `${id}.webp`).sort());
    expect(text).toMatch(/<!-- media-song --><i>.+<\/i>.+<!-- \/media-song -->/);
  });

  it('has a valid picture for every scene', () => {
    for (const { id, seconds } of SCENES) {
      const file = path.join(ROOT, 'docs/media', `${id}.webp`);
      expect(fs.existsSync(file), id).toBe(true);
      expect(readWebp(file).animated, id).toBe(Boolean(seconds));
    }
  });
});
