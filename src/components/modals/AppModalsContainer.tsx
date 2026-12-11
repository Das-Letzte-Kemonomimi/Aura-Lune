import type { AppTab } from '../../types/navigation';
import React from 'react';
import { currentPositionMs } from '../../state/livePlayback';
import { type Language, type Translations } from '../../i18n';
import {
  type TrackRecord,
  type AlbumRecord,
  type PlaybackStatus,
} from '../../types/player';
import { type QueueItem, type PlaybackQueue } from '../../types/queue';
import { type VolumeOsdPosition } from '../player';
import { DesktopLyricsOverlay } from '../player';
import { CommandPaletteModal } from './CommandPaletteModal';
import { SongActionsHost } from './SongActionsHost';
import { DescribePlaylistHost } from './DescribePlaylistHost';
import type { ToastAction } from '../../hooks/useToasts';
import { formatTimeMs } from '../../utils/timeFormat';
import type { TrackStatsData } from './TrackStatsModal';
import type { ExportFormProps } from './export/ExportForm';

const PlaylistSelectModal = React.lazy(() => import('./PlaylistSelectModal').then((m) => ({ default: m.PlaylistSelectModal })));
const KeyboardShortcutsModal = React.lazy(() => import('./KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal })));
const CoverArtPickerModal = React.lazy(() => import('./CoverArtPickerModal').then((m) => ({ default: m.CoverArtPickerModal })));
const SleepTimerModal = React.lazy(() => import('./SleepTimerModal').then((m) => ({ default: m.SleepTimerModal })));
const AudioPathInspectorModal = React.lazy(() => import('./AudioPathInspectorModal').then((m) => ({ default: m.AudioPathInspectorModal })));
const ExportModal = React.lazy(() => import('./ExportModal').then((m) => ({ default: m.ExportModal })));
const AnalogLoFiModal = React.lazy(() => import('./AnalogLoFiModal').then((m) => ({ default: m.AnalogLoFiModal })));
const AudioHealthCheckModal = React.lazy(() => import('./AudioHealthCheckModal').then((m) => ({ default: m.AudioHealthCheckModal })));
const SoundscapeModal = React.lazy(() => import('./SoundscapeModal').then((m) => ({ default: m.SoundscapeModal })));
const HarmonicSuggesterModal = React.lazy(() => import('./HarmonicSuggesterModal').then((m) => ({ default: m.HarmonicSuggesterModal })));
const AutoEqModal = React.lazy(() => import('./AutoEqModal').then((m) => ({ default: m.AutoEqModal })));
const ParametricEqModal = React.lazy(() => import('./ParametricEqModal').then((m) => ({ default: m.ParametricEqModal })));
const DynamicsStudioModal = React.lazy(() => import('./DynamicsStudioModal').then((m) => ({ default: m.DynamicsStudioModal })));
const TrackStatsModal = React.lazy(() => import('./TrackStatsModal').then((m) => ({ default: m.TrackStatsModal })));
const LoopEditorModal = React.lazy(() => import('./LoopEditorModal').then((m) => ({ default: m.LoopEditorModal })));
const PracticeModeModal = React.lazy(() => import('./PracticeModeModal').then((m) => ({ default: m.PracticeModeModal })));
const OnboardingModal = React.lazy(() => import('./OnboardingModal').then((m) => ({ default: m.OnboardingModal })));
const KeyBpmModal = React.lazy(() => import('./KeyBpmModal').then((m) => ({ default: m.KeyBpmModal })));
const MusicAnalysisModal = React.lazy(() => import('./MusicAnalysisModal').then((m) => ({ default: m.MusicAnalysisModal })));
const StemProjectStudioModal = React.lazy(() => import('./StemProjectStudioModal').then((m) => ({ default: m.StemProjectStudioModal })));
const CreateStemProjectModal = React.lazy(() => import('./CreateStemProjectModal').then((m) => ({ default: m.CreateStemProjectModal })));
const AuraluneRecapModal = React.lazy(() => import('./recap/AuraluneRecapModal').then((m) => ({ default: m.AuraluneRecapModal })));
const TagEditorModal = React.lazy(() => import('./TagEditorModal').then((m) => ({ default: m.TagEditorModal })));
const UrlAudioImportModal = React.lazy(() => import('./UrlAudioImportModal').then((m) => ({ default: m.UrlAudioImportModal })));
const CueSheetModal = React.lazy(() => import('./CueSheetModal').then((m) => ({ default: m.CueSheetModal })));
const DownloadHubModal = React.lazy(() => import('./DownloadHubModal').then((m) => ({ default: m.DownloadHubModal })));
const TrackBookmarksModal = React.lazy(() => import('./TrackBookmarksModal').then((m) => ({ default: m.TrackBookmarksModal })));
const DuplicateFinderModal = React.lazy(() => import('./DuplicateFinderModal').then((m) => ({ default: m.DuplicateFinderModal })));
const FileRenamerModal = React.lazy(() => import('./FileRenamerModal').then((m) => ({ default: m.FileRenamerModal })));
const SaveQueueModal = React.lazy(() => import('./SaveQueueModal').then((m) => ({ default: m.SaveQueueModal })));
const AddRadioStationModal = React.lazy(() => import('./AddRadioStationModal').then((m) => ({ default: m.AddRadioStationModal })));
import { type AmbienceMode } from '../player';
import { fmt } from '../../utils/fmt';
import type { PracticeMode } from '../../hooks/usePracticeMode';
import { effectivePitchSemitones, playbackSpeed } from '../../utils/playbackSpeed';

export interface AppModalsContainerProps {
  language: Language;
  loc: Translations;
  status: PlaybackStatus;
  tracks: TrackRecord[];
  albums: AlbumRecord[];
  playlists: Array<{ id: number; name: string; track_count: number }>;
  currentPlayingTrack: TrackRecord | null;
  currentAlbum: AlbumRecord | null;
  currentCover: string | null;
  isCoverLoading?: boolean;
  effectiveDisplayTitle: string;
  effectiveDisplayArtist: string;
  filePath: string;
  queue: PlaybackQueue;
  filteredTracks: TrackRecord[];
  activeTrackId: number | null;
  loopPointA: number | null;
  loopPointB: number | null;
  setLoopPointA: (ms: number | null) => void;
  setLoopPointB: (ms: number | null) => void;
  crossfadeDuration: number;

  // Modal Visibility State & Setters
  showPlaylistModal: boolean;
  setShowPlaylistModal: (open: boolean) => void;
  trackToAddToPlaylist: TrackRecord | null;
  setTrackToAddToPlaylist: (track: TrackRecord | null) => void;
  handleAddTrackToPlaylist: (playlistId: number, trackId: number) => void;

  isShortcutsModalOpen: boolean;
  setIsShortcutsModalOpen: (open: boolean) => void;

  coverPickerState: { isOpen: boolean; albumId: number; title: string; artist: string } | null;
  setCoverPickerState: (state: { isOpen: boolean; albumId: number; title: string; artist: string } | null) => void;
  setTrackDirectCover: (cover: string | null) => void;
  setAlbums: React.Dispatch<React.SetStateAction<AlbumRecord[]>>;
  loadLibrary: () => Promise<void>;

  showDesktopLyrics: boolean;
  setShowDesktopLyrics: (show: boolean) => void;

  isSleepTimerOpen: boolean;
  setIsSleepTimerOpen: (open: boolean) => void;
  sleepTimerRemainingSec: number | null;
  sleepTimerTargetMode: 'time' | 'end_of_track' | null;
  sleepTimerFadeOut: boolean;
  handleSetSleepTimer: (minutes: number | 'end_of_track', fadeOut: boolean) => void;
  handleCancelSleepTimer: () => void;

  isAudioPathModalOpen: boolean;
  setIsAudioPathModalOpen: (open: boolean) => void;
  handleResetBitPerfect: () => void;

  isExportOpen: boolean;
  setIsExportOpen: (open: boolean) => void;
  /** The export form's props, built only while the dialog is open. */
  exportFormProps: ExportFormProps | null;

  isLoFiModalOpen: boolean;
  setIsLoFiModalOpen: (open: boolean) => void;

  isHealthCheckModalOpen: boolean;
  setIsHealthCheckModalOpen: (open: boolean) => void;

  isSoundscapeOpen: boolean;
  setIsSoundscapeOpen: (open: boolean) => void;

  isHarmonicSuggesterOpen: boolean;
  setIsHarmonicSuggesterOpen: (open: boolean) => void;
  handleTempoChange: (tempo: number) => void | Promise<void>;
  handleNext: () => Promise<void>;
  handlePlayLibraryTrack: (track: TrackRecord) => void;
  handleAddTrackNextToQueue: (track: TrackRecord) => void;
  handleAddTrackToQueue: (track: TrackRecord) => void;
  enqueueMixNextTrack: (track: TrackRecord) => Promise<void>;
  handleCrossfadeDurationChange: (durationMs: number) => void;
  handleTrackKeyBpmUpdated: (trackId: number, bpm: number, keyName: string) => void;

  isAutoEqOpen: boolean;
  setIsAutoEqOpen: (open: boolean) => void;
  handleApplyAutoEqProfile: (bands: number[], preampDb: number, profileName: string) => Promise<boolean>;
  handleResetEq: () => void;

  isParametricEqOpen: boolean;
  setIsParametricEqOpen: (open: boolean) => void;

  isDynamicsStudioOpen: boolean;
  setIsDynamicsStudioOpen: (open: boolean) => void;

  statsModalTrack: TrackStatsData | null;
  setStatsModalTrack: (track: TrackStatsData | null) => void;
  handleResetTrackPlays: (trackId: number) => void;

  isLoopEditorOpen: boolean;
  setIsLoopEditorOpen: (open: boolean) => void;
  handleExportLoopFromModal: (a: number | null, b: number | null) => void;
  handleSaveLoopAsBookmarks: (a: number | null, b: number | null) => void;

  isPracticeModeOpen: boolean;
  setIsPracticeModeOpen: (open: boolean) => void;
  practice: PracticeMode;

  isOnboardingOpen: boolean;
  setIsOnboardingOpen: (open: boolean) => void;
  completeOnboarding?: () => void;
  setLanguage: (lang: Language) => void;
  listeningHistoryEnabled: boolean;
  setListeningHistoryEnabled: (opt: boolean) => void;
  instantVolume: boolean;
  setInstantVolume: (inst: boolean) => void;
  volumeOsdPosition: VolumeOsdPosition;
  setVolumeOsdPosition: (pos: VolumeOsdPosition) => void;

  isKeyBpmModalOpen: boolean;
  setIsKeyBpmModalOpen: (open: boolean) => void;
  handlePitchChange: (pitch: number) => void;

  isAnalysisModalOpen: boolean;
  setIsAnalysisModalOpen: (open: boolean) => void;
  analysisInitialTab: 'chords' | 'pianoroll' | 'stems' | 'projects' | 'models';

  isStemStudioOpen: boolean;
  setIsStemStudioOpen: (open: boolean) => void;
  activeStemProjectId: number | null;
  setActiveStemProjectId: (id: number | null) => void;

  isCreateStemProjectOpen: boolean;
  setIsCreateStemProjectOpen: (open: boolean) => void;
  createStemProjectTrack: TrackRecord | null;
  setCreateStemProjectTrack: (track: TrackRecord | null) => void;

  isRecapModalOpen: boolean;
  setIsRecapModalOpen: (open: boolean) => void;

  tagEditorTrack: TrackRecord | null;
  setTagEditorTrack: (track: TrackRecord | null) => void;

  isCommandPaletteOpen: boolean;
  setIsCommandPaletteOpen: (open: boolean) => void;
  handlePlayPause: () => void;
  handlePrevious: () => void;
  handleToggleShuffle: () => void;
  handleToggleStopAfterCurrent: () => void;
  setAmbienceMode: (mode: AmbienceMode) => void;
  handleEngineChange: (engine: PlaybackStatus['engine']) => void;
  handleResetDsp: () => void;
  setIsBigScreen: (open: boolean) => void;
  setActiveTab: (tab: AppTab) => void;
  handleShuffleAll: () => void;

  isUrlImportModalOpen: boolean;
  setIsUrlImportModalOpen: (open: boolean) => void;
  addUrisToQueue: (uris: string[]) => Promise<void>;

  isCueModalOpen: boolean;
  setIsCueModalOpen: (open: boolean) => void;
  handleLoadAndPlay: (filePath: string, seekMs?: number) => Promise<void>;
  addItemsToQueue: (items: QueueItem[], successMessage?: string) => Promise<void>;
  handleSeek: (ms: number) => void;

  showDownloadHub: boolean;
  setShowDownloadHub: (show: boolean) => void;

  isBookmarksModalOpen: boolean;
  setIsBookmarksModalOpen: (open: boolean) => void;
  refreshTrackBookmarks: () => void | Promise<void>;

  isDuplicateFinderOpen: boolean;
  setIsDuplicateFinderOpen: (open: boolean) => void;

  isFileRenamerOpen: boolean;
  setIsFileRenamerOpen: (open: boolean) => void;

  isSaveQueueModalOpen: boolean;
  setIsSaveQueueModalOpen: (open: boolean) => void;
  handleConfirmSaveQueueAsPlaylist: (playlistName: string) => Promise<void>;

  isAddStationModalOpen: boolean;
  setIsAddStationModalOpen: (open: boolean) => void;
  handleSaveCustomStation: (station: { name: string; url: string; genre: string; coverUrl?: string }) => void;

  showMessage: (msg: string, isError?: boolean, action?: ToastAction) => void;
}

export const AppModalsContainer: React.FC<AppModalsContainerProps> = React.memo(({
  language,
  loc,
  status,
  tracks,
  albums,
  playlists,
  currentPlayingTrack,
  currentAlbum,
  currentCover,
  isCoverLoading,
  effectiveDisplayTitle,
  effectiveDisplayArtist,
  filePath,
  queue,
  filteredTracks,
  activeTrackId,
  loopPointA,
  loopPointB,
  setLoopPointA,
  setLoopPointB,
  crossfadeDuration,

  showPlaylistModal,
  setShowPlaylistModal,
  trackToAddToPlaylist,
  setTrackToAddToPlaylist,
  handleAddTrackToPlaylist,

  isShortcutsModalOpen,
  setIsShortcutsModalOpen,

  coverPickerState,
  setCoverPickerState,
  setTrackDirectCover,
  setAlbums,
  loadLibrary,

  showDesktopLyrics,
  setShowDesktopLyrics,

  isSleepTimerOpen,
  setIsSleepTimerOpen,
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
  sleepTimerFadeOut,
  handleSetSleepTimer,
  handleCancelSleepTimer,

  isAudioPathModalOpen,
  setIsAudioPathModalOpen,
  handleResetBitPerfect,

  isExportOpen,
  setIsExportOpen,
  exportFormProps,
  isLoFiModalOpen,
  setIsLoFiModalOpen,

  isHealthCheckModalOpen,
  setIsHealthCheckModalOpen,

  isSoundscapeOpen,
  setIsSoundscapeOpen,

  isHarmonicSuggesterOpen,
  setIsHarmonicSuggesterOpen,
  handleTempoChange,
  handleNext,
  handlePlayLibraryTrack,
  handleAddTrackNextToQueue,
  handleAddTrackToQueue,
  enqueueMixNextTrack,
  handleCrossfadeDurationChange,
  handleTrackKeyBpmUpdated,

  isAutoEqOpen,
  setIsAutoEqOpen,
  handleApplyAutoEqProfile,
  handleResetEq,

  isParametricEqOpen,
  setIsParametricEqOpen,

  isDynamicsStudioOpen,
  setIsDynamicsStudioOpen,

  statsModalTrack,
  setStatsModalTrack,
  handleResetTrackPlays,

  isLoopEditorOpen,
  setIsLoopEditorOpen,
  handleExportLoopFromModal,
  handleSaveLoopAsBookmarks,

  isPracticeModeOpen,
  setIsPracticeModeOpen,
  practice,

  isOnboardingOpen,
  setIsOnboardingOpen,
  completeOnboarding,
  setLanguage,
  listeningHistoryEnabled,
  setListeningHistoryEnabled,
  instantVolume,
  setInstantVolume,
  volumeOsdPosition,
  setVolumeOsdPosition,

  isKeyBpmModalOpen,
  setIsKeyBpmModalOpen,
  handlePitchChange,

  isAnalysisModalOpen,
  setIsAnalysisModalOpen,
  analysisInitialTab,

  isStemStudioOpen,
  setIsStemStudioOpen,
  activeStemProjectId,
  setActiveStemProjectId,

  isCreateStemProjectOpen,
  setIsCreateStemProjectOpen,
  createStemProjectTrack,
  setCreateStemProjectTrack,

  isRecapModalOpen,
  setIsRecapModalOpen,

  tagEditorTrack,
  setTagEditorTrack,

  isCommandPaletteOpen,
  setIsCommandPaletteOpen,
  handlePlayPause,
  handlePrevious,
  handleToggleShuffle,
  handleToggleStopAfterCurrent,
  setAmbienceMode,
  handleEngineChange,
  handleResetDsp,
  setIsBigScreen,
  setActiveTab,
  handleShuffleAll,

  isUrlImportModalOpen,
  setIsUrlImportModalOpen,
  addUrisToQueue,

  isCueModalOpen,
  setIsCueModalOpen,
  handleLoadAndPlay,
  addItemsToQueue,
  handleSeek,

  showDownloadHub,
  setShowDownloadHub,

  isBookmarksModalOpen,
  setIsBookmarksModalOpen,
  refreshTrackBookmarks,

  isDuplicateFinderOpen,
  setIsDuplicateFinderOpen,

  isFileRenamerOpen,
  setIsFileRenamerOpen,

  isSaveQueueModalOpen,
  setIsSaveQueueModalOpen,
  handleConfirmSaveQueueAsPlaylist,

  isAddStationModalOpen,
  setIsAddStationModalOpen,
  handleSaveCustomStation,

  showMessage,
}) => {
  return (
    <React.Suspense fallback={null}>
      {/* Add a track to a playlist modal */}
      {showPlaylistModal && (
        <PlaylistSelectModal
          isOpen={showPlaylistModal}
          onClose={() => {
            setShowPlaylistModal(false);
            setTrackToAddToPlaylist(null);
          }}
          track={trackToAddToPlaylist}
          playlists={playlists}
          onSelectPlaylist={(playlistId, trackId) => {
            handleAddTrackToPlaylist(playlistId, trackId);
          }}
          loc={loc}
        />
      )}

      {/* Keyboard shortcuts modal */}
      {isShortcutsModalOpen && (
        <KeyboardShortcutsModal
          isOpen={isShortcutsModalOpen}
          onClose={() => setIsShortcutsModalOpen(false)}
          loc={loc}
        />
      )}

      {/* Online Cover Art Picker Modal */}
      {coverPickerState && (
        <CoverArtPickerModal
          isOpen={coverPickerState.isOpen}
          onClose={() => setCoverPickerState(null)}
          albumId={coverPickerState.albumId}
          initialAlbum={coverPickerState.title}
          initialArtist={coverPickerState.artist}
          trackId={currentPlayingTrack?.id || null}
          currentLang={language}
          onCoverApplied={async (coverDataUri) => {
            setTrackDirectCover(coverDataUri);
            setAlbums((prev) =>
              prev.map((a) =>
                a.id === coverPickerState.albumId ? { ...a, cover_path: coverDataUri } : a
              )
            );
            showMessage(fmt(loc.notifications.mbCoverMatched, coverPickerState.title));
            if (coverPickerState.albumId <= 0) {
              await loadLibrary();
            }
          }}
        />
      )}

      {/* Floating desktop lyrics widget (Desktop Lyrics Overlay) */}
      {showDesktopLyrics && (
        <DesktopLyricsOverlay
          isOpen={showDesktopLyrics}
          onClose={() => setShowDesktopLyrics(false)}
          trackTitle={effectiveDisplayTitle}
          trackArtist={effectiveDisplayArtist}
          trackAlbum={currentAlbum?.title || status.current_track?.album || null}
          trackPath={currentPlayingTrack?.path || status.current_track?.uri || filePath || null}
          coverUrl={currentCover}
          isCoverLoading={isCoverLoading}
          durationMs={status.duration_ms}
          positionMs={currentPositionMs(status.position_ms)}
          isPlaying={status.state === 'Playing'}
          currentLang={language}
          onPlayPause={handlePlayPause}
          onPrev={handlePrevious}
          onNext={handleNext}
          onSeek={handleSeek}
        />
      )}

      {/* Sleep timer modal (with a gentle fade-out) */}
      {isSleepTimerOpen && (
        <SleepTimerModal
          isOpen={isSleepTimerOpen}
          onClose={() => setIsSleepTimerOpen(false)}
          currentLang={language}
          remainingSec={sleepTimerRemainingSec}
          targetMode={sleepTimerTargetMode}
          fadeOut={sleepTimerFadeOut}
          onSetTimer={handleSetSleepTimer}
          onCancelTimer={handleCancelSleepTimer}
        />
      )}

      {/* Audio path & Bit-Perfect inspector modal (Audio Path Inspector) */}
      {isAudioPathModalOpen && (
        <AudioPathInspectorModal
          isOpen={isAudioPathModalOpen}
          onClose={() => setIsAudioPathModalOpen(false)}
          status={status}
          currentTrack={currentPlayingTrack}
          currentLang={language}
          onResetBitPerfect={handleResetBitPerfect}
        />
      )}

      {/* Export / transcode dialog */}
      {isExportOpen && exportFormProps && (
        <ExportModal onClose={() => setIsExportOpen(false)} form={exportFormProps} />
      )}

      {/* Analog Lo-Fi FX studio modal (vinyl & tape) */}
      {isLoFiModalOpen && (
        <AnalogLoFiModal
          isOpen={isLoFiModalOpen}
          onClose={() => setIsLoFiModalOpen(false)}
          isPlaying={status.state === 'Playing'}
          currentLang={language}
        />
      )}

      {/* Audio environment test modal (Health Check 1.0) */}
      {isHealthCheckModalOpen && (
        <AudioHealthCheckModal
          isOpen={isHealthCheckModalOpen}
          onClose={() => setIsHealthCheckModalOpen(false)}
          currentLang={language}
        />
      )}

      {/* Background sound generator modal (Soundscape / lofi ambience) */}
      {isSoundscapeOpen && (
        <SoundscapeModal
          isOpen={isSoundscapeOpen}
          onClose={() => setIsSoundscapeOpen(false)}
          currentLang={language}
        />
      )}

      {/* Harmonic mixing & DJ crossfade modal */}
      {isHarmonicSuggesterOpen && (
        <HarmonicSuggesterModal
          isOpen={isHarmonicSuggesterOpen}
          onClose={() => setIsHarmonicSuggesterOpen(false)}
          currentTrack={
            currentPlayingTrack
              ? {
                id: currentPlayingTrack.id,
                uri: currentPlayingTrack.path,
                title: currentPlayingTrack.title,
                artist: currentPlayingTrack.artist,
                album: currentPlayingTrack.album_id
                  ? albums.find((a) => a.id === currentPlayingTrack.album_id)?.title || null
                  : null,
                duration_ms: currentPlayingTrack.duration_ms,
                bpm: currentPlayingTrack.bpm,
                initial_key: currentPlayingTrack.initial_key,
              }
              : status.current_track
                ? {
                  id: status.current_track.track_id || 0,
                  uri: status.current_track.uri,
                  title: status.current_track.title,
                  artist: status.current_track.artist,
                  album: status.current_track.album,
                  duration_ms: status.current_track.duration_ms,
                  bpm:
                    tracks.find(
                      (t) =>
                        (status.current_track?.track_id && t.id === status.current_track.track_id) ||
                        t.path === status.current_track?.uri
                    )?.bpm || null,
                  initial_key:
                    tracks.find(
                      (t) =>
                        (status.current_track?.track_id && t.id === status.current_track.track_id) ||
                        t.path === status.current_track?.uri
                    )?.initial_key || null,
                }
                : null
          }
          libraryTracks={tracks.map((t) => ({
            id: t.id,
            uri: t.path,
            title: t.title,
            artist: t.artist,
            album: t.album_id ? albums.find((a) => a.id === t.album_id)?.title || null : null,
            duration_ms: t.duration_ms,
            bpm: t.bpm,
            initial_key: t.initial_key,
          }))}
          onPlayTrack={async (ht) => {
            const fullTrack = tracks.find((t) => t.id === ht.id);
            if (fullTrack) {
              setIsHarmonicSuggesterOpen(false);
              if (status.state === 'Playing') {
                const curBpm =
                  currentPlayingTrack?.bpm || tracks.find((t) => t.path === status.current_track?.uri)?.bpm;
                const targetBpm = fullTrack.bpm;
                if (curBpm && curBpm > 0 && targetBpm && targetBpm > 0) {
                  const ratio = Math.min(1.25, Math.max(0.8, Math.round((targetBpm / curBpm) * 100) / 100));
                  if (Math.abs(ratio - 1.0) > 0.01) {
                    await handleTempoChange(ratio);
                  }
                }

                await enqueueMixNextTrack(fullTrack);
                await handleNext();
                showMessage(
                  fmt(loc.notifications.djMixTransition, fullTrack.title, (crossfadeDuration / 1000).toFixed(1))
                );
              } else {
                handlePlayLibraryTrack(fullTrack);
              }
            }
          }}
          onEnqueueTrack={(ht, playNext) => {
            const fullTrack = tracks.find((t) => t.id === ht.id);
            if (fullTrack) {
              if (playNext) {
                handleAddTrackNextToQueue(fullTrack);
              } else {
                handleAddTrackToQueue(fullTrack);
              }
            }
          }}
          onSyncTempo={(targetBpm) => {
            const curBpm = currentPlayingTrack?.bpm;
            if (curBpm && curBpm > 0) {
              const ratio = Math.min(3.0, Math.max(0.25, Math.round((targetBpm / curBpm) * 100) / 100));
              handleTempoChange(ratio);
              showMessage(
                fmt(loc.notifications.tempoMatched, String(ratio), curBpm.toFixed(1), targetBpm.toFixed(1))
              );
            } else {
              showMessage(loc.notifications.noBpmDetected, true);
            }
          }}
          crossfadeDurationMs={crossfadeDuration}
          onSetCrossfadeDuration={handleCrossfadeDurationChange}
          onTrackKeyBpmUpdated={handleTrackKeyBpmUpdated}
          currentLang={language}
        />
      )}

      {/* AutoEQ headphone profile database modal */}
      {isAutoEqOpen && (
        <AutoEqModal
          isOpen={isAutoEqOpen}
          onClose={() => setIsAutoEqOpen(false)}
          currentBands={status.equalizer_bands || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}
          onApplyProfile={async (bands, preampDb, profileName) => {
            const applied = await handleApplyAutoEqProfile(bands, preampDb, profileName);
            if (applied) {
              setIsAutoEqOpen(false);
            }
          }}
          onResetFlat={handleResetEq}
          currentLang={language}
        />
      )}

      {/* Multi-band parametric equalizer modal (PEQ Studio) */}
      {isParametricEqOpen && (
        <ParametricEqModal
          isOpen={isParametricEqOpen}
          onClose={() => setIsParametricEqOpen(false)}
          currentLang={language}
        />
      )}

      {/* Dynamics & analog saturation studio modal (compressor, tube, tape, limiter) */}
      {isDynamicsStudioOpen && (
        <DynamicsStudioModal
          isOpen={isDynamicsStudioOpen}
          onClose={() => setIsDynamicsStudioOpen(false)}
          currentLang={language}
        />
      )}

      {/* Song credits, opened from any track menu (`state/songActions`) */}
      <SongActionsHost tracks={tracks} loc={loc} onPlay={handlePlayLibraryTrack} showMessage={showMessage} />
      <DescribePlaylistHost loc={loc} showMessage={showMessage} />

      {/* Detailed track statistics modal */}
      {statsModalTrack && (
        <TrackStatsModal
          track={statsModalTrack}
          currentLang={language}
          onClose={() => setStatsModalTrack(null)}
          onResetPlays={handleResetTrackPlays}
        />
      )}

      {/* Precise A-B loop editing modal (to the millisecond) */}
      {isLoopEditorOpen && (
        <LoopEditorModal
          isOpen={isLoopEditorOpen}
          onClose={() => setIsLoopEditorOpen(false)}
          loopPointA={loopPointA}
          loopPointB={loopPointB}
          currentPositionMs={currentPositionMs(status.position_ms)}
          durationMs={status.duration_ms}
          onApplyLoop={(a, b) => {
            setLoopPointA(a);
            setLoopPointB(b);
            if (a !== null && b !== null) {
              showMessage(
                fmt(loc.notifications.loopSetRange, formatTimeMs(a), formatTimeMs(b), String(b - a))
              );
            } else {
              showMessage(loc.shortcuts.loopClear);
            }
          }}
          onSeek={handleSeek}
          onExportLoop={handleExportLoopFromModal}
          onSaveAsTrackBookmarks={handleSaveLoopAsBookmarks}
          loc={loc}
        />
      )}

      {isPracticeModeOpen && (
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
      )}

      {/* First-run wizard and introduction (onboarding & disclaimer) */}
      {isOnboardingOpen && (
        <OnboardingModal
          isOpen={isOnboardingOpen}
          onClose={() => (completeOnboarding ? completeOnboarding() : setIsOnboardingOpen(false))}
          currentLang={language}
          onLanguageChange={setLanguage}
          listeningHistoryEnabled={listeningHistoryEnabled}
          onListeningHistoryEnabledChange={setListeningHistoryEnabled}
          instantVolume={instantVolume}
          onInstantVolumeChange={setInstantVolume}
          volumeOsdPosition={volumeOsdPosition}
          onVolumeOsdPositionChange={(pos) => setVolumeOsdPosition(pos as VolumeOsdPosition)}
        />
      )}

      {/* Key and tempo menu / modal (Key & BPM A/B DSP) */}
      {isKeyBpmModalOpen && (
        <KeyBpmModal
          isOpen={isKeyBpmModalOpen}
          onClose={() => setIsKeyBpmModalOpen(false)}
          currentTrackTitle={currentPlayingTrack?.title || status.current_track?.title || undefined}
          currentTrackId={activeTrackId || status.current_track?.track_id || undefined}
          currentTrackPath={currentPlayingTrack?.path || status.current_track?.uri || filePath || undefined}
          pitchSemitones={status.pitch_semitones ?? 0}
          tempoRatio={status.tempo_ratio ?? 1}
          rateRatio={status.rate_ratio ?? 1}
          onPitchChange={handlePitchChange}
          onTempoChange={handleTempoChange}
          onTrackKeyBpmUpdated={handleTrackKeyBpmUpdated}
          currentLang={language}
        />
      )}

      {/* Music analysis studio (chords, piano roll, stems, AI models) */}
      {isAnalysisModalOpen && (
        <MusicAnalysisModal
          isOpen={isAnalysisModalOpen}
          onClose={() => setIsAnalysisModalOpen(false)}
          trackId={activeTrackId || status.current_track?.track_id || undefined}
          trackPath={currentPlayingTrack?.path || status.current_track?.uri || filePath || undefined}
          trackTitle={currentPlayingTrack?.title || status.current_track?.title || undefined}
          trackArtist={currentPlayingTrack?.artist || status.current_track?.artist || undefined}
          currentTimeMs={currentPositionMs(status.position_ms)}
          durationMs={status.duration_ms ?? undefined}
          isPlaying={status.state === 'Playing'}
          playbackSpeed={playbackSpeed({
            engine: status.engine,
            tempo: status.tempo_ratio,
            rate: status.rate_ratio,
          })}
          onNotify={showMessage}
          pitchSemitones={effectivePitchSemitones({
            engine: status.engine,
            pitchSemitones: status.pitch_semitones,
            rate: status.rate_ratio,
          })}
          onSeek={handleSeek}
          onSetLoop={(start, end) => {
            setLoopPointA(start);
            setLoopPointB(end);
          }}
          initialTab={analysisInitialTab}
          onOpenStemProject={(pid) => {
            setIsAnalysisModalOpen(false);
            setActiveStemProjectId(pid);
            setIsStemStudioOpen(true);
          }}
          onOpenCreateProject={() => {
            setIsAnalysisModalOpen(false);
            setCreateStemProjectTrack(currentPlayingTrack || null);
            setIsCreateStemProjectOpen(true);
          }}
          currentLang={language}
        />
      )}

      {/* Moises-Style Stem Project Studio Modal */}
      {isStemStudioOpen && activeStemProjectId && (
        <StemProjectStudioModal
          isOpen={isStemStudioOpen}
          onClose={() => setIsStemStudioOpen(false)}
          projectId={activeStemProjectId}
          currentTimeMs={currentPositionMs(status.position_ms)}
          durationMs={status.duration_ms ?? undefined}
          isPlaying={status.state === 'Playing'}
          onPlayPause={handlePlayPause}
          onSeek={handleSeek}
          currentLang={language}
        />
      )}

      {/* Create a new stem project */}
      {isCreateStemProjectOpen && (
        <CreateStemProjectModal
          isOpen={isCreateStemProjectOpen}
          onClose={() => setIsCreateStemProjectOpen(false)}
          track={createStemProjectTrack}
          onProjectCreated={(newProjectId) => {
            setActiveStemProjectId(newProjectId);
            setIsStemStudioOpen(true);
          }}
          currentLang={language}
        />
      )}

      {/* Weekly, monthly and yearly summary (Auralune Recap / Wrapped) */}
      {isRecapModalOpen && (
        <AuraluneRecapModal
          isOpen={isRecapModalOpen}
          onClose={() => setIsRecapModalOpen(false)}
          currentLang={language}
          onPlayTrackId={(id) => {
            const tr = tracks.find((t) => t.id === id);
            if (tr) handlePlayLibraryTrack(tr);
          }}
        />
      )}

      {/* Tag editor modal (foobar2000-style Properties) */}
      {tagEditorTrack && (
        <TagEditorModal
          trackId={tagEditorTrack.id}
          filePath={tagEditorTrack.path}
          format={tagEditorTrack.format}
          bitDepth={tagEditorTrack.bit_depth}
          sampleRate={tagEditorTrack.sample_rate}
          channels={tagEditorTrack.channels}
          fileSize={tagEditorTrack.file_size}
          currentLang={language}
          onClose={() => setTagEditorTrack(null)}
          onSaveSuccess={() => {
            loadLibrary();
            showMessage(loc.tagEditor.successMsg);
          }}
        />
      )}

      {/* Command palette modal (Ctrl+K omnibar) */}
      {isCommandPaletteOpen && (
        <CommandPaletteModal
          tracks={tracks}
          albums={albums}
          isPlaying={status.state === 'Playing'}
          currentLang={language}
          stopAfterCurrent={status.stop_after_current ?? false}
          onClose={() => setIsCommandPaletteOpen(false)}
          onPlayTrack={(t) => handlePlayLibraryTrack(t)}
          onAddToQueue={(t) => handleAddTrackToQueue(t)}
          onTogglePlay={handlePlayPause}
          onNext={handleNext}
          onPrevious={handlePrevious}
          onToggleShuffle={handleToggleShuffle}
          onToggleStopAfterCurrent={handleToggleStopAfterCurrent}
          onOpenUrlImportModal={() => setIsUrlImportModalOpen(true)}
          onSetAmbience={setAmbienceMode}
          onSetDspEngine={(eng) => handleEngineChange(eng)}
          onResetDsp={handleResetDsp}
          onOpenBigScreen={() => setIsBigScreen(true)}
          onOpenReplayGainScanner={() => {
            setActiveTab('playback');
          }}
          onOpenSoundscape={() => setIsSoundscapeOpen(true)}
          onOpenHarmonicSuggester={() => setIsHarmonicSuggesterOpen(true)}
          onOpenAutoEq={() => setIsAutoEqOpen(true)}
          onOpenParametricEq={() => setIsParametricEqOpen(true)}
          onOpenDynamicsStudio={() => setIsDynamicsStudioOpen(true)}
          onShuffleAll={() => handleShuffleAll()}
          onOpenHealthCheck={() => setIsHealthCheckModalOpen(true)}
          onSelectTab={(tab) => setActiveTab(tab)}
        />
      )}

      {/* Built-in URL audio importer modal (yt-dlp) */}
      {isUrlImportModalOpen && (
        <UrlAudioImportModal
          isOpen={isUrlImportModalOpen}
          currentLang={language}
          onClose={() => setIsUrlImportModalOpen(false)}
          onPlayTrack={(t) => handlePlayLibraryTrack(t)}
          onAddToQueue={(t) => handleAddTrackToQueue(t)}
          onPlayPath={(path) => {
            void handleLoadAndPlay(path);
          }}
          onAddUriToQueue={(path) => addUrisToQueue([path])}
          onLibraryUpdated={loadLibrary}
        />
      )}

      {/* CUE sheet modal (.cue sheet) */}
      {isCueModalOpen && (
        <CueSheetModal
          currentLang={language}
          onClose={() => setIsCueModalOpen(false)}
          onPlayCueTrack={(audioFile, cueTrack) => {
            let targetPath = audioFile;
            const matching = tracks.find((t) => t.path.endsWith(audioFile) || t.path.includes(audioFile));
            if (matching) {
              targetPath = matching.path;
            }
            void handleLoadAndPlay(targetPath, cueTrack.start_offset_ms);
            showMessage(
              fmt(loc.notifications.cuePlaybackStarted, cueTrack.title, String(cueTrack.number))
            );
          }}
          onAddCueTracksToQueue={async (audioFile, cueTracks) => {
            let targetPath = audioFile;
            const matching = tracks.find((t) => t.path.endsWith(audioFile) || t.path.includes(audioFile));
            if (matching) {
              targetPath = matching.path;
            }
            const matchingAlb = matching?.album_id ? albums.find((a) => a.id === matching.album_id) : null;
            const cueItems: QueueItem[] = cueTracks.map((ct) => ({
              id: `cue-${ct.number}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
              track_id: matching?.id ?? null,
              uri: targetPath,
              title: ct.title,
              artist: ct.performer || matching?.artist || 'Unknown',
              album: matchingAlb?.title || null,
              duration_ms: ct.duration_ms || 180000,
            }));
            await addItemsToQueue(
              cueItems,
              fmt(loc.notifications.cueTracksAdded, String(cueTracks.length)),
            );
          }}
        />
      )}

      {/* MODAL 10: LEGAL DOWNLOAD HUB (ETAP 7) */}
      {showDownloadHub && (
        <DownloadHubModal
          isOpen={showDownloadHub}
          onClose={() => setShowDownloadHub(false)}
          onRefreshLibrary={loadLibrary}
          onPlayPath={(path) => {
            void handleLoadAndPlay(path);
          }}
          currentLang={language}
        />
      )}

      {/* Multi-point bookmarks modal (cue points) */}
      {isBookmarksModalOpen && activeTrackId && (
        <TrackBookmarksModal
          trackId={activeTrackId}
          trackTitle={status.current_track?.title || filePath || loc.player.track}
          currentPositionMs={currentPositionMs(status.position_ms)}
          durationMs={status.duration_ms}
          onSeek={(posMs) => handleSeek(posMs)}
          onClose={() => setIsBookmarksModalOpen(false)}
          onBookmarksUpdated={refreshTrackBookmarks}
          onExportRange={(startMs, endMs) => {
            if (startMs !== null && endMs !== null) {
              handleExportLoopFromModal(startMs, endMs);
            }
          }}
          onSetAsLoop={(startMs, endMs) => {
            if (startMs !== null) setLoopPointA(startMs);
            if (endMs !== null) setLoopPointB(endMs);
            if (startMs !== null && endMs !== null) {
              showMessage(
                fmt(loc.notifications.loopSetMarkers, formatTimeMs(startMs), formatTimeMs(endMs))
              );
            }
          }}
          currentLang={language}
        />
      )}

      {/* Duplicate finder modal */}
      {isDuplicateFinderOpen && (
        <DuplicateFinderModal
          onClose={() => setIsDuplicateFinderOpen(false)}
          onPlayTrack={(path) => {
            void handleLoadAndPlay(path);
          }}
          onLibraryChanged={loadLibrary}
          currentLang={language}
        />
      )}

      {/* Bulk file renamer modal (foobar2000 File Ops) */}
      {isFileRenamerOpen && (
        <FileRenamerModal
          tracks={filteredTracks.map((t) => ({
            id: t.id,
            title: t.title,
            artist: t.artist,
            path: t.path,
          }))}
          onClose={() => setIsFileRenamerOpen(false)}
          onRenamedSuccess={() => {
            loadLibrary();
            showMessage(fmt(loc.fileRenamer.renameSuccess, '').replace('  ', ' ').trim());
          }}
          currentLang={language}
        />
      )}

      {/* Save the queue as a playlist modal */}
      {isSaveQueueModalOpen && (
        <SaveQueueModal
          isOpen={isSaveQueueModalOpen}
          currentLang={language}
          queueLength={queue.items.length}
          onClose={() => setIsSaveQueueModalOpen(false)}
          onSave={handleConfirmSaveQueueAsPlaylist}
        />
      )}

      {/* Add a custom radio station modal */}
      {isAddStationModalOpen && (
        <AddRadioStationModal
          isOpen={isAddStationModalOpen}
          currentLang={language}
          onClose={() => setIsAddStationModalOpen(false)}
          onSave={handleSaveCustomStation}
        />
      )}
    </React.Suspense>
  );
});
