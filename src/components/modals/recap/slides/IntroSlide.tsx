import React from 'react';
import { RangePicker } from '../../../../views/stats/sections/RangePicker';
import type { RangeSelection } from '../../../../views/stats/rangeModel';
import { cssVars } from '../../../../utils/cssVars';
import { fmt } from '../../../../utils/fmt';
import { storyCovers } from '../recapStoryModel';
import { CoverArt, Headline, Poster } from './Poster';
import type { SlideProps } from './slideProps';

export interface IntroSlideProps extends SlideProps {
  /** "Your March 2024", "Last 30 days", ... */
  title: string;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
}

export const IntroSlide = React.memo(function IntroSlide({ recap, loc, format, title, selection, onSelectionChange }: IntroSlideProps) {
  const since = recap.totals.listening_since;
  const covers = storyCovers(recap);
  return (
    <Poster lead={loc.recapModal.title} art={covers.length > 0 && <CoverArt covers={covers} />}>
      <Headline text={title} />
      {since !== null && <p className="text-lg font-medium">{fmt(loc.recapModal.listeningSince, format.dateFromSecs(since))}</p>}
      {/* The picker marks its choice with the accent, which would vanish on a sleeve of the same hue. */}
      <div className="pointer-events-auto mt-2" style={cssVars({ '--accent-purple': 'white' })}>
        <RangePicker
          loc={loc}
          format={format}
          selection={selection}
          onSelectionChange={onSelectionChange}
          availableYears={recap.available_years}
        />
      </div>
      <p className="text-md font-bold">{loc.recapModal.tapToStart}</p>
    </Poster>
  );
});
