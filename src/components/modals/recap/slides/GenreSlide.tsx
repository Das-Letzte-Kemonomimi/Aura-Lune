import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { topDecade } from '../recapStoryModel';
import { Headline, Poster } from './Poster';
import type { SlideProps } from './slideProps';

const RUNNERS_UP = 4;

/** The genre the listener lived in, the ones behind it, and the decade the music comes from. */
export const GenreSlide = React.memo(function GenreSlide({ recap, loc, format }: SlideProps) {
  const top = recap.tops.genres.at(0);
  const others = recap.tops.genres.slice(1, 1 + RUNNERS_UP);
  const decade = topDecade(recap);
  const decadeName = decade === null ? null : fmt(loc.stats.decadeName, decade);
  if (!top) {
    return (
      decadeName && (
        <Poster lead={loc.recapModal.soundDecade}>
          <Headline text={decadeName} />
        </Poster>
      )
    );
  }

  const list = others.length > 0 && (
    <ol start={2} className="w-full p-0">
      {others.map((genre, i) => (
        <li key={genre.name} className="flex items-baseline gap-5 border-t-2 border-current py-3.5 text-2xl font-bold">
          <span className="tabular-nums">{i + 2}</span>
          <span className="min-w-0 flex-1 truncate">{genre.name}</span>
          <span className="tabular-nums">{format.percent(genre.share)}</span>
        </li>
      ))}
    </ol>
  );
  return (
    <Poster lead={loc.recapModal.genreLead} art={list}>
      <Headline text={top.name} />
      {top.share > 0 && <p className="text-xl font-bold">{fmt(loc.recapModal.genreShare, format.percent(top.share))}</p>}
      {decadeName && (
        <div className="mt-6">
          <p className="text-xl font-bold">{loc.recapModal.soundDecade}</p>
          <p className="text-6xl leading-none font-black tracking-tight">{decadeName}</p>
        </div>
      )}
    </Poster>
  );
});
