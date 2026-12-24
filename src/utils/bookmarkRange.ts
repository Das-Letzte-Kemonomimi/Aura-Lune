import type { TrackBookmarkDto } from '../types/player';

const START_NAME = /\b(a|punkt a|start|pocz[aą]tek)\b/i;
const END_NAME = /\b(b|punkt b|stop|end|koniec)\b/i;

/** The bookmarks that mark a section: the ones named after its start and end, or else the first two. */
export function findBookmarkRange<B extends Pick<TrackBookmarkDto, 'id' | 'name'>>(bookmarks: readonly B[]): [start: B, end: B] | null {
  if (bookmarks.length < 2) return null;
  const start = bookmarks.find((bookmark) => START_NAME.test(bookmark.name)) ?? bookmarks[0];
  const end = bookmarks.find((bookmark) => END_NAME.test(bookmark.name) && bookmark.id !== start.id) ?? bookmarks[1];
  return [start, end];
}
