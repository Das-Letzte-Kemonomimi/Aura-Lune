import { errorMessage, invoke } from './ipc';

/** Adds one YouTube track to the download queue. A missing yt-dlp is announced by `invoke` itself. */
export function downloadYouTubeTrack(externalId: string, title: string): void {
  void invoke('ytdlp_enqueue_provider_items', {
    request: { provider_id: 'youtube', kind: 'track', external_id: externalId, title },
  }).catch((e: unknown) => console.warn('Failed to queue the YouTube download:', errorMessage(e)));
}
