import { useEffect, useRef, type VideoHTMLAttributes } from 'react';
import { useWindowActivity } from '../../state/windowActivity';

// WebKitGTK loops with a segment seek that does not flush. GStreamer's Matroska demuxer refuses
// that on a file read as a stream, as this protocol's files are: the clock then stays at the end,
// and a file without a seek index freezes on its last frame. Without `loop`, WebKit reloads the
// video when it restarts, which works for both.
const CANNOT_LOOP_ITSELF = /^auralune-media:.*\.webm$/i;

/** A silent looping video that holds its picture while the window is not in use. */
export function WallpaperVideo({ src, ...props }: VideoHTMLAttributes<HTMLVideoElement> & { src: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isActive = useWindowActivity() === 'active';
  const restartsByHand = CANNOT_LOOP_ITSELF.test(src);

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

  // While the window is not in use the video stays ended; the effect's `play()` restarts it.
  const restart = () => {
    const video = videoRef.current;
    if (!video || !isActive) return;
    video.currentTime = 0;
    video.play()?.catch(() => {});
  };

  return (
    <video
      ref={videoRef}
      src={src}
      autoPlay
      loop={!restartsByHand}
      onEnded={restartsByHand ? restart : undefined}
      muted
      playsInline
      {...props}
    />
  );
}
