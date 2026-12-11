import type { AppTab } from '../../types/navigation';
import React from "react";
import { LyricsView } from '../../components';
import type { TapeType } from '../../components';
import { SpectrumVisualizer } from '../../components';
import type { AlbumRecord, DspEngineType, TrackRecord, PlaybackStatus } from '../../types/player';
import type { SpectralBandTriple } from '../../types/analysis';
import { type QueueItem, type PlaybackQueue, type QueueCleanupAction } from '../../types/queue';
import type { TrackBookmarkDto } from '../../types/player';
import type { PlaylistOrigin } from '../../utils/playlistOrigins';
import type { PracticeSession } from '../../hooks/usePracticeMode';
import type { DspCombinationInfo } from '../dsp/DspStudioView';
import { type Language, getTranslations } from '../../i18n';
import type { AmbienceMode } from '../../components/player';
import { PlayerQueuePanel } from './sections/PlayerQueuePanel';
import { buildQueueTrackLookup } from './queueTrackMeta';
import { PlayerDspMiniBar } from './sections/PlayerDspMiniBar';
import { PlayerTransportControls } from './sections/PlayerTransportControls';
import { PlayerProgressSection } from './sections/PlayerProgressSection';
import { PlayerQuickDspVibes } from './sections/PlayerQuickDspVibes';
import { PlayerVisualColumn } from './sections/PlayerVisualColumn';
import { currentPositionMs } from '../../state/livePlayback';
import { PlayerToolbar } from './sections/PlayerToolbar';
import { PlayerTrackHeader } from './sections/PlayerTrackHeader';
import { PlayerTrackTools } from './sections/PlayerTrackTools';
import { PlayerAtmosphereBar } from './sections/PlayerAtmosphereBar';
import { Card } from '../../components/ui';

export interface PlayerViewProps {
  layoutMaxWidth: string;
  language: Language;
  loc: ReturnType<typeof getTranslations>;
  status: PlaybackStatus;
  activeTrackId?: number | null;
  currentPlayingTrack?: TrackRecord | null;
  tracks: TrackRecord[];
  albums: AlbumRecord[];
  currentAlbum?: AlbumRecord | null;
  currentCover?: string | null;
  isCoverLoading?: boolean;
  cleanLiveTitle?: string | null;
  /** The playlist the playing song was queued from, or null when it did not come from one. */
  nowPlayingPlaylist: PlaylistOrigin | null;
  /** Removes the playing song from that playlist; it keeps playing and stays in the queue. */
  handleRemoveNowPlayingFromPlaylist: () => void;
  /** Whether the playing song is a library track, which can go into a playlist. */
  canAddNowPlayingToPlaylist: boolean;
  /** Opens the add-to-playlist picker for the playing song. */
  handleAddNowPlayingToPlaylist: () => void;
  effectiveDisplayTitle: string;
  effectiveDisplayArtist: string;
  filePath: string | null;
  setFilePath: (p: string) => void;
  volumeUnit: "percent" | "db";
  formatVolumeValue: (vol: number, unit?: "percent" | "db") => string;
  handleToggleVolumeUnit: () => void;
  seekFadeEnabled: boolean;
  handleToggleSeekFade: () => void;
  infinityQueue: boolean;
  handleToggleInfinityQueue: () => void;
  setIsAudioPathModalOpen: (v: boolean) => void;
  setIsLoFiModalOpen: (v: boolean) => void;
  setIsLoopEditorOpen: (v: boolean) => void;
  setIsPracticeModeOpen: (v: boolean) => void;
  practiceSession: PracticeSession;
  setIsBookmarksModalOpen: (v: boolean) => void;
  setIsSaveQueueModalOpen: (v: boolean) => void;
  setStatsModalTrack: (t: TrackRecord | null) => void;
  setActiveTab: (tab: AppTab) => void;
  showLyrics: boolean;
  /** One-shot request to scroll the lyrics into view. */
  revealLyrics?: boolean;
  onLyricsRevealed?: () => void;
  setShowLyrics: (v: boolean | ((p: boolean) => boolean)) => void;
  showDesktopLyrics: boolean;
  onToggleDesktopLyrics: () => void;
  setIsKeyBpmModalOpen: (v: boolean) => void;
  setIsAnalysisModalOpen: (v: boolean) => void;
  setIsHarmonicSuggesterOpen: (v: boolean) => void;
  setIsExportOpen: (v: boolean) => void;
  ambienceMode: AmbienceMode;
  onCycleAmbience: () => void;
  isSoundscapeOpen: boolean;
  setIsSoundscapeOpen: (v: boolean) => void;
  setIsSleepTimerOpen: (v: boolean) => void;
  /** Ticks once a second while a timer runs. Only `PlayerAtmosphereBar` may receive it. */
  sleepTimerRemainingSec: number | null;
  sleepTimerTargetMode: 'time' | 'end_of_track' | null;
  nowPlayingVisualMode: "cover" | "turntable" | "tape" | "vumeter";
  handleSelectNowPlayingVisualMode: (m: "cover" | "turntable" | "tape" | "vumeter") => void;
  vinylRpm: 33 | 45;
  handleSelectVinylRpm: (rpm: 33 | 45) => void;
  tapeSpeed: "7.5" | "3.75";
  handleSelectTapeSpeed: (s: "7.5" | "3.75") => void;
  tapeType: TapeType;
  handleSelectTapeType: (t: TapeType) => void;
  activeDspVibe: "nightcore" | "slowed" | "vocal" | "bass" | "flat" | null;
  handleApplyDspVibe: (v: "nightcore" | "slowed" | "vocal" | "bass" | "flat") => void | Promise<void>;
  dspBadgeText: string;
  dspBadgeTitle: string;
  dspCombination: DspCombinationInfo;
  lastActiveDspEngineRef: React.RefObject<'RubberBand' | 'SoundTouch'>;
  trackWaveformPeaks: number[] | null;
  trackWaveformBands?: SpectralBandTriple[] | null;
  isWaveformLoading?: boolean;
  loopPointA: number | null;
  setLoopPointA: (v: number | null) => void;
  loopPointB: number | null;
  setLoopPointB: (v: number | null) => void;
  currentBookmark: number | null;
  currentTrackBookmarks: TrackBookmarkDto[];
  handleSaveBookmark: () => void | Promise<void>;
  handleDeleteBookmark: (e?: React.MouseEvent) => void | Promise<void>;
  handleJumpToBookmark: (pos: number) => void | Promise<void>;
  queue: PlaybackQueue;
  isQuickLoadOpen: boolean;
  setIsQuickLoadOpen: (v: boolean | ((p: boolean) => boolean)) => void;
  handleMoveQueueItem: (from: number, to: number, e?: React.MouseEvent) => void | Promise<void>;
  handleMoveQueueItems: (fromIndices: number[], insertSlot: number) => void | Promise<void>;
  handleMoveShuffleItems?: (fromPositions: number[], insertSlot: number) => void | Promise<void>;
  handleCleanupQueue: (action: QueueCleanupAction) => void | Promise<void>;
  handlePlayQueueIndex: (idx: number, item?: QueueItem) => void;
  handleRemoveFromQueue: (id: string, e?: React.MouseEvent) => void | Promise<void>;
  handleRemoveQueueItems: (ids: string[]) => void | Promise<void>;
  handleClearQueue: () => void;
  setTrackToAddToPlaylist: (t: TrackRecord | null) => void;
  setShowPlaylistModal: (v: boolean) => void;
  mainContentRef: React.RefObject<HTMLElement | null>;
  handleSeek: (ms: number) => void;
  handleSeekPreview?: (ms: number) => void;
  handleSeekCommit?: (ms: number) => void;
  handlePlayPause: () => void;
  handleStop: () => void;
  handlePrevious: () => void;
  handleNext: () => void;
  handleToggleShuffle: () => void;
  handleCycleLoopMode: () => void;
  handleToggleStopAfterCurrent: () => void;
  handleToggleMute: () => void;
  handleVolumeChange: (vol: number) => void;
  handlePitchChange: (st: number) => void;
  handleTempoChange: (t: number) => void;
  handleEngineChange: (engine: DspEngineType) => void;
  handleToggleFavorite: (trackId: number, e?: React.MouseEvent) => void;
  handleOpenContainingFolder: (path: string, e?: React.MouseEvent) => void;
  handleOpenCoverPicker: (album: AlbumRecord) => void;
  handleUploadCustomCoverDirect: (album?: AlbumRecord | null) => void;
  handleOpenAlbumInLibrary: (album: AlbumRecord) => void;
  handleRestoreOriginalTrack: () => void;
  handleLoadFile: (path: string) => void | Promise<void>;
  handlePickFiles: () => void;
  formatTime: (ms: number) => string;
  formatTimeMs: (ms: number) => string;
  showMessage: (msg: string, isError?: boolean) => void;
}

export const PlayerView: React.FC<PlayerViewProps> = React.memo((allProps) => {
  // The countdown changes every second. The other sections get `props` without it, so
  // their memoization (and the heavy visual column) is not defeated by the ticking value.
  const { sleepTimerRemainingSec, sleepTimerTargetMode, ...props } = allProps;
  const {
    layoutMaxWidth,
    language,
    loc,
    status,
    currentPlayingTrack,
    tracks,
    albums,
    currentAlbum,
    effectiveDisplayTitle,
    effectiveDisplayArtist,
    filePath,
    showLyrics,
    setShowLyrics,
    revealLyrics,
    onLyricsRevealed,
    handleSeek,
  } = props;
  const t = loc;

  const lyricsRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!revealLyrics || !showLyrics) return;
    lyricsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    onLyricsRevealed?.();
  }, [revealLyrics, showLyrics, onLyricsRevealed]);

  const queueLookup = React.useMemo(
    () => buildQueueTrackLookup(tracks, albums),
    [tracks, albums],
  );

  return (
            <div className="mx-auto flex flex-col gap-5 pb-6" style={{ maxWidth: layoutMaxWidth }}>
              <Card variant="panel" padding="lg" className="@container flex flex-col gap-3.5">
                {/* Top toolbar: audio engine + state paired with unified file & track actions */}
                <PlayerToolbar {...props} status={status} />

                {/* Main player deck: container-aware 2-column layout */}
                <div className="grid grid-cols-1 items-start gap-4 @3xl:grid-cols-[--spacing(64)_minmax(0,1fr)] @5xl:grid-cols-[--spacing(69)_minmax(0,1fr)] @5xl:gap-5">
                  {/* Left column: cover / vinyl / tape / VU meter, with the atmosphere tiles under it */}
                  <div className="flex w-full min-w-0 flex-col items-center gap-2.5">
                    <PlayerVisualColumn {...props} status={status} />
                    <PlayerAtmosphereBar
                      {...props}
                      sleepTimerRemainingSec={sleepTimerRemainingSec}
                      sleepTimerTargetMode={sleepTimerTargetMode}
                    />
                  </div>

                  {/* Right column: title, artist, spectrogram, seeker and buttons */}
                  <div className="flex min-w-0 flex-col gap-2.5">
                    <PlayerTrackHeader {...props} status={status} />

                    {/* Track analysis tools and the desktop lyrics overlay */}
                    <PlayerTrackTools {...props} />

                    {/* Live animated canvas spectrum visualizer */}
                    <SpectrumVisualizer
                      spectrum={status.spectrum}
                      isPlaying={status.state === 'Playing'}
                      currentLang={language}
                    />

                    {/* Quick DSP vibe profiles (Quick DSP Vibes) */}
                    <PlayerQuickDspVibes {...props} t={t} />

                    {/* Progress bar with the A-B loop and the track waveform */}
                    <PlayerProgressSection {...props} status={status} />

                    {/* Playback control buttons */}
                    <PlayerTransportControls {...props} status={status} />
                  </div>
                </div>

                {/* Integrated DSP mini bar */}
                <PlayerDspMiniBar {...props} status={status} />
              </Card>

              {/* Synced lyrics section (LRC & LRCLIB) */}
              {showLyrics && (
                <div ref={lyricsRef} className="mb-1 h-105 w-full scroll-mb-(--dock-height)">
                  <LyricsView
                    trackTitle={effectiveDisplayTitle}
                    trackArtist={effectiveDisplayArtist}
                    trackAlbum={currentAlbum?.title || status.current_track?.album || null}
                    trackPath={currentPlayingTrack?.path || status.current_track?.uri || filePath || null}
                    durationSec={status.duration_ms ? status.duration_ms / 1000 : null}
                    currentPositionMs={currentPositionMs(status.position_ms)}
                    currentLang={language}
                    onSeek={handleSeek}
                    onClose={() => setShowLyrics(false)}
                  />
                </div>
              )}

              {/* Playback queue section with column configuration */}
              <PlayerQueuePanel
                {...props}
                isPlaybackPlaying={status.state === 'Playing'}
                queueLookup={queueLookup}
              />
            </div>
  );
});
