// Which song plays in the pictures.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

const normalize = (text) =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('ł', 'l').replaceAll('Ł', 'l').toLowerCase().trim();

export const describeTrack = ({ title, artist, album, path: file }) =>
  `${artist} – ${title}${album ? ` (${album})` : ''}\n     ${file}`;

/** Tracks whose title, artist and album together contain every word of the query. */
export function matchTracks(tracks, query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const matches = tracks.filter((track) => {
    const text = normalize(`${track.title} ${track.artist} ${track.album ?? ''}`);
    return words.every((word) => text.includes(word));
  });
  const exact = matches.filter((track) => normalize(track.title) === normalize(query));
  return exact.length > 0 ? exact : matches;
}

/** The file for `--song`: a path, or words that match exactly one track of the library. */
export function resolveSong(query, tracks) {
  const file = path.resolve(query.replace(/^~(?=\/)/, os.homedir()));
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;

  const matches = matchTracks(tracks, query);
  if (matches.length === 1) return matches[0].path;
  if (matches.length === 0) throw new Error(`No file or library track matches "${query}".`);
  const shown = matches.slice(0, 10).map((track) => `  ${describeTrack(track)}`);
  const more = matches.length > 10 ? [`  … and ${matches.length - 10} more`] : [];
  throw new Error([`"${query}" matches ${matches.length} tracks. Add words, or pass the path of one:`, ...shown, ...more].join('\n'));
}

/** Asks for a song in the terminal. */
export async function pickSong(tracks, { input = process.stdin, output = process.stdout, signal } = {}) {
  if (tracks.length === 0) throw new Error('--pick needs an Auralune library on this computer.');
  const terminal = readline.createInterface({ input, output });
  try {
    for (;;) {
      const query = await terminal.question('Search for a song (title, artist or album): ', { signal });
      const matches = matchTracks(tracks, query).slice(0, 20);
      if (matches.length === 0) {
        output.write('Nothing found.\n');
        continue;
      }
      matches.forEach((track, i) => output.write(`${String(i + 1).padStart(3)}. ${describeTrack(track)}\n`));
      const chosen = matches[Number(await terminal.question('Number, or Enter to search again: ', { signal })) - 1];
      if (chosen) return chosen.path;
    }
  } finally {
    terminal.close();
  }
}

/** `83`, `1:23` or `0:01:23` in milliseconds. */
export function parseTime(text) {
  if (!/^\d+(:[0-5]?\d){0,2}$/.test(text)) throw new Error(`"${text}" is not a time such as 1:23.`);
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000;
}
