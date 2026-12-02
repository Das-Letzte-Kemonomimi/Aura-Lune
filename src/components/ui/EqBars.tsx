import { cn } from '../../utils/cn';

/*
 * Three bars bouncing at different speeds, like a tiny equalizer: the "loading in the background"
 * mark of the splash screen and the view skeletons. Each bar's speed and phase are fixed.
 */
const BARS = [
  'h-full bg-accent-pink [animation-duration:0.8s]',
  'h-3/5 bg-accent-purple [animation-duration:0.6s] [animation-delay:0.2s]',
  'h-4/5 bg-accent-cyan [animation-duration:0.7s] [animation-delay:0.35s]',
] as const;

/** Animated mini equalizer sized to sit next to a line of text. Still under reduced motion. */
export function EqBars({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('inline-flex h-3 items-end gap-0.5', className)}>
      {BARS.map((bar) => (
        <span key={bar} className={cn('w-0.5 origin-bottom rounded-xs motion-safe:animate-eq-bar', bar)} />
      ))}
    </span>
  );
}
