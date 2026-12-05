import React from 'react';
import { FolderOpen, Heart } from '../../ui/icons';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { cn } from '../../../utils/cn';
import { Badge, IconButton } from '../../ui';

export type DockTrackTextProps = Pick<
  BottomPlaybackDockProps,
  | 'loc'
  | 'status'
  | 'currentPlayingTrack'
  | 'effectiveDisplayTitle'
  | 'effectiveDisplayArtist'
  | 'filePath'
  | 'onOpenContainingFolder'
  | 'onToggleFavorite'
  | 'onOpenAlbum'
  | 'onOpenArtist'
>;

const LINK = 'block max-w-full min-w-0 truncate rounded-md border-0 bg-transparent p-0 text-left hover:underline';

/** One line of track text: a link when there is somewhere to go, plain text otherwise. */
const TrackLine: React.FC<{ text: string; hint: string; onOpen?: () => void; className: string }> = ({
  text,
  hint,
  onOpen,
  className,
}) =>
  onOpen ? (
    <button type="button" onClick={onOpen} className={cn(LINK, className)} title={`${hint}: ${text}`}>
      {text}
    </button>
  ) : (
    <p className={cn('truncate', className)} title={text}>
      {text}
    </p>
  );

/**
 * Title with the favourite heart, and the artist.
 * `layout`: `stacked` puts the format badge and folder button on a third line, `centered`
 * centres both lines and keeps them beside the heart, `compact` leaves them out.
 */
export const DockTrackText: React.FC<DockTrackTextProps & { layout: 'stacked' | 'centered' | 'compact' }> = ({
  layout,
  loc,
  status,
  currentPlayingTrack,
  effectiveDisplayTitle,
  effectiveDisplayArtist,
  filePath,
  onOpenContainingFolder,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const centered = layout === 'centered';
  const path = currentPlayingTrack?.path || filePath || status.current_track?.uri || '';
  const isFavorite = Boolean(currentPlayingTrack?.is_favorite);

  const extras = layout !== 'compact' && (
    <>
      {currentPlayingTrack?.format && (
        <Badge tone="cyan" size="xs" mono>
          {currentPlayingTrack.format}
        </Badge>
      )}
      {path && (
        <IconButton size="xs" label={loc.queue.openContainingFolder} onClick={(e) => onOpenContainingFolder(path, e)}>
          <FolderOpen size={14} />
        </IconButton>
      )}
    </>
  );

  return (
    <div className={cn('min-w-0', centered ? 'flex w-full flex-col items-center' : 'flex-1')}>
      <div className={cn('flex max-w-full min-w-0 items-center gap-1.5', centered && 'justify-center')}>
        <TrackLine
          text={effectiveDisplayTitle}
          hint={loc.bottomDock.goToAlbum}
          onOpen={onOpenAlbum}
          className="text-sm leading-snug font-extrabold tracking-tight text-fg xl:text-base"
        />
        {onToggleFavorite && currentPlayingTrack && (
          <IconButton
            size="xs"
            label={isFavorite ? loc.bottomDock.removeFavorite : loc.bottomDock.addFavorite}
            aria-pressed={isFavorite}
            onClick={() => onToggleFavorite(currentPlayingTrack.id)}
            className={cn('shrink-0', isFavorite && 'text-accent-pink')}
          >
            <Heart size={14} fill={isFavorite ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        {centered && <span className="flex shrink-0 items-center gap-1.5 max-md:hidden">{extras}</span>}
      </div>
      <TrackLine
        text={effectiveDisplayArtist}
        hint={loc.bottomDock.goToArtist}
        onOpen={onOpenArtist}
        className={cn('text-xs font-semibold text-accent-pink xl:text-ui', centered ? 'text-center' : 'mt-0.5')}
      />
      {layout === 'stacked' && <div className="mt-1 flex items-center gap-1.5 max-md:hidden">{extras}</div>}
    </div>
  );
};
