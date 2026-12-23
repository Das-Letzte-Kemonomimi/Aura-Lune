import React from 'react';
import { Heart, ListPlus, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { useLiveVolume } from '../../../state/livePlayback';
import { cn } from '../../../utils/cn';
import { Button, Chip, IconButton } from '../../../components/ui';
import { VolumeIcon, VolumeSlider } from '../../../components/player/VolumeSlider';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';
import { PlayerAtmosphereMenu, type PlayerAtmosphereMenuProps } from './PlayerAtmosphereMenu';
import { PlayerMoreMenu, type PlayerMoreMenuProps } from './PlayerMoreMenu';

type PlayerTransportProps = Pick<
  PlayerViewProps,
  'loc' | 'queue' | 'handleToggleShuffle' | 'handlePrevious' | 'handlePlayPause' | 'handleNext' | 'handleCycleLoopMode'
> & {
  status: PlaybackStatus;
};

type PlayerVolumeClusterProps = Pick<
  PlayerViewProps,
  'loc' | 'volumeUnit' | 'handleToggleMute' | 'handleVolumeChange' | 'handleToggleVolumeUnit' | 'formatVolumeValue'
> & {
  volumeFallback: number;
};

export type PlayerFaceplateProps = PlayerAtmosphereMenuProps &
  PlayerMoreMenuProps &
  PlayerTransportProps &
  Omit<PlayerVolumeClusterProps, 'volumeFallback'> &
  Pick<PlayerViewProps, 'handleToggleFavorite' | 'canAddNowPlayingToPlaylist' | 'handleAddNowPlayingToPlaylist'> & {
    /** The transport row; the view watches it to know when the bottom player bar has to take over. */
    transportRef?: React.Ref<HTMLDivElement>;
  };

/** Leaf volume cluster reading live volume from `livePlayback`, so dragging and fades do not re-render the faceplate. */
const PlayerVolumeCluster: React.FC<PlayerVolumeClusterProps> = React.memo(({
  volumeFallback,
  volumeUnit,
  loc,
  handleToggleMute,
  handleVolumeChange,
  handleToggleVolumeUnit,
  formatVolumeValue,
}) => {
  const volume = useLiveVolume(volumeFallback);
  return (
    <div className="flex min-w-0 items-center justify-end gap-1.5">
      <IconButton
        size="sm"
        label={volume === 0 ? loc.player.unmute : loc.player.mute}
        onClick={handleToggleMute}
        className="text-fg-secondary"
      >
        <VolumeIcon gain={volume} />
      </IconButton>
      <VolumeSlider
        ariaLabel={loc.player.volume}
        gain={volume}
        onGainChange={handleVolumeChange}
        className="w-34 min-w-14 shrink group-data-[size=narrow]/stage:w-22"
        title={`${loc.player.volume}: ${formatVolumeValue(volume, 'db')} (${formatVolumeValue(volume, 'percent')})`}
      />
      <Button
        size="sm"
        variant="ghost"
        onClick={handleToggleVolumeUnit}
        title={loc.player.volumeToggleUnitTooltip}
        className={cn(
          'shrink-0 rounded-md px-1 py-0.5 font-mono text-fg-secondary tabular-nums group-data-[size=narrow]/stage:hidden',
          volumeUnit === 'db' ? 'w-18' : 'w-11',
        )}
      >
        {formatVolumeValue(volume)}
      </Button>
    </div>
  );
});

const PlayerTransport: React.FC<PlayerTransportProps> = React.memo(({
  handleCycleLoopMode,
  handleNext,
  handlePlayPause,
  handlePrevious,
  handleToggleShuffle,
  loc,
  queue,
  status,
}) => {
  const titled = useShortcutTitle(loc);
  const playing = status.state === 'Playing';
  const loopLabel =
    queue.loop_mode === 'Track' ? loc.player.loopTrack : queue.loop_mode === 'Queue' ? loc.player.loopQueue : loc.player.loopOff;
  const toggleClass = 'size-9 rounded-full border-transparent bg-transparent p-0';

  return (
    <div className="flex items-center gap-1.5 group-data-[size=narrow]/stage:gap-0">
      <Chip
        pressed={queue.shuffle}
        onClick={handleToggleShuffle}
        aria-label={loc.shortcuts.shuffle}
        title={titled('shuffle', loc.shortcuts.shuffle)}
        className={toggleClass}
      >
        <Shuffle className="size-4.5" />
      </Chip>
      <IconButton size="lg" label={loc.player.previous} onClick={handlePrevious} className="rounded-full text-fg">
        <SkipBack />
      </IconButton>
      <IconButton
        size="xl"
        variant="primary"
        onClick={handlePlayPause}
        label={playing ? loc.player.pause : loc.player.play}
        className="mx-1 short:size-12"
      >
        {playing ? <Pause /> : <Play />}
      </IconButton>
      <IconButton size="lg" label={loc.player.next} onClick={handleNext} className="rounded-full text-fg">
        <SkipForward />
      </IconButton>
      <Chip
        pressed={queue.loop_mode !== 'None'}
        onClick={handleCycleLoopMode}
        aria-label={loopLabel}
        title={loopLabel}
        className={toggleClass}
      >
        {queue.loop_mode === 'Track' ? <Repeat1 className="size-4.5" /> : <Repeat className="size-4.5" />}
      </Chip>
    </div>
  );
});

/** Brushed plate under the display: song actions and menus, the transport in the middle, the volume. */
export const PlayerFaceplate: React.FC<PlayerFaceplateProps> = React.memo(({ transportRef, sleepTimerRemainingSec, sleepTimerTargetMode, ...props }) => {
  const { loc, status, currentPlayingTrack, handleToggleFavorite, canAddNowPlayingToPlaylist, handleAddNowPlayingToPlaylist } = props;
  const favorite = Boolean(currentPlayingTrack?.is_favorite);

  return (
    <div
      ref={transportRef}
      className="grid grid-cols-[minmax(max-content,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-xl border border-black bg-metal px-2.5 py-1.5 inset-shadow-plate"
    >
      <div className="flex items-center">
        {currentPlayingTrack && (
          <IconButton
            label={favorite ? loc.player.favoriteRemove : loc.player.favoriteAdd}
            aria-pressed={favorite}
            onClick={(e) => handleToggleFavorite(currentPlayingTrack.id, e)}
            className={favorite ? 'text-accent-pink hover:text-accent-pink' : 'text-fg-secondary'}
          >
            <Heart fill={favorite ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        {canAddNowPlayingToPlaylist && (
          <IconButton label={loc.library.addToPlaylist} onClick={handleAddNowPlayingToPlaylist} className="text-fg-secondary">
            <ListPlus />
          </IconButton>
        )}
        {/* The countdown ticks once a second, so only this menu gets it. */}
        <PlayerAtmosphereMenu
          loc={props.loc}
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
        />
        <PlayerMoreMenu
          loc={props.loc}
          status={props.status}
          isQuickLoadOpen={props.isQuickLoadOpen}
          setIsQuickLoadOpen={props.setIsQuickLoadOpen}
          filePath={props.filePath}
          setFilePath={props.setFilePath}
          handleLoadFile={props.handleLoadFile}
          currentPlayingTrack={props.currentPlayingTrack}
          currentAlbum={props.currentAlbum}
          albums={props.albums}
          setStatsModalTrack={props.setStatsModalTrack}
          handleOpenContainingFolder={props.handleOpenContainingFolder}
          handleOpenCoverPicker={props.handleOpenCoverPicker}
          handleUploadCustomCoverDirect={props.handleUploadCustomCoverDirect}
          nowPlayingPlaylist={props.nowPlayingPlaylist}
          handleRemoveNowPlayingFromPlaylist={props.handleRemoveNowPlayingFromPlaylist}
          setIsBigScreen={props.setIsBigScreen}
          toggleMiniPlayer={props.toggleMiniPlayer}
        />
      </div>
      <PlayerTransport
        loc={props.loc}
        status={props.status}
        queue={props.queue}
        handleToggleShuffle={props.handleToggleShuffle}
        handlePrevious={props.handlePrevious}
        handlePlayPause={props.handlePlayPause}
        handleNext={props.handleNext}
        handleCycleLoopMode={props.handleCycleLoopMode}
      />
      <PlayerVolumeCluster
        loc={props.loc}
        volumeUnit={props.volumeUnit}
        handleToggleMute={props.handleToggleMute}
        handleVolumeChange={props.handleVolumeChange}
        handleToggleVolumeUnit={props.handleToggleVolumeUnit}
        formatVolumeValue={props.formatVolumeValue}
        volumeFallback={status.volume}
      />
    </div>
  );
});

PlayerFaceplate.displayName = 'PlayerFaceplate';
