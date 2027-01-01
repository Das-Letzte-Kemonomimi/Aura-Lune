import React from 'react';
import { Heart, ListPlus, ListX } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { IconButton } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';
import { PlayerAtmosphereMenu, type PlayerAtmosphereMenuProps } from './PlayerAtmosphereMenu';
import { PlayerMoreMenu, type PlayerMoreMenuProps } from './PlayerMoreMenu';
import { PlayerTransport, type PlayerTransportProps } from './PlayerTransport';
import { PlayerVolumeCluster, type PlayerVolumeClusterProps } from './PlayerVolumeCluster';

type PlayerFaceplateProps = PlayerAtmosphereMenuProps &
  PlayerMoreMenuProps &
  PlayerTransportProps &
  PlayerVolumeClusterProps &
  Pick<PlayerViewProps, 'handleToggleFavorite' | 'canAddNowPlayingToPlaylist' | 'handleAddNowPlayingToPlaylist'> & {
    /** The transport row; the view watches it to know when the bottom player bar has to take over. */
    transportRef: React.Ref<HTMLDivElement>;
  };

/** Brushed plate under the display: song actions and menus, the transport in the middle, the volume. */
export const PlayerFaceplate: React.FC<PlayerFaceplateProps> = React.memo((allProps) => {
  // Only the Atmosphere menu gets the countdown, which changes every second.
  const { transportRef, sleepTimerRemainingSec, sleepTimerTargetMode, ...props } = allProps;
  const { loc, currentPlayingTrack, nowPlayingPlaylist } = props;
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
            onClick={(e) => props.handleToggleFavorite(currentPlayingTrack.id, e)}
            className={favorite ? 'text-accent-pink hover:text-accent-pink' : 'text-fg-secondary'}
          >
            <Heart fill={favorite ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        {props.canAddNowPlayingToPlaylist && (
          <IconButton label={loc.library.addToPlaylist} onClick={props.handleAddNowPlayingToPlaylist} className="text-fg-secondary">
            <ListPlus />
          </IconButton>
        )}
        {nowPlayingPlaylist && (
          <IconButton
            label={loc.playlists.removeCurrent}
            title={fmt(loc.playlists.removeCurrentTitle, nowPlayingPlaylist.playlistName)}
            onClick={props.handleRemoveNowPlayingFromPlaylist}
            className="text-fg-secondary hover:text-accent-red"
          >
            <ListX />
          </IconButton>
        )}
        <PlayerAtmosphereMenu
          {...props}
          sleepTimerRemainingSec={sleepTimerRemainingSec}
          sleepTimerTargetMode={sleepTimerTargetMode}
        />
        <PlayerMoreMenu {...props} />
      </div>
      <PlayerTransport {...props} />
      <PlayerVolumeCluster {...props} />
    </div>
  );
});
