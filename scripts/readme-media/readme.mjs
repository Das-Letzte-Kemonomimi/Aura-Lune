// The line of the README that names the song in the pictures.

import { execFileSync } from 'node:child_process';

const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Title and artist from the tags of a file. */
export function readTags(file) {
  const json = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags:stream_tags', '-of', 'json', file], { encoding: 'utf8' });
  const { format, streams = [] } = JSON.parse(json);
  const tags = Object.assign({}, ...streams.map((stream) => stream.tags), format?.tags);
  const read = (name) => Object.entries(tags).find(([key]) => key.toLowerCase() === name)?.[1];
  return { title: read('title'), artist: read('artist') };
}

/** Writes the song between the `media-song` comments. Text without them stays as it is. */
export function updateCredit(text, { title, artist }, by) {
  const credit = `<i>${escapeHtml(title)}</i> ${by} ${escapeHtml(artist)}`;
  return text.replace(/(<!-- media-song -->).*?(<!-- \/media-song -->)/gs, (_, open, close) => `${open}${credit}${close}`);
}
