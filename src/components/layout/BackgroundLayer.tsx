import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { isVideoBackgroundRef } from '../../utils/mediaUrl';
import { effectiveDim } from '../../utils/wallpaperBrightness';
import { useIsBrightWallpaper } from '../../hooks/useIsBrightWallpaper';

export interface BackgroundLayerProps {
  themeBgImage: string | null;
  themeBlur: number;
  themeOverlay: number;
}

export const BackgroundLayer: React.FC<BackgroundLayerProps> = ({
  themeBgImage,
  themeBlur,
  themeOverlay,
}) => {
  const isVideo = isVideoBackgroundRef(themeBgImage);
  const isBright = useIsBrightWallpaper(themeBgImage);

  // The live slider values feed `.anime-bg-layer` / `.anime-overlay-layer` through these variables.
  // At 0 the filter is dropped entirely: even `blur(0)` keeps a costly filter layer in WebKitGTK.
  const hasBlur = themeBlur > 0;
  const blur = cssVars({ '--bg-blur': `${Math.max(0, themeBlur)}px` });

  return (
    <>
      {isVideo ? (
        <video
          className={cn(
            'pointer-events-none fixed inset-0 z-0 size-full scale-105 object-cover',
            hasBlur && '[filter:blur(var(--bg-blur))]',
          )}
          src={themeBgImage!}
          autoPlay
          loop
          muted
          playsInline
          style={blur}
        />
      ) : (
        <div
          className={cn('anime-bg-layer', !hasBlur && 'filter-none', !themeBgImage && 'hidden')}
          style={{ ...blur, backgroundImage: themeBgImage ? `url("${themeBgImage}")` : undefined }}
        />
      )}
      <div
        className={cn('anime-overlay-layer', !themeBgImage && 'hidden')}
        style={cssVars({ '--bg-overlay': effectiveDim(themeOverlay, isBright) })}
      />
    </>
  );
};
