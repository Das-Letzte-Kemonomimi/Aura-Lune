import { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { Language, Translations } from '../../i18n';
import type { MixCandidate } from '../../types/library';
import type { AlbumRecord, PlaybackStatus, TrackRecord } from '../../types/player';
import { fmt } from '../../utils/fmt';
import { HarmonicSuggesterModal, type HarmonicTrack } from './HarmonicSuggesterModal';

export interface HarmonicSuggesterHostProps {
  onClose: () => void;
  currentPlayingTrack: TrackRecord | null;
  status: PlaybackStatus;
  albums: AlbumRecord[];
  crossfadeDuration: number;
  onSetCrossfadeDuration: (durationMs: number) => void;
  onTrackKeyBpmUpdated: (trackId: number, bpm: number, keyName: string) => void;
  enqueueMixNextTrack: (track: TrackRecord) => Promise<void>;
  onNext: () => Promise<void>;
  onPlayLibraryTrack: (track: TrackRecord) => void;
  onAddTrackNextToQueue: (track: TrackRecord) => void;
  onAddTrackToQueue: (track: TrackRecord) => void;
  onTempoChange: (tempo: number) => void | Promise<void>;
  showMessage: (msg: string, isError?: boolean) => void;
  language: Language;
  loc: Translations;
}

const tempoRatio = (target: number, current: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round((target / current) * 100) / 100));

/** Joins the harmonic mixing window with the library and the player. */
export function HarmonicSuggesterHost({
  onClose,
  currentPlayingTrack,
  status,
  albums,
  crossfadeDuration,
  onSetCrossfadeDuration,
  onTrackKeyBpmUpdated,
  enqueueMixNextTrack,
  onNext,
  onPlayLibraryTrack,
  onAddTrackNextToQueue,
  onAddTrackToQueue,
  onTempoChange,
  showMessage,
  language,
  loc,
}: HarmonicSuggesterHostProps) {
  const [candidates, setCandidates] = useState<MixCandidate[]>([]);
  useEffect(() => {
    let cancelled = false;
    invoke<MixCandidate[]>('list_mix_candidates')
      .then((list) => {
        if (!cancelled) setCandidates(list ?? []);
      })
      .catch((e: unknown) => {
        if (!cancelled) showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      });
    return () => {
      cancelled = true;
    };
  }, [loc, showMessage]);

  const albumTitles = useMemo(() => new Map(albums.map((album) => [album.id, album.title])), [albums]);
  const libraryTracks = useMemo(
    () => candidates.map((track) => toHarmonicTrack(track, albumTitles)),
    [albumTitles, candidates],
  );

  const playing = status.current_track;
  const currentTrack = useMemo<HarmonicTrack | null>(() => {
    if (currentPlayingTrack) return toHarmonicTrack(currentPlayingTrack, albumTitles);
    if (!playing) return null;
    const known = playing.track_id ? candidates.find((track) => track.id === playing.track_id) : undefined;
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
      onPlayLibraryTrack(track);
      return;
    }
    const currentBpm = currentPlayingTrack?.bpm || currentTrack?.bpm;
    if (currentBpm && currentBpm > 0 && track.bpm && track.bpm > 0) {
      const ratio = tempoRatio(track.bpm, currentBpm, 0.8, 1.25);
      if (Math.abs(ratio - 1) > 0.01) await onTempoChange(ratio);
    }
    await enqueueMixNextTrack(track);
    await onNext();
    showMessage(fmt(loc.notifications.djMixTransition, track.title, (crossfadeDuration / 1000).toFixed(1)));
  };

  const enqueueTrack = async ({ id }: HarmonicTrack, playNext: boolean) => {
    const track = await loadTrack(id);
    if (!track) return;
    if (playNext) onAddTrackNextToQueue(track);
    else onAddTrackToQueue(track);
  };

  const syncTempo = (targetBpm: number) => {
    const currentBpm = currentPlayingTrack?.bpm;
    if (!currentBpm || currentBpm <= 0) {
      showMessage(loc.notifications.noBpmDetected, true);
      return;
    }
    const ratio = tempoRatio(targetBpm, currentBpm, 0.25, 3);
    void onTempoChange(ratio);
    showMessage(fmt(loc.notifications.tempoMatched, String(ratio), currentBpm.toFixed(1), targetBpm.toFixed(1)));
  };

  return (
    <HarmonicSuggesterModal
      isOpen
      onClose={onClose}
      currentTrack={currentTrack}
      libraryTracks={libraryTracks}
      onPlayTrack={(track) => void playTrack(track)}
      onEnqueueTrack={(track, playNext) => void enqueueTrack(track, playNext)}
      onSyncTempo={syncTempo}
      crossfadeDurationMs={crossfadeDuration}
      onSetCrossfadeDuration={onSetCrossfadeDuration}
      onTrackKeyBpmUpdated={onTrackKeyBpmUpdated}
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
    bpm: track.bpm,
    initial_key: track.initial_key,
  };
}
