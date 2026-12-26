import React from 'react';
import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
} from '../../../contexts/appContexts';
import { currentPositionMs } from '../../../state/livePlayback';
import { useSnapshot } from '../../../state/snapshotStore';
import { sleepCountdownStore } from '../../../state/volatileStores';
import { fmt } from '../../../utils/fmt';
import { formatTimeMs } from '../../../utils/timeFormat';
import { buildExportFormProps } from '../exportModalProps';

const DesktopLyricsOverlay = React.lazy(() => import('../../player/DesktopLyricsOverlay').then((m) => ({ default: m.DesktopLyricsOverlay })));
const SleepTimerModal = React.lazy(() => import('../SleepTimerModal').then((m) => ({ default: m.SleepTimerModal })));
const ExportModal = React.lazy(() => import('../ExportModal').then((m) => ({ default: m.ExportModal })));
const LoopEditorModal = React.lazy(() => import('../LoopEditorModal').then((m) => ({ default: m.LoopEditorModal })));
const PracticeModeModal = React.lazy(() => import('../PracticeModeModal').then((m) => ({ default: m.PracticeModeModal })));
const KeyBpmModal = React.lazy(() => import('../KeyBpmModal').then((m) => ({ default: m.KeyBpmModal })));
const TrackBookmarksModal = React.lazy(() => import('../TrackBookmarksModal').then((m) => ({ default: m.TrackBookmarksModal })));

/** The floating lyrics. */
export function DesktopLyricsHost() {
  const { language } = usePreferencesState();
  const playback = usePlaybackState();
  const { handlePlayPause, handlePrevious, handleNext, handleSeek } = usePlaybackActions();
  const { setShowDesktopLyrics } = useModalActions();
  const { status, currentAlbum, currentPlayingTrack, filePath } = playback;

  return (
    <DesktopLyricsOverlay
      isOpen
      onClose={() => setShowDesktopLyrics(false)}
      trackTitle={playback.effectiveDisplayTitle}
      trackArtist={playback.effectiveDisplayArtist}
      trackAlbum={currentAlbum?.title || status.current_track?.album || null}
      trackPath={currentPlayingTrack?.path || status.current_track?.uri || filePath || null}
      coverUrl={playback.currentCover}
      isCoverLoading={playback.isCoverLoading}
      durationMs={status.duration_ms}
      positionMs={currentPositionMs(status.position_ms)}
      isPlaying={status.state === 'Playing'}
      currentLang={language}
      onPlayPause={handlePlayPause}
      onPrev={handlePrevious}
      onNext={handleNext}
      onSeek={handleSeek}
    />
  );
}

/** Stops the music after a while, with a gentle fade-out. */
export function SleepTimerModalHost() {
  const { language } = usePreferencesState();
  const { sleepTimerTargetMode, sleepTimerFadeOut } = usePlaybackState();
  const sleepTimerRemainingSec = useSnapshot(sleepCountdownStore);
  const { handleSetSleepTimer, handleCancelSleepTimer } = usePlaybackActions();
  const { setIsSleepTimerOpen } = useModalActions();

  return (
    <SleepTimerModal
      isOpen
      onClose={() => setIsSleepTimerOpen(false)}
      currentLang={language}
      remainingSec={sleepTimerRemainingSec}
      targetMode={sleepTimerTargetMode}
      fadeOut={sleepTimerFadeOut}
      onSetTimer={handleSetSleepTimer}
      onCancelTimer={handleCancelSleepTimer}
    />
  );
}

/** Exports or converts a track. The form's props are built only while it is open. */
export function ExportModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const playback = usePlaybackState();
  const { setFilePath, addTrackToQueue } = usePlaybackActions();
  const { reverbEnabled, reverbLevel } = useDspState();
  const { handlePlayLibraryTrack, handleOpenContainingFolder } = useLibraryActions();
  const { setIsExportOpen, openAddToPlaylist } = useModalActions();
  const close = () => setIsExportOpen(false);

  return (
    <ExportModal
      onClose={close}
      form={buildExportFormProps({
        language,
        loc,
        transcode: playback.transcode,
        currentPlayingTrack: playback.currentPlayingTrack,
        status: playback.status,
        filePath: playback.filePath,
        setFilePath,
        reverbEnabled,
        reverbLevel,
        loopPointA: playback.loopPointA,
        loopPointB: playback.loopPointB,
        currentTrackBookmarks: playback.currentTrackBookmarks,
        onPlayLibraryTrack: handlePlayLibraryTrack,
        onAddTrackToQueue: addTrackToQueue,
        onAddToPlaylist: openAddToPlaylist,
        onOpenContainingFolder: handleOpenContainingFolder,
        onShowMessage: showMessage,
        onClose: close,
      })}
    />
  );
}

/** Sets the A-B loop to the millisecond. */
export function LoopEditorModalHost() {
  const { loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { status, loopPointA, loopPointB, transcode } = usePlaybackState();
  const { setLoopPointA, setLoopPointB, handleSeek } = usePlaybackActions();
  const { setIsLoopEditorOpen } = useModalActions();

  return (
    <LoopEditorModal
      isOpen
      onClose={() => setIsLoopEditorOpen(false)}
      loopPointA={loopPointA}
      loopPointB={loopPointB}
      currentPositionMs={currentPositionMs(status.position_ms)}
      durationMs={status.duration_ms}
      onApplyLoop={(a, b) => {
        setLoopPointA(a);
        setLoopPointB(b);
        showMessage(
          a !== null && b !== null
            ? fmt(loc.notifications.loopSetRange, formatTimeMs(a), formatTimeMs(b), String(b - a))
            : loc.shortcuts.loopClear,
        );
      }}
      onSeek={handleSeek}
      onExportLoop={transcode.handleExportLoopFromModal}
      onSaveAsTrackBookmarks={transcode.handleSaveLoopAsBookmarks}
      loc={loc}
    />
  );
}

/** Practice over the A-B loop: tempo ramp, count-in and metronome. */
export function PracticeModeModalHost() {
  const { loc } = usePreferencesState();
  const { practice, loopPointA, loopPointB } = usePlaybackState();
  const { setIsPracticeModeOpen, setIsLoopEditorOpen } = useModalActions();

  return (
    <PracticeModeModal
      onClose={() => setIsPracticeModeOpen(false)}
      practice={practice}
      loopPointA={loopPointA}
      loopPointB={loopPointB}
      onEditLoop={() => {
        setIsPracticeModeOpen(false);
        setIsLoopEditorOpen(true);
      }}
      loc={loc}
    />
  );
}

/** Key and tempo of the playing track. */
export function KeyBpmModalHost() {
  const { language } = usePreferencesState();
  const { status, currentPlayingTrack, activeTrackId, filePath } = usePlaybackState();
  const { handlePitchChange, handleTempoChange } = useDspActions();
  const { handleTrackKeyBpmUpdated } = useLibraryActions();
  const { setIsKeyBpmModalOpen } = useModalActions();

  return (
    <KeyBpmModal
      isOpen
      onClose={() => setIsKeyBpmModalOpen(false)}
      currentTrackTitle={currentPlayingTrack?.title || status.current_track?.title || undefined}
      currentTrackId={currentPlayingTrack?.id || activeTrackId || status.current_track?.track_id || undefined}
      currentTrackPath={currentPlayingTrack?.path || status.current_track?.uri || filePath || undefined}
      pitchSemitones={status.pitch_semitones ?? 0}
      tempoRatio={status.tempo_ratio ?? 1}
      rateRatio={status.rate_ratio ?? 1}
      onPitchChange={handlePitchChange}
      onTempoChange={handleTempoChange}
      onTrackKeyBpmUpdated={handleTrackKeyBpmUpdated}
      currentLang={language}
    />
  );
}

/** The bookmarks of the playing library track. */
export function TrackBookmarksModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { status, activeTrackId, filePath, transcode } = usePlaybackState();
  const { handleSeek, refreshTrackBookmarks, setLoopPointA, setLoopPointB } = usePlaybackActions();
  const { setIsBookmarksModalOpen } = useModalActions();
  if (!activeTrackId) return null;

  return (
    <TrackBookmarksModal
      trackId={activeTrackId}
      trackTitle={status.current_track?.title || filePath || loc.player.track}
      currentPositionMs={currentPositionMs(status.position_ms)}
      durationMs={status.duration_ms}
      onSeek={handleSeek}
      onClose={() => setIsBookmarksModalOpen(false)}
      onBookmarksUpdated={refreshTrackBookmarks}
      onExportRange={(startMs, endMs) => {
        if (startMs !== null && endMs !== null) transcode.handleExportLoopFromModal(startMs, endMs);
      }}
      onSetAsLoop={(startMs, endMs) => {
        if (startMs !== null) setLoopPointA(startMs);
        if (endMs !== null) setLoopPointB(endMs);
        if (startMs !== null && endMs !== null) {
          showMessage(fmt(loc.notifications.loopSetMarkers, formatTimeMs(startMs), formatTimeMs(endMs)));
        }
      }}
      currentLang={language}
    />
  );
}
