import { useEffect, useState } from 'react';
import { isVideoBackgroundRef } from '../utils/mediaUrl';
import { isBrightPicture } from '../utils/wallpaperBrightness';

/** The last measured picture, shared so the background, the player and the settings measure it once. */
let lastMeasured: { url: string; result: Promise<boolean> } | null = null;

function measure(url: string): Promise<boolean> {
  if (lastMeasured?.url !== url) lastMeasured = { url, result: isBrightPicture(url) };
  return lastMeasured.result;
}

/** Whether the wallpaper is a bright picture. `false` for videos, no wallpaper, and while measuring. */
export function useIsBrightWallpaper(url: string | null): boolean {
  const [bright, setBright] = useState<{ url: string; value: boolean } | null>(null);

  useEffect(() => {
    if (!url || isVideoBackgroundRef(url)) return;
    let current = true;
    void measure(url).then((value) => {
      if (current) setBright({ url, value });
    });
    return () => {
      current = false;
    };
  }, [url]);

  return bright !== null && bright.url === url && bright.value;
}
