import { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
} from '../../contexts/appContexts';
import type { MixCandidate, TrackRecord } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { HarmonicSuggesterModal, type HarmonicTrack } from './HarmonicSuggesterModal';

const tempoRatio = (target: number, current: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round((target / current) * 100) / 100));

/** Joins the harmonic mixing window with the library and the player. */
export function HarmonicSuggesterHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { status, currentPlayingTrack } = usePlaybackState();
  const { handleNext, addTrackNextToQueue, enqueueMixNextTrack } = usePlaybackActions();
  const { crossfadeDuration } = useDspState();
  const { handleCrossfadeDurationChange, handleTempoChange } = useDspActions();
  const { albums } = useLibraryState();
  const { handlePlayLibraryTrack, handleTrackKeyBpmUpdated } = useLibraryActions();
  const { setIsHarmonicSuggesterOpen } = useModalActions();
  const onClose = () => setIsHarmonicSuggesterOpen(false);

  const [candidates, setCandidates] = useState<MixCandidate[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    invoke<MixCandidate[]>('list_mix_candidates')
      .then((list) => {
        if (!cancelled) setCandidates(list);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setCandidates([]);
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      });
    return () => {
      cancelled = true;
    };
  }, [loc, showMessage]);

  const albumTitles = useMemo(() => new Map(albums.map((album) => [album.id, album.title])), [albums]);
  const libraryTracks = useMemo(
    () => candidates?.map((track) => toHarmonicTrack(track, albumTitles)) ?? null,
    [albumTitles, candidates],
  );

  const playing = status.current_track;
  const currentTrack = useMemo<HarmonicTrack | null>(() => {
    if (currentPlayingTrack) return toHarmonicTrack(currentPlayingTrack, albumTitles);
    if (!playing) return null;
    const known = playing.track_id ? candidates?.find((track) => track.id === playing.track_id) : undefined;
    return {
      id: playing.track_id || 0,
      uri: playing.uri,
      title: playing.title,
      artist: playing.artist,
      album: playing.album,
      bpm: known?.bpm || null,
      initial_key: known?.initial_key || null,
    };
  }, [albumTitles, currentPlayingTrack, playing, candidates]);

  const currentBpm = currentTrack?.bpm;

  /** The full record of a suggestion, for the player and the queue. */
  const loadTrack = async (trackId: number): Promise<TrackRecord | null> => {
    try {
      return await invoke<TrackRecord | null>('get_library_track', { trackId, path: null });
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return null;
    }
  };

  const playTrack = async ({ id }: HarmonicTrack) => {
    const track = await loadTrack(id);
    if (!track) return;
    onClose();
    if (status.state !== 'Playing') {
      void handlePlayLibraryTrack(track);
      return;
    }
    if (currentBpm && track.bpm) {
      const ratio = tempoRatio(track.bpm, currentBpm, 0.8, 1.25);
      if (Math.abs(ratio - 1) > 0.01) handleTempoChange(ratio);
    }
    await enqueueMixNextTrack(track);
    await handleNext();
    showMessage(fmt(loc.notifications.djMixTransition, track.title, (crossfadeDuration / 1000).toFixed(1)));
  };

  const enqueueNext = async ({ id }: HarmonicTrack) => {
    const track = await loadTrack(id);
    if (track) await addTrackNextToQueue(track);
  };

  const syncTempo = (targetBpm: number) => {
    if (!currentBpm) {
      showMessage(loc.notifications.noBpmDetected, true);
      return;
    }
    const ratio = tempoRatio(targetBpm, currentBpm, 0.25, 3);
    handleTempoChange(ratio);
    showMessage(fmt(loc.notifications.tempoMatched, String(ratio), currentBpm.toFixed(1), targetBpm.toFixed(1)));
  };

  return (
    <HarmonicSuggesterModal
      onClose={onClose}
      currentTrack={currentTrack}
      libraryTracks={libraryTracks}
      onPlayTrack={(track) => void playTrack(track)}
      onEnqueueNext={(track) => void enqueueNext(track)}
      onSyncTempo={syncTempo}
      crossfadeDurationMs={crossfadeDuration}
      onSetCrossfadeDuration={handleCrossfadeDurationChange}
      onTrackKeyBpmUpdated={handleTrackKeyBpmUpdated}
      currentLang={language}
    />
  );
}

function toHarmonicTrack(track: TrackRecord | MixCandidate, albumTitles: ReadonlyMap<number, string>): HarmonicTrack {
  return {
    id: track.id,
    uri: 'path' in track ? track.path : null,
    title: track.title,
    artist: track.artist,
    album: (track.album_id && albumTitles.get(track.album_id)) || null,
    bpm: track.bpm ?? null,
    initial_key: track.initial_key ?? null,
  };
}
