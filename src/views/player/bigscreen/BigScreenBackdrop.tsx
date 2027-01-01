import React, { useState } from 'react';
import { AnimeAmbienceFX } from '../../../components/player/AnimeAmbienceFX';
import type { AmbienceMode } from '../../../components/player/ambienceModes';
import { cn } from '../../../utils/cn';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import type { BigScreenBackdropMode } from './bigScreenModel';
import { prefersReducedMotion } from '../../../utils/prefersReducedMotion';

interface BigScreenBackdropProps {
  mode: BigScreenBackdropMode;
  coverUrl: string | null;
  isPlaying: boolean;
  ambienceMode: AmbienceMode;
  ambienceOpacity: number;
}

const COVER_AURA_FALLBACK_STYLE: React.CSSProperties = {
  background:
    'radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--accent-purple) 24%, var(--bg-deep)) 0%, color-mix(in srgb, var(--accent-pink) 10%, var(--bg-deep)) 45%, var(--bg-deep) 100%)',
};

const COVER_AURA_VIGNETTE_STYLE: React.CSSProperties = {
  background:
    'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--bg-deep) 46%, transparent) 0%, color-mix(in srgb, var(--bg-deep) 86%, transparent) 100%)',
};

const WALLPAPER_VIGNETTE_STYLE: React.CSSProperties = {
  background:
    'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--bg-deep) 35%, transparent) 0%, color-mix(in srgb, var(--bg-deep) 82%, transparent) 100%)',
};

const VOID_GLOW_STYLE: React.CSSProperties = {
  background:
    'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--accent-purple) 10%, var(--bg-deep)) 0%, var(--bg-deep) 85%)',
};

export const BigScreenBackdrop: React.FC<BigScreenBackdropProps> = React.memo(({
  mode,
  coverUrl,
  isPlaying,
  ambienceMode,
  ambienceOpacity,
}) => {
  const [reduceMotion] = useState(prefersReducedMotion);
  const largeCoverUrl = coverUrlWithSize(coverUrl, 768);

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      {mode === 'cover-aura' ? (
        <>
          <div className="absolute inset-0 bg-deep" style={COVER_AURA_FALLBACK_STYLE} />
          {largeCoverUrl && (
            <div
              className={cn(
                'absolute -inset-8 transform-gpu transition-opacity duration-ambient will-change-transform',
                isPlaying ? 'opacity-55' : 'opacity-35',
              )}
            >
              <img
                src={largeCoverUrl}
                alt=""
                draggable={false}
                decoding="async"
                className="size-full scale-110 object-cover blur-3xl saturate-125"
              />
            </div>
          )}
          <div className="absolute inset-0" style={COVER_AURA_VIGNETTE_STYLE} />
        </>
      ) : mode === 'wallpaper' ? (
        <div className="absolute inset-0" style={WALLPAPER_VIGNETTE_STYLE} />
      ) : (
        <div className="absolute inset-0 bg-deep" style={VOID_GLOW_STYLE} />
      )}

      {!reduceMotion && ambienceMode !== 'off' && (
        <AnimeAmbienceFX
          mode={ambienceMode}
          opacity={ambienceOpacity}
          className="pointer-events-none absolute inset-0 z-2 size-full transition-opacity duration-ambient"
        />
      )}
    </div>
  );
});
