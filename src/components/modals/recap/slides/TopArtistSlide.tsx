import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { artistCovers } from '../recapStoryModel';
import { CoverPoster, Headline } from './Poster';
import type { SlideProps } from './slideProps';

/** The #1 artist with covers of their own albums. */
export const TopArtistSlide = React.memo(function TopArtistSlide({ recap, loc, format }: SlideProps) {
  const top = recap.tops.artists.at(0);
  if (!top) return null;
  return (
    <CoverPoster lead={loc.recapModal.topArtistLead} covers={artistCovers(recap)}>
      <Headline text={top.name} />
      <div className="text-xl font-bold">
        <p>{fmt(loc.recapModal.topArtistTime, format.time(top.listened_ms))}</p>
        <p>{fmt(loc.recapModal.topArtistShare, format.percent(top.share))}</p>
      </div>
    </CoverPoster>
  );
});
