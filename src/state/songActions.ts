/**
 * Actions on one library song that many menus offer (library rows, album pages, the queue).
 * They are window events, so a menu needs no callback threaded through the prop builders.
 */
const SONG_CREDITS_EVENT = 'auralune:song-credits';
const SONG_RADIO_EVENT = 'auralune:song-radio';

function dispatch(name: string, trackId: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<number>(name, { detail: trackId }));
}

function listen(name: string, handler: (trackId: number) => void): () => void {
  const listener = (event: Event) => {
    if (event instanceof CustomEvent && typeof event.detail === 'number') handler(event.detail);
  };
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}

/** What answers the requests below; returns the cleanup. */
export function listenToSongActions(openCredits: (trackId: number) => void, startRadio: (trackId: number) => void) {
  const stop = [listen(SONG_CREDITS_EVENT, openCredits), listen(SONG_RADIO_EVENT, startRadio)];
  return () => stop.forEach((unsubscribe) => unsubscribe());
}

/** Opens the credits and connections of a library track. */
export function requestSongCredits(trackId: number): void {
  dispatch(SONG_CREDITS_EVENT, trackId);
}

/** Replaces the queue with this library track and songs like it. */
export function requestSongRadio(trackId: number): void {
  dispatch(SONG_RADIO_EVENT, trackId);
}
