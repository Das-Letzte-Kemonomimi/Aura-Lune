import React from 'react';
import { Disc } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Badge, StatusDot } from '../../../components/ui';

export type PlayerTrackHeaderProps = Pick<
  PlayerViewProps,
  'currentAlbum' | 'cleanLiveTitle' | 'effectiveDisplayTitle' | 'effectiveDisplayArtist' | 'handleOpenAlbumInLibrary'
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
  status,
}) => {
  const albumTitle = currentAlbum?.title || status.current_track?.album || '';

  return (
    <div className="min-w-0">
      <h3 className="truncate text-3xl leading-tight font-extrabold tracking-tight text-fg" title={effectiveDisplayTitle}>
        {effectiveDisplayTitle}
      </h3>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="truncate text-md font-bold text-accent-pink" title={effectiveDisplayArtist}>
          {effectiveDisplayArtist}
        </span>
        {albumTitle && (
          currentAlbum ? (
            <button
              type="button"
              onClick={() => handleOpenAlbumInLibrary(currentAlbum)}
              className="group flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md text-left text-ui font-medium text-fg-secondary transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-pink/60"
              title={albumTitle}
            >
              <Disc size={13} className="shrink-0 text-fg-muted transition-colors group-hover:text-accent-cyan" />
              <span className="truncate group-hover:underline group-hover:underline-offset-2">{albumTitle}</span>
            </button>
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 text-ui font-medium text-fg-secondary" title={albumTitle}>
              <Disc size={13} className="shrink-0 text-fg-muted" />
              <span className="truncate">{albumTitle}</span>
            </span>
          )
        )}
      </div>
      {cleanLiveTitle && (
        <Badge tone="pink" size="sm" className="mt-1.5 gap-1.5">
          <StatusDot tone="red" pulse className="size-1.5" />
          LIVE: {cleanLiveTitle}
        </Badge>
      )}
    </div>
  );
});
