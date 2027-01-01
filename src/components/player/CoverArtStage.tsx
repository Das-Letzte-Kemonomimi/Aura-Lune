import React from 'react';
import { Disc, Pause, Play } from '../ui/icons';
import { cn } from '../../utils/cn';
import { CoverImage } from '../ui';
import { CoverLoadingOverlay } from './CoverLoadingOverlay';

interface CoverArtStageProps {
  coverUrl?: string | null;
  isPlaying: boolean;
  isLoading?: boolean;
  loadingLabel?: string;
  playPauseLabel?: string;
  onTogglePlayPause?: () => void;
}

const FALLBACK_STAGE_BG =
  'radial-gradient(circle at center, color-mix(in srgb, var(--accent-purple) 22%, var(--bg-surface)) 0%, color-mix(in srgb, var(--bg-card) 85%, var(--bg-deep)) 60%, var(--bg-deep) 100%)';

const VINYL_PLACEHOLDER_BG =
  'radial-gradient(circle, #0b0f19 35%, #182032 50%, #0f172a 75%, #050811 100%)';

/** Album art of Now Playing and the full player; a click plays or pauses. */
export const CoverArtStage: React.FC<CoverArtStageProps> = ({
  coverUrl,
  isPlaying,
  isLoading = false,
  loadingLabel,
  playPauseLabel,
  onTogglePlayPause,
}) => {
  return (
    <div className="group/cover relative flex size-[min(100cqw,100cqh)] shrink-0 items-center justify-center">
      {/* The playing glow has its own layer, so only its opacity is animated. */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-0 rounded-2xl shadow-halo-xl shadow-accent-pink/45 transition-opacity duration-ambient',
          !isPlaying && 'opacity-0',
        )}
      />
      <div
        className="relative flex size-full transform-gpu items-center justify-center overflow-hidden rounded-2xl shadow-panel will-change-transform"
        style={{ background: FALLBACK_STAGE_BG }}
      >
        <CoverImage
          src={coverUrl}
          draggable={false}
          className="absolute inset-0 size-full object-cover"
          fallback={
            <div
              className={cn(
                'flex size-4/5 items-center justify-center rounded-full border-2 border-line',
                isPlaying && 'motion-safe:animate-spin-slow',
              )}
              style={{
                background: VINYL_PLACEHOLDER_BG,
                boxShadow: 'inset 0 0 18px rgba(0,0,0,0.85), 0 0 10px rgba(0,0,0,0.5)',
              }}
            >
              {/* Vinyl centre with the Kitsune gradient hub */}
              <div className="flex size-16 items-center justify-center rounded-full border-3 border-black/60 bg-accent-gradient shadow-halo-sm shadow-accent-pink/50">
                <Disc size={28} className="text-fg" />
              </div>
            </div>
          }
        />

        <CoverLoadingOverlay isLoading={isLoading} size="lg" pill label={loadingLabel} />

        {/* Click-to-play/pause surface */}
        {onTogglePlayPause && (
          <button
            type="button"
            onClick={onTogglePlayPause}
            aria-label={playPauseLabel}
            title={playPauseLabel}
            data-stationary
            className="absolute inset-0 z-1 flex items-center justify-center rounded-2xl border-0 bg-transparent text-white focus-visible:outline-2 focus-visible:outline-accent-cyan"
          >
            <span className="flex size-16 items-center justify-center rounded-full border border-white/25 bg-black/55 opacity-0 backdrop-blur-sm transition-opacity duration-base group-hover/cover:opacity-100 group-focus-within/cover:opacity-100">
              {isPlaying ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" className="translate-x-0.5" />}
            </span>
          </button>
        )}
      </div>
    </div>
  );
};
