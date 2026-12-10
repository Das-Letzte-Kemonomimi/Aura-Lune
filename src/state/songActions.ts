/**
 * Actions on one library song that many menus offer (library rows, album pages, the queue).
 * They are window events, so a menu needs no callback threaded through the prop builders.
 */
export const SONG_CREDITS_EVENT = 'auralune:song-credits';
export const SONG_RADIO_EVENT = 'auralune:song-radio';

function dispatch(name: string, trackId: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<number>(name, { detail: trackId }));
}

/** Opens the credits and connections of a library track. */
export function requestSongCredits(trackId: number): void {
  dispatch(SONG_CREDITS_EVENT, trackId);
}

/** Replaces the queue with this library track and songs like it. */
export function requestSongRadio(trackId: number): void {
  dispatch(SONG_RADIO_EVENT, trackId);
}
