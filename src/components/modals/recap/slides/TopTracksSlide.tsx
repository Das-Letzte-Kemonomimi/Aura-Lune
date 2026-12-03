import React from 'react';
import { RankList } from './RankList';
import { SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

/** The countdown of the top tracks; #1 stays a mystery until the next slide. */
export const TopTracksSlide = React.memo(function TopTracksSlide({ recap, loc }: SlideProps) {
  return (
    <SlideLayout lead={loc.recapModal.topTracksLead}>
      <RankList items={recap.tops.tracks} hideFirst mysteryLabel={loc.recapModal.countdownMystery} detail={(track) => track.subtitle} />
    </SlideLayout>
  );
});
