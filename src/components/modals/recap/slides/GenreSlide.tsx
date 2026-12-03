import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { Reveal } from '../stage/Kinetic';
import { Headline, Pill, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

const RUNNERS_UP = 4;

/** The genre the listener lived in, with the runners-up sliding in underneath. */
export const GenreSlide = React.memo(function GenreSlide({ recap, loc, format }: SlideProps) {
  const [top, ...others] = recap.tops.genres;
  if (!top) return null;
  return (
    <SlideLayout lead={loc.recapModal.genreLead}>
      <Headline text={top.name} className="text-8xl" />
      {top.share > 0 && <Pill step={5}>{fmt(loc.recapModal.genreShare, format.percent(top.share))}</Pill>}
      {others.length > 0 && (
        <ul className="flex flex-wrap justify-center gap-2 p-0">
          {others.slice(0, RUNNERS_UP).map((genre, i) => (
            <li key={genre.name}>
              <Reveal step={8 + i} effect="pop">
                <span className="block rounded-full bg-black/25 px-4 py-1.5 text-md font-bold text-white backdrop-blur-sm">
                  {i + 2}. {genre.name}
                </span>
              </Reveal>
            </li>
          ))}
        </ul>
      )}
    </SlideLayout>
  );
});
