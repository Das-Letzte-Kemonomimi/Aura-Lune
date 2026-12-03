import React from 'react';
import { useCountUp } from '../../../../hooks/useCountUp';
import { fmt } from '../../../../utils/fmt';
import { deltaPercent } from '../../../../views/stats/recapModel';
import { Reveal } from '../stage/Kinetic';
import { albumEquivalent } from '../recapStoryModel';
import { BigNumber, Pill, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

/** Long enough to feel like a counter rolling, short enough to finish before the asides arrive. */
const COUNT_MS = 1_800;

export const MinutesSlide = React.memo(function MinutesSlide({ recap, loc, format }: SlideProps) {
  const minutes = useCountUp(Math.round(recap.totals.listened_ms / 60_000), COUNT_MS);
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
    <SlideLayout lead={loc.recapModal.minutesLead}>
      <BigNumber value={format.number(minutes)} unit={loc.recapModal.minutesUnit} />
      {changeText && <Pill step={14}>{changeText}</Pill>}
      {albums >= 1 && (
        <Reveal step={18}>
          <p className="text-lg font-bold text-white/85">{fmt(loc.recapModal.albumsEquivalent, format.number(albums))}</p>
        </Reveal>
      )}
    </SlideLayout>
  );
});
