import React from 'react';
import type { Translations } from '../../i18n';
import type { AppTab } from '../../types/navigation';
import { type PlaybackStatus, type TrackRecord } from '../../types/player';
import { type PlaybackQueue } from '../../types/queue';
import type { PlayerBarLayout } from '../../hooks/usePlayerBarLayout';
import { cn } from '../../utils/cn';
import { DockCover } from './dock/DockCover';
import { DockProgress } from './dock/DockProgress';
import { DockTools } from './dock/DockTools';
import { DockTrackText } from './dock/DockTrackText';
import { DockTransport } from './dock/DockTransport';

export interface BottomPlaybackDockProps {
  activeTab: AppTab;
  loc: Translations;
  status: PlaybackStatus;
  /** The playing song, when it is in the library: not for a stream. */
  libraryTrack: TrackRecord | null;
  /** Known to be a stream (e.g. a radio station), even before the engine reports that it has no duration. */
  isStream: boolean;
  effectiveDisplayTitle: string;
  effectiveDisplayArtist: string;
  currentCover: string | null;
  isCoverLoading: boolean;
  queue: PlaybackQueue;
  formatTime: (ms: number) => string;
  onOpenPlayer: () => void;
  onToggleShuffle: () => void;
  onPrevious: () => void;
  onPlayPause: () => void;
  onNext: () => void;
  onCycleLoopMode: () => void;
  onSeekPreview: (ms: number) => void;
  onSeekCommit: (ms: number) => void;
  onSeekCancel: () => void;
  onToggleMute: () => void;
  onVolumeChange: (val: number) => void;
  /** Volume readout in the user's unit (`useVolumeUnit().formatVolumeValue`). */
  formatVolumeValue: (gain: number) => string;
  onToggleMiniPlayer: () => void;
  onOpenBigScreen: () => void;
  layout: PlayerBarLayout;
  onToggleFavorite: (trackId: number) => void;
  /** Absent when there is no album to open: the title is then plain text. */
  onOpenAlbum?: () => void;
  /** Absent when there is no artist to open. */
  onOpenArtist?: () => void;
  isLyricsOpen: boolean;
  onOpenLyrics: () => void;
  isQueueOpen: boolean;
  onToggleQueue: () => void;
}

const BAR = 'fixed inset-x-0 bottom-0 z-40 h-(--dock-height) items-center gap-3 border-t border-line-accent bg-ink/95 px-4 shadow-dock motion-safe:animate-fade-in xl:gap-4 xl:px-6';

/**
 * Three zones with the middle one always centred on the bar. The middle track also has a
 * percentage cap, which leaves the side zones enough room on narrower windows.
 */
const THREE_ZONES = 'grid xl:grid-cols-[minmax(0,1fr)_minmax(0,min(37rem,32%))_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,min(28rem,32%))_minmax(0,1fr)]';

/**
 * The bottom player bar. The three layouts arrange the same pieces; live position and volume
 * are subscribed inside `DockProgress` and `DockVolumeCluster`, so the bar itself does not tick.
 */
export const BottomPlaybackDock: React.FC<BottomPlaybackDockProps> = React.memo((props) => {
  const { layout } = props;

  if (layout === 'compact') {
    return (
      <div className={cn(BAR, 'flex')} data-layout={layout}>
        <div className="flex w-72 min-w-0 shrink items-center gap-3 max-xl:w-56 max-[70rem]:w-44">
          <DockCover {...props} compact />
          <DockTrackText {...props} />
        </div>
        <div className="shrink-0">
          <DockTransport {...props} />
        </div>
        <div className="min-w-24 flex-1"><DockProgress {...props} /></div>
        <div className="shrink-0">
          <DockTools {...props} compact />
        </div>
      </div>
    );
  }

  if (layout === 'centered') {
    return (
      <div className={cn(BAR, THREE_ZONES, 'max-lg:grid-cols-[auto_minmax(0,1fr)_auto]')} data-layout={layout}>
        <div className="flex min-w-0 items-center gap-4 max-lg:gap-2">
          <DockCover {...props} />
          <DockTransport {...props} />
        </div>
        <div className="flex min-w-0 flex-col items-center gap-1">
          <DockTrackText {...props} centered />
          <DockProgress {...props} />
        </div>
        <DockTools {...props} />
      </div>
    );
  }

  return (
    <div className={cn(BAR, THREE_ZONES, 'max-lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_auto]')} data-layout={layout}>
      <div className="flex min-w-0 items-center gap-3">
        <DockCover {...props} />
        <DockTrackText {...props} />
      </div>
      <div className="flex min-w-0 flex-col items-center gap-1.5">
        <DockTransport {...props} />
        <DockProgress {...props} />
      </div>
      <DockTools {...props} />
    </div>
  );
});
