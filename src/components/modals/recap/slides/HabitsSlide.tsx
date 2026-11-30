import React from 'react';
import { Fact, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export const HabitsSlide = React.memo(function HabitsSlide({ recap, loc, format }: SlideProps) {
  const { habits, totals } = recap;
  return (
    <SlideLayout lead={loc.recapModal.habitsLead} tone="amber">
      <div className="grid w-full max-w-md grid-cols-2 gap-3">
        {habits.longest_streak_days > 0 && <Fact label={loc.stats.kpiStreak} value={format.days(habits.longest_streak_days)} />}
        {habits.longest_session && <Fact label={loc.stats.longestSession} value={format.time(habits.longest_session.ms)} />}
        {totals.new_tracks > 0 && <Fact label={loc.stats.kpiDiscoveries} value={format.number(totals.new_tracks)} />}
        {habits.sessions > 0 && <Fact label={loc.stats.sessions} value={format.number(habits.sessions)} />}
      </div>
    </SlideLayout>
  );
});
