import React from 'react';
import { Disc, ListMusic, User, Users } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Badge, Spinner, StatusDot } from '../../../components/ui';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { buildArtistSegments, primaryArtistName } from './artistLinks';

/** A metadata link: a click opens it in the library, a drag selects the text. A real button would not let WebKit select it. */
const SelectableLink: React.FC<{
  children: React.ReactNode;
  title: string;
  className?: string;
  onOpen: () => void;
}> = ({ children, title, className, onOpen }) => (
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
      'cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-accent-purple',
    )}
    title={title}
  >
    {children}
  </span>
);

const NO_TRACK_ARTISTS = [] as const;

export type PlayerTrackHeaderProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'currentAlbum'
  | 'currentTrackArtists'
  | 'cleanLiveTitle'
  | 'nowPlayingPlaylist'
  | 'effectiveDisplayTitle'
  | 'effectiveDisplayArtist'
  | 'handleOpenAlbumInLibrary'
  | 'handleOpenArtistInLibrary'
> & {
  status: PlaybackStatus;
  /** `lg` for the full player, which is read from further away. */
  size?: 'md' | 'lg';
};

// Memo: only track metadata matters here, not playback position or actions.
export const PlayerTrackHeader: React.FC<PlayerTrackHeaderProps> = React.memo(({
  cleanLiveTitle,
  currentAlbum,
  currentTrackArtists = NO_TRACK_ARTISTS,
  effectiveDisplayArtist,
  effectiveDisplayTitle,
  handleOpenAlbumInLibrary,
  handleOpenArtistInLibrary,
  loc,
  nowPlayingPlaylist,
  status,
  size = 'md',
}) => {
  const albumTitle = currentAlbum?.title || status.current_track?.album || '';
  const albumClass = 'min-w-0 truncate select-text text-ui font-medium text-fg-secondary';
  const artistSegments = handleOpenArtistInLibrary
    ? buildArtistSegments(effectiveDisplayArtist, currentTrackArtists)
    : [];
  const hasLinkedArtistSegments = artistSegments.some((segment) => segment.artistName !== null);
  const fallbackArtistName = primaryArtistName(currentTrackArtists) ?? effectiveDisplayArtist;
  const ArtistIcon = currentTrackArtists.length > 1 ? Users : User;

  return (
    <div className="min-w-0 flex-1">
      <h2 className={cn('truncate select-text leading-tight font-extrabold tracking-tight text-fg', size === 'lg' ? 'text-3xl short:text-2xl' : 'text-2xl')} title={effectiveDisplayTitle}>
        {effectiveDisplayTitle}
      </h2>
      <div className="mt-0.5 flex min-h-5 min-w-0 items-center gap-x-2.5">
        {effectiveDisplayArtist && (
          <span className="flex min-w-0 items-center gap-1.5">
            <ArtistIcon size={13} aria-hidden="true" className="shrink-0 text-lit-pink/80" />
            <span className="min-w-0 truncate text-md font-semibold text-lit-pink select-text" title={handleOpenArtistInLibrary ? undefined : effectiveDisplayArtist}>
              {handleOpenArtistInLibrary ? (
                hasLinkedArtistSegments ? (
                  artistSegments.map((segment, idx) =>
                    segment.artistName ? (
                      <SelectableLink
                        key={`${segment.artistName}-${idx}`}
                        title={`${loc.bottomDock.goToArtist}: ${segment.artistName}`}
                        className="hover:underline hover:underline-offset-2"
                        onOpen={() => handleOpenArtistInLibrary(segment.artistName)}
                      >
                        {segment.text}
                      </SelectableLink>
                    ) : (
                      <React.Fragment key={idx}>{segment.text}</React.Fragment>
                    ),
                  )
                ) : (
                  <SelectableLink
                    title={`${loc.bottomDock.goToArtist}: ${fallbackArtistName}`}
                    className="hover:underline hover:underline-offset-2"
                    onOpen={() => handleOpenArtistInLibrary(fallbackArtistName)}
                  >
                    {effectiveDisplayArtist}
                  </SelectableLink>
                )
              ) : (
                effectiveDisplayArtist
              )}
            </span>
          </span>
        )}
        {albumTitle && (
          <span className={cn('flex min-w-0 shrink-2 items-center gap-1.5', currentAlbum && 'group')}>
            <Disc
              size={13}
              aria-hidden="true"
              className={cn('shrink-0 text-fg-muted', currentAlbum && 'transition-colors group-hover:text-accent-cyan')}
            />
            {currentAlbum ? (
              <SelectableLink
                title={`${loc.bottomDock.goToAlbum}: ${albumTitle}`}
                className={cn(albumClass, 'group-hover:text-fg group-hover:underline group-hover:underline-offset-2')}
                onOpen={() => handleOpenAlbumInLibrary(currentAlbum)}
              >
                {albumTitle}
              </SelectableLink>
            ) : (
              <span className={albumClass} title={albumTitle}>{albumTitle}</span>
            )}
          </span>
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
