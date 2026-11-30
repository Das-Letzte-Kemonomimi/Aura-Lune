import React from 'react';
import { CalendarHeatmap, RadialClock, WeekHeatmap } from '../../../components/charts';
import { Clock } from '../../../components/ui/icons';
import { fmt } from '../../../utils/fmt';
import { calendarSpan } from '../statsFormat';
import { SectionFrame } from './SectionFrame';
import type { SectionProps } from './sectionProps';

export interface RhythmSectionProps extends SectionProps {
  /** The WebView's UTC offset, to place calendar days like the backend did. */
  utcOffsetMin: number;
}

export const RhythmSection = React.memo(function RhythmSection({ recap, loc, format, utcOffsetMin }: RhythmSectionProps) {
  const { rhythm } = recap;
  const span = calendarSpan(recap, utcOffsetMin);
  const peak =
    rhythm.peak_hour !== null && rhythm.peak_weekday !== null
      ? fmt(loc.stats.peakSentence, format.hour(rhythm.peak_hour), format.weekdays.long[rhythm.peak_weekday])
      : null;

  return (
    <SectionFrame icon={<Clock size={16} />} tone="purple" title={loc.stats.rhythmTitle}>
      {peak && <p className="mb-4 text-ui text-fg-secondary">{peak}</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(70),1fr))] items-center gap-5">
        <RadialClock
          label={loc.stats.clockLabel}
          tableHeaders={[loc.stats.tableHour, loc.stats.tableListening]}
          byHour={rhythm.by_hour}
          peakHour={rhythm.peak_hour}
          formatValue={format.time}
          className="mx-auto w-full max-w-72"
        />
        <WeekHeatmap
          label={loc.stats.weekHeatLabel}
          tableHeaders={[loc.stats.tableWeekdayHour, loc.stats.tableListening]}
          cells={rhythm.heatmap}
          weekdayLabels={format.weekdays.short}
          formatValue={format.time}
        />
      </div>
      {span && (
        <CalendarHeatmap
          className="mt-5"
          label={loc.stats.calendarLabel}
          tableHeaders={[loc.stats.tableDay, loc.stats.tableListening]}
          days={rhythm.daily}
          start={span.start}
          end={span.end}
          formatValue={format.time}
        />
      )}
    </SectionFrame>
  );
});
