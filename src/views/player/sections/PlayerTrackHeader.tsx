import React from 'react';
import { ListMusic } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Badge, Spinner, StatusDot } from '../../../components/ui';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';

/** The album name: a click opens the album, a drag selects the text. A real button would not let WebKit select it. */
const AlbumLink: React.FC<{ title: string; className: string; onOpen: () => void }> = ({ title, className, onOpen }) => (
  <span
    role="link"
    tabIndex={0}
    onClick={(e) => {
      // Releasing the mouse after selecting is a click too.
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(e.currentTarget)) return;
      onOpen();
    }}
    onKeyDown={(e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      onOpen();
    }}
    className={cn(
      className,
      'cursor-pointer rounded-sm hover:text-fg hover:underline hover:underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-purple',
    )}
    title={title}
  >
    {title}
  </span>
);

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
  /** `lg` for the full player, which is read from further away. */
  size?: 'md' | 'lg';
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
  size = 'md',
}) => {
  const albumTitle = currentAlbum?.title || status.current_track?.album || '';
  const albumClass = 'min-w-0 shrink-2 truncate select-text text-ui font-medium text-fg-secondary';

  return (
    <div className="min-w-0 flex-1">
      <h2 className={cn('truncate select-text leading-tight font-extrabold tracking-tight text-fg', size === 'lg' ? 'text-3xl short:text-2xl' : 'text-2xl')} title={effectiveDisplayTitle}>
        {effectiveDisplayTitle}
      </h2>
      <div className="mt-0.5 flex min-h-5 min-w-0 items-center gap-x-2.5">
        <span className="min-w-0 truncate text-md font-semibold text-lit-pink select-text" title={effectiveDisplayArtist}>
          {effectiveDisplayArtist}
        </span>
        {albumTitle && (
          currentAlbum ? (
            <AlbumLink title={albumTitle} className={albumClass} onOpen={() => handleOpenAlbumInLibrary(currentAlbum)} />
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
          <span className="truncate">LIVE: <span className="select-text">{cleanLiveTitle}</span></span>
        </Badge>
      )}
    </div>
  );
});
