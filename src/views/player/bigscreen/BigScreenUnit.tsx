import React, { useRef } from 'react';
import { WaveformStyleSwitch } from '../../../components/player/WaveformStyleSwitch';
import { IconButton } from '../../../components/ui';
import { Bookmark, Heart } from '../../../components/ui/icons';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { formatTime, formatTimeMs } from '../../../utils/timeFormat';
import { PlayerCounter } from '../sections/PlayerCounter';
import { PlayerLamps } from '../sections/PlayerLamps';
import { PlayerProgressSection } from '../sections/PlayerProgressSection';
import { PlayerTrackHeader } from '../sections/PlayerTrackHeader';
import { PlayerTransport } from '../sections/PlayerTransport';
import { PlayerVolumeCluster } from '../sections/PlayerVolumeCluster';
import { DISPLAY_FOOTER_STEPS } from '../sections/playerDisplayModel';
import { BigScreenChord } from './BigScreenChord';
import type { BigScreenViewProps } from './bigScreenTypes';

type FaceplateProps = Pick<
  BigScreenViewProps,
  | 'status'
  | 'currentPlayingTrack'
  | 'isRadioStream'
  | 'queue'
  | 'currentBookmark'
  | 'volumeUnit'
  | 'onPrev'
  | 'onPlayPause'
  | 'onNext'
  | 'onVolumeChange'
  | 'onToggleMute'
  | 'formatVolumeValue'
  | 'onToggleVolumeUnit'
  | 'onToggleShuffle'
  | 'onCycleLoopMode'
  | 'onSaveBookmark'
  | 'onToggleFavorite'
> & {
  t: Translations;
  showHud: boolean;
};

/** Brushed plate under the display. It keeps its place while faded, so nothing on the screen moves. */
const BigScreenFaceplate: React.FC<FaceplateProps> = React.memo(({
  status,
  currentPlayingTrack,
  isRadioStream = false,
  queue,
  currentBookmark = null,
  volumeUnit = 'percent',
  onPrev,
  onPlayPause,
  onNext,
  onVolumeChange,
  onToggleMute,
  formatVolumeValue,
  onToggleVolumeUnit,
  onToggleShuffle,
  onCycleLoopMode,
  onSaveBookmark,
  onToggleFavorite,
  t,
  showHud,
}) => {
  const favorite = Boolean(currentPlayingTrack?.is_favorite);
  const bookmarked = currentBookmark !== null;

  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(max-content,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-xl border border-black bg-metal px-2.5 py-1.5 inset-shadow-plate transition-opacity duration-300',
        !showHud && 'pointer-events-none opacity-0',
      )}
    >
      <div className="flex items-center">
        {onToggleFavorite && (
          <IconButton
            label={favorite ? t.player.favoriteRemove : t.player.favoriteAdd}
            aria-pressed={favorite}
            onClick={onToggleFavorite}
            className={favorite ? 'text-accent-pink hover:text-accent-pink' : 'text-fg-secondary'}
          >
            <Heart fill={favorite ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        {onSaveBookmark && !isRadioStream && (
          <IconButton
            label={t.player.bookmark}
            title={t.player.bookmarkDesc}
            onClick={onSaveBookmark}
            className={bookmarked ? 'text-lit-amber' : 'text-fg-secondary'}
          >
            <Bookmark fill={bookmarked ? 'currentColor' : 'none'} />
          </IconButton>
        )}
      </div>
      <PlayerTransport
        loc={t}
        status={status}
        queue={queue}
        handleToggleShuffle={onToggleShuffle}
        handlePrevious={onPrev}
        handlePlayPause={onPlayPause}
        handleNext={onNext}
        handleCycleLoopMode={onCycleLoopMode}
      />
      <PlayerVolumeCluster
        loc={t}
        volumeUnit={volumeUnit}
        handleToggleMute={onToggleMute}
        handleVolumeChange={onVolumeChange}
        handleToggleVolumeUnit={onToggleVolumeUnit}
        formatVolumeValue={formatVolumeValue}
        volumeFallback={status.volume}
      />
    </div>
  );
});

BigScreenFaceplate.displayName = 'BigScreenFaceplate';

export type BigScreenUnitProps = Omit<FaceplateProps, 't' | 'showHud'> &
  Pick<
    BigScreenViewProps,
    | 'title'
    | 'artist'
    | 'currentAlbum'
    | 'currentTrackArtists'
    | 'cleanLiveTitle'
    | 'nowPlayingPlaylist'
    | 'handleOpenAlbumInLibrary'
    | 'handleOpenArtistInLibrary'
    | 'activeTrackKeyBpm'
    | 'dspCombination'
    | 'currentLang'
    | 'waveformPeaks'
    | 'waveformBands'
    | 'waveformZoom'
    | 'isWaveformLoading'
    | 'loopPointA'
    | 'loopPointB'
    | 'trackBookmarks'
    | 'onSeek'
    | 'onSeekPreview'
    | 'onSeekCommit'
    | 'onSeekCancel'
    | 'setIsAudioPathModalOpen'
    | 'setIsLoopEditorOpen'
    | 'handleToggleStopAfterCurrent'
    | 'handleCancelSleepTimer'
    | 'showMessage'
    | 'sleepTimerRemainingSec'
    | 'sleepTimerTargetMode'
  > & {
    t: Translations;
    /** Fades the faceplate; the display above it stays lit. */
    showHud: boolean;
    onInteractingChange: (interacting: boolean) => void;
    /** Pointer and focus handlers that keep the controls from fading. */
    chromeHandlers: React.HTMLAttributes<HTMLDivElement>;
  };

const NO_BOOKMARKS: NonNullable<BigScreenViewProps['trackBookmarks']> = [];

/** The hi-fi unit along the bottom, built from the parts of the Now Playing stage: display glass over the faceplate. */
export const BigScreenUnit: React.FC<BigScreenUnitProps> = React.memo(({
  title,
  artist,
  currentAlbum,
  currentTrackArtists,
  cleanLiveTitle = null,
  nowPlayingPlaylist = null,
  handleOpenAlbumInLibrary,
  handleOpenArtistInLibrary,
  activeTrackKeyBpm,
  dspCombination,
  currentLang = 'en',
  waveformPeaks = null,
  waveformBands = null,
  waveformZoom,
  isWaveformLoading = false,
  loopPointA = null,
  loopPointB = null,
  trackBookmarks = NO_BOOKMARKS,
  onSeek,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
  setIsAudioPathModalOpen,
  setIsLoopEditorOpen,
  handleToggleStopAfterCurrent,
  handleCancelSleepTimer,
  showMessage,
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
  t,
  showHud,
  onInteractingChange,
  chromeHandlers,
  ...faceplate
}) => {
  const { status, currentPlayingTrack, isRadioStream = false, currentBookmark = null } = faceplate;
  const isLowWindow = useMediaQuery('(height < 40rem)');
  const footRef = useRef<HTMLDivElement>(null);
  useTrimToFit(footRef, footRef, DISPLAY_FOOTER_STEPS);

  return (
    <div
      {...chromeHandlers}
      onPointerDownCapture={() => onInteractingChange(true)}
      onPointerUpCapture={() => onInteractingChange(false)}
      onPointerCancelCapture={() => onInteractingChange(false)}
      className="relative z-10 flex min-w-0 flex-col gap-2"
    >
      <section
        aria-label={t.nav.nowPlaying}
        className="flex min-w-0 flex-col gap-2 rounded-xl border border-black bg-glass px-4 pt-3 pb-2.5 inset-shadow-well short:gap-1 short:pt-2 short:pb-1.5"
      >
        <div className="flex items-start gap-4">
          <PlayerTrackHeader
            size="lg"
            loc={t}
            status={status}
            currentAlbum={currentAlbum}
            currentTrackArtists={currentTrackArtists}
            cleanLiveTitle={cleanLiveTitle}
            nowPlayingPlaylist={nowPlayingPlaylist}
            effectiveDisplayTitle={title}
            effectiveDisplayArtist={artist}
            handleOpenAlbumInLibrary={handleOpenAlbumInLibrary}
            handleOpenArtistInLibrary={handleOpenArtistInLibrary}
          />
          <PlayerCounter loc={t} formatTime={formatTime} fallbackPositionMs={status.position_ms} durationMs={status.duration_ms} />
        </div>
        <PlayerProgressSection
          loc={t}
          language={currentLang}
          status={status}
          height={isLowWindow ? 48 : 64}
          formatTimeMs={formatTimeMs}
          loopPointA={loopPointA}
          loopPointB={loopPointB}
          setIsLoopEditorOpen={setIsLoopEditorOpen}
          showMessage={showMessage}
          trackWaveformPeaks={waveformPeaks}
          trackWaveformBands={waveformBands}
          trackWaveformZoom={waveformZoom}
          isWaveformLoading={isWaveformLoading}
          handleSeek={onSeek}
          handleSeekPreview={onSeekPreview}
          handleSeekCommit={onSeekCommit}
          handleSeekCancel={onSeekCancel}
          currentBookmark={currentBookmark}
          currentTrackBookmarks={trackBookmarks}
        />
        <div ref={footRef} className="group/foot flex min-w-0 items-center gap-3">
          <PlayerLamps
            loc={t}
            status={status}
            currentPlayingTrack={currentPlayingTrack}
            activeTrackKeyBpm={activeTrackKeyBpm}
            dspCombination={dspCombination}
            loopPointA={loopPointA}
            loopPointB={loopPointB}
            formatTimeMs={formatTimeMs}
            setIsAudioPathModalOpen={setIsAudioPathModalOpen}
            setIsLoopEditorOpen={setIsLoopEditorOpen}
            handleToggleStopAfterCurrent={handleToggleStopAfterCurrent}
            handleCancelSleepTimer={handleCancelSleepTimer}
            sleepTimerRemainingSec={sleepTimerRemainingSec}
            sleepTimerTargetMode={sleepTimerTargetMode}
          />
          <BigScreenChord trackId={isRadioStream ? null : status.current_track?.track_id ?? null} title={t.player.currentChord} />
          <WaveformStyleSwitch
            loc={t}
            unselectedNameClassName="group-data-[trim~=styles]/foot:hidden"
            className={cn('ml-auto transition-opacity duration-300', !showHud && 'pointer-events-none opacity-0')}
          />
        </div>
      </section>
      <BigScreenFaceplate {...faceplate} t={t} showHud={showHud} />
    </div>
  );
});

BigScreenUnit.displayName = 'BigScreenUnit';
