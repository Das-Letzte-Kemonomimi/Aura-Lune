import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { isVideoBackgroundRef } from '../../utils/mediaUrl';
import { effectiveDim } from '../../utils/wallpaperBrightness';
import { wallpaperBlur } from '../../utils/wallpaperBlur';
import { useDevicePixelRatio } from '../../hooks/useDevicePixelRatio';
import { useIsBrightWallpaper } from '../../hooks/useIsBrightWallpaper';
import { WallpaperVideo } from './WallpaperVideo';

/** WebView2 on Windows is Chromium; every other build runs in WebKitGTK. */
const IS_WEBKIT = !/\bChrome\//.test(navigator.userAgent);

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
  const pixelRatio = useDevicePixelRatio();

  // The live slider values feed the `.anime-*` classes through these variables.
  // At 0 the filter is dropped entirely: even `blur(0)` keeps a costly filter layer in WebKitGTK.
  const hasBlur = themeBlur > 0;
  const still = wallpaperBlur(themeBlur, pixelRatio, IS_WEBKIT);

  return (
    <>
      {isVideo ? (
        <WallpaperVideo
          className={cn(
            'pointer-events-none fixed inset-0 z-0 size-full scale-105 object-cover',
            hasBlur && '[filter:blur(var(--bg-blur))]',
          )}
          src={themeBgImage!}
          style={cssVars({ '--bg-blur': `${Math.max(0, themeBlur)}px` })}
        />
      ) : (
        <div
          className={cn('anime-bg-layer', !themeBgImage && 'hidden')}
          style={cssVars({ '--bg-shrink': still.shrink, '--bg-blur': `${still.radius}px` })}
        >
          <div
            className={cn('anime-bg-image', !hasBlur && 'filter-none')}
            style={{ backgroundImage: themeBgImage ? `url("${themeBgImage}")` : undefined }}
          />
        </div>
      )}
      <div
        className={cn('anime-overlay-layer', !themeBgImage && 'hidden')}
        style={cssVars({ '--bg-overlay': effectiveDim(themeOverlay, isBright) })}
      />
    </>
  );
};
