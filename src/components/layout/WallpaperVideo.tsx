import { useEffect, useRef, type VideoHTMLAttributes } from 'react';
import { useWindowActivity } from '../../state/windowActivity';

/** A silent looping video that holds its picture while the window is not in use. */
export function WallpaperVideo({ src, ...props }: VideoHTMLAttributes<HTMLVideoElement> & { src: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isActive = useWindowActivity() === 'active';

  // A new `src` starts playing by itself, so it is a reason to pause again.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!isActive) {
      video.pause();
      return;
    }
    // Rejected when a pause or another source comes first; there is nothing to do then.
    video.play()?.catch(() => {});
  }, [isActive, src]);

  return <video ref={videoRef} src={src} autoPlay loop muted playsInline {...props} />;
}
