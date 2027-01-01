import React from 'react';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import type { SlideId } from './recapStoryModel';

interface StoryProgressProps {
  slides: readonly SlideId[];
  index: number;
  /** How long the current slide runs; null when it waits for the listener. */
  runMs: number | null;
  paused: boolean;
  onSelect: (index: number) => void;
  /** The bar of the current slide is full. */
  onFilled: () => void;
  loc: Translations;
}

/** One bar per slide. The bar of a slide that runs on its own fills up, and turns the page when it is full. */
export const StoryProgress: React.FC<StoryProgressProps> = ({ slides, index, runMs, paused, onSelect, onFilled, loc }) => (
  <ol className="flex flex-1 gap-1.5">
    {slides.map((id, i) => (
      <li key={id} className="flex-1">
        <button
          type="button"
          aria-label={fmt(loc.recapModal.slideN, i + 1, slides.length)}
          aria-current={i === index ? 'step' : undefined}
          onClick={() => onSelect(i)}
          className="relative block h-1.5 w-full overflow-hidden rounded-full bg-current/25 hover:bg-current/40"
        >
          {i === index && runMs !== null ? (
            <span
              data-progress="running"
              className="absolute inset-0 origin-left rounded-full bg-current animate-recap-bar"
              style={{ animationDuration: `${runMs}ms`, animationPlayState: paused ? 'paused' : 'running' }}
              onAnimationEnd={onFilled}
            />
          ) : (
            <span
              className={cn(
                'absolute inset-0 origin-left rounded-full bg-current transition-[scale] duration-slow',
                i <= index ? 'scale-x-100' : 'scale-x-0',
              )}
            />
          )}
        </button>
      </li>
    ))}
  </ol>
);
