import type { AppTab } from '../../types/navigation';
import React from 'react';
import type { TapeType } from '../../components/player/tapeThemes';
import type { AlbumRecord, DspEngineType, TrackRecord, PlaybackStatus } from '../../types/player';
import type { TrackArtist } from '../../types/library';
import type { SpectralBandTriple } from '../../types/analysis';
import type { WaveformZoomData } from '../../components/player/waveformDetail';
import { type QueueItem, type PlaybackQueue, type QueueCleanupAction } from '../../types/queue';
import type { TrackBookmarkDto } from '../../types/player';
import type { PlaylistOrigin } from '../../utils/playlistOrigins';
import type { PracticeSession } from '../../hooks/usePracticeMode';
import type { DspCombinationInfo } from '../dsp/DspStudioView';
import { type Language, getTranslations } from '../../i18n';
import type { AmbienceMode } from '../../components/player/ambienceModes';
import type { PlayerTab } from '../../hooks/usePlayerTab';
import { useStageSize } from '../../hooks/useStageSize';
import { useLargeVisualizer } from '../../hooks/useLargeVisualizer';
import { cn } from '../../utils/cn';
import { useQueueTrackLookup } from '../../hooks/useQueueTrackLookup';
import { PlayerDeck } from './sections/PlayerDeck';
import { PlayerDisplay } from './sections/PlayerDisplay';
import { PlayerFaceplate } from './sections/PlayerFaceplate';
import { PlayerPanel } from './sections/PlayerPanel';
import { PlayerSoundRow } from './sections/PlayerSoundRow';
import { PlayerToolsRow } from './sections/PlayerToolsRow';

export interface PlayerViewProps {
  /** Shown above the stage while there is no music yet. */
  welcomePanel?: React.ReactNode;
  layoutMaxWidth: string;
  language: Language;
  loc: ReturnType<typeof getTranslations>;
  status: PlaybackStatus;
  activeTrackId?: number | null;
  currentPlayingTrack?: TrackRecord | null;
  albums: AlbumRecord[];
  currentAlbum?: AlbumRecord | null;
  currentTrackArtists?: readonly TrackArtist[];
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
  /** The panel under the stage. */
  playerTab: PlayerTab;
  setPlayerTab: (tab: PlayerTab) => void;
  /** One-shot request to scroll that panel into view. */
  revealPlayerPanel?: boolean;
  onPlayerPanelRevealed?: () => void;
  /** Tells the app when the stage's own transport leaves or enters the view. */
  onTransportVisibilityChange?: (visible: boolean) => void;
  showDesktopLyrics: boolean;
  onToggleDesktopLyrics: () => void;
  setIsKeyBpmModalOpen: (v: boolean) => void;
  setIsAnalysisModalOpen: (v: boolean) => void;
  setIsHarmonicSuggesterOpen: (v: boolean) => void;
  setIsExportOpen: (v: boolean) => void;
  ambienceMode: AmbienceMode;
  onSelectAmbience: (mode: AmbienceMode) => void;
  themeBgImage: string | null;
  themeOverlay: number;
  themeBlur: number;
  handleThemeOverlayChange: (opacity: number) => void;
  handleThemeBlurChange: (blur: number) => void;
  handlePickWallpaperFromDisk: () => void | Promise<void>;
  handleRemoveBgImage: () => void | Promise<void>;
  setIsBigScreen: (v: boolean) => void;
  toggleMiniPlayer: () => void;
  isSoundscapeOpen: boolean;
  setIsSoundscapeOpen: (v: boolean) => void;
  setIsSleepTimerOpen: (v: boolean) => void;
  /** Ticks once a second while a timer runs. Only the lamps and the Atmosphere menu may receive it. */
  sleepTimerRemainingSec: number | null;
  sleepTimerTargetMode: 'time' | 'end_of_track' | null;
  sleepTimerFadeOut: boolean;
  handleSetSleepTimer: (minutes: number | 'end_of_track', fadeOut: boolean) => void;
  handleCancelSleepTimer: () => void;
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
  dspBadgeTitle: string;
  dspCombination: DspCombinationInfo;
  /** Key and tempo of the song itself, before pitch and speed changes. */
  activeTrackKeyBpm?: { key?: string | null; bpm?: number | null } | null;
  handleEqToggle: () => void | Promise<void>;
  handleEqBandChange: (bandIndex: number, gainDb: number) => void | Promise<void>;
  preampDb: number;
  preampAuto: boolean;
  autoPreampValue: number;
  handlePreampChange: (db: number) => void | Promise<unknown>;
  handleTogglePreampAuto: () => void | Promise<void>;
  trackWaveformPeaks: number[] | null;
  trackWaveformBands?: SpectralBandTriple[] | null;
  /** Full-resolution wave and beats for the DJ wave. */
  trackWaveformZoom?: WaveformZoomData;
  isWaveformLoading?: boolean;
  loopPointA: number | null;
  setLoopPointA: (v: number | null) => void;
  loopPointB: number | null;
  setLoopPointB: (v: number | null) => void;
  currentBookmark: number | null;
  currentTrackBookmarks: TrackBookmarkDto[];
  handleSaveBookmark: () => void | Promise<void>;
  handleDeleteBookmark: (e?: React.MouseEvent) => void | Promise<void>;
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
  handleSeek: (ms: number) => void;
  handleSeekPreview?: (ms: number) => void;
  handleSeekCommit?: (ms: number) => void;
  handleSeekCancel?: () => void;
  handlePlayPause: () => void;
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
  handleOpenArtistInLibrary?: (artistName: string) => void;
  handleRestoreOriginalTrack: () => void;
  handleOpenCreateStemProject: () => void;
  handleLoadFile: (path: string) => void | Promise<unknown>;
  handlePickFiles: () => void;
  formatTime: (ms: number) => string;
  formatTimeMs: (ms: number) => string;
  showMessage: (msg: string, isError?: boolean) => void;
}

/** Reports whether `node` is on screen; counts as visible where that cannot be observed. */
function useVisibilityReport(node: HTMLElement | null, report?: (visible: boolean) => void) {
  React.useEffect(() => {
    if (!node || !report || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last) report(last.isIntersecting);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      report(true);
    };
  }, [node, report]);
}

export const PlayerView: React.FC<PlayerViewProps> = React.memo((allProps) => {
  // The countdown changes every second. The other sections get `props` without it, so
  // their memoization (and the heavy deck) is not defeated by the ticking value.
  const { sleepTimerRemainingSec, sleepTimerTargetMode, ...props } = allProps;
  const {
    layoutMaxWidth,
    loc,
    status,
    albums,
    currentCover,
    revealPlayerPanel,
    onPlayerPanelRevealed,
    onTransportVisibilityChange,
    welcomePanel,
  } = props;

  const stageRef = React.useRef<HTMLElement>(null);
  const stageSize = useStageSize(stageRef);
  const [transport, setTransport] = React.useState<HTMLDivElement | null>(null);
  useVisibilityReport(transport, onTransportVisibilityChange);

  const [isLargeVisualizer, setIsLargeVisualizer] = useLargeVisualizer();
  const toggleLargeVisualizer = React.useCallback(() => setIsLargeVisualizer((large) => !large), [setIsLargeVisualizer]);

  const panelRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!revealPlayerPanel) return;
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    onPlayerPanelRevealed?.();
  }, [revealPlayerPanel, onPlayerPanelRevealed]);

  const queueLookup = useQueueTrackLookup(props.queue.items, albums);

  return (
    <div className="mx-auto flex flex-col gap-4 pb-6" style={{ maxWidth: layoutMaxWidth }}>
      {welcomePanel}
      <section
        ref={stageRef}
        aria-label={loc.nav.nowPlaying}
        data-size={stageSize}
        data-visualizer={isLargeVisualizer ? 'large' : 'normal'}
        data-playing={status.state === 'Playing'}
        className="player-stage group/stage isolate rounded-2xl border border-line bg-surface/80 px-3 pb-3 shadow-panel"
      >
        <div aria-hidden="true" className="absolute inset-0 -z-1 overflow-hidden rounded-[inherit]">
          {/* A layer inside the clipping box: painted with the buttons, every hover would blur the light again. */}
          <div className="absolute inset-0 transform-gpu will-change-transform">
            <div className="player-aura" style={currentCover ? { backgroundImage: `url("${currentCover}")` } : undefined} />
          </div>
        </div>

        <PlayerDeck
          nowPlayingVisualMode={props.nowPlayingVisualMode}
          handleSelectNowPlayingVisualMode={props.handleSelectNowPlayingVisualMode}
          loc={props.loc}
          language={props.language}
          currentCover={props.currentCover}
          isCoverLoading={props.isCoverLoading}
          currentPlayingTrack={props.currentPlayingTrack}
          handlePlayPause={props.handlePlayPause}
          vinylRpm={props.vinylRpm}
          handleSelectVinylRpm={props.handleSelectVinylRpm}
          setIsLoFiModalOpen={props.setIsLoFiModalOpen}
          tapeType={props.tapeType}
          handleSelectTapeType={props.handleSelectTapeType}
          tapeSpeed={props.tapeSpeed}
          handleSelectTapeSpeed={props.handleSelectTapeSpeed}
          dspBadgeTitle={props.dspBadgeTitle}
          status={props.status}
        />

        <div className={cn('flex min-w-0 flex-col justify-center gap-2 py-3', stageSize === 'stack' && 'pt-0')}>
          <PlayerDisplay
            loc={props.loc}
            language={props.language}
            status={props.status}
            currentAlbum={props.currentAlbum}
            currentTrackArtists={props.currentTrackArtists}
            cleanLiveTitle={props.cleanLiveTitle}
            nowPlayingPlaylist={props.nowPlayingPlaylist}
            effectiveDisplayTitle={props.effectiveDisplayTitle}
            effectiveDisplayArtist={props.effectiveDisplayArtist}
            handleOpenAlbumInLibrary={props.handleOpenAlbumInLibrary}
            handleOpenArtistInLibrary={props.handleOpenArtistInLibrary}
            formatTime={props.formatTime}
            formatTimeMs={props.formatTimeMs}
            loopPointA={props.loopPointA}
            loopPointB={props.loopPointB}
            setIsLoopEditorOpen={props.setIsLoopEditorOpen}
            showMessage={props.showMessage}
            trackWaveformPeaks={props.trackWaveformPeaks}
            trackWaveformBands={props.trackWaveformBands}
            trackWaveformZoom={props.trackWaveformZoom}
            isWaveformLoading={props.isWaveformLoading}
            handleSeek={props.handleSeek}
            handleSeekPreview={props.handleSeekPreview}
            handleSeekCommit={props.handleSeekCommit}
            handleSeekCancel={props.handleSeekCancel}
            currentBookmark={props.currentBookmark}
            currentTrackBookmarks={props.currentTrackBookmarks}
            currentPlayingTrack={props.currentPlayingTrack}
            activeTrackKeyBpm={props.activeTrackKeyBpm}
            dspCombination={props.dspCombination}
            setIsAudioPathModalOpen={props.setIsAudioPathModalOpen}
            handleToggleStopAfterCurrent={props.handleToggleStopAfterCurrent}
            handleCancelSleepTimer={props.handleCancelSleepTimer}
            isLarge={isLargeVisualizer}
            onToggleLarge={toggleLargeVisualizer}
            sleepTimerRemainingSec={sleepTimerRemainingSec}
            sleepTimerTargetMode={sleepTimerTargetMode}
          />
          <PlayerFaceplate
            loc={props.loc}
            status={props.status}
            queue={props.queue}
            transportRef={setTransport}
            currentPlayingTrack={props.currentPlayingTrack}
            currentAlbum={props.currentAlbum}
            albums={props.albums}
            handleToggleFavorite={props.handleToggleFavorite}
            canAddNowPlayingToPlaylist={props.canAddNowPlayingToPlaylist}
            handleAddNowPlayingToPlaylist={props.handleAddNowPlayingToPlaylist}
            themeBgImage={props.themeBgImage}
            themeOverlay={props.themeOverlay}
            themeBlur={props.themeBlur}
            handleThemeOverlayChange={props.handleThemeOverlayChange}
            handleThemeBlurChange={props.handleThemeBlurChange}
            handlePickWallpaperFromDisk={props.handlePickWallpaperFromDisk}
            handleRemoveBgImage={props.handleRemoveBgImage}
            ambienceMode={props.ambienceMode}
            onSelectAmbience={props.onSelectAmbience}
            isSoundscapeOpen={props.isSoundscapeOpen}
            setIsSoundscapeOpen={props.setIsSoundscapeOpen}
            setIsSleepTimerOpen={props.setIsSleepTimerOpen}
            handleSetSleepTimer={props.handleSetSleepTimer}
            handleCancelSleepTimer={props.handleCancelSleepTimer}
            sleepTimerFadeOut={props.sleepTimerFadeOut}
            sleepTimerRemainingSec={sleepTimerRemainingSec}
            sleepTimerTargetMode={sleepTimerTargetMode}
            isQuickLoadOpen={props.isQuickLoadOpen}
            setIsQuickLoadOpen={props.setIsQuickLoadOpen}
            filePath={props.filePath}
            setFilePath={props.setFilePath}
            handleLoadFile={props.handleLoadFile}
            setStatsModalTrack={props.setStatsModalTrack}
            handleOpenContainingFolder={props.handleOpenContainingFolder}
            handleOpenCoverPicker={props.handleOpenCoverPicker}
            handleUploadCustomCoverDirect={props.handleUploadCustomCoverDirect}
            nowPlayingPlaylist={props.nowPlayingPlaylist}
            handleRemoveNowPlayingFromPlaylist={props.handleRemoveNowPlayingFromPlaylist}
            setIsBigScreen={props.setIsBigScreen}
            toggleMiniPlayer={props.toggleMiniPlayer}
            handleToggleShuffle={props.handleToggleShuffle}
            handlePrevious={props.handlePrevious}
            handlePlayPause={props.handlePlayPause}
            handleNext={props.handleNext}
            handleCycleLoopMode={props.handleCycleLoopMode}
            volumeUnit={props.volumeUnit}
            handleToggleMute={props.handleToggleMute}
            handleVolumeChange={props.handleVolumeChange}
            handleToggleVolumeUnit={props.handleToggleVolumeUnit}
            formatVolumeValue={props.formatVolumeValue}
          />
        </div>

        <div className="col-span-full min-w-0 rounded-xl border border-black/50 bg-ink/50">
          <PlayerSoundRow
            loc={props.loc}
            status={props.status}
            activeDspVibe={props.activeDspVibe}
            handleApplyDspVibe={props.handleApplyDspVibe}
            handlePitchChange={props.handlePitchChange}
            handleTempoChange={props.handleTempoChange}
            handleEqToggle={props.handleEqToggle}
            handleEqBandChange={props.handleEqBandChange}
            preampDb={props.preampDb}
            preampAuto={props.preampAuto}
            autoPreampValue={props.autoPreampValue}
            handlePreampChange={props.handlePreampChange}
            handleTogglePreampAuto={props.handleTogglePreampAuto}
            seekFadeEnabled={props.seekFadeEnabled}
            handleToggleSeekFade={props.handleToggleSeekFade}
            setActiveTab={props.setActiveTab}
          />
          <PlayerToolsRow
            loc={props.loc}
            status={props.status}
            activeTrackId={props.activeTrackId}
            currentBookmark={props.currentBookmark}
            currentTrackBookmarks={props.currentTrackBookmarks}
            formatTime={props.formatTime}
            formatTimeMs={props.formatTimeMs}
            handleDeleteBookmark={props.handleDeleteBookmark}
            handleEngineChange={props.handleEngineChange}
            handleOpenCreateStemProject={props.handleOpenCreateStemProject}
            handleRestoreOriginalTrack={props.handleRestoreOriginalTrack}
            handleSaveBookmark={props.handleSaveBookmark}
            loopPointA={props.loopPointA}
            loopPointB={props.loopPointB}
            practiceSession={props.practiceSession}
            setIsAnalysisModalOpen={props.setIsAnalysisModalOpen}
            setIsAudioPathModalOpen={props.setIsAudioPathModalOpen}
            setIsBookmarksModalOpen={props.setIsBookmarksModalOpen}
            setIsExportOpen={props.setIsExportOpen}
            setIsHarmonicSuggesterOpen={props.setIsHarmonicSuggesterOpen}
            setIsKeyBpmModalOpen={props.setIsKeyBpmModalOpen}
            setIsLoopEditorOpen={props.setIsLoopEditorOpen}
            setIsPracticeModeOpen={props.setIsPracticeModeOpen}
            setLoopPointA={props.setLoopPointA}
            setLoopPointB={props.setLoopPointB}
            showMessage={props.showMessage}
          />
        </div>
      </section>

      <PlayerPanel
        panelRef={panelRef}
        queueLookup={queueLookup}
        loc={props.loc}
        language={props.language}
        status={props.status}
        playerTab={props.playerTab}
        setPlayerTab={props.setPlayerTab}
        currentAlbum={props.currentAlbum}
        currentPlayingTrack={props.currentPlayingTrack}
        effectiveDisplayTitle={props.effectiveDisplayTitle}
        effectiveDisplayArtist={props.effectiveDisplayArtist}
        filePath={props.filePath}
        handleSeek={props.handleSeek}
        handleToggleStopAfterCurrent={props.handleToggleStopAfterCurrent}
        showDesktopLyrics={props.showDesktopLyrics}
        onToggleDesktopLyrics={props.onToggleDesktopLyrics}
        queue={props.queue}
        handleCycleLoopMode={props.handleCycleLoopMode}
        handleToggleShuffle={props.handleToggleShuffle}
        handleToggleInfinityQueue={props.handleToggleInfinityQueue}
        infinityQueue={props.infinityQueue}
        handlePickFiles={props.handlePickFiles}
        setIsSaveQueueModalOpen={props.setIsSaveQueueModalOpen}
        handleClearQueue={props.handleClearQueue}
        setActiveTab={props.setActiveTab}
        handlePlayQueueIndex={props.handlePlayQueueIndex}
        handleOpenCoverPicker={props.handleOpenCoverPicker}
        handleUploadCustomCoverDirect={props.handleUploadCustomCoverDirect}
        handleOpenContainingFolder={props.handleOpenContainingFolder}
        handleOpenAlbumInLibrary={props.handleOpenAlbumInLibrary}
        setStatsModalTrack={props.setStatsModalTrack}
        setTrackToAddToPlaylist={props.setTrackToAddToPlaylist}
        setShowPlaylistModal={props.setShowPlaylistModal}
        formatTime={props.formatTime}
        handleMoveQueueItem={props.handleMoveQueueItem}
        handleMoveQueueItems={props.handleMoveQueueItems}
        handleMoveShuffleItems={props.handleMoveShuffleItems}
        handleCleanupQueue={props.handleCleanupQueue}
        handleRemoveFromQueue={props.handleRemoveFromQueue}
        handleRemoveQueueItems={props.handleRemoveQueueItems}
      />
    </div>
  );
});
