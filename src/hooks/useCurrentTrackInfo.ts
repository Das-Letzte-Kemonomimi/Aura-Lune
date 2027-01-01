import { useEffect, useMemo } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { Translations } from '../i18n';
import type { ProviderTrackMeta } from '../types/integrations';
import type { AlbumRecord, TrackRecord } from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import type { QueueItem } from '../types/queue';
import { basenameOf } from '../utils/exportPaths';
import { readCachedKeyBpm } from '../utils/keyBpmCache';
import { isStreamUri } from '../utils/radioStation';
import { useDspSummary } from './useDspSummary';
import { useStableCallback } from './useStableCallback';
import { useTrackCover, type UseTrackCoverOptions } from './useTrackCover';
import { useTrackResolution, type UseTrackResolutionOptions } from './useTrackResolution';
import { useTrackWaveform } from './useTrackWaveform';

const UNKNOWN_ARTIST = 'Unknown Artist';

export interface UseCurrentTrackInfoOptions
  extends UseTrackResolutionOptions,
    Pick<UseTrackCoverOptions, 'trackDirectCover' | 'setTrackDirectCover' | 'currentRadioStation'> {
  isLibraryEmpty: boolean;
  loc: Translations;
}

/** The names that can stand for what plays. */
interface Playing {
  station: UseTrackCoverOptions['currentRadioStation'];
  liveTitle: string | null;
  track: TrackRecord | null;
  status: PlaybackStatus;
  providerMeta: ProviderTrackMeta | null;
}

function titleOf({ station, liveTitle, track, status, providerMeta }: Playing, filePath: string): string | null {
  const engineTitle = status.current_track?.title;
  return (
    liveTitle ||
    station?.name ||
    track?.title ||
    (isStreamUri(engineTitle) ? null : engineTitle) ||
    providerMeta?.title ||
    (filePath ? basenameOf(filePath) : null)
  );
}

function artistOf({ station, liveTitle, track, status, providerMeta }: Playing): string | null {
  if (station) return liveTitle ? station.name : station.genre || 'Anime & Internet Radio';
  const names = [status.current_track?.artist, providerMeta?.artist];
  return track?.artist || names.find((name) => name && name !== UNKNOWN_ARTIST) || null;
}

/** What the desktop's media controls show of a song. */
function mediaMetadata({ track, status }: Playing, album: AlbumRecord | null, artUrl: string | null) {
  const song: Partial<TrackRecord> = track ?? {};
  const engineTrack: Partial<QueueItem> = status.current_track ?? {};
  return {
    title: song.title || engineTrack.title,
    artist: song.artist || engineTrack.artist || UNKNOWN_ARTIST,
    album: album?.title || engineTrack.album || 'Auralune Player',
    durationMs: song.duration_ms || engineTrack.duration_ms || status.duration_ms || 0,
    artUrl,
    trackId: song.id ?? engineTrack.track_id ?? null,
    albumId: album?.id ?? song.album_id ?? null,
  };
}

/** Tells the desktop's media controls what plays. Radio stations are announced by the Rust side. */
function useMediaControlsSync(metadata: ReturnType<typeof mediaMetadata>, isRadio: boolean) {
  const send = useStableCallback(() => {
    invoke('update_mpris_metadata', metadata).catch(logFailure('Failed to update MPRIS metadata'));
  });
  const shown = metadata.title && !isRadio ? JSON.stringify(metadata) : null;
  useEffect(() => {
    if (shown !== null) send();
  }, [shown, send]);
}

/** Everything the player shows about the song, stream or station that plays. */
export function useCurrentTrackInfo(options: UseCurrentTrackInfoOptions) {
  const { isLibraryEmpty, status, filePath, currentRadioStation, loc } = options;
  const uri = status.current_track?.uri;
  const { currentPlayingTrack, currentAlbum } = useTrackResolution(options);

  const activeTrackKeyBpm = useMemo(() => {
    const { id, path, initial_key: key, bpm } = currentPlayingTrack ?? {};
    const cached = key && bpm ? null : readCachedKeyBpm({ id, uri: path ?? uri });
    return { key: key || cached?.key || null, bpm: bpm || cached?.bpm || null };
  }, [currentPlayingTrack, uri]);
  const { dspCombination, dspBadgeTitle } = useDspSummary(status, activeTrackKeyBpm);

  const { currentCover, isCoverLoading, source, providerMeta } = useTrackCover({
    ...options,
    currentPlayingTrack,
    currentAlbum,
  });
  const waveform = useTrackWaveform({ status, filePath, currentPlayingTrack, source, providerMeta });

  const liveTitle = status.live_stream_title?.trim();
  const cleanLiveTitle = liveTitle && liveTitle !== '-' ? liveTitle : null;
  const playing: Playing = {
    station: currentRadioStation,
    liveTitle: cleanLiveTitle,
    track: currentPlayingTrack,
    status,
    providerMeta,
  };
  const isPlayingRadio = source === 'radio';
  useMediaControlsSync(mediaMetadata(playing, currentAlbum, currentCover), isPlayingRadio);

  // An empty library still shows the song that comes with the app.
  const engineTitle = status.current_track?.title;
  const isDemoSong = isLibraryEmpty && (!engineTitle || engineTitle === 'Skrzydła Białe');
  const unknownArtist = isPlayingRadio ? 'Radio' : loc.player.unknownArtist;

  return {
    currentPlayingTrack,
    currentAlbum,
    activeTrackKeyBpm,
    dspCombination,
    dspBadgeTitle,
    currentCover,
    isCoverLoading,
    cleanLiveTitle,
    effectiveDisplayTitle: titleOf(playing, filePath) || (isLibraryEmpty ? 'Skrzydła Białe' : loc.player.noTrack),
    effectiveDisplayArtist: artistOf(playing) || (isDemoSong ? 'Das Letzte Kemonomimi' : unknownArtist),
    ...waveform,
  };
}
