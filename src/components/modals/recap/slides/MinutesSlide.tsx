import React from 'react';
import { useCountUp } from '../../../../hooks/useCountUp';
import { fmt } from '../../../../utils/fmt';
import { deltaPercent } from '../../../../views/stats/recapModel';
import { albumEquivalent } from '../recapStoryModel';
import { Headline, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export const MinutesSlide = React.memo(function MinutesSlide({ recap, loc, format }: SlideProps) {
  const minutes = useCountUp(Math.round(recap.totals.listened_ms / 60_000));
  const change = deltaPercent(recap.totals.listened_ms, recap.totals.prev?.listened_ms);
  const albums = albumEquivalent(recap.totals.listened_ms, recap.sound.avg_track_ms);
  const changeText =
    change === null
      ? null
      : change > 0
        ? fmt(loc.stats.deltaMore, change)
        : change < 0
          ? fmt(loc.stats.deltaLess, Math.abs(change))
          : loc.stats.deltaSame;

  return (
    <SlideLayout lead={loc.recapModal.minutesLead} tone="purple">
      <Headline className="text-7xl tabular-nums">{format.number(minutes)}</Headline>
      <p className="text-xl font-bold text-fg-secondary">{loc.recapModal.minutesUnit}</p>
      {changeText && <p className="text-ui text-accent-green">{changeText}</p>}
      {albums >= 1 && <p className="text-ui text-fg-muted">{fmt(loc.recapModal.albumsEquivalent, format.number(albums))}</p>}
    </SlideLayout>
  );
});
