import React from 'react';
import type { RangeSelection } from '../../../../views/stats/rangeModel';
import { intlLocale } from '../../../../views/stats/statsFormat';
import { RangePicker } from '../../../../views/stats/sections/RangePicker';
import { fmt } from '../../../../utils/fmt';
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
    <SlideLayout lead={loc.recapModal.title} tone="pink">
      <Headline className="text-5xl">{title}</Headline>
      <p className="text-md text-fg-secondary">{loc.recapModal.subtitle}</p>
      {sinceText && <p className="text-ui text-fg-muted">{sinceText}</p>}
      <RangePicker
        loc={loc}
        format={format}
        selection={selection}
        onSelectionChange={onSelectionChange}
        availableYears={recap.available_years}
        className="pointer-events-auto mt-2 flex flex-wrap items-center justify-center gap-3"
      />
      <p className="max-w-sm text-xs text-fg-muted">{loc.recapModal.introHint}</p>
    </SlideLayout>
  );
});
