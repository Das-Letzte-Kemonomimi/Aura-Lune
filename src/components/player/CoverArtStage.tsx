import React from 'react';
import { Disc, Pause, Play } from '../ui/icons';
import { cn } from '../../utils/cn';
import { CoverLoadingOverlay } from './CoverLoadingOverlay';

export interface CoverArtStageProps {
  coverUrl?: string | null;
  isPlaying: boolean;
  isLoading?: boolean;
  loadingLabel?: string;
  badgeLabel?: string;
  playPauseLabel?: string;
  onTogglePlayPause?: () => void;
  className?: string;
}

const FALLBACK_STAGE_BG =
  'radial-gradient(circle at center, color-mix(in srgb, var(--accent-purple) 22%, var(--bg-surface)) 0%, color-mix(in srgb, var(--bg-panel) 85%, var(--bg-deep)) 60%, var(--bg-deep) 100%)';

const VINYL_PLACEHOLDER_BG =
  'radial-gradient(circle, #0b0f19 35%, #182032 50%, #0f172a 75%, #050811 100%)';

/** Album art of Now Playing and the full player; a click plays or pauses. */
export const CoverArtStage: React.FC<CoverArtStageProps> = ({
  coverUrl,
  isPlaying,
  isLoading = false,
  loadingLabel,
  badgeLabel,
  playPauseLabel,
  onTogglePlayPause,
  className,
}) => {
  return (
    <div
      className={cn(
        'group/cover relative flex size-66 shrink-0 items-center justify-center',
        className,
      )}
    >
      {/* Borderless rounded-3xl cover sleeve */}
      <div
        className={cn(
          'relative flex size-full transform-gpu items-center justify-center overflow-hidden rounded-3xl transition-shadow duration-300 will-change-transform',
          isPlaying ? 'shadow-halo-xl shadow-accent-pink/45' : 'shadow-panel',
        )}
        style={{
          background: coverUrl
            ? `url("${coverUrl}") center/cover no-repeat`
            : FALLBACK_STAGE_BG,
        }}
      >
        {!coverUrl && (
          <div
            className={cn(
              'flex items-center justify-center rounded-full border-2 border-line',
              'size-4/5',
              isPlaying && 'motion-safe:animate-spin-slow [animation-duration:1s]',
            )}
            style={{
              background: VINYL_PLACEHOLDER_BG,
              boxShadow: 'inset 0 0 18px rgba(0,0,0,0.85), 0 0 10px rgba(0,0,0,0.5)',
            }}
          >
            {/* Vinyl centre with the Kitsune gradient hub */}
            <div
              className="flex size-16 items-center justify-center rounded-full border-3 border-black/60 bg-accent-gradient shadow-halo-sm shadow-accent-pink/50"
            >
              <Disc size={28} className="text-fg" />
            </div>
          </div>
        )}

        {/* Format badge on deck cover */}
        {badgeLabel && (
          <div className="pointer-events-none absolute right-2.5 bottom-2.5 rounded-md border border-accent-cyan/35 bg-black/90 px-2 py-1 text-xxs font-bold tracking-wider text-accent-cyan">
            {badgeLabel}
          </div>
        )}

        <CoverLoadingOverlay
          isLoading={isLoading}
          size="lg"
          pill
          label={loadingLabel}
        />

        {/* Click-to-play/pause surface */}
        {onTogglePlayPause && (
          <button
            type="button"
            onClick={onTogglePlayPause}
            aria-label={playPauseLabel || (isPlaying ? 'Pause' : 'Play')}
            title={playPauseLabel}
            className="absolute inset-0 z-1 flex cursor-pointer items-center justify-center rounded-3xl border-0 bg-transparent text-white focus-visible:outline-2 focus-visible:outline-accent-cyan"
          >
            <span className="flex size-16 items-center justify-center rounded-full border border-white/25 bg-black/55 opacity-0 backdrop-blur-sm transition-opacity duration-200 group-hover/cover:opacity-100 group-focus-within/cover:opacity-100">
              {isPlaying ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" className="translate-x-0.5" />}
            </span>
          </button>
        )}
      </div>
    </div>
  );
};
