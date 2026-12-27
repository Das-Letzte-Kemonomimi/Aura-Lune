import React from 'react';
import {
  useModalActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
} from '../../../contexts/appContexts';
import { currentPositionMs } from '../../../state/livePlayback';
import { effectivePitchSemitones, playbackSpeed } from '../../../utils/playbackSpeed';

const MusicAnalysisModal = React.lazy(() => import('../MusicAnalysisModal').then((m) => ({ default: m.MusicAnalysisModal })));
const StemProjectStudioModal = React.lazy(() => import('../StemProjectStudioModal').then((m) => ({ default: m.StemProjectStudioModal })));
const CreateStemProjectModal = React.lazy(() => import('../CreateStemProjectModal').then((m) => ({ default: m.CreateStemProjectModal })));

/** What the file measures, chords, piano roll, stems and the AI models. */
export function MusicAnalysisModalHost() {
  const { language } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { status, currentPlayingTrack, activeTrackId, filePath } = usePlaybackState();
  const { handleSeek, setLoopPointA, setLoopPointB } = usePlaybackActions();
  const { analysisInitialTab } = useModalState();
  const { setIsAnalysisModalOpen, openStemProject, openCreateStemProject } = useModalActions();
  const { engine, current_track: playingItem } = status;

  return (
    <MusicAnalysisModal
      isOpen
      onClose={() => setIsAnalysisModalOpen(false)}
      trackId={currentPlayingTrack?.id || activeTrackId || playingItem?.track_id || undefined}
      trackPath={currentPlayingTrack?.path || playingItem?.uri || filePath || undefined}
      trackTitle={currentPlayingTrack?.title || playingItem?.title || undefined}
      trackArtist={currentPlayingTrack?.artist || playingItem?.artist || undefined}
      currentTimeMs={currentPositionMs(status.position_ms)}
      durationMs={status.duration_ms ?? undefined}
      isPlaying={status.state === 'Playing'}
      playbackSpeed={playbackSpeed({ engine, tempo: status.tempo_ratio, rate: status.rate_ratio })}
      onNotify={showMessage}
      pitchSemitones={effectivePitchSemitones({
        engine,
        pitchSemitones: status.pitch_semitones,
        rate: status.rate_ratio,
      })}
      onSeek={handleSeek}
      onSetLoop={(start, end) => {
        setLoopPointA(start);
        setLoopPointB(end);
      }}
      initialTab={analysisInitialTab}
      onOpenStemProject={(projectId) => {
        setIsAnalysisModalOpen(false);
        openStemProject(projectId);
      }}
      onOpenCreateProject={() => {
        setIsAnalysisModalOpen(false);
        openCreateStemProject(currentPlayingTrack);
      }}
      currentLang={language}
    />
  );
}

/** The mixer of a stem project. */
export function StemStudioModalHost() {
  const { language } = usePreferencesState();
  const { status, currentPlayingTrack } = usePlaybackState();
  const { handlePlayPause, handleSeek } = usePlaybackActions();
  const { activeStemProjectId } = useModalState();
  const { setIsStemStudioOpen } = useModalActions();
  if (!activeStemProjectId) return null;
  // A library file opened by its path plays without an id; the library record has it.
  const playingTrackId = status.current_track ? (status.current_track.track_id ?? currentPlayingTrack?.id) : null;

  return (
    <StemProjectStudioModal
      isOpen
      onClose={() => setIsStemStudioOpen(false)}
      projectId={activeStemProjectId}
      playingTrackId={playingTrackId}
      playingProjectId={status.is_stems_active ? status.active_stem_project_id : null}
      currentTimeMs={currentPositionMs(status.position_ms)}
      durationMs={status.duration_ms ?? undefined}
      isPlaying={status.state === 'Playing'}
      onPlayPause={handlePlayPause}
      onSeek={handleSeek}
      currentLang={language}
    />
  );
}

/** Splits a track into a new stem project. */
export function CreateStemProjectModalHost() {
  const { language } = usePreferencesState();
  const { createStemProjectTrack } = useModalState();
  const { setIsCreateStemProjectOpen, openStemProject } = useModalActions();

  return (
    <CreateStemProjectModal
      isOpen
      onClose={() => setIsCreateStemProjectOpen(false)}
      track={createStemProjectTrack}
      onProjectCreated={openStemProject}
      currentLang={language}
    />
  );
}
