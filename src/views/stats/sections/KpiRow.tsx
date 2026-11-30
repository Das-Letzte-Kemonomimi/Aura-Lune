import React from 'react';
import { StatTile, type StatTileDelta } from '../../../components/ui';
import { Clock, Disc, Flame, Mic2, Music, Sparkles } from '../../../components/ui/icons';
import { useCountUp } from '../../../hooks/useCountUp';
import { fmt } from '../../../utils/fmt';
import { deltaPercent } from '../recapModel';
import type { SectionProps } from './sectionProps';

/** A figure that counts up to its value. */
function CountUp({ value, render }: { value: number; render: (value: number) => string }) {
  return <>{render(useCountUp(value))}</>;
}

export const KpiRow = React.memo(function KpiRow({ recap, loc, format }: SectionProps) {
  const { totals } = recap;
  const delta = (current: number, previous: number | undefined): StatTileDelta | null => {
    if (previous === undefined) return null;
    const percent = deltaPercent(current, previous);
    if (percent === null) return null;
    const label =
      percent > 0
        ? fmt(loc.stats.deltaMore, percent)
        : percent < 0
          ? fmt(loc.stats.deltaLess, Math.abs(percent))
          : loc.stats.deltaSame;
    return { percent, label };
  };
  const prev = totals.prev ?? undefined;

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(55),1fr))] gap-3.5">
      <StatTile
        tone="purple"
        icon={<Clock size={22} />}
        label={loc.stats.kpiTime}
        value={<CountUp value={totals.listened_ms} render={format.time} />}
        hint={fmt(loc.stats.perActiveDay, format.time(totals.avg_ms_per_active_day))}
        delta={delta(totals.listened_ms, prev?.listened_ms)}
      />
      <StatTile
        tone="amber"
        icon={<Flame size={22} />}
        label={loc.stats.kpiPlays}
        value={<CountUp value={totals.plays} render={format.number} />}
        delta={delta(totals.plays, prev?.plays)}
      />
      <StatTile
        tone="cyan"
        icon={<Mic2 size={22} />}
        label={loc.stats.kpiArtists}
        value={<CountUp value={totals.distinct_artists} render={format.number} />}
        delta={delta(totals.distinct_artists, prev?.distinct_artists)}
      />
      <StatTile
        tone="pink"
        icon={<Sparkles size={22} />}
        label={loc.stats.kpiDiscoveries}
        value={<CountUp value={totals.new_tracks} render={format.number} />}
        delta={delta(totals.new_tracks, prev?.new_tracks)}
      />
      <StatTile
        tone="green"
        icon={<Music size={22} />}
        label={loc.stats.kpiActiveDays}
        value={<CountUp value={totals.active_days} render={format.number} />}
        hint={`/ ${format.days(totals.days_in_range)}`}
        delta={delta(totals.active_days, prev?.active_days)}
      />
      <StatTile
        tone="red"
        icon={<Disc size={22} />}
        label={loc.stats.kpiStreak}
        value={<CountUp value={recap.habits.longest_streak_days} render={format.days} />}
        hint={`${loc.stats.currentStreak}: ${format.days(recap.habits.current_streak_days)}`}
      />
    </div>
  );
});
