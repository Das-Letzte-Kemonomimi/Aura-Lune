/** Window events of "Describe a playlist", so neither side needs a callback threaded to it. */
export const DESCRIBE_PLAYLIST_EVENT = 'auralune:describe-playlist';
/** A playlist was created outside the playlist manager, which should reload its list. */
export const PLAYLISTS_CHANGED_EVENT = 'auralune:playlists-changed';

function announce(name: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(name));
}

/** Opens the dialog that builds a playlist from a description. */
export function requestDescribePlaylist(): void {
  announce(DESCRIBE_PLAYLIST_EVENT);
}

export function announcePlaylistsChanged(): void {
  announce(PLAYLISTS_CHANGED_EVENT);
}
