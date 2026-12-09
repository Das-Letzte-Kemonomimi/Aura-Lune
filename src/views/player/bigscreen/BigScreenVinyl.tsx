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
 * Big Screen vinyl: the shared record-and-tonearm stage, sized so the record is as tall as the cover view
 * (the record is 0.84 × the stage width). Progress is rounded to 0.1 % so the memoised stage skips the
 * live position ticks that would not move the tonearm.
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
    className={cn('max-w-full', showLyrics ? 'w-[min(25.3rem,42.9vh)]' : 'w-[min(32.7rem,52.3vh)]')}
  />
);
