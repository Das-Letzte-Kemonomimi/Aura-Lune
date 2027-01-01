import React, { useMemo } from 'react';
import { TrendChart } from '../../../components/charts/TrendChart';
import { Badge, Card } from '../../../components/ui';
import { CoverImage } from '../../../components/ui/CoverImage';
import { ChevronDown, ChevronUp, Mic2 } from '../../../components/ui/icons';
import { useCountUp } from '../../../hooks/useCountUp';
import type { TopItem } from '../../../types/recap';
import { fmt } from '../../../utils/fmt';
import { deltaPercent, type Persona } from '../recapModel';
import { TopChartsSection, type TopChartsSectionProps } from '../sections/TopChartsSection';
import { personaTitle, personaValue } from '../sections/personaLabels';
import { ChartTitle, Figure, PanelHint } from '../sections/SectionFrame';
import type { SectionProps } from '../sections/sectionProps';
import { localDateString } from '../statsFormat';
import { buildTrend, timeAxisMax, type TrendStep } from '../trendModel';

export interface OverviewTabProps extends SectionProps, Omit<TopChartsSectionProps, keyof SectionProps> {
  utcOffsetMin: number;
  personas: readonly Persona[];
}

/** The change against the previous period, naming that period: "▲ 12% vs 24–30 Nov". */
function Delta({ recap, loc, format, utcOffsetMin }: SectionProps & { utcOffsetMin: number }) {
  const percent = deltaPercent(recap.totals.listened_ms, recap.totals.prev?.listened_ms);
  if (percent === null) return null;
  const sentence =
    percent > 0
      ? fmt(loc.stats.deltaMore, percent)
      : percent < 0
        ? fmt(loc.stats.deltaLess, Math.abs(percent))
        : loc.stats.deltaSame;
  const period = format.period(
    localDateString(recap.prev_from, utcOffsetMin),
    localDateString(recap.prev_to - 1, utcOffsetMin),
  );
  return (
    <p className="flex items-center gap-2 text-ui text-fg-secondary">
      <Badge tone={percent > 0 ? 'green' : 'neutral'} size="md" className="tabular-nums" role="img" aria-label={sentence}>
        {percent > 0 && <ChevronUp size={13} aria-hidden="true" />}
        {percent < 0 && <ChevronDown size={13} aria-hidden="true" />}
        {percent === 0 ? '=' : `${format.number(Math.abs(percent))}%`}
      </Badge>
      {fmt(loc.stats.vsPeriod, period)}
    </p>
  );
}

function Headline({ recap, loc, format, utcOffsetMin }: SectionProps & { utcOffsetMin: number }) {
  const { totals } = recap;
  const time = useCountUp(totals.listened_ms);
  const trend = useMemo(() => buildTrend(recap, utcOffsetMin), [recap, utcOffsetMin]);
  const trendLabels: Record<TrendStep, string> = {
    day: loc.stats.trendDay,
    week: loc.stats.trendWeek,
    month: loc.stats.trendMonth,
  };
  const points = useMemo(
    () =>
      trend.buckets.map(({ start, end, ms }) => ({
        name: trend.step === 'month' ? format.monthYear(start.slice(0, 7)) : format.period(start, end),
        tick: trend.step === 'month' ? format.monthYear(start.slice(0, 7)) : format.dayMonth(start),
        value: ms,
      })),
    [format, trend],
  );
  const facts: [string, string][] = [
    [loc.stats.kpiPlays, format.number(totals.plays)],
    [loc.stats.kpiArtists, format.number(totals.distinct_artists)],
    [loc.stats.kpiActiveDays, `${format.number(totals.active_days)} / ${format.number(totals.days_in_range)}`],
  ];
  if (totals.has_baseline) facts.push([loc.stats.kpiDiscoveries, format.number(totals.new_tracks)]);

  return (
    <Card variant="panel" padding="lg">
      <h3 className="text-ui font-semibold text-fg-muted">{loc.stats.kpiTime}</h3>
      <div className="mt-1 flex flex-wrap items-end gap-x-6 gap-y-3">
        <p className="text-5xl leading-none font-extrabold tracking-tight text-fg tabular-nums">{format.time(time)}</p>
        <Delta recap={recap} loc={loc} format={format} utcOffsetMin={utcOffsetMin} />
      </div>
      <dl className="mt-4 flex flex-wrap gap-x-7 gap-y-1.5 text-ui">
        {facts.map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-1.5">
            <dt className="text-fg-muted">{label}</dt>
            <dd className="text-md font-bold text-fg tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {points.length > 0 && (
        <div className="mt-7">
          <ChartTitle className="mb-5">{trendLabels[trend.step]}</ChartTitle>
          <TrendChart
            label={trendLabels[trend.step]}
            tableHeaders={[loc.stats.tablePeriod, loc.stats.tableListening]}
            tone="pink"
            points={points}
            axisMax={timeAxisMax(Math.max(...points.map((p) => p.value)))}
            formatValue={format.time}
          />
        </div>
      )}
    </Card>
  );
}

function TopArtist({ artist, loc, format, onOpen }: { artist: TopItem; onOpen: (name: string) => void } & Omit<SectionProps, 'recap'>) {
  return (
    <Card variant="panel" padding="none" className="overflow-hidden">
      <button
        type="button"
        title={loc.stats.openInLibrary}
        onClick={() => onOpen(artist.name)}
        className="group flex h-full w-full items-center gap-5 p-5 text-left @3xl:flex-col @3xl:items-stretch"
      >
        <span className="grid aspect-square w-32 shrink-0 place-items-center overflow-hidden rounded-xl bg-white/8 text-fg-muted @3xl:w-full">
          <CoverImage src={artist.cover_path} className="size-full object-cover" fallback={<Mic2 size={40} aria-hidden="true" />} />
        </span>
        <span className="min-w-0">
          <span className="block text-ui font-semibold text-fg-muted">{loc.recapModal.topArtistLead}</span>
          <span className="mt-0.5 block text-2xl leading-tight font-extrabold wrap-break-word text-fg group-hover:underline">
            {artist.name}
          </span>
          <span className="mt-2 block text-ui text-fg-secondary">
            {format.time(artist.listened_ms)} · {fmt(loc.recapModal.genreShare, format.percent(artist.share))}
          </span>
        </span>
      </button>
    </Card>
  );
}

/** The first screen: how much, what, and when. */
export const OverviewTab = React.memo(function OverviewTab({ utcOffsetMin, personas, ...charts }: OverviewTabProps) {
  const { recap, loc, format } = charts;
  const { habits, tops } = recap;
  const topArtist = tops.artists.at(0);
  const peak = format.peakSentence(recap.rhythm);

  return (
    <>
      <Headline recap={recap} loc={loc} format={format} utcOffsetMin={utcOffsetMin} />
      <div className="@container">
        <div className={topArtist ? 'grid grid-cols-1 gap-5 @3xl:grid-cols-[--spacing(76)_minmax(0,1fr)]' : undefined}>
          {topArtist && <TopArtist artist={topArtist} loc={loc} format={format} onOpen={charts.onOpenArtist} />}
          <TopChartsSection {...charts} />
        </div>
      </div>
      <Card variant="panel" padding="lg" className="flex flex-col gap-4">
        {peak ? <p className="text-md font-semibold text-fg">{peak}</p> : <PanelHint>{loc.stats.topEmpty}</PanelHint>}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(48),1fr))] gap-x-8 gap-y-4">
          <Figure label={loc.stats.currentStreak} value={format.days(habits.current_streak_days)} />
          {habits.on_repeat && habits.on_repeat.plays > 1 && (
            <Figure
              label={loc.stats.onRepeat}
              value={habits.on_repeat.title}
              hint={fmt(loc.stats.onRepeatDetail, habits.on_repeat.plays, format.dateLabel(habits.on_repeat.date))}
            />
          )}
          {personas.length > 0 && (
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-fg-muted">{loc.recapModal.personaLead}</span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {personas.map((persona) => (
                  <Badge key={persona.key} size="md">
                    <persona.icon size={14} aria-hidden="true" />
                    {personaTitle(loc, persona.key)} · {personaValue(persona, format)}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>
    </>
  );
});
