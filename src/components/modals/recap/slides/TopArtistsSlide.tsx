import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { RankList } from './RankList';
import { SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

/** The countdown of the top artists; #1 stays a mystery until the next slide. */
export const TopArtistsSlide = React.memo(function TopArtistsSlide({ recap, loc, format }: SlideProps) {
  return (
    <SlideLayout lead={loc.recapModal.topArtistsLead}>
      <RankList
        items={recap.tops.artists}
        hideFirst
        mysteryLabel={loc.recapModal.countdownMystery}
        detail={(artist) => fmt(loc.recapModal.topTrackPlays, format.number(artist.plays))}
      />
    </SlideLayout>
  );
});
