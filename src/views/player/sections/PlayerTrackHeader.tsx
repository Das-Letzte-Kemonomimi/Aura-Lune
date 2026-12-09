import React from 'react';
import { Disc, ListMusic } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Badge, Spinner, StatusDot } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';

export type PlayerTrackHeaderProps = Pick<
  PlayerViewProps,
  | 'currentAlbum'
  | 'cleanLiveTitle'
  | 'nowPlayingPlaylist'
  | 'effectiveDisplayTitle'
  | 'effectiveDisplayArtist'
  | 'handleOpenAlbumInLibrary'
> & {
  status: PlaybackStatus;
  loc?: PlayerViewProps['loc'];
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

  return (
    <div className="min-w-0">
      <h3 className="truncate text-3xl leading-tight font-extrabold tracking-tight text-fg" title={effectiveDisplayTitle}>
        {effectiveDisplayTitle}
      </h3>
      <div className="mt-1 flex h-5 min-w-0 items-center gap-x-3">
        <span className="min-w-0 truncate text-md font-bold text-accent-pink" title={effectiveDisplayArtist}>
          {effectiveDisplayArtist}
        </span>
        {albumTitle && (
          currentAlbum ? (
            <button
              type="button"
              onClick={() => handleOpenAlbumInLibrary(currentAlbum)}
              className="group flex min-w-0 shrink-2 items-center gap-1.5 rounded-md text-left text-ui font-medium text-fg-secondary hover:text-fg"
              title={albumTitle}
            >
              <Disc size={13} className="shrink-0 text-fg-muted transition-colors group-hover:text-accent-cyan" />
              <span className="truncate group-hover:underline group-hover:underline-offset-2">{albumTitle}</span>
            </button>
          ) : (
            <span className="flex min-w-0 shrink-2 items-center gap-1.5 text-ui font-medium text-fg-secondary" title={albumTitle}>
              <Disc size={13} className="shrink-0 text-fg-muted" />
              <span className="truncate">{albumTitle}</span>
            </span>
          )
        )}
      </div>
      {status.is_loading && (
        <Badge tone="cyan" size="sm" className="mt-1.5 gap-1.5">
          <Spinner size="sm" tone="cyan" />
          {loc?.bottomDock.processingTrack ?? 'Loading track…'}
        </Badge>
      )}
      {cleanLiveTitle && (
        <Badge tone="pink" size="sm" className="mt-1.5 gap-1.5">
          <StatusDot tone="red" pulse className="size-1.5" />
          LIVE: {cleanLiveTitle}
        </Badge>
      )}
      {nowPlayingPlaylist && loc && (
        <Badge tone="purple" size="sm" className="mt-1.5 max-w-full gap-1.5" title={nowPlayingPlaylist.playlistName}>
          <ListMusic size={13} className="shrink-0" />
          <span className="truncate">{fmt(loc.playlists.playingFrom, nowPlayingPlaylist.playlistName)}</span>
        </Badge>
      )}
    </div>
  );
});
