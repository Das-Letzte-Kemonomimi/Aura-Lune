import React from 'react';
import { Disc, Pause, Play, Sparkles, Upload } from '../ui/icons';
import { Button } from '../ui';
import { cn } from '../../utils/cn';
import { CoverLoadingOverlay } from './CoverLoadingOverlay';

export interface CoverArtStageProps {
  coverUrl?: string | null;
  isPlaying: boolean;
  isLoading?: boolean;
  loadingLabel?: string;
  badgeLabel?: string;
  variant?: 'deck' | 'cinema';
  split?: boolean;
  chromeVisible?: boolean;
  playPauseLabel?: string;
  onTogglePlayPause?: () => void;
  onMatchCover?: () => void;
  onUploadCover?: () => void;
  matchCoverLabel?: string;
  matchCoverTitle?: string;
  uploadCoverLabel?: string;
  disableCoverActions?: boolean;
  className?: string;
}

const FALLBACK_STAGE_BG =
  'radial-gradient(circle at center, color-mix(in srgb, var(--accent-purple) 22%, var(--bg-surface)) 0%, color-mix(in srgb, var(--bg-panel) 85%, var(--bg-deep)) 60%, var(--bg-deep) 100%)';

const VINYL_PLACEHOLDER_BG =
  'radial-gradient(circle, #0b0f19 35%, #182032 50%, #0f172a 75%, #050811 100%)';

/** Shared album art showcase for Now Playing (`deck`) and Full Screen (`cinema`). */
export const CoverArtStage: React.FC<CoverArtStageProps> = ({
  coverUrl,
  isPlaying,
  isLoading = false,
  loadingLabel,
  badgeLabel,
  variant = 'deck',
  split = false,
  chromeVisible = true,
  playPauseLabel,
  onTogglePlayPause,
  onMatchCover,
  onUploadCover,
  matchCoverLabel = 'Match Cover',
  matchCoverTitle,
  uploadCoverLabel = 'Upload Cover',
  disableCoverActions = false,
  className,
}) => {
  const isCinema = variant === 'cinema';
  const showCoverActions = isCinema && !disableCoverActions && (Boolean(onMatchCover) || Boolean(onUploadCover));

  return (
    <div
      className={cn(
        'group/cover relative flex shrink-0 items-center justify-center',
        isCinema
          ? split
            ? 'size-[clamp(14.5rem,38vh,24rem)]'
            : 'size-[clamp(17rem,46vh,29rem)]'
          : 'size-66',
        className,
      )}
    >
      {/* Static blurred aura behind the sleeve in cinema mode (GPU layer, opacity transitions only). */}
      {isCinema && (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -inset-4 -z-1 transform-gpu overflow-hidden rounded-3xl blur-2xl transition-opacity duration-700 will-change-transform',
            isPlaying ? 'opacity-45' : 'opacity-20',
            !coverUrl && 'bg-accent-gradient',
          )}
        >
          {coverUrl && (
            <img src={coverUrl} alt="" draggable={false} decoding="async" className="size-full object-cover" />
          )}
        </div>
      )}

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
              isCinema ? 'size-4/5' : 'size-56',
              isPlaying && 'motion-safe:animate-spin',
            )}
            style={{
              background: VINYL_PLACEHOLDER_BG,
              boxShadow: 'inset 0 0 18px rgba(0,0,0,0.85), 0 0 10px rgba(0,0,0,0.5)',
            }}
          >
            {/* Vinyl centre with the Kitsune gradient hub */}
            <div
              className={cn(
                'flex items-center justify-center rounded-full border-3 border-black/60 bg-accent-gradient shadow-halo-sm shadow-accent-pink/50',
                isCinema ? 'size-20' : 'size-16',
              )}
            >
              <Disc size={isCinema ? 34 : 28} className="text-fg" />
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

        {/* Click-to-play/pause surface (kept as a sibling to the action pill so buttons never nest) */}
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

        {/* Cinema-only floating cover actions (hidden on radio and when Zen HUD fades away unless hovered) */}
        {showCoverActions && (
          <div
            className={cn(
              'absolute bottom-3 left-3 z-2 flex items-center gap-1.5 rounded-xl border border-line bg-ink/80 p-1 shadow-panel backdrop-blur-md transition-opacity duration-300',
              chromeVisible
                ? 'pointer-events-auto opacity-100'
                : 'pointer-events-none opacity-0 group-hover/cover:pointer-events-auto group-hover/cover:opacity-100 group-focus-within/cover:pointer-events-auto group-focus-within/cover:opacity-100',
            )}
          >
            {onMatchCover && (
              <Button
                variant="tinted"
                tone="pink"
                size="sm"
                onClick={onMatchCover}
                title={matchCoverTitle || matchCoverLabel}
                className="h-7 px-2.5 text-xs"
              >
                <Sparkles />
                {matchCoverLabel}
              </Button>
            )}
            {onUploadCover && (
              <Button
                variant="tinted"
                tone="cyan"
                size="sm"
                onClick={onUploadCover}
                title={uploadCoverLabel}
                className="h-7 px-2.5 text-xs"
              >
                <Upload />
                {uploadCoverLabel}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
