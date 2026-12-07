import React from 'react';
import { Heart } from '../../ui/icons';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { cn } from '../../../utils/cn';
import { IconButton, Spinner } from '../../ui';
import { DEFAULT_PLAYBACK_STATUS, type PlaybackStatus } from '../../../types/player';
import { useLiveStatus } from '../../../state/livePlayback';

export type DockTrackTextProps = Pick<
  BottomPlaybackDockProps,
  | 'loc'
  | 'currentPlayingTrack'
  | 'effectiveDisplayTitle'
  | 'effectiveDisplayArtist'
  | 'onToggleFavorite'
  | 'onOpenAlbum'
  | 'onOpenArtist'
> & {
  status?: PlaybackStatus;
};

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

/** Title with the favourite heart, and the artist; `centered` centres both lines. */
export const DockTrackText: React.FC<DockTrackTextProps & { centered?: boolean }> = ({
  centered,
  loc,
  status: statusProp,
  currentPlayingTrack,
  effectiveDisplayTitle,
  effectiveDisplayArtist,
  onToggleFavorite,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const liveStatus = useLiveStatus(statusProp ?? DEFAULT_PLAYBACK_STATUS);
  const isTrackLoading = Boolean(statusProp && liveStatus.is_loading);
  const isFavorite = Boolean(currentPlayingTrack?.is_favorite);

  return (
    <div className={cn('min-w-0', centered ? 'flex w-full flex-col items-center' : 'flex-1')}>
      <div className={cn('flex max-w-full min-w-0 items-center gap-1.5', centered && 'justify-center')}>
        <TrackLine
          text={effectiveDisplayTitle}
          hint={loc.bottomDock.goToAlbum}
          onOpen={onOpenAlbum}
          className="text-sm leading-snug font-extrabold tracking-tight text-fg xl:text-base"
        />
        {isTrackLoading && (
          <span
            data-testid="dock-processing-badge"
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent-cyan/35 bg-accent-cyan/15 px-1.5 py-px text-micro font-semibold text-accent-cyan"
          >
            <Spinner size="sm" tone="cyan" />
            <span>{loc.bottomDock.processingTrack}</span>
          </span>
        )}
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
      </div>
      <TrackLine
        text={effectiveDisplayArtist}
        hint={loc.bottomDock.goToArtist}
        onOpen={onOpenArtist}
        className={cn('text-xs font-semibold text-accent-pink xl:text-ui', centered ? 'text-center' : 'mt-0.5')}
      />
    </div>
  );
};
