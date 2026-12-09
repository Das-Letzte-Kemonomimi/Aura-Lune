import React from 'react';
import { Disc, Maximize2 } from '../../ui/icons';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { cn } from '../../../utils/cn';
import { useLiveStatus } from '../../../state/livePlayback';
import { CoverLoadingOverlay } from '../../player/CoverLoadingOverlay';

export type DockCoverProps = Pick<
  BottomPlaybackDockProps,
  'activeTab' | 'loc' | 'status' | 'currentCover' | 'isCoverLoading' | 'onOpenPlayer'
> & { compact?: boolean };

/** Cover art. Away from Now Playing it is a button that opens it; on Now Playing it is plain artwork. */
export const DockCover: React.FC<DockCoverProps> = ({
  activeTab,
  loc,
  status: statusProp,
  currentCover,
  isCoverLoading,
  onOpenPlayer,
  compact,
}) => {
  const status = useLiveStatus(statusProp);
  const isTrackLoading = Boolean(status.is_loading);
  const showOverlay = Boolean(isCoverLoading || isTrackLoading);
  const isInteractive = activeTab !== 'player';

  const className = cn(
    'group relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border p-0 border-line shadow-lift shadow-black/40 transition-colors',
    isInteractive && 'hover:border-line-accent',
    compact ? 'size-11' : 'size-13.5 max-md:size-11.5',
    !currentCover && 'bg-accent-gradient',
  );
  const style = currentCover ? { background: `url("${currentCover}") center/cover no-repeat` } : undefined;

  const content = (
    <>
      {!currentCover && (
        <Disc size={compact ? 22 : 26} className={cn('text-on-accent', status.state === 'Playing' && 'motion-safe:animate-spin-slow')} />
      )}
      {isInteractive && (
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-black/55 text-fg opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity"
        >
          <Maximize2 size={18} />
        </span>
      )}
      <CoverLoadingOverlay
        isLoading={showOverlay}
        size="sm"
        label={isTrackLoading ? loc.bottomDock.processingTrack : loc.radio.loadingCover}
      />
    </>
  );

  if (!isInteractive) {
    return (
      <div className={className} style={style}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      aria-label={loc.nav.nowPlaying}
      onClick={onOpenPlayer}
      title={loc.bottomDock.openFullPlayer}
      className={className}
      style={style}
    >
      {content}
    </button>
  );
};
