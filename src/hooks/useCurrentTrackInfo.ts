import React, { useMemo, useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { AlbumRecord, PlaybackStatus } from '../types/player';
import type { Translations } from '../i18n';
import { basenameOf } from '../utils/exportPaths';
import { readCachedKeyBpm } from '../utils/keyBpmCache';
import { useDspSummary } from './useDspSummary';
import { useTrackCover } from './useTrackCover';
import { useTrackResolution } from './useTrackResolution';
import { useTrackWaveform } from './useTrackWaveform';

export interface UseCurrentTrackInfoOptions {
  isLibraryEmpty: boolean;
  albums: AlbumRecord[];
  status: PlaybackStatus;
  filePath: string;
  activeTrackId: number | null;
  trackDirectCover: string | null;
  setTrackDirectCover: React.Dispatch<React.SetStateAction<string | null>>;
  currentRadioStation?: { name: string; url: string; genre: string; coverUrl?: string } | null;
  libraryVersion?: number;
  loc: Translations;
}

export function useCurrentTrackInfo({
  isLibraryEmpty,
  albums,
  status,
  filePath,
  activeTrackId,
  trackDirectCover,
  setTrackDirectCover,
  currentRadioStation,
  libraryVersion = 0,
  loc,
}: UseCurrentTrackInfoOptions) {
  const { currentPlayingTrack, currentAlbum } = useTrackResolution({ albums, status, filePath, activeTrackId, libraryVersion });

  // Dynamic Key & BPM with localStorage caching
  const activeTrackKeyBpm = useMemo(() => {
    let key = currentPlayingTrack?.initial_key || null;
    let bpm = currentPlayingTrack?.bpm || null;

    if (!key || !bpm) {
      const cached = readCachedKeyBpm({
        id: currentPlayingTrack?.id,
        uri: currentPlayingTrack?.path ?? status.current_track?.uri,
      });
      if (cached) {
        if (!key && cached.key) {
          key = cached.key;
        }
        if (!bpm && cached.bpm !== null) {
          bpm = cached.bpm;
        }
      }
    }
    return { key, bpm };
  }, [currentPlayingTrack, status.current_track?.uri]);

  const { dspCombination, dspBadgeText, dspBadgeTitle } = useDspSummary(status, activeTrackKeyBpm);
  const { currentCover, isCoverLoading, isPlayingRadio, isProviderTrack, activeProviderMeta } = useTrackCover({
    status,
    filePath,
    currentPlayingTrack,
    currentAlbum,
    trackDirectCover,
    setTrackDirectCover,
    currentRadioStation,
  });
  const waveform = useTrackWaveform({
    status,
    filePath,
    currentPlayingTrack,
    isPlayingRadio,
    isProviderTrack,
    activeProviderMeta,
  });

  // MPRIS metadata synchronization (radio streams sync authoritatively in Rust)
  const lastMprisSyncRef = useRef<string>('');
  useEffect(() => {
    if (isPlayingRadio) return;
    const title = currentPlayingTrack?.title || status.current_track?.title;
    if (!title) return;
    const artist = currentPlayingTrack?.artist || status.current_track?.artist || 'Unknown Artist';
    const album = currentAlbum?.title || status.current_track?.album || 'Auralune Player';
    const durationMs = currentPlayingTrack?.duration_ms || status.current_track?.duration_ms || status.duration_ms || 0;
    const artUrl = currentCover;
    const trackId = currentPlayingTrack?.id ?? status.current_track?.track_id ?? null;
    const albumId = currentAlbum?.id ?? currentPlayingTrack?.album_id ?? null;

    const syncKey = `${title}|${artist}|${album}|${durationMs}|${artUrl || ''}|${trackId ?? ''}|${albumId ?? ''}`;
    if (lastMprisSyncRef.current === syncKey) return;
    lastMprisSyncRef.current = syncKey;

    invoke('update_mpris_metadata', {
      title,
      artist,
      album,
      durationMs,
      artUrl: artUrl || null,
      trackId,
      albumId,
    }).catch((e: unknown) => console.warn('Failed to update MPRIS metadata:', errorMessage(e)));
  }, [
    currentPlayingTrack?.id,
    currentPlayingTrack?.album_id,
    currentPlayingTrack?.title,
    currentPlayingTrack?.artist,
    currentPlayingTrack?.duration_ms,
    status.current_track?.track_id,
    status.current_track?.title,
    status.current_track?.artist,
    status.current_track?.album,
    status.current_track?.duration_ms,
    status.duration_ms,
    currentAlbum?.id,
    currentAlbum?.title,
    currentCover,
    isPlayingRadio,
  ]);

  // Effective display title and artist
  const cleanLiveTitle = status.live_stream_title && status.live_stream_title.trim() !== '-' && status.live_stream_title.trim() !== ''
    ? status.live_stream_title.trim()
    : null;

  const effectiveDisplayTitle = useMemo(() => {
    if (cleanLiveTitle) {
      return cleanLiveTitle;
    }
    if (currentRadioStation?.name) {
      return currentRadioStation.name;
    }
    if (currentPlayingTrack?.title) {
      return currentPlayingTrack.title;
    }
    if (status.current_track?.title && !status.current_track.title.startsWith('http://') && !status.current_track.title.startsWith('https://')) {
      return status.current_track.title;
    }
    if (activeProviderMeta?.title) {
      return activeProviderMeta.title;
    }
    if (filePath) {
      const candidate = basenameOf(filePath);
      if (!candidate.startsWith('http')) return candidate;
    }
    if (isLibraryEmpty) {
      return 'Skrzydła Białe';
    }
    return loc.player.noTrack;
  }, [cleanLiveTitle, currentRadioStation?.name, currentPlayingTrack?.title, status.current_track?.title, activeProviderMeta?.title, filePath, isLibraryEmpty, loc.player.noTrack]);

  const effectiveDisplayArtist = useMemo(() => {
    if (currentRadioStation?.name) {
      if (cleanLiveTitle) {
        return currentRadioStation.name;
      }
      return currentRadioStation.genre || 'Anime & Internet Radio';
    }
    if (currentPlayingTrack?.artist) {
      return currentPlayingTrack.artist;
    }
    if (status.current_track?.artist && status.current_track.artist !== 'Unknown Artist') {
      return status.current_track.artist;
    }
    if (activeProviderMeta?.artist && activeProviderMeta.artist !== 'Unknown Artist') {
      return activeProviderMeta.artist;
    }
    if (isLibraryEmpty && (!status.current_track?.title || status.current_track.title === 'Skrzydła Białe')) {
      return 'Das Letzte Kemonomimi';
    }
    return isPlayingRadio ? 'Radio' : loc.player.unknownArtist;
  }, [currentRadioStation, cleanLiveTitle, currentPlayingTrack?.artist, status.current_track?.artist, activeProviderMeta?.artist, status.current_track?.title, isLibraryEmpty, isPlayingRadio, loc.player.unknownArtist]);

  return {
    currentPlayingTrack,
    currentAlbum,
    activeTrackKeyBpm,
    dspCombination,
    dspBadgeText,
    dspBadgeTitle,
    currentCover,
    isCoverLoading,
    cleanLiveTitle,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    ...waveform,
    isPlayingRadio,
  };
}
