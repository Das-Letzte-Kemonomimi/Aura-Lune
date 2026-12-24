import React from 'react';
import { Heart, ListPlus, ListX } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { IconButton } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';
import { PlayerAtmosphereMenu, type PlayerAtmosphereMenuProps } from './PlayerAtmosphereMenu';
import { PlayerMoreMenu, type PlayerMoreMenuProps } from './PlayerMoreMenu';
import { PlayerTransport, type PlayerTransportProps } from './PlayerTransport';
import { PlayerVolumeCluster, type PlayerVolumeClusterProps } from './PlayerVolumeCluster';

export type PlayerFaceplateProps = PlayerAtmosphereMenuProps &
  PlayerMoreMenuProps &
  PlayerTransportProps &
  Omit<PlayerVolumeClusterProps, 'volumeFallback'> &
  Pick<PlayerViewProps, 'handleToggleFavorite' | 'canAddNowPlayingToPlaylist' | 'handleAddNowPlayingToPlaylist'> & {
    /** The transport row; the view watches it to know when the bottom player bar has to take over. */
    transportRef?: React.Ref<HTMLDivElement>;
  };

/** Brushed plate under the display: song actions and menus, the transport in the middle, the volume. */
export const PlayerFaceplate: React.FC<PlayerFaceplateProps> = React.memo(({ transportRef, sleepTimerRemainingSec, sleepTimerTargetMode, ...props }) => {
  const {
    loc,
    status,
    currentPlayingTrack,
    handleToggleFavorite,
    canAddNowPlayingToPlaylist,
    handleAddNowPlayingToPlaylist,
    nowPlayingPlaylist,
    handleRemoveNowPlayingFromPlaylist,
  } = props;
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
        {nowPlayingPlaylist && (
          <IconButton
            label={loc.playlists.removeCurrent}
            title={fmt(loc.playlists.removeCurrentTitle, nowPlayingPlaylist.playlistName)}
            onClick={handleRemoveNowPlayingFromPlaylist}
            className="text-fg-secondary hover:text-accent-red"
          >
            <ListX />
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
