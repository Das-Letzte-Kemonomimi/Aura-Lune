import React from 'react';
import type { BigScreenViewProps } from '../BigScreenView';
import { cn } from '../../../utils/cn';
import { VinylStage } from '../../../components/player/vinyl/VinylStage';

export type BigScreenVinylProps = Pick<BigScreenViewProps, 'isPlaying' | 'tempoRatio' | 'coverUrl' | 'isCoverLoading'> & {
  showLyrics: boolean;
  /** Track progress in percent (0..100). */
  progress: number;
};

/**
 * Big Screen vinyl: the shared sleeve-and-record stage (12″ LP), sized by the viewport height so it fits
 * beside the lyrics. Progress is rounded to 0.1 % so the memoised stage skips the live position ticks
 * that would not move the tonearm.
 */
export const BigScreenVinyl: React.FC<BigScreenVinylProps> = ({
  coverUrl,
  isCoverLoading,
  isPlaying,
  progress,
  showLyrics,
  tempoRatio,
}) => (
  <VinylStage
    coverUrl={coverUrl}
    isCoverLoading={isCoverLoading}
    isPlaying={isPlaying}
    speed={tempoRatio || 1}
    rpm={33}
    progress={Math.round(progress * 10) / 1000}
    className={cn('max-w-full', showLyrics ? 'w-[min(24rem,57vh)]' : 'w-[min(44rem,70vh)]')}
  />
);
