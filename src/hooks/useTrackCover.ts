import { useMemo, type Dispatch, type SetStateAction } from 'react';
import { invoke } from '../api/ipc';
import type { ProviderTrackMeta } from '../types/integrations';
import type { AlbumRecord, TrackRecord } from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import { isProviderUri, isRemoteUri } from '../utils/providerUri';
import { isStreamUri, type RadioStation } from '../utils/radioStation';
import { trackCoverUrl } from '../utils/trackCover';
import { useLoad } from './useLoad';
import { usePreloadedCover } from './usePreloadedCover';
import { useQueueProviderMeta } from './useQueueProviderMeta';

/** The library song whose own artwork an address names. */
function trackIdOfCover(url: string | null): number | null {
  const id = url?.match(/\/cover\/track\/(\d+)/)?.[1];
  return id ? Number(id) : null;
}

/** The cover of a library song that is known without looking into its file. */
function knownCover(track: TrackRecord | null, album: AlbumRecord | null): string | null {
  // Only for a song without an album does the backend have to look whether there is a cover.
  if (album?.is_placeholder && !track?.cover_hash) return null;
  return (track ? trackCoverUrl(track, album) : album?.cover_path) ?? null;
}

/** What plays: a library file, a streaming service's track or a radio station. */
export type PlayingSource = 'library' | 'provider' | 'radio';

export interface UseTrackCoverOptions {
  status: PlaybackStatus;
  filePath: string;
  currentPlayingTrack: TrackRecord | null;
  currentAlbum: AlbumRecord | null;
  trackDirectCover: string | null;
  setTrackDirectCover: Dispatch<SetStateAction<string | null>>;
  currentRadioStation: Pick<RadioStation, 'name' | 'url' | 'genre' | 'coverUrl'> | null;
}

/** Whether a library file, a provider's track or a radio station plays, and the cover that goes with it. */
export function useTrackCover({
  status,
  filePath,
  currentPlayingTrack,
  currentAlbum,
  trackDirectCover,
  setTrackDirectCover,
  currentRadioStation,
}: UseTrackCoverOptions) {
  const uri = status.current_track?.uri ?? '';
  const isRadio = currentRadioStation !== null || isStreamUri(filePath) || isStreamUri(uri);
  const source: PlayingSource = isProviderUri(uri) ? 'provider' : isRadio ? 'radio' : 'library';
  const metaByUri: Partial<Record<string, ProviderTrackMeta>> = useQueueProviderMeta(useMemo(() => [{ uri }], [uri]));
  const providerMeta = metaByUri[uri] ?? null;

  const libraryCover = knownCover(currentPlayingTrack, currentAlbum);
  const path = currentPlayingTrack?.path || filePath || uri;
  const coverFile = libraryCover || isRemoteUri(path) ? '' : path;
  useLoad(
    [coverFile, path, libraryCover].join('|'),
    async () => (coverFile ? invoke<string | null>('get_track_cover', { trackPath: coverFile }) : null),
    setTrackDirectCover,
    () => setTrackDirectCover(null),
  );

  const coverOf = {
    provider: () => status.provider_cover_url || providerMeta?.cover_url,
    radio: () => status.live_stream_cover_url || currentRadioStation?.coverUrl,
    library: () => {
      if (libraryCover) return libraryCover;
      // Until the cover of a new song is found, `trackDirectCover` is still that of the previous one.
      const owner = trackIdOfCover(trackDirectCover);
      const isPrevious = owner !== null && currentPlayingTrack !== null && owner !== currentPlayingTrack.id;
      return isPrevious ? null : trackDirectCover;
    },
  };
  const contextOf = { provider: uri, radio: currentRadioStation?.url || uri || 'radio', library: 'library' };
  const { coverUrl: currentCover, isLoading: isCoverLoading } = usePreloadedCover({
    targetUrl: coverOf[source]() || null,
    fallbackUrl: source === 'radio' ? currentRadioStation?.coverUrl : null,
    contextKey: contextOf[source],
  });

  return { currentCover, isCoverLoading, source, providerMeta };
}
