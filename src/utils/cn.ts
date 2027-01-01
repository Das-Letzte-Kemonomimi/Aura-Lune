import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge only knows Tailwind's default scale names. Register the project tokens from
 * `src/styles/theme.css` and `utilities.css` so it groups them correctly: without this, `text-ui`
 * would be read as a text *colour* and `cn('text-ui', 'text-fg')` would drop one of the two.
 */
const twMerge = extendTailwindMerge<'bg-surface'>({
  extend: {
    theme: {
      text: ['2xs', 'xxs', 'ui', 'md'],
      shadow: ['panel', 'modal', 'halo-sm', 'halo', 'halo-lg', 'halo-xl', 'lift', 'drawer', 'dock'],
      tracking: ['label'],
    },
    classGroups: {
      /*
       * Named surfaces (`@utility` gradients). They replace a whole background, so any later
       * background colour or image replaces them in turn, and they replace an earlier one.
       */
      'bg-surface': ['bg-accent-gradient', 'bg-glass', 'bg-metal'],
      duration: [{ duration: ['fast', 'base', 'slow', 'ambient'] }],
      animate: [
        {
          animate: [
            'spin-slow',
            'fade-in',
            'fade-in-scale',
            'modal-in',
            'fade-out',
            'drawer-out',
            'collapse',
            'shake',
            'draw',
            'pulse-drop',
            'bounce-drop',
            'update-dot',
            'eq-bar',
            'skeleton-shimmer',
          ],
        },
      ],
    },
    conflictingClassGroups: {
      'bg-surface': ['bg-color', 'bg-image'],
      'bg-color': ['bg-surface'],
      'bg-image': ['bg-surface'],
    },
  },
});

/** Joins conditional class names and resolves Tailwind conflicts (the last class wins). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
