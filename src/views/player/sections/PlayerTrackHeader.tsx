import React from 'react';
import { ListMusic } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Badge, Spinner, StatusDot } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';

export type PlayerTrackHeaderProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'currentAlbum'
  | 'cleanLiveTitle'
  | 'nowPlayingPlaylist'
  | 'effectiveDisplayTitle'
  | 'effectiveDisplayArtist'
  | 'handleOpenAlbumInLibrary'
> & {
  status: PlaybackStatus;
};

// Memo: only track metadata matters here, not playback position or actions.
export const PlayerTrackHeader: React.FC<PlayerTrackHeaderProps> = React.memo(({
  cleanLiveTitle,
  currentAlbum,
  effectiveDisplayArtist,
  effectiveDisplayTitle,
  handleOpenAlbumInLibrary,
  loc,
  nowPlayingPlaylist,
  status,
}) => {
  const albumTitle = currentAlbum?.title || status.current_track?.album || '';
  const albumClass = 'min-w-0 shrink-2 truncate text-ui font-medium text-fg-secondary';

  return (
    <div className="min-w-0 flex-1">
      <h2 className="truncate text-2xl leading-tight font-extrabold tracking-tight text-fg" title={effectiveDisplayTitle}>
        {effectiveDisplayTitle}
      </h2>
      <div className="mt-0.5 flex min-h-5 min-w-0 items-center gap-x-2.5">
        <span className="min-w-0 truncate text-md font-semibold text-lit-pink" title={effectiveDisplayArtist}>
          {effectiveDisplayArtist}
        </span>
        {albumTitle && (
          currentAlbum ? (
            <button
              type="button"
              data-stationary
              onClick={() => handleOpenAlbumInLibrary(currentAlbum)}
              className={`${albumClass} rounded-sm text-left hover:text-fg hover:underline hover:underline-offset-2`}
              title={albumTitle}
            >
              {albumTitle}
            </button>
          ) : (
            <span className={albumClass} title={albumTitle}>{albumTitle}</span>
          )
        )}
        {nowPlayingPlaylist && (
          <Badge
            tone="purple"
            size="sm"
            className="min-w-0 shrink-3 gap-1.5"
            title={fmt(loc.playlists.playingFrom, nowPlayingPlaylist.playlistName)}
          >
            <ListMusic size={13} className="shrink-0" />
            <span className="truncate">{fmt(loc.playlists.playingFrom, nowPlayingPlaylist.playlistName)}</span>
          </Badge>
        )}
      </div>
      {status.is_loading && (
        <Badge tone="cyan" size="sm" className="mt-1.5 gap-1.5">
          <Spinner size="sm" />
          {loc.bottomDock.processingTrack}
        </Badge>
      )}
      {cleanLiveTitle && (
        <Badge tone="pink" size="sm" className="mt-1.5 max-w-full gap-1.5" title={cleanLiveTitle}>
          <StatusDot tone="red" pulse className="size-1.5" />
          <span className="truncate">LIVE: {cleanLiveTitle}</span>
        </Badge>
      )}
    </div>
  );
});
