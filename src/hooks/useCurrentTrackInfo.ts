import React, { useMemo, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { getQueueProviderMeta } from '../api/search';
import type { TrackRecord, AlbumRecord, PlaybackStatus } from '../types/player';
import type { ProviderTrackMeta } from '../types/integrations';
import type { SpectralBandTriple, TrackWaveformData } from '../types/analysis';
import type { Translations } from '../i18n';
import { basenameOf } from '../utils/exportPaths';
import { getTransposedKey } from '../utils/harmonicMixing';
import { readCachedKeyBpm } from '../utils/keyBpmCache';
import { isProviderUri } from '../utils/providerUri';
import { usePreloadedCover } from './usePreloadedCover';
import { useTauriEvent } from './useTauriEvent';
import { useWaveformDetail } from './useWaveformDetail';
import { subscribeTrackUpdates } from '../state/trackUpdates';

export interface UseCurrentTrackInfoOptions {
  tracks: TrackRecord[];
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
  tracks,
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
  // 1. Resolve matching TrackRecord for current playback (O(1) lookup + SQLite fallback)
  const [fetchedTrack, setFetchedTrack] = useState<TrackRecord | null>(null);
  const fetchedTrackKeyRef = useRef<string>('');

  const albumById = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);

  const localPlayingTrack = useMemo(() => {
    const activeUri = status.current_track?.uri || filePath;
    if (
      activeUri &&
      (isProviderUri(activeUri) ||
        activeUri.startsWith('http://') ||
        activeUri.startsWith('https://'))
    ) {
      return null;
    }
    if (tracks.length === 0) return null;
    // A. Match by track_id from active playback status
    if (status.current_track?.track_id) {
      const match = tracks.find((t) => t.id === status.current_track!.track_id);
      if (match) return match;
    }
    // B. Match by file path URI
    if (status.current_track?.uri) {
      const uri = status.current_track.uri;
      const match = tracks.find((t) => t.path === uri || uri.endsWith(t.path) || t.path.endsWith(uri));
      if (match) return match;
    }
    // C. Match by active filePath
    if (filePath) {
      const match = tracks.find((t) => t.path === filePath || filePath.endsWith(t.path) || t.path.endsWith(filePath));
      if (match) return match;
    }
    // D. Fallback to activeTrackId from library selection
    if (activeTrackId) {
      const match = tracks.find((t) => t.id === activeTrackId);
      if (match) return match;
    }
    return null;
  }, [tracks, status.current_track?.track_id, status.current_track?.uri, filePath, activeTrackId]);

  // Fetch single track from SQLite when the full 50k tracks list is not loaded in memory.
  useEffect(() => {
    if (localPlayingTrack) return;
    const tid = status.current_track?.track_id ?? activeTrackId ?? null;
    const activeUri = status.current_track?.uri || filePath || '';
    const isRemote =
      isProviderUri(activeUri) ||
      activeUri.startsWith('http://') ||
      activeUri.startsWith('https://');
    if (isRemote || (!tid && !activeUri)) {
      setFetchedTrack(null);
      fetchedTrackKeyRef.current = '';
      return;
    }
    const key = `${tid ?? ''}|${activeUri}|${libraryVersion}`;
    if (fetchedTrackKeyRef.current === key) return;
    fetchedTrackKeyRef.current = key;
    let cancelled = false;
    invoke<TrackRecord | null>('get_library_track', {
      trackId: tid,
      path: activeUri || null,
    })
      .then((res) => {
        if (!cancelled) setFetchedTrack(res ?? null);
      })
      .catch(() => {
        if (!cancelled) setFetchedTrack(null);
      });
    return () => {
      cancelled = true;
    };
  }, [localPlayingTrack, status.current_track?.track_id, status.current_track?.uri, filePath, activeTrackId, libraryVersion]);

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setFetchedTrack((prev) => (prev ? (updater([prev])[0] ?? prev) : prev));
      }),
    [],
  );

  const currentPlayingTrack = localPlayingTrack ?? fetchedTrack;

  // 2. Resolve matching AlbumRecord (O(1) by ID; never fall back to title-only matching across different artists)
  const currentAlbum = useMemo(() => {
    if (currentPlayingTrack?.album_id) {
      const found = albumById.get(currentPlayingTrack.album_id);
      if (found) return found;
    }
    const albTitle = (status.current_track?.album || '').trim().toLowerCase();
    const albArtist = (
      currentPlayingTrack?.album_artist ||
      currentPlayingTrack?.artist ||
      status.current_track?.artist ||
      ''
    )
      .trim()
      .toLowerCase();
    if (albTitle && albArtist) {
      const foundExact = albums.find(
        (a) => a.title.trim().toLowerCase() === albTitle && a.album_artist.trim().toLowerCase() === albArtist
      );
      if (foundExact) return foundExact;
    }
    return null;
  }, [
    albumById,
    albums,
    currentPlayingTrack,
    status.current_track?.album,
    status.current_track?.artist,
  ]);

  // 3. Dynamic Key & BPM with localStorage caching
  const activeTrackKeyBpm = useMemo(() => {
    let key = currentPlayingTrack?.initial_key || tracks.find((t) => t.path === status.current_track?.uri)?.initial_key || null;
    let bpm = currentPlayingTrack?.bpm || tracks.find((t) => t.path === status.current_track?.uri)?.bpm || null;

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
  }, [currentPlayingTrack, tracks, status.current_track?.uri]);

  // 4. Combined DSP calculations
  const dspCombination = useMemo(() => {
    const pitchSt = status.pitch_semitones ?? 0.0;
    const tempoRatio = status.tempo_ratio ?? 1.0;
    const rateRatio = status.rate_ratio ?? 1.0;
    const engine = status.engine || 'RubberBand';

    const rateSemitones = 12 * Math.log2(Math.max(0.01, rateRatio));
    const totalPitchSemitones = Math.round((pitchSt + rateSemitones) * 100) / 100;
    const totalSpeedRatio = Math.round(tempoRatio * rateRatio * 1000) / 1000;

    const totalKey = activeTrackKeyBpm.key
      ? getTransposedKey(activeTrackKeyBpm.key, totalPitchSemitones)
      : null;

    const totalBpm = activeTrackKeyBpm.bpm
      ? Math.round(activeTrackKeyBpm.bpm * totalSpeedRatio * 10) / 10
      : null;

    const hasPitch = Math.abs(pitchSt) > 0.005;
    const hasTempo = Math.abs(tempoRatio - 1.0) > 0.005;
    const hasRate = Math.abs(rateRatio - 1.0) > 0.005;
    const isCombined = (hasPitch ? 1 : 0) + (hasTempo ? 1 : 0) + (hasRate ? 1 : 0) > 1;

    return {
      pitchSt,
      tempoRatio,
      rateRatio,
      rateSemitones,
      totalPitchSemitones,
      totalSpeedRatio,
      totalKey,
      totalBpm,
      hasPitch,
      hasTempo,
      hasRate,
      isCombined,
      engine,
    };
  }, [status.pitch_semitones, status.tempo_ratio, status.rate_ratio, status.engine, activeTrackKeyBpm]);

  // 5. DSP Badge text & title
  const dspBadgeText = useMemo(() => {
    if (status.engine === 'Bypass') return 'Bypass';
    const { engine, hasPitch, hasTempo, hasRate, totalSpeedRatio, totalPitchSemitones, tempoRatio, pitchSt, rateRatio, rateSemitones } = dspCombination;

    if (!hasPitch && !hasTempo && !hasRate) {
      return `${engine} 1.00x`;
    }
    if (hasTempo && !hasPitch && !hasRate) {
      return `${engine} ${tempoRatio.toFixed(2)}x`;
    }
    if (hasPitch && !hasTempo && !hasRate) {
      return `${engine} ${pitchSt > 0 ? `+${pitchSt.toFixed(2)}` : pitchSt.toFixed(2)}st`;
    }
    if (hasRate && !hasTempo && !hasPitch) {
      return `Rate ${rateRatio.toFixed(2)}x (${rateSemitones > 0 ? `+${rateSemitones.toFixed(2)}` : rateSemitones.toFixed(2)}st)`;
    }
    const pitchStr = Math.abs(totalPitchSemitones) > 0.005 ? `${totalPitchSemitones > 0 ? `+${totalPitchSemitones.toFixed(2)}` : totalPitchSemitones.toFixed(2)}st` : '';
    const speedStr = `${totalSpeedRatio.toFixed(2)}x`;
    if (pitchStr) {
      return `${engine} Σ ${speedStr}, ${pitchStr}`;
    }
    return `${engine} Σ ${speedStr}`;
  }, [status.engine, dspCombination]);

  const dspBadgeTitle = useMemo(() => {
    if (status.engine === 'Bypass') return 'DSP Bypass';
    const { engine, tempoRatio, pitchSt, rateRatio, rateSemitones, totalSpeedRatio, totalPitchSemitones, totalKey, totalBpm } = dspCombination;
    let text = `${engine} [T: ${tempoRatio.toFixed(2)}x, P: ${pitchSt >= 0 ? `+${pitchSt.toFixed(2)}` : pitchSt.toFixed(2)}st, R: ${rateRatio.toFixed(2)}x (${rateSemitones >= 0 ? `+${rateSemitones.toFixed(2)}` : rateSemitones.toFixed(2)}st)] → Σ Speed: ${totalSpeedRatio.toFixed(2)}x, Σ Pitch: ${totalPitchSemitones >= 0 ? `+${totalPitchSemitones.toFixed(2)}` : totalPitchSemitones.toFixed(2)}st`;
    if (totalKey) {
      text += ` • Key: ${totalKey.camelot} (${totalKey.keyName})`;
    }
    if (totalBpm) {
      text += ` • Tempo: ${totalBpm} BPM`;
    }
    return text;
  }, [status.engine, dspCombination]);

  // 6. Direct track cover fetching (skipped for HTTP radio streams and remote provider URIs)
  useEffect(() => {
    let isCancelled = false;
    const activePath = currentPlayingTrack?.path || filePath || status.current_track?.uri;
    const isRemoteSource = Boolean(
      activePath &&
        (activePath.startsWith('http://') ||
          activePath.startsWith('https://') ||
          isProviderUri(activePath))
    );
    if (activePath && !currentAlbum?.cover_path && !isRemoteSource) {
      invoke<string | null>('get_track_cover', { trackPath: activePath })
        .then((cov) => {
          if (!isCancelled) {
            setTrackDirectCover(cov ?? null);
          }
        })
        .catch(() => {
          if (!isCancelled) {
            setTrackDirectCover(null);
          }
        });
    } else {
      setTrackDirectCover(null);
    }
    return () => {
      isCancelled = true;
    };
  }, [currentPlayingTrack?.path, filePath, status.current_track?.uri, currentAlbum?.cover_path, setTrackDirectCover]);

  // 7. Radio vs provider track check and current cover resolution
  const activeProviderUri = status.current_track?.uri || '';
  const isProviderTrack = isProviderUri(activeProviderUri);
  const [activeProviderMeta, setActiveProviderMeta] = useState<ProviderTrackMeta | null>(null);

  useEffect(() => {
    setActiveProviderMeta(null);
    if (
      !isProviderTrack ||
      typeof window === 'undefined' ||
      !('__TAURI_INTERNALS__' in window)
    ) {
      return;
    }
    let cancelled = false;
    getQueueProviderMeta([activeProviderUri])
      .then((map) => {
        if (cancelled) return;
        const meta = map?.[activeProviderUri];
        if (meta) setActiveProviderMeta(meta);
      })
      .catch(() => {
        // Best-effort lookup; live status and events fill in anything missing.
      });
    return () => {
      cancelled = true;
    };
  }, [activeProviderUri, isProviderTrack]);

  useTauriEvent<ProviderTrackMeta>(
    'auralune://provider-track-meta-updated',
    (meta) => {
      if (meta?.uri && meta.uri === activeProviderUri) {
        setActiveProviderMeta(meta);
      }
    },
    isProviderTrack && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window,
  );

  const isPlayingRadio = Boolean(
    !isProviderTrack && (
      currentRadioStation ||
      (filePath && (filePath.startsWith('http://') || filePath.startsWith('https://'))) ||
      (status.current_track?.uri && (status.current_track.uri.startsWith('http://') || status.current_track.uri.startsWith('https://')))
    )
  );

  const rawCover = isProviderTrack
    ? (status.provider_cover_url || activeProviderMeta?.cover_url || null)
    : isPlayingRadio
      ? (status.live_stream_cover_url || currentRadioStation?.coverUrl || null)
      : (currentAlbum?.cover_path || trackDirectCover || null);

  const { coverUrl: currentCover, isLoading: isCoverLoading } = usePreloadedCover({
    targetUrl: rawCover,
    fallbackUrl: isPlayingRadio ? (currentRadioStation?.coverUrl ?? null) : null,
    contextKey: isProviderTrack
      ? (status.current_track?.uri || 'provider')
      : isPlayingRadio
        ? (currentRadioStation?.url || status.current_track?.uri || 'radio')
        : 'library',
  });

  // 8. MPRIS metadata synchronization (radio streams sync authoritatively in Rust)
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

  // 9. Effective display title and artist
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
    if (tracks.length === 0) {
      return 'Skrzydła Białe';
    }
    return loc.player.noTrack;
  }, [cleanLiveTitle, currentRadioStation?.name, currentPlayingTrack?.title, status.current_track?.title, activeProviderMeta?.title, filePath, tracks.length, loc.player.noTrack]);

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
    if (tracks.length === 0 && (!status.current_track?.title || status.current_track.title === 'Skrzydła Białe')) {
      return 'Das Letzte Kemonomimi';
    }
    return isPlayingRadio ? 'Radio' : loc.player.unknownArtist;
  }, [currentRadioStation, cleanLiveTitle, currentPlayingTrack?.artist, status.current_track?.artist, activeProviderMeta?.artist, status.current_track?.title, tracks.length, isPlayingRadio, loc.player.unknownArtist]);

  // 10. Real FFT Spectral Waveform Profile (extracted via Rust/GStreamer + SQLite cache)
  const WAVEFORM_BUCKETS = 960;
  const WAVEFORM_SESSION_CACHE_CAP = 64;
  const waveformCacheRef = useRef<Map<string, { peaks: number[]; bands: SpectralBandTriple[] }>>(new Map());
  const [waveformState, setWaveformState] = useState<{
    key: string | null;
    peaks: number[];
    bands: SpectralBandTriple[];
    isLoading: boolean;
  }>({ key: null, peaks: [], bands: [], isLoading: false });

  const waveformSourcePath = currentPlayingTrack?.path || status.current_track?.uri || filePath || '';
  const waveformTrackId = currentPlayingTrack?.id ?? status.current_track?.track_id ?? null;
  const isTrackLoading = Boolean(status.is_loading);
  const isProviderCached = Boolean(activeProviderMeta?.is_cached);
  const isExplicitUncachedProvider = isProviderTrack && activeProviderMeta !== null && !activeProviderMeta.is_cached;
  const hasStatusDuration = Boolean(status.duration_ms && status.duration_ms > 0);

  useEffect(() => {
    const isHttp =
      waveformSourcePath.startsWith('http://') ||
      waveformSourcePath.startsWith('https://');
    if (isPlayingRadio || !waveformSourcePath || isHttp || isExplicitUncachedProvider) {
      setWaveformState({ key: null, peaks: [], bands: [], isLoading: false });
      return;
    }

    const cacheKey = `${waveformSourcePath}|${waveformTrackId ?? ''}`;
    const cached = waveformCacheRef.current.get(cacheKey);
    if (cached) {
      setWaveformState({ key: cacheKey, peaks: cached.peaks, bands: cached.bands, isLoading: false });
      return;
    }

    // Remote provider audio finishes downloading while `is_loading` is true; wait so
    // the waveform extractor reads the cached local audio file cleanly instead of failing mid-download.
    if (isProviderTrack && isTrackLoading && !isProviderCached) {
      setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: true });
      return;
    }

    let isCancelled = false;
    setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: true });

    invoke<TrackWaveformData>('get_track_waveform', {
      path: waveformSourcePath,
      trackId: waveformTrackId,
      sampleCount: WAVEFORM_BUCKETS,
    })
      .then((data) => {
        if (isCancelled) return;
        if (!data || !Array.isArray(data.peaks) || data.peaks.length === 0) {
          setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: false });
          return;
        }
        const scaledPeaks = data.peaks.map((p) =>
          Math.max(5, Math.min(100, Math.round(p * 1000) / 10))
        );
        const bands = Array.isArray(data.bands) ? data.bands : [];
        if (waveformCacheRef.current.size >= WAVEFORM_SESSION_CACHE_CAP) {
          const oldest = waveformCacheRef.current.keys().next().value;
          if (oldest !== undefined) waveformCacheRef.current.delete(oldest);
        }
        waveformCacheRef.current.set(cacheKey, { peaks: scaledPeaks, bands });
        setWaveformState({ key: cacheKey, peaks: scaledPeaks, bands, isLoading: false });
      })
      .catch(() => {
        if (!isCancelled) {
          setWaveformState({ key: cacheKey, peaks: [], bands: [], isLoading: false });
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [isPlayingRadio, isProviderTrack, isTrackLoading, isProviderCached, isExplicitUncachedProvider, hasStatusDuration, waveformSourcePath, waveformTrackId]);

  const trackWaveformPeaks = waveformState.peaks;
  const trackWaveformBands = waveformState.bands;
  const isWaveformLoading = waveformState.isLoading;
  // Only once this track's overview is in: that has waited for a download, and its decode brings the detail along.
  const hasOverview =
    waveformState.peaks.length > 0 && waveformState.key === `${waveformSourcePath}|${waveformTrackId ?? ''}`;
  const trackWaveformZoom = useWaveformDetail({ path: hasOverview ? waveformSourcePath : null, trackId: waveformTrackId });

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
    trackWaveformPeaks,
    trackWaveformBands,
    trackWaveformZoom,
    isWaveformLoading,
    isPlayingRadio,
  };
}
