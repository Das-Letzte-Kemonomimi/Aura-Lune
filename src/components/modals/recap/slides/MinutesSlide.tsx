import React, { useMemo } from 'react';
import { useCountUp } from '../../../../hooks/useCountUp';
import { fmt } from '../../../../utils/fmt';
import { currentUtcOffsetMin } from '../../../../utils/utcOffset';
import { deltaPercent } from '../../../../views/stats/recapModel';
import { buildTrend } from '../../../../views/stats/trendModel';
import { albumEquivalent } from '../recapStoryModel';
import { Poster } from './Poster';
import type { SlideProps } from './slideProps';

/** Long enough to feel like a counter rolling. */
const COUNT_MS = 1_800;

/** The listening time, standing on the days it came from. */
export const MinutesSlide = React.memo(function MinutesSlide({ recap, loc, format }: SlideProps) {
  const minutes = useCountUp(Math.round(recap.totals.listened_ms / 60_000), COUNT_MS);
  const change = deltaPercent(recap.totals.listened_ms, recap.totals.prev?.listened_ms);
  const albums = albumEquivalent(recap.totals.listened_ms, recap.sound.avg_track_ms);
  const buckets = useMemo(() => buildTrend(recap, currentUtcOffsetMin()).buckets, [recap]);
  const longest = Math.max(0, ...buckets.map((bucket) => bucket.ms));
  const changeText =
    change === null
      ? null
      : change > 0
        ? fmt(loc.stats.deltaMore, change)
        : change < 0
          ? fmt(loc.stats.deltaLess, Math.abs(change))
          : loc.stats.deltaSame;

  return (
    <div className="flex w-full flex-col gap-10">
      <Poster lead={loc.recapModal.minutesLead}>
        <p className="flex flex-wrap items-baseline gap-x-5 leading-none font-black tracking-tight">
          <span className="text-7xl tabular-nums @3xl:text-9xl">{format.number(minutes)}</span>
          <span className="text-4xl">{loc.recapModal.minutesUnit}</span>
        </p>
        <div className="text-xl font-bold">
          {changeText && <p>{changeText}</p>}
          {albums >= 1 && <p>{fmt(loc.recapModal.albumsEquivalent, format.number(albums))}</p>}
        </div>
      </Poster>
      {/* Artwork only: the statistics page has the chart with its axis and values. */}
      {buckets.length > 1 && longest > 0 && (
        <div className="flex h-[34vh] items-end gap-0.5" aria-hidden="true">
          {buckets.map((bucket) => (
            <div key={bucket.start} className="flex-1 bg-current" style={{ height: `${(bucket.ms / longest) * 100}%` }} />
          ))}
        </div>
      )}
    </div>
  );
});
