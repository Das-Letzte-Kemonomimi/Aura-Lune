import type React from 'react';
import { cn } from '../../utils/cn';
import { Spinner, type SpinnerProps } from '../ui';

export interface CoverLoadingOverlayProps {
  isLoading?: boolean;
  label?: string;
  size?: SpinnerProps['size'];
  /** Wrap the spinner in a circular dark glass badge for large cover frames. */
  pill?: boolean;
  roundedClassName?: string;
  className?: string;
}

/**
 * Translucent loading overlay placed on top of artwork containers while a remote cover URL
 * finishes downloading, keeping the previous/fallback artwork visible underneath.
 */
export const CoverLoadingOverlay: React.FC<CoverLoadingOverlayProps> = ({
  isLoading = false,
  label,
  size = 'md',
  pill = false,
  roundedClassName,
  className,
}) => {
  if (!isLoading) return null;

  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/50 backdrop-blur-[1px]',
        roundedClassName,
        className,
      )}
    >
      {pill ? (
        <div className="flex size-12 items-center justify-center rounded-full border border-white/15 bg-black/70 shadow-panel">
          <Spinner size={size} tone="cyan" label={label} />
        </div>
      ) : (
        <Spinner size={size} tone="cyan" label={label} />
      )}
    </div>
  );
};
