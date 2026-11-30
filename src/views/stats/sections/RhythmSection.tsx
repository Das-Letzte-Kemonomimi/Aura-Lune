import React from 'react';
import { CalendarHeatmap, RadialClock, WeekHeatmap } from '../../../components/charts';
import { Clock } from '../../../components/ui/icons';
import { fmt } from '../../../utils/fmt';
import { calendarSpan } from '../statsFormat';
import { Figure, SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

export interface RhythmSectionProps extends SectionProps {
  /** The WebView's UTC offset, to place calendar days like the backend did. */
  utcOffsetMin: number;
  /** The current time in unix seconds, to tell past days from days still to come. */
  nowSecs: number;
}

const ChartTitle = ({ children }: { children: React.ReactNode }) => (
  <h4 className="mb-1 text-xs font-bold tracking-wide text-fg-muted uppercase">{children}</h4>
);

export const RhythmSection = React.memo(function RhythmSection({ recap, loc, format, utcOffsetMin, nowSecs }: RhythmSectionProps) {
  const { rhythm, totals } = recap;
  const span = calendarSpan(recap, utcOffsetMin, nowSecs);
  const peak =
    rhythm.peak_hour !== null && rhythm.peak_weekday !== null
      ? fmt(loc.stats.peakSentence, format.hour(rhythm.peak_hour), format.weekdays.long[rhythm.peak_weekday])
      : null;
  const busiest = rhythm.daily.reduce<(typeof rhythm.daily)[number] | null>(
    (best, day) => (best === null || day.ms > best.ms ? day : best),
    null,
  );

  return (
    <SectionFrame icon={<Clock size={16} />} tone="purple" title={loc.stats.rhythmTitle}>
      {peak && <p className="mb-4 text-ui text-fg-secondary">{peak}</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(88),1fr))] items-stretch gap-x-8 gap-y-6">
        <RadialClock
          label={loc.stats.clockLabel}
          tableHeaders={[loc.stats.tableHour, loc.stats.tableListening]}
          byHour={rhythm.by_hour}
          peakHour={rhythm.peak_hour}
          centerLabel={rhythm.peak_hour === null ? undefined : format.hour(rhythm.peak_hour)}
          centerCaption={rhythm.peak_hour === null ? undefined : loc.stats.peakHour}
          formatValue={format.time}
          className="mx-auto w-full max-w-md self-center"
        />
        <WeekHeatmap
          label={loc.stats.weekHeatLabel}
          tableHeaders={[loc.stats.tableWeekdayHour, loc.stats.tableListening]}
          cells={rhythm.heatmap}
          weekdayLabels={format.weekdays.short}
          formatValue={format.time}
          legend={{ less: loc.stats.legendLess, more: loc.stats.legendMore }}
        />
      </div>
      {span && (
        <div className="mt-6 flex flex-wrap items-start gap-x-10 gap-y-5 border-t border-line pt-5">
          <div className="min-w-0 flex-1 basis-80">
            <ChartTitle>{loc.stats.calendarLabel}</ChartTitle>
            <p className="mb-3 text-xs text-fg-muted">{loc.stats.calendarHint}</p>
            <CalendarHeatmap
              label={loc.stats.calendarLabel}
              tableHeaders={[loc.stats.tableDay, loc.stats.tableListening]}
              days={rhythm.daily}
              start={span.start}
              end={span.end}
              activeFrom={span.activeFrom}
              activeTo={span.activeTo}
              formatValue={format.time}
              formatDay={format.dateLabel}
              weekdayLabels={format.weekdays.short}
              monthLabel={format.shortMonthName}
              legend={{ less: loc.stats.legendLess, more: loc.stats.legendMore }}
            />
          </div>
          <div className="flex flex-wrap gap-x-10 gap-y-4">
            <Figure
              label={loc.stats.kpiActiveDays}
              value={format.number(totals.active_days)}
              hint={fmt(loc.stats.daysWithMusic, totals.active_days, totals.days_in_range)}
            />
            {busiest && (
              <Figure label={loc.stats.busiestDay} value={format.time(busiest.ms)} hint={format.dateLabel(busiest.date)} />
            )}
          </div>
        </div>
      )}
    </SectionFrame>
  );
});
