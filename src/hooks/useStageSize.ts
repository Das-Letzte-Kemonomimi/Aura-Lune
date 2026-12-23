import { useElementWidth } from './useElementWidth';

export type StageSize = 'wide' | 'mid' | 'narrow' | 'stack';

/** Widest stage (px) that still counts as each size, narrowest first. */
const LIMITS: readonly (readonly [StageSize, number])[] = [
  ['stack', 720],
  ['narrow', 968],
  ['mid', 1118],
];

/** Size class for a stage of this width; `wide` before the first measurement. */
export function stageSizeOf(width: number): StageSize {
  if (width <= 0) return 'wide';
  return LIMITS.find(([, limit]) => width < limit)?.[0] ?? 'wide';
}

/**
 * How much room the Now Playing stage has. It is measured, not read from the window, because the UI
 * scale setting zooms the page without changing what media queries see.
 */
export function useStageSize(ref: React.RefObject<HTMLElement | null>): StageSize {
  return stageSizeOf(useElementWidth(ref));
}
