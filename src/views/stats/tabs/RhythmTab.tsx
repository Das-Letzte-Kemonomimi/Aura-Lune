import React from 'react';
import { CalendarHeatmap } from '../../../components/charts/CalendarHeatmap';
import { WeekHeatmap } from '../../../components/charts/WeekHeatmap';
import { ProgressBar } from '../../../components/ui';
import { Calendar, Clock, Flame } from '../../../components/ui/icons';
import { fmt } from '../../../utils/fmt';
import { Figure, SectionFrame } from '../sections/SectionFrame';
import type { SectionProps } from '../sections/sectionProps';
import { calendarSpan } from '../statsFormat';

export interface RhythmTabProps extends SectionProps {
  /** The WebView's UTC offset, to place calendar days like the backend did. */
  utcOffsetMin: number;
  /** The current time in unix seconds, to tell past days from days still to come. */
  nowSecs: number;
}

const FIGURES = 'grid grid-cols-[repeat(auto-fit,minmax(--spacing(36),1fr))] gap-x-6 gap-y-4';

function ShareBar({ label, share, text }: { label: string; share: number; text: string }) {
  return (
    <div>
      <div className="mb-1.5 flex justify-between gap-3 text-ui">
        <span className="font-semibold text-fg">{label}</span>
        <span className="font-bold text-fg tabular-nums">{text}</span>
      </div>
      <ProgressBar value={share * 100} tone="purple" label={label} />
    </div>
  );
}

/** When the listener plays music and how: the week, the calendar, sessions and skips. */
export const RhythmTab = React.memo(function RhythmTab({ recap, loc, format, utcOffsetMin, nowSecs }: RhythmTabProps) {
  const { rhythm, habits, totals } = recap;
  const span = calendarSpan(recap, utcOffsetMin, nowSecs);
  const peak = format.peakSentence(rhythm);
  const busiest = rhythm.daily.reduce<(typeof rhythm.daily)[number] | null>(
    (best, day) => (best === null || day.ms > best.ms ? day : best),
    null,
  );
  const legend = { less: loc.stats.legendLess, more: loc.stats.legendMore };

  return (
    <>
      <SectionFrame icon={<Clock size={16} />} title={loc.stats.weekHeatLabel}>
        {peak && <p className="mb-5 text-md font-semibold text-fg">{peak}</p>}
        <WeekHeatmap
          tone="purple"
          label={loc.stats.weekHeatLabel}
          tableHeaders={[loc.stats.tableWeekdayHour, loc.stats.tableListening]}
          cells={rhythm.heatmap}
          weekdayLabels={format.weekdays.short}
          formatValue={format.time}
          legend={legend}
          className="min-h-72"
        />
      </SectionFrame>

      {span && (
        <SectionFrame icon={<Calendar size={16} />} title={loc.stats.calendarLabel}>
          <CalendarHeatmap
            tone="purple"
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
            legend={legend}
          />
          <div className={`mt-5 ${FIGURES}`}>
            <Figure
              label={loc.stats.kpiActiveDays}
              value={format.number(totals.active_days)}
              hint={fmt(loc.stats.daysWithMusic, totals.active_days, totals.days_in_range)}
            />
            <Figure label={loc.stats.kpiStreak} value={format.days(habits.longest_streak_days)} />
            <Figure label={loc.stats.currentStreak} value={format.days(habits.current_streak_days)} />
            {busiest && (
              <Figure label={loc.stats.busiestDay} value={format.time(busiest.ms)} hint={format.dateLabel(busiest.date)} />
            )}
          </div>
        </SectionFrame>
      )}

      <SectionFrame icon={<Flame size={16} />} title={loc.stats.habitsTitle}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(80),1fr))] gap-x-10 gap-y-6">
          <div className="flex flex-col gap-4">
            <ShareBar label={loc.stats.completionRate} share={habits.completion_rate} text={format.percent(habits.completion_rate)} />
            <ShareBar label={loc.stats.skipRate} share={habits.skip_rate} text={format.percent(habits.skip_rate)} />
            <ShareBar label={loc.stats.shuffleShare} share={habits.shuffle_share} text={format.percent(habits.shuffle_share)} />
            <ShareBar label={loc.stats.albumShare} share={habits.album_share} text={format.percent(habits.album_share)} />
          </div>
          <div className={`content-start ${FIGURES}`}>
            <Figure label={loc.stats.sessions} value={format.number(habits.sessions)} />
            <Figure label={loc.stats.typicalSession} value={format.time(habits.typical_session_ms)} />
            {habits.longest_session && (
              <Figure
                label={loc.stats.longestSession}
                value={format.time(habits.longest_session.ms)}
                hint={format.dateLabel(new Date((habits.longest_session.started_at + utcOffsetMin * 60) * 1000).toISOString().slice(0, 10))}
              />
            )}
            {habits.most_skipped_track && (
              <Figure
                label={loc.stats.mostSkipped}
                value={habits.most_skipped_track.title}
                hint={fmt(loc.stats.skipsCount, habits.most_skipped_track.skips)}
              />
            )}
          </div>
        </div>
      </SectionFrame>
    </>
  );
});
