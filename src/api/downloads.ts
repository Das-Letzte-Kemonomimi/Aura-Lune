import type { YtDlpJobDto } from '../types/downloads';
import { errorMessage, invoke } from './ipc';

/**
 * Adds a YouTube track, album or playlist to the download queue with the default download
 * settings, and returns its job. A missing yt-dlp is announced by `invoke` itself.
 */
export function enqueueYouTubeDownload(
  kind: 'track' | 'album' | 'playlist',
  externalId: string,
  title: string,
): Promise<YtDlpJobDto> {
  return invoke<YtDlpJobDto>('ytdlp_enqueue_provider_items', {
    request: { provider_id: 'youtube', kind, external_id: externalId, title },
  });
}

/** Adds one YouTube track to the download queue without waiting for it; a failure is only logged. */
export function downloadYouTubeTrack(externalId: string, title: string): void {
  void enqueueYouTubeDownload('track', externalId, title).catch((e: unknown) =>
    console.warn('Failed to queue the YouTube download:', errorMessage(e)),
  );
}
