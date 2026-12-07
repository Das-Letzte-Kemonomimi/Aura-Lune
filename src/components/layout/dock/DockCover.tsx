import React from 'react';
import { ChevronUp, Disc, Maximize2 } from '../../ui/icons';
import { type BottomPlaybackDockProps } from '../BottomPlaybackDock';
import { cn } from '../../../utils/cn';
import { useLiveStatus } from '../../../state/livePlayback';
import { CoverLoadingOverlay } from '../../player/CoverLoadingOverlay';

export type DockCoverProps = Pick<
  BottomPlaybackDockProps,
  'activeTab' | 'loc' | 'status' | 'currentCover' | 'isCoverLoading' | 'onScrollToTopOrSwitchTab'
> & { compact?: boolean };

/** Cover art, as a button: opens Now Playing (or scrolls it back to the top). Hover and focus show which. */
export const DockCover: React.FC<DockCoverProps> = ({
  activeTab,
  loc,
  status: statusProp,
  currentCover,
  isCoverLoading,
  onScrollToTopOrSwitchTab,
  compact,
}) => {
  const status = useLiveStatus(statusProp);
  const isTrackLoading = Boolean(status.is_loading);
  const showOverlay = Boolean(isCoverLoading || isTrackLoading);

  return (
    <button
      type="button"
      aria-label={loc.nav.nowPlaying}
      onClick={onScrollToTopOrSwitchTab}
      title={activeTab === 'player' ? loc.bottomDock.scrollToTop : loc.bottomDock.openFullPlayer}
      className={cn(
        'group relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border p-0 border-line shadow-lift shadow-black/40 transition-colors hover:border-line-accent',
        compact ? 'size-11' : 'size-13.5 max-md:size-11.5',
        !currentCover && 'bg-accent-gradient',
      )}
      style={currentCover ? { background: `url("${currentCover}") center/cover no-repeat` } : undefined}
    >
      {!currentCover && (
        <Disc size={compact ? 22 : 26} className={cn('text-on-accent', status.state === 'Playing' && 'motion-safe:animate-spin-slow')} />
      )}
      <span
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center bg-black/55 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity"
      >
        {activeTab === 'player' ? <ChevronUp size={20} /> : <Maximize2 size={18} />}
      </span>
      <CoverLoadingOverlay
        isLoading={showOverlay}
        size="sm"
        label={isTrackLoading ? loc.bottomDock.processingTrack : loc.radio.loadingCover}
      />
    </button>
  );
};
