import { cn } from '../../utils/cn';

/** Three bars bouncing at different speeds, like a tiny equalizer. Each bar's speed and phase are fixed. */
const BARS = [
  'h-full motion-safe:[animation-duration:0.8s]',
  'h-3/5 motion-safe:[animation-duration:0.6s] motion-safe:[animation-delay:0.2s]',
  'h-4/5 motion-safe:[animation-duration:0.7s] motion-safe:[animation-delay:0.35s]',
] as const;

/** The mark of music that is playing, sized to sit next to a line of text. Still under reduced motion. */
export function EqBars() {
  return (
    <span aria-hidden="true" className="inline-flex h-3 items-end gap-0.5">
      {BARS.map((bar) => (
        <span key={bar} className={cn('w-0.5 origin-bottom rounded-xs bg-accent-pink motion-safe:animate-eq-bar', bar)} />
      ))}
    </span>
  );
}
