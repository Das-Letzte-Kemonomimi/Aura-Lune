import React from 'react';
import type { RangeSelection } from '../../../../views/stats/rangeModel';
import { intlLocale } from '../../../../views/stats/statsFormat';
import { RangePicker } from '../../../../views/stats/sections/RangePicker';
import { fmt } from '../../../../utils/fmt';
import { Reveal } from '../stage/Kinetic';
import { Headline, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

export interface IntroSlideProps extends SlideProps {
  /** "Your March 2024", "Last 30 days", ... */
  title: string;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
}

export const IntroSlide = React.memo(function IntroSlide({
  recap,
  loc,
  format,
  language,
  title,
  selection,
  onSelectionChange,
}: IntroSlideProps) {
  const since = recap.totals.listening_since;
  const sinceText =
    since === null
      ? null
      : fmt(
          loc.recapModal.listeningSince,
          new Intl.DateTimeFormat(intlLocale(language), { dateStyle: 'long' }).format(new Date(since * 1000)),
        );
  return (
    <SlideLayout lead={loc.recapModal.title}>
      <Headline text={title} className="text-8xl" />
      <Reveal step={4}>
        <p className="text-xl font-bold text-white/85">{loc.recapModal.subtitle}</p>
        {sinceText && <p className="mt-1 text-ui text-white/85">{sinceText}</p>}
      </Reveal>
      <Reveal step={6} className="pointer-events-auto mt-2">
        <RangePicker
          loc={loc}
          format={format}
          selection={selection}
          onSelectionChange={onSelectionChange}
          availableYears={recap.available_years}
          className="justify-center"
        />
      </Reveal>
      <Reveal step={9}>
        <p className="text-md font-bold text-white/90 motion-safe:animate-recap-breathe">{loc.recapModal.tapToStart}</p>
      </Reveal>
    </SlideLayout>
  );
});
